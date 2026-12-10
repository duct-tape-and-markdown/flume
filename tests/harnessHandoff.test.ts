/**
 * The harness package's default handoff (`spec/harness.md`, *The default
 * `handoff`*): the wake set it reads off one tick's reported facts, the one
 * slice that set leaves out, and the declaration that replaces it.
 *
 * Every case drives the real `defaultHandoff` over a real `TickResult`. The
 * facts it reads are the engine's own — `pickableAfter`, `phaseName`,
 * `committed`, `pendingAfter`, `priorAttempts` — so the fixtures here are
 * typed as `TickResult` rather than as the subset this module happens to
 * touch: a field the engine renames is a typecheck failure in these cases,
 * not a silently-undefined read.
 *
 * What the wake set does with a standing refusal is *carry it*, never
 * classify it: which modes only a plan slice can resolve is the inbox
 * window's question, and the two surfaces are held to one answer in
 * `tests/harnessWindows.test.ts`. So the cases below stand the inbox slice
 * up around the real classifier ({@link refusalReader}) and ask what the
 * handoff hands it.
 *
 * Each case carries its control — the same result with the one fact changed
 * — so "the inbox is in the set" is proven to be that fact's doing and not
 * the answer this handoff gives the whole fixture.
 *
 * The stop-flag cases run over a real temp state root, and ask about the
 * flag through the engine's own `stopFlagPath` — the accessor the supervisor
 * reads the flag back through (`src/loopSupervisor.ts`). A literal `"stop"`
 * here would pin the tester's spelling of the name rather than the one the
 * two real sides share. What they assert is an **absence**: the write the
 * mark earns rides build's per-span ship consult, which answers while the
 * wave is still open rather than from the result this module is handed once
 * the wave has drained (`harness/contractStop.ts`, exercised in
 * `tests/harnessChain.test.ts`). So the root a case hands over stays clean,
 * and the control for every absence here is that suite's own write.
 */

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CONTRACT_TOUCHING_FIELD,
  defaultHandoff,
  defaultRefusesEntry,
  inboxPending,
  recordFiles,
  resolveHandoff,
  tipRecords,
  type Handoff,
  type HandoffSlice,
  type InboxOnTip,
  type SliceWindow,
} from "../harness/index.ts";
import {
  BUILD_PHASE,
  INBOX_PHASE,
  type PlanSlice,
} from "../harness/declaration.ts";
import {
  INBOX_DIR_REL,
  RECORD_EXT,
  continuingNotePath,
  notePath,
  parkedNotePath,
} from "../harness/layout.ts";
import { standingRefusals } from "../harness/standingRefusal.ts";
import { entryDeclaredKey } from "../src/entryKey.ts";
import {
  buildNotShipped,
  entryAttemptKey,
  recordAttemptKey,
} from "../src/priorAttempts.ts";
import type {
  EntryRefusalContext,
  FanoutEntryOutcome,
  TickResult,
} from "../src/Phase.ts";
import { namespacedJoin, slugify, stopFlagPath } from "../src/paths.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import { PRIOR_ATTEMPT_MODES, type PriorAttempt } from "../src/Prompt.ts";

import { mkTempDirSync } from "./helpers/fixtureRoot.ts";
import { SPAWN_BUDGET_MS, gitOutSync } from "./helpers/subprocess.ts";

// The hold-back cases drive real repositories, and a git spawn is a spawn
// like any other: the lane's one budget, for its cases and its hooks alike,
// declared once for the file rather than inherited from the runner
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

const DERIVE = "plan-derive" as const satisfies PlanSlice;
const SWEEP = "plan-sweep" as const satisfies PlanSlice;

/** The state root every fixture reports, distinct enough to be recognized. */
const FLUME_DIR = "/tmp/flume-handoff-fixture/.flume";

/**
 * The same state root as the repository addresses it — the offset
 * `api.paths.stateRootRel` reports, which is the alphabet a commit's touched
 * paths arrive in and the one a build tick's notes are composed in.
 */
const STATE_ROOT_REL = ".flume";

/**
 * The package's per-entry refusal, bound over the state root above — the
 * binding the chain factory makes (`harness/chain.ts`), so no case here
 * reaches the predicate through a root the package would not have handed it.
 */
const refuses = defaultRefusesEntry(STATE_ROOT_REL);

/**
 * A drained inbox on the tip — what every case but the hold-back's below
 * reports, so build's name in a wake set is the pickable fact's doing and
 * never a record queue a fixture left unstated (`InboxOnTip`,
 * `harness/handoff.ts`).
 *
 * The cases that *are* about the hold-back hand over the package's own read
 * of a real repository instead ({@link tipHolding}).
 */
const NO_INBOX: InboxOnTip = () => false;

/** One queue entry — the handoff reads only whether the set is non-empty. */
const entry = (tag: string): PendingEntry => ({
  tag,
  gate: { kind: "open" },
  dependsOnForks: [],
  kind: "work",
  files: { new: [], edit: [], retire: [] },
});

function tickResult(overrides: Partial<TickResult> = {}): TickResult {
  return {
    phaseName: BUILD_PHASE,
    committed: true,
    gateResults: [],
    pendingAfter: [],
    pickableAfter: [],
    // A drained store is the neutral fixture: every case that is about a
    // refusal says so by putting a record in it.
    priorAttempts: new Map(),
    flumeDir: FLUME_DIR,
    configDir: "/tmp/flume-handoff-fixture/.flume",
    shippedTags: [],
    revertedTags: [],
    ...overrides,
  };
}

/**
 * The anchor the engine stamps on a fanout record (`priorAttemptRef`,
 * `src/priorAttempts.ts`): the `entry` keyspace, keyed by the tag's slug and
 * stamped with the declaration key of the entry {@link entry} builds for that
 * tag — which is the declaration every case here queues, so a record this
 * builds stands against the entry its case puts in `pendingAfter`.
 *
 * Both halves through the engine's own derivations rather than spelled here:
 * the classifier compares the declaration key as well as the identity, so a
 * record carrying neither, or carrying a hand-written one, would be judged
 * against a declaration no queue holds
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * Its own name because two builders take it — {@link record} for a body
 * written by hand, and the elided case below for one the real writer
 * produced — and a record filed under a second spelling of the identity
 * would be looked up by nothing the classifier walks.
 */
