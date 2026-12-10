/**
 * The harness package's plan-slice windows (`spec/harness.md`, *The
 * phases*): each slice's liveness predicate, and the prompt argument that
 * carries its material.
 *
 * **Every case drives a real git repository.** A window is a claim about
 * what `git log` says past a cursor, so a mocked `execFileSync` would pin
 * this module's idea of git's output rather than git's. Each case builds a
 * tiny repo, commits real files, and reads the window back — the writer is
 * git and the reader is the window (`.claude/rules/engineering.md`, *A seam
 * gate reads what the real writer wrote*). Each slice's state is written by
 * the package's own `writePlanState`, never hand-authored, for the same
 * reason — one file per writer, so {@link writeState} lays down every slice's
 * and a case asserting an absent cursor removes the one file it is about.
 *
 * **Every liveness case carries its control.** A predicate that answered
 * `true` for the whole fixture would satisfy a one-sided assertion, so each
 * case asserts the same window with the one fact flipped — which is what
 * makes "live exactly while" a claim about that fact rather than about the
 * fixture.
 *
 * The declaration every case uses goes through the real `parseDeclaration`:
 * a fixture the package's own schema would refuse is a window built over an
 * environment no consumer could declare.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  defaultHandoff,
  defaultRefusesEntry,
  parseDeclaration,
  planSliceWindows,
  RECORD_MAX_BYTES,
  planStatePath,
  writePlanState,
  type Declaration,
  type PlanSliceWindow,
  type PlanStateWriteOf,
} from "../harness/index.ts";
import {
  BUILD_PHASE,
  INBOX_PHASE,
  PLAN_SLICES,
  type PlanSlice,
} from "../harness/declaration.ts";
import { entryExtension } from "../harness/entryExtension.ts";
import { readPlanState } from "../harness/planState.ts";
import {
  checkoutRecords,
  inboxPending,
  listRecords,
  tipRecords,
} from "../harness/records.ts";
import { entryDeclaredKey } from "../src/entryKey.ts";
import { isAncestor } from "../src/git.ts";
import type { EntryRefusalContext, TickResult } from "../src/Phase.ts";
import {
  composePendingEntry,
  type PendingEntry,
  type QueueParseFailure,
} from "../src/PendingSchema.ts";
import {
  PRIOR_ATTEMPT_MODES,
  type PriorAttempt,
  type PriorAttemptKeyspace,
  type PriorAttemptMode,
} from "../src/Prompt.ts";
import { namespacedJoin, slugify } from "../src/paths.ts";
import { entryAttemptKey } from "../src/priorAttempts.ts";
import { mkTempDirSync } from "./helpers/fixtureRoot.ts";
import { SPAWN_BUDGET_MS, gitOutSync } from "./helpers/subprocess.ts";

// This file's cases drive real git repositories, and a git spawn is a spawn
// like any other: the lane's one budget, for its cases and its hooks alike,
// declared once for the file rather than inherited from the runner
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/** The repo every case commits into; also the state root the windows read. */
let repo: string;

beforeEach(() => {
  repo = mkTempDirSync("flume-windows-");
  git("init", "-q", "-b", "main");
  git("config", "user.email", "windows@example.test");
  git("config", "user.name", "Windows Fixture");
  git("config", "commit.gpgsign", "false");
});

afterEach(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
});

function git(...args: string[]): string {
  return gitOutSync(repo, args);
}

/**
 * Whether a cursor at `cursor` may be stamped at `advance` — the engine's own
 * ancestor probe, which is the one the slice-state gate asks of every
 * declared cursor (`engine.git.isAncestor`, `harness/gates.ts`;
 * `spec/harness.md`, *The gates the discipline needs*).
 *
 * The real reader rather than a rule restated here: a case about an advance
 * the gate accepts is judged by the check that accepts it
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const stepsForward = (cursor: string, advance: string): Promise<boolean> =>
  isAncestor(repo, cursor, advance);

/** Write `files` into the repo and commit them, returning the new sha. */
function commit(files: Record<string, string>, subject: string): string {
  for (const [path, text] of Object.entries(files)) {
    const full = join(repo, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  git("add", "-A");
  git("commit", "-q", "-m", subject);
  return git("rev-parse", "HEAD").trim();
}

/** A body of `n` distinct lines — enough diff to exceed a small budget. */
const body = (marker: string, n: number): string =>
  Array.from({ length: n }, (_, i) => `${marker} line ${i}`).join("\n") + "\n";

/**
 * The state root as the repository addresses it — the offset
 * `api.paths.stateRootRel` reports, and the alphabet a commit's touched paths
 * and `layout.ts`'s note paths share.
 */
const STATE_ROOT_REL = ".flume";

/** The state root is the repo's own `.flume`, as a real consumer's is. */
const stateRoot = (): string => join(repo, STATE_ROOT_REL);

/** The cursor facts a case varies, off a closed rotation at HEAD. */
interface StateOverrides {
  readonly derivedThrough?: string;
  readonly sweptThrough?: string;
  readonly rotation?: PlanStateWriteOf<"plan-sweep">["rotation"];
  /**
   * The sweep's retired-claim cursor. Optional on the artifact too, so a case
   * that names none writes a file carrying none — which is the state every
   * sweep file written before the field existed is in.
   */
  readonly retiredThrough?: string;
}

/**
 * Every cursor-bearing slice's state on disk, through the package's own
 * writer.
 *
 * Both files, always: plan state is one file per writer, and a case about one
 * window wants its sibling's file present too — otherwise an assertion about
 * this window's absent leg could be answered by a state root carrying nothing
 * at all (`spec/harness.md`, *Plan state as declared state*).
 */
function writeState(overrides: StateOverrides = {}): void {
  const head = git("rev-parse", "HEAD").trim();
  writePlanState(stateRoot(), "plan-derive", {
    derivedThrough: overrides.derivedThrough ?? head,
  });
  writePlanState(stateRoot(), "plan-sweep", {
    sweptThrough: overrides.sweptThrough ?? head,
    rotation: overrides.rotation ?? { kind: "closed" },
    ...(overrides.retiredThrough === undefined
      ? {}
      : { retiredThrough: overrides.retiredThrough }),
  });
}

/** The runner factory a declaration carries; no case here drives the judge. */
const runner = () => ({
  run: async () => [],
  runAtBase: async () => [],
  lanes: [],
});

/** A declaration the package's own strict schema accepts. */
function declaration(overrides: Record<string, unknown> = {}): Declaration {
  return parseDeclaration({
    specLocus: ["spec/**"],
    fence: { build: ["src/**"] },
    runner,
    slices: {
      enabled: [INBOX_PHASE, "plan-derive", "plan-sweep"],
      sweep: { domain: ["src/**"], posturePages: ["rules/**"] },
    },
    ...overrides,
  });
}

/** The windows for this repo, keyed by slice name. */
function windows(
  overrides: Record<string, unknown> = {},
  budget?: number,
): Record<PlanSlice, PlanSliceWindow> {
  const built = planSliceWindows({
    declaration: declaration(overrides),
    repoRoot: repo,
    stateRootRel: STATE_ROOT_REL,
    ...(budget === undefined ? {} : { budget }),
  });
  return Object.fromEntries(built.map((w) => [w.name, w])) as Record<
    PlanSlice,
    PlanSliceWindow
  >;
}

/** One queue entry — the windows read only its tag. */
const entry = (tag: string): PendingEntry => ({
  tag,
  gate: { kind: "open" },
  dependsOnForks: [],
  kind: "work",
  files: { new: [], edit: [], retire: [] },
});

/**
 * One queue entry as a producer could actually have filed it: through the real
 * composed validator, with the package's own entry extension.
 *
 * The goals block is a derivation over the queue the engine parsed, so the
 * fixture is the parser's output rather than an object shaped by hand here —
 * a `rank` the extension never declared, or a `kind` the core would refuse,
 * would not reach the block at all (`.claude/rules/engineering.md`, *A seam
 * gate reads what the real writer wrote*). The fields the extension requires
 * of every entry are filled with the least an entry may carry, since the
 * block reads none of them.
 */
const validator = composePendingEntry(entryExtension());

const queued = (fields: Record<string, unknown>): PendingEntry =>
  validator.parse({
    gate: { kind: "open" },
    files: { new: [], edit: [], retire: [] },
    summary: "one line",
    per: { path: "spec/harness.md", section: "Goals and decomposition" },
    home: "the package",
    acceptance: "it turns green",
    ...fields,
  });

/**
 * One standing prior-attempt record, keyed as the engine keys one: an entry's
 * identity is `slugify(tag)`, a phase's is the phase name verbatim
 * (`src/priorAttempts.ts`, `priorAttemptRef`), and the map a tick is handed
 * files each under its keyspace and identity together. Both keyspaces, because the
 * window discriminates on the record's own `key` field and a fixture that can
 * only write one of them judges that leg over zero of its subject.
 *
 * An entry-keyed record carries the declaration key too, derived from the
 * entry {@link entry} builds for that tag — the same derivation the writer
 * takes, and the one the classifier compares against whatever the queue now
 * declares. A phase's record has no declaration to hash and carries none,
 * exactly as the writer leaves it.
 */
function record(
  name: string,
  mode: PriorAttempt["mode"],
  keyspace: PriorAttemptKeyspace = "entry",
): PriorAttempt {
  const anchor = {
    key: keyspace,
    keyedAs: keyspace === "entry" ? slugify(name) : name,
    ...(keyspace === "entry"
      ? { declaredAs: entryDeclaredKey(entry(name)) }
      : {}),
    headSha: "0".repeat(40),
    at: "2026-09-14T00:00:00.000Z",
  };
  switch (mode) {
    case "not-shipped":
      return { mode, mergedSha: "a".repeat(40), touchedPaths: [], ...anchor };
    case "clean-exit":
      return {
        mode,
        finalMessage: "parked",
        spanBase: "1".repeat(40), spanHead: "1".repeat(40),
        ...anchor,
      };
    case "gate-revert":
      return {
        mode,
        when: "afterCommit",
        gate: "tsc",
        message: "failed",
        diffStat: "",
        ...anchor,
      };
    case "platform-preempt":
      return { mode, failureClass: "timeout", ...anchor };
    case "render-refused":
      return { mode, failures: "span failed", ...anchor };
    case "tip-moved":
      return {
        mode,
        expectedTip: "b".repeat(40),
        observedTip: "c".repeat(40),
        ...anchor,
      };
  }
}

/**
 * One record waiting under the state root, written at a state-root-relative
 * path — `inbox/<date>-<slug>.md` for an operator's finding, or
 * `plan/notes/<TAG>.md` for a build tick's note. Both directories are the
 * record queue, and the window's record leg reads them together.
 *
 * Returns the host-native path the window renders the record at, so a case
 * asserting what the block carries compares against the file it wrote.
 *
 * **On the shared disk alone.** The render reads a checkout, so this is all a
 * render case needs; the wake reads the tip, so a liveness case takes
 * {@link commitRecord} instead (`spec/harness.md`, *The phases*).
 */
function writeRecord(rel: string, text: string): string {
  const path = join(stateRoot(), ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/**
 * The same record, landed on the tip — the tree a provisioned worktree is cut
 * from, and so the one the wake leg counts.
 *
 * `-A`, so a case that left siblings on the shared disk lands them in the
 * same commit: what a case is saying by calling this is "the tip carries the
 * queue", never "this one file and no other".
 */
function commitRecord(rel: string, text: string): string {
  const path = writeRecord(rel, text);
  git("add", "-A");
  git("commit", "-q", "-m", `records: ${rel}`);
  return path;
}

/**
 * Whether the tip holds a state-root-relative path — git's own answer, which
 * is what the window's record leg is a claim about.
 */
const tipHolds = (rel: string): boolean =>
  git("ls-tree", "--name-only", "-r", "HEAD")
    .split("\n")
    .includes(`${STATE_ROOT_REL}/${rel}`);

/**
 * One file waiting in the declared friction channel — the engine's own
 * loop-to-owner directory, which it creates lazily and keeps out of git
 * (`spec/chain.md`, *`Chain.friction` — the declared friction channel*). The
 * cases below declare it as `friction`, so the fixture and the declaration
 * name one directory.
 *
 * Returns the host-native path the window renders the note at, so a case
 * asserting what the block carries compares against the file it wrote.
 */
function writeFriction(name: string, text: string): string {
  const path = join(stateRoot(), FRICTION_DIR, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** The friction channel the cases below declare, and write into. */
const FRICTION_DIR = "friction";

/**
 * The two leads a window opens a leg with, as their producers compose them:
 * the refusal's (`REFUSE: `, `harness/sliceWindow.ts`) and the bootstrap
 * listing's (`harness/cursorWindow.ts`).
 *
 * Each is the marker its own leg is read by. A case showing a window took a
 * leg asserts the lead its producer wrote; a case showing it took neither cuts
 * the block that lead opens and is answered `undefined`
 * ({@link bootstrapCorpus}). Neither spells the bare words `REFUSE` and
 * `bootstrap`, which are ordinary English a rendered commit subject, spec diff
 * line or path may carry — and neither takes the whole render as its subject,
 * where a leak of the other leg's material would turn on what the fixture
 * happened to name (`.claude/rules/posture-sweep.md`, *A negative assertion
 * over a whole rendered artifact*).
 */
const REFUSAL_LEAD = "REFUSE:";
const bootstrapLead = (field: string): string =>
  `(bootstrap: no \`${field}\` yet`;

it("the derive window is live exactly while commits past the derive cursor touch the declared spec locus", () => {
  commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  writeState();
  const derive = windows()["plan-derive"];

  // Vacuity guard: the cursor is at HEAD, so the window is provably empty
  // before anything is asserted about what fills it.
  const atCursor = derive.live({ flumeDir: stateRoot(), pickable: false });

  commit({ "docs/notes.md": "prose\n" }, "docs: a note");
  const afterOutsideLocus = derive.live({
    flumeDir: stateRoot(),
    pickable: false,
  });

  commit({ "spec/loop.md": "# Loop\n\nAmended.\n" }, "spec: amend the loop");
  const afterInsideLocus = derive.live({
    flumeDir: stateRoot(),
    pickable: false,
  });

  expect({ atCursor, afterOutsideLocus, afterInsideLocus }).toEqual({
    atCursor: false,
    afterOutsideLocus: false,
    afterInsideLocus: true,
  });
});

/**
 * A control character is illegal in a path on win32, so this fixture cannot
 * exist there. The title is the queue entry's own `tests[]` line, matched on
 * the full name.
 */
it.runIf(process.platform !== "win32")(
  "the derive window is live when a commit touches a spec path whose name carries a control character",
  () => {
    const base = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
    writeState();
    const derive = windows()["plan-derive"];

    // Vacuity guard: the cursor is at HEAD, so the window is provably empty
    // before the odd-named commit is what fills it.
    const atCursor = derive.live({ flumeDir: stateRoot(), pickable: false });

    const odd = "spec/ab.md";
    commit({ [odd]: "in the locus\n" }, "spec: a control-character name");
    const afterOddName = derive.live({
      flumeDir: stateRoot(),
      pickable: false,
    });

    expect({ atCursor, afterOddName }).toEqual({
      atCursor: false,
      afterOddName: true,
    });

    // ...and the render narrows by the path git committed. The
    // octal-escaped spelling a quoted listing hands back names no file, so
    // `show -- <that>` would resolve nothing and the diff would be empty —
    // its content arriving is what proves the pathspec was the real name.
    // (The patch's own `+++` header is git's spelling, not this module's.)
    const rendered = derive.args({ cwd: repo, flumeDir: stateRoot() })
      .SPEC_WINDOW;
    expect(rendered).toContain(`=== 1 commit(s) in the spec locus since ${base}`);
    expect(rendered).toContain("+in the locus");
  },
);

it("the sweep window is live while the plan state's rotation is open", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  const sweep = windows()["plan-sweep"];

  // The cursor sits at HEAD in both arms, so nothing but the rotation
  // differs — a frontier commit would make the window live either way.
  writeState({ rotation: { kind: "closed" } });
  const closed = sweep.live({ flumeDir: stateRoot(), pickable: false });

  writeState({ rotation: { kind: "open", covered: [] } });
  const open = sweep.live({ flumeDir: stateRoot(), pickable: false });

  expect({ closed, open }).toEqual({ closed: false, open: true });
});

/**
 * The sweep is its own worker, so the queue decides nothing about its window:
 * what keeps insurance behind product is the declared phase order under the
 * supervisor's budget, not a window standing aside (`spec/harness.md`, *The
 * phases*).
 */
it("the sweep window is live while the queue carries a pickable entry", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  const sweep = windows()["plan-sweep"];

  // Vacuity: a closed rotation at HEAD is shut over the very queue the arms
  // below are live over, so it is the rotation they read and not the fixture.
  writeState({ rotation: { kind: "closed" } });
  const closed = sweep.live({ flumeDir: stateRoot(), pickable: true });

  // The one fact flipped across an open rotation: it answers the same either
  // way, which is what "live on its own work" claims.
  writeState({ rotation: { kind: "open", covered: [] } });
  const idle = sweep.live({ flumeDir: stateRoot(), pickable: false });
  const beside = sweep.live({ flumeDir: stateRoot(), pickable: true });

  expect({ closed, idle, beside }).toEqual({
    closed: false,
    idle: true,
    beside: true,
  });
});

it("the inbox window is live while a standing build refusal is keyed to an entry the queue still carries", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const pending = [entry("HARNESS-SLICE-WINDOWS")];
  const live = (records: PriorAttempt[]): boolean =>
    inbox.live({
      flumeDir: stateRoot(),
      pickable: true,
      pending,
      priorAttempts: new Map(records.map((r) => [`${r.key}:${r.keyedAs}`, r])),
    });

  // Vacuity guard: no record queue holds the window open, so every verdict
  // below is the refusal leg's doing.
  const noRecords = inbox.live({ flumeDir: stateRoot(), pickable: true });

  expect({
    noRecords,
    parked: live([record("HARNESS-SLICE-WINDOWS", "not-shipped")]),
    cleanExit: live([record("HARNESS-SLICE-WINDOWS", "clean-exit")]),
    // Keyed to an entry the queue no longer carries: the record outlived its
    // work, so nothing holds the window open.
    retiredEntry: live([record("SOME-OTHER-ENTRY", "not-shipped")]),
    // A reverted commit is the wave's to retry from the same queue.
    gateRevert: live([record("HARNESS-SLICE-WINDOWS", "gate-revert")]),
  }).toEqual({
    noRecords: false,
    parked: true,
    cleanExit: true,
    retiredEntry: false,
    gateRevert: false,
  });
});

/**
 * The record leg, over the spec's own case: a build tick's observation note,
 * waiting while the queue still has work in it. A record is material only
 * this slice routes, so no entry build could ship answers it — the leg reads
 * its own queue and nothing about the engine's pickable set
 * (`spec/harness.md`, *The phases*).
 */
it("the inbox record leg is live while the queue carries a pickable entry", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  // Vacuity: nothing waits yet, so the window is shut over the same pickable
  // queue — the note written below is the only thing that opens it.
  const noRecord = inbox.live({ flumeDir: stateRoot(), pickable: true });
  const rel = "plan/notes/AN-OBSERVATION.md";
  const path = commitRecord(
    rel,
    "# An observation\n\nThe gate names its own command twice.\n",
  );

  expect({
    noRecord,
    // The note really is on the tip the leg reads ...
    waiting: tipHolds(rel),
    // ... and the leg answers the same with the queue's one fact flipped.
    beside: inbox.live({ flumeDir: stateRoot(), pickable: true }),
    idle: inbox.live({ flumeDir: stateRoot(), pickable: false }),
  }).toEqual({ noRecord: false, waiting: true, beside: true, idle: true });

  // The render leg reads no such fact either — a `WindowContext` carries
  // none — so whichever tick runs is handed the record itself.
  const rendered = inbox.args({ cwd: repo, flumeDir: stateRoot() }).RECORDS;
  expect(rendered).toContain(path);
  expect(rendered).toContain("The gate names its own command twice.");
});

/**
 * A record is read from the tip, as the drain that routes it is
 * (`spec/harness.md`, *The phases*). The tick's worktree is cut from the tip,
 * so a file the shared disk holds and the tip does not is work the woken tick
 * cannot route: it would run, be handed none of it, file nothing, and be
 * woken by the same file again.
 *
 * The pair below is one fixture read twice — an operator's finding on the
 * shared disk alone, then one landed on the tip. Both legs are asserted each
 * time, because the claim is that they agree: the render a tick in the
 * primary checkout gets is what proves the uncommitted file was really there
 * to have woken something.
 */
it("an inbox record the tip does not hold wakes no slice", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const rel = "inbox/2026-09-25-uncommitted.md";
  const path = writeRecord(rel, "# A finding\n\nDropped into the checkout.\n");
  const built = windows();

  // Non-vacuity: the file is really on the shared disk — a tick whose tree
  // *is* the primary checkout renders it — and the tip really does not hold
  // it, so the verdicts below are that one fact and not an empty queue.
  expect({
    onDisk: existsSync(path),
    onTip: tipHolds(rel),
    rendered: built[INBOX_PHASE]
      .args({ cwd: repo, flumeDir: stateRoot() })
      .RECORDS!.includes(path),
  }).toEqual({ onDisk: true, onTip: false, rendered: true });

  // And no window opens over it. Every slice, because the cursors sit at HEAD
  // and the rotation is closed: the record is the only unrouted thing in the
  // tree, so a slice that woke here woke on it.
  expect(
    Object.fromEntries(
      Object.entries(built).map(([name, window]) => [
        name,
        window.live({ flumeDir: stateRoot(), pickable: false }),
      ]),
    ),
  ).toEqual({
    [INBOX_PHASE]: false,
    "plan-derive": false,
    "plan-sweep": false,
  });
});

it("a record the tip holds wakes the inbox slice", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const rel = "inbox/2026-09-25-a-finding.md";

  // Vacuity: the tip carries no record yet, so the window is shut and the
  // commit below is the only thing that opens it.
  const beforeCommit = windows()[INBOX_PHASE].live({
    flumeDir: stateRoot(),
    pickable: false,
  });
  const path = commitRecord(rel, "# A finding\n\nObserved.\n");

  expect({
    beforeCommit,
    onTip: tipHolds(rel),
    live: windows()[INBOX_PHASE].live({
      flumeDir: stateRoot(),
      pickable: false,
    }),
    // ... and the tick it wakes is handed the record itself, which is the
    // whole point of waking it.
    rendered: windows()
      [INBOX_PHASE].args({ cwd: repo, flumeDir: stateRoot() })
      .RECORDS!.includes(path),
  }).toEqual({ beforeCommit: false, onTip: true, live: true, rendered: true });
});

