import { ArrowUpRight } from "lucide-react";
import { AnimatedNumber, CliOutputPanel, MicroSparkline } from "@/components/canvas";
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
    <div className="geist-card flex h-full flex-col justify-between gap-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="font-heading text-[20px] leading-[1.2] font-[450] tracking-[-0.03em] text-foreground">
            {isEn ? "Connect your first node" : "接入第一台监控主机"}
          </h2>
          <p className="max-w-xl text-[13px] leading-[1.55] text-muted-foreground">
            {endpointReady
              ? isEn
                ? "Copy a zero-state one-click command from Nodes to deploy on Linux, macOS, Windows, or Docker."
                : "前往「节点管理」复制零落地文件的一键命令，支持 Linux、macOS、Windows 与 Docker。"
              : isEn
                ? "Configure a reachable Agent Endpoint URL in Settings before deploying remote agents."
                : "请先在「设置 → 接入配置」填写远端可达的 Agent 对接地址，再生成部署命令。"}
          </p>
        </div>

        <Button
          type="button"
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
                ? "Endpoint ready · h2c gRPC with automatic HTTP fallback"
                : "对接地址已就绪 · 支持 h2c gRPC 与自动 HTTP 回退"
              : isEn
                ? "Configure a non-loopback Agent endpoint before remote deployment"
                : "请先配置非回环的公网或内网 Agent 对接地址",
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
      <div
        role="button"
        tabIndex={0}
        onClick={() => onNavigate("servers", null)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onNavigate("servers", null);
          }
        }}
        className="flex cursor-pointer flex-col justify-between gap-4 p-5 transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30"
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
              {nodesLoaded ? (
                <AnimatedNumber value={fleetKpis.online} format={(v) => String(Math.round(v))} />
              ) : (
                "--"
              )}
            </span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              / {nodesLoaded ? fleetKpis.total : "--"}
            </span>
          </div>

          <BraunTickMeter
            compact
            value={availabilityPct}
            ticks={24}
            tone={availabilityTone}
            highLoadAt={101}
            label={isEn ? "Online availability" : "节点在线率"}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                fleetKpis.offline > 0 ? "bg-[#ff1744]" : "bg-[var(--ink-terminal)]",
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
      </div>

      <div className="flex flex-col justify-between gap-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-muted-foreground">
            {isEn ? "Live Throughput" : "实时吞吐"}
          </span>
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-[#297a3a] dark:bg-[#3dd68c]"
          />
        </div>

        <div className="space-y-2.5">
          <div className="truncate font-heading text-[28px] leading-none font-[450] tracking-[-0.04em] text-foreground tabular-nums">
            {nodesLoaded ? (
              <AnimatedNumber
                value={trafficKpis.totalBytesPerSec}
                format={(v) => formatByteRate(v)}
              />
            ) : (
              "--"
            )}
          </div>

          <MicroSparkline
            data={throughputSeries}
            width={180}
            height={24}
            variant="light"
            className="w-full"
            ariaLabel={t("admin.dashboard.kpi.throughput")}
          />
        </div>

        <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
          ↑ {formatByteRate(trafficKpis.txBytesPerSec)} · ↓{" "}
          {formatByteRate(trafficKpis.rxBytesPerSec)}
        </div>
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={() => onNavigate("alerts", "policy")}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onNavigate("alerts", "policy");
          }
        }}
        className="flex cursor-pointer flex-col justify-between gap-4 p-5 transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30"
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
              firingAlerts > 0 ? "text-destructive" : "text-foreground",
            )}
          >
            {systemStatus ? (
              <AnimatedNumber value={firingAlerts} format={(v) => String(Math.round(v))} />
            ) : (
              "--"
            )}
          </div>

          <div className="inline-flex items-center gap-1.5 font-mono text-[11px]">
            {!systemStatus ? (
              <span className="text-muted-foreground">{t("common.loading")}</span>
            ) : firingAlerts > 0 ? (
              <>
                <span aria-hidden="true" className="size-1.5 rounded-full bg-[#ff1744]" />
                <span className="text-destructive">{isEn ? "Firing" : "告警触发"}</span>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-[#297a3a] dark:bg-[#3dd68c]"
                />
                <span className="text-[var(--ink-terminal)]">
                  {isEn ? "All nominal" : "全部正常"}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
          {!systemStatus
            ? t("common.loading")
            : firingAlerts > 0
              ? t("admin.dashboard.alertsFiring", {
                  firing: firingAlerts,
                  nodes: alertNodes,
                })
              : isEn
                ? "All rules nominal"
                : "全部规则评估正常"}
        </div>
      </div>
    </section>
  );
}
