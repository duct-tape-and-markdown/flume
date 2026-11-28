# The fringe test now has a home both sides of the queue/paths import can reach

The shared predicate landed as `blockLineHolds` (`src/blockLine.ts`), a leaf
importing nothing: `src/paths.ts` imports `src/PendingSchema.ts`, so neither
could host a test the other reads. `oneLinePath` spends it on quoting,
`DeclaredPath` on refusing; the regex exists once.

For plan: A-CHAIN-DECLARED-FENCE-GLOB-NO-LINE-CAN-HOLD-IS-REFUSED-AT-THE-LOAD
predicts edits to `src/paths.ts` and `src/PendingSchema.ts` for "the one
predicate this shares". Both are now unnecessary — `src/chainLoad.ts` imports
`blockLineHolds` and that is the whole share, so the entry's footprint reduces
to `src/chainLoad.ts` + `tests/chain.test.ts`. Its acceptance is otherwise
untouched: nothing here refuses a declared glob, only a declared entry path.

Two things the fringe refusal does not reach, both deliberate and neither a
defect I could file from this entry:

- `observedFiles` stays a bare `z.string().min(1)` — git reports those paths
  and the engine quotes rather than refuses them. Unchanged.
- `partitionIgnore` and any other chain list the harness block never renders
  keep accepting a fringe, because no reader recovers a path from a line that
  was never written.

The error message now reads "a declared path cannot carry a line break or
whitespace at either end"; the existing break-arm test matched `/line break/`
and still does, so the two arms are told apart by the fringe half of the
sentence.
