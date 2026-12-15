import { Plus } from "lucide-react";
import { AnimatedNumber, CliOutputPanel, type CliLine } from "@/components/canvas";
import { BraunTickMeter } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/lib/i18n";
import type { GroupMove } from "@/lib/types";
import type { GroupUsageStats } from "./group-tree-utils";

export interface GroupsBlueprintSidebarProps {
  groupCount: number;
  tagCount: number;
  totalNodes: number;
  usageStats: GroupUsageStats;
  newGroupName: string;
  disabled: boolean;
  dirty?: boolean;
  pendingMoves: GroupMove[];
  onNewGroupNameChange: (value: string) => void;
  onAddGroup: () => void;
}

export function GroupsBlueprintSidebar({
  groupCount,
  tagCount,
  totalNodes,
  usageStats,
  newGroupName,
  disabled,
  dirty = false,
  pendingMoves,
  onNewGroupNameChange,
  onAddGroup,
}: GroupsBlueprintSidebarProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";
  const coveragePct = totalNodes > 0 ? (usageStats.assignedNodes / totalNodes) * 100 : 0;

  const migrationLines: CliLine[] = pendingMoves.slice(0, 5).map((move) => ({
    kind: "cmd",
    text: `${move.from} -> ${move.to}`,
  }));
  if (pendingMoves.length > 5) {
    migrationLines.push({
      kind: "meta",
      text: isEn
        ? `+${pendingMoves.length - 5} more migration(s)`
        : `+${pendingMoves.length - 5} 条更多迁移规则`,
    });
  }

  return (
    <aside className="space-y-4 lg:sticky lg:top-20">
      <div className="geist-card space-y-4 p-4">
        <div className="grid grid-cols-2 divide-x divide-border">
          <div className="space-y-0.5 pr-3">
            <div className="text-xs text-muted-foreground">
              {isEn ? "Groups" : "一级分组"}
            </div>
            <div className="font-heading text-[24px] leading-[1.15] font-[450] tracking-[-0.03em] text-foreground">
              <AnimatedNumber value={groupCount} />
            </div>
          </div>
          <div className="space-y-0.5 pl-4">
            <div className="text-xs text-muted-foreground">
              {isEn ? "Tags" : "二级标签"}
            </div>
            <div className="font-heading text-[24px] leading-[1.15] font-[450] tracking-[-0.03em] text-foreground">
              <AnimatedNumber value={tagCount} />
            </div>
          </div>
        </div>

        <div className="border-t border-border pt-3.5">
          <BraunTickMeter
            ticks={28}
            value={totalNodes > 0 ? coveragePct : null}
            tone="online"
            highLoadAt={101}
            warnAt={101}
            criticalAt={101}
            label={isEn ? "Node Coverage" : "节点覆盖率"}
            valueText={
              totalNodes > 0
                ? `${usageStats.assignedNodes}/${totalNodes} (${coveragePct.toFixed(0)}%)`
                : "--"
            }
            detail={
              usageStats.ungroupedNodes > 0
                ? isEn
                  ? `${usageStats.ungroupedNodes} ungrouped`
                  : `${usageStats.ungroupedNodes} 台未分组`
                : undefined
            }
            showPip={totalNodes > 0}
          />
        </div>
      </div>

      <div className="geist-card space-y-2.5 p-4">
        <Label htmlFor="new-root-group-input" className="text-xs font-normal text-muted-foreground">
          {isEn ? "Quick add group" : "快速新建分组"}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id="new-root-group-input"
            value={newGroupName}
            disabled={disabled}
            onChange={(e) => onNewGroupNameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onAddGroup();
              }
            }}
            placeholder={isEn ? "Group name…" : "输入分组名称，回车创建…"}
            className="h-8 text-[13px]"
          />
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={onAddGroup}
            className="h-8 shrink-0 gap-1"
          >
            <Plus className="size-3.5" />
            <span>{t("common.add")}</span>
          </Button>
        </div>
      </div>

      {dirty && pendingMoves.length > 0 ? (
        <CliOutputPanel
          title={isEn ? "Pending migrations" : "待提交归属迁移"}
          caption={`${pendingMoves.length}`}
          lines={migrationLines}
        />
      ) : null}
    </aside>
  );
}
