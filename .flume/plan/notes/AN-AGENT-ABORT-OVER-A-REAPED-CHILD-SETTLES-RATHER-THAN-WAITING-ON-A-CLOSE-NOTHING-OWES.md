# An agent abort settles at the teardown's own verdict

Shipped. `onAbort` (`src/claudeCode.ts`) reads `terminateProcessTree`'s
delivered boolean and rejects on `false`: over a reaped child no `exit` is
owed and the `close` a grandchild holds may never come, so the abort settles
on the decision already made. The delivered arm still waits for `close`, with
what that wait buys stated at the site (no writer under the state root when
the claim goes), and the unreachable writer declared with this refusal as its
bound — the same shape 5afe5323 landed at `runInlineExec`.

The ending derivation moved to one home, `statedEnding`: the `close`
arguments on the settling path, the reaped child's `exitCode`/`signalCode` on
the abort path. Both can hand back `undefined` where the type says otherwise
(a one-argument `close`, a child reaped before node recorded either field), so
it discriminates on the value, not the declared nullability.

Two prose collisions fixed in the same edit rather than left standing:
`AgentInvocation.signal` (`src/Agent.ts`) stated the seam contract as "settles
on that tree's exit", which both forbade this settlement and misnamed the
event the provider has always used; it now reads "that tree's own ending" and
names the reached-nothing case. And the abort family's old case title claimed
"the aborted tree has exited" over a body that only ever emitted `close`
(*A green verdict is proven non-vacuous*, the title bullet) — replaced by the
pin, which now emits `exit` first and asserts nothing settled.

Not touched, and the one bound left: nothing here times the grandchild out.
A tool or MCP server holding the pipes past a *delivered* teardown still
withholds `close` until the escalation's SIGKILL reaches the group, and on
win32 there is no group, so that writer is unreachable by design
(`src/processTree.ts`). The dispatcher's `tickTimeoutMs` remains the only
bound on that arm.
