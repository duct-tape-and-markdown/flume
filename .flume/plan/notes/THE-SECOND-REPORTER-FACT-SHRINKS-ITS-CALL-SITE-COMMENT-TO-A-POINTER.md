# The shrink re-homed a second cite the entry did not name

Done as filed: the append's comment in `harness/vitestRunner.ts` keeps the
decision (two reporters, what each is for, that the second writes no file so
the report read back is still the JSON one) and points at
`platform-facts.md`, *vitest's JSON reporter can claim success over a
non-zero exit* for the provenance — both streams carrying only `JSON report
written`, `dot` as the quietest printer, vitest 2.1.9 — all dropped.

Observed while shrinking: `readRun`'s comment was not only crediting the
append, it was also restating the page's **first** half — "the report is
computed from the files that reported, and the status is the whole
process's" — the measurement that paragraph has owned since before
61c75649. The naive shrink would have left that restatement standing at the
site that actually decides on it while the append site pointed at the page,
so `readRun` now cites the page for the measurement and keeps *Loud or
nothing* for the refusal it makes on it. Same section, same page, one
sentence plan did not file.

Still unshrunk on this page's neighbours: I did not sweep the other
`platform-facts.md` sections for call-site restatements, so if 860e6422's
inbox record is drained there may be siblings of this shape left. The
pattern to look for is a comment stating *how a tool behaves* rather than
*what this site decided because of it*.

No test or pin: the change is comment text. The citation pins
(`tests/commentCitations.test.ts`, `tests/pageAnchors.test.ts`) resolve both
new `(page.md, *Section*)` pairs, so a renamed section cannot leave them
standing. Full default suite green (81 files, 2687 passed).
