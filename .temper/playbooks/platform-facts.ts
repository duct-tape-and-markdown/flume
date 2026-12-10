import { text } from "@dtmd/temper";
import { doc, factOf, orient, direct, playbook, sectionOf, summaryOf } from "@dtmd/temper/patterns";

/**
 * The toolchain and host facts this repository has paid to learn, as one playbook. Each is
 * a fact node: its claim, what it means for the work, and its source, a cited document or a
 * probe with its version, or typed unverified with what is missing where neither was
 * ever recorded. Each fact is a topic of its own, and the rule's list is derived from the
 * claims, so it cannot disagree with them. The rule loads when a session reads code that
 * spawns, composes a path or provisions.
 */

const fact_pnpmSymlinkedNodeModules = factOf({
  key: "pnpm-symlinked-node-modules",
  claim: `pnpm deletes a symlinked \`node_modules\` on install`,
  detail: `Never symlink or junction \`node_modules\` into a worktree and then run an
install in it. pnpm removes the link, so the pattern breaks
the first time a fanout entry installs — silently, because the setup step
already reported success.

Materialize instead: \`pnpm install --frozen-lockfile\` inside the fresh
worktree. pnpm hardlinks from its global store, so the cost is seconds, not a
re-download. \`enableGlobalVirtualStore\` (\`pnpm-workspace.yaml\`) shares one store across worktrees and skips the install —
an **experimental opt-in**, never a default this repo teaches.

Whichever strategy: verify rather than assume. A sentinel gate that fails loud
when a dependency stops resolving from the worktree root is cheap, and the
sentinel derives from the worktree's own manifest rather than a hardcoded name.`,
  source: `pnpm issue pnpm/pnpm#9973 (pnpm removes a symlinked \`node_modules\` on install): https://github.com/pnpm/pnpm/issues/9973; pnpm docs, git worktrees (\`enableGlobalVirtualStore\`): https://pnpm.io/git-worktrees`,
});

const fact_nodeRefusesCmdShim = factOf({
  key: "node-refuses-cmd-shim",
  claim: `Node refuses to spawn a \`.cmd\` shim without a shell`,
  detail: `Package-manager binaries are \`.cmd\` shims on Windows, and Node will not spawn
them without a shell. A bare
\`execFile("pnpm", …)\` is therefore a defect on win32.

Spawn direct first, then retry through a shell **only** on a win32 \`ENOENT\`.
Trying the shell first would pass chain-authored arguments through cmd.exe's
parser, which is a different bug.

This applies to gate binaries. It does **not** apply to \`sh -c\` — see the MSYS2
entry below, where cmd.exe is the wrong interpreter and the fallback is the
defect rather than the fix.`,
  source: `CVE-2024-27980 (the hardening that stops node spawning a \`.cmd\` shim without a shell): https://nvd.nist.gov/vuln/detail/CVE-2024-27980`,
});

const fact_worktreeAddLongPaths = factOf({
  key: "worktree-add-long-paths",
  claim: `\`git worktree add\` refuses long paths on win32, below MAX_PATH`,
  detail: `Around 200 characters, git fails with \`fatal: '$GIT_DIR' too big\`. The limit
sits **below** \`MAX_PATH\`, is **unaffected by \`core.longpaths\`**, and cannot be
reached by Node-side \`toNamespacedPath\` — git builds that path itself.

So a worktree directory name must be length-bounded independently of every
other path defence. Bound the directory, never the identifier it derives from:
truncate and append a hash of the full value so distinct inputs stay distinct,
and keep the full value everywhere it is read.

Separately, still pin \`core.longpaths\` repo-locally before creating worktrees —
it covers the ordinary \`MAX_PATH\` cases this limit is not.`,
  source: { unverified: `no document, probe or git version recorded.` },
});

const fact_win32MaxPath = factOf({
  key: "win32-max-path",
  claim: `Windows MAX_PATH (~260 chars) breaks fs calls with no long component`,
  detail: `Node's \`fs\` calls fail past Windows' ~260-character **total** path length even
where no single component is long — a worktree nested under a friction dir, a
job dir under a state root, a revert snapshot under \`prior-attempts/\`.
\`toNamespacedPath\` (\`node:path\`) prepends the \`\\\\?\\\` extended-length prefix on
win32 and is a no-op elsewhere, which lets those calls survive it.

Any path built for an fs call wants \`join\` and \`toNamespacedPath\` together:
\`namespacedJoin\` (\`src/paths.ts\`) is the shared idiom. Reach for it instead of
a bare \`join\` — and instead of restating this fact in a new comment.

This is **not** the \`git worktree add\` limit above. That one is git's own
~200-char refusal, which \`toNamespacedPath\` cannot reach because git builds the
path itself. This one is the general Node fs limit, which it does fix.`,
  source: { unverified: `no document, probe or version recorded.` },
});

const fact_commonjsChainTs = factOf({
  key: "commonjs-chain-ts",
  claim: `A CommonJS-scoped \`chain.ts\` stops loading the ESM-only package at node 22.23`,
  detail: `\`tsx\` loads \`.flume/chain.ts\` in the module mode the nearest \`package.json\`
declares. With no \`"type": "module"\` in scope that is CommonJS, and the
package is ESM-only.

- a chain with a runtime import from \`@dtmd/flume\` loads on node 22.20,
  fails on 22.23 (\`Cannot find module …/dist/…/index.js?namespace=…\` — the
  query \`tsx\` appends stops resolving through a CommonJS load), and loads on
  node 24 through \`require(esm)\`;
- the chain \`flume-harness init\` writes fails on every node 22 without the
  manifest (\`Cannot find module './declaration.js'\` on 22.20, the harness
  subpath on 22.23) and loads on 24;
- a chain importing only types never loads the package at runtime and is
  green everywhere, which is why a type-only fixture proves nothing here.

\`"type": "module"\` in a \`package.json\` beside \`chain.ts\` fixes every row on
every node and touches none of the consumer's own files; a \`tsconfig.json\`
does not. A node patch upgrade is enough to cross the boundary, so an
existing consumer is one upgrade from a dead chain until the manifest is in
place.`,
  source: `Measured against the published 0.16.0 on linux.`,
});

