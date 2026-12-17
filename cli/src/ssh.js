import { spawnSync } from "node:child_process";
import { run, runForeground } from "./run.js";

export function findSsh() {
  const result = spawnSync("ssh", ["-V"]);
  return !result.error;
}

/** Quick non-interactive reachability check — succeeds only if key-based auth already works. */
export function sshTest(target) {
  const result = spawnSync(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=accept-new", target, "echo", "ok"],
    { encoding: "utf-8" },
  );
  return result.status === 0 && result.stdout.trim() === "ok";
}

/** Runs a remote command with an interactive TTY — needed for password prompts, host-key
 * confirmation, or anything the remote side itself needs a terminal for (sudo, `cloudflared
 * tunnel login`). */
export function sshInteractive(target, remoteCommand) {
  return new Promise((resolve) => {
    runForeground("ssh", ["-t", "-o", "StrictHostKeyChecking=accept-new", target, remoteCommand], {}).on(
      "exit",
      (code) => resolve(code ?? 1),
    );
  });
}

/** Runs a remote command non-interactively, capturing output (only shown on failure). */
export function sshRun(target, remoteCommand) {
  return run("ssh", ["-o", "StrictHostKeyChecking=accept-new", target, remoteCommand]);
}

/** Checks for a working `node` on the home server via a login shell (so nvm/asdf-style PATH
 * setups in .bashrc/.profile are picked up, not just a bare non-login PATH). */
export async function remoteHasNode(target) {
  try {
    await run("ssh", ["-o", "StrictHostKeyChecking=accept-new", target, "bash -lc 'command -v node'"]);
    return true;
  } catch {
    return false;
  }
}

/** Picks the first package manager found on the home server, to choose an install command. */
async function detectPkgManager(target) {
  for (const mgr of ["apt-get", "dnf", "yum", "pacman", "brew"]) {
    try {
      await run("ssh", ["-o", "StrictHostKeyChecking=accept-new", target, `bash -lc 'command -v ${mgr}'`]);
      return mgr;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** The exact command to install a current Node.js on the home server, keyed off whichever
 * package manager is present there — or null if none of the common ones were found. */
export async function nodeInstallCommand(target) {
  const mgr = await detectPkgManager(target);
  if (mgr === "apt-get") {
    return {
      label: "NodeSource setup (apt) for Node.js 20",
      remoteCommand:
        "bash -lc 'curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs'",
    };
  }
  if (mgr === "dnf" || mgr === "yum") {
    return {
      label: `NodeSource setup (${mgr}) for Node.js 20`,
      remoteCommand: `bash -lc 'curl -fsSL https://rpm.nodesource.com/setup_20.x | sudo -E bash - && sudo ${mgr} install -y nodejs'`,
    };
  }
  if (mgr === "pacman") {
    return { label: "pacman install nodejs/npm", remoteCommand: "bash -lc 'sudo pacman -Sy --noconfirm nodejs npm'" };
  }
  if (mgr === "brew") {
    return { label: "brew install node", remoteCommand: "bash -lc 'brew install node'" };
  }
  return null;
}

export function findRsync() {
  const result = spawnSync("rsync", ["--version"]);
  return !result.error;
}

/** Copies the local repo checkout straight to the home server over SSH — used instead of
 * having the home server clone from GitHub itself, so it never needs its own GitHub
 * credentials (the laptop running this already has the code, authenticated or not). Safe to
 * call repeatedly: syncs incrementally and removes files on the remote that no longer exist
 * locally, without touching server-only state (config, database, media). */
export function rsyncPush(target, localDir, remoteDir) {
  return run("rsync", [
    "-az",
    "--delete",
    "--exclude",
    ".git",
    "--exclude",
    "node_modules",
    "--exclude",
    "dist",
    "--exclude",
    "movpot.config.json",
    "--exclude",
    "*.log",
    "--exclude",
    "backend/.env",
    "--exclude",
    "backend/prisma/dev.db*",
    "--exclude",
    "media",
    "--exclude",
    "Caddyfile",
    "--exclude",
    "cloudflared.yml",
    "-e",
    "ssh -o StrictHostKeyChecking=accept-new",
    `${localDir}/`,
    `${target}:${remoteDir}/`,
  ]);
}
