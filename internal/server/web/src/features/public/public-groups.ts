import {
  compareNodeDisplayName,
  formatRegionName,
  parseSelectionValue,
  resolveNodeId,
  resolveNodeName,
  resolveNodeSelections,
} from "@/lib/format";
import type { GroupNode, Locale, NodeView, Snapshot } from "@/lib/types";
import { DEFAULT_GROUP, REGION_GROUP, UNCONFIGURED_CHILD } from "./public-url-state";

export interface GroupChildItem {
  id: string;
  label: string;
  code?: string;
  count: number;
}

export interface GroupTabItem {
  id: string;
  label: string;
  count: number;
  kind: "all" | "region" | "group";
  children: GroupChildItem[];
}

export function getVisiblePublicNodes(nodes: NodeView[]): NodeView[] {
  return nodes.filter((node) => node.hidden_from_display !== true);
}

export function splitGroupSelection(selectedGroup: string): {
  parentGroup: string;
  childValue: string;
} {
  const raw = (selectedGroup || "").trim();
  if (!raw || raw === DEFAULT_GROUP) {
    return { parentGroup: DEFAULT_GROUP, childValue: "" };
  }
  if (raw === REGION_GROUP) {
    return { parentGroup: REGION_GROUP, childValue: "" };
  }
  if (raw.startsWith(`${REGION_GROUP}:`)) {
    return {
      parentGroup: REGION_GROUP,
      childValue: raw.slice(REGION_GROUP.length + 1).trim(),
    };
  }
  const parsed = parseSelectionValue(raw);
  return { parentGroup: parsed.group || DEFAULT_GROUP, childValue: parsed.tag };
}

export function filterNodesByGroupSelection(
  nodes: NodeView[],
  selectedGroup: string,
): NodeView[] {
  const { parentGroup, childValue } = splitGroupSelection(selectedGroup);
  if (parentGroup === DEFAULT_GROUP) {
    return nodes.filter((node) => node.hidden_from_all !== true);
  }
  if (parentGroup === REGION_GROUP) {
    const crNodes = nodes.filter((node) => node.hidden_from_cr !== true);
    if (!childValue) return crNodes;
    if (childValue === UNCONFIGURED_CHILD) {
      return crNodes.filter((node) => !String(node.region || "").trim());
    }
    const targetCode = childValue.toUpperCase();
    return crNodes.filter(
      (node) => String(node.region || "").trim().toUpperCase() === targetCode,
    );
  }
  return nodes.filter((node) => {
    const selections = resolveNodeSelections(node);
    if (!childValue) {
      return selections.some((sel) => sel.group === parentGroup);
    }
    if (childValue === UNCONFIGURED_CHILD) {
      const inGroup = selections.filter((sel) => sel.group === parentGroup);
      return inGroup.length > 0 && inGroup.every((sel) => !sel.tag);
    }
    return selections.some((sel) => sel.group === parentGroup && sel.tag === childValue);
  });
}

