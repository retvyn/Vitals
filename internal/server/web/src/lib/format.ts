import type { Locale, NodeView, TrafficLimitType } from "./types.ts";
import { normalizeSafePublicURL } from "./validation-url.ts";

export {
  compareNodeDisplayName,
  filterNodesBySearch,
  flattenGroupTree,
  formatRegionName,
  isDiskHiddenByList,
  isSensitivePublicDiskModel,
  nodeDiskPercent,
  nodeDiskTotals,
  normalizeHiddenDisks,
  normalizeSelectionValues,
  parseSelectionValue,
  resolveNodeId,
  resolveNodeIdentitySummary,
  resolveNodeName,
  resolveNodeSelectionValues,
  resolveNodeSelections,
  resolvePublicNodeStatus,
  toggleHiddenDisk,
  upsertSelectionValue,
} from "./node-helpers.ts";

export const DEFAULT_TCP_INTERVAL = 5;
export const MAX_TCP_INTERVAL = 3600;
export const VITALS_GITHUB_URL = "https://github.com/retvyn/Vitals";

const BUILTIN_DEFAULT_SUBTITLES = new Set(["主机监控", "server monitor", "host monitor"]);

export function resolvePublicHomeTitle(
  settings?: { home_title?: string | null; site_title?: string | null } | null
): string {
  return String(settings?.home_title || settings?.site_title || "").trim() || "Vitals";
}

export function resolvePublicHomeSubtitle(
  rawSubtitle: string | undefined | null,
  locale: Locale
): string {
  const trimmed = String(rawSubtitle ?? "").trim();
  if (!trimmed || BUILTIN_DEFAULT_SUBTITLES.has(trimmed.toLowerCase())) {
    return locale === "en-US" ? "Server Monitor" : "主机监控";
  }
  return trimmed;
}

export const DEFAULT_SITE_ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64' fill='none'%3E%3Crect x='2' y='2' width='60' height='60' rx='15' fill='%23141414' stroke='%232e2e2e' stroke-width='2'/%3E%3Cpath d='M16.5 41.5L26.5 25.5L35.5 35.5L47.5 19.5' stroke='%23fafafa' stroke-width='5.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3Ccircle cx='47.5' cy='19.5' r='3.6' fill='%23fafafa'/%3E%3C/svg%3E";

export function normalizePublicIconURL(value: string | undefined | null): string {
  return normalizeSafePublicURL(value, { allowRelativePath: true });
}

export async function copyTextToClipboard(value: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Fallback to execCommand below
    }
  }
  if (typeof document === "undefined") {
    throw new Error("clipboard unavailable");
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  try {
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    if (!document.execCommand("copy")) {
      throw new Error("copy failed");
    }
  } finally {
    textarea.remove();
  }
}

export function formatVersionLabel(value?: string | null): string {
  const normalized = String(value || "").trim();
  if (!normalized) return "--";
  if (normalized.startsWith("v")) return normalized;
  return /^\d/.test(normalized) ? `v${normalized}` : normalized;
}

export function formatBinaryBytes(bytes: number | null | undefined): string {
  const units = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
  let value = Number(bytes || 0);
  if (!Number.isFinite(value) || value < 0) value = 0;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  let decimals = value >= 100 ? 0 : 1;
  if (Number(value.toFixed(decimals)) >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
    decimals = value >= 100 ? 0 : 1;
  }
  return `${value.toFixed(decimals)} ${units[index]}`;
}

export function formatByteRate(bytesPerSec: number | null | undefined): string {
  return `${formatBinaryBytes(bytesPerSec)}/s`;
}

