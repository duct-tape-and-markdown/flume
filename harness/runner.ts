/**
 * The runner interface (`spec/harness.md`, *The runner interface*) — the one
 * seam between the harness package's judges and whatever test tool a
 * consumer runs.
 *
 * Every operation returns a **structured result**, never an exit code: the
 * judge reads facts (which named line a passing test carried, which file the
 * failure was attributed to, which lane the runner will not reach) and
 * decides what they mean. A runner that handed back a status would be making
 * the judge reconstruct a statement it could have been told
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * A consumer with cargo or dotnet declares its own factory over these three
 * operations; the package ships two — `vitestRunner.ts` for a vitest suite,
 * and `scriptRunner.ts` for a consumer whose proof is a validator it can run
 * as one command. The one invariant every runner's lanes must hold is
 * enforced here, beside the type that states it.
 */

import type { FlumeApi } from "../src/flumeApi.js";

/**
 * One selection of the consumer's suite, run as a unit. Lanes exist because
 * a suite that splits — a fast lane and a slow one — can only judge a named
 * behavior whose test lands in the lane the judge actually runs, and plan
 * would otherwise name its lines blind to that and discover it after a wave.
 *
 * A type alias rather than an interface, because a factory's declared lanes
 * are among the options it states — `RailStatement`
 * (`harness/railStatement.ts`) — and that statement admits a shape
 * TypeScript knows is plain data, which an anonymous object type is and an
 * interface, inhabitable by a class holding its data behind accessors, is
 * not.
 */
export type Lane = {
  /**
   * The lane's name, as the consumer's own tooling spells it — a label with
   * one other reader: a shipped runner selects an idle lane by it when it
   * asks its tool what that lane holds ({@link LaneCoverage}). What a lane
   * *covers* is never declared here; the tool answers it.
   */
  readonly name: string;
  /**
   * True for the lane `run` and `runAtBase` execute. Exactly one lane
   * carries it — a runner constructed with none or several refuses.
   */
  readonly runs: boolean;
};

/** The lane a plain, unsplit project has: one lane, and it runs. */
const DEFAULT_LANE: Lane = { name: "default", runs: true };

/**
 * The running lane's coverage, as the consumer's own test tool answered it
 * (`spec/harness.md`, *The runner interface*) — the fact plan's named-line
 * hints are rendered from.
 *
 * Asked of the tool, never declared beside the lane: a glob list a consumer
 * keeps in step with its own test config by hand is a second copy of one
 * truth, checked against nothing any run did, and the copy that drifts is
 * the one nothing reads (`.claude/rules/engineering.md`, *Derived state is
 * computed, never restated beside its source*).
 *
 * Two arms because a tool that cannot list its own selection is a real
 * consumer and not an error: plan is then told no coverage is known, with
 * the reason, rather than told an empty set it would read as "nothing is
 * left out" (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
export type LaneCoverage =
  | {
      readonly kind: "known";
      /**
       * The test files no judged run reaches — what the tool collects for
       * this consumer's other lanes and not for the running one, in the
       * alphabet a run reports its files in.
       *
       * Empty is a verdict, not a silence: the tool answered, and the
       * running lane leaves nothing out.
       */
      readonly uncovered: readonly string[];
    }
  | {
      readonly kind: "unknown";
      /**
       * Why the tool could not answer, as plan is told it: a tool with no
       * listing operation at all, or one whose listing failed in this tree.
       */
      readonly reason: string;
    };

/**
 * A shipped runner's declared lanes, defaulted to the single unsplit lane and
 * held to the invariant {@link Lane.runs} states — a consumer whose suite
 * splits declares both lanes rather than inheriting one implementation's.
 *
 * Here rather than at each shipped runner because the invariant is the
 * interface's, not vitest's: a second copy of it is a second place the
 * refusal can drift (`.claude/rules/engineering.md`, *A module is one job*).
 * `label` is the caller's own name, so the refusal reads as raised by the
 * factory the consumer called. Raised at construction, where a declaration
 * module reds before a chain ever loads.
 */
