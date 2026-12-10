/**
 * The merge stage of a wave: everything a `fanout` phase does to trunk with a
 * per-entry attempt once that entry's agent has finished. It takes one
 * attempt at a time and carries its span across — the merge marker it stakes,
 * the carry itself (`carryMergeSpan`, `src/mergeSpan.ts`), the `shipped`
 * consult, and the pending-ledger rewrite (`src/pendingLedger.ts`) that
 * retires that one entry and records what it touched — answering the merge
 * outcomes, gate rows and failure records the wave's verdict is folded from.
 *
 * The carry is what a singleton phase's merge runs too, so what is a wave's
 * own here is the per-entry vocabulary around it: rows and records under a
 * tag, blame the run quarantine can hold, and a queue that stops listing what
 * is already on the trunk.
 *
 * Three calls, not one, because a span is carried **as its own agent
 * finishes** rather than after the batch settles (`spec/worktrees.md`,
 * *Fanout and worktrees — provisioning, isolation, teardown*): a wave never
 * waits on its slowest agent to merge its fastest. {@link openWaveMerge}
 * opens the stage, {@link offerAttempt} takes one finished attempt and
 * {@link drainWaiting} carries what is waiting, and
 * {@link closeWaveMerge} folds what they observed. Only the middle one
 * touches trunk, and the ledger commit rides inside its hold: a wave can
 * outlast many merges, and a queue that went on listing an entry already on
 * the trunk would be read as current by every producer beside it. One
 * ship-lock span per pick — taken when the pick begins and released however
 * it leaves, shipped, reverted, walled over that one span, or thrown as a
 * {@link WaveCarriedThrow} when the wall was trunk's — so
 * a sibling tick gets its turn between two of this wave's picks and reads a
 * queue that matches the trunk it is looking at. What one span learned and
 * the next needs is {@link WaveMerge}.
 *
 * Its caller is the wave leg (`src/waveTick.ts`), which selects the batch,
 * provisions the worktrees, runs the fanout, serializes these calls behind
 * each finishing agent, and tears the worktrees down after them.
 */

import * as git from "./git.js";
import {
  carryMergeBatch,
  carryMergeSpan,
  declareMergeWall,
  readMergeWall,
} from "./mergeSpan.js";
import {
  commitPendingUpdate,
  type PendingRewriteNoCommitExit,
  type PendingRewriteResult,
} from "./pendingLedger.js";
import { PendingParseFailure, type PendingEntry } from "./PendingSchema.js";
import type { Phase } from "./Phase.js";
import type { NoCommitMode } from "./Prompt.js";
import {
  buildNotShipped,
  priorAttemptRecordedAt,
  priorAttemptRef,
} from "./priorAttempts.js";
import { blamedOn } from "./selection.js";
import type { AttemptOutcome } from "./tickAttempt.js";
import type { TickLegContext } from "./tickLeg.js";
import {
  buildTickVerdict,
  appendInvocationRow,
  readInvocationRows,
  stageFailureFacts,
  startTiming,
  type GateFailure,
  type MergeFailure,
  type PlatformFailure,
  type ProvisionFailure,
  type RefillsClosed,
  type RenderFailure,
  type ShipFailure,
  type ReportedGateResult,
  type StakeLoss,
  type TickVerdict,
  type TickVerdictMergeOutcome,
  type TickVerdictTiming,
  type UnclassedWall,
  type WaveWallEvent,
} from "./tickVerdict.js";
import { thrownMessage } from "./thrown.js";

/**
 * What a carry comes back as when a step of it raised a wall that step
 * declared one span's (`MergeWallScope`, `src/mergeSpan.ts`): a fate beside
 * the carry's own, so the caller reads it off `fate` with every other.
 */
type SpanWall = {
  fate: "walled";
  /** The phrase the step that raised it names itself in, for this leg's line. */
  step: string;
  message: string;
};

/**
 * Read a throw out of a carry as the carry's answer or the wave's end.
 *
 * A span-scoped wall is one span's whole cost: the candidate it was on is
 * already discarded, trunk never named it, and the drain is free to carry the
 * siblings behind it (spec/worktrees.md, *Per-entry `afterMerge` revert
 * isolation*). It comes back as a fate.
 *
 * A trunk-scoped one re-throws, and re-throws the **cause** rather than the
 * wall: what classes a refusal past this stage reads the refusal's own class
 * ({@link WaveLedgerRefusal}), never this stage's wrapper. The wave leg holds
 * it and the spans still waiting are rowed ({@link abandonWaiting}).
 *
 * Attached with `.catch` at each carry rather than wrapping it, so the one
 * decision this fold makes sits on the line that can raise.
 */
function spanWall(err: unknown): SpanWall {
  const wall = readMergeWall(err);
  if (wall.scope === "trunk") throw wall.cause;
  return { fate: "walled", step: wall.step, message: wall.message };
}

/**
 * Rank of each no-commit mode in a wave's representative-cause fold — lowest
 * rank wins. `gate-revert` means work was produced and lost (highest signal);
 * `render-refused` is a real defect in the prompt/config, ranked above the
 * non-defect classes; `platform-preempt` outranks `clean-exit` so a
 * rate-limited wave is not misread as the agents exiting on their own — the
 * "platform failures masquerade as agent failures" harm.
 *
 * Keyed by {@link NoCommitMode} rather than re-spelling the taxonomy, so a
 * mode added to `NO_COMMIT_MODES` (`src/Prompt.ts`) is a type error here
 * rather than a cause that silently folds to nothing.
 */
const WAVE_NO_COMMIT_RANK: Record<NoCommitMode, number> = {
  "gate-revert": 0,
  "render-refused": 1,
  "platform-preempt": 2,
  "clean-exit": 3,
};

/**
 * One provisioned fanout entry's fate, as {@link offerAttempt} reads it: the
 * attempt's own outcome plus the entry and worktree facts the merge stage
 * acts on. `declined` is the one fate that never reaches an attempt —
 * `shouldRun` turned this entry away before the render.
 */
export type EntryAttempt = AttemptOutcome & {
  entry: PendingEntry;
  /**
   * The entry's steps, as the queue listing its slot pulled from held them —
   * `ShipContext.steps`, and with the entry itself the set of tags this span
   * may ship (spec/pending.md "Ship detection trusts the agent's own
   * account"). Carried out of the per-entry leg for the reason the branch
   * below is: the merge stage is fed one finished attempt at a time and holds
   * no listing of its own to walk.
   */
  steps: readonly PendingEntry[];
  /** This entry's worktree, still on disk when the merge stage classifies it — `ShipContext.worktreePath`. */
  worktreePath: string;
  /**
   * This entry's private worktree branch — the ref its span sits on until
   * the merge stage picks it. Carried out of the per-entry leg because the
   * merge marker (spec/loop.md "Crash equals stop") names the branch an
   * interrupted pick left standing, and the slot that provisioned the
   * worktree is the only holder of its branch: the merge stage is fed one
   * finished attempt at a time, never a wave-wide list it could look the
   * branch up in.
   */
  branch: string;
  /** `phase.shouldRun` declined this entry before the agent was invoked. */
  declined?: boolean;
};

/**
 * Thrown in place of whatever tore this wave down, once every slot it opened
 * has finished — a ledger read or write that refused, and equally an agent
 * that exploded, a hook that threw, a render that did not resolve. Every one
 * of them leaves the same thing behind: the picks before it have landed on
 * trunk through their cherry-picks and afterMerge gates, and every agent that
 * ran has left a usage row. A bare re-throw discards all of it, so the throw
 * carries the wave's verdict as it *settled* (`spec/loop.md`, "The tick
 * verdict — one facts artifact") and `tick()` reports it instead of
 * propagating.
 *
 * The cause stays on the error for its message and for anything reading past
 * the carry. What this class deliberately does *not* hold is a ledger
 * classification: a slot leg, or a merge stage, that threw outside any ledger
 * call refused no ledger, and naming one for it would be a verdict invented at
 * the carry
 * ({@link WaveLedgerRefusal} is the subclass for the causes that really are
 * one).
 *
 * The class is exported no further than `tick()`'s own catch: unlike
 * `PendingParseFailure` itself (part of the gate-authoring API surface,
 * `src/flumeApi.ts`) this is the wave's one internal leg, absent from
 * `src/index.ts` and never something a chain's gate needs to distinguish.
 */
export class WaveCarriedThrow extends Error {
  readonly verdict: TickVerdict;
  constructor(cause: unknown, verdict: TickVerdict) {
    super(thrownMessage(cause), { cause });
    this.name = "WaveCarriedThrow";
    this.verdict = verdict;
  }
}

/**
 * The carry for the causes that *are* a pending-ledger refusal —
 * `commitPendingUpdate`'s rewrite behind a pick, or the decide re-read a freed
 * slot takes over a queue this phase's fence cannot rewrite (`refillRead` in
 * `src/waveTick.ts`). The rewrite read that would not parse is one of them; so
 * is the `git commit --only` that fatals on a partial commit under a paused
 * merge or cherry-pick, a named path git finds unchanged, a disk error, a lost
 * `index.lock`. The rewrite's carry is widened to the call rather than keyed
 * on a cause, because every cause leaves the same tags on trunk. Which wall a
 * wave holding more than one leaves as is {@link waveWall}'s ranking.
 *
 * `refusalClass` is the one thing it adds to its base: stated here from the
 * `cause` in hand rather than re-read downstream off the refusal's own prose
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). A plain
 * `PendingParseFailure` reaches `tick()` unwrapped only from the *opening*
 * decide-read, where no agent ran and nothing shipped — a wave's own mid-wave
 * re-read has spans behind it and leaves wrapped.
 *
 * {@link LedgerRefusalClass} does ship — it is what the tick outcome reports.
 */
export class WaveLedgerRefusal extends WaveCarriedThrow {
  readonly refusalClass: LedgerRefusalClass;
  constructor(cause: unknown, verdict: TickVerdict) {
    super(cause, verdict);
    this.name = "WaveLedgerRefusal";
    this.refusalClass =
      cause instanceof PendingParseFailure ? "parse-failure" : "commit-refusal";
  }
}

/**
 * Which way a pending-ledger read or write refused. Two causes with two
 * repairs, and so two exit codes (`spec/loop.md`, *Exit codes — the run never
 * lies to CI*):
 *
 * - `"parse-failure"` — the queue on disk would not parse. A fresh process
 *   reads the same bytes until the queue's declared writer runs over them, so
 *   the tick is mount-dead (69), and `flume loop` re-reads the queue at the
 *   tip and ends the run only while it still will not read — a wave sibling's
 *   own rewrite is one of the repairs that lands in that gap
 *   (`spec/loop.md`, *Exit codes — the run never lies to CI*).
 * - `"commit-refusal"` — the queue parsed and the rewrite's own commit
 *   refused: a `git commit --only` fatal under a paused merge or cherry-pick,
 *   a named path git finds unchanged, a disk error, a lost `index.lock`.
 *   Nothing about the chain is dead, so the tick is an ordinary harness error
 *   (1) and the next tick is a fresh process with every reason to get
 *   further.
 */
export type LedgerRefusalClass = "parse-failure" | "commit-refusal";

/**
 * Wave-level no-commit cause, only meaningful when the wave shipped
 * nothing usable — shared by the wave's normal-completion verdict and by the
 * partial verdict a walled wave rides out on, whatever threw to wall it
 * ({@link settledWaveVerdict}) (.claude/rules/engineering.md "Derived state
 * is computed, never restated beside its source"), so a wall reports the
 * same cause a clean completion would have. The precedence is
 * {@link WAVE_NO_COMMIT_RANK}.
 */
