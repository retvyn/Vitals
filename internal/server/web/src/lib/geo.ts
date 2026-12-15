import type { NodeView } from "./types.ts";

export interface GeoCoord {
  lat: number;
  lon: number;
  iso: string;
  iata: string;
  city: string;
}

interface NodeRegionStamp {
  iso: string;
  iata: string;
  city: string;
  stamp: string;
  shortLoc: string;
  hasLocation: boolean;
}

const REGION_ALIASES: Record<string, string> = {
  新加坡: "SG",
  日本: "JP",
  香港: "HK",
  中国香港: "HK",
  台湾: "TW",
  中国台湾: "TW",
  美国: "US",
  英国: "GB",
  加拿大: "CA",
  德国: "DE",
  法国: "FR",
  荷兰: "NL",
  中国: "CN",
  中国大陆: "CN",
  韩国: "KR",
  澳门: "MO",
  澳大利亚: "AU",
  俄罗斯: "RU",
  singapore: "SG",
  japan: "JP",
  "hong kong": "HK",
  hongkong: "HK",
  taiwan: "TW",
  "united states": "US",
  usa: "US",
  "united kingdom": "GB",
  uk: "GB",
  canada: "CA",
  germany: "DE",
  france: "FR",
  netherlands: "NL",
  china: "CN",
  korea: "KR",
  macau: "MO",
  macao: "MO",
  australia: "AU",
  russia: "RU",
};

const REGION_COORDS: Record<string, GeoCoord> = {
  HK: { lat: 22.32, lon: 114.17, iso: "HK", iata: "HKG", city: "Hong Kong" },
  JP: { lat: 35.68, lon: 139.69, iso: "JP", iata: "TYO", city: "Tokyo" },
  SG: { lat: 1.35, lon: 103.82, iso: "SG", iata: "SIN", city: "Singapore" },
  US: { lat: 37.34, lon: -121.89, iso: "US", iata: "SJC", city: "San Jose" },
  DE: { lat: 50.11, lon: 8.68, iso: "DE", iata: "FRA", city: "Frankfurt" },
  GB: { lat: 51.51, lon: -0.13, iso: "GB", iata: "LHR", city: "London" },
  UK: { lat: 51.51, lon: -0.13, iso: "GB", iata: "LHR", city: "London" },
  FR: { lat: 48.86, lon: 2.35, iso: "FR", iata: "CDG", city: "Paris" },
  NL: { lat: 52.37, lon: 4.9, iso: "NL", iata: "AMS", city: "Amsterdam" },
  CA: { lat: 43.65, lon: -79.38, iso: "CA", iata: "YYZ", city: "Toronto" },
  AU: { lat: -33.87, lon: 151.21, iso: "AU", iata: "SYD", city: "Sydney" },
  KR: { lat: 37.57, lon: 126.98, iso: "KR", iata: "ICN", city: "Seoul" },
  TW: { lat: 25.03, lon: 121.57, iso: "TW", iata: "TPE", city: "Taipei" },
  CN: { lat: 35.86, lon: 104.2, iso: "CN", iata: "CHN", city: "China" },
  MO: { lat: 22.2, lon: 113.54, iso: "MO", iata: "MFM", city: "Macau" },
  IN: { lat: 19.08, lon: 72.88, iso: "IN", iata: "BOM", city: "Mumbai" },
  BR: { lat: -23.55, lon: -46.63, iso: "BR", iata: "GRU", city: "Sao Paulo" },
  RU: { lat: 55.76, lon: 37.62, iso: "RU", iata: "MOW", city: "Moscow" },
  SE: { lat: 59.33, lon: 18.07, iso: "SE", iata: "ARN", city: "Stockholm" },
  FI: { lat: 60.17, lon: 24.94, iso: "FI", iata: "HEL", city: "Helsinki" },
  CH: { lat: 47.37, lon: 8.54, iso: "CH", iata: "ZRH", city: "Zurich" },
  IE: { lat: 53.35, lon: -6.26, iso: "IE", iata: "DUB", city: "Dublin" },
  PL: { lat: 52.23, lon: 21.01, iso: "PL", iata: "WAW", city: "Warsaw" },
  ES: { lat: 40.42, lon: -3.7, iso: "ES", iata: "MAD", city: "Madrid" },
  IT: { lat: 45.46, lon: 9.19, iso: "IT", iata: "MXP", city: "Milan" },
  AE: { lat: 25.2, lon: 55.27, iso: "AE", iata: "DXB", city: "Dubai" },
  ZA: { lat: -26.2, lon: 28.05, iso: "ZA", iata: "JNB", city: "Johannesburg" },
  NZ: { lat: -36.85, lon: 174.76, iso: "NZ", iata: "AKL", city: "Auckland" },
  VN: { lat: 10.82, lon: 106.63, iso: "VN", iata: "SGN", city: "Ho Chi Minh" },
  TH: { lat: 13.76, lon: 100.5, iso: "TH", iata: "BKK", city: "Bangkok" },
  MY: { lat: 3.14, lon: 101.69, iso: "MY", iata: "KUL", city: "Kuala Lumpur" },
  ID: { lat: -6.21, lon: 106.85, iso: "ID", iata: "CGK", city: "Jakarta" },
  TR: { lat: 41.01, lon: 28.98, iso: "TR", iata: "IST", city: "Istanbul" },
};

