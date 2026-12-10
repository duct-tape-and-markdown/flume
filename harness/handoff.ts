/**
 * The package's default `handoff` (`spec/harness.md`, *The default
 * `handoff`*) — the wake set it reads off one tick's reported facts: every
 * slice whose window is live, plus build whenever the engine reports
 * anything pickable, named together in one answer. Hibernation is that set
 * coming out empty, never a rung a walk fell off the bottom of.
 *
 * **One answer, not a first choice.** How many of the woken phases run at
 * once is the supervisor's budget, and which of them runs first is the
 * chain's declared phase order — build first, the plan slices behind it. A
 * handoff naming one phase would be deciding both on their behalf, and a
 * consumer that raised its budget would still get one tick at a time.
 *
 * **Every input is a fact the engine reported.** The pickable set is
 * `TickResult.pickableAfter` — the dispatcher's own verdict, taken at the
 * same post-tick re-read the dispatcher took it at, never `isPickableNow`
 * re-run here with a default resolver and an empty capability set. Which
 * phase this handoff is running for is `TickResult.phaseName`, not a copy
 * closed over at construction. The queue and the record store the tick left
 * — `TickResult.pendingAfter` and `TickResult.priorAttempts` — reach the
 * slices as the engine reported them, never a re-parse of the agent's final
 * message and never the engine's own fates re-classified into the records
 * they were stamped onto (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*). What the engine reports, this module reads; what it does not,
 * this module does not invent.
 *
 * **The one fact no `TickResult` carries is handed in too.** Whether an inbox
 * record stands on the tip is a read of git, not of the tick, and it arrives
 * as a thunk the chain factory composed over the roots it holds
 * ({@link InboxOnTip}) — so the wake set stays pure over its own inputs and
 * reaches for no state root of its own.
 *
 * **No slice is named here.** A standing build refusal is a window the inbox
 * slice opens on, over the records it already reads at its own `shouldRun`
 * consult (`inboxWindow.ts`, `standingRefusal.ts`). This module's job is to
 * hand every slice the facts the tick reported; deciding which of them mean
 * one particular slice should run would be a second classifier beside that
 * window, and a second classifier is how one mode comes to route from one
 * surface and nowhere from the other (`.claude/rules/engineering.md`, *The
 * fix lands at the mechanism*).
 *
 * **The slices are a parameter.** Which windows a consumer's slices open
 * over, and how each is computed from disk, belong to the slices; this
 * module knows only their order and whether each says it is live. The chain
 * factory supplies them.
 *
 * **Two answers, one question.** The wake set names which phases the next
 * tick may run; {@link defaultRefusesEntry} names which entries build may be
 * handed when it does. Both are "what does the next tick get", and both read
 * only facts the engine reported.
 *
 * **The wake set, and no write to disk.** Routing is the whole of what this
 * module does: it reads the facts it is handed and names phases. The one
 * write the package makes from a build tick's outcome — the stop flag a
 * contract-touching ship leaves (`contractStop.ts`) — rides the per-span ship
 * consult instead, because it has to beat the wave's next refill and not the
 * result the wave reports once every refill has already been handed the
 * changed contract.
 */

import type {
  PendingEntry,
  QueueParseFailure,
} from "../src/PendingSchema.ts";
import type { EntryRefusalContext, Phase, TickResult } from "../src/Phase.ts";
import type { PriorAttempt } from "../src/Prompt.ts";

import {
  BUILD_PHASE,
  type HarnessPhase,
  type PlanSlice,
} from "./declaration.ts";
import { isStandingRefusal } from "./standingRefusal.ts";

/**
 * A phase's `handoff` as the engine declares it, aliased so the declaration
 * schema and this module name one type rather than two spellings of
 * `(result: TickResult) => string[]`.
 */
export type Handoff = Phase["handoff"];

