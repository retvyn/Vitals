import {
  DEFAULT_TCP_INTERVAL,
  MAX_TCP_INTERVAL,
  resolveNodeId,
  resolveNodeSelectionValues,
} from "../../../../lib/format.ts";
import type {
  AlertScope,
  Locale,
  NodeView,
  ProbeType,
  TestCatalogItem,
} from "../../../../lib/types.ts";
import { isAmbiguousIPv4LiteralHost } from "../../../../lib/validation.ts";

export const MAX_TCP_PORT = 65535;

export interface ProbeDraftRow {
  uid: string;
  item: TestCatalogItem;
}

export interface ProbeFormState {
  id?: string;
  name: string;
  type: ProbeType;
  host: string;
  port: string;
  intervalSec: string;
  scope: AlertScope | undefined;
}

export type ProbeField = "name" | "host" | "port" | "intervalSec" | "scope";

export type ProbeValidationResult =
  { ok: true; item: TestCatalogItem } | { ok: false; field: ProbeField; error: string };

const STRICT_IPV4_RE =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6_GROUP_RE = /^[0-9a-fA-F]{1,4}$/;

function cleanScopeList(values?: string[]): string[] {
  return Array.from(new Set((values || []).map((v) => String(v || "").trim()).filter(Boolean)));
}

export function resolveProbeType(item?: Partial<TestCatalogItem>): ProbeType {
  const raw = String(item?.type || "")
    .trim()
    .toLowerCase();
  if (raw === "tcp") return "tcp";
  if (raw === "icmp") return "icmp";
  return Number(item?.port || 0) > 0 ? "tcp" : "icmp";
}

export function normalizeProbeInterval(value?: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(Math.trunc(num), MAX_TCP_INTERVAL);
}

export function normalizeProbeScope(scope?: AlertScope): AlertScope | undefined {
  const mode = String(scope?.mode || "").trim();
  if (!scope || (mode !== "all" && mode !== "include")) return undefined;
  const exclude = cleanScopeList(scope.exclude);
  if (mode === "all") {
    return exclude.length > 0 ? { mode: "all", exclude } : { mode: "all" };
  }
  const nodes = cleanScopeList(scope.nodes);
  const groups = cleanScopeList(scope.groups);
  const out: AlertScope = { mode: "include" };
  if (nodes.length > 0) out.nodes = nodes;
  if (groups.length > 0) out.groups = groups;
  if (exclude.length > 0) out.exclude = exclude;
  return out;
}

export function normalizeCatalogItem(item: TestCatalogItem): TestCatalogItem {
  const type = resolveProbeType(item);
  const base: TestCatalogItem = {
    ...(item.id ? { id: item.id } : {}),
    name: String(item.name || "").trim(),
    type,
    host: String(item.host || "").trim(),
    interval_sec: normalizeProbeInterval(item.interval_sec),
  };
  const scope = normalizeProbeScope(item.scope);
  if (scope) base.scope = scope;
  if (type === "tcp") {
    base.port = Math.max(0, Math.trunc(Number(item.port) || 0));
  }
  return base;
}

export function normalizeCatalog(items: TestCatalogItem[]): TestCatalogItem[] {
  return (items || []).map(normalizeCatalogItem);
}

export function serializeCatalog(items: TestCatalogItem[]): string {
  return JSON.stringify(
    normalizeCatalog(items).map((item) => {
      const type = resolveProbeType(item);
      const scope = normalizeProbeScope(item.scope);
      return {
        id: item.id || "",
        name: item.name,
        type,
        host: item.host,
        port: type === "tcp" ? Number(item.port) || 0 : 0,
        interval_sec: normalizeProbeInterval(item.interval_sec),
        scope: scope
          ? {
              mode: scope.mode,
              nodes: scope.nodes || [],
              groups: scope.groups || [],
              exclude: scope.exclude || [],
            }
          : null,
      };
    })
  );
}

export function toProbeFormState(item?: TestCatalogItem): ProbeFormState {
  const type = resolveProbeType(item);
  const interval = normalizeProbeInterval(item?.interval_sec);
  return {
    id: item?.id,
    name: item?.name || "",
    type,
    host: item?.host || "",
    port: type === "tcp" && Number(item?.port) > 0 ? String(item?.port) : "",
    intervalSec: interval > 0 ? String(interval) : "",
    scope: item ? normalizeProbeScope(item.scope) : undefined,
  };
}

function isValidIPv6(value: string): boolean {
  if (!/^[0-9a-fA-F:.]+$/.test(value) || !value.includes(":") || value.includes(":::")) {
    return false;
  }
  let rest = value;
  const v4Tail = value.match(/^(.*:)(\d{1,3}(\.\d{1,3}){3})$/);
  if (v4Tail) {
    if (!STRICT_IPV4_RE.test(v4Tail[2])) return false;
    rest = v4Tail[1];
  }
  const doubleColonCount = rest.split("::").length - 1;
  if (doubleColonCount > 1) return false;
  if (doubleColonCount === 0 && (value.startsWith(":") || value.endsWith(":"))) return false;
  const groups = rest.split(/::?/).filter((g) => g !== "");
  if (!groups.every((g) => IPV6_GROUP_RE.test(g))) return false;
  return doubleColonCount === 0
    ? groups.length === (v4Tail ? 6 : 8)
    : groups.length <= (v4Tail ? 5 : 7);
}

