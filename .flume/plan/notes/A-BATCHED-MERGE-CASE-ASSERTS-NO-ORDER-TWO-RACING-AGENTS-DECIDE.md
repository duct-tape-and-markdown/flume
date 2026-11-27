# Both order-bound batch assertions reproduced, and the arming is reusable

Reproduced the flip deterministically rather than waiting for load: a 500ms
sleep in front of one agent's `shipsFile` in each case reverses the completion
order `offerAttempt` records, and on the pre-fix tree exactly the two named
cases red (`[['BATCH-FF-B','BATCH-FF-A']]` and the 4-subject log), while the
other seven stay green. With the fix both are green under the forced reversal
and under the natural order. The probe stayed out of the tree — an injected
sleep is a wall-clock arming, which this file refuses elsewhere
(`fanoutAgent`'s barrier doc, tests/Dispatcher.test.ts) — but it is the cheap
way to arm any future order claim in this family, so it is worth knowing.

Two observations for plan:

1. The family has no case that *rules* on pick order, and after this change
   nothing in it reads the waiting FIFO as a property. The spec's "picked in
   order onto one candidate" (`spec/worktrees.md`, *Batched merges*) is now
   covered only as "onto one candidate, gated once" — the sibling titled "picked
   in order" asserts the single-candidate half and says
   "whichever order the batch picked them in" for the rest. If "in order" is
   meant to name an order the engine owns (declaration order, say), the engine
   does not sort and the suite now says nothing about it; if it means only
   "sequentially onto one candidate", the spec phrase is doing less work than
   it reads as doing. A human call, not a build one.

2. The ledger subject renders tags in batch order (`src/pendingLedger.ts`,
   joining `shippedTags`), so a consumer reading a batched ship commit's
   subject gets a nondeterministic tag sequence. Not a defect under any
   current spec sentence, but it is the same nondeterminism leaking onto a
   durable surface rather than into a test.