export function buildGroupTabs(
  visibleNodes: NodeView[],
  snapshot: Snapshot | null,
  locale: Locale,
): GroupTabItem[] {
  const regionEnabled = snapshot?.settings?.region_group_enabled !== false;
  const tabs: GroupTabItem[] = [];

  const allNodes = visibleNodes.filter((n) => n.hidden_from_all !== true);
  tabs.push({
    id: DEFAULT_GROUP,
    label: locale === "en-US" ? "All" : "全部",
    count: allNodes.length,
    kind: "all",
    children: [],
  });

  if (regionEnabled) {
    const crNodes = visibleNodes.filter((n) => n.hidden_from_cr !== true);
    const regionCounts = new Map<string, number>();
    let unconfiguredCount = 0;
    for (const node of crNodes) {
      const code = String(node.region || "").trim().toUpperCase();
      if (!code) unconfiguredCount += 1;
      else regionCounts.set(code, (regionCounts.get(code) || 0) + 1);
    }
    // Hide the Regions tab automatically when <= 1 distinct region exists
    if (regionCounts.size > 1) {
      const regionChildren: GroupChildItem[] = Array.from(regionCounts.entries())
        .map(([code, count]) => ({
          id: `${REGION_GROUP}:${code}`,
          label: formatRegionName(code, locale),
          code,
          count,
        }))
        .sort((a, b) => a.label.localeCompare(b.label, locale));
      if (unconfiguredCount > 0) {
        regionChildren.push({
          id: `${REGION_GROUP}:${UNCONFIGURED_CHILD}`,
          label: locale === "en-US" ? "Unassigned" : "未设置地区",
          code: "—",
          count: unconfiguredCount,
        });
      }
      tabs.push({
        id: REGION_GROUP,
        label: locale === "en-US" ? "Regions" : "国家与地区",
        count: crNodes.length,
        kind: "region",
        children: regionChildren,
      });
    }
  }

  const orderedGroups: string[] = [];
  const treeTagsMap = new Map<string, string[]>();
  const registerGroup = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === DEFAULT_GROUP || trimmed === REGION_GROUP) return;
    if (!orderedGroups.includes(trimmed)) orderedGroups.push(trimmed);
  };

  for (const entry of (snapshot?.group_tree || []) as GroupNode[]) {
    if (!entry?.name) continue;
    registerGroup(entry.name);
    const childNames = (entry.children || [])
      .map((child) => String(child?.name || "").trim())
      .filter(Boolean);
    if (!treeTagsMap.has(entry.name.trim())) {
      treeTagsMap.set(entry.name.trim(), childNames);
    }
  }
  for (const name of snapshot?.groups || []) registerGroup(String(name || ""));
  for (const node of visibleNodes) {
    for (const sel of resolveNodeSelections(node)) registerGroup(sel.group);
  }

  for (const groupName of orderedGroups) {
    const groupNodes = filterNodesByGroupSelection(visibleNodes, groupName);
    const tagCounts = new Map<string, number>();
    let untaggedCount = 0;
    for (const node of groupNodes) {
      const matches = resolveNodeSelections(node).filter((s) => s.group === groupName);
      const nodeTags = new Set(matches.map((m) => m.tag).filter(Boolean));
      if (nodeTags.size === 0) {
        untaggedCount += 1;
      } else {
        for (const tag of nodeTags) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
      }
    }
    const treeOrder = treeTagsMap.get(groupName) || [];
    const orderedTagNames: string[] = [];
    for (const tag of treeOrder) {
      if (tagCounts.has(tag) && !orderedTagNames.includes(tag)) orderedTagNames.push(tag);
    }
    const extraTags = Array.from(tagCounts.keys())
      .filter((tag) => !orderedTagNames.includes(tag))
      .sort((a, b) => a.localeCompare(b, locale));
    orderedTagNames.push(...extraTags);

    const children: GroupChildItem[] = orderedTagNames.map((tag) => ({
      id: `${groupName}:${tag}`,
      label: tag,
      count: tagCounts.get(tag) || 0,
    }));
    if (untaggedCount > 0 && children.length > 0) {
      children.push({
        id: `${groupName}:${UNCONFIGURED_CHILD}`,
        label: locale === "en-US" ? "Untagged" : "未分类",
        count: untaggedCount,
      });
    }

    tabs.push({
      id: groupName,
      label: groupName,
      count: groupNodes.length,
      kind: "group",
      children,
    });
  }

  return tabs;
}

export function filterPublicNodesBySearch(nodes: NodeView[], query: string): NodeView[] {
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
      node.alias,
      node.stats.node_name,
      node.stats.hostname,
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
      ...(node.stats.disk || []).flatMap((d) => [d.device, d.mountpoint, d.fstype]),
      ...(node.stats.disk_details || []).flatMap((d) => [d.name, d.model, d.type]),
      ...(node.stats.gpu || []).flatMap((g) => [g.name, g.vendor]),
      ...(node.stats.network_tests || []).flatMap((p) => [p.name, p.host]),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

export function sortPublicNodesWithStatus(
  nodes: NodeView[],
  resolveStatus: (node: NodeView) => "online" | "offline",
): NodeView[] {
  return [...nodes].sort((a, b) => {
    const aOnline = resolveStatus(a) === "online" ? 0 : 1;
    const bOnline = resolveStatus(b) === "online" ? 0 : 1;
    if (aOnline !== bOnline) return aOnline - bOnline;
    return compareNodeDisplayName(resolveNodeName(a), resolveNodeName(b));
  });
}
