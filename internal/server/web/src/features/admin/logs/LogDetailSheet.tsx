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

export function LogDetailSheet({
  entry,
  copied,
  onClose,
  onCopyEntry,
}: LogDetailSheetProps) {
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
        <SheetHeader className="gap-2 border-b border-border bg-card px-6 py-5">
          <div className="flex items-center gap-2.5 pr-8">
            <SheetTitle className="truncate font-heading text-[18px] leading-[1.2] font-[450] tracking-[-0.02em] text-foreground">
              {entry?.source || "server"}
            </SheetTitle>
            {entry ? <LogLevelBadge level={entry.level} /> : null}
          </div>
          {entry ? (
            <SheetDescription className="font-mono text-xs text-muted-foreground tabular-nums">
              {localTime} · #{entry.id}
            </SheetDescription>
          ) : null}
        </SheetHeader>

        {entry ? (
          <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-6">
            <div className="geist-card grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              <div className="space-y-1 p-4">
                <div className="text-[11px] text-muted-foreground">
                  {isEn ? "ISO-8601 Timestamp" : "ISO-8601 时间戳"}
                </div>
                <div className="break-all font-mono text-xs text-foreground tabular-nums">
                  {isoTime}
                </div>
              </div>
              <div className="space-y-1 p-4">
                <div className="text-[11px] text-muted-foreground">
                  {isEn ? "Source / Sequence" : "来源模块 / 序号"}
                </div>
                <div className="font-mono text-xs text-foreground tabular-nums">
                  {entry.source || "server"} · #{entry.id}
                </div>
              </div>
            </div>

            {pairs.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[12px] font-medium text-muted-foreground">
                    {isEn ? "Structured Fields" : "结构化字段"}
                  </h3>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {pairs.length}
                  </span>
                </div>
                <div className="geist-card divide-y divide-border overflow-hidden">
                  {pairs.map((pair, idx) => (
                    <div
                      key={`${pair.key}-${idx}`}
                      className="grid grid-cols-12 items-baseline gap-3 px-4 py-2.5 font-mono text-xs"
                    >
                      <span className="col-span-4 truncate text-muted-foreground">{pair.key}</span>
                      <span className="col-span-8 break-all text-right text-foreground tabular-nums">
                        {pair.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-2">
              <h3 className="text-[12px] font-medium text-muted-foreground">
                {isEn ? "Message" : "原始日志正文"}
              </h3>
              <pre className="select-text whitespace-pre-wrap break-words rounded-[6px] bg-card p-4 font-mono text-xs leading-[1.65] text-foreground shadow-[var(--geist-shadow-subtle-2)]">
                {entry.message}
              </pre>
            </div>
          </div>
        ) : null}

        <SheetFooter className="flex-row items-center justify-between gap-2 border-t border-border bg-card px-6 py-4">
          <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">
            {entry ? `#${entry.id}` : ""}
          </span>
          <div className="ml-auto flex items-center gap-2">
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
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
