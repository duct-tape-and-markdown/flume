/**
 * The script runner the package ships (`spec/harness.md`, *The runner
 * interface*) — for a consumer whose proof is a validator rather than a test
 * tool.
 *
 * One declared command carries all three operations. It runs once per
 * operation, in the tree under judgment, with the named lines as its
 * arguments, and writes its report to stdout. Exit status is not the verdict;
 * the report is. A validator that exits non-zero because something it checked
 * is wrong has still answered every name it was asked about, and a judge
 * reading the status instead would rule on a fact nobody stated
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). So nothing the
 * report states is overruled by the status `captureRun` reports beside the
 * output — a validator says nothing by that status its report does not say
 * better. What the status bounds is a report that states *nothing*: the
 * reconciliation below refuses an answer set that is not one answer per name
 * however the command exited, a run asked about no name has no such set for
 * it to refuse, and a command that died mid-run would report the green one
 * ({@link refuseSilentRun}). A validator that died before it could print its
 * report says why on stderr, so both refusals name what the run printed on
 * both streams ({@link lastOutput}, `harness/toolRun.ts`) — it is the whole
 * account of the failure, and the tree it names is gone with the gate the run
 * was driven inside.
 *
 * What that report *says* is the consumer's, so {@link ScriptRunnerOptions}
 * carries a reader over the command's whole stdout. A validator that already
 * emits one document — a JSON summary whose clean run omits its drift key —
 * declares a function over that document and ships no wrapper script; the
 * reader is the package's, never a second program beside the first.
 *
 * Absent one, {@link readVerdictLines} is the default, and the encoding it
 * reads is declared here because the spec fixes the line's *fields* — the
 * name, whether a passing check carried it and the file that did, or, for a
 * check that ran under the name and did not pass, that check's file and its
 * failure, and for a failure answering no requested name, its file and its
 * failure alone — and leaves their spelling to whatever ships them. It is
 * tab-separated, one line per answer, each line led by a marker so a
 * validator's own output can share the stream:
 *
 * ```
 * flume<TAB>pass<TAB><file><TAB><name>
 * flume<TAB>fail<TAB><TAB><name>
 * flume<TAB>red<TAB><file><TAB><failure><TAB><name>
 * flume<TAB>loose<TAB><file><TAB><failure>
 * ```
 *
 * - The verdict word says which of four things the validator found. `pass`
 *   is a passing check carrying the name. `fail` is the *absence* of one —
 *   nothing in the validator's set carried the line. `red` is a check that
 *   ran under the name and did not pass, which is reported as a failure of
 *   the run: the last two are both uncarried answers and they are not the
 *   same fact, and a judge told only that no passing check carried the line
 *   would read a red check as a missing one. A red check therefore reaches
 *   the judge's suite-failed path, which rules before any named line is
 *   judged (`judge.ts`). `loose` is a failure the validator met over ground
 *   no requested name asked about — loose of every name it was handed, and
 *   so answering none of them.
 * - `<file>` is the run-relative, forward-slashed path of the check's file —
 *   the file a base run lays over the base tree. A `pass` line names the file
 *   whose passing check carried the name, and a `red` or `loose` line the
 *   file whose failing check did; a `fail` line names none, because no check
 *   carried it.
 * - `<failure>` is how the check failed, in one line — what the judge quotes
 *   beside the file it blames. A `red` line and a `loose` line each carry
 *   it, and one saying nothing there is refused: a failure nobody can read is
 *   not an account of one.
 * - `<name>` is the requested line verbatim, and runs to the end of the line,
 *   so a name carrying a tab of its own still reads back whole. A `loose`
 *   line has none, and its `<failure>` runs to the end instead, for the same
 *   reason. Either way the fields ahead of the last one are counted off the
 *   verdict word, which is why that word is read before the line's width is
 *   held to anything.
 * - Every other line on stdout is the validator's own output and is passed
 *   over. A line led by the marker is a verdict line and is held to the shape
 *   above; a malformed one is refused rather than skipped, since skipping it
 *   would report the name as uncarried and pin a runner's defect on build.
 *
 * A `loose` line is how a red outside the entry's lines reaches the judge at
 * all: a validator checks what it finds, not only what it was asked about,
 * and a failure dropped for answering no name would leave a red run reading
 * as a green one — green on the merged tree is what the judge's `base-red`
 * and `base-silent` rulings turn on (`judge.ts`). It answers no name, so it
 * is no part of the reconciliation below, and {@link ScriptVerdicts} states
 * the run's failures beside the per-name answers for the same reason: nothing
 * requires a failure to answer a name, under this reader or a declared one.
 * It is a failure over a file whose checks *ran* — a validator reporting what
 * a check found ran that check — so this reader states it collected
 * (`runner.ts`, {@link TestFailure.collected}), and a loose red at the base
 * leaves the line `base-silent` rather than blinding it (`judge.ts`). The
 * encoding has no word for a file the validator could not load: a consumer
 * whose validator distinguishes one declares a reader that says so.
 *
 * A verdict line says `pass`, `fail`, `red` or `loose` and nothing else, so
 * an answer this reader builds is never a **skipped** carrier
 * (`runner.ts`, {@link NamedResult.skipped}): a validator runs its checks or
 * reports what they found, and it has no word for a check this host declines
 * to run. A consumer whose validator does have one declares a
 * reader that says so. Absent that, a judge asked to rule a `laneTests[]`
 * line here refuses it as unnamed rather than reading the encoding's silence
 * as a skip (`spec/harness.md`, *The judges*).
 *
 * Whichever reader ran, the answers it returns are reconciled against the
 * names that were asked about: a set that does not answer exactly those —
 * one missing, one twice, one nobody asked for — is refused at the point of
 * detection (`.claude/rules/engineering.md`, *Loud or nothing*). That is the
 * runner interface's own guarantee rather than an encoding's, so a declared
 * reader inherits it instead of restating it.
 */

