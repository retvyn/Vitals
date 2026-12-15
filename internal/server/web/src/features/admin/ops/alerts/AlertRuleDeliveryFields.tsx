import { useMemo, useState } from "react";
import { ChevronsUpDown } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { AlertRuleDraft } from "@/lib/alert-rules";
import { useI18n } from "@/lib/i18n";
import type { ChannelDraft } from "@/lib/notify-channels";
import { FieldError, MonochromeChannelIcon, SheetFieldLabel, bi } from "../ops-shared";
import { channelDisplayName, channelTypeLabel } from "./alerts-model";

export interface AlertRuleDeliveryFieldsProps {
  form: AlertRuleDraft;
  channels: ChannelDraft[];
  isOffline: boolean;
  disabled: boolean;
  channelsError?: string;
  onPatch: (next: Partial<AlertRuleDraft>) => void;
  onClearChannelsError: () => void;
}

export function AlertRuleDeliveryFields({
  form,
  channels,
  isOffline,
  disabled,
  channelsError,
  onPatch,
  onClearChannelsError,
}: AlertRuleDeliveryFieldsProps) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);

  const selectedIds = useMemo(() => Array.from(new Set(form.channelIds)), [form.channelIds]);
  const missingIds = useMemo(
    () => selectedIds.filter((id) => !channels.some((c) => c.id === id)),
    [channels, selectedIds]
  );
  const selectable = useMemo(() => {
    const enabled = channels.filter((c) => c.enabled);
    const disabledSelected = channels.filter((c) => !c.enabled && selectedIds.includes(c.id));
    return [...enabled, ...disabledSelected];
  }, [channels, selectedIds]);

  const toggleChannel = (id: string) => {
    const next = selectedIds.includes(id)
      ? selectedIds.filter((item) => item !== id)
      : [...selectedIds, id];
    onPatch({ channelIds: next });
    onClearChannelsError();
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <SheetFieldLabel>{t("admin.alerts.channels")}</SheetFieldLabel>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              id="alert-rule-channels"
              type="button"
              variant="outline"
              disabled={disabled}
              className="w-full justify-between font-normal"
            >
              <span className="truncate text-xs">
                {selectedIds.length === 0
                  ? t("admin.alerts.allEnabledChannels")
                  : t("common.selected", { count: selectedIds.length })}
              </span>
              <ChevronsUpDown className="size-3.5 opacity-60" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 p-0">
            <Command>
              <CommandInput placeholder={t("common.search")} />
              <CommandList>
                <CommandEmpty>{t("common.empty")}</CommandEmpty>
                <CommandGroup>
                  {selectable.map((ch) => (
                    <CommandItem
                      key={ch.id}
                      value={`${channelDisplayName(ch, locale)} ${ch.type} ${ch.id}`}
                      data-checked={selectedIds.includes(ch.id)}
                      onSelect={() => toggleChannel(ch.id)}
                    >
                      <MonochromeChannelIcon type={ch.type} className="size-4" />
                      <span className="truncate">{channelDisplayName(ch, locale)}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        ({channelTypeLabel(ch.type, locale)})
                      </span>
                      {!ch.enabled ? (
                        <Badge
                          variant="outline"
                          className="ml-auto text-[10px] text-muted-foreground"
                        >
                          {t("common.disabled")}
                        </Badge>
                      ) : null}
                    </CommandItem>
                  ))}
                  {missingIds.map((id) => (
                    <CommandItem
                      key={id}
                      value={id}
                      data-checked={true}
                      onSelect={() => toggleChannel(id)}
                    >
                      <span className="truncate font-mono text-xs text-destructive">
                        {bi(locale, `已删除渠道 · ${id}`, `Deleted · ${id}`)}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        <p className="text-[12px] text-muted-foreground">
          {bi(
            locale,
            "未指定时投递到全部已启用渠道。",
            "Leave empty to deliver to all enabled channels."
          )}
        </p>
        <FieldError message={channelsError} />
      </div>

      <div className="flex items-start justify-between gap-4 pt-1">
        <div className="space-y-0.5">
          <SheetFieldLabel htmlFor="alert-rule-recover">
            {t("admin.alerts.notifyRecover")}
          </SheetFieldLabel>
          <p className="text-[12px] text-muted-foreground">
            {bi(
              locale,
              "节点指标恢复正常后发送恢复通知。",
              "Send a recovery notification once the condition clears."
            )}
          </p>
        </div>
        <Switch
          id="alert-rule-recover"
          checked={form.notifyRecover}
          disabled={disabled || isOffline}
          onCheckedChange={(checked) => onPatch({ notifyRecover: Boolean(checked) })}
        />
      </div>

      <div className="space-y-1.5">
        <SheetFieldLabel htmlFor="alert-rule-repeat">{t("admin.alerts.repeat")}</SheetFieldLabel>
        <Select
          value={form.repeat}
          disabled={disabled || isOffline}
          onValueChange={(val) => onPatch({ repeat: val === "backoff" ? "backoff" : "once" })}
        >
          <SelectTrigger id="alert-rule-repeat" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="once">{t("admin.alerts.repeatOnce")}</SelectItem>
            <SelectItem value="backoff">{t("admin.alerts.repeatBackoff")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
