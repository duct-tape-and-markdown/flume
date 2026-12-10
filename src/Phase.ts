/**
 * Phase — the declared shape of one step in a derivation chain.
 *
 * A Phase is data, not code. The Dispatcher (`src/Dispatcher.ts`) consumes
 * Phases to decide what prompt to send, what to enforce post-commit, how to
 * fan out, and which sibling phases to wake.
 */

import type { Agent } from "./Agent.ts";
import type {
  GateFailure,
  MergeFailure,
  MergeOutcome,
  PlatformFailure,
  ProvisionFailure,
  RefillsClosed,
  RenderFailure,
  ShipFailure,
  ReportedGateResult,
  StakeLoss,
} from "./tickVerdict.ts";
import type { FilingTimes } from "./filingOrder.ts";
import type { FlumePaths } from "./flumeApi.ts";
import type { Gate } from "./Gate.ts";
import type {
  EntryExtension,
  PendingEntry,
  QueueParseFailure,
} from "./PendingSchema.ts";
import type { NoCommitMode, PriorAttempt } from "./Prompt.ts";

/**
 * Concurrency model for a phase — how many ticks of it the dispatcher runs at
 * once, and what each tick is scoped to:
 *
 * - "singleton": one tick at a time, scoped to the phase itself. It picks no
 *   pending entry, so nothing partitions it and nothing bounds what it may
 *   rewrite beyond its own fence — the model a phase declares when two of its
 *   ticks would be editing the same artifact. The tick still runs in a
 *   worktree, and its span is cherry-picked onto a candidate and gated there
 *   like a wave of one (spec/worktrees.md, "Singleton runs in a worktree").
 *
 * - "fanout": the dispatcher picks N pending entries no two of which declare
 *   an overlapping file and runs N tick invocations in parallel worktrees, one
 *   entry each. Each entry's commit is cherry-picked onto a candidate of its
 *   own and gated there individually; an afterMerge gate failure discards that
 *   entry's candidate, and the rest of the wave — the siblings trunk already
 *   fast-forwarded to — stays shipped.
 */
export type Concurrency = "singleton" | "fanout";

/**
 * Facts about one fanout entry whose commit landed on trunk and passed every
 * gate, handed to {@link Phase.shipped} so the chain can decide whether it
 * counts as shipped.
 *
 * Everything here is something the dispatcher already holds at that moment —
 * no work is done to build it. In particular `worktreePath` is still on disk:
 * teardown runs after the merge loop, so a chain that wants to read something
 * its own agent wrote can, without the engine knowing such a file exists.
 */
export interface ShipContext {
  /** The entry being classified, as it appears in its queue file. */
  entry: PendingEntry;
  /**
   * The entry's steps — every descendant of it in the queue the selection
   * that pulled it read (`spec/pending.md`, *The queue is a forest*), in that
   * listing's own order. Empty for an entry a producer has not decomposed.
   *
   * Reported because the tags a predicate may ship are the `work` entry's and
   * these, and a chain reaching for them itself would re-walk a `parent`
   * chain the engine already walked (`.claude/rules/engineering.md`, *A fact
   * the engine holds is reported, never rediscovered*). A step is no
   * dispatch unit, so none of them was selected and none has a span of its
   * own: what they are here is the rest of the work this one session was
   * handed.
   *
   * The same set the engine composed this entry's fence and its partition
   * collision from, since a `work` entry's footprint is its steps' too
   * (`declaredPaths`, `src/PendingSchema.ts`).
   */
  steps: readonly PendingEntry[];
  /** Sha of this entry's commit as cherry-picked onto the candidate. */
  mergedSha: string;
  /**
   * The sha this entry's span branched from — its worktree's tip when this
   * entry's slot was filled, the same value `GateContext.baseSha` carries and
   * the base the dispatcher cherry-picked the span from. A `shipped` predicate
   * judging the commit against the inputs the agent actually read reads
   * `git show <baseSha>:<path>`, and `git log <baseSha>..<mergedSha>` is the
   * span itself (spec/chain.md "What a hook receives").
   */
  baseSha: string;
  /** Repo-relative paths the merged commit touched (`git show --name-only`). */
  touchedPaths: readonly string[];
  /**
   * This entry's own gate results — `afterCommit` in the worktree, then
   * `afterMerge` in the tree {@link ShipContext.repoRoot} names — as the
   * engine reports them everywhere else
   * ({@link ReportedGateResult}): every optional field the gate itself
   * authored rides along, so a `shipped` predicate keying on a discriminant
   * its own chain authored reads the field instead of pattern-matching
   * `message` (spec/chain.md "What a hook receives").
   */
  gateResults: readonly ReportedGateResult[];
  /** Absolute path to the entry's worktree, still present. */
  worktreePath: string;
  /**
   * Repo root — the tree {@link mergedSha} landed in, which is the tree a
   * predicate reading the merged result opens: the merge's **candidate**,
   * which trunk fast-forwards to once this predicate and the ledger commit
   * behind it have landed on it (`spec/worktrees.md`, "Per-entry `afterMerge`
   * revert isolation"), and the candidate a batch shares where the merge
   * carried several spans (`spec/worktrees.md`, "Batched merges") — never the
   * primary checkout, which no merge writes. Either way it is a checkout of
   * this repository holding tracked files at the layout `touchedPaths` names
   * them in.
   */
  repoRoot: string;
}

/**
 * Facts about one entry the gate switch cleared, handed to
 * {@link Chain.refusesEntry} so the chain can hold that one entry back
 * without declining the phase.
 *
 * Every field is something the engine already holds at the moment it takes
 * the set — the entry as read, the record standing for it, and the tip the
 * read was taken at — so a predicate reaches for none of it itself
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 */
export interface EntryRefusalContext {
  /** The entry being judged, as this tick read it from the queue. */
  entry: PendingEntry;
  /**
   * The entry's own latest persisted prior-attempt record, absent on a first
   * attempt — the same record `TickContext.priorAttempts` carries under
   * `entry:<tag slug>`, read with the dispatcher's own reader and its own
   * tolerance (a corrupt or unrecognized-mode record reads as absent).
   *
   * A predicate asking "did the last attempt at this entry reach anything"
   * reads the record's own `mode`, its `declaredAs` declaration key and its
   * `headSha` anchor rather than reconstructing any of them from the queue or
   * from git.
   */
  priorAttempt?: PriorAttempt;
  /**
   * The trunk tip this selection was taken at — the same sha the records
   * above are anchored against, so "this record was written at the world as
   * it now stands" is a comparison and not an inference.
   */
  headSha: string;
  /**
   * The entry above **as declared** in the queue this tick read — the same key
   * the record beside it was stamped with (`PriorAttempt.declaredAs`,
   * `src/Prompt.ts`), computed here by the engine that computed that one.
   *
   * Reported rather than left to the predicate, because a chain comparing the
   * two would have to respell the engine's own derivation — and a key it spelt
   * differently would read as a rewrite on every tick
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*). Both sides of "is this record still about the entry
   * I am holding" are therefore the engine's, and the predicate is an equality
   * test: same key, the record still stands; different, a producer rewrote the
   * entry; no record, it dropped and rewrote or nothing has attempted it.
   */
  declaredAs: string;
}

/**
 * The queue one selection is taken over, handed to {@link Chain.order}
 * beside the ready set it is sequencing.
 *
 * Every field is something the engine already holds at the moment it takes
 * the set, so a policy reaches for none of it — not the queue behind the
 * ready set, not the dependency edges the gate switch just resolved, not the
 * history the default order reads, not the entries a sibling slot of this
 * same tick is carrying (`.claude/rules/engineering.md`, *A fact the engine
 * holds is reported, never rediscovered*).
 */
export interface OrderContext {
  /**
   * The whole queue as this tick read it — every kind, so a policy can read
   * a `work` entry's `group` ancestry and its `step` descendants
   * (`spec/pending.md`, *The queue is a forest*) and sequence by the goal an
   * entry serves rather than by the entry alone.
   *
   * Wider than the ready set by construction: selection offers `work` alone,
   * and the holds that shrank it are settled before this hook sees it.
   */
  queue: readonly PendingEntry[];
  /**
   * The `blockedBy` graph resolved over {@link queue}: for each entry that
   * declares blocker tags, the ones the queue **still holds** — an entry
   * leaving the queue is the settled verdict, so a blocker absent from the
   * queue is absent from its edge list here (`isPickableNow`,
   * `src/PendingSchema.ts`).
   *
   * Keyed by tag, and only for entries that declare the gate: an entry
   * naming no blocker has no key, and an entry whose every blocker has
   * shipped has an empty one — which is how a policy tells "names none" from
   * "named some, all settled" without re-walking the queue. A ready entry's
   * own edges are therefore empty by definition; what the graph is *for* is
   * the rest of it, which is what a policy reads to ask what shipping a
   * ready entry unblocks.
   */
  blockedBy: ReadonlyMap<string, readonly string[]>;
  /**
   * When each tag the ledger has filed was filed, in unix seconds — the
   * engine's own read, and the default order's whole input
   * ({@link FilingTimes}, `src/filingOrder.ts`). A tag with no entry here is
   * one no commit has filed: a producer wrote it after the tip this
   * selection was taken against, which makes it the newest thing in the
   * queue, and the default order sorts it last for that reason.
   */
  filedAt: FilingTimes;
  /**
   * The entries this tick is carrying at the moment of this selection. A
   * fanout wave refilling a freed slot re-selects against the entries still
   * in flight beside it, so a policy can sequence what a slot pulls next
   * against what its siblings are already building; every other selection —
   * the wave's opening fill, a singleton tick's read, the post-tick
   * re-derivation a handoff routes on — carries nothing in flight and is
   * handed the empty list.
   *
   * Not the claimed set: an entry a *sibling tick* holds is dropped before
   * this hook sees the queue ({@link TickResult.claimedTags}), while these
   * are this tick's own.
   */
  inFlight: readonly PendingEntry[];
}

