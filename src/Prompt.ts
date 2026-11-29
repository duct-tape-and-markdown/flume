/**
 * Prompt — renders a phase's prompt template for one tick.
 *
 * The template is taken as bytes, not as an address: `readPhaseTemplate`
 * loads a phase's prompt file once, where the tick loads its chain, and every
 * slot that tick renders is handed that same string. A render that re-read the
 * file would hand a refilled slot whatever the primary checkout held at
 * refill time — a template edited on trunk mid-wave, filled by the code the
 * process started on (spec/loop.md, *One tick is one fresh process*).
 *
 * Two transformations are applied to the raw template:
 *
 *   1. `{{KEY}}` placeholders are replaced from the promptArgs map.
 *   2. `` !`shell command` `` inline-exec blocks are evaluated in the tick's
 *      cwd and replaced with their stdout. This lets prompts bake in dynamic
 *      context (the current queue, recent `git log`, `pnpm tsc` output)
 *      without an authoring round-trip.
 *
 * A `<harness>` block is prepended to every rendered prompt with the phase's
 * declared capabilities (writable paths, gate names). This keeps prompts DRY
 * — the human-authored prompt file states the task; the harness injects what
 * it will enforce.
 *
 * A `<prior-attempt>` block follows it whenever the dispatcher hands in a
 * persisted {@link PriorAttempt} — the bounded record of a previous no-commit
 * attempt, tagged with exactly one member of {@link NO_COMMIT_MODES} — the
 * taxonomy's one home, below — plus two sibling facts rather than further
 * {@link NoCommitMode} members: `tip-moved`, the agent's span soft-reset away
 * because its branch base was rewritten out from under it, and `not-shipped`, a commit that
 * landed and passed every gate which the chain's own `shipped` predicate
 * declined. Neither is a defect the four modes classify. Each renders
 * distinctly so the retry knows what actually happened. Like `<harness>` it is
 * dispatcher-owned and structural: no `{{token}}` in the prompt file, no
 * `promptArgs`. Absent on a first attempt; cleared once an attempt ships, and
 * cleared as stale once the entry its key names leaves the queue.
 */

import { readFile } from "node:fs/promises";
import { toNamespacedPath } from "node:path";

import { agentEndingWords, type AgentEnding } from "./Agent.js";
import { INLINE_EXEC_RE } from "./inlineExecSpan.js";
import type { Phase } from "./Phase.js";
import { entryWriteScope, oneLinePath, phasePromptPath } from "./paths.js";
import type { PendingEntry } from "./PendingSchema.js";
import { spawnProcessTree, terminateProcessTree } from "./processTree.js";
import { thrownMessage } from "./thrown.js";

const PLACEHOLDER_RE = /\{\{([A-Z][A-Z0-9_]*)\}\}/g;

/**
 * Output cap for one inline-exec span. `spawn` has no `maxBuffer` (unlike
 * `execFile`), so the cap is enforced by hand: overrun kills the child and
 * rejects rather than truncating silently.
 */
const INLINE_EXEC_MAX_BUFFER = 4 * 1024 * 1024;

/**
 * The four causally-distinct ways a tick produces no usable commit:
 *
 *  - `gate-revert`      a commit was made and a gate reverted it,
 *  - `clean-exit`       the agent exited cleanly with no usable commit —
 *                       none at all, or a span whose diff against its base
 *                       is empty — and what that meant is the chain's
 *                       reading of the recorded final message, never an
 *                       engine label,
 *  - `platform-preempt` the agent process failed for non-work reasons
 *                       (rate-limit, auth, dispatcher-killed, timeout) —
 *                       NOT a defect in the work,
 *  - `render-refused`   the tick refused before invocation — the prompt
 *                       itself never resolved, or a pre-invocation hook
 *                       threw — so the agent was never invoked at all.
 *
 * The taxonomy's one home, and a runtime value rather than a type alone so a
 * prompt or a chain names the modes from the engine instead of from a copy
 * that an engine rename would strand. `tipMoved` and `declined` sit beside
 * these four and are never folded in: neither is a cause they classify.
 */
export const NO_COMMIT_MODES = [
  "gate-revert",
  "clean-exit",
  "platform-preempt",
  "render-refused",
] as const;

/**
 * One member of {@link NO_COMMIT_MODES}, derived from it so the two cannot
 * disagree. The discriminant of {@link PriorAttempt} and the value carried on
 * `TickOutcome.noCommit`; exactly one per no-commit tick.
 */
export type NoCommitMode = (typeof NO_COMMIT_MODES)[number];

/**
 * Every mode a {@link PriorAttempt} record can carry: the four
 * {@link NO_COMMIT_MODES}, spread in rather than respelled, plus the two
 * siblings that classify no cause at all — `tip-moved`, whose span was
 * discarded before any gate ran, and `not-shipped`, whose commit landed and
 * was then declined by the chain. The roster's one home: whatever decodes a
 * record off disk, enumerates the modes for a prompt, or asserts a builder
 * minted one reads this rather than keeping a list of its own.
 *
 * Tied to the union in both directions, so neither side can grow alone: the
 * `satisfies` here refuses a mode no variant carries, and {@link modeLines}
 * — the switch the renderer is exhaustive over — refuses a variant this
 * roster does not name.
 */
export const PRIOR_ATTEMPT_MODES = [
  ...NO_COMMIT_MODES,
  "tip-moved",
  "not-shipped",
] as const satisfies readonly PriorAttempt["mode"][];

/**
 * One member of {@link PRIOR_ATTEMPT_MODES}, derived from it so the two
 * cannot disagree — the discriminant of {@link PriorAttempt}.
 */
export type PriorAttemptMode = (typeof PRIOR_ATTEMPT_MODES)[number];

/**
 * Whether an untrusted value names a mode on {@link PRIOR_ATTEMPT_MODES} —
 * the acceptance a persisted record is decoded by (`src/priorAttempts.ts`),
 * so the modes the engine mints and the modes it will read back again are
 * one set rather than two that drift.
 */
export function isPriorAttemptMode(value: unknown): value is PriorAttemptMode {
  return (PRIOR_ATTEMPT_MODES as readonly unknown[]).includes(value);
}

/**
 * Which keyspace a persisted record's key belongs to: `"entry"` for a fanout
 * entry's tag slug, `"phase"` for a singleton phase's name. The key's own
 * text cannot say — a stem the queue no longer carries is a retired tag in
 * one keyspace and a live phase in the other — so every record states it,
 * and the wave that clears stale entry-keyed records reads this rather than
 * guessing from the filename (spec/loop.md "No false signal").
 */
export type PriorAttemptKeyspace = "entry" | "phase";

/**
 * What every {@link PriorAttempt} record carries whatever mode tagged it:
 * where the record is keyed, the identity it was keyed under, the entry
 * declaration it was written against, and the world it was written in. Each
 * variant below extends this and declares only the facts its own mode holds,
 * so a fact the envelope gains is gained by all six at once rather than by
 * six edits that have to agree.
 */
