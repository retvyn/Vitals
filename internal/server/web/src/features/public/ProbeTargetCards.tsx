import { RotateCcw } from "lucide-react";
import { resolveTraceStyles } from "@/components/canvas/oscilloscope-renderer";
import { Button } from "@/components/ui/button";
import { formatLatency } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { LiveProbeSample, ProbeChartSeriesMeta } from "@/lib/latency";
import { useTheme } from "@/lib/theme";
import type { NetworkTestResult, PublicNodeHistoryResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

const HISTORY_CACHE_TTL_MS = 30_000;
const HISTORY_CACHE_MAX = 60;
const MAX_LIVE_PROBE_SAMPLES = 720;
const EMPTY_LIVE_SAMPLES: Record<string, LiveProbeSample[]> = {};

const historyCache = new Map<string, { data: PublicNodeHistoryResponse; fetchedAt: number }>();

const liveSamplesByNode = new Map<string, Record<string, LiveProbeSample[]>>();
const liveSampleListeners = new Set<() => void>();

export function subscribeLiveProbeSamples(listener: () => void): () => void {
  liveSampleListeners.add(listener);
  return () => {
    liveSampleListeners.delete(listener);
  };
}

export function getLiveProbeSamples(nodeId: string): Record<string, LiveProbeSample[]> {
  return liveSamplesByNode.get(nodeId) ?? EMPTY_LIVE_SAMPLES;
}

export function ingestLiveProbeSamples(
  nodeId: string,
  tests: ReadonlyArray<NetworkTestResult> | undefined,
  fallbackTs: number
): void {
  if (!nodeId || !tests || tests.length === 0) return;
  const base = liveSamplesByNode.get(nodeId) ?? EMPTY_LIVE_SAMPLES;
  let changed = false;
  let nextSamples: Record<string, LiveProbeSample[]> | null = null;

  for (const item of tests) {
    const name = String(item.name || "").trim();
    if (!name) continue;
    const ts = item.checked_at && item.checked_at > 0 ? Math.floor(item.checked_at) : fallbackTs;
    if (!Number.isFinite(ts) || ts <= 0) continue;

    const lat =
      item.status === "ok" &&
      typeof item.latency_ms === "number" &&
      Number.isFinite(item.latency_ms) &&
      item.latency_ms >= 0
        ? item.latency_ms
        : null;
    const loss =
      typeof item.packet_loss === "number" && Number.isFinite(item.packet_loss)
        ? item.packet_loss
        : item.status === "ok"
          ? 0
          : 100;

    const current = (nextSamples ?? base)[name] || [];
    const tail = current.length > 0 ? current[current.length - 1] : null;
    if (tail && ts < tail.time) continue;
    if (tail && ts === tail.time) {
      if (tail.latency === lat && tail.loss === loss) continue;
      if (!nextSamples) nextSamples = { ...base };
      const copy = current.slice();
      copy[copy.length - 1] = { time: ts, latency: lat, loss };
      nextSamples[name] = copy;
      changed = true;
    } else {
      if (!nextSamples) nextSamples = { ...base };
      const copy =
        current.length >= MAX_LIVE_PROBE_SAMPLES
          ? current.slice(current.length - MAX_LIVE_PROBE_SAMPLES + 1)
          : current.slice();
      copy.push({ time: ts, latency: lat, loss });
      nextSamples[name] = copy;
      changed = true;
    }
  }

  if (changed && nextSamples) {
    liveSamplesByNode.delete(nodeId);
    liveSamplesByNode.set(nodeId, nextSamples);
    while (liveSamplesByNode.size > HISTORY_CACHE_MAX) {
      const oldest = liveSamplesByNode.keys().next().value;
      if (oldest) liveSamplesByNode.delete(oldest);
      else break;
    }
    for (const listener of liveSampleListeners) listener();
  }
}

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
  const swatches = resolveTraceStyles(resolvedTheme === "dark");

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
          const live = liveProbeMap.get(item.label);
          const isFocused = focusedProbe === item.key;
          const isDimmed = Boolean(focusedProbe) && !isFocused;
          const swatch = isFocused ? swatches[0] : swatches[idx % swatches.length];
          const dashArray = swatch.dash.length > 0 ? swatch.dash.join(" ") : undefined;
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
              title={item.label}
              className={cn(
                "flex flex-col gap-1.5 rounded-[6px] bg-card px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                isFocused
                  ? "shadow-[0_0_0_1.5px_var(--foreground)]"
                  : "shadow-[var(--geist-shadow-subtle-2)] hover:bg-background",
                isDimmed && "opacity-45"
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
                      strokeDasharray={dashArray}
                    />
                  </svg>
                  <span className="truncate text-[13px] font-medium tracking-[-0.015em] text-foreground">
                    {item.label}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                  <span
                    className={cn(
                      live && live.status !== "ok" ? "text-destructive" : "text-foreground"
                    )}
                  >
                    {formatLatency(liveMs)}
                  </span>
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
                  {t("public.drawer.loss")} {liveLoss !== null ? `${liveLoss.toFixed(1)}%` : "—"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
