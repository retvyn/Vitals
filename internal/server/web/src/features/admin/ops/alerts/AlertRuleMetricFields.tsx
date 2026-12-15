import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ALERT_METRIC_GROUP_LABELS,
  ALERT_METRIC_SPECS,
  OFFLINE_ALERT_RULE_ID,
  alertMetricSpec,
  ruleAlertRatioPct,
  ruleDurationChoices,
  ruleRecoverRatioPct,
  type AlertMetricGroupID,
  type AlertRuleDraft,
} from "@/lib/alert-rules";
import { useI18n } from "@/lib/i18n";
import type { AlertMetric, TestCatalogItem } from "@/lib/types";
import { FieldError, SheetFieldLabel, bi } from "../ops-shared";
import { parseLeadDaysTokens } from "./alerts-model";

const METRIC_GROUPS: readonly AlertMetricGroupID[] = ["resource", "network", "probe", "lifecycle"];
const METRIC_GROUP_LABELS_EN: Record<AlertMetricGroupID, string> = {
  resource: "Resource",
  network: "Network",
  probe: "Probe",
  lifecycle: "Lifecycle",
};
const RATIO_CHOICES = [50, 60, 70, 80, 90, 100] as const;

export interface AlertRuleMetricFieldsProps {
  form: AlertRuleDraft;
  probes: TestCatalogItem[];
  errors: Record<string, string>;
  disabled: boolean;
  onPatch: (next: Partial<AlertRuleDraft>) => void;
  onClearError: (key: string) => void;
}

