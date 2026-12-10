/**
 * The Dispatcher suite's shared fixture and helpers: the temp repository each
 * case runs in ({@link fx}, rebuilt before every case by
 * {@link installDispatcherFixture}) and the reads and writes the cases make
 * against it. The suite is split across files (`tests/Dispatcher.test.ts`,
 * `tests/DispatcherMerge.test.ts`, `tests/DispatcherVerdict.test.ts`,
 * `tests/DispatcherChain.test.ts`) because a file runs its cases in sequence and
 * one file holding them all set the whole lane's wall time.
 */

import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import {
  basename,
  dirname,
  join,
  resolve,
} from "node:path";

import {
  afterEach,
  beforeEach,
  expect,
  onTestFinished,
  vi,
} from "vitest";


import { type LoadedChain } from "../../src/chainLoad.ts";
import { Dispatcher } from "../../src/Dispatcher.ts";
import { type TickVerdictInvocation } from "../../src/tickVerdict.ts";
import { readWorktreeRegistry, worktreeDirName } from "../../src/worktrees.ts";
import { priorAttemptRef, type PriorAttemptRef } from "../../src/priorAttempts.ts";
import type { Agent } from "../../src/Agent.ts";
import { Baton } from "../../src/Baton.ts";
import { type FlumePaths } from "../../src/flumeApi.ts";
import type { Gate } from "../../src/Gate.ts";
import type { Chain, Phase } from "../../src/Phase.ts";
import { entryFileName, type PendingEntry } from "../../src/PendingSchema.ts";
import * as git from "../../src/git.ts";
import { waitFor, type WaitOptions } from "./waitFor.ts";
// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): both types are field types on the already-public
// TickVerdict/TickOutcome, so a chain author needs to be able to name them from
// the package entry point. This import fails tsc if either drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): PromptTemplateUnreadableError is the one wall the public
// readPhaseTemplate raises, so a caller holding it to report its promptPath /
// resolvedPath needs to name the type from the package entry point. This
// import fails tsc if it drops from src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): NoCommitMode is the field type of TickVerdict.noCommit /
// TickOutcome .noCommit / TickResult.noCommit, so a chain author needs to be
// able to name it from the package entry point. This import fails tsc if it
// drops from src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): PriorAttemptKeyspace is the field type of every PriorAttempt
// variant's .key, and QuarantinedTag the element type of
// TickResult.quarantinedTags, so a chain author needs to name both from the
// package entry point. These imports fail tsc if either drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): TickVerdictTiming is the element type of TickVerdict.timings, so
// a chain reading what a tick spent on gates and merges needs to name it from
// the package entry point. This import fails tsc if it drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): StakeLoss is the element type of TickVerdict.stakeLosses /
// TickResult.stakeLosses and PidClaim is the type of its `by`, so a chain
// reading which sibling took an entry needs to name both from the package
// entry point. These imports fail tsc if either drops from src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): EntryRefusalContext is what `Chain.refusesEntry` is handed, so a
// chain author declaring that predicate as a named function needs to name it
// from the package entry point. This import fails tsc if it drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): RefillContext is what `Phase.shouldRefill` is handed and
// RefillsClosed is the type of TickResult.refillsClosed /
// TickVerdict.refillsClosed, so a chain declaring that predicate as a named
// function, or holding the tip it closed a wave at, needs to name both from
// the package entry point. These imports fail tsc if either drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): OrderContext is what `Chain.order` is handed beside the ready
// set and FilingTimes is the type of its `filedAt`, so a chain author
// declaring that policy as a named function, or handing the times to a helper
// of its own, needs to name both from the package entry point. These imports
// fail tsc if either drops from src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): slugify/priorAttemptPath are the chain-facing exported rule
// (spec/loop.md "Prior-outcome feedback to the retrying tick"), so a chain
// author needs to reach them from the package entry point, not just the module
// that defines each.
import {
  forgetAgentBodyThrows,
  makeFixture,
  queueOnDisk,
  queueOnDiskProbe,
  runAgentBody,
  silent,
  type Fixture,
} from "./dispatcherFixture.ts";
// The doubling chai's 40-char truncation forces, taken from its one home
// rather than spelled again here (`.claude/rules/platform-facts.md`, *chai
// truncates an inspected value in an assertion message at 40 characters*):
// a blown wait asserted as `toEqual([])` would red with its own message
// elided, which is the whole thing the record exists to carry.
import { exec } from "./subprocess.ts";


