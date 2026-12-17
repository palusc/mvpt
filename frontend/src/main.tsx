import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import ErrorBoundary from "./ErrorBoundary";
import "@fontsource-variable/inter";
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
  const key = "movpot_chunk_reload_at";
  try {
    const last = Number(sessionStorage.getItem(key) || "0");
    if (Date.now() - last < 15_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    // ignore storage restrictions
  }
  window.location.reload();
});

if ("serviceWorker" in navigator) {
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }
  if (!inIframe) {
    let reloading = false;
    try {
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloading) return;
        reloading = true;
        window.location.reload();
      });
      if (import.meta.env.PROD) {
        window.addEventListener("load", () => {
          navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
        });
      }
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          for (const reg of regs) reg.update().catch(() => {});
        })
        .catch(() => {});
    } catch {
      // Ignore service worker restrictions in private/embedded contexts
    }
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </BrowserRouter>
  </React.StrictMode>,
);
