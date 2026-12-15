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
import type { AlertRuleDraft } from "@/lib/alert-rules";
import { useI18n } from "@/lib/i18n";
import type { ChannelDraft } from "@/lib/notify-channels";
import { bi } from "../ops-shared";
import { channelDisplayName, ruleDisplayName } from "./alerts-model";

export interface ChannelDeleteDialogProps {
  channel: ChannelDraft | null;
  referencingRules: AlertRuleDraft[];
  onCancel: () => void;
  onConfirm: (channelId: string) => void;
}

export function ChannelDeleteDialog({
  channel,
  referencingRules,
  onCancel,
  onConfirm,
}: ChannelDeleteDialogProps) {
  const { locale, t } = useI18n();

  return (
    <AlertDialog open={channel !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {bi(locale, "该渠道仍被告警规则引用", "Channel Referenced by Alert Rules")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {channel
              ? bi(
                  locale,
                  `删除「${channelDisplayName(channel, locale)}」后，将自动从以下 ${referencingRules.length} 条规则中移除该渠道（若某规则仅选此渠道，将回落为投递到全部已启用渠道）：`,
                  `Deleting "${channelDisplayName(channel, locale)}" will remove it from ${referencingRules.length} rule(s). Rules targeting only this channel will fall back to all enabled channels:`,
                )
              : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-40 divide-y divide-border overflow-y-auto rounded-[6px] bg-background px-3 py-1 font-mono text-xs shadow-[var(--geist-shadow-subtle-2)]">
          {referencingRules.map((r) => (
            <li key={r.id} className="truncate py-1.5 text-foreground">
              {ruleDisplayName(r, locale)}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => channel && onConfirm(channel.id)}
          >
            {bi(locale, "确认删除", "Delete Channel")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
