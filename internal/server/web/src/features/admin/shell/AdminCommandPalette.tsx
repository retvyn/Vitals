import { memo, useEffect, useEffectEvent, useMemo } from "react";
import {
  ArrowUpRight,
  Download,
  Languages,
  LogOut,
  Monitor,
  Moon,
  Server,
  Sun,
} from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { resolvePublicMonitorURL } from "@/lib/api";
import { resolveNodeId, resolveNodeName } from "@/lib/format";
import { normalizeIsoRegion } from "@/lib/geo";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import type { AdminPage, NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ADMIN_NAV_ITEMS } from "./admin-nav";

export interface AdminCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodes: NodeView[];
  publicUrl?: string;
  onNavigate: (page: AdminPage, section?: string | null) => void;
  onSelectNode: (nodeId: string) => void;
  onExportConfig: () => Promise<void>;
  onRequestLogout: () => void;
}

export const AdminCommandPalette = memo(function AdminCommandPalette({
  open,
  onOpenChange,
  nodes,
  publicUrl,
  onNavigate,
  onSelectNode,
  onExportConfig,
  onRequestLogout,
}: AdminCommandPaletteProps) {
  const { locale, toggleLocale, t } = useI18n();
  const { mode, setMode } = useTheme();
  const isEn = locale === "en-US";
  const togglePalette = useEffectEvent(() => {
    onOpenChange(!open);
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        togglePalette();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const pageEntries = useMemo(() => {
    const items: Array<{
      key: string;
      page: AdminPage;
      section: string | null;
      label: string;
      keywords: string;
      icon: (typeof ADMIN_NAV_ITEMS)[number]["icon"];
    }> = [];
    for (const item of ADMIN_NAV_ITEMS) {
      const baseLabel = t(item.labelKey);
      items.push({
        key: item.id,
        page: item.id,
        section: item.children?.[0]?.id ?? null,
        label: baseLabel,
        keywords: `${item.id} ${item.shortEn} ${item.shortZh} ${baseLabel}`,
        icon: item.icon,
      });
      for (const child of item.children ?? []) {
        const childLabel = !isEn && child.shortZh ? child.shortZh : t(child.labelKey);
        items.push({
          key: `${item.id}:${child.id}`,
          page: item.id,
          section: child.id,
          label: `${baseLabel} / ${childLabel}`,
          keywords: `${item.id} ${child.id} ${baseLabel} ${childLabel}`,
          icon: item.icon,
        });
      }
    }
    return items;
  }, [isEn, t]);

  const runAndClose = (action: () => void) => {
    onOpenChange(false);
    action();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("admin.commandPalette")}
      description={t("admin.commandPlaceholder")}
      className="sm:max-w-xl"
    >
      {open ? (
        <Command>
          <CommandInput placeholder={t("admin.commandPlaceholder")} />
          <CommandList className="max-h-80">
            <CommandEmpty className="text-xs">{t("common.noResults")}</CommandEmpty>

            <CommandGroup heading={isEn ? "Pages" : "页面导航"}>
              {pageEntries.map((entry) => {
                const Icon = entry.icon;
                return (
                  <CommandItem
                    key={entry.key}
                    value={entry.keywords}
                    onSelect={() => runAndClose(() => onNavigate(entry.page, entry.section))}
                  >
                    <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    <span className="truncate">{entry.label}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>

            {nodes.length > 0 ? (
              <>
                <CommandSeparator />
                <CommandGroup heading={isEn ? "Nodes" : t("admin.nav.servers")}>
                  {nodes.map((node) => {
                    const id = resolveNodeId(node);
                    const name = resolveNodeName(node);
                    const ip = node.stats.public_ipv4 || node.stats.public_ipv6 || "";
                    const iso = normalizeIsoRegion(node.region);
                    const online = node.status === "online";
                    return (
                      <CommandItem
                        key={id}
                        value={`${name} ${id} ${ip} ${node.stats.hostname || ""} ${iso} ${(node.groups || []).join(" ")}`}
                        onSelect={() => runAndClose(() => onSelectNode(id))}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            online ? "bg-[var(--ink-terminal)]" : "bg-destructive"
                          )}
                        />
                        <Server aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        {iso ? (
                          <span className="rounded-[2px] px-1 py-px font-mono text-[10px] tracking-[0.04em] text-muted-foreground shadow-[var(--geist-shadow-subtle-2)]">
                            {iso}
                          </span>
                        ) : null}
                        <span className="truncate">{name}</span>
                        {ip ? (
                          <CommandShortcut className="font-mono tabular-nums">{ip}</CommandShortcut>
                        ) : null}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </>
            ) : null}

            <CommandSeparator />

            <CommandGroup heading={isEn ? "Actions" : t("admin.dashboard.quickActions")}>
              <CommandItem
                value={`theme paper light ${t("theme.light")} ${t("theme.paper")}`}
                onSelect={() => runAndClose(() => setMode("light"))}
              >
                <Sun aria-hidden="true" className="size-3.5 text-muted-foreground" />
                <span>
                  {t("theme.label")}: {t("theme.paper")}
                </span>
                {mode === "light" ? (
                  <CommandShortcut className="text-[var(--ink-terminal)]">✓</CommandShortcut>
                ) : null}
              </CommandItem>
              <CommandItem
                value={`theme carbon dark ${t("theme.dark")} ${t("theme.carbon")}`}
                onSelect={() => runAndClose(() => setMode("dark"))}
              >
                <Moon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                <span>
                  {t("theme.label")}: {t("theme.carbon")}
                </span>
                {mode === "dark" ? (
                  <CommandShortcut className="text-[var(--ink-terminal)]">✓</CommandShortcut>
                ) : null}
              </CommandItem>
              <CommandItem
                value={`theme auto system ${t("theme.auto")}`}
                onSelect={() => runAndClose(() => setMode("auto"))}
              >
                <Monitor aria-hidden="true" className="size-3.5 text-muted-foreground" />
                <span>
                  {t("theme.label")}: {t("theme.auto")}
                </span>
                {mode === "auto" ? (
                  <CommandShortcut className="text-[var(--ink-terminal)]">✓</CommandShortcut>
                ) : null}
              </CommandItem>
              <CommandItem
                value={`language locale ${t("locale.label")} zh en`}
                onSelect={() => runAndClose(() => toggleLocale())}
              >
                <Languages aria-hidden="true" className="size-3.5 text-muted-foreground" />
                <span>
                  {t("locale.label")}: {locale === "zh-CN" ? t("locale.enUS") : t("locale.zhCN")}
                </span>
                <CommandShortcut>{locale === "zh-CN" ? "EN" : "中"}</CommandShortcut>
              </CommandItem>
              <CommandItem
                value={`public monitor status page ${t("admin.openPublic")}`}
                onSelect={() =>
                  runAndClose(() => {
                    window.open(
                      publicUrl || resolvePublicMonitorURL(),
                      "_blank",
                      "noopener,noreferrer"
                    );
                  })
                }
              >
                <ArrowUpRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
                <span>{t("admin.openPublic")}</span>
              </CommandItem>
              <CommandItem
                value={`export config backup json ${t("common.export")}`}
                onSelect={() =>
                  runAndClose(() => {
                    void onExportConfig();
                  })
                }
              >
                <Download aria-hidden="true" className="size-3.5 text-muted-foreground" />
                <span>{isEn ? "Export Configuration Backup" : "导出配置备份"}</span>
              </CommandItem>
              <CommandItem
                value={`logout sign out ${t("admin.logout")}`}
                onSelect={() => runAndClose(() => onRequestLogout())}
              >
                <LogOut aria-hidden="true" className="size-3.5 text-muted-foreground" />
                <span>{t("admin.logout")}</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
          <div className="flex items-center justify-between gap-3 border-t border-border bg-background/60 px-3.5 py-2 font-mono text-[10px] text-muted-foreground">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded-[3px] border border-border bg-card px-1 py-px text-[9px] text-foreground">
                  ↑↓
                </kbd>
                <span>{isEn ? "Navigate" : "移动"}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded-[3px] border border-border bg-card px-1 py-px text-[9px] text-foreground">
                  ↵
                </kbd>
                <span>{isEn ? "Select" : "打开"}</span>
              </span>
            </div>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded-[3px] border border-border bg-card px-1 py-px text-[9px] text-foreground">
                Esc
              </kbd>
              <span>{isEn ? "Close" : "关闭"}</span>
            </span>
          </div>
        </Command>
      ) : null}
    </CommandDialog>
  );
});
