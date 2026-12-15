import { formatRegionName, resolvePublicNodeStatus } from "@/lib/format";
import { resolveNodeRegionStamp } from "@/lib/geo";
import type { Locale, NodeView } from "@/lib/types";

export { resolveNodeRegionStamp, resolvePublicNodeStatus };

const FLEET_RING_CAPACITY = 32;

export interface FleetThroughputRing {
  samples: number[];
  groupKey?: string;
  lastSampleAt?: number;
}

export function formatNodeRegionText(node: NodeView, locale: Locale): string {
  const { stamp, iso, hasLocation } = resolveNodeRegionStamp(node);
  if (!hasLocation) return "Local";
  const localized = formatRegionName(node.region || iso, locale);
  if (!localized || localized.toUpperCase() === iso) return stamp;
  return `${stamp} · ${localized}`;
}

function seedBaselineWaveform(base: number, seed: number, count: number): number[] {
  const pts: number[] = [];
  const amp = Math.max(base * 0.08, 0);
  for (let i = 0; i < count; i += 1) {
    const phase = (i / Math.max(1, count - 1)) * Math.PI * 2 + seed * 0.13;
    const drift = Math.sin(phase) * amp * 0.65 + Math.cos(phase * 1.9 + seed) * amp * 0.35;
    pts.push(Math.max(0, base + drift));
  }
  pts.push(base);
  return pts;
}

function computeOnlineThroughputRate(nodes: NodeView[], nowSec: number): number {
  let totalRate = 0;
  for (const node of nodes) {
    if (resolvePublicNodeStatus(node, nowSec) === "online") {
      totalRate +=
        Math.max(0, Number(node.stats.network?.tx_bytes_per_sec || 0)) +
        Math.max(0, Number(node.stats.network?.rx_bytes_per_sec || 0));
    }
  }
  return totalRate;
}

export function seedFleetThroughputSamples(nodes: NodeView[], nowSec: number): number[] {
  if (nodes.length === 0) return [];
  const totalRate = computeOnlineThroughputRate(nodes, nowSec);
  return totalRate > 0
    ? seedBaselineWaveform(totalRate, Math.max(1, nodes.length) * 17, 14)
    : [0, 0, 0, 0];
}

export function appendFleetThroughputRing(
  prev: FleetThroughputRing,
  fleetNodes: NodeView[],
  nowSec: number,
  groupKey: string,
  minIntervalSec = 2
): FleetThroughputRing {
  if (fleetNodes.length === 0) {
    return prev.groupKey === groupKey ? prev : { samples: [], groupKey, lastSampleAt: nowSec };
  }
  const groupChanged = prev.groupKey !== groupKey;
  if (
    !groupChanged &&
    minIntervalSec > 0 &&
    prev.lastSampleAt !== undefined &&
    prev.samples.length > 0 &&
    nowSec - prev.lastSampleAt < minIntervalSec
  ) {
    return prev;
  }

  const totalRate = computeOnlineThroughputRate(fleetNodes, nowSec);
  const prevSamples = groupChanged ? [] : prev.samples;
  let nextSamples: number[];
  if (prevSamples.length === 0) {
    nextSamples =
      totalRate > 0
        ? seedBaselineWaveform(totalRate, Math.max(1, fleetNodes.length) * 17, 14)
        : [0, 0, 0, 0];
  } else {
    const appended = [...prevSamples, totalRate];
    nextSamples =
      appended.length > FLEET_RING_CAPACITY
        ? appended.slice(appended.length - FLEET_RING_CAPACITY)
        : appended;
  }

  return {
    samples: nextSamples,
    groupKey,
    lastSampleAt: nowSec,
  };
}
