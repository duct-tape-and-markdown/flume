# Flume — v0.7 Release Target (minor: the truth line)

## 1. Purpose & scope

One theme: **the engine never misstates what it will do or what it did** —
to an agent, to an operator, or to CI. Four field findings from 2026-07-27/28
share that failure shape, and this line closes the class, not the sightings:

- Agents on entry-scoped fanout ticks are shown the *unnarrowed* phase fence
  in the `<harness>` block while the write guard enforces a strict subset —
  every consumer-job-b fence casualty traces here, and both
  a private consumer (PR #672) and temper had to hand-write fence clarity
  into chain prompts that the engine should self-transmit.
- `dist/cli.js` reached through a Windows directory junction silently exits
  0 having run nothing (observed live, CONSUMER-TICKET delivery).
- A chain that cannot load burns every tick in a `--max` run and still
  exits 0 — silent CI green on a dead chain.
- A CJS-context host repo fails chain load with a raw tsx stack instead of
  a usage-shaped refusal (verified against published 0.6.0 — longstanding).

Plus two freebies riding the line: `GateContext.repoRoot` (kills a helper
every gate reinvents) and `prepack` building (a local `npm pack` can today
ship stale `dist/` silently).

Explicitly **not** in this line (operator ruling 2026-07-28): the
structured-verdicts family — engine-side pending.json validation at the
plan gate, plan-time path pre-checks against the next phase's fence, and
persisting revert verdicts where plan reads them. Those entangle
pending.json semantics together and hold for a v0.8 line of their own.
Also declined: *supporting* CJS-context hosts (§5 refuses honestly instead).

Blast radius: `src/` (Prompt, cli entry, Dispatcher/loop exit paths,
GateContext), `tests/`, `docs/CHAIN-AUTHORING.md` (§5 worked example),
`package.json` scripts, CHANGELOG. No chain or prompt content ships from
this line.

Amendment (operator, 2026-07-30 — drain pass): the operational
questions parked by this line's own loop audits resolve into v0.7 —
§§15–17 below carry them; §10 gains an amendment. Blast radius grows
accordingly: `src/Phase.ts` (`TickResult`), `src/git.ts`,
supervisor/`status` paths in `src/cli.ts` and `src/job.ts`. The "no
chain or prompt content" sentence stands for loop-shipped content —
§15's dogfood wake-condition edit is an operator-applied leg, same
class as §13's prompt bullet. The boundary-shaped findings route to
`spec/RELEASE-v0.8.md` instead (the tag-grammar burn among them):
under `.claude/rules/engine-boundary.md` those are extractions, not
engine patches. The structured-verdicts family stays out of this line
and lands there, reconceived.

## 2. Harness block states the effective fence

On a tick carrying an `assignedEntry`, `prependHarnessBlock`
(`src/Prompt.ts:218`) today renders `phase.writablePaths` under "anything
else you modify will revert the commit" — but the write guard
(`src/Dispatcher.ts:1056-1068`, per `spec/RELEASE-v0.4.md` §5) narrows the
revert boundary to `entry.files ∪ phase.entryChannelPaths`, a strict
subset. The engine's one authoritative prompt surface misstates its own
enforcement exactly where it is narrowest.

- Scoped ticks: the harness block states the **effective** fence — the
  union of `entry.files` and `phase.entryChannelPaths` as "your commit may
  touch exactly these; anything else reverts the commit whole" — and names
  `phase.writablePaths` separately as the outer ceiling (both checks are
  real and independent; a path must clear both).
- Unscoped ticks: rendering unchanged, byte-identical to today.
- The `<prior-attempt>` retry feedback mandated by v0.4 §5 (name the
  offending path after a revert) is unchanged — the reactive detail stays;
  this section only makes the *pre-commit* statement truthful.
- `docs/CHAIN-AUTHORING.md` §5's worked example currently teaches the
  collapsed rendering as correct; it is rewritten in the same entry to
  show the narrowed block.

Acceptance: a scoped tick's rendered prompt names exactly the fence the
guard will enforce; an unscoped tick's prompt is byte-identical to 0.6.2.

## 3. CLI entry survives junctions

`src/cli.ts:806-808` decides "invoked directly" by comparing
`import.meta.url` (which resolves through a junction to the file's
realpath) against `pathToFileURL(process.argv[1])` (which keeps the
junction path verbatim). Through any junction- or symlink-based install
(pnpm's linked store, the v0.5 §4 provisioning shape) the two never match,
`main()` never runs, and the process exits 0 having done nothing.

- Compare realpaths: resolve `process.argv[1]` via `fs.realpathSync`
  before the comparison. Guards: `argv[1]` undefined → not direct
  (unchanged); `realpathSync` throws → fall back to today's raw
  comparison, never crash the import.
- Importing the module without executing it (tests, embedding) must still
  not run `main()`.

Acceptance: `dist/cli.js` reached through a directory junction executes
the requested command (the CONSUMER-TICKET silent no-op does not reproduce); a
plain module import runs nothing.

## 4. Exit-code contract — the run never lies to CI

Ruled contract (operator, 2026-07-28):

- **Mount-dead aborts immediately.** A failure in the load/mount class —
  chain module cannot load, state root missing, declaration invalid —
  aborts the run on first occurrence with a usage-shaped error and a
  non-zero exit. It does not burn the remaining `--max` ticks re-hitting
  the same wall.
- **`loop` / `job run` exit non-zero iff at least one tick errored AND
  zero entries shipped.** "Settled with nothing to do" (empty queue, plan
  declines to continue) stays 0. Partial success — ships landed despite
  some tick errors — stays 0, with the errors surfaced in the completion
  summary (they must not vanish into a green exit silently).
- Tick-level agent failures keep today's semantics (fail the tick, the
  run continues); only the mount-dead class halts the run.

Acceptance: a run against an unloadable chain exits non-zero after one
tick's worth of work; an empty-queue run exits 0; a run with one errored
tick and one shipped entry exits 0 and its summary names the error.

Amendment (operator, 2026-07-29 — resolves the EXIT-CODE-CONTRACT park;
all three parts ruled):

- **Distinct mount-dead exit constant.** The mount-dead class gets its
  own exit code (sibling to `EX_TERMINAL_MISCONFIG`), so one integer
  stops meaning both "chain resolution failed, exit 1" and "exit 1 is
  abort-worthy". The supervisor aborts on the mount-dead code and
  continues on a plain tick failure.
- **The two locked assertions rewrite to this contract** — they lock the
  superseded behavior this section exists to kill.
  `tests/cli.test.ts:204-212` expects the new mount-dead constant;
  `tests/Dispatcher.test.ts:2995-3023` flips to abort-on-mount-dead /
  continue-on-plain-failure, scenario retitled to cite this section.
  Semantics change, not additive coverage — authorized here.
- **`shipped`/`errored` cross the process boundary by disk, not stdio.**
  Each `tick` child writes a small per-tick outcome artifact the
  supervisor reads between iterations (disk-is-truth applied to the
  loop's own bookkeeping); exit codes carry class (settled / errored /
  mount-dead — enough for continue-vs-abort), disk carries counts for
  the summary. Child stdio stays `inherit` — live-streamed agent output
  is operationally load-bearing; piped-and-parsed stdout is declined.

## 5. CJS-context host: detect and refuse

A host repo whose own `package.json` lacks `"type": "module"` fails
`.flume/chain.ts` load with a raw loader stack (tsx 4.21:
`Cannot use import statement outside a module`; tsx 4.23: an
`ERR_MODULE_NOT_FOUND` with the `tsImport` `?namespace` query
percent-encoded into the path). Supporting that context is declined;
lying about it with a stack trace is the defect.

- When chain load fails with the module-context signature family, the
  engine refuses with a usage-shaped message: the host must carry
  `"type": "module"` (in the repo's `package.json` or a `package.json`
  beside the chain), stated as the fix. Exit 2, consistent with other
  usage errors. The underlying loader error remains available (debug/
  verbose detail), not the headline.
- Build determines the reliable detection signature empirically (the two
  fixtures above are the known family); false positives on genuine
  module-resolution failures must not occur — when unsure, show the raw
  error as today.

Acceptance: chain load in a CJS-context fixture (the `npm init -y` smoke
shape, pre-fix) prints the usage-shaped refusal naming `"type": "module"`
and exits 2; a genuinely missing dependency still surfaces as itself.

## 6. `GateContext.repoRoot`

New field on `GateContext`: the absolute path of the working-tree root
the gate is running in — in a fanout tick, the worktree root; in a bare
tick, the primary checkout. The value the `git rev-parse --show-toplevel`
+ fallback helper every gate currently reinvents. No other behavior
changes.

Acceptance: a gate running in a fanout worktree receives that worktree's
root; existing gates keep passing untouched.

## 7. `prepack` builds

`npm pack` runs no build today (only `prepublishOnly` exists), so a local
pack — including `pnpm smoke:install` — packs whatever `dist/` is on
disk; a stale-dist run tests the wrong code silently. Add
`"prepack": "pnpm build"`. CI is unaffected (it builds explicitly).

Acceptance: `pnpm smoke:install` from a dirty `dist/` state exercises the
current source.

## 9. Bay discovery walk-up

`src/cli.ts:514` sets `repoRoot = process.cwd()` literally — no walk-up.
Every state-dir resolution (`resolveStateDirs`, `src/cli.ts:99-122`) and
every `job` verb builds its paths from that single value. Run `flume`
from any subdirectory below the bay, or from inside `.flume` itself —
`cd .flume && pnpm flume job run ...`, the operator's own habit — and
`repoRoot` resolves to the wrong root: `flumeDir`/`configDir` point at a
`.flume` that doesn't exist (or a nested one), and every subcommand
behaves as though the bay were empty. `flume job status` is the sharpest
case: it prints `no jobs` (`src/cli.ts:372-374`) with no error — a
correct-looking answer that is actually a lie about where it looked. Git
resolves `.git/` by walking up from cwd; the CLI has no equivalent for
`.flume/`.

- Replace the literal assignment at `src/cli.ts:514` with a walk-up
  resolver: starting from cwd, at each level check for a `.flume`
  subdirectory; the first level that has one is `repoRoot`. `cwd` itself
  counts as inside the bay — if cwd's basename is `.flume`, `repoRoot` is
  `dirname(cwd)` directly, no further walk needed.
- No `.flume` found anywhere up to the filesystem root: fall back to
  today's behavior (`repoRoot = cwd`) unchanged — a first `flume job new`
  in a fresh, undocked repo must still create `.flume` at cwd, not fail
  or reach for an unrelated ancestor.
- `FLUME_DIR` / `FLUME_CONFIG_DIR`, when set, continue to override
  outright, exactly as today — the walk-up only changes what `repoRoot`
  defaults to; nothing else in `resolveStateDirs` changes.
- Composes with §3 (junction-safe CLI entry) without overlap: §3's fix is
  the `invokedDirectly` check at the bottom of `src/cli.ts` (whether
  `main()` runs at all); this fix is the `repoRoot` line inside `main()`
  (where it resolves state once running). Different lines, no ordering
  dependency, no shared surface.

Acceptance: `cd .flume && pnpm flume job status` (or any subcommand)
resolves the same bay as running from the repo root — no `no jobs` lie;
a directory tree with no `.flume` anywhere above it keeps today's
cwd-as-root default, so bootstrapping a new bay is unaffected. Non-goal:
disambiguating nested bays (a `.flume` inside a `.flume`-having tree) —
walk-up picks the nearest, same as git; no separate UI for v0.7.

## 10. Engine↔pin handshake via launcher-defers-to-pin (the gradlew pattern)

Two field incidents share this gap: temper's 0.3-shaped chain run under
a 0.6 engine (era skew), and a bay pinned to `@dtmd/flume@0.6.2` with
`0.6.0` actually installed (the stale-install lie). Nothing on the
invocation path today compares versions or looks at
`.flume/node_modules/@dtmd/flume` before deciding which engine code
runs — that path is provisioning machinery only (`job new` links it,
`src/job.ts:129`, `src/cli.ts:269`), read later by the chain-loading
tsx process, never by the CLI's own entrypoint selection. Whatever
binary the operator's shell finds always runs itself, local install or
not, pinned or not.

The global bin becomes a thin launcher, three arms, evaluated in order
at CLI startup, before subcommand dispatch:

1. **Local install exists** — `<bay>/.flume/node_modules/@dtmd/flume`
   resolves (its `package.json` is readable): re-exec that install's CLI
   with the same argv, inheriting stdio; the invoked binary becomes a
   thin pass-through. Silent correctness, no warning — the steady state
   once a bay is provisioned; the engine-version comparison below is
   moot here because the local install *is* the authority, not a copy
   to check against it.
2. **Pinned, local install absent** — the bay's `package.json` declares
   a `@dtmd/flume` version but `.flume/node_modules/@dtmd/flume` doesn't
   resolve (never provisioned by `job new`, or swept): refuse loudly,
   exit 2, usage-shaped, naming the pin and the missing install —
   instead of silently falling through to a possibly-mismatched engine.
   This is the one arm where the running engine's own version
   (`readPackageVersion()`, `src/cli.ts:53-60`) is compared against the
   bay's declared pin at all, and only to make the refusal message name
   both versions — the refusal fires on install-absence, not on the
   version numbers matching or not.
3. **Unpinned** — run the invoked engine as today, unchanged. The only
   arm where current behavior survives verbatim; an unpinned bay is
   choosing to float, and nothing here second-guesses that.

There is no separate warn-only mode: a version mismatch with the local
install present is arm 1's problem to not have (re-exec always runs the
bay's own pinned code, so a mismatch can't reach the agent silently);
a version mismatch with no local install is arm 2's refusal, not a
warning downgraded from a refusal later.

