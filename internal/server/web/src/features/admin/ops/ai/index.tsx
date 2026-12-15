import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PageHeader, SaveBar } from "@/components/shared";
import type { AIPageProps } from "@/features/admin/page-contracts";
import { AdminApiError } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useDirtySync, useDraftSync } from "@/features/admin/use-draft-sync";
import { EditorialBandStack, bi } from "../ops-shared";
import { AIProviderSheet } from "./AIProviderSheet";
import { AIRoutingSection } from "./AIRoutingSection";
import { CompatibleProvidersTable } from "./CompatibleProvidersTable";
import { OpenAICard, type AIConnectivityState } from "./OpenAICard";
import {
  MAX_AI_PROMPT_LENGTH,
  aiDraftSignature,
  buildAISettingsPayload,
  createCompatibleProviderDraft,
  makeAIDraft,
  providerEndpointEditNeedsSave,
  toProviderTestConfig,
  type AIDraftBundle,
  type AIProviderDraft,
} from "./ai-model";

export const AIPage = memo(function AIPage({
  settings,
  saving: externalSaving,
  onSave,
  onTestProvider,
  onFetchModels,
  onDirtyChange,
}: AIPageProps) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<AIDraftBundle>(() => makeAIDraft(settings));
  const [editingProvider, setEditingProvider] = useState<AIProviderDraft | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [testingOpenAI, setTestingOpenAI] = useState(false);
  const [fetchingOpenAIModels, setFetchingOpenAIModels] = useState(false);
  const [openAITestState, setOpenAITestState] = useState<AIConnectivityState | null>(null);
  const openaiAbortRef = useRef<AbortController | null>(null);

  const abortOpenAI = () => {
    if (openaiAbortRef.current) {
      openaiAbortRef.current.abort();
      openaiAbortRef.current = null;
    }
  };

  useEffect(() => () => abortOpenAI(), []);

  const isBusy = isSaving || externalSaving || testingOpenAI || fetchingOpenAIModels;
  const settingsLoaded = settings !== null;
  const sourceSig = useMemo(() => aiDraftSignature(makeAIDraft(settings)), [settings]);
  const draftSig = useMemo(() => aiDraftSignature(draft), [draft]);

  const resetDraft = useCallback(() => {
    abortOpenAI();
    setDraft(makeAIDraft(settings));
    setEditingProvider(null);
    setOpenAITestState(null);
  }, [settings]);

  const { isDirty, absorb, discard } = useDraftSync({
    draftSignature: draftSig,
    sourceSignature: sourceSig,
    isBusy: isBusy || editingProvider !== null,
    onReset: resetDraft,
    conflictMessage: bi(
      locale,
      "服务端 AI 配置已更新，当前未保存修改已保留。",
      "Server AI settings updated remotely; your unsaved edits were preserved."
    ),
  });

  useDirtySync(onDirtyChange, isDirty);

  const savedCompatibleIDs = useMemo(
    () => new Set((settings?.ai_settings?.openai_compatibles ?? []).map((x) => x.id || "")),
    [settings]
  );

  const commandOptions = useMemo(
    () => [
      {
        value: "openai",
        label: "OpenAI",
        configured: Boolean(draft.openai.apiKey.trim()) || draft.openai.keyConfigured,
      },
      ...draft.compatibles.map((item) => ({
        value: `openai_compatible:${item.id}`,
        label: item.name || item.id,
        configured: Boolean(item.apiKey.trim()) || item.keyConfigured,
      })),
    ],
    [draft.compatibles, draft.openai]
  );

  const patchOpenAI = (patch: Partial<AIProviderDraft>) => {
    setOpenAITestState(null);
    setDraft((cur) => {
      const next = { ...cur.openai, ...patch };
      const hasKey = Boolean(next.apiKey.trim()) || next.keyConfigured;
      return { ...cur, openai: { ...next, status: hasKey ? "unverified" : "unconfigured" } };
    });
  };

  const handleFetchOpenAIModels = async () => {
    if (isBusy) return;
    if (providerEndpointEditNeedsSave(draft.openai, settings, false)) {
      toast.warning(
        bi(
          locale,
          "修改 Base URL 或内网开关后请先保存，或填写新 API Key 再拉取模型。",
          "Save endpoint changes first, or provide a new API key to fetch models."
        )
      );
      return;
    }
    abortOpenAI();
    const controller = new AbortController();
    openaiAbortRef.current = controller;
    setFetchingOpenAIModels(true);
    try {
      const models = await onFetchModels(
        "openai",
        toProviderTestConfig(draft.openai),
        controller.signal
      );
      if (controller.signal.aborted) return;
      setDraft((cur) => ({
        ...cur,
        openai: { ...cur.openai, models, model: cur.openai.model.trim() || models[0] || "" },
      }));
      toast.success(
        bi(
          locale,
          `已获取 ${models.length} 个 OpenAI 模型`,
          `Fetched ${models.length} OpenAI model(s)`
        )
      );
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError"))
        return;
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(
          getErrorMessage(error, bi(locale, "获取模型列表失败", "Failed to fetch models"))
        );
      }
    } finally {
      if (openaiAbortRef.current === controller) openaiAbortRef.current = null;
      setFetchingOpenAIModels(false);
    }
  };

  const handleTestOpenAI = async () => {
    if (isBusy) return;
    if (providerEndpointEditNeedsSave(draft.openai, settings, true)) {
      toast.warning(
        bi(
          locale,
          "端点或模型有未保存修改，请先保存，或填写新 API Key 后再测试。",
          "Save endpoint/model edits first, or enter an API key to test directly."
        )
      );
      return;
    }
    abortOpenAI();
    const controller = new AbortController();
    openaiAbortRef.current = controller;
    const startedAt = performance.now();
    setTestingOpenAI(true);
    setOpenAITestState({ phase: "running" });
    try {
      await onTestProvider("openai", toProviderTestConfig(draft.openai), controller.signal);
      if (controller.signal.aborted) return;
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      setDraft((cur) => ({ ...cur, openai: { ...cur.openai, status: "verified" } }));
      setOpenAITestState({ phase: "ok", latencyMs });
      toast.success(bi(locale, "OpenAI 连通性验证通过", "OpenAI verified"));
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError"))
        return;
      const msg = getErrorMessage(error, bi(locale, "连通性测试失败", "Connectivity test failed"));
      setOpenAITestState({ phase: "error", detail: msg });
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(msg);
      }
    } finally {
      if (openaiAbortRef.current === controller) openaiAbortRef.current = null;
      setTestingOpenAI(false);
    }
  };

  const commitCompatible = (nextItem: AIProviderDraft) => {
    setDraft((cur) => {
      const idx = cur.compatibles.findIndex((c) => c.id === nextItem.id);
      const nextList =
        idx < 0
          ? [...cur.compatibles, nextItem]
          : cur.compatibles.map((c, i) => (i === idx ? nextItem : c));
      return { ...cur, compatibles: nextList };
    });
    setEditingProvider(null);
  };

  const removeCompatible = useCallback((id: string) => {
    setDraft((cur) => ({
      ...cur,
      compatibles: cur.compatibles.filter((c) => c.id !== id),
      commandProvider:
        cur.commandProvider === `openai_compatible:${id}` ? "openai" : cur.commandProvider,
    }));
    setEditingProvider((cur) => (cur?.id === id ? null : cur));
  }, []);

  const handleSave = async () => {
    if (isBusy || !settingsLoaded) return;
    if (Array.from(draft.prompt).length > MAX_AI_PROMPT_LENGTH) {
      toast.error(
        bi(
          locale,
          `系统提示词不能超过 ${MAX_AI_PROMPT_LENGTH} 字符。`,
          `System prompt cannot exceed ${MAX_AI_PROMPT_LENGTH} characters.`
        )
      );
      return;
    }
    const prevModels = new Map<string, string[]>([
      ["openai", draft.openai.models],
      ...draft.compatibles.map((c) => [c.id, c.models] as const),
    ]);
    const prevVerified = new Set<string>([
      ...(draft.openai.status === "verified" ? ["openai"] : []),
      ...draft.compatibles.filter((c) => c.status === "verified").map((c) => c.id),
    ]);

    setIsSaving(true);
    try {
      const saved = await onSave({ ai_settings: buildAISettingsPayload(draft) });
      const canonical = makeAIDraft(saved);
      canonical.openai.models = prevModels.get("openai") || [];
      if (prevVerified.has("openai") && canonical.openai.keyConfigured) {
        canonical.openai.status = "verified";
      }
      canonical.compatibles = canonical.compatibles.map((c) => ({
        ...c,
        models: prevModels.get(c.id) || [],
        status: prevVerified.has(c.id) && c.keyConfigured ? "verified" : c.status,
      }));
      setDraft(canonical);
      absorb(aiDraftSignature(canonical));
      toast.success(bi(locale, "运维助手配置已保存", "AI assistant settings saved"));
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(
          getErrorMessage(error, bi(locale, "保存 AI 配置失败", "Failed to save AI settings"))
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="w-full space-y-10 pb-8">
      <PageHeader
        title={bi(locale, "运维 AI", "AI Assistant")}
        description={t("admin.ai.subtitle")}
        className="border-b border-border pb-5"
      />

      <EditorialBandStack>
        <AIRoutingSection
          commandProvider={draft.commandProvider}
          commandOptions={commandOptions}
          prompt={draft.prompt}
          disabled={isBusy}
          onCommandProviderChange={(val) => setDraft((cur) => ({ ...cur, commandProvider: val }))}
          onPromptChange={(val) => setDraft((cur) => ({ ...cur, prompt: val }))}
        />

        <OpenAICard
          openai={draft.openai}
          disabled={isBusy}
          testing={testingOpenAI}
          fetchingModels={fetchingOpenAIModels}
          testState={openAITestState}
          onPatch={patchOpenAI}
          onFetchModels={() => void handleFetchOpenAIModels()}
          onTest={() => void handleTestOpenAI()}
        />

        <CompatibleProvidersTable
          providers={draft.compatibles}
          disabled={isBusy}
          onAdd={() => setEditingProvider(createCompatibleProviderDraft(locale))}
          onEdit={setEditingProvider}
          onDelete={removeCompatible}
        />
      </EditorialBandStack>

      <SaveBar
        dirty={isDirty}
        saving={isSaving || externalSaving}
        disabled={isBusy || !settingsLoaded}
        onSave={() => void handleSave()}
        onDiscard={discard}
      />

      {editingProvider ? (
        <AIProviderSheet
          key={editingProvider.id}
          open
          provider={editingProvider}
          isNew={!draft.compatibles.some((c) => c.id === editingProvider.id)}
          settings={settings}
          savedCompatibleIDs={savedCompatibleIDs}
          onTestProvider={onTestProvider}
          onFetchModels={onFetchModels}
          onDone={commitCompatible}
          onDelete={
            !draft.compatibles.some((c) => c.id === editingProvider.id)
              ? undefined
              : () => removeCompatible(editingProvider.id)
          }
          onClose={() => setEditingProvider(null)}
        />
      ) : null}
    </div>
  );
});

export default AIPage;
