import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  buildAgentDockerCommand,
  buildAgentInstallCommand,
  buildAgentWindowsInstallCommand,
} from "@/lib/agent-install";
import { useI18n } from "@/lib/i18n";

export type InstallPlatform = "unix" | "windows" | "docker";

export const PLATFORM_TABS: ReadonlyArray<{ key: InstallPlatform; label: string }> = [
  { key: "unix", label: "Linux / macOS" },
  { key: "windows", label: "Windows" },
  { key: "docker", label: "Docker" },
];

const sanitizeArg = (value: string): string => value.replace(/[\r\n\0]+/g, "").trim();

export function buildInstallCommands(params: {
  endpoint: string;
  rawToken: string;
  nodeId: string;
}): Record<InstallPlatform, string> {
  const cleanId = sanitizeArg(params.nodeId) || undefined;
  const unix = buildAgentInstallCommand(params.endpoint, params.rawToken, cleanId);
  const windows = buildAgentWindowsInstallCommand(params.endpoint, params.rawToken, cleanId);
  const docker = buildAgentDockerCommand(params.endpoint, params.rawToken, cleanId);
  return { unix, windows, docker };
}

export function AgentInstallNotices({
  endpoint,
  usingSuggested,
  isLoopback,
  tokenConfigured,
  onOpenAgentSettings,
}: {
  endpoint: string;
  usingSuggested: boolean;
  isLoopback: boolean;
  tokenConfigured: boolean;
  onOpenAgentSettings: () => void;
}) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";

  return (
    <>
      {!endpoint ? (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>
            {isEn ? "Agent endpoint not configured" : "尚未配置 Agent 对接地址"}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2 text-xs">
            <span>
              {isEn
                ? "Set a reachable server URL in Agent Settings first."
                : "请先在接入配置中填写服务端地址。"}
            </span>
            <Button type="button" variant="link" size="xs" onClick={onOpenAgentSettings}>
              {isEn ? "Open Agent Settings" : "前往接入配置"}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {isLoopback ? (
        <Alert>
          <AlertTriangle className="size-4 text-foreground" />
          <AlertTitle>{t("admin.servers.loopbackWarn")}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono text-foreground">{endpoint}</span>
            <Button type="button" variant="link" size="xs" onClick={onOpenAgentSettings}>
              {isEn ? "Update endpoint" : "修改对接地址"}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {usingSuggested && !isLoopback && endpoint ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] bg-card px-3.5 py-2 text-xs text-muted-foreground shadow-[var(--geist-shadow-subtle-2)]">
          <span className="truncate">
            {isEn ? "Endpoint · " : "对接地址 · "}
            <span className="font-mono text-foreground">{endpoint}</span>
          </span>
          <button
            type="button"
            onClick={onOpenAgentSettings}
            className="shrink-0 text-xs text-foreground underline underline-offset-4 hover:opacity-75"
          >
            {isEn ? "Configure" : "修改"}
          </button>
        </div>
      ) : null}

      {!tokenConfigured ? (
        <Alert>
          <AlertTriangle className="size-4 text-foreground" />
          <AlertTitle>{isEn ? "Agent token is not set" : "尚未配置 Agent 通信令牌"}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2 text-xs">
            <span>
              {isEn
                ? "Configure an agent token to replace the placeholder."
                : "请先配置通信令牌以替换命令中的占位符。"}
            </span>
            <Button type="button" variant="link" size="xs" onClick={onOpenAgentSettings}>
              {isEn ? "Configure token" : "去配置令牌"}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
