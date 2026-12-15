import type { MouseEvent } from "react";
import { motion } from "motion/react";
import { useI18n } from "@/lib/i18n";
import { adminPageHref, shouldHandleAdminNavigation } from "@/lib/sections";
import type { AdminPage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { findAdminNavItem, type AdminSectionErrors } from "./admin-nav";

export interface AdminSectionStripProps {
  currentPage: AdminPage;
  currentSection: string | null;
  sectionErrors: AdminSectionErrors;
  onNavigate: (page: AdminPage, section?: string | null) => void;
}

export function AdminSectionStrip({
  currentPage,
  currentSection,
  sectionErrors,
  onNavigate,
}: AdminSectionStripProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";

  if (currentPage !== "settings" && currentPage !== "alerts") {
    return null;
  }

  const navItem = findAdminNavItem(currentPage);
  const children = navItem?.children ?? [];
  if (children.length === 0) return null;

  const activeSection = currentSection || children[0]?.id || null;
  const pageErrors = sectionErrors[currentPage] ?? [];

  const handleClick = (event: MouseEvent<HTMLAnchorElement>, sectionId: string) => {
    if (!shouldHandleAdminNavigation(event)) return;
    event.preventDefault();
    onNavigate(currentPage, sectionId);
  };

  return (
    <div className="border-b border-border bg-background">
      <nav
        aria-label={t(navItem?.labelKey ?? "admin.nav.settings")}
        className="no-scrollbar mx-auto flex h-11 w-full max-w-[1280px] items-stretch gap-6 overflow-x-auto px-4 sm:px-6"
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
                "relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                active
                  ? "font-medium text-foreground"
                  : "font-normal text-muted-foreground hover:text-foreground",
              )}
            >
              <span>{label}</span>
              {hasError ? (
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-[#ff1744]"
                />
              ) : null}
              {active ? (
                <motion.span
                  layoutId="admin-section-underline"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] bg-[#171717] dark:bg-[#ededed]"
                />
              ) : null}
            </a>
          );
        })}
      </nav>
    </div>
  );
}
