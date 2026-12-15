import { useMemo, useState } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AdminNavigateFn } from "@/features/admin/page-contracts";
import { isLoopbackAgentHost } from "@/lib/agent-install";
import { copyTextToClipboard } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { SettingsView } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  AgentInstallNotices,
  PLATFORM_TABS,
  buildInstallCommands,
  type InstallPlatform,
} from "./agent-install-helpers";

export interface AgentInstallDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: SettingsView | null;
  onNavigate: AdminNavigateFn;
  initialNodeId?: string;
}

export function AgentInstallDialog(props: AgentInstallDialogProps) {
  const { open, onOpenChange, initialNodeId } = props;
  const bodyKey = initialNodeId || "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden bg-background p-0 sm:max-w-2xl">
        {open ? <AgentInstallDialogBody key={bodyKey} {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AgentInstallDialogBody({
  onOpenChange,
  settings,
  onNavigate,
  initialNodeId = "",
}: AgentInstallDialogProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";

  const hasPrefill = Boolean(initialNodeId.trim());

  const [platform, setPlatform] = useState<InstallPlatform>("unix");
  const [nodeId, setNodeId] = useState(initialNodeId);
  const [advancedOpen, setAdvancedOpen] = useState(hasPrefill);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const configuredEndpoint = settings?.agent_endpoint?.trim() || "";
  const suggestedEndpoint = settings?.agent_endpoint_suggestion?.trim() || "";
  const endpoint = configuredEndpoint || suggestedEndpoint;
  const usingSuggested = !configuredEndpoint && Boolean(suggestedEndpoint);
  const rawToken = settings?.agent_token?.trim() || "";
  const tokenConfigured = Boolean(settings?.agent_token_set || rawToken);
  const isLoopback = isLoopbackAgentHost(endpoint);

  const commands = useMemo(
    () => buildInstallCommands({ endpoint, rawToken, nodeId }),
    [endpoint, nodeId, rawToken],
  );

  const activeCommand = commands[platform];
  const filledOptionalCount = nodeId.trim() ? 1 : 0;

  const handleCopy = async (cmd: string, key: InstallPlatform) => {
    if (!cmd) return;
    try {
      await copyTextToClipboard(cmd);
      setCopiedKey(key);
      toast.success(isEn ? "Install command copied" : "安装命令已复制");
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2200);
    } catch {
      toast.error(isEn ? "Failed to copy command" : "复制失败，请手动选中复制");
    }
  };

  const goAgentSettings = () => {
    onOpenChange(false);
    onNavigate("settings", "agent");
  };

  return (
    <>
      <DialogHeader className="border-b border-border bg-card px-6 py-4">
        <DialogTitle className="font-heading text-[20px] leading-[1.2] font-[450] tracking-[-0.03em]">
          {t("admin.servers.installTitle")}
        </DialogTitle>
        <DialogDescription className="text-[13px] text-[var(--ink-secondary)]">
          {t("admin.servers.installDesc")}
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-4 px-6 py-5">
        <AgentInstallNotices
          endpoint={endpoint}
          usingSuggested={usingSuggested}
          isLoopback={isLoopback}
          tokenConfigured={tokenConfigured}
          rawToken={rawToken}
          onOpenAgentSettings={goAgentSettings}
        />

        <Tabs
          value={platform}
          onValueChange={(v) => {
            if (v === "unix" || v === "windows" || v === "docker") setPlatform(v);
          }}
          className="w-full"
        >
          <TabsList>
            {PLATFORM_TABS.map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key} className="px-3 text-xs font-normal">
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>

          {PLATFORM_TABS.map((tab) => {
            const cmd = commands[tab.key];
            return (
              <TabsContent key={tab.key} value={tab.key} className="mt-3">
                <div className="rounded-[6px] bg-card p-4 shadow-[var(--geist-shadow-subtle-2)]">
                  {cmd ? (
                    <pre className="m-0 max-h-48 overflow-auto font-mono text-[12px] leading-[1.6] whitespace-pre-wrap break-all text-foreground select-all">
                      {cmd}
                    </pre>
                  ) : (
                    <p className="font-mono text-xs text-muted-foreground">
                      {isEn
                        ? "Configure a reachable server endpoint in Agent Settings to generate the install command."
                        : "请先在接入配置中设置可达的服务端地址以生成安装命令。"}
                    </p>
                  )}
                </div>
              </TabsContent>
            );
          })}
        </Tabs>

        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <span className="inline-flex items-center gap-1.5">
                <span>{isEn ? "Advanced options" : "高级参数 (可选)"}</span>
                {filledOptionalCount > 0 ? (
                  <span className="rounded-[2px] bg-secondary px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-foreground">
                    {filledOptionalCount}
                  </span>
                ) : null}
              </span>
              <ChevronDown
                className={cn(
                  "size-3.5 transition-transform duration-150",
                  advancedOpen && "rotate-180",
                )}
              />
            </button>
          </CollapsibleTrigger>

          <CollapsibleContent className="space-y-2 pt-2.5">
            <div className="space-y-1.5">
              <Label htmlFor="install-node-id" className="text-xs font-normal text-muted-foreground">
                Node ID
              </Label>
              <Input
                id="install-node-id"
                value={nodeId}
                onChange={(e) => setNodeId(e.target.value)}
                placeholder={isEn ? "Auto-generated (enter existing ID to resume history)" : "留空自动生成（重装系统迁移时可填入原 Node ID 恢复历史数据）"}
                className="h-8 font-mono text-xs"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {isEn
                ? "Display alias, group, and network probes are configured in the Admin Console after the node connects."
                : "节点显示名称、分组与网络探测项均在节点接入后于管理后台统一配置。"}
            </p>
          </CollapsibleContent>
        </Collapsible>
      </div>

      <DialogFooter className="mx-0 mb-0 flex items-center justify-end gap-2 rounded-b-[6px] border-t border-border bg-card px-6 py-3.5">
        <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
          {t("common.close")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!activeCommand}
          onClick={() => void handleCopy(activeCommand, platform)}
          className="gap-1.5 bg-[#171717] text-white hover:bg-[#171717]/90 dark:bg-[#ededed] dark:text-[#0a0a0a] dark:hover:bg-[#ededed]/90"
        >
          {copiedKey === platform ? (
            <Check className="size-3.5 text-[#3dd68c] dark:text-[#297a3a]" />
          ) : (
            <Copy className="size-3.5" />
          )}
          <span>
            {copiedKey === platform
              ? t("common.copied")
              : isEn
                ? "Copy command"
                : "复制命令"}
          </span>
        </Button>
      </DialogFooter>
    </>
  );
}
