/**
 * The harness package's chain factory (`spec/harness.md`, *The phases*): the
 * phase set one declaration produces, the fence and prompt each phase
 * carries, and the handoff each one runs.
 *
 * Every case drives the **real factory over a real declaration**, parsed by
 * the package's own schema rather than cast into shape — a chain wired from
 * a shape no consumer could have written would prove nothing about the
 * adoption path this factory exists to be.
 *
 * The rendering case is an agreement gate (`.claude/rules/engineering.md`,
 * *A seam gate reads what the real writer wrote*): the real writer is each
 * returned phase's own `promptArgs` over a real `TickContext`, and the real
 * reader is the engine's `renderPrompt` over the markdown the package ships.
 * A hand-authored arg map would re-author, by the tester's hand, exactly the
 * seam that breaks when a prompt grows a placeholder the factory forgot — so
 * the fixture is a real git repository with a real state root under it, and
 * the windows read it with git.
 *
 * The agent cases and the setup cases stay here for that reason, though the
 * agent lives in `harness/agent.ts` and the declared setup's reduction in
 * `harness/provisioning.ts`: what each one claims is that the factory hands
 * the declaration's field to that module and the module's answer to the
 * phase — a seam only the real factory can drive. A case over either module
 * called directly would prove the module and not the wiring.
 */

import { existsSync, rmSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

import { afterAll, beforeAll, expect, it, vi } from "vitest";

import {
  harnessChain,
  PACKAGE_GATE_TIMEOUT_MS,
} from "../harness/chain.ts";
import {
  BUILD_PHASE,
  DEFAULT_SHELL,
  INBOX_PHASE,
  PHASES,
  PLAN_SLICES,
  parseDeclaration,
  type HarnessPhase,
  type PlanSlice,
} from "../harness/declaration.ts";
import { CONTRACT_TOUCHING_FIELD } from "../harness/entryExtension.ts";
import { defaultHandoff, type Handoff } from "../harness/handoff.ts";
import { consumerIgnores } from "../harness/ignores.ts";
import { queueOrder } from "../harness/order.ts";
import { inboxPending, tipRecords } from "../harness/records.ts";
import {
  PLAN_SLICE_PROMPT_SPAN_KEYS,
  promptPath,
  type PromptName,
} from "../harness/prompts.ts";
import {
  INBOX_DIR_REL,
  RECORD_EXT,
  continuingNotePath,
  continuingNotesDir,
  noteGlobs,
  notePath,
  notePaths,
  parkedNotePath,
  parkedNotesDir,
  planStatePath,
} from "../harness/layout.ts";
import { writePlanState } from "../harness/planState.ts";
import type { RunnerContext, RunnerFactory } from "../harness/runner.ts";
import { planSliceWindows } from "../harness/windows.ts";
import type { ClaudeCodeOptions } from "../src/claudeCode.ts";
import { entryDeclaredKey } from "../src/entryKey.ts";
import { mergeBatchWidth } from "../src/gateBatch.ts";
import {
  computeStateRootRel,
  namespacedJoin,
  plainPath,
  stopFlagPath,
} from "../src/paths.ts";
import { buildFlumeApi, type FlumeApi } from "../src/flumeApi.ts";
import type { ShellGateReader } from "../src/builtinGates.ts";
import type { Gate, GateContext, GateResult } from "../src/Gate.ts";
import type {
  Chain,
  Phase,
  RefillContext,
  ShipContext,
  TickContext,
  TickResult,
} from "../src/Phase.ts";
import { DEFAULT_MAX_ENTRY_DEPTH } from "../src/PendingSchema.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import { renderPrompt, type PriorAttempt } from "../src/Prompt.ts";
import { denyFile } from "./helpers/denial.ts";
import { sectionOf } from "./helpers/docSections.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { stubRunner } from "./helpers/stubRunner.ts";
import {
  SPAWN_BUDGET_MS,
  gitOutSync,
  spawnCaptureSync,
} from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/** The engine's own placeholder grammar, as the renderer spells it. */
const PLACEHOLDER = /\{\{([A-Z][A-Z0-9_]*)\}\}/g;

/** The engine's own inline-exec grammar, as the renderer spells it. */
const INLINE_EXEC = /!\s*`([^`]+)`/;

/**
 * A command no host resolves, and the span quoting it — the shape a queue
 * entry or a spec section carries whenever it documents the grammar itself.
 * Unresolvable on purpose: a span that ran would resolve quietly, so only a
 * command that fails proves the sigil never fired.
 */
const COMMAND = "flume-no-such-command-in-this-tree";
const SPAN = `documented as !\`${COMMAND}\` in the corpus`;

/** The state root every case addresses, repo-relative. */
const STATE_ROOT = ".flume";

/**
 * The lockfile the fixture repository commits. The base declaration names no
 * `setup`, which reduces to the engine's lockfile-aware installer at every
 * provisioned tree's root, and a chain load over a tree that installer
 * cannot read is refused (`installPlan`, `src/setupWorktree.ts`) — so a
 * fixture standing for a consumer that loads has to commit one.
 *
 * Nothing here runs it: the cases that provision an undeclared setup
 * substitute the installer on the API they hand the factory.
 */
const LOCKFILE = "pnpm-lock.yaml";

/** The section every fixture entry cites, and the file that holds it. */
const CITE = { path: "spec/harness.md", section: "The phases" };

/**
 * The declared runner, as a factory recording the context it was called
 * with. A fresh recorder per declaration, so a case reading it never
 * inherits another's call.
 *
 * What it returns is the shared stand-in: no case here rules on a named line
 * — that is `tests/harnessJudge.test.ts`'s subject — so nothing drives it.
 */
const recordingRunner = (
  seen: RunnerContext[],
): RunnerFactory => (received) => {
  seen.push(received);
  return stubRunner;
};

/** The declaration every case starts from — a shape a consumer could write. */
const DECLARATION = {
  specLocus: ["spec/**"],
  fence: {
    build: ["src/**", "tests/**"],
    "plan-derive": [`${STATE_ROOT}/scratch/**`],
  },
  runner: recordingRunner([]),
  slices: {
    enabled: [...PLAN_SLICES],
    sweep: { domain: ["src/**"], posturePages: ["rules/**"] },
  },
  supervisor: { maxParallel: 2, abortThreshold: 5, quarantineScope: "run" },
};

/** The fixture repository, its state root, and the API a factory is handed. */
let repo: string;
let flumeDir: string;
let api: FlumeApi;
/** The sha the plan cursors name — one commit behind the tip. */
let cursor: string;

const git = (args: string[]): string => gitOutSync(repo, args).trim();

beforeAll(async () => {
  repo = await mkTempDir("flume-harness-chain-");
  flumeDir = join(repo, STATE_ROOT);

  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "Fixture"]);
  git(["config", "commit.gpgsign", "false"]);

  await mkdir(join(repo, "spec"), { recursive: true });
  await mkdir(join(repo, "src"), { recursive: true });
  await mkdir(join(repo, "rules"), { recursive: true });
  await mkdir(join(flumeDir, "plan"), { recursive: true });

  await writeFile(
    join(repo, CITE.path),
    `# The harness package\n\n### ${CITE.section}\n\nThree plan slices and one fanout build phase.\n`,
  );
  await writeFile(join(repo, "src", "index.ts"), "export const seed = 1;\n");
  await writeFile(join(repo, LOCKFILE), "lockfileVersion: '9.0'\n");
  await writeFile(join(repo, "rules", "posture.md"), "# Posture\n");
  // The queue directory, present and empty: git holds no empty directory, so
  // the placeholder is what keeps it in the tree (`harness/init.ts`).
  await mkdir(join(flumeDir, "plan", "pending"), { recursive: true });
  await writeFile(join(flumeDir, "plan", "pending", ".gitkeep"), "");
  await mkdir(join(flumeDir, "plan", "questions"), { recursive: true });
  await writeFile(
    join(flumeDir, "plan", "questions", "a-parked-fork.md"),
    "# A parked fork\n\nContext.\n",
  );
  git(["add", "-A"]);
  git(["commit", "-qm", "seed"]);
  cursor = git(["rev-parse", "HEAD"]);

  // A second commit past the cursor, so the derive and sweep windows render
  // real material rather than an empty range.
  await writeFile(
    join(repo, CITE.path),
    `# The harness package\n\n### ${CITE.section}\n\nThree plan slices, one job each, and one fanout build phase.\n`,
  );
  git(["add", "-A"]);
  git(["commit", "-qm", "spec: reword the phases"]);

  // Written after the commits because its fields name them, and one file per
  // writing slice, through the package's own writer — the windows read each
  // slice's own file off disk, which is where that slice writes it
  // (`spec/harness.md`, *Plan state as declared state*).
  writePlanState(flumeDir, "plan-derive", { derivedThrough: cursor });
  writePlanState(flumeDir, "plan-sweep", {
    sweptThrough: cursor,
    rotation: { kind: "closed" },
  });

  api = buildFlumeApi({ repoRoot: repo, configDir: flumeDir, flumeDir });
});

afterAll(async () => {
  if (repo) await rm(repo, { recursive: true, force: true });
});

/** The chain the factory returns for a declaration, `DECLARATION` by default. */
const chainFor = (declaration: unknown = DECLARATION): Chain =>
  harnessChain({ api, declaration });

/** One phase by name, or a failure naming what the chain actually carried. */
function phaseNamed(chain: Chain, name: string): Phase {
  const phase = chain.phases.find((candidate) => candidate.name === name);
  if (phase === undefined) {
    throw new Error(
      `no phase named ${name}; the chain carries ${chain.phases
        .map((p) => p.name)
        .join(", ")}`,
    );
  }
  return phase;
}

/** One queue entry, citing the section the fixture's spec file holds. */
const entry = (tag: string): PendingEntry => ({
  tag,
  gate: { kind: "open" },
  dependsOnForks: [],
  kind: "work",
  files: { new: [], edit: [{ path: "src/index.ts", description: "the seed" }], retire: [] },
  summary: "one line",
  per: CITE,
  acceptance: "the suite is green",
  tests: ["a behavior this entry introduces"],
  pins: [],
});

/** The context a tick of `phase` is handed, as the dispatcher builds one. */
function tickContext(phase: Phase): TickContext {
  return {
    cwd: repo,
    flumeDir,
    pending: [entry("SOME-ENTRY")],
    pickable: [],
    priorAttempts: new Map(),
    stateRootRel: STATE_ROOT,
    ...(phase.concurrency === "fanout"
      ? { assignedEntry: entry("SOME-ENTRY") }
      : {}),
  };
}

/** The facts the dispatcher hands `shipped` for one merged entry. */
function shipContext(
  assigned: PendingEntry,
  touchedPaths: readonly string[],
  steps: readonly PendingEntry[] = [],
): ShipContext {
  return {
    entry: assigned,
    steps,
    mergedSha: "0".repeat(40),
    baseSha: "1".repeat(40),
    touchedPaths,
    gateResults: [],
    worktreePath: join(repo, STATE_ROOT, "worktrees", assigned.tag),
    repoRoot: repo,
  };
}

function tickResult(overrides: Partial<TickResult> = {}): TickResult {
  return {
    phaseName: BUILD_PHASE,
    committed: true,
    gateResults: [],
    pendingAfter: [],
    pickableAfter: [],
    priorAttempts: new Map(),
    flumeDir,
    configDir: flumeDir,
    shippedTags: [],
    revertedTags: [],
    ...overrides,
  };
}

/**
 * A minimal open entry — the subject of the per-entry refusal cases, which
 * read the record beside an entry rather than anything the entry declares.
 */
const REFUSAL_ENTRY: PendingEntry = {
  tag: "SOME-ENTRY",
  gate: { kind: "open" },
  dependsOnForks: [],
  kind: "work",
  files: { new: [], edit: [], retire: [] },
};

/**
 * A prior attempt that ran, read the entry it was handed, and committed
 * nothing — standing against the declaration `declaredAs` keys.
 */
const cleanExit = (declaredAs: string): PriorAttempt => ({
  mode: "clean-exit",
  spanBase: "1".repeat(40),
  spanHead: "1".repeat(40),
  finalMessage: "nothing to do here",
  key: "entry",
  keyedAs: "some-entry",
  declaredAs,
  headSha: "9".repeat(40),
  at: "2026-09-16T00:00:00.000Z",
});

/** The refusal context the engine composes for {@link REFUSAL_ENTRY}. */
function refusalContext(
  priorAttempt?: PriorAttempt,
): Parameters<NonNullable<Chain["refusesEntry"]>>[0] {
  return {
    entry: REFUSAL_ENTRY,
    ...(priorAttempt ? { priorAttempt } : {}),
    headSha: "9".repeat(40),
    declaredAs: entryDeclaredKey(REFUSAL_ENTRY),
  };
}

/**
 * The per-entry refusal a built chain carries, with the absence thrown
 * rather than skipped: a factory that declared none would leave every case
 * below green over nothing (`.claude/rules/engineering.md`, *A green verdict
 * is proven non-vacuous*).
 */
function refusalOf(chain: Chain): NonNullable<Chain["refusesEntry"]> {
  const refusesEntry = chain.refusesEntry;
  if (refusesEntry === undefined) {
    throw new Error("the factory declared no per-entry refusal");
  }
  return refusesEntry;
}

it("the package refuses a state root resolved outside the repository, naming both roots", () => {
  // Control: the same declaration over a root inside the repository loads,
  // so the refusal below is the relocation's doing and not the fixture's.
  expect(chainFor().phases.length).toBeGreaterThan(0);

  // A sibling of the fixture repo rather than a child of it, and neither
  // path a substring of the other — so "names both roots" below is read off
  // two distinct spans.
  const relocated = join(tmpdir(), "flume-harness-chain-relocated", STATE_ROOT);
  expect(relocated.startsWith(repo)).toBe(false);
  // The shape the engine reports for such a root: no repo-relative path, so
  // the queue, the records and build's park note address nothing a commit
  // holds.
  expect(computeStateRootRel(repo, relocated)).toBeUndefined();

  const load = (): Chain =>
    harnessChain({
      api: buildFlumeApi({
        repoRoot: repo,
        configDir: relocated,
        flumeDir: relocated,
      }),
      declaration: DECLARATION,
    });

  // Refused at load, not degraded into a chain whose gates address nothing.
  expect(load).toThrow(/outside the repository/);

  let message = "";
  try {
    load();
  } catch (error) {
    message = (error as Error).message;
  }
  // Both roots by name: "outside the repository" alone leaves an operator
  // unable to tell which of the two moved.
  expect({ root: message.includes(relocated), repo: message.includes(repo) }).toEqual({
    root: true,
    repo: true,
  });
});

it("the chain calls the runner factory with the api and a provision function", async () => {
  const seen: RunnerContext[] = [];
  const tree = join(repo, "provisioned-by-the-runner-context");
  await mkdir(tree, { recursive: true });

  harnessChain({
    api,
    declaration: {
      ...DECLARATION,
      runner: recordingRunner(seen),
      // A consumer whose provisioning is its own: the reduction the runner
      // is handed has to be this one, not the engine's installer at a root
      // this consumer never installs at.
      setup: { directories: ["."], restore: "touch provisioned" },
    },
  });

  // Once at load, not once per gate run: the judge drives one runner for the
  // life of the chain.
  expect(seen).toHaveLength(1);
  // The identity-same surface, not a copy of it — the runner's base checkout
  // reads this API's state root, and a second one built beside the
  // declaration would resolve none of it
  // (`spec/harness.md`, *The runner interface*).
  expect(seen[0]!.api).toBe(api);

  // And the declared `setup`, already reduced: what the factory is handed
  // provisions a checkout the way this consumer's build worktree is
  // provisioned, so the runner never re-derives the rule from the
  // declaration it cannot see.
  await seen[0]!.provision(tree);
  expect(existsSync(join(tree, "provisioned"))).toBe(true);
});

it("the factory returns the three plan slices and the build phase from a declaration", () => {
  // Non-vacuity: the package's own phase list is what the expectation is
  // read from, so a list that collapsed would make the assertion trivial.
  expect(PHASES.length).toBe(4);

  const chain = chainFor();

  // Which phases, and how each runs. The order they are declared in is the
  // case below's subject, so this one reads the set — two cases pinning one
  // list would be the second copy that goes stale against the first.
  expect(new Set(chain.phases.map((phase) => phase.name))).toEqual(
    new Set([...PLAN_SLICES, BUILD_PHASE]),
  );
  expect(
    Object.fromEntries(
      chain.phases.map((phase) => [phase.name, phase.concurrency]),
    ),
  ).toEqual({
    ...Object.fromEntries(PLAN_SLICES.map((name) => [name, "singleton"])),
    [BUILD_PHASE]: "fanout",
  });
  // Each phase is complete enough for a tick: a description, gates, and a
  // handoff are what the dispatcher reads before it renders anything.
  for (const phase of chain.phases) {
    expect({
      name: phase.name,
      described: phase.description.length > 0,
      gated: phase.gates.length > 0,
      agent: phase.agent !== undefined,
    }).toEqual({ name: phase.name, described: true, gated: true, agent: true });
  }
  // The package's six entry fields ride the chain, so the queue is validated
  // and the plan prompt's schema block rendered from one declaration.
  expect(Object.keys(chain.entryExtension ?? {})).toContain("per");
});

it("every phase's agent tees its transcript into a path the consumer ignore set names", () => {
  // An agreement gate over the package's own per-run artifact
  // (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
  // wrote*): the real writer is the factory's own agent wiring, and the real
  // reader is `consumerIgnores` over the state root this fixture declares.
  // A capture relocated on one side alone leaves every transcript untracked
  // under a consumer's state root, which the clean-tree gate reads as a
  // dirty tree on whatever tick runs next.
  const captured: string[] = [];
  const chain = harnessChain({
    api: {
      ...api,
      withSessionCapture: (agent, options) => {
        captured.push(options.dir);
        return api.withSessionCapture(agent, options);
      },
    },
    declaration: DECLARATION,
  });

  // Vacuity pin: one capture per phase the factory wired, so a chain that
  // wrapped nothing cannot satisfy the loop below.
  expect(captured).toHaveLength(chain.phases.length);
  expect(chain.phases.length).toBeGreaterThan(0);

  const ignored = new Set(consumerIgnores(STATE_ROOT));
  for (const dir of captured) {
    expect(ignored).toContain(`${relative(repo, dir).split(sep).join("/")}/`);
  }
});

