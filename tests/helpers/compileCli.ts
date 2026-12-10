/**
 * The suite's one compile: vitest's global setup, run once before any worker
 * starts, emits `src/` and `harness/` into {@link CLI_BUILD_DIR} so every
 * spawned CLI starts as plain JavaScript instead of paying tsx's per-process
 * transform — the cost a spawning case pays once per spawn, hundreds of times
 * a run.
 *
 * Emitted, never checked: a type error is the typecheck gate's to report, and
 * tsx — what the suite spawned before — strips types without judging them, so
 * the output is written whatever tsc concludes. What this setup refuses is an
 * entry point the emit did not produce.
 *
 * Incremental, so a run over an unchanged tree pays well under a second; and
 * pruned, because tsc never deletes the output of a source that is gone — an
 * orphan would keep resolving in the spawned CLI and green a case over a
 * module the tree no longer has.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Where the compiled tree lives; gitignored, at repo depth so the CLI's own `package.json` hop resolves. */
export const CLI_BUILD_DIR = join(ROOT, ".test-dist");

const TSC = join(ROOT, "node_modules", "typescript", "bin", "tsc");

export default function compileCli(): void {
  const r = spawnSync(
    process.execPath,
    [
      TSC,
      "-p",
      join(ROOT, "tsconfig.build.json"),
      "--outDir",
      CLI_BUILD_DIR,
      "--declaration",
      "false",
      "--declarationMap",
      "false",
      "--sourceMap",
      "false",
      "--incremental",
      "--tsBuildInfoFile",
      join(CLI_BUILD_DIR, ".tsbuildinfo"),
    ],
    // Uncaptured: a type error is not this setup's to report, and an emit
    // that failed names its remedy below.
    { cwd: ROOT, stdio: "ignore" },
  );
  if (r.error) throw r.error;
  const entry = join(CLI_BUILD_DIR, "src", "cli.js");
  // tsc's ExitStatus enum: 0 is Success and 2 is DiagnosticsPresent_OutputsGenerated
  // (typescript 5.9.3, lib/typescript.js). Any other status wrote nothing, and
  // a tree an earlier run left behind would then run as this one's.
  if ((r.status !== 0 && r.status !== 2) || !existsSync(entry)) {
    throw new Error(
      `flume test harness: the compile emitted no fresh ${entry} (tsc exit ${r.status}). ` +
        "Run `pnpm tsc -p tsconfig.build.json --noEmit` for the reason.",
    );
  }
  for (const top of ["src", "harness"]) pruneOrphans(join(CLI_BUILD_DIR, top));
}

function pruneOrphans(dir: string): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) {
      pruneOrphans(path);
      continue;
    }
    if (!name.name.endsWith(".js")) continue;
    const source = join(ROOT, relative(CLI_BUILD_DIR, path)).replace(/\.js$/, ".ts");
    if (!existsSync(source)) rmSync(path);
  }
}
