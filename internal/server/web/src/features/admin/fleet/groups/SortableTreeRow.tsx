import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { CrosshairMark } from "@/components/canvas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { GroupTreeRow } from "./group-tree-utils";

export interface SortableTreeRowProps {
  row: GroupTreeRow;
  error?: string;
  isEditing: boolean;
  disabled: boolean;
  dropEdge: "top" | "bottom" | null;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onStartEdit: () => void;
  onStopEdit: () => void;
  onRename: (value: string) => void;
  onAddTag?: () => void;
  onMoveStep: (offset: -1 | 1) => void;
  onRequestDelete: () => void;
}

export function SortableTreeRow({
  row,
  error,
  isEditing,
  disabled,
  dropEdge,
  canMoveUp,
  canMoveDown,
  onStartEdit,
  onStopEdit,
  onRename,
  onAddTag,
  onMoveStep,
  onRequestDelete,
}: SortableTreeRowProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";
  const isGroup = row.kind === "group";
  const currentName = isGroup ? row.group.name : row.tag.name;

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    disabled,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      role="treeitem"
      aria-level={isGroup ? 1 : 2}
      aria-selected={isEditing}
      className={cn(
        "relative flex flex-wrap items-center gap-2 px-3.5 py-2.5 transition-colors",
        isGroup ? "bg-card hover:bg-background/40" : "bg-background/60 pl-11 hover:bg-card",
        isDragging && "z-20 rounded-[6px] bg-card shadow-[0_0_0_1px_var(--foreground)]",
      )}
    >
      {!isGroup ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 bottom-0 left-[23px] w-px bg-border"
        />
      ) : null}
      {!isGroup ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-[19px] -translate-y-1/2 bg-background/80"
        >
          <CrosshairMark size={9} className="text-[#8f8f8f] dark:text-[#555555]" />
        </span>
      ) : null}

      {dropEdge === "top" ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-0 h-[2px] bg-foreground"
        />
      ) : null}
      {dropEdge === "bottom" ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 bottom-0 h-[2px] bg-foreground"
        />
      ) : null}

      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={disabled}
        aria-label={isEn ? "Drag to reorder" : "拖拽排序"}
        className="flex size-6 shrink-0 cursor-grab items-center justify-center rounded-[4px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:cursor-grabbing disabled:pointer-events-none disabled:opacity-35"
      >
        <GripVertical className="size-3.5" />
      </button>

      {isGroup ? (
        <span
          aria-hidden="true"
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-[2px] bg-background shadow-[var(--geist-shadow-subtle-2)]"
        >
          <CrosshairMark size={9} className="text-foreground/75" />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className="font-mono text-[10px] tracking-[0.071em] text-muted-foreground"
        >
          TAG
        </span>
      )}

      <div className="min-w-0 flex-1">
        {isEditing ? (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <Input
                value={currentName}
                autoFocus
                disabled={disabled}
                aria-invalid={Boolean(error)}
                placeholder={
                  isGroup
                    ? isEn
                      ? "Group name (e.g. APAC, US-West)"
                      : "分组名称（如 亚太边缘、欧美骨干）"
                    : isEn
                      ? "Tag name (e.g. BGP, CN2)"
                      : "子标签名称（如 香港 BGP、CN2）"
                }
                onChange={(e) => onRename(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && !error) {
                    e.preventDefault();
                    onStopEdit();
                  } else if (e.key === "Escape" && !error) {
                    onStopEdit();
                  }
                }}
                className="h-7 max-w-sm text-[13px]"
              />
              {!error ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("common.confirm")}
                  onClick={onStopEdit}
                >
                  <Check className="size-3.5 text-[var(--ink-terminal)]" />
                </Button>
              ) : null}
            </div>
            {error ? <p className="font-mono text-[11px] text-destructive">{error}</p> : null}
          </div>
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={onStartEdit}
            className="group flex max-w-full items-center gap-1.5 text-left"
          >
            <span
              className={cn(
                "truncate",
                isGroup
                  ? "font-heading text-sm font-[450] tracking-[-0.015em] text-foreground"
                  : "font-mono text-xs text-[var(--ink-secondary)] group-hover:text-foreground",
              )}
            >
              {currentName || (isEn ? "Untitled" : "未命名")}
            </span>
            <Pencil className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
        )}
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        {isGroup ? (
          <span className="hidden h-5 items-center rounded-[2px] bg-background px-1.5 font-mono text-[10px] tracking-[0.05em] uppercase tabular-nums text-muted-foreground shadow-[var(--geist-shadow-subtle-2)] sm:inline-flex">
            {isEn ? `${row.tagCount} TAGS` : `${row.tagCount} 标签`}
          </span>
        ) : null}
        <span className="inline-flex h-5 items-center rounded-[2px] bg-secondary px-1.5 font-mono text-[10px] tracking-[0.05em] uppercase tabular-nums text-foreground">
          {t("admin.groups.nodeCount", { count: row.nodeCount })}
        </span>

        {isGroup && onAddTag ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={disabled}
            onClick={onAddTag}
            className="gap-1 font-mono text-[10px] tracking-[0.05em] uppercase"
          >
            <Plus className="size-3" />
            <span className="hidden sm:inline">{t("admin.groups.addTag")}</span>
          </Button>
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || !canMoveUp}
          aria-label={isEn ? "Move up" : "上移"}
          onClick={() => onMoveStep(-1)}
        >
          <ArrowUp className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || !canMoveDown}
          aria-label={isEn ? "Move down" : "下移"}
          onClick={() => onMoveStep(1)}
        >
          <ArrowDown className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled}
          aria-label={t("common.delete")}
          onClick={onRequestDelete}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
