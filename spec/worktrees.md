# Fanout and worktrees — provisioning, isolation, teardown

A fanout wave runs each pickable entry in its own ephemeral git worktree and carries each
entry's commits back onto the trunk **as its agent finishes**, under the ship lock, from the
tip as it then stands; a slot freed that way pulls the next entry disjoint from everything
still in flight (`spec/loop.md`, *The ship lock and the worktree lock — sibling ticks take
turns at git*). A freed slot reads the queue as it
stands, in queue order (`spec/pending.md`, *The entry core*), so work filed mid-wave
that the order puts first is pulled ahead of work the wave has not reached; it skips every entry this wave has already
attempted, so a wave never re-picks one, and it ends when nothing it has not attempted is
pickable, the run is torn down, or the chain closes its refills (*A refill asks the chain*). Each entry's ledger commit lands with its own merge, under the
same hold of the ship lock, never at the wave's end: a wave can now outlast many merges, and
a queue that went on listing entries already on the trunk would be read as current by every
producer beside it. An agent's put-down bounds its entry, never the wave (`spec/harness.md`,
*A tick puts work down*). A wave never waits on its slowest agent to merge its fastest. This file governs that machinery:
where worktrees are placed and named, how the shared `.git/worktrees` metadata is protected,
the chain hooks that provision and tear one down, and what survives a revert — the per-entry
merge isolation, the trunk footprint, the reverted-prose snapshot, the friction harvest, and
the removal fallback. Singleton phases run the same machinery as a wave of one — *Singleton
runs in a worktree*, below. The
tick lifecycle around a wave (waking, no-commit classification, quarantine, tip claim/verify)
is `spec/loop.md`; where gates are placed and what a chain declares is `spec/chain.md`.

## Fanout is the engine's declared navigation carve-out

The engine records, never navigates (`spec/loop.md`): it never changes which ref HEAD points at,
and never creates or deletes a ref outside `flume/**`. Fanout is where both halves of that
condition are exercised — these are the details:

- `git worktree add -B <branch> <path> <fromRef>`, where `branch`
  is `flume/<checkout>/<slug>` (`createWorktree`) — `<checkout>` a name the
  checkout owns, stable for its life and distinct between any two checkouts of
  one repository, because linked checkouts share one ref namespace and a bare
  `flume/<slug>` is a name two efforts reach for at once — and `fromRef` is the tip the tick started on for the wave's initial fill, and the
  trunk as it then stands for an entry a freed slot pulls — a refilled entry cut from the
  pre-head would re-earn every conflict the merges before it already resolved.
- `git branch -D <branch>` at teardown.
- The per-entry commits are `cherry-pick`ed onto the trunk as it then stands, one at a time
  under the ship lock, each as its agent finishes —
  the other half of the same carve-out, declared in `spec/loop.md`.

The refs involved are engine-created, engine-consumed, and engine-deleted within one wave. No
ref the operator chose is created, moved, or checked out. `flume/**` is the only grammar the
engine ships, and it exists solely because `git worktree add` requires a branch to attach.

## A refill asks the chain

A wave pulls until one of the engine's own closures fires: the run's teardown, the stop flag
(`spec/loop.md`, *Graceful stop — the stop flag*), a refill read that did not resolve
(`spec/pending.md`, *Queue reads are strict*), or a wall. Past those, it pulls until the
phase's `shouldRefill` declines. `Phase.shouldRefill?: (ctx: RefillContext) => boolean` is
consulted at every refill read, after the engine's own closures and before an entry is
selected, and answers whether the wave keeps pulling. Undeclared, the wave pulls as it always
has. The engine holds the mechanism, and the chain holds the reason. This hook is a chain's only
voice at the refill boundary: `Chain.order` is pure over the queue and sees no trunk commit,
and `shouldRun` is consulted per provisioned entry, never per refill.

`RefillContext` carries what the engine holds at that read:

- **`baseSha`**: the tip the wave started on, which is its initial fill's base.
- **`tipSha`**: trunk as this refill read it, the tip the next entry would be cut from.
- **`gainedPaths`**: the repo-relative paths, in git's spelling, that `tipSha` holds with
  content `baseSha` did not, whether added or modified, never deleted. The wave's own landed
  spans are among them. They come from a two-tree diff, so a path added and removed again
  between the two tips is not among them.
