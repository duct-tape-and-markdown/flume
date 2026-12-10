/**
 * Build's refill policy (`spec/harness.md`, *The phases*) — the package's
 * one voice at a wave's refill boundary (`spec/worktrees.md`, *A refill asks
 * the chain*): an operator's record outranks the next build entry, so a wave
 * stops pulling once one lands on trunk while it runs.
 *
 * **One policy, read at both boundaries the engine offers.** The handoff
 * withholds build while an inbox record stands on the tip, whichever phase
 * just ran (`inboxPending`, `harness/records.ts`), which holds the *next*
 * wave behind the drain. This holds the *running* wave: the entries already in flight
 * settle, merge and are recorded exactly as they would have been, and the
 * wave pulls nothing further. Without it the record waits for the whole
 * queue — every entry a wave with free slots goes on pulling — rather than
 * for the longest entry already in flight.
 *
 * **Keyed on the inbox queue and nothing else.** Build's own notes and the
 * friction channel are written by the very ticks a wave is running, so a
 * predicate reading either would close every wave at its first ship; they
 * drain after the wave as before. The queue is read as the drain reads it —
 * the record extension, direct children only (`inboxGlob`,
 * `harness/layout.ts`) — so a `.gitkeep` holding the directory in a tree
 * cannot close a wave the drain would then report nothing to route.
 *
 * **Pure over the context, and composing no path of its own.** The gained
 * span and the state root's offset both arrive on the `RefillContext`
 * already in git's alphabet, which is the alphabet the glob is in; the
 * engine resolved them before the call, so nothing here runs git, reads disk
 * or folds a separator (`.claude/rules/engine-boundary.md`, *Surface, not
 * prescription*: a hook receives facts, never re-derives them).
 *
 * Whether the policy is declared at all belongs to the chain factory, which
 * holds the slice set it stands or falls with (`chain.ts`).
 */

import type { RefillContext } from "../src/Phase.ts";
import { matchesAny } from "../src/paths.ts";

import { inboxGlob } from "./layout.ts";

/**
 * Whether a wave goes on pulling: `false` once the span trunk gained since
 * the wave opened names a record under the inbox queue.
 *
 * A span that *deleted* one names nothing here — the gained set is what the
 * tip holds and the base did not — so the drain that routes the record and
 * takes its file lifts this by draining, and a wave opened after it pulls
 * the queue the drain left.
 *
 * Refuses a context reporting no state root offset rather than reading it as
 * an empty queue: the offset is absent only for a state root outside the
 * repository, where the inbox is a path no commit can hold and this policy
 * has nothing to read (`.claude/rules/engineering.md`, *Loud or nothing*).
 * The engine closes the wave's refills on the throw and logs it, which is
 * the same answer a record standing would have given.
 */
export function drainFirstRefill(ctx: RefillContext): boolean {
  const stateRoot = ctx.stateRootRel;
  if (stateRoot === undefined) {
    throw new Error(
      `the refill read at ${ctx.tipSha} reports no state root offset, so ` +
        `the state root sits outside the repository and the inbox queue is ` +
        `a path no commit holds (spec/harness.md, Committed-path discipline)`,
    );
  }
  const glob = inboxGlob(stateRoot);
  return !ctx.gainedPaths.some((path) => matchesAny(path, [glob]));
}
