import { useState } from "react";
import { AlertTriangle, Check, Copy, Loader2, RefreshCw, Rocket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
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
  const [deleteOpen, setDeleteOpen] = useState(false);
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
            <div className="geist-eyebrow text-muted-foreground">
              {isEn ? "REMOTE AGENT UPDATE" : "AGENT 远程更新"}
            </div>
            <p className="text-xs text-[var(--ink-secondary)]">
              {node.agent_update_mode
                ? `${isEn ? "Runtime mode" : "部署模式"}: ${node.agent_update_mode}`
                : isEn
                  ? "Inspect GitHub release metadata or dispatch an atomic self-update."
                  : "检查最新发行版并下发原子化远程升级指令。"}
            </p>
          </div>
          {updateStateMeta ? (
            <span
              className={cn(
                "inline-flex h-5 items-center rounded-[2px] px-1.5 font-mono text-[10px] tracking-[0.071em] uppercase",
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

        <div className="grid grid-cols-2 gap-3 rounded-[6px] bg-background p-3 shadow-[var(--geist-shadow-subtle-2)]">
          <div className="space-y-0.5">
            <div className="geist-eyebrow text-muted-foreground">
              {isEn ? "CURRENT" : "当前版本"}
            </div>
            <div className="font-mono text-sm text-foreground tabular-nums">
              {formatVersionLabel(currentVersion)}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="geist-eyebrow text-muted-foreground">
              {isEn ? "TARGET / LATEST" : "目标 / 最新版本"}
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
            {node.agent_update_message?.trim() ||
              (isEn
                ? "Remote updates are disabled or unsupported on this agent."
                : "当前 Agent 已禁用远程更新或平台暂不支持。")}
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
            <div className="geist-eyebrow text-muted-foreground">
              {isEn ? "RECONNECT · REUSE NODE ID" : "重装恢复命令 · 复用 NODE ID"}
            </div>
            <p className="text-xs text-[var(--ink-secondary)]">
              {isEn
                ? "Execute on a reinstalled host to reconnect under this Node ID and preserve TSDB history."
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
            <div className="geist-eyebrow text-destructive">
              {isEn ? "DANGER ZONE" : "危险操作区"}
            </div>
            <p className="text-xs text-[var(--ink-secondary)]">
              {isEn
                ? "Deleting this node permanently removes its profile and historical telemetry."
                : "删除节点将永久移除其配置档案与历史监控数据，操作不可撤销。"}
            </p>
          </div>
        </div>

        <AlertDialog open={deleteOpen} onOpenChange={(o) => !deleting && setDeleteOpen(o)}>
          <AlertDialogTrigger asChild>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={disabled || deleting}
              className="gap-1.5"
            >
              {deleting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              <span>{t("admin.servers.deleteNode")}</span>
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("admin.servers.deleteNode")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("admin.servers.deleteConfirm", { name: nodeName })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>{t("common.cancel")}</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={deleting}
                onClick={(e) => {
                  e.preventDefault();
                  void onDelete().finally(() => setDeleteOpen(false));
                }}
              >
                {deleting ? t("common.saving") : t("common.delete")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
