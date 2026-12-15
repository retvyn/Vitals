import type {
  AdminAuthSettings,
  Locale,
  SettingsUpdate,
  SettingsView,
} from "@/lib/types";
import { adminAppLocation } from "@/lib/api";
import {
  hasImportedSecretsRecovery,
  normalizeHTTPURLInput,
  type ImportedSecretsRecoverySummary,
} from "@/lib/validation";

export const IMPORT_RECOVERY_STORAGE_KEY = "vitals_admin_import_recovery";
export const RESOURCE_HISTORY_OPTIONS = ["1", "7", "30"] as const;

export interface AdminAuthDraft {
  passwordLoginEnabled: boolean;
  githubEnabled: boolean;
  githubDisplayName: string;
  githubClientID: string;
  githubClientSecret: string;
  githubScopes: string;
  githubAllowedLogins: string;
  githubAllowedEmails: string;
  githubAllowedEmailDomains: string;
  githubRequireVerifiedEmail: boolean;
  oidcEnabled: boolean;
  oidcDisplayName: string;
  oidcIssuerURL: string;
  oidcClientID: string;
  oidcClientSecret: string;
  oidcScopes: string;
  oidcAllowedSubjects: string;
  oidcAllowedEmails: string;
  oidcAllowedEmailDomains: string;
  oidcRequireEmailVerified: boolean;
}

export interface BasicSettingsDraft {
  adminPath: string;
  adminUser: string;
  adminPass: string;
  adminPassConfirm: string;
  turnstileSiteKey: string;
  turnstileSecretKey: string;
  agentEndpoint: string;
  publicUrl: string;
  agentToken: string;
  resourceHistoryDays: string;
  siteTitle: string;
  siteIcon: string;
  siteBackgroundImage: string;
  homeTitle: string;
  homeSubtitle: string;
  locale: Locale;
  regionGroupEnabled: boolean;
  showConsoleButton: boolean;
  loginFailLimit: string;
  loginFailWindow: string;
  loginLockMinutes: string;
  adminAuth: AdminAuthDraft;
}

export function normalizeAdminPathCompare(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const prefixed = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return prefixed.replace(/\/+$/, "") || "/";
}

export function normalizeLocaleValue(value?: string): Locale {
  return value === "en-US" ? "en-US" : "zh-CN";
}

