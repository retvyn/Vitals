import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { NotifyChannelIcon } from "@/components/shared";
import { Label } from "@/components/ui/label";
import type { Locale, NotifyChannelType } from "@/lib/types";
import { cn } from "@/lib/utils";

export function bi(locale: Locale, zh: string, en: string): string {
  return locale === "en-US" ? en : zh;
}

export function FieldError({ id, message }: { id?: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-[12px] leading-[1.45] text-destructive">
      {message}
    </p>
  );
}

export function SheetFieldLabel({
  htmlFor,
  required = false,
  className,
  children,
}: {
  htmlFor?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const baseClass = cn(
    "text-[13px] leading-[1.4] font-medium text-foreground",
    htmlFor && "cursor-pointer",
    className,
  );
  if (htmlFor) {
    return (
      <Label htmlFor={htmlFor} className={baseClass}>
        <span>{children}</span>
        {required ? <span className="ml-0.5 text-destructive">*</span> : null}
      </Label>
    );
  }
  return (
    <div className={baseClass}>
      <span>{children}</span>
      {required ? <span className="ml-0.5 text-destructive">*</span> : null}
    </div>
  );
}

export function EditorialBandStack({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("space-y-10 [&>*+*]:border-t [&>*+*]:border-border [&>*+*]:pt-10", className)}>
      {children}
    </div>
  );
}

export interface EditorialSectionGridProps {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  badge?: ReactNode;
  asideAction?: ReactNode;
  card?: boolean;
  divided?: boolean;
  cardHeader?: ReactNode;
  afterCard?: ReactNode;
  className?: string;
  cardClassName?: string;
  children: ReactNode;
}

export function EditorialSectionGrid({
  eyebrow: _eyebrow,
  title,
  description,
  badge,
  asideAction,
  card = true,
  divided = true,
  cardHeader,
  afterCard,
  className,
  cardClassName,
  children,
}: EditorialSectionGridProps) {
  return (
    <section className={cn("grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-10", className)}>
      <div className="space-y-1.5 lg:col-span-4 lg:pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-heading text-[17px] leading-[1.3] font-medium tracking-[-0.02em] text-foreground">
            {title}
          </h2>
          {badge}
        </div>
        {description ? <p className="text-[13px] leading-[1.54] text-muted-foreground">{description}</p> : null}
        {asideAction ? <div className="pt-2">{asideAction}</div> : null}
      </div>

      <div className="min-w-0 space-y-3 lg:col-span-8">
        {card ? (
          <div className={cn("geist-card overflow-hidden", cardClassName)}>
            {cardHeader ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5 sm:px-6">
                {cardHeader}
              </div>
            ) : null}
            <div className={cn("p-5 sm:p-6", divided && "divide-y divide-border")}>{children}</div>
          </div>
        ) : (
          children
        )}
        {afterCard}
      </div>
    </section>
  );
}

export function EditorialSectionHeading({
  eyebrow: _eyebrow,
  title,
  description,
  badge,
  actions,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-heading text-[17px] leading-[1.3] font-medium tracking-[-0.02em] text-foreground">
            {title}
          </h2>
          {badge}
        </div>
        {description ? (
          <p className="max-w-2xl text-[13px] leading-[1.54] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function OpsNotice({
  title,
  tone = "neutral",
  action,
  className,
  children,
}: {
  title?: ReactNode;
  tone?: "neutral" | "critical" | "terminal";
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const ringClass =
    tone === "critical"
      ? "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]"
      : "shadow-[var(--geist-shadow-subtle-2)]";
  const dotClass =
    tone === "critical"
      ? "bg-destructive"
      : tone === "terminal"
        ? "bg-[var(--ink-terminal)]"
        : "bg-foreground";

  return (
    <div role="alert" className={cn("rounded-[6px] bg-card px-4 py-3 text-card-foreground", ringClass, className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span aria-hidden="true" className={cn("mt-[6px] size-1.5 shrink-0 rounded-full", dotClass)} />
          <div className="min-w-0 flex-1 space-y-0.5">
            {title ? (
              <div className={cn("text-[13px] leading-[1.4] font-medium", tone === "critical" ? "text-destructive" : "text-foreground")}>
                {title}
              </div>
            ) : null}
            {children ? <div className="text-[12px] leading-[1.5] text-muted-foreground">{children}</div> : null}
          </div>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}

export function MonochromeChannelIcon({ type, className = "size-4" }: { type: NotifyChannelType; className?: string }) {
  return <NotifyChannelIcon type={type} className={cn("shrink-0 grayscale contrast-125 opacity-85", className)} />;
}

export function OpsFieldRow({
  label,
  htmlFor,
  hint,
  error,
  errorId,
  required = false,
  className,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  errorId?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("grid grid-cols-1 gap-2 py-4 first:pt-0 last:pb-0 sm:grid-cols-[190px_minmax(0,1fr)] sm:items-start sm:gap-6", className)}>
      <div className="space-y-1 sm:pt-1.5">
        <SheetFieldLabel htmlFor={htmlFor} required={required}>{label}</SheetFieldLabel>
        {hint ? <p className="text-[12px] leading-[1.45] text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="min-w-0 space-y-1.5">
        {children}
        <FieldError id={errorId} message={error} />
      </div>
    </div>
  );
}

export function OpsSwitchRow({
  label,
  htmlFor,
  hint,
  className,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-6 py-4 first:pt-0 last:pb-0", className)}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <SheetFieldLabel htmlFor={htmlFor}>{label}</SheetFieldLabel>
        {hint ? <p className="text-[12px] leading-[1.45] text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  );
}

export function useDirtySync(onDirtyChange: ((dirty: boolean) => void) | undefined, dirty: boolean) {
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);
}

export function useDraftSync(options: {
  draftSignature: string;
  sourceSignature: string;
  isBusy: boolean;
  onReset: () => void;
  conflictMessage: string;
}) {
  const { draftSignature, sourceSignature, isBusy, onReset, conflictMessage } = options;
  const [baseSignature, setBaseSignature] = useState(sourceSignature);
  const [prevSource, setPrevSource] = useState(sourceSignature);
  const [conflictCount, setConflictCount] = useState(0);

  if (!isBusy && sourceSignature !== prevSource) {
    setPrevSource(sourceSignature);
    const wasDirty = baseSignature !== draftSignature;
    if (!wasDirty) {
      onReset();
      setBaseSignature(sourceSignature);
    } else if (draftSignature === sourceSignature) {
      setBaseSignature(sourceSignature);
    } else {
      setBaseSignature(sourceSignature);
      setConflictCount((count) => count + 1);
    }
  }

  useEffect(() => {
    if (conflictCount > 0) toast.warning(conflictMessage);
  }, [conflictCount, conflictMessage]);

  const absorb = useCallback((nextSignature: string) => {
    setBaseSignature(nextSignature);
    setPrevSource(nextSignature);
  }, []);

  const discard = useCallback(() => {
    onReset();
    setBaseSignature(sourceSignature);
    setPrevSource(sourceSignature);
  }, [onReset, sourceSignature]);

  return { isDirty: baseSignature !== draftSignature, absorb, discard };
}
