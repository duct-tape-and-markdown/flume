/**
 * Running one gate — the single place a declared {@link Gate}'s `run` is
 * called, for every gate-run site in the engine.
 *
 * The attempt's afterCommit loop (`src/tickAttempt.ts`) and the span carry's
 * afterMerge loop (`src/mergeSpan.ts`) call through here rather than pasting
 * their own guard, so what a throwing gate becomes, and what a gate's checkout is
 * reclaimed by, is spelled once (`.claude/rules/engineering.md`, *The fix
 * lands at the mechanism*).
 */

import type {
  BatchGateContext,
  Gate,
  GateContext,
  GateResult,
} from "./Gate.js";
import { withGateDeadline, type GateBounds } from "./gateDeadline.js";
import type { Logger } from "./log.js";
import { startTiming, type TickVerdictTiming } from "./tickVerdict.js";
import { throwFacts } from "./thrown.js";
import { withGateCheckouts, type WorktreeContext } from "./worktrees.js";

/**
 * What a gate run needs from whoever is running it: the worktree context its
 * checkouts are scoped by, the deadline the invocation is held to, and the
 * logger a throw is narrated to.
 */
export interface GateRunScope {
  readonly worktreeCtx: WorktreeContext;
  /**
   * What the tick's chain declared about this gate invocation — the deadline
   * it is held to, armed by every child the engine runs on the gate's behalf
   * (`Chain.supervisorPolicy.gateTimeoutMs`, `src/Phase.ts`).
   * Stated by every caller rather than optional on this type: a leg that
   * omitted it would run a chain's declared deadline over nothing and read
   * as compliant.
   */
  readonly gateBounds: GateBounds;
  readonly log: Logger;
}

/**
 * What one gate run reports back: the gate's verdict, and how long taking it
 * cost the tick.
 */
interface TimedGateResult {
  /** The gate's own result — a returned verdict, or the failure a throw became. */
  readonly result: GateResult;
  /**
   * Elapsed milliseconds on the engine's own clock ({@link startTiming}), the
   * number the caller's {@link TickVerdictTiming} row carries. Measured here
   * because here is the one place a gate's `run` is called: a throw is timed
   * exactly as a return is, and no gate loop spells the clock for itself
   * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
   */
  readonly ms: number;
}

/**
 * **A gate that throws is a gate that failed** (spec/chain.md "What a gate
 * returns"): the throw is recorded as `{ ok: false, message: <the error's
 * message>, details: <its stack> }` and the tick continues into exactly the
 * bookkeeping a returned refusal gets — verdict written, merge reverted or
 * refused. A gate's exception is a fact about the gate, never a reason to
 * lose the tick's facts or to strand a merge behind the crash marker
 * (spec/loop.md "Crash equals stop").
 *
 * The stack rides as `details` because that is the field a returned refusal
 * carries its full output in — so the retry prompt and the prior-attempt
 * record show the frame that raised, not one line of message. A throw with
 * no stack — a non-`Error` value, or an `Error` whose `stack` was stripped —
 * records **no** `details` rather than a second copy of `message`: a
 * duplicated line reads as evidence while carrying none
 * (`.claude/rules/engineering.md` "Derived state is computed, never restated
 * beside its source").
 *
 * It is also the one place a chain's declared **gate deadline** is opened
 * over (`src/gateDeadline.ts`): every child the engine spawns while this
 * invocation is in flight — the gate's own command, a shipped runner's tool
 * spawn, the git a gate drives through the API — arms it, and the invocation
 * loses at the first of those armings to fire, with a refusal naming the
 * deadline and the command whose spawn armed it. What the deadline bounds is
 * this call, not that child. That refusal arrives here as a throw, so a
 * timed-out gate is recorded as the failure above rather than needing a
 * verdict field of its own. The scope is inside the reclamation below, so a
 * deadline reached mid-checkout still unwinds through it.
 *
 * It is also the one **reclamation** point for what a gate checked out:
 * `withGateCheckouts` (`src/worktrees.ts`) scopes the invocation, and any
 * detached tree the gate asked the API for (`api.git.checkoutAt`) is
 * removed when this call unwinds — returned verdict and throw alike, so a
 * differential gate that crashed mid-run cannot leak the tree it was
 * reading (spec/chain.md "What a gate receives"). The scope takes the same
 * `worktreeCtx` every other worktree call site the caller makes reads, so
 * where a gate's checkout lands — the declared base, and no level minted
 * beneath it — is the placement the startup sweep goes on to read, never a
 * second composition of it.
 */
export async function runGate(
  gate: Gate,
  ctx: GateContext | BatchGateContext,
  scope: GateRunScope,
): Promise<TimedGateResult> {
  const elapsed = startTiming();
  try {
    const result = await withGateCheckouts(scope.worktreeCtx, () =>
      withGateDeadline(scope.gateBounds, () => invoke(gate, ctx)),
    );
    return { result, ms: elapsed() };
  } catch (err) {
    const { message, stack } = throwFacts(err);
    scope.log.warn(
      `[flume] gate '${gate.name}' threw: ${message}; recorded as that gate's failure`,
    );
    return {
      result: { ok: false, message, ...(stack ? { details: stack } : {}) },
      ms: elapsed(),
    };
  }
}

/**
 * The gate's `run`, against the context shape it declared it reads.
 *
 * "Only a gate that declares `batches: true` is ever handed one"
 * (spec/chain.md, *What a gate receives*) is the `Gate` union's claim, and
 * this is where the claim is kept: a caller that batched a merge over a gate
 * that reads one span is refused here rather than shipping a verdict the
 * gate took over the last pick's facts. The throw lands in {@link runGate}'s
 * own catch and is recorded as that gate's failure, so the merge reverts
 * loudly (`.claude/rules/engineering.md`, *Loud or nothing*) — a caller bug
 * costs a reverted span, never a false green.
 */
function invoke(
  gate: Gate,
  ctx: GateContext | BatchGateContext,
): Promise<GateResult> {
  if (ctx.batch === undefined) return gate.run(ctx);
  if (gate.batches === true) return gate.run(ctx);
  throw new Error(
    `gate '${gate.name}' was handed a batch of ${ctx.batch.length} spans ` +
      `without declaring batches: true; a gate written for one span would ` +
      `read the batch's facts as one entry's`,
  );
}