export function formatUptime(
  totalSeconds: number | null | undefined,
  locale: Locale = "zh-CN"
): string {
  const total = Math.max(0, Math.floor(Number(totalSeconds || 0)));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (locale === "en-US") {
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m`;
    return `${total}s`;
  }
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  if (minutes > 0) return `${minutes} 分钟`;
  return `${total} 秒`;
}

const SHORT_OS_DISTROS: ReadonlyArray<readonly [RegExp, string]> = [
  [/rocky(?:\s+linux)?\s+(\d+(?:\.\d+)?)/i, "Rocky"],
  [/alma\s*linux\s+(\d+(?:\.\d+)?)/i, "AlmaLinux"],
  [/centos(?:\s+(?:linux|stream))?\s+(\d+(?:\.\d+)?)/i, "CentOS"],
  [/fedora(?:\s+linux)?\s+(\d+)/i, "Fedora"],
  [/oracle(?:\s+linux(?:\s+server)?)?\s+(\d+(?:\.\d+)?)/i, "Oracle"],
  [/opensuse(?:\s+leap)?\s+(\d+(?:\.\d+)?)/i, "openSUSE"],
  [/amazon(?:\s+linux)?\s+(\d+(?:\.\d+)?)/i, "Amazon"],
  [/nixos\s+(\d+\.\d+)/i, "NixOS"],
  [/freebsd\s+(\d+(?:\.\d+)?)/i, "FreeBSD"],
  [/openbsd\s+(\d+(?:\.\d+)?)/i, "OpenBSD"],
  [/darwin\s+(\d+(?:\.\d+)?)/i, "Darwin"],
];

/**
 * Normalizes verbose host OS strings into concise labels
 * (e.g. "Debian 12", "Ubuntu 24.04", "macOS 15.8", "Windows 2022").
 */
export function formatShortOS(raw?: string | null, fallback = "—", maxLen = 22): string {
  const input = String(raw || "").trim();
  if (!input) return fallback;
  const stripped = input
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const winServer = stripped.match(/windows\s+server\s+(\d{4}(?:\s*r2)?)/i);
  if (winServer) return `Windows ${winServer[1].replace(/\s+/g, " ").toUpperCase()}`;
  const winDesktop = stripped.match(/windows\s+(\d+(?:\.\d+)?)/i);
  if (winDesktop) return `Windows ${winDesktop[1]}`;

  const mac = stripped.match(/(?:mac\s*os(?:\s*x)?|macos|osx)(?:\s+[a-z]+)*\s+(\d+(?:\.\d+)?)/i);
  if (mac) return `macOS ${mac[1]}`;

  const ubuntu = stripped.match(/ubuntu\s+(\d+\.\d+)/i);
  if (ubuntu) return `Ubuntu ${ubuntu[1]}`;

  const debian = stripped.match(/debian(?:\s+gnu\/linux)?\s+(\d+(?:\.\d+)?)/i);
  if (debian) return `Debian ${debian[1]}`;

  const alpine = stripped.match(/alpine(?:\s+linux)?\s+v?(\d+\.\d+)/i);
  if (alpine) return `Alpine ${alpine[1]}`;

  const rhel = stripped.match(
    /red\s*hat(?:\s+enterprise\s+linux)?(?:\s+server)?\s+(\d+(?:\.\d+)?)/i
  );
  if (rhel) return `RHEL ${rhel[1]}`;

  for (const [pattern, label] of SHORT_OS_DISTROS) {
    const match = stripped.match(pattern);
    if (match) return `${label} ${match[1]}`;
  }

  if (/arch(?:\s+linux)?\b/i.test(stripped)) return "Arch Linux";
  if (/opensuse\s+tumbleweed/i.test(stripped)) return "openSUSE";
  if (/gentoo/i.test(stripped)) return "Gentoo";
  if (/kali/i.test(stripped)) return "Kali";

  const cleaned =
    stripped
      .replace(/\bgnu\/linux\b/gi, "")
      .replace(/\b(lts|standard|enterprise|datacenter|edition|release)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim() || input;
  return maxLen > 0 && cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>();

export function formatLocaleDate(
  tsSec: number | undefined | null,
  locale: Locale = "zh-CN"
): string {
  const ts = Number(tsSec || 0);
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  let fmt = dateFormatterCache.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale);
    dateFormatterCache.set(locale, fmt);
  }
  return fmt.format(ts * 1000);
}

export function formatLocaleDateTime(
  tsSec: number | undefined | null,
  locale: Locale = "zh-CN"
): string {
  const ts = Number(tsSec || 0);
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  let fmt = dateTimeFormatterCache.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    dateTimeFormatterCache.set(locale, fmt);
  }
  return fmt.format(ts * 1000);
}

export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "--";
  const num = Number(ms);
  if (!Number.isFinite(num) || num < 0) return "--";
  if (num < 10) return `${num.toFixed(2)} ms`;
  if (num < 100) return `${num.toFixed(1)} ms`;
  return `${Math.round(num)} ms`;
}

export function formatLoad(load1?: number, load5?: number, load15?: number): string {
  const vals = [load1, load5, load15].map((v) =>
    Number.isFinite(Number(v)) ? Number(v).toFixed(2) : "--"
  );
  return vals.join(" / ");
}

export function formatExpiry(
  expireAt?: number,
  locale: Locale = "zh-CN",
  nowSec = Math.floor(Date.now() / 1000)
): { label: string; remainingDays: number | null; state: "none" | "ok" | "soon" | "expired" } {
  if (!expireAt || !Number.isFinite(expireAt)) {
    return { label: locale === "en-US" ? "Unset" : "未设置", remainingDays: null, state: "none" };
  }
  const diffSec = expireAt - nowSec;
  if (diffSec <= 0) {
    return { label: locale === "en-US" ? "Expired" : "已到期", remainingDays: 0, state: "expired" };
  }
  const days = Math.ceil(diffSec / 86400);
  const label = locale === "en-US" ? `${days}d left` : `剩余 ${days} 天`;
  return { label, remainingDays: days, state: days <= 7 ? "soon" : "ok" };
}

export function formatTrafficModeLabel(
  mode: TrafficLimitType | undefined,
  locale: Locale = "zh-CN"
): string {
  if (locale === "en-US") {
    switch (mode) {
      case "max":
        return "Peak";
      case "up":
        return "Upload";
      case "down":
        return "Download";
      default:
        return "Bidirectional";
    }
  }
  switch (mode) {
    case "max":
      return "峰值";
    case "up":
      return "仅上行";
    case "down":
      return "仅下行";
    default:
      return "双向";
  }
}

export function formatTrafficQuota(node: NodeView): {
  used: number;
  limit: number;
  percent: number | null;
  label: string;
} {
  const limit = Number(node.traffic_limit_bytes || 0);
  const used = Number(node.traffic_used_bytes || 0);
  if (!Number.isFinite(limit) || limit <= 0) {
    return { used, limit: 0, percent: null, label: "--" };
  }
  const percent = Math.min(999, (Math.max(0, used) / limit) * 100);
  return {
    used: Math.max(0, used),
    limit,
    percent,
    label: `${formatBinaryBytes(used)} / ${formatBinaryBytes(limit)}`,
  };
}

export function formatNodeRenewal(node: NodeView, locale: Locale = "zh-CN"): string {
  if (!node.expire_at) {
    return locale === "en-US" ? "Unset" : "未设置";
  }
  const date = formatLocaleDate(node.expire_at, locale);
  if (!node.auto_renew || !node.renew_interval_sec) {
    return date;
  }
  const seconds = node.renew_interval_sec;
  const zh =
    seconds === 30 * 86400
      ? "月"
      : seconds === 90 * 86400
        ? "季"
        : seconds === 180 * 86400
          ? "半年"
          : seconds === 365 * 86400
            ? "年"
            : "";
  const en =
    seconds === 30 * 86400
      ? "mo"
      : seconds === 90 * 86400
        ? "qtr"
        : seconds === 180 * 86400
          ? "6mo"
          : seconds === 365 * 86400
            ? "yr"
            : "";
  const short = locale === "en-US" ? en : zh;
  return short ? `${date} · ${short}` : date;
}

export function toDateTimeLocalValue(value?: number): string {
  if (!value) return "";
  const date = new Date(value * 1000);
  const pad = (num: number) => String(num).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function parseDateTimeLocalValue(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  const timestamp = new Date(trimmed).getTime();
  return Number.isNaN(timestamp) ? 0 : Math.floor(timestamp / 1000);
}

export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message) return message;
  }
  return fallback;
}
