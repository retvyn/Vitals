import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AdminNavigateFn } from "@/features/admin/page-contracts";
import { AdminApiError, fetchSystemStatus, fetchSystemUpdateInfo } from "@/lib/api";
import { formatBinaryBytes, formatUptime, formatVersionLabel, getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { SettingsView, SystemStatusView, SystemUpdateInfo } from "@/lib/types";
import { isValidHTTPURL, type ImportedSecretsRecoverySummary } from "@/lib/validation";
import { EditorialBandStack, EditorialSectionGrid, bi } from "../ops-shared";
import { BackupRestoreCard } from "./BackupRestoreCard";

export interface SystemSectionProps {
  settings: SettingsView | null;
  systemUpdateInfo: SystemUpdateInfo | null;
  refreshingSystemUpdate: boolean;
  startingSystemUpdate: boolean;
  busy: boolean;
  importing: boolean;
  importRecovery: ImportedSecretsRecoverySummary | null;
  onDismissRecovery: () => void;
  onRefreshSystemUpdate: () => Promise<void>;
  onTriggerSystemUpdate: () => Promise<void>;
  onExport: () => Promise<void>;
  onConfirmImport: (payload: Record<string, unknown>) => Promise<void>;
  onRequestSectionChange: (section: string) => void;
  onNavigate: AdminNavigateFn;
}

export function SystemSection({
  settings,
  systemUpdateInfo,
  refreshingSystemUpdate,
  startingSystemUpdate,
  busy,
  importing,
  importRecovery,
  onDismissRecovery,
  onRefreshSystemUpdate,
  onTriggerSystemUpdate,
  onExport,
  onConfirmImport,
  onRequestSectionChange,
  onNavigate,
}: SystemSectionProps) {
  const { locale, t } = useI18n();
  const [status, setStatus] = useState<SystemStatusView | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [fallbackUpdateInfo, setFallbackUpdateInfo] = useState<SystemUpdateInfo | null>(null);
  const [updateConfirmOpen, setUpdateConfirmOpen] = useState(false);

  const handleRefreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      setStatus(await fetchSystemStatus());
    } catch {
      // Keep previous or placeholder values on transient error
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchSystemStatus()
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (systemUpdateInfo !== null) return;
    let cancelled = false;
    fetchSystemUpdateInfo(false)
      .then((info) => {
        if (!cancelled) setFallbackUpdateInfo(info);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [systemUpdateInfo]);

  const updateInfo = systemUpdateInfo ?? fallbackUpdateInfo;
  const currentVersion = formatVersionLabel(
    updateInfo?.current_version || status?.version || settings?.version,
  );
  const latestVersion = updateInfo?.latest_version
    ? formatVersionLabel(updateInfo.latest_version)
    : "";
  const updateUnsupported = updateInfo?.supported === false;
  const updateBusy = startingSystemUpdate || Boolean(updateInfo?.updating);
  const canStartUpdate =
    Boolean(updateInfo?.available || updateInfo?.updating) && !updateUnsupported;

  const handleCheckUpdate = async () => {
    try {
      await onRefreshSystemUpdate();
      toast.success(bi(locale, "已刷新版本状态", "Update status refreshed"));
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, bi(locale, "检查更新失败", "Failed to check updates")));
      }
    }
  };

  const handleConfirmUpdate = async () => {
    setUpdateConfirmOpen(false);
    try {
      await onTriggerSystemUpdate();
      toast.success(bi(locale, "已触发服务端更新任务", "Server update started"));
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(
          getErrorMessage(error, bi(locale, "触发服务端更新失败", "Failed to trigger update")),
        );
      }
    }
  };

  const runtimeMetrics = [
    {
      label: bi(locale, "运行时长", "Uptime"),
      value: status ? formatUptime(status.uptime_sec, locale) : "--",
    },
    {
      label: bi(locale, "宿主机 CPU / 负载", "Host CPU / Load"),
      value: status
        ? `${status.host?.cpu_percent !== undefined ? `${status.host.cpu_percent.toFixed(1)}%` : "--"} · Load ${status.host?.load1 !== undefined ? status.host.load1.toFixed(2) : "--"}`
        : "--",
    },
    {
      label: bi(locale, "宿主机内存 / 主控 RSS", "Host Mem / RSS"),
      value: status
        ? `${status.host?.mem_used_percent !== undefined ? `${status.host.mem_used_percent.toFixed(1)}%` : "--"} · ${formatBinaryBytes(status.process?.rss || status.mem?.sys)}`
        : "--",
    },
    { label: "TSDB", value: status ? formatBinaryBytes(status.data_dir?.tsdb_bytes) : "--" },
    { label: "vitals.db", value: status ? formatBinaryBytes(status.data_dir?.state_bytes) : "--" },
    {
      label: bi(locale, "剩余磁盘", "Disk Free"),
      value: status ? formatBinaryBytes(status.data_dir?.free_bytes) : "--",
    },
  ];

  return (
    <>
      <EditorialBandStack>
        <EditorialSectionGrid
          title={bi(locale, "主控运行时", "Controller Runtime")}
          description={bi(
            locale,
            "当前主控版本、内存占用与嵌入式 TSDB / 状态存储健康度。",
            "Live controller release, memory footprint, and embedded TSDB / state storage telemetry.",
          )}
          asideAction={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingStatus}
              onClick={() => void handleRefreshStatus()}
            >
              <RefreshCw className={loadingStatus ? "size-3.5 animate-spin" : "size-3.5"} />
              <span>{t("common.refresh")}</span>
            </Button>
          }
          card={false}
        >
          <div className="geist-card-inverted p-5 sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-white/10 pb-4 dark:border-black/10">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-mono text-[18px] leading-none font-medium tracking-[-0.02em] tabular-nums text-white dark:text-[#0a0a0a]">
                  {currentVersion}
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#3dd68c] dark:text-[#297a3a]">
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-[#3dd68c] dark:bg-[#297a3a]"
                />
                <span>{status ? bi(locale, "运行中", "Online") : bi(locale, "读取中", "Syncing")}</span>
              </span>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-3">
              {runtimeMetrics.map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="text-[11px] text-white/55 dark:text-black/55">{item.label}</dt>
                  <dd className="mt-1 truncate font-mono text-[14px] tabular-nums text-white dark:text-[#0a0a0a]">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </EditorialSectionGrid>

        <EditorialSectionGrid
          title={t("admin.settings.systemUpdate")}
          description={bi(
            locale,
            "通过官方 HTTPS 发布源与 SHA256SUMS 校验执行原子升级。",
            "Verify signed HTTPS releases against SHA256SUMS and apply atomic upgrades.",
          )}
          card={false}
        >
          <div className="geist-card overflow-hidden">
            <div className="space-y-2 p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[15px] font-medium tabular-nums text-foreground">
                  {currentVersion}
                </span>
                {updateInfo?.mode ? <Badge variant="outline">{updateInfo.mode}</Badge> : null}
                {updateUnsupported ? (
                  <Badge variant="outline" className="text-muted-foreground">
                    {bi(locale, "不支持在线更新", "Unsupported")}
                  </Badge>
                ) : updateInfo?.updating ? (
                  <Badge variant="default">{bi(locale, "正在更新…", "Updating…")}</Badge>
                ) : updateInfo?.available && latestVersion ? (
                  <Badge variant="default">
                    {bi(locale, `发现新版本 ${latestVersion}`, `Release ${latestVersion}`)}
                  </Badge>
                ) : updateInfo?.latest_version ? (
                  <Badge variant="terminal">{bi(locale, "已是最新版本", "Up to date")}</Badge>
                ) : null}
              </div>
              {updateInfo?.message ? (
                <p className="text-[13px] leading-[1.5] text-muted-foreground">{updateInfo.message}</p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3.5 sm:px-6">
              <div>
                {updateInfo?.html_url && isValidHTTPURL(updateInfo.html_url) ? (
                  <Button variant="ghost" size="sm" asChild>
                    <a href={updateInfo.html_url} target="_blank" rel="noreferrer">
                      <span>{bi(locale, "发布说明", "Release Notes")}</span>
                      <ExternalLink className="size-3.5" />
                    </a>
                  </Button>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={refreshingSystemUpdate || updateBusy}
                  onClick={() => void handleCheckUpdate()}
                >
                  {refreshingSystemUpdate ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-3.5" />
                  )}
                  <span>{t("admin.settings.checkUpdate")}</span>
                </Button>
                {canStartUpdate ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={updateBusy || refreshingSystemUpdate}
                    onClick={() => setUpdateConfirmOpen(true)}
                  >
                    {updateBusy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    <span>
                      {updateBusy ? bi(locale, "更新中…", "Updating…") : t("admin.settings.startUpdate")}
                    </span>
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        </EditorialSectionGrid>

        <BackupRestoreCard
          busy={busy}
          importing={importing}
          importRecovery={importRecovery}
          onDismissRecovery={onDismissRecovery}
          onExport={onExport}
          onConfirmImport={onConfirmImport}
          onRequestSectionChange={onRequestSectionChange}
          onNavigate={onNavigate}
        />
      </EditorialBandStack>

      <AlertDialog open={updateConfirmOpen} onOpenChange={setUpdateConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {bi(locale, "确认升级主控服务？", "Start Controller Self-Update?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {bi(
                locale,
                `即将把主控从 ${currentVersion} 升级至 ${latestVersion || "最新版本"}。升级期间服务会短暂重启并自动恢复连接。`,
                `Upgrade controller from ${currentVersion} to ${latestVersion || "latest"}. The server will briefly restart during swap.`,
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmUpdate()}>
              {t("admin.settings.startUpdate")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