const entryAnchor = (tag: string) =>
  ({
    key: "entry",
    keyedAs: slugify(tag),
    declaredAs: entryDeclaredKey(entry(tag)),
    headSha: "0".repeat(40),
    at: "2026-09-16T00:00:00.000Z",
  }) as const;

/**
 * One standing prior-attempt record for `tag`, anchored as {@link entryAnchor}
 * says.
 *
 * Every mode, because the classifier the slices read discriminates on this
 * field and a fixture that can only build one of them judges the wake set
 * over one arm.
 *
 * `touched` is the footprint the engine records beside a declined ship — the
 * same list the `shipped` predicate was handed (`buildNotShipped`,
 * `src/priorAttempts.ts`) — and the `not-shipped` arm is the only one that
 * carries it, because it is the only mode whose two kinds differ in nothing
 * else. Empty by default, which is the footprint of a case that is about the
 * mode alone.
 */
function record(
  tag: string,
  mode: PriorAttempt["mode"],
  touched: readonly string[] = [],
): PriorAttempt {
  const anchored = entryAnchor(tag);
  switch (mode) {
    case "not-shipped":
      return {
        mode,
        mergedSha: "a".repeat(40),
        touchedPaths: [...touched],
        ...anchored,
      };
    case "clean-exit":
      return {
        mode,
        finalMessage: "nothing to do here",
        spanBase: "1".repeat(40), spanHead: "1".repeat(40),
        ...anchored,
      };
    case "gate-revert":
      return {
        mode,
        when: "afterCommit",
        gate: "tsc",
        message: "failed",
        diffStat: "",
        ...anchored,
      };
    case "platform-preempt":
      return { mode, failureClass: "timeout", ...anchored };
    case "render-refused":
      return { mode, failures: "span failed", ...anchored };
    case "tip-moved":
      return {
        mode,
        expectedTip: "b".repeat(40),
        observedTip: "c".repeat(40),
        ...anchored,
      };
  }
}

/**
 * The record store as a tick left it, filed under the engine's own key for
 * each record (`recordAttemptKey`, `src/priorAttempts.ts`) rather than under
 * the two halves of that key respelled here — the same keying `readAll`
 * files a real store under, so these fixtures cannot agree with the reader
 * on a spelling the engine does not use.
 */
const store = (
  ...records: readonly PriorAttempt[]
): ReadonlyMap<string, PriorAttempt> =>
  new Map(records.map((rec) => [recordAttemptKey(rec), rec]));

/** One fanout entry outcome, shipped clean unless a case says otherwise. */
const outcome = (
  overrides: Partial<FanoutEntryOutcome> = {},
): FanoutEntryOutcome => ({
  tag: "SOME-ENTRY",
  extension: {},
  committed: true,
  shipped: true,
  reverted: false,
  mergeOutcome: "merged",
  ...overrides,
});

/** A slice whose window is whatever the case says, recording what it was asked. */
function slice(
  name: PlanSlice,
  live: boolean | ((window: SliceWindow) => boolean) = false,
): HandoffSlice & { asked: SliceWindow[] } {
  const asked: SliceWindow[] = [];
  return {
    name,
    asked,
    live: (window) => {
      asked.push(window);
      return typeof live === "boolean" ? live : live(window);
    },
  };
}

/**
 * The inbox slice on the one leg these cases are about: a window that opens
 * over a standing refusal, read through the real `standingRefusals`
 * (`harness/standingRefusal.ts`) rather than a mode table respelled here.
 *
 * The rest of `inboxWindow`'s legs read a state root on disk, which this
 * file's fixtures are deliberately without — so the slice is stood up around
 * the classifier, and that the whole window agrees with the handoff over
 * every mode is the windows suite's case.
 */
const refusalReader = (): HandoffSlice & { asked: SliceWindow[] } =>
  slice(
    INBOX_PHASE,
    (window) => standingRefusals(STATE_ROOT_REL, window).length > 0,
  );

/** The package's three slices in order, each dead unless a case revives it. */
const sliceSet = (
  ...over: HandoffSlice[]
): HandoffSlice[] => {
  const byName = new Map<PlanSlice, HandoffSlice>(over.map((s) => [s.name, s]));
  return [INBOX_PHASE, DERIVE, SWEEP].map(
    (name) => byName.get(name) ?? slice(name, false),
  );
};