const fact_npmInstallResolvesRanges = factOf({
  key: "npm-install-resolves-ranges",
  claim: `\`npm install\` resolves every manifest range from the registry, whatever the install supplies`,
  detail: `\`npm install <tarball>\` still resolves each range the manifest names against
the registry before it reconciles \`node_modules\`. A manifest naming
\`@dtmd/flume@^X.Y.Z\` on a release-cut commit — that version tagged, not yet
published — makes any later \`npm install\` in that directory exit \`ETARGET\`
on a lookup unrelated to what it was asked to install.

So a step that installs a pack into a consumer whose manifest names the
package's own unpublished version cannot install anything else afterward.
Give the pack a consumer directory of its own, with the tarball as the only
handoff between steps; the install order within one step is that step's to
declare at its site.`,
  source: `Measured against the packed 0.16.0 while shipping the adoption smoke.`,
});

const fact_noPrettierConfig = factOf({
  key: "no-prettier-config",
  claim: `This tree has no prettier config, and prettier reflows it at 80`,
  detail: `The repository declares no prettier configuration and no prettier dependency;
the tree is hand-formatted at width 100. \`npx prettier --write\` therefore
reflows a whole file at prettier's default 80, and its other defaults do not
match what is on disk either, so the first write is a large unrelated diff.
Format by hand. Adopting a formatter is a posture decision with its own ask,
not a side effect of this footgun.`,
  source: { unverified: `prettier's defaults: no document, probe or version recorded. The tree itself shows the missing config and the width.` },
});

const fact_reapedPidReuse = factOf({
  key: "reaped-pid-reuse",
  claim: `A reaped pid returns to the host's allocation pool`,
  detail: `Never plant a "dead" pid harvested from a child that just exited: between the
harvest and the read under test the number can name an unrelated live process,
and the liveness check under test refuses with nothing wrong in the code. Mint
one above the host's range and probe it with signal 0 at the point of use — one
helper is the door (\`tests/helpers/deadPid.ts\`), and its refusal is the whole
defence, since no decidable scan separates a dead-holder plant from a
legitimate live-child pid read. win32 recycles soonest, which is why that
lane reds first.`,
  source: { unverified: `no document or probe recorded; observed as the win32 lane failing first.` },
});

const fact_capturedStreamCap = factOf({
  key: "captured-stream-cap",
  claim: `Node caps a captured child stream at 1 MiB, and reports the overrun as a spawn failure`,
  detail: `\`execFile\`, \`exec\`, and their sync forms keep at most \`maxBuffer\` bytes of a
child's stdout and of its stderr — 1 MiB each unless the call says otherwise.
On overrun node kills the child with \`SIGTERM\` and reports it where an exit
status would be, never as a truncation anything downstream can see:

- the async forms reject with \`code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"\`, a
  string where a numeric exit code would sit, and the captured output is cut
  at the cap;
- the sync forms throw \`ENOBUFS\` with \`status: null\` and \`signal: "SIGTERM"\`,
  the shape of a child that never exited.

Either way a large-but-correct run reads as a child that failed to run or
was signalled. Every spawn site declares its cap; a site that inherits the
default has chosen 1 MiB silently, and \`git log\` over an unreleased range has
exceeded it. The cap's size is the site's decision and stays there.`,
  source: { unverified: `no document or probe recorded; observed as \`git log\` over an unreleased range overrunning the cap.` },
});

const fact_realpathNamespacePrefix = factOf({
  key: "realpath-namespace-prefix",
  claim: `\`realpathSync\` keeps the \`\\\\?\\\` prefix only where nothing resolved`,
  detail: `Node's JS \`realpathSync\` builds its answer from the argument it was handed.
Where it answers, a namespaced path comes back namespaced when no component
was a link, and as \`readlink\`'s un-prefixed target when one was — two answers
over one file differing by the prefix alone, decided only by how that file was
installed (pnpm's linked store against a plain copy). \`realpathSync.native\`
(libuv) strips the prefix unconditionally.

Through node 22 it does not answer at all on win32: it lstats the root it
splits off its argument before walking, reads \`\\\\?\\C:\\…\`'s leading \`\\\\\` as a
UNC root, hands that root to the binding unstripped, and throws on every
namespaced drive path. Node 24 strips the prefix for that one probe; it is not
backported, and \`engines\` admits 22. The callback \`fs.realpath\` is the same
JS walk with the same root probe, handing the error to its callback instead of
throwing it. \`realpathSync.native\`, \`realpath.native\`, and
\`fs.promises.realpath\` are the native binding, no root split, prefix stripped.
So a namespaced path goes to a native form, never a JS one.

A namespaced answer that is **compared** rather than handed back to an fs call
is folded out of the namespaced alphabet first — \`plainPath\` (\`src/paths.ts\`)
is the idiom, \`namespacedJoin\`'s inverse — on every leg of the comparison. With
the native call the answer's fold is a no-op, and \`plainPath\` is load-bearing
on the throwing leg alone. The fold is unconditional: no posix path or posix
\`realpathSync\` answer can begin with the prefix, so nothing is gated on the
platform.`,
  source: { unverified: `no document, issue, probe or exact node version recorded.` },
});

const fact_nameMax = factOf({
  key: "name-max",
  claim: `Filesystem \`NAME_MAX\` is 255, and scaffolding eats into it`,
  detail: `Conservatively shared across ext4, APFS, and NTFS. Any identifier that becomes
a filename must leave room for whatever wraps it — a timestamp prefix, a
suffix, an extension. Size the bound off the **tightest** consumer, compute the
arithmetic at that writer rather than restating the number, and pin it against
the real writer with the longest input the schema accepts.`,
  source: { unverified: `no document or probe recorded for the shared 255-byte limit.` },
});