function waveNoCommitCause(
  committedWave: boolean,
  attempts: readonly { noCommit?: NoCommitMode }[],
  mergeReverted: readonly unknown[],
): NoCommitMode | undefined {
  if (committedWave) return undefined;
  const modes = attempts.flatMap((r) => (r.noCommit ? [r.noCommit] : []));
  // Per-entry afterMerge isolation wrote a gate-revert prior-attempt
  // record for each merge-reverted entry; reflect that in the wave-level cause.
  if (mergeReverted.length > 0) modes.push("gate-revert");
  return modes.reduce<NoCommitMode | undefined>(
    (best, mode) =>
      best === undefined ||
      WAVE_NO_COMMIT_RANK[mode] < WAVE_NO_COMMIT_RANK[best]
        ? mode
        : best,
    undefined,
  );
}

/**
 * What the wave's fanout declares when it opens its merge stage. Beyond the
 * leg and phase every pick runs against, the wave facts the partial verdict
 * of a walled wave has to name — the batch that was provisioned, the
 * provisioning walls already recorded, the entries a sibling took before the
 * stake reached them, and the records the wave's opening queue read retired —
 * since that verdict is assembled inside the stage
 * ({@link settledWaveVerdict}) and never reaches the leg's own return,
 * whatever threw to wall the wave.
 *
 * The attempts are not here. A wave hands them over one at a time, each as
 * its own agent finishes ({@link offerAttempt}), so the set is not known
 * when the stage opens.
 */
interface WaveMergeSetup {
  readonly leg: TickLegContext;
  readonly phase: Phase;
  /** Every entry this wave provisioned a worktree for, reached or not. */
  readonly provisioned: readonly PendingEntry[];
  /** The chain's footprint-ignore list, as the ledger rewrite consumes it. */
  readonly partitionIgnore: string[];
  /**
   * How many of this wave's finished spans one merge may carry
   * (spec/worktrees.md, *Batched merges*) — the chain's `mergeBatch` read
   * against this phase's `afterMerge` gates, which is the one derivation of it
   * (`mergeBatchWidth`, `src/gateBatch.ts`). `1` is the serial carry every
   * chain gets until both declarations agree, and the wave leg reads the width
   * off the tick's own resolved chain rather than this stage re-resolving one.
   */
  readonly mergeWidth: number;
  /** Provisioning walls the wave recorded before the fanout. */
  readonly provisionFailures: ProvisionFailure[];
  /**
   * Render refusals the wave recorded, one per entry whose prompt never
   * resolved. The leg's own array, filled as each attempt returns — the
   * refusal is not this stage's fact, and this stage reads it for the same
   * reason it reads `provisionFailures`: the refusal verdict below has to name
   * every stage-failure class the completing verdict would.
   */
  readonly renderFailures: RenderFailure[];
  /**
   * Platform preempts the wave recorded, one per agent that failed for
   * non-work reasons. The leg's own array on the same terms as
   * `renderFailures` above, and unblamed by its own type
   * (`PlatformFailure`, `./tickVerdict.js`).
   */
  readonly platformFailures: PlatformFailure[];
  /**
   * Entries the wave selected and then lost the stake race for, each naming
   * the holder that took it.
   */
  readonly stakeLosses: StakeLoss[];
  /** Prior-attempt records the wave's opening queue read retired. */
  readonly clearedPriorAttempts: string[];
}

/**
 * One finished attempt waiting on the ship lock: the attempt itself and the
 * merge-outcome rows its fold already produced, which the ledger commit of
 * whichever merge carries it has to record (spec/worktrees.md, *Batched
 * merges*).
 */
interface WaitingSpan {
  readonly attempt: EntryAttempt;
  /** See {@link foldAttemptFacts}'s answer. */
  readonly folded: readonly TickVerdictMergeOutcome[];
}

/**
 * A waiting attempt that left a span to pick, with the range already read off
 * it. The pair is on {@link EntryAttempt} only for an attempt that committed
 * (`AttemptOutcome`, `src/tickAttempt.ts`), so it is read where the narrowing
 * holds — once, in the drain — rather than re-asserted at each site a batch
 * hands it to.
 */
interface BatchCandidate {
  readonly attempt: EntryAttempt;
  /** The span's base — the tip its agent branched from. */
  readonly base: string;
  /** The span's head — the last commit its agent left on its worktree branch. */
  readonly head: string;
}

/**
 * A wave's merge stage while it is running: opened by {@link openWaveMerge},
 * advanced once per finished attempt by {@link offerAttempt} and
 * {@link drainWaiting}, closed by
 * {@link closeWaveMerge}.
 *
 * It is a value rather than a set of locals because the stage is no longer
 * one call. A span is carried onto trunk as its own agent finishes
 * (`spec/worktrees.md`, *Fanout and worktrees — provisioning, isolation,
 * teardown*), so what one pick learned — the outcomes, gate rows and records
 * it produced — has to outlive that pick and reach the fold the wave ends
 * with. Every field below is an accumulator: nothing one pick writes is read
 * as another's, and the fold at close is the only reader of the whole.
 */
interface WaveMerge {
  readonly setup: WaveMergeSetup;
  /**
   * Every attempt this stage was handed, in the order their agents
   * finished — the set {@link waveNoCommitCause} folds and whose per-entry
   * gate rows {@link closeWaveMerge} folds.
   */
  readonly attempts: EntryAttempt[];
  /**
   * The spans handed over and not yet carried — what "waiting on the ship lock"
   * is, on disk nowhere and in memory here (spec/worktrees.md, *Batched
   * merges*). A merge reads the front of it once it holds the lock, so this
   * tick's own finished spans are the only candidates a batch has: a sibling
   * tick's are in that tick's queue and merge on their own.
   */
  readonly waiting: WaitingSpan[];
  /** Entries whose span landed on trunk and whose `shipped` consult said so. */
  readonly shipped: PendingEntry[];
  /**
   * Entries whose `afterMerge` gate failed over their candidate, which was
   * discarded with their span — trunk never named either
   * (`spec/worktrees.md`, *Per-entry `afterMerge` revert isolation*).
   */
  readonly mergeReverted: PendingEntry[];
  /** This stage's own afterMerge gate rows, wave-cumulative across entries. */
  readonly mergeGateResults: ReportedGateResult[];
  /** Each merged attempt's own gate rows, in the order they were merged. */
  readonly attemptGateResults: ReportedGateResult[];
  /**
   * spec/loop.md "The tick verdict — one facts artifact": every
   * {@link TickVerdictTiming} row this wave produced, in the order the engine
   * ran them — each attempt's afterCommit rows as its span arrives, then that
   * entry's own afterMerge rows and the merge row itself. One array rather
   * than the two the gate rows take, because nothing slices it: that split
   * exists so `ShipContext.gateResults` can name one entry's afterMerge rows
   * alone, and no hook is handed timings.
   */
  readonly timings: TickVerdictTiming[];
  /**
   * Each provisioned entry's cherry-pick/merge fate, for this wave's
   * TickVerdict — the sole capture of what happened to each entry, footprint
   * included. `commitPendingUpdate` (`src/pendingLedger.ts`) reads a wave's
   * merge-failure footprints straight off these records (the same ones
   * `tick()` persists as `verdict.mergeOutcomes`) rather than a second,
   * independently-maintained observed-files map. An afterCommit gate-revert
   * or a plain no-commit entry never reaches cherry-pick, so it gets an
   * outcome here only when it carried a captured footprint.
   */
  readonly mergeOutcomes: TickVerdictMergeOutcome[];
  /**
   * Merge-stage failures this wave recorded — sibling accounting to the
   * setup's `provisionFailures`, fed to the same wave-level verdict for
   * superviseLoop's quarantine + consecutive-identical backstop to key off.
   */
  readonly mergeFailures: MergeFailure[];
  /** Gate-stage failures, the sibling accounting to {@link WaveMerge.mergeFailures}. */
  readonly gateFailures: GateFailure[];
  /**
   * Ship-stage failures — one per span whose `shipped` consult threw
   * ({@link ShipFailure}), on the same terms as the two above. This stage is
   * the only place the consult happens, so it is the only place this record
   * is produced.
   */
  readonly shipFailures: ShipFailure[];
  /**
   * Every ledger commit this wave has landed, in the order it landed them —
   * one per pick whose rewrite reported one, empty while every rewrite so far
   * wrote no commit (a footprint already recorded, a live foreign tip claim
   * refusing before the writes, an out-of-tree dock git cannot see). One per
   * pick rather than one per wave,
   * so the set is what the wave landed and its last element is the tip
   * contribution a handoff reads as `TickResult.commitSha`; both reach a
   * chain, the set as `TickResult.ledgerCommitShas`.
   */
  ledgerShas: string[];
  /**
   * spec/loop.md "The tick verdict — one facts artifact": the trunk tip as
   * this wave's **last ship** left it, re-read under the ship lock that
   * carried it once that pick's `afterMerge` gates had passed and its ledger
   * commit had landed ({@link drainWaiting}). Decided afresh by each later
   * pick that ships, so what survives the wave is the last one; `undefined`
   * while nothing has shipped.
   *
   * A read rather than `ledgerShas`' last element: three of the rewrite's four
   * exits write no commit, and the tip after one of those is the merged sha
   * the pick landed — a fact only git holds at that moment
   * (`.claude/rules/engineering.md`, *Derived state is computed, never
   * restated beside its source*). The fourth, `tip-claimed`, clears the field
   * instead of reading: a foreign engine holds the tip, so the ref under this
   * hold is not this tick's to report as gated — and a skipped read would
   * leave an earlier pick's tip standing as the last ship's.
   */
  gatedTip: string | undefined;
  /**
   * A tip claim, a fast-forward refused by a branch that moved under the
   * candidate, or a per-entry ancestry refusal stopped at least one span —
   * never the checkout's own uncommitted work declining that move, which
   * raced with nothing and rows its fate instead (`TickVerdict.tipMoved`,
   * `src/tickVerdict.ts`).
   */
  tipMoved: boolean;
  /** `shouldRun` declined at least one entry. */
  declined: boolean;
  /**
   * The cause a pick's ledger rewrite refused with, boxed so that "refused"
   * is readable whatever the cause is; `undefined` while none has.
   *
   * Held on the stage because it is what tells the stage's two carries apart:
   * every trunk-scoped throw out of the merge stage leaves wrapped, and a
   * re-thrown cause at the wave leg's throw site is indistinguishable there
   * from a record the store would not write or a tip read that failed — so the
   * ledger class one of them reports is stated by the call that took the
   * refusal rather than read back off the cause
   * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). The verdict
   * either carry rides is built where the wave has *settled* — every slot
   * finished ({@link waveWallThrow}).
   */
  refusal: { readonly cause: unknown } | undefined;
}

/**
 * What the merge stage observed, once every span it was handed has been
 * carried and the queue rewritten. Facts, never a fold: the wave leg maps
 * these onto its `TickResult` and its verdict, and a chain reads them there
 * (`.claude/rules/engine-boundary.md`, *Surface, not prescription*).
 */
interface WaveMergeResult {
  /** Entries whose span landed on trunk and whose `shipped` consult said so. */
  readonly shipped: PendingEntry[];
  /** Entries whose `afterMerge` gate failed and whose commit was reverted off trunk. */
  readonly mergeReverted: PendingEntry[];
  /** Every gate row this wave produced — the per-entry rows plus this stage's own. */
  readonly allGateResults: ReportedGateResult[];
  /** See {@link WaveMerge.timings}. */
  readonly timings: TickVerdictTiming[];
  /** Whether anything shipped. */
  readonly committedWave: boolean;
  /** See {@link WaveMerge.ledgerShas}. */
  readonly ledgerShas: readonly string[];
  /** See {@link WaveMerge.gatedTip}; absent while this wave shipped nothing. */
  readonly gatedTip?: string;
  readonly mergeOutcomes: TickVerdictMergeOutcome[];
  readonly mergeFailures: MergeFailure[];
  readonly gateFailures: GateFailure[];
  readonly shipFailures: ShipFailure[];
  /**
   * A tip claim, a fast-forward refused by a branch that moved under the
   * candidate, or a per-entry ancestry refusal stopped at least one span —
   * never the checkout's own uncommitted work declining that move, which
   * raced with nothing and rows its fate instead (`TickVerdict.tipMoved`,
   * `src/tickVerdict.ts`).
   */
  readonly tipMoved: boolean;
  /** `shouldRun` declined at least one entry. */
  readonly declined: boolean;
  /** Wave-level no-commit cause, only when the wave shipped nothing usable. */
  readonly noCommit?: NoCommitMode;
}