describe("the harness package's default handoff", () => {
  it("the default handoff names every live slice and build in one answer", () => {
    const handoff = defaultHandoff(
      sliceSet(slice(INBOX_PHASE, true), slice(SWEEP, true)),
      NO_INBOX,
    );

    // Two open windows and a pickable queue: three phases the next tick may
    // run, and nothing here to choose between them — which of them run at
    // once is the supervisor's budget, and which runs first is the chain's
    // declared order.
    const result = tickResult({ pickableAfter: [entry("READY")] });
    expect(result.pickableAfter.length).toBeGreaterThan(0);
    expect(handoff(result)).toEqual([INBOX_PHASE, SWEEP, BUILD_PHASE]);

    // The control, one fact at a time: each name in that answer is the leg
    // that put it there, not a set this handoff returns for any fixture.
    const noSweep = defaultHandoff(sliceSet(slice(INBOX_PHASE, true)), NO_INBOX);
    expect(noSweep(result)).toEqual([INBOX_PHASE, BUILD_PHASE]);
    expect(handoff(tickResult({ pickableAfter: [] }))).toEqual([
      INBOX_PHASE,
      SWEEP,
    ]);
  });

  it("the default handoff names build when no slice is live and the engine reports a pickable entry", () => {
    const handoff = defaultHandoff(sliceSet(), NO_INBOX);

    const result = tickResult({
      pendingAfter: [entry("READY"), entry("BLOCKED")],
      pickableAfter: [entry("READY")],
    });

    // The pickable set the engine reported is what is read — not the queue
    // beside it, which here holds an entry the dispatcher did not pick.
    expect(result.pickableAfter.map((e) => e.tag)).toEqual(["READY"]);
    expect(handoff(result)).toEqual([BUILD_PHASE]);
  });

  it("the default handoff hibernates when no slice is live and nothing is pickable", () => {
    const handoff = defaultHandoff(sliceSet(), NO_INBOX);

    // A queue that still holds an entry the dispatcher did not report as
    // pickable is the case hibernation must survive: reading `pendingAfter`
    // here instead would wake build over work it cannot take.
    const result = tickResult({
      pendingAfter: [entry("BLOCKED")],
      pickableAfter: [],
    });

    expect(handoff(result)).toEqual([]);
  });

  it("the default handoff routes a walled entry to the inbox off the reported record set", () => {
    const handoff = defaultHandoff(sliceSet(refusalReader()), NO_INBOX);
    const queued = {
      pendingAfter: [entry("PARKED")],
      pickableAfter: [entry("PARKED")],
    };

    // A commit that landed and passed every gate which `shipped` declined:
    // the park. Its reason is in the note the tick wrote, and only a plan
    // slice can act on it — so the inbox joins the set. Build stays in it:
    // the walled entry is held back per entry, and the queue's other work is
    // still the wave's.
    //
    // The evidence is the store the engine reports, never this wave's own
    // fates: the tick below reports a clean wave — `committed`, no
    // `noCommit`, every entry `merged` — so an answer carrying the inbox can
    // only have come off the record.
    const parked = tickResult({
      ...queued,
      priorAttempts: store(record("PARKED", "not-shipped")),
      entries: [outcome({ tag: "PARKED" })],
    });
    expect(parked.noCommit).toBeUndefined();
    expect(parked.entries!.every((e) => e.mergeOutcome === "merged")).toBe(true);
    expect(parked.priorAttempts.size).toBe(1);
    expect(handoff(parked)).toEqual([INBOX_PHASE, BUILD_PHASE]);

    // The control, one fact at a time: the same tick with the store drained
    // — which is what a clean ship leaves behind — keeps the inbox out.
    expect(handoff(tickResult({ ...queued, entries: [outcome({ tag: "PARKED" })] }))).toEqual([
      BUILD_PHASE,
    ]);

    // And a record whose entry has left the queue is not this slice's work:
    // it outlived what it was about, so the same record over a drained queue
    // wakes nobody.
    const departed = tickResult({
      pendingAfter: [],
      pickableAfter: [],
      priorAttempts: store(record("PARKED", "not-shipped")),
    });
    expect(departed.priorAttempts.size).toBe(1);
    expect(handoff(departed)).toEqual([]);
  });

  it("a build tick whose prompt never rendered wakes no producer", () => {
    const handoff = defaultHandoff(sliceSet(refusalReader()), NO_INBOX);
    const queued = {
      pendingAfter: [entry("UNRENDERABLE")],
      pickableAfter: [entry("UNRENDERABLE")],
    };
    const walled = tickResult({
      ...queued,
      committed: false,
      noCommit: "render-refused",
      priorAttempts: store(record("UNRENDERABLE", "render-refused")),
    });

    // A prompt whose spans and hooks did not resolve: no agent ran, nothing
    // was decided about the entry, and the section's enumeration of what a
    // producer resolves does not name it (`spec/harness.md`, *The default
    // `handoff`*) — so the drain, which would have nothing to file off this
    // record, stays out of the set. The entry is the next wave's, which is
    // also what the per-entry refusal says about it: one table, both surfaces
    // (`harness/standingRefusal.ts`).
    expect(handoff(walled)).toEqual([BUILD_PHASE]);

    // The control, one fact at a time: the same tick whose record is a
    // declined ship wakes the drain, so the answer above is this record's mode
    // and not a wake set that never names the inbox. Both the tick's fate and
    // the record it left move together, because the engine stamps the one onto
    // the other.
    const parked = tickResult({
      ...queued,
      committed: true,
      priorAttempts: store(record("UNRENDERABLE", "not-shipped")),
      entries: [
        outcome({ tag: "UNRENDERABLE", shipped: false, mergeOutcome: "not-shipped" }),
      ],
    });
    expect(handoff(parked)).toEqual([INBOX_PHASE, BUILD_PHASE]);
  });

  it("the slice that just ran and committed nothing is not re-woken", () => {
    const handoff = defaultHandoff(
      sliceSet(slice(DERIVE, true), slice(SWEEP, true)),
      NO_INBOX,
    );
    const ran = { phaseName: DERIVE, pickableAfter: [entry("READY")] };

    // Committed nothing: its window is open for the reason it was open last
    // tick, so naming itself would spend the run on the same wall. Its live
    // sibling and build are in the answer regardless — the exception takes
    // one name out of the set, it does not collapse the set to one.
    expect(handoff(tickResult({ ...ran, committed: false }))).toEqual([
      SWEEP,
      BUILD_PHASE,
    ]);

    // Committed: a window larger than one tick's budget is progress, and the
    // slice re-wakes itself beside the same two.
    expect(handoff(tickResult({ ...ran, committed: true }))).toEqual([
      DERIVE,
      SWEEP,
      BUILD_PHASE,
    ]);

    // And the exception is the slice's, never build's: a wave that committed
    // nothing because a gate reverted it is the one the next tick retries.
    expect(
      handoff(
        tickResult({
          phaseName: BUILD_PHASE,
          committed: false,
          noCommit: "gate-revert",
          pickableAfter: [entry("READY")],
        }),
      ),
    ).toEqual([DERIVE, SWEEP, BUILD_PHASE]);
  });

  it("a declared handoff is resolved per phase, never wholesale", () => {
    const slices = sliceSet(slice(INBOX_PHASE, true));
    const declaredBuild: Handoff = () => [SWEEP];
    const declared = { [BUILD_PHASE]: declaredBuild };

    // The default would name the live inbox slice for either phase; the
    // declaration replaces that decision outright for the phase it names.
    expect(defaultHandoff(slices, NO_INBOX)(tickResult())).toEqual([INBOX_PHASE]);
    expect(
      resolveHandoff({
        phase: BUILD_PHASE,
        declared,
        slices,
        inboxOnTip: NO_INBOX,
      })(tickResult()),
    ).toEqual([SWEEP]);

    // Per phase: a phase the declaration does not name keeps the package's
    // own answer rather than inheriting build's override.
    expect(
      resolveHandoff({
        phase: INBOX_PHASE,
        declared,
        slices,
        inboxOnTip: NO_INBOX,
      })(
        tickResult({ phaseName: INBOX_PHASE, committed: true }),
      ),
    ).toEqual([INBOX_PHASE]);

    // No declaration at all is the default, same as naming no phase.
    expect(
      resolveHandoff({ phase: BUILD_PHASE, slices, inboxOnTip: NO_INBOX })(
        tickResult(),
      ),
    ).toEqual([INBOX_PHASE]);
  });

  it("a consumer's declared handoff replaces the wake set and still runs beneath the per-entry refusal", () => {
    const slices = sliceSet(slice(INBOX_PHASE, true), slice(SWEEP, true));
    const declaredBuild: Handoff = () => [SWEEP];
    const result = tickResult({ pickableAfter: [entry("READY")] });

    // What the declaration displaces, stated: the package's answer for this
    // same result names three phases, and the consumer's names one.
    expect(defaultHandoff(slices, NO_INBOX)(result)).toEqual([
      INBOX_PHASE,
      SWEEP,
      BUILD_PHASE,
    ]);
    expect(
      resolveHandoff({
        phase: BUILD_PHASE,
        declared: { [BUILD_PHASE]: declaredBuild },
        slices,
        inboxOnTip: NO_INBOX,
      })(result),
    ).toEqual([SWEEP]);

    // And what it does not displace: the per-entry refusal is the package's
    // floor on the chain's own surface, so an entry walled at this very tip
    // is no more dispatchable for the consumer having named build's next
    // phases itself. Re-dispatching it is the same outcome whoever schedules.
    const head = "9".repeat(40);
    const walled: PriorAttempt = {
      mode: "clean-exit",
      finalMessage: "nothing to do here",
      spanBase: "1".repeat(40),
      spanHead: "1".repeat(40),
      key: "entry",
      keyedAs: "ready",
      declaredAs: entryDeclaredKey(entry("READY")),
      headSha: head,
      at: "2026-09-16T00:00:00.000Z",
    };
    const ctx = {
      entry: entry("READY"),
      headSha: head,
      declaredAs: entryDeclaredKey(entry("READY")),
    };
    expect(refuses({ ...ctx, priorAttempt: walled })).toBe(true);

    // Non-vacuity for that floor: the same predicate hands over an entry
    // nothing has walled on, so the refusal above is the record's doing.
    expect(refuses(ctx)).toBe(false);
  });
});

