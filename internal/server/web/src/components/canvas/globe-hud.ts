import { resolveNodeId, resolveNodeName, resolvePublicNodeStatus } from "@/lib/format";
import { resolveNodeLocation, spreadGeoCoord, type GeoCoord } from "@/lib/geo";
import type { Locale, NodeView } from "@/lib/types";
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
  sphereInner: string;
  sphereMid: string;
  sphereRimFill: string;
  dot: string;
  dotHighlight: string;
  dotBack: string;
  graticule: string;
  horizon: string;
  arc: string;
  pulse: string;
  pulseHead: string;
  critical: string;
  beaconOnline: string;
  beaconCoreRing: string;
  beaconOffline: string;
  ripple: string;
  hudBg: string;
  hudBorder: string;
  hudShadow: string;
  hudText: string;
  hudMuted: string;
  labelInk: string;
}

const DARK_GLOBE_PALETTE: GlobePalette = {
  sphereInner: "rgba(44, 44, 44, 0.34)",
  sphereMid: "rgba(20, 20, 20, 0.42)",
  sphereRimFill: "rgba(6, 6, 6, 0.72)",
  dot: "#7c7c7c",
  dotHighlight: "#a6a6a6",
  dotBack: "rgba(255, 255, 255, 0.065)",
  graticule: "rgba(255, 255, 255, 0.06)",
  horizon: "rgba(255, 255, 255, 0.13)",
  arc: "rgba(237, 237, 237, 0.18)",
  pulse: "#3dd68c",
  pulseHead: "#b8f7d8",
  critical: "#ff4d6a",
  beaconOnline: "#f2f2f2",
  beaconCoreRing: "rgba(10, 10, 10, 0.85)",
  beaconOffline: "#737373",
  ripple: "#3dd68c",
  hudBg: "rgba(17, 17, 17, 0.96)",
  hudBorder: "rgba(255, 255, 255, 0.14)",
  hudShadow: "rgba(0, 0, 0, 0.55)",
  hudText: "#ededed",
  hudMuted: "#8f8f8f",
  labelInk: "#666666",
};

const LIGHT_GLOBE_PALETTE: GlobePalette = {
  sphereInner: "rgba(255, 255, 255, 0.92)",
  sphereMid: "rgba(241, 241, 241, 0.56)",
  sphereRimFill: "rgba(208, 208, 208, 0.48)",
  dot: "#7a7a7a",
  dotHighlight: "#474747",
  dotBack: "rgba(0, 0, 0, 0.058)",
  graticule: "rgba(0, 0, 0, 0.052)",
  horizon: "rgba(0, 0, 0, 0.13)",
  arc: "rgba(23, 23, 23, 0.2)",
  pulse: "#297a3a",
  pulseHead: "#185927",
  critical: "#d91b38",
  beaconOnline: "#141414",
  beaconCoreRing: "rgba(250, 250, 250, 0.94)",
  beaconOffline: "#8f8f8f",
  ripple: "#297a3a",
  hudBg: "rgba(255, 255, 255, 0.97)",
  hudBorder: "rgba(0, 0, 0, 0.12)",
  hudShadow: "rgba(0, 0, 0, 0.10)",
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
        speed: 0.14 + (arcs.length % 4) * 0.025,
      });
    }
  }
  return arcs;
}

