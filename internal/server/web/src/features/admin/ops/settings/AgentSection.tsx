import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { SensitiveInput } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { copyTextToClipboard } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { SettingsView } from "@/lib/types";
import { isLoopbackAgentHost } from "@/lib/validation";
import {
  EditorialBandStack,
  EditorialSectionGrid,
  OpsFieldRow,
  OpsNotice,
  bi,
} from "../ops-shared";
import { RESOURCE_HISTORY_OPTIONS, type BasicSettingsDraft } from "./settings-model";
import type { BasicFieldErrors } from "./settings-validation";

export interface AgentSectionProps {
  draft: BasicSettingsDraft;
  settings: SettingsView | null;
  fieldErrors: BasicFieldErrors;
  disabled: boolean;
  onChange: <K extends keyof BasicSettingsDraft>(field: K, value: BasicSettingsDraft[K]) => void;
}

export function AgentSection({
  draft,
  settings,
  fieldErrors,
  disabled,
  onChange,
}: AgentSectionProps) {
  const { locale, t } = useI18n();
  const [tokenCopied, setTokenCopied] = useState(false);
  const suggestion = settings?.agent_endpoint_suggestion?.trim() || "";
  const effectiveEndpoint = draft.agentEndpoint.trim() || suggestion;
  const loopback = isLoopbackAgentHost(effectiveEndpoint);
  const trimmedToken = draft.agentToken.trim();

  const handleCopyToken = async () => {
    if (!trimmedToken) return;
    try {
      await copyTextToClipboard(trimmedToken);
      setTokenCopied(true);
      toast.success(bi(locale, "通信令牌已复制", "Agent token copied"));
      window.setTimeout(() => setTokenCopied(false), 2000);
    } catch {
      toast.error(bi(locale, "复制失败，请手动选中复制", "Failed to copy token"));
    }
  };

  return (
    <EditorialBandStack>
      <EditorialSectionGrid
        title={bi(locale, "Agent 接入", "Agent Ingestion")}
        description={bi(
          locale,
          "配置节点上报地址与通信令牌，用于生成部署命令。",
          "Configure the reporting endpoint and shared token for Agent onboarding."
        )}
        afterCard={
          loopback ? (
            <OpsNotice title={bi(locale, "当前地址指向本机回环", "Loopback endpoint detected")}>
              {draft.agentEndpoint.trim()
                ? bi(
                    locale,
                    "当前配置为回环地址，远程主机无法回连，请填写可达域名或 IP。",
                    "The configured endpoint is loopback. Set a reachable hostname or IP for remote hosts."
                  )
                : bi(
                    locale,
                    "未配置对接地址且推断为回环地址，接入远程主机前请填写可达域名或 IP。",
                    "Inferred endpoint is loopback. Set a reachable hostname or IP before deploying remote agents."
                  )}
            </OpsNotice>
          ) : null
        }
      >
        <OpsFieldRow
          label={t("admin.settings.agentEndpoint")}
          htmlFor="settings-agent-endpoint"
          hint={bi(
            locale,
            "留空按当前访问域名自动推断；IPv6 请用方括号（如 http://[2001:db8::1]:25012）。配置后后台「公开页」也会默认跳转至此地址。",
            "Leave blank to infer from the current host (bracket IPv6 like http://[2001:db8::1]:25012). Also used as the default public page link."
          )}
          error={fieldErrors.agentEndpoint}
          errorId="settings-agent-endpoint-error"
        >
          <Input
            id="settings-agent-endpoint"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={draft.agentEndpoint}
            disabled={disabled}
            placeholder={suggestion || "https://monitor.example.com"}
            className="font-mono text-xs"
            aria-invalid={Boolean(fieldErrors.agentEndpoint) || undefined}
            onChange={(e) => onChange("agentEndpoint", e.target.value)}
          />
        </OpsFieldRow>

        <OpsFieldRow
          label={t("admin.settings.agentToken")}
          htmlFor="settings-agent-token"
          hint={bi(
            locale,
            "更换后已有节点需同步更新令牌。",
            "Rotating requires updating existing agents."
          )}
        >
          <div className="flex items-start gap-2">
            <SensitiveInput
              id="settings-agent-token"
              className="min-w-0 flex-1"
              value={draft.agentToken}
              isSet={Boolean(settings?.agent_token_set || trimmedToken)}
              disabled={disabled}
              placeholder="vitals-agent-token-…"
              onChange={(val) => onChange("agentToken", val)}
            />
            {trimmedToken ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => void handleCopyToken()}
                className="h-9 shrink-0 gap-1.5 px-2.5 text-xs"
              >
                {tokenCopied ? (
                  <Check
                    aria-hidden="true"
                    className="size-3.5 text-[#297a3a] dark:text-[#3dd68c]"
                  />
                ) : (
                  <Copy aria-hidden="true" className="size-3.5" />
                )}
                <span>{tokenCopied ? t("common.copied") : t("common.copy")}</span>
              </Button>
            ) : null}
          </div>
        </OpsFieldRow>
      </EditorialSectionGrid>

      <EditorialSectionGrid
        title={bi(locale, "历史数据保留", "History Retention")}
        description={bi(
          locale,
          "嵌入式 TSDB 每 30 秒采样一次，缩短周期会自动清理过期分块。",
          "Embedded TSDB samples every 30s; shortening automatically purges older blocks."
        )}
      >
        <OpsFieldRow
          label={t("admin.settings.historyDays")}
          htmlFor="settings-resource-history-days"
          error={fieldErrors.resourceHistoryDays}
          errorId="settings-resource-history-days-error"
        >
          <Select
            value={draft.resourceHistoryDays}
            disabled={disabled}
            onValueChange={(val) => onChange("resourceHistoryDays", val)}
          >
            <SelectTrigger
              id="settings-resource-history-days"
              className="w-40 font-mono text-xs tabular-nums"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RESOURCE_HISTORY_OPTIONS.map((days) => (
                <SelectItem key={days} value={days} className="font-mono text-xs tabular-nums">
                  {locale === "en-US" ? `${days} ${days === "1" ? "day" : "days"}` : `${days} 天`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </OpsFieldRow>
      </EditorialSectionGrid>
    </EditorialBandStack>
  );
}