/**
 * What a slice's liveness predicate is handed: the tick's own reported state
 * root, whether the engine reports anything pickable, whether the queue this
 * tick read resolved at all, and the queue and record store the tick left
 * behind.
 *
 * Every one of them is read off the `TickResult`, so a predicate never
 * reaches for a cwd, re-derives pickability, or re-parses the queue. A slice
 * wanting more than this is a fact the handoff should be handed, not one the
 * predicate should go find (`.claude/rules/engineering.md`, *A fact the
 * engine holds is reported, never rediscovered*).
 *
 * The queue and the store are here so that the slice which classifies them is
 * the only thing that does. The inbox slice's standing-refusal leg asks
 * `standingRefusals` of that pair at its `shouldRun` consult
 * (`inboxWindow.ts`); handing it the same pair here is what lets one window
 * answer on both surfaces instead of a compensating arm answering on this
 * one. The queue is half of that answer and not a convenience: the
 * declaration a record is judged against is on the entry, so a leg handed
 * the store alone could only key on the tag
 * ({@link defaultRefusesEntry}, `standingRefusal.ts`).
 */
export interface SliceWindow {
  /** The tick's resolved state root — `TickResult.flumeDir`. */
  readonly flumeDir: string;
  /** Whether `TickResult.pickableAfter` named anything. */
  readonly pickable: boolean;
  /**
   * The queue's own parse failure — `TickResult.queueParseFailure`, absent on
   * every tick whose queue resolved.
   *
   * Present, nothing is pickable *because nothing resolved*, so `pickable`
   * above is `false` for a reason no slice can tell from a drained queue
   * without this field. Every slice the package ships declares the queue
   * writable, so every one of them is a phase the engine will run over an
   * unparseable queue (`spec/pending.md`, *Queue reads are strict*) — which
   * makes "did it resolve" the first question each liveness leg asks, not a
   * detail one of them happens to notice.
   *
   * Optional rather than required, like the two facts below it: a hand-built
   * window that omits it reads as a queue that resolved, which is the answer
   * that leaves the wake set where it was.
   */
  readonly queueParseFailure?: QueueParseFailure | undefined;
  /**
   * The queue as the tick left it — `TickResult.pendingAfter`.
   *
   * Optional for the same reason, and absent reads the same way a reader
   * handed no queue answers: no standing refusal (`standingRefusal.ts`).
   * Every dispatcher-built surface carries it, so no live tick takes that
   * arm.
   */
  readonly pending?: readonly PendingEntry[] | undefined;
  /** The record store as the tick left it — `TickResult.priorAttempts`. */
  readonly priorAttempts?: ReadonlyMap<string, PriorAttempt> | undefined;
  /**
   * The entries a build tick holds a claim on, by tag —
   * `TickResult.claimedTags`, the set the tick read before it selected.
   *
   * A slice's window is narrower for it: a note or park whose entry is in
   * flight is withheld from the drain's material, so the record leg is not
   * live over a file only its holder may touch (`spec/pending.md`, *A claim
   * covers the entry's records*; `records.ts`).
   *
   * Optional for the same hand-built-fixture reason as the two above, and
   * absent reads as nothing in flight — the answer that withholds nothing.
   */
  readonly claimed?: readonly string[] | undefined;
}

/**
 * One plan slice the wake set may name, with the window that makes it live.
 *
 * `live` is pure over its inputs and synchronous: it runs on the selection
 * path, and the handoff the engine calls returns phase names, not a promise.
 */
export interface HandoffSlice {
  /** The phase name the set carries when this slice's window is open. */
  readonly name: PlanSlice;
  /** Whether this slice's window is open, given the tick's reported facts. */
  readonly live: (window: SliceWindow) => boolean;
}

