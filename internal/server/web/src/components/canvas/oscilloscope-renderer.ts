export interface OscilloscopeSeries {
  key: string;
  label: string;
  latestMs?: number | null;
  avgMs?: number | null;
  p95Ms?: number | null;
  lossPct?: number | null;
  clippedCount?: number;
  color?: string;
  pattern?: "solid" | "dashed" | "dotted";
}

export interface OscilloscopePoint {
  time: number;
  [seriesKey: string]: number | null | undefined;
}

interface TraceStyle {
  stroke: string;
  dash: number[];
  width: number;
}

export const OSC_PAD = { top: 14, right: 12, bottom: 26, left: 42 } as const;

export function resolveTraceStyles(isDark: boolean): TraceStyle[] {
  return [
    { stroke: isDark ? "#ededed" : "#171717", dash: [], width: 1.5 },
    { stroke: isDark ? "#3dd68c" : "#297a3a", dash: [], width: 1.45 },
    { stroke: isDark ? "#a1a1a1" : "#4d4d4d", dash: [5, 3], width: 1.25 },
    { stroke: isDark ? "#737373" : "#7d7d7d", dash: [2, 2.5], width: 1.25 },
    { stroke: isDark ? "#c9c9c9" : "#666666", dash: [6, 2.5, 1.5, 2.5], width: 1.2 },
  ];
}

function formatOscAxisTime(ts: number, spanSec: number): string {
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return "--:--";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (spanSec > 86400) {
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${mo}-${day} ${hh}:${mm}`;
  }
  return `${hh}:${mm}`;
}

export function formatOscHudTimestamp(ts: number): string {
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return "--:--:--";
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${mo}-${day} ${hh}:${mm}:${ss}`;
}

export function niceOscUpperBound(maxVal: number): number {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 10;
  const padded = maxVal * 1.14;
  const exp = Math.pow(10, Math.floor(Math.log10(padded)));
  const frac = padded / exp;
  const step = frac <= 1.2 ? 1.2 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  return step * exp;
}

/**
 * Traces a Fritsch-Carlson monotone cubic spline through ordered (x, y) points
 * so latency curves render smoothly without overshoot or ringing.
 */
function traceMonotoneSegment(
  ctx: CanvasRenderingContext2D,
  seg: ReadonlyArray<readonly [number, number]>,
  moveToFirst: boolean
): void {
  const n = seg.length;
  if (n === 0) return;
  if (moveToFirst) {
    ctx.moveTo(seg[0][0], seg[0][1]);
  } else {
    ctx.lineTo(seg[0][0], seg[0][1]);
  }
  if (n === 1) return;
  if (n === 2) {
    ctx.lineTo(seg[1][0], seg[1][1]);
    return;
  }

  const dx: number[] = new Array(n - 1);
  const dy: number[] = new Array(n - 1);
  const slope: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = seg[i + 1][0] - seg[i][0];
    dy[i] = seg[i + 1][1] - seg[i][1];
    slope[i] = dx[i] > 1e-6 ? dy[i] / dx[i] : 0;
  }

  const tangent: number[] = new Array(n);
  tangent[0] = slope[0];
  tangent[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    if (slope[i - 1] * slope[i] <= 0) {
      tangent[i] = 0;
    } else {
      const w1 = dx[i - 1] + 2 * dx[i];
      const w2 = 2 * dx[i - 1] + dx[i];
      tangent[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]);
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3;
    const x0 = seg[i][0];
    const y0 = seg[i][1];
    const x1 = seg[i + 1][0];
    const y1 = seg[i + 1][1];
    ctx.bezierCurveTo(x0 + h, y0 + tangent[i] * h, x1 - h, y1 - tangent[i + 1] * h, x1, y1);
  }
}

export function computeOscPointFrac(points: ReadonlyArray<OscilloscopePoint>, idx: number): number {
  if (points.length <= 1) return 0.5;
  const clampedIdx = Math.max(0, Math.min(points.length - 1, idx));
  const tMin = points[0].time;
  const tSpan = points[points.length - 1].time - tMin;
  if (tSpan > 0 && Number.isFinite(tSpan)) {
    return Math.min(1, Math.max(0, (points[clampedIdx].time - tMin) / tSpan));
  }
  return clampedIdx / (points.length - 1);
}

