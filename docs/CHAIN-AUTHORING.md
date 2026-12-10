# Authoring a Flume chain

> **Current reference.** Describes flume as it ships now; every spec cite
> names a live `spec/*.md` section.

The long-form walkthrough for writing your own `.flume/chain.ts`; assumes
you've read the README. Most repositories should adopt the harness package
instead of writing one — see *First: do you need to write one?* below before
you start. The running example,
[`examples/plan-build-chain.ts`](../examples/plan-build-chain.ts), is a
plan → build derivation pipeline modelled on the one this repo runs on
itself — every section quotes a slice, so open it in a second pane. For the
bare-minimum shape (no fanout, no plan/build split), see
[`minimal-chain.ts`](../examples/minimal-chain.ts).

**`examples/` is the shipped floor.** The examples arrive in the package and
the suite pins their shape, so every shape quoted below is one you can copy
and run today. The chain flume develops flume with is no longer one of them:
[`.flume/chain.ts`][living] in the flume repository is the harness package's
factory applied to [`.flume/declaration.ts`][living-declaration] and nothing
else — an import and one call, declaring no phase, no gate and no fence of
its own (see the next section). What moves first is [`harness/`][living-harness], the package
itself: it imports the runtime from `src/` rather than from a published
`@dtmd/flume`, so a breaking engine change lands together with the harness
change that absorbs it in the same commit, while an example adopts the new
shape later as its own change. Expect the package to be ahead of both the
examples and this page. Neither the examples nor the package is an engine
default — a recommended shape ships by name, opted into (`.claude/rules/engine-boundary.md`, *Surface, not
prescription*).

[living]: https://github.com/duct-tape-and-markdown/flume/blob/main/.flume/chain.ts
[living-declaration]: https://github.com/duct-tape-and-markdown/flume/blob/main/.flume/declaration.ts
[living-harness]: https://github.com/duct-tape-and-markdown/flume/tree/main/harness

**Two example chains, one engine.** Plan-build is the flagship: multi-phase,
fanout, a pending queue, the full derivation pipeline — but it is *an*
example, not the engine's assumption. The engine ships mechanism, never
convention (`.claude/rules/engine-boundary.md`), and the second example
chain is the proof:
[`examples/backlog-groomer-chain.ts`](../examples/backlog-groomer-chain.ts)
is single-phase, has no plan/build split, and reads a plain
`BACKLOG.json` instead of the pending queue — yet it composes the same
entry-schema, tag-refinement, and capability-gating machinery plan-build uses
(§§10-11 below), declared as its own small extension and its own tag
convention. Where a section below quotes plan-build, skim the groomer file
too; the two disagree on shape everywhere the engine lets them, and agree
on nothing the engine doesn't enforce.

## First: do you need to write one?

**Probably not.** Flume publishes two things in one npm package, and only
the first of them is what this page documents:

- **The engine** — `@dtmd/flume`, the package root. Mechanism: ticks,
  worktrees, gates, verdicts, pickability, reported facts. It has no opinion
  about phases, prompts, or what a queue entry means.
- **The harness package** — `@dtmd/flume/harness`, the `./harness` subpath of
  the same package, the same version, the same `exports` map. Flume's opinion
  about how to run the engine, shipped beside it: three plan slices
  (`plan-inbox`, `plan-derive`, `plan-sweep`), a fanout `build` phase, their
  prompts and discipline, the entry extension (`summary`, `per`, `home`,
  `acceptance`, `tests[]`, `pins[]`, `laneTests[]`, `notes`,
  `contractTouching`, `interface`, `rank`), the judge
  that proves a `tests[]` line green on the merged tree and red on the base
  and reports a `laneTests[]` line owed to the CI lane that runs it,
  the discipline gates that run ahead of whatever a consumer declared
  (`records`, `clean-tree`, `pending-gate`, `per cites resolve`,
  `goal rank`, `new blocker resolves`, `one deriver`, `slice-state`,
  `rails`), the records
  conventions, and the plan state
  as typed state rather than prose a cursor is regexed out of.

One package, one version: an engine minor that breaks the chain surface ships
with the harness change that absorbs it, so a consumer's upgrade is one bump.
`spec/harness.md` is the package's contract; the rest of `spec/` is the
engine's, and this page walks the engine's.

### Adopting: `flume-harness init`

The package ships its own bin beside the engine's `flume`, so the engine's
verb set stays closed and `src/` never imports the harness:

```sh
# adopt, then install what the adoption declared
npx --package @dtmd/flume flume-harness init
pnpm install            # or npm / yarn

# already installed? the local shim is the same verb
pnpm exec flume-harness init
```

