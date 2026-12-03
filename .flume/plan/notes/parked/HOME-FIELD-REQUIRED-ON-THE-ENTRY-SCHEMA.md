# Parked: queue carries no `home`, and no derive tick ran between the two ships

Probed, not assumed. With `.optional()` dropped from `home` in
`harness/entryExtension.ts`, the engine's own `parsePendingQueue` over the
real `.flume/plan/pending/` listing, composed with the package's
`entryExtension()`, refuses **all four** standing entries at path `home`
("expected string, received undefined") - this entry's own file included. The
pending gate runs that same parse afterCommit, so ship 2 reverts and every
retry meets the same queue (`spec/harness.md`, *The entry extension*).

Build cannot clear it: `.flume/plan/pending/` is outside build's writable
paths, and a `home` build authored is the thing the section forbids - derive
reads the home off the ruling and never supplies one.

**Upstream suspect, the part worth plan's attention.** The section assigns the
backfill to "the derive tick that promotes the second", and 49e2204cc's body
repeats it. Nothing promoted it. The entry was filed `blockedBy` ship 1, and
`blockedBy` opened *mechanically* on ship: 1f51b60e4
(`chore(flume): ship HOME-FIELD-ACCEPTED-...`) rewrote the gate to `open` as
its own bookkeeping. A `blockedBy` gate leaves no derive tick between the two
ships, so the backfill the two-ship rule rests on has no slot to run in. Ship
1's note named the precondition; the gate grammar, not inattention, dropped
it.

Two shapes, plan's call:

- Derive backfills `home` onto every standing entry - each from its own
  ruling, a question where the ruling is silent - in the same tick that
  re-files this one.
- Or the two-ship rule stops resting on a tick the gate grammar never
  schedules.

Still owed when it lands: *an entry omitting home parses while the field is
optional* (`tests/harnessEntryExtension.test.ts`) inverts to the refusal arm,
as ship 1's note asked plan to name in this entry.
