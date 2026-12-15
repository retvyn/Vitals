import { Cpu, HardDrive } from "lucide-react";
import siliconDieSrc from "@/assets/art/silicon-die.svg";
import { BraunTickMeter } from "@/components/shared";
import { formatBinaryBytes, formatByteRate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { DiskDeviceView, GPUInfo, Locale, NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";

function formatPowerOnHours(hours: number | undefined, locale: Locale): string {
  if (!hours || !Number.isFinite(hours) || hours <= 0) return "—";
  const roundedHours = Math.round(hours);
  const days = Math.floor(roundedHours / 24);
  if (locale === "en-US") {
    return `${roundedHours.toLocaleString("en-US")}h · ${days.toLocaleString("en-US")}d`;
  }
  return `${roundedHours.toLocaleString("zh-CN")} 小时 · ${days.toLocaleString("zh-CN")} 天`;
}

function DiskDeviceCard({
  disk,
  locale,
}: {
  disk: DiskDeviceView;
  locale: Locale;
}) {
  const { t } = useI18n();
  const hasCapacity = Number(disk.total || 0) > 0;
  const usedPct =
    disk.used_percent !== undefined && Number.isFinite(disk.used_percent)
      ? disk.used_percent
      : hasCapacity && disk.used !== undefined
        ? (disk.used / Number(disk.total)) * 100
        : null;

  return (
    <div className="geist-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3">
        <div className="min-w-0">
          <h4 className="truncate text-[13px] font-medium text-foreground">
            {disk.model || disk.name}
          </h4>
          {disk.model ? (
            <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
              {disk.name}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
          {disk.type ? (
            <span className="rounded-[2px] border border-border px-1.5 py-0.5 text-muted-foreground">
              {disk.type}
            </span>
          ) : null}
          {disk.system ? (
            <span className="rounded-[2px] bg-foreground px-1.5 py-0.5 text-background">
              {locale === "en-US" ? "System" : "系统盘"}
            </span>
          ) : null}
        </div>
      </div>

      <div className="space-y-3">
        {hasCapacity ? (
          <BraunTickMeter
            size="md"
            ticks={28}
            warnAt={80}
            criticalAt={92}
            value={usedPct}
            label={locale === "en-US" ? "Capacity" : "容量"}
            detail={`${formatBinaryBytes(disk.used)} / ${formatBinaryBytes(disk.total)}`}
          />
        ) : null}

        <div className="grid grid-cols-1 gap-3 border-t border-border/70 pt-3 sm:grid-cols-3">
          <div>
            <div className="text-[11px] text-muted-foreground">
              {t("public.drawer.powerOnHours")}
            </div>
            <div className="mt-0.5 font-mono text-xs text-foreground tabular-nums">
              {formatPowerOnHours(disk.power_on_hours, locale)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">
              {locale === "en-US" ? "Live R / W" : "实时读 / 写"}
            </div>
            <div className="mt-0.5 font-mono text-xs text-foreground tabular-nums">
              {formatByteRate(disk.read_bytes_per_sec)} / {formatByteRate(disk.write_bytes_per_sec)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">
              {locale === "en-US" ? "Total R / W" : "累计读 / 写"}
            </div>
            <div className="mt-0.5 font-mono text-xs text-foreground tabular-nums">
              {formatBinaryBytes(disk.read_bytes)} / {formatBinaryBytes(disk.write_bytes)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function NodeStorageTab({ node }: { node: NodeView }) {
  const { locale, t } = useI18n();
  const details = node.stats.disk_details || [];
  const partitions = node.stats.disk || [];
  const io = node.stats.disk_io;

  return (
    <div className="space-y-5">
      {/* Aggregate Disk I/O */}
      <div className="geist-card grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
        <div>
          <div className="text-[11px] text-muted-foreground">
            {locale === "en-US" ? "Read" : "实时读取"}
          </div>
          <div className="mt-1 font-mono text-sm text-foreground tabular-nums">
            {formatByteRate(io?.read_bytes_per_sec)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">
            {locale === "en-US" ? "Write" : "实时写入"}
          </div>
          <div className="mt-1 font-mono text-sm text-foreground tabular-nums">
            {formatByteRate(io?.write_bytes_per_sec)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">
            {locale === "en-US" ? "Total Read" : "累计读取"}
          </div>
          <div className="mt-1 font-mono text-sm text-foreground tabular-nums">
            {formatBinaryBytes(io?.read_bytes)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">
            {locale === "en-US" ? "Total Write" : "累计写入"}
          </div>
          <div className="mt-1 font-mono text-sm text-foreground tabular-nums">
            {formatBinaryBytes(io?.write_bytes)}
          </div>
        </div>
      </div>

      {details.length > 0 ? (
        <div className="space-y-2.5">
          <div className="text-[12px] font-medium text-muted-foreground">
            {t("public.drawer.diskSmart")}
          </div>
          <div className="space-y-3">
            {details.map((disk) => (
              <DiskDeviceCard
                key={`${disk.name}-${disk.model || ""}`}
                disk={disk}
                locale={locale}
              />
            ))}
          </div>
        </div>
      ) : null}

      {partitions.length > 0 ? (
        <div className="space-y-2.5">
          <div className="text-[12px] font-medium text-muted-foreground">
            {t("public.drawer.partitions")}
          </div>
          <div className="geist-card divide-y divide-border/70">
            {partitions.map((part) => (
              <div
                key={`${part.device}-${part.mountpoint}`}
                className="space-y-2 px-4 py-3"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 font-mono">
                    <span className="text-foreground">{part.mountpoint || part.device}</span>
                    <span className="ml-2 text-[11px] text-muted-foreground">{part.device}</span>
                  </div>
                  <span className="font-mono text-[10px] uppercase text-muted-foreground">
                    {part.fstype || "—"}
                  </span>
                </div>
                <BraunTickMeter
                  ticks={28}
                  warnAt={80}
                  criticalAt={92}
                  value={part.used_percent}
                  detail={`${formatBinaryBytes(part.used)} / ${formatBinaryBytes(part.total)}`}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {details.length === 0 && partitions.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-[6px] border border-dashed border-border bg-card py-12 text-center">
          <HardDrive className="size-4 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">{t("common.empty")}</p>
        </div>
      ) : null}
    </div>
  );
}

function GpuDeviceCard({ gpu, locale }: { gpu: GPUInfo; locale: Locale }) {
  const { t } = useI18n();
  const hasShared = Number(gpu.shared_memory_total || 0) > 0;
  const sharedPct = hasShared
    ? Math.min(
        100,
        (Math.max(0, Number(gpu.shared_memory_used || 0)) / Number(gpu.shared_memory_total)) * 100,
      )
    : 0;
  const temp = gpu.temperature_c;
  const isHot = temp !== undefined && Number.isFinite(temp) && temp >= 85;

  const engines = [
    { key: "3D", value: gpu.engine_3d_percent },
    { key: "Copy", value: gpu.engine_copy_percent },
    { key: locale === "en-US" ? "Encode" : "编码", value: gpu.engine_video_encode_percent },
    { key: locale === "en-US" ? "Decode" : "解码", value: gpu.engine_video_decode_percent },
  ].filter((item) => item.value !== undefined && Number.isFinite(item.value));

  return (
    <div className="geist-card overflow-hidden">
      <div className="relative overflow-hidden border-b border-border/70 px-4 py-3.5">
        <img
          src={siliconDieSrc}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 h-full w-1/2 object-cover object-right opacity-[0.06] select-none [mask-image:linear-gradient(to_left,black_15%,transparent_85%)] dark:opacity-[0.09] dark:invert"
        />
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h4 className="truncate text-[15px] font-medium tracking-[-0.02em] text-foreground">
              {gpu.name || `GPU ${gpu.index}`}
            </h4>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
              {gpu.vendor ? <span>{gpu.vendor}</span> : null}
              {gpu.driver_version ? (
                <span>
                  {t("public.drawer.gpuDriver")} {gpu.driver_version}
                </span>
              ) : null}
              {gpu.directx_version ? <span>DX {gpu.directx_version}</span> : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
            {temp !== undefined && Number.isFinite(temp) ? (
              <span
                className={cn(
                  "rounded-[4px] px-2 py-0.5",
                  isHot
                    ? "bg-[#ff1744] text-white"
                    : "border border-border bg-background/80 text-foreground",
                )}
              >
                {Math.round(temp)}°C
              </span>
            ) : null}
            {gpu.power_w !== undefined && Number.isFinite(gpu.power_w) ? (
              <span className="rounded-[4px] border border-border bg-background/80 px-2 py-0.5 text-foreground">
                {Math.round(gpu.power_w)}W
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="space-y-3.5 p-4">
        <BraunTickMeter
          size="md"
          ticks={28}
          value={gpu.utilization_percent}
          label={t("public.drawer.gpuUtil")}
        />

        <BraunTickMeter
          size="md"
          ticks={28}
          warnAt={80}
          criticalAt={92}
          value={gpu.memory_used_percent}
          label={t("public.drawer.gpuVram")}
          detail={`${formatBinaryBytes(gpu.memory_used)} / ${formatBinaryBytes(gpu.memory_total)}`}
        />

        {hasShared ? (
          <BraunTickMeter
            size="sm"
            ticks={28}
            warnAt={80}
            criticalAt={92}
            value={sharedPct}
            label={locale === "en-US" ? "Shared VRAM" : "共享显存"}
            detail={`${formatBinaryBytes(gpu.shared_memory_used)} / ${formatBinaryBytes(
              gpu.shared_memory_total,
            )}`}
          />
        ) : null}

        {engines.length > 0 ? (
          <div className="space-y-3.5 border-t border-border/70 pt-3.5">
            {engines.map((engine) => (
              <BraunTickMeter
                key={engine.key}
                size="md"
                ticks={28}
                value={engine.value}
                label={engine.key}
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function NodeGpuTab({ node }: { node: NodeView }) {
  const { locale } = useI18n();
  const gpus = node.stats.gpu || [];

  if (gpus.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-[6px] border border-dashed border-border bg-card py-12 text-center">
        <Cpu className="size-4 text-muted-foreground" />
        <p className="text-xs text-muted-foreground">
          {locale === "en-US" ? "No GPU accelerators detected" : "该节点未检测到 GPU 设备"}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {gpus.map((gpu) => (
        <GpuDeviceCard key={`${gpu.index}-${gpu.id || gpu.name || ""}`} gpu={gpu} locale={locale} />
      ))}
    </div>
  );
}
