/**
 * The Dispatcher, driven over real repositories: what a tick reports: fork gating, gate-failure feedback, the no-commit taxonomy, tip verify, the tick verdict and the prior-attempt records.
 *
 * One part of the Dispatcher suite, whose shared fixture and helpers are in
 * `tests/helpers/dispatcherSuite.ts`. Each part is a contiguous run of the
 * suite's blocks, so the subject above is where most of them sit, not a rule
 * every block obeys: search the parts for a case, don't infer its file.
 */

import { existsSync, lstatSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import {
  basename,
  dirname,
  join,
} from "node:path";

import {
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";


import { type LoadedChain } from "../src/chainLoad.ts";
import { Dispatcher } from "../src/Dispatcher.ts";
import { tickExitCode } from "../src/cliVerdict.ts";
import { EX_MOUNT_DEAD } from "../src/exitCodes.ts";
import { entryDeclaredKey } from "../src/entryKey.ts";
import type { Logger } from "../src/log.ts";
import {
  MAX_TICK_VERDICTS,
  appendInvocationRow,
  writeTickVerdict,
  clearTickVerdict,
  readInvocationRows,
  readTickVerdict,
  readTickVerdicts,
  readLatestVerdictsSync,
  tickVerdictPath,
  tickVerdictsLogPath,
  type ConditionalTickVerdictFact,
  type RequiredInvocationRowField,
  type RequiredTickVerdictField,
  type TickVerdict,
} from "../src/tickVerdict.ts";
import { worktreeDirName } from "../src/worktrees.ts";
import {
  RENDERED_PROMPT_PREFIX,
  renderedPromptFileName,
  renderedPromptName,
  renderedPromptNames,
  runWindowStamp,
  trimRenderedPrompts,
} from "../src/renderedPrompts.ts";
import {
  invocationsPath,
  loopLockPath,
  renderedPromptsDir,
  slugify,
} from "../src/paths.ts";
import { priorAttemptPath, priorAttemptsDir } from "../src/priorAttempts.ts";
import type { Agent, AgentEnding } from "../src/Agent.ts";
import { abortError, extractFinalMessage } from "../src/claudeCode.ts";
import { withTerminalRenderer } from "../src/terminalRender.ts";
import { Baton } from "../src/Baton.ts";
import type { Gate, GatePhase } from "../src/Gate.ts";
import type {
  Chain,
  Phase,
  TickContext,
} from "../src/Phase.ts";
import {
  entryFileName,
  TAG_MAX_LENGTH,
  type PendingEntry,
} from "../src/PendingSchema.ts";
import { type PlatformPreemptAttempt, type PriorAttempt } from "../src/Prompt.ts";
import * as git from "../src/git.ts";
import { liveForeignClaimPid } from "../src/tipVerify.ts";
import { renderPidClaim } from "../src/pidClaim.ts";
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
import type { TickVerdictTiming } from "../src/index.ts";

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

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): OrderContext is what `Chain.order` is handed beside the ready
// set and FilingTimes is the type of its `filedAt`, so a chain author
// declaring that policy as a named function, or handing the times to a helper
// of its own, needs to name both from the package entry point. These imports
// fail tsc if either drops from src/index.ts.

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): slugify/priorAttemptPath are the chain-facing exported rule
// (spec/loop.md "Prior-outcome feedback to the retrying tick"), so a chain
// author needs to reach them from the package entry point, not just the module
// that defines each.
import {
  slugify as indexSlugify,
  priorAttemptPath as indexPriorAttemptPath,
} from "../src/index.ts";
import { denyFile } from "./helpers/denial.ts";
import {
  expectShippedTags,
  makeFixture,
  silent,
  throwsInAgentBodies,
  verdictFixture,
} from "./helpers/dispatcherFixture.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { priorAttemptBlock } from "./helpers/priorAttemptBlock.ts";
// The doubling chai's 40-char truncation forces, taken from its one home
// rather than spelled again here (`.claude/rules/platform-facts.md`, *chai
// truncates an inspected value in an assertion message at 40 characters*):
// a blown wait asserted as `toEqual([])` would red with its own message
// elided, which is the whole thing the record exists to carry.
import { expectNoFindings } from "./helpers/repoProgram.ts";
import { SPAWN_BUDGET_MS, exec } from "./helpers/subprocess.ts";

import {
  CLEAN_EXIT_INTRO,
  GATE_REVERT_INTRO,
  PREEMPT_INTRO,
  RENDER_REFUSED_INTRO,
  TIP_MOVED_INTRO,
  awaitOnTrunk,
  commitEntryFile,
  entryRef,
  fanoutAgent,
  fx,
  head,
  installDispatcherFixture,
  makeEntry,
  makePhase,
  phaseRef,
  readPendingFromDisk,
  singleAgent,
  staticLoader,
  tickRenderingPrompt,
  waveHoldingBothWalls,
  writeAndCommit,
  writePending,
} from "./helpers/dispatcherSuite.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

installDispatcherFixture();

describe("Dispatcher fanout — a recorded ledger refusal outranks a slot leg's throw", () => {
  it("a wave whose merge stage refused its ledger rewrite reports that refusal when a slot leg also threw", async () => {
    const { outcome, thrown, corruptEntry, corruptBytes, tipDenials } =
      await waveHoldingBothWalls();

    // Vacuity, both walls, because a class asserted over a wave that hit only
    // one of them is the sibling suites' claim, not this one's.
    //
    // The merge stage's: SHIP-A's span reached trunk, and the queue it was
    // about to be retired from is still corrupt on disk — the rewrite refused
    // rather than overwriting it from a parse it never trusted.
    expect(thrown).toBeUndefined();
    expect(outcome?.failed).toBe(true);
    expect(outcome?.verdict?.shippedTags).toEqual([]);
    expect(await readFile(corruptEntry, "utf8")).toBe(corruptBytes);
    // The slot leg's, pinned on the arming that raised it and then read off
    // the fact the engine reports — never off a row BOOM-B is missing from: an
    // absent merge row is what a declined, render-refused or nothing-committed
    // slot leaves too, so it pins "BOOM-B did not merge" where this case needs
    // "BOOM-B's leg threw".
    expect(tipDenials).toBeGreaterThan(0);
    expect(outcome?.verdict?.unclassedWalls?.map((wall) => wall.event)).toEqual(
      ["a slot leg threw"],
    );
    expect([...(outcome?.verdict?.tags ?? [])].sort()).toEqual([
      "BOOM-B",
      "SHIP-A",
    ]);
    expect(outcome?.verdict?.invocations.map((i) => i.entryTag)).toEqual([
      "SHIP-A",
    ]);

    // The claim: the refusal the stage recorded is the class the wave leaves
    // as, so the queue that needs an operator is named rather than shadowed by
    // the teardown that failed beside it…
    expect(outcome?.ledgerRefusal).toBe("parse-failure");
    expect(outcome?.verdict?.summary).toContain(
      "pending-ledger rewrite refused",
    );
    // …and the real classifier reads it: the fail-fast that stops a `flume
    // loop` run at a queue no tick can rewrite, never the widest arm's 1
    // (`spec/loop.md`, *Exit codes — the run never lies to CI*).
    expect(tickExitCode(outcome!)).toBe(EX_MOUNT_DEAD);
    expect(tickExitCode(outcome!)).not.toBe(1);
  });
});

describe("Dispatcher fanout — a walled wave reports every wall it held", () => {
  it("a wave holding a refused ledger rewrite and a slot leg's throw reports both walls on its verdict", async () => {
    const { outcome, corruptEntry, corruptBytes, tipDenials } =
      await waveHoldingBothWalls();

    // Vacuity: this wave really held two walls — the corrupt queue still on
    // disk, and a tip read that really refused. A verdict naming one of them is
    // what every sibling case here pins, so a "both" claim over a one-wall wave
    // would read green on the ranking alone.
    expect(outcome?.failed).toBe(true);
    expect(await readFile(corruptEntry, "utf8")).toBe(corruptBytes);
    expect(tipDenials).toBeGreaterThan(0);

    // The classed wall, unchanged: it still decides the summary line and the
    // exit arm, which is what the ranking is for.
    const verdict = outcome?.verdict;
    expect(verdict?.summary).toContain("pending-ledger rewrite refused");
    expect(outcome?.ledgerRefusal).toBe("parse-failure");

    // The claim: the wall the ranking did not class is on the verdict beside
    // it, in the same words the summary would have spent on it, with the
    // operator's own message — not dropped at the selection.
    const walls = verdict?.unclassedWalls ?? [];
    expect(walls.map((wall) => wall.event)).toEqual(["a slot leg threw"]);
    expect(walls[0]?.message.length ?? 0).toBeGreaterThan(0);
    expect(walls[0]?.signature).toBe(walls[0]?.message.trim());
    // One throw is one wall: the merge holder beside the recorded refusal is
    // that same error re-caught a layer out, so the dedupe at the ranking
    // keeps it off this list rather than reporting it twice under two names.
    expect(walls.map((wall) => wall.event)).not.toContain(
      "the merge stage threw",
    );
  });

  it("the wall a wave's ranking did not class rides the TickResult beside the class it did", async () => {
    const { outcome, tipDenials } = await waveHoldingBothWalls();

    // Vacuity: the handoff really is the walled-wave arm — a class it named,
    // over a wave that shipped a span before it walled — and the second wall
    // this case is about really happened, rather than being a field the engine
    // could have left absent with nothing wrong.
    expect(outcome?.failed).toBe(true);
    expect(outcome?.ledgerRefusal).toBe("parse-failure");
    expect(outcome?.verdict?.shippedTags).toEqual([]);
    expect(tipDenials).toBeGreaterThan(0);

    // The claim: a supervisor reading the handoff sees the second wall
    // without opening the verdict file beside it, and the two surfaces carry
    // the one set (`.claude/rules/engineering.md`, *A fact the engine holds
    // is reported, never rediscovered*).
    expect(outcome?.unclassedWalls?.map((wall) => wall.event)).toEqual([
      "a slot leg threw",
    ]);
    expect(outcome?.unclassedWalls).toEqual(outcome?.verdict?.unclassedWalls);
  });
});

// ---------- foundations governor ----------

describe("Dispatcher fanout — foundations governor skips fork-blocked entries", () => {
  it("builds the foundation-settled sibling and skips the one whose fork is open", async () => {
    const entries = [
      {
        ...makeEntry("BLOCKED", ["src/blocked.ts"]),
        dependsOnForks: ["open-fork"],
      },
      {
        ...makeEntry("SETTLED", ["src/settled.ts"]),
        dependsOnForks: ["done-fork"],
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
      settled: (cwd) =>
        writeAndCommit(cwd, "src/settled.ts", "ok\n", "build(SETTLED): ship"),
      // No action registered for `blocked` — if it were selected, the agent
      // throws.
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      // "done-fork" resolves, "open-fork" does not.
      forkResolver: () => (slug) => slug === "done-fork",
    });

    const outcome = await dispatcher.tick();

    // Only the settled entry shipped; the fork-blocked one was never built.
    expect(outcome.result?.shippedTags).toEqual(["SETTLED"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([
      expect.objectContaining({ tag: "BLOCKED" }),
    ]);
  });
});

describe("Dispatcher fanout — all entries fork-blocked", () => {
  it("idles with no commit rather than building on an open foundation", async () => {
    const entries = [
      { ...makeEntry("A", ["src/a.ts"]), dependsOnForks: ["open-fork"] },
      { ...makeEntry("B", ["src/b.ts"]), dependsOnForks: ["open-fork"] },
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({}),
      log: silent,
      forkResolver: () => () => false, // nothing resolved
    });

    const preHead = await head(fx.repo);
    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(await head(fx.repo)).toBe(preHead);
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "A",
      "B",
    ]);
  });
});

describe("Dispatcher fanout — gate=requiresCapability", () => {
  it("builds an entry gated on a capability the chain asserts", async () => {
    const entries: PendingEntry[] = [
      {
        ...makeEntry("GATED", ["src/gated.ts"]),
        gate: { kind: "requiresCapability", capability: "docker-host" },
      },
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
      capabilities: ["docker-host"],
    };

    const agent = fanoutAgent({
      gated: (cwd) =>
        writeAndCommit(cwd, "src/gated.ts", "ok\n", "build(GATED): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["GATED"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("skips an entry gated on a capability the chain does not assert", async () => {
    const entries: PendingEntry[] = [
      {
        ...makeEntry("GATED", ["src/gated.ts"]),
        gate: { kind: "requiresCapability", capability: "docker-host" },
      },
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    // No `capabilities` declared — "docker-host" is not asserted.
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const preHead = await head(fx.repo);
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({}), // never invoked — GATED must not be selected
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(await head(fx.repo)).toBe(preHead);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual(["GATED"]);
  });
});

describe("Dispatcher fanout — chain.ts forkResolver export gates selection", () => {
  it("a chain-module forkResolver overrides the constructor default per tick", async () => {
    const entries = [
      { ...makeEntry("ONLY", ["src/only.ts"]), dependsOnForks: ["open-fork"] },
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // The chain module supplies its own resolver — the stock-CLI adoption
    // path. It marks nothing resolved, so the only entry is fork-blocked.
    const loader = (): Promise<LoadedChain> =>
      Promise.resolve({
        chain,
        forkResolver: () => () => false,
        worktreesBase: undefined,
      });

    const dispatcher = new Dispatcher({
      chainLoader: loader,
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({}),
      log: silent,
    });

    const preHead = await head(fx.repo);
    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(false);
    expect(await head(fx.repo)).toBe(preHead);
    expect(readPendingFromDisk(fx.repo)).toEqual([
      expect.objectContaining({ tag: "ONLY" }),
    ]);
  });

  it("loadChainModule surfaces a chain.ts forkResolver export → governs selection, overrides the constructor default", async () => {
    // The closure-loader test above proves a ChainModule.forkResolver gates
    // selection, but bypasses loadChainModule — the stock-CLI bridge.
    // This exercises the real extraction: a chain.ts that *exports*
    // forkResolver must have it picked up on disk, exactly as `agent` is.
    const cfg = await mkTempDir("flume-cfg-forkresolver-");
    try {
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "build", description: "", ` +
          `promptPath: "prompt.md", concurrency: "fanout", ` +
          `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
          `humanOnly: [] },\n` +
          // Nothing resolved — the only entry rests on an open fork.
          `forkResolver: () => () => false });\n`,
        "utf8",
      );

      const entries = [
        {
          ...makeEntry("ONLY", ["src/only.ts"]),
          dependsOnForks: ["open-fork"],
        },
      ];
      await writePending(fx.repo, entries);
      new Baton(join(fx.repo, ".flume")).wake("build");

      // The agent must never run: a fork-blocked entry is filtered before
      // selection, so invocation here would mean the chain export was dropped.
      let invoked = false;
      const agent: Agent = {
        name: "never",
        async invoke() {
          invoked = true;
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      };

      const preHead = await head(fx.repo);
      const dispatcher = new Dispatcher({
        // No chainLoader → real diskChainLoader(cfg) runs loadChainModule.
        repoRoot: fx.repo,
        configDir: cfg,
        // Constructor default resolves everything; the chain export (which
        // resolves nothing) must override it, leaving the entry fork-blocked.
        forkResolver: () => () => true,
        agent,
        log: silent,
      });

      const outcome = await dispatcher.tick();

      expect(invoked).toBe(false);
      expect(outcome.result?.committed).toBe(false);
      expect(await head(fx.repo)).toBe(preHead);
      expect(readPendingFromDisk(fx.repo)).toEqual([
        expect.objectContaining({ tag: "ONLY" }),
      ]);
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });
});

describe("Dispatcher — per-phase agent resolution", () => {
  function recordingAgent(name: string, ran: string[]): Agent {
    return {
      name,
      async invoke() {
        ran.push(name);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };
  }

  it("phase.agent runs that phase's tick; a silent sibling falls back to chainModule.agent over opts.agent", async () => {
    const ran: string[] = [];
    const phaseAgent = recordingAgent("phase-agent", ran);
    const chainAgent = recordingAgent("chain-agent", ran);
    const optsAgent = recordingAgent("opts-agent", ran);

    const withOwn = makePhase({ name: "plan", agent: phaseAgent });
    const silentPhase = makePhase({ name: "review" });
    const chain: Chain = { phases: [withOwn, silentPhase], humanOnly: [] };

    const loader = (): Promise<LoadedChain> =>
      Promise.resolve({ chain, agent: chainAgent, worktreesBase: undefined });

    const dispatcher = new Dispatcher({
      chainLoader: loader,
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: optsAgent,
      log: silent,
    });

    const baton = new Baton(join(fx.repo, ".flume"));

    // Innermost scope: the phase's own agent wins even with a chain-level
    // override present.
    baton.wake("plan");
    await dispatcher.tick();
    expect(ran).toEqual(["phase-agent"]);

    // Silent phase: the chain > constructor precedence is unchanged.
    baton.wake("review");
    await dispatcher.tick();
    expect(ran).toEqual(["phase-agent", "chain-agent"]);
  });

  it("opts.agent remains the default when phase and chain are both silent", async () => {
    const ran: string[] = [];
    const optsAgent = recordingAgent("opts-agent", ran);

    const chain: Chain = {
      phases: [makePhase({ name: "plan" })],
      humanOnly: [],
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: optsAgent,
      log: silent,
    });

    new Baton(join(fx.repo, ".flume")).wake("plan");
    await dispatcher.tick();
    expect(ran).toEqual(["opts-agent"]);
  });
});

describe("Dispatcher fanout — fork-blocked entry becomes pickable when the predicate flips", () => {
  it("skips the entry while its fork is open, then builds it once the fork resolves", async () => {
    const entries = [
      { ...makeEntry("GATED", ["src/gated.ts"]), dependsOnForks: ["the-fork"] },
    ];
    await writePending(fx.repo, entries);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      gated: (cwd) =>
        writeAndCommit(cwd, "src/gated.ts", "ok\n", "build(GATED): ship"),
    });

    // Mutable resolver state: the fork is unresolved on tick 1, resolved on 2.
    let resolved = false;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      forkResolver: () => () => resolved,
    });

    // Tick 1: fork open → entry skipped, nothing ships, entry stays pending.
    const preHead = await head(fx.repo);
    const first = await dispatcher.tick();
    expect(first.result?.committed).toBe(false);
    expect(first.result?.shippedTags).toEqual([]);
    expect(await head(fx.repo)).toBe(preHead);
    expect(readPendingFromDisk(fx.repo)).toEqual([
      expect.objectContaining({ tag: "GATED" }),
    ]);

    // Predicate flips; re-wake the phase the idle handoff slept (() => []).
    resolved = true;
    baton.wake("build");

    // Tick 2: fork resolved → the same entry is now pickable and ships.
    const second = await dispatcher.tick();
    expect(second.result?.shippedTags).toEqual(["GATED"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });
});

describe("Dispatcher fanout — no forkResolver supplied never blocks selection", () => {
  it("builds an entry that declares dependsOnForks because the default predicate resolves every slug", async () => {
    const entries = [
      { ...makeEntry("ONLY", ["src/only.ts"]), dependsOnForks: ["some-fork"] },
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
      only: (cwd) =>
        writeAndCommit(cwd, "src/only.ts", "ok\n", "build(ONLY): ship"),
    });

    // No forkResolver on the constructor and none on the chain module: the
    // governor's always-resolved default applies, so a declared dependsOnForks
    // never blocks — selection ignores dependsOnForks entirely.
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["ONLY"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });
});

describe("Dispatcher fanout — forkResolver invoked once per tick with the repo root", () => {
  it("calls the resolver once with repoRoot and lets its predicate govern selection", async () => {
    const entries = [
      { ...makeEntry("OPEN", ["src/open.ts"]), dependsOnForks: ["open-fork"] },
      { ...makeEntry("DONE", ["src/done.ts"]), dependsOnForks: ["done-fork"] },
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
      done: (cwd) =>
        writeAndCommit(cwd, "src/done.ts", "ok\n", "build(DONE): ship"),
      // No action for `open` — selecting it would throw.
    });

    const repoRootCalls: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      forkResolver: (repoRoot) => {
        repoRootCalls.push(repoRoot);
        return (slug) => slug === "done-fork";
      },
    });

    const outcome = await dispatcher.tick();

    // Invoked exactly once for the tick, with the dispatcher's repo root.
    expect(repoRootCalls).toEqual([fx.repo]);
    // The injected predicate governs selection: only the resolved entry ships.
    expect(outcome.result?.shippedTags).toEqual(["DONE"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([
      expect.objectContaining({ tag: "OPEN" }),
    ]);
  });
});

// ---------- gate-failure feedback to the retrying tick ----------

describe("Dispatcher — gate-failure feedback to the retrying tick", () => {
  it("afterCommit gate-revert → next singleton tick's prompt carries gate name + full details + marker; first attempt absent", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const failing: Gate = {
      name: "boom-gate",
      when: "afterCommit",
      async run() {
        return {
          ok: false,
          message: "boom-msg",
          details: "boom-details-XYZ\nsecond line of details",
        };
      },
    };
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [failing],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "recording-singleton",
      async invoke(inv) {
        const n = prompts.length;
        prompts.push(inv.prompt);
        await writeAndCommit(
          inv.cwd,
          "src/o.ts",
          `attempt-${n}\n`,
          "plan: attempt",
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

    await dispatcher.tick(); // attempt 1 → committed then reverted
    baton.wake("plan"); // re-wake (handoff () => [] slept it)
    await dispatcher.tick(); // attempt 2 → prompt carries the block

    expect(prompts.length).toBe(2);
    // First attempt: no false signal. (gate name/when also live in the
    // <harness> block, so assert on block-only substrings.)
    expect(prompts[0]).not.toContain("<prior-attempt>");
    expect(prompts[0]).not.toContain("boom-details-XYZ");
    // Retry: full block — marker, gate name, FULL details, when.
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain("Failing gate: boom-gate");
    expect(prompts[1]).toContain("Reverted at: afterCommit");
    expect(prompts[1]).toContain("boom-details-XYZ");
    expect(prompts[1]).toContain("second line of details");
    expect(prompts[1]).toContain("boom-msg");
  });

  it("afterCommit gate-revert whose raw details exceed MAX_PRIOR_DETAILS keeps the failing-test lines AND the closing counts, eliding only the middle (PRIORATTEMPT-GATE-DETAILS-KEEPS-FAILURES)", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    // Byte-for-byte the layout this repo's own vitest afterMerge gate emits
    // (measured on a 22 KB capture, 2026-09-06): the `Failed Tests` section
    // — the only place a failing test is *named* — inside the first KB, then
    // ~20 KB of per-test pass lines, then the counts in the last ~200 bytes.
    // Supersedes the tail-only pin this case used to carry, whose fixture put
    // the failure block at the end and was never checked against a reporter.
    const failedTestLine =
      "FAIL  tests/Dispatcher.test.ts > Dispatcher singleton — commit detected > gates green";
    const assertionLine =
      "AssertionError: expected { a: 1, b: 'hello' } to deeply equal { a: 2, b: 'world' }";
    const middleMarker = "MIDDLE-PASS-LIST-MARKER";
    const countsLine = " Test Files  1 failed | 20 passed (21)";
    const passLines = (n: number) => "   ✓ a passing test 3ms\n".repeat(n);
    const details =
      [
        "⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯",
        "",
        ` ${failedTestLine}`,
        assertionLine,
        "",
      ].join("\n") +
      passLines(400) +
      `   ✓ ${middleMarker} 3ms\n` +
      passLines(400) +
      [countsLine, "      Tests  1 failed | 764 passed (791)", ""].join("\n");
    // Vacuity pin: the cap must actually bind, and each end must be far
    // enough from the other that no single-ended slice could keep both.
    expect(details.length).toBeGreaterThan(2 * 8 * 1024);

    const failing: Gate = {
      name: "boom-gate",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "boom-msg", details };
      },
    };
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [failing],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "recording-singleton-details-digest",
      async invoke(inv) {
        const n = prompts.length;
        prompts.push(inv.prompt);
        await writeAndCommit(
          inv.cwd,
          "src/o.ts",
          `attempt-${n}\n`,
          "plan: attempt",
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

    await dispatcher.tick(); // attempt 1 → committed then reverted
    baton.wake("plan");
    await dispatcher.tick(); // attempt 2 → prompt carries the (truncated) block

    expect(prompts.length).toBe(2);
    expect(prompts[0]).not.toContain("<prior-attempt>");

    const retry = prompts[1]!;
    expect(retry).toContain("<prior-attempt>");
    // The head: *which* test failed and why — the fact a retry diagnoses
    // from, and the one a tail-only slice dropped.
    expect(retry).toContain(failedTestLine);
    expect(retry).toContain(assertionLine);
    // The tail: the closing counts still survive.
    expect(retry).toContain(countsLine);
    // The middle is what pays for both, and the elision is marked.
    expect(retry).not.toContain(middleMarker);
    expect(retry).toContain("truncated");

    // The digest is bounded, not merely reordered.
    const record = JSON.parse(
      await readFile(
        join(fx.repo, ".flume", "prior-attempts", "phase", "plan.json"),
        "utf8",
      ),
    ) as { mode: string; details: string };
    expect(record.mode).toBe("gate-revert");
    expect(record.details.length).toBeLessThan(details.length);
    expect(record.details.length).toBeLessThan(9 * 1024);
  });

  it("afterMerge gate-revert → each reverted fanout entry's next prompt carries the block; first attempt absent", async () => {
    const entries = [
      makeEntry("WAVE-A", ["src/wa.ts"]),
      makeEntry("WAVE-B", ["src/wb.ts"]),
    ];
    await writePending(fx.repo, entries);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const failingMerge: Gate = {
      name: "merge-veto",
      when: "afterMerge",
      async run() {
        return {
          ok: false,
          message: "merge-msg",
          details: "merge-details-QQQ",
        };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [failingMerge],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const promptsBySlug: Record<string, string[]> = {};
    const agent: Agent = {
      name: "recording-fanout",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        (promptsBySlug[slug] ??= []).push(inv.prompt);
        const file = slug === "wave-a" ? "src/wa.ts" : "src/wb.ts";
        await writeAndCommit(inv.cwd, file, `${slug}\n`, `build(${slug})`);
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

    await dispatcher.tick(); // wave cherry-picked then reverted at afterMerge
    baton.wake("build"); // re-wake for the retry wave
    await dispatcher.tick(); // retry wave: each prompt carries the block

    for (const slug of ["wave-a", "wave-b"]) {
      const ps = promptsBySlug[slug] ?? [];
      expect(ps.length).toBe(2);
      // First attempt: silent (this path surfaced nothing before
      // prior-attempt feedback).
      expect(ps[0]).not.toContain("<prior-attempt>");
      expect(ps[0]).not.toContain("merge-details-QQQ");
      // Retry: afterMerge failure forwarded symmetrically.
      expect(ps[1]).toContain("<prior-attempt>");
      expect(ps[1]).toContain("Failing gate: merge-veto");
      expect(ps[1]).toContain("Reverted at: afterMerge");
      expect(ps[1]).toContain("merge-details-QQQ");
    }
  });

  it("clears the prior-attempt slot once a later attempt ships clean", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    let calls = 0;
    const flaky: Gate = {
      name: "flaky-gate",
      when: "afterCommit",
      async run() {
        calls++;
        return calls === 1
          ? { ok: false, message: "first fail", details: "DETAIL-ONCE" }
          : { ok: true, message: "ok now" };
      },
    };
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [flaky],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "recording-singleton",
      async invoke(inv) {
        const n = prompts.length;
        prompts.push(inv.prompt);
        await writeAndCommit(
          inv.cwd,
          "src/o.ts",
          `attempt-${n}\n`,
          "plan: attempt",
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

    await dispatcher.tick(); // attempt 1 → reverted, slot written
    baton.wake("plan");
    await dispatcher.tick(); // attempt 2 → ships clean, slot cleared
    baton.wake("plan");
    await dispatcher.tick(); // attempt 3 → slot gone, no block

    expect(prompts.length).toBe(3);
    expect(prompts[0]).not.toContain("<prior-attempt>");
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain("DETAIL-ONCE");
    // Cleared on the clean ship → attempt 3 starts with no stale signal.
    expect(prompts[2]).not.toContain("<prior-attempt>");
    expect(
      existsSync(join(fx.repo, ".flume", "prior-attempts", "phase", "plan.json")),
    ).toBe(false);
  });

  // ---------- a gate's own attribution (spec/chain.md "What a gate
  // returns", spec/loop.md "Prior-outcome feedback to the retrying
  // tick") ----------
  //
  // `GateResult.blamesSpan: false` is the gate stating that a failure is not
  // the gated span's — the suite red at the base, a resource the span never
  // touched. The engine withholds the entry-scoped half of the stage failure
  // and stamps the declaration onto the gate-revert record; the revert and
  // the failed-tick count stand either way. Nothing is derived: the
  // disjointness rule `failingFiles` once fed is retired, because a span's
  // edits can red a file they never touched.

  async function readPlanPriorAttempt(): Promise<Record<string, unknown>> {
    return JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
        "utf8",
      ),
    ) as Record<string, unknown>;
  }

  async function readEntryPriorAttempt(
    tag: string,
  ): Promise<Record<string, unknown>> {
    return JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), entryRef(tag)),
        "utf8",
      ),
    ) as Record<string, unknown>;
  }

  /** A gate refusing on something it says the span did not cause. */
  const disowningGate: Gate = {
    name: "suite",
    when: "afterCommit",
    async run() {
      return {
        ok: false,
        message: "suite red at the base",
        verdict: "base-red",
        failingFiles: ["tests/unrelated.test.ts"],
        blamesSpan: false,
      };
    },
  };

  /** The same refusal with no attribution declared — the ordinary revert. */
  const silentGate: Gate = {
    name: "suite",
    when: "afterCommit",
    async run() {
      return { ok: false, message: "suite red", verdict: "base-red" };
    },
  };

  function fanoutOver(tag: string, gate: Gate): Dispatcher {
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [gate],
    });
    const slug = tag.toLowerCase();
    return new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        [slug]: (cwd) =>
          writeAndCommit(cwd, `src/${slug}.ts`, "x\n", `build(${tag}): attempt`),
      }),
      log: silent,
    });
  }

  it("a gate-revert stage failure is unblamed when the gate declares blamesSpan false", async () => {
    await writePending(fx.repo, [makeEntry("DISOWNED", ["src/disowned.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const outcome = await fanoutOver("DISOWNED", disowningGate).tick();

    const gf = outcome.verdict?.gateFailures ?? [];
    // Non-vacuity: one gate failure, and it is this gate's refusal — the
    // withholding below is asserted over a populated set, never over none.
    expect(gf.length).toBe(1);
    expect(gf[0]?.message).toBe("suite red at the base");

    // Both halves withheld, never one (`StageFailureEntry`, src/tickVerdict.ts):
    // the supervisor's quarantine leg can read neither, so the failed tick
    // falls to the consecutive-failure backstop exactly as a singleton's own
    // revert already does.
    expect(gf[0]).not.toHaveProperty("tag");
    expect(gf[0]).not.toHaveProperty("quarantineKey");
  });

  it("a gate declaring blamesSpan false still reverts its span and still records the gate failure", async () => {
    await writePending(fx.repo, [makeEntry("STANDS", ["src/stands.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const outcome = await fanoutOver("STANDS", disowningGate).tick();

    // Non-vacuity: the declaration reached the engine. Without this the case
    // reads green over a tree that drops the field, where the revert below
    // is the ordinary blamed one wearing this title
    // (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*).
    const row = (outcome.verdict?.gateResults ?? []).find(
      (g) => g.gate === "suite",
    );
    expect(row?.ok).toBe(false);
    expect(row?.blamesSpan).toBe(false);

    // Reverted: a span that cannot be judged does not land. Nothing reached
    // trunk and the entry is still queued for the next wave.
    expect(existsSync(join(fx.repo, "src/stands.ts"))).toBe(false);
    expectShippedTags(outcome.result, []);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "STANDS",
    ]);

    // And the failure is recorded on both surfaces the next tick reads: the
    // verdict's own list, which the consecutive-failure backstop counts, and
    // the entry's prior-attempt record.
    expect((outcome.verdict?.gateFailures ?? []).length).toBe(1);
    const record = await readEntryPriorAttempt("STANDS");
    expect(record.mode).toBe("gate-revert");
    expect(record.gate).toBe("suite");
    expect(record.message).toBe("suite red at the base");
  });

  it("a gate-revert record carries the gate's declared attribution rather than a derived flake marker", async () => {
    // Singleton, the shortest path to `buildGateRevert`. The gate names a
    // file the span never touched — exactly the disjointness the retired
    // marker was computed from — and states the attribution itself.
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [disowningGate],
    });
    await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/o.ts", "x\n", "plan: attempt");
      }),
      log: silent,
    }).tick();

    const record = await readPlanPriorAttempt();
    // Non-vacuity: the real revert leg wrote the mode under judgement.
    expect(record.mode).toBe("gate-revert");
    expect(record.gate).toBe("suite");

    // The gate's own two statements, copied verbatim: what it blamed, and
    // that it did not blame the span. Nothing on the record is derived from
    // either — the disjointness these paths once fed is gone, and the
    // attribution beside them is the gate's word.
    expect(record.failingFiles).toEqual(["tests/unrelated.test.ts"]);
    expect(record.blamesSpan).toBe(false);
  });

  it("a gate that declares no attribution leaves its fanout revert blamed", async () => {
    await writePending(fx.repo, [makeEntry("BLAMED", ["src/blamed.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const outcome = await fanoutOver("BLAMED", silentGate).tick();

    const gf = outcome.verdict?.gateFailures ?? [];
    expect(gf.length).toBe(1);
    expect(gf[0]?.tag).toBe("BLAMED");
    expect(gf[0]?.quarantineKey).toMatch(/^blamed@[0-9a-f]{10}$/);

    // Absence is the default arm, spelled here rather than inherited: the
    // record states nothing about attribution, and neither does its row.
    const record = await readEntryPriorAttempt("BLAMED");
    expect(record.mode).toBe("gate-revert");
    expect(record).not.toHaveProperty("blamesSpan");
    expect(record).not.toHaveProperty("failingFiles");
    const row = (outcome.verdict?.gateResults ?? []).find(
      (g) => g.gate === "suite",
    );
    expect(row?.ok).toBe(false);
    expect(row).not.toHaveProperty("blamesSpan");
  });

  // The builtin that names its violating paths, driven through the real
  // revert rather than a hand-built gate result: it attributes files, and
  // attributing files is not disowning the span — a writable-paths refusal
  // is the span's by construction, and the record says so by declaring
  // nothing.
  it("a writable-paths gate-revert record carries the paths it blamed and no disavowal", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      writablePaths: ["src/**"],
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "outside/d.ts", "d\n", "plan: overreach");
      }),
      log: silent,
    }).tick();

    // Non-vacuity: the writable-paths gate is what refused, and it named the
    // path it refused on — otherwise the assertions below would pass over a
    // record no gate wrote anything to.
    const row = outcome.verdict?.gateResults.find(
      (g) => g.gate === "writable-paths",
    );
    expect(row?.ok).toBe(false);
    expect(row?.failingFiles).toEqual(["outside/d.ts"]);

    const record = await readPlanPriorAttempt();
    expect(record.mode).toBe("gate-revert");
    expect(record.gate).toBe("writable-paths");
    expect(record.failingFiles).toEqual(["outside/d.ts"]);
    expect(record).not.toHaveProperty("blamesSpan");
  });
});

