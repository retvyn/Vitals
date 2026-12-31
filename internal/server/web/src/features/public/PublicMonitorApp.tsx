import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { TriangleMark } from "@/components/canvas/Primitives";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DEFAULT_SITE_ICON,
  VITALS_GITHUB_URL,
  normalizePublicIconURL,
  resolveNodeId,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView, Snapshot } from "@/lib/types";
import { useMonitorSocket } from "@/lib/ws";
import { FleetToolbar } from "./FleetToolbar";
import { NodeCardGrid } from "./NodeCardGrid";
import {
  appendFleetThroughputRate,
  appendFleetThroughputRing,
  buildGroupTabs,
  computeFleetMetrics,
  DEFAULT_GROUP,
  filterNodesByGroupSelection,
  filterPublicNodesBySearch,
  fleetSummaryToMetrics,
  readPublicUrlState,
  readStoredViewMode,
  REGION_GROUP,
  resolvePublicNodeStatus,
  seedFleetThroughputSamples,
  seedFleetThroughputSamplesFromRate,
  sortPublicNodesDefault,
  splitGroupSelection,
  UNCONFIGURED_CHILD,
  writePublicUrlState,
  writeStoredViewMode,
  type FleetThroughputRing,
  type PublicInspectorTab,
  type PublicStatusFilter,
  type PublicUrlState,
  type PublicViewMode,
} from "./public-helpers";
import { PublicHeroCanvas } from "./PublicHeroCanvas";
import { PublicBackgroundBackdrop, PublicConnectionAlert, PublicTopbar } from "./PublicTopbar";

const NodeCompactTable = lazy(() =>
  import("./NodeCompactTable").then((m) => ({ default: m.NodeCompactTable }))
);
const FleetConstellationView = lazy(() =>
  import("./FleetConstellationView").then((m) => ({ default: m.FleetConstellationView }))
);
const NodeInspector = lazy(() =>
  import("./NodeInspector").then((m) => ({ default: m.NodeInspector }))
);

function ViewModeFallback({ mode }: { mode: Exclude<PublicViewMode, "specimen"> }) {
  if (mode === "constellation") {
    return (
      <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
        <Skeleton className="h-[460px] w-full rounded-[6px] lg:col-span-8" />
        <Skeleton className="h-[460px] w-full rounded-[6px] lg:col-span-4" />
      </div>
    );
  }
  return <Skeleton className="h-[360px] w-full rounded-[6px]" />;
}

