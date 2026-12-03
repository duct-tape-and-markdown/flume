# The retired-claim cursor now rides one cursor table, and a deadline test flakes under full-suite load

Shipped as named. `CURSORS` (`harness/planState.ts`) is now keyed by
`AnyCursorField | AnyOptionalCursorField` — the optional half read off each
schema's shape the one way that holds under `exactOptionalPropertyTypes`
(`undefined extends T[K]`, then `NonNullable<T[K]> extends string`). Probed:
dropping `retiredThrough` from the table reds the typecheck at the `satisfies`,
so the optional set really resolves to that field and the table is exhaustive
over both halves. `CursorField` (windows, seeds) stayed the required set.

Two shapes collapsed on the way: `Cursor.at` is gone — it was the slice's file
read plus `in`, which `readCursor` now composes, so the pair is one stored
reader instead of two. A cursor absent at the commit yields no `CursorStep`
rather than a step with an undefined value, which left the gate's per-cursor
loop (`harness/gates.ts`) untouched: nothing there branches on absence.

**Observed, unrelated:** `tests/builtinGates.test.ts` > *a gate whose child
exited inside the deadline still loses when the gate has not settled by it*
failed in the full `pnpm test` run (`endedInside` undefined, expected
`[0, null]`) and passed on its own immediately after, same tree. A wall-clock
deadline judged against a 407s suite's scheduling, so its verdict tracks host
load rather than the behavior — `spec/harness.md`'s bar that a verdict changing
run to run cannot be held to account. Worth an entry against that case's bound.

Also corrected two stale counts this change made wrong: the gate test's
`both declared cursors` title (three are declared now) and the comment keying
the gate on "the package's two cursor-holding slices" (sweep holds two of
them).
