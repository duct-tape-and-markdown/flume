# The settle notice landed; the revert before it was not about it

**The notice fires on a rejected invocation too.** The spec sentence says
"settles"; a promise settles rejected, and the cause of the non-stream
output is the same either way. Pinned by an arm beyond the entry's lines
("a rejected invocation
that produced no stream-json event gets the notice too"). If resolution-only
was the intended reading, that arm is the one to flip.

**Two standing arms were asserting the misconfiguration as working.** The
default-tag helper and the CR-trimming arm were the suite's only
non-stream-json inputs, and both claimed the whole of stdout with `toBe`, so
the new line reddened them. The tag helper's subject was the tag, never the
parse-error leg, so it now drives a real `tool_use` event and keeps its
whole-output claim; the CR arm's subject *is* the passthrough, so it claims a
two-line count and reds on the base tree as a side effect. That the only
no-event streams in the suite were cases about something else is this
defect's own footprint.

**The prior tick's revert was host contention, not the change.** `named
lines` blamed `tests/harnessPackaging.test.ts` — trunk's missing
`docs/MIGRATING-0.25.md`, since fixed at `4ac777224` — and a blown 10s
`waitFor` ceiling in `tests/cli.test.ts`'s signalled-loop arm. Both files are
green on this tree (cli.test.ts: 223 passed, 242s). `WAIT_TIMEOUT_MS`
(`tests/helpers/waitFor.ts`) is sized for a node+tsx startup on a host
running one file; a fanout wave's afterMerge suite is not that host, and the
blown wait reverts an innocent entry. Candidate finding: that ceiling is
load-sensitive in exactly the lane the gate runs.

`docs/CHAIN-AUTHORING.md`'s decorator entry gained the behavior — it stated
the stream-json requirement and nothing about what happens without it. No
other consumer renders non-stream output: `tests/streamJson.test.ts` and
`tests/Dispatcher.test.ts` both feed real events.
