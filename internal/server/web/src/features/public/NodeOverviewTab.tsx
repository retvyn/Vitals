import { RefreshCw } from "lucide-react";
import { BraunTickMeter } from "@/components/shared/metric-bar";
import {
  formatBinaryBytes,
  formatByteRate,
  formatLoad,
  formatNodeRenewal,
  formatTrafficModeLabel,
  formatTrafficQuota,
  formatUptime,
  formatVersionLabel,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  formatDiskMetricSummary,
  formatNodeExpiryBadge,
  formatNodeRegionText,
  formatOfflineDuration,
  formatShortDate,
  formatTimestamp,
  resolvePublicNodeStatus,
  resolveVirtualizationLabel,
} from "./public-helpers";

function SpecRow({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 py-2">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span
        className={cn("truncate text-[13px] text-foreground", mono && "font-mono tabular-nums")}
        title={value || undefined}
      >
        {value || "—"}
      </span>
    </div>
  );
}

export function NodeOverviewTab({ node, nowSec }: { node: NodeView; nowSec: number }) {
  const { locale, t } = useI18n();
  const isOnline = resolvePublicNodeStatus(node, nowSec) === "online";
  const disk = formatDiskMetricSummary(node);
  const visibleDiskCount = node.stats.disk_details?.length ?? 0;
  const diskCountLabel =
    visibleDiskCount > 0
      ? locale === "en-US"
        ? `${visibleDiskCount} ${visibleDiskCount === 1 ? "disk" : "disks"}`
        : `${visibleDiskCount} 块`
      : "";
  const diskDetail =
    diskCountLabel && disk.detail !== "—"
      ? `${disk.detail} · ${diskCountLabel}`
      : diskCountLabel || disk.detail;
  const quota = formatTrafficQuota(node);
  const expiry = formatNodeExpiryBadge(node, locale, nowSec);
  const virt = resolveVirtualizationLabel(node, locale);
  const linkMbps = node.net_speed_mbps || node.stats.net_speed_mbps;
  const regionText = formatNodeRegionText(node, locale);

  const specRows: Array<{ label: string; value: string; mono?: boolean }> = [
    {
      label: t("public.drawer.hostname"),
      value: node.stats.hostname || "—",
      mono: true,
    },
    {
      label: t("public.drawer.region"),
      value: regionText,
      mono: true,
    },
    {
      label: t("public.drawer.os"),
      value: node.stats.os || "—",
      mono: false,
    },
    {
      label: `${t("public.drawer.arch")} / ${t("public.drawer.virtualization")}`,
      value: `${node.stats.arch || "—"} · ${virt}`,
      mono: true,
    },
    {
      label: t("public.drawer.agentVersion"),
      value: [formatVersionLabel(node.stats.agent_version), node.stats.deploy_mode]
        .filter(Boolean)
        .join(" · "),
      mono: true,
    },
    {
      label: locale === "en-US" ? "Port Speed" : "端口速率",
      value: linkMbps ? `${linkMbps} Mbps` : "—",
      mono: true,
    },
    ...(node.stats.public_ipv4 || node.stats.public_ipv6
      ? [
          {
            label: t("public.drawer.ip"),
            value: [node.stats.public_ipv4, node.stats.public_ipv6].filter(Boolean).join(" · "),
            mono: true,
          },
        ]
      : []),
    {
      label: isOnline
        ? t("public.card.uptime")
        : locale === "en-US"
          ? "Offline Duration"
          : "离线时长",
      value: isOnline
        ? formatUptime(node.stats.uptime_sec, locale)
        : formatOfflineDuration(node, locale, nowSec),
      mono: true,
    },
    {
      label: locale === "en-US" ? "First Report" : "首次上报",
      value: formatTimestamp(node.first_seen, locale),
      mono: true,
    },
    {
      label: locale === "en-US" ? "Last Report" : "最近上报",
      value: formatTimestamp(node.last_seen, locale),
      mono: true,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Compute & Capacity */}
      <section className="geist-card p-4">
        <div className="mb-3 flex items-center justify-between border-b border-border/70 pb-2">
          <span className="text-[12px] font-medium text-foreground">
            {locale === "en-US" ? "Resources" : "资源占用"}
          </span>
          {node.stats.cpu?.cores ? (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {node.stats.cpu.cores} {locale === "en-US" ? "cores" : "核"}
            </span>
          ) : null}
        </div>

        <div className="space-y-3.5">
          <BraunTickMeter
            size="md"
            ticks={28}
            value={isOnline ? node.stats.cpu?.usage_percent : null}
            label={t("public.card.cpu")}
            detail={[
              node.stats.cpu?.model,
              `${t("public.card.load")} ${formatLoad(
                node.stats.cpu?.load1,
                node.stats.cpu?.load5,
                node.stats.cpu?.load15
              )}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          />

          <BraunTickMeter
            size="md"
            ticks={28}
            value={isOnline ? node.stats.memory?.used_percent : null}
            label={t("public.card.memory")}
            detail={`${formatBinaryBytes(node.stats.memory?.used)} / ${formatBinaryBytes(
              node.stats.memory?.total
            )} · ${locale === "en-US" ? "Free" : "可用"} ${formatBinaryBytes(
              node.stats.memory?.free
            )}`}
          />

          <BraunTickMeter
            size="md"
            ticks={28}
            value={isOnline ? disk.percent : null}
            label={t("public.card.disk")}
            detail={diskDetail}
          />
        </div>
      </section>

      {/* Network & Runtime Counters */}
      <section className="geist-card p-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="text-[11px] text-muted-foreground">
              {locale === "en-US" ? "Upload" : "上行速率"}
            </div>
            <div className="mt-1 font-mono text-[17px] leading-tight font-[450] tracking-[-0.025em] text-foreground tabular-nums">
              {isOnline ? formatByteRate(node.stats.network?.tx_bytes_per_sec) : "—"}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
              {locale === "en-US" ? "Total" : "累计"}{" "}
              {formatBinaryBytes(node.stats.network?.bytes_sent)}
            </div>
          </div>

          <div className="border-l border-border/70 pl-4">
            <div className="text-[11px] text-muted-foreground">
              {locale === "en-US" ? "Download" : "下行速率"}
            </div>
            <div className="mt-1 font-mono text-[17px] leading-tight font-[450] tracking-[-0.025em] text-foreground tabular-nums">
              {isOnline ? formatByteRate(node.stats.network?.rx_bytes_per_sec) : "—"}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
              {locale === "en-US" ? "Total" : "累计"}{" "}
              {formatBinaryBytes(node.stats.network?.bytes_recv)}
            </div>
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-3 gap-3 border-t border-border/70 pt-3">
          <div>
            <div className="text-[11px] text-muted-foreground">
              {locale === "en-US" ? "Processes" : "进程数"}
            </div>
            <div className="mt-0.5 font-mono text-[13px] text-foreground tabular-nums">
              {node.stats.process_count ?? "—"}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">TCP</div>
            <div className="mt-0.5 font-mono text-[13px] text-foreground tabular-nums">
              {node.stats.tcp_conns ?? "—"}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">UDP</div>
            <div className="mt-0.5 font-mono text-[13px] text-foreground tabular-nums">
              {node.stats.udp_conns ?? "—"}
            </div>
          </div>
        </div>
      </section>

      {/* System Specifications */}
      <section className="geist-card p-4">
        <div className="mb-2 border-b border-border/70 pb-2 text-[12px] font-medium text-foreground">
          {t("public.drawer.systemInfo")}
        </div>
        <div className="grid grid-cols-1 gap-x-6 divide-y divide-border/50 sm:grid-cols-2 sm:divide-y-0">
          {specRows.map((row) => (
            <SpecRow key={row.label} label={row.label} value={row.value} mono={row.mono} />
          ))}
        </div>
      </section>

      {/* Quota & Expiry */}
      {expiry.state !== "none" || quota.percent !== null ? (
        <section className="geist-card-inverted space-y-3.5 p-4">
          <div className="flex items-center justify-between border-b border-white/15 pb-2 dark:border-black/15">
            <span className="text-[12px] font-medium text-white/85 dark:text-black/80">
              {locale === "en-US" ? "Quota & Expiry" : "流量配额与到期"}
            </span>
            {expiry.shortLabel ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10px] dark:bg-black/15">
                {expiry.renewing ? <RefreshCw className="size-2.5" /> : null}
                <span>{expiry.shortLabel}</span>
              </span>
            ) : null}
          </div>

          {quota.percent !== null ? (
            <div className="space-y-2">
              <BraunTickMeter
                inverted
                size="md"
                ticks={28}
                warnAt={80}
                criticalAt={95}
                highLoadAt={92}
                value={Math.min(100, quota.percent)}
                label={t("public.card.quota")}
                valueText={`${quota.percent.toFixed(1)}%`}
                detail={quota.label}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-white/65 dark:text-black/60">
                <span>{formatTrafficModeLabel(node.traffic_limit_type, locale)}</span>
                <span className="tabular-nums">
                  {locale === "en-US"
                    ? `Resets day ${node.traffic_reset_day || 1}`
                    : `每月 ${node.traffic_reset_day || 1} 日重置`}
                  {node.traffic_cycle_start
                    ? ` · ${formatShortDate(node.traffic_cycle_start, locale)}`
                    : ""}
                </span>
              </div>
            </div>
          ) : null}

          {expiry.state !== "none" ? (
            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums",
                quota.percent !== null && "border-t border-white/15 pt-3 dark:border-black/15"
              )}
            >
              <span className="text-[11px] text-white/65 dark:text-black/60">
                {t("public.card.expiry")}
              </span>
              <div className="flex items-center gap-2">
                <span>{formatNodeRenewal(node, locale)}</span>
                <span className="text-[11px] text-white/65 dark:text-black/60">
                  ({expiry.label})
                </span>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
