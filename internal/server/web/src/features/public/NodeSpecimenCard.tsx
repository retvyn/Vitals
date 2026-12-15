import { BraunTickMeter } from "@/components/shared";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRegionName, formatTrafficQuota, formatUptime, resolveNodeName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  formatDiskMetricSummary,
  formatNodeExpiryBadge,
  formatNodeQuotaTooltip,
  formatOfflineDuration,
  formatShortOS,
  formatThroughputPair,
  resolveNodeRegionStamp,
  resolvePublicNodeStatus,
} from "./public-helpers";

export interface NodeSpecimenCardProps {
  node: NodeView;
  nowSec: number;
  onSelect: (node: NodeView) => void;
}

export function NodeSpecimenCard({ node, nowSec, onSelect }: NodeSpecimenCardProps) {
  const { locale, t } = useI18n();
  const name = resolveNodeName(node);
  const isOnline = resolvePublicNodeStatus(node, nowSec) === "online";
  const regionStamp = resolveNodeRegionStamp(node);
  const shortOs = formatShortOS(node.stats.os);
  const headerMeta = [regionStamp.shortLoc, shortOs !== "—" ? shortOs : ""]
    .filter(Boolean)
    .join(" · ");
  const headerTooltip = [
    regionStamp.hasLocation
      ? formatRegionName(node.region || regionStamp.iso, locale)
      : "Local",
    node.stats.os,
  ]
    .filter(Boolean)
    .join(" · ");

  const disk = formatDiskMetricSummary(node);
  const quota = formatTrafficQuota(node);
  const quotaTooltip = formatNodeQuotaTooltip(node, locale);
  const expiry = formatNodeExpiryBadge(node, locale, nowSec);

  const cpuUsage = isOnline ? node.stats.cpu?.usage_percent ?? null : null;
  const memUsage = isOnline ? node.stats.memory?.used_percent ?? null : null;
  const diskUsage = isOnline ? disk.percent : null;

  const showQuotaException = quota.percent !== null && quota.percent >= 80;
  const showExpiryException = expiry.isException && Boolean(expiry.shortLabel);

  const metrics: Array<{ key: string; label: string; value: number | null }> = [
    { key: "cpu", label: "CPU", value: cpuUsage },
    { key: "mem", label: "MEM", value: memUsage },
    { key: "disk", label: "DISK", value: diskUsage },
  ];

  const throughputText = isOnline
    ? formatThroughputPair(
        node.stats.network?.tx_bytes_per_sec,
        node.stats.network?.rx_bytes_per_sec,
        "  ",
      )
    : `${locale === "en-US" ? "Offline" : "离线"} ${formatOfflineDuration(node, locale, nowSec)}`;

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onSelect(node)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(node);
        }
      }}
      className={cn(
        "geist-card group relative flex cursor-pointer flex-col justify-between p-5 text-left transition-[box-shadow,opacity] duration-150",
        "hover:shadow-[0_0_0_1px_rgba(23,23,23,0.22),0_0_0_2px_var(--background)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 dark:hover:shadow-[0_0_0_1px_rgba(237,237,237,0.24),0_0_0_2px_var(--background)]",
        !isOnline && "opacity-75 hover:opacity-100",
      )}
    >
      {/* Zone 1: Quiet Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-label={isOnline ? t("common.online") : t("common.offline")}
            className={cn(
              "size-[6px] shrink-0 rounded-full",
              isOnline
                ? "bg-[#297a3a] dark:bg-[#3dd68c]"
                : "bg-[#a8a8a8] dark:bg-[#525252]",
            )}
          />
          <h3 className="truncate text-[15px] leading-snug font-medium tracking-[-0.02em] text-foreground">
            {name}
          </h3>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <span
              onClick={(e) => e.stopPropagation()}
              className="shrink-0 font-mono text-[11px] text-muted-foreground"
            >
              {headerMeta || "—"}
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">
            <span className="font-mono text-[11px]">{headerTooltip || "—"}</span>
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Zone 2: 3-Column Core Metric Triad (CPU · MEM · DISK) */}
      <div className="my-3 grid grid-cols-3 gap-4 border-y border-border/70 py-3.5">
        {metrics.map((metric) => {
          const isValid = metric.value !== null && Number.isFinite(metric.value);
          const pct = isValid ? Math.min(100, Math.max(0, metric.value as number)) : null;
          const isHigh = pct !== null && pct >= 90;
          return (
            <div key={metric.key} className="flex min-w-0 flex-col gap-1.5">
              <span className="font-mono text-[10px] tracking-[0.071em] uppercase text-muted-foreground">
                {metric.label}
              </span>
              <span
                className={cn(
                  "text-[18px] leading-none font-[450] tracking-[-0.03em] tabular-nums",
                  !isValid
                    ? "text-muted-foreground"
                    : isHigh
                      ? "text-[#ff1744] dark:text-[#ff4d6a]"
                      : "text-foreground",
                )}
              >
                {pct !== null ? `${Math.round(pct)}%` : "—"}
              </span>
              <BraunTickMeter value={pct} ticks={16} compact label={metric.label} />
            </div>
          );
        })}
      </div>

      {/* Zone 3: Single-Line Quiet Footer */}
      <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
        <span className="min-w-0 truncate text-muted-foreground">{throughputText}</span>

        <div className="flex shrink-0 items-center gap-1.5">
          {showQuotaException && quota.percent !== null ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "rounded-[2px] px-1.5 py-0.5 text-[10px] leading-none",
                    quota.percent >= 95
                      ? "bg-[#171717] text-white dark:bg-[#ededed] dark:text-[#0a0a0a]"
                      : "border border-foreground/35 text-foreground",
                  )}
                >
                  {Math.round(quota.percent)}%
                </span>
              </TooltipTrigger>
              <TooltipContent side="top">
                <span className="text-[11px]">{quotaTooltip}</span>
              </TooltipContent>
            </Tooltip>
          ) : null}

          {showExpiryException ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "rounded-[2px] px-1.5 py-0.5 text-[10px] leading-none",
                    expiry.state === "expired"
                      ? "bg-[#171717] text-white dark:bg-[#ededed] dark:text-[#0a0a0a]"
                      : "border border-foreground/35 text-foreground",
                  )}
                >
                  {expiry.shortLabel}
                </span>
              </TooltipTrigger>
              <TooltipContent side="top">
                <span className="text-[11px]">{expiry.tooltip}</span>
              </TooltipContent>
            </Tooltip>
          ) : null}

          {!isOnline ? (
            <span className="rounded-[2px] bg-[#171717] px-1.5 py-0.5 text-[10px] leading-none text-white dark:bg-[#ededed] dark:text-[#0a0a0a]">
              {locale === "en-US" ? "Offline" : "离线"}
            </span>
          ) : (
            <span className="text-muted-foreground">
              {formatUptime(node.stats.uptime_sec, locale)}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
