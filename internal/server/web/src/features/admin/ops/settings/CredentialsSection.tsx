import { SensitiveInput } from "@/components/shared";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import {
  EditorialBandStack,
  EditorialSectionGrid,
  OpsFieldRow,
  OpsNotice,
  bi,
} from "../ops-shared";
import type { BasicSettingsDraft } from "./settings-model";
import type { BasicFieldErrors } from "./settings-validation";

export interface CredentialsSectionProps {
  draft: BasicSettingsDraft;
  savedAdminPath: string;
  fieldErrors: BasicFieldErrors;
  disabled: boolean;
  onChange: <K extends keyof BasicSettingsDraft>(field: K, value: BasicSettingsDraft[K]) => void;
}

export function CredentialsSection({
  draft,
  savedAdminPath,
  fieldErrors,
  disabled,
  onChange,
}: CredentialsSectionProps) {
  const { locale, t } = useI18n();
  const pathChanged =
    Boolean(draft.adminPath.trim()) &&
    draft.adminPath.trim().replace(/\/+$/, "") !== savedAdminPath.trim().replace(/\/+$/, "");

  return (
    <EditorialBandStack>
      <EditorialSectionGrid
        title={bi(locale, "后台入口", "Console Entry")}
        description={bi(
          locale,
          "自定义管理后台访问路径，保存后旧地址立即返回 404。",
          "Customize the admin entry route. The previous path immediately returns 404 after save."
        )}
        afterCard={
          pathChanged ? (
            <OpsNotice title={bi(locale, "保存后将切换入口路径", "Admin path will change on save")}>
              {bi(
                locale,
                `将切换至 ${draft.adminPath.trim()} 并自动跳转，请同步更新反向代理规则。`,
                `Will move to ${draft.adminPath.trim()} and redirect automatically. Keep proxy rules aligned.`
              )}
            </OpsNotice>
          ) : null
        }
      >
        <OpsFieldRow
          label={t("admin.settings.adminPath")}
          htmlFor="settings-admin-path"
          hint={bi(
            locale,
            "以 / 开头，避开公开监控接口。",
            "Must start with / and avoid public API routes."
          )}
          error={fieldErrors.adminPath}
          errorId="settings-admin-path-error"
          required
        >
          <Input
            id="settings-admin-path"
            value={draft.adminPath}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(fieldErrors.adminPath) || undefined}
            placeholder="/admin"
            className="font-mono text-xs"
            onChange={(e) => onChange("adminPath", e.target.value)}
          />
        </OpsFieldRow>
      </EditorialSectionGrid>

      <EditorialSectionGrid
        title={bi(locale, "管理员账户", "Administrator Account")}
        description={bi(
          locale,
          "修改用户名或密码将轮换签发盐值并吊销历史会话。",
          "Updating username or password rotates the signing salt and revokes older sessions."
        )}
      >
        <OpsFieldRow
          label={t("admin.settings.adminUser")}
          htmlFor="settings-admin-user"
          error={fieldErrors.adminUser}
          errorId="settings-admin-user-error"
          required
        >
          <Input
            id="settings-admin-user"
            value={draft.adminUser}
            disabled={disabled}
            autoComplete="username"
            aria-invalid={Boolean(fieldErrors.adminUser) || undefined}
            onChange={(e) => onChange("adminUser", e.target.value)}
          />
        </OpsFieldRow>

        <OpsFieldRow
          label={t("admin.settings.adminPass")}
          htmlFor="settings-admin-pass"
          hint={bi(locale, "留空保持当前密码。", "Leave blank to keep current password.")}
        >
          <SensitiveInput
            id="settings-admin-pass"
            value={draft.adminPass}
            disabled={disabled}
            isSet={true}
            placeholder={bi(locale, "留空保持当前密码", "Leave blank to keep existing password")}
            onChange={(val) => onChange("adminPass", val)}
          />
        </OpsFieldRow>

        <OpsFieldRow
          label={bi(locale, "确认新密码", "Confirm New Password")}
          htmlFor="settings-admin-pass-confirm"
          error={fieldErrors.adminPassConfirm}
          errorId="settings-admin-pass-confirm-error"
        >
          <SensitiveInput
            id="settings-admin-pass-confirm"
            value={draft.adminPassConfirm}
            disabled={disabled || !draft.adminPass}
            invalid={Boolean(fieldErrors.adminPassConfirm)}
            placeholder={bi(locale, "再次输入新密码", "Re-enter new password")}
            onChange={(val) => onChange("adminPassConfirm", val)}
          />
        </OpsFieldRow>
      </EditorialSectionGrid>
    </EditorialBandStack>
  );
}
