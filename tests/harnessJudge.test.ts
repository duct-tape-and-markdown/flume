/**
 * The harness package's judge (`spec/harness.md`, *The judges*), driven over
 * a runner that records what it was asked.
 *
 * The runner here is a stand-in, and deliberately so. The seam between a
 * runner and a real test tool is an agreement claim, and it is pinned where
 * the real writer runs: `harnessRunner.test.ts` drives vitest's own reporter
 * through the real reader, and drives this judge over that runner end to end
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). What this file judges is the ruling — which line is refused, which
 * lane reaches the base, what an empty entry costs — and a ruling's input is
 * the typed `RunResult`, not a tool's output. The
 * stand-in matches a line to a passing test by the same containment rule the
 * interface states, so the judge sees the vocabulary it will see in
 * production.
 *
 * The gate the ruling reaches a dispatcher through (`harness/judgeGate.ts`) is
 * driven here too, over the same stand-in. Its subject is the translation —
 * which ruling becomes which `GateResult`, and what discriminant a refusal
 * carries — whose input is a typed verdict, not a tool's output.
 */

import { describe, expect, it } from "vitest";

import {
  judgeNamedLines,
  type JudgeSpan,
  type RunResult,
  type Runner,
  type TestFailure,
} from "../harness/index.ts";
import { namedLinesGate } from "../harness/judgeGate.ts";
import type { GateBatchSpan, GateContext, GateSite } from "../src/Gate.ts";
import { batchGateContext, mergeBatchWidth } from "../src/gateBatch.ts";
import type { Chain, Phase } from "../src/Phase.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import { NO_COVERAGE } from "./helpers/stubRunner.ts";

const BASE_SHA = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c";
const CWD = "/tmp/a-tree";
/**
 * The span's footprint in most cases below: a source file and the test file
 * its own named lines live in. A failing file outside it is the shape a red
 * base is asked about.
 */
const FOOTPRINT = ["src/widget.ts", "tests/widget.test.ts"];

/** A suite as the stand-in holds it: which full names passed, and where. */
interface FakeSuite {
  readonly passing: readonly { readonly fullName: string; readonly file: string }[];
  /**
   * The full names of cases the suite collected and did not run — what a
   * host-gated case looks like on the host that does not run it. No file
   * rides one: a skipped case carries nothing a base run could lay down
   * (`harness/runner.ts`, `NamedResult`).
   */
  readonly skipped?: readonly string[];
  readonly failures?: readonly TestFailure[];
}

/** What the stand-in was asked, so a test can assert on the asking. */
interface Asked {
  readonly run: { readonly names: readonly string[]; readonly cwd: string }[];
  readonly runAtBase: {
    readonly names: readonly string[];
    readonly files: readonly string[];
    readonly baseSha: string;
    readonly cwd: string;
  }[];
}

/**
 * One suite's answer for a set of names, by the rule `runner.ts` states: a
 * name is carried when a passing test's full name contains it.
 */
const answer = (suite: FakeSuite, names: readonly string[]): RunResult => {
  const failures = suite.failures ?? [];
  return {
    ok: failures.length === 0,
    passed: suite.passing.length,
    failed: failures.length,
    names: names.map((name) => {
      const files = [
        ...new Set(suite.passing.filter((p) => p.fullName.includes(name)).map((p) => p.file)),
      ];
      return {
        name,
        carried: files.length > 0,
        skipped: (suite.skipped ?? []).some((fullName) => fullName.includes(name)),
        files,
      };
    }),
    failures,
  };
};

/**
 * The base run's answer for a line the entry really introduced: the case ran
 * there, under its own name, and failed. That is the one red the base half
 * reads as an answer (`harness/judge.ts`, `LineState`), so every case whose
 * subject is not the base's own silence states its base with these.
 */
const redAtBase = (fullName: string, file: string): TestFailure => ({
  file,
  collected: true,
  name: fullName,
  message: `expected the behavior ${JSON.stringify(fullName)} names, got the old one`,
});

const fakeRunner = (
  merged: FakeSuite,
  /**
   * What the base run finds: one suite for every base, or a function of the
   * base sha where a batch's spans branched from different ones and each tree
   * has its own answer.
   */
  atBase?: FakeSuite | ((baseSha: string) => FakeSuite),
): { runner: Runner; asked: Asked } => {
  const asked: Asked = { run: [], runAtBase: [] };
  const runner: Runner = {
    lanes: [{ name: "default", runs: true }],
    coverage: () => NO_COVERAGE,
    run: async (names, cwd) => {
      asked.run.push({ names, cwd });
      return answer(merged, names);
    },
    runAtBase: async (names, files, baseSha, cwd) => {
      asked.runAtBase.push({ names, files, baseSha, cwd });
      if (!atBase) throw new Error("the base run happened, and this case declared no base suite");
      return answer(typeof atBase === "function" ? atBase(baseSha) : atBase, names);
    },
  };
  return { runner, asked };
};

