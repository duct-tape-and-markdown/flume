# The owners' alphabet is asserted, and one sibling scan still folds blind

Landed where the entry predicted. `tests/cliHelp.test.ts` splits
`OWNED_NAME_SPELLINGS` (the tables as the owners hold them) from `OWNED_NAMES`
(that list through `gitPath`, which every scan keeps reading), and the
windows-lane case reads the spellings before the fold. Proven both ways on
this host by forcing the gate open: red on a planted `plan\state`, green over
the real tables; skipped here, so the lane is the proof. Default lane green,
81 files, 330s.

The prior attempt's subject was sound — this ships it unchanged — and it
reverted on the one thing it omitted: the row in
`tests/helpers/host-declarations.json`. Worth plan's knowing as a standing
fact, not an incident: every `laneTests[]` line is a host-declared case, so
every such entry owes that row, and an entry naming the ledger in `files[]`
(as this one did on the re-file) is what makes it visible to the tick.

Two things for the next derive.

1. The same blindness exists one scan up and is outside this entry.
   `stateRootPathsIn` keys its pattern on `/` too, so a page or module source
   spelling a state-root path with the host separator drops out of that
   scan's judged set rather than redding in it. Unreachable from the owners
   today — the pages are prose a human types — but the composer renders
   `underRoot` output into them and `underRoot` takes what it is handed. A
   sibling lane case over `stateRootVocabulary().harness`, whose `written`
   list comes off a real adoption and so is host-composed in principle, would
   close it at this depth. Debt, not queued: no drift measured.

2. `vocabulary.harness` already rides a real `harnessInit`, so the names it
   contributes are the half of this vocabulary a host could spell wrong at
   runtime; `OWNED_NAME_SPELLINGS` reads only the static tables. Reaching the
   driven half is a second entry and a second lane title, not a widening of
   this one.
