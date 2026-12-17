import { spawn } from "node:child_process";

/**
 * Runs a command, showing its output only if it fails, so the wizard reads
 * as a clean sequence of steps instead of raw npm/tsc noise.
 */
export function run(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, shell: false });
    let output = "";
    proc.stdout?.on("data", (d) => (output += d));
    proc.stderr?.on("data", (d) => (output += d));
    proc.on("error", (err) => reject(new Error(`${cmd} ${args.join(" ")} konnte nicht gestartet werden: ${err.message}`)));
    proc.on("close", (code) => {
      if (code === 0) return resolve(output);
      reject(new Error(`${cmd} ${args.join(" ")} ist mit Code ${code} fehlgeschlagen:\n${output}`));
    });
  });
}

/** Runs a command in the foreground with inherited stdio (for the final server start). */
export function runForeground(cmd, args, options = {}) {
  return spawn(cmd, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, stdio: "inherit" });
}
