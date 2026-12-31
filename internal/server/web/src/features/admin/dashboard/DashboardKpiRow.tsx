import { ArrowUpRight } from "lucide-react";
import { CliOutputPanel, MicroSparkline } from "@/components/canvas";
import { BraunTickMeter } from "@/components/shared";
import { Button } from "@/components/ui/button";
import type { AdminNavigateFn } from "@/features/admin/page-contracts";
import { formatByteRate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { SystemStatusView } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { FleetKpis, TrafficKpis } from "./dashboard-utils";

export function DashboardOnboardingCard({
  endpointReady,
  effectiveEndpoint,
  onNavigate,
}: {
  endpointReady: boolean;
  effectiveEndpoint: string;
  onNavigate: AdminNavigateFn;
}) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";
  const endpointDisplay = effectiveEndpoint || "https://monitor.example.com:25012";

  return (
    <div className="geist-card flex h-full flex-col justify-start gap-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="font-heading text-[20px] leading-[1.2] font-[450] tracking-[-0.03em] text-foreground">
            {isEn ? "Connect your first node" : "接入第一台节点"}
          </h2>
          <p className="max-w-xl text-[13px] leading-[1.55] text-muted-foreground">
            {endpointReady
              ? isEn
                ? "Copy an install command from Nodes to deploy on Linux, macOS, Windows, or Docker."
                : "前往「节点管理」复制一键安装命令，支持 Linux、macOS、Windows 与 Docker。"
              : isEn
                ? "Configure a reachable Agent Endpoint URL in Settings before deploying remote agents."
                : "请先在「设置 → 接入配置」填写远端可达的 Agent 对接地址，再生成部署命令。"}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() =>
            onNavigate(endpointReady ? "servers" : "settings", endpointReady ? null : "agent")
          }
        >
          {endpointReady ? t("admin.servers.installAgent") : t("admin.settings.section.agent")}
        </Button>
      </div>

      <CliOutputPanel
        lines={[
          {
            kind: "cmd",
            text: `curl -fsSL https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.sh | bash -s -- install-agent --server-url ${endpointDisplay} --agent-token <TOKEN>`,
          },
          {
            kind: endpointReady ? "ok" : "meta",
            text: endpointReady
              ? isEn
                ? "Endpoint ready for remote agents"
                : "对接地址已就绪，可用于远端节点接入"
              : isEn
                ? "Configure a reachable Agent endpoint before remote deployment"
                : "请先配置远端可达的 Agent 对接地址",
          },
        ]}
      />
    </div>
  );
}

export interface DashboardKpiRowProps {
  fleetKpis: FleetKpis;
  trafficKpis: TrafficKpis;
  throughputSeries: readonly number[];
  nodesLoaded: boolean;
  systemStatus: SystemStatusView | null;
  onNavigate: AdminNavigateFn;
}

