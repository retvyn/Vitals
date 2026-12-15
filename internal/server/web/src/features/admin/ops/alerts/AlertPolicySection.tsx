import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { DataTable } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  OFFLINE_ALERT_RULE_ID,
  ruleConditionText,
  ruleScopeText,
  type AlertRuleDraft,
} from "@/lib/alert-rules";
import { useI18n } from "@/lib/i18n";
import type { ChannelDraft } from "@/lib/notify-channels";
import type { AlertRuleStatusView, Locale } from "@/lib/types";
import {
  EditorialBandStack,
  EditorialSectionGrid,
  EditorialSectionHeading,
  MonochromeChannelIcon,
  OpsFieldRow,
  bi,
} from "../ops-shared";
import { channelMissingFields, ruleDisplayName } from "./alerts-model";

export interface AlertPolicySectionProps {
  offlineMinutes: string;
  offlineMinutesError?: string;
  rules: AlertRuleDraft[];
  channels: ChannelDraft[];
  ruleStatus: Record<string, AlertRuleStatusView> | undefined;
  disabled: boolean;
  onOfflineMinutesChange: (val: string) => void;
  onAddRule: () => void;
  onEditRule: (rule: AlertRuleDraft) => void;
  onToggleRule: (ruleId: string, enabled: boolean) => void;
  onDeleteRule: (ruleId: string) => void;
}

function RuleChannelsCell({
  rule,
  channels,
  locale,
}: {
  rule: AlertRuleDraft;
  channels: ChannelDraft[];
  locale: Locale;
}) {
  const isUsable = (ch: ChannelDraft) => ch.enabled && channelMissingFields(ch).length === 0;
  const ids = Array.from(new Set(rule.channelIds));

  if (ids.length === 0) {
    if (channels.every((ch) => !isUsable(ch))) {
      return (
        <span className="text-xs text-muted-foreground">
          {bi(locale, "无可用渠道", "No channels")}
        </span>
      );
    }
    return (
      <span className="text-xs text-muted-foreground">
        {bi(locale, "全部已启用渠道", "All enabled")}
      </span>
    );
  }

  const resolved = ids
    .map((id) => channels.find((ch) => ch.id === id))
    .filter((ch): ch is ChannelDraft => Boolean(ch));
  const missingCount = ids.length - resolved.length;
  const usable = resolved.filter(isUsable);

  if (usable.length === 0) {
    return (
      <span className="text-xs text-destructive">
        {missingCount > 0
          ? bi(locale, "渠道已删除", "Deleted")
          : bi(locale, "无可用渠道", "Unavailable")}
      </span>
    );
  }

  const shown = usable.slice(0, 3);
  const rest = usable.length - shown.length;
  const hasIssue = missingCount > 0 || usable.length < resolved.length;

  return (
    <div className="flex items-center gap-1">
      {shown.map((ch) => (
        <span
          key={ch.id}
          title={ch.name || ch.type}
          className="inline-flex size-5 items-center justify-center rounded-[4px] bg-background shadow-[var(--geist-shadow-subtle-2)]"
        >
          <MonochromeChannelIcon type={ch.type} className="size-3" />
        </span>
      ))}
      {rest > 0 ? (
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">+{rest}</span>
      ) : null}
      {hasIssue ? (
        <span
          aria-label={bi(locale, "部分渠道不可用", "Some channels unavailable")}
          title={bi(locale, "部分渠道不可用", "Some channels unavailable")}
          className="ml-0.5 size-1.5 rounded-full bg-destructive"
        />
      ) : null}
    </div>
  );
}

