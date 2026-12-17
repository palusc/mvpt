// Render admin pages via Chrome DevTools Protocol into PNGs.
// Usage: node scripts/shoot.mjs <token> <outdir> [path ...]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [token, outDir, ...pages] = process.argv.slice(2);
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9333;
const WIDTH = 1440;
const HEIGHT = 1100;
const targets = pages.length
  ? pages
  : ["/", "/requests", "/libraries", "/collections", "/youtube", "/channels", "/playlists", "/users", "/optimizer", "/mcp", "/settings"];
const base = process.env.BASE || "http://127.0.0.1:3000";

fs.mkdirSync(outDir, { recursive: true });
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars",
  `--remote-debugging-port=${PORT}`, "--user-data-dir=/tmp/cdp-shoot",
  `--window-size=${WIDTH},${HEIGHT}`, "about:blank",
], { stdio: "ignore" });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  try { wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl; } catch {}
  await wait(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });

let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(m.error.message)) : resolve(m.result);
  }
};
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
const s = (method, params = {}) => send(method, params, sessionId);

await s("Page.enable");
await s("Runtime.enable");
await s("Emulation.setDeviceMetricsOverride", {
  width: WIDTH, height: Number(process.env.H||HEIGHT), deviceScaleFactor: 1, mobile: false,
});

async function settle() {
  // wait for fonts + network to quiet down
  for (let i = 0; i < 40; i++) {
    await wait(150);
    const r = await s("Runtime.evaluate", {
      expression: "document.fonts.status === 'loaded' && document.readyState === 'complete'",
      returnByValue: true,
    });
    if (r.result.value === true) break;
  }
  await wait(600);
}

await s("Page.navigate", { url: `${base}/admin/__shot/index.html?t=${encodeURIComponent(token)}&p=/` });
await wait(2000);

for (const p of targets) {
  await s("Page.navigate", { url: `${base}/admin${p === "/" ? "" : p}` });
  await settle();
  const name = p === "/" ? "dashboard" : p.replace(/^\//, "").replace(/\//g, "-");
  const vp = await s("Runtime.evaluate", { expression: "JSON.stringify({iw:innerWidth,ih:innerHeight,dpr:devicePixelRatio})", returnByValue: true });
  console.log(name, "viewport", vp.result.value);
  const { data } = await s("Page.captureScreenshot", { format: "png", fromSurface: true });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, "base64"));
  console.log("saved", name);
}

chrome.kill();
process.exit(0);
