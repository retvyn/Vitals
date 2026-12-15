import { resolveNodeId, resolveNodeName, resolvePublicNodeStatus } from "@/lib/format";
import { resolveNodeLocation, spreadGeoCoord, type GeoCoord } from "@/lib/geo";
import type { NodeView } from "@/lib/types";
import { latLonToVec3 } from "./geo-data";

export type GlobeProjectionMode = "3d" | "2d";

export interface GlobeBeacon {
  id: string;
  name: string;
  node: NodeView;
  geo: GeoCoord;
  iso: string;
  hasLocation: boolean;
  vec: [number, number, number];
  online: boolean;
  cpuPct: number;
}

export interface ProjectedBeacon {
  beacon: GlobeBeacon;
  x: number;
  y: number;
  z: number;
  visible: boolean;
}

export interface GlobeArc {
  from: GlobeBeacon;
  to: GlobeBeacon;
  phase: number;
  speed: number;
}

interface GlobePalette {
  dot: string;
  dotBack: string;
  graticule: string;
  horizon: string;
  arc: string;
  pulse: string;
  beaconOnline: string;
  beaconOffline: string;
  ripple: string;
  hudBg: string;
  hudBorder: string;
  hudText: string;
  hudMuted: string;
  labelInk: string;
}

const DARK_GLOBE_PALETTE: GlobePalette = {
  dot: "#3a3a3a",
  dotBack: "rgba(255, 255, 255, 0.04)",
  graticule: "rgba(255, 255, 255, 0.045)",
  horizon: "rgba(255, 255, 255, 0.08)",
  arc: "rgba(255, 255, 255, 0.14)",
  pulse: "#3dd68c",
  beaconOnline: "#ededed",
  beaconOffline: "#737373",
  ripple: "#3dd68c",
  hudBg: "rgba(17, 17, 17, 0.94)",
  hudBorder: "rgba(255, 255, 255, 0.12)",
  hudText: "#ededed",
  hudMuted: "#8f8f8f",
  labelInk: "#666666",
};

const LIGHT_GLOBE_PALETTE: GlobePalette = {
  dot: "#c6c6c6",
  dotBack: "rgba(0, 0, 0, 0.04)",
  graticule: "rgba(0, 0, 0, 0.038)",
  horizon: "rgba(0, 0, 0, 0.06)",
  arc: "rgba(23, 23, 23, 0.14)",
  pulse: "#297a3a",
  beaconOnline: "#171717",
  beaconOffline: "#a8a8a8",
  ripple: "#297a3a",
  hudBg: "rgba(255, 255, 255, 0.96)",
  hudBorder: "rgba(0, 0, 0, 0.1)",
  hudText: "#171717",
  hudMuted: "#666666",
  labelInk: "#8f8f8f",
};

export function getGlobePalette(isDark: boolean): GlobePalette {
  return isDark ? DARK_GLOBE_PALETTE : LIGHT_GLOBE_PALETTE;
}

export function buildGlobeBeacons(nodes: ReadonlyArray<NodeView>, nowSec?: number): GlobeBeacon[] {
  const bucketCounts = new Map<string, number>();
  const resolved = nodes.map((node) => {
    const loc = resolveNodeLocation(node);
    const key = `${loc.geo.lat.toFixed(1)},${loc.geo.lon.toFixed(1)}`;
    bucketCounts.set(key, (bucketCounts.get(key) || 0) + 1);
    return { loc, key };
  });

  const bucketSeen = new Map<string, number>();
  return nodes.map((node, index) => {
    const { loc, key } = resolved[index];
    const slot = bucketSeen.get(key) || 0;
    bucketSeen.set(key, slot + 1);
    const total = bucketCounts.get(key) || 1;
    const geo = spreadGeoCoord(loc.geo, slot, total);
    const online =
      nowSec !== undefined && Number.isFinite(nowSec)
        ? resolvePublicNodeStatus(node, nowSec) === "online"
        : node.status === "online";
    return {
      id: resolveNodeId(node),
      name: resolveNodeName(node),
      node,
      geo,
      iso: loc.stamp.iso,
      hasLocation: loc.stamp.hasLocation,
      vec: latLonToVec3(geo.lat, geo.lon),
      online,
      cpuPct: Number.isFinite(node.stats.cpu?.usage_percent) ? node.stats.cpu.usage_percent : 0,
    };
  });
}