- **`stateRootRel`**: as `TickContext` carries it (`spec/chain.md`, *What a hook receives*),
  so a chain naming a path under its state root composes it from the engine's value.

- **Declining closes refills for the rest of the wave.** This is the stop flag's effect,
  scoped to one wave: nothing more is pulled, every entry in flight finishes, merges and is
  recorded exactly as it would have been, and the run goes on. The predicate is not asked
  again in that wave.
- **Synchronous and pure over its context**, like `shouldRun`. The engine resolves the tip
  and the paths before the call, so the hook reads facts and runs no git.
- **A throw closes refills, as a wall does.** A predicate that cannot decide has not decided
  to pull. The entries in flight settle, and the throw is logged.
- **Reported as a fact.** The tick verdict and `TickResult` carry `refillsClosed`: the tip
  the chain closed the wave's refills at and, when the predicate threw, the throw's message.
  It is absent when the chain never closed them. Why it closed them is the chain's business.
- **Declared on a singleton phase, it is dead.** A singleton never refills, so the loader
  refuses the declaration (`spec/chain.md`, *A dead declaration is refused at load*).

## Singleton runs in a worktree

A singleton tick provisions one worktree — branch `flume/<checkout>/<phase>` from
the tip the tick started on — invokes its agent there, and carries the span back
through the same cherry-pick + `afterMerge` machinery a wave of one uses.
`setupWorktree`/`teardownWorktree` run; the write fence, prior-attempt records, and
the no-commit taxonomy are unchanged; provisioning failure is the tick's failure the
same way a one-entry wave's would be. The phase name takes the same length bound the
entry-tag slug does — it becomes the same directory component.

**Why:** the main checkout has two legitimate writers — the operator and the
engine's agent — and a shared ref where their commits interleave gave tip verify an
ambiguity it could resolve only by parent equality, whose accepted consequence was
soft-resetting operator commits that landed mid-tick. A private branch has one
writer, so the ancestry check applies, foreign trunk commits absorb at merge like
any wave's (`spec/loop.md`, *Tip verify*), and the parent-equality leg — with its
full-span revert and its admitted exception to "dropping a commit requires owning
it" — retires entirely. One merge discipline, both concurrencies; the operator's
checkout is theirs at every moment of a run.

The costs are declared, not hidden: a singleton tick now pays worktree provisioning
plus whatever the chain's `setupWorktree` does — a materialized install is seconds
via the hardlinked store (`.claude/rules/platform-facts.md`) — and the operator no
longer watches a singleton tick's scratch state evolve in their own working tree,
only its merged result. A chain whose singleton phase is too light to justify an
install expresses that in its own hook, not in engine policy.

## Placement — the worktree base

The base directory is `FLUME_WORKTREES_DIR` when set (resolved absolute), else
`<flumeDir>/worktrees` (`createWorktree`). The default tracks the state root,
which is itself relocatable via `FLUME_DIR`, so the one-`rm` teardown promise holds.

The override exists for one measured vector: an agent whose `pwd` contains the root checkout's
path as a prefix can derive the root and write there. Pointing `FLUME_WORKTREES_DIR` outside
every repo-path prefix removes the prefix, and with it the inference.

**The base is resolved once.** One function computes it and every reader takes it from
there — `createWorktree`, per-wave stale-slug removal, and the startup sweep (*Startup
sweep*, below). A second computation is a defect: a sweep basing on the default while
creation honored the override found nothing to remove, then failed every `git branch -D`
against worktrees still standing at the real base (field-traced four times). A chain
does not commit a base path: placement is machine-local, the operator's per host, and
a committed literal is the wrong home for it. The operator's `FLUME_WORKTREES_DIR`
outranks whatever a chain declares, which outranks the default, because the env var is
the operator's on a host whose committed `chain.ts` they may not own. A chain may declare how to compute one —
`Chain.worktreesBase?: (paths) => string`, evaluated at load against the resolved
roots — so a chain that wants worktrees outside the checkout says so once, without
an environment variable set before the engine's own module loads.

