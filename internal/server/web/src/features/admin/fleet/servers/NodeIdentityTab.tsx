import { useMemo, useState } from "react";
import { Check, ChevronsUpDown, Copy, FolderTree, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  copyTextToClipboard,
  formatRegionName,
  normalizeSelectionValues,
  parseSelectionValue,
  resolveNodeId,
  upsertSelectionValue,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  formatRegionStamp,
  normalizeRegionInput,
  type GroupCatalogEntry,
  type NodeFormState,
} from "./node-form-utils";

export function SwitchFieldRow({
  id,
  label,
  description,
  checked,
  disabled,
  grouped = false,
  onCheckedChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  grouped?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 px-3.5 py-2.5",
        !grouped && "rounded-[6px] bg-card shadow-[var(--geist-shadow-subtle-2)]"
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id} className="cursor-pointer text-[13px] font-[450] text-foreground">
          {label}
        </Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(val) => onCheckedChange(Boolean(val))}
      />
    </div>
  );
}

export interface NodeIdentityTabProps {
  node: NodeView;
  form: NodeFormState;
  groupCatalog: GroupCatalogEntry[];
  disabled: boolean;
  onPatch: <K extends keyof NodeFormState>(key: K, value: NodeFormState[K]) => void;
}

export function NodeIdentityTab({
  node,
  form,
  groupCatalog,
  disabled,
  onPatch,
}: NodeIdentityTabProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";
  const [groupOpen, setGroupOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedHostname, setCopiedHostname] = useState(false);

  const nodeId = resolveNodeId(node);
  const hostname = node.status !== "waiting_registration" ? node.stats.hostname?.trim() || "" : "";
  const resolvedRegion = normalizeRegionInput(form.region);
  const regionStamp = formatRegionStamp(resolvedRegion, node).replace(" · ", " ");
  const regionName = resolvedRegion ? formatRegionName(resolvedRegion, locale) : "";
  const selectedSet = useMemo(() => new Set(form.groups), [form.groups]);

  const toggleGroupValue = (value: string) => {
    const normalized = normalizeSelectionValues(form.groups);
    if (normalized.includes(value)) {
      onPatch("groups", normalizeSelectionValues(normalized.filter((item) => item !== value)));
      return;
    }
    onPatch("groups", upsertSelectionValue(normalized, value));
  };

  const handleCopyId = async () => {
    try {
      await copyTextToClipboard(nodeId);
      setCopiedId(true);
      toast.success(isEn ? "Node ID copied" : "Node ID 已复制");
      window.setTimeout(() => setCopiedId(false), 1600);
    } catch {
      toast.error(isEn ? "Failed to copy Node ID" : "复制失败");
    }
  };

  const handleCopyHostname = async () => {
    if (!hostname) return;
    try {
      await copyTextToClipboard(hostname);
      setCopiedHostname(true);
      toast.success(isEn ? "Hostname copied" : "主机名已复制");
      window.setTimeout(() => setCopiedHostname(false), 1600);
    } catch {
      toast.error(isEn ? "Failed to copy hostname" : "复制失败");
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex items-center justify-between gap-2 rounded-[6px] bg-card px-3.5 py-2.5 shadow-[var(--geist-shadow-subtle)]">
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs text-muted-foreground">{isEn ? "Node ID" : "节点 ID"}</div>
            <div className="truncate font-mono text-xs text-foreground" title={nodeId}>
              {nodeId}
            </div>
          </div>
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => void handleCopyId()}>
            {copiedId ? (
              <Check className="size-3.5 text-[var(--ink-terminal)]" />
            ) : (
              <Copy className="size-3.5" />
            )}
            <span className="sr-only">{t("common.copy")}</span>
          </Button>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-[6px] bg-card px-3.5 py-2.5 shadow-[var(--geist-shadow-subtle)]">
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs text-muted-foreground">{t("admin.servers.hostname")}</div>
            <div
              className="truncate font-mono text-xs text-foreground"
              title={hostname || undefined}
            >
              {hostname || "—"}
            </div>
          </div>
          {hostname ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => void handleCopyHostname()}
            >
              {copiedHostname ? (
                <Check className="size-3.5 text-[var(--ink-terminal)]" />
              ) : (
                <Copy className="size-3.5" />
              )}
              <span className="sr-only">{t("common.copy")}</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="node-edit-alias" className="text-[13px] font-medium text-foreground">
            {t("admin.servers.alias")}
          </Label>
          <Input
            id="node-edit-alias"
            maxLength={120}
            disabled={disabled}
            value={form.alias}
            onChange={(e) => onPatch("alias", e.target.value)}
            placeholder={node.stats.node_name || node.stats.hostname}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="node-edit-region" className="text-[13px] font-medium text-foreground">
            {t("admin.servers.region")}
          </Label>
          <div className="flex items-center gap-2">
            <Input
              id="node-edit-region"
              maxLength={32}
              disabled={disabled}
              value={form.region}
              onChange={(e) => onPatch("region", e.target.value)}
              onBlur={() => {
                const norm = normalizeRegionInput(form.region);
                if (norm && norm !== form.region) onPatch("region", norm);
              }}
              placeholder="DE / HK / JP / SG"
              className="flex-1 font-mono uppercase"
            />
            <div className="flex h-8 min-w-28 items-center justify-center gap-1.5 rounded-[6px] bg-card px-2.5 shadow-[var(--geist-shadow-subtle-2)]">
              {resolvedRegion ? (
                <>
                  <span className="font-mono text-[11px] text-foreground uppercase">
                    {regionStamp}
                  </span>
                  {regionName ? (
                    <span className="truncate text-[11px] text-muted-foreground">{regionName}</span>
                  ) : null}
                </>
              ) : (
                <span className="font-mono text-xs text-muted-foreground">--</span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <Label className="text-[13px] font-medium text-foreground">
          {t("admin.servers.groups")}
        </Label>
        {groupCatalog.length === 0 ? (
          <p className="rounded-[6px] border border-dashed border-border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
            {isEn
              ? "No groups defined yet. Create groups on the Groups page first."
              : "尚未定义分组树，请先在「分组管理」页创建分组。"}
          </p>
        ) : (
          <Popover open={groupOpen} onOpenChange={setGroupOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                className="w-full justify-between bg-card font-normal"
              >
                <span className="truncate text-[13px] text-foreground">
                  {form.groups.length === 0
                    ? isEn
                      ? "Select groups or tags…"
                      : "选择分组与标签…"
                    : isEn
                      ? `${form.groups.length} selected`
                      : `已选 ${form.groups.length} 项`}
                </span>
                <ChevronsUpDown className="size-3.5 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 p-2">
              <p className="border-b border-border px-2 pb-2 text-xs text-muted-foreground">
                {isEn
                  ? "Selecting a group or child tag replaces previous selections under that group."
                  : "同一分组下仅保留一项（分组本身或其下单个子标签）。"}
              </p>
              <div className="mt-2 max-h-64 space-y-2 overflow-y-auto pr-1">
                {groupCatalog.map((entry) => {
                  const groupChecked = selectedSet.has(entry.group);
                  return (
                    <div
                      key={entry.group}
                      className="rounded-[6px] border border-border/80 bg-background/50 p-1.5"
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleGroupValue(entry.group)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-[4px] px-2 py-1.5 text-left text-xs transition-colors",
                          groupChecked
                            ? "bg-primary text-primary-foreground"
                            : "text-foreground hover:bg-muted"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FolderTree className="size-3.5 shrink-0" />
                          <span className="truncate">{entry.group}</span>
                        </span>
                        {groupChecked ? <Check className="size-3.5 shrink-0" /> : null}
                      </button>
                      {entry.tags.length > 0 ? (
                        <div className="mt-1 ml-3 flex flex-col gap-0.5 border-l border-border pl-2">
                          {entry.tags.map((tag) => {
                            const value = `${entry.group}:${tag}`;
                            const tagChecked = selectedSet.has(value);
                            return (
                              <button
                                key={value}
                                type="button"
                                disabled={disabled}
                                onClick={() => toggleGroupValue(value)}
                                className={cn(
                                  "flex w-full items-center justify-between gap-2 rounded-[4px] px-2 py-1 text-left text-xs transition-colors",
                                  tagChecked
                                    ? "bg-primary text-primary-foreground"
                                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                                )}
                              >
                                <span className="truncate">{tag}</span>
                                {tagChecked ? <Check className="size-3 shrink-0" /> : null}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
        )}

        {form.groups.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {form.groups.map((value) => {
              const parsed = parseSelectionValue(value);
              const label = parsed.tag ? `${parsed.group} / ${parsed.tag}` : parsed.group;
              return (
                <span
                  key={value}
                  className="inline-flex h-6 items-center gap-1 rounded-[4px] bg-card pr-1 pl-2 text-xs text-foreground shadow-[var(--geist-shadow-subtle-2)]"
                >
                  <span>{label}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={isEn ? `Remove ${label}` : `移除 ${label}`}
                    onClick={() =>
                      onPatch(
                        "groups",
                        form.groups.filter((item) => item !== value)
                      )
                    }
                    className="rounded-[2px] p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}
      </div>

      <Separator />

      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">
          {t("admin.servers.visibility")}
        </div>
        <div className="divide-y divide-border overflow-hidden rounded-[6px] bg-card shadow-[var(--geist-shadow-subtle-2)]">
          <SwitchFieldRow
            grouped
            id="node-hide-cr"
            label={isEn ? "Hide from Regions view" : "从地区视图隐藏"}
            description={
              isEn
                ? "Exclude this node from automatic region groupings."
                : "开启后不参与按地区自动分组视图展示。"
            }
            checked={form.hideFromCR}
            disabled={disabled}
            onCheckedChange={(checked) => onPatch("hideFromCR", checked)}
          />
          <SwitchFieldRow
            grouped
            id="node-hide-all"
            label={t("admin.servers.hideFromAll")}
            description={
              isEn
                ? 'Show only inside its assigned groups, hidden from the "All" tab.'
                : "仅在所属分组中可见，不在公开页「全部」列表中展示。"
            }
            checked={form.hideFromAll}
            disabled={disabled}
            onCheckedChange={(checked) => onPatch("hideFromAll", checked)}
          />
          <SwitchFieldRow
            grouped
            id="node-alert-enabled"
            label={t("admin.servers.alertEnabled")}
            description={
              isEn
                ? "When turned off, all alert rules are muted for this node."
                : "关闭后本节点将不再触发任何告警通知。"
            }
            checked={form.alertEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => onPatch("alertEnabled", checked)}
          />
        </div>
      </div>
    </div>
  );
}
