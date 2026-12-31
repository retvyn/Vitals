import { memo, useState, type MouseEvent } from "react";
import { ArrowUpRight, LogOut, Menu, Search } from "lucide-react";
import { TriangleMark } from "@/components/canvas";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { resolvePublicMonitorURL } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { adminPageHref, shouldHandleAdminNavigation } from "@/lib/sections";
import type { AdminPage } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { SocketStatus, SocketStatusDetail } from "@/lib/ws";
import { AdminMobileNavSheet } from "./AdminMobileNavSheet";
import { ThemeLocaleMenus } from "./ThemeLocaleMenus";
import { ADMIN_NAV_ITEMS, findAdminNavItem, type AdminSectionErrors } from "./admin-nav";

export interface AdminTopbarProps {
  currentPage: AdminPage;
  sectionErrors: AdminSectionErrors;
  siteTitle: string;
  publicUrl?: string;
  socketStatus: SocketStatus;
  socketDetail: SocketStatusDetail;
  onNavigate: (page: AdminPage, section?: string | null) => void;
  onOpenCommandPalette: () => void;
  onReconnectSocket: () => void;
  onRequestLogout: () => void;
}

export const AdminTopbar = memo(function AdminTopbar({
  currentPage,
  sectionErrors,
  siteTitle,
  publicUrl,
  socketStatus,
  socketDetail,
  onNavigate,
  onOpenCommandPalette,
  onReconnectSocket,
  onRequestLogout,
}: AdminTopbarProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";
  const monitorHref = publicUrl || resolvePublicMonitorURL();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const hasNavErrors = Object.values(sectionErrors).some(
    (errs) => Array.isArray(errs) && errs.length > 0
  );
  const currentNavItem = findAdminNavItem(currentPage);
  const currentNavLabel = currentNavItem
    ? isEn
      ? currentNavItem.shortEn
      : currentNavItem.shortZh
    : t("admin.title");

  const handleLinkClick = (
    event: MouseEvent<HTMLAnchorElement>,
    page: AdminPage,
    section: string | null
  ) => {
    if (!shouldHandleAdminNavigation(event)) return;
    event.preventDefault();
    onNavigate(page, section);
  };

  const wsIndicator = (() => {
    if (socketDetail.fallback) {
      return {
        shortLabel: isEn ? "Poll" : "轮询",
        dotClass: "bg-muted-foreground",
        textClass: "text-muted-foreground",
        tip: isEn
          ? `${t("common.fallbackPolling")}. Click to reconnect.`
          : `${t("common.fallbackPolling")}，点击重连`,
      };
    }
    switch (socketStatus) {
      case "open":
        return {
          shortLabel: null as string | null,
          dotClass: "bg-[#297a3a] dark:bg-[#3dd68c]",
          textClass: "text-[var(--ink-terminal)]",
          tip: isEn ? "Connected. Click to reconnect." : "实时连接正常，点击重连",
        };
      case "connecting":
        return {
          shortLabel: isEn ? "Syncing" : "重连中",
          dotClass: "bg-muted-foreground",
          textClass: "text-muted-foreground",
          tip: t("common.reconnecting"),
        };
      case "closed":
        return {
          shortLabel: isEn ? "Offline" : "已断开",
          dotClass: "bg-destructive",
          textClass: "text-destructive",
          tip: isEn
            ? `${t("common.disconnected")}. Click to retry.`
            : `${t("common.disconnected")}，点击重试`,
        };
      default:
        return {
          shortLabel: null as string | null,
          dotClass: "bg-muted-foreground",
          textClass: "text-muted-foreground",
          tip: t("common.loading"),
        };
    }
  })();

  return (
    <header className="sticky top-0 z-30 h-14 shrink-0 border-b border-border bg-background">
      <div className="mx-auto flex h-full w-full max-w-[1280px] items-center justify-between gap-2 px-4 sm:px-6 lg:gap-3">
        <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 lg:gap-3">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label={isEn ? "Open navigation menu" : "打开导航菜单"}
            aria-expanded={mobileNavOpen}
            aria-controls="admin-mobile-nav-drawer"
            aria-haspopup="dialog"
            className="relative -ml-1.5 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-foreground transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none md:hidden"
          >
            <Menu aria-hidden="true" className="size-4" />
            {hasNavErrors ? (
              <>
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-destructive"
                />
                <span className="sr-only">
                  {isEn ? " (Validation errors)" : "（存在校验错误）"}
                </span>
              </>
            ) : null}
          </button>

          <a
            href={adminPageHref("dashboard", null)}
            onClick={(event) => handleLinkClick(event, "dashboard", null)}
            aria-label={siteTitle}
            title={siteTitle}
            className="inline-flex min-w-0 shrink items-center gap-2 rounded-[2px] text-foreground transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none md:shrink-0"
          >
            <TriangleMark size={18} />
            <span className="hidden max-w-[76px] truncate text-[14px] font-medium tracking-[-0.02em] min-[360px]:inline min-[380px]:max-w-[108px] sm:max-w-[160px] md:hidden lg:inline lg:max-w-[160px]">
              {siteTitle}
            </span>
          </a>

          <div className="flex min-w-0 items-center gap-1.5 md:hidden">
            <span aria-hidden="true" className="shrink-0 text-xs text-muted-foreground/50">
              /
            </span>
            <span className="truncate text-[13px] font-medium text-muted-foreground">
              {currentNavLabel}
            </span>
          </div>

          <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-border md:block" />

          <nav
            aria-label={t("admin.title")}
            className="hidden h-full min-w-0 items-stretch md:flex lg:gap-0.5"
          >
            {ADMIN_NAV_ITEMS.map((item) => {
              const active = currentPage === item.id;
              const firstSection = item.children?.[0]?.id ?? null;
              const hasErrors = (sectionErrors[item.id]?.length ?? 0) > 0;
              const label = isEn ? item.shortEn : item.shortZh;

              return (
                <a
                  key={item.id}
                  href={adminPageHref(item.id, firstSection)}
                  aria-current={active ? "page" : undefined}
                  onClick={(event) => handleLinkClick(event, item.id, firstSection)}
                  className={cn(
                    "relative inline-flex shrink-0 items-center gap-1.5 rounded-[2px] px-1.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none lg:px-2.5",
                    active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span>{label}</span>
                  {hasErrors ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-destructive"
                      />
                      <span className="sr-only">
                        {isEn ? " (Validation errors)" : "（存在校验错误）"}
                      </span>
                    </>
                  ) : null}
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-1 bottom-0 h-[1.5px] bg-foreground lg:inset-x-1.5"
                    />
                  ) : null}
                </a>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 lg:gap-1">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label={t("admin.commandPalette")}
            title={t("admin.commandPalette")}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
          >
            <Search aria-hidden="true" className="size-3.5" />
            <kbd className="pointer-events-none hidden font-mono text-[11px] tracking-[0.02em] lg:inline">
              ⌘K
            </kbd>
          </button>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onReconnectSocket}
                aria-label={wsIndicator.tip}
                className={cn(
                  "inline-flex size-8 cursor-pointer items-center justify-center gap-1.5 rounded-[6px] transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                  wsIndicator.shortLabel && "lg:w-auto lg:px-2",
                  wsIndicator.textClass
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn("size-1.5 shrink-0 rounded-full", wsIndicator.dotClass)}
                />
                {wsIndicator.shortLabel ? (
                  <span className="hidden font-mono text-[11px] lg:inline">
                    {wsIndicator.shortLabel}
                  </span>
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <span className="text-[11px]">{wsIndicator.tip}</span>
            </TooltipContent>
          </Tooltip>

          <ThemeLocaleMenus className="hidden md:inline-flex" />

          <a
            href={monitorHref}
            rel="noreferrer"
            aria-label={t("admin.openPublic")}
            title={t("admin.openPublic")}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2 text-[13px] text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
          >
            <span className="hidden lg:inline">{isEn ? "Status" : "公开页"}</span>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>

          <button
            type="button"
            onClick={onRequestLogout}
            aria-label={t("admin.logout")}
            title={t("admin.logout")}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
          >
            <LogOut aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      <AdminMobileNavSheet
        open={mobileNavOpen}
        onOpenChange={setMobileNavOpen}
        currentPage={currentPage}
        sectionErrors={sectionErrors}
        siteTitle={siteTitle}
        monitorHref={monitorHref}
        onNavigate={onNavigate}
        onRequestLogout={onRequestLogout}
      />
    </header>
  );
});