Acceptance: a bay with `.flume/node_modules/@dtmd/flume` present — any
`flume` invocation re-execs the local install (verified via a
version-stamped smoke fixture distinguishing local from global),
regardless of what the global engine's own version is; the same bay
with the local install removed — invocation refuses (exit 2) naming
the pin and both versions, never silently runs a possibly-mismatched
engine; an unpinned bay behaves byte-identical to today. Non-goals:
re-exec across OS-shim differences beyond the existing win32-junction
link machinery `job new` already provisions (reused as the resolution
signal, not redesigned); multi-hop deferral (a local install that
itself defers further) — one hop only.

Amendment (operator, 2026-07-30 — resolves the
ENGINE-PIN-HANDSHAKE-JOB-DIR-MISMATCH park): the twice-stated literal
check path was a wording gap, not a deliberate bay-root resolution
point. Arm 1's check path derives from `resolveStateDirs` — the same
`flumeDir` every other state consumer uses — so a bare bay still checks
`<bay>/.flume/node_modules/@dtmd/flume` (unchanged, reduces to the
literal path above) and a `--job`/`FLUME_JOB`-scoped invocation checks
`<repoRoot>/.flume/jobs/<name>/node_modules/@dtmd/flume`, the link
`ensureFlumeLink` (`src/job.ts:133-150`) actually provisions. Swap the
fixed path in `readLocalInstall`/`engineHandshake` for the derived one;
no `job.ts` change either way; re-point the three handshake test
fixtures at the job-scoped path. Acceptance addendum: a bay provisioned
by the real `job new`/`job run` workflow re-execs its local install
through arm 1; the bare-bay acceptance above is unchanged.

