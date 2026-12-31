import type {
  AlertMetric,
  AlertOp,
  AlertRepeat,
  AlertRule,
  AlertScope,
  AlertScopeMode,
  SettingsView,
} from "./types.ts";
import { generatePrefixedID } from "./utils.ts";

export const OFFLINE_ALERT_RULE_ID = "offline";
export const DEFAULT_ALERT_RULE_RATIO = 0.7;
export const MBPS_TO_BYTES_PER_SEC = 125_000;

export type AlertMetricGroupID = "resource" | "network" | "probe" | "lifecycle";

interface AlertMetricSpec {
  value: Exclude<AlertMetric, "offline">;
  label: string;
  labelEn: string;
  unit: string;
  group: AlertMetricGroupID;
  kind: "threshold" | "event";
  inputMbps?: boolean;
  needsProbe?: boolean;
  defaultThreshold?: string;
}

export const ALERT_METRIC_GROUP_LABELS: Record<AlertMetricGroupID, string> = {
  resource: "资源",
  network: "网络",
  probe: "探测",
  lifecycle: "生命周期",
};

export const ALERT_METRIC_SPECS: readonly AlertMetricSpec[] = [
  {
    value: "cpu",
    label: "CPU 使用率",
    labelEn: "CPU Usage",
    unit: "%",
    group: "resource",
    kind: "threshold",
    defaultThreshold: "90",
  },
  {
    value: "load1",
    label: "1 分钟负载",
    labelEn: "Load (1m)",
    unit: "",
    group: "resource",
    kind: "threshold",
    defaultThreshold: "1",
  },
  {
    value: "load5",
    label: "5 分钟负载",
    labelEn: "Load (5m)",
    unit: "",
    group: "resource",
    kind: "threshold",
    defaultThreshold: "1",
  },
  {
    value: "load15",
    label: "15 分钟负载",
    labelEn: "Load (15m)",
    unit: "",
    group: "resource",
    kind: "threshold",
    defaultThreshold: "1",
  },
  {
    value: "memory",
    label: "内存使用率",
    labelEn: "Memory Usage",
    unit: "%",
    group: "resource",
    kind: "threshold",
    defaultThreshold: "90",
  },
  {
    value: "disk",
    label: "磁盘使用率",
    labelEn: "Disk Usage",
    unit: "%",
    group: "resource",
    kind: "threshold",
    defaultThreshold: "90",
  },
  {
    value: "gpu",
    label: "GPU 使用率",
    labelEn: "GPU Usage",
    unit: "%",
    group: "resource",
    kind: "threshold",
    defaultThreshold: "95",
  },
  {
    value: "gpu_temp",
    label: "GPU 温度",
    labelEn: "GPU Temp",
    unit: "°C",
    group: "resource",
    kind: "threshold",
    defaultThreshold: "85",
  },
  {
    value: "net_in",
    label: "入站带宽",
    labelEn: "Inbound Bandwidth",
    unit: "Mbps",
    group: "network",
    kind: "threshold",
    inputMbps: true,
    defaultThreshold: "100",
  },
  {
    value: "net_out",
    label: "出站带宽",
    labelEn: "Outbound Bandwidth",
    unit: "Mbps",
    group: "network",
    kind: "threshold",
    inputMbps: true,
    defaultThreshold: "100",
  },
  {
    value: "tcp_conn",
    label: "TCP 连接数",
    labelEn: "TCP Connections",
    unit: "",
    group: "network",
    kind: "threshold",
    defaultThreshold: "1000",
  },
  {
    value: "process_count",
    label: "进程数",
    labelEn: "Processes",
    unit: "",
    group: "network",
    kind: "threshold",
    defaultThreshold: "500",
  },
  {
    value: "probe_latency",
    label: "探测延迟",
    labelEn: "Probe Latency",
    unit: "ms",
    group: "probe",
    kind: "threshold",
    needsProbe: true,
    defaultThreshold: "200",
  },
  {
    value: "probe_loss",
    label: "丢包率",
    labelEn: "Packet Loss",
    unit: "%",
    group: "probe",
    kind: "threshold",
    needsProbe: true,
    defaultThreshold: "50",
  },
  {
    value: "expiry",
    label: "到期提醒",
    labelEn: "Expiry Reminder",
    unit: "",
    group: "lifecycle",
    kind: "event",
  },
  {
    value: "traffic_quota",
    label: "流量配额",
    labelEn: "Traffic Quota",
    unit: "%",
    group: "lifecycle",
    kind: "event",
    defaultThreshold: "80",
  },
] as const;

