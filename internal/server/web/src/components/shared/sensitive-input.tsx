import { useState } from "react";
import { Eye, EyeOff, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface SensitiveInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  isSet?: boolean;
  cleared?: boolean;
  onToggleClear?: () => void;
  allowClear?: boolean;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  autoComplete?: string;
}

export function SensitiveInput({
  id,
  value,
  onChange,
  isSet = false,
  cleared = false,
  onToggleClear,
  allowClear = false,
  placeholder,
  disabled = false,
  invalid = false,
  className,
  autoComplete = "new-password",
}: SensitiveInputProps) {
  const { t } = useI18n();
  const [revealed, setRevealed] = useState(false);

  const showClearAction = allowClear && isSet && Boolean(onToggleClear);
  const resolvedPlaceholder =
    placeholder ??
    (isSet && !cleared ? t("shared.secret.placeholderSet") : t("shared.secret.placeholderUnset"));

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Input
            id={id}
            type={revealed ? "text" : "password"}
            value={cleared ? "" : value}
            onChange={(e) => onChange(e.target.value)}
            disabled={disabled || cleared}
            aria-invalid={invalid || undefined}
            autoComplete={autoComplete}
            placeholder={resolvedPlaceholder}
            className="pr-9 font-mono text-xs"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={disabled || cleared}
            onClick={() => setRevealed((prev) => !prev)}
            aria-label={revealed ? t("shared.secret.hide") : t("shared.secret.show")}
            className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          </Button>
        </div>

        {showClearAction ? (
          <Button
            type="button"
            variant={cleared ? "secondary" : "outline"}
            size="sm"
            disabled={disabled}
            onClick={onToggleClear}
            className="shrink-0 gap-1 text-xs"
          >
            {cleared ? (
              <>
                <RotateCcw className="size-3.5" />
                <span>{t("shared.secret.undoClear")}</span>
              </>
            ) : (
              <>
                <Trash2 className="size-3.5" />
                <span>{t("shared.secret.clear")}</span>
              </>
            )}
          </Button>
        ) : null}
      </div>

      {isSet || cleared ? (
        <div className="flex items-center gap-1.5">
          {cleared ? (
            <Badge variant="destructive" className="text-[11px] font-normal">
              {t("shared.secret.pendingClear")}
            </Badge>
          ) : isSet ? (
            <Badge variant="secondary" className="text-[11px] font-normal">
              {t("shared.secret.configured")}
            </Badge>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
