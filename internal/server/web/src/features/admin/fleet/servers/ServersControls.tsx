import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { resolveNodeName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { GroupCatalogEntry } from "./node-form-utils";

export type NodeStatusFilter =
  "all" | "online" | "offline" | "waiting_registration" | "update_available";

export interface NodeStatusCounts {
  all: number;
  online: number;
  offline: number;
  waiting: number;
  updatable: number;
}

interface StatusTabItem {
  key: NodeStatusFilter;
  label: string;
  count: number;
  secondary?: boolean;
  dot: "none" | "online" | "offline" | "pending" | "updates";
}

export function ServersToolbar({
  statusFilter,
  counts,
  onStatusSelect,
  search,
  onSearchChange,
  groupFilter,
  onGroupFilterChange,
  groupCatalog,
}: {
  statusFilter: NodeStatusFilter;
  counts: NodeStatusCounts;
  onStatusSelect: (next: NodeStatusFilter) => void;
  search: string;
  onSearchChange: (value: string) => void;
  groupFilter: string;
  onGroupFilterChange: (value: string) => void;
  groupCatalog: GroupCatalogEntry[];
}) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";
  const statusGroupRef = useRef<HTMLDivElement | null>(null);
  const [statusFade, setStatusFade] = useState({ left: false, right: false });

  useEffect(() => {
    const group = statusGroupRef.current;
    if (!group) return;
    const syncFade = () => {
      const maxScroll = Math.max(0, group.scrollWidth - group.clientWidth);
      const nextLeft = group.scrollLeft > 2;
      const nextRight = maxScroll - group.scrollLeft > 2;
      setStatusFade((prev) =>
        prev.left === nextLeft && prev.right === nextRight
          ? prev
          : { left: nextLeft, right: nextRight }
      );
    };
    syncFade();
    group.addEventListener("scroll", syncFade, { passive: true });
    window.addEventListener("resize", syncFade);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncFade) : null;
    ro?.observe(group);
    return () => {
      group.removeEventListener("scroll", syncFade);
      window.removeEventListener("resize", syncFade);
      ro?.disconnect();
    };
  }, [counts.waiting, counts.updatable, statusFilter]);

  useEffect(() => {
    const group = statusGroupRef.current;
    if (!group) return;
    const activeBtn = group.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!activeBtn || typeof activeBtn.scrollIntoView !== "function") return;
    if (group.scrollWidth > group.clientWidth + 1) {
      activeBtn.scrollIntoView({ inline: "nearest", block: "nearest" });
    }
  }, [statusFilter, counts.waiting, counts.updatable]);

  const allStatusItems: StatusTabItem[] = [
    { key: "all", label: isEn ? "All" : "全部", count: counts.all, dot: "none" },
    { key: "online", label: isEn ? "Online" : "在线", count: counts.online, dot: "online" },
    { key: "offline", label: isEn ? "Offline" : "离线", count: counts.offline, dot: "offline" },
    {
      key: "waiting_registration",
      label: isEn ? "Pending" : "待注册",
      count: counts.waiting,
      secondary: true,
      dot: "pending",
    },
    {
      key: "update_available",
      label: isEn ? "Updates" : "可更新",
      count: counts.updatable,
      secondary: true,
      dot: "updates",
    },
  ];
  const statusItems = allStatusItems.filter(
    (item) => !item.secondary || item.count > 0 || statusFilter === item.key
  );

  return (
    <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
      <div className="relative max-w-full overflow-hidden rounded-[6px] bg-secondary shadow-[var(--geist-shadow-subtle-2)]">
        <div
          ref={statusGroupRef}
          role="group"
          aria-label={isEn ? "Filter nodes by status" : "按状态筛选节点"}
          className="no-scrollbar flex h-8 max-w-full items-center gap-0.5 overflow-x-auto p-[2px]"
        >
          {statusItems.map((item) => {
            const active = statusFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() => onStatusSelect(active && item.key !== "all" ? "all" : item.key)}
                className={cn(
                  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[4px] px-2 text-xs font-normal whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none xl:gap-1.5 xl:px-2.5",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-[var(--ink-secondary)] hover:text-foreground"
                )}
              >
                {item.dot === "online" ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      active ? "bg-[#3dd68c] dark:bg-[#297a3a]" : "bg-[#297a3a] dark:bg-[#3dd68c]"
                    )}
                  />
                ) : item.dot === "offline" ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      active ? "bg-[#ff4d6a] dark:bg-[#d91b38]" : "bg-destructive"
                    )}
                  />
                ) : item.dot === "pending" ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full border",
                      active ? "border-primary-foreground/75" : "border-muted-foreground"
                    )}
                  />
                ) : item.dot === "updates" ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      active ? "bg-white/80 dark:bg-[#0a0a0a]/80" : "bg-muted-foreground"
                    )}
                  />
                ) : null}
                <span>{item.label}</span>
                <span
                  className={cn(
                    "font-mono text-[11px] tabular-nums",
                    active ? "text-primary-foreground/75" : "text-muted-foreground"
                  )}
                >
                  {item.count.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
        {statusFade.left ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-linear-to-r from-secondary via-secondary/80 to-transparent"
          />
        ) : null}
        {statusFade.right ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-l from-secondary via-secondary/85 to-transparent"
          />
        ) : null}
      </div>

      <Select value={groupFilter} onValueChange={onGroupFilterChange}>
        <SelectTrigger
          className="h-8 w-[118px] shrink-0 text-xs xl:w-40"
          aria-label={isEn ? "Filter by group" : "按分组筛选"}
        >
          <SelectValue placeholder={t("public.filter.allGroups")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">{t("public.filter.allGroups")}</SelectItem>
          <SelectItem value="__ungrouped__">{isEn ? "Ungrouped" : "未分组节点"}</SelectItem>
          {groupCatalog.flatMap((entry) => [
            <SelectItem key={entry.group} value={entry.group}>
              {entry.group}
            </SelectItem>,
            ...entry.tags.map((tag) => (
              <SelectItem key={`${entry.group}:${tag}`} value={`${entry.group}:${tag}`}>
                {`${entry.group} / ${tag}`}
              </SelectItem>
            )),
          ])}
        </SelectContent>
      </Select>

      <div className="relative min-w-[140px] flex-1 sm:w-[152px] sm:flex-none xl:w-60">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={isEn ? "Search nodes..." : "搜索节点..."}
          className="h-8 pl-8 text-[13px]"
        />
      </div>
    </div>
  );
}

