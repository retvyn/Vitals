import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  formatBinaryBytes,
  isDiskHiddenByList,
  nodeDiskTotals,
  normalizeHiddenDisks,
  toggleHiddenDisk,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { SwitchFieldRow } from "./NodeIdentityTab";
import {
  RENEW_INTERVAL_OPTIONS,
  normalizeDiskCheckInterval,
  type NodeFormState,
} from "./node-form-utils";

export interface NodeHardwareTabProps {
  node: NodeView;
  form: NodeFormState;
  disabled: boolean;
  onPatch: <K extends keyof NodeFormState>(key: K, value: NodeFormState[K]) => void;
}

export function NodeHardwareTab({ node, form, disabled, onPatch }: NodeHardwareTabProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";
  const diskTotals = nodeDiskTotals(node.stats);
  const diskDetails = node.stats.disk_details || [];
  const allDiskNames = diskDetails.map((d) => String(d.name || "").trim()).filter(Boolean);
  const isHideAll = form.hiddenDisks.includes("*");
  const hiddenVisibleCount = diskDetails.filter((d) =>
    isDiskHiddenByList(d.name, form.hiddenDisks)
  ).length;
  const allVisibleHidden = diskDetails.length > 0 && hiddenVisibleCount === diskDetails.length;
  const orphanHiddenDisks = form.hiddenDisks.filter(
    (entry) => entry !== "*" && !allDiskNames.some((name) => isDiskHiddenByList(name, [entry]))
  );
  const hasExpireAt = Boolean(form.expireAt.trim());
  const isCustomRenew =
    Boolean(form.renewIntervalSec) &&
    !RENEW_INTERVAL_OPTIONS.some((opt) => opt.value === form.renewIntervalSec);

  return (
    <div className="space-y-5">
      <div className="geist-card grid grid-cols-2 gap-x-4 gap-y-3 p-4">
        <div className="min-w-0 space-y-0.5">
          <div className="geist-eyebrow text-muted-foreground">
            {isEn ? "OS / ARCH" : "系统 / 架构"}
          </div>
          <div className="truncate font-mono text-xs text-foreground">
            {[node.stats.os, node.stats.arch].filter(Boolean).join(" · ") || "--"}
          </div>
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="geist-eyebrow text-muted-foreground">CPU</div>
          <div className="truncate font-mono text-xs text-foreground tabular-nums">
            {node.stats.cpu?.cores ? `${node.stats.cpu.cores}C` : "--"}
            {node.stats.cpu?.model ? ` · ${node.stats.cpu.model}` : ""}
          </div>
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="geist-eyebrow text-muted-foreground">{isEn ? "MEMORY" : "内存"}</div>
          <div className="font-mono text-xs text-foreground tabular-nums">
            {node.stats.memory?.total
              ? `${formatBinaryBytes(node.stats.memory.used)} / ${formatBinaryBytes(node.stats.memory.total)}`
              : "--"}
          </div>
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="geist-eyebrow text-muted-foreground">{isEn ? "STORAGE" : "磁盘"}</div>
          <div className="font-mono text-xs text-foreground tabular-nums">
            {diskTotals.total > 0
              ? `${formatBinaryBytes(diskTotals.used)} / ${formatBinaryBytes(diskTotals.total)}`
              : "--"}
          </div>
          {diskDetails.length > 0 ? (
            <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
              {isEn
                ? `${diskDetails.length} ${diskDetails.length === 1 ? "disk" : "disks"}`
                : `${diskDetails.length} 块硬盘`}
              {hiddenVisibleCount > 0
                ? isEn
                  ? ` · ${hiddenVisibleCount} hidden`
                  : ` · 已隐藏 ${hiddenVisibleCount} 块`
                : ""}
            </div>
          ) : isHideAll ? (
            <div className="truncate font-mono text-[11px] text-muted-foreground">
              {isEn ? "Hidden on public page" : "前台已隐藏"}
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="node-edit-virt" className="geist-eyebrow text-muted-foreground">
            {isEn ? "VIRTUALIZATION OVERRIDE" : "虚拟化类型覆盖"}
          </Label>
          <Input
            id="node-edit-virt"
            maxLength={64}
            disabled={disabled}
            value={form.virtualization}
            onChange={(e) => onPatch("virtualization", e.target.value)}
            placeholder={
              node.stats.virtualization?.trim()
                ? `${isEn ? "Auto" : "自动"}: ${node.stats.virtualization.trim()}`
                : "KVM / LXC / Hyper-V / none"
            }
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="node-edit-disk-type" className="geist-eyebrow text-muted-foreground">
            {isEn ? "DISK TYPE OVERRIDE" : "磁盘类型覆盖"}
          </Label>
          <Input
            id="node-edit-disk-type"
            maxLength={32}
            disabled={disabled}
            value={form.diskType}
            onChange={(e) => onPatch("diskType", e.target.value)}
            placeholder={
              node.stats.disk_type?.trim()
                ? `${isEn ? "Auto" : "自动"}: ${node.stats.disk_type.trim()}`
                : "NVMe / SSD / HDD"
            }
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="node-edit-smart-interval" className="geist-eyebrow text-muted-foreground">
            {isEn ? "DISK SMART INTERVAL" : "硬盘 SMART 检测周期"}
          </Label>
          <Select
            disabled={disabled}
            value={form.diskCheckIntervalSec}
            onValueChange={(v) =>
              onPatch("diskCheckIntervalSec", normalizeDiskCheckInterval(Number(v)))
            }
          >
            <SelectTrigger id="node-edit-smart-interval" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="-1">{isEn ? "Off (Disabled)" : "关闭"}</SelectItem>
              <SelectItem value="86400">{isEn ? "Every 1 day" : "每 1 天"}</SelectItem>
              <SelectItem value="604800">{isEn ? "Every 1 week" : "每 1 周"}</SelectItem>
              <SelectItem value="2592000">{isEn ? "Every 30 days" : "每 1 个月"}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="node-edit-bandwidth" className="geist-eyebrow text-muted-foreground">
            {isEn ? "BANDWIDTH CAP" : "标称带宽"} <span className="normal-case">(Mbps)</span>
          </Label>
          <Input
            id="node-edit-bandwidth"
            type="number"
            min={0}
            disabled={disabled}
            value={form.netSpeedMbps}
            onChange={(e) => onPatch("netSpeedMbps", e.target.value)}
            placeholder="1000"
            className="font-mono tabular-nums"
          />
        </div>
      </div>

      <Separator />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="geist-eyebrow text-muted-foreground">
            {isEn ? "HIDE DISKS ON PUBLIC PAGE" : "前台隐藏硬盘"}
          </div>
          {diskDetails.length > 0 ? (
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {isEn
                  ? `${hiddenVisibleCount} / ${diskDetails.length} hidden`
                  : `已隐藏 ${hiddenVisibleCount} / ${diskDetails.length} 块`}
              </span>
              {diskDetails.length > 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={disabled}
                  onClick={() =>
                    onPatch(
                      "hiddenDisks",
                      allVisibleHidden
                        ? normalizeHiddenDisks(orphanHiddenDisks)
                        : normalizeHiddenDisks([...orphanHiddenDisks, ...allDiskNames])
                    )
                  }
                >
                  {allVisibleHidden
                    ? isEn
                      ? "Show all"
                      : "全部显示"
                    : isEn
                      ? "Hide all"
                      : "全部隐藏"}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {diskDetails.length > 0 ? (
          <div className="space-y-2">
            {diskDetails.map((disk, index) => {
              const diskName = String(disk.name || "").trim();
              const isHidden = isDiskHiddenByList(diskName, form.hiddenDisks);
              const switchId = `node-hide-disk-${index}`;
              const title =
                disk.model || diskName || (isEn ? `Disk ${index + 1}` : `硬盘 ${index + 1}`);
              const showDeviceName = Boolean(disk.model && diskName && diskName !== disk.model);
              const hasCap = Number(disk.total || 0) > 0;

              return (
                <div
                  key={`${diskName || index}-${disk.model || ""}-${index}`}
                  className="flex items-center justify-between gap-3 rounded-[6px] bg-card px-3.5 py-2.5 shadow-[var(--geist-shadow-subtle-2)]"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Label
                        htmlFor={switchId}
                        className="cursor-pointer truncate text-[13px] font-[450] text-foreground"
                      >
                        {title}
                      </Label>
                      {disk.type ? (
                        <span className="rounded-[2px] border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {disk.type}
                        </span>
                      ) : null}
                      {disk.system ? (
                        <span className="rounded-[2px] bg-primary px-1.5 py-0.5 font-mono text-[10px] text-primary-foreground">
                          {isEn ? "System" : "系统盘"}
                        </span>
                      ) : null}
                      {isHidden ? (
                        <span className="rounded-[2px] border border-foreground/30 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                          {isEn ? "Hidden" : "已隐藏"}
                        </span>
                      ) : null}
                    </div>
                    {showDeviceName || hasCap ? (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {showDeviceName ? <span className="truncate">{diskName}</span> : null}
                        {hasCap ? (
                          <span>
                            {formatBinaryBytes(disk.used)} / {formatBinaryBytes(disk.total)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <Switch
                    id={switchId}
                    checked={isHidden}
                    disabled={disabled || !diskName}
                    onCheckedChange={(val) =>
                      onPatch(
                        "hiddenDisks",
                        toggleHiddenDisk(form.hiddenDisks, diskName, Boolean(val), allDiskNames)
                      )
                    }
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <SwitchFieldRow
            id="node-hide-all-disks"
            label={isEn ? "Hide storage on public page" : "在前台隐藏硬盘信息"}
            description={
              isEn
                ? "Hide storage capacity, I/O, and disk count for this node on the public status page."
                : "在公开监控页隐藏该节点的硬盘容量、I/O 与总硬盘数。"
            }
            checked={isHideAll}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onPatch(
                "hiddenDisks",
                checked
                  ? normalizeHiddenDisks([...form.hiddenDisks, "*"])
                  : form.hiddenDisks.filter((item) => item !== "*")
              )
            }
          />
        )}

        {orphanHiddenDisks.length > 0 ? (
          <div className="space-y-1.5">
            <div className="text-[11px] text-muted-foreground">
              {isEn
                ? "Saved hidden rules for drives not currently reported:"
                : "已保存但当前未上报的隐藏硬盘规则："}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {orphanHiddenDisks.map((entry) => (
                <span
                  key={entry}
                  className="inline-flex items-center gap-1 rounded-[4px] border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                >
                  <span className="max-w-[200px] truncate">{entry}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={isEn ? `Unhide ${entry}` : `取消隐藏 ${entry}`}
                    onClick={() =>
                      onPatch(
                        "hiddenDisks",
                        form.hiddenDisks.filter((item) => item !== entry)
                      )
                    }
                    className="inline-flex size-3.5 items-center justify-center rounded-[2px] text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none disabled:opacity-50"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <Separator />

      <div className="space-y-3">
        <div className="geist-eyebrow text-muted-foreground">{t("admin.servers.expiry")}</div>
        <div className="space-y-1.5">
          <Label htmlFor="node-edit-expire" className="geist-eyebrow text-muted-foreground">
            {isEn ? "EXPIRATION DATE & TIME" : "到期时间"}
          </Label>
          <div className="flex items-center gap-2">
            <Input
              id="node-edit-expire"
              type="datetime-local"
              disabled={disabled}
              value={form.expireAt}
              onChange={(e) => onPatch("expireAt", e.target.value)}
              className="flex-1 font-mono tabular-nums"
            />
            {form.expireAt ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  onPatch("expireAt", "");
                  onPatch("autoRenew", false);
                }}
              >
                {isEn ? "Clear" : "清除"}
              </Button>
            ) : null}
          </div>
        </div>

        <SwitchFieldRow
          id="node-auto-renew"
          label={t("admin.servers.autoRenew")}
          description={
            isEn
              ? "Automatically roll the expiry date forward when the billing term ends."
              : "到期后按下方周期自动顺延到期时间。"
          }
          checked={form.autoRenew}
          disabled={disabled || !hasExpireAt}
          onCheckedChange={(checked) => onPatch("autoRenew", checked)}
        />

        {form.autoRenew && hasExpireAt ? (
          <div className="space-y-1.5">
            <Label htmlFor="node-renew-interval" className="geist-eyebrow text-muted-foreground">
              {isEn ? "RENEWAL CYCLE" : "续费周期"}
            </Label>
            <Select
              disabled={disabled}
              value={form.renewIntervalSec}
              onValueChange={(v) => onPatch("renewIntervalSec", v)}
            >
              <SelectTrigger id="node-renew-interval" className="w-full tabular-nums">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RENEW_INTERVAL_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {isEn ? opt.en : opt.zh}
                  </SelectItem>
                ))}
                {isCustomRenew ? (
                  <SelectItem value={form.renewIntervalSec}>
                    {isEn
                      ? `Custom (${Math.round(Number(form.renewIntervalSec) / 86400)}d)`
                      : `自定义 (${Math.round(Number(form.renewIntervalSec) / 86400)} 天)`}
                  </SelectItem>
                ) : null}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
    </div>
  );
}
