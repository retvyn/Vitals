import { useEffect, useState, type ReactNode } from "react";
import { useMotionValueEvent, useReducedMotion, useSpring } from "motion/react";
import { cn } from "@/lib/utils";

export interface TriangleMarkProps {
  size?: number;
  className?: string;
  label?: string;
}

/**
 * Vitals monochrome pulse monolith brand mark, adapted from the original
 * rounded-square waveform emblem into the Paper / Carbon ink system.
 */
export function TriangleMark({ size = 18, className, label }: TriangleMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      className={cn("inline-block shrink-0 text-[var(--triangle-ink)]", className)}
    >
      <rect x="1.5" y="1.5" width="21" height="21" rx="5.25" fill="currentColor" />
      <path
        d="M6.2 15.6L10.1 9.6L13.5 13.6L17.8 7.6"
        stroke="var(--background)"
        strokeWidth="2.15"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="17.8" cy="7.6" r="1.45" fill="var(--background)" />
    </svg>
  );
}

export const BrandMark = TriangleMark;

export interface CrosshairMarkProps {
  size?: number;
  className?: string;
}

/**
 * Crisp 9px architectural '+' blueprint registration tick.
 */
export function CrosshairMark({ size = 9, className }: CrosshairMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 9 9"
      fill="none"
      aria-hidden="true"
      focusable="false"
      shapeRendering="crispEdges"
      className={cn(
        "pointer-events-none inline-block shrink-0 text-[#c9c9c9] dark:text-[#333333]",
        className,
      )}
    >
      <line x1="4.5" y1="0" x2="4.5" y2="9" stroke="currentColor" strokeWidth="1" />
      <line x1="0" y1="4.5" x2="9" y2="4.5" stroke="currentColor" strokeWidth="1" />
    </svg>
  );
}

export interface AnimatedNumberProps {
  value: number;
  format?: (value: number) => string;
  stiffness?: number;
  damping?: number;
  mass?: number;
  className?: string;
}

const defaultNumberFormat = (n: number) => Math.round(n).toLocaleString();

/**
 * Spring-damped kinetic tabular number display with reduced-motion fallback.
 */
export function AnimatedNumber({
  value,
  format = defaultNumberFormat,
  stiffness = 140,
  damping = 24,
  mass = 0.6,
  className,
}: AnimatedNumberProps) {
  const safeValue = Number.isFinite(value) ? value : 0;
  const prefersReducedMotion = useReducedMotion();
  const spring = useSpring(safeValue, { stiffness, damping, mass });
  const [display, setDisplay] = useState<string>(() => format(safeValue));

  useEffect(() => {
    if (prefersReducedMotion) {
      spring.jump(safeValue);
      return;
    }
    spring.set(safeValue);
  }, [safeValue, prefersReducedMotion, spring]);

  useMotionValueEvent(spring, "change", (latest) => {
    if (prefersReducedMotion) return;
    setDisplay(format(latest));
  });

  return (
    <span className={cn("tabular-nums", className)}>
      {prefersReducedMotion ? format(safeValue) : display}
    </span>
  );
}

export type CliLineKind = "cmd" | "ok" | "meta";

export interface CliLine {
  kind: CliLineKind;
  text: string;
}

export interface CliOutputPanelProps {
  lines: ReadonlyArray<CliLine>;
  title?: ReactNode;
  caption?: ReactNode;
  className?: string;
}

/**
 * Authentic DESIGN.md CLI output panel (#ffffff surface, 1px #ebebeb ring,
 * 6px radius, ▲ commands in #171717, ✓ confirmations in #297a3a, Geist Mono 12px).
 */
export function CliOutputPanel({
  lines,
  title,
  caption,
  className,
}: CliOutputPanelProps) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-[6px] bg-card text-foreground shadow-[var(--geist-shadow-subtle-2)]",
        className,
      )}
    >
      {title || caption ? (
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
          <span className="geist-eyebrow text-foreground">{title}</span>
          {caption ? (
            <span className="font-mono text-[11px] tracking-[0.04em] text-muted-foreground">
              {caption}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-1.5 p-4 font-mono text-[12px] leading-[1.6] font-normal">
        {lines.map((line, index) => (
          <div key={`${line.kind}-${index}`} className="flex items-start gap-2.5">
            {line.kind === "cmd" ? (
              <span
                aria-hidden="true"
                className="mt-[1px] shrink-0 select-none text-[10px] text-foreground"
              >
                ▲
              </span>
            ) : line.kind === "ok" ? (
              <span
                aria-hidden="true"
                className="shrink-0 select-none text-[var(--ink-terminal)]"
              >
                ✓
              </span>
            ) : (
              <span
                aria-hidden="true"
                className="shrink-0 select-none text-muted-foreground"
              >
                ·
              </span>
            )}
            <span
              className={cn(
                "min-w-0 break-all",
                line.kind === "meta" ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {line.text}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
