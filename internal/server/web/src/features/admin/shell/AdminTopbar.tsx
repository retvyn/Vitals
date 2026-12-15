import type { MouseEvent } from "react";
import { motion } from "motion/react";
import { ArrowUpRight, LogOut, Search } from "lucide-react";
import { TriangleMark } from "@/components/canvas";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { resolvePublicMonitorURL } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { adminPageHref, shouldHandleAdminNavigation } from "@/lib/sections";
import type { AdminPage } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { SocketStatus, SocketStatusDetail } from "@/lib/ws";
import { ThemeLocaleMenus } from "./ThemeLocaleMenus";
import { ADMIN_NAV_ITEMS, type AdminSectionErrors } from "./admin-nav";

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

export function AdminTopbar({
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

  const handleLinkClick = (
    event: MouseEvent<HTMLAnchorElement>,
    page: AdminPage,
    section: string | null,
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
        tip: `${t("common.fallbackPolling")} · ${t("common.retry")}`,
      };
    }
    switch (socketStatus) {
      case "open":
        return {
          shortLabel: null as string | null,
          dotClass: "bg-[#297a3a] dark:bg-[#3dd68c]",
          textClass: "text-[var(--ink-terminal)]",
          tip: isEn ? "Live WebSocket connected · Click to reconnect" : "实时流已连接 · 点击重连",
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
          dotClass: "bg-[#ff1744]",
          textClass: "text-destructive",
          tip: `${t("common.disconnected")} · ${t("common.retry")}`,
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
    <header className="sticky top-0 z-30 h-14 shrink-0 border-b border-border bg-background/90 backdrop-blur-[20px]">
      <div className="mx-auto flex h-full w-full max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex h-full min-w-0 flex-1 items-center gap-3">
          <a
            href={adminPageHref("dashboard", null)}
            onClick={(event) => handleLinkClick(event, "dashboard", null)}
            className="inline-flex max-w-[160px] shrink-0 items-center gap-2 rounded-[2px] text-foreground transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <TriangleMark size={18} label={siteTitle} />
            <span className="truncate text-[14px] font-medium tracking-[-0.02em]">
              {siteTitle}
            </span>
          </a>

          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />

          <nav
            aria-label={t("admin.title")}
            className="no-scrollbar flex h-full min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto"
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
                    "relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] px-2.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                    active
                      ? "font-medium text-foreground"
                      : "font-normal text-[var(--ink-secondary)] hover:text-foreground",
                  )}
                >
                  <span>{label}</span>
                  {hasErrors ? (
                    <span
                      aria-label={isEn ? "Validation errors" : "存在校验错误"}
                      className="size-1.5 shrink-0 rounded-full bg-[#ff1744]"
                    />
                  ) : null}
                  {active ? (
                    <motion.span
                      layoutId="admin-nav-underline"
                      transition={{ type: "spring", stiffness: 460, damping: 36 }}
                      className="pointer-events-none absolute inset-x-1.5 bottom-0 h-[1.5px] bg-[#171717] dark:bg-[#ededed]"
                    />
                  ) : null}
                </a>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label={t("admin.commandPalette")}
            title={t("admin.commandPalette")}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <Search aria-hidden="true" className="size-3.5" />
            <kbd className="pointer-events-none hidden font-mono text-[11px] tracking-[0.02em] sm:inline">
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
                  "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[6px] transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                  wsIndicator.shortLabel ? "px-2" : "size-8",
                  wsIndicator.textClass,
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn("size-1.5 shrink-0 rounded-full", wsIndicator.dotClass)}
                />
                {wsIndicator.shortLabel ? (
                  <span className="font-mono text-[11px]">{wsIndicator.shortLabel}</span>
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <span className="font-mono text-[11px]">{wsIndicator.tip}</span>
            </TooltipContent>
          </Tooltip>

          <ThemeLocaleMenus className="hidden sm:inline-flex" />

          <a
            href={monitorHref}
            rel="noreferrer"
            title={t("admin.openPublic")}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2 text-[13px] text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <span className="hidden md:inline">{isEn ? "Status" : "公开页"}</span>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>

          <button
            type="button"
            onClick={onRequestLogout}
            aria-label={t("admin.logout")}
            title={t("admin.logout")}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <LogOut aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
