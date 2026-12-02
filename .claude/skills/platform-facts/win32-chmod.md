<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# `chmod` denies nothing on win32

A POSIX permission bit is the suite's denial primitive — `chmod(dir, 0o000)`
to make a directory unreadable, `0o444` to make a file unwritable — and on
win32 it toggles the read-only attribute and denies nothing: every read
succeeds, every "unreadable" refusal case resolves instead of rejecting, and
a lane reads the loud-or-nothing posture as verified when it was never
exercised. Deny structurally wherever the code path allows it — a plain file
where a directory is expected, a directory where a file is expected — which
denies on every host and survives a root-run test. A `.git` gitfile naming a
missing gitdir is not one of them: on win32 it denies nothing. Wherever a case's arming can count
that it fired, the case asserts the count instead of reading its own planted
file back (`engineering.md`, *A green verdict is proven non-vacuous*). Where no structural
substitute exists, the case declares its host and skips on win32 with the
reason stated, never silently.

**Source:** Measured on the windows lane for the gitfile case; UNVERIFIED for the `chmod` claim itself (no document, probe or version recorded).