What the verb writes, what it refuses over, what it leaves exactly as it
found it, and the exit code each outcome carries is
[`docs/CLI.md` § `flume-harness init`](CLI.md#flume-harness-init) — read off
the bin itself and gated there, so it is the copy to trust.

The `chain.ts` it writes is the whole hop, identical in every repository that
adopts the package, and nothing in it is yours to tune:

```ts
import type { ChainFactory } from "@dtmd/flume";
import { harnessChain } from "@dtmd/flume/harness";

import { declaration } from "./declaration.js";

const factory: ChainFactory = (api) => ({
  chain: harnessChain({ api, declaration }),
});

export default factory;
```

The declaration rides in unparsed on purpose: the schema's refusal is a fact
of chain load, not of every consumer remembering to call `parseDeclaration`.

### "Declaration" names two different things

Everywhere else on this page, **declaring** is what the `Chain` object you
write does — `writablePaths`, `gates`, `concurrency`, `entryExtension`,
`supervisorPolicy`. Those are engine fields, set by your factory. Under the
harness package the word also names a file, and the two are different layers:

| | The harness declaration | The engine-level `Chain` fields |
| --- | --- | --- |
| Where | `<stateRoot>/declaration.ts`, one module exporting one object | the object your `ChainFactory` returns |
| Who writes it | the consumer — it is their *entire* authored surface | the consumer, when hand-authoring; `harnessChain` otherwise |
| Validated by | the package's strict schema at chain load | the engine's chain resolver |
| Documented in | `spec/harness.md`, *What a consumer declares* | §§1–11 below |

The harness declaration's four required fields are `specLocus` (the path
globs a `per` cite may point into), `fence` (build's `writablePaths`, and per
plan slice what that slice may write beyond the package's own plan
artifacts), `runner` (a factory for the test runner the judge drives —
`vitestRunner()` and `scriptRunner()` both ship in the package; cargo, dotnet
or a tool neither one reaches is your own `RunnerFactory` over `Runner`'s
operations, which is adoption's largest single piece and is priced under
*What adoption costs* below), and `slices` (`enabled`, which plan slices
run, and `sweep`, the two inputs that slice reads — `domain`, the path globs
it draws a frontier over, and `posturePages`, the pages whose sections it
applies, which a `per` cite may point into whether or not `specLocus` covers
them; required exactly while `plan-sweep` is enabled, and refused where
it is not, since nothing would read it).
Optional: `channelPaths`, `scopeWritesToEntry` (off by default, and the
package takes no side), `resolver`, `handoff` per phase,
`gates` per phase (each gate a `kind`, a `when`, and what that kind reads —
a `registry` gate the `name` of one the package's own registry ships, a
`shell` gate its `command`, a `script` gate the `path` of a script you
commit, and either command kind an optional `read` over what its command
wrote — see *What a declared command gate's reader answers* below),
`shell` (the shell every command line the
declaration carries runs under — a `shell` or `script` gate's, `setup`'s
restore — `sh` where the declaration is silent), `agents` (per phase, and
each of its six subfields optional: `model`, the model that phase's tick
runs under, absent leaving the binary's own; `extraArgs`, arguments appended
to that tick's argv; `contextWindow`, how many tokens that model holds — a
provider fact nothing can look up, forwarded as the adapter's `budget` with
no cadence and no thresholds, so the tick is handed its own room after every
tool call, and absent registers no budget hook at all; `plugins`, the plugin
ids that tick may load, which is the whole set it loads — absent names none,
and a plugin your repository enables for its own sessions runs in no tick
until you list it here; `inheritUserMcp`,
whether the tick loads your own MCP configuration beside the one the chain
hands it; and `inheritUserSettings`, whether it loads your own Claude Code
settings, instructions, rules and hooks beside the repository's, memory the
agent binary finds by walking the worktree's ancestors included — both off
where the declaration is silent. Each is the `claudeCode`
option of the same name, which §4 below spells in full; a phase naming none
takes the package's default agent. Whatever a phase declares, every plan
slice's agent also carries one hook the package arms without being asked: a
post-write check that re-reads the pending queue after a write under it and
hands the writing turn the queue's own refusal, so an entry past a cap is
repaired in the turn that wrote it rather than at the commit the schema gate
reverts. It decodes through the chain's own extension, your added entry
fields included, and what it costs is one chain load per write under the
queue; a slice's other file writes cost the process that reads the path and
stops),
`maxEntryDepth` (how deep a chain of `parent` links the queue may carry,
passed through to `Chain.maxEntryDepth` and read by the package on its own
account — the schema block every plan prompt renders states this cap, and the
queue parses behind the package's own gates refuse past it, so the bound a
producer is shown is the bound it is refused by; a positive integer, and
absent leaves the parse's default of four),
`supervisor` (the engine's policy passed through whole), `setup` (the
`directories` to install and the `restore` command that installs them, run in
every provisioned worktree; `serialize`, set where that restore's shared
cache is not safe to warm from several worktrees at once, which runs it one
worktree at a time across a fanout wave while the wave's other provisioning
stays parallel; declare nothing and every tree the package provisions — each
build worktree, each plan slice's, and the base checkout your runner judges
at — takes the engine's own lockfile-aware install at its root, so a
repository committing no lockfile that installer reads while declaring no
`setup` is refused at chain load, naming both fixes, rather than failing once
per tree; a `setup` naming `directories` and no `restore` takes that same
install in each of them, so it meets the same probe at load over every
declared directory resolved against your checkout — one carrying no lockfile
that installer reads, or one your repository does not carry at all, named
with the lockfiles it was owed — and `flume-harness init` asks that same
question of the
repository it is adopting into, before it writes anything, so a tree the
shipped installer cannot read is told at adoption that `setup` is what the
declaration owes rather than meeting the refusal at its first chain load; the
skeleton is the same either way, since nothing can guess the restore a cargo,
dotnet or yarn tree wants and a commented row would not load), `slots`
(prompt text — `autonomy`, a dial; `domain`, context; never a directive),
`capabilities` (the environment facts this repository asserts, passed through
whole to `Chain.capabilities`, so a `requiresCapability` entry naming one the
declaration does not assert stays unpickable; absent asserts none), and `ci`
(the CI lanes the inbox slice reads as findings sources beside the records —
each a `workflow` file, a `job` name, the lane `name` its findings carry, and
optionally `titles`: a pattern or a function over the failing job's log
answering the titles that log states, which the slice stamps beside the run
so a red that persists unchanged stops re-waking it; a lane declaring none
wakes the slice once per failing run. Those lane names are also the set a
queue entry's `laneTests[]` may name: such a line is owed to its lane until
that lane's own run reports the title green, so a lane this field never
carried is refused at the pending gate, and a declaration with no `ci` can
file no `laneTests[]` line at all), and `friction` (the state-root-relative
directory naming the engine's friction channel, passed through whole to
`Chain.friction`; declared here rather than left to the engine because it is
a findings source — the inbox slice reads its files as it reads the inbox,
one record per file, and routes and removes each the same way), and
`worktreesBase` (a function of the roots the engine resolved, answering the
absolute directory this repository's worktrees are planted under, passed
through whole to `Chain.worktreesBase` and evaluated once per chain load; a
function rather than a path because placement is machine-local and the
declaration is committed. Absent leaves the engine's `<stateRoot>/worktrees`,
and an operator's `FLUME_WORKTREES_DIR` outranks a declared base either way).

It is a TypeScript module rather than JSON because some of those fields are
values with behavior rather than data — `runner`, `resolver`, `handoff` and
`worktreesBase`, and a lane's `titles` inside `ci`. An unknown field, or a
required one missing, refuses the chain load naming the field and the valid
set. Nothing in it names an
engine artifact path, a verdict field, or a prior-attempt mode: those are the
engine's to report and the package's to read.

#### What a declared command gate's child reads

A `shell` or `script` gate in `gates` runs in the gate's own tree through the
shell the declaration names — `shell`, which is `sh` where the declaration is
silent — with the engine's gate facts already in its environment, so the
command reads what the tick knows instead of rebuilding it from git:

| Variable | What it carries |
| --- | --- |
| `FLUME_COMMIT_SHA` | The commit under inspection — the tip of the gated span. |
| `FLUME_BASE_SHA` | The sha the span started from: the tree as the tick saw it when it branched. |
| `FLUME_LANDED_ON_SHA` | Under `afterMerge`, the trunk tip this span landed onto. **Unset under `afterCommit`**, where no trunk is involved. |
| `FLUME_STATE_ROOT` | The absolute state root — where the queue, the plan state and the records live. |
| `FLUME_STATE_ROOT_REL` | That root's repo-relative offset, forward-slashed for git. Unset when the state root is relocated outside the repository. |
| `FLUME_TOUCHED_PATHS` | The span's changed paths, one per line, repo-relative and forward-slashed; empty when the span touched nothing. |

One path per line means a command can read the span's footprint with `while
read`, and it means one shape the variable cannot carry: a tracked path with a
newline in its name. An environment value cannot carry a NUL, so there is no
second encoding to reach for — a span that touched such a path **fails the
gate**, naming the path, rather than handing the command two paths the span
never touched.

A gate that measures trunk before and after one entry — a count that may not
grow, a file that may not reappear — reads `FLUME_LANDED_ON_SHA` for its
*before*. `HEAD^` is right only while a span lands as one commit, and a
fanout entry's may be several; `FLUME_BASE_SHA` is what the tick *saw*, which
every sibling in a wave shares.

Name the `shell` your commands are written for. It is every command line the
declaration carries, not the gates alone: `setup`'s restore runs under it
too, in the same `-c` form. `sh` is the default because a POSIX host resolves
it and the commands most consumers write are POSIX; which shells a win32 host
resolves depends on what put them on PATH, so a consumer whose gates run
there declares the one it installed — `bash`, or an absolute path to it. The
declared shell is probed once at chain load, and a shell this host will not
run refuses the load naming the line that declared a command for it, rather
than reporting itself as that gate failing on the tick that first reached it
— or as every worktree in a wave failing to provision. The probe asks the
shell to answer a line, not merely to resolve: a name that resolves to
something exiting 0 over any argv refuses the load too, since every command
the declaration carries would otherwise run under it as a green that ran
nothing.

#### What a declared command gate's reader answers

An exit status is one bit, and a command that found something usually knows
more: which files it was about, that it had nothing to check, that the tree
was already broken before this entry touched it. A `shell` or `script` gate
declares a `read` to say so — a function in the declaration, beside `runner`,
`resolver` and a lane's `titles`:

```ts
gates: {
  build: [
    {
      kind: "script",
      path: "scripts/check-contracts.sh",
      when: "afterCommit",
      read: ({ stdout }) => {
        const report = JSON.parse(stdout) as { ran: boolean; drifted: string[] };
        if (!report.ran) {
          return {
            ok: true,
            message: "no contract in the span",
            skipped: "no contract file among the touched paths",
          };
        }
        return report.drifted.length === 0
          ? { ok: true, message: "contracts agree" }
          : {
              ok: false,
              message: `${report.drifted.length} contract(s) drifted`,
              verdict: "contract-drift",
              failingFiles: report.drifted,
            };
      },
    },
  ],
},
```

The reader is handed the run: `stdout` and `stderr` apart rather than folded
together, the `status` the command exited with, and the `cwd` it ran in. What
it returns is the gate's result whole — `ok`, the `message`, and whichever of
`verdict`, `failingFiles`, `skipped` and `blamesSpan` it states, each read by
the engine exactly as it reads that field from any other gate. `details`
falls back to what the command wrote where the
reader states none, since the tree the command ran in is gone by the time
anyone reads the verdict.

Declare no reader and the gate reports its exit status alone: non-zero fails,
and the captured output rides as `details`. That is the same mechanism over
no reader rather than a second kind of gate — nothing to opt out of, and
nothing to declare until a command has more to say than its status.

A command that never reached an exit status — a spawn that failed, a signal,
output past `maxBuffer` — fails the gate without its reader being asked, and
the message says so. A reader handed a document that was never written would
rule an un-run command clean.

#### A fence that varies per checkout

`declaration.ts` is one committed file and `fence` is data inside it, so every
checkout of the repository is held to the same fence. An operator running
several efforts at once gives each one a checkout of its own (`spec/jobs.md`,
*The checkout is the unit of isolation*), and may want each effort's
`fence.build` narrowed to the paths that effort is allowed to touch — a value
that is machine-local by nature and has no business in a commit.

The declaration is a TypeScript module rather than JSON, so a field may be a
value it computed at load. Read the narrowing out of a gitignored sidecar
beside the declaration, once, as the module imports:

```ts
// .flume/declaration.ts — the fence this checkout is held to.
import { readFileSync } from "node:fs";

import { vitestRunner, type DeclarationInput } from "@dtmd/flume/harness";

/** Gitignored, per checkout: `{ "fence": ["src/parser/**", "tests/parser/**"] }`. */
const SIDECAR = new URL("./effort.json", import.meta.url);

function effortFence(): string[] {
  let text: string;
  try {
    text = readFileSync(SIDECAR, "utf8");
  } catch (cause) {
    throw new Error(`no effort sidecar at ${SIDECAR.pathname}`, { cause });
  }
  const declared = (JSON.parse(text) as { fence?: unknown }).fence;
  if (
    !Array.isArray(declared) ||
    declared.length === 0 ||
    declared.some((glob) => typeof glob !== "string")
  ) {
    throw new Error(`${SIDECAR.pathname} carries no \`fence\` array of globs`);
  }
  return declared as string[];
}

export const declaration: DeclarationInput = {
  specLocus: ["spec/**"],
  fence: { build: effortFence() },
  runner: vitestRunner(),
  slices: { enabled: ["plan-derive"] },
};
```

What that shape is answering for:

- **The ignore line is yours.** The runtime ensures ignores for the layout it
  owns and nothing more (`spec/jobs.md`, "Runtime ignores"); a
  chain-convention file under the state root is its chain's to ignore. The
  merge is append-only and preserves hand-authored lines, so the entry
  survives every later sweep of that file.
- **Absent or malformed refuses the load.** A throw while the declaration
  imports is a chain that never resolved: the tick exits 69 (mount-dead),
  `flume loop` fail-fasts on it instead of burning its remaining ticks, and
  `flume check` says the same thing without spending an agent. That refusal is
  the whole reason the read is safe — the fallback it replaces would silently
  *widen* the fence on a checkout whose sidecar went missing
  (`.claude/rules/engineering.md`, *Loud or nothing*).
- **It is a file rather than an environment variable.** Every process that
  loads the chain in that checkout reads the same bytes, so the fence a tick
  renders into its `<harness>` block and the fence `flume check` measures the
  queue against are one value. An exported variable says one thing to the
  loop that exported it and nothing at all to a second terminal — the
  evidence a decision rests on has to be on the disk the next tick reads
  (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
- **A narrowed fence narrows the queue with it.** The package's pending gate
  pre-checks every queued entry's declared `files` against build's fence, in
  that checkout's own state root — so an entry naming paths outside this
  effort's fence refuses the plan slice's gate rather than reaching build.
  With one queue per checkout that is the intent, but the sidecar still has to
  admit every path the entries in that checkout carry.
- **Keep the chain module out of a fence that also wires `chain-load`.** That
  registry gate re-loads the just-committed chain *inside the tick's worktree*
  to prove a self-edit still loads, and a gitignored file does not exist in a
  fresh checkout — so with both wired, every commit that touches `chain.ts`
  reverts on the missing sidecar rather than on anything the commit did. A
  per-checkout fence and a self-modifying chain do not compose.
- **Per-*entry* narrowing is already a declared field.** `scopeWritesToEntry`
  holds a fanout tick to its assigned entry's own files. Reach for a sidecar
  only when the variation is the checkout's rather than the entry's.

**If your repository is the second one to want this, file the surface rather
than copying the block.** The shape to ask for is `fence` in function form —
`(paths) => ({ build: [...] })` over the roots the engine resolved, evaluated
once per chain load, which is the shape and the evaluation point
`worktreesBase` already has on this declaration. What it buys over the recipe
above is where the value is keyed from: the roots the engine resolved rather
than wherever the chain module happens to live, so the sidecar can sit beside
the state root or the repo root — `FLUME_DIR` and `FLUME_CONFIG_DIR` move
those independently — and a bad value refuses at the field the way a bad
`worktreesBase` does rather than as an import that threw. File it against the
declaration and not the engine: a hand-authored chain already computes
`writablePaths` from `api.paths` in its factory, so the surface that is
missing is the package's. A block like the one above appearing unchanged in a
second consumer's declaration is the evidence that files it
(`.claude/rules/engine-boundary.md`, *Surface, not prescription*).

### What adoption costs

A consumer enables or disables slices; it does not re-author them, and there
is no seam for a phase, prompt or judge of its own — what it wants to change,
it declares. It never copies a prompt, a slice, or a judge from another
consumer. The package also narrows exactly one engine configuration: it
requires the state root to resolve inside the repository and refuses a
relocated root at chain load, because every mechanic it wires addresses a path
some commit holds.

**The runner is the largest single piece**, and the only one whose size
depends on your stack rather than on the package. Two stacks pay a
declaration and nothing further. A vitest suite declares
`runner: vitestRunner()`. A consumer whose proof is a validator it can run as
one command declares `runner: scriptRunner({ command })`: the package runs
that command once per operation in the tree under judgment with the named
lines as its arguments, and reads its report off stdout. Exit status is not
the verdict; the report is. Undeclared, the reader takes one verdict line per
name — the name, whether a passing check carried it and the file that did,
or, for a check that ran under the name and failed, that check's file and how
it failed, which is reported as a failure of the run rather than as a line
nothing carried; what such a line looks like is on `scriptRunner`'s own hover
text, which is where it is spelled. A validator that already writes one
document declares `read` beside the command — a function over the whole of
that stdout, answering the names it was handed and stating the run's failures
— and ships no wrapper script for the package to run instead. Either way the answers are reconciled against the
requested names: one missing, one twice, or one nobody asked about is refused
rather than read as a name nothing carried.

Anything else — cargo, dotnet, a tool that answers to no such command —
authors a `RunnerFactory`: `(ctx) => Runner`, called once at chain load, over
the operations below. The work is not the signatures, it is what they return.

- `run` reports structured results and never an exit code: a passed count for
  the judge's vacuity check, per requested line whether one passing test
  carried it and in which files, and per failure the file it was attributed to
  and whether the run got as far as a case in that file. The judge rules the
  base-run refusals off that last fact rather than off the absence of a test
  name, which a collection error and a failure answering no requested name
  spell the same way; a tool that cannot tell the two apart says the file
  collected.
  A tool that cannot name tests and attribute failures machine-readably needs
  an adapter written before it can be declared at all — and where that adapter
  can be one command plus a function over what it prints, `scriptRunner()` is
  it, already written.
- `runAtBase` lays the working-tree bytes of the judged files over a detached
  checkout of a base sha and runs the same names there — a provisioned
  checkout, and in a compiled language a build, per judged entry. That
  recurring cost is usually the deciding one.
- `lanes` is declared rather than discovered — each lane's name, and which one
  the two operations above run. A lane says nothing about what it holds.
- `coverage` is where what a lane holds comes from: your tool's own answer for
  the scope you declared, reported as the files no judged run reaches, and
  those become plan's authorship hints. A tool with no listing operation
  reports that no coverage is known, with the reason, and plan is told exactly
  that — the one thing it must not be handed is an empty set, which reads as
  "every file is reachable". It is synchronous, because the hint that reads it
  is rendered inside a synchronous `promptArgs` hook.

**A factory that resolved options states them.** The runner is a rail, so a
rails comparison reads it between the declaration a tick ran under and the
one that tick committed — and it reads a declared function as its source
text. That is the whole of a `(ctx) => Runner` typed out by hand. It is not
the whole of one a factory returned: the closure your factory hands back is a
single expression in your factory's module, identical however the factory was
called. Two configurations of it — a different running lane, a narrower
suite, another command answering for the proof — therefore read as the same
declared runner, and the rails gate passes a build tick that moved which lane
the judge runs. So return what `statesConfiguration` hands back, handing it
the closure and the options your factory resolved, under the names you
declared them as; the comparison then reads those options beside the source.
What a statement may carry is what that fold reads back — `RailStatement`:
primitives, patterns, functions, lists and records of those. Nothing whose
reading another value's shares: a map, a date, or an instance keeping its
data behind accessors is refused at the call rather than folded to the empty
reading every one of them shares. A factory that declines to state is read by
its source and nothing beside it, which is a complete reading of a hand-typed
rail and a partial one of a factory's — everything that factory closed over
sits outside what the rails judge, and a tick is free to move it.

`Runner`, `RunnerFactory`, `RunnerContext`, `RunResult`, `NamedResult`,
`TestFailure`, `Lane` and `LaneCoverage` are exported from
`@dtmd/flume/harness`, as are `statesConfiguration` and the `RailStatement`
bound on what it takes, and
`vitestRunner()` and `scriptRunner()` are two working implementations of
`Runner` to read against — one over a tool's report, one over a command's
stdout, whose `ScriptReader`, `ScriptReport` and `ScriptVerdicts` are
exported beside them.
`runner` is a required field, so there is no adopting now and porting the
runner later.

So the shape is fixed: a plan → build derivation pipeline over a
pending queue, with citation discipline and a named-lines judge.

**Read the rest of this page when that shape isn't yours** — a different
workflow, a single phase, a different queue, a chain embedded in something
larger. `examples/backlog-groomer-chain.ts` is exactly that case, and the
engine underneath is the same engine either way.

### Records: one file each

A finding for plan and a note from a build tick are **records**, and the
package owns three things about them: where they live, how they open, and
what they may weigh. The `PROTOCOL.md` that `flume-harness init` writes cites
this section for those three and states the project-side conventions itself.

A record is one file, never a section appended to a shared document. Git
merges by line position, so two ticks appending to one document conflict
whatever the syntax and two ticks creating two files never do — which is why
these are paths at all. All of them sit under the state root:

| Record | Path | Written by |
| ------ | ---- | ---------- |
| Inbox finding | `inbox/<name>.md` | whoever observes something in the field |
| Build note | `plan/notes/<TAG>.md` | the build tick assigned that entry |
| Build park | `plan/notes/parked/<TAG>.md` | a build tick that cannot ship the entry |
| Build continuation | `plan/notes/continuing/<TAG>.md` | a build tick that put the rest down |
| Open question | `plan/questions/<slug>.md` | any session |

**Presence is state, location is kind, content is for the reader.** No slice
derives a state from a word — not a status read out of a heading, not a park
read out of a commit's path list. A park and an observation are the same note
in two directories, and the directory is what says which: a commit carrying a
note under `parked/` keeps its entry in the queue whatever else that commit
touched. A continuation is not a record the drain takes at all — it is build's
channel to its own next tick on one entry, so no plan tick reads it and the
commit that completes the entry removes it.

A written record opens with a title line: `# <title>`, then what was observed,
where, and why it matters. The records gate holds that, plus the two rules
that protect the tree rather than the prose — a build tick touches only a note
its own tag names, and a plan slice drains records rather than writing one.

The cap is `RECORD_MAX_BYTES` (2,000) and it is the package's value, not a
declaration knob: a consumer free to raise it would be free to turn the record
channel back into the design document the cap exists to refuse. Measured in
**bytes**, so an em-dash costs three. **The drain reports an overrun; no gate
reverts one** — an over-cap record ships with the commit that wrote it, and
the plan tick that drains it names the overrun in its commit body, where a
shape rule on a prose channel belongs.

## Where the chain lives

The harness re-resolves `.flume/chain.ts` (relative to your repo root) at
the start of every tick — disk is truth, so a tick that rewrites the chain
is governed by the new chain on the next tick. The reload mechanism is a
process boundary: `flume loop` is a supervisor that spawns one `flume tick`
child process per iteration, and each child loads the chain exactly once at
its start. There is no in-process memoization or cache-bust — one
`tsImport` of `chain.ts` per tick, a cost dominated by orders of magnitude
by the tick's own agent invocation.

**A gate is a declaration read at that start and a command run inside a
worktree**, so both halves are fixed the moment a tick begins: the chain the
child loaded, and the tree its worktrees were branched from. Whatever a gate's
command reads — a test module, a config, a script — it reads from that base.
So a gate fixed on trunk mid-run does not reach a tick already provisioned; it
reaches the next one. The supervisor's own accounting is built around that:
a quarantine a gate placed expires as soon as trunk moves past the tick that
placed it (§9), because the tree that gate ruled over no longer exists.

**Default-export a factory** — `(api) => ({ chain })`, where `api` carries
every engine value your chain composes with (gates, agent constructors,
schema helpers) plus `api.paths` — the runtime's own resolved
`{ repoRoot, configDir, flumeDir }`, absolute, by reference, and beside them
`stateRootRel`, the state root's offset from the repo root in git's alphabet
(`undefined` when the root is relocated outside the repo). That last one is
what a fence glob or a pathspec under the state root is built from, so a
`writablePaths` entry never has to spell `.flume/`. The resolver
refuses a default export that is not a
function, and refuses a factory that returns no `chain` with a `phases[]`
array. A host that cannot load the module as ESM at all is refused ahead of
either check, with `CjsContextLoadError` naming the fix — `"type": "module"`
in the `package.json` nearest the chain — rather than relaying tsx's own
parse, resolution or transform failure as a stack trace. Take engine values
from the parameter; your only engine `import` is `import type`, which is
erased at runtime.

That shape is what makes a second engine copy unreachable rather than
merely unlikely. A chain that imported engine *values* would resolve them
by walk-up from its own directory — so whenever the running engine was not
the copy that walk-up found, the process would hold two: one driving the
dispatcher, one building your phases, with `instanceof` and module state
split across them at equal versions and nothing reporting it. A factory has
nothing to resolve.

An `agent` or `forkResolver` override rides the factory's return
(`{ chain, agent, forkResolver }`), not a named module export — a named
export cannot receive the API. Prompts referenced by `Phase.promptPath`
resolve relative to `.flume/`.

```
.flume/
  chain.ts
  prompts/
    plan.md
    build.md
  plan/
    pending/
      <tag>.json
    state.md
    open-questions.md
```

**Harness-managed state:** the runtime spells the names of its own state
dirs and files itself, so you neither author nor move them — the set is
`spec/jobs.md`, "Runtime ignores", which owns it and grows without asking
your chain. Two neighbours that set doesn't carry: `plan/pending/` is
the default the runtime places, and `Chain.pendingDir` moves it;
`sessions/` is a chain's own artifact (`withSessionCapture`), placed by the
chain that captures it — the runtime never puts a directory there. Per-run
artifacts your chain writes are yours to place: root them at
`api.paths.flumeDir` and the one-`rm` teardown covers them too.

**One chain governs a checkout.** The two roots move independently:
`FLUME_DIR` relocates the mutable state root, `FLUME_CONFIG_DIR` relocates
the chain and prompts dir, and relocating state never changes which chain
loads. `promptPath` always joins `configDir`, which is always the directory
the chain actually lives in. See the README's "Chain residency" section for
the full contract.

What moves independently is the *pair of roots*, not the number of state
roots a checkout carries: one checkout resolves one state root. Relocating
state while the bay holds only your chain is the ordinary split and composes.
Pointing `FLUME_DIR` at a second root in a checkout whose bay already carries
runtime state — a standing baton flag, a worktree base with a worktree under
it, a verdict log — is refused where the roots resolve, exit 2, naming both
roots and the checkout, before anything is provisioned. A runtime name that
holds nothing is not that state: a read-only `flume status` leaves an empty
`awake/` in the default root, and the relocation still composes over it. Two efforts at once are two checkouts (`git worktree add`), not
two roots under one: both roots would key their work by the same tip, the same
tip claim and the same branch names, so the second separates nothing and
collides several steps on inside git.

## 1. Declaring a Phase

A `Phase` is plain data the dispatcher interprets. No per-phase imperative
code path; the harness owns the tick lifecycle and reads the fields you
set. The full interface lives in `src/Phase.ts`; every field it declares is
below, in declaration order. A field whose role opens with *Optional* may be
omitted; the rest are required.

| Field           | Role                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `name`          | Stable id. Matches the awake-flag file `.flume/awake/<name>`.                                                                     |
| `description`   | One-line description shown in `flume status`.                                                                                     |
| `promptPath`    | Prompt file path, relative to `.flume/`.                                                                                          |
| `concurrency`   | `"singleton"` or `"fanout"` — see §3.                                                                                             |
| `agent`         | Optional per-phase `Agent` override; resolution `phase.agent ?? chainModule.agent ?? dispatcher default`. See §4.                  |
| `writablePaths` | Globs the agent's commit must stay inside. Outside-of-glob writes revert the commit.                                              |
| `entryChannelPaths` | Optional globs always writable on an entry-scoped fanout tick, whatever the assigned entry declared — the cross-tick channel (a build phase reporting into `.flume/plan/open-questions.md`). Only consulted when `scopeWritesToEntry` is `true`, and declaring it without that flag is refused at chain load. Default `[]`. |
| `scopeWritesToEntry` | Optional opt-in narrowing a fanout tick's write allowance to the entry's and its steps' `files` ∪ `entryChannelPaths`, with `writablePaths` as the outer ceiling both checks clear. Undeclared, the fence is `writablePaths` alone, byte-identical to a singleton tick's. Only a tick carrying an assigned entry narrows, so declaring it on a `singleton` phase is refused at chain load — what the refusal reads is presence, `false` included. See the `<harness>` block in §5. |
| `gates`         | Validation steps the harness runs post-commit. See §2.                                                                            |
| `promptArgs`    | Optional builder for the `{{KEY}}` substitution map. Receives the per-tick `TickContext`.                                          |
| `promptDataKeys` | Optional `promptArgs` keys whose values are **data** — content this phase did not author and is only showing the agent: a cited spec section, a queue entry, a diff. The renderer runs no inline-exec span that reads a byte of a named key's value — whichever side of the span the prompt file supplied — so quoted span grammar reaches the agent byte for byte, without running and without refusing the tick. Every undeclared key passes through. See §5. |
| `handoff`       | Returns sibling phases to wake based on the tick's `TickResult`.                                                                  |
| `shouldRun`     | Optional predicate consulted before the agent is invoked. Returning `false` declines the tick — see below.                       |
| `shouldRefill`  | Optional predicate consulted at every refill read of a `fanout` wave, after the engine's own closures and before an entry is selected. Returning `false` closes this wave's refills: nothing more is pulled, the entries in flight finish and merge, and the run goes on. Reads the span trunk gained while the wave ran off `RefillContext`. Declared on a `singleton` phase it is refused at chain load. See §3. |
| `shipped`       | Optional predicate naming which tags a fanout entry's landed, fully gated span retires — the entry's own and its steps'. Reads the facts on `ShipContext`; an empty list keeps the commit on trunk and the whole entry in the queue. Undeclared ships the entry and every step. Only a wave classifies an entry's span, so declared on a `singleton` phase it is refused at chain load. See below. |
| `setupWorktree` | Optional hook to provision a fresh worktree's gitignored deps the gates need — runs `pnpm install`, copies `.env`. May return `{ extraEnv }`. Fires under either concurrency. See §3. |
| `teardownWorktree` | Optional hook, `setupWorktree`'s cleanup mirror — best-effort, runs before the worktree is removed. Fires under either concurrency. See §3. |

**The two write-scoping rows are one decision.** A phase that narrows to its
assigned entry and still legitimately writes a shared file declares
`scopeWritesToEntry` *with* `entryChannelPaths` — the flag alone fences a
fanout tick to `entry.files`, and a path no entry names (a note back to the
producer, a shared registry the work has to touch) reverts the commit instead
of the work being refused. The channel is where those paths go, so `files`
stays the partition's honest prediction rather than becoming a defensive
permission. Declaring the channel without the flag is refused at chain load.
The package's own harness declaration wires the pair from one input:
`channelPaths` reaches `entryChannelPaths` only when `scopeWritesToEntry` is
set, with the build phase's note globs unioned in.

Both sides of the trade are measured, and the package takes neither:

- **For it.** A downstream 0.19 report counted ten real merge conflicts across
  its runs; **three were on paths outside the shipping entry's `files`**, and a
  fourth was declared by one writer and not the other. The fanout partition's
  disjointness key is the `files` it reads (§3), so an undeclared shared write
  is invisible to it and surfaces as a conflict at merge. Under the flag those
  four fail at the fence, on the tick that wrote them.
- **Against it.** This repo ran with the flag on for a time and turned it off.
  Once one shared path entered substantially every entry, mean first-batch wave
  width fell **from 3.17 to 1.99 at `maxParallel: 4`** — the width the partition
  exists to buy, roughly halved — and every park that fence produced was a
  mispredicted path rather than a refusal of the work: plan cannot know which
  files a move breaks without doing the move. Flume's own build phase declares
  `false` today.

The question the two numbers put to your chain is what your producer can know:
where entries' `files` are a prediction that widens as build discovers what the
work touches, the flag buys parks; where the paths entries share are a known,
enumerable set, they belong on `entryChannelPaths` and the narrowing costs the
wave nothing the partition was not already losing to that shared path.

The `slicePhase` declaration from `examples/plan-build-chain.ts` — that chain's
plan is a ladder of singleton slices sharing one prompt, and this is the one
`Phase` all of them are built from, parameterized by the slice it serves:

```ts
const slicePhase = (slice: PlanSlice): Phase => ({
  name: slice.name,
  description: slice.description,
  promptPath: "prompts/plan.md",
  concurrency: "singleton",
  writablePaths: [
    // `stateRoot` is `api.paths.stateRootRel`, read once at chain load —
    // so a run under a relocated `FLUME_DIR` fences the
    // directory that run actually writes.
    // One entry per file, so the fence is the glob and not the directory.
    `${stateRoot}/plan/pending/*.json`,
    `${stateRoot}/plan/state.md`,
    `${stateRoot}/plan/open-questions.md`,
    // The inbox is drained by deletion, so the fence has to reach it.
    `${stateRoot}/inbox/**`,
  ],
  gates: [pendingGate({ targetFence: build, extension: entryExtension })],
  shouldRun(ctx) {
    // Build hands the baton back on every tick, so most plan wakes land on
    // a queue plan already agrees with — a full invocation that re-derives,
    // concludes nothing changed, and commits nothing. Two facts the
    // dispatcher already computed say otherwise, and both arrive on the
    // TickContext: a standing prior-attempt record (build bailed, or its
    // commit was declined) that only a re-derive reconciles, and a queue
    // with nothing build can pick. Read from the context, never from
    // process.env or a readdir of the engine's prior-attempts directory.
    // The standing record is a reason to be woken, never a reason for a
    // slice to re-wake itself, so it is read here and not in `handoff`.
    const hasStandingAttempt = (ctx.priorAttempts?.size ?? 0) > 0;
    const pickable = (ctx.pickable ?? []).length > 0;
    return (
      (slice.name === DERIVE && hasStandingAttempt) ||
      slice.live({ flumeDir: ctx.flumeDir, pickable })
    );
  },
  promptArgs() {
    return {
      PENDING_SCHEMA: renderSchemaForPrompt(entryExtension),
      SLICE_JOB: slice.job,
    };
  },
  handoff(result) {
    return nextPhase(
      result.flumeDir,
      result.pickableAfter.length > 0,
      result.committed ? undefined : slice.name,
    );
  },
});
```

Things to notice:

- **`writablePaths` is a hard boundary.** The harness diffs each commit and
  reverts on out-of-glob paths. This replaces "You may NOT modify X" rules
  in prompts. A chain asking that same question of a path itself — a gate
  summarizing what a commit touched, a `handoff` reading `showNameOnly` —
  calls `api.matchesAny(path, globs)`, the engine's own `*`/`**` matcher and
  the one the write guard judges by, rather than a second implementation that
  agrees on the easy cases and parts from it at the edges.
- **`handoff` reads the `TickResult`.** Fields: `committed`, `commitSha`
  (the tick's tip contribution — a singleton's own cherry-picked span, or the
  *last* ledger commit a fanout wave landed), `ledgerCommitShas` (fanout only:
  every ledger commit the wave landed, in landing order — a wave writes one
  per pick, so a handoff asking what the whole wave retired reads this rather
  than `commitSha`, which is the last of them),
  `gatedTip` (the trunk sha this tick's last ship left — read under the ship
  lock, once that ship's `afterMerge` gates passed and its bookkeeping landed,
  a fanout ship's ledger commit and a singleton's merged span alike, so a
  handoff that delivers trunk anywhere pushes a tip every gate has judged
  rather than one it inferred from commit subjects; absent on a tick that
  shipped nothing, and on one whose ledger rewrite a foreign tip claim
  stopped, where `tipMoved` says which),
  `gateResults` (the same `ReportedGateResult` rows the verdict persists —
  `details`, `verdict` and `skipped` included, so a handoff keys on the field
  rather than re-reading `message`), `pendingAfter`, `priorAttempts` (the
  prior-attempt store as this tick left it, keyed exactly as
  `TickContext.priorAttempts` is — so "does a standing refusal still need a
  producer" is a lookup rather than a rebuild from this tick's `noCommit` and
  `entries[].mergeOutcome`), `shippedTags`,
  `revertedTags` (entries a
  fanout wave reverted at merge — lets a handoff distinguish merge-thrash
  from a clean wave). Return `[]` to leave nobody awake — the system
  hibernates when no flag files are present.
- **A `Phase` is data, so a ladder of them is a `map`.** Plan-build's plan is two
  slices — `plan-inbox` then `plan-derive` — built from the one declaration
  above and listed in `phases` in dependency order. Each `handoff` returns the
  first slice whose window is non-empty rather than a fixed sibling name, so
  the baton walks the ladder and falls through to `build` when no plan job is
  live.
- **`promptArgs` returns strings only.** Pre-stringify JSON yourself.

A fanout phase's `promptArgs` reads the `assignedEntry` for the tick:

```ts
promptArgs(ctx) {
  if (!ctx.assignedEntry) throw new Error("build requires assignedEntry");
  return {
    ENTRY_JSON: JSON.stringify(ctx.assignedEntry, null, 2),
    TAG: ctx.assignedEntry.tag,
    PER_PATH: ctx.assignedEntry.per.path,
    PER_SECTION: ctx.assignedEntry.per.section,
  };
}
```

Both `promptArgs` and the `shouldRun` predicate below receive the same
per-tick `TickContext`. It too lives in `src/Phase.ts`; every field it
declares is below, in declaration order.

| Field           | What it carries                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `cwd`           | The path this tick works in — its worktree, with one exception: a singleton `shouldRun` is consulted before provisioning, so its `cwd` is the repo root. A predicate that must resolve paths on both consults uses `flumeDir` instead. |
| `flumeDir`      | The absolute, resolved flume state root — the same path on both consults, and auto-injected as the reserved `{{FLUME_DIR}}` prompt arg, so most prompts need no `promptArgs` boilerplate to reach it. |
| `assignedEntry` | The pending entry this tick was handed. Fanout phases only.                                                                       |
| `assignedSteps` | That entry's steps — every descendant of it in the queue the selection read, the same listing `ShipContext.steps` carries and the write guard scopes the fence from. Fanout phases only; `[]` for an entry no producer decomposed. A `promptArgs` naming the steps a session may finish reads this rather than the ledger directory. |
| `pending`       | The full pending list, for a singleton phase reasoning about queue state.                                                         |
| `pickable`      | The entries the dispatcher would select right now — `blockedBy` resolved, declared forks checked through the chain's `forkResolver`, capabilities checked, this run's quarantine drop applied. A fact the dispatcher already computed, carried so a hook reads it instead of rebuilding it. Optional in the type only so a hand-built fixture may omit it; a dispatcher-built context always sets it. |
| `claimed`       | The entries another tick holds a claim on, by tag, as this tick read them off the claims directory before it selected — its own assigned entry never among them, since that claim is staked after the selection. A `promptArgs` renders this so its agent leaves an entry in flight as it stands; nothing re-reads the directory. Optional in the type for the same fixture reason as `pickable`; a dispatcher-built context always carries it, empty when nothing is in flight. See §13. |
| `priorAttempts` | Every persisted prior-attempt record under `<flumeDir>/prior-attempts/`, keyed by keyspace and identity — `entry:<tag slug>` for a fanout record, `phase:<phase name>` for a singleton one, the name spelled exactly as your chain spells it (the file on disk sits at a slugged stem under its keyspace's directory; the map key does not). Optional in the type for the same fixture reason as `pickable`. |
| `stateRootRel`  | The state root's path relative to the primary repo root, in git's own alphabet, or `undefined` when the state root is relocated outside it — the same value `GateContext.stateRootRel` carries. A hook composing a path some commit must hold reads this forward-slashed value straight rather than re-folding one, and cannot derive it from the rest of the context: `cwd` is the tick's worktree and `flumeDir` is not nested under it. Optional for the same fixture reason; a dispatcher-built context always carries the key, where `undefined` means relocated rather than unreported. See §4. |
| `queueParseFailure` | The queue's own parse failure, present only on a tick whose phase can write the queue — a phase that cannot never sees this field, because such a tick is refused before it runs. Present, `pending` is `[]` because nothing resolved rather than because the queue drained, and this field is the only thing telling the two apart: a `promptArgs` renders the errors as the tick's input, since the rewrite it is about to produce is the repair. |

### `shouldRun`: decline a tick before the invocation

The motivating case: a plan phase whose `handoff` already knows how to read
`pendingAfter.some((e) => e.gate.kind === "open")` to decide whether to wake
`build`. Without `shouldRun`, that same "is there pickable work" question
can only be answered *after* spending a full agent invocation — the agent
re-derives the plan, concludes nothing changed, and commits nothing. On one
measured 50-tick run, 14 plan ticks (28%) did exactly that. `shouldRun` lets
the chain answer the question before the invocation, from the same
`TickContext` `promptArgs` sees — every field but `cwd`, below.

`examples/plan-build-chain.ts` ships that predicate on every plan slice, and §1
above quotes the declaration whole. It reads two facts the dispatcher already
computed: `ctx.pickable` — the entries build would select right now, so a
non-empty list means the queue needs no re-derive — and `ctx.priorAttempts`,
the standing records only a re-derive reconciles. Neither is re-derived by
the chain: a predicate reaching for `process.env` or a `readdir` of the
engine's `prior-attempts/` directory is naming a `TickContext` field that
should exist instead.

- **Undeclared is unchanged behavior.** A phase without `shouldRun` always
  runs; a phase whose `shouldRun` returns `true` is byte-identical to one
  declaring none.
- **Returning `false` ends the tick as a declined no-op.** No agent
  invocation, no commit — but `handoff` still runs on the unchanged prior
  result, and the baton sleeps/wakes exactly as it would on any other
  no-commit tick, so the chain can still pass the baton on.
- **What a decline saves depends on the concurrency — and so does `ctx.cwd`.**
  A **singleton** phase is consulted once per tick, ahead of all provisioning
  (the worktree prune, the checkout itself, `setupWorktree`), so `ctx.cwd` is
  the repo root — no worktree exists yet, and declining costs a `rev-parse` and
  the pending read, nothing more. A **fanout** phase is consulted once per
  assigned entry, *inside* that entry's worktree, after the whole wave has
  been provisioned and every `setupWorktree` has finished its dependency
  install; `ctx.cwd` is that worktree, and declining saves the agent
  invocation alone — the worktree is built, skipped, and torn down with the
  wave. So a predicate resolving paths off `ctx.cwd` must not assume a
  worktree on a singleton phase; `ctx.flumeDir` is absolute and the same
  either way.
- **Synchronous, and cheap by contract.** A predicate needing I/O is doing too
  much; that work belongs in the tick it is trying to avoid, not in the gate
  that decides whether to run it.
- **A declined tick is a distinguishable fact**, not a silent no-op — it
  reports its own outcome, separate from a `clean-exit` (the agent ran and
  committed nothing usable) and from hibernation (nothing was awake).

### `shipped`: which tags a landed span retires

Landing on the trunk is not shipping. A commit that only writes a park note —
the conflict recorded, no implementation — passes every check on that path,
and classifying it as shipped would remove a never-built entry from the queue.
Whether a landed commit is finished work or a park note is a question the
engine cannot answer and does not try to: it reports facts on `ShipContext`,
and the predicate answers with the tags that leave the queue.

- **Undeclared means shipped.** A commit that landed on trunk with green gates
  ships the entry and every step of it. That is the whole behavior for a chain
  with no park concept, and it needs no ceremony to get it.
- **The tags it may name are the entry's own and `ctx.steps`'.** A `work`
  entry is what a tick is handed and its steps are the rest of that one
  session's work (`spec/pending.md`, *The queue is a forest*), so both are
  the predicate's to retire. A list naming anything else — some other
  session's tag, or the entry's own tag while a step of it stays — is read as
  a hook the engine could not read, exactly as a throw is: nothing leaves the
  queue, the commit stays on trunk, and the refusal names the tags on
  `shipFailures` and in the `not-shipped` record's `threw`.
- **A partial list ships part of the work.** The steps it names leave the
  queue; the entry stays queued, and the next session on it starts from the
  steps that remain. Such an entry reports `shipped: false` with a `merged`
  `entries[].mergeOutcome` — the pair that tells a partial ship from a
  declined one.
- **An empty list records the entry `not-shipped`.** It stays in the queue,
  the commit stays on trunk, and a `not-shipped` record lands under the
  entry's key for the retrying tick to read (§5 below). The engine holds no vocabulary for *why* — not "park", not
  "channel-only"; those are one chain's words for one chain's workflow. It
  records that the chain said no.
- **Nothing is inferred.** Not from the paths the commit touched, not from the
  agent's output stream. A chain that wants a park concept owns both halves of
  it: the prompt telling its agent how to declare one, and the predicate
  reading that declaration back (`.claude/rules/engine-boundary.md`, *Told,
  not inferred*).
- **Synchronous, like `shouldRun` and `handoff`.** It runs once per merged
  entry, so one cheap synchronous file read is fine and anything heavier is
  not. The
  entry's worktree is still on disk at `ctx.worktreePath` — teardown runs
  after the merge loop — so a chain reading something its own agent wrote
  reads it there, where the tree *is* the commit being classified, rather
  than out of a trunk that by then carries every sibling in the wave.

### Waking a phase, and ending the run, from outside a `handoff`

`handoff`'s return is the ordinary way a tick says who runs next, and a chain
that needs nothing else never reaches past it. Two decisions sit outside that
return, and each has a surface rather than a filename:

- **`api.Baton`** is the awake-flag mechanism itself, constructed over a state
  root. Presence of a phase's flag wakes it on the next tick and absence
  sleeps it, and every wake writes a fresh token, so a wake landing while a
  tick runs survives that tick's own sleep instead of being cleared by a
  writer that never saw it (`spec/loop.md`, *Baton — presence wakes, absence
  hibernates*). What reaches for it is code with no handoff to return — a
  `setupWorktree` that provisioned something a sibling phase must now consume,
  a gate that wants its producer re-run — rather than writing a file under
  `awake/` itself.
- **`api.stopFlagPath(flumeDir)`** is where the graceful-stop flag lives: the
  same path `flume stop` writes, `flume loop` refuses to start over, and the
  supervisor's per-iteration check ends a live run on (`spec/loop.md`,
  *Graceful stop — the stop flag*). A chain that wants the run itself to end
  rather than the baton to move — a `handoff` that saw something it will not
  build past, a gate that will not let the next wave start — plants the flag
  there. Returning `[]` ends the run only because nothing is left awake; the
  flag ends it with work still queued.

## 2. Writing a custom Gate

A `Gate` is a validation step the harness runs after the agent's commit
lands. The shape:

```ts
interface Gate {
  name: string;
  when: "afterCommit" | "afterMerge";
  run(ctx: GateContext): Promise<GateResult>;
  command?: string; // the one command line this gate runs, when it has one
}

interface GateResult {
  ok: boolean;
  message: string; // one-line verdict for dispatcher + agent
  details?: string; // captured output, fed into next tick's prompt as context
  verdict?: string; // your own discriminant for *why* this gate ruled as it did
  skipped?: string; // the judge never ran, and why — `ok` is still the verdict
  failingFiles?: string[]; // paths the runner blamed, when it can name them
  blamesSpan?: false; // this failure is not the gated span's
}
```

`afterCommit` runs on the worktree branch; failure drops the commit and the
entry stays pending. `afterMerge` runs on the **candidate** the tick's span
was cherry-picked onto — a tree of its own at the current trunk tip, which
the trunk fast-forwards to in one move once every gate here is green. Failure
**discards that candidate**, so the trunk never names the commit; under
fanout, the siblings the trunk already fast-forwarded to stay shipped and
that one entry returns to pending.

Both placements are open to both concurrencies. A singleton tick works in
its own worktree and carries its span through a candidate like a wave of
one (§3, *Singleton*), so its `afterMerge` gate runs on a candidate with the
span picked onto it — the same kind of tree a fanout entry's sees, minus the
siblings.

`verdict`, `skipped` and `failingFiles` are **facts about the run, not
engine judgments**: the dispatcher copies them onto the tick verdict and
interprets them no further. `blamesSpan` is the one field below the engine
acts on — and it acts on what you declared, never on what it inferred.

- Set `verdict` when the *reason* your gate ruled as it did is something a
  later tick keys on — `"stale-input"` vs `"assertion-failed"`,
  `"cite-unresolved"` vs `"cite-missing"`. It rides the tick verdict's gate
  row and, on a failure that reverts the commit, the `gate-revert`
  prior-attempt record beside `message`. That's the whole trip: the engine
  never reads it, and nothing downstream copies it further. Without it a
  `shouldRun` ends up re-parsing the prose its own gate wrote.
- Set `skipped` whenever the gate returns `ok: true` **without running its
  judge** — no touched path its runner covers, a runner the chain scopes out
  by design. A bare `ok: true` claims the check was earned; spelling the skip
  is how a green verdict stays non-vacuous. A judge that **ran and found its
  judged set empty** is not that case — a queue it read and found drained, a
  set its own narrowing emptied — so it carries no `skipped`, and the zero is
  stated in `verdict`, which is the field a later tick keys on. The
  package's own gates spell that zero `"judged-set-empty"`.
- Set `failingFiles` (repo-relative, forward-slash) when the runner names the
  files it blamed — a test reporter's JSON, a type-checker's diagnostics. It
  rides the tick verdict's gate row and the `gate-revert` prior-attempt
  record verbatim, and the engine derives nothing from it: your span's edits
  can red a file they never touched — a pin in a test module that reads the
  whole tree — so disjointness from the footprint proves nothing. Attribution
  is yours to declare, below.
- Set `blamesSpan: false` when the failure is **not** the gated span's: your
  suite was already red at the base, a resource the span never touched
  refused. The engine still reverts — a span it cannot judge does not land —
  and still counts the failed tick against the consecutive-failure backstop,
  but it withholds the entry-scoped half of the stage failure: no quarantine
  key on the failure, no blame on the prior-attempt record. Omit it and the
  span is the suspect, which is the ordinary revert. The field takes `false`
  alone: `true` says only what absence already says.
- `command` is the gate's **own command line**, and the harness block shows
  it to the agent beside the gate's name — so a chain asking the agent to
  self-check before committing doesn't restate the command in its prompt from
  a parallel constant. `shellGate` sets it from its `cmd`/`args`, and the
  built-ins composed from it inherit it; a hand-rolled gate with no single
  command line declares none and renders as name alone.

### What's on `ctx`

`GateContext` is the gate's whole input surface. The dispatcher builds one
per invocation; treat it as read-only and confine side effects to disk
inside `cwd`. Nothing on it is optional for a gate's convenience: a field
that can be empty is empty for a reason the gate branches on — a relocated
state root, a stage with no trunk, a singleton tick with no entry — and each
says so below.

**Where the gate is running.**

- `cwd` — the working tree the gate runs in: the tick's ephemeral worktree
  under `afterCommit` (both concurrencies alike — a singleton tick works in
  its own worktree too), the merge's candidate under `afterMerge` — one span's
  own, or the one a batch shares (*Reading a batched merge* below). Never the
  primary checkout, which no stage writes.
- `repoRoot` — the same value as `cwd`, spelled for the composition that
  wants a root rather than a working directory. A gate that needs the trunk
  as the span found it reads `landedOnSha` at `afterMerge` rather than a
  path: no stage's tree holds it.
- `checkoutRoot` — the working-tree root of the **checkout** the tick was
  launched from, which is never the tree above: both stages run in a linked
  worktree of it. Git's per-checkout answers differ between a checkout and
  its worktrees — the common dir they share, the segment each owns alone —
  so anything keyed by those (the entry claims a tick stakes, the branches
  it names) is reached through this field, beside the `flumeDir` that is
  already this checkout's. An object read at a sha is not keyed by a
  checkout and stays on `repoRoot`.
- `flumeDir` — the absolute, resolved state root: how a gate reaches
  state-relative paths (`join(ctx.flumeDir, "prior-attempts")`) without
  hardcoding `.flume/` or reading `process.env`. It is the **primary
  checkout's** state root at both stages, never rebased onto a worktree,
  because runtime state (`awake/`, `prior-attempts/`, `tick-verdicts.jsonl`)
  exists only there. Under `afterCommit` it is therefore *not* nested under
  `repoRoot` — the worktree lives inside it — so never derive a
  repo-relative path from the two.
- `stateRootRel` — the state root's path relative to the primary repo root,
  in git's own alphabet (forward slashes, whatever the host's separator).
  The one value that reads a **tracked** state-root file as the gated commit
  holds it: `git ls-tree <commitSha> -- <stateRootRel>/plan/pending/`. A gate
  that reads such a file off `flumeDir` instead reads the *previous*
  commit's copy under `afterCommit`. The key is always present; its value is
  `undefined` when the state root is relocated outside the repository, and
  that absence is the fact a gate branches on.
- `configDir` — the absolute chain/prompts dir, rebased onto the gate's own
  `cwd` while it resolves inside the repo (a worktree carries the tracked
  layout at the same offset), passed through verbatim when it is relocated
  outside one.
- `pendingDir` — the absolute, resolved queue **directory** (`Chain.pendingDir`).
  Every `<tag>.json` directly under it is an entry. Read it directly:
  re-composing it from `ctx.flumeDir` and literal segments hardcodes a layout
  the chain can move.

**What is being gated.**

- `phaseName` — the phase the gate is running for.
- `commitSha` — the commit under inspection: the tip of the gated span, at
  both stages.
- `touchedPaths` — the span's changed paths (repo-relative, forward-slash),
  the cumulative `baseSha..commitSha` diff computed once per commit and
  shared across every gate the tick runs. Read this rather than shelling out
  `git show --name-only` yourself.
- `baseSha` — the sha the span started from: the worktree's tip when the
  tick branched, the same value the dispatcher cherry-picks from. Set at
  **both** stages. It is how a gate tells an input the tick *ignored* from
  one it *never saw* — `git log <baseSha>..HEAD -- <inputs>` names what
  landed on trunk after the tick branched, and `git show <baseSha>:<path>`
  is the input as the tick read it. Without it a chain rebuilds the base
  from a worktree path convention the engine never promised. A gate that
  needs the *tree* at that sha rather than a file out of it asks the API for
  a detached checkout (`api.git.checkoutAt`), which the engine plants under
  the worktrees base and removes when the gate returns — a differential gate
  never provisions its own.
- `landedOnSha` — under `afterMerge`, the trunk tip the gated span landed
  onto: the lower end of the range `touchedPaths` is diffed over, and the
  trunk as this entry found it before its own commits were carried across.
  It is the right *before* for a per-entry cumulative gate on trunk — one
  measuring a set before and after this entry and refusing growth. `baseSha`
  is what the tick *saw* when it branched and every sibling in a fanout wave
  shares it, so a gate measured against that inherits every sibling's
  landing; `HEAD^` is right only while a span lands as one commit. Absent
  under `afterCommit`, where no trunk is involved and `baseSha` is the whole
  story.
- `assignment` — what the gated span was provisioned for, as one value:
  `.entry`, the pending entry as the wave selected it, and `.steps`, every
  descendant of it in the queue that selection read, in that listing's own
  order. Set at both stages under fanout, absent on a singleton tick, which
  is assigned nothing; `.steps` is `[]` for an entry no producer decomposed.
  The entry is how a chain gate holds a commit to the entry's *own* contract
  — the behaviors its `tests[]` names, an acceptance its extension declares —
  rather than to the phase's uniform bar alone; the engine reads none of those
  fields, and a gate reads them back through the chain's own extension schema.
  The steps are there because the span is one *session's*, and a session's
  footprint is the entry's `files` and its steps' together — the union the
  write guard scopes a fanout tick to, and the same listing `assignedSteps`
  renders to the agent (§1). Both halves arrive or neither does, so a gate
  never rules on an entry whose steps went unreported, and it could not walk
  for them anyway: it is handed one entry and no queue.
- `batch` — set only when one merge carried several spans, and only for a
  gate that declared it reads one
  ([*Reading a batched merge*](#reading-a-batched-merge)). One record per
  span, in the order they were picked, each carrying that span's own
  `assignment`, `commitSha`, `baseSha`, `landedOnSha` and `touchedPaths`.
  Absent everywhere else, which is every merge until a chain raises
  `supervisorPolicy.mergeBatch` (§9).
- `log` — the harness-side output channel. A gate does not write to stdout
  itself.

### Reading a batched merge

A merge normally carries one span, and a gate reads that span's facts off
`ctx` directly. Raise `supervisorPolicy.mergeBatch` (§9) and one merge may
carry several of a wave's finished spans at once — picked in order onto one
candidate and gated once over it, which is a different input, so a gate opts
into it by name:

```ts
const cumulative: Gate = {
  name: "no-new-todos",
  when: "afterMerge",
  batches: true,
  async run(ctx) {
    // `ctx.batch` is the discriminant: absent is the one-span shape.
    const bases = ctx.batch
      ? ctx.batch.map((span) => span.baseSha)
      : [ctx.baseSha];
    // ...measure `ctx.touchedPaths` against each base.
  },
};
```

- **`batches: true` is a claim about `run`, not a request.** A gate that
  declares it is handed the one-span shape whenever the merge carried one
  span, which is every merge on a chain that left `mergeBatch` alone. The
  declaration only says the gate is *able* to read a batch.
- **One undeclared gate holds the whole phase to one span per merge.** The
  width applies where every `afterMerge` gate of the phase declares it, so a
  gate written for one entry fails safe to serial merging instead of reading
  the last pick's facts as the batch's. Adding an ordinary gate to a batching
  phase narrows it back to one, silently as far as correctness goes and
  visibly in how many merges a wave runs.
- **The shell-backed built-ins declare it.** `shellGate` — and `tscGate`,
  `vitestGate` and `eslintGate`, which are that gate under three commands —
  says it reads a batch, because it reads no span fact to misread: the verdict
  is one command's exit code, and the only thing it takes off `ctx` is `cwd`,
  the tree the merge left behind. So a phase whose `afterMerge` gates are
  those builtins reaches the width you declared with nothing further to say.
- **`pendingGate` declares it too**, for a different reason: both facts it
  reads are ones a batch states outright. The queue comes off `ctx.commitSha`,
  which under a batch is the last pick — the tip the gates run over, and so
  the listing every span's edit is already in; the claim check's subject is
  `ctx.touchedPaths`, which under a batch is the union of the spans' own, so
  an entry *any* span touched is refused and named. The `afterMerge` copy the
  claim check wants therefore costs a batching phase nothing.
- **`chainLoadGate` declares it**, on the same ground: `ctx.touchedPaths` is
  the union, so a `chain.ts` *any* span rewrote is loaded rather than only the
  last pick's, and the roots it loads through are the placement's, the same at
  either width. So every built-in you can place at `afterMerge` declares it —
  `writablePathsGate` is the dispatcher's own, per span and `afterCommit`,
  never yours to move — and a phase held to a span per merge is held there by
  a gate of your own.
- **A batch withholds rather than approximates.** `assignment`, `baseSha` and
  `landedOnSha` are absent under a batch — the type says so — because no
  single value of any of them is true of the merge. `commitSha` is the
  batch's last pick and `touchedPaths` is the union of the spans', so a
  path-keyed gate still sees every edit in the tree it is reading.

### Use the built-ins first

```ts
const factory: ChainFactory = (flume) => {
  const { shellGate, tscGate, vitestGate, eslintGate, chainLoadGate, pendingGate } =
    flume;

  // ...
};
```

- `tscGate` — `pnpm tsc --noEmit`.
- `vitestGate` — `pnpm test --run`.
- `eslintGate` — `pnpm lint`. Opt-in.
- Each of those three doubles as its own factory:
  `tscGate({ cmd?, args?, when? })` returns the same check run through a
  different package-manager binary (`{ cmd: "npm", args: ["exec", "--",
  "tsc", "--noEmit"] }`) or placed at the other gate point
  (`{ when: "afterMerge" }`, see *Where to place a gate* below). Used bare
  (`gates: [tscGate]`) each *is* the pnpm-flavored `afterCommit` gate.
- `chainLoadGate` — validates a committed `chain.ts` by calling the same
  load+validate path a tick's own resolution calls, so a phase that rewrites
  its own chain cannot break it silently: a syntax error, a missing default
  export or an absent `phases[]` fails the gate, the revert drops the commit,
  and the loop continues against the last-good chain. Declare it on any phase
  that can write `chain.ts` — it is not attached for you, and it skips as a
  pass on every commit that touched no chain file. It takes no options: a
  plain `Gate`, spread to move its gate point
  (`{ ...chainLoadGate, when: "afterMerge" }`). Declares `batches: true`
  ([*Reading a batched merge*](#reading-a-batched-merge)), so that spread
  holds no batching phase to a span per merge.

  A phase whose own discipline has to read some *other* committed module —
  a declaration a gate holds a commit to, a policy file a phase consumes —
  reaches `api.loadModuleDefault(path, absent)` for it: the same in-process
  TypeScript load, answering that module's default export, raising
  `api.CjsContextLoadError` for a host whose manifest cannot load a module at
  all, and throwing your own `absent` message for a path that is not there.
  It validates nothing — what the module must hold is your schema's to say.
  It reads the file at the path you hand it, so a gate judging a commit
  points it at `ctx.configDir`, which the dispatcher has already rebased onto
  the tree the gate runs in. Beneath a `"type": "module"` manifest a second
  load of one path answers the file as it is on disk now; beneath a
  CJS-context manifest it answers the evaluation the process already took, so
  a gate that must see a commit's bytes reads them at a path this process has
  not loaded — which the rebase onto the gate's own tree already gives it.
- `writablePathsGate` — attached automatically by the dispatcher from each
  phase's `writablePaths`. Don't list manually.
- `pendingGate` — `pendingGate({ targetFence, extension?, fenceWhen?,
  entryRecords?, hint?, when? })`: composed queue validation, a plan-time
  fence pre-check against the target phase, and a claim check over the
  entries another tick holds. Declares `batches: true`
  ([*Reading a batched merge*](#reading-a-batched-merge)), so the merged-tree
  placement holds no batching phase to a span per merge. See below.
- `shellGate` — `shellGate({ name, when, cmd, args, failHint? })`, the escape
  hatch for "run a command, fail on non-zero". `tscGate`, `vitestGate` and
  `eslintGate` are `shellGate` instances, built through one shared
  package-manager factory — which is why each carries a `command` string, and
  why all four declare `batches: true`
  ([*Reading a batched merge*](#reading-a-batched-merge)).
  `chainLoadGate`, `writablePathsGate` and `pendingGate` run their own checks.
  The child's stdin is **ended**, under every one of these and under every
  other command the engine spawns: a tool that falls back to reading stdin
  when its argv gave it nothing to do — a formatter handed an empty file list,
  a git verb handed no path — reads EOF and exits, so the gate gets whatever
  status it chose, where an open pipe would hold the tick with nothing in any
  log. A gate of your own that spawns does the same; nothing is written to
  that stdin, so there is nothing to opt out of.

### `pendingGate`: composed validation + fence pre-check + claim check

`pendingGate` replaces a hand-rolled "does the queue parse" gate
(below) with one that also catches a class of guaranteed-revert bug
before it reaches build: it validates the queue against the composed
core+extension schema (§2), then pre-checks every entry's declared
`files` against `targetFence.writablePaths ∪ targetFence.entryChannelPaths`.
An entry whose declaration can't survive that fence fails **here, at plan
time, naming the offending paths** — instead of shipping through plan and
burning a whole build tick on a commit that was always going to revert.

Third, it runs the **claim check**: an entry a concurrent tick holds a claim
on (§13) must be left byte-identical by the gated commit, or the commit is
refused naming the entry and the pid holding it. The subject is the gated
span's own diff, so an edit and a removal are caught the same way and a
commit that touches no entry file — and none of that entry's declared
records, below — is never judged against the claims at all.

```ts
const build: Phase = {
  name: "build",
  writablePaths: ["src/**", "tests/**"],
  // ...
};

const plan: Phase = {
  name: "plan",
  gates: [pendingGate({ targetFence: build })],
  // ...
};
```

Pass the target `Phase` itself as `targetFence` — not a spread of its
`writablePaths`/`entryChannelPaths` into a fresh array. `pendingGate` reads
those two fields **inside `run()`, on every invocation**, not once at
construction, so it always fence-checks against the target's current
value.

That matters for a declaration-driven chain, where a phase's fence isn't a
static array literal but resolved lazily — e.g. from a per-job
`declaration.json` the chain doesn't read until the phase is actually
used. Combine a getter-backed fence with a `get gates()` accessor on the
phase that calls `pendingGate(...)` so construction itself is deferred:

```ts
const build: Phase = {
  name: "build",
  get writablePaths() {
    return readJobDeclaration().writablePaths; // resolved per job, not at chain load
  },
  // ...
};

const plan: Phase = {
  name: "plan",
  // Deferred: the dispatcher doesn't read `plan.gates` until the tick
  // needs it, well after the whole chain module — including `build` — has
  // finished evaluating. A plain `gates: [pendingGate({ targetFence: build })]`
  // array literal here would call `pendingGate(...)` at module-load time,
  // before `build`'s declaration-driven writablePaths has anything to read.
  get gates() {
    return [pendingGate({ targetFence: build })];
  },
  // ...
};
```

`fenceWhen` narrows which entries the pre-check applies to (default:
every entry) — supply it to exempt park-exempt `gate.kind` values (e.g.
`"parked"`, `"deferred"`) the same way the build fence itself does.

`maxEntryDepth` is the forest's depth cap the parse inside this gate reads
(§10) — pass the same value your chain declares as `Chain.maxEntryDepth`,
for the same reason you pass `extension`: a gate factory holds no chain, and
a gate judging the queue by a cap the dispatcher doesn't use would refuse a
commit the next tick reads happily. Omitted, the gate judges by the default.

`entryRecords` widens the claim check's subject from the entry's ledger file
to **that entry's records** — whatever other per-entry files your chain
keeps, a note, a park, a sidecar. It is a resolver, `(tag, stateRootRel) =>
paths`, answering in git's alphabet (the alphabet a commit's touched paths
arrive in); the engine supplies the tags, the claims walk and the refusal,
and you supply the layout, because the engine has none. Omitted, the claim
check's subject is the ledger file alone.

```ts
pendingGate({
  targetFence: build,
  when: "afterMerge",
  entryRecords: (tag, stateRoot) => [`${stateRoot}/plan/notes/${tag}.md`],
});
```

Wire it on the phases that **drain** those files, not on the phase that
writes them: a worker tick holds the claim on the entry whose note it is
writing, so a claim check armed over its own note homes would refuse the very
commit the claim was staked for.

`hint` appends chain-authored operator guidance verbatim to every violation
message (schema, fence and claim) — the same capability/convention split as
`failHint` on `shellGate`: you supply the text, the engine supplies the
enforcement. Omitted, the messages read exactly as they did before the option
existed.

`when` places the gate, defaulting to `afterCommit`. That default is what the
fence pre-check wants: an off-fence declaration is caught in the producer's
own worktree, where the revert costs a tick and nothing on trunk. The **claim
check** wants `afterMerge`, because a build tick can stake a claim between the
producer's commit and its cherry-pick — a read taken in the worktree answers
about a tree the collision is not in. A chain that wants both attaches two:

```ts
const plan: Phase = {
  name: "plan",
  gates: [
    pendingGate({ targetFence: build }),
    pendingGate({ targetFence: build, when: "afterMerge" }),
  ],
  // ...
};
```

The harness package wires exactly that pair on every plan slice, and the
`afterCommit` one alone on `build` — whose fence admits no entry file, so the
merged-tree placement there would re-parse the whole queue to say nothing. It
declares its own note homes as each entry's `entryRecords` on the slices, and
on `build` never, for the reason above.

The queue this gate validates is `ctx.pendingDir`, the resolved
`Chain.pendingDir` — there is no `pendingDir` option, because the path is
already a fact the dispatcher hands every gate.

### When to write a bespoke Gate

Reach for one when the check needs structured logic (read a file, parse
JSON, summarize N issues) rather than just an exit code. The example
below predates the `pendingGate` builtin above (`spec/pending.md`,
"`pendingGate` — validation and fence pre-check as an opt-in builtin") —
reach for that first; it composes this exact parse check with a fence
pre-check the hand-rolled version doesn't have. Write a bespoke gate when the built-ins
genuinely don't fit:

```ts
const pendingParseGate: Gate = {
  name: "the queue parses",
  when: "afterCommit",
  async run(ctx) {
    const files = await readdir(ctx.pendingDir);
    const r = parsePendingQueue(
      await Promise.all(
        files
          .filter((file) => file.endsWith(".json"))
          .map(async (file) => ({
            file,
            raw: await readFile(join(ctx.pendingDir, file), "utf8"),
          })),
      ),
    );
    if (r.ok)
      return { ok: true, message: `parsed (${r.entries.length} entries)` };
    return {
      ok: false,
      message: `the queue has ${r.errors.length} schema violations`,
      details: r.errors
        .map((e) => `  [${e.file}] ${e.path}: ${e.message}`)
        .join("\n"),
    };
  },
};
```

The shape to internalize:

- **Idempotent and side-effect-free.** No commits, no pushes. Read state,
  report a verdict.
- **`details` is feedback for the agent.** On failure, `message + details`
  are routed into the next tick's prompt as context. Write `details` for
  the agent to read on retry — concrete file paths and line numbers beat
  narration.
- **Respect `ctx.cwd`.** `afterCommit` gates run inside the tick's worktree
  — per-entry under fanout, the phase's own under singleton — not the
  operator's checkout. `ctx.commitSha` is set if you need to
  inspect the commit (`git show`, `git diff`).
- **Read the roots off `ctx`; never re-compose one.** `ctx.pendingDir` is
  the resolved queue, `ctx.flumeDir` the state root, `ctx.configDir` the
  chain/prompts dir — each resolved once per tick by the dispatcher. A gate
  that rebuilds one of them out of literal segments is keeping a second copy
  of a fact the engine already holds, and it goes wrong the moment the chain
  relocates the real one.

Three surfaces keep a queue-reading gate off the engine's own bookkeeping:

- **`api.readGatedQueue(ctx)`** answers what queue the commit the gate is
  attached to holds — the directory in the spelling a message names it by, the
  same directory as a repo-relative pathspec, and every entry file already
  read out of that commit's tree. It is the read `pendingGate` itself runs,
  handed a gate's own context. Which ref to resolve at, which offset the state
  root sits at, what a root relocated outside the repository reads instead,
  and which alphabet each path comes back in are all facts the engine has
  already decided; a gate composing them is one divergence from refusing over
  a queue the gate beside it passed. The files come back `null` for no
  readable queue, which a gate refuses on rather than judging the empty queue
  it is not.
- **`api.parsePendingQueue`** validates a listing against core + whatever your
  `entryExtension` declared (§10). **`api.parsePendingQueueLoose`** is its
  extension-less twin, for a read that wants the core shape and takes no
  position on what a chain declared on top of it.
- **`api.PendingParseFailure`** is what an engine read that refuses over a
  broken queue throws. A gate that catches one branches on the class with
  `instanceof` and reads `path` and `errors` off it — never a regex over the
  message, which is the engine's prose rather than a fact it handed you.

### Where to place a gate: cheap structural at `afterCommit`, expensive at `afterMerge`

The default: **cheap, deterministic structural gates run at `afterCommit`;
expensive correctness gates run at `afterMerge`.** `tscGate` and a
bundle-self-containment check are structural — fast, deterministic, worth
stopping before a commit ever reaches the trunk. A full test suite is
expensive correctness — and under fanout that cost multiplies.

The split is about contention, not preference. A fanout wave runs N
worktrees in parallel and each runs its `afterCommit` gates at the same
time, so an expensive gate is launched N-wide simultaneously: N full test
suites contending for the same cores. Under that load a suite that passes
comfortably in isolation can blow its own timeout — and a timeout is a
gate failure, so the harness reverts a commit that was never broken.
(Observed: a fanout wave where assertions blew vitest's 5 s timeout purely
under CPU contention, reverting three clean commits.)

`afterMerge` gates do not contend. They run one entry at a time, each on
that entry's own candidate, after the wave has merged — the expensive suite
is paid once per entry serially instead of N-at-once, so it gets the
resources it needs and a timeout means a real hang, not contention noise.
And because an `afterMerge` failure discards only the offending entry's
candidate (never the wave), the cost of moving a flaky-under-load gate
there is bounded to the one entry that actually fails.

The tradeoff to weigh is cost, not exposure: nothing a gate here condemns
ever reaches the trunk, but every merge pays for the candidate the gate
runs in — a fresh tree the phase's `setupWorktree` provisions, once per
span. Keep cheap structural gates at `afterCommit`, where the provisioning
is already paid for by the agent's own worktree and a type error is stopped
before the merge stage is entered at all. Split by cost: fast deterministic
checks gate the commit; heavy or timing-sensitive correctness gates gate
the merge.

This is a default, not a law. A suite whose N parallel copies still finish
well inside their timeout can stay at `afterCommit`, where it buys the
pre-merge catch as well. Move it to `afterMerge` once running it N-wide is
itself what makes it flake.

A singleton phase has both placements too, and weighs them on the other
axis: nothing contends with a lone tick, so the question is where the check
wants to stand rather than what it costs. `afterCommit` runs it in the
tick's own worktree — a cold tree the phase's `setupWorktree` just
provisioned — and a failure keeps the commit off the trunk entirely.
`afterMerge` runs it on a candidate with the span applied, which is the only
place a check about the *merged* result can run: a cross-cutting suite that
must see the tick's output alongside whatever else landed on the trunk
while it worked. A failure there keeps the commit off the trunk too — the
candidate is discarded and the trunk stands where it stood.

Moving a builtin costs nothing: `tscGate({ when: "afterMerge" })` is the
same check at the other point. Don't hand-roll a `shellGate` restating the
builtin's own `cmd`/`args` to relocate it — a chain-side copy of a command
the engine already owns goes stale the moment the builtin's does.

### Don't gate the in-worktree build on host-level integration tests

`vitestGate` runs `pnpm test` (= `vitest run`) **inside the tick's own
worktree** — a freshly `pnpm install`'d tree. An `afterCommit` gate's `cwd` is
that ephemeral worktree under both concurrencies (`spec/chain.md`, "What a
gate receives"), so a singleton phase's gate lands in a cold tree exactly as a
fanout entry's does; a wave adds full-suite parallel load on top. Either way
it is the wrong place for tests that spawn real subprocesses (`flume
tick`/`loop` via `tsx`, real `git`) or otherwise need a warm host: their cold
start-up costs are paid on every tick, multiply under N-wide contention, and
can blow the suite's timeout, reverting a commit that was never broken. The
failure is an execution-environment artifact, not a defect in the code under
test.

Split the suite into two lanes instead of raising the timeout (a bigger timeout
masks nothing and leaves the worktree-hostility in place):

- **Fast lane** — unit + fast tests; the default `vitest run`. This is exactly
  what the build's `afterMerge` gate invokes, so it stays fast and worktree-safe.
- **Integration lane** — anything needing real subprocesses or a warm host.
  Mark it with the `*.integration.test.ts` filename convention and **exclude it
  from the default run** in `vitest.config.ts`, so the in-worktree gate never
  runs it. It runs at the **host** (main checkout, warm deps, no worktree) via a
  dedicated `pnpm test:integration` — pre-merge / CI, not the autonomous gate.

```ts
// vitest.config.ts — exclude the integration lane from the default (gate) run
import { configDefaults, defineConfig } from "vitest/config";
export default defineConfig(({ mode }) => {
  const integration = mode === "integration";
  return {
    test: {
      include: integration
        ? ["tests/**/*.integration.test.ts"]
        : ["tests/**/*.test.ts"],
      exclude: integration
        ? [...configDefaults.exclude]
        : [...configDefaults.exclude, "**/*.integration.test.ts"],
    },
  };
});
```

Select the lane with `--mode integration` (`pnpm test:integration`) rather than
an env-var prefix — `VITEST_LANE=integration vitest run` is POSIX-only shell
syntax and fails under `cmd.exe`/PowerShell.

Integration coverage is **preserved, relocated** — not dropped. The
process-boundary guarantees still run, at the host where they are fast and
reliable. (A vitest workspace/projects split is an equivalent mechanism; the
boundary is what matters, not the vitest knob.)

### Anti-pattern: gate on the safety property, not on byte-equality of a generated artifact

A gate must assert the property you actually care about — not byte-identity
of a derived artifact against a checked-in copy.

Worked example: a bundle-freshness gate, since retired. The intent was
reasonable — "the committed bundle is in sync with source." The
implementation was not: it rebuilt the bundle and asserted byte-equality
against the checked-in `dist/`. It reverted a string of clean commits. The
cause: pnpm's virtual-store hashes leaked into esbuild's output, producing
~257 pure-reorder / hash-churn lines that changed the bytes without changing
a single runtime behavior. The property that actually mattered — _the bundle
is self-contained; no import escapes it_ — lived in a different gate beside
it, which inspected that invariant directly and did not churn.

The lesson generalizes. Generated artifacts carry non-semantic entropy:
content hashes, declaration order, timestamps, embedded toolchain-version
strings. Byte-equality conflates _changed_ with _broke_, so the gate fails
on entropy and reverts work that was correct.

How to apply: before writing a gate over a generated file, ask "what would
a _bad_ version of this file actually do wrong?" and assert exactly that —
does it resolve, does it parse, does it satisfy its contract tests, does
any import escape it. If you cannot name the failure a byte-diff would
catch, the gate is testing your toolchain's determinism, not your code —
don't write it.

## 3. Choosing concurrency

The choice is structural — it follows from what the phase outputs.

### Singleton

Pick `"singleton"` when the phase derives a shared artifact that can't
admit concurrent edits — plan derives the whole queue from disk.
Two parallel ticks would step on each other.

A singleton tick runs in its own worktree too — branch
`flume/<checkout>/<phase>`, a wave of one — and its span is cherry-picked onto
a candidate at the trunk tip. `afterCommit` gates run in that worktree;
`afterMerge` gates run on the candidate, which the trunk fast-forwards to once
they are green. The operator's checkout is never the tick's working tree.

`backlog-groomer-chain.ts`'s single `groom` phase is singleton for the same
reason plan is: it derives `BACKLOG.json` from disk each tick. It just
never grows a fanout sibling — nothing here requires one, so nothing forces
a plan/build split. Not every chain needs both concurrency models.

### Fanout

Pick `"fanout"` when each tick owns one independent unit of work over a
known file set. Build is canonical: each pending entry declares the files
it writes, and entries with disjoint sets run in parallel.

The dispatcher uses `partitionByFileOverlap` to group pickable entries
into maximal disjoint batches, picks the first, and spawns one worktree
per entry under `<flumeDir>/worktrees/<entry-slug>/` (base overridable via
`FLUME_WORKTREES_DIR` — see below). Agent + `afterCommit` gates run in
parallel; the wave then carries each span onto a candidate of its own, runs
`afterMerge` there, and fast-forwards the trunk to the green result.

```ts
partitionByFileOverlap(pickable, { maxParallel: 4, listing: queue });
// => [[entryA, entryC], [entryB]]   // A and C disjoint; B overlaps both
```

`maxParallel` is required and must be a positive integer: the helper throws on
a width below one or a fractional one rather than answering, because the fill
compares a batch's length against that width and a width below one caps
nothing — the queue would come back one entry per batch, which reads like a
partition whose entries all collided. It is the same width `supervisorPolicy`
declares and the same range the chain load refuses on, so a width your `order`
hook composes is refused wherever it reaches the engine.

The partition reads `entry.files.new[].path`/`.edit[].path`/`.retire[]`
(see `touchedPaths()` in `PendingSchema.ts`); declare files truthfully
when hand-authoring entries. A `work` entry's footprint is its own files
**and its steps'** together, so `listing` is the whole queue the candidates
were drawn from rather than the candidates alone — a step is no dispatch
unit, and its files reach the collision set only through the entry above
it. Two entries colliding only through a step therefore never share a
batch. When a merge-time failure reverts an entry,
the dispatcher persists the attempt's *actual* commit footprint onto it as
`PendingEntry.observedFiles`, and the partition reads that alongside the
declared `files` — so the retry is separated from whatever it collided
with even where the declaration under-stated the reach.

Failure modes handled: an `afterCommit` fail drops that worktree's commit
(siblings continue); a merge cherry-pick conflict leaves that entry in
pending (others merge); an `afterMerge` fail discards only the offending
entry's candidate — the trunk never names its commit, the clean siblings
stay shipped and that entry returns to pending. On the success side, ship bookkeeping auto-opens `blockedBy`
gates whose blocker shipped in the same wave, so a chained entry becomes
pickable without waiting for an interim plan tick.

### `shouldRefill`: close a wave's refills

A wave keeps pulling after its opening batch: each slot whose span has merged
re-reads the queue and pulls the highest-ranked entry it has not attempted
that is disjoint from whatever is still in flight, provisioned from trunk as
it then stands. Four things close that pulling on the engine's own account —
the run's teardown, the operator's stop flag, a refill read whose queue did
not parse, and a wall. `shouldRefill` is the one a chain declares:

```ts
shouldRefill: (ctx) =>
  !ctx.gainedPaths.some((path) => path.startsWith("reviews/")),
