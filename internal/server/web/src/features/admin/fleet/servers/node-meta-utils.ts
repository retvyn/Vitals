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

const AGENT_UPDATE_MESSAGE_EN: Record<string, string> = {
  当前Agent未上报远程更新能力: "This agent has not reported remote update capability.",
  "当前 Agent 未上报远程更新能力": "This agent has not reported remote update capability.",
  "Agent 已禁用远程更新": "Remote updates are disabled on this agent.",
  "当前 Agent 已禁用远程更新": "Remote updates are disabled on this agent.",
  当前平台暂不支持远程更新: "Remote updates are not supported on this platform.",
  "当前节点还没有上报 Agent 版本": "This agent has not reported its version yet.",
  当前节点还没有上报操作系统和架构信息: "This agent has not reported its OS and architecture yet.",
  当前节点还没有上报操作系统信息: "This agent has not reported its operating system yet.",
  "当前节点还没有上报 CPU 架构信息": "This agent has not reported its CPU architecture yet.",
  "未找到当前节点平台对应的 Agent 安装包":
    "No matching agent release asset found for this node's platform.",
  "已下发更新任务，等待 Agent 执行": "Update queued; waiting for the agent to start.",
  "正在下载并替换 Agent 二进制": "Downloading and replacing the agent binary…",
  "更新包已写入，Agent 正在重启": "Binary written; agent is restarting…",
  "Agent 已运行目标版本": "Agent is already running the target version.",
  节点已是最新版本: "Agent is already running the latest version.",
  "更新任务超过 1 小时未完成，已自动收口":
    "Update task timed out after 1 hour and was closed automatically.",
};

export function localizeAgentUpdateMessage(
  message: string | undefined,
  isEn: boolean,
  fallbackWhenUnsupported = true
): string {
  const trimmed = (message || "").trim();
  if (!trimmed) {
    if (!fallbackWhenUnsupported) return "";
    return isEn
      ? "Remote updates are disabled or unsupported on this agent."
      : "当前 Agent 已禁用远程更新或平台暂不支持。";
  }
  if (!isEn) return trimmed;
  if (AGENT_UPDATE_MESSAGE_EN[trimmed]) return AGENT_UPDATE_MESSAGE_EN[trimmed];
  if (trimmed.startsWith("当前 Docker Agent 未启用远程更新")) {
    return "Remote updates are not enabled for this Docker agent (update to an in-container update image and keep /app writable).";
  }
  const unsupportedPlatformMatch = trimmed.match(
    /^当前节点平台 \(([^)]+)\) 暂未提供官方 Agent 发行包/
  );
  if (unsupportedPlatformMatch) {
    return `No official agent release binary is available for ${unsupportedPlatformMatch[1]}.`;
  }
  const missingAssetMatch = trimmed.match(/^未找到当前节点平台 \(([^)]+)\) 对应的 Agent 安装包/);
  if (missingAssetMatch) {
    return `No matching agent release asset found for ${missingAssetMatch[1]}.`;
  }
  if (fallbackWhenUnsupported && /[\u4e00-\u9fff]/.test(trimmed)) {
    return "Remote updates are currently unavailable for this agent.";
  }
  return trimmed;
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
      return { label: isEn ? "Queued" : "等待更新", tone: "warning", active: true };
    case "updating":
      return { label: isEn ? "Updating" : "更新中", tone: "warning", active: true };
    case "restarting":
      return { label: isEn ? "Restarting" : "重启中", tone: "warning", active: true };
    case "succeeded":
      return { label: isEn ? "Updated" : "已更新", tone: "online", active: false };
    case "failed":
      return { label: isEn ? "Failed" : "更新失败", tone: "critical", active: true };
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
