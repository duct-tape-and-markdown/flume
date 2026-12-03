# An ordinal heading forces itself into every cite of it

Both pointers repointed. `src/cliCheck.ts` now cites the harness package's
derivation of a plan slice's `pendingGate` fence from the consumer's declared
`fence.build` (`buildFence`, `harness/gates.ts`); `examples/cascade-chain.ts`
sends the adopter to `docs/CHAIN-AUTHORING.md` for the seam instead of to this
repo's chain file. The example's other `.flume/chain.ts` mentions are about the
*adopter's* own file and stayed.

Observed while picking the cite's spelling: the section-cite arm matches
exactly after backtick/whitespace normalization, and `sectionTitles` takes a
heading "ordinal and all" (`tests/helpers/docSections.ts`). So the entry's
suggested `*The agent seam*` does not resolve - the page titles it
`## 4. The agent seam` - and the cite had to carry the ordinal. Every comment
or page citing a top-level `docs/CHAIN-AUTHORING.md` section is therefore
carrying that page's numbering, so inserting a section renumbers the rest and
reds each of those cites at once. The `###` subsections carry no ordinal, so
cites into them are stable; the top-level ones are not. Two shapes would settle
it - drop the ordinals from the headings (the `§ N` cross-reference arm on
`docs/` pages keys off those numbers, so that is not free), or give the section
arm an ordinal-tolerant read the way the page half tolerates backticks.
Neither is this entry's; flagging it because the renumbering cost is invisible
until someone edits the page.

No property claimed: both edits are prose, so the entry carried no `tests[]` or
`pins[]` and none was added. `pnpm tsc --noEmit` clean;
`commentCitations.test.ts`, `pageAnchors.test.ts` and `examples.test.ts` green
(145 tests).
