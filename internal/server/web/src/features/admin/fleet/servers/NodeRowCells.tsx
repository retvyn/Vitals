import { BellOff, Copy, MoreHorizontal, Pencil, RefreshCw, Rocket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  copyTextToClipboard,
  formatVersionLabel,
  resolveNodeId,
  resolveNodeName,
} from "@/lib/format";
import type { I18nKey } from "@/lib/i18n";
import type { AgentUpdateInfo, Locale, NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  formatShortOsName,
  isAgentUpdateInProgress,
  isNodeUpdateAvailable,
  resolveAgentUpdateBadgeMeta,
} from "./node-form-utils";

type TranslateFn = (key: I18nKey, params?: Record<string, string | number>) => string;

function copyInlineValue(value: string, label: string, isEn: boolean) {
  void copyTextToClipboard(value)
    .then(() => toast.success(isEn ? `Copied ${label}` : `已复制 ${label}`))
    .catch(() => toast.error(isEn ? "Copy failed" : "复制失败"));
}

export function NodeStatusCell({ node, isEn }: { node: NodeView; t?: TranslateFn; isEn: boolean }) {
  const isOnline = node.status === "online";
  const isWaiting = node.status === "waiting_registration";

  return (
    <div className="inline-flex items-center justify-center gap-1.5">
      {isOnline ? (
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-normal tracking-[0.071em] text-foreground uppercase">
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-[#297a3a] dark:bg-[#3dd68c]"
          />
          <span>{isEn ? "NOMINAL" : "在线"}</span>
        </span>
      ) : isWaiting ? (
        <span className="inline-flex h-5 items-center gap-1 rounded-[2px] border border-dashed border-border bg-card px-1.5 font-mono text-[10px] font-normal tracking-[0.071em] text-muted-foreground uppercase">
          <span>{isEn ? "PENDING" : "待注册"}</span>
        </span>
      ) : (
        <span className="inline-flex h-5 items-center rounded-[2px] bg-primary px-1.5 font-mono text-[10px] font-normal tracking-[0.071em] text-primary-foreground uppercase">
          {isEn ? "OFFLINE" : "离线"}
        </span>
      )}

      {node.alert_enabled === false ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex text-muted-foreground">
              <BellOff className="size-3" />
            </span>
          </TooltipTrigger>
          <TooltipContent>{isEn ? "Alerts muted" : "已关闭告警"}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

export function NodeIdentityCell({ node, isEn }: { node: NodeView; isEn: boolean }) {
  const id = resolveNodeId(node);
  const name = resolveNodeName(node);
  const hostname = node.status !== "waiting_registration" ? node.stats.hostname?.trim() || "" : "";
  const ipv4 = node.stats.public_ipv4?.trim() || "";
  const ipv6 = node.stats.public_ipv6?.trim() || "";
  const hostLabel = isEn ? "Hostname" : "主机名";

  return (
    <div className="mx-auto w-[180px] max-w-[180px] space-y-0.5 overflow-hidden text-left">
      <div className="flex items-center gap-1">
        <span
          className="truncate text-[13px] font-[450] tracking-[-0.01em] text-foreground"
          title={name}
        >
          {name}
        </span>
      </div>
      {hostname ? (
        <div className="flex items-center overflow-hidden font-mono text-[10px] tracking-[0.01em] text-muted-foreground">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              copyInlineValue(hostname, hostLabel, isEn);
            }}
            className="group/host inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-[2px] hover:text-foreground"
            title={`${hostLabel}: ${hostname}`}
          >
            <span className="truncate">{hostname}</span>
            <Copy className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover/host:opacity-100 group-focus-visible/host:opacity-100" />
          </button>
        </div>
      ) : null}
      <div className="flex items-center gap-1.5 overflow-hidden font-mono text-[10px] tracking-[0.02em] text-muted-foreground">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            copyInlineValue(id, "Node ID", isEn);
          }}
          className="group/id inline-flex min-w-0 shrink items-center gap-0.5 rounded-[2px] hover:text-foreground"
          title={`ID: ${id}`}
        >
          <span className="truncate">{id}</span>
          <Copy className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover/id:opacity-100 group-focus-visible/id:opacity-100" />
        </button>
        {ipv4 ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              copyInlineValue(ipv4, "IPv4", isEn);
            }}
            className="shrink-0 rounded-[2px] tabular-nums hover:text-foreground"
            title={`IPv4: ${ipv4}`}
          >
            {ipv4}
          </button>
        ) : null}
        {ipv6 ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  copyInlineValue(ipv6, "IPv6", isEn);
                }}
                className="shrink-0 rounded-[2px] px-1 text-muted-foreground uppercase shadow-[var(--geist-shadow-subtle-2)] hover:text-foreground"
              >
                V6
              </button>
            </TooltipTrigger>
            <TooltipContent className="font-mono text-xs">{ipv6}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}

