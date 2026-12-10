/**
 * The Dispatcher, driven over real repositories: singleton ticks, handoff and holds, and the fanout basics: selection, refills, queue order, the supervisor policy knobs and worktree placement.
 *
 * One part of the Dispatcher suite, whose shared fixture and helpers are in
 * `tests/helpers/dispatcherSuite.ts`. Each part is a contiguous run of the
 * suite's blocks, so the subject above is where most of them sit, not a rule
 * every block obeys: search the parts for a case, don't infer its file.
 */

import { existsSync } from "node:fs";
import {
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  afterEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { z } from "zod";


import ts from "typescript";
import {
  Dispatcher,
  type DispatcherOptions,
  type TickOutcome,
} from "../src/Dispatcher.ts";
import { tickExitCode } from "../src/cliVerdict.ts";
import { PendingParseFailure as realPendingParseFailure } from "../src/PendingSchema.ts";
import type { Logger } from "../src/log.ts";
import {
  writeTickVerdict,
  tickVerdictPath,
  type TickVerdict,
} from "../src/tickVerdict.ts";
import { stampWorktree } from "../src/worktrees.ts";
import {
  DEFAULT_PENDING_REL,
  defaultStateRoot,
  stopFlagPath,
  worktreesBase,
} from "../src/paths.ts";
import { entryAttemptKey, priorAttemptPath } from "../src/priorAttempts.ts";
import type { Agent } from "../src/Agent.ts";
import { Baton } from "../src/Baton.ts";
import { WAVE_WIDTH_FLOOR_REASON } from "../src/counted.ts";
import { shellGate } from "../src/builtinGates.ts";
import type { Gate } from "../src/Gate.ts";
import type {
  Chain,
  Phase,
  ShipContext,
  TickResult,
  WorktreeSetupContext,
} from "../src/Phase.ts";
import {
  CORE_ENTRY_FIELDS,
  DEFAULT_MAX_ENTRY_DEPTH,
  entryFileName,
  parsePendingQueue,
  type PendingEntry,
} from "../src/PendingSchema.ts";
import { readQueueOnDisk } from "../src/pendingLedger.ts";
import { type PriorAttempt } from "../src/Prompt.ts";
import { DEFAULT_KILL_GRACE_MS } from "../src/processTree.ts";
import * as git from "../src/git.ts";
import { waitFor } from "./helpers/waitFor.ts";
// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): both types are field types on the already-public
// TickVerdict/TickOutcome, so a chain author needs to be able to name them from
// the package entry point. This import fails tsc if either drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): PromptTemplateUnreadableError is the one wall the public
// readPhaseTemplate raises, so a caller holding it to report its promptPath /
// resolvedPath needs to name the type from the package entry point. This
// import fails tsc if it drops from src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): NoCommitMode is the field type of TickVerdict.noCommit /
// TickOutcome .noCommit / TickResult.noCommit, so a chain author needs to be
// able to name it from the package entry point. This import fails tsc if it
// drops from src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): PriorAttemptKeyspace is the field type of every PriorAttempt
// variant's .key, and QuarantinedTag the element type of
// TickResult.quarantinedTags, so a chain author needs to name both from the
// package entry point. These imports fail tsc if either drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): TickVerdictTiming is the element type of TickVerdict.timings, so
// a chain reading what a tick spent on gates and merges needs to name it from
// the package entry point. This import fails tsc if it drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): StakeLoss is the element type of TickVerdict.stakeLosses /
// TickResult.stakeLosses and PidClaim is the type of its `by`, so a chain
// reading which sibling took an entry needs to name both from the package
// entry point. These imports fail tsc if either drops from src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): EntryRefusalContext is what `Chain.refusesEntry` is handed, so a
// chain author declaring that predicate as a named function needs to name it
// from the package entry point. This import fails tsc if it drops from
// src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): RefillContext is what `Phase.shouldRefill` is handed and
// RefillsClosed is the type of TickResult.refillsClosed /
// TickVerdict.refillsClosed, so a chain declaring that predicate as a named
// function, or holding the tip it closed a wave at, needs to name both from
// the package entry point. These imports fail tsc if either drops from
// src/index.ts.
import type { RefillContext, RefillsClosed } from "../src/index.ts";

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): OrderContext is what `Chain.order` is handed beside the ready
// set and FilingTimes is the type of its `filedAt`, so a chain author
// declaring that policy as a named function, or handing the times to a helper
// of its own, needs to name both from the package entry point. These imports
// fail tsc if either drops from src/index.ts.
import type { FilingTimes, OrderContext } from "../src/index.ts";

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): slugify/priorAttemptPath are the chain-facing exported rule
// (spec/loop.md "Prior-outcome feedback to the retrying tick"), so a chain
// author needs to reach them from the package entry point, not just the module
// that defines each.
import {
  expectShippedTags,
  silent,
  throwsInAgentBodies,
} from "./helpers/dispatcherFixture.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
// The doubling chai's 40-char truncation forces, taken from its one home
// rather than spelled again here (`.claude/rules/platform-facts.md`, *chai
// truncates an inspected value in an assertion message at 40 characters*):
// a blown wait asserted as `toEqual([])` would red with its own message
// elided, which is the whole thing the record exists to carry.
import { SPAWN_BUDGET_MS, exec } from "./helpers/subprocess.ts";

import {
  commitEntryFile,
  commitEntryFiles,
  declareWorktreesBase,
  entryRef,
  fanoutAgent,
  fx,
  head,
  installDispatcherFixture,
  makeEntry,
  makePhase,
  phaseRef,
  probedFanoutAgent,
  queueDirOf,
  readPendingFromDisk,
  registeredWorktrees,
  rootsSeen,
  singleAgent,
  staticLoader,
  writeAndCommit,
  writePending,
} from "./helpers/dispatcherSuite.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

installDispatcherFixture();

describe("Dispatcher singleton — commit detected", () => {
  it("returns committed=true and the agent's new SHA, gates green", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/plan-output.ts", "ok\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.hibernated).toBe(false);
    expect(outcome.phaseName).toBe("plan");
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.commitSha).toBeDefined();
    expect(outcome.result?.commitSha).not.toBe(preHead);

    const trunkHead = await head(fx.repo);
    expect(outcome.result?.commitSha).toBe(trunkHead);
    expect(outcome.result?.gateResults.length).toBeGreaterThan(0);
    expect(outcome.result?.gateResults.every((g) => g.ok)).toBe(true);
    // writable-paths gate is auto-attached even when phase.gates is empty.
    expect(
      outcome.result?.gateResults.some((g) => g.gate === "writable-paths"),
    ).toBe(true);

    // A committed tick's verdict carries the same facts — no
    // interpretation, and `tags` is empty (a singleton phase has no entries).
    expect(outcome.verdict).toBeDefined();
    expect(outcome.verdict?.phaseName).toBe("plan");
    expect(outcome.verdict?.tags).toEqual([]);
    expect(outcome.verdict?.committed).toBe(true);
    expect(outcome.verdict?.noCommit).toBeUndefined();
    expect(outcome.verdict?.shippedTags).toEqual([]);
    // The phase's own single span — tagless (no entry to name), both shas
    // present so the commit is re-cherry-pickable from the verdict alone.
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        outcome: "merged",
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
    ]);
    expect(
      outcome.verdict?.gateResults.some((g) => g.gate === "writable-paths"),
    ).toBe(true);
  });

  it("reports committed=false (no commit) when the agent does nothing", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // Agent that never commits.
    const agent: Agent = {
      name: "noop",
      async invoke() {
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.commitSha).toBeUndefined();
    expect(await head(fx.repo)).toBe(preHead);
    expect(outcome.result?.gateResults).toEqual([]);
  });
});

// spec/worktrees.md "Singleton runs in a worktree": a singleton tick now
// provisions and runs in a `flume/<phase>` worktree, exactly the machinery a
// one-entry wave uses — provisioned before the agent runs, torn down
// (worktree + branch) after the merge step, regardless of outcome.
describe("Dispatcher singleton — runs in a flume/<phase> worktree (WORKTREE-CORE)", () => {
  async function branchIn(cwd: string): Promise<string> {
    const { stdout } = await exec(
      "git",
      ["rev-parse", "--abbrev-ref", "HEAD"],
      { cwd },
    );
    return stdout.trim();
  }

  it("agent runs on branch flume/<phase>, not the primary checkout; the branch is deleted and a tick's teardown leaves the repo's worktree registry holding only the primary checkout", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let observedCwd: string | undefined;
    let observedBranch: string | undefined;
    let registeredMidTick: string[] | undefined;
    const agent = singleAgent(async (cwd) => {
      observedCwd = cwd;
      observedBranch = await branchIn(cwd);
      // The worktree exists, mid-tick, alongside the primary checkout —
      // registered with git, not merely a directory on disk, so the
      // teardown verdict below is the absence of something really there.
      registeredMidTick = await registeredWorktrees();
      expect(existsSync(join(fx.repo, ".flume", "worktrees", "plan"))).toBe(
        true,
      );
      await writeAndCommit(cwd, "src/plan-output.ts", "ok\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    expect(observedCwd).not.toBe(fx.repo);
    expect(observedCwd).toContain(join(".flume", "worktrees", "plan"));
    expect(observedBranch).toBe("flume/primary/plan");

    // Teardown left git's worktree registry and the branch list clean —
    // same one-`rm` promise a fanout wave's worktree gives. The registry
    // named exactly the tick's worktree mid-run, and names only the
    // primary checkout now.
    expect(registeredMidTick).toEqual([
      resolve(join(fx.repo, ".flume", "worktrees", "plan")),
    ]);
    expect(await registeredWorktrees()).toEqual([]);
    expect(existsSync(join(fx.repo, ".flume", "worktrees", "plan"))).toBe(
      false,
    );
    const { stdout: branches } = await exec(
      "git",
      ["branch", "--list", "flume/primary/plan"],
      { cwd: fx.repo },
    );
    expect(branches.trim()).toBe("");
  });

  it("a singleton decline creates no worktree", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    // The two worktree hooks are the only witnesses a worktree ever
    // existed: teardown removes the directory and the branch, so a
    // post-tick `existsSync` cannot tell "never provisioned" from
    // "provisioned and cleaned up".
    let setupCalls = 0;
    let teardownCalls = 0;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      shouldRun: () => false,
      setupWorktree: async () => {
        setupCalls++;
        return undefined;
      },
      teardownWorktree: async () => {
        teardownCalls++;
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let invoked = false;
    const agent: Agent = {
      name: "must-not-run",
      async invoke() {
        invoked = true;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(invoked).toBe(false);
    expect(outcome.declined).toBe(true);
    expect(setupCalls).toBe(0);
    expect(teardownCalls).toBe(0);
    expect(existsSync(join(fx.repo, ".flume", "worktrees", "plan"))).toBe(
      false,
    );
    const { stdout: branches } = await exec(
      "git",
      ["branch", "--list", "flume/primary/plan"],
      { cwd: fx.repo },
    );
    expect(branches.trim()).toBe("");
  });

  it("an operator commit landing on trunk mid-tick is never touched — absorbed at merge like a wave's foreign commit, not soft-reset", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let operatorSha = "";
    const agent = singleAgent(async (cwd) => {
      // The operator commits straight to the primary checkout while the
      // agent is mid-tick in its own worktree — legal at every moment of a
      // run now that the two never share a ref (spec/worktrees.md
      // "Singleton runs in a worktree").
      await writeAndCommit(
        fx.repo,
        "src/operator.ts",
        "operator\n",
        "operator: concurrent commit",
      );
      operatorSha = await head(fx.repo);
      await writeAndCommit(cwd, "src/plan-output.ts", "agent-work\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // The operator's commit was never reset — trunk still carries it, and
    // the agent's own commit cherry-picks cleanly on top of it.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.tipMoved).toBeUndefined();
    expect(outcome.noCommit).toBeUndefined();
    const { stdout: log } = await exec(
      "git",
      ["log", "--format=%H", "-n", "2"],
      { cwd: fx.repo },
    );
    const shas = log.trim().split("\n");
    expect(shas).toContain(operatorSha);
    expect(shas[shas.length - 1]).toBe(operatorSha);
    expect(existsSync(join(fx.repo, "src", "operator.ts"))).toBe(true);
    expect(await readFile(join(fx.repo, "src", "plan-output.ts"), "utf8")).toBe(
      "agent-work\n",
    );
  });

  it("invokes setupWorktree before the agent and teardownWorktree after the gates", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const order: string[] = [];
    const probe = (name: string, when: Gate["when"]): Gate => ({
      name,
      when,
      async run() {
        order.push(name);
        return { ok: true, message: `${name} ok` };
      },
    });
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [
        probe("probe-commit", "afterCommit"),
        probe("probe-merge", "afterMerge"),
      ],
      setupWorktree: async () => {
        order.push("setup");
        return undefined;
      },
      teardownWorktree: async () => {
        order.push("teardown");
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      order.push("agent");
      await writeAndCommit(cwd, "src/plan-output.ts", "ok\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // The tick actually ran and gated — without this the ordering below
    // would hold vacuously over a tick that never reached the hooks.
    expect(outcome.result?.committed).toBe(true);
    expect(
      outcome.result?.gateResults
        .map((g) => g.gate)
        .filter((n) => n.startsWith("probe-")),
    ).toEqual(["probe-commit", "probe-merge"]);
    // Setup precedes the agent; teardown trails both gate stages, so a
    // hook releasing a resource cannot pull it out from under a gate. Two
    // pairs, not one: the merge's candidate is provisioned the way a build
    // worktree is (`spec/worktrees.md`, *Per-entry `afterMerge` revert
    // isolation*), so the hooks bracket the `afterMerge` gates that judge it
    // exactly as they bracket the agent in the tree it ran in.
    expect(order).toEqual([
      "setup",
      "agent",
      "probe-commit",
      "setup",
      "probe-merge",
      "teardown",
      "teardown",
    ]);
  });

  it("the singleton hook's ctx.worktreeKey is the phase name and ctx.worktreePath is the provisioned worktree", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const setupCtxs: WorktreeSetupContext[] = [];
    const teardownCtxs: WorktreeSetupContext[] = [];
    let worktreeExistedAtSetup: boolean | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      setupWorktree: async (ctx) => {
        setupCtxs.push(ctx);
        // Already provisioned: the hook can install into it.
        worktreeExistedAtSetup = existsSync(join(ctx.worktreePath, ".git"));
        return undefined;
      },
      teardownWorktree: async (ctx) => {
        teardownCtxs.push(ctx);
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let agentCwd: string | undefined;
    const agent = singleAgent(async (cwd) => {
      agentCwd = cwd;
      await writeAndCommit(cwd, "src/plan-output.ts", "ok\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    // A singleton tick carries no entry, so the key is the phase name —
    // the same key `createWorktree` derived the directory and branch from.
    // Two trees take the hooks: the one the agent ran in, and the merge's
    // candidate, keyed the same way and keyed on the same phase.
    expect(setupCtxs).toHaveLength(2);
    expect(setupCtxs.map((c) => c.worktreeKey)).toEqual(["plan", "plan"]);
    expect(setupCtxs[1]!.worktreePath).toContain("candidate-");
    expect(setupCtxs[1]!.repoRoot).toBe(fx.repo);
    expect(setupCtxs[0]!.worktreeKey).toBe("plan");
    expect(setupCtxs[0]!.repoRoot).toBe(fx.repo);
    expect(setupCtxs[0]!.worktreePath).toBe(agentCwd);
    expect(setupCtxs[0]!.worktreePath).toContain(
      join(".flume", "worktrees", "plan"),
    );
    expect(worktreeExistedAtSetup).toBe(true);
    // Teardown is handed the same key and path, so a hook pair can match
    // what it provisioned to what it releases — innermost first, the
    // candidate's pair closing inside the agent worktree's.
    expect(teardownCtxs).toEqual([setupCtxs[1], setupCtxs[0]]);
  });

  it("a singleton setupWorktree's extraEnv reaches the agent invocation", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      setupWorktree: async (ctx) => ({
        extraEnv: { WT_TAG: ctx.worktreeKey, WT_HANDLE: "singleton-handle" },
      }),
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let seenExtraEnv: Record<string, string> | undefined;
    const agent: Agent = {
      name: "singleton-extraenv-capture",
      async invoke(inv) {
        seenExtraEnv = inv.extraEnv;
        await writeAndCommit(
          inv.cwd,
          "src/plan-output.ts",
          "ok\n",
          "plan: derive",
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // The invocation happened at all — without this the env assertion below
    // would pass over an agent that never ran.
    expect(outcome.result?.committed).toBe(true);
    // A singleton tick provisions one worktree and runs the hook against it,
    // exactly as a fanout wave does per entry, so the vars the hook returned
    // reach the agent process env instead of being dropped on the way.
    expect(seenExtraEnv).toEqual({
      WT_TAG: "plan",
      WT_HANDLE: "singleton-handle",
    });
  });
});

/**
 * The singleton's half of what a wave's slot tail already reports: removal
 * can be exhausted and leave the worktree on disk, and the operator only
 * learns of it if the teardown's answer is read. Both exits that tear the
 * singleton's worktree down are driven here — the end-of-tick one and the
 * setupWorktree-failure one — because they are separate returns and a fix
 * that reaches only one leaves the other silent.
 *
 * `git.removeWorktree` is mocked to reject rather than genuinely locked:
 * the class it stands in for is the win32 EBUSY/held-handle wall its own
 * fallback exhausts on, and the leg never distinguishes why removal failed.
 */
describe("Dispatcher singleton — a worktree teardown could not remove reaches the operator", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Only the sentence a surviving directory earns, never the branch-delete
   * warning that trails it — the branch is still checked out in the
   * directory that stood, so its deletion fails too — and never the merge
   * candidate's own discard warning, which the same mock also raises. */
  const survivalWarnings = (warnings: string[], wtPath: string): string[] =>
    warnings.filter(
      (w) =>
        w.includes("worktree(s) survived removal (fallback exhausted)") &&
        w.includes(wtPath),
    );

  it("a singleton whose worktree survives removal names the surviving path", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const wtPath = join(fx.repo, ".flume", "worktrees", "plan");

    vi.spyOn(git, "removeWorktree").mockRejectedValue(
      new Error("worktree directory survived removal fallback: " + wtPath),
    );

    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/plan-output.ts", "ok\n", "plan: derive");
    });

    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log,
    });

    const outcome = await dispatcher.tick();

    // The tick really ran and shipped: the teardown below is the one a
    // completed tick takes, not a provisioning bail that never got there.
    expect(outcome.result?.committed).toBe(true);
    // And the directory really did survive — the warning is about something
    // still on disk, not a report over an absence.
    expect(existsSync(wtPath)).toBe(true);

    const survived = survivalWarnings(warnings, wtPath);
    expect(survived).toHaveLength(1);
    // Named with this phase as its subject, the way a wave names its own.
    expect(survived[0]).toBe(
      `[flume] plan: 1 worktree(s) survived removal (fallback exhausted): ${wtPath}`,
    );
  });

  it("a singleton whose setupWorktree hook failed names a worktree its teardown could not remove", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const wtPath = join(fx.repo, ".flume", "worktrees", "plan");

    vi.spyOn(git, "removeWorktree").mockRejectedValue(
      new Error("worktree directory survived removal fallback: " + wtPath),
    );

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      setupWorktree: async () => {
        throw new Error("setupWorktree boom for plan");
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "must-not-run",
      async invoke() {
        throw new Error("the agent must not run after a setupWorktree throw");
      },
    };

    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log,
    });

    const outcome = await dispatcher.tick();

    // This is the hook-failure exit, not the end-of-tick one: the tick
    // parked with the hook's signature and never committed.
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.provisionFailures).toEqual([
      expect.objectContaining({
        signature: expect.stringContaining("setupWorktree boom"),
      }),
    ]);
    expect(existsSync(wtPath)).toBe(true);

    const survived = survivalWarnings(warnings, wtPath);
    expect(survived).toHaveLength(1);
    expect(survived[0]).toBe(
      `[flume] plan: 1 worktree(s) survived removal (fallback exhausted): ${wtPath}`,
    );
  });
});

describe("Dispatcher singleton — afterCommit gate failure reverts the commit", () => {
  it("drops the agent's commit and reports the failing gate", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const failingGate: Gate = {
      name: "intentional-fail",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "boom", details: "stderr-context" };
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [failingGate],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/output.ts", "x\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.commitSha).toBeUndefined();
    // Trunk is back to preHead — the commit was reverted.
    expect(await head(fx.repo)).toBe(preHead);
    // Working tree is clean (dropLastCommit was a hard reset).
    expect(existsSync(join(fx.repo, "src", "output.ts"))).toBe(false);

    const reported = outcome.result?.gateResults ?? [];
    expect(reported.length).toBe(1);
    expect(reported[0]).toMatchObject({
      gate: "intentional-fail",
      ok: false,
      message: "boom",
    });
    // Loop short-circuits on first failure — writable-paths never ran.
    expect(reported.some((g) => g.gate === "writable-paths")).toBe(false);

    // The verdict carries the same gate-revert facts, `details`
    // included verbatim — a chain reading history sees exactly what the
    // gate reported, not a re-derived summary.
    expect(outcome.verdict?.committed).toBe(false);
    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    expect(outcome.verdict?.gateResults).toEqual([
      { gate: "intentional-fail", ok: false, message: "boom", details: "stderr-context" },
    ]);

    // Generalized past provisioning (spec/loop.md "Repeated identical
    // failures — quarantine, then abort"): a gate-stage failure is recorded
    // with a signature derived from the gate's own name plus its failure
    // output. A singleton phase has no entry to blame, so `tag` is absent —
    // this failure falls to the consecutive-failure backstop alone, never the
    // quarantine leg.
    expect(outcome.verdict?.gateFailures).toEqual([
      { signature: "intentional-fail: boom", message: "boom" },
    ]);
    expect(outcome.gateFailures).toEqual([
      { signature: "intentional-fail: boom", message: "boom" },
    ]);
  });
});

// ---------- GateResult.skipped → ReportedGateResult.skipped
// (GATE-RESULT-SKIPPED, spec/chain.md "What a gate returns") ----------