export function resolveLanes(
  label: string,
  lanes: readonly Lane[] | undefined,
): readonly Lane[] {
  const resolved = lanes ?? [DEFAULT_LANE];
  const running = resolved.filter((l) => l.runs);
  if (running.length !== 1) {
    throw new Error(
      `${label}: exactly one lane must carry \`runs\`, got ${running.length} of ` +
        `${resolved.length} (${resolved.map((l) => l.name).join(", ") || "no lanes"}). ` +
        `The judge runs one lane; which one cannot be guessed.`,
    );
  }
  return resolved;
}

/** Whether one named line was carried by a passing test, and where. */
export interface NamedResult {
  /** The line, verbatim as it was asked about. */
  readonly name: string;
  /** True when at least one passing test's full name contains the line. */
  readonly carried: boolean;
  /**
   * True when at least one **skipped** test's full name contains the line —
   * a case that exists in the suite and did not run here.
   *
   * Independent of {@link carried}, and reported rather than folded into it:
   * a skipped carrier is not a passing one, and a judge handed only
   * `carried` cannot tell a case this host declines to run from a case
   * nobody wrote. That distinction is the whole of a `laneTests[]` line's
   * ruling (`spec/harness.md`, *The judges*) — owed to its lane, against
   * refused as unnamed — so it is a fact the runner states rather than one
   * the judge reconstructs (`.claude/rules/engineering.md`, *A fact the
   * engine holds is reported, never rediscovered*).
   *
   * A runner whose tool has no notion of a skipped case reports `false`,
   * which costs a consumer nothing it did not already lack: the judge then
   * refuses a `laneTests[]` line outright rather than reading the silence as
   * a skip.
   */
  readonly skipped: boolean;
  /**
   * The run-relative files holding those passing tests. Empty exactly when
   * `carried` is false — the judge reads this to decide which files to lay
   * over the base. A skipped carrier names no file here: nothing it holds is
   * laid over a base, since a `laneTests[]` line never reaches a base run.
   */
  readonly files: readonly string[];
}

/** One failure the run reported, attributed to the file that produced it. */
export interface TestFailure {
  /** Run-relative path of the file the failure was attributed to. */
  readonly file: string;
  /**
   * The failing test's full name, where this failure was one test's. Absent
   * when the failure is the file's rather than a case's — a collection error,
   * or a check the consumer's validator ran under none of the names it was
   * asked about.
   */
  readonly name?: string;
  /**
   * True when the run got as far as a case in {@link file} — the fact the
   * judge rules `base-uncollected` on, and the runner's to state because only
   * the tool that ran the file knows it.
   *
   * Reported rather than read off the absence of {@link name}, for the reason
   * {@link NamedResult.skipped} is reported: a failure under no test name is
   * two unlike facts spelled the same way — a file that never loaded, and a
   * file whose checks all ran and whose red answered no requested name — and
   * a judge handed only the absence would rule the second a silence
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*).
   *
   * A runner whose tool cannot tell the two apart reports `true`: a base run
   * is then read as having answered, which is the reading a tool that
   * collects everything it is handed earns.
   */
  readonly collected: boolean;
  /** The failure's first line; the rest is the consumer's to fetch. */
  readonly message: string;
}

/** What one invocation of the runner observed. */
export interface RunResult {
  /** True when the run reported no failure of any kind. */
  readonly ok: boolean;
  /** How many tests passed — the judge's vacuity check. */
  readonly passed: number;
  /** How many tests failed. */
  readonly failed: number;
  /** One entry per requested name, in the order they were requested. */
  readonly names: readonly NamedResult[];
  /**
   * Every failure, in report order. The files a failure was attributed to
   * are read off this — a runner reporting the deduplicated list beside it
   * would be a second copy of one truth (`.claude/rules/engineering.md`,
   * *Derived state is computed, never restated beside its source*).
   */
  readonly failures: readonly TestFailure[];
}