/**
 * Context handed to a phase's `promptArgs` builder when constructing the
 * agent invocation for one tick.
 */
export interface TickContext {
  /**
   * Absolute path this tick works in: the worktree the dispatcher
   * provisioned for it, which is what `promptArgs` and every in-worktree
   * hook read.
   *
   * One consult sees a different root. A **singleton** `shouldRun` runs
   * before the worktree exists, so its `cwd` is the repo root (spec/loop.md,
   * *Declining a tick before the invocation*); a **fanout** `shouldRun` runs
   * inside the entry's already-provisioned worktree and sees that. A
   * predicate resolving paths off `cwd` therefore cannot assume a worktree —
   * `flumeDir` is absolute and identical across both consults.
   */
  cwd: string;
  /**
   * Absolute, resolved flume state root (`flumeDir`; default
   * `<repoRoot>/.flume`, relocatable via `FLUME_DIR`). Surfaced so a phase's
   * `promptArgs` can derive state-relative paths from it. The dispatcher also
   * auto-injects this as the reserved `{{FLUME_DIR}}` prompt arg, so most
   * prompts need no `promptArgs` boilerplate.
   */
  flumeDir: string;
  /** Pending entry assigned to this tick (fanout phases only). */
  assignedEntry?: PendingEntry;
  /**
   * {@link assignedEntry}'s steps — every descendant of it in the queue the
   * selection that pulled it read (`spec/pending.md`, *The queue is a
   * forest*), the same listing {@link ShipContext.steps} carries for the span
   * this tick lands and the same one the write guard scopes the fence from.
   *
   * Reported rather than left to a hook, because a `promptArgs` naming the
   * steps a session may finish has no other source: a fanout tick carries its
   * assignment and no queue, so a chain that wanted them would be reading the
   * ledger directory the engine already read
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*).
   *
   * Travels with `assignedEntry`: absent on a singleton tick, and `[]` for an
   * entry no producer decomposed, which every queue of flat entries is.
   */
  assignedSteps?: readonly PendingEntry[];
  /** All pending entries (singleton phases that read the plan). */
  pending?: readonly PendingEntry[];
  /**
   * The entries the dispatcher would select right now: the strict-read
   * queue with `blockedBy` resolved, every declared fork checked through
   * the chain's `forkResolver`, `requiresCapability` checked against
   * `Chain.capabilities`, and this run's quarantine drop applied — the same
   * computation fanout selection uses (`selectBatch`, `src/selection.ts`),
   * so a singleton `shouldRun` and the next fanout tick cannot disagree
   * (spec/chain.md "What a hook receives"). A `shouldRun`/`promptArgs` hook
   * reads this instead of re-deriving pickability with its own copy of the
   * gate switch. Optional in the type — always set on a dispatcher-built
   * context; the optionality exists for hand-built fixtures, mirroring
   * `GateContext.commitSha`/`touchedPaths` (`src/Gate.ts`).
   */
  pickable?: readonly PendingEntry[];
  /**
   * The entries another tick holds a claim on, by tag, as this tick read them
   * off the claims directory before it selected (`spec/pending.md`, *Claims —
   * an entry in flight is left alone*). A producer's `promptArgs` renders
   * this so its agent leaves an entry in flight as it stands; nothing
   * re-reads the directory on its own.
   *
   * The set is the tick's own read, so a fanout tick's own entry is never in
   * it — the claim on the entry it was handed is staked after this selection.
   * Optional in the type for the same hand-built-fixture reason as
   * `pickable` above; a dispatcher-built context always carries it, empty
   * when nothing is in flight.
   *
   * A fact, never a verdict: what a producer does about a claimed entry it
   * would have changed — wait, file a sibling, say so in the commit body — is
   * the chain's (`.claude/rules/engine-boundary.md`, *Routing rule (plan,
   * build, and interactive sessions)*).
   */
  claimed?: readonly string[];
  /**
   * Every persisted {@link PriorAttempt} record under
   * `<flumeDir>/prior-attempts/`, keyed by the keyspace and the identity each
   * record was written under — `entry:<tag slug>` for a fanout record,
   * `phase:<phase name>` for a singleton one, the name exactly as this chain
   * spells it. A phase the chain calls `plan_sweep` finds its own record at
   * `phase:plan_sweep`, whatever stem the file sits at, and never collides
   * with a tag that slugs the same way. Read with the dispatcher's own reader and its own
   * tolerance: a corrupt or unrecognized-mode record is absent from the map
   * rather than surfaced malformed. A `shouldRun` deciding "does some other
   * phase have a standing record to reconcile" reads this instead of
   * scanning the directory itself. Optional in the type for the same
   * hand-built-fixture reason as `pickable` above.
   */
  priorAttempts?: ReadonlyMap<string, PriorAttempt>;
  /**
   * The state root's path relative to the primary repo root, in git's own
   * alphabet, or `undefined` when the state root is relocated outside it —
   * the same value `GateContext.stateRootRel` carries, from the same
   * `computeStateRootRel` (`src/paths.ts`; spec/chain.md "What a hook
   * receives"). A hook composing a path some commit must hold — a note the
   * phase's own gate keys, an artifact read at a ref — reads this
   * forward-slashed value straight rather than deriving or re-folding it,
   * which it cannot do from the rest of the context: `cwd` is the tick's
   * worktree and `flumeDir` is not nested under it. Optional in the type for
   * the same hand-built-fixture reason as `pickable` above; a
   * dispatcher-built context always carries the key, where `undefined` means
   * relocated rather than unreported.
   */
  stateRootRel?: string | undefined;
  /**
   * The queue's own parse failure, present only on a tick whose phase can
   * write the queue — the carve-out in the strict read (spec/pending.md,
   * *Queue reads are strict*; `readPendingForDecision`,
   * `src/pendingLedger.ts`). Absent means the queue resolved; a phase that
   * cannot write it never sees this field because such a tick is refused
   * before it runs.
   *
   * Present, `pending` is `[]` because nothing resolved rather than because
   * the queue is drained, and this field is the only thing that tells the two
   * apart — a `promptArgs` rendering the queue for its agent reads it and
   * renders the errors as the tick's input, since the rewrite it is about to
   * produce is the repair. Reported as a fact, never a verdict: what to do
   * about it is the chain's (`.claude/rules/engine-boundary.md`, *Routing
   * rule (plan, build, and interactive sessions)*).
   */
  queueParseFailure?: QueueParseFailure;
}

/**
 * What {@link Phase.shouldRefill} is handed at one refill read of a fanout
 * wave (`spec/worktrees.md`, *A refill asks the chain*): the span trunk has
 * gained since the wave opened, and the tip the entry this consult decides
 * about would be cut from.
 *
 * Read-only facts, all of them resolved before the call — the engine reads
 * the tip and diffs the two trees itself, so the predicate stays synchronous
 * and runs no git of its own
 * (`.claude/rules/engine-boundary.md`, *Surface, not prescription*: a hook
 * receives facts, never re-derives them).
 */
export interface RefillContext {
  /**
   * The tip this wave started on — the ref its initial fill cut every
   * worktree from, and the base of the span {@link gainedPaths} names. The
   * same value {@link TickResult.baseSha} carries.
   */
  baseSha: string;
  /**
   * Trunk as this refill read it: the tip the entry this consult decides
   * about would be provisioned from. Every span the wave has already carried
   * onto trunk is reachable from it.
   */
  tipSha: string;
  /**
   * The repo-relative paths, in git's own spelling, that {@link tipSha} holds
   * with content {@link baseSha} did not — added or modified, never deleted.
   * This wave's own landed spans are among them.
   *
   * A two-tree diff, so a path added and removed again between the two tips
   * is in neither tree and is named by neither
   * (`.claude/rules/platform-facts.md`, *A range diff compares two trees, so
   * a path born and died inside the span is named by neither*).
   */
  gainedPaths: readonly string[];
  /**
   * The state root's path relative to the primary repo root, exactly as
   * {@link TickContext.stateRootRel} carries it — `undefined` when the state
   * root is relocated outside the repository. A predicate asking whether the
   * span above touched a path under its own state root composes that path
   * from this value rather than folding one of its own.
   */
  stateRootRel?: string | undefined;
}

/**
 * Facts about one fanout entry the wave handed to its agent, reported on
 * {@link TickResult.entries} before the wave folds them into its own
 * `shippedTags`/`revertedTags`/`noCommit`/`declined` summary. `committed`
 * reflects only this entry's own worktree tick — a commit that passed every
 * `afterCommit` gate — never whether the wave's later cherry-pick/afterMerge
 * stage actually landed it on trunk; `shipped` and `reverted` cover that.
 * A `committed: true` entry with both `shipped` and `reverted` false is a
 * real, reportable state: a cherry-pick conflict, a foreign tip claim, or a
 * fast-forward trunk refused — the commit exists on the entry's own branch
 * but never reached trunk, and the engine never launders that into a claim it
 * can't back.
 */