export interface PriorAttemptEnvelope {
  /**
   * Which keyspace this record's key lives in (spec/loop.md "No false
   * signal") — stamped by the writer, never derived from the key's text.
   */
  key: PriorAttemptKeyspace;
  /**
   * The identity this record was written under — the entry tag slug
   * (fanout) or the phase name as the chain spells it (singleton), stamped
   * by the writer from the same ref that chose the file's path.
   * `TickContext.priorAttempts` keys by {@link key} and this together —
   * `entry:<tag slug>`, `phase:<phase name>` — rather than by the filename
   * stem, so a phase whose name `slugify` rewrites still finds its own
   * record under the name it already holds, and a phase and a tag that slug
   * alike stay two records. The stem stays slugged, under its keyspace's own
   * directory; only the map key is the written identity.
   */
  keyedAs: string;
  /**
   * The entry **as declared** when this record was written — its slug and a
   * hash of the declaration its queue file carried for it (`entryDeclaredKey`,
   * `src/entryKey.ts`), stamped by the writer from the same ref that chose the
   * file's path. Entry-keyed records only: a singleton phase has no
   * declaration to hash, and a record whose `key` says `entry` and carries
   * none reads as absent (`PriorAttemptStore` (`src/priorAttempts.ts`)) rather
   * than as a stale slot standing against the entry a queue holds now.
   *
   * What a standing per-entry refusal keys on (`spec/harness.md`, *The
   * phases*): {@link headSha} says which world the attempt was made in, this
   * says which declaration it was made against. A producer's rewrite is a new
   * key and lifts the refusal; a commit that only moves the tip leaves it
   * standing.
   */
  declaredAs?: string;
  /** Trunk tip when this record was written (spec/loop.md "Every record is anchored"). */
  headSha: string;
  /** ISO timestamp alongside {@link headSha}. */
  at: string;
  /**
   * The invocation that wrote this record — the identity its own tick's
   * verdict carries (`TickVerdict.tickId`, `src/tickVerdict.ts`),
   * stamped by the writer (spec/loop.md "Every record is anchored").
   *
   * The anchor's other half answers a different question from
   * {@link headSha}: the tip names the trunk the slot was cut from, and a
   * refilled wave runs the code it started on, so a reader asking whether a
   * refusal came from *its own run's* engine compares this rather than the
   * tip. The verdict history carries the same id, which is what lets a
   * reader join a record to the run that wrote it instead of pairing the two
   * by tip and timestamp.
   *
   * Optional, as the verdict's own `tickId` is for this identity: a record a
   * pre-stamp engine wrote still decodes, and a `PriorAttemptStore`
   * constructed without an identity (a chain's own, a helper's) writes a
   * record that names none rather than inventing one.
   */
  tickId?: string;
}

/**
 * A prior attempt that committed and was then REVERTED by a gate
 * (`afterCommit` or `afterMerge`).
 */
export interface GateRevertAttempt extends PriorAttemptEnvelope {
  mode: "gate-revert";
  /** Which gate phase reverted the prior commit. */
  when: "afterCommit" | "afterMerge";
  /** Failing gate's stable `name`. */
  gate: string;
  /** Gate's one-line verdict (`GateResult.message`). */
  message: string;
  /**
   * The gate's own chain-authored discriminant (`GateResult.verdict`),
   * copied verbatim beside {@link message} and interpreted no further
   * (spec/chain.md "What a gate returns"). A retry keying on *why* the gate
   * refused reads this rather than pattern-matching the prose above.
   */
  verdict?: string;
  /** Gate's full captured output (`GateResult.details`), bounded. */
  details?: string;
  /**
   * `git show --stat` digest of the span the reverted work added, bounded —
   * every commit between the tip it landed onto and the tip it reached, never
   * that tip's own diff. Over a span the tip already held whole the span added
   * no commit, and this says so in words rather than naming the commit another
   * writer left standing there.
   */
  diffStat: string;
  /**
   * The gate's own `GateResult.failingFiles` (`./Gate.js`), copied verbatim:
   * the repo-relative paths the gate attributed the failure to, absent when
   * it named none. The engine derives nothing from it — a span's edits can
   * red a file they never touched, so disjointness from the footprint proves
   * nothing (spec/chain.md "What a gate returns").
   */
  failingFiles?: string[];
  /**
   * The gate's own `GateResult.blamesSpan` (`./Gate.js`), copied verbatim:
   * present and `false` when the gate declared this failure not the reverted
   * span's. The record then carries no blame on the entry, and neither does
   * the tick's stage failure (spec/loop.md "Prior-outcome feedback to the
   * retrying tick"). Absent is the ordinary revert — the gate attributed
   * nothing, and the span is the suspect. Declared by the gate, never
   * inferred by the engine.
   */
  blamesSpan?: false;
}

/**
 * The agent exited cleanly and left no usable commit — none at all, or a
 * span whose diff against its base is empty. No gate ran, and no reason is
 * recorded: a refused constraint, a deliberate park, or simply nothing to do
 * are one chain's readings of one chain's prompt, never an engine label
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). The engine
 * records the facts it holds — that the exit was clean and produced nothing
 * usable, the span it produced nothing across, and the
 * tail of what the agent last said — and leaves the reading to whoever
 * reads {@link finalMessage}.
 */
export interface CleanExitAttempt extends PriorAttemptEnvelope {
  mode: "clean-exit";
  /**
   * The tail of the agent's own final message, bounded — lifted from the
   * transcript by the adapter's `extractFinalMessage` (`src/claudeCode.ts`) and
   * quoted verbatim. Whatever the exit meant, the agent said it here; the
   * engine neither names nor paraphrases it.
   */
  finalMessage: string;
  /**
   * The tip the attempt's worktree branch started from — the base its span
   * would have been picked from had the span carried anything.
   */
  spanBase: string;
  /**
   * The worktree HEAD the agent left. Equal to {@link spanBase} when the
   * agent committed nothing at all; ahead of it when the agent committed and
   * the span's cumulative diff against the base came out empty. The pair is
   * what tells those two exits apart — the engine states which happened and
   * never labels why — and, in the second case, what makes the span's
   * commits reachable in the shared object store until gc, since an empty
   * span dies with its worktree rather than reaching the merge stage.
   */
  spanHead: string;
}

/**
 * The agent process failed for non-work reasons (rate-limit, auth, per-tick
 * timeout, dispatcher-killed). Explicitly NOT a defect in the prior
 * attempt's work — its reasoning is not discredited; the retry resumes the
 * work rather than treating the cut-off as a wall.
 */
