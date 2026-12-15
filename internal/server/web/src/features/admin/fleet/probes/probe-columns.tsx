import type { ColumnDef } from "@tanstack/react-table";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { I18nKey } from "@/lib/i18n";
import type { Locale } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  formatProbeEndpoint,
  formatProbeInterval,
  normalizeProbeScope,
  resolveProbeType,
  type ProbeDraftRow,
} from "./probe-utils";

export interface ProbeTableRow extends ProbeDraftRow {
  match: {
    total: number;
    scoped: number;
    manual: number;
  };
}

export interface BuildProbeColumnsArgs {
  locale: Locale;
  t: (key: I18nKey, params?: Record<string, string | number>) => string;
  disabled: boolean;
  onEdit: (draft: ProbeDraftRow) => void;
  onRequestDelete: (draft: ProbeDraftRow) => void;
}

export function buildProbeColumns({
  locale,
  t,
  disabled,
  onEdit,
  onRequestDelete,
}: BuildProbeColumnsArgs): ColumnDef<ProbeTableRow>[] {
  const isEn = locale === "en-US";

  return [
    {
      id: "name",
      header: t("admin.probes.name"),
      accessorFn: (row) => row.item.name || "",
      cell: ({ row }) => (
        <span className="text-[13px] font-[450] tracking-[-0.01em] text-foreground">
          {row.original.item.name || (isEn ? "Untitled Probe" : "未命名探测目标")}
        </span>
      ),
    },
    {
      id: "type",
      header: t("admin.probes.type"),
      accessorFn: (row) => resolveProbeType(row.item),
      cell: ({ row }) => {
        const proto = resolveProbeType(row.original.item);
        const isTcp = proto === "tcp";
        return (
          <span
            className={cn(
              "inline-flex h-5 items-center rounded-[2px] px-1.5 font-mono text-[10px] font-normal tracking-[0.071em] uppercase",
              isTcp
                ? "bg-primary text-primary-foreground"
                : "bg-card text-foreground shadow-[var(--geist-shadow-subtle-2)]"
            )}
          >
            {proto}
          </span>
        );
      },
    },
    {
      id: "endpoint",
      header: t("admin.probes.host"),
      accessorFn: (row) => formatProbeEndpoint(row.item),
      cell: ({ row }) => (
        <span className="font-mono text-xs text-foreground">
          {formatProbeEndpoint(row.original.item)}
        </span>
      ),
    },
    {
      id: "interval",
      header: t("admin.probes.interval"),
      accessorFn: (row) => Number(row.item.interval_sec || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {formatProbeInterval(row.original.item, locale)}
        </span>
      ),
    },
    {
      id: "scope",
      header: t("admin.probes.scope"),
      accessorFn: (row) => row.item.scope?.mode || "none",
      cell: ({ row }) => {
        const item = row.original.item;
        const scope = normalizeProbeScope(item.scope);
        const excludedCount = scope?.exclude?.length ?? 0;

        if (!scope) {
          const { match } = row.original;
          if (match.manual > 0) {
            return (
              <span className="inline-flex h-5 items-center rounded-[2px] bg-card px-1.5 font-mono text-[10px] tracking-[0.05em] text-[var(--ink-secondary)] uppercase shadow-[var(--geist-shadow-subtle-2)]">
                {isEn ? `MANUAL · ${match.manual}` : `手动分配 · ${match.manual}`}
              </span>
            );
          }
          return (
            <span className="inline-flex h-5 items-center rounded-[2px] border border-dashed border-border px-1.5 font-mono text-[10px] tracking-[0.05em] text-muted-foreground uppercase">
              {t("shared.scope.none")}
            </span>
          );
        }

        if (scope.mode === "all") {
          return (
            <div className="flex flex-wrap items-center gap-1">
              <span className="inline-flex h-5 items-center rounded-[2px] bg-secondary px-1.5 font-mono text-[10px] tracking-[0.05em] text-foreground uppercase">
                {t("shared.scope.all")}
              </span>
              {excludedCount > 0 ? (
                <span className="inline-flex h-5 items-center rounded-[2px] bg-card px-1.5 font-mono text-[10px] tracking-[0.05em] text-muted-foreground uppercase tabular-nums shadow-[var(--geist-shadow-subtle-2)]">
                  {isEn ? `-${excludedCount} EXCL` : `排除 ${excludedCount}`}
                </span>
              ) : null}
            </div>
          );
        }

        const gCount = scope.groups?.length ?? 0;
        const nCount = scope.nodes?.length ?? 0;
        return (
          <div className="flex flex-wrap items-center gap-1">
            <span className="inline-flex h-5 items-center rounded-[2px] bg-card px-1.5 font-mono text-[10px] tracking-[0.04em] text-foreground shadow-[var(--geist-shadow-subtle-2)]">
              {t("shared.scope.summaryInclude", { nodes: nCount, groups: gCount })}
            </span>
            {excludedCount > 0 ? (
              <span className="inline-flex h-5 items-center rounded-[2px] bg-card px-1.5 font-mono text-[10px] tracking-[0.05em] text-muted-foreground uppercase tabular-nums shadow-[var(--geist-shadow-subtle-2)]">
                {isEn ? `-${excludedCount}` : `排除 ${excludedCount}`}
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "matched",
      header: isEn ? "Active Nodes" : "覆盖节点",
      accessorFn: (row) => row.match.total,
      cell: ({ row, table }) => {
        const { match } = row.original;
        const totalNodes =
          (table.options.meta as { totalNodes?: number } | undefined)?.totalNodes ?? 0;
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 font-mono text-xs tabular-nums",
                  match.total === 0 ? "text-muted-foreground" : "text-foreground"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    match.total > 0
                      ? "bg-[#297a3a] dark:bg-[#3dd68c]"
                      : "border border-muted-foreground"
                  )}
                />
                <span>
                  {match.total} / {totalNodes}
                </span>
              </span>
            </TooltipTrigger>
            <TooltipContent className="font-mono text-xs">
              {isEn
                ? `Auto-scoped: ${match.scoped} · Manual: ${match.manual}`
                : `范围自动下发：${match.scoped} 台 · 手动选择：${match.manual} 台`}
            </TooltipContent>
          </Tooltip>
        );
      },
    },
    {
      id: "actions",
      header: t("common.actions"),
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => {
        const draft = row.original;
        return (
          <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={t("common.edit")}
              onClick={() => onEdit(draft)}
            >
              <Pencil className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={t("common.delete")}
              onClick={() => onRequestDelete(draft)}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        );
      },
    },
  ];
}
