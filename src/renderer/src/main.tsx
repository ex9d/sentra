import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import ReactDOM from "react-dom/client";
import { Provider } from "react-redux";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import NativeRoot from "./components/NativeRoot";
import VaultSecretDialog from "./components/VaultSecretDialog";
import "./index.css";
import { nativeStore } from "./stores/nativeStore";
import { ThemeProvider } from "./theme/ThemeProvider";
const rendererStart = performance.now();
(window as any).__perfRendererStart = rendererStart;
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,
      gcTime: 10 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    mutations: {
      retry: 0,
    },
  },
});
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Provider store={nativeStore}>
      <QueryClientProvider client={queryClient}>
        <ErrorBoundary>
          <ThemeProvider>
            <NativeRoot>
              <App />
              <VaultSecretDialog />
            </NativeRoot>
          </ThemeProvider>
        </ErrorBoundary>
      </QueryClientProvider>
    </Provider>
  </React.StrictMode>,
);
