# The stop write left the handoff; `spec/harness.md` still places it there

`THE-MARKS-STOP-WRITE-FIRES-AT-THE-SHIP-NOT-AT-THE-WAVES-END` moved the
contract-touching stop flag from the default handoff to build's per-span ship
consult. Verified on the tree: `harness/contractStop.ts` holds the write,
`harness/chain.ts:442` calls `stopAfterContractTouchingShip` per span, and
`harness/handoff.ts` carries neither `stopAfterContractTouchingShip` nor
`beneathTheFloor` — `resolveHandoff` hands a declared handoff straight back.

`spec/harness.md`, *The default `handoff`*, still says the opposite in two
sentences:

- "writes exactly one thing: the stop flag, after a shipped entry marked
  contract-touching, so the next run starts on the contract it changed";
- "Two things are the package's floor, beneath any consumer's declared
  `handoff`: that refusal, and the stop write after a contract-touching ship."

Both are false today. The handoff writes nothing, and one of the two floors is
build's `shipped`, which no declaration replaces. Outside both autonomous
fences — plan may not write `spec/`, build may not either — so it is yours.

## What the section would say instead

1. The handoff's one write is gone: it reads facts and wakes phases, and the
   refusal is its whole floor.
2. The stop write is the ship consult's, keyed on the mark of **anything the
   span ships** — the work entry or a step. Wider than the old read on
   purpose: `TickResult.entries` carried one outcome per selected entry, so a
   marked step shipping alone never stopped the run. Pinned by "a marked step
   shipping on its own writes the stop flag" (`tests/harnessChain.test.ts`).
3. The floor sentence names two homes rather than one: the refusal beneath a
   declared `handoff`, and the stop write at `shipped`, which a consumer's
   declaration does not reach.

## The consequence the move carries, and whether the section states it

`consultShipped` (`src/waveMerge.ts:1431`) catches a throw out of the
predicate and reads the span as declined: the commit stays on trunk, the entry
stays queued, and the warning names the throw. So a **failed stop write
re-queues an entry whose work landed**, where the same failure raised out of
the handoff ended the tick. Loud at both ends and declared at the site, so
*Loud or nothing* holds and the floor holds — the cost is one wasted build
tick that finds the work already shipped and clean-exits.

The engine is not implicated: the predicate seam answers an unreadable
`shipped` exactly as it answers a decline, and says which it was
(`spec/chain.md`, *What a hook receives*). The open call is whether the
harness section states this consequence or leaves it to the code.

**Recommendation:** rewrite the three points above and add one sentence for
the consequence. A reader of *The default `handoff`* is working out what the
package writes and when; "the stop write is `shipped`'s, and a write that
fails re-queues the span rather than ending the tick" is the half they cannot
derive from the section as written.

`docs/MIGRATING-0.19.md` states the two floors too, as 0.19's shape. A
migration guide names retired surface on purpose; left standing as history.
