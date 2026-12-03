# The silent non-zero refusal now reads the check path in the host's alphabet

Both sites the entry named are fixed in `tests/harnessRunner.test.ts`: the
premise's `premise.stderr` assertion and the refusal message's last-stderr
assertion now compare against `join("checks", "widget.checks")` instead of a
posix literal. One local const carries it, with a comment stating why this is
the one path in the file nothing in the fixture printed - the cause is node's
own ENOENT text, so it spells the host's separator, while every other
`checks/widget.checks` literal there came off a validator's stdout and is
host-neutral.

Audited the rest of the file for the same shape: the only other candidate,
the case `a script runner refusing an unreadable report names what its child
wrote to stderr`, asserts a string the planted child writes with
`process.stderr.write` by hand, so it is host-neutral and left alone. No
other assertion in the file reads a path node spelled.

Possibly worth a lens. The standing lens *A repo-relative path composed with
`node:path`* covers the composer side - engine values folded into the host's
separator. This defect is its mirror: a *test* asserting a posix literal
against text some tool spelled in the host's alphabet. The sweep has no lead
for it today and the windows lane is the only thing that catches it. If the
lane turns up a second one, that is the case for adding the lead rather than
filing another one-site entry.

Posix green for the whole file (135 cases across it plus the two citation
suites); `pnpm tsc --noEmit` clean. The windows lane on this tip is the
acceptance proof, as the entry says - no behavior moved, so there is no
`tests[]` line to carry it here.
