import type { AIProviderConfig, AISettings, Locale, SettingsView } from "@/lib/types";
import { generatePrefixedID } from "@/lib/utils";
import { bi } from "../ops-shared";

export const MAX_AI_PROMPT_LENGTH = 2000;

export type ProviderStatus = "unconfigured" | "unverified" | "verified";

export interface AIProviderDraft {
  id: string;
  name: string;
  provider: "openai" | "openai_compatible";
  apiKey: string;
  baseURL: string;
  model: string;
  allowPrivateBaseURL: boolean;
  models: string[];
  keyConfigured: boolean;
  status: ProviderStatus;
}

export interface AIDraftBundle {
  commandProvider: string;
  prompt: string;
  openai: AIProviderDraft;
  compatibles: AIProviderDraft[];
}

export function resolveProviderStatus(cfg?: AIProviderConfig): ProviderStatus {
  return cfg?.api_key_set ? "unverified" : "unconfigured";
}

export function makeAIDraft(settings: SettingsView | null): AIDraftBundle {
  const ai = settings?.ai_settings;
  const openaiCfg = ai?.openai;
  const openai: AIProviderDraft = {
    id: "openai",
    name: "OpenAI",
    provider: "openai",
    apiKey: "",
    baseURL: openaiCfg?.base_url || "",
    model: openaiCfg?.model || "",
    allowPrivateBaseURL: Boolean(openaiCfg?.allow_private_base_url),
    models: [],
    keyConfigured: Boolean(openaiCfg?.api_key_set),
    status: resolveProviderStatus(openaiCfg),
  };

  const compatibles: AIProviderDraft[] = (ai?.openai_compatibles ?? []).map((item, idx) => ({
    id: item.id || `compat_${idx + 1}`,
    name: item.name || `Compatible ${idx + 1}`,
    provider: "openai_compatible",
    apiKey: "",
    baseURL: item.base_url || "",
    model: item.model || "",
    allowPrivateBaseURL: Boolean(item.allow_private_base_url),
    models: [],
    keyConfigured: Boolean(item.api_key_set),
    status: resolveProviderStatus(item),
  }));

  const validValues = new Set<string>([
    "openai",
    ...compatibles.map((c) => `openai_compatible:${c.id}`),
  ]);
  const rawSelected = ai?.command_provider || "openai";
  const commandProvider = validValues.has(rawSelected) ? rawSelected : "openai";

  return {
    commandProvider,
    prompt: ai?.prompt || "",
    openai,
    compatibles,
  };
}

export function createCompatibleProviderDraft(locale: Locale): AIProviderDraft {
  return {
    id: generatePrefixedID("ai_"),
    name: bi(locale, "新兼容服务商", "New Compatible Provider"),
    provider: "openai_compatible",
    apiKey: "",
    baseURL: "",
    model: "",
    allowPrivateBaseURL: false,
    models: [],
    keyConfigured: false,
    status: "unconfigured",
  };
}

export function aiDraftSignature(bundle: AIDraftBundle): string {
  const proj = (p: AIProviderDraft) => ({
    id: p.id,
    name: p.name.trim(),
    apiKey: p.apiKey.trim(),
    baseURL: p.baseURL.trim(),
    model: p.model.trim(),
    allowPrivateBaseURL: p.allowPrivateBaseURL,
  });
  return JSON.stringify({
    commandProvider: bundle.commandProvider,
    prompt: bundle.prompt,
    openai: proj(bundle.openai),
    compatibles: bundle.compatibles.map(proj),
  });
}

export function toAIProviderConfig(item: AIProviderDraft): AIProviderConfig {
  return {
    api_key: item.apiKey.trim() || undefined,
    base_url: item.baseURL.trim(),
    model: item.model.trim(),
    allow_private_base_url: item.allowPrivateBaseURL,
  };
}

export function buildAISettingsPayload(bundle: AIDraftBundle): AISettings {
  return {
    command_provider: bundle.commandProvider,
    prompt: bundle.prompt,
    openai: toAIProviderConfig(bundle.openai),
    openai_compatibles: bundle.compatibles.map((item) => ({
      id: item.id,
      name: item.name.trim(),
      ...toAIProviderConfig(item),
    })),
  };
}

export function toProviderRequestKey(
  item: AIProviderDraft,
  savedCompatibleIDs: ReadonlySet<string>,
): string {
  if (item.provider !== "openai_compatible") return "openai";
  return savedCompatibleIDs.has(item.id) ? `openai_compatible:${item.id}` : "openai_compatible";
}

export function toProviderTestConfig(item: AIProviderDraft): AIProviderConfig | null {
  if (!item.apiKey.trim() && item.keyConfigured) return null;
  return toAIProviderConfig(item);
}

export function providerEndpointEditNeedsSave(
  item: AIProviderDraft,
  settings: SettingsView | null,
  includeModel: boolean,
): boolean {
  if (!item.keyConfigured || item.apiKey.trim()) return false;
  const saved =
    item.provider === "openai"
      ? settings?.ai_settings?.openai
      : settings?.ai_settings?.openai_compatibles?.find((entry) => entry.id === item.id);
  if (!saved) return false;
  return (
    item.baseURL.trim() !== (saved.base_url || "").trim() ||
    (includeModel && item.model.trim() !== (saved.model || "").trim()) ||
    item.allowPrivateBaseURL !== Boolean(saved.allow_private_base_url)
  );
}