/** The current case's fixture; a live binding, so every importer reads the one the latest `beforeEach` built. */
export let fx: Fixture;

/** Arm the per-case fixture lifecycle in the calling test file. */
export function installDispatcherFixture(): void {
  beforeEach(async () => {
    fx = await makeFixture();
    // The recorder is module state, so it outlives a case
    // (`forgetAgentBodyThrows`, tests/helpers/dispatcherFixture.ts).
    forgetAgentBodyThrows();
  });

  afterEach(async () => {
    await fx.cleanup();
  });
}

/**
 * The ref one prior-attempt record is written under, derived through the
 * engine's own rule rather than a second spelling of it here: a singleton's
 * record is keyed by the phase name, a fanout entry's by its tag
 * (`src/priorAttempts.ts`, `priorAttemptRef`). Every path assertion below
 * composes one of these with `priorAttemptPath`, so a keying change lands in
 * one place on this side too.
 */
export const phaseRef = (name: string): PriorAttemptRef =>
  priorAttemptRef({ name } as Phase);
export const entryRef = (tag: string): PriorAttemptRef =>
  priorAttemptRef({ name: "build" } as Phase, { tag } as PendingEntry);

/**
 * Inject a fixed chain as the per-tick resolver — the `chainLoader` test
 * seam (DispatcherOptions no longer takes a prebuilt `Chain`). Returns the
 * same chain every tick unless the test mutates a closed-over reference.
 *
 * `worktreesBase` is a second argument rather than a chain field because it is
 * the load's answer, not the chain's: a real load evaluates
 * `Chain.worktreesBase` and reports the string it got (`LoadedChain`,
 * `src/chainLoad.ts`), so a seam standing in for one says what that evaluation
 * found. Omitted is "the chain declared none" — which is why a placement test
 * passes the base here instead of declaring a callback this seam never runs.
 */
export function staticLoader(
  chain: Chain,
  worktreesBase?: string,
): () => Promise<LoadedChain> {
  return () => Promise.resolve({ chain, worktreesBase });
}

/**
 * A real `chain.ts` in the fixture's own config dir, declaring
 * `worktreesBase` as the function the field is. The three cases below drive
 * the disk load rather than `staticLoader` for the reason the seam's
 * docstring gives: the declaration is evaluated by `loadChainModule`, which
 * reports the string it got (`LoadedChain`, `src/chainLoad.ts`), so a test
 * handing the dispatcher a pre-made module would be asserting on a base
 * nothing computed. `chain.ts` lands beside the prompt file the
 * fixture already wrote, outside the repo, so the tick's tree stays clean.
 */
export async function declareWorktreesBase(body: string): Promise<void> {
  await writeFile(
    join(fx.configDir, "chain.ts"),
    `import { appendFileSync } from "node:fs";\n` +
      `export default () => ({ chain: { phases: [{ name: "build", ` +
      `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
      `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
      `humanOnly: [], worktreesBase: ${body} } });\n`,
    "utf8",
  );
}

/**
 * Every roots object the declaration above was called with, in order — one
 * NDJSON line per call, so the *count* survives as well as the value. A
 * declaration the load never ran leaves no file, which reads as the empty
 * list rather than as a missing fixture.
 */
export async function rootsSeen(sink: string): Promise<FlumePaths[]> {
  if (!existsSync(sink)) return [];
  return (await readFile(sink, "utf8"))
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as FlumePaths);
}


// ---------- helpers ----------

export async function head(cwd: string): Promise<string> {
  const { stdout } = await exec("git", ["rev-parse", "HEAD"], { cwd });
  return stdout.trim();
}

/**
 * Every ref update the primary checkout's trunk branch took, newest first —
 * one `<sha> <reflog subject>` line each, read off git's own log of the ref
 * rather than off the commits that ref now reaches.
 *
 * The two readings differ exactly where the carry's claim lives
 * (spec/worktrees.md, "Per-entry `afterMerge` revert isolation"): a commit a
 * candidate holds and trunk never fast-forwarded to leaves no line here at
 * all, while one picked onto trunk and then reset back off leaves two. A
 * candidate's own picks cannot reach this log by construction — it is a
 * detached tree, so nothing it commits moves a branch.
 */
