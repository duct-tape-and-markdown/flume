# Does a fix to what the engine executes end the run, the way a contract does?

Opened by `plan-inbox` draining
`inbox/2026-11-28-a-fanout-wave-renders-new-entries-on-code-older-than-trunk.md`
(an interactive session operating the loop). The record asks for an engine
change; what it actually needs is a ruling on a bar `spec/loop.md` already
sets, and that file is the human's.

## What was observed

Build tick pid 1468441 spawned 2026-11-28 21:24Z. At 22:23Z it shipped
`NO-BYTE-OF-A-DECLARED-DATA-VALUE-RUNS-AS-AN-INLINE-EXEC-COMMAND` (3e4688a9),
which stops a declared data value's bytes being run as an inline-exec span.
The same wave kept refilling, and at 22:45Z it rendered an entry filed at
22:28Z with the pre-fix render: a span opened inside that entry's own `notes`
value reached `sh` (`sh: 1: -adjacent: not found`), and the render refused. For
22 minutes the wave kept open a hole the tree had closed.

## What the tree says, re-read this tick

- **The stop flag does reach a refilling wave.** The record's premise — "the
  stop flag ends the supervisor at the next between-children boundary, and a
  wave that keeps refilling never reaches one" — is refuted. `refillRead`
  reads the flag off disk at every freed slot before pulling, and `wavePulls`
  stops the wave on it (`src/waveTick.ts`); `spec/loop.md`, *Graceful stop —
  the stop flag*, first bullet states exactly that, for exactly this reason.
- **The chain-side mechanism is already shipped.** The package's build handoff
  writes the stop flag after a wave ships an entry marked `contractTouching`
  (`harness/handoff.ts`), which is the mechanization `spec/loop.md`, *One tick
  is one fresh process* sanctions.
- **The shipped entry was not marked**, and under the field's stated meaning it
  should not have been: `contractTouching` names a *contract* a run in flight
  cannot absorb — supervisor↔child, or a path two children read and write as
  one. A render-exec fix is neither.
- **The stale render is spec'd as intended.** *One tick is one fresh process*,
  last paragraph: "A refill that outlasts a template change hands its entry
  the older prompt, exactly as it runs the older code." The record's proposed
  fix — a wave admitting no new span once trunk moved past the commit its
  process loaded — is the engine version fence the same section rules out
  until "a second livelock despite the documented rule". No livelock happened
  here.

## The question

The spec's bar is drawn around *contracts*, with a trigger (a second livelock)
that cannot fire for this class at all. Nothing in the corpus says what a ship
owes when the fix closes a path **the engine itself executes** and a wave in
flight keeps that path open for every entry it still admits. Two answers both
fit every source checked, and nothing in `docs/INTENT.md` ranks them.

**A — widen the marked class (recommended).** `spec/loop.md`, *One tick is one
fresh process* states a second condition beside the two contract kinds: a ship
that closes a path the engine executes or refuses on (what a render may run,
what a gate may spawn) ends the run, because the wave cannot absorb it. The
harness field's hint then follows the spec, which is build's to land. Cost:
one stop-and-relaunch per such ship — already automated by the handoff, and
the operating session acks the flag and relaunches as its own act.

**B — accept the class.** The hole is bounded in practice: the stale render
refused loudly, the entry went back to the queue, and the only durable residue
was one prior-attempt record a drain spends a line on (this tick's). The bar
stays mechanical — a contract is enumerable, "a path the engine executes" is
not.

**C — the engine version fence** (the record's own shape). Refused twice over:
by the spec's standing trigger, and by the second-implementation test. A
consumer's tick loads the engine from the installed `dist/`, so a merge to its
trunk never changes the engine code its wave is running; the staleness the
record measured exists only because this repo runs flume from its own `src/`.
If anything owns this, it is a chain, not `src/`.

## Recommendation, and the objection to it

Take **A**, scoped to the execution class rather than to "any `src/` change"
(which in this repo would end the run after nearly every build ship).

The strongest objection, recorded: A buys safety with a predicate nothing
mechanical holds. `contractTouching` is plan's judgment call today only
because the contract list is enumerable; "closes a path the engine executes"
is a phrase a plan tick will read as everything in the render path or as
nothing, and a bar that drifts is worse than a bar that is narrow. Against
that: B's bounded cost was luck, not design — the same stale render would have
*executed* a value whose bytes named a real command instead of failing to find
one, and a safety fix that waits 22 minutes for a wave to drain is a closed
hole reopened by scheduling.

## What settles it

A directed edit to `spec/loop.md`, *One tick is one fresh process* — either
condition stated, or the class named as accepted with the reason. Autonomous
phases cannot write `spec/`, and the harness hint cannot lead the spec, so
nothing moves until the ruling lands.
