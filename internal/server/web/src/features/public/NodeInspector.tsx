import { useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatUptime, resolveNodeId, resolveNodeName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { NodeOverviewTab } from "./NodeOverviewTab";
import { NodeGpuTab, NodeStorageTab } from "./NodeStorageGpu";
import { ProbeLatencyChart } from "./ProbeLatencyChart";
import {
  formatOfflineDuration,
  formatShortOS,
  getNodeBadgeTags,
  resolveNodeRegionStamp,
  resolvePublicNodeStatus,
  type PublicInspectorTab,
} from "./public-helpers";

export interface NodeInspectorProps {
  node: NodeView | null;
  open: boolean;
  activeTab?: PublicInspectorTab;
  onTabChange?: (tab: PublicInspectorTab) => void;
  onOpenChange: (open: boolean) => void;
  nowSec: number;
}

function InspectorBody({
  node,
  nowSec,
  activeTab,
  onTabChange,
}: {
  node: NodeView;
  nowSec: number;
  activeTab?: PublicInspectorTab;
  onTabChange?: (tab: PublicInspectorTab) => void;
}) {
  const { locale, t } = useI18n();
  const hasProbes = (node.stats.network_tests?.length ?? 0) > 0;
  const hasGpu = (node.stats.gpu?.length ?? 0) > 0;
  const [internalTab, setInternalTab] = useState<PublicInspectorTab>(activeTab ?? "runtime");
  const tab = activeTab ?? internalTab;
  const effectiveTab =
    (tab === "latency" && !hasProbes) || (tab === "silicon" && !hasGpu) ? "runtime" : tab;

  const handleTabChange = (next: string) => {
    const typed = next as PublicInspectorTab;
    setInternalTab(typed);
    onTabChange?.(typed);
  };

  return (
    <Tabs
      value={effectiveTab}
      onValueChange={handleTabChange}
      className="flex min-h-0 flex-1 flex-col gap-0"
    >
      <div className="border-b border-border bg-card px-6">
        <TabsList
          variant="line"
          className="flex h-10 w-full justify-start gap-5 border-b-0 bg-transparent p-0"
        >
          <TabsTrigger
            value="runtime"
            className="px-1 text-[13px] font-medium after:bottom-0 after:h-[1.5px]"
          >
            <span className="truncate">{locale === "en-US" ? "Overview" : "概览"}</span>
          </TabsTrigger>
          {hasProbes ? (
            <TabsTrigger
              value="latency"
              className="px-1 text-[13px] font-medium after:bottom-0 after:h-[1.5px]"
            >
              <span className="truncate">{locale === "en-US" ? "Probes" : "探测"}</span>
            </TabsTrigger>
          ) : null}
          <TabsTrigger
            value="storage"
            className="px-1 text-[13px] font-medium after:bottom-0 after:h-[1.5px]"
          >
            <span className="truncate">{locale === "en-US" ? "Storage" : "存储"}</span>
          </TabsTrigger>
          {hasGpu ? (
            <TabsTrigger
              value="silicon"
              className="px-1 text-[13px] font-medium after:bottom-0 after:h-[1.5px]"
            >
              <span className="truncate">{t("public.card.gpu")}</span>
            </TabsTrigger>
          ) : null}
        </TabsList>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto bg-background">
        <div className="p-6">
          <TabsContent value="runtime" className="mt-0">
            <NodeOverviewTab node={node} nowSec={nowSec} />
          </TabsContent>
          {hasProbes ? (
            <TabsContent value="latency" className="mt-0">
              <ProbeLatencyChart node={node} />
            </TabsContent>
          ) : null}
          <TabsContent value="storage" className="mt-0">
            <NodeStorageTab node={node} />
          </TabsContent>
          {hasGpu ? (
            <TabsContent value="silicon" className="mt-0">
              <NodeGpuTab node={node} />
            </TabsContent>
          ) : null}
        </div>
      </div>
    </Tabs>
  );
}

export function NodeInspector({
  node,
  open,
  activeTab,
  onTabChange,
  onOpenChange,
  nowSec,
}: NodeInspectorProps) {
  const { locale, t } = useI18n();

  if (!node) return null;

  const isOnline = resolvePublicNodeStatus(node, nowSec) === "online";
  const name = resolveNodeName(node);
  const region = resolveNodeRegionStamp(node);
  const tags = getNodeBadgeTags(node);
  const shortOs = formatShortOS(node.stats.os);
  const uptimeText = isOnline
    ? formatUptime(node.stats.uptime_sec, locale)
    : `${locale === "en-US" ? "Offline" : "离线"} ${formatOfflineDuration(node, locale, nowSec)}`;

  const metaParts = [
    region.shortLoc,
    shortOs !== "—" ? shortOs : "",
    node.stats.arch || "",
    uptimeText,
  ].filter(Boolean);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="center"
        className="flex max-h-[min(86vh,780px)] flex-col gap-0 bg-background p-0 sm:max-w-[760px]"
      >
        <SheetHeader className="p-0 text-left">
          <div className="border-b border-border bg-card px-6 pt-5 pr-12 pb-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span
                  aria-label={isOnline ? t("common.online") : t("common.offline")}
                  className={cn(
                    "size-[7px] shrink-0 rounded-full",
                    isOnline ? "bg-[#297a3a] dark:bg-[#3dd68c]" : "bg-[#a8a8a8] dark:bg-[#525252]"
                  )}
                />
                <SheetTitle className="truncate text-[22px] leading-tight font-[450] tracking-[-0.03em] text-foreground">
                  {name}
                </SheetTitle>
              </div>

              <SheetDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                {metaParts.map((part, idx) => (
                  <span key={`${part}-${idx}`}>{part}</span>
                ))}
              </SheetDescription>

              {tags.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-[4px] border border-border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </SheetHeader>
        <InspectorBody
          key={resolveNodeId(node)}
          node={node}
          nowSec={nowSec}
          activeTab={activeTab}
          onTabChange={onTabChange}
        />
      </SheetContent>
    </Sheet>
  );
}