const fact_importIsPinned = factOf({
  key: "import-is-pinned",
  claim: `A plain \`import()\` is pinned; \`tsImport\` re-reads`,
  detail: `A plain \`import()\` of a fixed path is pinned to its first evaluation for the
life of the process; only a changed URL (a query string) evaluates it again.
\`tsx\`'s \`tsImport\` re-runs the transform of the entry and its dependency
subgraph on every call, so a module broken between two calls always throws
\`TransformError\` rather than returning the earlier evaluation. Whether a
second call *re-evaluates* follows the nearest \`package.json\`'s \`type\`: under
\`"type": "module"\` it answers the bytes on disk now, and in a CommonJS context
it answers the first evaluation, which no URL query busts.

So an in-process \`tsImport\` under \`"type": "module"\` sees the disk as it is
now. A re-read that leans on that holds only while the load goes through
\`tsImport\`, and only under that manifest.`,
  source: `Measured on tsx 4.21 under node 22.20, 22.23 and 24.21.`,
});

const fact_execfileStdinPipe = factOf({
  key: "execfile-stdin-pipe",
  claim: `\`execFile\` forwards no \`stdio\`; its child always gets a stdin pipe`,
  detail: `\`execFile\` and \`exec\` compose their own spawn options: a \`stdio\` option on
the call is ignored, and the child's stdin is always an open pipe, so a
\`stdio: ["ignore", …]\` there is inert while reading as correct. The one seam
is the child the call returns: end its stdin (\`child.stdin.end()\`).`,
  source: `Measured on node 22.20 and 24.21.`,
});

const fact_nodeEOpts = factOf({
  key: "node-e-opts",
  claim: `\`node -e <code>\` parses later \`--opts\` as node's own`,
  detail: `\`node -e <code> --reporter=json\` exits 9, \`bad option\`, before the code
runs: node reads options after \`-e\` as its own until the first non-option
positional, and none after it. \`node -e <code> run --reporter=json\` exits 0
with the flag in \`process.argv\`. So a fixture standing in for a tool as
\`process.execPath -e …\` needs \`--\` ending its own arguments only where the
flags a runner appends are not led by a positional of their own, such as a
subcommand.`,
  source: `Measured on node 22.21 and 24.21.`,
});

const fact_posixReadIfs = factOf({
  key: "posix-read-ifs",
  claim: `A POSIX shell's \`read\` strips a line's edges unless \`IFS\` is empty`,
  detail: `\`while read -r path\` hands back each line with its leading and trailing \`IFS\`
whitespace stripped, so \`  a b  \` reads as \`a b\`; only \`IFS= read -r\` keeps a
line's own edges. POSIX leaves the
splitting to \`IFS\`. So a one-value-per-line channel that a consumer's shell
reads cannot carry a value with fringe whitespace: the writer refuses such a
value rather than trusting the reader to recover it.`,
  source: `Probed on dash 0.5.12 and bash 5.2.21.`,
});

const fact_msys2ArgvNonAscii = factOf({
  key: "msys2-argv-non-ascii",
  claim: `MSYS2 corrupts non-ASCII in argv; use stdin`,
  detail: `\`execFile("sh", ["-c", cmd])\` fails for **any non-ASCII byte anywhere in
\`cmd\`** — bare, single-quoted, and double-quoted alike; \`é\` fails as readily as
\`—\`. Quoting is not implicated.

Nor is byte encoding: under \`LC_ALL=C.UTF-8\` the bytes arrive intact and the
command still fails. The damage happens inside MSYS2's re-parsing of the
Windows command line, which Node cannot influence from the spawn side.

Measured alternatives:

- \`windowsVerbatimArguments\` and \`shell: true\` — **exit 0 with empty stdout.**
  The silent-wrong-answer mode, worse than a visible failure.
- **stdin** — correct, non-ASCII intact. Note \`sh\` then consumes stdin.
- temp script file — also correct; buys stdin passthrough at the cost of
  file lifecycle and cleanup-on-crash.

Pass shell commands through **stdin**. Locale and argv-encoding fixes are
measured non-viable; do not re-propose them.`,
  source: `Measured: the alternatives listed, and the locale and argv-encoding fixes found non-viable. No MSYS2, node or host version recorded.`,
});

const fact_sysexits = factOf({
  key: "sysexits",
  claim: `Exit codes come from \`sysexits.h\``,
  detail: `Reuse the conventional numbers rather than inventing a scheme: \`EX_CONFIG\`
(78) for a declared-world inconsistency, \`EX_UNAVAILABLE\` (69) for a mount or
resolution failure. A caller must be able to classify a failure from the exit
status without reading logs, which is the whole reason the codes are distinct.`,
  source: { unverified: `no link to \`sysexits.h\` recorded.` },
});

const fact_tsxImportMetaUrl = factOf({
  key: "tsx-import-meta-url",
  claim: `\`tsx\` decorates \`import.meta.url\` with a namespace query`,
  detail: `A chain module loads under \`tsx\`, and \`import.meta.url\` can then arrive as
\`file:///…/chain.ts?tsx-namespace=…\`. Handing that URL to \`createRequire\`
fails on every call, because the specifier is no longer a plain file URL.

Strip the query first: \`createRequire(import.meta.url.split("?")[0])\`.`,
  source: `Measured as a worktree hook failing on every tick in a consumer chain. No tsx or node version recorded.`,
});

const fact_packageManagerShimState = factOf({
  key: "package-manager-shim-state",
  claim: `A package-manager shim carries the manager's state into a gate`,
  detail: `\`pnpm exec tsc\` runs under pnpm's own configuration — build-approval state,
workspace resolution — which is not the gate's subject and can differ between
a fresh worktree and the primary checkout. Two consumer chains independently
moved their gates to the binary itself for this reason.

Invoke the tool, not the manager, where the verdict must not depend on manager
state: \`node node_modules/typescript/bin/tsc --noEmit\`.`,
  source: { unverified: `no document, probe or pnpm version recorded; observed as two consumer chains moving their gates to the binary.` },
});

