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

## Measured since, and it moves the costs

From `notes/A-DATA-VALUES-BACKTICK-SHADOWS-NO-TEMPLATE-AUTHORED-SPAN.md`, the
note of the tick that shipped the fence's second half. Three corrections to
what is written above, each traced on the tree this tick.

**The stale engine is the wave child, not the supervisor.** The note names the
supervisor as the process a build fix does not reach; that is the one actor
the fix *does* reach. `defaultTickRunner` (`src/loopSupervisor.ts`) spawns
every tick as `process.execPath` + `process.execArgv` + `process.argv[1]`, so
a child launched from source re-reads `src/` off disk under `tsx` at its own
spawn. What outlives a merge is the child itself: a wave is slot-driven, and
each freed slot re-reads the queue, provisions from trunk *as it then stands*,
and renders inside the process it started as (`src/waveTick.ts`). So the
window is one wave's span, and the actor holding old code is the entity that
keeps pulling new work into it. The framing above — "a wave in flight keeps
that path open for every entry it still admits" — is the right one; the note's
is not.

**`headSha` cannot carry this, and the prior drain's reading of it is
refuted.** 46277e36 declined to file on the ground that "the engine already
reports what a retrying tick needs to discount a stale wave's refusal",
reading `headSha`'s doc at `src/Prompt.ts` — "says which world the attempt was
made in". Structurally it does not: a slot provisions from trunk as it then
stands while its wave's engine stays at wave start, so the two diverge by
construction in exactly this case. Field-measured here — the record's
`headSha` was 97ccc8aa, which already carried the fence (1f6a3137), while the
behavior that refused was pre-fence. A record can therefore name a tip holding
the fix the engine that wrote it was missing, and `spec/loop.md`, *Every record
is anchored* names the comparison a chain makes off that field — "bailed, and
nothing has changed since" — which this case answers wrongly.

**So B's residue is not one line.** The record was handed to the next build
tick as a live wall; that tick spent its calls rendering the same shape on two
trees to prove the wall was already closed, and wrote the note this section
drains. B's cost is a wrong-and-confident refusal on a reported surface, paid
by an agent span, not by a drain's line.

**D — anchor a record to the invocation that wrote it.** New option, available
under either A or B and cheapest beside B. The engine already holds the fact
and already crosses it: `FLUME_TICK_ID` goes to every tick child
(`src/loopSupervisor.ts`) and is stamped on the verdict, while the
prior-attempt envelope carries `keyedAs`, `declaredAs`, `headSha`, `at` and
nothing naming its writer's invocation (`src/Prompt.ts`). A reader comparing
that against its own `FLUME_TICK_ID` settles "my run's wall or an earlier
one's" in one read, where `headSha` cannot. This is `engineering.md`, *A fact
the engine holds is reported*, and it is still the human's: *Every record is
anchored* enumerates the two anchors and states the comparison, so a third one
is a spec edit, not a derivation.

Recommendation stands at **A**, with **D** as its complement — A closes the
window, D makes the records written inside any window that stays open
readable.

## What settles it

Directed edits to `spec/loop.md`, which no autonomous phase may write — and
the harness hint cannot lead the spec, so nothing moves until the ruling
lands.

- *One tick is one fresh process* — either the condition stated (A), or the
  class named as accepted with the reason (B).
- *Every record is anchored* — a third anchor named, if D is taken.
