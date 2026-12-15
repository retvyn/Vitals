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
import { buildProbeChartSeries, PUBLIC_HISTORY_RANGES } from "@/lib/latency";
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

  useEffect(() => {
    if (!nodeId) return;
    if (refreshTick === 0) {
      const cached = readProbeHistoryCache(cacheKey);
      if (cached) {
        let active = true;
        Promise.resolve().then(() => {
          if (active) {
            setFetchState({ requestKey, data: cached, error: null });
          }
        });
        return () => {
          active = false;
        };
      }
    }

    const controller = new AbortController();
    fetchPublicNodeHistory(nodeId, range, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        writeProbeHistoryCache(cacheKey, res);
        setFetchState({ requestKey, data: res, error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setFetchState({
          requestKey,
          data: null,
          error: getErrorMessage(err, t("public.drawer.historyError")),
        });
      });

    return () => controller.abort();
  }, [cacheKey, nodeId, range, refreshTick, requestKey, t]);

  const loading = fetchState.requestKey !== requestKey;
  const history = fetchState.requestKey === requestKey ? fetchState.data : null;
  const error = fetchState.requestKey === requestKey ? fetchState.error : null;

  const dataset = useMemo(() => {
    if (!history?.tests) return { points: [], series: [], rawBySeries: {} };
    return buildProbeChartSeries(history.tests, { clipSpikes, interpolateGaps: true });
  }, [history, clipSpikes]);

  const lossBySeries = useMemo(() => {
    const out: Record<string, Array<number | null>> = {};
    if (!history?.tests || dataset.points.length === 0) return out;

    const timeToIndex = new Map<number, number>();
    dataset.points.forEach((pt, idx) => timeToIndex.set(pt.time, idx));

    for (const [key, entry] of Object.entries(history.tests)) {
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
  }, [dataset.points, history]);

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
