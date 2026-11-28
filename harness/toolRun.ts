/**
 * What a shipped runner does around the one thing that is its own: spawning
 * the consumer's tool once in a tree, and laying down the tree a base run is
 * judged in.
 *
 * `vitestRunner.ts` and `scriptRunner.ts` differ in how they *read* a run —
 * vitest's JSON report against a validator's verdict lines. Everything either
 * of them does before that read is the same sequence, so it lives here with
 * two callers rather than as two copies one change can move apart
 * (`.claude/rules/engineering.md`, *A module is one job*).
 *
 * Nothing here interprets. A refusal is raised where it is detected, and
 * every other observation leaves as a fact for the caller that knows what it
 * means (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 */

import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { existsLoud } from "../src/fsProbe.js";
import { escapesRoot, namespacedJoin } from "../src/paths.js";
import { execFileWithShimRetry } from "../src/spawnShim.js";

import { MAX_OUTPUT_BYTES } from "./exec.js";
import type { RunnerContext } from "./runner.js";

/** What one spawn of a consumer's tool left behind. */
export interface CapturedRun {
  /** Everything the command wrote to stdout, verbatim. */
  readonly stdout: string;
  /**
   * Everything it wrote to stderr, verbatim.
   *
   * Both streams are piped rather than inherited — a gate's child output is
   * the engine's to surface, never the operator's terminal — so a tool that
   * explains a failure on stderr has said it here or nowhere. A reader whose
   * own subject is missing has nothing else to go on, which is what
   * {@link lastOutput} exists for.
   */
  readonly stderr: string;
  /**
   * The status it exited with, `0` where it exited clean. A run that never
   * started and a run a signal took down have no status to state, so both
   * throw rather than reporting one.
   */
  readonly status: number;
}

/** How much of each end of a stream a refusal quotes. */
const QUOTED_END_CHARS = 1000;

/**
 * One stream, cut at both ends rather than at one.
 *
 * A tool's account of a failure puts what failed at its top and the site it
 * happened at its bottom, with the frames between them long enough to push
 * the first out of a tail-only quote: vitest's block for one unhandled
 * rejection is 2.4 KB of stderr whose error line is in the first 100
 * characters and whose "originated in" line is in the last 500 (measured,
 * vitest 2.1.9). A quote that keeps one end of that hands the operator a
 * failure with no site or a site with no failure, which is a refusal that
 * names nothing actionable. So both ends are kept, with what fell between
 * them counted where it was dropped; a stream that fits is quoted whole.
 */
const quoted = (stream: string): string => {
  if (stream.trim() === "") return "(nothing)";
  if (stream.length <= 2 * QUOTED_END_CHARS) return stream;
  const dropped = stream.length - 2 * QUOTED_END_CHARS;
  return (
    `${stream.slice(0, QUOTED_END_CHARS)}\n` +
    `[… ${dropped} characters dropped …]\n` +
    `${stream.slice(-QUOTED_END_CHARS)}`
  );
};

/**
 * What one run printed, for a refusal whose subject the runner could not
 * read — a report that is not there, a report the process contradicts, output
 * answering no name that was asked about. A tool that failed before it could
 * write what the runner reads states why on stderr, so the capture holds the
 * whole account of such a failure and a refusal quoting stdout alone drops
 * it (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*). The tree these refusals name is reclaimed with the
 * gate the run was driven inside, so what is in the message is what the
 * operator gets.
 *
 * Both streams are named every time, empty or not: an operator reads "the
 * child printed nothing" as that, rather than reading an empty quote as one
 * that went missing.
 */
export function lastOutput(run: CapturedRun): string {
  return `Last stdout:\n${quoted(run.stdout)}\nLast stderr:\n${quoted(run.stderr)}`;
}

