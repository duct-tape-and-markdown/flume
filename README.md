# Flume

Flume runs AI coding agents in a loop that turns a spec into gated commits,
so the person who wrote the spec does not have to watch each session.

An agent left alone on a long task drifts. It loses instructions as its
context fills, edits files outside its task, reports work as done that does
not pass, and loses its place when the session ends. Flume does not ask the
agent to try harder. It moves each of those concerns out of the prompt and
into a harness that checks the result: a prompt says what the agent produces,
and the harness enforces everything a prompt can drift on.

## How it works

Work moves through a chain of phases. In the chain flume ships, plan phases
read your spec and file queue entries, and a build phase ships them. The unit
of work is a **tick**: one phase, one fresh agent process, one commit or
none.

- **Disk is the only memory.** Every tick starts a new agent that reads
  committed files. The queue, the plan state and the record of what failed
  last time are files, so a crash, a restart or a week's pause loses nothing,
  and there is no session to keep alive.
- **Each tick works in its own git worktree, on its own branch.** Its commits
  are cherry-picked onto a candidate tree, the merge gates run there, and
  your branch only ever fast-forwards to a tree that passed. Flume never
  pushes; publishing stays yours.
- **A phase may write only the paths it declares.** A commit that reaches
  outside them is refused, whatever the agent says about it.
- **Gates decide what ships, not the agent's report.** Typecheck, tests,
  lint, or a function of your own: each gate is declared to run against the
  tick's own commit or against the merged tree.
- **A refusal feeds the retry.** A refused attempt is recorded on disk, and
  the next tick for that work is handed what failed and why.
- **A fix proves itself.** In the shipped chain, each queue entry names the
  tests that show it worked. The judge requires them to pass on the merged
  tree and to fail on the tree before the change, so a test that would have
  passed anyway does not count.
- **Independent work runs in parallel.** Queue entries that touch disjoint
  files build at the same time, each in its own worktree.
- **The loop stops itself.** It ends when no phase has work left, or at the
  tick cap you set. A failure that repeats byte for byte quarantines its
  entry, and a run that keeps failing the same way ends, so the same attempt
  is not paid for again and again.

Handoff between phases is structured. The queue is one JSON file per entry,
checked against a schema. In the shipped chain an entry carries the files it
expects to touch, a cite naming the spec section it implements, its
acceptance, and the test titles the judge holds it to. Markdown is for the
pages people read.

## Three layers

One npm package ships two of them.

| Layer | What it is | Who writes it |
| --- | --- | --- |
| Engine (`@dtmd/flume`) | Mechanism: ticks, worktrees, gates, verdicts, the queue | flume |
| Harness package (`@dtmd/flume/harness`) | Flume's own opinion of how to run the engine: plan and build phases, their prompts, the judges | flume |
| Your declaration (`.flume/declaration.ts`) | The facts of one repository: where the spec lives, what each phase may write, the test runner | you |

The engine holds no opinion about workflow. A project that wants different
phases writes its own chain against the engine and skips the harness package.
[`docs/LAYERS.md`](docs/LAYERS.md) draws the borders.

This repository is built by the loop it ships: its `.flume/` is the harness
package applied to one declaration file, and the `plan:` and `build:` commits
in its history were made by ticks.

## Quickstart

**Prerequisites:** Node 22 or newer, and git 2.36 or newer — the engine reads
`git worktree list --porcelain -z`, which git grew in 2.36; on an older git,
worktree reclamation degrades loudly and nothing else does.

