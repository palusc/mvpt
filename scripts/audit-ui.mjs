// UI consistency audit across all admin pages (geometry only, no screenshots).
// Usage: node scripts/audit-ui.mjs <token>
import { spawn } from "node:child_process";

const token = process.argv[2];
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9577;
const pages = ["/", "/requests", "/libraries", "/collections", "/youtube", "/channels", "/playlists", "/users", "/optimizer", "/mcp", "/settings"];
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, "--user-data-dir=/tmp/cdp-audit", "about:blank"], { stdio: "ignore" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  try { wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl; } catch {}
  await wait(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); }
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); });
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
const s = (m, p = {}) => send(m, p, sessionId);
await s("Page.enable"); await s("Runtime.enable");
await s("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
await s("Page.navigate", { url: `http://127.0.0.1:3000/admin/__shot/index.html?t=${encodeURIComponent(token)}&p=/` });
await wait(2000);

const expr = `(() => {
  const out = { path: location.pathname };

  // overflow: elements sticking out of their parent/right edge
  const overflow = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    const right = r.right > document.documentElement.clientWidth + 1;
    const scroller = el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== 'visible';
    if (right || scroller) overflow.push({ tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 34), right: Math.round(r.right), sw: el.scrollWidth, cw: el.clientWidth });
  }

  // header: does it sit at the sidebar edge with the shared padding?
  const hdr = document.querySelector('.main-header');
  const h = hdr ? getComputedStyle(hdr) : null;

  // button size distribution (the user asked for consistent buttons)
  const btnSizes = new Map();
  for (const b of document.querySelectorAll('button, a.button')) {
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    const key = Math.round(r.height) + 'px';
    btnSizes.set(key, (btnSizes.get(key) || 0) + 1);
  }

  // sidebar geometry
  const sb = document.querySelector('.sidebar');
  const sbR = sb ? sb.getBoundingClientRect() : null;
  const groups = [...document.querySelectorAll('.nav-group-label')].map(e => ({ label: e.innerText, y: Math.round(e.getBoundingClientRect().top), h: Math.round(e.getBoundingClientRect().height) }));
  const links = [...document.querySelectorAll('.nav-link')].map(e => ({ label: e.innerText.trim().slice(0, 20), y: Math.round(e.getBoundingClientRect().top), h: Math.round(e.getBoundingClientRect().height), w: Math.round(e.getBoundingClientRect().width) }));

  // sections / cards / content fill
  const content = document.querySelector('.content');
  const cR = content ? content.getBoundingClientRect() : null;

  return JSON.stringify({
    path: out.path,
    headerPad: h ? h.padding : null,
    headerH: hdr ? Math.round(hdr.getBoundingClientRect().height) : null,
    contentLeft: cR ? Math.round(cR.left) : null,
    contentW: cR ? Math.round(cR.width) : null,
    sidebarW: sbR ? Math.round(sbR.width) : null,
    sidebarH: sbR ? Math.round(sbR.height) : null,
    groups, links,
    buttons: [...btnSizes.entries()],
    overflow: overflow.slice(0, 8),
    docScrollW: document.documentElement.scrollWidth,
    viewportW: document.documentElement.clientWidth,
  }, null, 1);
})()`;

for (const p of pages) {
  await s("Page.navigate", { url: `http://127.0.0.1:3000/admin${p === "/" ? "" : p}` });
  await wait(1800);
  const r = await s("Runtime.evaluate", { expression: expr, returnByValue: true });
  console.log("\n===== " + p + " =====");
  console.log(r.result.value);
}
chrome.kill(); process.exit(0);