describe("the judge", () => {
  it("a tests[] line no passing test carries is refused, naming the line", async () => {
    const line = "the widget refuses a negative count";
    const { runner, asked } = fakeRunner({
      passing: [
        { fullName: "widget > carries a count", file: "tests/widget.test.ts" },
        { fullName: "widget > renders", file: "tests/widget.test.ts" },
      ],
    });

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the suite the refusal is read off actually ran tests, so the
    // refusal is "no test carries the line", not "no test ran at all".
    expect(verdict.passed).toBeGreaterThan(0);

    expect(verdict.outcome).toBe("unnamed");
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "unnamed", files: [] },
    ]);
    expect(verdict.message).toContain(line);
    // Nothing to lay over the base: the refusal is settled on the merged tree.
    expect(asked.runAtBase).toEqual([]);
  });

  it("the unnamed refusal says no passing test carried the line rather than that no test exists", async () => {
    const line = "the widget refuses a negative count";
    const { runner } = fakeRunner({
      passing: [{ fullName: "widget > renders", file: "tests/widget.test.ts" }],
      // The case the line names is *in* the suite and did not run — the one
      // shape that makes "no test exists" a false statement about this very
      // run, and the shape the refusal must not describe that way.
      skipped: [`widget > ${line}`],
    });

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the run happened, it reported no failure, and the line still
    // landed unnamed — so the message below is the refusal's own wording and
    // not an empty or red run's.
    expect(verdict.passed).toBeGreaterThan(0);
    expect(verdict.failures).toEqual([]);
    expect(verdict.outcome).toBe("unnamed");
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "unnamed", files: [] },
    ]);

    // The claim the run supports: no *passing* test carried the line.
    expect(verdict.message).toContain("no passing test carried");
    expect(verdict.message).toContain("no failure");
    // And never the stronger one. Read off the message alone, and only the
    // clause making the claim: both line and quoted title here are the case's
    // own, neither spelling the phrase, so a hit is the judge's wording
    // (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
    // rendered artifact*).
    expect(verdict.message).not.toMatch(/\bno tests?\b/);
    expect(verdict.message).not.toMatch(/\b(have|has) no test/);
  });


  it("a tests[] line already green at the base is reported as a named fact", async () => {
    const stale = "the widget clamps at zero";
    const fresh = "the widget refuses a negative count";
    const { runner, asked } = fakeRunner(
      {
        passing: [
          { fullName: `widget > ${stale}`, file: "tests/widget.test.ts" },
          { fullName: `widget > ${fresh}`, file: "tests/widget.test.ts" },
        ],
      },
      {
        // The stale line's case passes there; the fresh one's runs and fails,
        // which is the answer that separates them.
        passing: [{ fullName: `widget > ${stale}`, file: "tests/widget.test.ts" }],
        failures: [redAtBase(`widget > ${fresh}`, "tests/widget.test.ts")],
      },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [stale, fresh],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: both lines were carried on the merged tree, so the base run is
    // what separated them — not a line that never had a test.
    expect(verdict.lines.every((l) => l.files.length > 0)).toBe(true);
    expect(asked.runAtBase).toEqual([
      { names: [stale, fresh], files: ["tests/widget.test.ts"], baseSha: BASE_SHA, cwd: CWD },
    ]);

    // The fact is structured, per line: a caller reads which line was already
    // green rather than pattern-matching the message for it.
    expect(verdict.outcome).toBe("green-on-base");
    expect(verdict.lines.filter((l) => l.state === "green-on-base").map((l) => l.line)).toEqual([
      stale,
    ]);
    expect(verdict.lines.filter((l) => l.state === "proven").map((l) => l.line)).toEqual([fresh]);
  });

  it("a tests[] line whose carrying file never collected at the base is refused rather than ruled proven", async () => {
    const silenced = "the widget refuses a negative count";
    const answered = "the gadget reports its own width";
    const { runner, asked } = fakeRunner(
      {
        passing: [
          { fullName: `widget > ${silenced}`, file: "tests/widget.test.ts" },
          { fullName: `gadget > ${answered}`, file: "tests/gadget.test.ts" },
        ],
      },
      {
        // The base ran, and one of the two files it was handed never got as
        // far as a case: the merged bytes of `widget.test.ts` import a symbol
        // the base's own source does not export. The runner states that on
        // the failure itself (`harness/runner.ts`, `TestFailure.collected`).
        passing: [],
        failures: [
          {
            file: "tests/widget.test.ts",
            collected: false,
            message: "Cannot find module '../src/shellWord.ts'",
          },
          {
            file: "tests/gadget.test.ts",
            collected: true,
            name: `gadget > ${answered}`,
            message: "expected 7 to be 9",
          },
        ],
      },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [silenced, answered],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: [...FOOTPRINT, "tests/gadget.test.ts"],
        },
      ],
      cwd: CWD,
    });

    // Vacuity, twice. Both lines were carried on the merged tree, so neither
    // is a line without a test...
    expect(verdict.lines.every((l) => l.files.length > 0)).toBe(true);
    // ...and the base run happened, over both files, so the ruling below is
    // read off a run and not off its absence.
    expect(asked.runAtBase).toEqual([
      {
        names: [silenced, answered],
        files: ["tests/widget.test.ts", "tests/gadget.test.ts"],
        baseSha: BASE_SHA,
        cwd: CWD,
      },
    ]);

    expect(verdict.outcome).toBe("base-uncollected");
    expect(verdict.lines).toEqual([
      {
        line: silenced,
        lane: "tests",
        state: "base-uncollected",
        files: ["tests/widget.test.ts"],
        uncollectedAtBase: ["tests/widget.test.ts"],
      },
      // The sibling the same base run did answer: its file collected, its
      // case ran and failed under its own name. So the refusal above is the
      // collection fact and not a judge that refuses whatever a red base
      // hands it.
      {
        line: answered,
        lane: "tests",
        state: "proven",
        files: ["tests/gadget.test.ts"],
      },
    ]);
  });

  it("the refusal names the line and the file the base run could not collect", async () => {
    const line = "the widget refuses a negative count";
    const uncollected: TestFailure = {
      file: "tests/widget.test.ts",
      collected: false,
      message: "Cannot find module '../src/shellWord.ts'",
    };
    const { runner, asked } = fakeRunner(
      { passing: [{ fullName: `widget > ${line}`, file: uncollected.file }] },
      { passing: [], failures: [uncollected] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the base run happened and the ruling is the refusal, so the
    // message read below is the one this case is about.
    expect(asked.runAtBase).toHaveLength(1);
    expect(verdict.outcome).toBe("base-uncollected");

    // Both facts, in the one line a log carries: which line went unjudged,
    // and which of its files the base could not load. Neither is derivable
    // from the other — a line can be carried in several files.
    expect(verdict.message).toContain(JSON.stringify(line));
    expect(verdict.message).toContain(uncollected.file);

    // And the same two reach the agent through the gate's detail block, off
    // the verdict's own fields (`.claude/rules/engineering.md`, *A fact the
    // engine holds is reported, never rediscovered*).
    const result = await namedLinesGate(runner, () => undefined).run(
      gateContext({ entry: entryNaming(line), touchedPaths: FOOTPRINT }),
    );
    expect(result.ok).toBe(false);
    expect(result.skipped).toBeUndefined();
    expect(result.verdict).toBe("base-uncollected");
    // The span's own shape, so the blame the engine acts on stays where it
    // fell — unlike a base that was red before the span existed.
    expect(result).not.toHaveProperty("blamesSpan");
    expect(
      (result.details ?? "").split("\n").filter((l) => l.startsWith("tests[] ")),
    ).toEqual([
      `tests[] base-uncollected: ${JSON.stringify(line)} (${uncollected.file}) ` +
        `(uncollected at base: ${uncollected.file})`,
    ]);
  });

  it("a base-uncollected verdict carries the base run's own failure for the file it could not collect", async () => {
    const silenced = "the widget refuses a negative count";
    const answered = "the gadget reports its own width";
    const uncollected: TestFailure = {
      file: "tests/widget.test.ts",
      collected: false,
      message: "Cannot find module '../src/shellWord.ts'",
    };
    /**
     * The answer the base half exists to get, from the file that did collect:
     * a red under a test name. Nothing has to go back for it, so it is not a
     * reason the verdict carries.
     */
    const ran: TestFailure = {
      file: "tests/gadget.test.ts",
      collected: true,
      name: `gadget > ${answered}`,
      message: "expected 7 to be 9",
    };
    const { runner, asked } = fakeRunner(
      {
        passing: [
          { fullName: `widget > ${silenced}`, file: uncollected.file },
          { fullName: `gadget > ${answered}`, file: ran.file },
        ],
      },
      { passing: [], failures: [uncollected, ran] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [silenced, answered],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: [...FOOTPRINT, ran.file],
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the merged suite was green, so the only run that failed here
    // is the base one, and it happened — the ruling below is read off it.
    expect(verdict.failures).toEqual([]);
    expect(asked.runAtBase).toHaveLength(1);
    expect(verdict.outcome).toBe("base-uncollected");

    // What that run said, for the file it could not collect and for no other:
    // the base checkout is reclaimed when the gate returns, so a verdict
    // naming the file alone leaves the reason where nothing can read it.
    expect(verdict.baseFailures).toEqual([uncollected]);
  });

  it("the judge gate's detail block names what the base run said about an uncollected file", async () => {
    const line = "the widget refuses a negative count";
    const uncollected: TestFailure = {
      file: "tests/widget.test.ts",
      collected: false,
      message: "Cannot find module '../src/shellWord.ts'",
    };
    const { runner } = fakeRunner(
      { passing: [{ fullName: `widget > ${line}`, file: uncollected.file }] },
      { passing: [], failures: [uncollected] },
    );

    const result = await namedLinesGate(runner, () => undefined).run(
      gateContext({ entry: entryNaming(line), touchedPaths: FOOTPRINT }),
    );

    // Vacuity: the judge ruled and refused, so the block read below is the one
    // a retry is handed and not an empty detail beside a green row.
    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(false);
    expect(result.verdict).toBe("base-uncollected");

    // The reason the carrying file would not load, marked as the base's own
    // rather than folded into the merged tree's list — read off the detail
    // lines rather than the whole block (`.claude/rules/posture-sweep.md`,
    // *A negative assertion over a whole rendered artifact*).
    expect(
      (result.details ?? "").split("\n").filter((l) => l.startsWith("FAIL")),
    ).toEqual([`FAIL AT BASE ${uncollected.file}: ${uncollected.message}`]);
  });

  it("a base run whose named file failed under a test name of its own still rules its line proven", async () => {
    const line = "the widget refuses a negative count";
    const named: TestFailure = {
      file: "tests/widget.test.ts",
      collected: true,
      name: `widget > ${line}`,
      message: "expected a refusal, got 0",
    };
    const { runner, asked } = fakeRunner(
      { passing: [{ fullName: named.name!, file: named.file }] },
      // The base collected the file and ran the case; the case failed. That
      // is the answer the base half exists to get, and the one a red over a
      // file the runner reports uncollected is not.
      { passing: [], failures: [named] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the base run happened, over the file holding the line, and
    // the failure it reported there carries a test name — so the proven
    // ruling below is read off a question the base actually answered.
    expect(asked.runAtBase).toHaveLength(1);
    expect(asked.runAtBase[0]?.files).toEqual([named.file]);
    expect(named.name).toBeDefined();

    expect(verdict.outcome).toBe("proven");
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "proven", files: [named.file] },
    ]);
  });

  it("a base failure the runner reports over an uncollected file rules the line base-uncollected", async () => {
    const line = "the widget refuses a negative count";
    /**
     * The base's own account of a file that never got as far as a case, as
     * the runner states it: a failure over the file, and `collected` false
     * beside it (`harness/runner.ts`, `TestFailure.collected`).
     */
    const uncollected: TestFailure = {
      file: "tests/widget.test.ts",
      collected: false,
      message: "Cannot find module '../src/shellWord.ts'",
    };
    const { runner, asked } = fakeRunner(
      { passing: [{ fullName: `widget > ${line}`, file: uncollected.file }] },
      { passing: [], failures: [uncollected] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the base run happened and reported the one failure this case
    // states, so the ruling below is read off that statement.
    expect(asked.runAtBase).toHaveLength(1);
    expect(verdict.baseFailures).toEqual([uncollected]);

    // The line went unjudged, and the file it went unjudged over is named on
    // its verdict: the base answered nothing about the behavior because the
    // file carrying it never loaded there.
    expect(verdict.outcome).toBe("base-uncollected");
    expect(verdict.lines).toEqual([
      {
        line,
        lane: "tests",
        state: "base-uncollected",
        files: [uncollected.file],
        uncollectedAtBase: [uncollected.file],
      },
    ]);
  });

  it("a base failure over a file the runner reports as collected rules the line base-silent", async () => {
    const line = "the widget refuses a negative count";
    /**
     * A failure under no test name over a file that *did* reach its cases —
     * the shape a validator's loose line takes, over the very file a line is
     * carried in (`harness/scriptRunner.ts`). Read off the absence of a test
     * name, this would blind the line; the runner states the collection fact
     * itself, so the base's silence is the line's own
     * (`harness/runner.ts`, `TestFailure.collected`).
     */
    const loose: TestFailure = {
      file: "tests/widget.test.ts",
      collected: true,
      message: "the source does not name drifted",
    };
    const { runner, asked } = fakeRunner(
      { passing: [{ fullName: `widget > ${line}`, file: loose.file }] },
      { passing: [], failures: [loose] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the base run happened and the failure it reported is the one
    // this case is about, so the ruling below is read off a run that spoke.
    expect(asked.runAtBase).toHaveLength(1);
    expect(verdict.baseFailures).toEqual([loose]);

    // The file collected, so nothing went unjudged for want of a file that
    // would not load: the refusal is the silence under the line's own name,
    // and no file is named as uncollected on its verdict.
    expect(verdict.outcome).toBe("base-silent");
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "base-silent", files: [loose.file] },
    ]);
  });

  it("a tests[] line the base run skipped under its own name refuses rather than ruling proven", async () => {
    const line = "the widget refuses a negative count";
    const file = "tests/widget.test.ts";
    const { runner, asked } = fakeRunner(
      { passing: [{ fullName: `widget > ${line}`, file }] },
      // The base collected the file and declined to run the case — a host
      // gate the merged bytes carry, a `.skip` the span removed. The runner
      // states that skip under the line's own name (`harness/runner.ts`,
      // `NamedResult`), and a case that never ran failed nothing.
      { passing: [], skipped: [`widget > ${line}`] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity, twice. The line was carried on the merged tree, so this is not
    // a line without a test...
    expect(verdict.lines.every((l) => l.files.length > 0)).toBe(true);
    // ...and the base run happened, over the file holding it, so the ruling
    // below is read off a run that had every chance to answer.
    expect(asked.runAtBase).toEqual([
      { names: [line], files: [file], baseSha: BASE_SHA, cwd: CWD },
    ]);

    // The base neither carried the line nor failed under it. Ruling that
    // absence proven would prove the behavior on a case that did not run.
    expect(verdict.outcome).toBe("base-silent");
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "base-silent", files: [file] },
    ]);
    // And the account of that base run is empty because the run itself
    // reported nothing: it collected the file, skipped the case, and failed
    // neither under the line's name nor under any other. The silence is the
    // whole of what there is to report, not a reason dropped on the way out.
    expect(verdict.baseFailures).toEqual([]);
  });

  it("a base-silent refusal carries the base run's own failure under a name that answered no line", async () => {
    const line = "the widget refuses a negative count";
    /**
     * The base run's own red, under a name that is not this line's: the file
     * collected, its cases ran, and one of them failed. Red at the base is
     * the answer the base half asks for, and a red under another name is not
     * this line's answer — so the line is silenced, and this failure is the
     * only account of the run that silenced it.
     */
    const sibling: TestFailure = {
      file: "tests/widget.test.ts",
      collected: true,
      name: "widget > renders",
      message: "expected 7 to be 9",
    };
    const { runner, asked } = fakeRunner(
      { passing: [{ fullName: `widget > ${line}`, file: sibling.file }] },
      { passing: [], failures: [sibling] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the base run happened and reported a failure under a test
    // name of its own, so the file collected — and that name does not carry
    // the line, which is the whole of what this case turns on.
    expect(asked.runAtBase).toHaveLength(1);
    expect(sibling.name).not.toContain(line);

    expect(verdict.outcome).toBe("base-silent");
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "base-silent", files: [sibling.file] },
    ]);
    // The silence named, in the one line a log carries: which line went
    // unanswered, and that the base ran its file and failed nothing under it.
    expect(verdict.message).toContain(JSON.stringify(line));
    expect(verdict.message).toContain("no failure under the line's own name");

    // And what the base run itself said rides the verdict: the ruling is a
    // silence, so this red under another name is the only evidence that run
    // happened at all, and the checkout holding it is gone when the gate
    // returns.
    expect(verdict.baseFailures).toEqual([sibling]);

    const result = await namedLinesGate(runner, () => undefined).run(
      gateContext({ entry: entryNaming(line), touchedPaths: FOOTPRINT }),
    );
    // And the blame stays on the span: the entry named a line whose case its
    // own base runs without failing, which is the span's shape to fix and
    // not a tree to wait out.
    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("blamesSpan");
    // The account reaches the agent through the detail block, marked as the
    // base's own rather than folded into the merged tree's list — read off
    // the detail lines rather than the whole block
    // (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
    // rendered artifact*).
    expect(
      (result.details ?? "").split("\n").filter((l) => l.startsWith("FAIL")),
    ).toEqual([`FAIL AT BASE ${sibling.file} × ${sibling.name}: ${sibling.message}`]);
  });

  it("a laneTests line carried only by a skipped test reports owed rather than proven", async () => {
    const gated = "walls a worktree path only win32 refuses";
    const here = "the widget refuses a negative count";
    const { runner, asked } = fakeRunner(
      {
        passing: [{ fullName: `widget > ${here}`, file: "tests/widget.test.ts" }],
        // The gated case exists in the suite and did not run — no file, since
        // nothing it holds is laid over a base.
        skipped: [`worktrees > ${gated}`],
      },
      { passing: [], failures: [redAtBase(`widget > ${here}`, "tests/widget.test.ts")] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [here],
          pins: [],
          laneTests: [{ lane: "win32", title: gated }],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the suite ran and this host's own line really was proven, so
    // the ruling below is over a case the run declined rather than over a run
    // that collected nothing.
    expect(verdict.passed).toBeGreaterThan(0);
    expect(verdict.lines.filter((l) => l.state === "proven").map((l) => l.line)).toEqual([
      here,
    ]);

    expect(verdict.outcome).toBe("proven");
    // Owed, and to the lane the entry named — the fact a reader acts on,
    // carried on the line rather than left to a re-join against the entry.
    expect(verdict.lines).toContainEqual({
      line: gated,
      lane: "laneTests",
      state: "owed",
      files: [],
      owedTo: "win32",
    });
    // Never green: this host proved nothing about it, whatever the suite's
    // count says.
    expect(verdict.lines.filter((l) => l.lane === "laneTests" && l.state === "proven")).toEqual(
      [],
    );
    // And never asked at the base: the lane is the proof, so a base run over
    // a case that never ran here would compare two silences.
    expect(asked.runAtBase).toHaveLength(1);
    expect(asked.runAtBase[0]?.names).toEqual([here]);
    expect(verdict.message).toContain("owed to win32");
  });

  it("a laneTests line no test on the build host names is refused as unnamed", async () => {
    const gated = "walls a worktree path only win32 refuses";
    const { runner, asked } = fakeRunner({
      passing: [{ fullName: "widget > renders", file: "tests/widget.test.ts" }],
      // A skip that is not this line's, so the refusal is "no case carries
      // this title" rather than "the suite skipped nothing at all".
      skipped: ["worktrees > a different gated case"],
    });

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [],
          pins: [],
          laneTests: [{ lane: "win32", title: gated }],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the suite ran, and it skipped a case — so the refusal is the
    // title missing, not the skipped status going unread.
    expect(verdict.passed).toBeGreaterThan(0);

    expect(verdict.outcome).toBe("unnamed");
    expect(verdict.lines).toEqual([
      { line: gated, lane: "laneTests", state: "unnamed", files: [], owedTo: "win32" },
    ]);
    expect(verdict.message).toContain(gated);
    // A host-gated line named by nothing is settled on the merged tree.
    expect(asked.runAtBase).toEqual([]);
  });

  it("a pins[] line is judged on the merged tree and never run at the base", async () => {
    const test = "the widget refuses a negative count";
    const pin = "every declared option has a doc comment";
    const { runner, asked } = fakeRunner(
      {
        passing: [
          { fullName: `widget > ${test}`, file: "tests/widget.test.ts" },
          { fullName: `docs > ${pin}`, file: "tests/docs.test.ts" },
        ],
      },
      // The base carries the pin too — and it makes no difference, because
      // the judge never asks about it there. The `tests[]` line it is asked
      // about fails there under its own name.
      {
        passing: [{ fullName: `docs > ${pin}`, file: "tests/docs.test.ts" }],
        failures: [redAtBase(`widget > ${test}`, "tests/widget.test.ts")],
      },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [test],
          pins: [pin],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    expect(verdict.outcome).toBe("proven");
    expect(verdict.lines).toEqual([
      { line: test, lane: "tests", state: "proven", files: ["tests/widget.test.ts"] },
      { line: pin, lane: "pins", state: "proven", files: ["tests/docs.test.ts"] },
    ]);

    // Vacuity: the base run happened at all, so "the pin was not asked about
    // there" is an exclusion rather than a run that never occurred.
    expect(asked.runAtBase).toHaveLength(1);
    expect(asked.runAtBase[0]?.names).toEqual([test]);
    expect(asked.runAtBase[0]?.names).not.toContain(pin);
    // Nor do the pin's bytes reach the base checkout.
    expect(asked.runAtBase[0]?.files).toEqual(["tests/widget.test.ts"]);
  });

  it("a judge over no named lines reports the empty case rather than a green verdict", async () => {
    const { runner, asked } = fakeRunner({
      passing: [
        { fullName: "widget > carries a count", file: "tests/widget.test.ts" },
        { fullName: "widget > renders", file: "tests/widget.test.ts" },
      ],
    });

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // The suite is green and populated — everything that would make a green
    // verdict tempting is true, and the judge still refuses to claim one,
    // because it judged nothing.
    expect(verdict.passed).toBeGreaterThan(0);
    expect(verdict.failures).toEqual([]);
    expect(verdict.outcome).toBe("empty");
    expect(verdict.outcome).not.toBe("proven");
    expect(verdict.lines).toEqual([]);
    expect(asked.runAtBase).toEqual([]);
  });

  it("reports a failing suite as the suite's failure, not as a missing test", async () => {
    const line = "the widget refuses a negative count";
    const { runner, asked } = fakeRunner({
      passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
      failures: [
        {
          file: "tests/other.test.ts",
          name: "other > adds",
          collected: true,
          message: "expected 1 to be 2",
        },
      ],
    });

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          // The failing file is the span's own, so the ruling is settled here and
          // no base run is asked for — the case's subject is the merged-tree
          // reading, and the blame arm has its own case below.
          footprint: [...FOOTPRINT, "tests/other.test.ts"],
        },
      ],
      cwd: CWD,
    });

    expect(verdict.outcome).toBe("suite-failed");
    expect(verdict.failingFiles).toEqual(["tests/other.test.ts"]);
    // The line was carried; the judge says so, and says the base was never
    // consulted, rather than ruling on evidence a red suite undermines.
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "carried", files: ["tests/widget.test.ts"] },
    ]);
    expect(asked.runAtBase).toEqual([]);
  });

  /** A cite pin failing in a file no span below declares — the measured shape. */
  const INHERITED: TestFailure = {
    file: "tests/cite.test.ts",
    collected: true,
    name: "comment citations > every backticked page name resolves",
    message: "expected 0 unresolved citations, got 1",
  };

  it("a red suite whose failing files the span never touched is ruled base-red", async () => {
    const line = "the widget refuses a negative count";
    const { runner, asked } = fakeRunner(
      {
        passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
        failures: [INHERITED],
      },
      // The same failure at the base. The span's footprint never named that
      // file, so what `runAtBase` lays over the base checkout is the copy the
      // base already held, and the verdict is the base's own.
      { passing: [], failures: [INHERITED] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the merged-tree run really failed, in a file the footprint
    // really excludes, and the base run really happened over exactly it —
    // asking about no named line, since the question there is the file's.
    expect(verdict.failingFiles).toEqual(["tests/cite.test.ts"]);
    expect(FOOTPRINT).not.toContain("tests/cite.test.ts");
    expect(asked.runAtBase).toEqual([
      { names: [], files: ["tests/cite.test.ts"], baseSha: BASE_SHA, cwd: CWD },
    ]);

    expect(verdict.outcome).toBe("base-red");
    // None of the red is the span's, and the base's failures are on the
    // verdict for a caller to act on rather than inside its prose.
    expect(verdict.ownFailingFiles).toEqual([]);
    expect(verdict.baseFailures).toEqual([INHERITED]);
    expect(verdict.message).toContain(BASE_SHA.slice(0, 7));
    // Still a refusal, and the merged-tree line state is unchanged by it: the
    // entry is unjudgeable on a red tree whoever made it red.
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "carried", files: ["tests/widget.test.ts"] },
    ]);
  });

  /**
   * The same inherited file as a base run that could not load it reports it:
   * a failure over the file, under no test name, and `collected` false beside
   * it — the runner's statement that no case in the file ran there
   * (`harness/runner.ts`, `TestFailure.collected`). Reachable on the red-suite
   * leg wherever a failing file is newer than one of a batch's distinct bases:
   * the overlay carries the file to a base tree that has nothing it imports.
   */
  const UNLOADABLE_AT_BASE: TestFailure = {
    file: INHERITED.file,
    collected: false,
    message: "Error: Cannot find module '../src/widget.ts'",
  };

  it("a base run whose only failure is over a file it never collected rules suite-failed rather than base-red", async () => {
    const line = "the widget refuses a negative count";
    const { runner, asked } = fakeRunner(
      {
        passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
        failures: [INHERITED],
      },
      // The base run happened and failed — over a file it never got as far as
      // a case in. It ran none of that file's cases, so it reported nothing
      // about whether they were red there.
      { passing: [], failures: [UNLOADABLE_AT_BASE] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the merged-tree run really failed outside the footprint, the
    // base run really happened over exactly that file, and what it reported
    // is one failure the runner states was never collected — the whole of the
    // base's answer, and a populated one.
    expect(verdict.failingFiles).toEqual([INHERITED.file]);
    expect(FOOTPRINT).not.toContain(INHERITED.file);
    expect(asked.runAtBase).toEqual([
      { names: [], files: [INHERITED.file], baseSha: BASE_SHA, cwd: CWD },
    ]);
    expect(verdict.baseFailures).toHaveLength(1);
    expect(verdict.baseFailures.every((f) => !f.collected)).toBe(true);

    // So the base answered nothing, and the span is not exonerated on it.
    expect(verdict.outcome).toBe("suite-failed");
    // And the message says what the base could not load, never that the file
    // ran green there — the one thing it did not do. The negative reads a
    // one-sentence message this case composes end to end, so the vocabulary is
    // the assertion's own subject rather than foreign text it quotes
    // (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
    // rendered artifact*).
    expect(verdict.message).toContain(
      `; 1 of those file(s) would not load at ${BASE_SHA.slice(0, 7)} (${INHERITED.file})`,
    );
    expect(verdict.message).not.toContain("ran green");
  });

  it("a suite-failed verdict carries the base failures over files the base never collected", async () => {
    const line = "the widget refuses a negative count";
    const second: TestFailure = {
      file: "tests/anchors.test.ts",
      collected: true,
      name: "page anchors > every link fragment resolves",
      message: "expected 0 unresolved fragments, got 2",
    };
    /** The second file, equally unloadable at the base, and its own account. */
    const secondAtBase: TestFailure = {
      file: second.file,
      collected: false,
      message: "Error: Cannot find module '../harness/widget.ts'",
    };
    const { runner, asked } = fakeRunner(
      {
        passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
        failures: [INHERITED, second],
      },
      { passing: [], failures: [UNLOADABLE_AT_BASE, secondAtBase] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: two files failed, neither in the footprint, and the one base
    // run was asked about both.
    expect(verdict.failingFiles).toEqual([INHERITED.file, second.file]);
    expect(verdict.ownFailingFiles).toEqual([]);
    expect(asked.runAtBase).toHaveLength(1);
    expect(verdict.outcome).toBe("suite-failed");

    // The base checkout is reclaimed when the gate returns, so what it said
    // about each file it could not load is on the verdict or is lost.
    expect(verdict.baseFailures).toEqual([UNLOADABLE_AT_BASE, secondAtBase]);
    // And the gate renders them, so a reader of the refusal sees why the base
    // answered nothing rather than only that the suite is red — read off the
    // base-marked detail lines rather than the whole block
    // (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
    // rendered artifact*).
    const result = await namedLinesGate(runner, () => undefined).run(
      gateContext({ entry: entryNaming(line), touchedPaths: FOOTPRINT }),
    );
    expect(result.ok).toBe(false);
    expect(
      (result.details ?? "").split("\n").filter((l) => l.startsWith("FAIL AT BASE")),
    ).toEqual([
      `FAIL AT BASE ${UNLOADABLE_AT_BASE.file}: ${UNLOADABLE_AT_BASE.message}`,
      `FAIL AT BASE ${secondAtBase.file}: ${secondAtBase.message}`,
    ]);
  });

  it("a base failure the runner reports as collected still rules base-red", async () => {
    const line = "the widget refuses a negative count";
    const { runner, asked } = fakeRunner(
      {
        passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
        failures: [INHERITED],
      },
      // The mixed base run: one file it loaded and found red, one it could not
      // load at all. The collected red is an answer, and one is enough.
      { passing: [], failures: [UNLOADABLE_AT_BASE, INHERITED] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the base run happened and both arms of the partition it is
    // read through are populated — one collected failure, one not.
    expect(asked.runAtBase).toHaveLength(1);
    expect(verdict.baseFailures.filter((f) => f.collected)).toEqual([INHERITED]);
    expect(verdict.baseFailures.filter((f) => !f.collected)).toEqual([
      UNLOADABLE_AT_BASE,
    ]);

    expect(verdict.outcome).toBe("base-red");
    expect(verdict.message).toContain(`the suite was already red at ${BASE_SHA.slice(0, 7)}`);
    // The whole base run rides the verdict either way — the red that ruled and
    // the file that would not load beside it, since the checkout that produced
    // both is reclaimed when the gate returns.
    expect(verdict.baseFailures).toEqual([UNLOADABLE_AT_BASE, INHERITED]);
  });

  it("a red suite whose failing file the span touched stays the span's own failure", async () => {
    const line = "the widget refuses a negative count";
    const own = "tests/widget.test.ts";
    const { runner, asked } = fakeRunner({
      passing: [{ fullName: `widget > ${line}`, file: own }],
      failures: [
        {
          file: own,
          name: "widget > clamps at zero",
          collected: true,
          message: "expected 0 to be 1",
        },
        INHERITED,
      ],
    });

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: two files failed and one of them is the span's own — the mixed
    // case, where a base run would answer a question nobody asked.
    expect(verdict.failingFiles).toEqual([own, "tests/cite.test.ts"]);
    expect(verdict.ownFailingFiles).toEqual([own]);

    expect(verdict.outcome).toBe("suite-failed");
    // No base run is spent: laying the span's own bytes over the base would
    // carry its breakage there and report it back as the base's.
    expect(asked.runAtBase).toEqual([]);
    expect(verdict.baseFailures).toEqual([]);
  });

  it("the judge's suite-failed message reports the base run's result without claiming the span caused the failure", async () => {
    const line = "the widget refuses a negative count";
    // A test file the span never declared is red on the merged tree and green
    // at the base. One green base run is the whole evidence — a
    // load-sensitive failure reads exactly this way whichever span happened
    // to be merging — so the message states the two runs and stops.
    const { runner, asked } = fakeRunner(
      {
        passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
        failures: [INHERITED],
      },
      { passing: [{ fullName: INHERITED.name!, file: INHERITED.file }] },
    );

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          footprint: FOOTPRINT,
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the base run happened and came back green, so the message
    // below reports a run rather than reporting nothing.
    expect(asked.runAtBase).toHaveLength(1);
    expect(verdict.baseFailures).toEqual([]);
    expect(verdict.outcome).toBe("suite-failed");

    // The whole message, exactly: what ran on the merged tree, what came back
    // at the base, and no third clause drawing a cause from the two.
    expect(verdict.message).toBe(
      `the suite is not green: 1 failure(s), first ${INHERITED.file} \u00d7 ${INHERITED.name}` +
        `; the same 1 file(s) ran green at ${BASE_SHA.slice(0, 7)}`,
    );
    // Stated in the title's direction too, over a one-sentence message this
    // case composes end to end — not a rendered artifact quoting foreign
    // text, so the vocabulary is the assertion's own subject.
    expect(verdict.message).not.toMatch(/arrived with|caused/);
  });

  it("the judge names its failing files from the failures the run reported", async () => {
    const line = "the widget refuses a negative count";
    // Two failures in one file and one in another, out of alphabetical
    // order: the blame list is the failures' files deduplicated in report
    // order, and nothing the runner could have said beside them.
    const { runner } = fakeRunner({
      passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
      failures: [
        {
          file: "tests/zebra.test.ts",
          name: "zebra > stripes",
          collected: true,
          message: "expected 1 to be 2",
        },
        {
          file: "tests/apple.test.ts",
          name: "apple > core",
          collected: true,
          message: "expected 3 to be 4",
        },
        {
          file: "tests/zebra.test.ts",
          name: "zebra > hooves",
          collected: true,
          message: "expected 5 to be 6",
        },
      ],
    });

    const verdict = await judgeNamedLines(runner, {
      spans: [
        {
          tests: [line],
          pins: [],
          laneTests: [],
          baseSha: BASE_SHA,
          // Both failing files are the span's own: the subject here is the blame
          // list's order, not what a base run would say about it.
          footprint: [...FOOTPRINT, "tests/zebra.test.ts", "tests/apple.test.ts"],
        },
      ],
      cwd: CWD,
    });

    // Vacuity: the run the blame list is read off actually reported
    // failures, so the assertion below is over evidence rather than zero.
    expect(verdict.failures).toHaveLength(3);
    expect(verdict.failingFiles).toEqual(["tests/zebra.test.ts", "tests/apple.test.ts"]);
  });

  it("refuses loudly when the runner answers fewer names than it was asked", async () => {
    const line = "the widget refuses a negative count";
    const runner: Runner = {
      lanes: [{ name: "default", runs: true }],
    coverage: () => NO_COVERAGE,
      run: async () => ({
        ok: true,
        passed: 1,
        failed: 0,
        names: [],
        failures: [],
      }),
      runAtBase: async () => {
        throw new Error("unreachable");
      },
    };

    await expect(
      judgeNamedLines(runner, {
        spans: [
          {
            tests: [line],
            pins: [],
            laneTests: [],
            baseSha: BASE_SHA,
            footprint: FOOTPRINT,
          },
        ],
        cwd: CWD,
      }),
    ).rejects.toThrow(/reported no result for the named line/);
  });
});

/**
 * Everything a gate context states, with the two fields these cases vary
 * left to the caller. Hand-authored, and the sanctioned kind: the subject is
 * the gate's refusal vocabulary, and a refusal test's input is not an
 * agreement claim (`.claude/rules/engineering.md`, *A seam gate reads what
 * the real writer wrote*).
 */
const SITE: GateSite = {
  cwd: CWD,
  repoRoot: CWD,
  checkoutRoot: CWD,
  flumeDir: `${CWD}/.flume`,
  stateRootRel: ".flume",
  pendingDir: `${CWD}/.flume/plan/pending`,
  configDir: `${CWD}/.flume`,
  phaseName: "build",
  log: () => {},
};

const gateContext = (over: {
  entry: PendingEntry;
  touchedPaths: GateContext["touchedPaths"];
}): GateContext => ({
  ...SITE,
  commitSha: "a".repeat(40),
  baseSha: BASE_SHA,
  landedOnSha: "b".repeat(40),
  touchedPaths: over.touchedPaths,
  // The entry and its steps as one value, which is how the dispatcher states
  // a session (`GateContext.assignment`, `src/Gate.ts`); these cases judge
  // named lines, which no step of the entry carries.
  assignment: { entry: over.entry, steps: [] },
});

/** The entry a span was provisioned for, naming one behavior. */
const entryNaming = (line: string): PendingEntry => ({
  tag: "SOME-ENTRY",
  gate: { kind: "open" },
  dependsOnForks: [],
  kind: "work",
  files: { new: [], edit: [], retire: [] },
  tests: [line],
  pins: [],
});

describe("the named-lines gate", () => {
  const line = "the widget refuses a negative count";
  /**
   * A span that finished the entry it was handed — it wrote neither note
   * whose location puts the work down, so the judge rules
   * (`harness/chain.ts`).
   */
  const finished = (): undefined => undefined;
  const inherited: TestFailure = {
    file: "tests/cite.test.ts",
    collected: true,
    name: "comment citations > every backticked page name resolves",
    message: "expected 0 unresolved citations, got 1",
  };
  /** A red merged suite, failing the same way at the base. */
  const redBoth = (): Runner =>
    fakeRunner(
      {
        passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
        failures: [inherited],
      },
      { passing: [], failures: [inherited] },
    ).runner;

  it("the named-lines gate skips a span that wrote a continuing note", async () => {
    // The runner is the red-at-base one every case here uses: a gate that
    // ruled at all over it would refuse, so a green verdict below can only be
    // the skip.
    const runner = redBoth();
    const entry = entryNaming(line);
    const span = gateContext({ entry, touchedPaths: ["src/widget.ts"] });

    const result = await namedLinesGate(runner, () => "continuing").run(span);

    expect(result.ok).toBe(true);
    // Spelled as a skip rather than an unexplained green, and as the
    // continuation's own: the lines belong to the completed entry, and a
    // segment of it attempted them no more than a park did.
    expect(result.skipped).toBe(
      "the named lines belong to the completed entry, not to a segment of it",
    );
    expect(result.message).toBe(
      `${entry.tag}: continuing — a note under the continuing directory`,
    );

    // Non-vacuity, twice over. The same span with neither note written really
    // is judged — so the skip is the predicate's answer and not a gate stuck
    // on green...
    const judged = await namedLinesGate(redBoth(), finished).run(span);
    expect(judged.ok).toBe(false);
    expect(judged.skipped).toBeUndefined();
    // ...and a park over the same span skips too, under its own reason — so
    // the verdict above names the kind the tick declared rather than one
    // spelling covering both.
    const parked = await namedLinesGate(redBoth(), () => "parked").run(span);
    expect(parked.ok).toBe(true);
    expect(parked.skipped).toBe(
      "a park attempts none of the entry's named lines",
    );
    expect(parked.skipped).not.toBe(result.skipped);
  });

  it("a judge gate green over an entry that named no line states the zero in verdict and no skipped", async () => {
    /** The merged suite every arm here runs: green, and populated. */
    const green = (): FakeSuite => ({
      passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }],
    });
    const empty: PendingEntry = { ...entryNaming(line), tests: [], pins: [] };
    const span = gateContext({ entry: empty, touchedPaths: ["src/widget.ts"] });

    const { runner, asked } = fakeRunner(green());
    const result = await namedLinesGate(runner, finished).run(span);

    expect(result.ok).toBe(true);
    // The suite ran over this span — the gate declined none of it — so the
    // zero goes on the field a reader keys on, and `skipped`, which would
    // claim no judge ran at all, stays off it.
    expect(result.verdict).toBe("judged-set-empty");
    expect(result.skipped).toBeUndefined();
    // Non-vacuity on the run: the suite this zero is over really ran, and
    // passed cases, which is what makes the entry's own zero the only empty
    // set here.
    expect(asked.run).toHaveLength(1);
    expect(asked.runAtBase).toEqual([]);

    // The same gate, the same green suite, one named line: it rules and the
    // green carries no zero — so the field above is the empty entry's
    // statement and not one every green this gate returns carries.
    const judged = await namedLinesGate(
      fakeRunner(green(), {
        passing: [],
        failures: [redAtBase(`widget > ${line}`, "tests/widget.test.ts")],
      }).runner,
      finished,
    ).run(gateContext({ entry: entryNaming(line), touchedPaths: ["src/widget.ts"] }));
    expect(judged.ok).toBe(true);
    expect(judged.verdict).toBeUndefined();
    expect(judged.skipped).toBeUndefined();

    // And a red suite over that same empty entry refuses: the gate judges
    // this span rather than standing aside from it, which is the whole of
    // why its green is no skip.
    const red = await namedLinesGate(redBoth(), finished).run(span);
    expect(red.ok).toBe(false);
    // Under its own discriminant, not the zero: the set the gate judged was
    // the suite, and the suite answered.
    expect(red.verdict).toBe("base-red");
    expect(red.skipped).toBeUndefined();
  });

  it("a judge gate over an entry whose only named lines are laneTests passes with every line owed to its lane", async () => {
    const gated = "walls a worktree path only win32 refuses";
    const runner = fakeRunner({
      passing: [{ fullName: "worktrees > walls a path on every host", file: "tests/worktrees.test.ts" }],
      skipped: [`worktrees > ${gated}`],
    }).runner;
    const entry: PendingEntry = {
      ...entryNaming(line),
      tests: [],
      laneTests: [{ lane: "win32", title: gated }],
    };

    const result = await namedLinesGate(runner, finished).run(
      gateContext({ entry, touchedPaths: ["src/worktrees.ts"] }),
    );

    // Vacuity: the judge ruled. A put-down skip carries `skipped` and none of
    // the message below, so a green-over-nothing cannot read as this.
    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(true);
    // The line is named as owed, to its lane, on the surface the wave reads —
    // a pass whose one line was never green here says so.
    expect(result.message).toContain("1 laneTests[] line(s) owed to win32");

    // Non-vacuous the other way: the same entry with a title no case carries
    // refuses, so the pass above is the skipped case being read and not the
    // field going unparsed.
    const unnamed = await namedLinesGate(runner, finished).run(
      gateContext({
        entry: { ...entry, laneTests: [{ lane: "win32", title: "a case nobody wrote" }] },
        touchedPaths: ["src/worktrees.ts"],
      }),
    );
    expect(unnamed.ok).toBe(false);
    expect(unnamed.details?.split("\n")).toContain(
      `laneTests[] unnamed: "a case nobody wrote" (lane win32)`,
    );
  });

  it("the named-lines gate reports base-red as its verdict when the judge ruled the base red", async () => {
    const result = await namedLinesGate(redBoth(), finished).run(
      gateContext({ entry: entryNaming(line), touchedPaths: ["src/widget.ts"] }),
    );

    // Vacuity: the judge ran. A skipped gate carries `skipped` and none of
    // the evidence below, so a green-over-nothing cannot read as this.
    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(false);

    // The discriminant the dispatcher copies verbatim onto the gate row and
    // onto the `gate-revert` prior-attempt record: the retry reads the fact
    // beside the message rather than being blamed by it.
    expect(result.verdict).toBe("base-red");
    // And the base's own failure reaches the agent as its own detail line,
    // marked as the base's rather than folded into the merged tree's list.
    expect(result.details?.split("\n")).toContain(
      `FAIL AT BASE ${inherited.file} × ${inherited.name}: ${inherited.message}`,
    );
    expect(result.failingFiles).toEqual([inherited.file]);
  });

  it("the named-lines gate declares blamesSpan false when the suite was already red at the base", async () => {
    const result = await namedLinesGate(redBoth(), finished).run(
      gateContext({ entry: entryNaming(line), touchedPaths: ["src/widget.ts"] }),
    );

    // Vacuity: the judge ran and refused. `blamesSpan` on a green or skipped
    // result would say nothing, so the arm under test is the refusing one.
    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(false);
    expect(result.verdict).toBe("base-red");

    // The declared fact the engine acts on: the failure predates the span,
    // so the retry is not quarantined for it.
    expect(result.blamesSpan).toBe(false);
  });

  it("a refusal the span is answerable for declares no blamesSpan", async () => {
    // Same runner, same entry; only the footprint differs, so the judge rules
    // the failing file the span's own. The disowning is the base-red arm's
    // alone — every other refusal stays blamed.
    const result = await namedLinesGate(redBoth(), finished).run(
      gateContext({
        entry: entryNaming(line),
        touchedPaths: ["src/widget.ts", inherited.file],
      }),
    );

    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(false);
    expect(result.verdict).toBeUndefined();
    expect(result).not.toHaveProperty("blamesSpan");
  });

  it("a refusal over a base that answered nothing carries its own verdict discriminant to the chain", async () => {
    /** A base that collected the carrying file and skipped the case in it. */
    const silentBase = (): Runner =>
      fakeRunner(
        { passing: [{ fullName: `widget > ${line}`, file: "tests/widget.test.ts" }] },
        { passing: [], skipped: [`widget > ${line}`] },
      ).runner;

    const result = await namedLinesGate(silentBase(), finished).run(
      gateContext({ entry: entryNaming(line), touchedPaths: ["src/widget.ts"] }),
    );

    // Vacuity: the judge ran and refused. A skipped gate carries `skipped`
    // and none of the evidence below, so a green-over-nothing cannot read as
    // this.
    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(false);

    // The discriminant the dispatcher copies verbatim onto the gate row and
    // onto the `gate-revert` prior-attempt record: a retry reads which base
    // run refused, and this one is answerable at a base that already runs the
    // file.
    expect(result.verdict).toBe("base-silent");
    // Its own literal and not the red base's — the same gate over a base that
    // was already red answers a different one, so the two are told apart
    // where a retry reads them.
    const red = await namedLinesGate(redBoth(), finished).run(
      gateContext({ entry: entryNaming(line), touchedPaths: ["src/widget.ts"] }),
    );
    expect(red.verdict).toBe("base-red");
    expect(result.verdict).not.toBe(red.verdict);
    // Blamed, as every refusal but that one is.
    expect(result).not.toHaveProperty("blamesSpan");
    // And the line reaches the agent in its own state on the detail block,
    // read off the lines rather than the whole block
    // (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
    // rendered artifact*).
    expect(
      (result.details ?? "").split("\n").filter((l) => l.startsWith("tests[] ")),
    ).toEqual([`tests[] base-silent: ${JSON.stringify(line)} (tests/widget.test.ts)`]);
  });

  it("hands the span's footprint to the judge, so a failing file the span touched carries no base-red", async () => {
    // The same runner and the same entry; only the span's touched paths
    // differ. Without the footprint reaching the judge, this would rule
    // base-red exactly as the case above does.
    const result = await namedLinesGate(redBoth(), finished).run(
      gateContext({
        entry: entryNaming(line),
        touchedPaths: ["src/widget.ts", inherited.file],
      }),
    );

    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(false);
    expect(result.verdict).toBeUndefined();
    // Read off the detail lines rather than the whole block: an absence
    // asserted over a rendered artifact turns on whatever else that artifact
    // quotes (`.claude/rules/posture-sweep.md`, *A negative assertion over a
    // whole rendered artifact*).
    expect(
      (result.details ?? "").split("\n").filter((l) => l.startsWith("FAIL AT BASE")),
    ).toEqual([]);
    // Non-vacuous: the block really was rendered, and really does carry the
    // merged tree's failure — the base's is the one thing missing from it.
    expect((result.details ?? "").split("\n").filter((l) => l.startsWith("FAIL "))).toEqual([
      `FAIL ${inherited.file} × ${inherited.name}: ${inherited.message}`,
    ]);
  });
});

/**
 * A second base for a batch whose spans branched from different tips — the
 * shape one base tree per span is the cost of.
 */
const OTHER_BASE = "9a8b7c6d5e4f30211203f4e5d6c7b8a99a8b7c6d";

describe("the judge over a batch", () => {
  const first = "the widget refuses a negative count";
  const second = "the gauge rounds half up";
  const third = "the dial clamps at the ceiling";

  /** One span of a batch: its `tests[]`, and whichever facts a case varies. */
  const span = (
    tests: readonly string[],
    over?: { readonly baseSha?: string; readonly footprint?: readonly string[] },
  ): JudgeSpan => ({
    tests,
    pins: [],
    laneTests: [],
    baseSha: over?.baseSha ?? BASE_SHA,
    footprint: over?.footprint ?? FOOTPRINT,
  });

  /** A merged tree carrying one passing test per line, each in its own file. */
  const MERGED: FakeSuite = {
    passing: [
      { fullName: `widget > ${first}`, file: "tests/widget.test.ts" },
      { fullName: `gauge > ${second}`, file: "tests/gauge.test.ts" },
      { fullName: `dial > ${third}`, file: "tests/dial.test.ts" },
    ],
  };
  /** Every one of those lines answered at the base: red under its own name. */
  const RED_AT_BASE: FakeSuite = {
    passing: [],
    failures: MERGED.passing.map((p) => redAtBase(p.fullName, p.file)),
  };

  it("the judge runs the suite once over a batch's merged tree", async () => {
    const { runner, asked } = fakeRunner(MERGED, RED_AT_BASE);

    const verdict = await judgeNamedLines(runner, {
      spans: [span([first]), span([second], { footprint: ["src/gauge.ts"] })],
      cwd: CWD,
    });

    // Vacuity: two spans, two lines, and both really were proven — so "once"
    // is a suite that covered the whole batch rather than one asked about
    // half of it.
    expect(verdict.outcome).toBe("proven");
    expect(verdict.lines.map((l) => l.state)).toEqual(["proven", "proven"]);

    // One run, asked about every span's line: the merged tree is the
    // consumer's whole suite whatever the merge carried.
    expect(asked.run).toHaveLength(1);
    expect(asked.run[0]?.names).toEqual([first, second]);
  });

  it("the judge builds one base tree per distinct base in a batch", async () => {
    const { runner, asked } = fakeRunner(MERGED, RED_AT_BASE);

    await judgeNamedLines(runner, {
      spans: [
        span([first]),
        span([second], { footprint: ["src/gauge.ts"] }),
        span([third], { baseSha: OTHER_BASE, footprint: ["src/dial.ts"] }),
      ],
      cwd: CWD,
    });

    // Two bases among three spans, so two trees — and the shared one is asked
    // about both its spans' lines at once rather than once per span.
    expect(asked.runAtBase).toEqual([
      {
        names: [first, second],
        files: ["tests/widget.test.ts", "tests/gauge.test.ts"],
        baseSha: BASE_SHA,
        cwd: CWD,
      },
      { names: [third], files: ["tests/dial.test.ts"], baseSha: OTHER_BASE, cwd: CWD },
    ]);

    // Non-vacuous the other way: the same three spans sharing one base build
    // one tree, so the count above is the distinct bases and not the spans.
    const shared = fakeRunner(MERGED, RED_AT_BASE);
    await judgeNamedLines(shared.runner, {
      spans: [
        span([first]),
        span([second], { footprint: ["src/gauge.ts"] }),
        span([third], { footprint: ["src/dial.ts"] }),
      ],
      cwd: CWD,
    });
    expect(shared.asked.runAtBase).toHaveLength(1);
  });

  it("each entry's named lines are proved red at that entry's own base", async () => {
    const spans = [
      span([first]),
      span([second], { baseSha: OTHER_BASE, footprint: ["src/gauge.ts"] }),
    ];
    const WIDGET = { fullName: `widget > ${first}`, file: "tests/widget.test.ts" };
    const GAUGE = { fullName: `gauge > ${second}`, file: "tests/gauge.test.ts" };
    /** One base tree: the case it carries, and the one it answers red. */
    const tree = (
      carries: { readonly fullName: string; readonly file: string },
      answers: { readonly fullName: string; readonly file: string },
    ): FakeSuite => ({
      passing: [carries],
      failures: [redAtBase(answers.fullName, answers.file)],
    });
    // Each base carries its *sibling's* line and answers only its own span's:
    // a judge that asked the wrong tree would read both lines as already
    // green there, which is the whole difference one base per entry buys.
    const { runner, asked } = fakeRunner(MERGED, (baseSha) =>
      baseSha === BASE_SHA ? tree(GAUGE, WIDGET) : tree(WIDGET, GAUGE),
    );

    const verdict = await judgeNamedLines(runner, { spans, cwd: CWD });

    // Vacuity: two trees were built, each asked about its own span's line.
    expect(asked.runAtBase.map((r) => [r.baseSha, r.names])).toEqual([
      [BASE_SHA, [first]],
      [OTHER_BASE, [second]],
    ]);
    expect(verdict.outcome).toBe("proven");
    expect(verdict.lines.map((l) => l.state)).toEqual(["proven", "proven"]);
    // Both bases are named, so a reader sees which tree each line was proved
    // against rather than one sha standing for the batch.
    expect(verdict.message).toContain(BASE_SHA.slice(0, 7));
    expect(verdict.message).toContain(OTHER_BASE.slice(0, 7));

    // Non-vacuous: each tree's answer really is read against the span that
    // branched from it. Hand every base its own span's line and both come
    // back already green there.
    const own = fakeRunner(MERGED, (baseSha) =>
      baseSha === BASE_SHA ? { passing: [WIDGET] } : { passing: [GAUGE] },
    );
    const already = await judgeNamedLines(own.runner, { spans, cwd: CWD });
    expect(already.outcome).toBe("green-on-base");
    expect(
      already.lines.filter((l) => l.state === "green-on-base").map((l) => l.line),
    ).toEqual([first, second]);
  });

  it("a base tree is laid over the union of the files the entries' lines name", async () => {
    const { runner, asked } = fakeRunner(MERGED, RED_AT_BASE);

    const verdict = await judgeNamedLines(runner, {
      spans: [span([first]), span([second], { footprint: ["src/gauge.ts"] })],
      cwd: CWD,
    });

    // Vacuity: each line really was carried in a file of its own on the
    // merged tree, so the union below is over two names and not one repeated.
    expect(verdict.lines.map((l) => l.files)).toEqual([
      ["tests/widget.test.ts"],
      ["tests/gauge.test.ts"],
    ]);

    // The spans share a base, so one tree is built — over both files, since a
    // tree missing one span's would read that span's line red for the wrong
    // reason.
    expect(asked.runAtBase).toEqual([
      {
        names: [first, second],
        files: ["tests/widget.test.ts", "tests/gauge.test.ts"],
        baseSha: BASE_SHA,
        cwd: CWD,
      },
    ]);
  });
});

describe("the named-lines gate over a batch", () => {
  const line = "the widget refuses a negative count";
  const other = "the gauge rounds half up";
  /** A span that finished the entry it was handed (`harness/putDown.ts`). */
  const finished = (): undefined => undefined;

  /** One span of a batched merge, as the dispatcher reports it. */
  const picked = (
    entry: PendingEntry,
    touchedPaths: readonly string[],
    baseSha = BASE_SHA,
  ): GateBatchSpan => ({
    assignment: { entry, steps: [] },
    commitSha: "c".repeat(40),
    baseSha,
    landedOnSha: "b".repeat(40),
    touchedPaths,
  });

  it("the package's judge gate declares batches", () => {
    const { runner } = fakeRunner({ passing: [] });
    const gate = namedLinesGate(runner, finished);

    expect(gate.batches).toBe(true);
    // Vacuity: the declaration is only read off an `afterMerge` gate, so a
    // judge hung anywhere else would satisfy the assertion above and buy the
    // phase nothing.
    expect(gate.when).toBe("afterMerge");

    // And the engine reading it: a phase batches only where every one of its
    // `afterMerge` gates says it reads a batch, so this declaration is what
    // lets a batched merge reach the judge at all.
    const phase: Phase = {
      name: "build",
      description: "",
      promptPath: "prompt.md",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [gate],
      handoff: () => [],
    };
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { mergeBatch: 3 },
    };
    expect(mergeBatchWidth(chain, phase)).toBe(3);
  });

  it("the judge gate rules on every entry of a batch and leaves a parked span's lines unattempted", async () => {
    const { runner } = fakeRunner(
      {
        passing: [
          { fullName: `widget > ${line}`, file: "tests/widget.test.ts" },
          { fullName: `gauge > ${other}`, file: "tests/gauge.test.ts" },
        ],
      },
      {
        passing: [],
        failures: [
          redAtBase(`widget > ${line}`, "tests/widget.test.ts"),
          redAtBase(`gauge > ${other}`, "tests/gauge.test.ts"),
        ],
      },
    );
    const parked: PendingEntry = { ...entryNaming(other), tag: "PARKED-ENTRY" };
    const ctx = batchGateContext(SITE, [
      picked(entryNaming(line), ["src/widget.ts"]),
      picked(parked, [".flume/plan/notes/parked/PARKED-ENTRY.md"]),
    ]);

    const result = await namedLinesGate(runner, (entry) =>
      entry.tag === parked.tag ? "parked" : undefined,
    ).run(ctx);

    // The finished span's line is judged; the parked one's is not, and the
    // gate says which beside the ruling rather than passing over it.
    expect(result.ok).toBe(true);
    expect(result.skipped).toBeUndefined();
    expect(result.message).toContain("1 tests[] line(s) green");
    expect(result.message).toContain(`${parked.tag}: parked`);

    // Non-vacuous: both lines were in the suite all along, and the same batch
    // with neither span putting its work down judges both.
    const judged = await namedLinesGate(runner, finished).run(ctx);
    expect(judged.ok).toBe(true);
    expect(judged.message).toContain("2 tests[] line(s) green");

    // And a batch whose every span put its work down skips exactly as a
    // single such span does, under the kind the spans declared.
    const down = await namedLinesGate(runner, () => "parked").run(ctx);
    expect(down.ok).toBe(true);
    expect(down.skipped).toBe("a park attempts none of the entry's named lines");
  });
});