export async function trunkRefUpdates(repo: string): Promise<string[]> {
  const branch = await exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: repo,
  });
  const { stdout } = await exec(
    "git",
    ["reflog", "show", "--format=%H %gs", branch.stdout.trim()],
    { cwd: repo },
  );
  return stdout.split("\n").filter((line) => line !== "");
}

/**
 * Every path git registers as a worktree of the fixture repo, the primary
 * checkout aside, sorted — asked of the engine's own registry probe rather
 * than re-spelled here. Every worktree verdict in this file is exact
 * membership over this array: a second decoder beside
 * `readWorktreeRegistry` would judge the paths by a different reading of
 * git's output than the code it is ruling on
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*), and a
 * substring verdict over raw `worktree list` output is worse still — git
 * prints its paths with forward slashes on every platform, so a
 * `not.toContain(join(...))` needle is a string git never emits on win32
 * and the absence goes green over nothing
 * (`.claude/rules/engineering.md`, *A green verdict is proven
 * non-vacuous*). `resolve` folds git's spelling back to the host's, so
 * these paths compare against `join`-built ones on either platform.
 *
 * `read: false` throws rather than reading as an empty set: "the registry
 * could not be read" is not "git registers no worktree", and an absence
 * assertion handed the former would pass on a spawn that failed
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
export async function registeredWorktrees(): Promise<string[]> {
  const registry = await readWorktreeRegistry(fx.repo);
  if (!registry.read) {
    throw new Error(`worktree registry unreadable: ${registry.reason}`);
  }
  return [...registry.worktrees.keys()]
    .filter((p) => p !== resolve(fx.repo))
    .sort();
}

export async function writeAndCommit(
  cwd: string,
  rel: string,
  content: string,
  message: string,
): Promise<void> {
  const abs = join(cwd, rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content);
  await exec("git", ["add", "--", rel], { cwd });
  await exec("git", ["commit", "-q", "-m", message], { cwd });
}

/** The queue directory these fixtures write, absolute. */
export function queueDirOf(repo: string): string {
  return join(repo, ".flume", "plan", "pending");
}

/**
 * Write one entry file's raw content under the queue directory and commit it
 * — every strict read the dispatcher acts on resolves the committed `HEAD`
 * tip, never the working tree (spec/pending.md "Dispatch reads come from the
 * tip, not the tree"), so a fixture that only writes to disk is invisible to
 * it. Swallows exit `1` ("nothing to commit") for a caller that re-writes
 * byte-identical content — the established `isAncestor`/`getLocalConfig`
 * exit-code-as-data pattern (src/git.ts), not a text match on git's own
 * wording.
 */
export async function commitEntryFile(
  repo: string,
  file: string,
  content: string,
): Promise<void> {
  await commitEntryFiles(repo, { [file]: content });
}

/**
 * {@link commitEntryFile} over several files as **one** commit, optionally
 * dated.
 *
 * The filing commit a fixture about the queue's own order needs: entries one
 * commit adds share a filing time and entries two commits add do not
 * (`readFilingTimes`, `src/filingOrder.ts`). `at` dates the commit on both of
 * git's clocks, so a case about the filing axis does not turn on whether the
 * host crossed a whole second between two of them — git stamps a commit time
 * in seconds, and without a date the fixture's own speed decides which cases
 * tie. Absent, git stamps now, which is every other caller's filing.
 */
export async function commitEntryFiles(
  repo: string,
  files: Record<string, string>,
  at?: string,
): Promise<void> {
  for (const [file, content] of Object.entries(files)) {
    const path = join(queueDirOf(repo), file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, "utf8");
  }
  const names = Object.keys(files);
  await exec(
    "git",
    ["add", "--", ...names.map((file) => `.flume/plan/pending/${file}`)],
    { cwd: repo },
  );
  try {
    await exec("git", ["commit", "-q", "-m", `test: pending/${names.join(" ")}`], {
      cwd: repo,
      ...(at === undefined
        ? {}
        : {
            env: {
              ...process.env,
              GIT_AUTHOR_DATE: at,
              GIT_COMMITTER_DATE: at,
            },
          }),
    });
  } catch (err) {
    if ((err as { code?: unknown }).code !== 1) throw err;
  }
}

/**
 * The whole queue as `entries` spells it: one `<tag>.json` per entry, every
 * other entry file removed, committed as one. The listing is the queue
 * (spec/pending.md, *The ledger is a directory — one entry per file*), so a
 * fixture that sets the queue sets the directory.
 */
