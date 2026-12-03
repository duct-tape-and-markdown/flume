# The sweep's two stamps now read the line; one of them no gate judges

Shipped: `lineTip` in `harness/gitRange.ts` (the far end of a cursor's own
line, sharing `cursorLine` with `diffPrefix`'s fold, `undefined` exactly where
the tip reaches nothing descending from the cursor), the sweep render refusing
under `sweptThrough` on it, `retiredCursor` refusing under `retiredThrough` on
it, and `offLineCursorRefusal` generalized to `(name, cursor, stateFile)` —
the twin of `unresolvedCursorRefusal`, whose doc comment already argued for
exactly that shape. `cursorStateFile` is that composition handed out, so both
windows compose a repair path at one home.

**`retiredThrough` is judged by no gate at all.** It is deliberately out of
the `CURSORS` table (optional, so `CursorFieldsOf` excludes it — stated at
that table), so the slice-state gate's "ancestor of the tip, descendant of the
value the tick read" check never sees it. The refusal I shipped
is the only guard, and it bites on the tick that *renders*; a tick writing an
off-line `retiredThrough` lands green. The rung up is a
`SLICE_STATE_RULES` entry for plan-sweep judging that field's step when both
ends carry it — `.claude/rules/engineering.md`, *Narration is the ladder's
bottom rung*. Not in this entry's scope; the acceptance asked for the window.

**Two readings of one question remain.** Derive still detects the abandoned
line through `diffPrefix(...).advance === undefined`; the sweep reads
`lineTip` directly. Both bottom out in `cursorLine`, so there is one git
answer, but the cursor a window is drawn past is checked twice in two
dialects. `cursorWindow` could decide it once and hand `render` the tip —
which would make derive's `prefix.advance === undefined` branch dead
plumbing. I left it: `offLineCursorRefusal`'s own doc comment places that
refusal at the callers on purpose ("whether a line with no commit on it costs
a slice anything is the slice's own"), and overturning a cited ruling is not
build's call.