/** Open a wave's merge stage. Nothing touches git until the first attempt arrives. */
export function openWaveMerge(setup: WaveMergeSetup): WaveMerge {
  return {
    setup,
    attempts: [],
    waiting: [],
    shipped: [],
    mergeReverted: [],
    mergeGateResults: [],
    attemptGateResults: [],
    timings: [],
    mergeOutcomes: [],
    mergeFailures: [],
    gateFailures: [],
    shipFailures: [],
    ledgerShas: [],
    gatedTip: undefined,
    tipMoved: false,
    declined: false,
    refusal: undefined,
  };
}

/**
 * Hand one finished attempt to the merge stage: everything it observed away
 * from trunk, folded now ({@link foldAttemptFacts}), and the span itself joined
 * to the queue of spans waiting on the ship lock.
 *
 * Called the moment an agent returns, off the queue that serializes the merges
 * (`src/waveTick.ts`), which is why the fold is here rather than inside the
 * carry: a usage row is paid for as its agent finishes and must not wait behind
 * a lock a sibling tick may hold for the length of its own merge span
 * (spec/loop.md "Every agent invocation leaves a usage row").
 *
 * Enqueueing is what makes a batch possible at all (spec/worktrees.md, *Batched
 * merges*): the next merge reads this queue once it holds the lock, so a span
 * that finished while an earlier merge was running is there to be carried with
 * whatever the merge takes next, rather than behind it.
 */
export async function offerAttempt(
  w: WaveMerge,
  r: EntryAttempt,
): Promise<void> {
  const folded = await foldAttemptFacts(w, r);
  w.waiting.push({ attempt: r, folded });
  // The queue depth as this attempt joined it — the fact the next merge reads
  // to decide how wide it runs, said out loud because it is otherwise visible
  // only as a gate that was handed more than one span
  // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
  // never rediscovered*). One line per entry per wave, and the boundary an
  // operator reads a slow wave at: where its agent stopped and its merge began.
  w.setup.leg.log.info(
    `[flume] ${w.setup.phase.name}: ${r.entry.tag} is done; ` +
      `${w.waiting.length} span(s) waiting on the ship lock, ` +
      `${w.setup.mergeWidth} per merge`,
  );
}

/**
 * Carry the next merge's worth of waiting spans onto trunk, under one ship lock
 * (spec/loop.md "The ship lock and the worktree lock — sibling ticks take
 * turns at git"): the merge markers they stake, the cherry-picks, the
 * `afterMerge` gates on the merged tip, the revert when one turns red, the
 * `shipped` consults, and the ledger commits retiring what landed.
 *
 * Driven once per offered attempt rather than once per wave
 * (`src/waveTick.ts`), so a two-minute entry reaches trunk without waiting on a
 * fifteen-minute sibling. The lock is the merge: it is taken here and released
 * before this returns, so a sibling tick — or this same wave's next drain —
 * picks onto the trunk as it then stands. The caller serializes the calls; the
 * lock is a pid claim, so two of them in-flight in one process would wait on
 * each other forever.
 *
 * A step of one span's carry that throws ends that span and no more: the step
 * declares how far its failure reaches (`MergeWallScope`, `src/mergeSpan.ts`)
 * and a span-scoped wall is rowed as that span's failed merge while the drain
 * goes on to the siblings behind it ({@link spanWall}). Only a trunk-scoped
 * one — the ledger rewrite, the ref, a tip read — leaves this call, and the
 * spans still waiting on it are rowed rather than carried
 * ({@link abandonWaiting}).
 *
 * How many spans one call carries is {@link takeBatch}'s, and whether a batch
 * ships as one is {@link carryBatch}'s. A drain whose waiting queue is already
 * empty — every span of it carried by an earlier drain's batch — returns
 * having touched nothing, which is the shape that makes one drain per offered
 * attempt safe at any width.
 *
 * The offending entry of a red single-span `afterMerge` gate is the one whose
 * cherry-pick turned it red — nothing else changed since its pre-cherry-pick
 * trunk — so revert *only* its commit (reset to that point) and leave it
 * pending. Siblings already on trunk stay shipped; siblings merged after are
 * evaluated against the trunk without the reverted commit. No `reset --hard`
 * back to the tip the wave was provisioned from, so no whole-wave blast
 * radius: one flaky merge-time gate does not kill N−1 clean commits.
 */
export async function drainWaiting(w: WaveMerge): Promise<void> {
  // Nothing has been offered since the last drain emptied the queue, so there
  // is no lock to take: every span this drain would have carried is already on
  // trunk through an earlier batch.
  if (w.waiting.length === 0) return;
  const { leg } = w.setup;
  // spec/loop.md "The ship lock and the worktree lock — sibling ticks take
  // turns at git": one merge at a time across this run's sibling ticks. The
  // cherry-picks, the `afterMerge` judges that read the merged tip, the revert
  // that may follow and the ledger rewrites that retire the tags all touch
  // trunk — so this drain's whole passage is the span, not each git call inside
  // it. A sibling holding it is waited on, never refused: it is this run's own
  // writer, and tip verify absorbs the tip it moved.
  //
  // spec/loop.md "The tick verdict — one facts artifact": the merge rows
  // partition this passage — the lock a sibling may still hold, the picks, the
  // gates, the reverts, the ship consults and the ledger commits — one row per
  // serial carry under its entry's tag, or one untagged row for a batch that
  // shipped as one, charged in the order they were carried
  // ({@link chargeMerge}).
  const drainElapsed = startTiming();
  const shipLock = await git.acquireShipLock(leg.repoRoot, leg.log);
  let charged = 0;
  // Read with the lock in hand, which is what makes the batch *the spans
  // waiting on the ship lock* (spec/worktrees.md, *Batched merges*) rather than
  // the ones that happened to be waiting before the wait began: a span that
  // finished while a sibling tick held the lock is carried by this merge
  // instead of by one behind it.
  const taken = takeBatch(w);
  /**
   * Close one row's share of this drain's clock: the time no row has closed
   * yet, under the tag it belongs to. The rows partition the whole passage, so
   * the lock a sibling held is charged to the first of them and the sum is what
   * the drain spent.
   *
   * A batch's row carries **no** tag, exactly as its gate context withholds the
   * entry: its picks, its one gate run and its one ledger commit are not one
   * entry's passage, and dividing them between the spans would be a number the
   * engine invented. A serial carry's row names its entry, which is every merge
   * on a chain that left `mergeBatch` alone.
   */
  const chargeMerge = (tag?: string): void => {
    const spent = drainElapsed() - charged;
    charged += spent;
    w.timings.push({
      kind: "merge",
      ...(tag === undefined ? {} : { entryTag: tag }),
      ms: spent,
    });
  };
  try {
    /**
     * One ledger commit for what a merge just landed, in the tree that will
     * carry it to trunk: a green span's own candidate, so the rewrite and the
     * span reach trunk in one fast-forward (`spec/worktrees.md`, *Per-entry
     * `afterMerge` revert isolation*), or trunk itself for the commits with no
     * candidate behind them.
     *
     * Inside the hold that landed it, never at the wave's end
     * (`spec/worktrees.md`, *Fanout and worktrees — provisioning, isolation,
     * teardown*): the lock is released below, and a queue still listing an
     * entry in that gap would be read as current by the sibling agents,
     * concurrent ticks and operators looking at the trunk it is already on.
     *
     * Answers with the rewrite's own result rather than applying it, because
     * what a rewrite leaves on the stage is only true once trunk holds the
     * commit ({@link recordLanded}) — and a rewrite written into a candidate is
     * one refused fast-forward away from being discarded with it.
     */
    const land = (
      shipped: readonly PendingEntry[],
      rows: readonly TickVerdictMergeOutcome[],
      tree: string,
    ): Promise<PendingRewriteResult | undefined> =>
      // Trunk's, in whichever tree it is derived: the queue on disk is shared
      // and one drain's rewrite can cover a batch of spans, so a rewrite that
      // failed part-way is no one entry's to be charged with and leaves no
      // span behind it carryable (`MergeWallScope`, `src/mergeSpan.ts`).
      declareMergeWall("trunk", "the pending-ledger commit", () =>
        commitAttemptLedger(w, shipped, rows, tree),
      );
    /**
     * What a ledger commit leaves on the stage, applied once trunk holds it.
     *
     * spec/loop.md "The tick verdict — one facts artifact": `gatedTip` is the
     * gated tip this ship left. Read here and nowhere else — inside the hold,
     * after the span's `afterMerge` gates passed over its candidate, its
     * `shipped` consult said so, the rewrite retiring it committed and trunk
     * fast-forwarded to the result — because that is the only instant at which
     * trunk is a tip every gate has judged *and* no sibling can have moved it.
     * A read taken after the lock is released, or at the wave's end, would be
     * the tip some later pick or some sibling tick left, reported as this
     * ship's.
     *
     * Only a land that shipped moves it: a rewrite that recorded a failed
     * merge's footprint alone lands a ledger commit over a tip nothing shipped
     * onto, and `headSha` is the field that reports that one.
     *
     * A land that shipped *decides* the field, both ways: the `tip-claimed`
     * exit is the one case where the ref under this hold is not ours — a
     * concurrent engine instance has claimed the tip, so the sha a read here
     * would return may name a commit no gate of this tick judged — and it
     * therefore clears the field rather than skipping the read, or the tip an
     * earlier pick left would stand as this wave's last ship's, which is the
     * confident wrong answer the field exists to refuse
     * (`.claude/rules/engineering.md`, *Loud or nothing*). The exit says so
     * itself, off the call that took it rather than off a tip comparison
     * around it — `w.tipMoved` is the wave-level fact and is set by the
     * per-entry ancestry refusal too, which stops no rewrite
     * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
     * never rediscovered*).
     */
    const recordLanded = async (
      shipped: readonly PendingEntry[],
      update: PendingRewriteResult | undefined,
    ): Promise<void> => {
      // Appended, never overwritten: a wave lands one of these per pick, and
      // the handoff reports the set beside the single sha it narrows to
      // (.claude/rules/engineering.md "A fact the engine holds is reported,
      // never rediscovered"). Whether there is one to append is the rewrite's
      // own answer — three of its four exits write no commit, and a tip
      // comparison around the call cannot tell the wave's own sibling pick
      // landing beside it from a commit this rewrite made.
      if (update?.exit === "committed") w.ledgerShas.push(update.commitSha);
      if (update?.exit === "tip-claimed") w.tipMoved = true;
      if (shipped.length > 0)
        w.gatedTip =
          update?.exit === "tip-claimed"
            ? undefined
            : // Trunk's: the ref itself (`MergeWallScope`, `src/mergeSpan.ts`).
              await declareMergeWall("trunk", "the gated-tip read", () =>
                git.revParse(leg.repoRoot),
              );
    };
    /** Both halves at once, for the ledger commits that land on trunk itself. */
    const landOnTrunk = async (
      shipped: readonly PendingEntry[],
      rows: readonly TickVerdictMergeOutcome[],
    ): Promise<void> =>
      recordLanded(shipped, await land(shipped, rows, leg.repoRoot));
    // The rows the folds already produced for the attempts of this drain — an
    // afterCommit revert's footprint reached no pick, so it rides a ledger
    // commit of this drain's rather than waiting for a wave's end
    // (`.claude/rules/engineering.md`, *Loud or nothing*).
    //
    // On trunk directly, and ahead of every carry below: a footprint is queue
    // bookkeeping with no span behind it, so the commit recording it only ever
    // moves trunk forward and is never taken back off. Riding a candidate's
    // ledger commit instead would tie it to a fast-forward that can refuse and
    // discard it with the candidate, and a footprint reaches trunk exactly
    // once or not at all.
    await landOnTrunk(
      [],
      taken.flatMap((s) => [...s.folded]),
    );
    // The attempts of this drain that left a span, with each range read where
    // `committed` narrows it ({@link BatchCandidate}).
    const spans: BatchCandidate[] = [];
    for (const { attempt } of taken) {
      if (!attempt.committed) continue;
      spans.push({ attempt, base: attempt.spanBase, head: attempt.headSha });
    }
    // spec/worktrees.md "Batched merges": one merge carrying several spans,
    // picked in order onto one candidate and gated once over it. Red, or a
    // conflict while picking, discards that candidate and the spans are merged
    // one at a time below — so the batch arm either ships everything it carried
    // or leaves the serial arm exactly the tree it would have started from,
    // trunk never having named a span of it.
    let batched = false;
    if (spans.length > 1) {
      try {
        const batch = await carryBatch(w, spans, land);
        batched = batch.fate !== "discarded";
        // What the batch leaves for trunk itself. A shipped batch's ledger
        // commit rode the fast-forward in with its picks, so only what that
        // rewrite left on the stage is still owed; a batch trunk never named
        // has rows of its own to record and no candidate left to record them
        // in.
        if (batch.fate === "merged")
          await recordLanded(batch.shipped, batch.update);
        else if (batch.fate === "refused") await landOnTrunk([], batch.rows);
      } finally {
        // Stamped however the batch left — shipped, discarded or thrown: every
        // way out of it is a merge that happened, and a red batch's one extra
        // gate run is the priced cost the section names, so it is on the
        // artifact rather than folded silently into the serial rows below
        // (spec/loop.md "The tick verdict — one facts artifact").
        chargeMerge();
      }
    }
    if (!batched) {
      for (const s of taken) {
        try {
          const span = await carrySpan(w, s.attempt, land);
          if (span.outcome) w.mergeOutcomes.push(span.outcome);
          w.shipped.push(...span.shipped);
          // A span trunk fast-forwarded to carried its own ledger commit on
          // the candidate, so there is nothing left to commit — only what that
          // rewrite leaves on the stage. Every other exit of the carry leaves
          // at most a footprint to record, and that commit lands on trunk
          // directly: there is no candidate left to put it in.
          if (span.landed) await recordLanded(span.shipped, span.update);
          else
            await landOnTrunk(
              span.shipped,
              span.outcome ? [span.outcome] : [],
            );
        } finally {
          chargeMerge(s.attempt.entry.tag);
        }
      }
    }
  } catch (err) {
    // Every wall that reaches here is trunk's: one a span's own step declared
    // was already answered as that span's failed merge inside the carry
    // ({@link spanWall}), and the steps outside a carry — the footprint ledger
    // commit, the gated-tip read — are trunk's by declaration. It leaves as
    // its cause, so what classes a refusal past this stage reads the refusal's
    // own class and never this stage's wrapper ({@link WaveLedgerRefusal}).
    throw readMergeWall(err).cause;
  } finally {
    // Every way out of the passage: shipped, reverted, refused, or thrown. A
    // leaked lock names a pid that is still alive, so a sibling — and this
    // wave's own next drain — would wait on it for the rest of the run.
    shipLock.release();
  }
}