export interface PlatformPreemptAttempt extends PriorAttemptEnvelope {
  mode: "platform-preempt";
  /** The non-work failure class, bounded. */
  failureClass: string;
  /**
   * How the agent process ended — its exit code, or on POSIX the signal
   * that ended it ({@link AgentEnding}). The retry reads the wall it hit as
   * the host stated it, rather than a sentinel code standing in for a kill
   * (`spec/loop.md`, *The no-commit taxonomy*).
   *
   * Absent exactly when the attempt reached no ending at all — the spawn
   * failed, or the abort fired before it. The render says so in those words
   * instead of filling the field.
   */
  ending?: AgentEnding;
}

/**
 * The tick aborted before the agent was invoked. Two writers reach this
 * record: one or more inline-exec spans in the prompt did not resolve, or a
 * pre-invocation hook — `shouldRun` or `promptArgs` (`spec/chain.md`, *What a
 * hook receives*) — threw. Distinct from `clean-exit` (the agent ran and
 * committed nothing) and from `platform-preempt` (the agent process itself
 * failed): under either writer the agent never ran at all, so a chain's
 * `handoff` can tell "could not see" from "chose not to act".
 */
export interface RenderRefusedAttempt extends PriorAttemptEnvelope {
  mode: "render-refused";
  /**
   * What refused, bounded: every failing span's command text and stderr, or
   * the hook that threw and what it said. One field for both writers — the
   * retrying tick reads the text, and the two have no error type in common.
   */
  failures: string;
}

/**
 * The agent's span was discarded because the base its private `flume/**` branch
 * started from is no longer an ancestor of the HEAD it left — something reset or
 * rewrote that base out from under the one legitimate writer — so the dispatcher
 * soft-reset the span away on that branch before any gate ran. Not a
 * {@link NoCommitMode}: the agent's work was not at fault. A sibling fact beside
 * the four `NoCommitMode` variants, not a fifth member of that type — `mode`
 * here is its own literal, `"tip-moved"`, never assigned to a
 * `NoCommitMode`-typed field.
 *
 * That ancestry leg is this record's only writer. A wave that refuses to
 * cherry-pick because another process holds a live claim on the tip reports
 * `tipMoved` as a tick fact (`TickVerdict.tipMoved`) and writes no record here:
 * it discarded nothing, and the refused entry's commit is still on its own
 * worktree branch.
 */
export interface TipMovedAttempt extends PriorAttemptEnvelope {
  mode: "tip-moved";
  /** The base the agent's branch was recorded at, which the observed HEAD no longer descends from. */
  expectedTip: string;
  /**
   * The observed HEAD itself — never its parent, which would read the agent's
   * own top commit as the intruder and leave it undiscoverable.
   */
  observedTip: string;
}

/**
 * The commit landed on trunk and passed every gate, and the chain's own
 * `shipped` predicate then did not ship it (`spec/pending.md`, *Ship
 * detection trusts the agent's own account*) — it returned `false`, or it
 * threw, and {@link threw} says which. The commit stays, the entry stays
 * pending. A sibling fact beside the four {@link NoCommitMode} variants,
 * exactly like {@link TipMovedAttempt} — a tick that committed is not a
 * no-commit tick at all, and the cause here is the chain's verdict rather
 * than any failure the four modes classify.
 *
 * **No reason vocabulary.** The engine records that the chain said no, never
 * why: a park, a partial, a deliberate hand-off are one chain's words for
 * one chain's workflow (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*). The facts carried are the ones the engine itself holds — the
 * merged sha, what that commit touched, and whether the predicate ran to a
 * verdict at all.
 */
export interface NotShippedAttempt extends PriorAttemptEnvelope {
  mode: "not-shipped";
  /** The cherry-picked commit on trunk the predicate declined — still reachable, so the next tick can read it. */
  mergedSha: string;
  /**
   * What a `shipped` predicate the engine could not read did instead of
   * answering — a throw's own message, or the engine's sentence naming the
   * tags it would not remove (`spec/chain.md`, *What a hook receives*: a
   * throw is not an answer),
   * bounded like every other captured text on a record. Absent when the
   * predicate deliberately named nothing, so the retrying tick and every
   * `shouldRun` reading `TickContext.priorAttempts` tells a declined ship
   * from a broken predicate instead of collapsing the two into one record —
   * the same split `TickResult`'s merge outcome already reports for the tick
   * that wrote this. Not a reason: it is the engine's own account of a
   * predicate that never reached a verdict, never the chain's words for
   * declining one.
   */
  threw?: string;
  /**
   * Paths that commit touched, bounded (see {@link omittedPaths}) — the same
   * list the predicate itself was handed on `ShipContext.touchedPaths`.
   */
  touchedPaths: string[];
  /** How many further paths the commit touched beyond {@link touchedPaths}'s bound. Absent when the list is whole. */
  omittedPaths?: number;
}

/**
 * A prior attempt that left the queue unchanged, for one entry (fanout,
 * keyed by tag) or phase (singleton, keyed by phase name) — a mode-tagged
 * union, exactly one variant. The dispatcher persists this to disk when a
 * tick yields nothing the queue could consume — no usable commit, or (the
 * {@link NotShippedAttempt} leg) a commit the chain declined to count as
 * shipped — and reads it back on the next tick: the carry is cross-process by
 * construction (each tick is a fresh process; there is no in-memory
 * handoff). Bounded by construction: a digest, not a transcript.
 */
export type PriorAttempt =
  | GateRevertAttempt
  | CleanExitAttempt
  | PlatformPreemptAttempt
  | RenderRefusedAttempt
  | TipMovedAttempt
  | NotShippedAttempt;

/**
 * Inputs to `renderPrompt`. The dispatcher loads `template` once per tick
 * through {@link readPhaseTemplate}; `args` and `cwd` come from the per-tick
 * `TickContext` and the phase's `promptArgs` builder.
 */
