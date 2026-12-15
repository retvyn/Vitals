import { useState } from "react";
import { AlertCircle, Loader2, Save, Undo2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface SaveBarProps {
  dirty: boolean;
  saving?: boolean;
  disabled?: boolean;
  errorCount?: number;
  message?: string;
  saveLabel?: string;
  discardLabel?: string;
  onSave: () => void | Promise<void>;
  onDiscard: () => void;
  className?: string;
}

export function SaveBar({
  dirty,
  saving = false,
  disabled = false,
  errorCount = 0,
  message,
  saveLabel,
  discardLabel,
  onSave,
  onDiscard,
  className,
}: SaveBarProps) {
  const { t } = useI18n();
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!dirty && !saving) return null;

  return (
    <>
      <div
        role="region"
        aria-live="polite"
        className={cn(
          "geist-card-inverted sticky bottom-4 z-30 mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5",
          className,
        )}
      >
        <div className="flex items-center gap-2.5 text-sm">
          <span
            aria-hidden="true"
            className={cn(
              "font-mono text-[11px] leading-none",
              errorCount > 0
                ? "text-[#ff4d6a] dark:text-[#d91b38]"
                : "text-[#3dd68c] dark:text-[#297a3a]",
            )}
          >
            ▲
          </span>
          <span className="font-mono text-xs tracking-[0.04em] uppercase">
            {message || t("common.unsavedChanges")}
          </span>
          {errorCount > 0 ? (
            <span className="inline-flex items-center gap-1 font-mono text-xs text-[#ff4d6a] dark:text-[#d91b38]">
              <AlertCircle className="size-3.5" />
              <span className="tabular-nums">{errorCount}</span>
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => setConfirmOpen(true)}
            className="gap-1.5 border border-white/20 text-white/85 hover:bg-white/10 hover:text-white dark:border-black/20 dark:text-black/80 dark:hover:bg-black/10 dark:hover:text-black"
          >
            <Undo2 className="size-3.5" />
            <span>{discardLabel || t("common.discard")}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || disabled}
            onClick={() => {
              void onSave();
            }}
            className="gap-1.5 bg-white text-[#171717] hover:bg-white/90 dark:bg-[#0a0a0a] dark:text-[#ededed] dark:hover:bg-[#0a0a0a]/90"
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
            <span>{saving ? t("common.saving") : saveLabel || t("common.save")}</span>
          </Button>
        </div>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("common.discardTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("common.discardDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmOpen(false);
                onDiscard();
              }}
            >
              {discardLabel || t("common.discard")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
