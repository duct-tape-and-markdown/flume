/**
 * SUBPROCESS-TSX-SENTINEL — the shared CLI-subprocess harness's own suite.
 * Every other CLI suite *consumes* `tests/helpers/subprocess.ts`; this one
 * tests it, because the helper is where a CLI that never started used to
 * become an ordinary exit code 1 (`.claude/rules/engineering.md`, "A green
 * verdict is proven non-vacuous").
 *
 * One job, read two ways: the wrappers' own cases, and the scans that keep
 * this helper the only spelling of a captured spawn under `tests/` — a
 * wrapper is a cap only while it is the single one, so the scans are the
 * cases' own reach rather than a second subject.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mkTempDir } from "./helpers/fixtureRoot.ts";
import {
  CLI,
  SPAWN_BUDGET_MS,
  SPAWN_OUTPUT_CAP_BYTES,
  TSX_CLI,
  exec,
  exitStatusOf,
  requireEntryPoint,
  runCli,
  runNodeStreams,
} from "./helpers/subprocess.ts";
import {
  REPO_ROOT,
  expectNoFindings,
  filesUnder,
  parseScopeless,
  relPath,
  type Scan,
} from "./helpers/repoProgram.ts";
import { WAIT_TIMEOUT_MS } from "./helpers/waitFor.ts";
import {
  formatPromisifiedSpawnSite,
  formatSyncSpawnSite,
  scanPromisifiedSpawns,
  scanSyncSpawns,
} from "./helpers/spawnCaps.ts";
import {
  LANES,
  WAIT_HELPER,
  type Lane,
  type SpawnScan,
  type WaitingSite,
  declaredLaneGlobs,
  harnessBudgets,
  harnessSpawnExports,
  helperSpawnExports,
  laneMode,
  laneRule,
  budgetDefect,
  formatReaching,
  formatRegistrarCeiling,
  formatSleepingSite,
  formatSpawnFile,
  formatSpawnSite,
  formatWaitingSite,
  reduceLaneGlobs,
  scanSpawns,
  scanWaits,
  tightestWait,
  waitCeiling,
} from "./helpers/spawnBudget.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

describe("requireEntryPoint — an unresolvable CLI entry point refuses (SUBPROCESS-TSX-SENTINEL)", () => {
  it("refuses by name instead of returning an exit code", async () => {
    const dir = await mkTempDir("flume-entry-point-");
    try {
      const missing = join(dir, "node_modules", "tsx", "dist", "cli.mjs");
      expect(existsSync(missing)).toBe(false);

      // The status the refusal replaces: node exits 1 on a module it cannot
      // load, so the laundered value collided exactly with the 1 that the CLI
      // suites' `code).toBe(1)` assertions are written to check.
      const spawned = await exec(process.execPath, [missing]).then(
        () => ({ code: 0 }),
        (err: { code?: unknown }) => ({ code: err.code }),
      );
      expect(spawned.code).toBe(1);

      expect(() =>
        requireEntryPoint(missing, "run `pnpm install --frozen-lockfile`"),
      ).toThrow(missing);
      expect(() =>
        requireEntryPoint(missing, "run `pnpm install --frozen-lockfile`"),
      ).toThrow(/pnpm install --frozen-lockfile/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("passes the real entry points through, so the refusal is not armed on a provisioned tree", () => {
    for (const path of [CLI, TSX_CLI]) {
      expect(isAbsolute(path)).toBe(true);
      expect(existsSync(path)).toBe(true);
      expect(requireEntryPoint(path, "unreachable on a provisioned tree")).toBe(
        path,
      );
    }
  });
});

describe("the helper's tsx entry point is guarded, not merely guardable", () => {
  afterEach(() => {
    vi.doUnmock("node:fs");
    vi.resetModules();
  });

  it("refuses at import when node_modules/tsx/dist/cli.mjs is absent", async () => {
    vi.resetModules();
    vi.doMock("node:fs", async () => {
      const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
      return {
        ...actual,
        default: actual,
        existsSync: (p: Parameters<typeof actual.existsSync>[0]) =>
          p === TSX_CLI ? false : actual.existsSync(p),
      };
    });

    await expect(import("./helpers/subprocess.ts")).rejects.toThrow(
      /CLI entry point missing: .*tsx.*\n.*pnpm install --frozen-lockfile/s,
    );
  });
});

describe("exitStatusOf — a failure with no exit status refuses instead of reporting 1", () => {
  it("passes a real non-zero exit through", () => {
    expect(exitStatusOf({ code: 2, signal: null })).toBe(2);
    expect(exitStatusOf({ code: 1, signal: null })).toBe(1);
    expect(exitStatusOf({ code: 78, signal: null })).toBe(78);
  });

  it("refuses on a spawn failure, whose code is an errno string", () => {
    const err = Object.assign(new Error("spawn ENOENT"), {
      code: "ENOENT",
      signal: null,
    });
    expect(() => exitStatusOf(err)).toThrow(/no exit status/);
    expect(() => exitStatusOf(err)).toThrow(/ENOENT/);
  });

  it("refuses on a kill, which carries a signal and no code", () => {
    const err = Object.assign(new Error("killed"), {
      code: undefined,
      signal: "SIGKILL",
    });
    expect(() => exitStatusOf(err)).toThrow(/no exit status/);
    expect(() => exitStatusOf(err)).toThrow(/SIGKILL/);
  });
});

// ---------- the harness's declared output cap
// (`SPAWN_OUTPUT_CAP_BYTES`, `tests/helpers/subprocess.ts`) ----------

/**
 * Both cases drive a real child past a real cap, because an overrun is
 * node's own construction: a hand-written fixture could only guess at the
 * rejection node builds (`.claude/rules/platform-facts.md`, *Node caps a
 * captured child stream at 1 MiB, and reports the overrun as a spawn
 * failure*), and guessing it is how the arm below could agree with itself
 * while disagreeing with node.
 */
