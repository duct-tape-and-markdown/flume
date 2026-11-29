# The mark's stop write moved to build's ship consult

Landed: `harness/contractStop.ts` holds the write, `harness/chain.ts`'s
`shipped` calls it per span, and `harness/handoff.ts` lost both
`stopAfterContractTouchingShip` and `beneathTheFloor` — so `resolveHandoff`
now hands a declared handoff straight back, unwrapped.

Wider than the old read, deliberately: the predicate keys on the mark of
anything the span ships, the work entry or a step. `TickResult.entries`
carried one outcome per selected entry, so a marked step shipping alone
never stopped the run. Pinned by "a marked step shipping on its own writes
the stop flag" (`tests/harnessChain.test.ts`).

One behavior change that came with the move: `consultShipped`
(`src/waveMerge.ts`) catches a throw from the predicate and reads the span as
declined — the commit stays on trunk, the entry stays queued, the warning
names the throw. A failed stop write therefore re-queues an entry whose work
landed, where the same failure in the handoff ended the tick. Still loud and
named, never silent, so the floor holds; noted because it is the price of the
deadline and plan may want it said somewhere.

`spec/harness.md`, *The default `handoff`*, still places the write at the
handoff in two sentences — "writes exactly one thing: the stop flag, after a
shipped entry marked contract-touching", and "Two things are the package's
floor, beneath any consumer's declared `handoff`: that refusal, and the stop
write after a contract-touching ship". Both are now false: one floor is
build's `shipped`, which no declaration replaces, and the handoff writes
nothing. The human's to move — outside build's fence.

`docs/MIGRATING-0.19.md` states the two floors too, as 0.19's shape; left
standing as history rather than rewritten.
