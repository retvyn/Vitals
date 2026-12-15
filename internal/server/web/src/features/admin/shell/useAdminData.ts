import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  AdminApiError,
  deleteNodeProfile,
  exportConfig,
  fetchNodes,
  fetchSettings,
  importConfig,
  readAdminBootPayload,
  saveNodeProfile,
  saveSettings,
} from "@/lib/api";
import { getErrorMessage, resolveNodeId } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type {
  AdminPage,
  BootPublicSettings,
  ConfigImportResponse,
  NodeDeleteResponse,
  NodeProfilePayload,
  NodeView,
  PublicSettings,
  SettingsUpdate,
  SettingsView,
} from "@/lib/types";
import {
  hasImportedSecretsRecovery,
  inspectImportedSecretsRecovery,
  missingSecretChannelsNotice,
  type ImportedSecretsRecoverySummary,
} from "@/lib/validation";
import { useMonitorSocket } from "@/lib/ws";
import { parseDownloadFilename, triggerFileDownload } from "./admin-nav";
import { useAdminAuth } from "./useAdminAuth";
import { useSystemUpdate } from "./useSystemUpdate";

export interface ImportRecoveryNotice {
  channelsMessage: string;
  summary: ImportedSecretsRecoverySummary;
}

const BOOT_PAYLOAD = readAdminBootPayload();
const DISCONNECT_GRACE_MS = 3000;
const EMPTY_ADMIN_NODES: NodeView[] = [];

function subscribeBrowserOffline(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("offline", onChange);
  window.addEventListener("online", onChange);
  return () => {
    window.removeEventListener("offline", onChange);
    window.removeEventListener("online", onChange);
  };
}

