import type { GroupNode, GroupSelection, Locale, NodeView } from "./types.ts";

const regionDisplayCache = new Map<string, Intl.DisplayNames | null>();

export function formatRegionFlag(regionCode?: string | null): string {
  const code = String(regionCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...Array.from(code).map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

export function formatRegionName(regionCode?: string | null, locale: Locale = "zh-CN"): string {
  const code = String(regionCode || "").trim().toUpperCase();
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

export function formatRegionLabel(regionCode?: string | null, locale: Locale = "zh-CN"): string {
  const code = String(regionCode || "").trim().toUpperCase();
  if (!code) return "";
  const flag = formatRegionFlag(code);
  const name = formatRegionName(code, locale);
  return flag ? `${flag} ${name}` : name;
}

export function resolveNodeId(node: NodeView): string {
  return node.stats.node_id || node.stats.node_name || "";
}

export function resolveNodeName(node: NodeView): string {
  return node.alias || node.stats.node_name || node.stats.node_id;
}

export function resolveNodeIdentitySummary(node: NodeView): string {
  return [
    resolveNodeId(node),
    String(node.stats.public_ipv4 || "").trim(),
    String(node.stats.public_ipv6 || "").trim(),
  ]
    .filter(Boolean)
    .join(" / ");
}

export function nodeDiskPercent(stats: NodeView["stats"]): number | null {
  let total = 0;
  let used = 0;
  for (const partition of stats?.disk || []) {
    const partTotal = Number(partition?.total || 0);
    const partUsed = Number(partition?.used || 0);
    if (Number.isFinite(partTotal) && partTotal > 0) total += partTotal;
    if (Number.isFinite(partUsed) && partUsed > 0) used += partUsed;
  }
  if (!Number.isFinite(total) || !Number.isFinite(used) || total <= 0) return null;
  return Math.min(100, Math.max(0, (used / total) * 100));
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
  return Array.from(new Set((values || []).map((item) => String(item || "").trim()).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
}

export function resolveNodeSelectionValues(
  node: Pick<NodeView, "group" | "groups" | "tags">,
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
  node: Pick<NodeView, "group" | "groups" | "tags">,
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

export function filterNodesBySearch(nodes: NodeView[], query: string): NodeView[] {
  const tokens = String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return nodes;
  return nodes.filter((node) => {
    const haystack = [
      resolveNodeName(node),
      resolveNodeId(node),
      node.stats.hostname,
      node.stats.os,
      node.stats.arch,
      node.stats.cpu?.model,
      node.stats.public_ipv4,
      node.region,
      formatRegionName(node.region, "zh-CN"),
      formatRegionName(node.region, "en-US"),
      ...(node.groups || []),
      ...(node.stats.gpu || []).map((g) => g.name),
      ...(node.stats.network_tests || []).map((t) => t.name),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}
