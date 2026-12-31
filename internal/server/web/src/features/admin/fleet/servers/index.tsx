import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { Loader2, Plus, RefreshCw, Rocket } from "lucide-react";
import { toast } from "sonner";
import { DataTable, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import type { ServersPageProps } from "@/features/admin/page-contracts";
import { syncAdminQueryParams } from "@/features/admin/shell/admin-nav";
import { AdminApiError } from "@/lib/api";
import { getErrorMessage, resolveNodeId, resolveNodeName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { AgentUpdateInfo, NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AgentInstallDialog } from "./AgentInstallDialog";
import { NodeEditorSheet } from "./NodeEditorSheet";
import { ServersConfirmDialogs, ServersToolbar, type NodeStatusFilter } from "./ServersControls";
import { buildNodeColumns } from "./node-columns";
import {
  buildGroupCatalog,
  computeNodeStatusCounts,
  filterAndSortNodes,
  isAgentUpdateInProgress,
  isNodeUpdateAvailable,
  localizeAgentUpdateMessage,
} from "./node-form-utils";

export type ServersPageComponentProps = ServersPageProps & {
  initialNodeId?: string | null;
  onConsumeInitialNodeId?: () => void;
};

function readInitialServersQuery(): {
  node: string;
  status: NodeStatusFilter;
  group: string;
  q: string;
} {
  if (typeof window === "undefined") {
    return { node: "", status: "all", group: "__all__", q: "" };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const rawStatus = (params.get("status") || "").trim();
    const status: NodeStatusFilter =
      rawStatus === "online" ||
      rawStatus === "offline" ||
      rawStatus === "waiting_registration" ||
      rawStatus === "update_available"
        ? rawStatus
        : "all";
    return {
      node: params.get("node")?.trim() || "",
      status,
      group: params.get("group")?.trim() || "__all__",
      q: params.get("q")?.trim() || "",
    };
  } catch {
    return { node: "", status: "all", group: "__all__", q: "" };
  }
}

export function ServersPage({
  settings,
  nodes,
  loading,
  onRefresh,
  onSaveNode,
  onDeleteNode,
  onCheckAgentUpdate,
  onTriggerAgentUpdate,
  onDirtyChange,
  onNavigate,
  initialNodeId,
  onConsumeInitialNodeId,
}: ServersPageComponentProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";

  const [initialQuery] = useState(readInitialServersQuery);
  const [statusFilter, setStatusFilter] = useState<NodeStatusFilter>(initialQuery.status);
  const [groupFilter, setGroupFilter] = useState<string>(initialQuery.group);
  const [search, setSearch] = useState(initialQuery.q);
  const deferredSearch = useDeferredValue(search);
  const [installOpen, setInstallOpen] = useState(false);
  const [editingNodeId, setEditingNodeId] = useState<string>(
    () => initialNodeId?.trim() || initialQuery.node
  );
  const [pendingDeleteNode, setPendingDeleteNode] = useState<NodeView | null>(null);
  const [deletingRow, setDeletingRow] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedNodes, setSelectedNodes] = useState<NodeView[]>([]);
  const [batchUpdateTargets, setBatchUpdateTargets] = useState<NodeView[] | null>(null);
  const [batchUpdating, setBatchUpdating] = useState(false);
  const [updateInfoMap, setUpdateInfoMap] = useState<Record<string, AgentUpdateInfo>>({});
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [prevInitialNodeId, setPrevInitialNodeId] = useState(initialNodeId);

  if (initialNodeId !== prevInitialNodeId) {
    setPrevInitialNodeId(initialNodeId);
    const target = initialNodeId?.trim();
    if (target) setEditingNodeId(target);
  }

  useEffect(() => {
    if (initialNodeId?.trim()) {
      onConsumeInitialNodeId?.();
    }
  }, [initialNodeId, onConsumeInitialNodeId]);

  useEffect(() => {
    syncAdminQueryParams({
      status: statusFilter === "all" ? null : statusFilter,
      group: groupFilter === "__all__" ? null : groupFilter,
      q: search.trim() || null,
      node: editingNodeId || null,
    });
  }, [editingNodeId, groupFilter, search, statusFilter]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const serverVersion = settings?.version || null;
  const groupCatalog = useMemo(
    () => buildGroupCatalog(settings?.group_tree, nodes),
    [nodes, settings?.group_tree]
  );
  const nodeById = useMemo(
    () => new Map(nodes.map((node) => [resolveNodeId(node), node])),
    [nodes]
  );
  const editingNode = editingNodeId ? (nodeById.get(editingNodeId) ?? null) : null;

  const counts = useMemo(
    () => computeNodeStatusCounts(nodes, serverVersion, updateInfoMap),
    [nodes, serverVersion, updateInfoMap]
  );

  const filteredNodes = useMemo(
    () =>
      filterAndSortNodes(
        nodes,
        deferredSearch,
        statusFilter,
        groupFilter,
        serverVersion,
        updateInfoMap
      ),
    [groupFilter, nodes, deferredSearch, serverVersion, statusFilter, updateInfoMap]
  );

  const handleRefresh = async () => {
    if (refreshing || loading) return;
    setRefreshing(true);
    try {
      await onRefresh();
      toast.success(isEn ? "Node list refreshed" : "节点列表已刷新");
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, isEn ? "Refresh failed" : "刷新节点列表失败"));
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleRowCheckUpdate = useCallback(
    async (node: NodeView) => {
      const id = resolveNodeId(node);
      const name = resolveNodeName(node);
      try {
        const info = await onCheckAgentUpdate(id);
        setUpdateInfoMap((curr) => ({ ...curr, [id]: info }));
        if (info.supported === false) {
          const reason = localizeAgentUpdateMessage(info.message, isEn, true);
          toast.warning(isEn ? `${name}: ${reason}` : `${name}：${reason}`);
          return;
        }
        const availableMsg = isEn
          ? `${name}: update ${info.latest_version} available`
          : `${name} 检测到新版本 ${info.latest_version}`;
        const latestMsg = isEn ? `${name} is up to date` : `${name} 已是最新版`;
        toast.success(info.available && info.latest_version ? availableMsg : latestMsg);
      } catch (error) {
        if (!(error instanceof AdminApiError && error.status === 401)) {
          toast.error(getErrorMessage(error, isEn ? "Check update failed" : "检查更新失败"));
        }
      }
    },
    [isEn, onCheckAgentUpdate]
  );

  const handleRowTriggerUpdate = useCallback(
    async (node: NodeView) => {
      const name = resolveNodeName(node);
      try {
        const res = await onTriggerAgentUpdate(resolveNodeId(node));
        const msg =
          res.status === "up_to_date"
            ? isEn
              ? `${name} is already up to date`
              : `${name} 已是最新版`
            : isEn
              ? `Update queued for ${name}`
              : `已为 ${name} 下发远程更新`;
        toast.success(msg);
      } catch (error) {
        if (!(error instanceof AdminApiError && error.status === 401)) {
          toast.error(getErrorMessage(error, isEn ? "Failed to dispatch update" : "下发更新失败"));
        }
      }
    },
    [isEn, onTriggerAgentUpdate]
  );

  const handleConfirmRowDelete = async () => {
    if (!pendingDeleteNode || deletingRow) return;
    const id = resolveNodeId(pendingDeleteNode);
    setDeletingRow(true);
    try {
      const res = await onDeleteNode(id);
      if (res.history_error) {
        toast.warning(
          isEn
            ? `Node deleted (history error: ${res.history_error})`
            : `节点已删除，但历史清理异常：${res.history_error}`
        );
      } else {
        toast.success(isEn ? "Node deleted" : "节点已删除");
      }
      if (editingNodeId === id) setEditingNodeId("");
      setPendingDeleteNode(null);
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, isEn ? "Delete failed" : "删除节点失败"));
      }
    } finally {
      setDeletingRow(false);
    }
  };

  const handleBatchUpdate = async () => {
    if (!batchUpdateTargets || batchUpdating) return;
    const eligible = batchUpdateTargets.filter(
      (n) => n.status !== "waiting_registration" && n.agent_update_supported && resolveNodeId(n)
    );
    setBatchUpdateTargets(null);
    if (eligible.length === 0) {
      toast.info(isEn ? "No nodes eligible for remote update" : "没有可远程更新的节点");
      return;
    }
    setBatchUpdating(true);
    let dispatched = 0;
    let upToDate = 0;
    let failed = 0;
    try {
      for (const node of eligible) {
        try {
          const res = await onTriggerAgentUpdate(resolveNodeId(node));
          if (res.status === "up_to_date") upToDate += 1;
          else dispatched += 1;
        } catch (error) {
          if (error instanceof AdminApiError && error.status === 401) return;
          failed += 1;
        }
      }
    } finally {
      setBatchUpdating(false);
    }
    const msg = isEn
      ? `Batch update: ${dispatched} dispatched, ${upToDate} up to date, ${failed} failed`
      : `批量更新完成：已下发 ${dispatched} 台，最新 ${upToDate} 台，失败 ${failed} 台`;
    if (failed === 0) toast.success(msg);
    else if (dispatched + upToDate === 0) toast.error(msg);
    else toast.warning(msg);
  };

  const tableMeta = useMemo(() => ({ nowSec }), [nowSec]);

  const columns = useMemo(
    () =>
      buildNodeColumns({
        locale,
        t,
        serverVersion,
        updateInfoMap,
        onEdit: (node) => setEditingNodeId(resolveNodeId(node)),
        onCheckUpdate: (node) => void handleRowCheckUpdate(node),
        onTriggerUpdate: (node) => void handleRowTriggerUpdate(node),
        onRequestDelete: (node) => setPendingDeleteNode(node),
      }),
    [handleRowCheckUpdate, handleRowTriggerUpdate, locale, serverVersion, t, updateInfoMap]
  );

  const updatableNodes = useMemo(
    () =>
      nodes.filter((n) => isNodeUpdateAvailable(n, serverVersion, updateInfoMap[resolveNodeId(n)])),
    [nodes, serverVersion, updateInfoMap]
  );
  const selectedUpdatableNodes = useMemo(
    () =>
      selectedNodes.filter(
        (n) =>
          n.status !== "waiting_registration" &&
          n.agent_update_supported &&
          !isAgentUpdateInProgress(n) &&
          Boolean(n.stats.agent_version?.trim())
      ),
    [selectedNodes]
  );
  const batchTargets = selectedNodes.length > 0 ? selectedUpdatableNodes : updatableNodes;
  const connectLabel = t("admin.servers.installAgent");
  const showBatchAction = selectedNodes.length > 0 || counts.updatable > 0;
  const batchLabel =
    selectedNodes.length > 0
      ? isEn
        ? `Update (${selectedUpdatableNodes.length})`
        : `更新已选 (${selectedUpdatableNodes.length})`
      : isEn
        ? `Update All (${counts.updatable})`
        : `全部更新 (${counts.updatable})`;

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-4">
      <PageHeader
        className="pb-1"
        title={t("admin.servers.title")}
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing || loading}
              onClick={() => void handleRefresh()}
              className="gap-1.5"
            >
              <RefreshCw className={cn("size-3.5", (refreshing || loading) && "animate-spin")} />
              <span>{t("common.refresh")}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setInstallOpen(true)}
              className="gap-1.5"
            >
              <Plus className="size-3.5" />
              <span>{connectLabel}</span>
            </Button>
          </>
        }
      />

      <DataTable
        columns={columns}
        data={filteredNodes}
        tableMeta={tableMeta}
        loading={loading && nodes.length === 0}
        showSearch={false}
        enableSorting
        enableColumnVisibility
        enableRowSelection
        centerColumns
        paginationResetKey={`${statusFilter}\0${groupFilter}\0${deferredSearch.trim()}`}
        onSelectedRowsChange={setSelectedNodes}
        getRowId={(node) => resolveNodeId(node)}
        onRowClick={(node) => setEditingNodeId(resolveNodeId(node))}
        className="[&_td]:px-1.5 [&_td]:py-2.5 [&_th]:px-1.5"
        filterSlot={
          <ServersToolbar
            statusFilter={statusFilter}
            counts={counts}
            onStatusSelect={setStatusFilter}
            search={search}
            onSearchChange={setSearch}
            groupFilter={groupFilter}
            onGroupFilterChange={setGroupFilter}
            groupCatalog={groupCatalog}
          />
        }
        toolbarActions={
          showBatchAction ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={batchUpdating || loading || batchTargets.length === 0}
              onClick={() => setBatchUpdateTargets(batchTargets)}
              className="h-8 gap-1.5 tabular-nums"
            >
              {batchUpdating ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Rocket className="size-3.5" />
              )}
              <span>{batchLabel}</span>
            </Button>
          ) : undefined
        }
        emptyTitle={nodes.length === 0 ? t("public.card.noData") : t("public.card.noMatch")}
        emptyAction={
          nodes.length === 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setInstallOpen(true)}
              className="gap-1.5"
            >
              <Plus className="size-3.5" />
              <span>{connectLabel}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setStatusFilter("all");
                setGroupFilter("__all__");
                setSearch("");
              }}
            >
              {t("public.card.clearFilters")}
            </Button>
          )
        }
      />

      <AgentInstallDialog
        open={installOpen}
        onOpenChange={setInstallOpen}
        settings={settings}
        onNavigate={onNavigate}
      />

      <NodeEditorSheet
        node={editingNode}
        settings={settings}
        groupCatalog={groupCatalog}
        cachedUpdateInfo={editingNode ? (updateInfoMap[resolveNodeId(editingNode)] ?? null) : null}
        onClose={() => setEditingNodeId("")}
        onSaveNode={onSaveNode}
        onDeleteNode={onDeleteNode}
        onCheckAgentUpdate={onCheckAgentUpdate}
        onTriggerAgentUpdate={onTriggerAgentUpdate}
        onUpdateInfoChange={(id, info) => setUpdateInfoMap((curr) => ({ ...curr, [id]: info }))}
        onDirtyChange={onDirtyChange}
      />

      <ServersConfirmDialogs
        pendingDeleteNode={pendingDeleteNode}
        deletingRow={deletingRow}
        onCloseDelete={() => setPendingDeleteNode(null)}
        onConfirmDelete={() => void handleConfirmRowDelete()}
        batchUpdateTargets={batchUpdateTargets}
        batchUpdating={batchUpdating}
        onCloseBatchUpdate={() => setBatchUpdateTargets(null)}
        onConfirmBatchUpdate={() => void handleBatchUpdate()}
      />
    </div>
  );
}

export default ServersPage;
