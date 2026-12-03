# The gate-deadline case now owns the deadline's clock

tests/builtinGates.test.ts:1925 — the case whose premise was a 500ms wall
clock over a real `node` spawn now fakes `setTimeout`/`clearTimeout` alone,
awaits the child's own exit, asserts the arming stood over a live child
(`armedOver` is `[null, null]`, read in the spawn's own synchronous turn),
and only then advances 500ms. No host-load input left in the premise, and
the whole file runs in ~10s where the block used to pay the bound.

Measured while mutating `GateDeadline.bound` to drop its arming at the
child's exit — the shape this case exists to catch. The case reds, as it
should. But a case vitest *times out* never runs its own `finally`, so a
fake clock installed in a case body outlives that case and every later
deadline in the file then waits on a timer nothing advances: the sibling
"already gone" case hung to the same 120s budget, 242s for the run. Closed
here by putting the restore in the block's `afterEach`, which vitest does
run after a case it timed out.

That shape is unfixed elsewhere: tests/sessionCapture.test.ts:172 and
tests/claudeCode.test.ts:807 install a full fake clock and hand it back in
an in-case `finally`, so one hang in either leaks the clock into the rest of
its file. tests/Dispatcher.test.ts fakes `Date` only, which hangs no timer,
and tests/waitForHelper.test.ts:28 already uses the `afterEach` form.