describe("the default handoff's reading of the engine's facts", () => {
  it("a standing refusal left by a plan tick puts the inbox slice in the wake set", () => {
    const handoff = defaultHandoff(sliceSet(refusalReader()), NO_INBOX);
    const queued = {
      pendingAfter: [entry("PARKED")],
      pickableAfter: [entry("PARKED")],
      priorAttempts: store(record("PARKED", "not-shipped")),
    };

    // The record outlives the wave that wrote it, so which phase happens to
    // report it decides nothing: a plan slice's own tick reports the same
    // store, and the entry behind it is still waiting on a producer.
    const planTick = tickResult({ ...queued, phaseName: DERIVE });
    expect(planTick.phaseName).not.toBe(BUILD_PHASE);
    expect(handoff(planTick)).toEqual([INBOX_PHASE, BUILD_PHASE]);

    // The same answer off a build tick: the set is one window's reading of
    // the facts the tick reported, never a branch on who reported them.
    expect(handoff(tickResult({ ...queued }))).toEqual([
      INBOX_PHASE,
      BUILD_PHASE,
    ]);

    // The control, one fact at a time: the same plan tick with the store
    // drained keeps the inbox out, so the name above is the record's doing
    // and not the phase's.
    expect(
      handoff(
        tickResult({ ...queued, phaseName: DERIVE, priorAttempts: new Map() }),
      ),
    ).toEqual([BUILD_PHASE]);
  });

  it("reads a refusal off one entry of a wave whose siblings shipped", () => {
    const handoff = defaultHandoff(sliceSet(refusalReader()), NO_INBOX);

    // A wave where anything shipped reports no wave-level `noCommit` at all,
    // and the shipped entry's own record is cleared — so the only thing left
    // saying a producer is owed anything is the sibling's standing record.
    const mixed = tickResult({
      shippedTags: ["SHIPPED"],
      pendingAfter: [entry("REFUSED")],
      pickableAfter: [entry("REFUSED")],
      priorAttempts: store(record("REFUSED", "clean-exit")),
      entries: [
        outcome({ tag: "SHIPPED" }),
        outcome({ tag: "REFUSED", committed: false, shipped: false, noCommit: "clean-exit" }),
      ],
    });
    expect(mixed.noCommit).toBeUndefined();
    expect(handoff(mixed)).toEqual([INBOX_PHASE, BUILD_PHASE]);
  });

  it("asks each slice's window with every fact the tick reported and nothing else", () => {
    const inbox = slice(INBOX_PHASE, false);
    const handoff = defaultHandoff(sliceSet(inbox), NO_INBOX);
    const queue = [entry("READY")];
    const records = store(record("READY", "not-shipped"));

    handoff(
      tickResult({
        pendingAfter: queue,
        pickableAfter: queue,
        priorAttempts: records,
      }),
    );

    // The whole window, not a subset of it: a slice's liveness leg reads the
    // queue and the store off this object, so a fact the handoff failed to
    // carry is a window answering `false` where the same slice's `shouldRun`
    // consult answers `true` — and nothing about either verdict would say so.
    expect(inbox.asked).toEqual([
      {
        flumeDir: FLUME_DIR,
        pickable: true,
        pending: queue,
        priorAttempts: records,
      },
    ]);

    // The control, one fact at a time: a tick reporting nothing pickable and
    // an empty pair hands the same four fields with the values it has.
    handoff(tickResult({ pickableAfter: [] }));
    expect(inbox.asked[1]).toEqual({
      flumeDir: FLUME_DIR,
      pickable: false,
      pending: [],
      priorAttempts: new Map(),
    });
  });
});

