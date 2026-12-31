import type { ColumnDef } from "@tanstack/react-table";
import { BraunTickMeter } from "@/components/shared";
import {
  TABLE_RESPONSIVE_BREAKPOINTS,
  type DataTableColumnMeta,
} from "@/components/shared/data-table-responsive";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  formatBinaryBytes,
  formatByteRate,
  formatExpiry,
  formatLocaleDate,
  formatRegionName,
  formatTrafficQuota,
  nodeDiskPercent,
  resolveNodeId,
  resolveNodeName,
  resolveNodeSelectionValues,
} from "@/lib/format";
import type { I18nKey } from "@/lib/i18n";
import type { AgentUpdateInfo, Locale, NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { NodeActionsCell, NodeIdentityCell, NodeStatusCell, NodeSystemCell } from "./NodeRowCells";
import { normalizeRegionInput } from "./node-form-utils";

export interface BuildNodeColumnsArgs {
  locale: Locale;
  t: (key: I18nKey, params?: Record<string, string | number>) => string;
  serverVersion?: string | null;
  updateInfoMap: Record<string, AgentUpdateInfo>;
  onEdit: (node: NodeView) => void;
  onCheckUpdate: (node: NodeView) => void;
  onTriggerUpdate: (node: NodeView) => void;
  onRequestDelete: (node: NodeView) => void;
}

export function buildNodeColumns({
  locale,
  t,
  serverVersion,
  updateInfoMap,
  onEdit,
  onCheckUpdate,
  onTriggerUpdate,
  onRequestDelete,
}: BuildNodeColumnsArgs): ColumnDef<NodeView>[] {
  const isEn = locale === "en-US";

  return [
    {
      id: "node",
      header: isEn ? "Node" : "节点",
      accessorFn: (node) => resolveNodeName(node),
      enableHiding: false,
      meta: { sticky: "left" } satisfies DataTableColumnMeta,
      cell: ({ row }) => <NodeIdentityCell node={row.original} isEn={isEn} />,
    },
    {
      id: "status",
      header: t("common.status"),
      accessorFn: (node) =>
        node.status === "online" ? 0 : node.status === "waiting_registration" ? 1 : 2,
      cell: ({ row }) => <NodeStatusCell node={row.original} t={t} isEn={isEn} />,
    },
    {
      id: "regionGroup",
      header: isEn ? "Region / Group" : "地区 / 分组",
      accessorFn: (node) => `${node.region || ""} ${resolveNodeSelectionValues(node).join(" ")}`,
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.desktop } satisfies DataTableColumnMeta,
      cell: ({ row }) => {
        const node = row.original;
        const iso = normalizeRegionInput(node.region || "");
        const groups = resolveNodeSelectionValues(node);
        const primaryGroup = groups[0]?.replace(":", " / ");
        return (
          <div className="mx-auto flex max-w-[142px] items-center justify-center gap-1.5 overflow-hidden xl:max-w-[164px] xl:gap-2">
            {iso ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="shrink-0 font-mono text-[11px] font-medium text-foreground">
                    {iso}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{formatRegionName(node.region, locale)}</TooltipContent>
              </Tooltip>
            ) : null}
            {primaryGroup ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="max-w-[104px] min-w-0 truncate text-xs text-muted-foreground xl:max-w-[120px]">
                    {primaryGroup}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {groups.map((g) => g.replace(":", " / ")).join(", ")}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {groups.length > 1 ? (
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                +{groups.length - 1}
              </span>
            ) : null}
            {!iso && groups.length === 0 ? (
              <span className="font-mono text-xs text-muted-foreground">--</span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "system",
      header: isEn ? "Agent" : "系统 / Agent",
      accessorFn: (node) => `${node.stats.os || ""} ${node.stats.agent_version || ""}`,
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.tablet } satisfies DataTableColumnMeta,
      cell: ({ row }) => (
        <NodeSystemCell
          node={row.original}
          locale={locale}
          serverVersion={serverVersion}
          checkedInfo={updateInfoMap[resolveNodeId(row.original)]}
        />
      ),
    },
    {
      id: "cpu",
      header: "CPU",
      accessorFn: (node) =>
        node.status === "online" ? Number(node.stats.cpu?.usage_percent ?? -1) : -1,
      cell: ({ row }) => {
        const val = row.original.status === "online" ? row.original.stats.cpu?.usage_percent : null;
        return (
          <BraunTickMeter
            ticks={17}
            value={val}
            valueText={val !== null && val !== undefined ? `${val.toFixed(0)}%` : "--"}
            className="mx-auto w-[50px] xl:w-[58px]"
          />
        );
      },
    },
    {
      id: "memory",
      header: t("public.card.memory"),
      accessorFn: (node) =>
        node.status === "online" ? Number(node.stats.memory?.used_percent ?? -1) : -1,
      cell: ({ row }) => {
        const val =
          row.original.status === "online" ? row.original.stats.memory?.used_percent : null;
        return (
          <BraunTickMeter
            ticks={17}
            value={val}
            valueText={val !== null && val !== undefined ? `${val.toFixed(0)}%` : "--"}
            className="mx-auto w-[50px] xl:w-[58px]"
          />
        );
      },
    },
    {
      id: "disk",
      header: t("public.card.disk"),
      accessorFn: (node) => (node.status === "online" ? (nodeDiskPercent(node.stats) ?? -1) : -1),
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.tablet } satisfies DataTableColumnMeta,
      cell: ({ row }) => {
        const pct = row.original.status === "online" ? nodeDiskPercent(row.original.stats) : null;
        return (
          <BraunTickMeter
            ticks={17}
            value={pct}
            valueText={pct !== null ? `${pct.toFixed(0)}%` : "--"}
            className="mx-auto w-[50px] xl:w-[58px]"
          />
        );
      },
    },
    {
      id: "network",
      header: isEn ? "Network" : "网络",
      accessorFn: (node) =>
        node.status === "online"
          ? Number(node.stats.network?.tx_bytes_per_sec || 0) +
            Number(node.stats.network?.rx_bytes_per_sec || 0)
          : -1,
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.desktop } satisfies DataTableColumnMeta,
      cell: ({ row }) => {
        const node = row.original;
        if (node.status !== "online") {
          return <span className="font-mono text-xs text-muted-foreground">--</span>;
        }
        return (
          <div className="mx-auto w-[74px] space-y-0.5 text-left font-mono text-[10px] leading-tight tabular-nums">
            <div className="flex items-center gap-1 truncate text-foreground">
              <span aria-hidden="true" className="shrink-0 text-muted-foreground">
                ↑
              </span>
              <span className="truncate">
                {formatByteRate(node.stats.network?.tx_bytes_per_sec)}
              </span>
            </div>
            <div className="flex items-center gap-1 truncate text-muted-foreground">
              <span aria-hidden="true" className="shrink-0 opacity-70">
                ↓
              </span>
              <span className="truncate">
                {formatByteRate(node.stats.network?.rx_bytes_per_sec)}
              </span>
            </div>
          </div>
        );
      },
    },
    {
      id: "quota",
      header: isEn ? "Quota" : "配额",
      accessorFn: (node) => formatTrafficQuota(node).percent ?? -1,
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.wide } satisfies DataTableColumnMeta,
      cell: ({ row }) => {
        const quota = formatTrafficQuota(row.original);
        if (quota.percent === null) {
          return (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {quota.used > 0 ? formatBinaryBytes(quota.used) : "--"}
            </span>
          );
        }
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="inline-block">
                <BraunTickMeter
                  ticks={17}
                  value={quota.percent}
                  warnAt={80}
                  criticalAt={90}
                  valueText={`${Math.min(999, quota.percent).toFixed(0)}%`}
                  detail={quota.label}
                  className="mx-auto w-[104px]"
                />
              </div>
            </TooltipTrigger>
            <TooltipContent className="font-mono text-xs tabular-nums">
              {quota.label} ({quota.percent.toFixed(1)}%)
            </TooltipContent>
          </Tooltip>
        );
      },
    },
    {
      id: "expiry",
      header: isEn ? "Expiry" : "到期",
      accessorFn: (node) => node.expire_at || Number.MAX_SAFE_INTEGER,
      meta: { minWidth: TABLE_RESPONSIVE_BREAKPOINTS.wide } satisfies DataTableColumnMeta,
      cell: ({ row, table }) => {
        const node = row.original;
        const currentNow = (table.options.meta as { nowSec?: number } | undefined)?.nowSec;
        const expiry = formatExpiry(node.expire_at, locale, currentNow);
        if (expiry.state === "none") {
          return <span className="font-mono text-xs text-muted-foreground">--</span>;
        }
        const shortLabel =
          expiry.state === "expired"
            ? isEn
              ? "Expired"
              : "已到期"
            : isEn && expiry.remainingDays !== null
              ? `${expiry.remainingDays}d`
              : expiry.label;
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={cn(
                  "inline-flex h-5 items-center rounded-[4px] px-1.5 text-[11px] font-medium tabular-nums",
                  expiry.state === "expired"
                    ? "bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_28%,transparent)]"
                    : expiry.state === "soon"
                      ? "bg-secondary text-foreground shadow-[var(--geist-shadow-subtle-2)]"
                      : "text-[var(--ink-secondary)]"
                )}
              >
                {shortLabel}
                {node.auto_renew ? " ↻" : ""}
              </span>
            </TooltipTrigger>
            <TooltipContent className="text-xs">
              {node.expire_at ? formatLocaleDate(node.expire_at, locale) : ""}
              {node.auto_renew ? (isEn ? " (Auto-renew)" : "（自动续费）") : ""}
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
      meta: { sticky: "right" } satisfies DataTableColumnMeta,
      cell: ({ row }) => (
        <NodeActionsCell
          node={row.original}
          t={t}
          onEdit={onEdit}
          onCheckUpdate={onCheckUpdate}
          onTriggerUpdate={onTriggerUpdate}
          onRequestDelete={onRequestDelete}
        />
      ),
    },
  ];
}
