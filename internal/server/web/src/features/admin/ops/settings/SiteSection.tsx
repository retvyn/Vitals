import { useState } from "react";
import { TriangleMark } from "@/components/canvas";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { normalizePublicIconURL } from "@/lib/format";
import { LOCALE_OPTIONS, normalizeLocale, useI18n } from "@/lib/i18n";
import {
  EditorialBandStack,
  EditorialSectionGrid,
  OpsFieldRow,
  OpsSwitchRow,
  bi,
} from "../ops-shared";
import type { BasicSettingsDraft } from "./settings-model";
import type { BasicFieldErrors } from "./settings-validation";

export interface SiteSectionProps {
  draft: BasicSettingsDraft;
  fieldErrors: BasicFieldErrors;
  disabled: boolean;
  onChange: <K extends keyof BasicSettingsDraft>(field: K, value: BasicSettingsDraft[K]) => void;
}

export function SiteSection({ draft, fieldErrors, disabled, onChange }: SiteSectionProps) {
  const { locale, t } = useI18n();
  const [failedIconURL, setFailedIconURL] = useState("");
  const safeIconURL = normalizePublicIconURL(draft.siteIcon);
  const customIconURL = safeIconURL && failedIconURL !== safeIconURL ? safeIconURL : "";

  return (
    <EditorialBandStack>
      <EditorialSectionGrid
        title={bi(locale, "站点品牌", "Site Identity")}
        description={bi(
          locale,
          "自定义公开状态页标题、主副文案、图标与背景图。",
          "Customize public status page titles, favicon, and optional backdrop."
        )}
      >
        <OpsFieldRow
          label={t("admin.settings.publicUrl")}
          htmlFor="settings-public-url"
          hint={t("admin.settings.publicUrlHint")}
          error={fieldErrors.publicUrl}
          errorId="settings-public-url-error"
        >
          <Input
            id="settings-public-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={draft.publicUrl}
            disabled={disabled}
            placeholder="https://status.example.com"
            className="font-mono text-xs"
            aria-invalid={Boolean(fieldErrors.publicUrl) || undefined}
            onChange={(e) => onChange("publicUrl", e.target.value)}
          />
        </OpsFieldRow>

        <OpsFieldRow
          label={t("admin.settings.siteTitle")}
          htmlFor="settings-site-title"
          hint={bi(
            locale,
            "用于浏览器标签页与管理后台品牌名。",
            "Shown in browser tab title and admin console header."
          )}
        >
          <Input
            id="settings-site-title"
            value={draft.siteTitle}
            disabled={disabled}
            autoComplete="off"
            placeholder="Vitals"
            onChange={(e) => onChange("siteTitle", e.target.value)}
          />
        </OpsFieldRow>

        <OpsFieldRow
          label={t("admin.settings.homeTitle")}
          htmlFor="settings-home-title"
          hint={bi(
            locale,
            "显示在公开状态页顶栏左侧的主标题。",
            "Displayed as the primary title in the public status page header."
          )}
        >
          <Input
            id="settings-home-title"
            value={draft.homeTitle}
            disabled={disabled}
            autoComplete="off"
            placeholder="Vitals"
            onChange={(e) => onChange("homeTitle", e.target.value)}
          />
        </OpsFieldRow>

        <OpsFieldRow
          label={t("admin.settings.homeSubtitle")}
          htmlFor="settings-home-subtitle"
          hint={bi(
            locale,
            "显示在公开状态页顶栏主标题右侧的副标题。",
            "Displayed beside the primary title in the public status page header."
          )}
        >
          <Input
            id="settings-home-subtitle"
            value={draft.homeSubtitle}
            disabled={disabled}
            autoComplete="off"
            placeholder={bi(locale, "主机监控", "Server Monitor")}
            onChange={(e) => onChange("homeSubtitle", e.target.value)}
          />
        </OpsFieldRow>

        <OpsFieldRow
          label={t("admin.settings.siteIcon")}
          htmlFor="settings-site-icon"
          hint={bi(
            locale,
            "支持 http(s):// 或相对路径，留空用默认图标。",
            "Supports http(s):// or relative path. Blank uses default."
          )}
          error={fieldErrors.siteIcon}
          errorId="settings-site-icon-error"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-background shadow-[var(--geist-shadow-subtle-2)]">
              {customIconURL ? (
                <img
                  src={customIconURL}
                  alt={bi(locale, "站点图标预览", "Site icon preview")}
                  className="size-6 object-contain"
                  onError={() => {
                    if (safeIconURL) setFailedIconURL(safeIconURL);
                  }}
                />
              ) : (
                <TriangleMark
                  size={20}
                  label={bi(locale, "默认站点图标", "Default site icon")}
                  className="text-foreground"
                />
              )}
            </div>
            <Input
              id="settings-site-icon"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={draft.siteIcon}
              disabled={disabled}
              placeholder="https://example.com/favicon.svg"
              className="flex-1 font-mono text-xs"
              aria-invalid={Boolean(fieldErrors.siteIcon) || undefined}
              onChange={(e) => onChange("siteIcon", e.target.value)}
            />
          </div>
        </OpsFieldRow>

        <OpsFieldRow
          label={t("admin.settings.siteBg")}
          htmlFor="settings-site-background-image"
          hint={bi(locale, "留空不启用背景图。", "Leave blank for no background image.")}
          error={fieldErrors.siteBackgroundImage}
          errorId="settings-site-background-image-error"
        >
          <Input
            id="settings-site-background-image"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={draft.siteBackgroundImage}
            disabled={disabled}
            placeholder="https://example.com/backdrop.webp"
            className="font-mono text-xs"
            aria-invalid={Boolean(fieldErrors.siteBackgroundImage) || undefined}
            onChange={(e) => onChange("siteBackgroundImage", e.target.value)}
          />
        </OpsFieldRow>
      </EditorialSectionGrid>

      <EditorialSectionGrid
        title={bi(locale, "语言与地区分组", "Locale & Regions")}
        description={bi(
          locale,
          "设置公开页默认语言及按 ISO-2 地区代码的分组索引。",
          "Set default public language and automatic ISO-2 region grouping."
        )}
      >
        <OpsFieldRow
          label={t("locale.label")}
          htmlFor="settings-site-locale"
          hint={bi(
            locale,
            "新访客首次打开公开页的默认语言。",
            "Default language for first-time public visitors."
          )}
        >
          <Select
            value={draft.locale}
            disabled={disabled}
            onValueChange={(val) => onChange("locale", normalizeLocale(val))}
          >
            <SelectTrigger id="settings-site-locale" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LOCALE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </OpsFieldRow>

        <OpsSwitchRow
          label={t("admin.settings.regionGroup")}
          htmlFor="settings-region-group"
          hint={bi(
            locale,
            "按节点 ISO-2 地区代码生成二级分组。",
            "Group nodes by ISO-2 region code in public navigation."
          )}
        >
          <Switch
            id="settings-region-group"
            checked={draft.regionGroupEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => onChange("regionGroupEnabled", Boolean(checked))}
          />
        </OpsSwitchRow>

        <OpsSwitchRow
          label={t("admin.settings.showConsoleButton")}
          htmlFor="settings-show-console-button"
          hint={bi(
            locale,
            "在公开状态页顶栏右侧显示进入管理后台的快捷按钮。",
            "Show a shortcut button to the Admin Console in the public page topbar."
          )}
        >
          <Switch
            id="settings-show-console-button"
            checked={draft.showConsoleButton}
            disabled={disabled}
            onCheckedChange={(checked) => onChange("showConsoleButton", Boolean(checked))}
          />
        </OpsSwitchRow>
      </EditorialSectionGrid>
    </EditorialBandStack>
  );
}