function formatHoverMetric(beacon: GlobeBeacon, locale: Locale): string {
  if (!beacon.online) return locale === "zh-CN" ? "离线" : "Offline";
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
  selectedRegion?: string | null,
  locale: Locale = "en-US",
  mode: GlobeProjectionMode = "3d"
): void {
  const ordered =
    projectedBeacons.length > 1
      ? [...projectedBeacons].sort((a, b) => a.z - b.z)
      : projectedBeacons;
  let hoveredProjected: ProjectedBeacon | null = null;
  const selectedRegionUpper = selectedRegion ? selectedRegion.toUpperCase() : "";

  const isDense = projectedBeacons.length > 16;

  for (const pb of ordered) {
    if (!pb.visible) continue;
    const { beacon, x, y, z } = pb;
    const isHovered = hoveredId === beacon.id;
    const isSelected =
      selectedNodeId === beacon.id ||
      (Boolean(selectedRegionUpper) &&
        beacon.hasLocation &&
        selectedRegionUpper === beacon.iso.toUpperCase());
    if (isHovered) hoveredProjected = pb;

    const limbFade = mode === "3d" ? Math.min(1, Math.max(0.28, (z - 0.01) / 0.28)) : 1;
    const isCritical = beacon.online && beacon.cpuPct >= 90;
    const signalColor = isCritical ? palette.critical : palette.ripple;

    if (beacon.online) {
      // Smooth ease-out ripple kept crisp and attenuated near the sphere limb
      const rawPhase = (timeSec * 0.45 + (beacon.geo.lon + 180) / 360) % 1;
      const easedPhase = 1 - (1 - rawPhase) * (1 - rawPhase);
      const maxRippleSpan = isDense && !isHovered && !isSelected && !isCritical ? 5.2 : 7.2;
      const rippleR =
        (isDense ? 2.5 : 3.2) +
        easedPhase * (mode === "3d" ? maxRippleSpan * (0.45 + 0.55 * limbFade) : maxRippleSpan);
      const rippleAlpha = (1 - rawPhase) * (1 - rawPhase) * (isDense ? 0.36 : 0.48) * limbFade;
      if (rippleAlpha > 0.02) {
        ctx.strokeStyle = signalColor;
        ctx.globalAlpha = rippleAlpha;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, rippleR, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (isHovered || isSelected) {
        ctx.strokeStyle = isCritical ? palette.critical : palette.beaconOnline;
        ctx.globalAlpha = 0.65 * limbFade;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(x, y, 6.8, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Crisp subtle contrast halo separating beacon core from landmass dots
      const coreR = isHovered || isSelected ? 3.4 : isCritical ? 2.9 : isDense ? 2.15 : 2.75;
      const haloPad = isDense && !isHovered && !isSelected ? 0.95 : 1.35;
      ctx.globalAlpha = 0.9 * limbFade;
      ctx.fillStyle = palette.beaconCoreRing;
      ctx.beginPath();
      ctx.arc(x, y, coreR + haloPad, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = limbFade;
      ctx.fillStyle = isCritical ? palette.critical : palette.beaconOnline;
      ctx.beginPath();
      ctx.arc(x, y, coreR, 0, Math.PI * 2);
      ctx.fill();

      // Tiny inner pinpoint highlights hovered/selected node
      if (isHovered || isSelected) {
        ctx.fillStyle = signalColor;
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const r = isHovered || isSelected ? 3.8 : 3.0;
      ctx.globalAlpha = 0.85 * limbFade;
      ctx.fillStyle = palette.beaconCoreRing;
      ctx.beginPath();
      ctx.arc(x, y, r + 1.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = palette.beaconOffline;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = palette.beaconOffline;
      ctx.beginPath();
      ctx.arc(x, y, 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  if (!hoveredProjected) return;

  const { beacon, x, y } = hoveredProjected;
  const trimmedName = beacon.name.length > 22 ? `${beacon.name.slice(0, 21)}…` : beacon.name;
  const metricText = formatHoverMetric(beacon, locale);
  const isoPrefix = beacon.hasLocation && beacon.iso ? `${beacon.iso} ` : "";
  const sepText = " · ";
  const isCritical = beacon.online && beacon.cpuPct >= 90;

  ctx.save();
  const nameFont = '500 11px "Geist Variable", "Geist Sans", ui-sans-serif, system-ui, sans-serif';
  const monoFont = '400 11px "Geist Mono", ui-monospace, monospace';

  ctx.font = monoFont;
  const isoW = isoPrefix ? ctx.measureText(isoPrefix).width : 0;
  ctx.font = nameFont;
  const nameW = ctx.measureText(trimmedName).width;
  ctx.font = monoFont;
  const sepW = ctx.measureText(sepText).width;
  const metricW = ctx.measureText(metricText).width;

  const padX = 10;
  const dotR = 2.5;
  const dotGap = 6;
  const pillW = Math.ceil(padX * 2 + dotR * 2 + dotGap + isoW + nameW + sepW + metricW);
  const pillH = 26;

  const pillX = Math.max(8, Math.min(width - pillW - 8, x - pillW / 2));
  const aboveY = y - 13 - pillH;
  const pillY = aboveY >= 6 ? aboveY : Math.min(height - pillH - 6, y + 13);

  ctx.shadowColor = palette.hudShadow;
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = palette.hudBg;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 6);
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = palette.hudBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  const midY = pillY + pillH / 2;
  const dotCx = pillX + padX + dotR;
  ctx.fillStyle = !beacon.online
    ? palette.beaconOffline
    : isCritical
      ? palette.critical
      : palette.ripple;
  ctx.beginPath();
  ctx.arc(dotCx, midY, dotR, 0, Math.PI * 2);
  ctx.fill();

  let cursorX = dotCx + dotR + dotGap;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  if (isoPrefix) {
    ctx.font = monoFont;
    ctx.fillStyle = palette.hudMuted;
    ctx.fillText(isoPrefix, cursorX, midY + 0.5);
    cursorX += isoW;
  }

  ctx.font = nameFont;
  ctx.fillStyle = palette.hudText;
  ctx.fillText(trimmedName, cursorX, midY + 0.5);
  cursorX += nameW;

  ctx.font = monoFont;
  ctx.fillStyle = palette.hudMuted;
  ctx.fillText(sepText, cursorX, midY + 0.5);
  cursorX += sepW;

  ctx.fillStyle = !beacon.online
    ? palette.hudMuted
    : isCritical
      ? palette.critical
      : palette.hudText;
  ctx.fillText(metricText, cursorX, midY + 0.5);
  ctx.restore();
}
