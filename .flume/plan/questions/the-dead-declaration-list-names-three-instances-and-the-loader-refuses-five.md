# The dead-declaration list names three instances; the engine refuses five

`spec/chain.md`, *A dead declaration is refused at load* states the rule and
then enumerates it: "The decidable instances, each checkable from the
declaration alone, no tick required:" followed by three bullets —
`phase.entryChannelPaths` without `phase.scopeWritesToEntry: true`,
`budget.thresholds` without `budget.contextWindow`, and `phase.shouldRefill`
on a `singleton` phase.

The engine refuses five. `DEAD_PHASE_DECLARATIONS` (`src/chainLoad.ts:310`)
carries four roster lines — `entryChannelPaths`, `scopeWritesToEntry`,
`shouldRefill` and `shipped` — and the budget arm is refused at its own two
doors. The two the section does not name shipped this window, from
`TWO-MORE-FANOUT-ONLY-PHASE-FIELDS-LOAD-DEAD-ON-A-SINGLETON-WHERE-THE-LOADER-ALREADY-REFUSES-THE-THIRD`,
whose `per` cited this very section: the entry was derived off the rule
("it refuses only a declaration its own mechanics provably cannot reach"),
which admits both, rather than off an enumerated instance.

The enumeration is maintained as contract, not as illustration. The
`shouldRefill` bullet arrived in a human spec commit (`cf331c89a`, *a wave
asks the chain before each refill*) in the same window that refusal landed —
so the pattern to date is one bullet per instance, authored by you. Two
instances now have none.

It reaches the consumer surface too. `docs/CHAIN-AUTHORING.md` states the
refusal in the `entryChannelPaths` row (`:681`) and the `shouldRefill` row
(`:688`), and states none in the `scopeWritesToEntry` row (`:682`) or the
`shipped` row (`:689`) — and `:682` still carries "the fence is
`writablePaths` alone, byte-identical to a singleton tick's", the comparison
`src/Phase.ts:1039`'s own doc dropped in this window because declaring the
field on a singleton no longer loads. An author reading either page declares
`scopeWritesToEntry: false` on a singleton plan phase — a harmless-looking
explicit default — and the chain stops loading. Loud, so no failure hides;
but the surface that would have told them says the opposite.

**Why this is a question and not an entry.** Every answer edits `spec/`, or
reverses a refusal the engine already ships. Both are yours, and the corpus
underdetermines which: the rule sentence and the enumeration are each
consistent with everything checked, and nothing in `docs/INTENT.md` ranks a
readable list against a pointed-at roster.

- **(a) The enumeration is contract — add the two bullets.** Cheapest, keeps
  the section readable, and matches how the list has been maintained. Cost:
  every future refusal owes a human spec edit in the same window as its
  build, and the window where the two disagree is exactly this one. The
  authoring page's two rows gain the clause in the same commit.

- **(b) The section keeps the rule and points at the roster.** This is what
  the posture pages already rule for a list the program holds:
  `.claude/rules/spec-writing.md`, *The spec does not restate a sibling* ("A
  value another artifact owns is pointed at, never enumerated") and
  `.claude/rules/engineering.md`, *Derived state is computed, never restated
  beside its source*. The section would state the rule, the refusal's shape
  (field named, disarming declaration named, usage-shaped error), and the two
  carve-outs ("the bar is static deadness, never disuse"), and cite the
  loader's refusal for the instances. The authoring page then earns a pin
  rather than a clause — the `docs/` carve-out in *Narration is the ladder's
  bottom rung* admits one "down to … each field the package ships and the
  level beneath it", and the drift measured here is the trigger that page
  asks for. Cost: a reader of the spec alone can no longer enumerate what
  refuses; they read an error message or the hover text instead.

- **(c) The `scopeWritesToEntry` line over-reaches.** Its `declared` test is
  presence, not value (`src/chainLoad.ts:255`), so `scopeWritesToEntry:
  false` on a singleton — a chain spelling the engine's own default — is
  refused. The section's own sentence disclaims that ("The engine is not
  policing convention here"), and its carve-out lets `entryChannelPaths: []`
  load on a scoped phase. Against it: that carve-out is about disuse on a
  *live* phase, and here the phase is what is dead, so presence really does
  govern nothing. Narrowing the line to `=== true` is a one-word `src/` edit
  and costs the symmetry the roster was built for. Weakest of the three, but
  it is the only arm that leaves `spec/` untouched.

**Recommendation: (b), with (a) as the stopgap if you want the list to stay
readable.** (b) is the answer two posture pages already give for this exact
shape, and it is the one that stops the next refusal from needing a spec edit
to stay honest. Either way the two authoring-page rows want the same fix, and
`:682`'s singleton comparison wants dropping whichever arm you take.

Checked before asking: the section read in full; the loader's roster is
complete over `Phase`'s four fanout-only fields (`src/Phase.ts:1022`,
`:1039`, `:1132`, `:1174` — no fifth field is consulted only by a wave);
`git log -S` over `spec/chain.md` for how the `shouldRefill` bullet arrived;
and `git log` over every `plan:` body for a prior ruling on this
enumeration — there is none.

**One subject, two standing records.** The build note
`.flume/plan/notes/TWO-MORE-FANOUT-ONLY-PHASE-FIELDS-LOAD-DEAD-ON-A-SINGLETON-WHERE-THE-LOADER-ALREADY-REFUSES-THE-THIRD.md`
reaches arm (c) from the migration side: it argues presence-not-truth is right
against the "static deadness, never disuse" bar, names the chain shape it
breaks (`...{ scopeWritesToEntry: wantScoping }` over a phase template spread
across both concurrencies), and asks for a MIGRATING section there is no
unreleased page for. It does not reach the enumeration or the authoring page.
Whoever answers this reads that note first; it is still queued for the inbox
slice to drain.