/**
 * The spans the next merge carries: the front of the waiting queue, up to
 * `mergeWidth` of the attempts that left a span (spec/worktrees.md, *Batched
 * merges*). Arrival order, which is agent-finish order, so the order spans
 * reach trunk is the order they were ready.
 *
 * An attempt that left **no** span — declined, render-refused, reverted in its
 * own worktree — is taken past the width rather than held back by it: it has no
 * pick to cost a batch anything, and what it does need is the footprint ledger
 * commit the drain lands under the lock either way.
 */
function takeBatch(w: WaveMerge): WaitingSpan[] {
  const taken: WaitingSpan[] = [];
  let spans = 0;
  while (w.waiting.length > 0) {
    const next = w.waiting[0]!;
    if (next.attempt.committed) {
      if (spans === w.setup.mergeWidth) break;
      spans++;
    }
    taken.push(w.waiting.shift()!);
  }
  return taken;
}

/**
 * The fold for the attempts a walled wave will never carry: everything each one
 * observed away from trunk ({@link offerAttempt} already took that), plus the
 * one fact only this leg can state — this span passed its afterCommit gates on
 * its own worktree branch and no pick was ever attempted over it. The base/head
 * pair is what makes it recoverable: the refusal leaves the branch standing,
 * the next start's teardown does not, and the verdict is where the sha outlives
 * the branch (spec/loop.md "The tick verdict — one facts artifact").
 *
 * Drains the queue, so the drains still chained behind a wall find nothing to
 * carry and the wave reports one `wave-walled` row per uncarried span rather
 * than one per drain that arrived after the wall.
 *
 * Reached by a **trunk-scoped** wall alone (`MergeWallScope`,
 * `src/mergeSpan.ts`): a wall one span's own step declared is that span's
 * failed merge and stops no drain, so nothing reaches here for it
 * ({@link spanWall}).
 */
export function abandonWaiting(w: WaveMerge): void {
  for (const s of w.waiting.splice(0)) {
    // `committed` carries the span's base and head (`AttemptOutcome`,
    // `src/tickAttempt.ts`), so the row always names what it is recovery for.
    // An uncommitted attempt left no span to re-pick: the ancestry refusal, the
    // in-worktree revert and the decline the fold already stated are the whole
    // of what it has to say.
    if (!s.attempt.committed) continue;
    w.mergeOutcomes.push({
      entryTag: s.attempt.entry.tag,
      outcome: "wave-walled",
      baseSha: s.attempt.spanBase,
      headSha: s.attempt.headSha,
    });
  }
}

/**
 * Everything one finished attempt observed away from trunk, folded onto the
 * stage: the rows its own afterCommit stage produced, the usage row its agent
 * left, the ancestry refusal that dropped its span, a decline, and the
 * footprint and gate failure an in-worktree revert captured. Nothing here
 * reaches trunk, so it is the whole of what an attempt whose span will never
 * be carried still has to say.
 *
 * Answers with the merge-outcome rows it pushed, for the ledger commit the
 * attempt's own carry lands: a footprint folded here reaches trunk only through
 * that rewrite, and a drain that read it back off `w.mergeOutcomes` by index
 * would be slicing an array its siblings push to concurrently
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 */
async function foldAttemptFacts(
  w: WaveMerge,
  r: EntryAttempt,
): Promise<readonly TickVerdictMergeOutcome[]> {
  const rows: TickVerdictMergeOutcome[] = [];
  w.attempts.push(r);
  w.attemptGateResults.push(...r.gateResults);
  // This entry's afterCommit rows, in front of the merge rows a carried span
  // adds after them: the wave's timings are one run order across stages, so an
  // entry's attempt time lands before the merge time it preceded.
  w.timings.push(...r.timings);
  if (r.termination) {
    // spec/loop.md "Every agent invocation leaves a usage row": on disk the
    // moment this entry's agent returned, ahead of the ship lock its pick
    // waits on. A wave of four agents is hours long and every one of them is
    // paid for as it finishes, so the rows cannot wait on the wave that
    // outlives them (`appendInvocationRow`, `src/tickVerdict.ts`).
    //
    // spec/loop.md "Tip verify — one writer per branch, absorption
    // at the merge": this entry's worktree is done being written —
    // its agent, its tip-verify soft reset and its afterCommit
    // revert all ran inside `runAttempt`, and the pick touches
    // trunk alone — and the teardown that follows this read is the
    // slot's own tail, one `await` past this fold (`settleSlot`,
    // `src/waveTick.ts`), so the set is readable here.
    await appendInvocationRow(w.setup.leg.flumeDir, w.setup.phase.name, {
      entryTag: r.entry.tag,
      promptPath: r.termination.promptPath,
      ...(r.termination.usage ?? {}),
      uncommittedTracked: await git.trackedModifications(r.worktreePath),
    });
  }
  if (r.tipMoved) {
    w.tipMoved = true;
    // Per-entry tip-verify leg: this entry's own ancestry check
    // refused before ever reaching cherry-pick — a real, dropped-work
    // fact, not silence a partial ship summary would otherwise paper
    // over (spec/loop.md "Tip verify — one writer per branch, absorption
    // at the merge"). Distinct from the wave-level `tip-moved` outcome
    // `carrySpan` reports, which is the shared trunk racing during this
    // wave's own merge step.
    rows.push({
      entryTag: r.entry.tag,
      outcome: "dropped-work",
      ...(r.spanBase ? { baseSha: r.spanBase } : {}),
      ...(r.headSha ? { headSha: r.headSha } : {}),
    });
  }
  if (r.declined) w.declined = true;
  if (!r.committed) {
    // An in-worktree afterCommit gate revert never reaches
    // cherry-pick, so it never touches trunk on its own — record its
    // captured footprint here so the ledger rewrite lands it on
    // trunk instead of it living only in the gitignored prior-attempt
    // record.
    if (r.footprint && r.footprint.length > 0) {
      rows.push({
        entryTag: r.entry.tag,
        outcome: "afterCommit-reverted",
        footprint: r.footprint,
        ...(r.spanBase ? { baseSha: r.spanBase } : {}),
        ...(r.headSha ? { headSha: r.headSha } : {}),
      });
    }
    if (r.gateFailure) w.gateFailures.push(r.gateFailure);
  }
  w.mergeOutcomes.push(...rows);
  return rows;
}

/** What a batched merge leaves its drain to do. */
type BatchLanding =
  | {
      /** Trunk fast-forwarded to the candidate, so the ledger commit is already there. */
      fate: "merged";
      shipped: readonly PendingEntry[];
      update: PendingRewriteResult | undefined;
    }
  | {
      /**
       * Trunk named no span of the batch — the branch moved under the
       * candidate, or the checkout's own uncommitted work declined the move:
       * these rows are the drain's to land on trunk itself, each naming
       * whichever of the two its carry answered with.
       */
      fate: "refused";
      rows: readonly TickVerdictMergeOutcome[];
    }
  /** The candidate was discarded: the same spans are the drain's to carry one at a time. */
  | { fate: "discarded" };

/**
 * Carry several finished spans in one merge (spec/worktrees.md, *Batched
 * merges*): cherry-picked in order onto one candidate, the `afterMerge` gates
 * run **once** over it, and every span shipped in one ledger commit and one
 * fast-forward when they are green.
 *
 * Answers what the batch left its drain to do ({@link BatchLanding}).
 * `discarded` is the fallback the section names — red, or a conflict while
 * picking — and trunk named no span of the candidate that went, so the caller
 * merges the same spans one at a time, gated individually, and blame and revert
 * stay per entry. The batch's own gate rows stay on the stage either way: they
 * name a run that happened and what it cost, which is the one gate run more a
 * red batch is priced at.
 *
 * No gate failure, no prior-attempt record and no merge outcome is recorded for
 * a batch that did not ship. Each is a per-entry verdict, and the serial pass
 * the caller runs next is what earns one per entry; a record written here would
 * name every span for a verdict one of them is answerable for.
 */