import { isAbsolute, resolve, sep } from "node:path";

import { escapesRoot, gitPath } from "../src/paths.ts";

import { statesConfiguration } from "./railStatement.ts";
import { resolveLanes } from "./runner.ts";
import type {
  Lane,
  LaneCoverage,
  NamedResult,
  RunResult,
  Runner,
  RunnerContext,
  RunnerFactory,
  TestFailure,
} from "./runner.ts";
import { baseTree, captureRun, lastOutput, type CapturedRun } from "./toolRun.ts";

/** The first field of a verdict line, and nothing else on stdout. */
const MARKER = "flume";

/** What a verdict line's second field may say. */
const PASS = "pass";
const FAIL = "fail";
const RED = "red";
const LOOSE = "loose";

/** The shapes a verdict line is held to, as a refusal quotes them. */
const SHAPES =
  `\`${MARKER}<TAB>${PASS}<TAB><file><TAB><name>\`, ` +
  `\`${MARKER}<TAB>${FAIL}<TAB><TAB><name>\`, ` +
  `\`${MARKER}<TAB>${RED}<TAB><file><TAB><failure><TAB><name>\` or ` +
  `\`${MARKER}<TAB>${LOOSE}<TAB><file><TAB><failure>\``;

/** What one run of the declared command produced, and what was asked of it. */
export interface ScriptReport {
  /** Everything the command wrote to stdout, verbatim. */
  readonly stdout: string;
  /**
   * The names it was handed, in the order they were requested. A reader over
   * a document answers these — the document states what the validator found,
   * and which of it answers which name is the reader's to say.
   */
  readonly names: readonly string[];
  /**
   * The tree the run happened in — the caller's for `run`, the base checkout
   * for `runAtBase`. A reader's own refusal names it, so a message says which
   * run produced the report it choked on.
   */
  readonly cwd: string;
}

