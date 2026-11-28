# One drive per exit-code space, measured

`tests/cliHelp.test.ts` 441.28s -> 110.31s (suite duration, `vitest run` on
this file alone; wall 7m22s -> 1m51s, load ~5.6). The four tick-space cases
held 383.0s of the baseline (120.9 / 110.5 / 78.2 / 73.4); one shared drive
now costs 65s, paid inside whichever case reads first.

Two things the next plan tick may want:

1. **65s is still the file's whole cost.** The remaining 45s is the other 53
   cases together. The tick table is 2 x 3^5 x 2^17 = ~31.8M values, and
   `candidateSpace` spreads a fresh object per field per value, so the drive
   is allocation-bound rather than classifier-bound. If the lane wants that
   65s back, the lever is the generator (mutate one partial and backtrack,
   or drive a pairwise cover instead of the full product) — not the sharing,
   which is now exhausted. I did not take it: the entry scoped the sharing,
   and a pairwise cover is a weaker claim than the full product, which is a
   ruling, not a build call.

2. **The sharing is structural, and one door is still open.** `driveOnce`
   memoizes, and `DrivenRange.returned` is `ReadonlySet` so no case can
   mutate what every later case compares against. But a new case could call
   `driveExitCodes` directly and re-drive; nothing in the type system stops
   it. The pin I added (`each exit-code space the help pages are read
   against is driven once`) asserts identity across two calls of each
   driver, which reds if the memo goes but stays green beside a fresh direct
   caller. Measured red at 227s on an un-memoized `driveOnce`.

`driveLoopExitCodes`' space is ~3.5K values and was never a cost; it shares
the same mechanism because the mechanism is one function, not because the
loop drive needed it.
