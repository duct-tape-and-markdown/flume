/**
 * State-root and config-dir resolution — the `FLUME_DIR` / `FLUME_CONFIG_DIR`
 * arithmetic, the bay walk-up it resolves against, and the refusals that
 * arithmetic carries.
 *
 * Named for the two roots it resolves, because that is the whole job: one
 * checkout resolves one state root (`spec/jobs.md`, *The checkout is the unit
 * of isolation*), so there is no third selector to arbitrate between and no
 * second authority to conflict with.
 */

import { readdirSync } from "node:fs";
import { resolve, dirname, basename } from "node:path";

import { blockLineOffender } from "./blockLine.ts";
import { existsLoud, statLoud } from "./fsProbe.ts";
import { canonicalDir } from "./pathIdentity.ts";
import {
  defaultStateRoot,
  namespacedJoin,
  STATE_ROOT_DIRNAME,
  STATE_ROOT_NAMES,
} from "./paths.ts";

/**
 * The family this module's refusals take: roots that resolved fine and are
 * the wrong ones — a pair that will not compose, or one nothing downstream
 * can state — thrown where they resolve and reported by the seam that asked
 * for them. One class at that seam's catch, so a refusal added here reaches
 * the operator as a sentence rather than through the CLI's raw-stack arm.
 */
export class StateRootResolutionError extends Error {}

/**
 * A `FLUME_DIR_RESOLVED_FOR` stamp already present in the env that disagrees
 * with this invocation's freshly-resolved `repoRoot` — provenance evidence
 * that `FLUME_DIR` was canonicalized and written back by a *different*
 * repo's flume process, then inherited across a process/environment
 * boundary that never should have crossed a repo. Provenance is stamped,
 * never inferred: a `FLUME_DIR` typed fresh for this invocation carries no
 * stamp at all, so it is never refused on this basis regardless of what its
 * path happens to look like.
 *
 * The stamp is what the refusal keys on, so the stamp is what the remedy
 * names: clearing it is necessary, and clearing it *alone* while `FLUME_DIR`
 * still points at the other repo would resolve straight into the hazard this
 * guard exists to stop. The message therefore names both vars when
 * `FLUME_DIR` is set and the stamp alone when it is not — and the
 * remedy-agreement pins in `tests/cliStateDirs.test.ts` read the var
 * names back out of the message and apply them, so a message that names a
 * remedy which does not clear the refusal fails the suite.
 */
export class CrossRepoFlumeDirError extends StateRootResolutionError {}

/**
 * Walk up from `cwd` looking for the nearest `.flume` — the same resolution
 * git applies to `.git/`. `cwd` itself counts as inside the bay: if its
 * basename is `.flume`, the bay root is its parent, no walk needed. If no
 * ancestor has a `.flume`, fall back to `cwd` unchanged so a first tick in a
 * fresh, undocked repo still resolves `.flume` there rather than reaching for
 * an unrelated ancestor.
 *
 * Absent is the only silent reading: `existsLoud` (src/fsProbe.ts) throws on
 * a `.flume` that is present but unstattable (a symlink loop, a
 * permission-denied parent) rather than reading it as absent and walking
 * *past* the operator's own bay to an unrelated ancestor's — or to the
 * no-dock fallback — which would retarget every state-dir resolution that
 * follows (`.claude/rules/engineering.md`, "Loud or nothing").
 */