/**
 * What a reader read off one run of the command: an answer per name it was
 * asked about, and every failure the run reported.
 *
 * Facts only — `ok`, `passed` and `failed` are composed from these by the
 * runner, so no reader can say a run is fine while naming failures
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */
export interface ScriptVerdicts {
  /**
   * One answer per name the run was asked about, in any order, refused by
   * the runner if the set is not exactly that.
   *
   * A file named on a carried answer is run-relative and forward-slashed —
   * the file a base run lays over the base tree.
   */
  readonly names: readonly NamedResult[];
  /**
   * Every failure the validator reported, attributed to the file that
   * produced it (`runner.ts`, {@link TestFailure}).
   *
   * A check that ran under a requested name and failed belongs here, under
   * that name, and its answer in {@link names} is uncarried: the judge then
   * rules on a red check rather than reading it as a line nothing carried. A
   * failure over ground no requested name asked about belongs here too —
   * nothing requires an entry here to answer a name.
   *
   * Empty is the green run: the runner reads `ok` off this, never off the
   * command's exit status.
   */
  readonly failures: readonly TestFailure[];
}

/** How a consumer's validator says what it found ({@link ScriptVerdicts}). */
export type ScriptReader = (report: ScriptReport) => ScriptVerdicts;

/**
 * What one decoded verdict line said: the answer it gave a requested name,
 * where it answered one, and the failure it carried, where it carried one.
 *
 * A `pass` or `fail` line is an answer alone, a `red` line is both, and a
 * `loose` line is a failure alone. Every line yields at least one of the two —
 * a verdict word yielding neither is not in the encoding — so the arms are
 * read off presence rather than off a tag only this type would carry.
 */
interface LineAnswer {
  /** Absent exactly on a `loose` line, which answers no requested name. */
  readonly result?: NamedResult;
  /**
   * Present on a `red` line, under the name its check ran under, and on a
   * `loose` line, under no name at all (`runner.ts`, {@link TestFailure}).
   */
  readonly failure?: TestFailure;
}

/**
 * The run-relative file a verdict line named, or throw naming what it said.
 *
 * Folded into git's alphabet before it is judged, so a win32 validator's
 * separators read the way a posix one's do. Where it lands is then asked of
 * `escapesRoot`, the engine's one spelling of "leaves a root" — a prefix
 * test here would read `checks/../../outside` as inside, and the judge would
 * lay it over the base tree's parent (`.claude/rules/engineering.md`, *The
 * fix lands at the mechanism*).
 *
 * One reader for both line forms that name a file: a `pass` line's carrier
 * and a `red` line's blame are laid over a base tree by the same judge, so
 * they are held to the same path rule in the same place.
 */
function readFileField(
  raw: string,
  verdict: string,
  where: string,
  quoted: string,
): string {
  const relative = gitPath(raw);
  const root = resolve(where);
  if (relative === "" || isAbsolute(raw) || escapesRoot(root, resolve(root, relative))) {
    throw new Error(
      `scriptRunner: the command in ${where} wrote a \`${verdict}\` line naming ` +
        `${JSON.stringify(raw)} where a run-relative file goes: ${quoted}. The judge ` +
        `lays that file over the base tree, which an absent or outside path cannot reach.`,
    );
  }
  return relative;
}

/**
 * Decode one marked line, or throw naming what it said. `where` is the tree
 * the line came from, so a refusal says which run produced it.
 *
 * The verdict word is read first because it is what says how wide the line
 * is: the last field runs to the end, so the fields ahead of it are counted,
 * and a `red` line carries one more of them than the other three.
 */