export function parseListValue(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function joinListValue(values?: string[]): string {
  return Array.isArray(values) ? values.join("\n") : "";
}

function toMinuteField(seconds?: number): string {
  return seconds ? String(Math.round(seconds / 60)) : "";
}

export function makeBasicSettingsDraft(settings: SettingsView | null): BasicSettingsDraft {
  const auth = settings?.admin_auth;
  const gh = auth?.github;
  const oidc = auth?.oidc;
  return {
    adminPath: settings?.admin_path || "",
    adminUser: settings?.admin_user || "",
    adminPass: "",
    adminPassConfirm: "",
    turnstileSiteKey: settings?.turnstile_site_key || "",
    turnstileSecretKey: "",
    agentEndpoint: settings?.agent_endpoint || "",
    publicUrl: settings?.public_url || "",
    agentToken: settings?.agent_token || "",
    resourceHistoryDays: String(settings?.resource_history_days || 7),
    siteTitle: settings?.site_title || "",
    siteIcon: settings?.site_icon || "",
    siteBackgroundImage: settings?.site_background_image || "",
    homeTitle: settings?.home_title || "",
    homeSubtitle: settings?.home_subtitle || "",
    locale: normalizeLocaleValue(settings?.locale),
    regionGroupEnabled: settings?.region_group_enabled !== false,
    showConsoleButton: Boolean(settings?.show_console_button),
    loginFailLimit: String(settings?.login_fail_limit || 0),
    loginFailWindow: toMinuteField(settings?.login_fail_window_sec),
    loginLockMinutes: toMinuteField(settings?.login_lock_sec),
    adminAuth: {
      passwordLoginEnabled: auth?.password_login_enabled !== false,
      githubEnabled: Boolean(gh?.enabled),
      githubDisplayName: gh?.display_name || "GitHub",
      githubClientID: gh?.client_id || "",
      githubClientSecret: "",
      githubScopes: joinListValue(gh?.scopes),
      githubAllowedLogins: joinListValue(gh?.allowed_logins),
      githubAllowedEmails: joinListValue(gh?.allowed_emails),
      githubAllowedEmailDomains: joinListValue(gh?.allowed_email_domains),
      githubRequireVerifiedEmail: Boolean(gh?.require_verified_email),
      oidcEnabled: Boolean(oidc?.enabled),
      oidcDisplayName: oidc?.display_name || "OpenID Connect",
      oidcIssuerURL: oidc?.issuer_url || "",
      oidcClientID: oidc?.client_id || "",
      oidcClientSecret: "",
      oidcScopes: joinListValue(oidc?.scopes),
      oidcAllowedSubjects: joinListValue(oidc?.allowed_subjects),
      oidcAllowedEmails: joinListValue(oidc?.allowed_emails),
      oidcAllowedEmailDomains: joinListValue(oidc?.allowed_email_domains),
      oidcRequireEmailVerified: Boolean(oidc?.require_email_verified),
    },
  };
}

export function buildAdminAuthPayload(auth: AdminAuthDraft): AdminAuthSettings {
  return {
    password_login_enabled: auth.passwordLoginEnabled,
    github: {
      enabled: auth.githubEnabled,
      display_name: auth.githubDisplayName.trim(),
      client_id: auth.githubClientID.trim(),
      client_secret: auth.githubClientSecret.trim(),
      scopes: parseListValue(auth.githubScopes),
      allowed_logins: parseListValue(auth.githubAllowedLogins),
      allowed_emails: parseListValue(auth.githubAllowedEmails),
      allowed_email_domains: parseListValue(auth.githubAllowedEmailDomains),
      require_verified_email: auth.githubRequireVerifiedEmail,
    },
    oidc: {
      enabled: auth.oidcEnabled,
      display_name: auth.oidcDisplayName.trim(),
      issuer_url: auth.oidcIssuerURL.trim(),
      client_id: auth.oidcClientID.trim(),
      client_secret: auth.oidcClientSecret.trim(),
      scopes: parseListValue(auth.oidcScopes),
      allowed_subjects: parseListValue(auth.oidcAllowedSubjects),
      allowed_emails: parseListValue(auth.oidcAllowedEmails),
      allowed_email_domains: parseListValue(auth.oidcAllowedEmailDomains),
      require_email_verified: auth.oidcRequireEmailVerified,
    },
  };
}

export function buildSettingsDiffPayload(
  draft: BasicSettingsDraft,
  settings: SettingsView | null,
): SettingsUpdate {
  const base = makeBasicSettingsDraft(settings);
  const payload: SettingsUpdate = {};

  if (draft.adminPath.trim() !== base.adminPath.trim()) payload.admin_path = draft.adminPath.trim();
  if (draft.adminUser.trim() && draft.adminUser.trim() !== base.adminUser.trim()) {
    payload.admin_user = draft.adminUser.trim();
  }
  if (draft.adminPass.trim()) payload.admin_pass = draft.adminPass.trim();
  if (JSON.stringify(draft.adminAuth) !== JSON.stringify(base.adminAuth)) {
    payload.admin_auth = buildAdminAuthPayload(draft.adminAuth);
  }
  if (draft.loginFailLimit.trim() !== base.loginFailLimit.trim() && draft.loginFailLimit.trim() !== "") {
    payload.login_fail_limit = Number.parseInt(draft.loginFailLimit, 10) || 0;
  }
  if (draft.loginFailWindow.trim() !== base.loginFailWindow.trim() && draft.loginFailWindow.trim() !== "") {
    payload.login_fail_window_sec = Math.max(Number.parseInt(draft.loginFailWindow, 10) || 0, 0) * 60;
  }
  if (draft.loginLockMinutes.trim() !== base.loginLockMinutes.trim() && draft.loginLockMinutes.trim() !== "") {
    payload.login_lock_sec = Math.max(Number.parseInt(draft.loginLockMinutes, 10) || 0, 0) * 60;
  }
  if (draft.turnstileSiteKey.trim() !== base.turnstileSiteKey.trim()) {
    payload.turnstile_site_key = draft.turnstileSiteKey.trim();
  }
  if (draft.turnstileSecretKey.trim()) payload.turnstile_secret_key = draft.turnstileSecretKey.trim();
  const nextAgentEndpoint = normalizeHTTPURLInput(draft.agentEndpoint);
  if (nextAgentEndpoint !== base.agentEndpoint.trim()) payload.agent_endpoint = nextAgentEndpoint;
  const nextPublicUrl = normalizeHTTPURLInput(draft.publicUrl);
  if (nextPublicUrl !== base.publicUrl.trim()) payload.public_url = nextPublicUrl;
  if (draft.agentToken.trim() && draft.agentToken.trim() !== base.agentToken.trim()) {
    payload.agent_token = draft.agentToken.trim();
  }
  if (draft.resourceHistoryDays !== base.resourceHistoryDays) {
    payload.resource_history_days = Number.parseInt(draft.resourceHistoryDays, 10) || 7;
  }
  if (draft.siteTitle.trim() !== base.siteTitle.trim()) payload.site_title = draft.siteTitle.trim();
  if (draft.siteIcon.trim() !== base.siteIcon.trim()) payload.site_icon = draft.siteIcon.trim();
  if (draft.siteBackgroundImage.trim() !== base.siteBackgroundImage.trim()) {
    payload.site_background_image = draft.siteBackgroundImage.trim();
  }
  if (draft.homeTitle.trim() !== base.homeTitle.trim()) payload.home_title = draft.homeTitle.trim();
  if (draft.homeSubtitle.trim() !== base.homeSubtitle.trim()) payload.home_subtitle = draft.homeSubtitle.trim();
  if (draft.locale !== base.locale) payload.locale = normalizeLocaleValue(draft.locale);
  if (draft.regionGroupEnabled !== base.regionGroupEnabled) {
    payload.region_group_enabled = draft.regionGroupEnabled;
  }
  if (draft.showConsoleButton !== base.showConsoleButton) {
    payload.show_console_button = draft.showConsoleButton;
  }
  return payload;
}

export function redirectIfAdminPathChanged(nextPath: string | undefined, prevPath: string): boolean {
  if (!nextPath || nextPath === prevPath || typeof window === "undefined") return false;
  const target = adminAppLocation(nextPath);
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (!target || target === current) return false;
  window.history.replaceState({}, "", target);
  window.setTimeout(() => window.location.replace(target), 600);
  return true;
}

export function storeImportRecovery(summary: ImportedSecretsRecoverySummary): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(IMPORT_RECOVERY_STORAGE_KEY, JSON.stringify(summary));
  } catch {
    // Ignore restricted sessionStorage environments
  }
}

export function loadStoredImportRecovery(): ImportedSecretsRecoverySummary | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(IMPORT_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(IMPORT_RECOVERY_STORAGE_KEY);
    const parsed = JSON.parse(raw) as Partial<ImportedSecretsRecoverySummary>;
    const summary: ImportedSecretsRecoverySummary = {
      missingChannelCount: Number(parsed.missingChannelCount) || 0,
      disabledOAuthProviders: Array.isArray(parsed.disabledOAuthProviders)
        ? parsed.disabledOAuthProviders.filter((x): x is string => typeof x === "string" && Boolean(x))
        : [],
      missingAIProviderCount: Number(parsed.missingAIProviderCount) || 0,
    };
    return hasImportedSecretsRecovery(summary) ? summary : null;
  } catch {
    return null;
  }
}