## 11. `setupWorktree` package-manager-aware helper

Corrected premise: flume's
own engine has no `setupDirs` concept and no `npm ci` hardcode anywhere
in `src/`; `setupWorktree` is an optional chain-authored hook
(`Phase.ts:163-165`), and each consuming chain currently hand-rolls it,
single-package-manager, with no shared helper:

- Flume's own dogfood chain (`.flume/chain.ts:95-103`,
  `buildSetupWorktree`) and the docs' worked example
  (`docs/CHAIN-AUTHORING.md:418-458`) both hardcode
  `pnpm install --frozen-lockfile`.
- connect's chain (`C:\Users\JohnC\connectroot\connect\.flume\chain.ts:484-491`)
  hardcodes `npm ci` per `decl().setupDirs` — a field it declares itself
  (`chain.ts:330-337`, documented at `.flume/README.md:36-58`); this is
  the real site of the pattern the intake doc described as an "engine"
  hardcode. It is chain-authored code in a downstream repo, not
  flume's engine.

Each hardcode is a single package manager, duplicated by hand per repo,
with no shared, lockfile-aware default — the asymmetry the intake doc
named is real, just not where it was first located.

- Flume ships a new exported helper — analogous to the existing
  `builtinGates` precedent (`shellGate`, `tscGate`, … re-exported from
  `src/index.ts:30-37`) rather than a `Gate` itself — that inspects a
  target directory for `pnpm-lock.yaml` → runs
  `pnpm install --frozen-lockfile`; for `package-lock.json` → runs
  `npm ci`; neither present → refuses with a clear message rather than
  guessing.