export interface RenderOptions {
  phase: Phase;
  /**
   * The prompt template's bytes, as {@link readPhaseTemplate} loaded them for
   * this tick. Bytes rather than a path because the load is the tick's, made
   * once beside the chain resolution and reused for every slot: a render that
   * took an address would re-read the file per slot, and a refilled slot would
   * be handed a template the process's own code never matched.
   */
  template: string;
  /** Working directory for inline-exec evaluation. */
  cwd: string;
  /**
   * Resolved flume state root. Auto-injected as the reserved `{{FLUME_DIR}}`
   * substitution key, so any prompt can reference state-relative paths
   * (`{{FLUME_DIR}}/plan/pending/`) with no `promptArgs` boilerplate. A
   * chain-supplied `FLUME_DIR` in `args` does not override it — the resolved
   * root is authoritative.
   */
  flumeDir: string;
  /** Substitution map. */
  args: Record<string, string>;
  /**
   * A prior no-commit attempt for this entry/phase (any {@link NoCommitMode},
   * or a `tip-moved`/`not-shipped` sibling), read from disk by the dispatcher.
   * Injected as the dispatcher-owned `<prior-attempt>` block. Omitted on a
   * first attempt — the block is then absent entirely.
   */
  priorAttempt?: PriorAttempt;
  /**
   * Pending entry assigned to this tick (fanout phases only), read from the
   * same `TickContext` the dispatcher already threads through. When present,
   * the `<harness>` block states the *effective* fence — the entry's and its
   * steps' `files` ∪ `phase.entryChannelPaths` — as what the write guard
   * (`runAfterCommitGates`, `src/tickAttempt.ts`) actually enforces on this
   * tick, naming `phase.writablePaths` separately as the outer ceiling.
   * Absent (singleton ticks, or a fanout tick with no assignment) renders the
   * unscoped block — exact byte shape pinned by tests/Prompt.test.ts's
   * "byte-identical to the collapsed rendering that predates the effective
   * fence" case.
   */
  assignedEntry?: PendingEntry;
  /**
   * `assignedEntry`'s steps, as the listing the slot pulled from held them
   * (`ShipContext.steps`, `src/Phase.ts`). The effective fence is the whole
   * session's footprint — the entry's files and its steps' together
   * (`spec/pending.md`, *The queue is a forest*) — and this is the listing
   * `declaredPaths` reads them from, the same value the dispatcher configures
   * the write guard with, so the fence rendered here is the fence enforced.
   * Travels with `assignedEntry`: absent, the block states a fence narrower
   * than the guard's by exactly the steps it did not see. Empty for an entry
   * no producer decomposed, which every queue of flat entries is.
   */
  assignedSteps?: readonly PendingEntry[];
  /**
   * The grace this render's own teardown escalates on: milliseconds between
   * the SIGTERM an inline-exec span past its output cap is signalled with and
   * the SIGKILL that follows, as the caller's chain declared it
   * (`supervisorPolicy.killGraceMs`, `src/Phase.ts`). Omitted takes the
   * engine's own `DEFAULT_KILL_GRACE_MS` (`src/processTree.ts`), which is
   * the fold `terminateProcessTree` already makes — so a caller with no
   * chain in hand states nothing rather than respelling the default.
   *
   * A number, not the chain: both of the engine's own call sites hold the
   * resolved value already (`Dispatcher.agentKillGraceMs`,
   * `AttemptContext.bounds`), and a render that resolved a `supervisorPolicy`
   * for itself would be a second resolution of a chain the tick has loaded
   * once (spec/loop.md, *One tick is one fresh process*).
   */
  killGraceMs?: number;
}

/**
 * A phase's declared prompt file could not be read — nothing at the address,
 * a directory standing where the file belongs, a permission denial. Raised by
 * {@link readPhaseTemplate} in place of the `fs` error it wrapped, so every
 * caller classifies this wall off a type rather than off an errno's prose
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * Deliberately not a {@link RenderRefusal}: that class ends one slot of a wave
 * and its siblings carry on, where this load is the whole tick's, made once
 * beside the chain load and before any worktree is provisioned. A phase whose
 * prompt will not read has nothing to render for any slot, so the refusal is
 * the tick's — reported as `TickOutcome.promptUnreadable` (`src/Dispatcher.ts`)
 * and classified mount-dead by `tickExitCode` (`src/cliVerdict.ts`), which is
 * what `flume render` already answers the same input with.
 */
export class PromptTemplateUnreadableError extends Error {
  /** `Phase.promptPath` exactly as the chain declared it. */
  readonly promptPath: string;
  /** What that address resolved to against the chain's config directory. */
  readonly resolvedPath: string;

  constructor(promptPath: string, resolvedPath: string, cause: unknown) {
    super(
      `declared prompt file could not be read: ${resolvedPath} ` +
        `(promptPath: ${promptPath}) — ` +
        (thrownMessage(cause)),
      { cause },
    );
    this.name = "PromptTemplateUnreadableError";
    this.promptPath = promptPath;
    this.resolvedPath = resolvedPath;
  }
}

/**
 * Load a phase's prompt template: the bytes at `phase.promptPath` resolved
 * against the chain's config directory (`phasePromptPath`, `src/paths.ts`).
 *
 * One call per tick, made where the chain is loaded, and its result is what
 * every slot of that tick renders with — so the words an agent is handed and
 * the code that filled them are one version, and a template edited on trunk
 * after the process started reaches no slot of the tick, a refilled one
 * included (spec/loop.md, *One tick is one fresh process*).
 *
 * A file that cannot be read raises {@link PromptTemplateUnreadableError}
 * here, before any worktree is provisioned: a phase whose prompt is missing
 * has nothing to render for any slot, and the refusal is the whole tick's
 * rather than one slot's.
 */
export async function readPhaseTemplate(
  configDir: string,
  promptPath: string,
): Promise<string> {
  const resolvedPath = phasePromptPath(configDir, promptPath);
  try {
    return await readFile(toNamespacedPath(resolvedPath), "utf8");
  } catch (cause) {
    throw new PromptTemplateUnreadableError(promptPath, resolvedPath, cause);
  }
}

/**
 * Render a phase's prompt for one tick from the template bytes it was handed
 * ({@link readPhaseTemplate}): substitute `{{KEY}}`
 * placeholders from `args` — noting where the values of the keys the phase
 * declared in {@link Phase.promptDataKeys} landed — evaluate every
 * `` !`cmd` `` inline-exec span in `cwd` that reads none of those bytes,
 * prepend the optional `<prior-attempt>` block, then prepend the
 * `<harness>` block describing writable paths and gates. Returns the
 * fully-rendered prompt ready to feed an Agent. Block order in the result:
 * `<harness>` first, then `<prior-attempt>` (if any), then the task body —
 * what is enforced, then what failed last time, then the work.
 */
export async function renderPrompt(opts: RenderOptions): Promise<string> {
  const raw = opts.template;
  // FLUME_DIR is reserved and dispatcher-authoritative: merge it last so a
  // chain-supplied arg of the same name cannot shadow the resolved root.
  const args = { ...opts.args, FLUME_DIR: opts.flumeDir };
  const withArgs = substitutePlaceholders(
    raw,
    args,
    opts.phase.promptDataKeys,
  );
  const withExec = await evaluateInlineExec(
    withArgs,
    opts.cwd,
    opts.killGraceMs,
  );
  const withPrior = prependPriorAttemptBlock(opts.priorAttempt, withExec);
  return prependHarnessBlock(
    opts.phase,
    opts.assignedEntry,
    opts.assignedSteps ?? [],
    withPrior,
  );
}

// ---------- transformations ----------

