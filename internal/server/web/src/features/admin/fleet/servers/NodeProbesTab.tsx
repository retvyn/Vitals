import { useMemo } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { MAX_TCP_INTERVAL } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView, TestCatalogItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  MAX_TESTS_PER_NODE,
  buildTestSelectionIntervalValue,
  defaultProbeInterval,
  isTCPProbe,
  type NodeFormState,
} from "./node-form-utils";

export interface NodeProbesTabProps {
  node: NodeView;
  form: NodeFormState;
  catalog: TestCatalogItem[];
  catalogLoaded: boolean;
  disabled: boolean;
  onPatch: <K extends keyof NodeFormState>(key: K, value: NodeFormState[K]) => void;
}

export function NodeProbesTab({
  node,
  form,
  catalog,
  catalogLoaded,
  disabled,
  onPatch,
}: NodeProbesTabProps) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";

  const scopedIds = useMemo(() => new Set(node.scoped_test_ids || []), [node.scoped_test_ids]);
  const originalManualIds = useMemo(
    () => new Set((node.test_selections || []).map((s) => s.test_id).filter(Boolean)),
    [node.test_selections],
  );
  const catalogById = useMemo(
    () => new Map(catalog.filter((item) => item.id).map((item) => [item.id!, item])),
    [catalog],
  );

  const inheritedItems = useMemo(
    () =>
      (node.scoped_test_ids || []).map((id) => ({
        id,
        item: catalogById.get(id),
      })),
    [catalogById, node.scoped_test_ids],
  );

  const toggleManualProbe = (item: TestCatalogItem, checked: boolean) => {
    const id = item.id || "";
    if (!id || disabled) return;
    if (checked && Object.keys(form.testSelections).length >= MAX_TESTS_PER_NODE) {
      toast.warning(
        isEn
          ? `A node can have at most ${MAX_TESTS_PER_NODE} manual probe assignments.`
          : `单个节点最多手动选择 ${MAX_TESTS_PER_NODE} 个探测项。`,
      );
      return;
    }
    const next = { ...form.testSelections };
    if (checked) next[id] = buildTestSelectionIntervalValue(item);
    else delete next[id];
    onPatch("testSelections", next);
  };

  const handleIntervalChange = (id: string, value: string) => {
    if (!id || disabled) return;
    const next = { ...form.testSelections };
    if (scopedIds.has(id) && value.trim() === "" && !originalManualIds.has(id)) {
      delete next[id];
    } else {
      next[id] = value;
    }
    onPatch("testSelections", next);
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor="node-default-test-interval" className="geist-eyebrow text-muted-foreground">
          {isEn ? "DEFAULT PROBE INTERVAL (SECONDS)" : "节点默认探测间隔（秒）"}
        </Label>
        <Input
          id="node-default-test-interval"
          type="number"
          min={0}
          max={MAX_TCP_INTERVAL}
          disabled={disabled}
          value={form.testIntervalSec}
          onChange={(e) => onPatch("testIntervalSec", e.target.value)}
          placeholder={isEn ? "0 = follow catalog / agent default" : "0 或留空则按探测项默认间隔"}
          className="font-mono tabular-nums"
        />
      </div>

      {inheritedItems.length > 0 ? (
        <div className="geist-card space-y-2.5 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="geist-eyebrow text-muted-foreground">
              {isEn ? "INHERITED CATALOG SCOPES (READ-ONLY)" : "来自探测目录自动下发（只读）"}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-foreground">
              {inheritedItems.length}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {inheritedItems.map(({ id, item }) => (
              <span
                key={id}
                className="inline-flex h-6 items-center gap-1.5 rounded-[2px] bg-background px-2 font-mono text-[11px] text-foreground shadow-[var(--geist-shadow-subtle-2)]"
              >
                <span>{item?.name || id}</span>
                {item ? (
                  <span className="text-[10px] tracking-[0.071em] uppercase text-muted-foreground">
                    {item.type}
                  </span>
                ) : null}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <Separator />

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="geist-eyebrow text-muted-foreground">
            {isEn ? "MANUAL PROBE SUBSCRIPTIONS & OVERRIDES" : "手动探测项分配与间隔覆盖"}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {Object.keys(form.testSelections).length} / {catalog.length}
          </span>
        </div>

        {!catalogLoaded ? (
          <p className="rounded-[6px] border border-dashed border-border bg-card p-4 text-xs text-muted-foreground">
            {isEn
              ? "Settings are not loaded yet. Saving will preserve existing node probes unchanged."
              : "设置数据未加载，保存不会改动本节点已下发的探测项。"}
          </p>
        ) : catalog.length === 0 ? (
          <p className="rounded-[6px] border border-dashed border-border bg-card p-4 text-xs text-muted-foreground">
            {isEn
              ? "No probes configured in catalog yet. Add targets on the Probes page."
              : "暂无全局探测目标，请先在「探测设置」页添加探测目标。"}
          </p>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-[6px] bg-card shadow-[var(--geist-shadow-subtle)]">
            {catalog.map((item) => {
              const id = item.id || "";
              const manualActive = Boolean(
                id && Object.prototype.hasOwnProperty.call(form.testSelections, id),
              );
              const inherited = Boolean(id && scopedIds.has(id));
              const scopedOnly = inherited && !manualActive;
              const isTcp = isTCPProbe(item);
              const defInterval = defaultProbeInterval(item);
              const endpoint = isTcp && item.port ? `${item.host}:${item.port}` : item.host;

              return (
                <div
                  key={id || endpoint}
                  className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-background/60"
                >
                  <Checkbox
                    id={`node-probe-${id}`}
                    checked={manualActive || inherited}
                    disabled={!id || disabled || scopedOnly}
                    onCheckedChange={(checked) => toggleManualProbe(item, Boolean(checked))}
                  />
                  <label
                    htmlFor={`node-probe-${id}`}
                    className={cn(
                      "min-w-0 flex-1 cursor-pointer",
                      (disabled || scopedOnly) && "cursor-default",
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-[450] text-foreground">
                        {item.name || item.host}
                      </span>
                      <span
                        className={cn(
                          "inline-flex h-4 items-center rounded-[2px] px-1 font-mono text-[9px] tracking-[0.071em] uppercase",
                          isTcp
                            ? "bg-[#171717] text-white dark:bg-[#ededed] dark:text-[#0a0a0a]"
                            : "bg-background text-foreground shadow-[var(--geist-shadow-subtle-2)]",
                        )}
                      >
                        {isTcp ? "TCP" : "ICMP"}
                      </span>
                      {scopedOnly ? (
                        <span className="inline-flex h-4 items-center rounded-[2px] border border-dashed border-border px-1 font-mono text-[9px] tracking-[0.071em] uppercase text-muted-foreground">
                          {isEn ? "SCOPED" : "范围下发"}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {endpoint}
                    </div>
                  </label>

                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      max={MAX_TCP_INTERVAL}
                      disabled={(!manualActive && !inherited) || !id || disabled}
                      value={manualActive ? form.testSelections[id] ?? "" : ""}
                      onChange={(e) => handleIntervalChange(id, e.target.value)}
                      placeholder={
                        defInterval > 0 ? `${defInterval}s` : isEn ? "Cont." : "持续"
                      }
                      aria-label={isEn ? `${item.name} interval` : `${item.name} 探测间隔`}
                      className="h-7 w-20 text-center font-mono text-xs tabular-nums"
                    />
                    <span className="font-mono text-[11px] text-muted-foreground">s</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