describe("ReportedGateResult.skipped — a verdict row states a green no judge earned", () => {
  it("a gate returning `skipped` lands its reason on the tick verdict's gate row unchanged", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const reason = "no TypeScript among the touched paths — judge not run";
    const skippingGate: Gate = {
      name: "vacuous-by-design",
      when: "afterCommit",
      async run() {
        return { ok: true, message: "type-check skipped", skipped: reason };
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [skippingGate],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    const rows = outcome.verdict?.gateResults ?? [];
    // Vacuity pin: the gate loop really ran and really produced this row.
    expect(rows.length).toBeGreaterThan(0);
    const row = rows.find((g) => g.gate === "vacuous-by-design");
    expect(row).toEqual({
      gate: "vacuous-by-design",
      ok: true,
      message: "type-check skipped",
      skipped: reason,
    });
    // The whole point: the fact is readable as a field, not pattern-matched
    // out of `message`.
    expect(row?.skipped).toBe(reason);
  });

  it("a gate that returned `ok: true` without `skipped` leaves no `skipped` on its verdict row", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const ranGate: Gate = {
      name: "really-ran",
      when: "afterCommit",
      async run() {
        return { ok: true, message: "type-check clean" };
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [ranGate],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    const rows = outcome.verdict?.gateResults ?? [];
    expect(rows.length).toBeGreaterThan(0);
    const row = rows.find((g) => g.gate === "really-ran");
    expect(row).toEqual({ gate: "really-ran", ok: true, message: "type-check clean" });
    expect(row).not.toHaveProperty("skipped");
    // The auto-attached writable-paths gate ran too, and claims it ran.
    const auto = rows.find((g) => g.gate === "writable-paths");
    expect(auto).toBeDefined();
    expect(auto).not.toHaveProperty("skipped");
  });
});

// ---------- GateResult.verdict → ReportedGateResult.verdict + the
// gate-revert record (GATE-VERDICT-FIELD, spec/chain.md "What a gate
// returns") ----------

describe("ReportedGateResult.verdict — a chain's own reason, carried not re-parsed", () => {
  it("a gate's verdict lands on the tick verdict's gate row verbatim", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const greenVerdict = "every-cite-resolved";
    const redVerdict = "cite-unresolved";
    const prose = "2 of 3 cites unresolved: §Fences, §Baton";

    // Two gates, both authoring a verdict: the passing one proves the field
    // is not a failure-only channel, the failing one is the acceptance case
    // (a chain reading *why* a gate refused). Order matters — the loop stops
    // at the first refusal.
    const gates: Gate[] = [
      {
        name: "cites-parse",
        when: "afterCommit",
        async run() {
          return { ok: true, message: "3 cites parsed", verdict: greenVerdict };
        },
      },
      {
        name: "cites-resolve",
        when: "afterCommit",
        async run() {
          return {
            ok: false,
            message: prose,
            verdict: redVerdict,
            details: "spec/chain.md: no section named 'Fences'",
          };
        },
      },
    ];

    const phase = makePhase({ name: "plan", concurrency: "singleton", gates });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    const rows = outcome.verdict?.gateResults ?? [];
    // Vacuity pin: the gate loop really ran and really produced both rows.
    expect(rows.map((g) => g.gate)).toEqual(["cites-parse", "cites-resolve"]);
    expect(rows.find((g) => g.gate === "cites-parse")).toEqual({
      gate: "cites-parse",
      ok: true,
      message: "3 cites parsed",
      verdict: greenVerdict,
    });
    expect(rows.find((g) => g.gate === "cites-resolve")).toEqual({
      gate: "cites-resolve",
      ok: false,
      message: prose,
      details: "spec/chain.md: no section named 'Fences'",
      verdict: redVerdict,
    });

    // Persisted, not merely in-memory: the real writer's output through the
    // real artifact (`.claude/rules/engineering.md`, "A seam gate reads what
    // the real writer wrote") — this is the surface a later tick reads.
    const flumeDir = join(fx.repo, ".flume");
    await writeTickVerdict(flumeDir, outcome.verdict!);
    const onDisk = JSON.parse(
      await readFile(
        tickVerdictPath(flumeDir, outcome.verdict!.phaseName),
        "utf8",
      ),
    ) as TickVerdict;
    expect(
      onDisk.gateResults.map((g) => [g.gate, g.verdict]),
    ).toEqual([
      ["cites-parse", greenVerdict],
      ["cites-resolve", redVerdict],
    ]);

    // The acceptance's second half: the same reason reaches the retry through
    // the gate-revert record, beside `message` rather than inside it.
    const record = JSON.parse(
      await readFile(priorAttemptPath(flumeDir, phaseRef("plan")), "utf8"),
    ) as PriorAttempt;
    expect(record.mode).toBe("gate-revert");
    expect(record).toMatchObject({
      gate: "cites-resolve",
      message: prose,
      verdict: redVerdict,
    });
  });

  it("a gate that returned no verdict leaves no verdict on its tick verdict row", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const quietGate: Gate = {
      name: "states-no-reason",
      when: "afterCommit",
      async run() {
        return { ok: true, message: "clean" };
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [quietGate],
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    const rows = outcome.verdict?.gateResults ?? [];
    expect(rows.length).toBeGreaterThan(0);
    // Absence is a fact, not an empty string standing in for one — on the
    // chain's own gate and on the auto-attached builtin alike.
    for (const row of rows) expect(row).not.toHaveProperty("verdict");
  });
});

// ---------- the reported gate-result row reaches the hooks
// (HOOK-GATE-RESULTS-CARRY-WHAT-THE-ENGINE-HANDS-OUT, spec/chain.md "What a
// hook receives") ----------

describe("hook-side gate results — the reported row, not a narrowed copy", () => {
  it("a handoff's gate results carry a failing gate's details", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const detail = "docs/note.md, docs/other.md";
    const failing: Gate = {
      name: "writable-paths-mirror",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "2 paths outside the fence", details: detail };
      },
    };

    let seen: TickResult["gateResults"] | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [failing],
      handoff: (r) => {
        seen = r.gateResults;
        return [];
      },
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    // Vacuity pin: handoff really ran and really saw the gate loop's rows.
    expect(seen).toBeDefined();
    expect(seen!.length).toBeGreaterThan(0);
    const row = seen!.find((g) => g.gate === "writable-paths-mirror");
    expect(row).toEqual({
      gate: "writable-paths-mirror",
      ok: false,
      message: "2 paths outside the fence",
      details: detail,
    });
    // The point of the row: the evidence is a field, not something a chain
    // re-derives by splitting `message`.
    expect(row?.details).toBe(detail);
  });

  it("a handoff's gate results carry the gate's own verdict", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const greenVerdict = "every-cite-resolved";
    const gate: Gate = {
      name: "cites-parse",
      when: "afterCommit",
      async run() {
        return { ok: true, message: "3 cites parsed", verdict: greenVerdict };
      },
    };

    let seen: TickResult["gateResults"] | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [gate],
      handoff: (r) => {
        seen = r.gateResults;
        return [];
      },
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    expect(seen).toBeDefined();
    expect(seen!.length).toBeGreaterThan(0);
    expect(seen!.find((g) => g.gate === "cites-parse")).toEqual({
      gate: "cites-parse",
      ok: true,
      message: "3 cites parsed",
      verdict: greenVerdict,
    });
    // A gate that authored none leaves the field absent — the auto-attached
    // builtin ran on this same tick and says so.
    const auto = seen!.find((g) => g.gate === "writable-paths");
    expect(auto).toBeDefined();
    expect(auto).not.toHaveProperty("verdict");
  });

  it("a handoff's gate results carry a skipped gate's reason", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const reason = "no TypeScript among the touched paths — judge not run";
    const gate: Gate = {
      name: "vacuous-by-design",
      when: "afterCommit",
      async run() {
        return { ok: true, message: "type-check skipped", skipped: reason };
      },
    };

    let seen: TickResult["gateResults"] | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [gate],
      handoff: (r) => {
        seen = r.gateResults;
        return [];
      },
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    expect(seen).toBeDefined();
    expect(seen!.length).toBeGreaterThan(0);
    expect(seen!.find((g) => g.gate === "vacuous-by-design")).toEqual({
      gate: "vacuous-by-design",
      ok: true,
      message: "type-check skipped",
      skipped: reason,
    });
    // A green a judge did earn is told apart from this one by the field, not
    // by reading `message`.
    const auto = seen!.find((g) => g.gate === "writable-paths");
    expect(auto).toBeDefined();
    expect(auto).not.toHaveProperty("skipped");
  });

  it("a shipped predicate's gate results carry details, verdict and skipped", async () => {
    await writePending(fx.repo, [makeEntry("ROW-RIDES", ["src/row-rides.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const reason = "nothing merged that this judge reads";
    const detail = "src/row-rides.ts:1 — advisory only";
    const talkative: Gate = {
      name: "talkative",
      when: "afterMerge",
      async run() {
        return {
          ok: true,
          message: "merged tree inspected",
          details: detail,
          verdict: "advisory-clean",
          skipped: reason,
        };
      },
    };

    let seen: ShipContext["gateResults"] | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [talkative],
      shipped: (ctx) => {
        seen = ctx.gateResults;
        return [ctx.entry.tag];
      },
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "row-rides": async (cwd) => {
          await writeAndCommit(cwd, "src/row-rides.ts", "x\n", "build(ROW-RIDES)");
        },
      }),
      log: silent,
      maxParallel: 1,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["ROW-RIDES"]);
    // Vacuity pin: the predicate really ran and really saw this entry's rows.
    expect(seen).toBeDefined();
    expect(seen!.length).toBeGreaterThan(0);
    const row = seen!.find((g) => g.gate === "talkative");
    expect(row).toEqual({
      gate: "talkative",
      ok: true,
      message: "merged tree inspected",
      details: detail,
      verdict: "advisory-clean",
      skipped: reason,
    });
    // All three reachable as fields — `shipped` is the seam most tempted to
    // pattern-match, since it is the one deciding whether the entry leaves
    // the queue.
    expect(row?.details).toBe(detail);
    expect(row?.verdict).toBe("advisory-clean");
    expect(row?.skipped).toBe(reason);
  });
});

// ---------- ShipContext's key set (spec/pending.md "Ship detection trusts
// the agent's own account") ----------

describe("ShipContext — the facts the engine hands the ship predicate, and no more", () => {
  it("ShipContext carries no field holding the agent's final message or termination", async () => {
    await writePending(fx.repo, [makeEntry("SAYS-SO", ["src/says-so.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // The agent closes with an account of its own — the one thing the
    // predicate must not be able to read, since "nothing is inferred ... not
    // from the agent's output stream" is what the seam rests on.
    const account = "Parked: the entry's premise is contradicted by the tree.";
    let agentSaid: string | undefined;
    const talkative: Agent = {
      name: "fake-fanout-with-an-account",
      async invoke(inv) {
        await writeAndCommit(inv.cwd, "src/says-so.ts", "x\n", "build(SAYS-SO)");
        agentSaid = account;
        return { exitCode: 0, stdout: account, stderr: "", finalMessage: account };
      },
    };

    let seenKeys: string[] | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      shipped: (ctx) => {
        seenKeys = Object.keys(ctx).sort();
        return [ctx.entry.tag];
      },
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: talkative,
      log: silent,
      maxParallel: 1,
    });

    const outcome = await dispatcher.tick();

    // Vacuity pins: the agent really ran and really closed with prose, and
    // the predicate really was handed a landed commit to classify.
    expect(agentSaid).toBe(account);
    expect(outcome.result?.shippedTags).toEqual(["SAYS-SO"]);
    expect(seenKeys).toBeDefined();
    // Exhaustive rather than a spot check: naming the whole key set is what
    // makes this decidable — a `finalMessage` or `termination` field added
    // to the shape cannot reach the predicate without reddening this line.
    expect(seenKeys).toEqual([
      "baseSha",
      "entry",
      "gateResults",
      "mergedSha",
      "repoRoot",
      "steps",
      "touchedPaths",
      "worktreePath",
    ]);
  });
});

// ---------- GateResult.failingFiles → ReportedGateResult.failingFiles
// (VERDICT-GATE-ROW-CARRIES-THE-GATES-FAILING-FILES, spec/loop.md "The tick
// verdict — one facts artifact") ----------

describe("ReportedGateResult.failingFiles — what the gate blamed, reported not rebuilt", () => {
  it("a gate's failingFiles ride the reported gate result", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    // Disjoint from what the commit touches, so the engine's own
    // suspect-flake derivation fires off the same list — the fact is one the
    // engine already decoded, and the row is where a chain reads it instead
    // of re-parsing the gate's output beside it.
    const blamed = ["tests/unrelated.test.ts", "tests/also-unrelated.test.ts"];
    const failing: Gate = {
      name: "suite",
      when: "afterCommit",
      async run() {
        return {
          ok: false,
          message: "2 failing files",
          details: blamed.join("\n"),
          verdict: "suite-red",
          failingFiles: blamed,
        };
      },
    };

    let seen: TickResult["gateResults"] | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [failing],
      handoff: (r) => {
        seen = r.gateResults;
        return [];
      },
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    const rows = outcome.verdict?.gateResults ?? [];
    // Vacuity pin: the gate loop really ran and really produced this row.
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.find((g) => g.gate === "suite")).toEqual({
      gate: "suite",
      ok: false,
      message: "2 failing files",
      details: blamed.join("\n"),
      verdict: "suite-red",
      failingFiles: blamed,
    });

    // The handoff surface carries the same row — one builder, so a field
    // cannot reach the verdict and be dropped on the way to a hook.
    expect(seen).toBeDefined();
    expect(seen!.length).toBeGreaterThan(0);
    expect(seen!.find((g) => g.gate === "suite")?.failingFiles).toEqual(blamed);

    // Persisted, not merely in-memory: the real writer's output through the
    // real artifact (`.claude/rules/engineering.md`, "A seam gate reads what
    // the real writer wrote").
    const flumeDir = join(fx.repo, ".flume");
    await writeTickVerdict(flumeDir, outcome.verdict!);
    const onDisk = JSON.parse(
      await readFile(
        tickVerdictPath(flumeDir, outcome.verdict!.phaseName),
        "utf8",
      ),
    ) as TickVerdict;
    expect(onDisk.gateResults.find((g) => g.gate === "suite")?.failingFiles).toEqual(
      blamed,
    );

    // The same list rides the prior-attempt record too, verbatim and
    // uninterpreted: the row is an additional reader of the fact, never a
    // replacement for it.
    const record = JSON.parse(
      await readFile(priorAttemptPath(flumeDir, phaseRef("plan")), "utf8"),
    ) as PriorAttempt;
    expect(record).toMatchObject({
      mode: "gate-revert",
      gate: "suite",
      failingFiles: blamed,
    });
  });

  it("a gate that named no failingFiles leaves the field absent on its row", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const quiet: Gate = {
      name: "unattributed",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "something broke" };
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [quiet],
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "docs/note.md", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    const rows = outcome.verdict?.gateResults ?? [];
    expect(rows.length).toBeGreaterThan(0);
    // Absence is a fact: no attribution, no empty list standing in for one.
    for (const row of rows) expect(row).not.toHaveProperty("failingFiles");
  });
});

/**
 * spec/loop.md "Baton — presence wakes, absence hibernates": the flag is a
 * queue of depth one. A tick reads its phase's token at the start and sleeps
 * only while that token still stands, so a sibling's wake landing while the
 * agent runs is a run this phase still owes rather than a level this tick
 * clears on its way to handoff.
 */
describe("Dispatcher singleton — the post-work sleep is scoped to the token the tick read", () => {
  it("a wake landing mid-tick survives that tick's own sleep", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    const startToken = baton.token("plan");

    // An empty handoff: nothing this tick decides wakes anything, so the only
    // flag standing afterwards is the one the mid-tick wake left.
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: () => [],
    });

    let tokenDuringTick: string | undefined;
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/derived.ts", "y\n", "plan: derive");
      // A sibling waking this phase while it runs — its own Baton over the
      // same disk, which is the only channel two ticks share.
      new Baton(join(fx.repo, ".flume")).wake("plan");
      tokenDuringTick = baton.token("plan");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Vacuity pins: the tick really read a token, and the mid-tick wake
    // really left a different one. Without both, "still awake" below could
    // pass over a tick that never slept anything.
    expect(startToken).toBeTypeOf("string");
    expect(tokenDuringTick).toBeTypeOf("string");
    expect(tokenDuringTick).not.toBe(startToken);

    // The work still landed — the kept wake is a queued re-run, not a
    // refusal of this tick.
    expect(outcome.result?.committed).toBe(true);
    expect(baton.isAwake("plan")).toBe(true);
    expect(outcome.awakeAfter).toEqual(["plan"]);
    // And what stands is the sibling's own token, untouched: the sleep
    // declined rather than clearing and re-waking.
    expect(baton.token("plan")).toBe(tokenDuringTick);
  });

  it("a tick sleeps its phase when the flag still carries the token it read at start", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    const startToken = baton.token("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: () => [],
    });

    // Nothing wakes this phase mid-tick, so the token standing at the sleep
    // is the one the tick read. Captured rather than asserted in the agent:
    // a throw inside the invocation is a failed tick, not a failed assertion.
    let tokenDuringTick: string | undefined;
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/derived.ts", "y\n", "plan: derive");
      tokenDuringTick = baton.token("plan");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Vacuity pin: a flag really stood, really carried a token, and it was
    // still that token when the tick's work finished.
    expect(startToken).toBeTypeOf("string");
    expect(tokenDuringTick).toBe(startToken);

    expect(outcome.result?.committed).toBe(true);
    expect(baton.isAwake("plan")).toBe(false);
    expect(baton.token("plan")).toBeUndefined();
    expect(outcome.awakeAfter).toEqual([]);
  });
});

describe("Dispatcher singleton — handoff wakes the successor", () => {
  it("sleeps the running phase and wakes only the named successor", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: (r) => (r.committed ? ["build"] : []),
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/derived.ts", "y\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    expect(baton.awake()).toEqual(["plan"]);
    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    expect(outcome.awakeAfter).toEqual(["build"]);
    expect(baton.isAwake("plan")).toBe(false);
    expect(baton.isAwake("build")).toBe(true);
  });

  it("respects chain.humanOnly — does not wake handoff targets on the list", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "singleton",
      handoff: () => ["spec", "plan"],
    });
    const chain: Chain = { phases: [phase], humanOnly: ["spec"] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/done.ts", "z\n", "build: do");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.awakeAfter).toEqual(["plan"]);
    expect(baton.isAwake("spec")).toBe(false);
    expect(baton.isAwake("plan")).toBe(true);
    expect(baton.isAwake("build")).toBe(false);
  });

  it("hibernates when no phases are awake", async () => {
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.hibernated).toBe(true);
    expect(outcome.phaseName).toBeUndefined();
    expect(outcome.terminal).toBeUndefined();
    expect(outcome.awakeAfter).toEqual([]);
  });
});

// ---------- an operator hold outranks a handoff ----------

describe("Dispatcher — an operator hold outranks a handoff", () => {
  it("a held phase is not woken by a handoff that returns its name", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    baton.hold("build");

    // The handoff asks for both successors. One is held, the other is not,
    // which is what makes the decline a discrimination rather than a filter
    // that drops everything it is handed.
    const plan = makePhase({
      name: "plan",
      handoff: () => ["build", "review"],
    });
    const chain: Chain = {
      phases: [plan, makePhase({ name: "build" }), makePhase({ name: "review" })],
      humanOnly: [],
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.phaseName).toBe("plan");
    // The claim: the held name did not reach the baton, and the sibling the
    // same handoff returned did.
    expect(baton.isAwake("build")).toBe(false);
    expect(baton.isAwake("review")).toBe(true);
    expect(outcome.awakeAfter).toEqual(["review"]);
    // And the hold itself is untouched — a handoff never removes one.
    expect(baton.isHeld("build")).toBe(true);
  });

  it("the tick verdict names each declined wake and the reason it was declined", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    baton.hold("build");

    const plan = makePhase({
      name: "plan",
      handoff: () => ["build", "review", "sweep"],
    });
    const chain: Chain = {
      phases: [
        plan,
        makePhase({ name: "build" }),
        makePhase({ name: "review" }),
        makePhase({ name: "sweep" }),
      ],
      humanOnly: ["sweep"],
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity, and what makes the rows a report rather than a constant:
    // three names were handed over, one of them was woken, and the two that
    // were not carry different reasons.
    expect(outcome.awakeAfter).toEqual(["review"]);
    expect(outcome.verdict?.declinedWakes).toEqual([
      { phase: "build", reason: "held" },
      { phase: "sweep", reason: "human-only" },
    ]);
    // The one-liner says it too: `→ review` alone would read as a handoff
    // that asked for one successor.
    expect(outcome.summary).toContain("build: held");
    expect(outcome.summary).toContain("sweep: human-only");
  });

  it("a humanOnly phase a handoff returns is reported as a declined wake", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const plan = makePhase({ name: "plan", handoff: () => ["human"] });
    const chain: Chain = {
      phases: [plan, makePhase({ name: "human" })],
      humanOnly: ["human"],
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // No hold anywhere on this tree: the decline is the chain's own
    // declaration, which used to drop the name without a word.
    expect(baton.held()).toEqual([]);
    expect(baton.isAwake("human")).toBe(false);
    expect(outcome.verdict?.declinedWakes).toEqual([
      { phase: "human", reason: "human-only" },
    ]);
  });

  it("a hold placed while the phase's work ran declines that tick's own handoff wake", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const plan = makePhase({ name: "plan", handoff: () => ["build"] });
    const chain: Chain = {
      phases: [plan, makePhase({ name: "build" })],
      humanOnly: [],
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // The operator holds mid-tick — after the pick, before the handoff.
      // The wake filter reads disk at its own decision point, so the hold
      // this tick could not have seen at its start still outranks it.
      agent: singleAgent(async () => {
        baton.hold("build");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(baton.isAwake("build")).toBe(false);
    expect(outcome.verdict?.declinedWakes).toEqual([
      { phase: "build", reason: "held" },
    ]);
  });

  it("a bare tick picks the first awake phase no hold stands over", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    baton.wake("build");
    baton.hold("plan");

    const chain: Chain = {
      phases: [makePhase({ name: "plan" }), makePhase({ name: "build" })],
      humanOnly: [],
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Declaration order puts "plan" first and the hold is what skips it, so
    // the pick is the hold's doing and not the order's.
    expect(outcome.phaseName).toBe("build");
    expect(outcome.heldPhases).toBeUndefined();
  });

  it("a bare tick over flags every one of which is held does no work and names them", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    baton.hold("plan");

    const chain: Chain = {
      phases: [makePhase({ name: "plan" })],
      humanOnly: [],
    };

    let invoked = false;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {
        invoked = true;
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(invoked).toBe(false);
    expect(outcome.heldPhases).toEqual(["plan"]);
    // Neither of the two readings it is not: a flag stands, so this is not
    // hibernation, and a declared phase an operator put down is not the
    // orphaned-awake misconfiguration.
    expect(outcome.hibernated).toBe(false);
    expect(outcome.terminal).toBeUndefined();
    expect(outcome.failed).toBeUndefined();
    // A clean no-op exits 0, the way a hibernated tick does.
    expect(tickExitCode(outcome)).toBe(0);
    // Silent-ack guard: neither the flag nor the hold moved.
    expect(baton.isAwake("plan")).toBe(true);
    expect(baton.isHeld("plan")).toBe(true);
    expect(outcome.awakeAfter).toEqual(["plan"]);
  });

  it("an orphaned awake flag still reports as terminal when a held flag stands beside it", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    baton.hold("plan");
    baton.wake("ghost");

    const chain: Chain = {
      phases: [makePhase({ name: "plan" })],
      humanOnly: [],
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // The misconfiguration is the finding, not the hold: a chain to fix
    // outranks a hold to lift, and the flag the chain *does* declare is not
    // named as an orphan.
    expect(outcome.terminal).toEqual({
      kind: "orphaned-awake",
      phases: ["ghost"],
    });
    expect(outcome.heldPhases).toBeUndefined();
  });

  it("a tick asked for a phase by name runs it with a hold standing", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.hold("plan");

    const chain: Chain = {
      phases: [makePhase({ name: "plan" })],
      humanOnly: [],
    };

    let invoked = false;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {
        invoked = true;
      }),
      log: silent,
    });

    // The named request is the operator's own explicit action: no flag
    // stands at all here, so the run is the request's doing and the hold did
    // not stop it.
    const outcome = await dispatcher.tick({ phase: "plan" });

    expect(outcome.phaseName).toBe("plan");
    expect(invoked).toBe(true);
    expect(outcome.heldPhases).toBeUndefined();
    expect(outcome.hibernated).toBe(false);
    // And running it did not lift the hold.
    expect(baton.isHeld("plan")).toBe(true);
  });
});

// ---------- Axis-C terminal misconfiguration ----------