**The base must be flume-exclusive.** Before `worktree add`, `createWorktree` clears the
computed `<base>/<dirName>` path only when git's own worktree registry names it
as a worktree of this repo *and* the stamp that worktree carries names this state
root — the evidence provisioning mints and the startup sweep reads (*Startup sweep*,
below) — `git worktree remove --force` first (`removeWorktree`), a recursive
filesystem delete as the fallback. An occupant the registry does not name, a
registered worktree this state root did not stamp, or a registry that cannot be read,
refuses the tick naming the path and provisions nothing; nothing unregistered or
unstamped is ever deleted. Residue predating the stamp, and residue from a
provisioning that died between the `worktree add` and the stamp, are cleared by
hand — the trade the sweep takes for the same reason. Exclusivity is still asked of the operator: content of
their own under the base is no longer lost, but it stalls provisioning loudly the first time
an entry's bounded directory name matches — a weaker promise than deletion was, not a
retracted one.

The engine mints no namespace beneath the base. Two efforts are two checkouts
(`spec/jobs.md`, *The checkout is the unit of isolation*), each with its own
state root and therefore its own base, so identical tag slugs in two efforts
address two directories already. Under a `FLUME_WORKTREES_DIR` the operator
deliberately shares between checkouts they collide, and the stamp check
above refuses the tick naming the path rather than removing the occupant — the
registry alone could not, since it names every worktree of the *repository*, a
sibling checkout's live tree included — loud, and the operator's to resolve by
not sharing the base.

## Worktree directory names are length-bounded

The filesystem component is `worktreeDirName(tag)`: `slugify(tag)`
when it fits `WORKTREE_DIRNAME_MAX` (48), else the slug cut to leave room for a separator plus
a 10-hex-character SHA-1 of the **full** tag — so the finished component is exactly 48
characters, and two tags sharing a long common prefix still land on distinct directories. The
bound is on the finished name, not on the slug before the suffix.

Why: `git worktree add` refuses a worktree path at around 200 characters on win32 with
`fatal: '$GIT_DIR' too big`. That ceiling is below `MAX_PATH`, unaffected by `core.longpaths`,
and unreachable by `toNamespacedPath`/`namespacedJoin` because git builds the offending path
itself before any Node fs call sees it. `TAG_MAX_LENGTH` is
`255 - 39` — Linux `NAME_MAX` less the fixed scaffolding of the revert-note filename
`<ISO-timestamp>--<tag>--reverted.md` (below), the tightest raw-tag consumer the schema has to
clear. That is the wider of the two ceilings, so the schema accepts tags whose worktree cannot
be provisioned on Windows. The engine reports that loudly as a provisioning failure, but the
entry could never ship on that platform.

The bound is an engine constant, not a chain knob: it is a property of git, not of any
implementation's taste. **The tag itself is untouched** — the ledger, commit messages,
logs, the prior-attempt key, and every tag-keyed lookup keep the full tag; only this one
directory component is bounded. Shortening the tag would be a breaking schema change punishing
POSIX chains for a git-on-Windows limit.

## Every `.git/worktrees` mutation is serialized; the agent fanout is not

`git worktree add`/`remove`/`prune` are not concurrency-safe against the shared
`.git/worktrees/` metadata directory: one task's `--force` remove can fail a sibling's `add`
mid-validation, because git scans every worktree's metadata during validation.

- A pre-wave `git worktree prune` recovers from prior crashes and partial waves. Without it,
  one half-broken `.git/worktrees/<slug>/` fails `worktree add` for *every* subsequent slug.
- Worktree creation runs sequentially across the batch — one worktree fully created before the
  next begins — because creating a worktree mutates the shared `.git/worktrees/` directory.
- Teardown is per slot: each slot tears its own worktree down as its attempt ends — the
  chain's `teardownWorktree` hook, the friction harvest, the removal, and the branch delete —
  on the same queue creation rides, because a removal mutates the metadata a sibling's `add`
  is validating. A refill's creation waits behind the teardown ahead of it; that is the price
  of one queue.
