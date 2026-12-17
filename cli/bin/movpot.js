#!/usr/bin/env node
// Deliberately dependency-free (only Node builtins): this file's only job is to make sure
// the CLI's own npm dependencies (prompts, picocolors) are installed before anything that
// needs them runs — a fresh `git clone` has no cli/node_modules yet, and ES module static
// imports resolve before any code in this file could run, so that check can't live in the
// same module as the `import prompts from "prompts"` line. Once deps are confirmed, it
// hands off to src/cli.js, which has the actual setup/start logic.
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cliDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const markerModule = path.join(cliDir, "node_modules", "prompts");

if (!existsSync(markerModule)) {
  console.log("Bereite movpot-CLI vor (einmalig)…");
  const result = spawnSync("npm", ["install"], { cwd: cliDir, stdio: "inherit" });
  if (result.status !== 0) {
    console.error("\nnpm install für die CLI ist fehlgeschlagen. Bitte manuell ausführen: cd cli && npm install");
    process.exit(result.status ?? 1);
  }
}

await import("../src/cli.js");