/**
 * A claim covers the entry's records (`spec/pending.md`, *A claim covers the
 * entry's records*): while a build tick carries an entry, the note and the
 * park under that entry's tag are the tick's, so the drain's window does not
 * show them and the drain is never woken by them.
 *
 * Both legs are asserted, because the withholding is one listing with two
 * readers: a slice woken over a file its prompt then renders as absent is the
 * loop this window's own doc refuses.
 */
it("the inbox window withholds a record whose entry another tick holds a claim on", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const note = writeRecord(
    "plan/notes/HELD-ENTRY.md",
    "# Held\n\nThe note the build tick is still writing.\n",
  );
  // Both, in one commit: the wake reads the tip, so a fixture that left
  // either on the shared disk alone would assert the withholding over a
  // window nothing opened.
  const park = commitRecord(
    "plan/notes/parked/HELD-ENTRY.md",
    "# Parked\n\nThe park the build tick is still rewriting.\n",
  );

  // Vacuity: with no claim standing, both files are the drain's material and
  // the leg is live over them — so the withheld arm below is the claim's
  // verdict, not an empty record queue.
  const unclaimed = inbox.live({ flumeDir: stateRoot(), pickable: false });
  const rendered = inbox.args({ cwd: repo, flumeDir: stateRoot() }).RECORDS!;
  expect({ unclaimed, note: rendered.includes(note), park: rendered.includes(park) })
    .toEqual({ unclaimed: true, note: true, park: true });

  const claimed = ["HELD-ENTRY"];
  const withheld = inbox.args({
    cwd: repo,
    flumeDir: stateRoot(),
    claimed,
  }).RECORDS!;

  expect({
    // Neither file reaches the drain's window ...
    note: withheld.includes(note),
    park: withheld.includes(park),
    block: withheld,
    // ... nor wakes the slice over material it would be shown none of ...
    live: inbox.live({ flumeDir: stateRoot(), pickable: false, claimed }),
    // ... and both are still on disk for the listing after the claim lifts.
    noteOnDisk: existsSync(note),
    parkOnDisk: existsSync(park),
  }).toEqual({
    note: false,
    park: false,
    block: "(no records)",
    live: false,
    noteOnDisk: true,
    parkOnDisk: true,
  });
});

/**
 * The withholding is keyed to the claimed tag, never to the directory: a
 * sibling note in the same queue, and an operator's finding in the inbox
 * beside it, are the drain's material while one entry is in flight.
 */
it("the inbox window renders a record whose entry no tick has claimed", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const held = writeRecord("plan/notes/HELD-ENTRY.md", "# Held\n\nIn flight.\n");
  const free = writeRecord("plan/notes/FREE-ENTRY.md", "# Free\n\nDrainable.\n");
  const finding = commitRecord(
    "inbox/2026-09-16-a-finding.md",
    "# A finding\n\nObserved.\n",
  );

  // Non-vacuity: three records are on disk and exactly one of them is the
  // claimed entry's, so the two assertions below are over a populated queue.
  expect([held, free, finding].filter((f) => existsSync(f))).toHaveLength(3);

  const claimed = ["HELD-ENTRY"];
  const rendered = inbox.args({
    cwd: repo,
    flumeDir: stateRoot(),
    claimed,
  }).RECORDS!;

  expect({
    free: rendered.includes(free),
    finding: rendered.includes(finding),
    body: rendered.includes("Drainable."),
    live: inbox.live({ flumeDir: stateRoot(), pickable: false, claimed }),
  }).toEqual({ free: true, finding: true, body: true, live: true });
});

/**
 * A claim covers the entry's records, and a standing refusal is one of them
 * (`spec/pending.md`, *A claim covers the entry's records*): answering a
 * refusal is dropping or re-scoping the entry it stands against, which is
 * exactly the edit the claim check refuses over a claimed file — so the drain
 * is not woken for a record only the claim's holder may move, and the record
 * keeps standing for the drain that follows the claim lifting.
 *
 * The per-entry wall is asserted beside the leg, because the two answer the
 * claim differently and a case reading only one would not say which way it
 * cut: a claim is a tick in flight, never the producer's answer, so build
 * stays held off the entry (`defaultRefusesEntry`, `harness/handoff.ts`).
 */
it("the inbox window does not go live on a standing refusal whose entry is claimed", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const held = entry("HELD-REFUSAL");
  const walled = record("HELD-REFUSAL", "clean-exit");
  const live = (claimed: readonly string[] | undefined): boolean =>
    inbox.live({
      flumeDir: stateRoot(),
      pickable: true,
      pending: [held],
      priorAttempts: new Map([[entryAttemptKey(held), walled]]),
      claimed,
    });

  // Vacuity, both halves: the record really is the refusal this leg reads —
  // entry-keyed to the tag the queue carries, standing against the
  // declaration it carries — and no record queue or friction note is open
  // beside it, so every arm below is the claimed set's doing and not an empty
  // store.
  expect(walled.declaredAs).toBe(entryDeclaredKey(held));
  expect(inbox.live({ flumeDir: stateRoot(), pickable: true })).toBe(false);

  expect({
    // Unclaimed, the drain is owed the record ...
    unclaimed: live(undefined),
    // ... and while a build tick carries the entry, it is not.
    claimed: live(["HELD-REFUSAL"]),
    // Keyed to the claimed tag and never to the store: a sibling's claim
    // withholds nothing.
    sibling: live(["SOME-OTHER-ENTRY"]),
    // The wall lifts on the producer's answer alone, so the entry is still
    // held back for the wave that reads it after the claim ends.
    wall: defaultRefusesEntry(STATE_ROOT_REL)({
      entry: held,
      priorAttempt: walled,
      headSha: "0".repeat(40),
      declaredAs: entryDeclaredKey(held),
    }),
  }).toEqual({
    unclaimed: true,
    claimed: false,
    sibling: true,
    wall: true,
  });
});

/**
 * The other reader of that same set: the block the woken tick is handed marks
 * the records it must reconcile, and a claimed entry's is not among them. The
 * record still renders — every standing record is context for what the loop
 * has been doing — and nothing sends the drain to answer it.
 *
 * Asserted on the record's own header line rather than over the whole block,
 * so the verdict is that line's mark and not whatever else the rendered
 * records happen to quote.
 */
it("the inbox window's build-records block leaves a claimed entry's standing record unmarked", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const held = entry("HELD-REFUSAL");
  const walled = record("HELD-REFUSAL", "clean-exit");
  const block = (claimed: readonly string[] | undefined): string =>
    windows()[INBOX_PHASE].args({
      cwd: repo,
      flumeDir: stateRoot(),
      pending: [held],
      priorAttempts: new Map([[entryAttemptKey(held), walled]]),
      claimed,
    }).BUILD_RECORDS!;

  const MARK = " \u2190 the queue still carries this entry; reconcile it";
  const head = `--- ${walled.keyedAs} (entry keyspace)`;
  const headerLine = (rendered: string): string =>
    rendered.split("\n").find((line) => line.startsWith(head)) ??
    "(the block rendered no header for this record)";

  // Vacuity: unclaimed, the block really does carry this record's header and
  // really does mark it, so the claimed arm below is the withholding rather
  // than a block that rendered nothing.
  expect(headerLine(block(undefined))).toBe(`${head}${MARK} ---`);

  const claimed = block(["HELD-REFUSAL"]);
  expect({
    // Still rendered, and rendered whole ...
    header: headerLine(claimed),
    counted: claimed.includes("=== 1 standing prior-attempt record(s) ==="),
    body: claimed.includes(`"mode": "clean-exit"`),
  }).toEqual({ header: `${head} ---`, counted: true, body: true });
});

/**
 * The goals leg: the queue's goals, in the operator's order, with what still
 * stands beneath each (`spec/harness.md`, *Goals and decomposition*).
 *
 * Asserted as the whole block rather than by what it contains, because half of
 * what the block says is what it leaves out — an entry under no goal, and the
 * order two goals are rendered in — and neither is a claim a containment
 * assertion makes (`.claude/rules/posture-sweep.md`, *A negative assertion
 * over a whole rendered artifact*).
 */
it("the inbox window renders each standing goal with its rank and its remaining work entries", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  // Filed out of rank order, so the block's order is the ranks' and not the
  // queue listing's.
  const pending = [
    queued({ tag: "SECOND-GOAL", kind: "group", rank: 4 }),
    queued({ tag: "WORK-UNDER-SECOND", parent: "SECOND-GOAL" }),
    queued({ tag: "FIRST-GOAL", kind: "group", rank: 1 }),
    queued({ tag: "A-STEP-OF-THE-WORK", kind: "step", parent: "WORK-UNDER-FIRST" }),
    queued({ tag: "WORK-UNDER-FIRST", parent: "FIRST-GOAL" }),
    queued({ tag: "WORK-UNDER-NO-GOAL" }),
  ];

  // Non-vacuity: two goals stand over three descendants, with one work entry
  // under neither — so the ordering, the nesting and the omission below are
  // each over a populated queue.
  expect({
    goals: pending.filter((e) => e.kind === "group").length,
    rooted: pending.filter((e) => e.parent === undefined).length,
  }).toEqual({ goals: 2, rooted: 3 });

  const rendered = windows()[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
    pending,
  }).GOALS;

  expect(rendered).toBe(
    [
      "=== 2 standing goal(s), in rank order ===",
      "--- FIRST-GOAL (rank 1) — 1 work entry remaining ---",
      "  WORK-UNDER-FIRST (work)",
      "    A-STEP-OF-THE-WORK (step)",
      "--- SECOND-GOAL (rank 4) — 1 work entry remaining ---",
      "  WORK-UNDER-SECOND (work)",
    ].join("\n"),
  );
});

/**
 * The nesting is the depth the engine's descent answered each entry with
 * (`subtreeOf`, `src/PendingSchema.ts`), one indent per level: a reader
 * scanning the block for where a finding belongs reads the shape of the goal
 * off the indents, so a level that renders flat is a decomposition the drain
 * cannot see.
 *
 * Driven to the full depth the queue admits (`DEFAULT_MAX_ENTRY_DEPTH`,
 * `src/PendingSchema.ts`) and with two sibling subtrees under one goal, so
 * every indent the block can print is exercised and a sibling's depth does
 * not carry over from the subtree beside it.
 */
it("the goals block nests a goal's remaining entries by their depth below it", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const pending = [
    queued({ tag: "DEEP-GOAL", kind: "group", rank: 1 }),
    queued({ tag: "AN-EPIC", kind: "group", parent: "DEEP-GOAL" }),
    queued({ tag: "WORK-IN-THE-EPIC", parent: "AN-EPIC" }),
    queued({ tag: "A-STEP-OF-THAT-WORK", kind: "step", parent: "WORK-IN-THE-EPIC" }),
    queued({ tag: "WORK-ON-THE-GOAL", parent: "DEEP-GOAL" }),
  ];

  // Non-vacuity: four entries stand beneath the one goal across three levels,
  // so the indents below are read off a populated subtree.
  expect({
    goals: pending.filter((e) => e.kind === "group" && e.parent === undefined)
      .length,
    beneath: pending.filter((e) => e.parent !== undefined).length,
  }).toEqual({ goals: 1, beneath: 4 });

  const rendered = windows()[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
    pending,
  }).GOALS;

  expect(rendered).toBe(
    [
      "=== 1 standing goal(s), in rank order ===",
      "--- DEEP-GOAL (rank 1) — 2 work entries remaining ---",
      "  AN-EPIC (group)",
      "    WORK-IN-THE-EPIC (work)",
      "      A-STEP-OF-THAT-WORK (step)",
      "  WORK-ON-THE-GOAL (work)",
    ].join("\n"),
  );
});

/**
 * A goal with nothing beneath it is the state the drain must not read a
 * verdict off: a goal whose last descendant has shipped and one nobody has
 * decomposed yet are the same queue, so the block states the absence and stops
 * (`goals.ts`). Asserted beside a goal whose work still stands, so the empty
 * arm is that goal's own state rather than a queue with no work in it.
 */
it("the inbox window renders a goal whose work has all shipped as standing with none remaining", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const pending = [
    queued({ tag: "DRAINED-GOAL", kind: "group", rank: 2 }),
    queued({ tag: "LIVE-GOAL", kind: "group", rank: 3 }),
    queued({ tag: "WORK-UNDER-LIVE", parent: "LIVE-GOAL" }),
  ];

  // Non-vacuity: the queue carries work, under the other goal — so "none
  // remaining" is read off the parent links and not off an empty queue.
  expect(pending.filter((e) => e.kind === "work")).toHaveLength(1);

  const rendered = windows()[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
    pending,
  }).GOALS;

  expect(rendered).toBe(
    [
      "=== 2 standing goal(s), in rank order ===",
      "--- DRAINED-GOAL (rank 2) — 0 work entries remaining ---",
      "(nothing stands beneath it in the queue)",
      "--- LIVE-GOAL (rank 3) — 1 work entry remaining ---",
      "  WORK-UNDER-LIVE (work)",
    ].join("\n"),
  );
});

/**
 * The refusal leg: it is keyed to an entry the queue still carries, so a
 * pickable queue is the state it exists to interrupt. Asserted beside the
 * record leg, since both open the window over the same pickable queue and a
 * case that ran only one of them would not say which leg answered.
 *
 * Ordered: the park arm is taken before any record is on disk, so it is the
 * park holding the window open and not the queue the later arm writes into.
 */
it("the inbox slice is live for a standing park even while entries are pickable", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const pending = [entry("HARNESS-STANDING-PARK")];
  const parked = record("HARNESS-STANDING-PARK", "clean-exit");
  const park = inbox.live({
    flumeDir: stateRoot(),
    pickable: true,
    pending,
    priorAttempts: new Map([[`${parked.key}:${parked.keyedAs}`, parked]]),
  });
  // Vacuity: with neither leg's material present the window is shut, so
  // `park` above is the refusal leg's verdict.
  const bare = inbox.live({ flumeDir: stateRoot(), pickable: true });

  commitRecord("inbox/2026-09-16-a-finding.md", "# A finding\n\nObserved.\n");
  const waitingRecord = inbox.live({ flumeDir: stateRoot(), pickable: true });

  expect({ bare, park, waitingRecord }).toEqual({
    bare: false,
    park: true,
    waitingRecord: true,
  });
});

/**
 * The friction channel is the fourth findings source, and the one the engine
 * already owns end to end: it creates the directory, writes the revert note
 * into it, harvests a torn-down worktree's mirror into it, and counts it for
 * `flume status` — and then routes none of it. This is the leg that routes
 * it, read exactly as the record queues are (`spec/harness.md`, *Declared
 * findings sources*).
 *
 * Its control is the same tree read by a consumer that declared no channel:
 * an undeclared `friction` is the whole channel off, so a full directory
 * beside a silent declaration renders and wakes nothing.
 */
it("the inbox slice renders a declared friction directory's files as records", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const inboxRecord = writeRecord(
    "inbox/2026-09-16-a-finding.md",
    "# A finding\n\nObserved.\n",
  );
  const note = writeFriction(
    "revert-note-a54de89.md",
    "# Reverted\n\nThe tsc gate reverted the span.\n",
  );
  // A dotfile is not a note (`spec/chain.md`), and the skip is the engine's
  // own `isDotName` rather than this package's idea of one.
  writeFriction(".gitkeep", "");

  const rendered = windows({ friction: FRICTION_DIR })[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).RECORDS;

  // The listing whole: one head per file, the record queues first and then
  // the channel, and the dotfile in neither. Both paths are the `join`-built
  // ones this case wrote at — the window names a file where the tick
  // draining it can open it. Read as the listing's own total, so the skip is
  // every head the window wrote rather than one path missing from a render
  // that also pastes each file's bytes.
  expect(recordHeads(rendered)).toEqual([inboxRecord, note]);
  expect(rendered).toContain("The tsc gate reverted the span.");

  // The control: one declaration away, the same tree carries the record and
  // not the note.
  const undeclared = windows()[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).RECORDS;
  expect(recordHeads(undeclared)).toEqual([inboxRecord]);
});

it("the inbox slice is live for a waiting friction file", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const declared = () => windows({ friction: FRICTION_DIR })[INBOX_PHASE];

  // Vacuity: the channel exists and holds only a placeholder, so the note
  // written below is the only thing that can open this window.
  writeFriction(".gitkeep", "");
  const placeholderOnly = declared().live({
    flumeDir: stateRoot(),
    pickable: false,
  });
  const note = writeFriction("revert-note-a54de89.md", "# Reverted\n");

  expect({
    placeholderOnly,
    // A consumer that declared no channel never reads the directory, however
    // full it is.
    undeclared: windows()[INBOX_PHASE].live({
      flumeDir: stateRoot(),
      pickable: false,
    }),
    // The friction leg reads its own channel and nothing about the queue,
    // so it answers the same with that one fact flipped.
    beside: declared().live({ flumeDir: stateRoot(), pickable: true }),
    live: declared().live({ flumeDir: stateRoot(), pickable: false }),
  }).toEqual({
    placeholderOnly: false,
    undeclared: false,
    beside: true,
    live: true,
  });

  // The render leg reads no such fact either, so the note is in the block
  // whichever tick runs is handed.
  expect(
    declared().args({ cwd: repo, flumeDir: stateRoot() }).RECORDS,
  ).toContain(note);
});

/**
 * The record queues are read from the **tick's own tree**, and the friction
 * channel from the shared state root (`spec/pending.md`, *Dispatch reads come
 * from the tip, not the tree*).
 *
 * A record leaves the queue by `git rm` in the drain's own commit, so a
 * record the primary checkout holds and the drain's worktree base does not —
 * an operator's finding still uncommitted, a note that landed after the
 * worktree was cut — is one the drain cannot remove, and routing it walls the
 * same records into the window every tick. The friction channel is the
 * converse: gitignored, so no checkout carries it and the shared root is the
 * only place it exists.
 *
 * **The tree is a real `git worktree`**, cut from the commit under test
 * exactly as the dispatcher provisions one — the checkout is git's, and what
 * the window reads is whatever git put there
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
it("the inbox window renders no record its tick's own tree does not hold", () => {
  const carriedRel = "inbox/2026-09-16-carried.md";
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      [`${STATE_ROOT_REL}/${carriedRel}`]:
        "# Carried\n\nThe finding the committed tree holds.\n",
    },
    "inbox: a finding the tree carries",
  );
  writeState();

  // The tick's own tree, cut from that commit.
  const tree = join(stateRoot(), "worktrees", "tick");
  git("worktree", "add", "--detach", "-q", tree, "HEAD");

  const sharedCarried = join(stateRoot(), ...carriedRel.split("/"));
  const treeCarried = join(tree, STATE_ROOT_REL, ...carriedRel.split("/"));

  // On the shared disk alone: a finding nobody committed, and the engine's
  // own revert note in the channel git never carries.
  const uncommitted = writeRecord(
    "inbox/2026-09-25-uncommitted.md",
    "# Uncommitted\n\nDropped into the primary checkout.\n",
  );
  const note = writeFriction("revert-note-a54de89.md", "# Reverted\n");

  const inbox = (): PlanSliceWindow =>
    windows({ friction: FRICTION_DIR })[INBOX_PHASE];
  const shared = inbox().args({ cwd: repo, flumeDir: stateRoot() }).RECORDS!;
  const rendered = inbox().args({ cwd: tree, flumeDir: stateRoot() }).RECORDS!;

  expect({
    // Non-vacuity, on both roots: the shared disk really holds both records —
    // a tick whose tree *is* the primary checkout is handed them — and the
    // worktree really holds the committed one, so neither arm below is over
    // an empty queue.
    sharedUncommitted: shared.includes(uncommitted),
    sharedCarried: shared.includes(sharedCarried),
    treeCarried: rendered.includes(treeCarried),
    treeCarriedBody: rendered.includes("The finding the committed tree holds."),
    // The record the drain's commit could not remove is not in its window ...
    treeUncommitted: rendered.includes(uncommitted),
    // ... nor is the primary checkout's copy of the one it can, which is what
    // says the listing was drawn from the tree and not filtered on the shared
    // root.
    treeSharedPath: rendered.includes(sharedCarried),
    // ... while the gitignored channel is read from the shared root as
    // before, because no checkout carries a copy of it to read.
    treeFriction: rendered.includes(note),
  }).toEqual({
    sharedUncommitted: true,
    sharedCarried: true,
    treeCarried: true,
    treeCarriedBody: true,
    treeUncommitted: false,
    treeSharedPath: false,
    treeFriction: true,
  });
});

/**
 * The wake's record leg fails open — a tip it could not list wakes the drain
 * rather than skipping it (`recordsPending`, `harness/records.ts`) — and the
 * render reads the tick's own checkout, which is a different tree. So the
 * checkout render cannot be that arm's bound: it lists happily while the tip
 * does not, and the tick the failure woke would be handed a block reading as
 * a drained queue, every tick, forever.
 *
 * The unreadable tip here is an **unborn HEAD**, which is the shape a real
 * one takes: `ls-tree HEAD` exits 128 in a repository with no commit yet, and
 * the record sitting on the shared disk is one the checkout lists without
 * trouble. Committing it is the control — the same window, the same disk, the
 * one fact flipped — so the refusal below is the tip's doing and not this
 * fixture's (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
it("a tip record listing the wake could not read reaches the inbox slice as a rendered refusal", () => {
  const rel = "inbox/2026-09-25-a-finding.md";
  const path = writeRecord(rel, "# A finding\n\nLeft for the drain.\n");
  const ctx = { cwd: repo, flumeDir: stateRoot() };
  const inbox = (): PlanSliceWindow => windows()[INBOX_PHASE];

  // git's own sentence about the listing the wake makes, read rather than
  // written by hand, so the assertion is that git's text reached the refusal.
  let said = "";
  try {
    git("ls-tree", "--name-only", "-z", "HEAD", "--", `${STATE_ROOT_REL}/inbox/`);
  } catch (err) {
    said = err instanceof Error ? err.message : String(err);
  }
  const fatal =
    said.split("\n").find((line) => line.startsWith("fatal:")) ?? "";
  // Vacuity guard: a tip git listed happily would leave every assertion below
  // standing over a wake that never failed open.
  expect(fatal).not.toBe("");

  const unborn = inbox();
  const window = unborn.args(ctx).RECORDS!;

  expect({
    // The arm under test: the wake reports live over the listing it could not
    // make ...
    live: unborn.live({ flumeDir: stateRoot(), pickable: false }),
    // ... and the tick it woke is handed the refusal, in the shape an
    // unreadable cursor range already renders, carrying git's own text.
    refused: window.includes("REFUSE:"),
    saidWhatFailed: window.includes(fatal),
    stoodDown: window.includes("Route nothing and delete no record this tick"),
    // Nothing of the checkout's own queue past the refusal: the record the
    // shared disk holds is exactly what a block rendered over an unread tip
    // would show, and showing it is the tick acting on a listing that failed.
    leaked: window.includes(path),
  }).toEqual({
    live: true,
    refused: true,
    saidWhatFailed: true,
    stoodDown: true,
    leaked: false,
  });

  // The control: the one fact flipped. The tip now holds the same record, the
  // same window renders it, and no refusal is in it.
  git("add", "-A");
  git("commit", "-q", "-m", "inbox: a finding");
  expect(tipHolds(rel)).toBe(true);
  const listed = inbox().args(ctx).RECORDS!;
  // The listing whole: the one record, and so no refusal — a window that
  // refused writes no head at all.
  expect(recordHeads(listed)).toEqual([path]);
  expect(listed).toContain("Left for the drain.");
});

/**
 * The record block reads two trees, and the tip listing above is no bound on
 * the second one: a tip that lists happily says nothing about a record
 * directory obstructed in the worktree the tick was provisioned in. Unbounded,
 * that read leaves the window as a throw — which the engine does catch, into a
 * `render-refused` record whose readers are this slice's own next tick, so the
 * tick that was woken to route the queue is lost and no drain is ever told
 * (`windowRefusal`, `harness/sliceWindow.ts`).
 *
 * Denied structurally — a plain file where the checkout's inbox queue belongs
 * — because that denies on every host where a permission bit denies on one of
 * them (`.claude/rules/platform-facts.md`, *`chmod` denies nothing on win32*).
 * The tip carries a real record throughout, so the listing the window makes
 * first is over a populated queue and the refusal is the checkout's doing.
 */
