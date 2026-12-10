/**
 * The Dispatcher, driven over real repositories: the fanout wave from provisioning to ship: provisioning failures, the merge and its gates, the ship and the ledger, quarantine and the pickable set.
 *
 * One part of the Dispatcher suite, whose shared fixture and helpers are in
 * `tests/helpers/dispatcherSuite.ts`. Each part is a contiguous run of the
 * suite's blocks, so the subject above is where most of them sit, not a rule
 * every block obeys: search the parts for a case, don't infer its file.
 */

import { existsSync, lstatSync } from "node:fs";
import {
  mkdir,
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
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";


import { Dispatcher, type TickOutcome } from "../src/Dispatcher.ts";
import { tickExitCode } from "../src/cliVerdict.ts";
import { EX_MOUNT_DEAD } from "../src/exitCodes.ts";
import { entryDeclaredKey } from "../src/entryKey.ts";
import type { Logger } from "../src/log.ts";
import { gateFailureSignature } from "../src/tickVerdict.ts";
import { slugify, STATE_ROOT_NAMES } from "../src/paths.ts";
import { entryAttemptKey, priorAttemptPath } from "../src/priorAttempts.ts";
import type { Agent } from "../src/Agent.ts";
import { Baton } from "../src/Baton.ts";
import type { Gate, GatePhase } from "../src/Gate.ts";
import type {
  Chain,
  Phase,
  TickResult,
  WorktreeSetupContext,
} from "../src/Phase.ts";
import {
  entryFileName,
  parsePendingQueue,
  type PendingEntry,
} from "../src/PendingSchema.ts";
import { readQueueAtRef } from "../src/pendingLedger.ts";
import { type CleanExitAttempt, type PriorAttempt } from "../src/Prompt.ts";
import * as git from "../src/git.ts";
import { parsePidClaim, renderPidClaim } from "../src/pidClaim.ts";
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
import type { EntryRefusalContext } from "../src/index.ts";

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
import { denyFile } from "./helpers/denial.ts";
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
import { expectNoFindings } from "./helpers/repoProgram.ts";
import { SPAWN_BUDGET_MS, exec } from "./helpers/subprocess.ts";

import {
  awaitOnTrunk,
  commitEntryFile,
  entryRef,
  fanoutAgent,
  fx,
  head,
  installDispatcherFixture,
  makeEntry,
  makePhase,
  queueDirOf,
  queueTagsWhileRewriting,
  readPendingFromDisk,
  shipLockSpanSettled,
  singleAgent,
  stateRootEntriesNow,
  staticLoader,
  trunkRefUpdates,
  waveRefusedByTipClaim,
  writeAndCommit,
  writePending,
} from "./helpers/dispatcherSuite.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

installDispatcherFixture();

describe("Dispatcher fanout — setupWorktree hook throw isolates one entry (WORKTREES-SETUPHOOK-ISOLATION)", () => {
  it("the throwing entry is recorded in provisionFailures and stays pending; the other proceeds to runFanoutEntry", async () => {
    const entries = [
      makeEntry("FAIL-HOOK", ["src/fail-hook.ts"]),
      makeEntry("OK-A", ["src/ok-a.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      setupWorktree: async (ctx) => {
        if (ctx.worktreeKey === "FAIL-HOOK") {
          throw new Error("setupWorktree boom for FAIL-HOOK");
        }
        return undefined;
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    // `fanoutAgent` throws if invoked for a slug with no registered action —
    // FAIL-HOOK's worktree must never reach the agent, so only "ok-a" is
    // registered.
    const agent = fanoutAgent({
      "ok-a": (cwd) =>
        writeAndCommit(cwd, "src/ok-a.ts", "A\n", "build(OK-A): ship"),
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

    // The sibling shipped — the hook throw for FAIL-HOOK never reached it.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags).toEqual(["OK-A"]);

    // FAIL-HOOK is parked via provisionFailures exactly like a createWorktree
    // failure — tagged, with a comparable signature — and stays pending.
    expect(outcome.provisionFailures).toEqual([
      expect.objectContaining({
        tag: "FAIL-HOOK",
        signature: expect.stringContaining("setupWorktree boom"),
      }),
    ]);
    const pendingTags = (readPendingFromDisk(fx.repo)).map(
      (e) => e.tag,
    );
    expect(pendingTags).toEqual(["FAIL-HOOK"]);

    expect(
      warnings.some(
        (w) => w.includes("FAIL-HOOK") && w.includes("setupWorktree hook failed"),
      ),
    ).toBe(true);
  });

  // `setupWorktree` is chain-author code, so what it throws is the chain's
  // choice and not always an `Error`. The fold the catch reads is
  // `thrownMessage` (`src/thrown.ts`); under the cast it stood in for, the
  // thrown string arrived as `undefined` and `stageFailureFacts` raised a
  // `TypeError` from inside the handler that exists to record this failure.
  it("a fanout entry whose setupWorktree hook throws a non-Error stays pending with the thrown text as its provisioning failure", async () => {
    await writePending(fx.repo, [
      makeEntry("FAIL-STRING", ["src/fail-string.ts"]),
      makeEntry("OK-A", ["src/ok-a.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      setupWorktree: async (ctx) => {
        if (ctx.worktreeKey === "FAIL-STRING") {
          // A bare string, not an `Error` — the shape a `throw` in a chain
          // hook may take at all.
          throw "setupWorktree string boom for FAIL-STRING";
        }
        return undefined;
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "ok-a": (cwd) =>
        writeAndCommit(cwd, "src/ok-a.ts", "A\n", "build(OK-A): ship"),
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // The thrown text reaches both halves of the record, and the tick is a
    // normal wave — not a rejection escaping `Dispatcher.tick`.
    expect(outcome.provisionFailures).toEqual([
      expect.objectContaining({
        tag: "FAIL-STRING",
        signature: "setupWorktree string boom for FAIL-STRING",
        message: "setupWorktree string boom for FAIL-STRING",
      }),
    ]);
    expect(outcome.result?.shippedTags).toEqual(["OK-A"]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "FAIL-STRING",
    ]);
  });

  it("worktree/extraEnv indices stay aligned to the surviving entries after a sibling's hook failure is spliced out", async () => {
    const entries = [
      makeEntry("ENTRY-A", ["src/a.ts"]),
      makeEntry("ENTRY-B", ["src/b.ts"]),
      makeEntry("ENTRY-C", ["src/c.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      // ENTRY-B's hook throws; A and C each get an extraEnv value keyed to
      // their own tag, so a misaligned splice (surviving entry fed the
      // wrong neighbor's extraEnv/worktree) shows up as a mismatch below.
      setupWorktree: async (ctx) => {
        if (ctx.worktreeKey === "ENTRY-B") {
          throw new Error("setupWorktree boom for ENTRY-B");
        }
        return { extraEnv: { WT_TAG: ctx.worktreeKey } };
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const invokedSlugs: string[] = [];
    const seenExtraEnv: Record<string, string | undefined> = {};
    const agent: Agent = {
      name: "align-check-agent",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        invokedSlugs.push(slug);
        seenExtraEnv[slug] = inv.extraEnv?.WT_TAG;
        if (slug === "entry-a") {
          await writeAndCommit(inv.cwd, "src/a.ts", "A\n", "build(ENTRY-A): ship");
        } else if (slug === "entry-c") {
          await writeAndCommit(inv.cwd, "src/c.ts", "C\n", "build(ENTRY-C): ship");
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

    expect(invokedSlugs.slice().sort()).toEqual(["entry-a", "entry-c"]);
    expect(seenExtraEnv["entry-a"]).toBe("ENTRY-A");
    expect(seenExtraEnv["entry-c"]).toBe("ENTRY-C");

    expect(outcome.result?.shippedTags?.slice().sort()).toEqual([
      "ENTRY-A",
      "ENTRY-C",
    ]);
    expect(outcome.provisionFailures).toEqual([
      expect.objectContaining({ tag: "ENTRY-B" }),
    ]);
    const pendingTags = (readPendingFromDisk(fx.repo)).map(
      (e) => e.tag,
    );
    expect(pendingTags).toEqual(["ENTRY-B"]);
  });
});

/**
 * TICKRESULT-PROVISION-FAILURES — the reporting half of the isolation above.
 * The dispatcher already drops a provision-failed entry from the wave; these
 * pin where the chain learns of it: on the `TickResult` `handoff` receives,
 * under the entry's own tag, and *not* as an `entries` record with every flag
 * false (spec/chain.md "What a hook receives"). Nothing else on that surface
 * names it — it is absent from every tag list and unchanged in `pendingAfter`
 * — so before this the only way to reconcile a dropped entry was to re-derive
 * the batch the chain never saw.
 */
describe("Dispatcher fanout — a dropped entry is named on TickResult.provisionFailures (TICKRESULT-PROVISION-FAILURES)", () => {
  /** Runs one wave whose middle entry's setup hook throws; yields what `handoff` was handed. */
  async function waveWithFailingHook(): Promise<TickResult> {
    await writePending(fx.repo, [
      makeEntry("FAIL-HOOK", ["src/fail-hook.ts"]),
      makeEntry("OK-A", ["src/ok-a.ts"]),
      makeEntry("OK-B", ["src/ok-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      setupWorktree: async (ctx) => {
        if (ctx.worktreeKey === "FAIL-HOOK") {
          throw new Error("setupWorktree boom for FAIL-HOOK");
        }
        return undefined;
      },
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // `fanoutAgent` throws for an unregistered slug — FAIL-HOOK's worktree
      // must never reach the agent, so only the two siblings are registered.
      agent: fanoutAgent({
        "ok-a": (cwd) =>
          writeAndCommit(cwd, "src/ok-a.ts", "A\n", "build(OK-A): ship"),
        "ok-b": (cwd) =>
          writeAndCommit(cwd, "src/ok-b.ts", "B\n", "build(OK-B): ship"),
      }),
      log: silent,
    });
    await dispatcher.tick();

    expect(handedToHandoff).toBeDefined();
    return handedToHandoff!;
  }

  it("a fanout entry whose `setupWorktree` hook throws reaches `handoff` under `provisionFailures` with its tag, and is absent from `entries`", async () => {
    const result = await waveWithFailingHook();

    expect(result.provisionFailures).toEqual([
      expect.objectContaining({
        tag: "FAIL-HOOK",
        signature: expect.stringContaining("setupWorktree boom"),
        message: expect.stringContaining("setupWorktree boom"),
      }),
    ]);

    // Non-vacuity: the wave really did report per-entry records — the
    // absence below is FAIL-HOOK's alone, not an empty `entries`.
    expect(result.entries).toBeDefined();
    expect(result.entries!.length).toBe(2);
    expect(result.entries!.map((e) => e.tag)).not.toContain("FAIL-HOOK");

    // And no other field on this surface names it: it is in no tag list, and
    // `pendingAfter` carries it exactly as an unpicked entry would look.
    expect(result.shippedTags).not.toContain("FAIL-HOOK");
    expect(result.revertedTags).not.toContain("FAIL-HOOK");
    expect(result.pendingAfter.map((e) => e.tag)).toEqual(["FAIL-HOOK"]);
  });

  it("its siblings still run, ship, and appear in `entries`", async () => {
    const result = await waveWithFailingHook();

    expect(result.shippedTags.slice().sort()).toEqual(["OK-A", "OK-B"]);
    const byTag = new Map((result.entries ?? []).map((e) => [e.tag, e]));
    expect([...byTag.keys()].sort()).toEqual(["OK-A", "OK-B"]);
    expect(byTag.get("OK-A")).toEqual({
      tag: "OK-A",
      extension: {},
      committed: true,
      shipped: true,
      reverted: false,
      mergeOutcome: "merged",
    });
    expect(byTag.get("OK-B")).toEqual({
      tag: "OK-B",
      extension: {},
      committed: true,
      shipped: true,
      reverted: false,
      mergeOutcome: "merged",
    });
  });

  it("a singleton whose setupWorktree hook throws carries the same record on the TickResult handoff receives", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      setupWorktree: async () => {
        throw new Error("setupWorktree boom for the singleton");
      },
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // The hook throws before the agent — invoking it at all is a failure.
      agent: {
        name: "never-invoked",
        async invoke() {
          throw new Error("agent invoked after a failed setupWorktree hook");
        },
      },
      log: silent,
    });
    const outcome = await dispatcher.tick();

    // A singleton has no entry tag, so the record is untagged — the fact the
    // chain reads is that provisioning failed at all, which `committed: false`
    // alone cannot distinguish from a tick that ran and did nothing.
    expect(handedToHandoff?.committed).toBe(false);
    expect(handedToHandoff?.provisionFailures).toEqual([
      expect.objectContaining({
        signature: expect.stringContaining("setupWorktree boom"),
        message: expect.stringContaining("setupWorktree boom"),
      }),
    ]);
    expect(outcome.provisionFailures).toEqual(
      handedToHandoff?.provisionFailures,
    );
  });

  // The same hook, the same leg, a non-`Error` throw. Under the cast the
  // catch read, the message was `undefined`, `stageFailureFacts` raised a
  // `TypeError` on it, and that escaped `Dispatcher.tick` — so teardown, this
  // record and the quarantine accounting downstream of it were all skipped.
  it("a singleton whose setupWorktree hook throws a non-Error records the thrown text as a provisioning failure instead of escaping the tick", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      setupWorktree: async () => {
        throw "setupWorktree string boom for the singleton";
      },
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "never-invoked",
        async invoke() {
          throw new Error("agent invoked after a failed setupWorktree hook");
        },
      },
      log: silent,
    });

    // The tick resolves at all — the escape this pins was a rejection here.
    const outcome = await dispatcher.tick();

    expect(handedToHandoff?.committed).toBe(false);
    expect(handedToHandoff?.provisionFailures).toEqual([
      {
        signature: "setupWorktree string boom for the singleton",
        message: "setupWorktree string boom for the singleton",
      },
    ]);
    expect(outcome.provisionFailures).toEqual(
      handedToHandoff?.provisionFailures,
    );
  });
});

/**
 * TICKRESULT-PRIOR-ATTEMPTS — the prior-attempt store on the surface a
 * `handoff` reads. The engine already hands the map to `promptArgs` through
 * `TickContext.priorAttempts`, but that read is taken *before* the agent
 * runs: the store is written during a tick (a clean exit, a refused render,
 * a gate revert, a park) and retired for every tag the ledger rewrite
 * dropped. A handoff asking "is a standing refusal waiting on a producer"
 * therefore had only the tick's own `noCommit`/`mergeOutcome` to rebuild the
 * answer from — the engine's classification respelled by a chain, over an
 * evidence that reaches one tick back (`.claude/rules/engineering.md`, "A
 * fact the engine holds is reported, never rediscovered").
 *
 * Both halves of "as the tick left them" are driven here by the engine's own
 * writes, never a hand-planted file: one wave walls both entries so the
 * store opens the second wave populated, and the second wave ships one of
 * them and walls the other.
 */
describe("Dispatcher fanout — the record store as the tick left it (TICKRESULT-PRIOR-ATTEMPTS)", () => {
  it("TickResult carries the standing prior-attempt records as the tick left them", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const ships = makeEntry("SHIPS-CLEAN", ["src/ships-clean.ts"]);
    const walls = makeEntry("WALLS-AGAIN", ["src/walls-again.ts"]);
    await writePending(fx.repo, [ships, walls]);

    let openedWith: ReadonlyMap<string, PriorAttempt> | undefined;
    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      promptArgs: (ctx) => {
        openedWith = ctx.priorAttempts;
        return {};
      },
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });
    const dispatcher = (bySlug: Record<string, (cwd: string) => Promise<void>>) =>
      new Dispatcher({
        chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent: fanoutAgent(bySlug),
        log: silent,
        maxParallel: 4,
      });

    // Wave one: neither agent commits, so the engine files a clean-exit
    // record for each and both entries stay queued.
    const nothing = async (): Promise<void> => {};
    new Baton(flumeDir).wake("build");
    await dispatcher({ "ships-clean": nothing, "walls-again": nothing }).tick();
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("SHIPS-CLEAN")))).toBe(true);
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("WALLS-AGAIN")))).toBe(true);

    // Wave two: one entry ships — which retires its record — and the other
    // walls again, which rewrites its own.
    new Baton(flumeDir).wake("build");
    await dispatcher({
      "ships-clean": (cwd) =>
        writeAndCommit(cwd, "src/ships-clean.ts", "A\n", "build(SHIPS-CLEAN): ship"),
      "walls-again": nothing,
    }).tick();

    expect(handedToHandoff).toBeDefined();
    const result = handedToHandoff!;

    // Non-vacuity, and the two facts that make the comparison mean
    // something: this wave really did ship one entry and wall the other, and
    // the store it *opened* on carried a record for both.
    expect(result.shippedTags).toEqual(["SHIPS-CLEAN"]);
    expect(openedWith).toBeDefined();
    expect([...openedWith!.keys()].sort()).toEqual(
      [entryAttemptKey(ships), entryAttemptKey(walls)].sort(),
    );

    // The reported map is the store as this wave left it: the shipped
    // entry's record is gone, the walled entry's stands, and each is under
    // the engine's own key for it.
    expect([...result.priorAttempts.keys()]).toEqual([entryAttemptKey(walls)]);
    expect(result.priorAttempts.get(entryAttemptKey(walls))?.mode).toBe("clean-exit");
    expect(result.priorAttempts.get(entryAttemptKey(ships))).toBeUndefined();

    // ... and the map agrees with the disk the next tick will read.
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("SHIPS-CLEAN")))).toBe(false);
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("WALLS-AGAIN")))).toBe(true);
  });
});

/**
 * TICK-RESULT-REPORTS-THE-WAVES-GATE-FAILURES — `gateResults` carries one
 * row per gate run, untagged and in run order, so a `handoff` asking which
 * of a wave's entries a gate reverted, and how many fell to one gate on one
 * message, had to re-pair failing rows against the tag lists and re-derive
 * the signature beside the engine. The wave's own `GateFailure` records are
 * that fact, already built for the verdict
 * (`.claude/rules/engineering.md`, "A fact the engine holds is reported,
 * never rediscovered").
 */
describe("Dispatcher fanout — the wave's gate failures reach handoff (TICK-RESULT-REPORTS-THE-WAVES-GATE-FAILURES)", () => {
  it("a fanout wave's TickResult reports each entry's gate failure with the signature the tick verdict recorded", async () => {
    await writePending(fx.repo, [
      makeEntry("GATE-FAIL-A", ["src/gate-fail-a.ts"]),
      makeEntry("GATE-FAIL-B", ["src/gate-fail-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // One gate, one message, both entries — the repeat a chain counts, and
    // the case `gateResults` alone cannot report: two identical failing
    // rows that name neither entry.
    const veto: Gate = {
      name: "wave-veto",
      when: "afterCommit",
      run: async () => ({ ok: false, message: "wave veto" }),
    };

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [veto],
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "gate-fail-a": (cwd) =>
          writeAndCommit(
            cwd,
            "src/gate-fail-a.ts",
            "A\n",
            "build(GATE-FAIL-A): ship",
          ),
        "gate-fail-b": (cwd) =>
          writeAndCommit(
            cwd,
            "src/gate-fail-b.ts",
            "B\n",
            "build(GATE-FAIL-B): ship",
          ),
      }),
      log: silent,
      maxParallel: 4,
    });
    const outcome = await dispatcher.tick();

    expect(handedToHandoff).toBeDefined();
    const reported = [...(handedToHandoff!.gateFailures ?? [])].sort((a, b) =>
      (a.tag ?? "").localeCompare(b.tag ?? ""),
    );
    // Non-vacuity: the wave really did revert both entries, so what follows
    // is judged over two blamed records and not over an empty list.
    expect(reported).toHaveLength(2);

    // The signature is the engine's own rule over the gate that failed —
    // read through `gateFailureSignature`, never re-spelled here, so the
    // claim is agreement rather than a second derivation by the tester.
    const signature = gateFailureSignature({
      gate: "wave-veto",
      message: "wave veto",
    });
    expect(reported).toEqual([
      expect.objectContaining({
        tag: "GATE-FAIL-A",
        signature,
        message: "wave veto",
      }),
      expect.objectContaining({
        tag: "GATE-FAIL-B",
        signature,
        message: "wave veto",
      }),
    ]);

    // Each record is held under the entry's own quarantine key, as the
    // engine's rule computes it from the queue the wave read — the two
    // entries are both still pending, the afterCommit revert having kept
    // their commits off trunk.
    const stillPending = readPendingFromDisk(fx.repo);
    expect(stillPending.map((e) => e.tag)).toEqual([
      "GATE-FAIL-A",
      "GATE-FAIL-B",
    ]);
    expect(reported.map((f) => f.quarantineKey)).toEqual(
      stillPending.map((e) => entryDeclaredKey(e)),
    );

    // One set of facts, two surfaces: what `handoff` read is what the
    // verdict persisted and what the outcome carries, byte for byte.
    expect(handedToHandoff!.gateFailures).toEqual(outcome.verdict?.gateFailures);
    expect(handedToHandoff!.gateFailures).toEqual(outcome.gateFailures);
    expect(outcome.result?.gateFailures).toEqual(handedToHandoff!.gateFailures);

    // And `gateResults` — the surface a chain would otherwise re-pair —
    // still carries the rows it always did, naming neither entry.
    const failingRows = (handedToHandoff!.gateResults ?? []).filter(
      (g) => g.gate === "wave-veto" && !g.ok,
    );
    expect(failingRows).toHaveLength(2);
    for (const row of failingRows) {
      expect(Object.keys(row)).not.toContain("tag");
    }
  });
});

/**
 * TICK-RESULT-REPORTS-THE-WAVES-MERGE-FAILURES — an entry whose cherry-pick
 * conflicted showed to `handoff` only as `committed: true` with no tag in
 * `shippedTags`, plus a `mergeOutcome` naming the fate and the span. Neither
 * says why git refused, and neither carries the signature or quarantine key
 * the engine already built for the verdict — so a chain counting repeats of
 * one collision had to re-derive both beside the engine
 * (`.claude/rules/engineering.md`, "A fact the engine holds is reported,
 * never rediscovered").
 */
describe("Dispatcher fanout — the wave's merge failures reach handoff (TICK-RESULT-REPORTS-THE-WAVES-MERGE-FAILURES)", () => {
  it("a fanout wave's TickResult reports each entry's merge failure with the signature the tick verdict recorded", async () => {
    // Three entries with disjoint declared files, all three also writing the
    // shared channel file. A's pick lands 'from-A' on trunk; B's and C's
    // diffs both expect 'baseline' there and conflict — two merge failures
    // in one wave, which is the plural case `mergeOutcome` reports one row
    // at a time and the tag lists cannot express at all.
    await mkdir(join(fx.repo, "src"), { recursive: true });
    await writeFile(join(fx.repo, "src", "shared.ts"), "baseline\n");
    await exec("git", ["add", "--", "src/shared.ts"], { cwd: fx.repo });
    await exec("git", ["commit", "-q", "-m", "seed shared"], { cwd: fx.repo });

    await writePending(fx.repo, [
      makeEntry("MERGE-FAIL-A", ["src/merge-fail-a.ts"]),
      makeEntry("MERGE-FAIL-B", ["src/merge-fail-b.ts"]),
      makeEntry("MERGE-FAIL-C", ["src/merge-fail-c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const writeBoth = (declared: string, mark: string) => async (cwd: string) => {
      await mkdir(join(cwd, "src"), { recursive: true });
      await writeFile(join(cwd, "src", declared), `${mark}\n`);
      await writeFile(join(cwd, "src", "shared.ts"), `from-${mark}\n`);
      await exec("git", ["add", "."], { cwd });
      await exec("git", ["commit", "-q", "-m", `build: ${mark}`], { cwd });
    };

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      entryChannelPaths: ["src/shared.ts"],
      gates: [],
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "merge-fail-a": writeBoth("merge-fail-a.ts", "A"),
        "merge-fail-b": writeBoth("merge-fail-b.ts", "B"),
        "merge-fail-c": writeBoth("merge-fail-c.ts", "C"),
      }),
      log: silent,
      maxParallel: 4,
    });
    const outcome = await dispatcher.tick();

    expect(handedToHandoff).toBeDefined();
    const reported = [...(handedToHandoff!.mergeFailures ?? [])].sort((a, b) =>
      (a.tag ?? "").localeCompare(b.tag ?? ""),
    );
    // Exactly one span wins the shared channel file and the other two
    // conflict against it. *Which* one wins is the wave's finish order — a
    // span is carried as its own agent finishes (spec/worktrees.md, "Fanout
    // and worktrees — provisioning, isolation, teardown") — so the winner is
    // read off the result and the two failures are its complement, never a
    // batch position this case would be pinning by accident.
    expect(handedToHandoff!.shippedTags).toHaveLength(1);
    const conflictedTags = [
      "MERGE-FAIL-A",
      "MERGE-FAIL-B",
      "MERGE-FAIL-C",
    ].filter((t) => t !== handedToHandoff!.shippedTags[0]);
    // Non-vacuity: the wave really did leave two spans off trunk, so what
    // follows is judged over two blamed records and not over an empty list.
    expect(reported).toHaveLength(2);
    expect(reported.map((f) => f.tag)).toEqual(conflictedTags);
    // Only the winner's work landed — the wave committed, so
    // `committed`/`shippedTags` alone say nothing about the two that did not.
    expect(handedToHandoff!.committed).toBe(true);

    // Each record carries git's own refusal and a signature derived from it
    // — the value the consecutive-failure backstop compares repeats by,
    // which no field on the handoff surface previously carried.
    for (const failure of reported) {
      expect(failure.message).toMatch(/conflict/i);
      expect(failure.signature.length).toBeGreaterThan(0);
    }

    // Held under each entry's own quarantine key, as the engine's rule
    // computes it from the queue the wave read: both entries are still
    // pending, their commits having stayed off trunk.
    const stillPending = readPendingFromDisk(fx.repo);
    expect(stillPending.map((e) => e.tag)).toEqual(conflictedTags);
    expect(reported.map((f) => f.quarantineKey)).toEqual(
      stillPending.map((e) => entryDeclaredKey(e)),
    );

    // One set of facts, three surfaces: what `handoff` read is what the
    // verdict persisted and what the outcome carries, byte for byte — so a
    // signature a chain routes on and a signature the run's backstop
    // compares cannot drift apart.
    expect(handedToHandoff!.mergeFailures).toEqual(
      outcome.verdict?.mergeFailures,
    );
    expect(handedToHandoff!.mergeFailures).toEqual(outcome.mergeFailures);
    expect(outcome.result?.mergeFailures).toEqual(
      handedToHandoff!.mergeFailures,
    );

    // And the per-entry outcomes — the surface a chain would otherwise read
    // instead — still name the fate and the span alone, with no signature
    // and no quarantine key on them.
    const conflicted = (outcome.verdict?.mergeOutcomes ?? []).filter(
      (m) => m.outcome === "cherry-pick-conflict",
    );
    expect(conflicted.map((m) => m.entryTag).sort()).toEqual(conflictedTags);
    for (const row of conflicted) {
      expect(Object.keys(row)).not.toContain("signature");
      expect(Object.keys(row)).not.toContain("quarantineKey");
    }
  });
});

/**
 * AN-EMPTY-PICK-IS-ABSORBED-NEVER-READ-AS-A-CONFLICT — a span whose content
 * trunk already holds empties against it, and git stops the sequence with the
 * same non-zero exit a content conflict takes. Both merge legs read that
 * throw as a `cherry-pick-conflict`: the entry stayed pending, the failure was
 * blamed and quarantined, and the tick counted errored toward the hibernate —
 * over work that was already shipped. A commit the tip holds is absorbed, not
 * a conflict (spec/loop.md "Tip verify — one writer per branch, absorption at
 * the merge"), and the evidence is git's own sequencer state: a pick stopped
 * with nothing staged.
 */
