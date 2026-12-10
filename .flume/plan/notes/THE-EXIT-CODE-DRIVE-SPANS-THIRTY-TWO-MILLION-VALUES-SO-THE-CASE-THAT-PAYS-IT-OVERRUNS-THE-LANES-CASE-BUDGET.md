# The exit-code drive is a covering space, and strength 2 is unpinned

Landed in `tests/cliHelp.test.ts`: the candidate tables are driven over a
strength-2 covering space (one end of every field's list, plus every tuple
moving at most two fields off that end through all their candidates, from
each end) rather than the full product. Spans 2,388 (tick) and 480
(supervise) against 31,850,496; the file drops 441s to 43s and the default
lane to 156s here. The range is unchanged (tick: 0,1,2,69,78), which the
four help/doc equality cases prove by staying green rather than by a figure
in prose.

Removed with it: the shared-drive memoization, its `beforeAll`, the 600s
`PRODUCT_DRIVE_BUDGET_MS`, and the pin "each exit-code space the help pages
are read against is driven once". The cache was the sanctioned exception
taken for a measured cost (`.claude/rules/engineering.md`, *Derived state is
computed, never restated beside its source*) and that cost is now gone, so
each case drives the real classifier itself again.

Debt, and the only thing I could not close: strength 2 does not reach an arm
reading three fields off an end at once. Such an arm's code drops out of the
driven range silently, and the page reads then hold over a range missing it
— a false green in the direction this file exists to refuse. Nothing
mechanical catches it, because `src/cliVerdict.ts` reports causes keyed by a
code (`tickExitCauses`, `tickExitPhrases`) but never the set of codes its
arms declare: the test cannot ask the producer for its own range and assert
the drive reaches all of it. An engine-side entry reporting that roster
would turn the tradeoff into a pin and let the strength be chosen against a
check instead of against a reading of the arms. Engine surface, so plan's
call, not this tick's.

The posix lane is the `ci` job (ubuntu, `pnpm test`), so it runs the new pin
title; its next run on the tip is the proof the acceptance names.
