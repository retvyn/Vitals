import { useCallback, useEffect, useRef, useState } from "react";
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
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type {
  AdminPage,
  BootPublicSettings,
  ConfigImportResponse,
  NodeDeleteResponse,
  NodeProfilePayload,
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

function mergePublicSettings(
  settings: SettingsView | null,
  current: BootPublicSettings | null,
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

export function useAdminData({ onSessionCleared }: { onSessionCleared: () => void }) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";

  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [publicSettings, setPublicSettings] = useState<BootPublicSettings | null>(
    () => BOOT_PAYLOAD.settings || null,
  );
  const [restNodesLoaded, setRestNodesLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshingNodes, setRefreshingNodes] = useState(false);
  const [savingPage, setSavingPage] = useState<AdminPage | null>(null);
  const [importRecoveryNotice, setImportRecoveryNotice] = useState<ImportRecoveryNotice | null>(
    null,
  );
  const [showDisconnectBanner, setShowDisconnectBanner] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine === false,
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
    setLoading(false);
    setLoadError(null);
    setSavingPage(null);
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
  const { applySnapshot } = socket;

  const loadAll = useCallback(async () => {
    const reqId = ++loadReqRef.current;
    const isCurrent = () => loadReqRef.current === reqId;
    setLoading(true);
    setLoadError(null);

    const nodesPromise = fetchNodes()
      .then((snap) => ({ snap }))
      .catch((error) => ({ error }));

    try {
      const settingsData = await fetchSettings();
      if (!isCurrent()) return;
      setSettings(settingsData);
      setPublicSettings((prev) => mergePublicSettings(settingsData, prev));
      setLoading(false);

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
        isEn ? "Failed to load admin settings" : "初始化后台数据失败",
      );
      setLoadError(msg);
      toast.error(msg);
      setLoading(false);
    }
  }, [applySnapshot, isEn]);

  useEffect(() => {
    if (!auth.authenticated) return;
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [auth.authenticated, loadAll]);

  useEffect(() => {
    const onOffline = () => setBrowserOffline(true);
    const onOnline = () => setBrowserOffline(false);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(() => {
    if (
      !auth.authenticated ||
      socket.status === "open" ||
      socket.status === "connecting" ||
      socket.status === "idle"
    ) {
      const resetTimer = window.setTimeout(() => setShowDisconnectBanner(false), 0);
      return () => window.clearTimeout(resetTimer);
    }
    if (browserOffline || socket.statusDetail.reconnectFailed) {
      const immediateTimer = window.setTimeout(() => setShowDisconnectBanner(true), 0);
      return () => window.clearTimeout(immediateTimer);
    }
    const timer = window.setTimeout(() => setShowDisconnectBanner(true), DISCONNECT_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [auth.authenticated, browserOffline, socket.status, socket.statusDetail.reconnectFailed]);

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
    [applySnapshot],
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
    [isEn, refreshNodesAfterMutation],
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
              : null,
          );
        }
        void refreshNodesAfterMutation(isEn ? "Config imported" : "配置已导入");
        return result;
      } finally {
        setSavingPage(null);
      }
    },
    [isEn, refreshNodesAfterMutation],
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
      void refreshNodesAfterMutation(isEn ? "Node saved" : "节点配置已保存");
    },
    [isEn, refreshNodesAfterMutation],
  );

  const handleDeleteNode = useCallback(
    async (nodeID: string): Promise<NodeDeleteResponse> => {
      const result = await deleteNodeProfile(nodeID);
      void refreshNodesAfterMutation(isEn ? "Node deleted" : "节点已删除");
      if (result.history_error) toast.warning(result.history_error);
      return result;
    },
    [isEn, refreshNodesAfterMutation],
  );

  return {
    ...auth,
    ...systemUpdate,
    settings,
    publicSettings: socket.snapshot?.settings
      ? { ...publicSettings, ...socket.snapshot.settings }
      : publicSettings,
    nodes: auth.authenticated ? socket.nodes : [],
    nodesLoaded: auth.authenticated && (restNodesLoaded || socket.snapshot !== null),
    loading,
    loadError,
    refreshingNodes,
    savingPage,
    importRecoveryNotice,
    dismissImportRecoveryNotice: () => setImportRecoveryNotice(null),
    disconnectBannerVisible: auth.authenticated && (browserOffline || showDisconnectBanner),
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