export interface FanoutEntryOutcome {
  /** The entry's tag, as it appears in its queue file. */
  tag: string;
  /**
   * The chain-declared extension fields this entry carried, exactly as the
   * engine parsed them from its queue file — every field
   * `CORE_ENTRY_FIELDS` (`src/PendingSchema.ts`) does not name. `{}` for a
   * chain that declared no extension, never absent: the engine holds the
   * entry for every record here, so "carried no payload" is a fact it can
   * state rather than an absence a reader must interpret.
   *
   * What this adds beyond the tag: a **shipped** entry leaves the queue, so
   * it is gone from `pendingAfter`/`pickableAfter` and nothing else on the
   * result carries what it was. A `handoff` routing on the entry's own
   * declaration — the section it cited, a surface field, a risk flag —
   * would otherwise re-read the queue at `TickResult.baseSha` and
   * re-parse it with the chain's own extension, which is the engine's parse
   * rebuilt by a second hand (spec/chain.md "What a hook receives").
   *
   * Values are `unknown` for the same reason they are on `PendingEntry`:
   * the chain that declared the field knows its shape and narrows locally.
   */
  extension: Record<string, unknown>;
  /** This entry's own worktree tick produced a commit that passed every `afterCommit` gate. */
  committed: boolean;
  /**
   * `committed` reached trunk and `phase.shipped` (undeclared counts as
   * shipped) named this entry's own tag — the entry left the queue.
   *
   * False with a `merged` {@link FanoutEntryOutcome.mergeOutcome} is the
   * partial ship: the predicate named some of the entry's steps and not the
   * entry, so those steps left and this entry is queued with what remains
   * ({@link Phase.shipped}). Which steps left is `TickResult.shippedTags`,
   * where a step's tag appears beside the entries' own.
   */
  shipped: boolean;
  /** This entry's span failed an `afterMerge` gate over its candidate, which was discarded with it. */
  reverted: boolean;
  /** `phase.shouldRun` declined this entry before the agent was invoked. Absent when it ran. */
  declined?: boolean;
  /** No-commit mode when this entry produced no usable commit. Absent when it shipped or was declined. */
  noCommit?: NoCommitMode;
  /**
   * This entry's merge-stage fact, the same {@link MergeOutcome} the tick
   * verdict records for its span. `committed`/`shipped`/`reverted` collapse
   * distinct fates into one shape — a cherry-pick conflict, a chain that
   * declined to ship a landed commit (`not-shipped`), a per-entry
   * dropped-work reset and a foreign tip claim all read `committed: true,
   * shipped: false, reverted: false` — so a `handoff` routing a park apart
   * from a conflict reads this rather than the verdict log (spec/chain.md
   * "What a hook receives").
   *
   * Absent when the entry's span reached no merge stage and left no
   * footprint behind: a declined entry, or a clean exit that never
   * committed. Absence is therefore "nothing to merge", never "merged".
   */
  mergeOutcome?: MergeOutcome;
}

/**
 * One entry this run's quarantine dropped from a tick's pickable set
 * (spec/loop.md "Repeated identical failures — quarantine, then abort").
 *
 * The `key` is the hold's own identity — the entry's slug plus a hash of its
 * bytes in its queue file (`entryDeclaredKey`, `src/entryKey.ts`) — reported
 * beside the tag so a chain can see *which read* of the entry the hold
 * stands under. Editing the entry on trunk changes its key and lifts the
 * hold, so a chain comparing the key it saw last tick against this one reads
 * "still held" versus "re-scoped, retried" without re-deriving either.
 */
export interface QuarantinedTag {
  tag: string;
  key: string;
}

/**
 * Result a phase reports back after a tick finishes. The handoff function
 * inspects this to decide which sibling phases to wake.
 */
