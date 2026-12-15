import type { PublicHistoryRangeKey, TestHistoryEntry } from "./types.ts";

export const PUBLIC_HISTORY_RANGES: readonly PublicHistoryRangeKey[] = [
  "1h",
  "6h",
  "24h",
  "7d",
] as const;

const PUBLIC_HISTORY_WINDOW_SEC: Record<PublicHistoryRangeKey, number> = {
  "1h": 3600,
  "6h": 6 * 3600,
  "24h": 24 * 3600,
  "7d": 7 * 24 * 3600,
};

export interface LiveProbeSample {
  time: number;
  latency: number | null;
  loss: number | null;
}

function normalizeNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function medianInPlaceFloat64(buf: Float64Array, len: number): number {
  for (let a = 1; a < len; a += 1) {
    const val = buf[a];
    let b = a - 1;
    while (b >= 0 && buf[b] > val) {
      buf[b + 1] = buf[b];
      b -= 1;
    }
    buf[b + 1] = val;
  }
  const mid = len >> 1;
  return len & 1 ? buf[mid] : (buf[mid - 1] + buf[mid]) / 2;
}

interface ClipLatencyOptions {
  window?: number;
  k?: number;
  floorMs?: number;
}

interface ClipLatencyResult {
  series: Array<number | null>;
  raw: Map<number, number>;
}

/**
 * Hampel MAD spike-clipping filter: clips isolated upward latency spikes
 * while preserving sustained degradation and null gaps.
 */
export function clipLatencySpikes(
  series: ReadonlyArray<number | null | undefined>,
  options: ClipLatencyOptions = {}
): ClipLatencyResult {
  const windowSize = options.window ?? 7;
  const k = options.k ?? 3;
  const floorMs = options.floorMs ?? 5;
  const half = Math.max(1, Math.floor(Number(windowSize) / 2));
  const values = Array.isArray(series) ? series : [];
  const n = values.length;
  const result: Array<number | null> = values.map((v) => normalizeNumber(v));
  const raw = new Map<number, number>();
  if (n === 0 || !Number.isFinite(half)) {
    return { series: result, raw };
  }

  const maxWin = half * 2 + 1;
  const winBuf = new Float64Array(maxWin);
  const devBuf = new Float64Array(maxWin);
  const norm = new Float64Array(n);
  const meds = new Float64Array(n);
  const outliers = new Uint8Array(n);

  for (let i = 0; i < n; i += 1) {
    const parsed = result[i];
    norm[i] = parsed === null ? Number.NaN : parsed;
  }

  let hasOutlier = false;
  const lastIdx = n - 1;
  const nonNegFloor = floorMs >= 0;
  const kScale = k * 1.4826;

  for (let i = 0; i < n; i += 1) {
    const x = norm[i];
    if (x !== x) continue;
    const start = i > half ? i - half : 0;
    const end = i + half < lastIdx ? i + half : lastIdx;
    let count = 0;
    let below = 0;
    for (let j = start; j <= end; j += 1) {
      const v = norm[j];
      if (v === v) {
        winBuf[count] = v;
        count += 1;
        if (v < x) below += 1;
      }
    }
    if (count < 3) continue;
    if (nonNegFloor && below < (count + 1) >> 1) continue;
    const med = medianInPlaceFloat64(winBuf, count);
    const diff = x - med;
    const baseThreshold = floorMs > med * 0.5 ? floorMs : med * 0.5;
    if (!(diff > baseThreshold)) continue;
    for (let a = 0; a < count; a += 1) {
      devBuf[a] = Math.abs(winBuf[a] - med);
    }
    const mad = medianInPlaceFloat64(devBuf, count);
    const threshold = Math.max(kScale * mad, floorMs, med * 0.5);
    if (diff > threshold) {
      meds[i] = med;
      outliers[i] = 1;
      hasOutlier = true;
    }
  }

  if (!hasOutlier) {
    return { series: result, raw };
  }

  for (let i = 0; i < n; i += 1) {
    if (outliers[i] === 0) continue;
    let outlierCount = 0;
    let nonNullCount = 0;
    const start = i > half ? i - half : 0;
    const end = i + half < lastIdx ? i + half : lastIdx;
    for (let j = start; j <= end; j += 1) {
      if (norm[j] !== norm[j]) continue;
      nonNullCount += 1;
      outlierCount += outliers[j];
    }
    if (outlierCount > nonNullCount / 2) continue;
    const original = result[i];
    if (original !== null) {
      raw.set(i, original);
      result[i] = meds[i];
    }
  }

  return { series: result, raw };
}

