# Can a schema cut land with this consumer's adoption in one commit?

Found draining `.flume/inbox/2026-12-04-the-plugin-allowlist-entry-bundles-a-rail-move.md`
and the gate revert behind it. Needs a ruling because the two answers differ in
which artifact is wrong, and one of them moves a `spec/` sentence.

## What is on disk

Two prose claims say a schema change lands with this repository's own adoption
in one commit:

- `.flume/declaration.ts`, above the `.flume/declaration.ts` entry in
  `fence.build`: "The declaration itself, so a schema cut lands with this
  consumer's own edit in one commit (spec/harness.md, the `fence` row)."
- `harness/gates.ts`, the rails gate's own doc comment: "Build's fence may
  name the declaration file, so that a schema change lands with the consumer's
  own edit in one commit."

The rails gate denies it. It loads the committed declaration out of the gate's
own tree — so the module is built against the *committed* `harness/` — and
then parses it with `parseDeclaration` imported into the **running**
supervisor, which holds the schema the run started on. A commit that adds a
declaration field and uses it in `.flume/declaration.ts` therefore reads as an
unknown field, and the gate refuses with "the declaration <sha> holds does not
load as one, so the rails it states cannot be read". Measured at 48d3526:

```
agents.plan-inbox.plugins: unknown field — valid fields are: model,
extraArgs, contextWindow, inheritUserMcp, inheritUserSettings
```

So the capability the two comments state is unreachable for every schema
change the consumer must adopt in the same commit — an added field, a rename.
It is reachable only for a change the consumer does not adopt, which is the
case the comments do not need to justify.

`spec/harness.md`, *What a consumer declares*, the `fence` row, rules the
rails: "Build may change the environment the declaration states, never the
rails it is judged by". It says nothing about a one-commit schema cut. So the
corpus underdetermines this: the capability lives only in the two comments.

Checked first: `spec/harness.md` rules on the declaration's own schema
evolution nowhere else; `git log` carries no prior decision on the gate's
parse side; and the standing question
`the-rails-set-names-three-fields-and-more-than-three-decide-a-verdict.md` asks
whether the rails *set* is wide enough, which is a different question and does
not answer this one.

## The fork

**A — the capability is real; the gate's parse side is the defect.** The gate
already reads the candidate's module out of the candidate's tree; it should
read the candidate's *schema* from there too, and compare rails across the two
parses. Then an additive field plus its adoption lands in one commit, and the
rails comparison still refuses a moved rail.

Cost: the comparison spans two schema versions, so `movedRails` has to answer
over fields one side does not know — and what a rail *is* becomes a per-tree
fact. It also hands a build tick the schema its own rails are read by, which
is close to what the rails gate exists to withhold.

**B — the capability was never ruled; the two comments overclaim.** A schema
cut ships without the adoption; the consumer's edit is the operator's, landed
under the stop flag a `contractTouching` ship already writes. The fix is to
correct both comments and, if the corpus should say it, to add the clause to
the `fence` row.

Cost: every schema field this repository wants to use costs one supervisor
stop and one operator edit. Cheap per occurrence, and already the standing
path for a rail (`agents`), which is the only field the current incident
needed.

## Recommendation

**B.** It is what the mechanism already does, it needs no second schema
version in the rails comparison, and the stop-flag handoff for a
`contractTouching` ship is exactly the seam the operator's edit belongs in. A
is the larger change and buys one commit instead of two for a path that already
ends the run. Under B the plan entry is an editorial one against the two
comments and the `fence` row; under A it is an engine entry against the gate.

Either way, `A-TICK-LOADS-ONLY-THE-PLUGINS-THE-CHAIN-NAMES` is already
re-scoped to ship without the adoption, so nothing waits on this ruling.
