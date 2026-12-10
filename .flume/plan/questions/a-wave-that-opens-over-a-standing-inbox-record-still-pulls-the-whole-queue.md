# A wave that opens over a standing inbox record still pulls the whole queue

`spec/harness.md`, *The phases* states the outcome the drain-first policy
buys: "The entries in flight settle, so the record waits for the longest of
them and never for the rest of the queue." On this tip the two rules that
together carry it leave one ordinary path on which the record does wait for
the whole queue — and the rules are the spec's own, so a build tick cannot
close it.

## What stands on this tip

Two rules, two different detections of "an operator's record stands":

- **The refill** keys on the *gained span*. `drainFirstRefill`
  (`harness/refill.ts:66`) asks only `ctx.gainedPaths`, which the engine
  builds as a two-tree diff from the wave's base to the refill's tip
  (`src/waveTick.ts:664`, `baseSha: preHead`, `preHead` resolved once at
  `:110`). A record already on the tip the wave opened at is in both trees, so
  it is named by neither end of that diff and the predicate answers "keep
  pulling". The spec says exactly this: refills close "once trunk has
  **gained** a record under the inbox directory **since the wave began**".
- **The handoff** keys on the *tip's tree*, and only after a build tick.
  `wakeSet` (`harness/handoff.ts:317`) reads
  `result.phaseName === BUILD_PHASE && inboxOnTip()`; the thunk behind it is
  `inboxPending(tipRecords(...))` (`harness/chain.ts:309`), a listing of what
  the tip holds. `spec/harness.md`, *The default `handoff`* states the same
  narrowing: "**after a build tick**, build is not re-woken while an inbox
  record stands on the tip."

So nothing holds a wave that *opens* over a record already standing.

## Why that path is ordinary, not a race

The factory declares `phases: [build, ...windows.map(planPhase)]`
(`harness/chain.ts:522`) and the dispatcher picks the first awake phase in
declared order (`src/Dispatcher.ts:1131`), with the package leaving the
supervisor budget at one. So build runs ahead of every slice whenever it is
awake. After *any* plan tick with something pickable, build is woken whatever
the tip holds — the guard above lands only on a build tick's own answer — and
build is the next tick. Three reachable paths:

- **The drain walls.** An unroutable record is a clean exit, so the inbox tick
  commits nothing, `wakeSet` drops it for one tick, build is woken, and the
  wave opens over the record still standing. `handoff.ts`'s own header calls
  this wall out as one nothing counts.
- **A record lands during a plan tick.** The plan tick's handoff wakes build;
  build goes first; the record is at the wave's base, not in its gained span.
- **A run's first tick.** No handoff has run, so nothing withheld build: a
  baton with build awake on disk and a record on trunk opens a wave straight
  over it.

On each, the wave pulls every pickable entry and the drain runs behind the
whole queue — the outcome *The phases* says the policy prevents.

Also on this tip: the rationale both `wakeSet` (`harness/handoff.ts:293`) and
its pin (`tests/harnessHandoff.test.ts:1295`, under "a plan slice's handoff wakes
build while an inbox record stands on the tip") give for the narrowing —
"withholding build here would stall the queue over a record **the very next
tick is about to route**" — is false on the declared order above: the very
next tick is build. Whichever branch you take re-homes that sentence.

## The fork

**(a) Widen the handoff.** Drop the `phaseName === BUILD_PHASE` conjunct: the
hold-back fires whenever a record stands on the tip and anything is pickable.
Complete, because the wave never opens — and only this branch reaches the
wave's *initial* fill, which consults no predicate at all (`fillSlots()`,
`src/waveTick.ts:824`, against `refillRead` at `:814`). One condition, one
spec sentence, one pin re-pointed. What it costs: where a record stands on the
tip and the inbox slice's own window is somehow not live, build is withheld
with nothing awake to lift it. That exposure exists today on the post-build
leg, so this widens it rather than introducing it; the policy's one switch
(`inboxEnabled`) already answers `false` for a consumer with no drain.

**(b) Widen the refill.** Have `shouldRefill` answer on the tip's queue rather
than on the gained span. Partial by construction: the initial fill asks no
predicate, so the first batch still launches over the record, and the saving
shrinks to "the wave stops after batch one" rather than "the wave never
opens". It also needs the hook to read a tree — the chain factory already
reads the tip synchronously at the handoff (`chain.ts:309`), so the precedent
is here, but `refill.ts`'s header cites `engine-boundary.md`, *Surface, not
prescription* for staying pure over its context, and that sentence would have
to move or the engine would have to hand the refill a tip-tree fact it does
not hand today.

**(c) Accept and bound it.** Keep both rules and state the bound in *The
phases*: the policy covers a record that lands mid-wave, and a record standing
when a wave opens waits for that wave. Cheapest, and honest, but it concedes
the sentence the section currently leads with.

**Recommendation: (a).** It is the only branch that reaches the initial fill,
it costs one conjunct, and the spec sentence it rewrites is the one whose
stated reason the declared phase order already falsifies. (b) is a second
detection of one fact standing beside the first, which is the shape
`engineering.md`, *The fix lands at the mechanism* reads as too shallow; (c)
is worth taking only if the exposure named under (a) — build withheld with no
drain awake — is one you would rather keep narrow than close.

Nothing in the corpus ranks these: all three satisfy every section checked
(`spec/harness.md`, *The phases* and *The default `handoff`*;
`spec/worktrees.md`, *A refill asks the chain*; `engineering.md`, *The fix
lands at the mechanism* and *Loud or nothing*), and each needs a `spec/` edit
no phase may make — which is why this is a question and not an entry.
