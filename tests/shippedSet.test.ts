/**
 * The door the dispatcher suite reads a wave's shipped set through
 * (`expectShippedTags`, `tests/helpers/dispatcherFixture.ts`), covered from
 * the default lane — the lane that runs under the build's `afterMerge` gate.
 *
 * Every shipped-set verdict in the dispatcher suite (its parts are named in `tests/helpers/dispatcherSuite.ts`) goes through it, and in a
 * green run neither of the two paths that matter is ever taken: nothing reds,
 * so the refusal never fires and the failure families never render. Pinned
 * here instead, where the inputs are built on purpose
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import type { TickResult } from "../src/Phase.ts";
import {
  NO_WAVE_FAILURES,
  expectShippedCount,
  expectShippedTags,
  waveFailureLine,
} from "./helpers/dispatcherFixture.ts";
import {
  REPO_ROOT,
  expectNoFindings,
  filesUnder,
  relPath,
} from "./helpers/repoProgram.ts";

/** A clean wave result that shipped `shippedTags` and carried no failure. */
const resultFixture = (
  over: Partial<TickResult> & Pick<TickResult, "shippedTags">,
): TickResult => ({
  phaseName: "build",
  committed: true,
  gateResults: [],
  pendingAfter: [],
  pickableAfter: [],
  priorAttempts: new Map(),
  flumeDir: "/tmp/flume",
  configDir: "/tmp/cfg",
  revertedTags: [],
  ...over,
});

/** One stage failure, as every family's record shapes it. */
const failure = (tag: string, message: string) => ({
  tag,
  quarantineKey: tag,
  signature: message,
  message,
});

/**
 * The failure families `TickResult` itself declares, read off the source the
 * type lives in: a family added there and not to the digest is the drift the
 * doc comment can only ask a reader to remember
 * (`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*).
 */
const declaredFailureFields = (): readonly string[] => {
  const src = readFileSync(
    fileURLToPath(new URL("../src/Phase.ts", import.meta.url)),
    "utf8",
  );
  const body = src.slice(src.indexOf("export interface TickResult {"));
  const fields = [
    ...body.slice(0, body.indexOf("\n}")).matchAll(/^ {2}(\w+Failures)\??:/gm),
  ].map((m) => m[1]!);
  // Non-vacuity: the slice really found the interface and its fields, so the
  // verdict below is over a populated set.
  expect(fields.length).toBeGreaterThan(0);
  return fields;
};

it("the shipped-set assertion refuses a tick that produced no result", () => {
  expect(() => expectShippedTags(undefined, [])).toThrow(/no TickResult/);
  expect(() => expectShippedTags(undefined, ["SUBJECT-A"])).toThrow(
    /no TickResult/,
  );
  expect(() => expectShippedCount(undefined, 1)).toThrow(/no TickResult/);
  // Non-vacuity: the same expectations over a result that is really there
  // pass, so the refusals above are the absence's and not an assertion that
  // reds over everything.
  expectShippedTags(resultFixture({ shippedTags: [] }), []);
  expectShippedTags(resultFixture({ shippedTags: ["SUBJECT-A"] }), [
    "SUBJECT-A",
  ]);
  expectShippedCount(resultFixture({ shippedTags: ["SUBJECT-A"] }), 1);
});

it("a shipped-set mismatch names every non-empty failure family the result carried", () => {
  const result = resultFixture({
    shippedTags: [],
    provisionFailures: [failure("P-TAG", "worktree add refused")],
    renderFailures: [failure("R-TAG", "placeholder unresolved")],
    mergeFailures: [failure("M-TAG", "cherry-pick conflict")],
    gateFailures: [failure("G-TAG", "tsc reverted the commit")],
    platformFailures: [{ signature: "oom", message: "agent was OOM-killed" }],
    shipFailures: [failure("S-TAG", "shipped predicate threw")],
  });

  const message = (() => {
    try {
      expectShippedTags(result, ["SUBJECT-A", "SUBJECT-Z"]);
    } catch (err) {
      return (err as Error).message;
    }
    return "the mismatch did not red";
  })();

  for (const family of [
    "provision",
    "render",
    "merge",
    "gate",
    "platform",
    "ship",
  ])
    expect(message, message).toContain(`${family} x1 [`);
  for (const named of [
    "P-TAG: worktree add refused",
    "R-TAG: placeholder unresolved",
    "M-TAG: cherry-pick conflict",
    "G-TAG: tsc reverted the commit",
    "<unblamed>: agent was OOM-killed",
    "S-TAG: shipped predicate threw",
  ])
    expect(message, message).toContain(named);
  // And the sets themselves, which chai elides from the rendered assertion.
  expect(message, message).toContain(
    'shipped [] against expected ["SUBJECT-A","SUBJECT-Z"]',
  );
});

it("a count mismatch names the failure families too, and a clean result says it carried none", () => {
  const result = resultFixture({
    shippedTags: ["ONLY"],
    mergeFailures: [failure("LOST", "trunk was dirty")],
  });

  expect(() => expectShippedCount(result, 2)).toThrow(
    /shipped \["ONLY"\] against an expected count of 2 — merge x1 \[LOST: trunk was dirty\]/,
  );
  expect(waveFailureLine(resultFixture({ shippedTags: [] }))).toBe(
    NO_WAVE_FAILURES,
  );
});

it("a stage message reaching the shipped-set line is folded onto one line", () => {
  const line = waveFailureLine(
    resultFixture({
      shippedTags: [],
      gateFailures: [failure("MULTI", "gate failed\n  with stderr\n\nand more")],
    }),
  );

  expect(line, line).toBe("gate x1 [MULTI: gate failed with stderr and more]");
  expect(line).not.toContain("\n");
});

it("every failure family TickResult declares is named by the shipped-set line", () => {
  const unnamed = declaredFailureFields().filter((field) => {
    const result = resultFixture({ shippedTags: [] }) as Record<
      string,
      unknown
    > & TickResult;
    result[field] = [failure("DRIFT", `${field} fired`)];
    return !waveFailureLine(result).includes("DRIFT");
  });

  expect(
    unnamed,
    `failure families the digest drops: ${unnamed.join(", ")}`,
  ).toEqual([]);
});

/**
 * The spelling that reads a missing wave result as a wave that shipped
 * nothing: `??` or `||` folding an absent shipped set onto an empty one. The
 * door above is the whole reason no suite needs it, so the scan below holds
 * the ladder's rung the doc comment alone cannot
 * (`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*).
 */
const PLACEHOLDER = /shippedTags\s*(?:\?\?|\|\|)\s*\[\]/;

it("no suite reads a wave's shipped set through a `[]` placeholder", () => {
  const files = filesUnder({
    root: join(REPO_ROOT, "tests"),
    suffix: ".test.ts",
  });
  // Non-vacuity: the walk reached the suites, and some of them really do
  // assert on shipped sets, so the verdict is over a populated domain
  // (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  expect(files.length).toBeGreaterThan(0);
  const reading = files.filter((f) =>
    readFileSync(f, "utf8").includes("shippedTags"),
  );
  expect(reading.length).toBeGreaterThan(0);
  // And the detector matches the spelling it exists to catch — composed, so
  // this very assertion is not a finding of the scan beneath it.
  expect(PLACEHOLDER.test(`result?.${"shippedTags"} ?? []`)).toBe(true);

  const findings = reading.flatMap((f) =>
    readFileSync(f, "utf8")
      .split("\n")
      .flatMap((line, i) =>
        PLACEHOLDER.test(line) ? [`${relPath(REPO_ROOT, f)}:${i + 1}`] : [],
      ),
  );

  expectNoFindings(findings);
});
