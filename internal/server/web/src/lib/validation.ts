import { countChannelsMissingRequired, type ChannelCompletenessView } from "./notify-channels.ts";
import {
  URL_SCHEME_RE,
  hasControlChar,
  hasPathTraversalSegment,
  isAmbiguousIPv4LiteralHost,
  isPrivateOrReservedHostLiteral,
  normalizeHTTPURLInput,
  parseValidHTTPURL,
  pathUnescapeOnce,
  unescapePath,
} from "./validation-url.ts";

export { isAmbiguousIPv4LiteralHost, normalizeHTTPURLInput };

export const MAX_LOGIN_DURATION_MINUTES = 43200;

const RESERVED_ADMIN_PATHS = ["/api", "/assets", "/ws", "/dashboard"] as const;

function hasInvalidBasePathChar(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (char === "?" || char === "#" || code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function normalizeBasePath(value: string): string {
  let path = String(value || "").trim();
  if (!path || path.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(path)) {
    return "";
  }
  let settled = false;
  for (let i = 0; i < 4; i += 1) {
    try {
      const decoded = decodeURIComponent(path);
      if (decoded === path) {
        settled = true;
        break;
      }
      path = decoded;
      if (hasInvalidBasePathChar(path)) {
        return "";
      }
    } catch {
      return "";
    }
  }
  if (!settled) {
    return "";
  }
  if (!path.startsWith("/")) {
    path = `/${path}`;
  }
  if (hasInvalidBasePathChar(path)) {
    return "";
  }
  const segments = path.split("/").filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment === "." || segment === ".." || segment.includes(":") || segment.includes("\\"),
    )
  ) {
    return "";
  }
  return `/${segments.join("/")}`;
}

export function validatePublicImageURL(
  raw: string,
  fieldLabel: "站点 Icon" | "首页背景图" = "站点 Icon",
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const prefix = fieldLabel === "站点 Icon" ? "站点 Icon " : "首页背景图";
  if (trimmed.startsWith("//")) return `${prefix}不能使用协议相对 URL。`;
  if (trimmed.includes("\\") || hasControlChar(trimmed)) return `${prefix}地址格式无效。`;

  const schemeMatch = URL_SCHEME_RE.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== "http" && scheme !== "https") return `${prefix}需为 http/https 或相对路径。`;
    const parts = parseValidHTTPURL(trimmed, { disallowFragment: true });
    if (!parts) return `${prefix}地址格式无效。`;
    return hasPathTraversalSegment(parts.rawPath) ? `${prefix}不能包含路径穿越。` : null;
  }

  const hashIdx = trimmed.indexOf("#");
  if (hashIdx >= 0 && trimmed.slice(hashIdx + 1) !== "") return `${prefix}地址格式无效。`;
  const beforeHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const rawPath = beforeHash.split("?", 1)[0];
  if (
    pathUnescapeOnce(rawPath) === null ||
    (!rawPath.startsWith("/") && rawPath.split("/")[0].includes(":"))
  ) {
    return `${prefix}地址格式无效。`;
  }
  return hasPathTraversalSegment(rawPath) ? `${prefix}不能包含路径穿越。` : null;
}

function validateHTTPBaseURLInput(raw: string, label: string): string | null {
  const trimmed = normalizeHTTPURLInput(raw);
  if (!trimmed) return null;
  if (hasControlChar(trimmed)) return `${label}格式无效。`;
  const schemeMatch = URL_SCHEME_RE.exec(trimmed);
  if (!schemeMatch) return `${label}格式无效。`;
  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== "http" && scheme !== "https") return `${label}需为 http:// 或 https:// 地址。`;
  return parseValidHTTPURL(trimmed, { disallowQuery: true, disallowFragment: true })
    ? null
    : `${label}格式无效。`;
}

export function validateAgentEndpointInput(raw: string): string | null {
  return validateHTTPBaseURLInput(raw, "Agent 对接地址");
}

export function validatePublicSiteURLInput(raw: string): string | null {
  return validateHTTPBaseURLInput(raw, "站点公开页地址");
}

export function isValidOIDCIssuerURL(raw: string): boolean {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    hasControlChar(trimmed) ||
    /\s/.test(trimmed) ||
    trimmed.includes("?") ||
    trimmed.includes("#")
  ) {
    return false;
  }
  const parts = parseValidHTTPURL(trimmed, {
    httpsOnly: true,
    disallowQuery: true,
    disallowFragment: true,
  });
  return Boolean(parts && !isPrivateOrReservedHostLiteral(parts.rawHostname));
}