const ALERT_METRIC_SPEC_MAP = new Map<string, AlertMetricSpec>(
  ALERT_METRIC_SPECS.map((spec) => [spec.value, spec])
);

const DEFAULT_EXPIRY_LEAD_DAYS = [7, 3, 1];

const RULE_DURATION_OPTIONS: ReadonlyArray<{
  value: string;
  minutes: number;
  label: string;
  labelEn: string;
}> = [
  { value: "0", minutes: 0, label: "立即", labelEn: "Immediate" },
  { value: "60", minutes: 1, label: "1 分钟", labelEn: "1 min" },
  { value: "180", minutes: 3, label: "3 分钟", labelEn: "3 min" },
  { value: "300", minutes: 5, label: "5 分钟", labelEn: "5 min" },
  { value: "600", minutes: 10, label: "10 分钟", labelEn: "10 min" },
  { value: "1800", minutes: 30, label: "30 分钟", labelEn: "30 min" },
];

export interface AlertRuleDraft {
  id: string;
  name: string;
  enabled: boolean;
  metric: AlertMetric;
  op: AlertOp;
  threshold: string;
  durationSec: number;
  ratio: number;
  scopeMode: AlertScopeMode;
  scopeNodes: string[];
  scopeGroups: string[];
  scopeExclude: string[];
  channelIds: string[];
  notifyRecover: boolean;
  repeat: AlertRepeat;
  probeName: string;
  leadDays: number[];
}

function normalizeRuleRatio(value: number | undefined | null): number {
  const ratio = Number(value);
  if (!Number.isFinite(ratio) || ratio <= 0) return DEFAULT_ALERT_RULE_RATIO;
  return Math.min(1, ratio);
}

export function ruleAlertRatioPct(rule: Pick<AlertRuleDraft, "ratio">): number {
  return Math.round(normalizeRuleRatio(rule.ratio) * 100);
}

export function ruleRecoverRatioPct(rule: Pick<AlertRuleDraft, "ratio">): number {
  const ratio = normalizeRuleRatio(rule.ratio);
  return Math.round(Math.min(1 - ratio, ratio / 2) * 100);
}

export function ruleDurationChoices(
  locale: "zh-CN" | "en-US" = "zh-CN"
): Array<{ value: string; label: string }> {
  return RULE_DURATION_OPTIONS.map((item) => ({
    value: item.value,
    label: locale === "en-US" ? item.labelEn : item.label,
  }));
}

export function alertMetricSpec(metric: string): AlertMetricSpec | undefined {
  return ALERT_METRIC_SPEC_MAP.get(metric);
}

function trimRuleNumber(value: number): string {
  return String(Number(value.toFixed(3)));
}

export function alertThresholdToInput(metric: string, threshold: number | undefined): string {
  const raw = Number(threshold || 0);
  if (alertMetricSpec(metric)?.inputMbps) {
    return trimRuleNumber(raw / MBPS_TO_BYTES_PER_SEC);
  }
  return trimRuleNumber(raw);
}

export function alertInputToThreshold(metric: string, input: number): number {
  if (alertMetricSpec(metric)?.inputMbps) {
    return input * MBPS_TO_BYTES_PER_SEC;
  }
  return input;
}

function parseAlertThresholdInput(value: string): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export const generateRuleID = (): string => generatePrefixedID("r_");

function normalizeRuleMetric(raw: string | undefined): AlertMetric {
  if (raw === OFFLINE_ALERT_RULE_ID) return OFFLINE_ALERT_RULE_ID;
  const spec = ALERT_METRIC_SPEC_MAP.get(raw || "");
  return spec ? spec.value : "cpu";
}

