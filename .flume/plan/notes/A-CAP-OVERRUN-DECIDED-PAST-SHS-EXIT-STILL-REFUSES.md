# A cap overrun past `sh`'s exit settles at the teardown's own verdict

Shipped. `terminateProcessTree` (`src/processTree.ts`) now returns whether the
SIGTERM was delivered, so the reaped-child predicate stays at its one home and
the refusal site reads it instead of re-deriving `exitCode !== null` beside the
module (*The fix lands at the mechanism*). `runInlineExec` rejects on `false`:
no `exit` is owed, so the decision is the settle. The writer a teardown past
that exit cannot reach is declared at the site with this refusal as its bound.

Observed, one rung up and not touched here: `src/claudeCode.ts` settles the
agent invocation on `close` — the abort path included, which waits for the
same event after signalling the group. `close` needs every writer on the pipes
to let go, so an agent reaped while a grandchild holds them withholds the
settlement forever: the wedged-MCP-child case `platform-facts.md` already
names, with `--strict-mcp-config` as the only thing narrowing it. That is this
entry's defect at the agent seam, and it is the same question — which event the
refusal settles on — rather than a missing fact, since the teardown's verdict
is now readable there too. The dispatcher's own timeout is the only bound.

`src/gateDeadline.ts` is clean on this: nothing there settles on the teardown,
`execFile`'s promise rejects on its own, and the `exit` listener only cancels
the escalation.

The new case carries a 20s budget of its own rather than the file's
`SPAWN_BUDGET_MS`: the defect is a render that settles neither way, so a
regression pays whatever timeout it is handed, and two minutes per run is the
price of inheriting the file's.
