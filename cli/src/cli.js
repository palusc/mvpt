import prompts from "prompts";
import pc from "picocolors";
import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import https from "node:https";
import path from "node:path";
import { done, fail, printBanner, step, warn } from "./banner.js";
import { loadConfig, repoRoot, saveConfig, writeBackendEnv, writeCaddyfile } from "./config.js";
import { caddyInstallCommand, caddyfileExists, findCaddy, publicIp, startCaddy } from "./domain.js";
import { run, runForeground } from "./run.js";
import {
  findRsync,
  findSsh,
  nodeInstallCommand,
  remoteHasNode,
  rsyncPush,
  sshInteractive,
  sshRun,
  sshTest,
} from "./ssh.js";
import {
  cloudflaredInstallCommand,
  createTunnel,
  findCloudflared,
  findExistingTunnelId,
  isLoggedIn,
  routeDns,
  startTunnel,
  tunnelConfigExists,
  writeTunnelConfig,
} from "./tunnel.js";

const DOMAIN_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

/** A YouTube search link (not a specific video, since we can't vouch for any one video staying
 * up or accurate) offered alongside written instructions for anyone who'd rather follow along
 * with a walkthrough video for that particular step. */
function videoHelp(query) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

// Cloudflare's own edge-error status codes — the request DID reach Cloudflare, but Cloudflare
// could not reach the tunnel/origin behind it. A response with one of these is not success,
// even though an HTTP response did come back.
const CLOUDFLARE_EDGE_ERROR_CODES = new Set([521, 522, 523, 524, 525, 530]);

/** Checks whether the domain is actually reachable end-to-end, from the outside — the only way
 * to know the whole chain (DNS zone → nameservers → DNS record → tunnel/reverse proxy →
 * backend) is really working, instead of just trusting that every individual command along the
 * way happened to exit 0. Distinguishes "doesn't resolve at all" (DNS/zone problem), "resolves
 * but nothing answers" (tunnel/backend down), and "Cloudflare answered but couldn't reach the
 * tunnel" (a real HTTP response that still isn't success) so the failure is diagnosable. */
async function checkDomainReachable(domain) {
  // A public DoH lookup, not the local system resolver — the local machine (laptop or home
  // server) may itself have cached a negative answer from an earlier attempt, before the
  // record actually existed, which local resolvers can hold onto for minutes after the record
  // is already live and resolving fine everywhere else.
  if (!(await dohLookup(domain))) {
    return { ok: false, stage: "dns" };
  }
  return new Promise((resolve) => {
    const req = https.get(`https://${domain}/`, { timeout: 8000 }, (res) => {
      res.resume();
      if (CLOUDFLARE_EDGE_ERROR_CODES.has(res.statusCode)) {
        resolve({ ok: false, stage: "cloudflare-edge", status: res.statusCode });
      } else if (res.statusCode >= 500) {
        resolve({ ok: false, stage: "server-error", status: res.statusCode });
      } else {
        resolve({ ok: true, status: res.statusCode });
      }
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, stage: "connect" });
    });
    req.on("error", (err) => resolve({ ok: false, stage: "connect", error: err.message }));
  });
}

