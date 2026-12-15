import { Search } from "lucide-react";
import { AnimatedNumber } from "@/components/canvas";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type ProbeProtocolFilter = "all" | "icmp" | "tcp";

export interface ProbesToolbarProps {
  protocolFilter: ProbeProtocolFilter;
  onProtocolFilterChange: (next: ProbeProtocolFilter) => void;
  totalCount: number;
  icmpCount: number;
  tcpCount: number;
  search: string;
  onSearchChange: (value: string) => void;
}

export function ProbesToolbar({
  protocolFilter,
  onProtocolFilterChange,
  totalCount,
  icmpCount,
  tcpCount,
  search,
  onSearchChange,
}: ProbesToolbarProps) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";

  const protocolTabs: ReadonlyArray<{
    key: ProbeProtocolFilter;
    label: string;
    count: number;
  }> = [
    { key: "all", label: isEn ? "All" : "全部", count: totalCount },
    { key: "icmp", label: "ICMP", count: icmpCount },
    { key: "tcp", label: "TCP", count: tcpCount },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="group"
        aria-label={isEn ? "Filter probes by protocol" : "按协议筛选探测目标"}
        className="inline-flex h-8 items-center gap-0.5 rounded-[6px] bg-secondary p-[2px] shadow-[var(--geist-shadow-subtle-2)]"
      >
        {protocolTabs.map((tab) => {
          const active = protocolFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              aria-pressed={active}
              onClick={() =>
                onProtocolFilterChange(active && tab.key !== "all" ? "all" : tab.key)
              }
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-normal transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                active
                  ? "bg-[#171717] text-white dark:bg-[#ededed] dark:text-[#0a0a0a]"
                  : "text-[var(--ink-secondary)] hover:text-foreground",
              )}
            >
              <span className={tab.key !== "all" ? "font-mono text-[11px]" : undefined}>
                {tab.label}
              </span>
              <span
                className={cn(
                  "font-mono text-[11px] tabular-nums",
                  active ? "text-white/75 dark:text-[#0a0a0a]/75" : "text-muted-foreground",
                )}
              >
                <AnimatedNumber value={tab.count} />
              </span>
            </button>
          );
        })}
      </div>

      <div className="relative min-w-[200px] flex-1 sm:w-60 sm:flex-none">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={isEn ? "Search probe name or host…" : "搜索探测名称或目标地址…"}
          className="h-8 pl-8 text-[13px]"
        />
      </div>
    </div>
  );
}
