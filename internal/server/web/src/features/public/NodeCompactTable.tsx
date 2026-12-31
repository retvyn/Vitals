import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ChevronRight } from "lucide-react";
import { DataTable } from "@/components/shared/data-table";
import { BraunTickMeter } from "@/components/shared/metric-bar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  formatLocaleDate,
  formatUptime,
  nodeDiskPercent,
  resolveNodeId,
  resolveNodeName,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FleetEmptyActions, resolveFleetEmptyMeta, type FleetEmptyProps } from "./FleetEmptyState";
import {
  formatOfflineDuration,
  formatShortOS,
  formatThroughputPair,
  resolveNodeRegionStamp,
  resolvePublicNodeStatus,
} from "./public-helpers";

export interface NodeCompactTableProps {
  nodes: NodeView[];
  nowSec: number;
  loading: boolean;
  onSelectNode: (node: NodeView) => void;
  emptyProps: FleetEmptyProps;
}

function CompactMetricCell({ value, label }: { value: number | null; label: string }) {
  const isValid = value !== null && Number.isFinite(value);
  const pct = isValid ? Math.min(100, Math.max(0, value as number)) : null;
  const isHigh = pct !== null && pct >= 90;
  return (
    <div className="mx-auto flex w-[104px] items-center justify-center gap-2.5">
      <BraunTickMeter value={pct} ticks={17} compact label={label} className="w-[54px] shrink-0" />
      <span
        className={cn(
          "w-9 shrink-0 text-right font-mono text-[11px] tabular-nums",
          !isValid ? "text-muted-foreground" : isHigh ? "text-destructive" : "text-foreground"
        )}
      >
        {pct !== null ? `${Math.round(pct)}%` : "—"}
      </span>
    </div>
  );
}

