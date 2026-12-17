import pc from "picocolors";

export function printBanner() {
  console.log("");
  console.log(pc.bold(pc.cyan("  movpot")) + pc.dim("  —  your own media server"));
  console.log(pc.dim("  ────────────────────────────────────────"));
  console.log("");
}

export function step(text) {
  console.log(pc.cyan("→ ") + text);
}

export function done(text) {
  console.log(pc.green("✓ ") + text);
}

export function warn(text) {
  console.log(pc.yellow("! ") + text);
}

export function fail(text) {
  console.log(pc.red("✗ ") + text);
}
