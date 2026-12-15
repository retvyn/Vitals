import { parseSelectionValue, resolveNodeSelections } from "@/lib/format";
import type { GroupMove, GroupNode, Locale, NodeView } from "@/lib/types";

export interface EditableTagNode {
  id: string;
  name: string;
}

export interface EditableGroupNode {
  id: string;
  name: string;
  children: EditableTagNode[];
}

export interface PendingDeletionMove {
  from: string;
  targetId: string;
}

export interface TreeValidationResult {
  groupErrors: Record<string, string>;
  tagErrors: Record<string, string>;
  errorCount: number;
  firstError: string;
}

export interface GroupUsageStats {
  groupCount: Map<string, number>;
  tagCount: Map<string, number>;
  assignedNodes: number;
  ungroupedNodes: number;
}

export type GroupTreeRow =
  | {
      kind: "group";
      id: string;
      groupIndex: number;
      group: EditableGroupNode;
      tagCount: number;
      nodeCount: number;
    }
  | {
      kind: "tag";
      id: string;
      groupIndex: number;
      tagIndex: number;
      tag: EditableTagNode;
      groupName: string;
      nodeCount: number;
    };

export const RESERVED_GROUP_NAMES = new Set(["全部", "ALL", "C&R"]);

let nodeSeq = 0;

export function createEditableId(prefix: "group" | "tag"): string {
  nodeSeq += 1;
  return `${prefix}-${nodeSeq}`;
}

export function createEditableGroup(name = ""): EditableGroupNode {
  return { id: createEditableId("group"), name, children: [] };
}

export function createEditableTag(name = ""): EditableTagNode {
  return { id: createEditableId("tag"), name };
}

export function toEditableTree(tree: GroupNode[]): EditableGroupNode[] {
  if (!Array.isArray(tree)) return [];
  return tree.map((group) => ({
    id: createEditableId("group"),
    name: String(group?.name ?? ""),
    children: Array.isArray(group?.children)
      ? group.children.map((tag) => ({
          id: createEditableId("tag"),
          name: String(tag?.name ?? ""),
        }))
      : [],
  }));
}

export function normalizeGroupTree(tree: EditableGroupNode[]): GroupNode[] {
  const seenGroups = new Set<string>();
  const out: GroupNode[] = [];
  for (const group of tree) {
    const name = String(group.name || "").trim();
    if (!name || RESERVED_GROUP_NAMES.has(name) || seenGroups.has(name)) continue;
    seenGroups.add(name);
    const seenTags = new Set<string>();
    const children: GroupNode[] = [];
    for (const tag of group.children || []) {
      const tagName = String(tag.name || "").trim();
      if (!tagName || RESERVED_GROUP_NAMES.has(tagName) || seenTags.has(tagName)) continue;
      seenTags.add(tagName);
      children.push({ name: tagName });
    }
    out.push({ name, children });
  }
  return out;
}

export function serializeEditableTree(tree: EditableGroupNode[]): string {
  return JSON.stringify(
    tree.map((group) => ({
      name: String(group.name || ""),
      children: (group.children || []).map((tag) => ({ name: String(tag.name || "") })),
    })),
  );
}

export function buildBaselineSelectionMap(tree: EditableGroupNode[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const group of tree) {
    const groupName = group.name.trim();
    if (groupName) map.set(group.id, groupName);
    for (const tag of group.children || []) {
      const tagName = tag.name.trim();
      if (groupName && tagName) {
        map.set(tag.id, `${groupName}:${tagName}`);
      }
    }
  }
  return map;
}

export function findCurrentSelectionById(tree: EditableGroupNode[], id: string): string {
  for (const group of tree) {
    const groupName = group.name.trim();
    if (group.id === id) return groupName;
    for (const tag of group.children || []) {
      if (tag.id === id) {
        const tagName = tag.name.trim();
        return groupName && tagName ? `${groupName}:${tagName}` : "";
      }
    }
  }
  return "";
}

export function collectGroupMoves(
  tree: EditableGroupNode[],
  baseline: Map<string, string>,
  deletionMoves: PendingDeletionMove[],
): GroupMove[] {
  const moves: GroupMove[] = [];
  const seen = new Set<string>();
  const push = (from: string, to: string) => {
    if (!from || !to || from === to) return;
    const key = `${from}\n${to}`;
    if (!seen.has(key)) {
      seen.add(key);
      moves.push({ from, to });
    }
  };

  for (const group of tree) {
    const groupName = group.name.trim();
    const groupFrom = baseline.get(group.id);
    if (groupName && groupFrom && groupFrom !== groupName) {
      push(groupFrom, groupName);
    }
    for (const tag of group.children || []) {
      const tagName = tag.name.trim();
      if (!groupName || !tagName) continue;
      const to = `${groupName}:${tagName}`;
      const from = baseline.get(tag.id);
      if (from && from !== to) {
        push(from, to);
      }
    }
  }

  for (const del of deletionMoves) {
    const resolvedTo = findCurrentSelectionById(tree, del.targetId);
    if (resolvedTo) {
      push(del.from, resolvedTo);
    }
  }

  return moves;
}

function validateName(
  raw: string,
  kind: "group" | "tag",
  seen: Set<string>,
  isEn: boolean,
): string | null {
  const name = raw.trim();
  const label = kind === "group" ? (isEn ? "Group" : "分组") : isEn ? "Tag" : "标签";
  if (!name) return isEn ? `${label} name cannot be empty.` : `${label}名称不能为空。`;
  if (RESERVED_GROUP_NAMES.has(name)) {
    return isEn ? `“${name}” is reserved.` : `「${name}」为保留名称，请换一个。`;
  }
  if (name.includes(":") || name.includes("/")) {
    return isEn ? `${label} name cannot contain ":" or "/".` : `${label}名称不能包含 ":" 或 "/"。`;
  }
  if (seen.has(name)) {
    return isEn ? `Duplicate ${label.toLowerCase()} “${name}”.` : `${label}「${name}」名称重复。`;
  }
  seen.add(name);
  return null;
}

