/**
 * gateDeadline — the wall clock a gate invocation is held to, armed by every
 * child the engine runs on that gate's behalf: the scope one invocation
 * opens, and the bound a spawn inside it takes.
 *
 * The bound is **ambient rather than threaded** because the children are not
 * all the engine's own to name. A gate's declared command is
 * (`shellGate`, `src/builtinGates.ts`), and so is every git invocation a gate
 * drives through the API; but a shipped runner's tool spawn
 * (`captureRun`, `harness/toolRun.ts`) and the provisioning a base run lays
 * down (`setupWorktree`, `src/setupWorktree.ts`) reach the same doors from
 * code the engine never sees a call site of. One scope at the gate boundary
 * covers all of them, and a door added later inherits the bound instead of
 * having to remember it (`.claude/rules/engineering.md`, *The fix lands at
 * the mechanism*).
 *
 * **What the deadline reached does is lose the gate, not the spawn.** The
 * refusal rejects the gate invocation itself, so a gate that catches its
 * command's failure — which every gate that reports a non-zero exit as a
 * verdict does — cannot absorb the engine's own refusal and report a verdict
 * over a child that was killed (`.claude/rules/engineering.md`, *Loud or
 * nothing*). The gate then fails exactly the way a gate that threw does
 * (`runGate`, `src/gateRun.ts`).
 *
 * **And the deadline bounds the gate invocation, not the child it was armed
 * over.** `execFile` resolves on `close`, which needs every writer on the
 * captured pipes to let go of them, and a grandchild holding the inherited
 * stdout outlives a signal addressed to the child alone — so an arming
 * dropped at its own child's `exit`, or a refusal that waited for one, is a
 * bound a surviving writer could withhold forever
 * (`.claude/rules/engineering.md`, *Loud or nothing*). An arming therefore
 * outlives the child it watches and is dropped only when the gate rules
 * ({@link GateDeadline.disarm}), and the refusal settles at the deadline
 * itself: a gate that has not settled by then loses there, whether the child
 * it signalled has exited, never exits, or exited inside the deadline while a
 * reparented writer kept the pipe open — the case the deadline was declared
 * for.
 *
 * So the bound a gate running several children in sequence pays is the
 * deadline measured from its *first* spawn, not a fresh one per child.
 *
 * **The cost, stated rather than left looking accidental.** The gate can lose
 * while the child it just signalled is still alive in the directory the gate
 * ran in, so whatever tears that directory down next may be removing a tree
 * a live process still holds. Nothing downstream waits on that child; what
 * bounds it is the SIGKILL the same teardown armed
 * ({@link terminateProcessTree}), the disposition the sibling teardown at an
 * inline-exec span's output cap already ships (`src/Prompt.ts`), on the one
 * mechanism both reach (`.claude/rules/engineering.md`, *The fix lands at the
 * mechanism*). The alternative is the hang above, and a bound a writer can
 * withhold is not a bound.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { PromiseWithChild } from "node:child_process";

import {
  DEFAULT_KILL_GRACE_MS,
  terminateProcessTree,
  type SignalReach,
} from "./processTree.ts";

/**
 * How far the termination of a gate's child reaches: the child itself.
 *
 * `execFile` is what every spawn door here starts its child through, and node
 * composes that spawn's options itself — `detached` among the ones it does
 * not forward — so the child sits in the engine's own process group and there
 * is no group of its own to signal. A grandchild the gate's command spawned
 * is reparented and survives, which is the narrower reach stated rather than
 * assumed (`.claude/rules/engineering.md`, *Loud or nothing*): the deadline's
 * job is that the gate fails loudly at the stated millisecond, and reaching a
 * grandchild would take a capturing door this package does not have.
 */
const GATE_CHILD_REACH: SignalReach = "child";

/**
 * What a chain declared about its gate invocations — the deadline each is
 * held to, and the grace the child whose spawn armed a reached one gets
 * before the SIGKILL.
 *
 * Both optional and read independently: an absent `timeoutMs` is **no cap**,
 * which is the shape `AgentBounds` (`src/tickAttempt.ts`) already takes for
 * the per-invocation one, and an absent grace is
 * {@link DEFAULT_KILL_GRACE_MS}.
 */
export interface GateBounds {
  timeoutMs?: number;
  killGraceMs?: number;
}

/**
 * The refusal a reached deadline raises, naming the deadline and the command
 * whose spawn armed it.
 *
 * The command is the line the engine spawned, so an operator reading a gate
 * row knows which of a gate's children the clock was started by — a gate runs
 * more than one, and "the gate timed out" names none of them. What the
 * sentence claims is the gate's state, not the child's: the child may have
 * exited inside the deadline and left the gate draining a pipe it no longer
 * owns, which is a breach exactly as a child that never exits is.
 */