export function isValidProbeHost(value: string): boolean {
  if (!value || value.includes("://") || value.includes("/") || /\s/.test(value)) {
    return false;
  }
  if (isAmbiguousIPv4LiteralHost(value)) return false;
  if (STRICT_IPV4_RE.test(value)) return true;
  if (isValidIPv6(value)) return true;
  if (value.length > 253) return false;
  return value.split(".").every((label) => {
    if (!label || label.length > 63 || label.startsWith("-") || label.endsWith("-")) {
      return false;
    }
    return /^[a-zA-Z0-9-]+$/.test(label);
  });
}

export function validateProbeForm(form: ProbeFormState, locale: Locale): ProbeValidationResult {
  const isEn = locale === "en-US";
  const name = form.name.trim();
  const host = form.host.trim();

  if (!name) {
    return {
      ok: false,
      field: "name",
      error: isEn ? "Probe name is required." : "探测名称不能为空。",
    };
  }
  if (/[<>"'`]/.test(name)) {
    return {
      ok: false,
      field: "name",
      error: isEn ? "Probe name contains invalid characters." : "探测名称包含非法字符。",
    };
  }
  if (!host) {
    return {
      ok: false,
      field: "host",
      error: isEn ? "Target host is required." : "目标地址不能为空。",
    };
  }
  if (/[<>"'`]/.test(host) || !isValidProbeHost(host)) {
    return {
      ok: false,
      field: "host",
      error: isEn
        ? "Enter a valid domain, IPv4, or IPv6 address (ambiguous IPv4 literals are rejected)."
        : "请输入合法的域名、IPv4 或 IPv6 地址（不支持非标准 IPv4 字面量）。",
    };
  }

  const intervalRaw = form.intervalSec.trim();
  const intervalVal = intervalRaw === "" ? 0 : Number.parseInt(intervalRaw, 10);
  if (
    intervalRaw !== "" &&
    (!Number.isFinite(intervalVal) || intervalVal < 0 || intervalVal > MAX_TCP_INTERVAL)
  ) {
    return {
      ok: false,
      field: "intervalSec",
      error: isEn
        ? `Interval must be between 0 and ${MAX_TCP_INTERVAL} seconds.`
        : `探测间隔需为 0 - ${MAX_TCP_INTERVAL} 秒。`,
    };
  }

  const scope = normalizeProbeScope(form.scope);
  if (
    scope?.mode === "include" &&
    (scope.nodes?.length ?? 0) === 0 &&
    (scope.groups?.length ?? 0) === 0
  ) {
    return {
      ok: false,
      field: "scope",
      error: isEn
        ? "Select at least one group or node for included scope."
        : "指定范围时至少选择一个分组或节点。",
    };
  }

  if (form.type === "tcp") {
    const port = Number.parseInt(form.port.trim(), 10);
    if (!Number.isFinite(port) || port < 1 || port > MAX_TCP_PORT) {
      return {
        ok: false,
        field: "port",
        error: isEn
          ? `TCP port must be 1–${MAX_TCP_PORT}.`
          : `TCP 端口需在 1 - ${MAX_TCP_PORT} 之间。`,
      };
    }
    return {
      ok: true,
      item: {
        ...(form.id ? { id: form.id } : {}),
        name,
        type: "tcp",
        host,
        port,
        interval_sec: intervalVal > 0 ? intervalVal : 0,
        ...(scope ? { scope } : {}),
      },
    };
  }

  return {
    ok: true,
    item: {
      ...(form.id ? { id: form.id } : {}),
      name,
      type: "icmp",
      host,
      interval_sec: intervalVal > 0 ? intervalVal : 0,
      ...(scope ? { scope } : {}),
    },
  };
}

export function formatProbeEndpoint(item: TestCatalogItem): string {
  const type = resolveProbeType(item);
  return type === "tcp" && Number(item.port) > 0 ? `${item.host}:${item.port}` : item.host;
}

export function formatProbeInterval(item: TestCatalogItem, locale: Locale): string {
  const sec = normalizeProbeInterval(item.interval_sec);
  const isEn = locale === "en-US";
  if (sec > 0) return isEn ? `${sec}s` : `${sec} 秒`;
  if (resolveProbeType(item) === "tcp") {
    return isEn ? `${DEFAULT_TCP_INTERVAL}s (default)` : `${DEFAULT_TCP_INTERVAL} 秒（默认）`;
  }
  return isEn ? "Continuous" : "持续";
}

export function countMatchedNodes(
  item: TestCatalogItem,
  nodes: NodeView[]
): { total: number; scoped: number; manual: number } {
  const scope = normalizeProbeScope(item.scope);
  const excludeSet = new Set(scope?.exclude || []);
  const includeNodeSet = new Set(scope?.nodes || []);
  const includeGroups = scope?.groups || [];
  const testId = String(item.id || "").trim();

  let scoped = 0;
  let manual = 0;
  let total = 0;

  for (const node of nodes) {
    const id = resolveNodeId(node);
    if (!id) continue;

    let hitScope = false;
    if (scope && !excludeSet.has(id)) {
      if (scope.mode === "all") {
        hitScope = true;
      } else if (scope.mode === "include") {
        if (includeNodeSet.has(id)) {
          hitScope = true;
        } else if (includeGroups.length > 0) {
          const nodeSels = resolveNodeSelectionValues(node);
          hitScope = includeGroups.some((pattern) =>
            pattern.includes(":")
              ? nodeSels.includes(pattern)
              : nodeSels.some((sel) => sel === pattern || sel.startsWith(`${pattern}:`))
          );
        }
      }
    }

    const hitManual = Boolean(
      testId && (node.test_selections || []).some((sel) => sel?.test_id === testId)
    );

    if (hitScope) scoped += 1;
    if (hitManual) manual += 1;
    if (hitScope || hitManual) total += 1;
  }

  return { total, scoped, manual };
}
