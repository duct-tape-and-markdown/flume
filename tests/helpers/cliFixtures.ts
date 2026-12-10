/**
 * Fixture chains and queues more than one file of the CLI suite calls
 * (`tests/cli.test.ts`, `tests/cliRun.test.ts`, `tests/cliVerbs.test.ts`,
 * `tests/cliStatus.test.ts`), in one home rather than copied per file.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { entryFileName } from "../../src/PendingSchema.ts";
import { DEFAULT_PENDING_REL, resolvePendingDir } from "../../src/paths.ts";

import { exec } from "./subprocess.ts";

/**
 * A queue directory as a fixture seeds one: one `<tag>.json` per entry
 * directly under `dir` (`spec/pending.md`, *The ledger is a directory — one
 * entry per file*), each named by the engine's own rule so a fixture cannot
 * spell a filename the reader would not resolve.
 */
export async function seedQueue(dir: string, entries: unknown[]): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const entry of entries) {
    const tag = (entry as { tag?: unknown }).tag;
    await writeFile(
      join(dir, entryFileName(typeof tag === "string" ? tag : "SOME-TAG")),
      JSON.stringify(entry, null, 2) + "\n",
      "utf8",
    );
  }
}

export function supervisorPolicyChainSrc(policy?: {
  quarantineScope?: "run" | "none";
  abortThreshold?: number;
}): string {
  return (
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: "build",\n` +
    `    description: "",\n` +
    `    promptPath: "prompts/prompt.md",\n` +
    `    concurrency: "fanout",\n` +
    `    writablePaths: ["**"],\n` +
    `    gates: [],\n` +
    // Re-wakes unconditionally so a real multi-tick loop is observable
    // through --max/the abort backstop alone, independent of any
    // pending-work-aware handoff convention a real chain might add.
    `    handoff: () => ["build"],\n` +
    `  }],\n` +
    `  humanOnly: [],\n` +
    (policy !== undefined
      ? `  supervisorPolicy: ${JSON.stringify(policy)},\n`
      : ``) +
    `} });\n`
  );
}

/**
 * Committed, not left on disk uncommitted — every strict queue read
 * the dispatcher acts on now resolves the committed `HEAD` tip, never the
 * working tree (spec/pending.md "Dispatch reads come from the tip, not the
 * tree"), so an uncommitted seed would be invisible to the real `flume
 * loop`/`flume tick` subprocess this feeds.
 */
export async function writeStuckEntryPending(root: string): Promise<void> {
  // Placed by the accessor that owns the undeclared-queue default
  // (`resolvePendingDir`, src/paths.ts), never by a path spelled here — so a
  // consumer that resolved the default differently reads an absent queue
  // rather than a fixture the test steered onto its own answer.
  const queueDir = resolvePendingDir(join(root, ".flume"));
  await seedQueue(queueDir, [
    {
      tag: "STUCK-ENTRY",
      gate: { kind: "open" },
      dependsOnForks: [],
      files: {
        new: [],
        edit: [{ path: "src/stuck.ts", description: "never reached" }],
        retire: [],
      },
    },
  ]);
  const opts = { cwd: root };
  await exec("git", ["add", "--", relative(root, queueDir)], opts);
  await exec("git", ["commit", "-q", "-m", "test: seed STUCK-ENTRY"], opts);
}

export async function writeCapabilityGatedPending(
  root: string,
  capability: string,
): Promise<void> {
  await seedQueue(resolvePendingDir(join(root, ".flume")), [
    {
      tag: "GATED",
      gate: { kind: "requiresCapability", capability },
      dependsOnForks: [],
      files: { new: [], edit: [{ path: "src/gated.ts", description: "gated work" }], retire: [] },
    },
  ]);
}

/**
 * A two-phase chain — singleton "plan" plus fanout "build" — carrying
 * caller-chosen `writablePaths`/`entryChannelPaths` on `build`. `build`
 * is the consumer phase `flume check`'s fence arithmetic reads (the sole
 * fanout-concurrency phase, the sole kind that ever picks from `pending` —
 * `Phase.ts` "Concurrency", `spec/pending.md` "The fork-resolution seam").
 */
export function fanoutCheckChainSrc(
  buildWritablePaths: string[],
  buildChannelPaths: string[] = [],
  pendingDir?: string,
): string {
  return (
    `export default () => ({ chain: {\n` +
    `  phases: [\n` +
    `    {\n` +
    `      name: "plan",\n` +
    `      description: "",\n` +
    `      promptPath: "prompts/prompt.md",\n` +
    `      concurrency: "singleton",\n` +
    `      writablePaths: [".flume/plan/**"],\n` +
    `      gates: [],\n` +
    `      handoff: () => [],\n` +
    `    },\n` +
    `    {\n` +
    `      name: "build",\n` +
    `      description: "",\n` +
    `      promptPath: "prompts/prompt.md",\n` +
    `      concurrency: "fanout",\n` +
    `      writablePaths: ${JSON.stringify(buildWritablePaths)},\n` +
    `      entryChannelPaths: ${JSON.stringify(buildChannelPaths)},\n` +
    `      scopeWritesToEntry: true,\n` +
    `      gates: [],\n` +
    `      handoff: () => [],\n` +
    `    },\n` +
    `  ],\n` +
    `  humanOnly: [],\n` +
    (pendingDir !== undefined
      ? `  pendingDir: ${JSON.stringify(pendingDir)},\n`
      : ``) +
    `} });\n`
  );
}

export async function writeCheckPending(
  root: string,
  entries: unknown[],
  rel: string = DEFAULT_PENDING_REL,
): Promise<void> {
  await seedQueue(join(root, ".flume", rel), entries);
}
