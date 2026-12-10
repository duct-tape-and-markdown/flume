/**
 * CLI end-to-end through the real process: the run's lifecycle: the status lines a live run owes, the tip claim, signalled teardown, and the stop flag at start.
 *
 * One of four files the CLI suite is split across (`tests/cli.test.ts`,
 * `tests/cliRun.test.ts`, `tests/cliVerbs.test.ts`, `tests/cliStatus.test.ts`),
 * because a file runs its cases in sequence and one file holding them all
 * set the whole suite's wall time.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  mkdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";

import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";



// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): stopFlagPath is the chain-facing rule for `<flumeDir>/stop`,
// reachable from the package entry point as well as off the FlumeApi object.
// This import fails tsc if it drops from src/index.ts.

import { Baton } from "../src/Baton.ts";


import {
  EX_IOERR,
  EX_TERMINAL_MISCONFIG,
} from "../src/exitCodes.ts";



import {
  loopLockPath,
  renderedPromptsDir,
  STATE_ROOT_DIRNAME,
  STATE_ROOT_NAMES,
  stopFlagPath,
} from "../src/paths.ts";
import {
  RENDERED_PROMPT_PREFIX,
  renderedPromptFileName,
} from "../src/renderedPrompts.ts";

import { acquireTipClaim, gitCommonDir, tipClaimPath } from "../src/git.ts";
import {
  parsePidClaim,
  renderPidClaim,
  stakePidClaim,
} from "../src/pidClaim.ts";
import { DEFAULT_KILL_GRACE_MS } from "../src/processTree.ts";
// The record path rule off the package surface, so the case locates a record
// the way a chain does rather than composing a path of its own.


import {
  appendInvocationRow,
  readInvocationRows,
  tickVerdictsLogPath,
  writeTickVerdict,
  type TickVerdict,
  type TickVerdictInvocation,
} from "../src/tickVerdict.ts";
import {
  readRunEnd,
} from "../src/runEnd.ts";

import { deadPid } from "./helpers/deadPid.ts";
import { denyFile } from "./helpers/denial.ts";
import { fileWithContent, pidClaimIn, waitFor } from "./helpers/waitFor.ts";
import { mkFixtureRoot, mkTempDir } from "./helpers/fixtureRoot.ts";
import { hermeticEnv } from "./helpers/gitEnv.ts";
import { helpExitCodeRow } from "./helpers/cliHelpRows.ts";

import {
  minimalChainSrc,
  markerAgentChainSrc,
  stubbedAgentChainSrc,
  writeRepoConfig,
} from "./helpers/repoChain.ts";
import { makeScratchRepo, type ScratchRepo } from "./helpers/scratchRepo.ts";

import {
  CLI,
  SPAWN_BUDGET_MS,
  TSX_CLI,
  exec,
  processAlive,
  runCli,
} from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });


/**
 * The provider module a fixture chain imports the real `claudeCode` from —
 * an absolute path, because the chain it is written into lives in a temp repo
 * with no view of this one.
 */
const AGENT_SRC_PATH = fileURLToPath(
  new URL("../src/claudeCode.ts", import.meta.url),
);