function deadlineRefusal(
  command: string,
  timeoutMs: number,
  graceMs: number,
): Error {
  return new Error(
    `this gate had not settled ${timeoutMs}ms after the engine started ` +
      `\`${command}\` for it, which is the gate deadline this chain ` +
      `declares (supervisorPolicy.gateTimeoutMs). That child was signalled ` +
      `SIGTERM and is SIGKILLed ${graceMs}ms later if it is still there, ` +
      `and the gate fails here rather than waiting on an exit, or on ` +
      `output, that may never arrive.`,
  );
}

/**
 * One gate invocation's deadline: the timers its children arm, and the
 * refusal the first of them to fire loses the invocation with.
 *
 * The refusal is held as a rejected promise rather than a flag a caller polls
 * — the point of the deadline is that nothing downstream has to remember to
 * look (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
class GateDeadline {
  /** Armed deadlines, one per child started under this gate, dropped when the gate rules. */
  private readonly armed = new Set<NodeJS.Timeout>();
  private breach: ((err: Error) => void) | undefined;
  /** Rejects with {@link deadlineRefusal} when an arming of this gate reaches the deadline. */
  readonly breached: Promise<never>;
  private readonly timeoutMs: number;
  private readonly graceMs: number;

  constructor(timeoutMs: number, graceMs: number) {
    this.timeoutMs = timeoutMs;
    this.graceMs = graceMs;
    this.breached = new Promise<never>((_resolve, reject) => {
      this.breach = reject;
    });
  }

  /**
   * Arm this gate's deadline over `spawned`'s child and hand the spawn back
   * unchanged, so the caller still reads whatever the child wrote.
   *
   * The arming outlives that child, per the header: only {@link disarm}
   * drops it, so a child that finished inside the deadline still has the gate
   * losing at the declared millisecond when the invocation is still draining
   * a pipe a reparented writer holds open.
   */
  bound<T>(spawned: PromiseWithChild<T>, command: string): PromiseWithChild<T> {
    const { child } = spawned;
    const deadline = setTimeout(() => {
      this.armed.delete(deadline);
      // The teardown refuses a child node has already reported gone, reading
      // `exitCode` and `signalCode` off the child rather than probing a pid
      // the host is free to re-hand (`.claude/rules/platform-facts.md`, *A
      // reaped pid returns to the host's allocation pool*), so an arming
      // that outlives its child escalates over nothing: the hazard is held
      // at the teardown, and no cancel here re-derives it
      // (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
      // Its boolean is nothing this caller reads — the refusal is the
      // deadline's own and settles on no event a child owns.
      terminateProcessTree(child, {
        graceMs: this.graceMs,
        reach: GATE_CHILD_REACH,
      });
      this.breach?.(deadlineRefusal(command, this.timeoutMs, this.graceMs));
    }, this.timeoutMs);
    this.armed.add(deadline);
    return spawned;
  }

  /** Drop every armed deadline — the gate has ruled, so none of them is still its. */
  disarm(): void {
    for (const timer of this.armed) clearTimeout(timer);
    this.armed.clear();
  }
}

/**
 * The deadline in flight, or none. One store, read by every spawn door rather
 * than passed down through the call chains that reach them.
 */
const inFlight = new AsyncLocalStorage<GateDeadline>();

/**
 * Run `gate` under `bounds`, so every child a spawn door starts inside it
 * arms the declared deadline — and the invocation loses at the first of those
 * deadlines it has not settled by.
 *
 * A chain declaring no deadline runs `gate` with no store entered at all, so
 * {@link underGateDeadline} finds nothing and every spawn is byte-identical
 * to one made outside a gate. No engine default stands in: a tick runs
 * without a cap, so a cap is the chain's to declare
 * (`.claude/rules/engine-boundary.md`, *Surface, not prescription*).
 *
 * The invocation's own promise keeps a rejection handler of its own: the race
 * reads whichever settles first, and the loser's failure — the spawn the
 * SIGTERM broke, most often — is a rejection nothing else would ever read
 * (`.claude/rules/platform-facts.md`, *vitest's JSON reporter can claim
 * success over a non-zero exit*).
 */
export function withGateDeadline<T>(
  bounds: GateBounds,
  gate: () => Promise<T>,
): Promise<T> {
  const { timeoutMs } = bounds;
  if (timeoutMs === undefined) return gate();
  const deadline = new GateDeadline(
    timeoutMs,
    bounds.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
  );
  return inFlight.run(deadline, async () => {
    const ran = gate();
    void ran.catch(() => {});
    try {
      return await Promise.race([ran, deadline.breached]);
    } finally {
      deadline.disarm();
    }
  });
}

/**
 * `spawned` under whatever deadline the gate invocation around it declared,
 * or `spawned` itself where there is no gate in flight and where the chain
 * declared no deadline — the two cases a spawn door cannot tell apart and
 * does not need to.
 *
 * `command` is the line the engine spawned, for the refusal to name.
 */
export function underGateDeadline<T>(
  spawned: PromiseWithChild<T>,
  command: string,
): PromiseWithChild<T> {
  return inFlight.getStore()?.bound(spawned, command) ?? spawned;
}