function getBrowserOfflineSnapshot(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function mergePublicSettings(
  settings: SettingsView | null,
  current: BootPublicSettings | null
): BootPublicSettings | null {
  if (!settings) return current;
  return {
    ...current,
    site_title: settings.site_title,
    site_icon: settings.site_icon,
    site_background_image: settings.site_background_image,
    home_title: settings.home_title,
    home_subtitle: settings.home_subtitle,
    locale: settings.locale,
    version: settings.version,
    commit: settings.commit,
  };
}

function applyOptimisticNodePatch(node: NodeView, payload: NodeProfilePayload): NodeView {
  const next: NodeView = { ...node };
  if (payload.alias !== undefined) next.alias = payload.alias;
  if (payload.group !== undefined) next.group = payload.group;
  if (payload.tags !== undefined) next.tags = payload.tags;
  if (payload.groups !== undefined) next.groups = payload.groups;
  if (payload.region !== undefined) next.region = payload.region;
  if (payload.hide_from_cr !== undefined) next.hidden_from_cr = payload.hide_from_cr;
  if (payload.hide_from_all !== undefined) next.hidden_from_all = payload.hide_from_all;
  if (payload.hidden_disks !== undefined) next.hidden_disks = payload.hidden_disks;
  if (payload.virtualization !== undefined) next.virtualization = payload.virtualization;
  if (payload.disk_type !== undefined) next.disk_type = payload.disk_type;
  if (payload.disk_check_interval_sec !== undefined) {
    next.disk_check_interval_sec = payload.disk_check_interval_sec;
  }
  if (payload.net_speed_mbps !== undefined) next.net_speed_mbps = payload.net_speed_mbps;
  if (payload.expire_at !== undefined) next.expire_at = payload.expire_at;
  if (payload.auto_renew !== undefined) next.auto_renew = payload.auto_renew;
  if (payload.renew_interval_sec !== undefined) {
    next.renew_interval_sec = payload.renew_interval_sec;
  }
  if (payload.test_interval_sec !== undefined) next.test_interval_sec = payload.test_interval_sec;
  if (payload.test_selections !== undefined) next.test_selections = payload.test_selections;
  if (payload.alert_enabled !== undefined) next.alert_enabled = payload.alert_enabled;
  if (payload.traffic_limit_bytes !== undefined) {
    next.traffic_limit_bytes = payload.traffic_limit_bytes;
  }
  if (payload.traffic_limit_type !== undefined && payload.traffic_limit_type !== "") {
    next.traffic_limit_type = payload.traffic_limit_type;
  }
  if (payload.traffic_reset_day !== undefined) next.traffic_reset_day = payload.traffic_reset_day;
  return next;
}

export function useAdminData({ onSessionCleared }: { onSessionCleared: () => void }) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";

  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [publicSettings, setPublicSettings] = useState<BootPublicSettings | null>(
    () => BOOT_PAYLOAD.settings || null
  );
  const [restNodesLoaded, setRestNodesLoaded] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshingNodes, setRefreshingNodes] = useState(false);
  const [savingPage, setSavingPage] = useState<AdminPage | null>(null);
  const [importRecoveryNotice, setImportRecoveryNotice] = useState<ImportRecoveryNotice | null>(
    null
  );
  const [graceBannerReached, setGraceBannerReached] = useState(false);
  const browserOffline = useSyncExternalStore(
    subscribeBrowserOffline,
    getBrowserOfflineSnapshot,
    () => false
  );

  const loadReqRef = useRef(0);
  const resetUpdateRef = useRef<() => void>(() => {});

  const handlePublicSettingsLoaded = useCallback((next: PublicSettings) => {
    setPublicSettings((prev) => ({ ...prev, ...next }));
  }, []);

  const handleAuthCleared = useCallback(() => {
    loadReqRef.current += 1;
    setSettings(null);
    setRestNodesLoaded(false);
    resetUpdateRef.current();
    setImportRecoveryNotice(null);
    setRetrying(false);
    setLoadError(null);
    setSavingPage(null);
    setGraceBannerReached(false);
    onSessionCleared();
  }, [onSessionCleared]);

  const auth = useAdminAuth({
    onSessionCleared: handleAuthCleared,
    onPublicSettingsLoaded: handlePublicSettingsLoaded,
  });

  const handleVersionDiscovered = useCallback((version: string) => {
    setSettings((prev) => (prev ? { ...prev, version } : prev));
    setPublicSettings((prev) => (prev ? { ...prev, version } : prev));
  }, []);

  const systemUpdate = useSystemUpdate({
    authenticated: auth.authenticated,
    currentVersion: settings?.version || publicSettings?.version || "",
    onVersionDiscovered: handleVersionDiscovered,
  });

  useEffect(() => {
    resetUpdateRef.current = systemUpdate.resetSystemUpdate;
  }, [systemUpdate.resetSystemUpdate]);

  const socket = useMonitorSocket({ scope: "admin", enabled: auth.authenticated });
  const { applySnapshot, snapshot: socketSnapshot } = socket;
  const socketSnapshotRef = useRef(socketSnapshot);

  useEffect(() => {
    socketSnapshotRef.current = socketSnapshot;
  }, [socketSnapshot]);

  const fetchInitialAdminState = useCallback(async () => {
    const reqId = ++loadReqRef.current;
    const isCurrent = () => loadReqRef.current === reqId;

    const nodesPromise = fetchNodes()
      .then((snap) => ({ snap }))
      .catch((error) => ({ error }));

    try {
      const settingsData = await fetchSettings();
      if (!isCurrent()) return;
      setSettings(settingsData);
      setLoadError(null);
      setPublicSettings((prev) => mergePublicSettings(settingsData, prev));
      setRetrying(false);

      const nodesResult = await nodesPromise;
      if (!isCurrent()) return;
      if ("error" in nodesResult) {
        const err = nodesResult.error;
        if (err instanceof AdminApiError && err.status === 401) return;
        toast.error(getErrorMessage(err, isEn ? "Failed to load nodes" : "初始化节点数据失败"));
        return;
      }
      applySnapshot(nodesResult.snap);
      setRestNodesLoaded(true);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof AdminApiError && error.status === 401) return;
      const msg = getErrorMessage(
        error,
        isEn ? "Failed to load admin settings" : "初始化后台数据失败"
      );
      setLoadError(msg);
      toast.error(msg);
      setRetrying(false);
    }
  }, [applySnapshot, isEn]);

  const loadAll = useCallback(async () => {
    setRetrying(true);
    setLoadError(null);
    await fetchInitialAdminState();
  }, [fetchInitialAdminState]);

  useEffect(() => {
    if (!auth.authenticated) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void fetchInitialAdminState();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [auth.authenticated, fetchInitialAdminState]);

  const socketDisconnected =
    auth.authenticated &&
    socket.status !== "open" &&
    socket.status !== "connecting" &&
    socket.status !== "idle";
  const immediateDisconnectBanner = browserOffline || Boolean(socket.statusDetail.reconnectFailed);

  useEffect(() => {
    if (!socketDisconnected || immediateDisconnectBanner) return;
    const timer = window.setTimeout(() => setGraceBannerReached(true), DISCONNECT_GRACE_MS);
    return () => {
      window.clearTimeout(timer);
      setGraceBannerReached(false);
    };
  }, [socketDisconnected, immediateDisconnectBanner]);

  const refreshNodesAfterMutation = useCallback(
    async (label: string) => {
      const reqId = loadReqRef.current;
      try {
        const snap = await fetchNodes();
        if (loadReqRef.current !== reqId) return;
        applySnapshot(snap);
        setRestNodesLoaded(true);
      } catch (error) {
        if (loadReqRef.current !== reqId) return;
        if (error instanceof AdminApiError && error.status === 401) return;
        toast.warning(`${label}: ${getErrorMessage(error, "node refresh failed")}`);
      }
    },
    [applySnapshot]
  );

  const updateSettings = useCallback(
    async (page: AdminPage, payload: SettingsUpdate): Promise<SettingsView> => {
      setSavingPage(page);
      try {
        const next = await saveSettings(payload);
        setSettings(next);
        setPublicSettings((prev) => mergePublicSettings(next, prev));
        setImportRecoveryNotice((prev) => {
          if (!prev) return null;
          const summary = inspectImportedSecretsRecovery(next);
          const channelsMessage = missingSecretChannelsNotice(next);
          return channelsMessage || hasImportedSecretsRecovery(summary)
            ? { channelsMessage, summary }
            : null;
        });
        void refreshNodesAfterMutation(isEn ? "Settings saved" : "设置已保存");
        return next;
      } finally {
        setSavingPage(null);
      }
    },
    [isEn, refreshNodesAfterMutation]
  );

  const handleExport = useCallback(async () => {
    const data = await exportConfig();
    triggerFileDownload(data.blob, parseDownloadFilename(data.disposition));
    toast.success(isEn ? "Configuration exported" : "配置快照已导出");
  }, [isEn]);

  const handleImport = useCallback(
    async (payload: Record<string, unknown>): Promise<ConfigImportResponse> => {
      setSavingPage("settings");
      try {
        const result = await importConfig(payload);
        if (result.settings) {
          setSettings(result.settings);
          setPublicSettings((prev) => mergePublicSettings(result.settings || null, prev));
          const channelsMessage = missingSecretChannelsNotice(result.settings);
          const summary = inspectImportedSecretsRecovery(result.settings);
          setImportRecoveryNotice(
            channelsMessage || hasImportedSecretsRecovery(summary)
              ? { channelsMessage, summary }
              : null
          );
        }
        void refreshNodesAfterMutation(isEn ? "Config imported" : "配置已导入");
        return result;
      } finally {
        setSavingPage(null);
      }
    },
    [isEn, refreshNodesAfterMutation]
  );

  const handleRefreshNodes = useCallback(async () => {
    setRefreshingNodes(true);
    const reqId = loadReqRef.current;
    try {
      const snap = await fetchNodes();
      if (loadReqRef.current !== reqId) return;
      applySnapshot(snap);
      setRestNodesLoaded(true);
    } finally {
      setRefreshingNodes(false);
    }
  }, [applySnapshot]);

  const handleSaveNode = useCallback(
    async (nodeID: string, payload: NodeProfilePayload) => {
      await saveNodeProfile(nodeID, payload);
      const currentSnap = socketSnapshotRef.current;
      if (currentSnap) {
        applySnapshot({
          ...currentSnap,
          nodes: currentSnap.nodes.map((node) =>
            resolveNodeId(node) === nodeID || node.server_id === nodeID
              ? applyOptimisticNodePatch(node, payload)
              : node
          ),
        });
      }
      void refreshNodesAfterMutation(isEn ? "Node saved" : "节点配置已保存");
    },
    [applySnapshot, isEn, refreshNodesAfterMutation]
  );

  const handleDeleteNode = useCallback(
    async (nodeID: string): Promise<NodeDeleteResponse> => {
      const result = await deleteNodeProfile(nodeID);
      const currentSnap = socketSnapshotRef.current;
      if (currentSnap) {
        applySnapshot({
          ...currentSnap,
          nodes: currentSnap.nodes.filter(
            (node) => resolveNodeId(node) !== nodeID && node.server_id !== nodeID
          ),
        });
      }
      void refreshNodesAfterMutation(isEn ? "Node deleted" : "节点已删除");
      if (result.history_error) toast.warning(result.history_error);
      return result;
    },
    [applySnapshot, isEn, refreshNodesAfterMutation]
  );

  const dismissImportRecoveryNotice = useCallback(() => {
    setImportRecoveryNotice(null);
  }, []);

  const socketPublicSettings = socket.snapshot?.settings;
  const effectivePublicSettings = useMemo(
    () => (socketPublicSettings ? { ...publicSettings, ...socketPublicSettings } : publicSettings),
    [publicSettings, socketPublicSettings]
  );

  const loading = retrying || (auth.authenticated && settings === null && loadError === null);
  const disconnectBannerVisible =
    auth.authenticated &&
    (browserOffline || (socketDisconnected && (immediateDisconnectBanner || graceBannerReached)));

  return {
    ...auth,
    ...systemUpdate,
    settings,
    publicSettings: effectivePublicSettings,
    nodes: auth.authenticated ? socket.nodes : EMPTY_ADMIN_NODES,
    nodesLoaded: auth.authenticated && (restNodesLoaded || socket.snapshot !== null),
    loading,
    loadError,
    refreshingNodes,
    savingPage,
    importRecoveryNotice,
    dismissImportRecoveryNotice,
    disconnectBannerVisible,
    socketStatus: socket.status,
    socketDetail: socket.statusDetail,
    reconnectSocket: socket.reconnect,
    loadAll,
    updateSettings,
    handleExport,
    handleImport,
    handleRefreshNodes,
    handleSaveNode,
    handleDeleteNode,
  };
}