const fact_pnpmBinShimResolution = factOf({
  key: "pnpm-bin-shim-resolution",
  claim: `A pnpm \`.bin\` shim can resolve its own tool from every tree`,
  detail: `With \`extend-node-path\` on, which is pnpm's default, a \`node_modules/.bin/<tool>\`
shim exports \`NODE_PATH\` holding the shimmed package's virtual-store
directories, including \`.pnpm/<pkg>@<ver>/node_modules\`, which links the
package itself beside each of its dependencies. In a process that shim
spawned, a bare specifier naming the tool or any dependency of the tool
resolves from **any** directory, including one with no \`node_modules\`; the
project's other dependencies do not. A shim written with the setting off
exports none, and a shim keeps the form it was written with across a repeat
install, so two trees on one pnpm can disagree: here a provisioned worktree's
shim carries \`NODE_PATH\` and the primary checkout's older one does not.

So a fixture standing in for a tree where the tool is absent cannot be a bare
temp directory: it is inert under the package manager's own test command
wherever the shim exports \`NODE_PATH\`, and sound under a direct
\`node <entry>\` spawn, which is how such a case ships green and vacuous. Arm
the tree structurally: plant \`node_modules/<tool>/package.json\` exporting
something other than the subpath under test, since the nearest
\`node_modules\` answers ahead of every \`NODE_PATH\` entry, whatever the shim
put there.`,
  source: `Observed on pnpm 10.26 (a provisioned worktree's shim carrying \`NODE_PATH\`, the primary checkout's older one not).`,
});

const fact_claudePMcpServers = factOf({
  key: "claude-p-mcp-servers",
  claim: `A headless \`claude -p\` inherits the user's MCP servers`,
  detail: `The agent binary boots every MCP server the user's own configuration names
unless told otherwise, so an autonomous tick inherits by-user runtime state
through the binary. A wedged MCP child has held a finished agent's process
open and stalled a whole fanout wave.

The engine passes \`--strict-mcp-config\` by default, so a tick loads only the
MCP configuration the chain hands it; \`ClaudeCodeOptions.inheritUserMcp\` is
the declared opt-out.`,
  source: { unverified: `no document or probe recorded; observed as a wedged MCP child holding a finished agent's process open, no version named.` },
});

const fact_claudePPluginOverride = factOf({
  key: "claude-p-plugin-override",
  claim: `A headless \`claude -p\` loads every plugin the project enables, and \`--settings\` disables one only by name`,
  detail: `Under \`--setting-sources project\`, the binary loads each plugin
\`.claude/settings.json\` sets true in \`enabledPlugins\`. A plugin can be a mod,
which rewrites the prompt or allows and denies tool calls, so a plugin enabled
for interactive sessions also runs in every tick.

A \`--settings\` value with \`enabledPlugins: { "<name>@<marketplace>": false }\`
keeps that plugin from loading. The map merges key by key: an empty
\`enabledPlugins\` and a \`"*": false\` key each disable nothing. To load fewer
plugins than the project enables, name each one to disable. The init event's
\`plugins\` array lists what loaded, and that list is how to check.`,
  source: `Probed on Claude Code 2.1.336 (2026-12-04): a scratch project enabling \`typescript-lsp@claude-plugins-official\`, run with \`-p --output-format stream-json --verbose --setting-sources project --strict-mcp-config\`. The init event listed the plugin at baseline, with \`{}\`, and with \`{"*":false}\`, and omitted it with the plugin's key set false.`,
});

const fact_gitPorcelainQuoting = factOf({
  key: "git-porcelain-quoting",
  claim: `Git quotes porcelain output per subcommand and per config; \`-z\` is the one spelling right everywhere`,
  detail: `\`status --porcelain\` C-quotes and octal-escapes a path
with a trailing space or a non-ASCII byte; \`worktree list --porcelain\` prints
both raw;
\`show --name-only\` leaves a space raw, quotes a non-ASCII byte unless
\`core.quotePath=false\`, and quotes a control character either way. A reader
assuming v1 quoting is wrong at one subcommand and a reader assuming raw bytes
is wrong at another.

Read every porcelain-shaped output NUL-separated (\`-z\`) and never parse quoting
by hand. \`worktree list -z\` is git 2.36+, which is the engine's git floor
(\`spec/chain.md\`, *The package a chain loads through*).`,
  source: `Measured on git 2.43; git 2.36's release note (calls \`worktree list --porcelain\` printing raw paths a defect worked around by \`-z\`).`,
});

const fact_gitPathspecs = factOf({
  key: "git-pathspecs",
  claim: `Git pathspecs over-match, and the literal spelling depends on position`,
  detail: `A pathspec is matched literally first and then as a glob, so a name carrying a
metacharacter matches itself *and* every glob sibling: \`git add --
'.flume/jobs/a*'\` stages \`.flume/jobs/ab/\` beside it. A test asserting only
that the named path was staged reads green on both sides. Three spellings make
a pathspec literal, and they are not interchangeable: \`--literal-pathspecs\`
is accepted by the main command only (\`ls-tree\` exits 129 on it),
\`GIT_LITERAL_PATHSPECS=1\` applies to the whole invocation from anywhere, and
\`:(top,literal)<path>\` applies to that one argument, anchored at the repo
root. Compose git's pathspecs at one spelling and pin the over-match case,
not the matched one.`,
  source: { unverified: `no document, probe or git version recorded.` },
});

const fact_nvmGlobalPackages = factOf({
  key: "nvm-global-packages",
  claim: `nvm scopes global packages to one node version`,
  detail: `\`npm install -g\` writes into the active node version's own tree
(\`~/.nvm/versions/node/<version>/bin\`), and \`nvm install <new>\` puts a fresh,
empty tree on PATH. Every global package — the language server the sweep's
absence verdicts need among them — stays under the old version and vanishes
from PATH without an error. The signature is \`which typescript-language-server\`
empty while the previous version's \`bin/\` still holds it; the fix is
\`npm install -g\` under the active version, or \`nvm install <new>
--reinstall-packages-from=<old>\` at upgrade time. Nothing in the repo holds
this: no gate reads PATH, and an agent that lacks the tool parks the finding
rather than rebuilding the verdict from grep.`,
  source: { unverified: `no document, probe or nvm version recorded; observed as \`which typescript-language-server\` coming back empty after a node upgrade.` },
});

