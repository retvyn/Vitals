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
import { formatBinaryBytes, nodeDiskTotals } from "@/lib/format";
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
          <div className="truncate font-mono text-xs tabular-nums text-foreground">
            {node.stats.cpu?.cores ? `${node.stats.cpu.cores}C` : "--"}
            {node.stats.cpu?.model ? ` · ${node.stats.cpu.model}` : ""}
          </div>
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="geist-eyebrow text-muted-foreground">{isEn ? "MEMORY" : "内存"}</div>
          <div className="font-mono text-xs tabular-nums text-foreground">
            {node.stats.memory?.total
              ? `${formatBinaryBytes(node.stats.memory.used)} / ${formatBinaryBytes(node.stats.memory.total)}`
              : "--"}
          </div>
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="geist-eyebrow text-muted-foreground">{isEn ? "STORAGE" : "磁盘"}</div>
          <div className="font-mono text-xs tabular-nums text-foreground">
            {diskTotals.total > 0
              ? `${formatBinaryBytes(diskTotals.used)} / ${formatBinaryBytes(diskTotals.total)}`
              : "--"}
          </div>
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
