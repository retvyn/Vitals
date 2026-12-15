import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { LoginErrorType } from "@/features/admin/login/LoginPage";
import {
  AdminApiError,
  addAdminUnauthorizedListener,
  fetchLoginConfig,
  fetchPublicSnapshot,
  fetchSessionStatus,
  getStoredAdminToken,
  loginAdmin,
  logoutAdmin,
  setStoredAdminToken,
} from "@/lib/api";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { LoginConfigResponse, PublicSettings } from "@/lib/types";

export interface LoginFeedbackState {
  errorType: LoginErrorType;
  errorMessage: string;
  retryAfterSec: number;
  lockUntilMs: number;
}

function emptyLoginFeedback(): LoginFeedbackState {
  return { errorType: "none", errorMessage: "", retryAfterSec: 0, lockUntilMs: 0 };
}

export function useAdminAuth({
  onSessionCleared,
  onPublicSettingsLoaded,
}: {
  onSessionCleared: () => void;
  onPublicSettingsLoaded: (settings: PublicSettings) => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en-US";

  const [authenticated, setAuthenticated] = useState<boolean>(() => Boolean(getStoredAdminToken()));
  const [sessionChecked, setSessionChecked] = useState<boolean>(() => Boolean(getStoredAdminToken()));
  const [loginConfig, setLoginConfig] = useState<LoginConfigResponse | null>(null);
  const [loginConfigLoaded, setLoginConfigLoaded] = useState<boolean>(false);
  const [backendUnreachable, setBackendUnreachable] = useState(false);
  const [loginState, setLoginState] = useState<LoginFeedbackState>(emptyLoginFeedback);

  const onSessionClearedRef = useRef(onSessionCleared);
  const onPublicSettingsLoadedRef = useRef(onPublicSettingsLoaded);

  useEffect(() => {
    onSessionClearedRef.current = onSessionCleared;
  }, [onSessionCleared]);

  useEffect(() => {
    onPublicSettingsLoadedRef.current = onPublicSettingsLoaded;
  }, [onPublicSettingsLoaded]);

  const clearSession = useCallback((next?: Partial<LoginFeedbackState>) => {
    setStoredAdminToken("");
    setAuthenticated(false);
    setSessionChecked(true);
    onSessionClearedRef.current();
    setLoginState({
      errorType: next?.errorType ?? "none",
      errorMessage: next?.errorMessage ?? "",
      retryAfterSec: next?.retryAfterSec ?? 0,
      lockUntilMs: next?.lockUntilMs ?? 0,
    });
  }, []);

  useEffect(() => {
    return addAdminUnauthorizedListener(() => {
      clearSession({
        errorType: "expired",
        errorMessage: isEn
          ? "Your session has expired or credentials changed. Please sign in again."
          : "当前登录态已失效或后台凭证已更新，请重新登录。",
      });
    });
  }, [clearSession, isEn]);

  useEffect(() => {
    if (authenticated) return;
    let cancelled = false;

    fetchSessionStatus()
      .then((res) => {
        if (cancelled) return;
        setBackendUnreachable(false);
        if (res.authenticated) {
          setStoredAdminToken("session");
          setAuthenticated(true);
        }
        setSessionChecked(true);
      })
      .catch((error) => {
        if (cancelled) return;
        if (!(error instanceof AdminApiError) || error.status >= 500) {
          setBackendUnreachable(true);
        }
        setSessionChecked(true);
      });

    fetchLoginConfig()
      .then((cfg) => {
        if (cancelled) return;
        setLoginConfig(cfg);
        setLoginConfigLoaded(true);
        setBackendUnreachable(false);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoginConfig(null);
        setLoginConfigLoaded(true);
        if (!(error instanceof AdminApiError) || error.status >= 500) {
          setBackendUnreachable(true);
        }
      });

    fetchPublicSnapshot()
      .then((snap) => {
        if (!cancelled && snap.settings) {
          onPublicSettingsLoadedRef.current(snap.settings);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [authenticated]);

  const handleLogin = useCallback(
    async (username: string, password: string, turnstileToken = ""): Promise<boolean> => {
      setLoginState(emptyLoginFeedback());
      try {
        await loginAdmin(username, password, turnstileToken);
        setAuthenticated(true);
        setSessionChecked(true);
        return true;
      } catch (error) {
        setStoredAdminToken("");
        if (error instanceof AdminApiError) {
          if (error.status === 429) {
            const sec = error.retryAfterSec || 0;
            setLoginState({
              errorType: "locked",
              errorMessage: error.message,
              retryAfterSec: sec,
              lockUntilMs: sec > 0 ? Date.now() + sec * 1000 : 0,
            });
            return false;
          }
          setLoginState({
            errorType: "invalid",
            errorMessage: error.message,
            retryAfterSec: 0,
            lockUntilMs: 0,
          });
          return false;
        }
        setLoginState({
          errorType: "invalid",
          errorMessage: getErrorMessage(error, isEn ? "Sign in failed" : "登录失败，请稍后重试。"),
          retryAfterSec: 0,
          lockUntilMs: 0,
        });
        return false;
      }
    },
    [isEn],
  );

  const handleLogout = useCallback(async () => {
    try {
      await logoutAdmin();
    } catch (error) {
      toast.error(getErrorMessage(error, isEn ? "Sign out failed" : "退出登录失败"));
      return;
    }
    clearSession();
  }, [clearSession, isEn]);

  return {
    authenticated,
    sessionChecked,
    loginConfig,
    loginConfigLoaded,
    backendUnreachable,
    loginState,
    handleLogin,
    handleLogout,
  };
}