```

It is consulted at every refill read, after those closures and before an entry
is selected, and it is a chain's only voice at that boundary: `order` is pure
over the queue and sees no trunk commit, and `shouldRun` is consulted per
provisioned entry, never per refill. `RefillContext` carries `baseSha` (the
tip the wave opened on), `tipSha` (trunk as this read saw it, the tip the next
entry would be cut from), `gainedPaths` and `stateRootRel`, so a predicate
naming a path under the state root composes it from the engine's value rather
than folding one of its own.

`gainedPaths` is the repo-relative paths, in git's own spelling, that `tipSha`
holds with content `baseSha` did not — added or modified, never deleted. The
wave's own landed spans are among them. It comes from a two-tree diff, so a
path added and removed again between the two tips is in neither tree and is
named by neither.

- **Declining closes refills for the rest of the wave.** This is the stop
  flag's effect scoped to one wave: nothing more is pulled, every entry in
  flight finishes, merges and is recorded exactly as it would have been, the
  predicate is not asked again in that wave, and the run goes on.
- **Synchronous and pure over its context**, like `shouldRun`. The engine
  reads the tip and diffs the two trees before the call, so the hook reads
  facts and runs no git of its own.
- **A throw closes the refills too**, and is logged: a predicate that cannot
  decide has not decided to pull.
- **The tip it closed at is reported** on `TickResult.refillsClosed` and on
  the tick verdict beside it, carrying the throw's `message` where the
  predicate threw. Why it closed them is your business, not the engine's.
- **Undeclared is unchanged behavior** — the wave pulls every pickable entry
  it has not attempted. And only a wave refills, so declaring the predicate
  on a `singleton` phase is refused at chain load.

### `setupWorktree`: provisioning a fresh worktree

Both concurrencies provision, so both invoke the hook: a fanout wave calls
it once per entry, a singleton tick once for the one worktree it runs in
(`ctx.worktreeKey` is the entry's tag under fanout, the phase name under
singleton).

Every merge calls it too, for the candidate the merge picks onto and judges
in — same contract, once per candidate. That is once per span for the serial
carry, and once for a whole batch, which shares one candidate
([*Reading a batched merge*](#reading-a-batched-merge)); a batch's
`ctx.worktreeKey` is the **phase name**, since no one entry of it names that
tree any more than the gate context over it does. Budget the install there as
well: an `afterMerge` gate that resolves a tool out of `node_modules` needs
the candidate provisioned exactly as the worktree was.

A fresh tree holds only tracked files; provision the gitignored deps
the gates need first. **Default:** the `setupWorktree` helper — sibling to
the built-in gates precedent (`shellGate`, `tscGate`, …), carried on the
factory's `api` parameter — inspects the worktree for a lockfile and runs
the install it implies: `pnpm-lock.yaml` → `pnpm install --frozen-lockfile`
(pnpm hardlinks from its global store, so it costs seconds, not a
re-download); `package-lock.json` → `npm ci`; neither → rejects instead of
guessing a package manager.

```ts
const factory: ChainFactory = (flume) => {
  const { setupWorktree } = flume;

  const chain: Chain = {
    // ...
    build: {
      // ...
      async setupWorktree({ worktreePath }) {
        await setupWorktree(worktreePath);
      },
    },
  };

  return { chain };
};
```

Copy plain files (`.env`) directly, alongside the helper call.

**Never symlink `node_modules` in** — pnpm deletes a symlinked
`node_modules` on install
([pnpm/pnpm#9973](https://github.com/pnpm/pnpm/issues/9973)), silently
breaking the worktree the first time a tick installs.

**Experimental opt-in:** `enableGlobalVirtualStore` in `pnpm-workspace.yaml`
([pnpm git-worktrees](https://pnpm.io/git-worktrees)) shares one virtual
store across worktrees, skipping the install — an opt-in only, never a
default. Either way, add a strategy-agnostic `afterCommit` `shellGate`
that fails loud if a sentinel dependency stops resolving from the worktree
root (`node -e "require.resolve('vitest')"`).

A singleton tick pays this cost too — it provisions a worktree like any
other tick, so budget the install there as well (seconds, via pnpm's
hardlinked store). A phase too light to justify an install says so in its
own hook, by returning early.

**Concurrency recipe: repo-owned unit, thin caller, serialized queue.**
This one is fanout's alone — a singleton tick makes a single setup call,
with nothing to race against. The dispatcher runs a wave's `setupWorktree`
calls concurrently — one `Promise.all` across every entry in the batch — so
N entries provision in parallel rather than serially. That's safe for
disjoint per-worktree state,
but an install racing against a **shared cold cache** (the package
manager's global store, not yet warmed) is not disjoint: two
`pnpm install --frozen-lockfile` calls hitting an empty store at the same
moment can race underneath both. `Promise.all` also fails all-or-nothing —
one entry's setup rejecting poisons the wave's `await`, taking every
sibling's setup down with it instead of leaving the clean ones to proceed.

The recipe that avoids both:

- **The repo owns the provisioning unit.** The actual install logic —
  what the exported `setupWorktree` helper above wraps — lives as one
  function in the repo (under `.flume/` or the chain's own source), not
  duplicated inline per chain.
- **The chain's `setupWorktree` hook stays a thin caller.** It invokes
  that one repo-owned unit and returns its result, carrying no install
  logic of its own — the code sample above is already this shape.
- **Wave setups serialize through a non-poisoning queue.** Instead of
  awaiting every entry's setup in one `Promise.all`, the repo's
  provisioning unit enqueues each call onto a single in-process queue (a
  promise chain, a mutex, a one-token semaphore) so only one setup runs at
  a time, warming the shared cache without a concurrent second writer.
  "Non-poisoning" is the operative property: one entry's rejection
  resolves *that* entry's queued call with its own error and lets the
  queue keep draining the rest — it must never reject the queue itself,
  which would take every not-yet-run sibling down with it the same way
  `Promise.all` does today.
- **A failed setup fails loud, with its own error.** The queue surfaces
  the failing entry's actual error back to its own `setupWorktree` call —
  never a generic "queue aborted", never swallowed into a silent no-op —
  so the dispatcher's existing per-entry handling (that entry stays
  pending, siblings continue) has a real error to log and act on.

This is chain-authored discipline, not an engine capability — a scheduling
knob in the dispatcher itself isn't warranted by today's evidence (see
`engine-boundary.md`); the queue lives in the chain's own provisioning
unit, behind the thin `setupWorktree` caller above.

### `{ extraEnv }`: per-worktree env for the agent

`setupWorktree` may return a `WorktreeSetupResult` — `{ extraEnv }` — and
the dispatcher layers those vars on top of its own `process.env` for **that
worktree's agent invocation**. This is the seam for an ephemeral resource
handle the chain provisions at setup time: a per-worktree `DATABASE_URL`, a
scratch dir, a short-lived credential — anything the agent needs at runtime
that shouldn't be baked into the worktree's tracked filesystem.

```ts
async setupWorktree({ worktreePath, worktreeKey }) {
  await setupWorktree(worktreePath);
  const dbUrl = await provisionScratchDb(worktreeKey);
  return { extraEnv: { DATABASE_URL: dbUrl } };
},
```

Scope notes:

- **Agent only.** `extraEnv` reaches the agent invocation; gates spawn from
  the dispatcher's own env. A gate that needs the handle should read it from
  disk state the setup hook wrote, not expect the var.
- **Either concurrency.** A singleton tick invokes the hook for its own
  worktree and layers whatever it returns onto that tick's agent
  invocation, exactly as a fanout entry's does.
- **Void returns are fine.** An implementation that only provisions deps and
  returns nothing is unaffected.

### `teardownWorktree`: the cleanup mirror

`teardownWorktree(ctx)` runs after the agent exits and gates finish, just
before the harness removes the worktree. It receives the same
`WorktreeSetupContext` as setup (`worktreePath`, `repoRoot`, `worktreeKey`) —
use it to release whatever setup acquired: drop the scratch DB, return the
lease, delete the issued credential.

```ts
async teardownWorktree({ worktreeKey }) {
  await dropScratchDb(worktreeKey);
},
```

It is **best-effort**: a throw is logged and does not block worktree
removal. Don't put anything correctness-critical here — a crashed tick can
skip it, so acquired resources should also be reclaimable by an external
sweep (a TTL, a startup cleanup pass).

### Reaping what a killed tick never released

That sweep asks **git**, not the filesystem. `flume.git.readWorktreeRegistry`
hands back git's registry for the repo — the same probe the harness itself
judges an occupied worktree path on — and the registry answers *is this path
a worktree of this repo, and on what branch?* itself:

```ts
// setupWorktree filed each handle under the absolute `worktreePath` it was
// given; a reaper that outlives the process persists this map to disk.
const allocated = new Map<string, ScratchDb>();