/**
 * The package's per-entry refusal (`spec/harness.md`, *The default
 * `handoff`*) — the chain's own `refusesEntry` (`src/Phase.ts`), which the
 * engine consults over every entry the gate switch and this run's quarantine
 * both cleared, and which the harness is the first declarer of.
 *
 * Refuses the record a producer has to answer ({@link isStandingRefusal},
 * `harness/standingRefusal.ts`) written against the entry **as the queue now
 * declares it** — a clean exit, and the declined ship that parked.
 *
 * **Nothing is decided here.** Which modes a producer resolves, which
 * declined ship is the park rather than the continuation, and whether the
 * record still stands against the declaration the queue carries, are one
 * table and two comparisons read through {@link isStandingRefusal} — the
 * same predicate, whole, that the wake set's inbox leg reads. This surface
 * adds only the engine's own "is there a record at all". A leg asked beside
 * the classifier rather than inside it is how one record comes to wall a
 * build wave the drain was never woken for, or to wake the drain after the
 * wall it was about has already lifted
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*). No tree
 * is read either way, which is why the state root is a parameter:
 * where a note lives is a fact of the consumer's layout, and the chain factory
 * holds it in git's own alphabet (`chain.ts`).
 *
 * Every fact the verdict turns on is the engine's, and none is composed by
 * the package — the `mode` it stamped on the record, the footprint it handed
 * the `shipped` predicate, and the declaration key it derives on both sides
 * of the comparison (`entryDeclaredKey`, `src/entryKey.ts`). Never a
 * heuristic of the package's own over a commit range, a final message, or a
 * tag it has seen before (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*). `EntryRefusalContext.declaredAs` (`src/Phase.ts`) is that same
 * key reported for a consumer whose predicate holds no other spelling of it;
 * this one reaches the derivation, so that both askers compare one value.
 *
 * A continuation is therefore handed straight back, which is the whole of what
 * putting work down buys: the next build tick starts on the segment the last
 * one declared, from the trunk that segment already landed on.
 *
 * **What this is waiting for is the producer's reconciliation, and nothing
 * else** ({@link isStandingRefusal}). In particular it does *not* lift on a
 * tip that happened to move, which is what keying on the record's `headSha`
 * anchor made it do — an operator commit, or any sibling entry shipping,
 * re-offered the same unreconciled entry to a build wave with nothing new to
 * read. The entry is meanwhile still in the queue and still `open`, and the
 * same classification wakes the slice that drains records
 * (`inboxWindow.ts`), so the producer this waits on is woken by the refusal
 * itself — and stops being woken when it answers.
 *
 * A first attempt carries no record, so an entry nothing has walled on is
 * never refused here.
 */
export function defaultRefusesEntry(
  stateRoot: string,
): (ctx: EntryRefusalContext) => boolean {
  return (ctx) => {
    const prior = ctx.priorAttempt;
    if (prior === undefined) return false;
    return isStandingRefusal(stateRoot, ctx.entry, prior);
  };
}

/**
 * Whether an inbox record stands on the tip a build worktree would be cut
 * from — the one fact the wake set reads that no `TickResult` carries
 * (`inboxPending`, `harness/records.ts`).
 *
 * A thunk, not a value: a handoff is built once per chain load and answers
 * once per tick, and what the tip holds is a fact of the moment the answer is
 * given. Asked, and only where the answer is consumed — a tick with
 * something pickable — so an answer build's name could not have reached pays
 * no git read for the leg (the wake set below).
 *
 * Handed in rather than read here, because the wake set is pure over the
 * facts it is given and holds no root of its own: where the inbox sits is the
 * consumer's layout, and the chain factory is what holds the repo root and
 * the state root's offset to compose it (`chain.ts`).
 *
 * **What the composer answers is narrower than the question, and the wake
 * set takes it whole.** The hold-back this feeds is lifted by the drain and
 * by nothing else, so a consumer that enabled no drain gets `false` here
 * whatever its tip holds — the composer is where the enabled slice set
 * already is, and the switch reaches the policy through this one answer
 * rather than through a slice this module names (`chain.ts`). Read as "is a
 * wave worth holding back", never as "does the tip carry a record".
 */
export type InboxOnTip = () => boolean;

