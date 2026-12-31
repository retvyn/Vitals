import { useCallback, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowUpRight } from "lucide-react";
import { BraunTickMeter, DataTable } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import type { AdminNavigateFn } from "@/features/admin/page-contracts";
import { formatByteRate, formatUptime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  deriveAttentionRows,
  formatDashboardPercent,
  normalizeIsoRegion,
  type AttentionNodeRow,
  type AttentionReason,
} from "./dashboard-utils";

export interface AttentionNodesCardProps {
  nodes: NodeView[];
  loading: boolean;
  onNavigate: AdminNavigateFn;
  onSelectNode: (nodeId: string) => void;
}

type NodeScopeTab = "attention" | "all";

export function AttentionNodesCard({
  nodes,
  loading,
  onNavigate,
  onSelectNode,
}: AttentionNodesCardProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";
  const [scopeTab, setScopeTab] = useState<NodeScopeTab>("attention");

  const allRows = useMemo(() => deriveAttentionRows(nodes, locale), [locale, nodes]);
  const attentionRows = useMemo(
    () => allRows.filter((row) => row.severity !== "healthy"),
    [allRows]
  );

  const displayedRows =
    scopeTab === "attention" && attentionRows.length > 0 ? attentionRows : allRows;

  const reasonLabel = useCallback(
    (reason: AttentionReason): string => {
      switch (reason) {
        case "offline":
          return t("common.offline");
        case "pending":
          return isEn ? "Pending" : "待注册";
        case "cpu":
          return isEn ? "High CPU" : "高 CPU";
        case "memory":
          return isEn ? "High Mem" : "高内存";
        case "disk":
          return isEn ? "High Disk" : "高磁盘";
        case "quota":
          return isEn ? "Quota" : "流量预警";
        case "expiry":
          return isEn ? "Expiry" : "即将到期";
      }
    },
    [isEn, t]
  );

  const columns = useMemo<ColumnDef<AttentionNodeRow>[]>(
    () => [
      {
        accessorKey: "nodeName",
        header: isEn ? "Node" : "节点",
        cell: ({ row }) => {
          const item = row.original;
          const iso = normalizeIsoRegion(item.region);
          const hostLabel = item.hostname && item.hostname !== item.nodeName ? item.hostname : "";
          const subtitle = hostLabel || item.ipv4 || item.osLabel || "";
          return (
            <div className="mx-auto flex w-[210px] max-w-[210px] min-w-0 items-center gap-2.5 text-left">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  item.online
                    ? "bg-[var(--ink-terminal)]"
                    : item.status === "waiting_registration"
                      ? "border border-muted-foreground bg-transparent"
                      : "bg-destructive"
                )}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {iso ? (
                    <span className="shrink-0 font-mono text-[10px] tracking-[0.04em] text-muted-foreground">
                      {iso}
                    </span>
                  ) : null}
                  <span className="truncate text-[13px] font-[450] text-foreground">
                    {item.nodeName}
                  </span>
                </div>
                {subtitle ? (
                  <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                    {subtitle}
                  </div>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        id: "reasons",
        header: t("common.status"),
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          if (item.reasons.length === 0) {
            return (
              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-terminal)]">
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-[var(--ink-terminal)]"
                />
                {t("common.online")}
              </span>
            );
          }
          return (
            <div className="flex flex-wrap items-center justify-center gap-1">
              {item.reasons.map((reason) => {
                const isCritical = item.criticalReasons.includes(reason);
                if (reason === "pending") {
                  return (
                    <span
                      key={reason}
                      className="inline-flex h-5 items-center rounded-[4px] border border-dashed border-border bg-card px-1.5 text-[11px] font-medium text-muted-foreground"
                    >
                      {reasonLabel(reason)}
                    </span>
                  );
                }
                return (
                  <Badge
                    key={reason}
                    variant={isCritical ? "destructive" : "outline"}
                    className="gap-1.5 text-[11px]"
                  >
                    {isCritical ? (
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
                    ) : null}
                    {reasonLabel(reason)}
                  </Badge>
                );
              })}
            </div>
          );
        },
      },
      {
        accessorKey: "cpuPct",
        header: "CPU",
        cell: ({ row }) => (
          <div className="mx-auto w-[96px]">
            <BraunTickMeter
              value={row.original.cpuPct}
              ticks={17}
              showPip={false}
              valueText={formatDashboardPercent(row.original.cpuPct)}
            />
          </div>
        ),
      },
      {
        accessorKey: "memPct",
        header: t("public.card.memory"),
        cell: ({ row }) => (
          <div className="mx-auto w-[96px]">
            <BraunTickMeter
              value={row.original.memPct}
              ticks={17}
              showPip={false}
              valueText={formatDashboardPercent(row.original.memPct)}
            />
          </div>
        ),
      },
      {
        accessorKey: "diskPct",
        header: t("public.card.disk"),
        cell: ({ row }) => (
          <div className="mx-auto w-[96px]">
            <BraunTickMeter
              value={row.original.diskPct}
              ticks={17}
              showPip={false}
              valueText={formatDashboardPercent(row.original.diskPct)}
            />
          </div>
        ),
      },
      {
        id: "bandwidth",
        header: isEn ? "Live I/O" : "实时带宽",
        accessorFn: (row) => row.txBytesPerSec + row.rxBytesPerSec,
        cell: ({ row }) =>
          row.original.online ? (
            <div className="inline-flex items-center gap-2 font-mono text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
              <span>↑ {formatByteRate(row.original.txBytesPerSec)}</span>
              <span>↓ {formatByteRate(row.original.rxBytesPerSec)}</span>
            </div>
          ) : (
            <span className="font-mono text-xs text-muted-foreground">--</span>
          ),
      },
      {
        accessorKey: "uptimeSec",
        header: t("public.card.uptime"),
        cell: ({ row }) => (
          <span className="font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {row.original.online ? formatUptime(row.original.uptimeSec, locale) : "--"}
          </span>
        ),
      },
      {
        id: "jump",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <button
            type="button"
            aria-label={`${isEn ? "Inspect" : "查看"} ${row.original.nodeName}`}
            onClick={(event) => {
              event.stopPropagation();
              onSelectNode(row.original.nodeId);
            }}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
          >
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </button>
        ),
      },
    ],
    [isEn, locale, onSelectNode, reasonLabel, t]
  );

  return (
    <section aria-label={t("admin.dashboard.topNodes")} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="font-heading text-[15px] leading-none font-medium tracking-[-0.02em] text-foreground">
            {t("admin.dashboard.topNodes")}
          </h2>
          {attentionRows.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-destructive tabular-nums">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
              {attentionRows.length} {isEn ? "flagged" : "需关注"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-terminal)]">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--ink-terminal)]" />
              {isEn ? "All healthy" : "全部正常"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {attentionRows.length > 0 ? (
            <div
              role="group"
              aria-label={isEn ? "Filter displayed nodes" : "节点显示范围"}
              className="inline-flex items-center rounded-[6px] bg-card p-0.5 shadow-[var(--geist-shadow-subtle-2)]"
            >
              {(["attention", "all"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={scopeTab === tab}
                  onClick={() => setScopeTab(tab)}
                  className={cn(
                    "h-6 cursor-pointer rounded-[4px] px-2.5 text-[12px] font-medium tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                    scopeTab === tab
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {tab === "attention"
                    ? isEn
                      ? `Attention (${attentionRows.length})`
                      : `需关注 (${attentionRows.length})`
                    : isEn
                      ? `All (${allRows.length})`
                      : `全部 (${allRows.length})`}
                </button>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => onNavigate("servers", null)}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[12px] text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
          >
            <span>{t("admin.nav.servers")}</span>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={displayedRows}
        loading={loading}
        skeletonRows={4}
        showSearch={allRows.length > 8}
        searchPlaceholder={t("public.filter.searchPlaceholder")}
        enablePagination={displayedRows.length > 10}
        pageSize={10}
        paginationResetKey={scopeTab}
        centerColumns
        getRowId={(row) => row.nodeId}
        onRowClick={(row) => onSelectNode(row.nodeId)}
        emptyTitle={t("public.card.noData")}
      />
    </section>
  );
}
