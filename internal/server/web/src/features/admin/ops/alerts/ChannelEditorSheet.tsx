import { useState } from "react";
import { Loader2, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import type { AlertRuleDraft } from "@/lib/alert-rules";
import { testNotifyChannelDraft } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  CHANNEL_TYPE_SPECS,
  toggleChannelSecretClear,
  validateChannelDraft,
  type ChannelDraft,
  type ChannelFieldSpec,
} from "@/lib/notify-channels";
import type { ChannelTestResult } from "@/lib/types";
import { focusFieldElement } from "@/lib/utils";
import { MonochromeChannelIcon, OpsNotice, SheetFieldLabel, bi } from "../ops-shared";
import { ChannelFieldControl } from "./ChannelFieldControl";
import {
  buildNotifyChannelPayload,
  channelDisplayName,
  channelTypeLabel,
  copyChannelDraft,
  ruleDisplayName,
} from "./alerts-model";

export interface ChannelEditorSheetProps {
  open: boolean;
  channel: ChannelDraft;
  isNew: boolean;
  referencingRules?: AlertRuleDraft[];
  initialErrors?: Record<string, string>;
  onDone: (draft: ChannelDraft) => void;
  onDelete?: () => void;
  onTestResult: (channelId: string, result: ChannelTestResult) => void;
  onClose: () => void;
}