export function validateDraftTree(
  tree: EditableGroupNode[],
  locale: Locale,
): TreeValidationResult {
  const isEn = locale === "en-US";
  const groupErrors: Record<string, string> = {};
  const tagErrors: Record<string, string> = {};
  const seenGroups = new Set<string>();
  let firstError = "";

  for (const group of tree) {
    const gErr = validateName(group.name, "group", seenGroups, isEn);
    if (gErr) {
      groupErrors[group.id] = gErr;
      if (!firstError) firstError = gErr;
    }
    const seenTags = new Set<string>();
    for (const tag of group.children || []) {
      const tErr = validateName(tag.name, "tag", seenTags, isEn);
      if (tErr) {
        tagErrors[tag.id] = tErr;
        if (!firstError) firstError = tErr;
      }
    }
  }

  return {
    groupErrors,
    tagErrors,
    errorCount: Object.keys(groupErrors).length + Object.keys(tagErrors).length,
    firstError,
  };
}

export function computeGroupUsageStats(nodes: NodeView[]): GroupUsageStats {
  const groupCount = new Map<string, number>();
  const tagCount = new Map<string, number>();
  let assignedNodes = 0;

  for (const node of nodes) {
    const selections = resolveNodeSelections(node);
    if (selections.length > 0) assignedNodes += 1;
    const seenGroups = new Set<string>();
    const seenTags = new Set<string>();
    for (const sel of selections) {
      if (!seenGroups.has(sel.group)) {
        groupCount.set(sel.group, (groupCount.get(sel.group) || 0) + 1);
        seenGroups.add(sel.group);
      }
      if (sel.tag) {
        const key = `${sel.group}::${sel.tag}`;
        if (!seenTags.has(key)) {
          tagCount.set(key, (tagCount.get(key) || 0) + 1);
          seenTags.add(key);
        }
      }
    }
  }

  return {
    groupCount,
    tagCount,
    assignedNodes,
    ungroupedNodes: Math.max(0, nodes.length - assignedNodes),
  };
}

export function resolveItemNodeCount(
  itemId: string,
  kind: "group" | "tag",
  baseline: Map<string, string>,
  usage: GroupUsageStats,
): number {
  const baseSel = baseline.get(itemId);
  if (!baseSel) return 0;
  if (kind === "group") return usage.groupCount.get(baseSel) || 0;
  const parsed = parseSelectionValue(baseSel);
  return parsed.group && parsed.tag ? usage.tagCount.get(`${parsed.group}::${parsed.tag}`) || 0 : 0;
}

type LocatedRow =
  | { kind: "group"; groupIndex: number }
  | { kind: "tag"; groupIndex: number; tagIndex: number };

export function locateTreeRow(tree: EditableGroupNode[], rowId: string): LocatedRow | null {
  for (let g = 0; g < tree.length; g += 1) {
    if (tree[g].id === rowId) return { kind: "group", groupIndex: g };
    const children = tree[g].children || [];
    for (let t = 0; t < children.length; t += 1) {
      if (children[t].id === rowId) return { kind: "tag", groupIndex: g, tagIndex: t };
    }
  }
  return null;
}

export function moveGroupInTree(
  tree: EditableGroupNode[],
  groupId: string,
  overId: string,
  edge: "top" | "bottom",
): EditableGroupNode[] {
  const from = tree.findIndex((g) => g.id === groupId);
  const over = locateTreeRow(tree, overId);
  if (from < 0 || !over || over.groupIndex === from) return tree;
  let insertAt = edge === "top" ? over.groupIndex : over.groupIndex + 1;
  if (from < insertAt) insertAt -= 1;
  if (insertAt === from) return tree;
  const next = [...tree];
  const [moved] = next.splice(from, 1);
  next.splice(insertAt, 0, moved);
  return next;
}

export function moveTagInTree(
  tree: EditableGroupNode[],
  tagId: string,
  overId: string,
  edge: "top" | "bottom",
): EditableGroupNode[] {
  const source = locateTreeRow(tree, tagId);
  const over = locateTreeRow(tree, overId);
  if (!source || !over || source.kind !== "tag") return tree;
  const movedTag = tree[source.groupIndex]?.children?.[source.tagIndex];
  if (!movedTag) return tree;

  let insertAt =
    over.kind === "tag"
      ? edge === "top"
        ? over.tagIndex
        : over.tagIndex + 1
      : (tree[over.groupIndex]?.children || []).length;

  if (source.groupIndex === over.groupIndex && source.tagIndex < insertAt) {
    insertAt -= 1;
  }

  return tree.map((group, idx) => {
    let children = group.children;
    if (idx === source.groupIndex) {
      children = children.filter((_, i) => i !== source.tagIndex);
    }
    if (idx === over.groupIndex) {
      const nextChildren = [...children];
      nextChildren.splice(Math.max(0, Math.min(insertAt, nextChildren.length)), 0, movedTag);
      return { ...group, children: nextChildren };
    }
    return idx === source.groupIndex ? { ...group, children } : group;
  });
}

export function reorderAt<T>(items: T[], index: number, offset: -1 | 1): T[] {
  const target = index + offset;
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}