export function AlertRuleMetricFields({
  form,
  probes,
  errors,
  disabled,
  onPatch,
  onClearError,
}: AlertRuleMetricFieldsProps) {
  const { locale, t } = useI18n();
  const [leadDaysInput, setLeadDaysInput] = useState("");

  const isOffline = form.metric === OFFLINE_ALERT_RULE_ID;
  const spec = alertMetricSpec(form.metric);
  const showOp = spec?.kind === "threshold";
  const showThreshold =
    !isOffline && (spec?.kind === "threshold" || form.metric === "traffic_quota");
  const showDuration = spec?.kind === "threshold";
  const probeNames = useMemo(
    () => Array.from(new Set(probes.map((p) => p.name).filter(Boolean))),
    [probes]
  );
  const ratioPct = ruleAlertRatioPct(form);
  const recoverPct = ruleRecoverRatioPct(form);
  const activeLeadDays = form.leadDays.length > 0 ? form.leadDays : [7, 3, 1];

  const commitLeadDays = (raw: string) => {
    const added = parseLeadDaysTokens(raw);
    if (added.length === 0) return;
    const merged = Array.from(new Set([...form.leadDays, ...added])).sort((a, b) => b - a);
    onPatch({ leadDays: merged });
    setLeadDaysInput("");
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <SheetFieldLabel htmlFor="alert-rule-name">{t("admin.alerts.ruleName")}</SheetFieldLabel>
        <Input
          id="alert-rule-name"
          value={form.name}
          disabled={disabled || isOffline}
          placeholder={bi(locale, "例如：CPU 使用率过高", "e.g. High CPU Usage")}
          aria-invalid={Boolean(errors.name) || undefined}
          onChange={(e) => {
            onPatch({ name: e.target.value });
            onClearError("name");
          }}
        />
        <FieldError message={errors.name} />
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <SheetFieldLabel htmlFor="alert-rule-metric">{t("admin.alerts.metric")}</SheetFieldLabel>
          <Select
            value={form.metric}
            disabled={disabled || isOffline}
            onValueChange={(val) => {
              const nextMetric = val as AlertMetric;
              const nextSpec = alertMetricSpec(nextMetric);
              onPatch({
                metric: nextMetric,
                threshold: nextSpec?.defaultThreshold ?? "0",
                probeName: nextSpec?.needsProbe ? form.probeName : "",
              });
              onClearError("threshold");
              onClearError("probe");
            }}
          >
            <SelectTrigger id="alert-rule-metric" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {isOffline ? (
                <SelectItem value={OFFLINE_ALERT_RULE_ID}>
                  {bi(locale, "节点离线", "Node Offline")}
                </SelectItem>
              ) : (
                METRIC_GROUPS.map((groupId) => (
                  <SelectGroup key={groupId}>
                    <SelectLabel className="font-mono text-[10px] tracking-[0.071em] uppercase">
                      {locale === "en-US"
                        ? METRIC_GROUP_LABELS_EN[groupId]
                        : ALERT_METRIC_GROUP_LABELS[groupId]}
                    </SelectLabel>
                    {ALERT_METRIC_SPECS.filter((item) => item.group === groupId).map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {locale === "en-US" ? item.labelEn : item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))
              )}
            </SelectContent>
          </Select>
        </div>

        {showThreshold ? (
          <div className="space-y-1.5">
            <SheetFieldLabel htmlFor="alert-rule-threshold">
              {t("admin.alerts.condition")}
            </SheetFieldLabel>
            <div className="flex items-center gap-1.5">
              {showOp ? (
                <Select
                  value={form.op}
                  disabled={disabled}
                  onValueChange={(val) => onPatch({ op: val === "lt" ? "lt" : "gt" })}
                >
                  <SelectTrigger className="w-16 font-mono text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="gt" className="font-mono">
                      &gt;
                    </SelectItem>
                    <SelectItem value="lt" className="font-mono">
                      &lt;
                    </SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <span className="px-1.5 font-mono text-xs text-muted-foreground">&ge;</span>
              )}
              <Input
                id="alert-rule-threshold"
                type="number"
                min={0}
                step="any"
                value={form.threshold}
                disabled={disabled}
                aria-invalid={Boolean(errors.threshold) || undefined}
                className="flex-1 font-mono text-xs tabular-nums"
                onChange={(e) => {
                  onPatch({ threshold: e.target.value });
                  onClearError("threshold");
                }}
              />
              {spec?.unit ? (
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {spec.unit}
                </span>
              ) : null}
            </div>
            <FieldError message={errors.threshold} />
          </div>
        ) : null}
      </div>

      {spec?.needsProbe ? (
        <div className="space-y-1.5">
          <SheetFieldLabel htmlFor="alert-rule-probe">
            {bi(locale, "探测目标", "Probe Target")}
          </SheetFieldLabel>
          {probeNames.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">
              {bi(
                locale,
                "尚未配置探测目标，请先前往「探测设置」添加。",
                "No probe targets found. Add targets in Probes first."
              )}
            </p>
          ) : (
            <Select
              value={form.probeName}
              disabled={disabled}
              onValueChange={(val) => {
                onPatch({ probeName: val });
                onClearError("probe");
              }}
            >
              <SelectTrigger id="alert-rule-probe" className="w-full">
                <SelectValue placeholder={bi(locale, "选择探测目标…", "Select probe target…")} />
              </SelectTrigger>
              <SelectContent>
                {probeNames.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <FieldError message={errors.probe} />
        </div>
      ) : null}

      {showDuration ? (
        <div className="space-y-2">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-1.5">
              <SheetFieldLabel htmlFor="alert-rule-duration">
                {t("admin.alerts.duration")}
              </SheetFieldLabel>
              <Select
                value={String(form.durationSec)}
                disabled={disabled}
                onValueChange={(val) => onPatch({ durationSec: Number(val) || 0 })}
              >
                <SelectTrigger
                  id="alert-rule-duration"
                  className="w-full font-mono text-xs tabular-nums"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ruleDurationChoices(locale).map((opt) => (
                    <SelectItem key={opt.value} value={opt.value} className="font-mono text-xs">
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <SheetFieldLabel htmlFor="alert-rule-ratio">
                {t("admin.alerts.ratio")}
              </SheetFieldLabel>
              <Select
                value={String(ratioPct)}
                disabled={disabled || form.durationSec <= 0}
                onValueChange={(val) =>
                  onPatch({ ratio: Math.min(1, Math.max(0.1, Number(val) / 100)) })
                }
              >
                <SelectTrigger
                  id="alert-rule-ratio"
                  className="w-full font-mono text-xs tabular-nums"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RATIO_CHOICES.map((pct) => (
                    <SelectItem
                      key={pct}
                      value={String(pct)}
                      className="font-mono text-xs tabular-nums"
                    >
                      {pct}%
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-[12px] leading-[1.54] text-muted-foreground">
            {form.durationSec > 0
              ? bi(
                  locale,
                  `窗口内超过 ${ratioPct}% 时间越限时告警，降至 ${recoverPct}% 以下时恢复，抑制瞬时毛刺。`,
                  `Fires when >${ratioPct}% of samples breach inside the window; recovers below ${recoverPct}% to suppress flapping.`
                )
              : bi(
                  locale,
                  "每次采样越限即刻触发告警。",
                  "Triggers immediately on each breaching sample."
                )}
          </p>
        </div>
      ) : null}

      {form.metric === "expiry" ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <SheetFieldLabel htmlFor="alert-rule-lead-days">
              {t("admin.alerts.leadDays")}
            </SheetFieldLabel>
            {form.leadDays.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => onPatch({ leadDays: [] })}
              >
                {bi(locale, "恢复默认 (7/3/1)", "Reset (7/3/1)")}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeLeadDays.map((day) => (
              <Badge key={day} variant="secondary" className="gap-1 pr-1 tabular-nums">
                <span>{locale === "en-US" ? `${day}D` : `${day} 天`}</span>
                {form.leadDays.length > 0 ? (
                  <button
                    type="button"
                    aria-label={t("common.delete")}
                    onClick={() => onPatch({ leadDays: form.leadDays.filter((d) => d !== day) })}
                    className="rounded-[2px] p-0.5 hover:bg-muted-foreground/20"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Input
              id="alert-rule-lead-days"
              value={leadDaysInput}
              disabled={disabled}
              placeholder={bi(
                locale,
                "输入提前天数，逗号分隔（如 14, 7, 3, 1）",
                "Days before expiry (e.g. 14, 7, 3, 1)"
              )}
              className="font-mono text-xs tabular-nums"
              onChange={(e) => setLeadDaysInput(e.target.value)}
              onBlur={() => commitLeadDays(leadDaysInput)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitLeadDays(leadDaysInput);
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || !leadDaysInput.trim()}
              onClick={() => commitLeadDays(leadDaysInput)}
            >
              {t("common.add")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
