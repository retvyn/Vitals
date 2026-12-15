import {
  compareNodeDisplayName,
  filterNodesBySearch,
  flattenGroupTree,
  parseSelectionValue,
  resolveNodeId,
  resolveNodeName,
  resolveNodeSelectionValues,
} from "@/lib/format";
import type { AgentUpdateInfo, GroupNode, Locale, NodeView } from "@/lib/types";
import type { NodeStatusCounts, NodeStatusFilter } from "./ServersControls";

export interface GroupCatalogEntry {
  group: string;
  tags: string[];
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

const DEFAULT_IATA_BY_ISO: Record<string, string> = {
  HK: "HKG",
  JP: "TYO",
  SG: "SIN",
  US: "SJC",
  DE: "FRA",
  GB: "LHR",
  UK: "LHR",
  FR: "CDG",
  NL: "AMS",
  CA: "YYZ",
  AU: "SYD",
  KR: "ICN",
  TW: "TPE",
  CN: "CHN",
  MO: "MFM",
  IN: "BOM",
  BR: "GRU",
  RU: "MOW",
  SE: "ARN",
  FI: "HEL",
  CH: "ZRH",
  IE: "DUB",
  PL: "WAW",
  ES: "MAD",
  IT: "MXP",
  AE: "DXB",
  ZA: "JNB",
  NZ: "AKL",
  VN: "SGN",
  TH: "BKK",
  MY: "KUL",
  ID: "CGK",
  TR: "IST",
};

const CITY_IATA_PATTERNS: ReadonlyArray<readonly [RegExp, string, string]> = [
  [/\b(lax|los[\s_-]?angeles)\b/i, "US", "LAX"],
  [/\b(sjc|sfo|silicon|san[\s_-]?jose)\b/i, "US", "SJC"],
  [/\b(nyc|ewr|jfk|new[\s_-]?york)\b/i, "US", "NYC"],
  [/\b(sea|seattle)\b/i, "US", "SEA"],
  [/\b(ord|chicago)\b/i, "US", "ORD"],
  [/\b(dfw|dallas)\b/i, "US", "DFW"],
  [/\b(mia|miami)\b/i, "US", "MIA"],
  [/\b(iad|ashburn|virginia)\b/i, "US", "IAD"],
  [/\b(tyo|nrt|hnd|tokyo)\b/i, "JP", "TYO"],
  [/\b(osa|kix|osaka)\b/i, "JP", "OSA"],
  [/\b(hkg|hong[\s_-]?kong)\b/i, "HK", "HKG"],
  [/\b(sin|sgp|singapore)\b/i, "SG", "SIN"],
  [/\b(fra|frankfurt)\b/i, "DE", "FRA"],
  [/\b(ber|berlin)\b/i, "DE", "BER"],
  [/\b(lhr|lon|london)\b/i, "GB", "LHR"],
  [/\b(ams|amsterdam)\b/i, "NL", "AMS"],
  [/\b(cdg|par|paris)\b/i, "FR", "CDG"],
  [/\b(syd|sydney)\b/i, "AU", "SYD"],
  [/\b(icn|sel|seoul)\b/i, "KR", "ICN"],
  [/\b(tpe|taipei)\b/i, "TW", "TPE"],
  [/\b(sha|pvg|shanghai)\b/i, "CN", "SHA"],
  [/\b(pek|bjs|beijing)\b/i, "CN", "PEK"],
  [/\b(szx|can|shenzhen|guangzhou)\b/i, "CN", "SZX"],
  [/\b(yyz|tor|toronto)\b/i, "CA", "YYZ"],
  [/\b(yvr|vancouver)\b/i, "CA", "YVR"],
];

export function normalizeRegionInput(value: string): string {
  const key = value.trim().toLowerCase();
  if (!key) return "";
  if (REGION_ALIASES[key]) return REGION_ALIASES[key];
  const upper = key.toUpperCase();
  return /^[A-Z]{2}$/.test(upper) ? upper : "";
}

/**
 * Formats a monochrome architectural ISO/IATA region stamp (e.g. "DE · FRA", "HK · HKG").
 * Never emits flag emojis.
 */
export function formatRegionStamp(region?: string | null, node?: NodeView | null): string {
  const iso = normalizeRegionInput(String(region || "")) || String(region || "").trim().toUpperCase();
  if (!iso) return "";
  if (iso === "CN") return "CN · CHN";

  if (node) {
    const hint = [node.alias, node.stats.node_name, node.stats.hostname, node.stats.node_id]
      .filter(Boolean)
      .join(" ");
    for (const [pattern, matchIso, iata] of CITY_IATA_PATTERNS) {
      if (matchIso === iso && pattern.test(hint)) {
        return `${iso} · ${iata}`;
      }
    }
  }

  const fallbackIata = DEFAULT_IATA_BY_ISO[iso];
  return fallbackIata ? `${iso} · ${fallbackIata}` : iso;
}

const SHORT_OS_DISTROS: ReadonlyArray<readonly [RegExp, string]> = [
  [/rocky(?:\s+linux)?\s+(\d+(?:\.\d+)?)/i, "Rocky"],
  [/alma\s*linux\s+(\d+(?:\.\d+)?)/i, "AlmaLinux"],
  [/centos(?:\s+(?:linux|stream))?\s+(\d+(?:\.\d+)?)/i, "CentOS"],
  [/fedora(?:\s+linux)?\s+(\d+)/i, "Fedora"],
  [/oracle(?:\s+linux(?:\s+server)?)?\s+(\d+(?:\.\d+)?)/i, "Oracle"],
  [/opensuse(?:\s+leap)?\s+(\d+(?:\.\d+)?)/i, "openSUSE"],
  [/amazon(?:\s+linux)?\s+(\d+(?:\.\d+)?)/i, "Amazon"],
  [/nixos\s+(\d+\.\d+)/i, "NixOS"],
  [/freebsd\s+(\d+(?:\.\d+)?)/i, "FreeBSD"],
  [/openbsd\s+(\d+(?:\.\d+)?)/i, "OpenBSD"],
  [/darwin\s+(\d+(?:\.\d+)?)/i, "Darwin"],
];

/**
 * Normalizes verbose host OS strings into concise labels
 * (e.g. "Debian 12", "Ubuntu 24.04", "macOS 15.8", "Windows 2022").
 */
export function formatShortOsName(raw?: string | null): string {
  const input = String(raw || "").trim();
  if (!input) return "--";
  const stripped = input.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();

  const winServer = stripped.match(/windows\s+server\s+(\d{4}(?:\s*r2)?)/i);
  if (winServer) return `Windows ${winServer[1].replace(/\s+/g, " ").toUpperCase()}`;
  const winDesktop = stripped.match(/windows\s+(\d+(?:\.\d+)?)/i);
  if (winDesktop) return `Windows ${winDesktop[1]}`;

  const mac = stripped.match(/(?:mac\s*os(?:\s*x)?|macos)(?:\s+[a-z]+)*\s+(\d+(?:\.\d+)?)/i);
  if (mac) return `macOS ${mac[1]}`;

  const ubuntu = stripped.match(/ubuntu\s+(\d+\.\d+)/i);
  if (ubuntu) return `Ubuntu ${ubuntu[1]}`;

  const debian = stripped.match(/debian(?:\s+gnu\/linux)?\s+(\d+)/i);
  if (debian) return `Debian ${debian[1]}`;

  const alpine = stripped.match(/alpine(?:\s+linux)?\s+v?(\d+\.\d+)/i);
  if (alpine) return `Alpine ${alpine[1]}`;

  const rhel = stripped.match(/red\s*hat\s+enterprise\s+linux(?:\s+server)?\s+(\d+(?:\.\d+)?)/i);
  if (rhel) return `RHEL ${rhel[1]}`;

  for (const [pattern, label] of SHORT_OS_DISTROS) {
    const match = stripped.match(pattern);
    if (match) return `${label} ${match[1]}`;
  }

  if (/arch\s+linux/i.test(stripped)) return "Arch Linux";
  if (/opensuse\s+tumbleweed/i.test(stripped)) return "openSUSE";
  if (/gentoo/i.test(stripped)) return "Gentoo";
  if (/kali/i.test(stripped)) return "Kali";

  return (
    stripped
      .replace(/\bgnu\/linux\b/gi, "")
      .replace(/\b(lts|standard|enterprise|datacenter|edition|release)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim() || input
  );
}

export function buildGroupCatalog(
  tree: GroupNode[] | undefined,
  nodes: NodeView[],
): GroupCatalogEntry[] {
  const map = new Map<string, Set<string>>();
  for (const item of flattenGroupTree(tree || [])) {
    const group = item.group.trim();
    if (!group) continue;
    if (!map.has(group)) map.set(group, new Set());
    for (const tag of item.tags) {
      if (tag.trim()) map.get(group)?.add(tag.trim());
    }
  }
  for (const node of nodes) {
    for (const val of resolveNodeSelectionValues(node)) {
      const parsed = parseSelectionValue(val);
      if (!parsed.group) continue;
      if (!map.has(parsed.group)) map.set(parsed.group, new Set());
      if (parsed.tag) map.get(parsed.group)?.add(parsed.tag);
    }
  }
  return Array.from(map.entries())
    .map(([group, tags]) => ({
      group,
      tags: Array.from(tags).sort((a, b) => a.localeCompare(b, "zh-CN")),
    }))
    .sort((a, b) => a.group.localeCompare(b.group, "zh-CN"));
}

function parseSemverTuple(version?: string | null): [number, number, number] | null {
  const match = String(version || "")
    .trim()
    .replace(/^v/i, "")
    .match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isVersionOlder(current?: string | null, latest?: string | null): boolean {
  const cur = parseSemverTuple(current);
  const target = parseSemverTuple(latest);
  if (!cur || !target) return false;
  for (let i = 0; i < 3; i += 1) {
    if (cur[i] !== target[i]) return cur[i] < target[i];
  }
  return false;
}

export function isNodeUpdateAvailable(
  node: NodeView,
  serverVersion?: string | null,
  checked?: AgentUpdateInfo | null,
): boolean {
  if (!node.agent_update_supported) return false;
  if (checked) return Boolean(checked.available);
  if (
    node.agent_update_state === "pending" ||
    node.agent_update_state === "updating" ||
    node.agent_update_state === "restarting"
  ) {
    return true;
  }
  if (node.agent_update_target_version) {
    return isVersionOlder(node.stats.agent_version, node.agent_update_target_version);
  }
  return isVersionOlder(node.stats.agent_version, serverVersion);
}

export function resolveAgentUpdateBadgeMeta(
  state: string | undefined,
  locale: Locale,
): { label: string; tone: "online" | "warning" | "critical"; active: boolean } | null {
  const isEn = locale === "en-US";
  switch (String(state || "").trim().toLowerCase()) {
    case "pending":
      return { label: isEn ? "QUEUED" : "等待更新", tone: "warning", active: true };
    case "updating":
      return { label: isEn ? "UPDATING" : "更新中", tone: "warning", active: true };
    case "restarting":
      return { label: isEn ? "RESTARTING" : "重启中", tone: "warning", active: true };
    case "succeeded":
      return { label: isEn ? "UPDATED" : "已更新", tone: "online", active: false };
    case "failed":
      return { label: isEn ? "FAILED" : "更新失败", tone: "critical", active: true };
    default:
      return null;
  }
}

export function computeNodeStatusCounts(
  nodes: NodeView[],
  serverVersion: string | null,
  updateInfoMap: Record<string, AgentUpdateInfo>,
): NodeStatusCounts {
  let online = 0;
  let offline = 0;
  let waiting = 0;
  let updatable = 0;
  for (const node of nodes) {
    if (node.status === "online") online += 1;
    else if (node.status === "waiting_registration") waiting += 1;
    else offline += 1;
    if (isNodeUpdateAvailable(node, serverVersion, updateInfoMap[resolveNodeId(node)])) {
      updatable += 1;
    }
  }
  return { all: nodes.length, online, offline, waiting, updatable };
}

export function filterAndSortNodes(
  nodes: NodeView[],
  search: string,
  statusFilter: NodeStatusFilter,
  groupFilter: string,
  serverVersion: string | null,
  updateInfoMap: Record<string, AgentUpdateInfo>,
): NodeView[] {
  const bySearch = search.trim() ? filterNodesBySearch(nodes, search) : nodes;
  const rank = (s: NodeView["status"]) =>
    s === "online" ? 0 : s === "waiting_registration" ? 1 : 2;
  return bySearch
    .filter((node) => {
      if (statusFilter === "online" && node.status !== "online") return false;
      if (statusFilter === "offline" && node.status !== "offline") return false;
      if (statusFilter === "waiting_registration" && node.status !== "waiting_registration") {
        return false;
      }
      if (
        statusFilter === "update_available" &&
        !isNodeUpdateAvailable(node, serverVersion, updateInfoMap[resolveNodeId(node)])
      ) {
        return false;
      }
      if (groupFilter !== "__all__") {
        const sels = resolveNodeSelectionValues(node);
        if (groupFilter === "__ungrouped__") return sels.length === 0;
        return groupFilter.includes(":")
          ? sels.includes(groupFilter)
          : sels.some((s) => s === groupFilter || s.startsWith(`${groupFilter}:`));
      }
      return true;
    })
    .sort((a, b) => {
      const diff = rank(a.status) - rank(b.status);
      return diff !== 0 ? diff : compareNodeDisplayName(resolveNodeName(a), resolveNodeName(b));
    });
}
