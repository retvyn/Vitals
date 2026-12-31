import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { SaveBar } from "@/components/shared";
import type { SettingsPageProps } from "@/features/admin/page-contracts";
import { AdminApiError } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { resolveAdminSection } from "@/lib/sections";
import { focusFieldElement } from "@/lib/utils";
import {
  hasImportedSecretsRecovery,
  inspectImportedSecretsRecovery,
  missingSecretChannelsNotice,
  type ImportedSecretsRecoverySummary,
} from "@/lib/validation";
import { useDirtySync, useDraftSync } from "@/features/admin/use-draft-sync";
import { bi } from "../ops-shared";
import { AgentSection } from "./AgentSection";
import { ConfirmSensitiveSaveDialog } from "./ConfirmSensitiveSaveDialog";
import { CredentialsSection } from "./CredentialsSection";
import { SecuritySection } from "./SecuritySection";
import { SiteSection } from "./SiteSection";
import { SystemSection } from "./SystemSection";
import {
  buildSettingsDiffPayload,
  loadStoredImportRecovery,
  makeBasicSettingsDraft,
  normalizeAdminPathCompare,
  redirectIfAdminPathChanged,
  storeImportRecovery,
  type AdminAuthDraft,
  type BasicSettingsDraft,
} from "./settings-model";
import {
  BASIC_ERROR_ELEMENT_IDS,
  mapServerErrorSections,
  validateBasicSettings,
  type BasicFieldErrors,
} from "./settings-validation";

