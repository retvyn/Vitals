import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/shared";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { DashboardPageProps } from "@/features/admin/page-contracts";
import { fetchSystemStatus } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { SystemStatusView } from "@/lib/types";
import { isLoopbackAgentHost } from "@/lib/validation";
import { AttentionNodesCard } from "./AttentionNodesCard";
import { DashboardKpiRow, DashboardOnboardingCard } from "./DashboardKpiRow";
import { MasterStatusCard } from "./MasterStatusCard";
import { deriveFleetKpis, deriveTrafficKpis } from "./dashboard-utils";

const SYSTEM_STATUS_POLL_MS = 10_000;
const THROUGHPUT_SAMPLE_MS = 2_000;
const THROUGHPUT_HISTORY_CAP = 24;

export default function DashboardPage({
  settings,
  nodes,
  nodesLoaded,
  onNavigate,
}: DashboardPageProps) {
  const { t } = useI18n();

  const [systemStatus, setSystemStatus] = useState<SystemStatusView | null>(null);
  const [systemLoading, setSystemLoading] = useState(true);
  const [systemStale, setSystemStale] = useState(false);
  const [throughputSamples, setThroughputSamples] = useState<number[]>([]);

  const statusReqIdRef = useRef(0);

  const fleetKpis = useMemo(() => deriveFleetKpis(nodes), [nodes]);
  const trafficKpis = useMemo(() => deriveTrafficKpis(nodes), [nodes]);
  const latestRateRef = useRef(trafficKpis.totalBytesPerSec);

  useEffect(() => {
    latestRateRef.current = trafficKpis.totalBytesPerSec;
  }, [trafficKpis.totalBytesPerSec]);

  useEffect(() => {
    if (!nodesLoaded) return;
    const sample = (force = false) => {
      if (!force && document.hidden) return;
      const current = latestRateRef.current;
      setThroughputSamples((prev) => {
        const next = [...prev, current];
        return next.length > THROUGHPUT_HISTORY_CAP
          ? next.slice(next.length - THROUGHPUT_HISTORY_CAP)
          : next;
      });
    };
    const initTimer = window.setTimeout(() => sample(true), 0);
    const interval = window.setInterval(() => sample(false), THROUGHPUT_SAMPLE_MS);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, [nodesLoaded]);

  const loadSystemStatus = useCallback((force = false) => {
    if (!force && document.hidden) return;
    const reqId = ++statusReqIdRef.current;
    fetchSystemStatus()
      .then((data) => {
        if (reqId !== statusReqIdRef.current) return;
        setSystemStatus(data);
        setSystemStale(false);
        setSystemLoading(false);
      })
      .catch(() => {
        if (reqId !== statusReqIdRef.current) return;
        setSystemStale(true);
        setSystemLoading(false);
      });
  }, []);

  useEffect(() => {
    loadSystemStatus(true);
    const timer = window.setInterval(() => loadSystemStatus(false), SYSTEM_STATUS_POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) loadSystemStatus(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      statusReqIdRef.current += 1;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadSystemStatus]);

  const showOnboarding = nodesLoaded && fleetKpis.total === 0;
  const configuredEndpoint = settings?.agent_endpoint?.trim() || "";
  const suggestedEndpoint = settings?.agent_endpoint_suggestion?.trim() || "";
  const effectiveEndpoint = configuredEndpoint || suggestedEndpoint;
  const hasLoopbackWarning = Boolean(effectiveEndpoint && isLoopbackAgentHost(effectiveEndpoint));
  const endpointReady = Boolean(
    configuredEndpoint
      ? !isLoopbackAgentHost(configuredEndpoint)
      : suggestedEndpoint && !isLoopbackAgentHost(suggestedEndpoint),
  );

  const throughputSeries = useMemo(() => {
    if (throughputSamples.length >= 2) return throughputSamples;
    const perNode = nodes
      .filter((n) => n.status === "online")
      .map(
        (n) =>
          Math.max(0, Number(n.stats?.network?.tx_bytes_per_sec) || 0) +
          Math.max(0, Number(n.stats?.network?.rx_bytes_per_sec) || 0),
      );
    if (perNode.length >= 2) return perNode;
    return [trafficKpis.totalBytesPerSec, trafficKpis.totalBytesPerSec];
  }, [nodes, throughputSamples, trafficKpis.totalBytesPerSec]);

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-6">
      <PageHeader
        title={t("admin.dashboard.title")}
        description={t("admin.dashboard.subtitle")}
        actions={
          <Button type="button" size="sm" onClick={() => onNavigate("servers", null)}>
            {t("admin.servers.installAgent")}
          </Button>
        }
      />

      {hasLoopbackWarning ? (
        <Alert className="geist-card bg-card">
          <AlertTriangle aria-hidden="true" className="size-4 text-foreground" />
          <AlertTitle>{t("admin.servers.loopbackWarn")}</AlertTitle>
          <AlertDescription className="font-mono text-xs">{effectiveEndpoint}</AlertDescription>
          <AlertAction>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onNavigate("settings", "agent")}
            >
              {t("admin.settings.section.agent")}
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          {showOnboarding ? (
            <DashboardOnboardingCard
              endpointReady={endpointReady}
              effectiveEndpoint={effectiveEndpoint}
              onNavigate={onNavigate}
            />
          ) : (
            <DashboardKpiRow
              fleetKpis={fleetKpis}
              trafficKpis={trafficKpis}
              throughputSeries={throughputSeries}
              nodesLoaded={nodesLoaded}
              systemStatus={systemStatus}
              onNavigate={onNavigate}
            />
          )}
        </div>

        <div className="min-w-0 lg:col-span-4">
          <MasterStatusCard
            status={systemStatus}
            loading={systemLoading}
            stale={systemStale}
            onRefresh={() => loadSystemStatus(true)}
          />
        </div>
      </div>

      {!showOnboarding ? (
        <AttentionNodesCard nodes={nodes} loading={!nodesLoaded} onNavigate={onNavigate} />
      ) : null}
    </div>
  );
}
