# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Pre-1.0: minor versions may introduce breaking changes to the public API surface
(see `spec/cli.md` § Versioning policy). Breaking changes land under a
`### Breaking` subheading per the same section.

## [Unreleased]

## [0.25.0] - 2026-12-05

The closed-inputs release. A tick now loads only the plugins its chain names
and none of the operator's own memory, the harness rails cover every
declaration field a later verdict rests on, and a gate that judged an empty
set says so in `verdict` instead of claiming it never ran. `flume status`
gains a `--json` form, `flume log` prints what each agent cost, and the
Windows lock and teardown paths stop walling or hanging on races they used to
lose. [`docs/MIGRATING-0.25.md`](docs/MIGRATING-0.25.md) walks the
eight breaks; **add `home` to your standing queue entries before the first
run** (section 5).

### Breaking

- **A script reader returns `ScriptVerdicts`.** A declared `ScriptReader` now
  hands back per-name answers beside the run's failures, so a failed named
  check reports as a run failure; `ok`, `passed` and `failed` stay composed by
  the runner. A consumer with its own reader returns the new shape. (bbb85d3f)
- **`TestFailure.collected` is required.** Every failure a runner reports
  states whether its file reached its cases, and the judge partitions a base
  run on it. A consumer's own `Runner` or `ScriptReader` sets it; a tool that
  cannot tell a collection error from a nameless red says `true`. (f6c88ea4)
- **A tick loads only the plugins its chain names.** `ClaudeCodeOptions.plugins`
  is an allowlist of plugin ids (`<name>@<marketplace>`), default empty: every
  plugin `.claude/settings.json` enables that the list leaves out is disabled
  by id for the invocation. If your ticks rely on a plugin your repository
  enables (a language server, say), name it in `agents.<phase>.plugins` in the
  harness declaration, or `plugins` on the adapter. A settings file that is
  present but unreadable, or whose `enabledPlugins` is not a map of booleans,
  now fails the invocation naming the path. (5c6c31b7)
- **Harness gates that judged an empty set now return `verdict`, not
  `skipped`.** The `per`, goal-rank, new-blocker, one-deriver and judge gates
  used to return green with `skipped` set when the queue was drained, declared
  no blocker, or the commit added no entry. They now return green with
  `verdict: "judged-set-empty"` (`JUDGED_SET_EMPTY`) and no `skipped`, which
  is kept for a gate whose subject really was absent. If your retry or wake
  policy keyed on those `skipped` reasons, read `verdict` instead.
  (0e306f47, 2b336ada)
- **`runner`, `shell` and `resolver` are rails.** They join `fence`, `gates`
  and `agents`, so a build commit that changes any of them in your declaration
  is refused by the `rails` gate; land those changes by hand. The declared
  `shell` must also prove it runs the line it is given: it has to echo back a
  token passed through `-c`, so a name that exits 0 for any argv is refused at
  chain load. (d925ca19)
- **Every harness queue entry must carry `home`.** `home` is a string naming
  the layer whose mechanism does the work. It was added as optional and is now
  required: an entry without it is refused at parse. Before upgrading, add a
  `home` to every entry standing in your queue, or the pending gate refuses
  each tick's ledger. (ba1c6f01, 3cc5f709)
- **`gateTimeoutMs` bounds the whole gate invocation, not each child.** Every
  child the engine runs for a gate (the command, a runner's tool, base-run
  provisioning, `api.git`) arms the same deadline, and the gate loses at the
  first one to fire, whether or not the signalled child has exited yet. A gate
  that runs several children in sequence and used to fit under the deadline
  per child may now time out, so size the deadline for the whole gate.
  (dba0a809, f1a4e9fa)
- **On Windows, a default tick cannot run through an npm `.cmd` shim.** The
  default invocation now passes an inline `--settings` JSON word (see
  *Changed*), and the shell fallback a `.cmd` shim needs refuses it, loudly and
  naming the remedy. Install the native `claude.exe`, or set
  `inheritUserSettings: true` on an agent that declares no `budget` and whose
  repository enables no plugin its `plugins` list leaves out. (cd58bf67)

### Added

- **`flume status --json`** prints the same observation as one JSON object,
  read once with the rows, so the two forms cannot disagree. Every key is
  present on every call (`null` or empty where the row is silent). Readings
  the rows give in words get their own sentinel strings (`unreadable`,
  `died-unrecorded`, `withheld`, `not-filed`, `unmeasurable`), and `goalOrder`
  says whether the goals are in served order. Key names are the contract; see
  `docs/CLI.md`. A read that fails now refuses before any row prints.
  (ff0ed3aa, 9dbaa67c)
- **`flume log` shows what each agent invocation cost.** The human form
  carries an `agents=[...]` group with each invocation's entry tag, duration
  and cost, read straight off the verdict record. (6715105b)
- **`shellWord`, `inlineExecSpan` and `UncarryableSpanError` are exported**,
  and the first two also ride `FlumeApi`. A chain composing an inline-exec span
  in a `promptArgs` value fences each embedded path with the engine's own rule
  instead of hand quoting; a command the span grammar cannot carry (a
  backtick) throws `UncarryableSpanError` and the tick ends `render-refused`.
  (0eaebf62, 6e5ab44f)
- **The script runner's line encoding gains `red` and `loose`.** `red` reports
  a check that ran under a requested name and failed, as a failure of the
  run. `loose` reports a failure that answers no requested name. A validator
  that checks its whole tree no longer needs its own reader to report either.
  (bbb85d3f, 43672d80)
- **Harness `one deriver` plan gate.** An inbox-drain commit that files an
  entry for a spec section changed past the derive cursor is refused, since
  that entry is derive's to file; the drain's window now shows the cursor.
  (0b3d00bf)
- **Harness windows report a declared glob that matches no tracked path.** The
  sweep and derive windows name each spec-locus, posture or domain glob that
  drew nothing, instead of silently rendering a narrower window. A report,
  never a refusal. (4fc1ff89, 3ce3dacb)
- **`RenderOptions.killGraceMs`** lets a render's inline-exec teardown wait
  for the chain's declared `supervisorPolicy.killGraceMs` instead of the 5s
  default; `flume render` now reports and uses the chain's grace. (47f7b97c)
- **Prior-attempt records name the tick that wrote them.** The record and the
  `<prior-attempt>` block carry the tick id (`DispatcherOptions.tickId`), so
  a retry can tell its own run's refusals from an earlier run's. (9fae1cba)

### Changed

- **A default tick no longer reads the operator's own memory.** Claude Code
  loads `~/.claude/CLAUDE.md` and `rules/` as project memory for any worktree
  under the home directory, whatever `--setting-sources` says. The default
  invocation now excludes the operator's configuration directory
  (`$CLAUDE_CONFIG_DIR` too) through `claudeMdExcludes`.
  `inheritUserSettings: true` turns the exclusion off along with the source
  selection. (cd58bf67)
- **The `tests[]` judge rules proven only on a base red under the line's own
  name.** A base that skipped the line or never collected its file used to
  rule it proven. Those now refuse as `base-silent` or `base-uncollected`,
  carry the base run's unanswered failures and collection errors in
  `JudgeVerdict.baseFailures`, and render them on the gate's detail block.
  (a58cc757, 3bbac85a, d463a94d, c9951c6a)
- **A declared validator that exits non-zero having reported nothing is
  refused**, quoting both streams, instead of reading as a green run over the
  files it was given. (a5b397f7)
- **More bad declarations are refused at load rather than hours in.** A fence
  glob carrying a line break or edge whitespace; a `setup` naming
  `directories` and no `restore` over a directory holding no lockfile the
  installer reads; on Windows, a `budget` whose node or flume path carries
  `%`, `!`, `^` or a quote, which `cmd.exe` would rewrite. (6eb6b9ac,
  6bc14def, a522ebaa)
- **The queue read refuses a declared path carrying a line break or edge
  whitespace** in `files.new`, `files.edit` or `files.retire`, naming the
  entry file, since such a path renders as a fence line the guard does not
  enforce. (b9294e0d, 25ced282)
- **A state root carrying a line break or edge whitespace exits 2** where the
  roots resolve, naming the root and the byte, before any verb does work.
  (dd185d15)
- **Lock waits are served in arrival order.** The ship lock and worktree lock
  keep a queue of waiting turns, so `flume exclusive` gets the lock at the
  merge in flight instead of waiting out a whole run, and a waiter says on
  stderr whose turn it is behind. (1695a240)
- **The vitest runner adds the `dot` reporter beside `json`**, so a green
  report over a non-zero exit is refused naming vitest's unhandled error, and
  every runner refusal quotes both ends of the output instead of the last
  2000 characters. (f0bcdb00)
- **The harness's contract-touching stop is written at the merge** that lands
  the marked span, before the wave's next refill, instead of at the handoff
  after the wave drains. A declared `handoff` is no longer wrapped. (1c44bab9)
- **The sweep compares posture pages by sentence and cancels verbatim
  moves.** A rewrap, or a sentence moved word for word between declared
  pages, no longer arms the whole sweep domain. The sweep's deltas render
  whole instead of being cut at the line budget. A rotation closed without
  moving its stamp is refused. (67ba4da5, 501350cf, ae41ff48, 05d6cb12,
  bf63f296, 020b3616)
- **Every plan and build prompt names the set a `per` may cite**: the spec
  locus plus the sweep's posture pages (`CITE_LOCUS`), the same set the `per`
  gate admits. The sweep also gets its posture pages (`POSTURE_PAGES`).
  (00593749, 2544193e)

### Fixed

- **Windows lock races no longer wall a merge.** An `EPERM` from an exclusive
  create, from the holder probe, or from reading a waiting turn is read as
  contention and retried up to a named bound, for the wait locks and for the
  tip and entry claims alike, instead of abandoning a span's finished work.
  (4d26ddae, 59865566, 02966b07, 828259d8)
- **Teardowns that reach nothing no longer hang the tick.** An inline-exec
  span past its output cap tears down its whole process tree, and both it and
  an aborted agent settle even when the child was already reaped. An orphaned
  agent's later output is no longer forwarded. (17002d35, 454accf8, 47f78268,
  bb4a7ed4)
- **Data prompt args can no longer run or shadow an inline-exec span.** No
  span that reads a byte of a declared `promptDataKeys` value runs, and the
  value reaches the agent byte for byte. (2ff811cb, e925ec24)
- **A worktree stamp under a state root ending in whitespace reads back
  exactly**, so the startup sweep no longer removes a live neighbouring root's
  worktree as residue. (4cbb35a5)
- **A malformed base artifact no longer walls every commit.** The goal-rank
  and slice-state gates land the commit and report `base-unreadable`, and the
  new-blocker gate judges every edge at the commit that wrote it, instead of
  throwing. (caf579e1)
- **Plan cursors survive merges and rewrites.** The derive window names an
  advance on the cursor's own line, a sweep cursor the tip has abandoned is
  refused instead of stamped, and the slice-state gate admits the one repair
  (the merge-base) an abandoned cursor has. (80c9ef5e, 54ac16e2, 0880b845)
- **A reported path carrying a line break or edge whitespace is quoted on one
  line** in the `<prior-attempt>` block and the writable-paths refusal,
  instead of naming files the span never touched. (638c37db, 92737c17)
- **`flume check` names the queue as `plan/pending` on Windows**, the same
  spelling as its help page and the pending gate. (60d140df)
- **The examples import `@dtmd/flume`**, the published name, not `flume`.
  (b22d016d)

## [0.24.0] - 2026-11-27

The posture-in-the-harness release. A consumer can now keep its engineering
posture pages outside its spec locus and still have the sweep file entries
against them, and a changed posture phrase reaches existing code in the
rotation it lands in instead of waiting three notings as debt.

### Added

