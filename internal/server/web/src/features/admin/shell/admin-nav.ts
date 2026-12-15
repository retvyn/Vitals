import {
  Activity,
  Bell,
  Bot,
  FolderTree,
  LayoutDashboard,
  ScrollText,
  Server,
  Settings,
  type LucideIcon,
} from "lucide-react";
import type { I18nKey } from "@/lib/i18n";
import {
  ADMIN_PAGE_QUERY_KEY,
  ADMIN_SECTION_QUERY_KEY,
  adminPageSections,
  resolveAdminPage,
  resolveAdminSection,
} from "@/lib/sections";
import type { AdminPage, BootPublicSettings, PublicSettings, SettingsView } from "@/lib/types";

export interface AdminNavChildSpec {
  id: string;
  labelKey: I18nKey;
  shortZh?: string;
}

export interface AdminNavItemSpec {
  id: AdminPage;
  shortEn: string;
  shortZh: string;
  labelKey: I18nKey;
  icon: LucideIcon;
  children?: readonly AdminNavChildSpec[];
}

export interface AdminNavGroupSpec {
  id: "overview" | "fleet" | "ops";
  labelKey: I18nKey;
  items: readonly AdminNavItemSpec[];
}

export type AdminSectionErrors = Partial<Record<AdminPage, readonly string[]>>;

const SECTION_LABEL_KEYS: Record<string, I18nKey> = {
  "admin.settings.section.credentials": "admin.settings.section.credentials",
  "admin.settings.section.security": "admin.settings.section.security",
  "admin.settings.section.agent": "admin.settings.section.agent",
  "admin.settings.section.site": "admin.settings.section.site",
  "admin.settings.section.system": "admin.settings.section.system",
  "admin.alerts.section.policy": "admin.alerts.section.policy",
  "admin.alerts.section.channels": "admin.alerts.section.channels",
};

const SECTION_SHORT_ZH: Record<string, string> = {
  channels: "通知渠道",
};