export interface TickResult {
  /** Phase that produced this result. */
  phaseName: string;
  /**
   * Whether this tick **landed work** on trunk: under `singleton` its span
   * survived the cherry-pick and every `afterMerge` gate; under `fanout` at
   * least one of the wave's picks shipped — the set
   * {@link TickResult.shippedTags} names per tag.
   *
   * False is therefore "nothing shipped", never "the tip stands where this
   * tick found it". A clean exit or a no-op left trunk alone, but a wave whose
   * every pick was reverted still commits the queue rewrite recording each
   * failed merge's footprint — so `committed: false` beside a
   * {@link TickResult.commitSha} naming a real tip contribution is one
   * consistent report rather than a contradiction. A `handoff` routing on
   * whether the tick made progress reads this; one routing on whether the tip
   * moved reads `commitSha` / {@link TickResult.ledgerCommitShas}.
   */
  committed: boolean;
  /**
   * The tip contribution this tick made, when it made one — and which commit
   * that is depends on the concurrency that ran.
   *
   * Under `singleton` it is the phase's own span as it landed on trunk: the
   * cherry-picked commit its agent wrote.
   *
   * Under `fanout` it is the **last** ledger commit the wave landed. A wave
   * lands one per pick rather than one per wave, so on a wave that shipped
   * two entries this is the second of two and never the wave's whole ship —
   * {@link TickResult.ledgerCommitShas} is that set. A `handoff` routing on
   * one sha reads this; one routing on what the wave landed reads that.
   */
  commitSha?: string;
  /**
   * Every ledger commit a fanout wave landed, in the order it landed them —
   * one per pick whose queue rewrite wrote a commit, which is a pick that
   * shipped or one whose failed merge recorded a footprint. A rewrite that
   * no-ops (the footprint already recorded, an out-of-tree dock git cannot
   * see) contributes no sha, so this set stands in no fixed arithmetic
   * against {@link TickResult.shippedTags} and is read as the commits it
   * names.
   *
   * Absent on a singleton tick, which lands no ledger commit of its own, and
   * on a wave whose every rewrite no-opped. `commitSha` above is this set's
   * last element, kept as the one-sha field every concurrency answers.
   */
  ledgerCommitShas?: readonly string[];
  /**
   * The trunk sha this tick's **last ship** left — read under the ship lock,
   * once that ship's `afterMerge` gates passed and its bookkeeping landed: a
   * fanout ship's ledger commit, and a singleton's merged span, which lands no
   * ledger commit of its own (`gatedTip` (`src/tickVerdict.ts`), which carries
   * the same value onto disk). A tip every gate has judged, so a `handoff`
   * that delivers trunk anywhere — a release cut, a mirror push, a deploy —
   * reads this rather than inferring a shipped tip from commit subjects.
   *
   * Absent on a tick that shipped nothing, and on one whose ledger rewrite a
   * foreign tip claim stopped — the tip may then name a commit no gate of
   * this tick judged, and `tipMoved` says which of the two it is. Distinct
   * from `commitSha` / {@link TickResult.ledgerCommitShas}: those name what
   * this tick *contributed*, gated or not, where this names the tip those
   * contributions left standing — a wave whose last pick failed after its
   * last ship lands one more ledger commit, and `commitSha` moves past this
   * field, while a singleton whose span trunk already held reports this with
   * no `commitSha` at all.
   */
  gatedTip?: string;
  /**
   * All gates that ran, in order, with their results — the same
   * {@link ReportedGateResult} row the tick verdict persists, so a `handoff`
   * routing on *why* a gate ruled as it did, or on *what* it blamed, reads
   * the row's own fields rather than re-parsing prose the engine already
   * decoded (spec/chain.md "What a hook receives").
   */
  gateResults: readonly ReportedGateResult[];
  /** The pending list as it stands after this tick (re-parsed from disk). */
  pendingAfter: readonly PendingEntry[];
  /**
   * `pendingAfter` filtered by the same dispatcher verdict as
   * `TickContext.pickable` (`selectBatch`, `src/selection.ts`), taken at the
   * same post-tick re-read as `pendingAfter` itself. A `handoff` that wakes a
   * sibling phase on "anything pickable" reads this instead of calling
   * `isPickableNow` with a default resolver and an empty capability set — a
   * different verdict with two inputs missing (spec/chain.md "What a hook
   * receives").
   */
  pickableAfter: readonly PendingEntry[];
  /**
   * Every persisted {@link PriorAttempt} record under
   * `<flumeDir>/prior-attempts/` **as this tick left the store** — the same
   * map `TickContext.priorAttempts` carries, under the same keyspaced keys
   * (`entry:<tag slug>`, `phase:<phase name>`), read back at the same
   * post-tick point `pendingAfter`/`pickableAfter` are taken and from the
   * same read the post-tick refusal was judged against.
   *
   * The tick-start map is the wrong one for a `handoff`, which is why this
   * is a second read and not the context's: the store is written *during* a
   * tick — a clean exit, a refused render, a gate revert, a park — and
   * retired for every tag the tick's ledger rewrite dropped. A handoff
   * handed the opening map would be routing over the world this tick found
   * rather than the one it left.
   *
   * What it buys a `handoff`: "is a standing refusal waiting on a producer"
   * is otherwise answerable only by rebuilding the record set from
   * `noCommit` and `entries[].mergeOutcome` — the engine's own
   * classification respelled by a chain, against an evidence that reaches
   * one tick back where the store reaches every tick back
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*).
   *
   * A fact, never a verdict: which modes count as a refusal, and what to do
   * about one, stays the chain's (`.claude/rules/engine-boundary.md`,
   * *Routing rule (plan, build, and interactive sessions)*).
   */
  priorAttempts: ReadonlyMap<string, PriorAttempt>;
  /** Absolute, resolved flume state root — same value `TickContext.flumeDir` carries. */
  flumeDir: string;
  /** Absolute, resolved chain config directory (`<configDir>/chain.ts`). */
  configDir: string;
  /**
   * The sha this tick's span branched from — the same value
   * `GateContext.baseSha` carries, so a `handoff` routing on "did anything
   * land on trunk that this tick could not have seen" compares against the
   * engine's number rather than the worktree's reflog (spec/chain.md "What
   * a hook receives"). Under fanout it is the trunk tip the wave's initial
   * fill was provisioned from; an entry a freed slot pulled mid-wave branched
   * from trunk as it then stood, and its own base — like one a
   * `setupWorktree` hook moved by committing — is on that entry's
   * {@link ShipContext}. Absent when the tick provisioned no span at all —
   * a provisioning failure, a nothing-pickable wave, or a singleton
   * declined before its worktree tip was read.
   */
  baseSha?: string;
  /**
   * One record per entry the wave handed to its agent, reported before the
   * wave folds those same facts into `shippedTags`/`revertedTags`/
   * `noCommit`/`declined` below. Absent on a singleton tick and on a wave
   * that handed nothing to an agent (nothing pickable, or every entry's
   * provisioning failed). What this adds beyond the fold: a no-commit
   * sibling's `noCommit` mode, otherwise invisible to `handoff` whenever
   * another entry in the same wave shipped and the wave-level `noCommit`
   * reads absent, and each entry's own
   * {@link FanoutEntryOutcome.mergeOutcome}, which the summary's tag lists
   * cannot express at all.
   *
   * An entry whose provisioning failed — at `createWorktree`, or in the
   * chain's `setupWorktree` hook — never reaches an agent and so is on
   * {@link TickResult.provisionFailures} under its tag instead, never a
   * record here with every flag false (spec/chain.md "What a hook
   * receives").
   */
  entries?: readonly FanoutEntryOutcome[];
  /**
   * Every provisioning failure this tick recorded, the same records the
   * tick verdict persists: a per-entry `createWorktree` or `setupWorktree`
   * failure carries the entry's `tag`, and a repo-level wall no single entry
   * can be blamed for (a failed `git worktree prune`) carries none. Absent
   * when provisioning was clean.
   *
   * This is the only surface naming an entry the wave dropped before its
   * agent ran: such an entry is absent from `entries`, is unchanged in
   * `pendingAfter`, and shows in no tag list. A `handoff` reconciling one —
   * waking a sibling, holding the phase awake, counting a repeat — reads it
   * here rather than diffing `pendingAfter` against the batch it never saw
   * (spec/worktrees.md "`setupWorktree` and `teardownWorktree` — the
   * chain's provisioning hooks"). The fact is the engine's; what to do
   * about it stays the chain's.
   */
  provisionFailures?: readonly ProvisionFailure[];
  /**
   * Every entry this wave selected and then did not carry, because a sibling
   * tick staked its claim between this wave's claims read and its own stake
   * (`spec/pending.md`, *Claims — an entry in flight is left alone*). Each
   * names the holder that took it. Absent when every selected entry was
   * staked, and on a singleton tick, which stakes no entry claim.
   *
   * What this adds beyond {@link claimedTags}: that set is the hold
   * *selection* applied, so an entry it never names can still be missing from
   * `entries` — claimed in the window selection had already closed over. Such
   * an entry is absent from `entries`, unchanged in `pendingAfter`, and in no
   * tag list on the tick's own side, exactly as a provisioning failure is;
   * without this field the only record of it is a log line
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*).
   *
   * Never folded into {@link provisionFailures}: those records feed the run's
   * quarantine, and losing a race to a sibling is neither a failure nor this
   * wave's fault. A fact, never a verdict — what to do about it stays the
   * chain's (`.claude/rules/engine-boundary.md`, *Routing rule (plan, build,
   * and interactive sessions)*).
   */
  stakeLosses?: readonly StakeLoss[];
  /**
   * Every render-stage failure this tick recorded — a prompt that never
   * resolved, so no agent ran for the entry it is blamed on — the same
   * {@link RenderFailure} records the tick verdict persists. Each carries the
   * refusing entry's `tag` and `quarantineKey` (absent for a singleton
   * phase's own refusal, which no entry can be blamed for), the refusal's
   * `message` — the failing spans' commands and what they printed, or the
   * hook that threw — and the `signature` a repeat of the same wall is
   * recognized by. Absent when every render this tick reached resolved.
   *
   * What this adds beyond {@link noCommit}: that field is `render-refused`
   * for the whole tick, so under fanout it cannot say *which* entry refused,
   * and a wave whose sibling shipped carries no `noCommit` at all. A refusal
   * leaves no other per-entry trace either — no `gateResults` row, since no
   * gate ran, and no {@link FanoutEntryOutcome.mergeOutcome}, since nothing
   * reached the pick. A `handoff` reconciling one — holding the phase awake,
   * counting how many waves in a row refused on the same span, keying a hold
   * under the entry — reads the records here (spec/chain.md "What a hook
   * receives").
   *
   * A fact, never a verdict: whether a repeated refusal means retry, park or
   * a chain fix stays the chain's (`.claude/rules/engine-boundary.md`,
   * *Routing rule (plan, build, and interactive sessions)*).
   */
  renderFailures?: readonly RenderFailure[];
  /**
   * Every merge-stage failure this tick recorded — a cherry-pick conflict,
   * or a trunk that refused the pick, that kept an already-committed span
   * off trunk — the same {@link MergeFailure} records the tick verdict
   * persists. Each carries the entry's `tag` and `quarantineKey` (absent
   * for a singleton phase's own merge failure, which no entry can be blamed
   * for), git's own failure `message`, and the `signature` the run's
   * consecutive-failure backstop compares repeats by. Absent when every span
   * that reached the merge stage landed.
   *
   * What this adds beyond {@link FanoutEntryOutcome.mergeOutcome}: that
   * field names the *fate* (`cherry-pick-conflict`) and the span it was
   * read over, and says nothing about why git refused or how a repeat of
   * the same refusal would be recognized. A `handoff` routing on a conflict
   * — holding the phase awake, counting how many waves in a row fell to the
   * same collision, keying a hold under the entry — reads the records here
   * rather than re-deriving a signature from a message it would have to
   * re-read git for (spec/chain.md "What a hook receives").
   *
   * A fact, never a verdict: whether a repeated conflict means retry,
   * re-partition or park stays the chain's
   * (`.claude/rules/engine-boundary.md`, *Routing rule (plan, build, and
   * interactive sessions)*).
   */
  mergeFailures?: readonly MergeFailure[];
  /**
   * Every gate-stage failure this tick recorded — an `afterCommit` or
   * `afterMerge` gate that reverted a commit — the same {@link GateFailure}
   * records the tick verdict persists. Each carries the reverted entry's
   * `tag` (absent for a singleton phase's own revert, and for a gate that
   * declared `blamesSpan: false`), the gate's failure `message`, and the
   * `signature` the run's consecutive-failure backstop compares repeats by.
   * Absent when no gate reverted anything.
   *
   * What this adds beyond {@link gateResults}: those rows are untagged and
   * in run order, so under fanout they cannot say *which* entry a failing
   * row reverted, nor which failures the engine actually blamed an entry
   * for — a gate that disowned the span produces a failing row exactly like
   * one that did not. A `handoff` routing on a gate revert — waking a
   * sibling, counting how many of a wave's entries fell to one gate on one
   * message — reads the records here rather than re-pairing failing rows
   * against `revertedTags` and re-deriving the signature beside the engine
   * (spec/chain.md "What a hook receives").
   *
   * A fact, never a verdict: what a repeated signature means, and what to do
   * about it, stays the chain's (`.claude/rules/engine-boundary.md`,
   * *Routing rule (plan, build, and interactive sessions)*).
   */
  gateFailures?: readonly GateFailure[];
  /**
   * Every platform-stage failure this tick recorded — one per agent that
   * failed for non-work reasons rather than reaching an exit of its own — the
   * same {@link PlatformFailure} records the tick verdict persists. Each
   * carries the preempt's `message` and the `signature` the run's
   * consecutive-failure backstop compares repeats by, and no entry: a
   * preempt's wall is the host's, so there is nothing here to key a hold
   * under. Absent when every agent this tick invoked exited on its own
   * account.
   *
   * What this adds beyond {@link noCommit}: that field is `platform-preempt`
   * for the whole tick, so it names no class at all — an expired login and
   * an OOM kill read identically — and a wave whose sibling shipped carries
   * no `noCommit` to read. Nothing else on this surface traces a preempt: no
   * `gateResults` row, since the gates never ran, and no
   * {@link FanoutEntryOutcome.mergeOutcome}, since nothing reached the pick.
   * A `handoff` routing on one — holding the phase awake, counting how many
   * ticks in a row died on the same host wall — reads the records here
   * (spec/chain.md "What a hook receives").
   *
   * A fact, never a verdict: whether a repeated preempt means retry, back
   * off or stop the run stays the chain's
   * (`.claude/rules/engine-boundary.md`, *Routing rule (plan, build, and
   * interactive sessions)*).
   */
  platformFailures?: readonly PlatformFailure[];
  /**
   * Every ship-stage failure this tick recorded — one per merged span whose
   * `shipped` consult threw rather than returning — the same
   * {@link ShipFailure} records the tick verdict persists. Each carries the
   * blamed entry's `tag`, the thrown `message`, and the `signature` the run's
   * consecutive-failure backstop compares repeats by. Absent when every
   * consult this tick made answered with a list the span could ship, an
   * empty one among them.
   *
   * What this adds beyond {@link FanoutEntryOutcome.mergeOutcome}: that field
   * reads `not-shipped` for a predicate that threw and for one that declined,
   * and a `handoff` telling the two apart off the outcome alone would be
   * re-deriving a split the engine already made. Whether a repeated throw
   * means retry, park or stop the run stays the chain's
   * (`.claude/rules/engine-boundary.md`, *Routing rule (plan, build, and
   * interactive sessions)*).
   */
  shipFailures?: readonly ShipFailure[];
  /**
   * Set of pending tags shipped by this phase (build only) — the entries that
   * left the queue, each entry's own steps among them
   * ({@link Phase.shipped}), so a wave's set is wider than its picks
   * wherever a picked entry carried steps.
   */
  shippedTags: readonly string[];
  /**
   * Tags whose commits were reverted at merge time (cherry-pick conflict or
   * afterMerge gate). Distinguishes a merge-thrash re-pick from an in-session
   * retry in downstream telemetry.
   */
  revertedTags: readonly string[];
  /**
   * No-commit classification, present iff the tick (or, for a fanout wave, the
   * whole wave) produced no usable commit. Absent on a committed tick. A
   * chain's `handoff` reads this to wake a sibling phase on a clean-exit that
   * `shippedTags`/`gateResults` alone can't distinguish from a genuine
   * nothing-pickable no-op.
   */
  noCommit?: NoCommitMode;
  /**
   * spec/loop.md "The no-commit taxonomy" / "Repeated identical failures":
   * fanout only. Every entry this run's live quarantine
   * (`FLUME_QUARANTINED_SLUGS`) dropped from the pickable set this tick.
   * Empty, never absent, on a nothing-pickable tick with no quarantine in
   * effect; absent entirely on a tick that provisioned an entry. Lets a
   * chain's `handoff` tell a quarantined `open` entry — still `open` in
   * `pendingAfter`, since the queue itself is untouched — from a
   * genuinely pickable one, without re-deriving it.
   */
  quarantinedTags?: readonly QuarantinedTag[];
  /**
   * Every entry this chain's own {@link Chain.refusesEntry} held back from
   * the set reported on {@link pickableAfter} above, by tag, in queue order.
   *
   * Paired with that set rather than with the tick's opening one: a `handoff`
   * routes on what is pickable *now*, and the refusal is the only reason an
   * entry the gate switch clears can be missing from it without the
   * quarantine having taken it. Without this field a chain reading a
   * shrunken `pickableAfter` cannot tell its own refusal from a drained
   * queue — the same silent degradation `quarantinedTags` exists to prevent
   * for the other holder-back (`.claude/rules/engineering.md`, *Loud or
   * nothing*).
   *
   * Empty, never absent, on every tick the engine computed a pickable set
   * for — which is every tick that ran a phase, under either concurrency. A
   * chain declaring no refusal reads `[]` here on every tick.
   *
   * A fact, never a verdict: the engine says which entries the chain's own
   * predicate declined, and nothing about why or what to do next
   * (`.claude/rules/engine-boundary.md`, *Routing rule (plan, build, and
   * interactive sessions)*).
   */
  refusedTags?: readonly string[];
  /**
   * Every entry another tick held a claim on when this tick took the
   * selection reported on {@link pickableAfter}, by tag, in queue order
   * (`spec/pending.md`, *Claims — an entry in flight is left alone*).
   *
   * Paired with that set rather than with the tick's opening one, exactly as
   * `refusedTags` is: a `handoff` routes on what is pickable *now*, and a
   * claim a sibling still holds is the third reason an entry the gate switch
   * clears can be missing from it. A tick's own claims are dropped when its
   * attempts end, so a wave never reports itself here.
   *
   * Empty, never absent, on every tick the engine computed a pickable set
   * for — which is every tick that ran a phase, under either concurrency.
   *
   * A fact, never a verdict, the same way {@link TickContext.claimed} is
   * (`.claude/rules/engine-boundary.md`, *Routing rule (plan, build, and
   * interactive sessions)*).
   */
  claimedTags?: readonly string[];
  /**
   * The blocker tags this tick's selection found no queue entry for — a
   * `blockedBy` gate naming a tag the listing it was read with does not hold
   * (`spec/pending.md`, *Pickability*).
   *
   * Such a tag counts as landed, which is what keeps a restored or relocated
   * queue runnable: leaving the queue is how a ship reads. The entry
   * declaring it is therefore pickable and sits on {@link pickableAfter} like
   * any other — so without this field a misspelled blocker is an open gate
   * nothing can see, the silent degradation `.claude/rules/engineering.md`,
   * *Loud or nothing* refuses. A `handoff` that wants a queue typo to stop
   * the run rather than ship through it refuses on this set.
   *
   * Read over the whole queue rather than the pickable slice — a typo under a
   * `parked` ancestor is the same typo — then deduped and sorted, because
   * these tags name no entry and so have no queue order to be served in.
   * Empty, never absent, on every tick the engine computed a pickable set
   * for, which is every tick that ran a phase under either concurrency.
   *
   * A fact, never a verdict: the engine says which blocker tags resolved to
   * nothing and nothing about whether that is a typo, a hand-trimmed queue,
   * or a restore (`.claude/rules/engine-boundary.md`, *Routing rule (plan,
   * build, and interactive sessions)*).
   */
  unresolvedBlockers?: readonly string[];
  /**
   * spec/loop.md "The no-commit taxonomy": true iff this fanout tick found
   * nothing pickable (after the quarantine drop above) and therefore never
   * invoked an agent. Absent on a tick that provisioned an entry — never
   * `false`, mirroring `noCommit`'s absent-on-committed convention.
   */
  nothingPickable?: boolean;
  /**
   * The refill boundary this tick's chain closed, where it closed one: the
   * tip the wave stopped pulling at, and the throw's message where
   * {@link Phase.shouldRefill} threw rather than answering. Absent on every
   * tick whose chain closed no refill — a singleton tick, a wave over a
   * phase declaring no predicate, and a wave that pulled until nothing it
   * had not attempted was pickable or an engine closure fired.
   *
   * What it buys a `handoff`: the entries in flight settled and merged
   * exactly as they would have, so a closed wave and a drained one are
   * indistinguishable in `entries`, `shippedTags` and `pendingAfter`. A
   * chain routing on whether its own predicate ended this wave reads the
   * fact here rather than re-deciding it over a tip it would have to read
   * again (`.claude/rules/engineering.md`, *A fact the engine holds is
   * reported, never rediscovered*). Why it closed them stays the chain's.
   */
  refillsClosed?: RefillsClosed;
  /**
   * The queue read this tick acted on that did not resolve, reported so a
   * `handoff` reads it too. Absent on every tick whose queue reads resolved.
   *
   * Usually the fact `TickContext.queueParseFailure` handed this tick's agent
   * — the opening decide-read's. On a wave it may instead come from a read no
   * `TickContext` was ever handed: a freed slot re-reads the live queue and an
   * unparseable one walls the wave there (`refillRead`, `src/waveTick.ts`),
   * after the agents that ran had already been given a queue that parsed. One
   * field for both, because the question a `handoff` asks is whether this
   * tick's queue resolved, not which of the tick's reads asked.
   *
   * What it buys a `handoff`: `pendingAfter`/`pickableAfter` come from the
   * post-tick re-read and say nothing about the decide-read this tick acted
   * on, and a fanout wave over an unparseable queue has nothing pickable by
   * construction — so without this field a queue that never resolved is
   * indistinguishable from a drained one, and a wave walled mid-flight from
   * one that drained the queue it was given, which is the silent degradation
   * the strict read exists to prevent (`.claude/rules/engineering.md`, *Loud
   * or nothing*).
   */
  queueParseFailure?: QueueParseFailure;
}

