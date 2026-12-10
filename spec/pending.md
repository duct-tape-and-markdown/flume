# The pending queue

The pending queue — the ledger — is the contract between a producer phase and a consumer
phase: a directory at `<flumeDir>/<Chain.pendingDir>`, one JSON file per unit of work, named
`<tag>.json`. `Chain.pendingDir` is a state-root-relative directory path, the `friction` idiom,
defaulting to `plan/pending` — a default the engine keeps because its own mechanics read the
directory and a tick cannot run without one (`.claude/rules/engine-boundary.md`, *Surface, not
prescription*). Every engine read of the queue — fanout selection, the post-tick re-read,
`flume status`, `flume check`, and `pendingGate` — resolves the one declared value; no site
carries its own copy of the default. Why a directory and not one array is *The ledger is a
directory — one entry per file*, below.

This file governs what the
engine owns in that shape, what a chain declares on top of it, how an
entry becomes pickable, how a picked entry's writes are fenced, how entries are partitioned
into a parallel wave, and what counts as shipping one. The engine validates and interprets only
what its own mechanics consume; everything else on an entry is chain-declared payload it passes
through untouched.

## The entry core

`PendingEntryCore` is a **strict** object — a field that is neither core
nor chain-declared fails validation loudly. Silent stripping is not an option: the dispatcher
rewrites an entry's file on ship, so a stripped field would be destroyed on disk.

- **`tag`** — identity. Appears in commit messages, worktree/branch slugs, and revert-note
  filenames. Grammar below.
- **`gate`** — a discriminated union controlling pickability: `open`, `blockedBy{tags}`,
  `parked{reason}`, `deferred{reason}`, `requiresCapability{capability}`. `blockedBy.tags` is a
  **non-empty** list of tags — a DAG with several parents is stated as such, never flattened
  into a spine of dependencies that do not exist. An empty list is a parse error, not an open
  gate: an author who meant to name blockers and named none gets a refusal, never a silently
  unblocked entry.
- **`dependsOnForks`** — array of opaque fork slugs, defaulting to `[]`. A cross-cutting
  pickability predicate, not a gate kind (below).
- **`kind`** — `work`, `step`, or `group`, defaulting to `work`. A `work` entry is the
  dispatch unit — one build session's job, and the only kind selection picks. A `step` is
  part of a `work` entry, with its own acceptance and tests, done in that entry's session
  and shipped by it. A `group` organizes — a goal, an epic — carries no `files`, is never
  picked, and ships when its last descendant ships. The kind is declared, never read off
  whether an entry has children: a group not yet decomposed has none and is still not work.
- **`parent`** — optional tag of the entry this one is part of. One parent per entry, so the
  queue is a forest. `parent` is containment only; precedence is `gate`, and a `blockedBy`
  on a `group` or `work` entry holds every descendant.
- **`files`** — `{ new: FileChange[], edit: FileChange[], retire: string[] }`, each `FileChange`
  a `{ path, description }`. The fence declaration and the partition input.
- **`observedFiles`** — optional `string[]`, dispatcher-maintained. Not authored by the producer
  phase.

The parsed type is `PendingEntry = z.infer<typeof PendingEntryCore> & Record<string, unknown>`:
extension fields are typed `unknown`, because the chain that declared them is the side that
knows their shape and narrows locally.

The queue's order is computed at every selection, never stored: the chain's `order` when it
declares one (`spec/chain.md`), and otherwise oldest filing first — the oldest commit that
added a file under the tag, read from git, so re-filing never moves an entry and one no
commit has added yet is the newest — then tag ascending. An empty directory, or an absent
one, is valid and means nothing pending.

## The queue is a forest

Plan decides how finely work is described and, separately, how much of it one session
takes: everything above a `work` entry organizes, everything below it is a step of that
session, so finer structure never means more sessions.

- A `group`'s parent is a `group`. A `work` entry's parent is a `group`, and it has no
  `work` ancestor. A `step`'s parent is its `work` entry or another of its steps.
- `parent` names an entry in the queue, and no chain of parents is deeper than
  `Chain.maxEntryDepth` (default `4`: goal, epic, work, step).
- A step's `blockedBy` names only steps of the same `work` entry; a dependency reaching
  outside it is declared on the `work` entry. The session does its steps in that order.
- No entry's `blockedBy` names an entry in its own containment — an ancestor or a
  descendant. An ancestor leaves the queue only with its last descendant, and a step
  leaves only in its work entry's session, so either edge waits on the entry waiting for
  it. An edge that breaks this rule and the step rule at once is refused for containment,
  because the step rule's remedy — declare it on the `work` entry — cannot place an edge
  that has no valid home.
