# Two one-speller scans now spell the same tree set by hand

Shipped: `CHAIN_REL` is gone from `harness/init.ts` (the write list reads
`CHAIN_MODULE_NAME` from `src/paths.ts`), and the scan in `tests/paths.test.ts`
reads `src/`, `harness/` and `examples/`, with a per-tree non-vacuity pin so a
tree the scan never opens cannot report one speller. Red on the base with
`['src/paths.ts', 'harness/init.ts']`; the whole suite is green.

Observed, for the sweep's derived-state lens: `tests/paths.test.ts` now holds
**two** source scans that each spell the tree set `["src", "harness",
"examples"]` by hand — the one this entry widened and the separator-fold pin
below it ("the separator fold is spelled once, in paths.ts"). They share the
`> 20` floor and phrase the same failure two ways. One helper — the shipped-tree module listing — would be the home, and a third scan
is the point at which this costs something. Not queued here: the restatement is
test-local, behavior-free, and a helper landing in the same commit as a widened
pin would have put the pin's own red under a hand it had just moved.

Observed, unqueued: the sibling scan `STATE_ROOT_NAMES owns the tick-verdict
filenames` still reads `src/` alone. Its title claims no tree, so it is honest
rather than mislabelled, and grep finds no `"tick-verdict"` or
`"tick-verdicts.jsonl"` literal in `harness/` or `examples/` on this tick — so
widening it would be precision with no measured drift behind it
(`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*: an arm
is a generator of the next). It becomes a finding when a second speller for
those names is measured outside `src/`.

Also re-homed: `CHAIN_MODULE_NAME`'s doc said "nowhere else in `src/`", which
the widened pin makes narrower than the truth; it now names the trees the
package ships and cites the adoption verb as the third reader.
