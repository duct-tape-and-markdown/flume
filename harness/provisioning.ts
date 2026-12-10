/**
 * The declared `setup` reduced to provisioning one checkout
 * (`spec/harness.md`, *The runner interface*) — the reduction, the queue of
 * one a declared `serialize` takes its turns in, the per-directory install,
 * and the worktree hook that runs the reduction over a provisioned tree.
 *
 * **One reduction, every caller.** The chain factory builds one and hands
 * the same value to the worktree hook and to the runner factory
 * (`chain.ts`), so a base checkout and a wave's worktrees are provisioned by
 * the same rule and take their turns in the same line
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */

import { resolve } from "node:path";

import type { FlumeApi } from "../src/flumeApi.ts";
import type { Phase } from "../src/Phase.ts";
import { installPlan } from "../src/setupWorktree.ts";
import { execFileWithShimRetry } from "../src/spawnShim.ts";

import type { Declaration } from "./declaration.ts";
import { runnableShell, shellArgs } from "./declaredShell.ts";
import { MAX_OUTPUT_BYTES } from "./exec.ts";

/**
 * The declared `setup`, reduced to provisioning one checkout at its root.
 *
 * `directories` says where, `restore` says how: undeclared, each directory
 * gets the engine's own lockfile-aware install; declared, the command runs
 * in each directory instead — which is what a consumer whose stack has no
 * lockfile the engine reads (cargo, dotnet, a script) declares. With no
 * setup declared at all the root itself gets the engine's installer — one
 * answer for every tree the package provisions, so a consumer that said
 * nothing has its build worktrees, its plan slices' worktrees and the base
 * checkout its runner judges at installed by the same rule.
 *
 * Both arms that take that installer are refused at load where it cannot
 * read this consumer's own tree — the root for silence, each declared
 * directory for a `setup` that named no restore
 * ({@link refuseUnreadableTree}).
 *
 * One reduction, two callers: {@link worktreeSetup} below and the runner
 * factory the chain hands it to (`chain.ts`). A second one built beside
 * either would be a chain restating what this one already decides
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 *
 * Which is also why `setup.serialize` is honoured *here* rather than at
 * either caller: the queue is this reduction's own, so a wave's worktree
 * hooks and the base checkout the runner provisions take their turns in one
 * line. A second queue built beside this one would let the base checkout
 * warm the cache under a worktree that was promised exclusivity.
 */
export function provisioning(
  api: FlumeApi,
  declaration: Declaration,
): (root: string) => Promise<void> {
  const setup = declaration.setup;
  if (setup === undefined) {
    refuseUnreadableTree(
      api.paths.repoRoot,
      "this declaration names no `setup`, so every tree the package " +
        "provisions takes the engine's lockfile-aware install at its root",
      "declare a `setup` whose `restore` installs this tree",
    );
    return (root) => api.setupWorktree(root);
  }
  const install = installing(api, declaration, setup);
  const walk = async (root: string): Promise<void> => {
    for (const directory of setup.directories) {
      await install(resolve(root, directory));
    }
  };
  // The restore alone, and one worktree's whole walk at a time: the claim a
  // consumer makes is about the command it wrote, and it makes it per
  // checkout, so a tree's directories are restored contiguously rather than
  // interleaved with another tree's. A declaration naming no restore is
  // provisioned by the engine's installer, which a wave has always run
  // concurrently and which this knob does not reach (`declaration.ts`).
  if (setup.restore === undefined || setup.serialize !== true) return walk;
  const turn = oneAtATime();
  return (root) => turn(() => walk(root));
}

/**
 * The engine's lockfile-aware installer, refused where it cannot read the
 * tree it would be run in — the one probe both arms that take it share: a
 * declaration naming no `setup`, over the repository root, and a `setup`
 * naming directories and no `restore`, over each declared directory.
 * `taking` names the arm that took the installer and `fix` the declaration
 * that would replace it; the lockfiles owed and the rest of the refusal are
 * this one site's, so neither arm spells a set or a remedy of its own
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 *
 * Refused here rather than per tree, and at load rather than at the tick
 * that first needed a worktree, for the reason the declared shell's probe is
 * refused at load (`declaredShell.ts`): an installer with no lockfile to
 * read strands every tree the package provisions — a fanout wave's
 * worktrees, each plan slice's, and the base checkout the runner judges at —
 * so reporting it once, naming the two declarations that fix it, is the
 * alternative to the same failure arriving once per tree, hours in
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * The tree probed is the repository root, or a declared directory resolved
 * against it, because that checkout is the only one that exists at load. It
 * stands in for the trees the package provisions rather than answering for
 * them: each of those is a checkout of its own — a wave's worktree, a plan
 * slice's, the base the runner plants — and each is probed where it is
 * installed, the installer refusing in the tree it was handed when that tree
 * holds no lockfile it reads (`setupWorktree`, `src/setupWorktree.ts`). Which
 * is what makes a proxy sound here: all this probe moves is when the report
 * arrives, and nothing but a tree's own read decides that tree.
 *
 * A declared directory the repository root does not hold is refused on this
 * same probe, because no lockfile stands in an absent directory and the probe
 * cannot tell that from a directory holding none. Refusing is the answer
 * rather than reading past an input that did not resolve
 * (`.claude/rules/engineering.md`, *Loud or nothing*): the `fix` this site is
 * handed names the declaration that would replace the installer there, and
 * the message names the lockfiles as the other way out.
 *
 * Which lockfiles those are is the engine's fact, asked rather than spelled
 * (`installPlan`, `src/setupWorktree.ts`), so this refusal cannot come to
 * name a set the installer no longer reads
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 */
function refuseUnreadableTree(dir: string, taking: string, fix: string): void {
  const { install, lockfiles } = installPlan(dir);
  if (install !== undefined) return;
  throw new Error(
    `${taking}, and ${dir} carries no ${lockfiles.join(" or ")} for it to ` +
      `read: ${fix}, or commit one of those lockfiles ` +
      `(spec/harness.md, What a consumer declares)`,
  );
}