async function reapOrphans(repoRoot: string): Promise<void> {
  const registry = await flume.git.readWorktreeRegistry(repoRoot);
  if (!registry.read) {
    // "Could not ask" is not "nothing is registered". Reap nothing.
    console.warn(`[chain] worktree registry unreadable: ${registry.reason}`);
    return;
  }
  for (const [worktreePath, db] of allocated) {
    if (registry.worktreeAt(worktreePath).registered) continue; // still live
    await dropScratchDb(db);
    allocated.delete(worktreePath);
  }
}
```

Three properties the return type carries, and the reason to take this over a
`readdir` of the worktree base:

- **Unreadable is not empty.** The result is
  `{ read: true, worktrees, worktreeAt }` or `{ read: false, reason }`, never
  an empty registry standing in for a failed `git` call — so a reaper cannot
  free a live arm's handle because git happened not to answer.
- **Membership is the registry's verdict, not your string comparison.**
  `worktreeAt(path)` returns `{ registered: true, branch }` or
  `{ registered: false }`, folding the spelling you hold and the spelling git
  printed onto the directory's own on-disk name before deciding. One directory
  has many names — a state root or checkout reached through a symlink, a
  junctioned install — so a path you composed and the path git recorded can
  name one worktree and still not match character for character. Matching a
  key against `worktrees` yourself is that bug, and it fails by reaping a live
  tree's handle.
- **A directory listing answers a different question.** The base moves
  (`FLUME_WORKTREES_DIR`, below), a shared base also holds sibling checkouts'
  container directories, and residue whose registration git has already pruned
  still has a directory. None of those are distinguishable by name; all of them
  are by the registry.

`worktrees` is the report rather than the test: it is git's own list — the
**primary checkout is in it** too — keyed by absolute, resolved spellings,
for a chain that wants every path git named. Each value is the branch that
worktree is checked out on, short-form (`flume/<checkout>/<slug>`, the
spelling `git branch -D` takes), and `undefined` for a detached checkout. The
`<checkout>` segment is what keeps two checkouts of one repository off each
other's branches, since they share one ref namespace. Which of those
worktrees are yours to reap is your chain's to decide; the engine reports the
fact and stops there.

The engine's own startup sweep reads that pairing rather than a branch glob:
it deletes exactly the branches the worktree directories it removed were
checked out on, so a `flume/**` branch a sibling checkout of the same
repository holds is left standing.

### Where worktrees live: `FLUME_WORKTREES_DIR`, `Chain.worktreesBase`

Every tick's worktree is created under `<flumeDir>/worktrees/<slug>/` — the
entry's slug under fanout, the phase's own under singleton
(`spec/worktrees.md`, "Singleton runs in a worktree"). Two things move that
base, in this order: the `FLUME_WORKTREES_DIR` env var when set (resolved
against the cwd when relative), else `Chain.worktreesBase` when your chain
declares one, else the default. The env var is the operator's — on a host
whose chain file they may not own — so it outranks the declaration.

```ts
export default (api: FlumeApi): ChainModule => ({
  chain: {
    phases: [...],
    humanOnly: [],
    // A function of the roots the runtime resolved, called once when the
    // chain loads. Must return an absolute path; a relative one is refused
    // at load, because a tick runs at the repo root and a gate runs inside
    // a worktree.
    worktreesBase: (paths) => join(dirname(paths.repoRoot), "flume-worktrees"),
  },
});
```

A function rather than a path, and evaluated rather than stored: `chain.ts`
is committed and placement is machine-local, so the chain declares *how* to
compute a base — off `paths.repoRoot`/`paths.flumeDir`, off whatever the
host tells it — instead of carrying someone else's directory layout in the
repo. It is also what lets a chain relocate its worktrees without the
module-scope `process.env.FLUME_WORKTREES_DIR = …` side effect that has to
run before flume's own module loads.

Creation, the per-wave stale-directory removal, the startup sweep and a
gate's `api.git.checkoutAt` all read the one resolution, so declaring a base
moves them together.

Reach for a relocated base when worktrees must sit **outside every repo-path
prefix**. The observed failure it exists for: an agent whose cwd contains
the root checkout's path as a prefix (the default
`<repoRoot>/.flume/worktrees/<entry>` does) derives the root from its own
cwd and operates there instead of in its worktree — writes the
writable-paths guard never sees, because they never land in the worktree
being diffed. An out-of-tree base (a sibling tmpdir) removes that vector.
Two chain-author consequences:

- `setupWorktree`/`teardownWorktree` receive absolute `worktreePath`s, so a
  hook that already uses `ctx.worktreePath` (rather than assuming
  `.flume/worktrees/…`) is unaffected by the override.
- Worktrees relocated outside `FLUME_DIR` leave the dock's one-`rm`
  footprint (see the README). They are ephemeral — created and removed per
  wave — but a crashed run can strand one at the override location.

## 4. The agent seam

`Agent` is the interface between the dispatcher and an LLM CLI. The package
ships one implementation, `claudeCode()`, plus two decorators.

```ts
const factory: ChainFactory = (flume) => {
  const { claudeCode, withSessionCapture, withTerminalRenderer } = flume;

  const agent = claudeCode({
    outputFormat: "stream-json",
    dangerouslySkipPermissions: true,
  });

  // ...
};
```

### `claudeCode(opts)`

Spawns `claude -p` with the rendered prompt on stdin. Options:

- `binary` — path to the `claude` binary. Default: resolves from PATH.
- `dangerouslySkipPermissions` — passes `--dangerously-skip-permissions`.
  Default `true`: every Flume tick runs in a worktree the harness controls.
- `outputFormat` — `"text"` (default) or `"stream-json"` (adds
  `--output-format stream-json --verbose`). Required for
  `withTerminalRenderer`.
- `inheritUserMcp` — load the user's own MCP configuration too. Default
  `false`: `--strict-mcp-config` rides the argv, so a tick loads only the MCP
  configuration the chain hands it. Set `true` to omit the flag and inherit.
- `inheritUserSettings` — load the operator's own Claude Code configuration
  too. Default `false`, which takes two flags rather than one:
  `--setting-sources project` rides the argv, and the invocation's own
  `--settings` blob excludes every CLAUDE.md and rules page under the
  operator's configuration directory — `$CLAUDE_CONFIG_DIR` where it names
  an absolute one, and `~/.claude` either way. So a tick loads only the
  settings, instructions, rules and hooks the repository carries, and never
  the ones on whichever host the loop happens to run on. The source
  selection alone would not get you that: the agent binary reads the
  operator's memory file a second way, walking every ancestor directory of
  the worktree for a `.claude/CLAUDE.md` and a `.claude/rules/`, so a
  worktree anywhere under the operator's home reads their instructions as
  though the repository carried them (probed, Claude Code 2.1.332). Set
  `true` to omit the flag and the exclusions both and inherit. A declared
  `budget` keeps its hook either way — both halves ride as one `--settings`
  value.

  The cost lands on one host: that value is inline JSON, and a win32 spawn
  that has to fall back through a shell to reach a `.cmd` shim is refused
  over it rather than handed to `cmd.exe` to re-parse. So on Windows an
  agent whose binary node cannot spawn directly is told it cannot have both
  — install the native build, or set `inheritUserSettings: true` on an agent
  declaring no `budget` and run it over a repository enabling no plugin its
  `plugins` list leaves out, which is the shape whose argv is bare flags.
- `plugins` — the plugin ids (`<name>@<marketplace>`) this invocation may
  load. Default: the empty list, so a chain that names none loads none.
  Every plugin the repository's own settings enable that your list does not
  name is disabled by id in the invocation's `--settings` blob, and never
  loads. The reason is `inheritUserMcp`'s and `inheritUserSettings`': a
  plugin can be a mod, which rewrites the prompt or allows and denies tool
  calls, so a plugin your interactive sessions load would change what a
  tick's prompt says and which calls its gates see, outside your chain.

  The list only narrows. It cannot enable a plugin your repository's
  settings leave off — the provider's map merges key by key and the adapter
  writes nothing but `false` into it — so a plugin you want in ticks and not
  in sessions goes through `extraArgs` instead. `inheritUserSettings: true`
  hands your own plugins over with your own settings; the list still governs
  the repository's enabled set, which is the only set the adapter reads.

  That set comes off `.claude/settings.json` in the directory the invocation
  runs in, read at invocation. No such file is no enabled plugins; a file
  that is there and will not read, will not parse, or states
  `enabledPlugins` as anything but a map of booleans fails the invocation
  naming the path, rather than being taken for an empty set.
- `model` — passes `--model <value>`. No default: undeclared, the flag is
  omitted and the binary's own default applies.
- `budget` — report the room the agent has left, mid-session. Declared, the
  adapter registers a hook of its own on this invocation's settings alone
  (inline JSON on `--settings`, never the settings file you maintain) that
  hands the agent a budget line after a tool call: context used against the
  window, elapsed wall clock, and tool calls so far. Undeclared, no hook is
  registered and the argv is unchanged. Its fields, each optional and each
  narrowing:
  - `contextWindow` — the model's context window in tokens. Declared rather
    than looked up: a model's context size is a provider fact the engine does
    not hold. Undeclared, the line states elapsed and calls alone, and
    `thresholds` is refused with it.
  - `everyCalls` — report on every Nth tool call. Undeclared, every call
    reports.
  - `thresholds` — fractions of the window (`0.7` for seventy percent), each
    reported once, on the turn that crosses it. Needs a window: declared
    without `contextWindow` they are refused where you declared them, rather
    than carried as an arm no turn can ever cross.

  One more refusal lands on Windows, and on the path rather than on a field.
  The hook's command line is fenced for the shell the agent binary runs it
  through, and `cmd.exe` still expands `%VAR%` and `!VAR!` inside the double
  quotes that fence is made of. So a declared budget whose node interpreter
  or whose flume install sits under a path carrying `%`, `!`, `^` or a quote
  is refused where you declared it, rather than registered as a command line
  the shell would rewrite into a different command. Move either path, or
  declare no budget on that host.

  ```ts
  claudeCode({
    outputFormat: "stream-json",
    budget: { contextWindow: 200_000, everyCalls: 10, thresholds: [0.7, 0.8] },
  });
  ```

  Facts, never a verdict: the line says where the agent stands, and what to
  do at eighty percent is your prompt's to say.
- `hooks` — hooks of your own to arm on this invocation's settings, so a
  check you want run beside the agent's turns reaches it without touching a
  settings file anyone maintains by hand. Undeclared, none is armed. Each
  entry is three fields:
  - `event` — the provider event the hook runs on, in the agent binary's own
    vocabulary (`PostToolUse`, `SessionStart`, …). The empty string is
    refused where you declared it: it is a key no event the binary fires
    matches, so the hook would be armed, never run, and read as satisfied.
  - `matcher` — which occurrences of that event reach it, again the binary's
    own vocabulary (`"Write|Edit"`, `"*"`). Optional: left off, the
    registration carries no matcher and the hook is armed on the whole event.
    The adapter fills in no matcher of its own — what an event narrows by is
    a fact it was never told.
  - `command` — the command to run, as its argv: the interpreter or binary
    first, then each argument as its own word. It reaches the provider as the
    one string a registration takes, with every word fenced for the shell
    whichever host the agent runs on offers, so a composed path carrying a
    space stays one argument. An empty list is refused where you declared it.

  A hook on `PostToolUse` joins a declared `budget`'s own hook rather than
  replacing it: the registrations of one event are composed into one list,
  the budget's first, so neither side loses its hook to the other.

  The Windows refusal `budget` carries is this surface's too, and for the
  same reason — the command line is fenced for `cmd.exe`, which still
  expands `%VAR%` and `!VAR!` inside the double quotes that fence is made
  of. So a command word carrying `%`, `!`, `^` or a quote is refused where
  you declared it rather than armed as a line the shell would rewrite.

  ```ts
  claudeCode({
    hooks: [
      {
        event: "PostToolUse",
        matcher: "Write|Edit",
        command: [process.execPath, "scripts/check-write.mjs"],
      },
    ],
  });
  ```
- `extraArgs` — appended after the format flags.

### Decorators

Decorators wrap an `Agent` and return another `Agent`, so they compose.
Innermost = raw provider; outermost = last transform.

- `withSessionCapture(agent, { dir, filename? })` — tees stdout chunks to a
  file as they arrive.
- `withTerminalRenderer(agent, { tag? })` — parses NDJSON stream events
  and emits a one-line-per-tool-call summary. The wrapped agent must emit
  NDJSON (`outputFormat: "stream-json"`); an invocation that settles having
  produced output and not one stream-json event gets one more tagged line
  saying so and naming the output format as the likely cause, so a stack
  assembled without it is visible rather than merely verbose. It refuses
  nothing — by then the agent has run. Default `tag` prefixes each line
  with the basename of the invocation's cwd — every tick's worktree directory
  name: the entry slug under fanout, so a wave's interleaved lines stay
  attributable, and the phase name under singleton.

The canonical composition (disk capture + terminal rendering):

```ts
const agent = withTerminalRenderer(
  withSessionCapture(claudeCode({ outputFormat: "stream-json" }), {
    dir: resolve(flume.paths.flumeDir, "sessions"),
  }),
);
```

Order matters: capture innermost so the file holds the full NDJSON;
render outermost so the terminal sees the human-readable summary.

### What an agent returns

`Agent.invoke` resolves an `AgentResult`: the invocation's captured `stdout`
and `stderr`, an optional `finalMessage` (the agent's own closing prose,
which `claudeCode` always lifts) and optional `usage`, carried together with
the **`AgentEnding`** — how the process behind the invocation ended:

- `{ exitCode: number }` — the process exited with that code.
- `{ exitCode: null, signal: string }` — POSIX only: the process was ended by
  that signal, named as the host named it.

Exactly one arm, and never one standing in for the other: a signal kill
reports the signal rather than a sentinel code, because the engine records
that ending verbatim on the preempt it classifies (`platform-preempt`) — on
`TickResult.platformFailures[].ending` for this tick's `handoff`, and on the
`platform-preempt` prior-attempt record the next attempt's prompt reads. An
adapter that cannot tell how its process ended resolves neither arm by
failing the invocation; the record then states that no ending was reported
rather than quoting one.

### What a decorator can read off the invocation

A decorator is composed once, from a `Phase.agent` getter that holds no
`TickContext`, so the `AgentInvocation` it receives is the only thing it
knows about the run. Beyond `cwd` and `prompt`, that shape carries:

- `entryTag` — the tag of the provisioned entry this invocation is running.
  Set under `concurrency: "fanout"`, absent under `"singleton"`, which
  provisions no entry and so has no tag to state. It is the same fact the
  tick verdict's per-invocation `tag` row carries, handed to the decorator
  instead of left only on disk; read it rather than recovering the tag by
  pattern-matching the rendered `prompt`. Note that it is *not* the worktree
  key `setupWorktree` receives as `ctx.worktreeKey`, which falls back to the
  phase name under singleton.
- `extraEnv` — whatever this tick's `setupWorktree` returned.
- `timeoutMs` / `signal` — the per-invocation cap the provider must honor.

A decorator that needs a fact none of these carry is a missing engine
surface, not a chain problem — file it rather than re-deriving it.

### Per-phase agents

`Phase.agent` assigns an agent to one phase. Per-tick resolution is

```
phase.agent ?? chainModule.agent ?? DispatcherOptions.agent
```

— the phase's own value, else the chain's `agent` export, else the
dispatcher default. Phases without an `agent` field are unaffected.

The field takes an `Agent` value, not a model string, so it composes with
the decorators above — "same decorator stack, different model" is exactly
what a string cannot express. The canonical use is the architect/editor
split (plan on a stronger model, build on a cheaper one). A model-only
variation is `claudeCode({ model: "…" })` inside the phase's agent value —
the adapter owns the flag, so the chain names a model rather than assembling
argv. A chain-local helper amortizes re-stating the decorator stack:

```ts
const SESSIONS = resolve(flume.paths.flumeDir, "sessions");

function modelAgent(model: string): Agent {
  return withTerminalRenderer(
    withSessionCapture(claudeCode({ outputFormat: "stream-json", model }), {
      dir: SESSIONS,
    }),
  );
}

const plan: Phase = { /* … */ agent: modelAgent("claude-opus-4-8") };
const build: Phase = { /* … */ agent: modelAgent("claude-haiku-4-5") };
// Phases with no `agent` field keep the chain/dispatcher default.
```

### Per-run artifacts go under `FLUME_DIR`

Note the `dir` above: it is **`flume.paths.flumeDir`-relative**, not a fixed
`.flume/sessions` and not the chain's own directory. This is a requirement,
not a stylistic choice.

Flume's mutable state — baton, pending, worktrees, prior-attempts — relocates
under one root via the `FLUME_DIR` env var, so the whole footprint can live
outside the repo (a tmpdir) and be torn down in a single `rm` (the
attach-work-detach posture; see the README). That guarantee holds only if
**every** per-run artifact a chain writes also lives under that root. Session
logs are the canonical case: pin them at `configDir` (`CHAIN_DIR`) and a
relocated dock's `rm` leaves them stranded under the config dir whenever
`FLUME_DIR` and `FLUME_CONFIG_DIR` are relocated independently.

The runtime hands you that root rather than making you find it. `api.paths`
carries `{ repoRoot, configDir, flumeDir }` — absolute, already canonicalized,
the identity-same values the dispatcher was constructed with. The runtime
builds that API from them as a **required** argument, so there is no way to be
handed an API whose roots are unresolved, and therefore nothing for a fallback
leg to cover: a `?? CHAIN_DIR` beside `flume.paths.flumeDir` would be
re-deriving a fact the engine has already resolved, and would answer with the
config dir if it ever fired. The runtime supplies the root; **placement is the chain's job.**

**The rule:** if your chain writes any per-run artifact (session captures,
scratch logs, anything mutable that a run produces), root its path at
`flume.paths.flumeDir` — not the chain dir, not `process.env`, not a
hardcoded `.flume/`.

**For a committed path under that root, use `api.paths.stateRootRel`.**
`flumeDir` is absolute; a fence glob, a `pendingGate` target, an
`entryChannelPaths` entry and a `git show <sha>:<path>` pathspec are all
repo-relative and forward-slashed, which is exactly what `stateRootRel`
reports — the same value `ctx.stateRootRel` carries at tick time, handed over
at chain load because that is when a fence is declared. Do not rebuild it:
`relative(repoRoot, flumeDir)` answers in the host's separator, so the glob
you compose from it matches nothing on win32. It is `undefined` when the
state root is relocated outside the repository; a chain whose artifacts are
committed refuses at load (`examples/plan-build-chain.ts` is the worked case),
and a chain that commits nothing under the root ignores it.

**For a path that arrived in the host's alphabet, use `api.gitPath`.** Git
speaks forward slashes on every host, and so does every path the engine
reports: `stateRootRel`, a fence glob, the names `showNameOnly` hands back. A
path that came from anywhere else — `join`ed from segments, `relative()`d
against a root, printed by a tool that speaks the platform's separator — goes
through `api.gitPath` before it is compared against one of those or handed to
git as a pathspec. It folds both separators, so a path that mixes them comes
back in one alphabet; a chain-local fold keyed on the host's `sep` leaves the
other one standing, and what it produces is a glob that matches nothing on the
host it was written for.

**For a path you hand an `fs` call, use `api.namespacedJoin`.** It joins the
segments and prepends win32's extended-length prefix in one call — the engine's
own fold, the one every path it hands an fs call is composed through. Reach for
it and not a bare `join`
whenever the path extends a root you were given rather than one you bounded: a
tick's `cwd` is a worktree under a base the chain or `FLUME_WORKTREES_DIR` may
have moved, and `flumeDir` is wherever `FLUME_DIR` put it, so
`<cwd>/BACKLOG.json` can pass win32's ~260-character **total** path limit with
no single component anywhere near it
(`.claude/rules/platform-facts.md`, *Windows MAX_PATH (~260 chars) breaks fs
calls with no long component*). Handing it one path is a legitimate use — the
join is a no-op and the namespacing is the point, which is the shape a listing
takes after `api.isDirectoryOrAbsentUnder` has proven the descent
(`examples/plan-build-chain.ts`'s inbox probe). What it will not do is announce
itself: the fold is identity off win32, so an unfolded path is green on your
host and an `ENOENT` on a path that is there on someone else's. Both reference
chains under `examples/` compose every fs path through it.

**For a directory a silent arm depends on, use
`api.isDirectoryOrAbsentUnder`.** A `shouldRun` that reads its own queue
empty, a gate that treats a missing store as nothing-filed-yet: each is
answering "is this directory there", and that is the question whose errno is
not portable. A plain file where the directory belongs raises `ENOTDIR` on
posix and `ENOENT` on win32
(`.claude/rules/platform-facts.md`, *win32 reports a path through a
non-directory as not found*), so a chain-local `code !== "ENOENT"` refuses on
one host and reports the queue **drained** on the other — silently skipping
work that is sitting right there. Hand over the root you answer for and the
directory beneath it (`api.isDirectoryOrAbsentUnder("inbox queue", flumeDir,
dir)`) and the engine walks every rung between them, asserting each a
directory before probing the next: `true` means it stands, `false` is a
*proven* absence, and anything else throws. Do not spell the rungs yourself —
that is `api.isDirectoryOrAbsent`, whose list exists for the one shape a walk
cannot express, a fan of sibling directories under a root already proven, and
a hand-spelled descent is right until the day your directory sits one level
deeper than the day you wrote it. Past either call every ancestor is proven,
so the listing after it carries no `ENOENT` arm of its own.

#### Gates and prompts get `flumeDir` injected too

A chain never reaches into the global env for its roots. Which surface hands
them over depends on where you are, and there is one for every position:

- **The factory** receives `api.paths` at chain-load — the seam for anything
  decided before a tick exists: artifact placement (the sessions case above,
  off `flumeDir`) and `writablePaths` (off `stateRootRel`).
- **Gates** receive the resolved roots on `GateContext` — `ctx.flumeDir`
  (state root), `ctx.configDir` (chain/prompts dir), and `ctx.pendingDir`
  (the queue directory, already resolved from `Chain.pendingDir`); *What's on `ctx`*
  (§2) walks the rest of that surface. A gate that reads
  pending reads `ctx.pendingDir` directly; re-composing that path out of
  `ctx.flumeDir` and literal segments both hardcodes a layout the chain can
  move and re-derives a value the dispatcher resolved once per tick. The
  builtin `pendingGate` is the worked example.
- **Prompts** can use the reserved `{{FLUME_DIR}}` placeholder with **no
  `promptArgs` boilerplate** — the dispatcher auto-injects it into every
  prompt's substitution map. Write `{{FLUME_DIR}}/plan/pending` (or
  `$FLUME_DIR` inside an inline-exec, which inherits the env). `{{FLUME_DIR}}`
  is reserved and dispatcher-authoritative: a `promptArgs` value of the same
  name cannot shadow it.
- **`promptArgs(ctx)`** also receives `ctx.flumeDir` if you need to derive a
  path programmatically.

`process.env.FLUME_DIR` is still set — the CLI canonicalizes the resolved root
back into it — but that write-back is the **child-process channel**: it is how
a spawned agent, a gate's shell, and a loop-spawned tick child inherit one
answer. `$FLUME_DIR` inside an inline-exec is the sanctioned read, because the
reader there really is a child process. The chain itself is handed the same
values by reference and has no reason to go looking.

**The boundary:** chain-load (placement, `writablePaths`) →
`flume.paths.flumeDir` / `flume.paths.stateRootRel`; tick time (gates,
prompts) → `ctx.flumeDir` / `ctx.stateRootRel` / `{{FLUME_DIR}}`; a spawned
child → the inherited env. Hardcoding `.flume/` in
a gate, prompt, or `writablePaths` breaks under a relocated `flumeDir` — the
dispatcher reads `<flumeDir>/plan/` while your hardcoded site points at
`.flume/plan/`, and the tick's writes land where the harness isn't looking.

### Wiring into the dispatcher

The chain doesn't reference the agent — the dispatcher does. The shipped
`bin/flume` wires the default agent against `.flume/chain.ts`; you only
invoke `Dispatcher` yourself for non-standard hosts (tests, custom CLIs):

```ts
import { resolve } from "node:path";
import { Dispatcher, consoleLogger } from "@dtmd/flume";