const fact_tsDeniedLookup = factOf({
  key: "ts-denied-lookup",
  claim: `TypeScript abandons a module lookup whose directory the host denies`,
  detail: `\`ts.createProgram\` over a custom \`CompilerHost\` resolves an import by asking
the host \`directoryExists\` for each containing directory before it asks
\`fileExists\` for the candidate file, and a directory the host reports absent
ends the lookup there. A host that serves a virtual tree — an in-memory
\`outDir\`, a declaration emit never written to disk — and implements only
\`fileExists\` and \`readFile\` therefore resolves every cross-module import to
\`unknown\`, with no diagnostic: the program builds, the types are \`unknown\`,
and a scan over it reports an empty reach graph as a clean surface. Answer
\`directoryExists\` (and \`getDirectories\`) for every virtual path, and pin the
scan's judged count above zero so a silent resolution failure reds rather
than passes.`,
  source: { unverified: `no document, probe or TypeScript version recorded.` },
});

const fact_win32ExclusiveCreateEperm = factOf({
  key: "win32-exclusive-create-eperm",
  claim: `An exclusive create that lost a race answers \`EEXIST\` on posix and can answer \`EPERM\` on win32`,
  detail: `An exclusive create (\`flag: "wx"\`, \`O_CREAT | O_EXCL\`) over a name another
process holds answers \`EEXIST\` on posix. On win32, while the holder's unlink of
that name has not finished landing, an open of it, whether the create or a read
of the file, answers \`EPERM\` instead. Read as a wall, it abandons a name the
caller had every right to take a moment later.

Treat \`EPERM\` from an exclusive create, or from a read of the file it guards,
as a second spelling of "somebody got here first": retry it a bounded number of
times, then refuse naming the path. Only the retry tells a pending delete from a
real permission wall, because the errno is the same for both.`,
  source: `Measured on the \`windows\` CI lane, run 47425319445 (2026-12-04): \`EPERM: operation not permitted, open '…\\flume\\ship.lock'\` walled a merge stage during lock contention. libuv maps \`ERROR_ACCESS_DENIED\` to \`UV_EPERM\` (\`src/win/error.c\`, libuv c00b12a68); that a delete-pending open answers access-denied is observed on that lane only, not doc-cited.`,
});

const fact_win32Chmod = factOf({
  key: "win32-chmod",
  claim: `\`chmod\` denies nothing on win32`,
  detail: `A POSIX permission bit is the suite's denial primitive — \`chmod(dir, 0o000)\`
to make a directory unreadable, \`0o444\` to make a file unwritable — and on
win32 it toggles the read-only attribute and denies nothing: every read
succeeds, every "unreadable" refusal case resolves instead of rejecting, and
a lane reads the loud-or-nothing posture as verified when it was never
exercised. Deny structurally wherever the code path allows it — a plain file
where a directory is expected, a directory where a file is expected — which
denies on every host and survives a root-run test. A \`.git\` gitfile naming a
missing gitdir is not one of them: on win32 it denies nothing. Wherever a case's arming can count
that it fired, the case asserts the count instead of reading its own planted
file back (\`engineering.md\`, *A green verdict is proven non-vacuous*). Where no structural
substitute exists, the case declares its host and skips on win32 with the
reason stated, never silently.`,
  source: { unverified: `the \`chmod\` claim itself: no document, probe or version recorded. The gitfile case was measured on the windows lane.` },
});

const fact_win32Shebang = factOf({
  key: "win32-shebang",
  claim: `win32 spawns no shebang script`,
  detail: `A shebang script is not an executable form on win32: no loader reads the
\`#!\` line, and libuv resolves an extensionless spawn target by appending
\`.exe\`, so a fixture-authored script is found and then refused, or not found
at all. A case whose subject is the spawn of such a script declares posix
(\`chmod denies nothing on win32\` above covers the exec bit; this covers the
loader). A \`.cmd\` substitute is a different subject, since cmd.exe re-parses
the argv, so it is not the same case ported.`,
  source: { unverified: `no document, probe or version recorded.` },
});

const fact_tmpdirShortPath = factOf({
  key: "tmpdir-short-path",
  claim: `\`tmpdir()\` can return an 8.3 short path git never spells`,
  detail: `On win32 \`os.tmpdir()\` may hand back the DOS short form
(\`C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\`) while git reports every path it
holds in the resolved long form (\`C:\\Users\\runneradmin\\...\`). A fixture that
composes a path from \`mkdtemp(tmpdir())\` and asserts it against git's
worktree registry, name-only output, or a pathspec reads two spellings of
one directory and fails on the comparison, not on the behavior. Canonicalize
with \`realpath\` on both sides before comparing; a separator fold alone does
not close it.`,
  source: { unverified: `no document, probe or version recorded.` },
});

const fact_win32NonDirectoryPath = factOf({
  key: "win32-non-directory-path",
  claim: `win32 reports a path through a non-directory as not found`,
  detail: `POSIX answers a lookup that passes through a plain file with \`ENOTDIR\`; win32
answers the same lookup with \`ENOENT\`, indistinguishable from a path whose
last segment is simply absent. And \`statSync(path, { throwIfNoEntry: false })\`
suppresses \`ENOTDIR\` as well as \`ENOENT\` on every host, so a probe built on it
takes its absent arm over an obstructed ancestor. An absent-or-present verdict
keyed on an errno is therefore wrong on one host or the other; prove absence
by descending the path and asserting each ancestor is a directory before the
next segment is probed, and never deny a fixture's *parent* to stand in for
denying the read — that un-arms the case on both hosts. The one exception is
its converse: a reader that carries the descent is exercised *only* by an
obstructed ancestor, so a case pinning that reader denies the parent on
purpose and says so at the site.`,
  source: { unverified: `no document, probe or version recorded.` },
});

