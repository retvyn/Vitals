import type { ColumnDef } from "@tanstack/react-table";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatLocaleDateTime } from "@/lib/format";
import type { I18nKey } from "@/lib/i18n";
import type { AdminLogEntry, AdminLogLevel, Locale } from "@/lib/types";

export function formatLogTimestamp(entry: AdminLogEntry, locale: Locale): string {
  const formatted = formatLocaleDateTime(entry.timestamp, locale);
  return formatted === "—" ? entry.time || "--" : formatted;
}

export function formatLogIsoTimestamp(entry: AdminLogEntry): string {
  if (entry.time) return entry.time;
  const date = new Date(entry.timestamp * 1000);
  return Number.isNaN(date.getTime()) ? "--" : date.toISOString();
}

export function formatCompactLogTime(entry: AdminLogEntry): string {
  const date = new Date(entry.timestamp * 1000);
  if (Number.isNaN(date.getTime())) {
    return entry.time || "--";
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  const hms = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) {
    return hms;
  }
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${hms}`;
}

export function getLogLevelLabel(level: AdminLogLevel, locale: Locale): string {
  const isEn = locale === "en-US";
  switch (level) {
    case "all":
      return isEn ? "All" : "全部";
    case "info":
      return isEn ? "Info" : "信息";
    case "warning":
      return isEn ? "Warn" : "警告";
    case "error":
      return isEn ? "Error" : "错误";
    case "debug":
      return isEn ? "Debug" : "调试";
    case "silent":
      return isEn ? "Silent" : "静默";
  }
}

export function getLogLevelDotClass(level: Exclude<AdminLogLevel, "all">): string {
  switch (level) {
    case "error":
      return "bg-destructive";
    case "warning":
      return "bg-foreground/70";
    case "info":
      return "bg-[var(--ink-terminal)]";
    default:
      return "bg-muted-foreground";
  }
}

export function LogLevelBadge({
  level,
  locale = "en-US",
}: {
  level: AdminLogEntry["level"];
  locale?: Locale;
}) {
  const label = getLogLevelLabel(level, locale);
  if (level === "error") {
    return (
      <Badge variant="destructive" className="gap-1.5">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
        {label}
      </Badge>
    );
  }
  if (level === "warning") {
    return (
      <Badge variant="outline" className="gap-1.5 text-foreground">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-foreground/70" />
        {label}
      </Badge>
    );
  }
  if (level === "info") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-foreground">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--ink-terminal)]" />
        {label}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">{label}</span>;
}

const KV_PATTERN = /\b([A-Za-z_][\w.-]*)=("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\S+)/g;

export function extractLogKeyValues(message: string): Array<{ key: string; value: string }> {
  const pairs: Array<{ key: string; value: string }> = [];
  const regex = new RegExp(KV_PATTERN.source, "g");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(message)) !== null) {
    pairs.push({ key: match[1], value: match[2] });
  }
  return pairs;
}

export function renderHighlightedLogMessage(message: string): ReactNode {
  const regex = new RegExp(KV_PATTERN.source, "g");
  const segments: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(message)) !== null) {
    if (match.index > cursor) {
      segments.push(message.slice(cursor, match.index));
    }
    segments.push(
      <span
        key={`kv-${match.index}`}
        className="mx-0.5 inline-block rounded-[2px] bg-background px-1 py-px font-mono text-[11px] text-foreground tabular-nums shadow-[var(--geist-shadow-subtle-2)]"
      >
        <span className="text-muted-foreground">{match[1]}=</span>
        <span>{match[2]}</span>
      </span>
    );
    cursor = match.index + match[0].length;
  }
  if (cursor < message.length) {
    segments.push(message.slice(cursor));
  }
  return segments;
}

export function formatEntryForCopy(entry: AdminLogEntry, locale: Locale): string {
  return `${formatLogTimestamp(entry, locale)} [${entry.level.toUpperCase()}] ${entry.source || "server"}: ${entry.message}`;
}

export function buildLogColumns(
  locale: Locale,
  t: (key: I18nKey) => string
): ColumnDef<AdminLogEntry>[] {
  const isEn = locale === "en-US";
  return [
    {
      accessorKey: "timestamp",
      header: isEn ? "Time" : "时间",
      cell: ({ row }) => {
        const iso = formatLogIsoTimestamp(row.original);
        const compact = formatCompactLogTime(row.original);
        return (
          <time
            dateTime={iso}
            title={iso}
            className="font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums"
          >
            {compact}
          </time>
        );
      },
    },
    {
      accessorKey: "level",
      header: t("admin.logs.level"),
      cell: ({ row }) => <LogLevelBadge level={row.original.level} locale={locale} />,
    },
    {
      accessorKey: "source",
      header: isEn ? "Source" : "来源",
      cell: ({ row }) => (
        <span className="block max-w-[140px] truncate font-mono text-xs text-[var(--ink-secondary)]">
          {row.original.source || "server"}
        </span>
      ),
    },
    {
      accessorKey: "message",
      header: isEn ? "Message" : "消息",
      enableSorting: false,
      cell: ({ row }) => (
        <div
          className="max-w-[640px] truncate font-mono text-xs leading-relaxed text-foreground"
          title={row.original.message}
        >
          {renderHighlightedLogMessage(row.original.message)}
        </div>
      ),
    },
    {
      id: "open",
      header: () => <span className="sr-only">{isEn ? "Details" : "详情"}</span>,
      enableSorting: false,
      cell: () => (
        <ChevronRight
          aria-hidden="true"
          className="ml-auto size-3.5 text-muted-foreground/50 transition-colors group-hover/row:text-foreground"
        />
      ),
    },
  ];
}