// No prebuilt chain: the dispatcher resolves <configDir>/chain.ts in its
// own process, once at the start of every tick — no in-process memo or
// cache-bust (each `flume tick` is a fresh process).
const dispatcher = new Dispatcher({
  agent,
  log: consoleLogger,
  repoRoot: process.cwd(),
  configDir: resolve(process.cwd(), ".flume"),
});
await dispatcher.tick();
```

`log` is a seam, not a sink: the engine narrates through it and never formats
for a destination. A host that wants a timestamp on every line — or a level
prefix, or a route into a structured logger — wraps `consoleLogger` instead of
asking for an option:

```ts
import { consoleLogger, type Logger } from "@dtmd/flume";

const stamped = (inner: Logger): Logger => ({
  info: (l) => inner.info(`${new Date().toISOString()} ${l}`),
  warn: (l) => inner.warn(`${new Date().toISOString()} ${l}`),
  error: (l) => inner.error(`${new Date().toISOString()} ${l}`),
});

// ... then `log: stamped(consoleLogger)` in the options above.
```

The engine ships no such default and exports no decorator for it: a stamp
format is taste, and taste carrying the engine's authority is something every
consumer inherits silently and has to discover to turn off.

What the engine does own is the measurement a stamped log used to be read for.
`TickVerdict.timings` carries one row per gate run and per merge — the gate's
name or the entry's tag, and the milliseconds the engine's own clock measured —
so what a tick spent outside the agent is a field to read rather than a
difference between two stamped lines (§8).

## 5. The prompt template format

A prompt file is markdown plus two extensions the renderer applies
per-tick.

The engine loads it for you, once per tick beside the chain load, and every
slot of that tick renders from those bytes. `api.readPhaseTemplate(configDir,
promptPath)` is that same read: a relative `promptPath` resolves beneath the
config dir and an absolute one is taken as given, so a prompt shipped inside
a package is addressed rather than assumed to live under the chain. Reach for
it whenever you need a phase's template yourself — `api.renderPrompt` takes
the template bytes, never a path, and the address is the engine's to answer
rather than a `resolve()` your chain keeps in step by hand.

A file that will not read — nothing at the address, a directory standing where
the file belongs, a permission denial — refuses with
**`api.PromptTemplateUnreadableError`**, and that class is what to branch on:
one `instanceof` classifies the wall without matching against an `fs` error's
message, which is localized and reworded outside anyone's control. It carries
the `promptPath` you declared and the `resolvedPath` it resolved to, so a
report of the wall names the file rather than resolving the address a second
way. It is deliberately **not** an `api.RenderRefusal` — that base covers a
render that could not resolve what a template asked for, and one refused
render ends a single slot of a wave while its siblings carry on, where a
template that never arrived has nothing to render for any slot. Branch on the
base alone and this one goes past you.

### Placeholders: `{{KEY}}`

`{{UPPER_SNAKE_CASE}}` is replaced from the phase's `promptArgs(ctx)`
return value:

```md
<entry>
{{ENTRY_JSON}}
</entry>

