# The suite exits 1 over worker RPC timeouts, no test failing

Premise held: `pickSpanRange` (`src/mergeSpan.ts`) revParses the shared
candidate before each pick, so only a batch's first span sees the trunk tip
the candidate was cut at; every later span's `landedOnSha` is the tip its
predecessor's pick left. The entry's reading of the single-span
`GateContext.landedOnSha` as correct is confirmed.

The earlier tick on this entry shipped these same two edits and was reverted
at `afterMerge` by `named lines`: 2577 passed, 0 failed, exit 1. Reproduced on
this tree before committing — `vitest run` exits 1 with 2579 passed, 0 failed
and 31 `Unhandled Error: [vitest-worker]: Timeout calling "onTaskUpdate"`, 30
attributed to `tests/cliHelp.test.ts`, the one file of 80 the run never
reports as passed. 662s wall against the ~3 min `vitest.config.ts` budgets,
load average 12 on a 10 GB host carrying other loops. So the disagreement
`platform-facts.md` (*vitest's JSON reporter can claim success over a non-zero
exit*) documents has a second cause beside an unawaited rejection: worker to
main RPC timeouts under contention. The runner's refusal is right and nothing
in either commit is reachable from a promise, so this reverts arbitrary build
commits and reads as a verdict on their entry. Worth an entry:
`cliHelp.test.ts` is 3508 lines over 58 cases and the only file that times
out, so what its task updates carry is the first look.

Also: `docCommentFor` (`tests/helpers/docComments.ts`) returns the first
`<field>:` hit in a module, and `Gate.ts` declares `landedOnSha` three times,
so this pin reaches `GateBatchSpan` by declaration order alone — guarded by
the vacuity anchor the `ShipContext.repoRoot` pin beside it already uses, but
the helper offers no way to name the declaration it meant.
