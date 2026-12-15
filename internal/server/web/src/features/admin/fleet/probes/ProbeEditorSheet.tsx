import { useMemo, useState } from "react";
import { Check, Trash2 } from "lucide-react";
import { ScopeSelector } from "@/components/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DEFAULT_TCP_INTERVAL, MAX_TCP_INTERVAL } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { GroupNode, NodeView, ProbeType, TestCatalogItem } from "@/lib/types";
import {
  MAX_TCP_PORT,
  formatProbeEndpoint,
  resolveProbeType,
  toProbeFormState,
  validateProbeForm,
  type ProbeDraftRow,
  type ProbeField,
  type ProbeFormState,
} from "./probe-utils";

export interface ProbeEditorSheetProps {
  open: boolean;
  editingDraft: ProbeDraftRow | null;
  nodes: NodeView[];
  groupTree: GroupNode[];
  disabled: boolean;
  onClose: () => void;
  onSubmit: (item: TestCatalogItem, editingUid: string | null) => void;
  onDelete: (uid: string) => void;
}

export function ProbeEditorSheet(props: ProbeEditorSheetProps) {
  const { open, editingDraft, onClose } = props;
  const formKey = editingDraft ? editingDraft.uid : open ? "new-probe" : "closed";

  return (
    <Sheet open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <SheetContent
        side="center"
        className="flex h-[min(85vh,720px)] flex-col gap-0 bg-background p-0 sm:max-w-[600px]"
      >
        {open ? <ProbeEditorSheetBody key={formKey} {...props} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function ProbeEditorSheetBody({
  editingDraft,
  nodes,
  groupTree,
  disabled,
  onClose,
  onSubmit,
  onDelete,
}: ProbeEditorSheetProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en-US";

  const [form, setForm] = useState<ProbeFormState>(() => toProbeFormState(editingDraft?.item));
  const [formError, setFormError] = useState<{ field: ProbeField; message: string } | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const isEdit = Boolean(editingDraft);
  const headerSubtitle = useMemo(() => {
    if (!editingDraft) {
      return isEn
        ? "Configure target protocol, host, interval, and auto-dispatch scope."
        : "配置探测目标的协议参数、主机地址与自动下发范围。";
    }
    return `${resolveProbeType(editingDraft.item).toUpperCase()} · ${formatProbeEndpoint(editingDraft.item)}`;
  }, [editingDraft, isEn]);

  const setField = <K extends keyof ProbeFormState>(key: K, value: ProbeFormState[K]) => {
    setForm((curr) => ({ ...curr, [key]: value }));
    setFormError((curr) => (curr && curr.field === key ? null : curr));
  };

  const handleSaveClick = () => {
    if (disabled) return;
    const result = validateProbeForm(form, locale);
    if (!result.ok) {
      setFormError({ field: result.field, message: result.error });
      return;
    }
    onSubmit(result.item, editingDraft?.uid ?? null);
  };

  return (
    <>
      <SheetHeader className="border-b border-border bg-card px-6 py-4">
        <SheetTitle className="font-heading text-[20px] leading-[1.2] font-[450] tracking-[-0.03em] text-foreground">
          {isEdit ? (isEn ? "Edit Probe Target" : "编辑探测目标") : t("admin.probes.addProbe")}
        </SheetTitle>
        <SheetDescription
          className={
            isEdit
              ? "font-mono text-xs text-muted-foreground"
              : "text-[13px] text-[var(--ink-secondary)]"
          }
        >
          {headerSubtitle}
        </SheetDescription>
      </SheetHeader>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-5 p-6">
          <div className="space-y-1.5">
            <Label htmlFor="probe-name" className="geist-eyebrow text-muted-foreground">
              {t("admin.probes.name")}
            </Label>
            <Input
              id="probe-name"
              disabled={disabled}
              aria-invalid={formError?.field === "name"}
              value={form.name}
              onChange={(e) => setField("name", e.target.value)}
              placeholder={
                isEn ? "e.g. Cloudflare DNS / Main TCP 443" : "例如：Cloudflare DNS / 上海电信 TCP"
              }
            />
            {formError?.field === "name" ? (
              <p className="font-mono text-[11px] text-destructive">{formError.message}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label className="geist-eyebrow text-muted-foreground">{t("admin.probes.type")}</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={0}
              disabled={disabled}
              value={form.type}
              onValueChange={(next) => {
                if (next !== "icmp" && next !== "tcp") return;
                setForm((curr) => ({
                  ...curr,
                  type: next as ProbeType,
                  port: next === "tcp" ? curr.port : "",
                }));
                if (next !== "tcp") {
                  setFormError((curr) => (curr?.field === "port" ? null : curr));
                }
              }}
              className="w-full"
            >
              <ToggleGroupItem
                value="icmp"
                className="flex-1 font-mono text-[11px] tracking-[0.071em] uppercase"
              >
                ICMP (PING)
              </ToggleGroupItem>
              <ToggleGroupItem
                value="tcp"
                className="flex-1 font-mono text-[11px] tracking-[0.071em] uppercase"
              >
                TCP CONNECT
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div
              className={
                form.type === "tcp" ? "space-y-1.5 sm:col-span-2" : "space-y-1.5 sm:col-span-3"
              }
            >
              <Label htmlFor="probe-host" className="geist-eyebrow text-muted-foreground">
                {t("admin.probes.host")}
              </Label>
              <Input
                id="probe-host"
                disabled={disabled}
                spellCheck={false}
                aria-invalid={formError?.field === "host"}
                value={form.host}
                onChange={(e) => setField("host", e.target.value)}
                placeholder="1.1.1.1 / example.com / 2606:4700::1111"
                className="font-mono"
              />
              {formError?.field === "host" ? (
                <p className="font-mono text-[11px] text-destructive">{formError.message}</p>
              ) : null}
            </div>

            {form.type === "tcp" ? (
              <div className="space-y-1.5">
                <Label htmlFor="probe-port" className="geist-eyebrow text-muted-foreground">
                  {t("admin.probes.port")}
                </Label>
                <Input
                  id="probe-port"
                  type="number"
                  min={1}
                  max={MAX_TCP_PORT}
                  inputMode="numeric"
                  disabled={disabled}
                  aria-invalid={formError?.field === "port"}
                  value={form.port}
                  onChange={(e) => setField("port", e.target.value)}
                  placeholder="443"
                  className="font-mono tabular-nums"
                />
                {formError?.field === "port" ? (
                  <p className="font-mono text-[11px] text-destructive">{formError.message}</p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="probe-interval" className="geist-eyebrow text-muted-foreground">
              {t("admin.probes.interval")}
            </Label>
            <Input
              id="probe-interval"
              type="number"
              min={0}
              max={MAX_TCP_INTERVAL}
              inputMode="numeric"
              disabled={disabled}
              aria-invalid={formError?.field === "intervalSec"}
              value={form.intervalSec}
              onChange={(e) => setField("intervalSec", e.target.value)}
              placeholder={
                form.type === "tcp"
                  ? `${DEFAULT_TCP_INTERVAL}`
                  : isEn
                    ? "0 (continuous)"
                    : "0（持续）"
              }
              className="font-mono tabular-nums"
            />
            <p className="text-xs text-muted-foreground">
              {form.type === "tcp"
                ? isEn
                  ? `1–${MAX_TCP_INTERVAL}s. Leave blank or 0 to use default (${DEFAULT_TCP_INTERVAL}s).`
                  : `支持 1 - ${MAX_TCP_INTERVAL} 秒；留空或填 0 使用默认间隔（${DEFAULT_TCP_INTERVAL} 秒）。`
                : isEn
                  ? `1–${MAX_TCP_INTERVAL}s. Leave blank or 0 for continuous ICMP probing.`
                  : `支持 1 - ${MAX_TCP_INTERVAL} 秒；留空或填 0 表示持续探测。`}
            </p>
            {formError?.field === "intervalSec" ? (
              <p className="font-mono text-[11px] text-destructive">{formError.message}</p>
            ) : null}
          </div>

          <Separator />

          <div className="space-y-2.5">
            <Label className="geist-eyebrow text-muted-foreground">{t("admin.probes.scope")}</Label>
            <ScopeSelector
              allowNone
              value={form.scope}
              onChange={(next) => {
                setForm((curr) => ({ ...curr, scope: next }));
                setFormError((curr) => (curr?.field === "scope" ? null : curr));
              }}
              nodes={nodes}
              groupTree={groupTree}
              disabled={disabled}
            />
            {!form.scope ? (
              <p className="text-xs text-muted-foreground">
                {isEn
                  ? "When auto-assign is disabled, this target only runs on nodes where it is manually selected."
                  : "选择「不下发」时，该目标仅在节点管理中被手动勾选的节点上执行。"}
              </p>
            ) : null}
            {formError?.field === "scope" ? (
              <p className="font-mono text-[11px] text-destructive">{formError.message}</p>
            ) : null}
          </div>
        </div>
      </ScrollArea>

      <SheetFooter className="flex-row items-center justify-between border-t border-border bg-card px-6 py-3.5">
        {editingDraft ? (
          <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={disabled}
                className="gap-1.5"
              >
                <Trash2 className="size-3.5" />
                <span>{t("common.delete")}</span>
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {isEn ? "Delete probe target?" : "确认删除该探测目标？"}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {isEn
                    ? `Remove "${editingDraft.item.name}" from the catalog draft. Click Save in the save bar to persist.`
                    : `将从草稿目录中移除「${editingDraft.item.name}」，点击页面底部保存栏后生效。`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => {
                    setDeleteConfirmOpen(false);
                    onDelete(editingDraft.uid);
                  }}
                >
                  {t("common.delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          <span />
        )}

        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={handleSaveClick}
            className="gap-1.5"
          >
            <Check className="size-3.5" />
            <span>{isEn ? "Apply" : "完成"}</span>
          </Button>
        </div>
      </SheetFooter>
    </>
  );
}
