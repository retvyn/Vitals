import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { useTheme } from "@/lib/theme";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  buildGlobeArcs,
  buildGlobeBeacons,
  computeFocusGlobeOrientation,
  computeInitialGlobeOrientation,
  renderGlobalSignalFrame,
  type GlobeProjectionMode,
  type ProjectedBeacon,
} from "./globe-renderer";

export type { GlobeProjectionMode } from "./globe-renderer";

export interface GlobalSignalCanvasProps {
  nodes: ReadonlyArray<NodeView>;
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

  const beacons = useMemo(() => buildGlobeBeacons(nodes), [nodes]);
  const arcs = useMemo(() => buildGlobeArcs(beacons), [beacons]);
  const regionSignature = useMemo(
    () => Array.from(new Set(beacons.map((b) => b.geo.iso))).sort().join(","),
    [beacons],
  );

  const initialPose = computeInitialGlobeOrientation(beacons);
  const rotRef = useRef({ lon: initialPose.lon, lat: initialPose.lat, vx: 0, vy: 0 });
  const targetRotRef = useRef<{ lon: number; lat: number } | null>(null);
  const springVelRef = useRef({ lon: 0, lat: 0 });
  const orientedRef = useRef(beacons.length > 0);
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
    } else {
      targetRotRef.current = target;
    }
  }, [beacons, selectedRegion, selectedNodeId, regionSignature, prefersReducedMotion]);

  useEffect(() => {
    hoveredIdRef.current = hoveredId;
  }, [hoveredId]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        setSize({ width: Math.floor(rect.width), height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);

    let rafId = 0;
    let lastTs = performance.now();
    const startTs = lastTs;
    const hasExplicitFocus = Boolean(selectedRegion || selectedNodeId);

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const elapsed = prefersReducedMotion ? 0 : (now - startTs) / 1000;

      if (mode === "3d" && !dragRef.current.active) {
        const target = targetRotRef.current;
        if (target) {
          const dLon = shortestAngleDelta(rotRef.current.lon, target.lon);
          const dLat = target.lat - rotRef.current.lat;
          springVelRef.current.lon += (dLon * 32 - springVelRef.current.lon * 11) * dt;
          springVelRef.current.lat += (dLat * 32 - springVelRef.current.lat * 11) * dt;
          rotRef.current.lon += springVelRef.current.lon * dt;
          rotRef.current.lat = Math.max(-0.82, Math.min(0.82, rotRef.current.lat + springVelRef.current.lat * dt));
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
          if (!prefersReducedMotion && !hoveredIdRef.current && !hasExplicitFocus) {
            rotRef.current.lon += dt * 0.085;
          }
          rotRef.current.lon += rotRef.current.vx;
          rotRef.current.lat = Math.max(-0.82, Math.min(0.82, rotRef.current.lat + rotRef.current.vy));
          rotRef.current.vx = Math.abs(rotRef.current.vx * 0.92) < 0.0001 ? 0 : rotRef.current.vx * 0.92;
          rotRef.current.vy = Math.abs(rotRef.current.vy * 0.92) < 0.0001 ? 0 : rotRef.current.vy * 0.92;
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      projectedRef.current = renderGlobalSignalFrame({
        ctx,
        width: size.width,
        height: size.height,
        mode,
        rotLon: rotRef.current.lon,
        rotLat: rotRef.current.lat,
        timeSec: elapsed,
        isDark,
        beacons,
        arcs,
        hoveredId: hoveredIdRef.current,
        selectedNodeId,
        selectedRegion,
      });

      rafId = window.requestAnimationFrame(drawFrame);
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [size, mode, isDark, beacons, arcs, selectedNodeId, selectedRegion, prefersReducedMotion]);

  const hitTest = (clientX: number, clientY: number): ProjectedBeacon | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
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
      if (hoveredId !== null) setHoveredId(null);
      return;
    }

    const hit = hitTest(event.clientX, event.clientY);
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
      const hit = hitTest(event.clientX, event.clientY);
      if (hit) {
        onSelectNode?.(hit.beacon.node);
        onSelectRegion?.(hit.beacon.geo.iso);
      }
    }
  };

  const handlePointerLeave = () => {
    if (!dragRef.current.active && hoveredId !== null) {
      setHoveredId(null);
    }
  };

  return (
    <div
      ref={wrapRef}
      className={cn("relative w-full overflow-hidden bg-transparent", className)}
      style={{ height }}
    >
      {showModeToggle ? (
        <div
          role="group"
          aria-label="Map projection"
          className="absolute right-1 bottom-1 z-10 inline-flex items-center gap-1 font-mono text-[11px] opacity-60 transition-opacity hover:opacity-100"
        >
          <button
            type="button"
            onClick={() => setMode("3d")}
            className={cn(
              "px-1 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40",
              mode === "3d"
                ? "font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            3D
          </button>
          <span aria-hidden="true" className="text-[var(--ink-faint)]">
            /
          </span>
          <button
            type="button"
            onClick={() => setMode("2d")}
            className={cn(
              "px-1 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40",
              mode === "2d"
                ? "font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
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
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        className={cn(
          "block size-full touch-none select-none",
          interactive
            ? hoveredId
              ? "cursor-pointer"
              : mode === "3d"
                ? "cursor-grab active:cursor-grabbing"
                : "cursor-crosshair"
            : "cursor-default",
        )}
      />
    </div>
  );
}
