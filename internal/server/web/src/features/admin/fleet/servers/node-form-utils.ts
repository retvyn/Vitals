import {
  DEFAULT_TCP_INTERVAL,
  MAX_TCP_INTERVAL,
  normalizeHiddenDisks,
  normalizeSelectionValues,
  parseDateTimeLocalValue,
  resolveNodeSelectionValues,
  toDateTimeLocalValue,
} from "@/lib/format";
import type {
  Locale,
  NodeProfilePayload,
  NodeView,
  TestCatalogItem,
  TestSelection,
  TrafficLimitType,
} from "@/lib/types";
import { normalizeRegionInput } from "./node-meta-utils";

export {
  buildGroupCatalog,
  computeNodeStatusCounts,
  filterAndSortNodes,
  formatRegionStamp,
  formatShortOsName,
  isAgentUpdateInProgress,
  isNodeUpdateAvailable,
  isStaleAgentUpdateFailure,
  isVersionCurrentOrNewer,
  isVersionOlder,
  localizeAgentUpdateMessage,
  normalizeCheckedUpdateInfo,
  normalizeRegionInput,
  resolveAgentUpdateBadgeMeta,
  type GroupCatalogEntry,
} from "./node-meta-utils";

export const MAX_TESTS_PER_NODE = 128;

export const TRAFFIC_QUOTA_UNITS = ["GiB", "TiB"] as const;
export type TrafficQuotaUnit = (typeof TRAFFIC_QUOTA_UNITS)[number];

export const TRAFFIC_UNIT_BYTES: Record<TrafficQuotaUnit, number> = {
  GiB: 1024 ** 3,
  TiB: 1024 ** 4,
};

export type DiskCheckIntervalOption = "-1" | "86400" | "604800" | "2592000";

export const RENEW_INTERVAL_OPTIONS = [
  { value: String(30 * 86400), zh: "每月 (30 天)", en: "Monthly (30d)" },
  { value: String(90 * 86400), zh: "每季 (90 天)", en: "Quarterly (90d)" },
  { value: String(180 * 86400), zh: "每半年 (180 天)", en: "Semi-Annual (180d)" },
  { value: String(365 * 86400), zh: "每年 (365 天)", en: "Annual (365d)" },
] as const;

export type SelectionDraft = Record<string, string>;

export interface NodeFormState {
  alias: string;
  region: string;
  groups: string[];
  hideFromCR: boolean;
  hideFromAll: boolean;
  hiddenDisks: string[];
  alertEnabled: boolean;
  virtualization: string;
  diskType: string;
  diskCheckIntervalSec: DiskCheckIntervalOption;
  netSpeedMbps: string;
  expireAt: string;
  autoRenew: boolean;
  renewIntervalSec: string;
  trafficLimitValue: string;
  trafficLimitUnit: TrafficQuotaUnit;
  trafficLimitType: TrafficLimitType;
  trafficResetDay: string;
  testIntervalSec: string;
  testSelections: SelectionDraft;
}

export function normalizeDiskCheckInterval(sec?: number): DiskCheckIntervalOption {
  if (sec === -1) return "-1";
  if (sec === 86400) return "86400";
  if (sec === 2592000) return "2592000";
  return "604800";
}

export function normalizeTrafficLimitType(raw?: string): TrafficLimitType {
  return raw === "max" || raw === "up" || raw === "down" ? raw : "sum";
}