const fact_win32LongCwd = factOf({
  key: "win32-long-cwd",
  claim: `win32 refuses to spawn a process whose working directory exceeds MAX_PATH`,
  detail: `Beside the ~260-character limit \`toNamespacedPath\` clears and the \`git
worktree add\` ceiling it cannot, a third: \`CreateProcess\` refuses a \`cwd\`
longer than MAX_PATH, and Node reports it as \`spawn <bin> ENOENT\` — the
binary looks missing when the directory is what was refused. No flume-built
path is involved, so the \`\\\\?\\\` prefix cannot reach it; the OS resolves the
working directory itself. A fixture proving a long-path behavior therefore
puts its depth on the *subject* path — a long job name, a deep config dir, a
deep queue path — and never on a directory git or any process is spawned in,
or asked to create a worktree under.`,
  source: { unverified: `no document, probe or version recorded.` },
});

const fact_chaiTruncation = factOf({
  key: "chai-truncation",
  claim: `chai truncates an inspected value in an assertion message at 40 characters`,
  detail: `\`expect(list).toEqual([])\` reports its received side through chai's
inspector, which cuts the rendering at 40 characters: a findings list of
eight sites names one, and a runner keeping a failure's first line hands
the retry nothing it can act on. The message argument is not truncated,
so a verdict whose detail must name several sites passes its rendering
twice — as the compared value and as the message; \`renderFindings\`
(\`tests/helpers/repoProgram.ts\`) is the idiom.`,
  source: `Measured on vitest 2.1.9, and again on 5.1.2 (2026-12-10).`,
});

const fact_vitestJsonSuccess = factOf({
  key: "vitest-json-success",
  claim: `vitest's JSON reporter can claim success over a non-zero exit`,
  detail: `The JSON reporter computes \`success\` from the files that reported, and
vitest's unhandled-error check sets the exit code afterwards: a suite whose
every assertion passed while a rejection nobody awaited surfaced reports
\`success: true\` and exits non-zero. A runner reading the report alone
would hand a judge a green over a run vitest itself refused. Read the
status beside the report and refuse a success the exit contradicts — the
shipped vitest runner does. The fact expires when
a vitest folds unhandled errors into \`success\`, at which point the fixture
that produces the contradiction (\`UNHANDLED_TEST\`,
\`tests/harnessRunner.test.ts\`) stops producing it and its case reds with
nothing wrong in the runner.

The report is also the wrong place to look for **what** vitest refused
over: under \`--reporter=json\` alone the unhandled-error account is in no
field of the report and on neither stream, which carry \`JSON report
written\` and nothing else. So the status read above is enough to refuse and
not enough to name a site, and a refusal that quotes the run needs a second
reporter beside the JSON one: the quietest that prints the \`Unhandled
Errors\` block, on stderr, writing no file of its own (\`dot\`). It is held by the case that asserts the absence off the real
writer. This half expires on its own trigger: a vitest that prints the block
under the JSON reporter alone makes the appended reporter dead weight, and
that case reds there.`,
  source: `Measured on vitest 2.1.9, and again on 5.1.2 (2026-12-10, the premise cases in \`tests/harnessRunner.test.ts\`): the \`success\` over a non-zero exit, and the unhandled-error account absent from the JSON report and both streams.`,
});

const fact_streamJsonUsage = factOf({
  key: "stream-json-usage",
  claim: `stream-json assistant events carry per-message usage`,
  detail: `\`claude -p --output-format stream-json --verbose\` emits each \`assistant\`
event with the API message whole, \`message.usage\` included: \`input_tokens\`,
\`cache_read_input_tokens\`, \`cache_creation_input_tokens\`, \`output_tokens\`.
Their sum less output is the context that turn occupied, so a reader of the
stream — or of the session transcript the same events land in — knows the
live context size after every turn. The headless documentation describes
usage on the final \`result\` event only, so a reader that trusts the page
builds a budget on the result and learns nothing until the run is over.
The fact expires when an
\`assistant\` event arrives without \`message.usage\`, at which point the
budget hook's transcript read returns nothing and the hook says so.`,
  source: `Measured on a captured session, 2026-09-24.`,
});

const fact_vitestOverrunFails = factOf({
  key: "vitest-overrun-fails",
  claim: `vitest fails a case or hook that finished past its timeout, synchronous work included`,
  detail: `A timeout timer cannot fire while synchronous work holds the thread, so
vitest 2.1.9 passed a case or hook whose synchronous body ran past its
timeout and settled before the timer got its turn. vitest 5.1.2 checks the
deadline when the body settles and fails it with \`Test timed out\` or
\`Hook timed out\` all the same. A whole-repository TypeScript program scan
is synchronous and its cost grows with host load, so it fits the 5 s case and
10 s hook defaults on a quiet host and fails beside a running loop. Give such
work a budget of its own (\`PROGRAM_SCAN_BUDGET_MS\`,
\`tests/helpers/repoProgram.ts\`) rather than raising the defaults that time
out a hung wait.`,
  source: `Read in vitest 5.1.2's bundled \`withTimeout\` (vitest-dev/vitest#2920), and measured 2026-12-10: an export scan at 6.3 s passed on 2.1.9 and failed on 5.1.2; a citation-scan hook failed at 10 s on 5.1.2 under a loop's load.`,
});