- A `work` entry's footprint is its own `files` and its steps' together, for the partition
  and the fence alike.
- A queue breaking any of these is refused like any malformed queue (*Queue reads are
  strict*).
- A `group` leaves the queue in the ledger commit that ships its last descendant.

## Tag grammar is mechanical safety, nothing more

`TAG_PATTERN` admits letters, digits, and `._()-`, length 1..`TAG_MAX_LENGTH`. No whitespace, no
path separators. `TAG_MAX_LENGTH = 255 - 39`: 255 is the conservative shared filesystem
`NAME_MAX`, and 39 is the fixed scaffolding the revert note's filename wraps around a raw tag
(`<stamp>--<tag>--reverted.md`) — the tightest raw-tag consumer. Every other component that is
the tag or its slug alone (the commit-message token, the `slugify`d branch name and prior-attempt
key — `slugify` never lengthens) is looser, so this bound clears them too; a component composing
the tag with a second variable-length part — the friction harvest's stamped destination — is
bounded at its writer instead of inheriting the schema's. It is not the only ceiling a
tag meets: the worktree **directory** component answers to
git's own win32 worktree-path wall, which is tighter than `NAME_MAX` and independent of it, so a
schema-valid tag's raw slug can exceed it — `worktreeDirName` truncates and hashes to stay under
(see spec/worktrees.md). The arithmetic lives at the writer, not in a second copy here, and is
pinned against the real writer by a gate-revert on the longest tag the schema accepts.

Queue-wide **tag uniqueness** is the directory's: one entry per `<tag>.json`, so two entries
cannot share a tag. What the parse refuses is a file whose `tag` disagrees with its filename,
naming both — `cli`'s find-by-tag and the dispatcher's `blockedBy`/`shippedTags` lookups key on
the tag, and a file reachable under one name and claiming another resolves to the wrong entry.

Anything beyond this — an ALL-CAPS house style, a slug convention — is a chain's refinement,
declared in its extension. The engine has no stake in tag grammar it never parses.

## The ledger is a directory — one entry per file

One array was one file with every writer's hand in it. A producer rewrote the whole array to
add an entry; the ship rewrote it to remove one; a second producer running at the same time
rewrote it too, and git could merge none of that, since every edit touched the same lines of
the same file. One file per entry is the shape the package's records already take
(`spec/harness.md`, *Records as one file each*), applied to the queue: a ship deletes a file,
a producer adds or edits one, and disjoint files merge without a conflict. Two producers
editing one entry is the one collision left, and it is a real one — git refuses the pick, the
tick ends `tip-moved`, and the loser re-runs against the tip that won.

- **The listing is the queue.** Every `*.json` directly under `Chain.pendingDir` is an entry;
  nothing else is. Subdirectories are not walked, so a chain may keep sidecars beside the
  entries without the engine reading them as work.
- **Order is computed, never a position or a field** (*The entry core*). A producer that
  wants work sooner declares the structure the order reads — a goal, a dependency — never
  a number.
- **A ship removes exactly the shipped entries' files** — `git rm` in the ledger commit,
  alongside the records it moves — and edits no other file in the directory.
- **A parse failure names a file.** An entry that does not parse refuses the reads that act
  on the queue (*Queue reads are strict*, below) naming that file, and the producer whose
  fence covers the directory repairs that file; the other entries are the queue they always
  were.

## The chain-declared extension

A chain declares `Chain.entryExtension?: EntryExtension` — `Record<string, EntryExtensionField>`,
each field carrying **both** its validator and its prompt hint:

```ts
interface EntryExtensionField { schema: StandardSchemaV1; hint: string }
```

One declaration drives two surfaces: `composePendingEntry` builds the validator,
`renderSchemaForPrompt` builds the prompt's schema block. The prompt and the parser cannot
disagree, because there is only one declaration to disagree with. A chain declaring no extension
gets the bare core, and validates and renders as such.

- **The engine adapts, never merges.** `adaptStandardSchemaField` wraps each declared validator
  in an engine-instance zod position that calls `field.schema["~standard"].validate(value)`,
  re-raises returned issues with their own messages at their own composed paths, and returns the
  validator's **output value**. No chain-constructed schema object enters an engine schema graph.
- **The adapter is value-preserving, never a bare check.** Standard Schema returns `{ value }` on
  success precisely because validators transform — defaults, coercion, trimming. A verdict-only
  adapter passes every obvious test while silently dropping a `.default([])` field. The wrapper is
  `z.any().optional()` so the enclosing object defers to the validator's own verdict on an absent
  key rather than synthesizing its own "required" issue and discarding the validator's result —
  that is the mechanic defaulted fields depend on.
