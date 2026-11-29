# The gate deadline bounds children, and a gate can still hang between them

Shipped as filed: `GateDeadline.bound` (`src/gateDeadline.ts`) now rides the
signalled child's `exit`, reading `terminateProcessTree`'s boolean as the
"is an exit still owed" instrument the sibling already documents. Two
adjacent gaps found on the tree while there, neither in the entry's scope.

**A grandchild can hang the gate with no deadline left to fire.** `bound`
clears its timer at the child's own `exit`. So a gate command whose child
exits *inside* the deadline while a reparented writer still holds the
inherited stdout has no armed timer: `execFile` resolves on `close`, that
writer withholds it, and the invocation hangs unbounded — the exact shape
`tests/Prompt.test.ts`'s endless-writer cases pay for at the inline-exec
cap, here with no refusal behind it. Reachable on every host.

Candidate fix, if plan wants it: leave the timer armed past the child's
`exit`. The reaped-pid hazard the clear exists for is already closed —
`signalProcessTree` refuses a child whose `exitCode`/`signalCode` is set, so
a timer firing over a reaped child takes the `false` arm this entry added and
refuses on the decision itself. That is what the new `pins[]` case already
exercises. It is a behavior change for chain authors (a gate still draining
pipes at the deadline would start losing), so it wants a ruling, not a
build tick's judgement.

**`disarm()` drops the bound on a gate's other children.** On breach it
clears every armed timer, so a gate that spawned two children concurrently
leaves the sibling live under the gate's cwd — this entry's class, one child
over. No gate in this repo spawns concurrently today, so debt rather than a
defect that bites.

Incidental: `tests/subprocessHelper.test.ts`'s wrapper scan caught a draft
spelling `promisify(execFile)` in the new cases. They now go through `exec`
(`tests/helpers/subprocess.ts`), whose `.child` the claim is read off.