/**
 * The render's own refusal: a stage of {@link renderPrompt} that could not
 * resolve what the prompt asked for, thrown before the agent is invoked. The
 * tick's name for the whole class is `render-refused` ({@link NO_COMMIT_MODES})
 * — a render that does not resolve is one outcome whatever refused it, so the
 * attempt ends its own slot with a persisted record while its siblings carry
 * on, and it never tears the tick down (spec/prompt.md, *The render
 * pipeline*). The base exists so the catch that classifies it names a class
 * rather than a roster of stages: a stage that gains a refusal extends this
 * and is classified without the catch being touched.
 *
 * {@link RenderRefusal.signature} is the wall this refusal keys on — the
 * stable identity of what would not resolve, never what it printed, so the
 * same wall hit twice counts twice for the repeated-failure backstop
 * (spec/loop.md, *Repeated identical failures — quarantine, then abort*).
 * That backstop is also what a config defect answers to: a template no arg
 * can fill refuses identically for every entry, which is a repeated failure
 * rather than a class of its own. `message` carries the full picture, for a
 * caller that only logs it.
 */
export abstract class RenderRefusal extends Error {
  abstract readonly signature: string;
}

/**
 * Thrown by stage 1 when the prompt names a `{{KEY}}` the merged `promptArgs`
 * map — the phase's, plus the reserved `FLUME_DIR` — has no entry for. The
 * render aborts before any span is evaluated and the agent is never invoked,
 * so no prompt is ever sent carrying an unsubstituted placeholder and no
 * substituted marker stands in for a value that never came
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * `missing` names every such key, sorted — the whole set in one refusal
 * rather than the first found, so a chain fixes its args once.
 */
export class MissingPlaceholderRenderError extends RenderRefusal {
  readonly missing: readonly string[];
  readonly signature: string;

  constructor(missing: readonly string[]) {
    super(`prompt references missing args: ${missing.join(", ")}`);
    this.name = "MissingPlaceholderRenderError";
    this.missing = missing;
    // The keys that would not resolve, never the prompt text around them: two
    // templates missing the same key are one wall.
    this.signature = `missing args: ${missing.join(", ")}`;
  }
}

/**
 * A half-open `[start, end)` slice of stage 1's output that one declared data
 * value occupies — content the phase did not author
 * ({@link Phase.promptDataKeys}), at the offsets it landed on.
 *
 * The fence is stated over offsets rather than over the values themselves
 * because **half a span is not a span**: a value carrying a bare `` !` `` the
 * template closes, or a bare backtick closing a span the template opened,
 * becomes an executable span only once stage 1 has set the two halves side by
 * side — which is after every per-value edit can see it. A region keeps the
 * whole straddle in view, and costs the value nothing: no byte of it is
 * rewritten on the way to the agent (spec/prompt.md, *The render pipeline*).
 */
interface DataRegion {
  readonly start: number;
  readonly end: number;
}

/** Stage 1's output, with the regions its declared data values occupy. */
interface SubstitutedTemplate {
  readonly text: string;
  readonly dataRegions: readonly DataRegion[];
}

/**
 * Stage 1: every `{{KEY}}` replaced by its arg, and the span of the output
 * each declared data key's value took. Built by walking the template rather
 * than through `String.replace` because the offsets are the point — nothing
 * downstream can recover them from the finished text, since the engine
 * neither delimits nor marks what it substituted.
 */
function substitutePlaceholders(
  raw: string,
  args: Record<string, string>,
  dataKeys: readonly string[] | undefined,
): SubstitutedTemplate {
  const missing = new Set<string>();
  for (const [, key] of raw.matchAll(PLACEHOLDER_RE)) {
    if (!(key! in args)) missing.add(key!);
  }
  if (missing.size > 0) {
    throw new MissingPlaceholderRenderError([...missing].sort());
  }

  const declared = new Set(dataKeys ?? []);
  const dataRegions: DataRegion[] = [];
  let text = "";
  let cursor = 0;
  for (const m of raw.matchAll(PLACEHOLDER_RE)) {
    const value = args[m[1]!]!;
    text += raw.slice(cursor, m.index!);
    // An empty value contributes no byte, so it fences nothing: a zero-width
    // region would read as a region and stop a span the template wrote alone.
    if (declared.has(m[1]!) && value.length > 0) {
      dataRegions.push({ start: text.length, end: text.length + value.length });
    }
    text += value;
    cursor = m.index! + m[0].length;
  }
  return { text: text + raw.slice(cursor), dataRegions };
}

/**
 * The single character a declared data value contributes to stage 2's scan
 * ({@link dataShadowedScan}). U+0000 carries no grammar: it is neither a
 * backtick nor a `!`, and it is not whitespace a `!` could reach a backtick
 * across, so no match can be opened, closed, or extended by it.
 */
const DATA_SHADOW = "\0";

/**
 * Stage 1's output with every declared data region collapsed to one
 * {@link DATA_SHADOW}, and the map back to the offsets it collapsed.
 */
interface ShadowedScan {
  /** The text stage 2 matches over. */
  readonly text: string;
  /** The offset in stage 1's output that `offset` in {@link text} names. */
  rawOffset(offset: number): number;
  /**
   * Whether `[start, end)` of {@link text} reads a collapsed region — the
   * whole of what stage 2 asks of stage 1's regions, and the reason the match
   * is tested rather than its command alone: a span whose opener came from the
   * value is the value running, whichever side of it the command text sits on.
   * The range is half-open, so adjacency is not a read — a span ending exactly
   * where a data value begins commands none of it.
   */
  readsData(start: number, end: number): boolean;
}

/**
 * Collapse what the declared data values contributed, so stage 2 matches over
 * a text only the template's own bytes can shape.
 *
 * Stage 2 cannot match over stage 1's output and sort the straddles out
 * afterwards, because a match is consumed where it is found: a value's
 * unclosed backtick ends a match at the *next* backtick in the text, which can
 * be the opener of a span the template authored alone — and `matchAll` never
 * offers that span, so dropping the straddle leaves it rendered as text,
 * neither evaluated nor refused. Collapsed, a value's bytes reach the scan's
 * grammar not at all: which spans match is a fact about the template, and each
 * one is evaluated or refuses the render (spec/prompt.md, *The render
 * pipeline*).
 *
 * One character rather than none, because a region that vanished would join
 * the bytes on either side of it into a span neither side wrote. Nothing is
 * rewritten for the agent: the scan is a scratch text, and every match is
 * spliced back into stage 1's own bytes through {@link ShadowedScan.rawOffset}.
 */
function dataShadowedScan(
  raw: string,
  dataRegions: readonly DataRegion[],
): ShadowedScan {
  // Stage 1 reports its regions in template order, so they arrive ascending
  // and disjoint and one pass over them is enough.
  const segments: { scan: number; raw: number }[] = [{ scan: 0, raw: 0 }];
  const shadows: number[] = [];
  let text = "";
  let cursor = 0;
  for (const region of dataRegions) {
    text += raw.slice(cursor, region.start);
    shadows.push(text.length);
    text += DATA_SHADOW;
    cursor = region.end;
    segments.push({ scan: text.length, raw: cursor });
  }
  text += raw.slice(cursor);

  return {
    text,
    rawOffset(offset) {
      let segment = segments[0]!;
      for (const candidate of segments) {
        if (candidate.scan > offset) break;
        segment = candidate;
      }
      return segment.raw + (offset - segment.scan);
    },
    readsData(start, end) {
      return shadows.some((at) => start <= at && at < end);
    },
  };
}

