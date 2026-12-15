import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { TriangleMark } from "@/components/canvas";
import {
  DEFAULT_SITE_ICON,
  VITALS_GITHUB_URL,
  normalizePublicIconURL,
  resolveNodeId,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { useMonitorSocket } from "@/lib/ws";
import { FleetConstellationView } from "./FleetConstellationView";
import { FleetToolbar } from "./FleetToolbar";
import { NodeCardGrid } from "./NodeCardGrid";
import { NodeCompactTable } from "./NodeCompactTable";
import { NodeInspector } from "./NodeInspector";
import {
  appendTelemetryBuffers,
  buildGroupTabs,
  computeFleetMetrics,
  DEFAULT_GROUP,
  filterNodesByGroupSelection,
  filterPublicNodesBySearch,
  getVisiblePublicNodes,
  readPublicUrlState,
  readStoredViewMode,
  REGION_GROUP,
  resolvePublicNodeStatus,
  sortPublicNodesDefault,
  splitGroupSelection,
  UNCONFIGURED_CHILD,
  writePublicUrlState,
  writeStoredViewMode,
  type PublicStatusFilter,
  type PublicUrlState,
  type PublicViewMode,
  type TelemetryRingBuffers,
} from "./public-helpers";
import { PublicHeroCanvas } from "./PublicHeroCanvas";
import {
  PublicBackgroundBackdrop,
  PublicConnectionAlert,
  PublicTopbar,
} from "./PublicTopbar";

const STAGE_SPRING = { type: "spring", stiffness: 440, damping: 36 } as const;

export function PublicMonitorApp() {
  const { locale } = useI18n();
  const {
    snapshot,
    nodes,
    status: socketStatus,
    statusDetail,
    lastUpdatedAt,
    reconnect,
  } = useMonitorSocket({ scope: "public" });

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [urlState, setUrlState] = useState<PublicUrlState>(() => readPublicUrlState());
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<PublicViewMode>(() => readStoredViewMode());
  const [clockSec, setClockSec] = useState(() => Math.floor(Date.now() / 1000));
  const [ringBuffers, setRingBuffers] = useState<TelemetryRingBuffers>({
    fleetThroughput: [],
    nodeCpu: {},
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockSec(Math.floor(Date.now() / 1000));
    }, 10_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setUrlState(readPublicUrlState());
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const title =
      String(snapshot?.settings?.site_title || snapshot?.settings?.home_title || "").trim() ||
      "Vitals";
    document.title = title;

    const iconUrl = normalizePublicIconURL(snapshot?.settings?.site_icon) || DEFAULT_SITE_ICON;
    let existing = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!existing) {
      existing = document.createElement("link");
      existing.rel = "icon";
      existing.type = "image/svg+xml";
      document.head.appendChild(existing);
    }
    if (existing.href !== iconUrl) {
      existing.href = iconUrl;
    }
  }, [snapshot?.settings?.site_title, snapshot?.settings?.home_title, snapshot?.settings?.site_icon]);

  const visibleNodes = useMemo(() => getVisiblePublicNodes(nodes), [nodes]);

  useEffect(() => {
    if (!snapshot || visibleNodes.length === 0) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const now = Math.max(Math.floor(Date.now() / 1000), Number(snapshot.generated_at || 0));
      setRingBuffers((prev) => appendTelemetryBuffers(prev, visibleNodes, now));
    });
    return () => {
      cancelled = true;
    };
  }, [snapshot, lastUpdatedAt, visibleNodes]);

  const updateUrlState = useCallback(
    (patch: Partial<PublicUrlState>, historyMode: "push" | "replace" = "push") => {
      setUrlState((prev) => {
        const next: PublicUrlState = { ...prev, ...patch };
        writePublicUrlState(next, historyMode);
        return next;
      });
    },
    [],
  );

  const handleViewModeChange = useCallback((nextMode: PublicViewMode) => {
    setViewMode(nextMode);
    writeStoredViewMode(nextMode);
  }, []);

  const handleSelectGroup = useCallback(
    (nextGroup: string) => {
      updateUrlState({ group: nextGroup || DEFAULT_GROUP }, "push");
    },
    [updateUrlState],
  );

  const handleStatusFilterChange = useCallback(
    (nextStatus: PublicStatusFilter) => {
      updateUrlState({ status: nextStatus }, "push");
    },
    [updateUrlState],
  );

  const handleSelectNode = useCallback(
    (node: NodeView) => {
      const id = resolveNodeId(node);
      if (!id) return;
      updateUrlState({ node: id }, "push");
    },
    [updateUrlState],
  );

  const handleInspectorOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        updateUrlState({ node: "" }, "push");
      }
    },
    [updateUrlState],
  );

  const handleResetFilters = useCallback(() => {
    setSearchQuery("");
    updateUrlState({ group: DEFAULT_GROUP, status: "all" }, "push");
  }, [updateUrlState]);

  const handleFocusSearch = useCallback(() => {
    const input = searchInputRef.current;
    if (!input) return;
    input.scrollIntoView({ behavior: "smooth", block: "center" });
    input.focus({ preventScroll: true });
    input.select();
  }, []);

  const effectiveNowSec = Math.max(clockSec, Number(snapshot?.generated_at || 0));

  const groupTabs = useMemo(
    () => buildGroupTabs(visibleNodes, snapshot, locale),
    [visibleNodes, snapshot, locale],
  );

  const hasRegionTab = useMemo(
    () => groupTabs.some((tab) => tab.id === REGION_GROUP),
    [groupTabs],
  );

  const effectiveGroup = useMemo(() => {
    const { parentGroup } = splitGroupSelection(urlState.group);
    if (!hasRegionTab && parentGroup === REGION_GROUP) {
      return DEFAULT_GROUP;
    }
    return urlState.group || DEFAULT_GROUP;
  }, [hasRegionTab, urlState.group]);

  const selectedRegionCode = useMemo(() => {
    const { parentGroup, childValue } = splitGroupSelection(effectiveGroup);
    if (parentGroup === REGION_GROUP && childValue && childValue !== UNCONFIGURED_CHILD) {
      return childValue.toUpperCase();
    }
    return null;
  }, [effectiveGroup]);

  const groupFilteredNodes = useMemo(
    () => filterNodesByGroupSelection(visibleNodes, effectiveGroup),
    [visibleNodes, effectiveGroup],
  );

  const kpiMetrics = useMemo(
    () => computeFleetMetrics(groupFilteredNodes, effectiveNowSec),
    [groupFilteredNodes, effectiveNowSec],
  );

  const statusFilteredNodes = useMemo(() => {
    if (urlState.status === "all") return groupFilteredNodes;
    return groupFilteredNodes.filter(
      (node) => resolvePublicNodeStatus(node, effectiveNowSec) === urlState.status,
    );
  }, [groupFilteredNodes, urlState.status, effectiveNowSec]);

  const displayNodes = useMemo(() => {
    const searched = filterPublicNodesBySearch(statusFilteredNodes, searchQuery);
    return sortPublicNodesDefault(searched, effectiveNowSec);
  }, [statusFilteredNodes, searchQuery, effectiveNowSec]);

  const inspectedNode = useMemo(() => {
    if (!urlState.node) return null;
    return (
      visibleNodes.find(
        (item) => resolveNodeId(item) === urlState.node || item.server_id === urlState.node,
      ) ?? null
    );
  }, [visibleNodes, urlState.node]);

  const initialLoading = !snapshot && socketStatus === "connecting";
  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    urlState.status !== "all" ||
    effectiveGroup !== DEFAULT_GROUP;

  const emptyProps = {
    hasSnapshot: Boolean(snapshot),
    totalVisibleNodes: visibleNodes.length,
    selectedGroup: effectiveGroup,
    statusFilter: urlState.status,
    searchQuery,
    socketStatus,
    statusDetail,
    onReconnect: reconnect,
    onResetFilters: handleResetFilters,
    onResetGroup: () => handleSelectGroup(DEFAULT_GROUP),
    onResetStatus: () => handleStatusFilterChange("all"),
  };

  const heroGlobeNodes = groupFilteredNodes.length > 0 ? groupFilteredNodes : visibleNodes;

  return (
    <div className="relative flex min-h-screen flex-col bg-background text-foreground">
      <PublicBackgroundBackdrop imageUrl={snapshot?.settings?.site_background_image} />

      <PublicTopbar
        settings={snapshot?.settings}
        onBrandClick={() => handleSelectGroup(DEFAULT_GROUP)}
        onFocusSearch={handleFocusSearch}
      />

      <PublicConnectionAlert
        socketStatus={socketStatus}
        statusDetail={statusDetail}
        onReconnect={reconnect}
      />

      <PublicHeroCanvas
        metrics={kpiMetrics}
        globeNodes={heroGlobeNodes}
        selectedNodeId={urlState.node || null}
        selectedRegion={selectedRegionCode}
        onSelectNode={handleSelectNode}
        fleetThroughputHistory={ringBuffers.fleetThroughput}
        loading={initialLoading}
      />

      <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-6 px-4 pb-16 sm:px-6 lg:px-8">
        <FleetToolbar
          groupTabs={groupTabs}
          selectedGroup={effectiveGroup}
          onSelectGroup={handleSelectGroup}
          statusFilter={urlState.status}
          onStatusFilterChange={handleStatusFilterChange}
          offlineCount={kpiMetrics.offline}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchInputRef={searchInputRef}
          viewMode={viewMode}
          onViewModeChange={handleViewModeChange}
          visibleCount={displayNodes.length}
          groupTotalCount={groupFilteredNodes.length}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={handleResetFilters}
        />

        <motion.div
          key={viewMode}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={STAGE_SPRING}
        >
          {viewMode === "specimen" ? (
            <NodeCardGrid
              nodes={displayNodes}
              nowSec={effectiveNowSec}
              loading={initialLoading}
              nodeCpuHistory={ringBuffers.nodeCpu}
              onSelectNode={handleSelectNode}
              emptyProps={emptyProps}
            />
          ) : viewMode === "ledger" ? (
            <NodeCompactTable
              nodes={displayNodes}
              nowSec={effectiveNowSec}
              loading={initialLoading}
              onSelectNode={handleSelectNode}
              emptyProps={emptyProps}
            />
          ) : (
            <FleetConstellationView
              nodes={displayNodes}
              nowSec={effectiveNowSec}
              loading={initialLoading}
              selectedNodeId={urlState.node || null}
              onSelectNode={handleSelectNode}
              emptyProps={emptyProps}
            />
          )}
        </motion.div>
      </main>

      <footer className="border-t border-border py-6">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-4 font-mono text-[11px] text-muted-foreground sm:px-6 lg:px-8">
          <a
            href={VITALS_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-[4px] text-foreground transition-opacity hover:underline hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <TriangleMark size={15} />
            <span>Vitals</span>
          </a>
          <span className="tabular-nums">© 2025–2026</span>
        </div>
      </footer>

      <NodeInspector
        node={inspectedNode}
        open={Boolean(inspectedNode)}
        onOpenChange={handleInspectorOpenChange}
        nowSec={effectiveNowSec}
      />
    </div>
  );
}
