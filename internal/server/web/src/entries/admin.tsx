import "@/styles/globals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AdminApp } from "@/features/admin/AdminApp";
import { readAdminBootPayload } from "@/lib/api";
import { I18nProvider } from "@/lib/i18n";
import { ThemeProvider } from "@/lib/theme";

const bootPayload = readAdminBootPayload();

function AdminRoot() {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <I18nProvider scope="admin" initialLocale={bootPayload.settings?.locale}>
          <TooltipProvider delayDuration={150}>
            <AdminApp />
            <Toaster />
          </TooltipProvider>
        </I18nProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(
    <StrictMode>
      <AdminRoot />
    </StrictMode>,
  );
}
