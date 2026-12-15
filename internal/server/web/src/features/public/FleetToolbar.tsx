import { useEffect, useState, type RefObject } from "react";
import { Compass, LayoutGrid, Search, Table2, X } from "lucide-react";
import { motion } from "motion/react";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  DEFAULT_GROUP,
  REGION_GROUP,
  splitGroupSelection,
  type GroupTabItem,
  type PublicStatusFilter,
  type PublicViewMode,
} from "./public-helpers";

export interface FleetToolbarProps {
  groupTabs: GroupTabItem[];
  selectedGroup: string;
  onSelectGroup: (nextGroup: string) => void;
  statusFilter: PublicStatusFilter;
  onStatusFilterChange: (nextStatus: PublicStatusFilter) => void;
  offlineCount: number;
  searchQuery: string;
  onSearchChange: (nextQuery: string) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  viewMode: PublicViewMode;
  onViewModeChange: (nextMode: PublicViewMode) => void;
  visibleCount: number;
  groupTotalCount: number;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
}

const SPRING_TRANSITION = { type: "spring", stiffness: 440, damping: 36 } as const;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

export function FleetToolbar({
  groupTabs,
  selectedGroup,
  onSelectGroup,
  statusFilter,
  onStatusFilterChange,
  offlineCount,
  searchQuery,
  onSearchChange,
  searchInputRef,
  viewMode,
  onViewModeChange,
  hasActiveFilters,
  onResetFilters,
}: FleetToolbarProps) {
  const { locale, t } = useI18n();
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState("");

  const { parentGroup, childValue } = splitGroupSelection(selectedGroup);
  const activeTab =
    groupTabs.find((tab) => tab.id === parentGroup) ??
    groupTabs.find((tab) => tab.id === DEFAULT_GROUP);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isEditableElement(event.target)) return;
      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [searchInputRef]);

  const inputValue = composing ? draft : searchQuery;
  const showStatusSwitch = offlineCount > 0 || statusFilter !== "all";

  const statusOptions: Array<{ key: PublicStatusFilter; label: string }> = [
    { key: "all", label: locale === "en-US" ? "All" : "全部" },
    { key: "online", label: locale === "en-US" ? "Online" : "在线" },
    { key: "offline", label: locale === "en-US" ? "Offline" : "离线" },
  ];

  const viewOptions: Array<{
    key: PublicViewMode;
    label: string;
    icon: typeof LayoutGrid;
  }> = [
    { key: "specimen", label: locale === "en-US" ? "Grid" : "矩阵", icon: LayoutGrid },
    { key: "ledger", label: locale === "en-US" ? "List" : "列表", icon: Table2 },
    { key: "constellation", label: locale === "en-US" ? "Globe" : "星图", icon: Compass },
  ];

  return (
    <section
      aria-label={t("common.filter")}
      className="sticky top-14 z-20 -mx-4 border-b border-border bg-background/90 px-4 backdrop-blur-[18px] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
    >
      {/* Single-Row 44px Fleet Bar */}
      <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* Left: Clean Group Tabs + Optional Inline Status Switch */}
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-4 overflow-x-auto">
          <div
            role="tablist"
            aria-label={locale === "en-US" ? "Server groups" : "节点分组"}
            className="flex shrink-0 items-center gap-5"
          >
            {groupTabs.map((tab) => {
              const isSelected = parentGroup === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => onSelectGroup(tab.id)}
                  className={cn(
                    "relative inline-flex h-[44px] shrink-0 items-center gap-1.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                    isSelected
                      ? "font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[11px] font-normal text-muted-foreground tabular-nums">
                    {tab.count}
                  </span>
                  {isSelected ? (
                    <motion.span
                      layoutId="public-group-underline"
                      transition={SPRING_TRANSITION}
                      className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#171717] dark:bg-[#ededed]"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          {showStatusSwitch ? (
            <>
              <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border" />
              <div
                role="radiogroup"
                aria-label={locale === "en-US" ? "Filter by status" : "按状态筛选"}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted/60 p-0.5"
              >
                {statusOptions.map((opt) => {
                  const active = statusFilter === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => onStatusFilterChange(opt.key)}
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                        active
                          ? "bg-foreground font-medium text-background"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        {/* Right: Compact Search + 3-Mode View Switcher */}
        <div className="flex shrink-0 items-center gap-2 py-1.5">
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={onResetFilters}
              className="px-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {locale === "en-US" ? "Reset" : "重置"}
            </button>
          ) : null}

          <div className="relative w-[184px] sm:w-[204px]">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={searchInputRef}
              type="search"
              value={inputValue}
              onCompositionStart={() => {
                setComposing(true);
                setDraft(searchQuery);
              }}
              onCompositionEnd={(event) => {
                const finalVal = event.currentTarget.value;
                setComposing(false);
                setDraft(finalVal);
                onSearchChange(finalVal);
              }}
              onChange={(event) => {
                const nextVal = event.target.value;
                if (composing) {
                  setDraft(nextVal);
                  return;
                }
                onSearchChange(nextVal);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                if (composing || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (inputValue) {
                  setDraft("");
                  onSearchChange("");
                } else {
                  searchInputRef.current?.blur();
                }
              }}
              placeholder={locale === "en-US" ? "Filter hosts…" : "搜索节点…"}
              aria-label={t("common.search")}
              className="h-7 rounded-[6px] border-0 bg-card pr-7 pl-7.5 text-xs shadow-[var(--geist-shadow-subtle-2)] placeholder:text-muted-foreground/80 [&::-webkit-search-cancel-button]:hidden"
            />
            {inputValue ? (
              <button
                type="button"
                onClick={() => {
                  setComposing(false);
                  setDraft("");
                  onSearchChange("");
                  searchInputRef.current?.focus();
                }}
                aria-label={locale === "en-US" ? "Clear search" : "清空搜索"}
                className="absolute top-1/2 right-1.5 inline-flex size-4 -translate-y-1/2 items-center justify-center rounded-[4px] text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 font-mono text-[10px] text-muted-foreground/80 sm:inline-block"
              >
                /
              </kbd>
            )}
          </div>

          <div
            role="radiogroup"
            aria-label={locale === "en-US" ? "Fleet view mode" : "视图切换"}
            className="inline-flex items-center rounded-[6px] bg-card p-0.5 shadow-[var(--geist-shadow-subtle-2)]"
          >
            {viewOptions.map((opt) => {
              const Icon = opt.icon;
              const active = viewMode === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onViewModeChange(opt.key)}
                  className={cn(
                    "relative inline-flex h-6 items-center gap-1 rounded-[4px] px-2 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                    active
                      ? "font-medium text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId="public-view-pill"
                      transition={SPRING_TRANSITION}
                      className="absolute inset-0 rounded-[4px] bg-primary"
                    />
                  ) : null}
                  <Icon aria-hidden="true" className="relative z-10 size-3 shrink-0" />
                  <span className="relative z-10 hidden sm:inline">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Slim Sub-Tag / Region Children Row (only shown when active tab has nested children) */}
      {activeTab && activeTab.children.length > 0 ? (
        <div
          role="tablist"
          aria-label={
            activeTab.id === REGION_GROUP
              ? locale === "en-US"
                ? "Regions"
                : "地区筛选"
              : locale === "en-US"
                ? "Sub-tags"
                : "二级标签"
          }
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-t border-border/70 py-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!childValue}
            onClick={() => onSelectGroup(activeTab.id)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
              !childValue
                ? "bg-foreground font-medium text-background"
                : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            )}
          >
            <span>{t("common.all")}</span>
            <span className="font-mono text-[10px] opacity-75 tabular-nums">{activeTab.count}</span>
          </button>
          {activeTab.children.map((child) => {
            const isChildSelected = selectedGroup === child.id;
            return (
              <button
                key={child.id}
                type="button"
                role="tab"
                aria-selected={isChildSelected}
                onClick={() => onSelectGroup(child.id)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                  isChildSelected
                    ? "bg-foreground font-medium text-background"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                )}
              >
                {child.code ? (
                  <span className="font-mono text-[10px] opacity-75">{child.code}</span>
                ) : null}
                <span>{child.label}</span>
                <span className="font-mono text-[10px] opacity-75 tabular-nums">{child.count}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
