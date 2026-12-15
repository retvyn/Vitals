import { GitHubIcon, OIDCIcon, SensitiveInput } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import type { SettingsView } from "@/lib/types";
import { EditorialSectionGrid, OpsFieldRow, OpsSwitchRow, bi } from "../ops-shared";
import type { AdminAuthDraft } from "./settings-model";
import type { BasicFieldErrors } from "./settings-validation";

export interface OAuthProvidersCardsProps {
  auth: AdminAuthDraft;
  settings: SettingsView | null;
  fieldErrors: BasicFieldErrors;
  disabled: boolean;
  onAuthChange: <K extends keyof AdminAuthDraft>(field: K, value: AdminAuthDraft[K]) => void;
}

export function OAuthProvidersCards({
  auth,
  settings,
  fieldErrors,
  disabled,
  onAuthChange,
}: OAuthProvidersCardsProps) {
  const { locale, t } = useI18n();
  const savedGithubClientID = (settings?.admin_auth?.github?.client_id || "").trim();
  const githubSecretSet = Boolean(
    settings?.admin_auth?.github?.enabled &&
    savedGithubClientID &&
    auth.githubClientID.trim() === savedGithubClientID
  );
  const savedOidcClientID = (settings?.admin_auth?.oidc?.client_id || "").trim();
  const savedOidcIssuer = (settings?.admin_auth?.oidc?.issuer_url || "").trim();
  const oidcSecretSet = Boolean(
    settings?.admin_auth?.oidc?.enabled &&
    savedOidcClientID &&
    auth.oidcClientID.trim() === savedOidcClientID &&
    auth.oidcIssuerURL.trim() === savedOidcIssuer
  );

  return (
    <>
      <EditorialSectionGrid
        title={
          <span className="inline-flex items-center gap-2">
            <GitHubIcon className="size-4 text-foreground" />
            <span>GitHub OAuth2</span>
          </span>
        }
        badge={
          auth.githubEnabled ? (
            <Badge variant="terminal">{bi(locale, "已启用", "Active")}</Badge>
          ) : (
            <Badge variant="outline" className="text-muted-foreground">
              {t("common.disabled")}
            </Badge>
          )
        }
        description={bi(
          locale,
          "仅允许命中白名单的 GitHub 账号登录后台。",
          "Restrict admin access to allowlisted GitHub accounts."
        )}
      >
        <OpsSwitchRow label={t("common.enabled")} htmlFor="settings-github-enabled">
          <Switch
            id="settings-github-enabled"
            checked={auth.githubEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => onAuthChange("githubEnabled", Boolean(checked))}
          />
        </OpsSwitchRow>
        <OpsFieldRow label={bi(locale, "显示名称", "Display Name")} htmlFor="settings-github-name">
          <Input
            id="settings-github-name"
            value={auth.githubDisplayName}
            disabled={disabled}
            onChange={(e) => onAuthChange("githubDisplayName", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label="Client ID"
          htmlFor="settings-github-client-id"
          error={fieldErrors.githubClientID}
          required={auth.githubEnabled}
        >
          <Input
            id="settings-github-client-id"
            value={auth.githubClientID}
            disabled={disabled}
            autoComplete="off"
            className="font-mono text-xs"
            aria-invalid={Boolean(fieldErrors.githubClientID) || undefined}
            onChange={(e) => onAuthChange("githubClientID", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label="Client Secret"
          htmlFor="settings-github-client-secret"
          hint={bi(locale, "留空保留现有密钥。", "Leave blank to keep existing secret.")}
          error={fieldErrors.githubClientSecret}
          required={auth.githubEnabled && !githubSecretSet}
        >
          <SensitiveInput
            id="settings-github-client-secret"
            value={auth.githubClientSecret}
            isSet={githubSecretSet}
            disabled={disabled}
            invalid={Boolean(fieldErrors.githubClientSecret)}
            onChange={(val) => onAuthChange("githubClientSecret", val)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label="Scopes"
          htmlFor="settings-github-scopes"
          hint={bi(locale, "每行或逗号分隔。", "One per line or comma-separated.")}
        >
          <Textarea
            id="settings-github-scopes"
            rows={2}
            value={auth.githubScopes}
            disabled={disabled}
            placeholder={"read:user\nuser:email"}
            className="font-mono text-xs"
            onChange={(e) => onAuthChange("githubScopes", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label={bi(locale, "允许的用户名", "Allowed Logins")}
          htmlFor="settings-github-allowed-logins"
          error={fieldErrors.githubAllowlist}
        >
          <Textarea
            id="settings-github-allowed-logins"
            rows={2}
            value={auth.githubAllowedLogins}
            disabled={disabled}
            placeholder="octocat"
            className="font-mono text-xs"
            onChange={(e) => onAuthChange("githubAllowedLogins", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label={bi(locale, "允许的邮箱", "Allowed Emails")}
          htmlFor="settings-github-allowed-emails"
        >
          <Textarea
            id="settings-github-allowed-emails"
            rows={2}
            value={auth.githubAllowedEmails}
            disabled={disabled}
            placeholder="admin@example.com"
            className="font-mono text-xs"
            onChange={(e) => onAuthChange("githubAllowedEmails", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label={bi(locale, "允许的邮箱域名", "Allowed Email Domains")}
          htmlFor="settings-github-allowed-domains"
        >
          <Textarea
            id="settings-github-allowed-domains"
            rows={2}
            value={auth.githubAllowedEmailDomains}
            disabled={disabled}
            placeholder="example.com"
            className="font-mono text-xs"
            onChange={(e) => onAuthChange("githubAllowedEmailDomains", e.target.value)}
          />
        </OpsFieldRow>
        <OpsSwitchRow
          label={bi(locale, "要求已验证邮箱", "Require Verified Email")}
          htmlFor="settings-github-verified"
        >
          <Switch
            id="settings-github-verified"
            checked={auth.githubRequireVerifiedEmail}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onAuthChange("githubRequireVerifiedEmail", Boolean(checked))
            }
          />
        </OpsSwitchRow>
      </EditorialSectionGrid>

      <EditorialSectionGrid
        title={
          <span className="inline-flex items-center gap-2">
            <OIDCIcon className="size-4 text-foreground" />
            <span>{bi(locale, "自定义 OIDC", "OpenID Connect (OIDC)")}</span>
          </span>
        }
        badge={
          auth.oidcEnabled ? (
            <Badge variant="terminal">{bi(locale, "已启用", "Active")}</Badge>
          ) : (
            <Badge variant="outline" className="text-muted-foreground">
              {t("common.disabled")}
            </Badge>
          )
        }
        description={bi(
          locale,
          "接入 Google、Authelia、Zitadel、Keycloak 等标准 OIDC。",
          "Connect Google, Authelia, Zitadel, Keycloak, or any standard OIDC issuer."
        )}
      >
        <OpsSwitchRow label={t("common.enabled")} htmlFor="settings-oidc-enabled">
          <Switch
            id="settings-oidc-enabled"
            checked={auth.oidcEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => onAuthChange("oidcEnabled", Boolean(checked))}
          />
        </OpsSwitchRow>
        <OpsFieldRow label={bi(locale, "显示名称", "Display Name")} htmlFor="settings-oidc-name">
          <Input
            id="settings-oidc-name"
            value={auth.oidcDisplayName}
            disabled={disabled}
            onChange={(e) => onAuthChange("oidcDisplayName", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label="Issuer URL"
          htmlFor="settings-oidc-issuer-url"
          hint={bi(locale, "须为公网 https:// 地址。", "Must be a public https:// URL.")}
          error={fieldErrors.oidcIssuerURL}
          required={auth.oidcEnabled}
        >
          <Input
            id="settings-oidc-issuer-url"
            type="url"
            value={auth.oidcIssuerURL}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://accounts.google.com"
            className="font-mono text-xs"
            aria-invalid={Boolean(fieldErrors.oidcIssuerURL) || undefined}
            onChange={(e) => onAuthChange("oidcIssuerURL", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label="Client ID"
          htmlFor="settings-oidc-client-id"
          error={fieldErrors.oidcClientID}
          required={auth.oidcEnabled}
        >
          <Input
            id="settings-oidc-client-id"
            value={auth.oidcClientID}
            disabled={disabled}
            autoComplete="off"
            className="font-mono text-xs"
            aria-invalid={Boolean(fieldErrors.oidcClientID) || undefined}
            onChange={(e) => onAuthChange("oidcClientID", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label="Client Secret"
          htmlFor="settings-oidc-client-secret"
          error={fieldErrors.oidcClientSecret}
          required={auth.oidcEnabled && !oidcSecretSet}
        >
          <SensitiveInput
            id="settings-oidc-client-secret"
            value={auth.oidcClientSecret}
            isSet={oidcSecretSet}
            disabled={disabled}
            invalid={Boolean(fieldErrors.oidcClientSecret)}
            onChange={(val) => onAuthChange("oidcClientSecret", val)}
          />
        </OpsFieldRow>
        <OpsFieldRow label="Scopes" htmlFor="settings-oidc-scopes">
          <Textarea
            id="settings-oidc-scopes"
            rows={2}
            value={auth.oidcScopes}
            disabled={disabled}
            placeholder={"openid\nemail\nprofile"}
            className="font-mono text-xs"
            onChange={(e) => onAuthChange("oidcScopes", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label={bi(locale, "允许的 Subject", "Allowed Subjects")}
          htmlFor="settings-oidc-allowed-subjects"
          error={fieldErrors.oidcAllowlist}
        >
          <Textarea
            id="settings-oidc-allowed-subjects"
            rows={2}
            value={auth.oidcAllowedSubjects}
            disabled={disabled}
            className="font-mono text-xs"
            onChange={(e) => onAuthChange("oidcAllowedSubjects", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label={bi(locale, "允许的邮箱", "Allowed Emails")}
          htmlFor="settings-oidc-allowed-emails"
        >
          <Textarea
            id="settings-oidc-allowed-emails"
            rows={2}
            value={auth.oidcAllowedEmails}
            disabled={disabled}
            placeholder="admin@example.com"
            className="font-mono text-xs"
            onChange={(e) => onAuthChange("oidcAllowedEmails", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label={bi(locale, "允许的邮箱域名", "Allowed Email Domains")}
          htmlFor="settings-oidc-allowed-domains"
        >
          <Textarea
            id="settings-oidc-allowed-domains"
            rows={2}
            value={auth.oidcAllowedEmailDomains}
            disabled={disabled}
            placeholder="example.com"
            className="font-mono text-xs"
            onChange={(e) => onAuthChange("oidcAllowedEmailDomains", e.target.value)}
          />
        </OpsFieldRow>
        <OpsSwitchRow
          label={bi(locale, "要求 email_verified", "Require email_verified")}
          htmlFor="settings-oidc-verified"
        >
          <Switch
            id="settings-oidc-verified"
            checked={auth.oidcRequireEmailVerified}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onAuthChange("oidcRequireEmailVerified", Boolean(checked))
            }
          />
        </OpsSwitchRow>
      </EditorialSectionGrid>
    </>
  );
}