async function carryBatch(
  w: WaveMerge,
  spans: readonly BatchCandidate[],
  /** This drain's ledger rewrite, run inside the candidate on the green exit. */
  land: (
    shipped: readonly PendingEntry[],
    rows: readonly TickVerdictMergeOutcome[],
    tree: string,
  ) => Promise<PendingRewriteResult | undefined>,
): Promise<BatchLanding> {
  const { leg, phase } = w.setup;
  const entryMergeGateResultsStart = w.mergeGateResults.length;
  /** Every entry this batch carries, for the lines that name all of them. */
  const tags = spans.map((s) => s.attempt.entry.tag).join(", ");
  /**
   * The one sentence a discarded candidate is reported in, whichever way it
   * was discarded — the carry's own `discarded` narration and the span-scoped
   * wall below both spend it, because the fallback they leave the drain is the
   * same one (`.claude/rules/engineering.md`, *The fix lands at the
   * mechanism*).
   */
  const discarded = (why: string): string =>
    `[flume] ${phase.name}: the candidate carrying the batch of ` +
    `${spans.length} is discarded (${why}); merging its spans one at a time`;
  const batch = await carryMergeBatch({
    leg,
    phase,
    onGateRow: (row, ms) => {
      w.mergeGateResults.push(row);
      w.timings.push({ kind: "gate", gate: row.gate, ms });
    },
    spans: spans.map(({ attempt: r, base, head }) => ({
      base,
      head,
      assignment: { entry: r.entry, steps: r.steps },
      narrate: {
        pickFailed: (message) =>
          `[flume] cherry-pick failed for ${r.entry.tag}: ${message}; the batch's candidate is discarded and its spans merge one at a time`,
        absorbed: (shas) =>
          `[flume] ${r.entry.tag}: the candidate already held ${shas.map((sha) => sha.slice(0, 8)).join(", ")} of ${base.slice(0, 8)}..${head.slice(0, 8)}; absorbed, not a conflict`,
        merged: (mergedSha, landedOnSha) =>
          mergedSha === landedOnSha
            ? `[flume] ${r.entry.tag}: trunk already holds the whole span ${base.slice(0, 8)}..${head.slice(0, 8)}; merged with no commit to add`
            : `[flume] cherry-picked ${r.entry.tag} → ${mergedSha.slice(0, 8)}`,
      },
    })),
    // Green: the `shipped` consult per span, asked with that span's own facts
    // and the batch's gate rows ({@link consultShipped}), and the one ledger
    // commit that retires every tag they named — both inside the candidate, so
    // the batch and the commit that ships it reach trunk in the one
    // fast-forward past this callback. Nothing here reaches the stage until
    // that move takes.
    land: async (green) => {
      const shipped: PendingEntry[] = [];
      const rows: TickVerdictMergeOutcome[] = [];
      const gateResults = w.mergeGateResults.slice(entryMergeGateResultsStart);
      for (const [i, { attempt: r, base }] of spans.entries()) {
        const verdict = await consultShipped(
          w,
          r,
          base,
          green.landed[i]!,
          green.candidate,
          gateResults,
        );
        shipped.push(...verdict.shipped);
        rows.push(verdict.outcome);
      }
      return {
        shipped,
        rows,
        update: await land(shipped, rows, green.candidate),
      };
    },
    narrate: {
      tipClaimed: (pid) =>
        `[flume] ${phase.name}: tip claimed by pid ${pid}; refusing to cherry-pick ${tags}, entries stay pending`,
      gateFailed: (gate) =>
        `[flume] afterMerge gate '${gate}' failed over the batch of ${spans.length}; each span merges on its own so blame and revert stay per entry`,
      discarded,
      fastForwardRefused: ({
        candidateSha,
        landedOnSha,
        refusal,
        carriedAgainOnto,
      }) =>
        `[flume] ${phase.name}: fast-forward of trunk from ${landedOnSha.slice(0, 8)} to the batch's candidate ${candidateSha.slice(0, 8)} refused (${refusal}); ` +
        (carriedAgainOnto === undefined
          ? `trunk unchanged, ${tags} stay pending`
          : `trunk now stands at ${carriedAgainOnto.slice(0, 8)}, so the batch is carried again onto it`),
    },
  }).catch(spanWall);
  if (batch.fate === "walled") {
    // A span-scoped wall over a batch names no span — the batch withholds
    // every per-span fact by construction — so it is the candidate that goes,
    // exactly as a red gate or a conflicting pick sends it. The serial pass
    // the caller runs next is where the wall recurs for the one span that
    // raised it and ends that span alone.
    leg.log.warn(discarded(batch.message));
    return { fate: "discarded" };
  }
  if (batch.fate === "tip-moved" || batch.fate === "uncommitted-work") {
    // Trunk was not this merge's to move — a foreign engine held the claim
    // before the first pick, a writer landed under the judged candidate, or
    // the checkout's own uncommitted work declined the move — so no span of
    // the batch is on trunk and none is retryable from a landed sha. Each
    // span's two shas are the whole recovery handle: the entry stays pending
    // and its commits outlive the branch teardown deletes. Reported per span
    // rather than once for the batch, because the refusal is every entry's
    // fate (`.claude/rules/engineering.md`, *A fact the engine holds is
    // reported, never rediscovered*).
    //
    // The tick's tip-moved fact follows the carry's own fate and not the
    // refusal in general: only the first two are a ref that raced
    // (`TickVerdict.tipMoved`, `src/tickVerdict.ts`).
    if (batch.fate === "tip-moved") w.tipMoved = true;
    const rows = spans.map(
      ({ attempt: r, base, head }): TickVerdictMergeOutcome => ({
        entryTag: r.entry.tag,
        outcome: batch.fate,
        baseSha: base,
        headSha: head,
      }),
    );
    w.mergeOutcomes.push(...rows);
    return { fate: "refused", rows };
  }
  if (batch.fate === "discarded") return { fate: "discarded" };
  // Trunk fast-forwarded to the candidate, so everything the landing step
  // wrote into it is on trunk now — and only now does any of it reach the
  // stage, exactly as a single span's own landing does ({@link carrySpan}).
  w.shipped.push(...batch.landing.shipped);
  w.mergeOutcomes.push(...batch.landing.rows);
  return {
    fate: "merged",
    shipped: batch.landing.shipped,
    update: batch.landing.update,
  };
}

/**
 * The trunk half of one finished attempt, inside {@link drainWaiting}'s ship
 * lock: the merge marker it stakes, the wave's reading of the carry its span
 * takes (`carryMergeSpan`, `src/mergeSpan.ts`), and the `shipped` consult a
 * landed span reaches. Everything it observed away from trunk is
 * {@link foldAttemptFacts}'s.
 *
 * The carry itself is the sequence a singleton phase's span takes too, so what
 * is left here is what only a wave has: rows and records under this entry's
 * tag, the blame each failure it recorded carries, and the consult that
 * decides whether landing on trunk shipped.
 *
 * A step of the carry that throws over this span's own material is this
 * span's failed merge rather than the wave's wall ({@link spanWall}): the row
 * and the blame are the same per-entry shape every other merge-stage failure
 * here takes, and the drain goes on.
 *
 * Answers with what this span leaves its drain to do: the one merge outcome it
 * earned, if any, and the entries its span shipped, empty where it shipped
 * none. Returned rather than pushed onto the stage's arrays alone, because the
 * drain's ledger commit needs exactly this span's own rows and those arrays
 * are wave-cumulative.
 */
