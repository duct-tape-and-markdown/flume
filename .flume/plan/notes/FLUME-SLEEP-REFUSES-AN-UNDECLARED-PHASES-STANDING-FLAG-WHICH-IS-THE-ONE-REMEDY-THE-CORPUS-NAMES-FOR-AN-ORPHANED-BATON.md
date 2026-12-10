# sleep's undeclared-name arm landed in the table; its prose copies are unpinned

Shipped: `BatonMutationRow` gained an `undeclared` leg, so the narrowing is a
row's answer rather than a `mutation === "sleep"` branch in `batonVerb` — the
three verbs still share one sequence, and the refusal phrase (`'<x>' is not a
phase this chain declares`) is spelled once and reused as sleep's clause.

Two things the next plan tick may want.

1. The sleep exit split is now stated in three places: the ruling, `sleep`'s
   `--help` block, and `docs/CLI.md`'s `flume sleep` section. Nothing pins
   either prose copy. The analogous drift was measured once already and fixed
   by driving the real producer (CLI-DOC-TICK-EXIT-CODES-PINNED, tick's
   range), and the shared-74-row pins cover every verb section — but a verb's
   *own* rows (0 and 2) are held by nothing. `wake`/`sleep`/`hold` now differ
   on exactly one input class, which is the kind of distinction two hand-kept
   prose copies lose first. Candidate entry: pin each verb's own exit rows
   against the codes its arms really return, the way tick's are.

2. `flume status` reports an orphaned flag and `flume tick` exits 78 over it,
   but neither names the remedy. The operator reads "orphaned" and has to
   find `sleep` themselves. A fact the engine already holds (the flag is
   orphaned) could carry the verb that clears it in the same line — cheap, and
   it is the only exit-78 class with a one-verb fix. Not filed: I did not read
   the terminal-summary surface this tick, so I cannot say whether the line
   has room for it or whether naming a verb there crosses into the chain's
   interpretation.

Observed: the hold marker is untouched here, per the entry. So an operator
who holds a phase and then drops it from the chain has no verb for the
stranded `held/<phase>` — `sleep` leaves it, `wake` refuses the name. A real
gap, narrower than this entry, and the ruling does not reach it.
