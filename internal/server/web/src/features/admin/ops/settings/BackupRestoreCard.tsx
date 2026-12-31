import { useRef, useState } from "react";
import { ArrowUpRight, Download, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { AdminNavigateFn } from "@/features/admin/page-contracts";
import { AdminApiError } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { redactSecretsInObject, type ImportedSecretsRecoverySummary } from "@/lib/validation";
import { EditorialSectionGrid, OpsNotice, bi } from "../ops-shared";

interface PendingImportPreview {
  fileName: string;
  payload: Record<string, unknown>;
  previewText: string;
  summary: string;
}

function summarizeImportPayload(
  payload: Record<string, unknown>,
  locale: "zh-CN" | "en-US"
): string {
  const s = (payload.settings as Record<string, unknown> | undefined) ?? {};
  const rules = Array.isArray(s.alert_rules) ? s.alert_rules.length : 0;
  const channels = Array.isArray(s.notify_channels) ? s.notify_channels.length : 0;
  const profiles =
    payload.profiles && typeof payload.profiles === "object"
      ? Object.keys(payload.profiles as Record<string, unknown>).length
      : 0;
  return locale === "en-US"
    ? `${profiles} ${profiles === 1 ? "node profile" : "node profiles"}, ${rules} ${rules === 1 ? "alert rule" : "alert rules"}, ${channels} ${channels === 1 ? "channel" : "channels"}`
    : `${profiles} 个节点配置、${rules} 条告警规则、${channels} 个通知渠道`;
}

export interface BackupRestoreCardProps {
  busy: boolean;
  importing: boolean;
  importRecovery: ImportedSecretsRecoverySummary | null;
  onDismissRecovery: () => void;
  onExport: () => Promise<void>;
  onConfirmImport: (payload: Record<string, unknown>) => Promise<void>;
  onRequestSectionChange: (section: string) => void;
  onNavigate: AdminNavigateFn;
}

export function BackupRestoreCard({
  busy,
  importing,
  importRecovery,
  onDismissRecovery,
  onExport,
  onConfirmImport,
  onRequestSectionChange,
  onNavigate,
}: BackupRestoreCardProps) {
  const { locale, t } = useI18n();
  const [exporting, setExporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImportPreview | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = async (file: File) => {
    if (fileInputRef.current) fileInputRef.current.value = "";
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(
          bi(locale, "配置文件必须为 JSON 对象。", "Config file must be a JSON object.")
        );
      }
      const record = parsed as Record<string, unknown>;
      const pretty = JSON.stringify(redactSecretsInObject(record), null, 2);
      setPendingImport({
        fileName: file.name,
        payload: record,
        previewText: pretty.length > 6000 ? `${pretty.slice(0, 6000)}\n…` : pretty,
        summary: summarizeImportPayload(record, locale),
      });
    } catch (error) {
      toast.error(
        getErrorMessage(
          error,
          bi(locale, "配置文件不是有效的 JSON。", "Invalid JSON configuration file.")
        )
      );
    }
  };

  const handleExportClick = async () => {
    setExporting(true);
    try {
      await onExport();
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, bi(locale, "导出配置失败", "Failed to export config")));
      }
    } finally {
      setExporting(false);
    }
  };

  const recoveryChecklist = importRecovery ? (
    <OpsNotice
      title={bi(
        locale,
        "导入完成：请补全以下已脱敏密钥",
        "Import complete: re-enter redacted secrets"
      )}
    >
      <div className="space-y-3 pt-1">
        <ul className="list-disc space-y-1 pl-4 text-xs leading-[1.6] text-foreground">
          {importRecovery.missingChannelCount > 0 ? (
            <li>
              {bi(
                locale,
                `${importRecovery.missingChannelCount} 个通知渠道缺少必填密钥（已自动停用）。`,
                `${importRecovery.missingChannelCount} notification ${importRecovery.missingChannelCount === 1 ? "channel is" : "channels are"} missing required secrets (disabled).`
              )}
            </li>
          ) : null}
          {importRecovery.disabledOAuthProviders.length > 0 ? (
            <li>
              {bi(
                locale,
                `OAuth / OIDC 缺少 Client Secret（已自动停用）：${importRecovery.disabledOAuthProviders.join("、")}`,
                `OAuth/OIDC missing Client Secret (disabled): ${importRecovery.disabledOAuthProviders.join(", ")}`
              )}
            </li>
          ) : null}
          {importRecovery.missingAIProviderCount > 0 ? (
            <li>
              {bi(
                locale,
                `${importRecovery.missingAIProviderCount} 个 AI 服务商缺少 API Key。`,
                `${importRecovery.missingAIProviderCount} AI ${importRecovery.missingAIProviderCount === 1 ? "provider is" : "providers are"} missing an API key.`
              )}
            </li>
          ) : null}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          {importRecovery.missingChannelCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onNavigate("alerts", "channels")}
            >
              <span>{bi(locale, "前往渠道设置", "Open Channels")}</span>
              <ArrowUpRight className="size-3" />
            </Button>
          ) : null}
          {importRecovery.disabledOAuthProviders.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onRequestSectionChange("security")}
            >
              <span>{bi(locale, "前往安全设置", "Open Security")}</span>
              <ArrowUpRight className="size-3" />
            </Button>
          ) : null}
          {importRecovery.missingAIProviderCount > 0 ? (
            <Button type="button" variant="outline" size="xs" onClick={() => onNavigate("ai")}>
              <span>{bi(locale, "前往运维助手", "Open AI Assistant")}</span>
              <ArrowUpRight className="size-3" />
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="xs" onClick={onDismissRecovery}>
            {bi(locale, "知道了", "Dismiss")}
          </Button>
        </div>
      </div>
    </OpsNotice>
  ) : null;

  return (
    <>
      <EditorialSectionGrid
        title={t("admin.settings.backup")}
        description={bi(
          locale,
          "备份当前设置或从历史备份文件恢复。",
          "Back up your configuration or restore from a saved file."
        )}
        afterCard={recoveryChecklist}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {bi(locale, "导出配置快照", "Export Configuration Snapshot")}
            </div>
            <p className="text-[12px] leading-[1.45] text-muted-foreground">
              {t("admin.settings.exportDesc")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || exporting}
            onClick={() => void handleExportClick()}
          >
            {exporting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            <span>{t("common.export")}</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {bi(locale, "导入配置快照", "Import Configuration Snapshot")}
            </div>
            <p className="text-[12px] leading-[1.45] text-muted-foreground">
              {t("admin.settings.importDesc")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || importing}
            onClick={() => fileInputRef.current?.click()}
          >
            {importing ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5" />
            )}
            <span>{importing ? bi(locale, "导入中…", "Importing…") : t("common.import")}</span>
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFileChange(file);
            }}
          />
        </div>
      </EditorialSectionGrid>

      <AlertDialog
        open={pendingImport !== null}
        onOpenChange={(open) => !open && setPendingImport(null)}
      >
        <AlertDialogContent className="sm:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {bi(locale, "确认导入配置快照？", "Confirm Configuration Import?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingImport
                ? bi(
                    locale,
                    `文件「${pendingImport.fileName}」（${pendingImport.summary}）。导入不会包含敏感密钥，迁移至新实例后缺失密钥的渠道与 OAuth 将自动停用。`,
                    `File "${pendingImport.fileName}" (${pendingImport.summary}). Exported snapshots omit secrets; channels and OAuth providers without stored secrets will be disabled.`
                  )
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pendingImport ? (
            <div className="overflow-hidden rounded-[6px] bg-background shadow-[var(--geist-shadow-subtle-2)]">
              <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
                <span>{bi(locale, "配置预览", "Configuration preview")}</span>
                <span className="font-mono text-[11px]">{pendingImport.fileName}</span>
              </div>
              <pre className="max-h-56 overflow-auto p-3 font-mono text-[11px] leading-[1.6] text-foreground">
                {pendingImport.previewText}
              </pre>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={importing}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={importing}
              onClick={() => {
                if (!pendingImport) return;
                const payload = pendingImport.payload;
                setPendingImport(null);
                void onConfirmImport(payload);
              }}
            >
              {bi(locale, "确认导入", "Confirm Import")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
