import { BraunTickMeter } from "@/components/shared";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatBinaryBytes, formatTrafficModeLabel } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView, TrafficLimitType } from "@/lib/types";
import {
  TRAFFIC_QUOTA_UNITS,
  normalizeTrafficLimitType,
  type NodeFormState,
  type TrafficQuotaUnit,
} from "./node-form-utils";

export interface NodeQuotaSectionProps {
  node: NodeView;
  form: NodeFormState;
  disabled: boolean;
  onPatch: <K extends keyof NodeFormState>(key: K, value: NodeFormState[K]) => void;
}

export function NodeQuotaSection({ node, form, disabled, onPatch }: NodeQuotaSectionProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";

  const usedBytes = Number(node.traffic_used_bytes || 0);
  const limitBytes = Number(node.traffic_limit_bytes || 0);
  const cycleStart = Number(node.traffic_cycle_start || 0);
  const hasUsage = usedBytes > 0 || limitBytes > 0 || cycleStart > 0;
  const usagePct =
    limitBytes > 0 ? Math.min(100, Math.max(0, (usedBytes / limitBytes) * 100)) : null;
  const quotaEmpty = !form.trafficLimitValue.trim();

  const cycleStartLabel =
    cycleStart > 0
      ? new Date(cycleStart * 1000).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : "";

  return (
    <div className="space-y-5">
      {hasUsage ? (
        <div className="geist-card p-4">
          {limitBytes > 0 ? (
            <BraunTickMeter
              size="md"
              ticks={40}
              warnAt={80}
              criticalAt={90}
              value={usagePct}
              label={isEn ? "CURRENT BILLING CYCLE" : "本周期流量用量"}
              valueText={`${formatBinaryBytes(usedBytes)} / ${formatBinaryBytes(limitBytes)} (${(usagePct ?? 0).toFixed(1)}%)`}
              detail={
                cycleStartLabel
                  ? isEn
                    ? `CYCLE START ${cycleStartLabel} · MODE ${formatTrafficModeLabel(node.traffic_limit_type, locale)}`
                    : `周期起始 ${cycleStartLabel} · 统计方式 ${formatTrafficModeLabel(node.traffic_limit_type, locale)}`
                  : undefined
              }
            />
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="geist-eyebrow text-muted-foreground">
                {isEn ? "CURRENT CYCLE USED (UNLIMITED)" : "本周期已用流量（不限量）"}
              </span>
              <span className="font-mono text-sm text-foreground tabular-nums">
                {formatBinaryBytes(usedBytes)}
              </span>
            </div>
          )}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="node-quota-limit" className="geist-eyebrow text-muted-foreground">
          {isEn ? "MONTHLY TRAFFIC QUOTA" : "月流量配额上限"}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id="node-quota-limit"
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            disabled={disabled}
            value={form.trafficLimitValue}
            onChange={(e) => onPatch("trafficLimitValue", e.target.value)}
            placeholder={isEn ? "Leave blank for unlimited" : "留空表示不限量"}
            className="flex-1 font-mono tabular-nums"
          />
          <Select
            disabled={disabled}
            value={form.trafficLimitUnit}
            onValueChange={(v) => {
              if (v === "GiB" || v === "TiB") {
                onPatch("trafficLimitUnit", v as TrafficQuotaUnit);
              }
            }}
          >
            <SelectTrigger aria-label={isEn ? "Quota unit" : "配额单位"} className="w-24 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TRAFFIC_QUOTA_UNITS.map((unit) => (
                <SelectItem key={unit} value={unit} className="font-mono">
                  {unit}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="text-xs text-muted-foreground">
          {isEn
            ? "Binary units (1 TiB = 1024 GiB). Clear or set 0 to disable quota enforcement."
            : "采用二进制单位（1 TiB = 1024 GiB）；留空或填 0 表示不限量。"}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="node-quota-type" className="geist-eyebrow text-muted-foreground">
            {t("admin.servers.trafficType")}
          </Label>
          <Select
            disabled={disabled || quotaEmpty}
            value={form.trafficLimitType}
            onValueChange={(v) =>
              onPatch("trafficLimitType", normalizeTrafficLimitType(v) as TrafficLimitType)
            }
          >
            <SelectTrigger id="node-quota-type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="sum">{formatTrafficModeLabel("sum", locale)}</SelectItem>
              <SelectItem value="max">{formatTrafficModeLabel("max", locale)}</SelectItem>
              <SelectItem value="up">{formatTrafficModeLabel("up", locale)}</SelectItem>
              <SelectItem value="down">{formatTrafficModeLabel("down", locale)}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="node-quota-reset-day" className="geist-eyebrow text-muted-foreground">
            {t("admin.servers.trafficResetDay")}
          </Label>
          <Select
            disabled={disabled || quotaEmpty}
            value={form.trafficResetDay}
            onValueChange={(v) => onPatch("trafficResetDay", v)}
          >
            <SelectTrigger id="node-quota-reset-day" className="w-full tabular-nums">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">
                {isEn ? "Unset (Clear / Default 1st)" : "清除 / 默认每月 1 日"}
              </SelectItem>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                <SelectItem key={day} value={String(day)} className="tabular-nums">
                  {isEn ? `Day ${day} of month` : `每月 ${day} 日`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