export function PublicMonitorApp() {
  const { locale, applyDefaultLocale } = useI18n();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [urlState, setUrlState] = useState<PublicUrlState>(() => readPublicUrlState());
  const [searchQuery, setSearchQuery] = useState(() => readPublicUrlState().q || "");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [viewMode, setViewMode] = useState<PublicViewMode>(
    () => readPublicUrlState().view ?? readStoredViewMode()
  );
  const [clockSec, setClockSec] = useState(() => Math.floor(Date.now() / 1000));
  const [fleetRing, setFleetRing] = useState<FleetThroughputRing>({ samples: [] });

  const handleSocketSnapshot = (next: Snapshot) => {
    const nextNodes = next.nodes ?? [];
    const summary = next.fleet_summary;
    if (nextNodes.length === 0 && (!summary || summary.total <= 0)) {
      setFleetRing((prev) => (prev.samples.length === 0 ? prev : { samples: [] }));
      return;
    }
    const now = Math.max(Math.floor(Date.now() / 1000), Number(next.generated_at || 0));
    const rawGroup = urlState.group || DEFAULT_GROUP;
    const { parentGroup } = splitGroupSelection(rawGroup);
    let groupKey = rawGroup;
    if (parentGroup === REGION_GROUP) {
      const hasRegions = buildGroupTabs(nextNodes, next, locale).some(
        (tab) => tab.id === REGION_GROUP
      );
      if (!hasRegions) groupKey = DEFAULT_GROUP;
    }
    if (groupKey === DEFAULT_GROUP || groupKey === REGION_GROUP) {
      if (summary) {
        const totalRate =
          Math.max(0, Number(summary.tx_bytes_per_sec || 0)) +
          Math.max(0, Number(summary.rx_bytes_per_sec || 0));
        setFleetRing((prev) =>
          appendFleetThroughputRate(prev, totalRate, summary.total, now, groupKey, 2)
        );
        return;
      }
      setFleetRing((prev) => appendFleetThroughputRing(prev, nextNodes, now, groupKey, 2));
      return;
    }
    const scopedNodes = filterNodesByGroupSelection(nextNodes, groupKey);
    setFleetRing((prev) => appendFleetThroughputRing(prev, scopedNodes, now, groupKey, 2));
  };

  const {
    snapshot,
    nodes,
    status: socketStatus,
    statusDetail,
    reconnect,
  } = useMonitorSocket({ scope: "public", onSnapshot: handleSocketSnapshot });

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockSec(Math.floor(Date.now() / 1000));
    }, 10_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = readPublicUrlState();
      setUrlState(next);
      setSearchQuery(next.q || "");
      if (next.view) setViewMode(next.view);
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
  }, [
    snapshot?.settings?.site_title,
    snapshot?.settings?.home_title,
    snapshot?.settings?.site_icon,
  ]);

  useEffect(() => {
    applyDefaultLocale(snapshot?.settings?.locale);
  }, [snapshot?.settings?.locale, applyDefaultLocale]);

  const updateUrlState = useCallback(
    (patch: Partial<PublicUrlState>, historyMode: "push" | "replace" = "push") => {
      setUrlState((prev) => {
        const next: PublicUrlState = { ...prev, ...patch };
        writePublicUrlState(next, historyMode);
        return next;
      });
    },
    []
  );

  const handleViewModeChange = useCallback(
    (nextMode: PublicViewMode) => {
      setViewMode(nextMode);
      writeStoredViewMode(nextMode);
      updateUrlState({ view: nextMode }, "replace");
    },
    [updateUrlState]
  );

  const handleSearchChange = useCallback(
    (nextQuery: string) => {
      setSearchQuery(nextQuery);
      updateUrlState({ q: nextQuery.trim() || undefined }, "replace");
    },
    [updateUrlState]
  );

  const handleSelectGroup = useCallback(
    (nextGroup: string) => {
      updateUrlState({ group: nextGroup || DEFAULT_GROUP }, "push");
    },
    [updateUrlState]
  );

  const handleResetGroup = useCallback(() => {
    handleSelectGroup(DEFAULT_GROUP);
  }, [handleSelectGroup]);

  const handleStatusFilterChange = useCallback(
    (nextStatus: PublicStatusFilter) => {
      updateUrlState({ status: nextStatus }, "push");
    },
    [updateUrlState]
  );

  const handleResetStatus = useCallback(() => {
    handleStatusFilterChange("all");
  }, [handleStatusFilterChange]);

  const handleSelectNode = useCallback(
    (node: NodeView) => {
      const id = resolveNodeId(node);
      if (!id) return;
      updateUrlState({ node: id, tab: undefined }, "push");
    },
    [updateUrlState]
  );

  const handleInspectorOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        updateUrlState({ node: "", tab: undefined }, "push");
      }
    },
    [updateUrlState]
  );

  const handleInspectorTabChange = useCallback(
    (nextTab: PublicInspectorTab) => {
      updateUrlState({ tab: nextTab === "runtime" ? undefined : nextTab }, "replace");
    },
    [updateUrlState]
  );

  const handleResetFilters = useCallback(() => {
    setSearchQuery("");
    updateUrlState({ group: DEFAULT_GROUP, status: "all", q: undefined }, "push");
  }, [updateUrlState]);

  const handleFocusSearch = useCallback(() => {
    const input = searchInputRef.current;
    if (!input) return;
    input.scrollIntoView({ behavior: "smooth", block: "center" });
    input.focus({ preventScroll: true });
    input.select();
  }, []);

  const effectiveNowSec = Math.max(clockSec, Number(snapshot?.generated_at || 0));
  const coarseNowSec = Math.floor(effectiveNowSec / 15) * 15;

  const groupTabs = useMemo(
    () => buildGroupTabs(nodes, snapshot, locale),
    [nodes, snapshot, locale]
  );

  const hasRegionTab = useMemo(() => groupTabs.some((tab) => tab.id === REGION_GROUP), [groupTabs]);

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
    () => filterNodesByGroupSelection(nodes, effectiveGroup),
    [nodes, effectiveGroup]
  );

  const isGlobalHeroScope = effectiveGroup === DEFAULT_GROUP || effectiveGroup === REGION_GROUP;
  const fleetSummary = snapshot?.fleet_summary;

  const fleetThroughputHistory = useMemo(() => {
    if (fleetRing.groupKey === effectiveGroup && fleetRing.samples.length > 0) {
      return fleetRing.samples;
    }
    if (isGlobalHeroScope && fleetSummary) {
      const totalRate =
        Math.max(0, Number(fleetSummary.tx_bytes_per_sec || 0)) +
        Math.max(0, Number(fleetSummary.rx_bytes_per_sec || 0));
      return seedFleetThroughputSamplesFromRate(totalRate, fleetSummary.total);
    }
    const seedNodes = isGlobalHeroScope ? nodes : groupFilteredNodes;
    return seedFleetThroughputSamples(seedNodes, effectiveNowSec);
  }, [
    fleetRing,
    effectiveGroup,
    isGlobalHeroScope,
    fleetSummary,
    nodes,
    groupFilteredNodes,
    effectiveNowSec,
  ]);

  const groupMetrics = useMemo(
    () => computeFleetMetrics(groupFilteredNodes, effectiveNowSec),
    [groupFilteredNodes, effectiveNowSec]
  );

  const heroMetrics = useMemo(() => {
    if (!isGlobalHeroScope) return groupMetrics;
    if (fleetSummary) {
      return fleetSummaryToMetrics(fleetSummary, nodes, effectiveNowSec);
    }
    return computeFleetMetrics(nodes, effectiveNowSec);
  }, [isGlobalHeroScope, groupMetrics, fleetSummary, nodes, effectiveNowSec]);

  const statusFilteredNodes = useMemo(() => {
    if (urlState.status === "all") return groupFilteredNodes;
    return groupFilteredNodes.filter(
      (node) => resolvePublicNodeStatus(node, effectiveNowSec) === urlState.status
    );
  }, [groupFilteredNodes, urlState.status, effectiveNowSec]);

  const displayNodes = useMemo(() => {
    const searched = filterPublicNodesBySearch(statusFilteredNodes, deferredSearchQuery);
    return sortPublicNodesDefault(searched, effectiveNowSec);
  }, [statusFilteredNodes, deferredSearchQuery, effectiveNowSec]);

  const inspectedNode = useMemo(() => {
    if (!urlState.node) return null;
    return (
      nodes.find(
        (item) => resolveNodeId(item) === urlState.node || item.server_id === urlState.node
      ) ?? null
    );
  }, [nodes, urlState.node]);

  const hasSnapshot = Boolean(snapshot);
  const initialLoading = !hasSnapshot && socketStatus === "connecting";
  const hasActiveFilters =
    Boolean(searchQuery.trim()) || urlState.status !== "all" || effectiveGroup !== DEFAULT_GROUP;

  const emptyProps = useMemo(
    () => ({
      hasSnapshot,
      totalVisibleNodes: nodes.length,
      selectedGroup: effectiveGroup,
      statusFilter: urlState.status,
      searchQuery,
      socketStatus,
      statusDetail,
      onReconnect: reconnect,
      onResetFilters: handleResetFilters,
      onResetGroup: handleResetGroup,
      onResetStatus: handleResetStatus,
    }),
    [
      hasSnapshot,
      nodes.length,
      effectiveGroup,
      urlState.status,
      searchQuery,
      socketStatus,
      statusDetail,
      reconnect,
      handleResetFilters,
      handleResetGroup,
      handleResetStatus,
    ]
  );

  const heroGlobeNodes = groupFilteredNodes.length > 0 ? groupFilteredNodes : nodes;

  return (
    <div className="relative flex min-h-screen flex-col bg-background text-foreground">
      <PublicBackgroundBackdrop imageUrl={snapshot?.settings?.site_background_image} />

      <PublicTopbar
        settings={snapshot?.settings}
        onBrandClick={handleResetGroup}
        onFocusSearch={handleFocusSearch}
      />

      <PublicConnectionAlert
        socketStatus={socketStatus}
        statusDetail={statusDetail}
        onReconnect={reconnect}
      />

      <PublicHeroCanvas
        metrics={heroMetrics}
        globeNodes={heroGlobeNodes}
        nowSec={effectiveNowSec}
        selectedNodeId={urlState.node || null}
        selectedRegion={selectedRegionCode}
        onSelectNode={handleSelectNode}
        fleetThroughputHistory={fleetThroughputHistory}
        loading={initialLoading}
      />

      <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-6 px-4 pb-16 sm:px-6 lg:px-8">
        <FleetToolbar
          groupTabs={groupTabs}
          selectedGroup={effectiveGroup}
          onSelectGroup={handleSelectGroup}
          statusFilter={urlState.status}
          onStatusFilterChange={handleStatusFilterChange}
          offlineCount={groupMetrics.offline}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          searchInputRef={searchInputRef}
          viewMode={viewMode}
          onViewModeChange={handleViewModeChange}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={handleResetFilters}
        />

        <div key={viewMode}>
          {viewMode === "specimen" ? (
            <NodeCardGrid
              nodes={displayNodes}
              nowSec={coarseNowSec}
              loading={initialLoading}
              onSelectNode={handleSelectNode}
              emptyProps={emptyProps}
            />
          ) : viewMode === "ledger" ? (
            <Suspense fallback={<ViewModeFallback mode="ledger" />}>
              <NodeCompactTable
                nodes={displayNodes}
                nowSec={effectiveNowSec}
                loading={initialLoading}
                onSelectNode={handleSelectNode}
                emptyProps={emptyProps}
              />
            </Suspense>
          ) : (
            <Suspense fallback={<ViewModeFallback mode="constellation" />}>
              <FleetConstellationView
                nodes={displayNodes}
                nowSec={effectiveNowSec}
                loading={initialLoading}
                selectedNodeId={urlState.node || null}
                onSelectNode={handleSelectNode}
                emptyProps={emptyProps}
              />
            </Suspense>
          )}
        </div>
      </main>

      <footer className="border-t border-border py-6">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-4 font-mono text-[11px] text-muted-foreground sm:px-6 lg:px-8">
          <a
            href={VITALS_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-[4px] text-foreground transition-opacity hover:underline hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
          >
            <TriangleMark size={15} />
            <span>Vitals</span>
          </a>
          <span className="tabular-nums">© 2025–2026</span>
        </div>
      </footer>

      {inspectedNode ? (
        <Suspense fallback={null}>
          <NodeInspector
            node={inspectedNode}
            open
            activeTab={urlState.tab}
            onTabChange={handleInspectorTabChange}
            onOpenChange={handleInspectorOpenChange}
            nowSec={effectiveNowSec}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
