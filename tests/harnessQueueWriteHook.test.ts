/**
 * The package's post-write check on the pending queue (`spec/harness.md`,
 * *The prompts and their discipline*): what the command a plan slice's agent
 * is armed with answers, run as the provider runs it.
 *
 * **Every case drives the armed command, never an import of the module
 * behind it.** The subject is a hook the provider spawns as its own process
 * over a payload it composes, so a case calling the module in-process would
 * prove a function and not the check: the argv the package rendered, the
 * roots on it, the chain that argv reaches, and the queue that chain decodes
 * are the whole mechanism, and only a spawn exercises them
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). The command comes off the real factory over a real declaration,
 * and the chain the child loads is the same factory over the same
 * declaration on disk.
 *
 * The refusal's own words are not pinned — what is pinned is that the
 * refusal names the file at fault and the field that overran, which is what
 * sends the writing turn to the right line.
 */

import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { harnessChain } from "../harness/chain.ts";
import { PLAN_SLICES } from "../harness/declaration.ts";
import { ENTRY_CAPS } from "../harness/entryExtension.ts";
import { writePlanState } from "../harness/planState.ts";
import type { ClaudeCodeOptions } from "../src/claudeCode.ts";
import { buildFlumeApi, type FlumeApi } from "../src/flumeApi.ts";
import { entryFileName, type PendingEntry } from "../src/PendingSchema.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { stubRunner } from "./helpers/stubRunner.ts";
import {
  SPAWN_BUDGET_MS,
  gitOutSync,
  spawnCaptureSync,
} from "./helpers/subprocess.ts";

// This file spawns the armed command, so it declares the lane's one budget
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`) for cases and hooks
// alike rather than inheriting the runner's default.
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/** The state root the fixture declares, repo-relative. */
const STATE_ROOT = ".flume";

/** The section every fixture entry cites, and the file that holds it. */
const CITE = { path: "spec/harness.md", section: "The phases" };

/**
 * A module of this checkout as a specifier the fixture chain can import.
 * Resolved against this file's own URL, so the chain on disk reaches the same
 * factory this file calls — a consumer's bare specifier would need an install
 * under the fixture repository to answer at all.
 */
const checkoutModule = (rel: string): string =>
  new URL(`../${rel}`, import.meta.url).href;

/**
 * The declaration both halves are built from, without the one field JSON
 * cannot carry: the runner is a factory, spliced into the module on disk as
 * source and handed to the in-process call as a value.
 */
const DECLARED = {
  specLocus: ["spec/**"],
  fence: { build: ["src/**", "tests/**"] },
  slices: {
    enabled: [...PLAN_SLICES],
    sweep: { domain: ["src/**"], posturePages: ["rules/**"] },
  },
  supervisor: { maxParallel: 2, abortThreshold: 5, quarantineScope: "run" },
};

/** The declaration as the in-process factory call takes it. */
const DECLARATION = { ...DECLARED, runner: () => stubRunner };

/**
 * The chain module the fixture repository holds — the package's own factory
 * over the declaration above, which is what the child the hook runs in loads
 * to compose the extension the queue is decoded against.
 */
const CHAIN_SOURCE = [
  `import { harnessChain } from ${JSON.stringify(checkoutModule("harness/chain.ts"))};`,
  `import { stubRunner } from ${JSON.stringify(checkoutModule("tests/helpers/stubRunner.ts"))};`,
  ``,
  `const declared = ${JSON.stringify(DECLARED, null, 2)};`,
  ``,
  `export default (api) => ({`,
  `  chain: harnessChain({ api, declaration: { ...declared, runner: () => stubRunner } }),`,
  `});`,
  ``,
].join("\n");

/** The fixture repository, its state root, its queue, and the API a factory takes. */
let repo: string;
let flumeDir: string;
let queueDir: string;
let api: FlumeApi;

const git = (args: string[]): string => gitOutSync(repo, args).trim();

beforeAll(async () => {
  repo = await mkTempDir("flume-queue-write-hook-");
  flumeDir = join(repo, STATE_ROOT);
  queueDir = join(flumeDir, "plan", "pending");

  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "Fixture"]);
  git(["config", "commit.gpgsign", "false"]);

  await mkdir(join(repo, "spec"), { recursive: true });
  await mkdir(join(repo, "src"), { recursive: true });
  await mkdir(join(repo, "rules"), { recursive: true });
  await mkdir(queueDir, { recursive: true });
  await writeFile(
    join(repo, CITE.path),
    `# The harness package\n\n### ${CITE.section}\n\nThree plan slices and one fanout build phase.\n`,
  );
  await writeFile(join(repo, "src", "index.ts"), "export const seed = 1;\n");
  await writeFile(join(repo, "rules", "posture.md"), "# Posture\n");
  // The base declaration names no `setup`, which reduces to the engine's
  // lockfile-aware installer at every tree the chain provisions, so a
  // fixture standing for a consumer that loads commits one
  // (`installPlan`, `src/setupWorktree.ts`).
  await writeFile(join(repo, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  // git holds no empty directory, and the queue has to be in the tree the
  // child loads over (`harness/init.ts`).
  await writeFile(join(queueDir, ".gitkeep"), "");
  await writeFile(join(flumeDir, "chain.ts"), CHAIN_SOURCE);
  git(["add", "-A"]);
  git(["commit", "-qm", "seed"]);

  // One file per writing slice, through the package's own writer — the plan
  // windows the chain builds read each slice's own file off disk.
  const tip = git(["rev-parse", "HEAD"]);
  writePlanState(flumeDir, "plan-derive", { derivedThrough: tip });
  writePlanState(flumeDir, "plan-sweep", {
    sweptThrough: tip,
    rotation: { kind: "closed" },
  });

  api = buildFlumeApi({ repoRoot: repo, configDir: flumeDir, flumeDir });
});

