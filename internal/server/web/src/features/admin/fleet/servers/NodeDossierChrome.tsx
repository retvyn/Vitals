import { Loader2, Save } from "lucide-react";
import siliconDieSrc from "@/assets/art/silicon-die.svg";
import { Button } from "@/components/ui/button";
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatVersionLabel, resolveNodeIdentitySummary, resolveNodeName } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { NodeView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatRegionStamp } from "./node-form-utils";

export function NodeDossierHeader({ node }: { node: NodeView }) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";
  const regionStamp = formatRegionStamp(node.region, node);
  const isOnline = node.status === "online";
  const isWaiting = node.status === "waiting_registration";

  return (
    <SheetHeader className="relative overflow-hidden border-b border-border bg-card px-6 py-5">
      <img
        src={siliconDieSrc}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute -top-3 -right-8 h-[144px] w-auto [mask-image:linear-gradient(to_left,black_30%,transparent_100%)] opacity-[0.12] select-none dark:opacity-[0.15] dark:invert"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-3/4 bg-gradient-to-r from-card via-card/90 to-transparent"
      />

      <div className="relative z-10 flex flex-col gap-1.5 pr-8">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] tracking-[0.06em] uppercase">
          {isOnline ? (
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <span className="size-1.5 rounded-full bg-[#297a3a] dark:bg-[#3dd68c]" />
              <span>{isEn ? "Online" : "在线"}</span>
            </span>
          ) : isWaiting ? (
            <span className="rounded-[2px] border border-dashed border-border px-1.5 py-0.5 text-muted-foreground">
              {isEn ? "Pending" : "待注册"}
            </span>
          ) : (
            <span className="rounded-[2px] bg-primary px-1.5 py-0.5 text-primary-foreground">
              {isEn ? "Offline" : "离线"}
            </span>
          )}
          {regionStamp ? (
            <span className="rounded-[2px] bg-background px-1.5 py-0.5 text-foreground shadow-[var(--geist-shadow-subtle-2)]">
              {regionStamp}
            </span>
          ) : null}
        </div>

        <SheetTitle className="truncate font-heading text-[24px] leading-[1.15] font-[450] tracking-[-0.03em] text-foreground">
          {resolveNodeName(node)}
        </SheetTitle>

        <SheetDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tracking-[0.02em] text-muted-foreground">
          <span className="truncate">{resolveNodeIdentitySummary(node)}</span>
          {node.stats.agent_version ? (
            <span className="shrink-0 text-foreground tabular-nums">
              · {formatVersionLabel(node.stats.agent_version)}
            </span>
          ) : null}
        </SheetDescription>
      </div>
    </SheetHeader>
  );
}

export function NodeDossierFooter({
  isDirty,
  busy,
  saving,
  sourceConflict,
  onDiscardOrClose,
  onSave,
}: {
  isDirty: boolean;
  busy: boolean;
  saving: boolean;
  sourceConflict: boolean;
  onDiscardOrClose: () => void;
  onSave: () => void;
}) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";

  return (
    <SheetFooter className="flex-row items-center justify-between border-t border-border bg-card px-6 py-3.5">
      <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            isDirty ? "bg-foreground" : "bg-[#297a3a] dark:bg-[#3dd68c]"
          )}
        />
        <span>{isDirty ? t("common.unsavedChanges") : isEn ? "Synced" : "已同步"}</span>
      </span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={onDiscardOrClose}
        >
          {isDirty ? t("common.discard") : t("common.close")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!isDirty || busy || sourceConflict}
          onClick={onSave}
          className="gap-1.5"
        >
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
          <span>{saving ? t("common.saving") : t("common.save")}</span>
        </Button>
      </div>
    </SheetFooter>
  );
}