const fact_tsxInteropShape = factOf({
  key: "tsx-interop-shape",
  claim: `tsx decides a module's interop shape from the nearest \`package.json\` \`type\``,
  detail: `Whether \`tsImport\` hands back a module as CJS interop — \`__esModule\` set,
the default under \`.default\` — or as plain ESM follows the \`type\` field of
the nearest \`package.json\` above the module, never the module's own export
shape and not its import graph: a default-only \`.ts\` module with no imports
at all comes back plain ESM under \`"type": "module"\` and CJS interop under
no \`type\` or no package above it, and a top-level await in a CJS context
does not change the shape — it refuses to load, esbuild's \`TransformError\`
in the entry module, \`ERR_REQUIRE_ASYNC_MODULE\` in a dependency. An earlier reading credited a coincident top-level await. So
the loader's normalization of both shapes is load-bearing per consumer: a
chain under a \`"type": "module"\` root always arrives plain, one under a
CJS root always arrives interop, and a loader keying on export shape reads
the wrong one for half its consumers. The fact expires when tsx returns one
shape regardless of \`type\`; nothing pins it, since a test asserting the raw
namespace would pin the external tool, and the sweep's expired-narration
lens is what retires this section.`,
  source: `Measured through the real loader path, tsx 4.21 under node 22, six fixtures, 2026-09-24.`,
});

const fact_readErrorNoPath = factOf({
  key: "read-error-no-path",
  claim: `A read that fails after the open names no path`,
  detail: `An fs failure node raises after the open succeeded carries the syscall that
failed on the descriptor, not the path the caller passed: \`readFile\` or
\`readFileSync\` on a directory rejects with \`EISDIR: illegal operation on a
directory, read\`, \`syscall: "read"\`, \`err.path\` undefined, and no path in the
message. A failure at the open — \`ENOENT\`, an \`EACCES\` the open catches —
carries \`path\` and spells it. The split is which syscall failed, not which
errno came back, so it holds on every host: an \`EIO\` mid-read drops the path
the same way. So a
per-file reader that rethrows states the path it read, or the operator is
handed a bare errno under a state root that may be relocated; and a test
asserts the reader's own refusal, never the errno, which would pin one host's
accident. The fact expires when node attaches the path to a post-open failure.`,
  source: `Measured on a directory read, node 22 and node 24.21.`,
});

const fact_tsxLoaderEsm = factOf({
  key: "tsx-loader-esm",
  claim: `A registered tsx loader parses a \`.ts\` module as ESM whatever \`type\` says`,
  detail: `Once tsx's ESM loader is registered process-wide — \`node --import tsx\`, or
tsx's own CLI — a \`.ts\` module it resolves parses as a module whatever the
nearest \`package.json\` \`type\` says; only the esbuild transform reads the
manifest, to pick its own output format. A
chain under a manifest with no \`type\` and a real \`import\` statement loads
clean, while the same manifest over a top-level await refuses, the transform
arm. So a CJS-context refusal keyed on an import statement is unreachable
through any CLI spawned under the registered loader, which is how this repo's
test lane spawns it, and reachable only where \`tsImport\` loads the chain under
plain node, as the published build does: drive that arm at the loader
directly, and take the top-level-await arm when a verb must be driven. A
different claim from *tsx decides a module's interop shape from the nearest
\`package.json\` \`type\`*, which is the shape of a load that succeeds; this one
expires when a registered loader starts honouring \`type\`.`,
  source: `Measured, tsx 4.21 under node 22.`,
});

const fact_gitWorktreeRealpath = factOf({
  key: "git-worktree-realpath",
  claim: `git records a worktree's realpath, whatever spelling \`add\` reached it through`,
  detail: `\`git worktree add <path>\` resolves \`<path>\` and stores the realpath in
\`.git/worktrees/<name>/gitdir\`: adding \`/tmp/p/alias/wt\` where \`alias -> real\`
records \`/tmp/p/real/wt/.git\`. \`git worktree list --porcelain\` then prints only
that realpath — for the main worktree too, and even when \`list\` itself runs
through the other spelling — while \`git worktree remove\` accepts either. Git
resolves on the way in, reports resolved paths on the way out, and its own write
verbs forgive the second spelling, so the asymmetry reaches only a caller that
compares a path it composed against one git printed. So a state root reached under a second name — a \`FLUME_DIR\` typed
through a link, a linked checkout — composes worktree paths git never prints:
decide membership by canonicalizing both sides, never by matching a composed
key against the registry. The fact expires when git stops resolving at \`add\`.`,
  source: `Measured, git 2.43 on linux.`,
});

const fact_rangeDiffTwoTrees = factOf({
  key: "range-diff-two-trees",
  claim: `A range diff compares two trees, so a path born and died inside the span is named by neither`,
  detail: `\`git diff --name-only <base> <head>\` compares the two end trees, not the
commits between them: a path an earlier commit in the span created and a later
one deleted is absent from both trees and never listed, and \`--diff-filter=d\`
over a range can only drop a path the base already held — "deleted since the
base", never "deleted by the span". \`git log --pretty=format: --name-only
<base>..<head>\` does name it, because it unions each commit's own diff, but the
path has no post-image at \`<head>\`, so the wider listing buys a caller reading
content at \`<head>\` nothing. Over a single commit none of this arises. So a snapshot or digest of a span covers
the files its head still holds, and a fixture exercising the deleted-path arm
commits the doomed path before the span, or the range never names it and the
case is vacuous. The fact expires when \`git diff\` stops being a two-tree
comparison.`,
  source: `Measured, git 2.43 on linux, a two-commit span.`,
});

