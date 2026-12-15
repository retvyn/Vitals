import {
  DEFAULT_ALERT_RULE_RATIO,
  OFFLINE_ALERT_RULE_ID,
  buildRulePayload,
  generateRuleID,
  makeRuleDrafts,
  validateRuleDraft,
  type AlertRuleDraft,
} from "@/lib/alert-rules";
import {
  CHANNEL_TYPE_LABELS,
  CHANNEL_TYPE_SPECS,
  buildChannelPayload,
  generateChannelID,
  missingRequiredChannelFields,
  normalizeChannelType,
  validateChannelDraft,
  type ChannelDraft,
  type ChannelFieldSpec,
} from "@/lib/notify-channels";
import type { Locale, NotifyChannel, NotifyChannelType, SettingsView } from "@/lib/types";
import { bi } from "../ops-shared";

export const CHANNEL_TYPE_LABELS_EN: Record<NotifyChannelType, string> = {
  telegram: "Telegram",
  feishu: "Feishu / Lark",
  bark: "Bark",
  slack: "Slack",
  dingtalk: "DingTalk",
  wecom: "WeCom",
  email: "Email (SMTP)",
};

export function channelTypeLabel(type: NotifyChannelType, locale: Locale): string {
  return locale === "en-US" ? CHANNEL_TYPE_LABELS_EN[type] : CHANNEL_TYPE_LABELS[type];
}

export function channelDisplayName(channel: Pick<ChannelDraft, "name" | "type">, locale: Locale): string {
  return channel.name.trim() || channelTypeLabel(channel.type, locale);
}

export function ruleDisplayName(rule: AlertRuleDraft, locale: Locale): string {
  if (rule.name.trim()) return rule.name.trim();
  if (rule.metric === OFFLINE_ALERT_RULE_ID) return bi(locale, "节点离线", "Node Offline");
  return bi(locale, "未命名规则", "Untitled Rule");
}

export function makeChannelDraftFromView(channel: NotifyChannel): ChannelDraft {
  const type = normalizeChannelType(channel.type);
  const defaults = CHANNEL_TYPE_SPECS[type].defaults || {};
  return {
    id: channel.id || generateChannelID(),
    type,
    name: channel.name || "",
    enabled: Boolean(channel.enabled),
    config: { ...defaults, ...(channel.config || {}) },
    secrets: {},
    secretsSet: { ...(channel.secrets_set || {}) },
    secretsClear: [],
    lastTest: channel.last_test ?? null,
  };
}

export function createNewChannelDraft(type: NotifyChannelType): ChannelDraft {
  const normalized = normalizeChannelType(type);
  return {
    id: generateChannelID(),
    type: normalized,
    name: "",
    enabled: true,
    config: { ...(CHANNEL_TYPE_SPECS[normalized].defaults || {}) },
    secrets: {},
    secretsSet: {},
    secretsClear: [],
    lastTest: null,
  };
}

export function copyChannelDraft(draft: ChannelDraft): ChannelDraft {
  return {
    ...draft,
    config: { ...draft.config },
    secrets: { ...draft.secrets },
    secretsSet: { ...draft.secretsSet },
    secretsClear: [...draft.secretsClear],
    lastTest: draft.lastTest ? { ...draft.lastTest } : null,
  };
}

export function buildNotifyChannelPayload(draft: ChannelDraft): NotifyChannel {
  const payload = buildChannelPayload(draft);
  const config = { ...(payload.config || {}) };
  if (draft.config.allow_private === "true") {
    config.allow_private = "true";
  } else {
    delete config.allow_private;
  }
  return { ...payload, config };
}

export function channelMissingFields(channel: ChannelDraft): ChannelFieldSpec[] {
  return missingRequiredChannelFields(
    channel.type,
    channel.config,
    channel.secrets,
    channel.secretsSet,
    channel.secretsClear,
  );
}

function splitCommaList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

