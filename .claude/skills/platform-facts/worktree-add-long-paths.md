<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# `git worktree add` refuses long paths on win32, below MAX_PATH

Around 200 characters, git fails with `fatal: '$GIT_DIR' too big`. The limit
sits **below** `MAX_PATH`, is **unaffected by `core.longpaths`**, and cannot be
reached by Node-side `toNamespacedPath` — git builds that path itself.

So a worktree directory name must be length-bounded independently of every
other path defence. Bound the directory, never the identifier it derives from:
truncate and append a hash of the full value so distinct inputs stay distinct,
and keep the full value everywhere it is read.

Separately, still pin `core.longpaths` repo-locally before creating worktrees —
it covers the ordinary `MAX_PATH` cases this limit is not.

**Source:** unverified — no document, probe or git version recorded.
