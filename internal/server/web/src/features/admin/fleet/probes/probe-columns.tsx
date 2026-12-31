import type { ColumnDef } from "@tanstack/react-table";
import { Pencil, Trash2 } from "lucide-react";
import {
  TABLE_RESPONSIVE_BREAKPOINTS,
  type DataTableColumnMeta,
} from "@/components/shared/data-table-responsive";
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
      enableHiding: false,
      meta: {
        sticky: "left",
        cellClassName: "max-w-[160px] sm:max-w-[220px]",
      } satisfies DataTableColumnMeta,
      cell: ({ row }) => (
        <span className="block truncate text-[13px] font-[450] tracking-[-0.01em] text-foreground">
          {row.original.item.name || (isEn ? "Untitled Probe" : "未命名探测目标")}
        </span>
      ),
    },
    {
      id: "type",
      header: t("admin.probes.type"),
      accessorFn: (row) => resolveProbeType(row.item),
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.tablet } satisfies DataTableColumnMeta,
      cell: ({ row }) => {
        const proto = resolveProbeType(row.original.item);
        return (
          <span className="font-mono text-xs text-muted-foreground">{proto.toUpperCase()}</span>
        );
      },
    },
    {
      id: "endpoint",
      header: t("admin.probes.host"),
      accessorFn: (row) => formatProbeEndpoint(row.item),
      cell: ({ row }) => (
        <span className="block max-w-[140px] truncate font-mono text-xs text-foreground sm:max-w-none">
          {formatProbeEndpoint(row.original.item)}
        </span>
      ),
    },
    {
      id: "interval",
      header: t("admin.probes.interval"),
      accessorFn: (row) => Number(row.item.interval_sec || 0),
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.tablet } satisfies DataTableColumnMeta,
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
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.desktop } satisfies DataTableColumnMeta,
      cell: ({ row }) => {
        const item = row.original.item;
        const scope = normalizeProbeScope(item.scope);
        const excludedCount = scope?.exclude?.length ?? 0;

        if (!scope) {
          const { match } = row.original;
          if (match.manual > 0) {
            return (
              <span className="text-xs text-muted-foreground tabular-nums">
                {isEn ? `Manual (${match.manual})` : `手动分配 (${match.manual})`}
              </span>
            );
          }
          return (
            <span className="inline-flex h-5 items-center rounded-[4px] border border-dashed border-border px-1.5 text-[11px] text-muted-foreground">
              {t("shared.scope.none")}
            </span>
          );
        }

        if (scope.mode === "all") {
          return (
            <span className="text-xs text-foreground tabular-nums">
              {t("shared.scope.all")}
              {excludedCount > 0
                ? isEn
                  ? ` (-${excludedCount} excluded)`
                  : `（排除 ${excludedCount}）`
                : ""}
            </span>
          );
        }

        const gCount = scope.groups?.length ?? 0;
        const nCount = scope.nodes?.length ?? 0;
        const parts: string[] = [];
        if (gCount > 0) {
          parts.push(isEn ? `${gCount} ${gCount === 1 ? "group" : "groups"}` : `${gCount} 个分组`);
        }
        if (nCount > 0) {
          parts.push(isEn ? `${nCount} ${nCount === 1 ? "node" : "nodes"}` : `${nCount} 台节点`);
        }
        const summary =
          parts.length > 0
            ? parts.join(", ")
            : t("shared.scope.summaryInclude", { nodes: nCount, groups: gCount });
        return (
          <span className="text-xs text-foreground tabular-nums">
            {summary}
            {excludedCount > 0
              ? isEn
                ? ` (-${excludedCount} excluded)`
                : `（排除 ${excludedCount}）`
              : ""}
          </span>
        );
      },
    },
    {
      id: "matched",
      header: isEn ? "Active Nodes" : "覆盖节点",
      accessorFn: (row) => row.match.total,
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.tablet } satisfies DataTableColumnMeta,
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
            <TooltipContent className="text-xs tabular-nums">
              {isEn
                ? `Auto-scoped: ${match.scoped}, Manual: ${match.manual}`
                : `范围自动下发：${match.scoped} 台，手动选择：${match.manual} 台`}
            </TooltipContent>
          </Tooltip>
        );
      },
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("common.actions")}</span>,
      enableSorting: false,
      enableHiding: false,
      meta: { sticky: "right", cellClassName: "w-[76px]" } satisfies DataTableColumnMeta,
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
