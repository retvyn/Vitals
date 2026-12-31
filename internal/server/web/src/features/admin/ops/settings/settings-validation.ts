import type { Locale, SettingsView } from "@/lib/types";
import {
  MAX_LOGIN_DURATION_MINUTES,
  isValidOIDCIssuerURL,
  validateAdminPathInput,
  validateAgentEndpointInput,
  validatePublicImageURL,
  validatePublicSiteURLInput,
} from "@/lib/validation";
import { bi } from "../ops-shared";
import { parseListValue, type AdminAuthDraft, type BasicSettingsDraft } from "./settings-model";

export type BasicErrorField =
  | "adminPath"
  | "adminUser"
  | "adminPassConfirm"
  | "githubClientID"
  | "githubClientSecret"
  | "githubAllowlist"
  | "oidcIssuerURL"
  | "oidcClientID"
  | "oidcClientSecret"
  | "oidcAllowlist"
  | "loginFailLimit"
  | "loginFailWindow"
  | "loginLockMinutes"
  | "turnstileSiteKey"
  | "turnstileSecretKey"
  | "agentEndpoint"
  | "resourceHistoryDays"
  | "publicUrl"
  | "siteIcon"
  | "siteBackgroundImage";

export type BasicFieldErrors = Partial<Record<BasicErrorField, string>>;

export const BASIC_ERROR_ELEMENT_IDS: Record<BasicErrorField, string> = {
  adminPath: "settings-admin-path",
  adminUser: "settings-admin-user",
  adminPassConfirm: "settings-admin-pass-confirm",
  githubClientID: "settings-github-client-id",
  githubClientSecret: "settings-github-client-secret",
  githubAllowlist: "settings-github-allowed-logins",
  oidcIssuerURL: "settings-oidc-issuer-url",
  oidcClientID: "settings-oidc-client-id",
  oidcClientSecret: "settings-oidc-client-secret",
  oidcAllowlist: "settings-oidc-allowed-subjects",
  loginFailLimit: "settings-login-fail-limit",
  loginFailWindow: "settings-login-fail-window",
  loginLockMinutes: "settings-login-lock-minutes",
  turnstileSiteKey: "settings-turnstile-site-key",
  turnstileSecretKey: "settings-turnstile-secret-key",
  agentEndpoint: "settings-agent-endpoint",
  resourceHistoryDays: "settings-resource-history-days",
  publicUrl: "settings-public-url",
  siteIcon: "settings-site-icon",
  siteBackgroundImage: "settings-site-background-image",
};

function parseStrictInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const val = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(val) ? val : null;
}

export function isOAuthProviderReady(
  auth: AdminAuthDraft,
  settings?: SettingsView | null
): boolean {
  const ghAllow =
    parseListValue(auth.githubAllowedLogins).length > 0 ||
    parseListValue(auth.githubAllowedEmails).length > 0 ||
    parseListValue(auth.githubAllowedEmailDomains).length > 0;
  const oidcAllow =
    parseListValue(auth.oidcAllowedSubjects).length > 0 ||
    parseListValue(auth.oidcAllowedEmails).length > 0 ||
    parseListValue(auth.oidcAllowedEmailDomains).length > 0;
  const savedGhClientID = (settings?.admin_auth?.github?.client_id || "").trim();
  const ghHasSecret =
    Boolean(auth.githubClientSecret.trim()) ||
    Boolean(
      settings?.admin_auth?.github?.enabled &&
      savedGhClientID &&
      auth.githubClientID.trim() === savedGhClientID
    );
  const savedOidcClientID = (settings?.admin_auth?.oidc?.client_id || "").trim();
  const savedOidcIssuer = (settings?.admin_auth?.oidc?.issuer_url || "").trim();
  const oidcHasSecret =
    Boolean(auth.oidcClientSecret.trim()) ||
    Boolean(
      settings?.admin_auth?.oidc?.enabled &&
      savedOidcClientID &&
      auth.oidcClientID.trim() === savedOidcClientID &&
      auth.oidcIssuerURL.trim() === savedOidcIssuer
    );
  const ghReady =
    auth.githubEnabled && Boolean(auth.githubClientID.trim()) && ghHasSecret && ghAllow;
  const oidcReady =
    auth.oidcEnabled &&
    isValidOIDCIssuerURL(auth.oidcIssuerURL.trim()) &&
    Boolean(auth.oidcClientID.trim()) &&
    oidcHasSecret &&
    oidcAllow;
  return ghReady || oidcReady;
}

export interface SettingsValidationFailure {
  error: string;
  section: string;
  fieldErrors: BasicFieldErrors;
  firstField?: BasicErrorField;
}