it("the package declares build first and the plan slices after it, the sweep last of them", () => {
  // Non-vacuity, and the claim the second half rests on: the package's own
  // slice order already places the sweep last, so "the sweep last of them"
  // is read off that list rather than respelled here.
  expect(PLAN_SLICES.length).toBe(3);
  expect(PLAN_SLICES.at(-1)).toBe("plan-sweep");

  // Declared order is the priority when the budget is short, and the package
  // leaves the budget at the engine's default of one — so for a consumer
  // that declares no `supervisorPolicy` this list is the whole schedule, and
  // the product outranks insurance.
  expect(chainFor().phases.map((phase) => phase.name)).toEqual([
    BUILD_PHASE,
    ...PLAN_SLICES,
  ]);

  // Whichever slices a declaration enables: build keeps the front, and the
  // enabled ones keep their order behind it rather than closing up in front.
  const withoutSweep = chainFor({
    ...DECLARATION,
    slices: { enabled: ["plan-inbox", "plan-derive"] },
  });
  expect(withoutSweep.phases.map((phase) => phase.name)).toEqual([
    BUILD_PHASE,
    "plan-inbox",
    "plan-derive",
  ]);
});

it("the factory declares the package's queue order", () => {
  // Identity, not behavior: what the order serves is
  // `tests/harnessOrder.test.ts`'s subject, and what this case claims is that
  // the chain a consumer adopts reaches it — an order left off the chain
  // would leave every case over it green while the loop served the engine's
  // default.
  expect(chainFor().order).toBe(queueOrder);

  // On every declaration, not one: the order is the package's opinion about
  // which work is next, and the operator's lever is the goal rank a record
  // places rather than a field here.
  expect(
    chainFor({
      ...DECLARATION,
      slices: { enabled: ["plan-inbox"] },
    }).order,
  ).toBe(queueOrder);
});

it("a plan slice the declaration does not enable is absent from the returned chain", () => {
  // The control: the same declaration with every slice enabled carries it.
  expect(chainFor().phases.map((phase) => phase.name)).toContain("plan-sweep");

  const withoutSweep = chainFor({
    ...DECLARATION,
    slices: { enabled: ["plan-inbox", "plan-derive"] },
  });

  expect(withoutSweep.phases.map((phase) => phase.name)).not.toContain(
    "plan-sweep",
  );
  // Absent, not present-and-permanently-closed: the ladder reads the list it
  // is given, and a slice that can never run reads as a phase the chain
  // carries but nothing wakes.
  expect(() => phaseNamed(withoutSweep, "plan-sweep")).toThrow(/no phase named/);
});

it("the returned build phase is fanout and carries the declaration's fence", () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const globs = noteGlobs(STATE_ROOT);

  // Non-vacuity: the declared fence is what the containment below is read
  // against, so an empty one would assert nothing.
  expect(DECLARATION.fence.build.length).toBeGreaterThan(0);

  expect(build.concurrency).toBe("fanout");
  for (const glob of DECLARATION.fence.build) {
    expect({ glob, fenced: build.writablePaths.includes(glob) }).toEqual({
      glob,
      fenced: true,
    });
  }
  // Beside the consumer's fence, the package's own channel: the notes a tick
  // writes are the package's paths, never globs every consumer copies — and
  // every kind rides it, because which one a tick wrote is what says whether
  // it shipped, parked, or put the rest of the entry down
  // (`spec/harness.md`, *Records as one file each*).
  //
  // Non-vacuity: one glob per kind, so the containment below covers every
  // home a note has rather than whichever one came first. Read off the paths
  // a tick may write rather than a count spelled here, which a home added to
  // both sides would red for nothing.
  expect(globs.length).toBeGreaterThan(0);
  expect(globs.length).toBe(notePaths(STATE_ROOT, "SOME-TAG").length);
  for (const glob of globs) {
    expect({ glob, fenced: build.writablePaths.includes(glob) }).toEqual({
      glob,
      fenced: true,
    });
  }
  // The channel is declared only where a tick consults it — a scoped tick,
  // whose allowance narrows to the entry's files. On an unscoped phase a
  // declared channel is dead, and the engine refuses the chain at load.
  expect(build.entryChannelPaths).toBeUndefined();
  const scoped = phaseNamed(chainFor({ ...DECLARATION, scopeWritesToEntry: true }), BUILD_PHASE);
  expect(scoped.scopeWritesToEntry).toBe(true);
  for (const glob of globs) {
    expect({ glob, channelled: scoped.entryChannelPaths?.includes(glob) }).toEqual({
      glob,
      channelled: true,
    });
  }

  // And the fence is build's alone — a plan slice writes plan artifacts and
  // whatever that slice declared, never build's paths.
  const derive = phaseNamed(chainFor(), "plan-derive");
  for (const glob of DECLARATION.fence.build) {
    expect({ glob, fenced: derive.writablePaths.includes(glob) }).toEqual({
      glob,
      fenced: false,
    });
  }
  expect(derive.writablePaths).toContain(`${STATE_ROOT}/plan/pending/*.json`);
  expect(derive.writablePaths).toContain(DECLARATION.fence["plan-derive"][0]);
});

/**
 * **The drain reads the derive cursor and writes none of it.** Plan state is
 * one file per writer, so `derivedThrough` is derive's alone; the value is the
 * drain's to read, because the one record it may not file an entry for is one
 * whose work is deriving a section changed past it (`spec/harness.md`, *Plan
 * state as declared state*).
 *
 * Asserted at both layers the property lives at — the fence the phase carries
 * and the arguments its prompt is rendered with — because either alone leaves
 * it half held: a block that hands over the sha is still a cursor a drain
 * could write, and a fence that admitted derive's file is still a tick the
 * gates would let ship.
 *
 * **The block hands over the value and no file to put it in.** Derive's state
 * file is the one path a drain's commit is reverted for writing, so a block
 * naming it would send the tick to repair a cursor it may not touch — the one
 * plan state path the drain is handed stays its own.
 *
 * Read off key sets and the arg's own value rather than out of the rendered
 * text: a negative over a whole rendered prompt turns on whatever else that
 * prompt happens to quote (`.claude/rules/posture-sweep.md`, *Standing
 * lenses*), and this drain's prose names the cursor it is told not to move.
 */
it("the inbox drain leaves the derive cursor untouched", async () => {
  const inbox = phaseNamed(chainFor(), INBOX_PHASE);

  // Its own state file, and no sibling's: a drain that stamped `derivedThrough`
  // anyway has the commit reverted rather than the cursor moved.
  expect(inbox.writablePaths.length).toBeGreaterThan(0);
  expect(inbox.writablePaths).toContain(planStatePath(STATE_ROOT, INBOX_PHASE));
  for (const slice of PLAN_SLICES) {
    if (slice === INBOX_PHASE) continue;
    expect({
      slice,
      fenced: inbox.writablePaths.includes(planStatePath(STATE_ROOT, slice)),
    }).toEqual({ slice, fenced: false });
  }

  // And no argument of the drain's carries the cursor's window. Read off the
  // phase's own `promptArgs` over a real context — the producer a tick renders
  // with (`.claude/rules/engineering.md`, *A seam gate reads what the real
  // writer wrote*).
  const args = inbox.promptArgs?.(tickContext(inbox)) ?? {};
  // Vacuity pin: the drain really is handed material, so the absences below
  // are this slice's own fence and not an empty arg map.
  expect(Object.keys(args).length).toBeGreaterThan(0);
  expect(args["RECORDS"]).toBeDefined();
  // The cursor's value is handed over — as data, like every other block this
  // window substitutes (`SLICE_DATA_KEYS`, `harness/sliceWindow.ts`).
  expect(inbox.promptDataKeys).toContain("DERIVE_CURSOR");
  expect(args["DERIVE_CURSOR"]).toContain("derivedThrough");

  // The one plan state path it is handed is its own file, so the block that
  // sends the drain to a state artifact cannot send it to derive's. Read over
  // every value, because the path reaches the prompt inside the blocks the
  // slices share (`harness/prompts.ts`, `planStateBlock`, `artifactsBlock`)
  // rather than as an argument of its own.
  const handed = Object.values(args).join("\n");
  expect(handed).toContain(planStatePath(flumeDir, INBOX_PHASE));
  for (const slice of PLAN_SLICES) {
    if (slice === INBOX_PHASE) continue;
    expect({
      slice,
      handed: handed.includes(planStatePath(flumeDir, slice)),
    }).toEqual({ slice, handed: false });
  }

  // And the shipped prompt names the one placeholder the window substitutes
  // for it — a key set, not a text scan, so prose that mentions the cursor
  // cannot answer for the block.
  const raw = await readFile(promptPath(INBOX_PHASE as PromptName), "utf8");
  const named = [...raw.matchAll(PLACEHOLDER)].map((m) => m[1]);
  expect(named.length).toBeGreaterThan(0);
  expect(named).toContain("DERIVE_CURSOR");

  // The render still resolves, which is what says the prompt and the args
  // agree after the key left both.
  const rendered = await renderPrompt({
    phase: inbox,
    template: await readFile(promptPath(INBOX_PHASE as PromptName), "utf8"),
    cwd: repo,
    flumeDir,
    args,
  });
  expect([...rendered.matchAll(PLACEHOLDER)].map((m) => m[0])).toEqual([]);
});

it("the build fence and the park predicate name one note path under a nested state root", () => {
  // A nested state root, as a relocated `FLUME_DIR` produces one: every path the
  // factory composes carries the offset to it, and on win32 the engine
  // reports that offset in the host's own separator. One derivation
  // normalizes it, so the fence glob and the predicate below cannot end up in
  // different alphabets.
  const nested = join(repo, "state", "alpha", STATE_ROOT);
  const rel = relative(repo, nested).split(sep).join("/");
  // Non-vacuity: the root is genuinely more than one segment deep, which is
  // the only shape whose dialect can differ at all.
  expect(rel.split("/").length).toBeGreaterThan(1);

  const build = phaseNamed(
    harnessChain({
      api: buildFlumeApi({ repoRoot: repo, configDir: nested, flumeDir: nested }),
      declaration: DECLARATION,
    }),
    BUILD_PHASE,
  );
  const assigned = entry("SOME-ENTRY");
  const park = parkedNotePath(rel, assigned.tag);

  // The globs that admit the notes a tick writes, both kinds...
  for (const glob of noteGlobs(rel)) {
    expect({ glob, fenced: build.writablePaths.includes(glob) }).toEqual({
      glob,
      fenced: true,
    });
  }
  // ...and the predicate that reads a park back, on the path git would name.
  expect(build.shipped?.(shipContext(assigned, [park]))).toEqual([]);
  // The kind is the directory: an observation under the same nested root, one
  // segment up, ships.
  expect(
    build.shipped?.(shipContext(assigned, [notePath(rel, assigned.tag)])),
  ).toEqual([assigned.tag]);

  // And the queue the plan slices fence is under the same root, in the same
  // alphabet — composed with `node:path`, so it is the one path here that
  // would otherwise arrive re-dialected.
  const derive = phaseNamed(
    harnessChain({
      api: buildFlumeApi({ repoRoot: repo, configDir: nested, flumeDir: nested }),
      declaration: DECLARATION,
    }),
    "plan-derive",
  );
  expect(derive.writablePaths).toContain(`${rel}/plan/pending/*.json`);
});

it("a note under the parked directory parks its entry", () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const park = parkedNotePath(STATE_ROOT, assigned.tag);

  // The path really is under the parked directory — the one fact the verdict
  // below is about, read off the accessor the build prompt names to the agent
  // rather than assumed from the call.
  expect(park.startsWith(`${parkedNotesDir(STATE_ROOT)}/`)).toBe(true);
  // Non-vacuity: the tick's own fence admits it, so this is a commit a tick
  // could have written rather than one that would have reverted first.
  expect(build.writablePaths).toContain(`${parkedNotesDir(STATE_ROOT)}/*.md`);

  expect(build.shipped?.(shipContext(assigned, [park]))).toEqual([]);
});

it("a note beside the parked directory ships its entry", () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const observation = notePath(STATE_ROOT, assigned.tag);

  // The same tag, the same extension, one directory apart — so the verdict
  // below is the location's doing and nothing else's. A tick with something
  // to tell plan and nothing to refuse writes here, and its entry leaves the
  // queue however little else the commit changed.
  expect(observation).not.toBe(parkedNotePath(STATE_ROOT, assigned.tag));
  expect(observation).not.toContain(`${parkedNotesDir(STATE_ROOT)}/`);

  expect(build.shipped?.(shipContext(assigned, [observation]))).toEqual([
    assigned.tag,
  ]);
  expect(
    build.shipped?.(shipContext(assigned, [observation, "src/index.ts"])),
  ).toEqual([assigned.tag]);
});

/**
 * The steps a span's record names, planted on the span's own tree at the path
 * the build prompt tells the agent to write — the tree `shipped` reads, since
 * a tick's worktree is still on disk while the merge loop classifies it.
 *
 * Written as the agent writes it: a titled record whose body carries the
 * `Finished:` line, so what the predicate reads back is the shape the prompt
 * asks for rather than a tag list by the tester's hand.
 */
async function plantRecord(
  assigned: PendingEntry,
  rel: string,
  finished: readonly string[],
): Promise<string> {
  const at = join(shipContext(assigned, []).worktreePath, rel);
  await mkdir(join(at, ".."), { recursive: true });
  await writeFile(
    at,
    ["# what landed", "", `Finished: ${finished.join(", ")}`, ""].join("\n"),
  );
  return at;
}

/** The two steps a decomposed `work` entry carries in the cases below. */
const stepsOf = (assigned: PendingEntry): PendingEntry[] => [
  { ...entry("A-STEP"), kind: "step" as const, parent: assigned.tag },
  { ...entry("ANOTHER-STEP"), kind: "step" as const, parent: assigned.tag },
];

/**
 * The package's `shipped` answers in tags, and over an entry with steps those
 * tags are the ones the session named (`spec/harness.md`, *A tick puts work
 * down*). A put-down's own answer is unchanged by that: a park ships nothing,
 * and a continuation ships no `work` entry.
 */
it("the package's shipped returns no tag for a commit that put its work down", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const steps = stepsOf(assigned);
  const park = parkedNotePath(STATE_ROOT, assigned.tag);
  const continuing = continuingNotePath(STATE_ROOT, assigned.tag);

  // Non-vacuity: the same span whose note to plan names every step ships the
  // whole session — the entry and each step it was decomposed into — so the
  // empty answers below are the put-down's doing over a populated set.
  const finishing = await plantRecord(
    assigned,
    notePath(STATE_ROOT, assigned.tag),
    ["A-STEP", "ANOTHER-STEP"],
  );
  expect(
    build.shipped?.(
      shipContext(
        assigned,
        ["src/index.ts", notePath(STATE_ROOT, assigned.tag)],
        steps,
      ),
    ),
  ).toEqual([assigned.tag, "A-STEP", "ANOTHER-STEP"]);
  await rm(finishing);

  // A park: nothing of the session leaves the queue, steps included.
  expect(build.shipped?.(shipContext(assigned, [park], steps))).toEqual([]);

  // And a continuation that stands, which is the kind read off the tree
  // rather than the touch (`putDownPredicate`, `harness/putDown.ts`).
  const onDisk = await plantRecord(assigned, continuing, []);
  expect(
    build.shipped?.(shipContext(assigned, [continuing], steps)),
  ).toEqual([]);
  await rm(onDisk);
});

it("a continuing note naming finished steps ships exactly those and leaves the work entry in the queue", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const steps = stepsOf(assigned);
  const continuing = continuingNotePath(STATE_ROOT, assigned.tag);

  // The segment this session landed: one of the two steps, named in the note
  // that says the rest is another tick's.
  const onDisk = await plantRecord(assigned, continuing, ["A-STEP"]);
  // Non-vacuity: the note really is on the span's own tree, at the path the
  // prompt names — so the verdict below is read from a populated record.
  expect(await readFile(onDisk, "utf8")).toContain("Finished: A-STEP");

  const shipped = build.shipped?.(
    shipContext(assigned, ["src/index.ts", continuing], steps),
  );
  // Exactly the step it named: the sibling step stays queued, and so does the
  // `work` entry whose rest this tick put down.
  expect(shipped).toEqual(["A-STEP"]);

  // And the same span whose note names the other step ships that one instead,
  // so the answer follows the record rather than the queue's own order.
  await rm(onDisk);
  await plantRecord(assigned, continuing, ["ANOTHER-STEP"]);
  expect(
    build.shipped?.(shipContext(assigned, ["src/index.ts", continuing], steps)),
  ).toEqual(["ANOTHER-STEP"]);
  await rm(onDisk);
});

it("a note to plan naming the entry's last remaining step ships that step and the work entry with it", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  // The queue as a later tick finds it: one step left, the siblings already
  // shipped by the ticks that named them.
  const steps = [stepsOf(assigned)[1]!];
  const note = notePath(STATE_ROOT, assigned.tag);

  // Non-vacuity, and the whole mechanism in one pair: the same span over the
  // same queue, with the record naming nothing, ships nothing at all — so the
  // tags below are the naming's doing and not a predicate that ships whatever
  // it is handed.
  const silent = await plantRecord(assigned, note, []);
  expect(await readFile(silent, "utf8")).not.toContain("ANOTHER-STEP");
  expect(build.shipped?.(shipContext(assigned, ["src/index.ts", note], steps))).toEqual(
    [],
  );
  await rm(silent);

  const onDisk = await plantRecord(assigned, note, ["ANOTHER-STEP"]);
  expect(
    build.shipped?.(shipContext(assigned, ["src/index.ts", note], steps)),
  ).toEqual([assigned.tag, "ANOTHER-STEP"]);
  await rm(onDisk);
});

