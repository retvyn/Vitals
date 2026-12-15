import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { Label } from "@/components/ui/label";
import { getErrorMessage } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: "light" | "dark";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        },
      ) => string | number;
      reset: (widgetID?: string | number) => void;
      remove?: (widgetID?: string | number) => void;
    };
  }
}

const TURNSTILE_SCRIPT_ID = "cm-turnstile-script";
let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined" || window.turnstile) {
    return Promise.resolve();
  }
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          existing.remove();
          reject(new Error("Turnstile script failed to load"));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error("Turnstile script failed to load"));
    };
    document.head.appendChild(script);
  }).catch((error) => {
    turnstileScriptPromise = null;
    throw error;
  });

  return turnstileScriptPromise;
}

export interface TurnstileWidgetHandle {
  reset: () => void;
}

export interface TurnstileWidgetProps {
  siteKey: string;
  error: string;
  onTokenChange: (token: string) => void;
  onErrorChange: (message: string) => void;
  ref?: Ref<TurnstileWidgetHandle>;
}

export function TurnstileWidget({
  siteKey,
  error,
  onTokenChange,
  onErrorChange,
  ref,
}: TurnstileWidgetProps) {
  const { locale, t } = useI18n();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIDRef = useRef<string | number | null>(null);
  const tokenCbRef = useRef(onTokenChange);
  const errorCbRef = useRef(onErrorChange);

  useEffect(() => {
    tokenCbRef.current = onTokenChange;
    errorCbRef.current = onErrorChange;
  }, [onErrorChange, onTokenChange]);

  useImperativeHandle(
    ref,
    () => ({
      reset: () => {
        tokenCbRef.current("");
        if (widgetIDRef.current != null) {
          window.turnstile?.reset(widgetIDRef.current);
        }
      },
    }),
    [],
  );

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;

    const mount = async () => {
      try {
        await loadTurnstileScript();
        if (cancelled || !window.turnstile || !containerRef.current) return;
        containerRef.current.innerHTML = "";
        widgetIDRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: resolvedTheme,
          callback: (token) => {
            tokenCbRef.current(token);
            errorCbRef.current("");
          },
          "expired-callback": () => {
            tokenCbRef.current("");
            errorCbRef.current(
              locale === "en-US"
                ? "Verification expired. Please complete Turnstile again."
                : "人机验证已过期，请重新完成验证。",
            );
          },
          "error-callback": () => {
            tokenCbRef.current("");
            errorCbRef.current(
              locale === "en-US"
                ? "Turnstile verification failed to load. Please retry."
                : "人机验证加载失败，请稍后重试。",
            );
          },
        });
      } catch (err) {
        if (!cancelled) {
          tokenCbRef.current("");
          errorCbRef.current(getErrorMessage(err, "Turnstile load error"));
        }
      }
    };

    void mount();
    return () => {
      cancelled = true;
      if (widgetIDRef.current != null) {
        window.turnstile?.remove?.(widgetIDRef.current);
        widgetIDRef.current = null;
      }
    };
  }, [locale, resolvedTheme, siteKey]);

  return (
    <div className="space-y-1.5">
      <Label className="text-[13px] font-normal text-[var(--ink-secondary)]">
        {t("admin.settings.turnstile")}
      </Label>
      <div className="flex min-h-[70px] items-center justify-center rounded-[6px] bg-background p-2 shadow-[var(--geist-shadow-subtle-2)]">
        <div ref={containerRef} />
      </div>
      {error ? (
        <p className="font-mono text-[11px] text-destructive" aria-live="polite">
          {error}
        </p>
      ) : null}
    </div>
  );
}
