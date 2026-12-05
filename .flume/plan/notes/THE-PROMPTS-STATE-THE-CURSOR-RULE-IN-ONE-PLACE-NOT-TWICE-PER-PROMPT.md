# The cursor rule now has one home per slice; inbox's act carries a sibling duplication

Landed: `PUT_DOWN_ACTS["plan-derive"]` and `["plan-sweep"]` name the act alone
(`harness/prompts.ts`), and sweep's two stamp paragraphs became one — the
prohibition and its reason moved onto *Which field holds which cursor*
(`harness/prompts/plan-sweep.md`), which covers every sha sweep writes
(`sweptThrough` and `retiredThrough`), where the rotation-closing paragraph
covered only the stamp. That paragraph now points at the discipline page's
plan-state bullet, the way derive's cursor paragraph already did.

`harness/prompts/plan-derive.md` needed no edit: its *The cursor* paragraph
already stated the two open values and cited the discipline bullet, so the
whole derive-side duplication was the put-down act. The entry predicted an
edit there; nothing to do.

Observed, same family, out of this entry's acceptance:
`PUT_DOWN_ACTS["plan-inbox"]` ends "for the next inbox tick to see again",
which `plan-inbox.md:65` already states ("Leave the rest on disk rather than
guess; the next inbox tick sees it again"). The act's own half — commit what
routed, leave the rest on disk — has to stay; only the trailing reason is the
copy. Smaller than the derive case (no cursor value rides on it, so a drift
reverts nothing), so I left it rather than widen the entry. Worth one line of
a later tick if plan wants the acts uniform.

No test or pin: a suite reading prompt prose against prompt prose is harness
governance (`.claude/rules/engineering.md`, *Narration is the ladder's bottom
rung*). What mechanically holds is unchanged —
`tests/harnessPrompts.test.ts` still pins one distinct act per phase and the
placeholder at both ends of the seam; the trimmed acts stay distinct.