it("the inbox window refuses when the checkout's record queue cannot be listed", () => {
  const rel = "plan/notes/A-NOTE.md";
  commitRecord(rel, "# A note\n\nLeft for the drain.\n");
  expect(tipHolds(rel)).toBe(true);

  const tree = join(stateRoot(), "worktrees", "tick");
  git("worktree", "add", "--detach", "-q", tree, "HEAD");
  const ctx = { cwd: tree, flumeDir: stateRoot() };
  const inbox = (): PlanSliceWindow => windows()[INBOX_PHASE];
  const treeRoot = join(tree, STATE_ROOT_REL);
  const carried = join(treeRoot, "plan", "notes", "A-NOTE.md");
  const obstruction = join(treeRoot, "inbox");

  // The window's own reader over the window's own tree, so what the refusal
  // carries is the text the failing read produced rather than a sentence
  // written by hand here (`.claude/rules/engineering.md`, *A seam gate reads
  // what the real writer wrote*).
  const checkout = (): ReturnType<typeof listRecords> =>
    listRecords(checkoutRecords(treeRoot));

  // Vacuity: the checkout lists the committed record before the obstruction
  // stands, so there is a queue for the refusal to be withholding.
  const before = checkout();
  expect("files" in before ? [...before.files] : []).toEqual([carried]);

  writeFileSync(obstruction, "not a directory\n");
  const failed = checkout();
  const said = "failure" in failed ? failed.failure : "";
  // Vacuity: a checkout that listed happily would leave every assertion below
  // standing over a read that never failed.
  expect(said).not.toBe("");

  const window = inbox().args(ctx).RECORDS!;
  expect({
    refused: window.includes("REFUSE:"),
    saidWhatFailed: window.includes(said),
    stoodDown: window.includes("Route nothing and delete no record this tick"),
    // Nothing of the queue past the refusal: the note this checkout does hold
    // is exactly what a block rendered over an unread queue would show, and
    // showing it is the tick acting on a listing that failed.
    leaked: window.includes("Left for the drain."),
  }).toEqual({
    refused: true,
    saidWhatFailed: true,
    stoodDown: true,
    leaked: false,
  });

  // The control: the one fact flipped — the obstruction replaced by the
  // directory it was standing in the way of.
  rmSync(obstruction);
  mkdirSync(obstruction);
  const listed = inbox().args(ctx).RECORDS!;
  // The listing whole: the checkout's one record, and so no refusal — a
  // window that refused writes no head at all.
  expect(recordHeads(listed)).toEqual([carried]);
  expect(listed).toContain("Left for the drain.");
});

/**
 * The same defect one reader further in: both listings succeed, and the bytes
 * of a record they named do not come back. A tick handed the queue without it
 * would route what it could read and delete what it routed, leaving the
 * unreadable record standing with nothing said about it.
 *
 * Denied structurally again — a **directory** carrying the record extension,
 * which every listing names as a record and no host will hand back as bytes
 * (`.claude/rules/platform-facts.md`, *`chmod` denies nothing on win32*).
 */
it("the inbox window refuses when a listed record cannot be read", () => {
  commitRecord(
    "inbox/2026-09-25-a-finding.md",
    "# A finding\n\nLeft for the drain.\n",
  );
  const tree = join(stateRoot(), "worktrees", "tick");
  git("worktree", "add", "--detach", "-q", tree, "HEAD");
  const ctx = { cwd: tree, flumeDir: stateRoot() };
  const inbox = (): PlanSliceWindow => windows()[INBOX_PHASE];
  const treeRoot = join(tree, STATE_ROOT_REL);
  const unreadable = join(treeRoot, "plan", "notes", "A-NOTE.md");
  mkdirSync(unreadable, { recursive: true });

  // Vacuity: the checkout's listing really names it, so what refuses below is
  // the read and not a listing that skipped its subject.
  const listing = listRecords(checkoutRecords(treeRoot));
  expect("files" in listing ? [...listing.files] : []).toContain(unreadable);

  // The read the render makes, at the spelling it makes it at, so the refusal
  // is asserted to carry the failing reader's own words.
  let said = "";
  try {
    readFileSync(namespacedJoin(unreadable));
  } catch (err) {
    said = err instanceof Error ? err.message : String(err);
  }
  expect(said).not.toBe("");

  const window = inbox().args(ctx).RECORDS!;
  expect({
    refused: window.includes("REFUSE:"),
    saidWhatFailed: window.includes(said),
    stoodDown: window.includes("Route nothing and delete no record this tick"),
    // The record read before the failing one is not rendered either: a block
    // half-composed over a queue that would not read is the drain routing
    // what it happened to reach.
    leaked: window.includes("Left for the drain."),
  }).toEqual({
    refused: true,
    saidWhatFailed: true,
    stoodDown: true,
    leaked: false,
  });

  // The control: the one fact flipped — the same listed path, now a record
  // with bytes in it.
  rmSync(unreadable, { recursive: true });
  writeFileSync(unreadable, "# A note\n\nThe note the drain can read.\n");
  const listed = inbox().args(ctx).RECORDS!;
  // The listing whole: the record the failing read stood in front of and the
  // note that now reads, in the order the queue names its directories — and so
  // no refusal, which writes no head at all.
  expect(recordHeads(listed)).toEqual([
    join(treeRoot, "inbox", "2026-09-25-a-finding.md"),
    unreadable,
  ]);
  expect(listed).toContain("The note the drain can read.");
  expect(listed).toContain("Left for the drain.");
});

/**
 * The slug is what keys a record, so a tag carrying anything outside the key's
 * alphabet is filed under text it does not itself spell. Both arms run over
 * one such tag, and the map is keyed by the engine's own `entryAttemptKey`
 * (`src/priorAttempts.ts`) rather than by a spelling of this test's hand, so
 * what the window reaches for is read against what the store's walk files
 * under (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 */
it("the inbox slice's standing refusals key a tag slugify rewrites the way the engine's own entry-attempt key does", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  // A tag `slugify` rewrites: uppercase, a space and a slash all leave the
  // key's alphabet, so the written identity is not the tag's own text.
  const tag = "HARNESS SLICE/WINDOWS";
  const pending = [entry(tag)];
  const slugged = record(tag, "clean-exit");
  const live = (key: string, rec: PriorAttempt): boolean =>
    inbox.live({
      flumeDir: stateRoot(),
      pickable: true,
      pending,
      priorAttempts: new Map([[key, rec]]),
    });

  expect({
    // Vacuity: the engine's key really did rewrite the tag, so the arms
    // below are about the slug and not about a tag already in the alphabet.
    keyCarriesRawTag: entryAttemptKey(pending[0]!).includes(tag),
    slugged: live(entryAttemptKey(pending[0]!), slugged),
    // Control: the same record for the same queued entry, written and filed
    // under the tag's raw text instead of its slug — neither the identity
    // the engine stamps nor the key its walk files under.
    raw: live(`entry:${tag}`, { ...slugged, keyedAs: tag }),
  }).toEqual({ keyCarriesRawTag: false, slugged: true, raw: false });
});

/**
 * A phase named `build` and a tag slugged `build` share one identity — the
 * window's only discriminator is the record's own stated `key` field, never
 * that text. Both arms below are written over that one colliding identity, so
 * the verdicts differ by the keyspace and nothing else.
 */
it("the inbox window ignores a phase-keyed prior-attempt record whose key matches a queued entry's slug", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  // A queued tag that slugs to a phase name the engine also keys records by.
  const pending = [entry("BUILD")];
  const entryKeyed = record("BUILD", "not-shipped");
  const phaseKeyed = record("build", "not-shipped", "phase");

  const live = (rec: PriorAttempt): boolean =>
    inbox.live({
      flumeDir: stateRoot(),
      pickable: true,
      pending,
      priorAttempts: new Map([[`${rec.key}:${rec.keyedAs}`, rec]]),
    });

  expect({
    // Vacuity guard: the phase-keyed record is judged against a populated
    // queue it genuinely collides with, so `false` below is the keyspace's
    // doing rather than a stem the queue never carried.
    collides: phaseKeyed.keyedAs === slugify(pending[0]!.tag),
    sameStem: phaseKeyed.keyedAs === entryKeyed.keyedAs,
    // Control: the same stem, the same mode, in the queue's own keyspace.
    entryKeyed: live(entryKeyed),
    phaseKeyed: live(phaseKeyed),
  }).toEqual({
    collides: true,
    sameStem: true,
    entryKeyed: true,
    phaseKeyed: false,
  });
});

/**
 * The same question — "is this refusal only a plan slice's to resolve" —
 * asked on the **two surfaces** that carry it, by one reader: this window.
 * It is consulted at `shouldRun` off a `TickContext`, and again off the
 * window the default handoff builds from the `TickResult` that follows, and
 * both real paths run here. No table is restated by the test, and none is
 * restated by the handoff either.
 *
 * One reader is the property under test. The handoff used to answer this for
 * itself — first from the tick's own `noCommit` and `entries[].mergeOutcome`,
 * then from a second call to the same classifier behind a build-phase guard —
 * so the two surfaces agreed only while a hand kept them in step. Handed the
 * queue and the store on its window, the agreement is structural: the only
 * way the inbox wakes on one surface and not the other is a fact the handoff
 * failed to carry, which is what the equality below is about.
 */
it("the inbox window and the build handoff agree on every prior-attempt mode", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const tag = "HARNESS-STANDING-REFUSAL";
  const pending = [entry(tag)];

  /** The queue and the store a tick reports, with one record of `mode` in it. */
  const facts = (
    mode: PriorAttemptMode,
  ): { pending: PendingEntry[]; priorAttempts: Map<string, PriorAttempt> } => {
    const rec = record(tag, mode);
    return { pending, priorAttempts: new Map([[`${rec.key}:${rec.keyedAs}`, rec]]) };
  };

  /** Whether the inbox window opens over one standing record of this mode. */
  const windowSays = (mode: PriorAttemptMode): boolean =>
    inbox.live({ flumeDir: stateRoot(), pickable: true, ...facts(mode) });

  // The real windows, so the handoff's side of this agreement is the very
  // window the `shouldRun` side asks — the only thing left between them is
  // whether the handoff hands it the pair it reads.
  const handoff = defaultHandoff(
    planSliceWindows({
      declaration: declaration(),
      repoRoot: repo,
      stateRootRel: STATE_ROOT_REL,
    }),
    // The package's own tip read, composed as the chain factory composes it
    // (`harness/chain.ts`): this fixture's inbox queue is empty, so build
    // stays the live alternative every case below reads it as.
    () => inboxPending(tipRecords(repo, STATE_ROOT_REL)),
  );

  /** One build tick reporting that same store, with the same queue behind it. */
  const reported = (mode: PriorAttemptMode): TickResult => {
    const { pending: queue, priorAttempts } = facts(mode);
    return {
      phaseName: BUILD_PHASE,
      committed: true,
      gateResults: [],
      pendingAfter: queue,
      // Build is a live alternative throughout, so "inbox" is a routing
      // decision rather than the only phase left to name.
      pickableAfter: queue,
      priorAttempts,
      flumeDir: stateRoot(),
      configDir: stateRoot(),
      shippedTags: [],
      revertedTags: [],
    };
  };

  const verdicts = PRIOR_ATTEMPT_MODES.map((mode) => ({
    mode,
    window: windowSays(mode),
    handoff: handoff(reported(mode)).includes(INBOX_PHASE),
  }));

  // Vacuity: every mode the engine mints is judged, and both verdicts occur
  // on both sides — an agreement over one constant answer proves nothing.
  expect(verdicts.length).toBe(PRIOR_ATTEMPT_MODES.length);
  expect(verdicts.length).toBeGreaterThan(0);
  expect(verdicts.some((v) => v.window)).toBe(true);
  expect(verdicts.some((v) => !v.window)).toBe(true);
  expect(verdicts.some((v) => v.handoff)).toBe(true);
  expect(verdicts.some((v) => !v.handoff)).toBe(true);

  expect(verdicts.map((v) => [v.mode, v.window])).toEqual(
    verdicts.map((v) => [v.mode, v.handoff]),
  );
  expect(
    verdicts
      .filter((v) => v.window)
      .map((v) => v.mode)
      .sort(),
  ).toEqual(["clean-exit", "not-shipped"]);
});

it("a standing tip-moved prior-attempt record leaves the inbox window shut", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const tag = "HARNESS-TIP-MOVED";
  const pending = [entry(tag)];
  const moved = record(tag, "tip-moved");

  const live = (rec: PriorAttempt): boolean =>
    inbox.live({
      flumeDir: stateRoot(),
      pickable: true,
      pending,
      priorAttempts: new Map([[`${rec.key}:${rec.keyedAs}`, rec]]),
    });

  expect({
    // Vacuity: nothing waits in the record queue, so the refusal leg is the
    // window's only possible opener here.
    noRecords: inbox.live({ flumeDir: stateRoot(), pickable: true }),
    // ... and the record reaches that leg: it is entry-keyed to a tag the
    // queue still carries, so `false` below is the fate's doing.
    keyedToLiveEntry:
      moved.key === "entry" && slugify(pending[0]!.tag) === moved.keyedAs,
    tipMoved: live(moved),
    // Control: the same fixture with the one fate changed opens the window.
    parked: live(record(tag, "not-shipped")),
  }).toEqual({
    noRecords: false,
    keyedToLiveEntry: true,
    tipMoved: false,
    parked: true,
  });
});

it("a standing render-refused prior-attempt record leaves the inbox window shut", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const tag = "HARNESS-RENDER-REFUSED";
  const pending = [entry(tag)];
  // A prompt whose spans and hooks did not resolve: no agent ran, so nothing
  // was decided about the entry and no producer was asked for anything. The
  // section's enumeration of what a producer resolves does not name it
  // (`spec/harness.md`, *The default `handoff`*), and the drain woken over one
  // would have nothing to file — while the entry is handed to the next build
  // wave regardless, because the per-entry refusal reads the same table.
  const refused = record(tag, "render-refused");

  const live = (rec: PriorAttempt): boolean =>
    inbox.live({
      flumeDir: stateRoot(),
      pickable: true,
      pending,
      priorAttempts: new Map([[`${rec.key}:${rec.keyedAs}`, rec]]),
    });

  expect({
    // Vacuity: nothing waits in the record queue, so the refusal leg is the
    // window's only possible opener here.
    noRecords: inbox.live({ flumeDir: stateRoot(), pickable: true }),
    // ... and the record reaches that leg: it is entry-keyed to a tag the
    // queue still carries, so `false` below is the mode's doing.
    keyedToLiveEntry:
      refused.key === "entry" && slugify(pending[0]!.tag) === refused.keyedAs,
    renderRefused: live(refused),
    // Control: the same fixture with the one mode changed opens the window.
    parked: live(record(tag, "not-shipped")),
  }).toEqual({
    noRecords: false,
    keyedToLiveEntry: true,
    renderRefused: false,
    parked: true,
  });
});

/**
 * The same question — "is this standing record a refusal a producer resolves"
 * — asked on the **two surfaces that act on it**: the window that wakes the
 * drain (`inboxWindow.ts`), and the per-entry refusal that holds the entry
 * back from the next build wave until that drain answers
 * (`defaultRefusesEntry`, `harness/handoff.ts`).
 *
 * Both real readers run here over one record per mode, and **neither calls the
 * other** — which is what the file's sibling agreement case above cannot say,
 * since the handoff it compares the window against is handed that very window.
 * The only thing that can make these two answer alike over the engine's whole
 * roster is the one table they share (`harness/standingRefusal.ts`). They were
 * two tables that disagreed on `render-refused`: one record woke the drain with
 * nothing to file and was handed straight back to the wave that produced it.
 */
it("the inbox window and the per-entry build refusal agree on every prior-attempt mode", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const queued = entry("HARNESS-BOTH-SURFACES");
  const pending = [queued];

  /**
   * One standing record of `mode`, keyed as the engine keys one and stamped
   * with the declaration the queue now carries — the key the classification
   * compares, read off the engine's own derivation rather than spelled here.
   */
  const standing = (mode: PriorAttemptMode): PriorAttempt =>
    record(queued.tag, mode);

  /** Whether the real inbox window opens over that one record. */
  const wakesTheDrain = (rec: PriorAttempt): boolean =>
    inbox.live({
      flumeDir: stateRoot(),
      pickable: true,
      pending,
      priorAttempts: new Map([[`${rec.key}:${rec.keyedAs}`, rec]]),
    });

  // The real refusal, bound over the state root the chain factory binds it
  // over, against the context the engine composes at selection
  // (`bindEntryRefusal`, `src/selection.ts`).
  const refuses = defaultRefusesEntry(STATE_ROOT_REL);
  const wallsTheEntry = (rec: PriorAttempt): boolean => {
    const ctx: EntryRefusalContext = {
      entry: queued,
      priorAttempt: rec,
      headSha: "0".repeat(40),
      declaredAs: entryDeclaredKey(queued),
    };
    return refuses(ctx);
  };

  const verdicts = PRIOR_ATTEMPT_MODES.map((mode) => {
    const rec = standing(mode);
    return { mode, drain: wakesTheDrain(rec), wall: wallsTheEntry(rec) };
  });

  // Vacuity: every mode the engine mints is judged, the fixture's records
  // really do reach both legs — entry-keyed to a tag the queue carries, and
  // standing against the declaration the refusal compares — and both verdicts
  // occur on both sides, since an agreement over one constant answer proves
  // nothing.
  const sample = standing("clean-exit");
  expect(verdicts.length).toBe(PRIOR_ATTEMPT_MODES.length);
  expect(verdicts.length).toBeGreaterThan(0);
  expect(sample.keyedAs).toBe(slugify(queued.tag));
  expect(sample.declaredAs).toBe(entryDeclaredKey(queued));
  expect(inbox.live({ flumeDir: stateRoot(), pickable: true })).toBe(false);
  expect(verdicts.some((v) => v.drain)).toBe(true);
  expect(verdicts.some((v) => !v.drain)).toBe(true);
  expect(verdicts.some((v) => v.wall)).toBe(true);
  expect(verdicts.some((v) => !v.wall)).toBe(true);

  expect(verdicts.map((v) => [v.mode, v.drain])).toEqual(
    verdicts.map((v) => [v.mode, v.wall]),
  );

  // And the set the two share is the section's own enumeration, rather than
  // whatever pair happens to agree (`spec/harness.md`, *The default
  // `handoff`*).
  expect(
    verdicts
      .filter((v) => v.wall)
      .map((v) => v.mode)
      .sort(),
  ).toEqual(["clean-exit", "not-shipped"]);
});

/**
 * The **reconciliation** those two surfaces are waiting for, read on both.
 *
 * A standing refusal keys on the entry as declared and lifts when a producer
 * answers it — a rewrite hashes to a new key, a drop takes the record with the
 * entry (`spec/harness.md`, *The phases*). Asked on the wall alone, the wake
 * leg had only the tag slug to key on, so a rewritten entry lifted the wall
 * and left the drain woken: every tick from then on ran the slice over a
 * record with nothing left to reconcile, which is the run-and-file-nothing the
 * cited section refuses.
 *
 * The pair below is one record and one entry, with the declaration the only
 * fact that moves between them — so each case is the other's control, and
 * both real readers answer in each.
 */

/** The entry both cases are about, as a producer first declared it. */
const RECONCILED_TAG = "HARNESS-RECONCILED-SINCE";

/**
 * The same entry after a producer re-scoped it — the answer the refusal was
 * waiting for, which re-keys the declaration without touching the tag.
 */
const reconciledRewrite = (): PendingEntry => ({
  ...entry(RECONCILED_TAG),
  summary: "re-scoped: the fence the first attempt asked for",
});