export function validateBasicSettings(
  draft: BasicSettingsDraft,
  settings: SettingsView | null,
  locale: Locale
): SettingsValidationFailure | null {
  const pathErr = validateAdminPathInput(draft.adminPath, locale);
  if (pathErr) {
    return {
      error: pathErr,
      section: "credentials",
      fieldErrors: { adminPath: pathErr },
      firstField: "adminPath",
    };
  }
  if (!draft.adminUser.trim()) {
    const error = bi(locale, "管理员账号不能为空。", "Admin username cannot be empty.");
    return {
      error,
      section: "credentials",
      fieldErrors: { adminUser: error },
      firstField: "adminUser",
    };
  }
  if (draft.adminPass && draft.adminPass !== draft.adminPassConfirm) {
    const error = bi(locale, "两次输入的新密码不一致。", "Passwords do not match.");
    return {
      error,
      section: "credentials",
      fieldErrors: { adminPassConfirm: error },
      firstField: "adminPassConfirm",
    };
  }

  const auth = draft.adminAuth;
  const ghAllow =
    parseListValue(auth.githubAllowedLogins).length > 0 ||
    parseListValue(auth.githubAllowedEmails).length > 0 ||
    parseListValue(auth.githubAllowedEmailDomains).length > 0;
  const oidcAllow =
    parseListValue(auth.oidcAllowedSubjects).length > 0 ||
    parseListValue(auth.oidcAllowedEmails).length > 0 ||
    parseListValue(auth.oidcAllowedEmailDomains).length > 0;

  if (auth.githubEnabled) {
    if (!auth.githubClientID.trim()) {
      const error = bi(
        locale,
        "启用 GitHub OAuth 时必须填写 Client ID。",
        "GitHub OAuth requires a Client ID."
      );
      return {
        error,
        section: "security",
        fieldErrors: { githubClientID: error },
        firstField: "githubClientID",
      };
    }
    const savedClientID = (settings?.admin_auth?.github?.client_id || "").trim();
    const secretRequired =
      !savedClientID ||
      !settings?.admin_auth?.github?.enabled ||
      auth.githubClientID.trim() !== savedClientID;
    if (secretRequired && !auth.githubClientSecret.trim()) {
      const error = bi(
        locale,
        "启用 GitHub OAuth 时必须填写 Client Secret。",
        "GitHub OAuth requires a Client Secret."
      );
      return {
        error,
        section: "security",
        fieldErrors: { githubClientSecret: error },
        firstField: "githubClientSecret",
      };
    }
    if (!ghAllow) {
      const error = bi(
        locale,
        "启用 GitHub OAuth 时至少填写一个允许的用户名、邮箱或邮箱域名。",
        "Add at least one allowed login, email, or domain for GitHub OAuth."
      );
      return {
        error,
        section: "security",
        fieldErrors: { githubAllowlist: error },
        firstField: "githubAllowlist",
      };
    }
  }

  if (auth.oidcEnabled) {
    if (!isValidOIDCIssuerURL(auth.oidcIssuerURL.trim())) {
      const error = bi(
        locale,
        "Issuer URL 需为公网 https:// 地址（不含查询参数或锚点）。",
        "Issuer URL must be a public https:// URL without query or fragment."
      );
      return {
        error,
        section: "security",
        fieldErrors: { oidcIssuerURL: error },
        firstField: "oidcIssuerURL",
      };
    }
    if (!auth.oidcClientID.trim()) {
      const error = bi(
        locale,
        "启用自定义 OIDC 时必须填写 Client ID。",
        "OIDC requires a Client ID."
      );
      return {
        error,
        section: "security",
        fieldErrors: { oidcClientID: error },
        firstField: "oidcClientID",
      };
    }
    const savedIssuer = (settings?.admin_auth?.oidc?.issuer_url || "").trim();
    const savedClientID = (settings?.admin_auth?.oidc?.client_id || "").trim();
    const secretRequired =
      !savedClientID ||
      !settings?.admin_auth?.oidc?.enabled ||
      auth.oidcClientID.trim() !== savedClientID ||
      auth.oidcIssuerURL.trim() !== savedIssuer;
    if (secretRequired && !auth.oidcClientSecret.trim()) {
      const error = bi(
        locale,
        "启用自定义 OIDC 时必须填写 Client Secret。",
        "OIDC requires a Client Secret."
      );
      return {
        error,
        section: "security",
        fieldErrors: { oidcClientSecret: error },
        firstField: "oidcClientSecret",
      };
    }
    if (!oidcAllow) {
      const error = bi(
        locale,
        "启用自定义 OIDC 时至少填写一个允许的 Subject、邮箱或邮箱域名。",
        "Add at least one allowed subject, email, or domain for OIDC."
      );
      return {
        error,
        section: "security",
        fieldErrors: { oidcAllowlist: error },
        firstField: "oidcAllowlist",
      };
    }
  }

  if (!auth.passwordLoginEnabled && !auth.githubEnabled && !auth.oidcEnabled) {
    const error = bi(
      locale,
      "已关闭密码登录且未启用任何 OAuth / OIDC，请至少保留一种登录方式。",
      "At least one login method (password, GitHub OAuth, or OIDC) must remain enabled."
    );
    return { error, section: "security", fieldErrors: {} };
  }

  const failLimit = parseStrictInt(draft.loginFailLimit);
  if (failLimit === null || failLimit < 0) {
    const error = bi(
      locale,
      "最大失败次数需为大于或等于 0 的整数。",
      "Max failed attempts must be an integer >= 0."
    );
    return {
      error,
      section: "security",
      fieldErrors: { loginFailLimit: error },
      firstField: "loginFailLimit",
    };
  }
  const failWin = parseStrictInt(draft.loginFailWindow);
  if (failWin === null || failWin < 1 || failWin > MAX_LOGIN_DURATION_MINUTES) {
    const error = bi(
      locale,
      "统计窗口需为 1 - 43200 分钟之间的整数。",
      "Window must be an integer between 1 and 43200 minutes."
    );
    return {
      error,
      section: "security",
      fieldErrors: { loginFailWindow: error },
      firstField: "loginFailWindow",
    };
  }
  const lockMin = parseStrictInt(draft.loginLockMinutes);
  if (lockMin === null || lockMin < 1 || lockMin > MAX_LOGIN_DURATION_MINUTES) {
    const error = bi(
      locale,
      "锁定时长需为 1 - 43200 分钟之间的整数。",
      "Lockout duration must be an integer between 1 and 43200 minutes."
    );
    return {
      error,
      section: "security",
      fieldErrors: { loginLockMinutes: error },
      firstField: "loginLockMinutes",
    };
  }

  const savedSiteKey = (settings?.turnstile_site_key || "").trim();
  const nextSiteKey = draft.turnstileSiteKey.trim();
  const nextSecretKey = draft.turnstileSecretKey.trim();
  if (nextSiteKey && !nextSecretKey && (!savedSiteKey || nextSiteKey !== savedSiteKey)) {
    const error = !savedSiteKey
      ? bi(
          locale,
          "启用 Turnstile 时必须同时填写 Secret Key。",
          "Turnstile Secret Key is required when enabling Turnstile."
        )
      : bi(
          locale,
          "更换 Site Key 时必须同时填写新的 Secret Key。",
          "Enter a new Secret Key when changing Turnstile Site Key."
        );
    return {
      error,
      section: "security",
      fieldErrors: { turnstileSecretKey: error },
      firstField: "turnstileSecretKey",
    };
  }
  if (!nextSiteKey && nextSecretKey) {
    const error = bi(
      locale,
      "填写 Secret Key 时必须同时填写 Site Key。",
      "Turnstile Site Key is required when Secret Key is provided."
    );
    return {
      error,
      section: "security",
      fieldErrors: { turnstileSiteKey: error },
      firstField: "turnstileSiteKey",
    };
  }

  const endpointErr = validateAgentEndpointInput(draft.agentEndpoint, locale);
  if (endpointErr) {
    return {
      error: endpointErr,
      section: "agent",
      fieldErrors: { agentEndpoint: endpointErr },
      firstField: "agentEndpoint",
    };
  }

  const siteErrors: BasicFieldErrors = {};
  const publicUrlErr = validatePublicSiteURLInput(draft.publicUrl, locale);
  if (publicUrlErr) siteErrors.publicUrl = publicUrlErr;
  const iconErr = validatePublicImageURL(draft.siteIcon, "站点 Icon", locale);
  if (iconErr) siteErrors.siteIcon = iconErr;
  const bgErr = validatePublicImageURL(draft.siteBackgroundImage, "首页背景图", locale);
  if (bgErr) siteErrors.siteBackgroundImage = bgErr;
  if (publicUrlErr || iconErr || bgErr) {
    return {
      error: publicUrlErr || iconErr || bgErr || "",
      section: "site",
      fieldErrors: siteErrors,
      firstField: publicUrlErr ? "publicUrl" : iconErr ? "siteIcon" : "siteBackgroundImage",
    };
  }
  return null;
}

const SERVER_ERROR_SECTIONS: ReadonlyArray<readonly [string, string]> = [
  ["turnstile", "security"],
  ["login_fail", "security"],
  ["login_lock", "security"],
  ["oauth", "security"],
  ["oidc", "security"],
  ["admin_auth", "security"],
  ["agent_endpoint", "agent"],
  ["agent endpoint", "agent"],
  ["agent_token", "agent"],
  ["resource_history_days", "agent"],
  ["admin_path", "credentials"],
  ["admin path", "credentials"],
  ["admin_user", "credentials"],
  ["admin_pass", "credentials"],
  ["public_url", "site"],
  ["site_icon", "site"],
  ["site_background_image", "site"],
];

export function mapServerErrorSections(message: string): string[] {
  const normalized = message.toLowerCase();
  const out = new Set<string>();
  for (const [keyword, sec] of SERVER_ERROR_SECTIONS) {
    if (normalized.includes(keyword)) out.add(sec);
  }
  return Array.from(out);
}
