import { getWorldLandDots, latLonToVec3 } from "./geo-data";
import {
  drawGlobeBeaconsAndHud,
  getGlobePalette,
  type GlobeArc,
  type GlobeBeacon,
  type GlobeProjectionMode,
  type ProjectedBeacon,
} from "./globe-hud";

export {
  buildGlobeArcs,
  buildGlobeBeacons,
  type GlobeArc,
  type GlobeBeacon,
  type GlobeProjectionMode,
  type ProjectedBeacon,
} from "./globe-hud";

const DEFAULT_GLOBE_ORIENTATION = { lon: 1.62, lat: 0.36 } as const;

// Precomputed 3D latitude ring unit vectors (4 rings × 61 points) to avoid per-frame trig.
const GRATICULE_RINGS: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  -30, 0, 30, 60,
].map((lat) => {
  const ring: Array<readonly [number, number, number]> = [];
  for (let lon = -180; lon <= 180; lon += 6) {
    ring.push(latLonToVec3(lat, lon));
  }
  return ring;
});

interface Cached2DBackground {
  key: string;
  canvas: HTMLCanvasElement;
}

let cached2DBackground: Cached2DBackground | null = null;

function get2DBackgroundCanvas(
  width: number,
  height: number,
  dpr: number,
  isDark: boolean,
  graticuleColor: string,
  dotColor: string
): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const key = `${width}x${height}x${dpr}x${isDark ? 1 : 0}`;
  if (cached2DBackground && cached2DBackground.key === key) {
    return cached2DBackground.canvas;
  }

  const offscreen = document.createElement("canvas");
  offscreen.width = Math.max(1, Math.round(width * dpr));
  offscreen.height = Math.max(1, Math.round(height * dpr));
  const octx = offscreen.getContext("2d");
  if (!octx) return null;

  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.strokeStyle = graticuleColor;
  octx.lineWidth = 1;
  octx.beginPath();
  for (const lat of [60, 30, 0, -30, -60]) {
    const [x1, y] = project2D(lat, -180, width, height);
    const [x2] = project2D(lat, 180, width, height);
    const py = Math.round(y) + 0.5;
    octx.moveTo(x1, py);
    octx.lineTo(x2, py);
  }
  for (const lon of [-120, -60, 0, 60, 120]) {
    const [x, y1] = project2D(78, lon, width, height);
    const [, y2] = project2D(-62, lon, width, height);
    const px = Math.round(x) + 0.5;
    octx.moveTo(px, y1);
    octx.lineTo(px, y2);
  }
  octx.stroke();

  const landDots = getWorldLandDots();
  octx.fillStyle = dotColor;
  octx.beginPath();
  for (let i = 0; i < landDots.length; i += 1) {
    const d = landDots[i];
    const [sx, sy] = project2D(d.lat, d.lon, width, height);
    octx.moveTo(sx + 1.15, sy);
    octx.arc(sx, sy, 1.15, 0, Math.PI * 2);
  }
  octx.fill();

  cached2DBackground = { key, canvas: offscreen };
  return offscreen;
}

function clampGlobeLat(latRad: number): number {
  return Math.max(-0.55, Math.min(0.62, latRad));
}

function computeSphericalMeanOrientation(
  pool: ReadonlyArray<GlobeBeacon>,
  minResultant = 0.45
): { lon: number; lat: number } {
  if (pool.length === 0) {
    return { lon: DEFAULT_GLOBE_ORIENTATION.lon, lat: DEFAULT_GLOBE_ORIENTATION.lat };
  }

  const byIso = new Map<string, { lat: number; lon: number }>();
  for (const b of pool) {
    if (!byIso.has(b.geo.iso)) {
      byIso.set(b.geo.iso, { lat: b.geo.lat, lon: b.geo.lon });
    }
  }
  const unique = Array.from(byIso.values());
  let sumSin = 0;
  let sumCos = 0;
  let sumLat = 0;
  for (const pt of unique) {
    const rad = (pt.lon * Math.PI) / 180;
    sumSin += Math.sin(rad);
    sumCos += Math.cos(rad);
    sumLat += pt.lat;
  }
  const resultant = Math.hypot(sumSin, sumCos) / unique.length;
  if (resultant < minResultant) {
    return { lon: DEFAULT_GLOBE_ORIENTATION.lon, lat: DEFAULT_GLOBE_ORIENTATION.lat };
  }
  const meanLon = Math.atan2(sumSin, sumCos);
  const meanLat = clampGlobeLat(((sumLat / unique.length) * Math.PI) / 180);
  return { lon: meanLon, lat: meanLat };
}

export function computeInitialGlobeOrientation(beacons: ReadonlyArray<GlobeBeacon>): {
  lon: number;
  lat: number;
} {
  const pool = beacons.some((b) => b.online) ? beacons.filter((b) => b.online) : beacons;
  return computeSphericalMeanOrientation(pool, 0.45);
}