it("a commit on a step-bearing entry that names no step ships nothing", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const steps = stepsOf(assigned);
  const note = notePath(STATE_ROOT, assigned.tag);

  // Non-vacuity: the same span whose note names both steps ships the session
  // whole, so the empty answers below are the silence's doing.
  const named = await plantRecord(assigned, note, ["A-STEP", "ANOTHER-STEP"]);
  expect(
    build.shipped?.(shipContext(assigned, ["src/index.ts", note], steps)),
  ).toEqual([assigned.tag, "A-STEP", "ANOTHER-STEP"]);
  await rm(named);

  // A commit with no record at all — the shape that shipped the whole session
  // before a step could be named one at a time.
  expect(
    build.shipped?.(shipContext(assigned, ["src/index.ts"], steps)),
  ).toEqual([]);

  // And a record that says plenty and names no step: shipping by default here
  // would delete steps nobody did.
  const at = join(shipContext(assigned, []).worktreePath, note);
  await mkdir(join(at, ".."), { recursive: true });
  await writeFile(at, "# what I saw\n\nThe gate reads the queue twice.\n");
  expect(
    build.shipped?.(shipContext(assigned, ["src/index.ts", note], steps)),
  ).toEqual([]);
  await rm(at);
});

it("a park on a step-bearing entry ships nothing, whatever steps its note names", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const steps = stepsOf(assigned);
  const park = parkedNotePath(STATE_ROOT, assigned.tag);

  // Non-vacuity: the entry really carries steps, and the same two tags ship
  // when a finishing commit names them — so the empty answer below is the
  // park's doing over a set that can be shipped.
  expect(steps.length).toBeGreaterThan(0);
  const finishing = await plantRecord(
    assigned,
    notePath(STATE_ROOT, assigned.tag),
    ["A-STEP", "ANOTHER-STEP"],
  );
  expect(
    build.shipped?.(
      shipContext(assigned, [notePath(STATE_ROOT, assigned.tag)], steps),
    ),
  ).toEqual([assigned.tag, "A-STEP", "ANOTHER-STEP"]);
  await rm(finishing);

  // The refusal, with its note listing every step the entry has: nothing of a
  // refused entry leaves the queue, and a park is not a channel for shipping
  // part of it.
  const onDisk = await plantRecord(assigned, park, ["A-STEP", "ANOTHER-STEP"]);
  expect(await readFile(onDisk, "utf8")).toContain("Finished: A-STEP");
  expect(build.shipped?.(shipContext(assigned, [park], steps))).toEqual([]);
  await rm(onDisk);
});

it("a finishing commit on a work entry with no steps ships that entry", () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");

  // The entry a producer never decomposed, which every flat queue's is: there
  // is nothing finer to name, so the commit's own landing is the declaration.
  const steps: PendingEntry[] = [];
  expect(steps).toEqual([]);
  expect(build.shipped?.(shipContext(assigned, ["src/index.ts"], steps))).toEqual(
    [assigned.tag],
  );
  // And with its note to plan beside the work, which names no step because the
  // entry carries none.
  expect(
    build.shipped?.(
      shipContext(
        assigned,
        ["src/index.ts", notePath(STATE_ROOT, assigned.tag)],
        steps,
      ),
    ),
  ).toEqual([assigned.tag]);
});

it("a commit carrying a continuing note keeps its entry in the queue", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const continuing = continuingNotePath(STATE_ROOT, assigned.tag);

  // The path really is under the continuing directory — the one fact the
  // verdict below is about, read off the accessor the build prompt names to
  // the agent rather than assumed from the call.
  expect(continuing.startsWith(`${continuingNotesDir(STATE_ROOT)}/`)).toBe(true);
  // Non-vacuity: the tick's own fence admits it, so this is a commit a tick
  // could have written rather than one that would have reverted first.
  expect(build.writablePaths).toContain(
    `${continuingNotesDir(STATE_ROOT)}/*.md`,
  );
  // And the same commit without the note ships, so the verdict below is that
  // note's presence and not a predicate stuck on one answer.
  expect(build.shipped?.(shipContext(assigned, ["src/index.ts"]))).toEqual([
    assigned.tag,
  ]);

  // The note as the tick left it: the worktree is still on disk while the
  // merge loop classifies the entry, and that tree is the commit's.
  const onDisk = join(shipContext(assigned, []).worktreePath, continuing);
  await mkdir(join(onDisk, ".."), { recursive: true });
  await writeFile(onDisk, "# what landed\n\nWhat is next.\n");

  // A green segment of the entry, landed with the rest put down: the span
  // stays on the trunk and the entry stays in the queue for the next tick on
  // it, exactly as a park's does.
  expect(build.shipped?.(shipContext(assigned, [continuing]))).toEqual([]);
  expect(
    build.shipped?.(shipContext(assigned, ["src/index.ts", continuing])),
  ).toEqual([]);

  // And the tick that completes the entry takes the note with it: the same
  // touched path, the file gone from the tree, so the removal is read as the
  // ship it is rather than as the declaration it retires.
  await rm(onDisk);
  expect(
    build.shipped?.(shipContext(assigned, ["src/index.ts", continuing])),
  ).toEqual([assigned.tag]);
});

it("a commit writing a parked note and the entry's work is still a park", () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const park = parkedNotePath(STATE_ROOT, assigned.tag);

  // Vacuity guard: the same commit without the parked note ships, so the
  // verdicts below are that note's presence and not a predicate stuck on one
  // answer.
  expect(build.shipped?.(shipContext(assigned, ["src/index.ts"]))).toEqual([
    assigned.tag,
  ]);

  // A refusal that could not help leaving work behind — a half-finished edit,
  // a test it had to touch to reach the wall — is still a refusal: the
  // predicate reads where the tick wrote, never the shape of the path list
  // around it.
  expect(
    build.shipped?.(shipContext(assigned, ["src/index.ts", park])),
  ).toEqual([]);
  expect(
    build.shipped?.(
      shipContext(assigned, [park, notePath(STATE_ROOT, assigned.tag)]),
    ),
  ).toEqual([]);
});

/**
 * The package's other floor (`spec/loop.md`, *One tick is one fresh
 * process*): the stop flag a contract-touching ship leaves on disk.
 *
 * It is read here and not in `tests/harnessHandoff.test.ts` because its home
 * is the per-span ship consult (`harness/contractStop.ts`): a freed slot
 * refills from the live queue while the wave is still open and reads the flag
 * as it goes (`refillRead`, `src/waveTick.ts`), so the write has to beat that
 * refill rather than wait for the result the wave reports at its end.
 *
 * Asked through the engine's own `stopFlagPath`, the accessor the supervisor
 * and `flume stop` share, over the one state root every case in this file
 * holds — so each case clears the flag on both sides of its verdict.
 */
const stopFlag = (): string => namespacedJoin(stopFlagPath(flumeDir));

/** The entry a producer marked, otherwise the fixture's ordinary one. */
const markedEntry = (tag: string): PendingEntry => ({
  ...entry(tag),
  [CONTRACT_TOUCHING_FIELD]: true,
});

it("the package's shipped writes the stop flag when its span ships a contract-touching entry", () => {
  const chain = chainFor();
  const build = phaseNamed(chain, BUILD_PHASE);
  const assigned = markedEntry("CONTRACT-TOUCHING");
  rmSync(stopFlag(), { force: true });

  // The mark is a field this chain really declares, so the write below is
  // keyed on something a producer could have written and the engine would
  // have parsed — not on a key this case invented.
  expect(Object.keys(chain.entryExtension ?? {})).toContain(
    CONTRACT_TOUCHING_FIELD,
  );
  expect(existsSync(stopFlag())).toBe(false);

  // The span ships, and the flag is on disk by the time the consult answers.
  expect(build.shipped?.(shipContext(assigned, ["src/index.ts"]))).toEqual([
    assigned.tag,
  ]);
  expect(existsSync(stopFlag())).toBe(true);
  rmSync(stopFlag(), { force: true });
});

it("the package's shipped writes no stop flag when its span ships no marked entry", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  rmSync(stopFlag(), { force: true });

  // An ordinary ship: the wave runs on, which is every tick that is not the
  // one this floor exists for.
  const plain = entry("PLAIN");
  expect(plain[CONTRACT_TOUCHING_FIELD]).toBeUndefined();
  expect(build.shipped?.(shipContext(plain, ["src/index.ts"]))).toEqual([
    plain.tag,
  ]);
  expect(existsSync(stopFlag())).toBe(false);

  // Marked but put down: the write keys on the tags the consult is answering
  // with, never on the mark alone. A park leaves the entry in the queue, so
  // the contract the mark describes was never carried and the next slot may
  // still pull against it.
  const parked = markedEntry("CONTRACT-TOUCHING");
  const park = parkedNotePath(STATE_ROOT, parked.tag);
  const onDisk = await plantRecord(parked, park, []);
  expect(build.shipped?.(shipContext(parked, ["src/index.ts", park]))).toEqual(
    [],
  );
  expect(existsSync(stopFlag())).toBe(false);
  await rm(onDisk);

  // The control for both absences: the one fact changed — the same marked
  // entry, shipped — does write the flag.
  expect(build.shipped?.(shipContext(parked, ["src/index.ts"]))).toEqual([
    parked.tag,
  ]);
  expect(existsSync(stopFlag())).toBe(true);
  rmSync(stopFlag(), { force: true });
});

it("a marked step shipping on its own writes the stop flag", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = entry("SOME-ENTRY");
  const [first, second] = stepsOf(assigned);
  if (first === undefined || second === undefined) {
    throw new Error("the fixture's decomposed entry carries two steps");
  }
  const steps = [{ ...first, [CONTRACT_TOUCHING_FIELD]: true }, second];
  rmSync(stopFlag(), { force: true });

  // The work entry carries no mark, and the commit finishes one step of two
  // — so the entry stays queued and a sibling slot may still pull against
  // the contract this step just changed. What ends the run is the mark on
  // what shipped, wherever in the span it sits.
  expect(assigned[CONTRACT_TOUCHING_FIELD]).toBeUndefined();
  const note = notePath(STATE_ROOT, assigned.tag);
  const onDisk = await plantRecord(assigned, note, [first.tag]);
  expect(build.shipped?.(shipContext(assigned, ["src/index.ts", note], steps))).toEqual([
    first.tag,
  ]);
  expect(existsSync(stopFlag())).toBe(true);
  rmSync(stopFlag(), { force: true });

  // And the unmarked step finishing alone leaves the loop running, so the
  // verdict above is the mark's doing and not the partial ship's.
  await rm(onDisk);
  const other = await plantRecord(assigned, note, [second.tag]);
  expect(build.shipped?.(shipContext(assigned, ["src/index.ts", note], steps))).toEqual([
    second.tag,
  ]);
  expect(existsSync(stopFlag())).toBe(false);
  await rm(other);
});

it("a denied stop flag path makes the package's shipped throw rather than answer the marked span's tags", () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const assigned = markedEntry("CONTRACT-TOUCHING");
  const consult = (): readonly string[] | undefined =>
    build.shipped?.(shipContext(assigned, ["src/index.ts"]));

  // The write is unguarded on purpose, so the refusal is the consult's own
  // throw and the merge is what reports it. Denied structurally — a
  // directory where the flag's file goes, which fails the write at the open
  // on every host and under every uid, where a permission bit would deny
  // nothing on win32 (`tests/helpers/denial.ts`).
  denyFile(stopFlag());

  // The claim is that the refusal *names* the path, so this leg is a
  // comparison and spends the fold: node spells the failing open in win32's
  // plain alphabet while `stopFlag()` rides out namespaced for its fs uses,
  // and the two messages would differ by the prefix alone —
  // `.claude/rules/platform-facts.md`,
  // "realpathSync keeps the \\?\ prefix only where nothing resolved". A
  // no-op on posix, which is why the windows lane is this fold's proof.
  expect(consult).toThrow(plainPath(stopFlag()));
  rmSync(stopFlag(), { recursive: true, force: true });

  // The control: one fact changed — a writable state root under the same
  // marked span — and the consult answers the tags it refused to answer
  // above, so the throw is the denial's doing and not the fixture's.
  expect(consult()).toEqual([assigned.tag]);
  expect(existsSync(stopFlag())).toBe(true);
  rmSync(stopFlag(), { force: true });
});

it("each returned phase names its prompt by an absolute path the package ships", () => {
  const chain = chainFor();
  expect(chain.phases.length).toBeGreaterThan(0);

  for (const phase of chain.phases) {
    // Resolved from the package's own location, not from any cwd: that is
    // what lets a consumer's state root reach the same bytes this repo does.
    expect({
      name: phase.name,
      address: phase.promptPath,
      absolute: isAbsolute(phase.promptPath),
      shipped: existsSync(phase.promptPath),
    }).toEqual({
      name: phase.name,
      address: promptPath(phase.name as PromptName),
      absolute: true,
      shipped: true,
    });
  }
});

it("the factory passes the declared supervisor policy to the chain whole", () => {
  // Non-vacuity: a policy with no knob in it would make the equality below
  // hold over nothing.
  expect(Object.keys(DECLARATION.supervisor).length).toBeGreaterThan(0);

  // Whole, over the one knob this factory declares a value for beneath the
  // copy — every other omitted knob falls through to the engine's own
  // default rather than to a value this factory chose.
  expect(chainFor().supervisorPolicy).toEqual({
    gateTimeoutMs: PACKAGE_GATE_TIMEOUT_MS,
    ...DECLARATION.supervisor,
  });

  const { supervisor: _omitted, ...withoutPolicy } = DECLARATION;
  expect(chainFor(withoutPolicy).supervisorPolicy).toEqual({
    gateTimeoutMs: PACKAGE_GATE_TIMEOUT_MS,
  });
});

/**
 * The gate deadline is the one supervisor knob this factory *decides* rather
 * than forwards (`PACKAGE_GATE_TIMEOUT_MS`, `harness/chain.ts`): the engine
 * declares no default, because a tick runs without one
 * (`.claude/rules/engine-boundary.md`, *Surface, not prescription*), and a
 * consumer that adopted this factory and never heard of the knob would
 * otherwise run every gate uncapped.
 */
it("the harness package declares a gate deadline for its consumers", () => {
  // Non-vacuity in the direction that matters: the fixture declares no
  // deadline of its own, so what the chain carries is the package's and not
  // a value forwarded through the copy above.
  expect("gateTimeoutMs" in DECLARATION.supervisor).toBe(false);

  expect(chainFor().supervisorPolicy?.gateTimeoutMs).toBe(
    PACKAGE_GATE_TIMEOUT_MS,
  );

  // A bound on the whole gate: the slowest one measured on this repository
  // is a sixteen-minute `afterMerge` batch, and a default at that number
  // would kill the next healthy run on a slower host.
  expect(PACKAGE_GATE_TIMEOUT_MS).toBeGreaterThan(3 * 16 * 60_000);

  // And a consumer that states its own overrides it, which is what makes
  // this a default rather than the package's opinion imposed.
  expect(
    chainFor({
      ...DECLARATION,
      supervisor: { ...DECLARATION.supervisor, gateTimeoutMs: 1_234 },
    }).supervisorPolicy?.gateTimeoutMs,
  ).toBe(1_234);
});

it("a declared capabilities list reaches Chain.capabilities whole", () => {
  // The shared fixture declares none, so this case states its own list —
  // which is also what keeps the absence pin below reading the fixture
  // rather than a field this case deleted from it.
  const capabilities = ["network", "docker-daemon"];

  expect(chainFor({ ...DECLARATION, capabilities }).capabilities).toEqual(
    capabilities,
  );
});

it("a declaration naming no capabilities leaves Chain.capabilities unasserted", () => {
  // Non-vacuity: the fixture is the declaration that names no capabilities,
  // so a fixture that grew the field would make the assertion below hold for
  // the wrong reason.
  expect(DECLARATION).not.toHaveProperty("capabilities");

  // Undeclared stays undeclared rather than becoming an empty assertion: a
  // `requiresCapability` entry is held back either way, but only an absent
  // field says the chain never spoke on it.
  expect(chainFor().capabilities).toBeUndefined();
});

it("a declared worktreesBase reaches Chain.worktreesBase unchanged", () => {
  // The shared fixture declares none, so this case states its own — which is
  // also what keeps the absence pin below reading the fixture rather than a
  // field this case deleted from it.
  const worktreesBase: NonNullable<Chain["worktreesBase"]> = (paths) =>
    join(paths.repoRoot, "..", "flume-worktrees");

  // The function itself, not a base this factory evaluated: the engine runs
  // it once per chain load against the roots it resolved, which is the only
  // place the roots exist.
  expect(chainFor({ ...DECLARATION, worktreesBase }).worktreesBase).toBe(
    worktreesBase,
  );
});

it("a declaration naming no worktreesBase leaves Chain.worktreesBase absent", () => {
  // Non-vacuity: the fixture is the declaration that names no base, so a
  // fixture that grew the field would make the assertion below hold for the
  // wrong reason.
  expect(DECLARATION).not.toHaveProperty("worktreesBase");

  // Undeclared stays undeclared. The engine reads an absent base as its own
  // `<flumeDir>/worktrees` (`worktreesBase`, `src/paths.ts`), so a factory
  // that supplied one here would place a silent consumer's worktrees
  // somewhere they would have to discover to move.
  expect(chainFor().worktreesBase).toBeUndefined();
});

it("a declared maxEntryDepth reaches Chain.maxEntryDepth", () => {
  // The shared fixture declares none, so this case states its own — and off
  // the engine's default, so what the chain carries below is attributable to
  // the declaration rather than to the parse's fallback.
  const maxEntryDepth = 2;
  expect(maxEntryDepth).not.toBe(DEFAULT_MAX_ENTRY_DEPTH);

  // The number, handed over whole: the dispatcher's own queue parses read it
  // off the chain, and the package's prompt render and gates read the same
  // declared field, so one declaration is one cap on every side
  // (`harness/prompts.ts`, `harness/gates.ts`).
  expect(chainFor({ ...DECLARATION, maxEntryDepth }).maxEntryDepth).toBe(
    maxEntryDepth,
  );
});

it("a declaration naming no maxEntryDepth leaves Chain.maxEntryDepth absent", () => {
  // Non-vacuity: the fixture is the declaration that names no cap, so a
  // fixture that grew the field would make the assertion below hold for the
  // wrong reason.
  expect(DECLARATION).not.toHaveProperty("maxEntryDepth");

  // Undeclared stays undeclared, which every queue parse reads as the
  // engine's own default (`DEFAULT_MAX_ENTRY_DEPTH`, `src/PendingSchema.ts`)
  // rather than as a depth this factory chose for a silent consumer.
  expect(chainFor().maxEntryDepth).toBeUndefined();
});

