# One test file sets every merge's wall clock (operator session)

The judge's full-suite run is the merge cost: a median of 266 s per entry and
a p90 of 367 s (`tick-verdicts.jsonl`, single-entry build verdicts). Measured
on this host (16 cores, 15.5 GB, both loops idle, warm tree, 2948 tests
green on every run):

| maxWorkers | wall | sum of file times | sum / workers | cli.test.ts | peak extra RAM |
| ---------- | ---- | ----------------- | ------------- | ----------- | -------------- |
| 4  | 215 s | 724 s | 181 s | 213 s | +2.4 GB |
| 8  | 223 s | 818 s | 102 s | 221 s | +3.4 GB |
| 12 | 227 s | 904 s |  75 s | 225 s | +4.3 GB |
| 16 | 228 s | 979 s |  61 s | 226 s | +5.4 GB |

vitest runs a file's cases in sequence, so the slowest file is a floor on the
wall time. That file is `tests/cli.test.ts`: 210 cases, each spawning the
real CLI, about 215 s at every worker count. Next are
`tests/Dispatcher.test.ts` (188 s) and `tests/cliHelp.test.ts` (163 s). The
next-slowest file after those is 37 s. Raising `maxWorkers` alone buys
nothing, because the floor stays. Splitting alone buys about 15% at 4
workers, because the spread of work across files (181 s) becomes the limit.

What the numbers support, in order:

1. Split the three files by subject so no file runs past about 60 s. This is
   behavior-free, and the suite's test count holds the move.
2. Then measure again, and raise `maxWorkers` in `vitest.config.ts` to 8
   only if the measurement shows the gain. The projection is about 110 s
   wall per merge. It is a projection, not a measurement. At 8 workers the
   suite peaked at +3.4 GB here. The config comment's condition for raising
   it, that wall clock hurts more than headroom, holds on this host.

Do not move a test out of the default lane to buy time. A check moved to CI
turns a revert into a report.
