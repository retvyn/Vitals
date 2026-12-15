import "@/styles/globals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PublicMonitorApp } from "@/features/public/PublicMonitorApp";
import { I18nProvider } from "@/lib/i18n";
import { ThemeProvider } from "@/lib/theme";

function PublicRoot() {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <I18nProvider scope="public">
          <TooltipProvider delayDuration={150}>
            <PublicMonitorApp />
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
      <PublicRoot />
    </StrictMode>,
  );
}
