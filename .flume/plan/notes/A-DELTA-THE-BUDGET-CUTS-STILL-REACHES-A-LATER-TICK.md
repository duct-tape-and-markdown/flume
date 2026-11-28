# Both sweep deltas render whole; the budget seam is now inert for this slice

Shipped: `pageBlock` (`harness/sweepWindow.ts`) takes a lead and returns
`string[]` — no budget, no `whole`. Both call sites render every line, the
`retiredThrough` advance is named on every render, and the prompt's
prefix/leave-the-cursor clause is gone.

Observed, for a later tick to rule on: `sweepWindow` no longer reads
`PlanSliceWindowsOptions.budget` at all. The field's own doc still says
"lines of diff one window renders before deferring the rest" and names no
window; its readers are now `deriveWindow` (`diffPrefix`) and `inboxWindow`
(record trimming) alone. Two consequences worth a decision:

- The sweep's two new cases hand `windows({}, 2)` a budget the render
  ignores, and express "larger than the window budget" by pinning git's own
  deletion count above it (`deletionsIn`, `tests/harnessWindows.test.ts`).
  That reads honestly but the handed value is decoration — a case asserting
  the *absence* of a bound has no seam to drive, which is the shape of every
  such pin.
- Nothing bounds either delta but its cursor. The retired-claim block is
  bounded by a cursor the searching tick moves; the phrase delta by what the
  posture pages changed since the stamp, which a long-open rotation does not
  narrow. A consumer whose posture corpus churns heavily inside one rotation
  renders every changed line each tick. Not a defect under the entry's
  ruling (a cut mid-page names no sha to advance to either cursor past), but
  if a bound is ever wanted there it has to be commit-aligned, as
  `diffPrefix` is, never line-aligned.

No other surface read `whole`; `CHANGELOG.md` line in the released 0.24.0
section ("budgeted like the retired-claim delta") is history and was left
alone.
