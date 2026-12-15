import type { AdminPage } from "./types.ts";

export interface AdminSectionItem {
  id: string;
  labelKey: string;
  label: string;
}

export const ADMIN_PAGE_QUERY_KEY = "page";
export const ADMIN_SECTION_QUERY_KEY = "section";

export const ADMIN_PAGE_VALUES: readonly AdminPage[] = [
  "dashboard",
  "servers",
  "groups",
  "probes",
  "settings",
  "alerts",
  "ai",
  "logs",
] as const;

export const ADMIN_PAGE_SECTIONS: Readonly<
  Partial<Record<AdminPage, readonly AdminSectionItem[]>>
> = {
  settings: [
    { id: "credentials", labelKey: "admin.settings.section.credentials", label: "入口凭证" },
    { id: "security", labelKey: "admin.settings.section.security", label: "安全设置" },
    { id: "agent", labelKey: "admin.settings.section.agent", label: "接入配置" },
    { id: "site", labelKey: "admin.settings.section.site", label: "站点展示" },
    { id: "system", labelKey: "admin.settings.section.system", label: "系统信息" },
  ],
  alerts: [
    { id: "policy", labelKey: "admin.alerts.section.policy", label: "告警策略" },
    { id: "channels", labelKey: "admin.alerts.section.channels", label: "渠道设置" },
  ],
};

export const LEGACY_SECTION_ALIASES: Readonly<
  Partial<Record<AdminPage, Readonly<Record<string, string>>>>
> = {
  settings: {
    oauth: "security",
    bruteforce: "security",
    turnstile: "security",
    update: "system",
    backup: "system",
  },
  alerts: {
    telegram: "channels",
    feishu: "channels",
  },
};

export function resolveAdminPage(raw: string | null | undefined): AdminPage {
  const candidate = String(raw || "").trim().toLowerCase();
  if ((ADMIN_PAGE_VALUES as readonly string[]).includes(candidate)) {
    return candidate as AdminPage;
  }
  return "dashboard";
}

export function adminPageSections(page: AdminPage): readonly AdminSectionItem[] {
  return ADMIN_PAGE_SECTIONS[page] || [];
}

export function hasAdminPageSections(page: AdminPage): boolean {
  return adminPageSections(page).length > 0;
}

function normalizeSectionCandidate(page: AdminPage, value: string | null | undefined): string | null {
  const sections = adminPageSections(page);
  const candidate = String(value || "").trim();
  if (sections.some((item) => item.id === candidate)) {
    return candidate;
  }
  const aliased = LEGACY_SECTION_ALIASES[page]?.[candidate];
  if (aliased && sections.some((item) => item.id === aliased)) {
    return aliased;
  }
  return null;
}

export function resolveAdminSection(
  page: AdminPage,
  rawSection: string | null | undefined,
  hash = "",
): string | null {
  const sections = adminPageSections(page);
  if (!sections.length) {
    return null;
  }
  const direct = normalizeSectionCandidate(page, rawSection);
  if (direct) {
    return direct;
  }
  const legacyAnchor = String(hash || "").replace(/^#/, "").trim();
  const anchorPrefix = `${page}-`;
  if (legacyAnchor.startsWith(anchorPrefix)) {
    const anchored = normalizeSectionCandidate(page, legacyAnchor.slice(anchorPrefix.length));
    if (anchored) {
      return anchored;
    }
  }
  return sections[0].id;
}

export function adminPageHref(page: AdminPage, section?: string | null): string {
  const normalizedSection = String(section || "").trim();
  if (typeof window === "undefined") {
    const params = new URLSearchParams();
    if (page !== "dashboard") {
      params.set(ADMIN_PAGE_QUERY_KEY, page);
    }
    if (normalizedSection) {
      params.set(ADMIN_SECTION_QUERY_KEY, normalizedSection);
    }
    const qs = params.toString();
    return qs ? `/admin/?${qs}` : "/admin/";
  }
  let nextURL: URL;
  try {
    nextURL = new URL(window.location.href);
  } catch {
    const params = new URLSearchParams();
    if (page !== "dashboard") {
      params.set(ADMIN_PAGE_QUERY_KEY, page);
    }
    if (normalizedSection) {
      params.set(ADMIN_SECTION_QUERY_KEY, normalizedSection);
    }
    const qs = params.toString();
    return qs ? `/admin/?${qs}` : "/admin/";
  }
  if (page === "dashboard") {
    nextURL.searchParams.delete(ADMIN_PAGE_QUERY_KEY);
  } else {
    nextURL.searchParams.set(ADMIN_PAGE_QUERY_KEY, page);
  }
  if (normalizedSection) {
    nextURL.searchParams.set(ADMIN_SECTION_QUERY_KEY, normalizedSection);
  } else {
    nextURL.searchParams.delete(ADMIN_SECTION_QUERY_KEY);
  }
  nextURL.hash = "";
  return `${nextURL.pathname}${nextURL.search}`;
}

export function shouldHandleAdminNavigation(
  event: Pick<
    MouseEvent,
    "defaultPrevented" | "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey"
  >,
): boolean {
  return !(
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}
