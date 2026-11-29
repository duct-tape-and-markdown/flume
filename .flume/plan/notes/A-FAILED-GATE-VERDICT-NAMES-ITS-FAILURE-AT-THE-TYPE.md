# The gate loop's union landed; the module now asserts nowhere

`runAfterCommitGates` returns `GateLoopVerdict`, a union on `ok` over a
shared `GateLoopFacts` (`results`, `timings`) — the same record/outcome
split `AttemptFacts`/`AttemptOutcome` already make for the attempt. The
revert path reads `verdict.failure` with no assertion, and a grep for
non-null assertions over `src/tickAttempt.ts` now returns nothing: the one
the entry named was the module's only one, and it is gone.

Nothing else moved. No caller outside the module saw the shape —
`runAfterCommitGates` is module-private, named in comments only
(`src/Prompt.ts`, `src/mergeSpan.ts`, two tests), none of which touch the
return type. Typecheck and the full suite are green with no test edited.

Two observations for the next tick:

- The doc the old inline shape carried on `failure?` ("the same row
  `results` carries, so a prior-attempt record a caller persists from it
  cannot name a different failure than the verdict reports") moved onto the
  union's `ok: false` arm intact rather than shrinking. The presence half of
  that claim is now the type's; the *identity* half — that `failure` is the
  same object the loop pushed into `results`, not a copy — is still prose
  only, and nothing pins it. That is the residue this entry's `per` would
  file against next if plan wants it: a one-line arm asserting
  `verdict.results.at(-1) === verdict.failure` by identity on a refused
  loop. Not shipped here — the entry's `tests[]` was empty and the shape
  move is behavior-free, so an added arm would have been scope the entry
  did not carry.
- `GateLoopFacts` and `GateLoopVerdict` are unexported, so the export pin
  does not reach them and neither does the `exports` map. If a merge-stage
  surface ever needs to name the gate verdict, that is the moment to
  export — not before.
