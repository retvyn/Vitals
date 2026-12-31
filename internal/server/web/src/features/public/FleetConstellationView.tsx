import { useMemo, useState } from "react";
import { GlobalSignalCanvas } from "@/components/canvas/GlobalSignalCanvas";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { formatRegionName, resolveNodeId, resolveNodeName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FleetEmptyState, type FleetEmptyProps } from "./FleetEmptyState";
import {
  formatThroughputPair,
  resolveNodeRegionStamp,
  resolvePublicNodeStatus,
} from "./public-helpers";

export interface FleetConstellationViewProps {
  nodes: NodeView[];
  nowSec: number;
  loading: boolean;
  selectedNodeId: string | null;
  onSelectNode: (node: NodeView) => void;
  emptyProps: FleetEmptyProps;
}

export function FleetConstellationView({
  nodes,
  nowSec,
  loading,
  selectedNodeId,
  onSelectNode,
  emptyProps,
}: FleetConstellationViewProps) {
  const { locale } = useI18n();
  const [focusedRegion, setFocusedRegion] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const regionBuckets = useMemo(() => {
    const map = new Map<string, { iso: string; name: string; count: number }>();
    for (const node of nodes) {
      const stamp = resolveNodeRegionStamp(node);
      if (!stamp.hasLocation || !stamp.iso) continue;
      const existing = map.get(stamp.iso);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(stamp.iso, {
          iso: stamp.iso,
          name: formatRegionName(node.region || stamp.iso, locale),
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.iso.localeCompare(b.iso));
  }, [locale, nodes]);

  const effectiveRegion =
    focusedRegion && regionBuckets.some((item) => item.iso === focusedRegion)
      ? focusedRegion
      : null;

  const railNodes = useMemo(() => {
    if (!effectiveRegion) return nodes;
    return nodes.filter((node) => {
      const stamp = resolveNodeRegionStamp(node);
      return stamp.hasLocation && stamp.iso === effectiveRegion;
    });
  }, [effectiveRegion, nodes]);

  if (loading) {
    return (
      <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
        <Skeleton className="h-[460px] w-full rounded-[6px] lg:col-span-8" />
        <Skeleton className="h-[460px] w-full rounded-[6px] lg:col-span-4" />
      </div>
    );
  }

  if (nodes.length === 0) {
    return <FleetEmptyState {...emptyProps} />;
  }

  const onlineInRail = railNodes.filter(
    (node) => resolvePublicNodeStatus(node, nowSec) === "online"
  ).length;

  return (
    <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
      {/* Frameless Interactive Constellation Globe */}
      <div className="min-w-0 lg:col-span-8">
        <GlobalSignalCanvas
          nodes={nodes}
          nowSec={nowSec}
          height={480}
          selectedNodeId={hoveredNodeId ?? selectedNodeId}
          selectedRegion={effectiveRegion}
          onSelectNode={onSelectNode}
        />
      </div>

      {/* Quiet Minimal Node Rail */}
      <aside className="geist-card flex h-[480px] flex-col overflow-hidden lg:col-span-4">
        <div className="border-b border-border px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-foreground">
              {locale === "en-US" ? "Nodes" : "节点列表"}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {onlineInRail} / {railNodes.length}
            </span>
          </div>

          {regionBuckets.length > 1 ? (
            <div className="mt-2.5 flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setFocusedRegion(null)}
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors",
                  !effectiveRegion
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                )}
              >
                {locale === "en-US" ? "All" : "全部"} {nodes.length}
              </button>
              {regionBuckets.map((bucket) => {
                const active = effectiveRegion === bucket.iso;
                return (
                  <button
                    key={bucket.iso}
                    type="button"
                    title={bucket.name}
                    onClick={() => setFocusedRegion(active ? null : bucket.iso)}
                    className={cn(
                      "rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums transition-colors",
                      active
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    )}
                  >
                    {bucket.iso} {bucket.count}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="divide-y divide-border/70">
            {railNodes.map((node) => {
              const nodeId = resolveNodeId(node);
              const isOnline = resolvePublicNodeStatus(node, nowSec) === "online";
              const region = resolveNodeRegionStamp(node);
              const cpuPct = node.stats.cpu?.usage_percent;
              const isSelected = selectedNodeId === nodeId;

              return (
                <button
                  key={nodeId}
                  type="button"
                  onMouseEnter={() => setHoveredNodeId(nodeId)}
                  onMouseLeave={() => setHoveredNodeId((curr) => (curr === nodeId ? null : curr))}
                  onFocus={() => setHoveredNodeId(nodeId)}
                  onBlur={() => setHoveredNodeId((curr) => (curr === nodeId ? null : curr))}
                  onClick={() => onSelectNode(node)}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-background focus-visible:bg-background focus-visible:outline-none",
                    isSelected && "bg-background"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-[6px] shrink-0 rounded-full",
                        isOnline
                          ? "bg-[#297a3a] dark:bg-[#3dd68c]"
                          : "bg-[#a8a8a8] dark:bg-[#525252]"
                      )}
                    />
                    <span className="truncate text-[13px] font-medium tracking-[-0.015em] text-foreground">
                      {resolveNodeName(node)}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {region.shortLoc}
                    </span>
                  </div>

                  {!isOnline ? (
                    <span className="shrink-0 rounded-[4px] bg-destructive/10 px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]">
                      {locale === "en-US" ? "Offline" : "离线"}
                    </span>
                  ) : (
                    <div className="flex shrink-0 items-center gap-2.5 font-mono text-[11px] tabular-nums">
                      <span
                        className={cn(
                          typeof cpuPct === "number" && cpuPct >= 90
                            ? "text-destructive"
                            : "text-foreground"
                        )}
                      >
                        {typeof cpuPct === "number" && Number.isFinite(cpuPct)
                          ? `${Math.round(cpuPct)}%`
                          : "—"}
                      </span>
                      <span className="hidden text-muted-foreground sm:inline">
                        {formatThroughputPair(
                          node.stats.network?.tx_bytes_per_sec,
                          node.stats.network?.rx_bytes_per_sec,
                          " "
                        )}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </ScrollArea>
      </aside>
    </div>
  );
}
