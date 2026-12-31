import { useState } from "react";
import { AlertTriangle, Check, Copy, Loader2, RefreshCw, Rocket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  buildAgentDockerCommand,
  buildAgentInstallCommand,
  buildAgentWindowsInstallCommand,
} from "@/lib/agent-install";
import {
  copyTextToClipboard,
  formatVersionLabel,
  resolveNodeId,
  resolveNodeName,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { AgentUpdateInfo, NodeView, SettingsView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  isAgentUpdateInProgress,
  isStaleAgentUpdateFailure,
  normalizeCheckedUpdateInfo,
  resolveAgentUpdateBadgeMeta,
} from "./node-form-utils";

export interface NodeUpdateDangerTabProps {
  node: NodeView;
  settings: SettingsView | null;
  updateInfo: AgentUpdateInfo | null;
  checkingUpdate: boolean;
  triggeringUpdate: boolean;
  deleting: boolean;
  disabled: boolean;
  onCheckUpdate: () => Promise<void>;
  onTriggerUpdate: () => Promise<void>;
  onDelete: () => Promise<void>;
}

const AGENT_UPDATE_REASON_EN: Record<string, string> = {
  当前Agent未上报远程更新能力: "This agent has not reported remote update capability.",
  "当前 Agent 未上报远程更新能力": "This agent has not reported remote update capability.",
  "Agent 已禁用远程更新": "Remote updates are disabled on this agent.",
  当前平台暂不支持远程更新: "Remote updates are not supported on this platform.",
};

function localizeAgentUpdateMessage(message: string | undefined, isEn: boolean): string {
  const trimmed = (message || "").trim();
  if (!trimmed) {
    return isEn
      ? "Remote updates are disabled or unsupported on this agent."
      : "当前 Agent 已禁用远程更新或平台暂不支持。";
  }
  if (!isEn) return trimmed;
  if (AGENT_UPDATE_REASON_EN[trimmed]) return AGENT_UPDATE_REASON_EN[trimmed];
  if (/[\u4e00-\u9fff]/.test(trimmed)) {
    return "Remote updates are currently unavailable for this agent.";
  }
  return trimmed;
}

function formatAgentUpdateMode(mode: string | undefined, isEn: boolean): string {
  switch ((mode || "").trim().toLowerCase()) {
    case "binary":
      return isEn ? "Direct install" : "直接安装";
    case "docker_managed":
      return isEn ? "Managed container" : "受管容器";
    case "docker_unmanaged":
    case "docker":
      return isEn ? "Container" : "容器";
    default:
      return (mode || "").trim();
  }
}

export function NodeUpdateDangerTab({
  node,
  settings,
  updateInfo,
  checkingUpdate,
  triggeringUpdate,
  deleting,
  disabled,
  onCheckUpdate,
  onTriggerUpdate,
  onDelete,
}: NodeUpdateDangerTabProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [copiedPlat, setCopiedPlat] = useState<string | null>(null);

  const nodeId = resolveNodeId(node);
  const nodeName = resolveNodeName(node);
  const currentVersion = node.stats.agent_version?.trim() || "";
  const effectiveUpdateInfo = normalizeCheckedUpdateInfo(node, updateInfo);
  const inProgress = isAgentUpdateInProgress(node);
  const staleFailure = isStaleAgentUpdateFailure(node, effectiveUpdateInfo);
  const updateStateMeta = resolveAgentUpdateBadgeMeta(
    node.agent_update_state,
    locale,
    node,
    effectiveUpdateInfo
  );
  const alreadyLatest = Boolean(
    node.agent_update_supported &&
    effectiveUpdateInfo?.latest_version &&
    effectiveUpdateInfo.supported !== false &&
    !effectiveUpdateInfo.available
  );
  const visibleUpdateMessage = staleFailure ? "" : node.agent_update_message?.trim() || "";
  const endpoint =
    settings?.agent_endpoint?.trim() || settings?.agent_endpoint_suggestion?.trim() || "";
  const rawToken = settings?.agent_token?.trim() || "";

  const handleCopyReconnect = async (platform: "unix" | "windows" | "docker") => {
    if (!endpoint || !nodeId) return;
    const cmd =
      platform === "windows"
        ? buildAgentWindowsInstallCommand(endpoint, rawToken, nodeId)
        : platform === "docker"
          ? buildAgentDockerCommand(endpoint, rawToken, nodeId)
          : buildAgentInstallCommand(endpoint, rawToken, nodeId);
    try {
      await copyTextToClipboard(cmd);
      setCopiedPlat(platform);
      toast.success(isEn ? "Reconnect command copied" : "重连安装命令已复制");
      window.setTimeout(() => setCopiedPlat((curr) => (curr === platform ? null : curr)), 1800);
    } catch {
      toast.error(isEn ? "Failed to copy command" : "复制失败");
    }
  };

  return (
    <div className="space-y-5">
      <div className="geist-card space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="text-sm font-medium text-foreground">
              {isEn ? "Remote Agent Update" : "Agent 远程更新"}
            </div>
            <p className="text-xs text-muted-foreground">
              {node.agent_update_mode
                ? `${isEn ? "Mode" : "部署模式"}: ${formatAgentUpdateMode(node.agent_update_mode, isEn)}`
                : isEn
                  ? "Check for new releases or update this agent remotely."
                  : "检查最新发行版并下发远程升级指令。"}
            </p>
          </div>
          {updateStateMeta ? (
            <span
              className={cn(
                "inline-flex h-5 items-center rounded-[4px] px-1.5 text-[11px] font-medium",
                updateStateMeta.tone === "critical"
                  ? "text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]"
                  : updateStateMeta.tone === "online"
                    ? "bg-background text-[var(--ink-terminal)] shadow-[var(--geist-shadow-subtle-2)]"
                    : "bg-primary text-primary-foreground"
              )}
            >
              {updateStateMeta.label}
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-4 border-y border-border py-3">
          <div className="space-y-0.5">
            <div className="text-xs text-muted-foreground">
              {isEn ? "Current Version" : "当前版本"}
            </div>
            <div className="font-mono text-sm text-foreground tabular-nums">
              {formatVersionLabel(currentVersion)}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-muted-foreground">
              {isEn ? "Latest Version" : "目标 / 最新版本"}
            </div>
            <div className="font-mono text-sm text-foreground tabular-nums">
              {checkingUpdate
                ? isEn
                  ? "Checking…"
                  : "检查中…"
                : alreadyLatest
                  ? isEn
                    ? "Up to date"
                    : "已是最新"
                  : effectiveUpdateInfo?.latest_version
                    ? formatVersionLabel(effectiveUpdateInfo.latest_version)
                    : !staleFailure && node.agent_update_target_version
                      ? formatVersionLabel(node.agent_update_target_version)
                      : isEn
                        ? "Not checked"
                        : "未检查"}
            </div>
          </div>
        </div>

        {!node.agent_update_supported ? (
          <p className="text-xs text-muted-foreground">
            {localizeAgentUpdateMessage(node.agent_update_message, isEn)}
          </p>
        ) : (
          <>
            {visibleUpdateMessage ? (
              <p className="font-mono text-[11px] text-muted-foreground">{visibleUpdateMessage}</p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || checkingUpdate || !currentVersion}
                onClick={() => void onCheckUpdate()}
                className="gap-1.5"
              >
                {checkingUpdate ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                <span>{t("admin.servers.checkUpdate")}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={
                  disabled ||
                  triggeringUpdate ||
                  alreadyLatest ||
                  inProgress ||
                  !currentVersion ||
                  effectiveUpdateInfo?.supported === false
                }
                onClick={() => void onTriggerUpdate()}
                className="gap-1.5"
              >
                {triggeringUpdate ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Rocket className="size-3.5" />
                )}
                <span>{t("admin.servers.triggerUpdate")}</span>
              </Button>
            </div>
          </>
        )}
      </div>

      {endpoint && nodeId && node.status !== "online" ? (
        <div className="geist-card space-y-3 p-4">
          <div className="space-y-1">
            <div className="text-sm font-medium text-foreground">
              {isEn ? "Reconnect Existing Node" : "重装恢复命令"}
            </div>
            <p className="text-xs text-muted-foreground">
              {isEn
                ? "Run on a reinstalled host to reconnect under this Node ID and preserve history."
                : "服务器重装系统后执行可复用当前 Node ID、档案配置与历史监控数据。"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["unix", "windows", "docker"] as const).map((plat) => (
              <Button
                key={plat}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopyReconnect(plat)}
                className="gap-1.5 text-xs"
              >
                {copiedPlat === plat ? (
                  <Check className="size-3 text-[var(--ink-terminal)]" />
                ) : (
                  <Copy className="size-3" />
                )}
                <span>
                  {plat === "unix" ? "Linux / macOS" : plat === "windows" ? "Windows" : "Docker"}
                </span>
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="space-y-3 rounded-[6px] bg-card p-4 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_30%,transparent)]">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="space-y-1">
            <div className="text-sm font-medium text-destructive">
              {isEn ? "Delete Node" : "删除节点"}
            </div>
            <p className="text-xs text-muted-foreground">
              {isEn
                ? "Permanently removes this node's settings and historical metrics."
                : "删除节点将永久移除其配置档案与历史监控数据，操作不可撤销。"}
            </p>
          </div>
        </div>

        {confirmingDelete ? (
          <div className="space-y-3 border-t border-destructive/20 pt-3">
            <p className="text-xs text-foreground">
              {t("admin.servers.deleteConfirm", { name: nodeName })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={deleting}
                onClick={() => setConfirmingDelete(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={disabled || deleting}
                onClick={() => void onDelete().finally(() => setConfirmingDelete(false))}
                className="gap-1.5"
              >
                {deleting ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Trash2 className="size-3.5" />
                )}
                <span>{deleting ? t("common.saving") : t("admin.servers.deleteNode")}</span>
              </Button>
            </div>
          </div>
        ) : (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={disabled || deleting}
            onClick={() => setConfirmingDelete(true)}
            className="gap-1.5"
          >
            {deleting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
            <span>{t("admin.servers.deleteNode")}</span>
          </Button>
        )}
      </div>
    </div>
  );
}
