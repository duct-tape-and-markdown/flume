/**
 * The harness package's runner (`spec/harness.md`, *The runner interface*),
 * driven end to end: a real vitest project in a temp repo, the real
 * reporter's JSON, the real reader. Nothing here hand-authors a report —
 * a runner tested against a fixture written by the tester's hand pins the
 * tester's idea of vitest's output, not vitest's
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * The fixture is one source file and one test file, arranged so the base
 * commit and the working tree disagree about the source while the working
 * tree's test file carries a name the base's never did. That single
 * disagreement is what makes `runAtBase`'s two claims separable: the base's
 * bytes decided the failure, and the merged bytes decided which tests ran.
 *
 * A second fixture repeats that span beneath one test file both commits hold
 * identically and both run red. Nothing in the span touches it, so the
 * overlay `runAtBase` lays over the base checkout is the base's own bytes —
 * the premise the judge's `base-red` ruling rests on, and the one arm the
 * first fixture's all-green cases cannot reach.
 *
 * Both fixtures drive the judge (`harness/judge.ts`) over this runner,
 * end to end. The two sides of the runner interface are pinned apart
 * elsewhere — `harnessJudge.test.ts` rules over a stand-in runner, the cases
 * above read vitest's own reporter — and a seam whose halves are only ever
 * checked alone ships a one-sided change green. Here the judge's ruling is
 * decided by reports vitest actually wrote.
 *
 * `node_modules` reaches the fixture and the base checkout by symlink, never
 * by install — the fixture never runs one, which is the condition
 * `.claude/rules/platform-facts.md`, *pnpm deletes a symlinked
 * `node_modules` on install*, bounds.
 */

import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { harnessChain } from "../harness/chain.ts";
import {
  judgeNamedLines,
  resolveVitest,
  scriptRunner,
  vitestRunner,
  type Lane,
  type RunResult,
  type Runner,
  type RunnerContext,
  type ScriptReader,
  type ScriptReport,
  type ScriptVerdicts,
  type VitestInvocation,
} from "../harness/index.ts";
import { captureRun } from "../harness/toolRun.ts";
import { buildFlumeApi, type FlumeApi } from "../src/flumeApi.ts";
import { escapesRoot, worktreesBase } from "../src/paths.ts";
import { withGateCheckouts } from "../src/worktrees.ts";

import { filesUnder, relPath } from "./helpers/repoProgram.ts";
import { stubRunner } from "./helpers/stubRunner.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { SPAWN_BUDGET_MS, exec, gitOutSync } from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

const git = (repo: string, args: string[]): string =>
  gitOutSync(repo, args).trim();

const put = async (repo: string, rel: string, body: string): Promise<void> => {
  await mkdir(dirname(join(repo, rel)), { recursive: true });
  await writeFile(join(repo, rel), body);
};

/**
 * The lockfile a fixture repository commits beside its manifest.
 *
 * A declaration naming no `setup` reduces to the engine's lockfile-aware
 * installer at every provisioned tree's root, and a chain load over a tree
 * that installer cannot read is refused (`installPlan`,
 * `src/setupWorktree.ts`) — so a fixture standing for a consumer whose chain
 * loads commits one. Nothing runs it here: every case substitutes the
 * installer on the api it hands the factory.
 */
const LOCKFILE = { name: "pnpm-lock.yaml", body: "lockfileVersion: '9.0'\n" };

/** `node_modules` for a tree that has none of its own. */
const link = async (tree: string): Promise<void> => {
  await symlink(join(REPO_ROOT, "node_modules"), join(tree, "node_modules"), "dir");
};

/**
 * A vitest project of its own: one test file, no git, `node_modules` by
 * symlink. The two cases that turn on what the *process* did around a report
 * each need a suite nothing else reads its counts off, so neither is a file
 * added to a span fixture.
 */
const soloProject = async (slug: string, body: string): Promise<string> => {
  const dir = await mkTempDir(`flume-harness-runner-${slug}-`);
  await put(dir, "package.json", `{ "name": "solo", "private": true, "type": "module" }\n`);
  await put(
    dir,
    "vitest.config.ts",
    `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });\n`,
  );
  await put(dir, "tests/solo.test.ts", body);
  await link(dir);
  return dir;
};

/** The one name the judged file below carries, asserted from both sides. */
const JUDGED = "the lane that runs collects this one";

/**
 * A vitest project whose config collects a different set per mode, holding one
 * file in each of the three states a coverage read tells apart: one the
 * running lane reaches, one the declared scope excludes, and one only the idle
 * lane's own mode collects.
 *
 * Real config, real files, no git: what the coverage read is judged on is
 * vitest's own answer about a project it collected, never a listing written by
 * the tester's hand (`.claude/rules/engineering.md`, *A seam gate reads what
 * the real writer wrote*).
 */
const twoLaneProject = async (slug: string): Promise<string> => {
  const dir = await mkTempDir(`flume-harness-runner-${slug}-`);
  await put(dir, "package.json", `{ "name": "two-lane", "private": true, "type": "module" }\n`);
  await put(
    dir,
    "vitest.config.ts",
    `import { defineConfig } from "vitest/config";
export default defineConfig(({ mode }) => ({
  test:
    mode === "slow"
      ? { include: ["tests/**/*.slow.test.ts"], exclude: ["**/node_modules/**"] }
      : {
          include: ["tests/**/*.test.ts"],
          exclude: ["**/node_modules/**", "**/*.slow.test.ts"],
        },
}));
`,
  );
  const oneCase = (title: string): string =>
    `import { expect, it } from "vitest";\n\nit(${JSON.stringify(title)}, () => {\n  expect(1).toBe(1);\n});\n`;
  await put(dir, "tests/widget.test.ts", oneCase(JUDGED));
  await put(dir, "tests/widget.extra.test.ts", oneCase("the declared scope leaves this one out"));
  await put(dir, "tests/widget.slow.test.ts", oneCase("only the slow lane collects this one"));
  await link(dir);
  return dir;
};

/** The test file as the base commit holds it: one name, and it needs "base". */
const BASE_TEST = `import { describe, expect, it } from "vitest";
import { widget } from "../src/widget.ts";

describe("widget", () => {
  it("carries the base widget", () => {
    expect(widget).toBe("base");
  });
});
`;

/**
 * The test file as the working tree holds it: a name that only passes over
 * the merged source, beside one that passes over either. The second is how
 * a base run proves the merged bytes were laid down at all — the base commit
 * has no test by that name.
 */
const MERGED_TEST = `import { describe, expect, it } from "vitest";
import { widget } from "../src/widget.ts";

describe("widget", () => {
  it("carries the merged widget", () => {
    expect(widget).toBe("merged");
  });
  it("runs wherever it is laid down", () => {
    expect(typeof widget).toBe("string");
  });
});
`;

/**
 * The test file the second fixture adds, held byte-identically by both
 * commits and red in both. Nothing in that span touches it, so what
 * `runAtBase` lays over the base checkout is the base's own bytes and the
 * failure the base reports is the base's own.
 */
const INHERITED_TEST = `import { describe, expect, it } from "vitest";

describe("comment citations", () => {
  it("every backticked page name resolves", () => {
    expect(["docs/absent.md"]).toEqual([]);
  });
});
`;

/**
 * A test file that passes and leaves the process failing anyway: the
 * rejection nobody awaited is what reaches vitest's unhandled-error check, so
 * the run vitest itself refuses is the run its report calls green
 * (`.claude/rules/platform-facts.md`, *vitest's JSON reporter can claim
 * success over a non-zero exit*). The contradiction is the real writer's — a
 * report hand-authored to claim it would pin the tester's idea of one
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const UNHANDLED_TEST = `import { expect, it } from "vitest";

it("passes while a rejection nobody awaited goes unhandled", () => {
  void Promise.reject(new Error("nobody awaited this"));
  expect(1).toBe(1);
});
`;

/**
 * The three things a run can say about a title, in one file: a case this host
 * declines to run, a case nobody wrote a body for, and a case that runs. The
 * first is the form a `laneTests[]` line's test takes — skipped over every
 * host that is not its lane's (`spec/harness.md`, *The judges*) — and
 * vitest's own word for what it did to each is what the reader below is
 * judged on (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 */
const HOST_GATED_TEST = `import { describe, expect, it } from "vitest";

describe("widget", () => {
  it.skipIf(true)("walls a path only the other host refuses", () => {
    expect(process.platform).toBe("a platform nothing is");
  });
  it.todo("a case nobody has written a body for");
  it("runs on whichever host collected it", () => {
    expect(1).toBe(1);
  });
});
`;

/** The gated case's title, the unwritten one's, and the one that runs. */
const GATED = "walls a path only the other host refuses";
const UNWRITTEN = "a case nobody has written a body for";
const EVERYWHERE = "runs on whichever host collected it";

/**
 * A test file that never gets as far as its own case: it imports a module no
 * tree holds, so vitest reports the file and no assertion of it. That is the
 * collection failure the judge's `base-uncollected` ruling turns on, off the
 * real tool rather than a hand-authored report (`.claude/rules/engineering.md`,
 * *A seam gate reads what the real writer wrote*).
 */
const UNCOLLECTED_TEST = `import { expect, it } from "vitest";
import { widget } from "../src/absent.ts";

it("never gets as far as a case of its own", () => {
  expect(widget).toBe("merged");
});
`;

/** The title that file names, which no run of it ever reaches. */
const NEVER_RUN = "never gets as far as a case of its own";

/**
 * A test file that fails the ordinary way: one red assertion, which vitest
 * reports as a failure *and* exits non-zero over. The other side of the same
 * disagreement check — a non-zero exit the report accounts for.
 */
const FAILING_TEST = `import { describe, expect, it } from "vitest";

describe("widget", () => {
  it("fails the ordinary way", () => {
    expect("merged").toBe("base");
  });
});
`;

/**
 * A stand-in for the vitest binary that records the arguments it was spawned
 * with and then spawns the real one with exactly those, stdio inherited so
 * the reporter's own output reaches the capture untouched.
 *
 * What the cases driving it are about is the arguments the runner *appends*
 * to a declared invocation, which no report states. Forwarding rather than
 * answering keeps the report those cases read vitest's own
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*), and keeps every flag they assert on one a real vitest accepted —
 * a run the tool refused would reach the reader with no report at all.
 */
const RECORDER = `import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const [log, command, ...args] = process.argv.slice(2);
appendFileSync(log, JSON.stringify(args) + "\\n");
const run = spawnSync(command, args, { stdio: "inherit" });
process.exit(run.status ?? 1);
`;

/**
 * The one line the swallowing stand-in below leaves on stdout, stated here
 * and interpolated into it, so the premise a case asserts and the script that
 * produces it are one string (`.claude/rules/engineering.md`, *Derived state
 * is computed, never restated beside its source*).
 */
const SWALLOWED_STDOUT = "a plugin printed this instead of the report\n";

/**
 * A stand-in for the vitest binary that forwards to the real one and
 * **swallows its stdout**, printing a line of its own instead — a tool whose
 * report never reaches the stream the runner captures, which is what a
 * reporter writing to a file of its own by default, or a plugin printing over
 * the report, leaves the reader.
 *
 * The real vitest behind it, so the report the reader finds at the told file
 * is one vitest actually wrote (`.claude/rules/engineering.md`, *A seam gate
 * reads what the real writer wrote*). A failing forward replays its stderr,
 * so a run that died says why instead of only reddening the assertion below.
 */
const SWALLOWING = `import { spawnSync } from "node:child_process";

const [command, ...args] = process.argv.slice(2);
const run = spawnSync(command, args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
if (run.status !== 0) process.stderr.write(run.stderr ?? "");
process.stdout.write(${JSON.stringify(SWALLOWED_STDOUT)});
process.exit(run.status ?? 1);
`;

/**
 * The file a recorded spawn told vitest to write its report to. Read off the
 * spawn, never composed: the path is the runner's own — a temp file it takes
 * away again once the run has been read — so a case asserting the arguments
 * asks the recording which file it named.
 */
const toldReport = (args: readonly string[]): string => {
  const flag = args.find((a) => a.startsWith("--outputFile="));
  if (flag === undefined) {
    throw new Error(
      `the recorded spawn named no report file: ${JSON.stringify(args)}`,
    );
  }
  return flag.slice("--outputFile=".length);
};