function readLine(line: string, where: string): LineAnswer {
  const fields = line.split("\t");
  const verdict = fields[1];
  const quoted = JSON.stringify(line);
  const lead = `scriptRunner: the command in ${where}`;
  if (verdict !== PASS && verdict !== FAIL && verdict !== RED && verdict !== LOOSE) {
    throw new Error(
      `${lead} wrote ${JSON.stringify(verdict)} where a verdict line says ` +
        `\`${PASS}\`, \`${FAIL}\`, \`${RED}\` or \`${LOOSE}\`: ${quoted}.`,
    );
  }
  const ahead = verdict === RED ? 4 : 3;
  if (fields.length <= ahead) {
    throw new Error(
      `${lead} wrote a \`${verdict}\` line with fewer than ${ahead + 1} tab-separated ` +
        `fields: ${quoted}. The shapes are ${SHAPES}.`,
    );
  }
  /** The line's last field, which runs to its end: a name, or a `loose` failure. */
  const trailing = fields.slice(ahead).join("\t");
  if (verdict === FAIL) {
    if (fields[2] !== "") {
      throw new Error(
        `${lead} named a file on a \`${FAIL}\` line: ${quoted}. A \`${FAIL}\` line is ` +
          `the absence of a carrier, so it has no file to name; a check that ran under ` +
          `the name and did not pass is a \`${RED}\` line, which names one.`,
      );
    }
    return { result: { name: trailing, carried: false, skipped: false, files: [] } };
  }
  const file = readFileField(fields[2] ?? "", verdict, where, quoted);
  if (verdict === PASS) {
    return { result: { name: trailing, carried: true, skipped: false, files: [file] } };
  }
  /** How the check failed: a field of its own on `red`, the last one on `loose`. */
  const message = verdict === RED ? (fields[3] ?? "") : trailing;
  if (message === "") {
    throw new Error(
      `${lead} wrote a \`${verdict}\` line saying nothing where the failure goes: ` +
        `${quoted}. A check that ran and did not pass says how it failed, and that ` +
        `line is what the judge quotes beside the file it blames.`,
    );
  }
  if (verdict === LOOSE) {
    // A failure and no answer: it names no requested line, so it is no part
    // of the reconciliation, and the judge reads it under no name. Collected,
    // because a validator that reported a check's result ran that check: the
    // line is a red this run met beside the question, never a file that would
    // not load (`runner.ts`, {@link TestFailure.collected}).
    return { failure: { file, message, collected: true } };
  }
  // Uncarried, and no file on the answer: the file is the one the failure is
  // attributed to, which is where the judge reads it from (`runner.ts`,
  // {@link NamedResult.files}). The name on the failure is the requested line
  // itself, because that is what the check ran under.
  return {
    result: { name: trailing, carried: false, skipped: false, files: [] },
    failure: { file, name: trailing, message, collected: true },
  };
}

/**
 * The default reader: one verdict line per name and one per loose failure, in
 * the encoding this module's header states, with every unmarked line passed
 * over as the validator's own output.
 *
 * It reads only the lines, never the names it was handed: which names were
 * asked about is the reconciliation's question, and answering it twice is how
 * two refusals drift apart.
 */
const readVerdictLines: ScriptReader = ({ stdout, cwd }) => {
  const answers = stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith(MARKER + "\t"))
    .map((line) => readLine(line, cwd));
  return {
    names: answers.flatMap((a) => (a.result ? [a.result] : [])),
    failures: answers.flatMap((a) => (a.failure ? [a.failure] : [])),
  };
};

/**
 * One answer per requested name, in the order they were requested.
 *
 * The three ways an answer set can fail to be one — a name unanswered, a name
 * answered twice, an answer nobody asked for — are each refused here, for
 * whichever reader produced it. Reading a missing answer as "no check carried
 * it" would turn a validator's defect into a refusal build cannot act on, and
 * an unrequested name means the report and the request disagree about what
 * was asked.
 *
 * The unanswered arm is the one whose cause is not in anything the reader
 * saw — the command may never have reached its checks — so it is the arm that
 * quotes `run`. The other two are about output that did answer, and quote the
 * answers themselves.
 */
function answersFor(
  read: readonly NamedResult[],
  names: readonly string[],
  run: CapturedRun,
  where: string,
): NamedResult[] {
  const lead = `scriptRunner: reading the command's report from ${where}`;
  const seen = new Map<string, NamedResult>();
  for (const answer of read) {
    if (seen.has(answer.name)) {
      throw new Error(
        `${lead} answered ${JSON.stringify(answer.name)} twice. One answer per name; ` +
          `which one holds cannot be guessed.`,
      );
    }
    seen.set(answer.name, answer);
  }

  const asked = new Set(names);
  const extra = [...seen.keys()].filter((name) => !asked.has(name));
  if (extra.length > 0) {
    throw new Error(
      `${lead} answered ${extra.length} name(s) nobody asked about: ` +
        `${extra.map((n) => JSON.stringify(n)).join(", ")}. ` +
        `The names it was handed are its arguments.`,
    );
  }
  const missing = names.filter((name) => !seen.has(name));
  if (missing.length > 0) {
    throw new Error(
      `${lead} answered nothing for ${missing.length} of ${names.length} name(s): ` +
        `${missing.map((n) => JSON.stringify(n)).join(", ")}. ` +
        `A name with no answer is not a name nothing carried. ` +
        lastOutput(run),
    );
  }
  return names.map((name) => seen.get(name)!);
}

