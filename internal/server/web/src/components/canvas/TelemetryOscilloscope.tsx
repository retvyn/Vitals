import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
  OSC_PAD,
  computeOscPointFrac,
  drawOscilloscopeCanvas,
  findNearestOscPointIndex,
  formatOscHudTimestamp,
  niceOscUpperBound,
  resolveTraceStyles,
  type OscilloscopePoint,
  type OscilloscopeSeries,
} from "./oscilloscope-renderer";

export type { OscilloscopePoint, OscilloscopeSeries } from "./oscilloscope-renderer";

interface TelemetryOscilloscopeProps {
  points: ReadonlyArray<OscilloscopePoint>;
  series: ReadonlyArray<OscilloscopeSeries>;
  rawBySeries?: Record<string, Map<number, number>>;
  lossBySeries?: Record<string, ReadonlyArray<number | null | undefined>>;
  hiddenSeries?: ReadonlyArray<string>;
  height?: number;
  unit?: string;
  emptyText?: string;
  locale?: "zh-CN" | "en-US";
  showLegend?: boolean;
  onHoverIndex?: (index: number | null) => void;
  className?: string;
}

/**
 * High-DPI multi-trace telemetry oscilloscope with smooth monotone splines
 * and magnetic vertical vernier scrubbing.
 */