async function carrySpan(
  w: WaveMerge,
  r: EntryAttempt,
  /** This drain's ledger rewrite, run inside the candidate on the green exit. */
  land: (
    shipped: readonly PendingEntry[],
    rows: readonly TickVerdictMergeOutcome[],
    tree: string,
  ) => Promise<PendingRewriteResult | undefined>,
): Promise<{
  outcome?: TickVerdictMergeOutcome;
  /** The tags this span shipped, as entries — empty on every exit short of a ruled-on land. */
  shipped: readonly PendingEntry[];
  /**
   * Whether trunk fast-forwarded to this span's candidate. True is the one
   * exit on which the ledger commit below is already on trunk; on every other
   * the candidate was discarded and the drain's own commit has the rows.
   */
  landed: boolean;
  /** What the rewrite inside the candidate answered, present only when `landed`. */
  update?: PendingRewriteResult | undefined;
}> {
  // Nothing to carry: the attempt left no span on its branch — declined,
  // render-refused, reverted in its worktree. What it observed is already
  // folded ({@link foldAttemptFacts}).
  if (!r.committed) return { shipped: [], landed: false };
  const { leg, phase } = w.setup;
  const ref = priorAttemptRef(phase, r.entry);
  // `mergeGateResults` is wave-cumulative (never reset per entry —
  // `allGateResults` at close needs the whole wave's worth). Capture this
  // entry's own starting offset so `ShipContext.gateResults` below can
  // slice out just the results this entry's own afterMerge gates append,
  // never an earlier sibling's (spec/pending.md "Ship detection trusts the
  // agent's own account").
  const entryMergeGateResultsStart = w.mergeGateResults.length;
  const carried = await carryMergeSpan({
    leg,
    phase,
    base: r.spanBase,
    head: r.headSha,
    // The slot's own entry and its steps, already in hand for the ship
    // consult below: the gates over this span judge one session, and the
    // session's footprint is both (`GateContext.assignment`, `src/Gate.ts`).
    assignment: { entry: r.entry, steps: r.steps },
    ref,
    onGateRow: (row, ms) => {
      w.mergeGateResults.push(row);
      w.timings.push({ kind: "gate", gate: row.gate, ms });
    },
    // Green: the `shipped` consult and the ledger rewrite that retires what it
    // named, both inside the candidate, so the span and the commit that ships
    // it reach trunk in the one fast-forward past this callback. The consult's
    // verdict rides back out with the rewrite's result and reaches the stage
    // only if that move takes ({@link carryMergeSpan}'s `land`).
    land: async (green) => {
      const verdict = await consultShipped(
        w,
        r,
        r.spanBase,
        green,
        green.candidate,
        w.mergeGateResults.slice(entryMergeGateResultsStart),
      );
      return {
        ...verdict,
        update: await land(verdict.shipped, [verdict.outcome], green.candidate),
      };
    },
    // The wave's own vocabulary: every line names the entry whose span this is
    // and what a refusal leaves it as, because a fanout tick's log is read for
    // which of N entries it is about.
    narrate: {
      tipClaimed: (pid) =>
        `[flume] ${phase.name}: tip claimed by pid ${pid}; refusing to cherry-pick ${r.entry.tag}, entry stays pending`,
      pickFailed: (message) =>
        `[flume] cherry-pick failed for ${r.entry.tag}: ${message}; entry stays in pending`,
      absorbed: (shas) =>
        `[flume] ${r.entry.tag}: trunk already held ${shas.map((sha) => sha.slice(0, 8)).join(", ")} of ${r.spanBase.slice(0, 8)}..${r.headSha.slice(0, 8)}; absorbed, not a conflict`,
      gateFailed: ({ gate, message, recordPath }) =>
        `[flume] afterMerge gate '${gate}' failed for ${r.entry.tag} (${message}); discarding only that entry's candidate (clean siblings stay shipped); ${priorAttemptRecordedAt(recordPath)}`,
      // The bare refusal, with both shas short and named once each: the same
      // sentence a singleton's leg reads (`src/singletonTick.ts`), plus the
      // tail only a wave has to say — and the tail the carry's own answer
      // decides, because a refusal it is about to absorb is not this entry's
      // fate (`carriedAgainOnto`, `src/mergeSpan.ts`).
      fastForwardRefused: ({
        candidateSha,
        landedOnSha,
        refusal,
        carriedAgainOnto,
      }) =>
        `[flume] ${r.entry.tag}: fast-forward of trunk from ${landedOnSha.slice(0, 8)} to candidate ${candidateSha.slice(0, 8)} refused (${refusal}); ` +
        (carriedAgainOnto === undefined
          ? `trunk unchanged, entry stays pending; other entries continue`
          : `trunk now stands at ${carriedAgainOnto.slice(0, 8)}, so the span is carried again onto it`),
      merged: (mergedSha, landedOnSha) =>
        mergedSha === landedOnSha
          ? `[flume] ${r.entry.tag}: trunk already holds the whole span ${r.spanBase.slice(0, 8)}..${r.headSha.slice(0, 8)}; merged with no commit to add`
          : `[flume] cherry-picked ${r.entry.tag} → ${mergedSha.slice(0, 8)}`,
    },
  }).catch(spanWall);
  if (carried.fate === "walled") {
    // A step of this span's carry threw and declared the failure this span's
    // (`MergeWallScope`, `src/mergeSpan.ts`): the candidate is discarded,
    // trunk never named the span, and the drain goes on to the siblings behind
    // it. Blamed unconditionally — the wall is one entry's by the declaration
    // that raised it, which is what the run quarantine isolates on — and the
    // span's two shas are its recovery handle the way every other uncarried
    // span's are.
    leg.log.warn(
      `[flume] ${r.entry.tag}: ${carried.step} threw ` +
        `(${carried.message}); that entry's candidate is discarded and it ` +
        `stays pending, and the spans behind it are still carried`,
    );
    w.mergeFailures.push({
      ...blamedOn(r.entry),
      ...stageFailureFacts(carried.message),
    });
    return {
      shipped: [],
      landed: false,
      outcome: {
        entryTag: r.entry.tag,
        outcome: "merge-walled",
        baseSha: r.spanBase,
        headSha: r.headSha,
      },
    };
  }
  if (carried.fate === "tip-moved" || carried.fate === "uncommitted-work") {
    // Trunk holds nothing of the span: the shared ref raced during this wave's
    // own merge step — distinct from the per-entry ancestry refusal {@link
    // foldAttemptFacts} rows as `dropped-work` — or the primary checkout's
    // uncommitted work declined the move, which raced with nothing and so
    // leaves the tick's tip-moved fact unset (`TickVerdict.tipMoved`,
    // `src/tickVerdict.ts`). The span's two shas are the whole recovery
    // handle either way: the entry stays pending and its commits outlive the
    // branch teardown deletes.
    if (carried.fate === "tip-moved") w.tipMoved = true;
    return {
      shipped: [],
      landed: false,
      outcome: {
        entryTag: r.entry.tag,
        outcome: carried.fate,
        baseSha: r.spanBase,
        headSha: r.headSha,
      },
    };
  }
  if (carried.fate === "cherry-pick-conflict") {
    // A merge-stage failure — always entry-scoped, so
    // superviseLoop's quarantine leg can isolate it exactly like a
    // tagged provisioning failure.
    w.mergeFailures.push({ ...blamedOn(r.entry), ...carried.failure });
    return {
      shipped: [],
      landed: false,
      outcome: {
        entryTag: r.entry.tag,
        outcome: carried.fate,
        // The footprint the carry captured off the span's own two commits, which
        // is what `commitPendingUpdate` (`src/pendingLedger.ts`) lands on trunk
        // for the retry to partition against.
        ...(carried.footprint ? { footprint: carried.footprint } : {}),
        baseSha: r.spanBase,
        headSha: r.headSha,
      },
    };
  }
  if (carried.fate === "afterMerge-reverted") {
    // The gate's own attribution decides the entry-scoped half: a gate
    // declaring `blamesSpan: false` leaves the failure unblamed, so the
    // run-scoped quarantine never holds this entry for a wall it was told
    // the entry did not build (spec/chain.md "What a gate returns").
    const blame = carried.blamesSpan === false ? {} : blamedOn(r.entry);
    w.gateFailures.push({ ...blame, ...carried.gateFailure });
    w.mergeReverted.push(r.entry);
    // The span the pick added onto the candidate — the pair the gates judged —
    // and not the entry's own span base, because a span row's two shas always
    // bound the same range. The entry stays pending; its retry carries the
    // prior-attempt block the carry wrote while the candidate's sha was still
    // reachable.
    return {
      shipped: [],
      landed: false,
      outcome: {
        entryTag: r.entry.tag,
        outcome: carried.fate,
        footprint: carried.touchedPaths,
        baseSha: carried.landedOnSha,
        headSha: carried.mergedSha,
      },
    };
  }

  // Trunk fast-forwarded to the candidate, so everything the landing step
  // wrote into it is on trunk now — and only now does it reach the stage.
  return {
    outcome: carried.landing.outcome,
    shipped: carried.landing.shipped,
    landed: true,
    update: carried.landing.update,
  };
}

/**
 * Ask the phase whether a span that landed on trunk and passed its gates
 * *shipped*, and answer with the row either way.
 *
 * Trunk holding the whole span leaves the pick nothing to add, and the entry is
 * merged all the same. `shipped` is asked exactly as for any other merge —
 * whether work already on trunk ships is the chain's reading, never the
 * engine's (spec/loop.md "Tip verify — one writer per branch, absorption at the
 * merge").
 *
 * Landing on trunk isn't shipping, and the engine does not decide which of the
 * two this is. It reports facts; the chain interprets (spec/pending.md "Ship
 * detection trusts the agent's own account"; .claude/rules/engine-boundary.md
 * "Told, not inferred"). Undeclared means shipped.
 *
 * One home for the consult, because a batched merge reaches it per span with
 * the batch's own gate rows and a serial merge reaches it with that span's
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*): which
 * rows the predicate reads is the caller's, and everything the consult then
 * does with a refusal — the warning, the prior-attempt record, the stage
 * failure — is the same either way.
 */
async function consultShipped(
  w: WaveMerge,
  r: EntryAttempt,
  /** The span's base, read where `committed` narrowed it ({@link BatchCandidate}). */
  spanBase: string,
  landed: { mergedSha: string; landedOnSha: string; touchedPaths: string[] },
  /**
   * The tree the span's commit landed in, which is what this consult reports
   * as `ShipContext.repoRoot` (`src/Phase.ts`): a single span's own candidate
   * — the tree trunk fast-forwards to once this verdict and the rewrite behind
   * it have landed on it (`spec/worktrees.md`, *Per-entry `afterMerge` revert
   * isolation*) — or the one a batch shares, which is the same tree at a width
   * (`spec/worktrees.md`, *Batched merges*). Handed in rather than read off the
   * leg: a predicate inspecting the merged result must open the tree that holds
   * it, and the primary checkout does not hold a candidate's spans until the
   * fast-forward takes.
   */
  tree: string,
  mergeGateResults: readonly ReportedGateResult[],
): Promise<{
  shipped: readonly PendingEntry[];
  outcome: TickVerdictMergeOutcome;
}> {
  const { leg, phase } = w.setup;
  // Everything this span may ship: the entry it was handed and that entry's
  // steps, which are the work of the same one session (spec/pending.md "Ship
  // detection trusts the agent's own account"). The entry leads, so the
  // resolution below answers in the queue's own order whatever order the
  // predicate named its tags in.
  const shippable = [r.entry, ...r.steps];
  let declared: readonly string[];
  // spec/chain.md "What a hook receives": a `shipped` the engine cannot read
  // is not an empty list. The outcome is the one the seam already has for a
  // predicate that declines — entry stays pending, commit stays on trunk,
  // merge bookkeeping below completes — but the verdict names what the hook
  // did, so a broken predicate never reads back as a deliberate park. Two
  // ways to be unreadable and one class: a throw, and a list the span cannot
  // ship ({@link unshippableTags}). Held apart only for the line an operator
  // reads, which says which of the two it was.
  let threw: string | undefined;
  try {
    declared =
      phase.shipped?.({
        entry: r.entry,
        steps: r.steps,
        mergedSha: landed.mergedSha,
        baseSha: spanBase,
        touchedPaths: landed.touchedPaths,
        gateResults: [...r.gateResults, ...mergeGateResults],
        worktreePath: r.worktreePath,
        repoRoot: tree,
      }) ?? shippable.map((e) => e.tag);
  } catch (err) {
    threw = thrownMessage(err);
    declared = [];
  }
  const unshippable =
    threw === undefined ? unshippableTags(r, declared) : undefined;
  const broke = threw ?? unshippable;
  // The entries behind the tags, filtered out of the offered set rather than
  // looked up one by one: that dedupes a tag named twice and keeps the
  // queue's order, and a set the engine refused ships nothing at all.
  const shipped =
    broke === undefined
      ? shippable.filter((e) => declared.includes(e.tag))
      : [];
  if (shipped.length === 0) {
    // spec/loop.md "Prior-outcome feedback to the retrying tick": the
    // entry stays queued, so its next tick is a retry and gets the same
    // channel every other queue-unchanged outcome gets. Without it the
    // fact lives only in the verdict log, which a chain can only reach
    // by re-deriving "was the last attempt declined" from history —
    // exactly the rebuild `TickContext.priorAttempts` exists to spare
    // it. Cleared by the existing shipped-entry sweep the ledger rewrite
    // runs the moment a later attempt ships clean. `broke` rides it for
    // the same reason it rides the merge outcome below: the disk record is
    // what the *next* process reads, and a broken predicate collapsing into
    // "the chain parked this" is a wall the retry would invent.
    //
    // This entry's own record in this entry's own slot, so a store that will
    // not take it ends this span and costs no sibling its carry
    // (`MergeWallScope`, `src/mergeSpan.ts`).
    //
    // The line below follows this write, not the other way round: it names
    // the record, and a store that will not take it ends the span with a
    // wall naming the step — the order every leg that records a failure
    // reports in (`src/tickAttempt.ts`, `src/mergeSpan.ts`).
    const recordPath = await declareMergeWall(
      "span",
      "the not-shipped prior-attempt record",
      () =>
        leg.attempts.write(
          priorAttemptRef(phase, r.entry),
          buildNotShipped(landed.mergedSha, landed.touchedPaths, broke),
        ),
    );
    leg.log.warn(
      `[flume] ${r.entry.tag}: cherry-picked ${landed.mergedSha.slice(0, 8)} but ${phase.name}.shipped ${
        threw !== undefined
          ? `threw: ${threw}`
          : unshippable !== undefined
            ? `answered with a list this span cannot ship — ${unshippable}`
            : "named no tag"
      } — commit stays on trunk, entry stays pending; ${priorAttemptRecordedAt(recordPath)}`,
    );
    // A broken hook is a stage failure; an empty list is not. The run's accounting
    // reads this list, never the `not-shipped` outcomes — the outcome
    // is the entry's fate, and re-filtering it for the throws would rebuild
    // beside the engine the split the engine already made
    // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
    // never rediscovered*). Blamed by `blamedOn` unconditionally: the consult
    // only happens for a span this wave carried, so the entry is always
    // there, and a hook broken for one entry is exactly what the per-entry
    // leg exists to isolate.
    if (broke !== undefined)
      w.shipFailures.push({
        ...blamedOn(r.entry),
        ...stageFailureFacts(broke),
      });
    return {
      shipped: [],
      outcome: {
        entryTag: r.entry.tag,
        outcome: "not-shipped",
        baseSha: landed.landedOnSha,
        headSha: landed.mergedSha,
        ...(broke === undefined ? {} : { threw: broke }),
      },
    };
  }
  // `merged` whether the list was the whole span or part of it: the commit
  // landed and the chain did not decline it. Which tags left is the shipped
  // set this answers with, and an entry whose own tag is not among them reads
  // `shipped: false` beside this `merged` — the pair that tells a partial
  // ship from a park (`FanoutEntryOutcome`, `src/Phase.ts`).
  return {
    shipped,
    outcome: {
      entryTag: r.entry.tag,
      outcome: "merged",
      baseSha: landed.landedOnSha,
      headSha: landed.mergedSha,
    },
  };
}

