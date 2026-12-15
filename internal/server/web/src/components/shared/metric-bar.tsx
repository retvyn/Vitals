import { memo, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type MetricBarTone = "auto" | "primary" | "online" | "warning" | "critical";

interface BraunTickMeterProps {
  value: number | null | undefined;
  ticks?: number;
  label?: ReactNode;
  valueText?: ReactNode;
  detail?: ReactNode;
  warnAt?: number;
  criticalAt?: number;
  highLoadAt?: number;
  size?: "sm" | "md";
  tone?: MetricBarTone;
  inverted?: boolean;
  showPip?: boolean;
  compact?: boolean;
  className?: string;
}

function resolveMetricBarTone(
  value: number | null | undefined,
  warnAt = 75,
  criticalAt = 90
): Exclude<MetricBarTone, "auto"> {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "primary";
  }
  if (value >= criticalAt) return "critical";
  if (value >= warnAt) return "warning";
  return "online";
}

const METER_VB_W = 1000;
const METER_VB_H = 100;
const METER_INSET = 4;

export const BraunTickMeter = memo(function BraunTickMeter({
  value,
  ticks = 24,
  label,
  valueText,
  detail,
  warnAt = 75,
  criticalAt = 90,
  highLoadAt = 88,
  size = "sm",
  tone = "auto",
  inverted = false,
  showPip = true,
  compact = false,
  className,
}: BraunTickMeterProps) {
  const isValid = value !== null && value !== undefined && Number.isFinite(value);
  const clamped = isValid ? Math.min(100, Math.max(0, value)) : 0;
  const resolvedTone = tone === "auto" ? resolveMetricBarTone(value, warnAt, criticalAt) : tone;
  const tickCount = Math.max(8, Math.min(60, Math.round(ticks)));
  const activeCount = isValid
    ? clamped > 0
      ? Math.max(1, Math.round((clamped / 100) * tickCount))
      : 0
    : 0;
  const highThresholdIndex = Math.floor((Math.min(100, Math.max(0, highLoadAt)) / 100) * tickCount);
  const isHighLoad = isValid && (clamped >= highLoadAt || resolvedTone === "critical");

  const displayValue =
    valueText !== undefined ? valueText : isValid ? `${clamped.toFixed(1)}%` : "--";

  const pipColorClass = isHighLoad
    ? "bg-[#ff1744]"
    : resolvedTone === "warning"
      ? inverted
        ? "bg-[#a1a1a1] dark:bg-[#666666]"
        : "bg-[#666666] dark:bg-[#a1a1a1]"
      : "bg-[#297a3a] dark:bg-[#3dd68c]";

  const valueTextClass = isHighLoad
    ? "text-[#ff1744] dark:text-[#ff4d6a]"
    : inverted
      ? "text-white dark:text-[#0a0a0a]"
      : "text-foreground";

  const labelTextClass = inverted
    ? "text-white/60 dark:text-[#0a0a0a]/60"
    : "text-muted-foreground";

  const activeStrokeClass = inverted
    ? "stroke-white dark:stroke-[#0a0a0a]"
    : "stroke-[#171717] dark:stroke-[#ededed]";

  const inactiveStrokeClass = inverted
    ? "stroke-white/20 dark:stroke-black/15"
    : "stroke-[#e5e5e5] dark:stroke-[#262626]";

  const heightClass = size === "md" ? "h-3" : "h-2.5";
  const strokeWidth = tickCount <= 28 ? 1.5 : 1;
  const majorStep = tickCount >= 30 ? 10 : tickCount % 6 === 0 ? 6 : tickCount % 4 === 0 ? 4 : 5;

  const spanX = METER_VB_W - METER_INSET * 2;
  const denom = Math.max(1, tickCount - 1);
  let inactivePath = "";
  let activePath = "";
  let highPath = "";
  for (let index = 0; index < tickCount; index += 1) {
    const x = +(METER_INSET + (index / denom) * spanX).toFixed(1);
    const isMajor = index === 0 || index === tickCount - 1 || (index + 1) % majorStep === 0;
    const yTop = isMajor ? 0 : 26;
    const seg = `M${x} ${yTop}V${METER_VB_H}`;
    if (index < activeCount) {
      if (isHighLoad && index >= highThresholdIndex) {
        highPath += seg;
      } else {
        activePath += seg;
      }
    } else {
      inactivePath += seg;
    }
  }

  const showHeader = !compact && (label !== undefined || valueText !== undefined);
  const meterAriaLabel = typeof label === "string" ? label : undefined;

  return (
    <div className={cn("flex flex-col", compact ? "gap-1" : "gap-1.5", className)}>
      {showHeader ? (
        <div className="flex items-baseline justify-between gap-2">
          {label !== undefined ? (
            <span
              className={cn(
                "truncate font-mono text-[11px] font-normal tracking-[0.04em]",
                labelTextClass
              )}
            >
              {label}
            </span>
          ) : (
            <span />
          )}
          <span className="inline-flex shrink-0 items-center gap-1.5">
            {showPip && isValid ? (
              <span
                aria-hidden="true"
                className={cn("size-[5px] shrink-0 rounded-full", pipColorClass)}
              />
            ) : null}
            <span className={cn("font-mono text-xs font-normal tabular-nums", valueTextClass)}>
              {displayValue}
            </span>
          </span>
        </div>
      ) : null}

      <div
        role="meter"
        aria-label={meterAriaLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={isValid ? Math.round(clamped * 10) / 10 : undefined}
        className={cn("w-full", heightClass)}
      >
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${METER_VB_W} ${METER_VB_H}`}
          preserveAspectRatio="none"
          className="block size-full overflow-visible"
        >
          {inactivePath ? (
            <path
              d={inactivePath}
              fill="none"
              strokeWidth={strokeWidth}
              vectorEffect="non-scaling-stroke"
              className={inactiveStrokeClass}
            />
          ) : null}
          {activePath ? (
            <path
              d={activePath}
              fill="none"
              strokeWidth={strokeWidth}
              vectorEffect="non-scaling-stroke"
              className={activeStrokeClass}
            />
          ) : null}
          {highPath ? (
            <path
              d={highPath}
              fill="none"
              strokeWidth={strokeWidth}
              vectorEffect="non-scaling-stroke"
              className="stroke-[#ff1744]"
            />
          ) : null}
        </svg>
      </div>

      {!compact && detail ? (
        <div className={cn("truncate font-mono text-[11px] tabular-nums", labelTextClass)}>
          {detail}
        </div>
      ) : null}
    </div>
  );
});
