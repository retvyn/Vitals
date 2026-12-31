import { memo, type MouseEvent } from "react";
import { useI18n } from "@/lib/i18n";
import { adminPageHref, shouldHandleAdminNavigation } from "@/lib/sections";
import type { AdminPage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { findAdminNavItem, type AdminSectionErrors } from "./admin-nav";
import { useHorizontalNavScroll } from "./useHorizontalNavScroll";

export interface AdminSectionStripProps {
  currentPage: AdminPage;
  currentSection: string | null;
  sectionErrors: AdminSectionErrors;
  onNavigate: (page: AdminPage, section?: string | null) => void;
}

export const AdminSectionStrip = memo(function AdminSectionStrip({
  currentPage,
  currentSection,
  sectionErrors,
  onNavigate,
}: AdminSectionStripProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";

  const showStrip = currentPage === "settings" || currentPage === "alerts";
  const navItem = showStrip ? findAdminNavItem(currentPage) : undefined;
  const children = navItem?.children ?? [];
  const activeSection = currentSection || children[0]?.id || null;
  const pageErrors = sectionErrors[currentPage] ?? [];
  const { navRef, navFade } = useHorizontalNavScroll(
    activeSection ?? "",
    `${locale}:${currentPage}:${pageErrors.length}`
  );

  if (!showStrip || children.length === 0) {
    return null;
  }

  const handleClick = (event: MouseEvent<HTMLAnchorElement>, sectionId: string) => {
    if (!shouldHandleAdminNavigation(event)) return;
    event.preventDefault();
    onNavigate(currentPage, sectionId);
  };

  return (
    <div className="border-b border-border bg-background">
      <div className="mx-auto flex h-11 w-full max-w-[1280px] items-stretch px-4 sm:px-6">
        <div className="relative flex h-full min-w-0 flex-1 items-stretch">
          <nav
            ref={navRef}
            aria-label={t(navItem?.labelKey ?? "admin.nav.settings")}
            className="no-scrollbar flex h-full min-w-0 flex-1 scroll-px-8 items-stretch gap-5 overflow-x-auto sm:gap-6"
          >
            {children.map((child) => {
              const active = activeSection === child.id;
              const hasError = pageErrors.includes(child.id);
              const label = !isEn && child.shortZh ? child.shortZh : t(child.labelKey);

              return (
                <a
                  key={child.id}
                  href={adminPageHref(currentPage, child.id)}
                  aria-current={active ? "page" : undefined}
                  onClick={(event) => handleClick(event, child.id)}
                  className={cn(
                    "relative inline-flex shrink-0 items-center gap-1.5 rounded-[2px] text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                    active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span>{label}</span>
                  {hasError ? (
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-destructive"
                    />
                  ) : null}
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] bg-foreground"
                    />
                  ) : null}
                </a>
              );
            })}
          </nav>
          {navFade.left ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-linear-to-r from-background via-background/60 to-transparent"
            />
          ) : null}
          {navFade.right ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-linear-to-l from-background via-background/60 to-transparent"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
});
