import {
  Check,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n";

interface McpTool {
  name: string;
  description: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, { type?: string; description?: string }>;
    required?: string[];
  };
}

type ClientTab = "claude" | "cursor" | "vscode" | "curl";

const SAFE_TEST_TOOLS = new Set([
  "get_overview",
  "list_libraries",
  "list_channels",
  "list_playlists",
  "list_youtube",
  "export_mvpt_config",
  "search_media",
]);

export default function McpPage() {
  const { t } = useI18n();
  const [token, setToken] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [revealToken, setRevealToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [clientTab, setClientTab] = useState<ClientTab>("claude");
  const [tools, setTools] = useState<McpTool[]>([]);
  const [testingTool, setTestingTool] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ tool: string; output: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const endpoint = `${window.location.origin}/api/mcp`;
  const displayToken = token ?? "mvpt_mcp_DEIN_TOKEN";

  useEffect(() => {
    api
      .mcpToken()
      .then((res) => {
        setToken(res.token);
        setEnabled(res.enabled);
      })
      .catch(() => {});

    api
      .mcpRpc("tools/list")
      .then((res) => {
        const list = (res.result as { tools?: McpTool[] } | undefined)?.tools;
        if (Array.isArray(list)) setTools(list);
      })
      .catch(() => {});
  }, []);

  async function rotateToken() {
    setError(null);
    setBusy(true);
    try {
      const res = await api.mcpRotateToken();
      setToken(res.token);
      setEnabled(res.enabled);
      setRevealToken(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler beim Erstellen des Tokens");
    } finally {
      setBusy(false);
    }
  }

  async function revokeToken() {
    if (!confirm("MCP-Token wirklich deaktivieren? Verbundene KI-Clients verlieren sofort den Zugriff.")) return;
    setError(null);
    setBusy(true);
    try {
      await api.mcpRevokeToken();
      setToken(null);
      setEnabled(false);
      setRevealToken(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler beim Deaktivieren");
    } finally {
      setBusy(false);
    }
  }

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  }

  async function testTool(toolName: string) {
    setTestingTool(toolName);
    setError(null);
    try {
      const args = toolName === "search_media" ? { limit: 10 } : {};
      const res = await api.mcpRpc("tools/call", { name: toolName, arguments: args });
      const content = (res.result as { content?: { text?: string }[] } | undefined)?.content?.[0]?.text;
      setTestResult({
        tool: toolName,
        output: content ?? JSON.stringify(res.result ?? res.error, null, 2),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Werkzeug-Test fehlgeschlagen");
    } finally {
      setTestingTool(null);
    }
  }

  const clientConfigs: Record<ClientTab, { label: string; hint: string; code: string }> = {
    claude: {
      label: "Claude Desktop",
      hint: "In claude_desktop_config.json unter mcpServers einfügen (nutzt mcp-remote für Streamable HTTP).",
      code: JSON.stringify(
        {
          mcpServers: {
            movpot: {
              command: "npx",
              args: [
                "-y",
                "mcp-remote",
                endpoint,
                "--header",
                `Authorization: Bearer ${displayToken}`,
              ],
            },
          },
        },
        null,
        2,
      ),
    },
    cursor: {
      label: "Cursor",
      hint: "In .cursor/mcp.json einfügen — Cursor verbindet sich direkt per Streamable HTTP.",
      code: JSON.stringify(
        {
          mcpServers: {
            movpot: {
              url: endpoint,
              headers: {
                Authorization: `Bearer ${displayToken}`,
              },
            },
          },
        },
        null,
        2,
      ),
    },
    vscode: {
      label: "VS Code",
      hint: "In .vscode/mcp.json einfügen (GitHub Copilot / MCP-Clients in VS Code).",
      code: JSON.stringify(
        {
          servers: {
            movpot: {
              type: "http",
              url: endpoint,
              headers: {
                Authorization: `Bearer ${displayToken}`,
              },
            },
          },
        },
        null,
        2,
      ),
    },
    curl: {
      label: "HTTP / cURL",
      hint: "Direkter JSON-RPC 2.0 Aufruf gegen den movpot MCP-Server.",
      code: `curl -sS -X POST "${endpoint}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${displayToken}" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
    },
  };

  const activeConfig = clientConfigs[clientTab];

  return (
    <div className="page-enter">
      <div className="main-header">
        <h1>{t("mcpTitle")}</h1>
        <span className={`status-label${enabled ? " success" : ""}`}>
          <ShieldCheck size={16} />
          <span>{enabled ? t("mcpStatusActive") : t("mcpStatusInactive")}</span>
        </span>
      </div>

      <div className="content">
        <p className="hint" style={{ marginBottom: 22, maxWidth: 740 }}>
          {t("mcpSubtitle")}
        </p>

        {error && (
          <div className="error" style={{ marginBottom: 16 }}>
            {error}
          </div>
        )}

        <div className="section">
          <h2>Zugangsdaten</h2>
          <div className="card form-grid wide" style={{ gap: 16 }}>
            <label>
              {t("mcpEndpointLabel")}
              <div style={{ display: "flex", gap: 8 }}>
                <input readOnly value={endpoint} style={{ fontFamily: "ui-monospace, monospace" }} />
                <button type="button" onClick={() => copyText("endpoint", endpoint)}>
                  {copiedKey === "endpoint" ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedKey === "endpoint" ? t("mcpCopied") : t("mcpCopy")}</span>
                </button>
              </div>
            </label>

            <label>
              {t("mcpTokenLabel")}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  readOnly
                  type={revealToken ? "text" : "password"}
                  value={token ?? ""}
                  placeholder="Noch kein Token erzeugt"
                  style={{ flex: "1 1 260px", fontFamily: "ui-monospace, monospace" }}
                />
                {token && (
                  <>
                    <button type="button" onClick={() => setRevealToken((v) => !v)}>
                      {revealToken ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                    <button type="button" onClick={() => copyText("token", token)}>
                      {copiedKey === "token" ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedKey === "token" ? t("mcpCopied") : t("mcpCopy")}</span>
                    </button>
                  </>
                )}
              </div>
            </label>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="primary" onClick={rotateToken} disabled={busy}>
                {enabled ? <RefreshCw size={14} /> : <KeyRound size={14} />}
                <span>{enabled ? t("mcpRotateToken") : t("mcpGenerateToken")}</span>
              </button>
              {enabled && (
                <button type="button" className="danger" onClick={revokeToken} disabled={busy}>
                  <Trash2 size={14} />
                  <span>{t("mcpRevokeToken")}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="section">
          <h2>{t("mcpConfigsTitle")}</h2>
          <div className="tabs" style={{ marginBottom: 12 }}>
            {(Object.keys(clientConfigs) as ClientTab[]).map((key) => (
              <button
                key={key}
                type="button"
                className={`tab-btn${clientTab === key ? " active" : ""}`}
                onClick={() => setClientTab(key)}
              >
                <Terminal size={14} />
                <span>{clientConfigs[key].label}</span>
              </button>
            ))}
          </div>
          <div className="card form-grid wide" style={{ gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span className="hint" style={{ margin: 0 }}>
                {activeConfig.hint}
              </span>
              <button type="button" onClick={() => copyText("config", activeConfig.code)}>
                {copiedKey === "config" ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === "config" ? t("mcpCopied") : t("mcpCopy")}</span>
              </button>
            </div>
            <pre className="mcp-code">{activeConfig.code}</pre>
          </div>
        </div>

        <div className="section">
          <div className="section-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Cpu size={17} style={{ color: "var(--accent)" }} />
              <span>
                {t("mcpToolsTitle")} ({tools.length})
              </span>
            </h2>
          </div>

          <div className="mcp-tool-grid">
            {tools.map((tool) => {
              const canTest = SAFE_TEST_TOOLS.has(tool.name);
              return (
                <div key={tool.name} className="mcp-tool-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <span className="mcp-tool-name">{tool.name}</span>
                    {canTest && (
                      <button
                        type="button"
                        style={{ padding: "4px 10px", fontSize: 12 }}
                        onClick={() => testTool(tool.name)}
                        disabled={testingTool === tool.name}
                      >
                        <Play size={11} fill="currentColor" />
                        <span>{testingTool === tool.name ? "…" : t("mcpTestBtn")}</span>
                      </button>
                    )}
                  </div>
                  <div className="mcp-tool-desc">{tool.description}</div>
                </div>
              );
            })}
          </div>

          {testResult && (
            <div className="card" style={{ marginTop: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <strong style={{ fontSize: 13.5 }}>
                  Live-Antwort: <code>{testResult.tool}</code>
                </strong>
                <button type="button" className="ghost" onClick={() => setTestResult(null)}>
                  {t("close")}
                </button>
              </div>
              <pre className="mcp-code" style={{ maxHeight: 340 }}>
                {testResult.output}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