- **The expensive work stays parallel**: per-entry agent invocations run concurrently, and so
  do the chain's `setupWorktree` hooks. Neither touches `.git/worktrees/`.

Provisioning failure is isolated to the entry that hit it: the failed entry stays pending and
the wave continues with the rest. The run-scoped quarantine and consecutive-failure abort
built on top of that are `spec/loop.md`.

A wave that leaves by throwing leaves standing only the worktrees and claims of slots that had
not yet settled; every slot that settled first has already torn down and released its claim.
That residue is the next start's to remove (*Startup sweep — a dead wave's residue is removed
at the next start*).

Contention on the same metadata dir between two checkouts of one repository is a
different matter, and is accepted rather than serialized: a race fails a git
command, which fails a tick and not the repository.

## `setupWorktree` and `teardownWorktree` — the chain's provisioning hooks

A fresh worktree holds only tracked files, so something has to materialize whatever the gates
need before they run. Both hooks are optional and receive the same
`WorktreeSetupContext` — `{ worktreePath, repoRoot, worktreeKey }`, where `worktreeKey` is the
entry tag under fanout and the phase name for a singleton: the key the worktree was
provisioned under, never absent.

- **`Phase.setupWorktree?(ctx): Promise<void | WorktreeSetupResult>`** runs after the worktree
  is created and before the agent. Returning `{ extraEnv }` (the exported type
  `WorktreeSetupResult`) merges those vars into *this worktree's* agent invocation, layered on
  `process.env` — for a per-worktree `DATABASE_URL`, a scratch path, a short-lived credential.
  A hook with nothing to inject returns `void`; the result object exists only to carry
  `extraEnv`. The scope is the agent invocation alone: gates spawn from the dispatcher's own
  env and do not see these vars. Both concurrencies carry the hooks and `extraEnv` — a
  singleton tick provisions a worktree like anything else (*Singleton runs in a worktree*).
  **A throw is that entry's provisioning failure**, the same class as a failed create:
  recorded as a `ProvisionFailure` under the entry's tag (`spec/loop.md`, *Repeated
  identical failures*), the agent is not invoked, the worktree is still torn down, and
  siblings proceed. The entry reaches `TickResult.provisionFailures` and the verdict, and
  is absent from `TickResult.entries` — a hook that failed silently for one entry while
  its siblings ran is otherwise a record with every flag false and nothing to explain it.
- **A merge's candidate is the third tree the hooks provision.** Each merge's candidate
  (*Per-entry `afterMerge` revert isolation*) runs `setupWorktree` before its `afterMerge`
  gates and `teardownWorktree` once the merge has its verdict, under the key the span's own
  worktree carried — or, for a batch's candidate (*Batched merges*), under the phase name,
  since a tree holding several entries is none of them; it holds tracked files only, as a worktree does, and its gates are what
  the install exists for. Its `extraEnv` reaches nothing, since no agent runs there. A throw
  is that span's merge failure: the candidate is discarded, trunk is untouched, the entry
  stays pending, and the wave's other spans carry on.
- **`Phase.teardownWorktree?(ctx): Promise<void>`** runs after the agent and gates, before
  removal — drop a per-worktree DB, release a lease. Best-effort by contract: a throw is
  logged and removal proceeds. A leaked resource is recoverable; a stuck worktree is not.

## The lockfile-aware install helper

`setupWorktree(dir)` (handed to chains
on `FlumeApi`) is the shared default for the hook above, and a sibling of the `builtinGates`
precedent — a standalone export, not a `Gate`, since provisioning runs before the agent rather
than as a pass/fail check after it. It inspects the target directory and runs the install its
lockfile implies:

- `pnpm-lock.yaml` → `pnpm install --frozen-lockfile`
- `package-lock.json` → `npm ci`
- both present → pnpm wins
- neither → it **refuses** with a message naming the fix, rather than guessing a package
  manager.

Spawns pass `shell: true` on win32, where both binaries are `.cmd` shims Node cannot spawn
bare. Yarn and bun lockfiles are unsupported: no observed site needs them, and a guess is worse
than a refusal.