- `docs/CHAIN-AUTHORING.md`'s `setupWorktree` worked example
  (currently teaching the single hardcoded `pnpm install` command) is
  rewritten in the same entry to show the new helper as the recommended
  default.
- Flume's own dogfood chain (`.flume/chain.ts`) adopts the helper in
  place of `buildSetupWorktree` — dogfood discipline, flume ships flume.

Acceptance: the helper, pointed at a `pnpm-lock.yaml` fixture dir, runs
`pnpm install --frozen-lockfile`; pointed at a `package-lock.json`
fixture dir, runs `npm ci`; pointed at a dir with neither, refuses
cleanly. Non-goals: yarn/bun lockfile support (not evidenced by either
known hardcode site); migrating connect's own chain.ts to call the new
helper — that is connect's own follow-up, dispatched separately, not
part of this entry's blast radius.

## 12. Ship detection requires a declared-files diff

`Dispatcher.ts:1033` classifies any tick that produced a new commit
(`postHead !== preHead`) as `committed`, with no check on *what* the
commit touched. Downstream, a committed entry that cherry-picks onto
trunk and passes its `afterMerge` gates is pushed onto `shipped`
unconditionally (`Dispatcher.ts:849`), which removes it from
`pending.json` via `commitPendingUpdate` (`Dispatcher.ts:870`). A commit
that only writes to a `phase.entryChannelPaths` file — a park note to
`open-questions.md`, no implementation — clears every check on that
path and is classified shipped. `8f11af9`/`35f8f96`/`90208af` is this
exact sequence, live in today's own loop: a park commit, misfiled as a
ship, caught only by a later plan audit rather than by the harness
itself.

