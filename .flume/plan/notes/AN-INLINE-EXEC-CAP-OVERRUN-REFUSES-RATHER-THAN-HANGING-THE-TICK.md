# The cap's teardown reaches the tree; three facts it turned up

Shipped: the span spawns through `spawnProcessTree`, the cap calls
`terminateProcessTree`, and the refusal settles on `exit` rather than `close`.

1. **`child.killed` is an instrument the group signal does not set.** Node
   sets that flag for `ChildProcess.kill` alone, so the standing case "an
   inline-exec span aborted at the output cap rejects only after its killed
   child has exited" red on an unchanged behavior; its assertion moved to
   `child.signalCode === "SIGTERM"`, which reads how the child ended rather
   than that a method was called. Any other site moved onto `processTree.ts`
   will red the same way, and the respelling is the fix, not the site.

2. **win32 still leaks the writer at a cap overrun, by design.** No process
   group to signal and SIGTERM maps to TerminateProcess, so the forked writer
   outlives the span; the `exit` settle is what keeps the refusal arriving
   there. The leaked process holds its cwd, which is a tick worktree on that
   host — the new fixture works around it with `cd /`, the engine cannot.
   If a win32 cap overrun is worth bounding, the only lever I see is a
   job-object teardown at `src/processTree.ts`, which is an entry of its own.

3. **The teardown's grace is the engine default here, not the chain's.**
   `terminateProcessTree` takes `DEFAULT_KILL_GRACE_MS` because `renderPrompt`
   has no `supervisorPolicy` in scope — the dispatcher threads
   `killGraceMs` to `claudeCode.ts` and `gateDeadline.ts` and not to the
   render. Left unthreaded deliberately (the simple solution); if a chain's
   declared grace is meant to govern every bounded teardown, the render is
   the one place it does not reach, and that is a surface gap rather than a
   defect in this entry.

The tree-reach half is pinned posix-only, with its row in
`tests/helpers/host-declarations.json`; the refusal runs on every host.
