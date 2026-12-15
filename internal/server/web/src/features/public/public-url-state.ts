export const DEFAULT_GROUP = "ALL";
export const REGION_GROUP = "C&R";
export const UNCONFIGURED_CHILD = "__unconfigured__";
export const VIEW_MODE_STORAGE_KEY = "vitals_public_view_mode";

export type PublicStatusFilter = "all" | "online" | "offline";
export type PublicViewMode = "specimen" | "ledger" | "constellation";

export interface PublicUrlState {
  group: string;
  status: PublicStatusFilter;
  node: string;
}

export function readPublicUrlState(): PublicUrlState {
  if (typeof window === "undefined") {
    return { group: DEFAULT_GROUP, status: "all", node: "" };
  }
  const params = new URLSearchParams(window.location.search);
  const rawGroup = (params.get("group") || "").trim();
  const rawStatus = (params.get("status") || "").trim().toLowerCase();
  const rawNode = (params.get("node") || "").trim();
  const status: PublicStatusFilter =
    rawStatus === "online" || rawStatus === "offline" ? rawStatus : "all";
  return {
    group: rawGroup || DEFAULT_GROUP,
    status,
    node: rawNode,
  };
}

export function writePublicUrlState(
  next: PublicUrlState,
  historyMode: "push" | "replace" = "push",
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
  } else {
    url.searchParams.set("node", next.node);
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
