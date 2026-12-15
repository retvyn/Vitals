import { KeyRound, WifiOff, X } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { useI18n } from "@/lib/i18n";
import type { AdminPage } from "@/lib/types";
import type { ImportRecoveryNotice } from "./useAdminData";

export function AdminDisconnectBanner({
  visible,
  onReconnect,
}: {
  visible: boolean;
  onReconnect: () => void;
}) {
  const { t } = useI18n();
  if (!visible) return null;

  return (
    <Alert className="geist-card bg-card">
      <WifiOff aria-hidden="true" className="size-4 text-destructive" />
      <AlertTitle className="text-[13px] font-medium text-foreground">
        {t("admin.disconnectBannerTitle")}
      </AlertTitle>
      <AlertDescription className="text-[13px]">{t("admin.disconnectBannerDesc")}</AlertDescription>
      <AlertAction>
        <Button type="button" variant="outline" size="xs" onClick={onReconnect}>
          {t("common.retry")}
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function AdminImportRecoveryBanner({
  notice,
  onNavigate,
  onDismiss,
}: {
  notice: ImportRecoveryNotice | null;
  onNavigate: (page: AdminPage, section?: string | null) => void;
  onDismiss: () => void;
}) {
  const { locale, t } = useI18n();
  if (!notice) return null;
  const isEn = locale === "en-US";

  return (
    <Alert className="geist-card bg-card">
      <KeyRound aria-hidden="true" className="size-4 text-foreground" />
      <AlertTitle className="font-[450] text-foreground">
        {notice.channelsMessage ||
          (isEn
            ? "Imported config requires secret re-entry"
            : "导入的配置需要重新填写部分敏感密钥")}
      </AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-2 pt-1.5 text-[13px]">
        <span>{t("admin.settings.importDesc")}</span>
        {notice.summary.missingChannelCount > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => onNavigate("alerts", "channels")}
            className="font-mono text-[11px]"
          >
            {t("admin.alerts.section.channels")} ({notice.summary.missingChannelCount})
          </Button>
        ) : null}
        {notice.summary.disabledOAuthProviders.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => onNavigate("settings", "security")}
            className="font-mono text-[11px]"
          >
            {notice.summary.disabledOAuthProviders.join(" / ")}
          </Button>
        ) : null}
        {notice.summary.missingAIProviderCount > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => onNavigate("ai", null)}
            className="font-mono text-[11px]"
          >
            {t("admin.nav.ai")} ({notice.summary.missingAIProviderCount})
          </Button>
        ) : null}
      </AlertDescription>
      <AlertAction>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t("common.close")}
          onClick={onDismiss}
        >
          <X aria-hidden="true" className="size-3.5" />
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function AdminUnsavedDialog({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel();
      }}
    >
      <AlertDialogContent className="geist-card">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-[450] tracking-[-0.03em]">
            {t("common.leavePageTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>{t("common.leavePageDesc")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>{t("common.continueEditing")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {t("common.leaveWithoutSaving")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
