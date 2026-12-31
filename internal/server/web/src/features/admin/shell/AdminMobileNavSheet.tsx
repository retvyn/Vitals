import { memo, useEffect, useRef, type MouseEvent } from "react";
import { ArrowUpRight, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { TriangleMark } from "@/components/canvas";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useI18n } from "@/lib/i18n";
import { adminPageHref, shouldHandleAdminNavigation } from "@/lib/sections";
import { useTheme } from "@/lib/theme";
import type { AdminPage, ThemeMode } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ADMIN_NAV_ITEMS, type AdminSectionErrors } from "./admin-nav";

export interface AdminMobileNavSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentPage: AdminPage;
  sectionErrors: AdminSectionErrors;
  siteTitle: string;
  monitorHref: string;
  onNavigate: (page: AdminPage, section?: string | null) => void;
  onRequestLogout: () => void;
}

export const AdminMobileNavSheet = memo(function AdminMobileNavSheet({
  open,
  onOpenChange,
  currentPage,
  sectionErrors,
  siteTitle,
  monitorHref,
  onNavigate,
  onRequestLogout,
}: AdminMobileNavSheetProps) {
  const { locale, setLocale, t } = useI18n();
  const { mode, setMode } = useTheme();
  const isEn = locale === "en-US";
  const navRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open || typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(min-width: 768px)");
    if (media.matches) {
      onOpenChange(false);
      return;
    }
    const handleChange = (event: MediaQueryListEvent) => {
      if (event.matches) onOpenChange(false);
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, [open, onOpenChange]);

  const handleLinkClick = (
    event: MouseEvent<HTMLAnchorElement>,
    page: AdminPage,
    section: string | null
  ) => {
    onOpenChange(false);
    if (!shouldHandleAdminNavigation(event)) return;
    event.preventDefault();
    onNavigate(page, section);
  };

  const themeOptions: readonly {
    id: ThemeMode;
    shortLabel: string;
    ariaLabel: string;
    icon: typeof Sun;
  }[] = [
    {
      id: "light",
      shortLabel: isEn ? "Light" : "浅色",
      ariaLabel: t("theme.light"),
      icon: Sun,
    },
    {
      id: "dark",
      shortLabel: isEn ? "Dark" : "深色",
      ariaLabel: t("theme.dark"),
      icon: Moon,
    },
    {
      id: "auto",
      shortLabel: isEn ? "System" : "系统",
      ariaLabel: t("theme.auto"),
      icon: Monitor,
    },
  ];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        id="admin-mobile-nav-drawer"
        side="left"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          navRef.current?.focus({ preventScroll: true });
        }}
        className="w-[min(84vw,300px)] gap-0 p-0 sm:max-w-[300px]"
      >
        <SheetHeader className="flex h-14 flex-row items-center gap-2.5 border-b border-border px-4 py-0 pr-12">
          <TriangleMark size={18} />
          <SheetTitle className="min-w-0 flex-1 truncate text-[14px] font-medium tracking-[-0.02em] text-foreground">
            {siteTitle}
          </SheetTitle>
          <SheetDescription className="sr-only">{t("admin.title")}</SheetDescription>
        </SheetHeader>

        <nav
          ref={navRef}
          tabIndex={-1}
          aria-label={t("admin.title")}
          className="flex-1 overflow-y-auto px-3 py-3 outline-none"
        >
          <ul className="space-y-0.5">
            {ADMIN_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = currentPage === item.id;
              const firstSection = item.children?.[0]?.id ?? null;
              const hasErrors = (sectionErrors[item.id]?.length ?? 0) > 0;

              return (
                <li key={item.id}>
                  <a
                    href={adminPageHref(item.id, firstSection)}
                    aria-current={active ? "page" : undefined}
                    onClick={(event) => handleLinkClick(event, item.id, firstSection)}
                    className={cn(
                      "flex h-10 items-center gap-2.5 rounded-[6px] px-3 text-[13px] transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                      active
                        ? "bg-secondary font-medium text-foreground shadow-[var(--geist-shadow-subtle-2)]"
                        : "font-normal text-[var(--ink-secondary)] hover:bg-muted/70 hover:text-foreground"
                    )}
                  >
                    <Icon
                      aria-hidden="true"
                      className={cn(
                        "size-4 shrink-0",
                        active ? "text-foreground" : "text-muted-foreground"
                      )}
                    />
                    <span className="truncate">{t(item.labelKey)}</span>
                    {hasErrors ? (
                      <>
                        <span
                          aria-hidden="true"
                          className="ml-auto size-1.5 shrink-0 rounded-full bg-destructive"
                        />
                        <span className="sr-only">
                          {isEn ? " (Validation errors)" : "（存在校验错误）"}
                        </span>
                      </>
                    ) : null}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>

        <SheetFooter className="gap-3 bg-background/60 p-4">
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted-foreground">
              {t("locale.label")}
            </span>
            <div
              role="group"
              aria-label={t("locale.label")}
              className="grid grid-cols-2 gap-0.5 rounded-[6px] bg-secondary p-[2px] shadow-[var(--geist-shadow-subtle-2)]"
            >
              {(
                [
                  { id: "zh-CN", label: t("locale.zhCN") },
                  { id: "en-US", label: t("locale.enUS") },
                ] as const
              ).map((opt) => {
                const active = locale === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setLocale(opt.id)}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center justify-center rounded-[4px] px-2 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                      active
                        ? "bg-primary font-medium text-primary-foreground"
                        : "text-[var(--ink-secondary)] hover:text-foreground"
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-muted-foreground">
              {t("theme.label")}
            </span>
            <div
              role="group"
              aria-label={t("theme.label")}
              className="grid grid-cols-3 gap-0.5 rounded-[6px] bg-secondary p-[2px] shadow-[var(--geist-shadow-subtle-2)]"
            >
              {themeOptions.map((opt) => {
                const Icon = opt.icon;
                const active = mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-label={opt.ariaLabel}
                    aria-pressed={active}
                    onClick={() => setMode(opt.id)}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded-[4px] px-1.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                      active
                        ? "bg-primary font-medium text-primary-foreground"
                        : "text-[var(--ink-secondary)] hover:text-foreground"
                    )}
                  >
                    <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="truncate">{opt.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
            <a
              href={monitorHref}
              rel="noreferrer"
              onClick={() => onOpenChange(false)}
              className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-[6px] px-2 text-xs text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
            >
              <span className="truncate">{t("admin.openPublic")}</span>
              <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
            </a>

            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                onRequestLogout();
              }}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-xs text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
            >
              <LogOut aria-hidden="true" className="size-3.5 shrink-0" />
              <span>{t("admin.logout")}</span>
            </button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
});