/** One inline-exec span that failed to resolve — its command text and stderr. */
export interface InlineExecFailure {
  cmd: string;
  stderr: string;
}

/**
 * Thrown by {@link evaluateInlineExec} when at least one inline-exec span
 * cannot be resolved (non-zero exit, spawn failure, `sh` not found, cap
 * overrun): the render aborts and the agent is never invoked. `message` names
 * every failing span's command text and stderr, so a caller that just logs
 * `.message` (rather than reading `.failures`) still surfaces the full
 * picture. The sibling refusal stage 1 raises is
 * {@link MissingPlaceholderRenderError}; both are {@link RenderRefusal}, which
 * is the class the tick classifies on.
 */
export class InlineExecRenderError extends RenderRefusal {
  readonly failures: InlineExecFailure[];
  readonly signature: string;

  constructor(failures: InlineExecFailure[]) {
    super(
      [
        `prompt render aborted: ${failures.length} inline-exec span(s) failed to resolve`,
        ...failures.map((f) => `  cmd: ${f.cmd}\n  stderr: ${f.stderr}`),
      ].join("\n"),
    );
    this.name = "InlineExecRenderError";
    this.failures = failures;
    // The commands that would not resolve, never what they printed: the same
    // span failing twice with two different stderrs is one wall, and the
    // stderr is on `message` either way.
    this.signature = failures.map((f) => f.cmd).join("; ");
  }
}

type InlineExecOutcome =
  | { ok: true; match: string; replacement: string }
  | { ok: false; match: string; cmd: string; stderr: string };

async function evaluateInlineExec(
  substituted: SubstitutedTemplate,
  cwd: string,
  killGraceMs: number | undefined,
): Promise<string> {
  const raw = substituted.text;
  // Matched over the shadowed scan, never over stage 1's own output: what a
  // declared value carries cannot decide which spans the template gets
  // (`dataShadowedScan`).
  //
  // Collect all matches first so we can run them in parallel — minus every
  // span that reads a declared data value, which is left standing as the text
  // it already is. Skipped, never rewritten: the command text is what the
  // prompt exists to show the agent, and a span that never runs cannot refuse
  // the render either (spec/prompt.md, *The render pipeline*).
  const scan = dataShadowedScan(raw, substituted.dataRegions);
  const matches = [...scan.text.matchAll(INLINE_EXEC_RE)].filter(
    (m) => !scan.readsData(m.index!, m.index! + m[0].length),
  );
  if (matches.length === 0) return raw;

  const results: InlineExecOutcome[] = await Promise.all(
    matches.map(async (m): Promise<InlineExecOutcome> => {
      const cmd = m[1]!.trim();
      try {
        const { stdout } = await runInlineExec(cmd, cwd, killGraceMs);
        return { ok: true, match: m[0], replacement: stdout.trimEnd() };
      } catch (err) {
        const e = err as { stdout?: string; stderr?: string; message: string };
        return { ok: false, match: m[0], cmd, stderr: e.stderr ?? e.message };
      }
    }),
  );

  // Loud or nothing: any unresolved span aborts the whole render before the
  // agent is invoked — no substituted marker standing in for output that never
  // came.
  const failures = results.filter((r): r is Extract<InlineExecOutcome, { ok: false }> => !r.ok);
  if (failures.length > 0) {
    throw new InlineExecRenderError(
      failures.map((f) => ({ cmd: f.cmd, stderr: f.stderr })),
    );
  }

  // Replace by walking the original string with computed offsets — multiple
  // matches with the same text would otherwise alias on naive String.replace.
  // A match that reads no region holds no shadow, so its scan offsets map back
  // to a run of stage 1's own bytes of the same length.
  let out = "";
  let cursor = 0;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]!;
    const start = scan.rawOffset(m.index!);
    out += raw.slice(cursor, start) + (results[i] as Extract<InlineExecOutcome, { ok: true }>).replacement;
    cursor = start + m[0].length;
  }
  out += raw.slice(cursor);
  return out;
}

/**
 * Evaluate one inline-exec command: spawn `sh` with no command argv and write
 * `cmd` to its stdin as UTF-8, then close it. Measured
 * (`.claude/rules/platform-facts.md`, "MSYS2 corrupts non-ASCII in argv; use
 * stdin"): `["-c", cmd]` corrupts any non-ASCII byte on win32 under MSYS2's
 * re-parsing of the Windows command line — stdin transport does not. `sh`
 * consumes stdin, so a span whose command itself reads stdin sees EOF; no span
 * in this repo's prompts does.
 *
 * The span leads a process group of its own ({@link spawnProcessTree}),
 * because `sh` forks the command it reads rather than becoming it: at the
 * output cap below the teardown has to reach what `sh` spawned, not `sh`
 * alone.
 *
 * `killGraceMs` is the window that teardown gives the tree before it
 * escalates — the render's share of the one grace a chain declares for every
 * process tree the engine tears down (`RenderOptions.killGraceMs`).
 */