interface InterpolateGapOptions {
  maxGapSec?: number;
  multiplier?: number;
  fallbackGapSec?: number;
  minGapSec?: number;
  maxGapSecCap?: number;
}

function resolveLatencyInterpolationGapSec(
  times: ReadonlyArray<number>,
  validIndices: number[],
  options: InterpolateGapOptions = {}
): number {
  const explicitMax = Number(options.maxGapSec);
  if (Number.isFinite(explicitMax) && explicitMax > 0) {
    return explicitMax;
  }
  const multiplier = Number(options.multiplier) || 6;
  const fallbackGapSec = Number(options.fallbackGapSec) || 0;
  const minGapSec = Number(options.minGapSec) || Math.max(fallbackGapSec, 60);
  const maxGapSecCap =
    Number(options.maxGapSecCap) ||
    Math.max(minGapSec, fallbackGapSec > 0 ? fallbackGapSec * multiplier : minGapSec);

  const gapsSec: number[] = [];
  for (let i = 0; i < validIndices.length - 1; i += 1) {
    const leftTime = Number(times[validIndices[i]]);
    const rightTime = Number(times[validIndices[i + 1]]);
    if (!Number.isFinite(leftTime) || !Number.isFinite(rightTime) || rightTime <= leftTime) {
      continue;
    }
    gapsSec.push(rightTime - leftTime);
  }
  gapsSec.sort((a, b) => a - b);
  const medianGapSec = gapsSec.length > 0 ? gapsSec[Math.floor(gapsSec.length / 2)] : 0;
  const derivedGapSec = Math.max(medianGapSec, fallbackGapSec || 0, minGapSec);
  return Math.min(derivedGapSec * multiplier, maxGapSecCap);
}

export function interpolateLatencyGaps(
  series: ReadonlyArray<number | null | undefined>,
  times: ReadonlyArray<number>,
  options: InterpolateGapOptions = {}
): Array<number | null> {
  if (!Array.isArray(series) || series.length === 0) return [];
  const out = series.map((v) => normalizeNumber(v));
  const validIndices: number[] = [];
  for (let i = 0; i < out.length; i += 1) {
    if (out[i] !== null && Number.isFinite(Number(times[i]))) {
      validIndices.push(i);
    }
  }
  if (validIndices.length < 2) return out;

  const maxGapSec = resolveLatencyInterpolationGapSec(times, validIndices, options);
  if (!Number.isFinite(maxGapSec) || maxGapSec <= 0) return out;

  for (let pair = 0; pair < validIndices.length - 1; pair += 1) {
    const leftIndex = validIndices[pair];
    const rightIndex = validIndices[pair + 1];
    const leftTime = Number(times[leftIndex]);
    const rightTime = Number(times[rightIndex]);
    const leftValue = out[leftIndex];
    const rightValue = out[rightIndex];
    if (
      !Number.isFinite(leftTime) ||
      !Number.isFinite(rightTime) ||
      rightTime <= leftTime ||
      leftValue === null ||
      rightValue === null
    ) {
      continue;
    }
    if (rightTime - leftTime > maxGapSec) continue;
    for (let fillIndex = leftIndex + 1; fillIndex < rightIndex; fillIndex += 1) {
      const fillTime = Number(times[fillIndex]);
      if (!Number.isFinite(fillTime)) continue;
      const ratio = (fillTime - leftTime) / (rightTime - leftTime);
      out[fillIndex] = leftValue + (rightValue - leftValue) * ratio;
    }
  }
  return out;
}