describe("flume status — stop flag line (spec/cli.md \"flume status owes exactly this\", line 3)", () => {
  it("prints nothing when the flag is absent", async () => {
    const dir = await mkFixtureRoot("flume-status-stop-absent-");
    try {
      const r = await runCli(dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).not.toContain(join(dir, ".flume", "stop"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it(
    "names the path and that the running supervisor will finish and end the run, ordered after supervisor liveness and before the tip claim",
    async () => {
      const dir = await mkFixtureRoot("flume-status-stop-live-");
      try {
        const flumeDir = join(dir, ".flume");
        // The vitest worker itself plays the live supervisor.
        await writeFile(join(flumeDir, "loop.pid"), String(process.pid), "utf8");
        await writeFile(join(flumeDir, "stop"), "", "utf8");

        const r = await runCli(dir, ["status"]);
        expect(r.code).toBe(0);
        expect(r.out).toContain(join(flumeDir, "stop"));
        expect(r.out).toContain(
          "the running supervisor will finish its in-flight tick and end the run",
        );

        const liveIdx = r.out.indexOf(`supervisor pid ${process.pid} live`);
        const stopIdx = r.out.indexOf(join(flumeDir, "stop"));
        expect(liveIdx).toBeGreaterThanOrEqual(0);
        expect(stopIdx).toBeGreaterThan(liveIdx);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  it("`flume status`'s unstattable stop-flag refusal names the resolved stop-flag path, not the bare artifact name", async () => {
    const dir = await mkFixtureRoot("flume-status-stop-unstattable-");
    try {
      const flumeDir = join(dir, ".flume");
      // The path the verb itself resolves, off the engine's own accessor —
      // never a second spelling by the tester's hand.
      const stopPath = stopFlagPath(flumeDir);
      // A self-referential symlink reproduces a non-ENOENT stat failure
      // (ELOOP) without relying on permission bits a root-run test could
      // bypass — the same shape the loop.pid case in `tests/cli.test.ts` uses. `existsSync`
      // collapses it to "absent", which printed no stop line at all over a
      // flag that is there, telling the operator there is no pending stop
      // (`.claude/rules/engineering.md`, "Loud or nothing").
      await symlink("stop", stopPath);

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(EX_IOERR);
      // The refusal's own phrasing, not the errno's rendering of the path:
      // ELOOP happens to quote the offending path, so a bare `toContain`
      // over the path passed while the message said `stop failed to stat`
      // and left the operator to guess which state root that name sat in.
      expect(r.out).toContain(`stop flag at ${stopPath} failed to stat`);
      expect(r.out).not.toContain("the next `loop` refuses");
      expect(r.out).not.toContain("will finish its in-flight tick");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it(
    "names the path and that the next loop refuses, when no supervisor is live",
    async () => {
      const dir = await mkFixtureRoot("flume-status-stop-dead-");
      try {
        const flumeDir = join(dir, ".flume");
        await writeFile(join(flumeDir, "stop"), "", "utf8");

        const r = await runCli(dir, ["status"]);
        expect(r.code).toBe(0);
        expect(r.out).toContain(join(flumeDir, "stop"));
        expect(r.out).toContain(
          "the next `loop` refuses to start until it is removed",
        );
        expect(r.out).not.toContain("supervisor pid");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );
});

describe("flume status — tip claim line (spec/cli.md \"flume status owes exactly this\", line 4)", () => {
  /**
   * The claim row itself, so a case asserts the whole line rather than a
   * prefix of it: the row names the holder's state root, and a `toContain`
   * over `tip claimed by pid N` passes whatever follows — including the
   * reading where the root is missing or is the one this process resolved.
   */
  const claimRow = (out: string): string | undefined =>
    out.split("\n").find((line) => line.startsWith("tip claimed by pid"));

  it("`flume status` exits EX_IOERR on a non-ENOENT tip-claim stat, instead of printing no claim line", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      // The claim path comes from the engine accessor, never a second
      // spelling of the tip-claims layout here.
      const claimPath = tipClaimPath(await gitCommonDir(repo.dir), "refs/heads/main");
      await mkdir(dirname(claimPath), { recursive: true });
      // ELOOP: present on disk, unstattable. `existsSync` reads it as absent,
      // which printed no claim line at all — the operator reads an unclaimed
      // tip and starts a second writer against it
      // (`.claude/rules/engineering.md`, "Loud or nothing").
      await symlink("main", claimPath);

      const r = await runCli(repo.dir, ["status"]);

      expect(r.code).toBe(EX_IOERR);
      expect(r.out).toContain(claimPath);
      expect(r.out).toContain("failed to read");
      expect(r.out).not.toContain("tip claimed by pid");
      expect(r.out).not.toContain("tip claim present, process dead");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status exits 74 when the tip claim is present but cannot be read", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      const claimPath = tipClaimPath(
        await gitCommonDir(repo.dir),
        "refs/heads/main",
      );
      await mkdir(claimPath, { recursive: true });

      const r = await runCli(repo.dir, ["status"]);

      expect(r.code).toBe(EX_IOERR);
      expect(r.out).toContain(
        `[flume] status: tip claim at ${claimPath} failed to read`,
      );
      expect(r.out).not.toContain("tip claimed by pid");
      expect(r.out).not.toContain("tip claim present, process dead");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status names the state root a live tip claim was taken for", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      // The real writer stakes it, so the third line the row reads back is
      // the one `acquireTipClaim` writes rather than a fixture's spelling of
      // the claim (`.claude/rules/engineering.md`, *A seam gate reads what
      // the real writer wrote*). The vitest worker plays the live holder.
      const holderRoot = join(repo.dir, "holder-root");
      const claim = await acquireTipClaim(
        repo.dir,
        "refs/heads/main",
        holderRoot,
      );
      try {
        // Non-vacuity, and the case's whole premise: the root the claim
        // records is not the root the status process resolves under
        // `repo.dir` (`.flume`), so a row naming its own root cannot pass.
        expect(parsePidClaim(readFileSync(claim.path, "utf8"))?.stateRoot).toBe(
          holderRoot,
        );
        expect(holderRoot).not.toBe(join(repo.dir, ".flume"));

        const r = await runCli(repo.dir, ["status"]);

        expect(r.code).toBe(0);
        expect(claimRow(r.out)).toBe(
          `tip claimed by pid ${process.pid} for ${holderRoot}`,
        );
      } finally {
        claim.release();
      }
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status over a live tip claim stating no state root says so rather than naming the root it resolved", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      const claimPath = tipClaimPath(
        await gitCommonDir(repo.dir),
        "refs/heads/main",
      );
      // A tip claim from before the statement grew its third line: the same
      // exclusive create every guard takes (`stakePidClaim`,
      // `src/pidClaim.ts`), told no root, so the two-line file is the real
      // writer's and not this fixture's.
      const stake = await stakePidClaim(claimPath);
      if (stake.kind !== "staked") {
        throw new Error("the fixture's own tip claim was refused");
      }
      try {
        // Non-vacuity: the claim is live and states no root, which is the one
        // input this row's withholding arm reads.
        expect(
          parsePidClaim(readFileSync(claimPath, "utf8"))?.stateRoot,
        ).toBeUndefined();

        const r = await runCli(repo.dir, ["status"]);

        expect(r.code).toBe(0);
        // The whole row: said outright, never the resolved root substituted
        // for a root the holder never stated.
        expect(claimRow(r.out)).toBe(
          `tip claimed by pid ${process.pid} for a state root it did not state`,
        );
      } finally {
        stake.claim.release();
      }
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("a git-side failure stays silent, as declared: a detached HEAD prints no claim line and exits 0", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      const sha = (
        await exec("git", ["rev-parse", "HEAD"], { cwd: repo.dir })
      ).stdout.trim();
      await exec("git", ["checkout", "-q", "--detach", sha], { cwd: repo.dir });

      const r = await runCli(repo.dir, ["status"]);

      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).not.toContain("tip claim");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * `flume status`'s live-run spend (spec/cli.md, "`flume status` owes exactly
 * this", line 7). The number that decides whether a loop keeps running was
 * readable only by ending the run and reading `flume loop`'s completion
 * summary, or by re-reading the verdict log by hand.
 *
 * The rows are written by the engine's own writer (`writeTickVerdict`,
 * `src/tickVerdict.ts`) rather than hand-serialized here, so the log the CLI
 * reads back is the one a real tick would have left
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). What each case authors is the fixture's *facts* — which phase
 * spent what, and when — never the file's shape.
 *
 * The run's window is the instant `loop.pid` *states*, so each case claims the
 * lock at a back-dated instant and dates its rows against that instead of
 * racing the wall clock the CLI reads.
 */
describe("flume status — the live run's spend (spec/cli.md \"flume status owes exactly this\", line 7)", () => {
  /**
   * How far before its stated claim instant each fixture's `loop.pid` is
   * back-dated. Wide enough to cover the stale row a case plants ahead of the
   * run, so a window read off the mtime takes that row in and the fold's
   * total changes — the two readings cannot agree by accident here.
   */
  const MTIME_BACKDATE_MS = 120_000;

  /** One agent run's usage row, the fields the totals are summed from. */
  function invocation(usage: Partial<TickVerdictInvocation>): TickVerdictInvocation {
    return {
      promptPath: "rendered-prompts/probe.md",
      uncommittedTracked: [],
      ...usage,
    };
  }

  /** One phase's tick, dated `at`, carrying `invocations`. */
  function verdict(
    phaseName: string,
    at: number,
    invocations: TickVerdictInvocation[],
  ): TickVerdict {
    return {
      phaseName,
      tags: [],
      committed: true,
      gateResults: [],
      shippedTags: [],
      mergeOutcomes: [],
      invocations,
      timings: [],
      summary: `${phaseName}: one tick`,
      headSha: "0".repeat(40),
      at: new Date(at).toISOString(),
    };
  }

  /**
   * A fixture root whose `loop.pid` records `pid` and whose claim instant is
   * `runStart` — one tick's worth of spend from before that instant, and two
   * phases' worth after it. Returns the root and the instant, so a case can
   * re-claim the lock at the same window.
   */
  async function fixture(
    prefix: string,
    pid: number,
  ): Promise<{ dir: string; runStart: number }> {
    const dir = await mkFixtureRoot(prefix);
    const flumeDir = join(dir, ".flume");
    const runStart = Date.now() - 60_000;
    // Ticks of the run, and one tick from before it: the stale row's phase
    // name is what proves the window bounds the fold rather than the log
    // simply being short.
    await writeTickVerdict(
      flumeDir,
      verdict("previous-run", runStart - 60_000, [
        invocation({ turns: 999, costUsd: 99 }),
      ]),
    );
    await writeTickVerdict(
      flumeDir,
      verdict("plan", runStart + 1_000, [
        invocation({
          turns: 4,
          durationMs: 1_000,
          inputTokens: 10,
          outputTokens: 20,
          cacheCreationInputTokens: 30,
          cacheReadInputTokens: 40,
          costUsd: 0.5,
        }),
      ]),
    );
    await writeTickVerdict(
      flumeDir,
      verdict("build", runStart + 2_000, [
        invocation({
          turns: 3,
          durationMs: 500,
          inputTokens: 5,
          outputTokens: 6,
          cacheCreationInputTokens: 7,
          cacheReadInputTokens: 8,
          costUsd: 0.125,
        }),
        invocation({
          turns: 3,
          durationMs: 500,
          inputTokens: 5,
          outputTokens: 6,
          cacheCreationInputTokens: 7,
          cacheReadInputTokens: 8,
          costUsd: 0.125,
        }),
      ]),
    );
    await claim(dir, pid, runStart);
    return { dir, runStart };
  }

  /**
   * Record `pid` in `loop.pid` as having claimed the lock at `at`, through
   * the supervisor's own renderer rather than a second spelling of the lock's
   * shape here. The file's mtime is pushed the *other* way — well before the
   * stated instant — so a reader that went back to the mtime widens the
   * window instead of narrowing it, and every case below reds rather than
   * passing on a coincidence.
   */
  async function claim(dir: string, pid: number, at: number): Promise<void> {
    const pidPath = join(dir, ".flume", "loop.pid");
    await writeFile(pidPath, renderPidClaim(pid, new Date(at)), "utf8");
    const mtime = new Date(at - MTIME_BACKDATE_MS);
    await utimes(pidPath, mtime, mtime);
  }

  /**
   * The spend lines in `out` — read as their own block, never as a search
   * over the whole rendered listing, which quotes fixture paths and phase
   * names of its own (`.claude/rules/posture-sweep.md`, "A negative
   * assertion over a whole rendered artifact").
   */
  const spendLines = (out: string): string[] =>
    out.split("\n").filter((l) => l.startsWith("agent usage this run:"));

  /**
   * The name a rendered prompt written at `at` carries, through the engine's
   * own composer rather than a second spelling of the format here — the window
   * the verb bounds by is a comparison against exactly this name, and only the
   * writer's own grammar puts the stamp where that comparison reads it
   * (`renderedPromptFileName`, `src/renderedPrompts.ts`).
   */
  const promptName = (at: number, key: string): string =>
    renderedPromptFileName(key, new Date(at));

  /**
   * That name as a usage row spells it: state-root-relative, forward slashes —
   * the prefix taken from the same module both sides of the row take it from.
   */
  const promptRel = (name: string): string => RENDERED_PROMPT_PREFIX + name;

  /**
   * The rendered prompt an invocation persists before its agent runs
   * (spec/prompt.md, *The rendered prompt is persisted before the agent
   * runs*) — the record that says an agent was started, whose row says it
   * came back.
   */
  async function renderedPrompt(flumeDir: string, name: string): Promise<void> {
    const dir = renderedPromptsDir(flumeDir);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), "# a prompt\n", "utf8");
  }

  /**
   * One agent of `phase`'s still-running tick returning: its prompt on disk
   * and its row appended through the engine's own appender, in the order the
   * tick writes them (`appendInvocationRow`, `src/tickVerdict.ts`).
   */
  async function returned(
    flumeDir: string,
    phase: string,
    name: string,
    usage: Partial<TickVerdictInvocation>,
  ): Promise<void> {
    await renderedPrompt(flumeDir, name);
    await appendInvocationRow(
      flumeDir,
      phase,
      invocation({ promptPath: promptRel(name), ...usage }),
    );
  }

  /**
   * The rows of a tick that is still running reach the total, because they
   * reach disk when their agent returns rather than when the tick settles
   * (spec/loop.md, *Every agent invocation leaves a usage row*). Reading the
   * verdict log alone reports a four-hour wave as its last *finished* tick —
   * a live number two orders of magnitude under what the run has paid.
   *
   * Three readings are separated here at once: a running tick's rows are
   * added, a settled tick's rows are not added twice (they sit in the log
   * *and* in the rows file, which is cleared only when that phase next
   * ticks), and a rows file a tick that died before this run left behind is
   * another run's money.
   */
  it("flume status totals the usage rows written since the lock's start instant", async () => {
    const { dir, runStart } = await fixture(
      "flume-status-spend-running-",
      process.pid,
    );
    const flumeDir = join(dir, ".flume");
    try {
      // `build`'s tick is still running: two agents back, no verdict written.
      for (const [i, key] of ["first", "second"].entries()) {
        await returned(flumeDir, "build", promptName(runStart + 3_000 + i, key), {
          turns: 7,
          durationMs: 2_000,
          inputTokens: 100,
          outputTokens: 200,
          cacheCreationInputTokens: 300,
          cacheReadInputTokens: 400,
          costUsd: 4,
        });
      }
      // `plan`'s tick settled: its row is in the log and still in its rows
      // file, under the promptPath the log names it by.
      await appendInvocationRow(flumeDir, "plan", invocation({ turns: 4 }));
      // And a tick that died before this run started, never carried by any
      // verdict, still holding its rows.
      await returned(
        flumeDir,
        "previous-run",
        promptName(runStart - 30_000, "stale"),
        { turns: 777, costUsd: 77 },
      );

      // Non-vacuity: the rows this case is about really are on disk before
      // the verb reads them (`.claude/rules/engineering.md`, *A green verdict
      // is proven non-vacuous*).
      expect(await readInvocationRows(flumeDir, "build")).toHaveLength(2);
      expect(await readInvocationRows(flumeDir, "plan")).toHaveLength(1);
      expect(await readInvocationRows(flumeDir, "previous-run")).toHaveLength(1);

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(0);
      const lines = spendLines(r.out);
      expect(lines).toHaveLength(1);
      const line = lines[0] ?? "";
      // The settled tick's two rows plus the running tick's two, summed.
      expect(line).toContain(
        "build ×4 (20 turns, 5.0s, 210 in / 412 out tokens, " +
          "614 cache-write / 816 cache-read, $8.2500)",
      );
      // Once, not twice: the same row in the log and in the rows file is one
      // agent's money.
      expect(line).toContain("plan ×1 (4 turns,");
      // Dated before the claim: not this run's, wherever its rows sit.
      expect(line).not.toContain("previous-run");
      expect(line).not.toContain("777");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  /**
   * What the total does not yet carry, said out loud. Every invocation
   * persists its prompt before the agent runs and its row when that agent
   * returns, so the prompts this run wrote that no row names are exactly the
   * agents whose cost is still outstanding — and without the count, a total
   * that is complete and a total waiting on four agents print identically.
   *
   * The wording is the claim: the two artifacts behind the number state that
   * an agent started and that no row for it has landed, and neither states
   * that its process is alive (spec/cli.md, "`flume status` owes exactly
   * this", line 7). A prompt whose agent was killed counts here for as long
   * as the run holds the lock, so a line reading "still in flight" would be
   * printing liveness the verb never read.
   */
  it("flume status's spend line names how many agents started with no usage row yet rather than how many are live", async () => {
    const { dir, runStart } = await fixture(
      "flume-status-no-row-yet-",
      process.pid,
    );
    const flumeDir = join(dir, ".flume");
    try {
      const back = promptName(runStart + 1_000, "back");
      const out1 = promptName(runStart + 2_000, "outstanding-one");
      const out2 = promptName(runStart + 3_000, "outstanding-two");
      const earlier = promptName(runStart - 30_000, "earlier-run");
      // One agent of the running wave has returned; two have not; and one
      // prompt belongs to a run that ended before this one claimed the lock.
      await returned(flumeDir, "build", back, { turns: 2, costUsd: 1 });
      await renderedPrompt(flumeDir, out1);
      await renderedPrompt(flumeDir, out2);
      await renderedPrompt(flumeDir, earlier);

      // Non-vacuity: four prompts on disk, one row against them.
      expect(readdirSync(renderedPromptsDir(flumeDir))).toHaveLength(4);
      expect(await readInvocationRows(flumeDir, "build")).toHaveLength(1);

      const waiting = await runCli(dir, ["status"]);

      expect(waiting.code).toBe(0);
      const line = spendLines(waiting.out)[0] ?? "";
      // The two started-and-unreported, and not the prompt from before the
      // claim, whose spend this run's total was never going to carry.
      expect(line).toContain(
        "2 agents started with no usage row yet, spend this total does not carry",
      );
      // Not a word about whether those two are running: the verb read a
      // prompts listing and a set of rows, and neither states a process.
      expect(line).not.toContain("in flight");
      expect(line).not.toContain("live");

      // One of them comes back. The count is a count of the unrowed set,
      // not a constant — and it names one agent in the singular.
      await returned(flumeDir, "build", out1, { turns: 3, costUsd: 2 });
      const nearly = await runCli(dir, ["status"]);

      expect(nearly.code).toBe(0);
      const after = spendLines(nearly.out)[0] ?? "";
      expect(after).toContain(
        "1 agent started with no usage row yet, spend this total does not carry",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume status totals the live run's agent usage by phase", async () => {
    // The vitest worker itself plays the live supervisor — its own pid is
    // guaranteed alive for the duration of this test.
    const { dir } = await fixture("flume-status-spend-live-", process.pid);
    try {
      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(0);
      expect(r.out).toContain(`supervisor pid ${process.pid} live`);
      const lines = spendLines(r.out);
      expect(lines).toHaveLength(1);
      const line = lines[0] ?? "";
      // One entry per phase that invoked an agent this run, in the order each
      // first did, each carrying that phase's rows summed.
      expect(line).toContain(
        "plan ×1 (4 turns, 1.0s, 10 in / 20 out tokens, " +
          "30 cache-write / 40 cache-read, $0.5000)",
      );
      expect(line).toContain(
        "build ×2 (6 turns, 1.0s, 10 in / 12 out tokens, " +
          "14 cache-write / 16 cache-read, $0.2500)",
      );
      expect(line.indexOf("plan ×1")).toBeLessThan(line.indexOf("build ×2"));
      // The window is the run's, not the log's: the tick from before the
      // claim is another run's money.
      expect(line).not.toContain("previous-run");
      expect(line).not.toContain("999");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  /**
   * Which instant bounds the window — the claim the supervisor stated, never
   * the lock file's mtime. Nothing contracts that mtime: an archive restore,
   * a backup tool, a `touch`, or a copy of the state root moves it under a
   * live run, and the window moves with it.
   *
   * The fixture's lock states `runStart` and carries an mtime two minutes
   * earlier, on the far side of the stale row. One reading folds the previous
   * run's money into this one's; the other does not. The case asserts which.
   */
  it("flume status bounds the live run's spend to the instant the lock states", async () => {
    const { dir, runStart } = await fixture(
      "flume-status-spend-stated-",
      process.pid,
    );
    try {
      // Non-vacuity, and the whole point of the case: the two candidate
      // instants really do disagree, and the stale row sits between them.
      const { mtimeMs } = await stat(join(dir, ".flume", "loop.pid"));
      expect(mtimeMs).toBeLessThan(runStart - 60_000);

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(0);
      const lines = spendLines(r.out);
      expect(lines).toHaveLength(1);
      const line = lines[0] ?? "";
      // Dated after the stated claim: this run's.
      expect(line).toContain("plan ×1");
      expect(line).toContain("build ×2");
      // Dated before it, and after the mtime: the previous run's money, which
      // an mtime-bounded window would have folded in here.
      expect(line).not.toContain("previous-run");
      expect(line).not.toContain("999");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  /**
   * The lock a flume before 0.17 wrote states no instant, so there is no
   * window — and a live run's spend is withheld with a word on stderr rather
   * than totalled over every run the log holds (`docs/MIGRATING-0.17.md`).
   *
   * The word names the lock it read by path, the way this verb's own
   * loop-lock refusal does: the operator is being told to go roll a file, and
   * a relocatable state root means the artifact's bare name does not say
   * which one.
   */
  it("flume status names the resolved loop-lock path when it withholds the spend line", async () => {
    const { dir } = await fixture("flume-status-spend-bare-", process.pid);
    try {
      // The path the verb itself resolves, off the engine's own accessor —
      // never a second spelling by the tester's hand.
      const pidPath = loopLockPath(join(dir, ".flume"));
      // What the pre-0.17 supervisor left: the pid, and nothing under it.
      await writeFile(pidPath, String(process.pid), "utf8");

      const r = await runCli(dir, ["status"]);

      // Liveness is unaffected — the pid is still on the first line.
      expect(r.code).toBe(0);
      expect(r.out).toContain(`supervisor pid ${process.pid} live`);
      // Withheld, and named: never a total over an unbounded log, never
      // silence either (`.claude/rules/engineering.md`, "Loud or nothing").
      expect(spendLines(r.out)).toEqual([]);
      // The state root is relocatable, so the artifact's bare name leaves the
      // operator to guess which root the unbounded lock sits in — and nothing
      // else in this listing quotes the path for it, unlike the errno-carried
      // refusals above. The same spelling this verb's loop-lock refusal
      // prints, so one artifact reads one way throughout.
      expect(r.out).toContain(
        `[flume] status: loop lock at ${pidPath} states no claim instant`,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume status prints no spend line when no supervisor is live", async () => {
    const { dir, runStart } = await fixture(
      "flume-status-spend-dead-",
      deadPid(),
    );
    try {
      const dead = await runCli(dir, ["status"]);

      expect(dead.code).toBe(0);
      expect(dead.out).toContain("loop.pid present, process dead — stale");
      expect(spendLines(dead.out)).toEqual([]);

      // Non-vacuity: the same rows, under a live claim at the same instant,
      // do print — so the absence above is the liveness arm rather than an
      // empty log (`.claude/rules/engineering.md`, *A green verdict is proven
      // non-vacuous*).
      await claim(dir, process.pid, runStart);
      const live = await runCli(dir, ["status"]);

      expect(live.code).toBe(0);
      expect(spendLines(live.out)).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  /**
   * spec/cli.md "Subcommand surface", `status`: the verb refuses only when a
   * file it must read is present and unreadable — and the verdict log is one
   * of those, because the alternative reading is a live run printed as one
   * that has spent nothing.
   */
  it("flume status exits EX_IOERR over a verdict log that is present and unreadable, instead of a run that spent nothing", async () => {
    const { dir } = await fixture("flume-status-spend-denied-", process.pid);
    try {
      // Non-vacuity: these rows print under this live claim before the log is
      // denied, so the refusal below is the denial's and not an empty log's.
      const before = await runCli(dir, ["status"]);
      expect(before.code).toBe(0);
      expect(spendLines(before.out)).toHaveLength(1);

      // Denied at the read path itself (`tests/helpers/denial.ts`): a stat
      // still finds the entry and the read fails non-ENOENT.
      denyFile(tickVerdictsLogPath(join(dir, ".flume")));

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(EX_IOERR);
      expect(r.out).toContain("failed to read");
      expect(r.out).toContain("tick-verdicts.jsonl");
      expect(spendLines(r.out)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * The release half of the claim's lifecycle, through the real CLI. The
 * acquire/refuse/reclaim mechanics and the mid-tick/signal wiring live in
 * `tests/tip-claim.integration.test.ts`; this one case stays in the fast
 * lane because it is what the claim's release guarantee is *judged* by —
 * `--max 0` runs no tick, loads no chain, and spawns nothing but the CLI
 * itself, so the lane stays fast (spec/worktrees.md, "The default test lane
 * must stay fast").
 */
describe("flume loop — tip claim release (spec/loop.md \"The loop lock and the tip claim\")", () => {
  it(
    "flume loop --max 0 reclaims a stale tip claim at the derived path and leaves none behind",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        // The claim path comes from the engine accessor, never a second
        // spelling of the tip-claims layout here.
        const claimPath = tipClaimPath(
          await gitCommonDir(repo.dir),
          "refs/heads/main",
        );
        await mkdir(dirname(claimPath), { recursive: true });
        await writeFile(claimPath, String(deadPid()), "utf8");
        // The claim is on disk *before* the loop runs. Without this the
        // absence below is an absence over an empty directory — green
        // whether the engine releases the claim, never takes one, or writes
        // it somewhere else entirely (`.claude/rules/engineering.md`, "A
        // green verdict is proven non-vacuous").
        expect(existsSync(claimPath)).toBe(true);
        // A chain, so the run this case is about is a real one: a `loop`
        // whose chain does not resolve ends mount-dead before it reaches
        // the baton at all.
        await writeRepoConfig(repo.dir, minimalChainSrc());

        const r = await runCli(repo.dir, ["loop", "--max", "0"]);

        expect(r.code).toBe(0);
        expect(r.out).toContain("hibernating after 0 tick(s)");
        // Reclaimed over the dead holder on the way in, released on the
        // clean exit on the way out.
        expect(existsSync(claimPath)).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume loop refuses a live-held tip claim and leaves no loop.pid behind",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        // Same state root as the loop about to run, so `loop.pid` is taken
        // first and only the tip claim can refuse — which makes the absence
        // below a rollback, not a lock never taken. (The cross-state-root
        // pairing, where `loop.pid` never collides at all, is
        // `tests/tip-claim.integration.test.ts`.)
        const claimPath = tipClaimPath(
          await gitCommonDir(repo.dir),
          "refs/heads/main",
        );
        await mkdir(dirname(claimPath), { recursive: true });
        // The vitest worker itself plays the live holder.
        await writeFile(claimPath, String(process.pid), "utf8");
        expect(existsSync(claimPath)).toBe(true);

        const r = await runCli(repo.dir, ["loop", "--max", "0"]);

        expect(r.code).toBe(1);
        expect(r.out).toContain(`refs/heads/main claimed by pid ${process.pid}`);
        expect(r.out).not.toContain("reached --max");
        // The loop lock it took on the way in is rolled back by the refusal —
        // a `loop.pid` left here refuses the operator's next run against a
        // supervisor that never started.
        expect(existsSync(join(repo.dir, ".flume", "loop.pid"))).toBe(false);
        // The live holder's claim survives the refused contender untouched.
        expect(await readFile(claimPath, "utf8")).toBe(String(process.pid));
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * A chain whose agent records the pid of the process running it, then parks
 * until the tick's own abort releases it — so a test can observe the loop's
 * tick *child* mid-tick and signal the supervisor while that child is still
 * writing under the state root the claim protects. The pid is the tick
 * child's own: a chain-declared agent runs in-process in the `flume tick` the
 * supervisor spawned.
 *
 * Every path handed in is absolute and outside the fixture repo — these files
 * are the test's sync points, not tick artifacts, and a write into the
 * working tree would be one more thing the tick has to explain.
 *
 * The three optional arms are what the tree-teardown cases need past the
 * plain child:
 *
 * - `grandchildPidPath` — the agent spawns a parked process of its own and
 *   reports its pid. That grandchild is what a `ChildProcess.kill` aimed at
 *   the tick child alone never reaches; it shares the tick child's group, so
 *   the supervisor's own signal is what must reach it.
 * - `wedged` — the agent parks *through* the abort instead of settling on it,
 *   so the tick child never finishes its release and never exits. That is the
 *   child spec/loop.md leaves holding the run open rather than releasing over
 *   a live writer — the shape a supervisor with a grace of its own would
 *   SIGKILL instead.
 * - `killGraceMs` — declared on `supervisorPolicy`, the grace a signalled
 *   tick escalates under. This agent is in-process, so nothing in this chain
 *   escalates on it: it is the number a supervisor must *not* bound its own
 *   wait by.
 *
 * The park outlasts `SPAWN_BUDGET_MS` deliberately: a tree that is never
 * taken down must red its case on the budget rather than outliving the wait
 * and passing as a teardown.
 */
function tickChildPidChainSrc(
  pidPath: string,
  opts: {
    grandchildPidPath?: string;
    wedged?: boolean;
    killGraceMs?: number;
  } = {},
): string {
  const PARKED_GRANDCHILD = "setInterval(() => {}, 1000);";
  return (
    `import { writeFileSync } from "node:fs";\n` +
    `import { spawn } from "node:child_process";\n` +
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: "probe",\n` +
    `    description: "signalled-loop probe",\n` +
    `    promptPath: "prompts/prompt.md",\n` +
    `    concurrency: "singleton",\n` +
    `    writablePaths: ["**"],\n` +
    `    gates: [],\n` +
    `    handoff: () => [],\n` +
    `  }],\n` +
    `  humanOnly: [],\n` +
    (opts.killGraceMs !== undefined
      ? `  supervisorPolicy: { killGraceMs: ${opts.killGraceMs} },\n`
      : ``) +
    `},\n` +
    `agent: {\n` +
    `  name: "parked",\n` +
    `  async invoke({ signal }) {\n` +
    (opts.grandchildPidPath !== undefined
      ? `    const kid = spawn(process.execPath, ["-e", ${JSON.stringify(PARKED_GRANDCHILD)}], { stdio: "ignore" });\n` +
        `    writeFileSync(${JSON.stringify(opts.grandchildPidPath)}, String(kid.pid));\n`
      : ``) +
    `    writeFileSync(${JSON.stringify(pidPath)}, String(process.pid));\n` +
    // The park, and how it ends. A well-behaved agent settles on the tick's
    // abort and clears its timer, so the child completes its own release and
    // exits; `wedged` drops that listener, leaving a child no signal of the
    // supervisor's can move.
    `    await new Promise((r) => {\n` +
    `      const t = setTimeout(r, 600_000);\n` +
    (opts.wedged === true
      ? ``
      : `      signal?.addEventListener("abort", () => { clearTimeout(t); r(undefined); }, { once: true });\n`) +
    `    });\n` +
    `    return { exitCode: 0, stdout: "", stderr: "" };\n` +
    `  },\n` +
    `} });\n`
  );
}

/**
 * The grace the tree-teardown arms declare. Short enough that escalating
 * through it costs a fraction of a case, and different from
 * `DEFAULT_KILL_GRACE_MS` (`src/processTree.ts`), so an arm reading the number
 * a tick announces cannot match one that fell back to the engine's own value.
 */
const DECLARED_GRACE_MS = 250;

/**
 * The grace the loop's *tick child* escalates under in the delegated-grace
 * arm, an order of magnitude above {@link DECLARED_GRACE_MS} — which that arm
 * declares to the supervisor alone. Two numbers rather than one because the
 * property is *whose* timer ended the tree: at one number the supervisor's
 * SIGKILL and the child's land milliseconds apart, and which arrived first is
 * a coin toss rather than an assertion.
 */
const TICK_GRACE_MS = DECLARED_GRACE_MS * 8;

/**
 * How long the wedged-child arm watches a signalled run stay open. Several
 * times {@link DECLARED_GRACE_MS}, so a supervisor that bounded its own wait
 * by the declared grace would have escalated, released both guards and exited
 * well inside it — the one arm here with no event to wait on, because the run
 * not ending is its subject.
 */
const WEDGED_HOLD_MS = DECLARED_GRACE_MS * 8;

/**
 * The grace the bare tick's announcement arm declares — long enough that the
 * agent tree the announced wait is about is provably still up while the line
 * is read, rather than racing an escalation that could have ended it first.
 * Nothing waits it out: that arm ends by killing the tree itself, as every
 * arm here does.
 */
const ANNOUNCED_GRACE_MS = 600_000;

/**
 * Every pid a signalled-teardown driver learned about — the loop's below and
 * the bare tick's further down — drained by the arms' `afterEach`.
 *
 * The per-run cleanup cannot be the only one: a case that blows its budget is
 * rejected mid-`await`, so neither its `finally` nor the driver's own `catch`
 * ever runs — and the parks above deliberately outlast that budget, which is
 * what makes them red a tree that is never taken down. A hook is what still
 * runs on that path.
 */
const signalledPids: (number | undefined)[] = [];

/**
 * SIGKILL every pid this suite recorded that is still there, and return only
 * once none of them is in the process table. Teardown only: an arm that reds
 * before its assertions — the whole point of the parks above outlasting the
 * budget — must not leave a parked tree behind for the rest of the lane to
 * run alongside.
 *
 * The wait is the point. A signal is delivered, not completed, so a teardown
 * that removed its scratch trees in the same breath walked them while a
 * supervisor, tick child or agent was still exiting inside — the removal
 * reds `ENOTEMPTY` on whatever that writer recreated, attributed to whichever
 * case happened to run it (`.claude/rules/engineering.md`, "Loud or nothing":
 * gone is observed here, by name, rather than assumed downstream).
 *
 * Signal the whole set before waiting on any of it: waiting on a parent while
 * its child is still unsignalled gives that child time to write more of the
 * tree the caller is about to remove. One deadline over the set rather than
 * one per pid, for the same reason the hooks below share a budget.
 */
async function reapAll(pids: readonly (number | undefined)[]): Promise<void> {
  const known = [
    ...new Set(pids.filter((pid): pid is number => pid !== undefined)),
  ];
  for (const pid of known) {
    if (!processAlive(pid)) continue;
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // raced its own exit — gone is the outcome either way
    }
  }
  await waitFor(
    `the signalled pids (${known.join(", ")}) to leave the process table`,
    () => (known.some((pid) => processAlive(pid)) ? undefined : "gone"),
  );
}

/**
 * Drive a real `flume loop` to a tick parked mid-agent and SIGTERM the
 * supervisor — the shape every arm below shares. Returns the pids it
 * observed, the run's exit as a promise, the output collected so far, and the
 * cleanup its caller owns.
 *
 * The exit is handed over rather than awaited here: the supervisor bounds its
 * wait on the tick child by nothing of its own (spec/loop.md, "The loop lock
 * and the tip claim"), so an arm whose child is wedged past its handler has
 * no exit to wait for — the run staying open *is* that arm's subject.
 *
 * `agent` chooses which park the tick holds at. `"in-process"` (the default)
 * runs a chain-declared agent inside the tick child itself, so the pid
 * reported is that child's. `"spawned"` runs the shipped `claudeCode`
 * provider against a node one-liner, so the pid reported is a real agent
 * process in a group of its own — the tree the supervisor's signal cannot
 * reach and only the tick child's own escalation can end.
 *
 * The signal targets the pid in `loop.pid` rather than the spawned process's
 * own: tsx re-execs itself into a second node process, so the spawned handle
 * is the bootstrapper's, and the process that took the locks is the one an
 * operator's SIGTERM finds in production.
 */
async function signalledLoopRun(opts: {
  agent?: "in-process" | "spawned";
  /**
   * The signal the operator sends, `SIGTERM` by default — the teardown runs
   * the same sequence for every row it installs (`src/cliTeardown.ts`), so an
   * arm about another row changes this and nothing else.
   */
  signal?: NodeJS.Signals;
  grandchild?: boolean;
  /** `agent: "spawned"` only — the agent process swallows the SIGTERM. */
  ignoreSigterm?: boolean;
  /** `agent: "spawned"` only — the grace only the supervisor's resolve sees. */
  supervisorGraceMs?: number;
  /** In-process only — the agent never settles, so the child never exits. */
  wedged?: boolean;
  killGraceMs?: number;
}): Promise<{
  /**
   * The pid the arm's park reported: the tick child under the in-process
   * agent, the agent process itself under `agent: "spawned"`.
   */
  parkedPid: number;
  supervisorPid: number;
  /**
   * `loop.pid`'s contents, verbatim, read while the supervisor still held it
   * — the statement a real live `flume loop` wrote, for an arm judging what
   * the lock says rather than what it releases.
   */
  lockStatement: string;
  grandchildPid: number | undefined;
  loopPidPath: string;
  /** The state root the run held, for an arm reading what it left there. */
  flumeDir: string;
  claimPath: string;
  exited: Promise<void>;
  out: () => string;
  cleanup: () => Promise<void>;
}> {
  const repo = await makeScratchRepo("flume-cli-repo-", "main");
  const scratch = await mkTempDir("flume-signalled-loop-");
  let parkedPid: number | undefined;
  let grandchildPid: number | undefined;
  let loop: ReturnType<typeof spawn> | undefined;
  // Recorded lazily as each pid is learned, so the hook can finish a teardown
  // this function never reached — and so this run's own cleanup reaps exactly
  // what it got as far as learning, rather than a second list kept by hand
  // beside this one, which is how the supervisor's own pid came to be one the
  // hook killed and the cleanup below left standing over its `rm`.
  const mine: (number | undefined)[] = [];
  const record = <T extends number | undefined>(pid: T): T => {
    signalledPids.push(pid);
    mine.push(pid);
    return pid;
  };
  const cleanup = async (): Promise<void> => {
    await reapAll(mine);
    await rm(scratch, { recursive: true, force: true });
    await repo.cleanup();
  };
  try {
    const parkedPidPath = join(scratch, "parked.pid");
    const grandchildPidPath = join(scratch, "grandchild.pid");
    const shared = {
      ...(opts.grandchild === true ? { grandchildPidPath } : {}),
      ...(opts.killGraceMs !== undefined
        ? { killGraceMs: opts.killGraceMs }
        : {}),
    };
    await writeRepoConfig(
      repo.dir,
      opts.agent === "spawned"
        ? bareTickAgentChainSrc(parkedPidPath, {
            ...shared,
            ...(opts.ignoreSigterm === true ? { ignoreSigterm: true } : {}),
            ...(opts.supervisorGraceMs !== undefined
              ? { supervisorGraceMs: opts.supervisorGraceMs }
              : {}),
          })
        : tickChildPidChainSrc(parkedPidPath, {
            ...shared,
            ...(opts.wedged === true ? { wedged: true } : {}),
          }),
    );
    new Baton(join(repo.dir, ".flume")).wake("probe");

    loop = spawn(process.execPath, [TSX_CLI, CLI, "loop", "--max", "1"], {
      cwd: repo.dir,
      env: hermeticEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    record(loop.pid);
    loop.stdout?.on("data", (d: Buffer) => (out += d));
    loop.stderr?.on("data", (d: Buffer) => (out += d));

    // The event every arm turns on: a tick parked mid-agent, past the
    // supervisor's lock and claim and past the child's signal handlers. The
    // park writes this last, so it also reports the grandchild and the
    // SIGTERM handler above it as already in place.
    parkedPid = record(
      Number(
        await waitFor(
          `the loop's parked process to record its pid at ${parkedPidPath}`,
          () => fileWithContent(parkedPidPath),
        ),
      ),
    );
    if (opts.grandchild === true) {
      grandchildPid = record(Number(readFileSync(grandchildPidPath, "utf8")));
    }
    const loopPidPath = join(repo.dir, ".flume", "loop.pid");
    // Recorded as well as the spawned handle's: tsx re-execs itself, so the
    // process that took the locks is not the one this suite spawned, and a
    // teardown that only knows the handle leaves the supervisor standing.
    const supervisorPid = record(
      (
        await waitFor(
          `the loop supervisor's pid at ${loopPidPath}`,
          () => pidClaimIn(loopPidPath),
        )
      ).pid,
    );
    // Captured under the live supervisor: past this function the run is
    // signalled and the file is gone, so an arm about the lock's contents
    // has nothing left to read.
    const lockStatement = readFileSync(loopPidPath, "utf8");
    // Non-vacuity: the subject of every assertion below must be a live
    // *other* process at the moment the signal lands, or a case reading
    // "nothing of the tree is alive" — or "the wedged child is still there" —
    // is green over a tree that never ran.
    expect(parkedPid).not.toBe(supervisorPid);
    expect(processAlive(parkedPid)).toBe(true);

    const exited = new Promise<void>((resolveExit) => {
      loop?.on("exit", () => resolveExit());
    });
    process.kill(supervisorPid, opts.signal ?? "SIGTERM");

    return {
      parkedPid,
      supervisorPid,
      lockStatement,
      grandchildPid,
      loopPidPath,
      flumeDir: join(repo.dir, ".flume"),
      claimPath: tipClaimPath(await gitCommonDir(repo.dir), "refs/heads/main"),
      exited,
      out: () => out,
      cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

/**
 * The release `loop.pid` and the tip claim promise is the whole tick *tree*'s.
 * The supervisor spawns one `flume tick` child per iteration, that child
 * spawns the agent, and every one of them writes under the same state root —
 * so a signalled loop that dropped both guards while any of them ran handed
 * the root to the next acquirer with a live writer still inside it, which is
 * the race the POSIX lane saw as an orphan's last write landing after
 * teardown. Signalling the direct child alone closes one rung of that: the
 * agent is reparented and writes on.
 *
 * The second half is the wait, and it belongs to the tick child alone. The
 * agent that child spawned leads a group of its own, which the supervisor's
 * signal never reaches; a grace bounding the supervisor's wait fires first
 * and kills the child moments before the child's own escalation would have
 * reached that agent, leaving it reparented and writing under the released
 * root. So the supervisor signals and waits unbounded, the one timer in the
 * tree is the child's, and a child wedged past its handler holds the run open
 * rather than releasing over a live writer.
 *
 * Fast lane despite the real subprocesses: the arms are event-based (the
 * park's own pid file, then `loop.pid`, then the supervisor's exit), so a
 * warm host pays a startup and nothing more. The one wall-clock wait is the
 * wedged arm's, which has no event to wait for — the run not ending is its
 * subject — and it is a small multiple of the declared grace.
 *
 * win32 maps SIGTERM to TerminateProcess, which runs no handler at all —
 * release-on-signal is a POSIX guarantee and the cross-platform one is
 * stale-reclaim (spec/loop.md). There is no teardown to reach the tree
 * there, so the property is POSIX's alone, and every arm declares that skip
 * rather than passing silently.
 */
/**
 * Two state roots on one tip. A checkout has one tip, so two efforts under
 * two `FLUME_DIR`s in one checkout meet at the tip claim — each has taken a
 * `loop.pid` of its own, because the state root is what that lock keys on
 * (spec/loop.md, *The loop lock and the tip claim*). The refusal is therefore
 * the only surface that can say which roots are involved, and one naming
 * neither reads as a busy tip.
 *
 * Driven end to end: the real writer states the holder's root and the real
 * `flume tick` reads it back off disk
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
describe("flume tick — two state roots on one tip (spec/loop.md \"The loop lock and the tip claim\")", () => {
  it(
    "a second tick in one checkout under its own state root refuses naming both the root that holds the tip and the root it resolved",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const holderRoot = join(repo.dir, "state-a");
        const refusedRoot = join(repo.dir, "state-b");

        // Both roots are relocated, and the bay holds only the chain, so
        // resolution composes each one: the second-state-root refusal
        // (`resolveStateDirs`, `src/cliStateDirs.ts`) is a different guard
        // than the one under test, and a bay holding state of its own would
        // take this case out at exit 2 before the tip was ever claimed.
        expect(
          readdirSync(join(repo.dir, ".flume")).filter((name) =>
            (Object.values(STATE_ROOT_NAMES) as string[]).includes(name),
          ),
        ).toEqual([]);

        // The first effort, holding the tip for its own root — the vitest
        // worker plays it, so the holder is live for the duration of the run
        // below.
        const held = await acquireTipClaim(
          repo.dir,
          "refs/heads/main",
          holderRoot,
        );
        try {
          // Non-vacuity: the claim on disk really states the holder's root,
          // so the refusal below is read off the statement rather than out of
          // a two-line file that could name no root at all.
          expect(
            parsePidClaim(await readFile(held.path, "utf8"))?.stateRoot,
          ).toBe(holderRoot);

          const r = await runCli(repo.dir, ["tick"], {
            ...hermeticEnv(),
            FLUME_DIR: refusedRoot,
          });

          expect(r.code).toBe(1);
          // Both roots, the ref and the claim path: the operator reads two
          // state roots on one tip rather than a tip that is merely busy.
          expect(r.out).toContain(holderRoot);
          expect(r.out).toContain(refusedRoot);
          expect(r.out).toContain("refs/heads/main");
          expect(r.out).toContain(held.path);
          // The refused effort took nothing: the holder's claim stands as it
          // wrote it.
          expect(
            parsePidClaim(await readFile(held.path, "utf8"))?.stateRoot,
          ).toBe(holderRoot);
        } finally {
          held.release();
        }
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * The supervisor's tip-claim handoff is one decoded value, and a value that
 * names no pid stops the run rather than being read three ways.
 *
 * `FLUME_TIP_CLAIM_HELD` carries a decimal pid and nothing else (spec/loop.md,
 * *The loop lock and the tip claim*). An empty string is none, and read by
 * truthiness it named no supervisor pid, read by `!== undefined` it declared a
 * supervised run, and read by `=== undefined` it skipped the acquire — a bare
 * tick moving the ref under no claim at all, whose wave then honoured the stop
 * flag spec/loop.md promises a bare tick ignores. Refused at the decode, none
 * of the three readings happens.
 *
 * Driven through the real CLI, with the control arm the claim rests on: the
 * same invocation with nothing in the var reaches the agent, so the refusal is
 * the handoff's doing rather than a fixture that never ticked. "Did a tick
 * run" is read off a marker the fixture's agent writes, not off the process
 * output (`.claude/rules/posture-sweep.md`, *Standing lenses*).
 */
describe("flume tick — the supervisor's tip-claim handoff (spec/loop.md \"The loop lock and the tip claim\")", () => {
  it(
    "a tick refuses when the supervisor tip-claim handoff carries a value that names no pid",
    async () => {
      const repo = await makeScratchRepo("flume-tick-handoff-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));

        const refused = await runCli(repo.dir, ["tick", "--phase", "probe"], {
          ...hermeticEnv(),
          FLUME_TIP_CLAIM_HELD: "",
        });

        expect(refused.code).toBe(1);
        // The var by name, the value it carried, and the remedy that states
        // the one reading which would let the tick proceed.
        expect(refused.out).toContain("FLUME_TIP_CLAIM_HELD");
        expect(refused.out).toContain("names no pid");
        expect(refused.out).toContain("Unset it");
        // Refused before the tick, not after it: no agent was invoked, and
        // the ref was never moved under a claim nobody holds.
        expect(existsSync(marker)).toBe(false);
        expect(
          existsSync(
            tipClaimPath(await gitCommonDir(repo.dir), "refs/heads/main"),
          ),
        ).toBe(false);

        // The control: same repo, same invocation, handoff absent — it ticks.
        // Without this the refusal above could be any of this fixture's
        // failures wearing exit 1.
        const control = await runCli(repo.dir, ["tick", "--phase", "probe"]);

        expect(control.code).toBe(0);
        expect(control.out).not.toContain("names no pid");
        expect(existsSync(marker)).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a tick refuses a tip-claim handoff whose value is not the decimal pid the supervisor writes",
    async () => {
      const repo = await makeScratchRepo("flume-tick-handoff-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));

        // Each one `Number` decoded into a value no claim file's first line
        // can match — a pid nothing bears, silently read as this run's own.
        for (const raw of ["not-a-pid", "0", "-1", "12.5", " 12 "]) {
          const r = await runCli(repo.dir, ["tick", "--phase", "probe"], {
            ...hermeticEnv(),
            FLUME_TIP_CLAIM_HELD: raw,
          });

          expect(r.code, raw).toBe(1);
          expect(r.out, raw).toContain(`'${raw}'`);
          expect(r.out, raw).toContain("names no pid");
          expect(existsSync(marker), raw).toBe(false);
        }
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

describe("flume loop — a signalled run takes down its whole tick tree (spec/loop.md \"The loop lock and the tip claim\")", () => {
  afterEach(async () => {
    await reapAll(signalledPids.splice(0));
  });

  /**
   * What the lock *says*, beside the arms below about what it releases. The
   * statement is the real supervisor's own — a live `flume loop`, mid-tick,
   * read off disk before anything signalled it — so nothing here re-authors
   * the writer's vocabulary (`.claude/rules/engineering.md`, *A seam gate
   * reads what the real writer wrote*).
   *
   * Line one is the compatibility claim and line two is the new fact: every
   * liveness reader takes the pid where it has always been, and the one
   * reader that needs the run's start reads an instant the supervisor stated
   * rather than the file's mtime, which no writer contracts.
   */
  it(
    "the loop lock records the pid on the first line and the claim instant on the second",
    async () => {
      const before = Date.now();
      const run = await signalledLoopRun({});
      try {
        const [pidLine, atLine, ...rest] = run.lockStatement.split("\n");

        // Line one, and the pid is the *whole* of it: a reader taking the
        // file entire no longer gets a number, which is the break this shape
        // costs across versions (`docs/MIGRATING-0.17.md`).
        expect(pidLine).toBe(String(run.supervisorPid));
        expect(Number(run.lockStatement)).toBeNaN();

        // Line two: an instant, round-tripping as ISO-8601, dated inside this
        // run's own window rather than at the epoch or at a default 0.
        expect(atLine).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
        const atMs = Date.parse(atLine ?? "");
        expect(atMs).toBeGreaterThanOrEqual(before - 1_000);
        expect(atMs).toBeLessThanOrEqual(Date.now() + 1_000);

        // Two lines and a trailing newline — nothing further for a reader to
        // take a third fact from.
        expect(rest).toEqual([""]);

        // Non-vacuity, and what makes line one's pid the supervisor's rather
        // than a number this suite parsed out of a file and compared to
        // itself: the driver signalled exactly that pid, and the run it
        // spawned ended. A first line naming anything else leaves the parked
        // tick running and this wait blows the case's budget.
        await run.exited;
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a signalled `flume loop` leaves no tick child alive against the state root whose claim it released",
    async () => {
      const run = await signalledLoopRun({});
      try {
        await run.exited;

        // The run ended through the signal path rather than by reaching
        // `--max` — which is what makes the absences below a teardown.
        expect(run.out()).toContain("signalled; stopping after");
        // The supervisor released both guards...
        expect(existsSync(run.loopPidPath)).toBe(false);
        expect(existsSync(run.claimPath)).toBe(false);
        // ...and took the writer they were held for with it. The tick child
        // was reaped before the release, so this is a settled fact, not a
        // race: no wait stands between the parent's exit and this read.
        expect(processAlive(run.parkedPid)).toBe(false);
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  /**
   * spec/loop.md "Crash equals stop", *A run records how it ended*: a hangup is
   * the same event a SIGTERM is, one keystroke further away — the operator's
   * terminal closed instead of their Ctrl-C. Under node's default disposition it
   * ended the supervisor outright, so the lock and the claim stood until a
   * liveness probe happened to catch the pid dead and the run recorded nothing.
   *
   * Driven exactly as the SIGTERM arms above are, through the same helper with
   * one option changed — which is what makes "the same teardown" the claim
   * rather than a second sequence that resembles it — and the run's own record
   * is read back through the real reader to name which signal the teardown saw.
   */
  it.skipIf(process.platform === "win32")(
    "a SIGHUP ends the run through the same teardown as SIGTERM",
    async () => {
      const run = await signalledLoopRun({ signal: "SIGHUP" });
      try {
        await run.exited;

        // The teardown ran — the run ended on the signal rather than by
        // reaching `--max`...
        expect(run.out()).toContain("signalled; stopping after");
        // ...dropped both guards it held...
        expect(existsSync(run.loopPidPath)).toBe(false);
        expect(existsSync(run.claimPath)).toBe(false);
        // ...and took the writer they were held for with it.
        expect(processAlive(run.parkedPid)).toBe(false);

        // And the run said so on disk, naming the signal the handler received:
        // a record carrying `SIGTERM` here would mean the name was inferred
        // from the sequence rather than stated by the handler that took it.
        const read = readRunEnd(run.flumeDir);
        expect(read.kind).toBe("read");
        if (read.kind !== "read") throw new Error("unreachable: asserted above");
        expect(read.record.reason).toBe("signal");
        expect(read.record.signal).toBe("SIGHUP");
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a signalled `flume loop` leaves nothing the tick child spawned alive against the state root it released",
    async () => {
      const run = await signalledLoopRun({ grandchild: true });
      try {
        await run.exited;

        // Non-vacuity: the grandchild is a third process, neither the tick
        // child nor the supervisor — the one a kill aimed at the direct child
        // never reaches.
        expect(run.grandchildPid).toBeDefined();
        expect(run.grandchildPid).not.toBe(run.parkedPid);

        expect(existsSync(run.loopPidPath)).toBe(false);
        expect(existsSync(run.claimPath)).toBe(false);
        expect(processAlive(run.parkedPid)).toBe(false);
        // The group signal reaches every member at once, but they exit
        // independently — the tick child's own exit orders nothing about what
        // it spawned — so this one death is awaited rather than read off the
        // supervisor's exit instant. Without the group it never comes: the
        // agent is reparented to init and parks out the budget.
        await waitFor(
          `the agent the tick child spawned (pid ${run.grandchildPid}) to go with the tree`,
          () => (processAlive(run.grandchildPid!) ? undefined : "gone"),
        );
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "an agent that swallows SIGTERM for the whole grace is dead when a signalled loop's run ends",
    async () => {
      // Non-vacuity for the split below: the supervisor's grace must be far
      // enough under the tick's that a run bounded by it could not be mistaken
      // for one that waited the tick out.
      expect(DECLARED_GRACE_MS * 4).toBeLessThan(TICK_GRACE_MS);

      const run = await signalledLoopRun({
        agent: "spawned",
        ignoreSigterm: true,
        killGraceMs: TICK_GRACE_MS,
        supervisorGraceMs: DECLARED_GRACE_MS,
      });
      try {
        await run.exited;

        // The run ended through the signal path, and both guards are down.
        expect(run.out()).toContain("signalled; stopping after");
        expect(existsSync(run.loopPidPath)).toBe(false);
        expect(existsSync(run.claimPath)).toBe(false);

        // The agent leads a process group of its own, so the supervisor's
        // signal never reached it and only the tick child's escalation — at
        // the grace the *tick* resolved — could end it. A supervisor holding a
        // grace of its own escalates first, against the group it *can* reach:
        // the child dies at that instant, its own escalation never fires, and
        // this process is reparented and writing under the root whose guards
        // just dropped.
        expect(processAlive(run.parkedPid)).toBe(false);
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a signalled loop still holds its lock and tip claim past the declared grace while its wedged tick child lives",
    async () => {
      // Non-vacuity for the wait below: it must leave room for a supervisor
      // that bounded its own wait by the declared grace to escalate, release
      // and exit several times over inside it.
      expect(WEDGED_HOLD_MS).toBeGreaterThan(DECLARED_GRACE_MS * 4);

      const run = await signalledLoopRun({
        wedged: true,
        killGraceMs: DECLARED_GRACE_MS,
      });
      try {
        await delay(WEDGED_HOLD_MS);

        // This chain's agent never settles on the tick's abort, so the child
        // cannot finish its own release — and the supervisor holds rather
        // than dropping the guards over a live writer. The operator kills the
        // child, and the next acquirer's liveness probe reclaims the claim;
        // that is the cost the section names, in place of a timer that would
        // orphan the tree instead.
        expect(processAlive(run.parkedPid)).toBe(true);
        expect(processAlive(run.supervisorPid)).toBe(true);
        expect(existsSync(run.loopPidPath)).toBe(true);
        expect(existsSync(run.claimPath)).toBe(true);
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a signalled loop logs the wait it is entering before its tick tree is down, naming the grace",
    async () => {
      // Non-vacuity for the number below: a supervisor naming the engine's
      // own default would satisfy a `toContain` over any grace that happened
      // to equal it, so the declared one must differ from it.
      expect(DECLARED_GRACE_MS).not.toBe(DEFAULT_KILL_GRACE_MS);

      // Wedged, so the child never exits and the run never ends: everything
      // read below is read while the tree the line is about is still up,
      // which is what makes this "before" rather than "afterwards".
      const run = await signalledLoopRun({
        wedged: true,
        killGraceMs: DECLARED_GRACE_MS,
      });
      try {
        const line = await waitFor(
          "the supervisor to announce the wait it is entering",
          () =>
            run
              .out()
              .split("\n")
              .find((l) => l.includes("signalled; waiting for")),
        );

        // The child and the supervisor are both still there — the line is
        // the operator's account of a wait in progress, not a summary of one
        // that ended. (`signalled; stopping after` is printed only once the
        // child has been reaped, which here never happens.)
        expect(processAlive(run.parkedPid)).toBe(true);
        expect(processAlive(run.supervisorPid)).toBe(true);
        // The bound the wait ends under, named rather than left to a lookup:
        // the grace this chain declares and the knob that declares it.
        expect(line).toContain(`${DECLARED_GRACE_MS}ms`);
        expect(line).toContain("supervisorPolicy.killGraceMs");
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * A chain whose agent is the shipped `claudeCode` provider
 * (`src/claudeCode.ts`)
 * pointed at a node one-liner instead of the real binary — so the bare tick
 * below drives the engine's own spawn and teardown rather than a fixture's
 * imitation of them (`.claude/rules/engineering.md`, *A seam gate reads what
 * the real writer wrote*). The flags that would otherwise ride the argv are
 * declared off, leaving `-p <script>`, which is `node -p`.
 *
 * The script is the agent: it reports the pid of the process `claude` would
 * have been, and parks. Its arms mirror the loop driver's above:
 *
 * - `grandchildPidPath` — the agent spawns a parked process of its own, the
 *   one a kill aimed at the agent process alone never reaches (the shape the
 *   tools and MCP servers a real `claude` spawns take).
 * - `ignoreSigterm` — the agent installs a SIGTERM handler that does nothing,
 *   so only an escalation can end it. Installed before the pid is reported,
 *   which makes that report the readiness event.
 * - `killGraceMs` — declared on `supervisorPolicy`, the grace the tick is to
 *   bound its wait by.
 * - `supervisorGraceMs` — a *second* grace, declared only where a `flume
 *   loop` supervisor resolves this chain: its own process, which the tick
 *   child's `FLUME_TIP_CLAIM_HELD` marks apart (spec/loop.md, "The loop lock
 *   and the tip claim"). The knob is per-tick, so a live chain declares one
 *   number and both processes would read it — which leaves "whose grace ended
 *   the tree" unobservable, the two timers being the same number a few
 *   milliseconds apart. Splitting them is what makes the answer readable: a
 *   supervisor bounding its own wait by this one kills its child long before
 *   the tick's escalation could reach the agent.
 *
 * The park outlasts `SPAWN_BUDGET_MS` deliberately, for the same reason the
 * loop driver's does: a tree that is never taken down must red its case on
 * the budget rather than outliving the wait and passing as a teardown.
 */
function bareTickAgentChainSrc(
  agentPidPath: string,
  opts: {
    grandchildPidPath?: string;
    ignoreSigterm?: boolean;
    killGraceMs?: number;
    supervisorGraceMs?: number;
  } = {},
): string {
  const PARKED_GRANDCHILD = "setInterval(() => {}, 1000);";
  const script =
    `const fs = require("node:fs");\n` +
    (opts.ignoreSigterm === true ? `process.on("SIGTERM", () => {});\n` : ``) +
    (opts.grandchildPidPath !== undefined
      ? `const kid = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(PARKED_GRANDCHILD)}], { stdio: "ignore" });\n` +
        `fs.writeFileSync(${JSON.stringify(opts.grandchildPidPath)}, String(kid.pid));\n`
      : ``) +
    `fs.writeFileSync(${JSON.stringify(agentPidPath)}, String(process.pid));\n` +
    `setInterval(() => {}, 600000);\n`;
  return (
    `import { claudeCode } from ${JSON.stringify(AGENT_SRC_PATH)};\n` +
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: "probe",\n` +
    `    description: "signalled-bare-tick probe",\n` +
    `    promptPath: "prompts/prompt.md",\n` +
    `    concurrency: "singleton",\n` +
    `    writablePaths: ["**"],\n` +
    `    gates: [],\n` +
    `    handoff: () => [],\n` +
    `  }],\n` +
    `  humanOnly: [],\n` +
    (opts.killGraceMs !== undefined
      ? `  supervisorPolicy: { killGraceMs: ` +
        (opts.supervisorGraceMs !== undefined
          ? // Load time, per resolving process: the tick child is the one the
            // runner told the claim is held, so the other reader is the
            // supervisor.
            `process.env.FLUME_TIP_CLAIM_HELD ? ${opts.killGraceMs} : ${opts.supervisorGraceMs}`
          : `${opts.killGraceMs}`) +
        ` },\n`
      : ``) +
    `},\n` +
    `agent: claudeCode({\n` +
    `  binary: process.execPath,\n` +
    `  dangerouslySkipPermissions: false,\n` +
    `  inheritUserMcp: true,\n` +
    // The binary here is node, not `claude`, and `-p` makes the next word the
    // expression it evaluates: both inheritance knobs are on so the adapter
    // adds no flag of its own between `-p` and the script below.
    `  inheritUserSettings: true,\n` +
    `  extraArgs: [${JSON.stringify(script)}],\n` +
    `}) });\n`
  );
}

/**
 * Drive a real bare `flume tick` to an agent parked mid-invocation and SIGTERM
 * the tick — the shape every arm below shares. Returns the pids it observed,
 * the output collected so far, the exit as a promise, and the cleanup its
 * caller owns.
 *
 * The exit is handed over rather than awaited here, as the loop driver above
 * hands its own over: an arm whose subject is what the tick *says* while its
 * agent is still up has no exit to wait for — a tick holding its declared
 * grace over an agent that swallows the SIGTERM is exactly the wait that arm
 * reads.
 *
 * The signal targets the pid recorded in the tip claim rather than the
 * spawned process's own: tsx re-execs itself into a second node process, so
 * the spawned handle is the bootstrapper's, and the process that took the
 * claim — and installed the handlers — is the one an operator's SIGTERM finds
 * in production. That file is also the readiness event for the claim half:
 * its content proves the claim is held at the moment the signal lands, which
 * is what makes its absence afterwards a release.
 */
async function signalledBareTickRun(opts: {
  grandchild?: boolean;
  ignoreSigterm?: boolean;
  killGraceMs?: number;
}): Promise<{
  agentPid: number;
  grandchildPid: number | undefined;
  claimPath: string;
  exited: Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>;
  out: () => string;
  cleanup: () => Promise<void>;
}> {
  const repo = await makeScratchRepo("flume-cli-repo-", "main");
  const scratch = await mkTempDir("flume-signalled-tick-");
  let agentPid: number | undefined;
  let grandchildPid: number | undefined;
  let tick: ReturnType<typeof spawn> | undefined;
  // Recorded lazily as each pid is learned, as the loop driver above records
  // its own, and for the same two reasons: the hook can finish a teardown
  // this function never reached, and this run's cleanup reaps the tick
  // process the tsx handle is not rather than a hand-kept second list.
  const mine: (number | undefined)[] = [];
  const record = <T extends number | undefined>(pid: T): T => {
    signalledPids.push(pid);
    mine.push(pid);
    return pid;
  };
  const cleanup = async (): Promise<void> => {
    await reapAll(mine);
    await rm(scratch, { recursive: true, force: true });
    await repo.cleanup();
  };
  try {
    const agentPidPath = join(scratch, "agent.pid");
    const grandchildPidPath = join(scratch, "grandchild.pid");
    await writeRepoConfig(
      repo.dir,
      bareTickAgentChainSrc(agentPidPath, {
        ...(opts.grandchild === true ? { grandchildPidPath } : {}),
        ...(opts.ignoreSigterm === true ? { ignoreSigterm: true } : {}),
        ...(opts.killGraceMs !== undefined
          ? { killGraceMs: opts.killGraceMs }
          : {}),
      }),
    );
    new Baton(join(repo.dir, ".flume")).wake("probe");

    tick = spawn(process.execPath, [TSX_CLI, CLI, "tick"], {
      cwd: repo.dir,
      env: hermeticEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    record(tick.pid);
    tick.stdout?.on("data", (d: Buffer) => (out += d));
    tick.stderr?.on("data", (d: Buffer) => (out += d));

    const claimPath = tipClaimPath(
      await gitCommonDir(repo.dir),
      "refs/heads/main",
    );
    const tickPid = record(
      (
        await waitFor(
          `the bare tick to record its pid in the tip claim at ${claimPath}`,
          () => pidClaimIn(claimPath),
        )
      ).pid,
    );
    // The event every arm turns on: an agent parked mid-invocation, past the
    // tick's claim and past its signal handlers. The script writes this last,
    // so it also reports the grandchild and the SIGTERM handler above it as
    // already in place.
    agentPid = record(
      Number(
        await waitFor(
          `the tick's agent to record its pid at ${agentPidPath}`,
          () => fileWithContent(agentPidPath),
        ),
      ),
    );
    if (opts.grandchild === true) {
      grandchildPid = record(Number(readFileSync(grandchildPidPath, "utf8")));
    }
    // Non-vacuity: the subject of every teardown assertion below must be a
    // live *other* process at the moment the signal lands, or "nothing of the
    // tree is alive" is green over a tree that never ran.
    expect(agentPid).not.toBe(tickPid);
    expect(processAlive(agentPid)).toBe(true);

    const exited = new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolveExit) => {
      tick?.on("exit", (code, signal) => resolveExit({ code, signal }));
    });
    process.kill(tickPid, "SIGTERM");

    return {
      agentPid,
      grandchildPid,
      claimPath,
      exited,
      out: () => out,
      cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

/**
 * The bare tick's half of the guarantee the loop arms above pin: a tick that
 * takes the claim itself starts an agent, that agent spawns tools of its own,
 * and all of them write under the state root the claim protects — so a
 * handler that drops the claim and exits leaves the next acquirer a root with
 * a live writer inside it. `flume loop`'s supervisor takes a tick tree down
 * by signalling its group and waiting for it; a bare tick owes its agent tree
 * the same (spec/loop.md, "The loop lock and the tip claim").
 *
 * win32 has no process group to signal and maps SIGTERM to TerminateProcess,
 * which runs no handler at all — release-on-signal is a POSIX guarantee and
 * the cross-platform one is stale-reclaim, as the loop arms above declare.
 * Every arm here states that skip rather than passing silently.
 */
describe("flume tick — a signalled bare tick takes its agent down (spec/loop.md \"The loop lock and the tip claim\")", () => {
  afterEach(async () => {
    await reapAll(signalledPids.splice(0));
  });

  it.skipIf(process.platform === "win32")(
    "a signalled bare `flume tick` leaves nothing its agent spawned alive when the tip claim drops",
    async () => {
      const run = await signalledBareTickRun({ grandchild: true });
      try {
        await run.exited;

        // Non-vacuity: the grandchild is a third process, neither the tick
        // nor the agent — the one a kill aimed at the agent process never
        // reaches.
        expect(run.grandchildPid).toBeDefined();
        expect(run.grandchildPid).not.toBe(run.agentPid);

        // The claim is released...
        expect(existsSync(run.claimPath)).toBe(false);
        // ...and the agent it was held for is already gone when it is: the
        // invocation settles on that process's exit, so this is a settled
        // fact read after the tick's own exit, not a race.
        expect(processAlive(run.agentPid)).toBe(false);
        // The group signal reaches every member at once, but they exit
        // independently — the agent's own exit orders nothing about what it
        // spawned — so this one death is awaited rather than read off the
        // tick's exit instant. Without the group it never comes: the
        // grandchild is reparented to init and parks out the budget.
        await waitFor(
          `the process the agent spawned (pid ${run.grandchildPid}) to go with the tree`,
          () => (processAlive(run.grandchildPid!) ? undefined : "gone"),
        );
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a bare tick whose agent ignores SIGTERM kills it after the declared grace rather than exiting over a live writer",
    async () => {
      // Non-vacuity for the number read below: a tick naming the engine's
      // own default would satisfy a `toContain` over any grace that happened
      // to equal it, so the declared one must differ from it.
      expect(DECLARED_GRACE_MS).not.toBe(DEFAULT_KILL_GRACE_MS);

      const run = await signalledBareTickRun({
        ignoreSigterm: true,
        killGraceMs: DECLARED_GRACE_MS,
      });
      try {
        // Which grace bounded the wait, read off the tick's own account of
        // entering it rather than off how long it took — the same line the
        // announcement arm below reads. It is printed as the wait opens, so
        // it is collected whether the escalation has landed yet or not, and
        // nothing here is sized for how fast the host gets there.
        const line = await waitFor(
          "the tick to announce the wait it is entering",
          () =>
            run
              .out()
              .split("\n")
              .find((l) => l.includes("signalled; waiting for")),
        );

        await run.exited;

        // The agent swallowed the SIGTERM and would have parked past this
        // case's whole budget, so reaching here at all is the escalation.
        expect(processAlive(run.agentPid)).toBe(false);
        expect(existsSync(run.claimPath)).toBe(false);
        // And the wait that escalation ended was the one this chain declared,
        // named with the knob that declared it: a tick falling back to the
        // engine default announces a different number and reds here.
        expect(line).toContain(`${DECLARED_GRACE_MS}ms`);
        expect(line).toContain("supervisorPolicy.killGraceMs");
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a signalled bare `flume tick` exits 143",
    async () => {
      const run = await signalledBareTickRun({});
      try {
        // 128 + SIGTERM, the handler's own exit — not a death by the signal
        // itself, which would leave the claim standing and report `signal`
        // here instead.
        const { code, signal } = await run.exited;
        expect({ code, signal }).toEqual({ code: 143, signal: null });
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a signalled bare tick logs the wait it is entering before its agent tree is down, naming the grace",
    async () => {
      // Non-vacuity for the number below: a tick naming the engine's own
      // default would satisfy a `toContain` over any grace that happened to
      // equal it, so the declared one must differ from it.
      expect(ANNOUNCED_GRACE_MS).not.toBe(DEFAULT_KILL_GRACE_MS);

      // The agent swallows the SIGTERM and the declared grace outlasts this
      // whole case, so the escalation cannot land while the line is read:
      // everything below is read with the tree the line is about still up,
      // which is what makes this "before" rather than "afterwards".
      const run = await signalledBareTickRun({
        ignoreSigterm: true,
        killGraceMs: ANNOUNCED_GRACE_MS,
      });
      try {
        const line = await waitFor(
          "the tick to announce the wait it is entering",
          () =>
            run
              .out()
              .split("\n")
              .find((l) => l.includes("signalled; waiting for")),
        );

        // The agent is still there, and so is the claim the tick releases
        // only once that agent is gone — the line is the operator's account
        // of a wait in progress, not a summary of one that ended.
        expect(processAlive(run.agentPid)).toBe(true);
        expect(existsSync(run.claimPath)).toBe(true);
        // The bound the wait ends under, named rather than left to a lookup:
        // the grace this chain declares and the knob that declares it.
        expect(line).toContain(`${ANNOUNCED_GRACE_MS}ms`);
        expect(line).toContain("supervisorPolicy.killGraceMs");
      } finally {
        await run.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * A chain that records every application of its factory: one byte appended to
 * `countPath` per call, so a process's count is that file's length.
 *
 * The append sits in the factory body because *factory applications* are the
 * count this case exists to see, and that is the number the engine decides:
 * `loadChainModule` (`src/chainLoad.ts`) applies the factory on every call it
 * completes, so a second resolve in one process reads 2 here and the arm
 * stays reachable. A module-scope append would count module evaluations
 * instead — the loader's answer, not the engine's — and in the CommonJS
 * context this fixture's root sits in, no manifest above it, a second load of
 * a chain.ts that still compiles re-evaluates nothing
 * (`.claude/rules/platform-facts.md`, *A plain `import()` is pinned;
 * `tsImport` re-reads*), so that spelling would read 1 over the very second
 * resolve this case is here to catch.
 */
function factoryCountingChainSrc(countPath: string): string {
  return (
    `import { appendFileSync } from "node:fs";\n` +
    `export default () => {\n` +
    `  appendFileSync(${JSON.stringify(countPath)}, "x");\n` +
    `  return { chain: {\n` +
    `    phases: [{\n` +
    `      name: "probe",\n` +
    `      description: "",\n` +
    `      promptPath: "prompts/prompt.md",\n` +
    `      concurrency: "singleton",\n` +
    `      writablePaths: ["**"],\n` +
    `      gates: [],\n` +
    `      handoff: () => [],\n` +
    `    }],\n` +
    `    humanOnly: [],\n` +
    `  } };\n` +
    `};\n`
  );
}

/**
 * `.claude/rules/engineering.md` *A fact the engine holds is reported, never
 * rediscovered*: a `flume tick` reads the grace its signal handler announces
 * off `Dispatcher.agentKillGraceMs` rather than resolving a chain of its own
 * beside the one `tick` resolves. The count is what holds that — the
 * handler's line is pinned above, and a second resolve beneath it would print
 * the very same number.
 */
describe("flume tick — one chain application per process (ONE-CHAIN-APPLICATION-PER-TICK-PROCESS)", () => {
  it(
    "a bare flume tick applies the chain factory once for the process",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      // Outside the repo: the count is the subject, never something the tick
      // could read as a working-tree change of its own.
      const scratch = await mkTempDir("flume-factory-count-");
      try {
        const countPath = join(scratch, "applications");
        await writeRepoConfig(repo.dir, factoryCountingChainSrc(countPath));

        // Nothing awake, so the tick hibernates without invoking an agent:
        // what is left is exactly the applications the process itself makes.
        const r = await runCli(repo.dir, ["tick"]);

        expect(r.code).toBe(0);
        expect(r.out).toContain("hibernating");
        // Read, never defaulted — an absent file is a tick that never applied
        // the factory at all, which reds here rather than passing as zero.
        expect(readFileSync(countPath, "utf8")).toBe("x");
      } finally {
        await rm(scratch, { recursive: true, force: true });
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * spec/loop.md "Exit codes — the run never lies to CI": `EX_IOERR` is
 * cross-cutting, and `flume tick` reaches it on two files. The state root at
 * bay discovery is the one the verb already classified; the verdict history
 * is this suite's subject — `writeTickVerdict` reads that log before
 * appending the tick's own record, and `readTickVerdicts` refuses a log that
 * is present and unreadable rather than answering "no history"
 * (src/tickVerdict.ts). Uncaught, that throw escaped to `main().catch` and
 * an operator read a raw stack and an exit 1 over a tick whose work had
 * already landed.
 *
 * Every arm is driven for real, once for the suite: two `flume tick` runs
 * that reach the two reads, and one `flume tick --help`, so the row an
 * operator reads is compared against the refusals the verb really takes
 * rather than against a hand copy (`.claude/rules/engineering.md`, *A seam
 * gate reads what the real writer wrote*).
 */
describe("flume tick — EX_IOERR over an unreadable verdict history (spec/loop.md \"Exit codes — the run never lies to CI\")", () => {
  let repo: ScratchRepo;
  /** The tick that recorded cleanly, before the history was denied. */
  let recorded: { out: string; code: number };
  /** Whether that tick left a history log behind — the denial's subject. */
  let historyRecorded = false;
  /** The same tick again, over a history denied at its own read path. */
  let refused: { out: string; code: number };
  /** A tick whose bay discovery cannot stat the state root. */
  let undiscoverable: { out: string; code: number };
  /** What `flume tick --help` really printed. */
  let helpOut = "";

  beforeAll(async () => {
    repo = await makeScratchRepo("flume-tick-verdict-io-", "main");
    await writeRepoConfig(repo.dir, stubbedAgentChainSrc());
    const flumeDir = join(repo.dir, ".flume");

    new Baton(flumeDir).wake("probe");
    recorded = await runCli(repo.dir, ["tick"]);
    historyRecorded = existsSync(tickVerdictsLogPath(flumeDir));

    // Denied at the read path itself (`tests/helpers/denial.ts`): the stat
    // still finds the entry and the read fails non-ENOENT, which is the
    // split `readTickVerdicts` must refuse on. The phase is woken again
    // because the chain's handoff declares nothing.
    denyFile(tickVerdictsLogPath(flumeDir));
    new Baton(flumeDir).wake("probe");
    refused = await runCli(repo.dir, ["tick"]);

    // The other file the row names, in a fixture of its own: a
    // self-referential state root raises ELOOP at the first stat bay
    // discovery makes, which no chain load or baton read is reached past.
    const bay = await mkFixtureRoot("flume-tick-bay-io-");
    try {
      // The root plants a real bay of its own; this arm's subject is a bay
      // that cannot be stat'd at all, so the planted one is replaced rather
      // than nested under.
      const bayPath = join(bay, STATE_ROOT_DIRNAME);
      await rm(bayPath, { recursive: true, force: true });
      await symlink(STATE_ROOT_DIRNAME, bayPath);
      undiscoverable = await runCli(bay, ["tick"]);
    } finally {
      await rm(bay, { recursive: true, force: true });
    }

    helpOut = (await runCli(process.cwd(), ["tick", "--help"])).out;
  }, SPAWN_BUDGET_MS);

  afterAll(async () => {
    await repo?.cleanup();
  });

  it("flume tick exits 74 when the verdict history is present and unreadable", () => {
    // Non-vacuity: the same chain over a readable history ran its phase and
    // recorded one, so the refusal below is the denial's and not a tick that
    // never got as far as its own verdict (`.claude/rules/engineering.md`,
    // *A green verdict is proven non-vacuous*).
    expect(recorded.code).toBe(0);
    expect(recorded.out).toMatch(/tick → probe/);
    expect(historyRecorded).toBe(true);

    expect(refused.code).toBe(EX_IOERR);
  });

  it("flume tick's verdict refusal names the history file and says the tick's own work already landed", () => {
    expect(refused.code).toBe(EX_IOERR);
    // The engine's own name for the artifact, never a second spelling here.
    expect(refused.out).toContain(STATE_ROOT_NAMES.tickVerdictsLog);
    expect(refused.out).toContain("failed to read");
    // And what 74 does not mean: the phase ran and its summary is in this
    // same output, so the refusal has work to disclaim.
    expect(refused.out).toMatch(/tick → probe/);
    expect(refused.out).toContain("already landed");
  });

  it("flume tick --help names exit 74 and the files that reach it", () => {
    // Both arms reached their read for real, so the row is compared against
    // causes the verb really has.
    expect(undiscoverable.code).toBe(EX_IOERR);
    expect(undiscoverable.out).toContain("bay discovery");
    expect(refused.code).toBe(EX_IOERR);

    const row = helpExitCodeRow(helpOut, EX_IOERR);
    // Each file as the row spells it — the separator is the help text's,
    // never this host's, since these are paths the page writes and not paths
    // this process composed. The state root is read as its own backticked
    // token, so the log's own path cannot stand in for it.
    expect(row).toContain(`\`${STATE_ROOT_DIRNAME}\``);
    expect(row).toContain(
      `${STATE_ROOT_DIRNAME}/${STATE_ROOT_NAMES.tickVerdictsLog}`,
    );
    // The read is this row's, not the block's: the neighbouring rows carry
    // causes of their own, and a reader handing back everything would pass
    // here over a 74 row that named nothing.
    expect(row).not.toContain("Mount-dead");
  });
});

/**
 * The other half of bay discovery's `EX_IOERR`: the walk answers the nearest
 * `.flume` without consulting git, so a bay planted below the working-tree
 * root resolves a `repoRoot` git has never heard of. Every path composed from
 * it — `stateRootRel`, the fence globs, the queue pathspec — then names files
 * in an alphabet git does not use, and each read comes back empty rather than
 * wrong, which is the silence `.claude/rules/engineering.md`, *Loud or
 * nothing* refuses.
 *
 * Driven through a real repository with a real nested bay, and paired with
 * the same verb at the top level so the refusal is the disagreement's and not
 * a fixture that could never have answered (`.claude/rules/engineering.md`,
 * *A green verdict is proven non-vacuous*).
 */
it(
  "flume refuses a bay root that is not the git top-level rather than composing paths against it",
  async () => {
    const repo = await makeScratchRepo("flume-nested-bay-", "main");
    try {
      const nestedBayRoot = join(repo.dir, "sub");
      await mkdir(join(nestedBayRoot, STATE_ROOT_DIRNAME), { recursive: true });

      const refused = await runCli(nestedBayRoot, ["status"]);
      expect(refused.code).toBe(EX_IOERR);
      // Both roots, and the top-level as a token of its own: the nested bay
      // carries the top-level as a path prefix, so a bare `toContain` on it
      // would hold over an output that named only the bay. Every mention of
      // the bay is struck first, and the top-level must still be there.
      expect(refused.out).toContain(nestedBayRoot);
      expect(refused.out.split(nestedBayRoot).join("")).toContain(repo.dir);

      // Non-vacuity: the same verb over the same repository, run where the
      // bay and git agree, answers rather than refusing — so the code above
      // is the disagreement's.
      const answered = await runCli(repo.dir, ["status"]);
      expect(answered.code).toBe(0);
      expect(answered.out).toContain("hibernating");
    } finally {
      await repo.cleanup();
    }
  },
  SPAWN_BUDGET_MS,
);

describe("flume loop — stop flag refuses at start (spec/loop.md \"Graceful stop — the stop flag\")", () => {
  it(
    "refuses before any tick, exit 1, naming the flag path — no lock taken, no tick runs",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flumeDir = join(repo.dir, ".flume");
        const stopPath = join(flumeDir, "stop");
        await mkdir(flumeDir, { recursive: true });
        await writeFile(stopPath, "", "utf8");

        const r = await runCli(repo.dir, ["loop", "--max", "3"]);

        expect(r.code).toBe(1);
        expect(r.out).toContain(stopPath);
        expect(r.out).toContain("refuses");
        expect(r.out).not.toContain("reached --max");
        // The refusal fires before the loop lock is ever taken.
        expect(existsSync(join(flumeDir, "loop.pid"))).toBe(false);
        // The flag itself survives untouched — no unstop verb.
        expect(existsSync(stopPath)).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it("`flume loop` refuses naming the error when the stop flag is present but unstattable, instead of starting a run over it", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      const flumeDir = join(repo.dir, ".flume");
      const stopPath = join(flumeDir, "stop");
      await mkdir(flumeDir, { recursive: true });
      // ELOOP, the non-ENOENT stat failure `existsSync` reads as absent —
      // which starts a run over an unacknowledged stop, the one outcome this
      // guard exists to rule out (spec/loop.md "Graceful stop — the stop
      // flag").
      await symlink("stop", stopPath);

      const r = await runCli(repo.dir, ["loop", "--max", "3"]);

      expect(r.code).toBe(EX_IOERR);
      expect(r.out).toContain("loop refuses");
      expect(r.out).toContain(stopPath);
      expect(r.out).toContain("failed to stat");
      // No run started: the refusal fires before the loop lock is taken,
      // and no tick ever ran.
      expect(existsSync(join(flumeDir, "loop.pid"))).toBe(false);
      expect(r.out).not.toContain("reached --max");
      expect(r.out).not.toMatch(/tick \u2192/);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it(
    "flume tick ignores the flag and runs normally",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, stubbedAgentChainSrc());
        const flumeDir = join(repo.dir, ".flume");
        await writeFile(join(flumeDir, "stop"), "", "utf8");
        new Baton(flumeDir).wake("probe");

        const r = await runCli(repo.dir, ["tick"]);

        expect(r.code).toBe(0);
        expect(r.out).toMatch(/tick → probe/);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a relocated state root refuses at start too, on its own stop flag",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const relocated = join(repo.dir, "state");
        await mkdir(relocated, { recursive: true });
        const stopPath = join(relocated, "stop");
        await writeFile(stopPath, "", "utf8");

        const r = await runCli(repo.dir, ["loop", "--max", "3"], {
          ...hermeticEnv(),
          FLUME_DIR: relocated,
        });

        expect(r.code).toBe(1);
        expect(r.out).toContain(stopPath);
        expect(r.out).not.toContain("reached --max");
        expect(existsSync(join(relocated, "loop.pid"))).toBe(false);
        // The refusal keys on the resolved root, not the bay: the bay's own
        // flag is absent and its lock was never taken.
        expect(existsSync(join(repo.dir, ".flume", "loop.pid"))).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

// spec/loop.md "Crash equals stop", *A merge moves trunk once*: the span and
// the ledger commit that ships it reach trunk in one fast-forward from a
// judged candidate, so a death mid-merge leaves either trunk untouched with a
// candidate for the startup sweep or the span shipped. No state exists between
// the two, so nothing marks one — the merge stage staked
// `<flumeDir>/merging/<slug>.json` around each pick and `flume loop` refused
// to start over a survivor (exit `78`), and both are gone. A marker a current
// engine never writes can only be residue of an older one, and refusing over
// it would wall every run in that state root forever while the startup sweep
// already reclaims what a dead run left.
describe("flume loop — a stale merging dir is not a refusal (spec/loop.md \"Crash equals stop\")", () => {
  it(
    "a loop start over a state root holding a stale merging dir runs rather than refusing",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, stubbedAgentChainSrc());
        const flumeDir = join(repo.dir, ".flume");
        // Awake, so the run has work to do: "runs rather than refusing" is
        // only a claim about a start that would otherwise tick.
        new Baton(flumeDir).wake("probe");
        // The state root exactly as an older engine's interrupted merge left
        // it — the marker an engine of that vintage wrote, in the layout it
        // wrote it in, spelled here because no accessor composes it any more.
        const stale = join(flumeDir, "merging");
        const markerPath = join(stale, "interrupted.json");
        await mkdir(stale, { recursive: true });
        await writeFile(
          markerPath,
          JSON.stringify({
            tag: "INTERRUPTED-ENTRY",
            branch: "flume/interrupted",
            baseSha: "0".repeat(40),
          }),
          "utf8",
        );

        const r = await runCli(repo.dir, ["loop", "--max", "1"]);

        // The run happened: a tick was dispatched past the point the refusal
        // used to be taken, which is ahead of both the ignore merge and the
        // startup sweep.
        expect(r.code).toBe(0);
        expect(r.out).toMatch(/tick → probe/);
        // And nothing about the residue reached the operator: no refusal
        // line, and no exit `78` for a state the engine cannot reach.
        expect(r.code).not.toBe(EX_TERMINAL_MISCONFIG);
        expect(r.out).not.toContain("loop refuses");
        // Nor did any verb touch it. The engine neither reads this directory
        // nor owns it any more, so it is the operator's to delete.
        expect(existsSync(markerPath)).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});