describe("Dispatcher — orphaned awake flags → Axis-C terminal", () => {
  it("returns terminal.kind='orphaned-awake' naming the phases, leaves the flags on disk, runs no agent", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("ghost");
    baton.wake("wraith");

    // The chain declares only "plan" — neither awake flag matches.
    const phase = makePhase({ name: "plan" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let invoked = false;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {
        invoked = true;
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Axis C, not Axis B (hibernated) and not Axis A (noCommit): no agent
    // ran, nothing exists to retry.
    expect(outcome.terminal).toEqual({
      kind: "orphaned-awake",
      phases: ["ghost", "wraith"],
    });
    expect(outcome.hibernated).toBe(false);
    expect(outcome.failed).toBeUndefined();
    expect(outcome.noCommit).toBeUndefined();
    expect(invoked).toBe(false);
    expect(outcome.summary).toMatch(/ghost, wraith/);

    // Silent-ack anti-pattern guard: the flags must survive the tick.
    expect(baton.isAwake("ghost")).toBe(true);
    expect(baton.isAwake("wraith")).toBe(true);
    expect(outcome.awakeAfter).toEqual(["ghost", "wraith"]);
  });

  it("a declared awake phase still runs when an orphaned flag rides alongside it", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    baton.wake("ghost");

    const phase = makePhase({ name: "plan" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Terminal fires only when *every* awake flag is orphaned; a runnable
    // phase runs and the stray flag persists for the next tick to classify.
    expect(outcome.terminal).toBeUndefined();
    expect(outcome.phaseName).toBe("plan");
    expect(baton.isAwake("ghost")).toBe(true);
  });
});

// ---------- fanout ----------

describe("Dispatcher fanout — two disjoint entries both ship", () => {
  it("cherry-picks both worktree commits onto trunk, drains the queue, sets shippedTags", async () => {
    const entries = [
      makeEntry("TEST-A", ["src/a.ts"]),
      makeEntry("TEST-B", ["src/b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const preHead = await head(fx.repo);

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "test-a": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(TEST-A): ship"),
      "test-b": (cwd) =>
        writeAndCommit(cwd, "src/b.ts", "from-B\n", "build(TEST-B): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    // Sorted: a wave carries each span as its own agent finishes
    // (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
    // teardown"), so the order two clean siblings reach trunk in is finish
    // order and is no part of this case.
    expectShippedTags(outcome.result, ["TEST-A", "TEST-B"]);

    // Trunk advanced past preHead — two cherry-picks + chore commit.
    const trunkHead = await head(fx.repo);
    expect(trunkHead).not.toBe(preHead);

    // Both target files were written into trunk by the cherry-picks.
    expect(await readFile(join(fx.repo, "src/a.ts"), "utf8")).toBe("from-A\n");
    expect(await readFile(join(fx.repo, "src/b.ts"), "utf8")).toBe("from-B\n");

    // The queue on disk is empty (both entries shipped).
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    expect(outcome.result?.pendingAfter).toEqual([]);

    // Worktree dirs were cleaned up.
    expect(existsSync(join(fx.repo, ".flume", "worktrees", "test-a"))).toBe(
      false,
    );
    expect(existsSync(join(fx.repo, ".flume", "worktrees", "test-b"))).toBe(
      false,
    );
  });
});

/**
 * The ship's own footprint on the queue directory (`spec/pending.md`, *The
 * ledger is a directory — one entry per file*): `git rm` of exactly what
 * shipped, and every other file in the directory left byte-identical.
 *
 * That last half is what makes two producers' commits merge at all, and it is
 * the half a whole-array rewrite could never have. It is asserted over both
 * kinds of bystander the directory can hold: a sibling entry the wave did not
 * pick, and a sidecar that is not an entry at all.
 */
describe("Dispatcher fanout — the ship removes the shipped entries' files alone", () => {
  it("a ship removes exactly the shipped entries' files and edits no other entry", async () => {
    const shipped = makeEntry("SHIPS-ONE", ["src/one.ts"]);
    const bystander: PendingEntry = {
      ...makeEntry("STAYS-PUT", ["src/two.ts"]),
      gate: { kind: "parked", reason: "not this wave" },
    };
    await writePending(fx.repo, [shipped, bystander]);

    // A sidecar beside the entries — not a `*.json`, so the engine never
    // reads it as work, and the ship must not touch it either.
    const queueDir = queueDirOf(fx.repo);
    const sidecar = join(queueDir, "NOTES.md");
    await writeFile(sidecar, "a chain's own note\n", "utf8");
    await exec("git", ["add", "--", relative(fx.repo, sidecar)], {
      cwd: fx.repo,
    });
    await exec("git", ["commit", "-q", "-m", "test: a sidecar"], {
      cwd: fx.repo,
    });

    // The bytes each bystander carries going in — the ship is judged against
    // these rather than against a re-serialization the tester chose.
    const bystanderPath = join(queueDir, entryFileName(bystander.tag));
    const bystanderBefore = await readFile(bystanderPath, "utf8");
    const sidecarBefore = await readFile(sidecar, "utf8");
    // Non-vacuity: both entry files really are on disk before the wave, so an
    // absent one below is a removal rather than a fixture that never wrote it.
    expect(
      existsSync(join(queueDir, entryFileName(shipped.tag))),
    ).toBe(true);

    new Baton(join(fx.repo, ".flume")).wake("build");
    const outcome = await new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout", gates: [] })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ships-one": (cwd) =>
          writeAndCommit(cwd, "src/one.ts", "one\n", "build(SHIPS-ONE): ship"),
      }),
      log: silent,
    }).tick();

    expect(outcome.result?.shippedTags).toEqual([shipped.tag]);

    // Exactly the shipped entry's file is gone.
    expect(existsSync(join(queueDir, entryFileName(shipped.tag)))).toBe(false);

    // And nothing else in the directory moved — byte-identical, not merely
    // still parsing to the same entry.
    expect(await readFile(bystanderPath, "utf8")).toBe(bystanderBefore);
    expect(await readFile(sidecar, "utf8")).toBe(sidecarBefore);

    // The removal is committed, not just on disk: the ledger commit names the
    // shipped entry's file and no other path under the directory.
    const touched = await git.diffNameOnly(
      fx.repo,
      `${await head(fx.repo)}^`,
      await head(fx.repo),
    );
    const queueRel = relative(fx.repo, queueDir).split(/[\\/]/).join("/");
    expect(touched.filter((p) => p.startsWith(`${queueRel}/`))).toEqual([
      `${queueRel}/${entryFileName(shipped.tag)}`,
    ]);
  });
});

/**
 * AGENT-INVOCATION-CARRIES-ENTRY-TAG — the entry tag reaches the agent seam.
 * A decorator (`withTerminalRenderer`, a chain's own metrics wrapper) is
 * composed from a `Phase.agent` getter that holds no `TickContext`, so
 * `AgentInvocation` is the only surface it can read the running entry off.
 * Without the field the tag is recoverable only by regexing the rendered
 * prompt the harness authored — a chain restating a fact the engine holds
 * (`.claude/rules/engineering.md`, "A fact the engine holds is reported,
 * never rediscovered").
 */
describe("Dispatcher — the agent invocation states which entry it is running", () => {
  it("a fanout agent invocation carries the provisioned entry's tag", async () => {
    const entries = [
      makeEntry("TAG-CARRY-A", ["src/a.ts"]),
      makeEntry("TAG-CARRY-B", ["src/b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // Keyed by the worktree slug, which is derived from the tag by a rule
    // this field exists to replace — so a field wired to the wrong entry
    // shows up as a slug/tag mismatch rather than passing on a bare count.
    const seenTagBySlug: Record<string, string | undefined> = {};
    const agent: Agent = {
      name: "entry-tag-capture",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        seenTagBySlug[slug] = inv.entryTag;
        await writeAndCommit(
          inv.cwd,
          slug === "tag-carry-a" ? "src/a.ts" : "src/b.ts",
          `${slug}\n`,
          `build(${inv.entryTag}): ship`,
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity pin: both entries reached `agent.invoke` at all, so the tag
    // assertions below cannot pass over a wave that never ran.
    expect(Object.keys(seenTagBySlug).sort()).toEqual([
      "tag-carry-a",
      "tag-carry-b",
    ]);
    expect(seenTagBySlug["tag-carry-a"]).toBe("TAG-CARRY-A");
    expect(seenTagBySlug["tag-carry-b"]).toBe("TAG-CARRY-B");
    expect(outcome.result?.shippedTags?.slice().sort()).toEqual([
      "TAG-CARRY-A",
      "TAG-CARRY-B",
    ]);
  });

  it("a singleton agent invocation carries no entry tag", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let invoked = false;
    let seenEntryTag: string | undefined;
    let seenKeys: string[] = [];
    const agent: Agent = {
      name: "singleton-entry-tag-capture",
      async invoke(inv) {
        invoked = true;
        seenEntryTag = inv.entryTag;
        seenKeys = Object.keys(inv);
        await writeAndCommit(
          inv.cwd,
          "src/plan-output.ts",
          "ok\n",
          "plan: derive",
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Vacuity pin: the agent ran, so the absence below is the dispatcher's
    // choice and not an invocation that never happened.
    expect(invoked).toBe(true);
    expect(outcome.result?.committed).toBe(true);
    // A singleton tick provisions no entry, so there is no tag to state —
    // absent rather than the phase name the worktree key falls back to
    // (`WorktreeSetupContext.worktreeKey`), the same rule the verdict's
    // `TickVerdictInvocation.entryTag` row follows.
    expect(seenEntryTag).toBeUndefined();
    expect(seenKeys).not.toContain("entryTag");
  });
});

describe("Dispatcher — Chain.pendingDir (CHAIN-PENDINGPATH, spec/pending.md 'The pending queue')", () => {
  /**
   * Commits one entry file under an arbitrary flumeDir-relative queue
   * directory — the same tip-committing shape `commitEntryFile` gives the
   * default `plan/pending` location, generalized so a declared
   * `Chain.pendingDir` has something to resolve against.
   */
  async function commitEntryFileAt(
    repo: string,
    dirRel: string,
    entry: PendingEntry,
  ): Promise<void> {
    const rel = join(dirRel, entryFileName(entry.tag));
    const path = join(repo, ".flume", rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(entry, null, 2) + "\n", "utf8");
    await exec("git", ["add", "--", join(".flume", rel)], { cwd: repo });
    await exec("git", ["commit", "-q", "-m", "test: a queue entry"], {
      cwd: repo,
    });
  }

  it("a chain-declared pendingDir is honored by fanout selection, the wave-end rewrite, and a gate reading ctx.pendingDir", async () => {
    const customRel = join("custom", "queue");
    await commitEntryFileAt(
      fx.repo,
      customRel,
      makeEntry("CUSTOM-PATH", ["src/custom.ts"]),
    );
    new Baton(join(fx.repo, ".flume")).wake("build");

    let capturedPendingDir: string | undefined;
    const capturingGate: Gate = {
      name: "capture-pendingpath",
      when: "afterCommit",
      run(ctx) {
        capturedPendingDir = ctx.pendingDir;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [capturingGate],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      pendingDir: customRel,
    };

    const agent = fanoutAgent({
      "custom-path": (cwd) =>
        writeAndCommit(cwd, "src/custom.ts", "from-custom\n", "build(CUSTOM-PATH): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Fanout selection picked the entry from the declared location, and the
    // wave-end rewrite ships it there — not at the default plan/pending.
    expect(outcome.result?.shippedTags).toEqual(["CUSTOM-PATH"]);
    // Absent rather than empty: the entry file left in the fast-forward that
    // carried the span, and git drops a directory the commit emptied.
    expect(
      readQueueOnDisk(join(fx.repo, ".flume"), join(fx.repo, ".flume", customRel)),
    ).toBeNull();
    expect(existsSync(join(fx.repo, ".flume", "plan", "pending"))).toBe(false);

    // The afterCommit gate saw the same resolved, absolute path.
    expect(capturedPendingDir).toBe(join(fx.repo, ".flume", customRel));
  });

  it("undeclared pendingDir defaults to .flume/plan/pending", async () => {
    const entries = [makeEntry("DEFAULT-PATH", ["src/default.ts"])];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let capturedPendingDir: string | undefined;
    const capturingGate: Gate = {
      name: "capture-pendingpath",
      when: "afterCommit",
      run(ctx) {
        capturedPendingDir = ctx.pendingDir;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [capturingGate],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "default-path": (cwd) =>
        writeAndCommit(cwd, "src/default.ts", "x\n", "build(DEFAULT-PATH): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["DEFAULT-PATH"]);
    expect(capturedPendingDir).toBe(join(fx.repo, ".flume", "plan", "pending"));
  });
});

describe("Dispatcher fanout — wave auto-unblock (spec/pending.md § Wave auto-unblock)", () => {
  it("a multi-parent blockedBy entry flips to open once every named parent ships in the same wave", async () => {
    const entries = [
      makeEntry("PARENT-A", ["src/a.ts"]),
      makeEntry("PARENT-B", ["src/b.ts"]),
      {
        ...makeEntry("CHILD-MULTI", ["src/c.ts"]),
        gate: { kind: "blockedBy" as const, tags: ["PARENT-A", "PARENT-B"] },
      },
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "parent-a": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(PARENT-A): ship"),
      "parent-b": (cwd) =>
        writeAndCommit(cwd, "src/b.ts", "from-B\n", "build(PARENT-B): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // CHILD-MULTI wasn't pickable this wave (both parents still pending at
    // pick time) — only the two parents shipped.
    expectShippedTags(outcome.result, ["PARENT-A", "PARENT-B"]);

    const onDisk = readPendingFromDisk(fx.repo);
    expect(onDisk).toEqual([
      {
        ...makeEntry("CHILD-MULTI", ["src/c.ts"]),
        gate: { kind: "open" },
      },
    ]);
  });

  it("stays blockedBy with the shorter list when only some named parents ship", async () => {
    const entries = [
      makeEntry("PARENT-A", ["src/a.ts"]),
      {
        ...makeEntry("CHILD-PARTIAL", ["src/c.ts"]),
        gate: {
          kind: "blockedBy" as const,
          tags: ["PARENT-A", "PARENT-B-NEVER-QUEUED"],
        },
      },
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "parent-a": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(PARENT-A): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["PARENT-A"]);

    const onDisk = readPendingFromDisk(fx.repo);
    expect(onDisk).toEqual([
      {
        ...makeEntry("CHILD-PARTIAL", ["src/c.ts"]),
        gate: {
          kind: "blockedBy",
          tags: ["PARENT-B-NEVER-QUEUED"],
        },
      },
    ]);
  });
});

/**
 * CHAIN-MAXPARALLEL-CHAIN-OVERRIDABLE — `Chain.supervisorPolicy.maxParallel`
 * (`src/Phase.ts`) joins `quarantineScope`/`abortThreshold` as a
 * chain-overridable default for `runFanout`'s wave width — the slots it holds
 * open at once, which is also the cap `partitionByFileOverlap`
 * (`src/partition.ts`) places its initial fill under. Unlike those two knobs
 * this needs no `superviseLoop`/CLI pre-read: it is tick-scoped, not
 * run-scoped — `runFanout` reads it straight off the chain the tick already
 * resolved.
 *
 * The width is not a ship limit: a freed slot pulls the next pickable entry
 * (`spec/worktrees.md`, *Fanout and worktrees — provisioning, isolation,
 * teardown*), so a queue of disjoint entries drains in one tick whatever the
 * width. What the declaration decides is how many agents are open at once, and
 * `probedFanoutAgent`'s peak is the seam that observes it.
 */
describe("Dispatcher fanout — supervisorPolicy.maxParallel overrides the batch width (CHAIN-MAXPARALLEL-CHAIN-OVERRIDABLE)", () => {
  it("a chain declaring supervisorPolicy.maxParallel: 2 ships only the first two of three disjoint entries", async () => {
    const entries = [
      makeEntry("MP-A", ["src/mp-a.ts"]),
      makeEntry("MP-B", ["src/mp-b.ts"]),
      makeEntry("MP-C", ["src/mp-c.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 2 },
    };

    // openAt 2: the declared width. Three disjoint entries are pickable, so a
    // wave that ran wider would open a third slot and the peak would say so.
    const { agent, peak } = probedFanoutAgent(
      {
        "mp-a": (cwd) =>
          writeAndCommit(cwd, "src/mp-a.ts", "from-A\n", "build(MP-A): ship"),
        "mp-b": (cwd) =>
          writeAndCommit(cwd, "src/mp-b.ts", "from-B\n", "build(MP-B): ship"),
        "mp-c": (cwd) =>
          writeAndCommit(cwd, "src/mp-c.ts", "from-C\n", "build(MP-C): ship"),
      },
      2,
    );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      // DispatcherOptions.maxParallel deliberately unset — the chain's
      // declaration is what's under test, not the embedder fallback.
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    // The declaration is a width, not a ship limit: the wave held two agents
    // open at once and the third entry went into the slot the first merge
    // freed, so all three ship in this one tick and the queue drains.
    expect(peak()).toBe(2);
    // Sorted: a wave carries each span as its own agent finishes
    // (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
    // teardown"), so the order clean siblings reach trunk in is finish
    // order and is no part of this case.
    expectShippedTags(outcome.result, ["MP-A", "MP-B", "MP-C"]);
    expect(outcome.result?.pendingAfter).toEqual([]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("a dispatcher constructed with no maxParallel opens four slots", async () => {
    const entries = [
      makeEntry("MPD-A", ["src/mpd-a.ts"]),
      makeEntry("MPD-B", ["src/mpd-b.ts"]),
      makeEntry("MPD-C", ["src/mpd-c.ts"]),
      makeEntry("MPD-D", ["src/mpd-d.ts"]),
      makeEntry("MPD-E", ["src/mpd-e.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    // No supervisorPolicy at all — the undeclared-fields-fall-through case.
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // openAt 4: the built-in default. Five disjoint entries are pickable, so a
    // wave that ran wider would open a fifth slot and the peak would say so.
    const { agent, peak } = probedFanoutAgent(
      {
        "mpd-a": (cwd) =>
          writeAndCommit(cwd, "src/mpd-a.ts", "from-A\n", "build(MPD-A): ship"),
        "mpd-b": (cwd) =>
          writeAndCommit(cwd, "src/mpd-b.ts", "from-B\n", "build(MPD-B): ship"),
        "mpd-c": (cwd) =>
          writeAndCommit(cwd, "src/mpd-c.ts", "from-C\n", "build(MPD-C): ship"),
        "mpd-d": (cwd) =>
          writeAndCommit(cwd, "src/mpd-d.ts", "from-D\n", "build(MPD-D): ship"),
        "mpd-e": (cwd) =>
          writeAndCommit(cwd, "src/mpd-e.ts", "from-E\n", "build(MPD-E): ship"),
      },
      4,
    );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      // No DispatcherOptions.maxParallel either — proving the built-in
      // default (4) survives both undeclared surfaces unchanged.
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    // The width is this case's subject, and the width is the peak: the fifth
    // entry rides the slot the first merge freed rather than the next tick.
    expect(peak()).toBe(4);
    // Sorted: a wave carries each span as its own agent finishes
    // (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
    // teardown"), so which of the five reaches trunk first is finish order.
    expectShippedTags(outcome.result, [
      "MPD-A",
      "MPD-B",
      "MPD-C",
      "MPD-D",
      "MPD-E",
    ]);
    expect(outcome.result?.pendingAfter).toEqual([]);
  });
});

/**
 * The embedder's half of the wave width, refused where the chain's half
 * already is (`tests/chain.test.ts`): `DispatcherOptions.maxParallel` is read
 * by the wave's slot fill and by nothing before it, so a width that opens no
 * slot used to bind unread and surface only as every tick of the run
 * reporting a queue that was ready and went untouched
 * (`.claude/rules/engineering.md`, *Loud or nothing*). Clamping to one is the
 * degradation the same posture turns down on the declared side: an embedder
 * that asked for no slots and got one reads as a correct wave.
 *
 * Construction is the whole subject, so these cases drive no queue and no
 * tick — the point is that the object the wave would have run never exists.
 * That an in-range width is honored is the peak cases above.
 */
describe("Dispatcher construction — a maxParallel that opens no slot refuses", () => {
  /** A dispatcher over the real fixture roots, differing only in the width. */
  function construct(maxParallel: number): Dispatcher {
    const opts: DispatcherOptions = {
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
      maxParallel,
    };
    return new Dispatcher(opts);
  }

  it("a dispatcher constructed with a maxParallel below one refuses", () => {
    // The fixture's own control: the same options with a width in range build,
    // so each refusal below is the value answering rather than an option set
    // the constructor refused for an unrelated reason.
    expect(() => construct(2)).not.toThrow();

    // Zero opens no slot at all, and a negative is the same wave one spelling
    // further out.
    expect(() => construct(0)).toThrow(
      /maxParallel: 0[\s\S]*must be a positive integer/,
    );
    expect(() => construct(-1)).toThrow(
      /maxParallel: -1[\s\S]*must be a positive integer/,
    );
    // And it says what omitting the option would have bound, so an embedder
    // reads the fallback off the refusal instead of out of the engine. Compared
    // whole: the omission clause is the only place the fallback is written
    // down, and an arm that stopped offering it would still match a pattern
    // over the range alone. The declared half of this width is compared the
    // same way (`tests/chain.test.ts`), and the required argument's — which
    // offers no omission at all — in `tests/partition.test.ts`.
    let refused = "";
    try {
      construct(0);
    } catch (err) {
      refused = (err as Error).message;
    }
    expect(refused).toBe(
      `dispatcher constructed with maxParallel: 0; it must be a positive ` +
        `integer — ${WAVE_WIDTH_FLOOR_REASON}. Omit it for the default of ` +
        `4 slots per wave.`,
    );
  });

  it("a dispatcher constructed with a fractional maxParallel refuses", () => {
    expect(() => construct(2)).not.toThrow();
    // A fraction is the same defect one rung quieter: `1.5` opens one slot and
    // the width the embedder passed is simply gone.
    expect(() => construct(1.5)).toThrow(
      /maxParallel: 1\.5[\s\S]*must be a positive integer/,
    );
  });
});

/**
 * WAVE-REFILLS-A-FREED-SLOT — `spec/worktrees.md`, *Fanout and worktrees —
 * provisioning, isolation, teardown*: a slot a merged entry frees pulls the
 * next pickable entry disjoint from everything still in flight and provisions
 * it alone, from trunk as it then stands, and the tick ends when nothing is
 * pickable rather than when one batch has drained.
 *
 * The width `maxParallel` declares stays what it was (CHAIN-MAXPARALLEL above);
 * what changes is that the width no longer bounds how many entries a tick
 * ships. Each case below is red on a wave that stops at `batches[0]`.
 */
describe("Dispatcher fanout — a freed slot pulls the next disjoint entry (WAVE-REFILLS-A-FREED-SLOT)", () => {
  it("a slot freed by a merged entry pulls the next pickable entry disjoint from what is still in flight", async () => {
    // Queue order (tag ascending): RF-A, RF-B, RF-C, RF-D.
    // RF-C collides with RF-B and with nothing else, so it is the entry the
    // freed slot must *skip*: the pick is disjointness against what is still
    // in flight, not "the next entry in the queue".
    const entries = [
      makeEntry("RF-A", ["src/rf-a.ts"]),
      makeEntry("RF-B", ["src/rf-shared.ts"]),
      makeEntry("RF-C", ["src/rf-shared.ts"]),
      makeEntry("RF-D", ["src/rf-d.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 2 },
    };

    const fileBySlug: Record<string, string> = {
      "rf-a": "src/rf-a.ts",
      "rf-b": "src/rf-shared.ts",
      "rf-c": "src/rf-shared.ts",
      "rf-d": "src/rf-d.ts",
    };
    // RF-B holds its slot open until a third agent starts, so the pick the
    // freed slot makes is observed while RF-B is genuinely still in flight.
    // A wave that stopped at its first batch never starts a third agent and
    // leaves RF-B on this barrier — the case then fails its own timeout
    // rather than reporting a plausible order (the probe discipline
    // `probedFanoutAgent` above states).
    const order: string[] = [];
    let openBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      openBarrier = resolve;
    });
    const agent: Agent = {
      name: "refill-probe",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        order.push(slug);
        if (order.length >= 3) openBarrier();
        if (slug === "rf-b") await barrier;
        await writeAndCommit(
          inv.cwd,
          fileBySlug[slug]!,
          `${slug}\n`,
          `build(${slug}): ship`,
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // The initial fill is the two-wide head of the queue; which of the two
    // reached its agent first is scheduling and no part of this case.
    expect(order.length).toBe(4);
    expect([...order.slice(0, 2)].sort()).toEqual(["rf-a", "rf-b"]);
    // The slot RF-A's merge freed pulled RF-D, not the queue's own next entry:
    // RF-C still collided with RF-B, which was still in flight.
    expect(order[2]).toBe("rf-d");
    // RF-C only became pickable-into-a-slot once RF-B left flight.
    expect(order[3]).toBe("rf-c");
    expectShippedTags(outcome.result, ["RF-A", "RF-B", "RF-C", "RF-D"]);
    expect(outcome.result?.pendingAfter).toEqual([]);
  });

  it("an entry a freed slot pulls is provisioned from the tip it is pulled at rather than the tip the wave started on", async () => {
    const entries = [
      makeEntry("TB-A", ["src/tb-a.ts"]),
      makeEntry("TB-B", ["src/tb-b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // One slot wide, so TB-B can only run as the refill of the slot TB-A's
    // merge freed — and its base is therefore the trunk that merge left.
    const baseBySlug: Record<string, string> = {};
    const recordBase: Gate = {
      name: "record-base",
      when: "afterCommit",
      async run(ctx) {
        baseBySlug[basename(ctx.repoRoot)] = ctx.baseSha;
        return { ok: true, message: "recorded" };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [recordBase],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 1 },
    };

    // What TB-B's own worktree held of TB-A's shipped file: the base read as
    // bytes rather than as a sha.
    let sawFromA: string | undefined;
    const agent: Agent = {
      name: "refill-base-probe",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        if (slug === "tb-b") {
          sawFromA = await readFile(join(inv.cwd, "src/tb-a.ts"), "utf8");
        }
        await writeAndCommit(
          inv.cwd,
          slug === "tb-a" ? "src/tb-a.ts" : "src/tb-b.ts",
          `${slug}\n`,
          `build(${slug}): ship`,
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const preHead = await head(fx.repo);
    const outcome = await dispatcher.tick();

    expectShippedTags(outcome.result, ["TB-A", "TB-B"]);
    // The wave-level base is the tip the tick started on, and it is TB-A's
    // own: TB-A was the initial fill.
    expect(outcome.result?.baseSha).toBe(preHead);
    expect(baseBySlug["tb-a"]).toBe(preHead);
    // TB-B's is not — its worktree was cut after TB-A's span landed, which is
    // why TB-A's shipped bytes were already checked out in it.
    expect(baseBySlug["tb-b"]).toBeDefined();
    expect(baseBySlug["tb-b"]).not.toBe(preHead);
    expect(sawFromA).toBe("tb-a\n");
  });

  it("a prompt template edited on trunk mid-wave does not reach a slot the wave refilled", async () => {
    // spec/loop.md, *One tick is one fresh process*: a wave that refills can
    // outlast a ship that rewrote the phase's prompt, and the pair that never
    // splits is the template and the code that fills it. The process holds the
    // `promptArgs` builder it started on, so a refilled slot handed a newer
    // template would be filling this tick's words with the last tick's code.
    const entries = [
      makeEntry("PT-A", ["src/pt-a.ts"]),
      makeEntry("PT-B", ["src/pt-b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // One slot wide, so PT-B can only run as the refill of the slot PT-A's
    // merge freed — after PT-A's agent rewrote the file below.
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 1 },
    };

    // The file the render resolves — `phase.promptPath` against the config
    // dir — as the primary checkout holds it. A ship rewriting the prompt is
    // this write: what the next *process* would read, landing while this one
    // still has a slot to fill.
    const templateFile = join(fx.configDir, "prompt.md");
    const before = await readFile(templateFile, "utf8");
    const AFTER = "REWRITTEN TEMPLATE: a line the wave's own process never loaded\n";

    const promptBySlug: Record<string, string> = {};
    const agent: Agent = {
      name: "template-refill-probe",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        promptBySlug[slug] = inv.prompt;
        if (slug === "pt-a") await writeFile(templateFile, AFTER, "utf8");
        await writeAndCommit(
          inv.cwd,
          slug === "pt-a" ? "src/pt-a.ts" : "src/pt-b.ts",
          `${slug}\n`,
          `build(${slug}): ship`,
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity, three ways: both slots ran, PT-B really was the refill of
    // the freed slot rather than a second initial fill, and the edit really
    // landed on the file a render resolves.
    expectShippedTags(outcome.result, ["PT-A", "PT-B"]);
    expect(Object.keys(promptBySlug).sort()).toEqual(["pt-a", "pt-b"]);
    expect(await readFile(templateFile, "utf8")).toBe(AFTER);
    expect(before).not.toBe(AFTER);
    // The task body each slot was handed: the template alone, sliced past the
    // dispatcher-owned `<harness>` block, so the negative below reads the
    // block the case is about rather than whatever else the prompt quotes.
    const taskBody = (slug: string): string => {
      const prompt = promptBySlug[slug]!;
      const end = prompt.indexOf("</harness>");
      expect(end, `${slug}'s prompt carries a harness block`).toBeGreaterThan(-1);
      return prompt.slice(end + "</harness>".length);
    };
    expect(taskBody("pt-a")).toContain(before.trim());

    // And the refilled slot was handed the same one: the template this
    // process loaded, not the one on disk when its worktree was cut.
    expect(taskBody("pt-b")).toContain(before.trim());
    expect(taskBody("pt-b")).not.toContain("REWRITTEN TEMPLATE");
  });

  it("a wave keeps pulling pickable entries until none remain rather than ending with its first batch", async () => {
    // Three entries all colliding on one file: the partition puts exactly one
    // in each batch, so a wave that ended with its first batch shipped one and
    // left two pending however wide it ran.
    const entries = [
      makeEntry("QD-A", ["src/queue-drain.ts"]),
      makeEntry("QD-B", ["src/queue-drain.ts"]),
      makeEntry("QD-C", ["src/queue-drain.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "qd-a": (cwd) =>
        writeAndCommit(cwd, "src/queue-drain.ts", "A\n", "build(QD-A): ship"),
      "qd-b": (cwd) =>
        writeAndCommit(cwd, "src/queue-drain.ts", "B\n", "build(QD-B): ship"),
      "qd-c": (cwd) =>
        writeAndCommit(cwd, "src/queue-drain.ts", "C\n", "build(QD-C): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Every entry shipped in this one tick, in queue order — each slot could
    // hold only one of them at a time, so the order spans landed in is the
    // order they were pulled.
    expect(outcome.result?.shippedTags).toEqual(["QD-A", "QD-B", "QD-C"]);
    expect(outcome.result?.pendingAfter).toEqual([]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    // Each refill was cut from the trunk the merge before it left, so the
    // last writer's bytes are on trunk and no cherry-pick conflicted.
    expect(await readFile(join(fx.repo, "src/queue-drain.ts"), "utf8")).toBe(
      "C\n",
    );
  });
});

/**
 * THE-REFILL-READS-THE-LIVE-QUEUE-AND-THE-STOP-FLAG — `spec/worktrees.md`,
 * *Fanout and worktrees — provisioning, isolation, teardown*: a freed slot
 * reads the queue **as it stands**, in the queue's own order, skipping every entry
 * this wave has already attempted, and the wave ends when nothing it has not
 * attempted is pickable or the run is torn down.
 *
 * Both are invisible to a wave that splices a wave-start snapshot: the
 * snapshot cannot hold an entry filed after it was taken, and the dispatcher's
 * in-process stop signal is not the flag `flume stop` writes — a supervisor
 * reads that at its child boundary, which a wave long enough to outlast many
 * merges never reaches.
 */
describe("Dispatcher fanout — a freed slot reads the live queue and the stop flag", () => {
  it("a wave pulls an entry filed mid-wave that its opening selection never held", async () => {
    // One slot wide, so every entry past the first is a refill and the
    // invocation order *is* the pick order. Both of these are filed by one
    // dated commit, so they share a filing time and the tag orders them
    // (`byFilingThenTag`, `src/filingOrder.ts`): MW-A-HEAD leads, and
    // MW-C-TAIL is the only entry the wave opens beside it. The entry filed
    // mid-wave is filed after both, so the queue's order puts it last — which
    // is why it running at all is this case's claim.
    await commitEntryFiles(
      fx.repo,
      Object.fromEntries(
        [
          makeEntry("MW-A-HEAD", ["src/mw-a-head.ts"]),
          makeEntry("MW-C-TAIL", ["src/mw-c-tail.ts"]),
        ].map((entry) => [
          entryFileName(entry.tag),
          JSON.stringify(entry, null, 2) + "\n",
        ]),
      ),
      "2024-01-01T00:00:00Z",
    );
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 1 },
    };

    // Filed onto trunk while MW-A-HEAD's agent runs, behind the entry the
    // wave opened beside it — a filing is as new as the commit that made it.
    // Committed, not merely written: every dispatch read resolves the
    // committed tip (spec/pending.md, "Dispatch reads come from the tip, not
    // the tree").
    const filedMidWave: PendingEntry = makeEntry("MW-B-MIDWAVE", [
      "src/mw-b-midwave.ts",
    ]);

    const order: string[] = [];
    const fileBySlug: Record<string, string> = {
      "mw-a-head": "src/mw-a-head.ts",
      "mw-b-midwave": "src/mw-b-midwave.ts",
      "mw-c-tail": "src/mw-c-tail.ts",
    };
    const agent: Agent = {
      name: "live-queue-probe",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        order.push(slug);
        if (slug === "mw-a-head") {
          await commitEntryFile(
            fx.repo,
            entryFileName("MW-B-MIDWAVE"),
            JSON.stringify(filedMidWave, null, 2) + "\n",
          );
        }
        await writeAndCommit(
          inv.cwd,
          fileBySlug[slug]!,
          `${slug}\n`,
          `build(${slug}): ship`,
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // The freed slot re-read the queue: MW-B-MIDWAVE did not exist when the
    // wave selected, so no snapshot of that selection could have offered it,
    // and the wave served it after the entry it started with — its filing is
    // the newest of the three.
    expect(order).toEqual(["mw-a-head", "mw-c-tail", "mw-b-midwave"]);
    expectShippedTags(outcome.result, [
      "MW-A-HEAD",
      "MW-B-MIDWAVE",
      "MW-C-TAIL",
    ]);
    expect(outcome.result?.pendingAfter).toEqual([]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("a wave pulls nothing more once the stop flag is written while a slot's agent runs", async () => {
    const entries = [
      makeEntry("SF-A", ["src/sf-a.ts"]),
      makeEntry("SF-B", ["src/sf-b.ts"]),
      makeEntry("SF-C", ["src/sf-c.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 2 },
    };

    // SF-A writes the flag; SF-B holds until it is on disk, so both slots
    // this wave opened are still in flight when the stop lands and neither
    // refill can have read the disk before it. The wave's own ending is
    // therefore the flag and never a drained queue — SF-C is pickable
    // throughout.
    let flagWritten!: () => void;
    const stopped = new Promise<void>((resolve) => {
      flagWritten = resolve;
    });
    const order: string[] = [];
    const fileBySlug: Record<string, string> = {
      "sf-a": "src/sf-a.ts",
      "sf-b": "src/sf-b.ts",
      "sf-c": "src/sf-c.ts",
    };
    const agent: Agent = {
      name: "stop-flag-probe",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        order.push(slug);
        if (slug === "sf-a") {
          await writeFile(
            stopFlagPath(join(fx.repo, ".flume")),
            "stopped by test\n",
            "utf8",
          );
          flagWritten();
        } else {
          await stopped;
        }
        await writeAndCommit(
          inv.cwd,
          fileBySlug[slug]!,
          `${slug}\n`,
          `build(${slug}): ship`,
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      // The flag ends a supervised wave's refill; the run is told which it is
      // (spec/loop.md, *Graceful stop — the stop flag*).
      supervisedRun: true,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Nothing was pulled past the two slots the wave opened.
    expect([...order].sort()).toEqual(["sf-a", "sf-b"]);
    // And both of those finished and merged — a stop ends the pulling, never
    // the spans already in flight.
    expectShippedTags(outcome.result, ["SF-A", "SF-B"]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["SF-C"]);
  });

  it("a bare tick's wave keeps refilling over a stop flag it was never told to honor", async () => {
    // The converse arm of the case above, and the reason the fact is told
    // rather than read unconditionally: `flume tick` is the operator's own
    // explicit action, and it is the command they use to test a staged fix
    // before acking the stop (spec/loop.md, *Graceful stop — the stop flag*).
    const entries = [
      makeEntry("BT-A", ["src/bt-a.ts"]),
      makeEntry("BT-B", ["src/bt-b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 1 },
    };

    // Already on disk before the tick starts, so the very first refill would
    // read it if this run honored the flag.
    await writeFile(
      stopFlagPath(join(fx.repo, ".flume")),
      "stopped by test\n",
      "utf8",
    );

    const agent = fanoutAgent({
      "bt-a": (cwd) =>
        writeAndCommit(cwd, "src/bt-a.ts", "A\n", "build(BT-A): ship"),
      "bt-b": (cwd) =>
        writeAndCommit(cwd, "src/bt-b.ts", "B\n", "build(BT-B): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // One slot wide, so BT-B could only have reached an agent as the refill
    // of the slot BT-A's merge freed.
    expect(outcome.result?.shippedTags).toEqual(["BT-A", "BT-B"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("a wave never pulls an entry it has already attempted", async () => {
    // NP-A's agent commits nothing, so NP-A is still in the queue — and
    // still pickable — at every refill after it. A wave re-reading the queue
    // is offered it each time; the attempted set is what declines it.
    const entries = [
      makeEntry("NP-A", ["src/np-a.ts"]),
      makeEntry("NP-B", ["src/np-b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 1 },
    };

    const invocations: string[] = [];
    const agent: Agent = {
      name: "attempted-once-probe",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        invocations.push(slug);
        if (slug === "np-b") {
          await writeAndCommit(inv.cwd, "src/np-b.ts", "B\n", "build(NP-B): ship");
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Both entries reached an agent, each exactly once: the vacuity guard is
    // that NP-A ran at all, and the claim is that it ran no second time
    // however many refills the wave made.
    expect(invocations).toEqual(["np-a", "np-b"]);
    expect(outcome.result?.shippedTags).toEqual(["NP-B"]);
    // NP-A stayed pending — it was attempted, not shipped, and a wave that
    // re-picked it would have spent a second agent on the same attempt.
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["NP-A"]);
  });

  it("a refill-pulled entry's TickContext names a prior-attempt record written earlier in the same wave", async () => {
    // One slot wide, so RP-SECOND can only reach an agent as the refill of
    // the slot RP-FIRST freed — and RP-FIRST's agent commits nothing, so the
    // engine has filed its clean-exit record before that slot frees. The
    // refill re-selects over the store as it then stands; the context it
    // hands the entry it pulled is that same store, never the wave's opening
    // read (`spec/chain.md`, *What a hook receives*).
    const first = makeEntry("RP-FIRST", ["src/rp-first.ts"]);
    const second = makeEntry("RP-SECOND", ["src/rp-second.ts"]);
    await writePending(fx.repo, [first, second]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const seen = new Map<
      string,
      ReadonlyMap<string, PriorAttempt> | undefined
    >();
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
      promptArgs: (ctx) => {
        seen.set(ctx.assignedEntry!.tag, ctx.priorAttempts);
        return {};
      },
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 1 },
    };

    const agent: Agent = {
      name: "refill-records-probe",
      async invoke(inv) {
        if (basename(inv.cwd) === "rp-second") {
          await writeAndCommit(
            inv.cwd,
            "src/rp-second.ts",
            "B\n",
            "build(RP-SECOND): ship",
          );
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    // Non-vacuity: both entries reached `promptArgs` in queue order, the
    // first one walled, and the record this case is about is on disk.
    expect([...seen.keys()]).toEqual(["RP-FIRST", "RP-SECOND"]);
    expect(seen.get("RP-SECOND")).toBeDefined();
    expect(outcome.result?.shippedTags).toEqual(["RP-SECOND"]);
    expect(
      existsSync(
        priorAttemptPath(join(fx.repo, ".flume"), entryRef("RP-FIRST")),
      ),
    ).toBe(true);

    // The wave opened on an empty store, so RP-FIRST's own context carried
    // nothing — which is what makes the map below a re-read rather than the
    // opening one handed on.
    expect([...seen.get("RP-FIRST")!.keys()]).toEqual([]);
    const refilled = seen.get("RP-SECOND")!;
    expect([...refilled.keys()]).toEqual([entryAttemptKey(first)]);
    expect(refilled.get(entryAttemptKey(first))?.mode).toBe("clean-exit");
  });

  /**
   * What a freed slot's re-read hands back when the queue stopped resolving
   * under the wave — the two arms of `readPendingForDecision`
   * (`src/pendingLedger.ts`) reached from the refill rather than from a tick's
   * opening read.
   *
   * Both cases are one slot wide and shaped the same way: the first entry
   * ships over a queue that still parses, and the second commits nothing, so
   * its own pick writes no ledger rewrite (`commitAttemptLedger`,
   * `src/waveMerge.ts`) and the corruption it lands on trunk is first read by
   * the refill behind it. Which arm the read takes is the phase's declared
   * fence and nothing else.
   */
  const MID_WAVE_CORRUPT = "{ corrupted mid-wave, not json";

  /**
   * The wave both cases drive: `A` ships a span, `B` corrupts the committed
   * queue and exits clean. Returns the tick settled either way — whether it
   * throws at all is one of the two properties under test.
   */
  async function waveWalledByRefillRead(writablePaths: string[]): Promise<{
    outcome: Awaited<ReturnType<Dispatcher["tick"]>> | undefined;
    thrown: unknown;
    invocations: string[];
  }> {
    await writePending(fx.repo, [
      makeEntry("QR-A", ["src/qr-a.ts"]),
      makeEntry("QR-B", ["src/qr-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths,
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      // One slot, so QR-B reaches an agent only as the refill of the slot
      // QR-A's merge freed, and the read after QR-B is the one that meets the
      // corruption — with QR-A's span already on trunk.
      supervisorPolicy: { maxParallel: 1 },
    };

    const invocations: string[] = [];
    const agent: Agent = {
      name: "refill-read-probe",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        invocations.push(slug);
        if (slug === "qr-a") {
          await writeAndCommit(
            inv.cwd,
            "src/qr-a.ts",
            "A\n",
            "build(QR-A): ship",
          );
        } else {
          await commitEntryFile(
            fx.repo,
            entryFileName("CORRUPT"),
            MID_WAVE_CORRUPT,
          );
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    let outcome: Awaited<ReturnType<Dispatcher["tick"]>> | undefined;
    let thrown: unknown;
    try {
      outcome = await dispatcher.tick();
    } catch (err) {
      thrown = err;
    }
    return { outcome, thrown, invocations };
  }

  it("a wave whose mid-wave queue re-read did not parse reports the parse failure on its result", async () => {
    // The queue's entry files are this phase's to rewrite, so the re-read
    // hands the failure back rather than refusing: the wave pulls nothing
    // further and completes with the entries it already had.
    const { outcome, thrown, invocations } = await waveWalledByRefillRead([
      "src/**",
      ".flume/plan/pending/*.json",
    ]);

    expect(thrown).toBeUndefined();
    // Vacuity: both slots ran, so this wave really did take a refill read
    // over a queue that parsed and then one that did not — and the span
    // behind the wall reached trunk.
    expect(invocations).toEqual(["qr-a", "qr-b"]);
    expect(outcome?.result?.shippedTags).toEqual(["QR-A"]);
    expect(outcome?.result?.nothingPickable).toBeUndefined();

    // The claim: the wall is a fact of this tick on the surface a handoff
    // reads, under the field the opening read already reports through — so
    // "the queue stopped resolving" is distinguishable from "the wave drained
    // it", which `pendingAfter`/`pickableAfter` alone cannot say.
    const failure = outcome?.result?.queueParseFailure;
    expect(failure?.path).toBe(".flume/plan/pending");
    expect(failure?.errors.map((e) => e.file)).toEqual([
      entryFileName("CORRUPT"),
    ]);
  });

  it("a wave walled by a mid-wave queue re-read the phase cannot rewrite reports a verdict naming the spans it shipped", async () => {
    // The same wave, with the queue outside the fence: this re-read refuses
    // outright (`readPendingForDecision`, `src/pendingLedger.ts`) from inside
    // a freed slot's continuation, and QR-A's span is already on trunk when
    // it does.
    const { outcome, thrown, invocations } = await waveWalledByRefillRead([
      "src/**",
    ]);

    expect(thrown).toBeUndefined();
    expect(invocations).toEqual(["qr-a", "qr-b"]);
    expect(outcome?.failed).toBe(true);
    // A queue a fresh process reads the same bytes out of: mount-dead, the
    // same class the opening read's refusal carries.
    expect(outcome?.ledgerRefusal).toBe("parse-failure");

    // The claim: the refusal rides out past the settled wave carrying its
    // facts, the way the ledger rewrite's refusal already does — not bare,
    // where `tick()` would read it as a decide-read that refused before any
    // agent ran and the wave's verdict would vanish with the throw.
    const verdict = outcome?.verdict;
    expect(verdict).toBeDefined();
    expect(verdict?.shippedTags).toEqual(["QR-A"]);
    expect(verdict?.committed).toBe(true);
    // Both picks are named, so the verdict is the settled wave's and not one
    // built at the refusing slot.
    expect(verdict?.tags).toEqual(["QR-A", "QR-B"]);
    // And it names which read refused: an operator repairs a queue nothing
    // can parse differently from a ledger commit git refused.
    expect(verdict?.summary).toContain("mid-wave queue re-read refused");

    // The refusal preserved the bytes rather than deriving a rewrite from a
    // read that failed.
    expect(
      await readFile(join(queueDirOf(fx.repo), entryFileName("CORRUPT")), "utf8"),
    ).toBe(MID_WAVE_CORRUPT);
  });
});



/**
 * THE-DEFAULT-QUEUE-ORDER-IS-OLDEST-FILING-THEN-TAG — `spec/pending.md`, *The
 * entry core*: the queue's order is computed at every selection, and the
 * order it takes where a chain declares none of its own is oldest filing
 * first — the oldest commit that added a file under the tag, read from git —
 * then tag ascending.
 *
 * Every case drives a whole `Dispatcher.tick()` one slot wide, so the order the
 * wave served *is* the order its spans landed in: the real filing read runs
 * over a real history, through the real selection, rather than a comparator
 * asserted beside a map the case built by hand
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * Each case files the entry whose tag sorts **last** first, so a tree ordering
 * by the tag alone reds on it, and dates every filing commit, since git stamps
 * a commit time in whole seconds and entries filed inside one second tie — the
 * tie the last case is about, and one the fixture's own speed would otherwise
 * hand the cases that are about the filing axis.
 */
/**
 * spec/worktrees.md, *A refill asks the chain*: a wave pulls until one of the
 * engine's own closures fires and, past those, until the phase's
 * `shouldRefill` declines. Driven here over real waves rather than over the
 * predicate alone, because what the hook buys is where the engine asks it —
 * after those closures, before an entry is selected, once per refill read —
 * and none of that is observable from the predicate's own answer.
 *
 * One slot wide where the claim is what the wave pulled, so the invocation
 * order *is* the pick order and every entry past the first is a refill; two
 * wide where the claim is that a decline leaves the spans in flight alone,
 * which a width of one has nothing to show.
 */
describe("Dispatcher fanout — the chain's voice at the refill boundary", () => {
  /**
   * The phase every case here drives, differing only in the predicate: a
   * fanout phase with no gates, so what a wave does between its picks is the
   * pick machinery and nothing else.
   */
  const refillPhase = (shouldRefill: (ctx: RefillContext) => boolean): Phase =>
    makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
      shouldRefill,
    });

  const refillChain = (phase: Phase, maxParallel: number): Chain => ({
    phases: [phase],
    humanOnly: [],
    supervisorPolicy: { maxParallel },
  });

  it("a wave whose shouldRefill declines pulls nothing further and the entries in flight still merge", async () => {
    await writePending(fx.repo, [
      makeEntry("RD-A", ["src/rd-a.ts"]),
      makeEntry("RD-B", ["src/rd-b.ts"]),
      makeEntry("RD-C", ["src/rd-c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const consults: RefillContext[] = [];
    const order: string[] = [];
    // RD-B holds until the refill read of the slot RD-A frees has taken its
    // consult, so the decline lands with RD-B's span still in flight: the
    // wave's own ending is the chain's answer and never a drained queue —
    // RD-C is pickable throughout, and its action ships like the others, so
    // a wave that pulled it would say so in `shippedTags`.
    const agent = fanoutAgent({
      "rd-a": async (cwd) => {
        order.push("rd-a");
        await writeAndCommit(cwd, "src/rd-a.ts", "a\n", "build(rd-a): ship");
      },
      "rd-b": async (cwd) => {
        order.push("rd-b");
        await waitFor("the refill read that consults the chain", () =>
          consults.length > 0 ? true : undefined,
        );
        await writeAndCommit(cwd, "src/rd-b.ts", "b\n", "build(rd-b): ship");
      },
      "rd-c": async (cwd) => {
        order.push("rd-c");
        await writeAndCommit(cwd, "src/rd-c.ts", "c\n", "build(rd-c): ship");
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(
        refillChain(
          refillPhase((ctx) => {
            consults.push(ctx);
            return false;
          }),
          2,
        ),
      ),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the wave reached a refill read and asked there — and asked
    // exactly once, which is the "not asked again in that wave" half: RD-B's
    // own refill read came after the decline and took no consult.
    expect(consults).toHaveLength(1);
    // Nothing was pulled past the two slots the wave opened.
    expect([...order].sort()).toEqual(["rd-a", "rd-b"]);
    // And both of those finished and merged: a decline ends the pulling, not
    // the spans already in flight.
    expectShippedTags(outcome.result, ["RD-A", "RD-B"]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["RD-C"]);
    // The tip it closed them at, reported on both surfaces the wave writes —
    // and with no message, which is what tells a decline from a throw.
    const closed: RefillsClosed | undefined = outcome.result?.refillsClosed;
    expect(closed).toEqual({ tipSha: consults[0]!.tipSha });
    expect(outcome.verdict?.refillsClosed).toEqual({
      tipSha: consults[0]!.tipSha,
    });
  });

  /**
   * A wave of two slots whose tails take their refill reads inside one
   * another's window — the case above cannot show it, because its decline is
   * serialized behind a `waitFor` and the second tail's read starts after it.
   *
   * A refill read clears the wave's closures, then reads the queue, the tip
   * and the span trunk gained, and only then consults; every slot tail runs
   * its own read with nothing serializing them, so a sibling's decline lands
   * inside that window. Provisioning is the lever that opens it: a plain file
   * standing where the worktree base belongs fails `createWorktree` for every
   * entry, so each slot settles with no agent, no merge and no worktree to
   * take down, and the second slot's tail reaches its read within one git
   * child of the first — while that first read is still resolving its own
   * tip. A slot that provisioned pays a serialized teardown before its tail,
   * which is wider than the window it would have to land in.
   */
  const waveOverTwoFailedSlots = async (
    shouldRefill: (ctx: RefillContext) => boolean,
  ): Promise<TickOutcome> => {
    await writePending(fx.repo, [
      makeEntry("RW-A", ["src/rw-a.ts"]),
      makeEntry("RW-B", ["src/rw-b.ts"]),
      makeEntry("RW-C", ["src/rw-c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const base = worktreesBase(join(fx.repo, ".flume"));
    await rm(base, { recursive: true, force: true });
    await writeFile(base, "a plain file where the worktree base belongs\n");

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(refillChain(refillPhase(shouldRefill), 2)),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // No slug registered: an agent reached at all is a slot that
      // provisioned, which is this fixture failing rather than the engine.
      agent: fanoutAgent({}),
      log: silent,
    });
    return dispatcher.tick();
  };

  it("a refill read already in flight does not consult a shouldRefill this wave has already declined", async () => {
    const consults: RefillContext[] = [];
    const outcome = await waveOverTwoFailedSlots((ctx) => {
      consults.push(ctx);
      return false;
    });

    // Non-vacuity: both slots the wave opened settled, so there were two
    // refill reads to ask — and neither reached an agent, which is what put
    // the second read inside the first one's window.
    expect(outcome.provisionFailures?.map((f) => f.tag).sort()).toEqual([
      "RW-A",
      "RW-B",
    ]);
    // Asked once across the two: the read that closed the refills is the last
    // one that reaches the predicate in this wave.
    expect(consults).toHaveLength(1);
    expect(outcome.result?.refillsClosed).toEqual({
      tipSha: consults[0]!.tipSha,
    });
    // And the decline ended the pulling: nothing left the queue.
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "RW-A",
      "RW-B",
      "RW-C",
    ]);
  });

  it("a decline is not overwritten by a later tail's consult, so the wave's record stays a decline rather than a throw", async () => {
    const consults: RefillContext[] = [];
    const outcome = await waveOverTwoFailedSlots((ctx) => {
      consults.push(ctx);
      // A second asking answers the one way that is visible on the record a
      // decline already wrote: the message a throw carries beside the tip
      // (`RefillsClosed`, `src/tickVerdict.ts`).
      if (consults.length > 1) throw new Error("asked past its own decline");
      return false;
    });

    // Non-vacuity, both halves: two slots settled, so two tails took a refill
    // read, and the predicate really was asked at one of them.
    expect(outcome.provisionFailures).toHaveLength(2);
    expect(consults.length).toBeGreaterThan(0);
    // The record is the read that closed the refills — its tip, and no
    // message, which is what tells a decline from a throw.
    const closed = { tipSha: consults[0]!.tipSha };
    expect(outcome.result?.refillsClosed).toEqual(closed);
    expect(outcome.verdict?.refillsClosed).toEqual(closed);
  });

  it("shouldRefill is handed the wave's base, the tip the refill read and the paths trunk gained between them", async () => {
    await writePending(fx.repo, [
      makeEntry("RG-A", ["src/rg-a.ts"]),
      makeEntry("RG-B", ["src/rg-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    // Read here rather than off the context under test: a base the engine
    // also handed over proves nothing about which tip the wave opened on.
    const baseSha = await git.revParse(fx.repo);

    const consults: RefillContext[] = [];
    const agent = fanoutAgent({
      "rg-a": async (cwd) => {
        await writeAndCommit(cwd, "src/rg-a.ts", "a\n", "build(rg-a): ship");
      },
      "rg-b": async (cwd) => {
        await writeAndCommit(cwd, "src/rg-b.ts", "b\n", "build(rg-b): ship");
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(
        refillChain(
          refillPhase((ctx) => {
            consults.push(ctx);
            return true;
          }),
          1,
        ),
      ),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: one slot wide, so RG-B reached an agent only as the refill
    // of the slot RG-A freed — the wave really pulled past its opening fill,
    // and a predicate answering `true` left it pulling.
    expectShippedTags(outcome.result, ["RG-A", "RG-B"]);
    expect(consults.length).toBeGreaterThan(0);
    expect(outcome.result?.refillsClosed).toBeUndefined();

    const first = consults[0]!;
    expect(first.baseSha).toBe(baseSha);
    // The tip as that read saw it: trunk has moved, because RG-A's span and
    // the ledger commit that retired it both landed before the read.
    expect(first.tipSha).not.toBe(baseSha);
    // And the span between the two, in git's own spelling: RG-A's file, with
    // the queue file that ship deleted absent from it.
    expect(first.gainedPaths).toEqual(["src/rg-a.ts"]);
    expect(first.stateRootRel).toBe(".flume");
  });

  it("a path trunk deleted between the wave's base and the refill's tip is not among the gained paths", async () => {
    // Tracked at the wave's base, deleted by the span the wave's first pick
    // lands: present in `baseSha`, absent from `tipSha`, so a diff naming
    // every path that changed would name it and the context's own claim —
    // paths `tipSha` holds with content `baseSha` did not — would be false.
    await writeAndCommit(
      fx.repo,
      "src/rx-doomed.ts",
      "doomed\n",
      "test: a path the wave's first span deletes",
    );
    await writePending(fx.repo, [
      makeEntry("RX-A", ["src/rx-a.ts"]),
      makeEntry("RX-B", ["src/rx-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const consults: RefillContext[] = [];
    const agent = fanoutAgent({
      "rx-a": async (cwd) => {
        await writeFile(join(cwd, "src/rx-a.ts"), "a\n");
        await exec("git", ["rm", "-q", "--", "src/rx-doomed.ts"], { cwd });
        await exec("git", ["add", "--", "src/rx-a.ts"], { cwd });
        await exec("git", ["commit", "-q", "-m", "build(rx-a): ship"], { cwd });
      },
      "rx-b": async (cwd) => {
        await writeAndCommit(cwd, "src/rx-b.ts", "b\n", "build(rx-b): ship");
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(
        refillChain(
          refillPhase((ctx) => {
            consults.push(ctx);
            return true;
          }),
          1,
        ),
      ),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity, both halves: the wave refilled, and the span it carried
    // really did delete the path — trunk no longer holds it.
    expectShippedTags(outcome.result, ["RX-A", "RX-B"]);
    expect(consults.length).toBeGreaterThan(0);
    expect(existsSync(join(fx.repo, "src/rx-doomed.ts"))).toBe(false);

    expect(consults[0]!.gainedPaths).toEqual(["src/rx-a.ts"]);
  });

  it("a shouldRefill that throws closes the wave's refills and the throw is logged", async () => {
    await writePending(fx.repo, [
      makeEntry("RT-A", ["src/rt-a.ts"]),
      makeEntry("RT-B", ["src/rt-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const consults: RefillContext[] = [];
    const warnings: string[] = [];
    const agent = fanoutAgent({
      "rt-a": async (cwd) => {
        await writeAndCommit(cwd, "src/rt-a.ts", "a\n", "build(rt-a): ship");
      },
      "rt-b": async (cwd) => {
        await writeAndCommit(cwd, "src/rt-b.ts", "b\n", "build(rt-b): ship");
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(
        refillChain(
          refillPhase((ctx) => {
            consults.push(ctx);
            throw new Error("the refill predicate could not decide");
          }),
          1,
        ),
      ),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: {
        info: () => {},
        warn: (line) => warnings.push(line),
        error: () => {},
      },
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the wave reached its refill read and the predicate ran
    // there — a wave that never asked would report the same closed refills
    // for every other reason a wave stops pulling.
    expect(consults).toHaveLength(1);
    // A predicate that cannot decide has not decided to pull: RT-A's span is
    // on trunk and RT-B was never pulled, exactly as a decline leaves it.
    expectShippedTags(outcome.result, ["RT-A"]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["RT-B"]);
    // The throw is a fact of the tick, on both surfaces, and not a log line a
    // `handoff` cannot reach.
    expect(outcome.result?.refillsClosed).toEqual({
      tipSha: consults[0]!.tipSha,
      message: "the refill predicate could not decide",
    });
    expect(outcome.verdict?.refillsClosed?.message).toBe(
      "the refill predicate could not decide",
    );
    // And it reaches the operator, who is the only reader who can repair a
    // predicate that threw.
    expect(
      warnings.filter((line) =>
        line.includes("the refill predicate could not decide"),
      ),
    ).toHaveLength(1);
  });

  it("a wave over a phase declaring no shouldRefill pulls every pickable entry it has not attempted", async () => {
    await writePending(fx.repo, [
      makeEntry("RU-A", ["src/ru-a.ts"]),
      makeEntry("RU-B", ["src/ru-b.ts"]),
      makeEntry("RU-C", ["src/ru-c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const order: string[] = [];
    const ship = (slug: string) => async (cwd: string) => {
      order.push(slug);
      await writeAndCommit(cwd, `src/${slug}.ts`, `${slug}\n`, `build(${slug}): ship`);
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [phase],
        humanOnly: [],
        supervisorPolicy: { maxParallel: 1 },
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ru-a": ship("ru-a"),
        "ru-b": ship("ru-b"),
        "ru-c": ship("ru-c"),
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // One slot wide, so RU-B and RU-C reached an agent only as refills — the
    // undeclared predicate left the wave pulling until the queue drained.
    expect(phase.shouldRefill).toBeUndefined();
    expect(order).toEqual(["ru-a", "ru-b", "ru-c"]);
    expectShippedTags(outcome.result, ["RU-A", "RU-B", "RU-C"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    expect(outcome.result?.refillsClosed).toBeUndefined();
  });
});

describe("Dispatcher — the default queue order is oldest filing, then tag", () => {
  /** Where a tag's span writes, so no two entries in a wave collide. */
  const editPath = (tag: string): string => `src/${tag.toLowerCase()}.ts`;

  /** `tags` filed as one commit dated `at`, each with an edit path of its own. */
  const fileAt = (tags: readonly string[], at: string): Promise<void> =>
    commitEntryFiles(
      fx.repo,
      Object.fromEntries(
        tags.map((tag) => [
          entryFileName(tag),
          JSON.stringify(makeEntry(tag, [editPath(tag)]), null, 2) + "\n",
        ]),
      ),
      at,
    );

  /** A one-slot-wide build chain, so the pick order is the ship order. */
  const serialBuild = (): Chain => ({
    phases: [makePhase({ name: "build", concurrency: "fanout", gates: [] })],
    humanOnly: [],
    supervisorPolicy: { maxParallel: 1 },
  });

  /** An agent that ships whichever of `tags` the slot it is given carries. */
  const shipsEach = (tags: readonly string[]): Agent =>
    fanoutAgent(
      Object.fromEntries(
        tags.map((tag) => [
          tag.toLowerCase(),
          (cwd: string) =>
            writeAndCommit(cwd, editPath(tag), `${tag}\n`, `build(${tag}): ship`),
        ]),
      ),
    );

  const tickWith = (agent: Agent): Promise<TickOutcome> => {
    new Baton(join(fx.repo, ".flume")).wake("build");
    return new Dispatcher({
      chainLoader: staticLoader(serialBuild()),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();
  };

  it("the default order serves the oldest-filed entry first", async () => {
    await fileAt(["OF-ZULU"], "2024-01-01T00:00:00Z");
    await fileAt(["OF-ALPHA"], "2024-02-01T00:00:00Z");

    const outcome = await tickWith(shipsEach(["OF-ZULU", "OF-ALPHA"]));

    // One slot, so OF-ALPHA could only have reached an agent as the refill of
    // the slot OF-ZULU's merge freed: the wave served the older filing first
    // and the tag decided nothing.
    expect(outcome.result?.shippedTags).toEqual(["OF-ZULU", "OF-ALPHA"]);
  });

  it("two entries added by one commit break on the tag ascending", async () => {
    await fileAt(["TB-ZULU"], "2024-01-01T00:00:00Z");
    // One commit, so these two were filed at the same instant and nothing but
    // the tag separates them.
    await fileAt(["TB-BRAVO", "TB-ALPHA"], "2024-02-01T00:00:00Z");

    const outcome = await tickWith(
      shipsEach(["TB-ZULU", "TB-BRAVO", "TB-ALPHA"]),
    );

    // The tie is broken on the tag, and only after the filing axis has placed
    // both of them behind the entry filed a month earlier.
    expect(outcome.result?.shippedTags).toEqual([
      "TB-ZULU",
      "TB-ALPHA",
      "TB-BRAVO",
    ]);
  });

  it("re-filing an entry does not move it in the default order", async () => {
    await fileAt(["RF-ZULU"], "2024-01-01T00:00:00Z");
    await fileAt(["RF-ALPHA"], "2024-02-01T00:00:00Z");
    // RF-ZULU leaves the queue and is filed again, after RF-ALPHA was: a read
    // keyed on the newest add would serve RF-ALPHA first, which is also what
    // the tag alone would do.
    await writePending(fx.repo, [makeEntry("RF-ALPHA", [editPath("RF-ALPHA")])]);
    await fileAt(["RF-ZULU"], "2024-03-01T00:00:00Z");

    const outcome = await tickWith(shipsEach(["RF-ZULU", "RF-ALPHA"]));

    expect(outcome.result?.shippedTags).toEqual(["RF-ZULU", "RF-ALPHA"]);
  });

  it("an entry no commit has added yet is served last", async () => {
    await fileAt(["UF-ZULU"], "2024-01-01T00:00:00Z");
    // Written into the queue directory and left uncommitted: a dispatch read
    // resolves the tip, so the wave never offers it (spec/pending.md, *Dispatch
    // reads come from the tip, not the tree*), while `pendingAfter` is the
    // disk's own listing and holds it — with no filing commit behind it.
    const unfiled = makeEntry("UF-ALPHA", [editPath("UF-ALPHA")]);
    await writeFile(
      join(queueDirOf(fx.repo), entryFileName("UF-ALPHA")),
      JSON.stringify(unfiled, null, 2) + "\n",
      "utf8",
    );

    // UF-ZULU's agent commits nothing, so it is still in the queue — and still
    // pickable — when the post-wave selection is taken over both.
    const ran: string[] = [];
    const outcome = await tickWith({
      name: "unfiled-order-probe",
      async invoke(inv) {
        ran.push(basename(inv.cwd));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    // The wave got as far as a selection at all, so the order below is one the
    // engine served rather than an empty set agreeing with anything.
    expect(ran).toEqual(["uf-zulu"]);
    expect(outcome.result?.pickableAfter.map((e: PendingEntry) => e.tag)).toEqual([
      "UF-ZULU",
      "UF-ALPHA",
    ]);
  });
});

/**
 * CHAIN-ORDER-IS-THE-QUEUES-SEQUENCING-POLICY — `spec/chain.md`,
 * "`Chain.order` — the queue's sequencing policy": the engine holds the facts
 * and calls the chain's hook at every selection; the chain supplies the order
 * ready `work` entries are served in. It orders and never admits, so a return
 * that is not a permutation of the set it was handed refuses the tick before
 * any agent runs.
 *
 * Every case drives a whole `Dispatcher.tick()`, so the hook runs where the
 * engine actually calls it and the order under assertion is one the engine
 * served — never a comparator exercised beside the selection that would have
 * to agree with it (`.claude/rules/engineering.md`, *A seam gate reads what
 * the real writer wrote*). The filing commits are dated for the reason the
 * default-order block above dates its own: git stamps a commit time in whole
 * seconds, and a case about the order the hook was *handed* its set in cannot
 * turn on the fixture's own speed.
 */
describe("Dispatcher — Chain.order is the queue's sequencing policy", () => {
  /** Where a tag's span writes, so no two entries in a wave collide. */
  const editPath = (tag: string): string => `src/${tag.toLowerCase()}.ts`;

  /** `tags` filed as one commit dated `at`, each with an edit path of its own. */
  const fileAt = (tags: readonly string[], at: string): Promise<void> =>
    commitEntryFiles(
      fx.repo,
      Object.fromEntries(
        tags.map((tag) => [
          entryFileName(tag),
          JSON.stringify(makeEntry(tag, [editPath(tag)]), null, 2) + "\n",
        ]),
      ),
      at,
    );

  /** A build chain `slots` wide, declaring `order` where one is given. */
  const buildChain = (slots: number, order?: Chain["order"]): Chain => ({
    phases: [makePhase({ name: "build", concurrency: "fanout", gates: [] })],
    humanOnly: [],
    supervisorPolicy: { maxParallel: slots },
    ...(order ? { order } : {}),
  });

  /** An agent that ships whichever of `tags` the slot it is given carries. */
  const shipsEach = (tags: readonly string[]): Agent =>
    fanoutAgent(
      Object.fromEntries(
        tags.map((tag) => [
          tag.toLowerCase(),
          (cwd: string) =>
            writeAndCommit(cwd, editPath(tag), `${tag}\n`, `build(${tag}): ship`),
        ]),
      ),
    );

  const tickWith = (chain: Chain, agent: Agent): Promise<TickOutcome> => {
    new Baton(join(fx.repo, ".flume")).wake("build");
    return new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();
  };

  it("a declared order decides which pickable entry a tick picks", async () => {
    // The default order is CO-ALPHA first — filed a month earlier, and the tag
    // agrees — so a tick that ignored the declaration ships it first.
    await fileAt(["CO-ALPHA"], "2024-01-01T00:00:00Z");
    await fileAt(["CO-ZULU"], "2024-02-01T00:00:00Z");

    const handed: string[][] = [];
    const chain = buildChain(1, (ready) => {
      handed.push(ready.map((e) => e.tag));
      return [...ready].reverse();
    });

    const outcome = await tickWith(chain, shipsEach(["CO-ALPHA", "CO-ZULU"]));

    // Non-vacuity: the hook really was handed both entries, in the engine's
    // own default order, so the ship order below is the policy's answer over a
    // populated set rather than an empty one agreeing with anything.
    expect(handed[0]).toEqual(["CO-ALPHA", "CO-ZULU"]);
    // One slot, so CO-ALPHA could only have reached an agent as the refill of
    // the slot CO-ZULU's merge freed: the declared order decided both picks.
    expect(outcome.result?.shippedTags).toEqual(["CO-ZULU", "CO-ALPHA"]);
  });

  it("an undeclared order leaves the default filing order standing", async () => {
    await fileAt(["UO-ZULU"], "2024-01-01T00:00:00Z");
    await fileAt(["UO-ALPHA"], "2024-02-01T00:00:00Z");

    // The same two entries and the same wave, declaring no order at all: the
    // oldest filing leads and the tag, which would put UO-ALPHA first, decides
    // nothing.
    const outcome = await tickWith(
      buildChain(1),
      shipsEach(["UO-ZULU", "UO-ALPHA"]),
    );

    expect(outcome.result?.shippedTags).toEqual(["UO-ZULU", "UO-ALPHA"]);
  });

  // ---------- what the hook is handed ----------

  /**
   * A queue holding one of everything a selection must not offer: a group, a
   * step under its work entry, a parked entry, and an entry blocked by a tag
   * the queue still holds. Written as one commit, so every filing ties and the
   * tag orders the two entries that *are* pickable — OC-READY, then OC-WORK.
   */
  const mixedQueue = (): PendingEntry[] => [
    { ...makeEntry("OC-GOAL", []), kind: "group" },
    { ...makeEntry("OC-WORK", [editPath("OC-WORK")]), parent: "OC-GOAL" },
    {
      ...makeEntry("OC-STEP", [editPath("OC-STEP")]),
      kind: "step",
      parent: "OC-WORK",
    },
    makeEntry("OC-READY", [editPath("OC-READY")]),
    {
      ...makeEntry("OC-PARKED", [editPath("OC-PARKED")]),
      gate: { kind: "parked", reason: "waiting on a human" },
    },
    {
      ...makeEntry("OC-BLOCKED", [editPath("OC-BLOCKED")]),
      // OC-WORK is still queued, so this gate is unsettled; OC-GONE is in no
      // queue, which is the settled verdict on a blocker.
      gate: { kind: "blockedBy", tags: ["OC-WORK", "OC-GONE"] },
    },
  ];

  /**
   * One singleton tick over {@link mixedQueue} whose `shouldRun` declines, and
   * every context its chain's `order` was handed. A declining consult is the
   * cheapest real selection there is: the engine takes it before it asks, so
   * the hook runs over the whole queue with no agent, no worktree and no wave.
   */
  const contextsOverMixedQueue = async (): Promise<
    { ready: readonly PendingEntry[]; ctx: OrderContext }[]
  > => {
    await writePending(fx.repo, mixedQueue());
    const calls: { ready: readonly PendingEntry[]; ctx: OrderContext }[] = [];
    const chain: Chain = {
      phases: [
        makePhase({
          name: "plan",
          concurrency: "singleton",
          shouldRun: () => false,
        }),
      ],
      humanOnly: [],
      order: (ready, ctx) => {
        calls.push({ ready, ctx });
        return ready;
      },
    };
    new Baton(join(fx.repo, ".flume")).wake("plan");
    await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    }).tick();
    // The hook ran at all, which is what every assertion below is read off.
    expect(calls.length).toBeGreaterThan(0);
    return calls;
  };

  it("the order hook is handed only pickable work entries", async () => {
    const calls = await contextsOverMixedQueue();

    // Non-vacuity: the queue the selection was taken over is six entries wide,
    // so the two below are a filtered set and not the whole listing.
    expect(calls[0]!.ctx.queue).toHaveLength(6);
    // The group organizes, the step is done in its work entry's own session,
    // the parked entry's gate is shut and OC-BLOCKED's blocker is still
    // queued: none of the four is a tick's job, and the order hook is never
    // asked about one.
    expect(calls[0]!.ready.map((e) => e.tag)).toEqual(["OC-READY", "OC-WORK"]);
  });

  it("OrderContext carries the whole queue, including groups and steps", async () => {
    const { ctx } = (await contextsOverMixedQueue())[0]!;

    expect([...ctx.queue].map((e) => e.tag).sort()).toEqual([
      "OC-BLOCKED",
      "OC-GOAL",
      "OC-PARKED",
      "OC-READY",
      "OC-STEP",
      "OC-WORK",
    ]);
    // Named by kind too, because the two kinds selection never offers are the
    // whole reason the context carries more than the ready set: a policy
    // reading a goal and its descendants reads them here.
    expect(ctx.queue.filter((e) => e.kind === "group").map((e) => e.tag)).toEqual(
      ["OC-GOAL"],
    );
    expect(ctx.queue.filter((e) => e.kind === "step").map((e) => e.tag)).toEqual([
      "OC-STEP",
    ]);
  });

  it("OrderContext carries the blockedBy graph resolved over the queue, each entry's filing time and the entries in flight", async () => {
    // Three open entries, two of them disjoint and filed first so they fill
    // the wave's two slots, and one blocked by a tag the queue holds beside a
    // tag it does not.
    await fileAt(["IF-ALPHA"], "2024-01-01T00:00:00Z");
    await fileAt(["IF-BRAVO"], "2024-02-01T00:00:00Z");
    await commitEntryFiles(
      fx.repo,
      {
        [entryFileName("IF-BLOCKED")]: JSON.stringify(
          {
            ...makeEntry("IF-BLOCKED", [editPath("IF-BLOCKED")]),
            gate: { kind: "blockedBy", tags: ["IF-ALPHA", "IF-GONE"] },
          },
          null,
          2,
        ) + "\n",
      },
      "2024-03-01T00:00:00Z",
    );

    // IF-BRAVO's agent holds its slot open until a selection reports it in
    // flight, which is the only moment the context carries one: the wave's
    // refill, taken in the continuation of the slot IF-ALPHA just freed. The
    // barrier is released from the hook rather than after a wall-clock window,
    // so the moment is the engine's and not the host's; the fallback below
    // bounds a tree where the hook never runs at all, which fails on the
    // assertion rather than on the case's clock.
    let release: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fallback = setTimeout(() => release(), 30_000);
    onTestFinished(() => clearTimeout(fallback));

    const calls: OrderContext[] = [];
    const chain = buildChain(2, (ready, ctx) => {
      calls.push(ctx);
      if (ctx.inFlight.length > 0) release();
      return ready;
    });

    const outcome = await tickWith(
      chain,
      fanoutAgent({
        // Commits nothing, so this slot settles first and its refill is the
        // selection under assertion.
        "if-alpha": async () => {},
        "if-bravo": async () => {
          await barrier;
        },
      }),
    );
    expect(throwsInAgentBodies()).toEqual([]);

    // Non-vacuity: the wave opened on both slots, and the opening selection
    // carried nothing in flight — the fill is what puts the first entries
    // there.
    expect(outcome.result?.entries?.map((e) => e.tag).sort()).toEqual([
      "IF-ALPHA",
      "IF-BRAVO",
    ]);
    expect(calls[0]!.inFlight).toEqual([]);

    // Exactly one selection was taken with an entry in flight — the refill of
    // the slot IF-ALPHA freed, with its sibling still building.
    const refill = calls.filter((ctx) => ctx.inFlight.length > 0);
    expect(refill).toHaveLength(1);
    expect(refill[0]!.inFlight.map((e) => e.tag)).toEqual(["IF-BRAVO"]);

    // The dependency edges the gate switch resolved over that same queue: only
    // the entry declaring blockers is keyed, and only the blocker the queue
    // still holds is an edge — IF-GONE is in no queue, which is the settled
    // verdict on a blocker.
    expect([...refill[0]!.blockedBy]).toEqual([["IF-BLOCKED", ["IF-ALPHA"]]]);

    // And the history the default order reads, in the engine's own alphabet:
    // the unix second of the commit that first added each entry's file. Held
    // as the engine's own type on the way, which is the barrel pin above.
    const filedAt: FilingTimes = refill[0]!.filedAt;
    expect(filedAt.get("IF-ALPHA")).toBe(
      Date.parse("2024-01-01T00:00:00Z") / 1000,
    );
    expect(filedAt.get("IF-BRAVO")).toBe(
      Date.parse("2024-02-01T00:00:00Z") / 1000,
    );
    expect(filedAt.get("IF-BLOCKED")).toBe(
      Date.parse("2024-03-01T00:00:00Z") / 1000,
    );
  });

  // ---------- it orders, never admits ----------

  /**
   * One wave over two pickable entries under `order`, and every slug the agent
   * was asked for. Each refusal case reads both: the tick must reject naming
   * the hook, and the list must be empty — the refusal lands at the selection,
   * which is before any worktree exists.
   */
  const refusedTick = async (
    prefix: string,
    order: NonNullable<Chain["order"]>,
  ): Promise<{ tick: Promise<TickOutcome>; invoked: string[] }> => {
    const tags = [`${prefix}-ALPHA`, `${prefix}-ZULU`];
    await fileAt([tags[0]!], "2024-01-01T00:00:00Z");
    await fileAt([tags[1]!], "2024-02-01T00:00:00Z");
    const invoked: string[] = [];
    const agent: Agent = {
      name: "order-refusal-probe",
      async invoke(inv) {
        invoked.push(basename(inv.cwd));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };
    return { tick: tickWith(buildChain(2, order), agent), invoked };
  };

  it("an order that drops a pickable entry refuses the tick naming the hook", async () => {
    const { tick, invoked } = await refusedTick("DROP", (ready) =>
      ready.slice(1),
    );

    await expect(tick).rejects.toThrow(
      /Chain\.order\) returned 1 entry over the 2 it was handed: dropped DROP-ALPHA/,
    );
    // The hook was handed two entries and the queue holds both still: the
    // refusal is the return's, not an empty selection's.
    expect(invoked).toEqual([]);
  });

  it("an order that returns an entry it was not handed refuses the tick naming the hook", async () => {
    const foreign = makeEntry("FOREIGN-ENTRY", ["src/foreign.ts"]);
    const { tick, invoked } = await refusedTick("ADMIT", (ready) => [
      foreign,
      ...ready.slice(1),
    ]);

    await expect(tick).rejects.toThrow(
      /Chain\.order\) returned 2 entries over the 2 it was handed: dropped ADMIT-ALPHA; named FOREIGN-ENTRY, which it was not handed/,
    );
    expect(invoked).toEqual([]);
  });

  it("an order that repeats an entry refuses the tick naming the hook", async () => {
    const { tick, invoked } = await refusedTick("TWICE", (ready) => [
      ready[0]!,
      ...ready,
    ]);

    await expect(tick).rejects.toThrow(
      /Chain\.order\) returned 3 entries over the 2 it was handed: repeated TWICE-ALPHA/,
    );
    expect(invoked).toEqual([]);
  });

  it("a non-permutation refuses before any agent runs", async () => {
    // The same drop, read for the other half of the claim: nothing the wave
    // would have provisioned exists when the refusal lands — no agent was
    // invoked, no worktree base was ever created, and the queue stands as the
    // fixture filed it.
    await fileAt(["PRE-ALPHA"], "2024-01-01T00:00:00Z");
    await fileAt(["PRE-ZULU"], "2024-02-01T00:00:00Z");
    const invoked: string[] = [];
    const chain = buildChain(2, () => []);

    await expect(
      tickWith(chain, {
        name: "order-preempt-probe",
        async invoke(inv) {
          invoked.push(basename(inv.cwd));
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      }),
    ).rejects.toThrow(/Chain\.order/);

    expect(invoked).toEqual([]);
    // Non-vacuity on the fixture itself: both entries really were pickable, so
    // a wave would have provisioned two worktrees had the order been admitted.
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag).sort()).toEqual([
      "PRE-ALPHA",
      "PRE-ZULU",
    ]);
    expect(existsSync(worktreesBase(join(fx.repo, ".flume")))).toBe(false);
  });
});

/**
 * SUPERVISORPOLICY-TICKTIMEOUTMS — `Chain.supervisorPolicy.tickTimeoutMs`
 * (`src/Phase.ts`) joins `maxParallel` as a per-tick chain-overridable
 * default: the one `invokeAgent` call site both concurrencies reach through
 * (`runAttempt`) reads it straight off the tick's own resolved chain, rather
 * than binding it once per run like `quarantineScope`/`abortThreshold`. The
 * override doesn't gate ship/no-ship, so it's observed the only way it can
 * be — a recording agent captures the `timeoutMs` `agent.invoke` actually
 * received.
 */
describe("Dispatcher — supervisorPolicy.tickTimeoutMs overrides the per-invocation cap (SUPERVISORPOLICY-TICKTIMEOUTMS)", () => {
  it("a chain-declared supervisorPolicy.tickTimeoutMs overrides DispatcherOptions.tickTimeoutMs for a singleton phase's agent invocation", async () => {
    const phase = makePhase({
      name: "build",
      concurrency: "singleton",
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { tickTimeoutMs: 999 },
    };
    new Baton(join(fx.repo, ".flume")).wake("build");

    let seenTimeoutMs: number | undefined;
    const agent: Agent = {
      name: "timeout-capture-singleton",
      async invoke(inv) {
        seenTimeoutMs = inv.timeoutMs;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      // DispatcherOptions.tickTimeoutMs deliberately set to something else —
      // the chain's declaration must win, not this fallback.
      tickTimeoutMs: 5_000,
    });

    await dispatcher.tick();

    expect(seenTimeoutMs).toBe(999);
  });

  it("a chain-declared supervisorPolicy.tickTimeoutMs overrides DispatcherOptions.tickTimeoutMs for a fanout entry's agent invocation", async () => {
    const entries = [makeEntry("TTMS-A", ["src/ttms-a.ts"])];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { tickTimeoutMs: 777 },
    };

    let seenTimeoutMs: number | undefined;
    const agent: Agent = {
      name: "timeout-capture-fanout",
      async invoke(inv) {
        seenTimeoutMs = inv.timeoutMs;
        await writeAndCommit(
          inv.cwd,
          "src/ttms-a.ts",
          "from-A\n",
          "build(TTMS-A): ship",
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      // DispatcherOptions.tickTimeoutMs deliberately set to something else —
      // the chain's declaration must win, not this fallback.
      tickTimeoutMs: 5_000,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["TTMS-A"]);
    expect(seenTimeoutMs).toBe(777);
  });

  it("a chain declaring neither maxParallel nor tickTimeoutMs still gets the DispatcherOptions defaults, byte-identical", async () => {
    const phase = makePhase({
      name: "build",
      concurrency: "singleton",
      gates: [],
    });
    // No supervisorPolicy at all — the undeclared-fields-fall-through case.
    const chain: Chain = { phases: [phase], humanOnly: [] };
    new Baton(join(fx.repo, ".flume")).wake("build");

    let seenTimeoutMs: number | undefined;
    const agent: Agent = {
      name: "timeout-capture-default",
      async invoke(inv) {
        seenTimeoutMs = inv.timeoutMs;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      tickTimeoutMs: 4_242,
    });

    await dispatcher.tick();

    // No chain override, so DispatcherOptions.tickTimeoutMs survives
    // unchanged — the same fallback `maxParallel`'s "declaring nothing"
    // case above pins.
    expect(seenTimeoutMs).toBe(4_242);
  });
});

/**
 * SUPERVISORPOLICY-GATETIMEOUTMS — `Chain.supervisorPolicy.gateTimeoutMs`
 * (`src/Phase.ts`) joins `tickTimeoutMs` above as a per-tick
 * chain-overridable default, bounding a gate invocation — armed by every
 * child the engine runs on that gate's behalf — rather than the agent
 * invocation (`src/gateDeadline.ts`). There is no `DispatcherOptions`
 * fallback beneath it, so the only thing that can put a cap over a gate is
 * the tick's own resolved chain — which is what this case reads: the same
 * gate under the same dispatcher fails or passes on the chain's word alone.
 */
describe("Dispatcher — supervisorPolicy.gateTimeoutMs bounds a gate invocation (SUPERVISORPOLICY-GATETIMEOUTMS)", () => {
  /** A gate whose child outlives any deadline a case here declares. */
  const sleeper = () =>
    shellGate({
      name: "sleeper",
      when: "afterCommit",
      cmd: process.execPath,
      args: ["-e", "setTimeout(() => {}, 60000)"],
    });

  it("a declared gate deadline is read per tick off the tick's own chain", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [sleeper()],
    });
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/output.ts", "x\n", "plan: derive");
    });
    const dispatcher = (chain: Chain) =>
      new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
      });

    const bounded = await dispatcher({
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { gateTimeoutMs: 150, killGraceMs: 20 },
    }).tick();

    // The gate lost to the deadline, and the commit went back with it —
    // a timed-out gate reverts exactly as a gate that threw does.
    const row = (outcome: typeof bounded) =>
      (outcome.verdict?.gateResults ?? []).find((g) => g.gate === "sleeper");
    expect(row(bounded)?.ok).toBe(false);
    expect(
      `${row(bounded)?.message}\n${row(bounded)?.details ?? ""}`,
    ).toContain("150ms");
    expect(bounded.verdict?.noCommit).toBe("gate-revert");

    // The same gate, the same dispatcher construction, a chain that declares
    // no deadline: the sleeper's child would still be running had the engine
    // held a cap of its own, so this leg is what makes the read the chain's.
    const unbounded = await dispatcher({
      phases: [
        makePhase({
          name: "plan",
          concurrency: "singleton",
          gates: [
            shellGate({
              name: "sleeper",
              when: "afterCommit",
              cmd: process.execPath,
              args: ["-e", "setTimeout(() => {}, 400)"],
            }),
          ],
        }),
      ],
      humanOnly: [],
    });
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const started = Date.now();
    const outcome = await unbounded.tick();
    expect(Date.now() - started).toBeGreaterThan(150);
    expect(row(outcome)?.ok, row(outcome)?.details).toBe(true);
  });
});

/**
 * The tick's teardown reaching the agent seam: `DispatcherOptions.stopSignal`
 * is what a signalled `flume tick` aborts, and the chain's
 * `supervisorPolicy.killGraceMs` (`src/Phase.ts`) is what bounds the wait the
 * abort commits the provider to (spec/loop.md, "The loop lock and the tip
 * claim"). Both ride the invocation the same way `tickTimeoutMs` above does —
 * off the tick's own resolved chain, at the `invokeAgent` call site — so a
 * recording agent is how they are observed here too. What the provider then
 * does with them is `tests/terminalRender.test.ts`'s subject.
 */
describe("Dispatcher — the stop signal and kill grace reach the agent invocation", () => {
  it("the dispatcher's stopSignal is the signal a singleton phase's agent invocation receives", async () => {
    const phase = makePhase({
      name: "build",
      concurrency: "singleton",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    new Baton(join(fx.repo, ".flume")).wake("build");

    const stop = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const agent: Agent = {
      name: "stop-signal-capture",
      async invoke(inv) {
        seenSignal = inv.signal;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      stopSignal: stop.signal,
    });

    await dispatcher.tick();

    // Identity, not merely an AbortSignal: the invocation must abort when
    // *this* controller does, which is the one the CLI's signal handlers
    // hold.
    expect(seenSignal).toBe(stop.signal);
    expect(seenSignal?.aborted).toBe(false);
    stop.abort();
    expect(seenSignal?.aborted).toBe(true);
  });

  it("the dispatcher's stopSignal is the signal a fanout entry's agent invocation receives", async () => {
    const entries = [makeEntry("STOP-A", ["src/stop-a.ts"])];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const stop = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const agent: Agent = {
      name: "stop-signal-capture-fanout",
      async invoke(inv) {
        seenSignal = inv.signal;
        await writeAndCommit(
          inv.cwd,
          "src/stop-a.ts",
          "from-A\n",
          "build(STOP-A): ship",
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      stopSignal: stop.signal,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["STOP-A"]);
    expect(seenSignal).toBe(stop.signal);
  });

  it("a chain-declared supervisorPolicy.killGraceMs is the grace the agent invocation is given", async () => {
    const phase = makePhase({
      name: "build",
      concurrency: "singleton",
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { killGraceMs: 321 },
    };
    new Baton(join(fx.repo, ".flume")).wake("build");

    let seenGraceMs: number | undefined;
    const agent: Agent = {
      name: "grace-capture",
      async invoke(inv) {
        seenGraceMs = inv.killGraceMs;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    expect(seenGraceMs).toBe(321);
  });

  it("an invocation carries neither field when the chain declares no grace and nothing wired a stop signal", async () => {
    const phase = makePhase({
      name: "build",
      concurrency: "singleton",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    new Baton(join(fx.repo, ".flume")).wake("build");

    let seen: Record<string, unknown> | undefined;
    const agent: Agent = {
      name: "absence-capture",
      async invoke(inv) {
        seen = inv as unknown as Record<string, unknown>;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    // Absent, never present-and-undefined: a provider reading `"signal" in
    // inv` must see an invocation nobody can stop, and the engine's own
    // `exactOptionalPropertyTypes` posture is what that spells.
    expect(seen).toBeDefined();
    expect("signal" in seen!).toBe(false);
    expect("killGraceMs" in seen!).toBe(false);
  });
});

/**
 * The same `supervisorPolicy.killGraceMs` (spec/chain.md, *Supervisor policy
 * is a chain-overridable default*), read on the preview path. `render` loads a
 * chain of its own and starts process trees of its own — an inline-exec span
 * the template opens, torn down when it passes its output cap — so the grace
 * it reports is the one the chain it just loaded declares, never the engine
 * default the constructor bound with no chain in hand. What the escalation
 * then does with that number is `tests/Prompt.test.ts`'s subject; what this
 * case reads is which number the preview hands it.
 */
describe("Dispatcher — a preview's grace comes off the chain it loaded", () => {
  it("a preview reports the chain's declared agent kill grace rather than the constructor's fallback", async () => {
    /** Declared small, and distinct from the fallback's own number. */
    const DECLARED_GRACE_MS = 321;
    expect(DECLARED_GRACE_MS).not.toBe(DEFAULT_KILL_GRACE_MS);

    const chain: Chain = {
      phases: [makePhase({ name: "plan", concurrency: "singleton" })],
      humanOnly: [],
      supervisorPolicy: { killGraceMs: DECLARED_GRACE_MS },
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "never-invoked",
        async invoke() {
          throw new Error("render invokes nothing");
        },
      },
      log: silent,
    });

    // What the constructor bound, before anything loaded a chain: the engine
    // default — and so the number a preview that reported the constructor's
    // binding would still be naming afterwards. The contrast is the case: a
    // chain declaring the default would read green on both sides.
    expect(dispatcher.agentKillGraceMs).toBe(DEFAULT_KILL_GRACE_MS);

    const preview = await dispatcher.render({ phase: "plan" });

    // Non-vacuity: the preview resolved, so the read below is taken past the
    // chain load the rebind rides and not past a refusal that never reached
    // it.
    expect(preview.phaseName).toBe("plan");
    expect(preview.prompt).toContain("dummy prompt");
    expect(dispatcher.agentKillGraceMs).toBe(DECLARED_GRACE_MS);
  });
});

/**
 * The other three per-tick rebinds `render` takes off the chain it just
 * loaded, beside the grace above: the queue directory the ledger read
 * descends (`Chain.pendingDir`), the extension that parse composes
 * (`Chain.entryExtension`), and the depth cap it judges the forest against
 * (`Chain.maxEntryDepth`). All three reach the read through `ledgerCtx`, and
 * a preview missing any of them answers off the engine's own defaults — a
 * pickable set out of a directory this chain's tick never reads, a strict
 * core parse over entries it declared fields for, a cap it narrowed.
 *
 * Each case is the contrast, not the value: the queue on disk is one queue,
 * and what differs between the two renders over it is the declaration alone
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */
describe("Dispatcher — a preview's queue read comes off the chain it loaded", () => {
  /**
   * Write `entries` as one JSON file each under `<repo>/.flume/<rel>` and
   * commit them: every read a preview acts on resolves the committed tip
   * (spec/pending.md, *Dispatch reads come from the tip, not the tree*), and
   * the queue directory is the one thing these cases vary, so the fixture
   * takes it rather than `writePending`'s hardcoded default.
   */
  async function commitQueueAt(
    rel: string,
    entries: PendingEntry[],
  ): Promise<void> {
    const dir = join(fx.repo, ".flume", ...rel.split("/"));
    await mkdir(dir, { recursive: true });
    for (const entry of entries) {
      await writeFile(
        join(dir, entryFileName(entry.tag)),
        JSON.stringify(entry, null, 2) + "\n",
        "utf8",
      );
    }
    await exec("git", ["add", "-A", "--", `.flume/${rel}`], { cwd: fx.repo });
    await exec("git", ["commit", "-q", "-m", `test: queue at ${rel}`], {
      cwd: fx.repo,
    });
  }

  /**
   * A fanout `build` phase declaring nothing under the state root writable,
   * so an unparseable queue refuses the read rather than taking the repair
   * carve-out (`readPendingForDecision`, `src/pendingLedger.ts`): the two
   * cases below whose dropped rebind shows up as a parse want the refusal,
   * not a phase run over an empty queue.
   */
  const buildPhase = (): Phase =>
    makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [],
    });

  const previewing = (chain: Chain): Dispatcher =>
    new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "never-invoked",
        async invoke() {
          throw new Error("render invokes nothing");
        },
      },
      log: silent,
    });

  it("a preview reads its pickable set out of the queue directory the chain declares", async () => {
    /** Relocated, and not a runtime-ignored name, so git tracks it. */
    const DECLARED = "queue";
    expect(DECLARED).not.toBe(DEFAULT_PENDING_REL);

    // One entry in the directory this chain declares, and one in the default
    // the engine resolves with no declaration — disjoint by tag and by files,
    // so a preview reading the wrong directory reports the wrong entry rather
    // than refusing over an empty one.
    await commitQueueAt(DECLARED, [makeEntry("RELOCATED", ["src/relocated.ts"])]);
    await commitQueueAt(DEFAULT_PENDING_REL, [
      makeEntry("DEFAULTED", ["src/defaulted.ts"]),
    ]);

    const declared = await previewing({
      phases: [buildPhase()],
      humanOnly: [],
      pendingDir: DECLARED,
    }).render({ phase: "build" });

    expect(declared.pickable.map((e) => e.tag)).toEqual(["RELOCATED"]);
    expect(declared.entry?.tag).toBe("RELOCATED");

    // The contrast, over the same two committed directories: a chain
    // declaring none reads the default and reports the other entry. Both
    // sides are populated, so neither verdict is an absence.
    const defaulted = await previewing({
      phases: [buildPhase()],
      humanOnly: [],
    }).render({ phase: "build" });

    expect(defaulted.pickable.map((e) => e.tag)).toEqual(["DEFAULTED"]);
    expect(defaulted.entry?.tag).toBe("DEFAULTED");
  });

  it("a preview parses the queue under the entry extension the chain declares", async () => {
    /** One chain-declared field, on the one entry in the queue. */
    const extension = {
      risk: { schema: z.enum(["high", "low"]), hint: `"high|low"` },
    };
    expect(CORE_ENTRY_FIELDS).not.toContain("risk");

    await commitQueueAt(DEFAULT_PENDING_REL, [
      { ...makeEntry("RICH", ["src/rich.ts"]), risk: "high" },
    ]);

    const preview = await previewing({
      phases: [buildPhase()],
      humanOnly: [],
      entryExtension: extension,
    }).render({ phase: "build" });

    // The entry resolved, and resolved carrying the declared field as the
    // chain's own schema accepted it — which is the parse having been composed
    // from that declaration and not from bare core.
    expect(preview.entry?.tag).toBe("RICH");
    expect(preview.entry?.risk).toBe("high");

    // The contrast: the bare-core parse refuses this very entry, because core
    // is strict. So the resolution above is the extension's, and the queue is
    // not one any parse would have accepted.
    await expect(
      previewing({ phases: [buildPhase()], humanOnly: [] }).render({
        phase: "build",
      }),
    ).rejects.toThrow(realPendingParseFailure);
  });

  it("a preview reads the queue at the max entry depth the chain declares", async () => {
    /** Narrower than the engine's own cap, and above the floor a load admits. */
    const DECLARED_DEPTH = 2;
    expect(DECLARED_DEPTH).toBeLessThan(DEFAULT_MAX_ENTRY_DEPTH);

    // A goal, an epic under it, and the work entry under that: three deep,
    // counted from the root — inside the engine's default cap and one past the
    // chain's.
    await commitQueueAt(DEFAULT_PENDING_REL, [
      { ...makeEntry("DEPTH-GOAL", []), kind: "group" },
      { ...makeEntry("DEPTH-EPIC", []), kind: "group", parent: "DEPTH-GOAL" },
      {
        ...makeEntry("DEPTH-WORK", ["src/depth.ts"]),
        parent: "DEPTH-EPIC",
      },
    ]);

    // Non-vacuity and the contrast in one read: under no declared cap this
    // queue resolves and offers its one work entry, so the refusal below is
    // the declaration's and not a queue nothing would parse.
    const uncapped = await previewing({
      phases: [buildPhase()],
      humanOnly: [],
    }).render({ phase: "build" });
    expect(uncapped.pickable.map((e) => e.tag)).toEqual(["DEPTH-WORK"]);

    // The same queue under the chain's own cap: refused exactly where that
    // chain's tick would refuse it, naming the chain it was too deep for.
    await expect(
      previewing({
        phases: [buildPhase()],
        humanOnly: [],
        maxEntryDepth: DECLARED_DEPTH,
      }).render({ phase: "build" }),
    ).rejects.toThrow(`maxEntryDepth (${DECLARED_DEPTH})`);
  });
});

/**
 * CHAIN-PARTITIONIGNORE — `Chain.supervisorPolicy.partitionIgnore`
 * (`src/Phase.ts`) joins `maxParallel`/`tickTimeoutMs` as a per-tick
 * chain-overridable default: `runFanout` reads it straight off the tick's
 * own resolved chain and threads it into `partitionByFileOverlap`
 * (`src/partition.ts`). spec/pending.md "Fanout partition — disjoint
 * touched paths": it narrows the partition's collision set only —
 * `declaredPaths` (the fence, the write guard, ship detection) is
 * untouched, so a wave that widens on the ignored path still gates and
 * ships each entry against its real declared files.
 *
 * The collision set decides **concurrency**, not shipping: a colliding sibling
 * rides the slot the first one's merge frees, cut from the trunk that merge
 * left (`spec/worktrees.md`, *Fanout and worktrees — provisioning, isolation,
 * teardown*). So each case below reads the ignore off `probedFanoutAgent`'s
 * peak — how many agents the wave held open — rather than off which tags
 * shipped.
 */
describe("Dispatcher fanout — supervisorPolicy.partitionIgnore narrows the collision set (CHAIN-PARTITIONIGNORE)", () => {
  it("two entries colliding only on an ignored path ship in the same wave", async () => {
    const entries = [
      makeEntry("PI-A", ["shared-lock.json", "src/pi-a.ts"]),
      makeEntry("PI-B", ["shared-lock.json", "src/pi-b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { partitionIgnore: ["shared-lock.json"] },
    };

    // openAt 2: with the ignore in effect the two are disjoint, so the wave
    // opens both slots at once. Without it the barrier never opens and this
    // case fails its own timeout rather than reporting a plausible peak.
    const { agent, peak } = probedFanoutAgent(
      {
        "pi-a": (cwd) =>
          writeAndCommit(cwd, "src/pi-a.ts", "from-A\n", "build(PI-A): ship"),
        "pi-b": (cwd) =>
          writeAndCommit(cwd, "src/pi-b.ts", "from-B\n", "build(PI-B): ship"),
      },
      2,
    );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Both entries only ever touch src/pi-a.ts / src/pi-b.ts + the ignored
    // shared-lock.json, so with the ignore in effect they're disjoint: the
    // wave holds both slots open at once and both ship — no cherry-pick
    // conflict on the ignored file.
    expect(peak()).toBe(2);
    // Sorted: a wave carries each span as its own agent finishes
    // (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
    // teardown"), so the order two clean siblings reach trunk in is finish
    // order and is no part of this case.
    expectShippedTags(outcome.result, ["PI-A", "PI-B"]);
    expect(outcome.result?.pendingAfter).toEqual([]);
  });

  it("still splits two entries that collide on a non-ignored path in addition to the ignored one", async () => {
    const entries = [
      makeEntry("PIC-A", ["shared-lock.json", "src/shared.ts"]),
      makeEntry("PIC-B", ["shared-lock.json", "src/shared.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { partitionIgnore: ["shared-lock.json"] },
    };

    // openAt 1: no barrier. The claim is that the two did NOT run at once, so
    // the peak needs no window to observe — a colliding entry is pulled only
    // once the slot its sibling held has merged.
    const { agent, peak } = probedFanoutAgent(
      {
        "pic-a": (cwd) =>
          writeAndCommit(cwd, "src/shared.ts", "from-A\n", "build(PIC-A): ship"),
        "pic-b": (cwd) =>
          writeAndCommit(cwd, "src/shared.ts", "from-B\n", "build(PIC-B): ship"),
      },
      1,
    );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // src/shared.ts is not ignored, so PIC-A and PIC-B still collide and the
    // wave never holds both open — the ignore widened nothing here. PIC-B
    // still ships, from the slot PIC-A's merge freed and cut from the trunk
    // that merge left, which is why its own write of the shared file
    // cherry-picks clean.
    expect(peak()).toBe(1);
    expect(outcome.result?.shippedTags).toEqual(["PIC-A", "PIC-B"]);
    expect(outcome.result?.pendingAfter).toEqual([]);
    expect(await readFile(join(fx.repo, "src/shared.ts"), "utf8")).toBe(
      "from-B\n",
    );
  });

  it("a chain declaring no partitionIgnore still collides on the shared path", async () => {
    const entries = [
      makeEntry("PID-A", ["shared-lock.json"]),
      makeEntry("PID-B", ["shared-lock.json"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    // No supervisorPolicy at all — the undeclared-fields-fall-through case.
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // openAt 1: no barrier — see the sibling case above.
    const { agent, peak } = probedFanoutAgent(
      {
        "pid-a": (cwd) =>
          writeAndCommit(
            cwd,
            "shared-lock.json",
            "from-A\n",
            "build(PID-A): ship",
          ),
        "pid-b": (cwd) =>
          writeAndCommit(
            cwd,
            "shared-lock.json",
            "from-B\n",
            "build(PID-B): ship",
          ),
      },
      1,
    );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Undeclared means nothing is ignored, so the shared path collides and the
    // wave never holds both slots open. Both still ship: the freed slot cuts
    // PID-B from the trunk PID-A's merge left.
    expect(peak()).toBe(1);
    expect(outcome.result?.shippedTags).toEqual(["PID-A", "PID-B"]);
    expect(outcome.result?.pendingAfter).toEqual([]);
  });

  it("declaredPaths / write guard / ship detection are unaffected — an ignored path still fails writablePaths outside the phase's ceiling", async () => {
    // partitionIgnore widens the wave only; it must not act as a second
    // permission. An entry declaring a path outside writablePaths still
    // reverts on the write guard even though that same path is ignored by
    // the partition.
    const entries = [makeEntry("PIG-A", ["shared-lock.json", "forbidden/out.ts"])];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", ".flume/plan/pending.json"],
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      supervisorPolicy: { partitionIgnore: ["shared-lock.json"] },
    };

    const agent = fanoutAgent({
      "pig-a": (cwd) =>
        writeAndCommit(
          cwd,
          "forbidden/out.ts",
          "nope\n",
          "build(PIG-A): ship",
        ),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual([]);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual(["PIG-A"]);
  });
});

describe("Dispatcher fanout — commitPendingUpdate rewrite reads fresh, not a tick-start snapshot (regression)", () => {
  it("ships one entry without clobbering a concurrent edit landed on an untouched entry mid-wave", async () => {
    // SHIP-PENDING-CLOBBER-BUG repro: a ship commit reintroduced a retired
    // field into entries it never shipped. Root cause was commitPendingUpdate
    // deriving its rewrite from the `pending` snapshot the dispatcher read at
    // tick start, before the wave's (possibly long-running) worktree/agent
    // work — so any write another process landed on trunk's pending.json in
    // that window got silently overwritten by the stale snapshot once this
    // wave finally wrote back. KEEP-B is parked (never picked this wave) so
    // it stands in for "an entry this wave doesn't touch"; the fanout
    // agent's action commits a concurrent edit to trunk's pending.json
    // mid-wave, standing in for that concurrent write — committed, since the
    // rewrite read now resolves the committed tip rather than the working
    // tree (spec/pending.md "Dispatch reads come from the tip, not the
    // tree"), so an uncommitted disk write would be invisible to it.
    const keepB: PendingEntry = {
      ...makeEntry("KEEP-B", ["src/b.ts"]),
      gate: { kind: "parked", reason: "not picked this wave" },
    };
    await writePending(fx.repo, [makeEntry("SHIP-A", ["src/a.ts"]), keepB]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const concurrentKeepB: PendingEntry = {
      ...keepB,
      observedFiles: ["src/concurrent-marker.ts"],
    };

    const agent = fanoutAgent({
      "ship-a": async (cwd) => {
        // Only KEEP-B's own file: a concurrent producer edits the entry it
        // is about and nothing else in the directory, which is the whole
        // reason the queue is one file per entry.
        await commitEntryFile(
          fx.repo,
          entryFileName("KEEP-B"),
          JSON.stringify(concurrentKeepB, null, 2) + "\n",
        );
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SHIP-A): ship");
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.result?.shippedTags).toEqual(["SHIP-A"]);

    const after = readPendingFromDisk(fx.repo);
    // The concurrent write's field survived, byte-for-byte — proof the
    // rewrite was derived from the queue's state at write time, not the
    // stale pre-wave snapshot that never saw it. No reintroduced or
    // foreign keys, no lost edits.
    expect(after).toEqual([concurrentKeepB]);
  });
});

describe("Dispatcher — dispatch reads resolve from the committed tip, not the working tree (spec/pending.md \"Dispatch reads come from the tip, not the tree\")", () => {
  it("a decide-read reflects the committed tip, ignoring an uncommitted working-tree edit to an entry file", async () => {
    await writePending(fx.repo, [makeEntry("TIP-A", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // Dirty the working tree without committing — a scratch edit no commit
    // owns. Parks the only entry, so a tree-read would see nothing pickable;
    // the decide-read must resolve HEAD's committed content instead, where
    // TIP-A is still open.
    const dirtyEntry: PendingEntry = {
      ...makeEntry("TIP-A", ["src/a.ts"]),
      gate: { kind: "parked", reason: "uncommitted tree edit" },
    };
    await writeFile(
      join(queueDirOf(fx.repo), entryFileName("TIP-A")),
      JSON.stringify(dirtyEntry, null, 2) + "\n",
      "utf8",
    );

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "tip-a": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "shipped\n", "build(TIP-A): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // TIP-A was selected and carried — the working-tree edit that parked it
    // never reached the decide-read, which resolved the committed tip where
    // it's open. What it did reach is the fast-forward: the ledger commit
    // retiring TIP-A rewrites the very file the operator has uncommitted, so
    // trunk refuses to move and the entry stays pending rather than having
    // that edit silently overwritten (`spec/worktrees.md`, *Per-entry
    // `afterMerge` revert isolation*).
    expect(outcome.verdict?.tags).toEqual(["TIP-A"]);
    expect(
      outcome.verdict?.mergeOutcomes.map((m) => m.outcome),
    ).toEqual(["uncommitted-work"]);
    expect(outcome.result?.shippedTags).toEqual([]);
  });

  it("PendingParseFailure still throws when the tip's committed content fails to parse", async () => {
    await commitEntryFile(
      fx.repo,
      entryFileName("CORRUPT"),
      "{ this is not valid json",
    );
    new Baton(join(fx.repo, ".flume")).wake("build");

    // A fence that admits no queue path: the strict read's carve-out is for
    // the phase that rewrites the queue (spec/pending.md "Queue reads are
    // strict"), and this phase is not it, so the refusal stands. `makePhase`'s
    // default `["**"]` would carve it out.
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({});

    const errors: string[] = [];
    const rec: Logger = {
      info: () => {},
      warn: () => {},
      error: (l) => errors.push(l),
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: rec,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.failed).toBe(true);
    expect(errors.some((e) => /plan\/pending/.test(e) && /parse/.test(e))).toBe(
      true,
    );
  });
});

describe("Dispatcher fanout — two consecutive ship waves leave an untouched entry byte-identical", () => {
  it("KEEP survives two ship waves with exactly its pre-wave field set", async () => {
    const keep: PendingEntry = {
      ...makeEntry("KEEP", ["src/keep.ts"]),
      gate: { kind: "parked", reason: "not picked this run" },
    };
    await writePending(fx.repo, [makeEntry("SHIP-1", ["src/one.ts"]), keep]);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "ship-1": (cwd) =>
        writeAndCommit(cwd, "src/one.ts", "one\n", "build(SHIP-1): ship"),
      "ship-2": (cwd) =>
        writeAndCommit(cwd, "src/two.ts", "two\n", "build(SHIP-2): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const first = await dispatcher.tick();
    expect(first.result?.shippedTags).toEqual(["SHIP-1"]);
    const afterFirst = readPendingFromDisk(fx.repo);
    expect(afterFirst).toEqual([keep]);

    // A second entry lands between waves, as a plan tick would — `writePending`
    // commits it, so wave 2's rewrite (which reverts pending.json back to
    // just `keep`, byte-identical to wave 1's commit) has a real diff
    // against HEAD for git to commit.
    await writePending(fx.repo, [
      ...afterFirst,
      makeEntry("SHIP-2", ["src/two.ts"]),
    ]);
    baton.wake("build");
    const second = await dispatcher.tick();
    expect(second.result?.shippedTags).toEqual(["SHIP-2"]);

    const afterSecond = readPendingFromDisk(fx.repo);
    expect(afterSecond).toEqual([keep]);
  });
});

// ---------- trunk contract ----------

/**
 * The engine mints no namespace beneath the worktree base
 * (`spec/worktrees.md`, *Placement — the worktree base*), so there is no
 * value for a chain or the CLI to hand it: the option is gone from the
 * declared surface, not merely unread.
 *
 * Judged through the real compiler over the real `src/Dispatcher.ts`, not by
 * a conditional type alone. A conditional type is erased before vitest runs,
 * so a suite that only asserted `true` would pass against a tree that still
 * declares the field — green over the exact regression it names. The excess
 * property check is what makes the absence observable at runtime here, and
 * the control literal beside it is what keeps the refusal the field's rather
 * than the fixture's (`.claude/rules/engineering.md`, *A green verdict is
 * proven non-vacuous*).
 */
describe("Dispatcher options — the fanout namespace is off the surface", () => {
  const DISPATCHER_SRC = fileURLToPath(
    new URL("../src/Dispatcher.ts", import.meta.url),
  );
  const AGENT_SRC = fileURLToPath(new URL("../src/Agent.ts", import.meta.url));

  /** Type-check one `DispatcherOptions` literal against the real `src/`. */
  async function diagnose(fields: string): Promise<string> {
    const dir = await mkTempDir("flume-dispatcher-opts-type-");
    try {
      const file = join(dir, "fixture.ts");
      await writeFile(
        file,
        `import type { Agent } from ${JSON.stringify(AGENT_SRC)};\n` +
          `import type { DispatcherOptions } from ${JSON.stringify(DISPATCHER_SRC)};\n` +
          `declare const agent: Agent;\n` +
          `export const opts: DispatcherOptions = { ${fields} };\n`,
        "utf8",
      );
      // The repo's own strictness, so the excess-property check reads the
      // same way `pnpm tsc` does.
      const program = ts.createProgram([file], {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        strict: true,
        exactOptionalPropertyTypes: true,
        allowImportingTsExtensions: true,
        skipLibCheck: true,
        noEmit: true,
      });
      return program
        .getSemanticDiagnostics(program.getSourceFile(file))
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "))
        .join("\n");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  const REQUIRED = 'repoRoot: "", configDir: "", agent';

  it("DispatcherOptions no longer carries a fanout namespace (type-level)", async () => {
    // Control first: the same literal without the field compiles clean, so
    // the refusal below is the field's and not the fixture's.
    expect(await diagnose(REQUIRED)).toBe("");

    expect(await diagnose(`${REQUIRED}, namespace: "alpha"`)).toContain(
      "namespace",
    );

    // And the key itself is gone from the interface, which is what a
    // `keyof` consumer would see. Erased at runtime, held by `pnpm tsc`.
    type NamespacePurged = "namespace" extends keyof DispatcherOptions
      ? never
      : true;
    const purged: NamespacePurged = true;
    expect(purged).toBe(true);
  });
});

describe("Trunk contract — HEAD-is-truth, trunkBranch purged", () => {
  it("DispatcherOptions no longer carries trunkBranch (type-level)", () => {
    // Resolves to `never` (unassignable) if the key ever returns.
    type TrunkBranchPurged = "trunkBranch" extends keyof DispatcherOptions
      ? never
      : true;
    const purged: TrunkBranchPurged = true;
    expect(purged).toBe(true);
  });

  it("ships onto the checked-out branch — HEAD is the trunk", async () => {
    // Move the fixture off its init branch; the ship path must follow HEAD,
    // not any recorded branch name.
    const initBranch = (
      await exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: fx.repo })
    ).stdout.trim();
    const initTip = await head(fx.repo);
    await exec("git", ["checkout", "-q", "-b", "job/elsewhere"], {
      cwd: fx.repo,
    });

    await writePending(fx.repo, [makeEntry("TRUNK-HEAD", ["src/t.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "trunk-head": (cwd) =>
        writeAndCommit(cwd, "src/t.ts", "on-head\n", "build(TRUNK-HEAD): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.result?.shippedTags).toEqual(["TRUNK-HEAD"]);

    // Landed on the checked-out branch; the runtime never switched away.
    const onBranch = (
      await exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: fx.repo })
    ).stdout.trim();
    expect(onBranch).toBe("job/elsewhere");
    expect(await readFile(join(fx.repo, "src/t.ts"), "utf8")).toBe("on-head\n");

    // The branch we left behind did not move.
    const initTipAfter = (
      await exec("git", ["rev-parse", initBranch], { cwd: fx.repo })
    ).stdout.trim();
    expect(initTipAfter).toBe(initTip);
  });
});

/**
 * Worktree base resolution:
 * `FLUME_WORKTREES_DIR ?? join(flumeDir, "worktrees")`. The override exists
 * so ephemeral worktrees can relocate outside every repo-path prefix (the
 * observed stray-write vector); the default tracks the state root, which is
 * itself relocatable via `flumeDir`. `createWorktree` reads the env var at
 * call time, so these tests stash/restore it around each case.
 */
describe("Dispatcher fanout — worktree base resolution", () => {
  const savedOverride = process.env.FLUME_WORKTREES_DIR;

  afterEach(() => {
    if (savedOverride === undefined) delete process.env.FLUME_WORKTREES_DIR;
    else process.env.FLUME_WORKTREES_DIR = savedOverride;
  });

  it("FLUME_WORKTREES_DIR set → worktree lands under resolve(override), default base never materializes", async () => {
    const container = await mkTempDir("flume-wt-override-");
    try {
      // Absolute override — its own resolve() fixed point, so asserting
      // placement under it asserts the resolved base verbatim.
      const base = join(container, "wt-base");
      process.env.FLUME_WORKTREES_DIR = base;

      await writePending(fx.repo, [makeEntry("WT-OVER", ["src/wt-over.ts"])]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      let observedCwd: string | undefined;
      const agent = fanoutAgent({
        "wt-over": async (cwd) => {
          observedCwd = cwd;
          await writeAndCommit(cwd, "src/wt-over.ts", "over\n", "build(WT-OVER): ship");
        },
      });

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
      });

      const outcome = await dispatcher.tick();

      expect(outcome.result?.committed).toBe(true);
      expect(outcome.result?.shippedTags).toEqual(["WT-OVER"]);
      // The agent ran inside `<resolve(override)>/<slug>` …
      expect(observedCwd).toBe(join(base, "wt-over"));
      // … and the default `<flumeDir>/worktrees` base was never created.
      expect(existsSync(join(fx.repo, ".flume", "worktrees"))).toBe(false);
      // Teardown cleaned the relocated worktree too.
      expect(existsSync(join(base, "wt-over"))).toBe(false);
    } finally {
      await rm(container, { recursive: true, force: true });
    }
  });

  it("no override → worktree lands under join(flumeDir, 'worktrees')", async () => {
    delete process.env.FLUME_WORKTREES_DIR;
    const flumeDir = join(fx.repo, ".flume");

    await writePending(fx.repo, [makeEntry("WT-DEF", ["src/wt-def.ts"])]);
    new Baton(flumeDir).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let observedCwd: string | undefined;
    const agent = fanoutAgent({
      "wt-def": async (cwd) => {
        observedCwd = cwd;
        await writeAndCommit(cwd, "src/wt-def.ts", "def\n", "build(WT-DEF): ship");
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags).toEqual(["WT-DEF"]);
    // The agent ran inside `<flumeDir>/worktrees/<slug>` — the base tracks
    // the state root, not a hardcoded repo-relative location.
    expect(observedCwd).toBe(join(flumeDir, "worktrees", "wt-def"));
    // Teardown cleaned the slug dir under the state root.
    expect(existsSync(join(flumeDir, "worktrees", "wt-def"))).toBe(false);
  });

  // spec/worktrees.md "Placement — the worktree base":
  // the third input to the same resolution — a chain declaring *how* to
  // compute its base, evaluated once at chain load against the roots the
  // runtime resolved. Driven end to end through the real disk load: what the
  // entry buys is that a chain can move placement with no environment
  // variable set before the engine's own module loads, and only a tick over a
  // real `chain.ts` proves the whole path — the load evaluates, the loaded
  // module carries, the wave plants there.
  it("a chain-declared worktreesBase places the tick's worktree", async () => {
    delete process.env.FLUME_WORKTREES_DIR;
    const container = await mkTempDir("flume-wt-declared-");
    try {
      const flumeDir = join(fx.repo, ".flume");
      // A function of the roots, not a committed path literal: the chain
      // composes the base from what it was handed at load, and records each
      // call so "once per load" is asserted rather than assumed.
      const base = join(container, "declared-base");
      const sink = join(container, "roots.ndjson");
      await declareWorktreesBase(
        `(paths) => { appendFileSync(${JSON.stringify(sink)}, ` +
          `JSON.stringify(paths) + "\\n"); return ${JSON.stringify(base)}; }`,
      );

      await writePending(fx.repo, [makeEntry("WT-DECL", ["src/wt-decl.ts"])]);
      new Baton(flumeDir).wake("build");

      let observedCwd: string | undefined;
      const agent = fanoutAgent({
        "wt-decl": async (cwd) => {
          observedCwd = cwd;
          await writeAndCommit(cwd, "src/wt-decl.ts", "decl\n", "build(WT-DECL): ship");
        },
      });

      const dispatcher = new Dispatcher({
        // No chainLoader: `diskChainLoader` runs `loadChainModule`, which is
        // what evaluates the declaration.
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
      });

      const outcome = await dispatcher.tick();

      expect(outcome.result?.committed).toBe(true);
      expect(outcome.result?.shippedTags).toEqual(["WT-DECL"]);
      // The agent ran inside `<declared>/<slug>` …
      expect(observedCwd).toBe(join(base, "wt-decl"));
      // … the declaration was called with the runtime's own resolved roots,
      // once for the tick's one chain load — not once per worktree, and not a
      // second time by a reader of the base …
      expect(await rootsSeen(sink)).toEqual([
        { repoRoot: fx.repo, configDir: fx.configDir, flumeDir },
      ]);
      // … the default `<flumeDir>/worktrees` base never materialized …
      expect(existsSync(join(flumeDir, "worktrees"))).toBe(false);
      // … and teardown found the relocated worktree, so the wave left no
      // residue at the base creation actually used.
      expect(existsSync(join(base, "wt-decl"))).toBe(false);
    } finally {
      await rm(container, { recursive: true, force: true });
    }
  });

  it("FLUME_WORKTREES_DIR outranks a chain-declared base", async () => {
    const container = await mkTempDir("flume-wt-rank-");
    try {
      const override = join(container, "operator-base");
      const declared = join(container, "chain-base");
      process.env.FLUME_WORKTREES_DIR = override;
      await declareWorktreesBase(`() => ${JSON.stringify(declared)}`);

      await writePending(fx.repo, [makeEntry("WT-RANK", ["src/wt-rank.ts"])]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      let observedCwd: string | undefined;
      const agent = fanoutAgent({
        "wt-rank": async (cwd) => {
          observedCwd = cwd;
          await writeAndCommit(cwd, "src/wt-rank.ts", "rank\n", "build(WT-RANK): ship");
        },
      });

      const dispatcher = new Dispatcher({
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
      });

      const outcome = await dispatcher.tick();

      expect(outcome.result?.shippedTags).toEqual(["WT-RANK"]);
      // The operator's host wins over the chain's commit.
      expect(observedCwd).toBe(join(override, "wt-rank"));
      expect(existsSync(declared)).toBe(false);
    } finally {
      await rm(container, { recursive: true, force: true });
    }
  });

  it("a chain whose worktreesBase returns a relative path is refused, and no tick work happens", async () => {
    delete process.env.FLUME_WORKTREES_DIR;
    // Relative reads as "under whatever the cwd happens to be", which is the
    // repo root for a tick and a worktree for a gate. The refusal is the
    // load's (`loadChainModule`), so the tick never gets a chain at all —
    // this is the outcome that refusal reaches.
    await declareWorktreesBase(`() => ${JSON.stringify(join("..", "wt-base"))}`);
    await writePending(fx.repo, [makeEntry("WT-REL", ["src/wt-rel.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let agentRan = false;
    const agent = fanoutAgent({
      "wt-rel": async () => {
        agentRan = true;
      },
    });

    const dispatcher = new Dispatcher({
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.failed).toBe(true);
    expect(outcome.summary).toContain("worktreesBase");
    expect(agentRan).toBe(false);
  });
});

/**
 * An out-of-tree dock is invisible to git by construction.
 * Ship bookkeeping must not `git add` a pendingDir outside repoRoot (the add
 * fatals *after* entries already merged); the disk write alone carries the
 * auto-unblock and observedFiles forward.
 */
describe("Dispatcher fanout — relocated flumeDir: ship bookkeeping skips the chore commit", () => {
  it("merges the entry to trunk, updates pending at the relocated path, no chore commit, no git fatal", async () => {
    const dock = await mkTempDir("flume-dock-");
    try {
      const pendingDir = join(dock, "plan", "pending");
      await mkdir(pendingDir, { recursive: true });
      await writeFile(
        join(pendingDir, entryFileName("RELOC-A")),
        JSON.stringify(makeEntry("RELOC-A", ["src/reloc-a.ts"]), null, 2) +
          "\n",
        "utf8",
      );
      new Baton(dock).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      const agent = fanoutAgent({
        "reloc-a": (cwd) =>
          writeAndCommit(cwd, "src/reloc-a.ts", "reloc\n", "build(RELOC-A): ship"),
      });

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: dock,
        agent,
        log: silent,
      });

      const preHead = await head(fx.repo);
      const outcome = await dispatcher.tick();

      // The entry merged to trunk.
      expect(outcome.result?.committed).toBe(true);
      expect(outcome.result?.shippedTags).toEqual(["RELOC-A"]);
      expect(await readFile(join(fx.repo, "src/reloc-a.ts"), "utf8")).toBe(
        "reloc\n",
      );

      // Trunk gained exactly the cherry-picked entry commit — no chore
      // commit rides on top, and none is reported as this wave's commit.
      const { stdout: count } = await exec(
        "git",
        ["rev-list", "--count", `${preHead}..HEAD`],
        { cwd: fx.repo },
      );
      expect(count.trim()).toBe("1");
      const { stdout: subject } = await exec(
        "git",
        ["log", "-1", "--format=%s"],
        { cwd: fx.repo },
      );
      expect(subject.trim()).toBe("build(RELOC-A): ship");
      expect(outcome.result?.commitSha).toBeUndefined();

      // Pending was updated on disk at the relocated path: the shipped
      // entry's file is gone, which is what an empty queue is now.
      const parsed = parsePendingQueue(readQueueOnDisk(dock, pendingDir) ?? []);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.entries).toEqual([]);
      expect(existsSync(join(pendingDir, entryFileName("RELOC-A")))).toBe(false);
      expect(outcome.result?.pendingAfter).toEqual([]);

      // No state bled into the default in-repo location.
      expect(existsSync(join(fx.repo, ".flume"))).toBe(false);
    } finally {
      await rm(dock, { recursive: true, force: true });
    }
  });
});

/**
 * Every no-commit line the merge stage renders for an operator, each read off
 * the exit a real `commitPendingUpdate` call reported over a real repository
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). The line is composed from two independent halves: the exit's own
 * clause — the exits answer with the same `undefined` sha, so the words are
 * the only place they differ, and nothing but a line read end to end can tell
 * the arm that wrote-but-could-not-commit from the arm that had nothing to
 * write — and the subject naming what the wave was moving, which is the
 * shipped tags where a wave shipped and the footprint tags where it shipped
 * nothing. The wave's third no-commit exit — `tip-claimed` — never reaches
 * this composer: its caller returns on the warning naming the claim, which is
 * pinned beside the claim's own case.
 *
 * Each case locates its line by the prefix the composer always emits and
 * asserts the whole string, so a swapped arm reds on the half that differs
 * rather than going green on the half that does not.
 */
describe("Dispatcher fanout — the no-commit ledger exits in the operator's words", () => {
  /**
   * The one no-commit line a wave's merge stage rendered — located by the two
   * subjects the composer can open with, so a case claiming either one reds on
   * a stage that rendered the other rather than finding nothing to read.
   */
  function noCommitLine(info: string[]): string {
    const lines = info.filter((l) =>
      /^\[flume\] (?:shipped|footprints for) /.test(l),
    );
    // Non-vacuity: the subject exists before its wording is judged, so a
    // stage that logged nothing at all cannot pass as a stage that logged
    // the right thing (`.claude/rules/engineering.md`, *A green verdict is
    // proven non-vacuous*).
    expect(lines).toHaveLength(1);
    return lines[0]!;
  }

  it("a ledger rewrite that exits dock-outside-repo is reported to the operator as a dock git cannot see", async () => {
    const dock = await mkTempDir("flume-dock-line-");
    try {
      const pendingDir = join(dock, "plan", "pending");
      await mkdir(pendingDir, { recursive: true });
      await writeFile(
        join(pendingDir, entryFileName("DOCK-LINE")),
        JSON.stringify(makeEntry("DOCK-LINE", ["src/dock-line.ts"]), null, 2) +
          "\n",
        "utf8",
      );
      new Baton(dock).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      const chain: Chain = { phases: [phase], humanOnly: [] };
      const info: string[] = [];

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: dock,
        agent: fanoutAgent({
          "dock-line": (cwd) =>
            writeAndCommit(
              cwd,
              "src/dock-line.ts",
              "dock\n",
              "build(DOCK-LINE): ship",
            ),
        }),
        log: { info: (l) => info.push(l), warn: () => {}, error: () => {} },
      });

      const outcome = await dispatcher.tick();

      // The exit this line is the words for: the entry shipped, the rewrite
      // wrote the relocated queue, and no chore commit carries it.
      expect(outcome.result?.shippedTags).toEqual(["DOCK-LINE"]);
      expect(outcome.result?.commitSha).toBeUndefined();
      expect(existsSync(join(pendingDir, entryFileName("DOCK-LINE")))).toBe(
        false,
      );

      expect(noCommitLine(info)).toBe(
        "[flume] shipped DOCK-LINE; pending updated on disk, " +
          "no chore commit (dock outside repo)",
      );
    } finally {
      await rm(dock, { recursive: true, force: true });
    }
  });

  it("a ledger rewrite that exits nothing-to-write is reported to the operator as a queue already up to date", async () => {
    await writePending(fx.repo, [makeEntry("NOTHING-LINE", ["src/nothing-line.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const info: string[] = [];

    const entryFile = `.flume/plan/pending/${entryFileName("NOTHING-LINE")}`;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // The span retires its own entry file — the fence is `**`, so this
      // phase is the queue's declared writer. However the file left, the
      // rewrite's fresh re-read of the tip is what decides: it finds the
      // shipped tag already gone, derives no removal and no write, and exits
      // with the queue untouched.
      agent: fanoutAgent({
        "nothing-line": async (cwd) => {
          await mkdir(join(cwd, "src"), { recursive: true });
          await writeFile(join(cwd, "src/nothing-line.ts"), "nothing\n");
          await exec("git", ["rm", "-q", "--", entryFile], { cwd });
          await exec("git", ["add", "--", "src/nothing-line.ts"], { cwd });
          await exec("git", ["commit", "-q", "-m", "build(NOTHING-LINE): ship"], {
            cwd,
          });
        },
      }),
      log: { info: (l) => info.push(l), warn: () => {}, error: () => {} },
    });

    const outcome = await dispatcher.tick();

    // The exit this line is the words for: the entry shipped, and the queue
    // on the tip already said what the rewrite would have said, so there was
    // nothing to commit.
    expect(outcome.result?.shippedTags).toEqual(["NOTHING-LINE"]);
    expect(outcome.result?.commitSha).toBeUndefined();
    expect(readPendingFromDisk(fx.repo)).toEqual([]);

    expect(noCommitLine(info)).toBe(
      "[flume] shipped NOTHING-LINE; pending already up to date, no commit",
    );
  });

  it("a footprint-only wave whose ledger rewrite wrote no commit names its footprints in the operator's line", async () => {
    // The subject half of the same `dock-outside-repo` line the first case
    // reads, driven from the one wave shape that has no shipped tag to name:
    // the entry-fence overreach reverts the whole in-worktree commit, so the
    // footprint is all the rewrite has to carry, and the relocated dock is
    // what strands that write with no commit behind it.
    const dock = await mkTempDir("flume-dock-footprint-line-");
    try {
      const pendingDir = join(dock, "plan", "pending");
      await mkdir(pendingDir, { recursive: true });
      await writeFile(
        join(pendingDir, entryFileName("FOOT-DOCK-LINE")),
        JSON.stringify(makeEntry("FOOT-DOCK-LINE", ["src/a.ts"]), null, 2) +
          "\n",
        "utf8",
      );
      new Baton(dock).wake("build");

      const phase = makePhase({
        name: "build",
        concurrency: "fanout",
        writablePaths: ["src/**"],
        scopeWritesToEntry: true,
      });
      const chain: Chain = { phases: [phase], humanOnly: [] };
      const info: string[] = [];

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: dock,
        agent: fanoutAgent({
          "foot-dock-line": async (cwd) => {
            await writeFile(join(cwd, "src", "a.ts"), "a\n");
            await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
            await exec("git", ["add", "."], { cwd });
            await exec(
              "git",
              ["commit", "-q", "-m", "build(FOOT-DOCK-LINE): overreach"],
              { cwd },
            );
          },
        }),
        log: { info: (l) => info.push(l), warn: () => {}, error: () => {} },
      });

      const outcome = await dispatcher.tick();

      // The wave this line is the words for: nothing shipped, the entry is
      // still queued, and the footprint the rewrite recorded is on the
      // relocated queue with no commit carrying it.
      expect(outcome.result?.shippedTags).toEqual([]);
      expect(outcome.result?.commitSha).toBeUndefined();
      const parsed = parsePendingQueue(readQueueOnDisk(dock, pendingDir) ?? []);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.entries.map((e) => e.tag)).toEqual(["FOOT-DOCK-LINE"]);
        expect(parsed.entries[0]!.observedFiles).toEqual(
          expect.arrayContaining(["src/a.ts", "src/stray.ts"]),
        );
      }

      expect(noCommitLine(info)).toBe(
        "[flume] footprints for FOOT-DOCK-LINE; pending updated on disk, " +
          "no chore commit (dock outside repo)",
      );
    } finally {
      await rm(dock, { recursive: true, force: true });
    }
  });
});

/**
 * The two lines the merge stage renders for the ledger rewrite's one
 * *committing* exit, each read off a real `commitPendingUpdate` call over a
 * real repository (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*). One exit, two arms: which arm runs is decided by
 * whether the wave shipped anything, and both quote the same sha in the same
 * position, so the sha proves nothing about which arm ran — only the line read
 * end to end does. The no-commit exits' own lines are pinned above.
 */
describe("Dispatcher fanout — the committing ledger exit in the operator's words", () => {
  /** The one `[flume] … commit <sha>: …` line a wave's merge stage rendered. */
  function committingLine(info: string[]): string {
    const lines = info.filter((l) =>
      /^\[flume\] (?:ship|footprint) commit /.test(l),
    );
    // Non-vacuity: the subject exists before its wording is judged, so a
    // stage that logged nothing at all cannot pass as a stage that logged
    // the right thing (`.claude/rules/engineering.md`, *A green verdict is
    // proven non-vacuous*).
    expect(lines).toHaveLength(1);
    return lines[0]!;
  }

  it("a ledger rewrite that commits a wave's shipped entries reports that commit to the operator as a ship commit", async () => {
    await writePending(fx.repo, [
      makeEntry("SHIP-COMMIT-LINE", ["src/ship-commit-line.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const info: string[] = [];

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ship-commit-line": (cwd) =>
          writeAndCommit(
            cwd,
            "src/ship-commit-line.ts",
            "ship\n",
            "build(SHIP-COMMIT-LINE): ship",
          ),
      }),
      log: { info: (l) => info.push(l), warn: () => {}, error: () => {} },
    });

    const outcome = await dispatcher.tick();

    // The wave this line is the words for: the entry shipped and the rewrite
    // committed the queue that drops it, so the sha the line quotes is the
    // one the handoff carries and the one on trunk.
    expect(outcome.result?.shippedTags).toEqual(["SHIP-COMMIT-LINE"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    const sha = outcome.result?.commitSha;
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(outcome.result?.ledgerCommitShas).toEqual([sha]);
    expect(await head(fx.repo)).toBe(sha);

    expect(committingLine(info)).toBe(
      `[flume] ship commit ${sha!.slice(0, 8)}: SHIP-COMMIT-LINE`,
    );
  });

  it("a ledger rewrite that commits a footprint-only wave reports that commit to the operator as a footprint commit", async () => {
    // The entry-fence overreach reverts the whole in-worktree commit, so the
    // wave ships nothing and the footprint is the only thing the rewrite has
    // to commit — the other arm of the same `committed` exit.
    await writePending(fx.repo, [makeEntry("FOOT-COMMIT-LINE", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const info: string[] = [];

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "foot-commit-line": async (cwd) => {
          await writeFile(join(cwd, "src", "a.ts"), "a\n");
          await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
          await exec("git", ["add", "."], { cwd });
          await exec(
            "git",
            ["commit", "-q", "-m", "build(FOOT-COMMIT-LINE): overreach"],
            { cwd },
          );
        },
      }),
      log: { info: (l) => info.push(l), warn: () => {}, error: () => {} },
    });

    const outcome = await dispatcher.tick();

    // The wave this line is the words for: nothing shipped, the entry stays
    // queued carrying the footprint, and trunk advanced by exactly the chore
    // commit the line quotes.
    expect(outcome.result?.shippedTags).toEqual([]);
    const onDisk = readPendingFromDisk(fx.repo);
    expect(onDisk.map((e) => e.tag)).toEqual(["FOOT-COMMIT-LINE"]);
    expect(onDisk[0]!.observedFiles).toEqual(
      expect.arrayContaining(["src/a.ts", "src/stray.ts"]),
    );
    const sha = outcome.result?.commitSha;
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(outcome.result?.ledgerCommitShas).toEqual([sha]);
    expect(await head(fx.repo)).toBe(sha);

    expect(committingLine(info)).toBe(
      `[flume] footprint commit ${sha!.slice(0, 8)}: FOOT-COMMIT-LINE`,
    );
  });
});

/**
 * The relocated branch of the strict `readPending()` is the one dispatch read
 * that still probes disk — an out-of-tree state root has no tip to read. Its
 * existence probe must split absent from unreachable: `existsSync` collapses
 * every stat failure to `false`, so a ledger that is present but unstattable
 * dispatched the tick over an empty queue — nothing pickable, a clean
 * hibernation, and a queue full of work the operator can still see on disk
 * (`.claude/rules/engineering.md`, "Loud or nothing").
 */
describe("Dispatcher — relocated pendingDir existence probe", () => {
  it("readPending throws when a relocated pendingDir is present but unstattable", async () => {
    const dock = await mkTempDir("flume-dock-unstattable-");
    try {
      const pendingDir = join(dock, "plan", "pending");
      await mkdir(dirname(pendingDir), { recursive: true });
      // A self-referential symlink reproduces a non-ENOENT listing failure
      // (ELOOP) without relying on permission bits a root-run test could
      // bypass — the shape the CLI's and supervisor's probes are pinned on.
      await symlink("pending", pendingDir);
      new Baton(dock).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      const dispatcher = new Dispatcher({
        chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: dock,
        // Registered for no slug: reaching this agent at all is a selection
        // made over the empty queue the probe must refuse to report.
        agent: fanoutAgent({}),
        log: silent,
      });

      const preHead = await head(fx.repo);
      await expect(dispatcher.tick()).rejects.toThrow(/ELOOP/);
      // The refusal landed before any work: trunk is untouched and the
      // ledger is still exactly the file the operator left there.
      expect(await head(fx.repo)).toBe(preHead);
      expect(existsSync(join(dock, "worktrees"))).toBe(false);
    } finally {
      await rm(dock, { recursive: true, force: true });
    }
  });

  it("an absent relocated pendingDir still reads as an empty queue, not a refusal", async () => {
    const dock = await mkTempDir("flume-dock-absent-");
    try {
      // Nothing written under `dock` at all — ENOENT is the one stat failure
      // the probe is allowed to read as absence, and the tick must still
      // reach its ordinary nothing-pickable hibernation.
      expect(existsSync(join(dock, "plan", "pending"))).toBe(false);
      new Baton(dock).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      const dispatcher = new Dispatcher({
        chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: dock,
        agent: fanoutAgent({}),
        log: silent,
      });

      const outcome = await dispatcher.tick();

      expect(outcome.failed).toBeFalsy();
      expect(outcome.result?.nothingPickable).toBe(true);
      expect(outcome.result?.pendingAfter).toEqual([]);
    } finally {
      await rm(dock, { recursive: true, force: true });
    }
  });
});

describe('Dispatcher fanout — commitMessage override (.claude/rules/engine-boundary.md "Capability vs convention")', () => {
  it("a commitMessage override lands verbatim on the ledger ship commit, receiving the shipped tags", async () => {
    await writePending(fx.repo, [makeEntry("SHIP-MSG", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "ship-msg": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "a\n", "build(SHIP-MSG): ship"),
    });

    let captured: [readonly string[], readonly string[]] | undefined;
    const commitMessage = (
      shippedTags: readonly string[],
      footprintTags: readonly string[],
    ): string => {
      captured = [shippedTags, footprintTags];
      return `chain-custom: shipped=${shippedTags.join(",")} footprint=${footprintTags.join(",")}`;
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      commitMessage,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.result?.shippedTags).toEqual(["SHIP-MSG"]);

    const { stdout: subject } = await exec(
      "git",
      ["log", "-1", "--format=%s"],
      { cwd: fx.repo },
    );
    expect(subject.trim()).toBe(
      "chain-custom: shipped=SHIP-MSG footprint=",
    );
    expect(captured).toEqual([["SHIP-MSG"], []]);
  });

  it("omitting commitMessage reproduces today's exact ship-commit text", async () => {
    await writePending(fx.repo, [makeEntry("SHIP-DEFAULT", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "ship-default": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "a\n", "build(SHIP-DEFAULT): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.result?.shippedTags).toEqual(["SHIP-DEFAULT"]);

    const { stdout: subject } = await exec(
      "git",
      ["log", "-1", "--format=%s"],
      { cwd: fx.repo },
    );
    expect(subject.trim()).toBe("chore(flume): ship SHIP-DEFAULT");
  });

  it("omitting commitMessage reproduces today's exact merge-failure-footprint text", async () => {
    // Same FOOT-STRAY shape as the trunk-footprint regression test above: an
    // entry-fence overreach reverts the whole in-worktree commit, but the
    // footprint still rides commitPendingUpdate's shippedTags=[] branch.
    await writePending(fx.repo, [makeEntry("FOOT-DEFAULT", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "foot-default": async (cwd) => {
        await writeFile(join(cwd, "src", "a.ts"), "a\n");
        await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
        await exec("git", ["add", "."], { cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(FOOT-DEFAULT): overreach"],
          { cwd },
        );
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.result?.shippedTags).toEqual([]);

    const { stdout: subject } = await exec(
      "git",
      ["log", "-1", "--format=%s"],
      { cwd: fx.repo },
    );
    expect(subject.trim()).toBe(
      "chore(flume): record merge-failure footprints for FOOT-DEFAULT",
    );
  });
});

describe("Dispatcher fanout — stale-slug N≥2 wave: serialized worktree create/teardown", () => {
  it("creates every worktree + ships every entry despite seeded stale slugs; a fanout wave's teardown leaves the repo's worktree registry holding only the primary checkout", async () => {
    const entries = [
      makeEntry("RACE-A", ["src/race-a.ts"]),
      makeEntry("RACE-B", ["src/race-b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const repoOpts = { cwd: fx.repo };

    // Seed a stale slug for BOTH entries, exactly as a prior crashed run
    // leaves it: a *registered* `git worktree` at `.flume/worktrees/<slug>`
    // (so both `.git/worktrees/<slug>/` metadata and the dir exist),
    // carrying this state root's own provisioning stamp — the evidence
    // `createWorktree` clears an occupied path on, beside the registry
    // (`spec/worktrees.md`, *Placement — the worktree base*). Written by the
    // real `stampWorktree` rather than spelled here
    // (`.claude/rules/engineering.md`, *A seam gate reads what the real
    // writer wrote*). The wave's createWorktree must
    // `git worktree remove --force` each, then re-`add` — the precise
    // remove+add pair that, run N-wide in parallel against the shared
    // `.git/worktrees/` dir, fails a sibling's add mid-validation.
    // Serialized, every add lands.
    for (const slug of ["race-a", "race-b"]) {
      const wtPath = join(fx.repo, ".flume", "worktrees", slug);
      await mkdir(dirname(wtPath), { recursive: true });
      await exec(
        "git",
        ["worktree", "add", "-B", `stale/${slug}`, wtPath, "HEAD"],
        repoOpts,
      );
      await stampWorktree(wtPath, defaultStateRoot(fx.repo));
    }
    // Precondition: the stale worktrees are genuinely registered with git
    // (not just bare dirs) — proving the wave exercises the
    // `git worktree remove --force` path, not the rm-fallback. Exact
    // membership, so this is the pair of registered paths rather than two
    // fragments that happen to occur somewhere in a blob.
    expect(await registeredWorktrees()).toEqual(
      ["race-a", "race-b"]
        .map((slug) => resolve(join(fx.repo, ".flume", "worktrees", slug)))
        .sort(),
    );

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "race-a": (cwd) =>
        writeAndCommit(cwd, "src/race-a.ts", "A\n", "build(RACE-A): ship"),
      "race-b": (cwd) =>
        writeAndCommit(cwd, "src/race-b.ts", "B\n", "build(RACE-B): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Every worktree was created over its stale slug and every entry
    // shipped — no `git worktree add` failed on a sibling's concurrent
    // remove (the stale-slug N≥2 wave completes).
    expect(outcome.result?.committed).toBe(true);
    // Sorted: a wave carries each span as its own agent finishes
    // (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
    // teardown"), so the order two clean siblings reach trunk in is finish
    // order and is no part of this case.
    expectShippedTags(outcome.result, ["RACE-A", "RACE-B"]);
    expect(await readFile(join(fx.repo, "src/race-a.ts"), "utf8")).toBe("A\n");
    expect(await readFile(join(fx.repo, "src/race-b.ts"), "utf8")).toBe("B\n");
    expect(readPendingFromDisk(fx.repo)).toEqual([]);

    // Teardown left git's worktree registry clean: no `.flume/worktrees/`
    // entry survives, neither registered with git nor on disk.
    expect(await registeredWorktrees()).toEqual([]);
    expect(existsSync(join(fx.repo, ".flume", "worktrees", "race-a"))).toBe(
      false,
    );
    expect(existsSync(join(fx.repo, ".flume", "worktrees", "race-b"))).toBe(
      false,
    );
  });
});

/**
 * spec/worktrees.md "Startup sweep — a dead wave's residue is removed at
 * the next start": per-wave stale-slug removal (`createWorktree`, above)
 * only ever covers an entry being re-provisioned; an entry that left the
 * queue entirely leaked its worktree and branch indefinitely. `flume loop`
 * closes that gap by calling
 * `Dispatcher.sweepStaleWorktrees()` once, after the tip claim, before the
 * first tick (`src/cliLoop.ts`). These tests call the method directly — the
 * CLI wiring is a one-line call site, and this is where the removal
 * mechanics actually live.
 */
describe('Dispatcher — startup sweep (spec/worktrees.md "Startup sweep — a dead wave\'s residue is removed at the next start")', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * Residue a killed tick left at `path`, on `branch`: a registered worktree
   * carrying the stamp of the state root these dispatchers sweep for. The
   * registry alone cannot say who provisioned a directory — it names every
   * worktree of the *repository*, a second checkout's live trees included —
   * so the stamp is what the sweep removes on (`spec/worktrees.md`, *Startup
   * sweep — a dead wave's residue is removed at the next start*). Written by
   * the real `stampWorktree` rather than spelled here, so a fixture cannot
   * agree with a reader that drifted (`.claude/rules/engineering.md`, *A seam
   * gate reads what the real writer wrote*).
   */
  async function plantResidue(path: string, branch: string): Promise<void> {
    await exec("git", ["worktree", "add", "-B", branch, path, "HEAD"], {
      cwd: fx.repo,
    });
    await stampWorktree(path, defaultStateRoot(fx.repo));
  }

  it("a worktree/branch abandoned by a killed tick, whose entry is no longer pending, is removed at the next loop start: the startup sweep leaves the orphan's path out of the repo's worktree registry", async () => {
    const repoOpts = { cwd: fx.repo };
    const wtPath = join(fx.repo, ".flume", "worktrees", "orphan");
    await mkdir(dirname(wtPath), { recursive: true });
    // Exactly what a killed fanout tick leaves behind: a registered git
    // worktree on a flume/** branch, teardown never having run, and no
    // pending entry naming it (a dropped entry left the queue entirely).
    await plantResidue(wtPath, "flume/orphan");
    // Vacuity pin: the orphan is really in the registry going in, so the
    // absence asserted after the sweep is a removal and not a path git
    // never named.
    expect(await registeredWorktrees()).toEqual([resolve(wtPath)]);

    const dispatcher = new Dispatcher({
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    await dispatcher.sweepStaleWorktrees();

    expect(existsSync(wtPath)).toBe(false);
    expect(await registeredWorktrees()).toEqual([]);
    const { stdout: branches } = await exec(
      "git",
      ["branch", "--list", "flume/orphan"],
      repoOpts,
    );
    expect(branches.trim()).toBe("");
  });

  // spec/worktrees.md "Placement — the worktree base": *the base is resolved
  // once* — creation and the sweep read one resolution, the chain's declaration
  // included. The failure this pins is the one field-traced four times: a sweep
  // that bases on the default reads an empty directory and removes nothing,
  // leaving every worktree still standing at the real base — and, since the
  // branch leg reaps only what the directory leg removed, every branch those
  // worktrees hold. Residue is planted by hand rather than by a prior tick
  // because what the sweep exists for is a run that died before teardown.
  it("the startup sweep reads the chain-declared base", async () => {
    const savedOverride = process.env.FLUME_WORKTREES_DIR;
    delete process.env.FLUME_WORKTREES_DIR;
    const container = await mkTempDir("flume-sweep-declared-");
    const repoOpts = { cwd: fx.repo };
    const base = join(container, "declared-base");
    const orphan = join(base, "orphan");
    try {
      await mkdir(base, { recursive: true });
      await plantResidue(orphan, "flume/orphan");

      // Vacuity pin (`.claude/rules/engineering.md`, "A green verdict is
      // proven non-vacuous"): the residue is really there, really
      // registered, and really outside the default base — so the removals
      // asserted below are removals rather than three things that were
      // never created.
      expect(existsSync(orphan)).toBe(true);
      expect(await registeredWorktrees()).toEqual([resolve(orphan)]);
      expect(existsSync(join(fx.repo, ".flume", "worktrees"))).toBe(false);

      // The declaration is the load's to evaluate, and the sweep's own load
      // is the one that reports it (`LoadedChain`, `src/chainLoad.ts`) — so
      // the base reaches this sweep only if a real `chain.ts` declares it.
      await declareWorktreesBase(`() => ${JSON.stringify(base)}`);
      const dispatcher = new Dispatcher({
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent: singleAgent(async () => {}),
        log: silent,
      });

      await dispatcher.sweepStaleWorktrees();

      expect(existsSync(orphan)).toBe(false);
      expect(await registeredWorktrees()).toEqual([]);
      const { stdout: branches } = await exec(
        "git",
        ["branch", "--list", "flume/orphan"],
        repoOpts,
      );
      expect(branches.trim()).toBe("");
    } finally {
      if (savedOverride === undefined) delete process.env.FLUME_WORKTREES_DIR;
      else process.env.FLUME_WORKTREES_DIR = savedOverride;
      await exec("git", ["worktree", "remove", "--force", orphan], repoOpts).catch(
        () => {},
      );
      await rm(container, { recursive: true, force: true });
      await exec("git", ["worktree", "prune"], repoOpts).catch(() => {});
      await exec("git", ["branch", "-D", "flume/orphan"], repoOpts).catch(() => {});
    }
  });

  it("the sweep leaves a directory git does not register as a worktree standing, and still removes this run's own registered residue beside it", async () => {
    const savedOverride = process.env.FLUME_WORKTREES_DIR;
    const container = await mkTempDir("flume-sweep-unregistered-");
    const repoOpts = { cwd: fx.repo };
    const base = join(container, "wt-base");
    const foreignPath = join(base, "not-ours");
    try {
      process.env.FLUME_WORKTREES_DIR = base;

      // A directory at the exact level the sweep reads that git disclaims:
      // an operator's own tree under a relocated base, or residue whose
      // worktree registration git has already pruned. Indistinguishable by
      // name from one of this run's own bounded `dirName` entries, so a
      // `readdir` + blind removal would take it.
      await mkdir(foreignPath, { recursive: true });
      await writeFile(join(foreignPath, "keep.txt"), "not flume's to delete\n");

      // This run's own abandoned residue, at the same level — what the sweep
      // IS here for.
      const ownPath = join(base, "own-orphan");
      await plantResidue(ownPath, "flume/own-orphan");
      // Vacuity pin: the registered tree really is registered and the
      // disclaimed one really is not, so the survives/removed split asserted
      // below is a split rather than two paths the registry never held.
      expect(await registeredWorktrees()).toEqual([resolve(ownPath)]);
      expect(existsSync(foreignPath)).toBe(true);

      const dispatcher = new Dispatcher({
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent: singleAgent(async () => {}),
        log: silent,
      });

      await dispatcher.sweepStaleWorktrees();

      // The disclaimed directory survives, contents intact.
      expect(await readFile(join(foreignPath, "keep.txt"), "utf8")).toBe(
        "not flume's to delete\n",
      );

      // This run's own residue is removed, directory and branch alike.
      expect(existsSync(ownPath)).toBe(false);
      expect(await registeredWorktrees()).toEqual([]);
      const { stdout: ownBranches } = await exec(
        "git",
        ["branch", "--list", "flume/own-orphan"],
        repoOpts,
      );
      expect(ownBranches.trim()).toBe("");
    } finally {
      if (savedOverride === undefined) delete process.env.FLUME_WORKTREES_DIR;
      else process.env.FLUME_WORKTREES_DIR = savedOverride;
      await rm(container, { recursive: true, force: true });
      await exec("git", ["worktree", "prune"], repoOpts).catch(() => {});
    }
  });

  it("an empty worktree base sweeps silently", async () => {
    // No `.flume/worktrees` dir was ever created — the normal case for a
    // fresh checkout or a run that never provisioned a worktree.
    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };
    const dispatcher = new Dispatcher({
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log,
    });

    await expect(dispatcher.sweepStaleWorktrees()).resolves.toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it("a directory that cannot be removed (EBUSY) warns once at run level and does not abort the run", async () => {
    const wtPath = join(fx.repo, ".flume", "worktrees", "stuck");
    await mkdir(dirname(wtPath), { recursive: true });
    // Must be a registered worktree, not a bare directory — the sweep only
    // attempts removal on paths git itself lists ("the sweep leaves a
    // directory git does not register as a worktree standing…", above), so
    // an unregistered directory would never reach the mocked
    // `removeWorktree` below.
    await plantResidue(wtPath, "flume/stuck");

    // Stands in for the win32 EBUSY/locked-handle class the real
    // removal-fallback exhausts on (`removeWorktree`) — the sweep
    // never distinguishes *why* removal failed, only that it did.
    vi.spyOn(git, "removeWorktree").mockRejectedValue(
      new Error("worktree directory survived removal fallback: " + wtPath),
    );

    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };
    const dispatcher = new Dispatcher({
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log,
    });

    await expect(dispatcher.sweepStaleWorktrees()).resolves.toBeUndefined();

    // Never aborted — the directory is left exactly as it was, not
    // half-cleaned, and the call returned rather than throwing.
    expect(existsSync(wtPath)).toBe(true);
    // Deliberately narrowed to the "survived removal" message: it is the one
    // report a surviving directory earns. Its branch is not reaped at all —
    // the leg reaps what the directory leg removed, and this directory stands
    // with the ref still checked out in it.
    const survivalWarnings = warnings.filter(
      (w) => w.includes(wtPath) && w.includes("survived removal"),
    );
    expect(survivalWarnings).toHaveLength(1);
    expect(survivalWarnings[0]).toContain("survived removal");
  });
});

/**
 * Replays the incident shape (the loop log of 2026-07-29, batch
 * 3): a deterministic pre-tick worktree provisioning failure on ONE entry's
 * slug must not crash the whole fanout wave when its siblings are perfectly
 * pickable. `git.addWorktree` is spied to fail for exactly one slug — the
 * dispatcher never distinguishes *which* git call inside `createWorktree`
 * threw, so this stands in for the incident's `git worktree remove`/`rm`
 * EBUSY wall without depending on genuine OS-level file locking.
 */
describe("Dispatcher fanout — pre-tick worktree provisioning failure isolates one entry", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("the held slug's entry stays pending with a signature; siblings still ship to batch completion", async () => {
    const entries = [
      makeEntry("HELD-ENTRY", ["src/held.ts"]),
      makeEntry("OK-A", ["src/ok-a.ts"]),
      makeEntry("OK-B", ["src/ok-b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const realAddWorktree = git.addWorktree;
    vi.spyOn(git, "addWorktree").mockImplementation(async (opts) => {
      if (opts.path.includes("held-entry")) {
        throw new Error(
          "worktree directory survived removal fallback: " + opts.path,
        );
      }
      return realAddWorktree(opts);
    });

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "ok-a": (cwd) =>
        writeAndCommit(cwd, "src/ok-a.ts", "A\n", "build(OK-A): ship"),
      "ok-b": (cwd) =>
        writeAndCommit(cwd, "src/ok-b.ts", "B\n", "build(OK-B): ship"),
    });

    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log,
    });

    const outcome = await dispatcher.tick();

    // The other two entries batch-completed this same tick — the held
    // entry's failure never reached them.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags?.slice().sort()).toEqual([
      "OK-A",
      "OK-B",
    ]);

    // The held entry carries a comparable signature and stays pending —
    // pending.json itself is never touched for a provisioning failure.
    expect(outcome.provisionFailures).toEqual([
      expect.objectContaining({
        tag: "HELD-ENTRY",
        signature: expect.stringContaining("worktree directory survived"),
      }),
    ]);
    const pendingTags = (readPendingFromDisk(fx.repo)).map(
      (e) => e.tag,
    );
    expect(pendingTags).toEqual(["HELD-ENTRY"]);

    expect(
      warnings.some(
        (w) => w.includes("HELD-ENTRY") && w.includes("provisioning failed"),
      ),
    ).toBe(true);
  });
});

/**
 * WORKTREES-SETUPHOOK-ISOLATION — mirrors the `createWorktree` isolation test
 * above, one seam later: `phase.setupWorktree` throwing for one entry must
 * not reject the `Promise.all` and crash the whole wave. Before this fix the
 * hook ran unguarded, so this throw would propagate straight out of
 * `runFanout` and fail the tick even though the sibling was perfectly
 * pickable.
 */
