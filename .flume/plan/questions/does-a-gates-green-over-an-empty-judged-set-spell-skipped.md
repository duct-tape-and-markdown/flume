# Does a gate's green over an empty judged set spell `skipped`, or name the zero in its message?

Raised from the posture sweep over `harness/gates.ts` (rotation closed at
9629ccb1a). The package's own gates answer this two ways, and both answers are
pinned, so no tick can settle it from the tree.

## The two readings, each on the tree today

**`skipped`, when the commit added nothing of the gate's subject.** The
one-deriver gate's added-none arm (`harness/gates.ts:1061`) returns
`skipped: "the commit adds no entry to the queue"`, and its unreadable-cursor
arm spells one too. `tests/harnessGates.test.ts:1507` asserts both the
`skipped` and the non-vacuity sentence in the message.

**No `skipped`, because the base comparison ran.** The new-blocker gate's
added-none arm (`harness/gates.ts:837`) returns a bare green, and
`tests/harnessGates.test.ts:1133` pins `verdict.skipped` as `undefined` —
"the green names the edge it read and passed over, rather than reporting a
queue that stated none".

Both arms describe the same situation: the queue holds the gate's subject, and
the span added none of it. `GateResult.skipped` (`src/Gate.ts:343`) states the
rule the two are reading apart — "A gate returning `ok: true` without it
claims it ran — vacuous-by-design is spelled, never inherited" — and does not
say whether a leg that partitioned a non-empty set into "added" and
"standing", finding nothing added, *ran*.

## The arm the fork leaves unspelled

The one-deriver gate has a third emptiness its own two arms do not reach.
`harness/gates.ts:1085` narrows the judged set to cites inside the declared
spec locus, and `judged` (`:1082`) counts only entries whose cite also
resolved at the base. Where every added entry cites outside the locus, the
final green (`:1124`) reads

> N entries added to …/pending by this commit, **0** citing the spec locus and
> none of them deriving a section changed past `derivedThrough` abc1234

with no `skipped` and no `verdict`. Under the first reading that is the
vacuous green the gate's two sibling arms exist to spell; under the second it
is already right, because the message names the zero. There is no test arm
over it either way.

Reachable for a consumer whose posture pages sit outside its spec locus —
the case `admittedPaths` (`harness/citeResolver.ts:121`) exists for, since the
`per` gate admits a cite into them while this narrowing drops it. In *this*
repo `specLocus` carries `.claude/rules/**`, so the arm is reached only
through a cite that fails to resolve at the base.

## The fork

- **(a) `skipped` means the judged set was empty**, whatever legs ran to find
  that out. Then the new-blocker gate's added-none arm gains one, its pin at
  `tests/harnessGates.test.ts:1133` inverts, and the one-deriver's
  locus-narrowed zero gains one with the same wording. Cost: three pinned
  verdicts move, and a chain that keyed on `skipped` meaning "no judge at all"
  starts seeing it on ordinary quiet ticks.
- **(b) `skipped` means no leg of the judge ran**, and an empty *result* is
  spelled in the message instead. Then the one-deriver gate's added-none and
  unreadable-cursor arms lose their `skipped` — the base read ran in the first,
  and the cursor read ran in the second — and the locus-narrowed zero stays as
  it is. Cost: two pinned verdicts move, and `skipped` narrows to the
  path-and-relocation arms.

**Recommendation: (b)**, and the deciding fact is that `src/Gate.ts:334` opens
the field with "The gate did not run its judge, and why: no code path among
the touched paths, a runner the chain scopes out by design" — both examples are
a gate that never looked, not one that looked and found nothing. (a) would make
`skipped` fire on the most ordinary tick the package runs, which is the one
state a discriminant should not be loudest about.

Either answer wants the one-deriver gate's locus-narrowed zero to gain a test
arm, which has no arm under either reading today.