/**
 * The flags an operation appends for its own reading, in the order the runner
 * appends them and against the file that spawn told vitest to write
 * (`harness/vitestRunner.ts`). Spelled once, because the order is one
 * decision every case pinning an argument list asserts: the JSON reporter and
 * the file it writes, then the second reporter whose only job is to put
 * vitest's account of an unhandled error on a stream.
 */
const readingFlags = (args: readonly string[]): string[] => [
  "--reporter=json",
  `--outputFile=${toldReport(args)}`,
  "--reporter=dot",
];

/** One recording stand-in: what a case declares, and what it observed. */
interface Recording {
  /** The temp directory holding the stand-in and its log. */
  readonly dir: string;
  /** The `invoke` a case declares, over whatever tree an operation runs in. */
  readonly invoke: (cwd: string) => VitestInvocation;
  /**
   * What reaching vitest itself takes, which every recorded spawn opens
   * with — asked of the same resolver the stand-in forwards through, so the
   * assertions below read the appended tail and never re-spell the head. The
   * subcommand is not part of it: each operation names its own, so it is the
   * first word of every tail asserted below.
   */
  readonly reaching: readonly string[];
  /** The arguments each spawn was handed, in spawn order. */
  readonly spawns: () => Promise<string[][]>;
}

const recordingVitest = async (slug: string, tree: string): Promise<Recording> => {
  const dir = await mkTempDir(`flume-harness-runner-${slug}-`);
  const script = join(dir, "recorder.mjs");
  const log = join(dir, "spawns.jsonl");
  await writeFile(script, RECORDER);
  return {
    dir,
    reaching: resolveVitest(tree).args,
    invoke: (cwd: string): VitestInvocation => {
      const real = resolveVitest(cwd);
      return {
        command: process.execPath,
        args: [script, log, real.command, ...real.args],
      };
    },
    spawns: async (): Promise<string[][]> =>
      (existsSync(log) ? await readFile(log, "utf8") : "")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]),
  };
};

/**
 * A declaration a consumer could write, minus the `setup` each case states
 * for itself. Real, because the context a runner factory is called with is
 * reduced from one: a hand-composed context would re-author, by the tester's
 * hand, exactly the reduction this seam exists to carry
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const DECLARATION = {
  specLocus: ["spec/**"],
  fence: { build: ["src/**", "tests/**"] },
  slices: {
    enabled: ["plan-inbox", "plan-derive", "plan-sweep"],
    sweep: { domain: ["src/**"], posturePages: ["docs/**"] },
  },
};

/**
 * A base run happens inside a gate invocation — `namedLinesGate`
 * (`harness/chain.ts`) reaches the runner through `runGate`
 * (`src/gateRun.ts`), which opens the checkout scope `api.git.checkoutAt`
 * plants into and reclaims at.
 * Driving the runner from inside the same scope is what the runtime does, not
 * a seam invented here: outside one there is no boundary to reclaim at and
 * the API refuses.
 *
 * `declaredBase` is the chain's own worktree base when a case states one —
 * the value the dispatcher hands the scope, never the gate. The engine mints
 * no level beneath that base, so the checkout lands at the base itself.
 */
const inGateScope = <T>(
  body: () => Promise<T>,
  declaredBase?: string,
): Promise<T> =>
  withGateCheckouts(
    {
      log: { info: () => {}, warn: () => {}, error: () => {} },
      ...(declaredBase !== undefined
        ? { declaredWorktreesBase: declaredBase }
        : {}),
    },
    body,
  );

/**
 * A real `FlumeApi` over a fixture repo, with one member replaced: neither
 * fixture here commits a lockfile, so the engine's own installer would refuse
 * it. Everything a factory reads — the state root, and the installer it
 * provisions a base checkout with — arrives through this and nowhere else.
 */
const apiOver = (
  repo: string,
  flumeDir: string,
  install: (tree: string) => Promise<void>,
): FlumeApi => ({
  ...buildFlumeApi({ repoRoot: repo, configDir: flumeDir, flumeDir }),
  setupWorktree: install,
});

/**
 * The context a declared runner factory is called with, taken from the real
 * chain factory over a real declaration — so the provisioning a base checkout
 * gets here is the one this consumer's build worktrees get, never one
 * composed beside it.
 */
const contextFrom = (
  over: FlumeApi,
  setup?: { directories: string[]; restore?: string },
): RunnerContext => {
  let seen: RunnerContext | undefined;
  harnessChain({
    api: over,
    declaration: {
      ...DECLARATION,
      runner: (received: RunnerContext) => {
        seen = received;
        // The captured declaration's runner is never driven; the capture is
        // the whole point of this factory.
        return stubRunner;
      },
      ...(setup === undefined ? {} : { setup }),
    },
  });
  if (seen === undefined) {
    throw new Error("the chain factory never called the declared runner factory");
  }
  return seen;
};