export function makeRuleDraft(rule: AlertRule): AlertRuleDraft {
  const metric = normalizeRuleMetric(rule.metric);
  return {
    id: rule.id || generateRuleID(),
    name: rule.name || "",
    enabled: rule.enabled !== false,
    metric,
    op: rule.op === "lt" ? "lt" : "gt",
    threshold: alertThresholdToInput(metric, rule.threshold),
    durationSec: Math.max(0, Math.round(Number(rule.duration_sec || 0))),
    ratio: normalizeRuleRatio(rule.ratio),
    scopeMode: rule.scope?.mode === "include" ? "include" : "all",
    scopeNodes: [...(rule.scope?.nodes || [])],
    scopeGroups: [...(rule.scope?.groups || [])],
    scopeExclude: [...(rule.scope?.exclude || [])],
    channelIds: [...(rule.channel_ids || [])],
    notifyRecover: rule.notify_recover !== false,
    repeat: rule.repeat === "backoff" ? "backoff" : "once",
    probeName: rule.probe_name || "",
    leadDays: [...(rule.lead_days || [])],
  };
}

export function makeRuleDrafts(settings: SettingsView | null): AlertRuleDraft[] {
  return (settings?.alert_rules ?? []).map(makeRuleDraft);
}

export function copyRuleDraft(rule: AlertRuleDraft): AlertRuleDraft {
  return {
    ...rule,
    scopeNodes: [...rule.scopeNodes],
    scopeGroups: [...rule.scopeGroups],
    scopeExclude: [...rule.scopeExclude],
    channelIds: [...rule.channelIds],
    leadDays: [...rule.leadDays],
  };
}

export function buildRulePayload(draft: AlertRuleDraft): AlertRule {
  const spec = alertMetricSpec(draft.metric);
  const inputThreshold = parseAlertThresholdInput(draft.threshold) ?? 0;
  const threshold = alertInputToThreshold(draft.metric, inputThreshold);
  const scope: AlertScope = {
    mode: draft.scopeMode,
    nodes: draft.scopeMode === "include" ? draft.scopeNodes : [],
    groups: draft.scopeMode === "include" ? draft.scopeGroups : [],
    exclude: draft.scopeExclude,
  };
  return {
    id: draft.id,
    name: draft.name.trim(),
    enabled: draft.enabled,
    metric: draft.metric,
    op: draft.op === "lt" ? "lt" : "gt",
    threshold,
    duration_sec: draft.durationSec,
    ratio: draft.ratio,
    scope,
    channel_ids: draft.channelIds.length > 0 ? draft.channelIds : undefined,
    notify_recover: draft.notifyRecover,
    repeat: draft.repeat === "backoff" ? "backoff" : "once",
    probe_name: spec?.needsProbe ? draft.probeName : undefined,
    lead_days: draft.leadDays.length > 0 ? draft.leadDays : undefined,
  };
}

export function validateRuleDraft(
  rule: AlertRuleDraft,
  locale: "zh-CN" | "en-US" = "zh-CN"
): Record<string, string> {
  const isEn = locale === "en-US";
  const errors: Record<string, string> = {};
  if (!rule.name.trim()) {
    errors.name = isEn ? "Enter a rule name." : "请输入规则名称。";
  }
  const spec = alertMetricSpec(rule.metric);
  if (spec?.kind === "threshold" && parseAlertThresholdInput(rule.threshold) === null) {
    errors.threshold = isEn ? "Enter a valid threshold." : "请输入有效的阈值。";
  }
  if (rule.metric === "traffic_quota") {
    const parsedThreshold = parseAlertThresholdInput(rule.threshold);
    if (parsedThreshold === null || parsedThreshold <= 0) {
      errors.threshold = isEn ? "Enter a threshold greater than 0." : "请输入大于 0 的阈值。";
    }
  }
  if (spec?.needsProbe && !rule.probeName.trim()) {
    errors.probe = isEn ? "Select a probe target." : "请选择探测目标。";
  }
  if (
    rule.scopeMode === "include" &&
    rule.scopeNodes.length === 0 &&
    rule.scopeGroups.length === 0
  ) {
    errors.scope = isEn
      ? "Select at least one node or group."
      : "指定范围时至少选择一个节点或分组。";
  }
  return errors;
}

function formatGroupSelectionLabel(selection: string): string {
  const separator = selection.indexOf(":");
  if (separator < 0) return selection;
  return `${selection.slice(0, separator)} / ${selection.slice(separator + 1)}`;
}

