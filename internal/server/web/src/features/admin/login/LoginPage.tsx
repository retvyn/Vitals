import { ArrowUpRight } from "lucide-react";
import { CrosshairMark, TriangleMark } from "@/components/canvas";
import { ThemeLocaleMenus } from "@/features/admin/shell/ThemeLocaleMenus";
import { resolvePublicMonitorURL } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { OAuthLoginProvider } from "@/lib/types";
import { LoginAuthCard } from "./LoginAuthCard";
import { LoginPosterColumn } from "./LoginPosterColumn";

export type LoginErrorType = "none" | "invalid" | "expired" | "locked";

export interface LoginPageProps {
  onLogin: (username: string, password: string, turnstileToken?: string) => Promise<boolean>;
  errorMessage?: string;
  errorType?: LoginErrorType;
  retryAfterSec?: number;
  lockUntilMs?: number;
  homeTitle?: string;
  siteIcon?: string;
  publicUrl?: string;
  oauthProviders?: OAuthLoginProvider[];
  passwordLoginEnabled?: boolean;
  loginConfigLoaded?: boolean;
  turnstileSiteKey?: string;
}

export function LoginPage({
  onLogin,
  errorMessage = "",
  errorType = "none",
  retryAfterSec = 0,
  lockUntilMs = 0,
  homeTitle = "Vitals",
  siteIcon,
  publicUrl,
  oauthProviders = [],
  passwordLoginEnabled = true,
  loginConfigLoaded = true,
  turnstileSiteKey = "",
}: LoginPageProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";
  const statusHref = resolvePublicMonitorURL({ public_url: publicUrl });

  return (
    <div className="bg-paper-grid relative flex min-h-svh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 h-14 shrink-0 border-b border-border bg-background/90 backdrop-blur-[20px]">
        <div className="mx-auto flex h-full w-full max-w-[1120px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <TriangleMark size={18} label={homeTitle} />
            <span className="truncate text-[14px] font-medium tracking-[-0.02em] text-foreground">
              {homeTitle}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <ThemeLocaleMenus />
            <a
              href={statusHref}
              title={t("admin.openPublic")}
              className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2 text-[13px] text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              <span className="hidden sm:inline">{isEn ? "Status" : "公开页"}</span>
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1120px] flex-1 items-center px-4 py-8 sm:px-6 sm:py-12">
        <div className="relative grid w-full grid-cols-1 border border-border bg-background/95 lg:grid-cols-12">
          <CrosshairMark className="absolute -top-[4.5px] -left-[4.5px] z-10" />
          <CrosshairMark className="absolute -top-[4.5px] -right-[4.5px] z-10" />
          <CrosshairMark className="absolute -bottom-[4.5px] -left-[4.5px] z-10" />
          <CrosshairMark className="absolute -bottom-[4.5px] -right-[4.5px] z-10" />

          <LoginPosterColumn />

          <section className="flex flex-col justify-center p-6 sm:p-10 lg:col-span-5">
            <LoginAuthCard
              onLogin={onLogin}
              errorMessage={errorMessage}
              errorType={errorType}
              retryAfterSec={retryAfterSec}
              lockUntilMs={lockUntilMs}
              siteIcon={siteIcon}
              oauthProviders={oauthProviders}
              passwordLoginEnabled={passwordLoginEnabled}
              loginConfigLoaded={loginConfigLoaded}
              turnstileSiteKey={turnstileSiteKey}
            />
          </section>
        </div>
      </main>
    </div>
  );
}

export default LoginPage;