it("a declared friction directory reaches Chain.friction", () => {
  // The shared fixture declares none, so this case states its own — which is
  // also what keeps the absence arm below reading the fixture rather than a
  // field this case deleted from it.
  expect(DECLARATION).not.toHaveProperty("friction");

  // Whole and unchanged: what the package does with the channel is read the
  // directory the engine was told about, never a second spelling of it.
  expect(chainFor({ ...DECLARATION, friction: "friction" }).friction).toBe(
    "friction",
  );

  // Undeclared stays undeclared. The engine reads an absent `friction` as the
  // whole channel off (`spec/chain.md`, *`Chain.friction` — the declared
  // friction channel*), so a factory that supplied one here would turn a
  // consumer's silence into a directory it has to discover to switch off.
  expect(chainFor().friction).toBeUndefined();
});

it("every placeholder the package's prompts name is supplied by the phase the factory returns for it", async () => {
  const chain = chainFor();
  expect(chain.phases.length).toBeGreaterThan(0);

  for (const phase of chain.phases) {
    const ctx = tickContext(phase);
    // The real writer: the phase's own `promptArgs`, with nothing added by
    // hand. The real reader: the engine's renderer, which refuses a prompt
    // naming an arg nothing supplied.
    const args = phase.promptArgs?.(ctx) ?? {};
    const rendered = await renderPrompt({
      phase,
      template: await readFile(phase.promptPath, "utf8"),
      cwd: ctx.cwd,
      flumeDir: ctx.flumeDir,
      args,
      ...(ctx.assignedEntry ? { assignedEntry: ctx.assignedEntry } : {}),
    });

    expect({
      name: phase.name,
      unresolved: [...rendered.matchAll(PLACEHOLDER)].map((match) => match[0]),
      empty: rendered.trim().length === 0,
    }).toEqual({ name: phase.name, unresolved: [], empty: false });
  }
}, SPAWN_BUDGET_MS);

it("every prompt-arg key the package's producers return is declared in its phase's promptDataKeys", () => {
  const chain = chainFor();
  expect(chain.phases.length).toBeGreaterThan(0);

  for (const phase of chain.phases) {
    // The real writer again: the keys are read off what `promptArgs`
    // returned for a real tick, never off a list the test spells. A producer
    // that grows a key without its declaration loses neutralization
    // silently, which is exactly what this reads back.
    const keys = Object.keys(phase.promptArgs?.(tickContext(phase)) ?? {});
    const declared = new Set(phase.promptDataKeys ?? []);
    // The package's own span carriers are declared as such rather than as
    // data, because the queue listing inside one of them has to run
    // (`harness/prompts.ts`, `PLAN_SLICE_PROMPT_SPAN_KEYS`). They are a
    // roster, not an exemption: a key off both lists still reds below.
    const spans = new Set<string>(PLAN_SLICE_PROMPT_SPAN_KEYS);

    expect({ name: phase.name, produced: keys.length > 0 }).toEqual({
      name: phase.name,
      produced: true,
    });
    expect({
      name: phase.name,
      undeclared: keys.filter((key) => !declared.has(key) && !spans.has(key)),
    }).toEqual({ name: phase.name, undeclared: [] });
    // And a span carrier declared data would go inert without a placeholder
    // left unresolved to show it — the one failure this split can hide.
    expect({
      name: phase.name,
      neutralized: [...declared].filter((key) => spans.has(key)),
    }).toEqual({ name: phase.name, neutralized: [] });
  }
});

it("a substituted value carrying an inline-exec span reaches the agent inert", async () => {
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const buildTemplate = await readFile(build.promptPath, "utf8");
  const spanned: PendingEntry = {
    ...entry("SPANNED-ENTRY"),
    summary: `one line ${SPAN}`,
  };
  const raw = JSON.stringify(spanned, null, 2);
  // Vacuity: the entry really carries the grammar the engine scans for, so
  // the render below is proving something about a live span.
  expect(raw).toMatch(INLINE_EXEC);

  const ctx: TickContext = {
    ...tickContext(build),
    pending: [spanned],
    assignedEntry: spanned,
  };
  const args = build.promptArgs?.(ctx) ?? {};
  const render = (phase: Phase, overrides: Record<string, string> = {}) =>
    renderPrompt({
      phase,
      template: buildTemplate,
      cwd: repo,
      flumeDir,
      args: { ...args, ...overrides },
      assignedEntry: spanned,
    });

  // The control, hand-authored because no real writer produces an
  // undeclared span (`.claude/rules/engineering.md`, *A seam gate reads what
  // the real writer wrote*): the same bytes through a phase that declares
  // nothing refuse the tick, so the scan this phase escapes is live.
  const { promptDataKeys: _undeclared, ...passThrough } = build;
  await expect(render(passThrough, { ENTRY_JSON: raw })).rejects.toThrow(
    /inline-exec/,
  );

  // And through the phase the factory returned, the same value renders: the
  // span reaches the agent byte for byte — opener included, since nothing is
  // inserted into a declared value — and the render that resolved over a
  // command this tree has no binary for is what proves it never ran.
  const rendered = await render(build);
  expect(rendered).toContain(SPAN);
}, SPAWN_BUDGET_MS);

it("each returned phase runs the handoff the declaration names for it, else the package's default", () => {
  const declared: Handoff = () => ["a-phase-the-package-never-names"];
  const chain = chainFor({ ...DECLARATION, handoff: { build: declared } });
  const result = tickResult({ phaseName: BUILD_PHASE });

  // The declared one replaces outright for the phase it names.
  expect(phaseNamed(chain, BUILD_PHASE).handoff(result)).toEqual([
    "a-phase-the-package-never-names",
  ]);

  // Control: without the declaration, the same result takes the package's
  // own wake set — so the line above is the declaration's doing, not the
  // package's answer for this fixture.
  const fallback = defaultHandoff(
    planSliceWindows({
      // Through the package's own parse, so the control set and the
      // factory's read one schema rather than two.
      declaration: parseDeclaration(DECLARATION),
      repoRoot: repo,
      stateRootRel: STATE_ROOT,
    }),
    // The same tip read the factory composes (`harness/chain.ts`), so the
    // control is the package's answer for this fixture and not one built
    // beside it.
    () => inboxPending(tipRecords(repo, STATE_ROOT)),
  );
  expect(phaseNamed(chainFor(), BUILD_PHASE).handoff(result)).toEqual(
    fallback(result),
  );

  // And overriding one phase leaves every other on the package's default —
  // which is the whole point of declaring per phase rather than wholesale.
  const slices: HarnessPhase[] = [...PLAN_SLICES];
  expect(slices.length).toBeGreaterThan(0);
  for (const name of slices) {
    const sliceResult = tickResult({ phaseName: name, committed: true });
    expect({ name, woke: phaseNamed(chain, name).handoff(sliceResult) }).toEqual({
      name,
      woke: fallback(sliceResult),
    });
  }
});

it("the chain's default handoff wakes every live slice and build together", () => {
  // The wired default over the fixture's real tree: the derive window is
  // open on a spec commit past its cursor, the sweep's rotation is closed
  // over a domain that commit never touched, and the queue reports pickable
  // work — three separate facts, and the answer carries each one that says
  // yes rather than the first of them.
  const build = phaseNamed(chainFor(), BUILD_PHASE);
  const windows = planSliceWindows({
    declaration: parseDeclaration(DECLARATION),
    repoRoot: repo,
    stateRootRel: STATE_ROOT,
  });
  const window = { flumeDir, pickable: true };

  // Vacuity, read off the same windows the chain wired: this tree really
  // does open one of them and shut another, so the answer below is those
  // verdicts and not a set the handoff returns over any tree.
  expect(
    windows.map((w) => [w.name, w.live(window)] as const),
  ).toEqual([
    [INBOX_PHASE, false],
    ["plan-derive", true],
    ["plan-sweep", false],
  ]);

  const result = tickResult({ pickableAfter: [entry("READY")] });
  expect(result.pickableAfter.length).toBeGreaterThan(0);
  expect(build.handoff(result)).toEqual(["plan-derive", BUILD_PHASE]);

  // The control: with nothing pickable the same open window answers alone,
  // so build's name above is the queue's doing.
  expect(build.handoff(tickResult())).toEqual(["plan-derive"]);
});

/** Every record-tip repository a case minted, removed with the suite. */
const recordTips: string[] = [];

afterAll(() => {
  while (recordTips.length > 0)
    rmSync(recordTips.pop()!, { recursive: true, force: true });
});

/**
 * A consumer's repository whose tip holds one operator's record, and the
 * chain the real factory builds over it for a declaration enabling `enabled`.
 *
 * A repository of its own rather than the shared fixture: the hold-back and
 * the inbox window both read the tip, so a record committed there would open
 * a window every case above reads as shut. The tip read handed back is the
 * package's own (`inboxPending`, `tipRecords`), which is the only way a case
 * can first say the record is standing.
 */
async function tipHoldingARecord(
  enabled: readonly PlanSlice[],
): Promise<{ readonly chain: Chain; readonly standing: () => boolean }> {
  const root = await mkTempDir("flume-harness-chain-tip-");
  recordTips.push(root);
  const run = (args: string[]): string => gitOutSync(root, args);
  run(["init", "-q", "-b", "main"]);
  run(["config", "user.email", "fixture@example.invalid"]);
  run(["config", "user.name", "Fixture"]);
  run(["config", "commit.gpgsign", "false"]);

  const record = join(
    root,
    STATE_ROOT,
    ...INBOX_DIR_REL.split("/"),
    `2026-12-10-a-finding${RECORD_EXT}`,
  );
  await mkdir(dirname(record), { recursive: true });
  await writeFile(record, "# a finding\n\nContext.\n");
  // The lockfile the engine's installer reads: this declaration names no
  // `setup`, so a tree carrying none refuses the load
  // (`harness/provisioning.ts`).
  await writeFile(join(root, LOCKFILE), "lockfileVersion: '9.0'\n");
  run(["add", "-A"]);
  run(["commit", "-qm", "inbox: an operator's finding"]);

  const stateRoot = join(root, STATE_ROOT);
  return {
    chain: harnessChain({
      api: buildFlumeApi({
        repoRoot: root,
        configDir: stateRoot,
        flumeDir: stateRoot,
      }),
      // The sweep's inputs are declared exactly while that slice is enabled,
      // and no case here enables it, so the slices block is this list alone.
      declaration: { ...DECLARATION, slices: { enabled } },
    }),
    standing: () => inboxPending(tipRecords(root, STATE_ROOT)),
  };
}

it("a chain whose declaration enables no inbox slice wakes build though an inbox record stands on the tip", async () => {
  const { chain, standing } = await tipHoldingARecord([]);
  const result = tickResult({
    phaseName: BUILD_PHASE,
    pickableAfter: [entry("READY")],
  });

  // Vacuity: the record really is on this tip and the queue really is
  // pickable, so build's name below is the enabled set's doing rather than a
  // tree with nothing in it.
  expect(standing()).toBe(true);
  expect(result.pickableAfter.length).toBeGreaterThan(0);
  // And no phase of this chain's can route that record: a hold-back here
  // would stand every tick, and the run would hibernate with the record
  // standing.
  expect(chain.phases.map((phase) => phase.name)).toEqual([BUILD_PHASE]);

  expect(phaseNamed(chain, BUILD_PHASE).handoff(result)).toEqual([BUILD_PHASE]);
});

it("a chain enabling the inbox slice withholds build while an inbox record stands on the tip", async () => {
  const { chain, standing } = await tipHoldingARecord([INBOX_PHASE]);
  const result = tickResult({
    phaseName: BUILD_PHASE,
    pickableAfter: [entry("READY")],
  });

  // Vacuity, as above: the same tip and the same pickable queue, so the one
  // thing that changed between this case and the one before it is the slice
  // the declaration enables.
  expect(standing()).toBe(true);
  expect(result.pickableAfter.length).toBeGreaterThan(0);

  // The drain is woken and the wave is not, so the next wave is cut from the
  // queue the drain leaves rather than from the one it was overtaking.
  expect(phaseNamed(chain, BUILD_PHASE).handoff(result)).toEqual([INBOX_PHASE]);

  // And the same answer comes back off the drain's own tick: whichever phase
  // reported the result, the record is what the hold-back reads. This drain
  // committed and left a record standing, so its window is open again and
  // the wave is still held — a set keyed on the phase would have opened one
  // over exactly the record no tick had routed.
  const drained = tickResult({
    phaseName: INBOX_PHASE,
    committed: true,
    pickableAfter: [entry("READY")],
  });
  expect(phaseNamed(chain, INBOX_PHASE).handoff(drained)).toEqual([
    INBOX_PHASE,
  ]);
});

it("the chain the factory builds declines a clean exit against the entry as declared", () => {
  // Driven through the chain the factory returns, over the context the
  // engine composes at selection (`bindEntryRefusal`, `src/selection.ts`) —
  // so this is the predicate a real wave consults, not the module-level one
  // asserted against itself.
  const refusesEntry = refusalOf(chainFor());
  const declared = entryDeclaredKey(REFUSAL_ENTRY);

  expect(refusesEntry(refusalContext(cleanExit(declared)))).toBe(true);

  // Control: a record standing against a declaration this entry no longer
  // carries leaves it the wave's, so the refusal above is the declaration
  // key's doing rather than a factory that declines every walled entry
  // forever.
  const rewritten = entryDeclaredKey({
    ...REFUSAL_ENTRY,
    summary: "re-scoped by a later plan tick",
  });
  expect(rewritten).not.toBe(declared);
  expect(refusesEntry(refusalContext(cleanExit(rewritten)))).toBe(false);

  // And a first attempt — no record at all — is never held back.
  expect(refusesEntry(refusalContext())).toBe(false);
});

it("a chain declaring its own build handoff still carries the package's per-entry refusal", () => {
  // The case above drives the default declaration, where the ladder and the
  // refusal come from the same place and neither can be seen apart from the
  // other. Here a consumer has replaced build's routing outright — the one
  // value a declaration states about which phase runs next — and the floor
  // beneath it is what this reads.
  const declared: Handoff = () => ["a-phase-the-package-never-names"];
  const chain = chainFor({ ...DECLARATION, handoff: { build: declared } });

  // The ladder really is displaced for that phase, so the refusal below is
  // the floor's doing rather than the package's default still standing.
  expect(
    phaseNamed(chain, BUILD_PHASE).handoff(tickResult({ phaseName: BUILD_PHASE })),
  ).toEqual(["a-phase-the-package-never-names"]);

  const refusesEntry = refusalOf(chain);

  expect(
    refusesEntry(refusalContext(cleanExit(entryDeclaredKey(REFUSAL_ENTRY)))),
  ).toBe(true);

  // And the declaration did not turn the floor into a wall either: the same
  // entry with nothing walled on it is still the wave's.
  expect(refusesEntry(refusalContext())).toBe(false);
});

/**
 * One refill consult's facts, as the engine resolves them before the call
 * (`RefillContext`, `src/Phase.ts`): the span trunk gained while the wave
 * ran, and the state root's offset the engine reports — this fixture's own
 * unless a case hands another.
 */
const refillContext = (
  gainedPaths: readonly string[],
  stateRootRel: string = STATE_ROOT,
): RefillContext => ({
  baseSha: cursor,
  tipSha: git(["rev-parse", "HEAD"]),
  gainedPaths,
  stateRootRel,
});

/** An operator's record under a state root, spelled as the drain lists one. */
const inboxRecord = (root: string): string =>
  `${root}/${INBOX_DIR_REL}/2026-12-10-a-finding${RECORD_EXT}`;

/**
 * Build's refill predicate as the factory declared it, with the absence
 * thrown rather than skipped: a phase declaring none pulls over every span,
 * which would leave each case below green over nothing
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */
function refillOf(chain: Chain): NonNullable<Phase["shouldRefill"]> {
  const shouldRefill = phaseNamed(chain, BUILD_PHASE).shouldRefill;
  if (shouldRefill === undefined) {
    throw new Error("the factory declared no refill predicate on build");
  }
  return shouldRefill;
}

it("the package's build phase closes a wave's refills once trunk has gained a record under the inbox directory", () => {
  const refill = refillOf(chainFor());
  const shipped = ["src/index.ts", notePath(STATE_ROOT, "SOME-ENTRY")];

  // Vacuity: the span a wave gains from its own ships leaves it pulling, so
  // the decline below is the record's doing rather than an answer this
  // predicate gives over any span at all.
  expect(refill(refillContext(shipped))).toBe(true);

  expect(refill(refillContext([...shipped, inboxRecord(STATE_ROOT)]))).toBe(
    false,
  );
});

it("the package's build phase goes on pulling where trunk gained build notes and no inbox record", () => {
  const refill = refillOf(chainFor());
  const notes = [
    notePath(STATE_ROOT, "SOME-ENTRY"),
    parkedNotePath(STATE_ROOT, "ANOTHER-ENTRY"),
    continuingNotePath(STATE_ROOT, "A-THIRD-ENTRY"),
  ];

  // Every note home, because each is written by the very ticks a running
  // wave is waiting on: a predicate reading one would close every wave at
  // its first ship. Vacuity: each really is a path under this fixture's
  // state root, and the set is not empty.
  expect(notes.length).toBeGreaterThan(0);
  expect(notes.filter((path) => path.startsWith(`${STATE_ROOT}/`))).toEqual(
    notes,
  );

  expect(refill(refillContext(notes))).toBe(true);

  // Control: the same span with one operator's record in it closes the
  // refills, so the answer above is the inbox key rather than a predicate
  // that pulls over everything.
  expect(refill(refillContext([...notes, inboxRecord(STATE_ROOT)]))).toBe(
    false,
  );
});

it("the package's build phase reads the inbox directory under the state root offset it is handed", () => {
  const refill = refillOf(chainFor());
  const relocated = "nested/.flume";
  const record = inboxRecord(relocated);

  // The offset arrives on the consult, so one span closes the refills under
  // the root the engine reported it at...
  expect(refill(refillContext([record], relocated))).toBe(false);

  // ...and leaves the wave pulling under another, where that same path names
  // nothing under the inbox: the directory is composed from the offset
  // handed in, never from a root the predicate keeps of its own.
  expect(refill(refillContext([record], STATE_ROOT))).toBe(true);

  // And this fixture's own offset is live at both ends, so the line above is
  // the offset's doing and not a span the predicate ignores.
  expect(refill(refillContext([inboxRecord(STATE_ROOT)], STATE_ROOT))).toBe(
    false,
  );
});

