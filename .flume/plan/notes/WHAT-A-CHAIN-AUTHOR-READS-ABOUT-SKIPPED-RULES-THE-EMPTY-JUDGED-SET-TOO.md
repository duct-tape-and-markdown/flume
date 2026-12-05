# The authoring page half of this entry was already shipped by its sibling

The entry's note said the two were "cut from one section and ordered rather
than collided: no file overlap". The file overlap was real: the sibling
(`0e306f47e`) already rewrote the `skipped` bullet in `docs/CHAIN-AUTHORING.md`
to draw the ran-over-empty cut, which is the half of this entry's acceptance
that names that page. I read the bullet, confirmed it states what the
acceptance asks — no `skipped`, the zero in `verdict` — and left it alone, so
this commit touches three of the four predicted files.

Two things for the next derive:

1. The sibling's ordering held, but only by luck of what the sibling chose to
   include. When one spec section is cut into an ordered pair, the predicted
   `files` of the later entry should be re-derived against the earlier one's
   commit rather than against the tree the pair was cut from — otherwise the
   second tick spends its opening on reading a surface already correct.

2. The example chain now spells its empty-declaration zero with the same
   literal the package's gates share from `harness/gateVerdict.ts`
   (`JUDGED_SET_EMPTY`). The example imports type-only from `../src/index.ts`
   by design, and `verdict` is chain-authored with no engine reading, so the
   literal is deliberately a copy rather than an import: `harness/` is flume's
   own opinion and an example consumer chain must not reach into it. Worth a
   look if the authoring page's "the package's own gates spell that zero"
   sentence ever becomes a claim about what every chain should spell — that
   would be convention in the page, and the fix is the page, not the example.
