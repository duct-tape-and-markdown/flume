# The close now reds; the sweep prompt points at the refusal

Shipped `closesOnlyOnTheTickThatStamps` in the sweep's rule list
(`harness/planState.ts`), beside the two rules that read the pair from the
other side. It fires on (base open, at closed, stamp unchanged) and names the
covered modules it drops plus the stamp the next tick would re-draw the same
frontier from; a close that advances the stamp passes every rule in the table, pinned
beside the refusal in the new case.

Two things the next plan tick may want:

1. The rule's soundness rests on an argument no field holds: a rotation open
   at the base was armed over commits past that base's stamp, so the tip a
   closing tick stamps at is never that stamp. If the window ever arms a
   rotation from something *not* past `sweptThrough`, this rule starts
   refusing a legitimate close. Nothing in the window does that today
   (`harness/cursorWindow.ts` draws the range off the stamp).

2. The prompt sentence the entry cited (`harness/prompts/plan-sweep.md`,
   the rotation-closes paragraph) was the only statement of the property. It
   still has to instruct the agent what to write, so the shrink is a pointer:
   it now names the slice-state gate's refusal, the way the discipline page's
   plan-state bullet already does for the retired-claim drop. The discipline
   page was left alone — a second naming of the same refusal would be the
   drift the ladder warns about.

Observed in passing: `harness/planState.ts` and
`tests/harnessPlanState.test.ts` are both unformatted against prettier at
HEAD, so the suite's green says nothing about layout here.
