<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# vitest fails a case or hook that finished past its timeout, synchronous work included

A timeout timer cannot fire while synchronous work holds the thread, so
vitest 2.1.9 passed a case or hook whose synchronous body ran past its
timeout and settled before the timer got its turn. vitest 5.1.2 checks the
deadline when the body settles and fails it with `Test timed out` or
`Hook timed out` all the same. A whole-repository TypeScript program scan
is synchronous and its cost grows with host load, so it fits the 5 s case and
10 s hook defaults on a quiet host and fails beside a running loop. Give such
work a budget of its own (`PROGRAM_SCAN_BUDGET_MS`,
`tests/helpers/repoProgram.ts`) rather than raising the defaults that time
out a hung wait.

**Source:** Read in vitest 5.1.2's bundled `withTimeout` (vitest-dev/vitest#2920), and measured 2026-12-10: an export scan at 6.3 s passed on 2.1.9 and failed on 5.1.2; a citation-scan hook failed at 10 s on 5.1.2 under a loop's load.
