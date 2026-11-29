# Prompt rendering

Every tick invokes its agent on exactly one rendered prompt. This file governs how
that prompt is produced: the transformation pipeline in `renderPrompt`,
the reserved `{{FLUME_DIR}}` substitution, the two dispatcher-owned structural blocks
(`<harness>`, `<prior-attempt>`) the engine prepends, and the inline-exec transport —
including the standing rule that a prompt which cannot be fully rendered never reaches
an agent. Prompt *content* is a chain's business; prompt *assembly and refusal* are the
engine's.

## The render pipeline

The prompt file — `phase.promptPath` resolved against `configDir`, a relative
path beneath it and an absolute one as given — is read once per tick, with the
chain (`spec/loop.md`, *One tick is one fresh process*), and the render applies
four transformations to those bytes in fixed order:

1. `{{KEY}}` placeholders — matched as `[A-Z][A-Z0-9_]*` only (`PLACEHOLDER_RE`) — are
   substituted from the phase's `promptArgs(ctx)` map, merged with the reserved
   `FLUME_DIR` key.
2. `` !`cmd` `` inline-exec spans are evaluated in the tick's cwd and replaced by the
   command's stdout, trailing whitespace trimmed.
3. The `<prior-attempt>` block is prepended, when the dispatcher hands one in.
4. The `<harness>` block is prepended.

The resulting block order is `<harness>`, then `<prior-attempt>` (if any), then the
task body: what is enforced, then what failed last time, then the work.

The order is a pipeline, not four independent passes: each stage reads the previous
stage's output. A substituted value is therefore prompt text. Stage 2 scans the
*substituted* text, so an inline-exec span carried in by a `promptArgs` value is
executed, and — the same fact in the other direction — a span whose command contains a
placeholder resolves, because the placeholder was already replaced when the span runs.
A value substituted into a span's command is text in a shell string, nothing more:
the engine cannot know a placeholder was meant as one shell word, so the author
quotes it (`` !`cat "{{PENDING_PATH}}"` ``), and a path carrying a space or a
backslash reaches the command intact.
The engine neither delimits nor escapes what it substitutes by default: whatever a value
carries reaches the agent as prompt syntax, including text shaped like a structural block.
A phase that substitutes content it did not author — a spec section, a queue entry, a
diff — declares those keys as data (`Phase.promptDataKeys`), and the engine fences
where those values landed rather than editing them: a declared value reaches the agent
byte for byte, as the file holds it, and no byte of it ever executes. Which spans stage
2 finds is a fact about the template alone, so nothing a value carries can open, close,
extend or hide a span. A span the template wrote that reads no declared value is
evaluated or refuses the render; one whose text reads a declared value is skipped and
shown to the agent as its own command text. The pass-through stays the default for
every undeclared key: the chain says which values are data, the engine enforces it.

Both structural blocks are **dispatcher-owned and structural** — there is no `{{token}}`
for either in the prompt file, and no `promptArgs` key names, positions, or suppresses
one. A chain cannot opt out; a prompt file that never mentions them still gets them.

A placeholder with no matching arg refuses the render, naming every missing key, and
the prompt is never sent with an unsubstituted *placeholder*. The refusal is
`render-refused`, classified exactly as an unresolved span is: the entry's slot ends with
a persisted prior-attempt record and its siblings carry on — a render that does not
resolve is one outcome whatever refused it, and it never tears down the tick. A template
no arg can fill fails identically for every entry, which the repeated-failure backstop
answers (`spec/loop.md`, *Repeated identical failures — quarantine, then abort*).

> **Gap:** outside the grammar, a `{{token}}` that is not
> all-caps (`{{lower}}`, `{{Mixed}}`, `{{1ST}}`) is never a placeholder at all — never
> matched, never counted missing, shipped to the agent verbatim with no error — and a
> `promptArgs` key outside `[A-Z][A-Z0-9_]*` silently has no effect on the prompt.
> Neither side of that pair is loud.