export function TelemetryOscilloscope({
  points,
  series,
  rawBySeries,
  lossBySeries,
  hiddenSeries,
  height = 240,
  unit = "ms",
  emptyText,
  locale = "en-US",
  showLegend = true,
  onHoverIndex,
  className,
}: TelemetryOscilloscopeProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 640, height });
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const hiddenSet = useMemo(() => new Set(hiddenSeries || []), [hiddenSeries]);
  const visibleSeries = useMemo(
    () =>
      series
        .map((s, idx) => (s.styleIndex === undefined ? { ...s, styleIndex: idx } : s))
        .filter((s) => !hiddenSet.has(s.key)),
    [series, hiddenSet]
  );
  const styles = useMemo(() => resolveTraceStyles(isDark), [isDark]);

  const bounds = useMemo(() => {
    let maxVal = 0;
    for (const pt of points) {
      for (const s of visibleSeries) {
        const v = pt[s.key];
        if (typeof v === "number" && Number.isFinite(v) && v > maxVal) {
          maxVal = v;
        }
      }
    }
    const yMax = niceOscUpperBound(maxVal);
    const tMin = points.length > 0 ? points[0].time : 0;
    const tMax = points.length > 1 ? points[points.length - 1].time : tMin + 60;
    return { yMax, spanSec: Math.max(1, tMax - tMin) };
  }, [points, visibleSeries]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const nextWidth = Math.floor(entries[0]?.contentRect.width ?? 0);
      if (nextWidth > 0) {
        setSize((prev) =>
          prev.width === nextWidth && prev.height === height ? prev : { width: nextWidth, height }
        );
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const targetW = Math.round(size.width * dpr);
    const targetH = Math.round(size.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    drawOscilloscopeCanvas({
      ctx,
      width: size.width,
      height: size.height,
      points,
      visibleSeries,
      styles,
      rawBySeries,
      lossBySeries,
      yMax: bounds.yMax,
      spanSec: bounds.spanSec,
      hoverIdx,
      isDark,
      unit,
    });
  }, [
    size,
    points,
    visibleSeries,
    styles,
    rawBySeries,
    lossBySeries,
    bounds,
    hoverIdx,
    isDark,
    unit,
  ]);

  const plotW = Math.max(1, size.width - OSC_PAD.left - OSC_PAD.right);

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (points.length === 0) return;
    const relX = event.nativeEvent.offsetX - OSC_PAD.left;
    const clamped = Math.max(0, Math.min(plotW, relX));
    const idx = findNearestOscPointIndex(points, clamped / plotW);
    if (idx !== hoverIdx) {
      setHoverIdx(idx);
      onHoverIndex?.(idx);
    }
  };

  const handlePointerLeave = () => {
    setHoverIdx(null);
    onHoverIndex?.(null);
  };

  const hoveredPoint = hoverIdx !== null ? points[hoverIdx] : null;
  const hoverFrac = hoverIdx !== null ? computeOscPointFrac(points, hoverIdx) : 0.5;
  const hudOnLeft = hoverFrac > 0.56;

  return (
    <div className={cn("relative flex flex-col gap-2.5", className)}>
      <div
        ref={wrapRef}
        className="relative w-full overflow-hidden rounded-[6px] bg-card shadow-[var(--geist-shadow-subtle-2)]"
        style={{ height }}
      >
        <canvas
          ref={canvasRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={handlePointerLeave}
          className="block size-full cursor-crosshair touch-none"
        />

        {points.length === 0 ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="font-mono text-[11px] text-muted-foreground">
              {emptyText || (locale === "zh-CN" ? "暂无采样数据" : "No telemetry samples")}
            </span>
          </div>
        ) : null}

        {hoveredPoint && hoverIdx !== null && visibleSeries.length > 0 ? (
          <div
            className={cn(
              "pointer-events-none absolute top-2.5 z-10 max-w-[232px] min-w-[168px] rounded-[6px] bg-card px-2.5 py-2 font-mono text-[11px] shadow-[var(--geist-shadow-subtle)]",
              hudOnLeft ? "left-12" : "right-3"
            )}
          >
            <div className="mb-1.5 flex items-center justify-between border-b border-border/80 pb-1 text-[10px] text-muted-foreground tabular-nums">
              <span>{formatOscHudTimestamp(hoveredPoint.time)}</span>
              <span>{unit}</span>
            </div>
            <div className="space-y-1">
              {visibleSeries.map((s, sIdx) => {
                const val = hoveredPoint[s.key];
                const rawVal = rawBySeries?.[s.key]?.get(hoverIdx);
                const lossVal = lossBySeries?.[s.key]?.[hoverIdx];
                const resolvedStyleIdx = s.styleIndex !== undefined ? s.styleIndex : sIdx;
                const style = styles[resolvedStyleIdx % styles.length];
                const dotColor = s.color || style.stroke;
                return (
                  <div key={s.key} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-muted-foreground">
                      <span
                        className="size-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                      <span className="truncate">{s.label}</span>
                    </span>
                    <span className="shrink-0 text-right text-foreground tabular-nums">
                      {typeof val === "number" && Number.isFinite(val) ? val.toFixed(1) : "—"}
                      {rawVal !== undefined ? (
                        <span className="ml-1 text-[10px] text-destructive">
                          ({rawVal.toFixed(0)})
                        </span>
                      ) : null}
                      {typeof lossVal === "number" && lossVal > 0 ? (
                        <span className="ml-1 text-[10px] text-destructive">
                          {lossVal.toFixed(0)}%
                        </span>
                      ) : null}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      {showLegend && series.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-0.5 font-mono text-[11px]">
          {series.map((s, idx) => {
            const hidden = hiddenSet.has(s.key);
            const style = styles[idx % styles.length];
            const strokeColor = s.color || style.stroke;
            return (
              <div
                key={s.key}
                className={cn(
                  "inline-flex items-center gap-2 text-muted-foreground",
                  hidden && "opacity-40"
                )}
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-[1.5px] w-3.5 shrink-0"
                  style={{
                    backgroundColor: style.dash.length === 0 ? strokeColor : "transparent",
                    borderTop: style.dash.length > 0 ? `1.5px dashed ${strokeColor}` : undefined,
                  }}
                />
                <span className="text-foreground">{s.label}</span>
                {typeof s.latestMs === "number" && Number.isFinite(s.latestMs) ? (
                  <span className="text-muted-foreground tabular-nums">
                    {s.latestMs.toFixed(1)} {unit}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