## Never symlink `node_modules` into a worktree

The measured constraint behind the helper: **pnpm deletes a symlinked `node_modules` on
install** (pnpm/pnpm#9973), so the symlink pattern breaks silently the first time a fanout
entry runs an install. A real install inside the fresh worktree is the default, and it is cheap
because pnpm hardlinks from its global store — seconds, not a re-download.

`enableGlobalVirtualStore` (`pnpm-workspace.yaml`, https://pnpm.io/git-worktrees) is documented
as an **opt-in optimization only**, explicitly flagged experimental. Flume does not teach an
experimental-by-default pattern.

Whichever strategy a chain picks, provisioning is verified rather than assumed: a
**strategy-agnostic `afterCommit` sanity gate — one that fails loud if a sentinel dependency
stops resolving from the worktree root — is recommended defense-in-depth**, and the sentinel is
derived from the worktree's own manifest rather than hardcoded (`.flume/chain.ts` runs that
assertion at the tail of its `setupWorktree` hook, so a failed provision surfaces before the
agent runs rather than as post-agent module-resolution noise).

## Per-entry `afterMerge` revert isolation

Trunk only ever moves forward, to a tip every `afterMerge` gate has judged. Each entry's span
is cherry-picked onto a **candidate** — a tree of its own at the current trunk tip, provisioned
the way a build worktree is — and the gates judge the candidate. Green: the entry's ledger
commit lands on the candidate too, and trunk fast-forwards to it in one move. Red: the
candidate is discarded and trunk never named the commit. Nothing is rewound, so nothing that
copied trunk — an operator's push, a CI checkout, a sibling's worktree — ever holds history
trunk later drops.

- The failing gate's verdict belongs to *that* entry — the only delta between the trunk tip
  and the candidate — and the N−1 siblings already fast-forwarded **stay shipped**. Later
  siblings build their candidates on the tip without the failed span.
- The offending entry stays pending, and its retry carries the prior-attempt record built
  while the candidate's sha was still reachable (`spec/loop.md`).
- Its `git show --name-only` footprint is recorded as an `afterMerge-reverted` merge outcome.
- A cherry-pick that conflicts discards the candidate, the entry stays pending, and its
  footprint is captured best-effort.
- A trunk that moved under a candidate — a foreign commit absorbed under *Tip verify*
  (`spec/loop.md`) — is never overwritten: the fast-forward refuses, the candidate is
  discarded, and the span is carried again onto the new tip.

This is what makes "expensive correctness gates at `afterMerge`" safe as default guidance
(`spec/chain.md`): one flaky merge-time gate costs one entry's candidate, never a wave of
clean commits.

## Batched merges

A wave's merge may carry several spans: up to `supervisorPolicy.mergeBatch` of the
spans that have finished and are waiting on the ship lock, from the same tick only — a
sibling tick's spans merge on their own. Batching is off unless the chain raises
`mergeBatch` above `1` and every `afterMerge` gate of the phase declares
`batches: true`. A gate that does not declare it holds the phase to one span per merge,
because a gate written for one entry would read a batch's facts as one entry's.

- The batch's spans are cherry-picked one after another onto one candidate, in the order
  they finished, and the `afterMerge` gates run once over it. Which sibling finishes first
  is a race between agents, so the engine owes no order among a batch's spans.
- Green ships every span in one ledger commit and one fast-forward. The commit's subject
  names the shipped entries in the order they were picked, which is the order of the
  commits beneath it.
- Red, or a conflict while picking, discards the candidate and merges its spans one at
  a time, gated individually, as above, so blame stays per entry. A red batch costs one gate run more than merging serially would have.

## An in-worktree revert still leaves a trunk footprint

An `afterCommit` gate revert happens inside the fanout worktree: the commit is dropped there
and the worktree is removed at wave end, so nothing about it reaches the tip on its own. Left
that way, the next plan tick sees an empty delta and requeues the identical entry blind — the
loop re-derives into the same fence at full tick cost with zero learning per attempt.

So the reverted entry's actual touched paths are recorded as an `afterCommit-reverted` merge
outcome and land on the tip through the **same** footprint-commit mechanism the `afterMerge`
path uses. One bookkeeping surface, not two.

The footprint is the reverted commit's actual touched paths. It reaches the tip by being merged
into the entry's `observedFiles` (`spec/pending.md`), which is what the next partition reads.

> **Drift:** the recorded footprint is the tag plus the touched paths. The gate name, its
> message, and the specific out-of-allowance paths from the gate's details are *not* on the
> trunk record — they ride the prior-attempt record and the revert note instead, neither of
> which is committed.

## Reverted prose survives the reset

A gate-reverted tick's `git reset --hard` destroys everything the commit wrote, including
findings that exist nowhere else — a plan tick's `state.md` / `open-questions.md` prose is lost
with the schema-failing entry that tripped the gate. **Recovery must never require
reading session logs.**

Before the drop, every file the reverted span touched that its head still holds is
snapshotted verbatim — a path the span deleted, or created and deleted again, has no
post-image to keep —
post-image content, under a mirror of its repo path with `.reverted` appended to each
file name — into `<flumeDir>/prior-attempts/<key>.reverted/`.

- It is a sibling of the prior-attempt JSON, under the state root and gitignored, **not** in
  the worktree — so it outlives both the reset and worktree teardown.
- **Inert by name.** The suffix takes every snapshot file out of any tool's extension-keyed
  collection, so a salvaged test is never collected and a salvaged source file never
  compiled. Recovery is still "open the file", minus the suffix.
- Recovery is "open the file". The prior-attempt digest is a stat digest: filenames and
  counts, never content, so it cannot recover findings. That is why this is a distinct artifact.
- **Generic by construction.** It snapshots whatever the span changed, so the engine needs no
  chain-specific notion of which artifact is "prose" and which is "machine-checkable".
- Best-effort: a snapshot failure never blocks or fails the revert.
- A later clean commit under the same key clears both the JSON and the snapshot, so a shipped
  entry leaves no stale recovery artifact.

With singleton unified onto the wave machinery (*Singleton runs in a worktree*), there is one
revert path: every `afterCommit`-reverted commit — singleton phase or fanout entry — takes the
prose snapshot and writes the revert note (below). The former asymmetry (snapshot on the
singleton path only, note on the fanout path only) collapses with the paths themselves. The
snapshot also matters *more* in a worktree than it did in the checkout: teardown removes the
working tree, so nothing else preserves reverted prose.

## The revert note — the operator's copy of the verdict

When `Chain.friction` is declared and an `afterCommit` gate reverts a fanout entry's commit,
the engine writes `<flumeDir>/<friction>/<ISO-timestamp>--<tag>--reverted.md`
(`writeRevertNote`) containing, verbatim from data it already holds: the gate
name, its message, its details (for the write fence, the offending path list), and the reverted
commit's subject and body. Otherwise that evidence dies with the worktree and lives only in
supervisor stdout.

The write is best-effort — a failure is logged and the tick proceeds. Timestamp colons and dots
are replaced for filename safety, and the path is joined through the win32 extended-length
idiom (`namespacedJoin`) because the friction dir's full depth is not bounded by
the tag's own length bound.

The note is written for every reverted commit — a singleton phase's tick and each fanout
entry alike — from the one revert path (*Reverted prose survives the reset*, above). It
stopped being optional for singleton the moment singleton moved into a worktree: the checkout
used to keep a reverted tick's evidence in the operator's working tree, teardown now removes
it, and the note plus the snapshot are what remain.

## Teardown harvest — the delivery guarantee

Only the engine is present when a fanout worktree dies, so only the engine can guarantee a
worktree-local friction note survives it. As each worktree's own attempt ends, **before its
removal** (`harvestFriction`):

- Resolve the worktree-local mirror of the declared channel — the state root's repo-relative
  path, joined inside the worktree, joined with `chain.friction` — and **move** every file in
  it **that is untracked at the worktree's HEAD** into the primary `<flumeDir>/<friction>/`,
  prefixing each filename with `<tag>--` for provenance and to separate sibling entries in the
  same wave from each other and from the primary's own revert notes.
- **The tracked-at-HEAD bound is what keeps the relay convergent, and what keeps it from
  duplicating a delivery.** A note an agent *commits* (against convention, but nothing
  prevents it) becomes tracked content every subsequent worktree checks out; a relay that
  moves whatever it finds re-deposits that note once per wave member, unbounded —
  field-paid downstream: one committed note became eight stamped copies across two waves,
  plus six more per wave until an operator intervened. A file the checkout itself brought
  in is delivered history, not mail. The same bound covers the note *this* tick committed:
  its commit is the delivery, and the ship or the revert snapshot (*Reverted prose survives
  the reset*) carries it, so a second harvested copy under a stamped name is a duplicate the
  operator would have to reconcile by hand. The relay carries only what this tick's agent
  produced and did not commit.
- Across a device boundary (a relocated `FLUME_WORKTREES_DIR`) `rename` fails `EXDEV`; the
  harvest falls back to copy-then-remove.
- This is a **move by harness code across the worktree boundary**, not an agent write. The
  agent-facing rule is unchanged: worktree agents write only under their own `$PWD`.
- Scope: the state root must live inside the repo tree, so a worktree contains a mirror. A
  relocated state root has no mirror and the harvest is a no-op. An undeclared `chain.friction`
  is a no-op too — the declaration is `spec/chain.md`.
- **Harvest failure never aborts the wave.** An absent mirror dir is expected and silent;
  anything else (unreadable dir, locked file) is logged per item and the wave continues,
  leaving what could not move for the removal fallback to surface.

- **The guarantee holds across retries.** `harvestFriction` stamps its destination
  (`` `${tag}--${stamp}--${file.name}` ``), so a retried entry whose agent writes the same
  filename cannot destroy the earlier, still-unread note. The stamped name is bounded to
  the filesystem name limit by truncate-with-hash — the one rule the worktree directory
  name already takes — so a long tag or filename still lands beside the earlier note
  instead of failing the rename. `writeRevertNote` writes into the
  same directory on the same principle.

## Worktree removal has a win32 fallback, unconditionally

Independent of any friction declaration. `git worktree remove --force` fails on win32 when a
just-installed `node_modules` still has handles open, reporting `Directory not empty` instead
of removing. `removeWorktree` therefore falls through rather than surfacing that as
a wave failure:

1. `git worktree prune`, then a recursive filesystem removal with bounded retry (5 attempts,
   200 ms apart — exactly the EBUSY/locked-handle class `fs.rm`'s `maxRetries`/`retryDelay`
   exist for), through the extended-length path prefix.
2. If the directory survives, throw with the surviving path so the caller can aggregate.
3. On success, prune again — `--force` left a stale `.git/worktrees/` entry behind.

The wave reports surviving paths **once, at wave level**, not once per worktree: a locked
`node_modules` on one entry must not produce N identical log lines. Branch deletion runs
regardless and swallows only git's own "branch not found" wording; any other failure (most
commonly a branch still checked out in a worktree that survived removal) is surfaced.