export async function writePending(
  repo: string,
  entries: PendingEntry[],
): Promise<void> {
  const dir = queueDirOf(repo);
  await mkdir(dir, { recursive: true });
  const wanted = new Set(entries.map((e) => entryFileName(e.tag)));
  for (const name of await readdir(dir)) {
    if (name.endsWith(".json") && !wanted.has(name)) {
      await rm(join(dir, name), { force: true });
    }
  }
  for (const entry of entries) {
    await writeFile(
      join(dir, entryFileName(entry.tag)),
      JSON.stringify(entry, null, 2) + "\n",
      "utf8",
    );
  }
  await exec("git", ["add", "-A", "--", ".flume/plan/pending"], { cwd: repo });
  try {
    await exec("git", ["commit", "-q", "-m", "test: pending queue"], {
      cwd: repo,
    });
  } catch (err) {
    if ((err as { code?: unknown }).code !== 1) throw err;
  }
}

/** This fixture's queue, settled: what a case reads once its tick returned. */
export function readPendingFromDisk(repo: string): PendingEntry[] {
  return queueOnDisk(join(repo, ".flume"), queueDirOf(repo));
}

/**
 * The same queue read **from inside a wave**, as the tags it holds — a read
 * racing the ledger rewrite of whichever sibling just shipped, so a name the
 * rewrite took between the listing and the open is "not yet" rather than a
 * refusal inside an agent body (`queueOnDiskProbe`,
 * tests/helpers/dispatcherFixture.ts).
 */
export function queueTagsWhileRewriting(repo: string): string[] | undefined {
  return queueOnDiskProbe(join(repo, ".flume"), queueDirOf(repo))?.map(
    (e) => e.tag,
  );
}

/**
 * The state root's own entries as they stand right now, sorted — what a
 * probe inside a tick sees the engine holding on disk at that instant.
 */
export async function stateRootEntriesNow(repo: string): Promise<string[]> {
  const dir = join(repo, ".flume");
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).sort();
}

/**
 * Hold until `subject` names a commit on the primary checkout's trunk.
 *
 * A wave carries each entry's span as that entry's own agent finishes
 * (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
 * teardown"), so which of two siblings reaches trunk first is finish order. A
 * case that needs a particular order gates the later agent on this event —
 * never on a sleep, which under the suite's own load is a coin flip.
 */
export async function awaitOnTrunk(repo: string, subject: string): Promise<void> {
  await waitFor(`${subject} on the trunk`, async () => {
    const { stdout } = await exec("git", ["log", "--format=%s", "-n", "50"], {
      cwd: repo,
    });
    return stdout.includes(subject) ? true : undefined;
  });
}

/**
 * One pick's whole ship-lock span, as a wait a sibling slot can hold on: the
 * lock file appears when `drainWaiting` (`src/waveMerge.ts`) takes it and is
 * gone when that span ends — past whatever the pick did inside it, and so
 * past the point a verdict built at that pick was frozen (spec/loop.md "The
 * ship lock and the worktree lock — sibling ticks take turns at git").
 *
 * Event-based rather than a sleep, so the ordering a case claims is the
 * engine's own passage and not a guess at what a merge costs
 * (`tests/helpers/waitFor.ts`). `opts` is how a caller sizes the probe gap to
 * the hold it has to catch: a pick that refuses before its cherry-pick holds
 * the lock for a handful of git spawns, not a whole carry, and a gap sized
 * for the long hold can step over the short one — which reds as a blown wait
 * rather than a silent reorder, but reds an innocent case all the same.
 */
export async function shipLockSpanSettled(
  lockPath: string,
  opts?: WaitOptions,
): Promise<void> {
  await waitFor(
    `a pick's ship-lock hold at ${lockPath}`,
    () => (existsSync(lockPath) ? true : undefined),
    opts,
  );
  await waitFor(
    `that pick's ship-lock span to end at ${lockPath}`,
    () => (existsSync(lockPath) ? undefined : true),
    opts,
  );
}

export function makeEntry(tag: string, editPaths: string[]): PendingEntry {
  return {
    tag,
    gate: { kind: "open" },
    dependsOnForks: [],
    kind: "work",
    files: {
      new: [],
      edit: editPaths.map((p) => ({ path: p, description: "edit" })),
      retire: [],
    },
  };
}

