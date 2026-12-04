# status --json: one read, two renderings

Finished: STATUS-JSON-RENDERS-THE-REPORT-AS-ONE-OBJECT, STATUS-READS-ITS-STATE-ONCE-INTO-ONE-REPORT

Three readings the cited section underdetermines, spelled as string sentinels
on the `pending: "unparsable"` precedent. Each is a key whose row has more
arms than the section's sentence names:

- `lastRunEnd` reads `"unreadable"` for a record present and unparsable, and
  `"died-unrecorded"` beside a stale loop lock. Reporting an earlier run's
  record there while the row says the current run died unrecorded would be the
  two forms disagreeing.
- `friction` reads `"unreadable"` where the row says so.
- `friction` reads `null` for a declared channel holding nothing, since the
  section says "the count the row prints, null when the row is silent" and the
  row is silent at 0 — so undeclared and empty are one value. A reader asking
  "how many notes await" cannot tell them apart; `0` would.

The one-read ruling retired a standing behavior, and two cases asserted it
positively rather than only negatively: the pending-queue refusal held that
"the rows above the queue are not withheld", and the closed-stdout refusal
armed on a refusing run having already written its listing. Both re-authored
against the new ruling (a refusal precedes every row), the second losing its
"writes, then refuses" arming — no verb in the tree has that shape now, so
what it holds is the code and the stderr report surviving a destroyed stdout.

`.temper/lock.toml` fingerprints `src/cli.ts` (`root/tool/flume`), so every
build tick that touches that file leaves `temper guard` reporting
`root.fresh` on every later tool call, and `.temper/**` is outside the build
fence — only an interactive session can re-emit. The same shape as the last
build commit on that file; naming it in case the re-emit is being missed.