export function NodeCompactTable({
  nodes,
  nowSec,
  loading,
  onSelectNode,
  emptyProps,
}: NodeCompactTableProps) {
  const { locale, t } = useI18n();
  const emptyMeta = resolveFleetEmptyMeta(emptyProps, locale);
  const tableMeta = useMemo(() => ({ nowSec }), [nowSec]);
  const staleOnlineSignature = useMemo(() => {
    let sig = "";
    for (const node of nodes) {
      if (node.status === "online" && resolvePublicNodeStatus(node, nowSec) !== "online") {
        sig += `${resolveNodeId(node)}\0`;
      }
    }
    return sig;
  }, [nodes, nowSec]);
  const staleOnlineIds = useMemo(
    () => new Set(staleOnlineSignature ? staleOnlineSignature.split("\0") : []),
    [staleOnlineSignature]
  );

  const columns = useMemo<ColumnDef<NodeView>[]>(() => {
    const isRowOnline = (row: NodeView) =>
      row.status === "online" && !staleOnlineIds.has(resolveNodeId(row));
    return [
      {
        id: "node",
        header: locale === "en-US" ? "Node" : "节点",
        accessorFn: (row) => resolveNodeName(row),
        enableHiding: false,
        cell: ({ row, table }) => {
          const currentNow = (table.options.meta as { nowSec?: number } | undefined)?.nowSec ?? 0;
          const node = row.original;
          const isOnline = resolvePublicNodeStatus(node, currentNow) === "online";
          const regionStamp = resolveNodeRegionStamp(node);
          return (
            <div className="mx-auto flex h-6 w-[210px] max-w-[210px] items-center gap-2.5 text-left">
              <span
                aria-label={isOnline ? t("common.online") : t("common.offline")}
                className={cn(
                  "size-[6px] shrink-0 rounded-full",
                  isOnline ? "bg-[#297a3a] dark:bg-[#3dd68c]" : "bg-[#a8a8a8] dark:bg-[#525252]"
                )}
              />
              <span className="truncate text-[13px] font-medium tracking-[-0.015em] text-foreground">
                {resolveNodeName(node)}
              </span>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
                {regionStamp.shortLoc}
              </span>
            </div>
          );
        },
      },
      {
        id: "system",
        header: locale === "en-US" ? "OS" : "系统",
        accessorFn: (row) => formatShortOS(row.stats.os),
        cell: ({ row }) => {
          const osRaw = row.original.stats.os;
          return (
            <div
              className="mx-auto w-[104px] max-w-[104px] truncate text-center text-xs text-muted-foreground"
              title={osRaw || undefined}
            >
              {formatShortOS(osRaw)}
            </div>
          );
        },
      },
      {
        id: "cpu",
        header: "CPU",
        accessorFn: (row) => (isRowOnline(row) ? (row.stats.cpu?.usage_percent ?? -1) : -1),
        cell: ({ row, table }) => {
          const currentNow = (table.options.meta as { nowSec?: number } | undefined)?.nowSec ?? 0;
          const isOnline = resolvePublicNodeStatus(row.original, currentNow) === "online";
          return (
            <CompactMetricCell
              label="CPU"
              value={isOnline ? (row.original.stats.cpu?.usage_percent ?? null) : null}
            />
          );
        },
      },
      {
        id: "memory",
        header: t("public.card.memory"),
        accessorFn: (row) => (isRowOnline(row) ? (row.stats.memory?.used_percent ?? -1) : -1),
        cell: ({ row, table }) => {
          const currentNow = (table.options.meta as { nowSec?: number } | undefined)?.nowSec ?? 0;
          const isOnline = resolvePublicNodeStatus(row.original, currentNow) === "online";
          return (
            <CompactMetricCell
              label={t("public.card.memory")}
              value={isOnline ? (row.original.stats.memory?.used_percent ?? null) : null}
            />
          );
        },
      },
      {
        id: "disk",
        header: t("public.card.disk"),
        accessorFn: (row) => (isRowOnline(row) ? (nodeDiskPercent(row.stats) ?? -1) : -1),
        cell: ({ row, table }) => {
          const currentNow = (table.options.meta as { nowSec?: number } | undefined)?.nowSec ?? 0;
          const isOnline = resolvePublicNodeStatus(row.original, currentNow) === "online";
          return (
            <CompactMetricCell
              label={t("public.card.disk")}
              value={isOnline ? nodeDiskPercent(row.original.stats) : null}
            />
          );
        },
      },
      {
        id: "network",
        header: locale === "en-US" ? "Network" : "网络",
        accessorFn: (row) =>
          isRowOnline(row)
            ? (row.stats.network?.tx_bytes_per_sec || 0) +
              (row.stats.network?.rx_bytes_per_sec || 0)
            : -1,
        cell: ({ row, table }) => {
          const currentNow = (table.options.meta as { nowSec?: number } | undefined)?.nowSec ?? 0;
          const node = row.original;
          const isOnline = resolvePublicNodeStatus(node, currentNow) === "online";
          return (
            <div className="mx-auto w-[156px] truncate text-center font-mono text-[11px] text-muted-foreground tabular-nums">
              {isOnline
                ? formatThroughputPair(
                    node.stats.network?.tx_bytes_per_sec,
                    node.stats.network?.rx_bytes_per_sec,
                    "  "
                  )
                : "—"}
            </div>
          );
        },
      },
      {
        id: "uptime",
        header: locale === "en-US" ? "Uptime" : "运行",
        accessorFn: (row) => (isRowOnline(row) ? row.stats.uptime_sec || 0 : -1),
        cell: ({ row, table }) => {
          const currentNow = (table.options.meta as { nowSec?: number } | undefined)?.nowSec ?? 0;
          const node = row.original;
          const isOnline = resolvePublicNodeStatus(node, currentNow) === "online";
          const offlineDur = isOnline ? "" : formatOfflineDuration(node, locale, currentNow);
          const offlineText =
            offlineDur && offlineDur !== "—"
              ? `${locale === "en-US" ? "Offline" : "离线"} ${offlineDur}`
              : locale === "en-US"
                ? "Offline"
                : "离线";
          return (
            <div className="mx-auto flex w-[112px] items-center justify-center font-mono text-[11px] tabular-nums">
              {isOnline ? (
                <span className="truncate text-muted-foreground">
                  {formatUptime(node.stats.uptime_sec, locale)}
                </span>
              ) : (
                <span className="truncate rounded-[4px] bg-destructive/10 px-1.5 py-0.5 text-[10px] leading-none font-medium text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]">
                  {offlineText}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: "remaining",
        header: locale === "en-US" ? "Remaining" : "剩余",
        accessorFn: (row) =>
          row.expire_at && Number.isFinite(row.expire_at) && row.expire_at > 0
            ? row.expire_at
            : Number.MAX_SAFE_INTEGER,
        cell: ({ row, table }) => {
          const currentNow = (table.options.meta as { nowSec?: number } | undefined)?.nowSec ?? 0;
          const node = row.original;
          if (!node.expire_at || !Number.isFinite(node.expire_at) || node.expire_at <= 0) {
            return (
              <div className="mx-auto w-[88px] text-center font-mono text-[11px] text-muted-foreground tabular-nums">
                —
              </div>
            );
          }
          const diffSec = node.expire_at - currentNow;
          const isExpired = diffSec <= 0;
          const days = isExpired ? 0 : Math.ceil(diffSec / 86400);
          const isSoon = !isExpired && days <= 7;
          const label = isExpired
            ? locale === "en-US"
              ? "Expired"
              : "已到期"
            : diffSec < 86400
              ? formatUptime(diffSec, locale)
              : locale === "en-US"
                ? `${days}d`
                : `${days} 天`;
          const dateText = formatLocaleDate(node.expire_at, locale);
          const tooltipText = node.auto_renew
            ? `${dateText} (${locale === "en-US" ? "Auto-renew" : "自动续费"})`
            : dateText;
          return (
            <div className="mx-auto flex w-[88px] items-center justify-center font-mono text-[11px] tabular-nums">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "inline-flex items-center truncate",
                      isExpired
                        ? "rounded-[4px] bg-destructive/10 px-1.5 py-0.5 text-[10px] leading-none font-medium text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]"
                        : isSoon
                          ? "rounded-[4px] bg-secondary px-1.5 py-0.5 text-[10px] leading-none font-medium text-foreground shadow-[var(--geist-shadow-subtle-2)]"
                          : "text-[var(--ink-secondary)]"
                    )}
                  >
                    {label}
                    {node.auto_renew ? " ↻" : ""}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top">
                  <span className="text-[11px]">{tooltipText}</span>
                </TooltipContent>
              </Tooltip>
            </div>
          );
        },
      },
      {
        id: "open",
        header: () => <span className="sr-only">{locale === "en-US" ? "Details" : "详情"}</span>,
        enableSorting: false,
        cell: () => (
          <ChevronRight
            aria-hidden="true"
            className="mx-auto size-3.5 text-muted-foreground/50 transition-colors group-hover/row:text-foreground"
          />
        ),
      },
    ];
  }, [locale, staleOnlineIds, t]);

  return (
    <DataTable
      columns={columns}
      data={nodes}
      tableMeta={tableMeta}
      loading={loading}
      skeletonRows={6}
      showSearch={false}
      enableSorting
      enableColumnVisibility={false}
      enablePagination={false}
      centerColumns
      getRowId={(row) => resolveNodeId(row)}
      onRowClick={onSelectNode}
      emptyTitle={emptyMeta.title}
      emptyDescription={emptyMeta.description}
      emptyAction={
        <FleetEmptyActions
          meta={emptyMeta}
          onReconnect={emptyProps.onReconnect}
          onResetFilters={emptyProps.onResetFilters}
          onResetGroup={emptyProps.onResetGroup}
          onResetStatus={emptyProps.onResetStatus}
        />
      }
    />
  );
}
