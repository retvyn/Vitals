import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { OpsNotice, bi } from "../ops-shared";

export interface ChannelCompletenessAlertProps {
  enabledCount: number;
  incompleteCount: number;
  showJumpAction: boolean;
  onJumpToChannels: () => void;
}

export function ChannelCompletenessAlert({
  enabledCount,
  incompleteCount,
  showJumpAction,
  onJumpToChannels,
}: ChannelCompletenessAlertProps) {
  const { locale, t } = useI18n();
  if (enabledCount > 0 && incompleteCount === 0) return null;

  return (
    <OpsNotice
      tone="critical"
      title={
        enabledCount === 0
          ? bi(locale, "当前没有已启用的通知渠道", "No active notification channels")
          : bi(
              locale,
              `${incompleteCount} 个已启用渠道缺少必填密钥`,
              `${incompleteCount} enabled ${incompleteCount === 1 ? "channel is" : "channels are"} missing required secrets`
            )
      }
      action={
        showJumpAction ? (
          <Button type="button" variant="outline" size="xs" onClick={onJumpToChannels}>
            {t("admin.alerts.section.channels")}
          </Button>
        ) : null
      }
    >
      {enabledCount === 0
        ? bi(
            locale,
            "在添加并启用至少一个渠道前，所有告警都不会投递。",
            "Alerts will not be delivered until at least one channel is enabled."
          )
        : bi(
            locale,
            "请补全渠道的必填密钥后保存，否则投递将会失败。",
            "Fill in the missing channel secrets so alert delivery can succeed."
          )}
    </OpsNotice>
  );
}
