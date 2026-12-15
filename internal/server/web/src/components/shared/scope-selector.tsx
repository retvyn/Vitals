import { useMemo, useState } from "react";
import { ChevronsUpDown, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { flattenGroupTree, resolveNodeId, resolveNodeName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { AlertScope, GroupNode, NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";

type ScopeModeValue = "none" | "all" | "include";

interface PickerOption {
  value: string;
  label: string;
  sublabel?: string;
}

function MultiSelectPopover({
  label,
  options,
  selected,
  onToggle,
  disabled,
}: {
  label: string;
  options: PickerOption[];
  selected: string[];
  onToggle: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          className="justify-between gap-2 text-xs font-normal"
        >
          <span>
            {label}
            {selected.length > 0 ? ` (${selected.length})` : ""}
          </span>
          <ChevronsUpDown className="size-3.5 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandInput placeholder={t("shared.scope.searchPlaceholder")} />
          <CommandList>
            <CommandEmpty>{t("shared.scope.empty")}</CommandEmpty>
            <CommandGroup>
              {options.map((opt) => {
                const checked = selectedSet.has(opt.value);
                return (
                  <CommandItem
                    key={opt.value}
                    value={`${opt.label} ${opt.value} ${opt.sublabel || ""}`}
                    data-checked={checked}
                    onSelect={() => onToggle(opt.value)}
                  >
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{opt.label}</span>
                      {opt.sublabel ? (
                        <span className="truncate font-mono text-[11px] text-muted-foreground">
                          {opt.sublabel}
                        </span>
                      ) : null}
                    </div>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export interface ScopeSelectorProps {
  value: AlertScope | undefined;
  onChange: (next: AlertScope | undefined) => void;
  nodes: NodeView[];
  groupTree?: GroupNode[];
  allowNone?: boolean;
  disabled?: boolean;
  className?: string;
}

export function ScopeSelector({
  value,
  onChange,
  nodes,
  groupTree = [],
  allowNone = false,
  disabled = false,
  className,
}: ScopeSelectorProps) {
  const { t } = useI18n();

  const mode: ScopeModeValue = !value
    ? allowNone
      ? "none"
      : "all"
    : value.mode === "include"
      ? "include"
      : "all";

  const selectedNodes = value?.nodes ?? [];
  const selectedGroups = value?.groups ?? [];
  const excludedNodes = value?.exclude ?? [];

  const nodeOptions = useMemo<PickerOption[]>(
    () =>
      nodes.map((node) => {
        const id = resolveNodeId(node);
        const name = resolveNodeName(node);
        return { value: id, label: name, sublabel: name !== id ? id : node.stats.public_ipv4 };
      }),
    [nodes],
  );

  const nodeLabelMap = useMemo(
    () => new Map(nodeOptions.map((opt) => [opt.value, opt.label])),
    [nodeOptions],
  );

  const groupOptions = useMemo<PickerOption[]>(() => {
    const out: PickerOption[] = [];
    for (const item of flattenGroupTree(groupTree)) {
      out.push({ value: item.group, label: item.group });
      for (const tag of item.tags) {
        out.push({ value: `${item.group}:${tag}`, label: `${item.group} / ${tag}` });
      }
    }
    return out;
  }, [groupTree]);

  const handleModeChange = (nextMode: string) => {
    if (!nextMode) return;
    if (nextMode === "none") {
      onChange(undefined);
      return;
    }
    if (nextMode === "all") {
      onChange({ mode: "all", nodes: [], groups: [], exclude: excludedNodes });
      return;
    }
    onChange({
      mode: "include",
      nodes: selectedNodes,
      groups: selectedGroups,
      exclude: excludedNodes,
    });
  };

  const toggleItem = (field: "nodes" | "groups" | "exclude", itemValue: string) => {
    const current = value?.[field] ?? [];
    const nextList = current.includes(itemValue)
      ? current.filter((v) => v !== itemValue)
      : [...current, itemValue];
    onChange({
      mode: mode === "include" ? "include" : "all",
      nodes: field === "nodes" ? nextList : selectedNodes,
      groups: field === "groups" ? nextList : selectedGroups,
      exclude: field === "exclude" ? nextList : excludedNodes,
    });
  };

  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        value={mode}
        onValueChange={handleModeChange}
        disabled={disabled}
      >
        {allowNone ? (
          <ToggleGroupItem value="none">{t("shared.scope.none")}</ToggleGroupItem>
        ) : null}
        <ToggleGroupItem value="all">{t("shared.scope.all")}</ToggleGroupItem>
        <ToggleGroupItem value="include">{t("shared.scope.include")}</ToggleGroupItem>
      </ToggleGroup>

      {mode === "all" ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <MultiSelectPopover
              label={t("shared.scope.excludeNodes")}
              options={nodeOptions}
              selected={excludedNodes}
              onToggle={(v) => toggleItem("exclude", v)}
              disabled={disabled}
            />
          </div>
          {excludedNodes.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {excludedNodes.map((id) => (
                <Badge key={id} variant="secondary" className="gap-1 pr-1 font-normal">
                  <span>{nodeLabelMap.get(id) || id}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleItem("exclude", id)}
                    aria-label={t("common.delete")}
                    className="rounded-sm p-0.5 hover:bg-muted-foreground/20"
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {mode === "include" ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <MultiSelectPopover
              label={t("shared.scope.selectGroups")}
              options={groupOptions}
              selected={selectedGroups}
              onToggle={(v) => toggleItem("groups", v)}
              disabled={disabled}
            />
            <MultiSelectPopover
              label={t("shared.scope.selectNodes")}
              options={nodeOptions}
              selected={selectedNodes}
              onToggle={(v) => toggleItem("nodes", v)}
              disabled={disabled}
            />
            <MultiSelectPopover
              label={t("shared.scope.excludeNodes")}
              options={nodeOptions}
              selected={excludedNodes}
              onToggle={(v) => toggleItem("exclude", v)}
              disabled={disabled}
            />
          </div>

          {selectedGroups.length > 0 || selectedNodes.length > 0 || excludedNodes.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {selectedGroups.map((g) => (
                <Badge key={`g:${g}`} variant="outline" className="gap-1 pr-1 font-normal">
                  <span>{g.replace(":", " / ")}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleItem("groups", g)}
                    aria-label={t("common.delete")}
                    className="rounded-sm p-0.5 hover:bg-muted-foreground/20"
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
              {selectedNodes.map((id) => (
                <Badge key={`n:${id}`} variant="secondary" className="gap-1 pr-1 font-normal">
                  <span>{nodeLabelMap.get(id) || id}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleItem("nodes", id)}
                    aria-label={t("common.delete")}
                    className="rounded-sm p-0.5 hover:bg-muted-foreground/20"
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
              {excludedNodes.map((id) => (
                <Badge key={`x:${id}`} variant="destructive" className="gap-1 pr-1 font-normal">
                  <span>-{nodeLabelMap.get(id) || id}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleItem("exclude", id)}
                    aria-label={t("common.delete")}
                    className="rounded-sm p-0.5 hover:bg-white/20"
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
