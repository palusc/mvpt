import { Component, ReactNode } from "react";

function isStaleChunkError(error: Error | null): boolean {
  if (!error) return false;
  return /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module|chunkloaderror|loading chunk/i.test(
    error.message || "",
  );
}

/** Shows the error instead of a blank page if a screen crashes while rendering. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    if (!isStaleChunkError(error)) return;
    const key = "movpot_admin_chunk_reload_at";
    try {
      const last = Number(sessionStorage.getItem(key) || "0");
      if (Date.now() - last < 15_000) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // ignore storage restrictions
    }
    window.location.reload();
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 32 }}>
        <h2>Etwas ist schiefgelaufen</h2>
        <pre style={{ whiteSpace: "pre-wrap" }}>{this.state.error.message}</pre>
        <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
          <button onClick={() => window.location.reload()}>Neu laden</button>
          <button
            onClick={() => {
              try {
                localStorage.removeItem("movpot_admin_token");
              } catch {
                // ignore storage errors
              }
              window.location.reload();
            }}
          >
            Abmelden und neu laden
          </button>
        </div>
      </div>
    );
  }
}
