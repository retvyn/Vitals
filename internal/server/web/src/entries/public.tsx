import "@/styles/globals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PublicMonitorApp } from "@/features/public/PublicMonitorApp";
import { I18nProvider } from "@/lib/i18n";
import { ThemeProvider } from "@/lib/theme";

function PublicRoot() {
  return (
    <ThemeProvider>
      <I18nProvider scope="public">
        <TooltipProvider delayDuration={150}>
          <PublicMonitorApp />
        </TooltipProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(
    <StrictMode>
      <PublicRoot />
    </StrictMode>
  );
}
