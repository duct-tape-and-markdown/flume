<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# vitest's JSON reporter can claim success over a non-zero exit

The JSON reporter computes `success` from the files that reported, and
vitest's unhandled-error check sets the exit code afterwards: a suite whose
every assertion passed while a rejection nobody awaited surfaced reports
`success: true` and exits non-zero. A runner reading the report alone
would hand a judge a green over a run vitest itself refused. Read the
status beside the report and refuse a success the exit contradicts — the
shipped vitest runner does. The fact expires when
a vitest folds unhandled errors into `success`, at which point the fixture
that produces the contradiction (`UNHANDLED_TEST`,
`tests/harnessRunner.test.ts`) stops producing it and its case reds with
nothing wrong in the runner.

The report is also the wrong place to look for **what** vitest refused
over: under `--reporter=json` alone the unhandled-error account is in no
field of the report and on neither stream, which carry `JSON report
written` and nothing else. So the status read above is enough to refuse and
not enough to name a site, and a refusal that quotes the run needs a second
reporter beside the JSON one: the quietest that prints the `Unhandled
Errors` block, on stderr, writing no file of its own (`dot`). It is held by the case that asserts the absence off the real
writer. This half expires on its own trigger: a vitest that prints the block
under the JSON reporter alone makes the appended reporter dead weight, and
that case reds there.

**Source:** Measured on vitest 2.1.9, and again on 5.1.2 (2026-12-10, the premise cases in `tests/harnessRunner.test.ts`): the `success` over a non-zero exit, and the unhandled-error account absent from the JSON report and both streams.