afterAll(async () => {
  if (repo) await rm(repo, { recursive: true, force: true });
});

/**
 * The command the package arms a plan slice's agent with, off the real
 * factory's own calls into the engine's agent surface.
 *
 * Read here rather than in a shared hook so that a tree arming nothing fails
 * each case by its own name.
 */
function armedCommand(): readonly string[] {
  const captured: ClaudeCodeOptions[] = [];
  harnessChain({
    api: {
      ...api,
      claudeCode: (opts) => {
        captured.push(opts ?? {});
        return api.claudeCode(opts);
      },
    },
    declaration: DECLARATION,
  });
  const armed = captured.flatMap((opts) => opts.hooks ?? []);
  // Non-vacuity: one hook per plan slice, so a chain that armed none — or
  // armed one somewhere else — cannot reach the spawn below.
  expect(armed).toHaveLength(PLAN_SLICES.length);
  const [first] = armed;
  if (first === undefined) throw new Error("no hook was armed");
  for (const hook of armed) {
    expect(hook.command).toEqual(first.command);
  }
  return first.command;
}

/** One entry the queue decodes clean, with `summary` as the case states it. */
const entry = (tag: string, summary: string): PendingEntry => ({
  tag,
  gate: { kind: "open" },
  dependsOnForks: [],
  kind: "work",
  files: {
    new: [],
    edit: [{ path: "src/index.ts", description: "the seed" }],
    retire: [],
  },
  summary,
  per: CITE,
  home: "the package",
  acceptance: "the suite is green",
  tests: ["a behavior this entry introduces"],
  pins: [],
});

/** Write one entry into the queue the way a plan slice writes one, and say where. */
async function writeEntry(entryToWrite: PendingEntry): Promise<string> {
  const path = join(queueDir, entryFileName(entryToWrite.tag));
  await writeFile(path, `${JSON.stringify(entryToWrite, null, 2)}\n`);
  return path;
}

/**
 * The payload the provider hands a post-write hook, as it composes one: the
 * tool that ran, the input it ran with, and the directory it ran in.
 */
const payload = (file: string, tree: string): string =>
  JSON.stringify({
    session_id: "11111111-1111-1111-1111-111111111111",
    transcript_path: join(tree, "transcript.jsonl"),
    cwd: tree,
    hook_event_name: "PostToolUse",
    tool_name: "Write",
    tool_input: { file_path: file, content: "the bytes the tool wrote" },
    tool_response: { filePath: file, success: true },
  });

/**
 * Run the armed command over one payload, as the provider runs it — in the
 * tree the invocation runs in, which the provider states on the payload and
 * spawns the hook in. Defaults to the primary checkout, which is the tree a
 * singleton tick's agent runs in.
 */
