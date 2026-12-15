import { useEffect, useState } from "react";
import { AlertTriangle, ArrowUpRight, Moon, RefreshCw, Search, Sun } from "lucide-react";
import { TriangleMark } from "@/components/canvas";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  normalizePublicIconURL,
  resolvePublicHomeSubtitle,
  resolvePublicHomeTitle,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import type { PublicSettings } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { SocketStatus, SocketStatusDetail } from "@/lib/ws";

export interface PublicTopbarProps {
  settings?: PublicSettings;
  onBrandClick: () => void;
  onFocusSearch: () => void;
}

function resolveConsoleHref(consolePath?: string): string {
  const raw = String(consolePath || "").trim() || "/admin";
  const normalized = raw.startsWith("/") ? raw : `/${raw}`;
  return normalized.endsWith("/") ? normalized : `${normalized}/`;
}

export function PublicBackgroundBackdrop({
  imageUrl,
}: {
  imageUrl?: string | null;
}) {
  const safeUrl = normalizePublicIconURL(imageUrl);
  if (!safeUrl) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 bg-cover bg-center bg-no-repeat opacity-[0.04] dark:opacity-[0.06]"
      style={{ backgroundImage: `url("${safeUrl.replace(/"/g, '\\"')}")` }}
    />
  );
}

export function PublicConnectionAlert({
  socketStatus,
  statusDetail,
  onReconnect,
}: {
  socketStatus: SocketStatus;
  statusDetail: SocketStatusDetail;
  onReconnect: () => void;
}) {
  const { locale } = useI18n();

  const isDisconnected = socketStatus === "closed" || Boolean(statusDetail.reconnectFailed);
  const isFallback = Boolean(statusDetail.fallback) && !isDisconnected;
  if (!isDisconnected && !isFallback) return null;

  const title = isDisconnected
    ? locale === "en-US"
      ? "Connection lost"
      : "无法连接到监控后端"
    : locale === "en-US"
      ? "HTTP polling fallback"
      : "已降级为 HTTP 轮询";

  const description = isDisconnected
    ? locale === "en-US"
      ? "Live WebSocket stream is unavailable. Data may be stale."
      : "实时遥测流已断开，数据可能过期。"
    : locale === "en-US"
      ? "WebSocket downgraded to periodic HTTP snapshots. Retry to restore live stream."
      : "WebSocket 暂不可用，当前正在定期拉取快照。";

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pt-3 sm:px-6 lg:px-8">
      <Alert
        variant={isDisconnected ? "destructive" : "default"}
        className="flex flex-col gap-3 rounded-[6px] border-border bg-card shadow-[var(--geist-shadow-subtle-2)] sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div className="space-y-0.5">
            <AlertTitle className="text-xs font-medium">{title}</AlertTitle>
            <AlertDescription className="text-xs text-muted-foreground">
              {description}
            </AlertDescription>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={onReconnect}>
            <RefreshCw className="size-3.5" />
            <span>{locale === "en-US" ? "Retry" : "重试"}</span>
          </Button>
        </div>
      </Alert>
    </div>
  );
}

export function PublicTopbar({
  settings,
  onBrandClick,
  onFocusSearch,
}: PublicTopbarProps) {
  const { locale, setLocale, t } = useI18n();
  const { resolvedTheme, setMode } = useTheme();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 4);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const homeTitle = resolvePublicHomeTitle(settings);
  const homeSubtitle = resolvePublicHomeSubtitle(settings?.home_subtitle, locale);
  const isDark = resolvedTheme === "dark";

  return (
    <header
      className={cn(
        "sticky top-0 z-30 h-14 w-full bg-background/85 backdrop-blur-[20px] transition-[border-color] duration-150",
        scrolled ? "border-b border-border" : "border-b border-transparent",
      )}
    >
      <div className="mx-auto flex h-full max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        {/* Left: Monochrome Vitals Pulse Mark + Home Title & Subtitle */}
        <div className="flex min-w-0 items-center">
          <button
            type="button"
            onClick={onBrandClick}
            className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-[4px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <TriangleMark size={18} label={homeTitle} />
            <span className="max-w-[200px] shrink-0 truncate text-[14px] font-medium tracking-[-0.02em] text-foreground sm:max-w-[280px]">
              {homeTitle}
            </span>
            {homeSubtitle ? (
              <>
                <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border" />
                <span className="min-w-0 truncate text-[12px] font-normal text-muted-foreground">
                  {homeSubtitle}
                </span>
              </>
            ) : null}
          </button>
        </div>

        {/* Right: Minimal / search, 1-click EN/中, Icon-only theme toggle */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onFocusSearch}
            aria-label={t("common.search")}
            className="h-7 gap-1.5 px-2 text-muted-foreground hover:text-foreground"
          >
            <Search className="size-3.5" />
            <kbd className="hidden font-mono text-[10px] text-muted-foreground sm:inline">/</kbd>
          </Button>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setLocale(locale === "zh-CN" ? "en-US" : "zh-CN")}
                aria-label={t("locale.label")}
                className="h-7 min-w-7 px-2 font-mono text-[11px] text-muted-foreground hover:text-foreground"
              >
                {locale === "zh-CN" ? "EN" : "中"}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <span className="text-[11px]">
                {locale === "zh-CN" ? "Switch to English" : "切换为简体中文"}
              </span>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setMode(isDark ? "light" : "dark")}
                aria-label={t("theme.label")}
                className="text-muted-foreground hover:text-foreground"
              >
                {isDark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <span className="text-[11px]">Paper / Carbon</span>
            </TooltipContent>
          </Tooltip>

          {settings?.show_console_button ? (
            <Button
              variant="outline"
              size="sm"
              asChild
              className="ml-1 h-7 gap-1 px-2.5 text-xs font-normal text-foreground"
            >
              <a href={resolveConsoleHref(settings?.console_path)}>
                <span>{locale === "en-US" ? "Console" : "控制台"}</span>
                <ArrowUpRight aria-hidden="true" className="size-3 text-muted-foreground" />
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
