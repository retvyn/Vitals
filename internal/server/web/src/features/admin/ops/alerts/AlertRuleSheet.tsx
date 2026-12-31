import { useMemo, useRef, useState } from "react";
import { Loader2, Play, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ScopeSelector } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  OFFLINE_ALERT_RULE_ID,
  buildRulePayload,
  copyRuleDraft,
  validateRuleDraft,
  type AlertRuleDraft,
} from "@/lib/alert-rules";
import { AdminApiError, previewAlertRule } from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { ChannelDraft } from "@/lib/notify-channels";
import type {
  AlertRulePreviewItem,
  AlertScope,
  GroupNode,
  NodeView,
  TestCatalogItem,
} from "@/lib/types";
import { focusFieldElement } from "@/lib/utils";
import { FieldError, SheetFieldLabel, bi } from "../ops-shared";
import { AlertRuleDeliveryFields } from "./AlertRuleDeliveryFields";
import { AlertRuleMetricFields } from "./AlertRuleMetricFields";
import { AlertRulePreview } from "./AlertRulePreview";

export interface AlertRuleSheetProps {
  open: boolean;
  rule: AlertRuleDraft;
  isNew: boolean;
  nodes: NodeView[];
  groupTree: GroupNode[];
  channels: ChannelDraft[];
  probes: TestCatalogItem[];
  initialErrors?: Record<string, string>;
  onDone: (draft: AlertRuleDraft) => void;
  onDelete?: () => void;
  onClose: () => void;
}

export function AlertRuleSheet({
  open,
  rule,
  isNew,
  nodes,
  groupTree,
  channels,
  probes,
  initialErrors,
  onDone,
  onDelete,
  onClose,
}: AlertRuleSheetProps) {
  const { locale, t } = useI18n();
  const [form, setForm] = useState<AlertRuleDraft>(() => copyRuleDraft(rule));
  const [errors, setErrors] = useState<Record<string, string>>(() => ({
    ...(initialErrors || {}),
  }));
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<AlertRulePreviewItem[] | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);

  const isOffline = form.metric === OFFLINE_ALERT_RULE_ID;
  const missingChannelIds = useMemo(
    () => form.channelIds.filter((id) => !channels.some((c) => c.id === id)),
    [channels, form.channelIds]
  );

  const patch = (next: Partial<AlertRuleDraft>) => {
    setForm((cur) => ({ ...cur, ...next }));
    setPreview(null);
  };

  const clearError = (key: string) => {
    setErrors((cur) => (cur[key] ? { ...cur, [key]: "" } : cur));
  };

  const scopeValue: AlertScope = {
    mode: form.scopeMode,
    nodes: form.scopeNodes,
    groups: form.scopeGroups,
    exclude: form.scopeExclude,
  };

  const handlePreview = async () => {
    if (previewing) return;
    const nextErrors = validateRuleDraft(form, locale);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      focusFieldElement(`alert-rule-${Object.keys(nextErrors)[0]}`);
      return;
    }
    setErrors({});
    setPreviewing(true);
    try {
      const res = await previewAlertRule(buildRulePayload(form));
      setPreview(res.results || []);
      window.requestAnimationFrame(() => {
        previewRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    } catch (error) {
      if (!(error instanceof AdminApiError && error.status === 401)) {
        toast.error(getErrorMessage(error, bi(locale, "模拟评估失败", "Dry-run preview failed")));
      }
    } finally {
      setPreviewing(false);
    }
  };

  const handleDone = () => {
    if (previewing) return;
    const nextErrors = validateRuleDraft(form, locale);
    if (missingChannelIds.length > 0) {
      nextErrors.channels = bi(
        locale,
        "存在已删除渠道，请先取消勾选。",
        "Remove deleted channels before saving."
      );
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      focusFieldElement(`alert-rule-${Object.keys(nextErrors)[0]}`);
      return;
    }
    onDone(copyRuleDraft(form));
  };

  return (
    <Sheet open={open} onOpenChange={(next) => !next && !previewing && onClose()}>
      <SheetContent
        side="center"
        className="flex max-h-[min(86vh,780px)] flex-col gap-0 bg-background p-0 sm:max-w-[640px]"
      >
        <SheetHeader className="border-b border-border px-6 py-5">
          <SheetTitle className="font-heading text-[18px] leading-[1.3] font-medium tracking-[-0.02em]">
            {isOffline
              ? bi(locale, "节点离线", "Node Offline")
              : isNew
                ? t("admin.alerts.addRule")
                : form.name.trim() || t("admin.alerts.editRule")}
          </SheetTitle>
          <SheetDescription className="text-[13px] leading-[1.54]">
            {isOffline
              ? bi(
                  locale,
                  "内置离线规则：由全局离线判定时间驱动，不可删除。",
                  "Built-in offline rule driven by global offline timeout."
                )
              : bi(
                  locale,
                  "配置监控指标、阈值窗口、节点范围与通知渠道。",
                  "Configure metric condition, evaluation window, target scope, and channels."
                )}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          <AlertRuleMetricFields
            form={form}
            probes={probes}
            errors={errors}
            disabled={previewing}
            onPatch={patch}
            onClearError={clearError}
          />

          <Separator />

          <div className="space-y-2">
            <SheetFieldLabel>{t("admin.alerts.scope")}</SheetFieldLabel>
            <ScopeSelector
              value={scopeValue}
              onChange={(next) => {
                patch({
                  scopeMode: next?.mode === "include" ? "include" : "all",
                  scopeNodes: next?.nodes ?? [],
                  scopeGroups: next?.groups ?? [],
                  scopeExclude: next?.exclude ?? [],
                });
                clearError("scope");
              }}
              nodes={nodes}
              groupTree={groupTree}
              disabled={previewing}
            />
            <FieldError message={errors.scope} />
          </div>

          <Separator />

          <AlertRuleDeliveryFields
            form={form}
            channels={channels}
            isOffline={isOffline}
            disabled={previewing}
            channelsError={errors.channels}
            onPatch={patch}
            onClearChannelsError={() => clearError("channels")}
          />

          {preview !== null ? (
            <AlertRulePreview metric={form.metric} results={preview} containerRef={previewRef} />
          ) : null}
        </div>

        <SheetFooter className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border bg-background/60 px-6 py-3.5">
          {!isNew && onDelete ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={previewing}
              onClick={onDelete}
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
              disabled={previewing}
              onClick={onClose}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={previewing}
              onClick={() => void handlePreview()}
            >
              {previewing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              <span>{t("admin.alerts.preview")}</span>
            </Button>
            <Button type="button" size="sm" disabled={previewing} onClick={handleDone}>
              {isNew ? bi(locale, "添加规则", "Add Rule") : bi(locale, "保存规则", "Save Rule")}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
