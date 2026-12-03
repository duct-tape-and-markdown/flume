# The width case's facts read two fields, because a trunk-scoped wall records no merge failure

Probed on this tree (both arms, reverted before the ship):

1. A refusing ledger rewrite mid-wave — the entry's own suspected class, since
   it abandons every span still waiting (`abandonWaiting`, `src/waveMerge.ts`)
   and so runs no `afterMerge` gate — leaves `verdict.mergeFailures` **empty**.
   The classed wall's message reaches only the verdict's `summary`, which the
   failed `TickOutcome` mirrors (`settledWaveVerdict`, `src/waveMerge.ts`;
   `Dispatcher.tick`'s catch arm). The entry's note has this wrong: the
   message does not ride `mergeFailures` for this class.
2. A cherry-pick conflict (span-scoped) does populate `mergeFailures` and
   leaves the tick unfailed.

So the shipped reader states both — `wall` (the failed tick's summary) and
`mergeFailures` — and either arm reds naming its own line. Reading only
`mergeFailures`, as the entry named, would have left the trunk-scoped class
redding on `wall: undefined` with no cause, which is the defect this entry
was filed for.

Still open, and the lane is the only proof: **what** walled on `windows`, run
47197514217. Nothing on this host reproduces it; the next windows run on a tip
carrying this commit prints the cause in the red's own diff.

Debt, not filed: every sibling case in that describe (`tests/Dispatcher.test.ts`,
"Batched merges") judges a gate-run partition the same way — `seen`/`calls`/
`gated` first, the wave's facts never — so a wall there reds just as blind.
Nine cases. They now have the helper's `facts` beside their `outcome` at no
cost, and adopting it is one line each; I left them alone because the entry
scoped the work to the width case. Worth one entry if a second lane red lands
in that describe.
