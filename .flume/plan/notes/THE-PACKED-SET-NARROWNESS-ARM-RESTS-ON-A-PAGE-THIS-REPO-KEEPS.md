# The narrowness half now reads the spec corpus, and the PRD page has no citation left

Shipped: the no-disk-fallback half moved out of the `*.md`-resolution arm into
its own case, titled "the repo packed set omits a spec page this checkout
holds", and it reads the whole top-level corpus off disk rather than one page —
the pack carrying any spec page reds it, naming each. Mutation-checked: adding
`"spec"` to the manifest's `files` reds it with all eight pages named.

Durability was the point: the old arm named a `docs/PRD-*` draft, a working
document, so a move of that page would have turned the claim vacuous while
staying green (it asserted the page *on disk* first). The corpus is permanent
by `CLAUDE.md` and by what the harness spec says ships.

Two observations:

- That PRD page is now named nowhere in the tree outside this entry's own
  pending record — not the CHANGELOG, which names only the glob. The page is
  still on disk. Whether a working draft belongs in `docs/` at all, now that
  nothing cites it and the `!docs/PRD-*.md` entry fences the directory for
  future drafts, is a question the move-to-private-context commit left open; I
  did not retire the page, since the entry's `files.retire` was empty and
  `docs/` content is not this entry's subject.
- The manifest's `!docs/PRD-*.md` entry is now exercised by the fixture arm
  alone (negation-honoured, `tests/commentCitations.test.ts`). That is the
  right home — the fixture manifest states the negation on purpose — but
  nothing now pins that *this* repo's manifest subtracts its PRD drafts. If
  that fence matters as live behavior rather than a standing precaution, it
  wants a case naming the glob, not a page.
