import { useMemo, useState } from "react";
import { ArrowRightLeft, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import type { EditableGroupNode } from "./group-tree-utils";

export interface DeleteTargetRequest {
  kind: "group" | "tag";
  groupIndex: number;
  tagIndex?: number;
  id: string;
  label: string;
  nodeCount: number;
  childCount?: number;
}

export interface GroupMoveDialogProps {
  target: DeleteTargetRequest | null;
  draftTree: EditableGroupNode[];
  disabled?: boolean;
  onClose: () => void;
  onConfirm: (target: DeleteTargetRequest, migrateToId: string | null) => void;
}

export function GroupMoveDialog({
  target,
  draftTree,
  disabled = false,
  onClose,
  onConfirm,
}: GroupMoveDialogProps) {
  const open = Boolean(target);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent className="gap-0 overflow-hidden bg-background p-0 sm:max-w-md">
        {target ? (
          <GroupMoveDialogBody
            key={target.id}
            target={target}
            draftTree={draftTree}
            disabled={disabled}
            onClose={onClose}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function GroupMoveDialogBody({
  target,
  draftTree,
  disabled,
  onClose,
  onConfirm,
}: Omit<GroupMoveDialogProps, "target"> & { target: DeleteTargetRequest }) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";
  const [migrationTargetId, setMigrationTargetId] = useState<string>("__unassign__");

  const migrationOptions = useMemo(() => {
    const out: Array<{ id: string; label: string }> = [];
    draftTree.forEach((group, gIdx) => {
      if (target.kind === "group" && gIdx === target.groupIndex) return;
      const gName = group.name.trim();
      if (!gName) return;
      out.push({ id: group.id, label: gName });
      (group.children || []).forEach((tag, tIdx) => {
        if (target.kind === "tag" && gIdx === target.groupIndex && tIdx === target.tagIndex) {
          return;
        }
        const tName = tag.name.trim();
        if (!tName) return;
        out.push({ id: tag.id, label: `${gName} / ${tName}` });
      });
    });
    return out;
  }, [draftTree, target]);

  const isGroup = target.kind === "group";

  return (
    <>
      <DialogHeader className="border-b border-border bg-card px-5 py-4">
        <DialogTitle className="font-heading text-[20px] leading-[1.15] font-[450] tracking-[-0.03em]">
          {isGroup
            ? isEn
              ? `Delete group "${target.label}"?`
              : `删除分组「${target.label}」？`
            : isEn
              ? `Delete tag "${target.label}"?`
              : `删除子标签「${target.label}」？`}
        </DialogTitle>
        <DialogDescription className="text-[13px] text-[var(--ink-secondary)]">
          {target.nodeCount > 0
            ? isEn
              ? `${target.nodeCount} ${target.nodeCount === 1 ? "node" : "nodes"} currently ${target.nodeCount === 1 ? "references" : "reference"} this ${isGroup ? "group" : "tag"}${isGroup && target.childCount ? ` (including ${target.childCount} child ${target.childCount === 1 ? "tag" : "tags"})` : ""}. You can optionally migrate them to another destination before saving.`
              : `当前有 ${target.nodeCount} 台节点归属此${isGroup ? "分组" : "标签"}${isGroup && target.childCount ? `（含 ${target.childCount} 个子标签）` : ""}。您可以选择将这些节点迁移到其他分组，或直接解除归属。`
            : isGroup && target.childCount
              ? isEn
                ? `This group contains ${target.childCount} child ${target.childCount === 1 ? "tag" : "tags"} which will also be removed.`
                : `该分组下包含 ${target.childCount} 个子标签，删除后将一并移除。`
              : isEn
                ? "This item has no nodes currently assigned. Deletion takes effect when you save."
                : "当前没有节点使用该项，点击下方保存栏后生效。"}
        </DialogDescription>
      </DialogHeader>

      {migrationOptions.length > 0 ? (
        <div className="space-y-2.5 px-5 py-4">
          <Label
            htmlFor="group-migrate-select"
            className="flex items-center gap-1.5 text-[13px] font-medium text-foreground"
          >
            <ArrowRightLeft className="size-3.5 text-muted-foreground" />
            <span>{isEn ? "Migrate assigned nodes (optional)" : "节点归属迁移目标（可选）"}</span>
          </Label>
          <Select
            disabled={disabled}
            value={migrationTargetId}
            onValueChange={setMigrationTargetId}
          >
            <SelectTrigger id="group-migrate-select" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__unassign__">
                {isEn ? "Do not migrate (remove assignment)" : "不迁移（移除节点此归属）"}
              </SelectItem>
              {migrationOptions.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {migrationTargetId !== "__unassign__" ? (
            <p className="text-xs text-muted-foreground">
              {isEn
                ? "Nodes and scope rules referencing the deleted item will update on save."
                : "保存时将自动更新受影响的节点归属与范围策略。"}
            </p>
          ) : null}
        </div>
      ) : null}

      <DialogFooter className="mx-0 mb-0 rounded-b-[6px] border-t border-border bg-card px-5 py-3.5">
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          disabled={disabled}
          onClick={() =>
            onConfirm(target, migrationTargetId === "__unassign__" ? null : migrationTargetId)
          }
          className="gap-1.5"
        >
          <Trash2 className="size-3.5" />
          <span>{t("common.delete")}</span>
        </Button>
      </DialogFooter>
    </>
  );
}