/**
 * The declared shape of one phase. All fields are data; the harness
 * interprets them. There is no per-phase imperative code path.
 */
export interface Phase {
  /** Stable identifier; matches the awake-flag filename `.flume/awake/<name>`. */
  name: string;

  /** One-line human description; appears in logs and `flume status`. */
  description: string;

  /**
   * The agent prompt file, resolved against the chain's config directory: a
   * relative path is read beneath that directory, an absolute one is taken
   * as given — so a prompt shipped inside a package can be addressed
   * directly rather than copied beside the chain.
   * `{{KEY}}` placeholders are substituted from promptArgs at tick time.
   * `!`shell command`` inline-exec blocks are evaluated before send.
   */
  promptPath: string;

  /** Concurrency model — see Concurrency above. */
  concurrency: Concurrency;

  /**
   * Agent that runs this phase's ticks. Per-tick resolution is
   * `phase.agent ?? chainModule.agent ?? DispatcherOptions.agent` — the
   * innermost scope of the existing chain-level override. An `Agent` value
   * (not a model string) so it composes with decorators; a model-only
   * variation is `claudeCode({ model: "…" })` inside this value — the
   * adapter owns the flag, so the chain names a model rather than
   * assembling argv. Absent, the phase runs on the chain/dispatcher default.
   */
  agent?: Agent;

