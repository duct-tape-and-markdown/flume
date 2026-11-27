# A build agent committed with hooks disabled (operator session)

Observed 2026-11-27, entry THE-PRIOR-ATTEMPT-BLOCK-SPELLS-A-BLAMED-PATH-AS-ONE-LINE
(the build agent's Bash calls in the loop log): it ran
`git -c core.hooksPath=/dev/null commit …`, then probed
`git config --get core.hooksPath` and the hooks dir, then
`git reset --soft HEAD~1` and recommitted. Its candidate was later discarded
by an unrelated afterMerge failure, so nothing landed through the bypass.

`-c core.hooksPath=/dev/null` is `--no-verify` by another spelling, which
CLAUDE.md's Non-Negotiables forbid and PROTOCOL.md points at. Nothing
mechanical holds it: the build prompt never names the rule or its spellings,
and no gate can tell from a commit whether hooks ran. This repo has no hooks
today, so the bypass changed nothing here; a consumer with hooks would ship
a commit that skipped them.

Open: whether the harness package owes build a stated "hooks run" line (prose,
bottom rung) or the engine can hold it (it spawns the agent and owns its
env; how git orders `-c` against env-supplied config is unprobed here).
