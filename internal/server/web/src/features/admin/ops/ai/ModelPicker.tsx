import { useState } from "react";
import { ChevronsUpDown, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/lib/i18n";
import { bi } from "../ops-shared";

export interface ModelPickerProps {
  id: string;
  value: string;
  models: string[];
  fetching: boolean;
  disabled?: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
  onFetchModels: () => void;
}

export function ModelPicker({
  id,
  value,
  models,
  fetching,
  disabled = false,
  placeholder,
  onChange,
  onFetchModels,
}: ModelPickerProps) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          id={id}
          value={value}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder || "gpt-4.1-mini"}
          className="min-w-[180px] flex-1 font-mono text-xs"
          onChange={(e) => onChange(e.target.value)}
        />

        {models.length > 0 ? (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                className="gap-1.5 text-xs"
              >
                <span className="tabular-nums">
                  {bi(locale, `选择 (${models.length})`, `Pick (${models.length})`)}
                </span>
                <ChevronsUpDown className="size-3.5 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-0">
              <Command>
                <CommandInput placeholder={bi(locale, "搜索模型 ID…", "Search model ID…")} />
                <CommandList>
                  <CommandEmpty>{t("common.noResults")}</CommandEmpty>
                  <CommandGroup>
                    {models.map((modelId) => (
                      <CommandItem
                        key={modelId}
                        value={modelId}
                        data-checked={modelId === value}
                        onSelect={() => {
                          onChange(modelId);
                          setOpen(false);
                        }}
                      >
                        <span className="truncate font-mono text-xs">{modelId}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        ) : null}

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || fetching}
          onClick={onFetchModels}
          className="gap-1.5 text-xs"
        >
          {fetching ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          <span>{t("admin.ai.fetchModels")}</span>
        </Button>
      </div>
      {models.length > 0 ? (
        <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground tabular-nums">
          <span aria-hidden="true" className="text-[var(--ink-terminal)]">
            ✓
          </span>
          <span>
            {bi(
              locale,
              `已加载 ${models.length} 个模型，可下拉选择或手动输入。`,
              `${models.length} models loaded. Pick one or type manually.`,
            )}
          </span>
        </p>
      ) : (
        <p className="text-[12px] text-muted-foreground">
          {bi(
            locale,
            "可拉取模型列表或直接输入模型 ID。",
            "Fetch available models or enter a model ID manually.",
          )}
        </p>
      )}
    </div>
  );
}