export function DashboardKpiRow({
  fleetKpis,
  trafficKpis,
  throughputSeries,
  nodesLoaded,
  systemStatus,
  onNavigate,
}: DashboardKpiRowProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";
  const firingAlerts = systemStatus?.alerts?.firing ?? 0;
  const alertNodes = systemStatus?.alerts?.nodes ?? 0;
  const availabilityPct = fleetKpis.onlineRatePct;

  const availabilityTone =
    fleetKpis.offline > 0 ? (fleetKpis.online === 0 ? "critical" : "warning") : "online";

  return (
    <section
      aria-label={t("admin.dashboard.title")}
      className="geist-card grid h-full grid-cols-1 divide-y divide-border overflow-hidden sm:grid-cols-3 sm:divide-x sm:divide-y-0"
    >
      <button
        type="button"
        onClick={() => onNavigate("servers", null)}
        className="flex cursor-pointer flex-col justify-between gap-4 p-5 text-left transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none focus-visible:ring-inset"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-muted-foreground">
            {isEn ? "Online Nodes" : "在线节点"}
          </span>
          <ArrowUpRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
        </div>

        <div className="space-y-3">
          <div className="flex items-baseline gap-1.5">
            <span className="font-heading text-[32px] leading-none font-[450] tracking-[-0.04em] text-foreground tabular-nums">
              {nodesLoaded ? Math.round(fleetKpis.online) : "--"}
            </span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              / {nodesLoaded ? fleetKpis.total : "--"}
            </span>
          </div>

          <BraunTickMeter
            compact
            value={availabilityPct}
            ticks={25}
            tone={availabilityTone}
            highLoadAt={101}
            label={isEn ? "Online availability" : "节点在线率"}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                fleetKpis.offline > 0 ? "bg-destructive" : "bg-[var(--ink-terminal)]"
              )}
            />
            {availabilityPct === null ? "--" : `${availabilityPct.toFixed(1)}%`}
          </span>
          {fleetKpis.offline > 0 ? (
            <span className="text-destructive">
              {fleetKpis.offline} {t("common.offline")}
            </span>
          ) : null}
          {fleetKpis.waiting > 0 ? (
            <span>
              {fleetKpis.waiting} {t("common.waiting")}
            </span>
          ) : null}
        </div>
      </button>

      <div className="flex flex-col justify-between gap-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-muted-foreground">
            {isEn ? "Live Throughput" : "实时吞吐"}
          </span>
        </div>

        <div className="space-y-3">
          <div className="truncate font-heading text-[32px] leading-none font-[450] tracking-[-0.04em] text-foreground tabular-nums">
            {nodesLoaded ? formatByteRate(trafficKpis.totalBytesPerSec) : "--"}
          </div>

          {throughputSeries.length >= 3 ? (
            <MicroSparkline
              data={throughputSeries}
              width={180}
              height={26}
              variant="light"
              className="w-full"
              ariaLabel={t("admin.dashboard.kpi.throughput")}
            />
          ) : (
            <div className="flex h-[26px] flex-col justify-end gap-1.5">
              <div className="flex h-1.5 w-full overflow-hidden rounded-[2px] bg-secondary">
                {trafficKpis.totalBytesPerSec > 0 ? (
                  <>
                    <span
                      style={{
                        width: `${Math.round((trafficKpis.txBytesPerSec / trafficKpis.totalBytesPerSec) * 100)}%`,
                      }}
                      className="h-full bg-foreground transition-[width] duration-200"
                    />
                    <span
                      style={{
                        width: `${Math.round((trafficKpis.rxBytesPerSec / trafficKpis.totalBytesPerSec) * 100)}%`,
                      }}
                      className="h-full bg-foreground/35 transition-[width] duration-200"
                    />
                  </>
                ) : null}
              </div>
              <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
                <span>
                  {trafficKpis.totalBytesPerSec > 0
                    ? `TX ${Math.round((trafficKpis.txBytesPerSec / trafficKpis.totalBytesPerSec) * 100)}%`
                    : "TX 0%"}
                </span>
                <span>
                  {trafficKpis.totalBytesPerSec > 0
                    ? `RX ${Math.round((trafficKpis.rxBytesPerSec / trafficKpis.totalBytesPerSec) * 100)}%`
                    : "RX 0%"}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 truncate font-mono text-[11px] text-muted-foreground tabular-nums">
          <span>↑ {formatByteRate(trafficKpis.txBytesPerSec)}</span>
          <span>↓ {formatByteRate(trafficKpis.rxBytesPerSec)}</span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onNavigate("alerts", "policy")}
        className="flex cursor-pointer flex-col justify-between gap-4 p-5 text-left transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none focus-visible:ring-inset"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-muted-foreground">
            {isEn ? "Active Alerts" : t("admin.dashboard.kpi.alerts")}
          </span>
          <ArrowUpRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
        </div>

        <div className="space-y-3">
          <div
            className={cn(
              "font-heading text-[32px] leading-none font-[450] tracking-[-0.04em] tabular-nums",
              firingAlerts > 0 ? "text-destructive" : "text-foreground"
            )}
          >
            {systemStatus ? Math.round(firingAlerts) : "--"}
          </div>

          <div className="inline-flex items-center gap-1.5 text-xs">
            {!systemStatus ? (
              <span className="text-muted-foreground">{t("common.loading")}</span>
            ) : firingAlerts > 0 ? (
              <>
                <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
                <span className="text-destructive">{isEn ? "Firing" : "告警触发"}</span>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-[#297a3a] dark:bg-[#3dd68c]"
                />
                <span className="text-[var(--ink-terminal)]">
                  {isEn ? "No active alerts" : "暂无活跃告警"}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="truncate text-xs text-muted-foreground tabular-nums">
          {!systemStatus
            ? ""
            : firingAlerts > 0
              ? isEn && alertNodes === 1
                ? `${firingAlerts} firing on 1 node`
                : t("admin.dashboard.alertsFiring", {
                    firing: firingAlerts,
                    nodes: alertNodes,
                  })
              : isEn
                ? "View alert rules"
                : "查看告警规则"}
        </div>
      </button>
    </section>
  );
}