// ---------- no-commit outcome taxonomy ----------

// One test per causally-distinct no-commit mode. Each asserts (a) the
// distinct classification on `TickOutcome.noCommit` for the producing tick,
// and (b) that the next tick's rendered prompt carries the matching
// prior-attempt variant and *only* that variant (the three are mutually
// distinguishable, not one block with a label). Singleton path: a tick is one
// agent invocation, so "exactly one mode per no-commit tick" is exact and
// directly observable on the outcome. First attempt carries no
// <prior-attempt> — no false signal.

describe("Dispatcher — no-commit outcome taxonomy", () => {
  it("gate-revert: TickOutcome.noCommit==='gate-revert'; retry prompt carries only the gate-revert variant; first attempt empty", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const failing: Gate = {
      name: "revert-gate",
      when: "afterCommit",
      async run() {
        return {
          ok: false,
          message: "gate said no",
          details: "GATE-DETAIL-ZZZ",
        };
      },
    };
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [failing],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "recording-singleton",
      async invoke(inv) {
        prompts.push(inv.prompt);
        await writeAndCommit(inv.cwd, "src/o.ts", "x\n", "plan: attempt");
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

    const first = await dispatcher.tick();
    expect(first.result?.committed).toBe(false);
    expect(first.noCommit).toBe("gate-revert");

    baton.wake("plan");
    await dispatcher.tick();

    expect(prompts.length).toBe(2);
    expect(prompts[0]).not.toContain("<prior-attempt>");
    // Distinct gate-revert variant, with the gate's full detail + when.
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain(GATE_REVERT_INTRO);
    expect(prompts[1]).toContain("Failing gate: revert-gate");
    expect(prompts[1]).toContain("Reverted at: afterCommit");
    expect(prompts[1]).toContain("GATE-DETAIL-ZZZ");
    // …and ONLY that variant — not the other two modes' phrasing.
    expect(prompts[1]).not.toContain(CLEAN_EXIT_INTRO);
    expect(prompts[1]).not.toContain(PREEMPT_INTRO);
  });

  it("a clean exit with no commit is classified clean-exit; the retry prompt quotes its final message verbatim; first attempt empty", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    // No gates. The agent exits cleanly (exit 0) WITHOUT committing, and
    // says why in its final message. The engine records that it exited and
    // quotes the message; what the exit meant stays the chain's reading.
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const CONSTRAINT =
      "BAILED: entry.files names spec/loop.md, outside the build " +
      "phase writablePaths; not pivoting. Route as an open question.";

    const prompts: string[] = [];
    const agent: Agent = {
      name: "bailing-singleton",
      async invoke(inv) {
        prompts.push(inv.prompt);
        // Clean exit, no commit, the reason stated in the final message.
        // `finalMessage` stands in for what claudeCode's own extraction
        // would produce for this plain-text transcript (claudeCode.ts,
        // extractFinalMessage) — the Dispatcher no longer re-derives it.
        const stdout = `working…\n\n${CONSTRAINT}\n`;
        return {
          exitCode: 0,
          stdout,
          stderr: "",
          finalMessage: extractFinalMessage(stdout),
        };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const first = await dispatcher.tick();
    expect(first.result?.committed).toBe(false);
    expect(first.noCommit).toBe("clean-exit");
    // The verdict carries the same no-commit fact — no shipped
    // tags, no gates ran (the agent never committed), nothing to
    // cherry-pick/merge.
    expect(first.verdict?.committed).toBe(false);
    expect(first.verdict?.noCommit).toBe("clean-exit");
    expect(first.verdict?.shippedTags).toEqual([]);
    expect(first.verdict?.gateResults).toEqual([]);
    expect(first.verdict?.mergeOutcomes).toEqual([]);

    baton.wake("plan");
    await dispatcher.tick();

    expect(prompts.length).toBe(2);
    expect(prompts[0]).not.toContain("<prior-attempt>");
    // Distinct clean-exit variant, quoting the message under a neutral
    // label rather than calling it a refused constraint.
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain(CLEAN_EXIT_INTRO);
    expect(prompts[1]).toContain("Prior attempt's final message");
    expect(prompts[1]).toContain(
      "spec/loop.md, outside the build phase writablePaths",
    );
    // …and ONLY that variant.
    expect(prompts[1]).not.toContain(GATE_REVERT_INTRO);
    expect(prompts[1]).not.toContain(PREEMPT_INTRO);
  });

  it("clean-exit under a stream-json agent: the prior-attempt block quotes the final message legibly, free of NDJSON/cost noise; plain-text path is the test above", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    // The dogfood chain runs the agent under
    // withTerminalRenderer(withSessionCapture(claudeCode({stream-json}))):
    // the decorators pass stdout through raw, so AgentResult.stdout is the
    // stream-json NDJSON transcript. Tailing it raw would forward
    // escaped-JSON assistant/result events + cost/usage metadata — the noise
    // this entry replaces with the agent's own final message.
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const CONSTRAINT =
      "BAILED: entry.files names spec/loop.md and " +
      ".claude/rules/spec-plan-build.md, both outside the build phase " +
      "writablePaths. Not pivoting to a different path. Route as an open " +
      "question for a human.";

    // A realistic `claude -p --output-format stream-json --verbose`
    // transcript: system/init, an interim assistant turn, a tool_use +
    // tool_result pair, the final assistant text, and the terminal result
    // event carrying cost/usage. JSON.stringify so the test exercises the
    // genuine escaped-JSON shape, not a hand-written approximation.
    const ndjson =
      [
        {
          type: "system",
          subtype: "init",
          session_id: "s1",
          model: "claude",
          tools: ["Read", "Edit"],
        },
        {
          type: "assistant",
          message: {
            id: "m1",
            role: "assistant",
            content: [
              {
                type: "text",
                text: "Inspecting the assigned entry's writable paths.",
              },
            ],
          },
        },
        {
          type: "assistant",
          message: {
            content: [
              {
                type: "tool_use",
                id: "t1",
                name: "Read",
                input: { file_path: ".flume/chain.ts" },
              },
            ],
          },
        },
        {
          type: "user",
          message: {
            content: [
              {
                type: "tool_result",
                tool_use_id: "t1",
                content: "writablePaths: src/**, tests/**",
              },
            ],
          },
        },
        {
          type: "assistant",
          message: { content: [{ type: "text", text: CONSTRAINT }] },
        },
        {
          type: "result",
          subtype: "success",
          is_error: false,
          duration_ms: 81234,
          duration_api_ms: 79000,
          num_turns: 6,
          result: CONSTRAINT,
          session_id: "s1",
          total_cost_usd: 0.4213,
          usage: {
            input_tokens: 12000,
            output_tokens: 800,
            cache_read_input_tokens: 250000,
            cache_creation_input_tokens: 1800,
          },
        },
      ]
        .map((o) => JSON.stringify(o))
        .join("\n") + "\n";

    const prompts: string[] = [];
    const agent: Agent = {
      name: "bailing-stream-json-singleton",
      async invoke(inv) {
        prompts.push(inv.prompt);
        // Clean exit, no commit; the closing prose is the final message,
        // delivered only inside the stream-json transcript. `finalMessage`
        // stands in for claudeCode's own extraction (claudeCode.ts,
        // extractFinalMessage) — the Dispatcher no longer re-parses stdout.
        return {
          exitCode: 0,
          stdout: ndjson,
          stderr: "",
          finalMessage: extractFinalMessage(ndjson),
        };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const first = await dispatcher.tick();
    expect(first.result?.committed).toBe(false);
    expect(first.noCommit).toBe("clean-exit");

    baton.wake("plan");
    await dispatcher.tick();

    expect(prompts.length).toBe(2);
    expect(prompts[0]).not.toContain("<prior-attempt>");

    const retry = prompts[1]!;
    // The final message is forwarded as clean prose, in the clean-exit
    // variant only.
    expect(retry).toContain("<prior-attempt>");
    expect(retry).toContain(CLEAN_EXIT_INTRO);
    expect(retry).toContain("Prior attempt's final message");
    expect(retry).toContain(
      "spec/loop.md and .claude/rules/spec-plan-build.md",
    );
    expect(retry).not.toContain(GATE_REVERT_INTRO);
    expect(retry).not.toContain(PREEMPT_INTRO);

    // …and the raw NDJSON / cost-usage noise the pre-fix tail forwarded is
    // gone: no event envelopes, no escaped JSON, no cost/usage metadata.
    // Read over the block the dispatcher composed, never the prompt entire:
    // an NDJSON field name is also ordinary text a fence, a queue entry or a
    // task body may carry.
    const block = priorAttemptBlock(retry);
    expect(block).toContain(CLEAN_EXIT_INTRO);
    expect(block).not.toContain('"type":"result"');
    expect(block).not.toContain('"type":"assistant"');
    expect(block).not.toContain('"type":"system"');
    expect(block).not.toContain("tool_use");
    expect(block).not.toContain("total_cost_usd");
    expect(block).not.toContain("cache_read_input_tokens");
    expect(block).not.toContain("duration_ms");
    expect(block).not.toContain('\\"text\\"');
  });

  it("clean-exit under a stream-json agent with no result/assistant event: falls back to the bounded raw transcript, never an empty final message", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    // A stdout that parses as stream-json (every line has a `type` field, so
    // sawStreamJson flips true) but never emits a `result` or `assistant`
    // event — e.g. the process was cut off after the `system`/`init` line.
    // DISPATCHER-FINALAGENTMESSAGE-STREAMJSON-SILENT-EMPTY: pre-fix,
    // finalAgentMessage (now claudeCode.ts's extractFinalMessage) tailBound'd the
    // empty string here, and the retry prompt lost the message entirely.
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const ndjson =
      [
        {
          type: "system",
          subtype: "init",
          session_id: "s1",
          model: "claude",
          tools: ["Read", "Edit"],
        },
      ]
        .map((o) => JSON.stringify(o))
        .join("\n") + "\n";

    const prompts: string[] = [];
    const agent: Agent = {
      name: "bailing-stream-json-no-text-singleton",
      async invoke(inv) {
        prompts.push(inv.prompt);
        return {
          exitCode: 0,
          stdout: ndjson,
          stderr: "",
          finalMessage: extractFinalMessage(ndjson),
        };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const first = await dispatcher.tick();
    expect(first.result?.committed).toBe(false);
    expect(first.noCommit).toBe("clean-exit");

    baton.wake("plan");
    await dispatcher.tick();

    expect(prompts.length).toBe(2);
    const retry = prompts[1]!;
    expect(retry).toContain("<prior-attempt>");
    expect(retry).toContain(CLEAN_EXIT_INTRO);
    expect(retry).toContain("Prior attempt's final message");
    // The raw transcript tail reached the retry prompt…
    expect(retry).toContain('"type":"system"');
    expect(retry).toContain("s1");
    // …instead of the silent-empty placeholder the pre-fix tree produced.
    expect(retry).not.toContain(
      "agent exited cleanly without committing and produced no final message",
    );
  });

  it("platform-preempt: TickOutcome.noCommit==='platform-preempt'; retry prompt marks it not-a-defect with the failure class; first attempt empty", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    // No gates. The agent process fails for non-work reasons — a non-zero
    // exit (137 = SIGKILL / OOM / dispatcher-killed) with no commit.
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "preempted-singleton",
      async invoke(inv) {
        prompts.push(inv.prompt);
        return { exitCode: 137, stdout: "", stderr: "Killed" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const first = await dispatcher.tick();
    expect(first.result?.committed).toBe(false);
    expect(first.noCommit).toBe("platform-preempt");

    baton.wake("plan");
    await dispatcher.tick();

    expect(prompts.length).toBe(2);
    expect(prompts[0]).not.toContain("<prior-attempt>");
    // Distinct platform-preempt variant: explicitly NOT a defect, with the
    // non-work failure class forwarded.
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain(PREEMPT_INTRO);
    expect(prompts[1]).toContain("NOT a");
    expect(prompts[1]).toContain("Failure class");
    expect(prompts[1]).toContain("exited with code 137");
    // …and ONLY that variant.
    expect(prompts[1]).not.toContain(GATE_REVERT_INTRO);
    expect(prompts[1]).not.toContain(CLEAN_EXIT_INTRO);
  });

  it("render-refused: an unresolved inline-exec span aborts the render — the agent is never invoked, and the mode is distinguishable from clean-exit", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const promptPath = join(fx.configDir, "prompt.md");
    await writeFile(
      promptPath,
      "digest: !`echo boom-detail 1>&2; exit 3`\n",
      "utf8",
    );

    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "must-not-run-while-render-fails",
      async invoke(inv) {
        prompts.push(inv.prompt);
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

    const first = await dispatcher.tick();

    // No agent invocation at all — the render never got far enough to hand
    // the agent a prompt.
    expect(prompts.length).toBe(0);
    expect(first.result?.committed).toBe(false);
    expect(first.noCommit).toBe("render-refused");
    expect(first.noCommit).not.toBe("clean-exit");
    expect(first.verdict?.committed).toBe(false);
    expect(first.verdict?.noCommit).toBe("render-refused");
    expect(first.verdict?.gateResults).toEqual([]);
    expect(first.verdict?.shippedTags).toEqual([]);
    expect(first.verdict?.mergeOutcomes).toEqual([]);

    // Fix the span so the second tick's render succeeds — only then can the
    // agent actually be invoked, and its prompt inspected for the retry's
    // <prior-attempt> block.
    await writeFile(promptPath, "digest: fixed\n", "utf8");
    baton.wake("plan");
    await dispatcher.tick();

    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain("<prior-attempt>");
    expect(prompts[0]).toContain(RENDER_REFUSED_INTRO);
    expect(prompts[0]).toContain("echo boom-detail 1>&2; exit 3");
    expect(prompts[0]).toContain("boom-detail");
    // …and ONLY that variant.
    expect(prompts[0]).not.toContain(GATE_REVERT_INTRO);
    expect(prompts[0]).not.toContain(CLEAN_EXIT_INTRO);
    expect(prompts[0]).not.toContain(PREEMPT_INTRO);
  });

  // ---------- the abort seam: the real mint through the real classifier ----------

  /**
   * One real singleton tick whose agent invocation rejects with `rejection`,
   * reported as the tick saw it. Both arms of `invokeAgent`'s catch
   * (`src/tickAttempt.ts`) run this same leg and differ only in the shape
   * handed in, so the shared steps are spelled once
   * (`.claude/rules/engineering.md`, *A module is one job*).
   *
   * `platformFailures` is the surface, not the log line: the class reaches a
   * supervisor by riding out with the mode, and it is what one tick's preempt
   * is compared against the next's by (`PlatformFailure`,
   * `src/tickVerdict.ts`).
   */
  async function preemptFrom(rejection: unknown) {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    // Rejects on purpose, so it stays outside `runAgentBody` — that wrapper
    // exists for a wait a body blew, not for a case whose subject is the
    // throw (tests/helpers/dispatcherFixture.ts).
    const agent: Agent = {
      name: "rejecting-singleton",
      invoke: () => Promise.reject(rejection),
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });
    const outcome = await dispatcher.tick();
    expect(
      outcome.result?.committed,
      "the invocation rejected, so the tick committed nothing",
    ).toBe(false);
    return {
      noCommit: outcome.noCommit,
      platformFailures: outcome.result?.platformFailures ?? [],
    };
  }

  /**
   * The mint's real product with one of the classifier's two keys removed, so
   * a case reaches one arm of `invokeAgent`'s disjunction
   * (`src/tickAttempt.ts`) with the other arm's key unsatisfied, and deleting
   * that arm reds the case. Removing a key is hand-authored, which this is the
   * sanctioned place for: no mint in `src/claudeCode.ts` settles with a
   * one-key rejection (`.claude/rules/engineering.md`, *A seam gate reads what
   * the real writer wrote*: shape inputs stay hand-authored). The key the case
   * does keep is never spelled — it is whatever `abortError` wrote, so a
   * rename on the mint's side arrives at the reader as a key it no longer
   * finds.
   *
   * `delete` rather than assignment, because both keys are own properties the
   * mint writes: `code` goes absent, and `name` falls back through
   * `Error.prototype`'s, which is no abort name.
   */
  function mintedAbortWithout(key: "name" | "code"): Error {
    const minted = abortError(AbortSignal.abort().reason) as Error &
      Partial<Record<"name" | "code", string>>;
    expect(
      Object.hasOwn(minted, key),
      `the mint wrote its own \`${key}\` for this case to remove`,
    ).toBe(true);
    delete minted[key];
    return minted;
  }

  it("the abort an agent invocation rejects with classifies as the platform-preempt abort class a tick reports", async () => {
    // The real mint's whole product over the reason a real aborted signal
    // carries — the rejection `claudeCode`'s spawn settles with when the
    // signal fired before the process started. Both of the classifier's keys
    // are satisfied here, so this case holds the mint and the reader agree at
    // all; which key each arm reads is held one arm at a time by the two
    // cases below.
    const { noCommit, platformFailures } = await preemptFrom(
      abortError(AbortSignal.abort().reason),
    );

    expect(noCommit).toBe("platform-preempt");
    expect(
      platformFailures,
      "the tick reported one preempt for the class to be read off",
    ).toHaveLength(1);
    expect(platformFailures[0]!.message).toBe(
      "agent process aborted (per-tick timeout or dispatcher signal)",
    );
  });

  it("an abort that tore a live process down carries that process's ending into the preempt record", async () => {
    // The mint's real product again, this time from the leg that has an
    // ending to pass: `claudeCode` settles the abort inside the child's own
    // 'close', so the kill's signal is in hand exactly where the rejection is
    // built, and the classifier reads it off the same guarded shape as the
    // two keys above (`spec/loop.md`, *The no-commit taxonomy*).
    const { noCommit, platformFailures } = await preemptFrom(
      abortError(AbortSignal.abort().reason, {
        exitCode: null,
        signal: "SIGTERM",
      }),
    );

    expect(noCommit).toBe("platform-preempt");
    expect(
      platformFailures,
      "the tick reported one preempt for the ending to be read off",
    ).toHaveLength(1);
    expect(platformFailures[0]!.ending).toEqual({
      exitCode: null,
      signal: "SIGTERM",
    });

    // And an abort with no process behind it leaves the ending unstated
    // rather than filled — the arm the record's absent `ending` is for.
    const preSpawn = await preemptFrom(abortError(AbortSignal.abort().reason));
    expect(preSpawn.platformFailures[0]!.ending).toBeUndefined();
  });

  /**
   * One tick whose abort carries `ending` as its foreign key, read off both
   * surfaces the ending is owed to: `platformFailures` this tick, and the
   * prior-attempt record the retry's own prompt reads next tick. A leg that
   * refused on one and filled the other would still hand a retry the blank.
   *
   * Through the real mint, so the key's spelling stays `abortError`'s
   * (`src/claudeCode.ts`) rather than re-spelled beside the reader — and the
   * value is asserted on the rejection before the tick runs, so a case whose
   * subject never reached `readAgentEnding` (`src/Agent.ts`) cannot read as a
   * refusal it earned.
   */
  async function preemptEndingFrom(ending: AgentEnding): Promise<{
    reported: AgentEnding | undefined;
    persisted: PlatformPreemptAttempt["ending"];
  }> {
    const rejection = abortError(AbortSignal.abort().reason, ending) as Error & {
      ending?: unknown;
    };
    expect(
      rejection.ending,
      "the mint carried this ending to the reader, so the refusal under test is the reader's",
    ).toEqual(ending);

    const { noCommit, platformFailures } = await preemptFrom(rejection);
    expect(noCommit).toBe("platform-preempt");
    expect(
      platformFailures,
      "the tick reported one preempt for the ending to be read off",
    ).toHaveLength(1);

    const record = JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
        "utf8",
      ),
    ) as PriorAttempt;
    expect(record.mode).toBe("platform-preempt");
    return {
      reported: platformFailures[0]!.ending,
      persisted: (record as PlatformPreemptAttempt).ending,
    };
  }

  /** Both surfaces state no ending, for an `ending` key that states none. */
  async function endingRefused(ending: AgentEnding): Promise<void> {
    const { reported, persisted } = await preemptEndingFrom(ending);
    expect(reported, "the key states no ending, so this tick reports none").toBeUndefined();
    expect(persisted, "…and the retry's own record states none either").toBeUndefined();
  }

  it("an abort whose ending names no signal records no ending rather than a blank one", async () => {
    // `{ exitCode: null, signal: "" }` satisfies the signal arm's `string`
    // and states nothing: admitted, it renders as `was killed by signal .`
    // into the retry's prior-attempt block, a blank standing in for the one
    // fact that block exists to carry.
    await endingRefused({ exitCode: null, signal: "" });
  });

  it("an abort whose ending carries a code that is not an integer records no ending", async () => {
    // `NaN` is a `number`, and no exit ever produced it — nor does it survive
    // the record's own JSON, which writes it as the `null` the other arm
    // means. `1.5` is the same arm, renderable as a code a reader would go
    // looking for.
    await endingRefused({ exitCode: NaN });
    await endingRefused({ exitCode: 1.5 });

    // Not a refusal of the whole arm: an integer code still states an ending,
    // on both surfaces.
    const stated = await preemptEndingFrom({ exitCode: 0 });
    expect(stated.reported).toEqual({ exitCode: 0 });
    expect(stated.persisted).toEqual({ exitCode: 0 });
  });

  it("the abort class holds when the mint's product reaches the classifier carrying only its name key", async () => {
    const rejection = mintedAbortWithout("code") as Error & { code?: string };
    expect(
      rejection.code,
      "only the name arm is satisfied, so the code arm cannot carry this case",
    ).toBeUndefined();

    const { noCommit, platformFailures } = await preemptFrom(rejection);

    expect(noCommit).toBe("platform-preempt");
    expect(
      platformFailures,
      "the tick reported one preempt for the class to be read off",
    ).toHaveLength(1);
    expect(platformFailures[0]!.message).toBe(
      "agent process aborted (per-tick timeout or dispatcher signal)",
    );
  });

  it("the abort class holds when the mint's product reaches the classifier carrying only its code key", async () => {
    const rejection = mintedAbortWithout("name");
    expect(
      rejection.name,
      "only the code arm is satisfied, so the name arm cannot carry this case",
    ).toBe(Error.prototype.name);

    const { noCommit, platformFailures } = await preemptFrom(rejection);

    expect(noCommit).toBe("platform-preempt");
    expect(
      platformFailures,
      "the tick reported one preempt for the class to be read off",
    ).toHaveLength(1);
    expect(platformFailures[0]!.message).toBe(
      "agent process aborted (per-tick timeout or dispatcher signal)",
    );
  });

  it("an agent rejection carrying no abort shape classifies as the pre-exit error class naming its own message", async () => {
    // The other arm, so the case above is not green over a classifier that
    // answers "aborted" to everything: a hand-authored rejection is right
    // here, because no mint in `src/claudeCode.ts` produces a non-abort
    // one (`.claude/rules/engineering.md`, *A seam gate reads what the real
    // writer wrote*: refusal and shape inputs stay hand-authored).
    const { noCommit, platformFailures } = await preemptFrom(
      new Error("spawn claude ENOENT"),
    );

    expect(noCommit).toBe("platform-preempt");
    expect(
      platformFailures,
      "the tick reported one preempt for the class to be read off",
    ).toHaveLength(1);
    expect(platformFailures[0]!.message).toBe(
      "agent process error before exit: spawn claude ENOENT",
    );
  });

  // `Agent.invoke` is chain code, so the value it rejects with is an
  // adapter's and not an `Error` the engine minted. Hand-authored on
  // purpose: no mint in `src/claudeCode.ts` settles with a non-`Error`
  // rejection, and a shape input is where hand-authoring is sanctioned
  // (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
  // wrote*).
  it("an agent adapter rejecting with a string classifies as the pre-exit error class naming the thrown text", async () => {
    const { noCommit, platformFailures } = await preemptFrom(
      "claude: command not found",
    );

    expect(noCommit).toBe("platform-preempt");
    expect(
      platformFailures,
      "the tick reported one preempt for the class to be read off",
    ).toHaveLength(1);
    // The thrown text itself, not the `undefined` a cast to `Error` reads off
    // a string's absent `message` — which also collapsed every distinct
    // string rejection onto one failure signature.
    expect(platformFailures[0]!.message).toBe(
      "agent process error before exit: claude: command not found",
    );
  });

  it("an agent adapter rejecting with null classifies as a platform preempt instead of raising inside the classifier", async () => {
    // The key read is guarded, so the classifier accounts for the rejection
    // rather than raising a `TypeError` out of the `catch` that exists to
    // account for it — which escaped `runAttempt` and `Dispatcher.tick`
    // entirely.
    const { noCommit, platformFailures } = await preemptFrom(null);

    expect(noCommit).toBe("platform-preempt");
    expect(
      platformFailures,
      "the tick reported one preempt for the class to be read off",
    ).toHaveLength(1);
    expect(platformFailures[0]!.message).toBe(
      "agent process error before exit: null",
    );
  });
});

// ---------- a preempt records how the agent process ended ----------

/**
 * `spec/loop.md`, *The no-commit taxonomy*: a preempt records the agent
 * process's own ending — its exit code, or on posix the signal that ended it
 * — never a placeholder in their place, and the engine reports each preempt's
 * ending rather than merging several into one cause.
 *
 * Read off `platformFailures` and the prior-attempt record together: the first
 * is the surface a `handoff` reads this tick, the second is what the retry's
 * own prompt reads next tick, and a leg that filled one and not the other
 * would leave the ending reported in exactly one of the two places it is owed.
 */
describe("Dispatcher — a preempt records the agent process's own ending (A-PREEMPT-RECORDS-HOW-THE-AGENT-PROCESS-ENDED)", () => {
  /** One singleton tick whose agent ends with `ending`, as the tick reported it. */
  async function preemptEndedBy(ending: AgentEnding) {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const agent: Agent = {
      name: "ends-as-told",
      invoke: () => Promise.resolve({ ...ending, stdout: "", stderr: "" }),
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });
    const outcome = await dispatcher.tick();
    expect(outcome.noCommit, outcome.summary).toBe("platform-preempt");
    const record = JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
        "utf8",
      ),
    ) as PriorAttempt;
    expect(record.mode).toBe("platform-preempt");
    return {
      reported: outcome.result?.platformFailures ?? [],
      record,
    };
  }

  it("a preempt records the agent process's exit code", async () => {
    const { reported, record } = await preemptEndedBy({ exitCode: 137 });

    expect(
      reported,
      "the tick reported one preempt for its ending to be read off",
    ).toHaveLength(1);
    expect(reported[0]!.ending).toEqual({ exitCode: 137 });
    expect(record).toMatchObject({ ending: { exitCode: 137 } });
  });

  it("a preempt records the signal that ended the agent process", async () => {
    // The leg that used to substitute `-1`: a signal kill carries a null code
    // and the signal's own name, and both the reported record and the retry's
    // record name the signal rather than a code the host never produced.
    const { reported, record } = await preemptEndedBy({
      exitCode: null,
      signal: "SIGKILL",
    });

    expect(
      reported,
      "the tick reported one preempt for its ending to be read off",
    ).toHaveLength(1);
    expect(reported[0]!.ending).toEqual({ exitCode: null, signal: "SIGKILL" });
    expect(reported[0]!.message).toContain("SIGKILL");
    expect(reported[0]!.message).not.toContain("-1");
    expect(record).toMatchObject({
      ending: { exitCode: null, signal: "SIGKILL" },
    });
  });

  it("two preempts in one wave each record their own ending rather than one shared cause", async () => {
    await writePending(fx.repo, [
      makeEntry("ENDS-BY-CODE", ["src/a.ts"]),
      makeEntry("ENDS-BY-SIGNAL", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const endings: Record<string, AgentEnding> = {
      "ends-by-code": { exitCode: 2 },
      "ends-by-signal": { exitCode: null, signal: "SIGTERM" },
    };
    const agent: Agent = {
      name: "two-endings-fanout",
      async invoke(inv) {
        const ending = endings[basename(inv.cwd)];
        if (!ending) {
          throw new Error(`no ending registered for slug '${basename(inv.cwd)}'`);
        }
        return { ...ending, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            writablePaths: ["src/**"],
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 2,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.failed, outcome.summary).toBeUndefined();
    expect(outcome.noCommit).toBe("platform-preempt");

    // Two records, not one: the wave folds a single representative *mode*,
    // and the endings behind it stay apart.
    const reported = outcome.result?.platformFailures ?? [];
    expect(
      reported,
      "both entries preempted, so the wave has two endings to report",
    ).toHaveLength(2);
    expect(reported.map((f) => f.ending)).toEqual(
      expect.arrayContaining([
        { exitCode: 2 },
        { exitCode: null, signal: "SIGTERM" },
      ]),
    );
    // …and distinct causes, so neither entry's wall reads as the other's.
    expect(new Set(reported.map((f) => f.signature)).size).toBe(2);

    // The same split on disk, where each entry's own retry reads it.
    const flumeDir = join(fx.repo, ".flume");
    const perEntry = await Promise.all(
      ["ENDS-BY-CODE", "ENDS-BY-SIGNAL"].map(
        async (tag) =>
          JSON.parse(
            await readFile(priorAttemptPath(flumeDir, entryRef(tag)), "utf8"),
          ) as PriorAttempt,
      ),
    );
    expect(perEntry.map((r) => (r as PlatformPreemptAttempt).ending)).toEqual([
      { exitCode: 2 },
      { exitCode: null, signal: "SIGTERM" },
    ]);
  });
});

// ---------- fanout wave-level noCommit precedence (mixed causes) ----------

// `waveNoCommitCause` (`src/waveMerge.ts`): when a fanout wave ships nothing,
// the single wave-level `noCommit` label is picked from the set of per-entry
// causes by precedence gate-revert > render-refused > platform-preempt >
// clean-exit.
// Every other test above drives one mode per wave in isolation, so a swapped or
// dropped precedence branch is invisible to the suite
// (.claude/rules/engineering.md "A green verdict is proven non-vacuous"). These
// tests build waves whose entries fail via ≥2 distinct causes at once and pin
// the label at each boundary of the chain.
//
// `CMD` drives the shared prompt's inline-exec span per entry (rendered
// before the agent is invoked): every tag except RENDER-FOUR resolves to a
// no-op; RENDER-FOUR resolves to a command that fails, aborting only that
// entry's render.
function mixedCausePromptArgs(ctx: TickContext): Record<string, string> {
  return {
    CMD: ctx.assignedEntry?.tag === "RENDER-FOUR" ? "echo boom-detail 1>&2; exit 3" : "exit 0",
  };
}

// A fanout agent whose behavior is keyed by slug, producing gate-revert
// (commits, then the always-failing gate reverts it), platform-preempt
// (non-zero exit), and clean-exit (clean exit, no commit). RENDER-FOUR
// never reaches the agent — its render aborts first — so no case is
// registered for it; an accidental invocation throws.
const mixedCauseAgent: Agent = {
  name: "mixed-cause-fanout",
  async invoke(inv) {
    const slug = basename(inv.cwd);
    switch (slug) {
      case "gate-one":
        await writeAndCommit(inv.cwd, "src/a.ts", "x\n", "build(GATE-ONE): attempt");
        return { exitCode: 0, stdout: "", stderr: "" };
      case "preempt-two":
        return { exitCode: 137, stdout: "", stderr: "Killed" };
      case "bail-three":
        return { exitCode: 0, stdout: "bailing, nothing to commit\n", stderr: "" };
      default:
        throw new Error(`mixedCauseAgent: unexpected invocation for slug '${slug}'`);
    }
  },
};

const alwaysRevert: Gate = {
  name: "always-revert",
  when: "afterCommit",
  async run() {
    return { ok: false, message: "gate said no", details: "MIXED-CAUSE-REVERT" };
  },
};

describe("Dispatcher fanout — wave-level noCommit precedence across mixed per-entry causes (DISPATCHER-WAVE-NOCOMMIT-PRECEDENCE-TEST)", () => {
  it("gate-revert + render-refused + platform-preempt + clean-exit in one wave → wave-level noCommit is gate-revert (top precedence)", async () => {
    await writePending(fx.repo, [
      makeEntry("GATE-ONE", ["src/a.ts"]),
      makeEntry("RENDER-FOUR", ["src/d.ts"]),
      makeEntry("PREEMPT-TWO", ["src/b.ts"]),
      makeEntry("BAIL-THREE", ["src/c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    await writeFile(join(fx.configDir, "prompt.md"), "digest: !`{{CMD}}`\n", "utf8");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [alwaysRevert],
      promptArgs: mixedCausePromptArgs,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const warnings: string[] = [];
    const log: Logger = { info: () => {}, warn: (l) => warnings.push(l), error: () => {} };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: mixedCauseAgent,
      log,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // A wave that walled returns no `result`, and the assertions below would
    // red on `undefined` with nothing said: name the wall first.
    expect(outcome.failed, outcome.summary).toBeUndefined();

    // Non-vacuity: all four distinct causes actually fired this wave, not
    // just the winning one — otherwise "gate-revert wins" would be true
    // vacuously of a wave that only ever produced gate-revert.
    expect(warnings.some((w) => w.includes("GATE-ONE") && w.includes("commit reverted"))).toBe(true);
    expect(warnings.some((w) => w.includes("RENDER-FOUR") && w.includes("render-refused"))).toBe(true);
    expect(warnings.some((w) => w.includes("PREEMPT-TWO") && w.includes("platform-preempt"))).toBe(true);
    expect(warnings.some((w) => w.includes("BAIL-THREE") && w.includes("clean-exit"))).toBe(true);

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(outcome.noCommit).toBe("gate-revert");
    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    expect(readPendingFromDisk(fx.repo)).toHaveLength(4);
  });

  it("render-refused + platform-preempt + clean-exit, no gate-revert → wave-level noCommit is render-refused", async () => {
    await writePending(fx.repo, [
      makeEntry("RENDER-FOUR", ["src/d.ts"]),
      makeEntry("PREEMPT-TWO", ["src/b.ts"]),
      makeEntry("BAIL-THREE", ["src/c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    await writeFile(join(fx.configDir, "prompt.md"), "digest: !`{{CMD}}`\n", "utf8");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      promptArgs: mixedCausePromptArgs,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const warnings: string[] = [];
    const log: Logger = { info: () => {}, warn: (l) => warnings.push(l), error: () => {} };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: mixedCauseAgent,
      log,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // A wave that walled returns no `result`, and the assertions below would
    // red on `undefined` with nothing said: name the wall first.
    expect(outcome.failed, outcome.summary).toBeUndefined();

    expect(warnings.some((w) => w.includes("RENDER-FOUR") && w.includes("render-refused"))).toBe(true);
    expect(warnings.some((w) => w.includes("PREEMPT-TWO") && w.includes("platform-preempt"))).toBe(true);
    expect(warnings.some((w) => w.includes("BAIL-THREE") && w.includes("clean-exit"))).toBe(true);

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.noCommit).toBe("render-refused");
    expect(outcome.verdict?.noCommit).toBe("render-refused");
    expect(readPendingFromDisk(fx.repo)).toHaveLength(3);
  });

  it("platform-preempt + clean-exit, no gate-revert/render-refused → wave-level noCommit is platform-preempt", async () => {
    await writePending(fx.repo, [
      makeEntry("PREEMPT-TWO", ["src/b.ts"]),
      makeEntry("BAIL-THREE", ["src/c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const warnings: string[] = [];
    const log: Logger = { info: () => {}, warn: (l) => warnings.push(l), error: () => {} };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: mixedCauseAgent,
      log,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // A wave that walled returns no `result`, and the assertions below would
    // red on `undefined` with nothing said: name the wall first.
    expect(outcome.failed, outcome.summary).toBeUndefined();

    expect(warnings.some((w) => w.includes("PREEMPT-TWO") && w.includes("platform-preempt"))).toBe(true);
    expect(warnings.some((w) => w.includes("BAIL-THREE") && w.includes("clean-exit"))).toBe(true);

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.noCommit).toBe("platform-preempt");
    expect(outcome.verdict?.noCommit).toBe("platform-preempt");
    expect(readPendingFromDisk(fx.repo)).toHaveLength(2);
  });
});

describe("Dispatcher — tip verify: commit only onto the tick's starting tip", () => {
  it("singleton: an agent invocation that makes two commits ships the whole span as one completion — ancestry holds, no full-span soft-reset (LOOP-TIPVERIFY-PERENTRY-ANCESTRY)", async () => {
    // spec/worktrees.md "Singleton runs in a worktree": the agent now commits
    // on this tick's own private worktree branch, exactly like a fanout
    // entry — the ancestry check (ex `checkTipMovedPerEntry`) replaces the
    // retired parent-equality leg, so an agent that commits, keeps working,
    // and commits again has produced a completed multi-commit tick, not
    // interference. Both commits cherry-pick onto trunk as one span.
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(
        cwd,
        "src/step-one.ts",
        "one\n",
        "plan: step one",
      );
      await writeAndCommit(cwd, "src/step-two.ts", "two\n", "plan: step two");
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
    expect(outcome.tipMoved).toBeUndefined();
    expect(outcome.noCommit).toBeUndefined();
    expect(outcome.verdict?.tipMoved).toBeUndefined();

    // Both commits landed on trunk, cherry-picked in order beneath the
    // cherry-picked tip `outcome.result.commitSha` names.
    expect(existsSync(join(fx.repo, "src", "step-one.ts"))).toBe(true);
    expect(existsSync(join(fx.repo, "src", "step-two.ts"))).toBe(true);
    const { stdout: log } = await exec(
      "git",
      ["log", "--format=%s", "-n", "2"],
      { cwd: fx.repo },
    );
    expect(log.trim().split("\n")).toEqual(["plan: step two", "plan: step one"]);
  });

  it("singleton: a worktree branch rewritten out from under the agent (base is no longer an ancestor of HEAD) refuses, names both shas, and never touches trunk", async () => {
    // Mirrors the fanout per-entry ancestry-violation shape: the worktree
    // branch is rewritten onto an orphan history and built on — the
    // recorded base is no longer an ancestor of the observed HEAD. Unlike
    // the retired singleton-on-trunk leg, trunk itself is never touched:
    // the whole check and its soft-reset happen inside the private worktree
    // branch, which teardown then discards regardless.
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let recordedBase = "";
    let observedHead = "";
    const agent = singleAgent(async (cwd) => {
      recordedBase = await head(cwd);
      await exec("git", ["checkout", "--orphan", "rewritten"], { cwd });
      await exec("git", ["reset", "--hard"], { cwd });
      await writeAndCommit(cwd, "src/plan-output.ts", "agent-work\n", "plan: derive");
      observedHead = await head(cwd);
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
    expect(outcome.tipMoved).toBe(true);
    expect(outcome.noCommit).toBeUndefined();
    expect(outcome.summary).toContain("tip-moved");

    // Trunk never moved — the whole check ran on the private worktree
    // branch, which the tick tears down regardless of outcome.
    expect(await head(fx.repo)).toBe(preHead);
    expect(recordedBase).toBe(preHead);

    // Both shas named — the recorded base and the observed HEAD, never the
    // HEAD's parent alone (which would read the agent's own top commit as
    // the intruder, or not exist at all on an orphan branch).
    const record = await readFile(
      join(fx.repo, ".flume", "prior-attempts", "phase", "plan.json"),
      "utf8",
    );
    const parsed = JSON.parse(record);
    expect(parsed.mode).toBe("tip-moved");
    expect(parsed.expectedTip).toBe(recordedBase);
    expect(parsed.observedTip).toBe(observedHead);
  });

  it("singleton: an unmoved tip commits exactly as before — no tip-moved fact", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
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

    expect(outcome.result?.committed).toBe(true);
    expect(outcome.tipMoved).toBeUndefined();
    expect(outcome.verdict?.tipMoved).toBeUndefined();
  });

  it("singleton: the retry's prompt carries the tip-moved prior-attempt block, and only that variant — the retry against the new tip then commits clean", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    let firstAttempt = true;
    const agent: Agent = {
      name: "recording-singleton",
      async invoke(inv) {
        prompts.push(inv.prompt);
        if (firstAttempt) {
          firstAttempt = false;
          // Rewrite the worktree branch out from under itself — an ancestry
          // violation, the only way this leg now refuses (spec/worktrees.md
          // "Singleton runs in a worktree").
          await exec("git", ["checkout", "--orphan", "rewritten"], {
            cwd: inv.cwd,
          });
          await exec("git", ["reset", "--hard"], { cwd: inv.cwd });
        }
        await writeAndCommit(inv.cwd, "src/plan-output.ts", "x\n", "plan: attempt");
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

    const first = await dispatcher.tick();
    expect(first.tipMoved).toBe(true);

    baton.wake("plan");
    const second = await dispatcher.tick();
    expect(second.result?.committed).toBe(true);
    expect(second.tipMoved).toBeUndefined();

    expect(prompts.length).toBe(2);
    expect(prompts[0]).not.toContain("<prior-attempt>");
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain(TIP_MOVED_INTRO);
    // …and ONLY that variant.
    expect(prompts[1]).not.toContain(GATE_REVERT_INTRO);
    expect(prompts[1]).not.toContain(CLEAN_EXIT_INTRO);
    expect(prompts[1]).not.toContain(PREEMPT_INTRO);
  });

  it("fanout: an entry's worktree commit stacks two commits, both descending from the recorded base — ancestry holds, whole span ships (LOOP-TIPVERIFY-PERENTRY-ANCESTRY)", async () => {
    // Pre-fix bug (field report, inbox 2026-08-05): the per-entry leg used
    // to apply the singleton's parent-equality check to this private
    // worktree branch, which misread an agent that commits, keeps working,
    // and commits again as an interloper's own commit — soft-resetting a
    // completed entry and letting teardown destroy all trace. Ancestry
    // (spec/loop.md "Tip verify — one writer per branch, absorption at the
    // merge", per-entry leg) reads this correctly: the recorded base is
    // still an ancestor of the observed HEAD, so the whole two-commit span
    // is a completed entry, not interference.
    await writePending(fx.repo, [makeEntry("TEST-A", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "test-a": async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/interloper.ts",
          "external\n",
          "external: concurrent commit",
        );
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(TEST-A): ship");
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

    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags).toEqual(["TEST-A"]);
    expect(outcome.tipMoved).toBeUndefined();
    expect(outcome.verdict?.tipMoved).toBeUndefined();
    expect(outcome.verdict?.noCommit).toBeUndefined();
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        entryTag: "TEST-A",
        outcome: "merged",
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
    ]);

    // Entry shipped — gone from pending.json, both commits landed on trunk,
    // both files present (gates ran over the whole span's footprint, and
    // cherry-pick carried both commits, in order).
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    expect(existsSync(join(fx.repo, "src", "interloper.ts"))).toBe(true);
    expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(true);
    expect(await readFile(join(fx.repo, "src", "a.ts"), "utf8")).toBe(
      "from-A\n",
    );
    // The newest commit is the wave's own pending-ledger update; the two
    // commits beneath it are the entry's whole span, cherry-picked in order.
    const { stdout: log } = await exec(
      "git",
      ["log", "--format=%s", "-n", "3"],
      { cwd: fx.repo },
    );
    expect(log.trim().split("\n").slice(1)).toEqual([
      "build(TEST-A): ship",
      "external: concurrent commit",
    ]);
  });

  it("fanout: an entry's worktree commit is rewritten out from under the agent (base is no longer an ancestor of HEAD) — refuses, naming both shas, and a fanout wave whose entry fails the per-entry tip verify records exactly one mergeOutcomes entry for that tag (LOOP-TIPVERIFY-PERENTRY-ANCESTRY)", async () => {
    await writePending(fx.repo, [makeEntry("TEST-A", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let recordedBase = "";
    let observedHead = "";
    const agent = fanoutAgent({
      "test-a": async (cwd) => {
        recordedBase = await head(cwd);
        // The worktree branch is hard-reset to an unrelated commit and then
        // built on — the recorded base is no longer an ancestor of the
        // observed HEAD, unlike the "stacks two commits" case above where
        // the base stays reachable throughout.
        await exec("git", ["checkout", "--orphan", "rewritten"], { cwd });
        await exec("git", ["reset", "--hard"], { cwd });
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(TEST-A): ship");
        observedHead = await head(cwd);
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

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(outcome.tipMoved).toBe(true);
    expect(outcome.verdict?.tipMoved).toBe(true);
    expect(outcome.verdict?.noCommit).toBeUndefined();
    // The dropped-work fact, distinguishable from a parked/no-op entry —
    // never silence a partial ship summary papers over. headSha is the
    // observed HEAD the ancestry check rejected — the dangling commit a
    // human could still recover before gc.
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        entryTag: "TEST-A",
        outcome: "dropped-work",
        baseSha: recordedBase,
        headSha: observedHead,
      },
    ]);

    // One record for this tag, and the per-entry surface reads it. The
    // `dropped-work` push does not `continue`, so it falls through into the
    // `afterCommit-reverted` push guarded on `footprint` — single-valued
    // only because the tip-moved return carries none. `mergeOutcome`
    // resolves by `find`, so a second record would have it report the first
    // of two while the verdict carried both.
    const forTag = (outcome.verdict?.mergeOutcomes ?? []).filter(
      (m) => m.entryTag === "TEST-A",
    );
    expect(forTag.length).toBe(1);
    const entry = outcome.result?.entries?.find((e) => e.tag === "TEST-A");
    expect(entry).toBeDefined();
    expect(entry?.mergeOutcome).toBe("dropped-work");

    // Both shas named — the recorded base and the observed HEAD, never the
    // HEAD's parent alone (which would read the agent's own top commit as
    // the intruder).
    const record = await readFile(
      join(fx.repo, ".flume", "prior-attempts", "entry", "test-a.json"),
      "utf8",
    );
    const parsed = JSON.parse(record);
    expect(parsed.mode).toBe("tip-moved");
    expect(parsed.expectedTip).toBe(recordedBase);
    expect(parsed.observedTip).toBe(observedHead);

    // Entry stays pending, byte-identical — nothing shipped or cherry-picked.
    expect(readPendingFromDisk(fx.repo)).toEqual([
      makeEntry("TEST-A", ["src/a.ts"]),
    ]);
  });

  it("fanout: a foreign non-engine commit lands on trunk mid-wave — the cherry-pick absorbs it instead of refusing tipMoved", async () => {
    // spec/loop.md "Tip verify — one writer per branch, absorption at the
    // merge", "Harness-driven commits carry no expected-tip bookkeeping":
    // no live claim on the ref means whatever moved trunk was not an
    // engine, so the wave cherry-picks onto whatever tip is current instead
    // of refusing on sha mismatch.
    await writePending(fx.repo, [makeEntry("TEST-A", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "test-a": async (cwd) => {
        // A concurrent actor commits directly to trunk while this entry's
        // agent is still running in its own worktree — the wave only
        // discovers it once cherry-picking starts, after every agent this
        // wave has already finished.
        await writeAndCommit(
          fx.repo,
          "src/interloper.ts",
          "external\n",
          "external: concurrent commit",
        );
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(TEST-A): ship");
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

    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags).toEqual(["TEST-A"]);
    expect(outcome.tipMoved).toBeUndefined();
    expect(outcome.verdict?.tipMoved).toBeUndefined();
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        entryTag: "TEST-A",
        outcome: "merged",
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
    ]);

    // Both the interloper's commit and the entry's cherry-picked commit
    // land — the foreign commit sits under the entry's, exactly as if it
    // had landed between ticks.
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    expect(await readFile(join(fx.repo, "src/interloper.ts"), "utf8")).toBe(
      "external\n",
    );
    expect(await readFile(join(fx.repo, "src/a.ts"), "utf8")).toBe(
      "from-A\n",
    );
  });

  it("fanout: a foreign non-engine commit lands before the wave's own pending-ledger commit — commitPendingUpdate recommits the footprint on whatever tip is current", async () => {
    await writePending(fx.repo, [makeEntry("TEST-A", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const failingGate: Gate = {
      name: "always-fail",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "boom" };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [failingGate],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "test-a": async (cwd) => {
        // The entry's own afterCommit gate always fails, so this wave's
        // only trunk-touching action is the trailing footprint-only
        // pending-ledger commit — exactly where a concurrent actor's commit,
        // landed here while the agent still runs in its own worktree, used
        // to be silently overwritten under sha-equality refusal.
        await writeAndCommit(
          fx.repo,
          "src/interloper.ts",
          "external\n",
          "external: concurrent commit",
        );
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(TEST-A): attempt");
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

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.tipMoved).toBeUndefined();
    expect(outcome.verdict?.tipMoved).toBeUndefined();
    // The entry's own afterCommit gate-revert is unaffected.
    expect(outcome.noCommit).toBe("gate-revert");

    // The footprint lands on pending.json anyway — commitPendingUpdate
    // recommitted on top of the interloper's commit rather than refusing.
    const onDisk = readPendingFromDisk(fx.repo);
    expect(onDisk).toEqual([
      { ...makeEntry("TEST-A", ["src/a.ts"]), observedFiles: ["src/a.ts"] },
    ]);
    expect(await readFile(join(fx.repo, "src/interloper.ts"), "utf8")).toBe(
      "external\n",
    );
  });

  describe("a live foreign tip claim still refuses (spec/loop.md 'Tip verify')", () => {
    async function claimPathFor(repo: string): Promise<string> {
      const ref = await git.currentRefPath(repo);
      if (ref.kind !== "ref") throw new Error("fixture HEAD is not a ref");
      const commonDir = await git.gitCommonDir(repo);
      return git.tipClaimPath(commonDir, ref.path);
    }

    async function plantClaim(repo: string, pid: number): Promise<string> {
      const claimPath = await claimPathFor(repo);
      await mkdir(dirname(claimPath), { recursive: true });
      await writeFile(claimPath, String(pid), "utf8");
      return claimPath;
    }

    it("refuses the cherry-pick, leaving the entry pending", async () => {
      await writePending(fx.repo, [makeEntry("TEST-A", ["src/a.ts"])]);
      new Baton(join(fx.repo, ".flume")).wake("build");
      const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      const agent = fanoutAgent({
        "test-a": async (cwd) => {
          await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(TEST-A): ship");
        },
      });

      // The vitest worker's own pid plays the live concurrent engine's
      // holder — planted before the tick runs, so every entry's
      // pre-cherry-pick check sees it.
      await plantClaim(fx.repo, process.pid);

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
        maxParallel: 4,
      });

      const outcome = await dispatcher.tick();

      expect(outcome.result?.committed).toBe(false);
      expect(outcome.result?.shippedTags).toEqual([]);
      expect(outcome.tipMoved).toBe(true);
      expect(outcome.verdict?.tipMoved).toBe(true);
      expect(outcome.verdict?.mergeOutcomes).toEqual([
        {
          entryTag: "TEST-A",
          outcome: "tip-moved",
          baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
          headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        },
      ]);

      expect(readPendingFromDisk(fx.repo)).toEqual([
        makeEntry("TEST-A", ["src/a.ts"]),
      ]);
      expect(existsSync(join(fx.repo, "src/a.ts"))).toBe(false);
    });

    it("singleton: a live foreign tip claim refuses the cherry-pick and leaves the span on its worktree branch", async () => {
      // The singleton leg's own pick is a harness-driven commit onto the same
      // shared ref the wave's is, so it asks the same question at the same
      // point: two engine instances interleaving picks is the interference no
      // cherry-pick or conflict check catches on its own
      // (`.claude/rules/engineering.md`, *Loud or nothing*). The fanout arm of
      // this refusal is the case above; this is the singleton twin.
      const preHead = await head(fx.repo);
      new Baton(join(fx.repo, ".flume")).wake("plan");
      const phase = makePhase({
        name: "plan",
        concurrency: "singleton",
        gates: [],
      });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      let spanHead = "";
      const agent = singleAgent(async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/plan-output.ts",
          "derived\n",
          "plan: derive",
        );
        spanHead = await head(cwd);
      });

      // The vitest worker's own pid plays the live concurrent engine's
      // holder — planted before the tick runs, so the merge stage's check
      // sees it whenever it reaches the pick.
      await plantClaim(fx.repo, process.pid);

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
      });

      const outcome = await dispatcher.tick();

      // Vacuity: the agent really did leave a committed span on its worktree
      // branch, so the refusal below is the pick's and not an empty tick's.
      expect(spanHead).toMatch(/^[0-9a-f]{40}$/);
      expect(spanHead).not.toBe(preHead);

      expect(outcome.result?.committed).toBe(false);
      expect(outcome.result?.commitSha).toBeUndefined();
      expect(outcome.tipMoved).toBe(true);
      expect(outcome.verdict?.tipMoved).toBe(true);
      // No entry tag: a singleton phase carries none, and the row's two shas
      // bound the span the pick never carried.
      expect(outcome.verdict?.mergeOutcomes).toEqual([
        { outcome: "tip-moved", baseSha: preHead, headSha: spanHead },
      ]);

      // Nothing reached trunk — the tip is where the tick opened and the
      // agent's file never landed.
      expect(await head(fx.repo)).toBe(preHead);
      expect(existsSync(join(fx.repo, "src", "plan-output.ts"))).toBe(false);
      // And the span the row names is still there to carry by hand: teardown
      // deleted the worktree branch, the commit object outlives it.
      await exec("git", ["cat-file", "-e", `${spanHead}^{commit}`], {
        cwd: fx.repo,
      });
    });

    it("refuses only the pending-ledger commit when the claim appears after a clean cherry-pick — shipped work stays shipped", async () => {
      await writePending(fx.repo, [makeEntry("TEST-A", ["src/a.ts"])]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      // Plants the claim from inside an afterMerge gate — the first point
      // after this entry's clean cherry-pick and before commitPendingUpdate's
      // own check, so the entry's commit itself lands untouched and only the
      // trailing ledger rewrite hits the refusal.
      const plantClaimGate: Gate = {
        name: "plant-claim",
        when: "afterMerge",
        async run() {
          await plantClaim(fx.repo, process.pid);
          return { ok: true, message: "ok" };
        },
      };
      const phase = makePhase({
        name: "build",
        concurrency: "fanout",
        gates: [plantClaimGate],
      });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      const agent = fanoutAgent({
        "test-a": async (cwd) => {
          await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(TEST-A): ship");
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

      const claimPath = await claimPathFor(fx.repo);
      try {
        const outcome = await dispatcher.tick();

        expect(outcome.result?.committed).toBe(true);
        expect(outcome.result?.shippedTags).toEqual(["TEST-A"]);
        expect(outcome.tipMoved).toBe(true);
        expect(outcome.verdict?.tipMoved).toBe(true);

        // The entry's own commit landed and stayed — only the ledger rewrite
        // that would have removed it from pending.json refused.
        expect(await readFile(join(fx.repo, "src/a.ts"), "utf8")).toBe(
          "from-A\n",
        );
        expect(readPendingFromDisk(fx.repo)).toEqual([
          makeEntry("TEST-A", ["src/a.ts"]),
        ]);
      } finally {
        await rm(claimPath, { force: true });
      }
    });

    it("liveForeignClaimPid refuses a tip claim whose git common dir is present and is not a directory", async () => {
      // The obstruction is planted structurally — a plain file where a
      // directory belongs — because that is the denial that bites on every
      // host (`.claude/rules/platform-facts.md`, *chmod denies nothing on
      // win32*), and this reader is exercised *only* by an obstructed
      // ancestor (same page, *win32 reports a path through a non-directory
      // as not found*, closing paragraph). It sits at the first rung beneath
      // the common dir rather than at the common dir itself: git validates
      // that root before it answers `rev-parse --git-common-dir` at all — a
      // non-directory there, however reached, is `fatal: not a git
      // repository` — so the reachable head of this descent is the `flume`
      // directory the claim path nests under.
      const commonDir = await git.gitCommonDir(fx.repo);
      const obstructed = join(commonDir, "flume");
      const claimPath = await claimPathFor(fx.repo);
      // Vacuity: the file about to be planted really is on the descent the
      // read takes, not a sibling the walk never probes.
      expect(claimPath.startsWith(obstructed)).toBe(true);

      await rm(obstructed, { recursive: true, force: true });
      await writeFile(obstructed, "not a directory\n", "utf8");
      try {
        // Refuses, rather than answering `null` — an unreadable claim read as
        // an unclaimed ref is a wave cherry-picking over a tip a live engine
        // instance holds. The refusal names the obstructed path, which the
        // pre-descent read's own `ENOTDIR` happened to carry on posix and
        // nothing carried on win32, where the leaf stat answers `ENOENT`.
        await expect(
          liveForeignClaimPid(fx.repo, undefined),
        ).rejects.toThrow(obstructed);
      } finally {
        await rm(obstructed, { force: true });
      }
    });
  });
});

describe("Dispatcher tip-moved — singleton/fanout record+log shape agreement, same ancestry check both concurrencies (LOOP-TIPVERIFY-PERENTRY-ANCESTRY)", () => {
  it("both legs run the identical ancestry check and persist byte-identical prior-attempt records through the same log template", async () => {
    // spec/worktrees.md "Singleton runs in a worktree" retired the singleton
    // leg's own parent-equality check: a singleton tick now commits on a
    // private worktree branch exactly like a fanout entry, so both legs run
    // `checkTipMovedPerEntry` — ancestry, naming the observed HEAD itself,
    // never its parent. Same rewritten-branch shape on both sides proves it.
    const singletonPreHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const singletonPhase = makePhase({ name: "plan", concurrency: "singleton" });
    const singletonChain: Chain = { phases: [singletonPhase], humanOnly: [] };
    let singletonRecordedBase = "";
    let singletonObservedHead = "";
    const singletonAgent = singleAgent(async (cwd) => {
      singletonRecordedBase = await head(cwd);
      await exec("git", ["checkout", "--orphan", "rewritten"], { cwd });
      await exec("git", ["reset", "--hard"], { cwd });
      await writeAndCommit(cwd, "src/plan-output.ts", "agent-work\n", "plan: derive");
      singletonObservedHead = await head(cwd);
    });
    const singletonWarnings: string[] = [];
    const singletonLog: Logger = {
      info: () => {},
      warn: (l) => singletonWarnings.push(l),
      error: () => {},
    };
    const singletonDispatcher = new Dispatcher({
      chainLoader: staticLoader(singletonChain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singletonAgent,
      log: singletonLog,
    });
    const singletonOutcome = await singletonDispatcher.tick();

    expect(singletonOutcome.tipMoved).toBe(true);
    expect(singletonRecordedBase).toBe(singletonPreHead);
    const singletonRecord = await readFile(
      join(fx.repo, ".flume", "prior-attempts", "phase", "plan.json"),
      "utf8",
    );
    // The ancestry check's "found" is the observed HEAD itself — the
    // agent's own top commit — never its parent, which on an orphan branch
    // doesn't even exist.
    expect(JSON.parse(singletonRecord).observedTip).toBe(singletonObservedHead);
    // Trunk itself never moved — the private worktree branch absorbed the
    // whole check and its revert; the tick tears it down regardless.
    expect(await head(fx.repo)).toBe(singletonPreHead);

    // ---- fanout — same shape, on a per-entry worktree branch.
    const fx2 = await makeFixture();
    try {
      await writePending(fx2.repo, [makeEntry("FANOUT-TWIN", ["src/a.ts"])]);
      new Baton(join(fx2.repo, ".flume")).wake("build");
      const fanoutPhase = makePhase({
        name: "build",
        concurrency: "fanout",
        gates: [],
      });
      const fanoutChain: Chain = { phases: [fanoutPhase], humanOnly: [] };
      const fanoutPreHead = await head(fx2.repo);
      let fanoutRecordedBase = "";
      let fanoutObservedHead = "";
      const fanoutAgentInst = fanoutAgent({
        "fanout-twin": async (cwd) => {
          fanoutRecordedBase = await head(cwd);
          await exec("git", ["checkout", "--orphan", "rewritten"], { cwd });
          await exec("git", ["reset", "--hard"], { cwd });
          await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(FANOUT-TWIN): ship");
          fanoutObservedHead = await head(cwd);
        },
      });
      const fanoutWarnings: string[] = [];
      const fanoutLog: Logger = {
        info: () => {},
        warn: (l) => fanoutWarnings.push(l),
        error: () => {},
      };
      const fanoutDispatcher = new Dispatcher({
        chainLoader: staticLoader(fanoutChain),
        repoRoot: fx2.repo,
        configDir: fx2.configDir,
        agent: fanoutAgentInst,
        log: fanoutLog,
        maxParallel: 4,
      });
      const fanoutOutcome = await fanoutDispatcher.tick();

      expect(fanoutOutcome.tipMoved).toBe(true);
      expect(fanoutRecordedBase).toBe(fanoutPreHead);
      const fanoutRecord = await readFile(
        join(fx2.repo, ".flume", "prior-attempts", "entry", "fanout-twin.json"),
        "utf8",
      );
      expect(JSON.parse(fanoutRecord).observedTip).toBe(fanoutObservedHead);

      // Prior-attempt record shape (mode + field names + JSON formatting) is
      // byte-identical for equivalent input — a one-sided edit to either
      // callsite's persisted record breaks this pin once the two sides'
      // real, necessarily-distinct SHAs are normalized out. `at` is wall-
      // clock and necessarily distinct between the two dispatcher runs, so
      // it is normalized the same way (spec/loop.md "Every record is
      // anchored": the field exists on both sides, its exact value is not
      // what this pin is about).
      const normalize = (raw: string, expectedTip: string, observedTip: string) =>
        raw
          .split(expectedTip)
          .join("<EXPECTED>")
          .split(observedTip)
          .join("<OBSERVED>")
          .replace(/"at": "[^"]*"/, '"at": "<AT>"')
          // The keyspace and the written identity are the fields that
          // legitimately differ between the legs (spec/loop.md "No false
          // signal") — normalized out of the byte pin and asserted on their
          // own below. The declaration key is the entry keyspace's alone —
          // a phase has no declaration to hash — so the whole line goes,
          // not just its value.
          .replace(/"key": "[^"]*"/, '"key": "<KEYSPACE>"')
          .replace(/"keyedAs": "[^"]*"/, '"keyedAs": "<KEYED-AS>"')
          .replace(/\n *"declaredAs": "[^"]*",?/, "");
      expect(normalize(fanoutRecord, fanoutPreHead, fanoutObservedHead)).toBe(
        normalize(singletonRecord, singletonPreHead, singletonObservedHead),
      );
      expect(JSON.parse(singletonRecord).key).toBe("phase");
      expect(JSON.parse(fanoutRecord).key).toBe("entry");
      // …and each leg's identity is the one its own keyspace names: the
      // phase's name as the chain spells it, the entry's tag slug.
      expect(JSON.parse(singletonRecord).keyedAs).toBe("plan");
      expect(JSON.parse(fanoutRecord).keyedAs).toBe(slugify("FANOUT-TWIN"));
      // …and the declaration key rides the entry keyspace alone.
      expect(JSON.parse(singletonRecord).declaredAs).toBeUndefined();
      expect(JSON.parse(fanoutRecord).declaredAs).toBe(
        entryDeclaredKey((readPendingFromDisk(fx2.repo))[0]!),
      );
      expect(JSON.parse(singletonRecord).mode).toBe("tip-moved");
      expect(JSON.parse(fanoutRecord).mode).toBe("tip-moved");

      // Both legs log through the same template —
      // "[flume] <label>: tip moved (no commit) — expected <sha>, found
      // <sha>; prior attempt recorded at <path>" — with only the label
      // (phase name vs. entry tag) and the record each leg actually wrote
      // differing, which is the same split the byte pin above normalizes.
      expect(singletonWarnings).toHaveLength(1);
      expect(fanoutWarnings).toHaveLength(1);
      const shape =
        /^\[flume\] (.+): tip moved \(no commit\) — expected (\S+), found (\S+); prior attempt recorded at (\S+)$/;
      const singletonMatch = singletonWarnings[0]!.match(shape);
      const fanoutMatch = fanoutWarnings[0]!.match(shape);
      expect(singletonMatch).not.toBeNull();
      expect(fanoutMatch).not.toBeNull();
      expect(singletonMatch![1]).toBe("plan");
      expect(fanoutMatch![1]).toBe("FANOUT-TWIN");
      expect(singletonMatch![2]).toBe(singletonPreHead);
      expect(singletonMatch![3]).toBe(singletonObservedHead);
      expect(fanoutMatch![2]).toBe(fanoutPreHead);
      expect(fanoutMatch![3]).toBe(fanoutObservedHead);
      // Each leg's line names its own leg's record — the file whose bytes
      // this case just read, not the sibling's
      // (`.claude/rules/engineering.md`, *A fact the engine holds is
      // reported, never rediscovered*).
      expect(singletonMatch![4]).toBe(
        join(fx.repo, ".flume", "prior-attempts", "phase", "plan.json"),
      );
      expect(fanoutMatch![4]).toBe(
        join(fx2.repo, ".flume", "prior-attempts", "entry", "fanout-twin.json"),
      );
    } finally {
      await fx2.cleanup();
    }
  });
});

/**
 * `writeTickVerdict`/`clearTickVerdict`/`readTickVerdicts` are the
 * primitives the CLI's `tick` command calls around `dispatcher.tick()`
 * (never `Dispatcher.tick()` itself — a plain unit test constructing a
 * `Dispatcher` directly, as every test above does, must not gain an
 * untracked `<flumeDir>/tick-verdict.json` side effect underfoot;
 * `superviseLoop`'s own accumulation from this same artifact is proved
 * in `tests/loopSupervisor.test.ts`, via a stub `runTick` that writes it
 * directly, the way a real `flume tick` child process would). This suite
 * proves the primitives' own round-trip, clear behavior, and bounded
 * history — and that the shape carries no interpretation field (no
 * `errored`; the read site derives that instead). The cases whose claim is
 * the shape itself — that last one, and the two that drive a verdict's
 * always-written and conditional halves through the history reader — are
 * agreement claims, so each drives real dispatcher ticks and persists what
 * they built through `writeTickVerdict`, standing in for the CLI
 * (`.claude/rules/engineering.md`, "A seam gate reads what the real writer
 * wrote"); the round-trip and history tests keep `verdictFixture`, whose
 * shape they are not the judge of.
 */
describe("writeTickVerdict / clearTickVerdict / readTickVerdicts — the tick-verdict artifact", () => {
  // Keyed by the phase `verdictFixture` reports, which is the phase the real
  // writer files a verdict under.
  const latestPath = (): string =>
    tickVerdictPath(join(fx.repo, ".flume"), verdictFixture().phaseName);
  const historyPath = (): string =>
    tickVerdictsLogPath(join(fx.repo, ".flume"));

  it("writes a record readable back verbatim, appends it to the bounded history log", async () => {
    const v = verdictFixture({ shippedTags: ["TEST-A"] });
    await writeTickVerdict(join(fx.repo, ".flume"), v);

    const onDisk = JSON.parse(await readFile(latestPath(), "utf8"));
    expect(onDisk).toEqual(v);
    expect(existsSync(historyPath())).toBe(true);
    expect(await readTickVerdicts(join(fx.repo, ".flume"))).toEqual([v]);
  });

  it("a dispatcher-produced tick verdict carries only declared fact fields, never an interpretation field", async () => {
    const flumeDir = join(fx.repo, ".flume");

    // Every field name `TickVerdict` declares — the refusal list this claim
    // is judged against. A field the engine grows is either a fact that
    // belongs on this list or the interpretation the shape's own doc refuses
    // (`src/Dispatcher.ts`, "No interpretation fields"); until someone
    // decides which, a real tick emitting it fails below.
    const FACT_FIELDS = [
      "phaseName",
      "tags",
      "committed",
      "noCommit",
      "tipMoved",
      "declined",
      "gateResults",
      "shippedTags",
      "mergeOutcomes",
      "invocations",
      "timings",
      "provisionFailures",
      "mergeFailures",
      "gateFailures",
      "clearedPriorAttempts",
      "gatedTip",
      "summary",
      "headSha",
      "at",
    ];

    /**
     * Persist a verdict the dispatcher built exactly the way the CLI's
     * `tick` command does, and read back the keys that landed — the real
     * writer's output through the real artifact, never a hand-authored
     * literal (`.claude/rules/engineering.md`, "A seam gate reads what the
     * real writer wrote").
     */
    const persistedKeys = async (
      v: TickVerdict | undefined,
    ): Promise<string[]> => {
      expect(v).toBeDefined();
      await writeTickVerdict(flumeDir, v!);
      // Read back at the phase's own file, the way the supervisor does: the
      // two verdicts folded below come from two phases, and a single path
      // would have the second's keys read as the first's.
      const onDisk = JSON.parse(
        await readFile(tickVerdictPath(flumeDir, v!.phaseName), "utf8"),
      ) as Record<string, unknown>;
      return Object.keys(onDisk);
    };

    const fanoutBuild = (phase: Partial<Phase>, agent: Agent): Dispatcher =>
      new Dispatcher({
        chainLoader: staticLoader({
          phases: [
            makePhase({
              name: "build",
              concurrency: "fanout",
              writablePaths: ["src/**"],
              ...phase,
            }),
          ],
          humanOnly: [],
        }),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
        maxParallel: 4,
      });

    // A prior attempt filed under a tag the judged wave's queue no longer
    // carries, so that wave retires it and says which (`clearedPriorAttempts`).
    await writePending(fx.repo, [makeEntry("STALE-ONE", ["src/stale-one.ts"])]);
    new Baton(flumeDir).wake("build");
    await fanoutBuild(
      {},
      fanoutAgent({
        "stale-one": async (cwd) => {
          await writeAndCommit(cwd, "stale.txt", "x\n", "build: STALE-ONE");
        },
      }),
    ).tick();
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("STALE-ONE")))).toBe(true);

    // The judged wave, shaped to reach past the always-present fields: one
    // entry ships, one trips the real writable-paths gate, one is declined
    // by `shouldRun`, and STALE-ONE has left the queue.
    await writePending(fx.repo, [
      makeEntry("SHIP-IT", ["src/ship-it.ts"]),
      makeEntry("GATE-FAIL", ["src/gate-fail.ts"]),
      makeEntry("DECLINE-ME", ["src/decline-me.ts"]),
    ]);
    new Baton(flumeDir).wake("build");
    const wave = await fanoutBuild(
      { shouldRun: (ctx) => ctx.assignedEntry?.tag !== "DECLINE-ME" },
      // No action registered for `decline-me`: `fanoutAgent` throws if the
      // declined entry ever reaches the agent.
      fanoutAgent({
        "ship-it": async (cwd) => {
          await writeAndCommit(cwd, "src/ship-it.ts", "ok\n", "build: SHIP-IT");
        },
        "gate-fail": async (cwd) => {
          await writeAndCommit(cwd, "outside.txt", "no\n", "build: GATE-FAIL");
        },
      }),
    ).tick();

    expect(wave.verdict?.shippedTags).toEqual(["SHIP-IT"]);
    const waveKeys = await persistedKeys(wave.verdict);

    // A second, quiet tick: `noCommit` classifies a tick that produced no
    // usable commit, so the shipping wave above can never carry it.
    new Baton(flumeDir).wake("plan");
    const quiet = await new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    }).tick();
    expect(quiet.verdict?.committed).toBe(false);
    const quietKeys = await persistedKeys(quiet.verdict);

    const emitted = [...new Set([...waveKeys, ...quietKeys])];

    // Non-vacuity (`.claude/rules/engineering.md`, "A green verdict is
    // proven non-vacuous"): the judged set is a real writer's, and it
    // reaches the conditional fields. A subset check over the eleven
    // always-present names alone would pass over an engine that emits an
    // undeclared field only on the paths this test never drove.
    for (const always of [
      "phaseName",
      "tags",
      "committed",
      "gateResults",
      "shippedTags",
      "mergeOutcomes",
      "invocations",
      "summary",
      "headSha",
      "at",
    ]) {
      expect(emitted).toContain(always);
    }
    for (const conditional of [
      "noCommit",
      "declined",
      "gateFailures",
      "clearedPriorAttempts",
    ]) {
      expect(emitted).toContain(conditional);
    }

    // The claim: every key the engine actually wrote is a declared fact …
    expect(emitted.filter((k) => !FACT_FIELDS.includes(k)).sort()).toEqual([]);
    // … and the name the shape's own doc refuses stays off the list above,
    // so widening the allowlist can never be how `errored` gets in.
    expect(FACT_FIELDS).not.toContain("errored");

    // The violating path is a fact in the real gate's own captured
    // `details`, not a re-derived summary — a chain reading history sees
    // what the gate said, verbatim.
    const violation = wave.verdict?.gateResults.find(
      (g) => g.gate === "writable-paths" && !g.ok,
    );
    expect(violation?.details).toContain("outside.txt");
  });

  it("clearTickVerdict removes the latest record without touching history; no-ops when absent", async () => {
    await writeTickVerdict(join(fx.repo, ".flume"), verdictFixture());
    expect(existsSync(latestPath())).toBe(true);

    await clearTickVerdict(join(fx.repo, ".flume"));
    expect(existsSync(latestPath())).toBe(false);
    expect(await readTickVerdicts(join(fx.repo, ".flume"))).toHaveLength(1);

    // No pre-existing file (fresh flumeDir, never ticked) — still a no-op.
    await expect(
      clearTickVerdict(join(fx.repo, ".flume", "never-created")),
    ).resolves.not.toThrow();
  });

  /**
   * LOOP-WAVE-VERDICT-PER-PHASE (spec/loop.md, *The tick verdict — one facts
   * artifact*): the supervisor holds one child per awake phase at once, so a
   * single verdict path made every child but the last one lossy — and lossy
   * silently, since the supervisor read a well-formed verdict that simply
   * belonged to a sibling. The write and the read both key by phase here, so
   * two children of one run can never share a path.
   */
  it("two ticks of different phases each leave their own verdict file", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const plan = verdictFixture({
      phaseName: "plan",
      summary: "plan shipped nothing",
      shippedTags: [],
    });
    const build = verdictFixture({
      phaseName: "build",
      summary: "build shipped ENTRY-ONE",
      shippedTags: ["ENTRY-ONE"],
    });
    // The real writer, twice, in the order a supervisor's two children would
    // finish — nothing hand-authored between them
    // (`.claude/rules/engineering.md`, *A seam gate reads what the real
    // writer wrote*).
    const planTickId = "plan-child";
    const buildTickId = "build-child";
    await writeTickVerdict(flumeDir, plan, planTickId);
    await writeTickVerdict(flumeDir, build, buildTickId);

    // Two files, not one: the second write did not land where the first did.
    expect(tickVerdictPath(flumeDir, "plan")).not.toBe(
      tickVerdictPath(flumeDir, "build"),
    );
    expect(existsSync(tickVerdictPath(flumeDir, "plan"))).toBe(true);
    expect(existsSync(tickVerdictPath(flumeDir, "build"))).toBe(true);

    // And the real reader, handed the phase the supervisor named each child
    // by, gets that child's own facts back — the plan verdict survives the
    // build tick that followed it.
    expect(await readTickVerdict(flumeDir, "plan", planTickId)).toEqual({
      ...plan,
      tickId: planTickId,
    });
    expect(await readTickVerdict(flumeDir, "build", buildTickId)).toEqual({
      ...build,
      tickId: buildTickId,
    });

    // And each is read by the child that wrote it alone: the build child's
    // identity over the plan child's path answers nothing, which is what
    // keeps a record a tick never wrote from being read as its facts.
    expect(
      await readTickVerdict(flumeDir, "plan", buildTickId),
    ).toBeUndefined();

    // Clearing one phase's verdict leaves the other's standing, which is what
    // a child's pre-tick clear must not take from its sibling.
    await clearTickVerdict(flumeDir, "build");
    expect(await readTickVerdict(flumeDir, "build", buildTickId)).toBeUndefined();
    expect((await readTickVerdict(flumeDir, "plan", planTickId))?.summary).toBe(
      "plan shipped nothing",
    );

    // History is untouched by either: both records are in the log, in order.
    expect((await readTickVerdicts(flumeDir)).map((v) => v.phaseName)).toEqual([
      "plan",
      "build",
    ]);
  });

  it("readTickVerdicts serves the last N, oldest first, for a chain to render recent history", async () => {
    for (let i = 0; i < 5; i++) {
      await writeTickVerdict(
        join(fx.repo, ".flume"),
        verdictFixture({ summary: `tick ${i}` }),
      );
    }
    const last2 = await readTickVerdicts(join(fx.repo, ".flume"), 2);
    expect(last2.map((v) => v.summary)).toEqual(["tick 3", "tick 4"]);
  });

  /**
   * The log is history, never cleared (spec/loop.md, *The tick verdict — one
   * facts artifact*), and the structural check is only this engine version's
   * reading of the shape. A verdict written before a field joined
   * `TickVerdict` is one the check declines, so an append that re-serialized
   * the decoded set deleted it — every field ever added silently truncated
   * the history to the ticks that ran after it. The append preserves lines,
   * not records.
   *
   * The declined row is hand-authored because the real writer can only emit
   * the shape this tree declares; that it cannot produce a prior shape is the
   * defect, not a gap in the fixture
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote* — refusal and shape cases keep their hand-authored input).
   */
  it("the verdict history append keeps a record the structural check declines", async () => {
    const flumeDir = join(fx.repo, ".flume");
    // A verdict from before `timings` joined the shape: every other field the
    // check reads is present, so the row is well-formed JSON this version
    // still declines.
    const priorShape = JSON.parse(
      JSON.stringify(verdictFixture({ summary: "tick 0" })),
    ) as Record<string, unknown>;
    delete priorShape["timings"];
    const priorLine = JSON.stringify(priorShape);
    await mkdir(flumeDir, { recursive: true });
    await writeFile(historyPath(), priorLine + "\n", "utf8");

    // Non-vacuity: the row is on disk and the reader declines it — which is
    // the state the next append has to survive, not an empty log.
    expect(await readTickVerdicts(flumeDir)).toEqual([]);

    // The real writer, over that log.
    const v = verdictFixture({ summary: "tick 1" });
    await writeTickVerdict(flumeDir, v);

    const lines = (await readFile(historyPath(), "utf8"))
      .split("\n")
      .filter((l) => l.length > 0);
    expect(lines).toEqual([priorLine, JSON.stringify(v)]);

    // And declining stays a statement about what a reader hands a chain: the
    // accessor still serves only the decodable row.
    expect(await readTickVerdicts(flumeDir)).toEqual([v]);
  });

  /**
   * The decode's own agreement case. `isTickVerdict` (`src/tickVerdict.ts`)
   * is the gate every row the history reader hands a chain passes, and what
   * it requires of a row is exactly what `buildTickVerdict` writes on every
   * verdict. Two hands spelled that set until the guard's roster was keyed
   * off `TickVerdict`'s required half; the roster below is the same half,
   * so a field joining the shape joins both or the typecheck refuses it.
   *
   * Both sides are the shipped ones: a dispatcher's own verdict, one field
   * removed at a time, read back through the real accessor
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*). Removal is the only hand-authoring here, and it is the
   * degradation under test — a real writer cannot emit a row from before a
   * field existed.
   */
  it("the verdict history read declines a row missing any field buildTickVerdict always writes", async () => {
    const flumeDir = join(fx.repo, ".flume");

    // The real producer. A quiet singleton tick carries one conditional fact
    // — `noCommit`, the class of its own no-commit — and none of the rest,
    // which is the point: the fields below are the ones every verdict has,
    // whatever the tick did. What a verdict's conditional half survives this
    // seam on is the case below.
    new Baton(flumeDir).wake("plan");
    const quiet = await new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    }).tick();
    const produced = quiet.verdict;
    expect(produced).toBeDefined();

    const alwaysWritten: { [K in RequiredTickVerdictField]: true } = {
      phaseName: true,
      tags: true,
      committed: true,
      gateResults: true,
      shippedTags: true,
      mergeOutcomes: true,
      invocations: true,
      timings: true,
      summary: true,
      headSha: true,
      at: true,
    };
    const fields = Object.keys(alwaysWritten);

    // Non-vacuity, and the fixture reaching the whole claim: the producer
    // really wrote every field the roster names, so each removal below takes
    // something that was there.
    expect(fields.length).toBeGreaterThan(0);
    expect(Object.keys(produced!).sort()).toEqual(
      expect.arrayContaining([...fields].sort()),
    );

    await mkdir(flumeDir, { recursive: true });
    for (const field of fields) {
      const row = JSON.parse(JSON.stringify(produced)) as Record<
        string,
        unknown
      >;
      delete row[field];
      await writeFile(historyPath(), JSON.stringify(row) + "\n", "utf8");
      expect(
        await readTickVerdicts(flumeDir),
        `a row missing ${field} is served`,
      ).toEqual([]);
    }

    // …and the same row intact decodes, so the declines above are the missing
    // field's doing rather than the log's.
    await writeFile(historyPath(), JSON.stringify(produced) + "\n", "utf8");
    expect(await readTickVerdicts(flumeDir)).toEqual([produced]);
  });

  /**
   * `at` is the one rostered field a reader does arithmetic over rather than
   * print: the live run's spend keeps the settled ticks this field dates at
   * or after the instant the supervisor's lock states (`readRunSpend`,
   * `src/runSpend.ts`). `Date.parse` answers `NaN` for a string naming no
   * instant and every compare against `NaN` is false, so a row the decode
   * served undatable left a paying run's total short by that whole wave's
   * usage rows, with no refusal and no line on stderr. The decode is where
   * such a row stops — declined where a row missing the field is declined
   * (`.claude/rules/engineering.md`, *Loud or nothing*).
   *
   * A refusal case, so the undatable row is hand-authored over a real
   * writer's own record: `buildTickVerdict` (`src/tickVerdict.ts`) can only
   * stamp `new Date().toISOString()`, and that it cannot produce this input
   * is the defect's shape, not a gap in the fixture
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote* — refusal and shape cases keep their hand-authored input).
   */
  it("a verdict history row whose `at` is not an instant is declined by the history decode", async () => {
    const flumeDir = join(fx.repo, ".flume");

    // The real writer first: what it stamps dates, so the declines below are
    // the mutation's doing and the case is not vacuous.
    const written = verdictFixture({ summary: "tick 0" });
    await writeTickVerdict(flumeDir, written);
    const served = await readTickVerdicts(flumeDir);
    expect(served).toEqual([written]);
    expect(Date.parse(served[0]!.at)).not.toBeNaN();

    // What a hand-rolled, half-restored or truncated log carries where an ISO
    // stamp belongs. Each is a string the roster's declared type admits and
    // no reader can date.
    const undatable = ["", "   ", "soon", "0000-13-45T99:99:99Z", "NaN"];
    expect(undatable.length).toBeGreaterThan(0);
    for (const at of undatable) {
      expect(
        Date.parse(at),
        `${JSON.stringify(at)} names an instant`,
      ).toBeNaN();
      await writeFile(
        historyPath(),
        JSON.stringify({ ...written, at }) + "\n",
        "utf8",
      );
      expect(
        await readTickVerdicts(flumeDir),
        `a row dated ${JSON.stringify(at)} is served`,
      ).toEqual([]);
    }
  });

  /**
   * The same seam, the other half of the shape. `isTickVerdict`
   * (`src/tickVerdict.ts`) requires the roster above and is pass-through
   * past it, so every fact `buildTickVerdict` spreads only when the tick hit
   * it — an entry the chain declined, a gate revert, the prior-attempt
   * records the wave retired, the tip its ship gated — crosses the
   * write/read seam on nothing but that pass-through. The case above drives
   * a quiet singleton tick, whose verdict carries none of them by design, so
   * a decode tightened to its own roster, or an append that re-serialized
   * the accepted record, would drop every conditional fact and stay green
   * there.
   *
   * Both sides are the shipped ones: a real wave's verdict through
   * `writeTickVerdict`, standing in for the CLI's `tick` command, read back
   * out of the history log through `readTickVerdicts`
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*).
   */
  it("the verdict history read hands back a dispatcher's own verdict with the conditional facts it carried intact", async () => {
    const flumeDir = join(fx.repo, ".flume");

    /**
     * Every fact the builder omits when the tick did not hit it, keyed off
     * `ConditionalTickVerdictFact` (`src/tickVerdict.ts`) rather than listed
     * against it: a fact joining the shape's optional half joins this roster
     * or the typecheck refuses the mapped type, so the set this case
     * measures cannot fall behind the builder that writes it.
     */
    const CONDITIONAL: { [K in ConditionalTickVerdictFact]: true } = {
      tickId: true,
      noCommit: true,
      tipMoved: true,
      declined: true,
      provisionFailures: true,
      stakeLosses: true,
      refillsClosed: true,
      renderFailures: true,
      mergeFailures: true,
      gateFailures: true,
      platformFailures: true,
      shipFailures: true,
      unclassedWalls: true,
      clearedPriorAttempts: true,
      declinedWakes: true,
      gatedTip: true,
    };

    const fanoutBuild = (phase: Partial<Phase>, agent: Agent): Dispatcher =>
      new Dispatcher({
        chainLoader: staticLoader({
          phases: [
            makePhase({
              name: "build",
              concurrency: "fanout",
              writablePaths: ["src/**"],
              ...phase,
            }),
          ],
          humanOnly: [],
        }),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
        maxParallel: 4,
      });

    // A prior attempt filed under a tag the judged wave's queue no longer
    // carries, so that wave retires it and says which
    // (`clearedPriorAttempts`).
    await writePending(fx.repo, [makeEntry("STALE-ROW", ["src/stale-row.ts"])]);
    new Baton(flumeDir).wake("build");
    await fanoutBuild(
      {},
      fanoutAgent({
        "stale-row": (cwd) =>
          writeAndCommit(cwd, "stale.txt", "x\n", "build: STALE-ROW"),
      }),
    ).tick();
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("STALE-ROW")))).toBe(
      true,
    );

    // The judged wave, shaped so the verdict carries conditional facts of
    // every value shape a re-serialization would have to carry: a boolean
    // (`declined`), a string (`gatedTip`), an array of strings
    // (`clearedPriorAttempts`) and an array of objects (`gateFailures`).
    await writePending(fx.repo, [
      makeEntry("SHIP-ROW", ["src/ship-row.ts"]),
      makeEntry("GATE-ROW", ["src/gate-row.ts"]),
      makeEntry("DECLINE-ROW", ["src/decline-row.ts"]),
    ]);
    new Baton(flumeDir).wake("build");
    const wave = await fanoutBuild(
      { shouldRun: (ctx) => ctx.assignedEntry?.tag !== "DECLINE-ROW" },
      // No action registered for `decline-row`: `fanoutAgent` throws if the
      // declined entry ever reaches the agent.
      fanoutAgent({
        "ship-row": (cwd) =>
          writeAndCommit(cwd, "src/ship-row.ts", "ok\n", "build: SHIP-ROW"),
        "gate-row": (cwd) =>
          writeAndCommit(cwd, "outside.txt", "no\n", "build: GATE-ROW"),
      }),
    ).tick();

    const produced = wave.verdict;
    expect(produced).toBeDefined();
    const carried = (
      Object.keys(CONDITIONAL) as ConditionalTickVerdictFact[]
    ).filter((fact) => fact in produced!);

    // Non-vacuity, and the fixture reaching the whole claim
    // (`.claude/rules/engineering.md`, *A seam gate reads what the real
    // writer wrote*): the producer really emitted conditional facts, the
    // four value shapes above are among them, and the two array-valued ones
    // are populated rather than present-and-empty — a row whose every
    // conditional fact was `[]` would round-trip through a reader that
    // dropped them all.
    expect(carried.length).toBeGreaterThan(0);
    expect(carried).toEqual(
      expect.arrayContaining([
        "declined",
        "gatedTip",
        "clearedPriorAttempts",
        "gateFailures",
      ]),
    );
    expect(produced!.clearedPriorAttempts?.length).toBeGreaterThan(0);
    expect(produced!.gateFailures?.length).toBeGreaterThan(0);

    // The real writer, over this phase's own log…
    await writeTickVerdict(flumeDir, produced!);

    // …and the real reader hands that row back whole. Named fact by fact
    // first, so a dropped one says which, and then as the whole record: a
    // decode that required its roster and re-serialized what it accepted
    // reds here instead of serving a chain a verdict missing the facts the
    // tick paid for.
    const [row] = await readTickVerdicts(flumeDir);
    for (const fact of carried) {
      expect(row, `the row the reader served carries ${fact}`).toHaveProperty(
        fact,
        produced![fact],
      );
    }
    expect(row).toEqual(produced);
  });

  /**
   * spec/prompt.md, *The rendered prompt is persisted before the agent runs*:
   * a prompt lives as long as a retained verdict row names it as
   * `promptPath`. The window slice above is the one place a verdict leaves
   * the retained set, so it is where the directory is bounded — by the
   * history's own retention, and by no second setting beside it.
   *
   * Every verdict here is written by the real writer over the real log, and
   * the trim reads what that writer left
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*).
   */
  it("a rendered prompt no retained verdict names is removed when the history window drops the verdict that named it", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const dir = renderedPromptsDir(flumeDir);
    await mkdir(dir, { recursive: true });
    // One more invocation than the window holds lines for, named through the
    // engine's own composer rather than a second spelling of the grammar here
    // — the rows below are hand-written, but the names the trim matches them
    // against are the writer's.
    const names = Array.from({ length: MAX_TICK_VERDICTS + 1 }, (_, i) =>
      renderedPromptFileName("build", new Date(Date.UTC(2024, 0, 1) + i * 1_000)),
    );
    for (const [i, name] of names.entries()) {
      await writeFile(join(dir, name), `rendered ${i}`, "utf8");
      await writeTickVerdict(
        flumeDir,
        verdictFixture({
          summary: `tick ${i}`,
          invocations: [
            {
              promptPath: RENDERED_PROMPT_PREFIX + name,
              uncommittedTracked: [],
            },
          ],
        }),
      );
    }

    // Non-vacuity: the window really did roll, dropping exactly the first
    // verdict — which is the state the claim below is about, not an empty
    // log or an untouched one.
    const history = await readTickVerdicts(flumeDir);
    expect(history).toHaveLength(MAX_TICK_VERDICTS);
    expect(history[0]?.summary).toBe("tick 1");

    // The dropped verdict's prompt, and only it, is gone: every other file
    // is still named by a line the log holds.
    expect((await readdir(dir)).sort()).toEqual(names.slice(1));
    expect(existsSync(join(dir, names[0]!))).toBe(false);
  });

  /**
   * The other edge. A prompt written inside the live run's window is an agent
   * the run started whose row has not landed yet — the outstanding spend
   * `flume status` counts (`src/runSpend.ts`) — so the trim must not take it
   * for being unnamed. The run's start instant is the lock's own second line,
   * the same fact that count is bounded by, and a prompt from before it is
   * no longer anyone's flight.
   *
   * Both prompts are written by real ticks under the name the engine composes,
   * and the window is a string compare against that whole name — correct only
   * while the stamp leads it. A fixture spelling the two names itself would
   * pin the tester's grammar against the reader's and stay green through a
   * one-sided respell at the writer (`.claude/rules/engineering.md`, *A seam
   * gate reads what the real writer wrote*).
   */
  it("the run-window trim keeps a real tick's own rendered prompt and takes one written before the live run's claim", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const dir = renderedPromptsDir(flumeDir);

    // A prompt from the run before this one…
    const earlierRow = await tickRenderingPrompt("plan", "src/earlier.ts");
    // …then the instant a fresh run claims the lock, which falls between the
    // two ticks…
    const runStartMs = Date.now();
    // …and the prompt this run's own tick left, still unreported.
    const liveRow = await tickRenderingPrompt("plan", "src/live.ts");

    const before = renderedPromptName(earlierRow.promptPath)!;
    const inWindow = renderedPromptName(liveRow.promptPath)!;
    // Non-vacuity: two real prompts on disk, straddling the claim instant as
    // the writer's own names order them — so the keep and the take below are
    // the window's doing and not a coincidence of which file exists.
    expect((await renderedPromptNames(flumeDir)).sort()).toEqual(
      [before, inWindow].sort(),
    );
    const startStamp = runWindowStamp(runStartMs);
    expect(before < startStamp, `${before} precedes ${startStamp}`).toBe(true);
    expect(inWindow >= startStamp, `${inWindow} is at or after ${startStamp}`).toBe(
      true,
    );

    // This process plays the live supervisor — its own pid is guaranteed
    // alive for the duration of the test.
    await writeFile(
      loopLockPath(flumeDir),
      renderPidClaim(process.pid, new Date(runStartMs)),
      "utf8",
    );

    // The retention every verdict write runs, over a retained set naming
    // neither file: the window is all that can spare either.
    await trimRenderedPrompts(flumeDir, new Set());

    expect(existsSync(join(dir, inWindow))).toBe(true);
    expect(existsSync(join(dir, before))).toBe(false);
  });

  it("the verdict history read refuses a present-but-unreadable log naming the path it read", async () => {
    const flumeDir = join(fx.repo, ".flume");
    await writeTickVerdict(flumeDir, verdictFixture({ summary: "tick 0" }));
    // Non-vacuity: the log reads, and carries the row, before it is denied.
    expect(await readTickVerdicts(flumeDir)).toHaveLength(1);

    // Denied structurally at the read path itself (`tests/helpers/denial.ts`)
    // — a stat still finds the entry, the read fails EISDIR. Denying the
    // parent instead would answer ENOENT on win32 and the probe would take
    // its absent arm there.
    denyFile(historyPath());

    let caught: Error | undefined;
    try {
      await readTickVerdicts(flumeDir);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    // The reader's own refusal, naming the log it read — asserted instead of
    // the errno, which this host happens to spell EISDIR and which carries no
    // path at all past the open (`.claude/rules/platform-facts.md`, *A read
    // that fails after the open names no path*). Without the path, an
    // operator under a relocated state root has nothing to go fix.
    expect(caught?.message).toContain("tick verdict history log is unreadable");
    expect(caught?.message).toContain(historyPath());

    // The absent arm is untouched: a flumeDir that never ticked still reads
    // as empty history, so the refusal above is the present-but-unreadable
    // case alone and not a reader that stopped folding ENOENT.
    expect(
      await readTickVerdicts(join(fx.repo, ".flume", "never-ticked")),
    ).toEqual([]);
  });

  /**
   * The same claim one rung out from the denial above. An absent log is what a
   * repo that has never ticked reads, so a state root a plain file stands at
   * taking that arm is the one false answer this history can give — and a
   * bare stat of the leaf takes it on win32, where an obstructed ancestor is
   * spelled `ENOENT` (`.claude/rules/platform-facts.md`, *win32 reports a
   * path through a non-directory as not found*). The descent from the root
   * refuses on both hosts and names the file standing in the root's place,
   * which is the path an operator has to go fix
   * (`.claude/rules/engineering.md`, *Loud or nothing*).
   */
  it("the verdict history read refuses an obstructed state root, naming the path that is not a directory", async () => {
    const flumeDir = join(fx.repo, ".flume");
    // Non-vacuity: the log reads, and carries its row, under a sound root —
    // so the refusal below is the obstruction's and not a reader that answers
    // nothing anywhere.
    await writeTickVerdict(flumeDir, verdictFixture({ summary: "tick 0" }));
    expect(await readTickVerdicts(flumeDir)).toHaveLength(1);

    // A plain file where a state root belongs. The root is what the caller
    // answers for, so it is where the descent starts and where this stands.
    const obstructed = join(flumeDir, "obstructed-root");
    await writeFile(obstructed, "not a directory\n", "utf8");
    expect(lstatSync(obstructed).isDirectory()).toBe(false);

    let caught: Error | undefined;
    try {
      await readTickVerdicts(obstructed);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    expect(caught?.message).toContain("tick verdict history log is unreadable");
    expect(caught?.message).toContain(
      `${obstructed} is present but is not a directory`,
    );

    // The absent arm is untouched: a root that never ticked still reads as
    // empty history, so the refusal above is the obstruction alone and not a
    // reader that stopped folding ENOENT.
    expect(
      await readTickVerdicts(join(flumeDir, "never-ticked")),
    ).toEqual([]);
  });

  it("the per-phase verdict read refuses a present-but-unreadable record naming the path it read", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const tickId = "tick-0-invocation";
    await writeTickVerdict(
      flumeDir,
      verdictFixture({ summary: "tick 0" }),
      tickId,
    );
    // Non-vacuity: the latest-tick file reads back before it is denied.
    expect((await readTickVerdict(flumeDir, "build", tickId))?.summary).toBe(
      "tick 0",
    );

    denyFile(latestPath());

    let caught: Error | undefined;
    try {
      await readTickVerdict(flumeDir, "build", tickId);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    // Same claim, same reason as the history reader above: the refusal is the
    // reader's and it names the record, so `superviseLoop`'s line quotes a
    // path rather than a bare errno.
    expect(caught?.message).toContain("tick verdict record is unreadable");
    expect(caught?.message).toContain(latestPath());

    // `clearTickVerdict` leaves nothing behind, and that absence still reads
    // as "nothing to report" — the one silent arm this reader keeps.
    await rm(latestPath(), { recursive: true, force: true });
    expect(await readTickVerdict(flumeDir, "build", tickId)).toBeUndefined();
  });
});

/**
 * spec/loop.md "The tick verdict — one facts artifact", "Every verdict is
 * anchored": `headSha` is the trunk tip and `at` an ISO timestamp, so "has
 * the world moved since this phase last ran" is a comparison against engine
 * state rather than an inference from touched paths — and a quiet
 * (no-commit) tick still leaves an anchor behind.
 */
describe("TickVerdict anchoring — headSha/at (spec/loop.md 'The tick verdict')", () => {
  it("a committed tick's verdict headSha matches the trunk tip once written; at is a valid ISO timestamp", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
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
    expect(outcome.verdict).toBeDefined();

    await writeTickVerdict(join(fx.repo, ".flume"), outcome.verdict!);
    const [written] = await readTickVerdicts(join(fx.repo, ".flume"));

    expect(written!.headSha).toBe(await head(fx.repo));
    expect(new Date(written!.at).toISOString()).toBe(written!.at);
  });

  it("a quiet (no-commit) tick's verdict still carries headSha/at", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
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
    expect(outcome.verdict).toBeDefined();

    // Nothing shipped, so the trunk tip is unchanged — but the anchor is
    // present regardless, never conditioned on a commit having happened.
    expect(outcome.verdict!.headSha).toBe(preHead);
    expect(new Date(outcome.verdict!.at).toISOString()).toBe(
      outcome.verdict!.at,
    );
  });
});

/**
 * `readLatestVerdictsSync` — the synchronous sibling `Phase.shouldRun`/
 * `Phase.handoff` (both synchronous by contract) read for the anchor above,
 * since neither can take `readTickVerdicts`'s `await`.
 */
describe("readLatestVerdictsSync — synchronous per-phase anchor read", () => {
  it("returns the most recent verdict per phase name from the verdict log", async () => {
    const flumeDir = join(fx.repo, ".flume");
    await writeTickVerdict(
      flumeDir,
      verdictFixture({ phaseName: "plan", summary: "plan tick 1" }),
    );
    await writeTickVerdict(
      flumeDir,
      verdictFixture({ phaseName: "build", summary: "build tick 1" }),
    );
    await writeTickVerdict(
      flumeDir,
      verdictFixture({ phaseName: "plan", summary: "plan tick 2" }),
    );

    const latest = readLatestVerdictsSync(flumeDir);

    expect(Object.keys(latest).sort()).toEqual(["build", "plan"]);
    expect(latest["plan"]!.summary).toBe("plan tick 2");
    expect(latest["build"]!.summary).toBe("build tick 1");
  });

  it("returns an empty result when the verdict log does not exist yet", () => {
    expect(readLatestVerdictsSync(join(fx.repo, ".flume", "never-ticked"))).toEqual(
      {},
    );
  });

  it("the sync verdict history read refuses a present-but-unreadable log naming the path it read", async () => {
    const flumeDir = join(fx.repo, ".flume");
    await writeTickVerdict(
      flumeDir,
      verdictFixture({ phaseName: "plan", summary: "plan tick 1" }),
    );
    // Non-vacuity: the anchor set is populated before the log is denied —
    // an empty result here is exactly what this reader must never report
    // over an unread log.
    expect(Object.keys(readLatestVerdictsSync(flumeDir))).toEqual(["plan"]);

    denyFile(tickVerdictsLogPath(flumeDir));

    let caught: Error | undefined;
    try {
      readLatestVerdictsSync(flumeDir);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    // The sync leg names its path too — a chain's `shouldRun`/`handoff` reads
    // through this one, so its refusal is the only thing an author sees.
    expect(caught?.message).toContain("tick verdict history log is unreadable");
    expect(caught?.message).toContain(tickVerdictsLogPath(flumeDir));
  });
});

describe("TickVerdict invocations — usage/cost facts (spec/loop.md 'Every agent invocation leaves a usage row')", () => {
  it("a singleton tick's verdict carries one invocations[] row with no entryTag; a field the agent didn't report is absent, not zero", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "usage-singleton",
      async invoke(inv) {
        await writeAndCommit(inv.cwd, "src/plan-output.ts", "ok\n", "plan: derive");
        return {
          exitCode: 0,
          stdout: "",
          stderr: "",
          usage: {
            model: "claude-fable-5-1",
            turns: 2,
            inputTokens: 10,
            outputTokens: 20,
          },
        };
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
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.verdict!.invocations).toHaveLength(1);

    const { promptPath, uncommittedTracked: _u, ...row } =
      outcome.verdict!.invocations[0]!;
    expect(promptPath).toMatch(/^rendered-prompts\/.+-plan\.md$/);
    expect(row).toEqual({
      model: "claude-fable-5-1",
      turns: 2,
      inputTokens: 10,
      outputTokens: 20,
    });
    // Absent, not zero/undefined-as-a-key: the agent's usage never named
    // these fields, so the row carries no key for them at all.
    expect("entryTag" in row).toBe(false);
    expect("durationMs" in row).toBe(false);
    expect("cacheCreationInputTokens" in row).toBe(false);
    expect("cacheReadInputTokens" in row).toBe(false);
  });

  it("a tick verdict's invocation row carries the agent's reported costUsd", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    // Agreement, not a hand-set field: the real stream-json `result` event
    // goes through the real decode (`withTerminalRenderer`), and the verdict
    // row is read for what that decode produced.
    const stream =
      [
        JSON.stringify({ type: "system", subtype: "init" }),
        JSON.stringify({
          type: "result",
          num_turns: 3,
          duration_ms: 1200,
          total_cost_usd: 1.2345,
          usage: { input_tokens: 10, output_tokens: 20 },
          modelUsage: { "claude-fable-5-1": {} },
        }),
      ].join("\n") + "\n";
    const inner: Agent = {
      name: "emits-cost",
      async invoke(inv) {
        await writeAndCommit(inv.cwd, "src/plan-output.ts", "ok\n", "plan: derive");
        inv.onStdout?.(stream);
        return { exitCode: 0, stdout: stream, stderr: "" };
      },
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: withTerminalRenderer(inner),
      log: silent,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.verdict!.invocations).toHaveLength(1);

    const row = outcome.verdict!.invocations[0]!;
    expect(row.costUsd).toBe(1.2345);
    // The cost rides beside the token split it is unrecoverable without,
    // off the one decode — not a second reading of the same stream.
    expect(row.inputTokens).toBe(10);
    expect(row.outputTokens).toBe(20);
    expect(row.turns).toBe(3);
  });

  it("a fanout tick's verdict carries one invocations[] row per provisioned entry, each tagged", async () => {
    const entries = [
      makeEntry("TEST-A", ["src/a.ts"]),
      makeEntry("TEST-B", ["src/b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent: Agent = {
      name: "usage-fanout",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        if (slug === "test-a") {
          await writeAndCommit(inv.cwd, "src/a.ts", "from-A\n", "build(TEST-A): ship");
          return {
            exitCode: 0,
            stdout: "",
            stderr: "",
            usage: { model: "claude-fable-5-1", turns: 1, inputTokens: 100 },
          };
        }
        if (slug === "test-b") {
          await writeAndCommit(inv.cwd, "src/b.ts", "from-B\n", "build(TEST-B): ship");
          return {
            exitCode: 0,
            stdout: "",
            stderr: "",
            usage: { model: "claude-haiku-4-5", turns: 3, outputTokens: 50 },
          };
        }
        throw new Error(`usage-fanout: no fixture for slug '${slug}'`);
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
    // Sorted: a wave carries each span as its own agent finishes
    // (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
    // teardown"), so the order two clean siblings reach trunk in is finish
    // order and is no part of this case.
    expectShippedTags(outcome.result, ["TEST-A", "TEST-B"]);

    const invocations = outcome.verdict!.invocations;
    expect(invocations).toHaveLength(2);
    for (const i of invocations) {
      expect(i.promptPath).toMatch(/^rendered-prompts\/.+\.md$/);
    }
    const byTag = Object.fromEntries(
      invocations.map(({ promptPath: _p, uncommittedTracked: _u, ...i }) => [
        i.entryTag,
        i,
      ]),
    );
    expect(byTag["TEST-A"]).toEqual({
      entryTag: "TEST-A",
      model: "claude-fable-5-1",
      turns: 1,
      inputTokens: 100,
    });
    expect(byTag["TEST-B"]).toEqual({
      entryTag: "TEST-B",
      model: "claude-haiku-4-5",
      turns: 3,
      outputTokens: 50,
    });
  });

  // The rows are on disk as the spend is paid, not at the tick's end: a wave
  // that ran four hours and paid for four agents was invisible to every
  // reader — the operator, `flume status`, a chain — until it settled, and a
  // tick that died in between took the whole bill with it. The write rides
  // each agent's return; the verdict composes from what is on disk.
  it("an agent's usage row reaches disk when that agent returns rather than when its tick ends", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    // Read from inside the tick, past the agent and before the verdict: an
    // afterMerge gate runs after the row's write and before `tick()` returns,
    // so what it sees is what a reader looking at this tick mid-flight sees.
    let midTick: Awaited<ReturnType<typeof readInvocationRows>> | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [
        {
          name: "reads-the-rows",
          when: "afterMerge",
          async run() {
            midTick = await readInvocationRows(join(fx.repo, ".flume"), "plan");
            return { ok: true, message: "rows read" };
          },
        },
      ],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "row-on-return",
      async invoke(inv) {
        // Nothing has been written yet at this point — the row is the fact of
        // a *returned* agent, and this one has not returned.
        expect(existsSync(invocationsPath(join(fx.repo, ".flume"), "plan"))).toBe(
          false,
        );
        await writeAndCommit(inv.cwd, "src/plan-output.ts", "ok\n", "plan: derive");
        return {
          exitCode: 0,
          stdout: "",
          stderr: "",
          usage: {
            model: "claude-fable-5-1",
            turns: 2,
            inputTokens: 10,
            costUsd: 211.4,
          },
        };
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
    expect(outcome.result?.committed).toBe(true);
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): the gate must have run, or the read below judged nothing.
    expect(midTick).toBeDefined();
    expect(midTick).toHaveLength(1);
    expect(midTick![0]!.model).toBe("claude-fable-5-1");
    expect(midTick![0]!.costUsd).toBe(211.4);
    // And the tick's own verdict says exactly what the mid-tick reader saw:
    // one set, on disk, with no second copy settled at the end.
    expect(outcome.verdict!.invocations).toEqual(midTick);
  });

  it("a tick that dies after an agent returned keeps that agent's usage row", async () => {
    await writePending(fx.repo, [makeEntry("PAID", ["src/paid.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const agent: Agent = {
      name: "paid-then-the-wave-dies",
      async invoke(inv) {
        // The refusal siblings' own mid-wave corruption: unparseable bytes
        // land on trunk after this wave's decide-read and before the ledger
        // rewrite's own read, so the agent is paid for in full and the
        // rewrite behind its pick is what tears the wave down.
        await commitEntryFile(
          fx.repo,
          entryFileName("CORRUPT"),
          "{ corrupted mid-wave, not json",
        );
        await writeAndCommit(inv.cwd, "src/paid.ts", "paid\n", "build(PAID): ship");
        return {
          exitCode: 0,
          stdout: "",
          stderr: "",
          usage: { model: "claude-fable-5-1", turns: 4, costUsd: 211.4 },
        };
      },
    };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    // The tick died: the wave threw out of its own ledger rewrite rather than
    // returning, and never reached the point a pre-fix tree wrote usage at.
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");

    // The spend it had already paid for is on disk regardless, read back
    // through the real reader rather than off the verdict the throw carried.
    const rows = await readInvocationRows(join(fx.repo, ".flume"), "build");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.entryTag).toBe("PAID");
    expect(rows[0]!.costUsd).toBe(211.4);
    expect(rows[0]!.turns).toBe(4);
  });

  it("the tick verdict's invocations compose from the usage rows already on disk", async () => {
    await writePending(fx.repo, [
      makeEntry("COMPOSE-A", ["src/a.ts"]),
      makeEntry("COMPOSE-B", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "two-paid",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        const tag = slug === "compose-a" ? "COMPOSE-A" : "COMPOSE-B";
        const file = slug === "compose-a" ? "src/a.ts" : "src/b.ts";
        await writeAndCommit(inv.cwd, file, `${tag}\n`, `build(${tag}): ship`);
        return {
          exitCode: 0,
          stdout: "",
          stderr: "",
          usage: { model: "claude-fable-5-1", turns: 1, inputTokens: 7 },
        };
      },
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 2,
    });

    const outcome = await dispatcher.tick();
    expectShippedTags(outcome.result, ["COMPOSE-A", "COMPOSE-B"]);
    // Agreement (.claude/rules/engineering.md, "A seam gate reads what the
    // real writer wrote"): the rows the legs wrote, decoded by the reader the
    // verdict composes through, against the verdict the same tick produced.
    const rows = await readInvocationRows(join(fx.repo, ".flume"), "build");
    // Vacuity: the whole set the claim is over, not a populated prefix of it.
    expect(rows).toHaveLength(2);
    expect([...rows].map((r) => r.entryTag).sort()).toEqual([
      "COMPOSE-A",
      "COMPOSE-B",
    ]);
    expect(outcome.verdict!.invocations).toEqual(rows);
  });

  /**
   * The rows decode's own agreement case — the verdict decode's sibling, one
   * seam over. `isInvocationRow` (`src/tickVerdict.ts`) is the gate every
   * line the rows reader hands a consumer passes, and what it requires of a
   * row is exactly what `appendInvocationRow` writes on every one. Two hands
   * spelled that set until the guard's roster was keyed off
   * `TickVerdictInvocation`'s required half; the roster below is the same
   * half, so a field joining the shape joins both or the typecheck refuses
   * it.
   *
   * Both sides are the shipped ones: a real tick's own row, one field
   * removed at a time, read back through the real reader
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*). Removal is the only hand-authoring here, and it is the
   * degradation under test — a real writer cannot emit a row from before a
   * field existed.
   */
  it("the usage-row read declines a real tick's own invocation row with any field appendInvocationRow always writes removed", async () => {
    const flumeDir = join(fx.repo, ".flume");

    // The real producer. A quiet singleton tick reporting no usage at all is
    // the point: the fields below are the ones every row carries, whatever
    // the agent said.
    new Baton(flumeDir).wake("plan");
    await new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/plan-output.ts", "ok\n", "plan: derive");
      }),
      log: silent,
    }).tick();

    const produced = await readInvocationRows(flumeDir, "plan");
    expect(produced).toHaveLength(1);
    const row = produced[0]!;

    const alwaysWritten: { [K in RequiredInvocationRowField]: true } = {
      promptPath: true,
      uncommittedTracked: true,
    };
    const fields = Object.keys(alwaysWritten);

    // Non-vacuity, and the fixture reaching the whole claim: the tick really
    // wrote every field the roster names, so each removal below takes
    // something that was there.
    expect(fields.length).toBeGreaterThan(0);
    expect(Object.keys(row).sort()).toEqual(
      expect.arrayContaining([...fields].sort()),
    );

    const path = invocationsPath(flumeDir, "plan");
    for (const field of fields) {
      const short = JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
      delete short[field];
      await writeFile(path, JSON.stringify(short) + "\n", "utf8");
      expect(
        await readInvocationRows(flumeDir, "plan"),
        `a row missing ${field} is served`,
      ).toEqual([]);
    }

    // …and the same row intact decodes, so the declines above are the missing
    // field's doing rather than the file's.
    await writeFile(path, JSON.stringify(row) + "\n", "utf8");
    expect(await readInvocationRows(flumeDir, "plan")).toEqual([row]);
  });

  /**
   * What the rows read owes a relocated state root. A plain file standing at
   * the root is the one obstruction a bare stat of the rows file cannot see —
   * win32 spells an obstructed ancestor `ENOENT` at the leaf
   * (`.claude/rules/platform-facts.md`, *win32 reports a path through a
   * non-directory as not found*) — so a read keyed off that one stat reports a
   * run that is paying for agents as one that has spent nothing
   * (`src/runSpend.ts`; `.claude/rules/engineering.md`, *Loud or nothing*).
   * The descent refuses instead, naming the path that is not a directory
   * rather than the leaf it never reached.
   */
  it("the tick usage rows read refuses an obstructed state root, naming the path that is not a directory", async () => {
    const flumeDir = join(fx.repo, ".flume");
    // Non-vacuity: a row written by the real writer reads back under a sound
    // root, so the reader is serving this artifact before the obstruction is
    // put in front of it.
    await appendInvocationRow(flumeDir, "build", {
      promptPath: "rendered-prompts/sound.md",
      uncommittedTracked: [],
    });
    expect(await readInvocationRows(flumeDir, "build")).toHaveLength(1);

    const obstructed = join(flumeDir, "obstructed-root");
    await writeFile(obstructed, "not a directory\n", "utf8");
    expect(lstatSync(obstructed).isDirectory()).toBe(false);

    let caught: Error | undefined;
    try {
      await readInvocationRows(obstructed, "build");
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    expect(caught?.message).toContain("tick usage rows is unreadable");
    expect(caught?.message).toContain(
      `${obstructed} is present but is not a directory`,
    );

    // The absent arm is untouched: a root that never ticked still reads as no
    // rows, which is the reading a tick whose agents never ran depends on.
    expect(
      await readInvocationRows(join(flumeDir, "never-ticked"), "build"),
    ).toEqual([]);
  });
});

// ---------- TickVerdict timings — the tick's own non-agent cost
// (spec/loop.md "The tick verdict — one facts artifact") ----------

/**
 * `invocations[]` already says what the agent cost; these cases are the other
 * half of the same question — what the gates and the merges cost — read off
 * the verdict rather than differenced out of two timestamps.
 *
 * Both arms judge the rows against the **gate list beside them**: the timing
 * rows' gate names are compared to `gateResults`' own, so a row the engine
 * forgets to stamp or stamps under a name no gate ran under reds, and neither
 * arm restates a list of gate names by hand.
 */
describe("TickVerdict timings — gate and merge cost, measured not differenced", () => {
  /** Every gate row's gate name, in the order the verdict recorded them. */
  const gateTimingNames = (rows: readonly TickVerdictTiming[]): string[] =>
    rows.flatMap((t) => (t.kind === "gate" ? [t.gate] : []));

  /**
   * Every merge row's entry tag, in record order — `undefined` for a
   * singleton's own span, which names no entry.
   */
  const mergeTimingTags = (
    rows: readonly TickVerdictTiming[],
  ): (string | undefined)[] =>
    rows.flatMap((t) => (t.kind === "merge" ? [t.entryTag] : []));

  /** A gate that passes and records nothing else, at either stage. */
  const passing = (name: string, when: GatePhase): Gate => ({
    name,
    when,
    run: async () => ({ ok: true, message: `${name} ok` }),
  });

  it("the tick verdict carries a timing row per gate run and per merge", async () => {
    await writePending(fx.repo, [
      makeEntry("TEST-A", ["src/a.ts"]),
      makeEntry("TEST-B", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [passing("probe-commit", "afterCommit"), passing("probe-merge", "afterMerge")],
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "test-a": async (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "A\n", "build(TEST-A): ship"),
        "test-b": async (cwd) =>
          writeAndCommit(cwd, "src/b.ts", "B\n", "build(TEST-B): ship"),
      }),
      log: silent,
      maxParallel: 4,
    }).tick();

    // Non-vacuity: both spans really merged, and every gate the wave declares
    // really ran — two entries × (probe-commit, the engine-appended
    // writable-paths, probe-merge).
    expectShippedTags(outcome.result, ["TEST-A", "TEST-B"]);
    const verdict = outcome.verdict!;
    expect(verdict.gateResults).toHaveLength(6);

    // One row per gate run, named the way the gate list beside it names them.
    // Sorted: a wave carries each span as its own agent finishes, so the
    // order two clean siblings interleave in is finish order and is no part
    // of this claim.
    expect(gateTimingNames(verdict.timings).sort()).toEqual(
      verdict.gateResults.map((g) => g.gate).sort(),
    );

    // One row per merge, naming the entry whose span was carried.
    expect(mergeTimingTags(verdict.timings).sort()).toEqual([
      "TEST-A",
      "TEST-B",
    ]);

    // The milliseconds are the engine's own clock, on every row: a whole
    // number of them, and never negative.
    expect(verdict.timings).toHaveLength(8);
    for (const row of verdict.timings) {
      expect(Number.isInteger(row.ms)).toBe(true);
      expect(row.ms).toBeGreaterThanOrEqual(0);
    }

    // And never a field on the chain-authored gate row: a gate reports its
    // verdict, the engine reports what taking it cost.
    expect(verdict.gateResults.flatMap((g) => Object.keys(g))).not.toContain(
      "ms",
    );
  });

  it("a wave's ledger-refusal verdict carries the same timing rows its completing verdict would", async () => {
    await writePending(fx.repo, [makeEntry("MINE", ["src/mine.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [passing("probe-commit", "afterCommit"), passing("probe-merge", "afterMerge")],
    });

    // The refusal siblings' own mid-wave corruption: unparseable bytes land on
    // trunk after this wave's decide-read and before the ledger rewrite's own
    // read, so the pick and every gate are clean and only the rewrite refuses.
    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        mine: async (cwd) => {
          await commitEntryFile(
            fx.repo,
            entryFileName("CORRUPT"),
            "{ corrupted mid-wave, not json",
          );
          await writeAndCommit(cwd, "src/mine.ts", "ok\n", "build(MINE): ship");
        },
      }),
      log: silent,
    }).tick();

    // Non-vacuity: this is the refusal leg's verdict — the completing leg
    // never summarizes a wave this way — over a span that really shipped and
    // really ran its gates.
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");
    const verdict = outcome.verdict!;
    expect(verdict.shippedTags).toEqual([]);
    expect(verdict.summary).toContain("pending-ledger rewrite refused");
    expect(verdict.gateResults).toHaveLength(3);

    // The claim: the thrown verdict carries the rows the completing sibling's
    // would — one per gate run, one for the merge — rather than losing them
    // with the return that never happened.
    expect(gateTimingNames(verdict.timings)).toEqual(
      verdict.gateResults.map((g) => g.gate),
    );
    expect(mergeTimingTags(verdict.timings)).toEqual(["MINE"]);
    expect(verdict.timings).toHaveLength(4);
  });
});

describe("Uncommitted tracked edits ride the tick verdict (spec/loop.md 'Tip verify — one writer per branch, absorption at the merge')", () => {
  it("a tick that commits nothing reports the tracked paths it modified before teardown", async () => {
    // A tracked path the default porcelain form would double-quote. The
    // report has to name the path as it sits on disk, not git's escaped
    // spelling of it — the same `-z` requirement every other listing reader
    // in `src/git.ts` carries.
    await writeAndCommit(
      fx.repo,
      "src/needs quoting.ts",
      "// seed\n",
      "seed: a path the default porcelain form quotes",
    );
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    // Real work, never committed: exactly the shape teardown destroys.
    const agent = singleAgent(async (cwd) => {
      await writeFile(join(cwd, "src", "seed.ts"), "// edited, never committed\n");
      await writeFile(join(cwd, "src", "needs quoting.ts"), "// also uncommitted\n");
      await writeFile(join(cwd, "scratch.txt"), "untracked scratch\n");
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
    expect(outcome.verdict!.noCommit).toBe("clean-exit");
    // Vacuity pin: an agent ran, so there is a row for the assertion below
    // to be about.
    const rows = outcome.verdict!.invocations;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.uncommittedTracked).toEqual([
      "src/needs quoting.ts",
      "src/seed.ts",
    ]);
    // Untracked output is not a loss the tick can be said to have modified
    // away from — and a real worktree's untracked set is build noise.
    expect(rows[0]!.uncommittedTracked).not.toContain("scratch.txt");
    // Before teardown, and provably so: the worktree those paths lived in
    // no longer exists by the time the verdict is readable.
    expect(existsSync(join(fx.repo, ".flume", "worktrees", "plan"))).toBe(false);
  });

  it("a tick that left no tracked modification reports an empty set", async () => {
    await writePending(fx.repo, [makeEntry("TEST-CLEAN", ["src/clean.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "test-clean": async (cwd) => {
        await writeAndCommit(cwd, "src/clean.ts", "shipped\n", "build(TEST-CLEAN): ship");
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

    expect(outcome.result?.shippedTags).toEqual(["TEST-CLEAN"]);
    const rows = outcome.verdict!.invocations;
    expect(rows).toHaveLength(1);
    // Present and empty, not absent: "nothing was lost" is a fact the tick
    // states, and an absent key would read the same as a read that never ran.
    expect(rows[0]!.uncommittedTracked).toEqual([]);
    expect("uncommittedTracked" in rows[0]!).toBe(true);
  });

  it("under fanout each entry's leftovers ride that entry's own invocation row", async () => {
    await writePending(fx.repo, [
      makeEntry("TEST-A", ["src/a.ts"]),
      makeEntry("TEST-B", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "test-a": async (cwd) => {
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(TEST-A): ship");
        // Half-finished follow-on work the agent never committed.
        await writeFile(join(cwd, "src", "seed.ts"), "// A's leftovers\n");
      },
      "test-b": async (cwd) => {
        await writeAndCommit(cwd, "src/b.ts", "from-B\n", "build(TEST-B): ship");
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

    // Sorted: a wave carries each span as its own agent finishes
    // (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
    // teardown"), so the order two clean siblings reach trunk in is finish
    // order and is no part of this case.
    expectShippedTags(outcome.result, ["TEST-A", "TEST-B"]);
    const byTag = new Map(
      outcome.verdict!.invocations.map((i) => [i.entryTag, i.uncommittedTracked]),
    );
    expect(byTag.size).toBe(2);
    // Each worktree is read on its own — a sibling's clean tree never
    // launders the entry that actually lost work, and vice versa.
    expect(byTag.get("TEST-A")).toEqual(["src/seed.ts"]);
    expect(byTag.get("TEST-B")).toEqual([]);
  });
});


describe("The rendered prompt is persisted before the agent runs (spec/prompt.md)", () => {
  /**
   * Files under the rendered-prompts dir, or [] when it is absent — raw disk,
   * through the engine's own path so the directory's name is not spelled here.
   * Deliberately not `renderedPromptNames`: this is the independent view the
   * real listing is agreed against below, and a case that read the listing to
   * prove the listing would pin nothing.
   */
  async function renderedFiles(): Promise<string[]> {
    const dir = renderedPromptsDir(join(fx.repo, ".flume"));
    return existsSync(dir) ? readdir(dir) : [];
  }

  it("singleton: the file the row names holds the exact bytes the agent was handed, and exists before invoke is called", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    await writeFile(
      join(fx.configDir, "prompt.md"),
      "digest: !`printf 'live-%s' rendered`\nnon-ascii: —\n",
      "utf8",
    );
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let handed: string | undefined;
    let onDiskAtInvoke: string[] = [];
    let bytesAtInvoke: string | undefined;
    const agent: Agent = {
      name: "captures-prompt",
      async invoke(inv) {
        handed = inv.prompt;
        // The record is durable before the agent starts, not after it ends.
        onDiskAtInvoke = await renderedFiles();
        if (onDiskAtInvoke.length === 1) {
          bytesAtInvoke = await readFile(
            join(fx.repo, ".flume", "rendered-prompts", onDiskAtInvoke[0]!),
            "utf8",
          );
        }
        await writeAndCommit(inv.cwd, "src/out.ts", "x\n", "plan: derive");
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
    expect(outcome.result?.committed).toBe(true);

    // Non-vacuous: the real renderer produced a prompt with the inline-exec
    // digest resolved, and that is what reached the agent.
    expect(handed).toBeDefined();
    expect(handed).toContain("digest: live-rendered");
    expect(handed).toContain("<harness>");

    const row = outcome.verdict!.invocations[0]!;
    // The row's path read by the reader that resolves it, not by a prefix
    // spelled again here: the stamp-and-key filename is this case's claim,
    // the prefix is the seam's.
    expect(renderedPromptName(row.promptPath)).toMatch(/^[^/]+-plan\.md$/);
    const recorded = await readFile(
      join(fx.repo, ".flume", row.promptPath),
      "utf8",
    );
    // Agreement: the real writer's bytes through the real reader — the
    // file the verdict names is byte-identical to `inv.prompt`.
    expect(recorded).toBe(handed);
    expect(onDiskAtInvoke).toEqual([renderedPromptName(row.promptPath)]);
    expect(bytesAtInvoke).toBe(handed);
  });

  /**
   * The seam under the two cases around it. `recordRenderedPrompt`
   * (`src/tickAttempt.ts`) composes the row's `promptPath` and
   * `renderedPromptName` resolves it back to a file in this directory, and
   * that resolution is the whole of the trim's argument: a prefix respelled
   * on one side leaves every retained row naming a file the trim cannot
   * match, and the tick that just ran loses the record of what it sent. So
   * the real writer's own output is driven through the real reader — a real
   * tick's verdict row, handed to the real retention call — rather than
   * either side being spelled again here
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*).
   */
  it("a real tick's verdict row names a rendered prompt the retention reader resolves", async () => {
    const flumeDir = join(fx.repo, ".flume");
    new Baton(flumeDir).wake("plan");
    await writeFile(join(fx.configDir, "prompt.md"), "plan: derive\n", "utf8");
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/out.ts", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: one real invocation, and the file it wrote is still there
    // — the tick's own verdict write already trimmed this directory against
    // the row below, so the seam has been driven once before it is read.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.verdict!.invocations).toHaveLength(1);
    const row = outcome.verdict!.invocations[0]!;
    const onDisk = await renderedFiles();
    expect(onDisk).toHaveLength(1);

    // Agreement: `renderedPromptName` — the reader `flume status` counts a
    // run's outstanding agents through (`src/runSpend.ts`) and the trim below
    // resolves by — names exactly the file the writer left.
    expect(renderedPromptName(row.promptPath)).toBe(onDisk[0]);

    // And the retention call keeps it while the row names it…
    // Opened through the row's own path, the way every reader of a verdict
    // reaches the record it names.
    const kept = join(flumeDir, row.promptPath);
    await trimRenderedPrompts(flumeDir, new Set([row.promptPath]));
    expect(existsSync(kept)).toBe(true);

    // …where a retained set naming nothing takes it, so the keep above was
    // this row resolving and not a trim that spares everything.
    await trimRenderedPrompts(flumeDir, new Set());
    expect(existsSync(kept)).toBe(false);
  });

  /**
   * The listing's own half of that seam. `renderedPromptNames` selects on the
   * extension the writer composes into the name, and it is the listing `flume
   * status` counts a run's outstanding agents from (`src/runSpend.ts`) and the
   * trim iterates — so a writer that stopped spelling that extension would
   * leave every prompt on disk and invisible to both, with no reader failing.
   * The real writer's file is read back through the real listing, against raw
   * disk as the independent view.
   */
  it("the rendered-prompt listing returns the file a real tick's writer left", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const row = await tickRenderingPrompt("plan", "src/listed.ts");

    // Non-vacuity: the writer left exactly one file, and the row it reported
    // names that file — so the listing below has something to find.
    const onDisk = await renderedFiles();
    expect(onDisk).toHaveLength(1);
    expect(renderedPromptName(row.promptPath)).toBe(onDisk[0]);

    // Agreement: the listing returns it, rather than a subset its own filter
    // dropped.
    expect(await renderedPromptNames(flumeDir)).toEqual(onDisk);
  });

  it("fanout: each entry's row names its own file, and each file matches the prompt that entry's agent received", async () => {
    const entries = [
      makeEntry("REC-A", ["src/a.ts"]),
      makeEntry("REC-B", ["src/b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");
    await writeFile(join(fx.configDir, "prompt.md"), "entry: {{TAG}}\n", "utf8");
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
      promptArgs: (ctx) => ({ TAG: ctx.assignedEntry!.tag }),
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const handed = new Map<string, string>();
    const agent: Agent = {
      name: "captures-per-entry",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        const file = slug === "rec-a" ? "src/a.ts" : "src/b.ts";
        handed.set(slug, inv.prompt);
        await writeAndCommit(inv.cwd, file, `${slug}\n`, `build: ${slug}`);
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
    // Sorted: a wave carries each span as its own agent finishes
    // (spec/worktrees.md, "Fanout and worktrees — provisioning, isolation,
    // teardown"), so the order two clean siblings reach trunk in is finish
    // order and is no part of this case.
    expectShippedTags(outcome.result, ["REC-A", "REC-B"]);
    expect(handed.size).toBe(2);

    const rows = outcome.verdict!.invocations;
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.promptPath)).size).toBe(2);
    for (const row of rows) {
      const slug = row.entryTag!.toLowerCase();
      expect(renderedPromptName(row.promptPath)).toMatch(
        new RegExp(`^[^/]+-${slug}\\.md$`),
      );
      const recorded = await readFile(
        join(fx.repo, ".flume", row.promptPath),
        "utf8",
      );
      expect(recorded).toContain(`entry: ${row.entryTag}`);
      expect(recorded).toBe(handed.get(slug));
    }
    expect((await renderedFiles()).length).toBe(2);
  });

  it("declined and render-refused ticks write nothing: the record exists iff an agent ran", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const chain: Chain = {
      phases: [
        makePhase({
          name: "plan",
          concurrency: "singleton",
          shouldRun: () => false,
        }),
      ],
      humanOnly: [],
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });
    const declined = await dispatcher.tick();
    expect(declined.declined).toBe(true);
    expect(declined.verdict?.invocations).toEqual([]);
    expect(await renderedFiles()).toEqual([]);

    // render-refused: the span fails, the agent never runs, no file.
    new Baton(join(fx.repo, ".flume")).wake("plan");
    await writeFile(join(fx.configDir, "prompt.md"), "digest: !`exit 3`\n", "utf8");
    const refusing = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });
    const refused = await refusing.tick();
    expect(refused.noCommit).toBe("render-refused");
    expect(refused.verdict?.invocations).toEqual([]);
    expect(await renderedFiles()).toEqual([]);
  });

  it("the longest tag parsePendingQueue accepts yields a filename within NAME_MAX — the schema's ceiling driven through the real writer", async () => {
    const tag = "A".repeat(TAG_MAX_LENGTH);
    await writePending(fx.repo, [makeEntry(tag, ["src/tag-len.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      [worktreeDirName(tag)]: async (cwd) => {
        await writeAndCommit(cwd, "src/tag-len.ts", "ok\n", "build: ship");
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
    expect(outcome.result?.shippedTags).toEqual([tag]);
    const row = outcome.verdict!.invocations[0]!;
    expect(basename(row.promptPath).length).toBeLessThanOrEqual(255);
    expect(existsSync(join(fx.repo, ".flume", row.promptPath))).toBe(true);
  });
});

describe("PriorAttempt anchoring — exported priorAttemptPath/slugify, headSha/at on every variant (spec/loop.md 'Prior-outcome feedback to the retrying tick')", () => {
  it("src/index.ts re-exports the same slugify/priorAttemptPath functions, not second copies", () => {
    expect(indexSlugify).toBe(slugify);
    expect(indexPriorAttemptPath).toBe(priorAttemptPath);
  });

  it("priorAttemptPath(flumeDir, ref) sits under the ref's own keyspace directory inside priorAttemptsDir(flumeDir)", () => {
    const flumeDir = join(fx.repo, ".flume");
    const tag = "Weird.Tag_Name(1)";
    // The two keyspaces are two directories, so an identity that slugs alike
    // in both still names two files.
    expect(dirname(priorAttemptPath(flumeDir, entryRef(tag)))).toBe(
      join(priorAttemptsDir(flumeDir), "entry"),
    );
    expect(dirname(priorAttemptPath(flumeDir, phaseRef(tag)))).toBe(
      join(priorAttemptsDir(flumeDir), "phase"),
    );
    expect(priorAttemptPath(flumeDir, entryRef(tag))).not.toBe(
      priorAttemptPath(flumeDir, phaseRef(tag)),
    );
  });

  it("priorAttemptPath(flumeDir, tag) matches the path the dispatcher itself reads/writes for a fanout entry's record", async () => {
    // A tag exercising real slugification (uppercase, '.', '_', '(', ')' —
    // all TAG_PATTERN-legal but none of them slug-safe on their own).
    const tag = "Weird.Tag_Name(1)";
    await writePending(fx.repo, [makeEntry(tag, ["src/o.ts"])]);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const failing: Gate = {
      name: "revert-gate",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "no" };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [failing],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "fanout-agent",
      async invoke(inv) {
        await writeAndCommit(inv.cwd, "src/o.ts", "x\n", "build: attempt");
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

    const flumeDir = join(fx.repo, ".flume");
    const derived = priorAttemptPath(flumeDir, entryRef(tag));
    expect(derived).toBe(
      join(flumeDir, "prior-attempts", "entry", `${slugify(tag)}.json`),
    );
    expect(existsSync(derived)).toBe(true);
    expect(JSON.parse(await readFile(derived, "utf8")).mode).toBe(
      "gate-revert",
    );
  });

  it("priorAttemptPath(flumeDir, phase.name) matches the path the dispatcher itself reads/writes for a singleton phase's record", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const agent: Agent = {
      name: "bailing-singleton",
      async invoke() {
        return { exitCode: 0, stdout: "bailed\n", stderr: "" };
      },
    };
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    const flumeDir = join(fx.repo, ".flume");
    const derived = priorAttemptPath(flumeDir, phaseRef("plan"));
    expect(existsSync(derived)).toBe(true);
    expect(derived).toBe(join(flumeDir, "prior-attempts", "phase", "plan.json"));
  });

  /**
   * None of the five modes below land anything on trunk (afterCommit
   * gate-revert and tip-moved both revert/discard on the private worktree
   * branch; clean-exit/platform-preempt/render-refused never commit at
   * all) — so `headSha` on every one of them is the pre-tick trunk tip.
   */
  it("gate-revert record carries headSha (pre-tick trunk tip) and a self-consistent ISO at", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const failing: Gate = {
      name: "revert-gate",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "no" };
      },
    };
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [failing],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/o.ts", "x\n", "plan: attempt");
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    const record = JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
        "utf8",
      ),
    );
    expect(record.mode).toBe("gate-revert");
    expect(record.headSha).toBe(preHead);
    expect(new Date(record.at).toISOString()).toBe(record.at);
  });

  it("clean-exit record carries headSha (pre-tick trunk tip) and a self-consistent ISO at", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "bailing-singleton",
      async invoke() {
        return { exitCode: 0, stdout: "BAILED: no.\n", stderr: "" };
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

    const record = JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
        "utf8",
      ),
    );
    expect(record.mode).toBe("clean-exit");
    expect(record.headSha).toBe(preHead);
    expect(new Date(record.at).toISOString()).toBe(record.at);
  });

  it("platform-preempt record carries headSha (pre-tick trunk tip) and a self-consistent ISO at", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "preempted-singleton",
      async invoke() {
        return { exitCode: 137, stdout: "", stderr: "Killed" };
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

    const record = JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
        "utf8",
      ),
    );
    expect(record.mode).toBe("platform-preempt");
    expect(record.headSha).toBe(preHead);
    expect(new Date(record.at).toISOString()).toBe(record.at);
  });

  it("render-refused record carries headSha (pre-tick trunk tip) and a self-consistent ISO at", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");
    await writeFile(
      join(fx.configDir, "prompt.md"),
      "digest: !`echo boom-detail 1>&2; exit 3`\n",
      "utf8",
    );
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "never-invoked",
      async invoke() {
        throw new Error("must not be invoked — render refused first");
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

    const record = JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
        "utf8",
      ),
    );
    expect(record.mode).toBe("render-refused");
    expect(record.headSha).toBe(preHead);
    expect(new Date(record.at).toISOString()).toBe(record.at);
  });

  it("tip-moved record carries headSha (pre-tick trunk tip) and a self-consistent ISO at", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent: Agent = {
      name: "rewriting-singleton",
      async invoke(inv) {
        // Rewrite the worktree branch out from under itself — the only way
        // this leg refuses (spec/worktrees.md "Singleton runs in a
        // worktree").
        await exec("git", ["checkout", "--orphan", "rewritten"], {
          cwd: inv.cwd,
        });
        await exec("git", ["reset", "--hard"], { cwd: inv.cwd });
        await writeAndCommit(inv.cwd, "src/o.ts", "x\n", "plan: attempt");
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
    expect(outcome.tipMoved).toBe(true);

    const record = JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
        "utf8",
      ),
    );
    expect(record.mode).toBe("tip-moved");
    expect(record.headSha).toBe(preHead);
    expect(new Date(record.at).toISOString()).toBe(record.at);
  });
});

describe("PriorAttempt keyspace + the wave's stale-record clear (spec/loop.md 'No false signal')", () => {
  const revertGate: Gate = {
    name: "revert-gate",
    when: "afterCommit",
    async run() {
      return { ok: false, message: "no" };
    },
  };

  const buildDispatcher = (agent: Agent, gates: Gate[] = []): Dispatcher =>
    new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout", gates })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

  /** Commits each named entry's own declared file, so the wave reaches its gates. */
  const committingAgent = (slugs: string[]): Agent =>
    fanoutAgent(
      Object.fromEntries(
        slugs.map((slug) => [
          slug,
          async (cwd: string) => {
            await writeAndCommit(cwd, `src/${slug}.ts`, "x\n", `build: ${slug}`);
          },
        ]),
      ),
    );

  /** Exits clean without committing — a clean-exit, so nothing ships. */
  const bailingAgent = (slugs: string[]): Agent =>
    fanoutAgent(Object.fromEntries(slugs.map((slug) => [slug, async () => {}])));

  const entryFor = (slug: string): PendingEntry =>
    makeEntry(slug.toUpperCase(), [`src/${slug}.ts`]);

  /**
   * Run one wave over `slugs` under a gate that reverts every commit, so the
   * real writer leaves a gate-revert record under each entry's key. Returns
   * once those records are on disk.
   */
  const waveLeavingRecords = async (slugs: string[]): Promise<void> => {
    await writePending(fx.repo, slugs.map(entryFor));
    new Baton(join(fx.repo, ".flume")).wake("build");
    await buildDispatcher(committingAgent(slugs), [revertGate]).tick();
    for (const slug of slugs) {
      expect(
        existsSync(priorAttemptPath(join(fx.repo, ".flume"), entryRef(slug))),
      ).toBe(true);
    }
  };

  it("a prior-attempt record names the keyspace its key belongs to", async () => {
    const flumeDir = join(fx.repo, ".flume");

    // Fanout: the record is filed under the entry's tag slug.
    await waveLeavingRecords(["keyed-entry"]);
    const entryRecord = JSON.parse(
      await readFile(priorAttemptPath(flumeDir, entryRef("KEYED-ENTRY")), "utf8"),
    ) as Record<string, unknown>;
    expect(entryRecord.mode).toBe("gate-revert");
    expect(entryRecord.key).toBe("entry");

    // Singleton: the record is filed under the phase name. Same writer, and
    // the key's own text is the only thing that differs on disk — which is
    // exactly why the keyspace has to be stated rather than read off it.
    new Baton(flumeDir).wake("plan");
    await new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "bailing-singleton",
        async invoke() {
          return { exitCode: 0, stdout: "bailed\n", stderr: "" };
        },
      },
      log: silent,
    }).tick();
    const phaseRecord = JSON.parse(
      await readFile(priorAttemptPath(flumeDir, phaseRef("plan")), "utf8"),
    ) as Record<string, unknown>;
    expect(phaseRecord.mode).toBe("clean-exit");
    expect(phaseRecord.key).toBe("phase");
  });

  it("a wave clears a prior-attempt record whose entry tag the queue no longer carries", async () => {
    const flumeDir = join(fx.repo, ".flume");
    await waveLeavingRecords(["stale-one", "live-one"]);

    // STALE-ONE leaves the queue without ever shipping — a plan tick
    // retiring it, a human editing the ledger. Its record can never be read
    // on its own terms again.
    await writePending(fx.repo, [entryFor("live-one")]);
    new Baton(flumeDir).wake("build");
    await buildDispatcher(bailingAgent(["live-one"])).tick();

    expect(existsSync(priorAttemptPath(flumeDir, entryRef("STALE-ONE")))).toBe(false);
    // The entry still queued keeps its record — the clear is keyed on the
    // queue, not on age.
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("LIVE-ONE")))).toBe(true);
  });

  it("a wave leaves a phase-keyed prior-attempt record standing", async () => {
    const flumeDir = join(fx.repo, ".flume");
    await waveLeavingRecords(["retired-one", "live-one"]);

    // A singleton phase's own record, filed under a phase name the queue
    // never carries — indistinguishable from a retired tag by key text.
    new Baton(flumeDir).wake("plan");
    await new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", concurrency: "singleton" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "bailing-singleton",
        async invoke() {
          return { exitCode: 0, stdout: "bailed\n", stderr: "" };
        },
      },
      log: silent,
    }).tick();
    expect(existsSync(priorAttemptPath(flumeDir, phaseRef("plan")))).toBe(true);

    await writePending(fx.repo, [entryFor("live-one")]);
    new Baton(flumeDir).wake("build");
    await buildDispatcher(bailingAgent(["live-one"])).tick();

    // The sweep ran on this wave — the retired tag's record is gone …
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("RETIRED-ONE")))).toBe(false);
    // … and the phase's record survived it intact.
    expect(existsSync(priorAttemptPath(flumeDir, phaseRef("plan")))).toBe(true);
    const phaseRecord = JSON.parse(
      await readFile(priorAttemptPath(flumeDir, phaseRef("plan")), "utf8"),
    ) as Record<string, unknown>;
    expect(phaseRecord.key).toBe("phase");
    expect(phaseRecord.mode).toBe("clean-exit");
  });

  it("the tick verdict reports the prior-attempt keys the wave cleared", async () => {
    const flumeDir = join(fx.repo, ".flume");
    await writePending(fx.repo, [
      entryFor("stale-a"),
      entryFor("stale-b"),
      entryFor("live-one"),
    ]);
    new Baton(flumeDir).wake("build");
    const first = await buildDispatcher(
      committingAgent(["stale-a", "stale-b", "live-one"]),
      [revertGate],
    ).tick();
    // Nothing had left the queue yet, so the field is absent rather than
    // an empty list — a wave that cleared nothing claims nothing.
    expect(first.verdict?.clearedPriorAttempts).toBeUndefined();

    await writePending(fx.repo, [entryFor("live-one")]);
    new Baton(flumeDir).wake("build");
    const second = await buildDispatcher(bailingAgent(["live-one"])).tick();

    // Named by the same key `TickContext.priorAttempts` files them under,
    // keyspace included — one vocabulary for the record across both surfaces.
    expect(second.verdict?.clearedPriorAttempts).toEqual([
      `entry:${slugify("STALE-A")}`,
      `entry:${slugify("STALE-B")}`,
    ]);
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("LIVE-ONE")))).toBe(true);
  });
});

