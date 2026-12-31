import type { ChannelTestResult, Locale, NotifyChannel, NotifyChannelType } from "./types.ts";
import { generatePrefixedID } from "./utils.ts";
import {
  CHANNEL_TYPES,
  CHANNEL_TYPE_LABELS,
  CHANNEL_TYPE_SPECS,
  type ChannelFieldSpec,
} from "./notify-channel-specs.ts";

export {
  CHANNEL_TYPES,
  CHANNEL_TYPE_LABELS,
  CHANNEL_TYPE_SPECS,
  type ChannelFieldSpec,
  type NotifyChannelType,
};

const INVALID_HTTPS_URL_ERROR = "请输入有效的 https 地址。";
const INVALID_HTTP_URL_ERROR = "请输入有效的 http 或 https 地址。";
const EMAIL_PORT_RANGE_ERROR = "端口需为 1 - 65535。";

function normalizeChannelType(raw: string | undefined): NotifyChannelType {
  return CHANNEL_TYPES.some((type) => type === raw) ? (raw as NotifyChannelType) : "telegram";
}

export interface ChannelDraft {
  id: string;
  type: NotifyChannelType;
  name: string;
  enabled: boolean;
  config: Record<string, string>;
  secrets: Record<string, string>;
  secretsSet: Record<string, boolean>;
  secretsClear: string[];
  lastTest: ChannelTestResult | null;
}

const generateChannelID = (): string => generatePrefixedID("ch_");

export function makeChannelDraft(channel?: NotifyChannel | null): ChannelDraft {
  const type = normalizeChannelType(channel?.type);
  const defaults = CHANNEL_TYPE_SPECS[type].defaults || {};
  return {
    id: channel?.id || generateChannelID(),
    type,
    name: channel?.name || "",
    enabled: channel?.enabled !== false,
    config: { ...defaults, ...(channel?.config || {}) },
    secrets: { ...(channel?.secrets || {}) },
    secretsSet: { ...(channel?.secrets_set || {}) },
    secretsClear: [...(channel?.secrets_clear || [])],
    lastTest: channel?.last_test ?? null,
  };
}

export function toggleChannelSecretClear(draft: ChannelDraft, key: string): ChannelDraft {
  const alreadyCleared = draft.secretsClear.includes(key);
  const nextClear = alreadyCleared
    ? draft.secretsClear.filter((item) => item !== key)
    : [...draft.secretsClear, key];
  const nextSecrets = { ...draft.secrets };
  if (!alreadyCleared) {
    delete nextSecrets[key];
  }
  return {
    ...draft,
    secrets: nextSecrets,
    secretsClear: nextClear,
  };
}

export function buildChannelPayload(draft: ChannelDraft): NotifyChannel {
  const spec = CHANNEL_TYPE_SPECS[draft.type];
  const config: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  const clearSet = new Set(draft.secretsClear);

  for (const group of spec.groups) {
    for (const field of group.fields) {
      if (field.secret) {
        const val = (draft.secrets[field.key] || "").trim();
        if (val) {
          secrets[field.key] = val;
          clearSet.delete(field.key);
        }
      } else {
        const raw = draft.config[field.key];
        const val = raw !== undefined && raw !== "" ? raw.trim() : (field.defaultOption ?? "");
        if (val !== "") {
          config[field.key] = val;
        }
      }
    }
  }

  const secretsClear = Array.from(clearSet);
  return {
    id: draft.id,
    type: draft.type,
    name: draft.name.trim(),
    enabled: draft.enabled,
    config,
    secrets: Object.keys(secrets).length > 0 ? secrets : undefined,
    secrets_clear: secretsClear.length > 0 ? secretsClear : undefined,
  };
}

function requiredFieldMissing(
  field: ChannelFieldSpec,
  configValue: string | undefined,
  secretValue: string | undefined,
  secretSet: boolean | undefined,
  secretCleared = false
): boolean {
  if (!field.required) return false;
  const value = ((field.secret ? secretValue : configValue) || "").trim();
  const hasStoredSecret = Boolean(field.secret && secretSet && !secretCleared);
  return !value && !hasStoredSecret;
}

export function missingRequiredChannelFields(
  type: string,
  config: Record<string, string> | null | undefined,
  secrets: Record<string, string> | null | undefined,
  secretsSet: Record<string, boolean> | null | undefined,
  secretsClear?: readonly string[]
): ChannelFieldSpec[] {
  const cleared = new Set(secretsClear || []);
  const missing: ChannelFieldSpec[] = [];
  for (const group of CHANNEL_TYPE_SPECS[normalizeChannelType(type)].groups) {
    for (const field of group.fields) {
      if (
        requiredFieldMissing(
          field,
          config?.[field.key],
          secrets?.[field.key],
          secretsSet?.[field.key],
          cleared.has(field.key)
        )
      ) {
        missing.push(field);
      }
    }
  }
  return missing;
}

export interface ChannelCompletenessView {
  type?: string;
  enabled?: boolean;
  config?: Record<string, string> | null;
  secrets_set?: Record<string, boolean> | null;
}

export function countChannelsMissingRequired(
  settings: { notify_channels?: ChannelCompletenessView[] | null } | null | undefined
): number {
  return (settings?.notify_channels ?? []).filter(
    (channel) =>
      missingRequiredChannelFields(channel.type || "", channel.config, null, channel.secrets_set)
        .length > 0
  ).length;
}

function checkHTTP(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function checkHTTPS(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function validateChannelDraft(
  channel: {
    type: NotifyChannelType;
    config: Record<string, string>;
    secrets: Record<string, string>;
    secretsSet: Record<string, boolean>;
    secretsClear?: readonly string[];
  },
  locale: Locale = "zh-CN"
): Record<string, string> {
  const isEn = locale === "en-US";
  const errors: Record<string, string> = {};
  const cleared = new Set(channel.secretsClear || []);
  const spec = CHANNEL_TYPE_SPECS[channel.type];
  for (const group of spec.groups) {
    for (const field of group.fields) {
      const fieldLabel = isEn ? field.labelEn || field.label : field.label;
      const value = (
        (field.secret ? channel.secrets[field.key] : channel.config[field.key]) || ""
      ).trim();
      if (!value) {
        if (
          requiredFieldMissing(
            field,
            channel.config[field.key],
            channel.secrets[field.key],
            channel.secretsSet[field.key],
            cleared.has(field.key)
          )
        ) {
          errors[field.key] = isEn
            ? field.requiredErrorEn || `${fieldLabel} is required.`
            : field.requiredError || `请输入${field.label}。`;
        }
        continue;
      }
      if (field.url === "https" && !checkHTTPS(value)) {
        errors[field.key] = isEn ? "Enter a valid https:// URL." : INVALID_HTTPS_URL_ERROR;
        continue;
      }
      if (field.url === "http" && !checkHTTP(value)) {
        errors[field.key] = isEn
          ? "Enter a valid http:// or https:// URL."
          : INVALID_HTTP_URL_ERROR;
        continue;
      }
      if (field.numericRange) {
        const port = Number(value);
        if (
          !Number.isInteger(port) ||
          port < field.numericRange.min ||
          port > field.numericRange.max
        ) {
          errors[field.key] = isEn
            ? `Port must be between ${field.numericRange.min} and ${field.numericRange.max}.`
            : EMAIL_PORT_RANGE_ERROR;
        }
      }
    }
  }
  return errors;
}