- **An extension may not shadow a core field**, with one exception: **`tag`**. A declared `tag`
  composes as an intersection with the core pattern, so a chain can only narrow the grammar,
  never widen past or replace the mechanical floor. The rendered schema block composes the same
  way — the tag line reads the core hint `AND` the chain's hint, so the prompt states whichever
  constraint is actually in force. Shadowing any other core field throws — a
  chain-config defect, not a `pending.json` defect, so it never becomes a `ParseResult` issue.
- **An async validator is refused, loudly, naming the field** (`AsyncEntryExtensionValidatorError`).
  `parsePendingQueue` is synchronous and feeds decision and rewrite paths; a `Promise` read as a result
  object has no `issues` and would accept everything. It surfaces at first parse, not at compose,
  because asynchrony is only observable by calling `validate`.
- **`StandardSchemaV1` is vendored type-only**, not depended on. The
  spec is published to be copied; zod ≥3.24, valibot, and arktype all publish `~standard` and
  unify structurally. `zod` stays a private engine dependency for the core fields — not a peer,
  not re-exported on `FlumeApi`. Putting a third-party library on flume's public surface would
  freeze its major for every bay that declares an extension.

**Why a validator protocol rather than a schema merge.** A merge reaches into zod's internal
protocol, so it holds only while both sides are the same physical copy. Measured against an
engine on 4.0.17: a bay on **4.4.3** composes and enforces correctly (a `^4.0.0` range skew is
benign); a bay on **3.25.76** composes *silently*, then every `safeParse` throws
`TypeError: Cannot read properties of undefined (reading 'traits')` from inside zod — and because
it **throws** rather than returning a failed result, it escapes the `ParseResult` contract
entirely, bypassing both the parse-failure path and `readPendingTolerant`'s declared degradation.
Loud, but naming neither the field nor the skew. The merge also bought nothing: extension fields
are typed `unknown`, so the engine derived no type information from the objects it held. What its
mechanics consume is a verdict, a value, and the field *names* (for strict unknown-key rejection)
— all three of which a validator protocol supplies without the engine ever holding the chain's
object.

## `files` is a prediction the scheduler consumes

An entry's **declared paths** are `files.new[].path ∪ files.edit[].path ∪ files.retire`. They are what the
entry's author committed to. Three mechanics read it: the fanout partition (below),
`pendingGate`'s fence pre-check, and — only where a chain opts in — the entry-scoped write guard
together with the prompt's effective-fence rendering, which share one derivation. **Ship
detection is not among them**, and that is the point of the section below: a prediction the
scheduler consumes cannot double as the evidence that the predicted work happened.

`files` is a **prediction, not a permission**. The producer declares what the work will touch —
accurately, neither defensively nor aspirationally. Over-declaring costs wave width, because the
partition treats a shared path as a collision; under-declaring costs the tick's span: a cherry-pick conflict, which the dispatcher
aborts, discards the work already done before it leaves the entry pending, and the retry
re-earns that span at full agent price. Where a phase may write is
`phase.writablePaths`, not any entry's business (see *The entry-scoped write guard is opt-in*).

## Pickability

One rule set, read by selection and by tooling alike. An entry is pickable when:

- **every `dependsOnForks` slug it or any ancestor declares is resolved** — read before any
  gate, so an unresolved foundation holds the entry whatever its gate says, `open` included;
- **its gate passes, and every ancestor's would too**: `open` passes; `blockedBy` passes iff
  every named blocker has landed; `parked` and `deferred` never pass; `requiresCapability`
  passes iff the chain asserts the named string.

**An entry inherits what its ancestors declare** (*The queue is a forest*), so a blocker or a
foundation declared once on a goal holds its whole subtree, and tooling and selection give one
answer. The exported predicate, `isPickableNow`, therefore reads the queue the entry sits in,
never a set of shipped tags kept beside it. A chain's `handoff` and `shouldRun` do not call it:
they read `TickResult.pickableAfter` and `TickContext.pickable`, the dispatcher's verdict with
the chain's resolver and capabilities already applied (`spec/chain.md`, *What a hook
receives*). Called with the default resolver and no capabilities, it answers differently for
any fork- or capability-gated entry.

**A blocker no queue entry carries counts as landed** — absence from the queue is how a ship
reads — so a restored or relocated queue stays runnable. Selection reports such tags on
`TickResult.unresolvedBlockers`, a fact a chain may refuse on: a misspelled blocker is then
visible rather than a silently open gate.