## Startup sweep — a dead wave's residue is removed at the next start

A killed fanout tick abandons its worktrees and their `flume/**` branches: teardown
never ran, and per-wave provisioning removes a stale slug only when the same entry is
provisioned again — an abandoned entry that then left the queue leaked its worktree
and branch indefinitely. The sweep closes that gap (`spec/loop.md`, *Crash equals
stop*) at the only moment it is safe to.

- **When:** `flume loop` sweeps once at start, after the tip
  claim is acquired and before the first tick. Holding the claim guards this
  checkout's own worktrees: one flume writer per ref (`spec/loop.md`) means no
  live sibling — loop or bare tick, both claim-holders now — of *this* state
  root owns anything it provisioned. It says nothing about a second checkout
  of the same repository sharing the base (*Placement*), whose tip differs and
  whose claim is therefore grantable too, so the sweep's evidence is minted
  rather than inferred: provisioning stamps every worktree with the state root
  that created it, the sweep removes only directories stamped by its own root,
  and a registered directory carrying no stamp is left where it is and named
  once — never removed on the strength of a registry entry alone. A bare
  `flume tick` does not sweep; its per-wave prune and stale-slug removal are
  unchanged.
- **Scope is the engine's own residue, exactly.** Every directory under the worktree
  base that git's worktree registry names as this repo's (`FLUME_WORKTREES_DIR` or `<flumeDir>/worktrees` — *Placement*, above),
  removed through the same `removeWorktree` + win32-fallback path teardown uses;
  then `git worktree prune`; then the branches those directories were checked
  out on. **The branch leg is bound by the same registry the directory leg
  reads**, never by the `flume/…` name alone: two checkouts of one repository
  hold different tips, so both claims are grantable and both sweeps run against
  one shared ref namespace, and a name-matched reap would delete a sibling's
  branch whose worktree it never provisioned. The base is declared
  flume-exclusive (*Placement*) and the branch grammar is engine-owned
  (`spec/loop.md`, the navigation carve-out), so nothing an operator created is
  reachable.
