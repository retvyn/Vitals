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
        <span className="inline-flex items-center gap-1.5 text-xs text-foreground">
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-[#297a3a] dark:bg-[#3dd68c]"
          />
          <span>{isEn ? "Online" : "在线"}</span>
        </span>
      ) : isWaiting ? (
        <span className="inline-flex h-5 items-center gap-1 rounded-[4px] border border-dashed border-border bg-card px-1.5 text-[11px] font-medium text-muted-foreground">
          <span>{isEn ? "Pending" : "待注册"}</span>
        </span>
      ) : (
        <span className="inline-flex h-5 items-center gap-1.5 rounded-[4px] bg-destructive/10 px-1.5 text-[11px] font-medium text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive" />
          <span>{isEn ? "Offline" : "离线"}</span>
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
    <div className="mx-auto w-[104px] max-w-[104px] space-y-0.5 overflow-hidden text-left min-[380px]:w-[114px] min-[380px]:max-w-[114px] sm:w-[144px] sm:max-w-[144px] lg:w-[156px] lg:max-w-[156px] xl:w-[180px] xl:max-w-[180px]">
      <div className="flex items-center gap-1">
        <span
          className="truncate text-[13px] font-[450] tracking-[-0.01em] text-foreground"
          title={name}
        >
          {name}
        </span>
      </div>
      {hostname ? (
        <div className="hidden items-center overflow-hidden font-mono text-[10px] tracking-[0.01em] text-muted-foreground sm:flex">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              copyInlineValue(hostname, hostLabel, isEn);
            }}
            className="group/host inline-flex max-w-full min-w-0 cursor-pointer items-center gap-0.5 rounded-[2px] hover:text-foreground"
            title={`${hostLabel}: ${hostname}`}
          >
            <span className="truncate">{hostname}</span>
            <Copy className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover/host:opacity-100 group-focus-visible/host:opacity-100" />
          </button>
        </div>
      ) : null}
      <div className="flex items-center gap-1.5 overflow-hidden pr-px font-mono text-[10px] tracking-[0.02em] text-muted-foreground">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            copyInlineValue(id, "Node ID", isEn);
          }}
          className={cn(
            "group/id inline-flex min-w-[36px] shrink cursor-pointer items-center gap-0.5 rounded-[2px] hover:text-foreground",
            ipv4 && "hidden sm:inline-flex"
          )}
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
            className="min-w-0 cursor-pointer truncate rounded-[2px] tabular-nums hover:text-foreground sm:shrink-0"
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
                className="hidden shrink-0 cursor-pointer rounded-[3px] border border-border px-1 leading-[14px] text-muted-foreground hover:text-foreground sm:inline-flex"
              >
                v6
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
  const versionLabel = formatVersionLabel(node.stats.agent_version);

  if (shortOs === "--" && !node.stats.arch && versionLabel === "--") {
    return <span className="font-mono text-xs text-muted-foreground">—</span>;
  }

  return (
    <div className="mx-auto w-[122px] max-w-[122px] space-y-0.5 overflow-hidden text-center xl:w-[132px] xl:max-w-[132px]">
      <div className="truncate text-[12px] font-normal text-foreground" title={node.stats.os || ""}>
        {shortOs}
      </div>
      <div className="flex items-center justify-center gap-1 overflow-hidden font-mono text-[10px] tracking-[0.02em] text-muted-foreground">
        {node.stats.arch ? <span className="shrink-0">{node.stats.arch}</span> : null}
        <span className="shrink-0 text-[var(--ink-secondary)] tabular-nums">{versionLabel}</span>
        {updateMeta?.active ? (
          <span
            className={cn(
              "inline-flex h-4 shrink-0 items-center rounded-[4px] px-1 text-[10px] font-medium",
              updateMeta.tone === "critical"
                ? "bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_30%,transparent)]"
                : "bg-secondary text-foreground shadow-[var(--geist-shadow-subtle-2)]"
            )}
          >
            {updateMeta.label}
          </span>
        ) : hasUpdate ? (
          <span className="inline-flex h-4 shrink-0 items-center rounded-[4px] bg-secondary px-1.5 text-[10px] font-medium text-foreground shadow-[var(--geist-shadow-subtle-2)]">
            {isEn ? "Update" : "可更新"}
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
        className="hidden sm:inline-flex"
      >
        <Pencil className="size-3.5" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("common.actions")}
            className="size-7 sm:size-6"
          >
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