Each tick runs an agent through the [Claude Code](https://code.claude.com/docs)
CLI (`claude -p`), so `claude` must be installed and signed in on the machine
that runs the loop. It is the only agent adapter flume ships.

One npm package ships two things. The **engine** (`@dtmd/flume`) is
mechanism: ticks, worktrees, gates, verdicts, pickability. The **harness
package** (`@dtmd/flume/harness`) is flume's own opinion about how to run it
— plan slices, a build phase, their prompts and discipline, the entry
extension, the judges, the records. Adopting the harness is one command:

```bash
npx flume-harness init
```

It writes, into the current repository:

- **`.flume/declaration.ts`** — the one file your environment decides: where
  a `per` cite may point, what each phase may write, the test runner the
  judge drives, which plan slices run. A skeleton; its placeholders are
  yours to fill in.
- **`.flume/chain.ts`** — the hop the engine loads, applying the package's
  factory to that declaration. The engine refuses a load without it, and
  nothing in it is yours to tune.
- **`.flume/package.json`** — `"type": "module"`, and nothing else: the
  module scope the two files above load in. flume is ESM-only, and a chain
  loaded as CommonJS stops resolving it on node 22. Your own repository's
  manifest is untouched — a CommonJS repo adopts and its chain still loads.
- **`.flume/plan/pending/.gitkeep`** — the empty queue directory, one JSON
  file per entry once a plan slice writes them. Nothing else creates it, and a
  plan slice refuses over an absent queue. The placeholder is what keeps the
  directory in the tree once every entry has shipped — git holds no empty
  directory, and the engine reads only `*.json` directly under it, so nothing
  reads the placeholder as work.
- **`.flume/plan/state/plan-derive.json`** and
  **`.flume/plan/state/plan-sweep.json`** — the plan cursors, stamped at the
  commit you adopted on, so your first plan wave is about what lands next
  rather than about every line of spec written before flume was here. Written
  only where the repository has a commit for a cursor to stand at; adopt
  before your first one and init says so and writes neither.
- **`.flume/PROTOCOL.md`** — the project-side conventions no declaration
  encodes.
- the runtime `.gitignore` lines, and `@dtmd/flume` in your `package.json`.

It never rewrites what it wrote: adoption is once (a second `init` refuses
over a state root that is already there), and upgrading is one version bump
plus the release's migration note.

The bin's other verb only reads. `flume-harness check` reads that
declaration against the paths tracked at your tip and names every declared
glob list that drew nothing — the spec locus, the fence, build's entry
channel, the supervisor's partition-ignore list, and the sweep's domain and
posture pages. It refuses nothing and wakes nothing: a glob matching no
tracked path may be one over paths still to come, and the spellings the
engine cannot honour are already refused when your chain loads. A plan
window names its own dead globs whenever it renders, so what this verb is
for is the slice whose *every* glob is dead — it never wakes, so no window
of it is ever drawn.

Install the dependency with whichever package manager this repo uses, edit
the declaration's placeholders, then:

```bash
npx flume tick      # one phase × one agent invocation
npx flume status    # baton state
npx flume loop      # tick until hibernation
```

A consumer never copies a prompt, a slice, or a judge out of the package —
what it wants to change, it declares.

### The engine-level path: a chain you write

Take this one when flume's workflow is not the workflow you want: different
phases, different discipline, or just the plugin surface with nothing layered
over it. No harness package involved.

```bash
npm install --save-dev @dtmd/flume
```

A chain is a **plugin loaded into the engine, not a consumer of it**: the
engine calls your chain's factory with its own API, so the chain never
imports an engine *value* and never resolves an engine copy of its own.
One engine per process, whichever binary you invoked — there is no second
copy for `instanceof` or module state to split across. Your only engine
import is `import type`, which is erased at runtime, so the declared
dependency exists purely for types.

Drop a `.flume/chain.ts` into your repo:

```ts
// .flume/chain.ts
import type { Chain, ChainFactory, Phase } from "@dtmd/flume";

const factory: ChainFactory = (flume) => {
  const echo: Phase = { name: "echo", description: "Hello-world tick: write a note to disk.", promptPath: "prompts/echo.md", concurrency: "singleton", writablePaths: ["notes/**"], gates: [], handoff: () => [] };
  const chain: Chain = { phases: [echo], humanOnly: [] };
  return { chain };
};

export default factory;
```

Gates, agents, and schema helpers arrive on that `flume` parameter
(`flume.tscGate`, `flume.claudeCode`, `flume.pendingGate`, …) — see
[docs/CHAIN-AUTHORING.md](docs/CHAIN-AUTHORING.md).

Author `.flume/prompts/echo.md` — the prompt template (Markdown plus
`{{KEY}}` placeholders from `promptArgs`) — and the same three verbs above
drive it.

For a readable single-phase starter with each field on its own line, see
[`examples/minimal-chain.ts`](examples/minimal-chain.ts). For multi-phase
pipelines (plan-inbox → plan-derive → build), copy
[`examples/plan-build-chain.ts`](examples/plan-build-chain.ts) instead.

## The chain

A `Chain` is an ordered list of `Phase`s. Each `Phase` declares:

- **`prompt`** — a template rendered against `TickContext` (committed files,
  baton state, pending entries).
- **`writablePaths`** — globs the agent's commit must fit inside. Anything
  outside reverts the commit.
- **`concurrency`** — `"singleton"` (one tick per phase per cycle) or
  `"fanout"` (multiple parallel ticks across disjoint pending entries).
- **`gates`** — typecheck, tests, lint, custom — each declared `afterCommit`
  (per-tick) or `afterMerge` (post-fanout).
- **`handoff`** — which phase(s) wake after a successful commit.

The pending entries themselves are typed. A plan-style phase writes
`.flume/plan/pending/<tag>.json`, one file per entry; the schema
(`PendingEntry`, `PendingList`) is the contract between plan and build. Built-in gates (`tscGate`, `vitestGate`,
`eslintGate`, `writablePathsGate`) cover the common cases; custom gates are
plain functions returning `GateResult`.

## Chain residency

**One chain per `.flume`.** The chain lives at `<configDir>/chain.ts`, and
the two roots move independently: `FLUME_DIR` relocates the mutable state
root, `FLUME_CONFIG_DIR` relocates the chain and prompts dir. Relocating
state never changes which chain governs the tick.

Per-checkout variation is already served, twice over:

- **A checkout runs on whatever branch the operator is on.** Edit
  `.flume/chain.ts` there and the variation lives and dies with that
  branch — linked worktrees give concurrent divergence, since each
  resolves its own checkout's chain.
- **A chain is code.** The factory is handed the resolved roots
  (`api.paths`) before it returns a chain, so one repo-resident chain can
  shape itself around where this run's state lives.

## Concurrency

Phases declared `concurrency: "fanout"` partition their pending entries by
file overlap (`partitionByFileOverlap`). Disjoint entries spawn parallel
worktrees; each worktree runs its agent invocation and `afterCommit` gates in
isolation. As each entry finishes, the dispatcher cherry-picks its span onto a
candidate — a tree of its own at the current trunk tip — runs the `afterMerge`
gates there, and fast-forwards the trunk to the candidate once they are green.
A cherry-pick conflict keeps that entry in pending; an `afterMerge` failure
discards that one candidate, so the trunk never names the commit and the
siblings it already fast-forwarded to stay shipped.

Worktree branches are named `flume/<checkout>/<entry-slug>`, and the engine
mints no level beneath the worktree base. Two efforts are two checkouts, each
with its own state root and so its own base, so identical entry tags in two
efforts already address two directories — but linked checkouts share one ref
namespace and one git common dir, which directories do not separate. The
`<checkout>` segment does: a name the checkout owns, stable for its life and
distinct between any two checkouts of one repository, so two efforts at one
phase mint two branches instead of colliding on one. The per-entry claim a
build tick stakes carries the same segment, so a sibling checkout's claim on a
tag of the same spelling never hides this checkout's entry.

Worktrees are the only isolation primitive the harness ships. Docker / sandbox
layers are deferred until a chain needs a boundary a worktree cannot draw.

## Where state lives

Everything is on disk under `.flume/`, and the root has two owners — the
runtime, and whichever chain ticks against it.

Harness-managed state — every name here is one the runtime spells itself
(`STATE_ROOT_NAMES` and the accessors in `src/paths.ts`):

- `.flume/awake/<phase>` — baton flag files. Presence = phase is awake.
- `.flume/held/<phase>` — hold markers, the operator's end of the baton:
  `flume hold <phase>` writes one and clears the phase's flag, `flume wake`
  removes it. A hold outranks a handoff's wake, so a handoff never removes
  one.
- `.flume/plan/pending/<tag>.json` — structured handoff between plan and
  build, one file per entry so two producers and a ship merge without a
  conflict. This is the default location; a chain moves the directory with
  `Chain.pendingDir`.
- `.flume/prior-attempts/<keyspace>/` — one record per reverted attempt,
  written beside the baton so it outlives the worktree that produced it, and
  scoped by keyspace (`entry/`, `phase/`) so a tag and a phase name that
  slugify alike never share a file.
- `.flume/rendered-prompts/` — each invocation's fully rendered prompt,
  persisted before the agent runs, and kept while a verdict the history log
  still holds names it. The directory is bounded by that history's own
  retention and by no second setting, and a prompt inside a live run's window
  is never trimmed — it is an agent whose row has not landed yet.
- `.flume/worktrees/<slug>/` — one worktree per tick: the entry's slug under
  fanout, the phase's own under singleton. The base dir is relocatable — by
  the operator via `FLUME_WORKTREES_DIR`, by the chain via
  `Chain.worktreesBase` (below).
- `.flume/loop.pid` — cross-process loop lock, present while a `flume loop`
  runs against this state root (below).
- `.flume/stop` — graceful-stop flag: `flume stop` writes it, a live loop
  ends on it and `flume loop` refuses to start over it.
- `.flume/tick-verdict/<phase>.json`, `.flume/tick-verdicts.jsonl` — each
  phase's last verdict and the bounded history behind them
  (`readTickVerdicts`). One file per phase because a `flume loop` run holds
  one child per awake phase at once, and the supervisor reads each child's
  facts back under the phase it named that child with.
- `.flume/invocations/<phase>.jsonl` — the usage rows the phase's *running*
  tick has appended, one per agent that has returned. Written as each agent
  returns rather than when the tick ends, so a tick that dies after paying
  for an agent keeps that agent's row; the verdict above composes its
  `invocations[]` from this file and the next tick of that phase clears it.

Everything else under the state root is its chain's — placed by the chain
rather than the runtime, and the chain's alone to move. This repo's own chain
writes:

- `.flume/plan/state/` — the plan state the harness package keeps across
  ticks, one file per writing slice: the derive cursor in the derive slice's
  file, the sweep cursor and the sweep's continuation signal in the sweep
  slice's, the per-lane drained-run stamps in the inbox slice's. Each is a
  typed artifact read through the package's own accessor, and each plan
  phase's fence admits its own file alone, so two slices stamping in one wave
  merge as disjoint files.
- `.flume/plan/questions/` — the forks plan parks for a human, one file per
  open question: present while the question is open, deleted when it is
  answered, so any session can add one without conflicting with another.
- `.flume/inbox/` — transient findings queue, one file per finding, drained
  by plan.
- `.flume/sessions/<timestamp>.jsonl` — captured agent NDJSON (opt-in via
  `withSessionCapture`), rooted at `api.paths.flumeDir` so it tears down with
  the rest of the dock.

Ticks read these on entry and write them on commit. Across ticks, the disk is
the only carrier of state.

### Relocating state: `FLUME_DIR` / `FLUME_CONFIG_DIR`

The two halves of `.flume/` relocate independently via env vars:

- **`FLUME_DIR`** moves the **mutable state** — the baton (`awake/`), pending
  (`plan/`), worktrees (`worktrees/`), prior-attempt records
  (`prior-attempts/`), and each invocation's rendered prompt
  (`rendered-prompts/`). A chain's own per-run artifacts ride along only
  because the chain roots them at `api.paths.flumeDir` — this repo's session
  logs (`sessions/`) are chain-placed, not runtime-owned.
- **`FLUME_CONFIG_DIR`** moves the **chain + prompts** — `chain.ts` and the
  prompt files it references.

Both default to `<repoRoot>/.flume`. A set-but-relative value resolves against
the cwd. They cross the `loop`→`tick` process boundary by inheritance: the
supervisor's `flume tick` children run with no `env:` override, so they see the
same resolved values.

This buys an **attach-work-detach** posture: point `FLUME_DIR` at a tmpdir
outside the working tree, run the loop, and tear the whole footprint down with a
single `rm` — no state bleeds into `<repoRoot>/.flume`.

```bash
export FLUME_DIR="$(mktemp -d)/flume-dock"
flume loop                  # baton, pending, worktrees, chain artifacts under FLUME_DIR
rm -rf "$(dirname "$FLUME_DIR")"   # one rm removes the whole dock
```

One checkout still resolves one state root: a dock pointed at a tmpdir while
`<repoRoot>/.flume` already holds runtime state of its own — a baton, a
worktree base, a verdict log — is refused where the roots resolve, naming
both. Two efforts at once are two checkouts (`git worktree add`), not two
roots under one. A bay holding only your chain is a config dir, not a second
root, so the posture above composes against an adopted repo as written.

A relocated **dock is expected to live outside the repo** (e.g. a tmpdir), so
`.gitignore` needs no change: the default `<repoRoot>/.flume` stays ignored as
today, and an out-of-tree dock is invisible to git by construction. The one-`rm`
guarantee holds only if every per-run artifact your chain writes also lives
under `FLUME_DIR` — see
[`docs/CHAIN-AUTHORING.md`](docs/CHAIN-AUTHORING.md) for the chain-author
requirement.

### Relocating worktrees: `FLUME_WORKTREES_DIR`, `Chain.worktreesBase`

Every tick provisions a worktree — a fanout entry's, or a singleton phase's
own (`spec/worktrees.md`, "Singleton runs in a worktree") — and both default
to `<flumeDir>/worktrees` — inside the state root, so they move with
`FLUME_DIR` and are covered by the one-`rm` teardown.

Two things move that base, in this order: `FLUME_WORKTREES_DIR` when set (a
relative value resolves against the cwd), else the chain's own
`Chain.worktreesBase` when it declares one, else the default. The env var is
the operator's, on a host whose chain file they may not own, so it wins.

`Chain.worktreesBase` is a **function** of the roots the runtime resolved —
`(paths) => string`, returning an absolute path, called once when the chain
loads (see [`docs/CHAIN-AUTHORING.md`](docs/CHAIN-AUTHORING.md)). A function
rather than a path because `chain.ts` is committed and placement is per
host; declaring one is how a chain relocates its worktrees without exporting
an environment variable at module scope, before flume's own module has
loaded.

The relocation exists for one specific hazard: an agent whose working directory
*contains the root checkout's path as a prefix* (the default
`<repoRoot>/.flume/worktrees/<entry>` does) can derive the root from its own
cwd and operate there instead of in its worktree — a stray write the
writable-paths guard never sees, because it lands outside the worktree being
diffed. Pointing `FLUME_WORKTREES_DIR` at a directory outside every repo-path
prefix (e.g. a sibling tmpdir) removes the vector. If you relocate worktrees
outside `FLUME_DIR`, they leave the one-`rm` footprint — they are ephemeral
(created and removed per wave), but a crashed run can strand one there.

