import { resolveNodeGeo } from "@/components/canvas";
import { formatRegionName, resolveNodeId } from "@/lib/format";
import type { Locale, NodeView } from "@/lib/types";

const STALE_GRACE_SEC = 45;
const FLEET_RING_CAPACITY = 32;
const NODE_CPU_RING_CAPACITY = 24;

const CITY_IATA_MAP: Record<string, string> = {
  "Hong Kong": "HKG",
  Tokyo: "TYO",
  Osaka: "OSA",
  Singapore: "SIN",
  "San Jose": "SJC",
  "Los Angeles": "LAX",
  "New York": "NYC",
  Seattle: "SEA",
  Chicago: "ORD",
  Dallas: "DFW",
  Miami: "MIA",
  Ashburn: "IAD",
  Frankfurt: "FRA",
  London: "LHR",
  Paris: "CDG",
  Amsterdam: "AMS",
  Toronto: "YYZ",
  Vancouver: "YVR",
  Sydney: "SYD",
  Seoul: "ICN",
  Taipei: "TPE",
  China: "CHN",
  Shanghai: "SHA",
  Beijing: "PEK",
  Shenzhen: "SZX",
  Mumbai: "BOM",
  "Sao Paulo": "GRU",
  Moscow: "MOW",
  Stockholm: "ARN",
  Helsinki: "HEL",
  Zurich: "ZRH",
  Dublin: "DUB",
  Warsaw: "WAW",
  Madrid: "MAD",
  Milan: "MIL",
  Dubai: "DXB",
  Johannesburg: "JNB",
  Auckland: "AKL",
  "Ho Chi Minh": "SGN",
  Bangkok: "BKK",
  "Kuala Lumpur": "KUL",
  Jakarta: "JKT",
  Istanbul: "IST",
};

const KNOWN_CITY_HINT =
  /\b(lax|los[\s-]?angeles|sjc|sfo|silicon|san[\s-]?jose|nyc|ewr|jfk|new[\s-]?york|sea|seattle|ord|chicago|dfw|dallas|mia|miami|iad|ashburn|virginia|tyo|nrt|hnd|tokyo|osa|kix|osaka|hkg|hk|hong[\s-]?kong|sin|sgp|sg|singapore|fra|frankfurt|lon|lhr|london|ams|amsterdam|cdg|par|paris|syd|sydney|sel|icn|seoul|tpe|taipei|sha|pvg|shanghai|pek|bjs|beijing|szx|can|shenzhen|guangzhou|yyz|tor|toronto|yvr|vancouver)\b/i;

export interface NodeRegionStamp {
  iso: string;
  iata: string;
  city: string;
  stamp: string;
  shortLoc: string;
  hasLocation: boolean;
}

export interface TelemetryRingBuffers {
  fleetThroughput: number[];
  nodeCpu: Record<string, Array<number | null>>;
}

export function resolvePublicNodeStatus(
  node: NodeView,
  nowSec: number,
): "online" | "offline" {
  if (node.status === "offline" || node.status === "waiting_registration") {
    return "offline";
  }
  const lastSeen = Number(node.last_seen || 0);
  if (!lastSeen) return "online";
  const interval = Number(node.test_interval_sec || 0);
  const grace =
    Number.isFinite(interval) && interval > 0
      ? Math.max(STALE_GRACE_SEC, Math.ceil(interval * 2.5))
      : STALE_GRACE_SEC;
  return nowSec - lastSeen > grace ? "offline" : "online";
}

export function resolveNodeRegionStamp(node: NodeView): NodeRegionStamp {
  const geo = resolveNodeGeo(node);
  const explicitIso = String(node.region || "").trim().toUpperCase().slice(0, 2);
  const hint = [node.alias, node.stats.node_name, node.stats.hostname, node.stats.node_id]
    .filter(Boolean)
    .join(" ");
  const hasLocation = Boolean(explicitIso) || KNOWN_CITY_HINT.test(hint);
  const iso = explicitIso || geo.iso || "GL";
  const iata =
    iso === "CN"
      ? "CHN"
      : CITY_IATA_MAP[geo.city] || (geo.city ? geo.city.slice(0, 3).toUpperCase() : iso);
  const shortLoc = hasLocation ? iata : "Local";
  return {
    iso,
    iata,
    city: geo.city,
    stamp: hasLocation ? `${iso} · ${iata}` : "Local",
    shortLoc,
    hasLocation,
  };
}

export function formatNodeRegionText(node: NodeView, locale: Locale): string {
  const { stamp, iso, hasLocation } = resolveNodeRegionStamp(node);
  if (!hasLocation) return "Local";
  const localized = formatRegionName(node.region || iso, locale);
  if (!localized || localized.toUpperCase() === iso) return stamp;
  return `${stamp} · ${localized}`;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 997;
}

function seedBaselineWaveform(
  base: number,
  seed: number,
  count: number,
  clampMax?: number,
): number[] {
  const pts: number[] = [];
  const amp = Math.max(base * 0.08, clampMax ? 1.8 : 0);
  for (let i = 0; i < count; i += 1) {
    const phase = (i / Math.max(1, count - 1)) * Math.PI * 2 + seed * 0.13;
    const drift = Math.sin(phase) * amp * 0.65 + Math.cos(phase * 1.9 + seed) * amp * 0.35;
    const raw = Math.max(0, base + drift);
    pts.push(clampMax !== undefined ? Math.min(clampMax, raw) : raw);
  }
  pts.push(base);
  return pts;
}

export function appendTelemetryBuffers(
  prev: TelemetryRingBuffers,
  nodes: NodeView[],
  nowSec: number,
): TelemetryRingBuffers {
  if (nodes.length === 0) return prev;
  let totalRate = 0;
  const nextNodeCpu: Record<string, Array<number | null>> = {};

  for (const node of nodes) {
    const id = resolveNodeId(node);
    if (!id) continue;
    const isOnline = resolvePublicNodeStatus(node, nowSec) === "online";
    if (isOnline) {
      totalRate +=
        Math.max(0, Number(node.stats.network?.tx_bytes_per_sec || 0)) +
        Math.max(0, Number(node.stats.network?.rx_bytes_per_sec || 0));
    }
    const existing = prev.nodeCpu[id];
    const cpuVal =
      isOnline && Number.isFinite(Number(node.stats.cpu?.usage_percent))
        ? Math.min(100, Math.max(0, Number(node.stats.cpu.usage_percent)))
        : null;

    if (!existing || existing.length === 0) {
      nextNodeCpu[id] =
        cpuVal !== null
          ? seedBaselineWaveform(cpuVal, hashSeed(id), 10, 100)
          : [null, null, null, null];
    } else {
      const appended = [...existing, cpuVal];
      nextNodeCpu[id] =
        appended.length > NODE_CPU_RING_CAPACITY
          ? appended.slice(appended.length - NODE_CPU_RING_CAPACITY)
          : appended;
    }
  }

  let nextFleet: number[];
  if (prev.fleetThroughput.length === 0) {
    nextFleet =
      totalRate > 0 ? seedBaselineWaveform(totalRate, nodes.length * 17, 14) : [0, 0, 0, 0];
  } else {
    const appended = [...prev.fleetThroughput, totalRate];
    nextFleet =
      appended.length > FLEET_RING_CAPACITY
        ? appended.slice(appended.length - FLEET_RING_CAPACITY)
        : appended;
  }

  return {
    fleetThroughput: nextFleet,
    nodeCpu: nextNodeCpu,
  };
}
