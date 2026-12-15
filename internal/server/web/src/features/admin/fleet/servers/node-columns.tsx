import type { ColumnDef } from "@tanstack/react-table";
import { BraunTickMeter } from "@/components/shared";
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
import { formatRegionStamp } from "./node-form-utils";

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
      id: "status",
      header: t("common.status"),
      accessorFn: (node) =>
        node.status === "online" ? 0 : node.status === "waiting_registration" ? 1 : 2,
      cell: ({ row }) => <NodeStatusCell node={row.original} t={t} isEn={isEn} />,
    },
    {
      id: "node",
      header: isEn ? "Node" : "节点",
      accessorFn: (node) => resolveNodeName(node),
      cell: ({ row }) => <NodeIdentityCell node={row.original} isEn={isEn} />,
    },
    {
      id: "regionGroup",
      header: isEn ? "Region / Group" : "地区 / 分组",
      accessorFn: (node) => `${node.region || ""} ${resolveNodeSelectionValues(node).join(" ")}`,
      cell: ({ row }) => {
        const node = row.original;
        const regionStamp = formatRegionStamp(node.region, node);
        const groups = resolveNodeSelectionValues(node);
        return (
          <div className="mx-auto flex max-w-[126px] items-center justify-center gap-1 overflow-hidden">
            {regionStamp ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex h-5 shrink-0 items-center rounded-[2px] bg-card px-1.5 font-mono text-[10px] font-normal tracking-[0.05em] text-foreground uppercase shadow-[var(--geist-shadow-subtle-2)]">
                    {regionStamp}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{formatRegionName(node.region, locale)}</TooltipContent>
              </Tooltip>
            ) : null}
            {groups.length > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex h-5 max-w-[64px] min-w-0 items-center truncate rounded-[2px] bg-secondary px-1.5 font-mono text-[10px] font-normal tracking-[0.02em] text-[var(--ink-secondary)]">
                    <span className="truncate">{groups[0].replace(":", "/")}</span>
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
            {!regionStamp && groups.length === 0 ? (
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
            ticks={16}
            value={val}
            valueText={val !== null && val !== undefined ? `${val.toFixed(0)}%` : "--"}
            className="mx-auto w-[56px]"
          />
        );
      },
    },
    {
      id: "memory",
      header: isEn ? "MEM" : "内存",
      accessorFn: (node) =>
        node.status === "online" ? Number(node.stats.memory?.used_percent ?? -1) : -1,
      cell: ({ row }) => {
        const val =
          row.original.status === "online" ? row.original.stats.memory?.used_percent : null;
        return (
          <BraunTickMeter
            ticks={16}
            value={val}
            valueText={val !== null && val !== undefined ? `${val.toFixed(0)}%` : "--"}
            className="mx-auto w-[56px]"
          />
        );
      },
    },
    {
      id: "disk",
      header: isEn ? "DISK" : "磁盘",
      accessorFn: (node) => nodeDiskPercent(node.stats) ?? -1,
      cell: ({ row }) => {
        const pct = nodeDiskPercent(row.original.stats);
        return (
          <BraunTickMeter
            ticks={16}
            value={pct}
            valueText={pct !== null ? `${pct.toFixed(0)}%` : "--"}
            className="mx-auto w-[56px]"
          />
        );
      },
    },
    {
      id: "network",
      header: isEn ? "NET" : "网络",
      accessorFn: (node) =>
        node.status === "online"
          ? Number(node.stats.network?.tx_bytes_per_sec || 0) +
            Number(node.stats.network?.rx_bytes_per_sec || 0)
          : -1,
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
      header: isEn ? "QUOTA" : "配额",
      accessorFn: (node) => formatTrafficQuota(node).percent ?? -1,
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
                  ticks={16}
                  value={quota.percent}
                  warnAt={80}
                  criticalAt={90}
                  valueText={`${Math.min(999, quota.percent).toFixed(0)}%`}
                  detail={quota.label}
                  className="mx-auto w-[72px]"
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
      header: isEn ? "TTL" : "到期",
      accessorFn: (node) => node.expire_at || Number.MAX_SAFE_INTEGER,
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
              ? "EXPIRED"
              : "已到期"
            : isEn && expiry.remainingDays !== null
              ? `${expiry.remainingDays}D`
              : expiry.label;
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={cn(
                  "inline-flex h-5 items-center rounded-[2px] px-1.5 font-mono text-[10px] font-normal tracking-[0.05em] uppercase tabular-nums",
                  expiry.state === "expired"
                    ? "text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]"
                    : expiry.state === "soon"
                      ? "bg-primary text-primary-foreground"
                      : "bg-card text-[var(--ink-secondary)] shadow-[var(--geist-shadow-subtle-2)]"
                )}
              >
                {shortLabel}
                {node.auto_renew ? " ↻" : ""}
              </span>
            </TooltipTrigger>
            <TooltipContent className="font-mono text-xs">
              {node.expire_at ? formatLocaleDate(node.expire_at, locale) : ""}
              {node.auto_renew ? (isEn ? " · AUTO-RENEW" : " · 自动续费") : ""}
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
