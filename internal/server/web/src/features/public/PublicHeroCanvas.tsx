import { GlobalSignalCanvas } from "@/components/canvas/GlobalSignalCanvas";
import { MicroSparkline } from "@/components/canvas/MicroSparkline";
import { BraunTickMeter } from "@/components/shared/metric-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBinaryBytes, formatByteRate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { FleetMetrics } from "./public-helpers";

export interface PublicHeroCanvasProps {
  metrics: FleetMetrics;
  globeNodes: NodeView[];
  nowSec: number;
  selectedNodeId: string | null;
  selectedRegion: string | null;
  onSelectNode: (node: NodeView) => void;
  fleetThroughputHistory: number[];
  loading?: boolean;
}

export function PublicHeroCanvas({
  metrics,
  globeNodes,
  nowSec,
  selectedNodeId,
  selectedRegion,
  onSelectNode,
  fleetThroughputHistory,
  loading = false,
}: PublicHeroCanvasProps) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";
  const isCompact = !loading && globeNodes.length <= 2;

  const statusDotClass =
    metrics.total === 0
      ? "bg-[#a8a8a8] dark:bg-[#666666]"
      : metrics.online > 0
        ? "bg-[#297a3a] dark:bg-[#3dd68c]"
        : "bg-[#a8a8a8] dark:bg-[#666666]";

  const capacityItems: Array<{
    key: string;
    label: string;
    percent: number | null;
    detail: string;
  }> = [
    {
      key: "cpu",
      label: "CPU",
      percent: metrics.avgCpuPercent,
      detail:
        metrics.totalCores > 0
          ? isEn
            ? `${metrics.totalCores} Cores`
            : `${metrics.totalCores} 核`
          : "—",
    },
    {
      key: "mem",
      label: isEn ? "Memory" : "内存",
      percent: metrics.memPercent,
      detail:
        metrics.memTotalBytes > 0
          ? `${formatBinaryBytes(metrics.memUsedBytes)} / ${formatBinaryBytes(metrics.memTotalBytes)}`
          : "—",
    },
    {
      key: "disk",
      label: isEn ? "Storage" : "存储",
      percent: metrics.diskPercent,
      detail:
        metrics.diskTotalBytes > 0
          ? `${formatBinaryBytes(metrics.diskUsedBytes)} / ${formatBinaryBytes(metrics.diskTotalBytes)}`
          : "—",
    },
  ];

  return (
    <section
      aria-label={isEn ? "Fleet telemetry overview" : "集群实时概览"}
      className="relative w-full border-b border-border bg-background"
    >
      <div className="mx-auto grid w-full max-w-[1280px] grid-cols-1 items-center gap-6 px-4 py-6 sm:px-6 md:grid-cols-[minmax(240px,0.84fr)_minmax(0,1.16fr)] lg:gap-10 lg:px-8 lg:py-8">
        {/* Left Column: Frameless Interactive 3D Dot-Matrix Globe */}
        <div className="min-w-0">
          <GlobalSignalCanvas
            nodes={globeNodes}
            nowSec={nowSec}
            height={isCompact ? 236 : 272}
            selectedNodeId={selectedNodeId}
            selectedRegion={selectedRegion}
            onSelectNode={onSelectNode}
          />
        </div>

        {/* Right Column: Redesigned Live Fleet Telemetry Instrument Panel */}
        <div className="geist-card flex min-w-0 flex-col p-5 sm:p-6">
          {loading ? (
            <div className="flex min-h-[214px] flex-col justify-between">
              <div className="flex items-center justify-between border-b border-border pb-3.5">
                <Skeleton className="h-4 w-44 rounded-[4px]" />
                <Skeleton className="h-3.5 w-32 rounded-[4px]" />
              </div>
              <div className="flex items-center justify-between border-b border-border py-4">
                <Skeleton className="h-10 w-64 rounded-[4px]" />
                <Skeleton className="h-7 w-[104px] rounded-[4px]" />
              </div>
              <div className="grid grid-cols-1 gap-4 pt-4 sm:grid-cols-3">
                <Skeleton className="h-14 w-full rounded-[4px]" />
                <Skeleton className="h-14 w-full rounded-[4px]" />
                <Skeleton className="h-14 w-full rounded-[4px]" />
              </div>
            </div>
          ) : (
            <>
              {/* Band 1: Node Count Summary & Cumulative Transferred Traffic */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3.5">
                <div className="inline-flex flex-wrap items-center gap-2 font-mono text-[12px] text-muted-foreground tabular-nums">
                  <span
                    aria-hidden="true"
                    className={cn("size-[6px] shrink-0 rounded-full", statusDotClass)}
                  />
                  {metrics.total === 0 ? (
                    <span>{isEn ? "Awaiting nodes" : "等待节点接入"}</span>
                  ) : (
                    <>
                      <span>
                        <strong className="font-medium text-foreground">{metrics.online}</strong>{" "}
                        {isEn ? "Online" : "在线"}
                      </span>
                      {metrics.offline > 0 ? (
                        <span>
                          · {metrics.offline} {isEn ? "Offline" : "离线"}
                        </span>
                      ) : null}
                      <span>
                        / {metrics.total} {isEn ? (metrics.total === 1 ? "Node" : "Nodes") : "节点"}
                      </span>
                      {metrics.regionCount > 1 ? (
                        <span>
                          · {metrics.regionCount} {isEn ? "Regions" : "地区"}
                        </span>
                      ) : null}
                    </>
                  )}
                </div>

                <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {isEn ? "Total" : "累计"} ↑ {formatBinaryBytes(metrics.totalSent)} · ↓{" "}
                  {formatBinaryBytes(metrics.totalRecv)}
                </div>
              </div>

              {/* Band 2: Real-Time Upstream / Downstream Bandwidth & Waveform */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border py-4">
                <div className="flex flex-wrap items-center gap-6 sm:gap-8">
                  <div className="flex flex-col">
                    <span className="font-mono text-[10px] tracking-[0.06em] text-muted-foreground uppercase">
                      {isEn ? "Upstream" : "上行速率"}
                    </span>
                    <span className="mt-1.5 font-mono text-[20px] leading-none font-[450] tracking-[-0.03em] text-foreground tabular-nums sm:text-[22px]">
                      ↑ {formatByteRate(metrics.txRate)}
                    </span>
                  </div>

                  <div aria-hidden="true" className="hidden h-8 w-px bg-border sm:block" />

                  <div className="flex flex-col">
                    <span className="font-mono text-[10px] tracking-[0.06em] text-muted-foreground uppercase">
                      {isEn ? "Downstream" : "下行速率"}
                    </span>
                    <span className="mt-1.5 font-mono text-[20px] leading-none font-[450] tracking-[-0.03em] text-foreground tabular-nums sm:text-[22px]">
                      ↓ {formatByteRate(metrics.rxRate)}
                    </span>
                  </div>
                </div>

                <MicroSparkline
                  data={fleetThroughputHistory}
                  variant="terminal"
                  width={104}
                  height={28}
                  showBaseline={false}
                  ariaLabel={isEn ? "Live throughput trend" : "实时吞吐趋势"}
                />
              </div>

              {/* Band 3: Aggregate Fleet Compute, Memory & Storage Pool */}
              <div className="grid grid-cols-1 gap-4 pt-4 sm:grid-cols-3">
                {capacityItems.map((item) => {
                  const isValid = item.percent !== null && Number.isFinite(item.percent);
                  const pct = isValid ? Math.min(100, Math.max(0, item.percent as number)) : null;
                  const isHigh = pct !== null && pct >= 90;
                  return (
                    <div key={item.key} className="flex min-w-0 flex-col gap-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono text-[10px] tracking-[0.06em] text-muted-foreground uppercase">
                          {item.label}
                        </span>
                        <span
                          className={cn(
                            "font-mono text-[15px] leading-none font-[450] tracking-[-0.02em] tabular-nums",
                            !isValid
                              ? "text-muted-foreground"
                              : isHigh
                                ? "text-[#ff1744] dark:text-[#ff4d6a]"
                                : "text-foreground"
                          )}
                        >
                          {pct !== null ? `${Math.round(pct)}%` : "—"}
                        </span>
                      </div>
                      <BraunTickMeter value={pct} ticks={16} compact label={item.label} />
                      <span
                        className="truncate font-mono text-[10px] text-muted-foreground tabular-nums"
                        title={item.detail}
                      >
                        {item.detail}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