/**
 * Refuse a run that exited non-zero having stated nothing — no answer, and no
 * failure.
 *
 * A non-zero exit over a report that states something is the ordinary way a
 * validator reports what it found, and that report is read as what it says
 * ({@link scriptRunner}). A report stating nothing at all states no verdict
 * for the status to be read against, and over a non-zero exit it is what a
 * validator that died before reaching its checks leaves behind: `ok` follows
 * an empty failure set, so the run a reader never read reaches a judge as a
 * green one (`.claude/rules/engineering.md`, *Loud or nothing*). The per-name
 * reconciliation bounds that wherever a name was asked about; the judge's
 * base-red leg asks about none, where that bound is vacuous and the ruling it
 * reaches is that the files it blamed ran green at the base
 * (`harness/judge.ts`). A sibling runner reads the status beside its own
 * report for the same reason, where the unbounded claim takes the shape of a
 * report asserting success (`harness/vitestRunner.ts`); this is what that
 * detection reads over a declared command's report.
 *
 * A clean exit stating nothing is the green run it says it is — a validator
 * asked about no name that found nothing wrong has nothing to print — so the
 * status is what tells those two apart, and that is the whole of what it is
 * read for.
 */
function refuseSilentRun(
  answers: readonly NamedResult[],
  failures: readonly TestFailure[],
  run: CapturedRun,
  where: string,
): void {
  if (run.status === 0 || answers.length > 0 || failures.length > 0) return;
  throw new Error(
    `scriptRunner: the command in ${where} exited ${run.status} and reported ` +
      `nothing at all — no answer, and no failure. A validator that exited over ` +
      `something it checked says what that was; one that says nothing never ` +
      `reached its checks, and its run is unjudgeable rather than green. ` +
      lastOutput(run),
  );
}

/** What a consumer declares to {@link scriptRunner}. */
export interface ScriptRunnerOptions {
  /**
   * The command to spawn, once per operation, in the tree under judgment.
   *
   * Resolved the way a shell resolves one: a command carrying a path
   * separator is the tree's own and is resolved against the tree the
   * operation runs in — so a base run drives the base tree's copy of the
   * validator, not the caller's — while a bare name is found on `PATH`. A
   * relative command left to the platform resolves against the parent's
   * working directory on some hosts and the child's on others, which is a
   * base run judging the wrong tree with nothing to show for it.
   */
  command: string;
  /**
   * The arguments the command takes ahead of the named lines. The same in
   * every operation: the tree under judgment differs between them, never the
   * question asked.
   */
  args?: readonly string[];
  /**
   * How the command's stdout answers the names it was handed, and what
   * failures it reported ({@link ScriptVerdicts}). Defaults to
   * {@link readVerdictLines}, the line encoding this module's header states.
   *
   * A validator that already reports one document declares a function over
   * that document here — the whole of stdout, parsed however it is written —
   * rather than a script that reprints it as lines. What the reader hands
   * back is reconciled against the requested names either way.
   */
  read?: ScriptReader;
  /**
   * The consumer's lanes, by name. Defaults to the single unsplit lane; a
   * consumer whose validator splits — a fast check and a slow one — declares
   * both here, and the running lane's name opens the clause plan's named-line
   * hints carry (`spec/harness.md`, *The runner interface*).
   *
   * What a lane covers is not declared: it is the tool's answer, and a
   * declared command is a tool with no listing operation, so this runner
   * reports no coverage known ({@link NO_COVERAGE}).
   */
  lanes?: readonly Lane[];
}

