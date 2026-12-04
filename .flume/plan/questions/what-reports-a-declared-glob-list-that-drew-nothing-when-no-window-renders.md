# What reports a declared glob list that drew nothing, when no window ever renders?

The window half shipped (`3ce3dacbe`, `e8ceb07af`): every plan window resolves
its declared globs against the index once and names the ones that matched no
tracked path, on the bootstrap leg and past a resolved cursor alike. The
liveness legs are still silent on the same fact, and this is the call the corpus
underdetermines.

The gap, verified on this tip: `touchedPast` (`harness/gitRange.ts`) answers the
derive leg, and `armedPast` (`harness/sweepWindow.ts`) the sweep's, both by
asking whether any commit past the cursor touched a declared glob. A glob the
tree holds no tracked path for is touched by nothing, so the answer is `false`
— correct to the question asked. Where a slice's declaration has *no* matching
glob left, the slice therefore never wakes, no window renders, and the report
the window half added is never reached by anybody. Loud-or-nothing holds for the
render and not for the wake.

## What the corpus already says

- `.claude/rules/engineering.md`, *Loud or nothing* — the shortfall is reported,
  which is why the render names it. Says nothing about a render that never runs.
- `spec/harness.md`, *The phases* — "A slice is made live by unrouted work,
  never by a signal alone... A tick that runs and files nothing is the shape
  this sentence exists to refuse." A dead glob is not routable work: the
  declaration is outside every plan slice's writable paths, so a slice woken on
  it would spin every tick with nothing to commit. `armedPast`'s own doc already
  cites this sentence for the sibling case. So the wake cannot be the reporter.
- `filesMatching` (`harness/gitRange.ts`) — "Reported, never refused. A glob
  matching nothing is a fact about the tree at this tip, not a malformed
  declaration: a consumer may legitimately declare one over paths that are
  coming." So a parse-time or load-time refusal is already ruled out.
- `harness/declaration.ts` refuses, at the parse, the two glob *spellings* whose
  consequence is this exact silence, citing *Loud or nothing* — and says a
  tree-reading judgment "belong[s] to the resolver and the chain factory that
  read this". So the declaration module is the shape alone and cannot hold it.
- `.claude/rules/engine-boundary.md`, *Capability vs convention* — "the engine
  validates and interprets only what its mechanics consume." `specLocus` and the
  sweep's domain are the package's fields, so the build note's reading ("an
  engine reporting surface") has no engine mechanic to hang on.

Checked besides: `git log` carries no prior ruling on a glob that matches
nothing outside the spelling refusal (`-S foreignGlobRefusal`); `flume status`
counts the friction channel but reads no declaration; `flume-harness` ships one
verb (`init`).

## Options

**A — a `flume-harness` verb that resolves the declaration against the tree.**
An operator-run read, no wake and no engine involvement: it reports every
declared glob list — spec locus, sweep domain, posture pages, fence — that drew
nothing at this tip. Cost: nothing runs it on its own, so a declaration that
goes dead between runs stays dead until somebody asks.

**B — the chain factory reports at build time.** `harness/chain.ts` already
reads the declaration and could resolve it once. Cost: it runs on every CLI
invocation including `status` and `tick`, it has no operator-facing stream of
its own, and reporting through a throw is the refusal option A's cite above
rules out.

**C — the wake answers live and the window names it.** Matches
`answeredPast`'s existing fail-open for an unreadable range, where the woken
render refuses by name. Cost: *The phases* refuses it directly — the woken tick
can route nothing, and unlike a red CI lane there is no stamp for it to advance,
so the slice spins for as long as the declaration stands.

**D — accept the silence, declared at the site.** *Loud or nothing* sanctions a
degraded path "declared and cited at the site, with the refusal that bounds it
named". The bound would be: the fully-dead declaration is the only silent case,
and a declaration with one live glob left reports the rest through its render.

## Recommendation

**A, with D's comment landing either way.** It is the simple answer, it puts the
report on the surface whose job is already adoption-time declaration work, and
it needs no new liveness semantics. D alone is the honest floor if no verb is
wanted — but the bound has to be written at the two liveness legs, not left as
an accident.

What the answer owes: the layer. `spec/harness.md` rules the shortfall report
nowhere, so there is no section stating whether the package, the engine, or the
consumer's declaration holds it (`.claude/rules/spec-writing.md`, *A ruling says
which layer holds it*) — which is why this is a question and not an entry.
