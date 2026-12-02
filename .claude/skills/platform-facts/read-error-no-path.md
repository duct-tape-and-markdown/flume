<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A read that fails after the open names no path

An fs failure node raises after the open succeeded carries the syscall that
failed on the descriptor, not the path the caller passed: `readFile` or
`readFileSync` on a directory rejects with `EISDIR: illegal operation on a
directory, read`, `syscall: "read"`, `err.path` undefined, and no path in the
message. A failure at the open — `ENOENT`, an `EACCES` the open catches —
carries `path` and spells it. The split is which syscall failed, not which
errno came back, so it holds on every host: an `EIO` mid-read drops the path
the same way. So a
per-file reader that rethrows states the path it read, or the operator is
handed a bare errno under a state root that may be relocated; and a test
asserts the reader's own refusal, never the errno, which would pin one host's
accident. The fact expires when node attaches the path to a post-open failure.

**Source:** Measured on a directory read, node 22 and node 24.21.
