# A self-running module the chain's own graph imports runs twice

Shipped: every plan slice's agent carries the queue's post-write check
(`harness/queueWriteHook.ts`), the engine's hook surface carries it, and the
pending gate is untouched.

**The pattern worth keeping.** The check loads the consumer's chain, so the
queue is decoded by the extension that chain's own gate will use — the
package's fields plus whatever `entryFields` a consumer added. A hook
composing only the package's extension would refuse a consumer's own field on
sight while the commit gate passed it. But loading a chain re-imports every
module the package ships, so a runnable module inside that graph re-enters its
own `main` in the process already running it, over a drained stdin — measured
here as a second refusal line reading "Unexpected end of JSON input". The fix
is the split: the script (`harness/queueWriteCheck.ts`) is imported by
nothing, and its command is composed from its sibling's path
(`siblingScript`, `src/selfScript.ts`) with a loud absence check standing in
for the import. Any future hook that loads a chain needs the same shape.

**Measured cost.** One chain load per write under the queue — 2.9s on this
host against this repo's real chain, probed. A slice's other file writes cost
a node start that reads the path and stops; the matcher narrows the event to
`Write|Edit|MultiEdit`.

**The gap the gate still covers.** A queue write the payload names no path for
— a shell heredoc over an entry file — is invisible to the check. The commit's
schema gate is the only reader of that write, which is what it is still there
for.

**Engine side.** `src/budgetHook.ts` composed its own interpreter, tsx loader
and module path; that composition is now `src/selfScript.ts` with both hooks
on it, so the three platform facts it carries have one home. The budget hook's
argv is unchanged.