/**
 * Why a `shipped` list is one the engine cannot read, or `undefined` for one
 * this span can ship. Two refusals, both over what the rewrite behind this
 * consult would otherwise *delete* (`commitPendingUpdate`,
 * `src/pendingLedger.ts`) — the one thing the engine's own mechanics consume
 * the list for (`.claude/rules/engine-boundary.md`, *Capability vs
 * convention*):
 *
 * - a tag the span was never offered, which names an entry some other
 *   session is carrying, or none at all;
 * - a set that is not closed downward over the offered subtree: a tag that
 *   leaves while an offered entry whose `parent` names it stays, which would
 *   remove the file that `parent` resolves through and leave a queue no later
 *   read can parse (`spec/pending.md`, *The queue is a forest*).
 *
 * The second is one rule and not two, because **steps nest**: a step's parent
 * is its work entry *or another of its steps* (`PARENT_KINDS`,
 * `src/PendingSchema.ts`), so the entry's own tag without every one of its
 * steps is this rule read at the top of the subtree, and a mid-level step
 * without its substeps is the same removal one level down. Downward closure
 * says both — naming a tag obliges its children, and theirs in turn — so the
 * entry's arm is an instance rather than a clause of its own.
 *
 * Refused rather than narrowed or completed: a list the engine quietly fixed
 * up would ship a tag the chain did not name, and a queue written past this
 * point is one an operator repairs by hand
 * (`.claude/rules/engineering.md`, *Loud or nothing*). The engine's own
 * undeclared default names the entry and every step, so nothing a chain gets
 * for free lands here.
 */
function unshippableTags(
  r: EntryAttempt,
  declared: readonly string[],
): string | undefined {
  const offered = [r.entry, ...r.steps];
  const named = new Set(declared);
  const foreign = declared.filter((tag) => !offered.some((e) => e.tag === tag));
  if (foreign.length > 0) {
    return `shipped named ${foreign.join(", ")}, which is neither ${r.entry.tag} nor a step of it`;
  }
  // Orphans grouped under the tag that would strand them, in the queue's
  // order: one phrase per leaving parent, so a list that broke the closure in
  // two places names both rather than the first the walk happened to reach.
  // The entry's own `parent` is the one link that can point outside the
  // offered subtree — the group or epic above it — and a tag nobody named is
  // not leaving, which is what the `named` read of a parent says.
  const orphaned = new Map<string, string[]>();
  for (const e of offered) {
    if (named.has(e.tag) || e.parent === undefined || !named.has(e.parent))
      continue;
    orphaned.set(e.parent, [...(orphaned.get(e.parent) ?? []), e.tag]);
  }
  if (orphaned.size === 0) return undefined;
  const without = [...orphaned].map(
    ([parent, left]) => `${parent} without its step(s) ${left.join(", ")}`,
  );
  return `shipped named ${without.join("; ")}, which the queue cannot hold: a step's parent names an entry in the same queue`;
}

/**
 * Close the stage once every attempt has been carried: the facts the wave leg
 * folds into its `TickResult` and its verdict.
 *
 * Nothing here touches trunk. Each pick landed its own ledger commit and
 * retired its own merge marker inside its own ship-lock hold
 * ({@link drainWaiting}), so what is left of the stage is the fold over what
 * those picks observed.
 */
export function closeWaveMerge(w: WaveMerge): WaveMergeResult {
  // A span offered and never carried is a commit this wave dropped with nothing
  // on any surface saying so — the one failure the drive's shape makes
  // impossible and no type holds: one drain is chained per offered attempt and
  // each drain carries at least the front of the queue, so the queue is empty by
  // the last of them (`drainWaiting`). Refused rather than closed over
  // (`.claude/rules/engineering.md`, *Loud or nothing*); a wave that walled
  // never reaches here, and its uncarried spans are rowed instead
  // ({@link abandonWaiting}).
  if (w.waiting.length > 0) {
    throw new Error(
      `${w.setup.phase.name}: ${w.waiting.length} finished span(s) were ` +
        `waiting on the ship lock when the merge stage closed ` +
        `(${w.waiting.map((s) => s.attempt.entry.tag).join(", ")}): every ` +
        `offered span is carried or rowed, so this is a merge drive that lost ` +
        `one`,
    );
  }
  const noCommit = waveNoCommitCause(
    waveCommitted(w),
    w.attempts,
    w.mergeReverted,
  );

  return {
    shipped: w.shipped,
    mergeReverted: w.mergeReverted,
    allGateResults: waveGateResults(w),
    timings: w.timings,
    committedWave: waveCommitted(w),
    ledgerShas: w.ledgerShas,
    ...(w.gatedTip ? { gatedTip: w.gatedTip } : {}),
    mergeOutcomes: w.mergeOutcomes,
    mergeFailures: w.mergeFailures,
    gateFailures: w.gateFailures,
    shipFailures: w.shipFailures,
    tipMoved: w.tipMoved,
    declined: w.declined,
    ...(noCommit ? { noCommit } : {}),
  };
}

/**
 * Every gate row this wave has produced so far — the attempts' own rows, then
 * this stage's afterMerge rows. Read by the stage's close and by a mid-wave
 * ledger refusal's verdict, so the two cannot describe one wave differently.
 */
function waveGateResults(w: WaveMerge): ReportedGateResult[] {
  return [...w.attemptGateResults, ...w.mergeGateResults];
}

/** Whether any span this wave has carried shipped. Same two readers. */
function waveCommitted(w: WaveMerge): boolean {
  return w.shipped.length > 0;
}

/**
 * One pick's ledger rewrite (`commitPendingUpdate`, `src/pendingLedger.ts`),
 * inside the ship-lock hold that pick already owns: retire the tag if it
 * shipped, drain the `blockedBy` gates it was holding, record the footprint a
 * failed merge observed, and commit the result.
 *
 * Scoped to this pick's own records rather than the wave's. A wave is a
 * rolling series of merges, so a rewrite deferred to its end leaves a queue on
 * disk listing entries already on the trunk for as long as the slowest agent
 * runs (`spec/worktrees.md`, *Fanout and worktrees — provisioning, isolation,
 * teardown*).
 *
 * Records the refusal on the stage and re-throws the cause when the rewrite
 * refuses: this pick and every pick before it are already on trunk, so the
 * facts naming them ride the error out of the leg rather than vanishing with
 * it — built once the siblings the wave is still carrying have settled
 * ({@link waveWallThrow}), which is the wave leg's own throw site
 * (`src/waveTick.ts`).
 *
 * Returns the result the rewrite reported, so the caller's own tip read turns
 * on the rewrite's statement rather than on a second reading of the ref
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*). `undefined` is no rewrite at all: this pick shipped nothing
 * and recorded no footprint, so there was nothing for one to write.
 *
 * `tree` is where the rewrite is derived, written and committed
 * (`commitPendingUpdate`'s `landing`, `src/pendingLedger.ts`): a green span's
 * candidate, so the commit rides the fast-forward that carries the span, or
 * the primary checkout for the commits with no candidate behind them.
 */
async function commitAttemptLedger(
  w: WaveMerge,
  shippedNow: readonly PendingEntry[],
  outcomesNow: readonly TickVerdictMergeOutcome[],
  tree: string,
): Promise<PendingRewriteResult | undefined> {
  const { leg, phase, partitionIgnore } = w.setup;
  // `commitPendingUpdate` derives the footprints straight off these merge
  // outcomes, the same records this wave's TickVerdict carries — no separate
  // observed-files bookkeeping here.
  const footprintTags = outcomesNow.flatMap((m) =>
    m.entryTag && m.footprint && m.footprint.length > 0 ? [m.entryTag] : [],
  );
  if (shippedNow.length === 0 && footprintTags.length === 0) return undefined;
  // A shipped entry committed clean *and* passed its afterMerge gate — clear
  // any stale prior-attempt slot so its next plan/build cycle starts with no
  // false signal.
  for (const s of shippedNow) {
    await leg.attempts.clear(priorAttemptRef(phase, s));
  }
  const shippedTags = shippedNow.map((s) => s.tag);
  // The rewrite can refuse, and every way it does propagates past the wave's
  // worktree cleanup, straight to `tick()`'s catch. Its read is the strict
  // `readPending()` (.claude/rules/engineering.md "Loud or nothing"), so a
  // queue corrupted by something outside this tick in the window since the
  // wave's decide-read refuses rather than overwriting the file with a rewrite
  // derived from `[]`; and its commit is a `git commit --only` over the paths
  // it names, which fatals under a paused merge or cherry-pick in the primary
  // checkout and on a path git finds unchanged. Already-shipped commits stay
  // on trunk in every case. Surviving worktrees are the accepted cost of
  // refusing rather than proceeding, and they stand on disk until the sweep
  // the next `flume loop` start runs (`sweepStaleWorktrees`,
  // `src/worktrees.ts`) takes the directory and the branch it was cut on — a
  // prune, which drops the metadata of a directory already gone, takes
  // neither.
  let update: PendingRewriteResult;
  try {
    update = await commitPendingUpdate(
      leg,
      shippedTags,
      outcomesNow,
      partitionIgnore,
      tree,
    );
  } catch (err) {
    // The verdict for this refusal is built where the wave has settled, not
    // here (`waveWallThrow`): a slot still running can fold a decline or
    // raise a render refusal behind this pick, and a verdict built at this
    // point names neither (spec/loop.md "The tick verdict — one facts
    // artifact"). The cause goes on the stage and travels bare, since the
    // wave leg holds it beside throws that are not refusals at all.
    w.refusal = { cause: err };
    throw err;
  }
  if (update.exit === "tip-claimed") {
    // The refusal's own disk state, from the call that took it rather than
    // from this site's memory of where its tip check sits: the claim is read
    // before the rewrite is written, so the queue at `update.path` is still
    // the one the call read — the operator has nothing to attribute here,
    // which is the half of this pair the commit refusal above cannot say
    // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
    // never rediscovered*). The path is the ledger's own spelling, never
    // `plan/pending` restated here over a location the chain chose.
    leg.log.warn(
      `[flume] ${phase.name}: tip claimed before the pending-ledger commit; ` +
        `${update.path} is unchanged on disk, no rewrite written — ` +
        `shipped entries already on trunk stay shipped`,
    );
    return update;
  }
  // Same fact again, so the line an operator reads and the sha the handoff
  // carries can never disagree: a no-commit exit says so in words, and a sha
  // is quoted only where the rewrite reported one. Which no-commit exit is the
  // rewrite's own statement, never a cause keyed off the one `undefined` all
  // three of them answer with — read off the sha alone, a queue whose fresh
  // re-read no longer carries the shipped entry's file was reported as an
  // out-of-tree dock, and a relocated dock that had just written the queue was
  // reported as a footprint already recorded
  // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
  // never rediscovered*).
  leg.log.info(
    update.exit === "committed"
      ? shippedTags.length > 0
        ? `[flume] ship commit ${update.commitSha.slice(0, 8)}: ${shippedTags.join(", ")}`
        : `[flume] footprint commit ${update.commitSha.slice(0, 8)}: ${footprintTags.join(", ")}`
      : noCommitLine(update.exit, shippedTags, footprintTags),
  );
  return update;
}

/**
 * The operator line for a ledger rewrite that wrote no commit: what the queue
 * this pick was about to move is now, in the words of the exit the rewrite
 * reported (`PendingRewriteNoCommitExit`, `src/pendingLedger.ts`).
 *
 * `tip-claimed` never reaches here — its caller above returns on the warning
 * that names the claim — so the two arms left are the two states an operator
 * has to tell apart: a queue that already said what this rewrite would have
 * said, and a queue written to a dock git cannot see.
 */