export function computeFocusGlobeOrientation(
  beacons: ReadonlyArray<GlobeBeacon>,
  selectedRegion?: string | null,
  selectedNodeId?: string | null
): { lon: number; lat: number } | null {
  if (selectedNodeId) {
    const target = beacons.find((b) => b.id === selectedNodeId);
    if (target) {
      return {
        lon: (target.geo.lon * Math.PI) / 180,
        lat: clampGlobeLat((target.geo.lat * Math.PI) / 180),
      };
    }
  }
  if (selectedRegion) {
    const code = selectedRegion.trim().toUpperCase();
    const matched = beacons.filter((b) => b.hasLocation && b.iso.toUpperCase() === code);
    if (matched.length > 0) {
      return computeSphericalMeanOrientation(matched, 0);
    }
  }
  if (beacons.length > 0) {
    return computeInitialGlobeOrientation(beacons);
  }
  return null;
}

function project2D(lat: number, lon: number, w: number, h: number): [number, number] {
  const padX = 16;
  const padY = 18;
  const usableW = Math.max(1, w - padX * 2);
  const usableH = Math.max(1, h - padY * 2);
  const x = padX + ((lon + 180) / 360) * usableW;
  const clampedLat = Math.max(-62, Math.min(78, lat));
  const y = padY + ((78 - clampedLat) / 140) * usableH;
  return [x, y];
}

interface RenderGlobeParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr?: number;
  mode: GlobeProjectionMode;
  rotLon: number;
  rotLat: number;
  timeSec: number;
  isDark: boolean;
  beacons: ReadonlyArray<GlobeBeacon>;
  arcs: ReadonlyArray<GlobeArc>;
  hoveredId: string | null;
  selectedNodeId?: string | null;
  selectedRegion?: string | null;
}