/**
 * A queue of one: each job starts when the job before it has settled, in the
 * order the calls arrived.
 *
 * Settled, not fulfilled. A restore that throws is that entry's provisioning
 * failure and parks it alone (`spec/worktrees.md`, *`setupWorktree` and
 * `teardownWorktree` — the chain's provisioning hooks*), so the rejection
 * reaches the caller who queued it and the queue itself keeps its own tail
 * resolved — a wave whose first restore failed still hands the next worktree
 * its turn rather than rejecting every one behind it.
 */
function oneAtATime(): (job: () => Promise<void>) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (job) => {
    const turn = tail.then(job);
    tail = turn.then(
      () => {},
      () => {},
    );
    return turn;
  };
}

/**
 * How one declared directory is installed: the engine's own lockfile-aware
 * install, or the consumer's `restore` under the shell the declaration
 * named.
 *
 * A restore is a command line the consumer wrote, so it takes the shell and
 * the invocation form every other such line takes — a gate's command, a
 * gate's script — rather than a spawn of its own beside them
 * (`declaredShell.ts`). The shell is resolved once here, at chain load: a
 * host that will not run it strands every worktree this hook provisions, and
 * a wave of entries each parking on its own setup is that refusal arriving
 * once per entry, hours late (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 */
function installing(
  api: FlumeApi,
  declaration: Declaration,
  setup: NonNullable<Declaration["setup"]>,
): (cwd: string) => Promise<void> {
  const restore = setup.restore;
  if (restore === undefined) {
    // Every declared directory, against the one checkout that exists at
    // load: a `setup` that named no restore took the engine's installer in
    // each of them, and a directory with no lockfile it reads strands every
    // worktree the same way silence does (`refuseUnreadableTree`).
    for (const directory of setup.directories) {
      refuseUnreadableTree(
        resolve(api.paths.repoRoot, directory),
        `this declaration's \`setup\` names \`${directory}\` and no ` +
          `\`restore\`, so every tree the package provisions takes the ` +
          `engine's lockfile-aware install in that directory`,
        "give that `setup` a `restore` that installs it",
      );
    }
    return (cwd) => api.setupWorktree(cwd);
  }
  const shell = runnableShell(api, declaration.shell, `\`setup.restore\` "${restore}"`);
  return async (cwd) => {
    // The cap is this site's to state: a consumer's restore command is
    // arbitrary, its output is read by nothing here, and node's inherited
    // 1 MiB reports an overrun where an exit status would sit — a verbose
    // install arriving as a restore that never ran
    // (`.claude/rules/platform-facts.md`, *Node caps a captured child
    // stream at 1 MiB, and reports the overrun as a spawn failure*). One
    // number with the rest of the package's captures.
    await execFileWithShimRetry(shell, shellArgs(restore), {
      cwd,
      maxBuffer: MAX_OUTPUT_BYTES,
    });
  };
}

/**
 * The hook every provisioned worktree runs: the reduction above, over the
 * tree the tick was handed.
 *
 * Every tree, including one a consumer declared no `setup` for — what that
 * silence reduces to is the engine's installer at the root
 * ({@link provisioning}), which is the same answer the runner's base
 * checkout takes, so one question has one answer rather than an install for
 * the tree the suite is judged in and no hook at all for the tree the work
 * is built in (`spec/harness.md`, *The runner interface*).
 *
 * A throw here parks that one entry rather than the wave
 * (`spec/worktrees.md`, *Every `.git/worktrees` mutation is serialized; the
 * agent fanout is not*).
 */
export function worktreeSetup(
  provision: (root: string) => Promise<void>,
): NonNullable<Phase["setupWorktree"]> {
  return async ({ worktreePath }) => {
    await provision(worktreePath);
  };
}
