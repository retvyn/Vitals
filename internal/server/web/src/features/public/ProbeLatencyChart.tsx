import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Activity, AlertCircle, RefreshCw } from "lucide-react";
import { TelemetryOscilloscope } from "@/components/canvas/TelemetryOscilloscope";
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
} from "@/lib/latency";
import type {
  NetworkTestResult,
  NodeView,
  PublicHistoryRangeKey,
  PublicNodeHistoryResponse,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  getLiveProbeSamples,
  ingestLiveProbeSamples,
  ProbeTargetCards,
  readProbeHistoryCache,
  subscribeLiveProbeSamples,
  writeProbeHistoryCache,
} from "./ProbeTargetCards";

const HISTORY_AUTO_SYNC_MS = 15_000;
const EMPTY_DATASET = {
  points: [],
  series: [],
  rawBySeries: {},
  lossBySeries: {},
};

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

  const cacheKey = `${nodeId}::${range}`;
  const requestKey = `${cacheKey}::${refreshTick}`;
  const [retainedCache, setRetainedCache] = useState<{
    cacheKey: string;
    data: PublicNodeHistoryResponse | null;
  }>(() => ({ cacheKey, data: readProbeHistoryCache(cacheKey) }));

  if (retainedCache.cacheKey !== cacheKey) {
    setRetainedCache({ cacheKey, data: readProbeHistoryCache(cacheKey) });
  }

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
          setRetainedCache({ cacheKey, data: res });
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

    const hasCachedEntry = refreshTick === 0 && Boolean(readProbeHistoryCache(cacheKey));
    loadHistory(hasCachedEntry);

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

  // Ingest incoming WebSocket probe results into the live tail store (notifies only when a new sample arrives).
  useEffect(() => {
    const fallbackTs =
      node.stats.timestamp && node.stats.timestamp > 0
        ? Math.floor(node.stats.timestamp)
        : Math.floor(Date.now() / 1000);
    ingestLiveProbeSamples(nodeId, node.stats.network_tests, fallbackTs);
  }, [nodeId, node.stats.network_tests, node.stats.timestamp]);

  const liveSamples = useSyncExternalStore(
    subscribeLiveProbeSamples,
    () => getLiveProbeSamples(nodeId),
    () => getLiveProbeSamples("")
  );

  const matchedFetch = fetchState.requestKey === requestKey ? fetchState : null;
  const cachedHistory =
    refreshTick === 0 && retainedCache.cacheKey === cacheKey ? retainedCache.data : null;
  const history = matchedFetch?.data ?? cachedHistory;
  const error = matchedFetch?.error ?? null;
  const loading = !history && !error;

  const effectiveTests = useMemo(
    () => mergeProbeHistoryWithLive(history?.tests, liveSamples, range),
    [history, liveSamples, range]
  );

  const dataset = useMemo(() => {
    if (Object.keys(effectiveTests).length === 0) {
      return EMPTY_DATASET;
    }
    return buildProbeChartSeries(effectiveTests, { clipSpikes, interpolateGaps: true });
  }, [effectiveTests, clipSpikes]);

  const liveProbeMap = useMemo(() => {
    const map = new Map<string, NetworkTestResult>();
    for (const item of node.stats.network_tests || []) {
      map.set(item.name, item);
    }
    return map;
  }, [node.stats.network_tests]);

  const activeFocusedProbe =
    focusedProbe && dataset.series.some((s) => s.key === focusedProbe) ? focusedProbe : null;

  const hiddenSeries = useMemo(() => {
    if (!activeFocusedProbe) return [];
    return dataset.series.filter((item) => item.key !== activeFocusedProbe).map((item) => item.key);
  }, [activeFocusedProbe, dataset.series]);

  const totalClipped = dataset.series.reduce((sum, item) => sum + item.clippedCount, 0);

  return (
    <div className="space-y-4">
      {/* Range & Quiet Spike-Clipping Control Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="group"
          aria-label={locale === "en-US" ? "History time range" : "历史时间范围"}
          className="inline-flex items-center rounded-[6px] bg-card p-0.5 shadow-[var(--geist-shadow-subtle-2)]"
        >
          {PUBLIC_HISTORY_RANGES.map((key) => {
            const active = range === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setRange(key)}
                className={cn(
                  "rounded-[4px] px-2.5 py-1 font-mono text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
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
            <Tooltip>
              <TooltipTrigger asChild>
                <Label
                  htmlFor={`clip-spikes-${nodeId}`}
                  className="cursor-pointer text-[12px] font-normal text-muted-foreground"
                >
                  {locale === "en-US" ? "Clip spikes" : "平滑尖峰"}
                </Label>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <span className="text-[11px]">
                  {clipSpikes && totalClipped > 0
                    ? t("public.drawer.clippedTip", { count: totalClipped })
                    : locale === "en-US"
                      ? "Suppresses isolated one-sample latency spikes so baseline trends stay readable."
                      : "抑制单点异常延迟尖峰，避免坐标轴被瞬间毛刺拉扁。"}
                </span>
              </TooltipContent>
            </Tooltip>
            {clipSpikes && totalClipped > 0 ? (
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                ({totalClipped})
              </span>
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
        <Alert
          variant="destructive"
          className="rounded-[6px] shadow-[var(--geist-shadow-subtle-2)]"
        >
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
            series={dataset.series}
            rawBySeries={dataset.rawBySeries}
            lossBySeries={dataset.lossBySeries}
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
