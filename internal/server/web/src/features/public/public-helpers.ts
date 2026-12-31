import {
  formatBinaryBytes,
  formatByteRate,
  formatExpiry,
  formatLocaleDate,
  formatLocaleDateTime,
  formatShortOS,
  formatTrafficModeLabel,
  formatTrafficQuota,
  formatUptime,
  nodeDiskTotals,
  resolveNodeSelections,
} from "@/lib/format";
import type { Locale, NodeView, PublicFleetSummary } from "@/lib/types";
import { sortPublicNodesWithStatus } from "./public-groups";
import { resolveNodeRegionStamp, resolvePublicNodeStatus } from "./public-telemetry";

export { formatShortOS };
export * from "./public-url-state";
export * from "./public-groups";
export * from "./public-telemetry";

export interface FleetMetrics {
  total: number;
  online: number;
  offline: number;
  regionCount: number;
  txRate: number;
  rxRate: number;
  totalSent: number;
  totalRecv: number;
  totalCores: number;
  avgCpuPercent: number | null;
  memUsedBytes: number;
  memTotalBytes: number;
  memPercent: number | null;
  diskUsedBytes: number;
  diskTotalBytes: number;
  diskPercent: number | null;
}

export function formatThroughputPair(
  txBytesPerSec: number | null | undefined,
  rxBytesPerSec: number | null | undefined,
  separator = "  "
): string {
  const txParts = formatBinaryBytes(txBytesPerSec).split(" ");
  const rxParts = formatBinaryBytes(rxBytesPerSec).split(" ");
  if (txParts.length === 2 && rxParts.length === 2 && txParts[1] === rxParts[1]) {
    return `↑ ${txParts[0]}${separator}↓ ${rxParts[0]} ${txParts[1]}/s`;
  }
  return `↑ ${formatByteRate(txBytesPerSec)}${separator}↓ ${formatByteRate(rxBytesPerSec)}`;
}

export function sortPublicNodesDefault(nodes: NodeView[], nowSec: number): NodeView[] {
  return sortPublicNodesWithStatus(nodes, (node) => resolvePublicNodeStatus(node, nowSec));
}

export function formatOfflineDuration(node: NodeView, locale: Locale, nowSec: number): string {
  const lastSeen = Number(node.last_seen || 0);
  if (!lastSeen) return "—";
  return formatUptime(Math.max(0, nowSec - lastSeen), locale);
}

export function formatTimestamp(tsSec: number | undefined | null, locale: Locale): string {
  return formatLocaleDateTime(tsSec, locale);
}

export function formatShortDate(tsSec: number | undefined | null, locale: Locale): string {
  return formatLocaleDate(tsSec, locale);
}

export function computeFleetMetrics(nodes: NodeView[], nowSec: number): FleetMetrics {
  let online = 0;
  let offline = 0;
  let txRate = 0;
  let rxRate = 0;
  let totalSent = 0;
  let totalRecv = 0;
  let totalCores = 0;
  let cpuSum = 0;
  let cpuCount = 0;
  let memUsedBytes = 0;
  let memTotalBytes = 0;
  let memPctSum = 0;
  let memPctCount = 0;
  let diskUsedBytes = 0;
  let diskTotalBytes = 0;
  let diskPctSum = 0;
  let diskPctCount = 0;
  const regions = new Set<string>();

  for (const node of nodes) {
    const stamp = resolveNodeRegionStamp(node);
    if (stamp.hasLocation && stamp.iso) {
      regions.add(stamp.iso);
    }

    const isOnline = resolvePublicNodeStatus(node, nowSec) === "online";
    if (isOnline) {
      online += 1;
      txRate += Math.max(0, Number(node.stats.network?.tx_bytes_per_sec || 0));
      rxRate += Math.max(0, Number(node.stats.network?.rx_bytes_per_sec || 0));

      const cores = Number(node.stats.cpu?.cores || 0);
      if (Number.isFinite(cores) && cores > 0) {
        totalCores += Math.round(cores);
      }
      const cpuPct = Number(node.stats.cpu?.usage_percent);
      if (Number.isFinite(cpuPct)) {
        cpuSum += Math.min(100, Math.max(0, cpuPct));
        cpuCount += 1;
      }

      const memTotal = Number(node.stats.memory?.total || 0);
      const memUsed = Number(node.stats.memory?.used || 0);
      if (Number.isFinite(memTotal) && memTotal > 0) {
        memTotalBytes += memTotal;
        if (Number.isFinite(memUsed) && memUsed > 0) {
          memUsedBytes += Math.min(memUsed, memTotal);
        }
      }
      const memPct = Number(node.stats.memory?.used_percent);
      if (Number.isFinite(memPct)) {
        memPctSum += Math.min(100, Math.max(0, memPct));
        memPctCount += 1;
      }

      const diskTotals = nodeDiskTotals(node.stats);
      if (diskTotals.total > 0) {
        diskTotalBytes += diskTotals.total;
        diskUsedBytes += Math.min(diskTotals.used, diskTotals.total);
        diskPctSum += Math.min(100, Math.max(0, (diskTotals.used / diskTotals.total) * 100));
        diskPctCount += 1;
      }
    } else {
      offline += 1;
    }
    totalSent += Math.max(0, Number(node.stats.network?.bytes_sent || 0));
    totalRecv += Math.max(0, Number(node.stats.network?.bytes_recv || 0));
  }

  const avgCpuPercent = cpuCount > 0 ? cpuSum / cpuCount : null;
  const memPercent =
    memTotalBytes > 0
      ? (memUsedBytes / memTotalBytes) * 100
      : memPctCount > 0
        ? memPctSum / memPctCount
        : null;
  const diskPercent =
    diskTotalBytes > 0
      ? (diskUsedBytes / diskTotalBytes) * 100
      : diskPctCount > 0
        ? diskPctSum / diskPctCount
        : null;

  return {
    total: nodes.length,
    online,
    offline,
    regionCount: regions.size,
    txRate,
    rxRate,
    totalSent,
    totalRecv,
    totalCores,
    avgCpuPercent,
    memUsedBytes,
    memTotalBytes,
    memPercent,
    diskUsedBytes,
    diskTotalBytes,
    diskPercent,
  };
}