export function ruleScopeText(rule: AlertRuleDraft, locale: "zh-CN" | "en-US" = "zh-CN"): string {
  if (rule.scopeMode === "include") {
    const parts: string[] = [];
    if (rule.scopeNodes.length > 0) {
      parts.push(
        locale === "en-US"
          ? `${rule.scopeNodes.length} ${rule.scopeNodes.length === 1 ? "node" : "nodes"}`
          : `${rule.scopeNodes.length} 个节点`
      );
    }
    if (rule.scopeGroups.length > 0) {
      const first = formatGroupSelectionLabel(rule.scopeGroups[0]);
      if (locale === "en-US") {
        parts.push(
          rule.scopeGroups.length > 1
            ? `Group: ${first} +${rule.scopeGroups.length - 1}`
            : `Group: ${first}`
        );
      } else {
        parts.push(
          rule.scopeGroups.length > 1
            ? `分组：${first} 等 ${rule.scopeGroups.length} 项`
            : `分组：${first}`
        );
      }
    }
    return parts.join(locale === "en-US" ? ", " : "，");
  }
  if (rule.scopeExclude.length > 0) {
    return locale === "en-US"
      ? `All nodes (excl. ${rule.scopeExclude.length})`
      : `全部节点（排除 ${rule.scopeExclude.length} 台）`;
  }
  return locale === "en-US" ? "All nodes" : "全部节点";
}

export function ruleConditionText(
  rule: AlertRuleDraft,
  locale: "zh-CN" | "en-US" = "zh-CN"
): string {
  if (rule.metric === OFFLINE_ALERT_RULE_ID) {
    const mins = Math.max(1, Math.round(rule.durationSec / 60));
    return locale === "en-US" ? `Offline for ${mins} min` : `离线判定 ${mins} 分钟`;
  }
  const spec = alertMetricSpec(rule.metric);
  if (!spec) return "—";
  if (spec.kind === "event") {
    if (rule.metric === "expiry") {
      const days = rule.leadDays.length > 0 ? rule.leadDays : DEFAULT_EXPIRY_LEAD_DAYS;
      return locale === "en-US"
        ? `Notify ${days.join(" / ")}d before`
        : `提前 ${days.join(" / ")} 天提醒`;
    }
    const startPct = parseAlertThresholdInput(rule.threshold) ?? 80;
    return locale === "en-US"
      ? `Traffic quota ≥ ${trimRuleNumber(startPct)}%`
      : `流量配额 ≥ ${trimRuleNumber(startPct)}%`;
  }
  const op = rule.op === "lt" ? "<" : ">";
  const threshold = parseAlertThresholdInput(rule.threshold) ?? 0;
  const thresholdText = spec.inputMbps
    ? `${trimRuleNumber(threshold)} Mbps`
    : `${trimRuleNumber(threshold)}${spec.unit}`;
  const probeSuffix = spec.needsProbe && rule.probeName ? ` (${rule.probeName})` : "";
  const label = locale === "en-US" ? spec.labelEn : spec.label;
  let condition = `${label}${probeSuffix} ${op} ${thresholdText}`;
  if (rule.durationSec > 0) {
    const mins = Math.max(1, Math.round(rule.durationSec / 60));
    const pct = ruleAlertRatioPct(rule);
    condition +=
      locale === "en-US" ? ` (${pct}% over ${mins}m)` : `（近 ${mins} 分钟内 ${pct}% 越限）`;
  }
  return condition;
}

export function formatRulePreviewValue(
  metric: string,
  value: number,
  locale: "zh-CN" | "en-US" = "zh-CN"
): string {
  if (metric === OFFLINE_ALERT_RULE_ID) {
    return locale === "en-US" ? `${Math.round(value)} s` : `${Math.round(value)} 秒`;
  }
  if (metric === "expiry") {
    return locale === "en-US" ? `${Math.round(value)} d` : `${Math.round(value)} 天`;
  }
  const spec = alertMetricSpec(metric);
  if (!spec) return trimRuleNumber(value);
  if (spec.inputMbps) {
    return `${((value * 8) / 1e6).toFixed(1)} Mbps`;
  }
  if (metric === "load1" || metric === "load5" || metric === "load15") {
    return value.toFixed(2);
  }
  if (metric === "tcp_conn" || metric === "process_count") {
    return `${Math.round(value)}`;
  }
  return `${value.toFixed(1)}${spec.unit}`;
}
