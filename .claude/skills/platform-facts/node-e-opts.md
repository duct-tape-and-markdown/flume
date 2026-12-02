<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# `node -e <code>` parses later `--opts` as node's own

`node -e <code> --reporter=json` exits 9, `bad option`, before the code
runs: node reads options after `-e` as its own until the first non-option
positional, and none after it. `node -e <code> run --reporter=json` exits 0
with the flag in `process.argv`. So a fixture standing in for a tool as
`process.execPath -e …` needs `--` ending its own arguments only where the
flags a runner appends are not led by a positional of their own, such as a
subcommand.

**Source:** Measured on node 22.21 and 24.21.