const CITY_TOKENS: ReadonlyArray<readonly [RegExp, GeoCoord]> = [
  [
    /\b(lax|los[\s_-]?angeles)\b/i,
    { lat: 34.05, lon: -118.24, iso: "US", iata: "LAX", city: "Los Angeles" },
  ],
  [
    /\b(sjc|sfo|silicon|san[\s_-]?jose)\b/i,
    { lat: 37.34, lon: -121.89, iso: "US", iata: "SJC", city: "San Jose" },
  ],
  [
    /\b(nyc|ewr|jfk|new[\s_-]?york)\b/i,
    { lat: 40.71, lon: -74.01, iso: "US", iata: "NYC", city: "New York" },
  ],
  [/\b(sea|seattle)\b/i, { lat: 47.61, lon: -122.33, iso: "US", iata: "SEA", city: "Seattle" }],
  [/\b(ord|chicago)\b/i, { lat: 41.88, lon: -87.63, iso: "US", iata: "ORD", city: "Chicago" }],
  [/\b(dfw|dallas)\b/i, { lat: 32.78, lon: -96.8, iso: "US", iata: "DFW", city: "Dallas" }],
  [/\b(mia|miami)\b/i, { lat: 25.76, lon: -80.19, iso: "US", iata: "MIA", city: "Miami" }],
  [
    /\b(iad|ashburn|virginia)\b/i,
    { lat: 39.04, lon: -77.49, iso: "US", iata: "IAD", city: "Ashburn" },
  ],
  [/\b(tyo|nrt|hnd|tokyo)\b/i, { lat: 35.68, lon: 139.69, iso: "JP", iata: "TYO", city: "Tokyo" }],
  [/\b(osa|kix|osaka)\b/i, { lat: 34.69, lon: 135.5, iso: "JP", iata: "OSA", city: "Osaka" }],
  [
    /\b(hkg|hk|hong[\s_-]?kong)\b/i,
    { lat: 22.32, lon: 114.17, iso: "HK", iata: "HKG", city: "Hong Kong" },
  ],
  [
    /\b(sin|sgp|sg|singapore)\b/i,
    { lat: 1.35, lon: 103.82, iso: "SG", iata: "SIN", city: "Singapore" },
  ],
  [/\b(fra|frankfurt)\b/i, { lat: 50.11, lon: 8.68, iso: "DE", iata: "FRA", city: "Frankfurt" }],
  [/\b(ber|berlin)\b/i, { lat: 52.52, lon: 13.4, iso: "DE", iata: "BER", city: "Berlin" }],
  [/\b(lon|lhr|london)\b/i, { lat: 51.51, lon: -0.13, iso: "GB", iata: "LHR", city: "London" }],
  [/\b(ams|amsterdam)\b/i, { lat: 52.37, lon: 4.9, iso: "NL", iata: "AMS", city: "Amsterdam" }],
  [/\b(cdg|par|paris)\b/i, { lat: 48.86, lon: 2.35, iso: "FR", iata: "CDG", city: "Paris" }],
  [/\b(syd|sydney)\b/i, { lat: -33.87, lon: 151.21, iso: "AU", iata: "SYD", city: "Sydney" }],
  [/\b(sel|icn|seoul)\b/i, { lat: 37.57, lon: 126.98, iso: "KR", iata: "ICN", city: "Seoul" }],
  [/\b(tpe|taipei)\b/i, { lat: 25.03, lon: 121.57, iso: "TW", iata: "TPE", city: "Taipei" }],
  [
    /\b(sha|pvg|shanghai)\b/i,
    { lat: 31.23, lon: 121.47, iso: "CN", iata: "SHA", city: "Shanghai" },
  ],
  [/\b(pek|bjs|beijing)\b/i, { lat: 39.9, lon: 116.41, iso: "CN", iata: "PEK", city: "Beijing" }],
  [
    /\b(szx|can|shenzhen|guangzhou)\b/i,
    { lat: 22.54, lon: 114.06, iso: "CN", iata: "SZX", city: "Shenzhen" },
  ],
  [/\b(yyz|tor|toronto)\b/i, { lat: 43.65, lon: -79.38, iso: "CA", iata: "YYZ", city: "Toronto" }],
  [/\b(yvr|vancouver)\b/i, { lat: 49.28, lon: -123.12, iso: "CA", iata: "YVR", city: "Vancouver" }],
];