export function makePhase(overrides: Partial<Phase>): Phase {
  return {
    name: "plan",
    description: "test phase",
    promptPath: "prompt.md",
    concurrency: "singleton",
    writablePaths: ["**"],
    gates: [],
    handoff: () => [],
    ...overrides,
  };
}

export function singleAgent(action: (cwd: string) => Promise<void>): Agent {
  return {
    name: "fake-singleton",
    async invoke(inv) {
      await runAgentBody(() => action(inv.cwd));
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };
}

/**
 * One real singleton tick of `phase`, whose agent commits `file`. The tick
 * renders its own prompt and persists it under the name the engine composes
 * (`renderedPromptFileName`, `src/renderedPrompts.ts`), so a case needing that
 * name asks the writer for it instead of spelling the stamp-key-extension
 * grammar a second time (`.claude/rules/engineering.md`, *A seam gate reads
 * what the real writer wrote*). Returns the tick's own invocation row, which
 * is where the writer states the path it wrote.
 */
export async function tickRenderingPrompt(
  phase: string,
  file: string,
): Promise<TickVerdictInvocation> {
  new Baton(join(fx.repo, ".flume")).wake(phase);
  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({
      phases: [makePhase({ name: phase, concurrency: "singleton" })],
      humanOnly: [],
    }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: singleAgent(async (cwd) => {
      await writeAndCommit(cwd, file, `${file}\n`, `${phase}: ${file}`);
    }),
    log: silent,
  });
  const outcome = await dispatcher.tick();
  // Non-vacuity for every caller: the tick really ran an agent, so there is a
  // rendered prompt and a row naming it.
  expect(outcome.result?.committed, `the ${phase} tick committed`).toBe(true);
  expect(outcome.verdict!.invocations).toHaveLength(1);
  return outcome.verdict!.invocations[0]!;
}

/**
 * Fanout agent that dispatches to a per-worktree action by the cwd basename
 * (which equals `worktreeDirName(tag)` — the dispatcher's slug,
 * `tag.toLowerCase().replace(/[^a-z0-9-]+/g, "-")`, unchanged for a tag
 * short enough not to need its length bound).
 */
export function fanoutAgent(
  bySlug: Record<string, (cwd: string) => Promise<number | void>>,
): Agent {
  return {
    name: "fake-fanout",
    async invoke(inv) {
      const slug = basename(inv.cwd);
      const action = bySlug[slug];
      if (!action) {
        throw new Error(`fanoutAgent: no action registered for slug '${slug}'`);
      }
      // Through the body wrapper, because a tick absorbs whatever an
      // invocation throws: a wait blown in here would otherwise reach the
      // case only as an entry that did not commit (`runAgentBody`,
      // tests/helpers/dispatcherFixture.ts).
      //
      // An action that answers with a number ends its invocation on that exit
      // code, which is how a case puts a platform-preempt in a wave beside
      // slots that ship; every other action answers `void` and exits clean.
      const ended = await runAgentBody(() => action(inv.cwd));
      return {
        exitCode: typeof ended === "number" ? ended : 0,
        stdout: "",
        stderr: "",
      };
    },
  };
}

/**
 * A {@link fanoutAgent} with a slot probe around each invocation: the peak
 * number of agents the wave held open at once, and a barrier that opens once
 * `openAt` of them have started.
 *
 * The barrier is how a width claim is proven without a wall-clock window
 * (flaky under CPU contention — the window can elapse before a delayed second
 * invocation even starts): a wave genuinely that wide opens it every time,
 * while a narrower one leaves the invocations waiting on a barrier the last
 * never reaches, failing the case's own timeout rather than quietly reporting
 * a low-but-plausible peak. `openAt: 1` is the no-barrier form, for a case
 * whose claim is that the wave *serialized* — a peak that structurally cannot
 * exceed one is observable with no window at all.
 *
 * The peak is the observable a slot-driven wave leaves for a width claim: a
 * wave refills a freed slot until nothing is pickable (`spec/worktrees.md`,
 * *Fanout and worktrees — provisioning, isolation, teardown*), so which
 * entries ship says nothing about how wide it ran.
 */
