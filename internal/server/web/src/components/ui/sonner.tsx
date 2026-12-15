import type { CSSProperties } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
} from "lucide-react";
import { useTheme } from "@/lib/theme";

const TOAST_ICONS: ToasterProps["icons"] = {
  success: <CircleCheckIcon className="text-status-online size-4" />,
  info: <InfoIcon className="size-4 text-primary" />,
  warning: <TriangleAlertIcon className="text-status-warning size-4" />,
  error: <OctagonXIcon className="text-status-critical size-4" />,
  loading: <Loader2Icon className="size-4 animate-spin text-muted-foreground" />,
};

const TOAST_STYLE = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "6px",
} as CSSProperties;

const TOAST_OPTIONS: ToasterProps["toastOptions"] = {
  classNames: {
    toast: "cn-toast shadow-(--geist-shadow-subtle)! rounded-[6px]! border-transparent!",
  },
};

const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedTheme } = useTheme();

  return (
    <Sonner
      theme={resolvedTheme as ToasterProps["theme"]}
      className="toaster group"
      icons={TOAST_ICONS}
      style={TOAST_STYLE}
      toastOptions={TOAST_OPTIONS}
      {...props}
    />
  );
};

export { Toaster };
