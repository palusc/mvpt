// Render viewer pages via Chrome DevTools Protocol into PNGs.
// Usage: node scripts/shoot-viewer.mjs <token> <outdir> [path ...]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [token, outDir, ...pages] = process.argv.slice(2);
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9334;
const WIDTH = 1440;
const HEIGHT = Number(process.env.H || 1000);
const targets = pages.length ? pages : ["/", "/mediathek", "/iptv", "/photos"];
const base = process.env.BASE || "http://127.0.0.1:3000";

fs.mkdirSync(outDir, { recursive: true });
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`,
    "--user-data-dir=/tmp/cdp-shoot-viewer",
    `--window-size=${WIDTH},${HEIGHT}`,
    "about:blank",
  ],
  { stdio: "ignore" },
);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  try {
    wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl;
  } catch {}
  await wait(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r, j) => {
  ws.onopen = r;
  ws.onerror = j;
});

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
const s = (m, p = {}) => send(m, p, sessionId);

await s("Page.enable");
await s("Runtime.enable");
await s("Emulation.setDeviceMetricsOverride", {
  width: WIDTH,
  height: HEIGHT,
  deviceScaleFactor: 1,
  mobile: false,
});

async function waitForCards() {
  // Photos/mediathek/iptv all fill their grids after an API round-trip; poll
  // until the grid actually has tiles so we never capture an empty page.
  for (let i = 0; i < 50; i++) {
    const r = await s("Runtime.evaluate", {
      expression:
        "document.querySelectorAll('.photo-tile, .mediathek-card, .iptv-card, .card-wrap').length",
      returnByValue: true,
    });
    if (typeof r.result.value === "number" && r.result.value > 0) break;
    await wait(200);
  }
  // Screenshots render in a fallback font unless the webfont is actually loaded.
  await s("Runtime.evaluate", {
    expression: "document.fonts.ready.then(() => true)",
    awaitPromise: true,
    returnByValue: true,
  });
  await wait(500);
}

await s("Page.navigate", { url: `${base}/__shot/index.html?t=${encodeURIComponent(token)}&p=/` });
await wait(1800);

for (const p of targets) {
  await s("Page.navigate", { url: `${base}${p}` });
  await waitForCards();
  const name = p === "/" ? "start" : p.replace(/^\//, "").replace(/\//g, "-");
  const { data } = await s("Page.captureScreenshot", { format: "png", fromSurface: true });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, "base64"));
  console.log("saved", name);
}

chrome.kill();
process.exit(0);
