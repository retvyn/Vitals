import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { SaveBar } from "@/components/shared";
import type { AlertsPageProps } from "@/features/admin/page-contracts";
import {
  OFFLINE_ALERT_RULE_ID,
  buildRulePayload,
  copyRuleDraft,
  type AlertRuleDraft,
} from "@/lib/alert-rules";
import { AdminApiError, testNotifyChannelDraft } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { validateChannelDraft, type ChannelDraft } from "@/lib/notify-channels";
import { resolveAdminSection } from "@/lib/sections";
import type { ChannelTestResult, NotifyChannelType, SettingsUpdate } from "@/lib/types";
import { focusFieldElement } from "@/lib/utils";
import { useDirtySync, useDraftSync } from "@/features/admin/use-draft-sync";
import { bi } from "../ops-shared";
import { AlertPolicySection } from "./AlertPolicySection";
import { AlertRuleSheet } from "./AlertRuleSheet";
import { ChannelCompletenessAlert } from "./ChannelCompletenessAlert";
import { ChannelDeleteDialog } from "./ChannelDeleteDialog";
import { ChannelEditorSheet } from "./ChannelEditorSheet";
import { NotifyChannelsSection } from "./NotifyChannelsSection";
import {
  alertsDraftSignature,
  buildNotifyChannelPayload,
  channelMissingFields,
  createDefaultRuleDraft,
  createNewChannelDraft,
  extractRuleErrorMap,
  makeAlertsDraft,
  validateAlertsBundle,
  type AlertsDraftBundle,
} from "./alerts-model";