- The fanout build commit still cherry-picks onto trunk regardless of
  content — unchanged from today (`Dispatcher.ts:770`). Channel content
  (park notes, prior-attempt context) must still land; this entry gates
  *classification*, not *landing*. A channel-only commit stays on trunk
  exactly as it does today — only whether its entry leaves `pending.json`
  changes.
- Before `shipped.push(r.entry)` (`Dispatcher.ts:849`), diff the
  cherry-picked commit — `git.showNameOnly(repoRoot, mergedSha)`, the
  same helper this function already calls for footprint capture at
  `Dispatcher.ts:776` and `:840` — against the entry's **declared**
  `files.new`/`files.edit`/`files.retire` paths (`PendingSchema.ts:106-110`).
  Not `touchedPaths()` (`PendingSchema.ts:284-291`) — that helper folds
  in `observedFiles`, itself a downstream artifact of prior
  collisions/failures, not a signal that *this* diff shipped real work.
- Predicate direction: **zero overlap → not shipped** — the entry is
  not added to `shipped`/`shippedTags`, stays in `pending.json` exactly
  as it is on disk today (no new write needed for this case — it's the
  absence of a removal). **Any overlap → shipped**, unchanged from
  today, including a real ship that also happens to touch channels or
  `CHANGELOG` alongside its declared files — the predicate only refuses
  the *zero*-declared-files case.