export function probedFanoutAgent(
  bySlug: Record<string, (cwd: string) => Promise<void>>,
  openAt: number,
): { agent: Agent; peak: () => number } {
  const inner = fanoutAgent(bySlug);
  let live = 0;
  let peak = 0;
  let started = 0;
  let open!: () => void;
  const barrier = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    agent: {
      name: "probed-fanout",
      async invoke(inv) {
        live++;
        peak = Math.max(peak, live);
        if (++started >= openAt) open();
        await barrier;
        try {
          return await inner.invoke(inv);
        } finally {
          live--;
        }
      },
    },
    peak: () => peak,
  };
}

/**
 * Fixture roots for a bare `loadChainModule` unit. The temp config dir is
 * standing in for a whole checkout, so all three roots are the same
 * directory — the load path only needs them to build the `FlumeApi` it hands
 * the factory, which these chains read only where the declaration under test
 * is itself a function of the roots (`Chain.worktreesBase`). The suite
 * asserting what a *tick* resolves those roots to drives the real Dispatcher
 * instead.
 */
export function chainPaths(cfg: string): FlumePaths {
  return { repoRoot: cfg, configDir: cfg, flumeDir: cfg };
}

// ---------- singleton ----------

/**
 * Stake a live foreign tip claim over trunk's current ref, at the engine's own
 * spelling of that path — a second spelling of the tip-claims layout here
 * would pass while the engine looked somewhere else entirely.
 *
 * The vitest worker plays the live holder, exactly as the CLI's own held-claim
 * case does: no dispatcher in this file declares `ownTipClaimPid`, so any live
 * pid reads as a concurrent engine instance. One home for the staking, because
 * the two waves that arm it — a single ship and a ship behind a ship — differ
 * in which pick is claimed over, never in what a claim is.
 */
export async function stakeForeignTipClaim(): Promise<void> {
  const ref = await git.currentRefPath(fx.repo);
  expect(ref.kind).toBe("ref");
  const claimPath = git.tipClaimPath(
    await git.gitCommonDir(fx.repo),
    ref.kind === "ref" ? ref.path : "",
  );
  await mkdir(dirname(claimPath), { recursive: true });
  await writeFile(claimPath, String(process.pid), "utf8");
}

/**
 * The sibling refusal on the same call as `waveRefusedByPausedMerge`
 * (`tests/DispatcherMerge.test.ts`),
 * taken one step earlier: a live foreign tip claim, checked *before* the
 * rewrite is written.
 *
 * One arming, three cases: what this refusal reports about the disk it did not
 * touch, what the wave reports about the ledger commit it did not land, and
 * what it reports about the gated tip that commit would have left. At module
 * scope for the third, which lives with the rest of the `gatedTip` block
 * below — one arming for all three rather than a second spelling of the
 * claim layout beside it.
 */
export async function waveRefusedByTipClaim(): Promise<{
  outcome: Awaited<ReturnType<Dispatcher["tick"]>>;
  warnings: string[];
  armed: boolean;
}> {
  await writePending(fx.repo, [makeEntry("SHIP-A", ["src/a.ts"])]);
  new Baton(join(fx.repo, ".flume")).wake("build");

  let armed = false;
  const claimTip: Gate = {
    name: "claim-tip",
    when: "afterMerge",
    async run() {
      // Staked from an afterMerge gate so it lands *after* the cherry-pick's
      // own tip check — otherwise nothing ships and the ledger call is never
      // reached at all.
      await stakeForeignTipClaim();
      armed = true;
      return { ok: true, message: "tip claimed by a foreign engine" };
    },
  };

  const warnings: string[] = [];
  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({
      phases: [makePhase({ name: "build", concurrency: "fanout", gates: [claimTip] })],
      humanOnly: [],
    }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: fanoutAgent({
      "ship-a": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SHIP-A): ship"),
    }),
    log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
    maxParallel: 4,
  });

  const outcome = await dispatcher.tick();
  return { outcome, warnings, armed };
}

export const BOOM_B_TIP_READ_REFUSED =
  "fatal: flume-test refused the tip read in BOOM-B's worktree";

