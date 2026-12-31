import type { Locale } from "@/lib/types";
import { getWorld2DLandDots, getWorldLandDots, latLonToVec3 } from "./geo-data";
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

// Precomputed 3D latitude & longitude graticule polylines to avoid per-frame trig.
const GRATICULE_RINGS: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  ...[-60, -30, 0, 30, 60].map((lat) => {
    const ring: Array<readonly [number, number, number]> = [];
    for (let lon = -180; lon <= 180; lon += 6) {
      ring.push(latLonToVec3(lat, lon));
    }
    return ring;
  }),
  ...[-120, -60, 0, 60, 120, 180].map((lon) => {
    const meridian: Array<readonly [number, number, number]> = [];
    for (let lat = -78; lat <= 78; lat += 6) {
      meridian.push(latLonToVec3(lat, lon));
    }
    return meridian;
  }),
];

interface Map2DBounds {
  left: number;
  top: number;
  mapW: number;
  mapH: number;
}

export function resolve2DBounds(w: number, h: number): Map2DBounds {
  const padX = 12;
  const padTop = 8;
  const padBottom = 34;
  const availW = Math.max(1, w - padX * 2);
  const availH = Math.max(1, h - padTop - padBottom);
  // 2.08:1 aspect ratio matches the -62°..+78° latitude window (360° × 140° projected gently)
  const targetRatio = 2.08;
  let mapW = availW;
  let mapH = availW / targetRatio;
  if (mapH > availH) {
    mapH = availH;
    mapW = availH * targetRatio;
  }
  const left = (w - mapW) * 0.5;
  const top = padTop + (availH - mapH) * 0.5;
  return { left, top, mapW, mapH };
}

