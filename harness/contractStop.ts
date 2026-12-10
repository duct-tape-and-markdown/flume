/**
 * The run's end after a contract-touching ship (`spec/loop.md`, *One tick is
 * one fresh process*) — the stop flag build's ship consult leaves on disk
 * when the span it is answering for is shipping a marked entry.
 *
 * A `flume loop` supervisor stays resident at its launch version while its
 * tick children re-read HEAD on every spawn, so a commit changing a contract
 * the two share is unsafe to absorb mid-run. The stop flag is the documented
 * operational answer, and this is that answer on existing surface: the same
 * file `flume stop` writes, read by the supervisor at the same
 * between-children boundary it re-reads the baton, so the in-flight tick and
 * the merge it is in the middle of complete untouched. The next `loop`
 * refuses over the flag until an operator removes it, which is the relaunch
 * the rule asks for.
 *
 * **The write fires at the ship consult, not at the wave's end.** What the
 * stop protects is every process still running against the contract the
 * commit just changed — the resident supervisor and each sibling child
 * alike — and a fanout wave refills a freed slot from the live queue,
 * mid-wave, reading the flag off disk as it goes (`refillRead`,
 * `src/waveTick.ts`). So the boundary the write has to beat is the wave's own
 * refill: a write that waited for the result the wave reports at its end
 * would fire after every refill it exists to stop had already been handed the
 * changed contract, and a wave that keeps finding pickable work can outlast
 * many merges. The `shipped` consult (`src/Phase.ts`) is the only per-span
 * one the engine makes and it fires inside the merge, which is why the write
 * needs no engine surface of its own.
 *
 * **Keyed on the mark the producer declared, never on the shape of the
 * commit.** The field is the package's own entry extension
 * ({@link CONTRACT_TOUCHING_FIELD}), read off the entries this span is
 * actually shipping — the work entry and any of its steps — so what ends the
 * run is what plan said about the change rather than something inferred from
 * the paths it touched (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*). A span that put its work down ships nothing and so stops
 * nothing: the tags the consult is answering with are what the mark is read
 * against, never the mark on its own.
 *
 * **The consult answers on the candidate, so the flag can outrun the ship.**
 * `shipped` is asked over the candidate, and the fast-forward that puts that
 * candidate on trunk comes after it (`carryOntoCandidate`,
 * `src/mergeSpan.ts`). That move can refuse — the checkout holds uncommitted
 * work, or trunk moved under the cut — and the candidate is then dropped with
 * everything written into it, the span shipping only if a later carry takes.
 * So the flag can stand over a span that never ships, with its entry still
 * queued. That over-stop is the accepted direction (`spec/harness.md`, *The
 * default `handoff`*): the cost of a flag with nothing behind it is one
 * relaunch, where waiting for the landing would hand the changed contract to
 * every refill in between. The proceeding path is bounded by the refusal
 * above (`.claude/rules/engineering.md`, *Loud or nothing*) — the next `loop`
 * refuses over the flag, so the operator meets the stop and clears it rather
 * than inheriting a flag nothing reads.
 *
 * **It is the package's floor, and no declaration displaces it.** A consumer
 * declares its own `handoff` and its own gates; `shipped` is the package's,
 * built by the chain factory (`chain.ts`), so the one consult that has to end
 * the run is the one a declaration cannot replace. Nothing about declaring a
 * handoff is a request to opt out of the package's own entry extension.
 *
 * The write is unguarded on purpose: a stop that failed silently is the
 * livelock this exists to prevent, wearing a green tick
 * (`.claude/rules/engineering.md`, *Loud or nothing*), and the directory
 * written to is the state root the merge is already landing under, so a
 * throw here is something an operator needs to see. Both halves of that
 * refusal are pinned — a denied flag path throws out of the consult instead
 * of answering its tags (`tests/harnessChain.test.ts`), and the merge reports
 * the throw with the span on the trunk and the entry still queued
 * (`consultShipped`, `src/waveMerge.ts`, `tests/DispatcherChain.test.ts`).
 */

import { writeFileSync } from "node:fs";

import { namespacedJoin, stopFlagPath } from "../src/paths.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";

import { CONTRACT_TOUCHING_FIELD } from "./entryExtension.ts";

/**
 * End the run when this span shipped an entry the plan marked
 * contract-touching.
 *
 * @param flumeDir The state root this chain was loaded against, absolute —
 * the same root `flume stop` and the supervisor address the flag under.
 * @param shippable Everything this span could ship: the entry it was handed
 * and that entry's steps, as `ShipContext` reports them.
 * @param shipped The tags the ship consult is about to answer with, which is
 * the subset of `shippable` that is leaving the queue.
 */
export function stopAfterContractTouchingShip(
  flumeDir: string,
  shippable: readonly PendingEntry[],
  shipped: readonly string[],
): void {
  const marked = shippable.some(
    (entry) =>
      shipped.includes(entry.tag) &&
      entry[CONTRACT_TOUCHING_FIELD] === true,
  );
  if (!marked) return;
  writeFileSync(namespacedJoin(stopFlagPath(flumeDir)), "");
}
