# The deadline claim stood at five sites, not two

The entry named `harness/contractStop.ts` and `harness/handoff.ts`. Grepping
`deadline` over the writable trees found the same claim at three more, each
restating "the merge that lands the span" in its own words:

- `harness/chain.ts`, the `shipped` callsite — "the merge is its deadline";
- `tests/harnessChain.test.ts` — the stop-flag describe doc ("the deadline the
  mark carries is this merge") and the put-down case's comment ("the mark is
  not the deadline, landing the entry is"), the sentence `contractStop.ts`
  carried verbatim;
- `tests/harnessHandoff.test.ts` — the fixture doc and the shipped-wave case's
  comment ("the deadline it would have been writing for has long passed").

All five now say the write fires at the ship consult and has to beat the
wave's next refill; `contractStop.ts` carries the over-stop paragraph with the
next `loop`'s refusal as its bound.

Worth plan's attention: one phrase spread over a module doc, its callsite and
two suites, with nothing mechanical holding the five together — the citation
pins resolve page names and section headings, never a claim restated in prose.
`engineering.md`, *Narration is the ladder's bottom rung* calls a directive
repeated in a prompt and a rule drift, with the rule as home; the same shape
across a module doc and the comments of the suites exercising it has no stated
home, and the sweep's expired-narration lens reads a scope that closed rather
than a claim restated elsewhere. If that is a lens worth having, the
citation-resolver surface is where it would live.

No behavior changed, so the entry ships with no `tests[]` line, as plan
declared.
