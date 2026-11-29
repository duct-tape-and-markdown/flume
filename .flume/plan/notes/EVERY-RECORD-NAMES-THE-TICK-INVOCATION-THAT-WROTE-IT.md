# The record's writer is told once, where the dispatcher is built

Shipped as the entry's `interface` states: `DispatcherOptions.tickId` →
`PriorAttemptStore` → stamped by `write`, optional on the envelope and at the
store, rendered on the anchor line only when present.

**The mint moved up, and that widened a refusal.** The identity has to exist
before the dispatcher does, and the dispatcher is built in
`src/cliRunContext.ts`, so the `FLUME_TICK_ID` decode moved there from
`src/cliTick.ts` — one decode, one home, the rule that file's own doc already
cites. Consequence: the present-and-empty refusal now also fires for `flume
render` and `flume loop`, not just `flume tick`. That is the shape
`FLUME_TIP_CLAIM_HELD` already has in the same function, so I took it as
entailed rather than as new policy — but `spec/cli.md` names neither var's
refusal per verb, and if the human wants the refusal tick-scoped, the fix is a
tick-only decode and a `tickId` the verb passes to a dispatcher it builds
itself.

**Nothing in the engine compares the field yet.** `spec/loop.md` says a reader
asking whether a refusal came from its own run's engine compares the tick id;
that reader is a chain's (`TickContext.priorAttempts`), and no `src/` or
`harness/` predicate reads it. Worth plan knowing before someone files "dead
field".

**Citation-pin spelling, measured here (tests/commentCitations.test.ts):**
`` `FLUME_TICK_ID` (`src/cliRunContext.ts`) `` is read as an
identifier-with-path pair and reds, while
`` (`FLUME_TICK_ID`, `src/cliRunContext.ts`) `` on the same line does not.
Both spellings read identically to a human, so the comma form is the one that
survives for an env var or any other non-declaration token. Not a finding
against the pin — just the respelling the next tick will need.

Tests: the record/verdict join runs through the real CLI in
`tests/cli.test.ts` — the verdict half exists nowhere else.