export function renderGlobalSignalFrame(params: RenderGlobeParams): ProjectedBeacon[] {
  const {
    ctx,
    width,
    height,
    dpr = 1,
    mode,
    rotLon,
    rotLat,
    timeSec,
    isDark,
    beacons,
    arcs,
    hoveredId,
    selectedNodeId,
    selectedRegion,
  } = params;

  const palette = getGlobePalette(isDark);
  ctx.clearRect(0, 0, width, height);

  const projectedBeacons: ProjectedBeacon[] = [];

  if (mode === "3d") {
    const landDots = getWorldLandDots();
    const cx = width * 0.5;
    const cy = height * 0.5;
    const radius = Math.max(64, Math.min(width, height) * 0.445);
    const cosY = Math.cos(rotLon);
    const sinY = Math.sin(rotLon);
    const cosX = Math.cos(rotLat);
    const sinX = Math.sin(rotLat);

    ctx.save();
    ctx.strokeStyle = palette.horizon;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = palette.graticule;
    for (let r = 0; r < GRATICULE_RINGS.length; r += 1) {
      const ring = GRATICULE_RINGS[r];
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < ring.length; i += 1) {
        const pt = ring[i];
        const rx = pt[0] * cosY - pt[2] * sinY;
        const z1 = pt[0] * sinY + pt[2] * cosY;
        const ry = pt[1] * cosX - z1 * sinX;
        const rz = pt[1] * sinX + z1 * cosX;
        if (rz < 0) {
          started = false;
          continue;
        }
        const sx = cx + rx * radius;
        const sy = cy - ry * radius;
        if (!started) {
          ctx.moveTo(sx, sy);
          started = true;
        } else {
          ctx.lineTo(sx, sy);
        }
      }
      ctx.stroke();
    }
    ctx.restore();

    // Pass 1: Back-hemisphere dots batched with a single fillStyle
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.dotBack;
    for (let i = 0; i < landDots.length; i += 1) {
      const d = landDots[i];
      const rx = d.x * cosY - d.z * sinY;
      const z1 = d.x * sinY + d.z * cosY;
      const rz = d.y * sinX + z1 * cosX;
      if (rz < -0.04) {
        const ry = d.y * cosX - z1 * sinX;
        ctx.fillRect(cx + rx * radius - 0.5, cy - ry * radius - 0.5, 1, 1);
      }
    }

    // Pass 2: Front-hemisphere dots with a single fillStyle
    ctx.fillStyle = palette.dot;
    for (let i = 0; i < landDots.length; i += 1) {
      const d = landDots[i];
      const rx = d.x * cosY - d.z * sinY;
      const z1 = d.x * sinY + d.z * cosY;
      const rz = d.y * sinX + z1 * cosX;
      if (rz >= -0.04) {
        const ry = d.y * cosX - z1 * sinX;
        const depth = Math.max(0.25, (rz + 0.04) / 1.04);
        ctx.globalAlpha = 0.25 + depth * 0.72;
        ctx.beginPath();
        ctx.arc(cx + rx * radius, cy - ry * radius, 0.9 + depth * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 0.5, 0, Math.PI * 2);
    ctx.clip();

    for (const arc of arcs) {
      const [ax, ay, az] = arc.from.vec;
      const [bx, by, bz] = arc.to.vec;
      const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz));
      const omega = Math.acos(dot);
      const sinOmega = Math.sin(omega);
      const lift = 0.025 + Math.min(0.06, (omega / Math.PI) * 0.065);
      const steps = 36;

      ctx.strokeStyle = palette.arc;
      ctx.lineWidth = 1;
      let prevX = 0;
      let prevY = 0;
      let prevZ = 0;
      let hasPrev = false;
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const w1 = sinOmega > 1e-4 ? Math.sin((1 - t) * omega) / sinOmega : 1 - t;
        const w2 = sinOmega > 1e-4 ? Math.sin(t * omega) / sinOmega : t;
        const elev = 1 + Math.sin(Math.PI * t) * lift;
        const px = (ax * w1 + bx * w2) * elev;
        const py = (ay * w1 + by * w2) * elev;
        const pz = (az * w1 + bz * w2) * elev;
        const rx = px * cosY - pz * sinY;
        const z1 = px * sinY + pz * cosY;
        const ry = py * cosX - z1 * sinX;
        const rz = py * sinX + z1 * cosX;
        if (hasPrev && prevZ >= 0.02 && rz >= 0.02) {
          const minZ = prevZ < rz ? prevZ : rz;
          const fade = Math.min(1, (minZ - 0.02) / 0.24);
          if (fade > 0.02) {
            ctx.globalAlpha = fade;
            ctx.beginPath();
            ctx.moveTo(cx + prevX * radius, cy - prevY * radius);
            ctx.lineTo(cx + rx * radius, cy - ry * radius);
            ctx.stroke();
          }
        }
        prevX = rx;
        prevY = ry;
        prevZ = rz;
        hasPrev = true;
      }

      const pt = (arc.phase + timeSec * arc.speed) % 1;
      const pw1 = sinOmega > 1e-4 ? Math.sin((1 - pt) * omega) / sinOmega : 1 - pt;
      const pw2 = sinOmega > 1e-4 ? Math.sin(pt * omega) / sinOmega : pt;
      const pElev = 1 + Math.sin(Math.PI * pt) * lift;
      const px = (ax * pw1 + bx * pw2) * pElev;
      const py = (ay * pw1 + by * pw2) * pElev;
      const pz = (az * pw1 + bz * pw2) * pElev;
      const prx = px * cosY - pz * sinY;
      const pz1 = px * sinY + pz * cosY;
      const pry = py * cosX - pz1 * sinX;
      const prz = py * sinX + pz1 * cosX;
      if (prz >= 0.04 && Math.hypot(prx, pry) <= 0.985) {
        ctx.globalAlpha = Math.min(1, (prz - 0.04) / 0.22);
        ctx.fillStyle = palette.pulse;
        ctx.beginPath();
        ctx.arc(cx + prx * radius, cy - pry * radius, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    for (const beacon of beacons) {
      const [bx, by, bz] = beacon.vec;
      const rx = bx * cosY - bz * sinY;
      const z1 = bx * sinY + bz * cosY;
      const ry = by * cosX - z1 * sinX;
      const rz = by * sinX + z1 * cosX;
      projectedBeacons.push({
        beacon,
        x: cx + rx * radius,
        y: cy - ry * radius,
        z: rz,
        visible: rz >= 0.02,
      });
    }
  } else {
    const bgCanvas = get2DBackgroundCanvas(
      width,
      height,
      dpr,
      isDark,
      palette.graticule,
      palette.dot
    );
    if (bgCanvas) {
      ctx.drawImage(bgCanvas, 0, 0, width, height);
    }

    ctx.strokeStyle = palette.arc;
    ctx.lineWidth = 1;
    for (const arc of arcs) {
      const [x1, y1] = project2D(arc.from.geo.lat, arc.from.geo.lon, width, height);
      const [x2, y2] = project2D(arc.to.geo.lat, arc.to.geo.lon, width, height);
      const mx = (x1 + x2) * 0.5;
      const dist = Math.hypot(x2 - x1, y2 - y1);
      const my = (y1 + y2) * 0.5 - Math.min(48, dist * 0.2);

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();

      const t = (arc.phase + timeSec * arc.speed) % 1;
      const inv = 1 - t;
      const px = inv * inv * x1 + 2 * inv * t * mx + t * t * x2;
      const py = inv * inv * y1 + 2 * inv * t * my + t * t * y2;
      ctx.fillStyle = palette.pulse;
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const beacon of beacons) {
      const [sx, sy] = project2D(beacon.geo.lat, beacon.geo.lon, width, height);
      projectedBeacons.push({ beacon, x: sx, y: sy, z: 1, visible: true });
    }
  }

  drawGlobeBeaconsAndHud(
    ctx,
    projectedBeacons,
    width,
    height,
    timeSec,
    palette,
    hoveredId,
    selectedNodeId,
    selectedRegion
  );

  return projectedBeacons;
}
