import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { useReducedMotion, useTheme } from "@/lib/theme";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  buildGlobeArcs,
  buildGlobeBeacons,
  computeFocusGlobeOrientation,
  computeInitialGlobeOrientation,
  renderGlobalSignalFrame,
  resolve2DBounds,
  type GlobeProjectionMode,
  type ProjectedBeacon,
} from "./globe-renderer";

export type { GlobeProjectionMode } from "./globe-renderer";

interface GlobalSignalCanvasProps {
  nodes: ReadonlyArray<NodeView>;
  nowSec?: number;
  mode?: GlobeProjectionMode;
  defaultMode?: GlobeProjectionMode;
  onModeChange?: (mode: GlobeProjectionMode) => void;
  showModeToggle?: boolean;
  selectedNodeId?: string | null;
  selectedRegion?: string | null;
  onSelectNode?: (node: NodeView) => void;
  onSelectRegion?: (region: string) => void;
  height?: number;
  interactive?: boolean;
  className?: string;
}

function shortestAngleDelta(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Frameless High-DPI 3D orthographic dot-matrix globe & 2D projection canvas
 * with drag-to-orbit inertia, spring camera focus transitions, and hover pills.
 */
export function GlobalSignalCanvas({
  nodes,
  nowSec,
  mode: controlledMode,
  defaultMode = "3d",
  onModeChange,
  showModeToggle = true,
  selectedNodeId = null,
  selectedRegion = null,
  onSelectNode,
  onSelectRegion,
  height = 320,
  interactive = true,
  className,
}: GlobalSignalCanvasProps) {
  const { locale } = useI18n();
  const { resolvedTheme } = useTheme();
  const prefersReducedMotion = useReducedMotion();
  const isDark = resolvedTheme === "dark";

  const [internalMode, setInternalMode] = useState<GlobeProjectionMode>(defaultMode);
  const mode = controlledMode ?? internalMode;
  const setMode = (next: GlobeProjectionMode) => {
    if (controlledMode === undefined) setInternalMode(next);
    onModeChange?.(next);
  };

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 480, height });
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const beacons = useMemo(() => buildGlobeBeacons(nodes, nowSec), [nodes, nowSec]);
  const arcs = useMemo(() => buildGlobeArcs(beacons), [beacons]);
  const regionSignature = useMemo(
    () =>
      Array.from(new Set(beacons.filter((b) => b.hasLocation && b.iso).map((b) => b.iso)))
        .sort()
        .join(","),
    [beacons]
  );

  const rotRef = useRef({ lon: 1.62, lat: 0.36, vx: 0, vy: 0 });
  const targetRotRef = useRef<{ lon: number; lat: number } | null>(null);
  const springVelRef = useRef({ lon: 0, lat: 0 });
  const orientedRef = useRef(false);
  const prevFocusKeyRef = useRef("");
  const dragRef = useRef({
    active: false,
    moved: false,
    pointerId: null as number | null,
    lastX: 0,
    lastY: 0,
  });
  const projectedRef = useRef<ProjectedBeacon[]>([]);
  const hoveredIdRef = useRef<string | null>(null);
  const inViewRef = useRef(true);
  const startTsRef = useRef<number | null>(null);
  const drawOnceRef = useRef<(() => void) | null>(null);
  const renderStateRef = useRef({
    size,
    mode,
    isDark,
    locale,
    beacons,
    arcs,
    selectedNodeId,
    selectedRegion,
    prefersReducedMotion,
  });

  useEffect(() => {
    const focusKey = `${selectedNodeId || ""}|${selectedRegion || ""}|${regionSignature}`;
    if (!orientedRef.current && beacons.length > 0) {
      const pose =
        computeFocusGlobeOrientation(beacons, selectedRegion, selectedNodeId) ??
        computeInitialGlobeOrientation(beacons);
      rotRef.current.lon = pose.lon;
      rotRef.current.lat = pose.lat;
      orientedRef.current = true;
      prevFocusKeyRef.current = focusKey;
      drawOnceRef.current?.();
      return;
    }

    if (prevFocusKeyRef.current === focusKey || beacons.length === 0) {
      return;
    }
    prevFocusKeyRef.current = focusKey;

    const target = computeFocusGlobeOrientation(beacons, selectedRegion, selectedNodeId);
    if (!target) return;

    if (prefersReducedMotion) {
      rotRef.current.lon = target.lon;
      rotRef.current.lat = target.lat;
      targetRotRef.current = null;
      springVelRef.current = { lon: 0, lat: 0 };
      drawOnceRef.current?.();
    } else {
      targetRotRef.current = target;
    }
  }, [beacons, selectedRegion, selectedNodeId, regionSignature, prefersReducedMotion]);

  useEffect(() => {
    renderStateRef.current = {
      size,
      mode,
      isDark,
      locale,
      beacons,
      arcs,
      selectedNodeId,
      selectedRegion,
      prefersReducedMotion,
    };
    if (prefersReducedMotion) {
      drawOnceRef.current?.();
    }
  }, [
    size,
    mode,
    isDark,
    locale,
    beacons,
    arcs,
    selectedNodeId,
    selectedRegion,
    prefersReducedMotion,
  ]);

  useEffect(() => {
    hoveredIdRef.current = hoveredId;
    if (prefersReducedMotion) {
      drawOnceRef.current?.();
    }
  }, [hoveredId, prefersReducedMotion]);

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
    const wrap = wrapRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (startTsRef.current === null) {
      startTsRef.current = performance.now();
    }

    let rafId = 0;
    let lastTs = performance.now();

    const paint = (elapsed: number) => {
      const state = renderStateRef.current;
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const targetW = Math.round(state.size.width * dpr);
      const targetH = Math.round(state.size.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      projectedRef.current = renderGlobalSignalFrame({
        ctx,
        width: state.size.width,
        height: state.size.height,
        dpr,
        mode: state.mode,
        rotLon: rotRef.current.lon,
        rotLat: rotRef.current.lat,
        timeSec: elapsed,
        isDark: state.isDark,
        locale: state.locale,
        beacons: state.beacons,
        arcs: state.arcs,
        hoveredId: hoveredIdRef.current,
        selectedNodeId: state.selectedNodeId,
        selectedRegion: state.selectedRegion,
      });
    };

    drawOnceRef.current = () => {
      paint(0);
    };

    const canAnimate = () =>
      !renderStateRef.current.prefersReducedMotion &&
      inViewRef.current &&
      (typeof document === "undefined" || !document.hidden);

    const drawFrame = (now: number) => {
      rafId = 0;
      const state = renderStateRef.current;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const elapsed = state.prefersReducedMotion ? 0 : (now - (startTsRef.current ?? now)) / 1000;
      const hasExplicitFocus = Boolean(state.selectedRegion || state.selectedNodeId);

      if (state.mode === "3d" && !dragRef.current.active) {
        const target = targetRotRef.current;
        if (target) {
          const dLon = shortestAngleDelta(rotRef.current.lon, target.lon);
          const dLat = target.lat - rotRef.current.lat;
          springVelRef.current.lon += (dLon * 32 - springVelRef.current.lon * 11) * dt;
          springVelRef.current.lat += (dLat * 32 - springVelRef.current.lat * 11) * dt;
          rotRef.current.lon += springVelRef.current.lon * dt;
          rotRef.current.lat = Math.max(
            -0.82,
            Math.min(0.82, rotRef.current.lat + springVelRef.current.lat * dt)
          );
          if (
            Math.abs(dLon) < 0.004 &&
            Math.abs(dLat) < 0.004 &&
            Math.abs(springVelRef.current.lon) < 0.01 &&
            Math.abs(springVelRef.current.lat) < 0.01
          ) {
            rotRef.current.lon = target.lon;
            rotRef.current.lat = target.lat;
            targetRotRef.current = null;
            springVelRef.current = { lon: 0, lat: 0 };
          }
        } else {
          if (!state.prefersReducedMotion && !hoveredIdRef.current && !hasExplicitFocus) {
            rotRef.current.lon += dt * 0.085;
          }
          rotRef.current.lon += rotRef.current.vx;
          rotRef.current.lat = Math.max(
            -0.82,
            Math.min(0.82, rotRef.current.lat + rotRef.current.vy)
          );
          rotRef.current.vx =
            Math.abs(rotRef.current.vx * 0.92) < 0.0001 ? 0 : rotRef.current.vx * 0.92;
          rotRef.current.vy =
            Math.abs(rotRef.current.vy * 0.92) < 0.0001 ? 0 : rotRef.current.vy * 0.92;
        }
      }

      paint(elapsed);

      if (canAnimate()) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    const syncLoop = () => {
      if (canAnimate()) {
        if (!rafId) {
          lastTs = performance.now();
          rafId = window.requestAnimationFrame(drawFrame);
        }
      } else {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (renderStateRef.current.prefersReducedMotion && inViewRef.current) {
          paint(0);
        }
      }
    };

    const onVisibility = () => syncLoop();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }

    let io: IntersectionObserver | null = null;
    if (wrap && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver(
        (entries) => {
          inViewRef.current = Boolean(entries[0]?.isIntersecting);
          syncLoop();
        },
        { threshold: 0.01 }
      );
      io.observe(wrap);
    }

    syncLoop();

    return () => {
      drawOnceRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      io?.disconnect();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [prefersReducedMotion]);

  const hitTest = (px: number, py: number): ProjectedBeacon | null => {
    let closest: ProjectedBeacon | null = null;
    let bestDist = 18;
    for (const pb of projectedRef.current) {
      if (!pb.visible) continue;
      const dist = Math.hypot(pb.x - px, pb.y - py);
      if (dist < bestDist) {
        bestDist = dist;
        closest = pb;
      }
    }
    return closest;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    dragRef.current = {
      active: true,
      moved: false,
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
    };
    targetRotRef.current = null;
    springVelRef.current = { lon: 0, lat: 0 };
    rotRef.current.vx = 0;
    rotRef.current.vy = 0;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    if (dragRef.current.active && mode === "3d") {
      const dx = event.clientX - dragRef.current.lastX;
      const dy = event.clientY - dragRef.current.lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        dragRef.current.moved = true;
      }
      dragRef.current.lastX = event.clientX;
      dragRef.current.lastY = event.clientY;
      const dLon = -dx * 0.0065;
      const dLat = dy * 0.0055;
      rotRef.current.lon += dLon;
      rotRef.current.lat = Math.max(-0.82, Math.min(0.82, rotRef.current.lat + dLat));
      rotRef.current.vx = dLon * 0.7;
      rotRef.current.vy = dLat * 0.7;
      if (prefersReducedMotion) drawOnceRef.current?.();
      if (hoveredId !== null) setHoveredId(null);
      return;
    }

    const hit = hitTest(event.nativeEvent.offsetX, event.nativeEvent.offsetY);
    const nextId = hit ? hit.beacon.id : null;
    if (nextId !== hoveredId) {
      setHoveredId(nextId);
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    dragRef.current.pointerId = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!wasMoved) {
      const hit = hitTest(event.nativeEvent.offsetX, event.nativeEvent.offsetY);
      if (hit) {
        onSelectNode?.(hit.beacon.node);
        onSelectRegion?.(hit.beacon.geo.iso);
      }
    }
  };

  const handlePointerCancel = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    dragRef.current.active = false;
    dragRef.current.moved = false;
    dragRef.current.pointerId = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handlePointerLeave = () => {
    if (!dragRef.current.active && hoveredId !== null) {
      setHoveredId(null);
    }
  };

  const modeToggleStyle = useMemo(() => {
    if (mode !== "2d") return undefined;
    const bounds = resolve2DBounds(size.width, size.height);
    const rightInset = Math.max(8, Math.round(size.width - (bounds.left + bounds.mapW)));
    const gutterBelow = Math.max(0, size.height - (bounds.top + bounds.mapH));
    const bottomInset = Math.max(2, Math.round((gutterBelow - 24) * 0.5));
    return { right: rightInset, bottom: bottomInset };
  }, [mode, size.height, size.width]);

  return (
    <div
      ref={wrapRef}
      className={cn("relative w-full overflow-hidden bg-transparent", className)}
      style={{ height }}
    >
      {showModeToggle ? (
        <div
          role="group"
          aria-label={locale === "zh-CN" ? "地图投影模式" : "Map projection"}
          style={modeToggleStyle}
          className="absolute right-2 bottom-2 z-10 inline-flex items-center rounded-[6px] bg-card/90 p-0.5 font-mono text-[10px] shadow-[var(--geist-shadow-subtle-2)]"
        >
          <button
            type="button"
            aria-pressed={mode === "3d"}
            onClick={() => setMode("3d")}
            className={cn(
              "h-5 cursor-pointer rounded-[4px] px-2 transition-colors focus-visible:ring-1 focus-visible:ring-ring/40 focus-visible:outline-none",
              mode === "3d"
                ? "bg-primary font-medium text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            3D
          </button>
          <button
            type="button"
            aria-pressed={mode === "2d"}
            onClick={() => setMode("2d")}
            className={cn(
              "h-5 cursor-pointer rounded-[4px] px-2 transition-colors focus-visible:ring-1 focus-visible:ring-ring/40 focus-visible:outline-none",
              mode === "2d"
                ? "bg-primary font-medium text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            2D
          </button>
        </div>
      ) : null}

      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerLeave}
        className={cn(
          "block size-full touch-none select-none",
          interactive
            ? hoveredId
              ? "cursor-pointer"
              : mode === "3d"
                ? "cursor-grab active:cursor-grabbing"
                : "cursor-crosshair"
            : "cursor-default"
        )}
      />
    </div>
  );
}
