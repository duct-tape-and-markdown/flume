<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# MSYS2 corrupts non-ASCII in argv; use stdin

`execFile("sh", ["-c", cmd])` fails for **any non-ASCII byte anywhere in
`cmd`** — bare, single-quoted, and double-quoted alike; `é` fails as readily as
`—`. Quoting is not implicated.

Nor is byte encoding: under `LC_ALL=C.UTF-8` the bytes arrive intact and the
command still fails. The damage happens inside MSYS2's re-parsing of the
Windows command line, which Node cannot influence from the spawn side.

Measured alternatives:

- `windowsVerbatimArguments` and `shell: true` — **exit 0 with empty stdout.**
  The silent-wrong-answer mode, worse than a visible failure.
- **stdin** — correct, non-ASCII intact. Note `sh` then consumes stdin.
- temp script file — also correct; buys stdin passthrough at the cost of
  file lifecycle and cleanup-on-crash.

Pass shell commands through **stdin**. Locale and argv-encoding fixes are
measured non-viable; do not re-propose them.

**Source:** Measured: the alternatives listed, and the locale and argv-encoding fixes found non-viable. No MSYS2, node or host version recorded.
