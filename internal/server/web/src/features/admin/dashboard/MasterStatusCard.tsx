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

export function MasterStatusCard({ status, loading, stale, onRefresh }: MasterStatusCardProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";

  const versionText = formatVersionLabel(status?.version);
  const wsAdmin = status?.ws_clients?.admin ?? 0;
  const wsPublic = status?.ws_clients?.public ?? 0;

  return (
    <section
      aria-label={t("admin.dashboard.systemRuntime")}
      className="geist-card-inverted flex h-full flex-col justify-between p-4.5"
    >
      <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-2.5">
        <div className="min-w-0 space-y-0.5">
          <div className="text-[13px] font-medium tracking-[-0.01em] text-white">
            {t("admin.dashboard.systemRuntime")}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-white/65 tabular-nums">
            <span>{versionText}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {stale ? (
            <span className="text-[11px] text-white/65">{isEn ? "Stale" : "过期"}</span>
          ) : null}
          <button
            type="button"
            onClick={onRefresh}
            aria-label={t("common.refresh")}
            title={t("common.refresh")}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-white/65 transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none"
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      {loading && !status ? (
        <div className="flex flex-1 flex-col justify-center gap-3 py-4">
          <Skeleton className="h-9 w-full bg-white/10" />
          <Skeleton className="h-9 w-full bg-white/10" />
          <Skeleton className="h-9 w-full bg-white/10" />
        </div>
      ) : !status ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center">
          <p className="text-xs text-white/65">
            {isEn ? "Server metrics unavailable" : "暂时无法获取主控运行状态"}
          </p>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex h-7 cursor-pointer items-center rounded-[6px] border border-white/15 px-3 text-xs text-white transition-colors hover:bg-white/10"
          >
            {t("common.retry")}
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3 border-b border-white/10 py-2.5">
            <div className="min-w-0">
              <div className="text-[11px] text-white/65">{isEn ? "Uptime" : "运行时长"}</div>
              <div className="mt-1 truncate font-mono text-xs text-white tabular-nums">
                {formatUptime(status.uptime_sec, locale)}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-white/65">{isEn ? "Load" : "系统负载"}</div>
              <div className="mt-1 font-mono text-xs text-white tabular-nums">
                {status.host?.load1 !== undefined ? status.host.load1.toFixed(2) : "--"}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-white/65">{isEn ? "Clients" : "连接数"}</div>
              <div
                className="mt-1 truncate font-mono text-xs text-white tabular-nums"
                title={
                  isEn
                    ? `${wsAdmin} admin, ${wsPublic} public`
                    : `后台 ${wsAdmin}，公开 ${wsPublic}`
                }
              >
                {wsAdmin + wsPublic}
              </div>
            </div>
          </div>

          <div className="space-y-2 border-b border-white/10 py-2.5">
            <BraunTickMeter
              inverted
              ticks={25}
              label={isEn ? "Host CPU" : "宿主机 CPU"}
              value={status.host?.cpu_percent}
              valueText={formatDashboardPercent(status.host?.cpu_percent)}
              detail={`${isEn ? "Server" : "主控"} ${formatDashboardPercent(status.process?.cpu_percent)}`}
            />

            <BraunTickMeter
              inverted
              ticks={25}
              label={isEn ? "Host Memory" : "宿主机内存"}
              value={status.host?.mem_used_percent}
              valueText={formatDashboardPercent(status.host?.mem_used_percent)}
              detail={`${isEn ? "Server" : "主控"} ${formatBinaryBytes(status.process?.rss)}`}
            />
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2.5">
            <div className="min-w-0">
              <div className="text-[11px] text-white/65">{isEn ? "History" : "历史数据"}</div>
              <div className="mt-0.5 truncate font-mono text-xs text-white tabular-nums">
                {formatBinaryBytes(status.data_dir?.tsdb_bytes)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] text-white/65">{isEn ? "Database" : "配置存储"}</div>
              <div className="mt-0.5 truncate font-mono text-xs text-white tabular-nums">
                {formatBinaryBytes(status.data_dir?.state_bytes)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] text-white/65">{isEn ? "Free Disk" : "可用磁盘"}</div>
              <div className="mt-0.5 truncate font-mono text-xs text-white tabular-nums">
                {formatBinaryBytes(status.data_dir?.free_bytes)}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
