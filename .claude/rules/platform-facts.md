---
# temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file.
paths: ["src/**","harness/**","tests/**","bin/**","scripts/**","examples/**",".flume/chain.ts"]
---
# Platform facts

Facts about the toolchain and the host OS that this repo has already paid to
learn. Each one is external — it lives in git, node, pnpm, or Windows, not in
this code — so no test can pin it and no type can hold it. Rediscovering one
costs a broken run and a debugging session.

A fact leaves this page only when it stops being true upstream. Add to it when
a run teaches something the same way: cite the source, state the consequence,
name what to do instead.

Each line below is one fact. Its full section is a topic of the
`platform-facts` skill, and a `per` cites that topic.

- **pnpm deletes a symlinked `node_modules` on install**
- **Node refuses to spawn a `.cmd` shim without a shell**
- **`git worktree add` refuses long paths on win32, below MAX_PATH**
- **Windows MAX_PATH (~260 chars) breaks fs calls with no long component**
- **A CommonJS-scoped `chain.ts` stops loading the ESM-only package at node 22.23**
- **`npm install` resolves every manifest range from the registry, whatever the install supplies**
- **This tree has no prettier config, and prettier reflows it at 80**
- **A reaped pid returns to the host's allocation pool**
- **Node caps a captured child stream at 1 MiB, and reports the overrun as a spawn failure**
- **`realpathSync` keeps the `\\?\` prefix only where nothing resolved**
- **Filesystem `NAME_MAX` is 255, and scaffolding eats into it**
- **A plain `import()` is pinned; `tsImport` re-reads**
- **`execFile` forwards no `stdio`; its child always gets a stdin pipe**
- **`node -e <code>` parses later `--opts` as node's own**
- **A POSIX shell's `read` strips a line's edges unless `IFS` is empty**
- **MSYS2 corrupts non-ASCII in argv; use stdin**
- **Exit codes come from `sysexits.h`**
- **`tsx` decorates `import.meta.url` with a namespace query**
- **A package-manager shim carries the manager's state into a gate**
- **A pnpm `.bin` shim can resolve its own tool from every tree**
- **A headless `claude -p` inherits the user's MCP servers**
- **A headless `claude -p` loads every plugin the project enables, and `--settings` disables one only by name**
- **Git quotes porcelain output per subcommand and per config; `-z` is the one spelling right everywhere**
- **Git pathspecs over-match, and the literal spelling depends on position**
- **nvm scopes global packages to one node version**
- **TypeScript abandons a module lookup whose directory the host denies**
- **An exclusive create that lost a race answers `EEXIST` on posix and can answer `EPERM` on win32**
- **`chmod` denies nothing on win32**
- **win32 spawns no shebang script**
- **`tmpdir()` can return an 8.3 short path git never spells**
- **win32 reports a path through a non-directory as not found**
- **win32 refuses to spawn a process whose working directory exceeds MAX_PATH**
- **chai truncates an inspected value in an assertion message at 40 characters**
- **vitest's JSON reporter can claim success over a non-zero exit**
- **vitest fails a case or hook that finished past its timeout, synchronous work included**
- **stream-json assistant events carry per-message usage**
- **tsx decides a module's interop shape from the nearest `package.json` `type`**
- **A read that fails after the open names no path**
- **A registered tsx loader parses a `.ts` module as ESM whatever `type` says**
- **git records a worktree's realpath, whatever spelling `add` reached it through**
- **A range diff compares two trees, so a path born and died inside the span is named by neither**

For a topic in this area, use the `platform-facts` skill: it routes to one file per topic. Before you change a file in this area, by a file tool or the shell, write one line in your reply that starts with `Skill check:` and says whether you will invoke `platform-facts` for this step, and why.