const FALLBACK_REGION_KEYS = ["HK", "JP", "SG", "US", "DE", "GB", "FR", "NL", "AU"] as const;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildNodeHint(node: NodeView): string {
  return [node.alias, node.stats.node_name, node.stats.hostname, node.stats.node_id]
    .filter(Boolean)
    .join(" ");
}

export function normalizeRegionInput(value: string): string {
  const key = value.trim().toLowerCase();
  if (!key) return "";
  if (REGION_ALIASES[key]) return REGION_ALIASES[key];
  const upper = key.toUpperCase();
  return /^[A-Z]{2}$/.test(upper) ? upper : "";
}

export function normalizeIsoRegion(region?: string | null): string {
  const code = String(region || "")
    .trim()
    .toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : "";
}

export function resolveNodeLocation(node: NodeView): {
  geo: GeoCoord;
  stamp: NodeRegionStamp;
} {
  const rawRegion = String(node.region || "")
    .trim()
    .toUpperCase();
  const explicitIso = rawRegion.slice(0, 2);

  let base: GeoCoord | null = null;
  let hasLocation = Boolean(explicitIso);

  if (explicitIso && REGION_COORDS[explicitIso]) {
    base = REGION_COORDS[explicitIso];
  }

  if (!base) {
    const hint = buildNodeHint(node);
    for (const [pattern, coord] of CITY_TOKENS) {
      if (pattern.test(hint)) {
        base = coord;
        hasLocation = true;
        break;
      }
    }
  }

  if (!base) {
    const idx =
      hashString(node.stats.node_id || node.stats.node_name || "node") %
      FALLBACK_REGION_KEYS.length;
    base = REGION_COORDS[FALLBACK_REGION_KEYS[idx]];
  }

  const iso = hasLocation ? explicitIso || base.iso || "GL" : "";
  const iata = !hasLocation
    ? ""
    : iso === "CN"
      ? "CHN"
      : base.iata || (base.city ? base.city.slice(0, 3).toUpperCase() : iso);
  const shortLoc = hasLocation ? iata : "Local";

  return {
    geo: base,
    stamp: {
      iso,
      iata,
      city: base.city,
      stamp: hasLocation ? `${iso} · ${iata}` : "Local",
      shortLoc,
      hasLocation,
    },
  };
}

export function spreadGeoCoord(base: GeoCoord, slotIndex = 0, slotCount = 1): GeoCoord {
  if (slotCount <= 1) return base;
  const angle = (slotIndex / slotCount) * Math.PI * 2 + 0.4;
  const radiusDeg = 2.6;
  return {
    ...base,
    lat: Math.max(-75, Math.min(75, base.lat + Math.sin(angle) * radiusDeg * 0.7)),
    lon: base.lon + Math.cos(angle) * radiusDeg,
  };
}

export function resolveNodeGeo(node: NodeView, slotIndex = 0, slotCount = 1): GeoCoord {
  return spreadGeoCoord(resolveNodeLocation(node).geo, slotIndex, slotCount);
}

export function resolveNodeRegionStamp(node: NodeView): NodeRegionStamp {
  return resolveNodeLocation(node).stamp;
}

/**
 * Formats a monochrome architectural ISO/IATA region stamp (e.g. "DE · FRA", "HK · HKG").
 * Never emits flag emojis.
 */
export function formatRegionStamp(region?: string | null, node?: NodeView | null): string {
  const iso =
    normalizeRegionInput(String(region || "")) ||
    String(region || "")
      .trim()
      .toUpperCase();
  if (!iso) return "";
  if (iso === "CN") return "CN · CHN";

  if (node) {
    const hint = buildNodeHint(node);
    for (const [pattern, coord] of CITY_TOKENS) {
      if (coord.iso === iso && pattern.test(hint)) {
        return `${iso} · ${coord.iata}`;
      }
    }
  }

  const fallback = REGION_COORDS[iso]?.iata;
  return fallback ? `${iso} · ${fallback}` : iso;
}
