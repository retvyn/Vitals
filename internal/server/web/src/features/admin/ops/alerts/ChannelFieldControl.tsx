import { SensitiveInput } from "@/components/shared";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import type { ChannelDraft, ChannelFieldSpec } from "@/lib/notify-channels";
import { FieldError, SheetFieldLabel } from "../ops-shared";

export interface ChannelFieldControlProps {
  field: ChannelFieldSpec;
  form: ChannelDraft;
  error?: string;
  disabled: boolean;
  onChange: (field: ChannelFieldSpec, val: string) => void;
  onToggleClear: (fieldKey: string) => void;
}

export function ChannelFieldControl({
  field,
  form,
  error,
  disabled,
  onChange,
  onToggleClear,
}: ChannelFieldControlProps) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";
  const fieldLabel = isEn ? field.labelEn || field.label : field.label;
  const fieldHint = isEn ? field.hintEn || field.hint : field.hint;
  const fieldId = `notify-channel-${field.key}`;
  const value = (field.secret ? form.secrets[field.key] : form.config[field.key]) || "";
  const isSet = field.secret ? Boolean(form.secretsSet[field.key]) : false;
  const cleared = form.secretsClear.includes(field.key);

  if (field.switch) {
    return (
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-0.5">
          <SheetFieldLabel htmlFor={fieldId}>{fieldLabel}</SheetFieldLabel>
          {fieldHint ? <p className="text-[12px] text-muted-foreground">{fieldHint}</p> : null}
        </div>
        <Switch
          id={fieldId}
          checked={form.config[field.key] === "true"}
          disabled={disabled}
          onCheckedChange={(on) => onChange(field, on ? "true" : "")}
        />
      </div>
    );
  }

  if (field.options) {
    const selectVal = value || field.defaultOption || field.options[0].value;
    return (
      <div className="space-y-1.5">
        <SheetFieldLabel htmlFor={fieldId}>{fieldLabel}</SheetFieldLabel>
        <Select
          value={selectVal}
          disabled={disabled}
          onValueChange={(next) => onChange(field, next)}
        >
          <SelectTrigger id={fieldId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {field.options.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {isEn ? opt.labelEn || opt.label : opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {fieldHint ? <p className="text-[12px] text-muted-foreground">{fieldHint}</p> : null}
        <FieldError message={error} />
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <SheetFieldLabel htmlFor={fieldId} required={field.required}>
        {fieldLabel}
      </SheetFieldLabel>
      {field.secret ? (
        <SensitiveInput
          id={fieldId}
          value={value}
          isSet={isSet}
          allowClear={!field.required}
          cleared={cleared}
          onToggleClear={() => onToggleClear(field.key)}
          disabled={disabled}
          invalid={Boolean(error)}
          placeholder={isSet && !cleared ? undefined : field.placeholder}
          onChange={(val) => onChange(field, val)}
        />
      ) : (
        <Input
          id={fieldId}
          type={field.numericRange ? "number" : field.url ? "url" : "text"}
          min={field.numericRange?.min}
          max={field.numericRange?.max}
          value={value}
          disabled={disabled}
          placeholder={field.placeholder}
          aria-invalid={Boolean(error) || undefined}
          className="font-mono text-xs tabular-nums"
          onChange={(e) => onChange(field, e.target.value)}
        />
      )}
      {fieldHint ? <p className="text-[12px] text-muted-foreground">{fieldHint}</p> : null}
      <FieldError message={error} />
    </div>
  );
}
