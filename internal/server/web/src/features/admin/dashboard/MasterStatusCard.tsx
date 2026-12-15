import { RefreshCw } from "lucide-react";
import { BraunTickMeter } from "@/components/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBinaryBytes, formatUptime, formatVersionLabel } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { SystemStatusView } from "@/lib/types";
import { formatDashboardPercent } from "./dashboard-utils";

export interface MasterStatusCardProps {
  status: SystemStatusView | null;
  loading: boolean;
  stale: boolean;
  onRefresh: () => void;
}

export function MasterStatusCard({
  status,
  loading,
  stale,
  onRefresh,
}: MasterStatusCardProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";

  const versionText = formatVersionLabel(status?.version);
  const wsAdmin = status?.ws_clients?.admin ?? 0;
  const wsPublic = status?.ws_clients?.public ?? 0;

  return (
    <section
      aria-label={t("admin.dashboard.systemRuntime")}
      className="geist-card-inverted flex h-full flex-col justify-between p-5"
    >
      <div className="flex items-start justify-between gap-3 border-b border-[#2a2a2a] pb-3.5 dark:border-[#d4d4d4]">
        <div className="min-w-0 space-y-0.5">
          <div className="text-[13px] font-medium tracking-[-0.01em]">
            {t("admin.dashboard.systemRuntime")}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-white/55 tabular-nums dark:text-[#0a0a0a]/55">
            <span>{versionText}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {stale ? (
            <span className="font-mono text-[10px] tracking-[0.04em] uppercase text-white/65 dark:text-[#0a0a0a]/65">
              {isEn ? "Stale" : "过期"}
            </span>
          ) : null}
          <button
            type="button"
            onClick={onRefresh}
            aria-label={t("common.refresh")}
            title={t("common.refresh")}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-white/65 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 dark:text-[#0a0a0a]/65 dark:hover:bg-black/10 dark:hover:text-[#0a0a0a]"
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      {loading && !status ? (
        <div className="flex flex-1 flex-col justify-center gap-3 py-4">
          <Skeleton className="h-9 w-full bg-white/10 dark:bg-black/10" />
          <Skeleton className="h-9 w-full bg-white/10 dark:bg-black/10" />
          <Skeleton className="h-9 w-full bg-white/10 dark:bg-black/10" />
        </div>
      ) : !status ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center">
          <p className="font-mono text-xs text-white/65 dark:text-[#0a0a0a]/65">
            {isEn ? "Controller metrics unavailable" : "暂时无法获取主控运行状态"}
          </p>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex h-7 cursor-pointer items-center rounded-[6px] border border-[#2a2a2a] px-3 font-mono text-[11px] transition-colors hover:bg-white/10 dark:border-[#d4d4d4] dark:hover:bg-black/10"
          >
            {t("common.retry")}
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3 border-b border-[#2a2a2a] py-3.5 dark:border-[#d4d4d4]">
            <div className="min-w-0">
              <div className="font-mono text-[10px] tracking-[0.04em] uppercase text-white/50 dark:text-[#0a0a0a]/55">
                {isEn ? "Uptime" : "运行时长"}
              </div>
              <div className="mt-1 truncate font-mono text-xs tabular-nums">
                {formatUptime(status.uptime_sec, locale)}
              </div>
            </div>

            <div className="min-w-0">
              <div className="font-mono text-[10px] tracking-[0.04em] uppercase text-white/50 dark:text-[#0a0a0a]/55">
                {isEn ? "Host Load" : "系统负载"}
              </div>
              <div className="mt-1 font-mono text-xs tabular-nums">
                {status.host?.load1 !== undefined ? status.host.load1.toFixed(2) : "--"}
              </div>
            </div>

            <div className="min-w-0">
              <div className="font-mono text-[10px] tracking-[0.04em] uppercase text-white/50 dark:text-[#0a0a0a]/55">
                WS
              </div>
              <div className="mt-1 truncate font-mono text-xs tabular-nums">
                {wsAdmin + wsPublic}{" "}
                <span className="text-[10px] text-white/50 dark:text-[#0a0a0a]/55">
                  ({wsAdmin}A/{wsPublic}P)
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-3 border-b border-[#2a2a2a] py-3.5 dark:border-[#d4d4d4]">
            <BraunTickMeter
              inverted
              ticks={24}
              label={isEn ? "Host CPU" : "宿主机 CPU"}
              value={status.host?.cpu_percent}
              valueText={formatDashboardPercent(status.host?.cpu_percent)}
              detail={`${isEn ? "Controller" : "主控进程"} ${formatDashboardPercent(status.process?.cpu_percent)}`}
            />

            <BraunTickMeter
              inverted
              ticks={24}
              label={isEn ? "Host Memory" : "宿主机内存"}
              value={status.host?.mem_used_percent}
              valueText={formatDashboardPercent(status.host?.mem_used_percent)}
              detail={`${isEn ? "Process RSS" : "主控 RSS"} ${formatBinaryBytes(status.process?.rss)}`}
            />
          </div>

          <div className="grid grid-cols-3 gap-3 pt-3.5">
            <div className="min-w-0">
              <div className="font-mono text-[10px] tracking-[0.04em] uppercase text-white/50 dark:text-[#0a0a0a]/55">
                TSDB
              </div>
              <div className="mt-0.5 truncate font-mono text-xs tabular-nums">
                {formatBinaryBytes(status.data_dir?.tsdb_bytes)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="font-mono text-[10px] tracking-[0.04em] uppercase text-white/50 dark:text-[#0a0a0a]/55">
                State
              </div>
              <div className="mt-0.5 truncate font-mono text-xs tabular-nums">
                {formatBinaryBytes(status.data_dir?.state_bytes)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="font-mono text-[10px] tracking-[0.04em] uppercase text-white/50 dark:text-[#0a0a0a]/55">
                {isEn ? "Free Disk" : "可用磁盘"}
              </div>
              <div className="mt-0.5 truncate font-mono text-xs tabular-nums">
                {formatBinaryBytes(status.data_dir?.free_bytes)}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