export function AlertsPage({
  settings,
  nodes,
  section,
  saving: externalSaving,
  onSave,
  onRequestSectionChange,
  onValidationErrorSectionsChange,
  onDirtyChange,
}: AlertsPageProps) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<AlertsDraftBundle>(() => makeAlertsDraft(settings));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [editingRule, setEditingRule] = useState<AlertRuleDraft | null>(null);
  const [editingChannel, setEditingChannel] = useState<ChannelDraft | null>(null);
  const [channelSheetErrors, setChannelSheetErrors] = useState<Record<string, string>>({});
  const [pendingDeleteChannel, setPendingDeleteChannel] = useState<ChannelDraft | null>(null);
  const [testingChannelId, setTestingChannelId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const isBusy = isSaving || externalSaving || testingChannelId !== null;
  const settingsLoaded = settings !== null;
  const sourceSig = useMemo(() => alertsDraftSignature(makeAlertsDraft(settings)), [settings]);
  const draftSig = useMemo(() => alertsDraftSignature(draft), [draft]);

  const resetDraft = useCallback(() => {
    setDraft(makeAlertsDraft(settings));
    setFieldErrors({});
    setEditingRule(null);
    setEditingChannel(null);
  }, [settings]);

  const { isDirty, absorb, discard } = useDraftSync({
    draftSignature: draftSig,
    sourceSignature: sourceSig,
    isBusy: isBusy || editingRule !== null || editingChannel !== null,
    onReset: resetDraft,
    conflictMessage: bi(
      locale,
      "服务端告警配置已更新，当前未保存修改已保留。",
      "Server alert settings updated remotely; your unsaved edits were preserved."
    ),
  });

  useDirtySync(onDirtyChange, isDirty);

  useEffect(() => {
    const secs = new Set<string>();
    for (const [key, msg] of Object.entries(fieldErrors)) {
      if (!msg) continue;
      secs.add(key === "offlineMinutes" || key.startsWith("rule:") ? "policy" : "channels");
    }
    onValidationErrorSectionsChange(Array.from(secs));
  }, [fieldErrors, onValidationErrorSectionsChange]);

  useEffect(() => () => onValidationErrorSectionsChange([]), [onValidationErrorSectionsChange]);

  const activeSection = resolveAdminSection("alerts", section) || "policy";

  const channelCompleteness = useMemo(() => {
    const enabled = draft.channels.filter((ch) => ch.enabled);
    return {
      enabled: enabled.length,
      incomplete: enabled.filter((ch) => channelMissingFields(ch).length > 0).length,
    };
  }, [draft.channels]);

  const pendingChannelRefs = useMemo(
    () =>
      pendingDeleteChannel
        ? draft.rules.filter((r) => r.channelIds.includes(pendingDeleteChannel.id))
        : [],
    [draft.rules, pendingDeleteChannel]
  );

  const applyChannelTestResult = (channelId: string, result: ChannelTestResult) => {
    setDraft((cur) => ({
      ...cur,
      channels: cur.channels.map((ch) => (ch.id === channelId ? { ...ch, lastTest: result } : ch)),
    }));
  };

  const handleRowTestChannel = async (channel: ChannelDraft) => {
    if (isBusy) return;
    const errs = validateChannelDraft(channel, locale);
    if (Object.keys(errs).length > 0) {
      setChannelSheetErrors(errs);
      setEditingChannel(channel);
      return;
    }
    setTestingChannelId(channel.id);
    try {
      const res = await testNotifyChannelDraft(buildNotifyChannelPayload(channel));
      const stamped: ChannelTestResult = { ...res, at: res.at || Math.floor(Date.now() / 1000) };
      applyChannelTestResult(channel.id, stamped);
      if (stamped.ok) toast.success(t("admin.alerts.lastTestOk", { ms: stamped.latency_ms ?? 0 }));
      else toast.error(stamped.error || bi(locale, "测试发送失败", "Test delivery failed"));
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, bi(locale, "测试发送失败", "Test delivery failed")));
      }
    } finally {
      setTestingChannelId(null);
    }
  };

  const openChannelEditor = (channel: ChannelDraft) => {
    const isEn = locale === "en-US";
    const errs: Record<string, string> = {};
    for (const f of channelMissingFields(channel)) {
      const label = isEn ? f.labelEn || f.label : f.label;
      errs[f.key] = isEn
        ? f.requiredErrorEn || `${label} is required.`
        : f.requiredError || `请输入${f.label}。`;
    }
    setChannelSheetErrors(errs);
    setEditingChannel(channel);
  };

  const commitChannel = (nextChannel: ChannelDraft) => {
    setDraft((cur) => {
      const idx = cur.channels.findIndex((c) => c.id === nextChannel.id);
      return {
        ...cur,
        channels:
          idx < 0
            ? [...cur.channels, nextChannel]
            : cur.channels.map((c, i) => (i === idx ? nextChannel : c)),
      };
    });
    setEditingChannel(null);
    setChannelSheetErrors({});
  };

  const deleteChannelNow = (channelId: string) => {
    setDraft((cur) => ({
      ...cur,
      channels: cur.channels.filter((c) => c.id !== channelId),
      rules: cur.rules.map((r) =>
        r.channelIds.includes(channelId)
          ? { ...r, channelIds: r.channelIds.filter((id) => id !== channelId) }
          : r
      ),
    }));
    setEditingChannel((cur) => (cur?.id === channelId ? null : cur));
    setPendingDeleteChannel(null);
  };

  const requestDeleteChannel = (channelId: string) => {
    const target = draft.channels.find((c) => c.id === channelId);
    if (!target) return;
    if (draft.rules.some((r) => r.channelIds.includes(channelId))) {
      setPendingDeleteChannel(target);
      return;
    }
    deleteChannelNow(channelId);
  };

  const commitRule = (nextRule: AlertRuleDraft) => {
    setDraft((cur) => {
      const idx = cur.rules.findIndex((r) => r.id === nextRule.id);
      if (idx < 0) return { ...cur, rules: [...cur.rules, copyRuleDraft(nextRule)] };
      const updated =
        nextRule.metric === OFFLINE_ALERT_RULE_ID
          ? copyRuleDraft({ ...nextRule, durationSec: cur.rules[idx].durationSec })
          : copyRuleDraft(nextRule);
      return { ...cur, rules: cur.rules.map((r, i) => (i === idx ? updated : r)) };
    });
    setEditingRule(null);
  };

  const handleSave = async () => {
    if (isBusy || !settingsLoaded) return;
    const { errors, firstKey, offlineMinutes } = validateAlertsBundle(draft, locale);
    setFieldErrors(errors);
    if (firstKey) {
      if (firstKey === "offlineMinutes") {
        if (activeSection !== "policy") onRequestSectionChange("policy");
        focusFieldElement("alerts-offline-minutes");
      } else if (firstKey.startsWith("rule:")) {
        if (activeSection !== "policy") onRequestSectionChange("policy");
        const target = draft.rules.find((r) => r.id === firstKey.split(":")[1]);
        if (target) setEditingRule(target);
      } else {
        if (activeSection !== "channels") onRequestSectionChange("channels");
        const target = draft.channels.find((c) => c.id === firstKey.split(":")[0]);
        if (target) openChannelEditor(target);
      }
      toast.error(errors[firstKey]);
      return;
    }

    const payload: SettingsUpdate = {
      alert_offline_sec: offlineMinutes * 60,
      notify_channels: draft.channels.map(buildNotifyChannelPayload),
      alert_rules: draft.rules.map(buildRulePayload),
    };
    setIsSaving(true);
    try {
      const saved = await onSave(payload);
      const canonical = makeAlertsDraft(saved);
      setDraft(canonical);
      setFieldErrors({});
      absorb(alertsDraftSignature(canonical));
      toast.success(bi(locale, "告警配置已保存", "Alert settings saved"));
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(
          getErrorMessage(error, bi(locale, "保存告警配置失败", "Failed to save alert settings"))
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  const isEditingNewRule = Boolean(
    editingRule && !draft.rules.some((r) => r.id === editingRule.id)
  );
  const isEditingNewChannel = Boolean(
    editingChannel && !draft.channels.some((c) => c.id === editingChannel.id)
  );
  const closeChannelSheet = () => {
    setEditingChannel(null);
    setChannelSheetErrors({});
  };
  const deleteRuleNow = (id: string) => {
    setDraft((cur) => ({ ...cur, rules: cur.rules.filter((r) => r.id !== id) }));
    setEditingRule((cur) => (cur?.id === id ? null : cur));
  };

  return (
    <div className="w-full space-y-8 pt-1 pb-8">
      <ChannelCompletenessAlert
        enabledCount={channelCompleteness.enabled}
        incompleteCount={channelCompleteness.incomplete}
        showJumpAction={activeSection !== "channels"}
        onJumpToChannels={() => onRequestSectionChange("channels")}
      />

      {activeSection === "policy" ? (
        <AlertPolicySection
          offlineMinutes={draft.offlineMinutes}
          offlineMinutesError={fieldErrors.offlineMinutes}
          rules={draft.rules}
          channels={draft.channels}
          ruleStatus={settings?.alert_rule_status}
          disabled={isBusy}
          onOfflineMinutesChange={(val) => {
            setDraft((cur) => ({ ...cur, offlineMinutes: val }));
            setFieldErrors((cur) => ({ ...cur, offlineMinutes: "" }));
          }}
          onAddRule={() => setEditingRule(createDefaultRuleDraft())}
          onEditRule={(rule) => setEditingRule(copyRuleDraft(rule))}
          onToggleRule={(id, enabled) =>
            setDraft((cur) => ({
              ...cur,
              rules: cur.rules.map((r) => (r.id === id ? { ...r, enabled } : r)),
            }))
          }
          onDeleteRule={deleteRuleNow}
        />
      ) : (
        <NotifyChannelsSection
          channels={draft.channels}
          testingChannelId={testingChannelId}
          disabled={isBusy}
          onAddChannel={(type: NotifyChannelType) => {
            setChannelSheetErrors({});
            setEditingChannel(createNewChannelDraft(type));
          }}
          onEditChannel={openChannelEditor}
          onToggleChannel={(id, enabled) =>
            setDraft((cur) => ({
              ...cur,
              channels: cur.channels.map((c) => (c.id === id ? { ...c, enabled } : c)),
            }))
          }
          onTestChannel={(ch) => void handleRowTestChannel(ch)}
          onDeleteChannel={requestDeleteChannel}
        />
      )}

      <SaveBar
        dirty={isDirty}
        saving={isSaving || externalSaving}
        disabled={isBusy || !settingsLoaded}
        errorCount={Object.values(fieldErrors).filter(Boolean).length}
        onSave={() => void handleSave()}
        onDiscard={discard}
      />

      {editingRule ? (
        <AlertRuleSheet
          key={editingRule.id}
          open
          rule={editingRule}
          isNew={isEditingNewRule}
          nodes={nodes}
          groupTree={settings?.group_tree || []}
          channels={draft.channels}
          probes={settings?.test_catalog || []}
          initialErrors={extractRuleErrorMap(editingRule.id, fieldErrors)}
          onDone={commitRule}
          onDelete={
            editingRule.metric === OFFLINE_ALERT_RULE_ID || isEditingNewRule
              ? undefined
              : () => deleteRuleNow(editingRule.id)
          }
          onClose={() => setEditingRule(null)}
        />
      ) : null}

      {editingChannel ? (
        <ChannelEditorSheet
          key={editingChannel.id}
          open
          channel={editingChannel}
          isNew={isEditingNewChannel}
          referencingRules={draft.rules.filter((r) => r.channelIds.includes(editingChannel.id))}
          initialErrors={channelSheetErrors}
          onDone={commitChannel}
          onDelete={isEditingNewChannel ? undefined : () => deleteChannelNow(editingChannel.id)}
          onTestResult={applyChannelTestResult}
          onClose={closeChannelSheet}
        />
      ) : null}

      <ChannelDeleteDialog
        channel={pendingDeleteChannel}
        referencingRules={pendingChannelRefs}
        onCancel={() => setPendingDeleteChannel(null)}
        onConfirm={deleteChannelNow}
      />
    </div>
  );
}

export default AlertsPage;