function runArmed(
  file: string,
  tree: string = repo,
): { status: number | null; stdout: string; stderr: string } {
  const [binary, ...args] = armedCommand();
  if (binary === undefined) throw new Error("the armed command names no binary");
  const run = spawnCaptureSync(binary, args, {
    input: payload(file, tree),
    cwd: tree,
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** The text the hook handed the agent's next turn, or `undefined` for silence. */
function handedBack(stdout: string): string | undefined {
  if (stdout === "") return undefined;
  const parsed = JSON.parse(stdout) as {
    hookSpecificOutput?: { hookEventName?: string; additionalContext?: string };
  };
  // The provider matches the event back before it reads the text, so an
  // output naming another event is one the agent never sees.
  expect(parsed.hookSpecificOutput?.hookEventName).toBe("PostToolUse");
  return parsed.hookSpecificOutput?.additionalContext;
}

it("the armed check refuses a queue write whose entry overruns the package's summary cap", async () => {
  const over = entry("A-SUMMARY-PAST-THE-CAP", "x".repeat(ENTRY_CAPS.summary + 1));
  const file = await writeEntry(over);

  const run = runArmed(file);
  expect({ status: run.status, stderr: run.stderr }).toEqual({
    status: 0,
    stderr: "",
  });

  // The refusal reaches the agent's own turn, and it names the file to open
  // and the field that overran — not a count of violations the writer would
  // have to go looking for.
  const refusal = handedBack(run.stdout);
  expect(refusal).toBeDefined();
  expect(refusal).toContain(entryFileName(over.tag));
  expect(refusal).toContain("summary");

  await rm(file);
});

it("the armed check says nothing about a queue write the queue's own decode accepts", async () => {
  // The same entry at the cap rather than past it: the agreement half, so
  // the refusal above is the schema's verdict and not the hook's opinion of
  // a long line.
  const atCap = entry("A-SUMMARY-AT-THE-CAP", "x".repeat(ENTRY_CAPS.summary));
  const file = await writeEntry(atCap);

  const run = runArmed(file);
  expect({ status: run.status, stdout: run.stdout, stderr: run.stderr }).toEqual({
    status: 0,
    stdout: "",
    stderr: "",
  });

  await rm(file);
});

it("the armed check says nothing about a write outside the queue", async () => {
  // A malformed entry is sitting in the queue, so the silence below can only
  // come from where the write landed — the arm that keeps a slice's every
  // other write from decoding a directory it never touched.
  const over = entry("A-SECOND-SUMMARY-PAST-THE-CAP", "x".repeat(ENTRY_CAPS.summary + 1));
  const planted = await writeEntry(over);
  const elsewhere = join(flumeDir, "plan", "questions", "a-question.md");
  await mkdir(join(flumeDir, "plan", "questions"), { recursive: true });
  await writeFile(elsewhere, "# A question\n");

  const run = runArmed(elsewhere);
  expect({ status: run.status, stdout: run.stdout, stderr: run.stderr }).toEqual({
    status: 0,
    stdout: "",
    stderr: "",
  });

  // And the planted entry is what the check would have refused, had the
  // write been under the queue: the same command over the same tree.
  const refused = runArmed(planted);
  expect(handedBack(refused.stdout)).toContain(entryFileName(over.tag));

  await rm(planted);
});

it("the armed queue check refuses a malformed entry written under the queue of the worktree the tick runs in", async () => {
  // The tree a fanout tick's agent actually writes in: a linked worktree
  // under the state root, holding a mirror of the tracked layout at the same
  // offset (`spec/worktrees.md`, *Placement — the worktree base*). The command is the
  // one the package arms — the dispatcher's own roots, the primary
  // checkout's — so this case is the whole mechanism on a real tick, and the
  // pre-fix tree answers it with silence.
  const tree = join(flumeDir, "worktrees", "a-tick");
  git(["worktree", "add", "-q", "--detach", tree]);
  const over = entry(
    "A-WORKTREE-SUMMARY-PAST-THE-CAP",
    "x".repeat(ENTRY_CAPS.summary + 1),
  );
  const file = join(tree, STATE_ROOT, "plan", "pending", entryFileName(over.tag));
  await writeFile(file, `${JSON.stringify(over, null, 2)}\n`);

  // Non-vacuity: the primary checkout's own queue carries no entry at all, so
  // the refusal below can only have come from the worktree's — and the same
  // written file read from the primary tree draws nothing, which is what
  // "the tree the invocation runs in" buys.
  expect(
    (await readdir(queueDir)).filter((name) => name.endsWith(".json")),
  ).toEqual([]);
  const fromPrimary = runArmed(file);
  expect({ status: fromPrimary.status, stdout: fromPrimary.stdout }).toEqual({
    status: 0,
    stdout: "",
  });

  const run = runArmed(file, tree);
  expect({ status: run.status, stderr: run.stderr }).toEqual({
    status: 0,
    stderr: "",
  });

  const refusal = handedBack(run.stdout);
  expect(refusal).toBeDefined();
  expect(refusal).toContain(entryFileName(over.tag));
  expect(refusal).toContain("summary");
  // Named by the offset the worktree holds its own queue at, not by the
  // climb from one checkout to another.
  expect(refusal).toContain(`${STATE_ROOT}/plan/pending`);

  git(["worktree", "remove", "--force", tree]);
});
