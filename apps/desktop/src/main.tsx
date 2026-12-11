import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { QueryClientProvider } from "@tanstack/react-query"

import "./index.css"
import "@/i18n"
import App from "./App.tsx"
import { ThemeProvider } from "@/components/theme-provider.tsx"
import { queryClient } from "@/hooks/use-cli"
import { ExternalLinkGuard } from "./components/external-link-guard.tsx"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ExternalLinkGuard />
        <App />
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>
)