describe("Dispatcher — a span trunk already holds is absorbed at the merge (AN-EMPTY-PICK-IS-ABSORBED-NEVER-READ-AS-A-CONFLICT)", () => {
  it("a span whose only commit the tip already holds merges with no commit to add and no merge failure", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let spanHead = "";
    let trunkSha = "";
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(
        cwd,
        "src/plan-output.ts",
        "derived\n",
        "plan: derive",
      );
      spanHead = await head(cwd);
      // The very same content reaches trunk while the agent is mid-tick — a
      // sibling checkout that shipped it, or an operator applying it by
      // hand. The span still has a non-empty diff against its own base, so
      // it is no `clean-exit`; it is a pick with nothing left to add.
      await writeAndCommit(
        fx.repo,
        "src/plan-output.ts",
        "derived\n",
        "operator: the same content, landed first",
      );
      trunkSha = await head(fx.repo);
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the agent really committed a span, and trunk really
    // carried the same content before the pick ran — without both, what
    // follows would pass over an ordinary no-commit tick.
    expect(spanHead).not.toBe("");
    expect(trunkSha).not.toBe("");
    expect(spanHead).not.toBe(trunkSha);

    // Trunk is exactly where the operator left it: nothing added, nothing
    // reset.
    expect(await head(fx.repo)).toBe(trunkSha);
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.commitSha).toBeUndefined();
    // And no failure of any kind: the throw git took on the emptied pick is
    // not a conflict, so nothing is blamed and nothing counts this tick as
    // errored.
    expect(outcome.mergeFailures ?? []).toEqual([]);
    expect(outcome.result?.mergeFailures ?? []).toEqual([]);
    expect(outcome.noCommit).toBeUndefined();
    expect(outcome.tipMoved).toBeUndefined();
    // The span was merged — with no commit to add, which the row says by
    // bounding an empty range.
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      { outcome: "merged", baseSha: trunkSha, headSha: trunkSha },
    ]);
  });

  it("the afterMerge gate-revert record over a wholly-absorbed span digests no commit the tick did not make", async () => {
    // The absorbed span still runs the whole afterMerge stack, so a gate can
    // fail over it — and then the record's digest is taken off a tip the tick
    // added nothing to. Read off the head sha it would name the commit
    // standing there, which belongs to whoever landed it (spec/loop.md
    // "Prior-outcome feedback to the retrying tick"): the retry would open
    // its own prior attempt and read a foreign diff.
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const failing: Gate = {
      name: "merge-wall",
      when: "afterMerge",
      async run() {
        return { ok: false, message: "merge-wall refused", details: "no" };
      },
    };
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [failing],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const operatorSubject = "operator: the same content, landed first";
    let spanHead = "";
    let trunkSha = "";
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(
        cwd,
        "src/plan-output.ts",
        "derived\n",
        "plan: derive",
      );
      spanHead = await head(cwd);
      // Byte-identical content reaches trunk mid-tick, so the pick empties
      // whole and `mergedSha === preCherry`.
      await writeAndCommit(
        fx.repo,
        "src/plan-output.ts",
        "derived\n",
        operatorSubject,
      );
      trunkSha = await head(fx.repo);
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity, in three parts. The agent really committed a span; trunk
    // really carried the same content first; and the merge row really bounds
    // an empty range — without all three this passes over an ordinary revert,
    // whose digest is unchanged by this fix.
    expect(spanHead).not.toBe("");
    expect(trunkSha).not.toBe("");
    expect(spanHead).not.toBe(trunkSha);
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        outcome: "afterMerge-reverted",
        footprint: [],
        baseSha: trunkSha,
        headSha: trunkSha,
      },
    ]);
    // And the tip the gate failed over really does hold a commit with a
    // non-empty diffstat of its own — the thing a head-sha digest would have
    // captured.
    const tipStat = await exec(
      "git",
      ["show", "--stat", "--oneline", "--no-color", trunkSha],
      { cwd: fx.repo },
    );
    expect(tipStat.stdout).toContain("src/plan-output.ts");
    expect(tipStat.stdout).toContain(operatorSubject);

    const record = JSON.parse(
      await readFile(
        join(fx.repo, ".flume", "prior-attempts", "phase", "plan.json"),
        "utf8",
      ),
    ) as { mode: string; when: string; gate: string; diffStat: string };
    // The record is the afterMerge gate's, so the digest under judgement is
    // the one this revert wrote.
    expect(record.mode).toBe("gate-revert");
    expect(record.when).toBe("afterMerge");
    expect(record.gate).toBe("merge-wall");
    // Nothing was added, and the digest says exactly that — never the
    // operator's commit, and never a blank block a retry would read as a
    // failed capture.
    expect(record.diffStat).toBe("(no commit added to the tip)");
    expect(record.diffStat).not.toContain(operatorSubject);
    expect(record.diffStat).not.toContain("src/plan-output.ts");
  });

  it("a fanout entry whose span the tip already holds is asked for shipped as for any merge", async () => {
    // Two entries whose agents commit byte-identical content to the shared
    // channel path and nothing else. Whichever pick runs first lands it;
    // the other's span empties against trunk whole.
    await writeAndCommit(
      fx.repo,
      "src/shared.ts",
      "baseline\n",
      "seed shared",
    );
    await writePending(fx.repo, [
      makeEntry("ABSORB-A", ["src/absorb-a.ts"]),
      makeEntry("ABSORB-B", ["src/absorb-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const writeShared = () => async (cwd: string) => {
      await writeAndCommit(cwd, "src/shared.ts", "agreed\n", "build: agreed");
    };

    const asked: {
      tag: string;
      mergedSha: string;
      touchedPaths: string[];
    }[] = [];
    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      entryChannelPaths: ["src/shared.ts"],
      gates: [],
      shipped: (ctx) => {
        asked.push({
          tag: ctx.entry.tag,
          mergedSha: ctx.mergedSha,
          touchedPaths: [...ctx.touchedPaths],
        });
        return [ctx.entry.tag];
      },
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "absorb-a": writeShared(),
        "absorb-b": writeShared(),
      }),
      log: silent,
      maxParallel: 2,
    });

    const outcome = await dispatcher.tick();

    // Which span lands and which empties is the wave's finish order, so the
    // absorbed one is read off the rows rather than pinned by batch
    // position: its range is empty, both ends the same tip.
    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows.map((r) => r.outcome)).toEqual(["merged", "merged"]);
    const absorbedRows = rows.filter((r) => r.baseSha === r.headSha);
    // Non-vacuity: exactly one of the two picks really did empty, so the
    // shipped verdict below is judged over an absorbed span and not over two
    // ordinary merges.
    expect(absorbedRows).toHaveLength(1);
    const absorbedTag = absorbedRows[0]!.entryTag;

    // The predicate was asked for it exactly as for the sibling that added a
    // commit — same call, same fields, and its `mergedSha` is the tip the
    // wave picked onto, which already carried the entry's own content.
    expect(asked.map((a) => a.tag).sort()).toEqual(["ABSORB-A", "ABSORB-B"]);
    const absorbedAsk = asked.find((a) => a.tag === absorbedTag);
    expect(absorbedAsk).toBeDefined();
    expect(absorbedAsk!.mergedSha).toBe(absorbedRows[0]!.headSha);
    // Nothing was added, so the span's touched paths over trunk are empty —
    // the sibling's own ask carries the channel file it landed.
    expect(absorbedAsk!.touchedPaths).toEqual([]);
    const landedAsk = asked.find((a) => a.tag !== absorbedTag);
    expect(landedAsk!.touchedPaths).toEqual(["src/shared.ts"]);

    // Answered `true`, so both entries ship and the queue drains — the whole
    // point: an entry whose work is already on trunk leaves the ledger
    // instead of retrying its empty pick forever.
    expectShippedTags(handedToHandoff, ["ABSORB-A", "ABSORB-B"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    expect(outcome.mergeFailures ?? []).toEqual([]);
    expect(await readFile(join(fx.repo, "src", "shared.ts"), "utf8")).toBe(
      "agreed\n",
    );
  });
});

/**
 * THE-EMPTY-SPAN-IS-A-CLEAN-EXIT — an agent that commits and changes nothing
 * (an `--allow-empty` commit, or an edit it undoes before committing again)
 * used to clear the ref-moved check, run the whole afterCommit stack and
 * reach the merge stage, where `git cherry-pick base..head` over a range that
 * changes nothing exits 1. The wave read git's refusal as a cherry-pick
 * conflict, blamed the entry and quarantined it for the rest of the run over
 * a span that was never shippable. An empty span is a `clean-exit` and dies
 * with its worktree (spec/loop.md "The no-commit taxonomy", `clean-exit`).
 */
describe("Dispatcher fanout — an empty span never reaches the merge stage (THE-EMPTY-SPAN-IS-A-CLEAN-EXIT)", () => {
  /**
   * One entry whose agent commits an empty tree change and exits clean. The
   * committed sha is captured from inside the worktree, so every case below
   * can prove the ref really moved before judging what the engine did with
   * it — an empty span that never committed would pass these assertions
   * vacuously, on the arm that already existed.
   */
  async function emptySpanWave(tag: string, gates: Gate[] = []) {
    await writePending(fx.repo, [makeEntry(tag, [`src/${slugify(tag)}.ts`])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let spanHead: string | undefined;
    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates,
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        [slugify(tag)]: async (cwd) => {
          await exec(
            "git",
            ["commit", "-q", "--allow-empty", "-m", `build(${tag}): nothing`],
            { cwd },
          );
          spanHead = await head(cwd);
        },
      }),
      log: silent,
      maxParallel: 2,
    });
    const outcome = await dispatcher.tick();
    return { outcome, spanHead, handedToHandoff };
  }

  it("an empty span is classified as a clean exit rather than reaching the merge stage", async () => {
    const gateRuns: string[] = [];
    const watchdog: Gate = {
      name: "watchdog",
      when: "afterCommit",
      async run() {
        gateRuns.push("afterCommit");
        return { ok: true, message: "green" };
      },
    };

    const { outcome, spanHead, handedToHandoff } = await emptySpanWave(
      "EMPTY-SPAN",
      [watchdog],
    );

    // Non-vacuity: the agent really did commit — the arm under test is the
    // empty *span*, not the unmoved ref the older arm already caught.
    const record = JSON.parse(
      await readFile(
        priorAttemptPath(join(fx.repo, ".flume"), entryRef("EMPTY-SPAN")),
        "utf8",
      ),
    ) as PriorAttempt;
    expect(record.mode).toBe("clean-exit");
    expect(spanHead).toBeDefined();
    expect(record).toMatchObject({ spanHead });
    // …and the record's two shas are what tell this exit from one that
    // committed nothing at all.
    expect((record as CleanExitAttempt).spanBase).not.toBe(spanHead);

    // The classification, on all three surfaces the taxonomy names.
    expect(outcome.noCommit).toBe("clean-exit");
    expect(outcome.verdict?.noCommit).toBe("clean-exit");
    expect(
      handedToHandoff?.entries?.find((e) => e.tag === "EMPTY-SPAN")?.noCommit,
    ).toBe("clean-exit");

    // Neither the gate loop nor the merge stage saw it: nothing shipped,
    // nothing was picked, and the entry is still queued.
    expect(gateRuns).toEqual([]);
    expect(outcome.verdict?.gateResults).toEqual([]);
    expect(outcome.verdict?.mergeOutcomes).toEqual([]);
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "EMPTY-SPAN",
    ]);
  });

  it("an empty span leaves no merge-stage quarantine against its entry", async () => {
    const { outcome, spanHead, handedToHandoff } =
      await emptySpanWave("EMPTY-QUARANTINE");

    // Non-vacuity: same as above — the ref moved, so the span this case is
    // about really existed.
    expect(spanHead).toBeDefined();
    expect(spanHead).not.toBe(outcome.result?.baseSha);

    // A merge failure is what the run-scoped quarantine holds an entry on
    // (spec/loop.md "Repeated identical failures — quarantine, then abort"),
    // and it is reported on every surface that feeds one. An empty span
    // blames nobody.
    expect(outcome.mergeFailures).toBeUndefined();
    expect(outcome.verdict?.mergeFailures).toBeUndefined();
    expect(handedToHandoff?.mergeFailures).toBeUndefined();
    expect(outcome.verdict?.mergeOutcomes).toEqual([]);
    // And the entry stays plainly open — not quarantined, not shipped.
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "EMPTY-QUARANTINE",
    ]);
    expect(handedToHandoff?.pickableAfter?.map((e) => e.tag)).toEqual([
      "EMPTY-QUARANTINE",
    ]);
  });
});

/**
 * SINGLETON-PRUNE-PROVISION-FAILURE — `runSingleton`'s pre-tick
 * `pruneWorktrees` used to warn and drop the throw on the floor, so a
 * deterministic prune wall on a singleton-only chain repeated every tick
 * with the consecutive-failure backstop blind to it (spec/loop.md "Repeated
 * identical failures — quarantine, then abort": the accounting covers every
 * per-entry failure fact the verdict records, and prune is one of the three
 * provision-stage sources it names). `runFanout` already accumulated its
 * wave-level prune throw; these pin the same shape on the singleton path,
 * including the leg that costs nothing today — creation succeeding
 * afterwards.
 */
describe("Dispatcher singleton — a worktree-prune throw is recorded, not just logged (SINGLETON-PRUNE-PROVISION-FAILURE)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a singleton whose worktree prune throws and whose creation then succeeds still reports the prune failure", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    vi.spyOn(git, "pruneWorktrees").mockImplementation(async () => {
      throw new Error("prune wall: .git/worktrees metadata is unreadable");
    });

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent((cwd) =>
        writeAndCommit(cwd, "src/pruned.ts", "landed\n", "plan: ship"),
      ),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity, and the whole point of this leg: creation survived the
    // prune wall and the tick shipped. Before the fix this was the exact
    // shape that recorded nothing at all.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.verdict?.committed).toBe(true);

    const expected = [
      expect.objectContaining({
        signature: expect.stringContaining("prune wall"),
        message: expect.stringContaining("prune wall"),
      }),
    ];
    expect(outcome.provisionFailures).toEqual(expected);
    expect(outcome.result?.provisionFailures).toEqual(expected);
    expect(handedToHandoff?.provisionFailures).toEqual(expected);
    // The verdict is what `superviseLoop`'s backstop reads off disk — a
    // record that stops here is a streak that never accumulates.
    expect(outcome.verdict?.provisionFailures).toEqual(expected);
    // Repo-level: there is no entry to blame on a singleton, so nothing
    // quarantinable rides the record.
    expect(outcome.provisionFailures?.[0]?.tag).toBeUndefined();
  });

  it("a singleton's worktree-prune failure reaches both the tick result and the outcome envelope", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    vi.spyOn(git, "pruneWorktrees").mockImplementation(async () => {
      throw new Error("prune wall: .git/worktrees metadata is unreadable");
    });
    vi.spyOn(git, "addWorktree").mockImplementation(async () => {
      throw new Error("worktree directory survived removal fallback");
    });

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: (r) => {
        handedToHandoff = r;
        return [];
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "never-invoked",
        async invoke() {
          throw new Error("agent invoked after a failed worktree provision");
        },
      },
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Both provision-stage throws ride, in the order they happened — the
    // prune record is not swallowed by the create record that follows it.
    const expected = [
      expect.objectContaining({
        signature: expect.stringContaining("prune wall"),
      }),
      expect.objectContaining({
        signature: expect.stringContaining("survived removal fallback"),
      }),
    ];
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.provisionFailures).toEqual(expected);
    expect(outcome.result?.provisionFailures).toEqual(expected);
    expect(handedToHandoff?.provisionFailures).toEqual(expected);
    expect(outcome.verdict?.provisionFailures).toEqual(expected);
  });
});

/**
 * GITDELETEBRANCH-BROAD-SWALLOW — the teardown loop wraps `git.deleteBranch`
 * in the same removeWorktree/teardownWorktree pattern: a non-benign
 * failure (branch.ts now rethrows past the "not found" case) is logged by
 * branch name rather than lost, and the wave still ships.
 */
describe("Dispatcher fanout — teardown loop warns on deleteBranch failure (GITDELETEBRANCH-BROAD-SWALLOW)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs a warning naming the branch when deleteBranch rejects for a non-benign reason", async () => {
    const entries = [makeEntry("BRANCH-WARN", ["src/branch-warn.ts"])];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    vi.spyOn(git, "deleteBranch").mockRejectedValue(
      new Error(
        "Cannot delete branch 'flume/branch-warn' checked out at '/some/path'",
      ),
    );

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "branch-warn": (cwd) =>
        writeAndCommit(
          cwd,
          "src/branch-warn.ts",
          "x\n",
          "build(BRANCH-WARN): ship",
        ),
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

    // The teardown loop's deleteBranch failure never blocks the ship.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags).toEqual(["BRANCH-WARN"]);

    expect(
      warnings.some((w) => w.includes("flume/branch-warn")),
    ).toBe(true);
  });
});

/**
 * Fanout worktree naming. The engine mints no namespace beneath the
 * worktree base (`spec/worktrees.md`, *Placement — the worktree base*): a
 * fanout branch is `flume/<slug>` and its directory is `<base>/<dirName>`,
 * under every resolution of that base. Two efforts are two checkouts, each
 * with its own state root and so its own base, so identical tag slugs in two
 * efforts address two directories without a level between them.
 */