async function waitForReachable(domain, { attempts = 5, delayMs = 4000 } = {}) {
  let result;
  for (let i = 0; i < attempts; i++) {
    result = await checkDomainReachable(domain);
    if (result.ok) return result;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return result;
}

/** Looks a domain up via Cloudflare's own DNS-over-HTTPS endpoint instead of the local system
 * resolver. Confirmed against a real setup: the home server's own resolver kept a stale
 * NEGATIVE cache from all the earlier attempts where the record genuinely didn't exist yet, so
 * dns.resolve() there kept failing for minutes after the record was already live and resolving
 * correctly everywhere else. Querying a public resolver directly sidesteps any such local/ISP
 * cache pollution and reflects what the wider internet actually sees. */
function dohLookup(domain) {
  return new Promise((resolve) => {
    const req = https.get(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=A`,
      { headers: { Accept: "application/dns-json" }, timeout: 5000 },
      (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          try {
            const json = JSON.parse(body);
            resolve(json.Status === 0 && Array.isArray(json.Answer) && json.Answer.length > 0);
          } catch {
            resolve(false);
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

/** cloudflared's `tunnel route dns` has been observed to exit 0 while creating no record at
 * all — so its exit code alone is not trustworthy proof of success. This confirms the record
 * is actually resolvable, which is the only thing that actually matters. */
async function verifyDnsRecordExists(domain, { attempts = 8, delayMs = 3000 } = {}) {
  for (let i = 0; i < attempts; i++) {
    if (await dohLookup(domain)) return true;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return false;
}

/** Confirmed against a real account: `cloudflared tunnel login` scopes its cert.pem to
 * whichever single domain the user picks in the browser — and if that was the wrong domain,
 * every later `tunnel route dns` for the intended domain silently gets treated as a subdomain
 * of the WRONG zone instead (e.g. routing "desbes.de.otherdomain.com" instead of "desbes.de"),
 * while the intended domain's own DNS records stay completely empty. Since isLoggedIn() only
 * checks whether a cert.pem exists — not which zone it's scoped to — this never gets caught
 * on its own. Detects it by checking whether the hostname cloudflared actually mentions in its
 * output matches the domain we asked for. */
function detectWrongZoneHostname(output, domain) {
  const match = output.match(/(\S+?)\s+is already configured to route/);
  if (!match) return null;
  const routedHostname = match[1];
  return routedHostname !== domain ? routedHostname : null;
}

// --local (or MOVPOT_LOCAL=1) marks "this process IS the home server": it does the actual
// install/build/start. Without it, this process is the laptop-side orchestrator: it asks for
// the home server's SSH address and drives the same command over there instead.
const rawArgs = process.argv.slice(2);
const LOCAL_MODE = rawArgs.includes("--local") || process.env.MOVPOT_LOCAL === "1";
const args = rawArgs.filter((a) => a !== "--local");
const command = args.find((a) => !a.startsWith("--")) ?? "up";

/** Non-interactive flags for scripted installs / for the orchestrator driving the remote side,
 * since a piped, non-TTY stdin can't drive the interactive prompts below. */
function flag(name) {
  const prefix = `--${name}=`;
  const match = args.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

async function main() {
  printBanner();
  if (LOCAL_MODE) return mainLocal();
  return mainRemote();
}

/* ============================================================================================
 * Laptop side: ask for the domain + how to reach the home server over SSH, then drive the
 * exact same CLI over there (as --local) instead of installing anything here.
 * ========================================================================================== */

async function mainRemote() {
  if (!findSsh()) {
    fail("No 'ssh' found. Please install an SSH client (e.g. OpenSSH) and try again.");
    process.exitCode = 1;
    return;
  }

  if (command === "delete" || command === "uninstall") {
    await deleteFlow();
    return;
  }

  if (command === "setup" || (command === "up" && !loadConfig())) {
    await setupOrchestrator();
    if (command === "setup") return;
  }

  const config = loadConfig();
  if (!config) {
    fail("Not set up yet. Run " + pc.bold("movpot setup") + " first.");
    process.exitCode = 1;
    return;
  }

  await startOnHomeServer(config);
}

async function setupOrchestrator() {
  const flagDomain = flag("domain");
  const flagSsh = flag("ssh");
  const flagTunnel = args.includes("--tunnel");
  const flagAdminUser = flag("admin-user");
  const flagAdminPass = flag("admin-pass");
  const nonInteractive = flagDomain !== undefined || flagSsh !== undefined;

  let answers;
  let generatedPassword = null;
  if (nonInteractive) {
    if (!flagDomain || !flagSsh) {
      fail("Non-interactive setup requires " + pc.bold("--domain=") + " and " + pc.bold("--ssh="));
      process.exitCode = 1;
      return;
    }
    generatedPassword = flagAdminPass ? null : randomBytes(9).toString("base64url");
    answers = {
      domain: flagDomain,
      sshTarget: flagSsh,
      connectMode: flagTunnel ? "tunnel" : "direct",
      adminUsername: flagAdminUser ?? "admin",
      adminPassword: flagAdminPass ?? generatedPassword,
    };
  } else {
    console.log(pc.dim("  A few questions, then movpot takes care of the rest on your home server.\n"));
    answers = await prompts(
      [
        {
          type: "text",
          name: "domain",
          message: "What domain should movpot be reachable on?",
          hint: "e.g. movies.mydomain.com",
          validate: (v) => (DOMAIN_RE.test(v.trim()) ? true : "Please enter a valid domain (e.g. movies.mydomain.com)."),
        },
        {
          type: "text",
          name: "sshTarget",
          message: "How do you reach your home server over SSH?",
          hint: "e.g. pi@192.168.1.50 — not sure? On the home server itself, run 'whoami' and 'hostname -I' (Linux), or check the Tailscale app for its Tailscale IP",
          validate: (v) => (v.trim().length > 0 ? true : "Please enter an SSH target."),
        },
        {
          type: "select",
          name: "connectMode",
          message: "How should the domain reach the home server?",
          choices: [
            {
              title: "Tunnel — server behind a home router with no port forwarding (Cloudflare Tunnel, no port forwarding needed)",
              value: "tunnel",
            },
            {
              title: "Direct — server is reachable from the outside (port forwarding 80/443 possible, e.g. on a VPS)",
              value: "direct",
            },
          ],
          initial: 0,
        },
        {
          type: "text",
          name: "adminUsername",
          message: "Admin username (this is what you'll log in with)",
          initial: "admin",
          validate: (v) => (ADMIN_USERNAME_RE.test(v.trim()) ? true : "3-32 characters."),
        },
        {
          type: "password",
          name: "adminPassword",
          message: "Admin password",
          validate: (v) => (ADMIN_PASSWORD_RE.test(v) ? true : "At least 8 characters."),
        },
      ],
      {
        onCancel: () => {
          warn("Cancelled.");
          process.exit(1);
        },
      },
    );
  }

  const domain = answers.domain.trim();
  const sshTarget = answers.sshTarget.trim();
  const connectMode = answers.connectMode ?? "direct";
  const adminUsername = answers.adminUsername.trim();
  const adminPassword = answers.adminPassword;

  if (connectMode === "tunnel") {
    console.log("");
    console.log(pc.bold("  Before we start — one-time requirement for Tunnel mode:"));
    console.log(`  The domain ${pc.bold(domain)} needs to be added as a DNS zone on a free Cloudflare account.`);
    console.log("  If you haven't done that yet:");
    console.log(`  1. Create a free account at ${pc.cyan("https://dash.cloudflare.com")} (if you don't have one already).`);
    console.log(`  2. There, click "Add a site" → enter ${pc.bold(domain)} → choose the free plan.`);
    console.log("  3. Cloudflare shows you two nameservers (e.g. xxx.ns.cloudflare.com).");
    console.log(`  4. At your domain registrar (wherever you bought ${pc.bold(domain)}), enter exactly those two nameservers.`);
    console.log("  5. Usually takes 5-30 minutes to become active, rarely longer (up to ~24h). Cloudflare emails you once it's active — you can also check the status on the dashboard.");
    console.log(`  Video walkthrough: ${pc.cyan(videoHelp("how to change nameservers to cloudflare"))}`);
    console.log("");
    if (!nonInteractive) {
      const { dnsReady } = await prompts({
        type: "confirm",
        name: "dnsReady",
        message: `Is ${domain} already an active zone on Cloudflare (nameservers switched over)?`,
        initial: false,
      });
      if (!dnsReady) {
        console.log("");
        console.log("  Detailed step-by-step guide with screenshots, from Cloudflare itself:");
        console.log(`  ${pc.cyan("https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/")}`);
        console.log("");
        console.log(pc.dim("  No rush — take care of that first, then just run node cli/bin/movpot.js again."));
        process.exitCode = 1;
        return;
      }
    }
  }

  console.log("");
  step(`Checking SSH connection to ${pc.bold(sshTarget)}…`);
  if (!sshTest(sshTarget)) {
    warn("No passwordless connection possible — you may need to enter a password or confirm a host key.");
    const code = await sshInteractive(sshTarget, "echo connected");
    if (code !== 0) {
      fail("SSH connection to the home server failed.");
      console.log("");
      console.log("  Possible causes:");
      console.log(`  · The address (${pc.bold(sshTarget)}) is wrong — check on the home server itself: whoami and hostname -I (Linux) or ifconfig (macOS).`);
      console.log("  · SSH isn't enabled on the home server yet:");
      console.log("      macOS:  System Settings → General → Sharing → enable \"Remote Login\"");
      console.log("      Linux:  sudo apt install openssh-server && sudo systemctl enable --now ssh");
      console.log("  · A firewall is blocking port 22.");
      console.log(`  Video walkthrough: ${pc.cyan(videoHelp("how to enable ssh remote login"))}`);
      process.exitCode = 1;
      return;
    }
  }
  done("SSH connection is up.");

  if (!findRsync()) {
    fail("No 'rsync' found. Please install it (usually preinstalled on macOS, otherwise e.g. brew install rsync).");
    console.log(`  Video walkthrough: ${pc.cyan(videoHelp("how to install rsync"))}`);
    process.exitCode = 1;
    return;
  }

  step("Copying movpot to the home server…");
  try {
    await sshRun(sshTarget, `bash -lc 'mkdir -p ~/movpot'`);
    await rsyncPush(sshTarget, repoRoot(), "~/movpot");
    done("movpot is up to date on the home server.");
  } catch (err) {
    fail("Could not copy movpot to the home server: " + err.message);
    process.exitCode = 1;
    return;
  }

  step("Checking Node.js on the home server…");
  if (await remoteHasNode(sshTarget)) {
    done("Node.js is present.");
  } else {
    warn("Node.js is not installed on the home server.");
    const install = await nodeInstallCommand(sshTarget);
    if (!install) {
      fail("Couldn't find a known package manager to install Node.js automatically.");
      console.log(pc.dim("  Please install Node.js 20+ manually on the home server: https://nodejs.org/en/download"));
      console.log(`  Video walkthrough: ${pc.cyan(videoHelp("how to install node.js on linux"))}`);
      process.exitCode = 1;
      return;
    }
    let confirmInstall = nonInteractive;
    if (!confirmInstall) {
      const answer = await prompts({
        type: "confirm",
        name: "confirmInstall",
        message: `Install it now automatically? (${install.label})`,
        initial: true,
      });
      confirmInstall = answer.confirmInstall;
    }
    if (!confirmInstall) {
      console.log(pc.dim(`  Install manually later on the home server: ${install.label}`));
      process.exitCode = 1;
      return;
    }
    step("Installing Node.js on the home server… (may take a while, enter sudo password if asked)");
    const installCode = await sshInteractive(sshTarget, install.remoteCommand);
    if (installCode !== 0 || !(await remoteHasNode(sshTarget))) {
      fail("Node.js installation on the home server failed.");
      process.exitCode = 1;
      return;
    }
    done("Node.js installed.");
  }

  step("Setting up movpot on the home server… (may take a while, enter sudo password if asked)");
  const tunnelFlag = connectMode === "tunnel" ? " --tunnel" : "";
  // Base64-encoded, not the plain flags — the admin username/password can contain characters
  // (quotes, $, backticks) that would otherwise break out of the single-quoted remote command
  // string below, since it's all one shell command sent over SSH.
  const adminUserB64 = Buffer.from(adminUsername, "utf-8").toString("base64");
  const adminPassB64 = Buffer.from(adminPassword, "utf-8").toString("base64");
  const setupCode = await sshInteractive(
    sshTarget,
    `bash -lc 'cd ~/movpot && node cli/bin/movpot.js setup --local --domain=${domain}${tunnelFlag} --admin-user-b64=${adminUserB64} --admin-pass-b64=${adminPassB64}'`,
  );
  if (setupCode !== 0) {
    fail("Setup on the home server failed.");
    process.exitCode = 1;
    return;
  }

  saveConfig({ domain, sshTarget, connectMode });

  console.log("");
  done("Setup complete.");
}

async function startOnHomeServer(config) {
  // "up" is meant to work as "just restart with whatever's current" — but only `setup` used to
  // sync code to the home server (via rsync), so a plain restart kept running whatever code was
  // there from the last setup, even after `git pull` updated the LOCAL checkout. Confirmed
  // against a real run: a bug already fixed and pushed was still crashing on the server because
  // of exactly this. Sync first, every time, so "up" always deploys current code too.
  if (findRsync()) {
    step("Syncing current code to the home server…");
    try {
      await sshRun(config.sshTarget, `bash -lc 'mkdir -p ~/movpot'`);
      await rsyncPush(config.sshTarget, repoRoot(), "~/movpot");
      done("Home server code is up to date.");
    } catch (err) {
      warn("Couldn't sync code to the home server, starting with whatever's already there: " + err.message);
    }
  }

  step(`Starting movpot on the home server (${config.sshTarget})…`);
  try {
    // Kill any already-running instance first — otherwise a stale process (e.g. started
    // before a tunnel/DNS fix was applied) keeps holding the port and the old, outdated
    // connection, instead of the fresh one picking it up. Run as its own SSH call, with the
    // classic bracket trick ([m]ovpot instead of movpot) so the pattern doesn't match the
    // literal text of this very shell's own command line and kill itself mid-script.
    // The cloudflared/caddy patterns are scoped to OUR OWN config paths specifically —
    // confirmed against a real home server running other, unrelated cloudflared tunnels for
    // other sites: a bare "cloudflared"/"caddy run" pattern would have killed those too.
    await sshRun(
      config.sshTarget,
      `bash -lc 'pkill -f "[m]ovpot.js up" || true; pkill -f "[c]loudflared.*movpot/cloudflared.yml" || true; pkill -f "[c]addy run.*movpot/Caddyfile" || true'`,
    );
    await sshRun(
      config.sshTarget,
      `bash -lc 'cd ~/movpot && (nohup node cli/bin/movpot.js up --local > movpot.log 2>&1 & disown)'`,
    );
  } catch (err) {
    fail("movpot could not be started on the home server: " + err.message);
    process.exitCode = 1;
    return;
  }
  done("movpot is now running in the background on the home server.");

  console.log("");
  console.log(`  ${pc.bold("movpot (Viewer)")}      ${pc.cyan("https://" + config.domain + "/")}`);
  console.log(`  ${pc.bold("movpot (Management)")}  ${pc.cyan("https://" + config.domain + "/admin")}`);
  console.log("");
  console.log(pc.dim("  Log in under /admin with the admin username/password you set during setup."));
  console.log(pc.dim("  Runs permanently in the background on the home server (log there: ~/movpot/movpot.log)."));
  console.log(pc.dim(`  To stop it: ssh ${config.sshTarget} "pkill -f 'movpot.js up'"`));

  console.log("");
  step(`Verifying https://${config.domain}/ is actually reachable from the outside…`);
  const result = await waitForReachable(config.domain);
  if (result.ok) {
    done(`https://${config.domain}/ is reachable (HTTP ${result.status}).`);
    return;
  }
  warn(`https://${config.domain}/ is not reachable yet.`);
  console.log("");
  if (result.stage === "dns") {
    console.log("  The domain isn't resolving at all yet. Likely cause:");
    console.log("  · The nameserver change hasn't fully propagated yet (can take up to ~24h).");
    console.log("  · Or the DNS/tunnel route was never actually created — check the setup output above for a warning about routeDns/DNS route.");
    console.log(`  Check manually: dig ${config.domain} +short  (and dig NS ${config.domain} +short)`);
  } else if (result.stage === "cloudflare-edge") {
    console.log(`  Cloudflare answered (HTTP ${result.status}) but could not reach the tunnel itself — DNS and Cloudflare are fine, the problem is between Cloudflare and the home server.`);
    console.log("  Likely cause: cloudflared isn't running on the home server, or crashed right after starting.");
    console.log(`  Check the tunnel log: ssh ${config.sshTarget} "tail -n 50 ~/movpot/cloudflared.log"`);
    console.log(`  Check it's actually running: ssh ${config.sshTarget} "pgrep -fa cloudflared"`);
  } else if (result.stage === "server-error") {
    console.log(`  The connection reached your server, but it answered with an error (HTTP ${result.status}).`);
    console.log(`  Check the server log: ssh ${config.sshTarget} "tail -n 50 ~/movpot/movpot.log"`);
  } else {
    console.log("  DNS resolves, but nothing answered. Likely cause:");
    if (config.connectMode === "tunnel") {
      console.log("  · cloudflared isn't running or isn't connected yet on the home server.");
      console.log(`  Check the tunnel log: ssh ${config.sshTarget} "tail -n 50 ~/movpot/cloudflared.log"`);
    } else {
      console.log("  · Caddy isn't running, or port 80/443 isn't reachable from the outside (router port forwarding).");
      console.log(`  Check the Caddy log: ssh ${config.sshTarget} "tail -n 50 ~/movpot/caddy.log"`);
    }
    console.log(`  Check the server log: ssh ${config.sshTarget} "tail -n 50 ~/movpot/movpot.log"`);
  }
  console.log(pc.dim("  This can also just be timing — the check above only waited about 20 seconds. Reloading the page in a minute may simply work."));
}

async function deleteFlow() {
  const config = loadConfig();
  const flagTarget = flag("target");
  const autoYes = args.includes("--yes");

  let target = flagTarget;
  if (!target) {
    const answer = await prompts(
      {
        type: "select",
        name: "target",
        message: "What should be deleted?",
        choices: [
          { title: "Server only — remove movpot from the home server (stop the process, delete all files)", value: "server" },
          { title: "Laptop only — just remove the local connection config here", value: "laptop" },
          { title: "Both — remove the server AND the local config", value: "both" },
        ],
        initial: 2,
      },
      {
        onCancel: () => {
          warn("Cancelled.");
          process.exit(1);
        },
      },
    );
    target = answer.target;
  }

  console.log("");

  if (target === "server" || target === "both") {
    if (!config?.sshTarget) {
      warn("No home server known (no saved config). Skipping server deletion.");
    } else {
      let confirmServer = autoYes;
      if (!confirmServer) {
        const answer = await prompts({
          type: "confirm",
          name: "confirmServer",
          message: `Really remove movpot completely from the home server (${config.sshTarget})? This stops the running process and deletes the entire ~/movpot folder including the database (your media files themselves are untouched, as long as they live outside of it).`,
          initial: false,
        });
        confirmServer = answer.confirmServer;
      }
      if (confirmServer) {
        step(`Stopping movpot on the home server (${config.sshTarget})…`);
        // Scoped to our own config paths — see the note in startOnHomeServer for why a bare
        // "cloudflared"/"caddy run" pattern is not safe on a server running other tunnels too.
        await sshRun(
          config.sshTarget,
          `bash -lc 'pkill -f "[m]ovpot.js up" || true; pkill -f "[c]loudflared.*movpot/cloudflared.yml" || true; pkill -f "[c]addy run.*movpot/Caddyfile" || true'`,
        ).catch(() => {});
        done("Processes stopped.");

        if (config.connectMode === "tunnel" && config.domain) {
          // Delete the actual Cloudflare tunnel too, not just local files — otherwise a later
          // resetup reuses the same tunnel object (found by name) and can inherit stuck/
          // inconsistent routing state from this install, instead of starting clean.
          step("Deleting the Cloudflare tunnel…");
          const tunnelName = `movpot-${config.domain}`;
          await sshRun(config.sshTarget, `bash -lc 'cloudflared tunnel delete -f "${tunnelName}"'`).catch(() => {});
          done("Cloudflare tunnel deleted (if it existed).");
        }

        step("Removing movpot from the home server…");
        await sshRun(config.sshTarget, `bash -lc 'rm -rf ~/movpot'`);
        done("Home server cleaned up.");
      } else {
        console.log(pc.dim("  Skipped server deletion."));
      }
    }
    console.log("");
  }

  if (target === "laptop" || target === "both") {
    let confirmLaptop = autoYes;
    if (!confirmLaptop) {
      const answer = await prompts({
        type: "confirm",
        name: "confirmLaptop",
        message: "Delete the local connection config (movpot.config.json) here?",
        initial: true,
      });
      confirmLaptop = answer.confirmLaptop;
    }
    if (confirmLaptop) {
      const configPath = path.join(repoRoot(), "movpot.config.json");
      if (existsSync(configPath)) {
        rmSync(configPath);
        done("Local config deleted.");
      } else {
        console.log(pc.dim("  No local config present."));
      }
      console.log(pc.dim(`  You can delete the cloned folder itself afterwards: rm -rf ${repoRoot()}`));
    } else {
      console.log(pc.dim("  Skipped laptop cleanup."));
    }
  }

  console.log("");
  done("Done.");
}

/* ============================================================================================
 * Home-server side (--local): the actual install / build / connect / start, run either by
 * the orchestrator above over SSH, or directly if someone runs this on the server themselves.
 * ========================================================================================== */

async function mainLocal() {
  if (command === "setup" || (command === "up" && !loadConfig())) {
    await setup();
    if (command === "setup") return;
  }

  const config = loadConfig();
  if (!config) {
    fail("Not set up yet. Run " + pc.bold("movpot setup --local") + " first.");
    process.exitCode = 1;
    return;
  }

  await start(config);
}

const ADMIN_USERNAME_RE = /^.{3,32}$/;
const ADMIN_PASSWORD_RE = /^.{8,128}$/;

/** Creates (or updates) the admin account directly in the database, matching exactly the same
 * validation and bcrypt hashing the backend's own /auth/register route uses, so the account
 * logs in normally afterwards. Runs as a standalone ESM `node` script using the backend's own
 * already-installed dependencies (@prisma/client, bcryptjs) instead of adding them to the CLI
 * package — the CLI has no reason to depend on Prisma itself. */
async function createAdminAccount(root, username, password) {
  const script = `
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
const prisma = new PrismaClient();
const passwordHash = await bcrypt.hash(process.env.MOVPOT_ADMIN_PASSWORD, 12);
await prisma.user.upsert({
  where: { username: process.env.MOVPOT_ADMIN_USERNAME },
  update: { passwordHash, isAdmin: true },
  create: { username: process.env.MOVPOT_ADMIN_USERNAME, passwordHash, isAdmin: true },
});
await prisma.$disconnect();
`;
  await run("node", ["--input-type=module", "-e", script], {
    cwd: path.join(root, "backend"),
    env: { MOVPOT_ADMIN_USERNAME: username, MOVPOT_ADMIN_PASSWORD: password },
  });
}

async function setup() {
  const flagDomain = flag("domain");
  const flagTunnel = args.includes("--tunnel");
  // The base64 variants are how the laptop orchestrator forwards credentials (safe regardless
  // of special characters); the plain flags remain the direct/documented interface for anyone
  // invoking --local non-interactively themselves.
  const flagAdminUserB64 = flag("admin-user-b64");
  const flagAdminPassB64 = flag("admin-pass-b64");
  const flagAdminUser = flagAdminUserB64 ? Buffer.from(flagAdminUserB64, "base64").toString("utf-8") : flag("admin-user");
  const flagAdminPass = flagAdminPassB64 ? Buffer.from(flagAdminPassB64, "base64").toString("utf-8") : flag("admin-pass");
  const nonInteractive = flagDomain !== undefined;

  let answers;
  let generatedPassword = null;
  if (nonInteractive) {
    generatedPassword = flagAdminPass ? null : randomBytes(9).toString("base64url");
    answers = {
      domain: flagDomain,
      connectMode: flagTunnel ? "tunnel" : "direct",
      adminUsername: flagAdminUser ?? "admin",
      adminPassword: flagAdminPass ?? generatedPassword,
    };
  } else {
    console.log(pc.dim("  A few questions, then movpot takes care of the rest.\n"));
    answers = await prompts(
      [
        {
          type: "text",
          name: "domain",
          message: "What domain should movpot be reachable on?",
          hint: "e.g. movies.mydomain.com — for purely local use just leave 'localhost'",
          initial: "localhost",
        },
        {
          type: (prev) => (prev !== "localhost" ? "select" : null),
          name: "connectMode",
          message: "How should the domain reach this server?",
          choices: [
            {
              title: "Tunnel — server behind a home router with no port forwarding (Cloudflare Tunnel, no port forwarding needed)",
              value: "tunnel",
            },
            {
              title: "Direct — server is reachable from the outside (port forwarding 80/443 in the router possible, e.g. on a VPS)",
              value: "direct",
            },
          ],
          initial: 0,
        },
        {
          type: "text",
          name: "adminUsername",
          message: "Admin username (this is what you'll log in with)",
          initial: "admin",
          validate: (v) => (ADMIN_USERNAME_RE.test(v.trim()) ? true : "3-32 characters."),
        },
        {
          type: "password",
          name: "adminPassword",
          message: "Admin password",
          validate: (v) => (ADMIN_PASSWORD_RE.test(v) ? true : "At least 8 characters."),
        },
      ],
      {
        onCancel: () => {
          warn("Cancelled.");
          process.exit(1);
        },
      },
    );
  }

  const root = repoRoot();
  const config = {
    domain: answers.domain,
    port: 4000,
    mediaPath: "./media",
    connectMode: answers.connectMode ?? "direct",
  };

  console.log("");
  step("Writing configuration…");
  writeBackendEnv(config);
  saveConfig(config);
  done("Configuration saved.");

  step("Installing dependencies (server)…");
  await run("npm", ["install"], { cwd: path.join(root, "backend") });
  done("Server dependencies installed.");

  step("Installing dependencies (movpot)…");
  await run("npm", ["install"], { cwd: path.join(root, "frontend") });
  done("movpot dependencies installed.");

  step("Installing dependencies (management)…");
  await run("npm", ["install"], { cwd: path.join(root, "admin") });
  done("Management dependencies installed.");

  step("Generating Prisma client…");
  await run("npx", ["prisma", "generate"], { cwd: path.join(root, "backend") });
  done("Prisma client ready.");

  step("Setting up the database…");
  await run("npx", ["prisma", "migrate", "deploy"], { cwd: path.join(root, "backend") });
  done("Database is up to date.");

  step("Creating your admin account…");
  await createAdminAccount(root, answers.adminUsername, answers.adminPassword);
  done(`Admin account ready (username: ${pc.bold(answers.adminUsername)}).`);

  step("Building movpot (viewer)…");
  await run("npm", ["run", "build"], { cwd: path.join(root, "frontend") });
  done("movpot built.");

  step("Building movpot (management)…");
  await run("npm", ["run", "build"], { cwd: path.join(root, "admin") });
  done("Management built.");

  if (config.domain !== "localhost") {
    const connected =
      config.connectMode === "tunnel"
        ? await setupTunnelMode(config, root, nonInteractive)
        : await setupDirectMode(config, nonInteractive);
    if (!connected) {
      console.log("");
      fail("Setup did not finish — the domain connection step above did not complete. See the message above for what's missing.");
      process.exitCode = 1;
      return;
    }
  }

  console.log("");
  console.log(pc.bold("  Log in with:"));
  console.log(`  Username  ${pc.cyan(answers.adminUsername)}`);
  console.log(`  Password  ${pc.cyan(answers.adminPassword)}${generatedPassword ? pc.dim("  (auto-generated — save this, it won't be shown again)") : ""}`);
  console.log("");
  done("Setup complete.");
}

async function setupDirectMode(config, nonInteractive) {
  writeCaddyfile(config);
  console.log("");

  step("Looking up your public IP…");
  const ip = await publicIp();
  if (ip) {
    done(`Public IP: ${pc.bold(ip)}`);
  } else {
    warn("Couldn't determine the public IP (no internet access?).");
  }
  console.log("");
  console.log(pc.bold("  How to connect your purchased domain:"));
  console.log(`  1. At your domain registrar (wherever you bought ${pc.bold(config.domain)}), in the DNS section,`);
  console.log(`     add an ${pc.bold("A record")}: ${pc.dim("name")} @ (or subdomain) ${pc.dim("→ value")} ${pc.cyan(ip ?? "<server IP>")}`);
  console.log(`  2. Usually takes 5-30 minutes for DNS to update, rarely longer (${pc.dim("dig " + config.domain)} to check).`);
  console.log(`  3. Ports 80 and 443 need to be reachable from outside (router port forwarding if necessary).`);
  console.log(`  Video walkthrough: ${pc.cyan(videoHelp("how to add an a record dns"))}`);
  console.log("");

  if (findCaddy()) {
    done("Caddy is installed — will handle HTTPS for your domain automatically on start.");
    return true;
  }
  warn("Caddy (for automatic HTTPS) is not installed yet.");
  const install = caddyInstallCommand();
  if (install && !nonInteractive) {
    const { confirmInstall } = await prompts({
      type: "confirm",
      name: "confirmInstall",
      message: `Install it now? (${install.label})`,
      initial: true,
    });
    if (confirmInstall) {
      step("Installing Caddy… (enter sudo password if asked)");
      const exitCode = await new Promise((resolve) => {
        runForeground(install.cmd, install.args, {}).on("exit", resolve);
      });
      if (exitCode === 0 && findCaddy()) {
        done("Caddy installed.");
      } else {
        warn("Caddy installation failed or was incomplete.");
        console.log(pc.dim(`  Finish it manually: ${install.label}`));
      }
    } else {
      console.log(pc.dim(`  You can install it manually later: ${install.label}`));
    }
  } else if (install) {
    console.log(pc.dim(`  Install manually: ${install.label}`));
  } else {
    console.log(pc.dim("  Installation guide: https://caddyserver.com/docs/install"));
    console.log(pc.dim(`  Video walkthrough: ${videoHelp("how to install caddy server")}`));
  }
  // Direct mode's A record is inherently a manual, unverifiable step (DNS may just not have
  // propagated yet) — always report success here; the printed instructions are the guidance.
  return true;
}

async function setupTunnelMode(config, root, nonInteractive) {
  console.log("");
  console.log(pc.bold("  Before we start — one-time requirement for Tunnel mode:"));
  console.log(`  The domain ${pc.bold(config.domain)} needs to be added as a DNS zone on a free Cloudflare account.`);
  console.log("  If you haven't done that yet:");
  console.log(`  1. Create a free account at ${pc.cyan("https://dash.cloudflare.com")} (if you don't have one already).`);
  console.log(`  2. There, click "Add a site" → enter ${pc.bold(config.domain)} → choose the free plan.`);
  console.log("  3. Cloudflare shows you two nameservers (e.g. xxx.ns.cloudflare.com).");
  console.log(`  4. At your domain registrar (wherever you bought ${pc.bold(config.domain)}), enter exactly those two nameservers.`);
  console.log("  5. Usually takes 5-30 minutes to become active, rarely longer (up to ~24h). Cloudflare emails you once it's active — you can also check the status on the dashboard.");
  console.log(`  Video walkthrough: ${pc.cyan(videoHelp("how to change nameservers to cloudflare"))}`);
  console.log("");

  if (!nonInteractive) {
    const { dnsReady } = await prompts({
      type: "confirm",
      name: "dnsReady",
      message: `Is ${config.domain} already an active zone on Cloudflare (nameservers switched over)?`,
      initial: false,
    });
    if (!dnsReady) {
      console.log("");
      console.log("  Detailed step-by-step guide with screenshots, from Cloudflare itself:");
      console.log(`  ${pc.cyan("https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/")}`);
      console.log("");
      console.log(pc.dim("  No rush — take care of that first, then run movpot setup --local again."));
      return false;
    }
  }

  if (!findCloudflared()) {
    warn("cloudflared is not installed yet.");
    const install = cloudflaredInstallCommand();
    if (install && !nonInteractive) {
      const { confirmInstall } = await prompts({
        type: "confirm",
        name: "confirmInstall",
        message: `Install it now? (${install.label})`,
        initial: true,
      });
      if (confirmInstall) {
        step("Installing cloudflared… (enter sudo password if asked)");
        const exitCode = await new Promise((resolve) => {
          runForeground(install.cmd, install.args, {}).on("exit", resolve);
        });
        if (exitCode !== 0 || !findCloudflared()) {
          warn("Installation failed. Please finish it and run " + pc.bold("movpot setup") + " again.");
          return false;
        }
        done("cloudflared installed.");
      } else {
        console.log(pc.dim(`  You can install it manually later: ${install.label}`));
        return false;
      }
    } else {
      console.log(pc.dim(install ? `  Install manually: ${install.label}` : "  Installation guide: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"));
      if (!install) console.log(pc.dim(`  Video walkthrough: ${videoHelp("how to install cloudflared")}`));
      return false;
    }
  } else {
    done("cloudflared is installed.");
  }

  if (!isLoggedIn()) {
    console.log(pc.dim(`  This prints a browser link — open it in any browser (your laptop's is fine) — to log in to Cloudflare. Pick ${pc.bold(config.domain)} specifically, not any other domain in the list.`));
    if (!nonInteractive) {
      const { confirmLogin } = await prompts({ type: "confirm", name: "confirmLogin", message: "Log in now?", initial: true });
      if (!confirmLogin) {
        console.log(pc.dim("  Do it manually later, on the home server itself (this matters — not your laptop): cloudflared tunnel login"));
        console.log(`  More info: ${pc.cyan("https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/")}`);
        return false;
      }
    }
    // Deliberately not gated on nonInteractive: this whole remote script already runs over an
    // SSH session with a real TTY (sshInteractive), so the login prompt/URL surfaces to the
    // user's actual terminal fine even in non-interactive/flag-driven setup. Printing
    // instructions instead and bailing here previously led a real user to run the login
    // command on their own laptop by mistake, which does nothing for the home server.
    step("Opening Cloudflare login…");
    const exitCode = await new Promise((resolve) => {
      runForeground("cloudflared", ["tunnel", "login"], {}).on("exit", resolve);
    });
    if (exitCode !== 0 || !isLoggedIn()) {
      warn("Login wasn't completed. Please run movpot setup again once that's done.");
      return false;
    }
    done("Logged in to Cloudflare.");
  } else {
    done("Already logged in to Cloudflare (reused existing credentials).");
  }

  const tunnelName = `movpot-${config.domain}`;
  step("Setting up the tunnel…");
  let tunnelId = findExistingTunnelId(tunnelName);
  if (tunnelId) {
    done(`Reused existing tunnel (${tunnelName}).`);
  } else {
    tunnelId = createTunnel(tunnelName);
    if (!tunnelId) {
      warn("Couldn't create the tunnel. Is the domain really in this Cloudflare account?");
      console.log(`  Overview of your zones: ${pc.cyan("https://dash.cloudflare.com")}`);
      return false;
    }
    done(`Tunnel created (${tunnelName}).`);
  }

  step("Connecting the domain to the tunnel (DNS is set automatically)…");
  const routeResult = routeDns(tunnelName, config.domain);
  let routed = false;
  if (routeResult.ok) {
    step("Verifying the DNS record actually exists… (can take up to ~30s to propagate)");
    routed = await verifyDnsRecordExists(config.domain);
  }
  if (routed) {
    done(`${config.domain} now points to the tunnel — no manual DNS record needed.`);
  } else {
    warn(routeResult.ok ? "cloudflared reported success, but the DNS record doesn't actually resolve." : "Couldn't set the DNS route automatically.");
    if (routeResult.output) {
      console.log("");
      console.log(pc.dim("  cloudflared said:"));
      console.log(pc.dim("  " + routeResult.output.split("\n").join("\n  ")));
    }
    console.log("");
    const wrongHostname = routeResult.output ? detectWrongZoneHostname(routeResult.output, config.domain) : null;
    if (wrongHostname) {
      console.log(pc.bold(`  cloudflared tried to route "${wrongHostname}" — not "${config.domain}".`));
      console.log(`  This means the Cloudflare login was authorized for a different domain, so ${config.domain} is being treated as a subdomain of the wrong zone instead of its own zone.`);
      console.log("  Fix — log in again and pick the right domain this time:");
      console.log(`  1. On the home server: ssh ${config.sshTarget} "rm -f ~/.cloudflared/cert.pem"`);
      console.log(`  2. Run movpot setup again — in the browser window that opens, select ${pc.bold(config.domain)} specifically (not any other domain in the list).`);
    } else {
      console.log(`  Check manually in the dashboard: ${pc.cyan("https://dash.cloudflare.com")} → ${config.domain} → DNS → Records`);
      console.log(`  More info: ${pc.cyan("https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/routing-to-tunnel/dns/")}`);
    }
  }

  writeTunnelConfig({ root, tunnelId, domain: config.domain, port: config.port });
  config.tunnelId = tunnelId;
  config.tunnelName = tunnelName;
  saveConfig(config);
  done("Tunnel configuration saved.");
  return routed;
}

async function start(config) {
  const root = repoRoot();
  console.log("");
  step("Starting movpot…");
  console.log("");

  const local = `http://localhost:${config.port}`;
  console.log(`  ${pc.bold("movpot (Viewer)")}      ${pc.cyan(local + "/")}`);
  console.log(`  ${pc.bold("movpot (Management)")}  ${pc.cyan(local + "/admin")}`);
  if (config.domain !== "localhost") {
    console.log("");
    console.log(`  ${pc.dim("via your domain (once the tunnel/reverse proxy is running):")}`);
    console.log(`  ${pc.bold("movpot (Viewer)")}      ${pc.cyan("https://" + config.domain + "/")}`);
    console.log(`  ${pc.bold("movpot (Management)")}  ${pc.cyan("https://" + config.domain + "/admin")}`);
  }

  let bridgeProc = null;
  if (config.domain !== "localhost") {
    if ((config.connectMode ?? "direct") === "tunnel") {
      if (config.tunnelId && tunnelConfigExists(root)) {
        bridgeProc = startTunnel(root, config.tunnelId);
        console.log(pc.dim(`  cloudflared is running in the background (log: ${bridgeProc.logPath}) and tunnels ${config.domain} here.`));
      } else {
        warn("The tunnel isn't set up yet. Run " + pc.bold("movpot setup --local") + " again.");
      }
    } else if (caddyfileExists(root)) {
      bridgeProc = startCaddy(root);
      if (bridgeProc) {
        console.log(pc.dim(`  Caddy is running in the background (log: ${bridgeProc.logPath}) and handles HTTPS for ${config.domain} automatically.`));
      } else {
        warn(`Caddy is not installed — https://${config.domain} will only be reachable once a reverse proxy is running in front of it.`);
        console.log(pc.dim("  Installation guide: https://caddyserver.com/docs/install"));
      }
    }
  }

  console.log("");
  console.log(pc.dim("  Log in under /admin with the admin username/password you set during setup."));
  console.log(pc.dim("  Ctrl+C to stop.\n"));

  const proc = runForeground("npx", ["tsx", "src/index.ts"], { cwd: path.join(root, "backend") });
  proc.on("exit", (code) => {
    bridgeProc?.kill();
    process.exit(code ?? 0);
  });
  process.on("SIGINT", () => {
    bridgeProc?.kill();
    proc.kill("SIGINT");
  });
}

main().catch((err) => {
  console.log("");
  fail(err.message ?? String(err));
  process.exitCode = 1;
});