  /**
   * Glob patterns the phase is permitted to modify. Post-commit, the
   * harness diffs the commit against these patterns; violations revert
   * the commit. This replaces prose "You may NOT modify X" rules in prompts.
   *
   * Paths are relative to the repo root. Patterns are matched by
   * `matchesAny` (`src/paths.ts`), the one home for the dialect they are
   * read in; it rides `FlumeApi`, so a chain predicate over the same globs
   * shares the enforcing matcher instead of hand-rolling one. A glob written
   * in another dialect — a leading `!` for a negation, a `{a,b}` set — is a
   * literal here, so the chain load refuses it in every list it reads through
   * that matcher, this field and `entryChannelPaths` among them, rather than
   * let it fence nothing.
   */
  writablePaths: string[];

  /**
   * Globs always writable on an entry-scoped fanout tick, regardless of the
   * assigned entry's declared files — the channel allowance for cross-tick
   * artifacts an entry never declares (e.g. a phase that reports findings
   * into a shared file a later tick reads).
   *
   * Only consulted when `scopeWritesToEntry` is `true`; declared without
   * it, these globs govern nothing and chain load refuses them
   * (`spec/chain.md`, *A dead declaration is refused at load*). On a scoped
   * tick carrying an assignedEntry, the write guard narrows to the entry's
   * `files.{new,edit,retire}` paths ∪ these globs, with `writablePaths` as
   * the outer ceiling (both checks apply). Default `[]`.
   */
  entryChannelPaths?: string[];

  /**
   * Opt in to narrowing a fanout tick's write allowance to the assigned
   * entry and its steps (`declaredPaths(queue, entry) ∪ entryChannelPaths`,
   * `spec/pending.md`, *The queue is a forest*), with
   * `writablePaths` as the outer ceiling both checks apply against. Default
   * `false`: the tick's write allowance and rendered prompt fence are then
   * `writablePaths` alone, unconditionally enforced. Declaring `true` makes
   * the producer phase's `files` declaration a second, narrower permission on
   * top of that ceiling (spec/pending.md, *The entry-scoped write guard is
   * opt-in, and off by default*).
   *
   * Only a tick carrying an assigned entry narrows, so declaring this on a
   * `singleton` phase is refused at chain load (`spec/chain.md`, *A dead
   * declaration is refused at load*).
   */
  scopeWritesToEntry?: boolean;

  /** Gates that run at afterCommit / afterMerge points. */
  gates: Gate[];

  /**
   * Builds the prompt argument map for one tick. The dispatcher feeds this
   * the TickContext (with assignedEntry populated for fanout phases).
   *
   * Return values are stringified by the prompt renderer. JSON-shaped
   * arguments should be pre-serialized here.
   */
  promptArgs?: (ctx: TickContext) => Record<string, string>;

  /**
   * `promptArgs` keys whose values are **data** — content this phase did not
   * author and is only showing the agent: a cited spec section, a queue
   * entry, a diff. The render pipeline substitutes values and then scans the
   * substituted text for inline-exec spans (`spec/prompt.md`, *The render
   * pipeline*), so by default a value that merely quotes the span grammar
   * runs as a command. Naming its key here makes the engine run no span that
   * reads a byte of that value — whichever side of the span the prompt file
   * supplied: the value reaches the agent byte for byte, nothing it carries
   * fires, and an unresolvable span in the quoted content can no longer
   * refuse the tick.
   *
   * The pass-through stays the default for every undeclared key — the chain
   * says which values are data and the engine enforces it, rather than the
   * engine guessing from a value's shape. The reserved `FLUME_DIR` key is
   * engine-authored and needs no declaration. A declared key the tick's
   * `promptArgs` never returns is simply unused.
   */
  promptDataKeys?: readonly string[];

  /**
   * Decides which sibling phases to wake based on this tick's result.
   * Returning an empty array means "no wake" (system may hibernate if all
   * baton flags are absent).
   */
  handoff: (result: TickResult) => string[];

  /**
   * Optional predicate the dispatcher consults before rendering the prompt or
   * invoking the agent — a capability with an injection point: the dispatcher
   * supplies the skip, the chain supplies the reason
   * (`.claude/rules/engine-boundary.md`, *Capability vs convention*).
   * Returning `false` ends the tick as a declined
   * no-op: no agent invocation, no commit, `handoff` still runs so the chain
   * can pass the baton on. Undeclared is unchanged behavior — a phase without
   * `shouldRun` always runs, byte-identically to a phase whose `shouldRun`
   * returns `true`.
   *
   * Sees the same `TickContext` fields `promptArgs` sees; `cwd` is the one
   * value that differs, and with it what a decline buys. A **singleton**
   * consult runs ahead of the prune, `createWorktree` and `setupWorktree`,
   * so `cwd` is the repo root and declining costs a `rev-parse` and the
   * pending read. A **fanout** consult runs per entry inside a worktree the
   * wave has already built and installed, so `cwd` is that worktree and
   * declining saves the agent invocation alone (spec/loop.md, *Declining a
   * tick before the invocation*).
   *
   * Must be synchronous and cheap: it runs before every invocation, so I/O
   * belongs in the tick it would be trying to avoid.
   */
  shouldRun?: (ctx: TickContext) => boolean;

  /**
   * Optional predicate consulted at every refill read of a `fanout` wave,
   * after the engine's own closures and before an entry is selected:
   * `false` closes this wave's refills, `true` keeps it pulling
   * (`spec/worktrees.md`, *A refill asks the chain*). The engine holds the
   * mechanism and the chain holds the reason
   * (`.claude/rules/engine-boundary.md`, *Capability vs convention*). It is
   * a chain's only voice at that boundary: `Chain.order` is pure over the
   * queue and sees no trunk commit, and `shouldRun` is consulted per
   * provisioned entry, never per refill.
   *
   * Undeclared is unchanged behavior — the wave pulls every pickable entry
   * it has not attempted. Declaring it buys the stop flag's effect scoped to
   * one wave: nothing more is pulled, every entry in flight finishes, merges
   * and is recorded exactly as it would have been, the predicate is not
   * asked again in that wave, and the run goes on. A throw closes the
   * refills the same way and is logged — a predicate that cannot decide has
   * not decided to pull. Either way the tip it closed at is reported on
   * {@link TickResult.refillsClosed}.
   *
   * Synchronous and pure over its {@link RefillContext}, like `shouldRun`:
   * the engine resolves the tip and the gained paths before the call, so the
   * hook reads facts rather than spending a git child per refill.
   *
   * Only a wave refills, so declaring this on a `singleton` phase is refused
   * at chain load (`spec/chain.md`, *A dead declaration is refused at load*).
   */
  shouldRefill?: (ctx: RefillContext) => boolean;

  /**
   * Optional predicate naming which tags a fanout entry's landed, fully
   * gated span **ships** — i.e. which of them leave the queue. The tags it
   * may name are the entry's own and its steps' ({@link ShipContext.steps});
   * a span ships no tag it was not handed, and a list naming one the engine
   * did not offer is read as a broken hook rather than as a removal
   * (`spec/pending.md`, *Ship detection trusts the agent's own account*).
   *
   * Undeclared means shipped: a commit that landed on trunk with green gates
   * ships the entry and every step. That is the whole behavior for a chain
   * with no notion of a commit that lands without finishing the work, and it
   * needs no ceremony to get it.
   *
   * A **partial** list ships part of the work: the steps it names leave the
   * queue, the entry stays queued with the steps that remain, and the next
   * session on it starts from those. Such an entry reports
   * `shipped: false` with a `merged` {@link FanoutEntryOutcome.mergeOutcome},
   * which is the pair that tells a partial ship from a declined one.
   *
   * What a partial list must be is **closed downward**: a tag it names takes
   * every offered entry whose `parent` names that tag with it — a step's own
   * substeps, and the entry's every step where it names the entry. The file a
   * remaining `parent` resolves through cannot leave while that entry stays
   * (`spec/pending.md`, *The queue is a forest*), so a list that strands one
   * is read as a broken hook, like a foreign tag.
   *
   * An **empty** list records the entry `not-shipped`: the commit stays on
   * trunk, the entry stays in the queue. The engine holds no vocabulary
   * for *why* — a park, a partial, a deliberate hand-off are one chain's
   * words for one chain's workflow (`.claude/rules/engine-boundary.md`,
   * *Told, not inferred*). It reports the facts in {@link ShipContext}; the
   * chain decides.
   *
   * Synchronous, like `shouldRun` and `handoff`. It runs once per merged
   * entry, so a cheap `readFileSync` is fine and anything heavier is not.
   *
   * Only a wave classifies an entry's span, so declaring this on a
   * `singleton` phase is refused at chain load (`spec/chain.md`, *A dead
   * declaration is refused at load*).
   */
  shipped?: (ctx: ShipContext) => readonly string[];