describe("Dispatcher fanout — branch and path take no level beneath the base", () => {
  const savedOverride = process.env.FLUME_WORKTREES_DIR;

  afterEach(() => {
    if (savedOverride === undefined) delete process.env.FLUME_WORKTREES_DIR;
    else process.env.FLUME_WORKTREES_DIR = savedOverride;
  });

  async function branchIn(cwd: string): Promise<string> {
    const { stdout } = await exec(
      "git",
      ["rev-parse", "--abbrev-ref", "HEAD"],
      { cwd },
    );
    return stdout.trim();
  }

  it("a fanout entry runs on flume/<slug> and teardown deletes that branch", async () => {
    await writePending(fx.repo, [makeEntry("FAN-BRANCH", ["src/fan-branch.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let observedBranch: string | undefined;
    const agent = fanoutAgent({
      "fan-branch": async (cwd) => {
        observedBranch = await branchIn(cwd);
        await writeAndCommit(
          cwd,
          "src/fan-branch.ts",
          "fan\n",
          "build(FAN-BRANCH): ship",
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

    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags).toEqual(["FAN-BRANCH"]);
    expect(observedBranch).toBe("flume/primary/fan-branch");
    // Teardown deleted the branch under the name creation gave it.
    const { stdout: branches } = await exec(
      "git",
      ["branch", "--list", "flume/primary/fan-branch"],
      { cwd: fx.repo },
    );
    expect(branches.trim()).toBe("");
  });

  it("a fanout entry's worktree sits directly under a relocated base", async () => {
    const container = await mkTempDir("flume-fanpath-");
    try {
      const base = join(container, "wt-base");
      process.env.FLUME_WORKTREES_DIR = base;

      await writePending(fx.repo, [makeEntry("FAN-PATH", ["src/fan-path.ts"])]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      let observedCwd: string | undefined;
      const agent = fanoutAgent({
        "fan-path": async (cwd) => {
          observedCwd = cwd;
          await writeAndCommit(
            cwd,
            "src/fan-path.ts",
            "fan\n",
            "build(FAN-PATH): ship",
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

      expect(outcome.result?.shippedTags).toEqual(["FAN-PATH"]);
      // The base itself, with nothing between it and the entry's directory.
      expect(observedCwd).toBe(join(base, "fan-path"));
      // … and teardown cleans it.
      expect(existsSync(join(base, "fan-path"))).toBe(false);
    } finally {
      await rm(container, { recursive: true, force: true });
    }
  });
});

describe("Dispatcher fanout — cherry-pick conflict leaves the conflicting entry in pending", () => {
  it("ships whichever entry merged first; the other's cherry-pick aborts and it persists in pending", async () => {
    // Both fake agents write their declared file plus a shared baseline file
    // with different content. Declared paths are disjoint so partition packs
    // them together; the shared file is an entryChannelPaths allowance — the
    // surviving conflict vector, since disjoint declared files can no longer
    // collide directly. The first cherry-pick succeeds; the second conflicts
    // because trunk now carries the winner's line where the loser's diff
    // expects 'baseline'. Which one wins is the wave's finish order — a span
    // is carried as its own agent finishes (spec/worktrees.md, "Fanout and
    // worktrees — provisioning, isolation, teardown") — so every assertion
    // below reads the winner off the result rather than naming a tag.
    await mkdir(join(fx.repo, "src"), { recursive: true });
    await writeFile(join(fx.repo, "src", "shared.ts"), "baseline\n");
    const repoOpts = { cwd: fx.repo };
    await exec("git", ["add", "--", "src/shared.ts"], repoOpts);
    await exec("git", ["commit", "-q", "-m", "seed shared"], repoOpts);

    const entries = [
      makeEntry("CONFLICT-A", ["src/decoy-a.ts"]),
      makeEntry("CONFLICT-B", ["src/decoy-b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      entryChannelPaths: ["src/shared.ts"],
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "conflict-a": async (cwd) => {
        await mkdir(join(cwd, "src"), { recursive: true });
        await writeFile(join(cwd, "src", "decoy-a.ts"), "a\n");
        await writeFile(join(cwd, "src", "shared.ts"), "from-A\n");
        await exec("git", ["add", "."], { cwd });
        await exec("git", ["commit", "-q", "-m", "build: A"], { cwd });
      },
      "conflict-b": async (cwd) => {
        await mkdir(join(cwd, "src"), { recursive: true });
        await writeFile(join(cwd, "src", "decoy-b.ts"), "b\n");
        await writeFile(join(cwd, "src", "shared.ts"), "from-B\n");
        await exec("git", ["add", "."], { cwd });
        await exec("git", ["commit", "-q", "-m", "build: B"], { cwd });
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

    // Exactly one made it onto trunk, and the shared file carries its line.
    expect(outcome.result?.shippedTags).toHaveLength(1);
    const winner = outcome.result!.shippedTags![0]!;
    const loser = winner === "CONFLICT-A" ? "CONFLICT-B" : "CONFLICT-A";
    const mark = (tag: string) => tag.slice("CONFLICT-".length);
    expect(outcome.result?.committed).toBe(true);
    expect(await readFile(join(fx.repo, "src/shared.ts"), "utf8")).toBe(
      `from-${mark(winner)}\n`,
    );

    // pending.json now has only the un-shipped entry.
    const onDisk = readPendingFromDisk(fx.repo);
    expect(onDisk.map((e) => e.tag)).toEqual([loser]);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual([loser]);

    // The verdict's per-entry merge outcomes distinguish the two
    // fates — A merged cleanly, B's cherry-pick itself failed.
    expect(outcome.verdict?.tags.sort()).toEqual(["CONFLICT-A", "CONFLICT-B"]);
    expect(
      [...(outcome.verdict?.mergeOutcomes ?? [])].sort((a, b) =>
        (a.entryTag ?? "").localeCompare(b.entryTag ?? ""),
      ),
    ).toEqual(
      [
        {
          entryTag: winner,
          outcome: "merged",
          baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
          headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        },
        {
          entryTag: loser,
          outcome: "cherry-pick-conflict",
          footprint: [
            `src/decoy-${mark(loser).toLowerCase()}.ts`,
            "src/shared.ts",
          ],
          baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
          headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        },
      ].sort((a, b) => a.entryTag.localeCompare(b.entryTag)),
    );

    // Generalized past provisioning (spec/loop.md "Repeated identical
    // failures — quarantine, then abort"): a merge-stage cherry-pick conflict
    // is recorded on the verdict with a stage-tagged signature — always
    // entry-scoped, unlike a provisioning failure, so superviseLoop's
    // quarantine leg can isolate it.
    expect(outcome.verdict?.mergeFailures).toEqual([
      expect.objectContaining({ tag: loser, signature: expect.any(String) }),
    ]);
    expect(outcome.mergeFailures).toEqual([
      expect.objectContaining({ tag: loser }),
    ]);

    // No lingering cherry-pick state in the worktree — the dispatcher
    // aborted it so the next tick starts clean. Tracked state only: the
    // claim is about the aborted pick, not about what runtime records the
    // tick left under the state root.
    const { stdout: status } = await exec(
      "git",
      ["status", "--porcelain", "--untracked-files=no"],
      { cwd: fx.repo },
    );
    expect(status.trim()).toBe("");
  });
});

/**
 * SIBLING-TICKS-TAKE-TURNS-AT-GIT — the two guards a tick takes around a git
 * mutation, seen from the tick that takes them (spec/loop.md, "The ship lock
 * and the worktree lock — sibling ticks take turns at git").
 *
 * Both cases read the guard file's *holder*, never its mere presence: a file
 * left by an earlier run names a pid, and only "this process" distinguishes a
 * lock this tick is holding from residue it never touched.
 *
 * The fixture repo is a plain checkout, so its git-common-dir is `.git` and
 * both locks sit at a path the case can name without asking git again.
 */
describe("Dispatcher — the ship lock and the worktree lock (SIBLING-TICKS-TAKE-TURNS-AT-GIT)", () => {
  /** Who the guard file at `path` names, or `null` when there is no file. */
  async function holderAt(path: string): Promise<number | null> {
    if (!existsSync(path)) return null;
    return parsePidClaim(await readFile(path, "utf8"))?.pid ?? null;
  }

  it("the ship lock is held across the cherry-pick, the afterMerge gates and the ledger commit", async () => {
    await writePending(fx.repo, [makeEntry("SHIP-SPAN", ["src/ship-span.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const lockPath = join(fx.repo, ".git", "flume", "ship.lock");

    // One observation per stop the spec names. Each records who held the
    // lock at that moment and then calls the real thing through, so the
    // wave runs its ordinary course around the probes.
    const heldBy: Record<string, number | null> = {};
    const realPick = git.cherryPickRange;
    vi.spyOn(git, "cherryPickRange").mockImplementation(async (...args) => {
      heldBy["cherry-pick"] = await holderAt(lockPath);
      return realPick(...args);
    });
    const realCommitPaths = git.commitPaths;
    vi.spyOn(git, "commitPaths").mockImplementation(async (opts) => {
      heldBy["ledger commit"] = await holderAt(lockPath);
      return realCommitPaths(opts);
    });
    const probe: Gate = {
      name: "ship-lock-probe",
      when: "afterMerge",
      async run() {
        heldBy["afterMerge gate"] = await holderAt(lockPath);
        return { ok: true, message: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({ name: "build", concurrency: "fanout", gates: [probe] }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ship-span": (cwd) =>
          writeAndCommit(cwd, "src/ship-span.ts", "s\n", "build: SHIP-SPAN"),
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity: the entry really shipped, so all three stops were reached —
    // a wave that conflicted would record a subset and "held at every stop"
    // would be a claim over one.
    expect(outcome.result?.shippedTags).toEqual(["SHIP-SPAN"]);
    expect(Object.keys(heldBy).sort()).toEqual([
      "afterMerge gate",
      "cherry-pick",
      "ledger commit",
    ]);
    expect(heldBy).toEqual({
      "cherry-pick": process.pid,
      "afterMerge gate": process.pid,
      "ledger commit": process.pid,
    });
    // Released when the span ended: a lock naming a pid that is still alive
    // would stall every sibling tick for the rest of the run.
    expect(existsSync(lockPath)).toBe(false);
  });

  it("the agent, setupWorktree and the gates run outside the worktree lock", async () => {
    await writePending(fx.repo, [makeEntry("OUTSIDE", ["src/outside.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const lockPath = join(fx.repo, ".git", "flume", "worktrees.lock");

    // The arm that makes the scope claim mean anything: this tick *does*
    // take the worktree lock. Planted live before the wave, so the wave's
    // own pre-provisioning prune blocks on it and announces the wait;
    // released the moment it has, from the same promise that read the line.
    await mkdir(dirname(lockPath), { recursive: true });
    await writeFile(lockPath, renderPidClaim(process.pid, new Date()), "utf8");
    const lines: string[] = [];
    const log: Logger = {
      info: (l) => lines.push(l),
      warn: () => {},
      error: () => {},
    };
    const waveWaited = waitFor(
      `the wave's wait on the worktree lock at ${lockPath}`,
      () => lines.find((l) => l.includes("waiting for the worktree lock")),
    ).then(async (line) => {
      await rm(lockPath);
      return line;
    });

    const heldDuring: Record<string, number | null> = {};
    const probe = (name: string, when: GatePhase): Gate => ({
      name,
      when,
      async run() {
        heldDuring[when] = await holderAt(lockPath);
        return { ok: true, message: "" };
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            setupWorktree: async () => {
              heldDuring["setupWorktree"] = await holderAt(lockPath);
              return undefined;
            },
            gates: [
              probe("outside-after-commit", "afterCommit"),
              probe("outside-after-merge", "afterMerge"),
            ],
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        outside: async (cwd) => {
          heldDuring["agent"] = await holderAt(lockPath);
          await writeAndCommit(cwd, "src/outside.ts", "o\n", "build: OUTSIDE");
        },
      }),
      log,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // The wave waited on the planted holder and named the file — without
    // this, "nothing held it at the four stops below" is an absence rather
    // than a scope.
    expect(await waveWaited).toContain(lockPath);
    expect(outcome.result?.shippedTags).toEqual(["OUTSIDE"]);
    expect(Object.keys(heldDuring).sort()).toEqual([
      "afterCommit",
      "afterMerge",
      "agent",
      "setupWorktree",
    ]);
    // Provisioning holds it for the one command; everything a tick does
    // *around* a worktree is outside, or one entry's agent would queue
    // every sibling's provisioning behind it.
    expect(heldDuring).toEqual({
      setupWorktree: null,
      agent: null,
      afterCommit: null,
      afterMerge: null,
    });
  });
});

/**
 * A-BLOWN-WAIT-INSIDE-AN-AGENT-BODY-REACHES-THE-TEST — every case below that
 * orders a wave does it by holding a `waitFor` inside one entry's agent body,
 * and a tick absorbs whatever an invocation throws: the post-invocation
 * `rev-parse` runs anyway and the entry falls through as one that did not
 * commit (`invokeAgent`, `src/tickAttempt.ts`). The ceiling those waits are
 * bounded by therefore reaches its case by being recorded, never by being
 * rethrown (`runAgentBody`, `tests/helpers/dispatcherFixture.ts`).
 */
describe("Dispatcher fanout — a wait blown inside an agent body", () => {
  it("a wait blown inside a fanout agent body reds the case that held it rather than surfacing as an entry that did not commit", async () => {
    await writePending(fx.repo, [makeEntry("BLOWN-WAIT", ["src/blown.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // A wait on an event nothing in this wave produces — it has one entry —
    // under a ceiling of its own, so the case pays milliseconds rather than
    // the helper's default ten seconds for a refusal it is asking for.
    const outcome = await new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "blown-wait": async (cwd) => {
          await waitFor("a sibling span that never lands", () => undefined, {
            timeoutMs: 50,
            intervalMs: 10,
          });
          await writeAndCommit(cwd, "src/blown.ts", "x\n", "build: BLOWN-WAIT");
        },
      }),
      log: silent,
      maxParallel: 4,
    }).tick();

    // What the engine makes of it, which this entry does not change: the body
    // threw before its commit, so the wave ships nothing and the entry stays
    // queued. Every field a case reads its verdict off says "did not commit"
    // and none of them says what was waited for.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual([
      "BLOWN-WAIT",
    ]);

    // What reaches the case: the refusal itself, naming the wait and the
    // ceiling it blew. Non-vacuity for the line below — the list holds
    // exactly this wave's one blown wait, not some earlier case's residue.
    const blown = throwsInAgentBodies();
    expect(blown).toHaveLength(1);
    // Everything but the elapsed figure, which is what the host spent
    // reaching the ceiling and not a claim this case makes.
    expect(blown[0]).toMatch(
      /^flume test harness: waited \d+ms for a sibling span that never lands and it never arrived \(ceiling 50ms\)$/,
    );

    // And the guard the ordering cases above hold reds on it, in the wait's
    // own words rather than as a wrong `shippedTags`.
    expect(() => expectNoFindings(throwsInAgentBodies())).toThrow(
      /a sibling span that never lands/,
    );
  });
});

/**
 * THE-WAVE-MERGES-EACH-ENTRY-AS-ITS-AGENT-FINISHES — a wave carries each
 * entry's span onto the trunk as that entry's own agent finishes, under the
 * ship lock, from the tip as it then stands (spec/worktrees.md, "Fanout and
 * worktrees — provisioning, isolation, teardown"). A wave that held every
 * merge until its slowest agent returned made a two-minute entry's span wait
 * on a fifteen-minute one before it reached trunk.
 */
describe("Dispatcher fanout — a wave merges each entry as its agent finishes", () => {
  it("a wave merges a finished entry while a slower sibling's agent is still running", async () => {
    await writePending(fx.repo, [
      makeEntry("WAVE-FAST", ["src/wave-fast.ts"]),
      makeEntry("WAVE-SLOW", ["src/wave-slow.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // What the slow agent waits on is the claim itself: the fast entry's own
    // commit, on the *trunk*, read from the primary checkout from inside a
    // sibling worktree whose agent has not returned. A wave that held its
    // merges until the batch settled cannot satisfy it — the wait is then a
    // deadlock, and this case reds as the wait's own refusal rather than as
    // a wrong value.
    let slowSawFastOnTrunk = false;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "wave-fast": (cwd) =>
          writeAndCommit(cwd, "src/wave-fast.ts", "f\n", "build: WAVE-FAST"),
        "wave-slow": async (cwd) => {
          await awaitOnTrunk(fx.repo, "build: WAVE-FAST");
          slowSawFastOnTrunk = true;
          await writeAndCommit(cwd, "src/wave-slow.ts", "s\n", "build: WAVE-SLOW");
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Before the verdict: the wait this case's agent body held ended on
    // its event rather than its ceiling (`runAgentBody`,
    // `tests/helpers/dispatcherFixture.ts`).
    expectNoFindings(throwsInAgentBodies());
    // The ordering the entry buys: the fast span was already on trunk while
    // the slow agent was still writing its own worktree.
    expect(slowSawFastOnTrunk).toBe(true);
    // And the wave still carried both — the rolling merge is the whole
    // difference, not a wave that dropped its slower half. Sorted, because
    // the order spans land is now finish order and this case does not pin it.
    expectShippedTags(outcome.result, ["WAVE-FAST", "WAVE-SLOW"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    // Each landed as its own commit on trunk, picked one at a time rather
    // than as one batch: two spans, two subjects, both reachable from HEAD.
    const { stdout: subjects } = await exec(
      "git",
      ["log", "--format=%s", "-n", "20"],
      { cwd: fx.repo },
    );
    expect(subjects).toContain("build: WAVE-FAST");
    expect(subjects).toContain("build: WAVE-SLOW");
  });
});

describe("Dispatcher fanout — the ledger commit lands with its own merge", () => {
  it("a wave's first shipped entry leaves the queue on disk while a sibling's agent is still running", async () => {
    await writePending(fx.repo, [
      makeEntry("LEDGER-FAST", ["src/ledger-fast.ts"]),
      makeEntry("LEDGER-SLOW", ["src/ledger-slow.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // What the slow agent waits on is the *queue on disk*: the fast entry's
    // file gone from the primary checkout, read from inside a sibling worktree
    // whose own agent has not returned. A wave that wrote its ledger once at
    // the end cannot satisfy that — the wait is then a deadlock, and this case
    // reds as the wait's own refusal rather than as a wrong value.
    let queueWhileSlowRan: string[] | undefined;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ledger-fast": (cwd) =>
          writeAndCommit(cwd, "src/ledger-fast.ts", "f\n", "build: LEDGER-FAST"),
        "ledger-slow": async (cwd) => {
          // The queue the wait ends on *is* the queue this sibling read —
          // one read, not a second one taken after the wait, which would race
          // the same rewrite again and red as a wrong value.
          queueWhileSlowRan = await waitFor(
            "LEDGER-FAST out of the queue on disk",
            () => {
              const tags = queueTagsWhileRewriting(fx.repo);
              if (tags === undefined || tags.includes("LEDGER-FAST"))
                return undefined;
              return tags;
            },
          );
          await writeAndCommit(cwd, "src/ledger-slow.ts", "s\n", "build: LEDGER-SLOW");
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Before the verdict: the wait this case's agent body held ended on
    // its event rather than its ceiling (`runAgentBody`,
    // `tests/helpers/dispatcherFixture.ts`).
    expectNoFindings(throwsInAgentBodies());
    // The queue the still-running sibling read: its own entry and nothing
    // else. Populated, so the read is not a vacuous empty (the wave had two
    // entries and one of them was still in flight).
    expect(queueWhileSlowRan).toEqual(["LEDGER-SLOW"]);
    // And the ledger commit that retired it was on the trunk, not merely on
    // disk: the rewrite rides the pick's own ship-lock hold.
    const { stdout: shipLog } = await exec(
      "git",
      ["log", "--format=%s", "-n", "20"],
      { cwd: fx.repo },
    );
    expect(shipLog).toContain("chore(flume): ship LEDGER-FAST");
    // The wave still carried both — the rolling ledger is the whole
    // difference, not a wave that dropped its slower half.
    expectShippedTags(outcome.result, ["LEDGER-FAST", "LEDGER-SLOW"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("each shipped entry's ledger commit lands before the next entry's cherry-pick", async () => {
    await writePending(fx.repo, [
      makeEntry("LEDGER-A", ["src/ledger-a.ts"]),
      makeEntry("LEDGER-B", ["src/ledger-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ledger-a": (cwd) =>
          writeAndCommit(cwd, "src/ledger-a.ts", "a\n", "build: LEDGER-A"),
        // B merges second, fixed by the event rather than by a sleep: its
        // agent does not commit until A's span is already on the trunk.
        "ledger-b": async (cwd) => {
          await awaitOnTrunk(fx.repo, "build: LEDGER-A");
          await writeAndCommit(cwd, "src/ledger-b.ts", "b\n", "build: LEDGER-B");
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Before the verdict: the wait this case's agent body held ended on
    // its event rather than its ceiling (`runAgentBody`,
    // `tests/helpers/dispatcherFixture.ts`).
    expectNoFindings(throwsInAgentBodies());
    expectShippedTags(outcome.result, ["LEDGER-A", "LEDGER-B"]);
    const { stdout } = await exec("git", ["log", "--format=%s", "-n", "20"], {
      cwd: fx.repo,
    });
    // Oldest first, narrowed to the four subjects this case is about: each
    // pick's span, then the ledger commit retiring it, then the next pick's.
    // A wave that wrote one ledger commit at its end interleaves as
    // A, B, ship — the four-element shape is the claim.
    const wanted = [
      "build: LEDGER-A",
      "chore(flume): ship LEDGER-A",
      "build: LEDGER-B",
      "chore(flume): ship LEDGER-B",
    ];
    const order = stdout
      .trim()
      .split("\n")
      .reverse()
      .filter((s) => wanted.includes(s));
    expect(order).toEqual(wanted);
  });

  it("a fanout wave that shipped two entries reports both ledger commits it landed", async () => {
    await writePending(fx.repo, [
      makeEntry("LEDGER-SET-A", ["src/ledger-set-a.ts"]),
      makeEntry("LEDGER-SET-B", ["src/ledger-set-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ledger-set-a": (cwd) =>
          writeAndCommit(
            cwd,
            "src/ledger-set-a.ts",
            "a\n",
            "build: LEDGER-SET-A",
          ),
        // Fixed order, by the event rather than by a sleep: B does not commit
        // until A's span is on the trunk, so the ledger commits land in the
        // order this case reads them back in.
        "ledger-set-b": async (cwd) => {
          await awaitOnTrunk(fx.repo, "build: LEDGER-SET-A");
          await writeAndCommit(
            cwd,
            "src/ledger-set-b.ts",
            "b\n",
            "build: LEDGER-SET-B",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Before the verdict: the wait this case's agent body held ended on
    // its event rather than its ceiling (`runAgentBody`,
    // `tests/helpers/dispatcherFixture.ts`).
    expectNoFindings(throwsInAgentBodies());
    // Vacuity: "both ledger commits" means nothing over a wave that shipped
    // one entry, so the two-entry ship is asserted before the set is.
    expectShippedTags(outcome.result, ["LEDGER-SET-A", "LEDGER-SET-B"]);

    // The ship commits as the trunk holds them, oldest first — read out of
    // git rather than out of the field under test.
    const { stdout } = await exec(
      "git",
      ["log", "--format=%H%x09%s", "-n", "20"],
      { cwd: fx.repo },
    );
    const onTrunk = stdout
      .trim()
      .split("\n")
      .reverse()
      .map((line) => line.split("\t"))
      .filter(([, subject]) => subject?.startsWith("chore(flume): ship "))
      .map(([sha]) => sha);
    expect(onTrunk).toEqual([
      expect.any(String),
      expect.any(String),
    ]);

    // Every one of them, in landing order — not the last of two.
    expect(outcome.result?.ledgerCommitShas).toEqual(onTrunk);
    // And the one-sha field still answers, as the last of that set.
    expect(outcome.result?.commitSha).toBe(onTrunk[1]);
  });

  it("a fanout wave that shipped nothing and recorded a footprint reports committed false and names the ledger commit it landed", async () => {
    // The pair a chain author reads off `TickResult` when a wave lands no ship
    // but does land a queue rewrite: `committed` answers the ship, `commitSha`
    // answers the tip. Same entry-fence overreach as the default-message case
    // — the whole in-worktree commit reverts, and the footprint rides
    // `commitPendingUpdate`'s shippedTags=[] branch onto trunk anyway.
    await writePending(fx.repo, [makeEntry("FOOT-PAIR", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            writablePaths: ["src/**"],
            scopeWritesToEntry: true,
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "foot-pair": async (cwd) => {
          await writeFile(join(cwd, "src", "a.ts"), "a\n");
          await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
          await exec("git", ["add", "."], { cwd });
          await exec(
            "git",
            ["commit", "-q", "-m", "build(FOOT-PAIR): overreach"],
            { cwd },
          );
        },
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Vacuity, for both halves of the title: the wave shipped nothing, and the
    // footprint it recorded is non-empty. A wave that recorded no footprint
    // lands no ledger commit, and the pair below would read as absent rather
    // than as disagreeing.
    expect(outcome.result?.shippedTags).toEqual([]);
    const mo = outcome.verdict?.mergeOutcomes.find(
      (m) => m.entryTag === "FOOT-PAIR",
    );
    expect(mo?.footprint).toEqual(
      expect.arrayContaining(["src/a.ts", "src/stray.ts"]),
    );

    // The footprint commit as trunk holds it — read out of git, not out of the
    // fields under test.
    const { stdout } = await exec(
      "git",
      ["log", "--format=%H%x09%s", "-n", "20"],
      { cwd: fx.repo },
    );
    const footprintShas = stdout
      .trim()
      .split("\n")
      .map((line) => line.split("\t"))
      .filter(([, subject]) =>
        subject?.startsWith("chore(flume): record merge-failure footprints"),
      )
      .map(([sha]) => sha);
    expect(footprintShas).toEqual([expect.any(String)]);

    // The pair, asserted together: no ship, and the tip contribution the wave
    // made regardless.
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.ledgerCommitShas).toEqual(footprintShas);
    expect(outcome.result?.commitSha).toBe(footprintShas[0]);
  });
});

/**
 * spec/loop.md "Crash equals stop", *A merge moves trunk once*: the span and
 * the ledger commit that ships it reach trunk in a single fast-forward from a
 * judged candidate, so no state exists between a judged candidate and a moved
 * trunk — and nothing is staked on disk to describe one. The merge stage once
 * wrote `<flumeDir>/merging/<slug>.json` around each pick and `flume loop`
 * refused to start over a survivor; both are gone, and this is the pin that
 * the writing half stays gone.
 */
describe("Dispatcher fanout — the merge stage stakes nothing on disk", () => {
  it("a wave's merge writes no marker under the state root", async () => {
    await writePending(fx.repo, [makeEntry("NO-MARK", ["src/no-mark.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // The one window a stake was ever observable in: this gate runs between
    // NO-MARK's pick onto the candidate and the queue rewrite that retires
    // the entry, inside the same ship-lock hold as both. A marker written
    // before the pick and removed after the rewrite would stand here.
    let duringMerge: string[] = [];
    const probe: Gate = {
      name: "state-root-probe",
      when: "afterMerge",
      async run() {
        duringMerge = await stateRootEntriesNow(fx.repo);
        return { ok: true, message: "probed" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({ name: "build", concurrency: "fanout", gates: [probe] }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "no-mark": async (cwd) => {
          await mkdir(join(cwd, "src"), { recursive: true });
          await writeFile(join(cwd, "src", "no-mark.ts"), "a\n");
          await exec("git", ["add", "."], { cwd });
          await exec("git", ["commit", "-q", "-m", "build: NO-MARK"], { cwd });
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["NO-MARK"]);
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): the probe ran, and the listing it took was of a state
    // root this wave had already written under — an empty or absent listing
    // would agree with any claim about what is missing from it.
    expect(
      duringMerge,
      "the afterMerge probe never ran, or read an empty state root",
    ).toContain(STATE_ROOT_NAMES.worktrees);
    // The claim, in the window and after it: the engine holds no directory
    // standing for a merge in flight, so there is nothing for a crash to
    // strand and nothing for the next `loop` start to read.
    expect(duringMerge).not.toContain("merging");
    expect(await stateRootEntriesNow(fx.repo)).not.toContain("merging");
    // And the rewrite the marker's removal used to wait on really landed, so
    // the window above spanned the whole merge rather than half of it.
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([]);
  });
});

describe("Dispatcher — trunk moves only by fast-forward to a judged candidate", () => {
  /**
   * The paths the chain's own provisioning hook was handed, candidates only:
   * a merge's tree is named `candidate-<tip>-<pid>-<n>` and a build
   * worktree's is named for its slot, so the hook's own record separates the
   * two without this file re-deriving either name. A run that provisioned no
   * candidate at all leaves this empty, which is what every case below
   * asserts a count against before it rules on one
   * (`.claude/rules/engineering.md`, *A green verdict is proven
   * non-vacuous*).
   */
  const candidatesAmong = (provisioned: readonly string[]): string[] =>
    provisioned.filter((p) => basename(p).startsWith("candidate-"));
  /**
   * One file's content at a commit, read out of git's own object store rather
   * than off the checkout: the two differ exactly where a case's claim lives —
   * a refused carry leaves the span's commit readable while the tree carries
   * the operator's own line on that path.
   */
  const fileAtRef = async (
    repo: string,
    sha: string,
    rel: string,
  ): Promise<string> => {
    const { stdout } = await exec("git", ["show", `${sha}:${rel}`], {
      cwd: repo,
    });
    return stdout;
  };

  /** A phase whose `setupWorktree` records every tree the tick provisioned. */
  const recordingPhase = (gates: Gate[], provisioned: string[]): Phase =>
    makePhase({
      name: "build",
      concurrency: "fanout",
      gates,
      setupWorktree: (ctx: WorktreeSetupContext) => {
        provisioned.push(ctx.worktreePath);
        return Promise.resolve();
      },
    });

  /**
   * One `build` wave over a single entry, with `interfere` run in the primary
   * checkout from inside the `afterMerge` gate over every candidate the carry
   * cuts — the one window another writer can reach that checkout in between a
   * span's pick and the fast-forward that would carry it to trunk.
   *
   * Hands back the two counts every case here rules against before it rules
   * on a fate: the candidates the chain's hook was handed and the shas its
   * gate judged (`.claude/rules/engineering.md`, *A green verdict is proven
   * non-vacuous*).
   */
  const waveWithAnotherWriter = async (opts: {
    tag: string;
    /** The one path this span's agent commits, and the entry declares. */
    file: string;
    /** Run in the primary checkout, once per candidate, by round number. */
    interfere: (round: number) => Promise<void>;
  }): Promise<{
    outcome: TickOutcome;
    judged: string[];
    candidates: string[];
    trunkBefore: string;
  }> => {
    const slug = opts.tag.toLowerCase();
    await writePending(fx.repo, [makeEntry(opts.tag, [opts.file])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const trunkBefore = await head(fx.repo);
    const judged: string[] = [];
    const provisioned: string[] = [];
    const writes: Gate = {
      name: `${slug}-writer`,
      when: "afterMerge",
      async run(ctx) {
        judged.push(ctx.commitSha);
        await opts.interfere(judged.length);
        return { ok: true, message: "clean" };
      },
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [recordingPhase([writes], provisioned)],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        [slug]: async (cwd) => {
          await writeAndCommit(
            cwd,
            opts.file,
            `${opts.tag}'s line\n`,
            `build(${opts.tag}): ship`,
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });
    const outcome = await dispatcher.tick();
    return {
      outcome,
      judged,
      candidates: candidatesAmong(provisioned),
      trunkBefore,
    };
  };

  it("a green candidate carries the span and its ledger commit, and trunk fast-forwards to it in one move", async () => {
    await writePending(fx.repo, [makeEntry("FF-GREEN", ["src/ff-green.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const before = await trunkRefUpdates(fx.repo);
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-green": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/ff-green.ts",
            "green\n",
            "build(FF-GREEN): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity: the span shipped, so there was a fast-forward to read.
    expect(outcome.result?.shippedTags).toEqual(["FF-GREEN"]);

    // The one move: trunk took exactly one ref update for this merge, and it
    // was a fast-forward — not a pick that moved it and a ledger commit that
    // moved it again, with an ungated tip in between.
    const after = await trunkRefUpdates(fx.repo);
    const added = after.slice(0, after.length - before.length);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/^[0-9a-f]{40} merge [0-9a-f]{40}: Fast-forward$/);

    // And what it moved trunk to carries both: the entry's ledger commit on
    // top of the span the gates judged under it.
    const log = await exec("git", ["log", "--format=%s", "-n", "2"], {
      cwd: fx.repo,
    });
    expect(log.stdout.trim().split("\n")).toEqual([
      "chore(flume): ship FF-GREEN",
      "build(FF-GREEN): ship",
    ]);
    expect(existsSync(join(fx.repo, "src", "ff-green.ts"))).toBe(true);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("a red afterMerge gate discards the candidate and trunk never named the span", async () => {
    await writePending(fx.repo, [makeEntry("FF-RED", ["src/ff-red.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let judged: string | undefined;
    let judgedIn: string | undefined;
    const veto: Gate = {
      name: "ff-veto",
      when: "afterMerge",
      run(ctx) {
        judged = ctx.commitSha;
        judgedIn = ctx.repoRoot;
        return Promise.resolve({ ok: false, message: "ff veto" });
      },
    };

    const before = await trunkRefUpdates(fx.repo);
    const provisioned: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [recordingPhase([veto], provisioned)],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-red": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/ff-red.ts",
            "red\n",
            "build(FF-RED): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity: a span really was picked and really was judged, in a candidate
    // of its own.
    expect(judged).toMatch(/^[0-9a-f]{40}$/);
    expect(candidatesAmong(provisioned)).toEqual([judgedIn]);

    // The candidate is the whole cost of the red.
    expect(existsSync(judgedIn!)).toBe(false);
    // And trunk never named what it held: no ref update of the branch carries
    // that sha, and no commit trunk stands on reaches it. The one update this
    // tick did take is the footprint record, which has no span behind it.
    const after = await trunkRefUpdates(fx.repo);
    const added = after.slice(0, after.length - before.length);
    expect(added).toHaveLength(1);
    expect(added[0]).toContain(
      "chore(flume): record merge-failure footprints for FF-RED",
    );
    expect(added.some((line) => line.startsWith(judged!))).toBe(false);
    expect(await git.isAncestor(fx.repo, judged!, await head(fx.repo))).toBe(
      false,
    );

    // The entry stays pending and its content never reached the checkout.
    expectShippedTags(outcome.result, []);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["FF-RED"]);
    expect(existsSync(join(fx.repo, "src", "ff-red.ts"))).toBe(false);
  });

  it("a cherry-pick that conflicts discards the candidate and leaves the entry pending", async () => {
    // The established conflict vector: two entries whose declared files are
    // disjoint — so they fan out together — both committing one *undeclared*
    // path, with the loser's agent held until the winner's span is on trunk.
    // Its candidate is then cut at a tip already holding the other content,
    // and the pick of its own commit conflicts there.
    await writePending(fx.repo, [
      makeEntry("FF-WIN", ["src/ff-win.ts"]),
      makeEntry("FF-CLASH", ["src/ff-clash.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const provisioned: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [recordingPhase([], provisioned)],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-win": async (cwd) => {
          await mkdir(join(cwd, "src"), { recursive: true });
          await writeFile(join(cwd, "src", "ff-win.ts"), "win\n");
          await writeFile(join(cwd, "src", "shared.ts"), "from-win\n");
          await exec("git", ["add", "."], { cwd });
          await exec("git", ["commit", "-q", "-m", "build(FF-WIN): ship"], {
            cwd,
          });
        },
        "ff-clash": async (cwd) => {
          await awaitOnTrunk(fx.repo, "build(FF-WIN): ship");
          await mkdir(join(cwd, "src"), { recursive: true });
          await writeFile(join(cwd, "src", "ff-clash.ts"), "clash\n");
          await writeFile(join(cwd, "src", "shared.ts"), "from-clash\n");
          await exec("git", ["add", "."], { cwd });
          await exec("git", ["commit", "-q", "-m", "build(FF-CLASH): ship"], {
            cwd,
          });
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    expectNoFindings(throwsInAgentBodies());
    // Vacuity: the pick really conflicted, rather than this case having
    // raced its two spans into some other fate.
    expect(
      outcome.verdict?.mergeOutcomes.find((m) => m.entryTag === "FF-CLASH")
        ?.outcome,
    ).toBe("cherry-pick-conflict");

    // Both merges built a candidate, and neither survives the carry — the
    // conflicting one's is discarded exactly as the green one's is.
    const candidates = candidatesAmong(provisioned);
    expect(candidates).toHaveLength(2);
    expect(candidates.filter((p) => existsSync(p))).toEqual([]);

    // The sibling ships, the conflicting entry stays pending, and the
    // conflict never reached the primary checkout: trunk holds the winner's
    // content, not a merge in progress over it.
    expect(outcome.result?.shippedTags).toEqual(["FF-WIN"]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "FF-CLASH",
    ]);
    expect(await readFile(join(fx.repo, "src", "shared.ts"), "utf8")).toBe(
      "from-win\n",
    );
    expect(existsSync(join(fx.repo, "src", "ff-clash.ts"))).toBe(false);
  });

  it("a gate that throws discards the candidate and the tick still reports every gate that ran", async () => {
    await writePending(fx.repo, [makeEntry("FF-BOOM", ["src/ff-boom.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const BOOM = "the merge gate died: ENOENT spawning vitest";
    let judged: string | undefined;
    let judgedIn: string | undefined;
    const first: Gate = {
      name: "ff-first",
      when: "afterMerge",
      run(ctx) {
        judged = ctx.commitSha;
        judgedIn = ctx.repoRoot;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };
    const explodes: Gate = {
      name: "ff-explodes",
      when: "afterMerge",
      run() {
        throw new Error(BOOM);
      },
    };

    const before = await trunkRefUpdates(fx.repo);
    const provisioned: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [recordingPhase([first, explodes], provisioned)],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-boom": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/ff-boom.ts",
            "boom\n",
            "build(FF-BOOM): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Every gate that ran is on the verdict — the one that answered and the
    // one that raised, with the raise recorded as that gate's own failure.
    expect(outcome.verdict?.gateResults).toContainEqual({
      gate: "ff-first",
      ok: true,
      message: "captured",
    });
    expect(outcome.verdict?.gateResults).toContainEqual({
      gate: "ff-explodes",
      ok: false,
      message: BOOM,
      details: expect.stringContaining(BOOM),
    });

    // And the throw cost one directory: the candidate is gone, and trunk
    // never named the commit the gates were judging in it.
    expect(judged).toMatch(/^[0-9a-f]{40}$/);
    expect(candidatesAmong(provisioned)).toEqual([judgedIn]);
    expect(existsSync(judgedIn!)).toBe(false);
    const after = await trunkRefUpdates(fx.repo);
    const added = after.slice(0, after.length - before.length);
    expect(added.some((line) => line.startsWith(judged!))).toBe(false);
    expect(await git.isAncestor(fx.repo, judged!, await head(fx.repo))).toBe(
      false,
    );
    expectShippedTags(outcome.result, []);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["FF-BOOM"]);
  });

  it("a later span's red gate leaves the siblings trunk already fast-forwarded to shipped", async () => {
    await writePending(fx.repo, [
      makeEntry("FF-EARLY", ["src/ff-early.ts"]),
      makeEntry("FF-LATE", ["src/ff-late.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // The later span's candidate, as its own gate found it: cut at a tip
    // trunk had already fast-forwarded to the sibling's ship.
    let lateSawSibling: boolean | undefined;
    const veto: Gate = {
      name: "ff-late-veto",
      when: "afterMerge",
      run(ctx) {
        if (!existsSync(join(ctx.cwd, "src", "ff-late.ts"))) {
          return Promise.resolve({ ok: true, message: "clean" });
        }
        lateSawSibling = existsSync(join(ctx.cwd, "src", "ff-early.ts"));
        return Promise.resolve({ ok: false, message: "late veto" });
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({ name: "build", concurrency: "fanout", gates: [veto] }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-early": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/ff-early.ts",
            "early\n",
            "build(FF-EARLY): ship",
          );
        },
        "ff-late": async (cwd) => {
          await awaitOnTrunk(fx.repo, "build(FF-EARLY): ship");
          await writeAndCommit(
            cwd,
            "src/ff-late.ts",
            "late\n",
            "build(FF-LATE): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    expectNoFindings(throwsInAgentBodies());
    // Vacuity: the later span's gate really did run over a candidate, and
    // really did refuse it.
    expect(lateSawSibling, "the later span's gate never ran").toBe(true);
    expect(
      outcome.verdict?.mergeOutcomes.find((m) => m.entryTag === "FF-LATE")
        ?.outcome,
    ).toBe("afterMerge-reverted");

    // The sibling stays shipped: its commit is on trunk, its entry left the
    // queue, and nothing of the later red reached back for it.
    expect(outcome.result?.shippedTags).toEqual(["FF-EARLY"]);
    expect(await readFile(join(fx.repo, "src", "ff-early.ts"), "utf8")).toBe(
      "early\n",
    );
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["FF-LATE"]);
    expect(existsSync(join(fx.repo, "src", "ff-late.ts"))).toBe(false);
  });

  it("a span taken back off is rowed as an afterMerge-reverted merge outcome with its footprint", async () => {
    await writePending(fx.repo, [makeEntry("FF-ROW", ["src/ff-row.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let judged: string | undefined;
    const veto: Gate = {
      name: "ff-row-veto",
      when: "afterMerge",
      run(ctx) {
        judged = ctx.commitSha;
        return Promise.resolve({ ok: false, message: "row veto" });
      },
    };

    const trunkBefore = await head(fx.repo);
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({ name: "build", concurrency: "fanout", gates: [veto] }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-row": async (cwd) => {
          // Two paths, one of them undeclared: the row carries what the span
          // actually touched, which is what the retry's partition reads.
          await mkdir(join(cwd, "src"), { recursive: true });
          await writeFile(join(cwd, "src", "ff-row.ts"), "row\n");
          await writeFile(join(cwd, "src", "ff-row-extra.ts"), "extra\n");
          await exec("git", ["add", "."], { cwd });
          await exec("git", ["commit", "-q", "-m", "build(FF-ROW): ship"], {
            cwd,
          });
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity: the span was judged, so there is a row to read.
    expect(judged).toMatch(/^[0-9a-f]{40}$/);
    expect(outcome.verdict?.mergeOutcomes ?? []).not.toHaveLength(0);
    expect(outcome.verdict?.mergeOutcomes).toContainEqual({
      entryTag: "FF-ROW",
      outcome: "afterMerge-reverted",
      footprint: ["src/ff-row-extra.ts", "src/ff-row.ts"],
      baseSha: trunkBefore,
      headSha: judged,
    });
    // And the entry keeps that footprint in the queue for its retry.
    expect(readPendingFromDisk(fx.repo)[0]?.observedFiles).toEqual([
      "src/ff-row-extra.ts",
      "src/ff-row.ts",
    ]);
  });

  it("a trunk that moved under a candidate refuses the fast-forward and the span is carried again onto the new tip", async () => {
    await writePending(fx.repo, [makeEntry("FF-ABSORB", ["src/ff-absorb.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // An operator's commit landed on trunk from inside the `afterMerge` gate:
    // the one window where the candidate is cut, its span is picked, and
    // trunk has not yet fast-forwarded to it. Once — the re-carry runs these
    // gates again over the candidate cut at the tip the commit left, and a
    // second commit there would move trunk out from under every candidate
    // forever.
    const judged: string[] = [];
    const operatorCommits: Gate = {
      name: "ff-absorb-operator",
      when: "afterMerge",
      async run(ctx) {
        judged.push(ctx.commitSha);
        if (judged.length === 1) {
          await writeAndCommit(
            fx.repo,
            "operator.md",
            "operator\n",
            "docs: an operator's own commit",
          );
        }
        return { ok: true, message: "clean" };
      },
    };

    const trunkBefore = await head(fx.repo);
    const provisioned: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [recordingPhase([operatorCommits], provisioned)],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-absorb": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/ff-absorb.ts",
            "absorb\n",
            "build(FF-ABSORB): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity: the carry really ran twice — one candidate trunk moved under,
    // one cut at the tip it moved to — so there was a refused fast-forward
    // and a second carry to rule on.
    expect(judged).toHaveLength(2);
    expect(candidatesAmong(provisioned)).toHaveLength(2);
    expect(candidatesAmong(provisioned).filter((p) => existsSync(p))).toEqual(
      [],
    );

    // The span is on trunk, over the commit that moved it: the foreign commit
    // sits under the span's, exactly as if it had landed between ticks, and
    // the entry left the queue.
    expect(outcome.result?.shippedTags).toEqual(["FF-ABSORB"]);
    const log = await exec("git", ["log", "--format=%s", "-n", "3"], {
      cwd: fx.repo,
    });
    expect(log.stdout.trim().split("\n")).toEqual([
      "chore(flume): ship FF-ABSORB",
      "build(FF-ABSORB): ship",
      "docs: an operator's own commit",
    ]);
    expect(await readFile(join(fx.repo, "operator.md"), "utf8")).toBe(
      "operator\n",
    );
    expect(existsSync(join(fx.repo, "src", "ff-absorb.ts"))).toBe(true);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);

    // And the absorption is not interference: trunk moved under the carry,
    // the carry absorbed it, and no tick-level `tipMoved` fact is reported
    // for a span that shipped.
    expect(outcome.verdict?.tipMoved ?? false).toBe(false);
    expect(await git.isAncestor(fx.repo, trunkBefore, await head(fx.repo))).toBe(
      true,
    );
  });

  it("a writer that moves trunk under every candidate is reported tip-moved rather than carried forever", async () => {
    await writePending(fx.repo, [makeEntry("FF-CHASE", ["src/ff-chase.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // A writer committing in every gate window moves trunk out from under
    // each candidate in turn. The absorption is bounded, so the carry gives
    // up and reports the fact rather than chasing the tip for as long as the
    // writer keeps going — and the entry is carried again by the tick that
    // next holds it.
    const judged: string[] = [];
    const operatorKeepsCommitting: Gate = {
      name: "ff-chase-operator",
      when: "afterMerge",
      async run(ctx) {
        judged.push(ctx.commitSha);
        await writeAndCommit(
          fx.repo,
          `operator-${judged.length}.md`,
          "operator\n",
          `docs: operator commit ${judged.length}`,
        );
        return { ok: true, message: "clean" };
      },
    };

    const provisioned: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [recordingPhase([operatorKeepsCommitting], provisioned)],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-chase": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/ff-chase.ts",
            "chase\n",
            "build(FF-CHASE): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity and the bound together: the carry was made twice and stopped —
    // the absorption spent on the first mover, the second reported.
    expect(judged).toHaveLength(2);
    expect(candidatesAmong(provisioned)).toHaveLength(2);

    // Nothing of the span on trunk, the writer's own commits untouched, the
    // entry pending, and the refusal named as the tick fact it is.
    expectShippedTags(outcome.result, []);
    expect(outcome.verdict?.tipMoved).toBe(true);
    expect(
      outcome.verdict?.mergeOutcomes.find((m) => m.entryTag === "FF-CHASE")
        ?.outcome,
    ).toBe("tip-moved");
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "FF-CHASE",
    ]);
    expect(existsSync(join(fx.repo, "src", "ff-chase.ts"))).toBe(false);
    expect(await readFile(join(fx.repo, "operator-2.md"), "utf8")).toBe(
      "operator\n",
    );
  });

  it("an uncommitted change on a path the span touched refuses the fast-forward with both writers' work in place", async () => {
    await writePending(fx.repo, [makeEntry("FF-COLLIDE", ["README.md"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // The operator's unstaged edit lands on the path the span rewrote from
    // inside the `afterMerge` gate — the same window the moved-trunk case
    // above uses. Staged before the tick it would refuse the pick instead,
    // which is a different leg.
    const judged: string[] = [];
    const operatorEdits: Gate = {
      name: "ff-collide-operator",
      when: "afterMerge",
      async run(ctx) {
        judged.push(ctx.commitSha);
        await writeFile(join(fx.repo, "README.md"), "operator's own line\n");
        return { ok: true, message: "clean" };
      },
    };

    const trunkBefore = await head(fx.repo);
    const provisioned: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [recordingPhase([operatorEdits], provisioned)],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-collide": async (cwd) => {
          await writeAndCommit(
            cwd,
            "README.md",
            "the span's line\n",
            "build(FF-COLLIDE): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity: one candidate was cut and judged, and the collision refused
    // the move rather than the carry being re-run into the same wall — trunk
    // never moved, so there is no new tip to carry onto.
    expect(judged).toHaveLength(1);
    expect(candidatesAmong(provisioned)).toHaveLength(1);

    // Trunk stands exactly where it stood: the span is unshipped and its
    // entry stays in the queue for a fresh retry.
    expect(await head(fx.repo)).toBe(trunkBefore);
    expectShippedTags(outcome.result, []);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "FF-COLLIDE",
    ]);

    // Both writers' work is where its author left it. The operator's edit is
    // in the tree, unstaged and uncommitted, with nothing of the span written
    // over it...
    expect(await readFile(join(fx.repo, "README.md"), "utf8")).toBe(
      "operator's own line\n",
    );
    const { stdout: status } = await exec("git", ["status", "--porcelain"], {
      cwd: fx.repo,
    });
    expect(status).toContain("README.md");
    expect(await fileAtRef(fx.repo, trunkBefore, "README.md")).toBe("seed\n");
    // ...and the span's own commit is still readable at the sha the row
    // names, which is the whole recovery handle a refused carry leaves.
    const row = outcome.verdict?.mergeOutcomes.find(
      (m) => m.entryTag === "FF-COLLIDE",
    );
    expect(row?.outcome).toBe("uncommitted-work");
    expect(await fileAtRef(fx.repo, row!.headSha!, "README.md")).toBe(
      "the span's line\n",
    );
  });

  it("a fast-forward refused by uncommitted work rows its own fate rather than tip-moved", async () => {
    // The two refusals one `--ff-only` raises, told apart by the tip git
    // stood at when it refused (`FastForwardRefusedError`, `src/git.ts`):
    // this one is the checkout declining, so trunk never moved and no later
    // tip clears it — the work in that tree is a bystander's to commit or
    // discard. A row reading `tip-moved` would send an operator looking for
    // the writer that moved a ref nothing moved.
    const { outcome, judged, candidates, trunkBefore } =
      await waveWithAnotherWriter({
        tag: "FF-FATE",
        file: "README.md",
        interfere: async () => {
          await writeFile(join(fx.repo, "README.md"), "operator's own line\n");
        },
      });

    // Vacuity: one candidate was cut and judged, so a fast-forward was
    // reached and refused — and trunk stands where it stood, which is what
    // separates this refusal from the one above it.
    expect(judged).toHaveLength(1);
    expect(candidates).toHaveLength(1);
    expect(await head(fx.repo)).toBe(trunkBefore);

    const row = outcome.verdict?.mergeOutcomes.find(
      (m) => m.entryTag === "FF-FATE",
    );
    expect(row?.outcome).toBe("uncommitted-work");
  });

  it("a fast-forward refused by uncommitted work leaves the tick's tip-moved fact unset", async () => {
    const { outcome, judged, candidates, trunkBefore } =
      await waveWithAnotherWriter({
        tag: "FF-NORACE",
        file: "README.md",
        interfere: async () => {
          await writeFile(join(fx.repo, "README.md"), "operator's own line\n");
        },
      });

    // Vacuity: the refusal really happened, which is what the absent fact is
    // claimed over — the tick fact reads absent on a tick that never reached
    // a fast-forward at all.
    expect(judged).toHaveLength(1);
    expect(candidates).toHaveLength(1);
    expect(await head(fx.repo)).toBe(trunkBefore);
    expect(
      outcome.verdict?.mergeOutcomes.find((m) => m.entryTag === "FF-NORACE")
        ?.outcome,
    ).toBe("uncommitted-work");

    // Nothing raced: no ref moved under this tick, so the backstop fact the
    // supervisor reads as "something else is writing to this ref" is unset.
    expect(outcome.verdict?.tipMoved).toBeUndefined();
  });

  it("a fast-forward refused by a trunk that moved rows tip-moved and sets the tick's tip-moved fact", async () => {
    // The other refusal, beside its twin: a writer committing in every gate
    // window moves trunk out from under each candidate in turn, so the one
    // absorption is spent and the second refusal is reported — a ref that
    // raced, which is exactly what the tick fact is for.
    const { outcome, judged, candidates } = await waveWithAnotherWriter({
      tag: "FF-RACED",
      file: "src/ff-raced.ts",
      interfere: async (round) => {
        await writeAndCommit(
          fx.repo,
          `writer-${round}.md`,
          "writer\n",
          `docs: writer commit ${round}`,
        );
      },
    });

    // Vacuity and the bound together: the carry was made twice and stopped.
    expect(judged).toHaveLength(2);
    expect(candidates).toHaveLength(2);
    expect(
      outcome.verdict?.mergeOutcomes.find((m) => m.entryTag === "FF-RACED")
        ?.outcome,
    ).toBe("tip-moved");
    expect(outcome.verdict?.tipMoved).toBe(true);
  });

  it("a fast-forward leaves an uncommitted change on a path the span did not touch standing", async () => {
    await writePending(fx.repo, [makeEntry("FF-BYSTAND", ["src/ff-bystand.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // Two bystander edits on paths the span never names: one staged from
    // inside the gate (mid-carry, past the pick), one unstaged before the
    // tick began. The move updates only the paths that differ, so neither is
    // in its way.
    let judged: string | undefined;
    const operatorStages: Gate = {
      name: "ff-bystand-operator",
      when: "afterMerge",
      async run(ctx) {
        judged = ctx.commitSha;
        await writeFile(join(fx.repo, "operator-staged.txt"), "staged work\n");
        await exec("git", ["add", "--", "operator-staged.txt"], {
          cwd: fx.repo,
        });
        return { ok: true, message: "clean" };
      },
    };

    await writeFile(join(fx.repo, "operator-unstaged.txt"), "unstaged work\n");

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            gates: [operatorStages],
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ff-bystand": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/ff-bystand.ts",
            "bystand\n",
            "build(FF-BYSTAND): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity: the span really did reach trunk, so there was a fast-forward
    // for the bystander work to survive.
    expect(judged).toMatch(/^[0-9a-f]{40}$/);
    expect(outcome.result?.shippedTags).toEqual(["FF-BYSTAND"]);
    expect(existsSync(join(fx.repo, "src", "ff-bystand.ts"))).toBe(true);

    // Both bystander edits stand, in the state their author left them.
    expect(
      await readFile(join(fx.repo, "operator-staged.txt"), "utf8"),
    ).toBe("staged work\n");
    expect(
      await readFile(join(fx.repo, "operator-unstaged.txt"), "utf8"),
    ).toBe("unstaged work\n");
    const { stdout: staged } = await exec(
      "git",
      ["diff", "--cached", "--name-only"],
      { cwd: fx.repo },
    );
    expect(staged.trim()).toBe("operator-staged.txt");
    const { stdout: status } = await exec("git", ["status", "--porcelain"], {
      cwd: fx.repo,
    });
    expect(status).toContain("operator-unstaged.txt");
  });
});

describe("Dispatcher fanout — afterMerge gate failure reverts only the offending entry", () => {
  it("ships the N−1 clean siblings, reverts only the offending entry, keeps it pending with the prior-attempt block; per-entry agent fanout stays parallel", async () => {
    // ISO-PASS and ISO-FAIL fan out concurrently (disjoint declared files →
    // same batch). The afterMerge gate vetoes any candidate carrying
    // ISO-FAIL's file, so it fails for ISO-FAIL's commit and passes for
    // ISO-PASS's — independent of cherry-pick order.
    const entries = [
      makeEntry("ISO-PASS", ["src/iso-pass.ts"]),
      makeEntry("ISO-FAIL", ["src/iso-fail.ts"]),
    ];
    await writePending(fx.repo, entries);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const preHead = await head(fx.repo);

    const isoVeto: Gate = {
      name: "iso-veto",
      when: "afterMerge",
      async run({ cwd }) {
        // Per-entry: the gate sees the trunk with exactly one more entry
        // cherry-picked. Veto iff that entry is the offending one.
        return existsSync(join(cwd, "src", "iso-fail.ts"))
          ? {
              ok: false,
              message: "iso veto",
              details: "ISO-FAIL-DETAIL-QQQ",
            }
          : { ok: true, message: "clean" };
      },
    };

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [isoVeto],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // Parallelism probe: per-entry afterMerge isolation must not serialize
    // the agent fanout. Rather than holding both invocations open for a
    // fixed real-time window (flaky under CPU contention — the window can
    // elapse before a delayed second invocation even starts), gate release
    // on a barrier that only opens once `entries.length` invocations have
    // started. A genuinely parallel fanout opens it every time; a serialized
    // one leaves the first invocation waiting on a barrier the second never
    // reaches, which fails the test's own timeout instead of quietly
    // reporting a low-but-plausible maxInFlight.
    let inFlight = 0;
    let maxInFlight = 0;
    let started = 0;
    let releaseBarrier: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    const promptsBySlug: Record<string, string[]> = {};
    const agent: Agent = {
      name: "recording-fanout",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        (promptsBySlug[slug] ??= []).push(inv.prompt);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        started++;
        if (started >= entries.length) releaseBarrier();
        await barrier;
        inFlight--;
        const file =
          slug === "iso-pass" ? "src/iso-pass.ts" : "src/iso-fail.ts";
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

    const first = await dispatcher.tick();

    // Both agents ran concurrently — the fanout is still parallel.
    expect(maxInFlight).toBe(2);

    // Only ISO-PASS shipped; the offending entry's change is NOT on trunk.
    expect(first.result?.committed).toBe(true);
    expect(first.result?.shippedTags).toEqual(["ISO-PASS"]);
    expect(await readFile(join(fx.repo, "src/iso-pass.ts"), "utf8")).toBe(
      "iso-pass\n",
    );
    expect(existsSync(join(fx.repo, "src", "iso-fail.ts"))).toBe(false);

    // Trunk advanced past preHead (ISO-PASS cherry-pick + ship chore), NOT
    // reset to preHead — the whole-wave blast radius is gone.
    expect(await head(fx.repo)).not.toBe(preHead);

    // ISO-FAIL stays pending; ISO-PASS removed by the ship chore.
    const onDisk = readPendingFromDisk(fx.repo);
    expect(onDisk.map((e) => e.tag)).toEqual(["ISO-FAIL"]);
    expect(first.result?.pendingAfter.map((e) => e.tag)).toEqual(["ISO-FAIL"]);

    // The reverted entry's *actual* commit footprint is recorded on the
    // entry, so the next partition separates the retry from whatever it
    // collided with even where declared `files` under-stated the reach.
    expect(onDisk[0]!.observedFiles).toEqual(["src/iso-fail.ts"]);

    // The offending entry's afterMerge gate failure is recorded; the clean
    // sibling's passing run is too.
    const gr = first.result?.gateResults ?? [];
    expect(gr.some((g) => g.gate === "iso-veto" && !g.ok)).toBe(true);
    expect(gr.some((g) => g.gate === "iso-veto" && g.ok)).toBe(true);

    // The verdict's merge outcomes distinguish "merged" from
    // "afterMerge-reverted" per entry, and the failing gate's own detail
    // (the fact behind the revert) rides along verbatim.
    expect(
      [...(first.verdict?.mergeOutcomes ?? [])].sort((a, b) =>
        (a.entryTag ?? "").localeCompare(b.entryTag ?? ""),
      ),
    ).toEqual([
      {
        entryTag: "ISO-FAIL",
        outcome: "afterMerge-reverted",
        footprint: ["src/iso-fail.ts"],
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
      {
        entryTag: "ISO-PASS",
        outcome: "merged",
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
    ]);
    const verdictVeto = first.verdict?.gateResults.find(
      (g) => g.gate === "iso-veto" && !g.ok,
    );
    expect(verdictVeto?.details).toBe("ISO-FAIL-DETAIL-QQQ");

    // Generalized past provisioning: a gate revert is recorded with a
    // signature derived from the gate's own name plus its failure output —
    // the `details` above is a separate, richer channel; the signature is
    // the bounded comparison key superviseLoop's backstop keys off.
    expect(first.verdict?.gateFailures).toEqual([
      {
        tag: "ISO-FAIL",
        quarantineKey: expect.stringMatching(/^iso-fail@[0-9a-f]{10}$/),
        signature: "iso-veto: iso veto",
        message: "iso veto",
      },
    ]);

    // Retry wave: only ISO-FAIL is still pickable. Its prompt carries the
    // gate-revert block (afterMerge); ISO-PASS never runs again.
    baton.wake("build");
    await dispatcher.tick();

    const passPrompts = promptsBySlug["iso-pass"] ?? [];
    const failPrompts = promptsBySlug["iso-fail"] ?? [];
    expect(passPrompts.length).toBe(1); // shipped — never retried
    expect(passPrompts[0]).not.toContain("<prior-attempt>");
    expect(failPrompts.length).toBe(2); // reverted — retried
    // First attempt: no false signal.
    expect(failPrompts[0]).not.toContain("<prior-attempt>");
    // Retry: the gate-revert block, afterMerge, with the gate detail.
    expect(failPrompts[1]).toContain("<prior-attempt>");
    expect(failPrompts[1]).toContain("Failing gate: iso-veto");
    expect(failPrompts[1]).toContain("Reverted at: afterMerge");
    expect(failPrompts[1]).toContain("ISO-FAIL-DETAIL-QQQ");
  });
});

// ---------- a gate that throws is a gate that failed (GATE-THROW-IS-A-GATE-
// FAILURE, spec/chain.md "What a gate returns") ----------

describe("Dispatcher — a gate that throws is a gate that failed", () => {
  /** An `Error` a gate raises instead of returning its refusal. */
  const BOOM = "gate runner died: ENOENT spawning vitest";
  /**
   * The `details` a throw records: the raised error's own stack — its message
   * line followed by at least one frame. Matched rather than compared, since
   * the frames are the running file's real ones.
   */
  const STACK = expect.stringMatching(
    new RegExp(`^Error: ${BOOM.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*\\n\\s+at `),
  );

  function throwingGate(name: string, when: Gate["when"]): Gate {
    return {
      name,
      when,
      async run() {
        throw new Error(BOOM);
      },
    };
  }

  it("a gate that throws is recorded as that gate's failure carrying the error's message", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [throwingGate("explodes", "afterCommit")],
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/output.ts", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Vacuity (.claude/rules/engineering.md "A green verdict is proven
    // non-vacuous"): the gate loop really reached the throwing gate and really
    // produced a row.
    const reported = outcome.result?.gateResults ?? [];
    expect(reported, "the gate loop produced no rows").not.toHaveLength(0);
    // The throw is the gate's refusal, verbatim — no wrapper prose, no
    // synthesized message the chain never authored.
    expect(reported[0]).toEqual({
      gate: "explodes",
      ok: false,
      message: BOOM,
      details: STACK,
    });
    // …and the tick took the returned-refusal path from there: commit
    // reverted, verdict written, failure signature derived the same way.
    expect(outcome.result?.committed).toBe(false);
    expect(await head(fx.repo)).toBe(preHead);
    expect(existsSync(join(fx.repo, "src", "output.ts"))).toBe(false);
    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    expect(outcome.verdict?.gateResults).toEqual([
      { gate: "explodes", ok: false, message: BOOM, details: STACK },
    ]);
    expect(outcome.verdict?.gateFailures).toEqual([
      { signature: `explodes: ${BOOM}`, message: BOOM },
    ]);
    // Short-circuit is unchanged: writable-paths never ran.
    expect(reported.some((g) => g.gate === "writable-paths")).toBe(false);
  });

  it("a gate that throws records its stack as that gate's details", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [throwingGate("explodes", "afterCommit")],
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/output.ts", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Vacuity (.claude/rules/engineering.md "A green verdict is proven
    // non-vacuous"): the throwing gate really produced a row on the verdict —
    // the surface that keeps `details` at all.
    const rows = outcome.verdict?.gateResults ?? [];
    expect(rows, "the gate loop produced no rows").not.toHaveLength(0);
    const row = rows.find((g) => g.gate === "explodes");
    expect(row, "no row for the throwing gate").toBeDefined();

    // The stack, not a second copy of the message: the message is one line,
    // the details open with it and continue into the frames that raised it.
    const details = row?.details;
    expect(details, "the throw recorded no details").toBeTypeOf("string");
    expect(details).not.toBe(row?.message);
    expect(details).toMatch(/\n\s+at /);
    expect(details!.split("\n").length).toBeGreaterThan(1);
    expect(details).toContain(BOOM);
    // The raising frame is this file's gate body, not a dispatcher frame
    // synthesized where the throw was caught.
    expect(details).toContain("DispatcherMerge.test.ts");
  });

  it("a gate that throws a non-Error records the value as its message and no details", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    // No stack exists to record, so nothing is recorded — a `details` echoing
    // `message` would read as evidence while carrying none.
    const throwsAString: Gate = {
      name: "explodes",
      when: "afterCommit",
      async run() {
        throw "gate runner died, stackless";
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [throwsAString],
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/output.ts", "x\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    const rows = outcome.verdict?.gateResults ?? [];
    expect(rows, "the gate loop produced no rows").not.toHaveLength(0);
    expect(rows).toContainEqual({
      gate: "explodes",
      ok: false,
      message: "gate runner died, stackless",
    });
    expect(outcome.verdict?.noCommit).toBe("gate-revert");
  });

  it("a tick whose gate throws writes its verdict instead of dying inside the merge stage", async () => {
    await writePending(fx.repo, [makeEntry("THROW-M", ["src/throw-m.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // The merge window: this gate runs between THROW-M's pick onto the
    // candidate and the wave's queue rewrite, so a throw escaping here is
    // the death mid-merge spec/loop.md "Crash equals stop" bounds — trunk as
    // it was, the candidate discarded, nothing for an operator to reconcile.
    let duringMerge: string[] = [];
    const probeThenThrow: Gate = {
      name: "merge-explodes",
      when: "afterMerge",
      async run() {
        duringMerge = await stateRootEntriesNow(fx.repo);
        throw new Error(BOOM);
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            gates: [probeThenThrow],
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "throw-m": async (cwd) => {
          await writeAndCommit(cwd, "src/throw-m.ts", "m\n", "build: M");
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity: the gate really ran inside the merge, over a state root this
    // wave had already written under — otherwise the verdict below would be
    // the verdict of a tick that never reached the stage under test.
    expect(
      duringMerge,
      "the afterMerge gate never ran mid-merge",
    ).toContain(STATE_ROOT_NAMES.worktrees);
    // The tick's facts survive the gate's exception.
    expect(outcome.verdict).toBeDefined();
    expect(outcome.verdict?.gateResults).toContainEqual({
      gate: "merge-explodes",
      ok: false,
      message: BOOM,
      details: STACK,
    });
  });

  it("an afterMerge gate that throws reverts the merge as a returned refusal would", async () => {
    await writePending(fx.repo, [makeEntry("THROW-R", ["src/throw-r.ts"])]);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const prompts: string[] = [];
    const agent: Agent = {
      name: "recording-fanout",
      async invoke(inv) {
        prompts.push(inv.prompt);
        await writeAndCommit(inv.cwd, "src/throw-r.ts", "r\n", "build: R");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            gates: [throwingGate("merge-explodes", "afterMerge")],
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

    const outcome = await dispatcher.tick();

    // Vacuity: the entry really was picked and really was gated.
    expect(outcome.verdict?.mergeOutcomes ?? []).not.toHaveLength(0);
    // The merge came back off trunk, and the entry stayed in the queue.
    expectShippedTags(outcome.result, []);
    expect(existsSync(join(fx.repo, "src", "throw-r.ts"))).toBe(false);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "THROW-R",
    ]);
    expect(outcome.verdict?.mergeOutcomes).toContainEqual({
      entryTag: "THROW-R",
      outcome: "afterMerge-reverted",
      footprint: ["src/throw-r.ts"],
      baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
    });
    expect(outcome.verdict?.gateFailures).toEqual([
      {
        tag: "THROW-R",
        quarantineKey: expect.stringMatching(/^throw-r@[0-9a-f]{10}$/),
        signature: `merge-explodes: ${BOOM}`,
        message: BOOM,
      },
    ]);

    // The retry carries the same gate-revert block a returned refusal
    // would have written — the throw reached the agent as a gate failure.
    baton.wake("build");
    await dispatcher.tick();
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).not.toContain("<prior-attempt>");
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain("Failing gate: merge-explodes");
    expect(prompts[1]).toContain("Reverted at: afterMerge");
    expect(prompts[1]).toContain(BOOM);
    // …including the details a returned refusal's would carry: the stack,
    // not the one message line.
    expect(prompts[1]).toContain("Gate details:");
    expect(prompts[1]).toMatch(/\n\s+at /);
  });

  it("a singleton phase's afterMerge gate that throws reverts the span and leaves trunk at the tip it read", async () => {
    const preHead = await head(fx.repo);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [throwingGate("merge-explodes", "afterMerge")],
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/plan-out.ts", "content\n", "plan: derive");
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    const reported = outcome.verdict?.gateResults ?? [];
    expect(reported, "the afterMerge gate loop produced no rows").not.toHaveLength(0);
    expect(reported).toContainEqual({
      gate: "merge-explodes",
      ok: false,
      message: BOOM,
      details: STACK,
    });
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    expect(await head(fx.repo)).toBe(preHead);
    expect(existsSync(join(fx.repo, "src", "plan-out.ts"))).toBe(false);
  });
});

// ---------- shared-checkout keep-semantics revert (spec/loop.md "Tip
// verify — one writer per branch, absorption at the merge", "dropping
// it must not take bystanders") ----------

describe("Dispatcher — an afterMerge revert on the primary checkout preserves bystander state", () => {
  // A brand-new staged file — or a staged modification to any tracked file,
  // touched by the entry's span or not — makes git refuse the cherry-pick
  // itself ("your local changes would be overwritten by cherry-pick"),
  // before the dispatcher ever reaches the afterMerge-revert this entry
  // changes. So the staged bystander edit here lands from *inside* the
  // afterMerge gate's own callback — after the cherry-pick has already
  // landed cleanly, simulating an operator staging something mid-tick —
  // which is exactly the window the revert (not the cherry-pick) has to
  // respect.
  it("fanout: an afterMerge revert leaves an operator's unrelated staged/unstaged edit on the primary checkout intact", async () => {
    await writePending(fx.repo, [makeEntry("REVERT-ME", ["src/thing.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // The operator stages mid-tick on the **primary checkout**, which is not
    // the tree this gate runs in: an `afterMerge` gate judges the merge's
    // candidate (`spec/worktrees.md`, *Per-entry `afterMerge` revert
    // isolation*), and trunk is what the bystander's work sits on.
    const alwaysVeto: Gate = {
      name: "always-veto",
      when: "afterMerge",
      async run() {
        await writeFile(
          join(fx.repo, "operator-staged.txt"),
          "staged work",
        );
        await exec("git", ["add", "operator-staged.txt"], { cwd: fx.repo });
        return { ok: false, message: "veto", details: "REVERT-ME-DETAIL" };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [alwaysVeto],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "revert-me": async (cwd) => {
        await writeAndCommit(cwd, "src/thing.ts", "content\n", "build(REVERT-ME)");
      },
    });

    // The operator has unrelated unstaged work sitting on the primary
    // checkout while the tick runs, untouched by the entry's own files.
    await writeFile(join(fx.repo, "operator-unstaged.txt"), "unstaged work");

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // The entry's afterMerge gate always fails, so nothing ships and it
    // stays pending — the candidate was discarded and trunk never named it.
    expect(outcome.result?.committed).toBe(false);
    expect(existsSync(join(fx.repo, "src/thing.ts"))).toBe(false);
    expect(readPendingFromDisk(fx.repo)).toEqual([
      { ...makeEntry("REVERT-ME", ["src/thing.ts"]), observedFiles: ["src/thing.ts"] },
    ]);

    // The operator's bystander state — one staged mid-tick, one unstaged
    // before the tick — survived untouched. Nothing on this checkout was
    // reset, because nothing of the span was ever on it.
    expect(
      await readFile(join(fx.repo, "operator-unstaged.txt"), "utf8"),
    ).toBe("unstaged work");
    expect(
      await readFile(join(fx.repo, "operator-staged.txt"), "utf8"),
    ).toBe("staged work");
    const { stdout: status } = await exec(
      "git",
      ["status", "--porcelain"],
      { cwd: fx.repo },
    );
    expect(status).toContain("operator-staged.txt");
    expect(status).toContain("operator-unstaged.txt");
  });

  it("singleton: an afterMerge revert leaves an operator's unrelated staged/unstaged edit on the primary checkout intact", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const alwaysVeto: Gate = {
      name: "always-veto",
      when: "afterMerge",
      async run() {
        await writeFile(
          join(fx.repo, "operator-staged.txt"),
          "staged work",
        );
        await exec("git", ["add", "operator-staged.txt"], { cwd: fx.repo });
        return { ok: false, message: "veto" };
      },
    };
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [alwaysVeto],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/plan-out.ts", "content\n", "plan: attempt");
    });

    await writeFile(join(fx.repo, "operator-unstaged.txt"), "unstaged work");

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(false);
    expect(existsSync(join(fx.repo, "src/plan-out.ts"))).toBe(false);

    expect(
      await readFile(join(fx.repo, "operator-unstaged.txt"), "utf8"),
    ).toBe("unstaged work");
    expect(
      await readFile(join(fx.repo, "operator-staged.txt"), "utf8"),
    ).toBe("staged work");
    const { stdout: status } = await exec(
      "git",
      ["status", "--porcelain"],
      { cwd: fx.repo },
    );
    expect(status).toContain("operator-staged.txt");
    expect(status).toContain("operator-unstaged.txt");
  });
});

// ---------- an operator's own work on the primary checkout, across a merge
// (spec/loop.md "Crash equals stop": "No engine mutation destroys
// uncommitted state it did not author") ----------

describe("Dispatcher — a merge never writes the uncommitted work it found on the primary checkout", () => {
  it("fanout: a staged bystander edit never reaches the wave's cherry-pick and is left exactly as the operator had it", async () => {
    await writePending(fx.repo, [makeEntry("SHIP-IT", ["src/thing.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "ship-it": async (cwd) => {
        await writeAndCommit(cwd, "src/thing.ts", "content\n", "build(SHIP-IT)");
      },
    });

    // The operator has staged unrelated work on the primary checkout before
    // this tick's merge stage begins. Git refuses *any* cherry-pick outright
    // while the checkout carries staged content, disjoint or not ("your local
    // changes would be overwritten by cherry-pick") — and the pick does not
    // run there: it runs in the merge's candidate, a tree of its own
    // (`spec/worktrees.md`, *Per-entry `afterMerge` revert isolation*), so the
    // span lands and the fast-forward that carries it to trunk touches only
    // the paths that differ, leaving the staged file alone. That move is the
    // engine's one write to this checkout, and it refuses rather than
    // overwrite (spec/loop.md "Crash equals stop").
    await writeFile(join(fx.repo, "operator-staged.txt"), "bystander content\n");
    await exec("git", ["add", "operator-staged.txt"], { cwd: fx.repo });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["SHIP-IT"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    // The staged file is where the operator left it, staged and content
    // intact: the span shipped without the engine writing a path it did not
    // author, which is why there is no recovery handle on the verdict to need.
    expect(
      await readFile(join(fx.repo, "operator-staged.txt"), "utf8"),
    ).toBe("bystander content\n");
    const { stdout: staged } = await exec(
      "git",
      ["diff", "--cached", "--name-only"],
      { cwd: fx.repo },
    );
    expect(staged.trim()).toBe("operator-staged.txt");
  });
});

// ---------- entry-scoped write guard ----------

describe("Dispatcher fanout — entry-scoped write guard", () => {
  it("ships a scoped commit that stays inside entry.files ∪ entryChannelPaths", async () => {
    await writePending(fx.repo, [makeEntry("SCOPE-OK", ["src/ok.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "notes/**"],
      entryChannelPaths: ["notes/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // One commit touching the declared file AND an undeclared channel path.
    const agent = fanoutAgent({
      "scope-ok": async (cwd) => {
        await writeFile(join(cwd, "src", "ok.ts"), "ok\n");
        await mkdir(join(cwd, "notes"), { recursive: true });
        await writeFile(join(cwd, "notes", "finding.md"), "cross-tick\n");
        await exec("git", ["add", "."], { cwd });
        await exec("git", ["commit", "-q", "-m", "build(SCOPE-OK): ship"], {
          cwd,
        });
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

    expect(outcome.result?.shippedTags).toEqual(["SCOPE-OK"]);
    expect(await readFile(join(fx.repo, "src/ok.ts"), "utf8")).toBe("ok\n");
    expect(await readFile(join(fx.repo, "notes/finding.md"), "utf8")).toBe(
      "cross-tick\n",
    );
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("scopeWritesToEntry undeclared: a fanout tick's write allowance is byte-identical to a singleton tick's — writablePaths ceiling only, entry.files ignored", async () => {
    await writePending(fx.repo, [makeEntry("SCOPE-UNDECLARED", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      // scopeWritesToEntry not set — default false.
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // Commit touches the declared file AND an undeclared sibling that is
    // inside phase.writablePaths but outside entry.files — ships because
    // narrowing to the entry never engages without the opt-in.
    const agent = fanoutAgent({
      "scope-undeclared": async (cwd) => {
        await writeFile(join(cwd, "src", "a.ts"), "a\n");
        await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
        await exec("git", ["add", "."], { cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(SCOPE-UNDECLARED): ship"],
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

    expect(outcome.result?.shippedTags).toEqual(["SCOPE-UNDECLARED"]);
    expect(await readFile(join(fx.repo, "src/a.ts"), "utf8")).toBe("a\n");
    expect(await readFile(join(fx.repo, "src/stray.ts"), "utf8")).toBe(
      "stray\n",
    );
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("reverts a path outside entry scope but inside phase globs; the retry prompt names it", async () => {
    await writePending(fx.repo, [makeEntry("SCOPE-STRAY", ["src/a.ts"])]);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "recording-fanout",
      async invoke(inv) {
        prompts.push(inv.prompt);
        if (prompts.length === 1) {
          // Attempt 1: one commit touching the declared file AND a stray
          // sibling that is inside phase globs but undeclared by the entry.
          await writeFile(join(inv.cwd, "src", "a.ts"), "a\n");
          await writeFile(join(inv.cwd, "src", "stray.ts"), "stray\n");
          await exec("git", ["add", "."], { cwd: inv.cwd });
          await exec(
            "git",
            ["commit", "-q", "-m", "build(SCOPE-STRAY): overreach"],
            { cwd: inv.cwd },
          );
        } else {
          // Retry: stays inside the declared scope.
          await writeAndCommit(
            inv.cwd,
            "src/a.ts",
            "clean\n",
            "build(SCOPE-STRAY): retry",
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

    const first = await dispatcher.tick();

    // Whole-commit revert: nothing shipped, neither file reached trunk, the
    // entry stays pending.
    expect(first.result?.shippedTags).toEqual([]);
    expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(false);
    expect(existsSync(join(fx.repo, "src", "stray.ts"))).toBe(false);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "SCOPE-STRAY",
    ]);
    const gr = first.result?.gateResults ?? [];
    expect(gr.some((g) => g.gate === "writable-paths" && !g.ok)).toBe(true);

    // The wave's verdict carries this entry's tag and the
    // writable-paths gate's own violating-path detail — a chain reading
    // last-N verdicts sees `src/stray.ts` named, verbatim, no re-derivation.
    expect(first.verdict?.tags).toEqual(["SCOPE-STRAY"]);
    expect(first.verdict?.committed).toBe(false);
    expect(first.verdict?.noCommit).toBe("gate-revert");
    const verdictGate = first.verdict?.gateResults.find(
      (g) => g.gate === "writable-paths",
    );
    expect(verdictGate?.ok).toBe(false);
    expect(verdictGate?.details).toContain(
      "src/stray.ts (inside phase writablePaths but outside",
    );

    // Retry: the prior-attempt block names the out-of-scope path.
    baton.wake("build");
    const second = await dispatcher.tick();

    expect(prompts.length).toBe(2);
    expect(prompts[0]).not.toContain("<prior-attempt>");
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain("Failing gate: writable-paths");
    expect(prompts[1]).toContain("entry-scoped write allowance");
    // The gate's own detail line — not merely the diffStat — names the path.
    expect(prompts[1]).toContain(
      "src/stray.ts (inside phase writablePaths but outside",
    );
    // entry.files legitimately appearing in the harness block (the effective
    // fence) is correct behavior, not a leak — only pin
    // that a.ts (in-scope) is never named as the out-of-scope offender.
    expect(prompts[1]).not.toContain(
      "src/a.ts (inside phase writablePaths but outside",
    );

    // The in-scope retry ships.
    expect(second.result?.shippedTags).toEqual(["SCOPE-STRAY"]);
    expect(await readFile(join(fx.repo, "src/a.ts"), "utf8")).toBe("clean\n");
  });

  it("reverts a path inside entry.files but outside phase globs — the ceiling still binds", async () => {
    await writePending(fx.repo, [
      makeEntry("SCOPE-CEIL", ["src/c.ts", "outside/d.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "scope-ceil": async (cwd) => {
        await writeFile(join(cwd, "src", "c.ts"), "c\n");
        await mkdir(join(cwd, "outside"), { recursive: true });
        await writeFile(join(cwd, "outside", "d.ts"), "d\n");
        await exec("git", ["add", "."], { cwd });
        await exec("git", ["commit", "-q", "-m", "build(SCOPE-CEIL): ship"], {
          cwd,
        });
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
    expect(existsSync(join(fx.repo, "outside", "d.ts"))).toBe(false);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "SCOPE-CEIL",
    ]);

    // The persisted prior-attempt record names the ceiling violation, path
    // included.
    const record = JSON.parse(
      await readFile(
        join(fx.repo, ".flume", "prior-attempts", "entry", "scope-ceil.json"),
        "utf8",
      ),
    ) as { mode: string; gate: string; details?: string };
    expect(record.mode).toBe("gate-revert");
    expect(record.gate).toBe("writable-paths");
    expect(record.details).toContain("outside/d.ts");
    expect(record.details).toContain("outside phase writablePaths");
  });

  it("an in-worktree afterCommit gate revert leaves the same trunk footprint an afterMerge revert does", async () => {
    // Same shape as "reverts a path outside entry scope but inside phase
    // globs" above — a writable-paths gate revert that never reaches
    // cherry-pick — but this asserts the trunk footprint, not just the revert
    // itself.
    await writePending(fx.repo, [makeEntry("FOOT-STRAY", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const preHead = await head(fx.repo);

    const agent = fanoutAgent({
      "foot-stray": async (cwd) => {
        await writeFile(join(cwd, "src", "a.ts"), "a\n");
        await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
        await exec("git", ["add", "."], { cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(FOOT-STRAY): overreach"],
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

    // Whole-commit revert: nothing shipped, neither file reached trunk via
    // the entry's own commit, entry stays pending.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(false);
    expect(existsSync(join(fx.repo, "src", "stray.ts"))).toBe(false);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "FOOT-STRAY",
    ]);

    // Unlike a bare in-worktree revert, trunk still advances: the footprint
    // rides the existing footprint-commit mechanism (commitPendingUpdate),
    // the same one afterMerge failures use — this is the trunk footprint
    // the next plan tick's commit-delta needs, not just the gitignored
    // prior-attempt record.
    expect(await head(fx.repo)).not.toBe(preHead);

    const onDisk = readPendingFromDisk(fx.repo);
    expect(onDisk[0]!.observedFiles).toEqual(
      expect.arrayContaining(["src/a.ts", "src/stray.ts"]),
    );

    // The footprint commit's file list is not a second, independent
    // capture — it traces straight back to this tick's own TickVerdict
    // record (mergeOutcomes), the same one `commitPendingUpdate` read to
    // build the footprint commit above.
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        entryTag: "FOOT-STRAY",
        outcome: "afterCommit-reverted",
        footprint: expect.arrayContaining(["src/a.ts", "src/stray.ts"]),
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
    ]);
    expect(onDisk[0]!.observedFiles!.sort()).toEqual(
      [...outcome.verdict!.mergeOutcomes[0]!.footprint!].sort(),
    );

    // Generalized past provisioning: unlike the singleton afterCommit
    // revert, a fanout entry's own afterCommit gate revert carries the
    // entry's tag — the tagged failure superviseLoop's quarantine leg can
    // isolate for the rest of the run.
    expect(outcome.verdict?.gateFailures).toEqual([
      expect.objectContaining({ tag: "FOOT-STRAY", signature: expect.any(String) }),
    ]);
  });

  it("an in-worktree afterCommit gate revert derives the footprint from runAfterCommitGates' own gate-loop capture, not a second git show (.claude/rules/engineering.md 'the fix lands at the mechanism')", async () => {
    // Same FOOT-STRAY shape as the footprint test above, but pinned on the
    // git call count: runAfterCommitGates already shells out to `git diff
    // --name-only` once per entry to build the whole-span touchedPaths every
    // afterCommit gate reads (spec/loop.md "Tip verify — one writer per
    // branch, absorption at the merge", per-entry leg — the span's
    // cumulative footprint, not just the newest commit's). The fanout caller
    // re-deriving the identical span's footprint via a second diffNameOnly
    // call is the duplicate this test catches if it's ever reintroduced.
    await writePending(fx.repo, [makeEntry("FOOT-STRAY", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "foot-stray": async (cwd) => {
        await writeFile(join(cwd, "src", "a.ts"), "a\n");
        await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
        await exec("git", ["add", "."], { cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(FOOT-STRAY): overreach"],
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

    const diffNameOnlySpy = vi.spyOn(git, "diffNameOnly");

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual([]);
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        entryTag: "FOOT-STRAY",
        outcome: "afterCommit-reverted",
        footprint: expect.arrayContaining(["src/a.ts", "src/stray.ts"]),
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
    ]);

    // The reverted span's touched paths are computed exactly once — inside
    // runAfterCommitGates' own gate-loop capture — and reused by the fanout
    // caller's trunk-footprint grab, not re-derived via a second git call.
    //
    // Counted by argument shape, not by the bare call total: the revert also
    // reads the same range under `excludeDeleted` to place the prose snapshot
    // (`PriorAttemptStore.snapshotReverted`, `src/priorAttempts.ts`), which is
    // a different selection over one range rather than a second copy of this
    // footprint. A reintroduced duplicate still reds, because it would be a
    // second unfiltered read.
    const calls = diffNameOnlySpy.mock.calls;
    expect(calls.filter((c) => c[3]?.excludeDeleted !== true)).toHaveLength(1);
    // And the snapshot's own read really did happen on this path, so the
    // filter above is discriminating rather than vacuously true.
    expect(calls.filter((c) => c[3]?.excludeDeleted === true)).toHaveLength(1);
  });

  it("singleton ticks keep phase-wide scope — undeclared paths inside globs still ship", async () => {
    // Pending declares a different file; a singleton tick is not entry-scoped,
    // so writing elsewhere inside writablePaths ships. entryChannelPaths on a
    // singleton phase is inert.
    await writePending(fx.repo, [makeEntry("SINGLETON-IGNORES", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      writablePaths: ["src/**", ".flume/**"],
      entryChannelPaths: ["notes/**"],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/unrelated.ts", "u\n", "plan: derive");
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
    expect(
      outcome.result?.gateResults.some(
        (g) => g.gate === "writable-paths" && g.ok,
      ),
    ).toBe(true);
  });
});

it("a tick's non-ASCII committed path reaches GateContext.touchedPaths unquoted", async () => {
  // The seam between `git.diffNameOnly` and every gate that reads
  // `ctx.touchedPaths`: git's default `--name-only` output octal-escapes a
  // non-ASCII path inside double quotes, and that spelling matches no fence
  // glob — so the path the tick was told to write reads as out-of-fence and the
  // commit reverts (`.claude/rules/engineering.md`, *Loud or nothing*). Driven
  // through the real dispatcher against a real commit rather than a hand-built
  // context, so the writer's own bytes reach the reader
  // (.claude/rules/engineering.md, *A seam gate reads what the real writer
  // wrote*).
  new Baton(join(fx.repo, ".flume")).wake("plan");

  const seen: string[][] = [];
  const capture: Gate = {
    name: "capture-touched-paths",
    when: "afterCommit",
    run: (ctx) => {
      seen.push([...ctx.touchedPaths]);
      return Promise.resolve({ ok: true, message: "captured" });
    },
  };

  const phase = makePhase({
    name: "plan",
    concurrency: "singleton",
    writablePaths: ["src/**"],
    gates: [capture],
  });
  const chain: Chain = { phases: [phase], humanOnly: [] };

  const agent = singleAgent(async (cwd) => {
    await mkdir(join(cwd, "src"), { recursive: true });
    await writeFile(join(cwd, "src", "café.ts"), "export const x = 1;\n");
    // Staged with `-A`, never by naming the path in argv: git-for-windows
    // re-parses its own command line through MSYS2, which mangles non-ASCII
    // arguments (`.claude/rules/platform-facts.md`).
    await exec("git", ["add", "-A"], { cwd });
    await exec("git", ["commit", "-q", "-m", "plan: non-ascii path"], {
      cwd,
    });
  });

  const dispatcher = new Dispatcher({
    chainLoader: staticLoader(chain),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent,
    log: silent,
  });

  const outcome = await dispatcher.tick();

  expect(seen).toEqual([["src/café.ts"]]);
  // And the fence judged that spelling: nothing reverted, the file landed
  // on trunk under the name git committed it as.
  expect(outcome.result?.committed).toBe(true);
  expect(outcome.result?.gateResults.every((g) => g.ok)).toBe(true);
  expect(existsSync(join(fx.repo, "src", "café.ts"))).toBe(true);
});

describe("Dispatcher fanout — ship classification is the chain's call, not the engine's (spec/pending.md \"Ship detection trusts the agent's own account\")", () => {
  it("a commit touching no declared file still ships when the phase declares no `shipped` predicate", async () => {
    // A commit outside the entry's declared files once stayed pending
    // forever. No path predicate remains, and an undeclared `shipped` means
    // shipped regardless of what the diff touches.
    await writePending(fx.repo, [makeEntry("NOTE-ONLY-SHIPS", ["src/ok.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "notes/**"],
      entryChannelPaths: ["notes/**"],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // Commit touches only the channel path, never src/ok.ts — and the
    // agent's (default, empty) termination says nothing about parking.
    const agent = fanoutAgent({
      "note-only-ships": async (cwd) => {
        await mkdir(join(cwd, "notes"), { recursive: true });
        await writeFile(join(cwd, "notes", "finding.md"), "context\n");
        await exec("git", ["add", "."], { cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(NOTE-ONLY-SHIPS): finding"],
          { cwd },
        );
      },
    });

    const warnings: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
    });

    const outcome = await dispatcher.tick();

    expect(await readFile(join(fx.repo, "notes/finding.md"), "utf8")).toBe(
      "context\n",
    );
    expect(outcome.result?.shippedTags).toEqual(["NOTE-ONLY-SHIPS"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    expect(warnings.some((w) => w.includes("shipped returned false"))).toBe(
      false,
    );
  });

  it("a normal ship that also touches channels/CHANGELOG is unaffected", async () => {
    await writePending(fx.repo, [makeEntry("NORMAL-SHIP", ["src/ok.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "notes/**"],
      entryChannelPaths: ["notes/**"],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // Ships the declared file and also touches an undeclared channel path —
    // with no `shipped` predicate, neither bears on the outcome.
    const agent = fanoutAgent({
      "normal-ship": async (cwd) => {
        await writeFile(join(cwd, "src", "ok.ts"), "ok\n");
        await mkdir(join(cwd, "notes"), { recursive: true });
        await writeFile(join(cwd, "notes", "finding.md"), "context\n");
        await exec("git", ["add", "."], { cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(NORMAL-SHIP): ship"],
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

    expect(outcome.result?.shippedTags).toEqual(["NORMAL-SHIP"]);
    expect(await readFile(join(fx.repo, "src/ok.ts"), "utf8")).toBe("ok\n");
    expect(await readFile(join(fx.repo, "notes/finding.md"), "utf8")).toBe(
      "context\n",
    );
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("an agent whose final message says it parked still ships when no predicate is declared — the engine reads no prose (.claude/rules/engine-boundary.md \"Told, not inferred\")", async () => {
    // Fails on the pre-fix tree: a retired prose detector matched
    // /\bpark(?:ed|ing)?\b/i against this message and classified a genuine
    // ship as channel-only, so the entry never left the queue. The instructed
    // workflow produces exactly this message — harness/prompts/build.md tells
    // an agent to park an open question, .claude/rules/collaboration.md tells
    // it to raise judgment calls that way.
    await writePending(fx.repo, [makeEntry("SHIPS-AND-MENTIONS-PARK", ["src/ok.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "notes/**"],
      entryChannelPaths: ["notes/**"],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent: Agent = {
      name: "ships-and-mentions-park",
      async invoke(inv) {
        await writeFile(join(inv.cwd, "src", "ok.ts"), "done\n");
        await exec("git", ["add", "."], { cwd: inv.cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(SHIPS-AND-MENTIONS-PARK): ship it"],
          { cwd: inv.cwd },
        );
        return {
          exitCode: 0,
          stdout:
            "Shipped the acceptance criteria. Also parked a follow-up question in open-questions.md.\n",
          stderr: "",
        };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: { info: () => {}, warn: () => {}, error: () => {} },
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["SHIPS-AND-MENTIONS-PARK"]);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
  });

  it("an entry the phase's own `shipped` predicate rejects is not classified shipped, even though its commit landed and gates passed", async () => {
    await writePending(fx.repo, [makeEntry("STATED-PARK", ["src/ok.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "notes/**"],
      entryChannelPaths: ["notes/**"],
      // The chain's convention, not the engine's: this one calls a commit
      // touching only the entry's note channel unfinished. The engine has no
      // such notion and never inspects the message below.
      shipped: ({ entry, touchedPaths }) =>
        touchedPaths.length > 0 &&
        touchedPaths.every((p) => p === "notes/park.md")
          ? []
          : [entry.tag],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    // The agent's final message says "Parked" in prose — deliberately, to
    // prove the engine no longer reads it. What keeps the entry pending is
    // the chain's predicate reading the commit's own shape.
    const agent: Agent = {
      name: "parking-fanout",
      async invoke(inv) {
        const slug = basename(inv.cwd);
        if (slug !== "stated-park") {
          throw new Error(`parking-fanout: no action for slug '${slug}'`);
        }
        await mkdir(join(inv.cwd, "notes"), { recursive: true });
        await writeFile(join(inv.cwd, "notes", "park.md"), "blocked\n");
        await exec("git", ["add", "."], { cwd: inv.cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(STATED-PARK): park the conflict"],
          { cwd: inv.cwd },
        );
        return {
          exitCode: 0,
          stdout:
            "Parked: entry needs a design decision outside this tick's scope.\n",
          stderr: "",
        };
      },
    };

    const warnings: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
    });

    const outcome = await dispatcher.tick();

    // Lands on trunk regardless — the predicate changes classification, not
    // landing (spec/worktrees.md "An in-worktree revert still leaves a
    // trunk footprint" makes the same landed/classified split).
    expect(await readFile(join(fx.repo, "notes/park.md"), "utf8")).toBe(
      "blocked\n",
    );
    expect(outcome.result?.shippedTags).toEqual([]);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "STATED-PARK",
    ]);
    expect(
      warnings.some(
        (w) => w.includes("STATED-PARK") && w.includes("shipped named no tag"),
      ),
    ).toBe(true);
  });

  it("a wave's second entry's ShipContext.gateResults never carries an earlier sibling's afterMerge results", async () => {
    // Two disjoint entries in one wave, both passing the same afterMerge
    // gate. Pre-fix, `mergeGateResults` is a single wave-level accumulator
    // never reset between entries, so by the time the second-processed
    // entry's `shipped` predicate runs, the array already carries the first
    // entry's afterMerge result too — ShipContext.gateResults docstring says
    // "this entry's own", not "the wave's so far".
    const entries = [
      makeEntry("LEAK-FIRST", ["src/leak-first.ts"]),
      makeEntry("LEAK-SECOND", ["src/leak-second.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const recordGate: Gate = {
      name: "record-gate",
      when: "afterMerge",
      async run() {
        return { ok: true, message: "recorded" };
      },
    };

    const seenGateResults: Record<string, unknown[]> = {};
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [recordGate],
      shipped: (ctx) => {
        seenGateResults[ctx.entry.tag] = [...ctx.gateResults];
        return [ctx.entry.tag];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "leak-first": async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/leak-first.ts",
          "leak-first\n",
          "build(LEAK-FIRST)",
        );
      },
      "leak-second": async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/leak-second.ts",
          "leak-second\n",
          "build(LEAK-SECOND)",
        );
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

    // Both entries shipped — the predicate accepted both.
    expectShippedTags(outcome.result, ["LEAK-FIRST", "LEAK-SECOND"]);

    // Every entry the predicate saw — first-processed or not — carries
    // exactly its own gate results (its own afterCommit writable-paths
    // check plus its own single afterMerge result), never a sibling's
    // afterMerge result folded in too.
    for (const tag of ["LEAK-FIRST", "LEAK-SECOND"]) {
      const gr = seenGateResults[tag] as
        | { gate: string; ok: boolean }[]
        | undefined;
      expect(gr).toBeDefined();
      expect(gr!.filter((g) => g.gate === "record-gate")).toEqual([
        { gate: "record-gate", ok: true, message: "recorded" },
      ]);
    }
  });
});

// ---------- Phase.shipped names the tags a span ships
// (SHIPPED-RETURNS-THE-TAGS-A-SPAN-SHIPS, spec/pending.md "Ship detection
// trusts the agent's own account") ----------

/**
 * One session, several queue entries: a `work` entry is what a tick is handed
 * and its steps are the rest of that one session's work, so what ships is a
 * set of tags rather than a yes or no. Every case here drives the real wave —
 * the selection that reads the forest, the agent, the cherry-pick, the
 * consult, and the ledger rewrite that removes files — because "which files
 * left the queue" is a claim about a commit, and a fixture calling the
 * predicate by hand would pin only the chain's half of it
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
describe("Phase.shipped — the tags a span ships out of its work entry and its steps", () => {
  /** A step of `parent`, declaring its own file like any other entry. */
  const step = (
    tag: string,
    parent: string,
    editPaths: string[],
  ): PendingEntry => ({
    ...makeEntry(tag, editPaths),
    kind: "step",
    parent,
  });

  /** The queue every case below drives: one `work` entry with two steps. */
  const decomposed = (): PendingEntry[] => [
    makeEntry("THE-WORK", ["src/work.ts"]),
    step("STEP-ONE", "THE-WORK", ["src/one.ts"]),
    step("STEP-TWO", "THE-WORK", ["src/two.ts"]),
  ];

  /**
   * The agent every case below runs: one commit on the work entry's own file.
   * The content is the caller's, because a second wave in one case cuts its
   * worktree from the trunk the first wave landed on — re-writing the same
   * bytes there is a commit git refuses, and the case would read it as a span
   * the chain declined.
   */
  const landsTheWork = (content = "landed") =>
    fanoutAgent({
      "the-work": (cwd) =>
        writeAndCommit(
          cwd,
          "src/work.ts",
          `${content}\n`,
          "build(THE-WORK): land it",
        ),
    });

  /** The tags still in the queue on disk, in the queue's own order. */
  const queuedTags = (): string[] =>
    readPendingFromDisk(fx.repo)
      .map((e) => e.tag)
      .sort();

  /**
   * The nested queue the downward-closure cases drive: the same `work` entry,
   * one step of it, and a substep of *that step*. Steps nest
   * (`spec/pending.md`, *The queue is a forest*), so the flat listing a
   * predicate is handed cannot be read as "the entry's children" — and a list
   * naming a mid-level step alone is the removal {@link decomposed} has no
   * level deep enough to express.
   */
  const nested = (): PendingEntry[] => [
    makeEntry("THE-WORK", ["src/work.ts"]),
    step("STEP-ONE", "THE-WORK", ["src/one.ts"]),
    step("SUBSTEP-ONE", "STEP-ONE", ["src/sub.ts"]),
  ];

  /**
   * One wave of `phase` over `over` — {@link decomposed} unless a case names
   * the nested queue — with it seeded and the baton woken: the whole drive
   * every case here judges by. `warnings` collects the operator lines a case
   * reads a refusal out of, and leaves the log silent where none does.
   */
  const waveOver = async (
    shipped?: Phase["shipped"],
    over: PendingEntry[] = decomposed(),
    warnings?: string[],
  ): Promise<TickOutcome> => {
    await writePending(fx.repo, over);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      ...(shipped ? { shipped } : {}),
    });
    // The arm under test is the one the declaration says it is: a case
    // driving the undeclared default must not be reading a predicate the
    // helper supplied for it.
    expect(phase.shipped === undefined).toBe(shipped === undefined);
    return new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: landsTheWork(),
      log:
        warnings === undefined
          ? silent
          : {
              info: () => {},
              warn: (line) => warnings.push(line),
              error: () => {},
            },
    }).tick();
  };

  it("an undeclared shipped ships the work entry and every one of its steps", async () => {
    const outcome = await waveOver();

    // Non-vacuity: the span really landed, so the removals below are a ship
    // rather than a wave that never committed.
    expect(outcome.result?.committed).toBe(true);
    // The set, in the queue's order rather than the order a directory walk
    // happened to return: every tag of the one session left together.
    expectShippedTags(outcome.result, ["STEP-ONE", "STEP-TWO", "THE-WORK"]);
    // And the files are gone — the whole queue, not just the entry's own
    // file, which is the half a chain reads on the next tick.
    expect(queuedTags()).toEqual([]);
  });

  it("a shipped naming some of an entry's steps removes those files and leaves the work entry queued", async () => {
    const outcome = await waveOver(({ steps }) =>
      steps.filter((s) => s.tag === "STEP-ONE").map((s) => s.tag),
    );

    // Non-vacuity: the predicate was handed both steps, so naming one of them
    // is a partition of a populated set rather than a filter over nothing.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags).toEqual(["STEP-ONE"]);
    // The named step's file left; the work entry and the step it did not name
    // stayed, which is what the next session on it starts from.
    expect(queuedTags()).toEqual(["STEP-TWO", "THE-WORK"]);
    // And the pair that tells a partial ship from a park: the entry did not
    // ship, and its span merged all the same.
    expect(
      outcome.result?.entries?.find((e) => e.tag === "THE-WORK"),
    ).toEqual({
      tag: "THE-WORK",
      extension: {},
      committed: true,
      shipped: false,
      reverted: false,
      mergeOutcome: "merged",
    });
  });

  it("ShipContext carries the entry's steps", async () => {
    let seen: readonly PendingEntry[] | undefined;
    const outcome = await waveOver((ctx) => {
      seen = ctx.steps;
      return [ctx.entry.tag, ...ctx.steps.map((s) => s.tag)];
    });

    // Non-vacuity: the consult really happened over a landed span.
    expect(outcome.result?.shippedTags).toHaveLength(3);
    expect(seen).toBeDefined();
    // The steps as the queue declared them — entries, not tags, and with the
    // forest fields the chain reads them by.
    expect(
      [...seen!]
        .map((s) => ({ tag: s.tag, kind: s.kind, parent: s.parent }))
        .sort((a, b) => (a.tag < b.tag ? -1 : 1)),
    ).toEqual([
      { tag: "STEP-ONE", kind: "step", parent: "THE-WORK" },
      { tag: "STEP-TWO", kind: "step", parent: "THE-WORK" },
    ]);
  });

  it("a shipped returning an empty list records the entry not-shipped", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const outcome = await waveOver(() => []);
    const trunkTip = await head(fx.repo);

    // The commit landed and nothing left the queue: classification, never
    // landing (spec/pending.md, *Ship detection trusts the agent's own
    // account*).
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(queuedTags()).toEqual(["STEP-ONE", "STEP-TWO", "THE-WORK"]);
    const subject = await exec(
      "git",
      ["log", "-1", "--format=%s", trunkTip],
      { cwd: fx.repo },
    );
    expect(subject.stdout.trim()).toBe("build(THE-WORK): land it");
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        entryTag: "THE-WORK",
        outcome: "not-shipped",
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: trunkTip,
      },
    ]);

    // And the retry channel the boolean `false` already wrote: the same
    // record, under the same key, with no reason on it — an empty list is the
    // chain deciding, not a hook the engine could not read.
    const record = JSON.parse(
      await readFile(priorAttemptPath(flumeDir, entryRef("THE-WORK")), "utf8"),
    ) as Record<string, unknown>;
    expect(record.mode).toBe("not-shipped");
    expect(record.mergedSha).toBe(trunkTip);
    expect(record).not.toHaveProperty("threw");
    expect(outcome.result?.shipFailures).toBeUndefined();
  });

  /**
   * The engine consumes the list to *delete* entry files, so a tag outside the
   * span is a removal nobody authorized and the entry's own tag without its
   * steps is a queue no later read can parse (`spec/pending.md`, *The queue is
   * a forest*). Both are read as a hook the engine could not read, on the seam
   * a throwing predicate already has (`.claude/rules/engineering.md`, *Loud or
   * nothing*).
   */
  it("a shipped naming a tag outside its span, or the entry without its steps, is refused like a throw", async () => {
    for (const [what, list] of [
      ["a foreign tag", ["SOMEONE-ELSES-ENTRY"]],
      ["the entry without its steps", ["THE-WORK", "STEP-ONE"]],
    ] as const) {
      const warnings: string[] = [];
      await writePending(fx.repo, decomposed());
      new Baton(join(fx.repo, ".flume")).wake("build");
      const phase = makePhase({
        name: "build",
        concurrency: "fanout",
        writablePaths: ["src/**"],
        shipped: () => list,
      });
      const outcome = await new Dispatcher({
        chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent: landsTheWork(what),
        log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
      }).tick();

      // Non-vacuity, per arm: this entry's own span really landed and was
      // gated, so the refusal below is over a consult that happened. The
      // wave-level `committed` cannot say it — it reads "anything shipped",
      // which a refused ship makes false by construction.
      expect({
        what,
        landed: outcome.result?.entries?.map((e) => ({
          tag: e.tag,
          committed: e.committed,
        })),
      }).toEqual({
        what,
        landed: [{ tag: "THE-WORK", committed: true }],
      });
      // Nothing left the queue, and the refusal is named rather than folded
      // into the deliberate "named no tag".
      expect({ what, shipped: outcome.result?.shippedTags }).toEqual({
        what,
        shipped: [],
      });
      expect({ what, queued: queuedTags() }).toEqual({
        what,
        queued: ["STEP-ONE", "STEP-TWO", "THE-WORK"],
      });
      expect({
        what,
        warned: warnings.some((w) =>
          w.includes("answered with a list this span cannot ship"),
        ),
      }).toEqual({ what, warned: true });
      // A broken hook, on the accounting a throwing one lands on.
      expect({
        what,
        failures: outcome.result?.shipFailures?.map((f) => f.tag),
      }).toEqual({ what, failures: ["THE-WORK"] });
      expect({
        what,
        outcome: outcome.verdict?.mergeOutcomes.map((m) => m.outcome),
      }).toEqual({ what, outcome: ["not-shipped"] });
    }
  });

  /**
   * The same refusal one level down, and the reason it is one rule: the entry
   * without its steps and a step without its substeps are the same removal —
   * a file some remaining entry's `parent` names. The refusal is therefore
   * keyed on the offered subtree's own shape rather than on the work entry's
   * tag (`.claude/rules/engineering.md`, *Loud or nothing*).
   */
  it("a shipped list naming a step without its own substeps is refused as unshippable", async () => {
    const warnings: string[] = [];
    const outcome = await waveOver(() => ["STEP-ONE"], nested(), warnings);

    // Non-vacuity: this entry's span really landed and was gated, so the
    // refusal below is over a consult that happened.
    expect(
      outcome.result?.entries?.map((e) => ({
        tag: e.tag,
        committed: e.committed,
        shipped: e.shipped,
      })),
    ).toEqual([{ tag: "THE-WORK", committed: true, shipped: false }]);
    // Nothing left the queue: the step's file stays because the substep's
    // `parent` still has to resolve through it.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(queuedTags()).toEqual(["STEP-ONE", "SUBSTEP-ONE", "THE-WORK"]);
    // The operator line names which tag stranded which — not the work entry,
    // which this list never mentioned.
    expect(
      warnings.filter(
        (w) =>
          w.includes("answered with a list this span cannot ship") &&
          w.includes("STEP-ONE without its step(s) SUBSTEP-ONE"),
      ),
    ).toHaveLength(1);
    // A broken hook, on the accounting a throwing one lands on.
    expect(outcome.result?.shipFailures?.map((f) => f.tag)).toEqual([
      "THE-WORK",
    ]);
    expect(outcome.verdict?.mergeOutcomes.map((m) => m.outcome)).toEqual([
      "not-shipped",
    ]);
  });

  /**
   * What the refusal buys, read where it matters: the queue the *next* tick
   * parses. A rewrite that removed the mid-level step's file would leave the
   * substep naming no entry, which is the strict read every dispatch does off
   * the tip refusing (`spec/pending.md`, *Queue reads are strict*) — exit 69
   * on a queue nothing in the loop can repair.
   */
  it("a wave whose shipped list omits a named step's substep leaves the queue parseable at the tip", async () => {
    let offered: readonly PendingEntry[] | undefined;
    // The list a chain writes when it reads `steps` as the entry's children:
    // every step whose parent is the entry, and so not the substep under one
    // of them.
    const outcome = await waveOver(({ entry, steps }) => {
      offered = steps;
      return steps.filter((s) => s.parent === entry.tag).map((s) => s.tag);
    }, nested());

    // Non-vacuity: the span landed and was gated — the wave-level
    // `committed` cannot say it, since it reads "anything shipped" — and the
    // predicate was handed the nested subtree whose deeper level the list
    // then omitted, so the parse below is over a queue a rewrite had
    // something to remove from.
    expect(
      outcome.result?.entries?.map((e) => ({
        tag: e.tag,
        committed: e.committed,
      })),
    ).toEqual([{ tag: "THE-WORK", committed: true }]);
    expect(
      offered?.map((s) => `${s.tag} under ${String(s.parent)}`).sort(),
    ).toEqual(["STEP-ONE under THE-WORK", "SUBSTEP-ONE under STEP-ONE"]);

    // The tip's own queue, through the engine's at-ref reader and the strict
    // parse a dispatch read uses: every file still there, and the forest's
    // `parent` links resolving.
    const files = await readQueueAtRef(fx.repo, "HEAD", ".flume/plan/pending");
    const parsed = parsePendingQueue(files ?? []);
    expect({
      ok: parsed.ok,
      errors: parsed.errors.map((e) => `${e.file}: ${e.message}`),
    }).toEqual({ ok: true, errors: [] });
    expect(parsed.entries.map((e) => e.tag).sort()).toEqual([
      "STEP-ONE",
      "SUBSTEP-ONE",
      "THE-WORK",
    ]);
  });

  it("a shipped list naming a leaf step alone ships that step and leaves its entry queued", async () => {
    const outcome = await waveOver(() => ["SUBSTEP-ONE"], nested());

    // Non-vacuity: the span landed, so the removal is a ship rather than a
    // wave that never committed.
    expect(outcome.result?.committed).toBe(true);
    // A leaf strands nothing, so the partial list stands: its file left and
    // everything above it stayed.
    expect(outcome.result?.shippedTags).toEqual(["SUBSTEP-ONE"]);
    expect(queuedTags()).toEqual(["STEP-ONE", "THE-WORK"]);
  });

  it("a shipped list naming the entry and every step ships them all", async () => {
    const outcome = await waveOver(
      ({ entry, steps }) => [entry.tag, ...steps.map((s) => s.tag)],
      nested(),
    );

    // Non-vacuity: the whole nested subtree was named, and the span landed.
    expect(outcome.result?.committed).toBe(true);
    expectShippedTags(outcome.result, ["STEP-ONE", "SUBSTEP-ONE", "THE-WORK"]);
    expect(queuedTags()).toEqual([]);
  });
});

describe("Dispatcher fanout — empty pickable set", () => {
  it("returns no-commit when nothing in pending is pickable", async () => {
    // Single entry blocked by an upstream that's still in pending.
    const entries: PendingEntry[] = [
      {
        ...makeEntry("DOWN", ["src/down.ts"]),
        gate: { kind: "blockedBy", tags: ["UP"] },
      },
      {
        ...makeEntry("UP", ["src/up.ts"]),
        gate: { kind: "parked", reason: "human needed" },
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

    const agent = fanoutAgent({});

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const preHead = await head(fx.repo);
    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(await head(fx.repo)).toBe(preHead);
    // pendingAfter unchanged.
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "DOWN",
      "UP",
    ]);
  });
});

/**
 * `spec/pending.md`, *Pickability* — **an entry inherits its ancestors'
 * gates**, and selection gives the same answer the exported read does
 * (`tests/PendingSchema.test.ts`). Driven through a real fanout tick rather
 * than the gate read alone: the claim is that the queue reaches the gate read
 * whole, which only the tick that composes the selection can prove.
 */
describe("Dispatcher fanout — a group's gate holds the work entries under it (spec/pending.md § Pickability)", () => {
  /** A `group` entry carrying `gate`, declaring no files of its own. */
  function groupEntry(tag: string, gate: PendingEntry["gate"]): PendingEntry {
    return { ...makeEntry(tag, []), kind: "group", gate };
  }

  /** The open `work` entry under `GOAL` — the subject, identical in both ticks. */
  const child = (): PendingEntry => ({
    ...makeEntry("WORK-UNDER-GOAL", ["src/under-goal.ts"]),
    parent: "GOAL",
  });

  it("a fanout tick picks nothing for an open work entry under a parked group, and ships it once the group opens", async () => {
    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const dispatcherOpts = {
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      log: silent,
    };

    await writePending(fx.repo, [
      groupEntry("GOAL", { kind: "parked", reason: "decision on the shape" }),
      child(),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // Non-vacuity on the subject: the entry the wave declines reads `open`
    // on disk, so nothing about its own gate accounts for the verdict.
    const onDisk = readPendingFromDisk(fx.repo);
    expect(
      onDisk.find((e) => e.tag === "WORK-UNDER-GOAL")?.gate,
    ).toEqual({ kind: "open" });

    const preHead = await head(fx.repo);
    // An agent with no registered action: an invocation here throws rather
    // than quietly shipping, so "picked nothing" is proven by the wave never
    // opening a slot and not only by the tip standing still.
    const held = await new Dispatcher({
      ...dispatcherOpts,
      agent: fanoutAgent({}),
    }).tick();

    expect(held.result?.committed).toBe(false);
    expect(held.result?.nothingPickable).toBe(true);
    expect(held.result?.shippedTags).toEqual([]);
    expect(held.result?.pickableAfter.map((e) => e.tag)).toEqual([]);
    expect(await head(fx.repo)).toBe(preHead);

    // Direction: the group opens, nothing else changes, and the same entry
    // ships — so the hold above was the inherited gate and not the `parent`
    // link, the group's empty file list, or the `group` kind.
    await writePending(fx.repo, [groupEntry("GOAL", { kind: "open" }), child()]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const shipped = await new Dispatcher({
      ...dispatcherOpts,
      agent: fanoutAgent({
        "work-under-goal": (cwd) =>
          writeAndCommit(
            cwd,
            "src/under-goal.ts",
            "shipped\n",
            "build(WORK-UNDER-GOAL): ship",
          ),
      }),
    }).tick();

    expect(shipped.result?.nothingPickable).toBeUndefined();
    expect(shipped.result?.shippedTags).toEqual(["WORK-UNDER-GOAL"]);
  });
});

describe("Dispatcher fanout — quarantine visibility on TickResult (dispatcher-quarantine-visibility)", () => {
  it("a fanout tick with every open entry quarantined reports nothingPickable:true, and a quarantined tag is reported with the key its hold stands under", async () => {
    const entries: PendingEntry[] = [
      makeEntry("QUARANTINED-A", ["src/a.ts"]),
      makeEntry("QUARANTINED-B", ["src/b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({});

    const preHead = await head(fx.repo);

    // Quarantine keys are read off the queue as the dispatcher parses it —
    // the same `parsePendingQueue` it uses, so the two sides cannot disagree on
    // what an entry's bytes hash to.
    const onDisk = readPendingFromDisk(fx.repo);
    const keys = onDisk.map((e) => entryDeclaredKey(e));

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
      quarantinedSlugs: new Set(keys),
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.nothingPickable).toBe(true);
    expect(
      [...(outcome.result?.quarantinedTags ?? [])].sort((a, b) =>
        a.tag.localeCompare(b.tag),
      ),
    ).toEqual([
      { tag: "QUARANTINED-A", key: keys[0] },
      { tag: "QUARANTINED-B", key: keys[1] },
    ]);
    // pending.json itself is untouched — the entries still read `open`.
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "QUARANTINED-A",
      "QUARANTINED-B",
    ]);
    expect(await head(fx.repo)).toBe(preHead);
  });

  it("quarantinedTags is empty (not absent) on a nothing-pickable tick with no quarantine", async () => {
    const entries: PendingEntry[] = [
      {
        ...makeEntry("DOWN", ["src/down.ts"]),
        gate: { kind: "blockedBy", tags: ["UP"] },
      },
      {
        ...makeEntry("UP", ["src/up.ts"]),
        gate: { kind: "parked", reason: "human needed" },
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
    const agent = fanoutAgent({});

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.nothingPickable).toBe(true);
    expect(outcome.result?.quarantinedTags).toEqual([]);
  });

  it("both fields are absent on a tick that provisioned an entry", async () => {
    const entries = [makeEntry("SHIPS", ["src/ships.ts"])];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      ships: (cwd) =>
        writeAndCommit(cwd, "src/ships.ts", "from-ships\n", "build(SHIPS): ship"),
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
    expect(outcome.result?.shippedTags).toEqual(["SHIPS"]);
    expect(outcome.result?.nothingPickable).toBeUndefined();
    expect(outcome.result?.quarantinedTags).toBeUndefined();
  });
});

/**
 * THE-PICKABLE-SET-CARRIES-A-CHAIN-DECLARED-REFUSAL (`spec/harness.md`, *The
 * default `handoff`*): a chain that must decline one entry could previously
 * only decline the whole phase. `Chain.refusesEntry` is the injection point;
 * the engine enforces it on every pickable set it reports and names what it
 * held back on `TickResult.refusedTags`
 * (`.claude/rules/engine-boundary.md`, *Capability vs convention*).
 *
 * Every case below drives the real predicate through the real selection —
 * a whole `Dispatcher.tick()` — rather than calling `pickableSelection`
 * beside it, because the claim is that the engine's *reported* sets carry
 * the refusal, and a set asserted at its own producer proves only
 * self-agreement (`.claude/rules/engineering.md`, *A seam gate reads what
 * the real writer wrote*).
 *
 * The agents here commit nothing, so every entry the wave did carry stays in
 * the queue and the post-tick sets are read over a queue that still holds
 * both the picked and the refused — which is what makes "missing from
 * `pickableAfter`" a refusal rather than a ship.
 */
describe("Dispatcher fanout — the pickable set carries a chain-declared per-entry refusal", () => {
  /**
   * Two open entries, disjoint by files. `CHOSEN` leads on the tag, because
   * the assertions below name the reported sets in order and the queue's
   * order is computed from the entry, never the position its file was
   * written at (`spec/pending.md`, *The entry core*).
   */
  const twoOpen = (): PendingEntry[] => [
    makeEntry("DECLINED", ["src/declined.ts"]),
    makeEntry("CHOSEN", ["src/chosen.ts"]),
  ];

  /** A fanout `build` phase and the baton woken for it. */
  const wakeBuild = (): Phase => {
    new Baton(join(fx.repo, ".flume")).wake("build");
    return makePhase({ name: "build", concurrency: "fanout", gates: [] });
  };

  it("a chain-declared per-entry refusal removes an entry from the reported pickable set", async () => {
    await writePending(fx.repo, twoOpen());
    const phase = wakeBuild();

    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      refusesEntry: (ctx) => ctx.entry.tag === "DECLINED",
    };

    // Registered for `CHOSEN` alone: the wave throwing "no action registered
    // for slug 'declined'" is this case's loudest possible failure, so the
    // refusal is proven at dispatch as well as in the reported set.
    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ chosen: async () => {} }),
      log: silent,
    }).tick();

    // Non-vacuity: both entries are still queued and still `open`, so the
    // set below is a refusal and not a drained queue. `pendingAfter` is the
    // directory's listing, which carries no order of its own; the queue's
    // order is what `pickableAfter` is reported in.
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "CHOSEN",
      "DECLINED",
    ]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual(["CHOSEN"]);
    // Held back at selection, so it never reached an agent at all.
    expect(outcome.result?.entries?.map((e) => e.tag)).toEqual(["CHOSEN"]);
  });

  it("the engine reports each entry a chain-declared refusal held back", async () => {
    await writePending(fx.repo, [
      makeEntry("CHOSEN", ["src/chosen.ts"]),
      makeEntry("DECLINED-ONE", ["src/one.ts"]),
      makeEntry("DECLINED-TWO", ["src/two.ts"]),
    ]);
    const phase = wakeBuild();

    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      refusesEntry: (ctx) => ctx.entry.tag.startsWith("DECLINED-"),
    };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ chosen: async () => {} }),
      log: silent,
    }).tick();

    // Non-vacuity: three entries were judged, and the two named below are
    // the ones missing from the pickable set the same tick reported.
    expect(outcome.result?.pendingAfter).toHaveLength(3);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual(["CHOSEN"]);
    expect(outcome.result?.refusedTags).toEqual(["DECLINED-ONE", "DECLINED-TWO"]);
    // The engine's own hold is a separate fact and is not borrowed for this
    // one: nothing quarantined this run.
    expect(outcome.result?.quarantinedTags).toBeUndefined();
  });

  it("a chain declaring no per-entry refusal leaves the pickable set unchanged", async () => {
    await writePending(fx.repo, twoOpen());
    const phase = wakeBuild();

    // The same queue and the same phase as the first case, declaring no
    // refusal: both entries are carried, and the reported hold is empty
    // rather than absent, so a chain reads "nothing refused" as a fact.
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ chosen: async () => {}, declined: async () => {} }),
      log: silent,
    }).tick();

    // `pendingAfter` is the directory's listing, which carries no order;
    // `pickableAfter` is the queue's own order, which is the claim here.
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "CHOSEN",
      "DECLINED",
    ]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual([
      "CHOSEN",
      "DECLINED",
    ]);
    expect(outcome.result?.entries?.map((e) => e.tag).sort()).toEqual([
      "CHOSEN",
      "DECLINED",
    ]);
    expect(outcome.result?.refusedTags).toEqual([]);
  });

  it("a chain-declared refusal is handed each entry, its own standing record and the tip the selection was taken at", async () => {
    await writePending(fx.repo, twoOpen());
    const flumeDir = join(fx.repo, ".flume");
    await mkdir(join(flumeDir, "prior-attempts", "entry"), { recursive: true });
    const chosen = twoOpen().find((e) => e.tag === "CHOSEN")!;
    const declined = twoOpen().find((e) => e.tag === "DECLINED")!;
    const record: PriorAttempt = {
      mode: "clean-exit",
      spanBase: "1".repeat(40),
      spanHead: "1".repeat(40),
      finalMessage: "nothing to do here",
      key: "entry",
      keyedAs: slugify("DECLINED"),
      declaredAs: entryDeclaredKey(declined),
      headSha: "0".repeat(40),
      at: "2024-01-01T00:00:00.000Z",
    };
    await writeFile(
      join(flumeDir, "prior-attempts", "entry", `${slugify("DECLINED")}.json`),
      JSON.stringify(record),
    );

    const phase = wakeBuild();
    const seen: EntryRefusalContext[] = [];
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      refusesEntry: (ctx) => {
        seen.push(ctx);
        return ctx.entry.tag === "DECLINED";
      },
    };

    const preHead = await head(fx.repo);
    await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ chosen: async () => {} }),
      log: silent,
    }).tick();

    // The wave's opening selection, before the post-tick re-derivation adds
    // its own consults: one per entry the gate switch cleared, in queue
    // order, each carrying the entry as read.
    const opening = seen.slice(0, 2);
    expect(opening.map((ctx) => ctx.entry.tag)).toEqual(["CHOSEN", "DECLINED"]);
    expect(opening[0]!.entry).toEqual(chosen);
    // The record standing for `DECLINED` reaches the predicate; `CHOSEN` has
    // none, and absent is absent rather than a record that failed to decode.
    expect(opening[0]!.priorAttempt).toBeUndefined();
    expect(opening[1]!.priorAttempt).toEqual(record);
    // The tip the selection was taken at — the engine's own number, not the
    // anchor the record carries.
    expect(opening.map((ctx) => ctx.headSha)).toEqual([preHead, preHead]);
    expect(preHead).not.toBe(record.headSha);
    // …and each entry's own declaration key beside it, so a predicate asking
    // "is that record still about this entry" compares two values the engine
    // derived rather than respelling either (`EntryRefusalContext.declaredAs`,
    // `src/Phase.ts`). For `DECLINED` it is the key the standing record carries.
    expect(opening.map((ctx) => ctx.declaredAs)).toEqual(
      [chosen, declined].map((e) => entryDeclaredKey(e)),
    );
    expect(opening[1]!.declaredAs).toBe(record.declaredAs);
  });

  it("a singleton hook's TickContext.pickable carries the same chain-declared refusal a wave applies", async () => {
    await writePending(fx.repo, twoOpen());

    let captured: readonly PendingEntry[] | undefined;
    const planPhase = makePhase({
      name: "plan",
      concurrency: "singleton",
      // Declines every time — this case wants the selection the dispatcher
      // handed the hook, not a committed tick.
      shouldRun: (ctx) => {
        captured = ctx.pickable;
        return false;
      },
    });
    const chain: Chain = {
      phases: [planPhase],
      humanOnly: [],
      refusesEntry: (ctx) => ctx.entry.tag === "DECLINED",
    };

    new Baton(join(fx.repo, ".flume")).wake("plan");
    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    }).tick();

    // Non-vacuity: the hook ran and was handed a set, over a queue that
    // still carries both entries.
    expect(captured).toBeDefined();
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "CHOSEN",
      "DECLINED",
    ]);
    expect(captured!.map((e) => e.tag)).toEqual(["CHOSEN"]);
    expect(outcome.result?.refusedTags).toEqual(["DECLINED"]);
  });
});

/**
 * QUARANTINE-KEYS-THE-ENTRY-AS-READ (spec/loop.md "Repeated identical
 * failures — quarantine, then abort"): the run-scoped quarantine holds an
 * entry **as read** — slug plus a hash of its bytes in `pending.json` — so an
 * edit on trunk mints a new key and lifts the hold inside the same run. A
 * slug-only key survived a re-scope and forced stop-and-relaunch (field
 * report, 0.12.0).
 *
 * Both cases drive the real writer into the real reader: the key the
 * dispatcher reports on its own failure record is the one fed back to the
 * next tick's drop filter, rather than a shape re-authored here.
 */
describe("Dispatcher — the run-scoped quarantine keys the entry as read (QUARANTINE-KEYS-THE-ENTRY-AS-READ)", () => {
  const alwaysVeto: Gate = {
    name: "always-veto",
    when: "afterCommit",
    async run() {
      return { ok: false, message: "veto" };
    },
  };

  it("a quarantine key is the entry's slug and a hash of its bytes in the queue", async () => {
    await writePending(fx.repo, [makeEntry("REKEY-ME", ["src/rekey.ts"])]);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [alwaysVeto],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "rekey-me": (cwd) =>
        writeAndCommit(cwd, "src/rekey.ts", "v1\n", "build(REKEY-ME): attempt"),
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const first = await dispatcher.tick();
    const firstFailure = (first.verdict?.gateFailures ?? [])[0];
    expect(firstFailure?.tag).toBe("REKEY-ME");
    // Slug half, then a hash half — the entry is blamed by name *and* by the
    // read it was blamed under.
    expect(firstFailure?.quarantineKey).toMatch(/^rekey-me@[0-9a-f]{10}$/);
    // And that hash is of the entry as the dispatcher parsed it, not of some
    // other rendering of the same tag. Note the wave has since merged the
    // reverted attempt's footprint onto the entry — `observedFiles` is the
    // engine's own accretion and is excluded from the hash by name, so the
    // key the blame was filed under still identifies the entry on disk.
    const afterBlame = readPendingFromDisk(fx.repo);
    expect(afterBlame[0]?.observedFiles).toEqual(["src/rekey.ts"]);
    expect(firstFailure?.quarantineKey).toBe(entryDeclaredKey(afterBlame[0]!));

    // Same tag, different bytes: re-scoped on trunk, gate still vetoes.
    await writePending(fx.repo, [
      makeEntry("REKEY-ME", ["src/rekey.ts", "src/widened.ts"]),
    ]);
    baton.wake("build");
    const second = await dispatcher.tick();
    const secondFailure = (second.verdict?.gateFailures ?? [])[0];

    expect(secondFailure?.tag).toBe("REKEY-ME");
    expect(secondFailure?.quarantineKey).toMatch(/^rekey-me@[0-9a-f]{10}$/);
    // Slug half unchanged, hash half moved — the key tracks the bytes.
    expect(secondFailure?.quarantineKey).not.toBe(firstFailure?.quarantineKey);
  });

  it("an entry re-scoped on trunk is pickable again without a relaunch", async () => {
    await writePending(fx.repo, [makeEntry("RESCOPED", ["src/rescoped.ts"])]);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
    });
    const agent = fanoutAgent({
      rescoped: (cwd) =>
        writeAndCommit(
          cwd,
          "src/rescoped.ts",
          "shipped\n",
          "build(RESCOPED): ship",
        ),
    });
    const dispatcherOpts = {
      chainLoader: staticLoader({
        phases: [phase],
        humanOnly: [],
      } satisfies Chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    };

    // The hold the supervisor would be carrying — taken from the real writer
    // (a tick that blamed this entry through a vetoing gate), not re-derived
    // here, so the drop filter below is read against exactly what the engine
    // reports. The same Set instance then crosses both ticks: this is one
    // run, and a relaunch is precisely what must not be needed.
    const blaming = await new Dispatcher({
      ...dispatcherOpts,
      chainLoader: staticLoader({
        phases: [makePhase({ ...phase, gates: [alwaysVeto] })],
        humanOnly: [],
      } satisfies Chain),
    }).tick();
    const heldKey = (blaming.verdict?.gateFailures ?? [])[0]?.quarantineKey;
    const held = new Set([heldKey!]);
    baton.wake("build");

    const blocked = await new Dispatcher({
      ...dispatcherOpts,
      quarantinedSlugs: held,
    }).tick();
    // Non-vacuity: the hold really is in force before the re-scope.
    expect(blocked.result?.nothingPickable).toBe(true);
    expect(blocked.result?.shippedTags).toEqual([]);
    expect(blocked.result?.quarantinedTags).toEqual([
      { tag: "RESCOPED", key: [...held][0] },
    ]);

    // The operator widens the entry's scope on trunk — new bytes, new key.
    await writePending(fx.repo, [
      makeEntry("RESCOPED", ["src/rescoped.ts", "src/widened.ts"]),
    ]);
    baton.wake("build");

    const after = await new Dispatcher({
      ...dispatcherOpts,
      quarantinedSlugs: held,
    }).tick();

    expect(after.result?.nothingPickable).toBeUndefined();
    expect(after.result?.quarantinedTags).toBeUndefined();
    expect(after.result?.shippedTags).toEqual(["RESCOPED"]);
  });
});

describe("Dispatcher fanout — a corrupt entry file refuses instead of reading as empty (PENDING-PARSE-FAILURE-REFUSES)", () => {
  it("a tick whose queue fails to parse invokes no agent and returns failed, instead of nothing-pickable plus a clean hibernation", async () => {
    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));
    // Committed, not left on disk uncommitted — the decide-read now resolves
    // the committed tip (spec/pending.md "Dispatch reads come from the tip,
    // not the tree"), so an uncommitted corrupt file would be invisible to
    // it and the tick would see an empty queue instead of refusing.
    await commitEntryFile(
      fx.repo,
      entryFileName("CORRUPT"),
      "{ this is not valid json",
    );
    new Baton(join(fx.repo, ".flume")).wake("build");

    // Not the queue's writer: the carve-out (spec/pending.md "Queue reads are
    // strict") turns on the declared fence, and `src/**` names no queue path.
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let invoked = false;
    const agent: Agent = {
      name: "fake-fanout",
      async invoke() {
        invoked = true;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const errors: string[] = [];
    const rec: Logger = { info: () => {}, warn: () => {}, error: (l) => errors.push(l) };

    const preHead = await head(fx.repo);
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: rec,
    });

    const outcome = await dispatcher.tick();

    expect(invoked).toBe(false);
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");
    expect(tickExitCode(outcome)).toBe(EX_MOUNT_DEAD);
    expect(outcome.hibernated).toBe(false);
    expect(outcome.result).toBeUndefined();
    expect(
      errors.some((e) => /plan\/pending/.test(e) && /parse/.test(e)),
    ).toBe(true);
    // No further commit was made — the corrupt tip is untouched.
    expect(await head(fx.repo)).toBe(preHead);
    expect(await readFile(corruptEntry, "utf8")).toBe("{ this is not valid json");
  });

  it("a wave whose queue is corrupted after tick start leaves the entry file byte-identical rather than draining it", async () => {
    const entries = [makeEntry("SHIP-A", ["src/a.ts"])];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));

    // Stands in for a concurrent process corrupting pending.json mid-wave —
    // same mechanism the sibling "commitPendingUpdate rewrite reads fresh"
    // suite above uses to simulate a race, but this time the concurrent
    // write is unparseable rather than a valid concurrent edit. Committed,
    // since the rewrite read now resolves the committed tip rather than the
    // working tree.
    const corrupt = "{ corrupted mid-wave, not json";
    const agent = fanoutAgent({
      "ship-a": async (cwd) => {
        await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SHIP-A): ship");
      },
    });

    const errors: string[] = [];
    const rec: Logger = { info: () => {}, warn: () => {}, error: (l) => errors.push(l) };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: rec,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.failed).toBe(true);
    // The rewrite never derived `[]` from the corrupted read and overwrote
    // it — the concurrent corruption survives byte-for-byte.
    expect(await readFile(corruptEntry, "utf8")).toBe(corrupt);
  });

  it("LOOP-WAVE-VERDICT-LOST-ON-LEDGER-PARSEFAILURE: a wave that cherry-picks and gates entries clean, then fails commitPendingUpdate's rewrite read, still writes a tick verdict naming the entry it carried", async () => {
    const entries = [makeEntry("SHIP-A", ["src/a.ts"])];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout", gates: [] });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));

    // Same mechanism as the sibling test above: the agent corrupts
    // pending.json mid-wave, after the decide-read that picked SHIP-A but
    // before commitPendingUpdate's rewrite read runs. The cherry-pick and
    // afterMerge gate (none declared, so trivially clean) both land before
    // the corruption is ever read. Committed, since the rewrite read now
    // resolves the committed tip rather than the working tree.
    const corrupt = "{ corrupted mid-wave, not json";
    const agent = fanoutAgent({
      "ship-a": async (cwd) => {
        await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SHIP-A): ship");
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // The refusal itself is unchanged: exit-69-worthy failure, ledger left
    // corrupt rather than overwritten with a rewrite derived from `[]`.
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");
    expect(tickExitCode(outcome)).toBe(EX_MOUNT_DEAD);
    expect(await readFile(corruptEntry, "utf8")).toBe(corrupt);

    // The defect this test pins: the wave's facts used to vanish with the
    // thrown PendingParseFailure instead of reaching a verdict. Nothing
    // shipped — the rewrite refused inside the candidate, so the
    // fast-forward never ran and trunk never named the span — and the
    // verdict says so while still naming the entry the wave carried.
    expect(outcome.verdict).toBeDefined();
    expect(outcome.verdict?.shippedTags).toEqual([]);
    expect(outcome.verdict?.committed).toBe(false);
    expect(outcome.verdict?.tags).toEqual(["SHIP-A"]);
    expect(outcome.verdict?.phaseName).toBe("build");
  });

  it("LOOP-WAVE-VERDICT-LOST-ON-LEDGER-PARSEFAILURE (multi-entry): a wave with one shipped and one declined entry still folds both facts into the verdict when the ledger rewrite fails", async () => {
    const entries = [
      makeEntry("SHIP-A", ["src/a.ts"]),
      makeEntry("DECLINE-B", ["src/b.ts"]),
    ];
    await writePending(fx.repo, entries);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));

    // Same corruption mechanism as the single-entry sibling above, but the
    // wave now carries a second, declined entry (the shouldRun seam)
    // alongside the shipping one — the shape spec/loop.md "The tick verdict
    // — one facts artifact" drift (b) actually describes: the declined flag
    // the merge stage folds per attempt must survive onto
    // `WaveLedgerRefusal`'s carried verdict exactly like `shippedTags` does,
    // not just the trivial single-entry case. Which side of the refusing pick
    // the decline lands on is left to the wave here; the two cases below
    // order it on purpose.
    const corrupt = "{ corrupted mid-wave, not json";
    const invoked: string[] = [];
    const agent = fanoutAgent({
      "ship-a": async (cwd) => {
        invoked.push("SHIP-A");
        await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
        await writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SHIP-A): ship");
      },
      "decline-b": async () => {
        invoked.push("DECLINE-B");
      },
    });

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
      shouldRun: (ctx) => ctx.assignedEntry?.tag !== "DECLINE-B",
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // DECLINE-B never reached the agent; SHIP-A did and shipped.
    expect(invoked).toEqual(["SHIP-A"]);

    // The refusal itself is unchanged: exit-69-worthy failure, ledger left
    // corrupt rather than overwritten with a rewrite derived from `[]`.
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");
    expect(tickExitCode(outcome)).toBe(EX_MOUNT_DEAD);
    expect(await readFile(corruptEntry, "utf8")).toBe(corrupt);

    // The defect this test pins: a multi-entry wave's mixed outcomes —
    // one carried, one declined — must both fold into the verdict carried
    // on the thrown `WaveLedgerRefusal`, not just the shipped tag.
    expect(outcome.verdict).toBeDefined();
    expect(outcome.verdict?.shippedTags).toEqual([]);
    expect(outcome.verdict?.committed).toBe(false);
    expect(outcome.verdict?.tags).toEqual(
      expect.arrayContaining(["SHIP-A", "DECLINE-B"]),
    );
    expect(outcome.verdict?.tags).toHaveLength(2);
    expect(outcome.verdict?.declined).toBe(true);
    expect(outcome.verdict?.phaseName).toBe("build");
  });

  it("the ledger-refusal verdict names a decline folded after the refusing pick", async () => {
    await writePending(fx.repo, [
      makeEntry("SHIP-A", ["src/a.ts"]),
      makeEntry("DECLINE-B", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));
    const corrupt = "{ corrupted mid-wave, not json";
    const shipLock = join(fx.repo, ".git", "flume", "ship.lock");

    // The sibling suites above race the two slots and read whichever landed
    // first; this one orders them. DECLINE-B's slot is held in its
    // `setupWorktree` until SHIP-A's merge span has ended, so `shouldRun`
    // declines it strictly *behind* the pick whose ledger rewrite refused.
    // The wait's own refusal is captured rather than thrown into the engine's
    // provisioning-failure arm, where a blown wait would read as an entry
    // that was never offered at all.
    let heldWait: string | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
      shouldRun: (ctx) => ctx.assignedEntry?.tag !== "DECLINE-B",
      setupWorktree: async (ctx: WorktreeSetupContext) => {
        if (ctx.worktreeKey !== "DECLINE-B") return undefined;
        try {
          await shipLockSpanSettled(shipLock);
        } catch (err) {
          heldWait = (err as Error).message;
        }
        return undefined;
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ship-a": async (cwd) => {
          await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
          await writeAndCommit(
            cwd,
            "src/a.ts",
            "from-A\n",
            "build(SHIP-A): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // The ordering this case turns on happened, rather than the wait giving
    // up and leaving the decline where it was already covered.
    expect(heldWait).toBeUndefined();

    // The refusal itself, unchanged from the siblings above: exit-69-worthy
    // failure, ledger left corrupt rather than overwritten from a parse it
    // never trusted.
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");
    expect(tickExitCode(outcome)).toBe(EX_MOUNT_DEAD);
    expect(await readFile(corruptEntry, "utf8")).toBe(corrupt);

    const verdict = outcome.verdict;
    expect(verdict).toBeDefined();
    // Vacuity, and the refusal site's own leg: only `WaveLedgerRefusal`
    // summarizes a wave this way, and both halves of the wave reached it —
    // SHIP-A shipped, DECLINE-B was provisioned a worktree.
    expect(verdict?.summary).toContain("pending-ledger rewrite refused");
    expect(verdict?.shippedTags).toEqual([]);
    expect([...(verdict?.tags ?? [])].sort()).toEqual(["DECLINE-B", "SHIP-A"]);

    // The defect: the decline is folded behind the refusing pick, so a
    // verdict built at that pick names a wave the decline had not joined.
    expect(verdict?.declined).toBe(true);
  });

  /**
   * The walled wave both cases below read, run once per case: SHIP-A's pick
   * corrupts the queue and refuses the ledger rewrite, and REFUSE-C — held in
   * its `setupWorktree` until that pick's merge span has ended — raises a
   * render refusal strictly behind it, into the wave the teardown carries out.
   * One fixture, two readers: the verdict's own record of that refusal and the
   * outcome's mirror of it.
   */
  async function walledWaveWithRenderRefusal(): Promise<{
    outcome: TickOutcome;
    heldWait: string | undefined;
    corruptEntry: string;
    corrupt: string;
    failingSpan: string;
  }> {
    await writePending(fx.repo, [
      makeEntry("SHIP-A", ["src/a.ts"]),
      makeEntry("REFUSE-C", ["src/c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));
    const corrupt = "{ corrupted mid-wave, not json";
    const shipLock = join(fx.repo, ".git", "flume", "ship.lock");

    // One shared span, one arg: `CMD` is what makes exactly one entry's
    // render refuse while its sibling's resolves and ships.
    await writeFile(
      join(fx.configDir, "prompt.md"),
      "digest: !`{{CMD}}`\n",
      "utf8",
    );
    const failingSpan = "echo span-detail 1>&2; exit 3";

    // The sibling suites above race the two slots and read whichever landed
    // first; this one orders them. The wait's own refusal is captured rather
    // than thrown into the engine's provisioning-failure arm, where a blown
    // wait would read as an entry that was never offered at all.
    let heldWait: string | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
      promptArgs: (ctx) => ({
        CMD: ctx.assignedEntry?.tag === "REFUSE-C" ? failingSpan : "exit 0",
      }),
      setupWorktree: async (ctx: WorktreeSetupContext) => {
        if (ctx.worktreeKey !== "REFUSE-C") return undefined;
        try {
          await shipLockSpanSettled(shipLock);
        } catch (err) {
          heldWait = (err as Error).message;
        }
        return undefined;
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // REFUSE-C is registered nowhere: its render aborts before an
      // invocation, and an accidental one throws.
      agent: fanoutAgent({
        "ship-a": async (cwd) => {
          await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
          await writeAndCommit(
            cwd,
            "src/a.ts",
            "from-A\n",
            "build(SHIP-A): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    return {
      outcome: await dispatcher.tick(),
      heldWait,
      corruptEntry,
      corrupt,
      failingSpan,
    };
  }

  it("the ledger-refusal verdict names a render refusal raised after the refusing pick", async () => {
    const { outcome, heldWait, corruptEntry, corrupt, failingSpan } =
      await walledWaveWithRenderRefusal();

    expect(heldWait).toBeUndefined();

    // The refusal itself, unchanged.
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");
    expect(await readFile(corruptEntry, "utf8")).toBe(corrupt);

    const verdict = outcome.verdict;
    expect(verdict).toBeDefined();
    // Vacuity and the refusal site, as above: the shipping half really
    // shipped and the refusing half really was provisioned.
    expect(verdict?.summary).toContain("pending-ledger rewrite refused");
    expect(verdict?.shippedTags).toEqual([]);
    expect([...(verdict?.tags ?? [])].sort()).toEqual(["REFUSE-C", "SHIP-A"]);

    // The defect: the render refusal is raised behind the refusing pick, into
    // the live array a verdict built at that pick had already copied.
    const reported = verdict?.renderFailures ?? [];
    expect(reported).toHaveLength(1);
    expect(reported[0]!.tag).toBe("REFUSE-C");
    expect(reported[0]!.signature).toBe(failingSpan);
    expect(reported[0]!.message).toContain("span-detail");
  });

  it("a walled wave's tick outcome names the render failure its verdict carries", async () => {
    const { outcome, heldWait, failingSpan } =
      await walledWaveWithRenderRefusal();

    expect(heldWait).toBeUndefined();
    expect(outcome.failed).toBe(true);

    // Vacuity: the verdict this outcome carries really holds the row, so the
    // mirror below is asserted over a bucket that was populated.
    const carried = outcome.verdict?.renderFailures ?? [];
    expect(carried).toHaveLength(1);
    expect(carried[0]!.signature).toBe(failingSpan);

    // The walled arm mirrors what it carries: the handoff surface names the
    // entry whose prompt never resolved without a supervisor opening the
    // verdict file beside it.
    expect(outcome.renderFailures).toEqual(carried);
    expect(outcome.renderFailures?.[0]!.tag).toBe("REFUSE-C");
    expect(outcome.renderFailures?.[0]!.message).toContain("span-detail");

    // And the buckets this wave did not fill stay absent on both surfaces —
    // the mirror is the verdict's rows, never a shape stamped out per field.
    expect(outcome.verdict?.gateFailures).toBeUndefined();
    expect(outcome.gateFailures).toBeUndefined();
  });

  it("a wave walled before an attempt was carried records that attempt's span with its base and head shas", async () => {
    await writePending(fx.repo, [
      makeEntry("SHIP-A", ["src/a.ts"]),
      makeEntry("CARRY-D", ["src/d.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));
    const corrupt = "{ corrupted mid-wave, not json";
    const shipLock = join(fx.repo, ".git", "flume", "ship.lock");

    // Same ordering as the two siblings above, with the held slot carrying
    // the one thing neither of them has: a span that passed its afterCommit
    // gates. CARRY-D's agent runs strictly behind the pick whose ledger
    // rewrite refused, so its commit exists on its own worktree branch and
    // the wave is already walled when it settles — nothing will ever offer it
    // to cherry-pick.
    let heldWait: string | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [],
      setupWorktree: async (ctx: WorktreeSetupContext) => {
        if (ctx.worktreeKey !== "CARRY-D") return undefined;
        try {
          await shipLockSpanSettled(shipLock);
        } catch (err) {
          heldWait = (err as Error).message;
        }
        return undefined;
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ship-a": async (cwd) => {
          await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
          await writeAndCommit(
            cwd,
            "src/a.ts",
            "from-A\n",
            "build(SHIP-A): ship",
          );
        },
        "carry-d": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/d.ts",
            "from-D\n",
            "build(CARRY-D): uncarried",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // The ordering this case turns on happened, rather than the wait giving
    // up and leaving CARRY-D's pick ahead of the refusal, where it would have
    // been carried like any other span.
    expect(heldWait).toBeUndefined();

    // The refusal itself, unchanged from the siblings above.
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");
    expect(await readFile(corruptEntry, "utf8")).toBe(corrupt);

    const verdict = outcome.verdict;
    expect(verdict).toBeDefined();
    // Vacuity and the refusal site: only the `WaveLedgerRefusal` leg
    // summarizes a wave this way, and both halves of the wave reached it.
    expect(verdict?.summary).toContain("pending-ledger rewrite refused");
    expect(verdict?.shippedTags).toEqual([]);
    expect([...(verdict?.tags ?? [])].sort()).toEqual(["CARRY-D", "SHIP-A"]);

    // The defect: the walled leg folded CARRY-D's facts and recorded no fate
    // for its span, so the row that makes it recoverable was never written.
    // SHIP-A earns no row at all now — its rewrite is the wall, so its
    // candidate was discarded before the fast-forward and trunk never named
    // the span.
    const rows = verdict?.mergeOutcomes ?? [];
    expect(rows.map((m) => `${m.entryTag}:${m.outcome}`)).toEqual([
      "CARRY-D:wave-walled",
    ]);

    // And the pair is the operator's fact, not decoration: the range it names
    // is exactly the span the wall left standing, carryable by hand from the
    // verdict alone.
    const walled = rows.find((m) => m.entryTag === "CARRY-D");
    expect(walled?.baseSha).toMatch(/^[0-9a-f]{40}$/);
    expect(walled?.headSha).toMatch(/^[0-9a-f]{40}$/);
    const span = await exec(
      "git",
      ["log", "--format=%s", `${walled!.baseSha!}..${walled!.headSha!}`],
      { cwd: fx.repo },
    );
    expect(span.stdout.trim().split("\n")).toEqual([
      "build(CARRY-D): uncarried",
    ]);
  });
  it("a ledger-rewrite refusal over a wave that shipped nothing carries the wave's gate-revert cause on its verdict", async () => {
    // The refusal-site verdict reads its no-commit cause through
    // `waveNoCommitCause`, whose first line short-circuits on `committedWave`.
    // Every other exercise of that site ships an entry, so the precedence chain
    // below the short-circuit has never run there (.claude/rules/engineering.md
    // "A green verdict is proven non-vacuous"): a wave that ships nothing is
    // the only shape that evaluates it.
    //
    // Reaching it needs both halves at once — shipped=0 *and* a recorded
    // footprint, since `commitPendingUpdate` (and so the rewrite read that
    // refuses) is skipped entirely when the wave has neither. An in-worktree
    // afterCommit writable-paths revert supplies exactly that: nothing
    // reaches cherry-pick, the entry's captured footprint still needs a
    // trunk commit, and the entry's own cause is `gate-revert`.
    await writePending(fx.repo, [makeEntry("REVERT-ONLY", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));

    // Same mid-wave corruption mechanism as the shipping siblings above: a
    // concurrent writer lands unparseable bytes on trunk after this wave's
    // decide-read and before `commitPendingUpdate`'s rewrite read.
    const corrupt = "{ corrupted mid-wave, not json";
    const agent = fanoutAgent({
      "revert-only": async (cwd) => {
        await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
        await writeFile(join(cwd, "src", "a.ts"), "a\n");
        await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
        await exec("git", ["add", "."], { cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(REVERT-ONLY): overreach"],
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
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // The refusal itself, unchanged from the shipping siblings: failed tick,
    // ledger left byte-identical rather than overwritten with a rewrite
    // derived from `[]`.
    expect(outcome.failed).toBe(true);
    expect(await readFile(corruptEntry, "utf8")).toBe(corrupt);

    const verdict = outcome.verdict;
    expect(verdict).toBeDefined();
    // …and this verdict is the refusal site's, not a clean completion's:
    // only the `WaveLedgerRefusal` leg summarizes a wave this way.
    expect(verdict?.summary).toContain("pending-ledger rewrite refused");

    // Vacuity pins for the leg this test exists to judge — without all
    // three, the `noCommit` assertion below would pass over a wave that
    // never reached the precedence chain at all:
    //   1. the wave shipped nothing, so `waveNoCommitCause`'s
    //      `committedWave` short-circuit did NOT fire;
    expect(verdict?.shippedTags).toEqual([]);
    expect(verdict?.committed).toBe(false);
    //   2. the entry was afterCommit-gate-reverted with a real footprint —
    //      the only reason `commitPendingUpdate` ran at all with shipped=0,
    //      and so the only reason the rewrite read refused;
    expect(verdict?.mergeOutcomes).toEqual([
      {
        entryTag: "REVERT-ONLY",
        outcome: "afterCommit-reverted",
        footprint: expect.arrayContaining(["src/a.ts", "src/stray.ts"]),
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
    ]);
    //   3. the wave really did carry the entry, and the gate really failed.
    expect(verdict?.tags).toEqual(["REVERT-ONLY"]);
    expect(verdict?.gateFailures).toEqual([
      expect.objectContaining({ tag: "REVERT-ONLY" }),
    ]);

    // The claim: the refusal-site verdict reports the same cause a clean
    // completion would have (.claude/rules/engineering.md "Derived state is
    // computed, never restated beside its source") — not `undefined` from a
    // short-circuit that never ran, and not a cause invented at the refusal
    // site.
    expect(verdict?.noCommit).toBe("gate-revert");

    // Nothing shipped: the entry is still queued under the corrupt bytes
    // the refusal preserved, and neither written file reached trunk.
    expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(false);
    expect(existsSync(join(fx.repo, "src", "stray.ts"))).toBe(false);
  });

  /**
   * A one-entry wave that cherry-picks and gates clean, and then meets a
   * ledger commit git refuses for a reason that is **not** a parse failure.
   *
   * The arming is an afterMerge gate that leaves a paused merge standing in
   * the tree the ledger commit lands in — a `MERGE_HEAD` beside the tip,
   * exactly the state an operator's own interrupted `git merge` or `git
   * cherry-pick` leaves behind.
   * `commitPendingUpdate`'s commit is a `git commit --only` over the one named
   * ledger path, and git fatals on a partial commit while a merge is in
   * progress (measured, git 2.43). The queue's own bytes parse on both sides
   * of the refusal, which is what puts this outside `PendingParseFailure` and
   * on the arm that used to re-throw bare.
   *
   * Returns the tick settled either way — outcome or throw — because whether
   * it throws at all is one of the two properties under test.
   */
  async function waveRefusedByPausedMerge(): Promise<{
    outcome: Awaited<ReturnType<Dispatcher["tick"]>> | undefined;
    thrown: unknown;
    armed: boolean;
  }> {
    await writePending(fx.repo, [makeEntry("SHIP-A", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let armed = false;
    const pauseMerge: Gate = {
      name: "pause-merge",
      when: "afterMerge",
      async run({ cwd }) {
        // In the tree the ledger commit is made in — the merge's candidate,
        // which is this gate's own `cwd` — and through git's own answer for
        // where that tree's admin directory is, since a linked worktree's
        // `.git` is a file pointing at it rather than the directory itself.
        const { stdout: gitDir } = await exec(
          "git",
          ["rev-parse", "--absolute-git-dir"],
          { cwd },
        );
        await writeFile(
          join(gitDir.trim(), "MERGE_HEAD"),
          `${await head(cwd)}\n`,
        );
        armed = true;
        return { ok: true, message: "merge paused in the merge candidate" };
      },
    };

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [pauseMerge],
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ship-a": (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SHIP-A): ship"),
      }),
      log: silent,
      maxParallel: 4,
    });

    let thrown: unknown;
    const outcome = await dispatcher.tick().catch((err: unknown) => {
      thrown = err;
      return undefined;
    });
    return { outcome, thrown, armed };
  }

  /**
   * The queue as trunk holds it after the refusal, parsed. Two facts in one
   * read: the rewrite's commit never landed (SHIP-A is still queued), and the
   * bytes it would have parsed are valid — so nothing here could have thrown
   * `PendingParseFailure`, which is what makes these two cases the arm outside
   * it rather than the one the sibling suites above already cover.
   */
  async function tipQueueTags(): Promise<string[]> {
    const files = await readQueueAtRef(
      fx.repo,
      "HEAD",
      ".flume/plan/pending",
    );
    expect(files).not.toBeNull();
    const parsed = parsePendingQueue(files ?? []);
    expect(parsed.ok).toBe(true);
    return parsed.ok ? parsed.entries.map((e) => e.tag) : [];
  }

  it("a ledger commit refusing outside a parse failure still carries the wave's facts in its verdict", async () => {
    const { outcome, thrown, armed } = await waveRefusedByPausedMerge();

    // Vacuity pins for the arm this case exists to judge: the paused merge
    // was really staked, the tick really refused, and the ledger it refused
    // over really parses — without all three the verdict assertions below
    // would pass over the parse-failure arm the siblings above cover.
    expect(armed).toBe(true);
    expect(thrown).toBeUndefined();
    expect(outcome?.failed).toBe(true);
    expect(await tipQueueTags()).toEqual(["SHIP-A"]);

    // The claim: nothing of SHIP-A is on trunk — its span and its ledger
    // commit were both going to ride one fast-forward, and the commit refused
    // first — so the verdict names the entry the wave carried and no ship.
    expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(false);
    const verdict = outcome?.verdict;
    expect(verdict).toBeDefined();
    expect(verdict?.shippedTags).toEqual([]);
    expect(verdict?.committed).toBe(false);
    expect(verdict?.tags).toEqual(["SHIP-A"]);
    expect(verdict?.phaseName).toBe("build");
    // …and it is the refusal site's verdict, not a clean completion's.
    expect(verdict?.summary).toContain("pending-ledger rewrite refused");
  });

  it("a ledger-commit refusal outside a parse failure is a failed tick, not a throw out of Dispatcher.tick", async () => {
    const { outcome, thrown, armed } = await waveRefusedByPausedMerge();

    // Same two vacuity pins: the refusal was armed, and it was git's rather
    // than the parser's.
    expect(armed).toBe(true);
    expect(await tipQueueTags()).toEqual(["SHIP-A"]);

    // The claim: `tick()` returns. A bare re-throw here escaped the
    // dispatcher entirely, taking the wave's verdict — and the CLI's own
    // exit-code classification — with it.
    expect(thrown).toBeUndefined();
    expect(outcome).toBeDefined();
    expect(outcome?.failed).toBe(true);
    expect(outcome?.hibernated).toBe(false);
    // The refusal is reported, never softened: the summary is git's own
    // refusal, carried up as the tick's.
    expect(outcome?.summary).toMatch(/partial commit/);
  });

  it("a ledger-commit refusal outside a parse failure names its class, and the process classifier exits 1 over it", async () => {
    const { outcome, thrown, armed } = await waveRefusedByPausedMerge();

    // The same two vacuity pins the siblings carry: the refusal was armed,
    // and it was git's rather than the parser's — without the second the
    // class asserted below would be the one the parse arm already produces.
    expect(armed).toBe(true);
    expect(thrown).toBeUndefined();
    expect(outcome?.failed).toBe(true);
    expect(await tipQueueTags()).toEqual(["SHIP-A"]);

    // The claim, in two halves. The refusing site states its class on the
    // outcome…
    expect(outcome?.ledgerRefusal).toBe("commit-refusal");
    // …and the real classifier reads it: a wave whose entries are on trunk
    // and whose only casualty is the queue rewrite's own commit is an
    // ordinary harness error, so `flume loop` logs it and takes a fresh
    // process — never the mount-dead fail-fast that burns the rest of the
    // run against a wall that is not there (spec/loop.md, "Exit codes — the
    // run never lies to CI").
    expect(tickExitCode(outcome!)).toBe(1);
    expect(tickExitCode(outcome!)).not.toBe(EX_MOUNT_DEAD);
  });

  it("a ledger-commit refusal names the queue path and the tree whose rewrite stands uncommitted", async () => {
    const { outcome, thrown, armed } = await waveRefusedByPausedMerge();

    // Vacuity pins for the arm this case exists to judge. The paused merge
    // was really staked and the tick really refused…
    expect(armed).toBe(true);
    expect(thrown).toBeUndefined();
    expect(outcome?.failed).toBe(true);
    // …the commit really never landed — SHIP-A is still queued at the tip…
    expect(await tipQueueTags()).toEqual(["SHIP-A"]);
    // …and the primary checkout is byte-for-byte that tip, because the
    // rewrite was written into the merge's candidate rather than here. Which
    // is exactly why the message below has to name a tree: a reader told only
    // the repo-relative path would come looking in this one.
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "SHIP-A",
    ]);

    // The claim: the refusal states the divergence itself, at the path *and*
    // in the tree it is standing in, rather than leaving an operator to find
    // a modified queue and attribute it (.claude/rules/engineering.md, "A
    // fact the engine holds is reported, never rediscovered"). The path is
    // git's own spelling of the ledger the chain declared — not a name a
    // reader would have to guess a directory for.
    const refusal =
      "the rewritten queue stands uncommitted at .flume/plan/pending in ";
    expect(outcome?.summary).toContain(refusal);
    expect(outcome?.summary).toContain("candidate-");
    // Both operator-facing surfaces carry it: the tick's summary above, and
    // the verdict written for the next process to read.
    expect(outcome?.verdict?.summary).toContain(refusal);
    // …and git's own refusal is still quoted inside it, never replaced by it.
    expect(outcome?.summary).toMatch(/partial commit/);
  });

  it("a tip-claim refusal reports no uncommitted rewrite, having refused before the write", async () => {
    const { outcome, warnings, armed } = await waveRefusedByTipClaim();

    // Vacuity pins: the claim was really staked, the entry really shipped
    // before it, and the ledger call really refused over it — without all
    // three the report asserted below would be a line no refusal produced.
    expect(armed).toBe(true);
    expect(outcome.verdict?.shippedTags).toEqual(["SHIP-A"]);
    expect(outcome.verdict?.tipMoved).toBe(true);
    expect(await tipQueueTags()).toEqual(["SHIP-A"]);
    // The disk says the same thing the report will: the refusal came before
    // the write, so the queue in the tree is byte-identical to the tip's.
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "SHIP-A",
    ]);

    // The claim: this refusal's report names the same path its sibling above
    // does, and states the queue standing there is unchanged — so the one
    // fact that separates the two refusals reaches the operator from the call
    // that holds it, never from the file's mtime
    // (.claude/rules/engineering.md, "A fact the engine holds is reported,
    // never rediscovered").
    const line = warnings.find((l) =>
      l.includes("tip claimed before the pending-ledger commit"),
    );
    expect(line).toBeDefined();
    expect(line).toContain(
      ".flume/plan/pending is unchanged on disk, no rewrite written",
    );
  });

  it("a wave whose ledger rewrite a live foreign tip claim refused reports no ledger commit", async () => {
    const { outcome, armed } = await waveRefusedByTipClaim();

    // Vacuity pins: the claim was really staked, the pick really shipped, and
    // the rewrite really took its claim exit — so the empty set asserted below
    // is a refusal reporting nothing rather than a wave that never reached the
    // ledger call. The queue still carrying SHIP-A at the tip is the same fact
    // from git's side: no ledger commit exists to be reported.
    expect(armed).toBe(true);
    expect(outcome.verdict?.shippedTags).toEqual(["SHIP-A"]);
    expect(outcome.verdict?.tipMoved).toBe(true);
    expect(await tipQueueTags()).toEqual(["SHIP-A"]);

    // The claim: the handoff's tip fields are silent, because the exit that
    // wrote no commit says so itself. The pick's own span did move the tip —
    // SHIP-A is on trunk — so neither field may be filled from what the ref
    // does between the rewrite's entry and its return
    // (.claude/rules/engineering.md, "A fact the engine holds is reported,
    // never rediscovered").
    expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(true);
    expect(outcome.result?.ledgerCommitShas).toBeUndefined();
    expect(outcome.result?.commitSha).toBeUndefined();
  });
});

// ---------- a merge throw outside the ledger rewrite ----------

describe("Dispatcher fanout — a merge-stage throw outside the ledger rewrite carries the settled wave's verdict", () => {
  /**
   * Trunk's commit subjects, one per line, so a negative below reads an exact
   * subject against a list rather than a substring against a whole log
   * (`.claude/rules/posture-sweep.md`, *Standing lenses*).
   */
  async function trunkSubjects(): Promise<string[]> {
    const { stdout } = await exec("git", ["log", "--format=%s", "-n", "50"], {
      cwd: fx.repo,
    });
    return stdout
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
  }

  /**
   * The trunk-scoped wall this stage has that is not a refused rewrite: the
   * stale prior-attempt slot a shipped span's ledger commit clears, over a
   * disk that will not take the removal. `mergeError` (`src/waveTick.ts`)
   * holds the throws `drainWaiting` leaves by, only one of which is
   * `commitPendingUpdate` refusing, so the carry is driven here from the other
   * side — over a wave whose first pick has already cherry-picked, gated and
   * retired its entry.
   *
   * STAKE-B's own `afterMerge` gate is the arming, and it rules *green*: the
   * clear runs inside `commitAttemptLedger` (`src/waveMerge.ts`), which is the
   * step the drain declares trunk's (`MergeWallScope`, `src/mergeSpan.ts`), so
   * the wall it produces is the one that stops the wave. A red gate here would
   * be the same store refusing one rung down, at a step the carry declares
   * that span's — which ends that span and carries its siblings, and is a
   * sibling case's subject rather than this one's.
   *
   * The obstruction is structural rather than a permission bit, so it denies
   * on every host (`.claude/rules/platform-facts.md`, "`chmod` denies nothing
   * on win32"): a directory standing where STAKE-B's record file goes, at the
   * engine's own spelling of that path (`entryRef` through `priorAttemptPath`)
   * rather than a second copy of the layout composed here. STAKE-A's record
   * path is untouched, which is what leaves a shipped span behind the wall.
   *
   * The gate plants it rather than the arming above, and that is the whole
   * reason this wall is reachable: the store reads every record under the
   * state root once at tick start, so a record path denied before the tick
   * refuses *that* read — loudly, by design — and the tick never reaches a
   * merge. Denied from inside the gate that runs one step ahead of the clear,
   * the read saw a clean store and the removal is the only call left to
   * refuse. The keyspace directory is made here rather than there, because
   * `denyFile` creates no missing parent: planted into a keyspace no record
   * has reached yet, the plant itself throws inside the gate and the clear it
   * was meant to refuse goes through.
   *
   * One arming, two cases: what the carried verdict names, and the class it
   * declines to name.
   */
  async function waveWalledByAnUnwritableRecord(): Promise<{
    outcome: Awaited<ReturnType<Dispatcher["tick"]>> | undefined;
    thrown: unknown;
    obstructed: string;
  }> {
    await writePending(fx.repo, [
      makeEntry("STAKE-A", ["src/a.ts"]),
      makeEntry("STAKE-B", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const obstructed = priorAttemptPath(
      join(fx.repo, ".flume"),
      entryRef("STAKE-B"),
    );
    await mkdir(dirname(obstructed), { recursive: true });
    const denyBsSlot: Gate = {
      name: "deny-b-slot",
      when: "afterMerge",
      run: async (ctx) => {
        if (ctx.assignment?.entry.tag === "STAKE-B") denyFile(obstructed);
        return { ok: true, message: "clean" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            gates: [denyBsSlot],
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "stake-a": (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(STAKE-A): ship"),
        // The merge order this case turns on, held on the event rather than a
        // sleep: A's span is on trunk before B's agent commits, so the wall
        // below lands behind a pick that really shipped (`awaitOnTrunk`).
        "stake-b": async (cwd) => {
          await awaitOnTrunk(fx.repo, "build(STAKE-A): ship");
          await writeAndCommit(
            cwd,
            "src/b.ts",
            "from-B\n",
            "build(STAKE-B): ship",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    let outcome: Awaited<ReturnType<Dispatcher["tick"]>> | undefined;
    let thrown: unknown;
    try {
      outcome = await dispatcher.tick();
    } catch (err) {
      thrown = err;
    }
    return { outcome, thrown, obstructed };
  }

  it("a wave whose merge stage throws outside its ledger rewrite reports a tick verdict naming the spans it already shipped", async () => {
    const { outcome, thrown, obstructed } = await waveWalledByAnUnwritableRecord();

    // Before anything else: the order this case's agent body held for ended on
    // its event rather than its ceiling (`runAgentBody`,
    // `tests/helpers/dispatcherFixture.ts`).
    expectNoFindings(throwsInAgentBodies());
    // Vacuity, in the order the wave produced it. The obstruction is still
    // standing, so the record removal it refused really was refused…
    expect(lstatSync(obstructed).isDirectory()).toBe(true);
    // …both agents ran and were paid for, so the wall is a merge stage's and
    // not a batch that never reached one…
    expect(outcome?.verdict?.invocations.map((i) => i.entryTag).sort()).toEqual([
      "STAKE-A",
      "STAKE-B",
    ]);
    // …and the wave really walled: STAKE-B's span never reached trunk, and the
    // tick is failed rather than a wave that carried both picks.
    expect(await trunkSubjects()).not.toContain("build(STAKE-B): ship");
    expect(outcome?.failed).toBe(true);

    // The claim. `tick()` returns rather than propagating — a bare re-throw
    // took every fact below with it — and the verdict it carries names the
    // span this wave had already landed, the ledger commit that retired it,
    // and the entries it was provisioned for. `tags` is that provisioning as
    // a set — it fills as slots refill, and the verdict promises the tags and
    // no order (spec/loop.md, "The tick verdict — one facts artifact") — so it
    // is read sorted, the way the invocation rows above are.
    expect(thrown).toBeUndefined();
    expect(outcome?.verdict).toBeDefined();
    expect(outcome?.verdict?.shippedTags).toEqual(["STAKE-A"]);
    expect(outcome?.verdict?.committed).toBe(true);
    expect([...(outcome?.verdict?.tags ?? [])].sort()).toEqual([
      "STAKE-A",
      "STAKE-B",
    ]);
    expect(outcome?.verdict?.tags).toHaveLength(2);
    expect(outcome?.verdict?.phaseName).toBe("build");
    expect(
      outcome?.verdict?.mergeOutcomes.map((m) => [m.entryTag, m.outcome]),
    ).toEqual([["STAKE-A", "merged"]]);
    // And the summary says which wall it was, in the same words the verdict on
    // disk carries: the merge stage, not the rewrite behind a pick.
    expect(outcome?.verdict?.summary).toContain("shipped STAKE-A");
    expect(outcome?.verdict?.summary).toContain("the merge stage threw");
  });

  it("a non-ledger throw out of a wave's merge stage reports no ledger-refusal class", async () => {
    const { outcome, thrown, obstructed } = await waveWalledByAnUnwritableRecord();

    expectNoFindings(throwsInAgentBodies());
    // The same vacuity the sibling carries, because a class absence asserted
    // over a tick that never walled — or never carried a verdict at all — is a
    // line no refusal produced: the obstruction stood, the tick failed over
    // it, and the wave had shipped a span before it did.
    expect(lstatSync(obstructed).isDirectory()).toBe(true);
    expect(thrown).toBeUndefined();
    expect(outcome?.failed).toBe(true);
    expect(outcome?.verdict?.shippedTags).toEqual(["STAKE-A"]);

    // The claim: nothing about this wall was a pending-ledger refusal, so no
    // class is reported for it rather than one this carry would have had to
    // invent (`.claude/rules/engine-boundary.md`, "Told, not inferred"). The
    // queue itself is the same fact from git's side: STAKE-A's retirement
    // committed, so the rewrite behind that pick ran clean.
    expect(outcome?.ledgerRefusal).toBeUndefined();
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["STAKE-B"]);
    // And the real classifier reads the absence: a wave whose picks are on
    // trunk and whose queue matches them is an ordinary harness error, never
    // the mount-dead fail-fast that burns the rest of a `flume loop` run
    // (spec/loop.md, "Exit codes — the run never lies to CI").
    expect(tickExitCode(outcome!)).toBe(1);
    expect(tickExitCode(outcome!)).not.toBe(EX_MOUNT_DEAD);
  });

  /**
   * The other side of the same wall: a span that reaches its own commit
   * *behind* the throw. `abandonWaiting` (`src/waveMerge.ts`) rows on
   * `mergeError` (`src/waveTick.ts`), which holds the trunk-scoped throws out
   * of `drainWaiting` — so the `wave-walled` row is not the refused ledger
   * rewrite's alone, and the sibling case that pins it drives it from the
   * refusal side only.
   *
   * WALL-A's gate rules green and obstructs that entry's own prior-attempt
   * record path on its way out, so the stale-slot clear inside that pick's
   * ledger commit throws there — the trunk-scoped step, planted from the gate
   * for the reason the sibling arming above states. WALL-A is the only pick
   * this wave reaches: CARRY-B is folded, never picked, so that one hold is
   * what the held slot waits out unambiguously. The probe gap stays narrowed:
   * the hold is one candidate, one pick and one gate long, which is short
   * enough that a coarser poll can step over it.
   *
   * What the row carries is this case's whole point: the span's base and head,
   * so a span no pick was ever attempted over is re-cherry-pickable from the
   * verdict alone once the worktree branch is gone.
   */
  it("an abandoned span is still rowed with the base and head it could be carried again from", async () => {
    await writePending(fx.repo, [
      makeEntry("WALL-A", ["src/a.ts"]),
      makeEntry("CARRY-B", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const obstructed = priorAttemptPath(
      join(fx.repo, ".flume"),
      entryRef("WALL-A"),
    );
    await mkdir(dirname(obstructed), { recursive: true });
    const shipLock = join(fx.repo, ".git", "flume", "ship.lock");

    let heldWait: string | undefined;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            gates: [
              {
                name: "deny-a-slot",
                when: "afterMerge",
                run: async (ctx) => {
                  if (ctx.assignment?.entry.tag === "WALL-A")
                    denyFile(obstructed);
                  return { ok: true, message: "clean" };
                },
              },
            ],
            setupWorktree: async (ctx: WorktreeSetupContext) => {
              if (ctx.worktreeKey !== "CARRY-B") return undefined;
              try {
                await shipLockSpanSettled(shipLock, { intervalMs: 1 });
              } catch (err) {
                heldWait = (err as Error).message;
              }
              return undefined;
            },
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "wall-a": (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(WALL-A): ship"),
        "carry-b": (cwd) =>
          writeAndCommit(
            cwd,
            "src/b.ts",
            "from-B\n",
            "build(CARRY-B): uncarried",
          ),
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity, in the order the wave produced it. The held slot really waited
    // WALL-A's whole hold out rather than giving up on its ceiling and
    // landing ahead of the wall…
    expect(heldWait).toBeUndefined();
    expectNoFindings(throwsInAgentBodies());
    // …the obstruction still stands, so the record removal really refused…
    expect(lstatSync(obstructed).isDirectory()).toBe(true);
    // …both agents ran and were paid for, so CARRY-B's span exists and the
    // wall is a merge stage's, not a batch that never reached one…
    expect(outcome.verdict?.invocations.map((i) => i.entryTag).sort()).toEqual([
      "CARRY-B",
      "WALL-A",
    ]);
    // …neither span reached trunk, so the wave really walled on its first
    // pick and carried nothing after it…
    const subjects = await trunkSubjects();
    expect(subjects).not.toContain("build(WALL-A): ship");
    expect(subjects).not.toContain("build(CARRY-B): uncarried");
    expect(outcome.failed).toBe(true);
    // …and nothing about this wall was a pending-ledger refusal, which is the
    // whole separation from the case that already pins this row.
    expect(outcome.ledgerRefusal).toBeUndefined();
    expect(outcome.verdict?.summary).toContain("the merge stage threw");

    // The claim: the fold rows the uncarried span for this wall exactly as it
    // does for a refused rewrite, and the pair it names is the span itself —
    // re-cherry-pickable from the verdict alone.
    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows.map((m) => `${m.entryTag}:${m.outcome}`)).toEqual([
      "CARRY-B:wave-walled",
    ]);
    const walled = rows[0]!;
    expect(walled.baseSha).toMatch(/^[0-9a-f]{40}$/);
    expect(walled.headSha).toMatch(/^[0-9a-f]{40}$/);
    const span = await exec(
      "git",
      ["log", "--format=%s", `${walled.baseSha!}..${walled.headSha!}`],
      { cwd: fx.repo },
    );
    expect(span.stdout.trim().split("\n")).toEqual([
      "build(CARRY-B): uncarried",
    ]);
  });

  /**
   * The split itself, from the span side. A merge-stage step that fails over
   * one span's own material declares the failure that span's
   * (`MergeWallScope`, `src/mergeSpan.ts`), and the drain reports it as that
   * span's failed merge and carries the siblings behind it — the same
   * isolation a red `afterMerge` gate already buys (`spec/worktrees.md`,
   * *Per-entry `afterMerge` revert isolation*).
   *
   * SPAN-A's gate rules red *and* obstructs that entry's own prior-attempt
   * record path on its way out, so the gate-revert record the carry writes
   * next refuses — the step the carry declares that span's. GOES-ON-B is held
   * out of SPAN-A's drain by a `setupWorktree` that waits one whole ship-lock
   * span, so its own span is offered behind the wall rather than beside it,
   * and a drain that stopped at the wall would never carry it.
   *
   * That hold fires once, on GOES-ON-B's *build* worktree. The same hook
   * provisions that entry's merge candidate too, under the same `worktreeKey`
   * and inside the ship lock its drain holds (`withProvisionedCandidate`,
   * `src/mergeSpan.ts`) — so a hold taken there would be waiting out the span
   * it is itself blocking, and this is the case that reaches it.
   */
  it("an entry-scoped merge throw ends that span and the wave carries its siblings", async () => {
    await writePending(fx.repo, [
      makeEntry("SPAN-A", ["src/a.ts"]),
      makeEntry("GOES-ON-B", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const obstructed = priorAttemptPath(
      join(fx.repo, ".flume"),
      entryRef("SPAN-A"),
    );
    await mkdir(dirname(obstructed), { recursive: true });
    const shipLock = join(fx.repo, ".git", "flume", "ship.lock");

    let heldWait: string | undefined;
    let held = false;
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            gates: [
              {
                name: "red-for-a",
                when: "afterMerge",
                run: async (ctx) => {
                  if (ctx.assignment?.entry.tag !== "SPAN-A")
                    return { ok: true, message: "clean" };
                  denyFile(obstructed);
                  return { ok: false, message: "SPAN-A is refused" };
                },
              },
            ],
            setupWorktree: async (ctx: WorktreeSetupContext) => {
              if (ctx.worktreeKey !== "GOES-ON-B" || held) return undefined;
              held = true;
              try {
                await shipLockSpanSettled(shipLock, { intervalMs: 1 });
              } catch (err) {
                heldWait = (err as Error).message;
              }
              return undefined;
            },
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "span-a": (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SPAN-A): walled"),
        "goes-on-b": (cwd) =>
          writeAndCommit(
            cwd,
            "src/b.ts",
            "from-B\n",
            "build(GOES-ON-B): ship",
          ),
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity, in the order the wave produced it. The held slot waited
    // SPAN-A's whole hold out rather than landing beside it…
    expect(heldWait).toBeUndefined();
    expectNoFindings(throwsInAgentBodies());
    // …the obstruction still stands, so the record write really refused…
    expect(lstatSync(obstructed).isDirectory()).toBe(true);
    // …and both agents ran, so there really was a sibling span to carry.
    expect(outcome.verdict?.invocations.map((i) => i.entryTag).sort()).toEqual([
      "GOES-ON-B",
      "SPAN-A",
    ]);

    // The claim: the wall cost SPAN-A its candidate and nothing else. The
    // sibling behind it is on the trunk and retired from the queue, the walled
    // entry is rowed as a failed merge under its own tag, and the pair that row
    // names bounds the span an operator could carry by hand.
    const subjects = await trunkSubjects();
    expect(subjects).toContain("build(GOES-ON-B): ship");
    expect(subjects).not.toContain("build(SPAN-A): walled");
    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows.map((m) => `${m.entryTag}:${m.outcome}`)).toEqual([
      "SPAN-A:merge-walled",
      "GOES-ON-B:merged",
    ]);
    expect(outcome.verdict?.shippedTags).toEqual(["GOES-ON-B"]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["SPAN-A"]);
    // The fact the row cannot carry, on the stage failure the run quarantine
    // reads: blamed on the entry whose own step raised the wall.
    const failures = outcome.verdict?.mergeFailures ?? [];
    expect(failures.map((f) => f.tag)).toEqual(["SPAN-A"]);
    const walled = rows[0]!;
    const span = await exec(
      "git",
      ["log", "--format=%s", `${walled.baseSha!}..${walled.headSha!}`],
      { cwd: fx.repo },
    );
    expect(span.stdout.trim().split("\n")).toEqual(["build(SPAN-A): walled"]);
  });

  /**
   * And the other half of the split, over a wave holding one wall of each
   * scope. ENDS-A's is its own span's, so the drain goes on; WALLS-B's is
   * trunk's, so the wave stops carrying and WAITS-C — whose span exists and
   * whose gates never ran — is rowed rather than picked.
   *
   * Two armings, each at a step that declares the scope this case needs of it.
   * ENDS-A's merge candidate will not provision: the chain's `setupWorktree`
   * throws on its *second* call for that tag, which is the candidate's rather
   * than the build worktree's (`withProvisionedCandidate`, `src/mergeSpan.ts`)
   * — the span's own tree, so the span's own wall, and it leaves no residue a
   * later read of the state root could trip over. WALLS-B's gate rules green
   * and obstructs that entry's prior-attempt record path on its way out, so
   * the stale-slot clear inside its ledger commit refuses, which is the step
   * the drain declares trunk's.
   *
   * The order is held on those same two events rather than on a sleep: each
   * entry's agent waits for the event of the entry ahead of it, and both fire
   * inside the drain that entry's own offer chained. So ENDS-A is offered
   * first, WALLS-B is offered behind ENDS-A's drain, and WAITS-C behind
   * WALLS-B's — the one ordering under which "the spans still waiting" names
   * exactly WAITS-C.
   */
  it("a trunk-scoped merge throw abandons the spans still waiting", async () => {
    await writePending(fx.repo, [
      makeEntry("ENDS-A", ["src/a.ts"]),
      makeEntry("WALLS-B", ["src/b.ts"]),
      makeEntry("WAITS-C", ["src/c.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const obstructed = priorAttemptPath(
      join(fx.repo, ".flume"),
      entryRef("WALLS-B"),
    );
    await mkdir(dirname(obstructed), { recursive: true });
    /** Every `setupWorktree` call, by the key it was handed. */
    const setups: string[] = [];
    /** The two events the order is held on, in the order they fired. */
    const reached: string[] = [];
    const reaching = (what: string): Promise<true> =>
      waitFor(`${what} inside its own drain`, () =>
        reached.includes(what) ? true : undefined,
      );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            gates: [
              {
                name: "deny-b-slot",
                when: "afterMerge",
                run: async (ctx) => {
                  if (ctx.assignment?.entry.tag === "WALLS-B") {
                    denyFile(obstructed);
                    reached.push("WALLS-B's ledger commit");
                  }
                  return { ok: true, message: "clean" };
                },
              },
            ],
            setupWorktree: async (ctx: WorktreeSetupContext) => {
              setups.push(ctx.worktreeKey);
              if (
                ctx.worktreeKey !== "ENDS-A" ||
                setups.filter((k) => k === "ENDS-A").length < 2
              )
                return undefined;
              reached.push("ENDS-A's candidate");
              throw new Error("ENDS-A's merge candidate will not provision");
            },
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "ends-a": (cwd) =>
          writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(ENDS-A): walled"),
        "walls-b": async (cwd) => {
          await reaching("ENDS-A's candidate");
          await writeAndCommit(
            cwd,
            "src/b.ts",
            "from-B\n",
            "build(WALLS-B): walls",
          );
        },
        "waits-c": async (cwd) => {
          await reaching("WALLS-B's ledger commit");
          await writeAndCommit(
            cwd,
            "src/c.ts",
            "from-C\n",
            "build(WAITS-C): uncarried",
          );
        },
      }),
      log: silent,
      maxParallel: 4,
    });

    const outcome = await dispatcher.tick();

    // Vacuity, in the order the wave produced it. Both ordering waits ended on
    // their event rather than their ceiling, so the offers really arrived in
    // the order this case turns on…
    expectNoFindings(throwsInAgentBodies());
    expect(reached).toEqual(["ENDS-A's candidate", "WALLS-B's ledger commit"]);
    // …ENDS-A's hook really ran twice, so what threw above was its candidate's
    // provisioning and not its build worktree's…
    expect(setups.filter((k) => k === "ENDS-A")).toHaveLength(2);
    // …the obstruction still stands, so the clear behind WALLS-B's pick really
    // refused…
    expect(lstatSync(obstructed).isDirectory()).toBe(true);
    // …all three agents ran and were paid for, so WAITS-C has a span of its
    // own and the wave is not a batch that never reached a merge…
    expect(outcome.verdict?.invocations.map((i) => i.entryTag).sort()).toEqual([
      "ENDS-A",
      "WAITS-C",
      "WALLS-B",
    ]);
    // …and no span of the three reached trunk, so the wave shipped nothing the
    // rows below could be read against.
    const subjects = await trunkSubjects();
    expect(subjects).not.toContain("build(ENDS-A): walled");
    expect(subjects).not.toContain("build(WALLS-B): walls");
    expect(subjects).not.toContain("build(WAITS-C): uncarried");

    // The claim: the entry-scoped wall ended its own span and the drain went
    // on; the trunk-scoped one stopped the carrying, so the span still waiting
    // behind it is rowed `wave-walled` and never picked. Two walls, two
    // different fates.
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBeUndefined();
    expect(outcome.verdict?.summary).toContain("the merge stage threw");
    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows.map((m) => `${m.entryTag}:${m.outcome}`)).toEqual([
      "ENDS-A:merge-walled",
      "WAITS-C:wave-walled",
    ]);
  });
});

// ---------- two walls at once ----------

/** The words BOOM-B's refused tip read raises, which its wave's summary then
 * carries — distinct enough that a case matching it cannot be matching some
 * other git refusal. */