## The reserved `{{FLUME_DIR}}` prompt arg

The dispatcher auto-injects the resolved flume state root into every prompt's
substitution map as `FLUME_DIR`. A prompt writes `{{FLUME_DIR}}/plan/pending/<tag>.json` with
zero chain boilerplate; a prompt that never references it is unaffected.

`FLUME_DIR` is **reserved and dispatcher-authoritative**: `renderPrompt` merges it after
the chain's `args`, so a chain-supplied key of the same name cannot shadow the resolved
root. The same value reaches gates as `GateContext.flumeDir` and phases as
`TickContext.flumeDir` — one root, four agreeing sites: the dispatcher-resolved root,
`GateContext.flumeDir`, `TickContext.flumeDir`, and the `{{FLUME_DIR}}` token (see
spec/chain.md for
`writablePaths`, which a chain roots at the state root through the offset the engine
reports on `FlumeApi.paths.stateRootRel`, never through an env read).

The point of the reserved token is to make state-root awareness a blessed affordance
rather than a reach into global `process.env`, and to remove the footgun where a chain
hardcodes `.flume/` while the dispatcher reads a relocated root.

## The harness block

`prependHarnessBlock` states, in the engine's own voice, what the
engine will enforce on this tick. It renders the phase name, the phase's `concurrency`,
the write fence, and the gates that run automatically after the commit — each as
`name (when)`, followed by `: <command>` when the gate declares one (`spec/chain.md`,
*The builtin gates*), or `(none)`. The command is the gate's own declaration rendered
verbatim, so what the agent is told it can run to check itself is what the engine will run
to judge it.

