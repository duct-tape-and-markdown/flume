<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# pnpm deletes a symlinked `node_modules` on install

Never symlink or junction `node_modules` into a worktree and then run an
install in it. pnpm removes the link, so the pattern breaks
the first time a fanout entry installs — silently, because the setup step
already reported success.

Materialize instead: `pnpm install --frozen-lockfile` inside the fresh
worktree. pnpm hardlinks from its global store, so the cost is seconds, not a
re-download. `enableGlobalVirtualStore` (`pnpm-workspace.yaml`) shares one store across worktrees and skips the install —
an **experimental opt-in**, never a default this repo teaches.

Whichever strategy: verify rather than assume. A sentinel gate that fails loud
when a dependency stops resolving from the worktree root is cheap, and the
sentinel derives from the worktree's own manifest rather than a hardcoded name.

**Source:** pnpm issue pnpm/pnpm#9973 (pnpm removes a symlinked `node_modules` on install): https://github.com/pnpm/pnpm/issues/9973; pnpm docs, git worktrees (`enableGlobalVirtualStore`): https://pnpm.io/git-worktrees
