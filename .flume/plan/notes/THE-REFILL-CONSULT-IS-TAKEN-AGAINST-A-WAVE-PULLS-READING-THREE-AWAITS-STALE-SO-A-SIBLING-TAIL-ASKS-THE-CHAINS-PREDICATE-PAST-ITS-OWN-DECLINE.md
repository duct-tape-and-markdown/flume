# The refill consult now reads the closures with nothing awaiting in between

Shipped as filed. `refillConsult` (was `consultShouldRefill`) resolves the tip
and the gained span and answers a synchronous thunk; `refillRead` re-reads
`wavePulls()` immediately before calling it, so the guard and the predicate
sit adjacent and the consult cannot be taken past a decline, a throw, a stop
flag, a mid-wave parse failure or a wall.

Two things the next tick should know.

**The overlap is only reachable where a slot settles with no worktree.** A
slot that provisioned pays a *serialized* teardown (`provisionTail`) before
its tail, and that teardown is wider than the pre-consult window, so two
tails that both provisioned never overlap in it. The reachable shapes are a
provisioning failure and a stake loss, where `settleSlot` takes no teardown
and the tail runs straight into `refillRead`. Both new cases therefore drive
a wave whose every provisioning fails (a plain file at the worktree base) —
the only lever the suite has for the window. Measured: the base tree consults
twice on it, five runs out of five; the fixed tree once, eight out of eight.
Worth remembering if a case ever needs that overlap again.

**The post-consult window is already held, so do not file it.** Selection
after the consult spans three more awaits (`attempts.readAll`,
`readLedgerFilingTimes`, `leg.selection`), and a wave closed inside it still
fills `candidates`/`livePickable` — but `fillSlots` re-reads `wavePulls()` at
its own top, so nothing is pulled. The stale re-selection is dead state, not
a dispatch effect. `refillParseFailure` and `stopFlagSeen` are each written
by the read that observed them and read by the same guard, so neither carries
a sibling-visible hole of this shape.

Nothing else in `src/waveTick.ts` reads a wave closure across an await.