export interface ProbeChartSeriesMeta {
  key: string;
  label: string;
  latestMs: number | null;
  avgMs: number | null;
  p95Ms: number | null;
  lossPct: number | null;
  clippedCount: number;
}

interface ProbeChartPoint {
  time: number;
  [probeKey: string]: number | null;
}

interface ProbeChartDataset {
  points: ProbeChartPoint[];
  series: ProbeChartSeriesMeta[];
  rawBySeries: Record<string, Map<number, number>>;
  lossBySeries: Record<string, Array<number | null>>;
}

function computeProbeStats(
  latency: ReadonlyArray<number | null>,
  loss: ReadonlyArray<number | null>
): { latestMs: number | null; avgMs: number | null; p95Ms: number | null; lossPct: number | null } {
  const validLat: number[] = [];
  let latestMs: number | null = null;
  for (const val of latency) {
    const n = normalizeNumber(val);
    if (n !== null) {
      validLat.push(n);
      latestMs = n;
    }
  }
  const validLoss = loss.map((v) => normalizeNumber(v)).filter((v): v is number => v !== null);
  let avgMs: number | null = null;
  let p95Ms: number | null = null;
  if (validLat.length > 0) {
    avgMs = validLat.reduce((acc, v) => acc + v, 0) / validLat.length;
    const sorted = [...validLat].sort((a, b) => a - b);
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    p95Ms = sorted[p95Idx];
  }
  const lossPct =
    validLoss.length > 0 ? validLoss.reduce((acc, v) => acc + v, 0) / validLoss.length : null;
  return { latestMs, avgMs, p95Ms, lossPct };
}

export function toProbeSeriesKey(name: string): string {
  return `probe:${name}`;
}

/**
 * Aligns multiple probe histories onto a unified sorted timeline for the latency oscilloscope.
 */
export function buildProbeChartSeries(
  tests: Record<string, TestHistoryEntry | undefined>,
  options: { clipSpikes?: boolean; interpolateGaps?: boolean } = {}
): ProbeChartDataset {
  const entries = Object.entries(tests).filter((entry): entry is [string, TestHistoryEntry] =>
    Boolean(entry[1])
  );
  if (entries.length === 0) {
    return { points: [], series: [], rawBySeries: {}, lossBySeries: {} };
  }

  const timeSet = new Set<number>();
  for (const [, entry] of entries) {
    for (const ts of entry.times || []) {
      if (Number.isFinite(ts)) timeSet.add(ts);
    }
  }
  const timeline = Array.from(timeSet).sort((a, b) => a - b);
  const timeIndex = new Map<number, number>(timeline.map((t, idx) => [t, idx]));

  const points: ProbeChartPoint[] = timeline.map((time) => ({ time }));
  const series: ProbeChartSeriesMeta[] = [];
  const rawBySeries: Record<string, Map<number, number>> = {};
  const lossBySeries: Record<string, Array<number | null>> = {};

  entries.forEach(([key, entry]) => {
    const dataKey = toProbeSeriesKey(key);
    const alignedLatency: Array<number | null> = new Array(timeline.length).fill(null);
    const alignedLoss: Array<number | null> = new Array(timeline.length).fill(null);
    const srcTimes = entry.times || [];
    for (let i = 0; i < srcTimes.length; i += 1) {
      const targetIdx = timeIndex.get(srcTimes[i]);
      if (targetIdx === undefined) continue;
      alignedLatency[targetIdx] = normalizeNumber(entry.latency?.[i]);
      alignedLoss[targetIdx] = normalizeNumber(entry.loss?.[i]);
    }

    const baseGap = Math.max(entry.min_interval_sec || 0, 60);
    const working =
      options.interpolateGaps !== false
        ? interpolateLatencyGaps(alignedLatency, timeline, {
            multiplier: 6,
            fallbackGapSec: baseGap,
            minGapSec: baseGap,
            maxGapSecCap: Math.max(baseGap * 6, 60),
          })
        : alignedLatency;

    const clipped = options.clipSpikes
      ? clipLatencySpikes(working)
      : { series: working, raw: new Map<number, number>() };

    rawBySeries[dataKey] = clipped.raw;
    lossBySeries[dataKey] = alignedLoss;
    for (let i = 0; i < timeline.length; i += 1) {
      points[i][dataKey] = clipped.series[i];
    }

    const stats = computeProbeStats(entry.latency || [], entry.loss || []);
    series.push({
      key: dataKey,
      label: key,
      latestMs: stats.latestMs,
      avgMs: stats.avgMs,
      p95Ms: stats.p95Ms,
      lossPct: stats.lossPct,
      clippedCount: clipped.raw.size,
    });
  });

  return { points, series, rawBySeries, lossBySeries };
}

