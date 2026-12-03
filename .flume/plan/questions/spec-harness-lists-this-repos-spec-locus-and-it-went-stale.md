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

## The sibling half

`docs/INTENT.md:22` carries the same list (`spec/`, `.claude/rules/`) inside
build's fence, filed as
`DOCS-INTENT-POINTS-AT-THE-DECLARED-SPEC-LOCUS-INSTEAD-OF-LISTING-IT`. A ruling here
should land both ways; if option 1 wins instead, that entry wants rewriting to
match before it ships.
