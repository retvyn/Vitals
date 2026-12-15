import { SensitiveInput } from "@/components/shared";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import type { SettingsView } from "@/lib/types";
import {
  EditorialBandStack,
  EditorialSectionGrid,
  OpsFieldRow,
  OpsNotice,
  OpsSwitchRow,
  bi,
} from "../ops-shared";
import { OAuthProvidersCards } from "./OAuthProvidersCards";
import type { AdminAuthDraft, BasicSettingsDraft } from "./settings-model";
import { isOAuthProviderReady, type BasicFieldErrors } from "./settings-validation";

export interface SecuritySectionProps {
  draft: BasicSettingsDraft;
  settings: SettingsView | null;
  fieldErrors: BasicFieldErrors;
  disabled: boolean;
  onChange: <K extends keyof BasicSettingsDraft>(field: K, value: BasicSettingsDraft[K]) => void;
  onAuthChange: <K extends keyof AdminAuthDraft>(field: K, value: AdminAuthDraft[K]) => void;
}

export function SecuritySection({
  draft,
  settings,
  fieldErrors,
  disabled,
  onChange,
  onAuthChange,
}: SecuritySectionProps) {
  const { locale, t } = useI18n();
  const auth = draft.adminAuth;
  const oauthReady = isOAuthProviderReady(auth, settings);
  const canDisablePassword = auth.githubEnabled || auth.oidcEnabled;
  const turnstileSecretSet = Boolean(settings?.turnstile_site_key);

  return (
    <EditorialBandStack>
      <EditorialSectionGrid
        title={bi(locale, "登录方式", "Sign-in Methods")}
        description={bi(
          locale,
          "控制本地密码登录与第三方单点登录（GitHub OAuth2 / OIDC）。",
          "Manage local password sign-in alongside OAuth2 / OIDC SSO."
        )}
        afterCard={
          !auth.passwordLoginEnabled ? (
            oauthReady ? (
              <OpsNotice title={bi(locale, "密码登录已关闭", "Password login disabled")}>
                {bi(
                  locale,
                  "建议先在无痕窗口验证 OAuth / OIDC 可用，再退出当前会话。",
                  "Verify OAuth/OIDC sign-in in a private window before signing out."
                )}
              </OpsNotice>
            ) : (
              <OpsNotice
                tone="critical"
                title={bi(
                  locale,
                  "无法保存：缺少可用登录方式",
                  "Cannot save: no valid login method"
                )}
              >
                {bi(
                  locale,
                  "请先补全已启用 OAuth / OIDC 的 Client ID、密钥与白名单。",
                  "Complete the enabled OAuth/OIDC provider before disabling password login."
                )}
              </OpsNotice>
            )
          ) : null
        }
      >
        <OpsSwitchRow
          label={t("admin.settings.passwordLogin")}
          htmlFor="settings-password-login"
          hint={bi(
            locale,
            "关闭前须至少配置完整一个 OAuth 或 OIDC 提供商。",
            "Requires at least one configured OAuth or OIDC provider before disabling."
          )}
        >
          <Switch
            id="settings-password-login"
            checked={auth.passwordLoginEnabled}
            disabled={disabled || (auth.passwordLoginEnabled && !canDisablePassword)}
            onCheckedChange={(checked) => onAuthChange("passwordLoginEnabled", Boolean(checked))}
          />
        </OpsSwitchRow>
      </EditorialSectionGrid>

      <OAuthProvidersCards
        auth={auth}
        settings={settings}
        fieldErrors={fieldErrors}
        disabled={disabled}
        onAuthChange={onAuthChange}
      />

      <EditorialSectionGrid
        title={t("admin.settings.bruteforce")}
        description={bi(
          locale,
          "连续登录失败超过阈值后临时锁定，设为 0 关闭。",
          "Temporarily lock repeated failed logins. Set max failures to 0 to disable."
        )}
      >
        <OpsFieldRow
          label={t("admin.settings.failLimit")}
          htmlFor="settings-login-fail-limit"
          error={fieldErrors.loginFailLimit}
        >
          <Input
            id="settings-login-fail-limit"
            type="number"
            min={0}
            value={draft.loginFailLimit}
            disabled={disabled}
            className="w-32 font-mono text-xs tabular-nums"
            aria-invalid={Boolean(fieldErrors.loginFailLimit) || undefined}
            onChange={(e) => onChange("loginFailLimit", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label={t("admin.settings.failWindow")}
          htmlFor="settings-login-fail-window"
          error={fieldErrors.loginFailWindow}
        >
          <div className="flex items-center gap-2">
            <Input
              id="settings-login-fail-window"
              type="number"
              min={1}
              max={43200}
              value={draft.loginFailWindow}
              disabled={disabled}
              className="w-32 font-mono text-xs tabular-nums"
              aria-invalid={Boolean(fieldErrors.loginFailWindow) || undefined}
              onChange={(e) => onChange("loginFailWindow", e.target.value)}
            />
            <span className="font-mono text-xs text-muted-foreground">
              {bi(locale, "分钟", "min")}
            </span>
          </div>
        </OpsFieldRow>
        <OpsFieldRow
          label={t("admin.settings.lockDuration")}
          htmlFor="settings-login-lock-minutes"
          error={fieldErrors.loginLockMinutes}
        >
          <div className="flex items-center gap-2">
            <Input
              id="settings-login-lock-minutes"
              type="number"
              min={1}
              max={43200}
              value={draft.loginLockMinutes}
              disabled={disabled}
              className="w-32 font-mono text-xs tabular-nums"
              aria-invalid={Boolean(fieldErrors.loginLockMinutes) || undefined}
              onChange={(e) => onChange("loginLockMinutes", e.target.value)}
            />
            <span className="font-mono text-xs text-muted-foreground">
              {bi(locale, "分钟", "min")}
            </span>
          </div>
        </OpsFieldRow>
      </EditorialSectionGrid>

      <EditorialSectionGrid
        title={t("admin.settings.turnstile")}
        description={bi(
          locale,
          "在登录页启用人机验证，清空 Site Key 即可停用。",
          "Enable Turnstile verification on login. Clear Site Key to disable."
        )}
      >
        <OpsFieldRow
          label="Site Key"
          htmlFor="settings-turnstile-site-key"
          error={fieldErrors.turnstileSiteKey}
        >
          <Input
            id="settings-turnstile-site-key"
            value={draft.turnstileSiteKey}
            disabled={disabled}
            autoComplete="off"
            placeholder="0x4AAAAA…"
            className="font-mono text-xs"
            aria-invalid={Boolean(fieldErrors.turnstileSiteKey) || undefined}
            onChange={(e) => onChange("turnstileSiteKey", e.target.value)}
          />
        </OpsFieldRow>
        <OpsFieldRow
          label="Secret Key"
          htmlFor="settings-turnstile-secret-key"
          error={fieldErrors.turnstileSecretKey}
        >
          <SensitiveInput
            id="settings-turnstile-secret-key"
            value={draft.turnstileSecretKey}
            isSet={turnstileSecretSet}
            disabled={disabled}
            invalid={Boolean(fieldErrors.turnstileSecretKey)}
            onChange={(val) => onChange("turnstileSecretKey", val)}
          />
        </OpsFieldRow>
      </EditorialSectionGrid>
    </EditorialBandStack>
  );
}
