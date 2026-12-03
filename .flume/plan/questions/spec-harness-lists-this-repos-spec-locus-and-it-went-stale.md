# `spec/harness.md`'s `specLocus` row lists this repo's globs — drop the list?

The `What a consumer declares` table reads:

> | `specLocus` | Where a `per` cite may point: a list of path globs (this
> repo: `spec/**`, `.claude/rules/**`). The `per` gate resolves against it and
> the sweep's posture pages. |

That parenthetical is now two of four. `4c4c8cb` made each engineering rule
and each platform fact a topic under `.claude/skills/`, and the rule pages
ratify the consequence — "Its full section is a topic of the `engineering`
skill, and a `per` cites that topic" (`.claude/rules/engineering.md`,
*Engineering shape*; same sentence on *Platform facts*). A `per` can only
cite a topic if the locus covers it, and `.flume/declaration.ts` duly
declares four globs: `spec/**`, `.claude/rules/**`,
`.claude/skills/engineering/*.md`, `.claude/skills/platform-facts/*.md`.

No flume phase can repair the sentence: `spec/**` is outside build's fence and
outside every plan slice's, so this file is the handoff.

## The options

1. **Update the list** to the four globs the declaration holds.
2. **Drop the parenthetical.** The row keeps "Where a `per` cite may point: a
   list of path globs."

## Recommendation: drop it

- The declaration owns the value, and this is the shape
  `.claude/skills/engineering/derived-state.md` names: "The artifact that owns
  the fact is the only one that states it; everything else points." The row
  has one on-disk source two directories away.
- `spec-writing.md`, *A claim names behavior, never location* admits the
  **field** — public surface — not one consumer's value for it. The
  reference consumer's locus is not engine behavior, and the sweep's posture-page list in the same
  declaration gets no such parenthetical.
- It went stale on the first locus change after it was written, and option 1
  buys only the interval until the next one.

## The sibling half is closed; this row is the last copy

`docs/INTENT.md:22` carried the same list (`spec/`, `.claude/rules/`) inside
build's fence. 18e82535c shipped
`DOCS-INTENT-POINTS-AT-THE-DECLARED-SPEC-LOCUS-INSTEAD-OF-LISTING-IT`: the
Provenance bullet now names `.flume/declaration.ts` as the site and
enumerates nothing.

So this row is the only remaining copy of this repo's locus value in a human
surface, and the handoff is no longer two-sided. Re-verified on the tree: a
search over `docs/` and `README.md` for the locus globs and for `specLocus`
turns up only page-specific cites, the field named with no value
(`docs/LAYERS.md:58`), an example chain's own locus
(`docs/CHAIN-AUTHORING.md:363`), and the historical `MIGRATING-*.md` pages —
no second copy inside build's fence.

That lands on the options above rather than leaving them even: option 2 is
the shape already on disk one directory over, and option 1 now means
*re-adding* a list to the INTENT bullet to keep the two surfaces matched,
against the pointing shape that just shipped. Option 1 for `spec/harness.md`
alone leaves the two human surfaces disagreeing about whether a locus value
is stated in prose at all.
