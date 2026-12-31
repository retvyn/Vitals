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

function buildQuarterGraduationSets(tickCount: number): {
  major: Set<number>;
  mid: Set<number>;
} {
  const last = tickCount - 1;
  const major = new Set<number>([
    0,
    Math.round(last * 0.25),
    Math.round(last * 0.5),
    Math.round(last * 0.75),
    last,
  ]);
  const mid = new Set<number>();
  if (tickCount >= 33) {
    for (const frac of [0.125, 0.375, 0.625, 0.875]) {
      const idx = Math.round(last * frac);
      if (!major.has(idx)) mid.add(idx);
    }
  }
  return { major, mid };
}

export const BraunTickMeter = memo(function BraunTickMeter({
  value,
  ticks = 21,
  label,
  valueText,
  detail,
  warnAt = 75,
  criticalAt = 90,
  highLoadAt = 90,
  size = "sm",
  tone = "auto",
  inverted = false,
  showPip = false,
  compact = false,
  className,
}: BraunTickMeterProps) {
  const isValid = value !== null && value !== undefined && Number.isFinite(value);
  const clamped = isValid ? Math.min(100, Math.max(0, value)) : 0;
  const resolvedTone = tone === "auto" ? resolveMetricBarTone(value, warnAt, criticalAt) : tone;
  const tickCount = Math.max(9, Math.min(61, Math.round(ticks)));
  const activeCount = isValid
    ? clamped > 0
      ? Math.max(1, Math.round((clamped / 100) * tickCount))
      : 0
    : 0;
  const isHighLoad = isValid && (clamped >= highLoadAt || resolvedTone === "critical");
  // Analog VU redline band starts at the 75% major graduation tick (minimum 3 active ticks when critical)
  const quarterThreeIndex = Math.round((tickCount - 1) * 0.75);
  const highThresholdIndex = Math.min(quarterThreeIndex, Math.max(0, activeCount - 3));

  const displayValue =
    valueText !== undefined ? valueText : isValid ? `${clamped.toFixed(1)}%` : "--";

  const pipColorClass = isHighLoad
    ? inverted
      ? "bg-[#ff4d6a]"
      : "bg-destructive"
    : resolvedTone === "warning"
      ? inverted
        ? "bg-white/60"
        : "bg-muted-foreground"
      : inverted
        ? "bg-[#3dd68c]"
        : "bg-[var(--ink-terminal)]";

  const valueTextClass = isHighLoad
    ? inverted
      ? "text-[#ff4d6a]"
      : "text-destructive"
    : inverted
      ? "text-white"
      : "text-foreground";

  const labelTextClass = inverted ? "text-white/60" : "text-muted-foreground";
  const activeBarClass = inverted ? "bg-white" : "bg-[#171717] dark:bg-[#ededed]";
  const highBarClass = inverted ? "bg-[#ff4d6a]" : "bg-destructive";
  const inactiveBarClass = inverted ? "bg-white/18" : "bg-[#e3e3e3] dark:bg-[#272727]";

  const heightClass = size === "md" ? "h-3" : "h-2.5";
  const barWidthClass = tickCount >= 33 ? "w-[1.5px]" : "w-[1.5px]";
  const { major, mid } = buildQuarterGraduationSets(tickCount);

  const showHeader = !compact && (label !== undefined || valueText !== undefined);
  const meterAriaLabel = typeof label === "string" ? label : undefined;

  return (
    <div className={cn("flex flex-col", compact ? "gap-1" : "gap-1.5", className)}>
      {showHeader ? (
        <div className="flex items-baseline justify-between gap-2">
          {label !== undefined ? (
            <span className={cn("truncate text-xs font-normal", labelTextClass)}>{label}</span>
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
        className={cn("flex w-full items-end justify-between", heightClass)}
      >
        {Array.from({ length: tickCount }, (_, index) => {
          const isMajor = major.has(index);
          const isMid = mid.has(index);
          const isActive = index < activeCount;
          const isPeak = isActive && isHighLoad && index >= highThresholdIndex;
          return (
            <span
              key={index}
              aria-hidden="true"
              className={cn(
                "shrink-0 rounded-[0.5px]",
                barWidthClass,
                isMajor ? "h-full" : isMid ? "h-[82%]" : "h-[68%]",
                isPeak ? highBarClass : isActive ? activeBarClass : inactiveBarClass
              )}
            />
          );
        })}
      </div>

      {!compact && detail ? (
        <div className={cn("truncate font-mono text-[11px] tabular-nums", labelTextClass)}>
          {detail}
        </div>
      ) : null}
    </div>
  );
});