Selection additionally drops entries whose slug the supervisor quarantined earlier in the run
(spec/loop.md, *Repeated identical failures*); `pending.json` itself is untouched, so a fresh run
retries from scratch. The drop is **reported, never hidden**: `TickResult.quarantinedTags` carries
the tags selection skipped for that reason, and a wave that found nothing to run sets
`TickResult.nothingPickable`. `pendingAfter` stays the queue as it is on disk — a quarantined entry
still reads `open` there, and a chain that hands off on "anything open" without consulting
`quarantinedTags` re-wakes a phase that will pick nothing (spec/loop.md, *The no-commit
taxonomy*). Selection skips an entry another tick holds a claim on the same way, and
`TickResult.claimedTags` carries those (*Claims — an entry in flight is left alone*, below).

**Why `dependsOnForks` is a side-array and not a gate kind.** `gate` is a discriminated union —
one entry has exactly one gate state. An entry can simultaneously be `open`, rest on two open
forks, and later be capability-gated. Folding foundations into `gate` would force the producer to
choose which fact to record and lose the other. A composable array is strictly more expressive
for the same code. It defaults to `[]` — an entry none of whose ancestry declares a fork never invokes the
resolver.

## The fork-resolution seam

Resolution detection is consumer policy, **injected**, never baked into the engine.

- `DispatcherOptions.forkResolver?: (repoRoot: string) => (slug: string) => boolean` — returns,
  for a given repo, a predicate answering "is this fork resolved?"
- `ChainModule.forkResolver` of the same shape, carried on the chain factory's **return value**
  (`(api: FlumeApi) => ChainModule`), not a named module export — a named export cannot receive
  the API, and leaving it as one would preserve exactly the resolution path the plugin boundary
  removes. See spec/chain.md.
- The dispatcher resolves `chainModule.forkResolver ?? this.opts.forkResolver` **once per tick**
  (beside the `agent` override), calls it with `repoRoot`, and threads the resulting predicate
  into fanout selection. Selection is the sole site; a singleton phase does not pick from pending.
- **Default: every slug resolved.** A chain supplying no resolver, or an entry declaring no
  forks, never changes behavior.
- **The engine is format-agnostic.** It does not know that one project marks resolution with a
  `RESOLVED` token on the slug line and another uses an `OQ#` header. Encoding either would couple
  a generic harness to one project's prose format. The resolver is where that knowledge lives.
- **Fail-open is the resolver's contract, documented, not enforced.** The recommended resolver
  treats an **absent** slug as resolved (a fork answered and deleted must *unblock* its dependents,
  never wedge them) and an **unknown/mistyped** slug as resolved (a bookkeeping error must never
  permanently block the loop). The engine takes no position; it trusts the predicate.

## Environment-gated pickability

`gate: { kind: "requiresCapability", capability: string }` is pickable iff the string appears in
the chain's declared `Chain.capabilities?: string[]`. `chain.ts` is TypeScript, so a chain may
probe the environment at load time and assert a capability only when the probe succeeds.
Undeclared means nothing is asserted: a capability-gated entry stays non-pickable until the chain
names it.

The skip is never silent — `flume status` names every entry stuck on an unasserted capability and
the capability it wants (see spec/cli.md). The mechanism is generic by construction; no named
environment is an engine enum variant.

## Selection-time semantics

The governor runs **at selection time, before any agent is invoked or any worktree is created** —
the same place and shape as `blockedBy`. A blocked entry is simply not pickable this tick, and
three behaviors fall out of the one filter:

- **Skip-to-settled.** Selection filters the whole pending list before partitioning, so a blocked
  head entry is skipped and a deeper settled entry builds. No separate code path.
- **Idle, not build-laterally.** If every entry is blocked, `pickable.length === 0` and the phase
  returns the clean no-work outcome — no agent ran, so no no-commit classification applies —
  handoff advances the phase and the loop drains to hibernation. **A hibernating loop here is the
  intended signal**, not a fault: the next work needs a human decision, which is louder and safer
  than shipping onto an unsettled foundation.
- **Never failed, never reverted.** A blocked entry is not mutated, not marked failed, and burns
  no gate-revert. It is invisible to selection until its blocker settles, then picked up
  automatically on the next tick.

## Claims — an entry in flight is left alone

A build tick that selects an entry stakes `<git-common-dir>/flume/claims/<checkout>/<slug>` —
pid and instant, by exclusive create, under the same checkout segment its branch carries, so a
sibling checkout's claim on a tag of the same spelling never hides this checkout's entry —
before it provisions the entry's worktree, and removes it when
the attempt ends: with the ship, or with the teardown of an attempt that did not ship. The
claim is what a concurrent producer reads. While it stands the entry is someone's, and a
ledger commit that edits or removes the claimed file is refused by the pending gate's claim
check over the merged tree (*`pendingGate`*, below) — otherwise a re-scope pulls the rug from
under a wave already building the entry as it was.