it("the shared spawn wrapper captures a child's stdout past node's default execFile cap", async () => {
  const dir = await mkTempDir("flume-spawn-cap-");
  try {
    const bytes = 4 * 1024 * 1024;
    // The fixture is only a test of the declared cap if it sits between the
    // inherited one and the declared one.
    expect(bytes).toBeGreaterThan(1024 * 1024);
    expect(bytes).toBeLessThan(SPAWN_OUTPUT_CAP_BYTES);

    const { stdout, stderr, code } = await runNodeStreams(dir, [
      "-e",
      `process.stdout.write("x".repeat(${bytes}))`,
    ]);

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(Buffer.byteLength(stdout)).toBe(bytes);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, SPAWN_BUDGET_MS);

it("a child whose output exceeds the wrapper's declared cap refuses by naming the cap", async () => {
  const dir = await mkTempDir("flume-spawn-overrun-");
  try {
    const chunks = SPAWN_OUTPUT_CAP_BYTES / (1024 * 1024) + 1;
    const failure = await runNodeStreams(dir, [
      "-e",
      `const chunk = "x".repeat(1024 * 1024);` +
        `for (let i = 0; i < ${chunks}; i++) process.stdout.write(chunk);`,
    ]).then(
      (ok) => {
        throw new Error(
          `expected a refusal; the wrapper returned code ${ok.code} with ` +
            `${Buffer.byteLength(ok.stdout)} bytes of stdout`,
        );
      },
      (err: unknown) => err as Error,
    );

    expect(failure.message).toContain("SPAWN_OUTPUT_CAP_BYTES");
    expect(failure.message).toContain(String(SPAWN_OUTPUT_CAP_BYTES));
    // The arm this case is about, not the whole message: an overrun reported
    // through the no-exit-status arm says the child never ran, which is the
    // one thing it did do.
    expect(failure.message).not.toContain("it never ran");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, SPAWN_BUDGET_MS);

/**
 * The cap above governs one wrapper, so it governs this suite only while the
 * suite has one. Twenty-two files under `tests/` each spelled
 * `promisify(execFile)` for themselves and ran on node's 1 MiB default; every
 * one of those spawns is small today, and the first that is not rejects with
 * an errno where an exit status belongs — which `exitStatusOf` reads as a
 * child that never ran.
 *
 * Judged by the construction rather than by every call: a fixture's
 * deliberately capless spawn and a mocked `execFile` both live under
 * `tests/`, and neither is a spawn this cap is about.
 */
const WRAPPER_HOME = "tests/helpers/subprocess.ts";
const wrappers = scanPromisifiedSpawns(REPO_ROOT, { trees: ["tests"] }, [
  WRAPPER_HOME,
]);

// Vacuity pin (`.claude/rules/engineering.md`, "A green verdict is proven
// non-vacuous"): the verdict below is an absence, and a domain that walked no
// module, or a needle that stopped reading a `promisify` call, would report it
// exactly as a clean tree does. Pinned on the subject — the one wrapper this
// suite is allowed, read off the module that declares the cap.
it("the wrapper scan reads tests/ and finds the home's own promisified spawn", () => {
  expect(wrappers.modules.length).toBeGreaterThan(0);
  expect(wrappers.modules).toContain(WRAPPER_HOME);
  expect(wrappers.scanned.map((site) => site.module)).toContain(WRAPPER_HOME);
  expect(wrappers.scanned.map((site) => site.api)).toContain("execFile");
});

// The remedy a finding here asks for: import `exec` from the wrapper home
// instead. A wrapper of its own runs on node's 1 MiB default, and the overrun
// arrives as a child that never ran.
it("no file under tests/ promisifies execFile outside the module that declares the output cap", () => {
  expectNoFindings(wrappers.findings.map(formatPromisifiedSpawnSite));
});

/**
 * The same verdict for the blocking half. A sync capture needs no
 * construction line to be a wrapper — `execFileSync("git", …)` is one where
 * it stands — so the judged set is the calls themselves, and nine of them
 * across seven files ran on node's 1 MiB default, seven of those the same
 * git helper spelled seven times.
 *
 * Two exemptions, spelled here rather than left to be rediscovered by
 * whoever next wonders why the scan is quiet over a file that names a sync
 * API: a call that pipes nothing captures nothing, and a capturing name
 * inside a fixture's source *string* is not a call at all.
 */
const syncSpawns = scanSyncSpawns(REPO_ROOT, { trees: ["tests"] }, [
  WRAPPER_HOME,
]);

/** The one site under `tests/` that names a sync API and pipes no stream. */
const CAPTURE_FREE = "tests/harnessCi.test.ts";

/** The files whose only sync spelling is source a fixture writes out. */
const FIXTURE_LITERAL: readonly string[] = [
  "tests/cli.test.ts",
  "tests/subprocessHelper.test.ts",
];

// Vacuity pin (`.claude/rules/engineering.md`, "A green verdict is proven
// non-vacuous"): the verdict below is an absence, which a domain that walked
// no module reports exactly as a clean tree does. Pinned on the subject — the
// capping module's own blocking spawns, both of them.
it("the sync scan reads tests/ and finds the home's own capturing sync spawns", () => {
  expect(syncSpawns.modules.length).toBeGreaterThan(0);
  expect(syncSpawns.modules).toContain(WRAPPER_HOME);
  expect(
    syncSpawns.scanned
      .filter((site) => site.module === WRAPPER_HOME)
      .map((site) => site.callee)
      .sort(),
  ).toEqual(["execFileSync", "spawnSync"]);
});

// The remedy here: import `gitOutSync` or `spawnCaptureSync` from the wrapper
// home instead. A bare sync capture runs on node's 1 MiB default, and the
// overrun arrives as ENOBUFS with no exit status at all.
it("no file under tests/ captures a sync child's output outside the module that declares the cap", () => {
  expectNoFindings(syncSpawns.findings.map(formatSyncSpawnSite));
});

// The two exemptions, asserted rather than inherited: each named file is in
// the domain and still spells a sync capturing API, so the scan's silence
// over it is the exclusion this suite claims and not a file it never read.
it("the sync scan exempts a capture-free probe and a fixture's source literal", () => {
  const judged = new Set(syncSpawns.scanned.map((site) => site.module));
  for (const module of [CAPTURE_FREE, ...FIXTURE_LITERAL]) {
    expect(syncSpawns.modules).toContain(module);
    expect(readFileSync(join(REPO_ROOT, module), "utf8")).toMatch(
      /execFileSync|execSync|spawnSync/,
    );
    expect(judged).not.toContain(module);
  }
});

describe("runCli — reports the CLI's own status, not a default", () => {
  it("surfaces an exit code the CLI chose, distinct from the laundered 1", async () => {
    const dir = await mkTempDir("flume-runcli-status-");
    try {
      const { out, code } = await runCli(dir, ["definitely-not-a-verb"]);
      expect(out).toContain("unknown command: definitely-not-a-verb");
      expect(code).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * TESTS-EXIT-STATUS-VIA-HELPER — the fence that keeps `exitStatusOf` the
 * only reader of a spawned child's exit status in `tests/`
 * (`.claude/rules/engineering.md`, "The fix lands at the mechanism":
 * detection a sibling surface already performs is shared, never re-derived
 * beside it).
 *
 * Four suites used to hand-roll the extraction — each typing `e.code` as a
 * `number` it is not (a spawn failure carries an errno *string*, a kill
 * carries none) and then defaulting the miss to 1, into assertions checking
 * for 0, 2, 69 and 78. A copy of a refusal that does not refuse reads as the
 * mechanism while being its opposite, so the check is on the shape rather
 * than on any one site.
 *
 * The needles are matched line by line against `tests/**` on disk, so a new
 * suite is in scope the moment it exists. The fixtures below are assembled
 * through `${"code"}` for exactly that reason: spelled out, this file's own
 * text would be a site.
 */
describe("tests/ reads a child's exit status through one mechanism (TESTS-EXIT-STATUS-VIA-HELPER)", () => {
  const TESTS_DIR = fileURLToPath(new URL(".", import.meta.url));

  /** A line the needles must flag, spelled so this file is not itself a site. */
  const handRolled = {
    nullish: `return { out, code: e.${"code"} ?? 1 };`,
    or: `return { out, code: e.${"code"} || 1 };`,
    typedNumber: `const e = err as { stdout?: string; ${"code"}?: number };`,
    narrowing: `if (typeof e.${"code"} === "number") return e.code;`,
  };

  /**
   * Each re-derivation of the mechanism, with the sites allowed to carry it.
   * The narrowing has exactly one home; the other two shapes have none —
   * they are the bug, not the mechanism.
   */
  const RE_DERIVED = [
    {
      what: "a fallback default on a spawned child's exit `code`",
      pattern: /\bcode\s*(?:\?\?|\|\|)\s*\d/,
      instead: "`exitStatusOf(err)`, which refuses instead of defaulting",
      allowed: {} as Record<string, string>,
    },
    {
      what: "an error cast typing `code` as `number`",
      pattern: /\bas\s*\{[^}\n]*\bcode\?\s*:\s*number/,
      instead:
        "`runNodeStreams`/`runCliStreams`, which own the cast and read the " +
        "status through `exitStatusOf`",
      allowed: {} as Record<string, string>,
    },
    {
      what: "a hand-rolled narrowing of a child's `code` to a number",
      pattern: /typeof\s+\w+\.code\s*===\s*["']number["']/,
      instead: "`exitStatusOf(err)`",
      allowed: {
        "helpers/subprocess.ts":
          "exitStatusOf — the mechanism itself, where the narrowing lives",
      } as Record<string, string>,
    },
  ] as const;

  // Through the shared corpus walk (`tests/helpers/repoProgram.ts`), so the
  // paths below are posix whatever the host spells, and the `allowed` keys
  // are one alphabet rather than the walk's.
  const corpus = filesUnder({ root: TESTS_DIR, suffix: ".ts" })
    .map((path) => relPath(TESTS_DIR, path))
    .sort()
    .map((rel) => ({
      path: rel,
      lines: readFileSync(join(TESTS_DIR, rel), "utf8").split("\n"),
    }));

  /** `path:line` for every line the needle flags, minus the declared homes. */
  function sitesOf(
    pattern: RegExp,
    allowed: Record<string, string>,
  ): string[] {
    return corpus
      .filter((f) => !(f.path in allowed))
      .flatMap((f) =>
        f.lines.flatMap((line, i) =>
          pattern.test(line) ? [`${f.path}:${i + 1}`] : [],
        ),
      );
  }

  /**
   * One flagged line as a failure message cites it: the site, the shape it
   * re-derived, and what to read the status through instead. The shape rides
   * the line because the three needles share one verdict — the whole set is
   * rendered together, so a site that named only its path would leave its
   * reader to re-run the needles to learn which one caught it.
   */
  function formatReDerivation(
    shape: (typeof RE_DERIVED)[number],
    site: string,
  ): string {
    return `${site} — ${shape.what}: read the status through ${shape.instead}`;
  }

  // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
  // non-vacuous"): the refusals below pass over an empty set once every site is
  // fixed, so a corpus that walked nothing — a non-recursive read, a wrong
  // directory, a filter that keeps no file — would read exactly like a clean
  // tree. Pinned on the subject rather than the count: the files that spawn a
  // child are the only ones that can hold the defect at all — which, now that
  // `tests/` spawns through one wrapper, is the module naming `execFile` plus
  // every file importing that module.
  it("scans a populated tests/ corpus, recursively, including the suites that spawn a child", () => {
    expect(corpus.length).toBeGreaterThan(0);
    expect(corpus.map((f) => f.path)).toContain("helpers/subprocess.ts");
    const spawners = corpus
      .filter((f) =>
        f.lines.some(
          (line) =>
            line.includes("execFile") ||
            line.trimEnd().endsWith('subprocess.ts";'),
        ),
      )
      .map((f) => f.path);
    expect(
      spawners,
      "no scanned file spawns a subprocess — the corpus is off target",
    ).not.toEqual([]);
  });

  // One verdict over all three needles rather than one assertion each: a
  // hand-rolled extraction reports a status no process returned whichever
  // shape it wears, and a single rendering names every site rather than
  // stopping at the first needle that fires.
  it("no suite outside the subprocess helper defaults a missing exit status to 1", () => {
    expectNoFindings(
      RE_DERIVED.flatMap((shape) =>
        sitesOf(shape.pattern, shape.allowed).map((site) =>
          formatReDerivation(shape, site),
        ),
      ),
    );
  });

  // Sensitivity pin (same section): all three refusals above are green over
  // an empty set by design now, so a needle that stopped matching anything
  // would be indistinguishable from a clean tree. Drive both directions —
  // each shape as the four suites actually wrote it, and the mechanism's own
  // lines, which must stay unflagged while still being code about `code`.
  it("the exit-status needles flag the hand-rolled shapes and not the mechanism", () => {
    const [nullish, typedNumber, narrowing] = RE_DERIVED;
    for (const [needle, flagged] of [
      [nullish, [handRolled.nullish, handRolled.or]],
      [typedNumber, [handRolled.typedNumber]],
      [narrowing, [handRolled.narrowing]],
    ] as const) {
      for (const line of flagged) {
        expect(needle.pattern.test(line), `needle missed: ${line}`).toBe(true);
      }
      // And the rendering the verdict above would carry, over a site this
      // needle really does flag: the verdict is green over an empty set by
      // design, so the formatter it renders through has produced no site name
      // at all up to here (`.claude/rules/engineering.md`, *A green verdict is
      // proven non-vacuous*).
      const rendered = formatReDerivation(needle, "helpers/elsewhere.ts:12");
      expect(rendered).toContain("helpers/elsewhere.ts:12");
      expect(rendered).toContain(needle.what);
      expect(rendered).toContain(needle.instead);
    }
    for (const [needle, clean] of [
      [nullish, "  return { stdout: e.stdout ?? \"\", code: exitStatusOf(err) };"],
      [nullish, "  maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024,"],
      [nullish, "  if ((err as { code?: unknown }).code !== 1) throw err;"],
      [typedNumber, "  const e = err as { code?: unknown; signal?: unknown };"],
      [typedNumber, "  expect(exitStatusOf({ code: 2, signal: null })).toBe(2);"],
      [narrowing, "  const { code } = await runCli(dir, [\"status\"]);"],
    ] as const) {
      expect(
        needle.pattern.test(clean),
        `needle over-fires on: ${clean}`,
      ).toBe(false);
    }
  });
});

// ---------- the lane's declared spawn budget
// (spec/worktrees.md, "The default test lane must stay fast") ----------

/**
 * One lane's spawning files against the budget they are supposed to declare —
 * the verdict both lanes are read through, which is why it is a function with
 * a lane rather than a body spelled twice
 * (`.claude/rules/engineering.md`, *A module is one job*).
 *
 * The flake this pins is asymmetric: a spawning site that inherits vitest's
 * 5s default passes alone and reds under the afterMerge gate's full-suite
 * contention, where the cost is an innocent entry reverted. So the property
 * is checked where it is decidable — on what the file *declares* — rather
 * than by timing a run that would have to go bad to report anything.
 *
 * The **file** is the unit, because that is where the declaration reaches
 * both registrars: a case ceiling covers no hook, and a spawning file's
 * teardown holds the fixture the timed-out case was still using. A file-scope
 * `vi.setConfig` covers every site the file adds afterwards too, so a spawning
 * case written next month is already inside the budget rather than red on a
 * lane months later.
 *
 * Both halves of the acceptance ride here: every spawning file names a
 * budget, and every one of them names the *same* constant, so the lane's
 * number has one home to move (`.claude/rules/engineering.md`, *Derived
 * state is computed, never restated beside its source*).
 */
async function expectLaneDeclaresBudget(lane: Lane): Promise<void> {
  // One home. `harnessBudgets` reads the harness module's exported numbers
  // off the module itself, so this is the parse and the import agreeing on
  // the same constant rather than the test restating either.
  const budgets = harnessBudgets();
  expect(budgets.size).toBe(1);
  expect([...budgets.values()]).toEqual([SPAWN_BUDGET_MS]);

  // Vacuity: the wrappers were discovered and the lane was read. A scan that
  // found no spawn wrapper, or no suite, would clear every assertion below
  // without judging anything.
  expect(harnessSpawnExports().length).toBeGreaterThan(0);
  const { files, sites } = await scanSpawns({ lane });
  expect(
    sites.scanned.length,
    `${lane} lane: no spawning site found`,
  ).toBeGreaterThan(0);
  expect(
    files.scanned.length,
    `${lane} lane: fewer than two spawning files`,
  ).toBeGreaterThan(1);

  // A finding here holds a site that starts a process — `process.execPath`, a
  // command name like `node`/`npm`/`git`, or `renderPrompt`, whose inline-exec
  // spans each start an `sh` — on vitest's 5s defaults. The remedy is one
  // file-scope declaration above the first registrar, `vi.setConfig({
  // testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS })`
  // (tests/helpers/subprocess.ts), rather than a number of its own. The
  // arming declaration rides every rendering, so a flagged file names which
  // spelling of a reaching name put it in the judged set.
  expectNoFindings(files.findings.map(formatSpawnFile));

  // Every declaring file names the one constant, rather than each naming a
  // budget of its own: the scan reports the arm's identifier, so this reads
  // the names the files actually wrote.
  expect(new Set(files.scanned.flatMap((f) => Object.values(f.arms)))).toEqual(
    new Set([...budgets.keys()]),
  );
}

/** The lane the afterMerge gate runs, where a blown budget reverts a tick. */
it("every default-lane file that spawns a process declares the shared spawn budget at file scope", async () => {
  await expectLaneDeclaresBudget("default");
});

/**
 * And the lane that spawns the most, where the verdict used to stop.
 *
 * The scan took a lane all along and only the default one was ever read
 * through it, so every integration-lane file sat on a bare per-case literal
 * a quarter of the budget's size with nothing red — and a wait sized against
 * the budget those files never declared had no bound at all
 * (the relation below).
 */
it("every integration-lane file that spawns a process declares the shared spawn budget at file scope", async () => {
  await expectLaneDeclaresBudget("integration");
});

/**
 * The other half of that declaration: what a file declares is the lane's
 * ceiling only while no registrar under it declares another.
 *
 * Vitest resolves a registrar's own timeout argument last, so a per-site
 * number overrides the file-scope budget from either direction, and the
 * verdict above cannot see it — a file naming `SPAWN_BUDGET_MS` correctly is
 * green there however many of its cases then hand themselves a number. 250
 * of them stood across eight files that all declared the budget. Below it
 * they are the flake the budget exists to stop, handed back per case; above
 * it they are a ceiling nobody measured — seven at 180_000 and 240_000 over
 * cases that run in about a second.
 *
 * **Every** registrar a declaring file holds, not only the spawning ones.
 * `vi.setConfig` is a file-scope statement: it reaches the case that mocks a
 * filesystem exactly as it reaches the case that boots the CLI, so a number on
 * either one overrides it the same way. Reading only the spawning half left 25
 * of them standing across `tests/Gate.test.ts` and `tests/harnessRunner.test.ts`
 * with nothing red — the hole this arm's subject closes.
 *
 * Declaring is the opt-in, and it is what keeps this off files that never
 * asked: a file with no file-scope budget is judged by the verdict above, on
 * its spawns, and its own numbers are its own business.
 *
 * So the number has one home, and a registrar argument is not it — a
 * constant declared beside the case included, which is a per-case ceiling
 * with a name on it rather than a number in a new home. A site that *names*
 * the harness budget is not a restatement and passes; what cannot ship is a
 * registrar quietly choosing its own, however it spells the choice.
 */
it("a file declaring the spawn budget carries no timeout of its own on any registrar it holds, in either lane", async () => {
  const byLane = new Map<Lane, SpawnScan>();
  for (const lane of LANES) byLane.set(lane, await scanSpawns({ lane }));

  // Vacuity, on this verdict's own subject: both lanes were reached, their
  // declaring files were walked and the registrars under them collected, so
  // the empty verdict below is a scan that judged them rather than one that
  // read nothing. Wider than the spawning half by construction — every
  // spawning site in a declaring file is one of these — so the comparison
  // pins the widening rather than restating the count. That the arm fires at
  // all is pinned over a fixture written to be caught, below.
  expect([...byLane.keys()]).toEqual([...LANES]);
  for (const [lane, scan] of byLane) {
    expect(
      scan.sites.scanned.length,
      `${lane} lane: no spawning site found`,
    ).toBeGreaterThan(0);
    expect(
      scan.registrars.scanned.length,
      `${lane} lane: the declaring files hold no registrar beyond the spawning ones`,
    ).toBeGreaterThan(scan.sites.scanned.length);
  }

  // A finding here carries a timeout of its own, which vitest resolves over
  // the file-scope `vi.setConfig` budget its file declares; the remedy is to
  // drop the argument so the registrar inherits `SPAWN_BUDGET_MS`
  // (tests/helpers/subprocess.ts), which is the lane's one number. Where the
  // registrar spawns, the declaration that armed its reaching name rides the
  // rendering too. Both lanes render into one list, so a red names every
  // restating registrar rather than whichever lane was read first.
  expectNoFindings(
    [...byLane].flatMap(([lane, scan]) =>
      scan.registrars.findings.map((s) => formatRegistrarCeiling(lane, s)),
    ),
  );
});

/**
 * The lane the scan walks against the lane the runner is told to run.
 *
 * Both used to be spelled here — a root and two suffixes in the helper, the
 * globs in `vitest.config.ts` — so a config-side widening (another suffix,
 * another root, an exclude the walk does not implement) left the scan green
 * over sites it had silently stopped reading.
 *
 * Config-first, like the setup-file pin above: the real config function is
 * called and its own globs go through the scan's own reducer, which refuses
 * anything the walk cannot implement (`.claude/rules/engineering.md`, *A seam
 * gate reads what the real writer wrote*).
 */
it("the spawn-budget scan's lane rule agrees with the default lane vitest.config.ts declares", async () => {
  const declared = await declaredLaneGlobs("default");

  // Vacuity: the config was reached and it declared a selection at all, so
  // the reduction below is judging globs rather than two empty lists.
  expect(declared.include.length).toBeGreaterThan(0);
  expect(declared.exclude.length).toBeGreaterThan(0);

  // Agreement: reaching a rule at all is the claim — the reducer refuses any
  // declared glob the walk cannot implement, so a lane the scan would read
  // only part of cannot reduce quietly to the part it understands.
  const rule = reduceLaneGlobs(declared);
  const files = filesUnder(rule);

  expect(files).toContain(fileURLToPath(import.meta.url));
  expect(new Set(files).size).toBeGreaterThan(1);
  expect(files.every((f) => f.endsWith(rule.suffix))).toBe(true);
  expect(files.some((f) => rule.excluded.some((x) => f.endsWith(x)))).toBe(
    false,
  );

  // Non-vacuity on the exclusion: the excluded lane is on disk, so the
  // absence above is the rule doing work rather than a tree with nothing to
  // drop.
  expect(
    readdirSync(rule.root).filter((name) =>
      rule.excluded.some((x) => name.endsWith(x)),
    ),
  ).not.toEqual([]);

  // Refusal, on hand-authored input as a refusal case must be: a lane
  // declared in a shape this walk does not implement reds here instead of
  // narrowing what the scan reads.
  expect(() =>
    reduceLaneGlobs({
      lane: "default",
      include: ["tests/**/*.{test,spec}.ts"],
      exclude: [],
    }),
  ).toThrow("<root>/**/*<suffix>");
  expect(() =>
    reduceLaneGlobs({
      lane: "default",
      include: [...declared.include, "packages/**/*.test.ts"],
      exclude: [],
    }),
  ).toThrow("walks one root");
  expect(() =>
    reduceLaneGlobs({
      lane: "default",
      include: declared.include,
      exclude: ["**/fixtures/**"],
    }),
  ).toThrow("drops files by suffix");
});

/**
 * The other spelling of the same startup: a command *name*.
 *
 * `process.execPath` was the scan's whole node vocabulary, so a case handing
 * `"node"` to a gate, or shelling out to `npm`, read as spawning nothing and
 * kept vitest's 5s default — the exact inheritance this scan exists to
 * report. Both spellings pay one Node startup, so both are reported.
 *
 * The negative half is a case that spawns nothing at all: the report is the
 * command name reaching the registrar's body, not the file being in scope.
 *
 * Top-level rather than inside the describe below: the fixture it drives is
 * its own, and the two shapes it separates are the ones the widening turns
 * on.
 */
it("the spawn-budget scan reports a case that starts node under a command-string name", async () => {
  const FIXTURE = [
    `it("hands a bare node to a gate", async () => {`,
    `  await shellGate({ name: "n", when: "afterCommit", cmd: "node" }).run(ctx());`,
    `});`,
    ``,
    `it("shells out to npm", async () => {`,
    `  await exec("npm", ["pack", "--dry-run"], { cwd: dir });`,
    `});`,
    ``,
    `it("spawns nothing at all", () => {`,
    `  expect(1).toBe(1);`,
    `});`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-budget-command-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { sites } = await scanSpawns({ lane: "default", dir });

    // The whole list, so the shape the scan must *not* report — a case that
    // spawns nothing — is pinned by its absence rather than by a filter that
    // could quietly match nothing.
    expect(sites.scanned.map((s) => s.title)).toEqual([
      "hands a bare node to a gate",
      "shells out to npm",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The command name that is no node launcher: `git`.
 *
 * Raw plumbing on a temp fixture is not what moves a test to the integration
 * lane — naming it a trigger would move most of the dispatcher's suite for a
 * cost it does not pay — but it is a process startup all the same, and the
 * file that runs it declares the lane's budget like any other
 * (spec/worktrees.md, "The default test lane must stay fast"). While the
 * scan's vocabulary stopped at the node launchers, ~30 default-lane files
 * whose every case drives real git read as spawning nothing: one of them
 * crossed the runner's 5s case default on the windows lane and took its own
 * teardown hook down with it, EBUSY on the fixture repository the timed-out
 * case still held.
 *
 * The negative half is prose: `git` inside a longer string is a message a
 * case asserts on, not a binary it starts, and the scan resolves the token
 * rather than a substring of it.
 */
it("the spawn scan reads a git spawn as a process startup", async () => {
  const FIXTURE = [
    `beforeEach(async () => { await exec("git", ["init"], { cwd: dir }); });`,
    ``,
    `it("runs git plumbing on a temp fixture", async () => {`,
    `  await exec("git", ["rev-parse", "HEAD"], { cwd: dir });`,
    `});`,
    ``,
    `it("commits through a file-local wrapper", async () => {`,
    `  commit(dir, "one");`,
    `});`,
    ``,
    `it("names git in a message it asserts on", () => {`,
    `  expect(refusal).toContain("run git status first");`,
    `});`,
    ``,
  ].join("\n");
  const WRAPPER = `const commit = (repo, m) => execFileSync("git", ["commit", "-m", m], { cwd: repo });`;

  const dir = await mkTempDir("flume-budget-git-");
  try {
    await writeFile(
      join(dir, "fixture.test.ts"),
      `${WRAPPER}\n\n${FIXTURE}`,
      "utf8",
    );
    const { sites, files } = await scanSpawns({ lane: "default", dir });

    // The whole list: the hook, the direct spawn and the one reached through
    // a file-local wrapper are reported, and the case that only quotes the
    // word is absent — so the widening is the command name's doing rather
    // than a scan that started reporting every case in the file.
    expect(sites.scanned.map((s) => s.kind)).toEqual(["hook", "case", "case"]);
    expect(sites.scanned[0]?.title).toMatch(
      /^beforeEach at .*fixture\.test\.ts:3$/,
    );
    expect(sites.scanned.slice(1).map((s) => s.title)).toEqual([
      "runs git plumbing on a temp fixture",
      "commits through a file-local wrapper",
    ]);

    // And the file it puts in the budget verdict's judged set: a git-only
    // file is a spawning file, which is the whole consequence of the
    // widening.
    expect(files.scanned.length).toBe(1);
    expect(files.scanned[0]?.module).toMatch(/fixture\.test\.ts$/);
    expect(files.findings.map((f) => budgetDefect(f))).toEqual([
      "declares no file-scope `vi.setConfig` budget",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The startup no launcher name spells: the engine's own renderer.
 *
 * `renderPrompt` runs each of a template's inline-exec spans through a fresh
 * `sh`, so a case whose subject is a shipped template's spans pays a process
 * per span. `sh` is no node launcher, and the propagation follows a helper
 * import and no import into `src/`, so neither half of the node vocabulary
 * could reach it: a span-rendering case read as spawning nothing and kept
 * vitest's 5s default, which is what timed one out under the afterMerge gate's
 * full-suite contention and reverted an innocent entry.
 *
 * The negative half is a case that names the engine's render error without
 * rendering: a file that merely *imports* from the same module pays no
 * startup, so the report is the call reaching the entry rather than the
 * module being in scope.
 */
it("the spawn scan reports a case that renders inline-exec spans without a declared budget", async () => {
  const FIXTURE = [
    `import { InlineExecRenderError, renderPrompt } from "../../src/Prompt.ts";`,
    ``,
    `const render = (file: string) =>`,
    `  renderPrompt({ phase, promptFile: file, cwd, flumeDir: root, args });`,
    ``,
    `it("renders a template's spans", async () => {`,
    `  expect(await renderPrompt({ phase, promptFile, cwd, flumeDir: root, args })).toContain("x");`,
    `});`,
    ``,
    `it("renders through a file-local wrapper", async () => {`,
    `  expect(await render("plan.md")).toContain("x");`,
    `});`,
    ``,
    `it("names the render error without rendering", () => {`,
    `  expect(new InlineExecRenderError([]).failures).toEqual([]);`,
    `});`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-budget-render-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { sites } = await scanSpawns({ lane: "default", dir });

    // The whole list: both rendering shapes are reported, and the case that
    // only names the module is absent — so the widening is the render
    // entry's doing rather than a scan that started reporting every case in
    // the file.
    expect(sites.scanned.map((s) => s.title)).toEqual([
      "renders a template's spans",
      "renders through a file-local wrapper",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The startup a lane file never spells: one reached through a helper of its
 * own.
 *
 * The seed used to be the wrapper module's exports alone, and the propagation
 * is per source file, so a suite whose every process start sits inside
 * `makeFixture` (`tests/helpers/dispatcherFixture.ts`, which seeds a temp
 * repository through real `git` plumbing) read as spawning nothing and kept
 * vitest's 5s defaults. `tests/loopSupervisor.test.ts` is that file: it timed
 * out there beside a wave and reverted an innocent entry.
 *
 * Driven over the real helper rather than a fixture one, because that is the
 * claim — the helper's own reach, decided by what it actually calls, seeds the
 * suite that imports it (`.claude/rules/engineering.md`, *A seam gate reads
 * what the real writer wrote*). The negative half is the same helper's
 * non-spawning export: the report is the imported name reaching a startup, not
 * the module being imported.
 */
it("the spawn scan names a lane file whose only process start is reached through a test-helper import", async () => {
  const FIXTURE = [
    `import { makeFixture, verdictFixture } from "../helpers/dispatcherFixture.ts";`,
    ``,
    `it("seeds a repository through the helper", async () => {`,
    `  const fixture = await makeFixture();`,
    `  await fixture.cleanup();`,
    `});`,
    ``,
    `it("builds a verdict through the same helper", () => {`,
    `  expect(verdictFixture().committed).toBe(true);`,
    `});`,
    ``,
  ].join("\n");

  // Vacuity, and the helper's own half of the seam: the module the fixture
  // imports reaches a startup through a helper of *its* own, so the verdict
  // below is that reach propagating rather than a name matched by accident.
  const viaHelper = helperSpawnExports("dispatcherFixture.ts");
  expect(viaHelper).toContain("makeFixture");
  expect(viaHelper).not.toContain("verdictFixture");

  const dir = await mkTempDir("flume-budget-helper-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { sites, files } = await scanSpawns({ lane: "default", dir });

    // The whole list: the case reaching the helper's spawning export is
    // reported and the one taking its non-spawning export is absent, so the
    // widening is the helper's reach rather than every case in an importing
    // file.
    expect(sites.scanned.map((s) => s.title)).toEqual([
      "seeds a repository through the helper",
    ]);

    // And the file it puts in the budget verdict's judged set, which is the
    // whole consequence: a file spelling no startup of its own still declares
    // the lane's budget.
    expect(files.scanned.map((f) => budgetDefect(f))).toEqual([
      "declares no file-scope `vi.setConfig` budget",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * A name declared twice in one file, which is ordinary: two `describe`s, each
 * with its own `boot`.
 *
 * The scan has no scopes, and the reach map used to keep one node per name, so
 * the *last* declaration walked decided reach for the whole file — an innocent
 * sibling silently un-flagged a case that boots node through a file-local
 * wrapper, and the suite read as a lane in order. That is under-approximation,
 * which is the one direction this scan must not take
 * (`.claude/rules/engineering.md`, "Loud or nothing").
 *
 * The widening's cost is priced in the fixture below, not hidden from it: the
 * innocent half's case is reported too, because a name that reaches a spawn
 * anywhere is treated as reaching everywhere. One unneeded declared ceiling is
 * the trade this scan takes against one missed flake.
 */
it("a same-named function elsewhere in the file does not hide a spawning case from the scan", async () => {
  const FIXTURE = [
    `import { SPAWN_BUDGET_MS } from "../helpers/subprocess.ts";`,
    ``,
    `describe("the half that wraps a spawn", () => {`,
    `  const boot = (args: string[]) => exec(process.execPath, args);`,
    ``,
    `  it("boots the CLI through a file-local wrapper", async () => {`,
    `    await boot(["--version"]);`,
    `  });`,
    `});`,
    ``,
    `describe("the half that reuses the name", () => {`,
    `  const boot = (n: number) => n + 1;`,
    ``,
    `  it("reuses the name for arithmetic", () => {`,
    `    expect(boot(1)).toBe(2);`,
    `  });`,
    `});`,
    ``,
    `it("shares no name with either half", () => {`,
    `  expect(1).toBe(1);`,
    `});`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-budget-shadowed-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { sites } = await scanSpawns({ lane: "default", dir });

    // The whole list: the spawning case is back, and the case sharing neither
    // name is still absent — so the widening is the shadowed declaration's
    // doing rather than a scan that started reporting every case it reads.
    expect(sites.scanned.map((s) => s.title)).toEqual([
      "boots the CLI through a file-local wrapper",
      "reuses the name for arithmetic",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * That same collision, read from the other side: the over-approximation is
 * the trade, so what a finding owes its reader is **which** declaration of
 * the shared spelling armed it.
 *
 * The scan has no scopes and must not grow them — an under-approximation is
 * the one direction it cannot take (`.claude/rules/engineering.md`, "Loud or
 * nothing") — so a file can be flagged for a name whose nearest declaration
 * starts nothing, and the only thing that separates the two `boot`s is the
 * line. While the reach folded to bare names that line stayed in the scan's
 * memory and every reader re-derived it by hand, which is a fact the scan
 * held and did not report (`.claude/rules/engineering.md`, *A fact the engine
 * holds is reported, never rediscovered*).
 *
 * Both spellings a reaching name arrives in ride this fixture: a local
 * declaration, which has a line, and a startup spelled in the body itself,
 * which has no declaration in the module to cite.
 */
it("a budget finding names the declaration that armed its reaching name", async () => {
  const FIXTURE = [
    `describe("the half that reuses the name", () => {`,
    `  const boot = (n: number) => n + 1;`,
    ``,
    `  it("reuses the name for arithmetic", () => {`,
    `    expect(boot(1)).toBe(2);`,
    `  });`,
    `});`,
    ``,
    `describe("the half that wraps a spawn", () => {`,
    `  const boot = (args: string[]) => exec(process.execPath, args);`,
    ``,
    `  it("boots the CLI through a file-local wrapper", async () => {`,
    `    await boot(["--version"]);`,
    `  });`,
    `});`,
    ``,
    `it("spawns node inline", async () => {`,
    `  await exec(process.execPath, ["--version"]);`,
    `});`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-budget-armed-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { files, sites } = await scanSpawns({ lane: "default", dir });

    // Vacuity, and the collision itself: both halves' cases are flagged, so
    // the declaration named below is the one that armed a name the file's
    // first flagged case does not even call.
    expect(sites.scanned.map((s) => s.title)).toEqual([
      "reuses the name for arithmetic",
      "boots the CLI through a file-local wrapper",
      "spawns node inline",
    ]);

    // Every site's rendering, so the two spellings are pinned together: the
    // shared name is cited at line 10 — the spawning `boot`, not the
    // arithmetic one at line 2 — and the inline startup, which no
    // declaration in the module introduces, says so instead of citing a line.
    expect(
      sites.scanned.map((s) => formatReaching(s, s.spawnedVia)),
    ).toEqual([
      expect.stringMatching(/^`boot` declared at .*fixture\.test\.ts:10$/),
      expect.stringMatching(/^`boot` declared at .*fixture\.test\.ts:10$/),
      "`process.execPath` spelled in the body",
    ]);

    // And the budget finding the lane's verdict renders, which is where a
    // reverted tick reads it: the file's defect, and the declaration that
    // made it a spawning file.
    expect(files.findings.map(formatSpawnFile)).toEqual([
      expect.stringMatching(
        /^.*fixture\.test\.ts — declares no file-scope `vi\.setConfig` budget; spawns via `boot` declared at .*fixture\.test\.ts:10$/,
      ),
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The reach the arming above is read off, in both orders.
 *
 * The scan reads each declaration of a name on its own now, rather than the
 * union of their references, so that the line it reports is a declaration
 * that actually reaches. That is a narrowing of what is *reported* and must
 * be none of what is *reached*: a `find` that stopped at the first
 * declaration walked would be the one-node-per-name under-approximation
 * again, wearing a line number.
 *
 * Two files rather than two describes in one, and a scan each, so neither
 * verdict depends on the order a directory walk yields its entries.
 */
it("a name declared twice in one module reaches when either declaration does", async () => {
  const SPAWNING = `  const boot = (args: string[]) => exec(process.execPath, args);`;
  const INNOCENT = `  const boot = (n: number) => n + 1;`;
  const fixture = (first: string, second: string): string =>
    [
      `describe("the first half", () => {`,
      first,
      `  it("calls the first boot", async () => { await boot([]); });`,
      `});`,
      ``,
      `describe("the second half", () => {`,
      second,
      `  it("calls the second boot", async () => { await boot(1); });`,
      `});`,
      ``,
    ].join("\n");

  for (const [name, text] of [
    ["the spawning declaration first", fixture(SPAWNING, INNOCENT)],
    ["the spawning declaration second", fixture(INNOCENT, SPAWNING)],
  ] as const) {
    const dir = await mkTempDir("flume-budget-either-");
    try {
      await writeFile(join(dir, "fixture.test.ts"), text, "utf8");
      const { files, sites } = await scanSpawns({ lane: "default", dir });

      // Both cases, whichever half spawns: the name reaches, so every site
      // referencing it does — and the file is a spawning file either way,
      // which is what the budget verdict judges.
      expect(sites.scanned.map((s) => s.title), name).toEqual([
        "calls the first boot",
        "calls the second boot",
      ]);
      expect(files.scanned.length, name).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

/**
 * The per-registrar arm's own sensitivity, over a fixture that declares the
 * budget correctly at file scope and then overrides it six registrars later.
 *
 * Six shapes, because the arm answers each differently and only the whole
 * list says which is which: a positional literal on a case, a positional
 * literal on a hook (`beforeEach(fn, timeout)` is the only spelling a hook
 * has), the options-object `timeout` key, a registrar naming the harness
 * budget, a literal on a case that spawns nothing, and a case that spawns
 * nothing and carries no argument. The budget-naming registrar passes —
 * naming the lane's constant is the number staying in its one home, not a
 * restatement of it — and it is the arm's only negative that a numeric filter
 * could not fake.
 *
 * The two non-spawning cases are the widening's own sensitivity, and they are
 * a pair for the same reason: the one with a literal is reported, so the arm
 * is not reading the spawn set; the one without is absent, so it is not
 * reporting every registrar it walks. `sites` staying at four beside them says
 * the spawn verdict did not widen with the ceiling verdict.
 *
 * Read off the argument rather than from vitest's own order: the fixture
 * spells the options form as `(name, options, fn)` and the positional form as
 * `(name, fn, timeout)`, both of which vitest accepts, and the scan reports
 * the same ceiling for either.
 */
it("the spawn scan reports a numeric timeout literal on a registrar under a file-scope declaration, spawning or not", async () => {
  const FIXTURE = [
    `import { SPAWN_BUDGET_MS } from "./helpers/subprocess.ts";`,
    ``,
    `vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });`,
    ``,
    `beforeEach(async () => {`,
    `  await exec("git", ["init"], { cwd: dir });`,
    `}, 30_000);`,
    ``,
    `it("restates the number positionally", async () => {`,
    `  await exec("git", ["status"], { cwd: dir });`,
    `}, 20_000);`,
    ``,
    `it("restates it under the options key", { timeout: 20_000 }, async () => {`,
    `  await exec("git", ["status"], { cwd: dir });`,
    `});`,
    ``,
    `it("names the lane's budget instead", async () => {`,
    `  await exec("git", ["status"], { cwd: dir });`,
    `}, SPAWN_BUDGET_MS);`,
    ``,
    `it("restates the number while spawning nothing", () => {`,
    `  expect(1).toBe(1);`,
    `}, 20_000);`,
    ``,
    `it("spawns nothing and restates nothing", () => {`,
    `  expect(1).toBe(1);`,
    `});`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-budget-ceiling-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { registrars, sites, files } = await scanSpawns({
      lane: "default",
      dir,
    });

    // Vacuity: all six registrars are in the ceiling verdict's judged set, so
    // the verdict below is four of six rather than a scan that read one — and
    // the four spawning ones are what the spawn verdict still sees, so the
    // widening is this arm's and not the whole scan's.
    expect(registrars.scanned.length).toBe(6);
    expect(sites.scanned.length).toBe(4);

    // The whole list, so the registrar that names the budget and the
    // non-spawning case with no argument are both pinned by their absence —
    // and the hook is pinned as reported, which no case-only arm would have
    // covered.
    expect(
      registrars.findings.map((s) => formatRegistrarCeiling("default", s)),
    ).toEqual([
      expect.stringMatching(
        /^default lane — .*fixture\.test\.ts:5 hook "beforeEach at .*fixture\.test\.ts:5" — 30_000; spawns via .+$/,
      ),
      expect.stringMatching(
        /^default lane — .*fixture\.test\.ts:9 case "restates the number positionally" — 20_000; spawns via .+$/,
      ),
      expect.stringMatching(
        /^default lane — .*fixture\.test\.ts:13 case "restates it under the options key" — 20_000; spawns via .+$/,
      ),
      expect.stringMatching(
        /^default lane — .*fixture\.test\.ts:21 case "restates the number while spawning nothing" — 20_000$/,
      ),
    ]);

    // And the file-scope verdict is clean over the same fixture: the two arms
    // are independent, so a correctly declaring file cannot absorb a
    // registrar's own ceiling and a registrar's clean argument cannot excuse a
    // missing declaration.
    expect(files.scanned.map((f) => budgetDefect(f))).toEqual([null]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The same arm's reach past the number: a ceiling the slot carries under a
 * name of its own, which is the spelling a numeric read cannot see.
 *
 * Vitest's own order is what makes this decidable. A registrar's body is one
 * argument, so the slot after it is the timeout whatever the source spells
 * there — a local constant is the same per-case ceiling as the literal it
 * stands for, and reading only the literal left two of them standing in
 * `tests/Prompt.test.ts` under a file that declared the budget correctly.
 * Only the body's own slot is ambiguous, and the two sides of that ambiguity
 * are what the fixture pins: a hook passing its body by name carries its
 * ceiling in the slot after it, and a case passing its *title* by name
 * carries no ceiling at all — the shape a left-to-right count would read as
 * a title in the body's slot and an arrow in the timeout's, which is a
 * reported ceiling over every `probeSurfaceCase` in `tests/bin.test.ts`.
 *
 * The budget-naming case rides along past the body too, because that is
 * where a file names it: the widened read has to price a name there rather
 * than report every one of the 250 sites that already name the lane's
 * constant.
 */
it("the spawn scan reports a registrar ceiling named by a local constant in the slot past the body", async () => {
  const FIXTURE = [
    `import { SPAWN_BUDGET_MS } from "./helpers/subprocess.ts";`,
    ``,
    `vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });`,
    ``,
    `const LOCAL_CEILING_MS = 20_000;`,
    ``,
    `beforeEach(setUpFixture, LOCAL_CEILING_MS);`,
    ``,
    `it("names a local constant past its body", async () => {`,
    `  await exec("git", ["status"], { cwd: dir });`,
    `}, LOCAL_CEILING_MS);`,
    ``,
    `it(dynamicTitle, async () => {`,
    `  await exec("git", ["status"], { cwd: dir });`,
    `});`,
    ``,
    `it("names the lane's budget past its body", async () => {`,
    `  await exec("git", ["status"], { cwd: dir });`,
    `}, SPAWN_BUDGET_MS);`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-budget-named-ceiling-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { registrars, sites } = await scanSpawns({ lane: "default", dir });

    // Vacuity: all four registrars are in the ceiling verdict's judged set
    // and the three spawning cases are in the spawn verdict's, so the list
    // below is two of four rather than a scan that read one shape.
    expect(registrars.scanned.length).toBe(4);
    expect(sites.scanned.length).toBe(3);

    // The whole list, so the by-name title and the budget-naming case are
    // both pinned by their absence — a read that took the title for a body
    // would report the first, and one that priced no name would report the
    // second.
    expect(
      registrars.findings.map((s) => formatRegistrarCeiling("default", s)),
    ).toEqual([
      expect.stringMatching(
        /^default lane — .*fixture\.test\.ts:7 hook "beforeEach at .*fixture\.test\.ts:7" — LOCAL_CEILING_MS$/,
      ),
      expect.stringMatching(
        /^default lane — .*fixture\.test\.ts:9 case "names a local constant past its body" — LOCAL_CEILING_MS; spawns via .+$/,
      ),
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The opt-in that bounds the arm above, asserted on its own rather than
 * inherited (`.claude/rules/engineering.md`, *A green verdict is proven
 * non-vacuous*: vacuous-by-design is spelled, never inherited).
 *
 * A file with no file-scope `vi.setConfig` has restated nothing — it named no
 * budget for a registrar to override, and vitest's own default is what its
 * registrars sit under. It is judged by the file verdict instead, on the
 * declaration it is missing; widening the ceiling rule onto it would put every
 * non-declaring file in the lane under a rule it never opted into.
 */
it("the spawn scan judges no registrar in a file that declares no file-scope budget", async () => {
  const FIXTURE = [
    `it("restates a number while spawning", async () => {`,
    `  await exec("git", ["status"], { cwd: dir });`,
    `}, 20_000);`,
    ``,
    `it("restates a number while spawning nothing", () => {`,
    `  expect(1).toBe(1);`,
    `}, 20_000);`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-budget-undeclared-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { registrars, sites, files } = await scanSpawns({
      lane: "default",
      dir,
    });

    // Vacuity: the file was read and both numbers are on disk — the spawning
    // case is in the spawn verdict's set carrying its own ceiling, so the
    // empty set below is the opt-in doing work rather than a scan that read
    // nothing.
    expect(sites.scanned.map((site) => site.ownCeiling)).toEqual(["20_000"]);

    expectNoFindings(registrars.scanned.map(formatSpawnSite));
    expectNoFindings(
      registrars.findings.map((s) => formatRegistrarCeiling("default", s)),
    );

    // What does judge it: the declaration it never made.
    expect(files.findings.map((f) => budgetDefect(f))).toEqual([
      "declares no file-scope `vi.setConfig` budget",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The scan's own sensitivity, driven over fixtures written to be caught: the
 * assertion above is green over an empty set by design, so a detector that
 * stopped firing would be indistinguishable from a lane in order
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */
describe("the default-lane spawn-budget scan", () => {
  /** The spawning half every fixture below carries, declaration aside. */
  const SPAWNS = [
    `const viaWrapper = (dir: string) => runCli(dir, ["status"]);`,
    ``,
    `beforeAll(async () => { await runCli("/tmp", ["status"]); });`,
    ``,
    `it("spawns through the harness", async () => {`,
    `  await runCli("/tmp", ["status"]);`,
    `});`,
    ``,
    `it("reaches the spawn through a local wrapper", async () => {`,
    `  await viaWrapper("/tmp");`,
    `});`,
    ``,
    `it("spawns node without the harness", async () => {`,
    `  await new Promise((r) => r(process.execPath));`,
    `});`,
    ``,
    `it("spawns nothing at all", () => {`,
    `  expect(1).toBe(1);`,
    `});`,
  ].join("\n");

  const IMPORTS = [
    `import { vi } from "vitest";`,
    `import { runCli, SPAWN_BUDGET_MS } from "../helpers/subprocess.ts";`,
  ].join("\n");

  /** One spawning file, with `declaration` wherever `place` puts it. */
  const fixture = (
    declaration: string,
    place: "above" | "below" = "above",
  ): string =>
    place === "above"
      ? [IMPORTS, declaration, SPAWNS, ``].join("\n\n")
      : [IMPORTS, SPAWNS, declaration, ``].join("\n\n");

  const FIXTURE = fixture(
    `vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });`,
  );

  it("flags every file whose spawning sites inherit the runner's defaults, and clears only the file that declares both arms above them", async () => {
    const BOTH = `vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });`;
    const files: Record<string, string> = {
      // The lane's form: both arms, naming the harness constant, above the
      // first registrar.
      "declares.test.ts": FIXTURE,
      "inherits.test.ts": fixture(`const unrelated = 1;`),
      // A case ceiling reaches no hook, and a spawning file's teardown holds
      // the fixture the timed-out case was still using.
      "caseArmOnly.test.ts": fixture(
        `vi.setConfig({ testTimeout: SPAWN_BUDGET_MS });`,
      ),
      // A literal is the lane's number restated per file, which is the defect
      // one file up from restating it per case.
      "restates.test.ts": fixture(
        `vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });`,
      ),
      // Vitest resolves a site's timeout at registration, so a declaration
      // under the registrars reaches none of them.
      "below.test.ts": fixture(BOTH, "below"),
    };

    const dir = await mkTempDir("flume-budget-scan-");
    try {
      for (const [name, text] of Object.entries(files))
        await writeFile(join(dir, name), text, "utf8");
      const scan = await scanSpawns({ lane: "default", dir });
      const basename = (module: string): string =>
        module.slice(module.lastIndexOf("/") + 1);

      // Every fixture is in the judged set — the verdict below is five files
      // judged, not four read and one missed.
      expect(new Set(scan.files.scanned.map((f) => basename(f.module)))).toEqual(
        new Set(Object.keys(files)),
      );

      expect(
        scan.files.findings.map(
          (f) => `${basename(f.module)} — ${budgetDefect(f) ?? ""}`,
        ),
      ).toEqual([
        "below.test.ts — declares the budget at line 24, below the spawning site at line 6",
        "caseArmOnly.test.ts — names no harness budget for hookTimeout",
        "inherits.test.ts — declares no file-scope `vi.setConfig` budget",
        "restates.test.ts — names no harness budget for testTimeout, hookTimeout",
      ]);

      // The one file that declares the lane's form, and the sites it covers:
      // the hook among them, which is the arm a per-case ceiling never
      // reached.
      const declaring = scan.files.scanned.find(
        (f) => basename(f.module) === "declares.test.ts",
      );
      expect(declaring?.arms).toEqual({
        testTimeout: "SPAWN_BUDGET_MS",
        hookTimeout: "SPAWN_BUDGET_MS",
      });
      expect(declaring?.sites.map((site) => site.kind)).toEqual([
        "hook",
        "case",
        "case",
        "case",
      ]);
      expect(declaring?.sites[0]?.title).toMatch(
        /^beforeAll at .*declares\.test\.ts:8$/,
      );
      // The case that spawns nothing is absent from the file's own site list,
      // so the coverage above is the spawns' doing rather than every
      // registrar in the file.
      expect(
        declaring?.sites.some((site) => site.title === "spawns nothing at all"),
      ).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("each lane reads its own files and not the other lane's", async () => {
    const dir = await mkTempDir("flume-budget-lane-");
    try {
      await writeFile(join(dir, "fixture.integration.test.ts"), FIXTURE, "utf8");
      const ours = await scanSpawns({ lane: "default", dir });
      expectNoFindings(ours.sites.scanned.map(formatSpawnSite));
      expectNoFindings(ours.files.scanned.map(formatSpawnFile));

      // The same bytes, read by the lane whose suffix they carry: the absence
      // above is the default lane's exclude doing work rather than a scan
      // that stopped reading.
      const { sites: theirs } = await scanSpawns({
        lane: "integration",
        dir,
      });
      expect(theirs.scanned.length).toBeGreaterThan(0);
      expect(
        theirs.scanned.every((s) => s.module.endsWith(".integration.test.ts")),
      ).toBe(true);

      // And the symmetric half: the integration lane does not collect a
      // default-lane file sitting beside it.
      await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
      expect(
        (await scanSpawns({ lane: "default", dir })).sites.scanned.length,
      ).toBeGreaterThan(0);
      expect(
        (await scanSpawns({ lane: "integration", dir })).sites.scanned,
      ).toEqual(theirs.scanned);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reads each lane under the vitest mode its own package script selects", () => {
    // The binding the scan runs on, against the scripts that run the lanes:
    // `pnpm test` passes no `--mode`, `pnpm test:integration` passes one, and
    // the two must not resolve to the same lane.
    expect(LANES).toEqual(["default", "integration"]);
    const modes = LANES.map((lane) => laneMode(lane));
    expect(new Set(modes).size).toBe(LANES.length);
    const scripts = (
      JSON.parse(
        readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
      ) as { scripts: Record<string, string> }
    ).scripts;
    expect(scripts.test).not.toContain("--mode");
    for (const mode of modes) {
      if (mode === laneMode("default")) continue;
      expect(scripts["test:integration"]).toContain(`--mode ${mode}`);
    }
  });
});

// ---------- the lanes' sync points
// (spec/worktrees.md, "The default test lane must stay fast") ----------

/**
 * A spawning case's wait, against the clock it waits on.
 *
 * A fixed sleep between spawning `flume tick`/`loop` and asserting on what
 * that process wrote is a guess at a `node`+`tsx` startup, calibrated on a
 * host running one file. Under whole-lane contention the same guess goes
 * short and reds an innocent entry — which is a defect in the test, not a
 * lane assignment: the spec's bar is that a load-sensitive timing assertion
 * belongs in *neither* lane until it is event-based.
 *
 * Both lanes, because both spawn: the integration lane is where the sleeps
 * were, and the default lane is where one would cost the afterMerge gate
 * directly. `tests/helpers/waitFor.ts` is the shape that passes here — it
 * ends on the event, and the scan does not follow an import into it, so the
 * timer it is built on is not the timer this pin is about.
 */
it("no case that starts a node process awaits a timer, in either lane", async () => {
  const byLane = new Map<Lane, SpawnScan>();
  for (const lane of LANES) byLane.set(lane, await scanSpawns({ lane }));

  // Vacuity: both lanes were reached, both carry spawning sites, and the two
  // sets are the different lanes they claim to be — a scan that read the same
  // lane twice, or read one of them as empty, would clear the refusal below
  // without judging anything (`.claude/rules/engineering.md`, *A green
  // verdict is proven non-vacuous*).
  expect([...byLane.keys()]).toEqual([...LANES]);
  for (const [lane, scan] of byLane) {
    expect(
      scan.sites.scanned.length,
      `${lane} lane: no spawning site found`,
    ).toBeGreaterThan(0);
  }
  const integration = byLane.get("integration")?.sites.scanned ?? [];
  const fast = byLane.get("default")?.sites.scanned ?? [];
  expect(
    integration.every((s) => s.module.endsWith(".integration.test.ts")),
  ).toBe(true);
  expect(fast.some((s) => s.module.endsWith(".integration.test.ts"))).toBe(
    false,
  );

  // A finding here starts a node process and then awaits a wall-clock timer;
  // the remedy is to wait on the event instead (`waitFor`,
  // tests/helpers/waitFor.ts), which ends as soon as the thing arrives and
  // refuses by name at its ceiling. Both lanes render into one list, so a red
  // names every sleeping case rather than whichever lane was read first.
  expectNoFindings(
    [...byLane].flatMap(([lane, scan]) =>
      scan.sites.findings.map((s) => formatSleepingSite(lane, s)),
    ),
  );
});

/**
 * The timer scan's own sensitivity, over a fixture written to be caught: the
 * pin above is green over an empty set by design, so a detector that stopped
 * firing would read exactly like two lanes in order.
 *
 * The fixture prices both edges of the vocabulary as well as its middle — an
 * event-based wait, a timer named only inside chain source, and a timer armed
 * but never awaited are all *not* sleeps, and a case that sleeps without
 * spawning is not this scan's business at all.
 */
it("the timer scan reports an awaited timer in a spawning fixture case", async () => {
  const FIXTURE = [
    `import { runCli, SPAWN_BUDGET_MS } from "../helpers/subprocess.ts";`,
    `import { fileWithContent, waitFor } from "../helpers/waitFor.ts";`,
    ``,
    `const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));`,
    ``,
    `it("sleeps a fixed guess after spawning", async () => {`,
    `  const child = runCli("/tmp", ["loop"]);`,
    `  await new Promise((r) => setTimeout(r, 800));`,
    `  await child;`,
    `}, SPAWN_BUDGET_MS);`,
    ``,
    `it("sleeps through a file-local wrapper", async () => {`,
    `  await runCli("/tmp", ["status"]);`,
    `  await settle(800);`,
    `}, SPAWN_BUDGET_MS);`,
    ``,
    `it("waits on the event instead", async () => {`,
    `  await runCli("/tmp", ["status"]);`,
    `  await waitFor("the claim", () => fileWithContent("/tmp/claim"));`,
    `}, SPAWN_BUDGET_MS);`,
    ``,
    `it("names a timer only inside the chain source it writes", async () => {`,
    `  await runCli("/tmp", ["status"]);`,
    `  expect("await new Promise((r) => setTimeout(r, 10));").toContain("r");`,
    `}, SPAWN_BUDGET_MS);`,
    ``,
    `it("arms a kill timer it never awaits", async () => {`,
    `  const kill = setTimeout(() => {}, 5000);`,
    `  await runCli("/tmp", ["status"]);`,
    `  clearTimeout(kill);`,
    `}, SPAWN_BUDGET_MS);`,
    ``,
    `it("sleeps but spawns nothing", async () => {`,
    `  await settle(800);`,
    `});`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-sync-point-");
  try {
    await writeFile(join(dir, "fixture.test.ts"), FIXTURE, "utf8");
    const { sites } = await scanSpawns({ lane: "default", dir });

    // The whole list, so the four shapes that must read as event-based — and
    // the sleeping case that spawns nothing, absent entirely — are pinned by
    // their verdicts rather than by a filter that could match nothing.
    expect(
      sites.scanned.map((s) => [s.title, s.awaitedTimer?.name ?? null]),
    ).toEqual([
      ["sleeps a fixed guess after spawning", "setTimeout"],
      // The local wrapper is named at the site, not the timer under it.
      ["sleeps through a file-local wrapper", "settle"],
      ["waits on the event instead", null],
      ["names a timer only inside the chain source it writes", null],
      ["arms a kill timer it never awaits", null],
    ]);

    // And the rendering the lane verdict carries, over the two sites that are
    // findings here: that verdict is green over an empty set by design, so the
    // formatter it renders through has named no sleeping case at all up to
    // this point (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*).
    expect(
      sites.findings.map((s) => formatSleepingSite("default", s)),
    ).toEqual([
      expect.stringMatching(
        /^default lane — .*fixture\.test\.ts:6 case "sleeps a fixed guess after spawning" awaits `setTimeout` spelled in the body$/,
      ),
      expect.stringMatching(
        /^default lane — .*fixture\.test\.ts:12 case "sleeps through a file-local wrapper" awaits `settle` declared at .*fixture\.test\.ts:4$/,
      ),
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------- the wait helper's ceiling, against the budget above
// (`.claude/rules/engineering.md`, *Derived state is computed, never restated
// beside its source*) ----------

/** Any run of digits, as prose spells a figure — `30s`, `10_000`, `120`. */
const FIGURE = /\d[\d_]*/g;

/**
 * The comment hanging above a position, stripped of its JSDoc decoration:
 * position zero is the module header, a statement's own position is the
 * warrant above that statement.
 */
function docAbove(src: ts.SourceFile, pos: number): string {
  return (ts.getLeadingCommentRanges(src.text, pos) ?? [])
    .map((range) => src.text.slice(range.pos, range.end))
    .join("\n")
    .replace(/^\s*\/\*\*?|\*\/\s*$/g, "")
    .replace(/^[ \t]*\*[ \t]?/gm, "")
    .trim();
}

/** The top-level statement declaring a const, by the name it declares. */
function declarationOf(src: ts.SourceFile, name: string): ts.Statement {
  const found = src.statements.find(
    (stmt) =>
      ts.isVariableStatement(stmt) &&
      stmt.declarationList.declarations.some(
        (decl) => ts.isIdentifier(decl.name) && decl.name.text === name,
      ),
  );
  if (!found)
    throw new Error(
      `${relPath(REPO_ROOT, src.fileName)} declares no ${name}; the wait ` +
        `ceiling's warrant cannot be read`,
    );
  return found;
}

/** A passage's first sentence, whitespace folded to one line. */
const leadSentence = (prose: string): string => {
  const folded = prose.replace(/\s+/g, " ").trim();
  return /^[\s\S]*?\.(?:\s|$)/.exec(folded)?.[0].trim() ?? folded;
};

/**
 * Which lanes a passage names as lanes — `integration lane`, `default-lane`,
 * and the spec's own "default test lane". Off {@link LANES} rather than a
 * list here, so a lane added to the config is a lane this reads.
 */
const lanesNamedIn = (prose: string): Lane[] =>
  LANES.filter((lane) =>
    new RegExp(`\\b${lane}(?:[- ]test)?[- ]lane\\b`, "i").test(prose),
  );

/**
 * Which files in each lane import a module — the real import declarations, so
 * a specifier quoted inside a fixture string is not a caller.
 */
async function lanesImporting(path: string): Promise<Map<Lane, string[]>> {
  const name = basename(path);
  const out = new Map<Lane, string[]>();
  for (const lane of LANES) {
    const rule = await laneRule(lane);
    const importers: string[] = [];
    for (const file of filesUnder(rule)) {
      // A cheap read first: an importer spells the module's own filename in
      // the specifier, so a file without that text cannot be one, and the
      // parse below is paid only by the files that could be.
      if (!readFileSync(file, "utf8").includes(name)) continue;
      const imports = parseScopeless(file).statements.some(
        (stmt) =>
          ts.isImportDeclaration(stmt) &&
          ts.isStringLiteral(stmt.moduleSpecifier) &&
          resolve(dirname(file), stmt.moduleSpecifier.text) === path,
      );
      if (imports) importers.push(relPath(REPO_ROOT, file));
    }
    out.set(lane, importers);
  }
  return out;
}

/**
 * The wait ceiling's warrant against the number it is sized against.
 *
 * The warrant is the only place a reader learns whether `WAIT_TIMEOUT_MS` sits
 * inside the budget a case runs under, so a figure spelled there is the lane's
 * number restated — and it spelled a budget no spawning site had declared for
 * as long as anyone can date, while the one they do declare is
 * `SPAWN_BUDGET_MS`. The stale copy read as authoritative: a ceiling raised
 * past the retired figure would have looked like a defect against a budget
 * that had no such bound.
 *
 * So the warrant carries no figure at all. It names the constant, the
 * constant's own home carries the number, and the relation between the two is
 * the pin below rather than a sentence.
 */
it("the wait ceiling's warrant restates no per-case budget literal", () => {
  const src = parseScopeless(WAIT_HELPER);
  const warrant = docAbove(src, declarationOf(src, "WAIT_TIMEOUT_MS").pos);

  // Non-vacuity, on this verdict's own subject: the warrant was found, and it
  // points at the constant that owns the budget. A warrant that named no
  // owner would clear the refusal below by saying nothing about the budget at
  // all, and the name is read against the wrapper module's own exported
  // numbers, so the pointer resolves rather than merely looking like one.
  expect(warrant.length).toBeGreaterThan(0);
  expect(
    [...harnessBudgets().keys()].filter((name) => warrant.includes(name)),
    "the ceiling's warrant names no budget the wrapper module exports, so " +
      "`states no figure` would be green over a warrant that never sized " +
      "itself against one",
  ).toEqual(["SPAWN_BUDGET_MS"]);

  // Each figure the warrant states of its own, rendered so a red names them
  // all: the per-case budget has one home (`SPAWN_BUDGET_MS`,
  // tests/helpers/subprocess.ts), and a second copy here goes stale the moment
  // that one moves, while still reading as the warrant for this ceiling.
  expectNoFindings(
    (warrant.match(FIGURE) ?? []).map((figure) => `states the figure ${figure}`),
  );

  // Sensitivity: the needle over the sentence this warrant retired, which is
  // the shape it exists to catch.
  expect(
    "well inside the 30s per-case budget the lane's spawning sites declare".match(
      FIGURE,
    ),
  ).toEqual(["30"]);
});

/**
 * That ceiling against the ceilings its callers actually run under, as a
 * relation rather than a sentence.
 *
 * "Inside the budget" is what the warrant claims and what the callers lean
 * on: a wait that outlives its case's ceiling reds as the runner's timeout,
 * which names no awaited thing, instead of as the wait's own refusal. One
 * number moving is all it takes, and neither constant's file can see the
 * other's — so the claim is checked here, where both are in scope.
 *
 * Against the **smallest** ceiling a waiting site runs under, in either lane,
 * rather than against a constant named by hand. The number named here was
 * `SPAWN_BUDGET_MS`, which no waiting case in the integration lane ran under:
 * those cases carried bare per-case literals a quarter its size, so the
 * relation held to 119_999 while a ceiling raised past 30_000 would have
 * reddened as the runner's timeout in the lane that runs them.
 *
 * Cases and hooks alike, which the title's "case" is the common half of:
 * vitest resolves a hook's ceiling from its own arm, and a wait in a
 * `beforeEach` blows exactly the same way.
 */
it("the wait ceiling refuses before the smallest per-case ceiling any waiting case runs under", async () => {
  // The ceiling as the scan derives it off the wait's own module and as this
  // file imports it are the same number, so the relation below is over the
  // constant the callers run — and the derivation resolved an exported wait
  // at all, rather than reporting a module it failed to read.
  const ceiling = waitCeiling();
  expect(ceiling.ms).toBe(WAIT_TIMEOUT_MS);
  expect(ceiling.entry.length).toBeGreaterThan(0);

  const byLane = new Map<Lane, Scan<WaitingSite>>();
  for (const lane of LANES) byLane.set(lane, await scanWaits({ lane }));

  // Vacuity: both lanes were reached and both hold waiting sites, so the
  // relation below is read over cases rather than over an empty set
  // (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  expect([...byLane.keys()]).toEqual([...LANES]);
  for (const [lane, scan] of byLane) {
    expect(
      scan.scanned.length,
      `${lane} lane: no site runs the wait at its own ceiling`,
    ).toBeGreaterThan(0);
  }

  // A finding here runs the wait under a ceiling nothing declared — the
  // runner's own default, which this scan does not hold — so the minimum
  // below would be read over whichever cases happened to declare one. The
  // remedy is the file-scope declaration the budget verdicts above ask for.
  expectNoFindings(
    [...byLane].flatMap(([lane, scan]) =>
      scan.findings.map((s) => formatWaitingSite(lane, s)),
    ),
  );

  // And the relation, over the tightest ceiling either lane runs a wait
  // under: a null here is a scan that priced nothing, which reds on the same
  // assertion rather than passing it by.
  const tightest = tightestWait(
    [...byLane.values()].flatMap((scan) => [...scan.scanned]),
  );
  expect(
    tightest === null ? 0 : tightest.ceiling.ms,
    tightest === null
      ? "no waiting site carries a ceiling this scan could price"
      : `the tightest is ${formatSpawnSite(tightest)} under ${tightest.ceiling.spelled}`,
  ).toBeGreaterThan(ceiling.ms);
});

/**
 * That relation's own subject, over a fixture written to be caught: the pin
 * above reads one number off the live tree, so a scan that stopped finding
 * waiting sites, mispriced them, or lost the tightest would read exactly like
 * two lanes in order.
 *
 * The fixture prices the resolution order and both edges of the subject — a
 * registrar's own literal over its file's declaration, a hook resolved from
 * the hook arm, a wait behind a local wrapper, a wait handed a ceiling of its
 * own (not this relation's business), a case that touches the wait module
 * without waiting (not a site), and a file that declares nothing (a finding,
 * because the runner's default is a number this scan does not hold).
 */
it("the spawn-budget scan reports the smallest per-case ceiling a waiting case runs under", async () => {
  const DECLARES = [
    `import { SPAWN_BUDGET_MS } from "../helpers/subprocess.ts";`,
    `import { fileWithContent, waitFor } from "../helpers/waitFor.ts";`,
    ``,
    `vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });`,
    ``,
    `const hold = (path: string) =>`,
    `  waitFor("a claim, behind a wrapper", () => fileWithContent(path));`,
    ``,
    `beforeEach(async () => {`,
    `  await waitFor("the fixture's claim", () => fileWithContent("/tmp/claim"));`,
    `});`,
    ``,
    `it("waits under the budget its file declares", async () => {`,
    `  await waitFor("the claim", () => fileWithContent("/tmp/claim"));`,
    `});`,
    ``,
    `it("waits under a ceiling of its own", async () => {`,
    `  await waitFor("the claim", () => fileWithContent("/tmp/claim"));`,
    `}, 9_000);`,
    ``,
    `it("hands the wait a ceiling of its own", async () => {`,
    `  await waitFor("the claim", () => fileWithContent("/tmp/claim"), {`,
    `    timeoutMs: 100,`,
    `  });`,
    `}, 1_000);`,
    ``,
    `it("waits through a local wrapper", async () => {`,
    `  await hold("/tmp/claim");`,
    `}, 7_000);`,
    ``,
    `it("reads the wait module without waiting", () => {`,
    `  expect(fileWithContent("/tmp/claim")).toBe(undefined);`,
    `}, 1_000);`,
    ``,
  ].join("\n");

  const INHERITS = [
    `import { fileWithContent, waitFor } from "../helpers/waitFor.ts";`,
    ``,
    `it("waits under whatever the runner defaults to", async () => {`,
    `  await waitFor("the claim", () => fileWithContent("/tmp/claim"));`,
    `});`,
    ``,
  ].join("\n");

  const dir = await mkTempDir("flume-wait-ceiling-");
  try {
    await writeFile(join(dir, "declares.test.ts"), DECLARES, "utf8");
    await writeFile(join(dir, "inherits.test.ts"), INHERITS, "utf8");
    const scan = await scanWaits({ lane: "default", dir });

    // The whole judged set, so the two shapes that must *not* be sites — the
    // wait handed its own ceiling, and the case that only reads the module —
    // are pinned by their absence from a list rather than by a filter that
    // could match nothing.
    expect(
      scan.scanned.map((s) => [
        s.kind,
        s.title,
        s.waitedVia.name,
        s.ceiling === null
          ? null
          : [s.ceiling.spelled, s.ceiling.ms, s.ceiling.from],
      ]),
    ).toEqual([
      // The hook, resolved from the `hookTimeout` arm rather than the case
      // one, and titled by where a reader finds it.
      [
        "hook",
        expect.stringMatching(/^beforeEach at .*declares\.test\.ts:9$/),
        "waitFor",
        ["SPAWN_BUDGET_MS", SPAWN_BUDGET_MS, "file"],
      ],
      [
        "case",
        "waits under the budget its file declares",
        "waitFor",
        ["SPAWN_BUDGET_MS", SPAWN_BUDGET_MS, "file"],
      ],
      // The registrar's own literal, which vitest resolves over the file's
      // declaration however correct that declaration is.
      [
        "case",
        "waits under a ceiling of its own",
        "waitFor",
        ["9_000", 9_000, "registrar"],
      ],
      [
        "case",
        "waits through a local wrapper",
        "hold",
        ["7_000", 7_000, "registrar"],
      ],
      [
        "case",
        "waits under whatever the runner defaults to",
        "waitFor",
        null,
      ],
    ]);

    // The finding, through the formatter the live verdict renders through:
    // that verdict is green over an empty set by design, so up to this point
    // the formatter has named no waiting site at all.
    expect(scan.findings.map((s) => formatWaitingSite("default", s))).toEqual([
      expect.stringMatching(
        /^default lane — .*inherits\.test\.ts:3 case "waits under whatever the runner defaults to" waits via `waitFor` declared at .*inherits\.test\.ts:1 under no ceiling this scan can read$/,
      ),
    ]);

    // And the number the relation is read at: the smallest of the priced
    // ceilings, which is neither the first site walked nor the file's budget.
    const tightest = tightestWait(scan.scanned);
    expect(tightest?.title).toBe("waits through a local wrapper");
    expect(tightest?.ceiling.ms).toBe(7_000);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The helper's header against the lanes that actually call it.
 *
 * A header opening with the lane a helper was born in is read by every caller
 * outside that lane as a ceiling measured for somebody else's run, and the
 * default lane's CLI suites call this one. The claim is decidable: the opening
 * sentence says what the module is, so a lane named there and a caller in
 * another lane cannot both be right.
 *
 * The lead is the bound. A lane named further down the header is describing
 * where the helper came from or which lane its cover runs in — history, not
 * scope — which is why the second half reads the whole header for *presence*
 * rather than absence: every lane that calls it is named somewhere.
 */
it("the wait helper's header does not scope it to the integration lane alone", async () => {
  const header = docAbove(parseScopeless(WAIT_HELPER), 0);
  const importers = await lanesImporting(WAIT_HELPER);

  // Non-vacuity: the header was found, and both lanes really do call the
  // helper. A scope claim is wrong only because a caller outside the named
  // lane exists, so an empty lane here would clear the verdict below without
  // judging anything.
  expect(header.length).toBeGreaterThan(0);
  for (const lane of LANES) {
    expect(
      (importers.get(lane) ?? []).length,
      `${lane} lane: no file imports the wait helper`,
    ).toBeGreaterThan(0);
  }
  const served = LANES.filter((lane) => (importers.get(lane) ?? []).length > 0);

  // A finding here is a lane the opening sentence claims the helper for while
  // another importing lane goes unnamed: a caller outside the named lane reads
  // the ceiling below as sized for a run it is not in.
  const lead = lanesNamedIn(leadSentence(header));
  expectNoFindings(
    lead.length === served.length
      ? []
      : lead.map(
          (lane) =>
            `the opening sentence claims the ${lane} lane, of the ` +
            `${served.join(" and ")} lanes that import the helper`,
        ),
  );

  // And a finding here is a calling lane the header never names anywhere: a
  // header that states the lanes it serves is what keeps the ceiling's warrant
  // readable from either one.
  expectNoFindings(
    served
      .filter((lane) => !lanesNamedIn(header).includes(lane))
      .map((lane) => `the header never names the ${lane} lane, which calls it`),
  );

  // Sensitivity: the lead this header retired, read the same way — the scope
  // claim is green over an empty set by design, so a needle that stopped
  // matching would read exactly like a header in order.
  expect(
    lanesNamedIn(
      leadSentence(
        "The integration lane's one sync point between spawning a process " +
          "and asserting on something that process does. A fixed sleep " +
          "guesses how long the spawn takes.",
      ),
    ),
  ).toEqual(["integration"]);
});
