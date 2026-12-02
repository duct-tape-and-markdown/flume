import { span } from "@dtmd/temper";
import { file } from "@dtmd/temper/claude-code";
import { playbook } from "@dtmd/temper/patterns";

/**
 * The toolchain and host facts this repository has paid to learn, as one playbook: the
 * rule carries each fact's heading and loads when a session reads code that spawns,
 * composes a path or provisions; each fact's full section is a topic, verbatim, loaded
 * on demand.
 */
const topic = (name: string, when: string) => ({
  name,
  when,
  prose: file(import.meta.url, `./platform-facts/${name}.md`),
});

export const playbook_platform_facts = playbook({
  name: "platform-facts",
  description:
    "Facts about the toolchain and host OS (git, node, pnpm, npm, tsx, vitest, Windows) this repository has paid to learn, one per topic. Use before writing code that spawns a process, composes a path, provisions a worktree or reads a tool's output, and when an entry cites one of its facts.",
  satisfies: { rule: ["platform-knowledge"], skill: ["platform-knowledge"] },
  trigger: { paths: ["src/**", "harness/**", "tests/**", "bin/**", "scripts/**", "examples/**", ".flume/chain.ts"] },
  facts: span(`# Platform facts

Facts about the toolchain and the host OS that this repo has already paid to
learn. Each one is external — it lives in git, node, pnpm, or Windows, not in
this code — so no test can pin it and no type can hold it. Rediscovering one
costs a broken run and a debugging session.

A fact leaves this page only when it stops being true upstream. Add to it when
a run teaches something the same way: cite the source, state the consequence,
name what to do instead.

Each line below is one fact. Its full section is a topic of the
\`platform-facts\` skill, and a \`per\` cites that topic.

- **pnpm deletes a symlinked \`node_modules\` on install**
- **Node refuses to spawn a \`.cmd\` shim without a shell**
- **\`git worktree add\` refuses long paths on win32, below MAX_PATH**
- **Windows MAX_PATH (~260 chars) breaks fs calls with no long component**
- **A CommonJS-scoped \`chain.ts\` stops loading the ESM-only package at node 22.23**
- **\`npm install\` resolves every manifest range from the registry, whatever the install supplies**
- **This tree has no prettier config, and prettier reflows it at 80**
- **A reaped pid returns to the host's allocation pool**
- **Node caps a captured child stream at 1 MiB, and reports the overrun as a spawn failure**
- **\`realpathSync\` keeps the \`\\\\?\\\` prefix only where nothing resolved**
- **Filesystem \`NAME_MAX\` is 255, and scaffolding eats into it**
- **A plain \`import()\` is pinned; \`tsImport\` re-reads**
- **\`execFile\` forwards no \`stdio\`; its child always gets a stdin pipe**
- **\`node -e <code>\` parses later \`--opts\` as node's own**
- **A POSIX shell's \`read\` strips a line's edges unless \`IFS\` is empty**
- **MSYS2 corrupts non-ASCII in argv; use stdin**
- **Exit codes come from \`sysexits.h\`**
- **\`tsx\` decorates \`import.meta.url\` with a namespace query**
- **A package-manager shim carries the manager's state into a gate**
- **A pnpm \`.bin\` shim can resolve its own tool from every tree**
- **A headless \`claude -p\` inherits the user's MCP servers**
- **Git quotes porcelain output per subcommand and per config; \`-z\` is the one spelling right everywhere**
- **Git pathspecs over-match, and the literal spelling depends on position**
- **nvm scopes global packages to one node version**
- **TypeScript abandons a module lookup whose directory the host denies**
- **\`chmod\` denies nothing on win32**
- **win32 spawns no shebang script**
- **\`tmpdir()\` can return an 8.3 short path git never spells**
- **win32 reports a path through a non-directory as not found**
- **win32 refuses to spawn a process whose working directory exceeds MAX_PATH**
- **chai truncates an inspected value in an assertion message at 40 characters**
- **vitest's JSON reporter can claim success over a non-zero exit**
- **stream-json assistant events carry per-message usage**
- **vitest's transform leaves \`import.meta.resolve\` undefined**
- **tsx decides a module's interop shape from the nearest \`package.json\` \`type\`**
- **A read that fails after the open names no path**
- **A registered tsx loader parses a \`.ts\` module as ESM whatever \`type\` says**
- **git records a worktree's realpath, whatever spelling \`add\` reached it through**
- **A range diff compares two trees, so a path born and died inside the span is named by neither**`),
  topics: [
    topic("pnpm-symlinked-node-modules", "linking or sharing a `node_modules` between trees"),
    topic("node-refuses-cmd-shim", "spawning a `.cmd` shim or a package-manager bin on win32"),
    topic("worktree-add-long-paths", "running `git worktree add` on win32"),
    topic("win32-max-path", "composing a long path for an fs call on win32"),
    topic("commonjs-chain-ts", "loading a `chain.ts` or the package from a CommonJS scope"),
    topic("npm-install-resolves-ranges", "installing a local tarball or build with npm"),
    topic("no-prettier-config", "running a formatter over this tree"),
    topic("reaped-pid-reuse", "judging liveness from a recorded pid"),
    topic("captured-stream-cap", "capturing a child process's stdout or stderr"),
    topic("realpath-namespace-prefix", "resolving a path with `realpathSync` on win32"),
    topic("name-max", "naming a file or directory from a tag or slug"),
    topic("import-is-pinned", "re-importing a module whose file changed"),
    topic("execfile-stdin-pipe", "running a child with `execFile` that may read stdin"),
    topic("node-e-opts", "passing flags after `node -e` code"),
    topic("posix-read-ifs", "reading lines in a POSIX shell script"),
    topic("msys2-argv-non-ascii", "passing non-ASCII text in argv on win32"),
    topic("sysexits", "choosing a process exit code"),
    topic("tsx-import-meta-url", "deriving a path from `import.meta.url` under tsx"),
    topic("package-manager-shim-state", "running a gate through a package-manager script"),
    topic("pnpm-bin-shim-resolution", "resolving a tool through a pnpm `.bin` shim"),
    topic("claude-p-mcp-servers", "spawning a headless `claude -p`"),
    topic("git-porcelain-quoting", "parsing git porcelain or name-only output"),
    topic("git-pathspecs", "passing a path to git as a pathspec"),
    topic("nvm-global-packages", "relying on a globally installed tool under nvm"),
    topic("ts-denied-lookup", "type-checking where the host denies a directory"),
    topic("win32-chmod", "testing a permission denial made with `chmod`"),
    topic("win32-shebang", "spawning a script by its shebang"),
    topic("tmpdir-short-path", "comparing a `tmpdir()` path with one git reports"),
    topic("win32-non-directory-path", "probing a path whose parent may be a file"),
    topic("win32-long-cwd", "spawning a process in a deep working directory"),
    topic("chai-truncation", "asserting on a long value with chai"),
    topic("vitest-json-success", "reading a vitest JSON report as a verdict"),
    topic("stream-json-usage", "summing token usage from stream-json events"),
    topic("vitest-import-meta-resolve", "using `import.meta.resolve` in code vitest runs"),
    topic("tsx-interop-shape", "importing CommonJS through tsx"),
    topic("read-error-no-path", "reporting an fs read error"),
    topic("tsx-loader-esm", "loading a `.ts` module through a registered tsx loader"),
    topic("git-worktree-realpath", "comparing a worktree path with one git lists"),
    topic("range-diff-two-trees", "listing the paths a commit range touched"),
  ],
});
