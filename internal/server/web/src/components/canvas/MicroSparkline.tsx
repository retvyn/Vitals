import { useMemo } from "react";
import { cn } from "@/lib/utils";

export type MicroSparklineVariant = "light" | "inverted" | "terminal";

export interface MicroSparklineProps {
  data: ReadonlyArray<number | null | undefined>;
  width?: number;
  height?: number;
  variant?: MicroSparklineVariant;
  showBaseline?: boolean;
  showDot?: boolean;
  strokeWidth?: number;
  min?: number;
  max?: number;
  className?: string;
  ariaLabel?: string;
}

const STROKE_CLASS: Record<MicroSparklineVariant, string> = {
  light: "text-[#171717] dark:text-[#ededed]",
  inverted: "text-[#ffffff] dark:text-[#0a0a0a]",
  terminal: "text-[#297a3a] dark:text-[#3dd68c]",
};

const BASELINE_CLASS: Record<MicroSparklineVariant, string> = {
  light: "text-[#ebebeb] dark:text-[#262626]",
  inverted: "text-white/25 dark:text-black/20",
  terminal: "text-[#297a3a]/25 dark:text-[#3dd68c]/25",
};

/**
 * High-DPI vector monochrome micro-waveform (1.25px crisp hairline stroke).
 * Preserves null gaps cleanly without dropping to zero.
 */
export function MicroSparkline({
  data,
  width = 88,
  height = 24,
  variant = "light",
  showBaseline = true,
  showDot = true,
  strokeWidth = 1.25,
  min,
  max,
  className,
  ariaLabel,
}: MicroSparklineProps) {
  const geometry = useMemo(() => {
    const padX = 2.5;
    const padY = 3;
    const innerW = Math.max(1, width - padX * 2);
    const innerH = Math.max(1, height - padY * 2);

    const parsed: Array<number | null> = data.map((v) => {
      if (v === null || v === undefined) return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    });

    const valid = parsed.filter((v): v is number => v !== null);
    if (valid.length === 0) {
      return { paths: [] as string[], lastPoint: null as { x: number; y: number } | null };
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
    let current: Array<{ x: number; y: number }> = [];
    let lastPoint: { x: number; y: number } | null = null;

    const flush = () => {
      if (current.length === 0) return;
      if (current.length === 1) {
        const pt = current[0];
        paths.push(`M ${(pt.x - 0.5).toFixed(2)} ${pt.y.toFixed(2)} L ${(pt.x + 0.5).toFixed(2)} ${pt.y.toFixed(2)}`);
      } else {
        const d = current
          .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`)
          .join(" ");
        paths.push(d);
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

    return { paths, lastPoint };
  }, [data, width, height, min, max]);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMinYMid meet"
      fill="none"
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      focusable="false"
      className={cn("block shrink-0 overflow-visible", className)}
    >
      {showBaseline ? (
        <line
          x1={2}
          y1={height - 2.5}
          x2={width - 2}
          y2={height - 2.5}
          stroke="currentColor"
          strokeWidth={1}
          strokeDasharray="2 2"
          className={BASELINE_CLASS[variant]}
        />
      ) : null}

      <g className={STROKE_CLASS[variant]}>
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
        {showDot && geometry.lastPoint ? (
          <circle
            cx={geometry.lastPoint.x}
            cy={geometry.lastPoint.y}
            r={2}
            fill="currentColor"
          />
        ) : null}
      </g>
    </svg>
  );
}