export const SettingsPage = memo(function SettingsPage({
  settings,
  section,
  saving: externalSaving = false,
  systemUpdateInfo,
  refreshingSystemUpdate,
  startingSystemUpdate,
  onSave,
  onExport,
  onImport,
  onRefreshSystemUpdate,
  onTriggerSystemUpdate,
  onRequestSectionChange,
  onValidationErrorSectionsChange,
  onDirtyChange,
  onNavigate,
}: SettingsPageProps) {
  const { locale } = useI18n();
  const [draft, setDraft] = useState<BasicSettingsDraft>(() => makeBasicSettingsDraft(settings));
  const [fieldErrors, setFieldErrors] = useState<BasicFieldErrors>({});
  const [errorSections, setErrorSections] = useState<readonly string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [importRecovery, setImportRecovery] = useState<ImportedSecretsRecoverySummary | null>(() =>
    loadStoredImportRecovery()
  );

  const isBusy = isSaving || externalSaving || isImporting;
  const settingsLoaded = settings !== null;
  const sourceSig = useMemo(() => JSON.stringify(makeBasicSettingsDraft(settings)), [settings]);
  const draftSig = useMemo(() => JSON.stringify(draft), [draft]);

  const resetDraft = useCallback(() => {
    setDraft(makeBasicSettingsDraft(settings));
    setFieldErrors({});
    setErrorSections([]);
  }, [settings]);

  const { isDirty, absorb, discard } = useDraftSync({
    draftSignature: draftSig,
    sourceSignature: sourceSig,
    isBusy,
    onReset: resetDraft,
    conflictMessage: bi(
      locale,
      "服务端基础设置已更新，当前未保存修改已保留。",
      "Server settings changed remotely; your unsaved edits were preserved."
    ),
  });

  useDirtySync(onDirtyChange, isDirty);

  useEffect(() => {
    onValidationErrorSectionsChange(errorSections);
  }, [errorSections, onValidationErrorSectionsChange]);

  useEffect(() => () => onValidationErrorSectionsChange([]), [onValidationErrorSectionsChange]);

  const activeSection = resolveAdminSection("settings", section) || "credentials";

  const handleFieldChange = <K extends keyof BasicSettingsDraft>(
    field: K,
    value: BasicSettingsDraft[K]
  ) => {
    if (isBusy) return;
    setDraft((prev) => ({ ...prev, [field]: value }));
    setFieldErrors((prev) => {
      if (!(field in prev) && field !== "adminPass") return prev;
      const next = { ...prev };
      delete next[field as keyof BasicFieldErrors];
      if (field === "adminPass") delete next.adminPassConfirm;
      if (field === "turnstileSiteKey" || field === "turnstileSecretKey") {
        delete next.turnstileSiteKey;
        delete next.turnstileSecretKey;
      }
      return next;
    });
  };

  const handleAuthChange = <K extends keyof AdminAuthDraft>(field: K, value: AdminAuthDraft[K]) => {
    if (isBusy) return;
    setDraft((prev) => ({ ...prev, adminAuth: { ...prev.adminAuth, [field]: value } }));
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.githubClientID;
      delete next.githubClientSecret;
      delete next.githubAllowlist;
      delete next.oidcIssuerURL;
      delete next.oidcClientID;
      delete next.oidcClientSecret;
      delete next.oidcAllowlist;
      return next;
    });
  };

  const applyValidationFailure = (): boolean => {
    const failure = validateBasicSettings(draft, settings, locale);
    if (!failure) return false;
    setFieldErrors(failure.fieldErrors);
    setErrorSections([failure.section]);
    if (failure.section !== activeSection) onRequestSectionChange(failure.section);
    if (failure.firstField) focusFieldElement(BASIC_ERROR_ELEMENT_IDS[failure.firstField]);
    toast.error(failure.error);
    return true;
  };

  const persistSettings = async () => {
    if (isBusy || !settingsLoaded || applyValidationFailure()) return;
    const payload = buildSettingsDiffPayload(draft, settings);
    if (Object.keys(payload).length === 0) {
      absorb(draftSig);
      return;
    }

    const prevPath = settings?.admin_path || "";
    const prevUser = settings?.admin_user || "";
    setIsSaving(true);
    try {
      const next = await onSave(payload);
      const canonical = makeBasicSettingsDraft(next);
      setDraft(canonical);
      setFieldErrors({});
      setErrorSections([]);
      absorb(JSON.stringify(canonical));

      const notes = [bi(locale, "基础设置已保存", "Settings saved")];
      if (next.admin_path && next.admin_path !== prevPath) {
        notes.push(
          bi(
            locale,
            `后台路径已更新为 ${next.admin_path}，正在跳转…`,
            `Admin path changed to ${next.admin_path}, redirecting…`
          )
        );
      }
      if (next.admin_user && next.admin_user !== prevUser) {
        notes.push(bi(locale, "管理员用户名已变更", "Admin username updated"));
      }
      if (payload.admin_pass) notes.push(bi(locale, "密码已更新", "Password updated"));
      toast.success(notes.join(locale === "en-US" ? ". " : "，"));
      redirectIfAdminPathChanged(next.admin_path, prevPath);
    } catch (error) {
      const msg = getErrorMessage(error, bi(locale, "保存基础设置失败", "Failed to save settings"));
      const sectionsFromErr = mapServerErrorSections(msg);
      if (sectionsFromErr.length > 0) {
        setErrorSections(sectionsFromErr);
        if (!sectionsFromErr.includes(activeSection)) onRequestSectionChange(sectionsFromErr[0]);
      }
      if (!(error instanceof AdminApiError && error.status === 401)) toast.error(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const adminPathChanged =
    Boolean(draft.adminPath.trim()) &&
    normalizeAdminPathCompare(draft.adminPath) !==
      normalizeAdminPathCompare(settings?.admin_path || "");
  const disablingPassword =
    settings?.admin_auth?.password_login_enabled !== false && !draft.adminAuth.passwordLoginEnabled;

  const handleSaveRequest = () => {
    if (isBusy || !settingsLoaded || applyValidationFailure()) return;
    setFieldErrors({});
    setErrorSections([]);
    if (adminPathChanged || disablingPassword) {
      setConfirmSaveOpen(true);
      return;
    }
    void persistSettings();
  };

  const handleConfirmImport = async (payload: Record<string, unknown>) => {
    if (isBusy) return;
    const prevPath = settings?.admin_path || "";
    setIsImporting(true);
    try {
      const resp = await onImport(payload);
      const nextSettings = resp.settings ?? settings;
      const canonical = makeBasicSettingsDraft(nextSettings);
      setDraft(canonical);
      setFieldErrors({});
      setErrorSections([]);
      absorb(JSON.stringify(canonical));

      const recovery = inspectImportedSecretsRecovery(nextSettings);
      const needsRecovery = hasImportedSecretsRecovery(recovery);
      const missingNotice = missingSecretChannelsNotice(nextSettings, locale);
      toast.success(
        [bi(locale, "配置已导入", "Configuration imported"), missingNotice]
          .filter(Boolean)
          .join(locale === "en-US" ? ". " : "，")
      );
      if (nextSettings?.admin_path && nextSettings.admin_path !== prevPath) {
        if (needsRecovery) storeImportRecovery(recovery);
        if (redirectIfAdminPathChanged(nextSettings.admin_path, prevPath)) return;
      }
      setImportRecovery(needsRecovery ? recovery : null);
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(
          getErrorMessage(error, bi(locale, "导入配置失败", "Failed to import configuration"))
        );
      }
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="w-full space-y-10 pt-1 pb-8">
      {activeSection === "credentials" ? (
        <CredentialsSection
          draft={draft}
          savedAdminPath={settings?.admin_path || ""}
          fieldErrors={fieldErrors}
          disabled={isBusy}
          onChange={handleFieldChange}
        />
      ) : null}
      {activeSection === "security" ? (
        <SecuritySection
          draft={draft}
          settings={settings}
          fieldErrors={fieldErrors}
          disabled={isBusy}
          onChange={handleFieldChange}
          onAuthChange={handleAuthChange}
        />
      ) : null}
      {activeSection === "agent" ? (
        <AgentSection
          draft={draft}
          settings={settings}
          fieldErrors={fieldErrors}
          disabled={isBusy}
          onChange={handleFieldChange}
        />
      ) : null}
      {activeSection === "site" ? (
        <SiteSection
          draft={draft}
          fieldErrors={fieldErrors}
          disabled={isBusy}
          onChange={handleFieldChange}
        />
      ) : null}
      {activeSection === "system" ? (
        <SystemSection
          settings={settings}
          systemUpdateInfo={systemUpdateInfo}
          refreshingSystemUpdate={refreshingSystemUpdate}
          startingSystemUpdate={startingSystemUpdate}
          busy={isBusy}
          importing={isImporting}
          importRecovery={importRecovery}
          onDismissRecovery={() => setImportRecovery(null)}
          onRefreshSystemUpdate={onRefreshSystemUpdate}
          onTriggerSystemUpdate={onTriggerSystemUpdate}
          onExport={onExport}
          onConfirmImport={handleConfirmImport}
          onRequestSectionChange={onRequestSectionChange}
          onNavigate={onNavigate}
        />
      ) : null}

      <SaveBar
        dirty={isDirty}
        saving={isSaving || externalSaving}
        disabled={isBusy || !settingsLoaded}
        errorCount={Object.keys(fieldErrors).length}
        onSave={handleSaveRequest}
        onDiscard={discard}
      />

      <ConfirmSensitiveSaveDialog
        open={confirmSaveOpen}
        onOpenChange={setConfirmSaveOpen}
        adminPathChanged={adminPathChanged}
        nextAdminPath={normalizeAdminPathCompare(draft.adminPath)}
        disablingPassword={disablingPassword}
        onConfirm={() => {
          setConfirmSaveOpen(false);
          void persistSettings();
        }}
      />
    </div>
  );
});

export default SettingsPage;