export function ServersConfirmDialogs({
  pendingDeleteNode,
  deletingRow,
  onCloseDelete,
  onConfirmDelete,
  batchUpdateTargets,
  batchUpdating,
  onCloseBatchUpdate,
  onConfirmBatchUpdate,
}: {
  pendingDeleteNode: NodeView | null;
  deletingRow: boolean;
  onCloseDelete: () => void;
  onConfirmDelete: () => void;
  batchUpdateTargets: NodeView[] | null;
  batchUpdating: boolean;
  onCloseBatchUpdate: () => void;
  onConfirmBatchUpdate: () => void;
}) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";
  const targets = batchUpdateTargets || [];
  const eligible = targets.filter(
    (n) => n.status !== "waiting_registration" && n.agent_update_supported
  ).length;
  const skipped = targets.length - eligible;

  return (
    <>
      <AlertDialog
        open={Boolean(pendingDeleteNode)}
        onOpenChange={(open) => !open && !deletingRow && onCloseDelete()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("admin.servers.deleteNode")}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDeleteNode
                ? t("admin.servers.deleteConfirm", { name: resolveNodeName(pendingDeleteNode) })
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingRow}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deletingRow}
              onClick={(e) => {
                e.preventDefault();
                onConfirmDelete();
              }}
            >
              {deletingRow ? t("common.saving") : t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(batchUpdateTargets)}
        onOpenChange={(open) => !open && !batchUpdating && onCloseBatchUpdate()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isEn ? "Dispatch remote agent updates?" : "确认批量下发 Agent 更新？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {isEn
                ? `${eligible} eligible ${eligible === 1 ? "node" : "nodes"} will receive an update command.${skipped > 0 ? ` ${skipped} unsupported or pending ${skipped === 1 ? "node" : "nodes"} will be skipped.` : ""}`
                : `将向 ${eligible} 台支持远程更新的节点下发升级指令。${skipped > 0 ? `另有 ${skipped} 台节点不支持或待注册，将被跳过。` : ""}`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={batchUpdating}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={onConfirmBatchUpdate}>
              {t("common.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