/**
 * Spawn `command` in `cwd` and hand back both the streams it wrote and the
 * status it exited with.
 *
 * A non-zero exit is an ordinary way for a test tool to say that something
 * failed while the report the runner reads is still on stdout, so that case
 * is told from a spawn that never started — where `code` is an errno string
 * and there is no output to hand back at all — and the status leaves as a
 * fact beside the output rather than as a verdict over it. Which of the two
 * the caller reads, and what their disagreement means, is the caller's alone
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 */
export async function captureRun(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<CapturedRun> {
  try {
    const { stdout, stderr } = await execFileWithShimRetry(command, [...args], {
      cwd,
      maxBuffer: MAX_OUTPUT_BYTES,
    });
    return { stdout, stderr, status: 0 };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    // Both streams or neither: node attaches what it captured of each to the
    // error together, so an exit carrying one and not the other is not the
    // shape this arm decodes, and reporting an empty stderr nobody read would
    // be the silent degradation the refusals downstream are built on not
    // happening (`.claude/rules/engineering.md`, *Loud or nothing*).
    if (
      typeof e.code === "number" &&
      typeof e.stdout === "string" &&
      typeof e.stderr === "string"
    ) {
      return { stdout: e.stdout, stderr: e.stderr, status: e.code };
    }
    throw err;
  }
}

/** One base run's tree, before the tool that judges it is spawned. */
interface BaseTreeRequest {
  /**
   * The operation a refusal names — `vitestRunner.runAtBase`. The refusals
   * below are the runner's own contract, so they read as the caller's message
   * rather than as this module's.
   */
  readonly label: string;
  /** The run-relative files whose working-tree bytes are laid over the base. */
  readonly files: readonly string[];
  /** The commit the tree is checked out at. */
  readonly baseSha: string;
  /** The tree the bytes are read from. */
  readonly cwd: string;
}

/**
 * The tree a base run is judged in: a detached checkout of `baseSha` with the
 * working-tree bytes of `files` laid over it, provisioned the way a build
 * worktree is. Returns where it landed.
 *
 * Every refusal precedes the checkout: a selection that cannot be laid down
 * makes the run unjudgeable either way, and refusing afterwards spends a `git
 * worktree add` to reach the same error.
 */
export async function baseTree(
  ctx: RunnerContext,
  request: BaseTreeRequest,
): Promise<string> {
  const { label, files, baseSha, cwd } = request;
  if (files.length === 0) {
    throw new Error(
      `${label}: no files to lay over the base. A base run ` +
        "with no selection runs the whole suite there, which judges the " +
        "wrong thing and costs a suite.",
    );
  }
  // Read the selection out of the caller's tree before asking for anything:
  // a file that is not there, or one that is not in that tree at all, makes
  // the run unjudgeable.
  //
  // The selection is run-relative, so the same arithmetic that carries it out
  // of `cwd` carries the lay-down below out of the worktree: bounding it here
  // bounds both, and bounds it for every runner, since this is the one site
  // that lays a selection down. The escape verdict itself is the engine's —
  // `escapesRoot` is where "leaves a root" is spelled, and a prefix test here
  // would be a second spelling that reads an interior climb as inside
  // (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
  const root = resolve(cwd);
  const sources = files.map((f) => {
    const from = resolve(root, f);
    if (escapesRoot(root, from)) {
      throw new Error(
        `${label}: ${f} resolves outside the tree at ${cwd}. A base run lays its ` +
          "selection over the base checkout, which a file that climbs out of the run " +
          "tree cannot reach.",
      );
    }
    if (!existsLoud(namespacedJoin(from))) {
      throw new Error(`${label}: ${f} is not in the tree at ${cwd}`);
    }
    return { rel: f, from };
  });
  // The tree at `baseSha` is the engine's to hand out (`spec/chain.md`, *What
  // a gate receives*): it decides where the checkout is planted — the state
  // root's worktree base, an operator's relocation and the chain's declared
  // base alike — and reclaims it when the gate this run is driven inside
  // returns, whether that gate ruled or threw. A runner that added its own
  // worktree would be restating a placement rule the engine owns and carrying
  // a second lifetime for it (`.claude/rules/engineering.md`, *A fact the
  // engine holds is reported, never rediscovered*).
  const worktree = await ctx.api.git.checkoutAt({
    repoRoot: cwd,
    flumeDir: ctx.api.paths.flumeDir,
    sha: baseSha,
  });
  for (const { rel, from } of sources) {
    await mkdir(namespacedJoin(dirname(join(worktree, rel))), { recursive: true });
    await copyFile(namespacedJoin(from), namespacedJoin(worktree, rel));
  }
  // A checkout of a git ref has no installed dependencies. The chain's own
  // reduction of the declared `setup` provisions it, so the base tree is
  // provisioned exactly the way a build worktree is — one implementation of
  // that, handed over, rather than a second one here that installs at a root
  // the consumer never installs at.
  await ctx.provision(worktree);
  return worktree;
}
