import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Pause, Play, RefreshCw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DataTable, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { LogsPageProps } from "@/features/admin/page-contracts";
import { syncAdminQueryParams } from "@/features/admin/shell/admin-nav";
import { AdminApiError, clearAdminLogs, fetchAdminLogs } from "@/lib/api";
import { copyTextToClipboard, getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { AdminLogEntry, AdminLogLevel } from "@/lib/types";
import { cn } from "@/lib/utils";
import { LogDetailSheet } from "./LogDetailSheet";
import {
  buildLogColumns,
  formatEntryForCopy,
  getLogLevelDotClass,
  getLogLevelLabel,
} from "./log-helpers";

const LOG_LIMIT = 500;
const LOG_POLL_MS = 2000;
const TAB_LEVELS: readonly AdminLogLevel[] = ["all", "info", "warning", "error", "debug"];

type LevelCounts = Record<Exclude<AdminLogLevel, "all" | "silent">, number>;

const EMPTY_COUNTS: LevelCounts = { info: 0, warning: 0, error: 0, debug: 0 };

function readInitialLogsQuery(fallbackLevel: AdminLogLevel): {
  level: AdminLogLevel;
  q: string;
} {
  if (typeof window === "undefined") return { level: fallbackLevel, q: "" };
  try {
    const params = new URLSearchParams(window.location.search);
    const rawLevel = (params.get("level") || "").trim().toLowerCase();
    const level: AdminLogLevel = TAB_LEVELS.includes(rawLevel as AdminLogLevel)
      ? (rawLevel as AdminLogLevel)
      : fallbackLevel;
    return { level, q: params.get("q")?.trim() || "" };
  } catch {
    return { level: fallbackLevel, q: "" };
  }
}

const LogsPage = memo(function LogsPage({ initialLevel = "all" }: LogsPageProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";

  const [initialQuery] = useState(() => readInitialLogsQuery(initialLevel));
  const [level, setLevel] = useState<AdminLogLevel>(initialQuery.level);
  const [search, setSearch] = useState(initialQuery.q);
  const deferredSearch = useDeferredValue(search);
  const [paused, setPaused] = useState(false);
  const [entries, setEntries] = useState<AdminLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncFailed, setSyncFailed] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [levelCounts, setLevelCounts] = useState<LevelCounts>(EMPTY_COUNTS);
  const [detailEntry, setDetailEntry] = useState<AdminLogEntry | null>(null);
  const [copiedDetailId, setCopiedDetailId] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);

  const inFlightRef = useRef(false);
  const reqSeqRef = useRef(0);
  const lastSignatureRef = useRef("");
  const errorNotifiedRef = useRef(false);
  const copiedTimerRef = useRef<number | null>(null);

  const loadLogs = useCallback(
    async (targetLevel: AdminLogLevel, force = false) => {
      if (inFlightRef.current && !force) return;
      const seq = ++reqSeqRef.current;
      inFlightRef.current = true;
      try {
        const data = await fetchAdminLogs(targetLevel, LOG_LIMIT);
        if (seq !== reqSeqRef.current) return;
        const list = Array.isArray(data.entries) ? data.entries : [];
        const sorted = [...list].sort((a, b) => b.id - a.id || b.timestamp - a.timestamp);
        const signature = `${targetLevel}:${sorted.length}:${sorted[0]?.id ?? ""}:${
          sorted[sorted.length - 1]?.id ?? ""
        }`;

        errorNotifiedRef.current = false;
        setSyncFailed(false);
        setLoading(false);

        if (force || signature !== lastSignatureRef.current) {
          lastSignatureRef.current = signature;
          setEntries(sorted);
          setLoadedAt(Date.now());
          if (targetLevel === "all") {
            const nextCounts: LevelCounts = { info: 0, warning: 0, error: 0, debug: 0 };
            for (const item of sorted) {
              if (item.level in nextCounts) {
                nextCounts[item.level as keyof LevelCounts] += 1;
              }
            }
            setLevelCounts(nextCounts);
          }
        }
      } catch (error) {
        if (seq !== reqSeqRef.current) return;
        setSyncFailed(true);
        setLoading(false);
        if (
          !errorNotifiedRef.current &&
          !(error instanceof AdminApiError && error.status === 401)
        ) {
          toast.error(getErrorMessage(error, isEn ? "Failed to load logs" : "加载日志失败"));
          errorNotifiedRef.current = true;
        }
      } finally {
        if (seq === reqSeqRef.current) {
          inFlightRef.current = false;
        }
      }
    },
    [isEn]
  );

  useEffect(() => {
    syncAdminQueryParams({
      level: level === "all" ? null : level,
      q: search.trim() || null,
    });
  }, [level, search]);

  useEffect(() => {
    lastSignatureRef.current = "";
    void loadLogs(level, true);
  }, [level, loadLogs]);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadLogs(level, false);
    }, LOG_POLL_MS);

    const onVisibility = () => {
      if (!document.hidden) void loadLogs(level, false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [level, loadLogs, paused]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const filteredEntries = useMemo(() => {
    const keyword = deferredSearch.trim().toLowerCase();
    if (!keyword) return entries;
    return entries.filter((entry) => {
      const msg = String(entry.message || "").toLowerCase();
      const src = String(entry.source || "").toLowerCase();
      return msg.includes(keyword) || src.includes(keyword) || entry.level.includes(keyword);
    });
  }, [entries, deferredSearch]);

  const totalCount = levelCounts.info + levelCounts.warning + levelCounts.error + levelCounts.debug;

  const columns = useMemo(() => buildLogColumns(locale, t), [locale, t]);

  const handleCopyFiltered = async () => {
    if (filteredEntries.length === 0) return;
    const payload = filteredEntries.map((entry) => formatEntryForCopy(entry, locale)).join("\n");
    try {
      await copyTextToClipboard(payload);
      toast.success(
        isEn
          ? `Copied ${filteredEntries.length} log entries`
          : `已复制 ${filteredEntries.length} 条日志`
      );
    } catch {
      toast.error(isEn ? "Clipboard copy failed" : "复制失败，请检查剪贴板权限");
    }
  };

  const handleClearLogs = async () => {
    if (clearing || (entries.length === 0 && totalCount === 0)) return;
    setClearing(true);
    const seq = ++reqSeqRef.current;
    inFlightRef.current = true;
    try {
      await clearAdminLogs();
      if (seq !== reqSeqRef.current) return;
      lastSignatureRef.current = "";
      errorNotifiedRef.current = false;
      setSyncFailed(false);
      setEntries([]);
      setLevelCounts(EMPTY_COUNTS);
      setDetailEntry(null);
      setLoadedAt(Date.now());
      toast.success(isEn ? "System logs cleared" : "系统日志已清空");
    } catch (error) {
      if (seq !== reqSeqRef.current) return;
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, isEn ? "Failed to clear logs" : "清空日志失败"));
      }
    } finally {
      if (seq === reqSeqRef.current) {
        inFlightRef.current = false;
      }
      setClearing(false);
    }
  };

  const handleCopyEntry = async (entry: AdminLogEntry) => {
    try {
      await copyTextToClipboard(formatEntryForCopy(entry, locale));
      setCopiedDetailId(entry.id);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedDetailId(null), 1500);
      toast.success(isEn ? "Log entry copied" : "日志已复制");
    } catch {
      toast.error(isEn ? "Clipboard copy failed" : "复制失败");
    }
  };

  const togglePolling = () => {
    setPaused((prev) => {
      const next = !prev;
      if (!next) void loadLogs(level, true);
      return next;
    });
  };

  const syncStamp = loadedAt
    ? new Date(loadedAt).toLocaleTimeString(locale, { hour12: false })
    : "";

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <PageHeader title={t("admin.logs.title")} />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            role="group"
            aria-label={t("admin.logs.level")}
            className="no-scrollbar flex items-center gap-1 overflow-x-auto"
          >
            {TAB_LEVELS.map((lvl) => {
              const active = level === lvl;
              const count =
                lvl === "all" ? totalCount : (levelCounts[lvl as keyof LevelCounts] ?? 0);
              const isMutedEmpty = !active && lvl !== "all" && count === 0;

              return (
                <button
                  key={lvl}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setLevel(lvl)}
                  className={cn(
                    "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                    active
                      ? "bg-primary text-primary-foreground"
                      : isMutedEmpty
                        ? "text-muted-foreground/50 hover:bg-muted/50 hover:text-muted-foreground"
                        : "text-[var(--ink-secondary)] hover:bg-muted/70 hover:text-foreground"
                  )}
                >
                  {lvl !== "all" && (active || count > 0) ? (
                    <span
                      aria-hidden="true"
                      className={cn("size-1.5 shrink-0 rounded-full", getLogLevelDotClass(lvl))}
                    />
                  ) : null}
                  <span>{getLogLevelLabel(lvl, locale)}</span>
                  <span
                    className={cn(
                      "font-mono text-[11px] tabular-nums",
                      active
                        ? "text-primary-foreground/75"
                        : isMutedEmpty
                          ? "text-muted-foreground/45"
                          : "text-muted-foreground"
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-1 flex-wrap items-center justify-end gap-1.5 sm:flex-initial">
            <div className="relative min-w-[180px] flex-1 sm:w-56 sm:flex-initial">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("admin.logs.searchPlaceholder")}
                aria-label={t("admin.logs.searchPlaceholder")}
                className="h-8 bg-card pl-8 text-xs"
              />
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={!paused}
              onClick={togglePolling}
              title={
                syncStamp
                  ? isEn
                    ? `Last synced ${syncStamp}`
                    : `上次同步 ${syncStamp}`
                  : undefined
              }
              className="h-8 gap-1.5 px-2.5 text-xs"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  syncFailed
                    ? "bg-destructive"
                    : paused
                      ? "bg-muted-foreground"
                      : "bg-[#297a3a] dark:bg-[#3dd68c]"
                )}
              />
              {paused ? (
                <Play aria-hidden="true" className="size-3" />
              ) : (
                <Pause aria-hidden="true" className="size-3" />
              )}
              <span>
                {syncFailed
                  ? isEn
                    ? "Error"
                    : "异常"
                  : paused
                    ? isEn
                      ? "Resume"
                      : "已暂停"
                    : isEn
                      ? "Live"
                      : "实时"}
              </span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={t("common.refresh")}
              title={t("common.refresh")}
              onClick={() => void loadLogs(level, true)}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 px-2.5 text-xs tabular-nums"
              disabled={filteredEntries.length === 0}
              onClick={() => void handleCopyFiltered()}
            >
              <Copy aria-hidden="true" className="size-3.5" />
              <span>
                {isEn ? "Copy" : "复制"}
                {filteredEntries.length > 0 ? ` (${filteredEntries.length})` : ""}
              </span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 px-2.5 text-xs hover:border-destructive/40 hover:text-destructive"
              disabled={clearing || (entries.length === 0 && totalCount === 0)}
              onClick={() => void handleClearLogs()}
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
              <span>{t("admin.logs.clear")}</span>
            </Button>
          </div>
        </div>

        <DataTable
          columns={columns}
          data={filteredEntries}
          loading={loading && entries.length === 0}
          skeletonRows={8}
          showSearch={false}
          enablePagination
          pageSize={50}
          paginationResetKey={`${level}\0${deferredSearch.trim()}`}
          getRowId={(row) => String(row.id)}
          onRowClick={(entry) => setDetailEntry(entry)}
          emptyTitle={t("admin.logs.empty")}
          emptyAction={
            level !== "all" || search.trim() ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setLevel("all");
                  setSearch("");
                }}
              >
                {t("public.card.clearFilters")}
              </Button>
            ) : undefined
          }
        />
      </div>

      <LogDetailSheet
        entry={detailEntry}
        copied={detailEntry !== null && copiedDetailId === detailEntry.id}
        onClose={() => setDetailEntry(null)}
        onCopyEntry={(entry) => void handleCopyEntry(entry)}
      />
    </div>
  );
});

export default LogsPage;