/**
 * What the two surfaces say about one standing record against one queued
 * declaration: the real inbox window's liveness leg, and the real per-entry
 * refusal bound over the state root the chain factory binds it over, driven
 * through the context the engine composes at selection (`bindEntryRefusal`,
 * `src/selection.ts`).
 */
function reconciliationVerdicts(queued: PendingEntry, rec: PriorAttempt) {
  const inbox = windows()[INBOX_PHASE];
  return {
    drain: inbox.live({
      flumeDir: stateRoot(),
      pickable: true,
      pending: [queued],
      priorAttempts: new Map([[entryAttemptKey(queued), rec]]),
    }),
    wall: defaultRefusesEntry(STATE_ROOT_REL)({
      entry: queued,
      priorAttempt: rec,
      headSha: "0".repeat(40),
      declaredAs: entryDeclaredKey(queued),
    }),
  };
}

it("the inbox slice's window is not live over a standing record whose entry has been rewritten since", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const declared = entry(RECONCILED_TAG);
  const rewritten = reconciledRewrite();
  const walled = record(RECONCILED_TAG, "clean-exit");

  // Vacuity: the rewrite really re-keyed the entry while leaving the tag —
  // and so the key the walk looks a record up under — alone, and the record
  // really does stand against the declaration it was written for. So the
  // verdicts below are the rewrite's doing, and not a record the walk never
  // reached.
  expect(entryDeclaredKey(rewritten)).not.toBe(entryDeclaredKey(declared));
  expect(entryAttemptKey(rewritten)).toBe(entryAttemptKey(declared));
  expect(walled.declaredAs).toBe(entryDeclaredKey(declared));

  // Nothing left for the drain to reconcile, and nothing left holding the
  // entry back: one classification, so both lift together.
  expect(reconciliationVerdicts(rewritten, walled)).toEqual({
    drain: false,
    wall: false,
  });
});

it("a standing record whose entry is unchanged still makes the inbox slice live", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const declared = entry(RECONCILED_TAG);
  const walled = record(RECONCILED_TAG, "clean-exit");

  // Vacuity: the record is entry-keyed to the tag the queue carries and
  // stands against the declaration it carries, so it reaches both readers —
  // and the window has no other leg open in this fixture, so "live" below is
  // the refusal's doing and not a record queue or a friction note.
  expect(walled.declaredAs).toBe(entryDeclaredKey(declared));
  expect(
    windows()[INBOX_PHASE].live({ flumeDir: stateRoot(), pickable: true }),
  ).toBe(false);

  // The producer has not answered: the drain is owed the record and build is
  // held off the entry until it does.
  expect(reconciliationVerdicts(declared, walled)).toEqual({
    drain: true,
    wall: true,
  });
});

it("a rendered window names the sha its cursor may advance to and defers the commits past its budget", () => {
  const base = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  writeState();

  const first = commit({ "spec/loop.md": body("first", 20) }, "spec: first");
  const second = commit({ "spec/loop.md": body("second", 20) }, "spec: second");

  // A budget smaller than either diff: the first commit renders whatever its
  // size, and the second is deferred to the next tick.
  const rendered = windows({}, 5)["plan-derive"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SPEC_WINDOW;

  expect(rendered).toContain(`=== 2 commit(s) in the spec locus since ${base}`);
  expect(rendered).toContain(
    `=== rendered 1 commit(s) in full; \`derivedThrough\` may advance to ${first} ===`,
  );
  expect(rendered).toContain(
    "=== 1 commit(s) beyond this tick's budget re-appear next tick: ===",
  );
  // The deferred commit's identity, and only its identity: the block that
  // defers it names it and nothing else, and the additions the window did
  // render are the first commit's own, whole — so any line of the deferred
  // diff reaching the render reds the total it belongs to rather than
  // depending on which line this fixture happened to name.
  expect(deferredCommits(rendered)).toEqual([`${second} spec: second`]);
  expect(addedLines(rendered)).toEqual(
    Array.from({ length: 20 }, (_, i) => `+first line ${i}`),
  );
});

/**
 * The same `may advance to` line over a window whose locus commit came in on
 * a branch that forked **behind** the cursor. That commit is in the window
 * and is no step forward from it: the slice-state gate judges every declared
 * cursor as a descendant of the value the tick read (`spec/harness.md`, *The
 * gates the discipline needs*), so a window naming it reverts the tick that
 * obeyed it — the same window, the same revert, every tick, with the slice's
 * whole output lost on each one.
 *
 * The merge is the commit on the cursor's own line that carries the work, so
 * it is the sha the window names. Both legs are asked of the engine's own
 * probe ({@link stepsForward}), so the case is judged by the check that
 * refused.
 */
it("a derive window whose locus commit came in on a merged side branch names an advance on the cursor's own line", async () => {
  commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");

  git("checkout", "-q", "-b", "side");
  const side = commit({ "spec/loop.md": body("side", 4) }, "spec: on the side");

  git("checkout", "-q", "main");
  const cursor = commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  git("merge", "--no-ff", "-q", "-m", "merge: the side branch", "side");
  const merge = git("rev-parse", "HEAD").trim();

  const rendered = windows()["plan-derive"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SPEC_WINDOW;

  // Vacuity: the locus commit this window renders really is off the cursor's
  // own line — a fixture whose spec change descended from the cursor would be
  // the linear case above wearing a merge — and the window really did render
  // it, so there is work for the advance to be naming.
  expect(await stepsForward(cursor, side)).toBe(false);
  expect(addedLines(rendered)).toEqual(
    Array.from({ length: 4 }, (_, i) => `+side line ${i}`),
  );

  // The sha the window names is the merge that carried that commit onto the
  // line, and the gate's own check accepts it.
  expect(advanceNamed(rendered)).toEqual([merge]);
  expect(await stepsForward(cursor, merge)).toBe(true);
});

/**
 * The window one step further out: a cursor the tip's own history has
 * abandoned. It resolves to a commit, so the unresolved-cursor leg beside it
 * says nothing, and no commit the tip reaches descends from it — so no sha in
 * the window is a step forward and there is nothing to name. Named off the
 * rendered commits, the window pointed at one anyway, and the tick that
 * obeyed it was reverted (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
it("a derive window whose cursor is on no line the tip reaches refuses rather than naming an advance", async () => {
  const base = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");

  git("checkout", "-q", "-b", "abandoned");
  const orphan = commit(
    { "spec/loop.md": body("orphan", 4) },
    "spec: on a branch the tip abandoned",
  );

  git("checkout", "-q", "main");
  const tip = commit({ "spec/loop.md": body("trunk", 4) }, "spec: on the trunk");
  writeState({ derivedThrough: orphan });

  const ctx = { cwd: repo, flumeDir: stateRoot() };
  const window = windows()["plan-derive"].args(ctx).SPEC_WINDOW!;

  // Vacuity: the cursor is a commit this tree holds, so what refuses below is
  // the line and not the cursor that names nothing; and nothing the tip
  // reaches descends from it, so no advance exists to be withheld.
  expect(git("rev-parse", "--verify", "-q", `${orphan}^{commit}`).trim()).toBe(
    orphan,
  );
  expect(await stepsForward(orphan, tip)).toBe(false);

  expect({
    refused: window.startsWith(REFUSAL_LEAD),
    said: window.includes("no commit this tick's tip reaches descends from"),
    stoodDown: window.includes("Process nothing and advance no cursor"),
    advance: advanceNamed(window),
    // Nothing of the locus past the refusal: a diff rendered beside it is
    // material the tick cannot move its cursor through.
    diffed: addedLines(window),
  }).toEqual({
    refused: true,
    said: true,
    stoodDown: true,
    advance: undefined,
    diffed: [],
  });

  // The control: the one fact flipped — the same tree and the same window,
  // with the cursor on a line the tip reaches.
  writeState({ derivedThrough: base });
  const onLine = windows()["plan-derive"].args(ctx).SPEC_WINDOW;
  expect(advanceNamed(onLine)).toEqual([tip]);
  expect(await stepsForward(base, tip)).toBe(true);
});

/**
 * What that refusal sends the tick to write. Every value on the tip's own
 * history fails the slice-state gate's forward leg against an abandoned
 * cursor, so a refusal asking only for "a commit on the tip's own history"
 * names a repair the gate reverts the tick for taking — the same window, the
 * same revert, every tick. The gate gives that leg way to a bound instead,
 * and the bound is one sha: the merge-base of the abandoned value and the
 * tip, the last commit both histories hold (`spec/harness.md`, *The gates the
 * discipline needs*).
 */
it("the off-line cursor refusal names the merge-base of the abandoned cursor and the tip as the repair", async () => {
  const shared = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");

  git("checkout", "-q", "-b", "abandoned");
  const orphan = commit(
    { "spec/loop.md": body("orphan", 4) },
    "spec: on a branch the tip abandoned",
  );

  git("checkout", "-q", "main");
  commit({ "spec/loop.md": body("trunk", 4) }, "spec: on the trunk");
  const tip = commit({ "spec/chain.md": body("chain", 2) }, "spec: one more");
  writeState({ derivedThrough: orphan });

  const ctx = { cwd: repo, flumeDir: stateRoot() };
  const window = windows()["plan-derive"].args(ctx).SPEC_WINDOW!;

  // Vacuity: the cursor is abandoned, the sha the refusal must name is git's
  // own merge-base, and it is behind the tip rather than either end — so the
  // repair below is a value this fixture could get wrong.
  expect(await stepsForward(orphan, tip)).toBe(false);
  expect(git("merge-base", orphan, tip).trim()).toBe(shared);
  expect(shared).not.toBe(tip);
  // And it is a value the gate's own bound admits: on both lines at once.
  expect(await stepsForward(shared, tip)).toBe(true);
  expect(await stepsForward(shared, orphan)).toBe(true);

  expect(window.startsWith(REFUSAL_LEAD)).toBe(true);
  expect(window).toContain(
    `repair \`derivedThrough\` in ${planStatePath(stateRoot(), "plan-derive")} ` +
      `to ${shared} — the merge-base of that value and this tick's tip`,
  );
  // The whole of the shas it names: the cursor that was abandoned and the one
  // value to write, so no commit of the window reads as a second candidate.
  expect(shasNamed(window)).toEqual([orphan, shared]);

  // The control: the one fact flipped — the same tree and the same window,
  // with the cursor on the line, which names an advance and asks no repair.
  writeState({ derivedThrough: shared });
  const onLine = windows()["plan-derive"].args(ctx).SPEC_WINDOW;
  expect(advanceNamed(onLine)).toEqual([tip]);
  expect(onLine).not.toContain("the merge-base of");
});

/**
 * The one cursor no repair reaches: a value from a history that shares no
 * commit with the tip at all. Nothing is an ancestor of two unrelated roots,
 * so every sha a tick could write fails the gate's bound as surely as the
 * forward leg — the file is an operator's to set, and the refusal says so
 * rather than naming a repair the next tick is reverted for taking
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
it("the off-line cursor refusal over a history sharing no merge-base with the tip says an operator must set the cursor", async () => {
  commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");

  git("checkout", "-q", "--orphan", "unrelated");
  git("rm", "-q", "-rf", ".");
  const unrelated = commit(
    { "spec/loop.md": "# Loop, from another root\n" },
    "spec: a root of its own",
  );

  git("checkout", "-q", "main");
  const tip = commit({ "spec/loop.md": body("trunk", 4) }, "spec: on the trunk");
  writeState({ derivedThrough: unrelated });

  const ctx = { cwd: repo, flumeDir: stateRoot() };
  const window = windows()["plan-derive"].args(ctx).SPEC_WINDOW!;

  // Vacuity: git itself finds no base between the two, which is the fact the
  // sentence below rests on — and the cursor resolves, so what refuses is the
  // history and not a sha this tree does not hold.
  expect(() => git("merge-base", unrelated, tip)).toThrow();
  expect(git("rev-parse", "--verify", "-q", `${unrelated}^{commit}`).trim()).toBe(
    unrelated,
  );
  expect(await stepsForward(unrelated, tip)).toBe(false);

  expect(window.startsWith(REFUSAL_LEAD)).toBe(true);
  expect(window).toContain(
    "no value a tick could write is one the slice-state gate admits as a repair",
  );
  expect(window).toContain(
    `an operator must set \`derivedThrough\` in ` +
      `${planStatePath(stateRoot(), "plan-derive")} to a commit on the tip's ` +
      `own history`,
  );
  // No repair sha named, read as every sha the render carries: there is none
  // to name, so the cursor's own value is the only one in it.
  expect(shasNamed(window)).toEqual([unrelated]);

  // The control: the same window over a cursor sharing the tip's history
  // names a sha to write instead of an operator.
  writeState({ derivedThrough: git("rev-parse", "HEAD~1").trim() });
  const related = windows()["plan-derive"].args(ctx).SPEC_WINDOW;
  expect(advanceNamed(related)).toEqual([tip]);
  expect(related).not.toContain("an operator must set");
});

/**
 * A filename may not contain `*` on win32, so this fixture cannot exist
 * there. The title is the queue entry's own `pins[]` line, matched on the
 * full name.
 */
it.runIf(process.platform !== "win32")(
  "a window diff narrows by a path whose name carries a glob metacharacter",
  () => {
    const base = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
    writeState();

    // One commit, two paths: only the top-level `.md` is in the declared
    // locus, and the window narrows the diff to it by name. Read as a
    // pattern that name also selects the nested file, because git's default
    // pathspec `*` crosses `/` while the engine's own `matchesAny` does not.
    commit(
      {
        "spec/a*.md": "in the locus\n",
        "spec/aliens/x.md": "outside the locus\n",
      },
      "spec: a starred name and a nested neighbour",
    );

    const rendered = windows({ specLocus: ["spec/*.md"] })["plan-derive"].args({
      cwd: repo,
      flumeDir: stateRoot(),
    }).SPEC_WINDOW;

    // Vacuity pin: the window is populated, and it is populated *by* the
    // metacharacter path — not by some other commit in the range.
    expect(rendered).toContain(`=== 1 commit(s) in the spec locus since ${base}`);

    // The diff whole, on both halves the narrowing decides: the one path git
    // was handed, and the one line it added. The neighbour a pattern read
    // would have swept in is absent from each total, rather than from a needle
    // over a render that also pastes the commit's subject and its paths.
    expect(diffPaths(rendered)).toEqual(["spec/a*.md"]);
    expect(addedLines(rendered)).toEqual(["+in the locus"]);
  },
);

it("a window refuses a cursor sha that does not resolve in the tick's tree", () => {
  commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  const absent = "0123456789abcdef0123456789abcdef01234567";
  writeState({ derivedThrough: absent, sweptThrough: absent });
  const built = windows();
  const ctx = { cwd: repo, flumeDir: stateRoot() };

  const spec = built["plan-derive"].args(ctx).SPEC_WINDOW;
  const sweep = built["plan-sweep"].args(ctx).SWEEP_WINDOW;

  for (const [field, window] of [
    ["derivedThrough", spec],
    ["sweptThrough", sweep],
  ] as const) {
    expect(window).toContain(REFUSAL_LEAD);
    expect(window).toContain(absent);
    expect(window).toContain(`\`${field}\``);
    expect(window).toContain("advance no cursor this tick");
    // Nothing of the window itself leaks past the refusal: the render is that
    // one sentence whole (`windowRefusal`, `harness/sliceWindow.ts`), so no
    // commit roster, listing or diff stands beside it as material the tick may
    // act on.
    expect(renderedLines(window)).toHaveLength(1);
  }

  // An unreadable window wakes its slice rather than reporting empty — the
  // refusal above is what the woken tick is handed.
  expect(
    built["plan-derive"].live({ flumeDir: stateRoot(), pickable: false }),
  ).toBe(true);
});

/**
 * The sweep keeps two cursors in one file, and only one of them is the cursor
 * its window is drawn past. A `retiredThrough` naming no commit fails inside
 * the retired-claim diff, which reaches the window's own bound — so pre-fix
 * the tick was handed a refusal naming `sweptThrough`, and sent to rewrite
 * the one cursor that was correct (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 */
it("a retired-claim cursor that names no commit refuses naming retiredThrough rather than the stamp", () => {
  const stamp = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nA ratified claim.\n",
    },
    "build: a",
  );
  commit({ "spec/loop.md": "# Loop\n" }, "spec: retire the claim");
  const absent = "0123456789abcdef0123456789abcdef01234567";
  const ctx = { cwd: repo, flumeDir: stateRoot() };

  // The control: the same stamp with no retired-claim cursor beside it
  // renders the delta, so the refusal below is that one field's doing rather
  // than a stamp this fixture got wrong.
  writeState({ sweptThrough: stamp });
  const readable = windows()["plan-sweep"].args(ctx).SWEEP_WINDOW;
  // Read as the delta's own block, which a refusal renders none of — so the
  // cut is the control, with nothing left to say over the whole render.
  expect(retiredDelta(readable)).toContain("-A ratified claim.");

  writeState({ sweptThrough: stamp, retiredThrough: absent });
  const window = windows()["plan-sweep"].args(ctx).SWEEP_WINDOW;

  expect(window).toContain(REFUSAL_LEAD);
  expect(window).toContain(`\`retiredThrough\` is \`${absent}\``);
  expect(window).toContain("does not resolve to a commit");
  // The repair is the file that field lives in — this slice's own state.
  expect(window).toContain(planStatePath(stateRoot(), "plan-sweep"));
  expect(window).toContain("advance no cursor this tick");
  // The whole render is the refusal, and what it names are its totals: every
  // name it spells is the cursor that failed, and the only sha in it is that
  // cursor's own value. So the stamp that was correct is named neither as a
  // field to repair nor as a sha to doubt — by the whole of what the refusal
  // names, never by one spelling absent from it.
  expect(backtickedNames(window)).toEqual([
    "retiredThrough",
    absent,
    "retiredThrough",
  ]);
  expect(shasNamed(window)).toEqual([absent]);
});

it("a plan window over a tree git cannot read refuses as unreadable rather than as a cursor to repair", () => {
  // The cursor is this repository's own tip, so it is correct: the only thing
  // wrong below is the tree the window is drawn in. Pre-fix the cursor probe
  // folded git's "I cannot read this tree" into its "no such commit" answer,
  // and the tick was handed a refusal telling it to rewrite that correct sha.
  const base = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  writeState({ derivedThrough: base, sweptThrough: base });
  // Material for both windows past that cursor: one path in the spec locus
  // the derive window reads, one in the sweep domain.
  commit(
    { "spec/chain.md": "# Chain\n", "src/thing.ts": "export const x = 1;\n" },
    "spec: the chain",
  );

  const notATree = mkTempDirSync("flume-windows-unreadable-");

  // git's own sentence about that directory, read rather than written by
  // hand, so the assertion is that git's text reached the refusal.
  let said = "";
  try {
    gitOutSync(notATree, ["rev-parse", "--verify", "-q", `${base}^{commit}`]);
  } catch (err) {
    said = err instanceof Error ? err.message : String(err);
  }
  const fatal =
    said.split("\n").find((line) => line.startsWith("fatal:")) ?? "";
  // Vacuity guard: a directory git read happily would leave every assertion
  // below standing over a window that never failed.
  expect(fatal).not.toBe("");

  try {
    const built = windows();
    const legs = [
      ["derivedThrough", "plan-derive", "SPEC_WINDOW", "spec: the chain"],
      ["sweptThrough", "plan-sweep", "SWEEP_WINDOW", "src/thing.ts"],
    ] as const;

    for (const [field, slice, arg, material] of legs) {
      // The control: the same cursor in the tree it was stamped in renders
      // the window's material, so the refusal below is the tree's doing and
      // not a cursor this fixture got wrong. Material present is the whole
      // control — a refusal replaces the render rather than standing beside it
      // (`windowRefusal`, `harness/sliceWindow.ts`).
      const readable = built[slice].args({
        cwd: repo,
        flumeDir: stateRoot(),
      })[arg];
      expect(readable).toContain(material);

      const window = built[slice].args({
        cwd: notATree,
        flumeDir: stateRoot(),
      })[arg];
      expect(window).toContain(REFUSAL_LEAD);
      expect(window).toContain(`\`${field}\` window could not be read`);
      // git's own text, carried whole rather than classified.
      expect(window).toContain(fatal);
      // And the bound the unreadable refusal names: the cursor is untouched,
      // so the same range re-opens next tick.
      expect(window).toContain(
        "is untouched, so the window re-opens over the same range next tick",
      );
      // The arm this case exists to separate: the cursor-repair refusal,
      // whose cause clause is the one a correct cursor must never draw. Read
      // against that clause rather than against the whole render, so an
      // unrelated sentence elsewhere in the window cannot answer it.
      // `toContain` above has already refused an absent render, so the
      // fold to a string here cannot be hiding one.
      const text = String(window);
      const cause = text.slice(0, text.indexOf(", so this window"));
      expect(cause).not.toContain("does not resolve to a commit");
    }
  } finally {
    rmSync(notATree, { recursive: true, force: true });
  }
});

it("a window render refuses by name when git fails for a reason other than an unresolvable cursor", () => {
  commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  // No plan state is written, so both renders take the bootstrap leg — it
  // lists the tree and consults no cursor at all. The failure below is
  // therefore git's own, not the unresolvable-cursor refusal under a second
  // name.
  const notATree = mkTempDirSync("flume-windows-nogit-");

  // What git says about that directory, read here rather than written by
  // hand: the assertion below is then that git's sentence reached the
  // refusal, not that the test and the module agree on a phrasing.
  let said = "";
  try {
    gitOutSync(notATree, ["ls-files"]);
  } catch (err) {
    said = err instanceof Error ? err.message : String(err);
  }
  const fatal =
    said.split("\n").find((line) => line.startsWith("fatal:")) ?? "";
  // Vacuity guard: a fixture git happily read would pass every assertion
  // below against a window that never failed.
  expect(fatal).not.toBe("");

  try {
    const built = windows();
    const ctx = { cwd: notATree, flumeDir: stateRoot() };

    for (const [field, window] of [
      ["derivedThrough", built["plan-derive"].args(ctx).SPEC_WINDOW],
      ["sweptThrough", built["plan-sweep"].args(ctx).SWEEP_WINDOW],
    ] as const) {
      expect(window).toContain(REFUSAL_LEAD);
      expect(window).toContain(`\`${field}\``);
      expect(window).toContain("advance no cursor this tick");
      // The failure's own text, carried whole.
      expect(window).toContain(fatal);
      // Nothing of the window itself: the bootstrap listing this same call
      // renders over a readable tree is absent as a block, not as a phrase
      // some other sentence in the render might spell.
      expect(bootstrapCorpus(window, field)).toBeUndefined();
    }
  } finally {
    rmSync(notATree, { recursive: true, force: true });
  }
});

