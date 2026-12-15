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
import { useI18n } from "@/lib/i18n";
import { bi } from "../ops-shared";

export interface ConfirmSensitiveSaveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminPathChanged: boolean;
  nextAdminPath: string;
  disablingPassword: boolean;
  onConfirm: () => void;
}

export function ConfirmSensitiveSaveDialog({
  open,
  onOpenChange,
  adminPathChanged,
  nextAdminPath,
  disablingPassword,
  onConfirm,
}: ConfirmSensitiveSaveDialogProps) {
  const { locale, t } = useI18n();

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {bi(locale, "确认保存高风险更改？", "Confirm Sensitive Changes?")}
          </AlertDialogTitle>
          <AlertDialogDescription className="space-y-2">
            {adminPathChanged ? (
              <span className="block">
                {bi(locale, "后台路径将变更为 ", "Admin path will change to ")}
                <code className="rounded-[2px] bg-secondary px-1 py-0.5 font-mono text-xs text-foreground">
                  {nextAdminPath}
                </code>
                {bi(
                  locale,
                  "，原路径会立即失效。",
                  " and the old URL will immediately return 404."
                )}
              </span>
            ) : null}
            {disablingPassword ? (
              <span className="block">
                {bi(
                  locale,
                  "密码登录将被关闭；请确保已验证 OAuth / OIDC 登录可用以免锁出后台。",
                  "Password login will be disabled. Verify OAuth/OIDC sign-in before logging out to prevent lockout."
                )}
              </span>
            ) : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant={disablingPassword ? "destructive" : "default"}
            onClick={onConfirm}
          >
            {t("common.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
