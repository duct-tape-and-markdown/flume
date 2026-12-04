# What names a refusal's admitted set to the tick held to it?

Two of the package's three queue producers are held to a set the package
computes and their prompt never names. No posture-page section covers the
shape, so this is a question proposing the section rather than an entry.

## What is on disk

The admitted cite set has one home: `admittedPaths` (`harness/citeResolver.ts:121`),
the union of `specLocus` and the sweep's `posturePages`. `perGate`
(`harness/gates.ts:354-404`) refuses the whole commit on a cite outside it,
and `prompts.ts:317` renders exactly that union as `CITE_LOCUS`, with a doc
comment (`prompts.ts:309-316`) stating why a prompt must not compose the set
itself.

`CITE_LOCUS` reaches two prompts: `harness/prompts/build.md:65` (the editing
bar) and `harness/prompts/plan-inbox.md:45` (the pending-entry route). The
other two producers `perGate` is wired to get nothing:

- `harness/prompts/plan-derive.md:23` renders `{{SPEC_LOCUS}}` — the narrower
  set, deliberately, because derive's *window* is drawn from it (005937492).
  That decision was about the window; derive also places `per` cites
  (`plan-derive.md:25`), and for those its prompt names no set at all.
- `harness/prompts/plan-sweep.md` carries neither slot (`grep -o '{{[A-Z_]*}}'`
  over the four prompts). Its only naming of the set is English —
  "the declared posture pages" (line 23), "a `per` cite naming the
  posture-page section that owns it" (line 35).

The sweep leg has a second cost, paid on this tick. The prompt tells the tick
to read the posture pages "now, in full" and never names them;
`{{SWEEP_WINDOW}}` names a page only when the range touched one, and this
range touched none. This tick resolved them by reading
`.flume/declaration.ts` itself. That worked only because this consumer ships
`.claude/rules/posture-sweep.md`, which points at `slices.sweep` and which
Claude Code loads into every tick — a consumer surface, not the package's. A
consumer without such a page has a sweep tick that cannot name its own
standard.

## Why no section covers it

The package already acts on this principle, but only as a doc comment.
`ciLaneClause` (`harness/entryExtension.ts:161-183`) exists for it verbatim:
"a refusal whose valid values a plan tick cannot read is a gate that reverts
a tick for a fact nothing told it." `laneTestsSchema`
(`entryExtension.ts:120-159`) is the sibling half — refuse the undeclared
lane, *and* render the declared ones.

The nearest posture section is `engineering.md`, *A fact the engine holds is
reported, never rediscovered*, and it does not reach: its lead names the
reader as "a surface a chain reads" (`TickResult`, the tick verdict, the
API), its bullets say "a chain" throughout, and the admitted set *is* on a
chain-readable surface — `citeLocus` and `admittedPaths` are both exported
from `harness/index.ts`. The reader this gap is about is the agent, not a
chain. `Loud or nothing` does not reach it either: the gate refuses loudly;
the defect is that it refuses over a fact nothing rendered.

## The fork

**(a) A new section on `engineering.md`.** Proposed lead:

> **A refusal names its admitted set to whoever must satisfy it.** A check
> that refuses against a computed set renders that set to every actor the
> check is wired to — a prompt slot off the one computation, never the set
> named in prose. A refusal whose valid values its subject cannot read
> reverts a span for a fact nothing told it.

Held by: the sweep's read, with the per-prompt slot coverage as the tell.

**(b) One sentence widening *A fact the engine holds is reported*** to name
the tick as a reader beside the chain. Cheaper, and no new heading for
existing entries to re-home. Against it: the section's title, lead and every
bullet are about chain-vs-engine restatement, and the two readers want
different surfaces (a typed field vs. a prompt slot) — widening it gives one
section two jobs, which `A module is one job` is the analogue of.

**Recommendation: (a).** The principle is already written down twice in the
package's own doc comments and is load-bearing for every gate that refuses on
a declared set, not just this one; it earns a heading a `per` can cite. Once
it lands, the fix is a plain entry — `{{CITE_LOCUS}}` into `plan-derive.md`
and `plan-sweep.md`, and a posture-pages slot (or `CITE_LOCUS` reused) into
`plan-sweep.md` — with no new computation, since `admittedPaths` and
`declaration.slices.sweep.posturePages` already hold both values.

## What this is not

Not the win32 or capability shape, and not a duplicate: no standing question
touches prompt slots or the cite locus, and the queue's two entries are the
judge's base-red leg and the win32 queue read.

For this consumer the cite half cannot currently bite — `specLocus` globs
`.claude/rules/**`, so the union equals the locus and every posture page
resolves. The posture-pages half bites today, on this tick. The package ships
to consumers whose declaration can produce the divergence, which is the shape
005937492's own cases were written against.