describe("the default handoff after a contract-touching ship", () => {
  let flumeDir: string;

  beforeEach(() => {
    flumeDir = mkTempDirSync("flume-handoff-stop-");
  });
  afterEach(() => {
    rmSync(flumeDir, { recursive: true, force: true });
  });

  /** Whether the graceful-stop flag stands in this case's state root. */
  const stopped = (): boolean => existsSync(namespacedJoin(stopFlagPath(flumeDir)));

  /** A build wave over the case's real state root, with work still queued. */
  const wave = (...entries: FanoutEntryOutcome[]): TickResult =>
    tickResult({
      flumeDir,
      shippedTags: entries.filter((e) => e.shipped).map((e) => e.tag),
      pickableAfter: [entry("READY")],
      entries,
    });

  /** The wave these cases are about: one marked entry, shipped clean. */
  const marked = (): TickResult =>
    wave(outcome({ tag: "CONTRACT", extension: { [CONTRACT_TOUCHING_FIELD]: true } }));

  it("the default handoff writes no stop flag after a contract-touching ship", () => {
    const handoff = defaultHandoff(sliceSet(), NO_INBOX);
    const shipped = marked();

    // The fact the old write keyed on is on this result and reads true, so
    // the absence below is this module declining to write and not a fixture
    // the mark never reached: the wave shipped a marked entry.
    expect(
      (shipped.entries ?? []).filter(
        (e) => e.shipped && e.extension[CONTRACT_TOUCHING_FIELD] === true,
      ),
    ).toHaveLength(1);

    // The wake set is the whole of the answer. The run still ends — the stop
    // went down at the ship consult inside that merge, ahead of the refill
    // that reads it (`contractStop.ts`, `tests/harnessChain.test.ts`) — and
    // by the time this handoff runs, every refill the write exists for has
    // long since read the flag.
    expect(handoff(shipped)).toEqual([BUILD_PHASE]);
    expect(stopped()).toBe(false);
  });

  it("a consumer's declared handoff is the whole answer, with nothing beneath it", () => {
    const declared: Handoff = () => [];
    const handoff = resolveHandoff({
      phase: BUILD_PHASE,
      declared: { [BUILD_PHASE]: declared },
      slices: sliceSet(),
      inboxOnTip: NO_INBOX,
    });

    // Handed back itself, not wrapped: the package composes nothing over a
    // declared handoff now that its floors live where a declaration cannot
    // reach them — the chain's `refusesEntry` and build's `shipped`.
    expect(handoff).toBe(declared);
    expect(handoff(marked())).toEqual([]);
    expect(stopped()).toBe(false);
  });

  it("a singleton slice's tick writes no stop flag", () => {
    const handoff = defaultHandoff(sliceSet(slice(DERIVE, true)), NO_INBOX);

    // A plan slice reports no `entries` at all — and nothing here reads them
    // anyway, which is what the two cases above just established.
    const planned = tickResult({ flumeDir, phaseName: DERIVE, committed: true });
    expect(planned.entries).toBeUndefined();
    expect(handoff(planned)).toEqual([DERIVE]);
    expect(stopped()).toBe(false);
  });
});

/**
 * The per-entry half of the same routing decision (`spec/harness.md`, *The
 * default `handoff`*): which entries the engine may hand a build wave, judged
 * from the record it already read and the declaration it read that record
 * against.
 *
 * Every case drives the real `defaultRefusesEntry`, bound over the state root
 * the chain factory binds it over ({@link refuses}), against a real
 * `EntryRefusalContext` — the shape the engine composes at selection
 * (`bindEntryRefusal`, `src/selection.ts`) — with records built through the
 * engine's own `PriorAttempt` union and keyed through the engine's own
 * `entryDeclaredKey` (`src/entryKey.ts`), so neither a field it renames nor a
 * key it derives differently can leave a case green on the tester's own
 * spelling.
 *
 * The two declined-ship cases carry that through to the note paths: which of
 * the two a `not-shipped` record declared is read off the footprint the engine
 * recorded, composed by `layout.ts` rather than spelled here, so a case cannot
 * agree with the refusal on a path no build tick writes.
 *
 * Each refusal carries its control: the same record with the one fact changed
 * — a different declaration, a different mode — so "refused" is proven to be
 * that fact's doing rather than the predicate's answer for the whole fixture.
 */
