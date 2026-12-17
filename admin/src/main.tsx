import "@fontsource-variable/inter";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import ErrorBoundary from "./ErrorBoundary";
import "./index.css";

const isExtensionError = (src?: string | null) =>
  Boolean(src && /webkit-masked-url:|safari-web-extension:|safari-extension:/i.test(src));

window.addEventListener(
  "error",
  (event) => {
    if (isExtensionError(event.filename) || isExtensionError(event.error?.stack)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

window.addEventListener(
  "unhandledrejection",
  (event) => {
    const stack = event.reason instanceof Error ? event.reason.stack : String(event.reason ?? "");
    if (isExtensionError(stack)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  const key = "movpot_admin_chunk_reload_at";
  try {
    const last = Number(sessionStorage.getItem(key) || "0");
    if (Date.now() - last < 15_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    // ignore storage restrictions
  }
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter
      basename={window.location.pathname.startsWith("/admin") ? "/admin" : "/"}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </BrowserRouter>
  </React.StrictMode>,
);
