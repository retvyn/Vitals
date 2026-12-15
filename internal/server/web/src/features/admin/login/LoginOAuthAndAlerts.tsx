import { AlertCircle, AlertTriangle, Lock } from "lucide-react";
import { GitHubIcon, OIDCIcon } from "@/components/shared";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/lib/i18n";
import type { OAuthLoginProvider } from "@/lib/types";
import type { LoginErrorType } from "./LoginPage";

export interface LoginAlertsProps {
  errorType: LoginErrorType;
  errorMessage: string;
  lockTimeLeft: number;
}

export function LoginAlerts({ errorType, errorMessage, lockTimeLeft }: LoginAlertsProps) {
  const { t } = useI18n();

  if (errorType === "expired") {
    return (
      <Alert>
        <AlertTriangle aria-hidden="true" className="size-4 text-foreground" />
        <AlertTitle>{t("admin.login.errorExpired")}</AlertTitle>
        {errorMessage ? <AlertDescription>{errorMessage}</AlertDescription> : null}
      </Alert>
    );
  }
  if (errorType === "invalid") {
    return (
      <Alert variant="destructive">
        <AlertCircle aria-hidden="true" className="size-4" />
        <AlertTitle>{t("admin.login.errorInvalid")}</AlertTitle>
        {errorMessage ? <AlertDescription>{errorMessage}</AlertDescription> : null}
      </Alert>
    );
  }
  if (errorType === "locked") {
    return (
      <Alert variant="destructive">
        <Lock aria-hidden="true" className="size-4" />
        <AlertTitle className="font-mono text-[12px] tracking-[0.04em] tabular-nums">
          {lockTimeLeft > 0
            ? t("admin.login.errorLocked", { sec: lockTimeLeft })
            : t("admin.login.errorInvalid")}
        </AlertTitle>
        {errorMessage ? (
          <AlertDescription className="font-mono text-xs tabular-nums">
            {errorMessage}
          </AlertDescription>
        ) : null}
      </Alert>
    );
  }
  return null;
}

export interface LoginOAuthSectionProps {
  oauthProviders: OAuthLoginProvider[];
  passwordLoginEnabled: boolean;
  loginConfigLoaded: boolean;
  isLocked: boolean;
  onOAuthClick: (providerID: string) => void;
}

export function LoginOAuthSection({
  oauthProviders,
  passwordLoginEnabled,
  loginConfigLoaded,
  isLocked,
  onOAuthClick,
}: LoginOAuthSectionProps) {
  const { t } = useI18n();

  return (
    <>
      {oauthProviders.length > 0 ? (
        <div className="space-y-3">
          <div className="grid gap-2">
            {oauthProviders.map((provider) => {
              const isGitHub =
                provider.id.toLowerCase() === "github" || provider.type === "oauth2";
              return (
                <Button
                  key={provider.id}
                  type="button"
                  variant="outline"
                  size="lg"
                  className="h-10 w-full justify-center gap-2 text-foreground"
                  disabled={isLocked}
                  onClick={() => onOAuthClick(provider.id)}
                >
                  {isGitHub ? (
                    <GitHubIcon className="size-4 shrink-0" />
                  ) : (
                    <OIDCIcon className="size-4 shrink-0" />
                  )}
                  <span>
                    {t("admin.login.oauthContinue", {
                      provider: provider.display_name || provider.id,
                    })}
                  </span>
                </Button>
              );
            })}
          </div>

          {passwordLoginEnabled ? (
            <div className="flex items-center gap-3">
              <Separator className="flex-1" />
              <span className="shrink-0 text-xs text-muted-foreground">
                {t("admin.login.orOAuth")}
              </span>
              <Separator className="flex-1" />
            </div>
          ) : (
            <p className="text-center font-mono text-[11px] text-muted-foreground">
              {t("admin.login.passwordDisabled")}
            </p>
          )}
        </div>
      ) : null}

      {loginConfigLoaded && !passwordLoginEnabled && oauthProviders.length === 0 ? (
        <Alert>
          <AlertTriangle aria-hidden="true" className="size-4 text-foreground" />
          <AlertDescription>{t("admin.login.passwordDisabled")}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
