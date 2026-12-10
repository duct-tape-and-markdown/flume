# A help-page range check drives 32 million outcomes to learn a table's codes (operator session)

`tests/cliHelp.test.ts` holds the lane's second-slowest file, and one case is
almost all of it. "each exit-code space the help pages are read against is
driven once" ran 127 s of the file's 198 s in a full fast-lane run on this
host (2026-12-10, vitest 2.1.9, loop running beside it). It is pure CPU and
spawns nothing.

What it costs: `TICK_OUTCOME_SPACE` is a cartesian product, 2 × 3⁵ × 2¹⁶ ≈ 31.8
million `TickOutcome` values. `driveExitCodes` classifies each one through
`tickExitCode` to collect the set of codes the function returns, and
`SUPERVISE_RESULT_SPACE` does the same for `loopExitCode`. `driveOnce` already
caches the product, so each space is driven once per run. The cost is the
product itself.

Why the product is no longer the right instrument: `tickExitCode` is now a
first-match walk over an ordered arm table (`TICK_EXIT_ARMS`, each arm with its
`code`, and `TICK_EXIT_OTHERWISE`). Its range is the arms' codes, which the
engine already holds. The product exists to catch "a branch `tickExitCode`
grows on a field it ignores today". A table catches that by construction,
because a new branch is a new arm. The open property is reachability: an arm
no outcome can select, so its code sits in the table but never comes back.

The shape the evidence supports: one witness outcome per arm, asserting that
`tickExitCode(witness)` selects that arm. That proves every code in the range
is returned, with one value per arm instead of 32 M. The case keeps the
compile-time completeness of the per-field table, and a new arm with no
witness reds it. `loopExitCode` is still
plain branches, but its space is small and not the cost. Leave it alone unless
the witness form reads better there too.
`engineering.md`, *A green verdict is proven non-vacuous*, still binds: assert
that the witness set covers every arm before asserting each witness. The four
help-page cases that read `driveTickExitCodes()` then read the range from the
table or from the witnesses.

Expected effect: cliHelp drops from about 198 s to about 70 s, which leaves
`tests/Dispatcher.test.ts` as the lane's single floor.
