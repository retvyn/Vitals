import type { AdminBootPayload, ApiErrorPayload } from "./types.ts";
import { normalizeBasePath } from "./validation.ts";

export { normalizeBasePath };

declare global {
  interface Window {
    __VITALS_ADMIN_BOOT__?: AdminBootPayload;
  }
}

const ADMIN_TOKEN_KEY = "vitals_admin_token";

type AdminUnauthorizedListener = () => void;
const adminUnauthorizedListeners = new Set<AdminUnauthorizedListener>();

export class AdminApiError extends Error {
  status: number;
  retryAfterSec?: number;

  constructor(message: string, status: number, retryAfterSec?: number) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

export function getStoredAdminToken(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(ADMIN_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredAdminToken(token: string): void {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.sessionStorage.setItem(ADMIN_TOKEN_KEY, "session");
      return;
    }
    window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    // Ignore restricted sessionStorage environments.
  }
}

export function addAdminUnauthorizedListener(listener: AdminUnauthorizedListener): () => void {
  adminUnauthorizedListeners.add(listener);
  return () => {
    adminUnauthorizedListeners.delete(listener);
  };
}

export function notifyAdminUnauthorized(): void {
  for (const listener of Array.from(adminUnauthorizedListeners)) {
    listener();
  }
}

export function readAdminBootPayload(): AdminBootPayload {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {};
  }
  const meta = document.querySelector('meta[name="vitals-admin-boot"]');
  const encoded = meta?.getAttribute("content")?.trim();
  if (encoded) {
    try {
      return JSON.parse(window.atob(encoded)) as AdminBootPayload;
    } catch {
      // Fallback to window.__VITALS_ADMIN_BOOT__
    }
  }
  const payload = window.__VITALS_ADMIN_BOOT__;
  return payload && typeof payload === "object" ? payload : {};
}

export function readPublicApiBase(): string {
  if (typeof document === "undefined") return "";
  const raw = document.querySelector('meta[name="vitals-api-base"]')?.getAttribute("content")?.trim() || "";
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, "");
  }
  return normalizeBasePath(raw);
}

function adminBasePath(): string {
  return normalizeBasePath(readAdminBootPayload().base_path || "");
}

export function apiPath(path: string, scope: "public" | "admin" = "admin"): string {
  if (!path.startsWith("/")) return path;
  if (scope === "public") {
    const publicBase = readPublicApiBase();
    return publicBase ? `${publicBase}${path}` : path;
  }
  const basePath = adminBasePath();
  return basePath ? `${basePath}${path}` : path;
}

export function buildSocketURL(scope: "public" | "admin"): string {
  if (typeof window === "undefined") return "";
  const query = scope === "admin" ? "?scope=admin" : "";
  if (scope === "public") {
    const publicBase = readPublicApiBase();
    if (/^https?:\/\//i.test(publicBase)) {
      return `${publicBase.replace(/^http/i, "ws")}/ws${query}`;
    }
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${window.location.host}${publicBase}/ws${query}`;
  }
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${window.location.host}${apiPath("/ws", "admin")}${query}`;
}

export function adminAppLocation(adminPath: string): string {
  const normalized = normalizeBasePath(adminPath);
  if (!normalized) return "";
  const nextPath = `${apiPath(normalized, "admin")}/`;
  if (typeof window === "undefined") return nextPath;
  return `${nextPath}${window.location.search}${window.location.hash}`;
}

export function publicMonitorPath(): string {
  const basePath = adminBasePath();
  return basePath ? `${basePath}/` : "/";
}

function normalizeSafePublicHref(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed || trimmed.startsWith("//") || trimmed.includes("\\")) return "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return "";
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/")) return trimmed;
  return "";
}

/**
 * Resolves the target URL when opening the public status page from the admin console:
 * 1. Explicitly configured public status page URL (`public_url`)
 * 2. Explicitly configured Agent Endpoint URL (`agent_endpoint`)
 * 3. Default relative public path (`/` or `${adminBasePath}/`)
 */
export function resolvePublicMonitorURL(
  settings?: { public_url?: string | null; agent_endpoint?: string | null } | null,
): string {
  const explicitPublic = normalizeSafePublicHref(settings?.public_url);
  if (explicitPublic) return explicitPublic;
  const configuredAgent = normalizeSafePublicHref(settings?.agent_endpoint);
  if (configuredAgent) return configuredAgent;
  return publicMonitorPath();
}

export function adminOAuthLoginLocation(providerID: string, returnTo = ""): string {
  const params = new URLSearchParams({ provider: providerID });
  if (returnTo.trim()) {
    params.set("return_to", returnTo.trim());
  }
  return `${apiPath("/api/v1/login/oauth/start", "admin")}?${params.toString()}`;
}

export async function parseErrorMessage(resp: Response, fallback: string): Promise<string> {
  try {
    const payload = (await resp.json()) as ApiErrorPayload;
    if (payload?.error) return payload.error;
  } catch {
    // Non-JSON response body
  }
  return fallback;
}

export async function unwrapResponse<T>(resp: Response, fallback: string): Promise<T> {
  if (!resp.ok) {
    const retryAfterHeader = resp.headers.get("Retry-After");
    const retryAfterSec = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : undefined;
    const message = await parseErrorMessage(resp, fallback);
    throw new AdminApiError(
      message,
      resp.status,
      Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
    );
  }
  return (await resp.json()) as T;
}

export async function adminFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const resp = await fetch(apiPath(path, "admin"), {
    ...init,
    headers,
    credentials: "same-origin",
  });
  if (resp.status === 401) {
    setStoredAdminToken("");
    notifyAdminUnauthorized();
  }
  return resp;
}
