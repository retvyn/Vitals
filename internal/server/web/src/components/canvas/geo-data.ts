import type { NodeView } from "@/lib/types";

export interface GeoCoord {
  lat: number;
  lon: number;
  iso: string;
  city: string;
}

export interface WorldDot {
  lat: number;
  lon: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Compact continental latitude-band longitude intervals (degrees, 4° grid).
 * Zero external fetches — covers North/South America, Greenland, Europe, UK,
 * Africa, Eurasia, Japan, Taiwan, SE Asia, Australia, and New Zealand.
 */
const LAND_BANDS: ReadonlyArray<readonly [number, ReadonlyArray<readonly [number, number]>]> = [
  [74, [[-98, -78], [-54, -20], [82, 114]]],
  [70, [[-162, -130], [-118, -72], [-56, -20], [18, 32], [54, 176]]],
  [66, [[-166, -124], [-116, -64], [-52, -24], [12, 176]]],
  [62, [[-164, -126], [-118, -62], [-48, -42], [-22, -14], [5, 168]]],
  [58, [[-156, -132], [-126, -60], [-6, 0], [6, 162]]],
  [54, [[-132, -56], [-8, 1], [6, 142], [156, 162]]],
  [50, [[-126, -54], [-5, 142]]],
  [46, [[-124, -60], [-4, 140], [141, 146]]],
  [42, [[-124, -68], [-9, 132], [139, 144]]],
  [38, [[-123, -74], [-9, 44], [52, 128], [136, 142]]],
  [34, [[-120, -76], [-8, 10], [24, 122], [130, 140]]],
  [30, [[-116, -80], [-10, 34], [44, 122]]],
  [26, [[-112, -96], [-82, -79], [-16, 56], [66, 120], [120, 122]]],
  [22, [[-106, -96], [-84, -74], [-17, 38], [40, 60], [68, 116], [120, 122]]],
  [18, [[-104, -88], [-74, -68], [-16, 40], [42, 54], [72, 109], [120, 123]]],
  [14, [[-92, -82], [-17, 49], [74, 80], [98, 109], [120, 124]]],
  [10, [[-85, -60], [-16, 51], [76, 81], [98, 105], [122, 126]]],
  [6, [[-78, -52], [-12, 48], [80, 82], [100, 104], [114, 119]]],
  [2, [[-80, -48], [9, 45], [99, 105], [109, 118]]],
  [-2, [[-81, -44], [9, 41], [100, 106], [110, 118], [119, 122], [132, 146]]],
  [-6, [[-81, -35], [12, 40], [105, 116], [134, 150]]],
  [-10, [[-78, -36], [13, 41], [142, 150]]],
  [-14, [[-76, -38], [12, 41], [126, 136], [141, 146]]],
  [-18, [[-72, -39], [12, 38], [44, 50], [122, 147]]],
  [-22, [[-70, -41], [14, 36], [44, 48], [114, 151]]],
  [-26, [[-71, -48], [15, 34], [113, 153]]],
  [-30, [[-72, -50], [17, 32], [115, 153]]],
  [-34, [[-72, -53], [18, 28], [115, 124], [136, 151]]],
  [-38, [[-74, -58], [140, 149], [173, 178]]],
  [-42, [[-74, -64], [145, 148], [170, 174]]],
  [-46, [[-75, -66], [167, 171]]],
  [-50, [[-75, -68]]],
  [-54, [[-72, -66]]],
];

const DEG2RAD = Math.PI / 180;

let cachedWorldDots: WorldDot[] | null = null;

/**
 * Generates an equal-area spherical landmass dot matrix (~720–850 dots).
 */
export function getWorldLandDots(): readonly WorldDot[] {
  if (cachedWorldDots) return cachedWorldDots;
  const dots: WorldDot[] = [];
  const baseStepDeg = 4.2;

  for (const [lat, spans] of LAND_BANDS) {
    const phi = lat * DEG2RAD;
    const cosLat = Math.cos(phi);
    const sinLat = Math.sin(phi);
    const lonStep = baseStepDeg / Math.max(0.32, cosLat);

    for (const [lonStart, lonEnd] of spans) {
      for (let lon = lonStart; lon <= lonEnd + 0.01; lon += lonStep) {
        const clampedLon = Math.min(lon, lonEnd);
        const lam = clampedLon * DEG2RAD;
        dots.push({
          lat,
          lon: clampedLon,
          x: cosLat * Math.sin(lam),
          y: sinLat,
          z: cosLat * Math.cos(lam),
        });
        if (lon + lonStep > lonEnd && lonEnd - lon > lonStep * 0.45) {
          const endLam = lonEnd * DEG2RAD;
          dots.push({
            lat,
            lon: lonEnd,
            x: cosLat * Math.sin(endLam),
            y: sinLat,
            z: cosLat * Math.cos(endLam),
          });
        }
      }
    }
  }

  cachedWorldDots = dots;
  return dots;
}

const REGION_COORDS: Record<string, GeoCoord> = {
  HK: { lat: 22.32, lon: 114.17, iso: "HK", city: "Hong Kong" },
  JP: { lat: 35.68, lon: 139.69, iso: "JP", city: "Tokyo" },
  SG: { lat: 1.35, lon: 103.82, iso: "SG", city: "Singapore" },
  US: { lat: 37.34, lon: -121.89, iso: "US", city: "San Jose" },
  DE: { lat: 50.11, lon: 8.68, iso: "DE", city: "Frankfurt" },
  GB: { lat: 51.51, lon: -0.13, iso: "GB", city: "London" },
  UK: { lat: 51.51, lon: -0.13, iso: "GB", city: "London" },
  FR: { lat: 48.86, lon: 2.35, iso: "FR", city: "Paris" },
  NL: { lat: 52.37, lon: 4.9, iso: "NL", city: "Amsterdam" },
  CA: { lat: 43.65, lon: -79.38, iso: "CA", city: "Toronto" },
  AU: { lat: -33.87, lon: 151.21, iso: "AU", city: "Sydney" },
  KR: { lat: 37.57, lon: 126.98, iso: "KR", city: "Seoul" },
  TW: { lat: 25.03, lon: 121.57, iso: "TW", city: "Taipei" },
  CN: { lat: 35.86, lon: 104.2, iso: "CN", city: "China" },
  IN: { lat: 19.08, lon: 72.88, iso: "IN", city: "Mumbai" },
  BR: { lat: -23.55, lon: -46.63, iso: "BR", city: "Sao Paulo" },
  RU: { lat: 55.76, lon: 37.62, iso: "RU", city: "Moscow" },
  SE: { lat: 59.33, lon: 18.07, iso: "SE", city: "Stockholm" },
  FI: { lat: 60.17, lon: 24.94, iso: "FI", city: "Helsinki" },
  CH: { lat: 47.37, lon: 8.54, iso: "CH", city: "Zurich" },
  IE: { lat: 53.35, lon: -6.26, iso: "IE", city: "Dublin" },
  PL: { lat: 52.23, lon: 21.01, iso: "PL", city: "Warsaw" },
  ES: { lat: 40.42, lon: -3.7, iso: "ES", city: "Madrid" },
  IT: { lat: 45.46, lon: 9.19, iso: "IT", city: "Milan" },
  AE: { lat: 25.2, lon: 55.27, iso: "AE", city: "Dubai" },
  ZA: { lat: -26.2, lon: 28.05, iso: "ZA", city: "Johannesburg" },
  NZ: { lat: -36.85, lon: 174.76, iso: "NZ", city: "Auckland" },
  VN: { lat: 10.82, lon: 106.63, iso: "VN", city: "Ho Chi Minh" },
  TH: { lat: 13.76, lon: 100.5, iso: "TH", city: "Bangkok" },
  MY: { lat: 3.14, lon: 101.69, iso: "MY", city: "Kuala Lumpur" },
  ID: { lat: -6.21, lon: 106.85, iso: "ID", city: "Jakarta" },
  TR: { lat: 41.01, lon: 28.98, iso: "TR", city: "Istanbul" },
};

const CITY_TOKENS: ReadonlyArray<readonly [RegExp, GeoCoord]> = [
  [/\b(lax|los[\s-]?angeles)\b/i, { lat: 34.05, lon: -118.24, iso: "US", city: "Los Angeles" }],
  [/\b(sjc|sfo|silicon|san[\s-]?jose)\b/i, { lat: 37.34, lon: -121.89, iso: "US", city: "San Jose" }],
  [/\b(nyc|ewr|jfk|new[\s-]?york)\b/i, { lat: 40.71, lon: -74.01, iso: "US", city: "New York" }],
  [/\b(sea|seattle)\b/i, { lat: 47.61, lon: -122.33, iso: "US", city: "Seattle" }],
  [/\b(ord|chicago)\b/i, { lat: 41.88, lon: -87.63, iso: "US", city: "Chicago" }],
  [/\b(dfw|dallas)\b/i, { lat: 32.78, lon: -96.8, iso: "US", city: "Dallas" }],
  [/\b(mia|miami)\b/i, { lat: 25.76, lon: -80.19, iso: "US", city: "Miami" }],
  [/\b(iad|ashburn|virginia)\b/i, { lat: 39.04, lon: -77.49, iso: "US", city: "Ashburn" }],
  [/\b(tyo|nrt|hnd|tokyo)\b/i, { lat: 35.68, lon: 139.69, iso: "JP", city: "Tokyo" }],
  [/\b(osa|kix|osaka)\b/i, { lat: 34.69, lon: 135.5, iso: "JP", city: "Osaka" }],
  [/\b(hkg|hk|hong[\s-]?kong)\b/i, { lat: 22.32, lon: 114.17, iso: "HK", city: "Hong Kong" }],
  [/\b(sin|sgp|sg|singapore)\b/i, { lat: 1.35, lon: 103.82, iso: "SG", city: "Singapore" }],
  [/\b(fra|frankfurt)\b/i, { lat: 50.11, lon: 8.68, iso: "DE", city: "Frankfurt" }],
  [/\b(lon|lhr|london)\b/i, { lat: 51.51, lon: -0.13, iso: "GB", city: "London" }],
  [/\b(ams|amsterdam)\b/i, { lat: 52.37, lon: 4.9, iso: "NL", city: "Amsterdam" }],
  [/\b(cdg|par|paris)\b/i, { lat: 48.86, lon: 2.35, iso: "FR", city: "Paris" }],
  [/\b(syd|sydney)\b/i, { lat: -33.87, lon: 151.21, iso: "AU", city: "Sydney" }],
  [/\b(sel|icn|seoul)\b/i, { lat: 37.57, lon: 126.98, iso: "KR", city: "Seoul" }],
  [/\b(tpe|taipei)\b/i, { lat: 25.03, lon: 121.57, iso: "TW", city: "Taipei" }],
  [/\b(sha|pvg|shanghai)\b/i, { lat: 31.23, lon: 121.47, iso: "CN", city: "Shanghai" }],
  [/\b(pek|bjs|beijing)\b/i, { lat: 39.9, lon: 116.41, iso: "CN", city: "Beijing" }],
  [/\b(szx|can|shenzhen|guangzhou)\b/i, { lat: 22.54, lon: 114.06, iso: "CN", city: "Shenzhen" }],
  [/\b(yyz|tor|toronto)\b/i, { lat: 43.65, lon: -79.38, iso: "CA", city: "Toronto" }],
  [/\b(yvr|vancouver)\b/i, { lat: 49.28, lon: -123.12, iso: "CA", city: "Vancouver" }],
];

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function resolveNodeGeo(node: NodeView, slotIndex = 0, slotCount = 1): GeoCoord {
  const hint = [node.alias, node.stats.node_name, node.stats.hostname, node.stats.node_id]
    .filter(Boolean)
    .join(" ");

  let base: GeoCoord | null = null;
  const rawRegion = String(node.region || "").trim().toUpperCase();
  if (rawRegion) {
    const code = rawRegion.slice(0, 2);
    if (REGION_COORDS[code]) {
      base = REGION_COORDS[code];
    }
  }

  if (!base) {
    for (const [pattern, coord] of CITY_TOKENS) {
      if (pattern.test(hint)) {
        base = coord;
        break;
      }
    }
  }

  if (!base) {
    const fallbackKeys = ["HK", "JP", "SG", "US", "DE", "GB", "FR", "NL", "AU"];
    const idx = hashString(node.stats.node_id || node.stats.node_name || "node") % fallbackKeys.length;
    base = REGION_COORDS[fallbackKeys[idx]];
  }

  // Spread co-located nodes in a tiny radial ring so every beacon is hoverable/clickable
  if (slotCount > 1) {
    const angle = (slotIndex / slotCount) * Math.PI * 2 + 0.4;
    const radiusDeg = 2.6;
    return {
      ...base,
      lat: Math.max(-75, Math.min(75, base.lat + Math.sin(angle) * radiusDeg * 0.7)),
      lon: base.lon + Math.cos(angle) * radiusDeg,
    };
  }

  return base;
}

export function latLonToVec3(lat: number, lon: number): [number, number, number] {
  const phi = lat * DEG2RAD;
  const lam = lon * DEG2RAD;
  const cosLat = Math.cos(phi);
  return [cosLat * Math.sin(lam), Math.sin(phi), cosLat * Math.cos(lam)];
}

export function resolveNodeMedianLatencyMs(node: NodeView): number | null {
  const tests = node.stats.network_tests || [];
  const valid = tests
    .map((t) => t.latency_ms)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0);
  if (valid.length === 0) return null;
  valid.sort((a, b) => a - b);
  return valid[Math.floor(valid.length / 2)];
}
