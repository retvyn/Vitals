import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, FolderTree, Plus } from "lucide-react";
import { toast } from "sonner";
import { CrosshairMark } from "@/components/canvas";
import { PageHeader, SaveBar } from "@/components/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { GroupsPageProps } from "@/features/admin/page-contracts";
import { AdminApiError } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { GroupMoveDialog, type DeleteTargetRequest } from "./GroupMoveDialog";
import { GroupsBlueprintSidebar } from "./GroupsBlueprintSidebar";
import { SortableGroupTree } from "./SortableGroupTree";
import {
  buildBaselineSelectionMap,
  collectGroupMoves,
  computeGroupUsageStats,
  createEditableGroup,
  createEditableTag,
  normalizeGroupTree,
  reorderAt,
  resolveItemNodeCount,
  serializeEditableTree,
  toEditableTree,
  validateDraftTree,
  type EditableGroupNode,
  type GroupTreeRow,
  type PendingDeletionMove,
} from "./group-tree-utils";

export function GroupsPage({
  groupTree,
  nodes,
  saving,
  onSave,
  onDirtyChange,
}: GroupsPageProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";

  const incomingTree = useMemo(() => toEditableTree(groupTree), [groupTree]);
  const incomingSignature = useMemo(() => serializeEditableTree(incomingTree), [incomingTree]);

  const [draftTree, setDraftTree] = useState<EditableGroupNode[]>(() => incomingTree);
  const [baselineMap, setBaselineMap] = useState<Map<string, string>>(() =>
    buildBaselineSelectionMap(incomingTree),
  );
  const [absorbedSig, setAbsorbedSig] = useState<string>(() => incomingSignature);
  const [deletionMoves, setDeletionMoves] = useState<PendingDeletionMove[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<DeleteTargetRequest | null>(null);
  const [localSaving, setLocalSaving] = useState(false);

  const draftSignature = useMemo(() => serializeEditableTree(draftTree), [draftTree]);
  const isDirty = draftSignature !== absorbedSig || deletionMoves.length > 0;
  const isBusy = saving || localSaving;
  const sourceConflict = isDirty && incomingSignature !== absorbedSig;

  if (!isDirty && incomingSignature !== absorbedSig) {
    setDraftTree(incomingTree);
    setBaselineMap(buildBaselineSelectionMap(incomingTree));
    setAbsorbedSig(incomingSignature);
    setDeletionMoves([]);
    setEditingId(null);
  }

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const validation = useMemo(() => validateDraftTree(draftTree, locale), [draftTree, locale]);
  const usageStats = useMemo(() => computeGroupUsageStats(nodes), [nodes]);

  const totalTags = useMemo(
    () => draftTree.reduce((acc, g) => acc + (g.children?.length || 0), 0),
    [draftTree],
  );

  const rows = useMemo<GroupTreeRow[]>(() => {
    const out: GroupTreeRow[] = [];
    draftTree.forEach((group, groupIndex) => {
      const groupName = group.name.trim();
      const children = group.children || [];
      out.push({
        kind: "group",
        id: group.id,
        groupIndex,
        group,
        tagCount: children.filter((tag) => tag.name.trim()).length,
        nodeCount: resolveItemNodeCount(group.id, "group", baselineMap, usageStats),
      });
      children.forEach((tag, tagIndex) => {
        out.push({
          kind: "tag",
          id: tag.id,
          groupIndex,
          tagIndex,
          tag,
          groupName,
          nodeCount: resolveItemNodeCount(tag.id, "tag", baselineMap, usageStats),
        });
      });
    });
    return out;
  }, [baselineMap, draftTree, usageStats]);

  const handleAddGroup = () => {
    if (isBusy) return;
    const trimmed = newGroupName.trim();
    const created = createEditableGroup(trimmed);
    setDraftTree((curr) => [...curr, created]);
    setNewGroupName("");
    if (!trimmed) {
      setEditingId(created.id);
    }
  };

  const handleAddTag = (groupIndex: number) => {
    if (isBusy) return;
    const created = createEditableTag("");
    setDraftTree((curr) =>
      curr.map((g, idx) =>
        idx === groupIndex ? { ...g, children: [...g.children, created] } : g,
      ),
    );
    setEditingId(created.id);
  };

  const handleRenameGroup = (groupIndex: number, name: string) => {
    setDraftTree((curr) => curr.map((g, idx) => (idx === groupIndex ? { ...g, name } : g)));
  };

  const handleRenameTag = (groupIndex: number, tagIndex: number, name: string) => {
    setDraftTree((curr) =>
      curr.map((g, gIdx) =>
        gIdx === groupIndex
          ? {
              ...g,
              children: g.children.map((tag, tIdx) => (tIdx === tagIndex ? { ...tag, name } : tag)),
            }
          : g,
      ),
    );
  };

  const handleConfirmDelete = (target: DeleteTargetRequest, migrateToId: string | null) => {
    const newMoves: PendingDeletionMove[] = [];
    if (migrateToId) {
      if (target.kind === "group") {
        const group = draftTree[target.groupIndex];
        const baseGroup = group ? baselineMap.get(group.id) : undefined;
        if (baseGroup) newMoves.push({ from: baseGroup, targetId: migrateToId });
        for (const tag of group?.children || []) {
          const baseTag = baselineMap.get(tag.id);
          if (baseTag) newMoves.push({ from: baseTag, targetId: migrateToId });
        }
      } else {
        const baseTag = baselineMap.get(target.id);
        if (baseTag) newMoves.push({ from: baseTag, targetId: migrateToId });
      }
    }

    if (target.kind === "group") {
      setDraftTree((curr) => curr.filter((_, idx) => idx !== target.groupIndex));
    } else if (typeof target.tagIndex === "number") {
      setDraftTree((curr) =>
        curr.map((g, idx) =>
          idx === target.groupIndex
            ? { ...g, children: g.children.filter((_, tIdx) => tIdx !== target.tagIndex) }
            : g,
        ),
      );
    }

    if (newMoves.length > 0) {
      setDeletionMoves((curr) => [...curr, ...newMoves]);
    }
    if (editingId === target.id) setEditingId(null);
    setDeleteTarget(null);
  };

  const handleDiscard = () => {
    setDraftTree(incomingTree);
    setBaselineMap(buildBaselineSelectionMap(incomingTree));
    setAbsorbedSig(incomingSignature);
    setDeletionMoves([]);
    setEditingId(null);
    toast.info(isEn ? "Reverted to saved group hierarchy." : "已恢复为服务端当前分组配置。");
  };

  const handleSave = async () => {
    if (isBusy) return;
    if (sourceConflict) {
      toast.warning(
        isEn
          ? "Groups were updated elsewhere. Discard local edits and retry."
          : "服务端分组配置已更新，请放弃本地修改后重试。",
      );
      return;
    }
    if (validation.errorCount > 0) {
      toast.error(validation.firstError);
      return;
    }
    const nextTree = normalizeGroupTree(draftTree);
    const groupMoves = collectGroupMoves(draftTree, baselineMap, deletionMoves);

    setLocalSaving(true);
    try {
      const saved = await onSave(nextTree, groupMoves);
      const canonical = toEditableTree(Array.isArray(saved.group_tree) ? saved.group_tree : nextTree);
      setDraftTree(canonical);
      setBaselineMap(buildBaselineSelectionMap(canonical));
      setAbsorbedSig(serializeEditableTree(canonical));
      setDeletionMoves([]);
      setEditingId(null);
      toast.success(
        groupMoves.length > 0
          ? isEn
            ? `Groups saved (${groupMoves.length} migration rule(s) applied)`
            : `分组配置已保存（同步应用 ${groupMoves.length} 条归属迁移）`
          : isEn
            ? "Groups saved"
            : "分组配置已保存",
      );
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, isEn ? "Failed to save groups" : "保存分组配置失败"));
      }
    } finally {
      setLocalSaving(false);
    }
  };

  const pendingMovesPreview = useMemo(
    () => collectGroupMoves(draftTree, baselineMap, deletionMoves),
    [baselineMap, deletionMoves, draftTree],
  );

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-4">
      <PageHeader
        className="pb-2"
        title={t("admin.groups.title")}
        description={t("admin.groups.subtitle")}
      />

      {sourceConflict ? (
        <Alert>
          <AlertTriangle className="size-4 text-foreground" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              {isEn
                ? "Group settings changed remotely while you were editing. Discard local edits to resync."
                : "服务端分组配置已在别处更新，为避免覆盖请先放弃本地修改并重新同步。"}
            </span>
            <Button type="button" variant="outline" size="xs" onClick={handleDiscard}>
              {t("common.discard")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <GroupsBlueprintSidebar
          groupCount={draftTree.length}
          tagCount={totalTags}
          totalNodes={nodes.length}
          usageStats={usageStats}
          newGroupName={newGroupName}
          disabled={isBusy}
          dirty={isDirty}
          pendingMoves={pendingMovesPreview}
          onNewGroupNameChange={setNewGroupName}
          onAddGroup={handleAddGroup}
        />

        <div className="min-w-0">
          {rows.length === 0 ? (
            <div className="geist-card bg-paper-grid relative flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <CrosshairMark className="absolute top-3 left-3" />
              <CrosshairMark className="absolute top-3 right-3" />
              <CrosshairMark className="absolute bottom-3 left-3" />
              <CrosshairMark className="absolute bottom-3 right-3" />
              <FolderTree className="size-7 text-muted-foreground" />
              <p className="font-heading text-lg font-[450] tracking-[-0.03em] text-foreground">
                {t("admin.groups.empty")}
              </p>
              <p className="max-w-sm text-xs leading-relaxed text-[var(--ink-secondary)]">
                {isEn
                  ? "Create top-level groups and optional child tags to organize nodes across the admin and public dashboards."
                  : "创建分组与二级标签后，可在节点管理中为服务器分配归属，并在公开监控页按分组筛选。"}
              </p>
              <Button type="button" size="sm" onClick={handleAddGroup} className="mt-1 gap-1.5">
                <Plus className="size-3.5" />
                <span>{t("admin.groups.addGroup")}</span>
              </Button>
            </div>
          ) : (
            <SortableGroupTree
              draftTree={draftTree}
              rows={rows}
              validation={validation}
              editingId={editingId}
              disabled={isBusy}
              onStartEdit={setEditingId}
              onRenameGroup={handleRenameGroup}
              onRenameTag={handleRenameTag}
              onAddTag={handleAddTag}
              onMoveGroupStep={(gIdx, offset) =>
                setDraftTree((curr) => reorderAt(curr, gIdx, offset))
              }
              onMoveTagStep={(gIdx, tIdx, offset) =>
                setDraftTree((curr) =>
                  curr.map((g, idx) =>
                    idx === gIdx ? { ...g, children: reorderAt(g.children, tIdx, offset) } : g,
                  ),
                )
              }
              onRequestDelete={setDeleteTarget}
              onReorderTree={(updater) => setDraftTree(updater)}
            />
          )}
        </div>
      </div>

      <SaveBar
        dirty={isDirty}
        saving={isBusy}
        disabled={validation.errorCount > 0 || sourceConflict}
        errorCount={validation.errorCount}
        onSave={handleSave}
        onDiscard={handleDiscard}
      />

      <GroupMoveDialog
        target={deleteTarget}
        draftTree={draftTree}
        disabled={isBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}

export default GroupsPage;