export function resolveRepoRoot(cwd: string): string {
  if (basename(cwd) === STATE_ROOT_DIRNAME) return dirname(cwd);
  let dir = cwd;
  for (;;) {
    if (existsLoud(namespacedJoin(defaultStateRoot(dir)))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return cwd;
    dir = parent;
  }
}

/**
 * A second state root resolved in a checkout that already holds flume state of
 * its own. One checkout resolves one state root (`spec/jobs.md`, *The checkout
 * is the unit of isolation*), and the two would key everything they separate
 * by the same checkout: one tip, one tip claim, one branch namespace, one
 * worktree base. Unrefused, that surfaces several steps on as git's error over
 * a branch the first root's tick holds, in a vocabulary naming neither root.
 */
export class SecondStateRootError extends StateRootResolutionError {}

/**
 * A resolved state root no line of block text holds as it is —
 * `blockLineOffender` (`src/blockLine.ts`): a line break inside it, or
 * whitespace at either end.
 *
 * The tip claim states the root its holder resolved on its third line, so a
 * refusal there names the root holding the tip beside the one refused
 * (`spec/loop.md`, *The loop lock and the tip claim*). That line is block
 * text and the claim's own decode reads it as such: a break leaves a third
 * line stating a root nobody resolved and a fourth no reader expects, and a
 * fringe byte comes off in the read, which hands every reader of that line —
 * the claim refusal, `flume status`'s claim row — a neighbouring root
 * confidently (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * Refused here rather than at that write, three layers down: the root is
 * what the operator typed and every verb's work follows it, so a verb that
 * provisioned a worktree base and minted a branch before the claim's write
 * refused would have moved the disk under a root flume cannot state. The
 * predicate is the shared one, never a copy narrowed to the arms a resolved
 * root can reach — an absolute path carries no leading fringe, and the arm a
 * narrowing drops is the arm the next caller hands it
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 */
export class UnspellableStateRootError extends StateRootResolutionError {}

/**
 * Whether the runtime-owned `name` under `bay` **holds** anything — the
 * evidence test, one level below the name itself.
 *
 * A file standing there was written: a stop flag, a loop lock, a verdict log.
 * Presence is the whole of what each carries, so presence is the evidence. A
 * directory outlives what was put in it, and an emptied one is not state:
 * `Baton.wake` (`src/Baton.ts`) makes `awake/` for the first flag and
 * `Baton.sleep` takes the last flag back out without removing the directory,
 * so a run that woke a phase and slept it leaves an empty directory behind
 * that carries nothing. Hence a directory is evidence only when it holds an
 * entry.
 *
 * Absent is the only silent reading, the disposition every probe in this file
 * takes: a name that is not there holds nothing. Every other stat failure
 * throws, and the listing below runs only over a path already proven a
 * directory (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
function holdsState(bay: string, name: string): boolean {
  const path = namespacedJoin(bay, name);
  const at = statLoud(path);
  if (at === undefined) return false;
  if (!at.isDirectory()) return true;
  return readdirSync(path).length > 0;
}

/**
 * The runtime-owned name under `<repoRoot>/.flume` that makes the bay a state
 * root the runtime has written into, or `undefined` when the checkout holds no
 * flume state of its own.
 *
 * The bay the walk above probes for, read two levels deeper — and the depth is
 * the whole distinction. A bay holding a chain and its convention dirs is this
 * run's *config* dir, which `FLUME_CONFIG_DIR` leaves at the default while
 * `FLUME_DIR` relocates state alone: the documented split (spec/cli.md,
 * *State-root and config-dir resolution*), and no second root at all. A bay
 * holding one of `STATE_ROOT_NAMES` that {@link holdsState} — a standing flag,
 * a lock, a verdict, a populated runtime directory — is a root with a baton, a
 * worktree base or a verdict log of its own, which is the flume state a second
 * root in the same checkout collides with. A runtime name that holds nothing
 * is a directory some earlier run emptied, not state standing in it, and the
 * documented relocation still composes over it.
 *
 * Only a directory can hold state, so a bay that is a plain file answers
 * `undefined`: what this asks is whether a *second* root stands in the
 * checkout, and an obstructed bay is neither that question nor its refusal.
 */
function checkoutStateRootArtifact(repoRoot: string): string | undefined {
  const own = defaultStateRoot(repoRoot);
  const bay = namespacedJoin(own);
  const at = statLoud(bay);
  if (at === undefined || !at.isDirectory()) return undefined;
  // The bay is proven a directory here, so every probe beneath it answers
  // absent or throws — neither reads an obstructed ancestor as an empty bay
  // (`.claude/rules/engineering.md`, *Loud or nothing*).
  return Object.values(STATE_ROOT_NAMES).find((name) => holdsState(own, name));
}

/**
 * Resolve the mutable-state root (`flumeDir`) and the chain+prompt dir
 * (`configDir`) from `env`, canonicalizing each to an **absolute** path, and
 * write the resolved values back into `env`.
 *
 * Writing back is the point: every spawned child — an agent, a gate's shell,
 * a loop-spawned tick — inherits the single resolved value from `FLUME_DIR` /
 * `FLUME_CONFIG_DIR` rather than re-deriving the default or falling back to a
 * coincidentally-equal `configDir`. The env is that child-process channel,
 * not the chain's read path: a chain takes its roots from `FlumeApi.paths`,
 * which `buildFlumeApi` requires and which carries these same values by
 * reference (spec/chain.md, "Per-run artifacts belong under `FLUME_DIR`").
 *
 * Both default to `<repoRoot>/.flume` when unset; a set-but-relative value is
 * resolved against the cwd. Independent of one another: a dock sets both to its
 * ephemeral dir to co-locate config and state.
 *
 * Nothing else retargets `flumeDir` below the root (spec/cli.md, *State-root
 * and config-dir resolution*). `FLUME_DIR` is the one authority over it, so
 * the written-back set is exactly these two dirs and the provenance stamp:
 * a var the resolution never reads is never a var it writes.
 *
 * Cross-repo inheritance refusal: provenance is stamped, never inferred
 * (spec/cli.md, "State-root and config-dir resolution"). The write-back
 * below stamps `FLUME_DIR_RESOLVED_FOR=<repoRoot>` alongside the dirs; a
 * later call that inherits an env already carrying that stamp for a
 * *different* repo throws {@link CrossRepoFlumeDirError} rather than
 * writing there — the shape observed 2026-08-03 when a nested `flume wake`
 * inherited its parent process's `FLUME_DIR` instead of resolving fresh
 * against its own cwd. The refusal fires only when the stamp is present and
 * disagrees; a `FLUME_DIR` typed fresh for this invocation carries no
 * stamp and is never refused on that basis, whatever its path looks like.
 * *A different repo* is decided through `canonicalDir`
 * (`src/pathIdentity.ts`), the fold the second-root comparison below decides
 * through too: one checkout reached under two on-disk spellings — a stamp written
 * for its real path, this invocation's root discovered through a link, or the
 * reverse — is one repo, and refusing it as another repo's hands the operator
 * a message naming one directory twice and a remedy that unsets the stamp it
 * wrote itself (`.claude/rules/engineering.md`, *The fix lands at the
 * mechanism*).
 *
 * Unspellable-root refusal: a resolved `flumeDir` no line of block text
 * holds as it is throws {@link UnspellableStateRootError}, naming the root
 * and the byte, ahead of every other reading here and so before anything on
 * disk moves — the root the tip claim states on one line, refused where the
 * operator's value resolved rather than three layers down at that claim's
 * write (`spec/loop.md`, *The loop lock and the tip claim*).
 *
 * Second-state-root refusal: a resolved `flumeDir` that is not the checkout's
 * own, in a checkout that already holds flume state of its own
 * ({@link checkoutStateRootArtifact}), throws {@link SecondStateRootError} —
 * before the write-back, so neither root is published and nothing downstream
 * is provisioned under either (`spec/jobs.md`, *The checkout is the unit of
 * isolation*).
 *
 * *Not the checkout's own* is decided through `canonicalDir`
 * (`src/pathIdentity.ts`) rather than by comparing the two absolutized
 * strings: a `FLUME_DIR` typed through a symlink, or a checkout reached
 * through one, names the bay the run is already using in a second spelling,
 * and refusing that as a second root hands the operator a message naming one
 * directory twice. The fold is the one the bay-root comparison already
 * spends, shared rather than spelled again beside it
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 *
 * Both comparisons fold **only where the two spellings differ**. Equal
 * strings fold equal, so an unconditional fold over a pair that is one
 * string by construction is a disk read spent to prove a string equals
 * itself — and the default invocation is exactly that pair on both sides:
 * `flumeDir` *is* `own` by assignment while `FLUME_DIR` is unset, and an
 * inherited stamp *is* the `resolve(repoRoot)` a prior call wrote. So the
 * arithmetic reaches the disk nowhere at all on the path every tick takes.
 *
 * What it reads when the spellings do differ still earns itself: two names
 * for one directory is a question only the OS can answer, and
 * {@link checkoutStateRootArtifact}'s reads sit past a fold that already
 * disagreed, where relocating state alone while the chain stays in the bay
 * is the documented split — so the bay's presence decides nothing here and
 * its contents decide everything.
 */
export function resolveStateDirs(
  env: NodeJS.ProcessEnv,
  repoRoot: string,
): { flumeDir: string; configDir: string } {
  // This invocation's own name for the repo root: the spelling the stamp is
  // written in below, and so the one an inherited stamp is compared against.
  // A stamp this repo's own prior call wrote is that string character for
  // character, and equal strings fold equal, so the fold is spent only on a
  // stamp that actually reads differently.
  const resolvedRepoRoot = resolve(repoRoot);
  if (
    env.FLUME_DIR_RESOLVED_FOR &&
    env.FLUME_DIR_RESOLVED_FOR !== resolvedRepoRoot &&
    canonicalDir(env.FLUME_DIR_RESOLVED_FOR) !== canonicalDir(resolvedRepoRoot)
  ) {
    // Both halves of the message vary with whether `FLUME_DIR` came along:
    // an inherited stamp can outlive the dir it was written beside, and
    // naming an unset var — as a value in the evidence or as a var to clear
    // in the remedy — sends the operator to a no-op.
    const evidence = env.FLUME_DIR
      ? `FLUME_DIR ${env.FLUME_DIR} was resolved for repo ${env.FLUME_DIR_RESOLVED_FOR}`
      : `an inherited FLUME_DIR_RESOLVED_FOR stamp names repo ${env.FLUME_DIR_RESOLVED_FOR}`;
    const remedy = env.FLUME_DIR
      ? `Unset FLUME_DIR and FLUME_DIR_RESOLVED_FOR together`
      : `Unset FLUME_DIR_RESOLVED_FOR`;
    throw new CrossRepoFlumeDirError(
      `${evidence}, not this invocation's resolved repo root ${repoRoot} — ` +
        `refusing to write there (inherited from a different repo's flume ` +
        `process). ${remedy} to resolve fresh against this repo.`,
    );
  }
  // The checkout's own state root: what both dirs default to, and what the
  // second-root refusal below compares a relocated one against.
  const own = defaultStateRoot(repoRoot);
  const flumeDir = env.FLUME_DIR ? resolve(env.FLUME_DIR) : own;
  const configDir = env.FLUME_CONFIG_DIR ? resolve(env.FLUME_CONFIG_DIR) : own;
  // Ahead of every other reading of the root, because this one is about the
  // root's own bytes rather than about which directory it names: a root
  // nothing downstream can state is unusable whatever else resolves, and the
  // second-root sentence below would quote it into a message carrying the
  // break itself. No disk is read to decide it.
  const offender = blockLineOffender(flumeDir);
  if (offender !== undefined) {
    // The remedy names the var that produced this root and no other: an
    // unset `FLUME_DIR` sends the operator to a no-op, and the default root
    // carries the checkout's own path, which is what there is to move.
    const remedy = env.FLUME_DIR
      ? `Point FLUME_DIR at a root carrying neither.`
      : `Move this checkout to a path carrying neither, or point FLUME_DIR ` +
        `at a root that does not.`;
    throw new UnspellableStateRootError(
      `state root ${JSON.stringify(flumeDir)} carries ` +
        `${JSON.stringify(offender.byte)} at index ${offender.index}, and no ` +
        `line of block text holds a line break or whitespace at either end. ` +
        `The tip claim states the root its holder resolved on one line, so ` +
        `this root cannot be stated: a break would leave a line naming a ` +
        `root nobody resolved, and a fringe byte comes off in the read, ` +
        `handing every reader of that line a neighbouring root. Refused ` +
        `where the roots resolve, before anything on disk moves. ${remedy}`,
    );
  }
  // Folded on both sides where they differ, never decided on the raw
  // comparison alone: the refusal is about two directories, and the env
  // carries whichever spelling the operator typed. What is published below
  // stays that spelling — the fold decides identity, not what a child
  // inherits. With `FLUME_DIR` unset `flumeDir` is `own` by assignment, and
  // one string is one directory without asking the disk.
  if (flumeDir !== own && canonicalDir(flumeDir) !== canonicalDir(own)) {
    const artifact = checkoutStateRootArtifact(repoRoot);
    if (artifact !== undefined)
      throw new SecondStateRootError(
        `state root ${flumeDir} was resolved in checkout ${repoRoot}, which ` +
          `already holds flume state of its own at ${own} — ${artifact} ` +
          `stands there. One checkout resolves one state root: both of these ` +
          `key their work by this checkout's tip, its tip claim and its ` +
          `branch names, so the second one separates nothing and fails ` +
          `several steps on as git's error over a branch the first root's ` +
          `tick holds. Give this effort a checkout of its own (git worktree ` +
          `add) and run it there, or leave FLUME_DIR unset to resolve ${own}.`,
      );
  }
  env.FLUME_DIR = flumeDir;
  env.FLUME_CONFIG_DIR = configDir;
  env.FLUME_DIR_RESOLVED_FOR = resolvedRepoRoot;
  return { flumeDir, configDir };
}