it("the package's build phase goes on pulling over an inbox path that is no record", () => {
  const refill = refillOf(chainFor());
  const paths = [
    `${STATE_ROOT}/${INBOX_DIR_REL}/.gitkeep`,
    `${STATE_ROOT}/${INBOX_DIR_REL}/nested/a-finding${RECORD_EXT}`,
    `${STATE_ROOT}/${INBOX_DIR_REL}-archive/a-finding${RECORD_EXT}`,
  ];

  // The extension, the depth and the directory's own name are what the drain
  // keys on, so a wave closed over one of these would be waiting for a drain
  // with nothing to route.
  for (const path of paths) {
    expect({ path, pulls: refill(refillContext([path])) }).toEqual({
      path,
      pulls: true,
    });
  }

  // Control: a record under that same directory closes the refills.
  expect(refill(refillContext([inboxRecord(STATE_ROOT)]))).toBe(false);
});

it("the package declares no refill predicate on build where the inbox slice is disabled", () => {
  const enabled = PLAN_SLICES.filter((name) => name !== INBOX_PHASE);
  expect(enabled.length).toBeGreaterThan(0);

  // The policy stands or falls with the slice that routes a record: nothing
  // else switches it, and a chain enabling no drain pulls until one of the
  // engine's own closures fires.
  const withoutInbox = chainFor({
    ...DECLARATION,
    slices: { ...DECLARATION.slices, enabled },
  });
  expect(phaseNamed(withoutInbox, BUILD_PHASE).shouldRefill).toBeUndefined();

  // Control: the same factory over a declaration that enables the slice
  // declares one.
  expect(phaseNamed(chainFor(), BUILD_PHASE).shouldRefill).toBeTypeOf(
    "function",
  );
});

it("the package's build phase refuses a refill consult reporting no state root offset", () => {
  const refill = refillOf(chainFor());

  // Absent only for a state root outside the repository, where the inbox is
  // a path no commit holds. Refused rather than read as an empty queue — the
  // engine closes the wave's refills on the throw and logs it.
  expect(() =>
    refill({
      ...refillContext([inboxRecord(STATE_ROOT)]),
      stateRootRel: undefined,
    }),
  ).toThrow(/outside the repository/);
});

it("the package's judge runs after a consumer's declared gates at the same when", () => {
  // Both points, so the claim is about ordering within a `when` rather than
  // about which point a gate hangs on.
  const declared = {
    afterCommit: "pnpm tsc --noEmit",
    afterMerge: "pnpm tsc --noEmit --project tsconfig.build.json",
  } as const;
  const chain = chainFor({
    ...DECLARATION,
    runner: recordingRunner([]),
    gates: {
      build: [
        { kind: "shell", command: declared.afterCommit, when: "afterCommit" },
        { kind: "shell", command: declared.afterMerge, when: "afterMerge" },
      ],
    },
  });

  const build = phaseNamed(chain, BUILD_PHASE);
  const at = (when: string): string[] =>
    build.gates.filter((gate) => gate.when === when).map((gate) => gate.name);

  // Vacuity pin: an ordering claim over a set holding neither side is green
  // over nothing.
  expect({
    judge: build.gates.some((gate) => gate.name === "named lines"),
    declaredCommit: at("afterCommit").includes(declared.afterCommit),
    declaredMerge: at("afterMerge").includes(declared.afterMerge),
  }).toEqual({ judge: true, declaredCommit: true, declaredMerge: true });

  // The judge runs the consumer's suite — twice for a red line — so a
  // seconds-long typecheck declared at the same point reports its refusal
  // ahead of it, not behind it.
  const afterMerge = at("afterMerge");
  expect(afterMerge.indexOf(declared.afterMerge)).toBeLessThan(
    afterMerge.indexOf("named lines"),
  );

  // And the discipline gates still lead every phase's set, the consumer's
  // declaration notwithstanding: the three claims about any commit the chain
  // produces, then the members built from the phase's own identity — a cite is
  // placed, a rank moves and a `blockedBy` edge is written only where an entry
  // file can be written, so the `per`, goal-rank and new-blocker gates are the
  // producers' and build's lead carries no row for any of them — then the
  // `one deriver` gate narrower still, the drain's alone, over the spec
  // sections the entries that commit added derive — then the
  // `slice-state` gate that trails on its spawn, which reads a touched slice's
  // whole state file at two refs against that slice's own rules rather than
  // every cursor the queue holds, and the `rails` gate behind it, which
  // evaluates the declaration a commit that rewrote it left behind
  // (`harness/gates.ts`).
  const SHARED = ["records", "clean-tree", "pending-gate"];
  const PRODUCER_ONLY = ["per cites resolve", "goal rank", "new blocker resolves"];
  const DRAIN_ONLY = ["one deriver"];
  const disciplineOf = (name: string): string[] => [
    ...SHARED,
    ...(PLAN_SLICES.some((slice) => slice === name) ? PRODUCER_ONLY : []),
    ...(name === INBOX_PHASE ? DRAIN_ONLY : []),
    "slice-state",
    "rails",
  ];
  expect(chain.phases.length).toBeGreaterThan(0);
  // Vacuity pin on the split: both arms of those members are reached, so
  // neither the producer's roster nor build's is claimed over no phase.
  expect(PRODUCER_ONLY.length).toBeGreaterThan(0);
  expect(
    new Set(
      chain.phases.map((phase) =>
        PRODUCER_ONLY.every((gate) => disciplineOf(phase.name).includes(gate)),
      ),
    ),
  ).toEqual(new Set([true, false]));
  // And the drain's own member is claimed over exactly one phase, which is
  // what makes the rows below a reading of the wiring rather than of a roster
  // every phase shares.
  expect(DRAIN_ONLY.length).toBeGreaterThan(0);
  expect(
    chain.phases.filter((phase) =>
      disciplineOf(phase.name).includes(DRAIN_ONLY[0]!),
    ).length,
  ).toBe(1);
  for (const phase of chain.phases) {
    const discipline = disciplineOf(phase.name);
    expect([
      phase.name,
      phase.gates.slice(0, discipline.length).map((gate) => gate.name),
    ]).toEqual([phase.name, discipline]);
  }
  // Nothing of the package's trails into the consumer's own point either:
  // build's afterCommit set is its discipline set, then the declared
  // typecheck, and the judge hangs on afterMerge alone.
  expect(at("afterCommit")).toEqual([
    ...disciplineOf(BUILD_PHASE),
    declared.afterCommit,
  ]);
});

/**
 * One `claudeCode` call per phase, keyed back to its phase by the model that
 * phase declared — the link every agent case below reads, so none of them
 * leans on the order the factory happens to build phases in.
 */
const MODELS: Record<HarnessPhase, string> = {
  build: "claude-opus-5",
  "plan-inbox": "claude-sonnet-5",
  "plan-derive": "claude-haiku-4-5-20251001",
  "plan-sweep": "claude-fable-5-1",
};

/**
 * The real factory over a real declaration, with every `claudeCode` call it
 * makes captured — and a reader from a phase to the options that phase's
 * agent was built with.
 */
function capturedAgentOptions(agents: Record<string, unknown>): {
  chain: Chain;
  captured: ClaudeCodeOptions[];
  optionsFor: (phase: HarnessPhase) => ClaudeCodeOptions;
} {
  const captured: ClaudeCodeOptions[] = [];
  const chain = harnessChain({
    api: {
      ...api,
      claudeCode: (opts) => {
        captured.push(opts ?? {});
        return api.claudeCode(opts);
      },
    },
    declaration: { ...DECLARATION, runner: recordingRunner([]), agents },
  });
  const optionsFor = (phase: HarnessPhase): ClaudeCodeOptions => {
    const found = captured.find((opts) => opts.model === MODELS[phase]);
    if (found === undefined) {
      throw new Error(
        `no claudeCode call carried ${phase}'s model; captured ${captured
          .map((opts) => String(opts.model))
          .join(", ")}`,
      );
    }
    return found;
  };
  return { chain, captured, optionsFor };
}

it("a declared agents inheritUserMcp reaches the phase's claudeCode options", () => {
  // The engine owns the knob and its default; the declaration is the only
  // spelling a consumer has for it, because the `agents` schema is strict —
  // an undeclared field is refused at load rather than carried through. So
  // the claim is a pass-through one, read off the real factory's calls into
  // the real engine surface.
  const { chain, captured, optionsFor } = capturedAgentOptions(
    Object.fromEntries(
      PHASES.map((phase) => [
        phase,
        {
          model: MODELS[phase],
          ...(phase === BUILD_PHASE ? { inheritUserMcp: true } : {}),
        },
      ]),
    ),
  );

  // Vacuity pin: one call per phase the factory wired, so a chain that built
  // no agent at all cannot satisfy the assertions below.
  expect(captured).toHaveLength(chain.phases.length);
  expect(chain.phases.length).toBeGreaterThan(0);

  // The phase that declared it gets it; every other phase is left on the
  // engine's own default rather than handed a `false` the package invented.
  expect(optionsFor(BUILD_PHASE).inheritUserMcp).toBe(true);
  for (const phase of PLAN_SLICES) {
    expect([phase, "inheritUserMcp" in optionsFor(phase)]).toEqual([phase, false]);
  }
});

it("a declared agents inheritUserSettings reaches the phase's claudeCode options", () => {
  // The settings knob is the MCP one's sibling on both sides — the engine owns
  // it and its default, and the strict `agents` row is the only spelling a
  // consumer has — so the claim and its reading are the same pass-through,
  // read off the real factory's calls into the real engine surface.
  const { chain, captured, optionsFor } = capturedAgentOptions(
    Object.fromEntries(
      PHASES.map((phase) => [
        phase,
        {
          model: MODELS[phase],
          ...(phase === BUILD_PHASE ? { inheritUserSettings: true } : {}),
        },
      ]),
    ),
  );

  // Vacuity pin: one call per phase the factory wired, so a chain that built
  // no agent at all cannot satisfy the assertions below.
  expect(captured).toHaveLength(chain.phases.length);
  expect(chain.phases.length).toBeGreaterThan(0);

  // The phase that declared it gets it; every other phase is left on the
  // engine's own default rather than handed a `false` the package invented.
  expect(optionsFor(BUILD_PHASE).inheritUserSettings).toBe(true);
  for (const phase of PLAN_SLICES) {
    expect([phase, "inheritUserSettings" in optionsFor(phase)]).toEqual([phase, false]);
  }
});

it("a declared agents plugins reaches the phase's claudeCode options", () => {
  // The allowlist is the engine's knob and the strict `agents` row is the
  // only spelling a consumer has for it, so the claim is the same
  // pass-through the two inheritance cases above make — read off the real
  // factory's calls into the real engine surface.
  const { chain, captured, optionsFor } = capturedAgentOptions(
    Object.fromEntries(
      PHASES.map((phase) => [
        phase,
        {
          model: MODELS[phase],
          ...(phase === BUILD_PHASE
            ? { plugins: ["lsp@official", "reviewer@official"] }
            : {}),
        },
      ]),
    ),
  );

  // Vacuity pin: one call per phase the factory wired, so a chain that built
  // no agent at all cannot satisfy the assertions below.
  expect(captured).toHaveLength(chain.phases.length);
  expect(chain.phases.length).toBeGreaterThan(0);

  // The whole list, in the order declared — a set the adapter narrows by, so
  // a dropped member is a plugin that stops loading.
  expect(optionsFor(BUILD_PHASE).plugins).toEqual([
    "lsp@official",
    "reviewer@official",
  ]);
  // Every other phase is left on the engine's own default — empty — rather
  // than handed a list the package invented.
  for (const phase of PLAN_SLICES) {
    expect([phase, "plugins" in optionsFor(phase)]).toEqual([phase, false]);
  }
});

it("a declared agents.contextWindow reaches the adapter as its budget window", () => {
  // How many tokens a model holds is a provider fact nothing in the tree can
  // look up, so the declaration is where it lives — and the engine takes it
  // inside a budget declaration rather than as a flag of its own. The claim
  // is the whole forward: the number a consumer wrote arrives as the
  // adapter's window, and the package adds nothing beside it.
  const windows: Record<HarnessPhase, number> = {
    build: 200_000,
    "plan-inbox": 400_000,
    "plan-derive": 1_000_000,
    "plan-sweep": 120_000,
  };
  const { chain, captured, optionsFor } = capturedAgentOptions(
    Object.fromEntries(
      PHASES.map((phase) => [
        phase,
        { model: MODELS[phase], contextWindow: windows[phase] },
      ]),
    ),
  );

  // Vacuity pin: one call per phase the factory wired, so a chain that built
  // no agent at all cannot satisfy the assertions below.
  expect(captured).toHaveLength(chain.phases.length);
  expect(chain.phases.length).toBeGreaterThan(0);

  for (const phase of PHASES) {
    // The window each phase declared, on the phase that declared it — and
    // nothing else in the budget: the package recommends no cadence and no
    // thresholds, so the engine's line reports on every tool call, which is
    // what a prompt naming its own percentages reads.
    expect([phase, optionsFor(phase).budget]).toEqual([
      phase,
      { contextWindow: windows[phase] },
    ]);
  }
});

it("a declaration naming no contextWindow builds its phase agent with no budget", () => {
  // The absent case is the one a consumer who never heard of the field gets:
  // no budget passed at all, so the adapter registers no hook and the argv is
  // unchanged. A window the package picked would be a provider fact invented
  // on the consumer's behalf.
  const { chain, captured, optionsFor } = capturedAgentOptions(
    Object.fromEntries(PHASES.map((phase) => [phase, { model: MODELS[phase] }])),
  );

  expect(captured).toHaveLength(chain.phases.length);
  expect(chain.phases.length).toBeGreaterThan(0);

  for (const phase of PHASES) {
    expect([phase, "budget" in optionsFor(phase)]).toEqual([phase, false]);
  }
});

it("a plan slice's agent arms the queue check on its own invocation settings", () => {
  // What the package arms unasked, and the only hook it does: a cap overrun
  // read at the commit's gate costs a tick that had finished its work, so
  // the decode runs at the write. The claim is the wiring — which phases get
  // it, the event it rides, and the roots the command carries — read off the
  // real factory's calls into the engine's own hook surface, which composes
  // it onto that invocation's settings beside a declared budget's
  // (`ClaudeCodeOptions.hooks`, `src/claudeCode.ts`). What the armed command
  // then answers is `tests/harnessQueueWriteHook.test.ts`'s subject.
  const { chain, captured, optionsFor } = capturedAgentOptions(
    Object.fromEntries(PHASES.map((phase) => [phase, { model: MODELS[phase] }])),
  );

  // Vacuity pin: one call per phase the factory wired, so a chain that built
  // no agent at all cannot satisfy the assertions below.
  expect(captured).toHaveLength(chain.phases.length);
  expect(chain.phases.length).toBeGreaterThan(0);

  for (const phase of PLAN_SLICES) {
    const armed = optionsFor(phase).hooks ?? [];
    expect([phase, armed.length]).toEqual([phase, 1]);
    const hook = armed[0];
    if (hook === undefined) throw new Error(`${phase} armed no hook`);
    // The provider's post-write event — the only moment a written file can
    // be decoded — narrowed to the tools whose payload names what they
    // wrote, so a tool call that writes nothing costs no process.
    expect([phase, hook.event]).toEqual([phase, "PostToolUse"]);
    expect(hook.matcher).toMatch(/Write/);
    // The package's own script, carrying the roots this agent was built
    // over: a hook left to read them from the environment would decode
    // whichever repository's run last exported them.
    expect(
      hook.command.filter((word) => /queueWriteCheck\.(ts|js)$/.test(word)),
    ).toHaveLength(1);
    expect(hook.command).toContain(repo);
    expect(hook.command).toContain(flumeDir);
  }
});

it("build's agent arms no queue check", () => {
  // The fanout phase's fence admits no path under the queue, so there is no
  // write for the check to read — and arming it there would spawn a process
  // per edit to decode a directory the phase cannot touch. Absence, not a
  // hook list the package empties: the engine's own default is what a phase
  // the package arms nothing for gets.
  const { chain, captured, optionsFor } = capturedAgentOptions(
    Object.fromEntries(PHASES.map((phase) => [phase, { model: MODELS[phase] }])),
  );

  expect(captured).toHaveLength(chain.phases.length);
  expect(chain.phases.length).toBeGreaterThan(0);

  expect("hooks" in optionsFor(BUILD_PHASE)).toBe(false);
});

/** The context a gate is handed, as the dispatcher builds one, over `cwd`. */
function gateContext(cwd: string): GateContext {
  return {
    cwd,
    repoRoot: repo,
    checkoutRoot: repo,
    flumeDir,
    stateRootRel: computeStateRootRel(repo, flumeDir),
    pendingDir: join(flumeDir, "plan", "pending"),
    configDir: flumeDir,
    phaseName: BUILD_PHASE,
    commitSha: "0".repeat(40),
    baseSha: "1".repeat(40),
    touchedPaths: [],
    log: () => {},
  };
}

it("a consumer declaring no setup gets the engine's installer at the root of a build worktree", async () => {
  // Non-vacuity: the base declaration genuinely says nothing about setup, so
  // what provisions below is the factory's answer to silence rather than to
  // a fixture that declared something.
  expect("setup" in DECLARATION).toBe(false);

  const installed: string[] = [];
  const chain = harnessChain({
    // The engine's installer as a recorder: what it spawns is
    // `src/setupWorktree.ts`'s subject, and this case is about which tree the
    // package hands it.
    api: {
      ...api,
      setupWorktree: async (root: string) => {
        installed.push(root);
      },
    },
    declaration: DECLARATION,
  });

  // Every phase, as a declared setup already gets: a plan slice runs in a
  // worktree too, so silence cannot leave one of them judging an
  // uninstalled tree.
  expect(chain.phases.length).toBeGreaterThan(0);
  expect(
    chain.phases.filter((phase) => phase.setupWorktree === undefined).map((p) => p.name),
  ).toEqual([]);

  const worktreePath = join(repo, "undeclared-setup", BUILD_PHASE);
  await mkdir(worktreePath, { recursive: true });
  const hook = phaseNamed(chain, BUILD_PHASE).setupWorktree;
  await hook!({ worktreePath, repoRoot: repo, worktreeKey: "SOME-ENTRY" });

  // One install, at the build worktree's own root — the same installer the
  // runner's base checkout takes, over the tree this tick was handed rather
  // than the checkout the chain was loaded from, whose `node_modules` a
  // gate in here would resolve only by walking out of its own worktree.
  expect(installed).toEqual([worktreePath]);
});