function hasAtMostTwoDecimals(value: number): boolean {
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

export function trafficBytesToUnitInput(bytes: number): { value: string; unit: TrafficQuotaUnit } {
  if (!Number.isFinite(bytes) || bytes <= 0) return { value: "", unit: "GiB" };
  const tib = bytes / TRAFFIC_UNIT_BYTES.TiB;
  if (tib >= 1 && hasAtMostTwoDecimals(tib)) {
    return { value: String(Number(tib.toFixed(2))), unit: "TiB" };
  }
  return { value: String(Number((bytes / TRAFFIC_UNIT_BYTES.GiB).toFixed(2))), unit: "GiB" };
}

export function isTCPProbe(test?: Partial<TestCatalogItem>): boolean {
  return (
    String(test?.type || "icmp")
      .trim()
      .toLowerCase() === "tcp"
  );
}

export function defaultProbeInterval(item?: TestCatalogItem): number {
  const raw = Number(item?.interval_sec || 0);
  if (!Number.isFinite(raw) || raw <= 0) {
    return isTCPProbe(item) ? DEFAULT_TCP_INTERVAL : 0;
  }
  return Math.min(Math.trunc(raw), MAX_TCP_INTERVAL);
}

export function buildTestSelectionIntervalValue(
  item?: TestCatalogItem,
  intervalSec?: number
): string {
  const raw = Math.trunc(Number(intervalSec) || 0);
  if (Number.isFinite(raw) && raw > 0) return String(Math.min(raw, MAX_TCP_INTERVAL));
  const fallback = defaultProbeInterval(item);
  return fallback > 0 ? String(fallback) : "";
}

export function buildNodeFormState(node: NodeView, catalog: TestCatalogItem[]): NodeFormState {
  const meta = new Map<string, TestCatalogItem>();
  for (const item of catalog) {
    if (item.id) meta.set(item.id, item);
  }
  const testSelections: SelectionDraft = {};
  for (const sel of node.test_selections || []) {
    if (!sel?.test_id) continue;
    testSelections[sel.test_id] = buildTestSelectionIntervalValue(
      meta.get(sel.test_id),
      sel.interval_sec
    );
  }
  const quotaInput = trafficBytesToUnitInput(Number(node.traffic_limit_bytes || 0));
  const resetDay = Number(node.traffic_reset_day || 0);
  const renewSec = Number(node.renew_interval_sec || 0);

  return {
    alias: node.alias || "",
    region: node.region || "",
    groups: resolveNodeSelectionValues(node),
    hideFromCR: node.hidden_from_cr === true,
    hideFromAll: node.hidden_from_all === true,
    hiddenDisks: normalizeHiddenDisks(node.hidden_disks),
    alertEnabled: node.alert_enabled !== false,
    virtualization: node.virtualization || "",
    diskType: node.disk_type || "",
    diskCheckIntervalSec: normalizeDiskCheckInterval(node.disk_check_interval_sec),
    netSpeedMbps: node.net_speed_mbps ? String(node.net_speed_mbps) : "",
    expireAt: toDateTimeLocalValue(node.expire_at),
    autoRenew: Boolean(node.auto_renew && node.expire_at),
    renewIntervalSec: renewSec > 0 ? String(renewSec) : String(30 * 86400),
    trafficLimitValue: quotaInput.value,
    trafficLimitUnit: quotaInput.unit,
    trafficLimitType: normalizeTrafficLimitType(node.traffic_limit_type),
    trafficResetDay: resetDay >= 1 && resetDay <= 31 ? String(resetDay) : "0",
    testIntervalSec:
      Number(node.test_interval_sec) > 0 ? String(Math.trunc(Number(node.test_interval_sec))) : "",
    testSelections,
  };
}

export function serializeNodeFormState(form: NodeFormState): string {
  return JSON.stringify({
    ...form,
    groups: normalizeSelectionValues(form.groups),
    hiddenDisks: normalizeHiddenDisks(form.hiddenDisks),
    testSelections: Object.entries(form.testSelections).sort(([a], [b]) => a.localeCompare(b)),
  });
}

export function buildNodeProfilePayload(
  form: NodeFormState,
  catalog: TestCatalogItem[],
  catalogLoaded: boolean,
  locale: Locale
): NodeProfilePayload {
  const isEn = locale === "en-US";
  const expireAt = parseDateTimeLocalValue(form.expireAt);
  if (form.expireAt.trim() && !expireAt) {
    throw new Error(isEn ? "Invalid expiry date/time format." : "到期时间格式无效，请重新选择。");
  }
  const region = normalizeRegionInput(form.region);
  if (form.region.trim() && !region) {
    throw new Error(
      isEn
        ? "Invalid region code. Enter a 2-letter ISO code (e.g. SG, JP, HK)."
        : "地区代码无效：请输入两位字母代码（如 SG / JP / HK）。"
    );
  }

  let trafficLimitBytes = 0;
  const limitRaw = form.trafficLimitValue.trim();
  if (limitRaw) {
    const dotIdx = limitRaw.indexOf(".");
    if (dotIdx >= 0 && limitRaw.length - dotIdx - 1 > 2) {
      throw new Error(
        isEn
          ? "Traffic quota must be a non-negative number with at most 2 decimals."
          : "流量配额需为非负数字，最多保留两位小数。"
      );
    }
    const parsed = Number(limitRaw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error(
        isEn ? "Traffic quota must be a non-negative number." : "流量配额需为大于或等于 0 的数字。"
      );
    }
    trafficLimitBytes = Math.round(parsed * TRAFFIC_UNIT_BYTES[form.trafficLimitUnit]);
  }

  const resetDay = Number.parseInt(form.trafficResetDay, 10);
  const netSpeed = Number.parseInt(form.netSpeedMbps, 10);
  const testIntervalRaw = form.testIntervalSec.trim();
  const testInterval = testIntervalRaw === "" ? 0 : Number.parseInt(testIntervalRaw, 10);
  if (
    testIntervalRaw !== "" &&
    (!Number.isFinite(testInterval) || testInterval < 0 || testInterval > MAX_TCP_INTERVAL)
  ) {
    throw new Error(
      isEn
        ? `Default probe interval must be between 0 and ${MAX_TCP_INTERVAL} seconds.`
        : `默认探测间隔需在 0 - ${MAX_TCP_INTERVAL} 秒之间。`
    );
  }

  const autoRenew = expireAt > 0 && form.autoRenew;
  const renewIntervalSec = autoRenew
    ? Math.max(86400, Number.parseInt(form.renewIntervalSec, 10) || 30 * 86400)
    : 0;

  const payload: NodeProfilePayload = {
    alias: form.alias.trim(),
    region,
    groups: normalizeSelectionValues(form.groups),
    hide_from_cr: form.hideFromCR,
    hide_from_all: form.hideFromAll,
    hidden_disks: normalizeHiddenDisks(form.hiddenDisks),
    alert_enabled: form.alertEnabled,
    virtualization: form.virtualization.trim(),
    disk_type: form.diskType.trim(),
    disk_check_interval_sec: Number(form.diskCheckIntervalSec),
    net_speed_mbps: Number.isFinite(netSpeed) && netSpeed >= 0 ? netSpeed : 0,
    expire_at: expireAt,
    auto_renew: autoRenew,
    ...(renewIntervalSec > 0 ? { renew_interval_sec: renewIntervalSec } : {}),
    traffic_limit_bytes: trafficLimitBytes,
    traffic_limit_type: trafficLimitBytes > 0 ? form.trafficLimitType : "",
    traffic_reset_day:
      trafficLimitBytes > 0 && Number.isFinite(resetDay) && resetDay >= 1 && resetDay <= 31
        ? resetDay
        : 0,
    test_interval_sec: testInterval,
  };

  if (catalogLoaded) {
    const selections: TestSelection[] = [];
    for (const item of catalog) {
      const id = item.id || "";
      if (!id || !Object.prototype.hasOwnProperty.call(form.testSelections, id)) continue;
      const rawVal = form.testSelections[id]?.trim() || "";
      const parsedInterval =
        rawVal === "" ? defaultProbeInterval(item) : Number.parseInt(rawVal, 10);
      selections.push({
        test_id: id,
        interval_sec:
          Number.isFinite(parsedInterval) && parsedInterval >= 0
            ? Math.min(parsedInterval, MAX_TCP_INTERVAL)
            : defaultProbeInterval(item),
      });
    }
    payload.test_selections = selections;
  }

  return payload;
}
