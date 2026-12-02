<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Git quotes porcelain output per subcommand and per config; `-z` is the one spelling right everywhere

`status --porcelain` C-quotes and octal-escapes a path
with a trailing space or a non-ASCII byte; `worktree list --porcelain` prints
both raw;
`show --name-only` leaves a space raw, quotes a non-ASCII byte unless
`core.quotePath=false`, and quotes a control character either way. A reader
assuming v1 quoting is wrong at one subcommand and a reader assuming raw bytes
is wrong at another.

Read every porcelain-shaped output NUL-separated (`-z`) and never parse quoting
by hand. `worktree list -z` is git 2.36+, which is the engine's git floor
(`spec/chain.md`, *The package a chain loads through*).

**Source:** Measured on git 2.43; git 2.36's release note (calls `worktree list --porcelain` printing raw paths a defect worked around by `-z`).