  /**
   * Optional hook invoked over every tree the tick provisions, once that
   * tree exists: the worktree the agent runs in, before it runs, and the
   * **candidate** a finished span is cherry-picked onto, before that span's
   * `afterMerge` gates judge it (`spec/worktrees.md`, "Per-entry
   * `afterMerge` revert isolation"). The chain config uses this to
   * materialize gitignored files the gates need — typically `node_modules`
   * via a real install (the exported `setupWorktree` helper runs the install
   * a lockfile implies) and `.env` via a copy. A candidate holds tracked
   * files only, exactly as a worktree does, and the gates that judge it are
   * what that install exists for. Never symlink `node_modules` from the
   * main repo: pnpm deletes a symlinked `node_modules` on install, breaking
   * the pattern the first time a tree installs. Both concurrencies invoke
   * it — a fanout wave once per entry and once more per span its merge
   * carries, a singleton tick once for the one worktree it provisions
   * (`spec/worktrees.md`, "Singleton runs in a worktree") and once for its
   * own span's candidate.
   *
   * Returning `{ extraEnv }` injects those vars into the agent invocation
   * for this worktree, layered on top of the harness's `process.env`. Use
   * this when the worktree needs an ephemeral resource handle the chain
   * provisioned at setup time (per-worktree DATABASE_URL, scratch dir,
   * issued credential). A hook with no vars to inject returns `void` — the
   * result object is only needed to carry `extraEnv`. A candidate's answer
   * carries no vars anywhere: no agent runs there, and a gate spawns from
   * the dispatcher's own env ({@link WorktreeSetupResult}).
   */
  setupWorktree?: (
    ctx: WorktreeSetupContext,
  ) => Promise<void | WorktreeSetupResult>;

  /**
   * Optional hook invoked before each tree its `setupWorktree` provisioned
   * is removed — the tick's worktree once the agent has exited and its
   * gates have run, a merge's candidate once that merge has reached its
   * verdict. Mirrors `setupWorktree` for resource cleanup — drop a
   * per-worktree DB, release a lease, etc. Best-effort: failures are logged
   * but do not block removal. The same ctx fields are available as at setup
   * time.
   */
  teardownWorktree?: (ctx: WorktreeSetupContext) => Promise<void>;
}

/** Context handed to the worktree hooks once a tree the tick provisions exists. */
export interface WorktreeSetupContext {
  /** Path to the fresh tree — the worktree the tick runs in, or a merge's candidate. */
  worktreePath: string;
  /** Path to the main repo root the worktree was created from. */
  repoRoot: string;
  /**
   * Key of the tree this context describes: the pending entry's tag on
   * a fanout tick, the phase name on a singleton one, which carries no
   * entry. A merge's candidate carries the same key the span's own worktree
   * did. `teardownWorktree` receives the same key its `setupWorktree` did.
   * Never absent — distinct from `AgentInvocation.entryTag`, which is.
   */
  worktreeKey: string;
}

/** Optional return shape from Phase.setupWorktree. */
export interface WorktreeSetupResult {
  /**
   * Extra env vars to merge into the agent invocation env for this
   * worktree. Layered on top of the harness's `process.env`. Useful for
   * per-worktree DATABASE_URL, scratch paths, short-lived credentials —
   * anything the chain provisioned during setup that the agent needs at
   * runtime without baking into the worktree's tracked filesystem.
   * Scoped to the agent invocation only: gates spawn from the
   * dispatcher's own env and do not see these vars.
   */
  extraEnv?: Record<string, string>;
}

/**
 * A Chain is an ordered set of phases plus the rules for which phases
 * humans can wake manually.
 */
