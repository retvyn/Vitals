import {
  formatBinaryBytes,
  formatByteRate,
  formatExpiry,
  formatTrafficModeLabel,
  formatTrafficQuota,
  formatUptime,
  nodeDiskPercent,
  nodeDiskTotals,
  resolveNodeSelections,
} from "@/lib/format";
import type { Locale, NodeView } from "@/lib/types";
import { sortPublicNodesWithStatus } from "./public-groups";
import { resolveNodeRegionStamp, resolvePublicNodeStatus } from "./public-telemetry";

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

const SHORT_OS_PATTERNS: ReadonlyArray<readonly [RegExp, (match: RegExpMatchArray) => string]> = [
  [/^debian(?:\s+gnu\/linux)?\s+(\d+(?:\.\d+)?)/i, (m) => `Debian ${m[1]}`],
  [/^ubuntu\s+(\d+\.\d+)(?:\.\d+)?/i, (m) => `Ubuntu ${m[1]}`],
  [/^windows\s+server\s+(\d{4})/i, (m) => `Windows ${m[1]}`],
  [/^windows\s+(\d+(?:\.\d+)?)/i, (m) => `Windows ${m[1]}`],
  [/^alpine(?:\s+linux)?\s+v?(\d+\.\d+)/i, (m) => `Alpine ${m[1]}`],
  [/^(?:mac\s*os(?:\s+x)?|osx)\s+(\d+\.\d+)(?:\.\d+)?/i, (m) => `macOS ${m[1]}`],
  [/^rocky(?:\s+linux)?\s+(\d+(?:\.\d+)?)/i, (m) => `Rocky ${m[1]}`],
  [/^almalinux\s+(\d+(?:\.\d+)?)/i, (m) => `AlmaLinux ${m[1]}`],
  [/^centos(?:\s+(?:linux|stream))?\s+(\d+(?:\.\d+)?)/i, (m) => `CentOS ${m[1]}`],
  [/^red\s*hat(?:\s+enterprise\s+linux)?\s+(\d+(?:\.\d+)?)/i, (m) => `RHEL ${m[1]}`],
  [/^fedora(?:\s+linux)?\s+(\d+)/i, (m) => `Fedora ${m[1]}`],
  [/^freebsd\s+(\d+(?:\.\d+)?)/i, (m) => `FreeBSD ${m[1]}`],
  [/^opensuse(?:\s+\w+)?\s+(\d+(?:\.\d+)?)/i, (m) => `openSUSE ${m[1]}`],
  [/^arch(?:\s+linux)?\b/i, () => "Arch"],
];

export function formatShortOS(os?: string | null): string {
  const raw = String(os || "").trim();
  if (!raw) return "—";
  const cleaned = raw.replace(/\s*\([^)]*\)/g, "").trim();
  for (const [pattern, formatter] of SHORT_OS_PATTERNS) {
    const match = cleaned.match(pattern);
    if (match) return formatter(match);
  }
  return cleaned.length > 18 ? `${cleaned.slice(0, 17)}…` : cleaned;
}