describe("TickContext.pickable / priorAttempts — dispatcher-computed facts a hook reads instead of re-deriving (spec/chain.md 'What a hook receives')", () => {
  it("singleton shouldRun's TickContext.pickable agrees with the next fanout tick's own selection", async () => {
    const entries: PendingEntry[] = [
      makeEntry("OPEN-A", ["src/a.ts"]),
      makeEntry("OPEN-B", ["src/b.ts"]),
      {
        ...makeEntry("BLOCKED", ["src/c.ts"]),
        gate: { kind: "blockedBy", tags: ["OPEN-A"] },
      },
      {
        ...makeEntry("PARKED", ["src/d.ts"]),
        gate: { kind: "parked", reason: "human needed" },
      },
    ];
    await writePending(fx.repo, entries);

    let capturedPickable: readonly PendingEntry[] | undefined;
    const planPhase = makePhase({
      name: "plan",
      concurrency: "singleton",
      // Declines every time — this test only wants the selection the
      // dispatcher handed the hook, not a committed tick.
      shouldRun: (ctx) => {
        capturedPickable = ctx.pickable;
        return false;
      },
    });
    const buildPhase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [planPhase, buildPhase], humanOnly: [] };

    new Baton(join(fx.repo, ".flume")).wake("plan");
    const planDispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });
    await planDispatcher.tick();

    expect(capturedPickable).toBeDefined();
    expect(capturedPickable!.map((e) => e.tag).sort()).toEqual([
      "OPEN-A",
      "OPEN-B",
    ]);

    new Baton(join(fx.repo, ".flume")).wake("build");
    const buildAgent = fanoutAgent({
      "open-a": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "a\n", "build(OPEN-A): ship"),
      "open-b": (cwd) =>
        writeAndCommit(cwd, "src/b.ts", "b\n", "build(OPEN-B): ship"),
    });
    const buildDispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: buildAgent,
      log: silent,
    });
    const outcome = await buildDispatcher.tick();

    // The next fanout tick's own selection ships exactly the tags the
    // singleton hook's ctx.pickable named — the two reads cannot disagree
    // because both are the same `selectBatch` computation over the same
    // on-disk pending.json.
    expectShippedTags(
      outcome.result,
      capturedPickable!.map((e) => e.tag),
    );
  });

  it("TickContext.priorAttempts is keyed by keyspace and identity as the on-disk layout is, and a corrupt record reads as absent", async () => {
    const entries: PendingEntry[] = [makeEntry("SHIPS", ["src/ships.ts"])];
    await writePending(fx.repo, entries);

    const flumeDir = join(fx.repo, ".flume");
    await mkdir(join(flumeDir, "prior-attempts", "entry"), { recursive: true });
    const validRecord: PriorAttempt = {
      mode: "clean-exit",
      spanBase: "1".repeat(40),
      spanHead: "1".repeat(40),
      finalMessage: "off-writablePaths edit",
      key: "entry",
      keyedAs: slugify("SHIPS"),
      declaredAs: entryDeclaredKey(entries[0]!),
      headSha: "0".repeat(40),
      at: "2024-01-01T00:00:00.000Z",
    };
    // Written where the dispatcher itself would put it: under the entry
    // keyspace's own directory, at the slug it derives from the tag — not
    // the raw tag, and not the flat dir the two keyspaces used to share.
    await writeFile(
      join(flumeDir, "prior-attempts", "entry", `${slugify("SHIPS")}.json`),
      JSON.stringify(validRecord),
    );
    // Malformed JSON — PriorAttemptStore.read's own tolerance ("a garbled
    // record must not crash the tick") should drop this key, not surface it or
    // throw.
    await writeFile(
      join(flumeDir, "prior-attempts", "entry", "corrupt.json"),
      "{ not valid json",
    );

    let captured: ReadonlyMap<string, PriorAttempt> | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      shouldRun: (ctx) => {
        captured = ctx.priorAttempts;
        return false;
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    new Baton(flumeDir).wake("build");
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({}),
      log: silent,
    });
    await dispatcher.tick();

    expect(captured).toBeDefined();
    expect(captured!.get(`entry:${slugify("SHIPS")}`)).toEqual(validRecord);
    // The identity alone is not a key: the keyspace rides it.
    expect(captured!.has(slugify("SHIPS"))).toBe(false);
    expect(captured!.has("entry:corrupt")).toBe(false);
    expect(captured!.size).toBe(1);
  });

  /**
   * Drop `records` (raw JSON, whatever shape) under the phase keyspace's own
   * directory and return the `TickContext.priorAttempts` map a phase hook is
   * handed for them — the only surface a chain reads a record through. Phase-
   * keyed throughout: these stems name no queue entry, and the wave's stale
   * sweep retires entry-keyed records whose tag the queue no longer carries.
   */
  const priorAttemptsSeenBy = async (
    records: Record<string, unknown>,
  ): Promise<ReadonlyMap<string, PriorAttempt>> => {
    await writePending(fx.repo, [makeEntry("SHIPS", ["src/ships.ts"])]);
    const flumeDir = join(fx.repo, ".flume");
    await mkdir(join(flumeDir, "prior-attempts", "phase"), { recursive: true });
    for (const [key, rec] of Object.entries(records)) {
      await writeFile(
        join(flumeDir, "prior-attempts", "phase", `${key}.json`),
        JSON.stringify(rec),
      );
    }

    let captured: ReadonlyMap<string, PriorAttempt> | undefined;
    const chain: Chain = {
      phases: [
        makePhase({
          name: "build",
          concurrency: "fanout",
          shouldRun: (ctx) => {
            captured = ctx.priorAttempts;
            return false;
          },
        }),
      ],
      humanOnly: [],
    };
    new Baton(flumeDir).wake("build");
    await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({}),
      log: silent,
    }).tick();
    expect(captured).toBeDefined();
    return captured!;
  };

  it("a record carrying a recognized `mode` but no `headSha` is absent from `TickContext.priorAttempts`, the degrade an unrecognized `mode` already earns", async () => {
    const captured = await priorAttemptsSeenBy({
      "un-anchored": { mode: "clean-exit", finalMessage: "no anchor", key: "phase", keyedAs: "un-anchored", at: "2024-01-01T00:00:00.000Z" },
      "bad-mode": { mode: "who-knows", headSha: "0".repeat(40), key: "phase", keyedAs: "bad-mode", at: "2024-01-01T00:00:00.000Z" },
    });

    // The un-anchored record is refused exactly as the unrecognized-mode one
    // is: a chain reading `headSha` off a `priorAttempts` value never gets
    // `undefined` through a field the type declares required.
    expect(captured.has("phase:un-anchored")).toBe(false);
    expect(captured.has("phase:bad-mode")).toBe(false);
    expect(captured.size).toBe(0);
  });

  it("a record missing only `at` is refused too — the anchor is both fields", async () => {
    const captured = await priorAttemptsSeenBy({
      "no-at": { mode: "tip-moved", expectedTip: "a".repeat(40), observedTip: "b".repeat(40), key: "phase", keyedAs: "no-at", headSha: "0".repeat(40) },
    });

    expect(captured.has("phase:no-at")).toBe(false);
    expect(captured.size).toBe(0);
  });

  it("an anchored record of each union variant still reads back, so the refusal is not swallowing the map", async () => {
    // `key: "phase"` on every arm, matching the directory the helper writes
    // them to: these stems name no queue entry, and the wave's stale sweep
    // retires entry-keyed records whose tag the queue no longer carries — a
    // keyspace this test is not about would delete its own subject before the
    // hook ever sees it.
    const anchor = {
      key: "phase",
      headSha: "0".repeat(40),
      at: "2024-01-01T00:00:00.000Z",
    } as const;
    // One record per arm of the union, so a refusal that over-fired on any
    // single variant's own fields shows up as a missing key rather than
    // hiding behind a sibling that happened to survive. Each `keyedAs` is
    // the record's own stem, which the keyspace then prefixes into the map
    // key a hook looks it up by.
    const anchored: Record<string, PriorAttempt> = {
      "gate-revert": { mode: "gate-revert", when: "afterCommit", gate: "tsc", message: "failed", diffStat: " src/a.ts | 1 +", keyedAs: "gate-revert", ...anchor },
      "clean-exit": { mode: "clean-exit", spanBase: "1".repeat(40), spanHead: "1".repeat(40), finalMessage: "off-writablePaths edit", keyedAs: "clean-exit", ...anchor },
      "platform-preempt": { mode: "platform-preempt", failureClass: "rate-limit", keyedAs: "platform-preempt", ...anchor },
      "render-refused": { mode: "render-refused", failures: "! `git log`: exit 128", keyedAs: "render-refused", ...anchor },
      "tip-moved": { mode: "tip-moved", expectedTip: "a".repeat(40), observedTip: "b".repeat(40), keyedAs: "tip-moved", ...anchor },
      "not-shipped": { mode: "not-shipped", mergedSha: "c".repeat(40), touchedPaths: ["src/a.ts"], keyedAs: "not-shipped", ...anchor },
    };

    const captured = await priorAttemptsSeenBy(anchored);

    expect(Object.keys(anchored).length).toBe(6);
    for (const [key, rec] of Object.entries(anchored)) {
      expect(captured.get(`phase:${key}`)).toEqual(rec);
    }
    expect(captured.size).toBe(6);
  });

});