### One loop per state root

`flume loop` takes `<flumeDir>/loop.pid` by exclusive-create — the same stake
the tip claim below is taken with, so two starts racing cannot both take it —
and writes its pid there. A second loop started against the same state root is
refused (exit 1, naming the holder's pid) while the recorded pid is alive —
two supervisors racing one baton would corrupt plan/build state. A stale pidfile left by a dead process is reclaimed
automatically, and the lock is dropped on normal exit, `SIGINT`, `SIGTERM`, and
a hangup (`SIGHUP`, or `SIGBREAK` on win32), so no manual cleanup is ever
required.

The lock lives under `flumeDir`, not the repo: the state root is the resource
that races, and a dock relocated via `FLUME_DIR` carries its lock with it —
two loops against *different* docks over the same repo are allowed.

### One flume writer per tip

`loop.pid` guards the state root; it says nothing about the tip (the ref
HEAD resolves to) the state root's ticks commit onto — two runs with
separate state roots, or a bare `tick` racing a `loop`, can still write to
the same ref. `flume loop` closes that gap with an advisory per-ref claim:
it claims the tip at start and releases it at exit, exclusive-create at
`<git-common-dir>/flume/tip-claims/<ref path>` (e.g.
`.git/flume/tip-claims/refs/heads/main`). The common dir resolves
identically from every linked worktree, so a claim taken in one is visible
from all of them. A second `loop` against the same ref refuses (exit 1),
naming the holder's pid; a stale claim (holder process dead) is reclaimed
silently, the same stake as the state-root lock above. A bare `flume
tick` takes the same claim around its single tick, so two of them on one
ref refuse rather than interleave; a loop-spawned tick child runs under its
supervisor's claim and takes none of its own. Both verbs refuse outright
(exit 1) on a detached HEAD, since the claim keys on a named ref.

It is advisory, not exclusive against every possible writer — a signal
plus a fact when the signal is bypassed. `flume status` reports the
current tip's claim, and the state root that claim was taken for
(`tip claimed by pid N for <state root>`, or stale), alongside
supervisor liveness.

Every run that ends says how it ended in `<flumeDir>/run-end.json` — the
reason (hibernation, the stop flag, the tick budget, the abort threshold, a
signal, or one of the walls the supervisor fail-fasts on), the signal or the
child exit code that identified it, and the instant — and `flume status`
prints it. A death no handler runs on (`SIGKILL`, `TerminateProcess`) records
nothing, and status reports *that* from the stale `loop.pid` the dead run left
rather than from the previous run's record.

## Trunk contract: HEAD is truth

Commits land on the checked-out branch of the working tree the loop runs in.
Every tick's agent commits on a private `flume/**` branch in its own worktree,
and the span cherry-picks back onto HEAD — a singleton phase's exactly as a
fanout wave's (`spec/worktrees.md`, "Singleton runs in a worktree"). The
runtime never switches branches — there is no trunk configuration to point it
elsewhere. Checkout is a human act: whatever branch is checked out when the
loop starts is the branch the run ships to.

And trunk is that **local** branch, nothing further. The engine fast-forwards
it and never pushes it: which remote, under which credential, and what a
refused push means are the operator's policy, declared nowhere in a chain
because the engine would have no use for the answer. So a run shipping is not
a run publishing — the remote moves when an operator moves it, and it moves
under the ship lock, the guard a tick holds across its whole merge span
(`spec/loop.md`, "The ship lock and the worktree lock — sibling ticks take
turns at git"):

```bash
flume exclusive -- sh -c "git pull --ff-only && git push"
```

A merge that finishes while that runs waits its turn, so a push never races
one, and a downstream reader of the remote sees a ship only once that command
ran. The verb, and what it does with the lock, is in
[`docs/CLI.md`](docs/CLI.md).

An operator committing mid-tick is ordinary history, not interference. Before
each cherry-pick the dispatcher asks one question — does another process hold
a live claim on this tip? — never whether the tip still matches a sha it
recorded earlier. No live foreign claim means whatever moved the ref was not
an engine, so the span picks onto whatever tip is current and the foreign
commit sits under it, exactly as if it had landed between ticks; git's own
conflict detection arbitrates content (a conflicting pick aborts, and that
entry stays pending for a retry against the tip that now carries the foreign
commit), and the chain's `afterMerge` gates own the merged tree. The
pending-ledger commit absorbs the same way, which is what keeps a tick from
ending with the queue behind the tree it describes.

Refusal is reserved for what absorption cannot make safe. A live claim held
by another process is a second engine interleaving merges onto one ref: the
wave makes **no commit** for every entry it has not already merged, those
entries stay pending, and the tick reports a tip-moved fact. On the agent's
side the check is ancestry rather than equality — a `flume/**` branch has
exactly one legitimate writer, so an agent that commits twice has produced a
completed tick, and only a recorded base that is no longer an ancestor of the
observed HEAD (something rewrote it out from under the agent) refuses, naming
both shas. That split is what the claim above buys beyond a bypassable
signal: an engine instance always holds one and an operator never does, so it
is how the dispatcher tells legal history from a second writer without
inferring anything from the commits themselves.

## Concurrent efforts: one checkout each

**One loop per tip.** Singleton ticks, fanout cherry-picks, and merge-gate
reverts all mutate the working tree's HEAD; two loops writing to one ref
race it. The engine partitions no state below the checkout — it mints no
per-effort namespace, seeds no second root, and offers no selector that
retargets one — because a partition under one checkout buys separate files
and no separate execution: the tip claim serializes two efforts sharing a
tip whatever their files are called.

So a repository running several efforts at once gives each one a checkout of
its own, via `git worktree`, and each resolves its own `.flume`:

```bash
git worktree add -b docs-refresh-wip ../flume-docs-refresh
cd ../flume-docs-refresh
flume loop --max 20
flume status    # awake phases + pending count, for this checkout
```

Contention on git's shared `.git/worktrees` metadata is accepted: a race
fails one git command → one tick, the entry stays pending, and the
stateless-tick loop retries. Overlapping `writablePaths` across concurrent
checkouts is operator responsibility.

The history an effort produced — the commits it caused, on whatever branch
it ran on — stays exactly where it landed; integrating or discarding it is
an ordinary git operation, the operator's to run.

Where state itself needs to live elsewhere, `FLUME_DIR` and
`FLUME_CONFIG_DIR` relocate the two roots independently, and nothing else
does. Full per-command contracts — steps, refusals, exit codes — in
[`docs/CLI.md`](docs/CLI.md).

## Status

**v0.x, pre-1.0.** Flume builds this repository and other projects its
author maintains. It has no known outside users.

The surface is still moving. Minor versions break when the public API needs
to shift, and have done so often: `0.10` through `0.25` shipped between
August and December 2026. Patch versions never break. Each break lands with a
`### Breaking` entry in [`CHANGELOG.md`](CHANGELOG.md) and a migration note
under `docs/`, so pin a version and upgrade on purpose. The current version
is the one `package.json` and the top of the changelog name.

## Pointers

- [`docs/LAYERS.md`](docs/LAYERS.md) — the three layers and their borders:
  who owns what, how each is extended from outside, where a finding goes.
- [`docs/INTENT.md`](docs/INTENT.md) — what flume is for, who it serves, and
  the design rationale: the spine, what stays prose, what becomes JSON,
  non-goals.
- [`docs/CLI.md`](docs/CLI.md) — every verb: steps, refusals, exit codes.
- [`docs/CHAIN-AUTHORING.md`](docs/CHAIN-AUTHORING.md) — writing a chain
  against the engine.
- [`docs/MIGRATING-0.25.md`](docs/MIGRATING-0.25.md) — the latest upgrade
  note, for a chain on `0.24.x`. Earlier notes, one per minor that shipped a
  break: [0.23](docs/MIGRATING-0.23.md), [0.22](docs/MIGRATING-0.22.md),
  [0.21](docs/MIGRATING-0.21.md), [0.20](docs/MIGRATING-0.20.md),
  [0.19](docs/MIGRATING-0.19.md), [0.18](docs/MIGRATING-0.18.md),
  [0.17](docs/MIGRATING-0.17.md), [0.16](docs/MIGRATING-0.16.md),
  [0.15](docs/MIGRATING-0.15.md), [0.14](docs/MIGRATING-0.14.md),
  [0.13](docs/MIGRATING-0.13.md), [0.12](docs/MIGRATING-0.12.md),
  [0.11](docs/MIGRATING-0.11.md), [0.10](docs/MIGRATING-0.10.md).
- [`examples/minimal-chain.ts`](examples/minimal-chain.ts) — single-phase
  starter.
- [`examples/plan-build-chain.ts`](examples/plan-build-chain.ts) — multi-phase
  plan-inbox → plan-derive → build pipeline.

## License

MIT. See [`LICENSE`](LICENSE).