/** In the order the rule lists them. */
const facts = [
  fact_pnpmSymlinkedNodeModules,
  fact_nodeRefusesCmdShim,
  fact_worktreeAddLongPaths,
  fact_win32MaxPath,
  fact_commonjsChainTs,
  fact_npmInstallResolvesRanges,
  fact_noPrettierConfig,
  fact_reapedPidReuse,
  fact_capturedStreamCap,
  fact_realpathNamespacePrefix,
  fact_nameMax,
  fact_importIsPinned,
  fact_execfileStdinPipe,
  fact_nodeEOpts,
  fact_posixReadIfs,
  fact_msys2ArgvNonAscii,
  fact_sysexits,
  fact_tsxImportMetaUrl,
  fact_packageManagerShimState,
  fact_pnpmBinShimResolution,
  fact_claudePMcpServers,
  fact_claudePPluginOverride,
  fact_gitPorcelainQuoting,
  fact_gitPathspecs,
  fact_nvmGlobalPackages,
  fact_tsDeniedLookup,
  fact_win32ExclusiveCreateEperm,
  fact_win32Chmod,
  fact_win32Shebang,
  fact_tmpdirShortPath,
  fact_win32NonDirectoryPath,
  fact_win32LongCwd,
  fact_chaiTruncation,
  fact_vitestJsonSuccess,
  fact_vitestOverrunFails,
  fact_streamJsonUsage,
  fact_tsxInteropShape,
  fact_readErrorNoPath,
  fact_tsxLoaderEsm,
  fact_gitWorktreeRealpath,
  fact_rangeDiffTwoTrees,
] as const;

/** The moment the skill sends a session to each fact. */
const when: Record<(typeof facts)[number]["value"]["key"], string> = {
  "pnpm-symlinked-node-modules": "linking or sharing a `node_modules` between trees",
  "node-refuses-cmd-shim": "spawning a `.cmd` shim or a package-manager bin on win32",
  "worktree-add-long-paths": "running `git worktree add` on win32",
  "win32-max-path": "composing a long path for an fs call on win32",
  "commonjs-chain-ts": "loading a `chain.ts` or the package from a CommonJS scope",
  "npm-install-resolves-ranges": "installing a local tarball or build with npm",
  "no-prettier-config": "running a formatter over this tree",
  "reaped-pid-reuse": "judging liveness from a recorded pid",
  "captured-stream-cap": "capturing a child process's stdout or stderr",
  "realpath-namespace-prefix": "resolving a path with `realpathSync` on win32",
  "name-max": "naming a file or directory from a tag or slug",
  "import-is-pinned": "re-importing a module whose file changed",
  "execfile-stdin-pipe": "running a child with `execFile` that may read stdin",
  "node-e-opts": "passing flags after `node -e` code",
  "posix-read-ifs": "reading lines in a POSIX shell script",
  "msys2-argv-non-ascii": "passing non-ASCII text in argv on win32",
  "sysexits": "choosing a process exit code",
  "tsx-import-meta-url": "deriving a path from `import.meta.url` under tsx",
  "package-manager-shim-state": "running a gate through a package-manager script",
  "pnpm-bin-shim-resolution": "resolving a tool through a pnpm `.bin` shim",
  "claude-p-mcp-servers": "spawning a headless `claude -p`",
  "claude-p-plugin-override": "choosing which plugins a headless `claude -p` loads",
  "git-porcelain-quoting": "parsing git porcelain or name-only output",
  "git-pathspecs": "passing a path to git as a pathspec",
  "nvm-global-packages": "relying on a globally installed tool under nvm",
  "ts-denied-lookup": "type-checking where the host denies a directory",
  "win32-exclusive-create-eperm": "taking a lock or claim with an exclusive create",
  "win32-chmod": "testing a permission denial made with `chmod`",
  "win32-shebang": "spawning a script by its shebang",
  "tmpdir-short-path": "comparing a `tmpdir()` path with one git reports",
  "win32-non-directory-path": "probing a path whose parent may be a file",
  "win32-long-cwd": "spawning a process in a deep working directory",
  "chai-truncation": "asserting on a long value with chai",
  "vitest-json-success": "reading a vitest JSON report as a verdict",
  "vitest-overrun-fails": "running slow synchronous work in a vitest case or hook",
  "stream-json-usage": "summing token usage from stream-json events",
  "tsx-interop-shape": "importing CommonJS through tsx",
  "read-error-no-path": "reporting an fs read error",
  "tsx-loader-esm": "loading a `.ts` module through a registered tsx loader",
  "git-worktree-realpath": "comparing a worktree path with one git lists",
  "range-diff-two-trees": "listing the paths a commit range touched",
};

export const playbook_platform_facts = playbook({
  name: "platform-facts",
  description:
    "Invoke this skill first when you are about to write code that spawns a process, composes or compares a path, provisions a worktree, or parses a tool's output, and when an entry or review cites one of its facts. It holds the toolchain and host-OS facts (git, node, pnpm, npm, tsx, vitest, Windows) this repository has paid to learn, one per topic. Not for the shape code must take: that is the engineering rule.",
  satisfies: { rule: ["platform-knowledge"], skill: ["platform-knowledge"] },
  trigger: { paths: ["src/**", "harness/**", "tests/**", "bin/**", "scripts/**", "examples/**", ".flume/chain.ts"] },
  // The rule's closing line routes to the skill and asks for one `Skill check:` line before
  // an edit in the area, so a session that skips the skill leaves its reason in the
  // transcript. It asks for the reason, never for the invocation.
  render: {
    pointer: ({ skill }) =>
      text`For a topic in this area, use the \`${skill}\` skill: it routes to one file per topic. Before you change a file in this area, by a file tool or the shell, write one line in your reply that starts with \`Skill check:\` and says whether you will invoke \`${skill}\` for this step, and why.`,
  },
  facts: doc(
    sectionOf(
      "Platform facts",
      orient("about", `Facts about the toolchain and the host OS that this repo has already paid to
learn. Each one is external — it lives in git, node, pnpm, or Windows, not in
this code — so no test can pin it and no type can hold it. Rediscovering one
costs a broken run and a debugging session.`),
      direct("upkeep", `A fact leaves this page only when it stops being true upstream. Add to it when
a run teaches something the same way: cite the source, state the consequence,
name what to do instead.`),
      orient("index", `Each line below is one fact. Its full section is a topic of the
\`platform-facts\` skill, and a \`per\` cites that topic.`),
      summaryOf(
        "facts",
        facts,
        (node) => `**${node.claim}**`,
      ),
    ),
  ),
  topics: facts.map((node) => ({ name: node.value.key, when: when[node.value.key], prose: doc(node) })),
});