The "why" cite: `{{PER_PATH}}` § `{{PER_SECTION}}`.
```

Keys must start with an uppercase letter and contain only `A-Z`, `0-9`,
`_`. If the prompt references a key `promptArgs` doesn't supply,
`renderPrompt` throws `api.MissingPlaceholderRenderError` before any span
runs — mismatched contracts fail fast. Its `missing` array names every
unsupplied key, sorted, so one refusal hands you the whole set rather than
the first key the scan hit.

### Inline-exec: `` !`shell command` ``

Backtick commands prefixed with `!` execute in the tick's `cwd` and are
replaced with stdout (trimmed). The prompt bakes in dynamic context
without round-tripping through `promptArgs`:

```md
<recent-commits>
!`git log -n 5 --oneline`
</recent-commits>

<pending-queue>
!`d="{{FLUME_DIR}}/plan/pending"; test -e "$d" || { echo "(no queue directory yet)"; exit 0; }; find "$d"/ -maxdepth 1 -name '*.json' >/dev/null || exit 1; for f in "$d"/*.json; do test -e "$f" || break; printf '=== %s\n' "${f##*/}"; cat "$f"; done`
</pending-queue>
```

That second span is the idiom for an artifact whose **absence is
legitimate** and whose unreadability is not. The guard tests for the
artifact and selects the placeholder explicitly, exiting zero; everything
past the guard is a real read, so a path that exists and still fails to
open — a directory where a file belongs, a permission denial — reaches the
renderer as a refusal instead of rendering the same placeholder. A trailing
`|| echo` cannot draw that line: it answers both cases identically, and the
tick proceeds over an artifact it never read.

Notes:

- The command text reaches `sh` through **stdin**, not argv — `sh` is
  spawned with no command-line arguments and the command is written to its
  stdin then closed. Pipes, redirects, and `||` all still work, since `sh`
  itself parses the text. (`execFile("sh", ["-c", cmd])` corrupted any
  non-ASCII byte in `cmd` on win32 under MSYS2's re-parsing of the Windows
  command line; stdin transport doesn't.)
- Consequence: **`sh` consumes stdin**, so a span whose own command reads
  stdin sees EOF instead of any inherited input. Don't write a span that
  depends on reading stdin.
- **A `{{KEY}}` inside a span is shell text, not a shell word.** Placeholders
  are substituted before the span runs, and the renderer neither quotes nor
  escapes what it substitutes — the engine cannot know a value was meant as
  one word. A prompt file can only reach the weaker of the two fences:
  `` !`ls "{{PENDING_DIR}}"` `` survives a space and a backslash, and still
  reads a different directory for a state root carrying `$`, since `sh`
  expands inside the double fence on every host. Where the value is yours to
  compose, compose the **whole span** in the arg and fence each embedded word
  with the engine's own rule — `api.shellWord(path)` inside
  `api.inlineExecSpan(cmd)`. Both ride the factory's `api`, which is where
  you are when you compose a `promptArgs` value; the root import names the
  same two for a helper declared outside the factory's scope, and
  `UncarryableSpanError` only there, since the engine classes the refusal
  itself. `api.shellWord` is the single fence, which suspends every expansion
  `sh` performs — and it is the single fence on win32 too, because the fence
  is keyed by the shell that *reads* the word and a span's command always
  reaches `sh`. Do not key it on `process.platform`: the double fence that
  would pick leaves `$name` and a backtick live.
  `api.inlineExecSpan` throws
  `UncarryableSpanError` for a command carrying a backtick, which ends the
  span early at any fence and would otherwise leave a prefix of the command
  to run and resolve cleanly; let it propagate out of `promptArgs` and the
  tick classifies as `render-refused` with the agent never invoked.
- All inline-execs run in parallel; don't depend on ordering between them.
- Output is capped at 4 MiB. A span that crosses the cap is torn down tree and
  all — `sh` forks the command it reads rather than becoming it — and that
  teardown escalates to `SIGKILL` on the same `supervisorPolicy.killGraceMs`
  every other tree the engine signals gets (§9). A chain calling
  `api.renderPrompt` itself states that grace as `killGraceMs` beside
  `template`; omitted, the engine's default applies.
- **A span that fails to resolve — non-zero exit, spawn failure, `sh` not
  found, or a cap overrun — aborts the whole render.** The agent is never
  invoked; the error names every failing span's command text and its
  stderr (`InlineExecRenderError`, whose `failures` carry the same pair
  structurally for a caller that reads them rather than logging `.message`),
  and the tick classifies as a no-commit outcome (`render-refused`)
  distinct from the agent's own `clean-exit`, which it never reached. There
  is no substituted placeholder and no partial send —
  every span in a prompt is load-bearing. An empty-but-successful command
  (`git diff` with no changes) is not a failure: exit status decides, never
  output length. Keep spans command lines you're confident will succeed;
  a command that can legitimately fail belongs behind `promptArgs`-level
  handling in the chain, not inline-exec.

Both refusals — the unsupplied placeholder above and the failed span here —
extend **`api.RenderRefusal`**, and that base is what to branch on when you
render a prompt yourself: one `instanceof` classifies a refused render
whatever stage refused it, so a stage the engine grows later needs no edit
in your chain, and you never match against the message. Its `signature` is
the stable identity of what would not resolve — what the repeated-failure
backstop counts, never what the refusal printed. What a refused render means
for your loop stays yours.

### The `<harness>` block

The renderer prepends a `<harness>` block to every prompt with the phase's
declared capabilities. On an entry-scoped fanout tick (one carrying an
`assignedEntry`), it states the **effective** fence the write guard will
actually enforce — the entry's and its steps' `files` ∪
`phase.entryChannelPaths` — separately
from `phase.writablePaths`, the outer ceiling both checks must clear
(`spec/prompt.md`, "The harness block"):

```text
<harness>
Phase: build
Concurrency: fanout
Effective fence (your commit may touch exactly these; anything else reverts the commit whole):
  - src/Foo.ts
  - tests/Foo.test.ts
