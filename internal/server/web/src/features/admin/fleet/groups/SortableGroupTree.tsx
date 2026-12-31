import { useMemo, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useI18n } from "@/lib/i18n";
import type { DeleteTargetRequest } from "./GroupMoveDialog";
import { SortableTreeRow } from "./SortableTreeRow";
import {
  moveGroupInTree,
  moveTagInTree,
  type EditableGroupNode,
  type GroupTreeRow,
  type TreeValidationResult,
} from "./group-tree-utils";

type DropIndicator = { rowId: string; edge: "top" | "bottom" };

export interface SortableGroupTreeProps {
  draftTree: EditableGroupNode[];
  rows: GroupTreeRow[];
  validation: TreeValidationResult;
  editingId: string | null;
  disabled: boolean;
  onStartEdit: (id: string | null) => void;
  onRenameGroup: (groupIndex: number, name: string) => void;
  onRenameTag: (groupIndex: number, tagIndex: number, name: string) => void;
  onAddTag: (groupIndex: number) => void;
  onMoveGroupStep: (groupIndex: number, offset: -1 | 1) => void;
  onMoveTagStep: (groupIndex: number, tagIndex: number, offset: -1 | 1) => void;
  onRequestDelete: (target: DeleteTargetRequest) => void;
  onReorderTree: (updater: (current: EditableGroupNode[]) => EditableGroupNode[]) => void;
}

export function SortableGroupTree({
  draftTree,
  rows,
  validation,
  editingId,
  disabled,
  onStartEdit,
  onRenameGroup,
  onRenameTag,
  onAddTag,
  onMoveGroupStep,
  onMoveTagStep,
  onRequestDelete,
  onReorderTree,
}: SortableGroupTreeProps) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const rowIds = useMemo(() => rows.map((r) => r.id), [rows]);

  const collisionDetection = useMemo<CollisionDetection>(
    () => (args) => {
      const activeId = String(args.active.id);
      const activeRow = rowById.get(activeId);
      const candidates = args.droppableContainers.filter((container) => {
        const id = String(container.id);
        if (id === activeId) return false;
        const candidate = rowById.get(id);
        if (!candidate) return false;
        return activeRow?.kind === "group" ? candidate.kind === "group" : true;
      });
      return closestCenter({ ...args, droppableContainers: candidates });
    },
    [rowById]
  );

  const resolveEdge = (
    activeRect: { top: number; height: number } | null,
    overRect: { top: number; height: number } | null
  ): "top" | "bottom" | null => {
    if (!activeRect || !overRect) return null;
    return activeRect.top + activeRect.height / 2 < overRect.top + overRect.height / 2
      ? "top"
      : "bottom";
  };

  const lastTagId = (groupIndex: number): string | null => {
    const children = draftTree[groupIndex]?.children || [];
    return children.length > 0 ? children[children.length - 1].id : null;
  };

  const handleDragOver = (event: DragOverEvent) => {
    if (disabled || !event.over) {
      setDropIndicator(null);
      return;
    }
    const activeId = String(event.active.id);
    const overId = String(event.over.id);
    if (activeId === overId) {
      setDropIndicator(null);
      return;
    }
    const activeRow = rowById.get(activeId);
    const overRow = rowById.get(overId);
    const edge = resolveEdge(event.active.rect.current.translated, event.over.rect);
    if (!activeRow || !overRow || !edge) {
      setDropIndicator(null);
      return;
    }
    if (activeRow.kind === "group") {
      if (overRow.kind !== "group") {
        setDropIndicator(null);
        return;
      }
      setDropIndicator(
        edge === "top"
          ? { rowId: overRow.id, edge: "top" }
          : { rowId: lastTagId(overRow.groupIndex) ?? overRow.id, edge: "bottom" }
      );
      return;
    }
    if (overRow.kind === "tag") {
      setDropIndicator({ rowId: overRow.id, edge });
      return;
    }
    setDropIndicator({ rowId: lastTagId(overRow.groupIndex) ?? overRow.id, edge: "bottom" });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDropIndicator(null);
    if (disabled || !event.over) return;
    const activeId = String(event.active.id);
    const overId = String(event.over.id);
    if (activeId === overId) return;
    const activeRow = rowById.get(activeId);
    if (!activeRow || !rowById.has(overId)) return;
    const edge = resolveEdge(event.active.rect.current.translated, event.over.rect) ?? "bottom";
    onReorderTree((curr) =>
      activeRow.kind === "group"
        ? moveGroupInTree(curr, activeId, overId, edge)
        : moveTagInTree(curr, activeId, overId, edge)
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDropIndicator(null)}
    >
      <SortableContext items={rowIds} strategy={verticalListSortingStrategy}>
        <div className="geist-card overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-border bg-background/80 px-4 py-2.5">
            <span className="text-xs font-medium text-muted-foreground">
              {isEn ? "Hierarchy" : "分组层级"}
            </span>
            <span className="hidden text-xs font-medium text-muted-foreground sm:inline">
              {isEn ? "Nodes & Actions" : "节点 / 操作"}
            </span>
          </div>

          <div
            role="tree"
            aria-label={isEn ? "Group hierarchy" : "分组与标签层级"}
            className="divide-y divide-border"
          >
            {rows.map((row) => {
              const isGroup = row.kind === "group";
              const error = isGroup ? validation.groupErrors[row.id] : validation.tagErrors[row.id];
              const siblingCount = isGroup
                ? draftTree.length
                : (draftTree[row.groupIndex]?.children || []).length;
              const currentIndex = isGroup ? row.groupIndex : row.tagIndex;

              return (
                <SortableTreeRow
                  key={row.id}
                  row={row}
                  error={error}
                  isEditing={editingId === row.id || Boolean(error)}
                  disabled={disabled}
                  dropEdge={dropIndicator?.rowId === row.id ? dropIndicator.edge : null}
                  canMoveUp={currentIndex > 0}
                  canMoveDown={currentIndex < siblingCount - 1}
                  onStartEdit={() => onStartEdit(row.id)}
                  onStopEdit={() => onStartEdit(null)}
                  onRename={(val) =>
                    isGroup
                      ? onRenameGroup(row.groupIndex, val)
                      : onRenameTag(row.groupIndex, row.tagIndex, val)
                  }
                  onAddTag={isGroup ? () => onAddTag(row.groupIndex) : undefined}
                  onMoveStep={(offset) =>
                    isGroup
                      ? onMoveGroupStep(row.groupIndex, offset)
                      : onMoveTagStep(row.groupIndex, row.tagIndex, offset)
                  }
                  onRequestDelete={() =>
                    onRequestDelete(
                      isGroup
                        ? {
                            kind: "group",
                            groupIndex: row.groupIndex,
                            id: row.id,
                            label:
                              row.group.name.trim() || (isEn ? "Untitled Group" : "未命名分组"),
                            nodeCount: row.nodeCount,
                            childCount: row.group.children.length,
                          }
                        : {
                            kind: "tag",
                            groupIndex: row.groupIndex,
                            tagIndex: row.tagIndex,
                            id: row.id,
                            label: `${row.groupName || "?"} / ${row.tag.name.trim() || (isEn ? "Untitled Tag" : "未命名标签")}`,
                            nodeCount: row.nodeCount,
                          }
                    )
                  }
                />
              );
            })}
          </div>
        </div>
      </SortableContext>
    </DndContext>
  );
}
