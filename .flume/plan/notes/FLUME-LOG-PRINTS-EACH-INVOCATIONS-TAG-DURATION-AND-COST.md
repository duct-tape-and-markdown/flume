# log's spend line shipped; one engine-authored spelling was needed

Shipped: `formatTickVerdictLine` gained `agents=[<tag> <secs>s $<cost>,...]`,
one segment per `invocations[]` row, each field omitted where the row carries
none. Two surfaces beyond the entry's prediction also stated the human form's
field roster and were updated with it: `src/cliHelp.ts` (`log`'s `--help`
body, which spec/cli.md calls the authoritative statement of the surface) and
`docs/CLI.md`'s shape line plus example. Neither is pinned by a test; the
roster is prose in three places and drifts by discipline alone - a candidate
for a cheap agreement check if plan wants one (the help body and docs section
are both already read by tests/cliHelp.test.ts for other properties).

One decision the spec underdetermined and I made rather than parked: a row
where the agent reported neither duration nor cost and carries no entry tag
(every `AgentUsage` field is optional, so this is reachable) would render as
an empty segment, making an invocation that said nothing about itself
indistinguishable from no invocation. It renders `-` instead
(`engineering.md`, *Loud or nothing*). Spelled in the doc comment, the help
body, docs/CLI.md, and covered by the omits-a-field test. If plan or the human
wants a different placeholder, it is one literal in
`invocationSegment` (`src/cliVerdict.ts`).

Also folded the seconds/dollars spellings out of `phaseUsageSegment` into
`seconds()`/`dollars()` so the loop summary's totals and a log row's share of
them are spelled identically.