it("a consumer with no lockfile and no declared setup is refused at chain load", async () => {
  // Non-vacuity on the declaration: it names no setup, and it loads — over
  // the fixture repo, which commits a lockfile the engine's installer reads.
  // So the refusal below is attributable to the tree.
  expect("setup" in DECLARATION).toBe(false);
  expect(existsSync(join(repo, LOCKFILE))).toBe(true);
  expect(() => chainFor()).not.toThrow();

  const tree = await mkTempDir("flume-harness-chain-no-lockfile-");
  try {
    const stateRoot = join(tree, STATE_ROOT);
    await mkdir(stateRoot, { recursive: true });
    const load = (): Chain =>
      harnessChain({
        api: buildFlumeApi({
          repoRoot: tree,
          configDir: stateRoot,
          flumeDir: stateRoot,
        }),
        declaration: DECLARATION,
      });

    // Which lockfiles this consumer was owed, read off the engine's own
    // installer over this same tree — it refuses before it spawns anything,
    // so the set the refusal below has to name is asked rather than spelled
    // a second time here.
    const owed = await api.setupWorktree(tree).then(
      () => {
        throw new Error(`the engine's installer provisioned ${tree}`);
      },
      (error: unknown) => (error as Error).message.match(/[\w-]+\.(?:yaml|json)/g) ?? [],
    );
    expect(owed.length).toBeGreaterThan(1);

    // Refused at load, rather than every worktree in every wave failing to
    // provision hours in — or, worse, provisioning nothing and leaving each
    // tick's tools to resolve out of the checkout above it.
    expect(load).toThrow();

    let message = "";
    try {
      load();
    } catch (error) {
      message = (error as Error).message;
    }
    // Naming the tree it read, every lockfile that would have answered, and
    // both declarations that fix it.
    expect({
      root: message.includes(tree),
      lockfiles: owed.filter((lockfile) => message.includes(lockfile)),
      setup: message.includes("`setup`"),
      restore: message.includes("`restore`"),
    }).toEqual({ root: true, lockfiles: owed, setup: true, restore: true });

    // And the probe is the lockfile rather than this tree: one in place, the
    // same load answers.
    await writeFile(join(tree, LOCKFILE), "lockfileVersion: '9.0'\n");
    expect(load).not.toThrow();
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

it("a declared setup with no restore is refused at chain load where no declared directory carries a lockfile the installer reads", async () => {
  const tree = await mkTempDir("flume-harness-chain-setup-no-lockfile-");
  try {
    const stateRoot = join(tree, STATE_ROOT);
    await mkdir(stateRoot, { recursive: true });
    await mkdir(join(tree, "app"), { recursive: true });
    // The checkout's own root is installable, so what the refusals below
    // read is the directory the declaration named rather than the tree each
    // one is resolved against.
    await writeFile(join(tree, LOCKFILE), "lockfileVersion: '9.0'\n");

    const load =
      (directories: string[]): (() => Chain) =>
      () =>
        harnessChain({
          api: buildFlumeApi({
            repoRoot: tree,
            configDir: stateRoot,
            flumeDir: stateRoot,
          }),
          declaration: { ...DECLARATION, setup: { directories } },
        });

    // Non-vacuity on the declaration: a `setup` naming directories and no
    // `restore` is a shape this schema takes, and over a directory the
    // installer can read it loads — so every refusal below is attributable
    // to the directory it declares and not to the arm.
    expect(
      parseDeclaration({ ...DECLARATION, setup: { directories: ["."] } }).setup
        ?.restore,
    ).toBeUndefined();
    expect(load(["."])).not.toThrow();

    // Which lockfiles the declared directory was owed, read off the engine's
    // own installer over it — it refuses before it spawns anything, so the
    // set each refusal has to name is asked rather than spelled a second
    // time here.
    const owed = await api.setupWorktree(join(tree, "app")).then(
      () => {
        throw new Error(`the engine's installer provisioned ${join(tree, "app")}`);
      },
      (error: unknown) => (error as Error).message.match(/[\w-]+\.(?:yaml|json)/g) ?? [],
    );
    expect(owed.length).toBeGreaterThan(1);

    const messageOf = (directories: string[]): string => {
      try {
        load(directories)();
      } catch (error) {
        return (error as Error).message;
      }
      return "";
    };

    // A directory the checkout holds with no lockfile in it, and one the
    // checkout does not hold at all: the installer reads nothing in either,
    // so each is refused at load — naming the directory as the declaration
    // spelled it, the path it was resolved to, every lockfile that would
    // have answered, and the `restore` that replaces the installer — rather
    // than stranding every worktree in every wave hours in.
    for (const directory of ["app", "absent"]) {
      const message = messageOf([directory]);
      expect({
        directory,
        declared: message.includes(`\`${directory}\``),
        resolved: message.includes(join(tree, directory)),
        lockfiles: owed.filter((lockfile) => message.includes(lockfile)),
        setup: message.includes("`setup`"),
        restore: message.includes("`restore`"),
      }).toEqual({
        directory,
        declared: true,
        resolved: true,
        lockfiles: owed,
        setup: true,
        restore: true,
      });
    }

    // Every declared directory, not the first: one that answers does not
    // carry a sibling that does not.
    expect(load([".", "app"])).toThrow();

    // And the probe is the lockfile rather than the directory: one in place,
    // the same load answers.
    await writeFile(join(tree, "app", LOCKFILE), "lockfileVersion: '9.0'\n");
    expect(load([".", "app"])).not.toThrow();
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});


it("a declared setup gives every returned phase a setupWorktree hook that provisions its worktree", async () => {
  // A restore command rather than the engine's installer, so the case reads
  // provisioning off a marker the declaration itself named — a consumer
  // whose stack has no lockfile the engine reads declares exactly this.
  const marker = "provisioned-by-the-worktree-hook";
  const chain = chainFor({
    ...DECLARATION,
    runner: recordingRunner([]),
    setup: { directories: ["."], restore: `touch ${marker}` },
  });
  expect(chain.phases.length).toBeGreaterThan(0);

  // Singleton and fanout alike: a plan slice runs in a worktree too, so a
  // hook hung on build alone would leave three phases judging an uninstalled
  // tree.
  for (const phase of chain.phases) {
    const worktreePath = join(repo, "setup-hook", phase.name);
    await mkdir(worktreePath, { recursive: true });

    const hook = phase.setupWorktree;
    expect([phase.name, hook !== undefined]).toEqual([phase.name, true]);
    await hook!({ worktreePath, repoRoot: repo, worktreeKey: phase.name });

    expect([phase.name, existsSync(join(worktreePath, marker))]).toEqual([
      phase.name,
      true,
    ]);
  }

  // At the worktree's root, not the repo's: the hook provisions the tree the
  // tick was handed, and a reduction anchored to the checkout it was built
  // from would install where no gate runs.
  expect(existsSync(join(repo, marker))).toBe(false);
});

it("a consumer declaring a setup still provisions each directory it named", async () => {
  // The declared arm, which silence having gained an answer does not reach:
  // `directories` says where, and each name is where the restore runs —
  // never the checkout's root, which is what the undeclared case reduces to
  // and what a reduction reading that answer into every declaration would
  // have provisioned here too.
  const marker = "provisioned-by-the-declared-restore";
  const named = ["packages/api", "packages/web"];
  const hook = setupHook({
    ...DECLARATION,
    runner: recordingRunner([]),
    setup: { directories: named, restore: `touch ${marker}` },
  });

  const worktreePath = join(repo, "declared-directories");
  await Promise.all(
    named.map((dir) => mkdir(join(worktreePath, dir), { recursive: true })),
  );
  await hook({ worktreePath, repoRoot: repo, worktreeKey: "SOME-ENTRY" });

  // Every directory the declaration named, read as the set rather than one
  // of them: a walk that stopped at the first would pass on a single-name
  // claim (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  expect(named.filter((dir) => existsSync(join(worktreePath, dir, marker)))).toEqual(
    named,
  );
  // And nowhere else: the root was not one of them.
  expect(existsSync(join(worktreePath, marker))).toBe(false);
});

it("each registry gate name the package ships constructs that builtin at the declared when", () => {
  // The keys are spelled as a consumer spells them, and each is paired with
  // the builtin it has to construct. The registry in `src/builtinGates.ts`
  // keys by each gate's own `Function.name`, so the name a declaration
  // carries and the name the package ships are two sides of a seam no type
  // joins — this reads the declaration side through the real factory.
  const shipped: Record<string, Gate> = {
    tsc: api.tscGate,
    vitest: api.vitestGate,
    eslint: api.eslintGate,
    "chain-load": api.chainLoadGate,
  };
  expect(
    Object.entries(shipped).map(([declared, gate]) => [declared, gate.name]),
  ).toEqual(Object.keys(shipped).map((declared) => [declared, declared]));

  // And every builtin defaults to `afterCommit`, so the declared `when`
  // below is read off a gate that actually moved.
  expect(Object.values(shipped).map((gate) => gate.when)).toEqual(
    Object.values(shipped).map(() => "afterCommit"),
  );

  const build = phaseNamed(
    chainFor({
      ...DECLARATION,
      runner: recordingRunner([]),
      gates: {
        build: Object.keys(shipped).map((name) => ({
          kind: "registry" as const,
          name,
          when: "afterMerge" as const,
        })),
      },
    }),
    BUILD_PHASE,
  );

  for (const [declared, builtin] of Object.entries(shipped)) {
    const gate = build.gates.find((candidate) => candidate.name === declared);
    // The builtin's own spawn line, not `sh -c <name>`: a registry name that
    // fell through to the shell arm would carry the name and run nothing.
    expect({ declared, when: gate?.when, command: gate?.command }).toEqual({
      declared,
      when: "afterMerge",
      command: builtin.command,
    });
  }

  // `chain-load` carries no command to compare, being a plain `Gate` the
  // factory spreads — so what it runs is read by identity instead.
  expect(build.gates.find((gate) => gate.name === "chain-load")?.run).toBe(
    api.chainLoadGate.run,
  );
});

it("a registry gate name the package does not ship refuses the load naming the set it could have been", () => {
  // Read off the builtins rather than respelled: the previous case owns the
  // claim that these are the names a declaration writes.
  const shipped = [api.tscGate, api.vitestGate, api.eslintGate, api.chainLoadGate].map(
    (gate) => gate.name,
  );
  expect(shipped.length).toBeGreaterThan(0);

  const loadWith = (name: string) => (): Chain =>
    chainFor({
      ...DECLARATION,
      runner: recordingRunner([]),
      gates: { build: [{ kind: "registry", name, when: "afterCommit" }] },
    });

  // Control: a name the registry does hold loads, so the refusal below is
  // the name's doing and not the gate declaration's.
  expect(loadWith(shipped[0]!)).not.toThrow();

  // Refused at load, not dropped into a phase whose gate set silently lost a
  // check the consumer declared.
  expect(loadWith("typecheck")).toThrow(/typecheck/);

  let message = "";
  try {
    loadWith("typecheck")();
  } catch (error) {
    message = (error as Error).message;
  }
  // Every name it could have been, by name: "not one the registry ships"
  // alone leaves a consumer guessing at the spelling.
  expect(shipped.filter((name) => !message.includes(`\`${name}\``))).toEqual([]);
  // And the two kinds that need no registry at all, so a consumer whose
  // check is a command is not left thinking the registry is the only door.
  expect({
    shell: message.includes("shell"),
    script: message.includes("script"),
  }).toEqual({ shell: true, script: true });
});

it("a declared script gate hangs the committed path at the declared when, named by the path", async () => {
  const script = "scripts/check-the-tree.sh";
  const build = phaseNamed(
    chainFor({
      ...DECLARATION,
      runner: recordingRunner([]),
      gates: { build: [{ kind: "script", path: script, when: "afterMerge" }] },
    }),
    BUILD_PHASE,
  );

  const gate = build.gates.find((candidate) => candidate.name === script);
  // Named by the path itself: the gate's name is what a failing tick reports
  // and what the next tick's prompt carries, so a second spelling would be a
  // name the consumer never wrote.
  expect({ name: gate?.name, when: gate?.when, command: gate?.command }).toEqual({
    name: script,
    when: "afterMerge",
    command: `sh -c ${script}`,
  });

  // And the path is the gate's own tree's, resolved there and run under its
  // own shebang — which is what makes a committed script declarable at all.
  const tree = await mkTempDir("flume-harness-chain-script-");
  try {
    await mkdir(join(tree, "scripts"), { recursive: true });
    await writeFile(join(tree, script), "#!/bin/sh\ntouch ran-the-committed-script\n");
    await chmod(join(tree, script), 0o755);

    const result = await gate!.run(gateContext(tree));
    expect({
      ok: result.ok,
      ran: existsSync(join(tree, "ran-the-committed-script")),
    }).toEqual({ ok: true, ran: true });
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

/**
 * The build phase a declaration produces at a merge width of four, with
 * `gates.build` as the case declares it.
 *
 * The width is read off the chain the factory returned, never off a `Chain`
 * composed here: the two halves of a batched merge are the consumer's
 * `supervisor.mergeBatch` and every `afterMerge` gate's own declaration
 * (`mergeBatchWidth`, `src/gateBatch.ts`), and both reach the merge through
 * this factory.
 */
function buildAtWidthFour(gates: unknown[]): { chain: Chain; build: Phase } {
  const chain = chainFor({
    ...DECLARATION,
    runner: recordingRunner([]),
    supervisor: { ...DECLARATION.supervisor, mergeBatch: 4 },
    gates: { build: gates },
  });
  return { chain, build: phaseNamed(chain, BUILD_PHASE) };
}

it("a declared command gate holds its phase to one span per merge", () => {
  // Control: with the registry builtin alone beside the package's own
  // `afterMerge` gates, every reader of the merge declares it reads a batch
  // and the declared width reaches it. Without this leg a green below would
  // be "nothing batches here", not "the command gate is what narrowed it".
  const batching = buildAtWidthFour([
    { kind: "registry", name: "tsc", when: "afterMerge" },
  ]);
  const readers = batching.build.gates.filter((gate) => gate.when === "afterMerge");
  expect(readers.map((gate) => gate.name).sort()).toEqual(["named lines", "tsc"]);
  expect(mergeBatchWidth(batching.chain, batching.build)).toBe(4);

  // And the same phase with a command line hung beside them: its child reads
  // `FLUME_BASE_SHA` and friends off one span, which a batch withholds, so
  // the gate declares one span and the phase merges at one.
  const line = "node -e 0";
  const held = buildAtWidthFour([
    { kind: "registry", name: "tsc", when: "afterMerge" },
    { kind: "shell", command: line, when: "afterMerge" },
  ]);
  expect(held.build.gates.find((gate) => gate.name === line)?.batches).toBe(false);
  expect(mergeBatchWidth(held.chain, held.build)).toBe(1);
});

/**
 * The line a declared command gate runs to report the `FLUME_` half of its
 * own environment. Written as JSON by a real child process, so what these
 * cases read is what a consumer's gate would read — the real producer
 * (`constructGate`'s gate) driven through the real consumer (a spawned
 * command), never a fixture standing in for either
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const REPORT_FLUME_ENV =
  `node -e 'require("fs").writeFileSync("gate-env.json", JSON.stringify(` +
  `Object.fromEntries(Object.entries(process.env).filter(` +
  `([k]) => k.startsWith("FLUME_")))))'`;

/**
 * The facts the gate's environment carries, as a consumer writes a command
 * against them: the variable name paired with the context field it reports.
 *
 * Spelled here rather than taken from the package's own helper — a
 * comparison of the writer with itself would pass over any renaming of the
 * pair.
 */
const expectedFacts = (ctx: GateContext): Record<string, string> => ({
  FLUME_COMMIT_SHA: ctx.commitSha,
  FLUME_BASE_SHA: ctx.baseSha,
  FLUME_STATE_ROOT: ctx.flumeDir,
  FLUME_STATE_ROOT_REL: ctx.stateRootRel!,
  FLUME_TOUCHED_PATHS: ctx.touchedPaths.join("\n"),
  ...(ctx.landedOnSha ? { FLUME_LANDED_ON_SHA: ctx.landedOnSha } : {}),
});

/**
 * Run `gate` in a throwaway tree and report both the context it was handed
 * and the `FLUME_` environment its child saw.
 *
 * The host's own `FLUME_` variables are cleared across the run: this suite
 * runs inside a flume tick, whose environment already carries `FLUME_DIR`
 * and friends, so a child read against the live host environment would judge
 * the gate's facts against whatever the host exported — and the absence case
 * below would be green by the host's silence rather than by the gate's
 * (`.claude/rules/posture-sweep.md`, a negative assertion over a whole
 * rendered artifact).
 */
async function flumeEnvSeenBy(
  gate: Gate,
  over: { touchedPaths: string[]; landedOnSha?: string },
  seed: (tree: string) => Promise<void> = async () => {},
): Promise<{ ctx: GateContext; seen: Record<string, string> }> {
  const tree = await mkTempDir("flume-harness-chain-gate-env-");
  const hostFlumeEnv = Object.entries(process.env).filter(
    ([key, value]) => key.startsWith("FLUME_") && value !== undefined,
  ) as [string, string][];
  try {
    await seed(tree);
    for (const [key] of hostFlumeEnv) delete process.env[key];
    const ctx: GateContext = { ...gateContext(tree), ...over };
    const result = await gate.run(ctx);
    // The facts ride a green run: a child that never started would report an
    // empty environment and satisfy the absence case by accident.
    expect(result.ok, result.details).toBe(true);
    const seen = JSON.parse(
      await readFile(join(tree, "gate-env.json"), "utf8"),
    ) as Record<string, string>;
    return { ctx, seen };
  } finally {
    for (const [key, value] of hostFlumeEnv) process.env[key] = value;
    await rm(tree, { recursive: true, force: true });
  }
}

/**
 * The declared gate this chain hangs on build under `name`, under `shell`
 * where the case names one and under whatever the schema defaults to
 * otherwise — the omission a case relies on to read the default.
 */
function declaredGate(declared: unknown, name: string, shell?: string): Gate {
  const gate = phaseNamed(
    chainFor({
      ...DECLARATION,
      runner: recordingRunner([]),
      gates: { build: [declared] },
      ...(shell === undefined ? {} : { shell }),
    }),
    BUILD_PHASE,
  ).gates.find((candidate) => candidate.name === name);
  if (!gate) throw new Error(`the build phase hangs no gate named "${name}"`);
  return gate;
}

it("a declared shell gate's child is handed the engine's gate facts FLUME_-prefixed", async () => {
  const gate = declaredGate(
    { kind: "shell", command: REPORT_FLUME_ENV, when: "afterMerge" },
    REPORT_FLUME_ENV,
  );

  // A span that touched something, and a trunk tip it landed onto: the facts
  // below are read off values the case actually varied, never off a context
  // whose every field was the engine's own placeholder.
  const touchedPaths = ["src/widget.ts", "docs/a page.md"];
  const landedOnSha = "a".repeat(40);
  const { ctx, seen } = await flumeEnvSeenBy(gate, { touchedPaths, landedOnSha });

  // Vacuity pins: the fixture's state root is inside the repo, so its offset
  // is a value and not the relocated-root absence, and the expected set is
  // the whole acceptance rather than whatever happened to survive.
  expect(ctx.stateRootRel).toBeDefined();
  expect(Object.keys(expectedFacts(ctx)).sort()).toEqual([
    "FLUME_BASE_SHA",
    "FLUME_COMMIT_SHA",
    "FLUME_LANDED_ON_SHA",
    "FLUME_STATE_ROOT",
    "FLUME_STATE_ROOT_REL",
    "FLUME_TOUCHED_PATHS",
  ]);

  expect(seen).toEqual(expectedFacts(ctx));
  // And the touched paths survive the shell verbatim, spaces and all — one
  // path per line is the encoding a gate reads with `while read`.
  expect(seen.FLUME_TOUCHED_PATHS!.split("\n")).toEqual(touchedPaths);
});

it("a declared script gate's child is handed the same facts", async () => {
  const script = "scripts/report-gate-env.sh";
  const gate = declaredGate({ kind: "script", path: script, when: "afterMerge" }, script);

  const touchedPaths = ["src/widget.ts"];
  const landedOnSha = "b".repeat(40);
  const { ctx, seen } = await flumeEnvSeenBy(
    gate,
    { touchedPaths, landedOnSha },
    async (tree) => {
      await mkdir(join(tree, "scripts"), { recursive: true });
      await writeFile(join(tree, script), `#!/bin/sh\nexec ${REPORT_FLUME_ENV}\n`);
      await chmod(join(tree, script), 0o755);
    },
  );

  expect(ctx.stateRootRel).toBeDefined();
  // The same set, by the same contract: a committed script and an inline
  // command are one mechanism, so neither kind carries facts the other lacks.
  expect(seen).toEqual(expectedFacts(ctx));
});

it("FLUME_LANDED_ON_SHA is absent from an afterCommit gate's environment", async () => {
  const gate = declaredGate(
    { kind: "shell", command: REPORT_FLUME_ENV, when: "afterCommit" },
    REPORT_FLUME_ENV,
  );

  const touchedPaths = ["src/widget.ts"];
  const { ctx, seen } = await flumeEnvSeenBy(gate, { touchedPaths });

  // Control: no trunk means no `landedOnSha` on the context, so the absence
  // below is the engine's own field speaking and not a dropped variable.
  expect(ctx.landedOnSha).toBeUndefined();
  // The rest of the set is present, so the missing key is this one fact
  // rather than an environment the child never received.
  expect(seen).toEqual(expectedFacts(ctx));
  expect("FLUME_LANDED_ON_SHA" in seen).toBe(false);
});

it("a declared command gate's touched-paths fact carries one line per path of a span the channel can spell", async () => {
  const gate = declaredGate(
    { kind: "shell", command: REPORT_FLUME_ENV, when: "afterMerge" },
    REPORT_FLUME_ENV,
  );

  // Every shape near the fence that one-path-per-line does carry: a space, a
  // quote, a backslash, a tab. None of them is the newline the channel
  // refuses, so each must reach the child as one line of its own rather than
  // as whatever a quoting pass would have made of it.
  const touchedPaths = [
    "src/widget.ts",
    "docs/a page.md",
    'src/quote"name.ts',
    "src/back\\slash.ts",
    "src/tab\there.ts",
  ];
  const { seen } = await flumeEnvSeenBy(gate, {
    touchedPaths,
    landedOnSha: "d".repeat(40),
  });

  // Vacuity pin (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*): the child reported the variable at all, so the decode
  // below reads a span's footprint and not an empty string splitting to one
  // empty line.
  expect(seen.FLUME_TOUCHED_PATHS ?? "").not.toBe("");
  expect(seen.FLUME_TOUCHED_PATHS!.split("\n")).toEqual(touchedPaths);
});

it("a declared command gate refuses a span whose touched path carries a newline", async () => {
  const gate = declaredGate(
    { kind: "shell", command: REPORT_FLUME_ENV, when: "afterMerge" },
    REPORT_FLUME_ENV,
  );

  const unspellable = "src/two\nlines.ts";
  const tree = await mkTempDir("flume-harness-chain-gate-env-");
  const report = join(tree, "gate-env.json");
  try {
    const refused = await gate.run({
      ...gateContext(tree),
      touchedPaths: ["src/widget.ts", unspellable],
      landedOnSha: "e".repeat(40),
    });

    expect(refused.ok, refused.details).toBe(false);
    // The path the channel could not spell, named: on `failingFiles` for a
    // chain reading the verdict row, and escaped in the prose so the refusal
    // about one path is one line and not two.
    expect(refused.failingFiles).toEqual([unspellable]);
    expect(refused.details).toContain(JSON.stringify(unspellable));
    expect(refused.message).toContain("FLUME_TOUCHED_PATHS");
    // And it refused *before* the spawn: the command never ran, so no child
    // read a `FLUME_TOUCHED_PATHS` carrying a path its span never touched.
    expect(existsSync(report)).toBe(false);

    // Control for that absence: the same gate over the same tree with a
    // spellable span writes the report. Without this leg the assertion above
    // would be green for a command that writes nothing anywhere.
    const ran = await gate.run({
      ...gateContext(tree),
      touchedPaths: ["src/widget.ts"],
      landedOnSha: "e".repeat(40),
    });
    expect(ran.ok, ran.details).toBe(true);
    expect(existsSync(report)).toBe(true);
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

/**
 * The fringe the other half of the one block-line test covers
 * (`blockLineHolds`, `src/blockLine.ts`). A space at either end of a touched
 * path survives the join above and arrives as a line whose own edges the
 * child's read takes off (`.claude/rules/platform-facts.md`,
 * *A POSIX shell's `read` strips a line's edges unless `IFS` is empty*), so
 * the command keys files on a path the span never touched, exactly as the
 * newline case above does, and with nothing in the variable to show it
 * happened. Both arms are the writer's to refuse, which is why the refusal
 * takes the shared predicate rather than a copy narrowed to `\n`
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 */
it("a declared-command gate refuses a touched path carrying whitespace at either end", async () => {
  const gate = declaredGate(
    { kind: "shell", command: REPORT_FLUME_ENV, when: "afterMerge" },
    REPORT_FLUME_ENV,
  );

  // Every fringe shape, on both sides of the line, and one `\r` the newline
  // case above does not reach: a lone carriage return ends the line for the
  // child's read as readily as a `\n` does.
  const unspellable = [
    " src/leading.ts",
    "src/trailing.ts ",
    "\tsrc/leading-tab.ts",
    "src/trailing-tab.ts\t",
    "src/trailing-cr.ts\r",
  ];
  const tree = await mkTempDir("flume-harness-chain-gate-env-");
  const report = join(tree, "gate-env.json");
  try {
    const refused = await gate.run({
      ...gateContext(tree),
      touchedPaths: ["src/widget.ts", ...unspellable],
      landedOnSha: "f".repeat(40),
    });

    expect(refused.ok, refused.details).toBe(false);
    // Every one of them named, and only them: the spellable path in the same
    // span is not blamed for its neighbours.
    expect(refused.failingFiles).toEqual(unspellable);
    for (const path of unspellable) {
      expect(refused.details).toContain(JSON.stringify(path));
    }
    expect(refused.message).toContain("FLUME_TOUCHED_PATHS");
    // Refused before the spawn, so no child read a variable whose lines its
    // own read would have trimmed into paths the span never touched.
    expect(existsSync(report)).toBe(false);

    // Control for that absence, as the newline case takes it: the same gate
    // over the same tree with a spellable span writes the report, so the
    // assertion above is the refusal's and not a command that writes nothing.
    const ran = await gate.run({
      ...gateContext(tree),
      touchedPaths: ["src/widget.ts"],
      landedOnSha: "f".repeat(40),
    });
    expect(ran.ok, ran.details).toBe(true);
    expect(existsSync(report)).toBe(true);
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

/**
 * The page a chain author reads before any hover text states which facts a
 * declared gate's command can reach, so it is pinned for what it says against
 * the mechanism it describes (`.claude/rules/engineering.md`, *Narration is
 * the ladder's bottom rung*, the `docs/` carve-out). The real writer is the
 * gate's own spawn, read through the real consumer above — a seventh fact, a
 * dropped one, or a renamed one parts the table from the environment and reds
 * here (*A seam gate reads what the real writer wrote*).
 *
 * The bullet bodies below the table stay unpinned: what a variable *means* is
 * prose, and reading it against a doc comment would be prose against prose.
 */
it("docs/CHAIN-AUTHORING.md names exactly the FLUME_ variables a declared gate's child is handed", async () => {
  const gate = declaredGate(
    { kind: "shell", command: REPORT_FLUME_ENV, when: "afterMerge" },
    REPORT_FLUME_ENV,
  );

  // `afterMerge` over a span that touched something: the stage and the span
  // that carry every fact at once, so the page is read against the full set
  // rather than against whichever variables this context happened to fill.
  const { ctx, seen } = await flumeEnvSeenBy(gate, {
    touchedPaths: ["src/widget.ts"],
    landedOnSha: "c".repeat(40),
  });
  expect(ctx.stateRootRel).toBeDefined();

  const doc = await readFile(
    new URL("../docs/CHAIN-AUTHORING.md", import.meta.url),
    "utf8",
  );
  const section = sectionOf(doc, /^#### What a declared command gate's child reads$/m);

  // The span is the one it claims to be before a set is read off it: a heading
  // match that captured the wrong section would compare an empty table against
  // the environment and report every fact missing.
  expect(section).toContain("shell the declaration names");

  /** The table's subjects: one row each, led by the variable in its first cell. */
  const tabled = [...section.matchAll(/^\| `(FLUME_[A-Z_]+)` \|/gm)].map((row) => row[1]!);

  // Vacuity pin (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*): a child that never started would report nothing, and a
  // table read off a mis-cut span would hold nothing — either way two empty
  // sets agree. One anchor apiece rather than a second copy of the list.
  expect(Object.keys(seen).length).toBeGreaterThan(1);
  expect(tabled.length).toBeGreaterThan(1);

  expect(
    [...tabled].sort(),
    "docs/CHAIN-AUTHORING.md tables exactly the facts a declared gate's child is handed",
  ).toEqual(Object.keys(seen).sort());
});

/**
 * The reports a declared reader is driven over, each written by a real child
 * whose **exit status contradicts what it wrote**: the first names drift and
 * exits clean, the second reports nothing wrong and exits 3. A pair whose
 * status agreed with its report would leave every verdict below readable as
 * the exit status the gate already had.
 */
const REPORTS_DRIFT =
  `node -e 'console.log("drift: src/widget.ts");` +
  ` console.log("drift: docs/a page.md")'`;
const REPORTS_CLEAN_AND_EXITS_3 = `node -e 'console.log("clean"); process.exit(3)'`;

/** The marker the reports above lead a drifted file with. */
const DRIFT = "drift: ";

/**
 * A consumer's reader over those reports: the files the report names are the
 * ones the gate blames, and a report naming none is green however the command
 * exited.
 */
const readDrift: ShellGateReader = ({ stdout }) => {
  const drifted = stdout
    .split(/\r?\n/)
    .flatMap((line) => (line.startsWith(DRIFT) ? [line.slice(DRIFT.length)] : []));
  return drifted.length === 0
    ? { ok: true, message: "no drift" }
    : {
        ok: false,
        message: `${drifted.length} file(s) drifted`,
        verdict: "drift",
        failingFiles: drifted,
      };
};

/**
 * One declared command gate's result over a real run in a throwaway tree —
 * the real producer (a spawned command's own output) driven through the real
 * consumer (the reader the chain factory wired onto the engine's gate), with
 * the declaration parsed by the package's own schema on the way
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * A case omitting `read` declares no reader at all, which is the one way to
 * read the gate's answer to silence.
 */
async function declaredCommandResult(
  command: string,
  read?: ShellGateReader,
): Promise<GateResult> {
  const gate = declaredGate(
    {
      kind: "shell",
      command,
      when: "afterCommit",
      ...(read === undefined ? {} : { read }),
    },
    command,
  );
  const tree = await mkTempDir("flume-harness-chain-gate-read-");
  try {
    return await gate.run(gateContext(tree));
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
}

it("a declared command gate's reader decides the gate's verdict", async () => {
  // A command that exited clean while its report names drift: the gate fails,
  // and carries the discriminant the reader stated.
  const overExit = await declaredCommandResult(REPORTS_DRIFT, readDrift);
  expect({ ok: overExit.ok, verdict: overExit.verdict }).toEqual({
    ok: false,
    verdict: "drift",
  });

  // And the other direction, so neither verdict is the exit status agreeing
  // with the reader by accident: a command that exited 3 with nothing to
  // report is green.
  const underExit = await declaredCommandResult(
    REPORTS_CLEAN_AND_EXITS_3,
    readDrift,
  );
  expect({ ok: underExit.ok, message: underExit.message }).toEqual({
    ok: true,
    message: "no drift",
  });

  // Vacuity pins (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*): both children ran and wrote the reports the verdicts above
  // were read off, which a gate that never spawned would leave empty.
  expect(overExit.details).toContain("drift: src/widget.ts");
  expect(underExit.details).toContain("clean");
});

it("a declared command gate's reader names the files the gate blames", async () => {
  const result = await declaredCommandResult(REPORTS_DRIFT, readDrift);

  // The two paths the report named, in its own order and verbatim — the space
  // in one of them included, which no exit status could have carried.
  expect(result.failingFiles).toEqual(["src/widget.ts", "docs/a page.md"]);
  // The blame rides the failure the same reader returned, not a green result
  // carrying files nobody is blamed for.
  expect(result.ok).toBe(false);
});

it("a declared command gate's reader reports the run as skipped", async () => {
  const command = `node -e 'console.log("nothing to check")'`;
  const result = await declaredCommandResult(command, ({ stdout }) =>
    stdout.includes("nothing to check")
      ? {
          ok: true,
          message: "no contract in the span",
          skipped: "no contract file among the touched paths",
        }
      : { ok: false, message: "the report said something else" },
  );

  // The skip is the reader's answer to what the command wrote — the other arm
  // is what says so, since a reader stating it unconditionally would report
  // the same thing over a report it never read.
  expect({ ok: result.ok, skipped: result.skipped }).toEqual({
    ok: true,
    skipped: "no contract file among the touched paths",
  });
});

it("a declared command gate's reader withholds the blame from the span", async () => {
  const command = `node -e 'console.log("red at the base"); process.exit(1)'`;
  const result = await declaredCommandResult(command, ({ stdout, status }) =>
    stdout.includes("red at the base")
      ? { ok: false, message: "red before this span", blamesSpan: false }
      : { ok: status === 0, message: `exited ${status}` },
  );

  // A failure the span did not cause: the gate still refuses the commit, and
  // the engine withholds the entry-scoped half of the stage failure
  // (`GateResult.blamesSpan`, `src/Gate.ts`).
  expect({ ok: result.ok, blamesSpan: result.blamesSpan }).toEqual({
    ok: false,
    blamesSpan: false,
  });
});

it("a declared command gate with no reader reports its exit status alone", async () => {
  // The same two commands the reader cases drive, declared with no reader:
  // what the reports *say* is inverted from how the children *exit*, so the
  // verdicts below can only be the statuses.
  const clean = await declaredCommandResult(REPORTS_DRIFT);
  const nonZero = await declaredCommandResult(REPORTS_CLEAN_AND_EXITS_3);
  expect([clean.ok, nonZero.ok]).toEqual([true, false]);

  // And nothing a reader would have stated is invented on its behalf: no
  // discriminant, no blame, no skip, and no withheld span blame
  // (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
  for (const result of [clean, nonZero]) {
    expect({
      verdict: result.verdict,
      failingFiles: result.failingFiles,
      skipped: result.skipped,
      blamesSpan: result.blamesSpan,
    }).toEqual({
      verdict: undefined,
      failingFiles: undefined,
      skipped: undefined,
      blamesSpan: undefined,
    });
  }

  // Vacuity: both children ran and both reports reached `details`, so the
  // absences above are the gate's silence over real output.
  expect(clean.details).toContain("drift: src/widget.ts");
  expect(nonZero.details).toContain("clean");
});

/**
 * A shell of the case's own: a real executable that records the argv it was
 * spawned with before running the command it was handed. The declaration
 * names its absolute path, so what these cases read is the spawn the gate
 * actually made — the real producer driven through a real child — rather
 * than the command line the gate happens to print beside it
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * `exec sh "$@"` at the end so the gate still goes green on a command that
 * succeeds: a recorder that swallowed the command would leave every case
 * below reading a gate that ran nothing.
 *
 * **POSIX-only, by construction.** A shebang line and an executable
 * permission bit are what make this file spawnable, and win32 carries
 * neither (`.claude/rules/platform-facts.md`, *`chmod` denies nothing on
 * win32* for the bit, *win32 spawns no shebang script* for the loader). So
 * {@link posixOnly} guards the cases that declare this path as their shell.
 */
async function recordingShell(tree: string): Promise<string> {
  const shell = join(tree, "recording-shell");
  await writeFile(
    shell,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${join(tree, "shell-argv.txt")}"\nexec sh "$@"\n`,
  );
  await chmod(shell, 0o755);
  return shell;
}

/*
 * The host {@link recordingShell} needs, declared rather than left to a lane
 * to discover: the interposed recorder *is* the subject of the cases below,
 * and the host that cannot spawn it has no substitute that keeps the subject
 * intact — a `.cmd` recorder is reachable only through cmd.exe's re-parse of
 * the gate's argv, which would put the cases' assertions on that re-parse
 * rather than on the spawn the gate made, a different subject wearing these
 * titles. The shell the package reaches *without* a declaration is covered on
 * every host by the default-shell case further down, and that a declared
 * shell is refused when the host will not run it by the chain-load case after
 * it.
 */
const posixOnly = it.runIf(process.platform !== "win32");

posixOnly("a declared shell runs a command gate's command", async () => {
  const tree = await mkTempDir("flume-harness-chain-declared-shell-");
  try {
    const shell = await recordingShell(tree);
    // Non-vacuity: the declared shell is nothing the package could have
    // reached on its own, so every claim below is about the declaration.
    expect(shell).not.toBe("sh");
    expect(existsSync(join(tree, "shell-argv.txt"))).toBe(false);

    const command = "printf ran > ran-the-command.txt";
    const gate = declaredGate({ kind: "shell", command, when: "afterCommit" }, command, shell);

    // The line a failing tick reports names the declared shell, not the
    // package's default.
    expect(gate.command).toBe(`${shell} -c ${command}`);

    const result = await gate.run(gateContext(tree));

    expect(result.ok, result.details).toBe(true);
    // The declared shell was the process spawned, and it was handed the
    // gate's own invocation form — `-c` and the command, nothing folded in.
    expect(await readFile(join(tree, "shell-argv.txt"), "utf8")).toBe(
      `-c\n${command}\n`,
    );
    // And the command itself ran, in the gate's own tree.
    expect(await readFile(join(tree, "ran-the-command.txt"), "utf8")).toBe("ran");
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

posixOnly("a declared shell runs a script gate's committed path", async () => {
  const tree = await mkTempDir("flume-harness-chain-declared-shell-script-");
  try {
    const shell = await recordingShell(tree);
    const script = "scripts/check-the-tree.sh";
    await mkdir(join(tree, "scripts"), { recursive: true });
    await writeFile(join(tree, script), "#!/bin/sh\ntouch ran-the-committed-script\n");
    await chmod(join(tree, script), 0o755);

    const gate = declaredGate({ kind: "script", path: script, when: "afterMerge" }, script, shell);

    const result = await gate.run(gateContext(tree));

    // One mechanism with two names: the script kind takes the declared shell
    // on the same terms the shell kind does.
    expect({
      ok: result.ok,
      argv: await readFile(join(tree, "shell-argv.txt"), "utf8"),
      ran: existsSync(join(tree, "ran-the-committed-script")),
    }).toEqual({ ok: true, argv: `-c\n${script}\n`, ran: true });
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

it("an undeclared shell runs a command gate under sh", async () => {
  // Non-vacuity: the base declaration genuinely says nothing about a shell,
  // so what runs below is the schema's own default rather than a value this
  // fixture chose.
  expect("shell" in DECLARATION).toBe(false);

  const report = `printf '%s' "$0"`;
  const command = `${report} > shell-name.txt`;
  const gate = declaredGate({ kind: "shell", command, when: "afterCommit" }, command);
  expect(gate.command).toBe(`${DEFAULT_SHELL} -c ${command}`);

  const tree = await mkTempDir("flume-harness-chain-default-shell-");
  try {
    // What `$0` reads as is the *host's* resolution of the default name, not
    // the name itself: git's `sh` on win32 is bash and reports
    // `/usr/bin/bash`. So the expectation is spawned rather than spelled —
    // the same name, handed to the host directly, under the same `-c` form
    // the gate uses. A posix host answers `sh` here, so this lane's verdict
    // is the one it always was.
    const control = spawnCaptureSync(DEFAULT_SHELL, ["-c", report], { cwd: tree });
    // Vacuity pins: two empty strings would agree. The control ran, and it
    // said something (`.claude/rules/engineering.md`, *A green verdict is
    // proven non-vacuous*).
    expect({ status: control.status, said: control.stdout !== "" }).toEqual({
      status: 0,
      said: true,
    });

    const result = await gate.run(gateContext(tree));

    expect(result.ok, result.details).toBe(true);
    // `$0` under `-c` is the shell as it was invoked, so this is the name the
    // package spawned — read off the child, not off the printed line above.
    expect(await readFile(join(tree, "shell-name.txt"), "utf8")).toBe(control.stdout);
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

/**
 * A chain load over a declared `shell`, with one command gate hung on build
 * so the refusal has a site to name.
 */
const loadUnderShell =
  (shell: string, command: string) =>
  (): Chain =>
    chainFor({
      ...DECLARATION,
      runner: recordingRunner([]),
      shell,
      gates: { build: [{ kind: "shell", command, when: "afterCommit" }] },
    });

/** The message a load refused, or a throw where it did not refuse at all. */
const refusedLoad = (load: () => Chain): string => {
  try {
    load();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("the load this case expects a refusal from returned a chain");
};

it("a declared shell this host does not resolve is refused at load", () => {
  const command = "printf ran";
  const loadWith = (shell: string) => loadUnderShell(shell, command);

  // Control: the package's default shell loads on this host, so the refusal
  // below is the declared shell's doing and not the gate declaration's.
  expect(loadWith(DEFAULT_SHELL)).not.toThrow();

  // `COMMAND` is the case's unresolvable name throughout this file — a shell
  // no host answers to.
  expect(loadWith(COMMAND)).toThrow();

  // Both halves by name: which gate is stranded, and which shell stranded it.
  // Either alone leaves a consumer with several command gates guessing.
  const message = refusedLoad(loadWith(COMMAND));
  expect({ gate: message.includes(command), shell: message.includes(COMMAND) }).toEqual({
    gate: true,
    shell: true,
  });
});

/**
 * A name this host resolves to something that is no shell: an executable
 * that exits 0 over any argv it is handed and runs none of it.
 *
 * The stand-in every load-time probe worth having has to refuse — it
 * resolves exactly as well as `sh` does, so a probe reading resolution alone
 * calls it a shell, and every gate command and the setup restore under it
 * would then be a green that ran nothing.
 *
 * **POSIX-only, by construction**, for {@link recordingShell}'s reasons: a
 * shebang line and an executable bit are what make this file spawnable, and
 * win32 carries neither (`.claude/rules/platform-facts.md`, *`chmod` denies
 * nothing on win32*, *win32 spawns no shebang script*).
 */
async function silentShell(tree: string): Promise<string> {
  const shell = join(tree, "exits-zero-over-anything");
  await writeFile(shell, "#!/bin/sh\nexit 0\n");
  await chmod(shell, 0o755);
  return shell;
}

posixOnly(
  "a declared shell that exits 0 whatever argument it is given is refused at load",
  async () => {
    const tree = await mkTempDir("flume-harness-chain-silent-shell-");
    try {
      const shell = await silentShell(tree);
      const command = "printf ran";

      // Non-vacuity: this host really does run the stand-in, and runs it
      // green over the very argv a command gate would hand it. What the
      // refusal below reads is therefore the answer and not the spawn.
      const ran = spawnCaptureSync(shell, ["-c", command], { cwd: tree });
      expect({ status: ran.status, said: ran.stdout }).toEqual({
        status: 0,
        said: "",
      });

      const message = refusedLoad(loadUnderShell(shell, command));

      // The site, the shell, and what it did rather than what it is: a
      // consumer reading "did not run" over a shell that ran would go
      // looking for the wrong thing.
      expect({
        gate: message.includes(command),
        shell: message.includes(shell),
        why: message.includes("did not carry the line it was handed"),
      }).toEqual({ gate: true, shell: true, why: true });
    } finally {
      await rm(tree, { recursive: true, force: true });
    }
  },
);

/**
 * The setup hook of a chain built over `declaration`, refusing where the
 * factory returned none — the case reads provisioning off the hook the build
 * phase actually carries rather than off a second reduction built beside it.
 */
function setupHook(declaration: unknown): NonNullable<Phase["setupWorktree"]> {
  const hook = phaseNamed(chainFor(declaration), BUILD_PHASE).setupWorktree;
  if (!hook) throw new Error("the build phase carries no setupWorktree hook");
  return hook;
}

posixOnly("a declared shell runs the setup restore", async () => {
  const tree = await mkTempDir("flume-harness-chain-declared-shell-restore-");
  try {
    const shell = await recordingShell(tree);
    // Non-vacuity: the declared shell is nothing the package could have
    // reached on its own, so every claim below is about the declaration.
    expect(shell).not.toBe(DEFAULT_SHELL);
    expect(existsSync(join(tree, "shell-argv.txt"))).toBe(false);

    const marker = "restored-by-the-declared-shell";
    const restore = `touch ${marker}`;
    const hook = setupHook({
      ...DECLARATION,
      runner: recordingRunner([]),
      shell,
      setup: { directories: ["."], restore },
    });

    await hook({ worktreePath: tree, repoRoot: repo, worktreeKey: BUILD_PHASE });

    // The declared shell was the process spawned, and it was handed the same
    // `-c` form a declared command gate's line takes: a restore is a command
    // line the consumer wrote, so it runs under the shell that consumer
    // named rather than under a spawn of its own.
    expect({
      argv: await readFile(join(tree, "shell-argv.txt"), "utf8"),
      ran: existsSync(join(tree, marker)),
    }).toEqual({ argv: `-c\n${restore}\n`, ran: true });
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

it("an undeclared shell runs the setup restore under sh", async () => {
  // Non-vacuity: the base declaration genuinely says nothing about a shell,
  // so what runs below is the schema's own default rather than a value this
  // fixture chose.
  expect("shell" in DECLARATION).toBe(false);

  const report = `printf '%s' "$0"`;
  const restore = `${report} > shell-name.txt`;
  const hook = setupHook({
    ...DECLARATION,
    runner: recordingRunner([]),
    setup: { directories: ["."], restore },
  });

  const tree = await mkTempDir("flume-harness-chain-default-shell-restore-");
  try {
    // Spawned rather than spelled, for the reason the command gate's own
    // default-shell case states: `$0` reads as the *host's* resolution of the
    // default name, which is not the name itself on every host.
    const control = spawnCaptureSync(DEFAULT_SHELL, ["-c", report], { cwd: tree });
    // Vacuity pins: two empty strings would agree. The control ran, and it
    // said something (`.claude/rules/engineering.md`, *A green verdict is
    // proven non-vacuous*).
    expect({ status: control.status, said: control.stdout !== "" }).toEqual({
      status: 0,
      said: true,
    });

    await hook({ worktreePath: tree, repoRoot: repo, worktreeKey: BUILD_PHASE });

    // `$0` under `-c` is the shell as it was invoked, so this is the name the
    // package spawned for a restore the declaration named no shell for.
    expect(await readFile(join(tree, "shell-name.txt"), "utf8")).toBe(control.stdout);
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

it("chain load refuses a shell the host does not resolve, naming the setup restore", () => {
  const restore = "printf restored";
  const loadWith = (shell: string) => (): Chain =>
    chainFor({
      ...DECLARATION,
      runner: recordingRunner([]),
      shell,
      setup: { directories: ["."], restore },
    });

  // Control: the package's default shell loads on this host, so the refusal
  // below is the declared shell's doing and not the setup declaration's.
  expect(loadWith(DEFAULT_SHELL)).not.toThrow();

  // `COMMAND` is the case's unresolvable name throughout this file — a shell
  // no host answers to.
  expect(loadWith(COMMAND)).toThrow();

  let message = "";
  try {
    loadWith(COMMAND)();
  } catch (error) {
    message = (error as Error).message;
  }
  // One probe, every declared command line: the restore is refused at load
  // on the same terms a gate's command is, and names both halves — which
  // line is stranded, and which shell stranded it.
  expect({
    restore: message.includes(restore),
    shell: message.includes(COMMAND),
  }).toEqual({ restore: true, shell: true });
});

/**
 * How long a fixture restore holds its turn. Long enough that a wave's
 * spawns overlap on any host the lane runs on — node's own startup is the
 * floor a concurrent wave has to clear — and short enough that a serialized
 * wave of {@link WAVE} stays well inside this file's budget.
 */
const RESTORE_SPAN_MS = 300;

/** The worktrees a fixture wave provisions at once. */
const WAVE = 3;

/**
 * A restore command reporting its own span — `enter <cwd>`, a beat,
 * `exit <cwd>` — into one shared log, so a wave's restores read as
 * overlapping or not off the order the lines landed.
 *
 * A committed script rather than an inline one-liner: the command reaches
 * the child through the declared shell's `-c`, and a program quoted into
 * that would make the case a quoting fixture rather than a concurrency one.
 */
async function spanningRestore(dir: string, log: string): Promise<string> {
  const script = join(dir, "span.mjs");
  await writeFile(
    script,
    [
      `import { appendFileSync } from "node:fs";`,
      `const log = ${JSON.stringify(log)};`,
      "appendFileSync(log, `enter ${process.cwd()}\\n`);",
      `await new Promise((done) => setTimeout(done, ${RESTORE_SPAN_MS}));`,
      "appendFileSync(log, `exit ${process.cwd()}\\n`);",
      "",
    ].join("\n"),
  );
  return `node ${JSON.stringify(script)}`;
}

/**
 * {@link WAVE} worktrees under `dir`, provisioned through `hook` at once —
 * the shape a fanout wave provisions in, where the engine runs every
 * entry's hook concurrently (`spec/worktrees.md`, *`setupWorktree` and
 * `teardownWorktree` — the chain's provisioning hooks*).
 */
async function provisionWave(
  hook: NonNullable<Phase["setupWorktree"]>,
  dir: string,
): Promise<void> {
  const trees = Array.from({ length: WAVE }, (_, index) =>
    join(dir, `entry-${index}`),
  );
  await Promise.all(trees.map((tree) => mkdir(tree, { recursive: true })));
  await Promise.all(
    trees.map((worktreePath, index) =>
      hook({ worktreePath, repoRoot: repo, worktreeKey: `ENTRY-${index}` }),
    ),
  );
}

/**
 * What a span log says about a wave: how many spans it recorded, and how
 * many were open at once at the deepest point. `1` deep is a queue; anything
 * higher is provisioning that ran from several processes at the same time.
 *
 * The count rides beside the depth so every case below carries its own
 * vacuity pin: a log that recorded nothing is one span deep too
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */
function overlap(log: string): { spans: number; deepest: number } {
  let open = 0;
  let deepest = 0;
  let spans = 0;
  for (const line of log.split("\n").filter((entry) => entry !== "")) {
    if (line.startsWith("enter")) {
      open += 1;
      spans += 1;
    } else {
      open -= 1;
    }
    deepest = Math.max(deepest, open);
  }
  return { spans, deepest };
}

it("setup.serialize runs a fanout wave's restores one worktree at a time", async () => {
  const dir = await mkTempDir("flume-harness-chain-serialized-restore-");
  try {
    const log = join(dir, "spans.log");
    await writeFile(log, "");

    const hook = setupHook({
      ...DECLARATION,
      runner: recordingRunner([]),
      setup: {
        directories: ["."],
        restore: await spanningRestore(dir, log),
        serialize: true,
      },
    });

    await provisionWave(hook, dir);

    // Every worktree got its turn — a queue, not a lock one entry keeps —
    // and no two were ever inside the restore at the same time, which is the
    // claim a consumer whose shared cache cannot be warmed twice at once is
    // making.
    expect(overlap(await readFile(log, "utf8"))).toEqual({
      spans: WAVE,
      deepest: 1,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("setup.serialize leaves the wave's other provisioning parallel", async () => {
  const dir = await mkTempDir("flume-harness-chain-serialize-scope-");
  try {
    // The knob names the restore, and nothing else the wave provisions. A
    // directory declared without one is installed by the engine's own
    // lockfile-aware run against a store built to be written from several
    // processes at once (`spec/worktrees.md`, *Never symlink `node_modules`
    // into a worktree*) — so the queue never reaches it, and a consumer
    // stating the claim about its restore does not serialize the install it
    // said nothing about.
    const spans: string[] = [];
    const installer: FlumeApi["setupWorktree"] = async (root) => {
      spans.push(`enter ${root}`);
      await new Promise((done) => setTimeout(done, RESTORE_SPAN_MS));
      spans.push(`exit ${root}`);
    };

    const chain = harnessChain({
      // The engine's installer as a recorder: what it spawns is
      // `src/setupWorktree.ts`'s subject, and this case is about whether the
      // package queues the call at all.
      api: { ...api, setupWorktree: installer },
      declaration: {
        ...DECLARATION,
        runner: recordingRunner([]),
        setup: { directories: ["."], serialize: true },
      },
    });

    const hook = phaseNamed(chain, BUILD_PHASE).setupWorktree;
    expect(hook).toBeDefined();
    await provisionWave(hook!, dir);

    // Every worktree installed, and the whole wave was inside the install at
    // once — as deep as the wave is wide.
    expect(overlap(spans.join("\n"))).toEqual({ spans: WAVE, deepest: WAVE });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("an undeclared serialize runs restores concurrently", async () => {
  const dir = await mkTempDir("flume-harness-chain-concurrent-restore-");
  try {
    const log = join(dir, "spans.log");
    await writeFile(log, "");
    const setup = {
      directories: ["."],
      restore: await spanningRestore(dir, log),
    };

    // Non-vacuity: the field is one this schema takes, so what the wave shows
    // below is a consumer declining the knob rather than a package that has
    // none — absent is today's behavior, not an absent mechanism.
    expect(
      parseDeclaration({ ...DECLARATION, setup: { ...setup, serialize: true } })
        .setup?.serialize,
    ).toBe(true);

    const hook = setupHook({ ...DECLARATION, runner: recordingRunner([]), setup });

    await provisionWave(hook, dir);

    const { spans, deepest } = overlap(await readFile(log, "utf8"));
    // Overlapped at all is the claim: how deep a wave of real spawns gets is
    // the host's scheduling, and pinning a depth would be pinning that.
    expect({ spans, overlapped: deepest > 1 }).toEqual({
      spans: WAVE,
      overlapped: true,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