function runInlineExec(
  cmd: string,
  cwd: string,
  killGraceMs: number | undefined,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawnProcessTree("sh", [], {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let decided = false;
    let capOverrun: Error | undefined;

    // The cap overrun takes the span's whole tree down and then waits for the
    // `sh` it signalled to exit, so the render never returns while a process
    // it signalled is still alive holding the tick's cwd open; the wait is
    // bounded by that teardown's own SIGKILL escalation, on the grace the
    // caller declared for it ({@link RenderOptions.killGraceMs}). The
    // refusal settles on `exit` and not on `close`: `close` needs every
    // writer on the pipes to
    // let go of them, and the writer `sh` forked outlives a signal that
    // reaches `sh` alone — which is every signal on a host with no process
    // group to reach past it ({@link terminateProcessTree}) — so a
    // `close`-settled refusal is one a surviving writer can withhold forever
    // (`.claude/rules/engineering.md`, *Loud or nothing*). The stream
    // listeners stay attached past `decided` (discarding what they read) so
    // the pipes keep draining and the dying child cannot block on a full one.
    //
    // A crossing decided *after* `sh` has exited is the other order, and it
    // has no `exit` left to settle on: `sh` backgrounds its writer and
    // returns, and the writer floods a pipe its reaped parent no longer
    // holds. The teardown reports that state rather than leaving it to be
    // inferred — it refuses a reaped child's group, whose pid the host is
    // free to re-hand ({@link terminateProcessTree}) — so the refusal
    // settles here, on the decision itself, and the span reaches the caller
    // as a failure in either order.
    //
    // The writer is then out of reach, and this is the one path where the
    // render returns over a live process the span started: a declared
    // degradation, bounded by the refusal immediately above it. Nothing of
    // the span's output is substituted and the render aborts whole
    // (`.claude/rules/engineering.md`, *Loud or nothing*), so what survives
    // is a stray writer on a pipe no one reads, never a prompt built over
    // output that never resolved.
    const abortAtCap = (err: Error): void => {
      if (decided) return;
      decided = true;
      capOverrun = err;
      if (
        !terminateProcessTree(
          child,
          killGraceMs !== undefined ? { graceMs: killGraceMs } : {},
        )
      ) {
        reject(err);
      }
    };

    const capture =
      (target: "stdout" | "stderr") => (chunk: Buffer): void => {
        if (decided) return;
        const prior = target === "stdout" ? stdout : stderr;
        const next = Buffer.concat([prior, chunk]);
        if (next.length > INLINE_EXEC_MAX_BUFFER) {
          abortAtCap(
            new Error(
              `inline-exec output exceeded ${INLINE_EXEC_MAX_BUFFER} bytes: ${cmd}`,
            ),
          );
          return;
        }
        if (target === "stdout") stdout = next;
        else stderr = next;
      };

    child.stdout.on("data", capture("stdout"));
    child.stderr.on("data", capture("stderr"));
    // A spawn failure is the one case with no child to wait for — the process
    // never started, so `error` settles on its own.
    child.on("error", (err) => {
      if (decided) return;
      decided = true;
      reject(err);
    });
    // The cap's refusal point, per the comment above: `sh` is gone, whatever
    // else still holds the pipes open.
    child.on("exit", () => {
      if (capOverrun) reject(capOverrun);
    });
    child.on("close", (code) => {
      if (decided) return;
      decided = true;
      if (code === 0) {
        resolve({
          stdout: stdout.toString("utf8"),
          stderr: stderr.toString("utf8"),
        });
      } else {
        reject(
          Object.assign(new Error(`sh exited ${code}`), {
            stdout: stdout.toString("utf8"),
            stderr: stderr.toString("utf8"),
          }),
        );
      }
    });

    child.stdin.end(cmd, "utf8");
  });
}

function prependHarnessBlock(
  phase: Phase,
  assignedEntry: PendingEntry | undefined,
  /** {@link RenderOptions}'s own — the listing the fence's steps are read from. */
  assignedSteps: readonly PendingEntry[],
  body: string,
): string {
  const gateLines = phase.gates
    .map((g) => `  - ${g.name} (${g.when})` + (g.command ? `: ${g.command}` : ""))
    .join("\n");

  // Scoped-or-not is decided once, in `src/paths.ts` — the same call the
  // dispatcher makes to configure `writablePathsGate`, so the fence this
  // block renders and the fence that guard enforces are one value.
  const entryScope = entryWriteScope(phase, assignedEntry, assignedSteps);

  const harness = [
    `<harness>`,
    `Phase: ${phase.name}`,
    `Concurrency: ${phase.concurrency}`,
    ...(entryScope
      ? effectiveFenceLines(phase, entryScope)
      : unscopedFenceLines(phase)),
    `Gates (run automatically after your commit):`,
    gateLines || "  (none)",
    `</harness>`,
    "",
  ].join("\n");

  return harness + body;
}

/**
 * Unscoped rendering. Byte shape pinned by tests/Prompt.test.ts's
 * "byte-identical to the collapsed rendering that predates the effective
 * fence" case.
 */
function unscopedFenceLines(phase: Phase): string[] {
  const pathLines = phase.writablePaths.map((p) => `  - ${p}`).join("\n");
  return [
    `Writable paths (anything else you modify will revert the commit):`,
    pathLines,
  ];
}

/**
 * Scoped rendering: states the fence the write guard actually enforces on this
 * tick — the entry's and its steps' `files` ∪ `phase.entryChannelPaths` —
 * separately from `phase.writablePaths`, the outer ceiling both this fence and
 * the guard's ceiling check must clear. `fence` arrives already derived from
 * `entryWriteScope` (`src/paths.ts`); this function renders it and derives
 * nothing, so it cannot state a scope the guard does not enforce.
 */
function effectiveFenceLines(phase: Phase, fence: string[]): string[] {
  const ceilingLines = phase.writablePaths.map((p) => `  - ${p}`).join("\n");

  return [
    `Effective fence (your commit may touch exactly these; anything else reverts the commit whole):`,
    fence.map((p) => `  - ${p}`).join("\n") || "  (none)",
    `Outer ceiling (also enforced, independently of the fence above — a path must clear both):`,
    ceilingLines,
  ];
}

function indentBlock(s: string): string {
  const trimmed = s.replace(/\s+$/, "");
  if (trimmed.length === 0) return "  (none)";
  return trimmed
    .split("\n")
    .map((l) => `  ${l}`)
    .join("\n");
}

/**
 * Prepend the dispatcher-owned `<prior-attempt>` block. Mirrors
 * `prependHarnessBlock`: structural, not authored — there is no `{{token}}`
 * for it in the prompt file. Absent (identity transform) on a first attempt,
 * so the slot carries no false signal. When present it tells the retrying
 * tick exactly which {@link PriorAttempt} variant the prior attempt hit,
 * rendered distinctly per variant so the agent reads what actually happened
 * — a reverted commit, a clean exit that produced nothing, a platform
 * cut-off that is explicitly NOT its predecessor's fault, or a commit that
 * landed and the chain declined — rather than blindly reconstructing a wall
 * that may not exist.
 */
function prependPriorAttemptBlock(
  prior: PriorAttempt | undefined,
  body: string,
): string {
  if (!prior) return body;

  const block = [
    `<prior-attempt>`,
    ...priorAttemptLines(prior),
    `</prior-attempt>`,
    "",
  ].join("\n");

  return block + body;
}

/**
 * The `<prior-attempt>` block body: the mode-specific lines, then the
 * anchor. Two jobs, so two sites — the anchor is the envelope's
 * ({@link PriorAttemptEnvelope}), carried by every variant whatever mode
 * tagged it (spec/loop.md "Every record is anchored"), so it renders once
 * here. Only a variant that anchored itself differently from the envelope
 * would move it into {@link modeLines}, beside the lines that do vary.
 */
function priorAttemptLines(prior: PriorAttempt): string[] {
  return [
    ...modeLines(prior),
    // The writing invocation rides the same line as the tip and the
    // timestamp, because it is the same question asked a third way: which
    // run left this. Omitted rather than spelled empty when the record names
    // none — a record a pre-stamp engine wrote, or one a store with no
    // identity produced — so the sentence never offers the retrying agent an
    // invocation to compare against that nothing holds.
    `Recorded ${prior.at}, trunk tip ${prior.headSha}` +
      (prior.tickId === undefined ? "." : `, tick ${prior.tickId}.`),
  ];
}

/**
 * The mode-specific body of the `<prior-attempt>` block. Exhaustive over the
 * union, and over {@link PRIOR_ATTEMPT_MODES} with it.
 */