- **Loud on failure, silent on empty.** An empty base is the normal case and prints
  nothing; a worktree registry that cannot be read removes nothing and warns saying so,
  never printing the silence a clean base does. A directory that cannot be removed (held handle, EBUSY) is a warning
  naming the surviving path, never an abort — the per-entry provisioning-failure
  isolation already covers an entry that later collides with the leftover, and a
  sweep that could abort the run would convert dead residue into a denial of
  service on the live queue.

## The default test lane must stay fast

The build's `afterMerge` gate runs `pnpm test` (= the default `vitest run`) on the merge's
**candidate** (*Per-entry `afterMerge` revert isolation*). It runs once per merge,
serially and under the ship lock — one entry, or a batch (*Batched merges*) — so a wave
of N entries pays the default lane up to N times before the tick ends, and each merge
first pays the candidate's provisioning: the chain's install over a fresh tree. That
price buys a trunk that only ever fast-forwards to a judged tree. So a check that reads
only the span's own change belongs at `afterCommit`, in the span's worktree and in
parallel across the wave; `afterMerge` keeps what only the merged tree can answer.

The suite has two lanes:

- **Fast lane** — the default `vitest run`, exactly what the `afterMerge` gate invokes. It must
  stay fast, because its cost multiplies with wave width.
- **Integration lane** — a test whose method is slow or load-sensitive by construction:
  spawning `flume tick`/`loop` **to drive multi-tick or engine behavior** (each spawn is a
  full Node runtime startup, and engine behavior stacks several per test), invoking a
  **real agent**, or asserting on **wall-clock timing**. A CLI-surface test may spawn a
  fixed, small number of processes when each spawn is the test's subject — an exit
  code, an agreement between two surfaces, an idempotent re-run — and its file
  declares the lane's one spawn budget at file scope rather than inheriting the
  runner's default; what moves a test to this lane is the cost drivers above, never
  a spawn count. Such a spawn is the
  test's subject, not overhead, and
  (~100 such default-lane tests, zero flakes ever) is not what this lane exists to
  exclude. Marked by the `*.integration.test.ts` filename convention and
  **excluded from the default run** by `vitest.config.ts`, so the gate never runs them. They
  run via `pnpm test:integration`, which selects the lane with `vitest run --mode integration`.

  Raw `git` plumbing on temp fixtures is **not** a trigger by itself: naming it here would
  move most of the dispatcher's default-lane suite for a cost it does not pay. It is a spawn
  all the same, and a file that spawns it declares the budget the same way — a git-only case
  has exceeded the runner's default on a slow host. The lane boundary names the measured cost
  drivers — Node startup, agent invocations, timing probes — not "subprocess" as a category.
  A load-sensitive timing assertion belongs in *neither* lane until it is event-based: under
  the afterMerge gate's full-suite contention it reverts innocent entries (three in one day,
  2026-08-17), which is a defect in the test, not a lane assignment.

Rejected, and worth not re-proposing:

- **Deleting the real-subprocess tests to fit the gate.** Integration coverage is relocated to
  where it is fast and reliable, never dropped.
- A vitest workspace/projects split was judged heavier than the filename convention warrants.
  The standing constraint is the **lane boundary**, not the vitest mechanism.