export function fleetSummaryToMetrics(
  summary: PublicFleetSummary,
  fallbackNodes: NodeView[],
  nowSec: number
): FleetMetrics {
  const fallback = computeFleetMetrics(fallbackNodes, nowSec);
  const clampPct = (v: number | null | undefined): number | null => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
  };
  return {
    total: Math.max(0, Math.round(Number(summary.total || 0))),
    online: Math.max(0, Math.round(Number(summary.online || 0))),
    offline: Math.max(0, Math.round(Number(summary.offline || 0))),
    regionCount: Math.max(
      Math.max(0, Math.round(Number(summary.region_count || 0))),
      fallback.regionCount
    ),
    txRate: Math.max(0, Number(summary.tx_bytes_per_sec || 0)),
    rxRate: Math.max(0, Number(summary.rx_bytes_per_sec || 0)),
    totalSent: Math.max(0, Number(summary.bytes_sent || 0)),
    totalRecv: Math.max(0, Number(summary.bytes_recv || 0)),
    totalCores: Math.max(0, Math.round(Number(summary.total_cores || 0))),
    avgCpuPercent: clampPct(summary.avg_cpu_percent),
    memUsedBytes: Math.max(0, Number(summary.mem_used_bytes || 0)),
    memTotalBytes: Math.max(0, Number(summary.mem_total_bytes || 0)),
    memPercent: clampPct(summary.mem_percent),
    diskUsedBytes: Math.max(0, Number(summary.disk_used_bytes || 0)),
    diskTotalBytes: Math.max(0, Number(summary.disk_total_bytes || 0)),
    diskPercent: clampPct(summary.disk_percent),
  };
}

export function resolveVirtualizationLabel(node: NodeView, locale: Locale): string {
  const raw = String(node.virtualization || node.stats.virtualization || "").trim();
  if (!raw || raw.toLowerCase() === "none") {
    return locale === "en-US" ? "Bare Metal" : "物理机";
  }
  return raw.toUpperCase();
}

export function formatNodeQuotaTooltip(node: NodeView, locale: Locale): string {
  const quota = formatTrafficQuota(node);
  if (quota.percent === null) return "";
  const mode = formatTrafficModeLabel(node.traffic_limit_type, locale);
  const resetDay = node.traffic_reset_day || 1;
  const cycleStart = node.traffic_cycle_start
    ? formatShortDate(node.traffic_cycle_start, locale)
    : "";
  if (locale === "en-US") {
    return `${quota.label} (${quota.percent.toFixed(1)}%), ${mode}, resets day ${resetDay}${
      cycleStart ? `, from ${cycleStart}` : ""
    }`;
  }
  return `${quota.label} (${quota.percent.toFixed(1)}%)，${mode}，每月 ${resetDay} 日重置${
    cycleStart ? `，始于 ${cycleStart}` : ""
  }`;
}

export function formatNodeExpiryBadge(
  node: NodeView,
  locale: Locale,
  nowSec: number
): {
  label: string;
  compactTtl: string;
  shortLabel: string;
  remainingDays: number | null;
  isException: boolean;
  state: "none" | "ok" | "soon" | "expired";
  renewing: boolean;
  tooltip: string;
} {
  const exp = formatExpiry(node.expire_at, locale, nowSec);
  if (exp.state === "none") {
    return {
      label: "",
      compactTtl: "",
      shortLabel: "",
      remainingDays: null,
      isException: false,
      state: "none",
      renewing: false,
      tooltip: "",
    };
  }
  const renewing = Boolean(node.auto_renew);
  const dateText = formatShortDate(node.expire_at, locale);
  const renewSuffix = renewing ? (locale === "en-US" ? " (Auto-renew)" : "（自动续费）") : "";
  const isException =
    exp.state === "expired" || (exp.remainingDays !== null && exp.remainingDays <= 14);
  const shortLabel =
    exp.state === "expired"
      ? locale === "en-US"
        ? "EXP"
        : "已到期"
      : exp.remainingDays !== null
        ? locale === "en-US"
          ? `${exp.remainingDays}d`
          : `${exp.remainingDays}天`
        : "";
  return {
    label: exp.label,
    compactTtl: shortLabel,
    shortLabel,
    remainingDays: exp.remainingDays,
    isException,
    state: exp.state,
    renewing,
    tooltip: `${locale === "en-US" ? "Expires" : "到期日期"}: ${dateText}${renewSuffix}`,
  };
}

export function formatDiskMetricSummary(node: NodeView): {
  percent: number | null;
  detail: string;
} {
  const { used, total } = nodeDiskTotals(node.stats);
  if (total <= 0) return { percent: null, detail: "—" };
  return {
    percent: (used / total) * 100,
    detail: `${formatBinaryBytes(used)} / ${formatBinaryBytes(total)}`,
  };
}

export function getNodeBadgeTags(node: NodeView): string[] {
  const selections = resolveNodeSelections(node);
  const out: string[] = [];
  for (const sel of selections) {
    const label = sel.tag ? `${sel.group} / ${sel.tag}` : sel.group;
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}