export function AlertPolicySection({
  offlineMinutes,
  offlineMinutesError,
  rules,
  channels,
  ruleStatus,
  disabled,
  onOfflineMinutesChange,
  onAddRule,
  onEditRule,
  onToggleRule,
  onDeleteRule,
}: AlertPolicySectionProps) {
  const { locale, t } = useI18n();

  const effectiveOfflineSec = useMemo(() => {
    const parsed = Number.parseInt(offlineMinutes, 10);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed * 60 : null;
  }, [offlineMinutes]);

  const columns = useMemo<ColumnDef<AlertRuleDraft>[]>(
    () => [
      {
        id: "enabled",
        header: t("common.enabled"),
        enableSorting: false,
        cell: ({ row }) => (
          <Switch
            size="sm"
            checked={row.original.enabled}
            disabled={disabled}
            aria-label={bi(locale, "启用规则", "Toggle rule")}
            onCheckedChange={(checked) => onToggleRule(row.original.id, Boolean(checked))}
          />
        ),
      },
      {
        accessorKey: "name",
        header: t("admin.alerts.ruleName"),
        cell: ({ row }) => {
          const rule = row.original;
          return (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onEditRule(rule)}
                className="text-left text-sm font-[450] text-foreground transition-colors hover:underline focus-visible:underline focus-visible:outline-none"
              >
                {ruleDisplayName(rule, locale)}
              </button>
              {rule.metric === OFFLINE_ALERT_RULE_ID ? (
                <Badge variant="outline" className="text-[10px]">
                  {bi(locale, "内置", "Built-in")}
                </Badge>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "condition",
        header: t("admin.alerts.condition"),
        accessorFn: (rule) =>
          ruleConditionText(
            rule.metric === OFFLINE_ALERT_RULE_ID && effectiveOfflineSec !== null
              ? { ...rule, durationSec: effectiveOfflineSec }
              : rule,
            locale
          ),
        cell: ({ getValue }) => (
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {String(getValue())}
          </span>
        ),
      },
      {
        id: "scope",
        header: t("admin.alerts.scope"),
        accessorFn: (rule) => ruleScopeText(rule, locale),
        cell: ({ getValue }) => (
          <span className="text-xs text-muted-foreground">{String(getValue())}</span>
        ),
      },
      {
        id: "channels",
        header: t("admin.alerts.channels"),
        enableSorting: false,
        cell: ({ row }) => (
          <RuleChannelsCell rule={row.original} channels={channels} locale={locale} />
        ),
      },
      {
        id: "status",
        header: t("common.status"),
        enableSorting: false,
        cell: ({ row }) => {
          const rule = row.original;
          if (!rule.enabled) {
            return (
              <Badge variant="outline" className="text-muted-foreground">
                {t("common.disabled")}
              </Badge>
            );
          }
          const firing = ruleStatus?.[rule.id]?.firing || 0;
          if (firing > 0) {
            return (
              <span className="inline-flex h-5 items-center gap-1.5 rounded-[6px] bg-primary px-2 font-mono text-[11px] leading-none text-primary-foreground tabular-nums">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-[#ff1744]" />
                <span>{t("admin.alerts.firingCount", { count: firing })}</span>
              </span>
            );
          }
          return (
            <span className="inline-flex h-5 items-center gap-1.5 rounded-[6px] bg-card px-2 font-mono text-[11px] leading-none text-foreground shadow-[var(--geist-shadow-subtle-2)]">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--ink-terminal)]" />
              <span>{bi(locale, "正常", "Nominal")}</span>
            </span>
          );
        },
      },
      {
        id: "actions",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        enableSorting: false,
        cell: ({ row }) => {
          const rule = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={t("common.edit")}
                onClick={() => onEditRule(rule)}
              >
                <Pencil className="size-3.5" />
              </Button>
              {rule.metric !== OFFLINE_ALERT_RULE_ID ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  aria-label={t("common.delete")}
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => onDeleteRule(rule.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [
      channels,
      disabled,
      effectiveOfflineSec,
      locale,
      onDeleteRule,
      onEditRule,
      onToggleRule,
      ruleStatus,
      t,
    ]
  );

  return (
    <EditorialBandStack>
      <EditorialSectionGrid
        title={bi(locale, "全局离线判定", "Offline Threshold")}
        description={bi(
          locale,
          "控制内置「节点离线」规则的超时时长。",
          "Timeout window for the built-in Node Offline rule across monitored nodes."
        )}
      >
        <OpsFieldRow
          label={bi(locale, "离线判定时间", "Offline Timeout")}
          htmlFor="alerts-offline-minutes"
          hint={bi(
            locale,
            "超过该时长未收到心跳即标记离线并触发告警。",
            "Marks a node offline after missing heartbeats for this duration."
          )}
          error={offlineMinutesError}
          errorId="alerts-offline-minutes-error"
        >
          <div className="flex items-center gap-2">
            <Input
              id="alerts-offline-minutes"
              type="number"
              min={1}
              inputMode="numeric"
              value={offlineMinutes}
              disabled={disabled}
              aria-invalid={Boolean(offlineMinutesError) || undefined}
              className="w-28 font-mono text-xs tabular-nums"
              onChange={(e) => onOfflineMinutesChange(e.target.value)}
            />
            <span className="font-mono text-xs text-muted-foreground">
              {bi(locale, "分钟", "min")}
            </span>
          </div>
        </OpsFieldRow>
      </EditorialSectionGrid>

      <section className="space-y-4">
        <EditorialSectionHeading
          title={bi(locale, "告警规则", "Alert Rules")}
          description={bi(
            locale,
            "覆盖资源、网络、探测、到期与流量配额共 17 项指标，支持实时模拟评估。",
            "Resource, network, probe, expiry, and traffic quota rules with live dry-run preview."
          )}
        />

        <DataTable
          columns={columns}
          data={rules}
          getRowId={(r) => r.id}
          enablePagination={false}
          searchPlaceholder={bi(
            locale,
            "搜索规则名称、指标或条件…",
            "Search rule name, metric, or condition…"
          )}
          toolbarActions={
            <Button type="button" size="sm" disabled={disabled} onClick={onAddRule}>
              <Plus className="size-3.5" />
              <span>{bi(locale, "新增规则", "Add Rule")}</span>
            </Button>
          }
          emptyTitle={bi(locale, "暂无告警规则", "No alert rules configured")}
          emptyDescription={bi(
            locale,
            "创建 CPU、内存、带宽、探测延迟、到期或流量配额告警规则。",
            "Create threshold or lifecycle rules for CPU, memory, bandwidth, probe latency, expiry, or traffic quota."
          )}
          emptyAction={
            <Button type="button" size="sm" disabled={disabled} onClick={onAddRule}>
              <Plus className="size-3.5" />
              <span>{bi(locale, "新增规则", "Add Rule")}</span>
            </Button>
          }
        />
      </section>
    </EditorialBandStack>
  );
}