export function formatThroughputPair(
  txBytesPerSec: number | null | undefined,
  rxBytesPerSec: number | null | undefined,
  separator = "  ",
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

export function formatOfflineDuration(
  node: NodeView,
  locale: Locale,
  nowSec: number,
): string {
  const lastSeen = Number(node.last_seen || 0);
  if (!lastSeen) return "—";
  return formatUptime(Math.max(0, nowSec - lastSeen), locale);
}

export function formatTimestamp(tsSec: number | undefined | null, locale: Locale): string {
  const ts = Number(tsSec || 0);
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  return new Date(ts * 1000).toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatShortDate(tsSec: number | undefined | null, locale: Locale): string {
  const ts = Number(tsSec || 0);
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  return new Date(ts * 1000).toLocaleDateString(locale);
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
      }
      const diskPct = nodeDiskPercent(node.stats);
      if (diskPct !== null && Number.isFinite(diskPct)) {
        diskPctSum += Math.min(100, Math.max(0, diskPct));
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

export function resolvePrimaryProbeLatency(node: NodeView): {
  label: string;
  ms: number | null;
  status: "ok" | "err" | "none";
  probeName: string;
  lossPct: number | null;
} {
  const tests = node.stats.network_tests || [];
  if (tests.length === 0) {
    return { label: "—", ms: null, status: "none", probeName: "", lossPct: null };
  }
  const okProbe = tests.find(
    (item) =>
      item.status === "ok" &&
      typeof item.latency_ms === "number" &&
      Number.isFinite(item.latency_ms),
  );
  if (okProbe && typeof okProbe.latency_ms === "number") {
    const val = okProbe.latency_ms;
    const formatted = val < 10 ? `${val.toFixed(1)} ms` : `${Math.round(val)} ms`;
    return {
      label: formatted,
      ms: val,
      status: "ok",
      probeName: okProbe.name,
      lossPct: typeof okProbe.packet_loss === "number" ? okProbe.packet_loss : null,
    };
  }
  const first = tests[0];
  return {
    label: "ERR",
    ms: null,
    status: "err",
    probeName: first.name,
    lossPct: typeof first.packet_loss === "number" ? first.packet_loss : null,
  };
}

export function getNodeNetworkBarPercent(node: NodeView): number {
  const tx = Math.max(0, Number(node.stats.network?.tx_bytes_per_sec || 0));
  const rx = Math.max(0, Number(node.stats.network?.rx_bytes_per_sec || 0));
  const totalBytesPerSec = tx + rx;
  if (totalBytesPerSec <= 0) return 0;
  const linkMbps = Number(node.net_speed_mbps || node.stats.net_speed_mbps || 0);
  if (Number.isFinite(linkMbps) && linkMbps > 0) {
    const linkBytesPerSec = (linkMbps * 1_000_000) / 8;
    return Math.min(100, (totalBytesPerSec / linkBytesPerSec) * 100);
  }
  return Math.min(100, (Math.log10(totalBytesPerSec / 1024 + 1) / 5) * 100);
}

export function resolveVirtualizationLabel(node: NodeView, locale: Locale): string {
  const raw = String(node.virtualization || node.stats.virtualization || "").trim();
  if (!raw || raw.toLowerCase() === "none") {
    return locale === "en-US" ? "Bare Metal" : "物理机";
  }
  return raw.toUpperCase();
}

export function resolveNodeDiskType(node: NodeView): string {
  const explicit = String(node.disk_type || node.stats.disk_type || "").trim();
  if (explicit) return explicit;
  const firstDetail = node.stats.disk_details?.find((d) => d.type)?.type;
  return firstDetail || "";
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
    return `${quota.label} (${quota.percent.toFixed(1)}%) · ${mode} · Resets day ${resetDay}${
      cycleStart ? ` · From ${cycleStart}` : ""
    }`;
  }
  return `${quota.label} (${quota.percent.toFixed(1)}%) · ${mode} · 每月 ${resetDay} 日重置${
    cycleStart ? ` · 始于 ${cycleStart}` : ""
  }`;
}

export function formatNodeExpiryBadge(
  node: NodeView,
  locale: Locale,
  nowSec: number,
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
  const renewSuffix = renewing
    ? locale === "en-US"
      ? " · Auto-renew"
      : " · 自动续费"
    : "";
  const isException =
    exp.state === "expired" || (exp.remainingDays !== null && exp.remainingDays <= 14);
  const shortLabel =
    exp.state === "expired"
      ? locale === "en-US"
        ? "EXP"
        : "已到期"
      : exp.remainingDays !== null
        ? `${exp.remainingDays}d`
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
  const percent = nodeDiskPercent(node.stats);
  let total = 0;
  let used = 0;
  for (const part of node.stats.disk || []) {
    if (part.total > 0) total += part.total;
    if (part.used > 0) used += part.used;
  }
  if (total <= 0) return { percent: null, detail: "—" };
  return {
    percent,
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
