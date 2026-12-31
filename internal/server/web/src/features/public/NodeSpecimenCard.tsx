import { memo } from "react";
import { BraunTickMeter } from "@/components/shared/metric-bar";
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

export const NodeSpecimenCard = memo(function NodeSpecimenCard({
  node,
  nowSec,
  onSelect,
}: NodeSpecimenCardProps) {
  const { locale, t } = useI18n();
  const name = resolveNodeName(node);
  const isOnline = resolvePublicNodeStatus(node, nowSec) === "online";
  const regionStamp = resolveNodeRegionStamp(node);
  const shortOs = formatShortOS(node.stats.os);
  const headerTooltip = [
    regionStamp.hasLocation ? formatRegionName(node.region || regionStamp.iso, locale) : "Local",
    node.stats.os,
  ]
    .filter(Boolean)
    .join(" — ");

  const disk = formatDiskMetricSummary(node);
  const quota = formatTrafficQuota(node);
  const quotaTooltip = formatNodeQuotaTooltip(node, locale);
  const expiry = formatNodeExpiryBadge(node, locale, nowSec);

  const cpuUsage = isOnline ? (node.stats.cpu?.usage_percent ?? null) : null;
  const memUsage = isOnline ? (node.stats.memory?.used_percent ?? null) : null;
  const diskUsage = isOnline ? disk.percent : null;

  const showQuotaException = quota.percent !== null && quota.percent >= 80;
  const showExpiryException = expiry.isException && Boolean(expiry.shortLabel);

  const metrics: Array<{ key: string; label: string; value: number | null }> = [
    { key: "cpu", label: t("public.card.cpu"), value: cpuUsage },
    { key: "mem", label: t("public.card.memory"), value: memUsage },
    { key: "disk", label: t("public.card.disk"), value: diskUsage },
  ];

  const offlineDur = isOnline ? "" : formatOfflineDuration(node, locale, nowSec);
  const offlineLabel =
    offlineDur && offlineDur !== "—"
      ? `${locale === "en-US" ? "Offline" : "离线"} ${offlineDur}`
      : locale === "en-US"
        ? "Offline"
        : "离线";
  const throughputText = isOnline
    ? formatThroughputPair(
        node.stats.network?.tx_bytes_per_sec,
        node.stats.network?.rx_bytes_per_sec,
        "  "
      )
    : "";

  return (
    <article
      className={cn(
        "geist-card group relative flex flex-col justify-between p-5 text-left transition-[box-shadow,opacity,transform] duration-150 ease-[var(--ease-out-expo)] active:scale-[0.995]",
        "hover:shadow-[0_0_0_1px_rgba(23,23,23,0.22),0_0_0_2px_var(--background)] dark:hover:shadow-[0_0_0_1px_rgba(237,237,237,0.24),0_0_0_2px_var(--background)]",
        !isOnline && "opacity-75 focus-within:opacity-100 hover:opacity-100"
      )}
    >
      <button
        type="button"
        onClick={() => onSelect(node)}
        aria-label={name}
        className="absolute inset-0 z-[1] cursor-pointer rounded-[6px] focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none"
      />
      {/* Zone 1: Quiet Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-label={isOnline ? t("common.online") : t("common.offline")}
            className={cn(
              "size-[6px] shrink-0 rounded-full",
              isOnline ? "bg-[#297a3a] dark:bg-[#3dd68c]" : "bg-[#a8a8a8] dark:bg-[#525252]"
            )}
          />
          <h3 className="truncate text-[15px] leading-snug font-medium tracking-[-0.02em] text-foreground">
            {name}
          </h3>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <span
              onClick={() => onSelect(node)}
              className="relative z-10 inline-flex shrink-0 cursor-pointer items-center gap-2 text-[11px] text-muted-foreground"
            >
              {regionStamp.shortLoc ? (
                <span className="font-mono">{regionStamp.shortLoc}</span>
              ) : null}
              {shortOs !== "—" ? <span>{shortOs}</span> : null}
              {!regionStamp.shortLoc && shortOs === "—" ? "—" : null}
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">
            <span className="text-[11px]">{headerTooltip || "—"}</span>
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Zone 2: 3-Column Core Metric Triad (CPU, Memory, Disk) */}
      <div className="my-3 grid grid-cols-3 gap-4 border-y border-border/70 py-3">
        {metrics.map((metric) => {
          const isValid = metric.value !== null && Number.isFinite(metric.value);
          const pct = isValid ? Math.min(100, Math.max(0, metric.value as number)) : null;
          const isHigh = pct !== null && pct >= 90;
          return (
            <div key={metric.key} className="flex min-w-0 flex-col gap-1.5">
              <span className="text-[11px] text-muted-foreground">{metric.label}</span>
              <span
                className={cn(
                  "text-[18px] leading-none font-[450] tracking-[-0.03em] tabular-nums",
                  !isValid
                    ? "text-muted-foreground"
                    : isHigh
                      ? "text-destructive"
                      : "text-foreground"
                )}
              >
                {pct !== null ? `${Math.round(pct)}%` : "—"}
              </span>
              <BraunTickMeter value={pct} ticks={17} compact label={metric.label} />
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
                  onClick={() => onSelect(node)}
                  className={cn(
                    "relative z-10 cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[10px] leading-none font-medium",
                    quota.percent >= 95
                      ? "bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]"
                      : "bg-secondary text-foreground shadow-[var(--geist-shadow-subtle-2)]"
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
                  onClick={() => onSelect(node)}
                  className={cn(
                    "relative z-10 cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[10px] leading-none font-medium",
                    expiry.state === "expired"
                      ? "bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]"
                      : "bg-secondary text-foreground shadow-[var(--geist-shadow-subtle-2)]"
                  )}
                >
                  {expiry.shortLabel}
                  {expiry.renewing ? " ↻" : ""}
                </span>
              </TooltipTrigger>
              <TooltipContent side="top">
                <span className="text-[11px]">{expiry.tooltip}</span>
              </TooltipContent>
            </Tooltip>
          ) : null}

          {!isOnline ? (
            <span className="rounded-[4px] bg-destructive/10 px-1.5 py-0.5 text-[10px] leading-none font-medium text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]">
              {offlineLabel}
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
});
