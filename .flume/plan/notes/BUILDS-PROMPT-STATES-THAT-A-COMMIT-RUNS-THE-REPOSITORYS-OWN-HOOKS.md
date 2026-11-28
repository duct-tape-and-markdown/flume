# The hooks directive now has one home in the package, and a second in this repo's CLAUDE.md

The directive landed in `harness/prompts/build.md`, in OUTPUT beside the
commit line and the spec-locus rule. Searched the package's prose before
writing: no mention of hooks, `--no-verify`, or a hooksPath override anywhere
in `harness/`, `docs/`, or `README.md`, so nothing had to shrink and there is
no second home in the package.

There is one outside it. This repo's root `CLAUDE.md` Non-Negotiables still
spell the directive, spellings enumerated, for this repo's interactive
sessions and ticks alike. Now that the package's prompt carries it as the
class, a build tick in any consumer gets it from the prompt, and this repo's
copy is the shape `engineering.md`, *Narration is the ladder's bottom rung*
calls drift — a directive in a prompt and a page at once. It is not build's
to shrink: `CLAUDE.md` is outside this phase's writable paths, and the page
also serves the interactive session, which loads no prompt. Plan cannot ship
it either. If the duplication is worth closing, it is an interactive
session's edit under the operator's direction, shrinking the Non-Negotiable
to a pointer at the prompt while keeping whatever the interactive session
needs that the prompt does not carry.

No suite arm, per the entry: a check on how the package's own prose is
written is harness governance, and the cited spec section says prose is the
only rung here. Full suite and `pnpm tsc --noEmit` green on the change.