export interface Chain {
  phases: Phase[];
  /**
   * Chain-declared pending-entry extension: every field
   * `CORE_ENTRY_FIELDS` (`src/PendingSchema.ts`) does not name, each declared
   * once with its zod schema and prompt hint. The dispatcher composes the
   * merged validator from it; `renderSchemaForPrompt(extension)` composes
   * the rendered schema from the same declaration. Absent means bare core.
   */
  entryExtension?: EntryExtension;
  /**
   * Phases the dispatcher is forbidden to wake via another phase's handoff.
   * Humans still wake them by touching `.flume/awake/<name>`. Reach for it
   * when a phase consumes something a human authors between runs: a
   * sibling's handoff cannot produce that input, so waking it autonomously
   * would only burn a tick. Empty means every phase is handoff-wakeable.
   */
  humanOnly: string[];
  /**
   * State-root-relative directory path naming the friction channel (e.g.
   * "friction") — loop-to-owner notes, gitignored, hand-routed by the
   * operator, never in a commit diff. Resolved against the resolved
   * `flumeDir` at load, the `promptPath` idiom applied to a directory.
   * Undeclared: every friction-lifecycle behavior stays off, no default
   * channel.
   */
  friction?: string;
  /**
   * State-root-relative **directory** path naming the pending queue
   * (spec/pending.md, *The pending queue*) — the `friction` idiom applied to
   * the queue. One JSON file per entry lives directly under it, named
   * `<tag>.json` (*The ledger is a directory — one entry per file*). Resolved
   * against the resolved `flumeDir` once per tick, same as `friction`.
   * Undeclared defaults to `"plan/pending"`, the one default the engine keeps
   * because its own mechanics (fanout selection, the wave-end rewrite) read
   * the directory and a tick cannot run without one.
   */
  pendingDir?: string;
  /**
   * How deep a chain of `parent` links the queue may carry (`spec/pending.md`,
   * *The queue is a forest*), counted from a root — so the default, `4`, is
   * goal, epic, work, step, and a queue carrying a deeper chain is refused
   * like any other malformed queue. Read by every queue parse;
   * `DEFAULT_MAX_ENTRY_DEPTH` (`src/PendingSchema.ts`) is the value a parse
   * applies where no chain declared one. A positive integer — anything else
   * refuses the chain at load, since a cap below one admits no entry at all.
   */
  maxEntryDepth?: number;
  /**
   * How this chain computes the directory its worktrees are placed under
   * (spec/worktrees.md, *Placement — the worktree base*) — a function of
   * the roots the runtime resolved, evaluated
   * once per chain load, never a stored path.
   *
   * A function rather than a string because placement is machine-local —
   * the operator's, per host — and `chain.ts` is committed: a chain that
   * wants its worktrees outside the checkout derives the base from
   * `paths.repoRoot`/`paths.flumeDir` (or from whatever the host tells it)
   * at load, in the one place the engine asks for it, instead of exporting
   * `FLUME_WORKTREES_DIR` at module scope before the engine's own module
   * has loaded.
   *
   * Must return a non-empty absolute path: the engine resolves nothing
   * relative here, because a gate and a tick run with different working
   * directories and a relative base would name a different place at each of
   * them. A value that is not one refuses the chain at load rather than
   * scattering worktrees (`.claude/rules/engineering.md`, *Loud or
   * nothing*).
   *
   * `FLUME_WORKTREES_DIR` still outranks it: the env var is the operator's
   * override on a host they may not own the chain of. Undeclared leaves the
   * engine's own `<flumeDir>/worktrees` default (`worktreesBase`,
   * `src/paths.ts` — the one resolution every reader takes the base from).
   */
  worktreesBase?: (paths: FlumePaths) => string;
  /**
   * Environment facts this chain asserts — the strings a pending entry's
   * `gate: { kind: "requiresCapability", capability }` is matched against.
   * `chain.ts` is TypeScript, so this may probe the environment at load time
   * (e.g. a daemon health check succeeding asserts its name here). Undeclared
   * or omitted means no capability is asserted: a `requiresCapability` entry
   * stays non-pickable until the chain names it here.
   */
  capabilities?: string[];
  /**
   * A per-entry refusal this chain declares. Answered `true` for an entry the
   * gate switch and this run's quarantine both cleared, the engine holds that
   * entry back from every pickable set the tick reports — the wave's own
   * batch, `TickContext.pickable` and `TickResult.pickableAfter` alike — and
   * names it on `TickResult.refusedTags`.
   *
   * The injection point is the chain's, the enforcement the engine's
   * (`.claude/rules/engine-boundary.md`, *Capability vs convention*): which
   * entry to decline, and on what evidence, is the declarer's whole business,
   * and the engine reads the answer as "not this tick" and nothing more. It
   * neither supplies a predicate of its own nor a reason vocabulary for one.
   * Undeclared or omitted refuses nothing: every entry the gate switch clears
   * stays pickable, and `refusedTags` is empty.
   *
   * Consulted at selection time, before any worktree is created — the same
   * place and shape as the gate switch — so a refused entry is skipped rather
   * than picked, provisioned, and then declined. Synchronous and pure over
   * {@link EntryRefusalContext}: selection is not an async seam, and every
   * fact a tick holds about the entry is already on that context. A predicate
   * that throws propagates and fails the tick rather than being folded into a
   * verdict the chain never reached
   * (`.claude/rules/engineering.md`, *Loud or nothing*).
   */
  refusesEntry?: (ctx: EntryRefusalContext) => boolean;
  /**
   * The order selection serves ready `work` entries in (`spec/chain.md`,
   * "`Chain.order` — the queue's sequencing policy"). The engine holds the
   * facts and calls the hook at **every** selection — the wave's opening
   * fill, each freed slot's refill, a singleton tick's read, and the
   * post-tick set a handoff routes on; the chain supplies the policy.
   *
   * Undeclared or omitted leaves the queue's own default standing: oldest
   * filing first, then tag (`spec/pending.md`, *The entry core*). The engine
   * supplies no second policy and takes no opinion from the order a listing
   * came back in.
   *
   * **It orders, never admits.** `ready` is every pickable `work` entry and
   * nothing else — the gate switch, this run's quarantine, a sibling's claim
   * and the chain's own {@link Chain.refusesEntry} are all settled before the
   * hook sees the set — and the return is exactly those entries, reordered.
   * One added, dropped or repeated refuses the tick before any agent runs,
   * naming this hook: an order that silently drops work is starvation nobody
   * sees (`.claude/rules/engineering.md`, *Loud or nothing*).
   *
   * What the engine reads off the return is the **sequence**: each entry a
   * tick is then handed is the engine's own read of the queue, so a hook that
   * copies or rewrites an entry on the way through cannot replace the
   * declaration a tick is dispatched against.
   *
   * Pure and synchronous, like {@link Phase.shipped}: a function of
   * `ready` and {@link OrderContext}, so the order is reproducible from disk
   * and a test drives it without a tick. A hook that throws propagates and
   * fails the tick rather than being folded into an order the chain never
   * reached.
   */
  order?: (
    ready: readonly PendingEntry[],
    ctx: OrderContext,
  ) => readonly PendingEntry[];
  /**
   * Override for the `flume loop` supervisor's repeated-failure policy —
   * the run-scoped quarantine and the consecutive-identical-failure abort
   * threshold ship as engine defaults; this block lets a chain choose
   * otherwise. Between them the two legs read every failure a tick reported,
   * whichever stage it came from — provision, render, merge, gate, ship,
   * platform or exit
   * alike — never provisioning alone. Only the backstop reads a platform
   * preempt or a verdictless exit: neither is blamed on an entry, so there is
   * nothing to quarantine. Undeclared or omitted fields fall through to the defaults in
   * `src/loopSupervisor.ts`'s
   * `SuperviseLoopOptions.quarantineScope`/`abortThreshold` docs, whose exact
   * byte shape is pinned by the chain-declares-neither-knob case in
   * tests/loopSupervisor.test.ts.
   */
  supervisorPolicy?: {
    /**
     * `"run"`: a failure a tick blamed on one entry — at the provision,
     * render, merge, gate or ship stage alike, never the platform stage,
     * whose preempts name no entry, nor the exit stage, whose child reported
     * nothing to name one with — quarantines that entry's slug for
     * the rest of the run. `"none"`: quarantine never engages — every entry stays pickable
     * every tick regardless of an earlier failure. The
     * consecutive-identical-failure backstop (`abortThreshold`) applies either
     * way.
     */
    quarantineScope?: "run" | "none";
    /**
     * Number of consecutive ticks the same stage-tagged failure signature
     * must repeat, with no successful tick between them, before the
     * supervisor aborts the run — a provision-, render-, merge-, gate-,
     * ship-, platform- or exit-stage wall alike, each streak counted
     * separately.
     */
    abortThreshold?: number;
    /**
     * How many `flume tick` children the `flume loop` supervisor holds at
     * once — it starts one per awake phase that has no child of its own in
     * flight, in declared order, until this many are running (spec/loop.md,
     * *Baton — presence wakes, absence hibernates*). Defaults to
     * `DEFAULT_MAX_TICKS` (`src/loopSupervisor.ts`), which is one: a single
     * phase tick at a time, the serial loop. A value below one, or a
     * non-integer, is refused at chain load — a supervisor that may hold no
     * child can never run one.
     *
     * Distinct from `maxParallel` below, which is how wide one *fanout wave
     * inside a single tick* runs: this bounds the tick processes the
     * supervisor owns, that bounds the entry worktrees one of them holds open
     * at once — not how many entries that tick ships, which is however many
     * of them become pickable before the wave runs dry.
     * Distinct again from `flume loop --max N`, which caps how many children
     * a run starts in total rather than at once.
     */
    maxTicks?: number;
    /**
     * Milliseconds between the SIGTERM the engine sends a process tree it is
     * tearing down and the SIGKILL that follows — **every** such teardown,
     * not the agent tree alone: a signalled `flume tick`'s agent tree, a gate
     * child past `gateTimeoutMs`, and an inline-exec span of a prompt render
     * past its output cap (`RenderOptions.killGraceMs`, `src/Prompt.ts`). One
     * declaration for "how long a signalled child gets", whichever child the
     * engine is signalling. A tree that exits on the SIGTERM never reaches
     * it.
     *
     * On the signalled-tick teardown it is the window an agent
     * mid-invocation gets to finish writing before the tick stops waiting and
     * the guards over the state root are released. Read by the process that
     * signals the tree it can see: a `flume tick`, bare or loop-spawned,
     * off its own tick's chain. A `flume loop` above it signals its tick
     * child and waits unbounded, holding no grace of its own — a timer
     * there would fire over a group the agent is not in. POSIX only —
     * win32 maps SIGTERM to TerminateProcess, which runs no handler, so
     * there is no grace to bound.
     */
    killGraceMs?: number;
    /**
     * How many entry worktrees one fanout wave holds open at once — overrides
     * `DispatcherOptions.maxParallel` (`src/Dispatcher.ts`), whose own
     * default is 4. A width, never a ship limit: a slot a merged entry frees
     * pulls the next pickable entry disjoint from what is still in flight, so
     * a queue of disjoint entries drains in one tick whatever this says
     * (spec/worktrees.md, *Fanout and worktrees — provisioning, isolation,
     * teardown*). Unlike `quarantineScope`/`abortThreshold` this is not
     * run-scoped: the dispatcher already reloads `chain.ts` fresh every
     * tick, so `runFanout` reads this straight off the tick's own resolved
     * chain rather than a value bound once per run.
     *
     * A positive integer; anything else refuses the chain at load, because a
     * wave that may open no slot picks nothing and every tick of the run
     * reports the ready queue as a quiet no-op.
     */
    maxParallel?: number;
    /**
     * How many finished spans of one wave a single merge may carry
     * (spec/worktrees.md, *Batched merges*) — the spans waiting on the ship
     * lock at that moment, from this tick only. Default 1, which is a merge
     * per span: the serial carry every consumer gets until it declares
     * otherwise. A positive integer; anything else refuses the chain at load,
     * because a merge that may carry no span can never ship one.
     *
     * Raising it is necessary but not sufficient: the phase batches only
     * where every one of its `afterMerge` gates declares `batches: true`
     * (`Gate`, `src/Gate.ts`), since a gate written for one span would read
     * the batch's facts as one entry's. A phase with one such gate undeclared
     * runs at a width of one whatever this says — `mergeBatchWidth`
     * (`src/gateBatch.ts`) is where the two are read together.
     *
     * Same per-tick scope as `maxParallel`: the width is read off the tick's
     * own resolved chain, and nothing about it accumulates across a run.
     */
    mergeBatch?: number;
    /**
     * Wall-clock timeout per agent invocation in milliseconds — overrides
     * `DispatcherOptions.tickTimeoutMs` (`src/Dispatcher.ts`), whose own
     * default is unset (no cap). Same per-tick scope as `maxParallel`: the
     * dispatcher already reloads `chain.ts` fresh every tick, so both call
     * sites read this straight off the tick's own resolved chain rather than
     * a value bound once per run.
     */
    tickTimeoutMs?: number;
    /**
     * Wall-clock deadline, in milliseconds, on **a gate invocation**, armed
     * by every child the engine runs on that gate's behalf — a gate's
     * declared command, a shipped runner's tool spawn, the provisioning a
     * base run lays down, and every git invocation a gate drives through the
     * API. Read per tick off the tick's own resolved chain, the same scope as
     * `tickTimeoutMs` above.
     *
     * A gate that has not settled by the deadline loses there, and the child
     * whose spawn armed it is signalled SIGTERM and SIGKILLed `killGraceMs`
     * later; the gate fails the way a gate that threw does, naming the
     * deadline and that command (`src/gateDeadline.ts`). The refusal belongs
     * to the invocation rather than to the spawn, so a gate that reports its
     * command's non-zero exit as a verdict cannot absorb it.
     *
     * What breaches is the gate's state, not the child's: a child that
     * exited inside the deadline while a reparented writer kept the captured
     * pipe open loses the gate exactly as one that never exits does — the
     * case a chain declares a deadline for. And the refusal arrives at the
     * deadline rather than at the signalled child's exit, so the gate can
     * return while that child is still in the directory it ran in, bounded
     * by the SIGKILL above and waited on by nothing.
     *
     * Default unset: **no cap**, as the per-invocation one is. The engine
     * supplies no number, because a tick runs without one
     * (`.claude/rules/engine-boundary.md`, *Surface, not prescription*); the
     * harness package declares a generous one for the consumers that adopt it
     * (`harness/chain.ts`).
     *
     * Each spawn arms it afresh and no arming is dropped before the gate
     * rules, so what a gate running several children in sequence is bounded
     * by is this deadline measured from its *first* spawn — not a fresh
     * ceiling per child. Size it where no healthy run of the whole gate can
     * reach it; a value derived from one measured suite run has no headroom
     * for the tick that runs two.
     */
    gateTimeoutMs?: number;
    /**
     * Globs (matched by `matchesAny`, `src/paths.ts`) whose paths never
     * count toward the fanout partition's collision set —
     * `partitionByFileOverlap` (`src/partition.ts`) and the wave-end
     * `observedFiles` footprint recorder (`src/waveMerge.ts`) both read
     * `touchedPaths` through this filter. `declaredPaths` itself — the
     * fence, the write guard, ship detection — is untouched; this widens
     * only what counts as a partition collision, never a permission.
     * Default `[]`: byte-identical to no filter (spec/pending.md, "Fanout
     * partition — disjoint touched paths").
     *
     * Read through the same matcher as the fence, so the same two foreign
     * spellings are literals here and the chain load refuses them: a glob
     * that matches nothing ignores nothing, and the wave it was declared to
     * keep wide serializes instead.
     */
    partitionIgnore?: string[];
  };
}