export function NodeSystemCell({
  node,
  locale,
  serverVersion,
  checkedInfo,
}: {
  node: NodeView;
  locale: Locale;
  serverVersion?: string | null;
  checkedInfo?: AgentUpdateInfo;
}) {
  const isEn = locale === "en-US";
  const updateMeta = resolveAgentUpdateBadgeMeta(
    node.agent_update_state,
    locale,
    node,
    checkedInfo
  );
  const hasUpdate = isNodeUpdateAvailable(node, serverVersion, checkedInfo);
  const shortOs = formatShortOsName(node.stats.os);

  return (
    <div className="mx-auto w-[116px] max-w-[116px] space-y-0.5 overflow-hidden text-center">
      <div className="truncate text-[12px] font-normal text-foreground" title={node.stats.os || ""}>
        {shortOs}
      </div>
      <div className="flex items-center justify-center gap-1 overflow-hidden font-mono text-[10px] tracking-[0.02em] text-muted-foreground">
        {node.stats.arch ? <span className="shrink-0 uppercase">{node.stats.arch}</span> : null}
        <span className="truncate text-[var(--ink-secondary)] tabular-nums">
          {formatVersionLabel(node.stats.agent_version)}
        </span>
        {updateMeta?.active ? (
          <span
            className={cn(
              "inline-flex h-4 shrink-0 items-center rounded-[2px] px-1 font-mono text-[9px] tracking-[0.05em] uppercase",
              updateMeta.tone === "critical"
                ? "text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]"
                : "bg-secondary text-foreground shadow-[var(--geist-shadow-subtle-2)]"
            )}
          >
            {updateMeta.label}
          </span>
        ) : hasUpdate ? (
          <span className="inline-flex h-4 shrink-0 items-center rounded-[2px] bg-primary px-1 font-mono text-[9px] tracking-[0.05em] text-primary-foreground uppercase">
            {isEn ? "UPD" : "更新"}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function NodeActionsCell({
  node,
  t,
  onEdit,
  onCheckUpdate,
  onTriggerUpdate,
  onRequestDelete,
}: {
  node: NodeView;
  t: TranslateFn;
  onEdit: (node: NodeView) => void;
  onCheckUpdate: (node: NodeView) => void;
  onTriggerUpdate: (node: NodeView) => void;
  onRequestDelete: (node: NodeView) => void;
}) {
  return (
    <div className="flex items-center justify-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("common.edit")}
        onClick={() => onEdit(node)}
      >
        <Pencil className="size-3.5" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t("common.actions")}>
            <MoreHorizontal className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={() => onEdit(node)}>
            <Pencil className="size-3.5" />
            <span>{t("admin.servers.editNode")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!node.agent_update_supported}
            onClick={() => onCheckUpdate(node)}
          >
            <RefreshCw className="size-3.5" />
            <span>{t("admin.servers.checkUpdate")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={
              !node.agent_update_supported ||
              isAgentUpdateInProgress(node) ||
              !node.stats.agent_version?.trim()
            }
            onClick={() => onTriggerUpdate(node)}
          >
            <Rocket className="size-3.5" />
            <span>{t("admin.servers.triggerUpdate")}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => onRequestDelete(node)}>
            <Trash2 className="size-3.5" />
            <span>{t("admin.servers.deleteNode")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