export function buildGlobeArcs(beacons: ReadonlyArray<GlobeBeacon>): GlobeArc[] {
  const active = beacons.filter((b) => b.online);
  if (active.length < 2) return [];
  const arcs: GlobeArc[] = [];
  const seen = new Set<string>();
  const maxArcs = 12;

  for (let i = 0; i < active.length && arcs.length < maxArcs; i += 1) {
    const a = active[i];
    for (let step = 1; step <= Math.min(3, active.length - 1) && arcs.length < maxArcs; step += 1) {
      const b = active[(i + step) % active.length];
      if (a.id === b.id) continue;
      const dist = Math.hypot(a.geo.lat - b.geo.lat, a.geo.lon - b.geo.lon);
      if (dist < 6 && active.length > 2) continue;
      const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      arcs.push({
        from: a,
        to: b,
        phase: (arcs.length * 0.27) % 1,
        speed: 0.16 + (arcs.length % 4) * 0.03,
      });
    }
  }
  return arcs;
}

function formatHoverMetric(beacon: GlobeBeacon): string {
  if (!beacon.online) return "Offline";
  return `CPU ${Math.round(beacon.cpuPct)}%`;
}

export function drawGlobeBeaconsAndHud(
  ctx: CanvasRenderingContext2D,
  projectedBeacons: ReadonlyArray<ProjectedBeacon>,
  width: number,
  height: number,
  timeSec: number,
  palette: GlobePalette,
  hoveredId: string | null,
  selectedNodeId?: string | null,
  selectedRegion?: string | null
): void {
  const ordered =
    projectedBeacons.length > 1
      ? [...projectedBeacons].sort((a, b) => a.z - b.z)
      : projectedBeacons;
  let hoveredProjected: ProjectedBeacon | null = null;
  const selectedRegionUpper = selectedRegion ? selectedRegion.toUpperCase() : "";

  for (const pb of ordered) {
    if (!pb.visible) continue;
    const { beacon, x, y } = pb;
    const isHovered = hoveredId === beacon.id;
    const isSelected =
      selectedNodeId === beacon.id ||
      (Boolean(selectedRegionUpper) &&
        beacon.hasLocation &&
        selectedRegionUpper === beacon.iso.toUpperCase());
    if (isHovered) hoveredProjected = pb;

    if (beacon.online) {
      const ripplePhase = (timeSec * 0.52 + (beacon.geo.lon + 180) / 360) % 1;
      const rippleR = 4 + ripplePhase * 9.5;
      ctx.strokeStyle = palette.ripple;
      ctx.globalAlpha = (1 - ripplePhase) * 0.42;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, rippleR, 0, Math.PI * 2);
      ctx.stroke();

      if (isHovered || isSelected) {
        ctx.strokeStyle = palette.beaconOnline;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.globalAlpha = 1;
      ctx.fillStyle = palette.beaconOnline;
      ctx.beginPath();
      ctx.arc(x, y, isHovered || isSelected ? 3.5 : 2.8, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = palette.beaconOffline;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(x, y, isHovered || isSelected ? 4 : 3.2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  if (!hoveredProjected) return;

  const { beacon, x, y } = hoveredProjected;
  const trimmedName = beacon.name.length > 20 ? `${beacon.name.slice(0, 19)}…` : beacon.name;
  const metricText = formatHoverMetric(beacon);
  const sepText = " · ";

  ctx.save();
  const nameFont = '500 11px "Geist Variable", "Geist Sans", ui-sans-serif, system-ui, sans-serif';
  const monoFont = '400 11px "Geist Mono", ui-monospace, monospace';

  ctx.font = nameFont;
  const nameW = ctx.measureText(trimmedName).width;
  ctx.font = monoFont;
  const sepW = ctx.measureText(sepText).width;
  const metricW = ctx.measureText(metricText).width;

  const padX = 10;
  const dotR = 2.5;
  const dotGap = 6;
  const pillW = Math.ceil(padX * 2 + dotR * 2 + dotGap + nameW + sepW + metricW);
  const pillH = 24;

  const pillX = Math.max(8, Math.min(width - pillW - 8, x - pillW / 2));
  const aboveY = y - 12 - pillH;
  const pillY = aboveY >= 6 ? aboveY : Math.min(height - pillH - 6, y + 12);

  ctx.fillStyle = palette.hudBg;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.strokeStyle = palette.hudBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  const midY = pillY + pillH / 2;
  const dotCx = pillX + padX + dotR;
  ctx.fillStyle = beacon.online ? palette.ripple : palette.beaconOffline;
  ctx.beginPath();
  ctx.arc(dotCx, midY, dotR, 0, Math.PI * 2);
  ctx.fill();

  let cursorX = dotCx + dotR + dotGap;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  ctx.font = nameFont;
  ctx.fillStyle = palette.hudText;
  ctx.fillText(trimmedName, cursorX, midY + 0.5);
  cursorX += nameW;

  ctx.font = monoFont;
  ctx.fillStyle = palette.hudMuted;
  ctx.fillText(sepText, cursorX, midY + 0.5);
  cursorX += sepW;

  ctx.fillStyle = beacon.online ? palette.hudText : palette.hudMuted;
  ctx.fillText(metricText, cursorX, midY + 0.5);
  ctx.restore();
}