/**
 * Merges live WebSocket probe samples onto fetched TSDB probe history so the
 * public oscilloscope advances in real time without manual refreshes.
 */
export function mergeProbeHistoryWithLive(
  historyTests: Record<string, TestHistoryEntry | undefined> | null | undefined,
  liveSamplesByProbe: Record<string, ReadonlyArray<LiveProbeSample> | undefined>,
  range: PublicHistoryRangeKey
): Record<string, TestHistoryEntry> {
  const windowSec = PUBLIC_HISTORY_WINDOW_SEC[range] || 3600;
  const keys = new Set<string>([
    ...Object.keys(historyTests || {}),
    ...Object.keys(liveSamplesByProbe || {}),
  ]);
  const out: Record<string, TestHistoryEntry> = {};

  for (const key of keys) {
    const base = historyTests?.[key];
    const live = liveSamplesByProbe?.[key] || [];

    const times: number[] = Array.isArray(base?.times) ? [...base.times] : [];
    const latency: Array<number | null> = Array.isArray(base?.latency)
      ? base.latency.map((v) => normalizeNumber(v))
      : [];
    const loss: Array<number | null> = Array.isArray(base?.loss)
      ? base.loss.map((v) => normalizeNumber(v))
      : [];

    while (latency.length < times.length) latency.push(null);
    while (loss.length < times.length) loss.push(null);

    let lastTs = times.length > 0 ? times[times.length - 1] : 0;
    for (const sample of live) {
      const ts = Math.floor(Number(sample.time));
      if (!Number.isFinite(ts) || ts <= 0) continue;
      if (ts < lastTs) continue;
      const latVal = normalizeNumber(sample.latency);
      const lossVal = normalizeNumber(sample.loss);
      if (ts === lastTs && times.length > 0) {
        const lastIdx = times.length - 1;
        latency[lastIdx] = latVal;
        loss[lastIdx] = lossVal;
      } else {
        times.push(ts);
        latency.push(latVal);
        loss.push(lossVal);
        lastTs = ts;
      }
    }

    if (times.length === 0) continue;

    const latestTs = times[times.length - 1];
    const cutoff = latestTs - windowSec;
    let startIdx = 0;
    while (startIdx < times.length && times[startIdx] < cutoff) {
      startIdx += 1;
    }

    const trimmedTimes = startIdx > 0 ? times.slice(startIdx) : times;
    const trimmedLatency = startIdx > 0 ? latency.slice(startIdx) : latency;
    const trimmedLoss = startIdx > 0 ? loss.slice(startIdx) : loss;

    out[key] = {
      times: trimmedTimes,
      latency: trimmedLatency,
      loss: trimmedLoss,
      last_at: latestTs,
      min_interval_sec: base?.min_interval_sec,
      avg_interval_sec: base?.avg_interval_sec,
    };
  }

  return out;
}