/** The three operations a consumer's `runner` declaration supplies. */
export interface Runner {
  /**
   * Run the suite in `cwd` — as the runner's own declaration scopes it — and
   * report, per line in `names`, whether one passing test carried it, beside
   * every failure the run met ({@link RunResult.failures}).
   *
   * A failing test whose name carries one of those lines is among those
   * failures. It is not the same fact as a line nothing carried: the first is
   * a red suite, which the judge rules on before it judges any named line,
   * and the second is a line the suite holds no case for. A runner folding
   * the first into the second would have the judge read a red case as a
   * missing one.
   *
   * What the suite is belongs to the consumer, so this operation takes no
   * selection and adds none: whatever it hands its tool beyond the
   * consumer's declared scope is what *reading* the run needs — where the
   * report is written, which the runner **tells** its tool rather than finds
   * afterwards, and nothing that widens or narrows the set
   * (`spec/harness.md`, *The runner interface*). A location told is a
   * location that holds when the tool starts printing something else there
   * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
   */
  run(names: readonly string[], cwd: string): Promise<RunResult>;
  /**
   * Lay the working-tree bytes of `files` over a detached checkout of
   * `baseSha` and run the same names there, so a judge can see whether a
   * named behavior already held before the change. `files` is required: a
   * base run over the whole suite judges the wrong thing and costs a suite.
   *
   * The one selection any operation adds, and the judge's own: `files`
   * narrows **within** the declared scope, never past it — a line whose test
   * the consumer's scope leaves out is a line no base run reaches, which is
   * what the lane hints tell plan at authorship ({@link LaneCoverage}).
   */
  runAtBase(
    names: readonly string[],
    files: readonly string[],
    baseSha: string,
    cwd: string,
  ): Promise<RunResult>;
  /**
   * The runner's declared lanes, by name, and which one the two operations
   * above execute. Read at chain load, where the running lane's name opens
   * the clause plan's named-line hints carry (`spec/harness.md`, *The runner
   * interface*).
   */
  readonly lanes: readonly Lane[];
  /**
   * What the running lane's coverage leaves out, asked of the consumer's own
   * test tool in `cwd` (`spec/harness.md`, *The runner interface*).
   *
   * Synchronous, and that is the interface's decision rather than an
   * implementation's: the one reader is the hint a phase's `promptArgs` hook
   * renders, and that hook is synchronous, so a runner handing back a promise
   * here could not be read by the only thing that reads it. A listing is one
   * spawn against a collected file set, not a run, and the hints that carry
   * it are built lazily — nothing pays for this until a prompt renders one.
   *
   * Reports a fact and never a verdict: a tool that cannot answer says so
   * with its reason and nothing downstream refuses over it, because an
   * entry's `files` is a prediction build is not held to
   * (`.claude/rules/engine-boundary.md`, *Routing rule (plan, build, and
   * interactive sessions)*).
   */
  coverage(cwd: string): LaneCoverage;
}

/**
 * What a base checkout needs and no static declaration can reach: the
 * context the chain factory calls a {@link RunnerFactory} with.
 */
export interface RunnerContext {
  /**
   * The engine surface the chain factory was itself handed — `git.checkoutAt`
   * for the tree at a base sha, planted and reclaimed by the engine at the
   * gate boundary the run is driven inside, and whatever else a consumer's
   * own runner reaches for.
   */
  readonly api: FlumeApi;
  /**
   * Provision a checkout at `root` the way a build worktree is provisioned:
   * the consumer's declared `setup` reduced to a function — its directories
   * installed or its restore command run — and the engine's own
   * lockfile-aware installer at the root when no setup is declared.
   *
   * The reduction is the chain's, handed over rather than re-derived, so a
   * consumer whose install is not at the repo root judges its base the same
   * way it builds.
   */
  readonly provision: (root: string) => Promise<void>;
}

/**
 * How a `runner` is **declared** (`spec/harness.md`, *The runner
 * interface*): not a built value, but a factory the chain factory calls once
 * at load with a {@link RunnerContext}.
 *
 * The factory exists because a base checkout needs what only the chain load
 * holds — a way to provision the checkout's dependencies and a place to
 * plant it. A runner constructed before the chain loads can have neither,
 * and the alternative is every consumer re-deriving both beside their
 * declaration: the verbatim copy that names a missing surface
 * (`.claude/rules/engine-boundary.md`, *Surface, not prescription*).
 *
 * Called once per chain load, not once per run: the `Runner` it returns is
 * the value the judge drives for the life of the chain.
 */
export type RunnerFactory = (ctx: RunnerContext) => Runner;