export function ChannelEditorSheet({
  open,
  channel,
  isNew,
  referencingRules = [],
  initialErrors,
  onDone,
  onDelete,
  onTestResult,
  onClose,
}: ChannelEditorSheetProps) {
  const { locale, t } = useI18n();
  const isEn = locale === "en-US";
  const [form, setForm] = useState<ChannelDraft>(() => copyChannelDraft(channel));
  const [errors, setErrors] = useState<Record<string, string>>(() => ({
    ...(initialErrors || {}),
  }));
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ChannelTestResult | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const spec = CHANNEL_TYPE_SPECS[form.type];
  const allowPrivate = form.config.allow_private === "true";

  const setFieldValue = (field: ChannelFieldSpec, val: string) => {
    setForm((cur) =>
      field.secret
        ? { ...cur, secrets: { ...cur.secrets, [field.key]: val } }
        : { ...cur, config: { ...cur.config, [field.key]: val } }
    );
    setTestResult(null);
    setErrors((cur) => (cur[field.key] ? { ...cur, [field.key]: "" } : cur));
  };

  const handleToggleClear = (fieldKey: string) => {
    setForm((cur) => toggleChannelSecretClear(cur, fieldKey));
    setTestResult(null);
  };

  const handleTest = async () => {
    if (testing) return;
    const nextErrors = validateChannelDraft(form, locale);
    const firstKey = Object.keys(nextErrors)[0];
    if (firstKey) {
      setErrors(nextErrors);
      focusFieldElement(`notify-channel-${firstKey}`);
      return;
    }
    setErrors({});
    setTestResult(null);
    setTesting(true);
    try {
      const res = await testNotifyChannelDraft(buildNotifyChannelPayload(form));
      const stamped: ChannelTestResult = { ...res, at: res.at || Math.floor(Date.now() / 1000) };
      setTestResult(stamped);
      setForm((cur) => ({ ...cur, lastTest: stamped }));
      onTestResult(form.id, stamped);
    } catch (error) {
      setTestResult({
        at: Math.floor(Date.now() / 1000),
        ok: false,
        error: getErrorMessage(error, bi(locale, "测试发送失败", "Test delivery failed")),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDone = () => {
    if (testing) return;
    const nextErrors = validateChannelDraft(form, locale);
    const firstKey = Object.keys(nextErrors)[0];
    if (firstKey) {
      setErrors(nextErrors);
      focusFieldElement(`notify-channel-${firstKey}`);
      return;
    }
    onDone(copyChannelDraft(form));
  };

  return (
    <Sheet open={open} onOpenChange={(next) => !next && !testing && onClose()}>
      <SheetContent
        side="center"
        className="flex max-h-[min(86vh,760px)] flex-col gap-0 bg-background p-0 sm:max-w-[600px]"
      >
        <SheetHeader className="border-b border-border px-6 py-5">
          <SheetTitle className="flex items-center gap-2.5 font-heading text-[18px] leading-[1.3] font-medium tracking-[-0.02em]">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-[6px] bg-background shadow-[var(--geist-shadow-subtle-2)]">
              <MonochromeChannelIcon type={form.type} className="size-4" />
            </span>
            <span className="truncate">
              {isNew ? t("admin.alerts.addChannel") : channelDisplayName(form, locale)}
            </span>
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            {channelTypeLabel(form.type, locale)}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <SheetFieldLabel htmlFor="notify-channel-name">
                {t("admin.alerts.channelName")}
              </SheetFieldLabel>
              <Input
                id="notify-channel-name"
                value={form.name}
                disabled={testing}
                placeholder={channelTypeLabel(form.type, locale)}
                onChange={(e) => {
                  setForm((cur) => ({ ...cur, name: e.target.value }));
                  setTestResult(null);
                }}
              />
            </div>

            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <SheetFieldLabel htmlFor="notify-channel-enabled">
                  {t("common.enabled")}
                </SheetFieldLabel>
                <p className="text-[12px] text-muted-foreground">
                  {bi(locale, "停用后不再投递告警。", "Disabled channels receive no alerts.")}
                </p>
              </div>
              <Switch
                id="notify-channel-enabled"
                checked={form.enabled}
                disabled={testing}
                onCheckedChange={(checked) =>
                  setForm((cur) => ({ ...cur, enabled: Boolean(checked) }))
                }
              />
            </div>

            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <SheetFieldLabel htmlFor="notify-channel-allow-private">
                  {bi(locale, "允许内网 / 私有地址", "Allow Private / LAN Addresses")}
                </SheetFieldLabel>
                <p className="text-[12px] text-muted-foreground">
                  {bi(
                    locale,
                    "默认阻止私有网络与本机地址。",
                    "Private and local network addresses are blocked by default."
                  )}
                </p>
              </div>
              <Switch
                id="notify-channel-allow-private"
                checked={allowPrivate}
                disabled={testing}
                onCheckedChange={(checked) => {
                  setForm((cur) => ({
                    ...cur,
                    config: { ...cur.config, allow_private: checked ? "true" : "" },
                  }));
                  setTestResult(null);
                }}
              />
            </div>

            {allowPrivate ? (
              <OpsNotice title={bi(locale, "已允许内网地址访问", "Private / LAN egress enabled")}>
                {bi(
                  locale,
                  "仅对受信任的内网 Webhook 或 SMTP 服务器开启。",
                  "Only enable for trusted internal Webhook or SMTP servers."
                )}
              </OpsNotice>
            ) : null}
          </div>

          {spec.groups.map((group) => (
            <div key={group.title} className="space-y-4">
              <Separator />
              <div className="text-[12px] font-medium text-muted-foreground">
                {isEn ? group.titleEn || group.title : group.title}
              </div>
              {group.fields.map((field) => (
                <ChannelFieldControl
                  key={field.key}
                  field={field}
                  form={form}
                  error={errors[field.key]}
                  disabled={testing}
                  onChange={setFieldValue}
                  onToggleClear={handleToggleClear}
                />
              ))}
            </div>
          ))}
        </div>

        <SheetFooter className="flex-col gap-3 border-t border-border bg-background/60 px-6 py-3.5">
          {testResult ? (
            <div
              role="status"
              className={`flex w-full items-start gap-2 rounded-[6px] bg-card px-3 py-2 font-mono text-xs tabular-nums ${
                testResult.ok
                  ? "text-foreground shadow-[var(--geist-shadow-subtle-2)]"
                  : "text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]"
              }`}
            >
              {testResult.ok ? (
                <span aria-hidden="true" className="shrink-0 text-[var(--ink-terminal)]">
                  ✓
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className="mt-[5px] size-1.5 shrink-0 rounded-full bg-destructive"
                />
              )}
              <span className="min-w-0 break-all">
                {testResult.ok
                  ? t("admin.alerts.lastTestOk", { ms: testResult.latency_ms ?? 0 })
                  : t("admin.alerts.lastTestFail", {
                      error: testResult.error || bi(locale, "未知错误", "Unknown error"),
                    })}
              </span>
            </div>
          ) : null}

          {confirmingDelete && onDelete ? (
            <div className="w-full space-y-2.5 rounded-[6px] bg-card p-3 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]">
              <p className="text-xs text-foreground">
                {referencingRules.length > 0
                  ? bi(
                      locale,
                      `该渠道仍被 ${referencingRules.length} 条规则引用（${referencingRules.map((r) => ruleDisplayName(r, locale)).join("、")}），删除后将自动移除引用。`,
                      `Referenced by ${referencingRules.length} ${referencingRules.length === 1 ? "rule" : "rules"} (${referencingRules.map((r) => ruleDisplayName(r, locale)).join(", ")}). Deleting removes it from ${referencingRules.length === 1 ? "that rule" : "those rules"}.`
                    )
                  : bi(
                      locale,
                      `确认删除渠道「${channelDisplayName(form, locale)}」？`,
                      `Delete channel "${channelDisplayName(form, locale)}"?`
                    )}
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testing}
                  onClick={() => setConfirmingDelete(false)}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={testing}
                  onClick={() => {
                    setConfirmingDelete(false);
                    onDelete();
                  }}
                >
                  {bi(locale, "确认删除", "Delete Channel")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              {!isNew && onDelete ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={testing}
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 className="size-3.5" />
                  <span>{t("common.delete")}</span>
                </Button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testing}
                  onClick={onClose}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={testing}
                  onClick={() => void handleTest()}
                >
                  {testing ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Send className="size-3.5" />
                  )}
                  <span>{testing ? t("common.testing") : t("admin.alerts.testSend")}</span>
                </Button>
                <Button type="button" size="sm" disabled={testing} onClick={handleDone}>
                  {isNew
                    ? bi(locale, "添加渠道", "Add Channel")
                    : bi(locale, "保存渠道", "Save Channel")}
                </Button>
              </div>
            </div>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
