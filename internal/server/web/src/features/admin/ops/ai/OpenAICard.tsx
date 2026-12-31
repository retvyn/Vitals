import { Loader2, PlugZap } from "lucide-react";
import { CliOutputPanel } from "@/components/canvas";
import { SensitiveInput } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import type { Locale } from "@/lib/types";
import { EditorialSectionGrid, OpsFieldRow, OpsNotice, OpsSwitchRow, bi } from "../ops-shared";
import { ModelPicker } from "./ModelPicker";
import type { AIProviderDraft, ProviderStatus } from "./ai-model";

export interface AIConnectivityState {
  phase: "running" | "ok" | "error";
  latencyMs?: number;
  detail?: string;
}

export function AIProviderStatusBadge({
  status,
  locale,
}: {
  status: ProviderStatus;
  locale: Locale;
}) {
  if (status === "verified") {
    return <Badge variant="terminal">✓ {bi(locale, "已验证", "Verified")}</Badge>;
  }
  if (status === "unverified") {
    return <span className="text-xs text-foreground">{bi(locale, "已配置", "Configured")}</span>;
  }
  return (
    <span className="text-xs text-muted-foreground">{bi(locale, "未配置", "Not configured")}</span>
  );
}

export function AIConnectivityPanel({
  providerKey,
  endpoint,
  model,
  state,
  locale,
}: {
  providerKey: string;
  endpoint: string;
  model: string;
  state: AIConnectivityState;
  locale: Locale;
}) {
  const command = `test-provider ${providerKey} --model=${model.trim() || "default"}`;
  const target = endpoint.trim() || "https://api.openai.com/v1";

  if (state.phase === "error") {
    return (
      <div
        role="status"
        className="overflow-hidden rounded-[6px] bg-card text-foreground shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
          <span className="text-[12px] font-medium text-foreground">
            {bi(locale, "连通性测试", "Connectivity Test")}
          </span>
          <span className="font-mono text-[11px] text-destructive">
            {bi(locale, "失败", "Failed")}
          </span>
        </div>
        <div className="space-y-1.5 p-4 font-mono text-[12px] leading-[1.6]">
          <div className="min-w-0 break-all text-muted-foreground">{command}</div>
          <div className="min-w-0 break-all text-destructive">
            {state.detail || bi(locale, "连通性测试失败", "Connectivity test failed")}
          </div>
        </div>
      </div>
    );
  }

  return (
    <CliOutputPanel
      title={bi(locale, "连通性测试", "Connectivity Test")}
      caption={
        state.phase === "ok" && state.latencyMs !== undefined
          ? `${state.latencyMs}ms`
          : bi(locale, "探测中", "Probing")
      }
      lines={[
        { kind: "cmd", text: command },
        state.phase === "running"
          ? {
              kind: "meta",
              text: bi(locale, `正在连接 ${target}…`, `Connecting to ${target}…`),
            }
          : {
              kind: "ok",
              text: bi(
                locale,
                `连通性验证通过 (${state.latencyMs ?? 0}ms) — ${target}`,
                `Connection verified (${state.latencyMs ?? 0}ms) — ${target}`
              ),
            },
      ]}
    />
  );
}

export interface OpenAICardProps {
  openai: AIProviderDraft;
  disabled: boolean;
  testing: boolean;
  fetchingModels: boolean;
  testState?: AIConnectivityState | null;
  onPatch: (patch: Partial<AIProviderDraft>) => void;
  onFetchModels: () => void;
  onTest: () => void;
}

export function OpenAICard({
  openai,
  disabled,
  testing,
  fetchingModels,
  testState,
  onPatch,
  onFetchModels,
  onTest,
}: OpenAICardProps) {
  const { locale, t } = useI18n();

  return (
    <EditorialSectionGrid
      title={t("admin.ai.openaiSection")}
      badge={
        openai.status === "verified" ? (
          <AIProviderStatusBadge status={openai.status} locale={locale} />
        ) : undefined
      }
      description={bi(
        locale,
        "配置官方或代理端点、密钥与默认模型，支持在线拉取模型列表。",
        "Configure OpenAI or proxy endpoint, API key, and default model."
      )}
      asideAction={
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onTest}>
          {testing ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <PlugZap className="size-3.5" />
          )}
          <span>{testing ? t("common.testing") : t("admin.ai.testConnection")}</span>
        </Button>
      }
      afterCard={
        <div className="space-y-3">
          {openai.allowPrivateBaseURL ? (
            <OpsNotice title={bi(locale, "已允许内网地址访问", "Private / LAN egress enabled")}>
              {bi(
                locale,
                "请确保 Base URL 仅指向受信任的内部模型网关。",
                "Ensure Base URL points only to a trusted internal gateway."
              )}
            </OpsNotice>
          ) : null}
          {testState ? (
            <AIConnectivityPanel
              providerKey="openai"
              endpoint={openai.baseURL}
              model={openai.model}
              state={testState}
              locale={locale}
            />
          ) : null}
        </div>
      }
    >
      <OpsFieldRow label={t("admin.ai.baseUrl")} htmlFor="ai-openai-base-url">
        <Input
          id="ai-openai-base-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={openai.baseURL}
          disabled={disabled}
          placeholder="https://api.openai.com/v1"
          className="font-mono text-xs"
          onChange={(e) => onPatch({ baseURL: e.target.value })}
        />
      </OpsFieldRow>

      <OpsFieldRow label={t("admin.ai.apiKey")} htmlFor="ai-openai-api-key">
        <SensitiveInput
          id="ai-openai-api-key"
          value={openai.apiKey}
          isSet={openai.keyConfigured}
          disabled={disabled}
          placeholder={openai.keyConfigured ? undefined : "sk-…"}
          onChange={(val) => onPatch({ apiKey: val })}
        />
      </OpsFieldRow>

      <OpsFieldRow label={t("admin.ai.model")} htmlFor="ai-openai-model">
        <ModelPicker
          id="ai-openai-model"
          value={openai.model}
          models={openai.models}
          fetching={fetchingModels}
          disabled={disabled}
          placeholder="gpt-5.2"
          onChange={(val) => onPatch({ model: val })}
          onFetchModels={onFetchModels}
        />
      </OpsFieldRow>

      <OpsSwitchRow
        label={t("admin.ai.allowPrivate")}
        htmlFor="ai-openai-allow-private"
        hint={bi(
          locale,
          "默认阻止私有网络与本机地址。",
          "Private and local network addresses are blocked by default."
        )}
      >
        <Switch
          id="ai-openai-allow-private"
          checked={openai.allowPrivateBaseURL}
          disabled={disabled}
          onCheckedChange={(checked) => onPatch({ allowPrivateBaseURL: Boolean(checked) })}
        />
      </OpsSwitchRow>
    </EditorialSectionGrid>
  );
}