it("the sweep window carries the frontier paths, the posture pages the range touched, and the spec lines the window retired", () => {
  const base = commit(
    { "src/a.ts": "export const a = 1;\n", "spec/loop.md": "# Loop\n\nA ratified claim.\n" },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  commit({ "rules/posture.md": "# Posture\n\nA phrase.\n" }, "rules: a posture page");
  commit({ "spec/loop.md": "# Loop\n" }, "spec: retire the claim");
  commit({ "elsewhere/x.md": "untouched by the sweep\n" }, "chore: elsewhere");

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Two commits touched the frontier, and between them one domain path: the
  // header counts the commits, the listing names the paths.
  expect(rendered).toContain(
    `=== 1 sweep-domain path(s) touched since ${base}, by 2 commit(s) ===`,
  );
  // Exactly the domain path: nothing of the fixture's out-of-domain file,
  // nothing of the spec file, and no commit subject — the block is the
  // union, whole.
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);
  // The posture page is its own fact rather than one more frontier path: it
  // is the phrase delta, which arms every domain module at once.
  expect(posturePageHits(rendered)).toEqual(["rules/posture.md"]);
  expect(rendered).toContain("(retired-claim delta)");
  expect(retiredDelta(rendered)).toContain("-A ratified claim.");
});

/**
 * The frontier is a set, and a long rotation is where that matters: six
 * hundred commits over two hundred paths, rendered once per commit, is the
 * same listing paid for many times over on every tick of the rotation — for
 * subjects and shas no sweep tick reads (`spec/harness.md`, *The frontier is
 * read off git*).
 */
it("the sweep window names each frontier path once across the range, never once per commit that touched it", () => {
  const base = commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  // One path touched by four commits past the cursor, beside a second path
  // touched once — so the listing is a union and not a deduplicated singleton.
  for (const n of [2, 3, 4, 5]) {
    commit({ "src/a.ts": `export const a = ${n};\n` }, `build: bump a to ${n}`);
  }
  commit({ "src/b.ts": "export const b = 1;\n" }, "build: b");

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Five commits, two paths: the count of commits is a fact the header
  // carries, never the height of the listing under it.
  expect(rendered).toContain(
    `=== 2 sweep-domain path(s) touched since ${base}, by 5 commit(s) ===`,
  );
  expect(frontierPaths(rendered)).toEqual(["src/a.ts", "src/b.ts"]);
});

/**
 * A merge commit on the checked-out branch: `files` committed on a branch off
 * `base`, merged back with `--no-ff`, and `resolved` — when given — written
 * into the merge's own tree before it commits.
 *
 * Writing into the merge itself is the only way a path can differ from
 * *every* parent, which is the one thing git's default merge listing does not
 * report and the two cases below are about. Disjoint files across the two
 * legs, so the merge that resolves nothing really resolves nothing rather
 * than being a conflict the fixture happened to settle.
 */
function mergeBranch(
  name: string,
  base: string,
  files: Record<string, string>,
  resolved: Record<string, string> = {},
): string {
  const trunk = git("rev-parse", "--abbrev-ref", "HEAD").trim();
  git("checkout", "-q", "-b", name, base);
  commit(files, `build: ${name}`);
  git("checkout", "-q", trunk);
  git("merge", "-q", "--no-ff", "--no-commit", name);
  return commit(resolved, `Merge ${name} into ${trunk}`);
}

/** One git listing's own lines, blanks dropped. */
const gitLines = (...args: string[]): string[] =>
  git(...args)
    .split("\n")
    .filter((line) => line.length > 0);

/**
 * A merge resolution is a change to the tree like any other, and the only
 * commit that carries it is the merge. git's default `--name-only` listing
 * for a merge is empty, so that change is the one edit a scan reading the
 * default would attribute to no commit at all — in no frontier, arming no
 * rotation (`spec/harness.md`, *The frontier is read off git*).
 */
it("the frontier lists a path a merge commit changed in neither parent", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "src/resolved.ts": "export const r = 1;\n",
    },
    "build: a",
  );
  commit({ "src/trunk.ts": "export const t = 1;\n" }, "build: on the trunk");
  const merge = mergeBranch(
    "branch",
    base,
    { "src/branch.ts": "export const b = 1;\n" },
    { "src/resolved.ts": "export const r = 2;\n" },
  );
  writeState({ sweptThrough: base });

  // The arm this case is about, asserted off git rather than assumed: the
  // merge's tree differs from both its parents on `src/resolved.ts`, and each
  // parent's own history past the cursor named its one leg's path and nothing
  // else — read as that listing's total, so the resolved path is outside the
  // whole of what either parent touched.
  for (const [parent, own] of [
    [`${merge}^1`, "src/trunk.ts"],
    [`${merge}^2`, "src/branch.ts"],
  ] as const) {
    expect(gitLines("diff", "--name-only", parent, merge)).toContain(
      "src/resolved.ts",
    );
    expect(
      gitLines("log", "--format=", "--name-only", `${base}..${parent}`),
    ).toEqual([own]);
  }

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Three commits past the cursor, and all three touched the frontier: the
  // merge counts as a toucher exactly because it resolved a domain path.
  expect(rendered).toContain(
    `=== 3 sweep-domain path(s) touched since ${base}, by 3 commit(s) ===`,
  );
  expect(frontierPaths(rendered)).toEqual([
    "src/branch.ts",
    "src/resolved.ts",
    "src/trunk.ts",
  ]);
});

/**
 * The converse, and the reason the merge listing can be read at all: what a
 * merge's own tree resolved is a set that is usually empty, so reading it
 * costs an ordinary merge nothing and never credits a merge with the paths
 * its parents already carried.
 */
it("a merge commit that resolved nothing adds no path to the frontier", () => {
  const base = commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  commit({ "src/trunk.ts": "export const t = 1;\n" }, "build: on the trunk");
  const merge = mergeBranch("branch", base, {
    "src/branch.ts": "export const b = 1;\n",
  });
  writeState({ sweptThrough: base });

  // Vacuity guard: the range really does carry a merge, so the claim below is
  // about a merge and not about a range that never had one.
  expect(gitLines("rev-list", "--merges", `${base}..HEAD`)).toEqual([merge]);

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Three commits past the cursor, two of them touchers: the merge brought
  // both legs' paths into the tree without changing either, so it contributes
  // no path and is not counted as having touched the frontier.
  expect(rendered).toContain(
    `=== 2 sweep-domain path(s) touched since ${base}, by 2 commit(s) ===`,
  );
  expect(frontierPaths(rendered)).toEqual(["src/branch.ts", "src/trunk.ts"]);
});

/**
 * The lines of one block of a rendered window — the block whose header
 * `marker` names, up to the blank line that ends it.
 *
 * Every block every window renders has that shape, so one cut serves the
 * sweep's frontier listing, posture-page callout and retired-claim delta, the
 * derive window's deferred commits and either slice's bootstrap corpus, rather
 * than five that must agree (`.claude/rules/engineering.md`, *A module is one
 * job*). A deleted blank line arrives as a bare `-`, never as `""`, so the
 * first empty line really is the block's end.
 *
 * Cases assert against a block rather than against the whole render, which
 * carries the other blocks and a tip line this one has no say over
 * (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
 * rendered artifact*).
 */
function blockUnder(rendered: string | undefined, marker: string): string[] {
  const block = blockIfAny(rendered, marker);
  if (block === undefined) {
    throw new Error(`the window renders no block under \`${marker}\``);
  }
  return block;
}

/**
 * The same cut, with an absent block as an answer rather than a failure — what
 * a case about a block the window *should not* render asserts against.
 *
 * A `not.toContain` over the whole render would turn on whatever the other
 * blocks quote: the retired-claim delta pastes deleted spec lines verbatim, so
 * a fixture whose spec happened to retire the forbidden phrase would red a
 * case about something else entirely (`.claude/rules/posture-sweep.md`,
 * *Standing lenses*).
 */