**Unscoped ticks** — singleton phases, and fanout ticks with no assigned entry — render
the phase's `writablePaths` under `Writable paths (anything else you modify will revert
the commit)`. That is the whole fence, and it is exactly what the guard enforces.

**Scoped ticks** — a fanout tick carrying an `assignedEntry` — render the same single
fence, *unless* the phase opted into entry-scoped narrowing
(`spec/pending.md`, *The entry-scoped write guard is opt-in*). Where it did, the block
renders two fences, because the guard then enforces two independent checks:

- **Effective fence**: `entry.files ∪ phase.entryChannelPaths`, stated as "your commit
  may touch exactly these; anything else reverts the commit whole".
- **Outer ceiling**: `phase.writablePaths`, stated as also enforced, independently — a
  path must clear both.

When the union is empty the fence renders `(none)` — a fence permitting nothing, which
the guard enforces literally: any path clearing the ceiling still reverts the commit.

The narrowing renders only where it is enforced. The rule is that the engine's one
authoritative prompt surface never misstates its own enforcement — so a phase that
narrows shows the narrowed fence, and a phase that does not shows the phase fence alone.
Both come from the same computation the guard consumes, so neither can drift from it.

The union is computed once and consumed by both the rendered fence and the
enforcing gate. The two can never state a different fence
because there is only one derivation. The agreement case is pinned
— a path the rendered fence names is accepted by the real gate, and a ceiling-only path
the fence omits is rejected by it — driving the real writer's output through the real
consumer rather than a fixture. The unscoped byte shape is separately pinned.

See spec/pending.md for `entry.files` and `phase.entryChannelPaths` themselves.

## The prior-attempt block

When a previous tick for the same entry (fanout, keyed by tag) or phase (singleton,
keyed by phase name) produced no usable commit, the next tick's prompt carries a
`<prior-attempt>` block immediately after `<harness>`. It is a mode-tagged record —
exactly one variant — rendered distinctly per mode so the retry reads what actually
happened instead of reconstructing a wall that may not exist.

The block's render slot is the prompt-surface half of this contract: the slot is
**absent entirely** on a first attempt (identity transform in
`prependPriorAttemptBlock`), so the engine never fabricates a retry record, and it is
cleared once an attempt ships. The carry is cross-process by construction — each tick is
a fresh process with no in-memory handoff, so the record is persisted to disk and read
back at the next render. That guarantee covers the engine's own block only: a chain
whose substituted values carry block-shaped text produces a look-alike the engine
neither adds nor removes (see *The render pipeline*).

What is forwarded is a **bounded digest, not a transcript**: enough that the retry does
not re-derive the same wall, never a session.

The mode union, its persistence, and what each mode means are owned by spec/loop.md; the
render is the only part stated here. `render-refused` — the mode produced by this file's
own refusal — is defined below.

## The rendered prompt is persisted before the agent runs

The dispatcher writes the fully rendered prompt — the exact bytes it hands to
`agent.invoke` — to `<flumeDir>/rendered-prompts/<timestamp>-<key>.md` before the
invocation begins. `key` is the slug of the phase name for a singleton tick and of the
entry tag for a fanout entry, the same slug rule prior-attempt records are keyed by
(`slugify`); the timestamp is the invocation's, so two ticks never
share a name and two entries in one wave differ by key. The tick verdict's invocation row
names the file as `promptPath`, relative to the state root (`spec/loop.md`, *The tick
verdict*), so a reader holding the verdict holds the input.

**Why the bytes, not a list.** A tick's write side is a declared fence: typed on the
phase, rendered into `<harness>`, enforced by a gate. Its read side is whatever the
renderer assembled from placeholders and inline-exec spans, and until that lands on disk
no artifact says what a tick saw — the session capture tees the agent's *output* stream,
and the prompt goes in on stdin. The prompt itself is the record. A path list with blob
shas would say less: an inline-exec digest has no blob to name, and a tracked path's
bytes at the span's base are already reachable through `baseSha` (`spec/chain.md`, *What
a gate receives*).

- **A fact about the input, never about the agent's reads.** What the agent opens after
  receiving the prompt is not observed, counted, or fenced. Doing so would mean
  interpreting tool calls in the agent's stream — provider vocabulary the engine does not
  carry (`.claude/rules/engine-boundary.md`, *Told, not inferred*). A chain that wants
  that reading decorates its agent; the raw stream already reaches decorators.
- **Absent when nothing was rendered.** A declined tick and a render-refused tick write
  no file, and their verdicts carry no invocation row — the row exists iff an agent ran.
- **A write failure refuses the tick before the agent runs** (`.claude/rules/engineering.md`,
  *Loud or nothing*): a tick whose record cannot be kept does not spend an invocation
  that would leave no trace of its input.
- **A prompt lives as long as something names it.** The directory is runtime-owned and
  gitignored; a rendered prompt is kept while a retained verdict row names it as
  `promptPath`, and never trimmed inside a live run's window, where a prompt no row names
  yet is spend the run's total does not carry (`spec/cli.md`, *`flume status` owes
  exactly this*). The bound is the verdict history's own, never a second retention
  setting beside it; a relocated state root carries the directory along.

## Inline-exec spans reach `sh` through stdin, never argv

An inline-exec span's spawn runs `sh` with **no command arguments** and writes
the span's command text to the child's stdin as UTF-8, then closes it. There is no argv
(`["-c", cmd]`) path.

Declared consequence, because it is a real semantic change rather than an accident:
**`sh` consumes stdin**, so a span whose command itself reads stdin sees EOF rather than
inherited input. No span in this repo's prompts or in either shipped example chain reads
stdin.

Each of the child's output streams is capped at 4 MiB (`INLINE_EXEC_MAX_BUFFER`),
enforced independently on stdout and stderr. `spawn` has no `maxBuffer`, so the cap is
enforced by hand: overrun kills the child and rejects — it never truncates silently.

Spans are matched by `!` — optionally followed by whitespace — then a backtick-delimited
command containing no backtick (`INLINE_EXEC_RE`); the captured text is trimmed before
execution. All spans in one prompt are evaluated in parallel. Replacement walks the
original string by computed offset, so two spans with identical text cannot alias.

## An unresolved inline-exec span fails the tick

A span that cannot be resolved — non-zero exit, spawn failure, `sh` not found, cap
overrun — **aborts the render**. The agent is not invoked. `InlineExecRenderError` names
every failing span's command text and its stderr, in its `message` as well as its
`failures` array, so a caller that only logs the message still surfaces the full picture.

There is no substituted marker (see "Why: the measured transport facts").

A tick that aborts at render classifies as the `render-refused` no-commit mode — a
member of the existing `NoCommitMode` union, not a parallel channel — so a chain's
`handoff` can tell "could not see" from "chose not to act". The dispatcher persists the
failing spans as a `render-refused` prior-attempt record at both the singleton and the
fanout callsite, so the retry's prompt says the prompt itself is broken rather than
implying the work was.

**Exit status decides, never output length.** An empty-but-successful command (`git diff`
with no changes) renders as the empty string and is not a failure.

## No cmd.exe on the inline-exec path

The gate-binary spawn path retries through a shell on a win32 ENOENT. That is correct
for gate binaries, where package-manager `.cmd` shims cannot be spawned directly and the
arguments are chain-authored flags.

It is wrong for shell script. The inline-exec spawn therefore does not share it — it runs
`sh` directly and a missing `sh` is a render failure, not a fallback. Sharing one helper
across two use cases with opposite interpreter needs is the defect; the helper stays for
gates, unchanged.

No inline-exec path can reach cmd.exe.

## Why: the measured transport facts

The governing rule: **a tick never runs on a prompt it could not fully render.** Prompt
rendering either produces the digest the chain declared, or it fails loudly before the
agent is invoked. No substituted marker, no empty string standing in for output that
never came, no fallback to a shell that cannot parse the language the command is written
in.

The cost of the alternative was measured: a prompt missing its digest blocks still reads
as well-formed, so win32 plan ticks oriented on blinded digests for the life of a loop,
invisibly. The only defence that had ever worked was a prose convention telling the agent
not to trust a block — narration holding a property no mechanism held.

The transport choice is settled by measurement, not argument (win32 + MSYS2 `sh.exe`):

- `execFile("sh", ["-c", cmd])` fails for **any non-ASCII byte anywhere in `cmd`** —
  bare, single-quoted, and double-quoted spans fail identically, and `é` fails as readily
  as `—`. Quoting is not implicated.
- The corruption is **not** byte encoding alone: under `LC_ALL=C.UTF-8` the bytes arrive
  intact and the command still fails. The damage happens inside MSYS2's re-parsing of the
  Windows command line, which Node cannot influence from the spawn side.
- `windowsVerbatimArguments` and `shell: true` both exit **0 with empty stdout** — the
  silent-wrong-answer mode, worse than a marker because nothing marks it at all.
- Passing the command via **stdin** or via a **temp script file** both return the exact
  expected output, non-ASCII intact.

Rejected, and why, so they are not re-proposed:

- **Locale or argv-encoding fixes** — measured non-viable above; the failure is in MSYS2's
  re-parse, not in the bytes.
- **Temp-script transport** — verified working, not chosen: it buys stdin passthrough that
  nothing needs, at the cost of temp-file lifecycle and cleanup-on-crash.
- **A per-span tolerance knob** (an optional-span syntax, or a chain-declared tolerated
  list) — every span in this repo's prompts and both example chains is a digest whose
  failure means a blind tick; none wants tolerance. Additive if a real tolerance case
  appears, speculative before then.

Under the engine/implementation boundary this is engine business: an implementation
cannot choose its own prompt-render transport, and the engine reports the fact (a span
did not resolve) that a chain would otherwise have to infer from prompt text.

The transport is pinned by the U+2014 repro and its
ASCII-hyphen twin — a non-ASCII case that passes on POSIX regardless pins nothing.