export function findNearestOscPointIndex(
  points: ReadonlyArray<OscilloscopePoint>,
  frac: number
): number {
  if (points.length <= 1) return 0;
  const clampedFrac = Math.min(1, Math.max(0, frac));
  const tMin = points[0].time;
  const tSpan = points[points.length - 1].time - tMin;
  if (!(tSpan > 0 && Number.isFinite(tSpan))) {
    return Math.round(clampedFrac * (points.length - 1));
  }
  const targetTime = tMin + clampedFrac * tSpan;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  if (
    lo > 0 &&
    Math.abs(points[lo - 1].time - targetTime) <= Math.abs(points[lo].time - targetTime)
  ) {
    return lo - 1;
  }
  return lo;
}

interface DrawOscilloscopeParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  points: ReadonlyArray<OscilloscopePoint>;
  visibleSeries: ReadonlyArray<OscilloscopeSeries>;
  styles: ReadonlyArray<TraceStyle>;
  rawBySeries?: Record<string, Map<number, number>>;
  lossBySeries?: Record<string, ReadonlyArray<number | null | undefined>>;
  yMax: number;
  spanSec: number;
  hoverIdx: number | null;
  isDark: boolean;
}

export function drawOscilloscopeCanvas({
  ctx,
  width,
  height,
  points,
  visibleSeries,
  styles,
  rawBySeries,
  lossBySeries,
  yMax,
  spanSec,
  hoverIdx,
  isDark,
}: DrawOscilloscopeParams): void {
  const plotW = Math.max(1, width - OSC_PAD.left - OSC_PAD.right);
  const plotH = Math.max(1, height - OSC_PAD.top - OSC_PAD.bottom);

  ctx.clearRect(0, 0, width, height);

  const gridLine = isDark ? "rgba(255, 255, 255, 0.055)" : "rgba(0, 0, 0, 0.048)";
  const baselineInk = isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.09)";
  const axisInk = isDark ? "#666666" : "#8f8f8f";
  const vernierInk = isDark ? "rgba(237, 237, 237, 0.32)" : "rgba(23, 23, 23, 0.28)";
  const lossInk = "#ff1744";

  // Quiet horizontal guide hairlines & Y labels
  ctx.font = '400 10px "Geist Mono", ui-monospace, monospace';
  ctx.fillStyle = axisInk;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (let i = 0; i <= 4; i += 1) {
    const val = (yMax / 4) * (4 - i);
    const y = Math.round(OSC_PAD.top + (plotH * i) / 4) + 0.5;
    ctx.strokeStyle = i === 4 ? baselineInk : gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(OSC_PAD.left, y);
    ctx.lineTo(OSC_PAD.left + plotW, y);
    ctx.stroke();

    const label =
      val === 0
        ? "0"
        : val >= 10 || Math.abs(val - Math.round(val)) < 1e-6
          ? `${Math.round(val)}`
          : val.toFixed(1);
    ctx.fillText(label, OSC_PAD.left - 8, y);
  }

  // Quiet X-axis timestamps & minimal tick notches
  const tMin = points.length > 0 ? points[0].time : 0;
  const tSpan = points.length > 1 ? points[points.length - 1].time - tMin : 0;
  if (points.length > 0) {
    ctx.textBaseline = "top";
    const xTicks = Math.min(5, Math.max(2, Math.floor(plotW / 115)));
    ctx.strokeStyle = baselineInk;
    ctx.beginPath();
    for (let i = 0; i <= xTicks; i += 1) {
      const frac = i / xTicks;
      const idx = Math.min(points.length - 1, Math.round(frac * (points.length - 1)));
      const tickTime = tSpan > 0 && Number.isFinite(tSpan) ? tMin + frac * tSpan : points[idx].time;
      const x = Math.round(OSC_PAD.left + frac * plotW) + 0.5;
      ctx.moveTo(x, OSC_PAD.top + plotH);
      ctx.lineTo(x, OSC_PAD.top + plotH + 3.5);
      ctx.textAlign = i === 0 ? "left" : i === xTicks ? "right" : "center";
      ctx.fillText(formatOscAxisTime(tickTime, spanSec), x, OSC_PAD.top + plotH + 7);
    }
    ctx.stroke();
  }

  if (points.length === 0 || visibleSeries.length === 0) return;

  const xAt = (idx: number) => OSC_PAD.left + computeOscPointFrac(points, idx) * plotW;
  const yAt = (val: number) => OSC_PAD.top + plotH - Math.min(1, Math.max(0, val / yMax)) * plotH;

  // Packet-loss floor ticks along baseline
  if (lossBySeries) {
    ctx.strokeStyle = lossInk;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 1) {
      let maxLoss = 0;
      for (const s of visibleSeries) {
        const lv = lossBySeries[s.key]?.[i];
        if (typeof lv === "number" && lv > maxLoss) maxLoss = lv;
      }
      if (maxLoss > 0) {
        const x = Math.round(xAt(i)) + 0.5;
        const barH = Math.min(10, Math.max(3, (maxLoss / 100) * 10));
        ctx.moveTo(x, OSC_PAD.top + plotH);
        ctx.lineTo(x, OSC_PAD.top + plotH - barH);
      }
    }
    ctx.stroke();
  }

  // Smooth monotone spline traces
  visibleSeries.forEach((s, sIdx) => {
    const style = styles[sIdx % styles.length];
    const strokeColor = s.color && !s.color.startsWith("var(") ? s.color : style.stroke;
    const dash =
      s.pattern === "solid"
        ? []
        : s.pattern === "dashed"
          ? [5, 3]
          : s.pattern === "dotted"
            ? [2, 2.5]
            : style.dash;

    const segments: Array<Array<readonly [number, number]>> = [];
    let current: Array<readonly [number, number]> = [];
    for (let i = 0; i < points.length; i += 1) {
      const val = points[i][s.key];
      if (typeof val !== "number" || !Number.isFinite(val)) {
        if (current.length > 0) {
          segments.push(current);
          current = [];
        }
        continue;
      }
      current.push([xAt(i), yAt(val)]);
    }
    if (current.length > 0) segments.push(current);

    if (sIdx === 0 && segments.length > 0) {
      ctx.save();
      const grad = ctx.createLinearGradient(0, OSC_PAD.top, 0, OSC_PAD.top + plotH);
      grad.addColorStop(0, isDark ? "rgba(237, 237, 237, 0.07)" : "rgba(23, 23, 23, 0.055)");
      grad.addColorStop(1, isDark ? "rgba(237, 237, 237, 0.0)" : "rgba(23, 23, 23, 0.0)");
      ctx.fillStyle = grad;
      for (const seg of segments) {
        if (seg.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(seg[0][0], OSC_PAD.top + plotH);
        traceMonotoneSegment(ctx, seg, false);
        ctx.lineTo(seg[seg.length - 1][0], OSC_PAD.top + plotH);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = style.width;
    ctx.setLineDash(dash);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const seg of segments) {
      ctx.beginPath();
      traceMonotoneSegment(ctx, seg, true);
      ctx.stroke();
    }
    ctx.restore();

    const rawMap = rawBySeries?.[s.key];
    if (rawMap && rawMap.size > 0) {
      ctx.save();
      ctx.strokeStyle = lossInk;
      ctx.fillStyle = isDark ? "#111111" : "#ffffff";
      ctx.lineWidth = 1;
      rawMap.forEach((_, idx) => {
        const val = points[idx]?.[s.key];
        if (typeof val !== "number" || !Number.isFinite(val)) return;
        const x = xAt(idx);
        const y = yAt(val);
        ctx.beginPath();
        ctx.moveTo(x, y - 3);
        ctx.lineTo(x + 3, y);
        ctx.lineTo(x, y + 3);
        ctx.lineTo(x - 3, y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });
      ctx.restore();
    }
  });

  // Clean vertical vernier crosshair
  if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length) {
    const vx = Math.round(xAt(hoverIdx)) + 0.5;
    ctx.save();
    ctx.strokeStyle = vernierInk;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(vx, OSC_PAD.top);
    ctx.lineTo(vx, OSC_PAD.top + plotH);
    ctx.stroke();

    visibleSeries.forEach((s, sIdx) => {
      const val = points[hoverIdx][s.key];
      if (typeof val !== "number" || !Number.isFinite(val)) return;
      const style = styles[sIdx % styles.length];
      const color = s.color && !s.color.startsWith("var(") ? s.color : style.stroke;
      const py = yAt(val);
      ctx.fillStyle = isDark ? "#111111" : "#ffffff";
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(vx, py, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }
}