describe("the vitest runner", () => {
  let fixture: string;
  let flumeDir: string;
  let baseSha: string;
  /**
   * The span's footprint, asked of git rather than restated: the judge reads
   * it to tell a failing file the span changed from one it inherited, and a
   * hand-listed copy would drift from the commit the fixture actually made
   * (`.claude/rules/engineering.md`, *Derived state is computed, never
   * restated beside its source*).
   */
  let footprint: string[];
  /** The engine surface the factory is handed, and the runner it returns. */
  let api: FlumeApi;
  let ctx: RunnerContext;
  let runner: Runner;

  /**
   * Every path git registers as a worktree of `repo`, the primary aside —
   * asked of the engine's own registry probe through the api the runner was
   * handed, never re-spelled here. The reclamation assertions below are
   * absence verdicts over that probe's own result, so a second decoder beside
   * it would judge membership by a different reading of git's output than the
   * engine acted on (`.claude/rules/engineering.md`, *The fix lands at the
   * mechanism*: detection a sibling surface already performs is shared, never
   * re-derived).
   *
   * `read: false` throws rather than returning an empty set: "the registry
   * could not be read" is not "no checkout is registered", and an absence
   * assertion handed the former would go green over nothing
   * (`.claude/rules/engineering.md`, *Loud or nothing*).
   */
  const checkoutsOf = async (repo: string): Promise<string[]> => {
    const registry = await api.git.readWorktreeRegistry(repo);
    if (!registry.read) {
      throw new Error(`worktree registry unreadable: ${registry.reason}`);
    }
    return [...registry.worktrees.keys()].filter((p) => p !== resolve(repo));
  };

  /** {@link apiOver} bound to this fixture. */
  const apiWithInstaller = (install: (tree: string) => Promise<void>): FlumeApi =>
    apiOver(fixture, flumeDir, install);

  /**
   * One base run through a freshly-declared factory over a declaration with
   * no `setup`, recording every checkout path the API's installer was
   * handed. Both halves of the factory's contract are observable from here:
   * where the checkout landed, and that the run reached a suite at all —
   * which it could only do through what the installer laid down.
   */
  const recordedBaseRun = async (): Promise<{
    checkouts: string[];
    result: RunResult;
  }> => {
    const checkouts: string[] = [];
    const recording = apiWithInstaller(async (tree) => {
      checkouts.push(tree);
      await link(tree);
    });
    const result = await inGateScope(() =>
      vitestRunner()(contextFrom(recording)).runAtBase(
        ["runs wherever it is laid down"],
        ["tests/widget.test.ts"],
        baseSha,
        fixture,
      ),
    );
    return { checkouts, result };
  };

  beforeAll(async () => {
    // Rooted at the spelling git reports (`mkTempDir`): the gate-checkout
    // assertions below compare `worktreesBase(flumeDir)`-composed paths
    // against git's own worktree registry.
    fixture = await mkTempDir("flume-harness-runner-");
    flumeDir = join(fixture, ".flume");
    git(fixture, ["init", "-q"]);
    git(fixture, ["config", "user.email", "t@example.com"]);
    git(fixture, ["config", "user.name", "t"]);
    git(fixture, ["config", "commit.gpgsign", "false"]);

    await put(fixture, "package.json", `{ "name": "fixture", "private": true, "type": "module" }\n`);
    await put(fixture, LOCKFILE.name, LOCKFILE.body);
    await put(fixture, ".gitignore", "node_modules\n");
    await put(
      fixture,
      "vitest.config.ts",
      `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });\n`,
    );
    await put(fixture, "src/widget.ts", `export const widget = "base";\n`);
    await put(fixture, "tests/widget.test.ts", BASE_TEST);
    git(fixture, ["add", "-A"]);
    git(fixture, ["commit", "-q", "-m", "base"]);
    baseSha = git(fixture, ["rev-parse", "HEAD"]);

    await put(fixture, "src/widget.ts", `export const widget = "merged";\n`);
    await put(fixture, "tests/widget.test.ts", MERGED_TEST);
    git(fixture, ["add", "-A"]);
    git(fixture, ["commit", "-q", "-m", "merged"]);

    footprint = git(fixture, ["diff", "--name-only", baseSha, "HEAD"])
      .split("\n")
      .filter(Boolean);

    await link(fixture);

    api = apiWithInstaller(link);
    ctx = contextFrom(api);
    runner = vitestRunner()(ctx);
  });

  afterAll(async () => {
    if (fixture) await rm(fixture, { recursive: true, force: true });
  });

  it("reports, per named line, whether one passing test carried it", async () => {
    const r = await runner.run(
      ["carries the merged widget", "a behavior nobody titled"],
      fixture,
    );

    // Vacuity: the suite the verdict is read off actually ran tests.
    expect(r.passed).toBeGreaterThan(0);
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);

    expect(r.names).toEqual([
      {
        name: "carries the merged widget",
        carried: true,
        skipped: false,
        files: ["tests/widget.test.ts"],
      },
      { name: "a behavior nobody titled", carried: false, skipped: false, files: [] },
    ]);
  });

  it("lays the merged bytes over a detached base checkout and runs the same names there", async () => {
    const r = await inGateScope(() =>
      runner.runAtBase(
        ["carries the merged widget", "runs wherever it is laid down"],
        ["tests/widget.test.ts"],
        baseSha,
        fixture,
      ),
    );

    // Vacuity: the base run collected and executed the file it was given.
    expect(r.passed + r.failed).toBeGreaterThan(0);

    // The merged bytes ran: the base commit's test file has no test by this
    // name, so a passing one there could only have come from the copy.
    expect(r.names[1]).toEqual({
      name: "runs wherever it is laid down",
      carried: true,
      skipped: false,
      files: ["tests/widget.test.ts"],
    });
    // Against the base's own source: everything outside `files` stayed at
    // `baseSha`, so the name the merged source carries is red here.
    expect(r.names[0]).toEqual({
      name: "carries the merged widget",
      carried: false,
      skipped: false,
      files: [],
    });

    expect(r.ok).toBe(false);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]!.file).toBe("tests/widget.test.ts");
    expect(r.failures[0]!.name).toBe("widget carries the merged widget");
    expect(r.failures[0]!.message).toContain("base");

    // The checkout is gone with the gate scope: the engine reclaims it
    // whether the gate ruled or threw, so the worktree base holds no
    // residue of it.
    expect(await checkoutsOf(fixture)).toEqual([]);
  });

  it("reports a base run asked about no named line at all, as the red-suite check makes", async () => {
    // The call the judge makes when a merged suite is red: a file selection
    // and no names, because the question there is the file's verdict at the
    // base rather than any line's. Pinned over the real reporter, since a
    // runner that refused an empty selection of names would fail only on a
    // red suite — the path nothing else here exercises.
    const r = await inGateScope(() =>
      runner.runAtBase([], ["tests/widget.test.ts"], baseSha, fixture),
    );

    // Vacuity: the run collected and executed the file it was given.
    expect(r.passed + r.failed).toBeGreaterThan(0);

    expect(r.names).toEqual([]);
    // And the verdict a base-red ruling is read off: the base's own source
    // decided it, so the merged tree's name is red here.
    expect(r.ok).toBe(false);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]!.file).toBe("tests/widget.test.ts");
  });

  // A scope a consumer could really declare, and one that cannot widen what a
  // base run collects: vitest reads `--exclude` as an addition to its config's
  // own exclusions. The fixture's suite holds no file it names, so the scope
  // narrows nothing here and every verdict below is the suite's own.
  const SCOPE = ["--exclude", "**/*.integration.test.ts"];

  it("the vitest runner passes the consumer's declared scope to every run", async () => {
    const rec = await recordingVitest("declared-scope", fixture);
    try {
      const declared = vitestRunner({ scope: SCOPE, invoke: rec.invoke })(ctx);

      const merged = await declared.run(["carries the merged widget"], fixture);
      const base = await inGateScope(() =>
        declared.runAtBase(
          ["runs wherever it is laid down"],
          ["tests/widget.test.ts"],
          baseSha,
          fixture,
        ),
      );

      // Vacuity, on both halves: each operation reached a real vitest through
      // the stand-in and read a real report off it, so the spawns below are a
      // scope the tool accepted rather than two runs that died on an argument.
      expect(merged.names[0]!.carried).toBe(true);
      expect(base.names[0]!.carried).toBe(true);

      // Every run, not just the first: both operations spawn with the scope
      // the declaration stated, immediately after the flags the runner adds
      // for its own reading.
      const spawns = await rec.spawns();
      expect(spawns).toHaveLength(2);
      for (const args of spawns) {
        const appended = args.slice(rec.reaching.length);
        const expected = ["run", ...readingFlags(appended), ...SCOPE];
        expect(appended.slice(0, expected.length)).toEqual(expected);
      }
    } finally {
      await rm(rec.dir, { recursive: true, force: true });
    }
  });

  it("the vitest runner passes the declared scope beside the judge's files at the base", async () => {
    const rec = await recordingVitest("scope-at-base", fixture);
    try {
      const r = await inGateScope(() =>
        vitestRunner({ scope: SCOPE, invoke: rec.invoke })(ctx).runAtBase(
          ["carries the merged widget"],
          ["tests/widget.test.ts"],
          baseSha,
          fixture,
        ),
      );

      // Vacuity: the base run collected the file it was given and the base's
      // own bytes decided its verdict — the whole claim `runAtBase` makes,
      // unchanged by the scope the declaration added to it.
      expect(r.passed + r.failed).toBeGreaterThan(0);
      expect(r.names[0]!.carried).toBe(false);
      expect(r.failures.map((f) => f.file)).toEqual(["tests/widget.test.ts"]);

      // Beside, in one order and with nothing else: the judge's files still
      // reach vitest, after the declared scope rather than instead of it, so
      // the narrowing lands inside the consumer's suite.
      const spawns = await rec.spawns();
      expect(spawns).toHaveLength(1);
      expect(spawns[0]!.slice(rec.reaching.length)).toEqual([
        "run",
        ...readingFlags(spawns[0]!),
        ...SCOPE,
        "tests/widget.test.ts",
      ]);
    } finally {
      await rm(rec.dir, { recursive: true, force: true });
    }
  });

  it("the vitest runner appends nothing but what reading the run needs to a declared invocation", async () => {
    const rec = await recordingVitest("bare-invocation", fixture);
    try {
      const r = await vitestRunner({ invoke: rec.invoke })(ctx).run(
        ["carries the merged widget"],
        fixture,
      );

      // Vacuity: the stand-in reached the real vitest and its report was the
      // one read, so the argument list below is a run that happened.
      expect(r.names[0]!.carried).toBe(true);

      // A consumer stating no scope gets the invocation it declared plus the
      // flags reading the run needs — nothing that widens or narrows what its
      // vitest config collects.
      const spawns = await rec.spawns();
      expect(spawns).toHaveLength(1);
      const file = toldReport(spawns[0]!);
      expect(spawns[0]).toEqual([...rec.reaching, "run", ...readingFlags(spawns[0]!)]);

      // And the file is the runner's own: absolute, outside the tree the run
      // happened in — a report written beside the consumer's suite is a file
      // it never asked for — and gone again now the run has been read.
      expect(isAbsolute(file)).toBe(true);
      expect(escapesRoot(fixture, file)).toBe(true);
      expect(existsSync(file)).toBe(false);
    } finally {
      await rm(rec.dir, { recursive: true, force: true });
    }
  });

  /**
   * The subcommands the two operations name — a run reaches vitest under
   * `run` and a coverage read under `list` (`harness/vitestRunner.ts`). Both
   * are positionals, which is the whole property below.
   */
  const SUBCOMMANDS = ["run", "list"];

  it("every spawn the vitest runner makes leads its appended reading flags with a subcommand positional", async () => {
    const runs = await recordingVitest("subcommand-first", fixture);
    const project = await twoLaneProject("subcommand-first-lanes");
    const listings = await recordingVitest("subcommand-first-list", project);
    try {
      const declared = vitestRunner({ invoke: runs.invoke })(ctx);
      const merged = await declared.run(["carries the merged widget"], fixture);
      const base = await inGateScope(() =>
        declared.runAtBase(
          ["runs wherever it is laid down"],
          ["tests/widget.test.ts"],
          baseSha,
          fixture,
        ),
      );
      // The read that spawns more than once: a declared scope to lift, and an
      // idle lane to ask about, so the listings below are three rather than
      // the one a bare read takes.
      const coverage = vitestRunner({
        invoke: listings.invoke,
        lanes: [
          { name: "fast", runs: true },
          { name: "slow", runs: false },
        ],
        scope: ["--exclude", "**/*.extra.test.ts"],
      })(ctx).coverage(project);

      // Vacuity, on all three operations: each reached a real vitest through
      // its stand-in and got an answer back, so the argument lists below are
      // spawns the tool accepted rather than ones it refused on an option.
      expect(merged.names[0]!.carried).toBe(true);
      expect(base.passed + base.failed).toBeGreaterThan(0);
      if (coverage.kind !== "known")
        throw new Error(`the listing did not answer: ${coverage.reason}`);
      expect(coverage.uncovered.length).toBeGreaterThan(0);

      // Every spawn the runner made: the two runs, and the three listings.
      const spawns = [
        ...(await runs.spawns()).map((args) => args.slice(runs.reaching.length)),
        ...(await listings.spawns()).map((args) => args.slice(listings.reaching.length)),
      ];
      expect(spawns).toHaveLength(5);
      for (const appended of spawns) {
        // The subcommand leads and the flags reading the spawn needs follow
        // it, so a declared invocation whose binary stops parsing options at
        // its first positional hands them to the tool rather than reading
        // them itself.
        expect(SUBCOMMANDS).toContain(appended[0]);
        expect(appended.findIndex((a) => a.startsWith("-"))).toBeGreaterThan(0);
      }
    } finally {
      await rm(runs.dir, { recursive: true, force: true });
      await rm(listings.dir, { recursive: true, force: true });
      await rm(project, { recursive: true, force: true });
    }
  });

  it("the judge proves a named line over the real vitest runner's merged-tree and base reports", async () => {
    const test = "carries the merged widget";
    const pin = "runs wherever it is laid down";

    const verdict = await inGateScope(() =>
      judgeNamedLines(runner, {
        spans: [
          {
            tests: [test],
            pins: [pin],
            laneTests: [],
            baseSha,
            footprint,
          },
        ],
        cwd: fixture,
      }),
    );

    // Vacuity: the merged-tree suite the ruling is read off ran tests and was
    // green, so "proven" is a verdict over evidence rather than over nothing.
    expect(verdict.passed).toBeGreaterThan(0);
    expect(verdict.failures).toEqual([]);
    expect(verdict.failingFiles).toEqual([]);
    // And the footprint handed over is the span's real one, so the blame
    // fields below are read against evidence rather than an empty list.
    expect(footprint).toEqual(["src/widget.ts", "tests/widget.test.ts"]);
    expect(verdict.ownFailingFiles).toEqual([]);
    expect(verdict.baseFailures).toEqual([]);

    // Both halves of the seam decided this: vitest's merged-tree report
    // carried each line, and vitest's base report — over the base's own
    // source, with the test file laid down — did not carry the `tests[]` one.
    expect(verdict.outcome).toBe("proven");
    expect(verdict.lines).toEqual([
      { line: test, lane: "tests", state: "proven", files: ["tests/widget.test.ts"] },
      { line: pin, lane: "pins", state: "proven", files: ["tests/widget.test.ts"] },
    ]);

    // The base checkout is gone with the gate that drove the ruling, as it
    // is with a bare run.
    expect(await checkoutsOf(fixture)).toEqual([]);
  });

  it("the judge reports green-on-base for a line the real vitest runner already carries at the base", async () => {
    // The fixture's second name passes wherever its file is laid down, so the
    // base run carries it — the shape of a `tests[]` line that pins nothing
    // the change introduced.
    const line = "runs wherever it is laid down";

    const verdict = await inGateScope(() =>
      judgeNamedLines(runner, {
        spans: [
          {
            tests: [line],
            pins: [],
            laneTests: [],
            baseSha,
            footprint,
          },
        ],
        cwd: fixture,
      }),
    );

    // Vacuity: the merged tree was green and carried the line, so the base
    // report is what separated this verdict from `proven`.
    expect(verdict.passed).toBeGreaterThan(0);
    expect(verdict.failures).toEqual([]);

    expect(verdict.outcome).toBe("green-on-base");
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "green-on-base", files: ["tests/widget.test.ts"] },
    ]);
    expect(verdict.message).toContain(line);
    expect(verdict.message).toContain(baseSha.slice(0, 7));
  });

  it("the vitest runner factory places its base checkout under the state root's worktree base", async () => {
    const { checkouts, result } = await recordedBaseRun();

    // Vacuity: a base run happened and reached a checkout at all, so the
    // path below is one the factory actually planted.
    expect(checkouts).toHaveLength(1);
    expect(result.passed).toBeGreaterThan(0);

    // Under the engine's own resolution of the base, agreed with rather than
    // respelled here: an operator may relocate it, and the whole point of
    // taking the API is that the runner plants where the engine says.
    expect(dirname(checkouts[0]!)).toBe(worktreesBase(flumeDir));

    // Nothing of it survives the run; what a killed run would leave sits
    // where the engine's stale-worktree sweep reads.
    expect(existsSync(checkouts[0]!)).toBe(false);
  });

  it("runAtBase takes its base checkout from the engine's api rather than adding a worktree", async () => {
    // A base the runner has no way to compute: not the state root's default,
    // and reachable only through the scope the dispatcher opens. A runner
    // planting its own worktree lands under `worktreesBase(flumeDir)` and
    // never sees this.
    const declaredBase = join(fixture, "engine-placed", "worktrees");

    let standing: string[] = [];
    const result = await inGateScope(async () => {
      const r = await runner.runAtBase(
        ["runs wherever it is laid down"],
        ["tests/widget.test.ts"],
        baseSha,
        fixture,
      );
      // Read while the scope is still open: the run has returned and the
      // checkout is still registered, so the runner removed nothing of its
      // own.
      standing = await checkoutsOf(fixture);
      return r;
    }, declaredBase);

    // Vacuity: the base run reached a suite in that checkout at all, so the
    // path below is one a real run was driven in.
    expect(result.passed).toBeGreaterThan(0);

    expect(standing).toHaveLength(1);
    // Planted where the gate scope said — the chain's declared base, which
    // only `api.git.checkoutAt` resolves.
    expect(dirname(standing[0]!)).toBe(declaredBase);

    // And reclaimed by the engine when the scope closed, not by the runner.
    expect(existsSync(standing[0]!)).toBe(false);
    expect(await checkoutsOf(fixture)).toEqual([]);
  });

  it.runIf(process.platform !== "win32")("the vitest runner provisions a base checkout through the declared setup", async () => {
    const installs: string[] = [];
    const recording = apiWithInstaller(async (tree) => {
      installs.push(tree);
    });
    // A consumer that provisions with its own command rather than with the
    // engine's installer — the shape of every stack whose install the engine
    // reads no lockfile for, and of every install that is not at the repo
    // root.
    const declared = vitestRunner()(
      contextFrom(recording, {
        directories: ["."],
        restore: `ln -s ${join(REPO_ROOT, "node_modules")} node_modules`,
      }),
    );

    const result = await inGateScope(() =>
      declared.runAtBase(
        ["runs wherever it is laid down"],
        ["tests/widget.test.ts"],
        baseSha,
        fixture,
      ),
    );

    // Vacuity: the base run reached a suite at all, which it could only do
    // through the `node_modules` the declared command laid down — the
    // checkout has none of its own.
    expect(result.passed).toBeGreaterThan(0);
    expect(result.names[0]).toEqual({
      name: "runs wherever it is laid down",
      carried: true,
      skipped: false,
      files: ["tests/widget.test.ts"],
    });

    // And the engine's installer never ran: a runner reaching past what it
    // was handed would provision the base one way while this consumer's
    // build worktrees are provisioned another.
    expect(installs).toEqual([]);
  });

  it("a consumer declaring no setup provisions a base checkout with the installer at the root", async () => {
    const { checkouts, result } = await recordedBaseRun();

    // The API's own member ran, once, on the checkout the factory planted —
    // and on its root: the path it was handed sits directly under the
    // worktree base, so nothing narrowed the install to a subdirectory.
    expect(checkouts).toHaveLength(1);
    expect(dirname(checkouts[0]!)).toBe(worktreesBase(flumeDir));

    // And it ran before the tests: the base checkout has no `node_modules`
    // of its own, so a run that collected a suite and carried a name could
    // only have resolved vitest through what this installer laid down. A
    // factory reaching past the API for the engine's default installer would
    // have refused the fixture outright — it commits no lockfile.
    expect(result.passed).toBeGreaterThan(0);
    expect(result.names[0]).toEqual({
      name: "runs wherever it is laid down",
      carried: true,
      skipped: false,
      files: ["tests/widget.test.ts"],
    });
  });

  it("reports its lanes by name and nothing about what they hold", () => {
    const declared: Lane[] = [
      { name: "fast", runs: true },
      { name: "integration", runs: false },
    ];
    expect(vitestRunner({ lanes: declared })(ctx).lanes).toEqual(declared);
    // A name and a flag, and no third key: what a lane covers is the tool's
    // answer, so there is nothing here for a consumer to keep in step with
    // its own vitest config by hand.
    expect(Object.keys(declared[0]!)).toEqual(["name", "runs"]);

    // Unsplit by default: one lane, and it runs — no consumer inherits
    // another's split.
    expect(vitestRunner()(ctx).lanes).toEqual([{ name: "default", runs: true }]);

    // Which lane the judge runs is declared, never guessed.
    expect(() => vitestRunner({ lanes: declared.map((l) => ({ ...l, runs: false })) })).toThrow(
      /exactly one lane must carry `runs`, got 0 of 2/,
    );
    expect(() => vitestRunner({ lanes: declared.map((l) => ({ ...l, runs: true })) })).toThrow(
      /exactly one lane must carry `runs`, got 2 of 2/,
    );
    expect(() => vitestRunner({ lanes: [] })).toThrow(/no lanes/);
  });

  it("a running lane's coverage is read from the tool for the declared scope", async () => {
    const dir = await twoLaneProject("coverage");
    try {
      const declared = vitestRunner({
        lanes: [
          { name: "fast", runs: true },
          { name: "slow", runs: false },
        ],
        scope: ["--exclude", "**/*.extra.test.ts"],
      })(ctx);

      // The seam, and the vacuity pin with it: the run the coverage read
      // claims to describe is driven here against the same project, so the
      // file it collected is vitest's own answer rather than the tester's.
      const run = await declared.run([JUDGED], dir);
      expect(run.names[0]!.carried).toBe(true);
      expect(run.names[0]!.files).toEqual(["tests/widget.test.ts"]);

      const coverage = declared.coverage(dir);
      if (coverage.kind !== "known")
        throw new Error(`the listing did not answer: ${coverage.reason}`);

      // Both narrowings, named: the file the declared scope excludes and the
      // file only the idle lane's mode collects. The judged file is absent,
      // because the judge reaches it.
      expect([...coverage.uncovered].sort()).toEqual([
        "tests/widget.extra.test.ts",
        "tests/widget.slow.test.ts",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a listing vitest cannot produce leaves no coverage known rather than an empty set", async () => {
    // A tree the listing cannot be spawned from, and the arm that matters is
    // which answer that produces. An empty `uncovered` would read as "the
    // running lane leaves nothing out", which is the confident wrong answer
    // (`.claude/rules/engineering.md`, *Loud or nothing*).
    //
    // The tree is armed, never left bare: a bare temp root can resolve vitest
    // anyway under the test command, wherever the invoking `.bin` shim
    // exports `NODE_PATH` (`.claude/rules/platform-facts.md`, *A pnpm `.bin`
    // shim can resolve its own tool from every tree*) — and there the
    // case reads a real listing over the repo's vitest and never produces the
    // tree its title names. So the arming is structural: a `vitest` manifest
    // exporting its entry point and not its own manifest refuses the subpath
    // `resolveVitest` asks for, and it refuses it at the nearest
    // `node_modules` the walk reads, ahead of every `NODE_PATH` entry
    // whatever the invoking shim put there.
    const dir = await mkTempDir("flume-harness-runner-unlistable-");
    try {
      const planted = join(dir, "node_modules", "vitest", "package.json");
      await put(
        dir,
        "node_modules/vitest/package.json",
        `{ "name": "vitest", "version": "0.0.0", "exports": { ".": "./dist/index.js" } }\n`,
      );

      // Vacuity, and the arming with it: the real resolution refuses this
      // tree, and refuses it over the manifest planted above rather than for
      // an absence a host with no hoisted store would have produced anyway.
      // So the answer below is the catch arm, not a listing that came back
      // empty.
      expect(() => resolveVitest(dir)).toThrow(/vitest does not resolve/);
      expect(() => resolveVitest(dir)).toThrow(planted);

      const coverage = vitestRunner()(ctx).coverage(dir);
      expect(coverage.kind).toBe("unknown");
      if (coverage.kind !== "unknown") throw new Error("the listing answered");
      expect(coverage.reason).toContain("vitest does not resolve");
      expect(coverage.reason).toContain(planted);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("resolveVitest reaches the entry point the resolved vitest manifest's bin names", async () => {
    // The install states where its own entry point is, so the resolution
    // reads it there rather than spelling the filename the current release
    // happens to use (`.claude/rules/engineering.md`, *Derived state is
    // computed, never restated beside its source*). The planted manifest
    // names a different file, which is the whole separation: a resolution
    // composing a filename cannot reach it.
    const dir = await mkTempDir("flume-harness-runner-named-entry-");
    try {
      await put(
        dir,
        "node_modules/vitest/package.json",
        `{ "name": "vitest", "version": "0.0.0", "bin": { "vitest": "./elsewhere.mjs" } }\n`,
      );
      const named = join(dir, "node_modules", "vitest", "elsewhere.mjs");
      await put(dir, "node_modules/vitest/elsewhere.mjs", "// the entry point\n");

      // Vacuity, and the arming with it: nothing stands where a composed
      // filename would point, so the answer below cannot be one the manifest
      // happened to agree with — it is the file the manifest named.
      expect(existsSync(join(dir, "node_modules", "vitest", "vitest.mjs"))).toBe(false);
      expect(resolveVitest(dir)).toEqual({ command: process.execPath, args: [named] });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a vitest manifest naming no bin entry refuses rather than composing an entry point", async () => {
    // The refusal is about the manifest, not about a missing file: falling
    // back to a composed path at the one moment the install declines to name
    // its entry point is a guess at a layout, spawned
    // (`.claude/rules/engineering.md`, *Loud or nothing*).
    const dir = await mkTempDir("flume-harness-runner-unnamed-entry-");
    try {
      const planted = join(dir, "node_modules", "vitest", "package.json");
      await put(
        dir,
        "node_modules/vitest/package.json",
        `{ "name": "vitest", "version": "0.0.0" }\n`,
      );
      // Present on purpose: with the file a composed filename would find
      // standing there, a resolution that composes one answers instead of
      // refusing, so the refusal below is the manifest's silence and not an
      // absent file either resolution would have reported.
      await put(dir, "node_modules/vitest/vitest.mjs", "// what a guess would find\n");

      expect(() => resolveVitest(dir)).toThrow(/names no "vitest" entry point/);
      expect(() => resolveVitest(dir)).toThrow(planted);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses a base run it cannot judge: no files to lay down, or a file absent from the tree", async () => {
    // Both refusals are raised outside any gate scope, which is only
    // reachable because they precede the checkout: a selection that cannot
    // be laid down is refused before a `git worktree add` is spent to reach
    // the same error.
    await expect(runner.runAtBase(["x"], [], baseSha, fixture)).rejects.toThrow(
      /no files to lay over the base/,
    );
    await expect(
      runner.runAtBase(["x"], ["tests/absent.test.ts"], baseSha, fixture),
    ).rejects.toThrow(/tests\/absent\.test\.ts is not in the tree/);
  });

  it("baseTree refuses a selected file that lands outside the base checkout", async () => {
    // A sibling of the fixture under the same temp root, so the selection
    // below is an ordinary run-relative path that happens to climb out of the
    // tree — the shape a runner's own prefix test reads as inside, since the
    // climb is interior rather than leading.
    const outside = await mkTempDir("flume-harness-runner-outside-");
    try {
      await put(outside, "widget.test.ts", MERGED_TEST);
      const selection = `tests/../../${basename(outside)}/widget.test.ts`;

      // Vacuity: the file the selection names is really there, so the refusal
      // below is the escape and not the absence the case above pins.
      expect(existsSync(resolve(fixture, selection))).toBe(true);

      // Refused before the checkout, which is what makes this reachable
      // outside a gate scope — and refused for the lay-down too: copying it
      // would have written `widget.test.ts` into the checkout's parent, which
      // is the engine's worktree base.
      await expect(
        runner.runAtBase(["x"], [selection], baseSha, fixture),
      ).rejects.toThrow(/resolves outside the tree at/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("the vitest runner reports a line carried only by a skipped test as skipped rather than uncarried", async () => {
    const solo = await soloProject("host-gated", HOST_GATED_TEST);
    try {
      const r = await runner.run(
        [GATED, UNWRITTEN, EVERYWHERE, "a behavior nobody titled"],
        solo,
      );

      // Vacuity: the run collected this suite and passed the case that runs
      // everywhere, so the silence around the gated one is vitest declining a
      // case rather than a suite that never ran. And nothing failed — a
      // host-gated case is skipped here, never red.
      expect(r.ok).toBe(true);
      expect(r.passed).toBe(1);
      expect(r.failures).toEqual([]);

      // The gated case is a carrier the judge can rule on, distinct from the
      // title nothing carries at all — and distinct from the todo case, which
      // is a case nobody wrote rather than one this host will not run.
      expect(r.names).toEqual([
        { name: GATED, carried: false, skipped: true, files: [] },
        { name: UNWRITTEN, carried: false, skipped: false, files: [] },
        {
          name: EVERYWHERE,
          carried: true,
          skipped: false,
          files: ["tests/solo.test.ts"],
        },
        { name: "a behavior nobody titled", carried: false, skipped: false, files: [] },
      ]);
    } finally {
      await rm(solo, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("the vitest runner reads its report from the file it told vitest to write", async () => {
    const dir = await mkTempDir("flume-harness-runner-swallowed-");
    try {
      const script = join(dir, "swallow.mjs");
      await writeFile(script, SWALLOWING);
      const invoke = (cwd: string): VitestInvocation => {
        const real = resolveVitest(cwd);
        return { command: process.execPath, args: [script, real.command, ...real.args] };
      };

      // The premise, through the same stand-in the run below goes through and
      // with the reporter flag the pre-fix runner passed alone: everything
      // vitest printed is swallowed, so the stream the runner captures holds
      // the stand-in's own line and no report at all.
      const probe = invoke(fixture);
      const captured = await captureRun(
        probe.command,
        // The subcommand is the operation's, not the invocation's, so a probe
        // spawning the invocation itself names it the way the runner does —
        // without it vitest watches instead of running.
        [...probe.args, "run", "--reporter=json"],
        fixture,
      );
      expect(captured.status).toBe(0);
      expect(captured.stdout).toBe(SWALLOWED_STDOUT);

      const r = await vitestRunner({ invoke })(ctx).run(
        ["carries the merged widget"],
        fixture,
      );

      // So the only copy of the report left was the one at the file the
      // runner named, and the facts below came out of it: the line carried,
      // the counts populated, nothing failed.
      expect(r.names[0]!.carried).toBe(true);
      expect(r.names[0]!.files).toEqual(["tests/widget.test.ts"]);
      expect(r.passed).toBeGreaterThan(0);
      expect(r.ok).toBe(true);
      expect(r.failures).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("refuses a run that produced no report rather than reading one as empty", async () => {
    const silent = vitestRunner({
      invoke: () => ({ command: process.execPath, args: ["-e", ""] }),
    })(ctx);
    await expect(silent.run(["anything"], fixture)).rejects.toThrow(/wrote no JSON report/);
  }, SPAWN_BUDGET_MS);

  it("a vitest run that produced no report refuses naming what its child wrote to stderr", async () => {
    // The shape a tool that never reached its report leaves behind: an
    // explanation on stderr, nothing at all on stdout, a non-zero exit. The
    // report is not there, so the child's own words are the whole account of
    // why — and the tree the refusal names is reclaimed with the gate the run
    // was driven inside, so nobody can go back and read them.
    const explaining = vitestRunner({
      invoke: () => ({
        command: process.execPath,
        // No `--`: the first argument every operation appends is its own
        // subcommand, so node stops reading options at it and the reading
        // flags behind it reach the script as argv — pinned above.
        args: [
          "-e",
          "process.stderr.write('No test files found, exiting with code 1'); process.exit(1)",
        ],
      }),
    })(ctx);

    const refusal = await explaining.run(["anything"], fixture).then(
      () => undefined,
      (err: unknown) => err as Error,
    );

    expect(refusal).toBeInstanceOf(Error);
    expect(refusal!.message).toContain("wrote no JSON report");
    expect(refusal!.message).toContain("No test files found, exiting with code 1");
  }, SPAWN_BUDGET_MS);

  it("a report that collected no test file is refused rather than read as a red with no failures", async () => {
    // The premise, off the real writer: a run whose filter matches no file
    // still writes the report it was told to, and that report names no file
    // at all. A vitest that stops writing one here reds the premise, and the
    // refusal it then meets is the no-report arm pinned above.
    const filter = "no-test-file-is-named-this";
    const premiseReport = join(fixture, "premise.json");
    const invocation = resolveVitest(fixture);
    try {
      await captureRun(
        invocation.command,
        [...invocation.args, "run", filter, "--reporter=json", `--outputFile=${premiseReport}`],
        fixture,
      );
      const written = JSON.parse(await readFile(premiseReport, "utf8")) as {
        testResults: unknown[];
      };
      expect(written.testResults).toEqual([]);
    } finally {
      await rm(premiseReport, { force: true });
    }

    const narrowedToNothing = vitestRunner({ scope: [filter] })(ctx);
    await expect(narrowedToNothing.run(["anything"], fixture)).rejects.toThrow(
      /collected no test file/,
    );
  }, SPAWN_BUDGET_MS);

  it("a report claiming success over a non-zero exit is still refused", async () => {
    // The report is computed from the files that reported; the status is the
    // whole process's. Here they disagree, and reading the report alone would
    // hand a judge a green suite over a run that failed.
    const solo = await soloProject("unhandled", UNHANDLED_TEST);
    try {
      const refusal = await runner
        .run(["passes while a rejection nobody awaited goes unhandled"], solo)
        .then(
          () => undefined,
          (err: unknown) => err as Error,
        );

      // The arm that fired, read off the refusal rather than assumed: the
      // status vitest left, the tree it ran in, and the claim the report it
      // was told to write made — not a missing report, the other way this
      // reader throws. The claim is stated rather than quoted, the told file
      // being taken away with the run it reported on.
      expect(refusal).toBeInstanceOf(Error);
      expect(refusal!.message).toContain("but exited 1");
      expect(refusal!.message).toContain(solo);
      expect(refusal!.message).toContain("claims success: 1 passed, 0 failed");
    } finally {
      await rm(solo, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("a report-over-exit disagreement's refusal names the unhandled error vitest reported", async () => {
    const solo = await soloProject("unhandled-named", UNHANDLED_TEST);
    try {
      // The premise, off the real writer through the spawn the reading flags
      // used to make: the JSON reporter alone, writing its report to a told
      // file. The report it writes claims success over a non-zero exit —
      // this is the arm, not a run where nothing went wrong — and its
      // account of what vitest refused over is in no field of that report
      // and on neither stream, so a refusal quoting that run could name a
      // disagreement and nothing else. A vitest that starts printing the
      // block under this reporter alone reds here, which is the signal the
      // second reporter the runner appends has stopped being load-bearing.
      const premiseReport = join(solo, "premise.json");
      const invocation = resolveVitest(solo);
      const premise = await captureRun(
        invocation.command,
        [...invocation.args, "run", "--reporter=json", `--outputFile=${premiseReport}`],
        solo,
      );
      expect(premise.status).not.toBe(0);
      const written = JSON.parse(await readFile(premiseReport, "utf8")) as {
        success: boolean;
      };
      expect(written.success).toBe(true);
      expect(premise.stdout + premise.stderr).not.toContain("nobody awaited this");

      const refusal = await runner
        .run(["passes while a rejection nobody awaited goes unhandled"], solo)
        .then(
          () => undefined,
          (err: unknown) => err as Error,
        );

      // What the refusal carries beyond the disagreement itself: vitest's own
      // account of the error it refused over, and the file that error
      // originated in — so a build tick reading a reverted span's log has a
      // site to open rather than a green report and a status.
      expect(refusal).toBeInstanceOf(Error);
      expect(refusal!.message).toContain("but exited 1");
      expect(refusal!.message).toContain("nobody awaited this");
      expect(refusal!.message).toContain("tests/solo.test.ts");
    } finally {
      await rm(solo, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("a vitest file that never reached a case reports its failure as uncollected", async () => {
    const solo = await soloProject("uncollected", UNCOLLECTED_TEST);
    try {
      const r = await runner.run([NEVER_RUN], solo);

      // Vacuity: the run reported exactly one failure, over the one file the
      // project holds — so what is read below is that file's own failure and
      // not a count of the asked set.
      expect(r.failures).toHaveLength(1);
      expect(r.failures[0]!.file).toBe("tests/solo.test.ts");
      expect(r.ok).toBe(false);

      // No case to hang it on, and the fact the judge rules on stated beside
      // it: the file never collected, so a base run saying this leaves the
      // lines that file carries unjudged rather than silent
      // (`harness/judge.ts`).
      expect(r.failures[0]!.name).toBeUndefined();
      expect(r.failures[0]!.collected).toBe(false);
      // And what would not load, which is the only account of it the base
      // tree leaves behind.
      expect(r.failures[0]!.message).toContain("absent");

      // The line the file names is uncarried, not skipped: nothing collected
      // it, so there was no case for the run to decline.
      expect(r.names).toEqual([
        { name: NEVER_RUN, carried: false, skipped: false, files: [] },
      ]);
    } finally {
      await rm(solo, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("a vitest run reporting failures over a non-zero exit reads as those failures rather than refusing", async () => {
    const solo = await soloProject("failing", FAILING_TEST);
    try {
      // The premise, off the real writer and through the spawn the runner
      // itself makes: an ordinary red suite exits non-zero, and its report
      // accounts for why. That is the status the reader below was handed.
      const premiseReport = join(solo, "premise.json");
      const invocation = resolveVitest(solo);
      const captured = await captureRun(
        invocation.command,
        [...invocation.args, "run", "--reporter=json", `--outputFile=${premiseReport}`],
        solo,
      );
      expect(captured.status).not.toBe(0);
      const written = JSON.parse(await readFile(premiseReport, "utf8")) as {
        success: boolean;
      };
      expect(written.success).toBe(false);

      const r = await runner.run(["fails the ordinary way"], solo);

      // Vacuity: a failure was read, and it is the one the file states — a
      // reader refusing on the status alone would have thrown instead of
      // reaching any of this.
      expect(r.failures).toHaveLength(1);
      expect(r.failed).toBe(1);
      expect(r.ok).toBe(false);
      expect(r.failures[0]!.file).toBe("tests/solo.test.ts");
      expect(r.failures[0]!.name).toBe("widget fails the ordinary way");
      expect(r.failures[0]!.message).toContain("base");
      expect(r.names).toEqual([
        { name: "fails the ordinary way", carried: false, skipped: false, files: [] },
      ]);
    } finally {
      await rm(solo, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * The validator a consumer declares to `scriptRunner`: one command, run in
 * whatever tree it is pointed at, printing one verdict line per name it was
 * handed.
 *
 * It is a real program rather than a canned string, because the seam under
 * test is exactly the one a fixture would re-author: a reader driven over
 * stdout the tester wrote pins the tester's idea of the encoding, not a
 * validator's (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*). This one decides from the tree it is running in — the
 * checks its `checks/widget.checks` declares, against the source that tree
 * holds — so which tree ran it is observable from the verdicts alone.
 *
 * It answers each name with one of the three verdicts the encoding carries: a
 * declared check whose source matches passes, a declared check whose source
 * does not is red — it ran under the name and failed, so the line carries its
 * file and how it failed — and a name no check declares at all is the
 * uncarried `fail`.
 *
 * It also writes what every run it made saw: the tree it ran in, and the
 * arguments it was handed. And it exits non-zero when any name it was asked
 * about did not come back passing, the way a validator does, which is the
 * status the verdict lines are read in spite of.
 */
const VALIDATOR = `import { appendFileSync, readFileSync } from "node:fs";

const argv = process.argv.slice(1);
const log = argv[1];
const names = argv.slice(2);
appendFileSync(log, JSON.stringify({ cwd: process.cwd(), argv }) + "\\n");

const listed = readFileSync("checks/widget.checks", "utf8").split("\\n").filter(Boolean);
const source = readFileSync("src/widget.ts", "utf8");

// The validator's own output, on the stream the verdict lines share.
console.log("checked " + listed.length + " declared check(s) in " + process.cwd());

let unclean = 0;
for (const name of names) {
  const word = name.split(" ").pop();
  if (!listed.includes(name)) {
    unclean += 1;
    process.stdout.write("flume\\tfail\\t\\t" + name + "\\n");
  } else if (source.includes(word)) {
    process.stdout.write("flume\\tpass\\tchecks/widget.checks\\t" + name + "\\n");
  } else {
    unclean += 1;
    process.stdout.write(
      "flume\\tred\\tchecks/widget.checks\\tthe source does not name " +
        word +
        "\\t" +
        name +
        "\\n",
    );
  }
}
process.exit(unclean === 0 ? 0 : 1);
`;

/**
 * A second validator, deciding exactly what the first one does and reporting
 * it the way most validators already do: one JSON document on stdout, no
 * verdict line anywhere in it.
 *
 * Its clean run omits the `drift` key rather than writing an empty list,
 * which is the shape a declared reader is priced against — the fact "nothing
 * drifted" is carried by the key's absence, so a reader that only looked up
 * names in it would answer nothing at all.
 *
 * A real program, for the reason the line validator above is one: the reader
 * under test is the half of a seam whose other half is a validator's output,
 * and a document written by the tester's hand would re-author it
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const SUMMARY = `import { readFileSync } from "node:fs";

const names = process.argv.slice(2);
const declared = readFileSync("checks/widget.checks", "utf8").split("\\n").filter(Boolean);
const source = readFileSync("src/widget.ts", "utf8");

const drift = names.filter(
  (name) => !declared.includes(name) || !source.includes(name.split(" ").pop()),
);
const report = {
  tree: process.cwd(),
  checks: declared.map((name) => ({ name, file: "checks/widget.checks" })),
};
if (drift.length > 0) report.drift = drift;

process.stdout.write(JSON.stringify(report) + "\\n");
process.exit(drift.length === 0 ? 0 : 1);
`;

/**
 * Another validator, deciding exactly what the line one above does and
 * scoping itself the way most validators already do: it runs every check the
 * tree declares, not only the ones it was handed names for.
 *
 * So a check that fails under none of the requested names is a red the
 * validator met and the entry's lines do not reach, which it reports as the
 * loose line — its file and its failure, under no name. A check that passes
 * under no requested name says nothing: a green is not a report.
 *
 * A real program, for the reason the two above are: a loose line the tester
 * wrote by hand would pin the tester's idea of when a validator emits one
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const SWEEP = `import { readFileSync } from "node:fs";

const asked = process.argv.slice(2);
const listed = readFileSync("checks/widget.checks", "utf8").split("\\n").filter(Boolean);
const source = readFileSync("src/widget.ts", "utf8");

let unclean = 0;
for (const name of listed) {
  const word = name.split(" ").pop();
  if (source.includes(word)) {
    if (asked.includes(name)) {
      process.stdout.write("flume\\tpass\\tchecks/widget.checks\\t" + name + "\\n");
    }
    continue;
  }
  unclean += 1;
  const failure = "the source does not name " + word;
  if (asked.includes(name)) {
    process.stdout.write(
      "flume\\tred\\tchecks/widget.checks\\t" + failure + "\\t" + name + "\\n",
    );
  } else {
    process.stdout.write("flume\\tloose\\tchecks/widget.checks\\t" + failure + "\\n");
  }
}
for (const name of asked) {
  if (!listed.includes(name)) {
    unclean += 1;
    process.stdout.write("flume\\tfail\\t\\t" + name + "\\n");
  }
}
process.exit(unclean === 0 ? 0 : 1);
`;

/**
 * A second validator, committed at the base and changed in the working tree,
 * whose whole verdict is which copy of itself ran. Declared by a path rather
 * than by an absolute one, it is how the tree under judgment's own copy is
 * told from the caller's.
 */
const verdictScript = (verdict: "pass" | "fail"): string =>
  `#!/bin/sh\nfor name in "$@"; do\n  printf 'flume\\t${verdict}\\t${verdict === "pass" ? "checks/widget.checks" : ""}\\t%s\\n' "$name"\ndone\n`;

/** A check the merged tree declares and the base does not, carried by either source. */
const CARRIED = "the source names widget";
/** A check the merged tree declares, carried only where the source says merged. */
const MERGED_ONLY = "the source says merged";
/** A check no tree declares — the shape of a line nothing carried. */
const UNLISTED = "the source says nothing";
/** A check the merged tree declares and no tree's source carries: it runs and fails. */
const DRIFTED = "the source says drifted";
/** How the validator says that check failed, verbatim. */
const DRIFTED_FAILURE = "the source does not name drifted";

describe("the script runner", () => {
  let fixture: string;
  let flumeDir: string;
  let baseSha: string;
  /** Where every run the validator made is recorded, outside the tree it judges. */
  let logPath: string;
  let logDir: string;
  /** The declared command's arguments ahead of the named lines. */
  let args: string[];
  let ctx: RunnerContext;
  let runner: Runner;
  /**
   * The same consumer declaring the validator that checks the whole tree, so
   * a failure under none of the requested names is one a run really met.
   */
  let sweeping: Runner;

  /** One entry per run the validator made, in the order it made them. */
  const runsLogged = async (): Promise<{ cwd: string; argv: string[] }[]> =>
    (await readFile(logPath, "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { cwd: string; argv: string[] });

  const resetLog = async (): Promise<void> => {
    await writeFile(logPath, "");
  };

  /** The base run every case below drives, inside the scope that owns its checkout. */
  const atBase = (names: readonly string[]): Promise<RunResult> =>
    inGateScope(() =>
      runner.runAtBase(names, ["checks/widget.checks"], baseSha, fixture),
    );

  beforeAll(async () => {
    fixture = await mkTempDir("flume-script-runner-");
    logDir = await mkTempDir("flume-script-runner-log-");
    logPath = join(logDir, "runs.jsonl");
    await resetLog();
    flumeDir = join(fixture, ".flume");
    git(fixture, ["init", "-q"]);
    git(fixture, ["config", "user.email", "t@example.com"]);
    git(fixture, ["config", "user.name", "t"]);
    git(fixture, ["config", "commit.gpgsign", "false"]);

    await put(fixture, "package.json", `{ "name": "fixture", "private": true, "type": "module" }\n`);
    await put(fixture, LOCKFILE.name, LOCKFILE.body);
    await put(fixture, "checks/run.mjs", VALIDATOR);
    await put(fixture, "checks/summary.mjs", SUMMARY);
    await put(fixture, "checks/sweep.mjs", SWEEP);
    await put(fixture, "checks/verdict.sh", verdictScript("pass"));
    await chmod(join(fixture, "checks/verdict.sh"), 0o755);
    // The base declares a check nobody asks about: a name carried at the base
    // could then only have come from the merged bytes laid down there.
    await put(fixture, "checks/widget.checks", "the base lists this check\n");
    await put(fixture, "src/widget.ts", `export const widget = "base";\n`);
    git(fixture, ["add", "-A"]);
    git(fixture, ["commit", "-q", "-m", "base"]);
    baseSha = git(fixture, ["rev-parse", "HEAD"]);

    await put(
      fixture,
      "checks/widget.checks",
      `${CARRIED}\n${MERGED_ONLY}\n${DRIFTED}\n`,
    );
    await put(fixture, "checks/verdict.sh", verdictScript("fail"));
    await put(fixture, "src/widget.ts", `export const widget = "merged";\n`);
    git(fixture, ["add", "-A"]);
    git(fixture, ["commit", "-q", "-m", "merged"]);

    args = [join(fixture, "checks", "run.mjs"), logPath];
    // The base checkout this consumer's runs are judged in is provisioned
    // through the api, as every shipped runner's is (`baseTree`,
    // `harness/toolRun.ts`) — the fixture installs nothing, its validator
    // being plain node.
    ctx = contextFrom(apiOver(fixture, flumeDir, async () => {}));
    runner = scriptRunner({ command: process.execPath, args })(ctx);
    sweeping = scriptRunner({
      command: process.execPath,
      args: [join(fixture, "checks", "sweep.mjs")],
    })(ctx);
  });

  afterAll(async () => {
    if (fixture) await rm(fixture, { recursive: true, force: true });
    if (logDir) await rm(logDir, { recursive: true, force: true });
  });

  it("runs its command once per operation in the tree under judgment", async () => {
    await resetLog();

    const merged = await runner.run([CARRIED, MERGED_ONLY], fixture);
    const base = await atBase([CARRIED, MERGED_ONLY]);
    const logged = await runsLogged();

    // Vacuity: both operations reached the command and it answered both names.
    expect(merged.names).toHaveLength(2);
    expect(base.names).toHaveLength(2);

    // Once per operation — not once per name, and not once per file.
    expect(logged).toHaveLength(2);

    // And each in the tree that operation judges: the caller's for `run`, and
    // for `runAtBase` the engine-planted checkout under the state root's
    // worktree base, which the runner never spells itself.
    expect(logged[0]!.cwd).toBe(fixture);
    expect(dirname(logged[1]!.cwd)).toBe(worktreesBase(flumeDir));

    // The verdicts say the same thing the paths do: the base run's checks came
    // from the merged bytes laid over it, and its source came from the base.
    expect(base.names.map((n) => n.carried)).toEqual([true, false]);
    expect(merged.names.map((n) => n.carried)).toEqual([true, true]);
  });

  it("passes the named lines as the command's arguments", async () => {
    await resetLog();
    const names = [CARRIED, MERGED_ONLY, UNLISTED];

    await runner.run(names, fixture);
    await atBase(names);
    const logged = await runsLogged();

    // Vacuity: both runs happened, so both argv below are ones a run was
    // actually driven with.
    expect(logged).toHaveLength(2);

    for (const run of logged) {
      // The declared arguments, then every name verbatim and in order. The
      // same argv in both operations: the tree differs, never the question.
      expect(run.argv).toEqual([...args, ...names]);
    }
  });

  it("an undeclared reader takes one verdict line per name from stdout", async () => {
    // `runner` declares a command and no reader, so what reads this stdout is
    // the default the package ships.
    const r = await runner.run([CARRIED, MERGED_ONLY, UNLISTED], fixture);

    // Vacuity: the verdict set is read off a validator that carried something.
    expect(r.passed).toBe(2);

    // One answer per name, in the order they were asked about — the name, that
    // a passing check carried it, and the file that did. The validator's own
    // output on the same stream is no part of it.
    expect(r.names).toEqual([
      { name: CARRIED, carried: true, skipped: false, files: ["checks/widget.checks"] },
      { name: MERGED_ONLY, carried: true, skipped: false, files: ["checks/widget.checks"] },
      { name: UNLISTED, carried: false, skipped: false, files: [] },
    ]);
  });

  it("a verdict line for a named check that ran and failed reports the run as failed", async () => {
    // The merged tree declares this check and its source does not carry it, so
    // the validator runs the check, fails it, and says so under the name.
    const r = await runner.run([CARRIED, DRIFTED], fixture);

    // Vacuity: both names were answered, and one of them by a passing check,
    // so the verdict below is read off a report that carried something.
    expect(r.names).toHaveLength(2);
    expect(r.passed).toBe(1);

    // A red check is a failure of the run and not a name nothing carried: the
    // judge reads `ok`, takes its suite-failed path (`harness/judge.ts`) and
    // rules there, before any named line is judged.
    expect(r.ok).toBe(false);
    expect(r.failed).toBe(1);
    expect(r.names).toEqual([
      { name: CARRIED, carried: true, skipped: false, files: ["checks/widget.checks"] },
      // Uncarried, and naming no file of its own: the file the failing check
      // lives in rides the failure, which is where the judge reads blame from.
      { name: DRIFTED, carried: false, skipped: false, files: [] },
    ]);
  });

  it("the failed named check's file and failure reach the run result's failures", async () => {
    const r = await runner.run([CARRIED, DRIFTED], fixture);

    // Vacuity: one failure was read — the passing name beside it reported
    // none, so this is the red check's own and not a count of the asked set.
    expect(r.failures).toHaveLength(1);

    // The check's file, the name it ran under, and how the validator said it
    // failed: what the judge blames and quotes, and what a base run lays over
    // the base tree to ask whether the red was already there.
    expect(r.failures[0]).toEqual({
      file: "checks/widget.checks",
      name: DRIFTED,
      collected: true,
      message: DRIFTED_FAILURE,
    });
  });

  it("a verdict line carrying no check reports the name uncarried and leaves the run ok", async () => {
    // No tree declares this check, so the validator reports the absence of a
    // carrier — the other uncarried answer, and the one that is not a failure.
    const r = await runner.run([CARRIED, UNLISTED], fixture);

    // Vacuity: both names were answered, one of them by a passing check.
    expect(r.names).toHaveLength(2);
    expect(r.passed).toBe(1);

    expect(r.names[1]).toEqual({
      name: UNLISTED,
      carried: false,
      skipped: false,
      files: [],
    });
    expect(r.ok).toBe(true);
    expect(r.failed).toBe(0);
    expect(r.failures).toEqual([]);
  });

  it("a verdict line carrying a file and a failure with no name reports the run as failed", async () => {
    // The validator runs every check the tree declares, and this run asks
    // about one of them: the drifted check fails under none of the requested
    // names, which is the red a run's own lines do not reach.
    const r = await sweeping.run([CARRIED], fixture);

    // Vacuity: the name was answered, and by a passing check — so the failure
    // below is one the validator met beside it, not this name's own, and the
    // per-name reconciliation ran over the same report that carried it.
    expect(r.names).toEqual([
      { name: CARRIED, carried: true, skipped: false, files: ["checks/widget.checks"] },
    ]);
    expect(r.passed).toBe(1);

    // A failure of the run, whichever names were asked about: a reader
    // dropping it for answering none would hand the judge a green run over a
    // tree a validator had just reddened.
    expect(r.ok).toBe(false);
    expect(r.failed).toBe(1);
  });

  it("the unnamed failure reaches the run result's failures under no name", async () => {
    const r = await sweeping.run([CARRIED], fixture);

    // Vacuity: one failure was read, and the asked name reported none of its
    // own, so this is the check the validator met outside those lines.
    expect(r.failures).toHaveLength(1);

    // The file it blames and how it failed, with no name on it at all — the
    // shape a failure answering none of the asked names takes, and what the
    // judge's base-red and base-silent rulings read (`harness/judge.ts`).
    // `toStrictEqual` is the assertion that holds the absent name: `toEqual`
    // passes over a `name: undefined` key either way.
    expect(r.failures[0]).toStrictEqual({
      file: "checks/widget.checks",
      collected: true,
      message: DRIFTED_FAILURE,
    });
  });

  it("a loose verdict line reports its failure over a collected file", async () => {
    const r = await sweeping.run([CARRIED], fixture);

    // Vacuity: one failure was read, off the real validator's own loose line
    // — the asked name reported none of its own.
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]!.name).toBeUndefined();

    // A validator reporting what a check found ran that check, so the file
    // reached its cases. Stated here rather than left to the absence of the
    // name above, which is the same spelling a collection failure takes: a
    // base run saying this leaves the line `base-silent`, never blinded
    // (`harness/judge.ts`).
    expect(r.failures[0]!.collected).toBe(true);
  });

  it("an unnamed failure line saying nothing where the failure goes is refused", async () => {
    // Hand-authored, as every refusal case here is: no real validator emits
    // the malformed line a reader's refusal is about. The requested name is
    // answered ahead of it, so the refusal can only be the loose line's.
    const printing = scriptRunner({
      command: process.execPath,
      args: [
        "-e",
        `process.stdout.write(${JSON.stringify(
          `flume\tpass\tchecks/widget.checks\t${CARRIED}\nflume\tloose\tchecks/widget.checks\t\n`,
        )})`,
      ],
    })(ctx);

    // A failure nobody can read is not an account of one, and a line carrying
    // no name has nothing else left to say.
    await expect(printing.run([CARRIED], fixture)).rejects.toThrow(
      /saying nothing where the failure goes/,
    );
  });

  it("a declared reader turns a validator's one JSON document into a verdict per name", async () => {
    /** What the validator's document says, as the reader below reads it. */
    interface Summary {
      readonly tree: string;
      readonly checks: readonly { readonly name: string; readonly file: string }[];
      /** Absent on a clean run — nothing drifted is said by not saying it. */
      readonly drift?: readonly string[];
    }

    /** Every report the reader was handed, in the order the runs happened. */
    const seen: ScriptReport[] = [];
    const read: ScriptReader = (report) => {
      seen.push(report);
      const doc = JSON.parse(report.stdout) as Summary;
      const drifted = new Set(doc.drift ?? []);
      const verdicts: ScriptVerdicts = {
        names: report.names.map((name) => {
          const check = doc.checks.find((c) => c.name === name);
          return check !== undefined && !drifted.has(name)
            ? { name, carried: true, skipped: false, files: [check.file] }
            : { name, carried: false, skipped: false, files: [] };
        }),
        // This document says nothing that is a failure of the run: its `drift`
        // key is the absence of a carrier, not a check that ran and failed, so
        // this reader states no failure and the runner reads `ok` off that.
        failures: [],
      };
      return verdicts;
    };

    const summaryArgs = [join(fixture, "checks", "summary.mjs")];
    const declared = scriptRunner({
      command: process.execPath,
      args: summaryArgs,
      read,
    })(ctx);

    const clean = await declared.run([CARRIED, MERGED_ONLY], fixture);

    // The reader read one document off the run's whole stdout — a real one,
    // written in the tree the run happened in, and carrying no verdict line
    // for the default reader to have taken instead.
    expect(seen).toHaveLength(1);
    expect(seen[0]!.cwd).toBe(fixture);
    const cleanDoc = JSON.parse(seen[0]!.stdout) as Summary;
    expect(cleanDoc.tree).toBe(fixture);
    // The shape this seam is priced against: a clean run states nothing about
    // drift, so the verdict per name comes from the reader, not from a lookup.
    expect("drift" in cleanDoc).toBe(false);

    // And the verdicts are the runner's own: one per name, in the order asked,
    // each carrying the file a base run would lay over the base tree.
    expect(clean.passed).toBe(2);
    expect(clean.names).toEqual([
      { name: CARRIED, carried: true, skipped: false, files: ["checks/widget.checks"] },
      { name: MERGED_ONLY, carried: true, skipped: false, files: ["checks/widget.checks"] },
    ]);

    // What the declaration buys, stated as the price it removes: this same
    // command under the default reader answers nothing, so a consumer without
    // this seam ships a second program that reprints the document as lines.
    await expect(
      scriptRunner({ command: process.execPath, args: summaryArgs })(ctx).run(
        [CARRIED],
        fixture,
      ),
    ).rejects.toThrow(/answered nothing for 1 of 1/);

    // The other arm of the same document: a name the validator drifted on is
    // uncarried, and a run carrying one still reports no failure of its own.
    const drifted = await declared.run([CARRIED, UNLISTED], fixture);
    expect((JSON.parse(seen[1]!.stdout) as Summary).drift).toEqual([UNLISTED]);
    expect(drifted.ok).toBe(true);
    expect(drifted.names).toEqual([
      { name: CARRIED, carried: true, skipped: false, files: ["checks/widget.checks"] },
      { name: UNLISTED, carried: false, skipped: false, files: [] },
    ]);

    // Both operations read through the declared reader, over the tree each one
    // judges: the base checkout's source carries one of these names and not
    // the other, which is the disagreement the line reader reports too.
    const base = await inGateScope(() =>
      declared.runAtBase([CARRIED, MERGED_ONLY], ["checks/widget.checks"], baseSha, fixture),
    );
    expect(seen).toHaveLength(3);
    expect(dirname(seen[2]!.cwd)).toBe(worktreesBase(flumeDir));
    expect(base.names.map((n) => n.carried)).toEqual([true, false]);
  });

  it("a non-zero exit carrying a complete verdict set is not a failure", async () => {
    // The same command the runner drives, driven here for its exit status
    // alone: this validator exits non-zero when a check it ran did not pass,
    // which asking about a name no tree declares makes it do.
    const status = await exec(process.execPath, [...args, UNLISTED], {
      cwd: fixture,
    }).then(
      () => 0,
      (err: NodeJS.ErrnoException) => err.code,
    );
    expect(status).toBe(1);

    const r = await runner.run([UNLISTED], fixture);

    // The lines are the verdict: the run reports what the validator said about
    // the name, and reports no failure of its own over the status.
    expect(r.names).toEqual([{ name: UNLISTED, carried: false, skipped: false, files: [] }]);
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
  });

  it("a declared command asked about no name that exits non-zero reporting nothing is refused", async () => {
    // A tree the validator cannot read its declared checks out of, so the
    // real program dies where it reads them: stdout never reaches even its
    // own output line, and the cause is on stderr alone. The names asked
    // about are the judge's base-red leg's — none — so the per-name
    // reconciliation has no answer set to bound (`harness/judge.ts`).
    const bare = await mkTempDir("flume-script-runner-bare-");
    // The one path in this file that nothing in the fixture printed: the
    // cause here is node's own `ENOENT` text, which spells the path it was
    // handed in the host's separator, so the expectation is built with
    // `join` rather than written as a posix literal (`spec/cli.md`, *win32
    // is a supported host*). Every other `checks/widget.checks` here came
    // off a validator's own stdout and is host-neutral.
    const nodeSpelled = join("checks", "widget.checks");
    try {
      // The premise, off the same command the runner drives: over no name at
      // all it exits non-zero having printed nothing a reader can read.
      const premise = await captureRun(process.execPath, args, bare);
      expect(premise.status).not.toBe(0);
      expect(premise.stdout).toBe("");
      expect(premise.stderr).toContain(nodeSpelled);

      const refusal = await runner.run([], bare).then(
        () => undefined,
        (err: unknown) => err as Error,
      );

      // Unjudgeable rather than green: a report stating nothing cannot stand
      // over a command that did not exit clean.
      expect(refusal).toBeInstanceOf(Error);
      expect(refusal!.message).toContain("exited 1");
      expect(refusal!.message).toContain("no answer, and no failure");
      // Both streams, named: the account of the failure is whatever the child
      // wrote, and the tree it ran in goes with the gate that drove it.
      expect(refusal!.message).toContain("Last stdout:");
      expect(refusal!.message).toContain("Last stderr:");
      expect(refusal!.message).toContain(nodeSpelled);
    } finally {
      await rm(bare, { recursive: true, force: true });
    }
  });

  it("a declared command asked about no name that exits non-zero reporting a loose failure is read as that failure", async () => {
    // The sweeping validator checks what the tree declares rather than what
    // it was handed, so a run asked about no name still meets the drifted
    // check — and exits non-zero having said so.
    const premise = await captureRun(
      process.execPath,
      [join(fixture, "checks", "sweep.mjs")],
      fixture,
    );
    expect(premise.status).not.toBe(0);
    expect(premise.stdout).toContain("\tloose\t");

    const r = await sweeping.run([], fixture);

    // Vacuity: a failure was read, off a run that answered no name at all.
    expect(r.names).toEqual([]);
    expect(r.failures).toHaveLength(1);

    // The report is still the verdict: a non-zero exit stating a failure is
    // read as that failure, never as the silence a dead run leaves.
    expect(r.ok).toBe(false);
    expect(r.failures[0]).toStrictEqual({
      file: "checks/widget.checks",
      collected: true,
      message: DRIFTED_FAILURE,
    });
  });

  it("a declared command asked about no name that exits clean reporting nothing is a green run", async () => {
    await resetLog();

    const r = await runner.run([], fixture);

    // Vacuity: the command ran, over no name, and what it printed carried no
    // verdict line for a reader to have answered one with.
    const logged = await runsLogged();
    expect(logged).toHaveLength(1);
    expect(logged[0]!.argv).toEqual(args);

    // Nothing to say is the green run: a validator asked about no name that
    // found nothing wrong exits clean and prints no verdict.
    expect(r).toEqual({ ok: true, passed: 0, failed: 0, names: [], failures: [] });
  });

  it("refuses stdout that is not one well-formed verdict line per requested name", async () => {
    // Hand-authored output, which a refusal case is entitled to: no real
    // validator produces the malformed stream a reader's refusal is about
    // (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
    // wrote*, on scope).
    const printing = (line: string): Runner =>
      scriptRunner({
        command: process.execPath,
        args: ["-e", `process.stdout.write(${JSON.stringify(line)})`],
      })(ctx);

    // A name with no line of its own is not a name nothing carried.
    await expect(printing("nothing to say\n").run([CARRIED], fixture)).rejects.toThrow(
      /answered nothing for 1 of 1/,
    );
    // A line about something nobody asked about.
    await expect(
      printing(`flume\tpass\tchecks/widget.checks\tsome other check\n`).run(
        [CARRIED],
        fixture,
      ),
    ).rejects.toThrow(/nobody asked about/);
    // One name, two answers.
    await expect(
      printing(
        `flume\tpass\tchecks/widget.checks\t${CARRIED}\nflume\tfail\t\t${CARRIED}\n`,
      ).run([CARRIED], fixture),
    ).rejects.toThrow(/answered "the source names widget" twice/);
    // A verdict the encoding does not spell.
    await expect(
      printing(`flume\tmaybe\t\t${CARRIED}\n`).run([CARRIED], fixture),
    ).rejects.toThrow(/where a verdict line says/);
    // A pass with no file to lay over the base.
    await expect(
      printing(`flume\tpass\t\t${CARRIED}\n`).run([CARRIED], fixture),
    ).rejects.toThrow(/where a run-relative file goes/);
    // A red with no file to blame, and one saying nothing about how the check
    // failed: the judge quotes both, and neither can be guessed.
    await expect(
      printing(`flume\tred\t\t${DRIFTED_FAILURE}\t${CARRIED}\n`).run([CARRIED], fixture),
    ).rejects.toThrow(/where a run-relative file goes/);
    await expect(
      printing(`flume\tred\tchecks/widget.checks\t\t${CARRIED}\n`).run([CARRIED], fixture),
    ).rejects.toThrow(/saying nothing where the failure goes/);
    // A red line of the other forms' width: its failure field is missing, not
    // empty, and reading it as one would report the name as its own failure.
    await expect(
      printing(`flume\tred\tchecks/widget.checks\t${CARRIED}\n`).run([CARRIED], fixture),
    ).rejects.toThrow(/with fewer than 5 tab-separated fields/);
    // A loose failure with no file to blame: it answers no name, so the file
    // is the only thing the judge can lay over a base tree for it.
    await expect(
      printing(
        `flume\tpass\tchecks/widget.checks\t${CARRIED}\nflume\tloose\t\t${DRIFTED_FAILURE}\n`,
      ).run([CARRIED], fixture),
    ).rejects.toThrow(/where a run-relative file goes/);
    // And one narrower than its own form: the failure field is missing, not
    // empty, which no reading of a width-3 line can supply.
    await expect(
      printing(
        `flume\tpass\tchecks/widget.checks\t${CARRIED}\nflume\tloose\tchecks/widget.checks\n`,
      ).run([CARRIED], fixture),
    ).rejects.toThrow(/with fewer than 4 tab-separated fields/);
  });

  it("a script runner refusing an unreadable report names what its child wrote to stderr", async () => {
    // A validator that died before printing anything a reader can answer a
    // name with. It answered nothing, and why is on stderr alone, so the
    // reconciliation's refusal is the only place that cause is ever read.
    const broken = scriptRunner({
      command: process.execPath,
      args: [
        "-e",
        "process.stderr.write('checks/widget.checks: no such file'); process.exit(2)",
      ],
    })(ctx);

    const refusal = await broken.run([CARRIED], fixture).then(
      () => undefined,
      (err: unknown) => err as Error,
    );

    expect(refusal).toBeInstanceOf(Error);
    expect(refusal!.message).toContain("answered nothing for 1 of 1");
    expect(refusal!.message).toContain("checks/widget.checks: no such file");
  });

  it("the script runner refuses a pass line whose file climbs out of the run tree", async () => {
    // The climb is interior, so a test on the path's leading characters reads
    // it as run-relative; where it resolves is the only thing that answers.
    const printing = scriptRunner({
      command: process.execPath,
      args: [
        "-e",
        `process.stdout.write(${JSON.stringify(`flume\tpass\tchecks/../../outside.checks\t${CARRIED}\n`)})`,
      ],
    })(ctx);

    await expect(printing.run([CARRIED], fixture)).rejects.toThrow(
      /where a run-relative file goes/,
    );
  });

  it.runIf(process.platform !== "win32")(
    "resolves a command carrying a path separator against the tree it runs in",
    async () => {
      // The tree-relative command is a shebang script, so the case declares
      // its host (`.claude/rules/platform-facts.md`, *win32 spawns no shebang
      // script*).
      const local = scriptRunner({ command: "checks/verdict.sh" })(ctx);

      // The working tree's copy answers here, and the base checkout's copy
      // there — the two disagree about every name by construction, and the
      // laid-over selection is the checks file rather than the script.
      expect((await local.run([CARRIED], fixture)).names[0]!.carried).toBe(false);

      const base = await inGateScope(() =>
        local.runAtBase([CARRIED], ["checks/widget.checks"], baseSha, fixture),
      );
      expect(base.names[0]!.carried).toBe(true);
    },
  );

  it("reports its lanes, answers no coverage, and refuses a set naming no running lane", () => {
    const declared: Lane[] = [
      { name: "fast", runs: true },
      { name: "slow", runs: false },
    ];
    const runner = scriptRunner({ command: "check", lanes: declared })(ctx);
    expect(runner.lanes).toEqual(declared);

    // A declared command reports on the names it is handed and lists
    // nothing, so plan is told no coverage is known — with the reason, never
    // as an empty set a hint would read as "nothing is left out".
    const coverage = runner.coverage("/tmp/a-tree");
    expect(coverage.kind).toBe("unknown");
    if (coverage.kind !== "unknown") throw new Error("the command listed something");
    expect(coverage.reason).toContain("lists nothing");

    // Unsplit by default, as every shipped runner is: one lane, and it runs.
    expect(scriptRunner({ command: "check" })(ctx).lanes).toEqual([
      { name: "default", runs: true },
    ]);

    // And the invariant is the interface's, so it reads the same here as it
    // does from the vitest factory — under this factory's own name.
    expect(() => scriptRunner({ command: "check", lanes: [] })).toThrow(
      /scriptRunner: exactly one lane must carry `runs`, got 0 of 0 \(no lanes\)/,
    );
  });
});

/**
 * `harness/` imports `src/`; `src/` never imports `harness/`
 * (`spec/harness.md`, *Where it lives*). The check reads every specifier in
 * the engine's own sources — a decidable property of a fixed file set, not
 * an absence verdict over a symbol — so a text scan is the right layer for
 * it here.
 */
describe("the capture both shipped runners spawn through", () => {
  it("a captured run hands back the stderr its child wrote beside its stdout", async () => {
    // The leg that decodes a child's streams off the error node throws for a
    // non-zero exit — the leg every refusal below it reads, since a tool that
    // could not produce what the runner reads rarely exits clean.
    const failed = await captureRun(
      process.execPath,
      [
        "-e",
        "process.stdout.write('on stdout'); process.stderr.write('on stderr'); process.exit(3)",
      ],
      REPO_ROOT,
    );
    expect(failed).toEqual({ stdout: "on stdout", stderr: "on stderr", status: 3 });

    // And the leg that decodes them off a spawn that resolved.
    const clean = await captureRun(
      process.execPath,
      ["-e", "process.stdout.write('out, clean'); process.stderr.write('err, clean')"],
      REPO_ROOT,
    );
    expect(clean).toEqual({ stdout: "out, clean", stderr: "err, clean", status: 0 });
  }, SPAWN_BUDGET_MS);
});

describe("the harness package boundary", () => {
  it("no module under src/ imports harness/", async () => {
    const srcDir = join(REPO_ROOT, "src");
    const harnessDir = join(REPO_ROOT, "harness");
    const modules = filesUnder({ root: srcDir, suffix: ".ts" }).map((path) =>
      relPath(srcDir, path),
    );

    // Vacuity: the engine's modules were found before their imports are
    // judged — an absence over an empty set is a false green.
    expect(modules.length).toBeGreaterThan(10);

    const offenders: string[] = [];
    for (const module of modules) {
      const text = await readFile(join(srcDir, module), "utf8");
      for (const m of text.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']([^"']+)["']/g)) {
        const spec = m[1]!;
        const reaches = spec.startsWith(".")
          ? resolve(dirname(join(srcDir, module)), spec).startsWith(harnessDir + sep)
          : /(^|\/)harness(\/|$)/.test(spec);
        if (reaches) offenders.push(`src/${module} → ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * The same seam, over a span that inherited a red suite. The first fixture's
 * every case is green where it is asked to be, so the judge's `base-red`
 * ruling — the one arm that turns on `runAtBase` laying a file the span never
 * touched over the base — has nothing there to be read off. A stand-in runner
 * can only *assert* that overlay is a no-op (`harnessJudge.test.ts`); here
 * vitest decides it.
 */
describe("the vitest runner over a span that inherited a red suite", () => {
  let fixture: string;
  let baseSha: string;
  /** The span's footprint, asked of git — as in the fixture above. */
  let footprint: string[];
  /** The context the factory is handed, and the runner declaring no scope. */
  let ctx: RunnerContext;
  let runner: Runner;

  beforeAll(async () => {
    fixture = await mkTempDir("flume-harness-runner-base-red-");
    const flumeDir = join(fixture, ".flume");
    git(fixture, ["init", "-q"]);
    git(fixture, ["config", "user.email", "t@example.com"]);
    git(fixture, ["config", "user.name", "t"]);
    git(fixture, ["config", "commit.gpgsign", "false"]);

    await put(fixture, "package.json", `{ "name": "fixture", "private": true, "type": "module" }\n`);
    await put(fixture, LOCKFILE.name, LOCKFILE.body);
    await put(fixture, ".gitignore", "node_modules\n");
    await put(
      fixture,
      "vitest.config.ts",
      `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });\n`,
    );
    await put(fixture, "src/widget.ts", `export const widget = "base";\n`);
    await put(fixture, "tests/widget.test.ts", BASE_TEST);
    // The commit the span starts from is already red, and stays red: the
    // span below never names this file.
    await put(fixture, "tests/cite.test.ts", INHERITED_TEST);
    git(fixture, ["add", "-A"]);
    git(fixture, ["commit", "-q", "-m", "base, already red"]);
    baseSha = git(fixture, ["rev-parse", "HEAD"]);

    await put(fixture, "src/widget.ts", `export const widget = "merged";\n`);
    await put(fixture, "tests/widget.test.ts", MERGED_TEST);
    git(fixture, ["add", "-A"]);
    git(fixture, ["commit", "-q", "-m", "merged"]);

    footprint = git(fixture, ["diff", "--name-only", baseSha, "HEAD"])
      .split("\n")
      .filter(Boolean);

    await link(fixture);
    ctx = contextFrom(apiOver(fixture, flumeDir, link));
    runner = vitestRunner()(ctx);
  });

  afterAll(async () => {
    if (fixture) await rm(fixture, { recursive: true, force: true });
  });

  it("the judge rules base-red over real vitest when the merged suite's only failure is inherited from the base", async () => {
    const line = "carries the merged widget";

    const verdict = await inGateScope(() =>
      judgeNamedLines(runner, {
        spans: [
          {
            tests: [line],
            pins: [],
            laneTests: [],
            baseSha,
            footprint,
          },
        ],
        cwd: fixture,
      }),
    );

    // Vacuity: the merged-tree run collected a real suite, passed some of it,
    // and failed in exactly the file the span never named — so the ruling
    // below answers a question the run actually raised.
    expect(verdict.passed).toBeGreaterThan(0);
    expect(verdict.failures).toHaveLength(1);
    expect(verdict.failingFiles).toEqual(["tests/cite.test.ts"]);
    expect(footprint).toEqual(["src/widget.ts", "tests/widget.test.ts"]);
    expect(verdict.ownFailingFiles).toEqual([]);

    // The premise the ruling rests on, asked of git rather than asserted: the
    // overlay `runAtBase` lays down for this file is the base's own bytes, so
    // the base report cannot be the span's breakage carried backward.
    expect(
      git(fixture, ["diff", "--name-only", baseSha, "HEAD", "--", "tests/cite.test.ts"]),
    ).toBe("");

    // And vitest, run at the base over that file alone, said so.
    expect(verdict.outcome).toBe("base-red");
    expect(verdict.baseFailures).toHaveLength(1);
    expect(verdict.baseFailures[0]!.file).toBe("tests/cite.test.ts");
    expect(verdict.baseFailures[0]!.name).toBe(
      "comment citations every backticked page name resolves",
    );
    expect(verdict.message).toContain(baseSha.slice(0, 7));

    // A refusal, not a ruling on the line: the merged-tree state stands as the
    // merged tree left it, since a red tree makes the entry unjudgeable
    // whoever made it red.
    expect(verdict.lines).toEqual([
      { line, lane: "tests", state: "carried", files: ["tests/widget.test.ts"] },
    ]);
  });

  // Here rather than beside the other scope cases because this is the one
  // fixture committing a test file no judged line ever names, which is what a
  // positional filter in a declared scope pulls into a base run — and it is
  // red at the base, so the verdict the refusal replaces would have been a
  // `base-red` ruling over a file the span never touched.
  it("a base run whose report names a file no line asked for refuses naming the declared scope", async () => {
    const line = "carries the merged widget";
    const asked = ["tests/widget.test.ts"];

    // The premise, read off a run rather than asserted: narrowed to the file
    // the line names, the base run reports on that file alone — so the
    // fixture's second test file reaches a base run only when something
    // widened it.
    const narrowed = await inGateScope(() =>
      runner.runAtBase([line], asked, baseSha, fixture),
    );
    expect(narrowed.passed + narrowed.failed).toBeGreaterThan(0);
    expect(narrowed.failures.map((f) => f.file)).toEqual(["tests/widget.test.ts"]);

    // The same run with a positional filter declared as scope: vitest reads
    // it beside the judge's own filter as a union, so the report names a file
    // no line asked for and the runner refuses instead of handing that
    // verdict over.
    const widening = ["tests/cite.test.ts"];
    let refused: unknown;
    try {
      await inGateScope(() =>
        vitestRunner({ scope: widening })(ctx).runAtBase([line], asked, baseSha, fixture),
      );
    } catch (err) {
      refused = err;
    }

    expect(refused).toBeInstanceOf(Error);
    const message = (refused as Error).message;
    // The file the report named, the narrowing it was read against, and the
    // declared scope that widened it — the three things an operator needs in
    // order to find the positional in their own declaration.
    expect(message).toContain("tests/cite.test.ts");
    expect(message).toContain("tests/widget.test.ts");
    expect(message).toContain(`[${widening.join(" ")}]`);
  });
});