/**
 * What one complete answer set reports.
 *
 * `passed` counts the names a passing check carried — the judge's vacuity
 * check, and the only count these answers carry. `failed` and `failures` are
 * what the reader stated: a check that ran under a name and did not pass is a
 * failure of the run, as is one the validator met under no requested name at
 * all, while a name no check carried is reported as
 * `carried: false`, which is the judge's `unnamed`. And `ok` follows those
 * failures and nothing else — an incomplete, malformed or silent report threw
 * before this, and the command's exit status is no part of what a report that
 * states something means.
 */
const reportOf = (
  names: readonly NamedResult[],
  failures: readonly TestFailure[],
): RunResult => ({
  ok: failures.length === 0,
  passed: names.filter((n) => n.carried).length,
  failed: failures.length,
  names,
  failures,
});

/**
 * What this runner answers a coverage read with (`spec/harness.md`, *The
 * runner interface*): a declared command reports on the names it was handed
 * and has no operation that lists what it would check, so plan is told no
 * coverage is known rather than handed an empty set it would read as "the
 * running lane leaves nothing out".
 *
 * A consumer whose validator *can* list its own selection writes a
 * `RunnerFactory` of its own over the same operations — the escape hatch
 * every unusual tool already takes, rather than a knob here that every other
 * consumer of this runner would have to decline.
 */
const NO_COVERAGE: LaneCoverage = {
  kind: "unknown",
  reason:
    "a script runner's declared command reports on the names it is given " +
    "and lists nothing, so what its lanes collect is not a question this " +
    "tool answers",
};

/**
 * Declare the script runner: a consumer whose proof is a validator declares
 * the command that reports what it found, and the reader that turns that
 * report into an answer per name.
 *
 * Returns the factory, not the runner, for the reason every runner is
 * declared as one (`runner.ts`, {@link RunnerFactory}): a base run needs the
 * tree at a sha and the consumer's own provisioning, and only the chain load
 * holds either.
 *
 * The factory states what it resolved (`statesConfiguration`,
 * `harness/railStatement.ts`), for the reason the vitest runner does: the
 * closure below is one expression in this module, so without the statement a
 * tick that swapped the command answering for the suite would read as the
 * same declared runner.
 */
export function scriptRunner(options: ScriptRunnerOptions): RunnerFactory {
  const lanes = resolveLanes("scriptRunner", options.lanes);
  const args = options.args ?? [];
  const read = options.read ?? readVerdictLines;
  /** Whether the command names a file rather than something on `PATH`. */
  const pathed = options.command.includes("/") || options.command.includes(sep);
  /** The command as the tree under judgment spells it. */
  const commandIn = (tree: string): string =>
    pathed && !isAbsolute(options.command) ? resolve(tree, options.command) : options.command;

  const runIn = async (tree: string, names: readonly string[]): Promise<RunResult> => {
    const run = await captureRun(commandIn(tree), [...args, ...names], tree);
    const verdicts = read({ stdout: run.stdout, names, cwd: tree });
    const answers = answersFor(verdicts.names, names, run, tree);
    refuseSilentRun(answers, verdicts.failures, run, tree);
    return reportOf(answers, verdicts.failures);
  };

  return statesConfiguration(
    ({ api, provision }: RunnerContext): Runner => ({
      lanes,

      coverage: () => NO_COVERAGE,

      run: (names, cwd) => runIn(cwd, names),

      async runAtBase(names, files, baseSha, cwd) {
        const worktree = await baseTree(
          { api, provision },
          { label: "scriptRunner.runAtBase", files, baseSha, cwd },
        );
        return runIn(worktree, names);
      },
    }),
    // Every option this factory resolved, under the names the consumer
    // typed: the command it spawns in the tree under judgment, the arguments
    // ahead of the named lines, the reader that turns the report into
    // answers, and the lanes it runs — the defaults included, since a
    // consumer that declined to state one still declared the validator that
    // answers for its suite.
    { command: options.command, args, read, lanes },
  );
}
