import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useI18n } from "@/lib/i18n";
import type { AdminLogEntry } from "@/lib/types";
import {
  LogLevelBadge,
  extractLogKeyValues,
  formatLogIsoTimestamp,
  formatLogTimestamp,
} from "./log-helpers";

export interface LogDetailSheetProps {
  entry: AdminLogEntry | null;
  copied: boolean;
  onClose: () => void;
  onCopyEntry: (entry: AdminLogEntry) => void;
}

export function LogDetailSheet({ entry, copied, onClose, onCopyEntry }: LogDetailSheetProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";
  const pairs = entry ? extractLogKeyValues(entry.message) : [];

  const isoTime = entry ? formatLogIsoTimestamp(entry) : "--";
  const localTime = entry ? formatLogTimestamp(entry, locale) : "--";

  return (
    <Sheet open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="center"
        className="flex max-h-[min(86vh,760px)] flex-col gap-0 bg-background p-0 sm:max-w-[660px]"
      >
        <SheetHeader className="gap-1.5 border-b border-border bg-card px-6 py-4">
          <div className="flex items-center gap-2.5 pr-8">
            <SheetTitle className="truncate font-heading text-[18px] leading-[1.2] font-[450] tracking-[-0.02em] text-foreground">
              {entry?.source || "server"}
            </SheetTitle>
            {entry ? <LogLevelBadge level={entry.level} locale={locale} /> : null}
          </div>
          {entry ? (
            <SheetDescription
              title={isoTime}
              className="flex flex-wrap items-center gap-x-3 font-mono text-xs text-muted-foreground tabular-nums"
            >
              <span>{localTime}</span>
              <span>#{entry.id}</span>
            </SheetDescription>
          ) : null}
        </SheetHeader>

        {entry ? (
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
            {pairs.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {isEn ? "Structured Fields" : "结构化字段"}
                </h3>
                <div className="geist-card divide-y divide-border overflow-hidden">
                  {pairs.map((pair, idx) => (
                    <div
                      key={`${pair.key}-${idx}`}
                      className="grid grid-cols-12 items-baseline gap-3 px-4 py-2.5 font-mono text-xs"
                    >
                      <span className="col-span-4 truncate text-muted-foreground">{pair.key}</span>
                      <span className="col-span-8 text-right break-all text-foreground tabular-nums">
                        {pair.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                {isEn ? "Message" : "日志正文"}
              </h3>
              <pre className="rounded-[6px] bg-card p-4 font-mono text-xs leading-[1.65] break-words whitespace-pre-wrap text-foreground shadow-[var(--geist-shadow-subtle-2)] select-text">
                {entry.message}
              </pre>
            </div>
          </div>
        ) : null}

        <SheetFooter className="flex-row items-center justify-end gap-2 border-t border-border bg-card px-6 py-3.5">
          {entry ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => onCopyEntry(entry)}
            >
              {copied ? (
                <Check aria-hidden="true" className="size-3.5 text-[var(--ink-terminal)]" />
              ) : (
                <Copy aria-hidden="true" className="size-3.5" />
              )}
              <span>{copied ? t("common.copied") : t("common.copy")}</span>
            </Button>
          ) : null}
          <Button type="button" size="sm" onClick={onClose}>
            {t("common.close")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
