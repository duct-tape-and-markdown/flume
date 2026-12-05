# The wait relation reads the lane now, and both lanes carry the budget verdict

Landed: `scanWaits`/`tightestWait` in `tests/helpers/spawnBudget.ts`, the
relation read over the smallest ceiling any waiting registrar in either lane
runs under; the budget verdict split into one body with a lane, read twice;
the registrar-ceiling verdict widened to both lanes (`formatRegistrarCeiling`
takes the lane, as `formatSleepingSite` does); the three
`*.integration.test.ts` files declaring `SPAWN_BUDGET_MS` at file scope with
their bare `30_000` per-case literals gone.

Measured: 204 default-lane and 4 integration-lane waiting sites, every one
priced from its file's declaration. The bound moved 30_000 -> 120_000, so the
25_000 ceiling now clears by 95s rather than by 5s.

Observations for the next tick:

- A site nothing declares a ceiling for is a **finding**, not a skipped site:
  the runner's own default is a number this scan does not hold, and reading
  the minimum over the rest would hand back a bound no case respects. The
  relation is sound only beside that empty findings list, and the order of the
  two assertions in the pin is load-bearing.

- `declaredFileBudget` reports the same `null` for an arm that is absent and
  one that restates a literal. Harmless today (no file does the latter, and
  the budget verdict reds on it either way), but the wait relation reports
  such a file as *unpriced* rather than mispriced. Debt, not a defect.

- The helper-reach reader is now seeded by its caller
  (`helperExportsReaching`), so the wait is followed through helper modules
  exactly as a spawn is. No helper imports the wait today; when one does, its
  callers enter the judged set with no second edit.

- `tests/waitForHelper.test.ts` is out of the judged set by construction —
  every wait call it makes spells its own `timeoutMs`, under virtual time.
  That exclusion is the only thing keeping the relation off a file that
  declares no budget and needs none.