- **Harness package: `citeLocus(declaration)`**, the one reading of where a
  `per` cite may point — `specLocus` plus the sweep's declared
  `posturePages`. The `per cites resolve` gate and build's prompt args both
  read it, so a cite the gate admits is one the prompt renders. A cite into a
  page neither list declares is still refused, and the refusal names both
  (#29).
- **The sweep window carries the phrase delta**: each touched posture page's
  added and removed lines, under the page, budgeted like the retired-claim
  delta.

### Changed

- **A violation of a changed posture phrase files at first noting.** A
  phrase a posture page changed inside the sweep window is a ruling, and its
  violations file as entries whatever their shape; every other shape keeps
  the three-notings debt bar (`spec/harness.md`, *The sweep procedure*;
  #29). A consumer whose posture edits used to land as debt lines will see
  entries filed in the rotation the edit opens.

### Documented

- The engine never pushes trunk. Publishing a run's ships is an operator
  command under the ship lock:
  `flume exclusive -- sh -c "git pull --ff-only && git push"`
  (`spec/loop.md`, *The ship lock and the worktree lock*; #30).

## [0.23.0] - 2026-10-23

The field-report release. A downstream consumer running flume in anger
reported nine defects, and this release fixes the classes behind them rather
than the instances. Trunk now moves only by fast-forward to a tree its gates
already judged, so nothing that copied trunk is ever left holding history
trunk later dropped, and one entry's failed merge ends that entry alone
instead of throwing its passing siblings away. Every child the engine runs on
a gate's behalf gets a closed stdin and a deadline, so a gate can no longer
hang a tick. The test scope is the consumer's: the vitest runner takes it as a
declared `scope`, asks vitest what each lane covers instead of being told, and
reads the JSON report from a file it names instead of out of stdout. Every
tree the harness judges in is provisioned, build worktrees included. A
declared `shell` or `script` gate can read its own output into a verdict,
failing files and blame. Operator verbs name the standing stop flag and the
word they refused. `docs/MIGRATING-0.23.md` walks the ten breaks; **run
`flume check` after upgrading and before the first run** (section 1).

### Breaking

- **The queue read refuses two more `blockedBy` shapes.** An edge into the
  declarer's own containment is refused for every entry kind, not only
  `work`, and a cycle closing through a gate an entry inherits from an
  ancestor is refused like a declared one. Either refuses the queue (exit 69),
  naming the file ([`docs/MIGRATING-0.23.md`](docs/MIGRATING-0.23.md),
  section 1).
- **Harness package: `Lane.excludes` is gone, and a `Runner` answers
  `coverage(cwd)`.** What a lane leaves out is asked of the test tool
  (`LaneCoverage`), never declared. The vitest runner collects each idle lane
  under `--mode <lane name>` (section 2).
- **Harness package: the vitest runner's `invoke` reaches the binary and
  nothing else.** Its `args` stop before the subcommand, which the runner now
  appends (`run`, or `list` for coverage); a scoping flag moves to the new
  `scope` option. The report is read from a file the runner names with
  `--outputFile`, not from stdout (section 3).
- **Harness package: a repository with no `setup` declared and no lockfile
  the installer reads is refused at chain load.** With `setup` undeclared,
  every tree the package provisions now gets the engine's lockfile-aware
  install — build worktrees and plan slices' included — so a tree it cannot
  install is refused up front, naming both fixes (section 4).
- **`GateContext.entry` and `GateContext.steps` are one value,
  `GateContext.assignment`** (`GateAssignment`, `{ entry, steps }`), set and
  withheld together; a batch's per-span records carry it the same way
  (section 5).
- **`afterMerge` gates judge a candidate, not the trunk.** Each span is
  cherry-picked onto a fresh tree at the trunk tip; `cwd`, `repoRoot` and
  `configDir` name that tree, as does `ShipContext.repoRoot`, and
  `setupWorktree`/`teardownWorktree` run over it. Trunk fast-forwards on green
  and is never reset. `MergeOutcome` loses `afterMerge-revert-refused` and
  gains `uncommitted-work` and `merge-walled`; the verdict's
  `bystanderCheckpointSha` is gone (section 6).
- **The interrupted-merge marker is retired.** Nothing writes
  `<state root>/merging/`, and `flume loop` no longer refuses to start
  (exit 78) over one (section 7).
- **A gate's child has a deadline and a closed stdin.** The engine's new
  `supervisorPolicy.gateTimeoutMs` has no default; the harness package
  declares 90 minutes (`supervisor.gateTimeoutMs` overrides it). A child that
  runs past it is signalled and the gate fails. Every captured child's stdin
  is ended at spawn (section 8).
- **The CLI's narration goes to stderr at every level.** stdout carries only
  what a verb produced; a script that read a tick's dispatch or summary lines
  from stdout reads them from stderr (section 9).
- **A fanout width that opens no slot is refused.** `supervisorPolicy.maxParallel`
  of zero, a negative or a fraction is refused at chain load, and
  `DispatcherOptions.maxParallel` the same at construction (section 10).

### Added

- **Harness package: a declared `shell` or `script` gate takes a `read`** — a
  function over the command's stdout, stderr, exit status and tree, answering
  the gate's whole result (verdict, failing files, `skipped`, `blamesSpan`).
  `shellGate` takes the same reader (`ShellGateReader`, `ShellGateRun`).
- **Harness package: `vitestRunner({ scope })`**, the consumer's own
  statement of what its suite is, passed to every spawn. A base run whose
  report covers a file none of the judge's lines named is refused, naming the
  file and the scope.
- **`supervisorPolicy.gateTimeoutMs`**, the per-child deadline on every
  process the engine runs on a gate's behalf.
- **Harness package: the `rails` gate.** A build commit that changes the
  fence, the gates or the agents its declaration states is refused, naming
  the rail, so a fence that names the declaration file lets build land a
  schema change with the consumer's own edit while the rails stay a human's.
- **Harness package: the `new blocker resolves` gate** refuses a plan commit
  whose new `blockedBy` tag names no entry, and `TickResult.unresolvedBlockers`
  reports a blocker tag the queue does not carry.
- **Harness package: `maxEntryDepth`** in the declaration, handed to
  `Chain.maxEntryDepth`.
- **`TickVerdict.tickId`** names the tick invocation that wrote a verdict.
- **A refused fast-forward says which refusal it was**: a writer that landed
  under the candidate is absorbed once by carrying the span again onto the new
  tip, and uncommitted work in the checkout rows as `uncommitted-work` with
  both writers' work left in place.
- **`flume-harness init` names `setup`** when the repository holds no lockfile
  the installer reads.

### Changed

- **One span's merge failure ends that span alone.** A candidate that would
  not provision, a pick that would not read or a record the store refused is
  rowed `merge-walled` for its entry while the wave's other spans carry on;
  only a trunk-scoped failure (the tip read, the claim, the fast-forward)
  stops the wave. A batch is picked onto one candidate and gated there.
- **A span row's base and head shas are the operator's facts.** Nothing in
  the loop re-picks a walled or refused span; its entry stays pending and
  re-runs, and the shas survive for a hand `git cherry-pick` until gc.
- **An ancestor's gate and forks hold its whole subtree.** A `blockedBy`, a
  park or a `dependsOnForks` declared on a group now holds every entry under
  it at pickability.
- **Operator verbs name what decides their outcome.** `flume wake` names a
  standing stop flag beside the phase it woke, and `wake`, `sleep` and `hold`
  quote the stray positional they refuse.
- **A child that exits non-zero without writing a verdict is its own failure
  stage**, so the consecutive-identical-failure backstop sees it.
- **`chainLoadGate` and `pendingGate` declare `batches: true`**, so hanging
  either at `afterMerge` no longer holds a phase to one span per merge.
- **A declared gate's span whose touched path holds a newline is refused**:
  `FLUME_TOUCHED_PATHS` cannot spell it.

### Fixed

- **A shell gate no longer hangs on an open stdin.** `execFile` gives its
  child a stdin pipe whatever the call's `stdio` says; every capturing spawn
  now ends it.
- **A `Phase.shipped` list that orphans a substep is refused**, not only one
  that drops the entry's direct steps.
- **`gatedTip` is reported on a singleton's merged span**, and cleared when a
  foreign tip claim stops the last ship's rewrite.
- **A runner's refusal names what its child wrote to stderr.**

## [0.22.0] - 2026-10-07

The queue release. The queue is now a forest: every entry says what it is —
a `group` that organizes, a `work` entry that one session takes, or a `step`
inside that session — and may name the `parent` it belongs to. The
number-per-entry rank is gone. In its place the order is computed: a chain
declares it through a new `Chain.order` hook, and the harness package declares
one that serves the operator's goals first, with everything they are blocked
by, then the longest dependency chain, then the oldest filing. An operator
states a goal by dropping a record into the inbox with a rank; that rank is the
only one the queue carries. Beside the queue, operators get `flume hold` and
`flume exclusive`, a record of how every run ended, and a hangup that tears a
run down cleanly. A wave can now merge several finished entries behind one
gate run. Ticks stop loading the operator's own Claude Code settings.
`docs/MIGRATING-0.22.md` walks the breaks; **strip `priority` from your queue
files before you upgrade** (section 1), or the first run refuses the queue.

### Breaking

- **`priority` is gone from the entry core.** The core is strict, so a queue
  file that still carries the key is refused at the next queue read (exit 69).
  `PendingEntry` gains `kind` (`group`, `work` or `step`, default `work`) and
  an optional `parent`. Strip the key before upgrading
  ([`docs/MIGRATING-0.22.md`](docs/MIGRATING-0.22.md), section 1).
- **Harness package: a `laneTests[]` line must name a lane the declaration's
  `ci` carries.** A line naming any other lane — or any lane, where no `ci` is
  declared — is refused at the queue read (section 2).
- **`Phase.shipped` returns the tags a span ships** (`readonly string[]`)
  instead of a boolean. `[]` is the old `false`; undeclared still ships the
  entry and its steps (section 3).
- **Ticks load only the repository's Claude Code settings.** The `claudeCode`
  adapter passes `--setting-sources project`, so the operator's own
  instructions, rules, hooks and settings no longer reach a tick.
  `ClaudeCodeOptions.inheritUserSettings` (and the harness declaration's
  `agents` row) restores the old behavior (section 4).
- **A glob that opens with `!` or holds a `{a,b}` set is refused at load.**
  flume's matcher reads both as literal characters, so such a glob matched
  nothing its author meant. Refused in `writablePaths`, `entryChannelPaths`
  and `supervisorPolicy.partitionIgnore`, and in every glob list of the harness
  declaration (section 5).
- **`touchedPaths` takes `(listing, entry)`, and `PartitionOptions` requires
  `listing`.** A `work` entry's footprint now includes its steps' files, which
  only the whole queue can say (section 6).
- **Harness package: `entryExtension`'s second argument is a context object**
  (`{ lanes, ci }`, typed `ExtensionContext`) instead of the lanes array, and
  `rank` and `interface` are now the package's own entry fields, so a consumer
  `entryFields` declaring either name is refused (section 7).
- **`Gate` is a union of `SingleSpanGate` and `BatchingGate`, and `AgentResult`
  is a union type.** Existing gates and agents keep working; two type-level
  patterns no longer compile — a wrapper that spreads a built-in shell gate
  and replaces `run`, and an `interface` that `extends AgentResult` (section 8).
- **Harness package: filing bands are gone.** Entries are no longer ranked by
  where they came from, the `filing band` gate is removed from the plan
  slices, and the package now declares the queue's order (section 9).

### Added

- **The queue is a forest.** Entries carry `kind` and `parent`; a group sits
  under a group, work under a group, a step under its work entry. A queue that
  breaks those pairings, names a missing parent, nests deeper than
  `Chain.maxEntryDepth` (default 4: goal, epic, work, step), or lets a step
  block on another work entry's step is refused, naming the file to fix. A
  `blockedBy` cycle is refused the same way, and so is a work entry waiting on
  a group above it or on one of its own steps, which could never be picked. The rendered entry schema states
  every one of these rules, so a producer is told them before it is refused.
- **`Chain.order` sets the order ready entries are served in.** The hook is
  handed the whole queue, the resolved `blockedBy` graph, each entry's filing
  time and the entries in flight, at every selection. It orders and never
  admits: a return that drops, adds or repeats an entry refuses the tick.
- **Harness package: the order is computed from goals.** Work under an
  operator's goal comes first, in the goals' rank order, together with
  everything that work is `blockedBy`; then the work with the longest chain
  waiting behind it; then oldest filing; then tag.
- **Harness package: goals arrive as inbox records.** An operator writes a
  record stating the goal and its rank; `plan-inbox` files it as a root
  `group`, shows every standing goal and its remaining work in its window, and
  re-ranks only on a record that says so. The new `goal rank` gate refuses a
  rank anywhere but a root group, and a rank set or moved by any commit but the
  inbox slice's. `plan-derive` files work, and steps, beneath goals.
- **A session names the steps it finished.** A build session on an entry with
  steps lists the ones it completed on a `Finished:` line in its note; exactly
  those leave the queue, and the work entry leaves with its last step. A group
  leaves the queue in the same commit as its last descendant.
- **Gates see the steps of the entry they judge** (`GateContext.steps`, and per
  span in a batch).
- **`flume status` shows Goals and Flow rows**: one row per standing goal, in
  the order the queue will serve them, with its remaining work and how long it
  has stood; then the median time from filing to shipping, the longest current
  wait of a ready entry, and failed merges per ship.
- **`flume hold <phase>`** keeps a phase down until `flume wake` lifts it: a
  handoff's wake of a held phase is declined, and neither the supervisor nor a
  bare `flume tick` runs it. `flume tick --phase` still does. `status` lists
  held phases. Every declined wake is a row on the tick verdict
  (`declinedWakes`), with its reason.
- **`flume exclusive -- <command>`** runs an operator command holding the ship
  lock — so a hand fix or a merged remote change can land on trunk mid-run
  without a concurrent merge moving the tip under it — and exits with the
  command's own code.
- **Every supervised run records how it ended** in `<state root>/run-end.json`
  (hibernation, stop flag, tick budget, abort threshold, signal, all phases
  held, and the other walls), and `flume status` prints it as `last run end`.
- **Batched merges.** `supervisorPolicy.mergeBatch` (and the harness
  declaration's `supervisor.mergeBatch`) lets one merge carry several finished
  entries, gated once. A phase batches only where every `afterMerge` gate
  declares `batches: true`; the built-in `tscGate`, `vitestGate`, `eslintGate`
  and `shellGate` do, and so does the harness judge, which proves each entry
  against the base it branched from. A command gate declared in the harness
  declaration does not, so a phase hanging one stays at one entry per merge.
  A red batch is re-merged one entry at a time, so blame and revert stay per
  entry.
- **`gatedTip` on the tick verdict and `TickResult`**: the trunk tip the last
  ship left, after every gate passed — the sha a release cut, mirror push or
  deploy step should take.
- **A preempt records how the agent process ended**: its exit code, or the
  signal that killed it, on `PlatformFailure.ending` and in the retry's
  prior-attempt record.
- **Harness package: an `interface` entry field.** An entry that changes what
  callers outside its own modules see states the interface it intends — what
  callers gain, what it hides, and the alternative it rejected. All three parts
  or the entry is refused.
- **Harness package: the sweep procedure ships in the package.** A consumer
  declares the sweep domain and its posture pages; how the sweep applies them
  is now stated by `plan-sweep`'s prompt, not something a consumer page has to
  author.

### Changed

- **The engine's default order is oldest filing first, then tag**, replacing
  `priority` then tag. An entry's filing time is the first commit that added
  its file, read from git, so renaming a tag no longer moves it in the queue.
- **`SIGHUP` and `SIGBREAK` end a run through the teardown**, like `SIGINT` and
  `SIGTERM`: a closed terminal releases the loop lock and tip claim and records
  the run's end, instead of killing the supervisor outright.
- **Salvaged files carry a `.reverted` suffix on each file name**, not only on
  the snapshot directory, so test runners and compilers no longer collect a
  reverted file out of the state root. Recover by dropping the suffix.
- **A run whose every awake phase is held ends cleanly** with `all-held`.
- **`Chain.maxEntryDepth` and `supervisorPolicy.mergeBatch` below 1 are refused
  at chain load** rather than clamped.
- **`held/` and `run-end.json` join the state root's runtime ignore set**, which
  `flume loop` merges into the state root's `.gitignore` at start.

### Fixed

- **`flume status | head` no longer crashes with a `write EPIPE` stack.** A
  reader closing the pipe ends the verb's output quietly, keeping its own exit
  code.
- **A tick's exit 69 no longer ends the run when its cause is already
  repaired.** The supervisor re-reads the chain, the phase's prompt template
  and the queue at the tip, and aborts only while one of them still fails,
  naming it; otherwise the tick counts as errored and the run goes on. A build
  tick that hit a queue file a concurrent plan tick had just fixed used to take
  the whole run down.
- **A signal-killed agent is no longer reported as "exited with code -1".**
- **A blank or malformed process ending from a chain's adapter is treated as no
  ending**, rather than rendered into the retry prompt as "killed by signal ."
- **A `!`-negation or brace set in `partitionIgnore` or a harness sweep list no
  longer silently matches nothing** — it is refused (see Breaking). Before, an
  ignored lockfile could serialize every wave, and a sweep domain like
  `{src,harness}/**` closed its rotation over an empty frontier.

### Internal

- The merge's pick and gate loop has one home for both serial and batched
  carries. The harness order cases run over the engine's own queue read and
  selection. The adoption page's gate list is checked in both directions
  against the gates the package declares. Harness doc comments cite the
  package's own spec for sweep procedure, not a page only this repo carries.

## [0.21.0] - 2026-09-30

The supervisor release. A wave now merges each entry as its agent finishes
and refills the freed slot from the live queue, so a build tick runs as long
as there is disjoint work. Running it for days found what a long wave breaks,
and those breaks are fixed: a wave that outlives a prompt change renders from
the templates it loaded, a failed render is a per-entry refusal instead of a
torn-down wave, every agent's spend is on disk as it is paid, a claim ends
with its attempt rather than its wave, and a queue read resolves one tip for
its whole read. A platform wall (an expired login, a spent cap) and a thrown
`shipped` hook now reach the repeated-failure backstop instead of spending
the run's budget. From the 0.20 field report: an empty cherry-pick is
absorbed, and every run line carries its instant. CI lanes read a red on an
ancestor of the tip as still standing, so they no longer go dark while a loop
ships faster than CI finishes. `docs/MIGRATING-0.21.md` walks the three breaks
and the behavior changes a consumer notices first.

### Breaking

- **`renderPrompt` and `readPhaseTemplate` are no longer value exports of the
  package root.** A chain reaches both on `api`; the refusal classes they
  throw ride `api` too, and only their types are named at the root
  ([`docs/MIGRATING-0.21.md`](docs/MIGRATING-0.21.md), section 1).
- **`renderPrompt` takes the template's bytes, not its path.**
  `RenderOptions.promptFile` is replaced by `template`; load it with
  `api.readPhaseTemplate` (section 2).
- **`DispatcherOptions.chainLoader` returns `LoadedChain`**, the module beside
  the `worktreesBase` its load evaluated, instead of `ChainModule`. Only an
  in-process test injection is affected (section 3).

### Added

- **A wave merges each entry as its agent finishes, and refills a freed slot**
  from the live queue in priority order, reading the stop flag at every slot.
- **The verdict times every gate run and merge**, names a render refusal per
  entry, reports every ledger commit a wave landed, and records the span a
  walled wave never carried beside every wall it held.
- **Each agent's usage row reaches disk when that agent returns**, and
  `flume status` totals the live run from those rows, naming how many agents
  have started with no row yet.
- **The completion summary names the run's yield** beside its spend, including
  a run that shipped nothing.
- **Every CLI run line opens with an ISO-8601 UTC instant**, refusals
  included.
- **`flume status` names the state root a live tip claim was taken for.**
- **The harness entry extension gains `laneTests[]`**: a case only another
  host runs, reported owed to its CI lane and never green on the build host.
- **The harness files each entry at its source's priority band** and a gate
  holds a filed entry to it.
- **`TickResult` and the API carry the facts behind the new walls**:
  platform, render, ship and unclassed failures, wave-wall events, timings,
  and the worktree registry's own membership answer.

### Changed

- **A tick renders every slot from the templates it loaded with its chain**,
  so a refill that outlasts a prompt change hands its entry the older prompt
  rather than mixing two versions in one render.
- **A missing placeholder is `render-refused`** for that entry, like an
  unresolved span; `flume render` exits 65 for the whole class.
- **A pick the tip already holds is absorbed**: the redundant commit is
  skipped, the rest lands, and a span the tip holds whole merges with nothing
  to add instead of counting as a merge failure.
- **A platform failure and a thrown `shipped` hook join the repeated-failure
  accounting.** Three identical platform preempts abort the run; a thrown
  hook quarantines its entry until the tip moves.
- **A slot releases its entry claim, tears down its worktree and harvests its
  friction when its own attempt ends**, not when the wave does.
- **A CI lane reads a failed run on an ancestor of the tip as red-standing**:
  its titles stand as findings until a later run drops them; closing still
  needs a run on the tip itself.
- **Reading the baton creates nothing.** `awake/` is created by the first
  `wake`; `flume status` and `flume render` write nothing.
- **Rendered prompts live while a retained verdict names them**, instead of
  growing without bound.
- **Tick branches and entry claims are keyed by the checkout**
  (`flume/<checkout>/<slug>`), and a second state root in one checkout is
  refused early.
- **`worktreesBase` is evaluated at the chain load**, and a bad declaration
  refuses there.
- **The tip claim names the state root it holds for**, and a bare
  `flume tick` takes it; a `FLUME_TIP_CLAIM_HELD` naming no pid refuses.
- **`--max` and `-n` take a decimal integer or refuse.**
- **The prior-attempt block renders the gate's own attribution** — its
  verdict and failing files, and says so when the gate disowned the blame.

### Fixed

- **A queue read resolves one tip for its whole read**; a sibling commit
  between listing and reading no longer kills a wave.
- **A slot throw no longer loses the wave's verdict**, whichever stage threw.
- **A claim no longer outlives its attempt** and walls a parked entry from
  both build and the drain.
- **A prior-attempt record that will not open, or names another file, is
  refused** naming its path, never read as absent.
- **A state-root write or read that fails names the root and the path.**
- **`checkoutAddress` reports its common dir in the host's alphabet on win32.**
- **`flume sleep` proves an absent flag by descent** rather than keying on an
  errno.
- **Deleting a torn-down branch no longer rewrites `.git/config`.** `git
  branch -D` replaced the config file even with no section to drop, and on
  win32 a sibling slot's git reading config across the swap failed
  intermittently; the ref is deleted with `update-ref -d`.

### Internal

- Each CLI verb has its own module; the two merge legs carry a span from one
  home; the thrown-value fold, the failure-signature pairing, the agent-spend
  fold and the prompt-path prefix each have one home. The CI consumer probe's
  imports are resolved against the package root in the suite.

## [0.20.0] - 2026-09-25

The field release. A downstream consumer's 0.19 report named ten items from
the scheduler's first day of real use, and the defects among them have
shipped: a nested state root no longer moves the repository root, an empty
plan commit is no longer logged as a merge failure, the drain no longer edits
what a build tick carries, a parked entry waits for plan, and a quarantine
lifts once the world it judged is gone. Two of the report's asks are still
queued: a wave that merges each entry as its agent finishes, and a verdict
that times each gate run and merge. CI lanes read
only a run for the tip's own commit, and the inbox counts a record once it is
committed. `docs/MIGRATING-0.20.md` walks the one break and the two behavior
changes a consumer notices first.

### Breaking

- **The legacy `plan/pending.json` and `plan/state.json` leave the plan
  fence**, and the harness export `legacyPlanStatePath` goes with them. The
  0.19 cutover's one-release allowance is spent; a tree still holding either
  page runs the 0.19 note's queue or plan-state cutover by hand first
  ([`docs/MIGRATING-0.20.md`](docs/MIGRATING-0.20.md), section 1).

### Added

- **`isDirectoryOrAbsent` and `isDirectoryOrAbsentUnder`**, the proven-absence
  descent, exported and on `FlumeApi`: a chain gating on a directory of its
  own gets the absent-versus-obstructed split without keying on an errno.
- **`namespacedJoin`**, the fold the engine composes every fs path through,
  exported for a chain composing a deep path outside a factory.
- **`FlumeApi.readGatedQueue`** types, `GatedQueue` and `GatedQueueContext`.
- **The harness's record trees**, `checkoutRecords`, `tipRecords`, and
  `RecordTree`, so a chain can read the record queue the way the drain does.
- **The CI lane block states the forge call it made** and its raw answer, run
  id, the run's commit, and conclusion, beside each lane's verdict.
- **A shipped page's citations are judged against what the package packs**,
  and a shipped page never names a section of a page the consumer owns.

### Changed

- **A CI lane reads only a run made for the tip's own commit.** Any other run
  reads as `UNREAD` naming both commits, where an ordering of instants let an
  amended tip or a re-run of an older run read as current. While a loop ships
  faster than CI finishes, most lane reads are `UNREAD`; a red that persists
  reports once the tip's own run completes.
- **An inbox record counts once it is committed.** The drain wakes from and
  reads the tip's tree, since its worktree is cut from the tip; an
  uncommitted file used to wake the slice after every tick that could not
  route it. The friction channel is still read from the shared disk.
- **A gate-stage or merge-stage quarantine lifts when the tip moves**, instead
  of lasting the run; a provision-stage hold still lasts the run.
- **A parked entry is held back until plan reconciles it**, instead of being
  re-picked by the next wave.
- **An agent that ended over an empty span is a clean exit**, never a merge
  failure.
- **A nested state root is refused**, naming both roots in git's alphabet,
  with `FLUME_DIR` as the remedy; the bay root is proven to be the root git
  names paths from.
- **A claim covers its entry's records**, so the drain no longer edits notes
  a build tick is carrying.

### Fixed

- **A failed session capture is the invocation's error**, never swallowed.
- **A signalled run reaps its children before removing their worktrees.**
- **The win32 shell retry and the install smoke refuse an argument list
  `cmd.exe` would re-parse**, instead of running a rewritten command.
- **Every absent-path answer proves its descent first**, across the engine,
  the harness readers, the dispatch listings, and the cursor probe, which
  reads git's own exit status.
- **`flume status` refuses an obstructed state root** instead of reporting
  no baton.
- **Every plan slice bounds its state read on the liveness leg.**
- **The sweep's frontier scan reads a merge's own resolution.**

### Internal

- The agent seam's four jobs take four files; every git child is composed
  through one spawner; the prior-attempt variants share one envelope; one
  table decides a producer's refusal.

## [0.19.0] - 2026-09-24

The scheduler release: **every phase is a worker, and the tick bound is the
agent's.** The supervisor holds one child per awake phase up to a declared
budget instead of walking a ladder; the ledger and the plan state became
directories so two writers merge; a build tick stakes a claim on the entry
it carries; two locks serialize git; and a build agent that has landed a
green segment can put its entry down with a continuing note and pick it up
next tick, guided by a budget line the adapter hands it after every tool
call. `docs/MIGRATING-0.19.md` walks the cutovers. Measured on this repo's
own loop: agent minutes per wall minute rose from 1.0 to 1.65, and the
queue's depth after a plan tick from one entry to twenty.

### Breaking

- **The pending queue is a directory.** `Chain.pendingPath` is
  `Chain.pendingDir`, defaulting to `plan/pending`, one `<tag>.json` per
  entry; `GateContext.pendingPath` follows; `parsePending`,
  `parsePendingLoose`, and `composePendingList` are `parsePendingQueue`,
  `parsePendingQueueLoose`, and `composePendingEntry`, and a parse failure
  names its file. Order is a `priority` field, never array position. The
  queue on disk is an operator cutover (`MIGRATING-0.19.md` §§ 1–5).
- **Plan state is one file per slice**, `plan/state/<slice>.json`; the
  accessors take the slice, `planArtifacts` is per slice, and the inbox no
  longer advances the derive cursor (§ 6).
- **The tick verdict is a directory**, `tick-verdict/<phase>.json`, one
  file per phase, since sibling children shared one path and the last to
  finish erased the rest (§ 7).
- **The package's declared order is build first**, the plan slices after
  it and the sweep last; the default handoff wakes every live slice and
  build together instead of naming the first live one. At the default
  budget of one, build now outranks every plan slice (§ 8).
- **An unknown `--phase` exits 2** at every verb, the usage class, where
  `tick` answered 1 (§ 9).

### Added

- **`supervisorPolicy.maxTicks`.** The supervisor starts one `flume tick`
  child per awake phase, in declared order, up to this many at once; each
  child is told its phase with `flume tick --phase <name>`. Default one,
  byte-identical to the serial loop. Read once per run.
- **The ship lock and the worktree lock**, under `<git-common-dir>/flume/`:
  every cherry-pick, afterMerge gate run, and ledger commit takes the ship
  lock; every `git worktree` mutation takes the worktree lock. Both wait on
  a live holder and reclaim a dead one. Judge suites therefore never
  overlap.
- **A per-entry claim.** A build tick stakes `<git-common-dir>/flume/claims/<slug>`
  on selection and drops it when the attempt ends; selection skips a
  claimed entry, `TickContext.claimed` and `TickResult.claimedTags` report
  the set, every plan slice's queue listing marks it, and `pendingGate`
  refuses a producer commit that edits or removes a claimed entry — now
  attachable `afterMerge` through `opts.when`.
- **A wake token.** A wake writes a fresh token into the phase's flag and a
  tick sleeps its phase only while the flag still carries the token it
  started on, so a wake landing mid-tick is kept.
- **The budget line.** `claudeCode({ budget })` registers a hook on that
  invocation's own settings whose script reads the transcript the provider
  hands it and injects `budget: context N/W tokens (p%) | elapsed | tool
  calls` after tool calls, at a cadence and at thresholds; the harness
  declaration's `agents.<phase>.contextWindow` forwards the window. A
  threshold declared with no window is refused at load.
- **A tick puts work down.** A build agent that has landed a green segment
  writes `notes/continuing/<TAG>.md`; the `shipped` predicate keeps the
  entry, the named-lines judge skips the segment, the refusal does not
  hold it, and the handoff routes it back to build. The next tick on the
  entry is handed the note beside its prior-attempt record, and the
  completing ship removes the note or is refused.
- **`TickResult.priorAttempts`**, the record store as the tick left it,
  which the package's refusal leg reads instead of re-pairing rows.
- **`TickResult.stakeLosses`**, the entries a wave lost the claim race for.
- **The slice-state gate** holds every declared cursor — derive's and
  sweep's — an ancestor of the tip and a descendant of its pre-commit
  value, and holds each to its slice's own state: the sweep's stamp moves
  only on the tick that closes its rotation.
- **The sweep window** renders the frontier as a path union rather than a
  commit walk, cutting 133 KB from a 245 KB prompt; the sweep's per-tick
  bound is its budget line, not one neighborhood.
- **Every plan slice's prompt renders its state file's literal shape**,
  typed against the schema, after a downstream first tick wrote a bare
  word where the rotation wants an object. (PR #20.)
- **`flume-harness init` seeds each slice's state file** at the adopting
  tip with a closed rotation.
- **An elided footprint stays plan's to resolve**: a prior-attempt record
  carrying `omittedPaths` decides no collision on its own.
- **Docs and pins.** `MIGRATING-0.19.md`; the interface pages' backticked
  identifiers and the shipped help literals' section cites are judged
  against the package's surface; a quoted section cite resolves like an
  italicized one; the authoring page's declaration walk reaches the
  shipped subfields; the cite scan's coverage reads the declared sweep
  domain; the discipline page prices under-declaring at the tick's span
  and tells a derive that cuts one section into siblings to declare the
  seam they share.

### Fixed

- **The per-entry build refusal keys on the entry as declared**, not on
  an unchanged tip, so an operator commit no longer lapses a standing
  refusal into a re-pick of the same wall.
- **A released claim never unlinks a later holder's stake**, and a wait
  lock's file is dropped at most once, through the stake's own drop; the
  loop lock is taken as a stake by the same exclusive create.
- **A ledger-refusal verdict names the wave's stake losses**, as the
  completing path already did.
- **The escalation arm reads its grace off the tick's announce line**, and
  the spawn-budget scan follows a process start through a helper — the two
  timing flakes under load.
- **The CI consumer smoke installs the shipped groomer example** as a
  checked file instead of an untypechecked heredoc, which is how a retired
  export reached a red lane no tick read.
- **The async-validator refusal names no engine function.**

### Changed

- **The wave's merge stage is its own module** (`src/waveMerge.ts`); every
  tick verdict is shaped through one builder; the stream-json vocabulary
  lives in `src/streamJson.ts`.
- **The four CLI exit codes have one home**, and each `flume tick` code
  carries its cause at the arm that returns it, rendered into `--help`.
- **The drain folds a duplicate finding** into the entry that covers it
  rather than filing a sibling.

## [0.18.0] - 2026-09-23

The attribution release: **a gate says whose failure it is, and the engine
stops guessing.** The suspect-flake marker the engine derived from file
disjointness is gone; in its place a gate declares `blamesSpan: false` when
a failure predates the span, the harness judge re-runs a red suite at the
base to find out, and a `handoff` reads the wave's three stage-failure
classes off the tick result instead of re-pairing rows. Around it: the
ledger commit carries only the paths it named, a base run cannot escape the
checkout, the CJS refusal fires on win32, and every I/O refusal exits 74
naming the path it could not read. `docs/MIGRATING-0.18.md` walks the one
break. Fifty-three entries.

### Breaking

- **`GateRevertAttempt.suspectFlake` is gone; a gate declares
  `blamesSpan: false`.** The engine no longer decides whether a reverted span
  could have caused the failure that reverted it. A gate that can tell says
  so on `GateResult.blamesSpan`, which rides the `gate-revert` record and the
  tick verdict's gate row verbatim beside `failingFiles`. A TypeScript read of
  the retired field reds at the property; a JSON read finds the key absent.
  Walked with both greps in `docs/MIGRATING-0.18.md` § 1.

### Added

- **`GateResult.blamesSpan?: false`.** A declared fact, never a reading of
  `verdict` or `message`: the engine withholds the entry-scoped half of the
  stage failure — no quarantine key, no blame on the prior-attempt record —
  while the revert and the consecutive-failure count stand. Shell-backed
  gates observe no base and never declare it, which their doc says.
- **The judge re-runs a red suite at the base.** A merged suite red only in
  files the span never touched is re-run through the existing `runAtBase`;
  failing there too, the harness judge refuses with `verdict: "base-red"` and
  `blamesSpan: false`, so the entry returns to the queue un-blamed. Pinned
  with a real-vitest agreement case, not a fixture.
- **`TickResult.provisionFailures`, `gateFailures`, `mergeFailures`** — the
  three stage-failure classes the tick verdict carries, folded from the same
  value and keyed by tag: entry, message, signature, and whether the engine
  blamed the entry. A handoff counting how many of a wave's entries fell to
  one gate on one message reads these.
- **`worktreesBase` on the harness declaration**, a function over the
  resolved roots passed through whole to `Chain.worktreesBase`; the
  operator's `FLUME_WORKTREES_DIR` still outranks it.
- **`PendingParseFailure.path`** carries the declared ledger path as a field,
  and the message opens with it; the tolerant read's degrade warns and a
  refused ledger commit name the same path.
- **The record cap is 2,000 bytes**, up from 1,200: a record carrying its
  measured evidence was being trimmed of exactly that evidence.
- **Docs.** `CHAIN-AUTHORING.md` sanctions the sidecar-at-load shape for a
  fence that varies per checkout; `CLI.md` states its exit-code convention
  and every verb's section names the cross-cutting 74; `LAYERS.md` drops the
  retired `jobs` field, with the pin direction that would have caught it.

### Fixed

- **The ledger commit carries only the paths it named.** It ran a bare
  `git commit` after staging its own paths, so anything the operator had
  staged on the primary checkout rode into the ship commit. Now `--only`.
  And a ledger-commit refusal outside a parse failure — a paused merge in the
  primary checkout, a lost `index.lock` — is a failed tick at exit 1 with the
  wave's verdict intact, never a mount-dead 69 that fail-fasts the run.
- **A base run's selection cannot escape the checkout.** `checks/../../x`
  passed a leading-`../` check and was copied outside the base tree; the
  refusal now lives at the one site that lays a selection down, on the
  existing escape predicate.
- **The CJS-context refusal fires on either spelling** of tsx's namespace
  query. A win32 host emits the literal `?namespace=`; the guard matched only
  the percent-encoded form, so the consumer saw the raw module-not-found.
- **A CI lane's title pattern is read over every match whatever flags it
  carries.** A pattern declared sticky anchored each step at the last index
  and stopped at the first gap, answering an empty title set — which the wake
  read as a red lane stating no failures.
- **I/O refusals exit 74 and name the path.** `flume tick` on an unreadable
  verdict history, `flume loop` on an unreadable `loop.pid`, and
  `flume status` on an unreadable `loop.pid` or tip claim each leaked a raw
  stack at exit 1; every one now classifies as `EX_IOERR` and names the
  resolved path, and each verb's help lists the causes, pinned per arm against
  a driven refusal.
- **The shipped vitest runner refuses a report claiming success over a
  non-zero exit.** vitest sums `success` from the files that reported and
  sets the exit code afterwards, so an unawaited rejection could hand the
  judge a green over a run vitest itself refused.
- **A state-root listing proves its absence.** The questions and records
  listings read `ENOENT` as "directory absent" and returned empty; on win32 a
  file sitting where the directory belongs answers the same, and the block
  rendered "(none open)" over questions nobody could see. Both legs now take
  the descent probe every sibling reader uses.
- **Verdicts name their sites on the first line.** Every live-tree scan
  asserted a findings array empty, which chai elides to `[ Array(n) ]`, so a
  reverted tick's record said a cite was wrong and never which. Each renders
  its findings to one line and asserts that; the chai truncation fact has its
  page. The namespaced-fs scan reports a bare call's argument off the
  unmasked source for the same reason.

### Changed

- **The citation pin resolves five more token classes**: the section half of
  a `` (`page.md`, *Section*) `` pair against headings, bolded bullet leads
  and blockquote leads, exact after backtick normalization; a `§ N` on a
  docs page against its own numbering; a `{@link}` tag from the module that
  writes it; and an all-caps name a citation pairs with a path. Thirty-four
  cites that named a heading their page no longer carried were rewritten.
- **Doc comments state the rule, never a roll call of callers**, at the
  escape predicate, the state-root offset, and the layout module.
- **Test fixtures have one home**: the scratch repo, the repo-resident chain,
  and the help-row reader.

## [0.17.0] - 2026-09-22

The checkout release: **an effort is a checkout, and the job surface comes
out.** The engine mints no state root beneath a checkout, seeds none from a
chain, removes none, and folds no per-effort level into a branch or worktree
path — a repository running several efforts gives each its own checkout, and
git does the rest. Around that cut: a chain can refuse one entry instead of
a whole phase, a declared command gate is handed the engine's facts, a
validator outside the JS ecosystem is a one-line runner declaration, the
run's agent spend is reported where its outcome is, and a worktree carries
the state root that provisioned it so a start never destroys a sibling's
tree. `docs/MIGRATING-0.17.md` walks the eight breaks; the migration series
is contiguous from 0.10. Ninety-five entries.

### Breaking

Each break is walked with before/after in `docs/MIGRATING-0.17.md`. The
first is the one to read before upgrading a state root two versions can
reach.

- **`loop.pid` and a tip claim state two lines: the holder's pid, then the
  ISO-8601 instant it took the guard.** A 0.16 reader numbers the whole file,
  gets `NaN`, reads that as a stale guard and **reclaims it out from under a
  live 0.17 run**. Drain every checkout that shares the state root or the
  `.git`, upgrade them in one go, then start again; the reverse direction is
  safe. A chain or script that reads either file itself takes the first line.
- **The four `job` verbs are gone.** `flume job new|run|rm|status` is an
  unknown command (exit 2). A job dir on disk is an ordinary state root:
  `FLUME_DIR` pointed at it keeps it running verbatim, and the move is a
  `git worktree add` whose tree carries its own `.flume/`.
- **`--job` and `FLUME_JOB` select nothing; `FLUME_DIR` is the only
  relocator.** The flag refuses where it led or trailed. **`FLUME_JOB` is the
  quiet one**: a runner exporting it now writes into the default state root
  with no error at all — grep for it before upgrading, not after.
- **`Chain.seedDir` is off the chain surface.** The compiler names the
  literal. What `job new` copied is a `cp -rn` you run.
- **`DispatcherOptions.namespace` is gone**; a fanout branch is
  `flume/<slug>` and a worktree is `<base>/<dirName>`, one level shallower.
  A namespaced run's trees sit where the startup sweep no longer looks —
  clear them once by hand.
- **`readWorktreeRegistry` reports `{ read: true, worktrees }`**, a map from
  the same resolved paths to the branch each is checked out on (`undefined`
  when detached), in place of `paths`. Membership is still `has`; the
  compiler names every call site. The startup sweep reaps exactly the
  branches of the directories it removed, so two checkouts sharing one ref
  namespace no longer delete each other's live branches by glob.
- **A worktree is stamped with the state root that provisioned it**, in
  git's own per-worktree admin directory, and both sides that destroy under
  the worktree base read it: the startup sweep removes only what this root
  stamped, and an occupied provisioning path stamped by another root — or by
  nothing — fails the tick naming the path rather than clobbering the
  occupant. A tree a 0.16 run left carries no stamp and is named once per
  start and left standing; clear it by hand.
- **Open questions are one file each under `plan/questions/`** (harness
  package). Presence is the state: a question is a file while open and
  deleted when answered, so two sessions never conflict on one page and no
  slice reads a status out of a heading. The plan fence still admits
  `plan/open-questions.md` for the one commit that drains it; that allowance
  is retired in the next release.

### Added

- **A chain refuses one entry, not a phase.** `Chain.refusesEntry` is
  consulted at selection for every entry the gate switch and quarantine leave
  standing, handed `EntryRefusalContext` — the entry, its standing record,
  the tip the selection was taken at — and a refused entry costs a predicate
  call, never a worktree. What was held back rides `TickResult.refusedTags`,
  so a shrunken `pickableAfter` cannot read as a drained queue. The harness
  package is the first declarer: it declines an entry whose latest prior
  attempt is a clean exit at this tick's own HEAD, and that refusal is the
  floor beneath a consumer's declared `handoff`.
- **A declared command gate inherits the engine's gate facts** as
  `FLUME_COMMIT_SHA`, `FLUME_BASE_SHA`, `FLUME_LANDED_ON_SHA` (`afterMerge`
  only), `FLUME_STATE_ROOT`, `FLUME_STATE_ROOT_REL` and
  `FLUME_TOUCHED_PATHS`; absence carries the context field's own meaning.
  `GateContext.landedOnSha` is new: the trunk tip a span was cherry-picked
  onto, distinct from `baseSha`, which every wave sibling shares.
- **`scriptRunner({ command, read? })`** ships beside the vitest runner. The
  command runs once per operation with the judged names as arguments and
  answers one verdict line per name; a consumer whose validator already
  reports a document declares `read` over its stdout instead of a second
  program. `ScriptReader` and `ScriptReport` ship from the harness entry.
- **The declaration names its `shell`**, probed once at chain load the way a
  gate will run it, covering shell gates, script gates and `setup.restore`;
  absent, `sh`. **`setup.serialize: true`** queues a wave's restores one
  worktree at a time, base checkout included, for a cache unsafe to warm
  concurrently. **`capabilities`** reaches `Chain.capabilities` whole.
  **`friction`** names the engine's friction channel, which the inbox slice
  reads as a fourth findings source.
- **A CI lane declares `titles`**, a pattern or function over the failing
  job's log; the drained-run stamp carries the run and that set, so a red
  that persists unchanged no longer wakes plan every run.
- **An unparseable queue is a tick fact, not a wall.** The one phase whose
  declared fence admits the ledger runs with an empty queue and
  `TickContext.queueParseFailure`; every other phase is refused naming the
  fence verdict. The harness slices open the inbox on it with the file and
  the engine's own errors, and the two derived-queue slices shut behind it,
  so a broken queue is repaired by a tick instead of by hand.
- **A fifth discipline gate, `derive cursor`**, holds a plan commit's
  `derivedThrough` to an ancestor of the gated commit and a descendant of
  the value it read, via `api.git.isAncestor` (new). The inbox drain may
  advance the cursor to a sha its own window named, so a routed derivation
  no longer costs a second tick.
- **Agent spend is reported.** `SuperviseResult.agentUsageByPhase` totals
  this run's usage rows; the loop completion summary renders it last, and
  `flume status` prints `agent usage this run:` bounded by the instant the
  lock states.
- **`flume help <name>`, `flume --help <name>` and `flume -h <name>`** each
  answer that command's own page; an unknown name refuses usage-shaped.
- **`flume loop` warns once below the git floor** (2.36, for
  `worktree list --porcelain -z`), naming the version, the floor and what
  degrades — reclamation only — and warns when the version cannot be read
  rather than reading silence as met.
- **The prior-attempt keyers ride `FlumeApi`**: `entryAttemptKey`,
  `recordAttemptKey` and the new `phaseAttemptKey`, so a chain never joins
  `<keyspace>:<identity>` by hand. Also exported from the package root.
- **A build tick parks by path** (harness package): a note under
  `plan/notes/parked/<TAG>.md` is the park, whatever else the commit
  touched; `plan/notes/<TAG>.md` is an observation and its entry ships.
- **Migration notes for 0.13, 0.14 and 0.15**, each walking its breaks with
  before and after; the series is contiguous and every note's previous-note
  pointer resolves against disk.
- **The chain-authoring page walks `GateContext`'s fields, the gate-fact
  table, every built-in gate, the harness declaration's fields and the
  runner's operations**, each read against the interface or the real child
  it describes, so a field the engine gains and the page skips reds.

### Fixed

- **A tick verdict that is present and unreadable refuses.** The three
  verdict readers proved absence from the path and swallowed nothing past
  it; `flume log` and `flume status` exit `EX_IOERR` naming the file, and
  the loop ends the run with its totals intact instead of hot-spinning to
  `--max`. Exit 0 over silence now means the log is not there.
- **Two checkouts sharing one worktree base no longer destroy each other's
  trees**, at the startup sweep and at an occupied provisioning path alike
  (the stamp, above).
- **A `.gitkeep` in the friction channel is not a note.** Every reader —
  the status count, the `friction` listing, read-by-name, the teardown
  harvest — skips a dot-prefixed name, by name alone; the channel's listing
  has one home.
- **The inbox slice yields to pickable work**: a waiting record no longer
  holds the baton against a shippable queue. Its standing-refusal leg keys
  records by the engine's own key rather than a re-spelled one.
- **The sweep's retired-claim delta reads git's own deletion mark**
  (`--output-indicator-old`), so a deleted spec line whose text begins with
  `--` is no longer dropped as a diff header.
- **The hover text and pages stopped contradicting the engine.**
  `afterMerge` runs on the trunk once any tick's span lands, singleton or
  fanout, in `GatePhase`, the gate chapter and its placement guide;
  `TickVerdict.mergeOutcomes` is not fanout-only; `AgentTermination` no
  longer claims the ship classification reads the agent's final message;
  `flume status` documents its stdout row for a failed chain load; the
  shared-base refusal is attributed to the stamp.
- **The windows lane's pidfile cases no longer flake on a recycled pid**:
  a dead holder's pid is minted above the host's range and probed, never
  harvested from a just-reaped child. Every sync capture in the suite runs
  under the declared output cap and refuses an overrun by name.

### Changed

- **The dispatcher is five modules**: selection, the attempt sequence, the
  singleton and wave legs, the pending ledger's I/O and the gate runner each
  have a file named for the job; `src/job.ts` and the job CLI modules are
  retired and their survivors re-homed. Behavior-free, held by the typecheck,
  the suite and the export and citation pins.
- **The citation pin resolves more of what a comment cites**: a page name in
  every tree the sweep domain names, a markdown link's `#fragment` against
  the target page's headings, and a `name (file)` pair in the file it names.
- **The shell field's hover, the declaration's shell default, and the
  gate-set and runner-operation cardinals** are stated once, at the site
  that owns the fact.

## [0.16.1] - 2026-09-16

The first pilot's release. A downstream consumer adopting and upgrading on
win32 and node 22 found that the chain `flume-harness init` writes could not
load there, and that an existing hand-written chain dies on a node patch
upgrade for the same reason. Both are one missing manifest. Nothing here
changes an API.

### Fixed

- **The chain `init` writes loads on node 22.** `tsx` loads `.flume/chain.ts`
  in the module mode the nearest `package.json` declares, and the package is
  ESM-only. Under a manifest with no `type` — what `npm init` writes — the
  init-generated chain never loaded on node 22, and a hand-written chain with
  a runtime import from the package loads on 22.20 and fails on 22.23; node 24
  hides both. `init` now writes `.flume/package.json` declaring
  `"type": "module"`, scoped to the state root so the consumer's own files are
  untouched. **An existing consumer adds the same file** — the 0.16 migration
  note now leads with that step — or its chain stops loading on node 22.23
  and later. The install smoke runs `init` over an `npm init` manifest and
  loads the chain it wrote, on both CI lanes.
- **`flume status` names a chain that failed to load as a row of its own
  listing**, `chain: failed to load — <reason>`, before the pending count, so
  a status over a dead chain no longer has the shape of a healthy one. It
  still exits 0.
- **`flume help` answers**, the same as `--help`; **`flume-harness init
  --help`** prints usage and exits 0 instead of refusing the argument.
- **The 0.16 migration note** opens by naming the minors it does not cover,
  reads a prior-attempt record through the exported `PriorAttempt` type in
  its example rather than a bare string literal, and prices the `runner`
  declaration honestly for a consumer not on vitest.


## [0.16.0] - 2026-09-16

The harness release: **flume's opinion ships beside the engine, opted into
by a declaration.** `@dtmd/flume/harness` is the package this repo has been
running itself on — three plan slices and build, their prompts, judges,
gates, records and plan state — applied by `harnessChain({ api, declaration })`
to a `.flume/declaration.ts` that says what varies per repository and nothing
else. `npx flume-harness init` writes that declaration and a two-line
`chain.ts`; `docs/MIGRATING-0.16.md` carries the five breaks and the porting
guide. Windows is a supported host, read through its own CI lane. Two
hundred eighty-five entries.

### Breaking

Each break is walked with before/after code in `docs/MIGRATING-0.16.md`.

- **`WorktreeSetupContext.entryTag` is `worktreeKey`.** Same value, same
  rule — the entry's tag under fanout, the phase name under singleton, never
  absent. `entryTag` now names the *entry* everywhere the engine reports one,
  with the opposite absence rule, so the two could not share a spelling. A
  `setupWorktree`/`teardownWorktree` hook renames the destructured field.
- **The tick verdict names the entry `entryTag` on every row.** The usage row
  and the merge-outcome row in `tick-verdicts.jsonl` and `flume log --json`
  drop `tag` for `entryTag`. Lines written by 0.15 keep the old key; a reader
  spanning the cut uses `(.entryTag // .tag)`.
- **Prior-attempt records are scoped by keyspace.** A phase name and an entry
  tag that slugified onto one stem shared a file. Records now live at
  `prior-attempts/<entry|phase>/<slug>.json`; `priorAttemptPath` takes
  `{ keyspace, key }`; `TickContext.priorAttempts` and the verdict's
  `clearedPriorAttempts` key by `entry:<slug>` / `phase:<name>`. A lookup by
  bare identity misses silently — grep for it. Pre-upgrade records are
  ignored and may be deleted.
- **A tick loads only the MCP configuration the chain hands it.** The
  `claudeCode` adapter passes `--strict-mcp-config` by default, so a headless
  tick no longer boots the invoking user's own servers. `inheritUserMcp: true`
  restores 0.15; `extraArgs: ["--mcp-config", …]` hands the tick its own.
  This is the one break with no symbol to grep for.
- **`TickVerdictGateResult` is `ReportedGateResult`, and hooks get the whole
  row.** `handoff` and `shipped` receive the row the verdict records —
  `details`, `verdict`, `skipped`, `failingFiles` beside `gate`, `ok`,
  `message` — instead of a three-field narrowing that made a chain parse its
  own gate's prose. Renamed in place; no alias.

### Added

- **The harness package** (`@dtmd/flume/harness`, `spec/harness.md`). A
  declaration names the spec locus, the fence, channel paths, the runner
  factory, gates by registry name or shell or script, agents per phase,
  supervisor policy, the plan slices' sweep domain, the prompt slots, and CI
  lanes. The factory returns a plain `Chain`; `chain.ts` stays the consumer's
  to compose or bypass. The judges hold an entry's `tests[]` green on the
  merged tree and red at the base, and its `pins[]` green.
- **`flume-harness init`** scaffolds the declaration and the chain hop,
  seeds an empty queue, derives the runtime ignore lines from the engine, and
  refuses over an existing state root or an unreadable consumer manifest
  before it writes anything.
- **CI lanes as a findings source.** A declared lane's latest failed run is
  read by the inbox slice, its failing titles keyed and filed, the run
  stamped; a red lane past the stamp wakes plan, and the rendered block names
  the lane that woke it.
- **win32 is a supported host** (`spec/cli.md`). Every fs path in `src/` and
  `harness/` composes through the namespaced idiom; git is spoken to in its
  own alphabet, NUL-separated on every listing; the CLI entry check resolves
  through libuv's realpath, which node 22's JS form cannot do over a
  namespaced drive root; a worktree directory name is bounded below git's own
  limit. The Windows lane is the fixture: a red title there is a defect,
  never an accepted gap.
- **A signalled loop takes the whole tick tree down.** The tick child runs in
  its own process group; the supervisor signals it and waits, the child
  signals its agent's group, escalates to `SIGKILL` after
  `supervisorPolicy.killGraceMs` (default 5000, read per tick), and the
  release announces the wait it enters. A bare `flume tick` does the same.
  Release-on-signal is POSIX; stale-reclaim stays the cross-platform guarantee.
- **The tag push publishes.** A `v*` tag runs the release workflow: refuses a
  tag the manifest disagrees with, skips a version the registry already
  resolves, publishes, polls the registry, then smokes the published tarball
  through the shared install script.
- **Engine facts on chain surfaces.** `AgentInvocation.entryTag`;
  `AgentUsage` carries the agent's reported cost; `GateContext.touchedPaths`,
  `stateRootRel`, `commitSha` and `baseSha` are required; `api.gitPath`,
  `api.paths.stateRootRel`, git's worktree registry and decoded status records
  on `FlumeApi`; `failingFiles` on every gate row; a gate's chain-authored
  `verdict` on the tick verdict and the gate-revert record; a thrown gate or
  hook is that gate's failure with its stack as details, never a lost tick; a
  tick's uncommitted tracked edits are reported on the verdict; `FailureStage`
  and the no-commit modes are exported rosters; `matchesAny` is exported.
- **`inheritUserMcp` per phase**, and a differential gate can take an
  engine-reclaimed checkout at a sha under the job namespace.
- **A tick applies the chain factory once**, and the dispatcher's chain
  loading, exit codes, and the plan-artifact layout each have one home.

### Fixed

- **An obstructed ancestor no longer reads as absent.** The existence probe
  refuses a plain file where a directory was expected (`ENOTDIR`) instead of
  reporting the path missing; the prior-attempt store and the merging marker
  prove absence from the path, never from an errno.
- **The tip claim is released on every exit.** The loop installs its release
  handlers before taking either lock; a bare tick releases on
  exit/`SIGINT`/`SIGTERM`; a signalled loop no longer orphans its tick child.
- **`globToRegex` escapes `?`**, so a declared path matches only itself, and
  globs compile in one pass.
- **The changelog miner survives this repository's own range** — a log past
  node's 1 MiB `maxBuffer` is read whole, and a failing git call refuses by
  name — and refuses an unresolvable boundary instead of guessing one.
- **`flume job run` refuses a CJS-context host** through the same arm as
  `tick`; an unreadable merging directory or stop flag is `EX_IOERR`, never
  read as empty.
- **A per cite whose section text heads two sections is refused** at the
  gate, so a duplicate heading cannot silently resolve to the wrong one.
- **The friction harvest's filename is bounded to `NAME_MAX`**, and the
  inline-exec output cap awaits the child it killed.


## [0.15.0] - 2026-09-14

The reporting release: **what the engine holds, the chain reads.** Two
consumers were surveyed against the 0.14.0 engine and each still rebuilt
facts the dispatcher had in hand — the span a gate judged, the prompt a tick
was given, why a gate passed without running, which entry a wave dropped.
This tag puts those on the surfaces a chain already reads, closes an
existence-check class where a present-but-unreachable path read as an absent
one, and removes the last inference the engine made on a chain's behalf.
One hundred twenty-three entries. Chain authors: read
[`docs/MIGRATING-0.15.md`](docs/MIGRATING-0.15.md) — its § 1 is the one break
a typecheck does not catch, the `voluntary-bail` → `clean-exit` rename, and
§ 5 is the hand-carried blocks this tag lets you delete.

### Breaking

- **The no-commit mode `voluntary-bail` is `clean-exit`.** The engine saw one
  fact — the agent exited 0 and committed nothing — and named a reason. The
  mode now states the fact; `VoluntaryBailAttempt` is `CleanExitAttempt`, and
  the record's `constraint` field is `finalMessage`, the same bounded tail of
  the agent's closing prose under a name that quotes rather than classifies.
  A chain predicate keyed on the old string (`rec.mode === "voluntary-bail"`,
  a `noCommit` comparison in `handoff` or `shouldRun`) takes the new one; no
  alias is shipped.
- **`writablePathsGate`'s entry-scope parameter is the resolved path list.**
  The gate took `{ entryPaths, channelPaths }` and unioned them itself; the
  renderer decided scoped-or-not separately. One derivation now decides both
  and hands the gate a `string[]`. A chain that calls the gate directly with
  the struct passes the resolved list; a chain that lets the dispatcher wire
  the builtin changes nothing.
- **A prior-attempt record states its keyspace.** Every record carries
  `key: "entry" | "phase"` beside its `headSha`/`at` anchor, and a record
  missing either reads as absent. Records are gitignored runtime state, so a
  root written by an older engine simply starts clean; a chain that wrote its
  own records through the store's path helpers needs no change.
- **`JobStatus.awake` is `string[] | null`.** An unreadable baton directory is
  reported per job instead of throwing out of every sibling's row.

- **`TickResult.quarantinedTags` is `readonly QuarantinedTag[]`**, each
  `{ tag, key }`, not `readonly string[]`: the run-scoped quarantine keys
  `slug@hash`, so re-scoping a held entry on trunk mints a new key and lifts
  the hold inside the same run. A `handoff` calling `includes(tag)` on it
  reds at the bump, which is the outcome wanted; `docs/MIGRATING-0.15.md`
  § 5.6 walks it. Filed under Added at the cut; moved here because the list
  documents the API, not the curation.

### Added

- **The rendered prompt is persisted before the agent runs.** The exact bytes
  handed to `agent.invoke` land under `<flumeDir>/rendered-prompts/`, keyed
  like the prior-attempt record, and the verdict's invocation row names the
  file as `promptPath`. A tick's input is on disk beside its output.
- **The span base is reported.** `GateContext.baseSha`, `TickResult.baseSha`
  and `ShipContext.baseSha` name the commit the span was provisioned from, at
  both concurrencies, and the verdict's span row records it. An `afterMerge`
  gate can now tell a trunk commit the tick ignored from one that landed
  after it branched. `GateContext.entry` names the fanout entry the span was
  provisioned for, at both stages.
- **`GateResult.skipped?: string`** — a gate that passed without running says
  so as a field, copied verbatim onto the verdict. `chainLoadGate`'s
  untouched-chain green is the standing instance. `ok` remains the verdict.
- **`api.git.readFileAtRef`** — the engine's own bytes-at-a-sha reader,
  beside `showNameOnly`: an absent path is `null`, an unresolvable ref
  rejects, and the 16 MB buffer is the engine's. Two chains had hand-rolled
  `git show` and read every failure as an absent file.
- **`TickResult.provisionFailures`** and **`FanoutEntryOutcome.mergeOutcome`**
  — an entry whose worktree or `setupWorktree` failed is named once, on its
  own field; a park and a cherry-pick conflict, which read identically on the
  flag triple, are told apart by the wave's own merge record.
- **A declined ship is a prior attempt.** `shipped: false` writes a
  `not-shipped` record under the entry's key, rendered into the retry's
  `<prior-attempt>` block and served on `TickContext.priorAttempts`; two chains
  had rebuilt "was the last attempt declined" from the verdict log.
- **Stale prior-attempt records are cleared at the wave's queue read.** A
  record whose entry left the queue unshipped no longer stands forever, and
  `PriorAttemptKeyspace` and `QuarantinedTag` are exported.
- **A merge a crash interrupted is refused at the next start.** The merge
  stage stakes `<flumeDir>/merging/<slug>.json` before each cherry-pick and
  retires it after the queue rewrite; a survivor refuses `loop` and `job run`
  with EX_CONFIG (78), naming the entry and branch, and touches nothing.
- **The builtin gates take `when`.** `tscGate({ when: "afterMerge" })` is the
  same check at the trunk point; omitted, `afterCommit` as before.
- **A singleton's `shouldRun` is consulted before provisioning.** A decline
  costs a `rev-parse` and the pending read, not a worktree and an install.
- **Chain-load failure is reported, never swallowed.** `status`, `job status`,
  `wake` and `sleep` share one observational load that names the thrown
  message on stderr and what proceeding costs; exit codes and stdout are
  unchanged.
- **Runtime ignores are merged at loop start** for the default state root and
  now name the stop flag, both verdict artifacts, the friction dir, the
  merge-stage marker dir and the rendered-prompt dir. An adopter upgrading by
  hand adds `.flume/rendered-prompts/` and `.flume/merging/` to their ignore
  file.
- `noUnusedLocals` is on: a dead import is refused at the type rung.
- Docs: `docs/CHAIN-AUTHORING.md` tabulates every `TickContext` field, teaches
  all six prior-attempt modes, rescopes the worktree hooks to both
  concurrencies, and is pinned to the engine types it quotes; `docs/CLI.md`
  documents `check`'s no-consumer route and the observational load's report;
  `.flume/chain.ts` is named as the walkthrough's living reference.

### Fixed

- **A present-but-unreachable path no longer reads as absent.** `existsSync`
  collapsed every stat error to `false`, so a stripped traversal bit made a
  live `loop.pid` read as no supervisor, an unreadable `awake/` read as
  hibernating, and an unreadable `.flume` printed "no jobs". Twelve sites
  now distinguish ENOENT from everything else through one probe: the stop
  flag, the tip claim, the loop lockfile, `loop.pid`, the awake flag, the
  relocated and post-tick `pending.json`, `chain.ts` at load, the `.flume`
  ancestor walk and job state root, the worktree path, the prior-attempt
  record, and bay discovery (which maps its refusal to EX_IOERR).
- **Provisioning removes only a path git registers as this repo's worktree.**
  The occupied-path fallback was a blind recursive delete reachable by a
  sibling job's live worktree under a shared `FLUME_WORKTREES_DIR`; one
  registry probe now answers for provisioning and the startup sweep alike,
  and an unreadable registry removes nothing and says so.
- **A singleton's worktree-prune throw enters the failure accounting** instead
  of a warning, so the supervisor's consecutive-failure backstop can see a
  deterministic prune wall.
- **An unreadable `pending.json` on the post-tick re-read degrades** — warn
  with the errno, report an empty `pendingAfter` — instead of throwing away
  the `TickResult` for work that already landed.
- **`flume check` on a chain with no fanout phase passes its fence step
  explicitly** instead of reporting every declared path as a violation
  against an empty fence.
- **The prior-attempt snapshot dir and record share one slug**, so
  `plan_sweep` no longer writes two differently-named artifacts, and a key
  carrying path separators cannot resolve the `rm -rf`'d snapshot dir outside
  `prior-attempts/`.
- **The win32 `.cmd`-shim spawn retry has one home** (`src/spawnShim.ts`)
  across the gate, install and agent spawn sites.
- **The worktree base is resolved in one place**, and the docs' claims about
  it are pinned to the resolver.
- **The fence has one derivation.** The harness block's stated fence, the
  write guard's enforced fence, and the queue pre-check `flume check` and
  `pendingGate` share are one computation, so none can disagree.
- Test infrastructure: a leaked `.flume` above the fixtures is refused at
  both ends instead of silently retargeting every CLI verdict; every spawned
  child's exit status is read through one mechanism, so a CLI that never
  started cannot read as one that ran and failed; every judge leg pins its
  judged set populated.

### Changed

- Modules extracted from the dispatcher and CLI: `loopSupervisor`,
  `priorAttempts`, `friction`, `worktrees`, `spawnShim`, `cliChainLoad`.
- The cascade example runs its suite at `afterMerge`, judges its `tests[]`
  through a trunk gate the chain ships, splits plan into an ordered slice
  ladder driven off a real `TickResult`, and drops its spec phase.
- Release-line cites are cut from `src/`, `examples/` and `docs/`, and the
  grammar is pinned shut; `spec/` is pinned against path locators and
  internal-member cites.
- The rendered core hints and two shipped option doc comments no longer
  carry this repo's vocabulary.


## [0.14.0] - 2026-09-08

The roots release: **the chain is handed what the engine resolved.** Every
chain surveyed this cycle carried the same two blocks by hand — an env read
with a `?? CHAIN_DIR` fallback to find its own state root, and a re-run of the
dispatcher's pickability verdict to decide whether to wake. Both are engine
facts. This tag puts them on the surfaces a chain already reads, closes the
livelocks the rebuilt copies caused, and hardens the merge path against the
one field-traced data-loss window (temper, 0.13.0). Twenty-two entries.
Chain authors: read [`docs/MIGRATING-0.14.md`](docs/MIGRATING-0.14.md) — its
§ 1 is the one break, a `pendingGate` option that moves onto the chain, and
§ 2 is the hand-carried blocks this tag lets you delete.

### Breaking

- **`PendingGateOptions.pendingPath` is retired.** The queue path is declared
  once, on `Chain.pendingPath` (default `plan/pending.json`, the `seedDir` /
  `friction` idiom), and every reader — the dispatcher, `flume status`,
  `flume check`, `flume job status`, and `pendingGate` through
  `GateContext.pendingPath` — resolves that one value. A chain that passed
  the option to `pendingGate` drops it; a chain that relocated the queue
  declares it on the chain instead, and gets the same absolute / escapes-root
  refusal `Chain.friction` already had.

### Added

- **`FlumeApi.paths`** — `{ repoRoot, configDir, flumeDir }`, absolute, the
  identity-same values the dispatcher was constructed with. A chain placing a
  per-run artifact resolves against `api.paths.flumeDir`; `process.env.FLUME_DIR`
  remains the child-process channel spawned agents and gates inherit, not a
  read path for chain code. The roots are required at API construction, so no
  fallback leg exists to encode a wrong answer.
- **`TickContext.pickable`** and **`TickContext.priorAttempts`** — the entries
  the dispatcher would select right now (the same `isPickable`-plus-quarantine
  computation fanout selection uses, now run for singleton ticks too), and
  every persisted `PriorAttempt` record read with the engine's own reader.
  `PriorAttempt` is exported so a chain can name the map's value type.
- **`TickResult.pickableAfter`, `flumeDir`, `configDir`, and `entries`** —
  `pendingAfter` filtered by the post-tick pickability verdict; the resolved
  roots; and, under fanout, one `{ tag, committed, shipped, reverted,
  declined?, noCommit? }` record per provisioned entry, reported before the
  wave folds them into its summary. The fold loses a sibling's bail the
  moment another entry ships; `entries` keeps it legible to `handoff`.
- **`ClaudeCodeOptions.model`** renders `--model <value>`; undeclared, the
  binary's own default applies. Replaces the `extraArgs: ["--model", m]`
  helper two chains had each written.
- **`src/paths.ts` owns the state root's layout** — `STATE_ROOT_NAMES` and one
  accessor per runtime path (`awakeDir`, `priorAttemptsDir`, `loopLockPath`,
  `stopFlagPath`, `resolvePendingPath`). Seventeen literal spellings across
  four modules routed through it; a job's runtime `.gitignore` derives from
  the same record.
- `docs/CLI.md` documents `stop`, `log`, `check`, and `friction`.

### Fixed

- **The afterMerge revert refuses to rewind over a foreign commit.** A gate can
  run long enough for an operator to commit to trunk behind it; the revert
  reset the checkout to the pre-cherry-pick tip regardless, discarding that
  commit with the entry's own. `checkMergedTipUnmoved` now compares the tip to
  the merged sha immediately before the reset. A mismatch skips the reset and
  routes through the existing revert-refused reporting: the commit stays on
  trunk, the entry stays pending, and the verdict names both shas.
- **A gate-revert digest keeps both ends.** The `<prior-attempt>` block carried
  the last 8 KB of a gate's output — for vitest, the per-test pass lines and
  the closing counts, with the `Failed Tests` section elided whole. Four
  records in one day told a retry how many tests failed and never which. The
  digest now keeps the head and a 1 KB tail with a visible elision marker.
- **An afterCommit gate with a repo-external `configDir` receives it verbatim.**
  The worktree rebase had no escape test, so `FLUME_CONFIG_DIR=/elsewhere`
  rebased into a path the worktree never had. The rebase now delegates to
  `computeStateRootRel`, which three sibling call sites already used.
- **The test harness refuses a missing CLI entry point** instead of reporting
  exit 1 — a status node returned for a file it could not find, which fourteen
  `toBe(1)` assertions had been passing over.
- **`claudeCode` extracts `finalMessage` from its own stdout.** The dispatcher
  re-parsed the provider's stream-json a second time at bail-record time;
  `Agent.ts` is the one module that knows a provider's transcript shape.

### Changed

- Documentation retargeted at the surfaces above: `docs/CHAIN-AUTHORING.md`'s
  canonical decorator composition and per-run-artifact section, the
  `setupWorktree` / `extraEnv` / `GateContext.configDir` doc comments (which
  asserted the negation of shipped singleton behavior), and the two orphaned
  doc blocks in `Dispatcher.ts`. `tests/retired-narration.test.ts` pins each
  retired shape across `docs/`, `README.md`, `src/`, and `.flume/chain.ts`.

## [0.13.0] - 2026-09-03

The feedback release: **the engine hands out what it knows.** Every entry
here traces to a consumer harness (temper, freelance and a private consumer)
that had to rebuild an engine fact by hand — parsing agent output the engine
had already decoded, copying a path rule it owns, inferring from commit
shape whether a phase ran, or handing off on a queue the supervisor was
silently skipping. The fixes report facts; the wake decisions stay the
chain's. Nine GitHub issues close on this tag. Chain authors: read
[`docs/MIGRATING-0.13.md`](docs/MIGRATING-0.13.md) — its § 1 is a
`pending.json` rewrite the first tick after the bump refuses without.

### Breaking

- **`gate.blockedBy` carries `tags`, a non-empty list** (`spec/pending.md`,
  *The entry core*). The single-`tag` form is gone: a DAG with two parents
  was being flattened into a spine of dependencies that did not exist,
  destroying at authoring time the parallelism the fanout partitioner exists
  to find. An entry is pickable once **every** named tag has shipped; wave
  auto-unblock removes shipped tags one at a time and opens the gate when
  the list empties. An empty list is a parse error, never an open gate.
  Migration: rewrite `{ "kind": "blockedBy", "tag": "X" }` as
  `{ "kind": "blockedBy", "tags": ["X"] }` in `pending.json`, and update any
  prompt or rule prose that spells the old shape — `renderSchemaForPrompt`
  already renders the new one.

### Added

- **`TickResult.quarantinedTags` and `TickResult.nothingPickable`**
  (`spec/loop.md`, *The no-commit taxonomy*). A fanout tick that found nothing
  to run says so, and names the tags selection skipped because the supervisor
  quarantined them this run. Without them a chain handing off on "anything
  open" re-woke a phase that would pick nothing until `--max` — the live-lock
  temper's dogfood chain reported twice. `pendingAfter` stays the queue as
  it is on disk.
- **`supervisorPolicy.partitionIgnore`** (`spec/pending.md`, *Fanout
  partition*). Globs the fanout partition treats as touched by nobody — a
  per-member lock every ship re-pins, a generated index — so a job whose every
  entry shares one file no longer serializes to a one-entry wave. Narrows the
  partition set only; the fence, the write guard, and ship detection are
  untouched. Read per tick like `maxParallel`.
- **Tick verdicts are anchored and carry usage** (`spec/loop.md`, *The tick
  verdict*). Every verdict has `headSha` and `at`, so "has the world moved
  since this phase last ran" is a comparison against engine state and a
  phase need not commit on a quiet tick to leave an anchor. `invocations[]`
  holds one row per agent run — tag, model, turns, duration, and input,
  output, cache-creation, and cache-read tokens as separate fields, because
  cost is unrecoverable without the cache split. `readLatestVerdictsSync`
  serves the latest verdict per phase to `shouldRun`/`handoff`, which cannot
  `await`. `TickVerdictInvocation` and `AgentUsage` are type-exported.
- **Prior-attempt records are anchored, and their path rule is exported**
  (`spec/loop.md`, *Prior-outcome feedback*; `spec/pending.md`, *What the
  package exports*). Every record carries `headSha` and `at`; `slugify`,
  `priorAttemptPath`, and `priorAttemptsDir` ride `src/index.ts` and
  `FlumeApi`, so a chain scanning `prior-attempts/` uses the engine's rule
  instead of a copy that breaks silently on rename.
- **`Gate.command` renders in the `<harness>` block** (`spec/chain.md`, *The
  builtin gates*; `spec/prompt.md`, *The harness block*). `shellGate` and the
  package-manager gates built on it declare the command line they will run,
  and the harness block shows it beside the gate's name, so a chain wanting
  the agent to self-check before committing no longer restates the command
  from a parallel constant.
- **`GateResult.failingFiles` and the `suspectFlake` marker** (`spec/chain.md`,
  *What a gate returns*). A gate whose runner can name the files it failed on
  reports them; the engine marks a gate-revert record `suspectFlake` when
  every named file is disjoint from the reverted span's footprint. Derived
  from the two lists, never from gate prose; no builtin populates the field
  yet.
- **`GateContext.stateRootRel`** (`spec/chain.md`, *What a gate receives*).
  The state root's path relative to the primary repo root, set when the
  state root lives inside the repo. `flumeDir` is declared as the primary
  checkout's state root at both gate points and is not nested under an
  `afterCommit` gate's `repoRoot` — the worktree lives inside it — so a gate
  reading a tracked state-root file at the gated sha goes through this field.
- **`tickVerdictPath` / `tickVerdictsLogPath`** exported beside the verdict
  readers.

### Fixed

- **`pendingGate` judged the previous commit, not the gated one.** It read
  trunk's `pending.json` from `flumeDir` while running inside the singleton
  worktree 0.12 introduced, so it passed the plan commit that filed an
  off-fence entry (green over zero entries) and reverted the next commit that
  repaired it. It now reads the queue at `ctx.commitSha` through
  `stateRootRel`, keeping the disk read only for a state root relocated
  outside the repo. Found by the posture sweep on this repo's own loop.
- **`cherry-pick --abort` no longer fires blind.** The abort runs only when
  sequencer state exists, and staged bystander work on the primary checkout
  is captured as a dangling commit before the merge stage begins, its sha on
  the verdict as `bystanderCheckpointSha` (`spec/loop.md`, *Crash equals
  stop*).
- **The friction harvest no longer re-delivers a committed note.** The bound
  is untracked-at-worktree-HEAD: a note the tick committed is delivered by
  its commit or its revert snapshot, not a second stamped copy the operator
  reconciles by hand (`spec/worktrees.md`, *Teardown harvest*).
- **Four doc sites still described singleton ticks committing to trunk**
  (`GateContext.repoRoot` and `GatePhase` JSDoc, `docs/CLI.md`'s job-status
  note, the README's worktree-relocation heading). All read the 0.12 model
  now; the CLI note also says gitignored job state survives a branch switch.

### Changed

- `src/cli.ts` is split along its four seams — help text, state and job
  resolution, verdict formatting, job-verb dispatch — with `main()`'s argv
  switch as the residual. No behavior, exit code, or CLI surface changed;
  `tests/cli.test.ts` splits the same way.
- `spec/chain.md` *Gate placement* states the wave case: sibling ships
  compose only on the trunk, and only `afterMerge` sees the composition. A
  chain that placed its load-bearing verify at `afterCommit` gated every
  commit and never the wave. It also states that a gate declining to judge a
  channel-only commit is a chain-side wrapper over `touchedPaths`, not an
  engine flag.

## [0.12.0] - 2026-08-18

The durability release: **the loop survives its operator.** Derived from two
weeks of live downstream operation (fourteen field incidents, each reproduced
or mechanism-traced against the tree before any fix shipped), this release
re-founds the engine's git discipline on four guarantees: foreign commits are
legal at any time; graceful stop is a file flag; crash equals stop; and reads
that gate dispatch come from merged state. Chain authors: read
[`docs/MIGRATING-0.12.md`](docs/MIGRATING-0.12.md).

### Breaking

- **Singleton ticks run in a worktree** (`spec/worktrees.md`, *Singleton runs
  in a worktree*). A singleton phase's agent commits on a private
  `flume/[<namespace>/]<phase>` branch and lands on trunk through the same
  cherry-pick + `afterMerge` machinery a one-entry wave uses; the operator's
  checkout is theirs at every moment of a run. Consequences:
  - `setupWorktree`/`teardownWorktree` hooks and `extraEnv` now fire for
    singleton phases — a singleton tick pays provisioning plus whatever the
    chain's setup does.
  - an `afterMerge` gate on a `concurrency: "singleton"` phase is live
    machinery; the 0.11 dead-declaration refusal for that shape is retired.
  - tip verify's parent-equality leg — the fixed-depth `reset HEAD~N` behind
    every operator-commit soft-reset in the incident file — is retired with
    the shared ref that necessitated it. Ancestry is the only agent-commit
    check, and the revert note + prose snapshot ride one revert path for
    both concurrencies.
- **Merge sites absorb foreign commits — the claim refuses, git arbitrates**
  (`spec/loop.md`, *Tip verify — one writer per branch, absorption at the
  merge*). No expected-tip sha comparison exists anywhere in the merge path:
  before each cherry-pick and the pending-ledger commit, the one question is
  whether another live engine instance holds the tip claim. No → proceed
  onto whatever tip is current (a conflict aborts into that entry's
  `MergeFailure`; the foreign commit is never touched). Yes → refuse. An
  operator committing law, prompts, or chain config mid-run is ordinary
  history. Absorbing the ledger commit also closes the documented
  queue-behind-tree hazard (shipped entries re-dispatched after a mid-wave
  ref move). Semantic compatibility of the merged tree is owned by
  `afterMerge` gates — the contract now states they are its *only*
  validation; place correctness gates there (`spec/chain.md`, *Gate
  placement*).
- **Bare `flume tick` takes the tip claim** around its single tick, refusing
  (exit 1) when another live process holds it. A loop-spawned child runs
  under the supervisor's claim, told via `FLUME_TIP_CLAIM_HELD` — never
  inferred from pid arithmetic. With absorption in place the claim is the
  only concurrent-engine defence, so claimless ticks are gone.
- **Dispatch reads come from the committed tip** (`spec/pending.md`). The
  decide-reads and the wave-end rewrite read source `pending.json` from
  `HEAD:` rather than the working tree; a hand-edited, uncommitted
  `pending.json` is now inert (it was always illegitimate). `flume check`
  stays the declared tree-reading exception.
- **Stray positionals refuse, exit 2** on `tick`, `loop`, `stop`, `check`,
  and past `wake`/`sleep`'s `<phase>` (`spec/cli.md`, *Subcommand surface*) —
  `flume tick plan` used to silently tick whichever phase was awake (gh#1).
  `status` remains the named exit-0-always exception.
- **Primary-checkout reverts carry keep-semantics** — `git reset --keep`,
  never `--hard`. An engine revert preserves uncommitted state it did not
  author, and a bystander collision refuses atomically as a new
  `afterMerge-revert-refused` merge outcome naming both shas (commit stays
  on trunk; siblings and the ledger rewrite proceed) instead of wiping the
  one tree that may hold two writers' work.

### Added

- **`flume stop` and the stop flag** (`spec/loop.md`, *Graceful stop*):
  presence of `<flumeDir>/stop` ends the run at the next tick boundary — the
  in-flight tick finishes, merges or parks, the claim releases. Presence at
  start refuses the run until the flag is removed (the operator's ack), so a
  stale flag can never silently swallow a scheduled run; `flume status`
  reports the flag with its current consequence. `touch` on the path is
  equally the interface; there is deliberately no `unstop` verb. Kills stop
  being the pause mechanism — on win32 they never could be (`SIGTERM` runs
  no handler).
- **Crash equals stop, stated and closed** (`spec/loop.md`): stale
  `loop.pid` and tip claims self-reclaim, and `flume loop`/`job run` sweep
  worktrees and `flume/**` branches abandoned by a killed tick at startup —
  under the tip claim, scoped to entries git itself registers as this
  instance's worktrees, so a shared `FLUME_WORKTREES_DIR` never loses a
  sibling job's live directories.
- **The tick verdict records each span's head sha** — a parked or refused
  span whose gates passed is re-cherry-pickable from the verdict alone
  (objects survive worktree teardown until gc), never re-run at full agent
  price. Exercised three times in anger during this release's own
  derivation.
- **A run finishes on the contract it started with** (`spec/loop.md`): tick
  children re-read HEAD every spawn while the supervisor stays at its launch
  version, so a ship that changes the supervisor↔child contract ends with
  `flume stop` + relaunch — the documented rule that prevents fresh children
  reading their own stale supervisor as a foreign engine.

### Fixed

- `pinLongPaths` checks `core.longpaths` before writing it — the blind
  repeat write raced external holders of the shared `.git/config`
  (field-reported EACCES on waves ≥ 2, win32); steady-state writes are gone
  entirely.
- Friction harvest moves only files new relative to the worktree's base
  commit — an agent-committed note no longer re-deposits once per wave
  member, unbounded. Probe failures isolate per file; harvest never aborts
  a wave.
- Gate-revert digests preserve the failure block — the prior-attempt record
  carries the test runner's "Failed Tests" section instead of a capped
  transcript prefix of passing-test noise (twice in one day the failing
  test's identity was unrecoverable from disk).
- `flume friction`, `frictionCountLine`, and `countFrictionFiles`
  distinguish unreadable from absent/empty across both status surfaces
  (loud-or-nothing); `flume check`'s ENOENT split is the shared precedent.
- `chainLoadGate` resolves `chain.ts` under the config dir instead of
  hardcoding `.flume/` beneath the gate's cwd — no silent no-op under a
  relocated config.
- Per-entry `ShipContext.gateResults` no longer accumulates earlier wave
  entries' `afterMerge` results into later entries' context.
- `hermeticEnv` strips every `FLUME_`-prefixed variable, pinned by prefix
  rather than a list that drifts behind its subject.
- Deep-path fs calls in `job.ts`, `Dispatcher.ts`, and `cli.ts` (`loop.pid`)
  ride `namespacedJoin`, closing win32 MAX_PATH gaps at sites the
  platform-facts sweep surfaced.
- The default test lane is deterministic under gate load: real-agent and
  engine-behavior subprocess tests moved to the integration lane, the
  fanout-parallelism probe made event-based, and `spec/worktrees.md`'s lane
  triggers recalibrated to the measured cost drivers — the flake class that
  gate-reverted three innocent entries in one day.

## [0.11.0] - 2026-08-05

The first *published* 0.11 — the `v0.11 §N` labels cited in the 0.10.0
section below remain planning labels from the pre-flatten spec corpus and
do not refer to this release. Upgrading a 0.10.x chain: read
[`docs/MIGRATING-0.11.md`](docs/MIGRATING-0.11.md) — its § 1 names a check
to run **before** bumping the pin. From any earlier pin, do
[`docs/MIGRATING-0.10.md`](docs/MIGRATING-0.10.md) first.

### Breaking

- **A dead declaration is refused at chain load** (`spec/chain.md`, *A dead
  declaration is refused at load*). Two statically decidable shapes that
  previously loaded silently now fail with a usage-shaped error naming the
  field and the declaration that disarms it:
  - `phase.entryChannelPaths` without `phase.scopeWritesToEntry: true` — the
    channel allowance is only consulted on a scoped tick, so without the
    flag the globs govern nothing. Field-traced as the unmigrated-0.9 shape
    (a chain that kept its channel paths across the narrowing-becomes-opt-in
    flip and silently ran under the wider fence) — in both downstream
    consumers *and* this repo's own dogfood chain.
  - a gate declaring `when: "afterMerge"` on a `concurrency: "singleton"`
    phase — the merge loop is the only site that executes those gates, and
    a singleton phase never enters it.

  The bar is static deadness, never disuse: an empty `entryChannelPaths: []`
  on a scoped phase and an `afterMerge` gate on a fanout phase both still
  load. Fix by deciding what the dead declaration meant: add the missing
  flag (restoring your pre-0.10 narrowing intent), or delete the dead lines.

### Added

- `Chain.supervisorPolicy.tickTimeoutMs` — the per-invocation wall-clock cap
  `DispatcherOptions.tickTimeoutMs` already enforced is now chain-settable,
  read per tick off the resolved chain like `maxParallel`. Previously a
  CLI-driven chain had no way to set it, leaving autonomous loops with no
  runaway brake short of an operator watching verdict lines.
- `flume log [-n N] [--json]` — read verb over `tick-verdicts.jsonl`: the
  last N tick verdicts (default 10) as fixed-format lines, or verbatim JSONL
  under `--json` for a supervising agent. Prints only facts the verdict
  records carry — park/bail vocabulary stays the chain's.
- `flume check` — validates the working tree's `pending.json` without
  spending an agent: the real parse plus fence arithmetic against the
  consumer phase's declared fence, exiting `EX_DATAERR` (65) with the entry
  and offending paths on refusal. Deliberately engine-mechanics only; chain
  gates need a tick's `GateContext` and do not run here.
- `flume friction [name]` — lists the declared friction channel's notes, or
  prints one verbatim. The engine's lifecycle guarantee over the channel is
  interpretation-freedom, not read-freedom (`spec/chain.md`); an undeclared
  channel refuses usage-shaped.
- `matchesAny` rides `FlumeApi` — chain path policy (a `shipped` predicate,
  a fence-adjacent gate) now shares the same glob matcher the write fence
  enforces with, instead of hand-rolling a second grammar beside it.
- `flume job new` ends by printing the next step (`flume job run <name>`),
  closing the first-run trap where a seeded-but-never-woken job greets its
  operator with "no phases awake; hibernating".

### Changed

- **The repeated-identical-failure backstop covers every per-entry failure
  fact the verdict records** — provisioning, merge-stage (cherry-pick), and
  gate reverts — keyed by stage-tagged signature (`spec/loop.md`, *Repeated
  identical failures — quarantine, then abort*). Previously only
  provisioning failures were tracked, so a deterministic cherry-pick
  conflict re-bought a full agent invocation every lap with no brake
  (field-traced: seven paid laps on one dirty-trunk conflict).
  `supervisorPolicy.quarantineScope`/`abortThreshold` govern all three
  stages; voluntary parks never join the accounting. A run that previously
  spun forever on a deterministic merge/gate failure now quarantines the
  entry or aborts at the threshold.

### Fixed

- **The fanout collector no longer orphans a multi-commit entry** (downstream
  report, 0.10.1). Per-entry tip verify now checks **ancestry of the
  recorded base** instead of parent equality, so an agent that commits and
  keeps working — a tidy-up commit, a test fix — produces a completed entry
  whose whole span gates and cherry-picks, not a `tip moved (no commit)`
  refusal whose soft-reset the worktree teardown then destroys. A genuine
  non-descent refusal (something rewrote the private branch) now names both
  shas — previously the log printed only the observed HEAD's *parent*,
  reading the agent's own work as the intruder and leaving the span's tip
  undiscoverable — and lands in the tick verdict as its own dropped-work
  merge-outcome fact instead of silence (`spec/loop.md`, *Tip verify*,
  per-leg split). The singleton trunk leg keeps parent equality and its
  declared full-span trade; its ambiguity premise holds only on a shared ref.
- A run whose every tick fails purely at the merge stage now exits non-zero:
  merge failures that ship nothing join the errored-tick accounting, per
  `spec/loop.md`'s exit-code contract ("the run never lies to CI"). CI that
  previously saw exit 0 from such a run will now — correctly — fail.
- `flume job status` reports a job whose `pending.json` read fails
  (permissions, a directory at that path) as unparsable in that job's row
  instead of silently absent, and one broken job no longer hides its
  siblings.
- `Baton`'s fs calls route through `namespacedJoin`, so wake/sleep markers
  survive Windows' ~260-char total path limit under a deep state root or
  per-job dir.

## [0.10.1] - 2026-08-05

### Fixed

- The published tarball now carries `docs/` and `examples/`. `package.json`'s
  `files` allowlist covered only `dist`, `bin`, `README.md`, `LICENSE`, and
  `CHANGELOG.md`, so every relative link in the two shipped markdown files
  dead-ended inside `node_modules` — including
  [`docs/MIGRATING-0.10.md`](docs/MIGRATING-0.10.md), which 0.10.0's own
  changelog heading instructs the reader to consult *before* bumping their
  pin. A consumer upgrading from `0.6.x` or `0.9.0` could not reach the guide
  from the artifact they installed. `docs/PRD-*.md` stays out: a draft design
  record is not consumer material.

- CI's npm-pack file-set guard understands negated `files` entries. It
  attributed every entry as an exact path or a directory prefix, so a `"!"`
  entry matched nothing packed and tripped the under-inclusion check. A
  negation is now held to the opposite bar — it must match something on disk
  (a negation that excludes nothing is stale narration reading as a live
  exclusion) and that match must be absent from the tarball (or npm did not
  honor it). Verified against all three cases: a live negation passes, a
  stale one fails, and a leaked one fails
  (`.claude/rules/engineering.md`, "A green verdict is proven non-vacuous").

## [0.10.0] - 2026-08-04

The successor to `0.9.0`. No `0.10`/`0.11` split was ever published — the
`v0.10`/`v0.11` labels cited throughout this section are *planning* labels
from the pre-flatten spec corpus (`spec/RELEASE-v0.*.md`), not released
versions. Upgrading an existing chain from any earlier pin: read
[`docs/MIGRATING-0.10.md`](docs/MIGRATING-0.10.md) — it carries a routing
table by starting version, and its § 3 has a step that must land **before**
the pin bump.

### Breaking

- `GateContext.repoRoot` is no longer optional
  (`.claude/rules/engineering.md` "Narration is the ladder's bottom rung" —
  GATECONTEXT-REPOROOT-REQUIRED): every dispatcher-constructed context has
  set it since v0.7 §6, so the `?` only let stale hand-built fixtures
  compile. A hand-built `GateContext` (a gate's own test) must now set
  `repoRoot`.

- A chain module now default-exports a **factory**, `(api) => ({ chain })`,
  instead of a `Chain` object (v0.11 §6). Every engine value a chain
  composes with — gates, agent constructors, schema helpers, `git`
  read-helpers, `readTickVerdicts`, the error classes it branches on with
  `instanceof` (`CjsContextLoadError`, `PendingParseFailure`,
  `InlineExecRenderError`, `TipClaimHeldError`) — arrives on that `api`
  parameter; a chain's only remaining
  engine import is `import type`, which is erased at runtime. `agent` and
  `forkResolver` move from named module exports onto the factory's return
  (`{ chain, agent, forkResolver }`), because a named export cannot receive
  the API. A default export that is not a function is refused, naming the
  migration, rather than falling back to the old shape.

  This removes the dual-engine process class by construction. A chain that
  imported engine values resolved them by walk-up from its own directory,
  so whenever the running engine was not the copy that walk-up found, one
  process held two engines — one driving the dispatcher, one building the
  chain's phases — with `instanceof` and module-level state split across
  them *at equal versions*, nothing reporting it, and commits as the
  output. It also fixes a globally-invoked engine dying with a raw
  `ERR_MODULE_NOT_FOUND` for the package that was executing. New exports:
  `FlumeApi`, `ChainFactory`. See `docs/MIGRATING-0.10.md` §2.

- The `job/<name>` branch convention is retired from `job new`/`run`/`rm`
  (v0.11 §2/§3): `job new` no longer creates or checks out a branch — it
  baseline-commits the seeded harness on the current HEAD and leaves it
  there; `job run` no longer asserts or checks out `job/<name>`; `job rm`
  no longer checks out the branch, and its cleanup commit lands on the
  current HEAD instead. A job is now exactly `.flume/jobs/<name>/` — the
  operator's branch is never touched, so `job rm` on an already-removed job
  dir is a usage error (exit 2, "no job") rather than a no-op. The
  tick/loop `HEAD == job/<name>` guard (and its exit-1 documentation) is
  removed — `--job`/`FLUME_JOB` now run on whatever branch is current.
  Existing `job/<name>` branches are the operator's to integrate or delete.

- `flume job extract` and `Chain.harvest` are removed entirely (v0.11 §3):
  the clean-history ending (fork a branch, sync intake, cherry-pick
  non-harness commits, harvest declared paths, delete the job) is no longer
  engine machinery. Run the job on a side branch and integrate it with
  ordinary git — merge keeps the record, squash keeps it clean; friction
  files are still readable off the working tree by their owner (`Chain.friction`,
  unchanged). A repo with a live `job/<name>` branch integrates or deletes it
  by hand; there is no replacement verb.

- An inline-exec span that fails to resolve (non-zero exit, spawn failure,
  `sh` not found, output-cap overrun) now **aborts the prompt render** —
  the agent is never invoked, and the tick classifies as a no-commit
  `render-refused` outcome distinct from a voluntary bail (v0.10 §3). The
  `<exec-failed cmd="...">stderr</exec-failed>` substitution is deleted: a
  chain that relied on a tolerated failing span silently sending anyway
  will now fail its tick loudly instead. The error names every failing
  span's command text and stderr.

- Entry-scoped write narrowing is now an explicit chain opt-in,
  `Phase.scopeWritesToEntry` (default `false`), instead of automatic engine
  behavior on every fanout tick with an assigned entry
  (PENDING-SCOPEWRITESTOENTRY-OPTIN). Undeclared, a fanout tick's rendered
  fence and its `writablePathsGate` see the phase's `writablePaths` ceiling
  only — byte-identical to a singleton tick's. Declared `true`, behavior is
  what every fanout tick got before: `declaredPaths(entry) ∪
  entryChannelPaths` as the fence, `writablePaths` as the outer ceiling.
  **A chain that relied on the old automatic narrowing must declare
  `scopeWritesToEntry: true` on the consuming phase.** Where a phase may
  write is a standing phase/phase relationship, not a producer entry's
  business; the old default also forced `files` to serve two opposed masters
  — a narrow, honest declaration for the fanout partition's disjointness key
  and a wide, defensive one to avoid reverting the commit — at a measured
  cost of mean first-batch wave width falling from 3.17 to 1.99 at
  `maxParallel: 4`.

- Ship classification no longer inspects which paths a commit touched. An
  entry ships when its commit landed and its gates passed; anything beyond
  that is the chain's call, through a new optional
  `Phase.shipped(ctx: ShipContext): boolean` predicate consulted after the
  merge (SHIP-CLASSIFICATION-DROPS-PATH-PREDICATE). The engine previously
  diffed the cherry-picked commit against `declaredPaths(entry)` and kept a
  zero-overlap entry pending, which made `entry.files` load-bearing for
  shipping; it is now a partition prediction and a fence input only. The
  `MergeOutcome` member for the not-shipped case is renamed `channel-only` →
  `not-shipped`. **A chain that wants a park signal declares one** — this
  repo's own chain returns `false` when a commit's only changed file is its
  park file. There is no engine-side default beyond "landed and green ships"
  (`.claude/rules/engine-boundary.md`, "Told, not inferred").

- `flume render` is removed (CLI-RENDER-REMOVAL). It previewed with the
  wrong fence, the wrong prior-attempt state, and its own re-derivation of
  pickability that disagreed with the dispatcher's — three ways to show an
  operator a prompt the next tick would not send. There is no replacement
  subcommand. `renderPrompt` (`src/Prompt.ts`) is untouched and stays a
  public export: it is the tick's own render path.

- An inherited cross-repo `FLUME_DIR` is refused (`CrossRepoFlumeDirError`,
  exit 2 — CLI-FLUMEDIR-CROSS-REPO-ROOT-REFUSAL). `FLUME_DIR` is absolute
  and child processes inherit it, so a nested `flume` invocation in a
  *different* repository wrote to the outer repo's control plane — observed
  on disk when a CI-smoke run inside a tick planted an awake flag in this
  repo's live baton. Provenance is **stamped, never inferred**: the
  environment write-back now also sets `FLUME_DIR_RESOLVED_FOR=<repoRoot>`,
  and the refusal fires only when a pre-existing stamp disagrees with the
  freshly-resolved `repoRoot`. A value typed fresh for this invocation
  carries no stamp and is never refused on that basis, whatever its path
  shape. Separately, `wake`/`sleep` now load the chain best-effort (the
  pattern `status` already uses) and refuse (exit 2) a phase absent from its
  declared phases, before touching the awake marker.

- `--job` / `FLUME_JOB` naming a state root that does not exist is refused
  at the resolution seam (exit 2 —
  CLI-JOB-FLAG-REFUSES-NONEXISTENT-STATE-ROOT) instead of silently
  materializing `.flume/jobs/<name>`, which turned a typo into a bare,
  unseeded job dir. Only `job new` creates a job. `job run` stays exempt —
  `spec/jobs.md` states its no-existence-precondition as intended.

- `flume tick` and `flume loop` no longer report every `git symbolic-ref`
  failure as a detached HEAD (LOOP-CURRENTREFPATH-CONFLATES-STATES).
  `currentRefPath` returns a `CurrentRef` union (`ref` | `detached` |
  `not-a-repository` | `git-unavailable`) in place of `string | null`, and
  each kind prints its own message — invoking flume outside a repository
  used to be told about a state it wasn't in.

### Removed

- `src/git.ts`'s `commitAll` and `isDirty` (`.claude/rules/engineering.md`
  "An export earns its consumer" — GIT-DEAD-EXPORTS-RETIRE): `commitPaths`
  superseded `commitAll` and nothing ever called `isDirty`; LSP
  `findReferences` on both resolved only their own declarations. Neither
  was re-exported from `src/index.ts`.

- The `flume render` subcommand, its arg parsing, its `HELP_SUB.render` and
  `HELP_TOP` entries, and its `docs/CLI.md` section (CLI-RENDER-REMOVAL) —
  see Breaking above.

### Added

- `tscGate`, `vitestGate`, and `eslintGate` accept an optional `cmd`
  override (engine-boundary.md "Capability vs convention" —
  BUILTINGATES-PNPM-HARDCODED-NO-OVERRIDE): each is still a bare `Gate`
  usable directly in a `gates: []` array exactly as before, but is now also
  callable — `tscGate({ cmd: "npm" })` — to run the same check through a
  different package manager's binary instead of hand-rolling `shellGate`
  from scratch. Omitting the call (or calling with no override) is
  byte-identical to today's pnpm-only behavior.

- `PkgManagerOverride` (accepted by `tscGate`/`vitestGate`/`eslintGate`)
  gains an optional `args` alongside `cmd` (BUILTINGATES-CMD-OVERRIDE-PNPM-
  SHAPED-ARGS): the `cmd`-only override above still swaps only the binary
  while args stay pnpm-shaped (`["tsc", "--noEmit"]`, etc), which silently
  misreports an npm chain's gate as "TypeScript errors"/"Lint errors" when
  npm never ran the check at all — npm has no bare `npm tsc`/`npm lint`
  verb and exits with its own "Unknown command" instead. Pass
  `{ cmd: "npm", args: ["exec", "--", "tsc", "--noEmit"] }` for a working
  npm invocation. Omitting `args` (or the whole override) stays
  byte-identical to today.

- `pendingGate` accepts an optional `hint` (engine-boundary.md "Capability
  vs convention" — PENDING-GATE-HINT-OPTION): chain-authored operator
  guidance appended verbatim to both failure messages (the schema-violation
  branch and the fence-pre-check branch), mirroring `shellGate`'s
  `failHint`. A hand-rolled fork had carried this text; the builtin dropped
  it. Omitting `hint` is byte-identical to today's messages.

- `DispatcherOptions` accepts an optional `commitMessage` (engine-boundary.md
  "Capability vs convention" — DISPATCHER-COMMIT-MESSAGE-PREFIX-HARDCODED):
  `commitPendingUpdate` calls it with the tags shipped this wave (empty for a
  footprint-only commit) and the tags whose merge-failure footprints were
  recorded, and commits `pending.json` with whatever string it returns
  instead of the hardcoded `chore(flume): ship ...` / `chore(flume): record
  merge-failure footprints for ...` text — a chain that isn't Flume itself
  can now choose its own ledger-commit wording. Omitting `commitMessage` is
  byte-identical to today's text.

- `JobNewOptions` and `JobRmOptions` accept an optional `commitMessage`
  (engine-boundary.md "Capability vs convention" —
  JOB-SEED-RM-COMMIT-MESSAGE-HARDCODED): `jobNew`'s seed commit and `jobRm`'s
  cleanup commit each call it with the job name and commit with whatever
  string it returns, instead of the hardcoded `chore(flume): seed job ...` /
  `chore(flume): rm job ...` text — the same gap `commitMessage` closed on
  `DispatcherOptions`. Omitting `commitMessage` is byte-identical to today's
  text.

- An advisory per-ref tip claim (v0.11 §4): `flume loop` claims the tip
  (the ref HEAD resolves to) at start and releases it at exit — one flume
  writer per tip, visible from every worktree of one repository. The claim
  lives at `<git-common-dir>/flume/tip-claims/<ref path>` (e.g.
  `.git/flume/tip-claims/refs/heads/main`), exclusive-created and
  pid-liveness reclaimed the same way `loop.pid` already is: a live holder
  refuses the second loop, naming the holder's pid and the claim path; a
  dead holder's claim is reclaimed silently. `tick` and `loop` both refuse
  (exit 1) on a detached HEAD before running any tick — the claim keys on a
  named ref, and a bare `tick` takes no claim itself (loop-level only).
  `flume status` reports the current tip's claim alongside supervisor
  liveness.

- Tip verify (v0.11 §5): a tick now commits only onto the tip it started
  on. The dispatcher records the tip at tick start and re-verifies
  immediately before each commit it drives (the singleton/fanout-worktree
  agent's own commit, checked after the fact via its parent sha; the
  fanout wave's `cherry-pick`s and its trailing pending-ledger commit,
  checked immediately before each). A moved ref refuses the commit instead
  of landing it: the singleton/fanout-worktree case is soft-reverted (the
  agent's output survives on disk, uncommitted — never a defect in the
  work), the fanout wave's cherry-pick/ledger-commit case simply never
  attempts the commit, leaving the entry pending. The tick reports a
  `tipMoved` fact — a sibling to the existing `noCommit` classification,
  never a fifth member of it — surfaced on `TickOutcome`/`TickVerdict` and
  counted as an errored tick in `superviseLoop`'s run summary. This is the
  correctness backstop behind the §4 claim: it catches an operator
  committing mid-tick, a pull moving the ref, and claim-less bare-tick
  collisions (running two ticks hot against one ref with no coordination).

- `Phase.shouldRun` (v0.11 §8): an optional predicate the dispatcher
  consults before rendering the prompt or invoking the agent — once per
  tick for a singleton phase, once per assigned entry for a fanout phase.
  Returning `false` ends the tick as a declined no-op (no agent invocation,
  no commit) while `handoff` still runs and the baton sleeps/wakes as on
  any other no-commit tick; a chain can now decline a tick it already knows
  is a no-op (e.g. plan concluding nothing new needs re-deriving) without
  spending an agent invocation to reach that same conclusion. Undeclared or
  returning `true` is unchanged behavior. The decline is reported as its
  own `declined` fact on `TickOutcome`/`TickVerdict` — a sibling to
  `noCommit`/`tipMoved`, never a fifth `NoCommitMode` — distinguishable
  from a voluntary bail (the agent ran and refused) and from hibernation
  (nothing was awake).

- `src/index.ts` re-exports `ProvisionFailure` and `TerminalMisconfiguration`
  as named types (`.claude/rules/engineering.md` "An export earns its
  consumer" — DISPATCHER-PROVISIONFAILURE-TERMINALMISCONFIG-UNEXPORTED): both
  were already field types on the public `TickVerdict.provisionFailures` /
  `TickOutcome.terminal`, but a chain author had no barrel path to name them
  when typing their own handling of those fields.

- `src/index.ts` re-exports `NoCommitMode` as a named type
  (`.claude/rules/engineering.md` "An export earns its consumer" —
  PROMPT-NOCOMMITMODE-UNEXPORTED): it was already the field type of
  `TickVerdict.noCommit` / `TickOutcome.noCommit` / `TickResult.noCommit`,
  but a chain author had no barrel path to name it when typing their own
  handling of those fields.

- `Phase.scopeWritesToEntry` — see Breaking above.

- `Phase.shipped` and the `ShipContext` it receives (the entry, the merged
  sha, the commit's touched paths, the gate results, the still-present
  worktree path, and the repo root) — see Breaking above.

- `Chain.supervisorPolicy.maxParallel` (CHAIN-MAXPARALLEL-CHAIN-OVERRIDABLE):
  fanout batch width was `DispatcherOptions`-only, the one `supervisorPolicy`
  sibling `quarantineScope`/`abortThreshold` didn't share, so a chain author
  had no way to raise or lower it without a code change to the embedder.
  `runFanout` prefers the chain's declaration over
  `DispatcherOptions.maxParallel` (still the embedder-facing floor, default
  4). Unlike its siblings it needs no CLI wiring: batch width carries no
  cross-tick state, so `runFanout` reads it straight off the chain the
  dispatcher already resolved for that tick.

- `ShellGateOptions`, `PkgManagerOverride`, and `PkgManagerGate` are exported
  types (CHAIN-EXPORT-GATE-OPTION-TYPES). `shellGate`/`tscGate`/`vitestGate`/
  `eslintGate` shipped as values with no way for a consumer to name the shape
  it passes them; all three now sit on `src/index.ts`'s type export list
  alongside `PendingGateOptions`.

- `pnpm run changelog` (`scripts/build-changelog.mjs`) mines an
  `## [Unreleased]` draft from git history at cut time
  (CLI-CHANGELOG-FROM-GIT), per `spec/cli.md`'s Versioning policy — the
  changelog is a release artifact mined at the cut, not a per-commit
  obligation. It prints to stdout for a human to curate and never writes
  `CHANGELOG.md` itself. The release boundary is `CHANGELOG.md`'s own
  top-most `## [X.Y.Z]` heading resolved via `git log -S`, deliberately not
  the latest git tag, since a repo can cut releases without ever pushing one.
  Entries come from `build:` commits; a `BREAKING:` body line routes an entry
  under `### Breaking`. A subject that reads as a `build:` entry but matches
  no declared tag shape warns on stderr rather than vanishing from the draft,
  and a mismatched bracket pair (`(TAG]`) no longer yields a bogus tag
  (CLI-CHANGELOG-SILENT-TAG-DROP).

- `flume tick --help` lists exit 2 (CLI-HELP-TICK-MISSING-EXIT2), which
  `tickExitCode` has always returned when `TickOutcome.usageError` is set —
  the CJS-context refusal. The help text was silent on the one usage-shaped
  tick failure a caller can hit.

### Fixed

- `git.deleteBranch` (`src/git.ts`) now narrows its catch to git's own
  "not found" wording, rethrowing any other failure — most notably the
  branch still checked out in a worktree that survived removal. It
  previously swallowed every `git branch -D` failure, reporting a real
  deletion failure identically to "branch already gone." The dispatcher's
  teardown loop (`src/Dispatcher.ts`) now wraps the call and `log.warn`s
  the branch name on rethrow, mirroring the loop's existing
  `removeWorktree`/`teardownWorktree` warn pattern
  (`.claude/rules/engineering.md` §Loud or nothing —
  GITDELETEBRANCH-BROAD-SWALLOW).
- `examples/backlog-groomer-chain.ts`'s `groomAgent.invoke` and
  `backlogParseGate.run` now narrow their `BACKLOG.json` read failures to
  `ENOENT`, rethrowing anything else. Both previously caught every
  `readFileSync` error — a directory at `BACKLOG.json`, a permissions
  failure, any real I/O fault — and reported it identically to "file
  absent," so the agent bailed clean with "nothing to groom" and the gate
  reported `ok: true` over an error it never actually inspected. This file
  is the one users are told to copy verbatim into their own `.flume/chain.ts`
  (its trailing block), so the swallow propagated to every downstream chain
  built from it (`.claude/rules/engineering.md` §Loud or nothing).
- `flume job run <name> --max <value>` now validates `--max` is a finite,
  non-negative number in the `job run` branch itself (`src/cli.ts`), sharing
  the numeric parse with `flume loop`'s own `--max` check, instead of
  deferring to the `loop` block the `job run` args rewrite into. A
  non-numeric or negative value previously passed the `job run` branch's
  weaker `!value || value.startsWith("-")` check, so `jobRun()`'s preflight
  woke `chain.phases[0]` before the numeric check downstream in `loop`
  finally rejected the value and printed `flume loop`'s usage line instead
  of `job run`'s (`.claude/rules/engineering.md` §Loud or nothing).
- `resolveStateDirs`' job-resolution doc comment (`src/cli.ts`) now sits
  directly above `resolveStateDirs` itself. It previously sat between
  `JobResolutionConflictError` and `resolveRepoRoot`'s own doc comment,
  separated by a blank line, so TypeScript attached it to nothing — hover on
  `resolveStateDirs` showed the bare signature while the conflict rule, the
  write-back rationale, and the `FLUME_JOB` composition case read as current
  narration reaching no consumer (`.claude/rules/engineering.md` §Narration
  is the ladder's bottom rung).
- `validateJobName`'s doc comment (`src/job.ts`) no longer cites the
  shipped-and-gone `JOB-RESOLUTION` pending tag as live accepted debt; it now
  names the current condition directly — `resolveStateDirs` (`src/cli.ts`)
  composes `--job` straight into `.flume/jobs/<name>` without routing through
  this check — so a sweep can evaluate it without chasing a closed pending
  entry (`.claude/rules/engineering.md` §Narration is the ladder's bottom
  rung).
- `flume loop`'s cross-process lock now reads pidfile liveness through
  `liveLoopPid` (`src/job.ts`) instead of re-deriving the same
  read/parse/`process.kill(pid, 0)` sequence inline — the lock and `flume
  status`'s supervisor-liveness probe (v0.7 §17) now go through one
  mechanism, pinned by an agreement test
  (`.claude/rules/engineering.md` §The fix lands at the mechanism).
- `withSessionCapture`'s default `filename` now suffixes the ISO timestamp
  with the invocation's `cwd` basename, matching the discriminator this
  repo's own chain already applied on top of the default. Two fanout
  invocations opening in the same clock millisecond (distinct cwds, no
  `filename` override) collided on one path, and the second
  `createWriteStream` silently truncated the first invocation's transcript —
  no error, one capture just vanished (`.claude/rules/engineering.md` §Loud
  or nothing).
- `withTerminalRenderer`'s `relativize` now strips the invocation `cwd`
  prefix on either `/` or `\`, not just `/`. On win32 every rendered
  Read/Write/Edit/MultiEdit/NotebookEdit line showed the full absolute
  `file_path` instead of the relative path the tag beside it already
  shortens to, because the strip only recognized the POSIX separator
  (`.claude/rules/engineering.md` §The fix lands at the mechanism).
- `Dispatcher.ts`'s voluntary-bail message extraction
  (`finalAgentMessage`/`assistantTurnText`) now calls `src/Agent.ts`'s
  `parseNdjsonLine`/`contentBlocksOfType` instead of re-deriving its own
  NDJSON line-parse and `message.content` block-walk — the same parse
  `withTerminalRenderer`'s stream-json rendering already implements. Both
  consumers now diverge only on which event/block types they keep
  (`.claude/rules/engineering.md` §The fix lands at the mechanism,
  DISPATCHER-STREAMJSON-PARSE-DUP).
- `matchesAny`/`globToRegex` move from `src/builtinGates.ts` to
  `src/paths.ts`, so the entry-scope write guard and every other glob
  consumer share one matcher instead of re-deriving it
  (`.claude/rules/engineering.md` §The fix lands at the mechanism). The
  ship-detection call site that motivated the move is gone — see the
  ship-classification entry under Breaking.
- `readPriorAttempt`'s `existsSync`/`readFile`, `writePriorAttempt`'s
  `mkdir`/`writeFile`, and `clearPriorAttempt`'s `rm` on `priorAttemptPath`
  now route through `toNamespacedPath`, the same idiom the §8 reverted-prose
  snapshot siblings above were fixed with — here the win32 ~260-char
  total-path limit is driven by the §5 record's own flat filename
  (`<flumeDir>/prior-attempts/<key>.json`) rather than a nested diff path,
  reachable at the longest tag `parsePending` accepts. Two failure modes in
  one function pair: `writePriorAttempt`'s `mkdir` was uncaught and threw
  `ENAMETOOLONG` into every render-refused/tip-moved/gate-revert/
  voluntary-bail caller; `readPriorAttempt`'s `existsSync` returned `false`
  on a too-long path by Node's own contract, silently reporting "no prior
  attempt" instead (v0.4 §6).
- `snapshotRevertedFiles`'s `mkdir`/`writeFile` now route the snapshot
  destination and its dirname through `toNamespacedPath`, the same idiom
  `writeRevertNote`/`harvestFriction`/the friction counters above were fixed
  with — here the win32 ~260-char total-path limit is driven by the
  reverted commit's own diff depth rather than `chain.friction`, but the
  unwrapped `join(dir, rel)` shape and the silently-swallowed best-effort
  catch are identical: a deep repo path lost its §8 recovery snapshot
  without any signal (v0.4 §6).
- `snapshotRevertedFiles`'s own stale-snapshot `rm(dir, { recursive: true
  })` (dropping the prior revert's tree before rewriting it) and
  `clearPriorAttempt`'s `rm(revertedSnapshotDir(key), { recursive: true })`
  (dropping it on a clean ship) now also route through `toNamespacedPath`,
  closing the gap the mkdir/writeFile fix above left open on the two rm
  call sites walking the same deep dir. The stale-snapshot rm silently
  swallows its own failure (best-effort, same as the mkdir/writeFile it
  sits beside), so a second revert under one key left the prior deep
  snapshot un-replaced; `clearPriorAttempt` has no surrounding try/catch on
  its caller path, so a clean ship after a deep-path revert threw
  `ENAMETOOLONG` out of the tick instead (v0.4 §6).
- `createWorktree`'s `existsSync` check, its stale-worktree `rm` fallback,
  and its `mkdir(dirname(path))` now route through `toNamespacedPath`, the
  same idiom `writeRevertNote`/`harvestFriction`/the friction counters/
  `snapshotRevertedFiles` above were fixed with — here the win32 ~260-char
  total-path limit is driven by the worktree base dir nested under a job
  namespace and the entry tag slug. Unlike those siblings this path was
  visibly stuck rather than silently wrong: the caller already catches,
  logs, and leaves the entry pending for retry, but the retry hit the same
  unwrapped join every time (v0.4 §6).
- `acquireTipClaim`'s `mkdir`/`writeFile`/`unlink`, `liveTipClaimPid`'s
  `existsSync`/`readFile`, and `release`'s `unlinkSync` now route
  `tipClaimPath` through `toNamespacedPath`, the same idiom
  `writeRevertNote`/`harvestFriction`/the friction counters/
  `snapshotRevertedFiles`/`createWorktree` above were fixed with — here the
  win32 ~260-char total-path limit is driven by `refPath` mirrored as
  directories under `<commonDir>/flume/tip-claims`, the same branch naming
  (`flume/<namespace>/slugify(entry.tag)`) `createWorktree` produces.
  Unlike those siblings, `acquireTipClaim`'s `mkdir` had no surrounding
  try/catch at all and `writeFile`'s only swallowed `EEXIST` — so the
  miss propagated `ENAMETOOLONG` out to `cli.ts`'s rethrow, crashing
  `flume loop`/`run` on win32 rather than silently degrading (v0.4 §6).
- `Dispatcher.createWorktree` now pins `core.longpaths` on `repoRoot` before
  `git worktree add`, closing a win32 MAX_PATH gap fanout worktrees hit
  identically to job dirs (`job.ts` already pinned it for its own deep
  paths; the two call sites now share one `pinLongPaths` helper in
  `src/git.ts` instead of `job.ts` carrying a second inline implementation)
  (v0.4 §6).
- `removeWorktree`'s fallback `rm` and `existsSync` now route `path` through
  `toNamespacedPath`, the same idiom `createWorktree`/`acquireTipClaim`
  above were fixed with — same worktree-dir depth as those siblings, just
  on the removal side. On a fanout teardown loop the throw is caught and
  aggregated as a survivor, so this was a false "leak" report rather than a
  crash: `createWorktree`'s own stale-cleanup call site already routed
  through the wrapped fallback, so only removal's own two calls were left
  unwrapped (v0.4 §6).
- Inline-exec (`` !`cmd` ``) spans now reach `sh` through stdin instead of
  argv (`["-c", cmd]`), fixing corruption of any non-ASCII byte anywhere in
  the command on win32 — measured under MSYS2 `sh.exe`: quoting was not
  implicated, `é` corrupted as readily as `—`, and neither
  `windowsVerbatimArguments` nor `shell: true` surfaced the failure (both
  exited 0 with empty stdout). `spawn` has no `maxBuffer`, so the existing
  4 MiB output cap is now enforced by hand (v0.10 §2). Declared consequence:
  `sh` now consumes stdin, so a span whose command itself reads stdin sees
  EOF instead of inherited input — no span in this repo's prompts or either
  example chain does.
- `Prompt.ts` no longer shares `execGate`'s win32 `.cmd`-shim shell-retry
  fallback for inline-exec spans: that fallback is correct for
  package-manager binaries, wrong for `sh -c` payloads written in a
  language cmd.exe doesn't speak (v0.10 §4). `execGate` drops its export —
  `shellGate` is its sole caller now.
- `builtinGates.ts`'s `ShellGateOptions` and `EntryWriteScope` drop their
  export: each resolves only to its own declaration plus the one in-module
  signature that uses it, and neither is re-exported via `src/index.ts`
  (`.claude/rules/engineering.md`, "An export earns its consumer").
  `shellGate` and `writablePathsGate` stay callable with an inline object
  literal exactly as before.
- `renderSchemaForPrompt`'s `files.retire` hint no longer advertises "path
  or symbol" — `touchedPaths()` and `pendingGate`'s fence pre-check treat
  every `retire` element as a path, so a plan entry that took the hint at
  its word and declared a symbol was refused by the fence on a guaranteed
  revert (`.claude/rules/engineering.md`, "A seam gate reads what the real
  writer wrote").
- An unparseable `pending.json` no longer reads as an empty queue. The
  reads that decide pickable work (`Dispatcher.tick()`'s singleton/fanout
  starts) and the rewrite a ship wave derives (`commitPendingUpdate`) now
  refuse — the tick returns a `failed` outcome (the `EX_MOUNT_DEAD` class)
  instead of reporting nothing pickable and hibernating clean, or
  committing `[]` over the whole file (`.claude/rules/engineering.md`,
  "Loud or nothing"). A tolerant reader survives only for the two
  `pendingAfter` report reads, declared at both call sites.
- `pendingGate`'s fence pre-check no longer reads `touchedPaths()`, which
  folds in dispatcher-written `observedFiles` — a footprint signal, not a
  declaration. An entry whose declared `files` all clear the target fence
  but whose `observedFiles` names a path outside it (a prior tick's
  downstream write, unreachable under this repo's chain today but live
  once a target fence differs from the phase that recorded the footprint)
  was refused as a fence violation the authoring phase has no way to fix.
  `PendingSchema.ts` splits a new `declaredPaths()` (files.new+edit+retire
  only) out of `touchedPaths()` (adds `observedFiles`); `builtinGates.ts`,
  `Dispatcher.ts` (both inline declared-file lists), and `Prompt.ts`
  (`effectiveFenceLines`) each call the shared helper instead of
  re-deriving the same union inline (`.claude/rules/engineering.md`,
  "The fix lands at the mechanism").
- `flume loop --max` now refuses a missing, non-numeric, or negative value
  (exit 2, usage message) instead of parsing to `NaN`, which made the loop
  run zero ticks and exit 0 — a typo'd cap was indistinguishable from a
  clean hibernation (`.claude/rules/engineering.md`, "Loud or nothing").
  `--max 0` is unaffected: it still runs zero ticks and exits 0.
- `flume status` now prints the pending entry count §3 requires
  (`pending: N`; `pending: 0` when `plan/pending.json` is absent;
  `pending: unparsable` when it exists but fails to parse) — previously
  omitted entirely, and a corrupt file was dropped silently rather than
  surfaced. `flume status` and `flume job status` now share one probe
  (`readPendingLoose`, `src/job.ts`) for the count, so a corrupt file reads
  identically on both surfaces.
- `PendingSchema.ts`'s `TAG_MAX_LENGTH` and `Dispatcher.ts`'s
  `writeRevertNote` filename each restated the other's arithmetic in prose,
  with nothing driving the schema's ceiling through the real writer — a
  drift in either would silently overrun filesystem NAME_MAX and lose the
  revert note (a warn line, swallowed inside `writeRevertNote`'s
  best-effort catch) instead of failing loudly. `TAG_MAX_LENGTH` is now
  exported and pinned against the real writer in
  `tests/Dispatcher.test.ts`, "revert note to the friction channel (§5)": a
  real gate-revert on the longest tag `parsePending` accepts asserts the
  real filename lands on disk within NAME_MAX
  (`.claude/rules/engineering.md`, "A seam gate reads what the real writer
  wrote").
- `writeRevertNote`'s `mkdir`/`writeFile` now route the friction dir and
  note path through `node:path`'s `toNamespacedPath` (the win32
  extended-length `\\?\` prefix; a no-op on POSIX), so the write survives
  win32's ~260-char total-path limit even when `TAG_MAX_LENGTH`'s
  per-component bound holds. `core.longpaths` (v0.4 §6, above) only governs
  git's own path handling — it never reaches Node's `fs` calls — so a deep
  `flumeDir`/friction-channel nesting still silently dropped the note
  (swallowed by the existing best-effort catch) after that fix shipped
  (v0.4 §6).
- `harvestFriction`'s `readdir`/`mkdir`/`rename` (and the `EXDEV`
  `copyFile`/`rm` fallback) now route the worktree-local mirror dir and the
  primary friction dir through `toNamespacedPath`, the same idiom
  `writeRevertNote` above was just fixed with. The mirror dir nests a
  fanout worktree path (itself at least as deep as the job dir, v0.4 §6)
  under `chain.friction`, so it hit the identical win32 ~260-char
  total-path limit — a deep friction channel silently dropped the
  worktree's friction note (swallowed by the existing best-effort catch)
  instead of harvesting it before worktree removal (v0.4 §6).
- `job.ts`'s `countFrictionFiles` (`jobStatus`'s `frictionCount`) and
  `Dispatcher.ts`'s `frictionCountLine` (`flume status` / `flume job
  status`'s friction line) now route their `readdir` through
  `toNamespacedPath`, the same idiom `writeRevertNote` and `harvestFriction`
  above were just fixed with — both joined `chain.friction` onto a state
  root unwrapped, so a deep friction channel hit the identical win32
  ~260-char total-path limit and silently under-reported: `readdirSync`'s
  swallowed `ENAMETOOLONG` read as "0 files" (`jobStatus`) or "no friction
  line" (`frictionCountLine`) instead of the real count (v0.4 §6).
- CI's "npm pack file-set guard" step now passes `--ignore-scripts` to
  `npm pack --dry-run --json`. `"prepack": "pnpm build"` writes a script
  banner ahead of npm's JSON on stdout, so the guard's `JSON.parse` has
  thrown on every CI run to date (spec/cli.md § Distribution); the job's
  earlier `pnpm build` step already produces `dist/`, so the redundant
  prepack rebuild is skipped rather than routed around.
- `writeRevertNote`, `harvestFriction`, `frictionCountLine`
  (`Dispatcher.ts`), and `countFrictionFiles` (`job.ts`) each inlined the
  win32 total-path-limit idiom (`toNamespacedPath(join(...))`) separately.
  A new `namespacedJoin` (`src/paths.ts`) is now the one place that pairs
  them; all four call sites use it instead of re-deriving the wrap.
  Behavior-identical today — the fix is the shared mechanism, pinned in
  `tests/paths.test.ts` against a future one-sided edit
  (`.claude/rules/engineering.md`, "The fix lands at the mechanism").
- `chainLoadGate` and `writablePathsGate` each shelled out their own `git
  show --name-only` for the same commit `Dispatcher.ts`'s afterCommit/
  afterMerge gate loops were already about to run every other gate against.
  `GateContext` gains `touchedPaths`, computed once per commit by the
  dispatcher (`git.showNameOnly`) before either gate loop and passed into
  every gate it constructs; both gates now read `ctx.touchedPaths` instead
  of re-deriving it, falling back to their own `git show` only for a
  hand-built `GateContext` that predates the field. Behavior-identical
  today — the fix is the shared computation, pinned in `tests/Gate.test.ts`
  and `tests/Dispatcher.test.ts` against a future one-sided edit
  (`.claude/rules/engineering.md`, "The fix lands at the mechanism").
- `runAfterCommitGates` computed `touchedPaths` once per commit for its own
  gate loop (the dedup above) but discarded it on return; the fanout tick's
  §13 afterCommit-revert footprint capture re-derived the identical commit's
  touched paths via a second `git.showNameOnly` right after, one call site
  short of the dedup it shipped alongside. `runAfterCommitGates` now returns
  `touchedPaths`; the fanout caller reads it instead of re-deriving.
  Behavior-identical today — the fix is the shared computation, pinned in
  `tests/Dispatcher.test.ts` against a future one-sided edit
  (`.claude/rules/engineering.md`, "The fix lands at the mechanism").
- The render-refused catch (persist the §5 record, then log) was duplicated
  inline at both the singleton and fanout render callsites instead of
  routing through a shared method, the precedent `classifyNoCommit` already
  set for the §6 no-commit persist+log. Both callsites now call a new
  `persistRenderRefused`; each still builds its own return shape, matching
  how `classifyNoCommit`'s two callers already differ. Behavior-identical
  today — the fix is the shared computation, pinned in
  `tests/Dispatcher.test.ts` against a future one-sided edit
  (`.claude/rules/engineering.md`, "The fix lands at the mechanism").
- The §5 tip-verify-after-commit check (parent-check, revert via
  `revertTipMovedCommit`, persist the §5 record, log) repeated the same
  render-refused shape at both the singleton and fanout callsites instead of
  sharing one method. Both now call a new `checkTipMoved`, which owns the
  parent comparison and returns whether the tip moved; each callsite still
  builds its own return shape from that boolean. Behavior-identical
  today — the fix is the shared computation, pinned in
  `tests/Dispatcher.test.ts` against a future one-sided edit
  (`.claude/rules/engineering.md`, "The fix lands at the mechanism").
- `superviseLoop` counts a non-zero child exit as an errored tick whenever
  the verdict step didn't already classify that tick as errored
  (LOOP-ERRORED-TICKS-SILENT-EXIT). A child can exit non-zero without ever
  reaching the verdict write — the CJS-context refusal (2), the
  detached-HEAD/harness-error refusal (1), an uncaught throw out of
  `Dispatcher.tick` — and none of those trip the `EX_TERMINAL_MISCONFIG` or
  `EX_MOUNT_DEAD` fail-fast legs. A run where every tick refused before
  writing anything could exit 0 and tell CI it succeeded.
- A wave's verdict survives a ledger-rewrite `PendingParseFailure`
  (LOOP-WAVE-VERDICT-LOST-ON-LEDGER-PARSEFAILURE). `commitPendingUpdate`'s
  rewrite read is the strict reader; when it threw after a wave had already
  cherry-picked and `afterMerge`-gated its entries onto trunk, the throw
  propagated to `tick()`'s catch, which returned a failed outcome with no
  verdict at all — the shipped tags were real and on trunk but never reached
  the on-disk artifact, so run totals never counted them and only the exit
  code showed anything had happened. `runFanout` now throws a
  `WaveLedgerParseFailure` carrying the verdict the wave had already
  computed. The refusal itself (exit 69, `pending.json` left untouched) is
  unchanged.
- A tip-moved revert undoes the tick's whole commit span, not just the newest
  commit (LOOP-TIPMOVED-MULTICOMMIT-TICK). `checkTipMoved` compared only
  `postHead`'s immediate parent and the revert hardcoded a one-commit soft
  reset, so an agent invocation that landed two or more commits in one tick
  left the earlier ones on the tip — un-gated, with `committed: false` hiding
  that anything had shipped. `git.commitsSince` now measures the real span
  and both sites thread the count through to `softReset`; a single-commit
  tick still resets by one, byte-identical to before.
- The consecutive-identical-failure abort backstop tracks every provisioning
  failure signature, not just index 0 (LOOP-BACKSTOP-SIGNATURE-INDEX0-ONLY).
  A signature repeating on every tick behind a varying sibling at index 0
  never accumulated a streak and never aborted — and multi-failure ticks are
  the normal shape, since `runFanout` pushes an untagged repo-level prune
  failure ahead of one per failing `createWorktree`. A per-signature streak
  map replaces the single last-signature/streak pair.
- `harvestFriction` stamps its destination filename
  (WORKTREES-HARVESTFRICTION-COLLISION). It composed the destination from
  `${tag}--${file.name}` with no exists-check ahead of `rename` or the
  `EXDEV` `copyFile` fallback — both silently replace. A tag recurring across
  waves whose agent reused a friction filename destroyed the earlier,
  still-unread note the moment the second harvest landed. `writeRevertNote`,
  writing into the same directory, already stamped its filenames; the two
  writers now agree.
- `git.deleteBranch` keys its missing-branch check off git's exit code rather
  than regex-matching `/not found/` against git's stderr prose — English
  wording `git.ts` never asked git to guarantee, which a non-English locale
  rephrases into an unhandled rejection. `git show-ref --verify --quiet`
  signals existence through its exit code alone
  (`.claude/rules/engine-boundary.md`, "Told, not inferred").
- `acquireTipClaim`'s dead-pid reclaim narrows its `unlink` catch to
  `ENOENT`. It previously swallowed any unlink failure, so a persistent
  non-`ENOENT` failure (`EACCES`, say) spun the retry loop indefinitely
  instead of surfacing the error — a confident hang in place of a
  diagnosable error (`.claude/rules/engineering.md`, "Loud or nothing").
- `flume tick` clears `tick-verdict.json` before the detached-HEAD refusal,
  not after. A loop whose HEAD went detached mid-run kept re-reading the
  previous tick's stale verdict on every subsequent iteration, and a stale
  provisioning-failure signature on it could drive `provisionFailureStreak`
  toward `abortThreshold` for reasons unrelated to the current tick.
- A throw from a chain's `setupWorktree` hook is isolated to the offending
  fanout entry instead of failing the whole tick. The dispatcher's per-entry
  provisioning isolation wrapped `createWorktree` only, while chain hooks ran
  in an unguarded `Promise.all` after it; a failed provision now records a
  `ProvisionFailure` and the rest of the wave continues.
- `setupWorktree`'s install gates its shell fallback on a win32 `ENOENT`
  instead of routing every win32 install through `cmd.exe`'s parser
  unconditionally — the direct-spawn-first discipline `execGate` already
  applies to the same gate-binary problem
  (`.claude/rules/platform-facts.md`, CVE-2024-27980).
- `flume job new` exits 2 and headlines a CJS-context refusal
  (CLI-JOBNEW-CJS-EXIT-CODE). `runJobVerb`'s `new` catch tested only
  `JobUsageError`, so a `CjsContextLoadError` fell through to the operational
  branch — exit 1, buried behind "[flume] job new failed:". `tick` already
  special-cased it; `job new` was the outlier in the exit-code contract
  (`spec/cli.md`, "A CJS-context host is refused, never relayed").
- State dirs resolve once ahead of job-verb dispatch
  (CLI-STATEROOT-RESOLVE-BEFORE-DISPATCH). `job status`/`rm`/`new` routed to
  `runJobVerb` before `resolveStateDirs` ever ran, so each re-derived
  `configDir` from raw `process.env.FLUME_CONFIG_DIR` independently, and any
  chain factory those verbs loaded saw the caller's unresolved environment
  instead of the canonicalized write-back value every other subcommand gets.

### Changed

- `Prompt.ts`'s `effectiveFenceLines` and `builtinGates.ts`'s
  `writablePathsGate` each spread `entryPaths ∪ entryChannelPaths`
  independently (`.claude/rules/engineering.md`, "Derived state is computed,
  never restated beside its source" — ENTRYWRITESCOPE-SHARED-UNION); a doc
  comment claimed the two "mirror" but nothing mechanical pinned it. Both now
  call one `entryWriteScopeUnion` helper (`src/paths.ts`). No behavior
  changes; `tests/Prompt.test.ts` adds an agreement case driving a real
  render's fence through the real `writablePathsGate`.
- Narration cleanup in `src/Prompt.ts` and `src/builtinGates.ts`
  (`.claude/rules/engineering.md`, "Narration is the ladder's bottom rung" —
  ERA-SCOPED-NARRATION-PROMPT-NEIGHBORHOOD): three "byte-identical to a past
  release" doc comments now point at the tests that pin the exact byte shape
  (`tests/Prompt.test.ts`, `tests/Gate.test.ts`) instead of restating a
  property those tests already cover; `pendingGate`'s doc no longer cites
  the two now-shipped-and-retired pending tags that motivated it, stating
  the condition it guards against instead. No behavior changes.
- Narration cleanup in `src/Dispatcher.ts` and `src/Phase.ts`
  (`.claude/rules/engineering.md`, "Narration is the ladder's bottom rung" —
  ERA-SCOPED-NARRATION-DISPATCHER-NEIGHBORHOOD): the `quarantineScope` /
  `abortThreshold` doc comments (`SuperviseLoopOptions` and
  `Chain.supervisorPolicy`) now point at
  `tests/Dispatcher.test.ts`'s "a chain declaring neither knob gets the
  v0.7 §16 defaults, byte-identical" case instead of restating the claim
  the test already pins; `diskChainLoader` and `superviseLoop`'s doc
  comments no longer compare current behavior against the removed
  in-process loop and content-hash cache, stating the current
  one-resolution-per-process condition directly instead;
  `Phase.setupWorktree`'s doc no longer reassures pre-migration
  void-returning implementations, stating the current return-type contract
  instead. No behavior changes.
- `src/PendingSchema.ts`'s `parsePending` and `parsePendingLoose` shared the
  invalid-JSON wrap and the zod-issues-to-`ParseError[]` mapping verbatim
  instead of one implementation (`.claude/rules/engineering.md`, "The fix
  lands at the mechanism" — PARSEPENDING-DUP-ERROR-MAPPING); both now call
  one `parseJsonOrFail` helper and one `issuesToParseErrors` helper. Error
  output is byte-unchanged. No behavior changes.
- Narration cleanup in `src/index.ts` and `src/setupWorktree.ts`
  (`.claude/rules/engineering.md`, "Narration is the ladder's bottom rung" —
  ERA-SCOPED-NARRATION-BARREL-NEIGHBORHOOD): `index.ts`'s doc comment no
  longer claims there's no `exports` map — `package.json` has declared one
  restricted to `.` since the package went public, and the comment now
  states that condition instead; `setupWorktree.ts`'s doc no longer cites
  `.flume/chain.ts`'s pre-adoption hand-rolled install step as the
  motivating example, since the chain now calls this helper directly. No
  behavior changes.
- `Dispatcher.createWorktree`'s fanout worktree directory name is now
  length-bounded (v0.11 §9 — WORKTREE-DIRNAME-LENGTH-BOUND): a new
  `worktreeDirName` truncates `slugify(entry.tag)` to a fixed budget and
  appends a short hash of the full tag, so two tags sharing a long common
  prefix still land on distinct directories. `TAG_MAX_LENGTH` sizes the
  schema off NAME_MAX (255), a wider ceiling than the one that matters
  here — `git worktree add` itself refuses a worktree path around 200
  chars on win32 (`fatal: '$GIT_DIR' too big`), below MAX_PATH and
  unreachable by `toNamespacedPath` because git builds that path itself —
  so a schema-valid tag's raw slug could already exceed it. Only the fs
  directory name is bounded: the branch name and the §5 prior-attempt key
  keep the untruncated slug, and the full tag is unchanged everywhere else
  it's read (`pending.json`, commit messages, logs). `TAG-LENGTH-BOUND-
  AGREEMENT-PIN` and `PRIORATTEMPT-WIN32-PATH-TOTAL-LIMIT`
  (`tests/Dispatcher.test.ts`) come off their platform skips and now run
  everywhere they're reachable.
- `EntryExtensionField.schema` declares a [Standard
  Schema](https://standardschema.dev) validator (`~standard`) instead of a
  `z.ZodTypeAny` (v0.11 §11 — ENTRYEXTENSION-STANDARD-SCHEMA):
  `composePendingList` now adapts each declared validator at the boundary
  (calls `~standard.validate`, re-raises its issues at the entry-indexed/
  composed path, carries its returned value forward) instead of merging the
  chain's schema object into the engine's own zod graph via `.extend`/`.and`.
  This removes the failure a merge could only guard, never close: a bay
  whose zod copy diverges from the engine's threw an internal `TypeError`
  from inside zod's own internals, past `parsePending`'s `ParseResult`
  contract, naming neither the field nor the version skew. Existing zod
  schemas already satisfy `StandardSchemaV1` — no chain edit needed. A
  validator whose `~standard.validate` returns a `Promise` is refused,
  naming the field, rather than accepted vacuously (a `Promise` read as a
  result object has no `issues`). New type-only export: `StandardSchemaV1`
  (`src/standardSchema.ts`, vendored, no runtime code). `zod` remains a
  private engine dependency — not a peer, not re-exported on `FlumeApi`.

- `pnpm test:integration` selects its lane with `vitest run --mode
  integration` instead of a `VITEST_LANE=integration` env-var prefix. The
  prefix is POSIX-only shell syntax, so the integration lane could not run at
  all on win32 — a supported host (`spec/cli.md`). `--mode` is a portable CLI
  argument that reaches `vitest.config.ts` through `defineConfig`'s
  functional form (`({ mode }) => ...`) instead of `process.env`.

## [0.9.0] - 2026-07-31

The doctrine line: one engine per bay, resolved by the package manager
(`pnpm exec flume` / npm scripts). Flume ships no version-coordination
machinery — the 0.8.0 engine↔pin handshake and the job-dir engine link
are removed outright (net −675 lines). Global installs are unsupported.
Also carries the 0.8.0 migration-wave fixes below; 0.8.1 was never cut.

### Breaking

- The engine↔pin handshake (v0.7 §10, shipped 0.8.0) and job-dir engine
  link provisioning (v0.5 §5a step 4, shipped 0.5.0) are removed (v0.9
  §§1-3, "the doctrine line"). Invocation is exec-local: a bay declares
  `@dtmd/flume` as its own dependency and invokes it via the package
  manager (`pnpm exec flume`, an npm script, `npx`) — the binary that
  runs is the bay's pinned copy, and the chain's `import "@dtmd/flume"`
  resolves that same copy natively, no version-coordination machinery
  required. A stray global engine on PATH is unsupported and undetected;
  a version mismatch against a bay's pin fails however it fails.

### Removed

- `engineHandshake` and its apparatus — `readLocalInstall` (including
  the `"self"` outcome), `readPin`, `OWN_PACKAGE_ROOT`, the three arms,
  the re-exec — and the job-run-form/`--max` validation legs that
  existed only to feed it (v0.9 §2).
- `ensureFlumeLink`; `flume job new` no longer plants a job dir's
  `node_modules/@dtmd/flume` link (v0.9 §3). Existing job dirs' links go
  inert (Node resolution finds them first if present, harmlessly
  pointing at whichever engine once ran there) — delete them at leisure;
  no sweeper or migration ships.

### Fixed

- The engine↔pin handshake's self-referential local-install check (v0.7 §10
  amendment) now returns a distinct `"self"` outcome and proceeds as
  authority, instead of collapsing a provisioned install that real-path-
  resolves back to the running engine itself (e.g. this repo's own dogfood
  chain provisioning a job from a source checkout) into "absent" and
  routing a pinned bay through arm 2's refusal — no pinned,
  self-referentially-provisioned bay could previously run at all.
- `pendingGate` read `targetFence.writablePaths`/`entryChannelPaths` into a
  snapshot array at construction time, so a declaration-driven chain
  building the target Phase before its fence was fully populated (e.g. a
  getter-backed `writablePaths` resolved from a per-job `declaration.json`)
  got fence-checked against a stale snapshot. The array now builds inside
  `run()`, so every invocation reads the fence's current value.
- `renderSchemaForPrompt` joined `extensionLines` with `",\n"`, so a hint
  ending in a `// comment` had the delimiter appended past the comment
  marker instead of separating the field from the next line. The separator
  now inserts before the trailing comment when one is present, matching the
  core lines' own style.
- The trailing-comment split above then matched the first `"//"` anywhere
  in a hint, so a hint whose own text contains `"//"` (e.g. a URL) got its
  separator spliced mid-string. `lastIndexOf(" // ")` now distinguishes a
  genuine trailing comment (always preceded by a space in this renderer's
  own hints) from an in-string `"//"` (never preceded by one), without a
  language parser.
- Inline-exec (`` !`cmd` ``) spawned `sh` with no ENOENT fallback, so a
  win32 direct-spawn failure produced `<exec-failed>` on every tick instead
  of retrying through the shell. `execGate` is now exported from
  `builtinGates.ts` and reused in `Prompt.ts` rather than duplicating the
  direct-spawn→ENOENT→shell-retry logic a second time.

### Added

- `pendingGate`'s (v0.8 §6) `fenceWhen?: (entry: PendingEntry) => boolean` —
  a predicate selecting which entries the build-fence pre-check applies to,
  so a chain carrying park-exempt `gate.kind` values (e.g. `"parked"`,
  `"deferred"`) can exempt those entries without hand-rolling a fork of the
  gate. Default `() => true` fences every entry, matching prior behavior
  exactly.
- `shellGate` (and `execGate`) gain an optional `env?` option, merged over
  `process.env` for the spawned command — closes the gap that had chains
  hand-forking `shellGate` to scrub or inject vars. Omitting it is
  byte-identical to before.

## [0.8.0] - 2026-07-30

Two lines cut together (0.7.0 was never published): **v0.7 "the truth
line"** — the engine never misstates what it will do or did — and
**v0.8 "the boundary line"** — the engine ships mechanism, never
convention. Upgrading an existing chain: read
[`docs/MIGRATING-0.10.md`](docs/MIGRATING-0.10.md) § 3 **before** bumping the
pin — the schema split is breaking-first.

### Breaking

- The pending-entry schema splits into an engine core and a chain-declared
  extension (v0.8 §2). The core keeps only what the engine mechanically
  consumes — `tag`, `files`, `gate`, `dependsOnForks`, `observedFiles` —
  and is strict: fields neither core nor declared by the chain fail
  validation. `summary`, `per`, `tests`, `acceptance`, `notes`, and
  `schemaDelta` are no longer engine fields; chains that want them declare
  them via `Chain.entryExtension`, each field carrying its zod schema and
  its prompt hint in one declaration, from which the engine composes both
  the validator (`parsePending(raw, extension)`) and the rendered prompt
  schema (`renderSchemaForPrompt(extension)`) — no drift possible.
  `PendingEntry`/`PendingList` are now type-only exports;
  `composePendingList` and `parsePendingLoose` (core-only, passthrough, for
  chain-less informational reads) are new.

### Changed

- `tag`'s grammar reduces to mechanical safety only (v0.8 §3): the engine
  requires a conservative charset (letters, digits, `._()-`), no
  whitespace, and a length bound derived from the tightest place the
  engine writes a raw tag into a filename — no longer the ALL-CAPS/dash
  convention the engine used to enforce. `DAL-REWIRE(usp_Filter_Get)` now
  validates against the bare core. A chain wanting stricter grammar
  declares a `tag` refinement via `Chain.entryExtension` — the one core
  field name the extension may declare — which composes as an
  intersection with the engine's mechanical floor, never a replacement of
  it; `renderSchemaForPrompt` states whichever constraint is actually in
  force. `composePendingList`'s array schema now also rejects a duplicate
  `tag` within the queue, naming every offending index — mechanical
  safety, since the engine's own lookups (cli find-by-tag, Dispatcher
  `blockedBy`/`shippedTags`) key on tag identity and a duplicate would
  silently resolve to the wrong entry. `parsePendingLoose` stays
  passthrough; nothing on that read-only path keys by tag.
- The gate kind `requiresDockerHost` generalizes to
  `requiresCapability(capability)` (v0.8 §4): a pending entry names any
  environment fact it needs (`gate: { kind: "requiresCapability", capability:
  "docker-host" }`), and the chain declaration gains an optional
  `capabilities?: string[]` — the facts it asserts, since `chain.ts` is
  TypeScript and may probe the environment at load time. An entry gated on
  an unasserted capability is skipped, never silently: `flume status` names
  the missing capability alongside the entry's tag.
- `flume loop`'s supervisor policy (v0.7 §16: run-scoped provisioning-
  failure quarantine, three-consecutive-identical-failure abort threshold)
  becomes chain-overridable (v0.8 §8): the chain declaration gains an
  optional `supervisorPolicy?: { quarantineScope?: "run" | "none";
  abortThreshold?: number }`. `quarantineScope: "none"` disables per-entry
  quarantine outright (the abort backstop still applies); `abortThreshold`
  sets how many consecutive identical-signature failures trip it. A chain
  declaring neither field gets the v0.7 §16 defaults, byte-identical.
- Every tick that runs a phase now writes one unified verdict — phase,
  entry tag(s), committed/no-commit class, gate results (including any
  captured `details`, e.g. a writable-paths gate's violating paths),
  shipped tags, and each fanout entry's cherry-pick/merge outcome (v0.8
  §5) — superseding the v0.7 §4-amendment `last-tick.json` counts file.
  `flume loop`'s supervisor reads the same artifact for its exit-code/count
  contract (unchanged behavior, now sourced from the unified verdict) and
  derives "errored" from the facts at the read site rather than a stored
  field — the artifact itself carries no interpretation, only what
  happened. A new `readTickVerdicts` accessor exposes the last N verdicts
  so a chain can render recent tick history into a prompt.
- Fanout footprint commits (v0.7 §13: the actual touched paths of a
  merge-failed or gate-reverted attempt, recorded onto the entry's
  `observedFiles`) now source their content from the same per-entry
  `mergeOutcomes` records the tick's verdict carries, instead of a second,
  independently-maintained observed-files map — one capture, not two.

### Added

- `GateContext.repoRoot` — the absolute path of the working-tree root a
  gate is running in (worktree root under fanout, primary checkout under
  a bare tick), so gates stop reinventing the `git rev-parse
  --show-toplevel` + fallback helper themselves.
- The mount-dead failure class (chain module cannot load, state root
  missing, declaration invalid) now gets its own exit code, `EX_MOUNT_DEAD`
  (69), sibling to the existing terminal-misconfiguration code (78) rather
  than the generic `1`. `flume loop` aborts the run on a child's first
  mount-dead tick instead of burning every remaining `--max` tick
  re-hitting the same wall — an unloadable chain now surfaces non-zero to
  CI after one tick's worth of work instead of silently exiting 0 at
  `--max`.
- `flume loop` / `job run` now exit non-zero iff at least one tick errored
  AND zero entries shipped this run — an empty-queue settle and a partial
  success (ships landed despite some tick errors) both still exit 0, but
  the completion summary now names every surfaced tick error so a partial
  success no longer vanishes into a silent green exit. Each child `flume
  tick` writes its shipped/errored counts to a small on-disk artifact the
  supervisor reads between iterations — child stdio stays `inherit`.
- `repoRoot` now walks up from `cwd` looking for the nearest `.flume`,
  mirroring git's `.git` resolution, instead of taking `cwd` itself
  literally. Running any subcommand from a subdirectory below the bay, or
  from inside `.flume` itself (`cd .flume && pnpm flume job status` — the
  operator's own habit), now resolves the same bay as running from the
  repo root instead of silently looking at the wrong (or a nonexistent)
  `.flume`. A tree with no `.flume` anywhere above `cwd` keeps `cwd` as
  `repoRoot`, unchanged, so a first `flume job new` in a fresh, undocked
  repo still creates `.flume` at `cwd`.
- The engine now defers to a bay's local install: before any subcommand
  dispatch, a running `flume` checks `<repoRoot>/.flume/node_modules/@dtmd/flume`
  and, when it resolves, re-execs it with the same argv and inherited
  stdio — silent, version-proof by construction, no comparison against the
  invoked engine's own version. When the bay's own `package.json` pins
  `@dtmd/flume` but no local install resolves, `flume` refuses loudly
  (exit 2) naming the pin and both versions instead of silently running a
  possibly-mismatched engine. An unpinned bay runs the invoked engine
  unchanged.
- `setupWorktree` — a lockfile-aware fanout worktree provisioning helper,
  re-exported from `flume`'s top level alongside `builtinGates`: a
  `pnpm-lock.yaml` runs `pnpm install --frozen-lockfile`, a
  `package-lock.json` runs `npm ci`, and a directory with neither refuses
  cleanly instead of guessing a package manager. Each consuming chain
  previously hand-rolled a single-package-manager hardcode for this; the
  worked example in `docs/CHAIN-AUTHORING.md` now shows the helper as the
  recommended default.
- `pendingGate` (v0.8 §6) — an opt-in builtin gate composing the pending
  list's core+extension schema validation (§2) with a plan-time fence
  pre-check: every entry's declared `files` must survive the target
  phase's `writablePaths ∪ entryChannelPaths`, or the gate fails naming
  the offending paths at commit time of whichever phase produced the
  queue — instead of the entry shipping through to a build tick that is
  guaranteed to revert on the writable-paths gate.
- Second reference chain (v0.8 §7): `examples/backlog-groomer-chain.ts`, a
  single-phase chain (no spec corpus, no plan/build split) that reads a
  `BACKLOG.json`, ships the top pickable item, and commits — its own small
  `entryExtension` and a lowercase-kebab `tag` refinement, exercising §§2-4
  on the unpatched engine from a second angle. `docs/CHAIN-AUTHORING.md`
  presents it alongside `cascade-chain.ts` as a peer, not a variant.

### Fixed

- A fanout wave's ship commit (`commitPendingUpdate`) now derives its
  `pending.json` rewrite from a fresh disk read taken immediately before
  writing, instead of the snapshot the dispatcher read at tick start.
  Fanout waves provision worktrees and run agents before shipping, a
  window long enough for another process's write to trunk's
  `pending.json` to land in the meantime; rewriting from the stale
  tick-start snapshot silently overwrote that write — observed as a ship
  commit reintroducing a retired field into entries the wave never
  touched. The rewrite now only ever removes the tags it shipped and
  touches `observedFiles`/`blockedBy` for tags it knows about, leaving
  every other entry exactly as it stood on disk at write time.
- An entry-scoped fanout tick's rendered `<harness>` block now states the
  **effective** fence — `entry.files ∪ phase.entryChannelPaths` — that the
  write guard actually enforces, naming `phase.writablePaths` separately as
  the outer ceiling. Previously the block only ever showed the wider
  `writablePaths`, misstating the guard's narrower revert boundary on
  scoped ticks. Unscoped ticks render unchanged.
- `"prepack": "pnpm build"` — `npm pack` (and `pnpm smoke:install`) now
  rebuilds `dist/` before packing instead of shipping whatever happens to
  be on disk.
- CLI's invoked-directly check now compares `import.meta.url` against the
  **realpath** of `process.argv[1]` instead of the raw path, so
  `dist/cli.js` reached through a directory junction or symlink (pnpm's
  linked store) still runs `main()` instead of silently exiting 0.
- A cherry-picked commit that touches only a phase's declared channel
  paths (a park note, no implementation) no longer classifies as
  shipped — the diff is checked against the entry's declared
  `files.{new,edit,retire}` before it's removed from `pending.json`, so
  the entry stays pending for a real attempt.
- A CJS-context host (its `package.json`, or one beside `.flume/chain.ts`,
  lacks `"type": "module"`) now refuses chain load with a usage-shaped
  message naming the fix and exits 2, instead of relaying tsx's raw
  loader stack. A genuinely missing dependency still surfaces as itself.
- An in-worktree `afterCommit` gate revert on a fanout tick now leaves the
  same per-entry trunk footprint an `afterMerge` failure does — the
  reverted commit's touched paths land in `pending.json`'s `observedFiles`
  via the existing footprint-commit mechanism, instead of only the
  gitignored prior-attempt record. The next plan tick's inputs now carry
  the violating paths instead of an empty delta.
- `TickResult` now carries the RELEASE-v0.2 §6 no-commit classification
  (`noCommit?: "gate-revert" | "voluntary-bail" | "platform-preempt"`),
  present iff the tick produced no usable commit. `Dispatcher.tick`
  previously computed this classification and discarded it before calling
  `phase.handoff(result)`, so no chain's `handoff` could ever distinguish
  a voluntary bail from a genuine nothing-pickable no-op.
- The engine↔pin handshake's local-install check (v0.7 §10) now derives its
  check path from `resolveStateDirs`'s `flumeDir` instead of a fixed
  bay-root literal: a `--job`/`FLUME_JOB`-scoped invocation checks
  `<repoRoot>/.flume/jobs/<name>/node_modules/@dtmd/flume` — the link
  `job new`'s `ensureFlumeLink` actually provisions — instead of a
  bare-bay path a job-scoped bay never populates. A bare bay's check is
  unchanged. The handshake's job-scope peek now also recognizes the
  `flume job run <name>` invocation form (previously only `--job`/
  `FLUME_JOB`), so a job-run-driven bay checks the same job-scoped install
  path instead of the bare-bay one.
- The handshake's `job run <name>` peek now validates a `--max` flag's
  value (present, not dash-prefixed) before splicing it out, mirroring the
  real `job run` rewrite's own check. Previously a malformed `--max` (e.g.
  `job run --max -3 alpha`) still spliced cleanly and let the handshake
  resolve `<name>`'s job-scoped install path, even though the real
  dispatch would go on to reject the same invocation with its own usage
  error — a well-formed-looking peek papering over a shape the real
  command never accepts.
- `flume status` now probes the top-level `loop.pid` for process liveness
  beside the awake markers: a live supervisor is named by pid, a stale
  pidfile (recorded pid no longer running) is reported as such, and no
  pidfile prints unchanged from before. Previously `status` read baton
  markers only, so a live supervisor between waves read identically to no
  supervisor at all — the gap behind the 2026-07-29 incident where an
  operator relaunched over a still-live supervisor after misreading
  "hibernating".
- `git.dropLastCommit` now takes the sha the caller itself just committed
  and refuses — naming both the current tip and the expected sha, leaving
  the tip in place — if the current tip has moved on since. Previously it
  blindly hard-reset whatever commit happened to be at `HEAD~1`, so a
  stale supervisor sharing a tree with a live one could drop a commit it
  never created.
- A pre-tick worktree provisioning failure (sweep or create) on one entry's
  slug no longer crashes the whole fanout wave: the entry stays pending and
  the `flume loop` supervisor quarantines its slug for the rest of the run
  while the other pickable entries keep dispatching, same tick included.
  Any failure signature (entry-scoped or repo-level) that repeats three
  consecutive ticks with no successful tick between them now aborts the
  run non-zero naming the signature, instead of burning every remaining
  `--max` tick re-hitting the same wall — the `ship-detection-declared-
  files-diff` incident (12 of 16 ticks lost to one held worktree dir) does
  not reproduce.

## [0.6.2]

Patch: the friction channel's lifecycle, guaranteed by the engine without
ever reading its content, plus win32 worktree-teardown integrity. See
`spec/chain.md` § `Chain.friction` — the declared friction channel and
`spec/worktrees.md` § Worktree removal has a win32 fallback, unconditionally.

### Added

- `Chain.friction?: string` — a state-root-relative directory declaring
  the friction channel (loop-to-owner notes, gitignored, hand-routed by
  the operator). Validated relative and inside the state root at chain
  load; undeclared leaves every behavior below off.
- Runtime ignore entries fold in the declared friction dir alongside the
  existing template-authored lines, uniformly gitignored by machinery.
- Teardown harvest: before a fanout worktree is removed, every file in
  its worktree-local mirror of the declared friction dir is moved into
  the primary `<flumeDir>/<friction>/`, prefixed `<tag>--` for
  provenance. A locked or unreadable file is logged and skipped rather
  than aborting the wave.
- Revert notes: when an afterCommit gate reverts a build tick's commit
  and `Chain.friction` is declared, the engine writes
  `<friction>/<ISO-timestamp>--<tag>--reverted.md` with the gate name,
  message/details, and the reverted commit's subject + body — the
  operator's copy of the verdict, previously visible only in supervisor
  stdout.
- `flume status`, `flume job status`, and loop/job-run completion
  summaries append a friction count line (e.g. `friction: 3 note(s)
  await routing`) when the channel is declared and non-empty.
- `job extract` prints the declared friction dir's files (path +
  contents) in place of the legacy hardcoded `friction.md` guess;
  undeclared chains keep the prior behavior unchanged.

### Fixed

- win32: `git worktree remove --force` failing with `Directory not
  empty` (typically a pnpm-installed `node_modules`) now falls back to
  `git worktree prune` plus a bounded-retry recursive removal instead of
  leaving debris for a hand sweep; a surviving directory is reported
  once per wave, not once per tick.

## [0.6.1]

Patch: the Windows install surface. See `spec/cli.md` § win32 is a supported host.

### Fixed

- `npm i -g @dtmd/flume` now yields a working `flume` on Windows: the
  package's bin was `#!/bin/sh`, so npm's generated `.cmd`/`.ps1` shims
  hunted for `sh.exe` and failed under PowerShell/cmd on a stock Windows
  box with no `sh` on PATH.

### Added

- `smoke:install` — a pack-and-install smoke test exercising the
  npm-generated shims and a chain load, closing the gap that let 0.6.0
  ship with a dead Windows entry point.

## [0.6.0] - 2026-07-23

Static-`.flume` + thin jobs, the native shape: a chain is a repo-resident
artifact, one chain per `.flume`, known by location, with job dirs holding
only job state. Driven by a consumer's static-`.flume` dogfood.
See `spec/jobs.md`.

### Breaking

- Job resolution (`--job`/`FLUME_JOB`) no longer retargets
  `FLUME_CONFIG_DIR` — it moves only `flumeDir` (state root); `configDir`
  stays `<repoRoot>/.flume` or explicit `FLUME_CONFIG_DIR`. Chains are
  repo-resident: a `chain.ts` inside a job dir is never read (inert by
  construction — no probe, no warning). The v0.5 conflict rule conflated
  state authority with config authority; job-local chain shims (`export
  { default } from "../../chain.ts"`) are no longer necessary and can be
  deleted at leisure.
- `flume job new --template <dir>` removed. Seed authority moves from a
  per-invocation flag to the repo chain's declared `seedDir` (see
  `### Added`); `job new` now requires a repo chain to exist at all — a
  job that could never `run` must not be creatable.
- `flume job extract` harvests only chain-declared paths. The hardcoded
  `HARVEST_PATHS` constant (`friction.md`, open questions) is removed;
  absent a declared `harvest`, extract harvests nothing — no default.

### Added

- `Chain.seedDir?: string` — a configDir-relative directory copied
  verbatim into a newborn job dir on `job new` (skip-existing, so re-run
  fills gaps introduced by a stub added later without clobbering worked
  files). Absent `seedDir` produces a bare job, no warning. A missing
  repo chain, or a declared-but-absent `seedDir`, is a usage error
  (exit 2).
- `Chain.harvest?: string[]` — job-dir-relative paths `job extract`
  copies off a dying job branch to stdout for operator routing. Extract
  loads the repo chain for the list before any git mutation, so a
  broken/missing chain fails usage-shaped (exit 2) and leaves the job
  untouched, same as the other pre-flight checks.
- `--job` composes with an explicit `FLUME_CONFIG_DIR`: env owns the
  chain+prompts dir, job owns state, no corruption scenario (state stays
  namespaced under the job dir). `--job` alongside explicit `FLUME_DIR`
  remains a usage error (exit 2) — two authorities for one state root.

## [0.5.0] - 2026-07-23

The dock collapse: a job is a branch plus a state root, both named by
convention — `.flume/jobs/<name>/` on branch `job/<name>` — and a
`flume job` verb family operates the lifecycle, so the wrapper repo the
machinery used to live in retires. Consolidates the uncut v0.4 surface
(0.4.0 was never published) with the v0.5 surface. See
`spec/jobs.md`.

### Breaking

- `DispatcherOptions.trunkBranch` removed — it was dead code (stored,
  consumed nowhere). The trunk contract is HEAD-is-truth: commits land
  on the checked-out branch of the working tree the loop runs in; the
  runtime never switches branches. Checkout is a human/verb act.

### Added

- `flume job` verb family — machinery only, no harness content
  (templates stay caller-owned):
  - `job new <name> [--template <dir>]`: create/reuse branch
    `job/<name>` from HEAD, seed `.flume/jobs/<name>/` from the
    template, ensure runtime ignore entries (`awake/`,
    `prior-attempts/`, `worktrees/`, `node_modules/`, `loop.pid`),
    provision a junction/symlink `@dtmd/flume` → the running CLI's own
    package root (version coherence), and baseline-commit the seeded
    harness scoped to the job dir.
  - `job run <name> [--max N]`: assert-or-checkout `job/<name>`, wake
    the chain's entry phase (`phases[0]`) only from hibernation, then
    run the standard loop under the job resolution.
  - `job rm <name>`: refuse while `loop.pid` records a live pid;
    remove the harness dir with a cleanup commit and sweep untracked
    runtime remnants. The job branch and its history survive.
  - `job status`: enumerate `.flume/jobs/*` — awake phases + pending
    count per job, read-only.
  - `job extract <name> --onto <base> [--intake <path>]...`: the
    clean-history ending — intake pass-through ships first, then the
    non-harness commits in `<base>..job/<name>` cherry-pick
    oldest-first onto the new branch; a conflict unwinds completely
    (job intact, extract retryable); `friction.md` + open questions are
    harvested to stdout; the job branch and harness dir are consumed.
    Refuses to clobber an existing branch or run while another worktree
    holds `job/<name>`.
- `--job <name>` global flag / `FLUME_JOB` env: resolves
  `FLUME_DIR` = `FLUME_CONFIG_DIR` = `<repoRoot>/.flume/jobs/<name>`
  and writes all three back into env, so loop-spawned tick children
  inherit the resolution. Explicit `FLUME_DIR`/`FLUME_CONFIG_DIR`
  alongside `--job` is a usage error (exit 2). Wrong-branch guard:
  under a job resolution, `tick`/`loop` refuse unless
  `HEAD == job/<name>`; read-only subcommands skip the check.
- Job-namespaced fanout: with `FLUME_JOB` set, worktree branches become
  `flume/<job>/<slug>` and worktree paths gain the matching namespace
  segment, so two jobs sharing a tag slug no longer clobber each
  other's branches or checkouts. Without `FLUME_JOB`, legacy names
  stand — bare `.flume` harnesses are unchanged.
- The v0.4 surface, previously uncut:
  - Orphaned awake flags (no matching chain phase) are a typed Axis-C
    terminal misconfiguration: exit code 78, loop fail-fast instead of
    silent idling.
  - `Phase.agent` — per-phase agent resolution, overriding the
    dispatcher-level default for that phase's ticks.
  - Entry-scoped fanout write guard: a fanout tick may write only its
    entry's declared files ∪ the phase's `entryChannelPaths`
    (cross-entry channel files, e.g. shared plan notes).
  - windows-latest CI lane, locking in the 0.3.1 win32 portability
    end to end.
  - PR #5 reconciliation closed out: docs + regression tests for the
    surface folded into source at 0.3.1 (`FLUME_WORKTREES_DIR`, the
    loop lock, `observedFiles`, `revertedTags`, wave auto-unblock).

### Fixed

- A relocated state root (`pendingPath` outside `repoRoot`) no longer
  produces a bookkeeping chore commit in the target repo.

## [0.3.1] - 2026-07-22

Reconciliation and portability. Folds the temper-side runtime hand-patches
(PR #5, forked at 0.2.0) into source so consumers stop re-patching
`node_modules` after every install, and makes win32 a working host end to
end — spawns, session capture, and the full test suite.

### Added

- `FLUME_WORKTREES_DIR`: relocate fanout worktrees outside every repo-path
  prefix (stray-write vector). Default remains `<flumeDir>/worktrees`.
- Cross-process loop lock: `flume loop` writes `<flumeDir>/loop.pid`;
  a second supervisor against the same state root is refused while the
  recorded pid is alive; stale pidfiles are reclaimed.
- `PendingEntry.observedFiles`: a reverted attempt's actual commit
  footprint persists on the entry and joins the next partition, so a retry
  never rides with what it collided with.
- `TickResult.revertedTags`: merge-thrash vs in-session retry is
  telemetry-visible.
- Ship bookkeeping auto-opens `blockedBy` gates whose blocker shipped in
  the same wave.

### Fixed

- A no-op footprint update no longer reports the pre-existing HEAD as its
  commit.
- win32: package-manager `.cmd` shims spawn through a direct-spawn →
  ENOENT → shell-retry fallback in `shellGate` and the claude invocation
  (Node CVE-2024-27980 hardening refuses bare `.cmd` spawns).
- win32: `withTerminalRenderer`'s default tag and session-capture
  filenames derive from `basename()`, not `split("/")` — drive-lettered
  cwds no longer produce invalid filenames or full-path tags.
- win32: test suite is fully green — portable slug parsing in fanout
  fixtures, `core.autocrlf false` pinned in temp repos, platform-absolute
  path fixtures.

## [0.3.0] - 2026-06-22

A foundations governor for the build phase, plus a relocatable state dir for
self-contained, ephemeral runs.

The governor: the dispatcher no longer treats `gate: open` as "foundations
settled" — an entry can declare the open-question forks its work rests on, and
is skipped while any remains unresolved. Closes the build-laterally failure mode
where the loop accreted surfaces on product/UX decisions it had itself flagged
as open. Relocation: all mutable state (baton, pending, worktrees,
prior-attempts) moves under one configurable `flumeDir`, so a harness can
attach, run, and be torn down in a single `rm`. See `spec/jobs.md` § A job
is a state root.

### Breaking

- `Baton` now constructs from the flume **state dir**, not the repo root:
  `new Baton(flumeDir)` (was `new Baton(repoRoot)`, which appended
  `.flume/awake` internally). For the prior location pass
  `join(repoRoot, ".flume")`. All in-tree callers (`Dispatcher`, `cli`) are
  updated; the `.flume` default now lives one layer up (Dispatcher/CLI).

### Added

- Relocatable state dir (`flumeDir`): `DispatcherOptions.flumeDir?` (default
  `<repoRoot>/.flume`) moves the baton (`awake/`), pending
  (`plan/pending.json`), worktrees (`worktrees/`), and prior-attempt records
  (`prior-attempts/`) under one configurable root — so a fully self-contained,
  ephemeral harness can attach, run, and be torn down in a single `rm` without
  state bleeding into `<repoRoot>/.flume`. Independent of `configDir`; set both
  to the same dir to co-locate config and state. The CLI reads `FLUME_DIR`
  (state) and `FLUME_CONFIG_DIR` (chain + prompts) and carries them across the
  `loop`→`tick` process boundary via env inheritance.
- **`GateContext.flumeDir` / `TickContext.flumeDir` + reserved `{{FLUME_DIR}}`
  prompt arg** — gates and prompts receive the resolved state root injected, so
  a chain references state-relative paths without hardcoding `.flume/` or
  reaching into `process.env`. `{{FLUME_DIR}}` is auto-injected into every
  prompt's substitution map (a chain-supplied arg cannot shadow it);
  `writablePaths` stays `process.env.FLUME_DIR`-derived (static, chain-load time).
- **`PendingEntry.dependsOnForks: string[]`** — open-question fork slugs an
  entry's foundation rests on. Optional, defaults to `[]`; additive and
  non-breaking. Rendered into the plan prompt schema so plan emits it.
- **`DispatcherOptions.forkResolver?: (repoRoot) => (slug) => boolean`** — the
  injected resolution seam. Consulted once per tick; an entry with any
  unresolved declared fork is not pickable. Defaults to always-resolved, so a
  chain that supplies no resolver is behaviourally identical to 0.2. The
  runtime stays format-agnostic — how a project records and resolves forks
  lives in the resolver, not the harness.
- **`ChainModule.forkResolver?`** — a `.flume/chain.ts` may export a
  `forkResolver`; the dispatcher resolves `chainModule.forkResolver ??
opts.forkResolver` per tick, exactly as `agent` overrides the default. This
  is the adoption path for stock-CLI consumers (which never touch
  `DispatcherOptions`): export the resolver from chain.ts and the governor
  picks it up.
- **`isPickableNow(entry, shippedTags, isForkResolved?)`** — gains a trailing
  optional fork-resolution predicate (defaults to always-resolved). The
  foundations check precedes every gate kind. Skip-to-settled and
  idle-rather-than-build-laterally fall out of the existing fanout filter; a
  fork-blocked entry is never failed or reverted.
- `docs/CHAIN-AUTHORING.md` — resolver-authoring guidance, including the
  fail-open rationale (absent/unknown slug ⇒ resolved) and a worked example.

### Fixed

- Session logs leaked outside a relocated dock when `FLUME_DIR` was unset or
  relative: the CLI now canonicalizes the resolved `flumeDir` / `configDir` back
  into `process.env.FLUME_DIR` / `process.env.FLUME_CONFIG_DIR` as **absolute**
  paths, so a chain loaded later in the same process (and any spawned child)
  reads one authoritative state root. The dogfood chain's `?? CHAIN_DIR`
  session-dir fallback is now defensive only — `FLUME_DIR` is always set to the
  resolved root, keeping the whole footprint under one `rm`.
- `flume render` resolved prompt files from `<repoRoot>/.flume` instead of the
  configured `configDir`; it now honors `configDir` (and `FLUME_CONFIG_DIR`).

## [0.2.0] - 2026-05-17

Dispatcher correctness for long-running and autonomous loops: the harness
is now safe to leave running unattended — fanning out, retrying, and
rewriting its own chain — without corrupting its state, silently
discarding work, or looping blind.

### Breaking

- `DispatcherOptions` no longer accepts a constructed `chain`. The
  dispatcher resolves `.flume/chain.ts` from `configDir` itself, once per
  tick, in its own process. A `chainLoader?: () => Promise<ChainModule>`
  option is added for in-process test injection only and defaults to the
  disk resolver. Construct `Dispatcher` with `configDir` and drop the
  `chain` argument.

### Added

- `chainLoadGate` — a builtin gate (joining `shellGate`, `tscGate`,
  `vitestGate`, `eslintGate`, `writablePathsGate`). Declared on phases
  that can write `.flume/chain.ts`, it validates that the post-tick file
  loads and default-exports a valid `Chain`; a broken rewrite fails the
  gate and the revert path restores the last-good `chain.ts`.
- Per-tick chain re-resolution: `.flume/chain.ts` is read fresh at the
  start of every tick, so a tick that commits a rewritten chain (new
  phases, handoff, gates, writablePaths) is governed by it on the next
  tick.
- Prior-outcome context for retries: when a prior tick produced no usable
  commit, the next tick's rendered prompt carries a mode-tagged block —
  `gate-revert` (failing gate name, full details, and a bounded digest of
  the reverted commit), `voluntary-bail` (the constraint the agent
  refused to cross), or `platform-preempt` (the non-work failure class,
  marked as not a defect in the prior work) — so a retry no longer
  re-derives the same wall blind. The block is empty on a first attempt.
- No-commit outcome taxonomy on `TickOutcome`: a no-commit tick is
  classified as exactly one of `gate-revert`, `voluntary-bail`, or
  `platform-preempt`, distinguishable in the trajectory/logger record
  without reading session logs.

### Fixed

- Worktree create/teardown race: every `.git/worktrees/`-mutating git
  operation (create, remove, prune) is now serialized, so a sibling
  task's stale-slug cleanup can no longer fail a concurrent
  `git worktree add` mid-wave. Per-entry agent invocations stay parallel.
- `afterMerge` wave-revert blast-radius: an `afterMerge` gate failure now
  reverts only the offending entry's commit and leaves it pending; its
  clean siblings in the same fanout wave stay shipped instead of being
  reset with it.
- Silent plan-prose loss on revert: a gate-reverted plan tick's prose
  (`state.md`, `open-questions.md`) is now recoverable without reading
  session logs.

### Changed

- `flume loop` is now a supervisor that spawns one `flume tick` process
  per iteration (process-per-tick) — the boundary that makes per-tick
  chain re-resolution real. Observable `--max` and hibernation behavior
  is unchanged.

## [0.1.1] - 2026-05-15

Interim npm release, published out-of-band from a fork branch. The annotated
tag `v0.1.1` exists but points at the off-`main` fork commit `ce73d95`; its
content — the README/docs scope fixes below — was reconciled into canonical
history on `main` as `e9adb1c`. (`v0.1.0` (`8d6ea2c`) is likewise tagged
off-`main`; `v0.1.2` onward is tagged on canonical history.)

### Fixed

- README quickstart and `docs/CHAIN-AUTHORING.md` referenced the
  placeholder `@<scope>/flume` / unscoped `flume`; corrected to the
  published `@dtmd/flume`.

## [0.1.2] - 2026-05-16

### Added

- `Phase.teardownWorktree?(ctx)` — best-effort per-worktree resource
  release (per-tag DB, scratch lease, short-lived credential), invoked
  between agent exit and worktree removal; failures log and do not block
  removal.
- `setupWorktree` may return `{ extraEnv }` (new `WorktreeSetupResult`
  export); the dispatcher layers it onto the agent invocation env.
  `void`-returning implementations are unaffected — backward compatible.

## [0.1.0] - 2026-05-15

First public release. Published to npm as `@dtmd/flume` (the unscoped
`flume` is an unrelated package). ESM-only, Node 22+.

### Added

- Core harness contracts: `Phase`, `Chain`, `Gate`, and the pending-entry
  schema (`PendingEntry`/`PendingList`, `parsePending`,
  `renderSchemaForPrompt`, `touchedPaths`, `isPickableNow`).
- `Dispatcher` runtime: stateless ticks, singleton + git-worktree fanout
  concurrency, afterCommit/afterMerge gates, writable-paths enforcement,
  cherry-pick merge with stale-worktree pruning.
- `Baton` filesystem-flag phase signalling.
- Agent seam: `claudeCode` provider with `timeoutMs` + `outputFormat`,
  composable `withSessionCapture` and `withTerminalRenderer` decorators.
- Built-in gates: `shellGate`, `tscGate`, `vitestGate`, `eslintGate`,
  `writablePathsGate`.
- `renderPrompt` template renderer (substitution + inline-exec).
- CLI `flume`: `status`, `tick`, `loop`, `wake`, `sleep`, `render`, with
  `--help` per subcommand and `--version`.
- Distribution: compiled `dist/` (`.js` + `.d.ts`), strict single-entry
  `exports` map, `tsImport`-based consumer chain loading.
- CI publish-acceptance gates: `attw --profile esm-only`,
  consumer-install smoke, `npm pack` file-set guard.
- Documentation: `README.md`, `docs/CLI.md`, `docs/CHAIN-AUTHORING.md`,
  `docs/INTENT.md`; `examples/cascade-chain.ts` and
  `examples/minimal-chain.ts`.
- MIT license.
