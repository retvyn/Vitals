import { useCallback, useEffect, useRef, useState } from "react";
import { hasAdminPageSections, resolveAdminSection } from "@/lib/sections";
import type { AdminPage } from "@/lib/types";
import {
  readHistoryIndex,
  readInitialAdminPage,
  readInitialAdminSection,
  syncAdminURL,
} from "./admin-nav";

export type PendingDirtyAction =
  | {
      type: "navigate";
      page: AdminPage;
      section?: string | null;
      replace?: boolean;
      historyDelta?: number;
    }
  | {
      type: "logout";
    };

export interface UseAdminNavigationOptions {
  authenticated: boolean;
  onConfirmLogout: () => Promise<void> | void;
}

export function useAdminNavigation({ authenticated, onConfirmLogout }: UseAdminNavigationOptions) {
  const [currentPage, setCurrentPage] = useState<AdminPage>(() => readInitialAdminPage());
  const [currentSection, setCurrentSection] = useState<string | null>(() =>
    readInitialAdminSection(readInitialAdminPage())
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingDirtyAction | null>(null);
  const [unsavedDialogOpen, setUnsavedDialogOpen] = useState(false);

  const historyIndexRef = useRef<number>(
    typeof window === "undefined" ? 0 : (readHistoryIndex(window.history.state) ?? 0)
  );
  const bypassPopStateGuardRef = useRef(false);

  const initialMountSyncedRef = useRef(false);

  useEffect(() => {
    if (initialMountSyncedRef.current) return;
    initialMountSyncedRef.current = true;
    syncAdminURL(currentPage, currentSection, true, historyIndexRef.current);
  }, [currentPage, currentSection]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const targetIndex = readHistoryIndex(event.state);
      const nextPage = readInitialAdminPage();
      const nextSection = readInitialAdminSection(nextPage);

      if (nextPage === currentPage) {
        if (targetIndex !== null) {
          historyIndexRef.current = targetIndex;
        }
        if (nextSection !== currentSection) {
          setCurrentSection(nextSection);
        }
        return;
      }

      const bypassGuard = bypassPopStateGuardRef.current;
      bypassPopStateGuardRef.current = false;
      if (authenticated && hasUnsavedChanges && !bypassGuard) {
        if (targetIndex !== null && targetIndex !== historyIndexRef.current) {
          const delta = targetIndex - historyIndexRef.current;
          window.history.go(-delta);
          setPendingAction({
            type: "navigate",
            page: nextPage,
            section: nextSection,
            historyDelta: delta,
          });
        } else {
          historyIndexRef.current += 1;
          syncAdminURL(currentPage, currentSection, false, historyIndexRef.current);
          setPendingAction({
            type: "navigate",
            page: nextPage,
            section: nextSection,
            historyDelta: -1,
          });
        }
        setUnsavedDialogOpen(true);
        return;
      }

      if (targetIndex !== null) {
        historyIndexRef.current = targetIndex;
      }
      setCurrentPage(nextPage);
      setCurrentSection(nextSection);
      setHasUnsavedChanges(false);
      setPendingAction(null);
      setUnsavedDialogOpen(false);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [authenticated, currentPage, currentSection, hasUnsavedChanges]);

  useEffect(() => {
    if (!authenticated || !hasUnsavedChanges) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [authenticated, hasUnsavedChanges]);

  const proceedToPage = useCallback((page: AdminPage, section?: string | null, replace = false) => {
    const nextSection = resolveAdminSection(page, section ?? null);
    if (!replace) {
      historyIndexRef.current += 1;
    }
    syncAdminURL(page, nextSection, replace, historyIndexRef.current, true);
    setCurrentPage(page);
    setCurrentSection(nextSection);
    setHasUnsavedChanges(false);
    setPendingAction(null);
    setUnsavedDialogOpen(false);
  }, []);

  const navigate = useCallback(
    (page: AdminPage, section?: string | null) => {
      if (page === currentPage) {
        if (hasAdminPageSections(page)) {
          const nextSection = resolveAdminSection(page, section ?? null);
          if (nextSection && nextSection !== currentSection) {
            historyIndexRef.current += 1;
            syncAdminURL(page, nextSection, false, historyIndexRef.current);
            setCurrentSection(nextSection);
          }
        }
        return;
      }
      if (hasUnsavedChanges) {
        setPendingAction({ type: "navigate", page, section });
        setUnsavedDialogOpen(true);
        return;
      }
      proceedToPage(page, section);
    },
    [currentPage, currentSection, hasUnsavedChanges, proceedToPage]
  );

  const requestLogout = useCallback(() => {
    if (hasUnsavedChanges) {
      setPendingAction({ type: "logout" });
      setUnsavedDialogOpen(true);
      return;
    }
    void onConfirmLogout();
  }, [hasUnsavedChanges, onConfirmLogout]);

  const cancelPendingAction = useCallback(() => {
    setUnsavedDialogOpen(false);
    setPendingAction(null);
  }, []);

  const confirmPendingAction = useCallback(() => {
    if (!pendingAction) {
      setUnsavedDialogOpen(false);
      return;
    }
    if (pendingAction.type === "logout") {
      setHasUnsavedChanges(false);
      setPendingAction(null);
      setUnsavedDialogOpen(false);
      void onConfirmLogout();
      return;
    }
    if (pendingAction.historyDelta) {
      const delta = pendingAction.historyDelta;
      bypassPopStateGuardRef.current = true;
      setHasUnsavedChanges(false);
      setPendingAction(null);
      setUnsavedDialogOpen(false);
      window.history.go(delta);
      return;
    }
    proceedToPage(pendingAction.page, pendingAction.section, pendingAction.replace ?? false);
  }, [onConfirmLogout, pendingAction, proceedToPage]);

  const resetDirtyState = useCallback(() => {
    setHasUnsavedChanges(false);
    setPendingAction(null);
    setUnsavedDialogOpen(false);
  }, []);

  return {
    currentPage,
    currentSection,
    hasUnsavedChanges,
    setHasUnsavedChanges,
    unsavedDialogOpen,
    setUnsavedDialogOpen,
    pendingAction,
    navigate,
    requestLogout,
    cancelPendingAction,
    confirmPendingAction,
    resetDirtyState,
  };
}
