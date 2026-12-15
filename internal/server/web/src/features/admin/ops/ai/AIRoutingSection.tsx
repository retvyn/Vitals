import { RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { EditorialSectionGrid, OpsFieldRow, bi } from "../ops-shared";
import { MAX_AI_PROMPT_LENGTH } from "./ai-model";

export interface AICommandOption {
  value: string;
  label: string;
  configured: boolean;
}

export interface AIRoutingSectionProps {
  commandProvider: string;
  commandOptions: AICommandOption[];
  prompt: string;
  disabled: boolean;
  onCommandProviderChange: (value: string) => void;
  onPromptChange: (value: string) => void;
}

export function AIRoutingSection({
  commandProvider,
  commandOptions,
  prompt,
  disabled,
  onCommandProviderChange,
  onPromptChange,
}: AIRoutingSectionProps) {
  const { locale, t } = useI18n();
  const activeOption =
    commandOptions.find((opt) => opt.value === commandProvider) || commandOptions[0];
  const promptLen = Array.from(prompt).length;

  return (
    <EditorialSectionGrid
      title={bi(locale, "助手设置", "Assistant Routing")}
      description={bi(
        locale,
        "选择 Telegram /ai 指令默认使用的服务商与系统提示词。",
        "Select the default provider and system prompt for Telegram /ai diagnostics.",
      )}
    >
      <OpsFieldRow
        label={t("admin.ai.commandProvider")}
        htmlFor="ai-command-provider"
        hint={bi(
          locale,
          "未配置 API Key 时命令保持待激活。",
          "Remains inactive until an API key is configured.",
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={commandProvider}
            disabled={disabled}
            onValueChange={onCommandProviderChange}
          >
            <SelectTrigger id="ai-command-provider" className="w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {commandOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                  {opt.configured ? "" : bi(locale, "（未配置）", " (Unconfigured)")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {activeOption && !activeOption.configured ? (
            <Badge variant="outline" className="text-muted-foreground">
              {bi(locale, "未激活 · 缺少 API Key", "Inactive · No Key")}
            </Badge>
          ) : null}
        </div>
      </OpsFieldRow>

      <OpsFieldRow
        label={t("admin.ai.systemPrompt")}
        htmlFor="ai-system-prompt"
        hint={bi(
          locale,
          "留空使用内置提示词，上限 2000 字符。",
          "Leave blank for the built-in prompt (max 2000 chars).",
        )}
      >
        <div className="space-y-1.5">
          <Textarea
            id="ai-system-prompt"
            rows={4}
            value={prompt}
            disabled={disabled}
            placeholder={bi(
              locale,
              "例如：优先排查离线节点、磁盘告警与高丢包探测目标…",
              "e.g. Prioritize offline nodes, disk pressure, and packet-loss probes…",
            )}
            onChange={(e) => onPromptChange(e.target.value)}
          />
          <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground">
            <span
              className={
                promptLen > MAX_AI_PROMPT_LENGTH
                  ? "tabular-nums text-destructive"
                  : "tabular-nums"
              }
            >
              {promptLen} / {MAX_AI_PROMPT_LENGTH}
            </span>
            {prompt ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={disabled}
                onClick={() => onPromptChange("")}
              >
                <RotateCcw className="size-3" />
                <span>{bi(locale, "恢复默认提示词", "Reset to Default")}</span>
              </Button>
            ) : null}
          </div>
        </div>
      </OpsFieldRow>
    </EditorialSectionGrid>
  );
}