function blockIfAny(
  rendered: string | undefined,
  marker: string,
): string[] | undefined {
  const lines = renderedLines(rendered);
  const start = lines.findIndex((line) => line.includes(marker));
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.indexOf("");
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * Every line a window rendered, with the render's own presence proven as it is
 * read: a window argument is typed optional, and a case that folded an absent
 * one to `""` would assert its totals over nothing
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 *
 * The root of the cuts below. Each of them answers with a **total** — every
 * head a listing wrote, every line a diff added, every sha or name a refusal
 * spells, the block a leg either rendered or did not — because that is what a
 * case about what a window left out asserts against: a negative naming one
 * path, tag, sha or commit subject over a whole render turns on what the
 * fixture happened to spell elsewhere in it
 * (`.claude/rules/posture-sweep.md`, *Standing lenses*).
 */
function renderedLines(rendered: string | undefined): string[] {
  if (rendered === undefined) throw new Error("the window is unrendered");
  return rendered.split("\n");
}

/** The `===` header lines a window rendered, in order. */
const windowHeaders = (rendered: string | undefined): string[] =>
  renderedLines(rendered).filter((line) => line.startsWith("==="));

/**
 * The head lines of a rendered record listing — one per file the window
 * listed, each the path with whatever mark the renderer put beside it
 * (`renderFiles`, `harness/inboxWindow.ts`) and the `--- ` fence cut off.
 *
 * The listing's own total, so a case about which files a window named reads
 * every head it wrote rather than one needle over a render that also pastes
 * each file's bytes.
 */
const recordHeads = (rendered: string | undefined): string[] =>
  renderedLines(rendered)
    .filter((line) => line.startsWith("--- ") && line.endsWith(" ---"))
    .map((line) => line.slice(4, -4));

/**
 * The content lines a rendered window's diffs added — git's own `+` lines,
 * with its `+++` file headers left to {@link diffPaths}.
 */
const addedLines = (rendered: string | undefined): string[] =>
  renderedLines(rendered).filter(
    (line) => line.startsWith("+") && !line.startsWith("+++"),
  );

/** The paths a rendered window's diffs name, off git's own `+++` headers. */
const diffPaths = (rendered: string | undefined): string[] =>
  renderedLines(rendered)
    .filter((line) => line.startsWith("+++ "))
    .map((line) => line.slice(4).replace(/^b\//, ""));

/** Every 40-hex sha a window named, in order. */
const shasNamed = (rendered: string | undefined): string[] =>
  renderedLines(rendered).flatMap(
    (line) => line.match(/\b[0-9a-f]{40}\b/g) ?? [],
  );

/** Every backticked span a window named, in order. */
const backtickedNames = (rendered: string | undefined): string[] =>
  renderedLines(rendered).flatMap((line) =>
    [...line.matchAll(/`([^`]+)`/g)].map((hit) => hit[1]!),
  );

/**
 * Every sha the line naming a cursor's advance carries, cut out of that line
 * — `undefined` where the render has no such line, which is a window that
 * named no advance at all.
 *
 * The line's own total, so a case about which sha a window named is not
 * answered by one the listing above it also spells
 * (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
 * rendered artifact*).
 */
const advanceNamed = (rendered: string | undefined): string[] | undefined => {
  const named = renderedLines(rendered).find((line) =>
    line.includes("may advance to"),
  );
  return named === undefined ? undefined : shasNamed(named);
};

/** The commits a window deferred past this tick's budget, cut out of its block. */
const deferredCommits = (rendered: string | undefined): string[] =>
  blockUnder(rendered, "beyond this tick's budget re-appear next tick");

/**
 * The commit roster a derive window listed — every commit past its cursor with
 * whatever mark the render put beside it, cut out of its own block.
 *
 * The listing's own total, so a case about what the window still carries
 * beside a report is not answered by a sha some other block also spells
 * (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
 * rendered artifact*).
 */
const locusRoster = (rendered: string | undefined): string[] =>
  blockUnder(rendered, "commit(s) in the spec locus since");

/**
 * The corpus a bootstrap listing named, cut out of a rendered window —
 * `undefined` where the window read a cursor instead, which is the whole claim
 * for a case about a slice that did not bootstrap.
 */
const bootstrapCorpus = (
  rendered: string | undefined,
  field: string,
): string[] | undefined => blockIfAny(rendered, bootstrapLead(field));

/**
 * The queue parse failure a window rendered, cut out of its own block —
 * `undefined` where the queue resolved, which is that arm's whole claim.
 */
const parseFailureBlock = (
  rendered: string | undefined,
): string[] | undefined => blockIfAny(rendered, "did not parse");

/** The frontier's own paths, cut out of a rendered sweep window. */
const frontierPaths = (rendered: string | undefined): string[] =>
  blockUnder(rendered, "sweep-domain path(s) touched since");

/** The posture pages the range touched, cut out of a rendered sweep window. */
const posturePageHits = (rendered: string | undefined): string[] =>
  blockUnder(rendered, "posture page(s) touched in the same range");

/**
 * The phrase delta's own lines, cut out of a rendered sweep window —
 * `undefined` where the window rendered no such block.
 */
const phraseDelta = (rendered: string | undefined): string[] | undefined =>
  blockIfAny(rendered, "(phrase delta)");

/** The retired-claim delta's own lines, cut out of a rendered sweep window. */
const retiredDelta = (rendered: string | undefined): string[] =>
  blockUnder(rendered, "(retired-claim delta)");

/**
 * The domain modules a phrase delta armed, cut out of a rendered sweep window
 * — `undefined` where the window rendered no such block, which is the whole
 * claim for a range that touched no posture page.
 */
const armedModules = (rendered: string | undefined): string[] | undefined =>
  blockIfAny(rendered, "declared sweep-domain module(s) the phrase delta arms");

/**
 * The declared globs a window reported as matching no tracked path, cut out of
 * its render — `undefined` where it rendered no such block, which is the whole
 * claim for a tree whose every declared glob resolved.
 */
const unmatchedGlobs = (rendered: string | undefined): string[] | undefined =>
  blockIfAny(rendered, "declared glob(s) matching no tracked path");

/**
 * Every head line a window wrote for that report, in order — what a case about
 * reporting it *once* asserts against, since the cut above answers with the
 * first block's lines whether the render carried one of them or three
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */
const unmatchedGlobHeads = (rendered: string | undefined): string[] =>
  renderedLines(rendered).filter((line) =>
    line.includes("declared glob(s) matching no tracked path"),
  );

/**
 * A phrase delta arms every module across the domain, and the window's own
 * sentence saying so names none of them. The set is the declaration's, read
 * against the tree the window already has open — so a tick handed the
 * sentence alone has to rebuild it, and a tick that walks the tree its own
 * way sweeps a domain nobody declared (`spec/harness.md`, *The frontier is
 * read off git*).
 */
it("a sweep window whose range touched a posture page lists the domain modules the phrase delta arms", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "src/quiet.ts": "export const q = 1;\n",
      "elsewhere/x.md": "outside the declared domain\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  commit(
    { "rules/posture.md": "# Posture\n\nA phrase.\n" },
    "rules: a phrase delta",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: the range really carries a phrase delta, and the touched
  // union really is narrower than the domain that delta arms — otherwise the
  // listing below could be the frontier's own paths under a second header.
  expect(posturePageHits(rendered)).toEqual(["rules/posture.md"]);
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);

  // Every tracked module the declared domain names, whatever the range
  // touched — and nothing outside it.
  expect(armedModules(rendered)).toEqual(["src/a.ts", "src/quiet.ts"]);
  expect(rendered).toContain(
    `=== 2 declared sweep-domain module(s) the phrase delta arms`,
  );
  // The cursor is unchanged by the widening: the frontier's own header still
  // counts the range it was drawn over.
  expect(rendered).toContain(`touched since ${base}, by 2 commit(s) ===`);
});

/**
 * The converse, and what keeps the listing a statement rather than a fixture:
 * a range that touched no posture page drew no whole-domain frontier, so the
 * window renders no such block. An empty one would read as a phrase delta
 * that armed nothing; a populated one as a frontier the range never drew.
 */
it("a sweep window whose range touched no posture page lists no domain module", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "src/quiet.ts": "export const q = 1;\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: a frontier really was drawn, over a domain carrying a
  // module the range left alone — so an absent listing is the window
  // declining to widen, not a tree with nothing to list.
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);
  expect(posturePageHits(rendered)).toEqual(["(none)"]);
  expect(gitLines("ls-files", "src")).toContain("src/quiet.ts");

  expect(armedModules(rendered)).toBeUndefined();
});

/** The sweep declaration a case below varies: one glob of it matches nothing. */
const withRetiredPostureGlob = {
  slices: {
    enabled: [INBOX_PHASE, "plan-derive", "plan-sweep"],
    sweep: {
      domain: ["src/**"],
      posturePages: ["rules/**", "rules/retired/**"],
    },
  },
};

/**
 * Every listing a sweep window draws comes off the declared globs, so a glob
 * the tree holds no tracked path for subtracts from all of them while reading
 * exactly like a frontier the range left alone — a posture page retired out
 * from under its glob leaves the frontier with nothing saying so
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
it("the sweep window names a declared posture glob that matches no tracked path", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "# Posture\n",
      "spec/loop.md": "# Loop\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");

  const rendered = windows(withRetiredPostureGlob)["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: every other glob of the declaration — the locus the
  // retired-claim delta is drawn from included — does resolve against this
  // tree, so the block below is the one glob the tree holds nothing for and
  // not a window that read no tree at all.
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);
  expect(gitLines("ls-files", "rules")).toEqual(["rules/posture.md"]);
  expect(gitLines("ls-files", "spec")).toEqual(["spec/loop.md"]);

  expect(unmatchedGlobs(rendered)).toEqual(["rules/retired/**"]);
});

/**
 * The converse, and the case above's own control: a declaration every glob of
 * which resolves renders no such block, so what that case asserts turns on the
 * unmatched glob rather than on a block the window always writes.
 */
it("the sweep window names no glob where every declared glob matches a tracked path", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "# Posture\n",
      "spec/loop.md": "# Loop\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guard: the same frontier the case above drew, over the same
  // declared glob lists — minus the one glob nothing matched.
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);

  expect(unmatchedGlobs(rendered)).toBeUndefined();
});

/**
 * And the shortfall is a report, never a refusal: the glob is a finding about
 * the declaration, while the frontier the declaration's other globs drew is
 * exactly as readable as it was — a window that stood down over it would cost
 * the tick a whole rotation for a fact it could have routed.
 */
it("the sweep window still renders its frontier listing when a declared posture glob matches no tracked path", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "# Posture\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");

  const rendered = windows(withRetiredPostureGlob)["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  expect(renderedLines(rendered)[0]!.startsWith(REFUSAL_LEAD)).toBe(false);
  // The listings whole: the frontier the resolving globs drew, the posture
  // pages the range touched, and the retired-claim delta the window ends on —
  // each read off its own block, so an unmatched glob costs the render none
  // of them.
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);
  expect(posturePageHits(rendered)).toEqual(["(none)"]);
  expect(retiredDelta(rendered)).toEqual(["(none)"]);
  expect(rendered).toContain(`touched since ${base}, by 1 commit(s) ===`);
});

/** The spec locus a case below varies: one glob of it matches nothing. */
const withRetiredLocusGlob = { specLocus: ["spec/**", "contract/**"] };

/**
 * The leg past a resolved cursor is drawn from the same declaration the
 * bootstrap listing is, so a locus glob the tree holds no tracked path for
 * narrows it just as silently — the range reads as the whole of the locus
 * while the paths that glob names are in no window at all, and the liveness
 * leg behind it is scanning for them too (`.claude/rules/engineering.md`,
 * *Loud or nothing*). It is also the leg every tick of a settled repo takes,
 * so a report the bootstrap leg alone wrote is one almost nothing reads.
 */
it("the derive window past a resolved cursor names a declared spec-locus glob that matches no tracked path", () => {
  const base = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  writeState();
  commit({ "spec/loop.md": body("loop", 2) }, "spec: the loop grows");

  const rendered = windows(withRetiredLocusGlob)["plan-derive"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SPEC_WINDOW;

  // Vacuity guards: it is the leg past a resolved cursor and not the bootstrap
  // one, it is populated by a locus commit past that cursor, and the tree
  // holds a tracked path under the declaration's other glob and none under
  // this one — so the block below names a glob the declaration carries, not a
  // window that read no tree.
  expect(bootstrapCorpus(rendered, "derivedThrough")).toBeUndefined();
  expect(rendered).toContain(`=== 1 commit(s) in the spec locus since ${base}`);
  expect(gitLines("ls-files", "spec")).toEqual(["spec/loop.md"]);
  expect(gitLines("ls-files", "contract")).toEqual([]);

  expect(unmatchedGlobs(rendered)).toEqual(["contract/**"]);
});

/**
 * The converse, and the case above's own control: a derive window every
 * declared locus glob of which resolves renders no such block, so what that
 * case asserts turns on the unmatched glob rather than on a block the window
 * always writes.
 */
it("the derive window names no glob where every declared spec-locus glob matches a tracked path", () => {
  const base = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  writeState();
  commit({ "spec/loop.md": body("loop", 2) }, "spec: the loop grows");

  const rendered = windows()["plan-derive"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SPEC_WINDOW;

  // Vacuity guard: the same range the case above drew, over the declaration's
  // one locus glob — the one the case above added a second, unmatched glob to.
  expect(rendered).toContain(`=== 1 commit(s) in the spec locus since ${base}`);

  expect(unmatchedGlobs(rendered)).toBeUndefined();
});

/**
 * And the shortfall is a report, never a refusal: the glob is a finding about
 * the declaration, while the range the declaration's other globs drew is
 * exactly as readable as it was — the sibling of the sweep's case above, on
 * the window whose material is a commit range rather than a listing.
 */
it("the derive window still lists the commits past its cursor when a declared spec-locus glob matches no tracked path", () => {
  const base = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  writeState();
  const landed = commit(
    { "spec/loop.md": body("loop", 2) },
    "spec: the loop grows",
  );
  const alongside = commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");

  const rendered = windows(withRetiredLocusGlob)["plan-derive"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SPEC_WINDOW;

  // Vacuity guard: the glob really matches nothing in this tree, which is the
  // one fact these assertions are about carrying on over.
  expect(gitLines("ls-files", "contract")).toEqual([]);

  expect(renderedLines(rendered)[0]!.startsWith(REFUSAL_LEAD)).toBe(false);
  // The range whole: both commits past the cursor, the locus one marked, and
  // the diff the marked one carries — each read off its own total, so the
  // report costs the render none of them.
  expect(rendered).toContain(
    `=== 1 commit(s) in the spec locus since ${base}, among 2 landed ` +
      `alongside ===`,
  );
  expect(locusRoster(rendered)).toEqual([
    `spec ${landed} spec: the loop grows`,
    `     ${alongside} build: a`,
  ]);
  expect(advanceNamed(rendered)).toEqual([landed]);
  expect(addedLines(rendered)).toEqual(["+loop line 0", "+loop line 1"]);
});

/**
 * The sweep draws a block from the locus too, and enumerates none of it: the
 * retired-claim delta is the lines the contract no longer states, so a locus
 * glob the tree holds no tracked path for shortens that delta while it reads
 * as the whole of what the contract retired — the claims that glob's pages
 * carried are in no delta at all, and the render names the advance
 * `retiredThrough` takes across them either way
 * (`.claude/rules/engineering.md`, *Loud or nothing*). The frontier's own
 * globs cannot report it: they name a different corpus.
 */
it("the sweep window names a declared spec-locus glob that matches no tracked path", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "# Posture\n",
      "spec/loop.md": "# Loop\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");

  const rendered = windows(withRetiredLocusGlob)["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: it is the leg past a resolved cursor, the frontier and the
  // retired-claim delta the resolving globs drew are both rendered, and the
  // tree holds a tracked path under the locus's other glob and none under this
  // one — so the block below names a glob the declaration carries, not a
  // window that read no tree.
  expect(bootstrapCorpus(rendered, "sweptThrough")).toBeUndefined();
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);
  expect(retiredDelta(rendered)).toEqual(["(none)"]);
  expect(gitLines("ls-files", "spec")).toEqual(["spec/loop.md"]);
  expect(gitLines("ls-files", "contract")).toEqual([]);

  expect(unmatchedGlobs(rendered)).toEqual(["contract/**"]);
});

/**
 * One report per render, whichever leg drew it: the window appends it over its
 * own read of the declaration, and a listing inside the render that appended a
 * second would have the tick route one finding twice
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 */
it("the sweep window names an unmatched declared glob exactly once in a render drawn past its cursor", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "# Posture\n",
      "spec/loop.md": "# Loop\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");

  const rendered = windows(withRetiredPostureGlob)["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: it is the leg past a resolved cursor, with a frontier
  // drawn over it, and the glob the declaration carries really is reported —
  // so the count below is of a block the render wrote and not of none.
  expect(bootstrapCorpus(rendered, "sweptThrough")).toBeUndefined();
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);
  expect(unmatchedGlobs(rendered)).toEqual(["rules/retired/**"]);

  expect(unmatchedGlobHeads(rendered)).toHaveLength(1);
});

/**
 * A phrase delta files its violations at first noting (`spec/harness.md`,
 * *The sweep procedure*), so the tick has to know which phrases changed, not
 * only which pages: the window carries each touched page's added and removed
 * lines under the page, and none of the lines the range left alone.
 */
it("a sweep window whose range changed a posture page carries the changed phrases under that page", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "A kept phrase.\n\nAn old phrase.\n",
    },
    "build: a",
  );
  writeState();

  commit(
    {
      "rules/posture.md":
        "A kept phrase.\n\nA new phrase.\n\n--A phrase opening on two dashes.\n",
    },
    "rules: change a phrase",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guard: the range really carries a phrase delta.
  expect(posturePageHits(rendered)).toEqual(["rules/posture.md"]);

  const delta = phraseDelta(rendered);
  expect(delta).toBeDefined();
  expect(delta!.length).toBeGreaterThan(0);
  expect(delta).toEqual([
    "=== changed in rules/posture.md ===",
    "-An old phrase.",
    "+A new phrase.",
    "+--A phrase opening on two dashes.",
  ]);
  // The block's banner states the routing the changed phrases carry.
  expect(rendered).toContain("files as an entry at first noting");
});

/** The converse: a range that changed no posture page renders no phrase delta. */
it("a sweep window whose range changed no posture page renders no phrase delta", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guard: a frontier really was drawn.
  expect(frontierPaths(rendered)).toEqual(["src/a.ts"]);
  expect(phraseDelta(rendered)).toBeUndefined();
});

/**
 * The posture pages are one corpus, and the window reads each page against
 * itself: a sentence lifted word for word from one page to another is a
 * deletion there and an addition here, and a tick handed that files every
 * site still standing on the sentence as a violation of a phrase nobody
 * changed (`spec/harness.md`, *The sweep procedure*). The move cancels across
 * the set; the reword beside it does not.
 */
it("a sentence moved verbatim between two posture pages renders in the phrase delta on neither page", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/one.md": "A moving phrase.\nAn old phrase.\n",
      "rules/two.md": "Another settled phrase.\n",
    },
    "build: a",
  );
  writeState();

  commit(
    {
      "rules/one.md": "A new phrase.\n",
      "rules/two.md": "Another settled phrase.\nA moving phrase.\n",
    },
    "rules: move a phrase and reword another",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: both pages really are in the range, and git's own reading
  // of it really does carry the moved line on both sides — so its absence
  // below is the cancellation and not a fixture that moved nothing.
  expect(posturePageHits(rendered)).toEqual(["rules/one.md", "rules/two.md"]);
  const bothSides = git("diff", "-U0", `${base}..HEAD`, "--", "rules");
  expect(bothSides).toContain("\n-A moving phrase.");
  expect(bothSides).toContain("\n+A moving phrase.");

  // The reword is the whole delta: the page that only gained the moved line
  // is absent, and the page that lost it reports the phrase it did change.
  expect(phraseDelta(rendered)).toEqual([
    "=== changed in rules/one.md ===",
    "-An old phrase.",
    "+A new phrase.",
  ]);
});

/**
 * And a range whose posture edits are *only* such moves changed no phrase at
 * all, so it arms no module: the whole-domain listing rides the delta, never
 * the touched union (`spec/harness.md`, *The frontier is read off git*). The
 * widening is the window's answer to a ruling nothing has been applied to
 * yet, and a move is not a ruling — armed off the touched pages it would hand
 * the tick the whole domain to re-read under a delta of `(none)`.
 */
it("a range whose only posture edit is a verbatim move between two declared pages arms no sweep-domain module", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "src/quiet.ts": "export const q = 1;\n",
      "rules/one.md": "A kept phrase.\nA moving phrase.\n",
      "rules/two.md": "A settled phrase.\n",
    },
    "build: a",
  );
  writeState();

  commit(
    {
      "rules/one.md": "A kept phrase.\n",
      "rules/two.md": "A settled phrase.\nA moving phrase.\n",
    },
    "rules: move a phrase",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: the window really was drawn over the range, both declared
  // pages really are in it, git's own reading really carries the moved line on
  // both sides, and the domain really holds modules a widening would have
  // listed — so the absences below are the cancellation and not an empty tree.
  expect(rendered).toContain(`touched since ${base}, by 1 commit(s) ===`);
  expect(posturePageHits(rendered)).toEqual(["rules/one.md", "rules/two.md"]);
  const bothSides = git("diff", "-U0", `${base}..HEAD`, "--", "rules");
  expect(bothSides).toContain("\n-A moving phrase.");
  expect(bothSides).toContain("\n+A moving phrase.");
  expect(gitLines("ls-files", "src")).toEqual(["src/a.ts", "src/quiet.ts"]);

  expect(phraseDelta(rendered)).toBeUndefined();
  expect(armedModules(rendered)).toBeUndefined();
});

/**
 * The same reading on the wake side, which is where arming off the touched
 * union costs a tick: a slice live over a move it cancelled opens a rotation
 * across the whole domain with no ruling to sweep it against, and liveness is
 * unrouted work rather than a signal alone (`spec/harness.md`, *The phases*).
 */
it("the sweep window is not live for a range whose only posture edit is a verbatim move between two declared pages", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/one.md": "A kept phrase.\nA moving phrase.\n",
      "rules/two.md": "A settled phrase.\n",
    },
    "build: a",
  );
  writeState();
  const sweep = windows()["plan-sweep"];
  const live = (): boolean =>
    sweep.live({ flumeDir: stateRoot(), pickable: false });

  // The stamp sits at the tip over a closed rotation, so nothing but the
  // range below moves the answer.
  const atCursor = live();

  commit(
    {
      "rules/one.md": "A kept phrase.\n",
      "rules/two.md": "A settled phrase.\nA moving phrase.\n",
    },
    "rules: move a phrase",
  );
  const afterMove = live();

  // The one fact flipped: the same line reworded where it landed is a phrase
  // the range changed, and the window is live over it.
  commit(
    { "rules/two.md": "A settled phrase.\nA reworded phrase.\n" },
    "rules: reword the moved phrase",
  );
  const afterReword = live();

  // Vacuity guard: the move really was in the range the middle arm read.
  expect(gitLines("log", "--format=%s", `${base}..HEAD`)).toEqual([
    "rules: reword the moved phrase",
    "rules: move a phrase",
  ]);
  expect({ atCursor, afterMove, afterReword }).toEqual({
    atCursor: false,
    afterMove: false,
    afterReword: true,
  });
});

/**
 * The cancellation is a claim about the declared corpus, and nothing wider: a
 * sentence arriving from a page outside the declared set pairs with nothing,
 * so the page that gained it changed a phrase and the domain arms whole
 * (`spec/harness.md`, *The frontier is read off git*).
 */
it("a sentence arriving from a page outside the declared posture set renders in the phrase delta", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "src/quiet.ts": "export const q = 1;\n",
      "elsewhere/x.md": "A settled note.\nA travelling phrase.\n",
      "rules/one.md": "A kept phrase.\n",
    },
    "build: a",
  );
  writeState();

  commit(
    {
      "elsewhere/x.md": "A settled note.\n",
      "rules/one.md": "A kept phrase.\nA travelling phrase.\n",
    },
    "rules: lift a phrase in from outside the declared set",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: the sentence really did leave the outside page inside
  // the range, and that page really is outside the declared set — so the
  // arming below is the un-cancelled arrival and not a page the window read.
  expect(git("diff", "-U0", `${base}..HEAD`, "--", "elsewhere")).toContain(
    "\n-A travelling phrase.",
  );
  expect(posturePageHits(rendered)).toEqual(["rules/one.md"]);

  expect(phraseDelta(rendered)).toEqual([
    "=== changed in rules/one.md ===",
    "+A travelling phrase.",
  ]);
  expect(armedModules(rendered)).toEqual(["src/a.ts", "src/quiet.ts"]);
});

/**
 * The deleting side of a move is a page the range removed outright as readily
 * as one it edited: the touched-page union is drawn off git's own
 * `--name-only` listing, which names a deleted path, and the page is read as
 * one of no sentences at the revision that has it gone — so the sentences
 * that left with it pair against the page that gained them. The one that went
 * nowhere pairs with nothing and stands.
 */
it("a posture page deleted and its sentences added on another renders no phrase delta for the moved sentences", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/gone.md": "A page of its own.\nA travelling phrase.\n",
      "rules/home.md": "A home phrase.\n",
    },
    "build: a",
  );
  writeState();

  rmSync(join(repo, "rules/gone.md"));
  commit(
    { "rules/home.md": "A home phrase.\nA travelling phrase.\n" },
    "rules: fold a page into its neighbour",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: the page really left the tree inside the range, and the
  // window really read it as a touched page — so the delta below is the
  // deleting side cancelling, not a page nothing ever diffed.
  expect(gitLines("ls-tree", "--name-only", base, "rules/")).toContain(
    "rules/gone.md",
  );
  expect(gitLines("ls-tree", "--name-only", "HEAD", "rules/")).not.toContain(
    "rules/gone.md",
  );
  expect(posturePageHits(rendered)).toEqual(["rules/gone.md", "rules/home.md"]);

  expect(phraseDelta(rendered)).toEqual([
    "=== changed in rules/gone.md ===",
    "-A page of its own.",
  ]);
});

/**
 * The converse, and what keeps the cancellation a claim about moves: a
 * sentence whose words changed as it moved pairs with nothing on either side,
 * so both pages report it. The reword is the phrase change.
 */
it("a sentence reworded as it moves between posture pages renders in the phrase delta as changed", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/one.md": "A kept phrase.\nA moving phrase.\n",
      "rules/two.md": "A settled phrase.\n",
    },
    "build: a",
  );
  writeState();

  commit(
    {
      "rules/one.md": "A kept phrase.\n",
      "rules/two.md": "A settled phrase.\nA moved phrase.\n",
    },
    "rules: reword a phrase as it moves",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guard: both pages really are in the range.
  expect(posturePageHits(rendered)).toEqual(["rules/one.md", "rules/two.md"]);

  expect(phraseDelta(rendered)).toEqual([
    "=== changed in rules/one.md ===",
    "-A moving phrase.",
    "=== changed in rules/two.md ===",
    "+A moved phrase.",
  ]);
});

/**
 * A phrase is compared as a whitespace-folded sentence, so a re-render that
 * only moved the wraps changed no phrase and the window renders no delta: the
 * line a page's author or a formatter happened to break at is layout, and a
 * ruling nothing has been applied to yet is what the delta is for
 * (`spec/harness.md`, *The frontier is read off git*).
 */
it("a sweep window whose range only reflowed a posture page renders no phrase delta", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "src/quiet.ts": "export const q = 1;\n",
      "rules/posture.md":
        "A ruling that wraps across\ntwo lines of this page.\n\nA second ruling.\n",
    },
    "build: a",
  );
  writeState();

  commit(
    {
      "rules/posture.md":
        "A ruling that wraps\nacross two lines of this page.\nA second ruling.\n",
    },
    "rules: re-wrap the page",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: the window really was drawn over the range, the page
  // really is in it, git's own line reading really does carry the re-wrap on
  // both sides, and the domain really holds modules a widening would have
  // listed — so the absences below are the fold and not an empty range.
  expect(rendered).toContain(`touched since ${base}, by 1 commit(s) ===`);
  expect(posturePageHits(rendered)).toEqual(["rules/posture.md"]);
  const bothSides = git("diff", "-U0", `${base}..HEAD`, "--", "rules");
  expect(bothSides).toContain("\n-A ruling that wraps across");
  expect(bothSides).toContain("\n+A ruling that wraps");
  expect(gitLines("ls-files", "src")).toEqual(["src/a.ts", "src/quiet.ts"]);

  expect(phraseDelta(rendered)).toBeUndefined();
  expect(armedModules(rendered)).toBeUndefined();
});

/**
 * The same reading on the wake side: a slice live over a reflow it folded
 * away opens a rotation across the whole domain with no ruling to sweep it
 * against, and liveness is unrouted work rather than a signal alone
 * (`spec/harness.md`, *The phases*).
 */
it("a range whose only posture edit is a reflow leaves the sweep slice asleep", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "A ruling that wraps across\ntwo lines of this page.\n",
    },
    "build: a",
  );
  writeState();
  const sweep = windows()["plan-sweep"];
  const live = (): boolean =>
    sweep.live({ flumeDir: stateRoot(), pickable: false });

  // The stamp sits at the tip over a closed rotation, so nothing but the
  // range below moves the answer.
  const atCursor = live();

  commit(
    {
      "rules/posture.md": "A ruling that wraps\nacross two lines of this page.\n",
    },
    "rules: re-wrap the page",
  );
  const afterReflow = live();

  // The one fact flipped: a word changed inside the same sentence is a phrase
  // the range changed, and the window is live over it.
  commit(
    {
      "rules/posture.md": "A ruling that wraps\nacross two lines of that page.\n",
    },
    "rules: reword the wrapped ruling",
  );
  const afterReword = live();

  // Vacuity guard: the reflow really was in the range the middle arm read.
  expect(gitLines("log", "--format=%s", `${base}..HEAD`)).toEqual([
    "rules: reword the wrapped ruling",
    "rules: re-wrap the page",
  ]);
  expect({ atCursor, afterReflow, afterReword }).toEqual({
    atCursor: false,
    afterReflow: false,
    afterReword: true,
  });
});

/**
 * And what the tick is handed for a phrase that did change: the sentence
 * whole on one line, each side of it, rather than the fragments the wrap cut
 * it into — a phrase the window broke across lines is a ruling the tick has
 * to reassemble before it can sweep anything against it.
 */
it("a sweep window renders a reworded posture phrase as one whitespace-folded sentence", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "A ruling that spans\ntwo lines and ends here.\n",
    },
    "build: a",
  );
  writeState();

  commit(
    { "rules/posture.md": "A ruling that spans two\nlines and ends there.\n" },
    "rules: reword the wrapped ruling",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guard: git's own line reading cuts this phrase into fragments on
  // both sides, so the two lines below are the fold's doing.
  expect(deletionsIn(base, "rules")).toEqual([
    "-A ruling that spans",
    "-two lines and ends here.",
  ]);

  expect(phraseDelta(rendered)).toEqual([
    "=== changed in rules/posture.md ===",
    "-A ruling that spans two lines and ends here.",
    "+A ruling that spans two lines and ends there.",
  ]);
  // A changed phrase still arms the domain whole.
  expect(armedModules(rendered)).toEqual(["src/a.ts"]);
});

/**
 * The cancellation reads the same unit: a sentence lifted word for word onto
 * another declared page under a wrap of its own moved, however differently
 * the two pages break it, so neither page changed a phrase. Read line by
 * line, nothing pairs and every site standing on the sentence files as a
 * violation of a ruling nobody made.
 */
it("a sentence moved between two posture pages under a different wrap renders in the phrase delta on neither page", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/one.md":
        "A kept phrase.\nA travelling sentence that\nwraps here.\n",
      "rules/two.md": "A settled phrase.\n",
    },
    "build: a",
  );
  writeState();

  commit(
    {
      "rules/one.md": "A kept phrase.\n",
      "rules/two.md":
        "A settled phrase.\nA travelling sentence\nthat wraps here.\n",
    },
    "rules: move a sentence under a wrap of its own",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: both pages really are in the range, the sentence really
  // did travel, and git's own line reading really does pair nothing — the
  // lines it deleted and the lines it added share no text.
  expect(posturePageHits(rendered)).toEqual(["rules/one.md", "rules/two.md"]);
  expect(git("show", "HEAD:rules/two.md")).toContain("A travelling sentence");
  expect(git("show", "HEAD:rules/one.md")).not.toContain("travelling");
  const bothSides = git("diff", "-U0", `${base}..HEAD`, "--", "rules");
  expect(bothSides).toContain("\n-A travelling sentence that\n");
  expect(bothSides).toContain("\n+A travelling sentence\n");

  expect(phraseDelta(rendered)).toBeUndefined();
  expect(armedModules(rendered)).toBeUndefined();
});

/**
 * The spec locus is one corpus too, and the retired-claim delta is the
 * changed-line set's deleting half (`deletedLines`,
 * `harness/gitRange.ts`) rather than a
 * second diff of its own: a claim lifted word for word from one locus page
 * to another is retired from neither, so no tick is handed a sentence to
 * hunt the domain for while the corpus still states it a page away
 * (`spec/harness.md`, *The frontier is read off git*). The claim the same
 * commit genuinely retired is retired as readily as ever.
 */
it("a line moved verbatim between two locus pages renders in the retired-claim delta on neither page", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nA moving claim.\nAn old claim.\n",
      "spec/chain.md": "# Chain\n\nA settled claim.\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  commit(
    {
      "spec/loop.md": "# Loop\n\nA new claim.\n",
      "spec/chain.md": "# Chain\n\nA settled claim.\nA moving claim.\n",
    },
    "spec: move a claim and retire another",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guards: the range really does carry both halves of the move,
  // each under its own locus page and so each in reach of a reader that
  // drew one diff per path — so the moved line's absence below is the
  // cancellation and not a fixture that moved nothing.
  expect(git("diff", "-U0", `${base}..HEAD`, "--", "spec/loop.md")).toContain(
    "\n-A moving claim.",
  );
  expect(git("diff", "-U0", `${base}..HEAD`, "--", "spec/chain.md")).toContain(
    "\n+A moving claim.",
  );

  // The retirement is the whole delta: the page that only gained the moved
  // line is absent, and the page that lost it reports the claim it did
  // retire and not the one it handed on.
  expect(retiredDelta(rendered)).toEqual([
    "=== deleted from spec/loop.md ===",
    "-An old claim.",
  ]);
});

it("the retired-claim delta carries a deleted line that begins with two dashes", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nA ratified claim.\n-- a dashed claim.\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  commit({ "spec/loop.md": "# Loop\n" }, "spec: retire both claims");

  const delta = retiredDelta(
    windows()["plan-sweep"].args({ cwd: repo, flumeDir: stateRoot() })
      .SWEEP_WINDOW,
  );

  // Vacuity guard: the window retired two lines, and the undashed one
  // arrives whatever git was asked to mark deletions with.
  expect(delta).toContain("-A ratified claim.");
  // The dashed one is the claim git renders as `--- a dashed claim.`: a
  // deletion, not the `--- a/spec/loop.md` header it reads as.
  expect(delta).toContain("--- a dashed claim.");
});

/**
 * The two deltas read two units, and that is the section's own ruling: a
 * retired claim is hunted through the tree by its words as the page stated
 * them, so the block carries the locus's deleted **lines**, whatever wrap the
 * page broke them at (`spec/harness.md`, *The sweep procedure*). The phrase
 * delta beside it folds instead, because a posture phrase is applied to code
 * and never searched for as text.
 */
it("the retired-claim delta renders the spec locus's deleted lines line by line", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "A claim that wraps across\ntwo lines of this page.\n",
    },
    "build: a",
  );
  writeState();

  commit({ "spec/loop.md": "Another claim entirely.\n" }, "spec: retire it");

  const delta = retiredDelta(
    windows()["plan-sweep"].args({ cwd: repo, flumeDir: stateRoot() })
      .SWEEP_WINDOW,
  );

  // Vacuity guard: the claim really is one sentence broken across two lines,
  // so a folded block would have carried one line and this one carries two.
  expect(deletionsIn(base, "spec").length).toBe(2);

  expect(delta).toEqual([
    "=== deleted from spec/loop.md ===",
    "-A claim that wraps across",
    "-two lines of this page.",
  ]);
});

/**
 * A deleted line is a claim the tree may still assert somewhere — but which
 * claim it is, and whether it is retired at all rather than reworded a few
 * lines down, is only decidable against the page it left. A flat list costs
 * the tick a second diff over the locus to recover a fact the window already
 * read (`spec/harness.md`, *The frontier is read off git*).
 */
it("the retired-claim delta names the locus page each deleted line left", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nA tick is one commit.\n",
      "spec/chain.md": "# Chain\n\nA chain declares its fence.\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  commit(
    { "spec/loop.md": "# Loop\n", "spec/chain.md": "# Chain\n" },
    "spec: retire a claim from each page",
  );

  const delta = retiredDelta(
    windows()["plan-sweep"].args({ cwd: repo, flumeDir: stateRoot() })
      .SWEEP_WINDOW,
  );

  // Two pages retired a sentence each, and every line of the block sits
  // under the page it left — in the union's own order, so one range renders
  // one listing whatever order the commits touched the pages in.
  expect(delta).toEqual([
    "=== deleted from spec/chain.md ===",
    "-",
    "-A chain declares its fence.",
    "=== deleted from spec/loop.md ===",
    "-",
    "-A tick is one commit.",
  ]);
});

it("the retired-claim delta excludes the diff's own file-header lines", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nA ratified claim.\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  commit({ "spec/loop.md": "# Loop\n" }, "spec: retire the claim");

  const delta = retiredDelta(
    windows()["plan-sweep"].args({ cwd: repo, flumeDir: stateRoot() })
      .SWEEP_WINDOW,
  );

  // Vacuity guard: a delta that carried nothing would exclude the headers
  // by having excluded everything.
  expect(delta.length).toBeGreaterThan(0);
  // The page lead this window writes from the path it handed git, then
  // exactly what the commit removed — the sentence and the blank line above
  // it — and none of `diff --git`, `index`, `--- a/spec/loop.md`,
  // `+++ b/spec/loop.md` or the hunk header.
  expect(delta).toEqual([
    "=== deleted from spec/loop.md ===",
    "-",
    "-A ratified claim.",
  ]);
});

/**
 * The window's closing block: the sha the retired-claim cursor may advance
 * to, where the delta rendered whole, and the tip line under it.
 *
 * Cut out of the render rather than asserted against the whole of it, so a
 * case saying the advance sha is *absent* reads its own block instead of an
 * artifact that also quotes a frontier listing, a posture-page callout and a
 * diff (`.claude/rules/posture-sweep.md`, *Standing lenses*).
 *
 * Read off the stamp line's own banner rather than off the render's tail,
 * like every other cut in this file: a window's last block is whatever its
 * read of the declaration had to report (`report`, `harness/cursorWindow.ts`),
 * so a tail cut answers with that block on any fixture declaring a glob the
 * tree holds nothing for — and most of these declare `rules/**` over a tree
 * with no posture page in it.
 */
function closingBlock(rendered: string | undefined): string[] {
  const lines = renderedLines(rendered);
  const stamp = lines.findIndex((line) => line.includes(STAMP_MARKER));
  expect(stamp, "the window renders no closing block").not.toBe(-1);
  const rest = lines.slice(lines.lastIndexOf("", stamp) + 1);
  const end = rest.indexOf("");
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * The lines git reports `base..HEAD` deleted under `paths` — a size a case
 * about what a window rendered reads off git rather than off the render,
 * which is the side under test (`.claude/rules/engineering.md`, *A green
 * verdict is proven non-vacuous*). git's own `--- a/<path>` headers are cut
 * by their third dash, which no line of these fixtures carries.
 */
const deletionsIn = (base: string, paths: string): string[] =>
  git("diff", "-U0", `${base}..HEAD`, "--", paths)
    .split("\n")
    .filter((line) => line.startsWith("-") && !line.startsWith("---"));

/** The advance line a window drawn to `tip` names for the retired-claim cursor. */
const advanceLine = (tip: string): string =>
  `=== the whole retired-claim delta above rendered; the tick that ` +
  `searched it advances \`retiredThrough\` to ${tip} ===`;

/**
 * A rotation stands open across many ticks, and the lines the locus retired
 * before it opened are the same lines on every one of them. Drawn past the
 * stamp alone, each tick searches the tree for claims the tick before it
 * already searched; the retired-claim cursor is what that tick leaves behind
 * (`spec/harness.md`, *The frontier is read off git*).
 */
it("the retired-claim delta renders the lines deleted since the retired-claim cursor", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nAn early claim.\nA later claim.\n",
    },
    "build: a",
  );

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  const searched = commit(
    { "spec/loop.md": "# Loop\n\nA later claim.\n" },
    "spec: retire the early claim",
  );
  commit({ "spec/loop.md": "# Loop\n" }, "spec: retire the later claim");

  // The stamp stands where the rotation opened it; a prior tick of that same
  // rotation searched the locus as far as `searched`.
  writeState({ sweptThrough: base, retiredThrough: searched });

  // Vacuity pin: the stamp's own range really does carry the early claim, so
  // the narrowing below is a delta that shrank rather than one that was
  // never wide.
  expect(git("diff", `${base}..HEAD`, "--", "spec/loop.md")).toContain(
    "-An early claim.",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  expect(rendered).toContain(
    `=== lines the spec locus no longer states since ${searched} ` +
      `(retired-claim delta) ===`,
  );
  // Exactly what the locus retired past the cursor — the claim the prior
  // tick already searched for is not re-rendered for this one.
  expect(retiredDelta(rendered)).toEqual([
    "=== deleted from spec/loop.md ===",
    "-",
    "-A later claim.",
  ]);
});

/**
 * The two cursors move independently — the stamp is pinned by the rotation
 * while the retired-claim cursor advances on whichever tick searched the
 * block — so the locus paths a delta is narrowed to are read off the range
 * the delta is diffed over, never off the frontier's. Drawn off the
 * frontier's, a page retired between the cursors is named by nothing, its
 * lines are never diffed, and the block reports whole over claims no tick
 * searched (`spec/harness.md`, *The frontier is read off git*).
 */
it("the retired-claim delta renders a locus page retired before the stamp and untouched since", () => {
  const searched = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nA retired claim.\n",
    },
    "build: a",
  );

  // The claim leaves the locus, and only then does the rotation's stamp land
  // — on a commit that touches no locus path, as does everything after it.
  commit({ "spec/loop.md": "# Loop\n" }, "spec: retire the claim");
  const stamp = commit(
    { "src/a.ts": "export const a = 2;\n" },
    "build: bump a",
  );
  const tip = commit(
    { "src/a.ts": "export const a = 3;\n" },
    "build: bump a again",
  );

  writeState({ sweptThrough: stamp, retiredThrough: searched });

  // Vacuity pin: the frontier's own range touches `src/` and no locus path at
  // all, so a delta narrowed by that range could name no page — while the
  // range the delta is actually diffed over carries the retired claim.
  expect(
    git("log", "--name-only", "--format=", `${stamp}..HEAD`)
      .split("\n")
      .filter((line) => line !== ""),
  ).toEqual(["src/a.ts"]);
  expect(git("diff", `${searched}..HEAD`, "--", "spec/loop.md")).toContain(
    "-A retired claim.",
  );

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  expect(retiredDelta(rendered)).toEqual([
    "=== deleted from spec/loop.md ===",
    "-",
    "-A retired claim.",
  ]);
  // And the advance rides that set: the block is whole because every line the
  // delta's own range deleted rendered, not because none was looked for.
  expect(closingBlock(rendered)).toContain(advanceLine(tip));
});

/**
 * The field is optional, and absent is a state rather than a degradation: a
 * slice that has advanced it through no commit yet has searched nothing past
 * its stamp, which is what the stamp already says.
 */
it("a sweep state carrying no retired-claim cursor draws the delta from the stamp", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nA ratified claim.\n",
    },
    "build: a",
  );
  writeState();

  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  const tip = commit({ "spec/loop.md": "# Loop\n" }, "spec: retire the claim");

  // Vacuity pin: the state the window reads really carries no retired-claim
  // cursor, so the fallback below is the arm under test.
  expect(
    readPlanState(stateRoot(), "plan-sweep")?.retiredThrough,
  ).toBeUndefined();

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  expect(rendered).toContain(
    `=== lines the spec locus no longer states since ${base} ` +
      `(retired-claim delta) ===`,
  );
  expect(retiredDelta(rendered)).toContain("-A ratified claim.");
  // And the window hands that tick the sha its cursor takes, so the tick
  // after it is drawn past the claims this one searched rather than over
  // them again.
  expect(closingBlock(rendered)).toContain(advanceLine(tip));
});