- Log the refusal distinctly so it isn't silent: e.g. `[flume]
  ${entry.tag}: cherry-picked ${mergedSha} touches no declared file —
  entry stays pending (channel-only commit)`, paired with the existing
  `[flume] cherry-picked ${tag} → ${sha}` line so the wave log shows
  landed-but-not-shipped distinctly from landed-and-shipped.
- No new `TickOutcome` variant, no taxonomy growth. RELEASE-v0.2 §6's
  three no-commit modes (`gate-revert`, `voluntary-bail`,
  `platform-preempt`) are untouched and orthogonal — §6 classifies
  ticks that produced **no** usable commit; this entry sits downstream
  of a commit that **did** land, cherry-picked clean, and passed
  `afterMerge` — it is a diff predicate gating `shipped.push`, not a
  fourth no-commit mode. A channel-only commit is not "reverted"
  (`mergeReverted` — that resets trunk) and not any §6 mode either: it
  legitimately lands on trunk, its entry legitimately stays pending.
  Any richer wave-outcome classification (a named bucket for this case,
  structured verdicts more broadly) is v0.8 Theme B territory — this
  entry is pinned to the predicate alone, no new outcome shape.
- Cross-reference: this entry amends `RELEASE-v0.2.md` §6's neighboring
  ship/no-commit vocabulary — §6 owns classifying commit-less ticks;
  this defines what counts as *shipped* once a commit clears cherry-pick
  and `afterMerge`, on the axis §6 doesn't cover. Say so plainly in the
  entry per that spec's own habit of naming what it amends (§1's own
  "adds to / breaks / fixes behavior behind" framing against v0.1).

Acceptance: a channel-only commit (touches only
`phase.entryChannelPaths`, the `8f11af9` shape) cherry-picks onto trunk
but its entry stays in `pending.json` and out of `shippedTags` — the
`35f8f96` misclassification does not reproduce; a normal ship (diff
touches at least one declared file, with or without also touching
channels/`CHANGELOG`) is unaffected — shipped and removed from pending
exactly as today.

## 13. In-worktree gate reverts leave a trunk footprint

Incident, 2026-07-29, three ticks in one loop-day: CLI-JUNCTION-SAFE-ENTRY
(reverted for `tests/cli.test.ts`), EXIT-CODE-CONTRACT (three paths
including `tests/loop-process-boundary.integration.test.ts`),
CJS-CONTEXT-REFUSAL (two paths, same class). The writable-paths gate
(`builtinGates.ts:210`) runs `afterCommit` inside the fanout worktree; on
failure the dispatcher drops the commit in the worktree
(`Dispatcher.ts:1187`, `noCommit: "gate-revert"` at `:1192`) and the
worktree is cleaned at wave end. Nothing reaches trunk. The `afterMerge`
failure path records per-entry footprints and commits them
(`Dispatcher.ts:975-1002`); the in-worktree revert path records nothing.
Observed consequence: the follow-on plan tick committed `plan: maintain —
empty delta, no dimension triggered` (`50cc3ac3`) and requeued the
identical entry blind — the loop re-derives into the same fence at full
tick cost with zero learning per attempt.

- On an in-worktree `afterCommit` gate revert of a fanout tick, record
  the same per-entry footprint shape the `afterMerge` path records:
  entry tag, gate name, gate message, and the specific out-of-allowance
  paths from the gate's `details`.
- Ride the existing footprint-commit mechanism (`Dispatcher.ts:975-1002`)
  so the record lands on trunk before the wave ends. No second
  bookkeeping surface.
- `prompts/build.md` gains the corresponding instruction: when edits the
  work genuinely requires fall outside the effective fence the harness
  block states (§2), the tick parks the conflict in `open-questions.md`
  (naming the paths and why) and bails voluntarily — committing into a
  guaranteed revert is never the right move. This makes fence exceedance
  a decision the plan can see, on either path. **Delivery note
  (2026-07-29): applied by operator commit — prompts, like `chain.ts`,
  sit outside every phase's fence (see park
  PROMPTS-BUILD-FENCE-INSTRUCTION); this bullet is not loop-derivable
  and no entry should carry it. The derivable remainder of this section
  is the footprint machinery + its locked test.**
- Orthogonal config note, not machinery: the dogfood chain's
  `entryChannelPaths` gains `tests/**` (operator commit, same day) —
  in this repo every behavior-changing entry forces test edits, so test
  paths ride the channel rather than each entry re-declaring them. The
  footprint requirement above stands regardless: any repo can still
  under-declare, and the fence must never fail silently.

Acceptance: a fanout tick reverted by an in-worktree gate is followed by
a trunk state whose next plan tick's inputs contain the violating paths
(a non-empty delta naming them) — the `50cc3ac3` empty-delta blindness
does not reproduce; `afterMerge` footprint behavior unchanged; a locked
test covers the footprint content for the in-worktree revert path.

## 14. CHANGELOG

- 0.7.0 section: Fixed — harness block states the effective (narrowed)
  fence on entry-scoped ticks; CLI entry runs through directory
  junctions/symlinks; module-context chain-load failure is a usage error,
  not a stack; `pack` can no longer ship stale `dist/`. Added — run
  exit-code contract (mount-dead aborts non-zero; error-and-nothing-
  shipped is non-zero); `GateContext.repoRoot`.
- 0.7.0 section, extend the existing bullets with: Added — bay
  discovery walks up from cwd (`.flume`-resident cwd counts); global
  launcher defers to a bay's local install when present (silent,
  version-proof by construction), refuses loudly when pinned and
  uninstalled, runs the invoked engine unchanged when unpinned;
  `setupWorktree` package-manager-aware helper (pnpm/npm lockfile
  detection) with the dogfood chain migrated onto it.
- 0.7.0 section, add to Fixed: a cherry-picked commit that touches only
  a phase's declared channel paths (a park note, no implementation) no
  longer classifies as shipped — the entry stays in pending.json for a
  real attempt.
- 0.7.0 section, add to Fixed: an in-worktree gate revert (writable-paths)
  now leaves the same per-entry trunk footprint as afterMerge failures —
  the next plan tick sees the violating paths instead of an empty delta,
  and build ticks park fence conflicts instead of committing into a
  guaranteed revert.
- 0.7.0 section, add (2026-07-30 amendment drain): Fixed — chain
  handoffs see the no-commit classification (`TickResult.noCommit`), so
  a voluntary-bail wave can wake plan; the engine↔pin handshake
  checks the job-scoped install path `job new` actually provisions; a
  pre-tick provisioning failure quarantines the affected entry instead
  of burning the batch, and an identically-repeating failure aborts the
  run; `status` reports supervisor liveness; `dropLastCommit` refuses
  to drop a commit the supervisor didn't create.
- Version bump + `npm publish` stay human-performed at cut time; no phase
  writes the version field.

## 15. `TickResult` carries the no-commit classification

SETUP-WORKTREE-HELPER bailed twice against the build fence and no plan
tick woke: `prompts/build.md:27` promises "plan re-derives next tick",
but the dogfood build `handoff` (`.flume/chain.ts:289-299`) wakes plan
only on `shippedTags.length > 0 || gateResults.length > 0`. The gap is
structural, not chain-authored: `Dispatcher.tick`
(`src/Dispatcher.ts:710-717`) computes the RELEASE-v0.2 §6 no-commit
classification (`voluntary-bail` / `platform-preempt` / `gate-revert`)
and discards it before `phase.handoff(result)`; `TickResult`
(`src/Phase.ts:52-75`) has no field for it. A pure-bail wave is
byte-identical to a genuine nothing-pickable no-op from where any
handoff sits — no chain, however written, can wake on bail today.

- `TickResult` gains `noCommit?: NoCommitMode`, reusing the type
  already defined in `src/Dispatcher.ts`. Present iff the wave produced
  no usable commit, carrying the classification already computed;
  absent on committed ticks.
- `Dispatcher.tick` folds the already-computed `noCommit` into `result`
  before calling `phase.handoff(result)`. No new computation — the
  value exists today and is dropped.
- Dogfood chain leg (operator-applied, same class as §13's prompt
  bullet — not loop-derivable, no entry carries it): the build
  `handoff` in `.flume/chain.ts` adds `result.noCommit ===
  "voluntary-bail"` to its wake condition, so the build prompt's
  park-and-bail promise actually fires.

Acceptance: a voluntary-bail wave's handoff receives `noCommit:
"voluntary-bail"`; a committed wave's handoff receives no `noCommit`
field; existing handoffs that ignore the field behave byte-identically.

## 16. Supervisor provisioning failures: quarantine, then abort

Incident (batch 3, v0.7 loop, 2026-07-29 — `.flume/loop-20260729.log`):
a deterministic pre-tick worktree-sweep EBUSY (an external handle-holder
on `.flume/worktrees/ship-detection-declared-files-diff`) burned 12 of
16 ticks — every tick re-hit the identical wall, exited 1, and the
supervisor logged "continuing" until `--max`, while 6 of 7 queue
entries stayed pickable. §4 names the don't-burn principle but scopes
only the load/mount class; pre-tick provisioning is a distinct class
with the same burn shape. (Rename-aside is no rescue: delete and rename
of a held dir are both denied; it ends empty-but-held.)

Ruled (operator, 2026-07-30) — both legs, not either alone:

- **Per-entry quarantine.** When a tick fails in pre-tick worktree
  provisioning (sweep or create) for a specific entry's slug, the
  supervisor quarantines that slug for the remainder of the run: the
  entry stays in `pending.json` untouched, other entries keep
  dispatching. Quarantine is run-scoped — a fresh run retries the slug,
  so a transient hold costs at most the rest of one batch. Log the
  quarantine distinctly (entry tag, failure signature) so the skip is
  visible, never silent.
- **Consecutive-identical-failure backstop.** If the same failure
  signature fails three consecutive ticks with no successful tick
  between them — any class, covering non-entry-scoped deterministic
  failures the quarantine can't isolate — the run aborts non-zero with
  a summary naming the repeated signature. Generalizes §4's mount-dead
  abort past its class without touching §4's own semantics.

Both constants (run-scoped quarantine; the three-failure threshold)
ship here as engine defaults; `spec/RELEASE-v0.8.md` §8 opens them as
chain-overridable configuration. This section deliberately does not
design that config surface (per `.claude/rules/engine-boundary.md`).

Acceptance: replaying the incident shape (one entry's worktree dir
held, other entries pickable) quarantines the held slug after its first
failure and works the remaining entries to batch completion; a
repo-level deterministic failure aborts on the third identical
consecutive failure instead of burning to `--max`; a failure that
clears on the next tick neither quarantines beyond the run nor trips
the backstop.

## 17. `status` shows supervisor liveness; `dropLastCommit` checks tip ownership

Incident (2026-07-29, reflog evidence): two supervisors ran one tree.
The operator relaunched while a prior batch's supervisor was still
alive, because `flume status` reads baton awake-markers only and
printed "hibernating", and the operator deleted `loop.pid` on a stale
assumption. The stale supervisor's `dropLastCommit` then dropped two
commits it did not own (`19be056` — coincidentally harmless; `279bd8b`
— recovered by cherry-pick). The loop-lock liveness probe
(`src/cli.ts:731-747`) already refuses relaunch on a live pidfile —
verified, no gap there. The two real gaps:

- **`status` surfaces supervisor liveness.** Beside the awake markers:
  probe the top-level `loop.pid` for process liveness ("supervisor pid
  N live" vs "loop.pid present, process dead — stale"; no pidfile →
  unchanged output), reusing the `liveLoopPid` probe shape
  (`src/job.ts:355`) the job path already has. An operator's relaunch
  judgment reads truth instead of inferring it from "hibernating".
- **`dropLastCommit` verifies tip ownership.** The supervisor remembers
  the sha of each commit it creates; `dropLastCommit` (`src/git.ts:55`,
  callsites `src/Dispatcher.ts:609`, `:1091`) refuses — loudly, naming
  both shas — unless the current tip is a sha this supervisor itself
  created. Dropping another writer's commit blind is the defect; a
  refusal leaves recovery to the operator with the evidence in hand.

Acceptance: `status` with a live supervisor names its pid; with a stale
pidfile says so; with no pidfile is unchanged. A `dropLastCommit`
attempt against a tip this supervisor didn't create refuses, names both
shas, and leaves the tip in place.
