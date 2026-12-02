<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# git records a worktree's realpath, whatever spelling `add` reached it through

`git worktree add <path>` resolves `<path>` and stores the realpath in
`.git/worktrees/<name>/gitdir`: adding `/tmp/p/alias/wt` where `alias -> real`
records `/tmp/p/real/wt/.git`. `git worktree list --porcelain` then prints only
that realpath — for the main worktree too, and even when `list` itself runs
through the other spelling — while `git worktree remove` accepts either. Git
resolves on the way in, reports resolved paths on the way out, and its own write
verbs forgive the second spelling, so the asymmetry reaches only a caller that
compares a path it composed against one git printed. So a state root reached under a second name — a `FLUME_DIR` typed
through a link, a linked checkout — composes worktree paths git never prints:
decide membership by canonicalizing both sides, never by matching a composed
key against the registry. The fact expires when git stops resolving at `add`.

**Source:** Measured, git 2.43 on linux.