- **Reported, never inferred.** `TickContext.claimed` and `TickResult.claimedTags` carry the
  set the tick read, so a producer's prompt renders it and a handoff routes on it; nothing
  re-reads the directory on its own.
- **Selection skips a claimed entry** as it skips a quarantined one; a claim held by a dead
  pid is reclaimed by the same liveness probe every engine lock uses (`spec/loop.md`, *Crash
  equals stop*).
- **A claim covers the entry's records.** A producer's window withholds a note, park, or
  record whose entry is claimed — it stays on disk for a later drain — and the claim check
  reads a claimed entry's note files as it reads its ledger file, so a drain cannot delete
  the park a build tick is rewriting or fold a note into an entry mid-flight. Prose telling
  the drain to leave them alone did not bind, here and downstream; the window does.
- **Only the claim is engine.** What a producer does about a claimed entry it would have
  changed — wait, file a sibling, say so in the commit body — is the chain's
  (`.claude/rules/engine-boundary.md`).

## Fanout partition — disjoint touched paths

`partitionByFileOverlap(entries, { maxParallel })` groups pickable entries into ordered batches
whose members have **disjoint `touchedPaths()` sets**, so a batch can run in parallel worktrees.
It is greedy: walk pending in order, place each entry in the first batch that has room
(`< maxParallel` members) and whose paths it doesn't collide with, otherwise open a new batch — so
a batch closes on capacity as well as on overlap. Not optimal by count, but stable and respectful
of pending order (*The entry core*). The wave opens on `batch[0]`; after that, each slot a finished entry frees takes the next
pickable entry disjoint from those still running.

`maxParallel` is the wave's width: the chain's `supervisorPolicy.maxParallel` where declared,
else `DispatcherOptions.maxParallel`, else **4**. A width that is not a positive integer opens no
slot, so it is refused where it is declared — at chain load for the chain's value, at
construction for an embedder's — rather than running a wave of nothing.

The disjointness input is deliberately **wider** than the fence input:

```
touched paths = declared paths ∪ (entry.observedFiles ?? [])
```

The declared paths are what the author promised; `observedFiles` is what a reverted attempt actually
touched. The partition needs the union — otherwise a retry rides the same wave as the entry it
already collided with. The write guard and ship detection deliberately do **not** consume
`observedFiles`: it feeds parallelism, not permission, and not proof of work.

**`supervisorPolicy.partitionIgnore` narrows the partition set, and only the partition set.** A
chain whose every entry legitimately touches one shared file — a per-member lock a ship re-pins,
a generated index — declares those paths (globs, matched by `matchesAny`, spec/chain.md) and the
partition treats them as touched by nobody: `partitionByFileOverlap` and the footprint recorder
both read `touchedPaths` through the filter. Without it every pair collides, the batch is one
entry wide regardless of `maxParallel`, and a full producer tick runs between every ship.
The declared paths themselves are untouched — the fence, the write guard, and ship detection see the
declared file exactly as before — so the knob can widen a wave but never a permission. The
residual risk is the one the dispatcher already bounds: two ships that do collide in the ignored
file cost one cherry-pick conflict and a re-pick, never a silent bad merge.

## `observedFiles` — the dispatcher's collision record

`observedFiles` is dispatcher-maintained, never producer-authored. It records the *actual* commit
footprint of an attempt that did not ship, persisted on the entry so the next partition separates
the retry from whatever it collided with — even where the declared `files` understated the reach.
It is written from three paths:

- an **`afterMerge` gate failure**, where the cherry-picked commit's diff is the footprint and
  trunk is reset;
- an **in-worktree `afterCommit` gate revert**, where the footprint is the reverted commit's
  touched paths;
- a **cherry-pick conflict**, where the un-merged worktree commit's diff is captured before
  the candidate is discarded — best-effort: if reading that diff fails, no footprint is recorded
  and the retry partitions on declared files alone. Nothing landed on trunk, so this is not a revert, but
  the collision record draws from every merge-stage outcome that carries a footprint — a conflict
  included, not gate failures and reverts alone.

All three land through the same wave-end `pending.json` rewrite, sourced from the wave's own verdict
records rather than a second bookkeeping map. A producer phase may carry or drop the field
freely — the dispatcher rebuilds it on the next failure.

## The entry-scoped write guard is opt-in, and off by default

**`phase.writablePaths` is the containment boundary.** It is a standing fact about the phase —
build writes code, a producer phase writes plan artifacts, neither writes spec — and it is
enforced on every tick, scoped or not. That is the guard's whole default behavior.

