import {
  compareNodeDisplayName,
  filterNodesBySearch,
  flattenGroupTree,
  formatShortOS,
  parseSelectionValue,
  resolveNodeId,
  resolveNodeName,
  resolveNodeSelectionValues,
} from "@/lib/format";
import { formatRegionStamp, normalizeRegionInput } from "@/lib/geo";
import type { AgentUpdateInfo, GroupNode, Locale, NodeView } from "@/lib/types";
import type { NodeStatusCounts, NodeStatusFilter } from "./ServersControls";

export { formatRegionStamp, normalizeRegionInput };

export interface GroupCatalogEntry {
  group: string;
  tags: string[];
}

export function formatShortOsName(raw?: string | null): string {
  return formatShortOS(raw, "--");
}

export function buildGroupCatalog(
  tree: GroupNode[] | undefined,
  nodes: NodeView[]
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

export function isVersionCurrentOrNewer(current?: string | null, target?: string | null): boolean {
  const cur = parseSemverTuple(current);
  const tgt = parseSemverTuple(target);
  if (!cur || !tgt) return false;
  for (let i = 0; i < 3; i += 1) {
    if (cur[i] !== tgt[i]) return cur[i] > tgt[i];
  }
  return true;
}

export function isAgentUpdateInProgress(node: Pick<NodeView, "agent_update_state">): boolean {
  const state = String(node.agent_update_state || "")
    .trim()
    .toLowerCase();
  return state === "pending" || state === "updating" || state === "restarting";
}

export function normalizeCheckedUpdateInfo(
  node: Pick<NodeView, "stats">,
  checked?: AgentUpdateInfo | null
): AgentUpdateInfo | null {
  if (!checked) return null;
  const curVer = node.stats?.agent_version?.trim() || "";
  if (
    checked.available &&
    curVer &&
    checked.latest_version &&
    isVersionCurrentOrNewer(curVer, checked.latest_version)
  ) {
    return {
      ...checked,
      current_version: curVer,
      available: false,
    };
  }
  return checked;
}

export function isStaleAgentUpdateFailure(
  node: Pick<NodeView, "agent_update_state" | "agent_update_target_version" | "stats">,
  checked?: AgentUpdateInfo | null
): boolean {
  if (
    String(node.agent_update_state || "")
      .trim()
      .toLowerCase() !== "failed"
  ) {
    return false;
  }
  const curVer = node.stats?.agent_version?.trim() || "";
  if (!curVer) return false;
  const target = node.agent_update_target_version?.trim() || "";
  if (target && isVersionCurrentOrNewer(curVer, target)) {
    return true;
  }
  const normChecked = normalizeCheckedUpdateInfo(node, checked);
  if (
    normChecked &&
    normChecked.supported !== false &&
    normChecked.latest_version &&
    !normChecked.available
  ) {
    return isVersionCurrentOrNewer(curVer, normChecked.latest_version);
  }
  return false;
}

export function isNodeUpdateAvailable(
  node: NodeView,
  serverVersion?: string | null,
  checked?: AgentUpdateInfo | null
): boolean {
  if (!node.agent_update_supported) return false;
  if (isAgentUpdateInProgress(node)) return false;
  if (!node.stats?.agent_version?.trim()) return false;
  const normChecked = normalizeCheckedUpdateInfo(node, checked);
  if (normChecked) return Boolean(normChecked.available && normChecked.supported !== false);
  if (
    node.agent_update_target_version &&
    isVersionOlder(node.stats.agent_version, node.agent_update_target_version)
  ) {
    return true;
  }
  return isVersionOlder(node.stats.agent_version, serverVersion);
}

export function resolveAgentUpdateBadgeMeta(
  state: string | undefined,
  locale: Locale,
  node?: Pick<NodeView, "agent_update_state" | "agent_update_target_version" | "stats">,
  checked?: AgentUpdateInfo | null
): { label: string; tone: "online" | "warning" | "critical"; active: boolean } | null {
  if (node && isStaleAgentUpdateFailure(node, checked)) {
    return null;
  }
  const isEn = locale === "en-US";
  switch (
    String(state || "")
      .trim()
      .toLowerCase()
  ) {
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
  updateInfoMap: Record<string, AgentUpdateInfo>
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
  updateInfoMap: Record<string, AgentUpdateInfo>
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
