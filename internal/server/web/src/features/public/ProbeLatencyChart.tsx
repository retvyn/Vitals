import { useEffect, useMemo, useState } from "react";
import { Activity, AlertCircle, RefreshCw } from "lucide-react";
import {
  TelemetryOscilloscope,
  type OscilloscopeSeries,
} from "@/components/canvas";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fetchPublicNodeHistory } from "@/lib/api";
import { getErrorMessage, resolveNodeId } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  buildProbeChartSeries,
  mergeProbeHistoryWithLive,
  PUBLIC_HISTORY_RANGES,
  type LiveProbeSample,
} from "@/lib/latency";
import type {
  NetworkTestResult,
  NodeView,
  PublicHistoryRangeKey,
  PublicNodeHistoryResponse,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  ProbeTargetCards,
  readProbeHistoryCache,
  writeProbeHistoryCache,
} from "./ProbeTargetCards";

const HISTORY_AUTO_SYNC_MS = 15_000;
const MAX_LIVE_PROBE_SAMPLES = 720;

export interface ProbeLatencyChartProps {
  node: NodeView;
}

export function ProbeLatencyChart({ node }: ProbeLatencyChartProps) {
  const { locale, t } = useI18n();
  const nodeId = resolveNodeId(node);

  const [range, setRange] = useState<PublicHistoryRangeKey>("1h");
  const [clipSpikes, setClipSpikes] = useState(true);
  const [focusedProbe, setFocusedProbe] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [fetchState, setFetchState] = useState<{
    requestKey: string;
    data: PublicNodeHistoryResponse | null;
    error: string | null;
  }>({ requestKey: "", data: null, error: null });
  const [liveState, setLiveState] = useState<{
    nodeId: string;
    samples: Record<string, LiveProbeSample[]>;
  }>({ nodeId: "", samples: {} });

  const cacheKey = `${nodeId}::${range}`;
  const requestKey = `${cacheKey}::${refreshTick}`;

  // Initial fetch + silent periodic TSDB revalidation so history stays in sync without flashing.
  useEffect(() => {
    if (!nodeId) return;
    let disposed = false;
    let activeController: AbortController | null = null;

    const loadHistory = (silent: boolean) => {
      if (disposed) return;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      fetchPublicNodeHistory(nodeId, range, controller.signal)
        .then((res) => {
          if (disposed || controller.signal.aborted) return;
          writeProbeHistoryCache(cacheKey, res);
          setFetchState({ requestKey, data: res, error: null });
        })
        .catch((err: unknown) => {
          if (disposed || controller.signal.aborted) return;
          if (silent) return;
          setFetchState({
            requestKey,
            data: null,
            error: getErrorMessage(err, t("public.drawer.historyError")),
          });
        });
    };

    const cached = refreshTick === 0 ? readProbeHistoryCache(cacheKey) : null;
    if (cached) {
      Promise.resolve().then(() => {
        if (!disposed) {
          setFetchState({ requestKey, data: cached, error: null });
        }
      });
    } else {
      loadHistory(false);
    }

    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      loadHistory(true);
    }, HISTORY_AUTO_SYNC_MS);

    const onVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        loadHistory(true);
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    return () => {
      disposed = true;
      window.clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      activeController?.abort();
    };
  }, [cacheKey, nodeId, range, refreshTick, requestKey, t]);

  // Ingest incoming WebSocket probe results immediately into the live tail buffer.
  useEffect(() => {
    if (!nodeId) return;
    const tests = node.stats.network_tests;
    if (!tests || tests.length === 0) return;
    let active = true;
    const fallbackTs =
      node.stats.timestamp && node.stats.timestamp > 0
        ? Math.floor(node.stats.timestamp)
        : Math.floor(Date.now() / 1000);

    Promise.resolve().then(() => {
      if (!active) return;
      setLiveState((prev) => {
        const base = prev.nodeId === nodeId ? prev.samples : {};
        let changed = prev.nodeId !== nodeId;
        const nextSamples: Record<string, LiveProbeSample[]> = { ...base };

        for (const item of tests) {
          const name = String(item.name || "").trim();
          if (!name) continue;
          const ts =
            item.checked_at && item.checked_at > 0
              ? Math.floor(item.checked_at)
              : fallbackTs;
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

          const existing = nextSamples[name] || [];
          const tail = existing.length > 0 ? existing[existing.length - 1] : null;
          if (tail && ts < tail.time) continue;
          if (tail && ts === tail.time) {
            if (tail.latency === lat && tail.loss === loss) continue;
            const copy = existing.slice();
            copy[copy.length - 1] = { time: ts, latency: lat, loss };
            nextSamples[name] = copy;
            changed = true;
          } else {
            const copy =
              existing.length >= MAX_LIVE_PROBE_SAMPLES
                ? existing.slice(existing.length - MAX_LIVE_PROBE_SAMPLES + 1)
                : existing.slice();
            copy.push({ time: ts, latency: lat, loss });
            nextSamples[name] = copy;
            changed = true;
          }
        }

        return changed ? { nodeId, samples: nextSamples } : prev;
      });
    });

    return () => {
      active = false;
    };
  }, [nodeId, node.stats.network_tests, node.stats.timestamp]);

  const loading = fetchState.requestKey !== requestKey;
  const history = fetchState.requestKey === requestKey ? fetchState.data : null;
  const error = fetchState.requestKey === requestKey ? fetchState.error : null;

  const liveSamples = useMemo(
    () => (liveState.nodeId === nodeId ? liveState.samples : {}),
    [liveState, nodeId],
  );

  const effectiveTests = useMemo(
    () => mergeProbeHistoryWithLive(history?.tests, liveSamples, range),
    [history, liveSamples, range],
  );

  const dataset = useMemo(() => {
    if (Object.keys(effectiveTests).length === 0) {
      return { points: [], series: [], rawBySeries: {} };
    }
    return buildProbeChartSeries(effectiveTests, { clipSpikes, interpolateGaps: true });
  }, [effectiveTests, clipSpikes]);

  const lossBySeries = useMemo(() => {
    const out: Record<string, Array<number | null>> = {};
    if (dataset.points.length === 0) return out;

    const timeToIndex = new Map<number, number>();
    dataset.points.forEach((pt, idx) => timeToIndex.set(pt.time, idx));

    for (const [key, entry] of Object.entries(effectiveTests)) {
      const aligned: Array<number | null> = new Array(dataset.points.length).fill(null);
      const times = entry?.times || [];
      const losses = entry?.loss || [];
      for (let i = 0; i < times.length; i += 1) {
        const idx = timeToIndex.get(times[i]);
        if (idx === undefined) continue;
        const val = losses[i];
        aligned[idx] = val === null || val === undefined ? null : Number(val);
      }
      out[key] = aligned;
    }
    return out;
  }, [dataset.points, effectiveTests]);

  const liveProbeMap = useMemo(() => {
    const map = new Map<string, NetworkTestResult>();
    for (const item of node.stats.network_tests || []) {
      map.set(item.name, item);
    }
    return map;
  }, [node.stats.network_tests]);

  const activeFocusedProbe =
    focusedProbe && dataset.series.some((s) => s.key === focusedProbe) ? focusedProbe : null;

  const oscilloscopeSeries = useMemo<OscilloscopeSeries[]>(
    () =>
      dataset.series.map((s) => ({
        key: s.key,
        label: s.label,
        latestMs: s.latestMs,
        avgMs: s.avgMs,
        p95Ms: s.p95Ms,
        lossPct: s.lossPct,
        clippedCount: s.clippedCount,
      })),
    [dataset.series],
  );

  const hiddenSeries = useMemo(() => {
    if (!activeFocusedProbe) return [];
    return dataset.series
      .filter((item) => item.key !== activeFocusedProbe)
      .map((item) => item.key);
  }, [activeFocusedProbe, dataset.series]);

  const totalClipped = dataset.series.reduce((sum, item) => sum + item.clippedCount, 0);

  return (
    <div className="space-y-4">
      {/* Range & Quiet Spike-Clipping Control Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="radiogroup"
          aria-label={locale === "en-US" ? "History time range" : "历史时间范围"}
          className="inline-flex items-center rounded-[6px] bg-card p-0.5 shadow-[var(--geist-shadow-subtle-2)]"
        >
          {PUBLIC_HISTORY_RANGES.map((key) => {
            const active = range === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setRange(key)}
                className={cn(
                  "rounded-[4px] px-2.5 py-1 font-mono text-[11px] uppercase transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {key.toUpperCase()}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Switch
              id={`clip-spikes-${nodeId}`}
              size="sm"
              checked={clipSpikes}
              onCheckedChange={setClipSpikes}
            />
            <Label
              htmlFor={`clip-spikes-${nodeId}`}
              className="cursor-pointer text-[12px] font-normal text-muted-foreground"
            >
              {locale === "en-US" ? "Clip" : "削峰"}
            </Label>
            {clipSpikes && totalClipped > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-default font-mono text-[11px] text-muted-foreground tabular-nums">
                    ({totalClipped})
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <span className="text-[11px]">
                    {t("public.drawer.clippedTip", { count: totalClipped })}
                  </span>
                </TooltipContent>
              </Tooltip>
            ) : null}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("common.refresh")}
            onClick={() => setRefreshTick((v) => v + 1)}
            className="text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive" className="rounded-[6px] shadow-[var(--geist-shadow-subtle-2)]">
          <AlertCircle className="size-4" />
          <AlertTitle className="text-xs font-medium">{t("public.drawer.historyError")}</AlertTitle>
          <AlertDescription className="flex items-center justify-between gap-2 text-xs">
            <span>{error}</span>
            <Button size="xs" variant="outline" onClick={() => setRefreshTick((v) => v + 1)}>
              {t("common.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : loading ? (
        <div className="space-y-3">
          <Skeleton className="h-[244px] w-full rounded-[6px]" />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Skeleton className="h-14 w-full rounded-[6px]" />
            <Skeleton className="h-14 w-full rounded-[6px]" />
          </div>
        </div>
      ) : dataset.points.length === 0 || dataset.series.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-[6px] border border-dashed border-border bg-card py-12 text-center">
          <Activity className="size-4 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">{t("public.drawer.historyEmpty")}</p>
        </div>
      ) : (
        <>
          <TelemetryOscilloscope
            points={dataset.points}
            series={oscilloscopeSeries}
            rawBySeries={dataset.rawBySeries}
            lossBySeries={lossBySeries}
            hiddenSeries={hiddenSeries}
            height={244}
            unit="ms"
            locale={locale}
            showLegend={false}
          />

          <ProbeTargetCards
            series={dataset.series}
            liveProbeMap={liveProbeMap}
            focusedProbe={activeFocusedProbe}
            onToggleFocus={setFocusedProbe}
          />
        </>
      )}
    </div>
  );
}
