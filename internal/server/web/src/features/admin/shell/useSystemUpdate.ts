import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AdminApiError,
  fetchSystemUpdateInfo,
  triggerSystemUpdate,
} from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { SystemUpdateInfo } from "@/lib/types";

export function useSystemUpdate({
  authenticated,
  currentVersion,
  onVersionDiscovered,
}: {
  authenticated: boolean;
  currentVersion: string;
  onVersionDiscovered: (version: string) => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";

  const [systemUpdateInfo, setSystemUpdateInfo] = useState<SystemUpdateInfo | null>(null);
  const [refreshingSystemUpdate, setRefreshingSystemUpdate] = useState(false);
  const [startingSystemUpdate, setStartingSystemUpdate] = useState(false);
  const pollToastAtRef = useRef(0);
  const onVersionRef = useRef(onVersionDiscovered);

  useEffect(() => {
    onVersionRef.current = onVersionDiscovered;
  }, [onVersionDiscovered]);

  const resetSystemUpdate = useCallback(() => {
    setSystemUpdateInfo(null);
    setRefreshingSystemUpdate(false);
    setStartingSystemUpdate(false);
  }, []);

  const refreshSystemUpdate = useCallback(
    async (force = false) => {
      if (!authenticated) return;
      setRefreshingSystemUpdate(true);
      try {
        const info = await fetchSystemUpdateInfo(force);
        setSystemUpdateInfo(info);
        if (info.current_version) {
          onVersionRef.current(info.current_version);
        }
        if (force && info.message) {
          toast.message(info.message);
        }
      } catch (error) {
        if (error instanceof AdminApiError && error.status === 401) return;
        throw error;
      } finally {
        setRefreshingSystemUpdate(false);
      }
    },
    [authenticated],
  );

  useEffect(() => {
    if (!authenticated || !systemUpdateInfo?.updating) return;
    const timer = window.setInterval(() => {
      void refreshSystemUpdate(false).catch((error) => {
        const now = Date.now();
        if (now - pollToastAtRef.current < 30_000) return;
        pollToastAtRef.current = now;
        if (!(error instanceof AdminApiError && error.status === 401)) {
          toast.error(
            getErrorMessage(error, isEn ? "Update status check failed" : "刷新更新状态失败"),
          );
        }
      });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [authenticated, isEn, refreshSystemUpdate, systemUpdateInfo?.updating]);

  const handleTriggerSystemUpdate = useCallback(async () => {
    if (!authenticated) return;
    setStartingSystemUpdate(true);
    try {
      const data = await triggerSystemUpdate();
      if (data.status === "up_to_date") {
        toast.success(isEn ? "Server is already up to date" : "当前服务端已是最新版本");
      } else {
        toast.success(
          isEn
            ? `Server update started (${data.target_version || "latest"})`
            : `服务端更新已启动，目标版本 ${data.target_version || "latest"}`,
        );
        setSystemUpdateInfo((prev) => ({
          current_version: prev?.current_version || currentVersion,
          latest_version: data.target_version || prev?.latest_version || "",
          available: true,
          updating: true,
          supported: prev?.supported ?? true,
          mode: prev?.mode || "binary",
          last_started_at: Math.floor(Date.now() / 1000),
        }));
      }
      await refreshSystemUpdate(true);
    } finally {
      setStartingSystemUpdate(false);
    }
  }, [authenticated, currentVersion, isEn, refreshSystemUpdate]);

  return {
    systemUpdateInfo,
    refreshingSystemUpdate,
    startingSystemUpdate,
    refreshSystemUpdate,
    handleTriggerSystemUpdate,
    resetSystemUpdate,
  };
}
