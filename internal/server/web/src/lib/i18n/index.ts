import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Locale } from "../types.ts";
import { enUS } from "./en-US.ts";
import { zhCN, type I18nDictionary, type I18nKey } from "./zh-CN.ts";

export type { I18nKey };

const PUBLIC_LOCALE_STORAGE_KEY = "vitals_public_locale";
const ADMIN_LOCALE_STORAGE_KEY = "vitals_admin_locale";

export const LOCALE_OPTIONS: ReadonlyArray<{ value: Locale; label: string }> = [
  { value: "zh-CN", label: "简体中文" },
  { value: "en-US", label: "English" },
] as const;

const DICTIONARIES: Record<Locale, I18nDictionary> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

export function normalizeLocale(value: string | null | undefined): Locale {
  const raw = String(value || "")
    .trim()
    .toLowerCase();
  if (raw === "en" || raw.startsWith("en-") || raw.startsWith("en_")) {
    return "en-US";
  }
  return "zh-CN";
}

function storageKeyForScope(scope: "public" | "admin"): string {
  return scope === "admin" ? ADMIN_LOCALE_STORAGE_KEY : PUBLIC_LOCALE_STORAGE_KEY;
}

function readStoredLocale(scope: "public" | "admin" = "public"): Locale | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(storageKeyForScope(scope));
    return stored ? normalizeLocale(stored) : null;
  } catch {
    return null;
  }
}

function writeStoredLocale(locale: Locale, scope: "public" | "admin" = "public"): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKeyForScope(scope), locale);
  } catch {
    // Ignore storage errors
  }
}

export function translate(
  locale: Locale,
  key: I18nKey,
  params?: Record<string, string | number>
): string {
  const dict = DICTIONARIES[locale] ?? zhCN;
  let text = dict[key] ?? zhCN[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  applyDefaultLocale: (next?: string | null) => void;
  toggleLocale: () => void;
  t: (key: I18nKey, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  scope = "public",
  initialLocale,
  children,
}: {
  scope?: "public" | "admin";
  initialLocale?: string | null;
  children: ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const stored = readStoredLocale(scope);
    if (stored) return stored;
    if (initialLocale) return normalizeLocale(initialLocale);
    if (typeof navigator !== "undefined" && navigator.language) {
      return normalizeLocale(navigator.language);
    }
    return "zh-CN";
  });

  const setLocale = useCallback(
    (next: Locale) => {
      const normalized = normalizeLocale(next);
      setLocaleState(normalized);
      writeStoredLocale(normalized, scope);
    },
    [scope]
  );

  const applyDefaultLocale = useCallback(
    (next?: string | null) => {
      const raw = String(next || "").trim();
      if (!raw || readStoredLocale(scope) !== null) return;
      const normalized = normalizeLocale(raw);
      setLocaleState((prev) => (prev === normalized ? prev : normalized));
    },
    [scope]
  );

  const toggleLocale = useCallback(() => {
    setLocale(locale === "zh-CN" ? "en-US" : "zh-CN");
  }, [locale, setLocale]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const key = storageKeyForScope(scope);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue) return;
      setLocaleState(normalizeLocale(event.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [scope]);

  const t = useCallback(
    (key: I18nKey, params?: Record<string, string | number>) => translate(locale, key, params),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, applyDefaultLocale, toggleLocale, t }),
    [locale, setLocale, applyDefaultLocale, toggleLocale, t]
  );

  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (ctx) return ctx;
  return {
    locale: "zh-CN",
    setLocale: () => {},
    applyDefaultLocale: () => {},
    toggleLocale: () => {},
    t: (key, params) => translate("zh-CN", key, params),
  };
}
