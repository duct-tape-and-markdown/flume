---
# temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file.
paths: ["src/**","harness/**","tests/**","bin/**","scripts/**","examples/**",".flume/chain.ts"]
---

# Platform facts

Facts about the toolchain and the host OS that this repo has already paid to
learn. Each one is external — it lives in git, node, pnpm, or Windows, not in
this code — so no test can pin it and no type can hold it. Rediscovering one
costs a broken run and a debugging session.

Scoped by frontmatter to anything that spawns a process, builds a path, or
provisions a worktree.

A fact leaves this page only when it stops being true upstream. Add to it when
a run teaches something the same way: cite the source, state the consequence,
name what to do instead.

## pnpm deletes a symlinked `node_modules` on install

Never symlink or junction `node_modules` into a worktree and then run an
install in it. pnpm removes the link ([pnpm/pnpm#9973]), so the pattern breaks
the first time a fanout entry installs — silently, because the setup step
already reported success.

Materialize instead: `pnpm install --frozen-lockfile` inside the fresh
worktree. pnpm hardlinks from its global store, so the cost is seconds, not a
re-download. `enableGlobalVirtualStore` (`pnpm-workspace.yaml`,
[pnpm git-worktrees]) shares one store across worktrees and skips the install —
an **experimental opt-in**, never a default this repo teaches.

Whichever strategy: verify rather than assume. A sentinel gate that fails loud
when a dependency stops resolving from the worktree root is cheap, and the
sentinel derives from the worktree's own manifest rather than a hardcoded name.

[pnpm/pnpm#9973]: https://github.com/pnpm/pnpm/issues/9973
[pnpm git-worktrees]: https://pnpm.io/git-worktrees

## Node refuses to spawn a `.cmd` shim without a shell

Package-manager binaries are `.cmd` shims on Windows, and Node will not spawn
them without a shell — the [CVE-2024-27980] hardening. A bare
`execFile("pnpm", …)` is therefore a defect on win32.

Spawn direct first, then retry through a shell **only** on a win32 `ENOENT`.
Trying the shell first would pass chain-authored arguments through cmd.exe's
parser, which is a different bug.

This applies to gate binaries. It does **not** apply to `sh -c` — see the MSYS2
entry below, where cmd.exe is the wrong interpreter and the fallback is the
defect rather than the fix.

[CVE-2024-27980]: https://nvd.nist.gov/vuln/detail/CVE-2024-27980

## `git worktree add` refuses long paths on win32, below MAX_PATH

Around 200 characters, git fails with `fatal: '$GIT_DIR' too big`. The limit
sits **below** `MAX_PATH`, is **unaffected by `core.longpaths`**, and cannot be
reached by Node-side `toNamespacedPath` — git builds that path itself.

So a worktree directory name must be length-bounded independently of every
other path defence. Bound the directory, never the identifier it derives from:
truncate and append a hash of the full value so distinct inputs stay distinct,
and keep the full value everywhere it is read.

Separately, still pin `core.longpaths` repo-locally before creating worktrees —
it covers the ordinary `MAX_PATH` cases this limit is not.

## Windows MAX_PATH (~260 chars) breaks fs calls with no long component

Node's `fs` calls fail past Windows' ~260-character **total** path length even
where no single component is long — a worktree nested under a friction dir, a
job dir under a state root, a revert snapshot under `prior-attempts/`.
`toNamespacedPath` (`node:path`) prepends the `\\?\` extended-length prefix on
win32 and is a no-op elsewhere, which lets those calls survive it.

Any path built for an fs call wants `join` and `toNamespacedPath` together:
`namespacedJoin` (`src/paths.ts`) is the shared idiom. Reach for it instead of
a bare `join` — and instead of restating this fact in a new comment.

This is **not** the `git worktree add` limit above. That one is git's own
~200-char refusal, which `toNamespacedPath` cannot reach because git builds the
path itself. This one is the general Node fs limit, which it does fix.

## A CommonJS-scoped `chain.ts` stops loading the ESM-only package at node 22.23

`tsx` loads `.flume/chain.ts` in the module mode the nearest `package.json`
declares. With no `"type": "module"` in scope that is CommonJS, and the
package is ESM-only. Measured against the published 0.16.0 on linux:

- a chain with a runtime import from `@dtmd/flume` loads on node 22.20,
  fails on 22.23 (`Cannot find module …/dist/…/index.js?namespace=…` — the
  query `tsx` appends stops resolving through a CommonJS load), and loads on
  node 24 through `require(esm)`;
- the chain `flume-harness init` writes fails on every node 22 without the
  manifest (`Cannot find module './declaration.js'` on 22.20, the harness
  subpath on 22.23) and loads on 24;
- a chain importing only types never loads the package at runtime and is
  green everywhere, which is why a type-only fixture proves nothing here.

`"type": "module"` in a `package.json` beside `chain.ts` fixes every row on
every node and touches none of the consumer's own files; a `tsconfig.json`
does not. A node patch upgrade is enough to cross the boundary, so an
existing consumer is one upgrade from a dead chain until the manifest is in
place.

## `npm install` resolves every manifest range from the registry, whatever the install supplies

`npm install <tarball>` still resolves each range the manifest names against
the registry before it reconciles `node_modules`. A manifest naming
`@dtmd/flume@^X.Y.Z` on a release-cut commit — that version tagged, not yet
published — makes any later `npm install` in that directory exit `ETARGET`
on a lookup unrelated to what it was asked to install. Measured against the
packed 0.16.0 while shipping the adoption smoke.

So a step that installs a pack into a consumer whose manifest names the
package's own unpublished version cannot install anything else afterward.
Give the pack a consumer directory of its own, with the tarball as the only
handoff between steps; the install order within one step is that step's to
declare at its site.

## This tree has no prettier config, and prettier reflows it at 80

The repository declares no prettier configuration and no prettier dependency;
the tree is hand-formatted at width 100. `npx prettier --write` therefore
reflows a whole file at prettier's default 80, and its other defaults do not
match what is on disk either, so the first write is a large unrelated diff.
Format by hand. Adopting a formatter is a posture decision with its own ask,
not a side effect of this footgun.

## A reaped pid returns to the host's allocation pool

Never plant a "dead" pid harvested from a child that just exited: between the
harvest and the read under test the number can name an unrelated live process,
and the liveness check under test refuses with nothing wrong in the code. Mint
one above the host's range and probe it with signal 0 at the point of use — one
helper is the door (`tests/helpers/deadPid.ts`), and its refusal is the whole
defence, since no decidable scan separates a dead-holder plant from a
legitimate live-child pid read. win32 recycles soonest, which is why that
lane reds first.

## Node caps a captured child stream at 1 MiB, and reports the overrun as a spawn failure

`execFile`, `exec`, and their sync forms keep at most `maxBuffer` bytes of a
child's stdout and of its stderr — 1 MiB each unless the call says otherwise.
On overrun node kills the child with `SIGTERM` and reports it where an exit
status would be, never as a truncation anything downstream can see:

- the async forms reject with `code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"`, a
  string where a numeric exit code would sit, and the captured output is cut
  at the cap;
- the sync forms throw `ENOBUFS` with `status: null` and `signal: "SIGTERM"`,
  the shape of a child that never exited.

Either way a large-but-correct run reads as a child that failed to run or
was signalled. Every spawn site declares its cap; a site that inherits the
default has chosen 1 MiB silently, and `git log` over an unreleased range has
exceeded it. The cap's size is the site's decision and stays there.

## `realpathSync` keeps the `\\?\` prefix only where nothing resolved

Node's JS `realpathSync` builds its answer from the argument it was handed.
Where it answers, a namespaced path comes back namespaced when no component
was a link, and as `readlink`'s un-prefixed target when one was — two answers
over one file differing by the prefix alone, decided only by how that file was
installed (pnpm's linked store against a plain copy). `realpathSync.native`
(libuv) strips the prefix unconditionally.

Through node 22 it does not answer at all on win32: it lstats the root it
splits off its argument before walking, reads `\\?\C:\…`'s leading `\\` as a
UNC root, hands that root to the binding unstripped, and throws on every
namespaced drive path. Node 24 strips the prefix for that one probe; it is not
backported, and `engines` admits 22. The callback `fs.realpath` is the same
JS walk with the same root probe, handing the error to its callback instead of
throwing it. `realpathSync.native`, `realpath.native`, and
`fs.promises.realpath` are the native binding, no root split, prefix stripped.
So a namespaced path goes to a native form, never a JS one.

A namespaced answer that is **compared** rather than handed back to an fs call
is folded out of the namespaced alphabet first — `plainPath` (`src/paths.ts`)
is the idiom, `namespacedJoin`'s inverse — on every leg of the comparison. With
the native call the answer's fold is a no-op, and `plainPath` is load-bearing
on the throwing leg alone. The fold is unconditional: no posix path or posix
`realpathSync` answer can begin with the prefix, so nothing is gated on the
platform.

## Filesystem `NAME_MAX` is 255, and scaffolding eats into it

Conservatively shared across ext4, APFS, and NTFS. Any identifier that becomes
a filename must leave room for whatever wraps it — a timestamp prefix, a
suffix, an extension. Size the bound off the **tightest** consumer, compute the
arithmetic at that writer rather than restating the number, and pin it against
the real writer with the longest input the schema accepts.

## A plain `import()` is pinned; `tsImport` re-reads

A plain `import()` of a fixed path is pinned to its first evaluation for the
life of the process; only a changed URL (a query string) evaluates it again.
`tsx`'s `tsImport` re-runs the transform of the entry and its dependency
subgraph on every call, so a module broken between two calls always throws
`TransformError` rather than returning the earlier evaluation. Whether a
second call *re-evaluates* follows the nearest `package.json`'s `type`: under
`"type": "module"` it answers the bytes on disk now, and in a CommonJS context
it answers the first evaluation, which no URL query busts. Measured on tsx
4.21 under node 22.20, 22.23 and 24.21.

So an in-process `tsImport` under `"type": "module"` sees the disk as it is
now. A re-read that leans on that holds only while the load goes through
`tsImport`, and only under that manifest.

## `execFile` forwards no `stdio`; its child always gets a stdin pipe

`execFile` and `exec` compose their own spawn options: a `stdio` option on
the call is ignored, and the child's stdin is always an open pipe, so a
`stdio: ["ignore", …]` there is inert while reading as correct. The one seam
is the child the call returns: end its stdin (`child.stdin.end()`). Measured
on node 22.20 and 24.21.

## `node -e <code>` parses later `--opts` as node's own

`node -e <code> --reporter=json` exits 9, `bad option`, before the code
runs: node reads options after `-e` as its own until the first non-option
positional, and none after it. `node -e <code> run --reporter=json` exits 0
with the flag in `process.argv`. So a fixture standing in for a tool as
`process.execPath -e …` needs `--` ending its own arguments only where the
flags a runner appends are not led by a positional of their own, such as a
subcommand. Measured on node 22.21 and 24.21.

## A POSIX shell's `read` strips a line's edges unless `IFS` is empty

`while read -r path` hands back each line with its leading and trailing `IFS`
whitespace stripped, so `  a b  ` reads as `a b`; only `IFS= read -r` keeps a
line's own edges. Probed on dash 0.5.12 and bash 5.2.21; POSIX leaves the
splitting to `IFS`. So a one-value-per-line channel that a consumer's shell
reads cannot carry a value with fringe whitespace: the writer refuses such a
value rather than trusting the reader to recover it.

## MSYS2 corrupts non-ASCII in argv; use stdin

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

## Exit codes come from `sysexits.h`

Reuse the conventional numbers rather than inventing a scheme: `EX_CONFIG`
(78) for a declared-world inconsistency, `EX_UNAVAILABLE` (69) for a mount or
resolution failure. A caller must be able to classify a failure from the exit
status without reading logs, which is the whole reason the codes are distinct.

## `tsx` decorates `import.meta.url` with a namespace query

A chain module loads under `tsx`, and `import.meta.url` can then arrive as
`file:///…/chain.ts?tsx-namespace=…`. Handing that URL to `createRequire`
fails on every call, because the specifier is no longer a plain file URL —
measured as a worktree hook failing on every tick in a consumer chain.

Strip the query first: `createRequire(import.meta.url.split("?")[0])`.

## A package-manager shim carries the manager's state into a gate

`pnpm exec tsc` runs under pnpm's own configuration — build-approval state,
workspace resolution — which is not the gate's subject and can differ between
a fresh worktree and the primary checkout. Two consumer chains independently
moved their gates to the binary itself for this reason.

Invoke the tool, not the manager, where the verdict must not depend on manager
state: `node node_modules/typescript/bin/tsc --noEmit`.

## A pnpm `.bin` shim can resolve its own tool from every tree

With `extend-node-path` on, which is pnpm's default, a `node_modules/.bin/<tool>`
shim exports `NODE_PATH` holding the shimmed package's virtual-store
directories, including `.pnpm/<pkg>@<ver>/node_modules`, which links the
package itself beside each of its dependencies. In a process that shim
spawned, a bare specifier naming the tool or any dependency of the tool
resolves from **any** directory, including one with no `node_modules`; the
project's other dependencies do not. A shim written with the setting off
exports none, and a shim keeps the form it was written with across a repeat
install, so two trees on one pnpm can disagree: here a provisioned worktree's
shim carries `NODE_PATH` and the primary checkout's older one does not
(pnpm 10.26).

So a fixture standing in for a tree where the tool is absent cannot be a bare
temp directory: it is inert under the package manager's own test command
wherever the shim exports `NODE_PATH`, and sound under a direct
`node <entry>` spawn, which is how such a case ships green and vacuous. Arm
the tree structurally: plant `node_modules/<tool>/package.json` exporting
something other than the subpath under test, since the nearest
`node_modules` answers ahead of every `NODE_PATH` entry, whatever the shim
put there.

## A headless `claude -p` inherits the user's MCP servers

The agent binary boots every MCP server the user's own configuration names
unless told otherwise, so an autonomous tick inherits by-user runtime state
through the binary. A wedged MCP child has held a finished agent's process
open and stalled a whole fanout wave.

The engine passes `--strict-mcp-config` by default, so a tick loads only the
MCP configuration the chain hands it; `ClaudeCodeOptions.inheritUserMcp` is
the declared opt-out.

## Git quotes porcelain output per subcommand and per config; `-z` is the one spelling right everywhere

Measured on git 2.43. `status --porcelain` C-quotes and octal-escapes a path
with a trailing space or a non-ASCII byte; `worktree list --porcelain` prints
both raw (git 2.36's release note calls that a defect worked around by `-z`);
`show --name-only` leaves a space raw, quotes a non-ASCII byte unless
`core.quotePath=false`, and quotes a control character either way. A reader
assuming v1 quoting is wrong at one subcommand and a reader assuming raw bytes
is wrong at another.

Read every porcelain-shaped output NUL-separated (`-z`) and never parse quoting
by hand. `worktree list -z` is git 2.36+, which is the engine's git floor
(`spec/chain.md`, *The package a chain loads through*).

## Git pathspecs over-match, and the literal spelling depends on position

A pathspec is matched literally first and then as a glob, so a name carrying a
metacharacter matches itself *and* every glob sibling: `git add --
'.flume/jobs/a*'` stages `.flume/jobs/ab/` beside it. A test asserting only
that the named path was staged reads green on both sides. Three spellings make
a pathspec literal, and they are not interchangeable: `--literal-pathspecs`
is accepted by the main command only (`ls-tree` exits 129 on it),
`GIT_LITERAL_PATHSPECS=1` applies to the whole invocation from anywhere, and
`:(top,literal)<path>` applies to that one argument, anchored at the repo
root. Compose git's pathspecs at one spelling and pin the over-match case,
not the matched one.

## nvm scopes global packages to one node version

`npm install -g` writes into the active node version's own tree
(`~/.nvm/versions/node/<version>/bin`), and `nvm install <new>` puts a fresh,
empty tree on PATH. Every global package — the language server the sweep's
absence verdicts need among them — stays under the old version and vanishes
from PATH without an error. The signature is `which typescript-language-server`
empty while the previous version's `bin/` still holds it; the fix is
`npm install -g` under the active version, or `nvm install <new>
--reinstall-packages-from=<old>` at upgrade time. Nothing in the repo holds
this: no gate reads PATH, and an agent that lacks the tool parks the finding
rather than rebuilding the verdict from grep.

## TypeScript abandons a module lookup whose directory the host denies

`ts.createProgram` over a custom `CompilerHost` resolves an import by asking
the host `directoryExists` for each containing directory before it asks
`fileExists` for the candidate file, and a directory the host reports absent
ends the lookup there. A host that serves a virtual tree — an in-memory
`outDir`, a declaration emit never written to disk — and implements only
`fileExists` and `readFile` therefore resolves every cross-module import to
`unknown`, with no diagnostic: the program builds, the types are `unknown`,
and a scan over it reports an empty reach graph as a clean surface. Answer
`directoryExists` (and `getDirectories`) for every virtual path, and pin the
scan's judged count above zero so a silent resolution failure reds rather
than passes.

## `chmod` denies nothing on win32

A POSIX permission bit is the suite's denial primitive — `chmod(dir, 0o000)`
to make a directory unreadable, `0o444` to make a file unwritable — and on
win32 it toggles the read-only attribute and denies nothing: every read
succeeds, every "unreadable" refusal case resolves instead of rejecting, and
a lane reads the loud-or-nothing posture as verified when it was never
exercised. Deny structurally wherever the code path allows it — a plain file
where a directory is expected, a directory where a file is expected — which
denies on every host and survives a root-run test. A `.git` gitfile naming a
missing gitdir is not one of them: on win32 it denies nothing, measured on the
windows lane with the mechanism unread. Wherever a case's arming can count
that it fired, the case asserts the count instead of reading its own planted
file back (`engineering.md`, *A green verdict is proven non-vacuous*). Where no structural
substitute exists, the case declares its host and skips on win32 with the
reason stated, never silently.

## win32 spawns no shebang script

A shebang script is not an executable form on win32: no loader reads the
`#!` line, and libuv resolves an extensionless spawn target by appending
`.exe`, so a fixture-authored script is found and then refused, or not found
at all. A case whose subject is the spawn of such a script declares posix
(`chmod denies nothing on win32` above covers the exec bit; this covers the
loader). A `.cmd` substitute is a different subject, since cmd.exe re-parses
the argv, so it is not the same case ported.

## `tmpdir()` can return an 8.3 short path git never spells

On win32 `os.tmpdir()` may hand back the DOS short form
(`C:\Users\RUNNER~1\AppData\Local\Temp`) while git reports every path it
holds in the resolved long form (`C:\Users\runneradmin\...`). A fixture that
composes a path from `mkdtemp(tmpdir())` and asserts it against git's
worktree registry, name-only output, or a pathspec reads two spellings of
one directory and fails on the comparison, not on the behavior. Canonicalize
with `realpath` on both sides before comparing; a separator fold alone does
not close it.

## win32 reports a path through a non-directory as not found

POSIX answers a lookup that passes through a plain file with `ENOTDIR`; win32
answers the same lookup with `ENOENT`, indistinguishable from a path whose
last segment is simply absent. And `statSync(path, { throwIfNoEntry: false })`
suppresses `ENOTDIR` as well as `ENOENT` on every host, so a probe built on it
takes its absent arm over an obstructed ancestor. An absent-or-present verdict
keyed on an errno is therefore wrong on one host or the other; prove absence
by descending the path and asserting each ancestor is a directory before the
next segment is probed, and never deny a fixture's *parent* to stand in for
denying the read — that un-arms the case on both hosts. The one exception is
its converse: a reader that carries the descent is exercised *only* by an
obstructed ancestor, so a case pinning that reader denies the parent on
purpose and says so at the site.

## win32 refuses to spawn a process whose working directory exceeds MAX_PATH

Beside the ~260-character limit `toNamespacedPath` clears and the `git
worktree add` ceiling it cannot, a third: `CreateProcess` refuses a `cwd`
longer than MAX_PATH, and Node reports it as `spawn <bin> ENOENT` — the
binary looks missing when the directory is what was refused. No flume-built
path is involved, so the `\\?\` prefix cannot reach it; the OS resolves the
working directory itself. A fixture proving a long-path behavior therefore
puts its depth on the *subject* path — a long job name, a deep config dir, a
deep queue path — and never on a directory git or any process is spawned in,
or asked to create a worktree under.

## chai truncates an inspected value in an assertion message at 40 characters

`expect(list).toEqual([])` reports its received side through chai's
inspector, which cuts the rendering at 40 characters: a findings list of
eight sites names one, and a runner keeping a failure's first line hands
the retry nothing it can act on. The message argument is not truncated,
so a verdict whose detail must name several sites passes its rendering
twice — as the compared value and as the message; `renderFindings`
(`tests/helpers/repoProgram.ts`) is the idiom. Measured on vitest 2.1.9.

## vitest's JSON reporter can claim success over a non-zero exit

The JSON reporter computes `success` from the files that reported, and
vitest's unhandled-error check sets the exit code afterwards: a suite whose
every assertion passed while a rejection nobody awaited surfaced reports
`success: true` and exits non-zero. A runner reading the report alone
would hand a judge a green over a run vitest itself refused. Read the
status beside the report and refuse a success the exit contradicts — the
shipped vitest runner does. Measured on vitest 2.1.9; the fact expires when
a vitest folds unhandled errors into `success`, at which point the fixture
that produces the contradiction (`UNHANDLED_TEST`,
`tests/harnessRunner.test.ts`) stops producing it and its case reds with
nothing wrong in the runner.

The report is also the wrong place to look for **what** vitest refused
over: under `--reporter=json` alone the unhandled-error account is in no
field of the report and on neither stream, which carry `JSON report
written` and nothing else. So the status read above is enough to refuse and
not enough to name a site, and a refusal that quotes the run needs a second
reporter beside the JSON one: the quietest that prints the `Unhandled
Errors` block, on stderr, writing no file of its own (`dot`). Measured on
vitest 2.1.9, and held by the case that asserts the absence off the real
writer. This half expires on its own trigger: a vitest that prints the block
under the JSON reporter alone makes the appended reporter dead weight, and
that case reds there.

## stream-json assistant events carry per-message usage

`claude -p --output-format stream-json --verbose` emits each `assistant`
event with the API message whole, `message.usage` included: `input_tokens`,
`cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`.
Their sum less output is the context that turn occupied, so a reader of the
stream — or of the session transcript the same events land in — knows the
live context size after every turn. The headless documentation describes
usage on the final `result` event only, so a reader that trusts the page
builds a budget on the result and learns nothing until the run is over.
Measured on a captured session, 2026-09-24; the fact expires when an
`assistant` event arrives without `message.usage`, at which point the
budget hook's transcript read returns nothing and the hook says so.

## vitest's transform leaves `import.meta.resolve` undefined

Under vitest 2.1.9's SSR transform `typeof import.meta.resolve` is
`"undefined"`, while plain node 22 ESM answers `"function"` and has since
node 20.6. A `src/` module that resolves a dependency's path through it
typechecks, runs under `flume`, and throws under the suite — the one lane
that would catch the mistake is the lane it breaks. Resolve through
`createRequire(import.meta.url).resolve(...)` instead, which the budget
hook's loader lookup does. Measured on a one-case suite against a scratch
root, 2026-09-24; the fact expires when a vitest transform ships
`import.meta.resolve`, at which point the workaround's cite here goes stale
and the sweep's expired-narration lens retires it.

## tsx decides a module's interop shape from the nearest `package.json` `type`

Whether `tsImport` hands back a module as CJS interop — `__esModule` set,
the default under `.default` — or as plain ESM follows the `type` field of
the nearest `package.json` above the module, never the module's own export
shape and not its import graph: a default-only `.ts` module with no imports
at all comes back plain ESM under `"type": "module"` and CJS interop under
no `type` or no package above it, and a top-level await in a CJS context
does not change the shape — it refuses to load, esbuild's `TransformError`
in the entry module, `ERR_REQUIRE_ASYNC_MODULE` in a dependency. Measured
through the real loader path, tsx 4.21 under node 22, six fixtures,
2026-09-24; an earlier reading credited a coincident top-level await. So
the loader's normalization of both shapes is load-bearing per consumer: a
chain under a `"type": "module"` root always arrives plain, one under a
CJS root always arrives interop, and a loader keying on export shape reads
the wrong one for half its consumers. The fact expires when tsx returns one
shape regardless of `type`; nothing pins it, since a test asserting the raw
namespace would pin the external tool, and the sweep's expired-narration
lens is what retires this section.

## A read that fails after the open names no path

An fs failure node raises after the open succeeded carries the syscall that
failed on the descriptor, not the path the caller passed: `readFile` or
`readFileSync` on a directory rejects with `EISDIR: illegal operation on a
directory, read`, `syscall: "read"`, `err.path` undefined, and no path in the
message. A failure at the open — `ENOENT`, an `EACCES` the open catches —
carries `path` and spells it. The split is which syscall failed, not which
errno came back, so it holds on every host: an `EIO` mid-read drops the path
the same way. Measured on a directory read, node 22 and node 24.21. So a
per-file reader that rethrows states the path it read, or the operator is
handed a bare errno under a state root that may be relocated; and a test
asserts the reader's own refusal, never the errno, which would pin one host's
accident. The fact expires when node attaches the path to a post-open failure.

## A registered tsx loader parses a `.ts` module as ESM whatever `type` says

Once tsx's ESM loader is registered process-wide — `node --import tsx`, or
tsx's own CLI — a `.ts` module it resolves parses as a module whatever the
nearest `package.json` `type` says; only the esbuild transform reads the
manifest, to pick its own output format. Measured, tsx 4.21 under node 22: a
chain under a manifest with no `type` and a real `import` statement loads
clean, while the same manifest over a top-level await refuses, the transform
arm. So a CJS-context refusal keyed on an import statement is unreachable
through any CLI spawned under the registered loader, which is how this repo's
test lane spawns it, and reachable only where `tsImport` loads the chain under
plain node, as the published build does: drive that arm at the loader
directly, and take the top-level-await arm when a verb must be driven. A
different claim from *tsx decides a module's interop shape from the nearest
`package.json` `type`*, which is the shape of a load that succeeds; this one
expires when a registered loader starts honouring `type`.

## git records a worktree's realpath, whatever spelling `add` reached it through

`git worktree add <path>` resolves `<path>` and stores the realpath in
`.git/worktrees/<name>/gitdir`: adding `/tmp/p/alias/wt` where `alias -> real`
records `/tmp/p/real/wt/.git`. `git worktree list --porcelain` then prints only
that realpath — for the main worktree too, and even when `list` itself runs
through the other spelling — while `git worktree remove` accepts either. Git
resolves on the way in, reports resolved paths on the way out, and its own write
verbs forgive the second spelling, so the asymmetry reaches only a caller that
compares a path it composed against one git printed. Measured, git 2.43 on
linux. So a state root reached under a second name — a `FLUME_DIR` typed
through a link, a linked checkout — composes worktree paths git never prints:
decide membership by canonicalizing both sides, never by matching a composed
key against the registry. The fact expires when git stops resolving at `add`.

## A range diff compares two trees, so a path born and died inside the span is named by neither

`git diff --name-only <base> <head>` compares the two end trees, not the
commits between them: a path an earlier commit in the span created and a later
one deleted is absent from both trees and never listed, and `--diff-filter=d`
over a range can only drop a path the base already held — "deleted since the
base", never "deleted by the span". `git log --pretty=format: --name-only
<base>..<head>` does name it, because it unions each commit's own diff, but the
path has no post-image at `<head>`, so the wider listing buys a caller reading
content at `<head>` nothing. Over a single commit none of this arises. Measured,
git 2.43 on linux, a two-commit span. So a snapshot or digest of a span covers
the files its head still holds, and a fixture exercising the deleted-path arm
commits the doomed path before the span, or the range never names it and the
case is vacuous. The fact expires when `git diff` stops being a two-tree
comparison.