Outer ceiling (also enforced, independently of the fence above — a path must clear both):
  - src/**
  - tests/**
Gates (run automatically after your commit):
  - tsc (afterCommit)
  - vitest (afterCommit)
</harness>
```

A singleton tick, or a fanout tick with no `assignedEntry`, gets the
unscoped rendering instead — unchanged from before §2:

```text
<harness>
Phase: build
Concurrency: fanout
Writable paths (anything else you modify will revert the commit):
  - src/**
  - tests/**
Gates (run automatically after your commit):
  - tsc (afterCommit)
  - vitest (afterCommit)
</harness>
```

You don't write this block — the harness injects it. The contract: your
prompt states the task and output shape; the harness states what it will
enforce. Don't reiterate writable paths in your prompt.

### The `<prior-attempt>` block

When a tick leaves the queue unchanged, the next tick scheduled for the same
entry (fanout) or phase (singleton) gets a `<prior-attempt>` block right after
`<harness>`. The record behind it is a mode-tagged union — exactly one variant
per record — and the block renders the variant that fired:

- `gate-revert` — the commit landed and a gate reverted it. Carries `when` the
  revert ran (`afterCommit` or `afterMerge`), the failing `gate`'s name, its
  one-line `message`, and its `details`, bounded to 8 KiB keeping both ends: a
  reporter puts its failure block at one end of a capture and its closing
  counts at the other, and neither is crowded out by the other's length. Then
  the `verdict` and `failingFiles` the gate returned where it returned them,
  its `blamesSpan` where it disowned the span, and `diffStat`, bounded to
  4 KiB keeping the head — a `git show --stat` digest of the span the attempt
  added, every commit from the tip it landed onto to the tip it reached, never
  that tip's own diff. Symmetric across both gate phases: an `afterMerge`
  failure dies with the dispatcher process, and this is what survives it.
- `clean-exit` — the agent exited cleanly and left no usable commit: either
  none at all, or a span whose diff against its base was empty, which dies
  with the worktree rather than reaching the merge stage. Carries
  `finalMessage`, bounded to 4 KiB keeping the tail — the agent's own final
  message, verbatim, and the tail is the end it signs off at — and the span's
  two shas — `spanBase` and `spanHead`, equal when nothing was committed and
  apart when an empty span was. The engine names no intent: a refused
  constraint, a deliberate park and "nothing to do" all exit clean,
  and the message is yours to read.
- `platform-preempt` — the agent process failed for non-work reasons
  (rate-limit, auth, per-tick timeout, dispatcher-killed). Carries
  `failureClass`, bounded to 4 KiB keeping the head — that class as the engine
  named it, marked as explicitly **not** a defect in the prior work — the
  retry resumes rather than treating the cut-off as a wall — and `ending`,
  how the process itself died: its exit code, or on POSIX the signal that
  ended it, never one standing in for the other. `ending` is absent exactly
  when the attempt reached no ending at all — the spawn failed, or the abort
  fired before it — and the block says so in those words rather than
  quoting a code nothing produced.
- `render-refused` — the tick refused before invoking the agent: an inline-exec
  span that would not resolve, a `{{KEY}}` no arg filled, a `shouldRun` hook
  that threw, or a `promptArgs` hook that threw. Carries `failures`, bounded
  to 4 KiB keeping the head — one field for every writer, since they share no
  error type: every failing span's command text and its stderr, every key no
  arg filled, or the hook that threw and what it said.
- `tip-moved` — the agent's own commits failed the ancestry check: the base its
  private `flume/**` branch started from was no longer an ancestor of the HEAD
  the agent left, so the span was soft-reset away on that branch. Carries both
  shas — `expectedTip`, the base that branch was recorded at, and
  `observedTip`, the observed HEAD itself, never the HEAD's parent, so the
  agent's top commit stays discoverable. Like `platform-preempt`,
  not a defect in the work. This is the only leg that writes the record: a wave
  that refuses to cherry-pick because another process holds a live claim on the
  tip reports `tipMoved` as a tick fact and writes nothing here, because nothing
  was discarded — the commit is still sitting on its worktree branch.
- `not-shipped` — the commit landed, passed every gate, and your own `shipped`
  predicate then retired none of it: it answered with an empty list, it threw,
  or it answered with a list the span cannot ship. Carries
  `mergedSha`, the commit the predicate declined; `touchedPaths`, bounded to
  200 entries keeping the head — the paths that commit touched, with
  `omittedPaths` counting the ones past that bound and absent when the list is
  whole; and `threw`, bounded to 4 KiB keeping the head — the message a
  predicate the engine could not read produced, a throw's own or the engine's
  sentence naming the tags it would not remove, and absent when the predicate
  deliberately named nothing, so a broken hook never reads back as a park. No reason vocabulary beyond that: the
  engine records that the chain said no, never why. This is what a chain reads
  instead of rebuilding "was the last attempt a park" out of the verdict log.

Every bound above marks its own elision in the persisted field — a truncation
marker in the captured text, `omittedPaths` beside the path list — so a cut
capture never reads back to the retry as a whole one.

Rendered, for the `gate-revert` variant:

```text
<prior-attempt>
A previous attempt at this work committed and was REVERTED by a gate.
Read the failure below and change your approach — do not blindly
reconstruct the reverted change.
Reverted at: afterCommit
Failing gate: tsc
Gate message: tsc failed (3 errors)
Gate verdict: type-error
Files the gate blamed:
  src/Dispatcher.ts
Gate details:
  src/Dispatcher.ts(412,7): error TS2322: ...
Reverted change digest (git show --stat):
  build: wire prior-attempt persistence
   src/Dispatcher.ts | 48 ++++++++++++++++--
   1 file changed, 44 insertions(+), 4 deletions(-)
Recorded 2026-03-04T11:22:31.004Z, trunk tip 9f2c1ab, tick 4f1c8a62-3d55-4a1e-9b70-2c6e8d4a7f13.
</prior-attempt>
```

Like `<harness>`, this is dispatcher-owned and structural — there is **no
`{{token}}` for it** and you don't reference it in `promptArgs` or the prompt
file. For `gate-revert`, everything the gate returned feeds the block — write
`details` for the retrying agent to read (concrete paths and line numbers beat
narration), and the `verdict` and `failingFiles` lines appear only when the
gate authored them.

**Every record is anchored.** Whatever the variant, it carries `headSha` — the
trunk tip when the record was written — `at`, an ISO timestamp, and `tickId`,
the invocation that wrote it, rendered together as the block's last line. A
chain deciding "it bailed, and nothing has changed since" compares `headSha`
against the current tip, never the record file's mtime against a commit time.

`headSha` names the trunk the slot was cut from, not the code that ran: a
refilled wave runs the code it started on, so a predicate asking whether a
refusal came from *this* run's engine compares `tickId` — the same identity
that run's verdict carries, which is what joins the record to the run instead
of pairing a tip and a timestamp — rather than the tip. It is absent wherever
nothing named the writer: a record written before the engine stamped the
identity, or one a `Dispatcher` constructed without a `tickId` produced. A
predicate reading it treats absent as "some invocation this run cannot name"
rather than as a mismatch.

**A gate that authored a `verdict` keeps it on the record.** A `gate-revert`
record carries the failing gate's `verdict` (above, §2) verbatim beside its
`message`, absent when the gate authored none. A `shouldRun` deciding whether
to retry reads that field off `TickContext.priorAttempts` rather than
pattern-matching the rendered prose; the block renders it too, under its own
label beside the `message`, so the retrying agent reads the discriminant the
hook keys on rather than inferring it from the prose.

**A gate-revert record carries the gate's own attribution, never an inferred
one.** A `gate-revert` record carries the failing gate's `failingFiles`
(above, §2) verbatim, and its `blamesSpan` beside them — `false` when the gate
disowned the span, absent otherwise. The engine infers nothing from the paths:
a span's edits can red a file they never touched, so a `shouldRun` deciding
whether a wall is real reads what the gate *said* rather than what the two
path lists happened to overlap on. Both reach the block as well as the hook:
the blamed paths are listed under their own lead, and a `blamesSpan: false`
record is rendered as the revert plus the gate's disowning of it — in place of
the change-your-approach instruction an ordinary revert carries, which the
engine has no blame to justify here.

The carry is cross-process by construction — the record is persisted under
`.flume/prior-attempts/<keyspace>/` (gitignored, beside the baton;
`priorAttemptPath(flumeDir, ref)` is the exported rule, the ref pairing the
keyspace with the identity) and read back by the
next `flume tick`'s fresh process. That same read hands every record to your
hooks as `TickContext.priorAttempts`, keyed by the keyspace and identity each
record was written under — `entry:<tag slug>` for a fanout record,
`phase:<phase name>` for a singleton one, your spelling of that name rather
than the slugged stem the file sits at — so a
`shouldRun` or `promptArgs` reading one — the gate's own attribution included —
never opens the directory itself. The join is the package's, not yours:
`api.entryAttemptKey(entry)` spells the key for a queue entry you hold,
`api.phaseAttemptKey(phase)` for a singleton phase's own record, and
`api.recordAttemptKey(record)` for a record you pulled back out of the map — so
nothing outside the engine composes `<keyspace>:<identity>` by hand, in either
keyspace. Two spellings sit underneath that, for a chain reading the store as a
directory rather than through the map: `api.priorAttemptsDir(flumeDir)` is
where the records and their reverted-file snapshots live, and
`api.slugify(tag)` is the one tag-to-stem rule their filenames use — the same
rule a fanout worktree and branch are named by, so the record and the worktree
for one entry cannot disagree. A chain composing either out of literal
segments is keeping a second copy of a layout the engine spells itself.

The block is **absent on a first attempt** (no false signal), and a record
clears two ways: an attempt that **ships clean** retires its own, and a
**fanout wave's queue read** retires every entry-keyed record whose tag the
queue no longer carries. That second clear runs before selection, so an entry
you dropped or renamed in the queue leaves nothing behind for a later tick
to read — the retry those records were written for is never going to happen.
The wave names the keys it cleared on the tick verdict
(`clearedPriorAttempts`, absent when it cleared none — the same
`entry:<tag slug>` keys the map uses); a singleton phase's own record is
outside that sweep, since no queue entry governs it, even where its name slugs
onto a tag the queue has dropped.

## 6. The foundations governor (`forkResolver`)

A `gate: open` entry means "schema-valid, not blocked by a sibling entry." It
does **not** mean "the product/UX decision this work rests on is settled." When
an entry cites a spec section whose decision is still an open question, building
it ships a surface onto an undecided foundation. The foundations governor closes
that gap.

Two pieces wire it up:

1. **Plan declares the dependency.** A pending entry whose work rests on an open
   question carries `dependsOnForks: ["slug", ...]` — opaque slugs your project
   uses to key its open questions. The entry is skipped while any slug is
   unresolved, regardless of gate kind, and picked up automatically once they
   resolve. No new gate state; foundations cross-cut the gate. The declaration
   is inherited the way a gate is: a slug named once on a goal holds every
   entry under it, whatever each descendant's own gate says.

2. **The chain supplies a resolver.** `DispatcherOptions.forkResolver` answers,
   per repo, "is this slug resolved?" The runtime is format-agnostic — it never
   reads your open-questions file itself; it calls your predicate. A chain that
   supplies no resolver is unaffected (every fork is treated as resolved).

```ts
// Where you construct the Dispatcher / assemble DispatcherOptions.
forkResolver: (repoRoot: string) => {
  const text = readFileSync(
    join(repoRoot, ".flume/plan/open-questions.md"),
    "utf8",
  );
  return (slug: string) => {
    // Match `(slug` at a boundary — tolerate `(slug)`, `(slug,`, `(slug —…`,
    // but never let a short slug match a longer one (`(foo` ≠ `(foo-bar`).
    const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\(${esc}(?![-A-Za-z0-9])`);
    const line = text.split("\n").find((l) => re.test(l));
    // Fail OPEN: an absent slug (answered and deleted) or a typo must never
    // permanently wedge its dependents — treat it as resolved.
    return !line || /\bRESOLVED\b/.test(line);
  };
};
```

**Fail open, never closed.** The recommended resolver treats an **absent** slug
as resolved (a fork answered and removed should _unblock_ its dependents) and an
**unknown/mistyped** slug as resolved (a bookkeeping error must never block the
loop forever). Every degradation is a _missed block_ — a surface that builds one
tick early — never a stuck loop. The runtime takes no position here; the bias
lives in your resolver.

**What happens when an entry is fork-blocked:** it is simply not selected this
tick. The dispatcher builds a foundation-settled sibling instead
(skip-to-settled); if _every_ `open` entry is fork-blocked, the tick idles with
no commit and the phase advances — a loud, visible signal (in `flume status`)
that the next move needs a human decision, which is strictly safer than shipping
onto sand. A fork-blocked entry is never marked failed and never reverted.

## 7. Capability gating (`requiresCapability`)

A `gate: { kind: "requiresCapability", capability: "docker-host" }` entry is
pickable only when the chain has asserted that capability. Unlike the
foundations governor (§6), which cross-cuts every gate kind, this is a gate
kind itself — mutually exclusive with `open`, `blockedBy`, `parked`,
`deferred`.

Two pieces wire it up:

1. **Plan declares the gate.** An entry whose work needs an environment fact
   the runtime cannot assume — a running daemon, a bound port, a mounted
   volume — carries `gate: { kind: "requiresCapability", capability: "..." }`
   instead of `open`.
2. **The chain asserts what's available.** `Chain.capabilities?: string[]` —
   the environment facts this chain has verified. `chain.ts` is TypeScript,
   so it may probe the environment at load time:

```ts
import { execFileSync } from "node:child_process";

function dockerHostAvailable(): boolean {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const chain: Chain = {
  phases: [plan, build],
  humanOnly: [],
  capabilities: dockerHostAvailable() ? ["docker-host"] : [],
};
```

An entry gated on an unasserted capability is skipped, never silently —
`flume status` names the missing capability so a human sees why the queue is
stuck on it, rather than reading a bare `hibernating`/`awake` line and
guessing.

A chain asking the dispatcher's own question — would this entry be picked
right now — calls `api.isPickableNow(entry, queue, isForkResolved?, capabilities?)`
rather than walking the gate kinds itself: one answer over every axis at once
— the declared forks through your `forkResolver` (§6), the gate kind, a
`blockedBy` entry's blockers against the queue it sits in, a
`requiresCapability` entry's capability against the set the chain asserted,
and the same four over every ancestor the entry's `parent` chain names, since
an entry inherits its ancestors' gates. A hook that wants *this* tick's answer reads `ctx.pickable`, which
is the same predicate already applied by the dispatcher (§1). The function is
for an entry the chain is holding but has not queued — a producer deciding
whether the entry it is about to write would be buildable, or blocked on a
fork nobody has resolved.

`queue` is the listing the entry sits in, and a blocker tag it does not hold
counts as landed: an entry leaves the queue when it ships, so you hand the
queue rather than a set of tags you watched ship. Hand the listing an entry
*would* join when it is not queued yet; a listing with none of its ancestors
answers over the entry's own gate alone.

That reading is what keeps a restored or relocated queue runnable, and the
price of it is that a misspelled blocker reads exactly like a shipped one. So
the dispatcher reports the half the gate switch throws away:
`TickResult.unresolvedBlockers` names every blocker tag this tick's selection
found no queue entry for, deduped and sorted, `[]` on a queue whose blockers
all resolve against it. The entry declaring one stays pickable — nothing is
held back — so a `handoff` that wants a queue typo to stop the run rather
than ship through it reads that set beside `pickableAfter`, the same way it
reads `refusedTags` and `claimedTags`. The engine states the fact and no
verdict on it: a tag that resolves to nothing is a typo in one queue and a
hand-trimmed backlog in the next.

`backlog-groomer-chain.ts` uses the same gate kind for a non-infrastructure
capability — a backlog item can require `"ops-access"` just as easily as a
docker host; the engine's mechanism doesn't care what the string names, only
whether the declaring chain asserts it.

## 8. Reading tick history: `readTickVerdicts`

Every tick that actually runs a phase writes one **verdict** — a facts-only
record of what happened: phase name, entry tags, committed/no-commit class,
every gate that ran (name, ok/fail, message, and for a failing gate its
`details` — e.g. a writable-paths violation's offending paths), shipped
tags, and (fanout) each provisioned entry's cherry-pick/merge fate. The
engine writes it; nothing in the shape says what the facts *mean* — no
`park`, no `bail worth waking for`. That interpretation is the chain's job.

`readTickVerdicts(flumeDir, n?)` (exported from `flume`, alongside the
`TickVerdict` / `ReportedGateResult` / `TickVerdictMergeOutcome` /
`MergeOutcome` types it returns) reads the last `n` verdicts, oldest first,
from the bounded on-disk history log — default `n` is the log's own cap
(200). Absent history reads as `[]`, and a corrupt line is skipped rather
than thrown. A log that is **present and unreadable** throws instead: "no
history" and "a repo that has never ticked" are the same answer, so a chain
that rendered it would be stating something it never observed. Handle it, or
let it end the tick.

A chain that wants a phase's prompt to carry recent tick history renders it
itself, from `promptArgs`:

```ts
const factory: ChainFactory = (flume) => {
  const { readTickVerdicts } = flume;

  const plan: Phase = {
    name: "plan",
    // ...
    async promptArgs(ctx) {
      const recent = await readTickVerdicts(ctx.flumeDir, 5);
      const lines = recent.map(
        (v) =>
          `${v.phaseName}: ${v.committed ? "committed" : (v.noCommit ?? "no-op")}` +
          (v.shippedTags.length ? ` (shipped ${v.shippedTags.join(", ")})` : ""),
      );
      return { RECENT_TICKS: lines.join("\n") || "(no prior ticks)" };
    },
  };

  // ...
};
```

`readLatestVerdictsSync(flumeDir)` is the other read of that log: not a window
of the last `n`, but the **latest verdict per phase**, keyed by phase name, and
synchronous. That is the shape a `shouldRun` can use at all — the predicate is
synchronous by contract (§1), so the async window above is unreachable from it
— and it is what a phase asking "what did my own last tick do" reads instead
of scanning the history itself. Absent history reads as an empty record, a
corrupt line is skipped the same way, and a log present but unreadable throws
for the same reason.

Whether to render history at all, how far back, and what to do with a
reverted tick's `gateResults[].details` (surface it verbatim? summarize it?
ignore it?) are the chain's calls, not the engine's — same split as every
other prompt-args decision (§1).

## 9. Supervisor policy (`supervisorPolicy`)

`flume loop`'s supervisor runs a deterministic-failure safety net around every
tick, singleton and fanout alike. It accounts for every failure fact
the tick verdict records, keyed by **stage-tagged signature** — `provision` (a
pre-tick worktree sweep, create, or `setupWorktree` throw), `render` (a prompt
that refused to render, so no agent ever read the entry), `merge` (a cherry-pick
conflict or a dirty trunk refusing the pick), `gate` (a gate revert), `ship`
(the chain's own `shipped` predicate *throwing* over a span that landed —
never one that deliberately returned `false`, which is a verdict rather than a
failure), and
`platform` (an agent that failed for non-work reasons — a crash, an OOM kill,
an expired login, a spent cap — keyed by its preempt class), and `exit` (a
child that exited non-zero without writing a verdict at all — a refusal
raised before any account of the work existed — keyed by its exit code). The
two legs reach different failures: an entry a failure can be
**blamed** on is quarantined for the rest of the run, whichever of the first
five stages it failed at,
so the supervisor stops re-attempting a wall it already hit (entry-keyed,
so fanout's in practice), and a consecutive-identical-failure backstop aborts
the run outright when the same stage-tagged signature repeats with no clearing
tick in between — the non-entry-scoped class quarantine can't isolate, which is
a repo-level failure like `git worktree prune`, every singleton failure,
since a singleton tick has no entry to blame, *and* every `platform` preempt,
which belongs to the host rather than to the entry the slot happened to be
carrying: an expired login fails every tick identically, no retry this run can
make moves it, and holding the entry it struck first would isolate a healthy
one for the rest of the run. Every verdictless `exit` is non-entry-scoped for
a blunter reason: the child reported nothing, so which entry it was carrying
is not a fact the supervisor has.

Beside the net, the block carries the knobs that shape the run and the tick
themselves and have nowhere else to be set from a chain: how many tick
children the supervisor holds at once, how wide a fanout wave inside one of
them runs, how many of that wave's finished spans one merge carries, the
wall-clock cap on one agent invocation, the deadline on a gate invocation
every child the engine runs on its behalf arms, the paths the fanout partition
ignores, and the grace every process tree the engine tears down gets before it
stops waiting. Each knob ships as an engine default;
`Chain.supervisorPolicy` lets a chain choose otherwise:

```ts
const chain: Chain = {
  phases: [plan, build],
  humanOnly: [],
  supervisorPolicy: {
    quarantineScope: "none",
    abortThreshold: 5,
    maxTicks: 2,
    killGraceMs: 30_000,
    maxParallel: 2,
    mergeBatch: 4,
    tickTimeoutMs: 45 * 60_000,
    gateTimeoutMs: 20 * 60_000,
    partitionIgnore: ["pnpm-lock.yaml"],
  },
};
```

- **`quarantineScope`** — `"run"` (default): a tagged failure at any of the
  five entry-scoped stages above quarantines that entry for the rest of the run, under the key
  the failing tick reported — its slug plus a hash of its bytes in
  its queue file, so a re-scope on trunk is a new key and lifts the hold.
  A **render**-, **merge**-, **gate**- or **ship**-stage hold carries one
  expiry beyond
  the key: the trunk tip the placing tick reported. Each of those judged
  one tree — the prompt render read, the trunk the pick went onto, the tree
  the gate ran over, the declaration the `shipped` consult came from — so once
  a later tick reports a different tip that
  judgment is gone and the hold lifts on its own. That is what makes a gate,
  or a `promptArgs` or `shipped` hook that threw, fixed on trunk mid-run reach
  the entries
  it would now pass, instead of waiting for a restart
  ([*Where the chain lives*](#where-the-chain-lives)). A **provision**-stage
  hold has no such expiry: nothing landing on trunk changes what a worktree
  could not provision. Either way the lift is logged with the tips it
  compared. Later ticks skip a held entry without touching the queue, so a
  fresh run retries it from scratch. `"none"` disables quarantine outright: every
  entry stays pickable every tick regardless of an earlier failure. The
  consecutive-failure backstop below still applies either way — `"none"`
  only removes the per-entry isolation, not the run-level safety net. Bound
  **once per run**: the quarantine set is accounting that accumulates across
  the run.
- **`abortThreshold`** — the number of consecutive ticks the same
  stage-tagged failure signature must repeat, with no clearing tick
  between them, before the supervisor aborts the run rather than spending
  the remaining `--max` ticks on a signature that has already repeated.
  Unconditional where the mount-dead abort is not: a repeated signature is
  the run's own accounting, with no tip to re-read it against. Default 3. Bound **once
  per run** too: the streak is accounting that accumulates across the run.
- **`maxTicks`** — how many `flume tick` children the supervisor holds at
  once. Default 1, which is the serial loop: one phase tick at a time, and
  every consumer's behavior until it declares otherwise. Above one, the
  supervisor starts one child per awake phase that has none of its own in
  flight, in the order `phases` declares them, until this many are running —
  so declaration order is the priority when the budget is shorter than the
  baton, and a phase never gets a second child while its first is still
  going. What keeps siblings off each other is engine mechanism, not this
  number: the entry claim, the ship lock and the worktree lock
  (`spec/loop.md`, "The ship lock and the worktree lock — sibling
  ticks take turns at git"). Raise it when the
  chain has phases that genuinely do independent work — a queue-deriving
  phase beside a shipping one — and leave it alone when every phase writes
  the same files. Price it before raising it: every child it holds is another
  agent resident at the same instant, and the host is a bound nothing in this
  block checks ([*What a wave costs in memory*](#what-a-wave-costs-in-memory)). A positive integer; anything else refuses the chain at
  load rather than at the boundary where a supervisor holding no child would
  read the standing flags as an orphaned baton. Distinct from `flume loop
  --max N`, which is how many children the run may start in *total*. Bound
  **once per run**: the supervisor is the one process that never reloads.
- **`killGraceMs`** — milliseconds between the `SIGTERM` the engine sends a
  process tree it is tearing down and the `SIGKILL` that follows. **Every**
  such teardown, not the agent tree alone: the agent tree a signalled `flume
  tick` started, a gate's child past `gateTimeoutMs` below, and an
  inline-exec span of a prompt render past its output cap (§5) — one
  declaration for how long a signalled child gets, whichever child the engine
  is signalling. On the signalled tick it is the window an agent
  mid-invocation gets to finish writing under the state root.
  A tree that exits on the `SIGTERM` never reaches it. It is the **one timer
  over a signalled run**: a `flume loop` signals its tick child's group and
  waits on that child unbounded, because the agent leads a group of its own
  and a timer at the supervisor would kill the child before its escalation
  reached that agent (`spec/loop.md`, "The loop lock and the tip claim"). So
  this is what a `Ctrl-C` costs when a well-behaved-but-slow agent is what
  holds it up; a tick wedged past its own handler holds the run open instead
  of releasing over a live writer, and the operator kills it — the next
  acquirer's liveness probe reclaims the claim. Default 5000. POSIX only:
  win32 maps `SIGTERM` to `TerminateProcess`, which runs no handler, so there
  is no disposition for a grace to bound. Read **per tick**, because the timer
  belongs to the process that can see the tree it is timing: a `flume tick` —
  bare or loop-spawned — signals the agent it started, and the supervisor
  above it holds no grace of its own.
- **`maxParallel`** — how many entry ticks one fanout wave starts at once.
  Default 4. The partition (§3) decides which entries *may* share a wave —
  disjoint declared files — and this decides how many of that set actually
  run together; the rest wait for the next wave. Lower it when the agent seam
  is rate-limited or the machine has fewer cores than the wave has entries,
  raise it when ticks are cheap and cherry-picks land clean. Cores are rarely
  the scarce resource, though: a wave's agents are a memory term the host holds
  all at once, and this number is what multiplies it ([*What a wave costs in memory*](#what-a-wave-costs-in-memory)). A singleton
  chain never reads it. A positive integer; anything else refuses the chain at
  load, because a wave that may open no slot picks nothing from a queue that
  was ready and every tick of the run reports it as a quiet no-op. Read **per
  tick**.
- **`mergeBatch`** — how many of a wave's finished spans one merge carries.
  Default 1: a merge per span, which is the serial carry and every
  consumer's behavior until it declares otherwise. Above one, the spans
  waiting on the ship lock at that moment are cherry-picked in order onto
  **one** candidate and the `afterMerge` gates run once over it, so a wave of
  N entries pays one gate run instead of N, and a green batch ships in one
  ledger commit and one fast-forward; a red batch, or a conflict while
  picking, discards that candidate and re-merges its spans one at a time so
  blame and revert stay per entry (`spec/worktrees.md`, "Batched merges"). Raising it is
  necessary but not sufficient: the phase batches only where **every** one
  of its `afterMerge` gates declares `batches: true`
  ([*Reading a batched merge*](#reading-a-batched-merge)), and one gate
  without it holds the phase to a span per merge whatever this says. Raise
  it where the `afterMerge` gates are the expensive part of a wave — a full
  suite on trunk — and leave it alone where they are cheap, since a red
  batch costs one gate run more than merging serially would have. A positive
  integer; anything else refuses the chain at load rather than clamping,
  because a chain that asked for a batch and silently got the serial carry
  reads as a correct loop. Read **per tick**.
- **`tickTimeoutMs`** — wall-clock cap on one agent invocation, in
  milliseconds. Default unset: **no cap**, which means the only brake on a
  runaway invocation is an operator watching verdict lines. Exceeded, the
  invocation is aborted and the tick records the abort like any other failed
  tick, so the signature accounting above sees it and the run's `--max`
  budget is not burned silently against a hung agent. Derive the value from
  measured invocations with headroom over the observed maximum — a cap set at
  the maximum kills the next slow-but-healthy tick. Read **per tick**.
- **`gateTimeoutMs`** — wall-clock deadline on **a gate invocation**, in
  milliseconds, armed by every child the engine runs on that gate's behalf:
  the command a `shellGate` declares, the tool a shipped runner spawns, the
  provisioning a base run lays down, and every `git` invocation a gate drives
  through `api.git`. Default unset: **no cap**, the same posture
  `tickTimeoutMs` takes, so a gate that never settles holds its tick — and
  the slot, and the worktree lock — until an operator notices. A gate that
  has not settled by the deadline loses there: the child whose spawn armed it
  is signalled `SIGTERM` and `SIGKILL`ed `killGraceMs` later, and the gate
  fails the way a gate that threw does, with a row naming the deadline and
  that command. The refusal belongs to the gate invocation rather than to the
  spawn, so a gate that reports its command's non-zero exit as an ordinary
  verdict cannot absorb it and report green over a child the engine killed.
  What breaches is the gate, not the child: a command that exited inside the
  deadline while something it spawned kept the captured pipe open loses the
  gate exactly as a command that never exits does, which is the hang this
  knob exists to bound. And the gate fails *at* the deadline rather than
  waiting on the child it signalled, so that child can outlive its gate's row
  by up to `killGraceMs`. **A bound on the gate, not a ceiling per child**:
  every spawn arms the deadline afresh and no arming is dropped before the
  gate rules, so a gate running several children in sequence is bounded by
  this number measured from its *first* spawn — set it where no healthy run
  of the whole gate can reach it, not at the measured maximum, since the same
  number has to clear the host that is twice as slow today. Read **per
  tick**.
- **`partitionIgnore`** — globs, matched by the same matcher `writablePaths`
  goes through (§1), whose paths never count toward the fanout partition's
  collision set. Default `[]`, byte-identical to no filter. A file every
  entry touches — a lockfile, a generated index, a shared changelog —
  otherwise collides with every other entry and serializes each wave down to
  a single tick; naming it here keeps the wave wide. This widens only what counts as a *collision*, never a
  permission: the fence, the write guard, and ship detection all still read
  that path in full (`spec/pending.md`, "Fanout partition — disjoint touched
  paths"). Read **per tick**.

Every field here is optional and independent; a chain declaring none gets the
engine defaults, byte-identical (`spec/loop.md`, "Repeated identical
failures — quarantine, then abort").

**The fields split into two binding classes, and a self-editing chain feels
the difference.** Each bullet above says which class its knob is in; what the
class costs is the same either way.

A field **bound once per run** is resolved by `flume loop`'s supervisor in its
own process before the first child, and nothing re-reads it between ticks — so
a tick that commits a changed value is governed by the old one until the
operator restarts the loop, with no indication the new declaration was
ignored. That is the point rather than an oversight: a once-per-run knob
governs accounting that accumulates across the run, and a mid-run change would
rewrite the rules the accumulated counts were gathered under.

A field **read per tick** is taken straight off the tick's own resolved chain
— the dispatcher reloads `chain.ts` fresh every tick and a per-tick knob
accumulates no run-scoped state — so a mid-run change governs from the next
tick onward (`spec/chain.md`, "Supervisor policy is a chain-overridable
default").

A chain that fails to load at supervisor start takes the run with it: the
supervisor resolves the chain in its own process for the phase order it
schedules by, so there is nothing left for a default to apply to. The run ends
mount-dead (exit `69`) naming the load error, before any child — a chain that
will not resolve in the supervisor's process will not resolve in a child's
either, and over an empty baton there is no child that would have reported it
at all.

### What a wave costs in memory

**Neither knob that widens a run prices it.** How many tick children the
supervisor holds and how wide a fanout wave runs — the two numbers above —
schedule work; nothing in the loop asks whether the host can hold what they
scheduled, and nothing refuses a number that cannot. A host out of memory is
the kernel's call, taken on resident size against whatever is largest — so the
casualty need not be the tick that over-committed, and the loss arrives outside
every accounting this section describes: no verdict, no failure signature, no
quarantine, no `abortThreshold`. A wave sized past its
host does not degrade into a slower wave; it takes a process out. Size both
numbers against a measurement.

**What one in-flight tick holds.** Three terms, and they do not multiply
alike:

- One `flume tick` child per scheduled slot — a node process holding the
  resolved chain, linear in the child count.
- **One agent invocation per in-flight entry.** This is the term the two
  numbers multiply: a fanout tick holds a wave's width in agents at once, a
  singleton tick holds one, and the supervisor holds as many of those ticks as
  it was given. The ceiling is therefore their product where every scheduled
  phase is fanout, and the width plus one per further child for the shape most
  chains actually run — one fanout phase beside singletons.
- **The gates, split by their `when`.** An `afterCommit` gate runs in its
  entry's own worktree while siblings run theirs, so it multiplies with wave
  width exactly as the agents do — which is the memory half of why cheap
  structural checks belong there and expensive ones do not (§2). An
  `afterMerge` gate, and the judge that drives the consumer's `runner` after
  it, runs under the ship lock: **one suite at a time, whatever the wave's
  width** (`spec/loop.md`, "The ship lock and the worktree lock — sibling
  ticks take turns at git"). That lock is the only thing bounding the largest
  term there is.

**Worked example: flume's own chain, on the host that found the edge.** 11 GB
of RAM, 20 cores, `{ maxTicks: 2, maxParallel: 2 }` — a two-wide build wave
beside one plan slice, three agents live. Peak resident, measured on that host:

| What | Peak RSS | Multiplies with |
| ---- | -------- | --------------- |
| `flume loop` supervisor | ~170 MB | nothing — one per run |
| `flume tick` child | ~165 MB | `maxTicks` |
| a `claude -p` agent | 270–300 MB, rising with the context the tick accumulates | in-flight entries |
| `pnpm tsc --noEmit`, an `afterCommit` gate | ~550 MB for ~4 s | in-flight entries |
| `vitest run`, the `afterMerge` judge | **~3.2 GB across ~40 processes for ~3 min** | nothing — the ship lock |

The whole loop tree at that declaration — supervisor, two tick children, three
agents — measured 1.35 GB. The suite is more than double everything else in the
run put together, and it is the one term the two numbers do not reach: its
width is the test runner's worker pool, which flume's own `vitest.config.ts`
bounds at four for exactly this reason, and each worker's own subprocesses ride
on top of that. So the arithmetic that matters is a fixed suite plus a linear
agent term, never agents alone:

```
peak ≈ one suite + (agents × ~300 MB) + (ticks × ~165 MB) + supervisor
```

At `{ maxTicks: 2, maxParallel: 2 }` that comes to ~4.5 GB of 11 GB, which
leaves the host the editor and the two interactive sessions it was also holding
at ~300–390 MB each when these figures were taken. Two four-wide waves — back
when the judge suites could overlap, before the ship lock serialized them —
reached the OOM edge on this host twice, which is why the declaration says two
and not four. An eight-wide wave at `maxTicks: 3` admits 24 agents, 6–7 GB,
before one suite starts; a downstream operator who sized one that way lost the
supervisor to the kernel.

**Sizing yours.** Measure rather than derive, because only the linear term is
derivable:

1. Run at the defaults through a tick that reaches `afterMerge`, sampling the
   resident total of the whole process tree — `ps` summed over the process
   group, `/usr/bin/time -v` for one child's peak, or a cgroup's `memory.peak`
   for the lot.
2. Take the suite's peak as a floor the wave cannot amortize: one suite is the
   price of shipping anything at all, at any width.
3. Raise both numbers until that floor plus the linear agent term still leaves
   the host headroom for everything that is not flume.

A chain whose suite dominates gets more out of making the suite cheaper than
out of a wider wave — the wave multiplies the agents, and the agents were never
what filled the host.

## 10. Declaring an entry extension (`entryExtension`)

The engine's pending-entry schema is deliberately small: `tag` (identity),
`files` (the fence declaration), `gate` + `blockedBy` + `dependsOnForks`
(pickability), `kind` + `parent` (what the entry is in the queue's forest —
`work` is the dispatch unit and the only kind selection picks, `step` and
`group` are not), and the dispatcher-maintained `observedFiles`. That is
everything the engine mechanically consumes; it validates nothing else and
it renders nothing else. Whatever additional fields your workflow wants on
an entry — a summary, a spec citation, acceptance criteria — are yours to
declare.

`kind` and `parent` are the two the engine reads across entries rather than
within one, so they are judged by the whole listing: every `parent` names an
entry in the same queue, a `group` sits under a `group`, a `work` entry under
a `group`, a `step` under its `work` entry or another of that entry's steps,
and a `step`'s `blockedBy` names only steps of the same `work` entry — a
dependency reaching further out is declared on the `work` entry itself. No
chain of parents may run deeper than `Chain.maxEntryDepth`, a positive
integer defaulting to `4` (goal, epic, work, step); declare a different one
and every queue read this chain makes uses it. A queue breaking any of these
is refused exactly like a malformed entry, naming the file the offending
entry lives in — and your `pendingGate` takes the same cap as
`maxEntryDepth` so the gate and the dispatcher cannot disagree about which
queues are readable.

A `group` is also the one kind the engine retires on its own. No session picks
one, so no build commit can ship it: the ledger commit that ships a `group`'s
last descendant removes the `group`'s file too, and cascades as far up as the
emptying reaches — a goal whose last epic just emptied goes out in that same
commit. A `group` with any descendant still queued stays, and the read is over
the whole subtree rather than the children: a `group` whose `work` entry
shipped while a `step` of that entry did not is a `group` with a descendant in
the queue. So is a `group` nothing has been filed under yet — the kind is
declared, not read off whether an entry has children, and no ship emptied it.

Each field's declared type is a [Standard Schema](https://standardschema.dev)
validator (`~standard`) — zod ≥3.24, valibot, and arktype all publish one, and
a hand-written object works too. The engine never imports or merges your
schema object into its own; it only calls `~standard.validate` on it at parse
time. zod is what this doc's examples use because it's the ecosystem default,
not because the engine requires it.

Declare each field **once**, with both its validator and its prompt hint:

```ts
import { z } from "zod";
import type { EntryExtension } from "@dtmd/flume";

const entryExtension = {
  summary: {
    schema: z.string().min(1).max(200),
    hint: `"one-line what (≤200 chars)"`,
  },
  per: {
    schema: z.strictObject({
      path: z.string().min(1),
      section: z.string().min(1),
    }),
    hint: `{ "path": "specs/.../foo.md (the spec that justifies this work)", "section": "Section heading text" }`,
  },
} satisfies EntryExtension;

const myChain: Chain = {
  phases: [plan, build],
  entryExtension,
};
```

The single declaration drives both enforcement surfaces, so the prompt and
the parser cannot drift:

- **Validation** — the dispatcher *adapts* each declared validator (calling
  its `~standard.validate`, never merging its schema object) into the
  composed entry schema; `parsePendingQueue(files, entryExtension)` does the
  same in your own gates. The composed schema is strict: a field that is
  neither core nor declared fails loudly. (Silent stripping is how
  plan-authored fields would get destroyed when the dispatcher rewrites an
  entry's file on ship.) A validator's `~standard.validate` must be
  synchronous — `parsePendingQueue` cannot await it, and an async validator
  is refused at first parse, naming the field.
- **Rendering** — `renderSchemaForPrompt(entryExtension)` renders the core
  shape followed by each declared field as `"<name>": <hint>`, verbatim.
  Pass it through your plan phase's `promptArgs` exactly as before. The core
  shape's `parent` hint carries the rules the *queue-wide* read enforces —
  which kind may parent which, the depth cap, a step's blocker scope — since
  those sit on no per-entry validator and a producer judged by a rule it was
  never shown is judged by a schema it never read. A second argument states
  the cap: `renderSchemaForPrompt(entryExtension, maxEntryDepth)`, the same
  value you declare as `Chain.maxEntryDepth` and pass to `pendingGate`, so
  the prompt names the bound your own queue reads apply. Omitted, the render
  states the default `4` — which is the bound an omitted cap gives those
  reads too, so a chain declaring none has one number on both sides.

To read a declared field with types in your chain code, your own schema
object is untouched — call `.parse()` on it exactly as you would outside
flume, since you own that object and its concrete type:

```ts
const per = entryExtension.per.schema.parse(ctx.assignedEntry.per);
```

A chain that declares no `entryExtension` gets the bare core — entries
carry only the mechanical fields, and anything extra is rejected.

The extension isn't plan-build-specific machinery — `backlog-groomer-chain.ts`
declares its own, one field (`reason`), and validates a completely
different queue (`BACKLOG.json`, not the pending directory) against the same
composition. It calls `composePendingEntry(entryExtension)` and applies the
returned schema to each array element itself, because `parsePendingQueue`
reads a directory listing and that chain's queue is one file. Same composed
entry shape, no plan/build split in sight.

## 11. Refining the tag grammar

The engine requires of `tag` only what its mechanics need: a conservative
charset (letters, digits, `._()-`), no whitespace, and a length bound
derived from the tightest place the engine writes a raw tag into a
filename (a worktree/branch slug, a revert-note filename). That's
mechanical safety, not house style — `DAL-REWIRE(usp_Filter_Get)` validates
against the bare core.

A chain wanting a stricter convention (an ALL-CAPS naming scheme, a
required prefix, whatever your team's grammar is) declares it as a `tag`
entry in `entryExtension` — the one core field name the extension is
allowed to declare. It composes as an **intersection**, not a replacement:
both the engine's mechanical floor and your schema must pass, so your
refinement can only narrow the grammar, never widen past (or disable) the
engine's own safety check.

```ts
const entryExtension = {
  tag: {
    schema: z.string().regex(/^[A-Z][A-Z0-9]*(?:[-.][A-Za-z0-9]+)*(?:\([a-z0-9]+\))?$/),
    hint: `"ALL-CAPS-WITH-DASHES" | "TAG-NAME(slice)"`,
  },
  // ...your other declared fields
} satisfies EntryExtension;
```

`renderSchemaForPrompt` renders whichever constraint is actually in force —
the core hint alone with no `tag` entry declared, or the core hint plus
your refinement's `hint` when one is — so the plan prompt and the parser
never disagree about what a valid tag looks like.

`backlog-groomer-chain.ts` refines `tag` the opposite direction from
plan-build's ALL-CAPS convention above — lowercase-kebab
(`/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/`). Both refinements compose against the
identical mechanical floor; the engine has no opinion on case.

## 12. Declining one entry at selection (`refusesEntry`)

The gate kinds above are the *entry's* declaration of when it may be picked.
`Chain.refusesEntry` is the chain's: a predicate the engine consults for every
entry the gate switch (and this run's quarantine) has already cleared, at
selection time, before any worktree exists.

```ts
const chain: Chain = {
  phases: [plan, build],
  humanOnly: [],
  // Never re-dispatch an entry whose last attempt exited cleanly against the
  // entry as it still reads: the same dispatch against a declaration nobody
  // has reconciled is the same outcome, at full agent price.
  refusesEntry: ({ priorAttempt, declaredAs }) =>
    priorAttempt?.mode === "clean-exit" && priorAttempt.declaredAs === declaredAs,
};
```

That refusal lifts on exactly one thing: a producer rewriting the entry, which
re-keys it, or dropping it, which takes the record with it. It does *not* lift
because the tip moved — an operator commit, or a sibling entry shipping, would
otherwise re-offer the entry to a wave with nothing new to read. Key on
`headSha` instead when what your predicate is about really is the *tree* the
attempt read rather than the entry it was handed.

Answered `true`, the entry is held back from every pickable set the tick
reports — the wave's own batch, `TickContext.pickable`, and
`TickResult.pickableAfter` — and its tag is named on
`TickResult.refusedTags`. Answered `false`, nothing changes. Declaring no
predicate at all refuses nothing, and `refusedTags` is `[]`.

What the predicate is handed (`EntryRefusalContext`) is every fact the engine
already holds about the entry at that moment, so it reaches for none itself:

| Field | What it carries |
| ----- | --------------- |
| `entry` | The entry as this tick read it from the queue — tag, gate, files, and whatever your `entryExtension` declared. |
| `priorAttempt` | The entry's own latest prior-attempt record, or absent on a first attempt. The same record `TickContext.priorAttempts` carries under `entry:<tag slug>`, decoded by the engine's own reader. |
| `headSha` | The trunk tip this selection was taken at — the number to compare a record's `headSha` anchor against. |
| `declaredAs` | The entry **as declared** in the queue this tick read: its slug and a hash of its declaration, the same key the engine stamped on the record under `declaredAs` (entry-keyed records only; a singleton phase's record carries none). Compare the two to ask "is that record still about the entry I am holding" — equal means the record stands, different means a producer rewrote it. Both sides are the engine's own derivation, so your predicate never composes one. |

Three properties worth knowing before you declare one:

- **It runs at selection, not after dispatch.** A refused entry costs a
  predicate call, not a worktree and an agent invocation. That is the whole
  reason to prefer it over declining inside the agent's own tick.
- **It is consulted more than once per tick** — once for the set the tick
  opens on, and again for the post-tick `pickableAfter` the handoff routes
  on, that second pass judged against the tip and the records as they stand
  *after* the tick. Keep the predicate pure and cheap; it is not an async
  seam, and a predicate that throws fails the tick rather than being read as
  a refusal.
- **The refusal is yours, and so is what it means.** The engine reports which
  entries you held back and nothing about why — no reason field, no verdict.
  A `handoff` that wants to act on a refusal (wake a phase that can re-scope
  the entry, or hibernate rather than re-picking it) reads `refusedTags`
  beside `pickableAfter`.

## 13. Entries in flight (`TickContext.claimed`)

A fanout tick stakes a claim on each entry it carries — one file per entry
under the repository's git common dir — before it provisions that entry's
worktree, and drops it when the attempt ends, with the ship or with the
teardown. While a claim stands, the entry is that tick's.

Two things follow for a chain, and neither asks it to read the claims itself:

- **Selection skips a claimed entry**, exactly as it skips a quarantined one.
  The entry stays `open` in the queue on disk, so `pendingAfter` still carries
  it; `TickResult.claimedTags` names the entries held back that way, in queue
  order, beside `pickableAfter`. A `handoff` routing on "anything pickable"
  reads the two together, the same way it reads `quarantinedTags` and
  `refusedTags`.
- **A race the wave lost is reported too.** A sibling can stake an entry in
  the window between this wave's claims read and its own stake, after the
  batch is already drawn. The wave leaves that entry to its holder, and
  `TickResult.stakeLosses` — the same records on `TickVerdict.stakeLosses` —
  names each one beside the holder's own statement (`PidClaim`: the pid, and
  the instant it took the claim). Such an entry reached no agent, so it is
  absent from `entries` and in no tag list; it is never among
  `provisionFailures`, because losing a race to a sibling is neither a failure
  nor something this run should quarantine the entry for.
- **A producer phase is told which entries are someone's.**
  `TickContext.claimed` carries the same tags to a `promptArgs` builder, so a
  phase that rewrites the queue can render them for its agent. A tick whose
  own entry is in flight never sees it there: the set is the one the tick read
  before it staked anything.

What to do about a claimed entry is yours. The engine reports the set and
nothing else — waiting, filing a sibling entry, or saying so in the commit
body are all chain decisions, and the harness package makes one of them for
the prompts it ships. What the engine *will* do is refuse a ledger commit that
changed one anyway, where the chain attaches `pendingGate` at `afterMerge`
(above) — a re-scope that lands pulls the rug from under a wave already
building the entry as it was.

A claim left behind by a tick that died names a pid no longer alive, and the
next selection reclaims it; nothing has to be swept by hand.

**The tip has a claim of its own.** Beside the per-entry claims, one live
process at a time holds the trunk tip's — the serialization every write that
reaches the trunk passes through (`spec/loop.md`, *The loop lock and the tip
claim*). A bare `flume tick` started against a repository another run is
already ticking refuses on it and exits `1` rather than racing; a
loop-spawned child runs under its supervisor's claim instead of taking a
second. The refusal is `TipClaimHeldError`, naming the holder's pid — the
operational-refusal class on the api so a consumer branches with `instanceof`
rather than on the wording of a message.

## 14. Ordering the queue (`Chain.order`)

The gate kinds say *whether* an entry may be picked; `Chain.order` says in
what order the ones that may be picked are served. The engine holds the facts
and calls the hook at every selection — a wave's opening fill, each freed
slot's refill, a singleton tick's own read, and the post-tick set a `handoff`
routes on. Undeclared, the order is the queue's own: oldest filing first, then
tag.

```ts
// `priority` is a field this chain declares in its own entryExtension (§10),
// so it arrives as `unknown` on the entry and the policy narrows it here.
const rank = (entry: PendingEntry): number =>
  typeof entry.priority === "number" ? entry.priority : 0;

const chain: Chain = {
  phases: [plan, build],
  humanOnly: [],
  // Highest declared priority first. `sort` is stable and `ready` arrives in
  // the engine's default order, so a tie keeps oldest-filing-then-tag.
  order: (ready) => [...ready].sort((a, b) => rank(b) - rank(a)),
};
```

A policy that wants the queue's shape rather than one entry's field reads the
second argument. `OrderContext` is every fact the engine already holds at that
moment, so your hook reaches for none of it — no second `git log`, no
re-walking the forest, no reading the claims directory:

| Field | What it carries |
| ----- | --------------- |
| `queue` | The whole queue as this tick read it, every kind — so a policy can reach a ready `work` entry's `group` ancestry and its `step` descendants and sequence by the goal an entry serves. |
| `blockedBy` | The `blockedBy` graph resolved over `queue`: for each entry declaring blocker tags, the ones the queue **still holds**. A ready entry's own list is empty by definition; the rest of the graph is what tells you what shipping a ready entry unblocks. |
| `filedAt` | Tag → the unix second the ledger first carried it, the engine's own read off git and the default order's whole input. A tag absent from the map is one no commit has filed yet, which makes it the newest thing in the queue. |
| `inFlight` | The entries *this* tick is carrying at the moment of this selection — populated when a fanout wave refills a freed slot, empty at every other selection. Not the claimed set: an entry a sibling tick holds is already gone from `ready`. |

```ts
// Unblock the most work first: a ready entry that more queued entries are
// waiting on goes ahead of one nothing is waiting on.
order: (ready, { blockedBy }) => {
  const waitingOn = new Map<string, number>();
  for (const standing of blockedBy.values())
    for (const tag of standing)
      waitingOn.set(tag, (waitingOn.get(tag) ?? 0) + 1);
  return [...ready].sort(
    (a, b) => (waitingOn.get(b.tag) ?? 0) - (waitingOn.get(a.tag) ?? 0),
  );
},
```

Three properties worth knowing before you declare one:

- **It orders, never admits.** `ready` is every pickable `work` entry and
  nothing else — the gate switch, this run's quarantine, a sibling's claim and
  your own `refusesEntry` are all settled before the hook sees the set — and
  the return is exactly those entries, reordered. One added, dropped or
  repeated **refuses the tick**, naming the hook, before any agent runs: an
  order that silently drops work is starvation nobody sees. To hold an entry
  back, declare `refusesEntry` (§12); that is the hook with the vocabulary for
  it.
- **The return is read as a sequence.** Each entry a tick is then handed is
  the engine's own read of the queue, so a hook that copies or rewrites an
  entry on the way through still only orders it — it cannot swap the
  declaration the tick is dispatched against.
- **Pure and synchronous**, like `shipped`: a function of `ready` and
  `OrderContext`, so the order is reproducible from disk and a test drives it
  without a tick. It runs more than once per tick; keep it cheap, and note that
  a hook that throws fails the tick rather than being read as an order.

What the order decides, concretely: which entry a singleton producer sees first
in `TickContext.pickable`, which entries a fanout wave's batch is partitioned
out of (§3) and in what order a freed slot pulls, and the order
`TickResult.pickableAfter` reports to your `handoff`. What it does not decide
is parallelism — two entries that declare an overlapping file never run
together whatever order they are served in.

**The order the harness package declares.** Adopt the harness package and you
adopt its policy, unconditionally — `harness/order.ts`, four keys, applied in
turn:

1. **Work under an operator's goal, in the goals' order.** A goal is a root
   `group`, and the rank it carries is the operator's; goals sort by it, a goal
   carrying no rank last, ties on the tag.
2. **With everything that work is `blockedBy`.** A goal claims its own subtree
   and, transitively, every blocker standing outside it — serving a goal while
   leaving its upstream behind the rest of the queue would rank a goal nothing
   can progress. Upstream two goals share is served with the earlier of them.
   Work under no goal sorts behind work under every goal.
3. **Then the longest chain of work waiting behind an entry** — critical-path
   over the same `blockedBy` edges, counting `work` alone, so the entry whose
   delay costs the most sequencing goes first.
4. **Then the engine's own default:** oldest filing, then tag.

Nothing a producer files carries a rank, and where an entry came from orders
nothing: a downstream report is urgent because the operator ranks the goal it
sits under. The operator's lever is that `rank`, never a knob on the
declaration — a consumer wanting another policy declares its own chain
(`spec/harness.md`, *The phases*).

## Putting it together

```ts
const factory: ChainFactory = (flume) => {
  const { pendingGate, tscGate, vitestGate, eslintGate, shellGate } = flume;

  // ... phases defined here, composing with the destructured values ...

  const planBuildChain: Chain = {
    phases: [build, ...planSlices],
    humanOnly: [],
  };
  return { chain: planBuildChain };
};

export default factory;
```

Everything that needs an engine value lives inside the factory; anything
that does not — a `zod` entry extension, plain constants — can stay at
module scope. `examples/plan-build-chain.ts` is this shape end to end.

`phases` is the ordered list, and the order is the priority, by position
rather than by name (machinery never hardcodes a phase name). A bare `flume
tick` runs the first phase down the list whose flag is awake, and `flume
loop`'s supervisor starts one child per awake phase in declared order until
`supervisorPolicy.maxTicks` of them are running. At the default budget of one
that makes this list the whole schedule, so the phase that ships the product
goes first and the rest fill whatever room is left: plan-build leads with
`build`, its planners behind it. Which phase runs *after* which is a
different question, answered by each phase's `handoff` — plan-build's plan
ladder lives in one `nextPhase` helper, and reordering this list does not
move it.

`humanOnly` lists phases the dispatcher
cannot wake via another phase's `handoff` — humans wake them by touching
`.flume/awake/<name>` (or `flume wake <name>`). Reach for it when a phase
consumes something a human authors between runs, so waking it from a
sibling's handoff would only burn a tick. Plan-build declares it empty: each of
its three phases — `build` and the two plan slices — derives from disk, so
any of them is safe to wake autonomously.

## Where to look next

- [`examples/plan-build-chain.ts`](../examples/plan-build-chain.ts) — the
  flagship plan → build derivation chain this walkthrough quotes from.
- [`examples/backlog-groomer-chain.ts`](../examples/backlog-groomer-chain.ts) —
  the peer example chain: single-phase, no plan/build split, its own
  entry extension and tag refinement on the same engine. See the intro
  above for the framing.
- [`examples/minimal-chain.ts`](../examples/minimal-chain.ts) — the
  single-phase starter.
- [`harness/`][living-harness] in the flume repository — the harness
  package's source: the chain a consumer adopts instead of writing one, and
  the tree that moves first when the engine changes. Its contract is
  `spec/harness.md`.
- [`.flume/declaration.ts`][living-declaration] in the flume repository —
  the living reference for the *harness declaration*: flume's own
  environment, declared against the package it ships.
- [`docs/INTENT.md`](INTENT.md) — design rationale.
- [`docs/CLI.md`](CLI.md) — every `flume <subcommand>` with exit semantics.
- `src/Phase.ts`, `src/Gate.ts`, `src/Agent.ts`, `src/claudeCode.ts`,
  `src/sessionCapture.ts`, `src/terminalRender.ts`, `src/Prompt.ts`,
  `src/PendingSchema.ts` — JSDoc on these types is the authoritative
  reference once you're past this introduction.