describe("the default handoff's per-entry refusal", () => {
  /** The tip the first selection below is taken at. */
  const HEAD = "9".repeat(40);

  /** A later tip: an operator commit has landed since the record was written. */
  const MOVED = "1".repeat(40);

  /** The entry every case is about, as a producer first declared it. */
  const DECLARED = entry("SOME-ENTRY");

  /**
   * The same entry after a producer rewrote it — the reconciliation the
   * refusal is waiting for, and the only kind of change that lifts it.
   */
  const REWRITTEN: PendingEntry = {
    ...DECLARED,
    summary: "re-scoped: the fence the first attempt asked for",
  };

  /**
   * One prior-attempt record standing against the given declaration, minted
   * through the engine's own union. Exhaustive over `PriorAttempt["mode"]`, so
   * a mode the engine adds must be given a fixture here before these cases can
   * judge it.
   *
   * `headSha` is the tip the record was written at, defaulting to the one the
   * first selection is taken at: a case about a moved tip moves the *selection*
   * instead, which is what actually happens when a commit lands.
   *
   * `touched` is the footprint beside a declined ship, carried by the
   * `not-shipped` arm alone because it is the only mode whose two kinds — the
   * park and the continuation — differ in nothing else. Empty by default,
   * which is a footprint stating neither note.
   */
  function attempt(
    mode: PriorAttempt["mode"],
    declaration: PendingEntry = DECLARED,
    touched: readonly string[] = [],
  ): PriorAttempt {
    const anchor = {
      key: "entry" as const,
      keyedAs: "some-entry",
      declaredAs: entryDeclaredKey(declaration),
      headSha: HEAD,
      at: "2026-09-16T00:00:00.000Z",
    };
    switch (mode) {
      case "clean-exit":
        return {
          mode,
          finalMessage: "nothing to do here",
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
      case "not-shipped":
        return {
          mode,
          mergedSha: "a".repeat(40),
          touchedPaths: [...touched],
          ...anchor,
        };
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
   * The context the engine composes for one entry at one tip — both keys read
   * off the engine's own derivation, never spelled here.
   */
  const context = (
    priorAttempt?: PriorAttempt,
    over: { entry?: PendingEntry; headSha?: string } = {},
  ): EntryRefusalContext => {
    const subject = over.entry ?? DECLARED;
    return {
      entry: subject,
      ...(priorAttempt ? { priorAttempt } : {}),
      headSha: over.headSha ?? HEAD,
      declaredAs: entryDeclaredKey(subject),
    };
  };

  it("an entry whose latest clean exit stands against its current declaration is not handed to build", () => {
    const record = attempt("clean-exit");

    // Non-vacuity: the record really does stand against the declaration this
    // selection is about, so the refusal below is the comparison and not a
    // predicate that refuses every clean exit it sees.
    expect(record.declaredAs).toBe(entryDeclaredKey(DECLARED));

    expect(refuses(context(record))).toBe(true);
  });

  it("a standing build refusal survives an operator commit that moves the tip", () => {
    // An operator commit, a docs fix, a sibling entry shipping: the tip the
    // selection is taken at is no longer the tip the record was written at,
    // and nothing about the entry was reconciled. The refusal is about the
    // declaration, so it still stands — a build wave re-offered this entry
    // would read exactly what the last one declined.
    const record = attempt("clean-exit");
    const moved = context(record, { headSha: MOVED });

    // Non-vacuity: the tip really did move, and the declaration really did
    // not — the two halves this case separates.
    expect(moved.headSha).not.toBe(record.headSha);
    expect(moved.declaredAs).toBe(record.declaredAs);

    expect(refuses(moved)).toBe(true);
  });

  it("a producer's rewrite of the refused entry lifts the refusal", () => {
    // The reconciliation the refusal was waiting for: the producer read the
    // record and re-scoped the entry. The rewrite hashes to a new key, the
    // record no longer stands against what the queue declares, and the entry
    // is the wave's again with no tip having moved and nobody hand-editing a
    // record.
    const record = attempt("clean-exit");
    const rewritten = context(record, { entry: REWRITTEN });

    // Non-vacuity: the rewrite really did re-key the entry, and the tip
    // really did not move.
    expect(rewritten.declaredAs).not.toBe(record.declaredAs);
    expect(rewritten.headSha).toBe(record.headSha);

    expect(refuses(rewritten)).toBe(false);

    // The control: the same record against the declaration it was written
    // for is still refused, so the lift above is the rewrite's doing.
    expect(refuses(context(record))).toBe(true);
  });

  it("an entry whose latest attempt is a gate revert is handed to build", () => {
    // The declaration matches; the mode does not. A reverted commit left the
    // gate's own verdict on the record, which is a fact the next attempt
    // reads without any producer touching the entry.
    expect(refuses(context(attempt("gate-revert")))).toBe(false);
  });

  it("every mode but a clean exit and a declined ship is handed to build against the same declaration", () => {
    const REFUSED = ["clean-exit", "not-shipped"] as const;
    const modes = PRIOR_ATTEMPT_MODES.filter(
      (mode) => !REFUSED.includes(mode as (typeof REFUSED)[number]),
    );

    // Non-vacuity: the sweep judges the engine's whole roster minus the two
    // refused modes, so a roster that collapsed would pass over nothing.
    expect(modes.length).toBeGreaterThan(0);

    expect(modes.filter((mode) => refuses(context(attempt(mode))))).toEqual([]);
  });

  /**
   * The footprint a build tick's own commit carries when it put the work down
   * — the note path composed by `layout.ts`, the same spelling the `shipped`
   * predicate reads and the classifier reads back, so neither case below
   * agrees with the refusal on a path the package does not write
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*).
   */
  const putDown = (note: (root: string, tag: string) => string) =>
    attempt("not-shipped", DECLARED, ["src/a.ts", note(STATE_ROOT_REL, DECLARED.tag)]);

  it("the default refusal holds back an entry whose latest prior attempt parked", () => {
    const park = putDown(parkedNotePath);

    // Non-vacuity: the record really does stand against the declaration this
    // selection is about, so the refusal below is the comparison and not a
    // predicate that refuses every declined ship it sees.
    expect(park.declaredAs).toBe(entryDeclaredKey(DECLARED));

    expect(refuses(context(park))).toBe(true);

    // The same reconciliation lifts it: a producer that re-scoped the entry
    // re-keys it, and the park no longer stands against what the queue
    // declares.
    expect(refuses(context(park, { entry: REWRITTEN }))).toBe(false);
  });

  it("the default refusal hands back an entry whose latest prior attempt wrote a continuation", () => {
    const continued = putDown(continuingNotePath);

    // Non-vacuity: the two footprints differ in exactly the note path, and the
    // continuation's record stands against this declaration just as the park's
    // does — so "handed back" below is where the tick wrote its note, and
    // never the mode the two share or a record the predicate never read.
    const park = putDown(parkedNotePath);
    expect(continued.mode).toBe(park.mode);
    expect(continued.declaredAs).toBe(entryDeclaredKey(DECLARED));
    expect(parkedNotePath(STATE_ROOT_REL, DECLARED.tag)).not.toBe(
      continuingNotePath(STATE_ROOT_REL, DECLARED.tag),
    );

    expect({
      continued: refuses(context(continued)),
      parked: refuses(context(park)),
    }).toEqual({ continued: false, parked: true });
  });

  it("an entry nothing has attempted yet is handed to build", () => {
    // A first attempt carries no record at all — the engine passes one only
    // where one stands (`bindEntryRefusal`, `src/selection.ts`).
    const first = context();
    expect(first).not.toHaveProperty("priorAttempt");
    expect(refuses(first)).toBe(false);
  });
});

/**
 * The two statements a declined ship can be, and the opposite ways they route
 * (`spec/harness.md`, *A tick puts work down*).
 *
 * Both cases drive the real `defaultHandoff` over the real classifier, and
 * differ in exactly one path in the record's footprint — which is the whole
 * of what a build tick said. The note paths are composed by `layout.ts`, the
 * same spelling the `shipped` predicate reads and the classifier reads back,
 * so no case here agrees with the reader on a path the package does not
 * write (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 *
 * Top-level rather than inside this file's describes: the wake set is not
 * the only subject — the classifier's own verdict is asserted beside it, so
 * a handoff that happened to answer right over a misclassified record cannot
 * carry either case.
 */
it("a not-shipped record whose commit wrote a continuing note is not a standing refusal", () => {
  const handoff = defaultHandoff(sliceSet(refusalReader()), NO_INBOX);
  const tag = "CONTINUED";
  const queued = { pendingAfter: [entry(tag)], pickableAfter: [entry(tag)] };

  // A green segment landed, the rest declared another build tick's: the
  // commit carries its work and the continuation it wrote beside it.
  const continued = tickResult({
    ...queued,
    priorAttempts: store(
      record(tag, "not-shipped", [
        "src/a.ts",
        continuingNotePath(STATE_ROOT_REL, tag),
      ]),
    ),
    entries: [outcome({ tag, shipped: false, mergeOutcome: "not-shipped" })],
  });

  // Vacuity: the record is standing and entry-keyed to a tag the queue still
  // carries, so it reaches the classifier — "not a refusal" below is the
  // note's doing and not a store the walk never looked in.
  expect(continued.priorAttempts.size).toBe(1);
  expect(
    continued.priorAttempts.get(entryAttemptKey(continued.pendingAfter[0]!)),
  ).toBeDefined();

  expect({
    standing: standingRefusals(STATE_ROOT_REL, {
      pending: continued.pendingAfter,
      priorAttempts: continued.priorAttempts,
      claimed: continued.claimedTags,
    }),
    // Build carries the entry on from here — its span is on the trunk and the
    // queue still holds it — and the drain is woken by nothing, because a
    // continuation states nothing plan can reconcile.
    woke: handoff(continued),
  }).toEqual({ standing: [], woke: [BUILD_PHASE] });
});

it("a not-shipped record whose commit wrote a park note is a standing refusal", () => {
  const handoff = defaultHandoff(sliceSet(refusalReader()), NO_INBOX);
  const tag = "PARKED-WITH-A-NOTE";
  const queued = { pendingAfter: [entry(tag)], pickableAfter: [entry(tag)] };

  // The same mode, the same shape of footprint, the one path changed: a park
  // is the entry the tick could not do, and its reason is only plan's to act
  // on.
  const park = record(tag, "not-shipped", [
    "src/a.ts",
    parkedNotePath(STATE_ROOT_REL, tag),
  ]);
  const parked = tickResult({
    ...queued,
    priorAttempts: store(park),
    entries: [outcome({ tag, shipped: false, mergeOutcome: "not-shipped" })],
  });

  // Vacuity: the two note paths really are distinct, so the case is about
  // which one the commit touched rather than about one path under two names.
  expect(parkedNotePath(STATE_ROOT_REL, tag)).not.toBe(
    continuingNotePath(STATE_ROOT_REL, tag),
  );
  expect(parked.priorAttempts.size).toBe(1);

  expect({
    standing: standingRefusals(STATE_ROOT_REL, {
      pending: parked.pendingAfter,
      priorAttempts: parked.priorAttempts,
      claimed: parked.claimedTags,
    }),
    // The drain joins the set, and build stays in it: the walled entry is
    // held back per entry and the queue's other work is still the wave's.
    woke: handoff(parked),
  }).toEqual({ standing: [park], woke: [INBOX_PHASE, BUILD_PHASE] });
});

/**
 * The third kind of footprint: one the record's own writer cut.
 *
 * `buildNotShipped` bounds `touchedPaths` and states the remainder as
 * `omittedPaths` (`src/priorAttempts.ts`), so a commit wide enough can push
 * its own note past the bound and leave the classifier reading a list the
 * deciding path is missing from. The safe direction is the park — the drain
 * opens on a record that states its own elision rather than a continuation
 * being inferred from an absence — and nothing pinned it.
 *
 * The elision is the real writer's, never a hand-set `omittedPaths`: a
 * fixture that stamped the field itself would agree with the classifier on a
 * cut the engine never makes (`.claude/rules/engineering.md`, *A seam gate
 * reads what the real writer wrote*).
 */

/** The widest footprint {@link elidedFootprint} will ask the writer for. */
const MAX_FOOTPRINT_SEARCH = 1 << 16;

/**
 * A declined ship whose footprint ends in `tail` and is wide enough that the
 * writer elides it — whatever bound the engine holds, which is the engine's
 * and is exported nowhere.
 *
 * Doubles until the writer states an omission, and refuses rather than
 * searching forever: a writer that stopped bounding is a fact this case must
 * say out loud, since the cut it is about would no longer happen
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
function elidedFootprint(tail: string): ReturnType<typeof buildNotShipped> {
  for (let width = 64; width <= MAX_FOOTPRINT_SEARCH; width *= 2) {
    const filler = Array.from({ length: width }, (_, i) => `src/f${i}.ts`);
    const built = buildNotShipped("a".repeat(40), [...filler, tail]);
    if (built.omittedPaths !== undefined) return built;
  }
  throw new Error(
    `buildNotShipped elided nothing from ${MAX_FOOTPRINT_SEARCH} paths: the bound this case is about is gone`,
  );
}

it("a not-shipped record whose touchedPaths was elided stays a standing refusal", () => {
  const handoff = defaultHandoff(sliceSet(refusalReader()), NO_INBOX);
  const tag = "WIDE-CONTINUATION";
  const note = continuingNotePath(STATE_ROOT_REL, tag);

  // The commit a continuing tick would write, widened past the record's
  // bound: the note is in the footprint the predicate was handed and out of
  // the one the record carries.
  const elided = { ...elidedFootprint(note), ...entryAnchor(tag) };
  const wide = tickResult({
    pendingAfter: [entry(tag)],
    pickableAfter: [entry(tag)],
    priorAttempts: store(elided),
    entries: [outcome({ tag, shipped: false, mergeOutcome: "not-shipped" })],
  });

  // Vacuity: the writer really cut the list, and really cut the one path the
  // classification turns on — so the verdict below is the elision's doing
  // and not a note the case forgot to put in.
  expect(elided.omittedPaths).toBeGreaterThan(0);
  expect(elided.touchedPaths).not.toContain(note);
  expect(wide.priorAttempts.get(entryAttemptKey(wide.pendingAfter[0]!))).toBe(
    elided,
  );

  expect({
    standing: standingRefusals(STATE_ROOT_REL, {
      pending: wide.pendingAfter,
      priorAttempts: wide.priorAttempts,
      claimed: wide.claimedTags,
    }),
    // Plan's to resolve: the drain is woken, and what it reads is the record
    // whole, `omittedPaths` included, so the elision is visible to the only
    // phase that can act on it.
    woke: handoff(wide),
  }).toEqual({ standing: [elided], woke: [INBOX_PHASE, BUILD_PHASE] });
});

/**
 * The wake's other exception (`spec/harness.md`, *The default `handoff`*):
 * build is not woken while an inbox record stands on the tip, whichever phase
 * reported the result, so the drain runs before any wave opens and that wave
 * is cut from a queue the record may have replanned.
 *
 * Driven over **real repositories and the package's own read** of them
 * ({@link tipHolding}) rather than a boolean a case hands the handoff: what
 * these cases claim is which record queue the hold-back reads, and a stubbed
 * answer would re-author that selection by the tester's hand
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * Top-level like the two cases above, because each asserts the tip read
 * beside the wake set: a handoff that answered right over a tree holding
 * nothing would carry neither.
 */

/** Every tip fixture a case minted, removed after it. */
const tips: string[] = [];

afterEach(() => {
  while (tips.length > 0) rmSync(tips.pop()!, { recursive: true, force: true });
});

/** One operator's finding, under the inbox queue a build tick never writes to. */
const INBOX_RECORD =
  `${STATE_ROOT_REL}/${INBOX_DIR_REL}/2026-12-10-a-finding${RECORD_EXT}`;

/**
 * A repository whose tip holds exactly `records`, and the tip read the chain
 * factory composes over one (`tipRecords`, `inboxPending`,
 * `harness/records.ts`) — over the repo root git is asked at and the state
 * root's own repo-relative offset, which is how `chain.ts` composes it.
 *
 * `asked` counts the times the wake set consulted the read, which is the only
 * way a case can say the leg was *not* consulted; `records` is the whole
 * queue listing, so a case asserting no inbox record stands can first prove
 * the tip holds records at all.
 */
function tipHolding(records: readonly string[]): {
  readonly onTip: InboxOnTip;
  readonly asked: () => number;
  readonly standing: () => boolean;
  readonly records: () => readonly string[];
  readonly drain: () => void;
} {
  const repo = mkTempDirSync("flume-handoff-tip-");
  tips.push(repo);
  const git = (...args: string[]): string => gitOutSync(repo, args);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "handoff@example.test");
  git("config", "user.name", "Handoff Fixture");
  git("config", "commit.gpgsign", "false");
  for (const rel of records) {
    const file = join(repo, ...rel.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "# a record\n");
  }
  // One tracked path either way, so the empty-queue fixture is a tip a read
  // can be made over rather than a repository with no commit at all.
  writeFileSync(join(repo, "README.md"), "# tip fixture\n");
  git("add", "-A");
  git("commit", "-q", "-m", "records: the tip this wake reads");

  const tip = tipRecords(repo, STATE_ROOT_REL);
  let asks = 0;
  return {
    onTip: () => {
      asks += 1;
      return inboxPending(tip);
    },
    asked: () => asks,
    standing: () => inboxPending(tip),
    records: () => recordFiles(tip),
    drain: () => {
      for (const rel of records) git("rm", "-q", "--", rel);
      git("commit", "-q", "-m", "plan: the drain routed it");
    },
  };
}

it("a build tick's handoff withholds build while an inbox record stands on the tip", () => {
  const tip = tipHolding([INBOX_RECORD]);
  const slices = sliceSet(slice(INBOX_PHASE, true));
  const handoff = defaultHandoff(slices, tip.onTip);
  const result = tickResult({ pickableAfter: [entry("READY")] });

  // Vacuity: the queue really is pickable and the record really is on the
  // tip, so build's absence below is the exception's doing and not a fixture
  // with nothing in it.
  expect(result.pickableAfter.length).toBeGreaterThan(0);
  expect(tip.standing()).toBe(true);

  // The drain is woken and the wave is not: build is held until the record is
  // routed, so the next wave reads the queue the drain leaves.
  expect(handoff(result)).toEqual([INBOX_PHASE]);
  expect(tip.asked()).toBeGreaterThan(0);

  // One tick deep, and read per answer: the same handoff over the same
  // repository, once the drain has taken the record, names build again. So
  // nothing here holds build out past the answer it was read from, and the
  // tip is asked when the set is computed rather than when it was built.
  tip.drain();
  expect(tip.standing()).toBe(false);
  expect(handoff(result)).toEqual([INBOX_PHASE, BUILD_PHASE]);
});

it("a build tick's handoff wakes build where the tip holds a build note and no inbox record", () => {
  // Build's own channels, both of them: an observation it shipped beside an
  // entry, and a park it left on one it could not. Material build's ticks
  // wrote, so a wave held back for it would be holding itself back.
  const tip = tipHolding([
    notePath(STATE_ROOT_REL, "SOME-ENTRY"),
    parkedNotePath(STATE_ROOT_REL, "OTHER-ENTRY"),
  ]);
  const handoff = defaultHandoff(sliceSet(slice(INBOX_PHASE, true)), tip.onTip);
  const result = tickResult({ pickableAfter: [entry("READY")] });

  // Vacuity: the tip really carries those two records, so "no inbox record"
  // is the queue the read picked and not an empty tree.
  expect(tip.records().length).toBe(2);
  expect(tip.standing()).toBe(false);

  expect(handoff(result)).toEqual([INBOX_PHASE, BUILD_PHASE]);
});

it("a plan slice's handoff withholds build while an inbox record stands on the tip", () => {
  // A derive tick that committed its entries and never looked at the record
  // beside them: the drain is live and the record is standing, which is the
  // state no wave may open over whichever tick reported it.
  const tip = tipHolding([INBOX_RECORD]);
  const slices = sliceSet(slice(INBOX_PHASE, true), slice(DERIVE, true));
  const handoff = defaultHandoff(slices, tip.onTip);
  const planned = tickResult({
    phaseName: DERIVE,
    committed: true,
    pickableAfter: [entry("READY")],
  });

  // Vacuity: the queue really is pickable and the record really is on the
  // tip, so build's absence below is the hold-back's doing and not a fixture
  // with nothing in it.
  expect(planned.pickableAfter.length).toBeGreaterThan(0);
  expect(tip.standing()).toBe(true);

  // The hold-back keys on the record and not on the phase that reported it:
  // the drain and the slice that just committed are woken, and the wave is
  // held until the record is routed.
  expect(handoff(planned)).toEqual([INBOX_PHASE, DERIVE]);
  expect(tip.asked()).toBeGreaterThan(0);

  // It lifts on the drain and on nothing else — not on a tick count, since
  // the same handoff over the same repository names build once the record is
  // gone.
  tip.drain();
  expect(tip.standing()).toBe(false);
  expect(handoff(planned)).toEqual([INBOX_PHASE, DERIVE, BUILD_PHASE]);
});
