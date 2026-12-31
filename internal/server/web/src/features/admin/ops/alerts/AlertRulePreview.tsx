import type { RefObject } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRulePreviewValue } from "@/lib/alert-rules";
import { useI18n } from "@/lib/i18n";
import type { AlertMetric, AlertRulePreviewItem } from "@/lib/types";
import { bi } from "../ops-shared";

export interface AlertRulePreviewProps {
  metric: AlertMetric;
  results: AlertRulePreviewItem[];
  containerRef: RefObject<HTMLDivElement | null>;
}

export function AlertRulePreview({ metric, results, containerRef }: AlertRulePreviewProps) {
  const { locale, t } = useI18n();
  const failCount = results.filter((x) => x.state === "fail").length;
  const passCount = results.filter((x) => x.state === "pass").length;
  const unknownCount = results.filter((x) => x.state === "unknown").length;

  return (
    <div ref={containerRef} className="border-t border-border pt-5">
      {results.length === 0 ? (
        <div className="rounded-[6px] bg-card px-4 py-3 text-[13px] text-muted-foreground shadow-[var(--geist-shadow-subtle-2)]">
          {bi(locale, "当前范围没有匹配的节点。", "No nodes match the configured scope.")}
        </div>
      ) : (
        <div className="overflow-hidden rounded-[6px] bg-card shadow-[var(--geist-shadow-subtle-2)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-foreground">
                {bi(locale, "模拟评估结果", "Dry-Run Preview")}
              </span>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {bi(
                  locale,
                  `${results.length} 台节点`,
                  `${results.length} ${results.length === 1 ? "node" : "nodes"}`
                )}
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
              {failCount > 0 ? (
                <span className="text-destructive">
                  {bi(locale, `命中 ${failCount}`, `${failCount} breach`)}
                </span>
              ) : null}
              <span className="text-[var(--ink-terminal)]">
                {bi(locale, `正常 ${passCount}`, `${passCount} pass`)}
              </span>
              {unknownCount > 0 ? (
                <span className="text-muted-foreground">
                  {bi(locale, `未知 ${unknownCount}`, `${unknownCount} n/a`)}
                </span>
              ) : null}
            </div>
          </div>

          <div className="max-h-56 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-b border-border bg-background/40 hover:bg-background/40">
                  <TableHead className="h-8 text-[11px] font-medium text-muted-foreground">
                    {bi(locale, "节点", "Node")}
                  </TableHead>
                  <TableHead className="h-8 text-[11px] font-medium text-muted-foreground">
                    {bi(locale, "当前值", "Value")}
                  </TableHead>
                  <TableHead className="h-8 text-right text-[11px] font-medium text-muted-foreground">
                    {bi(locale, "结果", "Verdict")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((item) => (
                  <TableRow key={item.node_id} className="border-b border-border last:border-b-0">
                    <TableCell className="py-2 text-xs text-foreground">
                      {item.name || item.node_id}
                    </TableCell>
                    <TableCell className="py-2 font-mono text-xs text-muted-foreground tabular-nums">
                      {formatRulePreviewValue(metric, item.value, locale)}
                    </TableCell>
                    <TableCell className="py-2 text-right">
                      {item.state === "fail" ? (
                        <span className="inline-flex h-5 items-center gap-1.5 rounded-[4px] bg-destructive/10 px-2 text-[11px] leading-none font-medium text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_28%,transparent)]">
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-destructive"
                          />
                          <span>{bi(locale, "告警", "Fail")}</span>
                        </span>
                      ) : item.state === "pass" ? (
                        <Badge variant="terminal">{bi(locale, "正常", "Pass")}</Badge>
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground">
                          {t("common.unknown")}
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  );
}
