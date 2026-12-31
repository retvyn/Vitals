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
  styleIndex?: number;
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

export const OSC_PAD = { top: 14, right: 12, bottom: 26, left: 48 } as const;

export function resolveTraceStyles(isDark: boolean): TraceStyle[] {
  return [
    { stroke: isDark ? "#ededed" : "#171717", dash: [], width: 1.5 },
    { stroke: isDark ? "#3dd68c" : "#297a3a", dash: [], width: 1.45 },
    { stroke: isDark ? "#a1a1a1" : "#4d4d4d", dash: [5, 3], width: 1.25 },
    { stroke: isDark ? "#737373" : "#7d7d7d", dash: [2, 2.5], width: 1.25 },
    { stroke: isDark ? "#c9c9c9" : "#666666", dash: [6, 2.5, 1.5, 2.5], width: 1.2 },
  ];
}

function formatOscAxisTime(ts: number, spanSec: number, showSeconds = false): string {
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
  if (showSeconds) {
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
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
 * Traces straight line segments through ordered (x, y) telemetry points
 * without decorative smoothing or spline overshoot.
 */
function tracePolylineSegment(
  ctx: CanvasRenderingContext2D,
  seg: ReadonlyArray<readonly [number, number]>
): void {
  if (seg.length === 0) return;
  ctx.moveTo(seg[0][0], seg[0][1]);
  for (let i = 1; i < seg.length; i += 1) {
    ctx.lineTo(seg[i][0], seg[i][1]);
  }
}

function drawSquareMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  halfSize: number,
  fill: string,
  stroke?: string,
  lineWidth = 1.5
): void {
  const rx = Math.round(x - halfSize);
  const ry = Math.round(y - halfSize);
  const side = Math.round(halfSize * 2);
  ctx.fillStyle = fill;
  ctx.fillRect(rx, ry, side, side);
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.strokeRect(rx + 0.5, ry + 0.5, side - 1, side - 1);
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
  unit?: string;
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
  unit,
}: DrawOscilloscopeParams): void {
  const plotW = Math.max(1, width - OSC_PAD.left - OSC_PAD.right);
  const plotH = Math.max(1, height - OSC_PAD.top - OSC_PAD.bottom);

  ctx.clearRect(0, 0, width, height);

  const gridLine = isDark ? "rgba(255, 255, 255, 0.055)" : "rgba(0, 0, 0, 0.05)";
  const baselineInk = isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(0, 0, 0, 0.1)";
  const axisInk = isDark ? "#737373" : "#808080";
  const vernierInk = isDark ? "rgba(237, 237, 237, 0.34)" : "rgba(23, 23, 23, 0.28)";
  const lossInk = isDark ? "#ff4d6a" : "#d91b38";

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

    const rawLabel =
      val === 0
        ? "0"
        : val >= 10 || Math.abs(val - Math.round(val)) < 1e-6
          ? `${Math.round(val)}`
          : val.toFixed(1);
    const label = i === 0 && unit ? `${rawLabel}${unit}` : rawLabel;
    ctx.fillText(label, OSC_PAD.left - 7, y);
  }

  // Quiet X-axis timestamps & minimal tick notches
  const tMin = points.length > 0 ? points[0].time : 0;
  const tSpan = points.length > 1 ? points[points.length - 1].time - tMin : 0;
  if (points.length > 0) {
    ctx.textBaseline = "top";
    ctx.strokeStyle = baselineInk;
    ctx.beginPath();
    if (points.length === 1 || !(tSpan > 0 && Number.isFinite(tSpan))) {
      const x = Math.round(OSC_PAD.left + plotW * 0.5) + 0.5;
      ctx.moveTo(x, OSC_PAD.top + plotH);
      ctx.lineTo(x, OSC_PAD.top + plotH + 3.5);
      ctx.textAlign = "center";
      ctx.fillText(formatOscAxisTime(points[0].time, spanSec), x, OSC_PAD.top + plotH + 7);
    } else {
      const spanActualSec = tSpan > 1e9 ? tSpan / 1000 : tSpan;
      const showSeconds = spanActualSec > 0 && spanActualSec < 300;
      const maxTicksByWidth = Math.min(
        5,
        Math.max(2, Math.floor(plotW / (showSeconds ? 130 : 115)))
      );
      const xTicks = Math.max(1, Math.min(maxTicksByWidth, points.length - 1));
      let lastLabel = "";
      for (let i = 0; i <= xTicks; i += 1) {
        const frac = i / xTicks;
        const tickTime = tMin + frac * tSpan;
        const label = formatOscAxisTime(tickTime, spanSec, showSeconds);
        if (label === lastLabel) continue;
        lastLabel = label;
        const x = Math.round(OSC_PAD.left + frac * plotW) + 0.5;
        ctx.moveTo(x, OSC_PAD.top + plotH);
        ctx.lineTo(x, OSC_PAD.top + plotH + 3.5);
        ctx.textAlign = i === 0 ? "left" : i === xTicks ? "right" : "center";
        ctx.fillText(label, x, OSC_PAD.top + plotH + 7);
      }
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

  // Straight polyline traces with subtle area wash & square markers
  visibleSeries.forEach((s, sIdx) => {
    const resolvedStyleIdx = s.styleIndex !== undefined ? s.styleIndex : sIdx;
    const style = styles[resolvedStyleIdx % styles.length];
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

    // Subtle vertical gradient area wash under primary or sole focused trace (straight polygon, 0 bezier)
    if (
      (sIdx === 0 || visibleSeries.length === 1) &&
      typeof ctx.createLinearGradient === "function"
    ) {
      const floorY = OSC_PAD.top + plotH;
      const areaGrad = ctx.createLinearGradient(0, OSC_PAD.top, 0, floorY);
      areaGrad.addColorStop(0, strokeColor);
      areaGrad.addColorStop(1, "transparent");
      ctx.save();
      ctx.fillStyle = areaGrad;
      ctx.globalAlpha = isDark ? 0.085 : 0.06;
      for (const seg of segments) {
        if (seg.length < 2) continue;
        ctx.beginPath();
        tracePolylineSegment(ctx, seg);
        ctx.lineTo(seg[seg.length - 1][0], floorY);
        ctx.lineTo(seg[0][0], floorY);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Straight line segments + square data markers (always display isolated / sparse points)
    const totalSeriesPoints = segments.reduce((acc, seg) => acc + seg.length, 0);
    const showAllPointMarkers = totalSeriesPoints <= 24;

    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = style.width;
    ctx.setLineDash(dash);
    ctx.lineJoin = "miter";
    ctx.lineCap = "butt";
    for (const seg of segments) {
      if (seg.length < 2) continue;
      ctx.beginPath();
      tracePolylineSegment(ctx, seg);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    const cardFill = isDark ? "#111111" : "#ffffff";
    for (const seg of segments) {
      if (seg.length === 1) {
        // Subtle dashed horizontal baseline cue when only 1 sample exists in the window
        if (points.length === 1) {
          ctx.save();
          ctx.strokeStyle = strokeColor;
          ctx.globalAlpha = 0.22;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          const gy = Math.round(seg[0][1]) + 0.5;
          ctx.beginPath();
          ctx.moveTo(OSC_PAD.left, gy);
          ctx.lineTo(OSC_PAD.left + plotW, gy);
          ctx.stroke();
          ctx.restore();
        }
        drawSquareMarker(ctx, seg[0][0], seg[0][1], 3, strokeColor);
      } else if (showAllPointMarkers) {
        for (const [px, py] of seg) {
          drawSquareMarker(ctx, px, py, 2.5, cardFill, strokeColor, 1.25);
        }
      }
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
      const resolvedStyleIdx = s.styleIndex !== undefined ? s.styleIndex : sIdx;
      const style = styles[resolvedStyleIdx % styles.length];
      const color = s.color && !s.color.startsWith("var(") ? s.color : style.stroke;
      const py = yAt(val);
      drawSquareMarker(ctx, vx, py, 3.5, isDark ? "#111111" : "#ffffff", color, 1.5);
    });
    ctx.restore();
  }
}