function noCommitLine(
  exit: PendingRewriteNoCommitExit,
  shippedTags: string[],
  footprintTags: string[],
): string {
  const subject =
    shippedTags.length > 0
      ? `shipped ${shippedTags.join(", ")}`
      : `footprints for ${footprintTags.join(", ")}`;
  return exit === "dock-outside-repo"
    ? `[flume] ${subject}; pending updated on disk, no chore commit (dock outside repo)`
    : `[flume] ${subject}; pending already up to date, no commit`;
}

/**
 * The error a walled wave leaves with, at the point every slot it opened has
 * finished: this wave's facts as they *settled*, carried on the throw for
 * `tick()` to report.
 *
 * Every wall leaves carried, never its cause alone. A marker whose stake would
 * not write, a prior-attempt record the store refused, a `revParse` the disk
 * failed, an agent that exploded: each of them leaves behind what a refused
 * rewrite leaves — the picks before it cherry-picked and gated onto trunk, a
 * usage row per agent that ran, the merge rows and gate rows the stage folded
 * — and a bare re-throw discards all of it
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*).
 *
 * One selection over both holders the wave leg fills ({@link WaveWallHeld}),
 * never a throw site per holder: a wave can hit a slot leg's throw and a
 * refusing rewrite in the same breath — a teardown that failed beside a
 * sibling pick whose rewrite read an unparseable queue — and a throw site per
 * holder lets whichever one the leg tested first decide the class, which is
 * how a {@link WaveMerge.refusal} this stage had recorded came to reach no
 * surface at all. The ranking lives in {@link waveWall} instead.
 *
 * Called from the wave leg's own throw site rather than from the pick or the
 * slot that threw (`src/waveTick.ts`): the wall stops the wave carrying any
 * further span, but the siblings already running still settle behind it, and a
 * decline folded or a render refusal raised in that window is a fact of this
 * tick. A verdict built at the pick names whichever of them happened to have
 * landed first (spec/loop.md "The tick verdict — one facts artifact").
 */
export async function waveWallThrow(
  w: WaveMerge,
  held: WaveWallHeld,
): Promise<WaveCarriedThrow> {
  const [classed, ...rest] = waveWall(w, held);
  const { cause, ledger, event } = classed;
  const unclassedWalls = rest.map((wall) => ({
    event: wall.event,
    ...stageFailureFacts(thrownMessage(wall.cause)),
  }));
  // Said once, here, where the ranking is: the classed wall reaches the
  // operator on the verdict's own summary line and nothing prints the rest,
  // so a wave that walled twice read as a wave that walled once.
  for (const wall of unclassedWalls)
    w.setup.leg.log.warn(
      `[flume] ${w.setup.phase.name}: ${wall.event} beside the wall this wave reports (${wall.message}); both stand, and the verdict names both`,
    );
  const verdict = await settledWaveVerdict(
    w,
    cause,
    event,
    unclassedWalls,
    held.refillsClosed,
  );
  return ledger
    ? new WaveLedgerRefusal(cause, verdict)
    : new WaveCarriedThrow(cause, verdict);
}

/**
 * The two holders a wave leg fills on its way to leaving by a throw: the
 * first throw out of the merge stage, and the first out of a slot's own leg
 * (`runFanout`, `src/waveTick.ts`). One, the other, or both — a wave walls on
 * whichever it hits first and keeps running until every slot it opened has
 * settled, so the second wall is a window's worth of work away, not a
 * contradiction.
 */
interface WaveWallHeld {
  readonly mergeError: unknown;
  readonly slotError: unknown;
  /**
   * The one thing the leg holds here that is no wall: the refill boundary the
   * chain's own predicate closed before this wave walled, where it closed one
   * (`spec/worktrees.md`, *A refill asks the chain*). The ranking below never
   * reads it; it rides the verdict so a walled wave reports the fact exactly
   * as a completing one does, rather than losing it with the throw.
   */
  readonly refillsClosed?: RefillsClosed | undefined;
}

/**
 * Every wall a wave held, ranked, the one it reports first: for each, the
 * cause, whether that cause refused a pending ledger, and what happened in
 * the operator's words. The head decides the carry's class and the one
 * summary line the verdict names; the rest ride the verdict beside it as
 * facts ({@link UnclassedWall}), because a wave keeps running after its first
 * wall and the loser is a wall an operator still has to repair
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * Three arms, ranked, because a wave can hold more than one wall at once and
 * only one class reaches `tick()`:
 *
 * - A rewrite the merge stage recorded as refused ({@link WaveMerge.refusal})
 *   outranks either holder. It is the wall an operator repairs at the queue
 *   rather than at the tick, and the only one whose repair a walled wave can
 *   state — so a slot leg that threw beside it does not take the class off it.
 *   The refusal is read for its own cause too: the holder beside it is that
 *   same throw re-caught a layer out, and the class comes from the call that
 *   took the refusal rather than read back off a cause
 *   (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 * - A slot leg's throw next. A freed slot's decide-read over a queue this
 *   phase's fence does not admit refuses with a `PendingParseFailure`
 *   (`readPendingForDecision`, `src/pendingLedger.ts`) and is a ledger
 *   refusal; an agent that exploded, a hook that threw, a read of the tree
 *   that would not resolve refused no ledger and takes the base carry.
 * - The merge stage's own throw last: with no refusal recorded it is a marker
 *   the disk would not take, a record the store refused, a `revParse` that
 *   failed. Reported as no ledger refusal at all rather than assigned one
 *   this site would have to invent.
 *
 * Deduplicated by cause identity, which is why the recorded refusal above can
 * be listed beside the merge holder without double-reporting: the refusal
 * re-throws its cause, so the merge holder *is* that same object one layer
 * out, and one throw is one wall. Identity rather than a message comparison —
 * the same object is a fact, two errors reading alike is a guess
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * Non-empty over the holders the leg calls it with, which is at least one
 * (`waveThrows`, `src/waveTick.ts`): the merge stage's arm is last because a
 * wave holding neither holder never reaches here.
 */
function waveWall(
  w: WaveMerge,
  held: WaveWallHeld,
): readonly [WaveWallRank, ...WaveWallRank[]] {
  const refusal = w.refusal;
  const ranked: WaveWallRank[] = [];
  if (refusal !== undefined)
    ranked.push({
      cause: refusal.cause,
      ledger: true,
      event: "pending-ledger rewrite refused",
    });
  if (held.slotError !== undefined) {
    const ledger = held.slotError instanceof PendingParseFailure;
    ranked.push({
      cause: held.slotError,
      ledger,
      event: ledger ? "mid-wave queue re-read refused" : "a slot leg threw",
    });
  }
  if (held.mergeError !== undefined)
    ranked.push(mergeStageWall(held.mergeError));
  // The default is the merge arm this ranking's last rung already is, which
  // is how the selection stays total without a refusal it could never take:
  // a wave reaching here holds at least one of the three, so the list is
  // non-empty, and the type says so for the caller that reads the head.
  const [classed = mergeStageWall(held.mergeError), ...rest] = ranked;
  const seen: unknown[] = [classed.cause];
  const unclassed: WaveWallRank[] = [];
  for (const wall of rest) {
    if (seen.some((cause) => Object.is(cause, wall.cause))) continue;
    seen.push(wall.cause);
    unclassed.push(wall);
  }
  return [classed, ...unclassed];
}

/** The ranking's last rung, and its totality default ({@link waveWall}). */
function mergeStageWall(cause: unknown): WaveWallRank {
  return { cause, ledger: false, event: "the merge stage threw" };
}

/**
 * One wall as the ranking states it: the cause, whether that cause refused a
 * pending ledger, and what happened in the operator's words. The head of the
 * ranking spends all three — the carry's class, its `ledgerRefusal`, and the
 * verdict's summary line — and every wall behind it spends `event` alone,
 * on {@link UnclassedWall}.
 */
interface WaveWallRank {
  readonly cause: unknown;
  readonly ledger: boolean;
  readonly event: WaveWallEvent;
}

/**
 * The verdict a torn-down wave carries out, built from the wave facts as they
 * stand when its last slot has finished (spec/loop.md "The tick verdict — one
 * facts artifact"). This wave's shipped tags are already real — cherry-picked
 * and afterMerge-gated onto trunk — and every agent that ran has already left
 * its usage row; a thrown error is the only channel left once the wave leg
 * never returns, so the verdict rides it instead of being discarded the way a
 * plain re-throw would.
 *
 * Built for every throw out of a wave, never the parse failure alone: the
 * tags on trunk are the same facts whichever cause tore it down, and keying
 * the carry on a cause is how a `git commit --only` fatal — or a disk error,
 * or an `index.lock`, or an agent that exploded — came to lose a verdict the
 * parse failure's sibling arm kept. Which cause it was travels on the error
 * that carries this, for `tick()` to classify.
 *
 * `event` is what happened, in the operator's words, for the one summary line
 * the verdict carries. It arrives through {@link waveWallThrow}, naming the
 * wall that outranked the others — a rewrite behind a pick that refused, the
 * merge stage throwing outside one, a slot leg that threw ({@link waveWall})
 * — because an operator reading the verdict has a different repair for each.
 *
 * `why` reads the cause through `thrownMessage` (`src/thrown.ts`) — the same
 * fold {@link WaveCarriedThrow}'s own message takes, so the summary and the
 * error carrying it cannot describe one refusal differently.
 *
 * `unclassedWalls` is the rest of what the same ranking held — the walls that
 * reach no class, no exit arm and no summary line, and would otherwise reach
 * no surface at all ({@link UnclassedWall}).
 */
async function settledWaveVerdict(
  w: WaveMerge,
  cause: unknown,
  event: WaveWallEvent,
  unclassedWalls: readonly UnclassedWall[],
  refillsClosed: RefillsClosed | undefined,
): Promise<TickVerdict> {
  const {
    leg,
    phase,
    provisioned,
    provisionFailures,
    renderFailures,
    platformFailures,
    stakeLosses,
    clearedPriorAttempts,
  } = w.setup;
  const why = thrownMessage(cause);
  const shippedTags = w.shipped.map((s) => s.tag);
  const committed = waveCommitted(w);
  return buildTickVerdict({
    phaseName: phase.name,
    tags: provisioned.map((e) => e.tag),
    committed,
    noCommit: waveNoCommitCause(committed, w.attempts, w.mergeReverted),
    tipMoved: w.tipMoved,
    declined: w.declined,
    gateResults: waveGateResults(w),
    timings: w.timings,
    shippedTags,
    mergeOutcomes: w.mergeOutcomes,
    // spec/loop.md "Every agent invocation leaves a usage row": composed from
    // the rows this wave's agents already wrote, never a second copy the
    // stage carried — the rows on disk are the set, and a wave torn down
    // mid-flight reports exactly the ones it had paid for.
    invocations: await readInvocationRows(leg.flumeDir, phase.name),
    provisionFailures,
    renderFailures,
    stakeLosses,
    refillsClosed,
    mergeFailures: w.mergeFailures,
    gateFailures: w.gateFailures,
    shipFailures: w.shipFailures,
    platformFailures,
    unclassedWalls,
    clearedPriorAttempts,
    // The picks this wave landed before the wall are on trunk and gated, so
    // the tip the last of them left is reported exactly as a completing
    // wave's is — held on the stage from the hold that read it, never
    // re-derived from the tip below, which the wall may have moved past.
    gatedTip: w.gatedTip,
    summary:
      shippedTags.length > 0
        ? `${phase.name} shipped ${shippedTags.join(", ")} — ${event} (${why})`
        : `${phase.name}: ${event} (${why})`,
    // headSha: nothing that tore this wave down reached a commit of its own,
    // so the tip has not moved past what this wave's picks already landed — a
    // fresh read rather than the pre-throw sha the caller holds, so this
    // stays correct if a future revision moves the read point.
    headSha: await git.revParse(leg.repoRoot),
  });
}
