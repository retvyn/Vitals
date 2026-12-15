import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { TriangleMark } from "@/components/canvas";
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
import type { AIProviderConfig, GroupMove, GroupNode } from "@/lib/types";

const DashboardPage = lazy(() => import("@/features/admin/dashboard"));
const ServersPage = lazy(() => import("@/features/admin/fleet/servers"));
const GroupsPage = lazy(() => import("@/features/admin/fleet/groups"));
const ProbesPage = lazy(() => import("@/features/admin/fleet/probes"));
const SettingsPage = lazy(() => import("@/features/admin/ops/settings"));
const AlertsPage = lazy(() => import("@/features/admin/ops/alerts"));
const AIPage = lazy(() => import("@/features/admin/ops/ai"));
const LogsPage = lazy(() => import("@/features/admin/logs"));

export function AdminApp() {
  const { t } = useI18n();
  const [commandOpen, setCommandOpen] = useState(false);
  const [sectionErrors, setSectionErrors] = useState<AdminSectionErrors>({});
  const resetDirtyRef = useRef<() => void>(() => {});

  const handleSessionCleared = useCallback(() => {
    setSectionErrors({});
    setCommandOpen(false);
    resetDirtyRef.current();
  }, []);

  const data = useAdminData({ onSessionCleared: handleSessionCleared });
  const { authenticated, refreshSystemUpdate } = data;

  const nav = useAdminNavigation({
    authenticated,
    onConfirmLogout: data.handleLogout,
  });

  useEffect(() => {
    resetDirtyRef.current = nav.resetDirtyState;
  }, [nav.resetDirtyState]);

  useEffect(() => {
    if (!authenticated || nav.currentPage !== "settings") return;
    void refreshSystemUpdate(false).catch(() => {});
  }, [authenticated, nav.currentPage, refreshSystemUpdate]);

  const siteTitle = resolveBrandTitle(data.settings, data.publicSettings);
  const siteIcon = normalizePublicIconURL(
    data.settings?.site_icon || data.publicSettings?.site_icon || "",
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
    (section: string) => nav.navigate("settings", section),
    [nav],
  );
  const handleAlertsSectionReq = useCallback(
    (section: string) => nav.navigate("alerts", section),
    [nav],
  );
  const handleSettingsErrorSections = useCallback((sections: readonly string[]) => {
    setSectionErrors((prev) => ({ ...prev, settings: sections }));
  }, []);
  const handleAlertsErrorSections = useCallback((sections: readonly string[]) => {
    setSectionErrors((prev) => ({ ...prev, alerts: sections }));
  }, []);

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
        nav.currentPage === "dashboard"
          ? "dashboard"
          : nav.currentPage === "settings" ||
              nav.currentPage === "alerts" ||
              nav.currentPage === "ai"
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

    switch (nav.currentPage) {
      case "dashboard":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="dashboard" label={t("common.loading")} />}>
            <DashboardPage
              settings={data.settings}
              nodes={data.nodes}
              nodesLoaded={data.nodesLoaded}
              onNavigate={nav.navigate}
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
              onRefresh={data.handleRefreshNodes}
              onSaveNode={data.handleSaveNode}
              onDeleteNode={data.handleDeleteNode}
              onSaveSettings={(payload) => data.updateSettings("servers", payload)}
              onCheckAgentUpdate={(nodeID) => fetchAgentUpdateInfo(nodeID)}
              onTriggerAgentUpdate={(nodeID) => triggerAgentUpdate(nodeID)}
              onDirtyChange={nav.setHasUnsavedChanges}
              onNavigate={nav.navigate}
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
              onSave={(groupTree: GroupNode[], groupMoves?: GroupMove[]) =>
                data.updateSettings(
                  "groups",
                  groupMoves && groupMoves.length > 0
                    ? { group_tree: groupTree, group_moves: groupMoves }
                    : { group_tree: groupTree },
                )
              }
              onDirtyChange={nav.setHasUnsavedChanges}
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
              onSave={(testCatalog) => data.updateSettings("probes", { test_catalog: testCatalog })}
              onDirtyChange={nav.setHasUnsavedChanges}
            />
          </Suspense>
        );
      case "settings":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="settings" label={t("common.loading")} />}>
            <SettingsPage
              settings={data.settings}
              section={nav.currentSection}
              saving={data.savingPage === "settings"}
              systemUpdateInfo={data.systemUpdateInfo}
              refreshingSystemUpdate={data.refreshingSystemUpdate}
              startingSystemUpdate={data.startingSystemUpdate}
              onSave={(payload) => data.updateSettings("settings", payload)}
              onExport={data.handleExport}
              onImport={data.handleImport}
              onRefreshSystemUpdate={() => refreshSystemUpdate(true)}
              onTriggerSystemUpdate={data.handleTriggerSystemUpdate}
              onRequestSectionChange={handleSettingsSectionReq}
              onValidationErrorSectionsChange={handleSettingsErrorSections}
              onDirtyChange={nav.setHasUnsavedChanges}
              onNavigate={nav.navigate}
            />
          </Suspense>
        );
      case "alerts":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="settings" label={t("common.loading")} />}>
            <AlertsPage
              settings={data.settings}
              nodes={data.nodes}
              section={nav.currentSection}
              saving={data.savingPage === "alerts"}
              onSave={(payload) => data.updateSettings("alerts", payload)}
              onRequestSectionChange={handleAlertsSectionReq}
              onValidationErrorSectionsChange={handleAlertsErrorSections}
              onDirtyChange={nav.setHasUnsavedChanges}
            />
          </Suspense>
        );
      case "ai":
        return (
          <Suspense fallback={<AdminPageSkeleton variant="settings" label={t("common.loading")} />}>
            <AIPage
              settings={data.settings}
              saving={data.savingPage === "ai"}
              onSave={(payload) => data.updateSettings("ai", payload)}
              onTestProvider={(
                provider: string,
                config: AIProviderConfig | null,
                signal?: AbortSignal,
              ) => testAIProvider(provider, config, signal).then(() => undefined)}
              onFetchModels={(
                provider: string,
                config: AIProviderConfig | null,
                signal?: AbortSignal,
              ) => fetchAIModels(provider, config, signal).then((res) => res.models || [])}
              onDirtyChange={nav.setHasUnsavedChanges}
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
        currentPage={nav.currentPage}
        sectionErrors={sectionErrors}
        siteTitle={siteTitle}
        publicUrl={publicMonitorUrl}
        socketStatus={data.socketStatus}
        socketDetail={data.socketDetail}
        onNavigate={nav.navigate}
        onOpenCommandPalette={() => setCommandOpen(true)}
        onReconnectSocket={data.reconnectSocket}
        onRequestLogout={nav.requestLogout}
      />

      <AdminSectionStrip
        currentPage={nav.currentPage}
        currentSection={nav.currentSection}
        sectionErrors={sectionErrors}
        onNavigate={nav.navigate}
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
          onNavigate={nav.navigate}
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
              className="inline-flex items-center gap-2 rounded-[4px] text-foreground transition-opacity hover:underline hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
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
        onNavigate={nav.navigate}
        onExportConfig={data.handleExport}
        onRequestLogout={nav.requestLogout}
      />

      <AdminUnsavedDialog
        open={nav.unsavedDialogOpen}
        onCancel={nav.cancelPendingAction}
        onConfirm={nav.confirmPendingAction}
      />
    </div>
  );
}

export default AdminApp;