/**
 * The set itself: every slice whose window is live, plus build while
 * anything is pickable. An empty answer is hibernation.
 *
 * **The first exception is the slice that just ran and committed nothing.** It
 * made no progress, so its window is open for exactly the reason it was open
 * last tick, and naming itself would spend the next tick on the same wall —
 * an unroutable record, a refused render. Excluded, it yields that tick to a
 * live sibling, or to build where nothing holds a wave back, and that slot is
 * the whole of what the exclusion buys: this handoff is stateless and
 * per-tick, so the exclusion is one tick deep and nothing here holds the
 * slice out past the one answer it is read from. Two live slices alternate
 * the same wall on their own — each excludes itself and wakes the sibling,
 * whose answer wakes it straight back.
 *
 * A wall that outlasts one tick is therefore not this set's to end — and the
 * two walls above part company over who does end it. A **refused render**
 * writes a stage-failure record, so its unbroken repeat is counted and the
 * repeated-failure backstop aborts the run (`spec/loop.md`, *Repeated
 * identical failures — quarantine, then abort*). An **unroutable record** is
 * a clean exit, which writes no failure record at any stage
 * (`src/loopSupervisor.ts`, the stage-list fold), so there is nothing for the
 * streak to count and the backstop never sees it: the run's `tickBudget` is
 * that wall's only bound, and a run of nothing but clean-exit ticks spends
 * the whole of it (`tests/loopSupervisor.test.ts`) — unless the wall is a
 * standing inbox record, which the second exception below withholds build
 * for as well, so the set comes out empty and the run hibernates rather than
 * spending the rest. Either way re-waking the slice here would neither end
 * the wall nor learn anything new about it, which is why the tick is better
 * spent on a sibling.
 *
 * A slice that *did* commit and is still live re-wakes itself: that window is
 * larger than one tick's budget, which is progress.
 *
 * That exclusion is read off the phase the engine says produced this result,
 * so it lands on a slice and never on build: a wave's repeat is held back
 * per entry instead ({@link defaultRefusesEntry}), and a wave that committed
 * nothing because a gate reverted it is exactly the one the next tick should
 * carry from its new base.
 *
 * **The second exception is build, while an inbox record stands on the tip,
 * whichever phase the result came from.** The drain runs before any wave
 * opens, so that wave is cut from the queue the record may have replanned
 * rather than from the one it was already overtaking. Whichever phase,
 * because what the hold-back keys on is the record and never the tick that
 * reported it: a derive or a sweep tick never looked at the record, and an
 * inbox tick that walled on it left it standing, so a set that read the
 * phase opened a wave over exactly the record no tick had routed. It still
 * lands on build and on no slice — the record standing is itself what makes
 * the drain live, so the same answer that withholds build names the slice
 * that lifts the hold-back, and a consumer that enabled no drain has this
 * thunk answering `false`, so nothing is withheld where nothing could lift
 * it ({@link InboxOnTip}).
 *
 * **Not one tick deep, unlike the exclusion above it: it lasts exactly as
 * long as the record stands.** That is the same statelessness read the other
 * way — nothing here remembers a hold-back, and every answer re-reads the
 * tip, so the tick that drains the record lifts it by draining and no other
 * tick can. Composed with the first exception, a record the drain exits
 * clean over both withholds build and excludes the drain, so a run with no
 * other live slice hibernates with the record standing rather than building
 * past it (`spec/harness.md`, *The phases*). A run's **first** tick follows
 * no handoff at all, so a baton that already has build awake opens one wave
 * over a record that was standing at launch; that wave is the bound, and
 * nothing here narrows it (`spec/harness.md`, *The phases*).
 *
 * An unreadable queue reads as a record standing, which is a wall the same
 * answer wakes the drain into. Whether a record standing is one to hold a
 * wave back for at all is that same thunk's answer and no condition read
 * here, which is what keeps this set naming no slice ({@link InboxOnTip}).
 */
function wakeSet(
  slices: readonly HandoffSlice[],
  window: SliceWindow,
  result: TickResult,
  inboxOnTip: InboxOnTip,
): string[] {
  const walled = result.committed ? undefined : result.phaseName;
  const woken = slices
    .filter((slice) => slice.name !== walled && slice.live(window))
    .map((slice) => slice.name);
  if (!window.pickable) return woken;
  // The tip is asked last and only here: nothing pickable already settles
  // build's name out of the set, so an answer build's name could not have
  // reached pays no git read for the leg.
  const drainFirst = inboxOnTip();
  return drainFirst ? woken : [...woken, BUILD_PHASE];
}

/**
 * The package's default handoff, over the plan slices a consumer enabled and
 * the tip read that holds a wave back behind the drain ({@link InboxOnTip}).
 *
 * One value serves every phase the package constructs: which phase a result
 * came from is on the result, so a plan slice takes the no-self-rewake leg
 * without needing its own closure over a name the engine already reports.
 *
 * It names no slice of its own, so the slice set is a parameter all the way
 * down: a consumer running a subset of them — or one the package never shipped
 * — gets this same answer over the windows it declared, and no phase is
 * required to be present for the set to be computable.
 */