function project2D(lat: number, lon: number, bounds: Map2DBounds): [number, number] {
  const x = bounds.left + ((lon + 180) / 360) * bounds.mapW;
  const clampedLat = Math.max(-62, Math.min(78, lat));
  const y = bounds.top + ((78 - clampedLat) / 140) * bounds.mapH;
  return [x, y];
}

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
  dotColor: string,
  frameColor: string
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

  const bounds = resolve2DBounds(width, height);
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Crisp subtle coordinate frame
  octx.strokeStyle = frameColor;
  octx.lineWidth = 1;
  octx.strokeRect(
    Math.round(bounds.left) + 0.5,
    Math.round(bounds.top) + 0.5,
    Math.round(bounds.mapW) - 1,
    Math.round(bounds.mapH) - 1
  );

  // Subtle internal parallels & meridians
  octx.strokeStyle = graticuleColor;
  octx.lineWidth = 1;
  octx.beginPath();
  for (const lat of [60, 30, 0, -30]) {
    const [, y] = project2D(lat, 0, bounds);
    const py = Math.round(y) + 0.5;
    octx.moveTo(bounds.left, py);
    octx.lineTo(bounds.left + bounds.mapW, py);
  }
  for (const lon of [-120, -60, 0, 60, 120]) {
    const [x] = project2D(0, lon, bounds);
    const px = Math.round(x) + 0.5;
    octx.moveTo(px, bounds.top);
    octx.lineTo(px, bounds.top + bounds.mapH);
  }
  octx.stroke();

  const landDots = getWorld2DLandDots();
  const dotR = bounds.mapW > 500 ? 1.12 : 0.9;
  octx.fillStyle = dotColor;
  octx.beginPath();
  for (let i = 0; i < landDots.length; i += 1) {
    const d = landDots[i];
    const [sx, sy] = project2D(d.lat, d.lon, bounds);
    octx.moveTo(sx + dotR, sy);
    octx.arc(sx, sy, dotR, 0, Math.PI * 2);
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

function eval3DArcPoint(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  omega: number,
  sinOmega: number,
  lift: number,
  t: number,
  cosY: number,
  sinY: number,
  cosX: number,
  sinX: number
): [number, number, number] {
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
  return [rx, ry, rz];
}

function is3DPointUnoccluded(rx: number, ry: number, rz: number): boolean {
  if (rz >= 0) return true;
  return rx * rx + ry * ry >= 1.002;
}

function draw2DQuadCurveWithComet(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  mx: number,
  my: number,
  x2: number,
  y2: number,
  tHead: number,
  arcColor: string,
  pulseColor: string,
  pulseHeadColor: string
): void {
  ctx.strokeStyle = arcColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(mx, my, x2, y2);
  ctx.stroke();

  const evalQuad = (t: number): [number, number] => {
    const inv = 1 - t;
    return [
      inv * inv * x1 + 2 * inv * t * mx + t * t * x2,
      inv * inv * y1 + 2 * inv * t * my + t * t * y2,
    ];
  };

  // Tapered directional comet tail behind the pulse head
  const tailLen = 0.14;
  const tailSteps = 8;
  ctx.lineCap = "round";
  for (let i = 0; i < tailSteps; i += 1) {
    const f0 = i / tailSteps;
    const f1 = (i + 1) / tailSteps;
    const t0 = tHead - tailLen * (1 - f0);
    const t1 = tHead - tailLen * (1 - f1);
    if (t1 <= 0 || t0 >= 1) continue;
    const [px0, py0] = evalQuad(Math.max(0, t0));
    const [px1, py1] = evalQuad(Math.min(1, t1));
    ctx.strokeStyle = pulseColor;
    ctx.globalAlpha = f1 * f1 * 0.72;
    ctx.lineWidth = 0.65 + f1 * 1.15;
    ctx.beginPath();
    ctx.moveTo(px0, py0);
    ctx.lineTo(px1, py1);
    ctx.stroke();
  }

  if (tHead >= 0 && tHead <= 1) {
    const [hx, hy] = evalQuad(tHead);
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = pulseColor;
    ctx.beginPath();
    ctx.arc(hx, hy, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.fillStyle = pulseHeadColor;
    ctx.beginPath();
    ctx.arc(hx, hy, 1.65, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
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
  locale?: Locale;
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
    locale = "en-US",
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
    // Slight inset allows elevated great-circle arcs to clear the canvas smoothly
    const radius = Math.max(64, Math.min(width, height) * 0.435);
    const cosY = Math.cos(rotLon);
    const sinY = Math.sin(rotLon);
    const cosX = Math.cos(rotLat);
    const sinX = Math.sin(rotLat);

    // 1. Subtle sculptural monochrome spherical shading
    ctx.save();
    const sphereGrad = ctx.createRadialGradient(
      cx - radius * 0.28,
      cy - radius * 0.28,
      radius * 0.08,
      cx,
      cy,
      radius
    );
    sphereGrad.addColorStop(0, palette.sphereInner);
    sphereGrad.addColorStop(0.65, palette.sphereMid);
    sphereGrad.addColorStop(1, palette.sphereRimFill);
    ctx.fillStyle = sphereGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // 2. Smooth latitude & meridian graticule clipped inside the sphere with soft limb fade
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();

    ctx.strokeStyle = palette.graticule;
    ctx.lineWidth = 0.85;
    for (let r = 0; r < GRATICULE_RINGS.length; r += 1) {
      const ring = GRATICULE_RINGS[r];
      let prevX = 0;
      let prevY = 0;
      let prevZ = -1;
      for (let i = 0; i < ring.length; i += 1) {
        const pt = ring[i];
        const rx = pt[0] * cosY - pt[2] * sinY;
        const z1 = pt[0] * sinY + pt[2] * cosY;
        const ry = pt[1] * cosX - z1 * sinX;
        const rz = pt[1] * sinX + z1 * cosX;
        const sx = cx + rx * radius;
        const sy = cy - ry * radius;
        if (i > 0 && prevZ > 0 && rz > 0) {
          const zMin = prevZ < rz ? prevZ : rz;
          const fade = Math.min(1, zMin / 0.35);
          if (fade > 0.04) {
            ctx.globalAlpha = fade;
            ctx.beginPath();
            ctx.moveTo(prevX, prevY);
            ctx.lineTo(sx, sy);
            ctx.stroke();
          }
        }
        prevX = sx;
        prevY = sy;
        prevZ = rz;
      }
    }
    ctx.globalAlpha = 1;

    // 3. Back-hemisphere dots batched in a single smooth circular pass
    const backR = radius > 160 ? 0.68 : 0.56;
    ctx.fillStyle = palette.dotBack;
    ctx.beginPath();
    for (let i = 0; i < landDots.length; i += 1) {
      const d = landDots[i];
      const rx = d.x * cosY - d.z * sinY;
      const z1 = d.x * sinY + d.z * cosY;
      const rz = d.y * sinX + z1 * cosX;
      if (rz < -0.02) {
        const ry = d.y * cosX - z1 * sinX;
        const sx = cx + rx * radius;
        const sy = cy - ry * radius;
        ctx.moveTo(sx + backR, sy);
        ctx.arc(sx, sy, backR, 0, Math.PI * 2);
      }
    }
    ctx.fill();

    // 4. Front-hemisphere dots batched into 4 smooth depth-lit tiers (~10x faster than per-dot fill)
    const tiers: Array<Array<number>> = [[], [], [], []];
    for (let i = 0; i < landDots.length; i += 1) {
      const d = landDots[i];
      const rx = d.x * cosY - d.z * sinY;
      const z1 = d.x * sinY + d.z * cosY;
      const rz = d.y * sinX + z1 * cosX;
      if (rz >= -0.02) {
        const ry = d.y * cosX - z1 * sinX;
        const sx = cx + rx * radius;
        const sy = cy - ry * radius;
        // Modulate slightly toward upper-left key light for tactile 3D relief
        const light = Math.max(0, Math.min(1, rz * 0.88 - rx * 0.14 + ry * 0.14));
        const tierIdx = light < 0.28 ? 0 : light < 0.56 ? 1 : light < 0.8 ? 2 : 3;
        tiers[tierIdx].push(sx, sy);
      }
    }

    const scaleDot = radius > 160 ? 1.15 : 0.96;
    const tierStyles: ReadonlyArray<{ r: number; alpha: number; color: string }> = [
      { r: 0.7 * scaleDot, alpha: 0.36, color: palette.dot },
      { r: 0.9 * scaleDot, alpha: 0.62, color: palette.dot },
      { r: 1.06 * scaleDot, alpha: 0.86, color: palette.dot },
      { r: 1.18 * scaleDot, alpha: 0.98, color: palette.dotHighlight },
    ];
    for (let tIdx = 0; tIdx < tiers.length; tIdx += 1) {
      const pts = tiers[tIdx];
      if (pts.length === 0) continue;
      const st = tierStyles[tIdx];
      ctx.fillStyle = st.color;
      ctx.globalAlpha = st.alpha;
      ctx.beginPath();
      for (let j = 0; j < pts.length; j += 2) {
        const sx = pts[j];
        const sy = pts[j + 1];
        ctx.moveTo(sx + st.r, sy);
        ctx.arc(sx, sy, st.r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore(); // End inner sphere clip

    // Crisp outer horizon hairline
    ctx.strokeStyle = palette.horizon;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 5. Elevated great-circle orbital arcs + luminous directional comet trails
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const arc of arcs) {
      const [ax, ay, az] = arc.from.vec;
      const [bx, by, bz] = arc.to.vec;
      const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz));
      const omega = Math.acos(dot);
      const sinOmega = Math.sin(omega);
      const lift = 0.032 + Math.min(0.085, (omega / Math.PI) * 0.085);
      const steps = 52;

      ctx.strokeStyle = palette.arc;
      ctx.lineWidth = 1;
      let prevT = 0;
      let prevX = 0;
      let prevY = 0;
      let prevZ = 0;
      let prevVis = false;
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const [rx, ry, rz] = eval3DArcPoint(
          ax,
          ay,
          az,
          bx,
          by,
          bz,
          omega,
          sinOmega,
          lift,
          t,
          cosY,
          sinY,
          cosX,
          sinX
        );
        const vis = is3DPointUnoccluded(rx, ry, rz);
        if (s > 0 && (prevVis || vis)) {
          let sx0 = prevX;
          let sy0 = prevY;
          let sz0 = prevZ;
          let sx1 = rx;
          let sy1 = ry;
          let sz1 = rz;
          if (prevVis !== vis) {
            // Binary-search exact horizon occlusion point so arcs kiss the limb seamlessly
            let lo = prevT;
            let hi = t;
            for (let b = 0; b < 5; b += 1) {
              const mid = (lo + hi) * 0.5;
              const [mx, my, mz] = eval3DArcPoint(
                ax,
                ay,
                az,
                bx,
                by,
                bz,
                omega,
                sinOmega,
                lift,
                mid,
                cosY,
                sinY,
                cosX,
                sinX
              );
              if (is3DPointUnoccluded(mx, my, mz) === prevVis) lo = mid;
              else hi = mid;
            }
            const crossT = prevVis ? lo : hi;
            const [bxCross, byCross, bzCross] = eval3DArcPoint(
              ax,
              ay,
              az,
              bx,
              by,
              bz,
              omega,
              sinOmega,
              lift,
              crossT,
              cosY,
              sinY,
              cosX,
              sinX
            );
            if (prevVis) {
              sx1 = bxCross;
              sy1 = byCross;
              sz1 = bzCross;
            } else {
              sx0 = bxCross;
              sy0 = byCross;
              sz0 = bzCross;
            }
          }
          // Continuous monotonic opacity curve across z=0 (no brightening jump at the terminator)
          const zRef = sz0 < sz1 ? sz0 : sz1;
          const fade = Math.min(1, Math.max(0.28, (zRef + 0.28) / 0.62));
          ctx.globalAlpha = fade;
          ctx.beginPath();
          ctx.moveTo(cx + sx0 * radius, cy - sy0 * radius);
          ctx.lineTo(cx + sx1 * radius, cy - sy1 * radius);
          ctx.stroke();
        }
        prevT = t;
        prevX = rx;
        prevY = ry;
        prevZ = rz;
        prevVis = vis;
      }

      // Tapered directional comet trail along the great-circle arc
      const pt = (arc.phase + timeSec * arc.speed) % 1;
      const tailLen = 0.14;
      const tailSteps = 8;
      for (let k = 0; k < tailSteps; k += 1) {
        const f0 = k / tailSteps;
        const f1 = (k + 1) / tailSteps;
        const t0 = pt - tailLen * (1 - f0);
        const t1 = pt - tailLen * (1 - f1);
        if (t1 <= 0 || t0 >= 1) continue;
        const [x0, y0, z0] = eval3DArcPoint(
          ax,
          ay,
          az,
          bx,
          by,
          bz,
          omega,
          sinOmega,
          lift,
          Math.max(0, t0),
          cosY,
          sinY,
          cosX,
          sinX
        );
        const [x1, y1, z1] = eval3DArcPoint(
          ax,
          ay,
          az,
          bx,
          by,
          bz,
          omega,
          sinOmega,
          lift,
          Math.min(1, t1),
          cosY,
          sinY,
          cosX,
          sinX
        );
        if (is3DPointUnoccluded(x0, y0, z0) && is3DPointUnoccluded(x1, y1, z1)) {
          const zFade = Math.min(1, Math.max(0.35, (Math.min(z0, z1) + 0.1) / 0.35));
          ctx.strokeStyle = palette.pulse;
          ctx.globalAlpha = f1 * f1 * 0.78 * zFade;
          ctx.lineWidth = 0.65 + f1 * 1.2;
          ctx.beginPath();
          ctx.moveTo(cx + x0 * radius, cy - y0 * radius);
          ctx.lineTo(cx + x1 * radius, cy - y1 * radius);
          ctx.stroke();
        }
      }

      const [prx, pry, prz] = eval3DArcPoint(
        ax,
        ay,
        az,
        bx,
        by,
        bz,
        omega,
        sinOmega,
        lift,
        pt,
        cosY,
        sinY,
        cosX,
        sinX
      );
      if (is3DPointUnoccluded(prx, pry, prz)) {
        const zFade = Math.min(1, Math.max(0.4, (prz + 0.1) / 0.32));
        const hx = cx + prx * radius;
        const hy = cy - pry * radius;
        ctx.globalAlpha = 0.32 * zFade;
        ctx.fillStyle = palette.pulse;
        ctx.beginPath();
        ctx.arc(hx, hy, 3.3, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = zFade;
        ctx.fillStyle = palette.pulseHead;
        ctx.beginPath();
        ctx.arc(hx, hy, 1.65, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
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
        visible: rz >= 0.015,
      });
    }
  } else {
    const bounds = resolve2DBounds(width, height);
    const bgCanvas = get2DBackgroundCanvas(
      width,
      height,
      dpr,
      isDark,
      palette.graticule,
      palette.dot,
      palette.horizon
    );
    if (bgCanvas) {
      ctx.drawImage(bgCanvas, 0, 0, width, height);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(bounds.left, bounds.top, bounds.mapW, bounds.mapH);
    ctx.clip();

    for (const arc of arcs) {
      const lat1 = arc.from.geo.lat;
      const lon1 = arc.from.geo.lon;
      const lat2 = arc.to.geo.lat;
      const lon2 = arc.to.geo.lon;
      const tHead = (arc.phase + timeSec * arc.speed) % 1;
      const dLon = lon2 - lon1;

      if (Math.abs(dLon) > 180) {
        // Shortest-path trans-Pacific antimeridian split instead of slicing backward across Eurasia
        const wrappedLon2 = dLon > 0 ? lon2 - 360 : lon2 + 360;
        const [x1, y1] = project2D(lat1, lon1, bounds);
        const [x2Virtual, y2] = project2D(lat2, wrappedLon2, bounds);
        const mx1 = (x1 + x2Virtual) * 0.5;
        const lift1 = Math.min(34, Math.hypot(x2Virtual - x1, y2 - y1) * 0.16);
        const my1 = Math.max(bounds.top + 8, (y1 + y2) * 0.5 - lift1);
        draw2DQuadCurveWithComet(
          ctx,
          x1,
          y1,
          mx1,
          my1,
          x2Virtual,
          y2,
          tHead,
          palette.arc,
          palette.pulse,
          palette.pulseHead
        );

        const shift = dLon > 0 ? bounds.mapW : -bounds.mapW;
        draw2DQuadCurveWithComet(
          ctx,
          x1 + shift,
          y1,
          mx1 + shift,
          my1,
          x2Virtual + shift,
          y2,
          tHead,
          palette.arc,
          palette.pulse,
          palette.pulseHead
        );
      } else {
        const [x1, y1] = project2D(lat1, lon1, bounds);
        const [x2, y2] = project2D(lat2, lon2, bounds);
        const mx = (x1 + x2) * 0.5;
        const dist = Math.hypot(x2 - x1, y2 - y1);
        const my = Math.max(bounds.top + 8, (y1 + y2) * 0.5 - Math.min(36, dist * 0.16));
        draw2DQuadCurveWithComet(
          ctx,
          x1,
          y1,
          mx,
          my,
          x2,
          y2,
          tHead,
          palette.arc,
          palette.pulse,
          palette.pulseHead
        );
      }
    }
    ctx.restore();

    for (const beacon of beacons) {
      const [sx, sy] = project2D(beacon.geo.lat, beacon.geo.lon, bounds);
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
    selectedRegion,
    locale,
    mode
  );

  return projectedBeacons;
}
