<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A package-manager shim carries the manager's state into a gate

`pnpm exec tsc` runs under pnpm's own configuration — build-approval state,
workspace resolution — which is not the gate's subject and can differ between
a fresh worktree and the primary checkout. Two consumer chains independently
moved their gates to the binary itself for this reason.

Invoke the tool, not the manager, where the verdict must not depend on manager
state: `node node_modules/typescript/bin/tsc --noEmit`.

**Source:** unverified — no document, probe or pnpm version recorded; observed as two consumer chains moving their gates to the binary.
