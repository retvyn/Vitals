import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";

export function useDirtySync(
  onDirtyChange: ((dirty: boolean) => void) | undefined,
  dirty: boolean
) {
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange]
  );
}

export function useDraftSync(options: {
  draftSignature: string;
  sourceSignature: string;
  isBusy: boolean;
  onReset: () => void;
  conflictMessage?: string;
  conflictMode?: "absorb-toast" | "block";
  extraDirty?: boolean;
}) {
  const {
    draftSignature,
    sourceSignature,
    isBusy,
    onReset,
    conflictMessage = "",
    conflictMode = "absorb-toast",
    extraDirty = false,
  } = options;
  const [baseSignature, setBaseSignature] = useState(sourceSignature);
  const [prevSource, setPrevSource] = useState(sourceSignature);
  const [pendingResetOldDraft, setPendingResetOldDraft] = useState<string | null>(null);
  const [resetCount, setResetCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);

  const handleReset = useEffectEvent(onReset);
  const notifyConflict = useEffectEvent(() => {
    if (conflictMessage) toast.warning(conflictMessage);
  });

  if (
    pendingResetOldDraft !== null &&
    (draftSignature !== pendingResetOldDraft || draftSignature === baseSignature)
  ) {
    setPendingResetOldDraft(null);
  }

  const wasDirty =
    (baseSignature !== draftSignature || extraDirty) && draftSignature !== pendingResetOldDraft;

  if (!isBusy && !wasDirty && sourceSignature !== baseSignature) {
    setPrevSource(sourceSignature);
    setBaseSignature(sourceSignature);
    setPendingResetOldDraft(draftSignature);
    setResetCount((count) => count + 1);
  } else if (
    !isBusy &&
    conflictMode === "block" &&
    sourceSignature !== baseSignature &&
    draftSignature === sourceSignature &&
    !extraDirty
  ) {
    setPrevSource(sourceSignature);
    setBaseSignature(sourceSignature);
    setPendingResetOldDraft(null);
  } else if (!isBusy && wasDirty && sourceSignature !== prevSource) {
    setPrevSource(sourceSignature);
    if (conflictMode !== "block") {
      setBaseSignature(sourceSignature);
      if (draftSignature !== sourceSignature) {
        setPendingResetOldDraft(null);
        setConflictCount((count) => count + 1);
      }
    } else {
      setPendingResetOldDraft(null);
    }
  }

  useEffect(() => {
    if (resetCount > 0) handleReset();
  }, [resetCount]);

  useEffect(() => {
    if (conflictCount > 0) notifyConflict();
  }, [conflictCount]);

  const absorb = useCallback((nextSignature: string) => {
    setPendingResetOldDraft(null);
    setBaseSignature(nextSignature);
    setPrevSource(nextSignature);
  }, []);

  const discard = useCallback(() => {
    setPendingResetOldDraft(null);
    onReset();
    setBaseSignature(sourceSignature);
    setPrevSource(sourceSignature);
  }, [onReset, sourceSignature]);

  const isDirty =
    (baseSignature !== draftSignature || extraDirty) &&
    (pendingResetOldDraft === null || draftSignature !== pendingResetOldDraft);
  const sourceConflict = conflictMode === "block" && isDirty && sourceSignature !== baseSignature;

  return { isDirty, sourceConflict, absorb, discard };
}