**Narrowing further to the assigned entry is a chain declaration**, `Phase.scopeWritesToEntry`,
default `false`. Undeclared, a scoped tick's write allowance is byte-identical to a singleton
tick's. Declared:

```
declared paths ∪ phase.entryChannelPaths          — the fence
with phase.writablePaths                            — the outer ceiling (both checks apply)
```

Why it is not the default: where a phase may write is a standing relationship between phases,
and `writablePaths` is where a chain declares it. An entry is a *work item* — pushing the write
allowance down into it makes the producer phase the authority over the consumer phase's
implementation, which is the lane inversion `.claude/rules/spec-plan-build.md` forbids
everywhere else. It also overloads one field with opposed pressures: `files` is simultaneously
the fanout partition's disjointness key (which wants a narrow, honest declaration) and a
permission whose under-statement reverts the commit (which wants a wide, defensive one). No
producer can satisfy both, and the failure is measurable — when one shared path entered
substantially every entry, mean first-batch wave width fell from 3.17 to 1.99 at
`maxParallel: 4`.

The capability stays because a chain may legitimately want blast-radius bounding on a risky
entry, and because the mechanism is already correct — `writablePathsGate` takes its entry scope
as an optional parameter and runs the ceiling check unconditionally. The dispatcher supplies
that parameter only when the phase asks for it (it consults
`phase.scopeWritesToEntry`), so narrowing is a chain declaration rather than engine behavior.
Flume's own chain does not declare it: its build phase runs under `writablePaths` alone,
and `files` there is the partition prediction and nothing else (`.flume/chain.ts`). It did
for a time, and every park that fence produced was a mispredicted path rather than a
refusal of the work — plan cannot know which files a move breaks without doing the move.

- **`Phase.entryChannelPaths?: string[]`** (default `[]`) — globs always writable on a scoped
  tick regardless of what the assigned entry declared. The channel allowance for cross-tick
  artifacts an entry never declares: a build phase reporting a finding into the producer's
  open-questions file, prior-attempt context, and the like.
- **The fence has one home.** The fence the tick's `<harness>` block states and the fence
  the write guard enforces are one computation, so they cannot differ. The queue pre-check
  (`flume check` and the pending gate alike) judges a different set — the phase's own
  fence — and shares that computation's one spelling of the union, not its operands.
  Path matching is `matchesAny` — regex specials escaped, `*` and `**` the only
  wildcards, so a declared literal path matches only itself. A glob that opens with `!`, or
  holds a `{…,…}` alternation, means a negation or a set in most dialects and a literal in
  this one, so chain load refuses it in a phase's `writablePaths` or channel paths, naming
  the glob and the dialect. The refusal covers those two forms and no others. `?`, a
  `[…]` class and the extglob openers also expand in other dialects and are literals in
  this one, and they load. A further form joins the refusal when a real chain's
  declaration is measured spelling it, not on the dialect's reach alone.
  `matchesAny` rides `FlumeApi`
  (`spec/chain.md`), so a chain predicate over the same globs shares the enforcing matcher
  instead of hand-rolling one.
- **Failure semantics are the phase guard's**: whole-commit revert. The violation message
  distinguishes the two failure modes — outside the ceiling, versus inside the ceiling but
  outside the entry's fence — and names the offending paths, which reach the retrying tick
  through the `<prior-attempt>` block's gate details (see spec/loop.md).

## Ship detection trusts the agent's own account

Landing on the trunk is not shipping. A commit that only writes a park note — the conflict
recorded, no implementation — passes every check on that path, and classifying it as shipped
would remove a never-built entry from the queue.

Whether a landed commit is finished work or a park note is a question the engine cannot answer
and does not try to. It reports facts; the chain interprets them.

`Phase.shipped?: (ctx: ShipContext) => readonly string[]` is the injection point — a sibling
of `shouldRun` and `handoff`, synchronous like both — and returns the tags the span ships, out
of the `work` entry and its steps. `ShipContext` carries what the engine already holds at that
moment: the entry, its steps, the merged sha, the span's base sha, the commit's touched
paths, the gate results, and the entry's worktree path *before teardown* — so a chain that
wants to read something its own agent wrote can, without the engine knowing such a thing
exists.

- **Undeclared means shipped.** A commit that landed and passed its gates ships the entry and
  every step. This is the whole behavior for a chain with no park concept, and it needs no
  ceremony to get it.
- **A partial list ships part of the work.** The steps it names leave the queue; the `work`
  entry stays queued, and the next session on it starts from the steps that remain.
