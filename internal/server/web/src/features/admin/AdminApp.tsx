import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { TriangleMark } from "@/components/canvas/Primitives";
import { Button } from "@/components/ui/button";
import { LoginPage } from "@/features/admin/login/LoginPage";
import {
  AdminDisconnectBanner,
  AdminImportRecoveryBanner,
  AdminUnsavedDialog,
} from "@/features/admin/shell/AdminAlerts";
import { AdminCommandPalette } from "@/features/admin/shell/AdminCommandPalette";
import { AdminSectionStrip } from "@/features/admin/shell/AdminSectionStrip";
import { AdminPageSkeleton } from "@/features/admin/shell/AdminSkeletons";
import { AdminTopbar } from "@/features/admin/shell/AdminTopbar";
import { resolveBrandTitle, type AdminSectionErrors } from "@/features/admin/shell/admin-nav";
import { useAdminData } from "@/features/admin/shell/useAdminData";
import { useAdminNavigation } from "@/features/admin/shell/useAdminNavigation";
import {
  fetchAIModels,
  fetchAgentUpdateInfo,
  resolvePublicMonitorURL,
  testAIProvider,
  triggerAgentUpdate,
} from "@/lib/api";
import {
  DEFAULT_SITE_ICON,
  VITALS_GITHUB_URL,
  formatVersionLabel,
  normalizePublicIconURL,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type {
  AIProviderConfig,
  GroupMove,
  GroupNode,
  SettingsUpdate,
  TestCatalogItem,
} from "@/lib/types";

const DashboardPage = lazy(() => import("@/features/admin/dashboard"));
const ServersPage = lazy(() => import("@/features/admin/fleet/servers"));
const GroupsPage = lazy(() => import("@/features/admin/fleet/groups"));
const ProbesPage = lazy(() => import("@/features/admin/fleet/probes"));
const SettingsPage = lazy(() => import("@/features/admin/ops/settings"));
const AlertsPage = lazy(() => import("@/features/admin/ops/alerts"));
const AIPage = lazy(() => import("@/features/admin/ops/ai"));
const LogsPage = lazy(() => import("@/features/admin/logs"));

function handleTestAIProvider(
  provider: string,
  config: AIProviderConfig | null,
  signal?: AbortSignal
): Promise<void> {
  return testAIProvider(provider, config, signal).then(() => undefined);
}

function handleFetchAIModels(
  provider: string,
  config: AIProviderConfig | null,
  signal?: AbortSignal
): Promise<string[]> {
  return fetchAIModels(provider, config, signal).then((res) => res.models || []);
}

export function AdminApp() {
  const { t } = useI18n();
  const [commandOpen, setCommandOpen] = useState(false);
  const [pendingSelectNodeId, setPendingSelectNodeId] = useState<string | null>(null);
  const [sectionErrors, setSectionErrors] = useState<AdminSectionErrors>({});
  const resetDirtyRef = useRef<() => void>(() => {});

  const handleSessionCleared = useCallback(() => {
    setSectionErrors({});
    setCommandOpen(false);
    setPendingSelectNodeId(null);
    resetDirtyRef.current();
  }, []);

  const data = useAdminData({ onSessionCleared: handleSessionCleared });
  const { authenticated, refreshSystemUpdate, updateSettings } = data;

  const {
    currentPage,
    currentSection,
    setHasUnsavedChanges,
    unsavedDialogOpen,
    navigate,
    requestLogout,
    cancelPendingAction,
    confirmPendingAction,
    resetDirtyState,
  } = useAdminNavigation({
    authenticated,
    onConfirmLogout: data.handleLogout,
  });

  useEffect(() => {
    resetDirtyRef.current = resetDirtyState;
  }, [resetDirtyState]);

  useEffect(() => {
    if (!authenticated || currentPage !== "settings") return;
    void refreshSystemUpdate(false).catch(() => {});
  }, [authenticated, currentPage, refreshSystemUpdate]);

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      const id = nodeId.trim();
      if (!id) return;
      setPendingSelectNodeId(id);
      if (currentPage !== "servers") {
        navigate("servers");
      }
    },
    [currentPage, navigate]
  );

  const handleConsumeSelectNodeId = useCallback(() => {
    setPendingSelectNodeId(null);
  }, []);

  const handleOpenCommandPalette = useCallback(() => {
    setCommandOpen(true);
  }, []);

  const siteTitle = resolveBrandTitle(data.settings, data.publicSettings);
  const siteIcon = normalizePublicIconURL(
    data.settings?.site_icon || data.publicSettings?.site_icon || ""
  );
  const publicMonitorUrl = resolvePublicMonitorURL(data.settings);
  const version = data.settings?.version || data.publicSettings?.version;
  const versionLabel = formatVersionLabel(version);

  useEffect(() => {
    document.title = `${siteTitle} · ${t("admin.title")}`;
    const targetHref = siteIcon || DEFAULT_SITE_ICON;
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      link.type = "image/svg+xml";
      document.head.appendChild(link);
    }
    if (link.href !== targetHref) {
      link.href = targetHref;
    }
  }, [siteTitle, siteIcon, t]);

  const handleSettingsSectionReq = useCallback(
    (section: string) => navigate("settings", section),
    [navigate]
  );
  const handleAlertsSectionReq = useCallback(
    (section: string) => navigate("alerts", section),
    [navigate]
  );
  const handleSettingsErrorSections = useCallback((sections: readonly string[]) => {
    setSectionErrors((prev) => ({ ...prev, settings: sections }));
  }, []);
  const handleAlertsErrorSections = useCallback((sections: readonly string[]) => {
    setSectionErrors((prev) => ({ ...prev, alerts: sections }));
  }, []);

  const handleSaveServersSettings = useCallback(
    (payload: SettingsUpdate) => updateSettings("servers", payload),
    [updateSettings]
  );
  const handleSaveGroups = useCallback(
    (groupTree: GroupNode[], groupMoves?: GroupMove[]) =>
      updateSettings(
        "groups",
        groupMoves && groupMoves.length > 0
          ? { group_tree: groupTree, group_moves: groupMoves }
          : { group_tree: groupTree }
      ),
    [updateSettings]
  );
  const handleSaveProbes = useCallback(
    (testCatalog: TestCatalogItem[]) => updateSettings("probes", { test_catalog: testCatalog }),
    [updateSettings]
  );
  const handleSaveSettings = useCallback(
    (payload: SettingsUpdate) => updateSettings("settings", payload),
    [updateSettings]
  );
  const handleSaveAlerts = useCallback(
    (payload: SettingsUpdate) => updateSettings("alerts", payload),
    [updateSettings]
  );
  const handleSaveAI = useCallback(
    (payload: SettingsUpdate) => updateSettings("ai", payload),
    [updateSettings]
  );
  const handleManualRefreshSystemUpdate = useCallback(
    () => refreshSystemUpdate(true),
    [refreshSystemUpdate]
  );

  if (!data.sessionChecked) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <AdminPageSkeleton variant="dashboard" label={t("common.loading")} />
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginPage
        onLogin={data.handleLogin}
        errorType={data.loginState.errorType}
        errorMessage={data.loginState.errorMessage}
        retryAfterSec={data.loginState.retryAfterSec}
        lockUntilMs={data.loginState.lockUntilMs}
        homeTitle={data.publicSettings?.home_title || siteTitle}
        siteIcon={siteIcon}
        publicUrl={data.loginConfig?.public_url}
        oauthProviders={data.loginConfig?.oauth_providers || []}
        passwordLoginEnabled={
          data.loginConfigLoaded ? data.loginConfig?.password_login_enabled !== false : true
        }
        loginConfigLoaded={data.loginConfigLoaded}
        turnstileSiteKey={
          data.loginConfig?.turnstile_enabled ? data.loginConfig.turnstile_site_key : ""
        }
      />
    );
  }

  const renderPage = () => {
    if (data.loading) {
      const variant =
        currentPage === "dashboard"
          ? "dashboard"
          : currentPage === "settings" || currentPage === "alerts" || currentPage === "ai"
            ? "settings"
            : "list";
      return <AdminPageSkeleton variant={variant} label={t("common.loading")} />;
    }

    if (data.loadError && data.settings === null) {
      return (
        <div className="flex min-h-[50vh] items-center justify-center">
          <div className="geist-card flex w-full max-w-md flex-col items-center gap-3 p-8 text-center">
            <AlertTriangle aria-hidden="true" className="size-5 text-destructive" />
            <p className="text-sm font-[450] text-foreground">{data.loadError}</p>
            <Button type="button" size="sm" onClick={() => void data.loadAll()}>
              {t("common.retry")}
            </Button>
          </div>
        </div>
      );
    }

    switch (currentPage) {
      case "dashboard":
        return (
          <Suspense
            fallback={<AdminPageSkeleton variant="dashboard" label={t("common.loading")} />}
          >
            <DashboardPage
              settings={data.settings}
              nodes={data.nodes}
              nodesLoaded={data.nodesLoaded}
              onNavigate={navigate}
              onSelectNode={handleSelectNode}
            />
          </Suspense>
        );
      case "servers":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="list" label={t("common.loading")} />}>
            <ServersPage
              settings={data.settings}
              nodes={data.nodes}
              loading={data.refreshingNodes || data.loading}
              initialNodeId={pendingSelectNodeId}
              onConsumeInitialNodeId={handleConsumeSelectNodeId}
              onRefresh={data.handleRefreshNodes}
              onSaveNode={data.handleSaveNode}
              onDeleteNode={data.handleDeleteNode}
              onSaveSettings={handleSaveServersSettings}
              onCheckAgentUpdate={fetchAgentUpdateInfo}
              onTriggerAgentUpdate={triggerAgentUpdate}
              onDirtyChange={setHasUnsavedChanges}
              onNavigate={navigate}
            />
          </Suspense>
        );
      case "groups":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="list" label={t("common.loading")} />}>
            <GroupsPage
              groupTree={data.settings?.group_tree || []}
              nodes={data.nodes}
              saving={data.savingPage === "groups"}
              onSave={handleSaveGroups}
              onDirtyChange={setHasUnsavedChanges}
            />
          </Suspense>
        );
      case "probes":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="list" label={t("common.loading")} />}>
            <ProbesPage
              testCatalog={data.settings?.test_catalog || []}
              groupTree={data.settings?.group_tree || []}
              nodes={data.nodes}
              saving={data.savingPage === "probes"}
              onSave={handleSaveProbes}
              onDirtyChange={setHasUnsavedChanges}
            />
          </Suspense>
        );
      case "settings":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="settings" label={t("common.loading")} />}>
            <SettingsPage
              settings={data.settings}
              section={currentSection}
              saving={data.savingPage === "settings"}
              systemUpdateInfo={data.systemUpdateInfo}
              refreshingSystemUpdate={data.refreshingSystemUpdate}
              startingSystemUpdate={data.startingSystemUpdate}
              onSave={handleSaveSettings}
              onExport={data.handleExport}
              onImport={data.handleImport}
              onRefreshSystemUpdate={handleManualRefreshSystemUpdate}
              onTriggerSystemUpdate={data.handleTriggerSystemUpdate}
              onRequestSectionChange={handleSettingsSectionReq}
              onValidationErrorSectionsChange={handleSettingsErrorSections}
              onDirtyChange={setHasUnsavedChanges}
              onNavigate={navigate}
            />
          </Suspense>
        );
      case "alerts":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="settings" label={t("common.loading")} />}>
            <AlertsPage
              settings={data.settings}
              nodes={data.nodes}
              section={currentSection}
              saving={data.savingPage === "alerts"}
              onSave={handleSaveAlerts}
              onRequestSectionChange={handleAlertsSectionReq}
              onValidationErrorSectionsChange={handleAlertsErrorSections}
              onDirtyChange={setHasUnsavedChanges}
            />
          </Suspense>
        );
      case "ai":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="settings" label={t("common.loading")} />}>
            <AIPage
              settings={data.settings}
              saving={data.savingPage === "ai"}
              onSave={handleSaveAI}
              onTestProvider={handleTestAIProvider}
              onFetchModels={handleFetchAIModels}
              onDirtyChange={setHasUnsavedChanges}
            />
          </Suspense>
        );
      case "logs":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="list" label={t("common.loading")} />}>
            <LogsPage />
          </Suspense>
        );
    }
  };

  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <a
        href="#admin-main-content"
        className="sr-only fixed top-3 left-3 z-50 rounded-[6px] bg-primary px-3 py-1.5 font-mono text-[11px] tracking-[0.04em] text-primary-foreground focus:not-sr-only"
      >
        {t("admin.skipToContent")}
      </a>

      <AdminTopbar
        currentPage={currentPage}
        sectionErrors={sectionErrors}
        siteTitle={siteTitle}
        publicUrl={publicMonitorUrl}
        socketStatus={data.socketStatus}
        socketDetail={data.socketDetail}
        onNavigate={navigate}
        onOpenCommandPalette={handleOpenCommandPalette}
        onReconnectSocket={data.reconnectSocket}
        onRequestLogout={requestLogout}
      />

      <AdminSectionStrip
        currentPage={currentPage}
        currentSection={currentSection}
        sectionErrors={sectionErrors}
        onNavigate={navigate}
      />

      <main
        id="admin-main-content"
        className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-7"
      >
        <AdminDisconnectBanner
          visible={data.disconnectBannerVisible}
          onReconnect={data.reconnectSocket}
        />
        <AdminImportRecoveryBanner
          notice={data.importRecoveryNotice}
          onNavigate={navigate}
          onDismiss={data.dismissImportRecoveryNotice}
        />
        {renderPage()}
      </main>

      <footer className="mt-12 border-t border-border/70">
        <div className="mx-auto flex w-full max-w-[1280px] items-center px-4 py-4 sm:px-6">
          <div className="inline-flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
            <a
              href={VITALS_GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-[4px] text-foreground transition-opacity hover:underline hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
            >
              <TriangleMark size={14} className="opacity-85" />
              <span>Vitals</span>
            </a>
            {versionLabel !== "--" ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{versionLabel}</span>
              </>
            ) : null}
          </div>
        </div>
      </footer>

      <AdminCommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        nodes={data.nodes}
        publicUrl={publicMonitorUrl}
        onNavigate={navigate}
        onSelectNode={handleSelectNode}
        onExportConfig={data.handleExport}
        onRequestLogout={requestLogout}
      />

      <AdminUnsavedDialog
        open={unsavedDialogOpen}
        onCancel={cancelPendingAction}
        onConfirm={confirmPendingAction}
      />
    </div>
  );
}

export default AdminApp;
