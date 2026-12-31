import { useEffect, useRef, useState } from "react";
import { Loader2, PlugZap, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { SensitiveInput } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { AdminApiError } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { AIProviderConfig, SettingsView } from "@/lib/types";
import { FieldError, OpsNotice, SheetFieldLabel, bi } from "../ops-shared";
import { ModelPicker } from "./ModelPicker";
import { AIConnectivityPanel, AIProviderStatusBadge, type AIConnectivityState } from "./OpenAICard";
import {
  providerEndpointEditNeedsSave,
  toProviderRequestKey,
  toProviderTestConfig,
  type AIProviderDraft,
} from "./ai-model";

export interface AIProviderSheetProps {
  open: boolean;
  provider: AIProviderDraft;
  isNew: boolean;
  settings: SettingsView | null;
  savedCompatibleIDs: ReadonlySet<string>;
  onTestProvider: (
    provider: string,
    config: AIProviderConfig | null,
    signal?: AbortSignal
  ) => Promise<void>;
  onFetchModels: (
    provider: string,
    config: AIProviderConfig | null,
    signal?: AbortSignal
  ) => Promise<string[]>;
  onDone: (draft: AIProviderDraft) => void;
  onDelete?: () => void;
  onClose: () => void;
}

export function AIProviderSheet({
  open,
  provider,
  isNew,
  settings,
  savedCompatibleIDs,
  onTestProvider,
  onFetchModels,
  onDone,
  onDelete,
  onClose,
}: AIProviderSheetProps) {
  const { locale, t } = useI18n();
  const [form, setForm] = useState<AIProviderDraft>(() => ({
    ...provider,
    models: [...provider.models],
  }));
  const [nameError, setNameError] = useState("");
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testState, setTestState] = useState<AIConnectivityState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const abortActive = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  };

  useEffect(() => () => abortActive(), []);

  const busy = testing || fetchingModels;
  const providerKey = toProviderRequestKey(form, savedCompatibleIDs);

  const patchConnection = (patch: Partial<AIProviderDraft>) => {
    setTestState(null);
    setForm((cur) => {
      const next = { ...cur, ...patch };
      const hasKey = Boolean(next.apiKey.trim()) || next.keyConfigured;
      return { ...next, status: hasKey ? "unverified" : "unconfigured" };
    });
  };

  const handleClose = () => {
    abortActive();
    onClose();
  };

  const handleFetchModels = async () => {
    if (busy) return;
    if (providerEndpointEditNeedsSave(form, settings, false)) {
      toast.warning(
        bi(
          locale,
          "修改 Base URL 或内网开关后需先保存，或填写新 API Key 后再拉取模型。",
          "Save endpoint changes first, or provide an API key to fetch models with the new URL."
        )
      );
      return;
    }
    abortActive();
    const controller = new AbortController();
    abortRef.current = controller;
    setFetchingModels(true);
    try {
      const models = await onFetchModels(
        providerKey,
        toProviderTestConfig(form),
        controller.signal
      );
      if (controller.signal.aborted) return;
      setForm((cur) => ({
        ...cur,
        models,
        model: cur.model.trim() || models[0] || "",
      }));
      toast.success(
        bi(
          locale,
          `已获取 ${models.length} 个模型`,
          `Fetched ${models.length} ${models.length === 1 ? "model" : "models"}`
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
      if (abortRef.current === controller) abortRef.current = null;
      setFetchingModels(false);
    }
  };

  const handleTest = async () => {
    if (busy) return;
    if (providerEndpointEditNeedsSave(form, settings, true)) {
      toast.warning(
        bi(
          locale,
          "端点或模型有未保存修改，请先保存，或填写新 API Key 后再测试。",
          "Save endpoint/model edits first, or enter an API key to test unsaved changes directly."
        )
      );
      return;
    }
    abortActive();
    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = performance.now();
    setTesting(true);
    setTestState({ phase: "running" });
    try {
      await onTestProvider(providerKey, toProviderTestConfig(form), controller.signal);
      if (controller.signal.aborted) return;
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      setForm((cur) => ({ ...cur, status: "verified" }));
      setTestState({ phase: "ok", latencyMs });
      toast.success(
        bi(locale, `${form.name || "服务商"} 连通性验证通过`, `${form.name || "Provider"} verified`)
      );
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError"))
        return;
      const msg = getErrorMessage(error, bi(locale, "连通性测试失败", "Connectivity test failed"));
      setTestState({ phase: "error", detail: msg });
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(msg);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setTesting(false);
    }
  };

  const handleDone = () => {
    if (busy) return;
    if (!form.name.trim()) {
      setNameError(bi(locale, "请输入兼容接口名称。", "Provider name is required."));
      return;
    }
    abortActive();
    onDone({ ...form, name: form.name.trim() });
  };

  return (
    <Sheet open={open} onOpenChange={(next) => !next && handleClose()}>
      <SheetContent
        side="center"
        className="flex max-h-[min(86vh,760px)] flex-col gap-0 bg-background p-0 sm:max-w-[600px]"
      >
        <SheetHeader className="border-b border-border px-6 py-5">
          <SheetTitle className="flex flex-wrap items-center gap-2 font-heading text-[18px] leading-[1.3] font-medium tracking-[-0.02em]">
            <span>
              {isNew ? t("admin.ai.addProvider") : form.name || t("admin.ai.compatSection")}
            </span>
            {form.status === "verified" ? (
              <AIProviderStatusBadge status={form.status} locale={locale} />
            ) : null}
          </SheetTitle>
          <SheetDescription className="text-[13px] leading-[1.54]">
            {bi(
              locale,
              "配置 OpenAI Chat Completions 兼容端点（如 DeepSeek、OpenRouter、vLLM、Ollama）。",
              "Configure an OpenAI Chat Completions compatible endpoint (e.g. DeepSeek, OpenRouter, vLLM, Ollama)."
            )}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div className="space-y-1.5">
            <SheetFieldLabel htmlFor="ai-sheet-name" required>
              {t("admin.ai.providerName")}
            </SheetFieldLabel>
            <Input
              id="ai-sheet-name"
              value={form.name}
              disabled={busy}
              aria-invalid={Boolean(nameError) || undefined}
              placeholder={bi(
                locale,
                "例如：DeepSeek / 内网 vLLM",
                "e.g. DeepSeek / Internal vLLM"
              )}
              onChange={(e) => {
                setForm((cur) => ({ ...cur, name: e.target.value }));
                setNameError("");
              }}
            />
            <FieldError message={nameError} />
          </div>

          <div className="space-y-1.5">
            <SheetFieldLabel htmlFor="ai-sheet-base-url">{t("admin.ai.baseUrl")}</SheetFieldLabel>
            <Input
              id="ai-sheet-base-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={form.baseURL}
              disabled={busy}
              placeholder="https://api.deepseek.com/v1"
              className="font-mono text-xs"
              onChange={(e) => patchConnection({ baseURL: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <SheetFieldLabel htmlFor="ai-sheet-api-key">{t("admin.ai.apiKey")}</SheetFieldLabel>
            <SensitiveInput
              id="ai-sheet-api-key"
              value={form.apiKey}
              isSet={form.keyConfigured}
              disabled={busy}
              placeholder={form.keyConfigured ? undefined : "sk-…"}
              onChange={(val) => patchConnection({ apiKey: val })}
            />
          </div>

          <Separator />

          <div className="space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <SheetFieldLabel htmlFor="ai-sheet-allow-private">
                  {t("admin.ai.allowPrivate")}
                </SheetFieldLabel>
                <p className="text-[12px] text-muted-foreground">
                  {bi(
                    locale,
                    "默认阻止私有网络与本机地址。",
                    "Private and local network addresses are blocked by default."
                  )}
                </p>
              </div>
              <Switch
                id="ai-sheet-allow-private"
                checked={form.allowPrivateBaseURL}
                disabled={busy}
                onCheckedChange={(checked) =>
                  patchConnection({ allowPrivateBaseURL: Boolean(checked) })
                }
              />
            </div>

            {form.allowPrivateBaseURL ? (
              <OpsNotice title={bi(locale, "已允许内网地址访问", "Private / LAN egress enabled")}>
                {bi(
                  locale,
                  "请确保 Base URL 仅指向受信任的内部模型服务。",
                  "Only point Base URL to trusted internal services."
                )}
              </OpsNotice>
            ) : null}
          </div>

          <Separator />

          <div className="space-y-1.5">
            <SheetFieldLabel htmlFor="ai-sheet-model">{t("admin.ai.model")}</SheetFieldLabel>
            <ModelPicker
              id="ai-sheet-model"
              value={form.model}
              models={form.models}
              fetching={fetchingModels}
              disabled={busy}
              placeholder="deepseek-chat"
              onChange={(val) => patchConnection({ model: val })}
              onFetchModels={() => void handleFetchModels()}
            />
          </div>

          {testState ? (
            <AIConnectivityPanel
              providerKey={providerKey}
              endpoint={form.baseURL}
              model={form.model}
              state={testState}
              locale={locale}
            />
          ) : null}
        </div>

        <SheetFooter className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border bg-background/60 px-6 py-3.5">
          {!isNew && onDelete ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 className="size-3.5" />
              <span>{t("common.delete")}</span>
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleClose}>
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void handleTest()}
            >
              {testing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <PlugZap className="size-3.5" />
              )}
              <span>{testing ? t("common.testing") : t("admin.ai.testConnection")}</span>
            </Button>
            <Button type="button" size="sm" disabled={busy} onClick={handleDone}>
              {isNew
                ? bi(locale, "添加服务商", "Add Provider")
                : bi(locale, "保存服务商", "Save Provider")}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