function modeLines(prior: PriorAttempt): string[] {
  // The roster's other half of the tie (see {@link PRIOR_ATTEMPT_MODES}): the
  // switch below is exhaustive over the union, and this statement is what
  // makes that exhaustiveness the roster's too — a seventh variant whose mode
  // PRIOR_ATTEMPT_MODES does not name fails here, rather than reading back off
  // disk as no-prior with its write/read seam unjudged.
  prior.mode satisfies PriorAttemptMode;
  switch (prior.mode) {
    case "gate-revert":
      return [
        `A previous attempt at this work committed and was REVERTED by a gate.`,
        // The gate's own attribution decides what the agent is told to do
        // about the revert, and nothing else does (spec/loop.md
        // "Prior-outcome feedback to the retrying tick"): a gate that
        // declared the failure not the span's leaves a record with no blame
        // on the entry, so the block states the revert and stops. Telling a
        // disowned retry to change its approach would be the engine
        // inventing the blame the gate withheld.
        ...(prior.blamesSpan === false
          ? [
              `The gate DISOWNED the blame: it declared this failure not the`,
              `reverted span's. The revert happened, and nothing about the`,
              `reverted work is discredited by it — do not treat this as a`,
              `wall in the task. Read what the gate did say below.`,
            ]
          : [
              `Read the failure below and change your approach — do not blindly`,
              `reconstruct the reverted change.`,
            ]),
        `Reverted at: ${prior.when}`,
        `Failing gate: ${prior.gate}`,
        // `message` and `verdict` are two statements the gate made, not one
        // read two ways, so each is labelled by the field that holds it: the
        // gate's prose and the chain-authored discriminant a retry keys on
        // stay tellable apart in the rendered block. One label over both
        // would be right only where the gate makes one statement, which the
        // two fields say it does not.
        `Gate message: ${prior.message}`,
        ...(prior.verdict === undefined
          ? []
          : [`Gate verdict: ${prior.verdict}`]),
        // A gate that named no file and one that named an empty list said
        // the same thing, and a lead over `(none)` would read as a third.
        ...(prior.failingFiles && prior.failingFiles.length > 0
          ? [
              `Files the gate blamed:`,
              // One blamed path is one line, whatever bytes it carries
              // (`oneLinePath`, `src/paths.ts`): a gate can blame a path git
              // reported, and the block's reader counts its lines.
              indentBlock(prior.failingFiles.map(oneLinePath).join("\n")),
            ]
          : []),
        `Gate details:`,
        indentBlock(prior.details ?? ""),
        `Reverted change digest (git show --stat):`,
        indentBlock(prior.diffStat),
      ];
    case "clean-exit":
      return [
        `A previous attempt at this work exited cleanly and committed`,
        `nothing usable. No gate ran. The harness records that it exited and`,
        `what it last said, never what the exit meant — read the message`,
        `below and this chain's own rules before redoing anything, rather`,
        `than assuming a wall that may not exist.`,
        // The two shas say which of the mode's two exits happened, and
        // nothing about why either did: an unmoved head is an attempt that
        // never committed, a moved one an attempt whose commits changed
        // nothing against the base and so were never picked.
        prior.spanHead === prior.spanBase
          ? `Span: ${prior.spanBase}, unmoved — the attempt committed nothing.`
          : `Span: ${prior.spanBase}..${prior.spanHead} — the attempt did ` +
            `commit, and the span's diff against its base was empty, so it ` +
            `never reached the merge stage. Those commits are still ` +
            `reachable; read them before redoing the work.`,
        `Prior attempt's final message (tail, verbatim):`,
        indentBlock(prior.finalMessage),
      ];
    case "platform-preempt":
      return [
        `A previous attempt was cut short by a PLATFORM failure — NOT a`,
        `defect in the work. The prior reasoning is not discredited; do not`,
        `treat this as a wall in the task. Resume the work. No commit, no gate.`,
        // The ending as the host stated it, or the absence said out loud:
        // a retry reading a blank cannot tell "the process died this way"
        // from "nothing reported how it died".
        prior.ending === undefined
          ? `How the agent process ended: not reported — the attempt never ` +
            `reached an ending (the spawn itself failed, or the abort fired ` +
            `before it).`
          : `How the agent process ended: the process ` +
            `${agentEndingWords(prior.ending)}.`,
        `Failure class (not your fault):`,
        indentBlock(prior.failureClass),
      ];
    case "render-refused":
      return [
        `A previous attempt refused BEFORE the agent was invoked, so the`,
        `agent NEVER ran. This is not the agent's own clean exit and not a`,
        `platform failure: something the tick needed in order to invoke —`,
        `the prompt itself, or a pre-invocation hook — did not resolve. The`,
        `record below is the whole of what refused; read it and fix that,`,
        `rather than a wall in the task.`,
        `What refused:`,
        indentBlock(prior.failures),
      ];
    case "tip-moved":
      return [
        `A previous attempt's commit was DISCARDED because the base its`,
        `branch started from was rewritten out from under it — NOT a defect`,
        `in the work. The prior reasoning is not discredited; do not treat`,
        `this as a wall in the task. Resume the work against the current`,
        `tip. No commit, no gate.`,
        `Recorded base: ${prior.expectedTip}`,
        `Observed HEAD: ${prior.observedTip}`,
      ];
    case "not-shipped":
      return [
        `A previous attempt at this work COMMITTED and passed every gate,`,
        `and this chain's own \`shipped\` predicate then did not ship it: the`,
        `commit is on trunk, the work is still queued. The commit is still`,
        `reachable; do not reproduce what it already landed.`,
        ...(prior.threw === undefined
          ? [
              `The predicate NAMED NO TAG — a deliberate decline. The`,
              `harness records that the chain said no, never why — read the`,
              `landed change below and the chain's own rules for what`,
              `"shipped" means here before redoing anything.`,
            ]
          : [
              `The predicate BROKE rather than answering — it threw, or it`,
              `named tags this span cannot ship — so the chain never reached`,
              `a verdict. This is a broken \`shipped\` hook, NOT a deliberate`,
              `decline. Nothing about the landed work is discredited by it.`,
              `What the predicate did:`,
              indentBlock(prior.threw),
            ]),
        `Landed commit: ${prior.mergedSha}`,
        `Paths it touched:`,
        indentBlock(touchedPathsBlock(prior)),
      ];
  }
}

/**
 * The `not-shipped` record's path list as block text — one path per line,
 * with the writer's own elision count stated rather than the truncated list
 * passing for the whole footprint.
 */
function touchedPathsBlock(prior: NotShippedAttempt): string {
  const lines =
    prior.touchedPaths.length > 0
      ? prior.touchedPaths.map(oneLinePath)
      : ["(none)"];
  if (prior.omittedPaths !== undefined && prior.omittedPaths > 0) {
    lines.push(`…and ${prior.omittedPaths} more path(s)`);
  }
  return lines.join("\n");
}