export function channelSummary(channel: ChannelDraft, locale: Locale): string {
  switch (channel.type) {
    case "telegram": {
      const count = splitCommaList(channel.config.chat_ids).length;
      return count > 0 ? bi(locale, `${count} 个会话`, `${count} chat(s)`) : "";
    }
    case "email":
      return splitCommaList(channel.config.to)[0] || channel.config.host || "";
    case "dingtalk": {
      if (channel.config.at_all === "true") return bi(locale, "@所有人", "@all");
      const count = splitCommaList(channel.config.at_mobiles).length;
      return count > 0 ? bi(locale, `@ ${count} 个手机号`, `@ ${count} mobile(s)`) : "";
    }
    case "wecom": {
      const count = splitCommaList(channel.config.mentioned_mobiles).length;
      return count > 0 ? bi(locale, `@ ${count} 个手机号`, `@ ${count} mobile(s)`) : "";
    }
    case "bark":
      return channel.config.group || channel.config.level || "";
    default:
      return "";
  }
}

export function channelDirtySignature(channel: ChannelDraft): string {
  return JSON.stringify([
    channel.id,
    channel.type,
    channel.name.trim(),
    channel.enabled,
    channel.config,
    channel.secrets,
    [...channel.secretsClear].sort(),
  ]);
}

export function ruleDirtySignature(rule: AlertRuleDraft): string {
  return JSON.stringify(buildRulePayload(rule));
}

export interface AlertsDraftBundle {
  offlineMinutes: string;
  channels: ChannelDraft[];
  rules: AlertRuleDraft[];
}

export function makeAlertsDraft(settings: SettingsView | null): AlertsDraftBundle {
  return {
    offlineMinutes:
      settings?.alert_offline_sec && settings.alert_offline_sec > 0
        ? String(Math.round(settings.alert_offline_sec / 60))
        : "5",
    channels: (settings?.notify_channels ?? []).map(makeChannelDraftFromView),
    rules: makeRuleDrafts(settings),
  };
}

export function alertsDraftSignature(bundle: AlertsDraftBundle): string {
  return JSON.stringify([
    bundle.offlineMinutes.trim(),
    bundle.channels.map(channelDirtySignature),
    bundle.rules.map(ruleDirtySignature),
  ]);
}

export function createDefaultRuleDraft(): AlertRuleDraft {
  return {
    id: generateRuleID(),
    name: "",
    enabled: true,
    metric: "cpu",
    op: "gt",
    threshold: "90",
    durationSec: 300,
    ratio: DEFAULT_ALERT_RULE_RATIO,
    scopeMode: "all",
    scopeNodes: [],
    scopeGroups: [],
    scopeExclude: [],
    channelIds: [],
    notifyRecover: true,
    repeat: "once",
    probeName: "",
    leadDays: [],
  };
}

export function parseLeadDaysTokens(raw: string): number[] {
  const nums = raw
    .split(/[\s,，、/]+/)
    .map((token) => Number.parseInt(token.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 3650);
  return Array.from(new Set(nums)).sort((a, b) => b - a);
}

export function validateAlertsBundle(
  draft: AlertsDraftBundle,
  locale: Locale,
): { errors: Record<string, string>; firstKey?: string; offlineMinutes: number } {
  const errors: Record<string, string> = {};
  const mins = Number.parseInt(draft.offlineMinutes, 10);
  if (!Number.isFinite(mins) || mins < 1) {
    errors.offlineMinutes = bi(
      locale,
      "请输入大于或等于 1 的离线判定分钟数。",
      "Offline timeout must be at least 1 minute.",
    );
  }
  for (const ch of draft.channels) {
    for (const [k, msg] of Object.entries(validateChannelDraft(ch))) {
      errors[`${ch.id}:${k}`] = msg;
    }
  }
  const chIds = new Set(draft.channels.map((c) => c.id));
  for (const r of draft.rules) {
    for (const [k, msg] of Object.entries(validateRuleDraft(r))) {
      errors[`rule:${r.id}:${k}`] = msg;
    }
    if (r.channelIds.some((id) => !chIds.has(id))) {
      errors[`rule:${r.id}:channels`] = bi(locale, "规则引用了已删除渠道。", "Rule references a deleted channel.");
    }
  }
  return {
    errors,
    firstKey: Object.keys(errors)[0],
    offlineMinutes: Number.isFinite(mins) && mins >= 1 ? mins : 5,
  };
}

export function extractRuleErrorMap(
  ruleId: string | undefined,
  fieldErrors: Record<string, string>,
): Record<string, string> {
  if (!ruleId) return {};
  const prefix = `rule:${ruleId}:`;
  return Object.fromEntries(
    Object.entries(fieldErrors)
      .filter(([k, v]) => k.startsWith(prefix) && Boolean(v))
      .map(([k, v]) => [k.slice(prefix.length), v]),
  );
}
