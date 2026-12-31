import {
  compareNodeDisplayName,
  formatExpiry,
  formatShortOS,
  formatTrafficQuota,
  nodeDiskPercent,
  resolveNodeId,
  resolveNodeName,
} from "@/lib/format";
import { normalizeIsoRegion } from "@/lib/geo";
import type { Locale, NodeView } from "@/lib/types";

export { normalizeIsoRegion };

export interface FleetKpis {
  total: number;
  online: number;
  offline: number;
  waiting: number;
  onlineRatePct: number | null;
}

export interface TrafficKpis {
  txBytesPerSec: number;
  rxBytesPerSec: number;
  totalBytesPerSec: number;
}

export type AttentionReason =
  "offline" | "pending" | "cpu" | "memory" | "disk" | "quota" | "expiry";
export type AttentionSeverity = "critical" | "warning" | "healthy";

export interface AttentionNodeRow {
  nodeId: string;
  nodeName: string;
  hostname?: string;
  region?: string;
  ipv4?: string;
  osLabel: string;
  status: NodeView["status"];
  online: boolean;
  cpuPct: number | null;
  memPct: number | null;
  diskPct: number | null;
  peakPct: number;
  txBytesPerSec: number;
  rxBytesPerSec: number;
  uptimeSec: number;
  reasons: AttentionReason[];
  criticalReasons: AttentionReason[];
  severity: AttentionSeverity;
}

export function deriveFleetKpis(nodes: readonly NodeView[]): FleetKpis {
  let online = 0;
  let offline = 0;
  let waiting = 0;
  for (const node of nodes) {
    if (node.status === "online") online += 1;
    else if (node.status === "waiting_registration") waiting += 1;
    else offline += 1;
  }
  const total = nodes.length;
  return {
    total,
    online,
    offline,
    waiting,
    onlineRatePct: total > 0 ? (online / total) * 100 : null,
  };
}

export function deriveTrafficKpis(nodes: readonly NodeView[]): TrafficKpis {
  let txBytesPerSec = 0;
  let rxBytesPerSec = 0;
  for (const node of nodes) {
    if (node.status !== "online") continue;
    const tx = Number(node.stats?.network?.tx_bytes_per_sec);
    const rx = Number(node.stats?.network?.rx_bytes_per_sec);
    if (Number.isFinite(tx) && tx > 0) txBytesPerSec += tx;
    if (Number.isFinite(rx) && rx > 0) rxBytesPerSec += rx;
  }
  return {
    txBytesPerSec,
    rxBytesPerSec,
    totalBytesPerSec: txBytesPerSec + rxBytesPerSec,
  };
}

const SEVERITY_RANK: Record<AttentionSeverity, number> = {
  critical: 0,
  warning: 1,
  healthy: 2,
};

export function deriveAttentionRows(
  nodes: readonly NodeView[],
  locale: Locale
): AttentionNodeRow[] {
  const rows: AttentionNodeRow[] = [];
  for (const node of nodes) {
    const nodeId = resolveNodeId(node);
    if (!nodeId) continue;
    const online = node.status === "online";
    const stats = node.stats;
    const cpuRaw = Number(stats?.cpu?.usage_percent);
    const memRaw = Number(stats?.memory?.used_percent);
    const diskRaw = stats ? nodeDiskPercent(stats) : null;
    const cpuPct = online && Number.isFinite(cpuRaw) ? cpuRaw : null;
    const memPct = online && Number.isFinite(memRaw) ? memRaw : null;
    const diskPct = online && diskRaw !== null && Number.isFinite(diskRaw) ? diskRaw : null;
    const txRaw = Number(stats?.network?.tx_bytes_per_sec);
    const rxRaw = Number(stats?.network?.rx_bytes_per_sec);

    const reasons: AttentionReason[] = [];
    const criticalReasons: AttentionReason[] = [];
    let severity: AttentionSeverity = "healthy";

    if (node.status === "waiting_registration") {
      reasons.push("pending");
      severity = "warning";
    } else if (!online) {
      reasons.push("offline");
      criticalReasons.push("offline");
      severity = "critical";
    } else {
      if (cpuPct !== null && cpuPct >= 75) {
        reasons.push("cpu");
        if (cpuPct >= 90) {
          criticalReasons.push("cpu");
          severity = "critical";
        } else if (severity === "healthy") {
          severity = "warning";
        }
      }
      if (memPct !== null && memPct >= 75) {
        reasons.push("memory");
        if (memPct >= 90) {
          criticalReasons.push("memory");
          severity = "critical";
        } else if (severity === "healthy") {
          severity = "warning";
        }
      }
      if (diskPct !== null && diskPct >= 75) {
        reasons.push("disk");
        if (diskPct >= 90) {
          criticalReasons.push("disk");
          severity = "critical";
        } else if (severity === "healthy") {
          severity = "warning";
        }
      }
    }

    const quota = formatTrafficQuota(node);
    if (quota.percent !== null && quota.percent >= 85) {
      reasons.push("quota");
      if (quota.percent >= 95) {
        criticalReasons.push("quota");
        severity = "critical";
      } else if (severity === "healthy") {
        severity = "warning";
      }
    }

    const expiry = formatExpiry(node.expire_at, locale);
    if (expiry.state === "expired" || expiry.state === "soon") {
      reasons.push("expiry");
      if (expiry.state === "expired") {
        criticalReasons.push("expiry");
        severity = "critical";
      } else if (severity === "healthy") {
        severity = "warning";
      }
    }

    const peakPct = Math.max(cpuPct ?? 0, memPct ?? 0, diskPct ?? 0);

    rows.push({
      nodeId,
      nodeName: resolveNodeName(node),
      hostname: node.status !== "waiting_registration" ? stats?.hostname?.trim() || "" : "",
      region: node.region,
      ipv4: stats?.public_ipv4,
      osLabel: formatShortOS(stats?.os, ""),
      status: node.status,
      online,
      cpuPct,
      memPct,
      diskPct,
      peakPct,
      txBytesPerSec: online && Number.isFinite(txRaw) && txRaw > 0 ? txRaw : 0,
      rxBytesPerSec: online && Number.isFinite(rxRaw) && rxRaw > 0 ? rxRaw : 0,
      uptimeSec: Number(stats?.uptime_sec || 0),
      reasons,
      criticalReasons,
      severity,
    });
  }

  return rows.sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    if (a.online !== b.online) return a.online ? 1 : -1;
    if (a.peakPct !== b.peakPct) return b.peakPct - a.peakPct;
    return compareNodeDisplayName(a.nodeName, b.nodeName);
  });
}

export function formatDashboardPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  return `${Number(value.toFixed(1))}%`;
}
