import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Plus } from "lucide-react";
import { toast } from "sonner";
import { DataTable, PageHeader, SaveBar } from "@/components/shared";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Button } from "@/components/ui/button";
import type { ProbesPageProps } from "@/features/admin/page-contracts";
import { syncAdminQueryParams } from "@/features/admin/shell/admin-nav";
import { useDirtySync, useDraftSync } from "@/features/admin/use-draft-sync";
import { AdminApiError } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { TestCatalogItem } from "@/lib/types";
import { ProbeEditorSheet } from "./ProbeEditorSheet";
import { ProbesToolbar, type ProbeProtocolFilter } from "./ProbesToolbar";
import { buildProbeColumns, type ProbeTableRow } from "./probe-columns";
import {
  countMatchedNodes,
  formatProbeEndpoint,
  normalizeCatalog,
  resolveProbeType,
  serializeCatalog,
  type ProbeDraftRow,
} from "./probe-utils";

function readInitialProbesQuery(): { proto: ProbeProtocolFilter; q: string } {
  if (typeof window === "undefined") return { proto: "all", q: "" };
  try {
    const params = new URLSearchParams(window.location.search);
    const rawProto = (params.get("proto") || "").trim().toLowerCase();
    const proto: ProbeProtocolFilter = rawProto === "icmp" || rawProto === "tcp" ? rawProto : "all";
    return { proto, q: params.get("q")?.trim() || "" };
  } catch {
    return { proto: "all", q: "" };
  }
}