- **Declared means the chain decides.** Returning an empty list records the entry as `not-shipped`:
  it stays in `pending.json`, the commit stays on trunk, and a `not-shipped` `PriorAttempt`
  record is written under the entry's key (`spec/loop.md`, *Prior-outcome feedback*) — the
  same channel a revert or a bail uses, cleared the same way by a later clean ship.
- **The engine holds no vocabulary for why.** Not "park", not "channel-only" — those are one
  chain's words for one chain's workflow. The engine records that the chain said no.
- **The commit still lands either way.** This gates *classification*, not *landing*.
- **A no is not always a park.** A chain that lets an agent land a segment and continue on a
  later tick declares that through the same predicate: `not-shipped` says the chain declined
  to remove the entry, and whether the reason was a refusal or a continuation is the chain's
  vocabulary, read from wherever it told its agent to say so (`spec/harness.md`, *A tick puts
  work down*).
- **Nothing is inferred.** Not from paths — `entry.files` is a partition prediction rather than
  a ship contract (above), and a phase's channel globs would be the same inference one layer
  over. Not from the agent's output stream, which is state the engine is holding rather than
  state on disk. See `.claude/rules/engine-boundary.md` *Told, not inferred*.

The chain that wants a park concept owns both halves of it: the prompt telling its agent how to
declare one, and the predicate reading that declaration. One author, no seam across the engine
boundary for the two to drift across.

No new no-commit mode. The no-commit taxonomy classifies ticks that produced no usable commit;
this sits downstream of a commit that did land, cherry-picked clean, and passed its gates. See
spec/loop.md for the taxonomy and the verdict artifact, and spec/worktrees.md for the
per-entry revert isolation the fanout merge path uses.

## Wave auto-unblock

A `blockedBy` gate naming a tag the same wave shipped is advanced **mechanically**, at wave-end
bookkeeping: the dispatcher just merged and gated that tag, so "did the blocker land" needs no
producer tick, and a chained entry advances without a plan interim. The shipped tag leaves
`tags`; the gate becomes `open` when the list empties, and an entry still naming an unshipped
blocker stays `blockedBy` with the shorter list. Judgment gates (`parked`, `deferred`) are never
auto-opened — those are the producer's call.

The rewrite re-reads `pending.json` fresh immediately before deriving it, **not** the tick-start
snapshot: a wave's fanned-out agent runs and serial cherry-picks can take long enough for another
process to land its own commit to the queue, and deriving from the stale snapshot would blindly
overwrite that write. Sourcing from current on-disk state means the wave only ever removes the
tags it shipped and touches `observedFiles`/`blockedBy` for tags it knows about.

A footprint-only update that changes nothing is skipped rather than committed — committing an
unchanged file fails. When the state root is relocated outside the repo, the ledger is written to
disk with no chore commit: an out-of-tree state root is invisible to git by construction, and the
disk write alone carries the auto-unblock and footprints forward.

The ledger commit's message is caller-overridable (`DispatcherOptions.commitMessage`, called with
the tags this wave shipped and the tags whose footprints it recorded) — the
`chore(flume): ship <tags>` / `chore(flume): record merge-failure footprints for <tags>` wording
is a chain's convention, not the engine's.

## `pendingGate` — validation and fence pre-check as an opt-in builtin

`pendingGate(opts)` is an `afterCommit` gate by default — `opts.when` moves it — that a
chain attaches to whichever phase produces the queue; the harness attaches a second,
`afterMerge`, so the claim check reads the merged tree, and that instance re-runs every
check over the merged queue on purpose: a seam gate reads what two producers actually
merged (`.claude/rules/engineering.md`, *A seam gate reads what the real writer wrote*),
so the parse it costs is the check rather than overhead. It is a convenience builtin, not engine behavior — a chain that wants
neither check attaches neither.

1. **Schema validation.** Parses the queue against the composed core + `opts.extension` — the
   same declaration passed to `renderSchemaForPrompt`, so gate and prompt cannot drift. Failure
   reports one line per issue, naming the entry's file.
2. **Fence pre-check.** Each entry's declared paths are matched against
   `opts.targetFence.writablePaths ∪ opts.targetFence.entryChannelPaths` — typically the consumer
   phase passed as the value itself. An entry whose declaration cannot survive the consumer's
   fence fails **here, at the producer's own commit, naming the offending paths**, instead of
   being handed downstream as work guaranteed to revert.
3. **Claim check.** An entry another tick holds a claim on (*Claims — an entry in flight is
   left alone*) is left byte-identical by the gated commit, or the commit is refused naming
   the entry and the holder.

