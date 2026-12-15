import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Loader2, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { DataTable } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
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
  onSelect,
}: {
  disabled: boolean;
  onSelect: (type: NotifyChannelType) => void;
}) {
  const { locale } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" disabled={disabled}>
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
            <Switch
              size="sm"
              checked={ch.enabled}
              disabled={disabled}
              aria-label={bi(locale, "启用渠道", "Toggle channel")}
              onCheckedChange={(checked) => onToggleChannel(ch.id, Boolean(checked))}
            />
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
            <button
              type="button"
              disabled={disabled}
              onClick={() => onEditChannel(ch)}
              className="flex min-w-0 items-center gap-3 text-left"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[6px] bg-background shadow-[var(--geist-shadow-subtle-2)]">
                <MonochromeChannelIcon type={ch.type} className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-[450] text-foreground hover:underline">
                  {channelDisplayName(ch, locale)}
                </span>
                <span className="block truncate font-mono text-[11px] text-muted-foreground">
                  {channelTypeLabel(ch.type, locale)}
                  {summary ? ` · ${summary}` : ""}
                </span>
              </span>
            </button>
          );
        },
      },
      {
        accessorKey: "type",
        header: t("admin.alerts.channelType"),
        cell: ({ row }) => (
          <Badge variant="outline">{channelTypeLabel(row.original.type, locale)}</Badge>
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
            return (
              <Badge variant="outline" title={missing.map((f) => f.label).join(", ")}>
                <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
                <span>{bi(locale, "缺少密钥", "Missing secrets")}</span>
              </Badge>
            );
          }
          if (!ch.lastTest) {
            return (
              <Badge variant="outline" className="text-muted-foreground">
                {bi(locale, "未测试", "Untested")}
              </Badge>
            );
          }
          if (ch.lastTest.ok) {
            const latency =
              typeof ch.lastTest.latency_ms === "number"
                ? `${ch.lastTest.latency_ms}ms`
                : bi(locale, "正常", "OK");
            return (
              <Badge variant="terminal" className="tabular-nums">
                ✓ {latency}
              </Badge>
            );
          }
          return (
            <span
              title={ch.lastTest.error || undefined}
              className="inline-flex h-5 items-center gap-1.5 rounded-[6px] bg-[#171717] px-2 font-mono text-[11px] leading-none text-white dark:bg-[#ededed] dark:text-[#0a0a0a]"
            >
              <span aria-hidden="true" className="size-1.5 rounded-full bg-[#ff1744]" />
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
            <div className="flex items-center justify-end gap-1">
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
    ],
  );

  return (
    <section className="space-y-4">
      <DataTable
        columns={columns}
        data={channels}
        getRowId={(ch) => ch.id}
        enablePagination={false}
        searchPlaceholder={bi(locale, "搜索渠道名称或类型…", "Search channel name or type…")}
        toolbarActions={<AddChannelMenu disabled={disabled} onSelect={onAddChannel} />}
        emptyTitle={bi(locale, "尚未配置通知渠道", "No notification channels yet")}
        emptyDescription={bi(
          locale,
          "支持 Telegram、飞书、Bark、Slack、钉钉、企业微信与 SMTP 邮件 7 种投递渠道。",
          "Add Telegram, Feishu, Bark, Slack, DingTalk, WeCom, or Email (SMTP) channels.",
        )}
        emptyAction={<AddChannelMenu disabled={disabled} onSelect={onAddChannel} />}
      />
    </section>
  );
}
