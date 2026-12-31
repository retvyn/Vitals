import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Loader2, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { DataTable } from "@/components/shared";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import { CHANNEL_TYPES, type ChannelDraft } from "@/lib/notify-channels";
import type { NotifyChannelType } from "@/lib/types";
import { MonochromeChannelIcon, bi } from "../ops-shared";
import {
  channelDisplayName,
  channelMissingFields,
  channelSummary,
  channelTypeLabel,
} from "./alerts-model";

export interface NotifyChannelsSectionProps {
  channels: ChannelDraft[];
  testingChannelId: string | null;
  disabled: boolean;
  onAddChannel: (type: NotifyChannelType) => void;
  onEditChannel: (channel: ChannelDraft) => void;
  onToggleChannel: (channelId: string, enabled: boolean) => void;
  onTestChannel: (channel: ChannelDraft) => void;
  onDeleteChannel: (channelId: string) => void;
}

function AddChannelMenu({
  disabled,
  variant = "default",
  onSelect,
}: {
  disabled: boolean;
  variant?: "default" | "outline";
  onSelect: (type: NotifyChannelType) => void;
}) {
  const { locale } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant={variant} size="sm" disabled={disabled}>
          <Plus className="size-3.5" />
          <span>{bi(locale, "新增渠道", "Add Channel")}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {CHANNEL_TYPES.map((type) => (
          <DropdownMenuItem key={type} onClick={() => onSelect(type)}>
            <MonochromeChannelIcon type={type} className="size-4" />
            <span>{channelTypeLabel(type, locale)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NotifyChannelsSection({
  channels,
  testingChannelId,
  disabled,
  onAddChannel,
  onEditChannel,
  onToggleChannel,
  onTestChannel,
  onDeleteChannel,
}: NotifyChannelsSectionProps) {
  const { locale, t } = useI18n();

  const columns = useMemo<ColumnDef<ChannelDraft>[]>(
    () => [
      {
        id: "enabled",
        header: t("common.enabled"),
        enableSorting: false,
        cell: ({ row }) => {
          const ch = row.original;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <Switch
                size="sm"
                checked={ch.enabled}
                disabled={disabled}
                aria-label={bi(locale, "启用渠道", "Toggle channel")}
                onCheckedChange={(checked) => onToggleChannel(ch.id, Boolean(checked))}
              />
            </div>
          );
        },
      },
      {
        accessorKey: "name",
        header: t("admin.alerts.channelName"),
        cell: ({ row }) => {
          const ch = row.original;
          const summary = channelSummary(ch, locale);
          return (
            <div className="flex min-w-0 items-center gap-3 text-left">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[6px] bg-background shadow-[var(--geist-shadow-subtle-2)]">
                <MonochromeChannelIcon type={ch.type} className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-[450] text-foreground">
                  {channelDisplayName(ch, locale)}
                </span>
                {summary ? (
                  <span className="block truncate text-xs text-muted-foreground">{summary}</span>
                ) : null}
              </span>
            </div>
          );
        },
      },
      {
        accessorKey: "type",
        header: t("admin.alerts.channelType"),
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {channelTypeLabel(row.original.type, locale)}
          </span>
        ),
      },
      {
        id: "status",
        header: t("common.status"),
        enableSorting: false,
        cell: ({ row }) => {
          const ch = row.original;
          const missing = channelMissingFields(ch);
          if (missing.length > 0) {
            const isEn = locale === "en-US";
            return (
              <span
                title={missing.map((f) => (isEn ? f.labelEn || f.label : f.label)).join(", ")}
                className="inline-flex h-5 items-center gap-1.5 rounded-[4px] bg-destructive/10 px-2 text-[11px] leading-none font-medium text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_28%,transparent)]"
              >
                <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
                <span>{bi(locale, "缺少密钥", "Missing secrets")}</span>
              </span>
            );
          }
          if (!ch.lastTest) {
            return (
              <span className="text-xs text-muted-foreground">
                {bi(locale, "未测试", "Untested")}
              </span>
            );
          }
          if (ch.lastTest.ok) {
            const latency =
              typeof ch.lastTest.latency_ms === "number"
                ? `${ch.lastTest.latency_ms}ms`
                : bi(locale, "正常", "OK");
            return (
              <span className="inline-flex items-center gap-1 font-mono text-xs text-[var(--ink-terminal)] tabular-nums">
                ✓ {latency}
              </span>
            );
          }
          return (
            <span
              title={ch.lastTest.error || undefined}
              className="inline-flex h-5 items-center gap-1.5 rounded-[4px] bg-destructive/10 px-2 text-[11px] leading-none font-medium text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_28%,transparent)]"
            >
              <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
              <span>{bi(locale, "失败", "Failed")}</span>
            </span>
          );
        },
      },
      {
        id: "actions",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        enableSorting: false,
        cell: ({ row }) => {
          const ch = row.original;
          const isTesting = testingChannelId === ch.id;
          return (
            <div
              className="flex items-center justify-end gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => onTestChannel(ch)}
                className="gap-1.5 text-xs"
              >
                {isTesting ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Send className="size-3.5" />
                )}
                <span>{isTesting ? t("common.testing") : t("common.test")}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={t("common.edit")}
                onClick={() => onEditChannel(ch)}
              >
                <Pencil className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={t("common.delete")}
                className="text-muted-foreground hover:text-destructive"
                onClick={() => onDeleteChannel(ch.id)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          );
        },
      },
    ],
    [
      disabled,
      locale,
      onDeleteChannel,
      onEditChannel,
      onTestChannel,
      onToggleChannel,
      t,
      testingChannelId,
    ]
  );

  return (
    <section className="space-y-4">
      <DataTable
        columns={columns}
        data={channels}
        getRowId={(ch) => ch.id}
        enablePagination={false}
        onRowClick={disabled ? undefined : onEditChannel}
        searchPlaceholder={bi(locale, "搜索渠道名称或类型…", "Search channel name or type…")}
        toolbarActions={<AddChannelMenu disabled={disabled} onSelect={onAddChannel} />}
        emptyTitle={bi(locale, "尚未配置通知渠道", "No notification channels yet")}
        emptyDescription={bi(
          locale,
          "支持 Telegram、飞书、Bark、Slack、钉钉、企业微信与 SMTP 邮件 7 种投递渠道。",
          "Add Telegram, Feishu, Bark, Slack, DingTalk, WeCom, or Email (SMTP) channels."
        )}
        emptyAction={
          <AddChannelMenu disabled={disabled} variant="outline" onSelect={onAddChannel} />
        }
      />
    </section>
  );
}
