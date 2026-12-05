---
# temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file.
name: "platform-facts"
description: "Invoke this skill first when you are about to write code that spawns a process, composes or compares a path, provisions a worktree, or parses a tool's output, and when an entry or review cites one of its facts. It holds the toolchain and host-OS facts (git, node, pnpm, npm, tsx, vitest, Windows) this repository has paid to learn, one per topic. Not for the shape code must take: that is the engineering rule."
---
# platform-facts

- When linking or sharing a `node_modules` between trees: read [pnpm-symlinked-node-modules](pnpm-symlinked-node-modules.md).

- When spawning a `.cmd` shim or a package-manager bin on win32: read [node-refuses-cmd-shim](node-refuses-cmd-shim.md).

- When running `git worktree add` on win32: read [worktree-add-long-paths](worktree-add-long-paths.md).

- When composing a long path for an fs call on win32: read [win32-max-path](win32-max-path.md).

- When loading a `chain.ts` or the package from a CommonJS scope: read [commonjs-chain-ts](commonjs-chain-ts.md).

- When installing a local tarball or build with npm: read [npm-install-resolves-ranges](npm-install-resolves-ranges.md).

- When running a formatter over this tree: read [no-prettier-config](no-prettier-config.md).

- When judging liveness from a recorded pid: read [reaped-pid-reuse](reaped-pid-reuse.md).

- When capturing a child process's stdout or stderr: read [captured-stream-cap](captured-stream-cap.md).

- When resolving a path with `realpathSync` on win32: read [realpath-namespace-prefix](realpath-namespace-prefix.md).

- When naming a file or directory from a tag or slug: read [name-max](name-max.md).

- When re-importing a module whose file changed: read [import-is-pinned](import-is-pinned.md).

- When running a child with `execFile` that may read stdin: read [execfile-stdin-pipe](execfile-stdin-pipe.md).

- When passing flags after `node -e` code: read [node-e-opts](node-e-opts.md).

- When reading lines in a POSIX shell script: read [posix-read-ifs](posix-read-ifs.md).

- When passing non-ASCII text in argv on win32: read [msys2-argv-non-ascii](msys2-argv-non-ascii.md).

- When choosing a process exit code: read [sysexits](sysexits.md).

- When deriving a path from `import.meta.url` under tsx: read [tsx-import-meta-url](tsx-import-meta-url.md).

- When running a gate through a package-manager script: read [package-manager-shim-state](package-manager-shim-state.md).

- When resolving a tool through a pnpm `.bin` shim: read [pnpm-bin-shim-resolution](pnpm-bin-shim-resolution.md).

- When spawning a headless `claude -p`: read [claude-p-mcp-servers](claude-p-mcp-servers.md).

- When choosing which plugins a headless `claude -p` loads: read [claude-p-plugin-override](claude-p-plugin-override.md).

- When parsing git porcelain or name-only output: read [git-porcelain-quoting](git-porcelain-quoting.md).

- When passing a path to git as a pathspec: read [git-pathspecs](git-pathspecs.md).

- When relying on a globally installed tool under nvm: read [nvm-global-packages](nvm-global-packages.md).

- When type-checking where the host denies a directory: read [ts-denied-lookup](ts-denied-lookup.md).

- When taking a lock or claim with an exclusive create: read [win32-exclusive-create-eperm](win32-exclusive-create-eperm.md).

- When testing a permission denial made with `chmod`: read [win32-chmod](win32-chmod.md).

- When spawning a script by its shebang: read [win32-shebang](win32-shebang.md).

- When comparing a `tmpdir()` path with one git reports: read [tmpdir-short-path](tmpdir-short-path.md).

- When probing a path whose parent may be a file: read [win32-non-directory-path](win32-non-directory-path.md).

- When spawning a process in a deep working directory: read [win32-long-cwd](win32-long-cwd.md).

- When asserting on a long value with chai: read [chai-truncation](chai-truncation.md).

- When reading a vitest JSON report as a verdict: read [vitest-json-success](vitest-json-success.md).

- When summing token usage from stream-json events: read [stream-json-usage](stream-json-usage.md).

- When using `import.meta.resolve` in code vitest runs: read [vitest-import-meta-resolve](vitest-import-meta-resolve.md).

- When importing CommonJS through tsx: read [tsx-interop-shape](tsx-interop-shape.md).

- When reporting an fs read error: read [read-error-no-path](read-error-no-path.md).

- When loading a `.ts` module through a registered tsx loader: read [tsx-loader-esm](tsx-loader-esm.md).

- When comparing a worktree path with one git lists: read [git-worktree-realpath](git-worktree-realpath.md).

- When listing the paths a commit range touched: read [range-diff-two-trees](range-diff-two-trees.md).