/**
 * A cut would fall mid-page, so a prefix of one page's lines names no commit
 * at which "the lines up to here are searched" is true: the cursor stays
 * where it was, the next tick is drawn past that same cursor and handed the
 * same prefix, and the tail past the cut is a claim no tick is ever shown
 * (`.claude/rules/engineering.md`, *Loud or nothing*). The delta is bounded
 * by its own cursor instead of by a line count, so every line renders and the
 * advance is sound on every render.
 *
 * The budget is handed in rather than minted as a diff, which is what that
 * seam is for (`PlanSliceWindowsOptions`, `harness/sliceWindow.ts`); the
 * delta's own size against it is the pin.
 */
it("a retired-claim delta larger than the window budget renders whole and names the sha a tick that searched it advances to", () => {
  const base = commit(
    {
      "spec/chain.md": "# Chain\n\nfirst\nsecond\nthird\n",
      "spec/loop.md": "# Loop\n\nfourth\n",
    },
    "spec: two pages",
  );
  writeState();
  const tip = commit(
    { "spec/chain.md": "# Chain\n", "spec/loop.md": "# Loop\n" },
    "spec: retire every claim",
  );

  const budget = 2;
  // Vacuity pin: git's own reading of the range carries more deleted locus
  // lines than the budget the window renders under — read off git rather
  // than off the render, which is the side under test and would measure a
  // cut as a delta that fit.
  expect(deletionsIn(base, "spec").length).toBeGreaterThan(budget);

  const rendered = windows({}, budget)["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;
  const delta = retiredDelta(rendered);

  // Every deleted line of both pages — the four sentences and the blank line
  // above each pair — each under the page it left, and no remainder count.
  expect(delta).toEqual([
    "=== deleted from spec/chain.md ===",
    "-",
    "-first",
    "-second",
    "-third",
    "=== deleted from spec/loop.md ===",
    "-",
    "-fourth",
  ]);
  // And the tick that searched all of it is handed the sha its cursor takes.
  expect(closingBlock(rendered)).toContain(advanceLine(tip));
});

/**
 * The same bound on the other delta, where a cut used to ship unannounced:
 * the stamp's advance is named whatever this block carried, so a phrase a
 * cut left out is a ruling the rotation closes over
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
it("a phrase delta larger than the window budget renders whole", () => {
  const base = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/one.md": "First phrase.\nSecond phrase.\nThird phrase.\n",
      "rules/two.md": "Fourth phrase.\n",
    },
    "build: a",
  );
  writeState();
  commit(
    {
      "rules/one.md": "A kept phrase.\n",
      "rules/two.md": "A kept phrase too.\n",
    },
    "rules: retire every phrase",
  );

  const budget = 2;
  // The same pin, off git and over the posture pages this delta diffs.
  expect(deletionsIn(base, "rules").length).toBeGreaterThan(budget);

  const delta = phraseDelta(
    windows({}, budget)["plan-sweep"].args({
      cwd: repo,
      flumeDir: stateRoot(),
    }).SWEEP_WINDOW,
  );

  expect(delta).toEqual([
    "=== changed in rules/one.md ===",
    "-First phrase.",
    "-Second phrase.",
    "-Third phrase.",
    "+A kept phrase.",
    "=== changed in rules/two.md ===",
    "-Fourth phrase.",
    "+A kept phrase too.",
  ]);
});

/**
 * The banner the rotation's stamp line carries whatever tip it names — the
 * marker {@link closingBlock} cuts that block by, spelled once so the cut and
 * the line below cannot drift apart.
 */
const STAMP_MARKER = "the tick that closes the rotation stamps";

/** The tip line a window drawn to `tip` names for the rotation's own stamp. */
const stampLine = (tip: string): string =>
  `=== this window was drawn from tip ${tip}; ${STAMP_MARKER} ` +
  `\`sweptThrough\` at exactly that sha ===`;

it("a sweep window whose cursor the tip descends from names the range tip as its stamp", async () => {
  const base = commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  commit({ "src/a.ts": "export const a = 2;\n" }, "build: bump a");
  // The tip is the tree's, not the frontier's last commit: the rotation this
  // window closes has been re-derived against everything past the cursor.
  const tip = commit({ "elsewhere/x.md": "outside the domain\n" }, "chore: elsewhere");
  writeState({ sweptThrough: base });

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // Vacuity guard: the frontier this tip closes is populated, and the cursor
  // is one the tip really descends from — so what the block below names is an
  // advance rather than a tree with nothing to stamp.
  expect(rendered).toContain(
    `=== 1 sweep-domain path(s) touched since ${base}, by 1 commit(s) ===`,
  );
  expect(tip).not.toBe(base);
  expect(await stepsForward(base, tip)).toBe(true);

  // The closing block whole: both stamps the render names, each the tip, and
  // no third line beside them. Read as the block's own total, so a sha named
  // for one position and not the other cannot pass.
  expect(closingBlock(rendered)).toEqual([advanceLine(tip), stampLine(tip)]);
  // And the sha named is one the gate over every declared cursor accepts as a
  // step from the value the tick read.
  expect(await stepsForward(base, tip)).toBe(true);
});

/**
 * The stamp one step further out than the cursor that names nothing: a value
 * that resolves to a commit, which no commit the tip reaches descends from.
 * Every sha this window could name is one the gate over every declared cursor
 * reverts the tick for stamping (`spec/harness.md`, *The gates the discipline
 * needs*), so a sweep tick over such a cursor lost its whole output on every
 * tick, with nothing in the window saying why. Named off the range's own last
 * commit, the render pointed at one anyway.
 */
it("a sweep window whose cursor is on no line the tip reaches refuses rather than naming a stamp", async () => {
  const base = commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");

  git("checkout", "-q", "-b", "abandoned");
  const orphan = commit(
    { "src/a.ts": "export const a = 9;\n" },
    "build: on a branch the tip abandoned",
  );

  git("checkout", "-q", "main");
  const tip = commit({ "src/a.ts": "export const a = 2;\n" }, "build: on the trunk");
  writeState({ sweptThrough: orphan });

  const ctx = { cwd: repo, flumeDir: stateRoot() };
  const window = windows()["plan-sweep"].args(ctx).SWEEP_WINDOW!;

  // Vacuity: the cursor is a commit this tree holds, so what refuses below is
  // the line and not the cursor that names nothing; and nothing the tip
  // reaches descends from it, so no stamp exists to be withheld.
  expect(git("rev-parse", "--verify", "-q", `${orphan}^{commit}`).trim()).toBe(
    orphan,
  );
  expect(await stepsForward(orphan, tip)).toBe(false);

  expect(window).toContain(REFUSAL_LEAD);
  expect(window).toContain("no commit this tick's tip reaches descends from");
  expect(window).toContain("advance no cursor this tick");
  // The repair is the stamp's own field, in this slice's own state file.
  expect(window).toContain(planStatePath(stateRoot(), "plan-sweep"));
  expect(backtickedNames(window)).toEqual([
    "sweptThrough",
    orphan,
    "sweptThrough",
  ]);
  // No stamp named, read as every sha the render carries: the cursor the tip
  // abandoned and the merge-base the repair takes are the only two in it, so
  // neither closing line reached the prompt.
  expect(git("merge-base", orphan, tip).trim()).toBe(base);
  expect(shasNamed(window)).toEqual([orphan, base]);
  // And the whole render is that one sentence — no frontier listing, phrase
  // delta or retired-claim block stands beside it as material the tick may act
  // on.
  expect(renderedLines(window)).toHaveLength(1);

  // The control: the one fact flipped — the same tree and the same window,
  // with the stamp on a line the tip reaches.
  writeState({ sweptThrough: base });
  const onLine = windows()["plan-sweep"].args(ctx).SWEEP_WINDOW;
  expect(closingBlock(onLine)).toEqual([advanceLine(tip), stampLine(tip)]);
});

/**
 * The sweep's second position, one step out the same way. No gate judges this
 * cursor's step, so the delta itself is what goes wrong: drawn past a value
 * the tip's history left behind, the diff compares two trees across a fork and
 * every line that branch alone carried reads as a claim the locus retired. The
 * advance the render names is no step forward from it either, so the next tick
 * is handed the same fork again (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 */
it("a sweep window whose retired-claim cursor is on no line the tip reaches refuses under that field's own name", async () => {
  const stamp = commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "spec/loop.md": "# Loop\n\nA ratified claim.\n",
    },
    "build: a",
  );

  git("checkout", "-q", "-b", "abandoned");
  const orphan = commit(
    { "spec/loop.md": "# Loop\n\nA claim only this branch carried.\n" },
    "spec: on a branch the tip abandoned",
  );

  git("checkout", "-q", "main");
  const tip = commit({ "spec/loop.md": "# Loop\n" }, "spec: retire the claim");
  const ctx = { cwd: repo, flumeDir: stateRoot() };

  // The control: the same stamp with no retired-claim cursor beside it renders
  // the delta, so the refusal below is that one field's doing rather than a
  // stamp this fixture got wrong.
  writeState({ sweptThrough: stamp });
  expect(retiredDelta(windows()["plan-sweep"].args(ctx).SWEEP_WINDOW)).toContain(
    "-A ratified claim.",
  );

  writeState({ sweptThrough: stamp, retiredThrough: orphan });
  const window = windows()["plan-sweep"].args(ctx).SWEEP_WINDOW!;

  // Vacuity: this cursor resolves, and the tip reaches nothing descending from
  // it — while the stamp beside it is on the tip's own line.
  expect(git("rev-parse", "--verify", "-q", `${orphan}^{commit}`).trim()).toBe(
    orphan,
  );
  expect(await stepsForward(orphan, tip)).toBe(false);
  expect(await stepsForward(stamp, tip)).toBe(true);

  expect(window).toContain(REFUSAL_LEAD);
  expect(window).toContain("no commit this tick's tip reaches descends from");
  expect(window).toContain(planStatePath(stateRoot(), "plan-sweep"));
  // Every name the refusal spells is the field that was off the line — so the
  // stamp that was correct is named as no field to repair, by the whole of
  // what the refusal backticks. The shas are that field's own value and the
  // merge-base the repair takes, which this fork makes the stamp's own value:
  // a sha to write, never a second field to rewrite.
  expect(backtickedNames(window)).toEqual([
    "retiredThrough",
    orphan,
    "retiredThrough",
  ]);
  expect(git("merge-base", orphan, tip).trim()).toBe(stamp);
  expect(shasNamed(window)).toEqual([orphan, stamp]);
  expect(renderedLines(window)).toHaveLength(1);
});

it("a sweep window with no commits past its cursor names the cursor as its tip", () => {
  const base = commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const rendered = windows()["plan-sweep"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SWEEP_WINDOW;

  // The empty case, spelled: a quiet tree still names one tip, so the tick
  // that closes on it stamps the cursor forward rather than nothing.
  expect(rendered).toContain(
    `=== 0 sweep-domain path(s) touched since ${base}, by 0 commit(s) ===`,
  );
  expect(closingBlock(rendered)).toEqual([
    advanceLine(base),
    stampLine(base),
  ]);
});

it("the inbox window renders every waiting record's bytes and marks the refusals it must reconcile", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const inboxDir = join(stateRoot(), "inbox");
  mkdirSync(inboxDir, { recursive: true });
  writeFileSync(join(inboxDir, "2026-09-14-a-finding.md"), "# A finding\n\nObserved.\n");

  const pending = [entry("LIVE-ENTRY")];
  const records = [
    record("LIVE-ENTRY", "not-shipped"),
    record("RETIRED-ENTRY", "clean-exit"),
    // A singleton phase's record: never this slice's to reconcile, however
    // the queue is shaped, so it renders with its keyspace and no mark.
    record("plan-derive", "clean-exit", "phase"),
  ];
  const args = windows()[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
    pending,
    priorAttempts: new Map(records.map((r) => [`${r.key}:${r.keyedAs}`, r])),
  });

  expect(args.RECORDS).toContain("2026-09-14-a-finding.md");
  expect(args.RECORDS).toContain("Observed.");
  expect(args.BUILD_RECORDS).toContain(
    "=== 3 standing prior-attempt record(s) ===",
  );
  expect(args.BUILD_RECORDS).toContain(
    "--- live-entry (entry keyspace) ← the queue still carries this entry; reconcile it ---",
  );
  expect(args.BUILD_RECORDS).toContain("--- retired-entry (entry keyspace) ---");
  expect(args.BUILD_RECORDS).toContain("--- plan-derive (phase keyspace) ---");
  // The record's own fields, verbatim from the engine's shape.
  expect(args.BUILD_RECORDS).toContain(`"mode": "not-shipped"`);
});

