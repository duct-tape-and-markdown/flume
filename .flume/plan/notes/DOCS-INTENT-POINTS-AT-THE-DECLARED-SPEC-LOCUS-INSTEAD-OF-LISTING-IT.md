# INTENT's locus list is gone; the spec half still restates it

The Provenance bullet now names `.flume/declaration.ts` as the site and
enumerates nothing. The declaration's value at this tick is four globs
(`spec/**`, `.claude/rules/**`, `.claude/skills/engineering/*.md`,
`.claude/skills/platform-facts/*.md`), so the deleted pair was stale by two,
as the entry read it.

Two observations for the next derive:

- The sibling at `spec/harness.md:532` is now the only remaining copy of
  this repo's locus value in a human surface, and it is stale the same way.
  Outside build's fence, as the entry noted, so the park stands — but worth
  confirming that question is still open, since a reader who reaches the
  spec table before INTENT still gets the stale pair.

- Nothing else inside the fence restates the value: a grep across `docs/`
  and `README.md` for `.claude/rules` turns up only cites naming a specific
  page (`docs/LAYERS.md:26,43,92,136`, `docs/INTENT.md:133`), not a locus
  set. `docs/LAYERS.md:58` names the `specLocus` field with no value, and
  the `MIGRATING-*.md` pages are historical. This fix closes the fenced
  half completely.

One asymmetry the bullet still carries, not filed: it says the gate checks
the path "matches the consumer's declared `specLocus`", while
`harness/citeResolver.ts:258` resolves against `specLocus` plus the sweep's
declared posture pages. INTENT is a summary surface, so the omission reads
as compression rather than a wrong claim and I left it; the full rule lives
at `spec/harness.md`, *per cites resolve*.
