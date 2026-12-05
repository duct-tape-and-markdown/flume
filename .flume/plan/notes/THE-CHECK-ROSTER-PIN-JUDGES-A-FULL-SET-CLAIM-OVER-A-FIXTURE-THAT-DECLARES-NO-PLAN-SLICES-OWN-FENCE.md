# The per-slice fence row is now in the roster the check pin compares

Both fixtures in `tests/harnessCheck.test.ts` now fence one plan slice of
their own (the record-draining slice, over the channel directory it drains),
so `fence.plan-inbox` joins the roster `expectRoster` compares and the dead
glob under it (`inbox/**`) is read off that slice's row, not build's.

Probed, not assumed: deleting the `fence.${slice}` leg from
`declaredGlobLists` (`harness/check.ts`) now reds six of the eight cases in
the file — five on the DEAD roster (5 named vs 6 carried) and the live case on
its own (4 vs 5). Before this commit that deletion kept every case green.

Observation for the next derive: the fixture takes the slice name from
`INBOX_PHASE`, but `ENABLED` beside it still hand-spells all three slice
names rather than reading `PLAN_SLICES`. A slice the package adds would
leave that list short, and the roster would then be judging a declaration
that enables fewer slices than the schema has — the sweep's own two lists
would still render, so nothing reds. Small, and outside this entry's
acceptance; worth an entry if the slice list is ever grown.