it("the rendered records block names the byte count of a record over the cap", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();

  const inboxDir = join(stateRoot(), "inbox");
  mkdirSync(inboxDir, { recursive: true });
  // Under the cap in characters and over it in bytes — the overrun the cap
  // is actually made of, and the reason this render measures the file's
  // bytes rather than the decoded string's length.
  const body = "\u2014".repeat(RECORD_MAX_BYTES / 2);
  const over = `# Too much\n\n${body}\n`;
  const overPath = join(inboxDir, "2026-09-14-over-the-cap.md");
  writeFileSync(overPath, over);
  const underPath = join(inboxDir, "2026-09-15-under-the-cap.md");
  writeFileSync(underPath, "# Short\n\nObserved.\n");

  // Non-vacuity, both arms: one record really is over the cap in bytes while
  // its character count is under it, and the other really is under.
  expect(over.length).toBeLessThan(RECORD_MAX_BYTES);
  const bytes = Buffer.byteLength(over);
  expect(bytes).toBeGreaterThan(RECORD_MAX_BYTES);

  const rendered = windows()[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).RECORDS;

  // The overrun is named where the drain reads it, with the count it must
  // report — and the under-cap record beside it carries no mark. Both paths
  // are the `join`-built ones this case wrote at: the window names a record
  // where the tick draining it can open the file, so the rendered path is
  // host-native, not git's alphabet (`spec/cli.md`, *win32 is a supported
  // host*, path discipline).
  expect(rendered).toContain(
    `--- ${overPath} (${bytes} bytes, cap ${RECORD_MAX_BYTES} — name this overrun in the commit body) ---`,
  );
  expect(rendered).toContain(`--- ${underPath} ---`);
  // The over-cap record is still rendered whole; the mark is a mark, not a
  // truncation.
  expect(rendered).toContain(body);
});

/**
 * Absence is per slice, because the files are: a consumer mid-cutover has one
 * slice's file written and another's not, and each window opens on its own
 * slice's answer rather than on whether any plan state exists at all.
 */
it("a missing slice state file renders as no state yet", () => {
  const cursor = commit({ "spec/loop.md": "# Loop\n" }, "spec: the loop");
  writeState();
  commit({ "rules/posture.md": "# Posture\n" }, "rules: a posture page");

  const built = windows();
  const ctx = { cwd: repo, flumeDir: stateRoot() };

  // Control: with both files on disk, both windows render past their cursors
  // rather than bootstrapping — so the bootstrap below is the removed file's
  // doing and not the fixture's.
  expect(
    bootstrapCorpus(
      built["plan-derive"].args(ctx).SPEC_WINDOW,
      "derivedThrough",
    ),
  ).toBeUndefined();
  expect(
    bootstrapCorpus(built["plan-sweep"].args(ctx).SWEEP_WINDOW, "sweptThrough"),
  ).toBeUndefined();

  // Derive's file alone removed: derive reads no state yet and opens over its
  // whole declared corpus, while the sweep still reads the cursor in its own
  // file — the sibling's absence is not its absence.
  rmSync(planStatePath(stateRoot(), "plan-derive"));
  const half = windows();
  // The corpus whole: the cut proves the bootstrap lead, and under it stands
  // the declared locus and nothing else — which is also a render carrying no
  // refusal, since a refusal renders no listing to cut.
  const bootstrapped = half["plan-derive"].args(ctx).SPEC_WINDOW;
  expect(bootstrapCorpus(bootstrapped, "derivedThrough")).toEqual([
    "spec/loop.md",
  ]);

  const sweep = half["plan-sweep"].args(ctx).SWEEP_WINDOW;
  expect(bootstrapCorpus(sweep, "sweptThrough")).toBeUndefined();
  expect(sweep).toContain(`touched since ${cursor}`);

  // And the liveness leg reads the same absence: a slice with no state file
  // of its own is live, because no state yet is every window's "run".
  expect(
    half["plan-derive"].live({ flumeDir: stateRoot(), pickable: false }),
  ).toBe(true);
});

it("a state root with no plan state opens every window over the whole declared corpus", () => {
  commit(
    { "spec/loop.md": "# Loop\n", "src/a.ts": "export const a = 1;\n" },
    "chore: seed",
  );

  const rendered = windows()["plan-derive"].args({
    cwd: repo,
    flumeDir: stateRoot(),
  }).SPEC_WINDOW;

  // The corpus whole: the declared locus and nothing else — scoped to it and
  // never to the whole tree by the listing's own total, rather than by one path
  // missing from a render that also names the tip it was drawn from.
  expect(bootstrapCorpus(rendered, "derivedThrough")).toEqual(["spec/loop.md"]);
  expect(
    windows()["plan-derive"].live({ flumeDir: stateRoot(), pickable: false }),
  ).toBe(true);
});

it("the bootstrap window names the tip it was drawn from rather than telling the tick to stamp HEAD", () => {
  // Every declared glob resolves in this tree — the posture page included —
  // so no window here carries a shortfall block, and the `===` totals below
  // are about the stamping instruction alone (`unmatchedGlobBlock`,
  // `harness/sliceWindow.ts`).
  commit(
    {
      "spec/loop.md": "# Loop\n",
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "# Posture\n",
    },
    "chore: seed",
  );
  // The tip is the tree's, not the last commit inside either window's globs:
  // a bootstrap reads the whole corpus, so every commit is behind it.
  const tip = commit({ "elsewhere/x.md": "outside\n" }, "chore: elsewhere");

  const built = windows();
  const ctx = { cwd: repo, flumeDir: stateRoot() };
  // No plan state is written, so both slices take the bootstrap leg — one
  // render, two cursors.
  const cases = [
    {
      field: "derivedThrough",
      corpus: ["spec/loop.md"],
      rendered: built["plan-derive"].args(ctx).SPEC_WINDOW,
    },
    {
      field: "sweptThrough",
      corpus: ["rules/posture.md", "src/a.ts"],
      rendered: built["plan-sweep"].args(ctx).SWEEP_WINDOW,
    },
  ];

  for (const { field, corpus, rendered } of cases) {
    // Vacuity guard: it is the bootstrap leg, with its corpus listed in it,
    // that ends on the tip below.
    expect(bootstrapCorpus(rendered, field)).toEqual(corpus);

    // The stamping instruction, whole: the window's one `===` line names the
    // tip it was drawn from, and it is the render's last. A second sentence
    // telling the tick to resolve `HEAD` itself would have to be one of those
    // two, so the totals refuse it however it is spelled.
    const stamps =
      `=== this window was drawn from tip ${tip}; the tick that closes it ` +
      `stamps \`${field}\` at exactly that sha ===`;
    expect(windowHeaders(rendered)).toEqual([stamps]);
    expect(renderedLines(rendered).at(-1)).toBe(stamps);
  }
});

/**
 * The bootstrap listing's claim is the whole of the declared paths, which is
 * exactly the claim a glob matching no tracked path falsifies in silence: the
 * corpus comes back short and reads as complete, so the first tick sweeps a
 * declaration it was never shown (`.claude/rules/engineering.md`, *Loud or
 * nothing*). The same read that draws the corpus names the globs that drew
 * none of it.
 */
it("the bootstrap listing names a declared domain glob that matches no tracked path", () => {
  commit(
    {
      "src/a.ts": "export const a = 1;\n",
      "rules/posture.md": "# Posture\n",
      "spec/loop.md": "# Loop\n",
    },
    "chore: seed",
  );
  // No plan state is written, so the sweep slice has no `sweptThrough` and its
  // window is the bootstrap listing over the whole declared frontier.

  const rendered = windows({
    slices: {
      enabled: [INBOX_PHASE, "plan-derive", "plan-sweep"],
      sweep: { domain: ["src/**", "packages/**"], posturePages: ["rules/**"] },
    },
  })["plan-sweep"].args({ cwd: repo, flumeDir: stateRoot() }).SWEEP_WINDOW;

  // Vacuity guards: it is the bootstrap leg, carrying everything the
  // declaration's resolving globs drew — so the block below names a glob the
  // tree holds nothing for and not a corpus git could not list.
  expect(bootstrapCorpus(rendered, "sweptThrough")).toEqual([
    "rules/posture.md",
    "src/a.ts",
  ]);
  // And the tree's own listing whole: nothing under the unmatched glob, so
  // the shortfall is the declaration's and not the listing's — while the
  // locus path the frontier's globs do not name is tracked and reported as
  // neither.
  expect(gitLines("ls-files")).toEqual([
    "rules/posture.md",
    "spec/loop.md",
    "src/a.ts",
  ]);

  expect(unmatchedGlobs(rendered)).toEqual(["packages/**"]);
});

it("the windows a declaration builds are the slices it enabled, in the ladder's order", () => {
  const all = planSliceWindows({
    declaration: declaration(),
    repoRoot: repo,
    stateRootRel: STATE_ROOT_REL,
  }).map((w) => w.name);

  const inboxOnly = planSliceWindows({
    declaration: declaration({ slices: { enabled: [INBOX_PHASE] } }),
    repoRoot: repo,
    stateRootRel: STATE_ROOT_REL,
  }).map((w) => w.name);

  expect({ all, inboxOnly }).toEqual({
    all: [INBOX_PHASE, "plan-derive", "plan-sweep"],
    inboxOnly: [INBOX_PHASE],
  });
});

/**
 * The empty case, spelled rather than inherited (`.claude/rules/engineering.md`,
 * *A green verdict is proven non-vacuous*): a consumer with no forge still
 * gets the key, because the phase declares it as data whatever the
 * declaration holds, and a key a tick stops returning is a render the engine
 * refuses.
 *
 * It is also the proof that no lane is read for a consumer that declared
 * none — the forge CLI is never reached on this path, so no host without one
 * pays a failed spawn per inbox tick.
 */
it("the inbox window spells the empty CI lane case when the declaration names none", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  const args = inbox.args({ cwd: repo, flumeDir: stateRoot() });

  expect(declaration().ci).toBeUndefined();
  expect(inbox.dataKeys).toContain("CI_LANES");
  expect(Object.keys(args).sort()).toEqual([...inbox.dataKeys].sort());
  expect(args["CI_LANES"]).toBe("(no CI lanes declared)");
});

/**
 * **The drain is handed the derive cursor** (`spec/harness.md`, *Plan state as
 * declared state*): the one record it may not route to an entry is one whose
 * work is deriving a section changed past that sha, and it cannot tell that
 * work apart without the value.
 *
 * Read off the slice's own state file through the package's own writer, with
 * the cursor standing behind the tip — so the block carries a sha that is
 * derive's answer and not whatever `HEAD` happens to be.
 */
it("the inbox window hands the drain the derive cursor", () => {
  const walked = commit({ "spec/loop.md": "# Loop\n" }, "spec: a ruling");
  writeState({ derivedThrough: walked });
  const tip = commit({ "spec/loop.md": "# Loop\n\nAnd one more.\n" }, "spec: past it");
  const inbox = windows()[INBOX_PHASE];

  const args = inbox.args({ cwd: repo, flumeDir: stateRoot() });

  // Non-vacuity: the cursor really is behind the tip, so a block naming the
  // cursor cannot be one that named the tree it was rendered in.
  expect(walked).not.toBe(tip);
  expect(readPlanState(stateRoot(), "plan-derive")?.derivedThrough).toBe(walked);
  expect(inbox.dataKeys).toContain("DERIVE_CURSOR");
  expect(Object.keys(args).sort()).toEqual([...inbox.dataKeys].sort());
  expect(args["DERIVE_CURSOR"]).toContain(walked);
});

/**
 * And the cursor is a bound on what the drain files, never a reason to run:
 * nothing about it makes the slice live, so a cursor behind a spec commit
 * wakes derive and leaves the drain alone.
 */
it("the inbox window goes live on no state of the derive cursor", () => {
  commit({ "spec/loop.md": "# Loop\n" }, "spec: a ruling");
  writeState();
  const idle = windows()[INBOX_PHASE];
  // The control: the slice is quiet over this tree at all.
  expect(idle.live({ flumeDir: stateRoot(), pickable: true })).toBe(false);

  const walked = commit({ "spec/loop.md": "# Loop\n" }, "spec: another ruling");
  writeState({ derivedThrough: walked });
  commit({ "spec/loop.md": "# Loop\n\nPast it.\n" }, "spec: past the cursor");
  const windowSet = windows();

  // Derive is what that commit woke, which is what makes the inbox's silence
  // a reading of the cursor rather than a quiet tree.
  expect(windowSet["plan-derive"].live({ flumeDir: stateRoot(), pickable: true })).toBe(true);
  expect(windowSet[INBOX_PHASE].live({ flumeDir: stateRoot(), pickable: true })).toBe(false);
});

/**
 * The queue's own parse failure, the one window leg that is not a findings
 * source (`spec/harness.md`, *The gates the discipline needs*: no state of the
 * queue needs a hand edit).
 *
 * The engine runs a phase whose fence admits the ledger over an unparseable
 * queue with `pending: []` and the failure as a tick fact
 * (`readPendingForDecision`, `src/pendingLedger.ts`), and every slice this
 * package builds declares that fence. So the fact is what tells the slice that
 * repairs the queue from the two that would derive it away, and the arms below
 * are all written over one queue state that differs by that field alone.
 */

/** The engine's own decide-read fact, as `readPendingForDecision` reports one. */
const parseFailure = (): QueueParseFailure => ({
  path: ".flume/plan/pending",
  errors: [
    { file: "SOME-ENTRY.json", path: "tag", message: "Invalid input: expected string" },
  ],
});

it("a queue that fails to parse makes the inbox slice live", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const inbox = windows()[INBOX_PHASE];

  // Vacuity and control in one: no record waits, no refusal stands and the
  // declaration names no lane, so the window is shut over the same state root
  // — and `pickable` is false in both arms, because a tick over an unparseable
  // queue has nothing pickable by construction. What separates them is the
  // fact alone, which is the claim: an empty queue that never resolved is not
  // a drained one.
  const resolved = inbox.live({ flumeDir: stateRoot(), pickable: false });
  const failed = inbox.live({
    flumeDir: stateRoot(),
    pickable: false,
    queueParseFailure: parseFailure(),
  });

  expect({ resolved, failed }).toEqual({ resolved: false, failed: true });
});

it("the inbox render carries the queue's parse failure as the drain's input", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const failure = parseFailure();

  // Non-vacuity: the fact really carries an error, so the block below is
  // rendered over something.
  expect(failure.errors.length).toBeGreaterThan(0);

  const failed = windows()[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
    pending: [],
    queueParseFailure: failure,
  }).QUEUE_PARSE_FAILURE;

  // The file that did not resolve, and the engine's own error shape verbatim
  // — the drain is told what to repair, not merely that something is wrong.
  expect(failed).toContain(failure.path);
  expect(failed).toContain(`${failure.errors.length} error(s)`);
  // The block under that header is the engine's own error shape verbatim,
  // whole — so the drain reads every field the engine reported, not the two a
  // pair of needles happens to name.
  expect(parseFailureBlock(failed)?.join("\n")).toBe(
    JSON.stringify(failure.errors, null, 2),
  );

  // The control, over the same empty `pending`: a queue that resolved says so
  // rather than rendering an empty block, which is the text a tick that failed
  // to render the fact would produce.
  const healthy = windows()[INBOX_PHASE].args({
    cwd: repo,
    flumeDir: stateRoot(),
    pending: [],
  }).QUEUE_PARSE_FAILURE;
  expect(healthy).toContain("the queue parsed");
  // And it renders no failure block at all: the absence is that block's, read
  // through the same cut the populated arm above reads, never a path missing
  // from a render that would quote one.
  expect(parseFailureBlock(healthy)).toBeUndefined();
});

/**
 * The other half of the same fact: the two slices whose output *is* a derived
 * queue shut over one that did not parse, so the tick reaches the slice whose
 * rewrite is the repair rather than landing a queue with every entry dropped.
 */
it("the derive and sweep slices shut over a queue that did not parse", () => {
  const cursor = commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState({ derivedThrough: cursor, sweptThrough: cursor });
  // Past both cursors: the spec locus for derive, the sweep domain for sweep.
  commit(
    { "spec/loop.md": "# Loop\n", "src/b.ts": "export const b = 2;\n" },
    "spec: the loop, and a build commit beside it",
  );
  const built = windows();

  const live = (queueParseFailure?: QueueParseFailure) => ({
    derive: built["plan-derive"].live({
      flumeDir: stateRoot(),
      pickable: false,
      ...(queueParseFailure ? { queueParseFailure } : {}),
    }),
    sweep: built["plan-sweep"].live({
      flumeDir: stateRoot(),
      pickable: false,
      ...(queueParseFailure ? { queueParseFailure } : {}),
    }),
  });

  // Control: both windows really are open over this tree, so the shut verdict
  // below is the fact's doing and not an empty frontier's.
  expect({ open: live(), overFailure: live(parseFailure()) }).toEqual({
    open: { derive: true, sweep: true },
    overFailure: { derive: false, sweep: false },
  });
});

/**
 * The wake set over the real windows: without this the loop hibernates on a
 * queue that never resolved, because a parse failure reports nothing pickable
 * and every other leg reads a quiet disk.
 */
it("the default handoff names the inbox slice over a queue that did not parse", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");
  writeState();
  const handoff = defaultHandoff(
    planSliceWindows({
      declaration: declaration(),
      repoRoot: repo,
      stateRootRel: STATE_ROOT_REL,
    }),
    // The package's own tip read, composed as the chain factory composes it
    // (`harness/chain.ts`): this fixture's inbox queue is empty, so build
    // stays the live alternative every case below reads it as.
    () => inboxPending(tipRecords(repo, STATE_ROOT_REL)),
  );

  const base: TickResult = {
    phaseName: BUILD_PHASE,
    committed: false,
    gateResults: [],
    pendingAfter: [],
    pickableAfter: [],
    priorAttempts: new Map(),
    flumeDir: stateRoot(),
    configDir: stateRoot(),
    shippedTags: [],
    revertedTags: [],
  };

  // Vacuity: the same tick with a queue that resolved hibernates, so "inbox"
  // below is the parse failure's doing and not the set's only member.
  expect({
    resolved: handoff(base),
    failed: handoff({ ...base, queueParseFailure: parseFailure() }),
  }).toEqual({ resolved: [], failed: [INBOX_PHASE] });
});

/**
 * Every plan slice, with the state file an unreadable-artifact case corrupts
 * and the window argument that slice's own material rides.
 *
 * Each slice reads plan state on both legs — the derive its cursor, the sweep
 * its rotation, the inbox its lanes' drained-run stamps — and the two cases
 * below assert the same pair of claims over each. A table rather than three
 * pairs of cases, because the claim is about the shape of the read and not
 * about any one slice's fields.
 */
const STATE_READING_SLICES = [
  { slice: INBOX_PHASE, key: "CI_LANES" },
  { slice: "plan-derive", key: "SPEC_WINDOW" },
  { slice: "plan-sweep", key: "SWEEP_WINDOW" },
] as const satisfies readonly { slice: PlanSlice; key: string }[];

/**
 * A declaration with one CI lane, which is what puts the inbox slice's own
 * state file on its liveness path: a consumer declaring no lanes never reads
 * the drained-run stamps at all (`harness/ciLane.ts`).
 *
 * The lane is never read from a forge in either case below — both stop at the
 * unreadable stamps, and the control arms have no failing run to compare —
 * so no case here depends on a forge CLI being present or absent.
 */
const LANED = { ci: [{ name: "lint", workflow: "ci.yml", job: "test" }] };

/** Every slice's state written by the package's own writer, all three files. */
function writeEveryState(): void {
  writeState();
  writePlanState(stateRoot(), INBOX_PHASE, { drainedRuns: {} });
}

/** `slice`'s state file, replaced with bytes no JSON parse accepts. */
function corruptState(slice: PlanSlice): string {
  const path = planStatePath(stateRoot(), slice);
  writeFileSync(namespacedJoin(path), "not json{");
  return path;
}

/**
 * A liveness predicate runs inside the handoff's wake set, and that set walks
 * every slice: one throw out of one `live` leaves no phase woken at all —
 * build included — and the engine's consult declines the tick. The slice that
 * owns the unreadable file is the one tick that could rewrite it, so the
 * throw declines exactly the repair (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 */
it("a slice whose plan state file will not parse is live so the tick that can repair it runs", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");

  // Vacuity: every slice the package declares is armed here, so a fourth
  // slice cannot join the wake set without a case over its own state file.
  expect([...STATE_READING_SLICES].map((arm) => arm.slice).sort()).toEqual(
    [...PLAN_SLICES].sort(),
  );

  const readable: Record<string, boolean> = {};
  const unreadable: Record<string, boolean> = {};
  for (const arm of STATE_READING_SLICES) {
    // The control, with the one fact flipped: the same fixture under every
    // slice's own file written by the package's writer is shut, so what the
    // second arm reads is the corruption and not the tree.
    writeEveryState();
    const shut = windows(LANED)[arm.slice];
    readable[arm.slice] = shut.live({ flumeDir: stateRoot(), pickable: false });

    corruptState(arm.slice);
    const live = windows(LANED)[arm.slice];
    unreadable[arm.slice] = live.live({
      flumeDir: stateRoot(),
      pickable: false,
    });
  }

  expect({ readable, unreadable }).toEqual({
    readable: { [INBOX_PHASE]: false, "plan-derive": false, "plan-sweep": false },
    unreadable: { [INBOX_PHASE]: true, "plan-derive": true, "plan-sweep": true },
  });
});

/**
 * The other half of the bound: waking the slice is only honest if the tick it
 * wakes is told what could not be read. Each window renders the refusal every
 * uncomputable window spells (`windowRefusal`, `harness/sliceWindow.ts`),
 * naming the file the woken tick rewrites — never a throw out of
 * `promptArgs`, which the engine turns into a record only this slice's own
 * next tick reads.
 */
it("a slice whose plan state file will not parse renders the refusal naming the file rather than throwing", () => {
  commit({ "src/a.ts": "export const a = 1;\n" }, "build: a");

  const rendered: Record<string, string> = {};
  for (const arm of STATE_READING_SLICES) {
    writeEveryState();
    const path = corruptState(arm.slice);
    const args = windows(LANED)[arm.slice].args({
      cwd: repo,
      flumeDir: stateRoot(),
    });
    const block = args[arm.key] ?? "";
    // The block leads with the refusal, and names the file to repair — the
    // two halves a woken tick acts on. Asserted per arm rather than collected,
    // so a failure names the slice whose block was wrong.
    expect(block.startsWith("REFUSE: ")).toBe(true);
    expect(block).toContain(path);
    rendered[arm.slice] = block;
  }

  // Vacuity: every armed slice produced a block, so no arm passed on an
  // absent key that an empty string would have satisfied.
  expect(Object.keys(rendered).length).toBe(STATE_READING_SLICES.length);
});
