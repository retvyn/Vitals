import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatLatency } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { ProbeChartSeriesMeta } from "@/lib/latency";
import { useTheme } from "@/lib/theme";
import type { NetworkTestResult, PublicNodeHistoryResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

const HISTORY_CACHE_TTL_MS = 30_000;
const HISTORY_CACHE_MAX = 60;
const historyCache = new Map<
  string,
  { data: PublicNodeHistoryResponse; fetchedAt: number }
>();

export function readProbeHistoryCache(key: string): PublicNodeHistoryResponse | null {
  const entry = historyCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > HISTORY_CACHE_TTL_MS) {
    historyCache.delete(key);
    return null;
  }
  return entry.data;
}

export function writeProbeHistoryCache(key: string, data: PublicNodeHistoryResponse): void {
  historyCache.delete(key);
  historyCache.set(key, { data, fetchedAt: Date.now() });
  while (historyCache.size > HISTORY_CACHE_MAX) {
    const oldest = historyCache.keys().next().value;
    if (oldest) historyCache.delete(oldest);
    else break;
  }
}

interface TraceSwatch {
  stroke: string;
  dashArray?: string;
}

function resolveLegendSwatches(isDark: boolean): TraceSwatch[] {
  return [
    { stroke: isDark ? "#ededed" : "#171717" },
    { stroke: isDark ? "#3dd68c" : "#297a3a" },
    { stroke: isDark ? "#a1a1a1" : "#4d4d4d", dashArray: "5 3" },
    { stroke: isDark ? "#737373" : "#7d7d7d", dashArray: "2 2.5" },
    { stroke: isDark ? "#c9c9c9" : "#666666", dashArray: "6 2.5 1.5 2.5" },
  ];
}

export function ProbeTargetCards({
  series,
  liveProbeMap,
  focusedProbe,
  onToggleFocus,
}: {
  series: ProbeChartSeriesMeta[];
  liveProbeMap: Map<string, NetworkTestResult>;
  focusedProbe: string | null;
  onToggleFocus: (key: string | null) => void;
}) {
  const { locale, t } = useI18n();
  const { resolvedTheme } = useTheme();
  const swatches = resolveLegendSwatches(resolvedTheme === "dark");

  return (
    <div className="space-y-2">
      {focusedProbe ? (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onToggleFocus(null)}
            className="text-[11px] text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            <span>{locale === "en-US" ? "Show all" : "显示全部"}</span>
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {series.map((item, idx) => {
          const live = liveProbeMap.get(item.key);
          const isFocused = focusedProbe === item.key;
          const isDimmed = Boolean(focusedProbe) && !isFocused;
          const swatch = isFocused ? swatches[0] : swatches[idx % swatches.length];
          const liveMs =
            live && live.status === "ok" && typeof live.latency_ms === "number"
              ? live.latency_ms
              : item.latestMs;
          const liveLoss =
            live && typeof live.packet_loss === "number" ? live.packet_loss : item.lossPct;
          const hasLoss = typeof liveLoss === "number" && liveLoss > 0;

          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={isFocused}
              onClick={() => onToggleFocus(isFocused ? null : item.key)}
              title={
                live
                  ? live.port
                    ? `${live.host}:${live.port}`
                    : live.host
                  : item.label
              }
              className={cn(
                "flex flex-col gap-1.5 rounded-[6px] bg-card px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                isFocused
                  ? "shadow-[0_0_0_1.5px_var(--foreground)]"
                  : "shadow-[var(--geist-shadow-subtle-2)] hover:bg-background",
                isDimmed && "opacity-45",
              )}
            >
              {/* Line 1: Trace Swatch + Name | Latest RTT + Protocol */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <svg
                    width="16"
                    height="6"
                    viewBox="0 0 16 6"
                    aria-hidden="true"
                    className="shrink-0"
                  >
                    <line
                      x1="0"
                      y1="3"
                      x2="16"
                      y2="3"
                      stroke={swatch.stroke}
                      strokeWidth="1.5"
                      strokeDasharray={swatch.dashArray}
                    />
                  </svg>
                  <span className="truncate text-[13px] font-medium tracking-[-0.015em] text-foreground">
                    {item.label}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                  <span
                    className={cn(
                      live && live.status !== "ok"
                        ? "text-destructive"
                        : "text-foreground",
                    )}
                  >
                    {formatLatency(liveMs)}
                  </span>
                  {live?.type ? (
                    <span className="text-[10px] uppercase text-muted-foreground">
                      {live.type}
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Line 2: Compact Avg · P95 · Loss */}
              <div className="flex items-center gap-2 pl-6 font-mono text-[11px] text-muted-foreground tabular-nums">
                <span>
                  {t("public.drawer.avg")} {formatLatency(item.avgMs)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t("public.drawer.p95")} {formatLatency(item.p95Ms)}
                </span>
                <span aria-hidden="true">·</span>
                <span className={cn(hasLoss && "text-destructive")}>
                  {t("public.drawer.loss")}{" "}
                  {liveLoss !== null ? `${liveLoss.toFixed(1)}%` : "—"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
