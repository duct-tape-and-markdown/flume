# The operator defers the base-run entry to a later run

Operator direction for the next run, not a finding against the entry's substance.

`A-BASE-RUN-THAT-COULD-NOT-COLLECT-A-FAILING-FILE-IS-NOT-A-RED-BASE` should go
`deferred`, with a reason saying it waits for a later run. This run is opened
only to drain the windows-lane test record filed beside this one
(`2026-12-03-the-silent-non-zero-refusal-test-asserts-a-posix-path-in-nodes-enoent-text.md`).
Trunk is red on windows until that ships.

Why: the entry came from the sweep, not from anything met in use, and the
desk scoped this relaunch to the red lane alone. The entry's diagnosis stands.
Reopen it on the next run that is not scoped to a repair.