function buildSectionChildren(page: AdminPage): AdminNavChildSpec[] {
  return adminPageSections(page).map((section) => ({
    id: section.id,
    labelKey: SECTION_LABEL_KEYS[section.labelKey] ?? "admin.nav.settings",
    shortZh: SECTION_SHORT_ZH[section.id],
  }));
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItemSpec[] = [
  {
    id: "dashboard",
    shortEn: "Overview",
    shortZh: "总览",
    labelKey: "admin.nav.dashboard",
    icon: LayoutDashboard,
  },
  {
    id: "servers",
    shortEn: "Nodes",
    shortZh: "节点",
    labelKey: "admin.nav.servers",
    icon: Server,
  },
  {
    id: "groups",
    shortEn: "Groups",
    shortZh: "分组",
    labelKey: "admin.nav.groups",
    icon: FolderTree,
  },
  {
    id: "probes",
    shortEn: "Probes",
    shortZh: "探测",
    labelKey: "admin.nav.probes",
    icon: Activity,
  },
  {
    id: "alerts",
    shortEn: "Alerts",
    shortZh: "告警",
    labelKey: "admin.nav.alerts",
    icon: Bell,
    children: buildSectionChildren("alerts"),
  },
  {
    id: "ai",
    shortEn: "AI",
    shortZh: "AI",
    labelKey: "admin.nav.ai",
    icon: Bot,
  },
  {
    id: "settings",
    shortEn: "Settings",
    shortZh: "设置",
    labelKey: "admin.nav.settings",
    icon: Settings,
    children: buildSectionChildren("settings"),
  },
  {
    id: "logs",
    shortEn: "Logs",
    shortZh: "日志",
    labelKey: "admin.nav.logs",
    icon: ScrollText,
  },
];

export const ADMIN_NAV_GROUPS: readonly AdminNavGroupSpec[] = [
  {
    id: "overview",
    labelKey: "admin.nav.group.overview",
    items: ADMIN_NAV_ITEMS.filter((item) => item.id === "dashboard"),
  },
  {
    id: "fleet",
    labelKey: "admin.nav.group.fleet",
    items: ADMIN_NAV_ITEMS.filter(
      (item) => item.id === "servers" || item.id === "groups" || item.id === "probes",
    ),
  },
  {
    id: "ops",
    labelKey: "admin.nav.group.ops",
    items: ADMIN_NAV_ITEMS.filter(
      (item) =>
        item.id === "alerts" ||
        item.id === "ai" ||
        item.id === "settings" ||
        item.id === "logs",
    ),
  },
];

export const ADMIN_PAGE_LABEL_KEYS: Record<AdminPage, I18nKey> = {
  dashboard: "admin.nav.dashboard",
  servers: "admin.nav.servers",
  groups: "admin.nav.groups",
  probes: "admin.nav.probes",
  settings: "admin.nav.settings",
  alerts: "admin.nav.alerts",
  ai: "admin.nav.ai",
  logs: "admin.nav.logs",
};

export function findAdminNavItem(page: AdminPage): AdminNavItemSpec | undefined {
  return ADMIN_NAV_ITEMS.find((item) => item.id === page);
}

export function resolveSectionLabelKey(page: AdminPage, sectionId: string | null): I18nKey | null {
  if (!sectionId) return null;
  const found = adminPageSections(page).find((item) => item.id === sectionId);
  if (!found) return null;
  return SECTION_LABEL_KEYS[found.labelKey] ?? null;
}

export function readInitialAdminPage(): AdminPage {
  if (typeof window === "undefined") return "dashboard";
  const raw = new URLSearchParams(window.location.search).get(ADMIN_PAGE_QUERY_KEY);
  return resolveAdminPage(raw);
}

export function readInitialAdminSection(page: AdminPage): string | null {
  if (typeof window === "undefined") return resolveAdminSection(page, null);
  const raw = new URLSearchParams(window.location.search).get(ADMIN_SECTION_QUERY_KEY);
  return resolveAdminSection(page, raw, window.location.hash);
}

export function readHistoryIndex(state: unknown): number | null {
  if (state && typeof state === "object" && "cmNavIndex" in state) {
    const value = (state as { cmNavIndex?: unknown }).cmNavIndex;
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }
  return null;
}

export function nextHistoryState(index: number): Record<string, unknown> {
  const current = window.history.state;
  const base = current && typeof current === "object" ? (current as Record<string, unknown>) : {};
  return { ...base, cmNavIndex: index };
}

export function syncAdminURL(
  page: AdminPage,
  section: string | null,
  replace = false,
  historyIndex?: number,
): void {
  if (typeof window === "undefined") return;
  let nextURL: URL;
  try {
    nextURL = new URL(window.location.href);
  } catch {
    return;
  }
  if (page === "dashboard") {
    nextURL.searchParams.delete(ADMIN_PAGE_QUERY_KEY);
  } else {
    nextURL.searchParams.set(ADMIN_PAGE_QUERY_KEY, page);
  }
  const normalizedSection = String(section || "").trim();
  if (normalizedSection) {
    nextURL.searchParams.set(ADMIN_SECTION_QUERY_KEY, normalizedSection);
  } else {
    nextURL.searchParams.delete(ADMIN_SECTION_QUERY_KEY);
  }
  nextURL.hash = "";
  const nextLoc = `${nextURL.pathname}${nextURL.search}`;
  const currentLoc = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const state = historyIndex !== undefined ? nextHistoryState(historyIndex) : window.history.state;
  if (nextLoc === currentLoc) {
    if (
      replace &&
      historyIndex !== undefined &&
      readHistoryIndex(window.history.state) !== historyIndex
    ) {
      window.history.replaceState(state, "", currentLoc);
    }
    return;
  }
  if (replace) {
    window.history.replaceState(state, "", nextLoc);
  } else {
    window.history.pushState(state, "", nextLoc);
  }
}

export function parseDownloadFilename(disposition: string): string {
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const simpleMatch = disposition.match(/filename="?([^";]+)"?/i);
  return simpleMatch?.[1] || "vitals-config.json";
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function resolveBrandTitle(
  settings: SettingsView | null,
  publicSettings: PublicSettings | BootPublicSettings | null,
): string {
  return (
    settings?.site_title ||
    publicSettings?.site_title ||
    settings?.home_title ||
    publicSettings?.home_title ||
    "Vitals"
  ).trim();
}