export function ProbesPage({
  testCatalog,
  groupTree,
  nodes,
  saving,
  onSave,
  onDirtyChange,
}: ProbesPageProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";

  const incomingCatalog = useMemo(() => normalizeCatalog(testCatalog), [testCatalog]);
  const incomingSignature = useMemo(() => serializeCatalog(incomingCatalog), [incomingCatalog]);

  const uidSeqRef = useRef(0);
  const wrapCatalog = useCallback(
    (items: TestCatalogItem[]): ProbeDraftRow[] =>
      items.map((item) => {
        uidSeqRef.current += 1;
        return { uid: `probe-${uidSeqRef.current}`, item };
      }),
    []
  );

  const [initialQuery] = useState(readInitialProbesQuery);
  const [drafts, setDrafts] = useState<ProbeDraftRow[]>(() =>
    incomingCatalog.map((item, idx) => ({ uid: `probe-init-${idx}`, item }))
  );
  const [protocolFilter, setProtocolFilter] = useState<ProbeProtocolFilter>(initialQuery.proto);
  const [search, setSearch] = useState(initialQuery.q);

  useEffect(() => {
    syncAdminQueryParams({
      proto: protocolFilter === "all" ? null : protocolFilter,
      q: search.trim() || null,
    });
  }, [protocolFilter, search]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProbeDraftRow | null>(null);
  const [localSaving, setLocalSaving] = useState(false);

  const draftSignature = useMemo(() => serializeCatalog(drafts.map((d) => d.item)), [drafts]);
  const isBusy = saving || localSaving;

  const resetDraftToSource = useCallback(() => {
    setDrafts(wrapCatalog(incomingCatalog));
    setSheetOpen(false);
    setEditingUid(null);
  }, [incomingCatalog, wrapCatalog]);

  const { isDirty, sourceConflict, absorb, discard } = useDraftSync({
    draftSignature,
    sourceSignature: incomingSignature,
    isBusy: isBusy || sheetOpen || pendingDelete !== null,
    onReset: resetDraftToSource,
    conflictMode: "block",
  });

  useDirtySync(onDirtyChange, isDirty);

  const editingDraft = useMemo(
    () => (editingUid ? (drafts.find((d) => d.uid === editingUid) ?? null) : null),
    [drafts, editingUid]
  );

  const enrichedDrafts = useMemo<ProbeTableRow[]>(
    () =>
      drafts.map((draft) => ({
        ...draft,
        match: countMatchedNodes(draft.item, nodes),
      })),
    [drafts, nodes]
  );

  const probeStats = useMemo(() => {
    let icmp = 0;
    let tcp = 0;
    let undelivered = 0;
    for (const draft of enrichedDrafts) {
      if (resolveProbeType(draft.item) === "tcp") tcp += 1;
      else icmp += 1;
      if (!draft.item.scope && draft.match.manual === 0) {
        undelivered += 1;
      }
    }
    return { total: enrichedDrafts.length, icmp, tcp, undelivered };
  }, [enrichedDrafts]);

  const filteredDrafts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return enrichedDrafts.filter((draft) => {
      const proto = resolveProbeType(draft.item);
      if (protocolFilter !== "all" && proto !== protocolFilter) return false;
      if (!query) return true;
      const haystack =
        `${draft.item.name || ""} ${draft.item.host || ""} ${formatProbeEndpoint(draft.item)} ${proto}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [enrichedDrafts, protocolFilter, search]);

  const openEditor = useCallback(
    (draft?: ProbeDraftRow) => {
      if (isBusy) return;
      setEditingUid(draft ? draft.uid : null);
      setSheetOpen(true);
    },
    [isBusy]
  );

  const handleSubmitProbe = (item: TestCatalogItem, targetUid: string | null) => {
    setDrafts((curr) => {
      if (!targetUid) {
        uidSeqRef.current += 1;
        return [...curr, { uid: `probe-${uidSeqRef.current}`, item }];
      }
      return curr.map((d) => (d.uid === targetUid ? { ...d, item } : d));
    });
    if (!targetUid && protocolFilter !== "all" && resolveProbeType(item) !== protocolFilter) {
      setProtocolFilter("all");
    }
    setSheetOpen(false);
    setEditingUid(null);
  };

  const handleRemoveProbe = (uid: string) => {
    setDrafts((curr) => curr.filter((d) => d.uid !== uid));
    if (editingUid === uid) {
      setSheetOpen(false);
      setEditingUid(null);
    }
    setPendingDelete(null);
  };

  const handleDiscard = () => {
    discard();
    toast.info(isEn ? "Reverted to saved probe catalog." : "已恢复为服务端当前探测配置。");
  };

  const handleSave = async () => {
    if (isBusy) return;
    if (sourceConflict) {
      toast.warning(
        isEn
          ? "Probe catalog changed elsewhere. Discard local edits and retry."
          : "服务端探测目录已在别处更新，请放弃本地修改后重试。"
      );
      return;
    }
    const payload = normalizeCatalog(drafts.map((d) => d.item));
    setLocalSaving(true);
    try {
      const saved = await onSave(payload);
      const canonical = normalizeCatalog(saved.test_catalog || payload);
      setDrafts(wrapCatalog(canonical));
      absorb(serializeCatalog(canonical));
      toast.success(isEn ? "Probe catalog saved" : "探测目标配置已保存");
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(
          getErrorMessage(error, isEn ? "Failed to save probes" : "保存探测目标配置失败")
        );
      }
    } finally {
      setLocalSaving(false);
    }
  };

  const tableMeta = useMemo(() => ({ totalNodes: nodes.length }), [nodes.length]);

  const columns = useMemo(
    () =>
      buildProbeColumns({
        locale,
        t,
        disabled: isBusy,
        onEdit: openEditor,
        onRequestDelete: setPendingDelete,
      }),
    [isBusy, locale, openEditor, t]
  );

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-4">
      <PageHeader
        className="pb-1"
        title={t("admin.probes.title")}
        actions={
          <Button
            type="button"
            size="sm"
            disabled={isBusy}
            onClick={() => openEditor()}
            className="gap-1.5"
          >
            <Plus className="size-3.5" />
            <span>{t("admin.probes.addProbe")}</span>
          </Button>
        }
      />

      {sourceConflict ? (
        <Alert>
          <AlertTriangle className="size-4 text-foreground" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              {isEn
                ? "Probe catalog was updated elsewhere while you were editing. Discard to resync."
                : "服务端探测目录已在别处更新，为避免覆盖请先放弃本地修改。"}
            </span>
            <Button type="button" variant="outline" size="xs" onClick={handleDiscard}>
              {t("common.discard")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {probeStats.undelivered > 0 ? (
        <Alert>
          <AlertTriangle className="size-4 text-foreground" />
          <AlertTitle>
            {isEn
              ? `${probeStats.undelivered} ${probeStats.undelivered === 1 ? "probe is" : "probes are"} not assigned to any node`
              : `${probeStats.undelivered} 个探测目标未下发到任何节点`}
          </AlertTitle>
          <AlertDescription className="text-xs">
            {isEn
              ? "Edit a target and set Auto-Assign Scope to All Nodes or Selected Scope to start collecting latency samples."
              : "编辑目标并配置「自动下发范围」即可开始采集探测延迟。"}
          </AlertDescription>
        </Alert>
      ) : null}

      <DataTable
        columns={columns}
        data={filteredDrafts}
        tableMeta={tableMeta}
        getRowId={(row) => row.uid}
        showSearch={false}
        enableSorting
        enablePagination={filteredDrafts.length > 20}
        paginationResetKey={`${protocolFilter}\0${search.trim()}`}
        onRowClick={(draft) => openEditor(draft)}
        filterSlot={
          <ProbesToolbar
            protocolFilter={protocolFilter}
            onProtocolFilterChange={setProtocolFilter}
            totalCount={probeStats.total}
            icmpCount={probeStats.icmp}
            tcpCount={probeStats.tcp}
            search={search}
            onSearchChange={setSearch}
          />
        }
        emptyTitle={drafts.length === 0 ? t("admin.probes.empty") : t("public.card.noMatch")}
        emptyDescription={
          drafts.length === 0
            ? isEn
              ? "Add ICMP or TCP probe targets to collect latency and packet loss telemetry across your fleet."
              : "添加 ICMP 或 TCP 探测目标后，Agent 将按配置周期采集延迟与丢包数据。"
            : undefined
        }
        emptyAction={
          drafts.length === 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => openEditor()}
              className="gap-1.5"
            >
              <Plus className="size-3.5" />
              <span>{t("admin.probes.addProbe")}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setProtocolFilter("all");
                setSearch("");
              }}
            >
              {t("public.card.clearFilters")}
            </Button>
          )
        }
      />

      <SaveBar
        dirty={isDirty}
        saving={isBusy}
        disabled={sourceConflict}
        onSave={handleSave}
        onDiscard={handleDiscard}
      />

      <ProbeEditorSheet
        open={sheetOpen}
        editingDraft={editingDraft}
        nodes={nodes}
        groupTree={groupTree}
        disabled={isBusy}
        onClose={() => {
          setSheetOpen(false);
          setEditingUid(null);
        }}
        onSubmit={handleSubmitProbe}
        onDelete={handleRemoveProbe}
      />

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isEn ? "Delete probe target?" : "确认删除探测目标？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete
                ? isEn
                  ? `Remove "${pendingDelete.item.name}"? Click Save to apply changes.`
                  : `将移除「${pendingDelete.item.name}」，点击保存后生效。`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDelete) handleRemoveProbe(pendingDelete.uid);
              }}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default ProbesPage;
