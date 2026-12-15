import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminOAuthLoginLocation } from "@/lib/api";
import { normalizePublicIconURL } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { OAuthLoginProvider } from "@/lib/types";
import { LoginAlerts, LoginOAuthSection } from "./LoginOAuthAndAlerts";
import type { LoginErrorType } from "./LoginPage";
import { TurnstileWidget, type TurnstileWidgetHandle } from "./TurnstileWidget";

export interface LoginAuthCardProps {
  onLogin: (username: string, password: string, turnstileToken?: string) => Promise<boolean>;
  errorMessage: string;
  errorType: LoginErrorType;
  retryAfterSec: number;
  lockUntilMs: number;
  siteIcon?: string;
  oauthProviders: OAuthLoginProvider[];
  passwordLoginEnabled: boolean;
  loginConfigLoaded: boolean;
  turnstileSiteKey: string;
}

export function LoginAuthCard({
  onLogin,
  errorMessage,
  errorType,
  retryAfterSec,
  lockUntilMs,
  siteIcon,
  oauthProviders,
  passwordLoginEnabled,
  loginConfigLoaded,
  turnstileSiteKey,
}: LoginAuthCardProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [usernameError, setUsernameError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileError, setTurnstileError] = useState("");
  const [lockCountdown, setLockCountdown] = useState<{
    lockUntilMs: number;
    remainingSec: number;
  }>({ lockUntilMs: 0, remainingSec: 0 });
  const [iconFailed, setIconFailed] = useState(false);

  const usernameInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle | null>(null);

  const lockTimeLeft =
    errorType !== "locked"
      ? 0
      : lockUntilMs > 0
        ? lockCountdown.lockUntilMs === lockUntilMs
          ? lockCountdown.remainingSec
          : retryAfterSec
        : retryAfterSec;
  const isLocked = errorType === "locked" && lockTimeLeft > 0;

  useEffect(() => {
    if (errorType !== "locked" || lockUntilMs <= 0) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((lockUntilMs - Date.now()) / 1000));
      setLockCountdown({ lockUntilMs, remainingSec: remaining });
      return remaining;
    };
    if (tick() <= 0) return;
    const timer = window.setInterval(() => {
      if (tick() <= 0) {
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [errorType, lockUntilMs]);

  const customIcon = normalizePublicIconURL(siteIcon);

  const handleOAuthClick = (providerID: string) => {
    const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.location.assign(adminOAuthLoginLocation(providerID, returnTo));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!passwordLoginEnabled || submitting || isLocked) return;

    const trimmedUser = username.trim();
    const userErr = trimmedUser
      ? ""
      : isEn
        ? "Please enter your username."
        : "请输入管理员用户名。";
    const passErr =
      password.length > 0 ? "" : isEn ? "Please enter your password." : "请输入密码。";

    setUsernameError(userErr);
    setPasswordError(passErr);

    if (userErr) {
      usernameInputRef.current?.focus();
      return;
    }
    if (passErr) {
      passwordInputRef.current?.focus();
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setTurnstileError(
        isEn ? "Please complete the Turnstile verification first." : "请先完成人机验证。"
      );
      return;
    }

    setSubmitting(true);
    try {
      const ok = await onLogin(trimmedUser, password, turnstileToken);
      if (!ok && turnstileSiteKey) {
        turnstileRef.current?.reset();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="geist-card w-full p-6 sm:p-7">
      <div className="flex items-center justify-between gap-3 border-b border-border pb-4">
        <h2 className="font-heading text-[20px] leading-[1.2] font-[450] tracking-[-0.03em] text-foreground">
          {t("admin.login.title")}
        </h2>
        {customIcon && !iconFailed ? (
          <img
            alt=""
            src={customIcon}
            width={28}
            height={28}
            onError={() => setIconFailed(true)}
            className="size-7 shrink-0 rounded-[4px] object-cover"
            referrerPolicy="no-referrer"
          />
        ) : null}
      </div>

      <div className="space-y-4 pt-5">
        <LoginAlerts
          errorType={errorType}
          errorMessage={errorMessage}
          lockTimeLeft={lockTimeLeft}
        />

        <LoginOAuthSection
          oauthProviders={oauthProviders}
          passwordLoginEnabled={passwordLoginEnabled}
          loginConfigLoaded={loginConfigLoaded}
          isLocked={isLocked}
          onOAuthClick={handleOAuthClick}
        />

        {passwordLoginEnabled ? (
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label
                htmlFor="cm-login-username"
                className="text-[13px] font-normal text-[var(--ink-secondary)]"
              >
                {t("admin.login.username")}
              </Label>
              <Input
                ref={usernameInputRef}
                id="cm-login-username"
                name="username"
                autoComplete="username"
                spellCheck={false}
                className="h-10 bg-background"
                value={username}
                aria-invalid={Boolean(usernameError) || undefined}
                disabled={isLocked || submitting}
                onChange={(event) => {
                  setUsername(event.target.value);
                  setUsernameError("");
                }}
              />
              {usernameError ? (
                <p className="font-mono text-[11px] text-destructive" role="alert">
                  {usernameError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="cm-login-password"
                className="text-[13px] font-normal text-[var(--ink-secondary)]"
              >
                {t("admin.login.password")}
              </Label>
              <div className="relative">
                <Input
                  ref={passwordInputRef}
                  id="cm-login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  className="h-10 bg-background pr-10 font-mono"
                  value={password}
                  aria-invalid={Boolean(passwordError) || undefined}
                  disabled={isLocked || submitting}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setPasswordError("");
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? t("shared.secret.hide") : t("shared.secret.show")}
                >
                  {showPassword ? (
                    <EyeOff aria-hidden="true" className="size-3.5" />
                  ) : (
                    <Eye aria-hidden="true" className="size-3.5" />
                  )}
                </Button>
              </div>
              {passwordError ? (
                <p className="font-mono text-[11px] text-destructive" role="alert">
                  {passwordError}
                </p>
              ) : null}
            </div>

            {turnstileSiteKey ? (
              <TurnstileWidget
                ref={turnstileRef}
                siteKey={turnstileSiteKey}
                error={turnstileError}
                onTokenChange={setTurnstileToken}
                onErrorChange={setTurnstileError}
              />
            ) : null}

            <Button
              type="submit"
              size="lg"
              className="h-10 w-full justify-center gap-2"
              disabled={submitting || isLocked}
            >
              {submitting ? (
                <>
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  <span>{t("admin.login.submitting")}</span>
                </>
              ) : (
                <span>{t("admin.login.submit")}</span>
              )}
            </Button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