export function validateAdminPathInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "后台路径不能为空。";
  if (
    /\s/.test(trimmed) ||
    hasControlChar(trimmed) ||
    trimmed.startsWith("//") ||
    /[?#]/.test(trimmed) ||
    URL_SCHEME_RE.test(trimmed)
  ) {
    return "后台路径不能包含空格、:、\\、?、#、// 或路径穿越。";
  }
  const decoded = unescapePath(trimmed, 3);
  const rawSegments = decoded.value.split("/");
  if (
    !decoded.ok ||
    /\s/.test(decoded.value) ||
    hasControlChar(decoded.value) ||
    /[?#]/.test(decoded.value) ||
    rawSegments.some(
      (s) => s === "." || s === ".." || s.includes(":") || s.includes("\\") || hasControlChar(s),
    )
  ) {
    return "后台路径不能包含空格、:、\\、?、#、// 或路径穿越。";
  }
  const segments = rawSegments.filter(Boolean);
  if (segments.length === 0) return "后台路径不能为根路径 /。";
  const normalized = `/${segments.join("/")}`;
  if (RESERVED_ADMIN_PATHS.some((p) => normalized === p || normalized.startsWith(`${p}/`))) {
    return "后台路径不能与 /api、/assets、/ws 或 /dashboard 冲突。";
  }
  return null;
}

export function isValidHTTPURL(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function isValidHTTPSURL(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function isLoopbackAgentHost(endpoint: string): boolean {
  const raw = endpoint.trim();
  if (!raw) return false;
  let hostname: string;
  try {
    hostname = new URL(raw).hostname;
  } catch {
    return false;
  }
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "0:0:0:0:0:0:0:1" || host === "::" || host === "0.0.0.0") {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4 || ipv4[1] !== "127") return false;
  return ipv4.slice(1).every((part) => Number(part) <= 255);
}

export interface ImportedSecretsRecoverySummary {
  missingChannelCount: number;
  disabledOAuthProviders: string[];
  missingAIProviderCount: number;
}

export function inspectImportedSecretsRecovery(
  settings:
    | {
        notify_channels?: ChannelCompletenessView[] | null;
        admin_auth?: {
          github?: { enabled?: boolean; client_id?: string };
          oidc?: { enabled?: boolean; issuer_url?: string; client_id?: string };
        };
        ai_settings?: {
          openai?: { api_key_set?: boolean; base_url?: string; model?: string };
          openai_compatibles?: Array<{ api_key_set?: boolean; base_url?: string; model?: string }>;
        };
      }
    | null
    | undefined,
): ImportedSecretsRecoverySummary {
  const missingChannelCount = countChannelsMissingRequired(settings);
  const disabledOAuthProviders: string[] = [];
  if (settings?.admin_auth?.github?.client_id?.trim() && !settings.admin_auth.github.enabled) {
    disabledOAuthProviders.push("GitHub OAuth");
  }
  if (
    (settings?.admin_auth?.oidc?.client_id?.trim() ||
      settings?.admin_auth?.oidc?.issuer_url?.trim()) &&
    !settings.admin_auth.oidc.enabled
  ) {
    disabledOAuthProviders.push("OIDC");
  }
  let missingAIProviderCount = 0;
  const openai = settings?.ai_settings?.openai;
  if (openai && !openai.api_key_set && (openai.base_url?.trim() || openai.model?.trim())) {
    missingAIProviderCount += 1;
  }
  for (const item of settings?.ai_settings?.openai_compatibles ?? []) {
    if (!item.api_key_set && (item.base_url?.trim() || item.model?.trim())) {
      missingAIProviderCount += 1;
    }
  }
  return {
    missingChannelCount,
    disabledOAuthProviders,
    missingAIProviderCount,
  };
}

export function hasImportedSecretsRecovery(summary: ImportedSecretsRecoverySummary): boolean {
  return (
    summary.missingChannelCount > 0 ||
    summary.disabledOAuthProviders.length > 0 ||
    summary.missingAIProviderCount > 0
  );
}

export function missingSecretChannelsNotice(
  settings: { notify_channels?: ChannelCompletenessView[] | null } | null | undefined,
): string {
  const missing = countChannelsMissingRequired(settings);
  return missing > 0 ? `${missing} 个通知渠道需要重新填写密钥` : "";
}

const SECRET_FIELD_KEYS = new Set([
  "admin_pass",
  "agent_token",
  "turnstile_secret_key",
  "alert_webhook",
  "alert_telegram_token",
  "client_secret",
  "api_key",
  "bot_token",
  "webhook",
  "sign_secret",
  "device_key",
  "password",
]);

/**
 * Strips raw secret values from settings-like objects before client-side diagnostics/export previews.
 */
export function redactSecretsInObject<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsInObject(item)) as unknown as T;
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "secrets" && v && typeof v === "object") {
      continue;
    }
    if (SECRET_FIELD_KEYS.has(k) && typeof v === "string" && v.length > 0) {
      out[k] = "[REDACTED]";
      continue;
    }
    out[k] = redactSecretsInObject(v);
  }
  return out as T;
}
