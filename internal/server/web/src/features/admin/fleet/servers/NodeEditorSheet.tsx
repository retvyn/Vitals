import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AdminApiError } from "@/lib/api";
import { getErrorMessage, resolveNodeId } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type {
  AgentUpdateInfo,
  NodeDeleteResponse,
  NodeProfilePayload,
  NodeView,
  SettingsView,
} from "@/lib/types";
import { NodeDossierFooter, NodeDossierHeader } from "./NodeDossierChrome";
import { NodeHardwareTab } from "./NodeHardwareTab";
import { NodeIdentityTab } from "./NodeIdentityTab";
import { NodeProbesTab } from "./NodeProbesTab";
import { NodeQuotaSection } from "./NodeQuotaSection";
import { NodeUpdateDangerTab } from "./NodeUpdateDangerTab";
import {
  buildNodeFormState,
  buildNodeProfilePayload,
  localizeAgentUpdateMessage,
  serializeNodeFormState,
  type GroupCatalogEntry,
  type NodeFormState,
} from "./node-form-utils";

export interface NodeEditorSheetProps {
  node: NodeView | null;
  settings: SettingsView | null;
  groupCatalog: GroupCatalogEntry[];
  cachedUpdateInfo: AgentUpdateInfo | null;
  onClose: () => void;
  onSaveNode: (nodeID: string, payload: NodeProfilePayload) => Promise<void>;
  onDeleteNode: (nodeID: string) => Promise<NodeDeleteResponse>;
  onCheckAgentUpdate: (nodeID: string) => Promise<AgentUpdateInfo>;
  onTriggerAgentUpdate: (nodeID: string) => Promise<{ status: string; target_version?: string }>;
  onUpdateInfoChange: (nodeID: string, info: AgentUpdateInfo) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export function NodeEditorSheet(props: NodeEditorSheetProps) {
  const { node, onClose, onDirtyChange } = props;
  const open = Boolean(node);
  const nodeKey = node ? resolveNodeId(node) : "closed";

  useEffect(() => {
    if (!open) onDirtyChange(false);
  }, [onDirtyChange, open]);

  return (
    <Sheet open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <SheetContent
        side="center"
        className="flex h-[min(86vh,800px)] flex-col gap-0 bg-background p-0 sm:max-w-[760px]"
      >
        {node ? <NodeEditorSheetBody key={nodeKey} {...props} node={node} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function NodeEditorSheetBody({
  node,
  settings,
  groupCatalog,
  cachedUpdateInfo,
  onClose,
  onSaveNode,
  onDeleteNode,
  onCheckAgentUpdate,
  onTriggerAgentUpdate,
  onUpdateInfoChange,
  onDirtyChange,
}: Omit<NodeEditorSheetProps, "node"> & { node: NodeView }) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";
  const catalog = useMemo(() => settings?.test_catalog || [], [settings?.test_catalog]);
  const catalogLoaded = settings !== null;
  const nodeId = resolveNodeId(node);

  const incomingForm = useMemo(() => buildNodeFormState(node, catalog), [node, catalog]);
  const incomingSig = useMemo(() => serializeNodeFormState(incomingForm), [incomingForm]);

  const [form, setForm] = useState<NodeFormState>(() => incomingForm);
  const [baselineSig, setBaselineSig] = useState<string>(() => incomingSig);
  const [activeTab, setActiveTab] = useState("identity");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [triggeringUpdate, setTriggeringUpdate] = useState(false);
  const [localUpdateInfo, setLocalUpdateInfo] = useState<AgentUpdateInfo | null>(
    () => cachedUpdateInfo
  );
  const reqSeqRef = useRef(0);

  const currentSig = useMemo(() => serializeNodeFormState(form), [form]);
  const isDirty = currentSig !== baselineSig;
  const sourceConflict = isDirty && incomingSig !== baselineSig;
  const busy = saving || deleting || checkingUpdate || triggeringUpdate;

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const handlePatch = <K extends keyof NodeFormState>(key: K, value: NodeFormState[K]) => {
    if (busy || sourceConflict) return;
    setForm((curr) => ({ ...curr, [key]: value }));
  };

  const handleReloadLatest = () => {
    setForm(incomingForm);
    setBaselineSig(incomingSig);
    toast.info(isEn ? "Reloaded latest node profile." : "已重新加载最新节点配置。");
  };

  const handleSave = async () => {
    if (busy || sourceConflict) return;
    let payload: NodeProfilePayload;
    try {
      payload = buildNodeProfilePayload(form, catalog, catalogLoaded, locale);
    } catch (error) {
      toast.error(getErrorMessage(error, isEn ? "Invalid form input" : "表单校验失败"));
      return;
    }
    setSaving(true);
    try {
      await onSaveNode(nodeId, payload);
      setBaselineSig(currentSig);
      onDirtyChange(false);
      toast.success(isEn ? "Node profile saved" : "节点配置已保存并下发");
      onClose();
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, isEn ? "Failed to save node" : "保存节点配置失败"));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCheckUpdate = async () => {
    if (busy) return;
    const seq = ++reqSeqRef.current;
    setCheckingUpdate(true);
    try {
      const info = await onCheckAgentUpdate(nodeId);
      if (reqSeqRef.current !== seq) return;
      setLocalUpdateInfo(info);
      onUpdateInfoChange(nodeId, info);
      if (info.supported === false) {
        toast.error(localizeAgentUpdateMessage(info.message, isEn, true));
      } else {
        toast.success(
          info.available && info.latest_version
            ? isEn
              ? `Update available: ${info.latest_version}`
              : `检测到新版本 ${info.latest_version}`
            : isEn
              ? "Agent is already up to date"
              : "当前 Agent 已是最新版本"
        );
      }
    } catch (error) {
      if (reqSeqRef.current === seq && !(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, isEn ? "Update check failed" : "检查更新失败"));
      }
    } finally {
      if (reqSeqRef.current === seq) setCheckingUpdate(false);
    }
  };

  const handleTriggerUpdate = async () => {
    if (busy) return;
    const seq = ++reqSeqRef.current;
    setTriggeringUpdate(true);
    try {
      const res = await onTriggerAgentUpdate(nodeId);
      if (reqSeqRef.current !== seq) return;
      toast.success(
        res.status === "up_to_date"
          ? isEn
            ? "Agent is already up to date"
            : "当前 Agent 已是最新版本"
          : isEn
            ? `Update dispatched (${res.target_version || "latest"})`
            : `Agent 更新已下发（目标版本 ${res.target_version || "latest"}）`
      );
      const nextInfo: AgentUpdateInfo = {
        current_version: node.stats.agent_version || "",
        latest_version: res.target_version || localUpdateInfo?.latest_version,
        available: res.status !== "up_to_date",
        supported: true,
        mode: localUpdateInfo?.mode || node.agent_update_mode || "binary",
      };
      setLocalUpdateInfo(nextInfo);
      onUpdateInfoChange(nodeId, nextInfo);
    } catch (error) {
      if (reqSeqRef.current === seq && !(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, isEn ? "Failed to trigger update" : "下发更新失败"));
      }
    } finally {
      if (reqSeqRef.current === seq) setTriggeringUpdate(false);
    }
  };

  const handleDelete = async () => {
    if (busy) return;
    setDeleting(true);
    try {
      const res = await onDeleteNode(nodeId);
      if (res.history_error) {
        toast.warning(
          isEn
            ? `Node deleted (history error: ${res.history_error})`
            : `节点已删除，但历史清理异常：${res.history_error}`
        );
      } else {
        toast.success(isEn ? "Node deleted" : "节点已删除");
      }
      onDirtyChange(false);
      onClose();
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, isEn ? "Failed to delete node" : "删除节点失败"));
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <NodeDossierHeader node={node} />

      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <div className="border-b border-border bg-card px-6">
          <TabsList
            variant="line"
            className="h-10 w-full justify-start gap-3 overflow-x-auto border-b-0 p-0"
          >
            <TabsTrigger value="identity" className="flex-none px-1 text-xs font-normal">
              {isEn ? "Identity" : "基础"}
            </TabsTrigger>
            <TabsTrigger value="hardware" className="flex-none px-1 text-xs font-normal">
              {isEn ? "Hardware" : "硬件计费"}
            </TabsTrigger>
            <TabsTrigger value="quota" className="flex-none px-1 text-xs font-normal">
              {isEn ? "Quota" : "流量配额"}
            </TabsTrigger>
            <TabsTrigger value="probes" className="flex-none px-1 text-xs font-normal">
              {isEn ? "Probes" : "探测任务"}
            </TabsTrigger>
            <TabsTrigger value="update" className="flex-none px-1 text-xs font-normal">
              {isEn ? "Agent & Danger" : "升级删除"}
            </TabsTrigger>
          </TabsList>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 p-6">
            {sourceConflict ? (
              <Alert>
                <AlertTriangle className="size-4 text-foreground" />
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    {isEn
                      ? "Node was updated remotely while editing. Reload before saving."
                      : "编辑期间服务端节点配置已变更，请先重新加载最新配置。"}
                  </span>
                  <Button type="button" variant="outline" size="xs" onClick={handleReloadLatest}>
                    {isEn ? "Reload latest" : "重新加载"}
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}

            <TabsContent value="identity" className="mt-0">
              <NodeIdentityTab
                node={node}
                form={form}
                groupCatalog={groupCatalog}
                disabled={busy || sourceConflict}
                onPatch={handlePatch}
              />
            </TabsContent>
            <TabsContent value="hardware" className="mt-0">
              <NodeHardwareTab
                node={node}
                form={form}
                disabled={busy || sourceConflict}
                onPatch={handlePatch}
              />
            </TabsContent>
            <TabsContent value="quota" className="mt-0">
              <NodeQuotaSection
                node={node}
                form={form}
                disabled={busy || sourceConflict}
                onPatch={handlePatch}
              />
            </TabsContent>
            <TabsContent value="probes" className="mt-0">
              <NodeProbesTab
                node={node}
                form={form}
                catalog={catalog}
                catalogLoaded={catalogLoaded}
                disabled={busy || sourceConflict}
                onPatch={handlePatch}
              />
            </TabsContent>
            <TabsContent value="update" className="mt-0">
              <NodeUpdateDangerTab
                node={node}
                settings={settings}
                updateInfo={localUpdateInfo ?? cachedUpdateInfo}
                checkingUpdate={checkingUpdate}
                triggeringUpdate={triggeringUpdate}
                deleting={deleting}
                disabled={busy}
                onCheckUpdate={handleCheckUpdate}
                onTriggerUpdate={handleTriggerUpdate}
                onDelete={handleDelete}
              />
            </TabsContent>
          </div>
        </ScrollArea>
      </Tabs>

      <NodeDossierFooter
        isDirty={isDirty}
        busy={busy}
        saving={saving}
        sourceConflict={sourceConflict}
        onDiscardOrClose={() => {
          onDirtyChange(false);
          onClose();
        }}
        onSave={() => void handleSave()}
      />
    </>
  );
}