export function defaultHandoff(
  slices: readonly HandoffSlice[],
  inboxOnTip: InboxOnTip,
): Handoff {
  return (result: TickResult): string[] => {
    // The parse failure is the decide-read's fact, so a tick that *repaired*
    // the queue still reports it and the set names the inbox once more. That
    // costs one declined tick — the next tick's `shouldRun` reads a queue
    // that now resolves, says no before anything is provisioned, and its own
    // handoff routes on from there. The alternative is a handoff guessing
    // from `pickableAfter` whether a repair landed, which is the inference
    // this module does not make (`.claude/rules/engine-boundary.md`, *Told,
    // not inferred*).
    const window: SliceWindow = {
      flumeDir: result.flumeDir,
      pickable: result.pickableAfter.length > 0,
      // The queue and the store the tick left, handed over unclassified: a
      // standing refusal is the inbox slice's window to open on, and this is
      // the surface that carries it the same pair its `shouldRun` consult
      // reads (`standingRefusal.ts`).
      pending: result.pendingAfter,
      priorAttempts: result.priorAttempts,
      // The claims the tick read, handed over unclassified like the pair
      // above: which records a drain may take is the inbox slice's window to
      // narrow, and this is the surface that carries it the same set the
      // slice's own `shouldRun` consult reads (`records.ts`).
      claimed: result.claimedTags,
      ...(result.queueParseFailure
        ? { queueParseFailure: result.queueParseFailure }
        : {}),
    };

    return wakeSet(slices, window, result, inboxOnTip);
  };
}

/** What {@link resolveHandoff} needs to decide one phase's handoff. */
export interface ResolveHandoffOptions {
  /** The phase whose handoff is being built. */
  readonly phase: HarnessPhase;
  /**
   * The consumer's declared handoffs, per phase; absent means the default.
   *
   * Each phase's value is optional **and** nullable, which is the shape the
   * declaration's own per-phase schema infers: a key present holding nothing
   * is the same "no override" a missing key is, and a narrower type here
   * would make the declaration unassignable to the surface that reads it.
   */
  readonly declared?:
    | Partial<Record<HarnessPhase, Handoff | undefined>>
    | undefined;
  /** The plan slices the wake set may name, in order. */
  readonly slices: readonly HandoffSlice[];
  /**
   * Whether an inbox record stands on the tip, asked per answer
   * ({@link InboxOnTip}).
   *
   * Taken for every phase, and read by none but build's: which phase a result
   * came from is on the result, so one value serves every phase the package
   * constructs here as it does for the slices beside it. A consumer that
   * declared its own handoff for a phase leaves this unread there, like the
   * slice set.
   */
  readonly inboxOnTip: InboxOnTip;
}

/**
 * The handoff one phase runs with: the consumer's declared one when it
 * declared one for that phase, else the package's default.
 *
 * **The wake set is replaced, never composed.** A declared handoff is the
 * whole decision about which phases wake — the package does not compute its
 * own set first and let a declaration amend it, because a handoff that only
 * sometimes decides is a consumer reasoning about two of them instead of
 * one. Per phase rather than wholesale, so overriding build's routing does
 * not force a consumer to copy the slice set it did not want to change —
 * copying is exactly what the override exists to avoid (`spec/harness.md`,
 * *The default `handoff`*).
 *
 * **The whole decision, with nothing underneath it.** What a declaration
 * cannot displace is the package's two floors, and neither of them is a
 * handoff: the per-entry refusal is installed on the chain
 * ({@link defaultRefusesEntry}, `chain.ts`), and the stop a
 * contract-touching ship leaves is build's ship consult
 * (`contractStop.ts`). So a declared handoff is handed straight back —
 * routing was the only thing it was replacing.
 *
 * The default holds nothing a declaration has to satisfy: it names no slice
 * of its own and requires none present ({@link defaultHandoff}). So a
 * consumer that declared a handoff for every phase has replaced a
 * computation, not escaped a requirement — the slice set it passes is simply
 * unread wherever its own answer stands.
 */
export function resolveHandoff(options: ResolveHandoffOptions): Handoff {
  const declared = options.declared?.[options.phase];
  return declared ?? defaultHandoff(options.slices, options.inboxOnTip);
}