/**
 * BOOM-B's wall, shared by both armings below: the tip read `runAttempt` makes
 * once its agent returns refuses, which is no refusal the attempt classifies —
 * it leaves `runFanoutEntry` whole and lands in the wave's `slotError`. The
 * shape the field hit: an agent that explodes, a hook that throws, a read of
 * the tree that will not resolve.
 *
 * Injected at `git.revParse`, not armed by wrecking the `.git` file the
 * worktree is addressed through. That wreck — a `gitdir:` pointer at a path
 * that is not there — denied on posix and denied nothing on the windows lane:
 * the leg never threw, the wave never walled, the slot's tail removed the
 * worktree, and the cases here asserted a wall that never happened while
 * reading evidence off a directory that was already gone. Why git's discovery
 * stops refusing there is unsettled, and no case below needs it settled: the
 * injection denies identically on every host, and `denials()` is the `n > 0`
 * each case pins its wall on — read off the arming, never off the verdict
 * field under test (`.claude/rules/engineering.md`, *A green verdict is
 * proven non-vacuous*).
 *
 * Scoped to BOOM-B's worktree and to the reads that follow `arm()`, which its
 * agent calls: the span base that attempt read before its agent, every sibling
 * slot's reads, and the wave's own tip reads all resolve for real.
 */
export function refuseBoomBTipRead(): { arm: () => void; denials: () => number } {
  const boomWorktree = join("worktrees", worktreeDirName("BOOM-B"));
  let armed = false;
  let denials = 0;
  const realRevParse = git.revParse;
  const spy = vi.spyOn(git, "revParse").mockImplementation(async (cwd, ref) => {
    if (armed && cwd.includes(boomWorktree)) {
      denials++;
      throw new Error(BOOM_B_TIP_READ_REFUSED);
    }
    return realRevParse(cwd, ref);
  });
  // Restored per case rather than by an `afterEach`: both armings are reached
  // from top-level `it`s with no hook of their own, and a `git.revParse` left
  // mocked would follow the suite into whatever runs next.
  onTestFinished(() => {
    spy.mockRestore();
  });
  return {
    arm: () => {
      armed = true;
    },
    denials: () => denials,
  };
}

/**
 * A wave that hits both of its walls, driven once per case.
 *
 * SHIP-A's agent commits a corrupt entry file into the queue before its own
 * span, so the strict read behind its pick refuses and the merge stage
 * records the refusal (`commitAttemptLedger`, `src/waveMerge.ts`). BOOM-B's
 * tip read refuses and lands in the wave's `slotError`
 * ({@link refuseBoomBTipRead}) — the same arming `waveTornDownByASlotLeg`
 * below uses.
 *
 * Nothing here orders the two: a slot leg's throw does not stop a sibling's
 * merge (only the merge holder does), so both walls stand by the time the
 * wave leg leaves, whichever was hit first. That is exactly the wave a throw
 * site per holder classified by source order rather than by what an operator
 * repairs, and the wave whose loser reached no surface once the ranking
 * settled it.
 */
export async function waveHoldingBothWalls(): Promise<{
  outcome: Awaited<ReturnType<Dispatcher["tick"]>> | undefined;
  thrown: unknown;
  corruptEntry: string;
  corruptBytes: string;
  /** How many times BOOM-B's tip read actually refused — the wall's `n > 0`. */
  tipDenials: number;
}> {
  await writePending(fx.repo, [
    makeEntry("SHIP-A", ["src/a.ts"]),
    makeEntry("BOOM-B", ["src/b.ts"]),
  ]);
  new Baton(join(fx.repo, ".flume")).wake("build");

  const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));
  const corrupt = "{ corrupted mid-wave, not json";
  const tip = refuseBoomBTipRead();

  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({
      phases: [makePhase({ name: "build", concurrency: "fanout", gates: [] })],
      humanOnly: [],
    }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: fanoutAgent({
      "ship-a": async (cwd) => {
        await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SHIP-A): ship");
      },
      // Commits nothing: the wall is the read that follows this return.
      "boom-b": async () => {
        tip.arm();
      },
    }),
    log: silent,
    maxParallel: 4,
  });

  let thrown: unknown;
  const outcome = await dispatcher.tick().catch((err: unknown) => {
    thrown = err;
    return undefined;
  });
  return {
    outcome,
    thrown,
    corruptEntry,
    corruptBytes: corrupt,
    tipDenials: tip.denials(),
  };
}

export const GATE_REVERT_INTRO = "committed and was REVERTED by a gate";
export const CLEAN_EXIT_INTRO = "exited cleanly and committed";
export const PREEMPT_INTRO = "cut short by a PLATFORM failure";
export const RENDER_REFUSED_INTRO = "refused BEFORE the agent was invoked";
export const TIP_MOVED_INTRO = "was DISCARDED because the base its";