The gate runs on **every** commit of the phase it is attached to — it never consults the commit's
touched paths — and an absent queue directory fails it (`<pendingDir> missing after commit`), which
reverts the commit. Attaching it to a phase whose ticks do not always leave a queue on disk
therefore reverts every such tick. This is the opposite policy from `chainLoadGate`
(see spec/chain.md), which skips-as-pass when the commit did not touch its artifact.

The fence is read fresh on every run, never hoisted to construction, so a declaration-driven
phase (writable paths backed by a declaration read after the gate is built) is checked
against its current value. The queue directory is `Chain.pendingDir` (*The pending queue*, above);
`pendingGate` takes no path of its own, so the gate and the dispatcher cannot check two directories.
`opts.fenceWhen?: (entry) => boolean` selects which entries are fence-checked, defaulting to all
— a chain that exempts, say, parked entries from the consumer fence supplies the predicate; the
engine ships the injection point and the chain owns which `gate.kind` values count as exempt.
`opts.hint` appends chain-authored operator guidance verbatim to every violation message.

## Dispatch reads come from the tip, not the tree

The reads the dispatcher **acts** on — the decide-reads and the wave-end rewrite read —
resolve the queue from the committed tip (the tree at `HEAD:<pendingDir>`, file by file), never from the
working tree. The tree is a scratch surface two writers share: a mid-wave merge, an engine
revert, or an operator's staged edit can each leave it ahead of or behind the branch, and a
dispatch decision read from the tree acts on state no commit owns (field-paid downstream: a
bailed entry redispatched — and re-bailed, at full agent price — because a pickability read
lagged a cherry-pick that had already merged). `flume check` is the deliberate exception: it
validates the working tree's queue precisely because it runs before a commit exists
(`spec/cli.md`). Chain-side dispatch predicates (`shouldRun`, pickability filters) are urged
to the same discipline over their own inputs, as guidance rather than enforcement — the
engine cannot force a chain's reads, only its own.

## Queue reads are strict

`Dispatcher.readPending` throws `PendingParseFailure`, naming the file, on a parse error rather
than degrading to `[]`. It backs every read the dispatcher **acts** on: the singleton and fanout decide-reads and
the wave-end rewrite read — each resolved from the tip (above). A wave takes the fanout
decide-read again each time a freed slot refills, and a refusal there lands with the
wave's earlier spans already on trunk: the wave stops pulling, and its verdict still names
every span it landed. A decision or a rewrite must
never derive from an input that failed to resolve.

The one phase the strict read must not stop is the one that rewrites the queue. A phase
whose declared writable paths include the queue path runs over an unparseable queue with
the parse failure handed to it as a tick fact — the failure is its input and its rewrite is
the repair — while a phase that cannot write the queue is refused as above. No state of the
queue needs a hand edit (`spec/harness.md`, *The gates the discipline needs*); a refusal that
also stops the queue's writer is the defect that section names.

`readPendingTolerant` is the one declared exception, used only for the informational
`TickResult.pendingAfter` re-read taken after the strict read already ran and after shipped work
already landed. A failure there means something outside the tick corrupted a file in between;
degrading to `[]` is bounded because that value feeds only a chain's advisory handoff check,
never a rewrite or a work decision.

`parsePendingQueueLoose` is a separate core-only reader for chain-less informational commands that
count or inspect entries without loading the chain: it validates the core and passes unknown
fields through unvalidated. It is never used on a write path — rewriting the queue from a parse
that did not know the extension is how declared fields get destroyed.

## What the package exports

`src/index.ts` and `FlumeApi` are the package's public surface, held by the shipped `.d.ts`
rather than by a roster here, and they are not one list: `FlumeApi` carries the values a chain
takes off its factory's parameter, and `src/index.ts` what an embedder or a type import
reaches. A helper joins them when a chain composes with it — the tag-to-filename rule and the
record path built from it, a path rule a chain reads by — never because the engine or the
harness package calls it; a helper only `harness/` reaches stays internal until a chain needs
it. `slugify` and `priorAttemptPath` are the tag-to-filename rule and the record path built from it
(`priorAttemptPath(flumeDir, ref)`, the ref pairing keyspace and identity): a chain reading
`prior-attempts/` — a `shouldRun` declining
to redispatch an entry whose last attempt bailed — uses the engine's rule rather than restating
it, so the rule cannot drift out from under the reader. Types are index-only by
construction — `FlumeApi` carries values, never types — so a chain takes `PendingEntry` /
`PendingList` / `EntryExtension` / `EntryExtensionField` / `ParseError` / `ParseResult` /
`StandardSchemaV1` through `import type` (erased at runtime), and every value off the API
parameter (see spec/chain.md).
