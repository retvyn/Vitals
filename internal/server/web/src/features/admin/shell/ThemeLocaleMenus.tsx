import { Moon, Sun } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export interface ThemeLocaleMenusProps {
  className?: string;
}

export function ThemeLocaleMenus({ className }: ThemeLocaleMenusProps) {
  const { locale, toggleLocale, t } = useI18n();
  const { resolvedTheme, setMode } = useTheme();
  const isZh = locale === "zh-CN";
  const isDark = resolvedTheme === "dark";
  const nextThemeLabel = isDark ? t("theme.paper") : t("theme.carbon");

  return (
    <div className={cn("inline-flex items-center gap-0.5", className)}>
      <button
        type="button"
        onClick={toggleLocale}
        aria-label={isZh ? t("locale.enUS") : t("locale.zhCN")}
        title={isZh ? t("locale.enUS") : t("locale.zhCN")}
        className="inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-[6px] px-2 font-mono text-[12px] font-normal text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
      >
        {isZh ? "EN" : "中"}
      </button>

      <button
        type="button"
        onClick={() => setMode(isDark ? "light" : "dark")}
        aria-label={`${t("theme.label")}: ${nextThemeLabel}`}
        title={nextThemeLabel}
        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-secondary)] transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
      >
        {isDark ? (
          <Sun aria-hidden="true" className="size-[15px]" />
        ) : (
          <Moon aria-hidden="true" className="size-[15px]" />
        )}
      </button>
    </div>
  );
}
