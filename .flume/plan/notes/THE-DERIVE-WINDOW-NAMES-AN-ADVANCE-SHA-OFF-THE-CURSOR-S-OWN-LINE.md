# The sweep's cursor has the same gap one step out

Shipped: the derive window's advance is now a stop on the cursor's own line
(`cursorLine`/`foldedOntoLine`, `harness/gitRange.ts`), so a locus commit a
branch that forked behind the cursor brought in folds to the merge that
carries it. The budget's unit moved with it: a stop's whole group renders or
defers, never half of one, because a sha is the only thing a cursor can stand
at. A linear range gives each stop one commit, so that cut is unchanged.

Two things for the next derive tick to weigh:

1. **`sweptThrough` is unfixed.** `renderSweepWindow` names `tipOf` as its
   advance (`harness/sweepWindow.ts`), and the slice-state gate judges that
   cursor by the same `isAncestor(before, value)` — so a `sweptThrough` the
   tip's history has abandoned wedges the sweep exactly the way derive was
   wedged, and the sweep's tip advance is otherwise sound (nothing off the
   line can be named, since the tip is on it). The refusal this entry added is
   already generic in the cursor field: `offLineCursorRefusal(field, cursor,
   flumeDir)` (`harness/cursorWindow.ts`). No `tests[]` line asked for the
   sweep leg, so this tick left it rather than widening the entry. One entry,
   two lines of change.

2. **The off-line check could move up to `cursorWindow`.** It is the module
   whose job is "the states a cursor can be in", and it drives both slices —
   but putting it there costs one `merge-base --is-ancestor` spawn per render
   and leaves derive's own `advance === undefined` arm unreachable, which the
   dead-plumbing lens would then read. Left in the window that names the
   advance, which is where the fact is used.

Also: the advance is now the last stop whose group was *rendered*, never one
whose group was empty, so the cursor still moves only through locus commits
the tick read — the prompt's "never past them as bookkeeping"
(`harness/prompts.ts`) is intact rather than relaxed to the tip.