describe("TickResult.pickableAfter / entries — dispatcher-computed facts a handoff reads instead of re-deriving (spec/chain.md 'What a hook receives')", () => {
  it("pickableAfter is pendingAfter filtered by the same verdict as TickContext.pickable, taken post-tick", async () => {
    await writePending(fx.repo, [
      makeEntry("OPEN-A", ["src/a.ts"]),
      {
        ...makeEntry("BLOCKED-B", ["src/b.ts"]),
        gate: { kind: "blockedBy", tags: ["OPEN-A"] },
      },
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "open-a": (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "a\n", "build(OPEN-A): ship"),
      }),
      log: silent,
    });
    const outcome = await dispatcher.tick();

    // OPEN-A shipped and left pendingAfter; BLOCKED-B's dependency is gone,
    // so it is pickable in the exact post-tick state pickableAfter reads.
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual([
      "BLOCKED-B",
    ]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual([
      "BLOCKED-B",
    ]);
    expect(outcome.result?.flumeDir).toBe(join(fx.repo, ".flume"));
    expect(outcome.result?.configDir).toBe(fx.configDir);

    // Proven against a fresh tick's own pre-tick `ctx.pickable` over the same
    // on-disk pending.json, never a second `selectBatch` call inlined here —
    // the same agreement shape as the singleton/fanout pair above.
    let capturedPickable: readonly PendingEntry[] | undefined;
    new Baton(join(fx.repo, ".flume")).wake("build");
    const nextPhase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shouldRun: (ctx) => {
        capturedPickable = ctx.pickable;
        return false;
      },
    });
    const nextChain: Chain = { phases: [nextPhase], humanOnly: [] };
    const nextDispatcher = new Dispatcher({
      chainLoader: staticLoader(nextChain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({}),
      log: silent,
    });
    await nextDispatcher.tick();

    expect(capturedPickable).toBeDefined();
    expect(capturedPickable!.map((e) => e.tag)).toEqual(
      outcome.result?.pickableAfter.map((e) => e.tag),
    );
  });

  it("a fanout wave with a shipped entry and a clean-exit sibling reports that sibling's mode in entries[] while shippedTags/noCommit stay the existing wave-summary shape", async () => {
    await writePending(fx.repo, [
      makeEntry("SHIPS", ["src/a.ts"]),
      makeEntry("BAILS", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        ships: (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "a\n", "build(SHIPS): ship"),
        // Clean exit, no commit — the clean-exit leg.
        bails: async () => {},
      }),
      log: silent,
      maxParallel: 4,
    });
    const outcome = await dispatcher.tick();

    // The existing wave-summary shape is unchanged: a sibling shipped, so the
    // wave-level noCommit reads absent even though BAILS exited clean.
    expect(outcome.result?.shippedTags).toEqual(["SHIPS"]);
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.noCommit).toBeUndefined();
    expect(outcome.noCommit).toBeUndefined();

    const entries = outcome.result?.entries;
    expect(entries).toBeDefined();
    // Non-vacuity: both entries this wave provisioned are actually present,
    // not just the shipped one.
    expect(entries!.map((e) => e.tag).sort()).toEqual(["BAILS", "SHIPS"]);
    const byTag = new Map(entries!.map((e) => [e.tag, e]));
    expect(byTag.get("SHIPS")).toEqual({
      tag: "SHIPS",
      extension: {},
      committed: true,
      shipped: true,
      reverted: false,
      mergeOutcome: "merged",
    });
    // A clean exit never reached a merge stage and captured no footprint, so
    // it carries no merge outcome at all — absence is "nothing to merge".
    expect(byTag.get("BAILS")).toEqual({
      tag: "BAILS",
      extension: {},
      committed: false,
      shipped: false,
      reverted: false,
      noCommit: "clean-exit",
    });
  });

  // The two fates below are byte-identical in `committed`/`shipped`/
  // `reverted` — `{ committed: true, shipped: false, reverted: false }` in
  // both — which is exactly why a `handoff` routing a park had to read the
  // verdict log to avoid waking plan on a conflict. Each test pins that
  // collapse alongside the outcome that resolves it.
  const COLLAPSED = {
    extension: {},
    committed: true,
    shipped: false,
    reverted: false,
  };

  it("TickResult.entries reports the merge outcome of an entry whose cherry-pick conflicted", async () => {
    // Same conflict vector as the cherry-pick-conflict suite above: disjoint
    // declared files, a shared entryChannelPaths file both agents rewrite,
    // so the second pick lands on trunk content its diff does not expect.
    // Which one is second is fixed by `awaitOnTrunk` below, because this case
    // names the conflicting entry.
    await mkdir(join(fx.repo, "src"), { recursive: true });
    await writeFile(join(fx.repo, "src", "shared.ts"), "baseline\n");
    await exec("git", ["add", "--", "src/shared.ts"], { cwd: fx.repo });
    await exec("git", ["commit", "-q", "-m", "seed shared"], { cwd: fx.repo });

    await writePending(fx.repo, [
      makeEntry("PICKS-CLEAN", ["src/decoy-a.ts"]),
      makeEntry("PICKS-DIRTY", ["src/decoy-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      entryChannelPaths: ["src/shared.ts"],
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const collide =
      (decoy: string, mine: string, after?: string) => async (cwd: string) => {
        if (after) await awaitOnTrunk(fx.repo, after);
        await mkdir(join(cwd, "src"), { recursive: true });
        await writeFile(join(cwd, "src", decoy), `${mine}\n`);
        await writeFile(join(cwd, "src", "shared.ts"), `from-${mine}\n`);
        await exec("git", ["add", "."], { cwd });
        await exec("git", ["commit", "-q", "-m", `build: ${mine}`], { cwd });
      };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "picks-clean": collide("decoy-a.ts", "A"),
        // PICKS-DIRTY is the entry whose pick must land second, so its agent
        // does not finish until PICKS-CLEAN's span is on trunk.
        "picks-dirty": collide("decoy-b.ts", "B", "build: A"),
      }),
      log: silent,
      maxParallel: 4,
    }).tick();

    // Before the verdict: the wait this case's agent body held ended on
    // its event rather than its ceiling (`runAgentBody`,
    // `tests/helpers/dispatcherFixture.ts`).
    expectNoFindings(throwsInAgentBodies());
    // Non-vacuity: the conflict leg really ran — one entry landed, the other
    // stayed queued because its pick aborted.
    expect(outcome.result?.shippedTags).toEqual(["PICKS-CLEAN"]);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual([
      "PICKS-DIRTY",
    ]);

    const entries = outcome.result?.entries;
    expect(entries).toBeDefined();
    expect(entries!.map((e) => e.tag).sort()).toEqual([
      "PICKS-CLEAN",
      "PICKS-DIRTY",
    ]);
    const dirty = entries!.find((e) => e.tag === "PICKS-DIRTY");
    expect(dirty).toEqual({
      tag: "PICKS-DIRTY",
      ...COLLAPSED,
      mergeOutcome: "cherry-pick-conflict",
    });
    // Reported, not re-derived: the same record the verdict persists.
    expect(
      outcome.verdict?.mergeOutcomes.find((m) => m.entryTag === "PICKS-DIRTY")
        ?.outcome,
    ).toBe("cherry-pick-conflict");
  });

  it("TickResult.entries reports the merge outcome of an entry the chain declined to ship", async () => {
    await writePending(fx.repo, [makeEntry("PARKED", ["src/parked.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [],
      shipped: () => [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        parked: (cwd) =>
          writeAndCommit(
            cwd,
            "src/parked.ts",
            "landed\n",
            "build(PARKED): land it",
          ),
      }),
      log: silent,
    }).tick();

    // Non-vacuity: the commit reached trunk and the chain's predicate is what
    // kept it queued — not a bail that never committed.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual(["PARKED"]);

    const entries = outcome.result?.entries;
    expect(entries).toEqual([
      { tag: "PARKED", ...COLLAPSED, mergeOutcome: "not-shipped" },
    ]);
    expect(
      outcome.verdict?.mergeOutcomes.find((m) => m.entryTag === "PARKED")?.outcome,
    ).toBe("not-shipped");
  });

  it("a fanout wave reports the shipped entry's payload beside its tag", async () => {
    // A shipped entry leaves the queue, so `pendingAfter`/`pickableAfter` no
    // longer carry what it declared. Without the payload on its own record, a
    // `handoff` routing on a chain-declared field has nowhere to read it but
    // `pending.json` at `baseSha`, re-parsed with the chain's own extension.
    const shipsPer = { path: "spec/loop.md", section: "Graceful stop" };
    const bailsPer = { path: "spec/chain.md", section: "What a hook receives" };
    await writePending(fx.repo, [
      { ...makeEntry("SHIPS-RICH", ["src/a.ts"]), per: shipsPer, risk: "high" },
      { ...makeEntry("BAILS-RICH", ["src/b.ts"]), per: bailsPer, risk: "low" },
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      entryExtension: {
        per: {
          schema: z.strictObject({
            path: z.string().min(1),
            section: z.string().min(1),
          }),
          hint: `{ "path": "...", "section": "..." }`,
        },
        risk: { schema: z.string().min(1), hint: `"high|low"` },
      },
    };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ships-rich": (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "a\n", "build(SHIPS-RICH): ship"),
        // Clean exit: the sibling's payload rides its record too, so the
        // claim is not "the shipped one happens to be the only record".
        "bails-rich": async () => {},
      }),
      log: silent,
      maxParallel: 4,
    }).tick();

    // Non-vacuity, twice over: the entry really shipped, and having shipped it
    // is gone from every other surface this result carries.
    expect(outcome.result?.shippedTags).toEqual(["SHIPS-RICH"]);
    expect(
      outcome.result?.pendingAfter.find((e) => e.tag === "SHIPS-RICH"),
    ).toBeUndefined();

    const byTag = new Map(
      (outcome.result?.entries ?? []).map((e) => [e.tag, e]),
    );
    expect([...byTag.keys()].sort()).toEqual(["BAILS-RICH", "SHIPS-RICH"]);

    const ships = byTag.get("SHIPS-RICH")!;
    expect(ships.shipped).toBe(true);
    // The payload, beside the tag: the chain-declared fields as parsed —
    // `per` as the object the chain's schema accepted, not its source text.
    expect(ships.extension).toEqual({ per: shipsPer, risk: "high" });
    // Chain-declared fields only. A core field leaking in would make a
    // consumer's `Object.keys(extension)` a different set than the one it
    // declared.
    expect(Object.keys(ships.extension).sort()).toEqual(["per", "risk"]);

    // The sibling that never committed carries its own payload, not the
    // shipped one's.
    expect(byTag.get("BAILS-RICH")!.extension).toEqual({
      per: bailsPer,
      risk: "low",
    });
  });
});

// ---------- plan-tick prose durability ----------

// Plan is a singleton phase. When its pending.json fails the chain-local
// pendingParseGate, the whole commit is `git reset --hard`-ed away — the
// plan prose in that same commit dies with it, recoverable, before the
// durable snapshot, only by a human reading session logs. The contract mandates the findings stay recoverable without session
// logs. This asserts the chosen mechanism: a verbatim, durable,
// reset-surviving on-disk snapshot.
