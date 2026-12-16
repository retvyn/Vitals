import type { GroupNode, GroupSelection, Locale, NodeView } from "./types.ts";

const regionDisplayCache = new Map<string, Intl.DisplayNames | null>();
const STALE_GRACE_SEC = 45;

export function resolvePublicNodeStatus(node: NodeView, nowSec: number): "online" | "offline" {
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

export function formatRegionName(regionCode?: string | null, locale: Locale = "zh-CN"): string {
  const code = String(regionCode || "")
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return code;
  if (typeof Intl === "undefined" || typeof Intl.DisplayNames !== "function") return code;
  if (!regionDisplayCache.has(locale)) {
    try {
      regionDisplayCache.set(locale, new Intl.DisplayNames([locale], { type: "region" }));
    } catch {
      regionDisplayCache.set(locale, null);
    }
  }
  const dn = regionDisplayCache.get(locale);
  try {
    return dn?.of(code) || code;
  } catch {
    return code;
  }
}

export function resolveNodeId(node: NodeView): string {
  return node.stats.node_id || node.stats.node_name || "";
}

export function resolveNodeName(node: NodeView): string {
  return node.alias || node.stats.node_name || node.stats.node_id;
}

export function resolveNodeIdentitySummary(node: NodeView): string {
  const id = resolveNodeId(node);
  const hostname = String(node.stats.hostname || "").trim();
  return [
    id,
    hostname && hostname !== id ? hostname : "",
    String(node.stats.public_ipv4 || "").trim(),
    String(node.stats.public_ipv6 || "").trim(),
  ]
    .filter(Boolean)
    .join(" / ");
}

export function nodeDiskTotals(stats: NodeView["stats"]): { used: number; total: number } {
  let total = 0;
  let used = 0;
  for (const partition of stats?.disk || []) {
    const partTotal = Number(partition?.total || 0);
    const partUsed = Number(partition?.used || 0);
    if (Number.isFinite(partTotal) && partTotal > 0) total += partTotal;
    if (Number.isFinite(partUsed) && partUsed > 0) used += partUsed;
  }
  return { used, total };
}

export function nodeDiskPercent(stats: NodeView["stats"]): number | null {
  const { used, total } = nodeDiskTotals(stats);
  if (!Number.isFinite(total) || !Number.isFinite(used) || total <= 0) return null;
  return Math.min(100, Math.max(0, (used / total) * 100));
}

export function flattenGroupTree(tree: GroupNode[]): Array<{ group: string; tags: string[] }> {
  return (tree || [])
    .map((group) => ({
      group: group.name,
      tags: (group.children || []).map((tag) => tag.name),
    }))
    .filter((item) => item.group);
}

export function parseSelectionValue(value: string): GroupSelection {
  const raw = String(value || "").trim();
  if (!raw) return { group: "", tag: "" };
  const sep = raw.includes(":") ? ":" : raw.includes("/") ? "/" : "";
  if (!sep) return { group: raw, tag: "" };
  const [group, ...rest] = raw.split(sep);
  return { group: group.trim(), tag: rest.join(sep).trim() };
}

export function normalizeSelectionValues(values: string[]): string[] {
  return Array.from(
    new Set((values || []).map((item) => String(item || "").trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, "zh-CN"));
}

export function resolveNodeSelectionValues(
  node: Pick<NodeView, "group" | "groups" | "tags">
): string[] {
  if (Array.isArray(node.groups) && node.groups.length > 0) {
    return normalizeSelectionValues(node.groups);
  }
  const group = String(node.group || "").trim();
  if (!group) return [];
  const tags = (node.tags || []).map((t) => t.trim()).filter(Boolean);
  return normalizeSelectionValues(tags.length > 0 ? tags.map((tag) => `${group}:${tag}`) : [group]);
}

export function resolveNodeSelections(
  node: Pick<NodeView, "group" | "groups" | "tags">
): GroupSelection[] {
  const seen = new Set<string>();
  const out: GroupSelection[] = [];
  for (const val of resolveNodeSelectionValues(node)) {
    const parsed = parseSelectionValue(val);
    if (!parsed.group) continue;
    const key = `${parsed.group}::${parsed.tag}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed);
  }
  return out;
}

export function upsertSelectionValue(currentValues: string[], nextValue: string): string[] {
  const parsed = parseSelectionValue(nextValue);
  if (!parsed.group) return normalizeSelectionValues(currentValues);
  const filtered = currentValues.filter((v) => parseSelectionValue(v).group !== parsed.group);
  const formatted = parsed.tag ? `${parsed.group}:${parsed.tag}` : parsed.group;
  return normalizeSelectionValues([...filtered, formatted]);
}

const nodeDisplayNameCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export function compareNodeDisplayName(left: string, right: string): number {
  const primary = nodeDisplayNameCollator.compare(String(left || ""), String(right || ""));
  if (primary !== 0) return primary;
  const leftText = String(left || "");
  const rightText = String(right || "");
  if (leftText === rightText) return 0;
  return leftText < rightText ? -1 : 1;
}

export function filterNodesBySearch(
  nodes: NodeView[],
  query: string,
  options: { includePublicIPs?: boolean } = {}
): NodeView[] {
  const tokens = String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return nodes;
  const includePublicIPs = options.includePublicIPs !== false;
  return nodes.filter((node) => {
    const haystack = [
      resolveNodeName(node),
      resolveNodeId(node),
      node.alias,
      node.stats.node_name,
      node.group,
      ...(node.groups || []),
      ...(node.tags || []),
      node.region,
      formatRegionName(node.region, "zh-CN"),
      formatRegionName(node.region, "en-US"),
      node.stats.os,
      node.stats.arch,
      node.virtualization,
      node.stats.virtualization,
      node.stats.cpu?.model,
      node.disk_type,
      node.stats.disk_type,
      ...(includePublicIPs
        ? [
            node.stats.hostname,
            node.stats.public_ipv4,
            node.stats.public_ipv6,
            ...(node.stats.disk || []).flatMap((d) => [d.device, d.mountpoint, d.fstype]),
          ]
        : []),
      ...(node.stats.disk_details || []).flatMap((d) => [
        includePublicIPs || (d.name && !/[/\\:]/.test(d.name)) ? d.name : "",
        includePublicIPs || !isSensitivePublicDiskModel(d.model, d.name, d.type) ? d.model : "",
        d.type,
      ]),
      ...(node.stats.gpu || []).flatMap((g) => [g.name, g.vendor]),
      ...(node.stats.network_tests || []).map((t) => t.name),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

const MAX_HIDDEN_DISKS = 128;

export function isSensitivePublicDiskModel(
  model?: string | null,
  origName?: string | null,
  origType?: string | null
): boolean {
  const m = String(model || "").trim();
  if (!m) return false;
  const name = String(origName || "");
  const typeLower = String(origType || "")
    .trim()
    .toLowerCase();
  const isRemote =
    /[/\\:]/.test(name) || typeLower === "network" || typeLower === "cloud" || typeLower === "fuse";
  if (isRemote && /[/\\:]/.test(m)) return true;
  return (
    m.includes("://") ||
    m.includes("\\\\") ||
    m.includes("//") ||
    m.includes(":/") ||
    m.startsWith("/")
  );
}

function cleanPosixPath(input: string): string {
  if (!input) return ".";
  const rooted = input.startsWith("/");
  const segments = input.split("/");
  const out: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") {
        out.pop();
      } else if (!rooted) {
        out.push("..");
      }
    } else {
      out.push(seg);
    }
  }
  const joined = out.join("/");
  if (rooted) return `/${joined}`;
  return joined || ".";
}

function canonicalDiskKey(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  // Windows drive letter or drive-qualified path (e.g. "Z:", "z:\", "C:\mount\", "c:/mount/").
  if (s.length >= 2 && s[1] === ":" && /^[a-zA-Z]$/.test(s[0])) {
    const normalized = s.replaceAll("\\", "/");
    const drive = normalized.slice(0, 2).toLowerCase();
    const rest = normalized.slice(2);
    if (!rest) return drive;
    const cleaned = cleanPosixPath(`/${rest}`);
    if (cleaned === "/") return drive;
    return drive + cleaned.toLowerCase();
  }
  // Unix absolute path (e.g. "/mnt/nas/", "/mnt/./nas", "/").
  if (s.startsWith("/")) {
    return cleanPosixPath(s);
  }
  // Windows UNC path (e.g. "\\nas\share\").
  if (s.startsWith("\\\\")) {
    const norm = s.replaceAll("\\", "/").replace(/^\/+/, "");
    if (!norm) return "/";
    return `//${cleanPosixPath(norm).toLowerCase()}`;
  }
  return s;
}

export function normalizeHiddenDisks(values?: ReadonlyArray<string> | null): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values || []) {
    const trimmed = String(raw || "").trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return out.length > MAX_HIDDEN_DISKS ? out.slice(0, MAX_HIDDEN_DISKS) : out;
}

export function isDiskHiddenByList(
  diskName: string | undefined | null,
  hiddenDisks: ReadonlyArray<string> | undefined | null
): boolean {
  if (!hiddenDisks || hiddenDisks.length === 0) return false;
  if (hiddenDisks.includes("*")) return true;
  const targetKey = canonicalDiskKey(String(diskName || ""));
  if (!targetKey) return false;
  return hiddenDisks.some((item) => canonicalDiskKey(item) === targetKey);
}

export function toggleHiddenDisk(
  currentHidden: ReadonlyArray<string>,
  diskName: string,
  nextHidden: boolean,
  allDiskNames: ReadonlyArray<string>
): string[] {
  const trimmedTarget = String(diskName || "").trim();
  const targetKey = canonicalDiskKey(trimmedTarget);
  if (!targetKey) return normalizeHiddenDisks(currentHidden);

  const hasWildcard = currentHidden.includes("*");
  if (nextHidden) {
    if (hasWildcard) return normalizeHiddenDisks(currentHidden);
    return normalizeHiddenDisks([...currentHidden, trimmedTarget]);
  }

  const base = hasWildcard
    ? [
        ...allDiskNames.map((n) => String(n || "").trim()).filter(Boolean),
        ...currentHidden.filter((item) => item !== "*"),
      ]
    : currentHidden;
  return normalizeHiddenDisks(base.filter((item) => canonicalDiskKey(item) !== targetKey));
}
