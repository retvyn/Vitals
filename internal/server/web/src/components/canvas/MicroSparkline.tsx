import { useId, useMemo } from "react";
import { cn } from "@/lib/utils";

type MicroSparklineVariant = "light" | "inverted" | "terminal";

interface MicroSparklineProps {
  data: ReadonlyArray<number | null | undefined>;
  width?: number;
  height?: number;
  variant?: MicroSparklineVariant;
  showBaseline?: boolean;
  showDot?: boolean;
  showArea?: boolean;
  strokeWidth?: number;
  min?: number;
  max?: number;
  className?: string;
  ariaLabel?: string;
}

const STROKE_CLASS: Record<MicroSparklineVariant, string> = {
  light: "text-[#171717] dark:text-[#ededed]",
  inverted: "text-[#ffffff]",
  terminal: "text-[#297a3a] dark:text-[#3dd68c]",
};

const BASELINE_CLASS: Record<MicroSparklineVariant, string> = {
  light: "text-[#e5e5e5] dark:text-[#262626]",
  inverted: "text-white/25",
  terminal: "text-[#297a3a]/25 dark:text-[#3dd68c]/25",
};

/**
 * High-DPI vector monochrome micro-waveform (1.35px crisp hairline stroke)
 * with subtle vertical gradient wash and null-gap preservation.
 */
export function MicroSparkline({
  data,
  width = 88,
  height = 24,
  variant = "light",
  showBaseline = true,
  showDot = true,
  showArea = true,
  strokeWidth = 1.35,
  min,
  max,
  className,
  ariaLabel,
}: MicroSparklineProps) {
  const gradId = useId();
  const geometry = useMemo(() => {
    const padX = 3;
    const padY = 3.5;
    const innerW = Math.max(1, width - padX * 2);
    const innerH = Math.max(1, height - padY * 2);
    const floorY = height - 2;

    const parsed: Array<number | null> = data.map((v) => {
      if (v === null || v === undefined) return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    });

    const valid = parsed.filter((v): v is number => v !== null);
    if (valid.length === 0) {
      return {
        paths: [] as string[],
        areas: [] as string[],
        isolatedPoints: [] as Array<{ x: number; y: number }>,
        lastPoint: null as { x: number; y: number } | null,
      };
    }

    let lo = min !== undefined ? min : Math.min(...valid);
    let hi = max !== undefined ? max : Math.max(...valid);
    if (hi - lo < 1e-6) {
      const span = Math.max(1, Math.abs(lo) * 0.15);
      lo -= span;
      hi += span;
    }

    const denom = Math.max(1, parsed.length - 1);
    const paths: string[] = [];
    const areas: string[] = [];
    const isolatedPoints: Array<{ x: number; y: number }> = [];
    let current: Array<{ x: number; y: number }> = [];
    let lastPoint: { x: number; y: number } | null = null;

    const flush = () => {
      if (current.length === 0) return;
      if (current.length === 1) {
        isolatedPoints.push(current[0]);
      } else {
        const d = current
          .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`)
          .join(" ");
        paths.push(d);
        const first = current[0];
        const last = current[current.length - 1];
        areas.push(
          `${d} L ${last.x.toFixed(2)} ${floorY.toFixed(2)} L ${first.x.toFixed(2)} ${floorY.toFixed(2)} Z`
        );
      }
      current = [];
    };

    for (let i = 0; i < parsed.length; i += 1) {
      const val = parsed[i];
      if (val === null) {
        flush();
        continue;
      }
      const x = padX + (parsed.length === 1 ? innerW / 2 : (i / denom) * innerW);
      const norm = Math.min(1, Math.max(0, (val - lo) / (hi - lo)));
      const y = padY + (1 - norm) * innerH;
      const pt = { x, y };
      current.push(pt);
      lastPoint = pt;
    }
    flush();

    return { paths, areas, isolatedPoints, lastPoint };
  }, [data, width, height, min, max]);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      fill="none"
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      focusable="false"
      className={cn("block shrink-0 overflow-visible", className)}
    >
      {showArea && geometry.areas.length > 0 ? (
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.14" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
      ) : null}

      {showBaseline ? (
        <line
          x1={2}
          y1={height - 2}
          x2={width - 2}
          y2={height - 2}
          stroke="currentColor"
          strokeWidth={1}
          strokeDasharray="2 2"
          vectorEffect="non-scaling-stroke"
          className={BASELINE_CLASS[variant]}
        />
      ) : null}

      <g className={STROKE_CLASS[variant]}>
        {showArea
          ? geometry.areas.map((d, idx) => (
              <path key={`area-${idx}`} d={d} fill={`url(#${gradId})`} />
            ))
          : null}
        {geometry.paths.map((d, idx) => (
          <path
            key={idx}
            d={d}
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {geometry.isolatedPoints.map((pt, idx) => (
          <circle
            key={`iso-${idx}`}
            cx={Number(pt.x.toFixed(2))}
            cy={Number(pt.y.toFixed(2))}
            r={2}
            fill="currentColor"
          />
        ))}
        {showDot &&
        geometry.lastPoint &&
        geometry.paths.length > 0 &&
        !geometry.isolatedPoints.includes(geometry.lastPoint) ? (
          <circle
            cx={Number(geometry.lastPoint.x.toFixed(2))}
            cy={Number(geometry.lastPoint.y.toFixed(2))}
            r={2}
            fill="currentColor"
          />
        ) : null}
      </g>
    </svg>
  );
}
