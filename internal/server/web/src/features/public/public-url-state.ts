export const DEFAULT_GROUP = "ALL";
export const REGION_GROUP = "C&R";
export const UNCONFIGURED_CHILD = "__unconfigured__";
export const VIEW_MODE_STORAGE_KEY = "vitals_public_view_mode";

export type PublicStatusFilter = "all" | "online" | "offline";
export type PublicViewMode = "specimen" | "ledger" | "constellation";
export type PublicInspectorTab = "runtime" | "latency" | "storage" | "silicon";

export interface PublicUrlState {
  group: string;
  status: PublicStatusFilter;
  node: string;
  tab?: PublicInspectorTab;
  view?: PublicViewMode;
  q?: string;
}

function parseTabParam(raw: string | null): PublicInspectorTab | undefined {
  const val = (raw || "").trim().toLowerCase();
  if (val === "probes" || val === "latency") return "latency";
  if (val === "storage") return "storage";
  if (val === "gpu" || val === "silicon") return "silicon";
  if (val === "overview" || val === "runtime") return "runtime";
  return undefined;
}

function serializeTabParam(tab: PublicInspectorTab | undefined): string | null {
  if (!tab || tab === "runtime") return null;
  if (tab === "latency") return "probes";
  if (tab === "silicon") return "gpu";
  return tab;
}

function parseViewParam(raw: string | null): PublicViewMode | undefined {
  const val = (raw || "").trim().toLowerCase();
  if (val === "ledger" || val === "list" || val === "table") return "ledger";
  if (val === "constellation" || val === "globe") return "constellation";
  if (val === "specimen" || val === "grid") return "specimen";
  return undefined;
}

export function readPublicUrlState(): PublicUrlState {
  if (typeof window === "undefined") {
    return { group: DEFAULT_GROUP, status: "all", node: "" };
  }
  const params = new URLSearchParams(window.location.search);
  const rawGroup = (params.get("group") || "").trim();
  const rawStatus = (params.get("status") || "").trim().toLowerCase();
  const rawNode = (params.get("node") || "").trim();
  const rawQ = (params.get("q") || "").trim();
  const view = parseViewParam(params.get("view"));
  const tab = rawNode ? parseTabParam(params.get("tab")) : undefined;
  const status: PublicStatusFilter =
    rawStatus === "online" || rawStatus === "offline" ? rawStatus : "all";
  return {
    group: rawGroup || DEFAULT_GROUP,
    status,
    node: rawNode,
    tab,
    view,
    q: rawQ || undefined,
  };
}

export function writePublicUrlState(
  next: PublicUrlState,
  historyMode: "push" | "replace" = "push"
): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (!next.group || next.group === DEFAULT_GROUP) {
    url.searchParams.delete("group");
  } else {
    url.searchParams.set("group", next.group);
  }
  if (!next.status || next.status === "all") {
    url.searchParams.delete("status");
  } else {
    url.searchParams.set("status", next.status);
  }
  if (!next.node) {
    url.searchParams.delete("node");
    url.searchParams.delete("tab");
  } else {
    url.searchParams.set("node", next.node);
    const serializedTab = serializeTabParam(next.tab);
    if (!serializedTab) {
      url.searchParams.delete("tab");
    } else {
      url.searchParams.set("tab", serializedTab);
    }
  }
  if (!next.view || next.view === "specimen") {
    url.searchParams.delete("view");
  } else {
    url.searchParams.set("view", next.view);
  }
  const trimmedQ = (next.q || "").trim();
  if (!trimmedQ) {
    url.searchParams.delete("q");
  } else {
    url.searchParams.set("q", trimmedQ);
  }
  const target = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (target === current) return;
  if (historyMode === "replace") {
    window.history.replaceState(null, "", target);
  } else {
    window.history.pushState(null, "", target);
  }
}

export function readStoredViewMode(): PublicViewMode {
  if (typeof window === "undefined") return "specimen";
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (raw === "ledger" || raw === "table") return "ledger";
    if (raw === "constellation") return "constellation";
    return "specimen";
  } catch {
    return "specimen";
  }
}

export function writeStoredViewMode(mode: PublicViewMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}
