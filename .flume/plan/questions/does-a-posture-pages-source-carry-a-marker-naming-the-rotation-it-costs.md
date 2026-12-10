# Does a posture page's source carry a marker naming the rotation a changed sentence costs?

Raised from `inbox/2026-12-10-a-posture-pages-source-hides-what-a-changed-sentence-costs.md`.
A session editing `.temper/playbooks/engineering.ts` added prose topics whose
emit put a new sentence on `.claude/rules/engineering.md` — a declared posture
page. `temper check` passed. The session caught the cost by reading the spec,
then moved the topics to their own playbook (5bca63b6).

## What the cost actually is

`spec/harness.md`, *The sweep procedure*, two bullets:

- *The frontier is read off git* — "A range that changes a posture phrase puts
  the whole domain in it." The domain is `src/**`, `harness/**`, `bin/**`,
  `examples/**`, `scripts/**` (`.flume/declaration.ts`, `slices.sweep`). A
  changed sentence reopens all of it, and covered modules do not carry over.
- *Routing* — "A violation of a phrase a posture page changed inside the
  window files as an entry at first noting, whatever its shape." So the sweep
  also reads the new sentence as a **ruling**, bypassing the
  correctness-adjacency bar, and files entries against code that breaks it.

The phrase comparison is sentence-level after whitespace folding, so a reflow
is free and a reworded sentence is not. A pointer sentence nobody meant as a
ruling therefore costs a full rotation *and* licenses entries.

## What already holds it, and where the gap is

`.claude/rules/posture-sweep.md`, *Posture sweep*, third paragraph, states the
cost: declaring a page "would price every wording change at a full rotation."
That page carries no `paths`, so it loads into every session — the record's
"nothing loaded at edit time named the cost" is **too strong**. The real gap is
narrower: the sentence states the cost as an aside explaining why
`posture-sweep.md` is itself *un*declared, and it names neither of the two
sources an author edits to change a declared page:

| Posture page                        | Its source                              |
| ----------------------------------- | --------------------------------------- |
| `.claude/rules/engineering.md`      | `.temper/playbooks/engineering.ts`      |
| `.claude/rules/engine-boundary.md`  | `.temper/rules/engine-boundary.ts`      |

Nothing in either module says what its projection is wired to.

## Options

**A — a repo rule path-scoped to the two sources.** Mechanically available
today: `rule({ paths: [...] })`, exactly as `spec-writing.ts:7` scopes itself
to `spec/**`. Loads when a session opens either module.
*Cost:* the rule's path list is a second copy of
`slices.sweep.posturePages`, which `.flume/declaration.ts` owns, and nothing
holds the two in agreement — `engineering.md`, *Derived state is computed,
never restated beside its source*. Declare a third posture page and the rule
goes silently stale in the direction that loses: the new page's source carries
no warning and reads as safe.

**B — a generic temper marker** for a projection a downstream reader consumes
phrase by phrase, with this repo declaring the two pages under it.
*Cost:* an upstream `@dtmd/temper` change, and it buys the same stale copy as A
unless temper can read `.flume/declaration.ts`, which is a flume artifact
temper has no business parsing. Pays more and fixes less.

**C — sharpen the sentence that already loads.** Restate the
`posture-sweep.md` paragraph so the cost is the rule rather than an aside about
one undeclared page: a declared posture page's reworded sentence reopens the
whole domain and files as a ruling, and the pages are the declaration's to
name. Points at `slices.sweep.posturePages` instead of copying it.
*Cost:* it does not reach the author at the moment of editing — it relies on a
page in the session's standing context, which is the rung that worked here and
also the rung a hurried tick skims.

## Recommendation

**C, and not A or B.** A and B both buy a second copy of the posture-page set
that nothing keeps honest, and the failure mode of a stale copy here is the
same silent cost the record is about — one layer further out, and harder to
notice. C pays nothing and closes the part of the gap that is real: the cost is
written down as a rule, at the page both actors already load, pointing at the
one artifact that owns the set.

If C reads as too weak, the honest version of A is **not** a path list but a
check: an arm that resolves `slices.sweep.posturePages` against the projections
the program emits and refuses when a declared page's source carries no marker.
That is a rung up from prose (`engineering.md`, *Narration is the ladder's
bottom rung*) and has no staleness, but it is a cross-boundary read — a temper
check parsing a flume declaration — so it wants your ruling before anyone
builds it.

## Why this is yours

Every option edits `.temper/**` or `@dtmd/temper`. `.temper/**` is the human's
layer (`.claude/rules/spec-plan-build.md`), so no pending entry can carry any
of them, whichever you pick.
