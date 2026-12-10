/**
 * The Dispatcher, driven over real repositories: the chain the tick resolves and what it hands gates and hooks: render refusal, chain load and validation, the gate and tick contexts, and the gated tip.
 *
 * One part of the Dispatcher suite, whose shared fixture and helpers are in
 * `tests/helpers/dispatcherSuite.ts`. Each part is a contiguous run of the
 * suite's blocks, so the subject above is where most of them sit, not a rule
 * every block obeys: search the parts for a case, don't infer its file.
 */

import {
  existsSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// Partial mock: everything passes through to the real tsImport except in the
// one test below that simulates tsx 4.23's ERR_MODULE_NOT_FOUND/namespace-
// query signature — a shape this installed tsx (4.21) never
// produces on its own, so it can only be exercised by injection.
vi.mock("tsx/esm/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("tsx/esm/api")>();
  return { ...actual, tsImport: vi.fn(actual.tsImport) };
});

import { tsImport } from "tsx/esm/api";
import { CjsContextLoadError, loadChainModule } from "../src/chainLoad.ts";
import { Dispatcher, type TickOutcome } from "../src/Dispatcher.ts";
import { tickExitCode } from "../src/cliVerdict.ts";
import { EX_MOUNT_DEAD } from "../src/exitCodes.ts";
import { PendingParseFailure as realPendingParseFailure } from "../src/PendingSchema.ts";
import {
  entryClaimPath,
  entryClaimSlug,
  entryClaimsDir,
} from "../src/entryClaims.ts";
import { entryDeclaredKey } from "../src/entryKey.ts";
import type { Logger } from "../src/log.ts";
import {
  writeTickVerdict,
  readTickVerdict,
  readTickVerdicts,
  type ConditionalTickVerdictFact,
  type TickVerdict,
} from "../src/tickVerdict.ts";
import { frictionCountLine } from "../src/friction.ts";
import { worktreeDirName } from "../src/worktrees.ts";
import { slugify, worktreesBase } from "../src/paths.ts";
import { priorAttemptPath, priorAttemptsDir } from "../src/priorAttempts.ts";
import type { Agent } from "../src/Agent.ts";
import { Baton } from "../src/Baton.ts";
import { superviseLoop } from "../src/loopSupervisor.ts";
import {
  chainLoadGate,
  // Identity pin: the engine's own gate object, compared by reference
  // against what a chain factory receives.
  tscGate as realTscGate,
} from "../src/builtinGates.ts";
import {
  buildFlumeApi,
  type FlumeApiPaths,
  type FlumePaths,
} from "../src/flumeApi.ts";
import type {
  BatchGateContext,
  Gate,
  GateContext,
  GatePhase,
  GateResult,
} from "../src/Gate.ts";
import type {
  Chain,
  Phase,
  TickContext,
  TickResult,
} from "../src/Phase.ts";
import {
  entryFileName,
  parsePendingQueue,
  TAG_MAX_LENGTH,
  type PendingEntry,
} from "../src/PendingSchema.ts";
import { readQueueAtRef, readQueueOnDisk } from "../src/pendingLedger.ts";
import {
  InlineExecRenderError as realInlineExecRenderError,
  MissingPlaceholderRenderError as realMissingPlaceholderRenderError,
  PromptTemplateUnreadableError,
  RenderRefusal as realRenderRefusal,
  type PriorAttempt,
} from "../src/Prompt.ts";
import { loopExitCode } from "../src/cliVerdict.ts";
import * as git from "../src/git.ts";
import { parsePidClaim, renderPidClaim } from "../src/pidClaim.ts";
import { waitFor } from "./helpers/waitFor.ts";
// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): both types are field types on the already-public
// TickVerdict/TickOutcome, so a chain author needs to be able to name them from
// the package entry point. This import fails tsc if either drops from
// src/index.ts.
import type { ProvisionFailure, TerminalMisconfiguration } from "../src/index.ts";

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): PromptTemplateUnreadableError is the one wall the public
// readPhaseTemplate raises, so a caller holding it to report its promptPath /
// resolvedPath needs to name the type from the package entry point. This
// import fails tsc if it drops from src/index.ts.
import type { PromptTemplateUnreadableError as PromptTemplateUnreadableFromEntry } from "../src/index.ts";

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): NoCommitMode is the field type of TickVerdict.noCommit /
// TickOutcome .noCommit / TickResult.noCommit, so a chain author needs to be
// able to name it from the package entry point. This import fails tsc if it
// drops from src/index.ts.
import type { NoCommitMode } from "../src/index.ts";

// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): PriorAttemptKeyspace is the field type of every PriorAttempt
// variant's .key, and QuarantinedTag the element type of
// TickResult.quarantinedTags, so a chain author needs to name both from the
// package entry point. These imports fail tsc if either drops from
// src/index.ts.
import type { PriorAttemptKeyspace, QuarantinedTag } from "../src/index.ts";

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
import type { PidClaim, StakeLoss } from "../src/index.ts";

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
import { deadPid } from "./helpers/deadPid.ts";
import {
  expectShippedCount,
  expectShippedTags,
  makeFixture,
  silent,
  throwsInAgentBodies,
  writeMinimalChain,
  type Fixture,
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
  BOOM_B_TIP_READ_REFUSED,
  RENDER_REFUSED_INTRO,
  chainPaths,
  commitEntryFile,
  entryRef,
  fanoutAgent,
  fx,
  head,
  installDispatcherFixture,
  makeEntry,
  makePhase,
  phaseRef,
  queueDirOf,
  readPendingFromDisk,
  refuseBoomBTipRead,
  registeredWorktrees,
  singleAgent,
  stakeForeignTipClaim,
  staticLoader,
  waveRefusedByTipClaim,
  writeAndCommit,
  writePending,
} from "./helpers/dispatcherSuite.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

installDispatcherFixture();

describe("Dispatcher — plan-tick prose durability", () => {
  it("gate-reverted plan tick: the reverted commit's prose is recoverable on disk w/o session logs; cleared on a later clean ship", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    // Stands in for the chain-local pendingParseGate: an afterCommit gate
    // that vetoes a schema-invalid pending.json on the first attempt only.
    // The durability property is gate-agnostic — the dispatcher snapshots
    // whatever the reverted commit touched, with no "which file is prose"
    // knowledge.
    let calls = 0;
    const pendingParses: Gate = {
      name: "pending.json parses",
      when: "afterCommit",
      async run() {
        calls++;
        return calls === 1
          ? {
              ok: false,
              message: "pending.json has 1 schema violation",
              details: "[0] gate.kind: invalid discriminant",
            }
          : { ok: true, message: "pending.json parsed (0 entries)" };
      },
    };
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [pendingParses],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const FINDING_OQ =
      "OPEN QUESTION: CLI-SEARCH-WALK — should `flume render` walk skill " +
      "paths? Needs a human call before plan can derive an entry.";
    const FINDING_STATE =
      "Plan continues: yes\nAudited bd5e6f4; filed the skill-path finding.";

    let attempt = 0;
    const agent: Agent = {
      name: "plan-prose-singleton",
      async invoke(inv) {
        const n = attempt++;
        const oq = join(inv.cwd, ".flume", "plan", "open-questions.md");
        const st = join(inv.cwd, ".flume", "plan", "state.md");
        const pj = join(inv.cwd, ".flume", "plan", "pending.json");
        await mkdir(dirname(oq), { recursive: true });
        await writeFile(oq, `# Open Questions\n\n${FINDING_OQ}\n`);
        await writeFile(st, `${FINDING_STATE}\n`);
        // Attempt 0's pending.json is schema-invalid (gate vetoes it);
        // attempt 1's is clean. Commit scoped to .flume/plan, exactly as
        // plan does — the harness writes the snapshot to gitignored
        // .flume/prior-attempts/, never into the agent's commit.
        await writeFile(pj, n === 0 ? "[ broken json " : "[]\n");
        await exec("git", ["add", "--", ".flume/plan"], { cwd: inv.cwd });
        await exec("git", ["commit", "-q", "-m", `plan: attempt ${n}`], {
          cwd: inv.cwd,
        });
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
    const first = await dispatcher.tick(); // attempt 0 → committed, reverted

    // The broken pending.json never ships: commit reverted to preHead.
    expect(first.result?.committed).toBe(false);
    expect(first.noCommit).toBe("gate-revert");
    expect(await head(fx.repo)).toBe(preHead);
    // The prose is GONE from the worktree (git reset --hard) — proving the
    // loss the snapshot closes is real, and recovery cannot come from the
    // worktree.
    expect(
      existsSync(join(fx.repo, ".flume", "plan", "open-questions.md")),
    ).toBe(false);

    // Durability acceptance: findings recoverable WITHOUT session logs —
    // verbatim on disk in the durable, reset-surviving snapshot mirror.
    const snapDir = join(fx.repo, ".flume", "prior-attempts", "phase", "plan.reverted");
    const recoveredOQ = await readFile(
      join(snapDir, ".flume", "plan", "open-questions.md.reverted"),
      "utf8",
    );
    const recoveredState = await readFile(
      join(snapDir, ".flume", "plan", "state.md.reverted"),
      "utf8",
    );
    expect(recoveredOQ).toContain(FINDING_OQ);
    expect(recoveredState).toContain(FINDING_STATE);

    // A later clean ship clears the recovery artifact — no stale prose
    // outliving the entry it belonged to (mirrors the prior-attempt slot
    // invariant).
    baton.wake("plan");
    const second = await dispatcher.tick(); // attempt 1 → ships clean
    expect(second.result?.committed).toBe(true);
    expect(existsSync(snapDir)).toBe(false);
  });
});

describe("Dispatcher fanout — render-refused: an unresolved inline-exec span aborts one entry's render", () => {
  it("no agent invocation for the affected entry; the wave's TickOutcome.noCommit is 'render-refused', the entry stays pending", async () => {
    await writePending(fx.repo, [makeEntry("RENDER-BOOM", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    await writeFile(join(fx.configDir, "prompt.md"), "digest: !`exit 3`\n", "utf8");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    let invoked = false;
    const agent = fanoutAgent({
      "render-boom": async () => {
        invoked = true;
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

    expect(invoked).toBe(false);
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.noCommit).toBe("render-refused");
    expect(outcome.noCommit).not.toBe("clean-exit");
    expect(outcome.verdict?.noCommit).toBe("render-refused");
    expect(outcome.verdict?.gateResults).toEqual([]);
    // Never reached cherry-pick/merge — the entry stays pending for a retry
    // once the span is fixed.
    expect(readPendingFromDisk(fx.repo)).toHaveLength(1);
  });
});

/**
 * THE-PLACEHOLDER-REFUSAL-IS-A-RENDER-REFUSAL — the other stage that can
 * refuse. A `{{KEY}}` no arg fills used to throw a plain `Error`, which
 * `runAttempt`'s catch did not classify: it left the leg whole and tore the
 * whole wave down, where an unresolved span had always been one entry's
 * `render-refused` (spec/prompt.md, *The render pipeline*).
 */
it("a prompt referencing a missing arg ends the tick as render-refused with a persisted prior-attempt record", async () => {
  await writePending(fx.repo, [makeEntry("MISSING-ARG", ["src/a.ts"])]);
  new Baton(join(fx.repo, ".flume")).wake("build");
  await writeFile(join(fx.configDir, "prompt.md"), "task: {{TASK}}\n", "utf8");

  // No `promptArgs` at all, so the merged map is `FLUME_DIR` alone and
  // `{{TASK}}` has nothing to resolve against.
  const phase = makePhase({
    name: "build",
    concurrency: "fanout",
    writablePaths: ["src/**"],
  });

  let invoked = false;
  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: fanoutAgent({
      "missing-arg": async () => {
        invoked = true;
      },
    }),
    log: silent,
  });

  const outcome = await dispatcher.tick();

  // The tick settled rather than throwing, and settled as the refusal — the
  // whole claim, since the pre-fix tree reached neither.
  expect(outcome.failed).toBeFalsy();
  expect(invoked).toBe(false);
  expect(outcome.noCommit).toBe("render-refused");
  expect(outcome.verdict?.noCommit).toBe("render-refused");

  // Named on the verdict under the tag that refused, keyed on the missing
  // keys rather than on the prompt text around them.
  expect(outcome.verdict?.renderFailures?.map((f) => f.tag)).toEqual([
    "MISSING-ARG",
  ]);
  expect(outcome.verdict?.renderFailures?.[0]?.signature).toBe(
    "missing args: TASK",
  );

  // And persisted, so the retry is handed the wall rather than running blind.
  const record = JSON.parse(
    await readFile(
      priorAttemptPath(join(fx.repo, ".flume"), entryRef("MISSING-ARG")),
      "utf8",
    ),
  ) as { mode: string; failures: string };
  expect(record.mode).toBe("render-refused");
  expect(record.failures).toContain("prompt references missing args: TASK");

  // Nothing reached the cherry-pick: the entry stays pending for the tick
  // that fixes the args.
  expect(readPendingFromDisk(fx.repo)).toHaveLength(1);
});

it("a missing arg in one fanout slot leaves its sibling slots running", async () => {
  await writePending(fx.repo, [
    makeEntry("SHIP-A", ["src/a.ts"]),
    makeEntry("MISS-B", ["src/b.ts"]),
  ]);
  new Baton(join(fx.repo, ".flume")).wake("build");
  await writeFile(join(fx.configDir, "prompt.md"), "task: {{TASK}}\n", "utf8");

  const phase = makePhase({
    name: "build",
    concurrency: "fanout",
    writablePaths: ["src/**"],
    promptArgs: (ctx: TickContext) =>
      ctx.assignedEntry?.tag === "MISS-B" ? {} : { TASK: "ship it" },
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
    maxParallel: 2,
  });

  let thrown: unknown;
  const outcome = await dispatcher.tick().catch((err: unknown) => {
    thrown = err;
    return undefined;
  });

  // Vacuity pin for the arm under test: the wave really did open both slots,
  // so "its sibling carried on" stands over a refusal that happened beside a
  // live sibling rather than over a one-entry wave.
  expect(outcome?.verdict?.tags?.sort()).toEqual(["MISS-B", "SHIP-A"]);
  expect(outcome?.verdict?.renderFailures?.map((f) => f.tag)).toEqual([
    "MISS-B",
  ]);

  // The sibling shipped: the tick was never torn down, and A's span reached
  // trunk while B's render refused beside it.
  expect(thrown).toBeUndefined();
  expect(outcome?.verdict?.shippedTags).toEqual(["SHIP-A"]);
  expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(true);
  expect(existsSync(join(fx.repo, "src", "b.ts"))).toBe(false);

  // …and B stays pending under its own per-entry mode, not the wave's wall.
  expect(
    outcome?.result?.entries?.find((e) => e.tag === "MISS-B")?.noCommit,
  ).toBe("render-refused");
  expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(["MISS-B"]);
});

/**
 * THE-VERDICT-NAMES-A-RENDER-REFUSAL-PER-ENTRY — a refusal reaches no gate
 * loop and no cherry-pick, so the only trace of one used to be the tick-level
 * `noCommit` a shipping sibling erases: nothing on the verdict said which
 * entry refused, or on what wall, and the next wave re-picked it at full
 * agent price (`RenderFailure`, `src/tickVerdict.ts`).
 */
describe("TickVerdict renderFailures — the render stage names the entry it refused on", () => {
  it("a wave's tick verdict carries a render failure under the tag whose prompt refused", async () => {
    await writePending(fx.repo, [
      makeEntry("SHIPS-ONE", ["src/ships-one.ts"]),
      makeEntry("REFUSES-TWO", ["src/refuses-two.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // One shared span, one arg: `CMD` is what makes exactly one entry's
    // render refuse while its sibling's resolves and ships.
    await writeFile(
      join(fx.configDir, "prompt.md"),
      "digest: !`{{CMD}}`\n",
      "utf8",
    );
    const failingSpan = "echo span-detail 1>&2; exit 3";

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      promptArgs: (ctx) => ({
        CMD: ctx.assignedEntry?.tag === "REFUSES-TWO" ? failingSpan : "exit 0",
      }),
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
      // REFUSES-TWO is registered nowhere: its render aborts before an
      // invocation, and an accidental one throws.
      agent: fanoutAgent({
        "ships-one": (cwd) =>
          writeAndCommit(
            cwd,
            "src/ships-one.ts",
            "A\n",
            "build(SHIPS-ONE): ship",
          ),
      }),
      log: silent,
      maxParallel: 2,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity, and the case's whole point: the sibling really shipped, so
    // the wave carries no `noCommit` at all — every fold above the per-entry
    // record has lost the refusal.
    expect(outcome.verdict?.shippedTags).toEqual(["SHIPS-ONE"]);
    expect(outcome.verdict?.noCommit).toBeUndefined();

    const reported = outcome.verdict?.renderFailures ?? [];
    expect(reported).toHaveLength(1);
    expect(reported[0]!.tag).toBe("REFUSES-TWO");
    // The wall is the span that would not resolve; what it printed rides the
    // message beside the command itself.
    expect(reported[0]!.signature).toBe(failingSpan);
    expect(reported[0]!.message).toContain(failingSpan);
    expect(reported[0]!.message).toContain("span-detail");

    // Held under the entry's own key, as the engine's rule computes it from
    // the queue the wave read — REFUSES-TWO is what is still pending, its
    // sibling having shipped out of the ledger.
    const stillPending = readPendingFromDisk(fx.repo);
    expect(stillPending.map((e) => e.tag)).toEqual(["REFUSES-TWO"]);
    expect(reported[0]!.quarantineKey).toBe(
      entryDeclaredKey(stillPending[0]!),
    );

    // One set of facts, three surfaces: what `handoff` read is what the
    // verdict persisted and what the outcome carries.
    expect(handedToHandoff?.renderFailures).toEqual(reported);
    expect(outcome.renderFailures).toEqual(reported);
  });

  it("a singleton tick whose prompt refused to render carries a render failure on its verdict", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const failingSpan = "echo boom-detail 1>&2; exit 3";
    await writeFile(
      join(fx.configDir, "prompt.md"),
      `digest: !\`${failingSpan}\`\n`,
      "utf8",
    );

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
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
        name: "must-not-run-while-render-fails",
        async invoke() {
          throw new Error("agent invoked over a refused render");
        },
      },
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: this tick really did refuse its render, and at the render
    // stage — no agent ran, so no other stage could have recorded it.
    expect(outcome.verdict?.noCommit).toBe("render-refused");
    expect(outcome.verdict?.invocations).toEqual([]);

    const reported = outcome.verdict?.renderFailures ?? [];
    expect(reported).toHaveLength(1);
    // Unblamed, both halves: a singleton assigns no entry, so there is
    // nothing to quarantine and the record falls to the consecutive-failure
    // backstop alone.
    expect(reported[0]!.tag).toBeUndefined();
    expect(reported[0]!.quarantineKey).toBeUndefined();
    expect(reported[0]!.signature).toBe(failingSpan);
    expect(reported[0]!.message).toContain("boom-detail");

    expect(handedToHandoff?.renderFailures).toEqual(reported);
    expect(outcome.renderFailures).toEqual(reported);
  });
});

/**
 * THE-VERDICT-RECORDS-THE-PREEMPT-CLASS-THE-BACKSTOP-COUNTS — an agent that
 * died for non-work reasons wrote its class into the entry's prior-attempt
 * slot, which only the retry's own prompt reads, and the verdict carried the
 * tick-level `platform-preempt` with no class on it: two ticks killed by an
 * expired login and one killed by an OOM were one indistinguishable label, and
 * a wave whose sibling shipped carried no label at all (`PlatformFailure`,
 * `src/tickVerdict.ts`).
 */
describe("TickVerdict platformFailures — the platform stage names the class, never an entry", () => {
  it("a singleton tick preempted by a platform failure records the preempt class on its verdict", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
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
      // 137 is the SIGKILL/OOM shape: the process ended without ever
      // accounting for the work, which is what makes this the platform stage
      // and not a clean exit.
      agent: {
        name: "preempted-singleton",
        async invoke() {
          return { exitCode: 137, stdout: "", stderr: "Killed" };
        },
      },
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the agent really ran — a usage row proves the invocation
    // happened, which is what separates this from the render stage — and
    // really ended at the platform stage.
    expect(outcome.verdict?.invocations).toHaveLength(1);
    expect(outcome.verdict?.noCommit).toBe("platform-preempt");
    expect(outcome.verdict?.committed).toBe(false);

    const reported = outcome.verdict?.platformFailures ?? [];
    expect(reported).toHaveLength(1);
    // The class is the signature: the wall a repeat is recognized by is the
    // exit the host handed back, and the tick-level mode above names none of
    // it.
    expect(reported[0]!.signature).toContain("exited with code 137");
    expect(reported[0]!.message).toBe(reported[0]!.signature);
    // Blamed on no entry, and by the record's own shape rather than by two
    // absent fields: a preempt's wall is the host's, so there is no key here
    // to hold a quarantine under and the record feeds the
    // consecutive-identical-failure backstop alone. The one key beside the
    // pairing is this preempt's own ending, which names the host's wall too.
    expect(Object.keys(reported[0]!).sort()).toEqual([
      "ending",
      "message",
      "signature",
    ]);

    // One set of facts, three surfaces: what `handoff` read is what the
    // verdict persisted and what the outcome carries.
    expect(handedToHandoff?.platformFailures).toEqual(reported);
    expect(outcome.platformFailures).toEqual(reported);
  });

  it("a wave preempted by a platform failure records a platform failure blamed on no entry", async () => {
    await writePending(fx.repo, [
      makeEntry("SHIPS-ONE", ["src/ships-one.ts"]),
      makeEntry("PREEMPT-TWO", ["src/preempt-two.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let handedToHandoff: TickResult | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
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
        "ships-one": (cwd) =>
          writeAndCommit(
            cwd,
            "src/ships-one.ts",
            "A\n",
            "build(SHIPS-ONE): ship",
          ),
        "preempt-two": async () => 137,
      }),
      log: silent,
      maxParallel: 2,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity, and the case's whole point: the sibling really shipped, so
    // the wave carries no `noCommit` at all — every fold above the per-entry
    // record has lost the preempt.
    expect(outcome.verdict?.shippedTags).toEqual(["SHIPS-ONE"]);
    expect(outcome.verdict?.noCommit).toBeUndefined();
    expect(outcome.verdict?.invocations).toHaveLength(2);

    const reported = outcome.verdict?.platformFailures ?? [];
    expect(reported).toHaveLength(1);
    expect(reported[0]!.signature).toContain("exited with code 137");
    // Blamed on no entry even here, where there is an entry to name: the
    // preempted slot was carrying PREEMPT-TWO, which is still pending and
    // untouched, and the wall that killed it was never PREEMPT-TWO's.
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "PREEMPT-TWO",
    ]);
    expect(Object.keys(reported[0]!).sort()).toEqual([
      "ending",
      "message",
      "signature",
    ]);

    expect(handedToHandoff?.platformFailures).toEqual(reported);
    expect(outcome.platformFailures).toEqual(reported);
  });
});

describe("Dispatcher render-refused — singleton/fanout agreement (DISPATCHER-RENDER-REFUSED-CATCH-UNSHARED)", () => {
  it("both callsites persist byte-identical prior-attempt record content and emit a same-shaped log line for equivalent input, driven through the one shared persist+log method", async () => {
    await writeFile(
      join(fx.configDir, "prompt.md"),
      "digest: !`echo boom-detail 1>&2; exit 3`\n",
      "utf8",
    );

    // ---- singleton ----
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const singletonPhase = makePhase({ name: "plan", concurrency: "singleton" });
    const singletonChain: Chain = { phases: [singletonPhase], humanOnly: [] };
    let singletonInvoked = false;
    const singletonAgent: Agent = {
      name: "must-not-run-singleton",
      async invoke() {
        singletonInvoked = true;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };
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

    expect(singletonInvoked).toBe(false);
    expect(singletonOutcome.noCommit).toBe("render-refused");
    const singletonRecord = await readFile(
      join(fx.repo, ".flume", "prior-attempts", "phase", "plan.json"),
      "utf8",
    );

    // ---- fanout — same repo, own tag so its prior-attempt slot never shares
    // a path with the singleton's above.
    await writePending(fx.repo, [makeEntry("FANOUT-TWIN", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const fanoutPhase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
    });
    const fanoutChain: Chain = { phases: [fanoutPhase], humanOnly: [] };
    let fanoutInvoked = false;
    const fanoutAgentInst = fanoutAgent({
      "fanout-twin": async () => {
        fanoutInvoked = true;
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
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgentInst,
      log: fanoutLog,
    });
    const fanoutOutcome = await fanoutDispatcher.tick();

    expect(fanoutInvoked).toBe(false);
    expect(fanoutOutcome.noCommit).toBe("render-refused");
    const fanoutRecord = await readFile(
      join(fx.repo, ".flume", "prior-attempts", "entry", "fanout-twin.json"),
      "utf8",
    );

    // Prior-attempt record content (mode + failures) is byte-identical for
    // equivalent input — a one-sided edit to either callsite's persisted
    // record breaks this pin, once `headSha`/`at` are normalized out: the
    // fanout tick runs after a real trunk commit (writePending, below) and at
    // a later wall-clock instant, so both anchor fields are legitimately
    // distinct between the two records (spec/loop.md "Every record is
    // anchored").
    const normalizeAnchor = (raw: string) =>
      raw
        .replace(/"headSha": "[^"]*"/, '"headSha": "<HEAD>"')
        .replace(/"at": "[^"]*"/, '"at": "<AT>"')
        // The keyspace legitimately differs — singleton records are
        // phase-keyed, fanout records entry-keyed (spec/loop.md "No false
        // signal") — as does the identity written under it, so both are
        // normalized out here and asserted directly.
        .replace(/"key": "[^"]*"/, '"key": "<KEYSPACE>"')
        .replace(/"keyedAs": "[^"]*"/, '"keyedAs": "<KEYED-AS>"')
        // The declaration key is the entry keyspace's alone, so the whole
        // line is normalized out rather than its value.
        .replace(/\n *"declaredAs": "[^"]*",?/, "");
    expect(normalizeAnchor(fanoutRecord)).toBe(normalizeAnchor(singletonRecord));
    expect(JSON.parse(singletonRecord).key).toBe("phase");
    expect(JSON.parse(fanoutRecord).key).toBe("entry");
    expect(JSON.parse(singletonRecord).keyedAs).toBe("plan");
    expect(JSON.parse(fanoutRecord).keyedAs).toBe(slugify("FANOUT-TWIN"));
    expect(JSON.parse(singletonRecord).declaredAs).toBeUndefined();
    expect(JSON.parse(fanoutRecord).declaredAs).toBe(
      entryDeclaredKey((readPendingFromDisk(fx.repo))[0]!),
    );

    // Both callsites log through the same template —
    // "[flume] <label>: render-refused (no commit): <message>; prior attempt
    // recorded at <path>" — with only the label (phase name vs. entry tag)
    // and the record each leg actually wrote differing; the message text
    // itself agrees for equivalent input.
    expect(singletonWarnings).toHaveLength(1);
    expect(fanoutWarnings).toHaveLength(1);
    const shape =
      /^\[flume\] (.+): render-refused \(no commit\): ([\s\S]+); prior attempt recorded at (\S+)$/;
    const singletonMatch = singletonWarnings[0]!.match(shape);
    const fanoutMatch = fanoutWarnings[0]!.match(shape);
    expect(singletonMatch).not.toBeNull();
    expect(fanoutMatch).not.toBeNull();
    expect(singletonMatch![1]).toBe("plan");
    expect(fanoutMatch![1]).toBe("FANOUT-TWIN");
    expect(fanoutMatch![2]).toBe(singletonMatch![2]);
    // Each callsite's line names its own record — the file whose bytes this
    // case read above, not the sibling's (`.claude/rules/engineering.md`, *A
    // fact the engine holds is reported, never rediscovered*).
    expect(singletonMatch![3]).toBe(
      join(fx.repo, ".flume", "prior-attempts", "phase", "plan.json"),
    );
    expect(fanoutMatch![3]).toBe(
      join(fx.repo, ".flume", "prior-attempts", "entry", "fanout-twin.json"),
    );
  });
});

describe("Dispatcher — Phase.shouldRun: decline before the invocation", () => {
  it("singleton: shouldRun=false skips the agent entirely, produces no commit, and still hands off", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    const preHead = await head(fx.repo);

    let invoked = false;
    const agent: Agent = {
      name: "must-not-run-when-declined",
      async invoke() {
        invoked = true;
        throw new Error("shouldRun=false must never reach the agent");
      },
    };

    let handoffCalls = 0;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      shouldRun: () => false,
      handoff: () => {
        handoffCalls++;
        return ["build"];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(invoked).toBe(false);
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.commitSha).toBeUndefined();
    expect(await head(fx.repo)).toBe(preHead);
    expect(outcome.result?.gateResults).toEqual([]);

    // Declined is its own fact — never folded into noCommit/clean-exit.
    expect(outcome.declined).toBe(true);
    expect(outcome.noCommit).toBeUndefined();
    expect(outcome.noCommit).not.toBe("clean-exit");
    expect(outcome.verdict?.declined).toBe(true);
    expect(outcome.verdict?.noCommit).toBeUndefined();
    expect(outcome.verdict?.committed).toBe(false);
    expect(outcome.verdict?.gateResults).toEqual([]);

    // Baton mechanics unchanged: handoff still runs on the declined result,
    // sleeps this phase, wakes whatever handoff names.
    expect(handoffCalls).toBe(1);
    expect(outcome.awakeAfter).toEqual(["build"]);
    expect(baton.isAwake("plan")).toBe(false);
    expect(baton.isAwake("build")).toBe(true);
  });

  it("singleton: shouldRun=true is byte-identical (mod content-addressed shas) to a phase declaring no shouldRun", async () => {
    async function runOnce(shouldRun?: () => boolean) {
      const local = await makeFixture();
      try {
        new Baton(join(local.repo, ".flume")).wake("plan");
        const phase = makePhase({
          name: "plan",
          concurrency: "singleton",
          ...(shouldRun ? { shouldRun } : {}),
        });
        const chain: Chain = { phases: [phase], humanOnly: [] };
        const agent = singleAgent(async (cwd) => {
          await writeAndCommit(cwd, "src/plan-output.ts", "ok\n", "plan: derive");
        });
        const dispatcher = new Dispatcher({
          chainLoader: staticLoader(chain),
          repoRoot: local.repo,
          configDir: local.configDir,
          agent,
          log: silent,
        });
        return await dispatcher.tick();
      } finally {
        await local.cleanup();
      }
    }

    const declaredTrue = await runOnce(() => true);
    const undeclared = await runOnce(undefined);

    // Every fact both ticks produce is deterministic except the
    // content-addressed commit sha (author/committer timestamps differ
    // between the two independent commits), the verdict's own `at`
    // (wall-clock at the moment each `dispatcher.tick()` call built its
    // verdict), each timing row's own `ms` (what that run cost on the
    // engine's clock, which no two runs of one gate share), and
    // TickResult.flumeDir/configDir (each `runOnce` call gets its own fresh
    // temp fixture) — blank those out before comparing the rest
    // byte-for-byte. The rows themselves still compare: which gates ran and
    // which spans merged is exactly what this claim is about.
    const normalize = (o: unknown) =>
      JSON.parse(
        JSON.stringify(o)
          .replace(/\b[0-9a-f]{7,40}\b/g, "<SHA>")
          // ISO form on the verdict, `fsStamp` form (src/paths.ts) in the
          // rendered-prompt filename — one instant, two spellings.
          .replace(
            /\d{4}-\d{2}-\d{2}T\d{2}[:-]\d{2}[:-]\d{2}[.-]\d{3}Z/g,
            "<TIMESTAMP>",
          )
          .replace(/flume-dispatcher-(repo|cfg)-[A-Za-z0-9]+/g, "flume-dispatcher-$1-<TMP>")
          .replace(/"ms":\d+/g, '"ms":"<MS>"'),
      );

    expect(normalize(declaredTrue)).toEqual(normalize(undeclared));
    expect(declaredTrue.declined).toBeUndefined();
    expect(undeclared.declined).toBeUndefined();
  });

  it("singleton: an undeclared shouldRun leaves declined absent on both TickOutcome and TickVerdict", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "x\n", "plan: derive");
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
    expect(outcome.declined).toBeUndefined();
    expect(outcome.verdict?.declined).toBeUndefined();
  });

  it("a singleton shouldRun receives ctx.cwd at the repo root", async () => {
    await writePending(fx.repo, [makeEntry("CTX-CHECK", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let shouldRunCtx: TickContext | undefined;
    let promptArgsCtx: TickContext | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      shouldRun: (ctx) => {
        shouldRunCtx = ctx;
        return true;
      },
      promptArgs: (ctx) => {
        promptArgsCtx = ctx;
        return {};
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "x\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    // Consulted before anything is provisioned, so the only cwd there is to
    // hand it is the repo root; `promptArgs`, which runs after, sees the
    // worktree the tick went on to build.
    expect(shouldRunCtx?.cwd).toBe(fx.repo);
    expect(promptArgsCtx?.cwd).toBe(
      join(fx.repo, ".flume", "worktrees", "plan"),
    );
  });

  it("shouldRun sees the same TickContext promptArgs sees (singleton: pending)", async () => {
    await writePending(fx.repo, [makeEntry("CTX-CHECK", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let shouldRunCtx: TickContext | undefined;
    let promptArgsCtx: TickContext | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      shouldRun: (ctx) => {
        shouldRunCtx = ctx;
        return true;
      },
      promptArgs: (ctx) => {
        promptArgsCtx = ctx;
        return {};
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "x\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    expect(shouldRunCtx).toBeDefined();
    expect(promptArgsCtx).toBeDefined();
    // `cwd` is the one field the two calls disagree on (the decline runs
    // before the worktree exists) — every other field is the same value,
    // handed out from one object.
    const { cwd: _srCwd, ...shouldRunRest } = shouldRunCtx!;
    const { cwd: _paCwd, ...promptArgsRest } = promptArgsCtx!;
    expect(Object.keys(shouldRunRest).sort()).toEqual(
      Object.keys(promptArgsRest).sort(),
    );
    for (const k of Object.keys(shouldRunRest) as (keyof typeof shouldRunRest)[]) {
      expect(shouldRunRest[k], k).toBe(promptArgsRest[k]);
    }
    expect(shouldRunCtx?.pending?.map((e) => e.tag)).toEqual(["CTX-CHECK"]);
  });

  it("fanout: shouldRun=false on the assigned entry skips only that entry's agent invocation; entry stays pending, wave still hands off", async () => {
    await writePending(fx.repo, [makeEntry("SHOULDRUN-FALSE", ["src/a.ts"])]);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    let invoked = false;
    const agent = fanoutAgent({
      "shouldrun-false": async () => {
        invoked = true;
      },
    });

    let handoffCalls = 0;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shouldRun: () => false,
      handoff: () => {
        handoffCalls++;
        return ["plan"];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(invoked).toBe(false);
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.declined).toBe(true);
    expect(outcome.noCommit).toBeUndefined();
    expect(outcome.noCommit).not.toBe("clean-exit");
    expect(outcome.verdict?.declined).toBe(true);
    expect(outcome.verdict?.noCommit).toBeUndefined();
    expect(outcome.verdict?.shippedTags).toEqual([]);

    // Never invoked, never shipped — the entry stays pending.
    expect(readPendingFromDisk(fx.repo)).toHaveLength(1);

    expect(handoffCalls).toBe(1);
    expect(outcome.awakeAfter).toEqual(["plan"]);
    expect(baton.isAwake("build")).toBe(false);
    expect(baton.isAwake("plan")).toBe(true);
  });

  it("fanout: shouldRun is consulted per assigned entry — one entry declines while its sibling ships normally", async () => {
    await writePending(fx.repo, [
      makeEntry("SHOULDRUN-DECLINE", ["src/a.ts"]),
      makeEntry("SHOULDRUN-SHIP", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const invoked: string[] = [];
    const agent = fanoutAgent({
      "shouldrun-decline": async () => {
        invoked.push("SHOULDRUN-DECLINE");
      },
      "shouldrun-ship": async (cwd) => {
        invoked.push("SHOULDRUN-SHIP");
        await writeAndCommit(cwd, "src/b.ts", "ok\n", "build: ship");
      },
    });

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shouldRun: (ctx) => ctx.assignedEntry?.tag !== "SHOULDRUN-DECLINE",
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(invoked).toEqual(["SHOULDRUN-SHIP"]);
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.shippedTags).toEqual(["SHOULDRUN-SHIP"]);
    // A wave that ships can still carry `declined` for a declined sibling —
    // the same coexistence `tipMoved` already establishes.
    expect(outcome.declined).toBe(true);
    expect(outcome.verdict?.declined).toBe(true);
    expect(outcome.verdict?.shippedTags).toEqual(["SHOULDRUN-SHIP"]);

    const remaining = readPendingFromDisk(fx.repo);
    expect(remaining.map((e) => e.tag)).toEqual(["SHOULDRUN-DECLINE"]);
  });

  it("fanout: shouldRun sees the same TickContext promptArgs sees (assignedEntry)", async () => {
    await writePending(fx.repo, [makeEntry("CTX-CHECK-FANOUT", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let shouldRunCtx: TickContext | undefined;
    let promptArgsCtx: TickContext | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shouldRun: (ctx) => {
        shouldRunCtx = ctx;
        return true;
      },
      promptArgs: (ctx) => {
        promptArgsCtx = ctx;
        return {};
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };
    const agent = fanoutAgent({
      "ctx-check-fanout": async (cwd) => {
        await writeAndCommit(cwd, "src/a.ts", "x\n", "build: do");
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    expect(shouldRunCtx).toBeDefined();
    expect(shouldRunCtx?.assignedEntry?.tag).toBe("CTX-CHECK-FANOUT");
    expect(shouldRunCtx).toBe(promptArgsCtx);
  });
});

// ---------- TickResult carries the no-commit classification ----------

// SETUP-WORKTREE-HELPER bailed twice against the build fence and no plan tick
// woke: `Dispatcher.tick` computed the no-commit classification but discarded
// it before calling `phase.handoff(result)`, so no chain's handoff could ever
// distinguish a clean-exit from a genuine nothing-pickable no-op. These
// assert the fix at the one seam that matters: what `handoff` itself
// receives.

describe("Dispatcher — TickResult.noCommit reaches phase.handoff", () => {
  it("clean-exit: the TickResult handed to handoff carries noCommit: 'clean-exit'", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const handoffResults: TickResult[] = [];
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: (r) => {
        handoffResults.push(r);
        return [];
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent: Agent = {
      name: "bailing-singleton",
      async invoke() {
        // Clean exit, no commit — a clean-exit in the no-commit taxonomy.
        return { exitCode: 0, stdout: "BAILED: no path forward\n", stderr: "" };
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
    expect(outcome.noCommit).toBe("clean-exit");
    expect(handoffResults).toHaveLength(1);
    expect(handoffResults[0]?.noCommit).toBe("clean-exit");
  });

  it("committed tick: the TickResult handed to handoff has no noCommit field", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const handoffResults: TickResult[] = [];
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: (r) => {
        handoffResults.push(r);
        return [];
      },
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

    const outcome = await dispatcher.tick();

    expect(outcome.result?.committed).toBe(true);
    expect(outcome.noCommit).toBeUndefined();
    expect(handoffResults).toHaveLength(1);
    expect(handoffResults[0]?.noCommit).toBeUndefined();
    expect("noCommit" in handoffResults[0]!).toBe(false);
  });
});

// ---------- per-tick chain re-resolution ----------

describe("Dispatcher — per-tick chain re-resolution", () => {
  // The cross-tick rewrite guarantee is a *process boundary*, and its reasons
  // are the contract's (spec/chain.md, *Chain resolution is per-tick, and the
  // tick is a fresh process*). A fake/closure loader is insufficient for the
  // re-resolution claim whatever a real load answers a second time, for a
  // reason of its own: it never reads chain.ts at all, so there is no disk
  // state for a rewrite to change. That leg is covered by the real
  // integration test in `tests/loop-process-boundary.integration.test.ts`
  // (two real `flume tick` subprocesses vs a chain.ts mutated on disk between
  // them). The unit-level guarantee here is narrower: a `Dispatcher`
  // constructed with only `configDir` resolves the on-disk chain.ts itself,
  // in-process, with no subprocess.

  it("constructs with only configDir → resolves the on-disk chain.ts", async () => {
    const cfg = await mkTempDir("flume-cfg-ondisk-");
    try {
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "ondisk", description: "", ` +
          `promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
          `humanOnly: [] } });\n`,
        "utf8",
      );

      new Baton(join(fx.repo, ".flume")).wake("ondisk");

      // No chainLoader → default diskChainLoader(configDir).
      const dispatcher = new Dispatcher({
        repoRoot: fx.repo,
        configDir: cfg,
        agent: singleAgent(async (cwd) => {
          await writeAndCommit(cwd, "src/ondisk.ts", "x\n", "build: ondisk");
        }),
        log: silent,
      });

      const outcome = await dispatcher.tick();
      expect(outcome.hibernated).toBe(false);
      expect(outcome.phaseName).toBe("ondisk");
      expect(outcome.result?.committed).toBe(true);
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });
});

// ---------- FlumeApi.paths (spec/chain.md "Per-run artifacts belong under
// `FLUME_DIR`") ----------

/**
 * The roots reach the chain factory *by reference from the dispatcher's own
 * resolution*, which is the whole claim: a chain placing a per-run artifact
 * resolves it against `api.paths.flumeDir` rather than reading
 * `process.env.FLUME_DIR` with a `?? CHAIN_DIR` fallback.
 *
 * Both cases drive the real `diskChainLoader` — no injected `chainLoader` —
 * because the value under test is what the *Dispatcher* resolved, not what a
 * fixture handed `loadChainModule` directly.
 */
describe(
  "Dispatcher — FlumeApi.paths carries the dispatcher's own resolved roots (FLUMEAPI-PATHS)",
  () => {
    /** Chain source whose factory records `api.paths` at `recordPath`. */
    function recordingChain(recordPath: string, phaseName: string): string {
      return (
        `import { writeFileSync } from "node:fs";\n` +
        `export default (api) => {\n` +
        `  writeFileSync(${JSON.stringify(recordPath)}, JSON.stringify(api.paths), "utf8");\n` +
        `  return { chain: { phases: [{ name: ${JSON.stringify(phaseName)}, ` +
        `description: "", promptPath: "prompt.md", concurrency: "singleton", ` +
        `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
        `humanOnly: [] } };\n` +
        `};\n`
      );
    }

    it("a relocated state root reaches the factory: the chain writes its per-run artifact under api.paths.flumeDir", async () => {
      const cfg = await mkTempDir("flume-cfg-apipaths-");
      const stateRoot = await mkTempDir("flume-state-apipaths-");
      try {
        // Pairwise-distinct roots are what gives the assertion teeth: with
        // repoRoot === configDir === flumeDir, a chain that ignored
        // `api.paths` and used its own directory would pass identically.
        expect(new Set([fx.repo, cfg, stateRoot]).size).toBe(3);

        await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
        // The artifact path is *derived by the chain* from api.paths.flumeDir
        // — the acceptance shape, not a path the test baked in.
        await writeFile(
          join(cfg, "chain.ts"),
          `import { writeFileSync } from "node:fs";\n` +
            `import { resolve } from "node:path";\n` +
            `export default (api) => {\n` +
            `  writeFileSync(resolve(api.paths.flumeDir, "artifact.json"), ` +
            `JSON.stringify(api.paths), "utf8");\n` +
            `  return { chain: { phases: [{ name: "apipaths", description: "", ` +
            `promptPath: "prompt.md", concurrency: "singleton", ` +
            `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
            `humanOnly: [] } };\n` +
            `};\n`,
          "utf8",
        );

        new Baton(stateRoot).wake("apipaths");

        const dispatcher = new Dispatcher({
          repoRoot: fx.repo,
          configDir: cfg,
          flumeDir: stateRoot,
          agent: singleAgent(async (cwd) => {
            await writeAndCommit(cwd, "src/apipaths.ts", "x\n", "build: apipaths");
          }),
          log: silent,
        });

        const outcome = await dispatcher.tick();
        expect(outcome.result?.committed).toBe(true);

        // The artifact landed in the relocated state root — not beside
        // chain.ts, and not under `<repoRoot>/.flume`.
        expect(existsSync(join(cfg, "artifact.json"))).toBe(false);
        const recorded = JSON.parse(
          await readFile(join(stateRoot, "artifact.json"), "utf8"),
        ) as FlumePaths;
        expect(recorded).toEqual({
          repoRoot: fx.repo,
          configDir: cfg,
          flumeDir: stateRoot,
        });
      } finally {
        await rm(cfg, { recursive: true, force: true });
        await rm(stateRoot, { recursive: true, force: true });
      }
    });

    it("an undeclared flumeDir reaches the factory already defaulted to <repoRoot>/.flume, not undefined", async () => {
      const cfg = await mkTempDir("flume-cfg-apipaths-default-");
      const scratch = await mkTempDir("flume-rec-apipaths-");
      try {
        const recordPath = join(scratch, "paths.json");
        await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
        await writeFile(
          join(cfg, "chain.ts"),
          recordingChain(recordPath, "apipaths-default"),
          "utf8",
        );

        new Baton(join(fx.repo, ".flume")).wake("apipaths-default");

        // No `flumeDir` option: the dispatcher's own default is what the
        // factory must see. Passing `opts.flumeDir` through unresolved would
        // hand the chain `undefined` here.
        const dispatcher = new Dispatcher({
          repoRoot: fx.repo,
          configDir: cfg,
          agent: singleAgent(async (cwd) => {
            await writeAndCommit(cwd, "src/apipaths-d.ts", "x\n", "build: d");
          }),
          log: silent,
        });

        const outcome = await dispatcher.tick();
        expect(outcome.result?.committed).toBe(true);

        const recorded = JSON.parse(
          await readFile(recordPath, "utf8"),
        ) as FlumeApiPaths;
        // The defaulted root, and the offset the engine computed from it —
        // the fence-and-pathspec spelling of the same answer, reported
        // beside the roots so the chain never folds a `relative()` of its
        // own (spec/chain.md, *Per-run artifacts belong under `FLUME_DIR`*).
        expect(recorded).toEqual({
          repoRoot: fx.repo,
          configDir: cfg,
          flumeDir: join(fx.repo, ".flume"),
          stateRootRel: ".flume",
        });
      } finally {
        await rm(cfg, { recursive: true, force: true });
        await rm(scratch, { recursive: true, force: true });
      }
    });
  },
);

// ---------- chain-load gate + engine fallback ----------

describe("Dispatcher — chainLoadGate reverts a broken self-edited chain", () => {
  it("broken chain.ts with chainLoadGate declared → tick reverted, chain restored, loop continues", async () => {
    // Last-good chain.ts on trunk; the broken rewrite must revert to this.
    const goodChain =
      `export default () => ({ chain: { phases: [{ name: "build", description: "", ` +
      `promptPath: "prompt.md", concurrency: "singleton", ` +
      `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
      `humanOnly: [] } });\n`;
    await writeAndCommit(fx.repo, ".flume/chain.ts", goodChain, "seed chain");
    const preHead = await head(fx.repo);
    // chainLoadGate now keys off `configDir`, not a hardcoded `.flume`
    // (ENGINE-BOUNDARY "Told, not inferred") — so this fixture points
    // `configDir` at the repo's own default `.flume` (where the agent below
    // actually rewrites chain.ts), rather than the fixture's normally-
    // external `fx.configDir` scratch dir, which the gate would correctly
    // never see as touched.
    const configDir = join(fx.repo, ".flume");
    await writeFile(join(configDir, "prompt.md"), "dummy prompt\n", "utf8");

    new Baton(join(fx.repo, ".flume")).wake("build");

    // The dispatcher resolves via the test seam (staticLoader); the on-disk
    // chain.ts is what the agent rewrites and chainLoadGate validates.
    const phase = makePhase({
      name: "build",
      concurrency: "singleton",
      gates: [chainLoadGate],
      handoff: () => [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(
        cwd,
        ".flume/chain.ts",
        "export default { phases: [",
        "build: rewrite chain (broken)",
      );
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Producing tick reverted: trunk back at preHead, no commit reported.
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.commitSha).toBeUndefined();
    expect(await head(fx.repo)).toBe(preHead);
    // chain.ts restored to the last-good version.
    expect(await readFile(join(fx.repo, ".flume", "chain.ts"), "utf8")).toBe(
      goodChain,
    );
    // chain-load is the recorded failure (it runs before writable-paths).
    const gr = outcome.result?.gateResults ?? [];
    expect(gr.some((g) => g.gate === "chain-load" && !g.ok)).toBe(true);
    expect(gr.some((g) => g.gate === "writable-paths")).toBe(false);
    // Loop survives the bad self-edit — tick() returned normally.
    expect(outcome.hibernated).toBe(false);
  });
});

// The chain-load gate's recovery clause: a chainLoadGate revert is only
// *recovery* (not just containment) because the next tick's prompt carries
// the chain-load failure (chainLoadGate without feedback = a blind chain.ts
// revert loop). The chain-load test above stops at the recorded-failure
// check, which predates prior-attempt feedback; this asserts the composite
// end-to-end. That forwarding is gate-uniform — no src/ change, only the
// asserting test.
describe("Dispatcher — chainLoadGate revert forwards the chain-load failure to the next tick", () => {
  it("broken chain.ts reverted by chainLoadGate → next tick's prompt carries <prior-attempt> naming chain-load + its detail; chain.ts restored to last-good", async () => {
    // Last-good chain.ts on trunk; the broken rewrite must revert to this.
    const goodChain =
      `export default () => ({ chain: { phases: [{ name: "build", description: "", ` +
      `promptPath: "prompt.md", concurrency: "singleton", ` +
      `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
      `humanOnly: [] } });\n`;
    await writeAndCommit(fx.repo, ".flume/chain.ts", goodChain, "seed chain");
    // chainLoadGate now keys off `configDir`, not a hardcoded `.flume`
    // (ENGINE-BOUNDARY "Told, not inferred") — so this fixture points
    // `configDir` at the repo's own default `.flume` (where the agent below
    // actually rewrites chain.ts), rather than the fixture's normally-
    // external `fx.configDir` scratch dir, which the gate would correctly
    // never see as touched.
    const configDir = join(fx.repo, ".flume");
    await writeFile(join(configDir, "prompt.md"), "dummy prompt\n", "utf8");

    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "singleton",
      gates: [chainLoadGate],
      handoff: () => [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "recording-chain-rewriter",
      async invoke(inv) {
        // Capture the rendered prompt *before* acting — the assertion is
        // on what the dispatcher handed this tick, not on its output.
        const n = prompts.length;
        prompts.push(inv.prompt);
        if (n === 0) {
          // Attempt 1: self-edit chain.ts into a syntactically-broken
          // state → chainLoadGate fails afterCommit → revert + restore.
          await writeAndCommit(
            inv.cwd,
            ".flume/chain.ts",
            "export default { phases: [",
            "build: rewrite chain (broken)",
          );
        } else {
          // Attempt 2: innocuous commit (chain.ts untouched → gate skips).
          await writeAndCommit(
            inv.cwd,
            "src/o.ts",
            "recovered\n",
            "build: recover",
          );
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick(); // attempt 1 → broken chain.ts committed, reverted
    baton.wake("build"); // re-wake (handoff () => [] slept it)
    await dispatcher.tick(); // attempt 2 → prompt carries the chain-load block

    expect(prompts.length).toBe(2);

    // First attempt: no false prior-attempt signal.
    expect(prompts[0]).not.toContain("<prior-attempt>");

    // Retry: the prior-attempt block names the *chain-load* gate, reverted at
    // afterCommit, and forwards its full loader failure — not just the
    // one-line message — so the next tick does not blindly re-author the
    // same broken chain.ts.
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain("Reverted at: afterCommit");
    expect(prompts[1]).toContain("Failing gate: chain-load");
    expect(prompts[1]).toContain(
      "Gate message: chain.ts is broken — commit reverted",
    );
    // The raw esbuild transform failure (chainLoadGate's `details`) is
    // forwarded, bounded but verbatim.
    expect(prompts[1]).toContain("Transform failed");
    expect(prompts[1]).toContain("Unexpected end of file");

    // chain.ts is back at the last-good version after the revert.
    expect(await readFile(join(fx.repo, ".flume", "chain.ts"), "utf8")).toBe(
      goodChain,
    );
  });
});

describe("Dispatcher — ungated chain resolution failure → loud no-work outcome", () => {
  it("tick() with a rejecting chainLoader returns a failed no-work outcome, logs loudly, does not throw", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const errors: string[] = [];
    const rec: Logger = {
      info: () => {},
      warn: () => {},
      error: (l) => errors.push(l),
    };

    const dispatcher = new Dispatcher({
      repoRoot: fx.repo,
      configDir: fx.configDir,
      chainLoader: () => Promise.reject(new Error("simulated broken chain.ts")),
      agent: singleAgent(async () => {}),
      log: rec,
    });

    // No retain-last-good in-process (moot under process-per-tick): a tick
    // whose chain won't resolve does no work and returns a `failed` outcome
    // rather than throwing or hibernating. Recovery is structural — the next
    // tick is a fresh process reading the (gate-restored, or human-fixed)
    // chain.ts.
    const outcome = await dispatcher.tick();

    expect(outcome.failed).toBe(true);
    expect(outcome.hibernated).toBe(false);
    expect(outcome.result).toBeUndefined();
    expect(outcome.phaseName).toBeUndefined();
    expect(errors.some((e) => /chain resolution failed/.test(e))).toBe(true);
    expect(errors.some((e) => /simulated broken chain\.ts/.test(e))).toBe(true);
  });
});

describe("Dispatcher — flumeDir exposed to gates & promptArgs", () => {
  it("threads the resolved flumeDir into GateContext and TickContext (default location)", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let gateFlumeDir: string | undefined;
    let ctxFlumeDir: string | undefined;

    const capturingGate: Gate = {
      name: "capture-flumedir",
      when: "afterCommit",
      run(ctx) {
        gateFlumeDir = ctx.flumeDir;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [capturingGate],
      promptArgs: (ctx) => {
        ctxFlumeDir = ctx.flumeDir;
        return {};
      },
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    // Default flumeDir is <repoRoot>/.flume, and the same resolved value
    // reaches both the prompt-arg builder (pre-agent) and the gate
    // (post-commit).
    expect(ctxFlumeDir).toBe(join(fx.repo, ".flume"));
    expect(gateFlumeDir).toBe(join(fx.repo, ".flume"));
  });

  it("honors a relocated flumeDir option in GateContext", async () => {
    const dock = join(fx.repo, "dock-state");
    new Baton(dock).wake("plan");

    let gateFlumeDir: string | undefined;
    const capturingGate: Gate = {
      name: "capture-flumedir",
      when: "afterCommit",
      run(ctx) {
        gateFlumeDir = ctx.flumeDir;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [capturingGate],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      flumeDir: dock,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    expect(gateFlumeDir).toBe(dock);
  });
});

describe("Dispatcher — GateContext.repoRoot", () => {
  it("singleton tick: afterCommit gate's repoRoot is the worktree root; afterMerge gate's repoRoot is the merge's candidate (spec/worktrees.md 'Singleton runs in a worktree')", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let commitRepoRoot: string | undefined;
    let commitCwd: string | undefined;
    const captureCommit: Gate = {
      name: "capture-commit-reporoot",
      when: "afterCommit",
      run(ctx) {
        commitRepoRoot = ctx.repoRoot;
        commitCwd = ctx.cwd;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    let mergeRepoRoot: string | undefined;
    let mergeCwd: string | undefined;
    const captureMerge: Gate = {
      name: "capture-merge-reporoot",
      when: "afterMerge",
      run(ctx) {
        mergeRepoRoot = ctx.repoRoot;
        mergeCwd = ctx.cwd;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [captureCommit, captureMerge],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive");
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

    // afterCommit runs on the worktree branch, before cherry-pick: its
    // repoRoot is that worktree's root, not the trunk repo.
    expect(commitRepoRoot).toBeDefined();
    expect(commitRepoRoot).toBe(commitCwd);
    expect(commitRepoRoot).not.toBe(fx.repo);
    expect(commitRepoRoot).toContain("plan");

    // afterMerge runs on the merge's candidate, not the primary checkout.
    expect(mergeRepoRoot).toBeDefined();
    expect(mergeRepoRoot).toBe(mergeCwd);
    expect(mergeRepoRoot).not.toBe(fx.repo);
    expect(mergeRepoRoot).toContain("candidate-");
  });

  it("a span's afterMerge gates run in a candidate at the trunk tip, not in the primary checkout", async () => {
    await writePending(fx.repo, [makeEntry("RR-FANOUT", ["src/rr.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let commitRepoRoot: string | undefined;
    let commitCwd: string | undefined;
    const captureCommit: Gate = {
      name: "capture-commit-reporoot",
      when: "afterCommit",
      run(ctx) {
        commitRepoRoot = ctx.repoRoot;
        commitCwd = ctx.cwd;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    let mergeRepoRoot: string | undefined;
    let mergeCwd: string | undefined;
    let mergeBaseTip: string | undefined;
    const captureMerge: Gate = {
      name: "capture-merge-reporoot",
      when: "afterMerge",
      run(ctx) {
        mergeRepoRoot = ctx.repoRoot;
        mergeCwd = ctx.cwd;
        mergeBaseTip = ctx.landedOnSha;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [captureCommit, captureMerge],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "rr-fanout": async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/rr.ts",
          "ok\n",
          "build(RR-FANOUT): ship",
        );
      },
    });

    const trunkBefore = await head(fx.repo);

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["RR-FANOUT"]);

    // afterCommit runs on the worktree branch, before cherry-pick: its
    // repoRoot is that worktree's root, not the trunk repo.
    expect(commitRepoRoot).toBeDefined();
    expect(commitRepoRoot).toBe(commitCwd);
    expect(commitRepoRoot).not.toBe(fx.repo);
    expect(commitRepoRoot).toContain("rr-fanout");

    // The claim: the afterMerge gate judged a tree of its own — a candidate
    // at the tip trunk stood at, which trunk then fast-forwarded to
    // (`spec/worktrees.md`, *Per-entry `afterMerge` revert isolation*) — and
    // `cwd` and `repoRoot` are that one tree (`spec/chain.md`, *What a gate
    // receives*). Not the primary checkout, which is where the span used to
    // be picked and judged.
    expect(mergeRepoRoot).toBeDefined();
    expect(mergeRepoRoot).toBe(mergeCwd);
    expect(mergeRepoRoot).not.toBe(fx.repo);
    expect(mergeRepoRoot).toContain("candidate-");
    // Cut at the tip trunk held before the pick, and gone by now: the carry
    // discards the candidate on every exit, including the one that shipped.
    expect(mergeBaseTip).toBe(trunkBefore);
    expect(existsSync(mergeRepoRoot!)).toBe(false);
  });
});

describe("Dispatcher — the span base is reported: GateContext.baseSha, TickResult.baseSha, ShipContext.baseSha (SPAN-BASE-SHA-ON-GATE-AND-HOOK, spec/chain.md 'What a gate receives')", () => {
  it("fanout: an afterCommit gate and an afterMerge gate on the same span both receive the sha the span branched from", async () => {
    // The field shape this closes: a trunk commit lands *after* the tick
    // branched, and an afterMerge gate reading trunk must not charge the
    // entry with ignoring it. Without `baseSha` the gate has no engine-given
    // number to diff from and rebuilds one from a worktree path convention.
    await writeAndCommit(fx.repo, "notes/claim.md", "old\n", "seed: claim");
    await writePending(fx.repo, [makeEntry("BASE-FANOUT", ["src/base.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const branchedFrom = await head(fx.repo);

    let commitBase: string | undefined;
    const captureCommit: Gate = {
      name: "capture-commit-base",
      when: "afterCommit",
      run(ctx) {
        commitBase = ctx.baseSha;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    let mergeBase: string | undefined;
    let landedAfterBranch: string[] | undefined;
    let claimAtBase: string | undefined;
    const captureMerge: Gate = {
      name: "capture-merge-base",
      when: "afterMerge",
      async run(ctx) {
        mergeBase = ctx.baseSha;
        // The acceptance shape: answer "what landed that this tick could
        // not have seen" from the context alone — no worktree path, no
        // reflog.
        const { stdout } = await exec(
          "git",
          ["log", "--format=%s", `${ctx.baseSha}..HEAD`, "--", "notes/"],
          { cwd: ctx.cwd },
        );
        landedAfterBranch = stdout.trim().split("\n").filter(Boolean);
        const shown = await exec("git", ["show", `${ctx.baseSha}:notes/claim.md`], {
          cwd: ctx.cwd,
        });
        claimAtBase = shown.stdout;
        return { ok: true, message: "captured" };
      },
    };

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [captureCommit, captureMerge],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "base-fanout": async (cwd) => {
        await writeAndCommit(cwd, "src/base.ts", "ok\n", "build(BASE-FANOUT): ship");
        // A concurrent writer moves trunk while this tick is mid-flight —
        // the entry's agent never saw this commit.
        await writeAndCommit(fx.repo, "notes/late.md", "late\n", "docs: late note");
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

    // Non-vacuity: both gates actually ran on a span that actually shipped.
    expect(outcome.result?.shippedTags).toEqual(["BASE-FANOUT"]);
    expect(
      outcome.result?.gateResults.map((g) => g.gate),
    ).toEqual(expect.arrayContaining(["capture-commit-base", "capture-merge-base"]));

    // Both stages see the same number: the tip the worktree branched from.
    expect(commitBase).toBe(branchedFrom);
    expect(mergeBase).toBe(branchedFrom);

    // And it is usable as a range base on trunk: the note that landed after
    // the branch point is named, the one that predates it is not.
    expect(landedAfterBranch).toEqual(["docs: late note"]);
    expect(claimAtBase).toBe("old\n");
  });

  it("singleton: an afterCommit gate and an afterMerge gate on the same span both receive the sha the span branched from", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const branchedFrom = await head(fx.repo);

    let commitBase: string | undefined;
    let mergeBase: string | undefined;
    const captureCommit: Gate = {
      name: "capture-commit-base",
      when: "afterCommit",
      run(ctx) {
        commitBase = ctx.baseSha;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };
    const captureMerge: Gate = {
      name: "capture-merge-base",
      when: "afterMerge",
      run(ctx) {
        mergeBase = ctx.baseSha;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [captureCommit, captureMerge],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive");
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
      outcome.result?.gateResults.map((g) => g.gate),
    ).toEqual(expect.arrayContaining(["capture-commit-base", "capture-merge-base"]));
    // The afterMerge stage reports the span's base, never the pre-cherry-pick
    // trunk tip — here they coincide only because nothing else moved trunk.
    expect(commitBase).toBe(branchedFrom);
    expect(mergeBase).toBe(branchedFrom);
  });

  it("handoff receives baseSha on TickResult under both concurrencies", async () => {
    // Singleton leg.
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const planBranchedFrom = await head(fx.repo);

    let planResult: TickResult | undefined;
    const planPhase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: (r) => {
        planResult = r;
        return [];
      },
    });

    const planDispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [planPhase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/plan-out.ts", "ok\n", "plan: derive");
      }),
      log: silent,
    });
    const planOutcome = await planDispatcher.tick();

    expect(planOutcome.result?.committed).toBe(true);
    expect(planResult).toBeDefined();
    expect(planResult?.baseSha).toBe(planBranchedFrom);

    // Fanout leg, on the tree the singleton leg just moved.
    await writePending(fx.repo, [makeEntry("BASE-HANDOFF", ["src/handoff.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const waveBranchedFrom = await head(fx.repo);

    let waveResult: TickResult | undefined;
    const buildPhase = makePhase({
      name: "build",
      concurrency: "fanout",
      handoff: (r) => {
        waveResult = r;
        return [];
      },
    });

    const buildDispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [buildPhase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "base-handoff": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/handoff.ts",
            "ok\n",
            "build(BASE-HANDOFF): ship",
          );
        },
      }),
      log: silent,
    });
    const waveOutcome = await buildDispatcher.tick();

    expect(waveOutcome.result?.shippedTags).toEqual(["BASE-HANDOFF"]);
    expect(waveResult).toBeDefined();
    expect(waveResult?.baseSha).toBe(waveBranchedFrom);
    // Not the post-tick tip: the wave's own commits are inside the range.
    expect(waveResult?.baseSha).not.toBe(await head(fx.repo));
  });

  it("the shipped hook receives the span base beside the merged sha", async () => {
    await writePending(fx.repo, [makeEntry("BASE-SHIP", ["src/ship.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const branchedFrom = await head(fx.repo);

    let seen: { baseSha: string; mergedSha: string } | undefined;
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      shipped: (ctx) => {
        seen = { baseSha: ctx.baseSha, mergedSha: ctx.mergedSha };
        return [ctx.entry.tag];
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "base-ship": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/ship.ts",
            "ok\n",
            "build(BASE-SHIP): ship",
          );
        },
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.result?.shippedTags).toEqual(["BASE-SHIP"]);
    expect(seen).toBeDefined();
    expect(seen?.baseSha).toBe(branchedFrom);
    expect(seen?.mergedSha).not.toBe(branchedFrom);
    // The pair brackets exactly this entry's span on trunk.
    const { stdout } = await exec(
      "git",
      ["log", "--format=%s", `${seen!.baseSha}..${seen!.mergedSha}`],
      { cwd: fx.repo },
    );
    expect(stdout.trim().split("\n").filter(Boolean)).toEqual([
      "build(BASE-SHIP): ship",
    ]);
  });
});

describe("Dispatcher — GateContext.stateRootRel (GATE-CONTEXT-STATE-ROOT-REL, spec/chain.md 'What a gate receives')", () => {
  it("singleton tick: an afterCommit gate's stateRootRel is flumeDir's offset from repoRoot, with the worktree nested inside flumeDir (the real afterCommit shape)", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let commitStateRootRel: string | undefined;
    let commitRepoRoot: string | undefined;
    const captureCommit: Gate = {
      name: "capture-commit-staterootrel",
      when: "afterCommit",
      run(ctx) {
        commitStateRootRel = ctx.stateRootRel;
        commitRepoRoot = ctx.repoRoot;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    let mergeStateRootRel: string | undefined;
    const captureMerge: Gate = {
      name: "capture-merge-staterootrel",
      when: "afterMerge",
      run(ctx) {
        mergeStateRootRel = ctx.stateRootRel;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [captureCommit, captureMerge],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive");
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

    const flumeDir = join(fx.repo, ".flume");
    const expected = relative(fx.repo, flumeDir);
    // Not the inverted shape a hand-built fixture might assume (flumeDir
    // nested under repoRoot): here the worktree (afterCommit's repoRoot)
    // is nested *inside* flumeDir, and stateRootRel is still flumeDir's
    // own offset from the primary repoRoot, not derived from the worktree.
    expect(commitRepoRoot).toBeDefined();
    expect(commitRepoRoot as string).toContain(flumeDir);
    expect(commitStateRootRel).toBe(expected);
    expect(mergeStateRootRel).toBe(expected);
  });

  it("fanout tick: stateRootRel is undefined when flumeDir is relocated outside repoRoot", async () => {
    const dock = await mkTempDir("flume-dock-staterootrel-");
    try {
      const pendingDir = join(dock, "plan", "pending");
      await mkdir(pendingDir, { recursive: true });
      await writeFile(
        join(pendingDir, entryFileName("SRR-RELOC")),
        JSON.stringify(makeEntry("SRR-RELOC", ["src/srr-reloc.ts"]), null, 2) +
          "\n",
        "utf8",
      );
      new Baton(dock).wake("build");

      let gateRan = false;
      let commitStateRootRel: string | undefined;
      const captureCommit: Gate = {
        name: "capture-commit-staterootrel-reloc",
        when: "afterCommit",
        run(ctx) {
          gateRan = true;
          commitStateRootRel = ctx.stateRootRel;
          return Promise.resolve({ ok: true, message: "captured" });
        },
      };

      const phase = makePhase({
        name: "build",
        concurrency: "fanout",
        gates: [captureCommit],
      });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      const agent = fanoutAgent({
        "srr-reloc": (cwd) =>
          writeAndCommit(
            cwd,
            "src/srr-reloc.ts",
            "reloc\n",
            "build(SRR-RELOC): ship",
          ),
      });

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: dock,
        agent,
        log: silent,
      });

      const outcome = await dispatcher.tick();
      expect(outcome.result?.shippedTags).toEqual(["SRR-RELOC"]);
      // The gate ran — its captured value is explicitly `undefined`, not
      // merely never invoked.
      expect(gateRan).toBe(true);
      expect(commitStateRootRel).toBeUndefined();
    } finally {
      await rm(dock, { recursive: true, force: true });
    }
  });
});

describe("Dispatcher — TickContext.stateRootRel (TICKCONTEXT-STATE-ROOT-REL, spec/chain.md 'What a hook receives')", () => {
  it("a dispatcher-built TickContext carries the state root's path relative to the repo root, on the singleton consult and on a fanout entry's tick alike", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const expected = relative(fx.repo, flumeDir);
    // Non-vacuity: the offset under test is a real path segment, not the
    // empty string a state root sitting at the repo root would produce.
    expect(expected.length).toBeGreaterThan(0);

    // --- singleton: the decline consult and promptArgs read one object.
    await writePending(fx.repo, [makeEntry("TCSRR", ["src/tcsrr.ts"])]);
    new Baton(flumeDir).wake("plan");

    let planShouldRun: TickContext | undefined;
    let planPromptArgs: TickContext | undefined;
    const plan = makePhase({
      name: "plan",
      concurrency: "singleton",
      shouldRun: (ctx) => {
        planShouldRun = ctx;
        return true;
      },
      promptArgs: (ctx) => {
        planPromptArgs = ctx;
        return {};
      },
    });

    await new Dispatcher({
      chainLoader: staticLoader({ phases: [plan], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/out.ts", "x\n", "plan: derive");
      }),
      log: silent,
    }).tick();

    expect(planShouldRun?.stateRootRel).toBe(expected);
    expect(planPromptArgs?.stateRootRel).toBe(expected);

    // --- fanout: the entry's own context, whose `cwd` is the worktree and
    // whose `flumeDir` is not an ancestor of it — the shape in which no hook
    // could derive this offset for itself.
    new Baton(flumeDir).wake("build");

    let buildCtx: TickContext | undefined;
    const build = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      promptArgs: (ctx) => {
        buildCtx = ctx;
        return {};
      },
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [build], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        tcsrr: (cwd) =>
          writeAndCommit(cwd, "src/tcsrr.ts", "y\n", "build(TCSRR): ship"),
      }),
      log: silent,
    }).tick();

    expect(outcome.result?.shippedTags).toEqual(["TCSRR"]);
    expect(buildCtx?.stateRootRel).toBe(expected);
    // The premise the field exists for: the worktree is not under the state
    // root's parent in a way a hook could invert, and `flumeDir` is absolute.
    expect(buildCtx?.cwd).not.toBe(fx.repo);
    expect(buildCtx?.flumeDir).toBe(flumeDir);
  });

  it("fanout: TickContext.stateRootRel is undefined when flumeDir is relocated outside repoRoot", async () => {
    const dock = await mkTempDir("flume-dock-tcsrr-");
    try {
      const pendingDir = join(dock, "plan", "pending");
      await mkdir(pendingDir, { recursive: true });
      await writeFile(
        join(pendingDir, entryFileName("TCSRR-RELOC")),
        JSON.stringify(makeEntry("TCSRR-RELOC", ["src/tcsrr-reloc.ts"]), null, 2) +
          "\n",
        "utf8",
      );
      new Baton(dock).wake("build");

      let seen: TickContext | undefined;
      const build = makePhase({
        name: "build",
        concurrency: "fanout",
        writablePaths: ["src/**"],
        promptArgs: (ctx) => {
          seen = ctx;
          return {};
        },
      });

      const outcome = await new Dispatcher({
        chainLoader: staticLoader({ phases: [build], humanOnly: [] }),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: dock,
        agent: fanoutAgent({
          "tcsrr-reloc": (cwd) =>
            writeAndCommit(
              cwd,
              "src/tcsrr-reloc.ts",
              "z\n",
              "build(TCSRR-RELOC): ship",
            ),
        }),
        log: silent,
      }).tick();

      expect(outcome.result?.shippedTags).toEqual(["TCSRR-RELOC"]);
      // The hook ran, so the value below is a reported absence and not a
      // context that was never built.
      expect(seen).toBeDefined();
      expect("stateRootRel" in seen!).toBe(true);
      expect(seen!.stateRootRel).toBeUndefined();
    } finally {
      await rm(dock, { recursive: true, force: true });
    }
  });
});

describe("Dispatcher — GateContext.configDir rebase (GATECTX-CONFIGDIR-ESCAPE)", () => {
  /**
   * Drive one singleton tick whose afterCommit gate captures `ctx.configDir`,
   * `ctx.repoRoot` (the worktree the gate ran in), and — from inside the
   * gate, while that worktree still exists — whether the config dir it was
   * handed actually resolves onto the prompt file. `configDir` varies per
   * case; everything else is the shared shape.
   */
  async function captureAfterCommitConfigDir(configDir: string): Promise<{
    configDir: string;
    worktree: string;
    promptResolves: boolean;
  }> {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let gateRan = false;
    let seenConfigDir: string | undefined;
    let seenWorktree: string | undefined;
    let promptResolves = false;
    const capture: Gate = {
      name: "capture-commit-configdir",
      when: "afterCommit",
      run(ctx) {
        gateRan = true;
        seenConfigDir = ctx.configDir;
        seenWorktree = ctx.repoRoot;
        // Evaluated here, not after the tick: a singleton worktree is torn
        // down before `tick()` returns.
        promptResolves = existsSync(join(ctx.configDir, "prompt.md"));
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [capture],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.result?.committed).toBe(true);
    // Non-vacuity: the captured values come from a gate that actually ran,
    // not from a never-invoked `undefined`.
    expect(gateRan).toBe(true);
    expect(seenConfigDir).toBeDefined();
    expect(seenWorktree).toBeDefined();
    // The gate really did run somewhere other than the primary checkout —
    // otherwise the rebase under test would be a no-op either way.
    expect(seenWorktree).not.toBe(fx.repo);
    return {
      configDir: seenConfigDir as string,
      worktree: seenWorktree as string,
      promptResolves,
    };
  }

  /** Track a config dir at `rel` so the worktree checkout carries its mirror. */
  async function commitConfigDir(rel: string): Promise<string> {
    const dir = join(fx.repo, rel);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "prompt.md"), "dummy prompt\n", "utf8");
    await exec("git", ["add", "--", rel], { cwd: fx.repo });
    await exec("git", ["commit", "-q", "-m", `add ${rel}`], { cwd: fx.repo });
    return dir;
  }

  it("passes a configDir relocated outside the repo through verbatim — no worktree mirror exists to rebase onto", async () => {
    // `fx.configDir` is its own tmpdir, a sibling of the repo: `relative()`
    // from repoRoot climbs out via `..`, so a bare join yields
    // `<worktree>/../../flume-dispatcher-cfg-XXXX`, which from a worktree
    // nested two levels deep under `.flume/worktrees/` normalizes onto a
    // path that holds nothing.
    const seen = await captureAfterCommitConfigDir(fx.configDir);

    expect(seen.configDir).toBe(fx.configDir);
    // The verbatim path is the real config dir, prompt file and all — the
    // property the rebased one loses.
    expect(seen.promptResolves).toBe(true);
  });

  it("rebases the default in-repo configDir onto the worktree", async () => {
    const cfg = await commitConfigDir(".flume");

    const seen = await captureAfterCommitConfigDir(cfg);

    expect(seen.configDir).toBe(join(seen.worktree, ".flume"));
    expect(seen.configDir).not.toBe(cfg);
    expect(seen.promptResolves).toBe(true);
  });

  it("rebases a configDir relocated within the repo onto the worktree, at its own offset", async () => {
    const cfg = await commitConfigDir("cfg");

    const seen = await captureAfterCommitConfigDir(cfg);

    expect(seen.configDir).toBe(join(seen.worktree, "cfg"));
    expect(seen.configDir).not.toBe(cfg);
    expect(seen.promptResolves).toBe(true);
  });
});

describe("Dispatcher — GateContext.touchedPaths (GATECONTEXT-TOUCHED-PATHS-DEDUP)", () => {
  it("singleton tick: every afterCommit gate receives the identical touchedPaths array for the commit", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let firstTouched: readonly string[] | undefined;
    let secondTouched: readonly string[] | undefined;
    const gateA: Gate = {
      name: "capture-touched-a",
      when: "afterCommit",
      run(ctx) {
        firstTouched = ctx.touchedPaths;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };
    const gateB: Gate = {
      name: "capture-touched-b",
      when: "afterCommit",
      run(ctx) {
        secondTouched = ctx.touchedPaths;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [gateA, gateB],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    await dispatcher.tick();

    expect(firstTouched).toEqual(["src/out.ts"]);
    // Same array instance reaches both gates — computed once before the
    // loop, not re-derived (shelled out to git) per gate.
    expect(secondTouched).toBe(firstTouched);
  });

  it("fanout tick: afterCommit and afterMerge gates both see the commit's touched paths, each loop's own shared computation", async () => {
    await writePending(fx.repo, [makeEntry("TP-FANOUT", ["src/tp.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let commitTouched: readonly string[] | undefined;
    const captureCommit: Gate = {
      name: "capture-commit-touched",
      when: "afterCommit",
      run(ctx) {
        commitTouched = ctx.touchedPaths;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    let mergeTouched: readonly string[] | undefined;
    const captureMerge: Gate = {
      name: "capture-merge-touched",
      when: "afterMerge",
      run(ctx) {
        mergeTouched = ctx.touchedPaths;
        return Promise.resolve({ ok: true, message: "captured" });
      },
    };

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [captureCommit, captureMerge],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "tp-fanout": async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/tp.ts",
          "ok\n",
          "build(TP-FANOUT): ship",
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

    expect(outcome.result?.shippedTags).toEqual(["TP-FANOUT"]);
    expect(commitTouched).toEqual(["src/tp.ts"]);
    expect(mergeTouched).toEqual(["src/tp.ts"]);
  });
});

describe("Dispatcher — Chain.friction load-time validation", () => {
  it("rejects an absolute-path friction declaration with a usage-shaped error", async () => {
    const cfg = await mkTempDir("flume-cfg-friction-abs-");
    try {
      const abs = resolve(tmpdir(), "flume-friction-abs-target");
      await writeMinimalChain(cfg, { friction: abs });

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /friction .* as an absolute path/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  // The chain is a plugin, not a consumer.
  //
  // The assertion is **identity** (`toBe`), and that is the whole point: a
  // chain that resolved its own second copy of the engine would hand back
  // objects structurally identical to these, so a deep-equal check would
  // pass under exactly the condition this section exists to prevent. Only
  // reference equality distinguishes "the engine handed me its gate" from
  // "I resolved a gate that looks like it".
  it("hands the chain factory the identity-same engine objects the dispatcher holds", async () => {
    const cfg = await mkTempDir("flume-cfg-api-identity-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      // The factory stashes what it was handed on the returned chain, so the
      // test can compare against the engine's own exports.
      await writeFile(
        join(cfg, "chain.ts"),
        `export default (api) => ({ chain: { phases: [{ name: "build", ` +
          `description: "", promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [api.tscGate], handoff: () => [] }], ` +
          `humanOnly: [] } });\n`,
        "utf8",
      );

      const mod = await loadChainModule(chainPaths(cfg));

      const gate = mod.chain.phases[0]!.gates[0];
      expect(gate).toBeDefined();
      expect(gate).toBe(realTscGate);
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  // The error classes a chain branches on with
  // `instanceof` must ride the api parameter too, or a chain catching one
  // has no way to identify it without a value import of its own. The
  // factory stashes each into the phase's gates[] (a real ChainModule
  // field that survives `loadChainModule`'s return, unlike an ad hoc key)
  // so the test can compare against the engine's own exports by reference.
  it("hands the chain factory the identity-same error classes the engine throws", async () => {
    const cfg = await mkTempDir("flume-cfg-api-errors-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default (api) => ({ chain: { phases: [{ name: "build", ` +
          `description: "", promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [api.CjsContextLoadError, ` +
          `api.PendingParseFailure, api.InlineExecRenderError, ` +
          `api.TipClaimHeldError, api.RenderRefusal, ` +
          `api.MissingPlaceholderRenderError], handoff: () => [] }], ` +
          `humanOnly: [] } });\n`,
        "utf8",
      );

      const mod = await loadChainModule(chainPaths(cfg));

      const gates = mod.chain.phases[0]!.gates;
      expect(gates[0]).toBe(CjsContextLoadError);
      expect(gates[1]).toBe(realPendingParseFailure);
      expect(gates[2]).toBe(realInlineExecRenderError);
      expect(gates[3]).toBe(git.TipClaimHeldError);
      expect(gates[4]).toBe(realRenderRefusal);
      expect(gates[5]).toBe(realMissingPlaceholderRenderError);
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  /**
   * What the two render-refusal probes below attempt: a render the engine
   * refuses at stage 1, with two keys unsupplied so the refusal carries a set
   * rather than a single name. One spelling, passed in, so the probe helper
   * is generic over what the chain reaches for rather than over one call
   * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
   */
  const RENDER_ATTEMPT =
    `      await api.renderPrompt({ phase, template: ` +
    `"a {{NEVER_SUPPLIED}} b {{ALSO_ABSENT}}", cwd: ".", ` +
    `flumeDir: "/tmp/flume", args: {} });\n`;

  /**
   * A config directory nothing creates, so `readPhaseTemplate` beneath it
   * raises rather than returning bytes. Relative rather than absolute, so the
   * refusal carries a `resolvedPath` distinct from the address the chain
   * declared and this case can read both.
   */
  const ABSENT_CONFIG_DIR = join(
    tmpdir(),
    `flume-absent-config-${process.pid}`,
  );

  /** The load of a prompt file that is not there, through the same api. */
  const ABSENT_TEMPLATE_ATTEMPT =
    `      await api.readPhaseTemplate(` +
    `${JSON.stringify(ABSENT_CONFIG_DIR)}, "build.md");\n`;

  // The roster above pins identity; these two pin the use it exists for.
  // The refusal is thrown by the engine's own `renderPrompt` — the api's,
  // reached through the api — and decoded by the chain, so neither side is
  // the tester's hand (`.claude/rules/engineering.md`, *A seam gate reads
  // what the real writer wrote*). The factory stashes a probe into the
  // phase's `gates[]`, the one real `ChainModule` field that survives
  // `loadChainModule`'s return.
  async function runChainProbe<T>(
    prefix: string,
    attempt: string,
    body: string,
  ): Promise<T> {
    const cfg = await mkTempDir(prefix);
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default (api) => {\n` +
          `  const phase = { name: "build", description: "", ` +
          `promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [], handoff: () => [] };\n` +
          `  phase.gates = [async () => {\n` +
          `    try {\n` +
          attempt +
          `      return { threw: false };\n` +
          `    } catch (err) {\n` +
          body +
          `    }\n` +
          `  }];\n` +
          `  return { chain: { phases: [phase], humanOnly: [] } };\n` +
          `};\n`,
        "utf8",
      );

      const mod = await loadChainModule(chainPaths(cfg));
      const probe = mod.chain.phases[0]!.gates[0] as unknown as () =>
        Promise<T>;
      return await probe();
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  }

  it("a chain branches on the render-refusal base through the api it was handed", async () => {
    const seen = await runChainProbe<{
      threw: boolean;
      isRefusal?: boolean;
      isInlineExec?: boolean;
      signature?: string;
    }>(
      "flume-cfg-api-render-refusal-",
      RENDER_ATTEMPT,
      // The base alone: the chain names no stage, and classifies the leaf
      // stage 1 threw without knowing stage 1 exists.
      `      return { threw: true, isRefusal: err instanceof api.RenderRefusal, ` +
        `isInlineExec: err instanceof api.InlineExecRenderError, ` +
        `signature: err.signature };
`,
    );

    expect(seen.threw).toBe(true);
    expect(seen.isRefusal).toBe(true);
    // Classified by the base, not by the one stage the chain could have
    // enumerated — the leaf is a different class and still answers.
    expect(seen.isInlineExec).toBe(false);
    expect(seen.signature).toBe("missing args: ALSO_ABSENT, NEVER_SUPPLIED");
  });

  it("a chain reads a missing-placeholder refusal's keys through the api it was handed", async () => {
    const seen = await runChainProbe<{
      threw: boolean;
      isMissing?: boolean;
      missing?: string[];
    }>(
      "flume-cfg-api-missing-placeholder-",
      RENDER_ATTEMPT,
      `      return { threw: true, ` +
        `isMissing: err instanceof api.MissingPlaceholderRenderError, ` +
        `missing: err instanceof api.MissingPlaceholderRenderError ? ` +
        `[...err.missing] : null };
`,
    );

    expect(seen.threw).toBe(true);
    expect(seen.isMissing).toBe(true);
    // Every unresolved key, sorted — the set the engine computed, not the
    // first one it hit and not a re-scan of the template by the chain.
    expect(seen.missing).toEqual(["ALSO_ABSENT", "NEVER_SUPPLIED"]);
  });

  /**
   * The third use, on the other half of the prompt seam: `readPhaseTemplate`
   * is public on the api, and the one wall it raises was a class on no
   * exported surface — so a chain loading a template of its own could
   * classify the refusal only by matching its message
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*). The load is the engine's own, reached through the
   * api, and decoded by the chain, so neither side is the tester's hand.
   */
  it("the chain factory is handed the class a prompt file that would not read is raised as", async () => {
    // Non-vacuity: the address really is unreadable, so the attempt below
    // reaches the catch rather than returning bytes.
    expect(existsSync(ABSENT_CONFIG_DIR)).toBe(false);

    const seen = await runChainProbe<{
      threw: boolean;
      isUnreadable?: boolean;
      isRefusal?: boolean;
      promptPath?: string;
      resolvedPath?: string;
    }>(
      "flume-cfg-api-prompt-unreadable-",
      ABSENT_TEMPLATE_ATTEMPT,
      `      return { threw: true, ` +
        `isUnreadable: err instanceof api.PromptTemplateUnreadableError, ` +
        `isRefusal: err instanceof api.RenderRefusal, ` +
        `promptPath: err.promptPath, resolvedPath: err.resolvedPath };
`,
    );

    expect(seen.threw).toBe(true);
    expect(seen.isUnreadable).toBe(true);
    // Not a render refusal, and that is the reason this class has to be
    // handed out separately: a chain branching on the base alone sees a
    // template that never arrived go past it.
    expect(seen.isRefusal).toBe(false);
    // Both halves of the address, as the engine computed them — the chain
    // reports the file rather than resolving the address a second way.
    expect(seen.promptPath).toBe("build.md");
    expect(seen.resolvedPath).toBe(join(ABSENT_CONFIG_DIR, "build.md"));
  });

  // Every engine value a chain composes with rides the api param;
  // `readTickVerdicts` is the one that claim doesn't name explicitly but the
  // same rule covers (FLUMEAPI-READTICKVERDICTS-MISSING).
  it("hands the chain factory the identity-same readTickVerdicts the engine exports", async () => {
    const cfg = await mkTempDir("flume-cfg-api-readtickverdicts-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default (api) => ({ chain: { phases: [{ name: "build", ` +
          `description: "", promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [api.readTickVerdicts], ` +
          `handoff: () => [] }], humanOnly: [] } });\n`,
        "utf8",
      );

      const mod = await loadChainModule(chainPaths(cfg));

      const gates = mod.chain.phases[0]!.gates;
      expect(gates[0]).toBe(readTickVerdicts);
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("refuses a default export that is not a function, naming the migration", async () => {
    const cfg = await mkTempDir("flume-cfg-nonfactory-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      // The pre-0.11 shape: a Chain object rather than a factory.
      await writeFile(
        join(cfg, "chain.ts"),
        `export default { phases: [{ name: "build", description: "", ` +
          `promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
          `humanOnly: [] };\n`,
        "utf8",
      );

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /must default-export a chain factory/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("rejects a friction declaration that resolves outside the state root", async () => {
    const cfg = await mkTempDir("flume-cfg-friction-escape-");
    try {
      await writeMinimalChain(cfg, { friction: "../escaped-friction" });

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /friction .* resolves outside the state root/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("accepts a valid state-root-relative friction declaration", async () => {
    const cfg = await mkTempDir("flume-cfg-friction-valid-");
    try {
      await writeMinimalChain(cfg, { friction: "friction" });

      const mod = await loadChainModule(chainPaths(cfg));

      expect(mod.chain.friction).toBe("friction");
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("treats an undeclared friction field as a strict no-op — chain loads unaffected", async () => {
    const cfg = await mkTempDir("flume-cfg-friction-undeclared-");
    try {
      await writeMinimalChain(cfg);

      const mod = await loadChainModule(chainPaths(cfg));

      expect(mod.chain.friction).toBeUndefined();
      expect(mod.chain.phases).toHaveLength(1);
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });
});

/**
 * `Chain.pendingDir` is the second consumer of `assertStateRootRelative`
 * (`src/paths.ts`), and the refusal it buys is the queue's containment: a
 * declaration that escapes puts the file every engine read resolves —
 * fanout selection, the wave-end rewrite, `flume status`, `pendingGate` —
 * outside the state root the tick owns. Both legs are pinned here, mirroring
 * the `Chain.friction` block above, so dropping either side of the shared
 * check goes red rather than silently widening where the queue may live
 * (`.claude/rules/engineering.md`, "Loud or nothing").
 */
describe("Dispatcher — Chain.pendingDir load-time validation (spec/pending.md 'The pending queue')", () => {
  it("the chain load refuses a pendingDir declared as an absolute path", async () => {
    const cfg = await mkTempDir("flume-cfg-pendingpath-abs-");
    try {
      const abs = resolve(tmpdir(), "flume-pendingpath-abs-target", "pending.json");
      await writeMinimalChain(cfg, { pendingDir: abs });

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /pendingDir .* as an absolute path/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("the chain load refuses a pendingDir that resolves outside the state root", async () => {
    const cfg = await mkTempDir("flume-cfg-pendingpath-escape-");
    try {
      await writeMinimalChain(cfg, {
        pendingDir: "../escaped/pending",
      });

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /pendingDir .* resolves outside the state root/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });
});

/**
 * `supervisorPolicy.maxTicks` is how many `flume tick` children the loop
 * supervisor holds at once (`src/Phase.ts`), and the one value in that block
 * whose out-of-range setting is a run that cannot happen: a supervisor that
 * may hold no child starts none, and the flags left standing would come back
 * as an orphaned baton rather than as the declaration that caused it. Refused
 * at the load, where the declaration is (`.claude/rules/engineering.md`,
 * *Loud or nothing*).
 */
describe("Dispatcher — Chain.supervisorPolicy.maxTicks load-time validation (spec/chain.md 'Supervisor policy is a chain-overridable default')", () => {
  const chainDeclaring = (maxTicks: string): string =>
    `export default () => ({ chain: { phases: [{ name: "build", ` +
    `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
    `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
    `humanOnly: [], supervisorPolicy: { maxTicks: ${maxTicks} } } });\n`;

  async function chainDir(slug: string, maxTicks: string): Promise<string> {
    const cfg = await mkTempDir(`flume-cfg-maxticks-${slug}-`);
    await mkdir(cfg, { recursive: true });
    await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
    await writeFile(join(cfg, "chain.ts"), chainDeclaring(maxTicks), "utf8");
    return cfg;
  }

  for (const [slug, declared] of [
    ["zero", "0"],
    ["negative", "-1"],
    ["fractional", "1.5"],
  ] as const) {
    it(`the chain load refuses supervisorPolicy.maxTicks declared as ${declared}`, async () => {
      const cfg = await chainDir(slug, declared);
      try {
        await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
          /supervisorPolicy\.maxTicks.*must be a positive integer/s,
        );
      } finally {
        await rm(cfg, { recursive: true, force: true });
      }
    });
  }

  it("the chain load accepts a positive integer, and an undeclared maxTicks, alike", async () => {
    const declared = await chainDir("two", "2");
    const undeclaredCfg = await mkTempDir("flume-cfg-maxticks-undeclared-");
    try {
      await writeMinimalChain(undeclaredCfg);

      expect(
        (await loadChainModule(chainPaths(declared))).chain.supervisorPolicy
          ?.maxTicks,
      ).toBe(2);
      // Undeclared stays undeclared: the engine reads an omitted field as
      // "use my default", and a value substituted here would be a second
      // home for it (`.claude/rules/engineering.md`, *Derived state is
      // computed, never restated beside its source*).
      expect(
        (await loadChainModule(chainPaths(undeclaredCfg))).chain
          .supervisorPolicy?.maxTicks,
      ).toBeUndefined();
    } finally {
      await rm(declared, { recursive: true, force: true });
      await rm(undeclaredCfg, { recursive: true, force: true });
    }
  });
});

/**
 * `Chain.worktreesBase` is the one declaration whose check is also its answer:
 * a chain declares how to *compute* a base, so running the function is both
 * the refusal and the string every reader takes the base from
 * (spec/worktrees.md, *Placement — the worktree base*). Pinned at the load
 * because the load is where `chainLoadGate` validates — a commit rewriting
 * `chain.ts` to answer a path no tick can mount reds its own gate here,
 * instead of clearing it and killing the next tick on a base nothing could
 * resolve (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
describe("Dispatcher — Chain.worktreesBase load-time evaluation (spec/worktrees.md 'Placement — the worktree base')", () => {
  async function chainDeclaring(slug: string, body: string): Promise<string> {
    const cfg = await mkTempDir(`flume-cfg-wtbase-${slug}-`);
    await mkdir(cfg, { recursive: true });
    await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
    await writeFile(
      join(cfg, "chain.ts"),
      `import { join } from "node:path";\n` +
        `export default () => ({ chain: { phases: [{ name: "build", ` +
        `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
        `writablePaths: ["**"], gates: [], handoff: () => [] }], ` +
        `humanOnly: [], worktreesBase: ${body} } });\n`,
      "utf8",
    );
    return cfg;
  }

  it("the chain load refuses a worktreesBase that answers a relative path", async () => {
    // Nothing resolves a relative base: a tick runs at the repo root and a
    // gate inside a worktree, so the same value names two places.
    const cfg = await chainDeclaring("relative", `() => "relative/not/absolute"`);
    try {
      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /worktreesBase\(paths\) returned the relative path 'relative\/not\/absolute'/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("the chain load refuses a worktreesBase that answers an empty string", async () => {
    // Empty is not "declared nothing": `resolve("")` is the cwd, and a base
    // there scatters worktrees across the checkout (`worktreesBase`,
    // `src/paths.ts`).
    const cfg = await chainDeclaring("empty", `() => ""`);
    try {
      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /worktreesBase\(paths\) returned ""[\s\S]*non-empty absolute directory path/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("the chain load carries the evaluated base, and leaves an undeclared one undefined", async () => {
    // The accepting leg of the two refusals above, and the one that pins what
    // they buy: the load runs the declaration against the roots it hands the
    // factory and reports the answer, so every reader takes the base off the
    // loaded module rather than running chain code again.
    const declared = await chainDeclaring(
      "carried",
      `(paths) => join(paths.flumeDir, "declared-worktrees")`,
    );
    const undeclaredCfg = await mkTempDir("flume-cfg-wtbase-undeclared-");
    try {
      await writeMinimalChain(undeclaredCfg);

      expect((await loadChainModule(chainPaths(declared))).worktreesBase).toBe(
        join(declared, "declared-worktrees"),
      );
      // Undeclared stays undeclared: the engine's own `<flumeDir>/worktrees`
      // default lives at the one resolution (`worktreesBase`, `src/paths.ts`),
      // and a value substituted here would be a second home for it.
      expect(
        (await loadChainModule(chainPaths(undeclaredCfg))).worktreesBase,
      ).toBeUndefined();
    } finally {
      await rm(declared, { recursive: true, force: true });
      await rm(undeclaredCfg, { recursive: true, force: true });
    }
  });
});

describe("Dispatcher — dead declaration refused at load (DEADDECL-LOAD-REFUSAL)", () => {
  it("refuses entryChannelPaths declared without scopeWritesToEntry: true, naming the field", async () => {
    const cfg = await mkTempDir("flume-cfg-deaddecl-channel-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "build", ` +
          `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
          `writablePaths: ["**"], entryChannelPaths: [".flume/plan/open-questions.md"], ` +
          `gates: [], handoff: () => [] }], humanOnly: [] } });\n`,
        "utf8",
      );

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /'build'.*entryChannelPaths.*scopeWritesToEntry/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("refuses shouldRefill declared on a singleton phase, naming the field", async () => {
    // Only a wave refills (spec/worktrees.md, *A refill asks the chain*), so
    // on a singleton the predicate is never asked — config the engine will
    // never consult, refused at the load rather than loaded silently.
    const cfg = await mkTempDir("flume-cfg-deaddecl-refill-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "plan", ` +
          `description: "", promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [], shouldRefill: () => true, ` +
          `handoff: () => [] }], humanOnly: [] } });\n`,
        "utf8",
      );

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /'plan'.*shouldRefill.*singleton/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("loads shouldRefill on a fanout phase, which is where a refill read asks it", async () => {
    const cfg = await mkTempDir("flume-cfg-deaddecl-refill-live-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "build", ` +
          `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
          `writablePaths: ["**"], gates: [], shouldRefill: () => false, ` +
          `handoff: () => [] }], humanOnly: [] } });\n`,
        "utf8",
      );

      const mod = await loadChainModule(chainPaths(cfg));

      expect(mod.chain.phases[0]!.shouldRefill).toBeTypeOf("function");
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("a singleton phase declaring shipped is refused at load, naming the field", async () => {
    // `shipped` is read at the fanout merge stage (`src/waveMerge.ts`), which
    // classifies an assigned entry's tags; a singleton tick is assigned none,
    // so the predicate is never asked — the same deadness `shouldRefill`
    // above is refused for, at the same door.
    const cfg = await mkTempDir("flume-cfg-deaddecl-shipped-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "plan", ` +
          `description: "", promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [], shipped: () => [], ` +
          `handoff: () => [] }], humanOnly: [] } });\n`,
        "utf8",
      );

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /'plan'.*shipped.*singleton/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("a singleton phase declaring scopeWritesToEntry is refused at load, naming the field", async () => {
    // `entryWriteScope` (`src/paths.ts`) answers `undefined` before it reads
    // the flag when no entry is assigned, which is every singleton tick — so
    // presence is what's dead here, whatever the value. Declared `true`, so
    // the case cannot be read as a refusal of the default.
    const cfg = await mkTempDir("flume-cfg-deaddecl-scopewrites-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "plan", ` +
          `description: "", promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [], scopeWritesToEntry: true, ` +
          `handoff: () => [] }], humanOnly: [] } });\n`,
        "utf8",
      );

      await expect(loadChainModule(chainPaths(cfg))).rejects.toThrow(
        /'plan'.*scopeWritesToEntry.*singleton/,
      );
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("a fanout phase declaring shipped and scopeWritesToEntry loads, which is where both are consulted", async () => {
    const cfg = await mkTempDir("flume-cfg-deaddecl-fanout-live-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "build", ` +
          `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
          `writablePaths: ["**"], gates: [], scopeWritesToEntry: true, ` +
          `shipped: (ctx) => [ctx.entry.tag], handoff: () => [] }], ` +
          `humanOnly: [] } });\n`,
        "utf8",
      );

      const mod = await loadChainModule(chainPaths(cfg));

      expect(mod.chain.phases[0]!.scopeWritesToEntry).toBe(true);
      expect(mod.chain.phases[0]!.shipped).toBeTypeOf("function");
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("loads an afterMerge gate on a concurrency: singleton phase — no longer a dead declaration (spec/worktrees.md 'Singleton runs in a worktree')", async () => {
    const cfg = await mkTempDir("flume-cfg-deaddecl-aftermerge-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "plan", ` +
          `description: "", promptPath: "prompt.md", concurrency: "singleton", ` +
          `writablePaths: ["**"], gates: [{ name: "live-merge-gate", ` +
          `when: "afterMerge", run: async () => ({ ok: true, message: "x" }) }], ` +
          `handoff: () => [] }], humanOnly: [] } });\n`,
        "utf8",
      );

      const mod = await loadChainModule(chainPaths(cfg));

      expect(mod.chain.phases).toHaveLength(1);
      expect(mod.chain.phases[0]!.gates[0]!.when).toBe("afterMerge");
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("still loads the two live shapes: entryChannelPaths on a scoped phase, and an afterMerge gate on a fanout phase", async () => {
    const cfg = await mkTempDir("flume-cfg-deaddecl-live-");
    try {
      await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [` +
          `{ name: "build", description: "", promptPath: "prompt.md", ` +
          `concurrency: "fanout", writablePaths: ["**"], entryChannelPaths: [], ` +
          `scopeWritesToEntry: true, gates: [{ name: "live-merge-gate", ` +
          `when: "afterMerge", run: async () => ({ ok: true, message: "x" }) }], ` +
          `handoff: () => [] }` +
          `], humanOnly: [] } });\n`,
        "utf8",
      );

      const mod = await loadChainModule(chainPaths(cfg));

      expect(mod.chain.phases).toHaveLength(1);
      expect(mod.chain.phases[0]!.entryChannelPaths).toEqual([]);
      expect(mod.chain.phases[0]!.gates[0]!.when).toBe("afterMerge");
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });
});

/**
 * A CJS-context host (package.json lacking `"type": "module"`)
 * must refuse chain load with a usage-shaped `CjsContextLoadError`, not
 * relay tsx's raw loader stack. A case per signature
 * `isCjsContextLoadFailure` (`src/chainLoad.ts`) names, real where this
 * installed tsx (4.21.0) produces the shape and injected through the
 * `tsx/esm/api` partial mock declared at the top of this file where it
 * does not:
 *
 * - Real: tsx 4.21's CJS-fallback parse failure ("Cannot use import
 *   statement outside a module").
 * - Real: a top-level await, one case per position the platform-facts
 *   section names (`.claude/rules/platform-facts.md`, *tsx decides a
 *   module's interop shape from the nearest `package.json` `type`*), because
 *   the two positions are refused by different machinery — the entry's await
 *   by esbuild's transform, which compiles a CJS context under the `cjs`
 *   output format and cannot carry one, and a dependency's by the CJS loader
 *   that requires it (`ERR_REQUIRE_ASYNC_MODULE`). A third case applies the
 *   fix the refusal names to the second graph, so neither rests on a fixture
 *   that was simply broken.
 * - Injected: tsx 4.23's `ERR_MODULE_NOT_FOUND` against a path carrying its
 *   `?namespace=` query, in either spelling — a win32 consumer reported the
 *   literal one, node percent-encodes it where the specifier round-tripped
 *   through a URL — so each spelling gets its own case.
 *
 * Two closing cases prove the detector isn't trigger-happy: a genuinely
 * missing dependency (plain `ERR_MODULE_NOT_FOUND`, no namespace artifact),
 * and a transform that failed on a syntax error rather than on the output
 * format — each must surface unshadowed.
 */
describe("Dispatcher — CJS-context host chain-load refusal", () => {
  async function writeCfg(cfg: string, chainSrc: string): Promise<void> {
    await writeFile(join(cfg, "chain.ts"), chainSrc, "utf8");
  }

  // The nearest package.json above the chain is what decides the context
  // (`.claude/rules/platform-facts.md`, *tsx decides a module's interop
  // shape from the nearest `package.json` `type`*), and the temp dirs these
  // cases run in have none above them, so each writes its own. An omitted
  // `type` is a CJS context exactly as `"commonjs"` is; which spelling a
  // case uses is not decorative, because the two reach different arms —
  // under `"commonjs"` the entry's own import statement is refused before
  // any dependency is transformed, so the dependency-position await is only
  // observable under the omission.
  async function writeHost(
    cfg: string,
    name: string,
    type?: "commonjs" | "module",
  ): Promise<void> {
    await writeFile(
      join(cfg, "package.json"),
      JSON.stringify(type === undefined ? { name } : { name, type }),
      "utf8",
    );
  }

  // The graph both await cases build: a chain whose factory returns a
  // loadable chain, so nothing downstream of the loader is what refuses.
  const AWAITED_MODULE = `export const awaited = await Promise.resolve(1);\n`;
  const CHAIN_OVER_AWAITED_MODULE =
    `import { awaited } from "./awaited.ts";\n` +
    `export default () => ({ chain: { phases: [], humanOnly: [], awaited } });\n`;

  it("a CJS-context host whose chain carries a top-level await throws CjsContextLoadError naming the fix", async () => {
    const cfg = await mkTempDir("flume-cfg-cjs-tla-entry-");
    try {
      await writeHost(cfg, "cjs-host-tla-entry", "commonjs");
      await writeCfg(
        cfg,
        `const awaited = await Promise.resolve(1);\n` +
          `export default () => ({ chain: { phases: [], humanOnly: [], awaited } });\n`,
      );

      let caught: unknown;
      try {
        await loadChainModule(chainPaths(cfg));
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(CjsContextLoadError);
      expect((caught as Error).message).toContain('"type": "module"');
      // The raw shape rides along as debugging detail, and naming it is what
      // proves the output-format arm fired rather than one of the others.
      expect((caught as Error).message).toContain('"cjs" output format');
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("a CJS-context host whose chain imports a module carrying a top-level await throws CjsContextLoadError naming the fix", async () => {
    const cfg = await mkTempDir("flume-cfg-cjs-tla-dep-");
    try {
      await writeHost(cfg, "cjs-host-tla-dep");
      await writeFile(join(cfg, "awaited.ts"), AWAITED_MODULE, "utf8");
      await writeCfg(cfg, CHAIN_OVER_AWAITED_MODULE);

      let caught: unknown;
      try {
        await loadChainModule(chainPaths(cfg));
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(CjsContextLoadError);
      expect((caught as Error).message).toContain('"type": "module"');
      // The entry transformed fine here and the CJS loader refused the
      // awaited dependency instead — the second of the two positions the
      // platform-facts section names, and a different arm from the case above.
      expect((caught as Error).message).toContain("top-level await");
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("the same top-level-await chain graph under a \"type\": \"module\" host loads clean", async () => {
    const cfg = await mkTempDir("flume-cfg-esm-tla-dep-");
    try {
      await writeHost(cfg, "esm-host-tla-dep", "module");
      await writeFile(join(cfg, "awaited.ts"), AWAITED_MODULE, "utf8");
      await writeCfg(cfg, CHAIN_OVER_AWAITED_MODULE);

      // The fix the refusal names, applied: byte-identical chain and
      // dependency, one field different in the manifest. Without this the
      // case above would pass over a graph that was simply broken.
      const mod = await loadChainModule(chainPaths(cfg));

      expect(mod.chain.phases).toEqual([]);
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("tsx 4.21 signature — a CJS-context package.json plus a real import statement throws CjsContextLoadError naming the fix", async () => {
    const cfg = await mkTempDir("flume-cfg-cjs-import-");
    try {
      // Explicit "commonjs" (not merely absent "type") is what actually
      // routes tsx into its CJS-fallback parse path — verified by hand
      // against this installed tsx before locking the test.
      await writeFile(
        join(cfg, "package.json"),
        JSON.stringify({ name: "cjs-host", type: "commonjs" }),
        "utf8",
      );
      await writeCfg(
        cfg,
        `import { join as pathJoin } from "node:path";\nexport default { pathJoin };\n`,
      );

      await expect(loadChainModule(chainPaths(cfg))).rejects.toMatchObject({
        name: "CjsContextLoadError",
        message: expect.stringContaining('"type": "module"'),
      });
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("tsx 4.23 signature — ERR_MODULE_NOT_FOUND with a percent-encoded ?namespace= query throws CjsContextLoadError naming the fix", async () => {
    const cfg = await mkTempDir("flume-cfg-cjs-namespace-");
    try {
      await writeCfg(cfg, `export default {};\n`);
      const namespaceErr = Object.assign(
        new Error(
          `Cannot find module '${join(cfg, "chain.ts")}%3Fnamespace%3D1234567890' ` +
            `imported from somewhere`,
        ),
        { code: "ERR_MODULE_NOT_FOUND" },
      );
      vi.mocked(tsImport).mockRejectedValueOnce(namespaceErr);

      await expect(loadChainModule(chainPaths(cfg))).rejects.toMatchObject({
        name: "CjsContextLoadError",
        message: expect.stringContaining('"type": "module"'),
      });
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("tsx 4.23 signature — ERR_MODULE_NOT_FOUND with a literal ?namespace= query throws CjsContextLoadError naming the fix", async () => {
    const cfg = await mkTempDir("flume-cfg-cjs-namespace-literal-");
    try {
      await writeCfg(cfg, `export default {};\n`);
      // The spelling the win32 consumer reported on 0.17.0: the resolver
      // names the specifier as tsx appended it, unencoded.
      const namespaceErr = Object.assign(
        new Error(
          `Cannot find module '${join(cfg, "chain.ts")}?namespace=1234567890' ` +
            `imported from somewhere`,
        ),
        { code: "ERR_MODULE_NOT_FOUND" },
      );
      vi.mocked(tsImport).mockRejectedValueOnce(namespaceErr);

      await expect(loadChainModule(chainPaths(cfg))).rejects.toMatchObject({
        name: "CjsContextLoadError",
        message: expect.stringContaining('"type": "module"'),
      });
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("a genuinely missing dependency (plain ERR_MODULE_NOT_FOUND, no namespace-query artifact) passes through unchanged", async () => {
    const cfg = await mkTempDir("flume-cfg-cjs-genuine-");
    try {
      await writeCfg(
        cfg,
        `import { missing } from "./does-not-exist.js";\nexport default { missing };\n`,
      );

      let caught: unknown;
      try {
        await loadChainModule(chainPaths(cfg));
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(CjsContextLoadError);
      expect((caught as NodeJS.ErrnoException).code).toBe("ERR_MODULE_NOT_FOUND");
      expect((caught as Error).message).toContain("does-not-exist");
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("a chain whose transform fails on a syntax error surfaces that error rather than the CJS-context refusal", async () => {
    const cfg = await mkTempDir("flume-cfg-cjs-syntax-");
    try {
      // A CJS host, so the transform runs under the same `cjs` output format
      // the await cases refuse on — what differs is only what esbuild
      // objected to, which is the whole distinction the detector must keep.
      await writeHost(cfg, "cjs-host-syntax", "commonjs");
      await writeCfg(cfg, `export default () => ({ chain: { phases: [ } });\n`);

      let caught: unknown;
      try {
        await loadChainModule(chainPaths(cfg));
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(CjsContextLoadError);
      expect((caught as Error).message).toContain("Transform failed");
      // Positively: esbuild's own objection, which is the thing the
      // operator needs and the refusal would have buried.
      expect((caught as Error).message).toContain('Unexpected "}"');
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });
});

/**
 * Teardown harvest. Only the engine is present when a fanout worktree dies, so
 * the teardown a slot takes as its own attempt ends must move a worktree-local
 * friction note into the primary friction dir, tag-prefixed, before that
 * worktree is removed. The harvest rides each slot's own ending, never the
 * wave's. Content-opaque: files only, no read of contents.
 */
describe("Dispatcher fanout — teardown friction harvest", () => {
  it("moves worktree-local friction files into the primary dir, tag-prefixed, before worktree removal", async () => {
    await writePending(fx.repo, [makeEntry("FRICTION-A", ["src/friction-a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [], friction: "friction" };

    const agent = fanoutAgent({
      "friction-a": async (cwd) => {
        await mkdir(join(cwd, ".flume", "friction"), { recursive: true });
        await writeFile(
          join(cwd, ".flume", "friction", "note.md"),
          "the loop wants owner input\n",
        );
        await writeAndCommit(
          cwd,
          "src/friction-a.ts",
          "ok\n",
          "build(FRICTION-A): ship",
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
    expect(outcome.result?.shippedTags).toEqual(["FRICTION-A"]);

    const frictionDir = join(fx.repo, ".flume", "friction");
    const files = await readdir(frictionDir);
    expect(files.length).toBe(1);
    // Tag-prefixed, timestamp-stamped, source-filename-suffixed — the stamp
    // is what makes a same-named retry land beside this file instead of
    // overwriting it.
    expect(files[0]).toMatch(/^FRICTION-A--\d{4}-\d{2}-\d{2}T.*--note\.md$/);
    expect(await readFile(join(frictionDir, files[0]!), "utf8")).toBe(
      "the loop wants owner input\n",
    );

    // Harvested out before removal — the worktree itself is fully gone.
    expect(
      existsSync(join(fx.repo, ".flume", "worktrees", "friction-a")),
    ).toBe(false);
  });

  it("a per-file harvest failure logs and continues rather than aborting the wave", async () => {
    await writePending(fx.repo, [makeEntry("FRICTION-B", ["src/friction-b.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [], friction: "friction" };

    const primaryFrictionDir = join(fx.repo, ".flume", "friction");
    // The destination filename is now stamped (this entry) with the tick's
    // clock, so a frozen clock is what makes the exact destination
    // predictable enough to pre-seed a collision at it.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2024-01-01T00:00:00.000Z"));
    const destName = "FRICTION-B--2024-01-01T00-00-00-000Z--note.md";
    // Pre-seed a directory at the exact destination the harvest would rename
    // into — rename(file, existing-dir) fails deterministically, standing in
    // for the locked-file / unreadable-dir class the harvest calls out.
    await mkdir(join(primaryFrictionDir, destName), {
      recursive: true,
    });

    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };

    const agent = fanoutAgent({
      "friction-b": async (cwd) => {
        await mkdir(join(cwd, ".flume", "friction"), { recursive: true });
        await writeFile(join(cwd, ".flume", "friction", "note.md"), "blocked\n");
        await writeAndCommit(
          cwd,
          "src/friction-b.ts",
          "ok\n",
          "build(FRICTION-B): ship",
        );
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log,
    });

    let outcome: Awaited<ReturnType<typeof dispatcher.tick>>;
    try {
      outcome = await dispatcher.tick();
    } finally {
      vi.useRealTimers();
    }

    // The wave still ships despite the harvest failure.
    expect(outcome.result?.shippedTags).toEqual(["FRICTION-B"]);
    expect(warnings.some((w) => w.includes("note.md"))).toBe(true);
    // The pre-seeded destination is untouched — the failed move left it as-is.
    expect(
      existsSync(join(primaryFrictionDir, destName)),
    ).toBe(true);
  });

  it("an unreadable friction dir is logged, not silently swallowed", async () => {
    await writePending(fx.repo, [makeEntry("FRICTION-C", ["src/friction-c.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [], friction: "friction" };

    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };

    const agent = fanoutAgent({
      "friction-c": async (cwd) => {
        // Stand in for an unreadable dir (permissions, mid-write race, etc.):
        // a plain *file* at the mirror path means `readdir` on it rejects
        // with ENOTDIR rather than the absent-dir ENOENT the harvest treats
        // as a silent no-op.
        await mkdir(join(cwd, ".flume"), { recursive: true });
        await writeFile(join(cwd, ".flume", "friction"), "not a directory\n");
        await writeAndCommit(
          cwd,
          "src/friction-c.ts",
          "ok\n",
          "build(FRICTION-C): ship",
        );
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log,
    });

    const outcome = await dispatcher.tick();

    // The wave still ships — harvest failure must not abort it.
    expect(outcome.result?.shippedTags).toEqual(["FRICTION-C"]);
    expect(
      warnings.some((w) => w.includes("friction harvest") && w.includes("could not read")),
    ).toBe(true);
    // Nothing landed in the primary dir — there was nothing readable to move.
    expect(existsSync(join(fx.repo, ".flume", "friction"))).toBe(false);
  });

  it("an undeclared chain.friction is a no-op — no primary friction dir is created", async () => {
    await writePending(fx.repo, [makeEntry("FRICTION-D", ["src/friction-d.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    // No `friction` field on the chain — the harvest is entirely off.
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "friction-d": async (cwd) => {
        // Even if a worktree happens to hold a dir at the conventional
        // path, an undeclared channel must not be harvested.
        await mkdir(join(cwd, ".flume", "friction"), { recursive: true });
        await writeFile(join(cwd, ".flume", "friction", "note.md"), "orphan\n");
        await writeAndCommit(
          cwd,
          "src/friction-d.ts",
          "ok\n",
          "build(FRICTION-D): ship",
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

    expect(outcome.result?.shippedTags).toEqual(["FRICTION-D"]);
    expect(existsSync(join(fx.repo, ".flume", "friction"))).toBe(false);
  });

  it("a relocated state root has no worktree-local mirror to harvest from — no-op", async () => {
    const dock = await mkTempDir("flume-dock-friction-");
    try {
      const pendingDir = join(dock, "plan", "pending");
      await mkdir(pendingDir, { recursive: true });
      await writeFile(
        join(pendingDir, entryFileName("FRICTION-E")),
        JSON.stringify(makeEntry("FRICTION-E", ["src/friction-e.ts"]), null, 2) +
          "\n",
        "utf8",
      );
      new Baton(dock).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      const chain: Chain = { phases: [phase], humanOnly: [], friction: "friction" };

      const agent = fanoutAgent({
        "friction-e": async (cwd) => {
          // A worktree still has *a* `.flume/friction` under its own
          // repo-relative path, but the state root itself resolves outside
          // the repo tree — there is no mirror at the relocated dock path
          // for the harvest to read.
          await mkdir(join(cwd, ".flume", "friction"), { recursive: true });
          await writeFile(
            join(cwd, ".flume", "friction", "note.md"),
            "unreachable\n",
          );
          await writeAndCommit(
            cwd,
            "src/friction-e.ts",
            "ok\n",
            "build(FRICTION-E): ship",
          );
        },
      });

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: dock,
        agent,
        log: silent,
      });

      const outcome = await dispatcher.tick();

      expect(outcome.result?.shippedTags).toEqual(["FRICTION-E"]);
      expect(existsSync(join(dock, "friction"))).toBe(false);
      expect(existsSync(join(fx.repo, ".flume"))).toBe(false);
    } finally {
      await rm(dock, { recursive: true, force: true });
    }
  });

  it("two harvests for the same tag with the same agent-chosen source filename land as two distinct files, neither overwriting the other", async () => {
    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [], friction: "friction" };
    const frictionDir = join(fx.repo, ".flume", "friction");

    // Two separate waves for the same tag (a re-derived retry, or simply the
    // tag recurring), each writing a friction note under one identical
    // agent-chosen filename. Frozen at two distinct instants so the resulting
    // stamps are deterministic and provably different — the collision this
    // entry closes is exactly two such notes landing on the same destination.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2024-01-01T00:00:00.000Z"));
      await writePending(fx.repo, [
        makeEntry("FRICTION-RETRY", ["src/friction-retry.ts"]),
      ]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      const agentFirst = fanoutAgent({
        "friction-retry": async (cwd) => {
          await mkdir(join(cwd, ".flume", "friction"), { recursive: true });
          await writeFile(
            join(cwd, ".flume", "friction", "note.md"),
            "first attempt's note\n",
          );
          await writeAndCommit(
            cwd,
            "src/friction-retry.ts",
            "one\n",
            "build(FRICTION-RETRY): first attempt",
          );
        },
      });

      const dispatcherFirst = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent: agentFirst,
        log: silent,
      });
      const outcomeFirst = await dispatcherFirst.tick();
      expect(outcomeFirst.result?.shippedTags).toEqual(["FRICTION-RETRY"]);

      vi.setSystemTime(new Date("2024-01-02T00:00:00.000Z"));
      // Land as a plan tick would — `writePending` commits it, so wave 2's
      // rewrite (which reverts pending.json back to `[]`, byte-identical to
      // wave 1's ship commit) has a real diff against HEAD to commit.
      await writePending(fx.repo, [
        makeEntry("FRICTION-RETRY", ["src/friction-retry-2.ts"]),
      ]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      const agentSecond = fanoutAgent({
        "friction-retry": async (cwd) => {
          await mkdir(join(cwd, ".flume", "friction"), { recursive: true });
          await writeFile(
            join(cwd, ".flume", "friction", "note.md"),
            "second attempt's note\n",
          );
          await writeAndCommit(
            cwd,
            "src/friction-retry-2.ts",
            "two\n",
            "build(FRICTION-RETRY): second attempt",
          );
        },
      });

      const dispatcherSecond = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent: agentSecond,
        log: silent,
      });
      const outcomeSecond = await dispatcherSecond.tick();
      expect(outcomeSecond.result?.shippedTags).toEqual(["FRICTION-RETRY"]);
    } finally {
      vi.useRealTimers();
    }

    const files = (await readdir(frictionDir)).sort();
    expect(files.length).toBe(2);
    for (const f of files) {
      expect(f).toMatch(/^FRICTION-RETRY--\d{4}-\d{2}-\d{2}T.*--note\.md$/);
    }
    // Distinct destinations — neither harvest overwrote the other.
    expect(files[0]).not.toBe(files[1]);

    const contents = await Promise.all(
      files.map((f) => readFile(join(frictionDir, f), "utf8")),
    );
    expect(contents).toContain("first attempt's note\n");
    expect(contents).toContain("second attempt's note\n");
  });

  it("a friction note the tick's own agent commits is harvested zero times, not delivered twice under a stamped name (dispatcher-worktree-harvest-tracked-at-head)", async () => {
    await writePending(fx.repo, [makeEntry("FRICTION-D", ["src/friction-d.ts"])]);
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [], friction: "friction" };
    const frictionDir = join(fx.repo, ".flume", "friction");

    const agentFirst = fanoutAgent({
      "friction-d": async (cwd) => {
        // Against convention: the agent commits its friction note instead
        // of leaving it untracked. That commit is itself the delivery — a
        // harvested copy under a stamped name would be a duplicate the
        // operator has to reconcile by hand.
        await writeAndCommit(
          cwd,
          ".flume/friction/note.md",
          "the loop wants owner input\n",
          "chore: friction note",
        );
        await writeAndCommit(
          cwd,
          "src/friction-d.ts",
          "ok\n",
          "build(FRICTION-D): ship",
        );
      },
    });

    const dispatcherFirst = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: agentFirst,
      log: silent,
    });

    const first = await dispatcherFirst.tick();
    expect(first.result?.shippedTags).toEqual(["FRICTION-D"]);

    // The committed note landed on trunk as tracked content...
    expect(
      await readFile(join(frictionDir, "note.md"), "utf8"),
    ).toBe("the loop wants owner input\n");
    // ...and nothing else — no FRICTION-D--stamped duplicate. The note was
    // tracked at the worktree's own HEAD (this tick's agent committed it),
    // so the tracked-at-HEAD bound left it unharvested.
    const afterFirst = await readdir(frictionDir);
    expect(afterFirst).toEqual(["note.md"]);

    // A sibling entry lands in a later wave, as a plan tick would. Its
    // worktree branches from the new trunk tip, so its checkout inherits the
    // harvested note as ordinary tracked content — not anything its own agent
    // produced this tick.
    const afterFirstPending = readPendingFromDisk(fx.repo);
    await writePending(fx.repo, [
      ...afterFirstPending,
      makeEntry("FRICTION-E", ["src/friction-e.ts"]),
    ]);
    baton.wake("build");

    const agentSecond = fanoutAgent({
      "friction-e": (cwd) =>
        writeAndCommit(
          cwd,
          "src/friction-e.ts",
          "ok\n",
          "build(FRICTION-E): ship",
        ),
    });

    const dispatcherSecond = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: agentSecond,
      log: silent,
    });

    const second = await dispatcherSecond.tick();
    expect(second.result?.shippedTags).toEqual(["FRICTION-E"]);

    // Unchanged: the inherited note is left in place, not re-copied with a
    // FRICTION-E-- prefix.
    const afterSecond = await readdir(frictionDir);
    expect(afterSecond.sort()).toEqual(afterFirst.sort());
    expect(afterSecond.some((f) => f.startsWith("FRICTION-E--"))).toBe(false);
  });

  it("a readFileAtRef failure during the tracked-at-HEAD probe is logged and does not abort teardown of the wave's remaining worktrees", async () => {
    await writePending(fx.repo, [
      makeEntry("FRICTION-PROBE-1", ["src/friction-probe-1.ts"]),
      makeEntry("FRICTION-PROBE-2", ["src/friction-probe-2.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [], friction: "friction" };
    const frictionDir = join(fx.repo, ".flume", "friction");

    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };

    // Only the tracked-at-HEAD probe against a worktree's own friction
    // mirror fails — every other readFileAtRef call (pending.json's HEAD
    // read, the second worktree's probe) runs for real. Keyed on *which*
    // worktree the probe reads, never on the call's ordinal: teardown walks
    // the worktrees in the order their slots provisioned, which is the order
    // their claim stakes returned, so an ordinal names whichever entry won
    // that race and the case asserts on a different entry each run.
    const realReadFileAtRef = git.readFileAtRef;
    let frictionProbeCalls = 0;
    const readFileAtRefSpy = vi
      .spyOn(git, "readFileAtRef")
      .mockImplementation(async (repoRoot, ref, relPath) => {
        if (relPath.endsWith(join("friction", "note.md"))) {
          frictionProbeCalls++;
          if (basename(repoRoot) === "friction-probe-1") {
            throw new Error("simulated git failure");
          }
        }
        return realReadFileAtRef(repoRoot, ref, relPath);
      });

    const agent = fanoutAgent({
      "friction-probe-1": async (cwd) => {
        await mkdir(join(cwd, ".flume", "friction"), { recursive: true });
        await writeFile(
          join(cwd, ".flume", "friction", "note.md"),
          "probe-1\n",
        );
        await writeAndCommit(
          cwd,
          "src/friction-probe-1.ts",
          "ok\n",
          "build(FRICTION-PROBE-1): ship",
        );
      },
      "friction-probe-2": async (cwd) => {
        await mkdir(join(cwd, ".flume", "friction"), { recursive: true });
        await writeFile(
          join(cwd, ".flume", "friction", "note.md"),
          "probe-2\n",
        );
        await writeAndCommit(
          cwd,
          "src/friction-probe-2.ts",
          "ok\n",
          "build(FRICTION-PROBE-2): ship",
        );
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log,
    });

    let outcome: Awaited<ReturnType<typeof dispatcher.tick>>;
    try {
      outcome = await dispatcher.tick();
    } finally {
      readFileAtRefSpy.mockRestore();
    }

    // Both entries still ship — a probe failure on one candidate must not
    // fail the entries whose commits already landed.
    expect(outcome.result?.shippedTags?.slice().sort()).toEqual([
      "FRICTION-PROBE-1",
      "FRICTION-PROBE-2",
    ]);
    expect(
      warnings.some(
        (w) => w.includes("friction harvest") && w.includes("could not probe HEAD"),
      ),
    ).toBe(true);

    // Teardown of both worktrees proceeded despite the first one's probe
    // failure.
    expect(
      existsSync(join(fx.repo, ".flume", "worktrees", "friction-probe-1")),
    ).toBe(false);
    expect(
      existsSync(join(fx.repo, ".flume", "worktrees", "friction-probe-2")),
    ).toBe(false);

    // Non-vacuity: both worktrees' notes reached the probe, so the single
    // harvested file below is the failed candidate being left behind and not
    // a wave that only ever probed one.
    expect(frictionProbeCalls).toBe(2);

    // The probe-failed candidate is left unharvested (fail-closed); the
    // sibling whose probe succeeded is delivered normally.
    const files = await readdir(frictionDir);
    expect(files.length).toBe(1);
    expect(files[0]).toMatch(/^FRICTION-PROBE-2--/);
  });
});

/**
 * Revert note. Only the engine is present when an afterCommit
 * gate discards a fanout entry's commit, so it must write the operator's
 * copy of the verdict — the gate's own name/message/details plus the
 * reverted commit's subject+body — to the primary friction dir before
 * `dropLastCommit` erases the evidence. Undeclared `chain.friction` keeps
 * the note off; a note-write failure must never block the revert itself.
 */
describe("Dispatcher fanout — revert note to the friction channel", () => {
  it("an afterCommit gate revert with Chain.friction declared writes a dated note carrying the gate's verdict and the reverted commit's subject+body", async () => {
    await writePending(fx.repo, [makeEntry("REVERT-NOTE-A", ["src/rna.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const failing: Gate = {
      name: "boom-gate",
      when: "afterCommit",
      async run() {
        return {
          ok: false,
          message: "boom said no",
          details: "boom-details-123",
        };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [failing],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      friction: "friction",
    };

    const agent = fanoutAgent({
      "revert-note-a": async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/rna.ts",
          "ok\n",
          "build(REVERT-NOTE-A): ship\n\nThis is the body of the commit.",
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

    // Whole-commit revert: nothing shipped, the entry stays pending.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "REVERT-NOTE-A",
    ]);

    const frictionDir = join(fx.repo, ".flume", "friction");
    const files = await readdir(frictionDir);
    expect(files.length).toBe(1);
    expect(files[0]).toMatch(
      /^\d{4}-\d{2}-\d{2}T.*--REVERT-NOTE-A--reverted\.md$/,
    );

    const note = await readFile(join(frictionDir, files[0]!), "utf8");
    expect(note).toContain("boom-gate");
    expect(note).toContain("boom said no");
    expect(note).toContain("boom-details-123");
    expect(note).toContain("build(REVERT-NOTE-A): ship");
    expect(note).toContain("This is the body of the commit.");
  });

  it("a write-gate revert (entry-scope stray path) carries the offending path list in the note's details", async () => {
    await writePending(fx.repo, [makeEntry("REVERT-NOTE-B", ["src/rnb.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      friction: "friction",
    };

    const agent = fanoutAgent({
      "revert-note-b": async (cwd) => {
        // A stray sibling inside the phase's writablePaths but outside the
        // entry's declared files — the built-in writable-paths gate reverts
        // this, and the note calls out the write-gate's offending path list.
        await writeFile(join(cwd, "src", "rnb.ts"), "ok\n");
        await writeFile(join(cwd, "src", "stray.ts"), "stray\n");
        await exec("git", ["add", "."], { cwd });
        await exec(
          "git",
          ["commit", "-q", "-m", "build(REVERT-NOTE-B): overreach"],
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

    const frictionDir = join(fx.repo, ".flume", "friction");
    const files = await readdir(frictionDir);
    expect(files.length).toBe(1);
    expect(files[0]).toMatch(/--REVERT-NOTE-B--reverted\.md$/);

    const note = await readFile(join(frictionDir, files[0]!), "utf8");
    expect(note).toContain("writable-paths");
    expect(note).toContain(
      "src/stray.ts (inside phase writablePaths but outside",
    );
    expect(note).not.toContain("- src/rnb.ts");
    expect(note).toContain("build(REVERT-NOTE-B): overreach");
  });

  it("an undeclared Chain.friction is a no-op — no note is written on revert", async () => {
    await writePending(fx.repo, [makeEntry("REVERT-NOTE-C", ["src/rnc.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const failing: Gate = {
      name: "boom-gate",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "boom said no", details: "d" };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [failing],
    });
    // No `friction` field on the chain — the revert note is entirely off.
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const agent = fanoutAgent({
      "revert-note-c": async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/rnc.ts",
          "ok\n",
          "build(REVERT-NOTE-C): ship",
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
    expect(existsSync(join(fx.repo, ".flume", "friction"))).toBe(false);
  });

  it("a note-write failure (unwritable friction dir) logs and does not block the revert", async () => {
    await writePending(fx.repo, [makeEntry("REVERT-NOTE-D", ["src/rnd.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    // Pre-seed a plain file at the exact primary friction dir path so the
    // note write's `mkdir(primaryDir, { recursive: true })` fails — standing
    // in for the locked-dir/permission class the note write calls out.
    await mkdir(join(fx.repo, ".flume"), { recursive: true });
    await writeFile(join(fx.repo, ".flume", "friction"), "not a directory\n");

    const failing: Gate = {
      name: "boom-gate",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "boom said no", details: "d" };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [failing],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      friction: "friction",
    };

    const warnings: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: (l) => warnings.push(l),
      error: () => {},
    };

    const agent = fanoutAgent({
      "revert-note-d": async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/rnd.ts",
          "ok\n",
          "build(REVERT-NOTE-D): ship",
        );
      },
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log,
    });

    const outcome = await dispatcher.tick();

    // The revert still proceeds despite the note-write failure.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "REVERT-NOTE-D",
    ]);
    expect(
      warnings.some(
        (w) =>
          w.includes("REVERT-NOTE-D") &&
          w.includes("revert note write failed"),
      ),
    ).toBe(true);
  });

  // Runs on every platform: createWorktree derives the fanout
  // worktree directory from a length-bounded name, not the raw tag slug, so
  // a TAG_MAX_LENGTH tag no longer hits git's own ~200-char win32 worktree-
  // path refusal ("fatal: '$GIT_DIR' too big"). The fanoutAgent key below
  // is `worktreeDirName(tag)` — the bounded directory name — not the raw
  // slug the tag would otherwise produce.
  it("a gate-revert on the longest tag parsePendingQueue accepts writes a revert-note filename within NAME_MAX — the schema's ceiling driven through the real writer (TAG-LENGTH-BOUND-AGREEMENT-PIN)", async () => {
    const tag = "A".repeat(TAG_MAX_LENGTH);
    await writePending(fx.repo, [makeEntry(tag, ["src/tag-len.ts"])]);
    // The real reader accepts the boundary tag — a value one over would
    // fail TAG_PATTERN and never reach the writer this test pins.
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      tag,
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const failing: Gate = {
      name: "boom-gate",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "boom said no", details: "d" };
      },
    };
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      gates: [failing],
    });
    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      friction: "friction",
    };

    const dirName = worktreeDirName(tag);
    const agent = fanoutAgent({
      [dirName]: async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/tag-len.ts",
          "ok\n",
          `build(${tag}): ship`,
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

    // The real writer, driven by the real schema's own accepted maximum: if
    // either side's arithmetic moves without the other, writeRevertNote's
    // filename exceeds NAME_MAX, the write throws, and no note lands.
    const frictionDir = join(fx.repo, ".flume", "friction");
    const files = await readdir(frictionDir);
    expect(files.length).toBe(1);
    expect(files[0]!.length).toBeLessThanOrEqual(255);
    expect(files[0]).toContain(tag);
  });

  it("two tags sharing a long common prefix provision distinct worktree directories (WORKTREE-DIRNAME-LENGTH-BOUND)", async () => {
    const prefix = "SHARED-PREFIX-".repeat(10);
    const tagA = `${prefix}A`;
    const tagB = `${prefix}B`;
    await writePending(fx.repo, [
      makeEntry(tagA, ["src/dirname-a.ts"]),
      makeEntry(tagB, ["src/dirname-b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({ name: "build", concurrency: "fanout" });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dirA = worktreeDirName(tagA);
    const dirB = worktreeDirName(tagB);
    expect(dirA).not.toBe(dirB);

    const agent = fanoutAgent({
      [dirA]: async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/dirname-a.ts",
          "ok\n",
          `build(${tagA}): ship`,
        );
      },
      [dirB]: async (cwd) => {
        await writeAndCommit(
          cwd,
          "src/dirname-b.ts",
          "ok\n",
          `build(${tagB}): ship`,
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
    expect(new Set(outcome.result?.shippedTags)).toEqual(
      new Set([tagA, tagB]),
    );
  });
});

// win32 lane: fanout worktree paths nest as deep as the state roots they
// are cloned for and hit the identical MAX_PATH gap the state root's own
// reads are pinned against (`tests/pidClaim.test.ts`,
// `tests/friction.test.ts`; mirrored coverage in tests/git.test.ts for the
// shared helper itself).
// TAG-LENGTH-BOUND-AGREEMENT-PIN above now runs on win32 too:
// createWorktree's fanout worktree directory is length-bounded, so a
// long-tag fanout path stays clear of the ~200-char wall `git worktree add`
// itself refuses at — below MAX_PATH and unaffected by core.longpaths. The
// createWorktree/prior-attempt cases below stay deep only via
// chain.friction nesting that fs operations (not `git worktree add` itself)
// walk, which core.longpaths does cover.
describe.runIf(process.platform === "win32")(
  "Dispatcher fanout — createWorktree pins core.longpaths",
  () => {
    // What this body reads is the end state — `core.longpaths` true on
    // repoRoot once the tick has run — which is the only thing a config read
    // can say: it cannot see when the pin happened relative to the add. That
    // ordering is the sibling claim, pinned on every host as a call sequence
    // in tests/worktrees.test.ts ("worktrees — the longpaths pin precedes the
    // add"), so this title claims the effect alone
    // (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*: a title is a claim its body asserts).
    it("leaves core.longpaths pinned repo-locally once a fanout tick has provisioned its worktree", async () => {
      const entries = [makeEntry("W32-WT", ["src/w32.ts"])];
      await writePending(fx.repo, entries);
      new Baton(join(fx.repo, ".flume")).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      const chain: Chain = { phases: [phase], humanOnly: [] };
      const agent = fanoutAgent({
        "w32-wt": (cwd) =>
          writeAndCommit(cwd, "src/w32.ts", "ok\n", "build(W32-WT): ship"),
      });

      const dispatcher = new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: fx.repo,
        configDir: fx.configDir,
        agent,
        log: silent,
      });

      const outcome = await dispatcher.tick();
      expect(outcome.result?.shippedTags).toEqual(["W32-WT"]);

      const { stdout } = await exec(
        "git",
        ["config", "--local", "--get", "core.longpaths"],
        { cwd: fx.repo },
      );
      expect(stdout.trim()).toBe("true");
    });

    it("writeRevertNote lands the note when the friction dir's own total path exceeds win32's ~260-char limit (WRITEREVERTNOTE-WIN32-PATH-TOTAL-LIMIT)", async () => {
      const tag = "LONGFRICTION-A";
      await writePending(fx.repo, [
        makeEntry(tag, ["src/longfriction-a.ts"]),
      ]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      const failing: Gate = {
        name: "boom-gate",
        when: "afterCommit",
        async run() {
          return { ok: false, message: "boom said no" };
        },
      };
      const phase = makePhase({
        name: "build",
        concurrency: "fanout",
        gates: [failing],
      });
      // A friction channel nested deep enough that <flumeDir>/<friction>
      // alone clears win32's ~260-char total-path limit, independent of
      // the host tmpdir's own depth — TAG_MAX_LENGTH bounds only the
      // note's filename component (TAG-LENGTH-BOUND-AGREEMENT-PIN above),
      // never the friction dir's own depth.
      const deepFriction = join(
        "friction",
        ...Array.from({ length: 6 }, (_, i) => `seg-${i}-`.padEnd(50, "x")),
      );
      const chain: Chain = {
        phases: [phase],
        humanOnly: [],
        friction: deepFriction,
      };

      const slug = tag.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      const agent = fanoutAgent({
        [slug]: async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/longfriction-a.ts",
            "ok\n",
            `build(${tag}): ship`,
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

      const frictionDir = join(fx.repo, ".flume", deepFriction);
      expect(frictionDir.length).toBeGreaterThan(260);
      const files = await readdir(frictionDir);
      expect(files.length).toBe(1);
      expect(files[0]).toContain(tag);
    });

    it("harvestFriction moves the worktree-local file into the primary dir when the friction channel nests past win32's ~260-char limit (HARVESTFRICTION-WIN32-PATH-TOTAL-LIMIT)", async () => {
      const tag = "LONGFRICTION-B";
      await writePending(fx.repo, [
        makeEntry(tag, ["src/longfriction-b.ts"]),
      ]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      const phase = makePhase({ name: "build", concurrency: "fanout" });
      // Same deep-friction shape as WRITEREVERTNOTE-WIN32-PATH-TOTAL-LIMIT
      // above: <flumeDir>/<friction> alone clears win32's ~260-char total-
      // path limit, and harvestFriction's mirrorDir nests the (already deep,
      // per createWorktree's own MAX_PATH comment) worktree path under the
      // same friction value, so it clears the limit by an even wider margin.
      const deepFriction = join(
        "friction",
        ...Array.from({ length: 6 }, (_, i) => `seg-${i}-`.padEnd(50, "x")),
      );
      const chain: Chain = {
        phases: [phase],
        humanOnly: [],
        friction: deepFriction,
      };

      const slug = tag.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      const agent = fanoutAgent({
        [slug]: async (cwd) => {
          const mirrorDir = join(cwd, ".flume", deepFriction);
          await mkdir(mirrorDir, { recursive: true });
          await writeFile(
            join(mirrorDir, "note.md"),
            "the loop wants owner input\n",
          );
          await writeAndCommit(
            cwd,
            "src/longfriction-b.ts",
            "ok\n",
            `build(${tag}): ship`,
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
      expect(outcome.result?.shippedTags).toEqual([tag]);

      const primaryFrictionDir = join(fx.repo, ".flume", deepFriction);
      expect(primaryFrictionDir.length).toBeGreaterThan(260);
      const files = await readdir(primaryFrictionDir);
      expect(files.length).toBe(1);
      expect(files[0]).toMatch(new RegExp(`^${tag}--\\d{4}-\\d{2}-\\d{2}T.*--note\\.md$`));
      expect(await readFile(join(primaryFrictionDir, files[0]!), "utf8")).toBe(
        "the loop wants owner input\n",
      );
    });

    it("frictionCountLine resolves a real count when chain.friction nests past win32's ~260-char limit (FRICTIONCOUNT-WIN32-PATH-TOTAL-LIMIT)", async () => {
      const stateRoot = await mkTempDir("flume-fcl-w32-");
      try {
        // Same deep-friction shape as WRITEREVERTNOTE-WIN32-PATH-TOTAL-LIMIT
        // / HARVESTFRICTION-WIN32-PATH-TOTAL-LIMIT above: join(stateRoot,
        // chain.friction) alone clears win32's ~260-char total-path limit.
        const deepFriction = join(
          "friction",
          ...Array.from({ length: 6 }, (_, i) => `seg-${i}-`.padEnd(50, "x")),
        );
        const frictionDir = join(stateRoot, deepFriction);
        await mkdir(frictionDir, { recursive: true });
        await writeFile(join(frictionDir, "a.md"), "x\n");
        await writeFile(join(frictionDir, "b.md"), "y\n");

        expect(frictionDir.length).toBeGreaterThan(260);
        const chain: Chain = { phases: [], humanOnly: [], friction: deepFriction };
        expect(await frictionCountLine(stateRoot, chain)).toBe(
          "friction: 2 note(s) await routing",
        );
      } finally {
        await rm(stateRoot, { recursive: true, force: true });
      }
    });

    it("PriorAttemptStore.snapshotReverted lands the snapshot when the reverted commit's own diff path pushes prior-attempts/<key>.reverted/<rel> past win32's ~260-char limit (SNAPSHOTREVERTEDFILES-WIN32-PATH-TOTAL-LIMIT)", async () => {
      // snapshotReverted runs on the singleton afterCommit-revert path
      // (e.g. a plan tick's schema-invalid pending.json) — unlike
      // WRITEREVERTNOTE-A/HARVESTFRICTION-B above (fanout, depth from
      // chain.friction), the depth driver here is the reverted commit's own
      // diff path: snapshotReverted joins prior-attempts/<key>.reverted
      // with whatever `git show --name-only` reports, unwrapped.
      const baton = new Baton(join(fx.repo, ".flume"));
      baton.wake("plan");

      const failing: Gate = {
        name: "boom-gate",
        when: "afterCommit",
        async run() {
          return { ok: false, message: "boom said no" };
        },
      };
      const phase = makePhase({
        name: "plan",
        concurrency: "singleton",
        gates: [failing],
      });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      const deepRel = join(
        "src",
        ...Array.from({ length: 6 }, (_, i) => `seg-${i}-`.padEnd(50, "x")),
        "deep.ts",
      );
      const agent: Agent = {
        name: "deep-diff-singleton",
        async invoke(inv) {
          await writeAndCommit(
            inv.cwd,
            deepRel,
            "ok\n",
            "plan: touch a deeply-nested path",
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
      expect(outcome.result?.committed).toBe(false);
      expect(outcome.noCommit).toBe("gate-revert");
      expect(await head(fx.repo)).toBe(preHead);

      const snapshotPath = `${join(
        fx.repo,
        ".flume",
        "prior-attempts",
        "phase",
        "plan.reverted",
        deepRel,
      )}.reverted`;
      expect(snapshotPath.length).toBeGreaterThan(260);
      expect(existsSync(snapshotPath)).toBe(true);
      expect(await readFile(snapshotPath, "utf8")).toBe("ok\n");
    });

    it("PriorAttemptStore.snapshotReverted clears a deep-path stale snapshot before rewriting on a repeat revert under the same key (SNAPSHOTREVERTEDFILES-RM-WIN32-PATH-TOTAL-LIMIT: repeat revert)", async () => {
      // Same singleton/afterCommit-revert shape as SNAPSHOTREVERTEDFILES-
      // WIN32-PATH-TOTAL-LIMIT above, but ticked twice under the same
      // priorAttemptKey ("plan"): snapshotReverted's own stale-snapshot
      // `rm(dir, ...)` runs before it rewrites, unwrapped — on a real win32
      // host that rm throws ENAMETOOLONG walking attempt 0's deep tree,
      // silently swallowed by the best-effort catch, so attempt 1 never
      // updates the snapshot at all: attempt 0's stale file survives and
      // attempt 1's is never written.
      const baton = new Baton(join(fx.repo, ".flume"));
      baton.wake("plan");

      const failing: Gate = {
        name: "boom-gate",
        when: "afterCommit",
        async run() {
          return { ok: false, message: "boom said no" };
        },
      };
      const phase = makePhase({
        name: "plan",
        concurrency: "singleton",
        gates: [failing],
      });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      const deepRelA = join(
        "src",
        ...Array.from({ length: 6 }, (_, i) => `sega-${i}-`.padEnd(50, "x")),
        "deep.ts",
      );
      const deepRelB = join(
        "src",
        ...Array.from({ length: 6 }, (_, i) => `segb-${i}-`.padEnd(50, "x")),
        "deep.ts",
      );

      let attempt = 0;
      const agent: Agent = {
        name: "deep-diff-repeat-revert",
        async invoke(inv) {
          const n = attempt++;
          const rel = n === 0 ? deepRelA : deepRelB;
          const content = n === 0 ? "first\n" : "second\n";
          await writeAndCommit(inv.cwd, rel, content, `plan: attempt ${n}`);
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

      const snapDir = join(fx.repo, ".flume", "prior-attempts", "phase", "plan.reverted");
      const pathA = `${join(snapDir, deepRelA)}.reverted`;
      expect(pathA.length).toBeGreaterThan(260);
      expect(existsSync(pathA)).toBe(true);
      expect(await readFile(pathA, "utf8")).toBe("first\n");

      baton.wake("plan");
      const second = await dispatcher.tick();
      expect(second.result?.committed).toBe(false);
      expect(second.noCommit).toBe("gate-revert");

      const pathB = `${join(snapDir, deepRelB)}.reverted`;
      expect(pathB.length).toBeGreaterThan(260);
      expect(existsSync(pathB)).toBe(true);
      expect(await readFile(pathB, "utf8")).toBe("second\n");
      // Attempt 0's stale tree is gone, not merged alongside attempt 1's.
      expect(existsSync(pathA)).toBe(false);
    });

    it("PriorAttemptStore.clear clears a deep-path stale snapshot on a clean ship without the tick throwing (SNAPSHOTREVERTEDFILES-RM-WIN32-PATH-TOTAL-LIMIT: clean ship)", async () => {
      // PriorAttemptStore.clear's own `rm(snapshotDir(key), ...)` is
      // unwrapped and runs with no surrounding try/catch on its caller path
      // (runSingleton's clean-ship branch) — on a real win32 host, clearing
      // a deep snapshot left by a prior deep-path revert throws ENAMETOOLONG
      // out of the tick instead of just leaving the recovery artifact stale.
      const baton = new Baton(join(fx.repo, ".flume"));
      baton.wake("plan");

      let calls = 0;
      const failing: Gate = {
        name: "boom-gate",
        when: "afterCommit",
        async run() {
          calls++;
          return calls === 1
            ? { ok: false, message: "boom said no" }
            : { ok: true, message: "pending.json parsed (0 entries)" };
        },
      };
      const phase = makePhase({
        name: "plan",
        concurrency: "singleton",
        gates: [failing],
      });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      const deepRel = join(
        "src",
        ...Array.from({ length: 6 }, (_, i) => `seg-${i}-`.padEnd(50, "x")),
        "deep.ts",
      );

      let attempt = 0;
      const agent: Agent = {
        name: "deep-diff-clean-ship",
        async invoke(inv) {
          const n = attempt++;
          if (n === 0) {
            await writeAndCommit(
              inv.cwd,
              deepRel,
              "ok\n",
              "plan: touch a deeply-nested path",
            );
          } else {
            await writeAndCommit(
              inv.cwd,
              "src/shallow.ts",
              "ok\n",
              "plan: clean ship",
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
      expect(first.result?.committed).toBe(false);
      expect(first.noCommit).toBe("gate-revert");

      const snapDir = join(fx.repo, ".flume", "prior-attempts", "phase", "plan.reverted");
      const snapPath = `${join(snapDir, deepRel)}.reverted`;
      expect(snapPath.length).toBeGreaterThan(260);
      expect(existsSync(snapPath)).toBe(true);

      baton.wake("plan");
      const second = await dispatcher.tick();
      expect(second.result?.committed).toBe(true);
      expect(existsSync(snapDir)).toBe(false);
    });

    // createWorktree's fanout worktree path is now bounded by
    // worktreeDirName, so a TAG_MAX_LENGTH tag no longer hits git's own
    // ~200-char win32 worktree-path refusal — this test reaches the
    // prior-attempt round-trip it exists to pin instead of failing on git's
    // refusal first.
    it("PriorAttemptStore read/write/clear round-trip a prior-attempt record when priorAttemptPath itself nests past win32's ~260-char limit (PRIORATTEMPT-WIN32-PATH-TOTAL-LIMIT)", async () => {
      // Unlike SNAPSHOTREVERTEDFILES-WIN32-PATH-TOTAL-LIMIT above (depth
      // from the reverted commit's own diff path), the depth driver here is
      // the record's own filename: priorAttemptPath is
      // `<flumeDir>/prior-attempts/<keyspace>/<key>.json`, one fixed segment
      // of nesting and no more, so
      // only the fanout key (slugify(entry.tag), bounded by the real
      // TAG_PATTERN/TAG_MAX_LENGTH schema gate) can push it past 260 — the
      // longest tag the schema accepts, driven through the real writer.
      // priorAttemptKey keeps the untruncated slug even though
      // createWorktree's own directory name is now bounded, so this path is
      // still as deep as before.
      const tag = "A".repeat(TAG_MAX_LENGTH);
      await writePending(fx.repo, [
        makeEntry(tag, ["src/priorattempt-w32.ts"]),
      ]);
      new Baton(join(fx.repo, ".flume")).wake("build");

      let calls = 0;
      const gate: Gate = {
        name: "boom-gate",
        when: "afterCommit",
        async run() {
          calls++;
          return calls === 1
            ? { ok: false, message: "boom said no" }
            : { ok: true, message: "second attempt passes" };
        },
      };
      const phase = makePhase({
        name: "build",
        concurrency: "fanout",
        gates: [gate],
      });
      const chain: Chain = { phases: [phase], humanOnly: [] };

      const slug = tag.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      let attempt = 0;
      const prompts: string[] = [];
      const agent: Agent = {
        name: "priorattempt-w32-agent",
        async invoke(inv) {
          prompts.push(inv.prompt);
          const n = attempt++;
          await writeAndCommit(
            inv.cwd,
            "src/priorattempt-w32.ts",
            n === 0 ? "first\n" : "second\n",
            `build(${tag}): attempt ${n}`,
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

      const first = await dispatcher.tick();
      expect(first.result?.shippedTags).toEqual([]);

      const priorAttemptPath = join(
        fx.repo,
        ".flume",
        "prior-attempts",
        "entry",
        `${slug}.json`,
      );
      expect(priorAttemptPath.length).toBeGreaterThan(260);
      // PriorAttemptStore.write's mkdir/writeFile landed the record instead of
      // throwing ENAMETOOLONG.
      expect(existsSync(priorAttemptPath)).toBe(true);

      new Baton(join(fx.repo, ".flume")).wake("build");
      const second = await dispatcher.tick();
      expect(second.result?.shippedTags).toEqual([tag]);

      // PriorAttemptStore.read actually decoded the deep-path record rather
      // than existsSync silently reporting "no prior attempt": the gate-revert
      // block, carrying the first gate's own failure message, lands in the
      // second attempt's rendered prompt.
      expect(prompts[1]).toContain("<prior-attempt>");
      expect(prompts[1]).toContain("boom said no");

      // PriorAttemptStore.clear removed the deep-path record after the clean
      // ship-and-merge.
      expect(existsSync(priorAttemptPath)).toBe(false);
    });

    // WORKTREE-WIN32-PATH-TOTAL-LIMIT (fresh create + stale cleanup)
    // retired: operator ruling on a real win32 host found `git worktree
    // add` itself refusing a worktree path around ~200 chars
    // ("fatal: '$GIT_DIR' too big"), below win32's ~260-char total-path
    // limit and unaffected by core.longpaths — the exact depth these two
    // cases drove the base to in order to exercise createWorktree's
    // deep-path handling. The claim they pinned (createWorktree succeeds
    // past 260 chars) is untestable through real fanout on win32; kept in
    // the suite the two cases would run zero-width on any other platform
    // (this describe block is win32-only), which is the vacuity the
    // "green verdict is non-vacuous" standard rules out rather than files.
  },
);

// Same deep-nesting shape as the win32 lane above, applied to the two remaining
// bare-join fs-call sites this file carried: loadChainModule's existence probe
// (the single fix point every chain-load caller reaches through) and the
// pendingDir reads/writes readPending, readPendingTolerant, and
// commitPendingUpdate share. Pre-fix, each silently misread a genuinely
// existing/writable path as absent past win32's ~260-char total-path limit
// instead of failing loud (.claude/rules/platform-facts.md "Windows MAX_PATH
// (~260 chars) breaks fs calls with no long component").
describe.runIf(process.platform === "win32")(
  "Dispatcher — loadChainModule/pendingDir win32 total-path limit (DISPATCHER-NAMESPACEDJOIN-WIN32-PATH-TOTAL-LIMIT)",
  () => {
    it("loadChainModule doesn't misread an existing chain.ts as absent when its resolved path exceeds win32's ~260-char limit", async () => {
      const base = await mkTempDir("flume-chain-w32-");
      try {
        const cfg = join(
          base,
          ...Array.from({ length: 6 }, (_, i) => `seg-${i}-`.padEnd(50, "x")),
        );
        await writeMinimalChain(cfg);

        const chainPath = join(cfg, "chain.ts");
        expect(chainPath.length).toBeGreaterThan(260);

        // Pre-fix, the bare-join existence probe here silently read this
        // chain.ts as absent and threw "chain config not found" even though
        // it genuinely exists.
        const mod = await loadChainModule(chainPaths(cfg));
        expect(mod.chain.phases).toHaveLength(1);
      } finally {
        await rm(base, { recursive: true, force: true });
      }
    });

    it("readPending/readPendingTolerant/commitPendingUpdate don't misread an existing or writable queue as absent when pendingDir exceeds win32's ~260-char limit", async () => {
      const dock = await mkTempDir("flume-dock-w32-");
      // An operator override outranks the chain's declared base
      // (`worktreesBase`, src/paths.ts), and the base below is load-bearing
      // here — clear it for the duration so the declaration governs.
      const savedOverride = process.env.FLUME_WORKTREES_DIR;
      delete process.env.FLUME_WORKTREES_DIR;
      try {
        const deepDock = join(
          dock,
          ...Array.from({ length: 6 }, (_, i) => `seg-${i}-`.padEnd(50, "x")),
        );
        const pendingDir = join(deepDock, "plan", "pending");
        await mkdir(pendingDir, { recursive: true });
        const entryFile = join(pendingDir, entryFileName("RELOC-W32"));
        await writeFile(
          entryFile,
          JSON.stringify(makeEntry("RELOC-W32", ["src/reloc-w32.ts"]), null, 2) +
            "\n",
          "utf8",
        );
        expect(entryFile.length).toBeGreaterThan(260);
        new Baton(deepDock).wake("build");

        // The deep path is `pendingDir`'s alone. The worktree base is
        // declared back onto the shallow dock: left at its default,
        // `<flumeDir>/worktrees/<slug>` under `deepDock`, `git worktree add`
        // refuses with `fatal: '$GIT_DIR' too big` around 200 chars — a limit
        // below MAX_PATH that `core.longpaths` does not lift and
        // `toNamespacedPath` cannot reach, because git builds that path
        // itself (`.claude/rules/platform-facts.md`, *`git worktree add`
        // refuses long paths on win32, below MAX_PATH*). The wave would ship
        // nothing and the case would red on its fixture rather than on the
        // `readPending`/`commitPendingUpdate` calls it names.
        const wtBase = join(dock, "wt");
        const phase = makePhase({ name: "build", concurrency: "fanout" });
        // The base rides the seam, as a real load reports it: `staticLoader`
        // never runs a chain's `worktreesBase` callback, so declaring one here
        // put the worktree back under the deep dock and the case walled on
        // `git worktree add` instead of the reads it names.
        const chain: Chain = { phases: [phase], humanOnly: [] };

        let observedCwd: string | undefined;
        const agent = fanoutAgent({
          "reloc-w32": (cwd) => {
            observedCwd = cwd;
            return writeAndCommit(
              cwd,
              "src/reloc-w32.ts",
              "reloc\n",
              "build(RELOC-W32): ship",
            );
          },
        });

        const dispatcher = new Dispatcher({
          chainLoader: staticLoader(chain, wtBase),
          repoRoot: fx.repo,
          configDir: fx.configDir,
          flumeDir: deepDock,
          agent,
          log: silent,
        });

        // Pre-fix, readPending's bare-join existsSync check on the
        // relocated pendingDir silently read it as absent — the pickable
        // entry vanished and the tick shipped nothing.
        const outcome = await dispatcher.tick();
        expect(outcome.result?.shippedTags).toEqual(["RELOC-W32"]);

        // commitPendingUpdate's own bare-join reads/writes (the no-op-diff
        // check and the rewrite itself) also landed at the deep path.
        const parsed = parsePendingQueue(readQueueOnDisk(deepDock, pendingDir) ?? []);
        expect(parsed.ok).toBe(true);
        if (parsed.ok) expect(parsed.entries).toEqual([]);
        // readPendingTolerant hits the same deep path for pendingAfter.
        expect(outcome.result?.pendingAfter).toEqual([]);
        // The wave really did run off the shallow base — the default one
        // under the deep dock never materialized.
        expect(observedCwd).toBe(join(wtBase, "reloc-w32"));
        expect(existsSync(join(deepDock, "worktrees"))).toBe(false);
      } finally {
        if (savedOverride === undefined) delete process.env.FLUME_WORKTREES_DIR;
        else process.env.FLUME_WORKTREES_DIR = savedOverride;
        await rm(dock, { recursive: true, force: true });
      }
    });
  },
);

describe("src/index.ts — ProvisionFailure/TerminalMisconfiguration barrel export (DISPATCHER-PROVISIONFAILURE-TERMINALMISCONFIG-UNEXPORTED)", () => {
  it("re-exports ProvisionFailure and TerminalMisconfiguration as named types a chain author can consume", () => {
    // The imported types (line 58, from src/index.ts rather than
    // src/Dispatcher.ts) are what a chain author would actually reach for to
    // type their own handling of TickVerdict.provisionFailures / TickOutcome
    // .terminal — if either drops from the barrel this fails tsc, not just
    // an LSP references check.
    const provisionFailure: ProvisionFailure = {
      tag: "SOME-ENTRY",
      quarantineKey: "some-entry@00112233aa",
      signature: "worktree-create-failed",
      message: "git worktree add failed: ...",
    };
    const terminalMisconfiguration: TerminalMisconfiguration = {
      kind: "orphaned-awake",
      phases: ["build"],
    };

    expect(provisionFailure.tag).toBe("SOME-ENTRY");
    expect(terminalMisconfiguration.kind).toBe("orphaned-awake");
  });
});

describe("src/index.ts — NoCommitMode barrel export (PROMPT-NOCOMMITMODE-UNEXPORTED)", () => {
  it("re-exports NoCommitMode as a named type a chain author can consume", () => {
    // The imported type (line 65, from src/index.ts rather than
    // src/Prompt.ts) is what a chain author would actually reach for to
    // type their own handling of TickVerdict.noCommit / TickOutcome.noCommit
    // / TickResult.noCommit — if it drops from the barrel this fails tsc,
    // not just an LSP references check.
    const noCommit: NoCommitMode = "gate-revert";

    expect(noCommit).toBe("gate-revert");
  });
});

describe("src/index.ts — PriorAttemptKeyspace barrel export (INDEX-EXPORTS-ORPHANED-TYPES)", () => {
  it("re-exports PriorAttemptKeyspace as a named type a chain author can consume", () => {
    // The imported type comes from src/index.ts rather than src/Prompt.ts,
    // so it is what a chain author would actually reach for to type their
    // own handling of a PriorAttempt's .key — if it drops from the barrel
    // this fails tsc, not just an LSP references check.
    const entryKeyed: PriorAttemptKeyspace = "entry";
    const phaseKeyed: PriorAttemptKeyspace = "phase";

    expect([entryKeyed, phaseKeyed]).toEqual(["entry", "phase"]);
  });
});

describe("src/index.ts — QuarantinedTag barrel export (INDEX-EXPORTS-ORPHANED-TYPES)", () => {
  it("re-exports QuarantinedTag as a named type a chain author can consume", () => {
    // The imported type comes from src/index.ts rather than src/Phase.ts, so
    // it is what a chain author would actually reach for to type their own
    // handling of TickResult.quarantinedTags — if it drops from the barrel
    // this fails tsc, not just an LSP references check.
    const held: QuarantinedTag = {
      tag: "SOME-ENTRY",
      key: "some-entry@00112233aa",
    };

    expect(held.tag).toBe("SOME-ENTRY");
    expect(held.key).toBe("some-entry@00112233aa");
  });
});

/**
 * `GateContext.assignment` (`src/Gate.ts`) — what a span was provisioned for,
 * as one value. A span is one *session's*: a `work` entry and its steps,
 * fenced to the union of their `files` (`declaredPaths`,
 * `src/PendingSchema.ts`). The entry and the steps were two optional fields,
 * so a leg could state one and drop the other and a gate handed that could
 * not tell an undecomposed entry from a context that never answered
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * Driven through the real wave at both stages rather than over a hand-built
 * context: what is claimed is that the *dispatcher* states the session it
 * already resolved for the fence, which a fixture composing the field itself
 * would not pin (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*).
 */
describe("GateContext.assignment — the gated span's own session (spec/chain.md 'What a gate receives')", () => {
  /** A step of `parent`, declaring its own file like any other entry. */
  const step = (tag: string, parent: string, path: string): PendingEntry => ({
    ...makeEntry(tag, [path]),
    kind: "step",
    parent,
  });

  /**
   * One probe gate per stage, recording what each context said about the
   * session's assignment — the entry and its steps together, because they
   * arrive as one value or not at all.
   */
  type Said = { entry: string | null; steps: string[] | null };
  const capture = (
    when: "afterCommit" | "afterMerge",
    seen: Record<string, Said>,
  ): Gate => ({
    name: `assignment-${when}`,
    when,
    async run(ctx) {
      seen[when] = {
        entry: ctx.assignment?.entry.tag ?? null,
        steps: ctx.assignment
          ? ctx.assignment.steps.map((e) => e.tag)
          : null,
      };
      return { ok: true, message: "seen" };
    },
  });

  it("a gate reads its entry and that entry's steps from one assignment", async () => {
    await writePending(fx.repo, [
      makeEntry("STEPPED-WORK", ["src/work.ts"]),
      step("STEPPED-ONE", "STEPPED-WORK", "src/one.ts"),
      step("STEPPED-TWO", "STEPPED-WORK", "src/two.ts"),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const seen: Record<string, Said> = {};
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [capture("afterCommit", seen), capture("afterMerge", seen)],
    });
    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "stepped-work": (cwd) =>
          writeAndCommit(cwd, "src/one.ts", "one\n", "build: the step's file"),
      }),
      log: silent,
    }).tick();

    // Non-vacuity: the span landed, so both stages really ran over a commit
    // rather than the keys below being an unreached context's defaults.
    expect(outcome.result?.committed).toBe(true);
    // The entry the wave provisioned and the steps as the queue listing held
    // them, off the one value — at both stages, since a chain gate judging a
    // declaration may sit at either. Sorted: which order the listing returned
    // them in is the queue's fact, not this claim's.
    const stepsAt = (when: string): string[] =>
      [...(seen[when]?.steps ?? [])].sort();
    expect(seen["afterCommit"]?.entry).toBe("STEPPED-WORK");
    expect(seen["afterMerge"]?.entry).toBe("STEPPED-WORK");
    expect(stepsAt("afterCommit")).toEqual(["STEPPED-ONE", "STEPPED-TWO"]);
    expect(stepsAt("afterMerge")).toEqual(["STEPPED-ONE", "STEPPED-TWO"]);
  });

  it("a singleton tick's gate context carries no assignment", async () => {
    // The armed half first: a fanout stage over an undecomposed entry states
    // the value with an empty step list, so "no assignment" below is the
    // *absence* of the key rather than the shape every context has
    // (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*).
    await writePending(fx.repo, [makeEntry("UNDECOMPOSED", ["src/u.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const atFanout: Record<string, Said> = {};
    const fanout = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [capture("afterCommit", atFanout), capture("afterMerge", atFanout)],
    });
    const wave = await new Dispatcher({
      chainLoader: staticLoader({ phases: [fanout], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        undecomposed: (cwd) =>
          writeAndCommit(cwd, "src/u.ts", "u\n", "build: u"),
      }),
      log: silent,
    }).tick();
    expect(wave.result?.committed).toBe(true);
    expect(atFanout["afterCommit"]).toEqual({
      entry: "UNDECOMPOSED",
      steps: [],
    });
    expect(atFanout["afterMerge"]).toEqual({
      entry: "UNDECOMPOSED",
      steps: [],
    });

    // And the singleton: no entry and no steps, because there is no
    // assignment — the key is absent, which is the fact a gate branches on,
    // and one key rather than two, so a gate cannot be handed half of one.
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const atSingleton: Record<string, Said> = {};
    const singleton = makePhase({
      name: "plan",
      concurrency: "singleton",
      gates: [
        capture("afterCommit", atSingleton),
        capture("afterMerge", atSingleton),
      ],
    });
    const tick = await new Dispatcher({
      chainLoader: staticLoader({ phases: [singleton], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/p.ts", "p\n", "plan: p");
      }),
      log: silent,
    }).tick();
    expect(tick.result?.committed).toBe(true);
    expect(atSingleton["afterCommit"]).toEqual({ entry: null, steps: null });
    expect(atSingleton["afterMerge"]).toEqual({ entry: null, steps: null });
  });
});

describe("not-shipped PriorAttempt — the chain's empty `shipped` list on the channel `TickContext.priorAttempts` already carries (spec/loop.md 'Prior-outcome feedback to the retrying tick')", () => {
  /**
   * A declined commit leaves the entry queued, so its next tick is a retry —
   * and before this, the only trace was the verdict log, which a chain could
   * reach only by re-deriving "was the last attempt declined" from history.
   * The record carries what the engine already held at the ship decision (the
   * merged sha, the commit's paths) and no reason: the predicate named no tag,
   * and the engine holds no vocabulary for why.
   */
  it("an empty `shipped` list leaves a `not-shipped` prior-attempt record under the entry's key, carrying the merged sha and touched paths", async () => {
    await writePending(fx.repo, [
      makeEntry("DECLINED-ONCE", ["src/declined.ts"]),
    ]);
    const flumeDir = join(fx.repo, ".flume");
    new Baton(flumeDir).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shipped: () => [],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "declined-once": (cwd) =>
          writeAndCommit(
            cwd,
            "src/declined.ts",
            "landed\n",
            "build(DECLINED-ONCE): land it",
          ),
      }),
      log: silent,
    });

    const beforeTick = await head(fx.repo);
    const outcome = await dispatcher.tick();
    const trunkTip = await head(fx.repo);

    // Non-vacuity: the leg under test really ran — the span reached trunk
    // through its fast-forward (no ledger commit follows a wave that shipped
    // nothing) and the chain's predicate declined it.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(outcome.verdict?.mergeOutcomes).toEqual([
      {
        entryTag: "DECLINED-ONCE",
        outcome: "not-shipped",
        baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
        headSha: trunkTip,
      },
    ]);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "DECLINED-ONCE",
    ]);

    const record = JSON.parse(
      await readFile(priorAttemptPath(flumeDir, entryRef("DECLINED-ONCE")), "utf8"),
    ) as Record<string, unknown>;
    expect(record.mode).toBe("not-shipped");
    expect(record.mergedSha).toBe(trunkTip);
    expect(record.touchedPaths).toEqual(["src/declined.ts"]);
    expect(beforeTick).not.toBe(trunkTip);
    // Anchored like every other variant (spec/loop.md "Every record is
    // anchored"), and carrying nothing else: the exact key set is the pin on
    // "no reason vocabulary" — a `reason`/`why` field cannot appear without
    // failing here.
    expect(Object.keys(record).sort()).toEqual([
      "at",
      "declaredAs",
      "headSha",
      "key",
      "keyedAs",
      "mergedSha",
      "mode",
      "touchedPaths",
    ]);
    expect(record.key).toBe("entry");
    expect(record.keyedAs).toBe(slugify("DECLINED-ONCE"));
    expect(record.declaredAs).toBe(
      entryDeclaredKey((readPendingFromDisk(fx.repo))[0]!),
    );
    // The anchor is trunk as it stood when the record was written, which is
    // inside the candidate's window and so before the fast-forward that
    // carried the span — `mergedSha` above is the span's own commit.
    expect(record.headSha).toBe(beforeTick);
  });

  it("the next tick's `TickContext.priorAttempts` carries it, and a later clean ship clears the slot", async () => {
    await writePending(fx.repo, [
      makeEntry("DECLINED-THEN-SHIPS", ["src/twice.ts"]),
    ]);
    const flumeDir = join(fx.repo, ".flume");
    const baton = new Baton(flumeDir);
    baton.wake("build");

    let decline = true;
    const seen: Array<ReadonlyMap<string, PriorAttempt> | undefined> = [];
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      promptArgs: (ctx) => {
        seen.push(ctx.priorAttempts);
        return {};
      },
      shipped: ({ entry }) => (decline ? [] : [entry.tag]),
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const prompts: string[] = [];
    const agent: Agent = {
      name: "declines-then-ships",
      async invoke(inv) {
        prompts.push(inv.prompt);
        await writeAndCommit(
          inv.cwd,
          "src/twice.ts",
          `attempt-${prompts.length}\n`,
          "build(DECLINED-THEN-SHIPS): land it",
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

    const beforeFirst = await head(fx.repo);
    await dispatcher.tick(); // attempt 1 → landed, declined
    const declinedSha = await head(fx.repo);
    // The entry the first attempt was declined over is still in the queue,
    // declared exactly as it was — the key the record below stands against.
    const stillQueued = readPendingFromDisk(fx.repo);
    expect(stillQueued.map((e) => e.tag)).toEqual(["DECLINED-THEN-SHIPS"]);
    baton.wake("build"); // re-wake (handoff () => [] slept it)
    decline = false;
    const second = await dispatcher.tick(); // attempt 2 → ships clean

    expect(prompts).toHaveLength(2);
    // No false signal on the first attempt — neither on the hook's map nor
    // in the rendered prompt.
    expect(seen[0]?.has(`entry:${slugify("DECLINED-THEN-SHIPS")}`)).toBe(false);
    expect(prompts[0]).not.toContain("<prior-attempt>");

    // The retry reads the fact off `TickContext.priorAttempts` — no verdict
    // log, no directory walk of its own.
    const carried = seen[1]?.get(`entry:${slugify("DECLINED-THEN-SHIPS")}`);
    expect(carried).toEqual({
      mode: "not-shipped",
      mergedSha: declinedSha,
      touchedPaths: ["src/twice.ts"],
      key: "entry",
      keyedAs: slugify("DECLINED-THEN-SHIPS"),
      declaredAs: entryDeclaredKey(stillQueued[0]!),
      // Anchored on trunk as it stood when the record was written — inside
      // the candidate's window, so before the fast-forward that carried the
      // span to `mergedSha`.
      headSha: beforeFirst,
      at: expect.any(String),
    });
    // …and the same record renders into the retry's prompt.
    expect(prompts[1]).toContain("<prior-attempt>");
    expect(prompts[1]).toContain(`Landed commit: ${declinedSha}`);
    expect(prompts[1]).toContain("src/twice.ts");

    // A clean ship clears the slot by the existing shipped-entry path.
    expect(second.result?.shippedTags).toEqual(["DECLINED-THEN-SHIPS"]);
    expect(
      existsSync(priorAttemptPath(flumeDir, entryRef("DECLINED-THEN-SHIPS"))),
    ).toBe(false);
  });

  /**
   * Agreement pin (.claude/rules/engineering.md "A seam gate reads what the
   * real writer wrote"): the verdict handed to `superviseLoop` is the one a
   * real declined wave produced, not a fixture. A chain declining a landed
   * commit is that chain's verdict, never a failure of the tick that produced
   * it — the same reason `clean-exit` stays out of the errored derivation.
   */
  it("a run whose only no-commit fact is `not-shipped` is not derived as errored", async () => {
    await writePending(fx.repo, [
      makeEntry("DECLINED-RUN", ["src/declined-run.ts"]),
    ]);
    const flumeDir = join(fx.repo, ".flume");
    const baton = new Baton(flumeDir);
    baton.wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shipped: () => [],
    });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "declined-run": (cwd) =>
          writeAndCommit(
            cwd,
            "src/declined-run.ts",
            "landed\n",
            "build(DECLINED-RUN): land it",
          ),
      }),
      log: silent,
    });

    const verdict = (await dispatcher.tick()).verdict;
    expect(verdict).toBeDefined();
    // Non-vacuity: this run's only queue-unchanged fact is the decline —
    // nothing shipped, no no-commit mode, and no provision-, render-, merge-,
    // gate-, ship- or platform-stage failure for the derivation to key off instead —
    // every stage a verdict can carry, the exit stage being the supervisor's
    // own reading of a child that wrote none. The whole
    // roster is asserted, not the three a reader happens to reach for: a
    // stage left unasserted is one the derivation could have keyed off
    // unseen (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*).
    expect(verdict!.shippedTags).toEqual([]);
    expect(verdict!.committed).toBe(false);
    expect(verdict!.mergeOutcomes.map((m) => m.outcome)).toEqual([
      "not-shipped",
    ]);
    expect(verdict!.noCommit).toBeUndefined();
    expect(verdict!.provisionFailures ?? []).toEqual([]);
    expect(verdict!.renderFailures ?? []).toEqual([]);
    expect(verdict!.mergeFailures ?? []).toEqual([]);
    expect(verdict!.gateFailures ?? []).toEqual([]);
    expect(verdict!.platformFailures ?? []).toEqual([]);
    // The stage this case is nearest to: the predicate *returned* `false`, so
    // the ship stage records nothing and the decline is the whole fact.
    expect(verdict!.shipFailures ?? []).toEqual([]);

    baton.wake("build");
    const res = await superviseLoop({
      repoRoot: fx.repo,
      tickBudget: 3,
      runTick: async () => {
        await writeTickVerdict(flumeDir, verdict!);
        baton.sleep("build");
        return { exitCode: 0 };
      },
      log: silent,
    });

    expect(res.ticks).toBe(1);
    expect(res.erroredTicks).toEqual([]);
    expect(loopExitCode(res)).toBe(0);
  });
});

/**
 * spec/loop.md "The tick verdict — one facts artifact": a span row's two shas
 * are the operator's facts — a span parked, refused or walled after its gates
 * passed is carryable by hand from the verdict alone, while the entry stays
 * pending and re-runs its agent. `headSha` alone cannot carry it: a span
 * may hold several commits (spec/loop.md "The check is ancestry, and N
 * commits are completion"), so picking its head re-applies the last commit
 * and loses the rest. Both tests below therefore prove the by-hand carry by
 * actually replaying `baseSha..headSha` onto trunk after the tick tore the
 * worktree down, and both drive a two-commit span so the replay is
 * load-bearing.
 */
describe("TickVerdict span rows — base beside head", () => {
  /** `git rev-list --count base..head` in `repo`. */
  async function spanLength(
    repo: string,
    base: string,
    head: string,
  ): Promise<number> {
    const { stdout } = await exec(
      "git",
      ["rev-list", "--count", `${base}..${head}`],
      { cwd: repo },
    );
    return Number(stdout.trim());
  }

  it("a fanout entry's span row carries the base it branched from beside its head sha", async () => {
    await writePending(fx.repo, [makeEntry("SPAN-BASE", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const preHead = await head(fx.repo);

    // Two commits: the entry's declared file, then one outside its scope —
    // the whole span is gated, so the writable-paths gate reverts both.
    const agent = fanoutAgent({
      "span-base": async (cwd) => {
        await writeAndCommit(cwd, "src/a.ts", "a\n", "build(SPAN-BASE): one");
        await writeAndCommit(
          cwd,
          "src/stray.ts",
          "stray\n",
          "build(SPAN-BASE): two",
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

    // Non-vacuity: the reverted-span leg really ran — nothing shipped, and
    // neither file reached trunk on the entry's own commits.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(false);
    expect(existsSync(join(fx.repo, "src", "stray.ts"))).toBe(false);

    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.entryTag).toBe("SPAN-BASE");
    expect(row.outcome).toBe("afterCommit-reverted");
    // The base is the tip the worktree branched from — trunk as it stood
    // when the entry was provisioned, not the head's parent.
    expect(row.baseSha).toBe(preHead);
    expect(row.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(row.headSha).not.toBe(row.baseSha);
    // Two commits, so `headSha` alone would recover only the second.
    expect(await spanLength(fx.repo, row.baseSha!, row.headSha!)).toBe(2);

    // Recovery: the worktree and its branch are gone, but the span replays
    // from the verdict's two shas alone — no agent re-run.
    expect(existsSync(join(fx.repo, ".flume", "worktrees", "span-base"))).toBe(
      false,
    );
    await exec("git", ["cherry-pick", `${row.baseSha}..${row.headSha}`], {
      cwd: fx.repo,
    });
    expect(await readFile(join(fx.repo, "src", "a.ts"), "utf8")).toBe("a\n");
    expect(await readFile(join(fx.repo, "src", "stray.ts"), "utf8")).toBe(
      "stray\n",
    );
  });

  it("a singleton tick reverted by an afterCommit gate leaves a span row naming both shas", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      writablePaths: ["src/**"],
    });
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const preHead = await head(fx.repo);

    const agent = singleAgent(async (cwd) => {
      await writeAndCommit(cwd, "src/plan-a.ts", "a\n", "plan: one");
      await writeAndCommit(cwd, "outside/b.ts", "b\n", "plan: two");
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the gate really reverted a real commit — the tick is a
    // gate-revert, nothing landed on trunk, and `commitSha` (set only on a
    // clean ship) is exactly the field that cannot carry the sha here.
    expect(outcome.noCommit).toBe("gate-revert");
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.commitSha).toBeUndefined();
    expect(await head(fx.repo)).toBe(preHead);
    expect(existsSync(join(fx.repo, "src", "plan-a.ts"))).toBe(false);

    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    // No entry to name — the verdict's own `phaseName` already says which
    // phase this span belongs to.
    expect(row.entryTag).toBeUndefined();
    expect(outcome.verdict?.phaseName).toBe("plan");
    expect(row.outcome).toBe("afterCommit-reverted");
    expect(row.footprint?.sort()).toEqual(["outside/b.ts", "src/plan-a.ts"]);
    expect(row.baseSha).toBe(preHead);
    expect(row.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(row.headSha).not.toBe(row.baseSha);
    expect(await spanLength(fx.repo, row.baseSha!, row.headSha!)).toBe(2);

    await exec("git", ["cherry-pick", `${row.baseSha}..${row.headSha}`], {
      cwd: fx.repo,
    });
    expect(await readFile(join(fx.repo, "src/plan-a.ts"), "utf8")).toBe("a\n");
    expect(await readFile(join(fx.repo, "outside/b.ts"), "utf8")).toBe("b\n");
  });
});

// `existsSync` collapsed every stat failure to `false`, so a queue that is on
// disk but unlistable read as absent and `pendingAfter` came back looking
// like a drained queue with nothing said — and a chain hibernates off exactly
// that (`.flume/chain.ts`: `pickableAfter.length > 0`). The listing now splits
// ENOENT from the rest (`readQueueOnDisk`, src/pendingLedger.ts); this reader
// cannot refuse the way its strict twin does — it runs after the tick's work
// landed, so a throw would lose the TickResult — so it announces, then
// degrades, exactly as the parse branch beside it already did.
describe("Dispatcher — a queue the post-tick re-read cannot resolve is loud", () => {
  /**
   * The vacuity guard both cases below take: the queue the re-read failed
   * over really holds its entry at the tip, so the `[]` each asserts is a
   * degradation and not the truth about this repo's queue.
   */
  async function expectTipQueue(tags: string[]): Promise<void> {
    const files = await readQueueAtRef(fx.repo, "HEAD", ".flume/plan/pending");
    const tipPending = parsePendingQueue(files ?? []);
    expect(tipPending.ok).toBe(true);
    if (tipPending.ok) {
      expect(tipPending.entries.map((e) => e.tag)).toEqual(tags);
    }
  }

  it("readPendingTolerant warns naming the listing error when the queue directory is present but unlistable", async () => {
    await writePending(fx.repo, [makeEntry("PTSL-A", ["src/ptsl-a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const pendingDir = join(fx.repo, ".flume", "plan", "pending");
    const warnings: string[] = [];

    // Broken mid-tick, not before it: the strict decide-read resolves the
    // committed tip rather than the tree (spec/pending.md "Dispatch reads
    // come from the tip, not the tree"), so the tick still dispatches over a
    // real queue and only the post-tick disk re-read meets the bad path. The
    // agent commits nothing, so no cherry-pick range opens over the dirtied
    // trunk — the re-read is the only thing under test here.
    const agent: Agent = {
      name: "breaks-the-queue-path",
      async invoke() {
        await rm(pendingDir, { recursive: true });
        // ELOOP — present, unlistable. Not a permission bit: a root-run
        // test would bypass that.
        await symlink(basename(pendingDir), pendingDir);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
    });

    const outcome = await dispatcher.tick();

    await expectTipQueue(["PTSL-A"]);

    expect(warnings).toContainEqual(
      expect.stringMatching(
        /plan\/pending could not be read \(.*ELOOP/,
      ),
    );
    // Declared degradation, not a refusal: the TickResult still lands, and
    // the empty queue it reports is the thing the warn above accounts for.
    expect(outcome.result).toBeDefined();
    expect(outcome.result?.pendingAfter).toEqual([]);
    expect(outcome.result?.pickableAfter).toEqual([]);
  });

  // The listing catch above was the first half: past it the per-file read
  // was bare, so an entry the listing names but nothing can read — a
  // directory at the name, a mode denying the file itself, a delete racing
  // the listing — threw out of a reader that runs after the tick's work
  // landed, losing the TickResult the strict twin deliberately cannot lose.
  it("readPendingTolerant warns and reports an empty pendingAfter when an entry file lists but cannot be read", async () => {
    await writePending(fx.repo, [makeEntry("PTRD-A", ["src/ptrd-a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const pendingDir = join(fx.repo, ".flume", "plan", "pending");
    const entryPath = join(pendingDir, entryFileName("PTRD-A"));
    const warnings: string[] = [];

    // Same mid-tick timing as the ELOOP case: the strict decide-read comes
    // from the committed tip, so only the post-tick disk re-read meets the
    // bad path, and the agent commits nothing.
    const agent: Agent = {
      name: "breaks-the-queue-file",
      async invoke() {
        await rm(entryPath);
        // ELOOP — lists fine, reads never. Not a permission bit (a root-run
        // test would bypass one) and not a directory either: the listing
        // skips a subdirectory by contract, so it would never reach the read
        // this case is about.
        await symlink(basename(entryPath), entryPath);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const phase = makePhase({ name: "plan", concurrency: "singleton" });
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
    });

    const outcome = await dispatcher.tick();

    await expectTipQueue(["PTRD-A"]);
    // The directory really listed — the listing branch beside this one is
    // not what fired, the per-file read is.
    expect(existsSync(pendingDir)).toBe(true);
    expect(readdirSync(pendingDir)).toContain(entryFileName("PTRD-A"));

    expect(warnings).toContainEqual(
      expect.stringMatching(/plan\/pending could not be read \(.*ELOOP/),
    );
    // Declared degradation, not a refusal: the TickResult still lands, and
    // the empty queue it reports is the thing the warn above accounts for.
    expect(outcome.result).toBeDefined();
    expect(outcome.result?.pendingAfter).toEqual([]);
    expect(outcome.result?.pickableAfter).toEqual([]);
  });
});

// ---------- promptPath is an address, not a path beneath the chain ----------

describe('phase.promptPath resolves against configDir (spec/chain.md "Chain residency")', () => {
  let fx: Fixture;
  /** A package-shaped directory outside the chain, holding a shipped prompt. */
  let pkg: string;
  /** Absolute path of the prompt that package ships. */
  let shipped: string;

  beforeEach(async () => {
    fx = await makeFixture();
    pkg = await mkTempDir("flume-prompt-pkg-");
    shipped = join(pkg, "prompts", "shipped.md");
    await mkdir(dirname(shipped), { recursive: true });
    await writeFile(shipped, "shipped-by-the-package\n", "utf8");
  });

  afterEach(async () => {
    await fx.cleanup();
    await rm(pkg, { recursive: true, force: true });
  });

  it("a singleton tick reads an absolute promptPath as the prompt file's address", async () => {
    // Vacuity guard: the address really is outside the chain, so joining it
    // beneath configDir could only miss.
    expect(relative(fx.configDir, shipped).startsWith("..")).toBe(true);

    new Baton(join(fx.repo, ".flume")).wake("plan");
    const chain: Chain = {
      phases: [
        makePhase({ name: "plan", concurrency: "singleton", promptPath: shipped }),
      ],
      humanOnly: [],
    };

    const prompts: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "captures-prompt",
        async invoke(inv) {
          prompts.push(inv.prompt);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.declined).toBeFalsy();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("shipped-by-the-package");
  });

  it("a fanout tick reads an absolute promptPath as the prompt file's address", async () => {
    expect(relative(fx.configDir, shipped).startsWith("..")).toBe(true);

    await writePending(fx.repo, [makeEntry("ADDR-A", ["src/a.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const chain: Chain = {
      phases: [
        makePhase({ name: "build", concurrency: "fanout", promptPath: shipped }),
      ],
      humanOnly: [],
    };

    const prompts: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "captures-prompt-per-entry",
        async invoke(inv) {
          prompts.push(inv.prompt);
          await writeAndCommit(inv.cwd, "src/a.ts", "a\n", "build: a");
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
      maxParallel: 2,
    });

    const outcome = await dispatcher.tick();
    expect(outcome.result?.shippedTags).toEqual(["ADDR-A"]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("shipped-by-the-package");
  });

  it("a relative promptPath resolves beneath the chain's config directory", async () => {
    // The same basename exists inside the chain and inside the package; a
    // relative promptPath must find the chain's copy, never the address.
    await mkdir(join(fx.configDir, "prompts"), { recursive: true });
    await writeFile(
      join(fx.configDir, "prompts", "shipped.md"),
      "authored-beside-the-chain\n",
      "utf8",
    );

    new Baton(join(fx.repo, ".flume")).wake("plan");
    const chain: Chain = {
      phases: [
        makePhase({
          name: "plan",
          concurrency: "singleton",
          promptPath: join("prompts", "shipped.md"),
        }),
      ],
      humanOnly: [],
    };

    const prompts: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "captures-prompt",
        async invoke(inv) {
          prompts.push(inv.prompt);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
    });

    await dispatcher.tick();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("authored-beside-the-chain");
    expect(prompts[0]).not.toContain("shipped-by-the-package");
  });
});

// ---------- a declared prompt file that will not read
// (`.claude/rules/engineering.md`, *Loud or nothing*) ----------

describe("Dispatcher — a phase whose declared prompt file will not read", () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await makeFixture();
  });

  afterEach(async () => {
    await fx.cleanup();
  });

  it("a tick whose phase declares an absent prompt file reports both paths and invokes no agent", async () => {
    const absent = join(fx.configDir, "prompts", "absent.md");
    // Vacuity guard: the address really is empty, so the load below can only
    // refuse — and the refusal is the address's, not a config dir that never
    // materialized.
    expect(existsSync(fx.configDir)).toBe(true);
    expect(existsSync(absent)).toBe(false);

    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");
    const chain: Chain = {
      phases: [
        makePhase({
          name: "plan",
          concurrency: "singleton",
          promptPath: join("prompts", "absent.md"),
        }),
      ],
      humanOnly: [],
    };

    const invocations: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "never-invoked",
        async invoke(inv) {
          invocations.push(inv.prompt);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
    });

    const outcome = await dispatcher.tick();
    // The fact, not a stack: the phase that was selected, the address the
    // chain declared, and what it resolved to.
    expect(outcome.failed).toBe(true);
    expect(outcome.phaseName).toBe("plan");
    expect(outcome.promptUnreadable).toEqual({
      promptPath: join("prompts", "absent.md"),
      resolvedPath: absent,
    });
    // Before the invocation and before the sleep: no agent was paid for, and
    // the phase still owes the work this tick did not do.
    expect(invocations).toEqual([]);
    expect(outcome.awakeAfter).toEqual(["plan"]);
    expect(baton.isAwake("plan")).toBe(true);
    // And the classification a verb reads off it is the mount-dead one
    // `flume render` already gives the same chain (`src/cliVerdict.ts`).
    expect(tickExitCode(outcome)).toBe(EX_MOUNT_DEAD);
  });

  it("Dispatcher.render over the same phase refuses with the load's own class", async () => {
    const absent = join(fx.configDir, "prompts", "absent.md");
    expect(existsSync(absent)).toBe(false);

    const chain: Chain = {
      phases: [
        makePhase({
          name: "plan",
          concurrency: "singleton",
          promptPath: join("prompts", "absent.md"),
        }),
      ],
      humanOnly: [],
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

    // The same load, the same class — which is what lets `flume render`'s
    // declared bound stay a statement rather than a read of an errno's prose.
    const wall = await dispatcher
      .render({ phase: "plan" })
      .then(() => undefined, (err: unknown) => err);
    expect(wall).toBeInstanceOf(PromptTemplateUnreadableError);

    // And the pair a caller reports it by, off the class rather than scraped
    // back out of the message. The annotation is the barrel-export pin above:
    // the name has to resolve from the package entry point for a caller to
    // hold the wall at all.
    const named = wall as PromptTemplateUnreadableFromEntry;
    expect(named.promptPath).toBe(join("prompts", "absent.md"));
    expect(named.resolvedPath).toBe(absent);
  });
});


// ---------- a hook that throws (spec/chain.md "What a hook receives")
// ----------

describe("Dispatcher — a hook that throws is answered the way its sibling seam already answers", () => {
  /** What each hook raises instead of returning. */
  const BOOM = "hook read a half-written file";

  /**
   * Every `render-refused` prior-attempt record under `<flumeDir>/
   * prior-attempts/`, by filename stem — the durable channel a refused tick
   * leaves for its retry. Read off disk rather than off the outcome, because
   * "persisted as for any other render refusal" is a claim about the file.
   */
  async function renderRefusedRecords(
    repo: string,
  ): Promise<Map<string, { mode: string; failures: string }>> {
    const root = priorAttemptsDir(join(repo, ".flume"));
    const out = new Map<string, { mode: string; failures: string }>();
    // Both keyspaces: a hook refusal is persisted for a singleton phase and
    // for a fanout entry alike, and each lands under its own directory.
    for (const keyspace of ["entry", "phase"]) {
      const dir = join(root, keyspace);
      if (!existsSync(dir)) continue;
      for (const name of (await readdir(dir)).sort()) {
        const rec = JSON.parse(await readFile(join(dir, name), "utf8")) as {
          mode: string;
          failures: string;
        };
        if (rec.mode === "render-refused") out.set(basename(name, ".json"), rec);
      }
    }
    return out;
  }

  it("a throwing promptArgs is a render-refused no-commit outcome", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      promptArgs: () => {
        throw new Error(BOOM);
      },
    });

    const prompts: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "must-not-run-while-promptargs-throws",
        async invoke(inv) {
          prompts.push(inv.prompt);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
    });

    const preHead = await head(fx.repo);
    const outcome = await dispatcher.tick();

    // Non-vacuity (.claude/rules/engineering.md "A green verdict is proven
    // non-vacuous"): the phase really ran — the tick reached a result rather
    // than hibernating past the seam under test.
    expect(outcome.hibernated).toBe(false);
    expect(outcome.result?.phaseName).toBe("plan");

    // The prompt never resolved, so the agent was never invoked.
    expect(prompts).toHaveLength(0);
    expect(outcome.noCommit).toBe("render-refused");
    expect(outcome.result?.committed).toBe(false);
    expect(await head(fx.repo)).toBe(preHead);

    // The verdict is written and the bookkeeping is complete — the whole
    // point of answering the throw instead of losing the tick.
    expect(outcome.verdict?.noCommit).toBe("render-refused");
    expect(outcome.verdict?.committed).toBe(false);
    expect(outcome.verdict?.shippedTags).toEqual([]);
    expect(outcome.verdict?.headSha).toBe(preHead);

    // …and the record is the one any other render refusal persists, naming
    // the hook and the frame that raised so the retry is not blind.
    const records = await renderRefusedRecords(fx.repo);
    expect([...records.keys()]).toEqual(["plan"]);
    const failures = records.get("plan")!.failures;
    expect(failures).toContain("promptArgs hook threw");
    expect(failures).toContain(BOOM);
    expect(failures).toContain("DispatcherChain.test.ts");
  });

  it("a throwing shouldRun refuses the tick rather than declining it", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      shouldRun: () => {
        throw new Error(BOOM);
      },
    });

    const prompts: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "must-not-run-while-shouldrun-throws",
        async invoke(inv) {
          prompts.push(inv.prompt);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
    });

    const preHead = await head(fx.repo);
    const outcome = await dispatcher.tick();

    // Non-vacuity: the phase really ran, so the consult really happened.
    expect(outcome.hibernated).toBe(false);
    expect(outcome.result?.phaseName).toBe("plan");
    expect(prompts).toHaveLength(0);

    // The distinction under test: a hook that could not decide has not
    // decided to skip, so the verdict records a refusal and *not* a decline
    // the chain never reached.
    expect(outcome.declined).toBeUndefined();
    expect(outcome.verdict?.declined).toBeUndefined();
    expect(outcome.noCommit).toBe("render-refused");
    expect(outcome.result?.noCommit).toBe("render-refused");
    expect(outcome.verdict?.noCommit).toBe("render-refused");

    // Verdict written, bookkeeping complete, nothing on trunk.
    expect(outcome.verdict?.committed).toBe(false);
    expect(outcome.verdict?.headSha).toBe(preHead);
    expect(await head(fx.repo)).toBe(preHead);

    const records = await renderRefusedRecords(fx.repo);
    expect([...records.keys()]).toEqual(["plan"]);
    expect(records.get("plan")!.failures).toContain("shouldRun hook threw");
    expect(records.get("plan")!.failures).toContain(BOOM);
  });

  it("a declining shouldRun is still a decline, not a refusal", async () => {
    // The other direction of the pin above: the guard added for the throw
    // leaves the returned `false` exactly where it was.
    new Baton(join(fx.repo, ".flume")).wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      shouldRun: () => false,
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async () => {}),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    expect(outcome.declined).toBe(true);
    expect(outcome.verdict?.declined).toBe(true);
    expect(outcome.noCommit).toBeUndefined();
    expect(await renderRefusedRecords(fx.repo)).toEqual(new Map());
  });

  it("the fanout copies of both pre-invocation seams answer a throw the same way", async () => {
    // One guard per seam, reached by both concurrencies
    // (.claude/rules/engineering.md "The fix lands at the mechanism"): the same
    // throw isolates one entry here exactly as it refuses the singleton tick
    // above.
    await writePending(fx.repo, [
      makeEntry("SHOULDRUN-THROWS", ["src/a.ts"]),
      makeEntry("PROMPTARGS-THROWS", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shouldRun: (ctx) => {
        if (ctx.assignedEntry?.tag === "SHOULDRUN-THROWS") throw new Error(BOOM);
        return true;
      },
      promptArgs: (ctx) => {
        if (ctx.assignedEntry?.tag === "PROMPTARGS-THROWS") throw new Error(BOOM);
        return {};
      },
    });

    const prompts: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "must-not-run-for-either-entry",
        async invoke(inv) {
          prompts.push(inv.prompt);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the wave really provisioned both entries, so both seams
    // were really reached.
    expect(outcome.verdict?.tags?.sort()).toEqual([
      "PROMPTARGS-THROWS",
      "SHOULDRUN-THROWS",
    ]);
    expect(prompts).toHaveLength(0);
    expect(outcome.noCommit).toBe("render-refused");
    expect(outcome.declined).toBeUndefined();
    expect(outcome.result?.shippedTags).toEqual([]);
    // Both entries stay queued for a retry that can read what raised.
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag).sort()).toEqual(
      ["PROMPTARGS-THROWS", "SHOULDRUN-THROWS"],
    );
    const records = await renderRefusedRecords(fx.repo);
    expect([...records.keys()].sort()).toEqual([
      "promptargs-throws",
      "shouldrun-throws",
    ]);
    expect(records.get("shouldrun-throws")!.failures).toContain(
      "shouldRun hook threw",
    );
    expect(records.get("promptargs-throws")!.failures).toContain(
      "promptArgs hook threw",
    );
  });

  it("a promptArgs hook that throws with a trailing newline keys the same failure signature as one that throws without it", async () => {
    // The signature is the comparison key a repeated refusal is counted by
    // (spec/loop.md "Repeated identical failures — quarantine, then abort"),
    // and a chain that logs before it rethrows raises the same wall with a
    // trailing newline one tick and without it the next. The pairing comes
    // from `stageFailureFacts` (`src/tickVerdict.ts`), whose key is trimmed;
    // spelling the bound beside it here dropped that trim and made one wall
    // two keys.
    await writePending(fx.repo, [
      makeEntry("BARE-THROW", ["src/a.ts"]),
      makeEntry("NEWLINE-THROW", ["src/b.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      promptArgs: (ctx) => {
        if (ctx.assignedEntry?.tag === "NEWLINE-THROW") {
          throw new Error(`${BOOM}\n`);
        }
        throw new Error(BOOM);
      },
    });

    const prompts: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "must-not-run-for-either-entry",
        async invoke(inv) {
          prompts.push(inv.prompt);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the wave really provisioned both entries, the seam really
    // raised for each, and both refusals reached the surface the key travels
    // on.
    expect(prompts).toHaveLength(0);
    expect(outcome.noCommit).toBe("render-refused");
    const reported = outcome.verdict?.renderFailures ?? [];
    expect(reported.map((f) => f.tag).sort()).toEqual([
      "BARE-THROW",
      "NEWLINE-THROW",
    ]);
    const byTag = new Map(reported.map((f) => [f.tag, f]));

    // The words keep the byte the chain happened to raise…
    expect(byTag.get("NEWLINE-THROW")!.message).toBe(
      `promptArgs hook threw: ${BOOM}\n`,
    );
    expect(byTag.get("BARE-THROW")!.message).toBe(
      `promptArgs hook threw: ${BOOM}`,
    );

    // …and the key does not: one wall, one signature.
    expect(byTag.get("NEWLINE-THROW")!.signature).toBe(
      `promptArgs hook threw: ${BOOM}`,
    );
    expect(byTag.get("NEWLINE-THROW")!.signature).toBe(
      byTag.get("BARE-THROW")!.signature,
    );
  });
  it("the render-refused prior-attempt block does not send a hook-refused retry to fix an inline-exec span", async () => {
    // The agreement case for the block's one shared arm
    // (.claude/rules/engineering.md "A seam gate reads what the real writer
    // wrote"): the record is written by the real hook-refusal writer and read
    // back through the real renderer, because the two writers share one
    // `failures` string and the rendered prose is the only place the reader can
    // be told the wrong thing. The span writer's own side is pinned by the
    // no-commit taxonomy test above, which still asserts its failing span and
    // stderr reach the retry.
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    // Spelled in the span writer's vocabulary on purpose. The quoted record
    // is the one place in the block where these words legitimately appear,
    // so a negative that reads the whole rendered prompt reds here on every
    // host — instead of only when the tick's own worktree path happens to
    // spell one of them, which is what a worktree named after an entry tag
    // eventually does.
    const THROWN =
      "promptArgs hit a half-written inline-exec span; fix or remove the failing command in the failing span";

    // Throws on the first tick only, so the retry's render succeeds and its
    // prompt — the artifact under test — can be inspected.
    let calls = 0;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      promptArgs: () => {
        if (calls++ === 0) throw new Error(THROWN);
        return {};
      },
    });

    const prompts: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: {
        name: "reads-the-hook-refusal",
        async invoke(inv) {
          prompts.push(inv.prompt);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      log: silent,
    });

    const first = await dispatcher.tick();
    expect(first.noCommit).toBe("render-refused");
    expect(prompts).toHaveLength(0);

    // The record as the refusing writer left it, read before the retry
    // consumes it: the exact text the renderer quotes back below.
    const quoted = (await renderRefusedRecords(fx.repo)).get("plan")!.failures;
    expect(quoted).toContain(THROWN);

    baton.wake("plan");
    await dispatcher.tick();

    // Non-vacuity: the retry really rendered, and really carries the record
    // the hook refusal wrote — nothing below is asserted over an absent block.
    expect(prompts).toHaveLength(1);
    const retry = prompts[0]!;
    expect(retry).toContain("<prior-attempt>");
    expect(retry).toContain(RENDER_REFUSED_INTRO);
    expect(retry).toContain("promptArgs hook threw");
    expect(retry).toContain(THROWN);

    // The subject the negatives below name: the arm's own prose — the
    // `<prior-attempt>` block with the verbatim record it quotes excised,
    // line by line. That quote is the writer's text and its stack, whose
    // absolute frames are this tick's worktree path, so anything asserted
    // over it judges what the tick is called rather than what the arm says.
    const quotedLines = new Set(
      quoted
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0),
    );
    const arm = priorAttemptBlock(retry)
      .split("\n")
      .filter((l) => !quotedLines.has(l.trim()))
      .join("\n");

    // Non-vacuity, both directions: the arm's prose survived the excision and
    // the quote did not, so the negatives run over a populated subject that
    // no longer contains the record.
    expect(arm).toContain(RENDER_REFUSED_INTRO);
    expect(arm).not.toContain(THROWN);

    // What the arm must not tell this retry: that a span it never had failed,
    // and that removing a command it never ran is the fix.
    expect(arm).not.toMatch(/inline-exec/i);
    expect(arm).not.toMatch(/failing span/i);
    expect(arm).not.toMatch(/failing command/i);
    expect(arm).not.toMatch(/fix or remove/i);
  });

  it("a throwing handoff is logged and the tick's facts stand", async () => {
    const baton = new Baton(join(fx.repo, ".flume"));
    baton.wake("plan");

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      handoff: () => {
        throw new Error(BOOM);
      },
    });

    const warnings: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/derived.ts", "y\n", "plan: derive");
      }),
      log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
    });

    const preHead = await head(fx.repo);
    const outcome = await dispatcher.tick();
    const tip = await head(fx.repo);

    // The facts are written before the hook runs, so they stand: the commit
    // is on trunk and the verdict names it.
    expect(tip).not.toBe(preHead);
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.commitSha).toBe(tip);
    expect(await readFile(join(fx.repo, "src/derived.ts"), "utf8")).toBe("y\n");
    expect(outcome.verdict?.committed).toBe(true);
    expect(outcome.verdict?.headSha).toBe(tip);
    expect(outcome.verdict?.noCommit).toBeUndefined();

    // The throw costs exactly the wakes the hook never got to name: the
    // phase is asleep (that happens before the hook runs) and nothing else
    // woke.
    expect(outcome.awakeAfter).toEqual([]);
    expect(baton.awake()).toEqual([]);

    // …and it is logged, not swallowed (.claude/rules/engineering.md "Loud or
    // nothing").
    expect(
      warnings.some((w) => w.includes("handoff threw") && w.includes(BOOM)),
    ).toBe(true);
  });

  it("a throwing shipped leaves the entry pending and names the throw on the verdict", async () => {
    await writePending(fx.repo, [makeEntry("SHIPPED-THROWS", ["src/s.ts"])]);
    const flumeDir = join(fx.repo, ".flume");
    new Baton(flumeDir).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shipped: () => {
        throw new Error(BOOM);
      },
    });

    const warnings: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "shipped-throws": (cwd) =>
          writeAndCommit(
            cwd,
            "src/s.ts",
            "landed\n",
            "build(SHIPPED-THROWS): land it",
          ),
      }),
      log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the entry's commit really reached trunk, so the ship
    // predicate really ran — a throw before cherry-pick would leave the same
    // "stays pending" verdict for a different reason.
    expect(await readFile(join(fx.repo, "src/s.ts"), "utf8")).toBe("landed\n");

    // Not `false`, but the same outcome `false` already has: entry queued,
    // commit left on trunk.
    expect(outcome.result?.shippedTags).toEqual([]);
    expect((readPendingFromDisk(fx.repo)).map((e) => e.tag)).toEqual([
      "SHIPPED-THROWS",
    ]);

    // The verdict names the throw, so a broken predicate never reads back as
    // a deliberate park.
    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows, "the wave recorded no merge outcome").not.toHaveLength(0);
    const row = rows.find((m) => m.entryTag === "SHIPPED-THROWS");
    expect(row?.outcome).toBe("not-shipped");
    expect(row?.threw).toBe(BOOM);
    expect(
      warnings.some((w) => w.includes("shipped threw") && w.includes(BOOM)),
    ).toBe(true);

    // The retry channel is the one a declined ship already writes.
    const record = JSON.parse(
      await readFile(priorAttemptPath(flumeDir, entryRef("SHIPPED-THROWS")), "utf8"),
    ) as Record<string, unknown>;
    expect(record.mode).toBe("not-shipped");
  });

  it("a `shipped` predicate that returns false records no throw on the verdict", async () => {
    // The other direction: `threw` is present only when a throw produced the
    // `not-shipped` outcome, so the two never collapse into one record.
    await writePending(fx.repo, [makeEntry("SHIPPED-DECLINES", ["src/d.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      shipped: () => [],
    });

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "shipped-declines": (cwd) =>
          writeAndCommit(
            cwd,
            "src/d.ts",
            "landed\n",
            "build(SHIPPED-DECLINES): land it",
          ),
      }),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows, "the wave recorded no merge outcome").not.toHaveLength(0);
    expect(rows[0]?.outcome).toBe("not-shipped");
    expect(rows[0]?.threw).toBeUndefined();
  });
});

describe("Dispatcher — a differential gate's checkout: api.git.checkoutAt, reclaimed by the engine at the gate boundary (API-CHECKOUT-AT-FOR-A-DIFFERENTIAL-GATE, spec/chain.md 'What a gate receives')", () => {
  /**
   * One afterCommit gate that asks the API for the tree at its own
   * `baseSha`, hands the planted path back through `onPlanted`, and then does
   * whatever `then` says — return a verdict or throw. The three tests below
   * differ only in that last step, so the provisioning half is stated once.
   */
  function differentialGate(
    onPlanted: (path: string, ctx: GateContext) => Promise<void> | void,
    then: () => GateResult,
  ): Gate {
    return {
      name: "differential",
      when: "afterCommit",
      async run(ctx) {
        // Through the API a chain factory is handed, not through the module:
        // `api.git.checkoutAt` is the surface the spec names, and a chain has
        // no other way to reach it.
        const api = buildFlumeApi({
          repoRoot: fx.repo,
          configDir: fx.configDir,
          flumeDir: ctx.flumeDir,
        });
        const planted = await api.git.checkoutAt({
          repoRoot: ctx.repoRoot,
          flumeDir: ctx.flumeDir,
          sha: ctx.baseSha,
        });
        await onPlanted(planted, ctx);
        return then();
      },
    };
  }

  /**
   * Is `path` a tree git currently registers as a worktree of the fixture
   * repo? One reading of the registry serves the whole file
   * (`registeredWorktrees`); a second probe beside it is the duplication
   * this suite exists to avoid.
   */
  async function registered(path: string): Promise<boolean> {
    return (await registeredWorktrees()).includes(resolve(path));
  }

  it("api.git.checkoutAt plants a detached checkout under the state root's worktree base", async () => {
    // The tree at `baseSha`, not a file out of it: a differential gate wants
    // the bytes the tick branched from laid out on disk to run something in,
    // and provisions nothing of its own to get them.
    await writeAndCommit(fx.repo, "src/widget.ts", "base\n", "seed: widget");
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const branchedFrom = await head(fx.repo);

    let planted: string | undefined;
    let flumeDirSeen: string | undefined;
    let headThere: string | undefined;
    let detached: boolean | undefined;
    let bytesThere: string | undefined;
    let registeredDuringGate: boolean | undefined;

    const gate = differentialGate(
      async (path, ctx) => {
        planted = path;
        flumeDirSeen = ctx.flumeDir;
        headThere = (
          await exec("git", ["rev-parse", "HEAD"], { cwd: path })
        ).stdout.trim();
        // No ref to clean up: `symbolic-ref HEAD` exits non-zero on a
        // detached head, which is the whole claim.
        detached = await exec("git", ["symbolic-ref", "-q", "HEAD"], {
          cwd: path,
        }).then(
          () => false,
          () => true,
        );
        bytesThere = await readFile(join(path, "src", "widget.ts"), "utf8");
        registeredDuringGate = await registered(path);
      },
      () => ({ ok: true, message: "differed" }),
    );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", gates: [gate] })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent((cwd) =>
        writeAndCommit(cwd, "src/widget.ts", "merged\n", "plan: move the widget"),
      ),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the gate actually ran, on a span that actually committed.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.gateResults.map((g) => g.gate)).toContain("differential");

    expect(planted).toBeDefined();
    // Under the state root's worktree base — the engine's own resolution,
    // honoring an operator's relocation of it — not a temp dir of the gate's.
    expect(flumeDirSeen).toBe(join(fx.repo, ".flume"));
    expect(dirname(planted!)).toBe(worktreesBase(flumeDirSeen!));
    // A real checkout git owns, at the sha the span branched from, detached.
    expect(registeredDuringGate).toBe(true);
    expect(headThere).toBe(branchedFrom);
    expect(detached).toBe(true);
    // And it carries the base's bytes, not the tick's — which is the only
    // reason a differential gate wanted a second tree at all.
    expect(bytesThere).toBe("base\n");
  });

  it("the engine removes a gate's checkout when the gate returns", async () => {
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let planted: string | undefined;
    let presentDuringGate: boolean | undefined;

    const gate = differentialGate(
      async (path) => {
        planted = path;
        presentDuringGate = existsSync(path) && (await registered(path));
      },
      () => ({ ok: true, message: "differed" }),
    );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", gates: [gate] })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent((cwd) =>
        writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive"),
      ),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: a checkout existed to be reclaimed, and the gate returned
    // a verdict the tick acted on.
    expect(planted).toBeDefined();
    expect(presentDuringGate).toBe(true);
    expect(outcome.result?.gateResults).toContainEqual(
      expect.objectContaining({ gate: "differential", ok: true }),
    );
    expect(outcome.result?.committed).toBe(true);

    // The gate wrote no `finally` of its own: the directory is gone and git
    // no longer registers it.
    expect(existsSync(planted!)).toBe(false);
    expect(await registered(planted!)).toBe(false);
  });

  it("the engine removes a gate's checkout when the gate throws", async () => {
    // The leg a gate's own cleanup is most likely to miss: it crashed
    // mid-differential, so nothing it wrote ran.
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let planted: string | undefined;
    let presentDuringGate: boolean | undefined;

    const gate = differentialGate(
      async (path) => {
        planted = path;
        presentDuringGate = existsSync(path) && (await registered(path));
      },
      () => {
        throw new Error("the differential blew up mid-run");
      },
    );

    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "plan", gates: [gate] })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent((cwd) =>
        writeAndCommit(cwd, "src/out.ts", "ok\n", "plan: derive"),
      ),
      log: silent,
    });

    const outcome = await dispatcher.tick();

    // Non-vacuity: the checkout existed, and the throw is what ended the gate.
    expect(planted).toBeDefined();
    expect(presentDuringGate).toBe(true);
    expect(outcome.result?.gateResults).toContainEqual(
      expect.objectContaining({
        gate: "differential",
        ok: false,
        message: "the differential blew up mid-run",
      }),
    );

    expect(existsSync(planted!)).toBe(false);
    expect(await registered(planted!)).toBe(false);
  });
});

// ---------- `landedOnSha`: the trunk tip a gated span landed onto ----------

/**
 * `baseSha` is what the tick *saw* when it branched, and every sibling in a
 * fanout wave shares it. `landedOnSha` is where trunk actually stood when
 * this entry's span was carried across — a place the sibling picked ahead of
 * it has already moved. A cumulative afterMerge gate, one measuring a set on
 * trunk before and after this entry, needs the second and had no way to read
 * it but `HEAD^`, which is right only while a span lands as one commit
 * (spec/chain.md "What a gate receives").
 */
describe("Dispatcher — the trunk tip an afterMerge span landed onto", () => {
  /** A gate that records every context it is handed, key presence included. */
  function ctxProbe(
    name: string,
    when: GatePhase,
    seen: GateContext[],
  ): Gate {
    return {
      name,
      when,
      run(ctx) {
        seen.push({ ...ctx });
        return Promise.resolve({ ok: true, message: `${name} probed` });
      },
    };
  }

  /** An agent leg that commits one file into its own worktree. */
  const commitsFile = (rel: string) => (cwd: string) =>
    writeAndCommit(cwd, rel, "landed\n", `build: ${rel}`);

  function fanoutDispatcher(
    gates: Gate[],
    bySlug: Record<string, (cwd: string) => Promise<void>>,
  ): Dispatcher {
    return new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({ name: "build", concurrency: "fanout", gates }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent(bySlug),
      log: silent,
      maxParallel: 4,
    });
  }

  it("an afterMerge gate context carries the trunk tip the span landed onto", async () => {
    await writePending(fx.repo, [
      makeEntry("LANDED-ONE", ["src/landed-one.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    // Nothing lands on trunk between here and the pick — the wave's own
    // queue rewrite comes after every gate — so this *is* the tip the span
    // is about to be carried onto.
    const preHead = await head(fx.repo);

    const seen: GateContext[] = [];
    const outcome = await fanoutDispatcher(
      [ctxProbe("merge-probe", "afterMerge", seen)],
      { "landed-one": commitsFile("src/landed-one.ts") },
    ).tick();

    expect(outcome.result?.shippedTags).toEqual(["LANDED-ONE"]);
    // Vacuity: every assertion below reads a context the probe captured.
    expect(seen, "the afterMerge probe never ran").toHaveLength(1);
    const ctx = seen[0]!;

    expect(ctx.landedOnSha).toBe(preHead);
    expect(ctx.landedOnSha).not.toBe(ctx.commitSha);
    // "Landed onto", read off git rather than off the same field: this span
    // reached trunk as one commit, so its parent is the tip it landed on.
    const { stdout: parent } = await exec(
      "git",
      ["rev-parse", `${ctx.commitSha}^`],
      { cwd: fx.repo },
    );
    expect(ctx.landedOnSha).toBe(parent.trim());
  });

  it("an afterCommit gate context carries no landedOnSha", async () => {
    await writePending(fx.repo, [
      makeEntry("LANDED-BOTH", ["src/landed-both.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const atCommit: GateContext[] = [];
    const atMerge: GateContext[] = [];
    const outcome = await fanoutDispatcher(
      [
        ctxProbe("commit-probe", "afterCommit", atCommit),
        ctxProbe("merge-probe", "afterMerge", atMerge),
      ],
      { "landed-both": commitsFile("src/landed-both.ts") },
    ).tick();

    expect(outcome.result?.shippedTags).toEqual(["LANDED-BOTH"]);
    expect(atCommit, "the afterCommit probe never ran").toHaveLength(1);
    expect(atMerge, "the afterMerge probe never ran").toHaveLength(1);
    // Control first, so the absence below is the *stage's* and not the
    // field's: the same tick set it on the other stage
    // (.claude/rules/engineering.md "A green verdict is proven non-vacuous").
    expect(atMerge[0]!.landedOnSha).toMatch(/^[0-9a-f]{40}$/);

    expect("landedOnSha" in atCommit[0]!).toBe(false);
    expect(atCommit[0]!.landedOnSha).toBeUndefined();
  });

  it("landedOnSha is the lower end of the range touchedPaths is diffed over", async () => {
    // Two entries with disjoint declared files fan out into one batch and
    // are picked one after the other, so the second lands onto a trunk the
    // first has already moved — the case a wave-shared `baseSha` cannot see.
    await writePending(fx.repo, [
      makeEntry("LANDED-FIRST", ["src/landed-first.ts"]),
      makeEntry("LANDED-SECOND", ["src/landed-second.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const seen: GateContext[] = [];
    const outcome = await fanoutDispatcher(
      [ctxProbe("merge-probe", "afterMerge", seen)],
      {
        "landed-first": commitsFile("src/landed-first.ts"),
        "landed-second": commitsFile("src/landed-second.ts"),
      },
    ).tick();

    expect(outcome.result?.shippedTags?.slice().sort()).toEqual([
      "LANDED-FIRST",
      "LANDED-SECOND",
    ]);
    expect(seen, "the afterMerge probe ran for fewer than both entries")
      .toHaveLength(2);

    // The range each context reports is exactly the one its own
    // `touchedPaths` was diffed over — driven through the engine's own diff
    // helper, not a second spelling of it here.
    for (const ctx of seen) {
      expect(ctx.landedOnSha).toMatch(/^[0-9a-f]{40}$/);
      expect(
        await git.diffNameOnly(fx.repo, ctx.landedOnSha!, ctx.commitSha),
      ).toEqual(ctx.touchedPaths);
    }

    // Read in pick order, whichever entry each turned out to be: both
    // branched from one tip, and the second landed onto where the first
    // left trunk. Where the first left trunk is its own span *plus* the
    // ledger commit that retired it — that rewrite rides inside the first
    // pick's own ship-lock hold (`spec/worktrees.md`, *Fanout and worktrees —
    // provisioning, isolation, teardown*), so it is between the two picks,
    // and the delta across it is exactly the first entry's queue file.
    const [first, second] = seen as [GateContext, GateContext];
    expect(second.baseSha).toBe(first.baseSha);
    expect(
      await git.diffNameOnly(fx.repo, first.commitSha, second.landedOnSha!),
    ).toEqual([`.flume/plan/pending/${entryFileName(first.assignment!.entry.tag)}`]);
    expect(second.landedOnSha).not.toBe(second.baseSha);
    // And the shared base is the wrong lower end: over it the second entry's
    // range carries its sibling's file — and the ledger commit that retired
    // that sibling — as well as its own.
    expect(
      (await git.diffNameOnly(fx.repo, second.baseSha, second.commitSha)).sort(),
    ).toEqual(
      [
        `.flume/plan/pending/${entryFileName(first.assignment!.entry.tag)}`,
        "src/landed-first.ts",
        "src/landed-second.ts",
      ].sort(),
    );
  });
});

// ---------- `checkoutRoot`: the checkout a gate's per-checkout reads key on ----------

/**
 * A gate never runs in the checkout whose work it judges: an `afterCommit`
 * gate runs in the tick's own worktree and an `afterMerge` gate in the merge's
 * candidate, both linked worktrees of the checkout the tick was launched from.
 * Git's per-checkout answers — the segment an entry claim is staked under
 * (`spec/pending.md`, *Claims — an entry in flight is left alone*) — differ
 * between a checkout and its worktrees, so a gate reading one off the tree it
 * runs in asks about a checkout no tick ever stakes under and finds nothing.
 *
 * Both sides run for real here: the dispatcher builds the contexts and the
 * engine's own `checkoutAddress` reads them back, so a one-sided change to
 * what the dispatcher passes cannot ship green
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
describe("Dispatcher — the checkout a gate's per-checkout reads are keyed by", () => {
  /**
   * What one gate run saw: the two roots it was handed, and git's answer
   * about each — read **inside** the gate, because the tree an `afterMerge`
   * gate runs in is a candidate the engine discards before the tick returns.
   */
  interface Probed {
    readonly checkoutRoot: string;
    readonly repoRoot: string;
    readonly ofCheckout: Awaited<ReturnType<typeof git.checkoutAddress>>;
    readonly ofTree: Awaited<ReturnType<typeof git.checkoutAddress>>;
  }

  /** A gate that records git's per-checkout answer about each of its roots. */
  const probe = (name: string, when: GatePhase, seen: Probed[]): Gate => ({
    name,
    when,
    async run(ctx) {
      seen.push({
        checkoutRoot: ctx.checkoutRoot,
        repoRoot: ctx.repoRoot,
        ofCheckout: await git.checkoutAddress(ctx.checkoutRoot),
        ofTree: await git.checkoutAddress(ctx.repoRoot),
      });
      return { ok: true, message: `${name} probed` };
    },
  });

  it("a gate is told the working-tree root of the checkout whose queue it is judging", async () => {
    await writePending(fx.repo, [makeEntry("CHECKOUT-ROOT", ["src/cr.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");

    const atCommit: Probed[] = [];
    const atMerge: Probed[] = [];
    const outcome = await new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({
            name: "build",
            concurrency: "fanout",
            gates: [
              probe("commit-probe", "afterCommit", atCommit),
              probe("merge-probe", "afterMerge", atMerge),
            ],
          }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        "checkout-root": (cwd) =>
          writeAndCommit(cwd, "src/cr.ts", "landed\n", "build: cr"),
      }),
      log: silent,
    }).tick();

    expect(outcome.result?.shippedTags).toEqual(["CHECKOUT-ROOT"]);
    // Vacuity: every assertion below reads a context a probe captured.
    expect(atCommit, "the afterCommit probe never ran").toHaveLength(1);
    expect(atMerge, "the afterMerge probe never ran").toHaveLength(1);

    const checkout = await git.checkoutAddress(fx.repo);
    for (const seen of [...atCommit, ...atMerge]) {
      expect(seen.checkoutRoot).toBe(fx.repo);
      // And it is genuinely the other root: the tree the gate ran in is a
      // linked worktree of that checkout — same common dir, its own segment
      // — so the claims address composed from it is one no tick stakes under
      // (`entryClaimsDir`, `src/entryClaims.ts`).
      expect(seen.repoRoot).not.toBe(seen.checkoutRoot);
      expect(seen.ofTree.commonDir).toBe(checkout.commonDir);
      expect(seen.ofTree.segment).not.toBe(checkout.segment);
      expect(
        entryClaimsDir(seen.ofCheckout.commonDir, seen.ofCheckout.segment),
      ).toBe(entryClaimsDir(checkout.commonDir, checkout.segment));
      expect(
        entryClaimsDir(seen.ofTree.commonDir, seen.ofTree.segment),
      ).not.toBe(entryClaimsDir(checkout.commonDir, checkout.segment));
    }
  });
});

/**
 * spec/pending.md "Queue reads are strict": the strict read's one carve-out.
 * A refusal that also stops the phase whose rewrite is the repair leaves an
 * unparseable queue clearable only by hand, so the refusal is keyed on the
 * phase's **declared** fence — the same `writablePaths` the write guard
 * enforces, never an intent inferred from the phase's name or its last commit
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * The queue is committed rather than left on disk: every decide-read resolves
 * the committed `HEAD` tip (spec/pending.md, "Dispatch reads come from the
 * tip, not the tree"), so an uncommitted corrupt file would be invisible to
 * the read under test and each case below would pass over a clean queue.
 */
describe("Dispatcher — the queue's declared writer runs over an unparseable queue", () => {
  /** What every case here corrupts the committed queue with. */
  const CORRUPT = "{ this is not valid json";
  /** The queue directory, repo-relative in git's alphabet — what a refusal names. */
  const QUEUE_REL = ".flume/plan/pending";
  /** The fence a queue's writer declares: the entry files, never the directory. */
  const QUEUE_GLOB = `${QUEUE_REL}/*.json`;
  /** The one corrupt entry every case here commits, repo-relative. */
  const CORRUPT_REL = `${QUEUE_REL}/${entryFileName("CORRUPT")}`;

  it("a phase whose writable paths include the queue is invoked over an unparseable queue", async () => {
    await commitEntryFile(fx.repo, entryFileName("CORRUPT"), CORRUPT);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    // Repaired in place, under the name it is reachable by: the filename and
    // the tag agree, so the repair is an edit to the file that did not parse.
    const repaired: PendingEntry[] = [makeEntry("CORRUPT", ["src/a.ts"])];
    let invoked = false;
    const agent: Agent = {
      name: "fake-queue-writer",
      async invoke(inv) {
        invoked = true;
        // The rewrite *is* the repair: this phase's whole output is the
        // queue, so it writes a parseable one over the corrupt tip.
        await writeAndCommit(
          inv.cwd,
          CORRUPT_REL,
          JSON.stringify(repaired[0], null, 2) + "\n",
          "plan: re-derive the queue",
        );
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      writablePaths: [QUEUE_GLOB],
      gates: [],
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    expect(invoked).toBe(true);
    expect(outcome.failed).toBeUndefined();
    expect(outcome.result?.committed).toBe(true);
    // The repair reached trunk, so the next tick's strict read resolves.
    expect(readPendingFromDisk(fx.repo)).toEqual(repaired);
  });

  it("a phase that cannot write the queue is refused over an unparseable one", async () => {
    await commitEntryFile(fx.repo, entryFileName("CORRUPT"), CORRUPT);
    new Baton(join(fx.repo, ".flume")).wake("build");

    let invoked = false;
    const agent: Agent = {
      name: "fake-non-writer",
      async invoke() {
        invoked = true;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    // `src/**` names no queue path, so this phase could not rewrite the queue
    // even if it ran — the refusal stands exactly as it did before the
    // carve-out existed.
    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [],
    });

    const errors: string[] = [];
    const rec: Logger = {
      info: () => {},
      warn: () => {},
      error: (l) => errors.push(l),
    };

    const preHead = await head(fx.repo);
    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: rec,
    }).tick();

    expect(invoked).toBe(false);
    expect(outcome.failed).toBe(true);
    expect(outcome.result).toBeUndefined();
    // The refusal names the fence verdict that kept it standing, not just the
    // broken file: with a carve-out in place, "why was this tick refused" is a
    // fact the engine decided on and therefore reports
    // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
    // never rediscovered*).
    expect(errors.length).toBeGreaterThan(0);
    const refusal = errors.find((e) => e.includes("failed to parse"));
    expect(refusal).toBeDefined();
    expect(refusal).toContain("'build' does not declare");
    // The file the repair would write, not the directory: the fence verdict
    // is over exactly the entries that did not parse.
    expect(refusal).toContain(CORRUPT_REL);
    expect(outcome.summary).toContain(QUEUE_REL);
    // Nothing was written over the corrupt tip by the refusal itself.
    expect(await head(fx.repo)).toBe(preHead);
    expect(await readFile(join(fx.repo, CORRUPT_REL), "utf8")).toBe(CORRUPT);
  });

  it("the tick context carries the queue's parse failure as a fact", async () => {
    await commitEntryFile(fx.repo, entryFileName("CORRUPT"), CORRUPT);
    new Baton(join(fx.repo, ".flume")).wake("plan");

    let seen: TickContext | undefined;
    const phase = makePhase({
      name: "plan",
      concurrency: "singleton",
      writablePaths: [QUEUE_GLOB],
      gates: [],
      promptArgs: (ctx) => {
        seen = ctx;
        return {};
      },
    });

    const agent: Agent = {
      name: "fake-queue-writer",
      async invoke() {
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    expect(seen).toBeDefined();
    // Non-vacuity: the parse really did fail, and the errors really are the
    // parse's own — a green over an empty error list would prove nothing
    // (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*).
    expect(seen!.queueParseFailure?.errors.length).toBeGreaterThan(0);
    expect(seen!.queueParseFailure?.path).toBe(QUEUE_REL);
    expect(seen!.queueParseFailure?.errors[0]?.message).toContain(
      "invalid JSON",
    );
    // `pending` is empty because nothing resolved, never because the queue is
    // drained — this field is what tells the two apart, on the context the
    // agent's prompt is built from and on the result the handoff reads.
    expect(seen!.pending).toEqual([]);
    expect(outcome.result?.queueParseFailure?.path).toBe(QUEUE_REL);
  });
});

/**
 * THE-ENTRY-CORE-CARRIES-KIND-AND-PARENT-AND-NO-RANK (`spec/pending.md`, *The
 * entry core*): the queue's order is computed at every selection — tag
 * ascending — and no number an entry carries and no position its file sits at
 * is part of it; and `work` is the one kind a selection offers, so a `group`
 * and a `step` are passed over however open their gates read.
 *
 * Each case reads the order and the offered set back off the engine's
 * *reported* surfaces — the wave's batch, `TickResult.pickableAfter`, and
 * `render`'s preview — rather than off the comparator beside them: a sort
 * asserted at its own producer proves self-agreement and nothing about what a
 * tick picks (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 *
 * The agents here commit nothing, so every entry stays queued and the
 * post-tick sets are read over the queue the pre-tick selection saw.
 */
describe("Dispatcher — the queue's order is computed, and `work` is the one kind picked", () => {
  /**
   * Three open entries, disjoint by files, whose tags put the queue's order at
   * odds with the directory's own: an entry file is `<tag>.json`, and `-` sorts
   * below `.`, so the listing hands `ORDER-LAST` and `ORDER-MID` ahead of
   * `ORDER` while the queue's order is the tag's.
   */
  const scrambled = (): PendingEntry[] => [
    makeEntry("ORDER-MID", ["src/order-mid.ts"]),
    makeEntry("ORDER-LAST", ["src/order-last.ts"]),
    makeEntry("ORDER", ["src/order.ts"]),
  ];

  /** The order those three sort into: the tag, ascending. */
  const ordered = ["ORDER", "ORDER-LAST", "ORDER-MID"];
  /** And the order the queue directory's own listing hands them in. */
  const listed = ["ORDER-LAST", "ORDER-MID", "ORDER"];

  /** A fanout `build` phase, the baton woken for it, and a chain carrying it. */
  const wakeBuild = (): Chain => {
    new Baton(join(fx.repo, ".flume")).wake("build");
    return {
      phases: [makePhase({ name: "build", concurrency: "fanout", gates: [] })],
      humanOnly: [],
    };
  };

  /** An agent that runs for each of the three slugs and commits nothing. */
  const noopWave = (): Agent =>
    fanoutAgent({
      order: async () => {},
      "order-last": async () => {},
      "order-mid": async () => {},
    });

  it("selection orders entries on the tag, never on the listing the queue was read in", async () => {
    await writePending(fx.repo, scrambled());
    const chain = wakeBuild();
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: noopWave(),
      log: silent,
    });

    // `render`'s preview, taken before the tick it previews: the same
    // selection, one call short of invoking an agent.
    const preview = await dispatcher.render({ phase: "build" });
    expect(preview.pickable.map((e) => e.tag)).toEqual(ordered);
    expect(preview.entry?.tag).toBe("ORDER");

    const outcome = await dispatcher.tick();

    // Non-vacuity, and the whole reason these three tags: all three are still
    // queued, and the listing really does hand them in an order the selection
    // above is not — so what the reported sets carry is the comparator's
    // answer and not the order the queue was read in.
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual(listed);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual(listed);
    // The wave's batch, in the order the wave carried it.
    expect(outcome.result?.entries?.map((e) => e.tag)).toEqual(ordered);
    // The post-tick re-derivation the handoff routes on.
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual(ordered);
  });

  it("a group entry is never picked", async () => {
    // A group and the work entry it parents, the group leading on the tag so
    // that the kind is the only thing keeping it out of the batch. The agent
    // is registered for the work slug alone: a pick of the group arrives at
    // "no action registered for slug 'group-goal'", which is this case's
    // loudest possible failure.
    await writePending(fx.repo, [
      { ...makeEntry("GROUP-GOAL", []), kind: "group" },
      {
        ...makeEntry("GROUP-WORK", ["src/group-work.ts"]),
        parent: "GROUP-GOAL",
      },
    ]);
    const chain = wakeBuild();

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ "group-work": async () => {} }),
      log: silent,
    }).tick();

    // The work entry was carried — the vacuity pin, since a wave that picked
    // nothing would satisfy the group's absence by itself.
    expect(outcome.result?.entries?.map((e) => e.tag)).toEqual(["GROUP-WORK"]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual([
      "GROUP-WORK",
    ]);
    // And the group's absence from those sets is a selection verdict, not a
    // ship: it is still in the queue, still `open`.
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "GROUP-GOAL",
      "GROUP-WORK",
    ]);
  });

  it("a step entry is never picked", async () => {
    // The step leads its own work entry on the tag, and is that entry's
    // session's job rather than a tick of its own, so the wave carries the
    // work entry alone.
    await writePending(fx.repo, [
      {
        ...makeEntry("STEP-ONE", ["src/step-one.ts"]),
        kind: "step",
        parent: "STEP-WORK",
      },
      makeEntry("STEP-WORK", ["src/step-work.ts"]),
    ]);
    const chain = wakeBuild();

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ "step-work": async () => {} }),
      log: silent,
    }).tick();

    expect(outcome.result?.entries?.map((e) => e.tag)).toEqual(["STEP-WORK"]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual([
      "STEP-WORK",
    ]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "STEP-ONE",
      "STEP-WORK",
    ]);
  });
});

/**
 * A-QUEUE-THAT-BREAKS-THE-FORESTS-RULES-IS-REFUSED (`spec/pending.md`, *The
 * queue is a forest*): the forest's depth cap is the chain's
 * (`Chain.maxEntryDepth`), and this is the passthrough — the parse a tick's
 * own ledger read runs is composed from the chain it just loaded, so a cap
 * the declaration states replaces the engine's default for every read the
 * tick makes.
 *
 * Driven both ways over one real queue through a real tick, rather than by
 * handing the cap to the parse here: a passthrough asserted at the parse
 * would stay green over a dispatcher that never read the declaration
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
describe("Dispatcher — the forest's depth cap comes from the chain", () => {
  /**
   * A fanout `build` phase that does NOT declare the queue writable, so a
   * refused queue refuses the tick outright instead of being handed to the
   * phase as a fact (`readPendingForDecision`, `src/pendingLedger.ts`).
   */
  const wakeBuild = (): Chain => {
    new Baton(join(fx.repo, ".flume")).wake("build");
    return {
      phases: [
        makePhase({
          name: "build",
          concurrency: "fanout",
          writablePaths: ["src/**"],
          gates: [],
        }),
      ],
      humanOnly: [],
    };
  };

  /** Goal, epic, work, step, substep: five generations, one work entry. */
  const fiveDeep = (): PendingEntry[] => [
    { ...makeEntry("DEPTH-GOAL", []), kind: "group" },
    { ...makeEntry("DEPTH-EPIC", []), kind: "group", parent: "DEPTH-GOAL" },
    { ...makeEntry("DEPTH-WORK", ["src/depth-work.ts"]), parent: "DEPTH-EPIC" },
    { ...makeEntry("DEPTH-STEP", []), kind: "step", parent: "DEPTH-WORK" },
    {
      ...makeEntry("DEPTH-SUBSTEP", []),
      kind: "step",
      parent: "DEPTH-STEP",
    },
  ];

  it("a declared maxEntryDepth replaces the default of 4", async () => {
    await writePending(fx.repo, fiveDeep());

    // Under the engine's own default the fifth generation is past the cap, so
    // the whole queue is refused and the tick dispatches nothing at all.
    const refused = await new Dispatcher({
      chainLoader: staticLoader(wakeBuild()),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ "depth-work": async () => {} }),
      log: silent,
    }).tick();
    expect(refused.failed).toBe(true);
    expect(refused.result).toBeUndefined();
    // Non-vacuity: refused by *this* rule — the summary names the cap and the
    // entry whose chain of parents ran past it — and not by some other defect
    // the fixture happened to carry.
    expect(refused.summary).toContain("maxEntryDepth (4)");
    expect(refused.summary).toContain(entryFileName("DEPTH-SUBSTEP"));

    // The same queue, same tree, under a chain declaring the depth it has:
    // the work entry is dispatched, which is the declared cap arriving at the
    // read.
    const deep = await new Dispatcher({
      chainLoader: staticLoader({ ...wakeBuild(), maxEntryDepth: 5 }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ "depth-work": async () => {} }),
      log: silent,
    }).tick();
    expect(deep.failed).toBeFalsy();
    expect(deep.result?.entries?.map((e) => e.tag)).toEqual(["DEPTH-WORK"]);
    // And the queue really is the five-generation one both ticks read.
    expect(deep.result?.pendingAfter.map((e) => e.tag).sort()).toEqual(
      fiveDeep()
        .map((e) => e.tag)
        .sort(),
    );
  });
});

/**
 * The per-entry claim (`spec/pending.md`, *Claims — an entry in flight is
 * left alone*): the file a build tick stakes before it provisions an entry's
 * worktree, the set every selection reads it as, and the drop that ends it.
 *
 * Both sides of the seam are the real writers: the claims a case plants are
 * written with the engine's own statement (`renderPidClaim`,
 * `src/pidClaim.ts`) at the engine's own address (`entryClaimPath`,
 * `src/entryClaims.ts`), and the claims a case reads back are the ones a real
 * wave staked (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*).
 */
describe("Dispatcher fanout — the per-entry claim", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Where this checkout's claim for `tag` lives, through the engine's own address. */
  const claimPathFor = async (tag: string): Promise<string> => {
    const { commonDir, segment } = await git.checkoutAddress(fx.repo);
    return entryClaimPath(commonDir, segment, entryClaimSlug(tag));
  };

  /** Plant a claim on `tag` held by `pid`, as a sibling tick would have written it. */
  async function plantClaim(tag: string, pid: number): Promise<string> {
    const path = await claimPathFor(tag);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, renderPidClaim(pid, new Date()), "utf8");
    return path;
  }

  /** A fanout `build` phase and the baton woken for it. */
  const wakeBuild = (): Phase => {
    new Baton(join(fx.repo, ".flume")).wake("build");
    return makePhase({ name: "build", concurrency: "fanout", gates: [] });
  };

  it("a build tick stakes its entry's claim before provisioning the worktree", async () => {
    // Read from inside the provisioning itself — the engine's own
    // `addWorktree`, standing in for the held/EBUSY class by refusing BLOCKED
    // alone — because a slot releases its claim the moment its own attempt
    // ends (`settleSlot`, `src/waveTick.ts`), and a provisioning failure ends
    // one. A sibling's agent therefore reads the drop, never the stake; the
    // create is the last moment the ordering under test is observable.
    const realAdd = git.addWorktree;
    let duringProvision: string | null | undefined;
    vi.spyOn(git, "addWorktree").mockImplementation(async (opts) => {
      if (basename(opts.path) !== worktreeDirName("BLOCKED")) {
        return realAdd(opts);
      }
      const path = await claimPathFor("BLOCKED");
      duringProvision = existsSync(path) ? await readFile(path, "utf8") : null;
      throw new Error("addWorktree refused: the slug is held");
    });

    await writePending(fx.repo, [
      makeEntry("BLOCKED", ["src/blocked.ts"]),
      makeEntry("OBSERVER", ["src/observer.ts"]),
    ]);
    const chain: Chain = { phases: [wakeBuild()], humanOnly: [] };

    const agent = fanoutAgent({
      observer: async (cwd) =>
        writeAndCommit(cwd, "src/observer.ts", "ok\n", "build: OBSERVER"),
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    // Non-vacuity: the wave really did reach the provisioning loop for
    // BLOCKED and really did fail it — so the claim below is one staked for an
    // entry whose worktree was never created — while its sibling provisioned,
    // ran and shipped, which is the isolation that failure is held to.
    expect(outcome.result?.provisionFailures?.map((f) => f.tag)).toEqual([
      "BLOCKED",
    ]);
    expect(outcome.result?.shippedTags).toEqual(["OBSERVER"]);
    expect(
      duringProvision,
      "the blocked entry never reached provisioning",
    ).not.toBeUndefined();
    // The claim stood, and it names this process — the tick's own holder,
    // read back through the engine's own decode.
    expect(duringProvision).not.toBeNull();
    expect(parsePidClaim(duringProvision!)?.pid).toBe(process.pid);
    // And it did not outlive the attempt it covered: the failure ended that
    // slot, so the claim is gone by the time the tick returns.
    expect(existsSync(await claimPathFor("BLOCKED"))).toBe(false);
  });

  it("the claim is removed when an attempt ends without shipping", async () => {
    await writePending(fx.repo, [makeEntry("NOSHIP", ["src/noship.ts"])]);
    const chain: Chain = { phases: [wakeBuild()], humanOnly: [] };

    // Non-vacuity for the removal below: the claim is read while the attempt
    // is live, so a tick that never staked one would red here rather than
    // pass the absence assertion by having nothing to drop.
    let standingMidAttempt: boolean | undefined;
    const agent = fanoutAgent({
      noship: async () => {
        standingMidAttempt = existsSync(await claimPathFor("NOSHIP"));
      },
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    expect(standingMidAttempt).toBe(true);
    // The attempt ended with the teardown rather than a ship: nothing
    // committed, and the entry is still queued.
    expect(outcome.result?.committed).toBe(false);
    expect(outcome.result?.shippedTags).toEqual([]);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual(["NOSHIP"]);
    expect(existsSync(await claimPathFor("NOSHIP"))).toBe(false);
  });

  it("selection skips an entry another tick holds a claim on", async () => {
    // The vitest worker plays the sibling tick — its pid is alive for the
    // duration of the case, the convention every liveness case here uses.
    const held = await plantClaim("HELD", process.pid);

    await writePending(fx.repo, [
      makeEntry("FREE", ["src/free.ts"]),
      makeEntry("HELD", ["src/held.ts"]),
    ]);
    const chain: Chain = { phases: [wakeBuild()], humanOnly: [] };

    // Registered for `FREE` alone: the wave throwing "no action registered
    // for slug 'held'" is this case's loudest possible failure, so the skip
    // is proven at dispatch as well as in the reported sets.
    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        free: async (cwd) =>
          writeAndCommit(cwd, "src/free.ts", "ok\n", "build: FREE"),
      }),
      log: silent,
    }).tick();

    // The unclaimed entry shipped; the claimed one never reached an agent and
    // is still `open` on disk, since the claim touches no queue.
    expect(outcome.result?.shippedTags).toEqual(["FREE"]);
    expect(outcome.result?.entries?.map((e) => e.tag)).toEqual(["FREE"]);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual(["HELD"]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual([]);
    // And the wave dropped only what it staked: a sibling's claim outlives a
    // tick that merely read it.
    expect(existsSync(held)).toBe(true);
  });

  it("TickResult.claimedTags reports the claims the tick read", async () => {
    await plantClaim("HELD-ONE", process.pid);
    await plantClaim("HELD-TWO", process.pid);

    await writePending(fx.repo, [
      makeEntry("FREE", ["src/free.ts"]),
      makeEntry("HELD-ONE", ["src/one.ts"]),
      makeEntry("HELD-TWO", ["src/two.ts"]),
    ]);
    const chain: Chain = { phases: [wakeBuild()], humanOnly: [] };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ free: async () => {} }),
      log: silent,
    }).tick();

    // Both held entries, by tag, in the queue's own order — beside a pickable
    // set that carries neither, which is the pairing the field exists for.
    expect(outcome.result?.claimedTags).toEqual(["HELD-ONE", "HELD-TWO"]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual(["FREE"]);
    // Non-vacuity: all three are still queued, so the set above is a hold and
    // not a drained queue.
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "FREE",
      "HELD-ONE",
      "HELD-TWO",
    ]);
  });

  it("the claimed set the engine reports is the one it hands the tick's own context", async () => {
    await plantClaim("HELD", process.pid);
    await writePending(fx.repo, [
      makeEntry("FREE", ["src/free.ts"]),
      makeEntry("HELD", ["src/held.ts"]),
    ]);
    const seen: (readonly string[] | undefined)[] = [];
    const phase = {
      ...wakeBuild(),
      promptArgs: (ctx: TickContext) => {
        seen.push(ctx.claimed);
        return {};
      },
    };
    const chain: Chain = { phases: [phase], humanOnly: [] };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ free: async () => {} }),
      log: silent,
    }).tick();

    expect(seen).toEqual([["HELD"]]);
    expect(outcome.result?.claimedTags).toEqual(["HELD"]);
  });

  it("a wave that completes after losing a stake race reports the losses on its verdict", async () => {
    // The race through the engine's own seams: `TAKEN`'s claim is planted
    // from inside the chain's `refusesEntry`, which selection consults *after*
    // it has read the claims directory — so the entry is pickable, enters the
    // batch, and is already held by the time the wave's own stake reaches it.
    // The holder is the vitest worker, alive for the case, as every liveness
    // case here plays a sibling tick.
    const takenClaim = await claimPathFor("TAKEN");
    await mkdir(dirname(takenClaim), { recursive: true });

    await writePending(fx.repo, [
      makeEntry("MINE", ["src/mine.ts"]),
      makeEntry("TAKEN", ["src/taken.ts"]),
    ]);
    // Every entry the chain's predicate was offered, in consult order. An
    // entry a claim already held is never offered to it, so TAKEN standing
    // here is what proves selection had it — and that the loss below happened
    // after the batch was drawn, not at the selection's own claim hold.
    const offered: string[] = [];
    const chain: Chain = {
      phases: [wakeBuild()],
      humanOnly: [],
      refusesEntry: (ctx: EntryRefusalContext) => {
        offered.push(ctx.entry.tag);
        if (ctx.entry.tag === "TAKEN") {
          writeFileSync(
            takenClaim,
            renderPidClaim(process.pid, new Date()),
            "utf8",
          );
        }
        return false;
      },
    };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // Registered for MINE alone: TAKEN reaching an agent would throw "no
      // action registered", the loudest failure this case can take.
      agent: fanoutAgent({
        mine: async (cwd) =>
          writeAndCommit(cwd, "src/mine.ts", "ok\n", "build: MINE"),
      }),
      log: silent,
    }).tick();

    // Non-vacuity: TAKEN was pickable at the selection and gone from it after
    // the wave (its claim stands, so the post-wave selection never offers it
    // either), while its batch sibling ran and shipped.
    expect(offered).toEqual(["MINE", "TAKEN"]);
    expect(outcome.result?.entries?.map((e) => e.tag)).toEqual(["MINE"]);
    expect(outcome.result?.shippedTags).toEqual(["MINE"]);

    // The fact itself, on the artifact the next tick reads and on the handoff
    // surface, naming the holder that took the entry.
    const losses: readonly StakeLoss[] | undefined =
      outcome.verdict?.stakeLosses;
    expect(losses?.map((l) => l.tag)).toEqual(["TAKEN"]);
    const holder: PidClaim | undefined = losses?.[0]?.by;
    expect(holder?.pid).toBe(process.pid);
    expect(outcome.result?.stakeLosses).toEqual(losses);
    // And never folded in with the provisioning failures: a sibling carrying
    // the entry is not a failure this run may quarantine it for.
    expect(outcome.verdict?.provisionFailures).toBeUndefined();
    // The queue is untouched and the claim is its holder's still — the wave
    // dropped only what it staked.
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual(["TAKEN"]);
    expect(existsSync(takenClaim)).toBe(true);
  });

  it("a wave that lost a stake race and then refused the ledger rewrite reports the losses on the thrown verdict", async () => {
    // The sibling above's race, run into the refusal leg instead of the
    // completing one: the loss is computed before the fanout and the refusal
    // verdict is assembled inside the merge span, so the two only agree if
    // the fact is carried across that seam rather than re-found there.
    const takenClaim = await claimPathFor("TAKEN");
    await mkdir(dirname(takenClaim), { recursive: true });

    await writePending(fx.repo, [
      makeEntry("MINE", ["src/mine.ts"]),
      makeEntry("TAKEN", ["src/taken.ts"]),
    ]);
    const offered: string[] = [];
    const chain: Chain = {
      phases: [wakeBuild()],
      humanOnly: [],
      refusesEntry: (ctx: EntryRefusalContext) => {
        offered.push(ctx.entry.tag);
        if (ctx.entry.tag === "TAKEN") {
          writeFileSync(
            takenClaim,
            renderPidClaim(process.pid, new Date()),
            "utf8",
          );
        }
        return false;
      },
    };

    // The mid-wave corruption the refusal siblings use: unparseable bytes land
    // on trunk after this wave's decide-read and before the ledger rewrite's
    // own read, so the pick and its gates are clean and only the rewrite
    // refuses.
    const corrupt = "{ corrupted mid-wave, not json";
    const corruptEntry = join(queueDirOf(fx.repo), entryFileName("CORRUPT"));
    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        mine: async (cwd) => {
          await commitEntryFile(fx.repo, entryFileName("CORRUPT"), corrupt);
          await writeAndCommit(cwd, "src/mine.ts", "ok\n", "build: MINE");
        },
      }),
      log: silent,
    }).tick();

    // Non-vacuity, in three parts: TAKEN was pickable and lost at the stake
    // rather than at selection, MINE's span really landed on trunk, and the
    // verdict under assertion is the refusal site's — the completing leg never
    // summarizes a wave this way.
    expect(offered).toEqual(["MINE", "TAKEN"]);
    expect(outcome.failed).toBe(true);
    expect(outcome.ledgerRefusal).toBe("parse-failure");
    expect(await readFile(corruptEntry, "utf8")).toBe(corrupt);
    // Nothing shipped: the rewrite refused inside MINE's candidate, so the
    // fast-forward never ran and trunk never named the span.
    expect(outcome.verdict?.shippedTags).toEqual([]);
    expect(outcome.verdict?.summary).toContain(
      "pending-ledger rewrite refused",
    );

    // The claim: the thrown verdict names the loss and its holder, exactly as
    // the completing sibling's does.
    const losses: readonly StakeLoss[] | undefined =
      outcome.verdict?.stakeLosses;
    expect(losses?.map((l) => l.tag)).toEqual(["TAKEN"]);
    const holder: PidClaim | undefined = losses?.[0]?.by;
    expect(holder?.pid).toBe(process.pid);
    // And never folded in with the provisioning failures, on this leg either.
    expect(outcome.verdict?.provisionFailures).toBeUndefined();
  });

  it("a claim held by a dead pid is reclaimed by the next selection", async () => {
    const stale = await plantClaim("STALE", deadPid());
    // Non-vacuity: the file really is on disk and really names the dead
    // holder, so what the tick does below is a reclaim rather than a read of
    // an empty directory.
    expect(parsePidClaim(await readFile(stale, "utf8"))?.pid).not.toBe(
      process.pid,
    );

    await writePending(fx.repo, [makeEntry("STALE", ["src/stale.ts"])]);
    const chain: Chain = { phases: [wakeBuild()], humanOnly: [] };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({
        stale: async (cwd) =>
          writeAndCommit(cwd, "src/stale.ts", "ok\n", "build: STALE"),
      }),
      log: silent,
    }).tick();

    // The stale file held nothing back: the entry was selected, carried and
    // shipped, and the claim it left behind is gone.
    expect(outcome.result?.claimedTags).toEqual([]);
    expect(outcome.result?.shippedTags).toEqual(["STALE"]);
    expect(existsSync(stale)).toBe(false);
  });

  it("a refilling wave releases a parked entry's claim before the wave ends", async () => {
    // One slot wide, so PARKED's attempt has ended before REFILL's can begin
    // and the read below is taken while the wave is still running. A wave
    // that drops its claims together at wave end is still holding PARKED's.
    await writePending(fx.repo, [
      makeEntry("PARKED", ["src/parked.ts"]),
      makeEntry("REFILL", ["src/refill.ts"]),
    ]);
    const chain: Chain = {
      phases: [wakeBuild()],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 1 },
    };

    let parkedClaimAtRefill: boolean | undefined;
    const agent = fanoutAgent({
      // The park: an agent that commits nothing, so the slot ends with the
      // teardown of an attempt that did not ship and the entry stays queued.
      parked: async () => {},
      refill: async (cwd) => {
        parkedClaimAtRefill = existsSync(await claimPathFor("PARKED"));
        await writeAndCommit(cwd, "src/refill.ts", "ok\n", "build: REFILL");
      },
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    // Non-vacuity: both entries reached an agent, so REFILL really was the
    // refill of the slot PARKED freed — one slot wide, it could not have run
    // beside it — and PARKED really parked, so the claim under assertion is
    // one released by an attempt's own ending rather than by a ship.
    expect(outcome.result?.entries?.map((e) => e.tag)).toEqual([
      "PARKED",
      "REFILL",
    ]);
    expect(outcome.result?.shippedTags).toEqual(["REFILL"]);
    expect(outcome.result?.pendingAfter.map((e) => e.tag)).toEqual(["PARKED"]);

    // The claim: gone by the time the next slot's agent ran.
    expect(parkedClaimAtRefill).toBe(false);
  });

  it("a settled slot's worktree and branch are torn down while a sibling slot is still running", async () => {
    // The teardown moves with the claim (`spec/pending.md`, *Claims — an entry
    // in flight is left alone*: the attempt ends with the ship or with the
    // teardown), so the release above is only as early as the teardown it
    // follows. Two slots, one settling while the other is mid-agent.
    await writePending(fx.repo, [
      makeEntry("SETTLES", ["src/settles.ts"]),
      makeEntry("STILL-RUNNING", ["src/still-running.ts"]),
    ]);
    const chain: Chain = {
      phases: [wakeBuild()],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 2 },
    };

    // Both addresses through the engine's own spelling, never a second one
    // composed here: the directory `createWorktree` provisions into and the
    // `flume/<checkout>/<slug>` branch it cuts.
    const settledPath = join(
      worktreesBase(join(fx.repo, ".flume")),
      worktreeDirName("SETTLES"),
    );
    const { segment } = await git.checkoutAddress(fx.repo);
    const settledBranch = `flume/${segment}/${slugify("SETTLES")}`;
    const tornDown = async (): Promise<true | undefined> => {
      if (existsSync(settledPath)) return undefined;
      const { stdout } = await exec(
        "git",
        ["branch", "--list", settledBranch],
        { cwd: fx.repo },
      );
      return stdout.trim() === "" ? true : undefined;
    };

    let sawTeardown = false;
    const agent = fanoutAgent({
      settles: async (cwd) =>
        writeAndCommit(cwd, "src/settles.ts", "ok\n", "build: SETTLES"),
      "still-running": async (cwd) => {
        // Blocks this slot inside its own agent until the sibling's worktree
        // and branch are gone. A wave that tears down at wave end cannot get
        // there while this invocation is open, so the wait reaches its
        // ceiling and reds the case by name.
        await waitFor("SETTLES' worktree and branch torn down", tornDown);
        sawTeardown = true;
        await writeAndCommit(
          cwd,
          "src/still-running.ts",
          "ok\n",
          "build: STILL-RUNNING",
        );
      },
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    // The claim, and the non-vacuity under it: the sibling observed the
    // teardown from inside its own invocation, and the commit it wrote after
    // the wait shipped — so it really was still running, not a slot that had
    // already settled.
    expect(sawTeardown).toBe(true);
    expectShippedTags(outcome.result, ["SETTLES", "STILL-RUNNING"]);
    // And the settled slot's own claim went with its teardown.
    expect(existsSync(await claimPathFor("SETTLES"))).toBe(false);
  });

  /** The bytes the walling slot lands on the queue: no rewrite can read them. */
  const UNREADABLE_QUEUE_BYTES = "{ corrupted mid-wave, not json";

  /** What one slot left on disk once the wave it rode had settled. */
  interface SlotResidue {
    worktree: string;
    claim: string;
  }

  /**
   * One wave that leaves by throwing with one slot settled behind the wall
   * and one not (`spec/worktrees.md`, *Every `.git/worktrees` mutation is
   * serialized; the agent fanout is not*). SETTLED-FIRST ships, tears its own
   * worktree down and releases its claim; WALL-STANDS then commits bytes onto
   * the queue that its own pick's ledger rewrite cannot read, so the merge
   * throws inside WALL-STANDS' slot — before that slot settles, which is the
   * whole point of the ordering. Both addresses come back through the
   * engine's own spelling, never a second one composed here.
   */
  const waveWalledPastOneSettledSlot = async (): Promise<{
    outcome: Awaited<ReturnType<Dispatcher["tick"]>>;
    /** Whether WALL-STANDS saw the sibling's release from inside its own invocation. */
    sawSettle: boolean;
    settled: SlotResidue;
    standing: SlotResidue;
  }> => {
    await writePending(fx.repo, [
      makeEntry("SETTLED-FIRST", ["src/settled-first.ts"]),
      makeEntry("WALL-STANDS", ["src/wall-stands.ts"]),
    ]);
    const chain: Chain = {
      phases: [wakeBuild()],
      humanOnly: [],
      supervisorPolicy: { maxParallel: 2 },
    };

    let sawSettle = false;
    const agent = fanoutAgent({
      "settled-first": (cwd) =>
        writeAndCommit(
          cwd,
          "src/settled-first.ts",
          "ok\n",
          "build: SETTLED-FIRST",
        ),
      "wall-stands": async (cwd) => {
        // The release is the last thing a settle does, behind the teardown
        // (`settleSlot`, `src/waveTick.ts`), so waiting it out from inside
        // this invocation is what makes the wall below provably later than
        // the sibling's whole settle. A wave that tore down at wave end
        // could not reach it while this invocation is open, and the wait
        // would red the case by name instead.
        await waitFor("SETTLED-FIRST's claim released", async () =>
          existsSync(await claimPathFor("SETTLED-FIRST")) ? undefined : true,
        );
        sawSettle = true;
        await commitEntryFile(
          fx.repo,
          entryFileName("CORRUPT"),
          UNREADABLE_QUEUE_BYTES,
        );
        await writeAndCommit(
          cwd,
          "src/wall-stands.ts",
          "ok\n",
          "build: WALL-STANDS",
        );
      },
    });

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent,
      log: silent,
    }).tick();

    const base = worktreesBase(join(fx.repo, ".flume"));
    const residueOf = async (tag: string): Promise<SlotResidue> => ({
      worktree: join(base, worktreeDirName(tag)),
      claim: await claimPathFor(tag),
    });
    return {
      outcome,
      sawSettle,
      settled: await residueOf("SETTLED-FIRST"),
      standing: await residueOf("WALL-STANDS"),
    };
  };

  /** The non-vacuity both cases below share: this wave really did wall, and where. */
  const expectWalledPastASettle = (
    wave: Awaited<ReturnType<typeof waveWalledPastOneSettledSlot>>,
  ): void => {
    expect(wave.sawSettle).toBe(true);
    expect(wave.outcome.failed).toBe(true);
    expect(wave.outcome.ledgerRefusal).toBeDefined();
    // The wall is the rewrite behind WALL-STANDS' own pick, so that slot was
    // still open when the wave hit it and its settle is the one the wall
    // skipped.
    // Only the first: WALL-STANDS' own rewrite is the wall, so its candidate
    // was discarded and trunk never fast-forwarded to it.
    expect(wave.outcome.verdict?.shippedTags).toEqual(["SETTLED-FIRST"]);
  };

  it("a wave that throws leaves standing the worktree and claim of a slot that had not settled", async () => {
    const wave = await waveWalledPastOneSettledSlot();
    expectWalledPastASettle(wave);

    // The claim: the slot the wall caught mid-flight took neither half of its
    // tail, so both traces of the attempt are still on disk for the operator
    // — and for the sweep at the next start, which is what removes them.
    expect(existsSync(wave.standing.worktree)).toBe(true);
    expect(existsSync(wave.standing.claim)).toBe(true);
  });

  it("a wave that throws leaves no worktree and no claim for a slot that settled before the wall", async () => {
    const wave = await waveWalledPastOneSettledSlot();
    expectWalledPastASettle(wave);

    // The other half of the narrowing: a wall reaches only the slots still
    // open when it goes up. The slot that had already settled left nothing
    // for the next start to sweep or the next selection to reclaim.
    expect(existsSync(wave.settled.worktree)).toBe(false);
    expect(existsSync(wave.settled.claim)).toBe(false);
  });
});

/**
 * A tick's verdict is assembled at two sites: the dispatcher's, at the end of
 * a tick that completed (`src/Dispatcher.ts`), and the wave merge stage's, for
 * the partial verdict a refused pending-ledger rewrite rides out on
 * (`src/waveMerge.ts`). Both hand `buildTickVerdict` (`src/tickVerdict.ts`) an
 * argument list spelled by hand over a facts shape whose every fact but four
 * is optional, so a fact one site never passes compiles — and the verdict a
 * refused wave leaves behind is then silently narrower than the one the same
 * wave leaves on completing.
 *
 * The check is the seam's own (`.claude/rules/engineering.md`, *A seam gate
 * reads what the real writer wrote*): one wave — one queue, one chain, one set
 * of agents — driven twice, once completing and once with its ledger rewrite
 * refused, and the two real producers' verdicts compared field name for field
 * name. Nothing here hand-authors a verdict, and the wave is shaped to
 * populate the facts `buildTickVerdict` omits when they are empty: a
 * comparison over the unconditional floor alone agrees no matter which
 * optional fact either site forgot.
 */
describe("Dispatcher fanout — one wave through both verdict producers", () => {
  /** The span that will not resolve: C-RENDER-WALL's prompt refuses on it. */
  const FAILING_SPAN = "echo span-detail 1>&2; exit 3";
  /** What a writer outside this wave lands on the queue mid-wave. */
  const CORRUPT_BYTES = "{ corrupted mid-wave, not json";

  interface WaveLeg {
    verdict: TickVerdict;
    /** The refusing site's own class, absent on a leg that completed. */
    ledgerRefusal: string | undefined;
    /** Every entry file the queue directory holds after the tick, name → bytes. */
    queueAfter: Map<string, string>;
  }

  const queueFilesOnDisk = async (
    repo: string,
  ): Promise<Map<string, string>> => {
    const dir = queueDirOf(repo);
    const out = new Map<string, string>();
    for (const name of (await readdir(dir)).sort()) {
      if (name.endsWith(".json")) {
        out.set(name, await readFile(join(dir, name), "utf8"));
      }
    }
    return out;
  };

  /**
   * One wave, run into whichever verdict producer `corruptMidWave` selects.
   * Everything else — the queue, the chain, the agents, the operator's own
   * bystander edit — is the same on both legs, so a field the two verdicts
   * disagree about is the producers disagreeing and not the waves.
   *
   * The wave runs one slot wide, and that is what makes the comparison a
   * comparison. A pick's ledger rewrite is scoped to that pick
   * (`commitAttemptLedger`, `src/waveMerge.ts`), so the refusal fires at the
   * first rewrite past the corruption and the facts the refused verdict can
   * name are the facts recorded by then. One slot puts every entry through
   * provisioning, render, agent and merge in queue order, so the corruption
   * lands in the last entry's agent with every other fact already on the
   * wave — and the two legs' verdicts are one wave's facts read at one point,
   * rather than two waves read at different ones.
   */
  async function driveWave(
    target: Fixture,
    corruptMidWave: boolean,
  ): Promise<WaveLeg> {
    const flumeDir = join(target.repo, ".flume");

    // The file H-CONFLICT-TRUNK's span rewrites, and a writer outside the wave
    // moves under it (`mergeFailures`).
    await writeAndCommit(
      target.repo,
      "src/shared.ts",
      "baseline\n",
      "test: seed shared",
    );

    // One inline span, one arg: C-RENDER-WALL is the only entry whose prompt
    // refuses (`renderFailures`).
    await writeFile(
      join(target.configDir, "prompt.md"),
      "digest: !`{{CMD}}`\n",
      "utf8",
    );

    // The claim a sibling tick takes on A-TAKEN, at the engine's own address and
    // in the engine's own statement.
    const { commonDir, segment } = await git.checkoutAddress(target.repo);
    const takenClaim = entryClaimPath(
      commonDir,
      segment,
      entryClaimSlug("A-TAKEN"),
    );
    await mkdir(dirname(takenClaim), { recursive: true });

    const phase = makePhase({
      name: "build",
      concurrency: "fanout",
      // The queue directory is declared beside `src/**` for the refused leg's
      // sake: a decide read over a queue the phase could not rewrite is a bare
      // refusal wherever it happens (`readPendingForDecision`,
      // `src/pendingLedger.ts`), so a refill read past the corruption would
      // wall the wave with a throw of its own. Declared, it walls the refill
      // and nothing else, and the refusal under judgement stays the rewrite's.
      writablePaths: ["src/**", ".flume/plan/pending/**"],
      shouldRun: (ctx) => ctx.assignedEntry?.tag !== "E-DECLINE-ME",
      setupWorktree: async (ctx) => {
        if (ctx.worktreeKey === "B-SETUP-BOOM") {
          throw new Error("setupWorktree boom for B-SETUP-BOOM");
        }
        return undefined;
      },
      promptArgs: (ctx) => ({
        CMD: ctx.assignedEntry?.tag === "C-RENDER-WALL" ? FAILING_SPAN : "exit 0",
      }),
      // The chain's own ship consult, broken for exactly one entry: its span
      // lands on trunk and the predicate throws instead of ruling on it
      // (`shipFailures`). Every other merged span is ruled on normally, so
      // F-SHIP-ONE still ships.
      shipped: (ctx) => {
        if (ctx.entry.tag === "G-SHIP-THREW") {
          throw new Error("shipped hook boom for G-SHIP-THREW");
        }
        return [ctx.entry.tag];
      },
    });

    const chain: Chain = {
      phases: [phase],
      humanOnly: [],
      // A sibling takes A-TAKEN between this wave's selection and its stake: the
      // claim is planted as the batch is consulted, so the entry was pickable
      // when the batch was drawn and held by the time the wave staked it
      // (`stakeLosses`). A-TAKEN leads the queue for that reason — a later slot
      // re-reads the live claims and would skip it at selection instead.
      refusesEntry: (ctx: EntryRefusalContext) => {
        if (ctx.entry.tag === "A-TAKEN") {
          writeFileSync(
            takenClaim,
            renderPidClaim(process.pid, new Date()),
            "utf8",
          );
        }
        return false;
      },
    };

    const dispatcherWith = (agent: Agent): Dispatcher =>
      new Dispatcher({
        chainLoader: staticLoader(chain),
        repoRoot: target.repo,
        configDir: target.configDir,
        agent,
        log: silent,
        maxParallel: 1,
      });

    // A prior attempt filed under a tag the judged wave's queue no longer
    // carries, so that wave retires it and says which
    // (`clearedPriorAttempts`). The span walls on the writable-paths gate, so
    // the record it leaves is not retired by its own tick's rewrite the way a
    // shipped tag's is.
    await writePending(target.repo, [
      makeEntry("STALE-ONE", ["src/stale-one.ts"]),
    ]);
    new Baton(flumeDir).wake("build");
    await dispatcherWith(
      fanoutAgent({
        "stale-one": (cwd) =>
          writeAndCommit(cwd, "stale.txt", "x\n", "build: STALE-ONE"),
      }),
    ).tick();
    expect(existsSync(priorAttemptPath(flumeDir, entryRef("STALE-ONE")))).toBe(
      true,
    );

    // The judged wave, in the order one slot carries it: a stake lost, a
    // `setupWorktree` that throws, a prompt that refuses, an agent killed for
    // non-work reasons, an entry declined, a span that ships, a span whose
    // ship consult throws, a span the trunk
    // moves under, and — last, so that every fact above is already on the wave
    // when its rewrite runs — the span that walls on the fence and carries the
    // corruption.
    await writePending(target.repo, [
      makeEntry("A-TAKEN", ["src/a-taken.ts"]),
      makeEntry("B-SETUP-BOOM", ["src/b-setup-boom.ts"]),
      makeEntry("C-RENDER-WALL", ["src/c-render-wall.ts"]),
      makeEntry("D-PREEMPT-WALL", ["src/d-preempt-wall.ts"]),
      makeEntry("E-DECLINE-ME", ["src/e-decline-me.ts"]),
      makeEntry("F-SHIP-ONE", ["src/f-ship-one.ts"]),
      makeEntry("G-SHIP-THREW", ["src/g-ship-threw.ts"]),
      makeEntry("H-CONFLICT-TRUNK", ["src/h-conflict-trunk.ts"]),
      makeEntry("I-GATE-OUT", ["src/i-gate-out.ts"]),
    ]);
    new Baton(flumeDir).wake("build");

    const outcome = await dispatcherWith(
      // Registered for the four entries that reach an agent: E-DECLINE-ME,
      // C-RENDER-WALL, B-SETUP-BOOM or A-TAKEN arriving at one throws, which is the
      // loudest failure this fixture can take.
      fanoutAgent({
        // The host wall, not the work: a non-zero exit with no commit, which
        // the attempt classes a platform-preempt (`platformFailures`).
        "d-preempt-wall": async () => 137,
        "f-ship-one": (cwd) =>
          writeAndCommit(cwd, "src/f-ship-one.ts", "ok\n", "build: F-SHIP-ONE"),
        // Lands cleanly; the chain's `shipped` consult is what refuses it.
        "g-ship-threw": (cwd) =>
          writeAndCommit(cwd, "src/g-ship-threw.ts", "ok\n", "build: G-SHIP-THREW"),
        "h-conflict-trunk": async (cwd) => {
          // The trunk moves under this span after its worktree was cut from
          // it, so the pick below carries a diff whose context is gone and git
          // refuses it. The wave is one slot wide, so nothing of the engine's
          // is touching this checkout's index while this commit lands.
          await writeAndCommit(
            target.repo,
            "src/shared.ts",
            "from-trunk\n",
            "test: the trunk moves under the span",
          );
          await writeAndCommit(
            cwd,
            "src/shared.ts",
            "from-span\n",
            "build: H-CONFLICT-TRUNK",
          );
        },
        "i-gate-out": async (cwd) => {
          if (corruptMidWave) {
            await commitEntryFile(
              target.repo,
              entryFileName("CORRUPT"),
              CORRUPT_BYTES,
            );
          }
          await writeAndCommit(cwd, "outside.txt", "no\n", "build: I-GATE-OUT");
        },
      }),
    ).tick();

    expect(outcome.verdict).toBeDefined();
    return {
      verdict: outcome.verdict!,
      ledgerRefusal: outcome.ledgerRefusal,
      queueAfter: await queueFilesOnDisk(target.repo),
    };
  }

  let completing: WaveLeg;
  let refused: WaveLeg;
  const legFixtures: Fixture[] = [];

  beforeAll(async () => {
    // Two checkouts: a leg ships spans and rewrites — or refuses to rewrite —
    // the ledger its sibling leg needs untouched.
    for (const corruptMidWave of [false, true]) {
      const target = await makeFixture();
      legFixtures.push(target);
      const leg = await driveWave(target, corruptMidWave);
      if (corruptMidWave) refused = leg;
      else completing = leg;
    }
  });

  afterAll(async () => {
    for (const target of legFixtures) await target.cleanup();
  });

  it("a wave's ledger-refusal verdict names every fact field that wave's completing verdict names", async () => {
    // Non-vacuity, in two halves: each leg really is the producer it stands
    // for. The refused leg's rewrite never ran — the bytes that broke it stand
    // on the queue, where a rewrite derived from `[]` would have overwritten
    // them — and the completing leg's did, dropping the tag it shipped.
    expect(refused.ledgerRefusal).toBe("parse-failure");
    expect(refused.queueAfter.get(entryFileName("CORRUPT"))).toBe(
      CORRUPT_BYTES,
    );
    // Only the merge stage's producer summarizes a wave this way, so this is
    // the refused verdict's own site naming itself.
    expect(refused.verdict.summary).toContain(
      "pending-ledger rewrite refused",
    );
    expect(completing.ledgerRefusal).toBeUndefined();
    expect([...completing.queueAfter.keys()]).not.toContain(
      entryFileName("F-SHIP-ONE"),
    );
    // …and both legs carried the same wave the same distance: the span that
    // ships is on trunk, and the span the trunk moved under is not.
    for (const leg of [completing, refused]) {
      expect(leg.verdict.shippedTags).toEqual(["F-SHIP-ONE"]);
      expect(leg.verdict.mergeFailures?.map((f) => f.tag)).toEqual([
        "H-CONFLICT-TRUNK",
      ]);
    }

    // The claim: one fact set, two producers.
    expect(Object.keys(refused.verdict).sort()).toEqual(
      Object.keys(completing.verdict).sort(),
    );
  });

  it("the conditional-fact roster the two-producer verdict comparison reads is every fact buildTickVerdict omits when empty", async () => {
    // Every fact `buildTickVerdict` (`src/tickVerdict.ts`) spreads
    // conditionally, keyed off the shape's own optional half rather than
    // hand-listed against it: a fact the builder grows joins this roster or
    // the typecheck refuses it, so the comparison beside this one can never
    // read complete over a set narrower than its claim.
    //
    // A fact classified unreachable is vacuous-by-design, spelled:
    // `noCommit` classifies a tick that produced no usable commit and
    // `tipMoved` a span the wave refused to pick, and this wave picked one
    // and shipped it; `unclassedWalls` names the walls a wave held beside
    // the one it reports, and neither leg here holds a second — the
    // completing leg walls not at all, and the refused leg's two holders are
    // one throw the merge stage recorded and re-threw; `declinedWakes` names
    // the successors a handoff asked for and the engine did not wake, and
    // this chain declares no `humanOnly` phase and the fixture holds no
    // phase, so every name its handoff returns is woken — which is also what
    // keeps the two producers one fact set, since a walled wave never
    // reaches a handoff at all; `refillsClosed` names the tip a chain's own
    // refill predicate closed a wave's pulling at, and this fixture's phase
    // declares none; and `tickId` is the writer's stamp rather
    // than a fact either producer composes. Such a fact is
    // asserted absent below, never left to read as covered.
    const conditionalFacts: {
      [K in ConditionalTickVerdictFact]: "populated" | "unreachable";
    } = {
      noCommit: "unreachable",
      tipMoved: "unreachable",
      declined: "populated",
      provisionFailures: "populated",
      stakeLosses: "populated",
      renderFailures: "populated",
      mergeFailures: "populated",
      gateFailures: "populated",
      platformFailures: "populated",
      shipFailures: "populated",
      unclassedWalls: "unreachable",
      clearedPriorAttempts: "populated",
      declinedWakes: "unreachable",
      refillsClosed: "unreachable",
      // Unreachable from either producer by construction, and the only
      // member here that is: `tickId` is the writing *process's* identity,
      // stamped by `writeTickVerdict` (`src/tickVerdict.ts`) onto the record
      // it lands, never a fact a wave holds. A verdict `tick()` returns
      // carries none, which is exactly what the comparison below asserts.
      tickId: "unreachable",
      // Populated on both legs, and at the same point: F-SHIP-ONE's pick is
      // the only ship either leg makes, and the corruption the refused leg
      // carries lands in the *last* entry's agent — so the tip that ship
      // left was read under its own hold, well before the rewrite that
      // refuses.
      gatedTip: "populated",
    };
    const reach = Object.entries(conditionalFacts);
    const populated = reach
      .filter(([, kind]) => kind === "populated")
      .map(([field]) => field);
    // Non-vacuity in both directions: the roster reaches conditional facts
    // this wave really populates, and the unreachable half is a named few
    // rather than the roster quietly emptying itself.
    expect(populated.length).toBeGreaterThan(0);
    expect(reach.length - populated.length).toBe(6);

    const legs: [string, WaveLeg][] = [
      ["completing", completing],
      ["refused", refused],
    ];
    for (const [name, leg] of legs) {
      const keys = Object.keys(leg.verdict);
      for (const [field, kind] of reach) {
        if (kind === "populated") {
          expect(keys, `${name} verdict names ${field}`).toContain(field);
        } else {
          expect(keys, `${name} verdict names ${field}`).not.toContain(field);
        }
      }
      // What puts two of the six unreachable facts out of reach: this wave
      // shipped. The third is the wave holding one wall, not two; the fourth
      // is a handoff whose every returned name was woken; the fifth is a
      // phase declaring no refill predicate; the sixth is a field no
      // producer composes at all.
      expect(leg.verdict.committed).toBe(true);
    }
  });

  it("a wave whose shipped hook throws for one entry records one shipFailure whose tag names that entry", () => {
    const legs: [string, WaveLeg][] = [
      ["completing", completing],
      ["refused", refused],
    ];
    for (const [name, leg] of legs) {
      // Non-vacuity, and what makes the blame a choice rather than the only
      // candidate on the wave: two spans reached this wave's ship consult and
      // the other one returned, so a record naming G-SHIP-THREW is the engine
      // discriminating between them and not a set with one member.
      const consulted = leg.verdict.mergeOutcomes.filter(
        (o) => o.outcome === "merged" || o.outcome === "not-shipped",
      );
      expect(consulted.map((o) => o.entryTag).sort(), name).toEqual([
        "F-SHIP-ONE",
        "G-SHIP-THREW",
      ]);

      // The claim, read off the verdict the real wave wrote: one record,
      // blamed on the entry whose consult threw and on no other. A shipped
      // handoff keys its refusal read off exactly this tag
      // (`examples/plan-build-chain.ts`), so a one-sided change to the blame the
      // engine stamps reds here instead of handing that reader a set it cannot
      // key on.
      const failures = leg.verdict.shipFailures ?? [];
      expect(
        failures.map((f) => f.tag),
        name,
      ).toEqual(["G-SHIP-THREW"]);
      expect(failures[0]?.message, name).toContain(
        "shipped hook boom for G-SHIP-THREW",
      );
      // Both halves of the pairing or neither (`StageFailureEntry`,
      // `src/tickVerdict.ts`): the supervisor's quarantine leg holds the
      // blamed entry under the second one.
      expect(failures[0]?.quarantineKey, name).toEqual(expect.any(String));
    }
  });
});

/**
 * A two-entry wave where one slot's own leg throws outside any ledger read.
 *
 * The arming is the tip read `runAttempt` makes once its agent returns,
 * refused for BOOM-B's worktree alone ({@link refuseBoomBTipRead}). SHIP-A's
 * slot is untouched, so its span cherry-picks, gates and lands on trunk while
 * BOOM-B's leg is tearing the wave down beside it.
 *
 * Returns the tick settled either way — outcome or throw — because whether it
 * throws at all is one of the properties under test, and the denial count so
 * each case pins the wall it is about on the arming rather than on the surface
 * the wall is supposed to reach.
 */
async function waveTornDownByASlotLeg(): Promise<{
  outcome: Awaited<ReturnType<Dispatcher["tick"]>> | undefined;
  thrown: unknown;
  tipDenials: number;
}> {
  await writePending(fx.repo, [
    makeEntry("SHIP-A", ["src/a.ts"]),
    makeEntry("BOOM-B", ["src/b.ts"]),
  ]);
  new Baton(join(fx.repo, ".flume")).wake("build");
  await writeFile(join(fx.configDir, "prompt.md"), "task: {{TASK}}\n", "utf8");
  const tip = refuseBoomBTipRead();

  const phase = makePhase({
    name: "build",
    concurrency: "fanout",
    writablePaths: ["src/**"],
    promptArgs: () => ({ TASK: "ship it" }),
  });

  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({ phases: [phase], humanOnly: [] }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: fanoutAgent({
      "ship-a": (cwd) =>
        writeAndCommit(cwd, "src/a.ts", "from-A\n", "build(SHIP-A): ship"),
      // Commits nothing and arms the wall: the read that follows this return
      // is the one that refuses.
      "boom-b": async () => {
        tip.arm();
      },
    }),
    log: silent,
    maxParallel: 2,
  });

  let thrown: unknown;
  const outcome = await dispatcher.tick().catch((err: unknown) => {
    thrown = err;
    return undefined;
  });
  return { outcome, thrown, tipDenials: tip.denials() };
}

it("a wave whose slot leg throws outside a ledger read still writes the settled wave's verdict", async () => {
  const { outcome, thrown, tipDenials } = await waveTornDownByASlotLeg();

  // Vacuity pins for the arm this case exists to judge: a slot leg's read
  // really refused, the tick really was torn down, and by a throw that is no
  // ledger refusal — without the last the assertions below would hold over the
  // `WaveLedgerRefusal` arm the suites above already cover.
  expect(tipDenials).toBeGreaterThan(0);
  expect(outcome?.failed).toBe(true);
  expect(outcome?.summary).toContain(BOOM_B_TIP_READ_REFUSED);
  expect(outcome?.ledgerRefusal).toBeUndefined();

  // The claim, in three parts. `tick()` returns rather than re-throwing…
  expect(thrown).toBeUndefined();
  // …the verdict rides the outcome the CLI persists…
  expect(outcome?.verdict).toBeDefined();
  // …and the real writer really lands it under the state root, where the
  // supervisor and the next tick read it (`spec/loop.md`, *The tick verdict —
  // one facts artifact*).
  const flumeDir = join(fx.repo, ".flume");
  // Written and read back under one invocation identity, the way a tick
  // process and its supervisor pair them (`TickVerdict.tickId`,
  // `src/tickVerdict.ts`).
  const tickId = "wave-torn-down-by-a-slot-leg";
  await writeTickVerdict(flumeDir, outcome!.verdict!, tickId);
  const onDisk = await readTickVerdict(flumeDir, "build", tickId);
  expect(onDisk?.phaseName).toBe("build");
  expect(onDisk?.summary).toContain("a slot leg threw");
  // The tick's whole agent spend, which is what went unwritten: one row for
  // the agent that ran, none for the entry whose render never reached one.
  expect(onDisk?.invocations.map((i) => i.entryTag)).toEqual(["SHIP-A"]);

  // And the exit class does not move: the chain mounted, the wave ran, so
  // this is the ordinary harness error a bare re-throw already exited with —
  // never the mount-dead fail-fast that would burn the rest of a `flume loop`
  // run against a wall that is not there.
  expect(tickExitCode(outcome!)).toBe(1);
  expect(tickExitCode(outcome!)).not.toBe(EX_MOUNT_DEAD);
});

it("the verdict a wave writes after a slot leg throws names every span it landed on trunk", async () => {
  const { outcome, thrown, tipDenials } = await waveTornDownByASlotLeg();

  // Same vacuity pins, plus the one this case turns on: the wave really did
  // carry a span onto trunk before it was torn down, so "names every span"
  // is a claim over a non-empty set.
  expect(thrown).toBeUndefined();
  expect(tipDenials).toBeGreaterThan(0);
  expect(outcome?.failed).toBe(true);
  expect(outcome?.ledgerRefusal).toBeUndefined();
  expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(true);
  expect(existsSync(join(fx.repo, "src", "b.ts"))).toBe(false);

  const verdict = outcome?.verdict;
  expect(verdict).toBeDefined();
  expect(verdict?.tags).toContain("SHIP-A");
  expect(verdict?.shippedTags).toEqual(["SHIP-A"]);
  expect(verdict?.committed).toBe(true);
  // The operator's fact the spec calls the point of the record: the landed
  // span's base and head, so it is cherry-pickable by hand from the verdict
  // alone.
  expect(verdict?.mergeOutcomes).toEqual([
    {
      entryTag: "SHIP-A",
      outcome: "merged",
      baseSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      headSha: expect.stringMatching(/^[0-9a-f]{40}$/),
    },
  ]);
  // The entry the throw came from is named too — provisioned, never shipped.
  expect(verdict?.tags).toContain("BOOM-B");
});

/**
 * spec/worktrees.md, *Batched merges*: one merge of a wave carrying up to
 * `supervisorPolicy.mergeBatch` of the spans that have finished and are waiting
 * on the ship lock — cherry-picked in order onto one candidate, gated once over
 * it, shipped in one ledger commit and one fast-forward, and discarded with
 * that candidate when a gate reds or a pick conflicts.
 *
 * Every case here plants a **live** ship lock before the wave and releases it
 * off the engine's own queue-depth line (`offerAttempt`, `src/waveMerge.ts`).
 * That is what makes "several spans are waiting when the merge takes the lock"
 * an event rather than a race: a wave merges each span as its agent finishes,
 * so without a holder the first span merges alone and a batch forms only if two
 * agents happen to land in the same window ({@link batchedWave}).
 */
describe("Dispatcher fanout — a merge carries a batch of spans, gated once (spec/worktrees.md 'Batched merges')", () => {
  const lockPathFor = (repo: string): string =>
    join(repo, ".git", "flume", "ship.lock");

  /**
   * What a wave says about itself, read before any claim about how its merge
   * partitioned the spans: the line it walled on, if it walled, and every
   * merge-stage failure its verdict recorded. A trunk-scoped wall takes the
   * spans still waiting on the lock off the merges with it
   * (`abandonWaiting`, `src/waveMerge.ts`), and a wall declared per span
   * carries that span nowhere, so either leaves an `afterMerge` gate below
   * unrun — and a case that judged its partition first would red on an empty
   * array while the cause sat unread on the verdict (`spec/cli.md`, *win32 is
   * a supported host*: a lane's red is a finding only as far as it names its
   * own cause).
   */
  type WaveFacts = {
    /** The wall's own line, as the failed tick states it; absent if none. */
    wall: string | undefined;
    /** One message per merge-stage failure on the verdict, in its order. */
    mergeFailures: string[];
  };
  const waveFacts = (outcome: TickOutcome): WaveFacts => ({
    wall: outcome.failed === true ? outcome.summary : undefined,
    mergeFailures: (outcome.verdict?.mergeFailures ?? []).map((f) => f.message),
  });
  /** A wave that reached its merges: nothing walled, no span's carry failed. */
  const reachedMerge: WaveFacts = { wall: undefined, mergeFailures: [] };

  /**
   * Run one `build` wave over `entries` at a declared `mergeBatch`, with a
   * sibling tick holding the ship lock until `release` of this wave's spans are
   * waiting on it.
   *
   * The planted claim names this process, which is live, so the engine waits on
   * it rather than reclaiming it — the same plant the worktree-lock scope case
   * uses. It is removed from the wait's own continuation, so the release is the
   * engine's line and not a sleep; a wait that blows removes it anyway, so the
   * case reds on the blown wait it names instead of hanging on a tick that can
   * never take the lock.
   */
  async function batchedWave(opts: {
    entries: PendingEntry[];
    mergeBatch: number;
    gates: Gate[];
    /**
     * Each slot's agent body, by worktree slug. The engine's own log lines so
     * far are the second argument, so a body that must finish *after* a
     * sibling's span is already queued waits on the line the engine writes as
     * it queues it (`offerAttempt`, `src/waveMerge.ts`) rather than on the
     * sibling's agent returning, which is a different moment.
     */
    agent: Record<
      string,
      (cwd: string, lines: readonly string[]) => Promise<number | void>
    >;
    /** How many of this wave's spans must be waiting before the lock is freed. */
    release: number;
  }): Promise<{
    outcome: TickOutcome;
    facts: WaveFacts;
    lines: string[];
    preHead: string;
  }> {
    await writePending(fx.repo, opts.entries);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const preHead = await head(fx.repo);
    const lockPath = lockPathFor(fx.repo);
    await mkdir(dirname(lockPath), { recursive: true });
    await writeFile(lockPath, renderPidClaim(process.pid, new Date()), "utf8");

    const lines: string[] = [];
    const log: Logger = {
      info: (l) => lines.push(l),
      warn: (l) => lines.push(l),
      error: (l) => lines.push(l),
    };
    const released = (async () => {
      try {
        await waitFor(
          `${opts.release} of this wave's span(s) waiting on the planted ship lock`,
          () =>
            lines.find((l) =>
              l.includes(`${opts.release} span(s) waiting on the ship lock`),
            ),
        );
      } finally {
        await rm(lockPath, { force: true });
      }
    })();

    const chain: Chain = {
      phases: [
        makePhase({
          name: "build",
          concurrency: "fanout",
          gates: opts.gates,
        }),
      ],
      humanOnly: [],
      supervisorPolicy: { mergeBatch: opts.mergeBatch },
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent(
        Object.fromEntries(
          Object.entries(opts.agent).map(([slug, body]) => [
            slug,
            (cwd: string) => body(cwd, lines),
          ]),
        ),
      ),
      log,
      maxParallel: 4,
    });
    const outcome = await dispatcher.tick();
    await released;
    return { outcome, facts: waveFacts(outcome), lines, preHead };
  }

  /** An agent action that writes one file and commits it under the entry's tag. */
  const shipsFile =
    (tag: string, rel: string, content: string) =>
    async (cwd: string): Promise<void> => {
      await writeAndCommit(cwd, rel, content, `build(${tag}): ship`);
    };

  /** Every span of one `afterMerge` invocation, by tag — a batch's, or the one span's. */
  const tagsOf = (ctx: GateContext | BatchGateContext): string[] =>
    ctx.batch === undefined
      ? [ctx.assignment?.entry.tag ?? "(no entry)"]
      : ctx.batch.map((s) => s.assignment?.entry.tag ?? "(no entry)");

  /**
   * Where one `afterMerge` run happened and what the primary checkout held
   * while it ran — read inside the gate, because "trunk never named the
   * batch" is only observable from inside the window the candidate exists in.
   */
  type GateSite = {
    /** The tree the gate ran in. */
    tree: string;
    /** Which of `files` that tree holds. */
    treeHolds: string[];
    /** The primary checkout's tip, as the gate found it. */
    trunkTip: string;
    /** Which of `files` the primary checkout holds. */
    trunkHolds: string[];
  };
  const siteOf = async (
    ctx: GateContext | BatchGateContext,
    files: string[],
  ): Promise<GateSite> => ({
    tree: ctx.repoRoot,
    treeHolds: files.filter((f) => existsSync(join(ctx.repoRoot, f))),
    trunkTip: await head(fx.repo),
    trunkHolds: files.filter((f) => existsSync(join(fx.repo, f))),
  });

  /**
   * The shas trunk's own reflog records since `from`, newest first — one entry
   * per update of the ref, which is what makes "one fast-forward" a count
   * rather than an inference from the tip the tick ended at.
   */
  const trunkUpdatesSince = async (from: string): Promise<string[]> => {
    const { stdout: branch } = await exec(
      "git",
      ["rev-parse", "--abbrev-ref", "HEAD"],
      { cwd: fx.repo },
    );
    const { stdout } = await exec(
      "git",
      ["reflog", "show", "--format=%H", branch.trim()],
      { cwd: fx.repo },
    );
    const log = stdout.trim().split("\n").filter((l) => l !== "");
    // Vacuity: the ref's log has to reach the tip the batch started from, or
    // "the updates since it" is a slice of a log that never recorded it.
    expect(log).toContain(from);
    return log.slice(0, log.indexOf(from));
  };

  /** Every merge candidate still registered on the fixture repo. */
  const candidatesLeft = async (): Promise<string[]> =>
    (await readdir(join(fx.repo, ".git", "worktrees")).catch(() => [])).filter(
      (d) => d.startsWith("candidate-"),
    );

  it("a batch whose fast-forward uncommitted work refused rows that fate for every span", async () => {
    // Two spans on one candidate, gated once over it, and the operator's
    // unstaged edit lands on a path one of them rewrote while that gate runs.
    // Trunk declines the move for the same reason a single span's carry meets
    // it, so no span of the batch is on trunk — and the fate is every span's,
    // because the refusal was.
    const seen: string[][] = [];
    const { outcome, preHead } = await batchedWave({
      entries: [
        makeEntry("BATCH-FF-A", ["README.md"]),
        makeEntry("BATCH-FF-B", ["src/batch-ff-b.ts"]),
      ],
      mergeBatch: 2,
      release: 2,
      gates: [
        {
          name: "batch-ff-writer",
          when: "afterMerge",
          batches: true,
          async run(ctx) {
            seen.push(tagsOf(ctx).sort());
            await writeFile(
              join(fx.repo, "README.md"),
              "operator's own line\n",
            );
            return { ok: true, message: "clean" };
          },
        },
      ],
      agent: {
        "batch-ff-a": shipsFile("BATCH-FF-A", "README.md", "A's line\n"),
        "batch-ff-b": shipsFile("BATCH-FF-B", "src/batch-ff-b.ts", "B's line\n"),
      },
    });

    // Vacuity: one gate run over both spans, so this really is a batch's
    // fast-forward being refused and not two serial carries — and the
    // refusal left no serial pass behind it, which a `discarded` batch would
    // have run.
    expect(seen).toEqual([["BATCH-FF-A", "BATCH-FF-B"]]);
    expect(await head(fx.repo)).toBe(preHead);
    expect(await candidatesLeft()).toEqual([]);

    // Every span's own row, and no tick fact: nothing raced, the checkout
    // declined. Read by tag and not by position — a batch's pick order is the
    // order its agents happened to finish in (`offerAttempt`,
    // `src/waveMerge.ts`), which this case does not rule on.
    expect(
      [...(outcome.verdict?.mergeOutcomes ?? [])]
        .sort((a, b) => (a.entryTag ?? "").localeCompare(b.entryTag ?? ""))
        .map((r) => [r.entryTag, r.outcome]),
    ).toEqual([
      ["BATCH-FF-A", "uncommitted-work"],
      ["BATCH-FF-B", "uncommitted-work"],
    ]);
    expect(outcome.verdict?.tipMoved).toBeUndefined();
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "BATCH-FF-A",
      "BATCH-FF-B",
    ]);
  });

  it("a merge carries up to mergeBatch finished spans of the same tick", async () => {
    // Three spans waiting, two per merge: the first merge takes two and the
    // second takes the remainder, which is what "up to" buys over "every span
    // waiting".
    const seen: string[][] = [];
    const { outcome, facts } = await batchedWave({
      entries: [
        makeEntry("CAP-A", ["src/cap-a.ts"]),
        makeEntry("CAP-B", ["src/cap-b.ts"]),
        makeEntry("CAP-C", ["src/cap-c.ts"]),
      ],
      mergeBatch: 2,
      release: 3,
      gates: [
        {
          name: "batch-width",
          when: "afterMerge",
          batches: true,
          async run(ctx) {
            seen.push(tagsOf(ctx));
            return { ok: true, message: "" };
          },
        },
      ],
      agent: {
        "cap-a": shipsFile("CAP-A", "src/cap-a.ts", "a\n"),
        "cap-b": shipsFile("CAP-B", "src/cap-b.ts", "b\n"),
        "cap-c": shipsFile("CAP-C", "src/cap-c.ts", "c\n"),
      },
    });

    // The wave's own facts first: the tick did not wall and no span's carry
    // failed, so the gate runs below are the partition this case rules on
    // rather than what a wall left of it — and a run where nothing reached
    // the gate reds on the merge-stage line instead of an empty array.
    expect(facts).toEqual(reachedMerge);
    // Vacuity pin: three spans were carried, so the widths below are a
    // partition of a populated set rather than a verdict over nothing.
    expect(seen.flat().sort()).toEqual(["CAP-A", "CAP-B", "CAP-C"]);
    // Which of the three finished first is a fact about the machine, so the
    // claim is the shape of the partition and not which tag sits where.
    expect(seen.map((g) => g.length)).toEqual([2, 1]);
    expectShippedTags(outcome.result, ["CAP-A", "CAP-B", "CAP-C"]);
  });

  it("a batch row carries its span's assignment whole", async () => {
    // Two decomposed sessions in one merge: the batch withholds the
    // assignment at the top level, so the only place a path-judging gate can
    // read a declaration is the span record it belongs to.
    const step = (tag: string, parent: string, path: string): PendingEntry => ({
      ...makeEntry(tag, [path]),
      kind: "step",
      parent,
    });
    const seen: Array<Array<{ entry: string; steps: string[] }>> = [];
    const { outcome } = await batchedWave({
      entries: [
        makeEntry("BATCH-WORK-A", ["src/batch-a.ts"]),
        step("BATCH-STEP-A", "BATCH-WORK-A", "src/batch-a-step.ts"),
        makeEntry("BATCH-WORK-B", ["src/batch-b.ts"]),
        step("BATCH-STEP-B1", "BATCH-WORK-B", "src/batch-b-one.ts"),
        step("BATCH-STEP-B2", "BATCH-WORK-B", "src/batch-b-two.ts"),
      ],
      mergeBatch: 2,
      release: 2,
      gates: [
        {
          name: "batch-steps",
          when: "afterMerge",
          batches: true,
          async run(ctx) {
            // The top-level assignment is withheld, which is what makes the
            // per-span records the only reading — asserted here rather than
            // trusted, since a context filled with the last pick's would
            // satisfy the per-span claim below for one of the two spans.
            expect(ctx.assignment).toBeUndefined();
            seen.push(
              (ctx.batch ?? []).map((s) => ({
                entry: s.assignment?.entry.tag ?? "(no entry)",
                steps: [...(s.assignment?.steps ?? [])]
                  .map((e) => e.tag)
                  .sort(),
              })),
            );
            return { ok: true, message: "" };
          },
        },
      ],
      agent: {
        "batch-work-a": shipsFile("BATCH-WORK-A", "src/batch-a.ts", "a\n"),
        "batch-work-b": shipsFile("BATCH-WORK-B", "src/batch-b.ts", "b\n"),
      },
    });

    // Non-vacuity: one merge carried both spans, so the pairing below is a
    // batch's reading and not two single-span contexts in sequence.
    expect(seen.map((g) => g.length)).toEqual([2]);
    expectShippedTags(outcome.result, [
      "BATCH-STEP-A",
      "BATCH-STEP-B1",
      "BATCH-STEP-B2",
      "BATCH-WORK-A",
      "BATCH-WORK-B",
    ]);
    // Each span's own assignment, whichever order the batch picked them in:
    // the one-step session and the two-step one are told apart by the steps
    // on their own records.
    expect(
      [...seen[0]!].sort((x, y) => (x.entry < y.entry ? -1 : 1)),
    ).toEqual([
      { entry: "BATCH-WORK-A", steps: ["BATCH-STEP-A"] },
      {
        entry: "BATCH-WORK-B",
        steps: ["BATCH-STEP-B1", "BATCH-STEP-B2"],
      },
    ]);
  });

  it("a batch's spans are picked in order onto one candidate and gated once over it", async () => {
    const files = ["src/once-a.ts", "src/once-b.ts"];
    /** One `afterMerge` run: the gate, the picks it was handed, and where it ran. */
    const runs: Array<
      {
        gate: string;
        spans: { tag: string; commitSha: string; landedOnSha: string }[];
      } & GateSite
    > = [];
    const probe = (name: string): Gate => ({
      name,
      when: "afterMerge",
      batches: true,
      async run(ctx) {
        runs.push({
          gate: name,
          spans: (ctx.batch ?? []).map((span) => ({
            tag: span.assignment?.entry.tag ?? "(no entry)",
            commitSha: span.commitSha,
            landedOnSha: span.landedOnSha,
          })),
          ...(await siteOf(ctx, files)),
        });
        return { ok: true, message: "" };
      },
    });
    const { outcome, preHead } = await batchedWave({
      entries: [
        makeEntry("ONCE-A", ["src/once-a.ts"]),
        makeEntry("ONCE-B", ["src/once-b.ts"]),
      ],
      mergeBatch: 2,
      release: 2,
      gates: [probe("once-first"), probe("once-second")],
      agent: {
        "once-a": shipsFile("ONCE-A", "src/once-a.ts", "a\n"),
        "once-b": shipsFile("ONCE-B", "src/once-b.ts", "b\n"),
      },
    });

    // Two gates, two spans: four runs is the per-span merge, two is the
    // batched one — gated once over the batch, by each gate.
    expect(runs.map((r) => r.gate)).toEqual(["once-first", "once-second"]);
    for (const run of runs) {
      // Picked in order onto one tree, read off the only account of the picks
      // a batch gate gets: the first span landed on the tip the candidate was
      // cut at, and the second onto the commit the first produced. Two
      // distinct entries, so neither pick can have been a no-op the chain
      // would read through.
      expect(run.spans).toHaveLength(2);
      expect(run.spans[0]!.landedOnSha).toBe(preHead);
      expect(run.spans[1]!.landedOnSha).toBe(run.spans[0]!.commitSha);
      expect(run.spans[1]!.commitSha).not.toBe(run.spans[0]!.commitSha);
      expect(run.spans.map((span) => span.tag).sort()).toEqual([
        "ONCE-A",
        "ONCE-B",
      ]);
      // And that tree is a candidate, not the checkout an operator reads: it
      // holds both spans while trunk holds neither and stands exactly where
      // the wave found it.
      expect(run.tree).not.toBe(fx.repo);
      expect(run.treeHolds).toEqual(files);
      expect(run.trunkTip).toBe(preHead);
      expect(run.trunkHolds).toEqual([]);
    }
    // One candidate for the batch, not one per gate.
    expect(new Set(runs.map((r) => r.tree)).size).toBe(1);
    expectShippedTags(outcome.result, ["ONCE-A", "ONCE-B"]);
  });

  it("a green batch ships every span in one ledger commit and one fast-forward", async () => {
    const { outcome, preHead } = await batchedWave({
      entries: [
        makeEntry("LEDGER-A", ["src/ledger-a.ts"]),
        makeEntry("LEDGER-B", ["src/ledger-b.ts"]),
      ],
      mergeBatch: 2,
      release: 2,
      // No `afterMerge` gate: a phase with none batches at the declared width,
      // because there is no reader to misread the batch (`mergeBatchWidth`,
      // `src/gateBatch.ts`).
      gates: [],
      agent: {
        "ledger-a": shipsFile("LEDGER-A", "src/ledger-a.ts", "a\n"),
        "ledger-b": shipsFile("LEDGER-B", "src/ledger-b.ts", "b\n"),
      },
    });

    expectShippedTags(outcome.result, ["LEDGER-A", "LEDGER-B"]);
    // One rewrite for the pair, not one per span — half the claim.
    expect(outcome.result?.ledgerCommitShas).toHaveLength(1);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    expect(await readFile(join(fx.repo, "src/ledger-a.ts"), "utf8")).toBe("a\n");
    expect(await readFile(join(fx.repo, "src/ledger-b.ts"), "utf8")).toBe("b\n");
    // The other half, counted off the ref's own log: one update since the tip
    // the batch started from, landing on the tick's own tip. Both picks and
    // the ledger commit rode it — a pick-onto-trunk merge would have left one
    // update per span and another for the commit on top.
    const tip = await head(fx.repo);
    expect(await trunkUpdatesSince(preHead)).toEqual([tip]);
    // Non-vacuity: that one move carried everything the batch produced.
    const reachable = await reachableFrom(tip);
    expect(reachable).toContain(outcome.result?.ledgerCommitShas?.[0]);
    for (const row of outcome.verdict?.mergeOutcomes ?? [])
      expect(reachable).toContain(row.headSha);
  });

  it("a batched ship commit's subject names its tags in the order of the pick commits beneath it", async () => {
    // Which sibling finishes first is a race between agents and the engine
    // owes no order among a batch's spans, so neither side of the comparison
    // below may name one. What the engine does owe is the *relation*: the
    // tags the ledger subject names, in the order of the commits it sits on.
    // Both sequences are therefore read off this run's own log.
    //
    // The arming is from the agent side: SUBJECT-A's body does not commit
    // until SUBJECT-Z's span is already waiting on the planted lock, so this
    // run's pick order is the reverse of the tags' sorted spelling. That is
    // what makes a sorted subject — the alternative the ruling rejected — a
    // different value every time rather than the same one half the time.
    const { outcome } = await batchedWave({
      entries: [
        makeEntry("SUBJECT-Z", ["src/subject-z.ts"]),
        makeEntry("SUBJECT-A", ["src/subject-a.ts"]),
      ],
      mergeBatch: 2,
      release: 2,
      // No `afterMerge` gate: the batch is at the declared width with no
      // reader to misread it, and the subject is the only observable this
      // case asks for.
      gates: [],
      agent: {
        "subject-z": shipsFile("SUBJECT-Z", "src/subject-z.ts", "z\n"),
        "subject-a": async (cwd, lines) => {
          await waitFor("SUBJECT-Z's span waiting on the ship lock", () =>
            lines.find((l) => l.includes("SUBJECT-Z is done")),
          );
          await shipsFile("SUBJECT-A", "src/subject-a.ts", "a\n")(cwd);
        },
      },
    });

    // Before the verdict: the wait this case's agent body held ended on its
    // event rather than its ceiling, or the order it arms is whatever the
    // race happened to produce (`runAgentBody`,
    // `tests/helpers/dispatcherFixture.ts`).
    expectNoFindings(throwsInAgentBodies());
    expectShippedTags(outcome.result, ["SUBJECT-A", "SUBJECT-Z"]);
    // One ledger commit for the pair, which is what makes the subject on top
    // of the log the batch's own rather than one span's.
    expect(outcome.result?.ledgerCommitShas).toHaveLength(1);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);

    const { stdout: log } = await exec(
      "git",
      ["log", "--format=%s", "-n", "3"],
      { cwd: fx.repo },
    );
    const subjects = log.trim().split("\n");
    expect(subjects).toHaveLength(3);
    // Bottom-up: the picks in the order they were applied, under the one
    // ledger commit on top.
    const picked = subjects
      .slice(1)
      .reverse()
      .map((subject) => {
        const tag = /^build\((.+)\): ship$/.exec(subject)?.[1];
        // Loud rather than a comparison against nothing: a commit beneath the
        // ledger commit that is not one of this batch's picks means the slice
        // is reading some bystander's subject.
        if (tag === undefined) throw new Error(`not a pick commit: ${subject}`);
        return tag;
      });
    // Non-vacuity, three ways: the candidate carried two spans and not one,
    // they were this wave's two distinct entries, and the sequence they were
    // picked in is not its own sorted spelling — so there is an order for the
    // subject to be wrong about.
    expect(picked).toHaveLength(2);
    expect([...picked].sort()).toEqual(["SUBJECT-A", "SUBJECT-Z"]);
    expect(picked).not.toEqual([...picked].sort());

    // The claim: the subject's tag sequence, element for element, is the
    // sequence of the picks it sits on.
    const prefix = "chore(flume): ship ";
    const ledger = subjects[0] ?? "";
    expect(ledger.slice(0, prefix.length)).toBe(prefix);
    expect(ledger.slice(prefix.length).split(", ")).toEqual(picked);
  });

  it("a batch whose fast-forward meets a moved trunk is carried again onto the tip the writer left", async () => {
    // The batch's one gate run is the window: the candidate is cut, both
    // spans are picked onto it, and trunk has not yet fast-forwarded to it.
    // An operator's commit landing there refuses the move — and the batch is
    // the unit that is carried again, cut at the tip the commit left, rather
    // than falling to the serial pass a red batch or a conflict falls to.
    const seen: string[][] = [];
    const operatorCommits: Gate = {
      name: "batch-absorb-operator",
      when: "afterMerge",
      batches: true,
      async run(ctx) {
        seen.push(tagsOf(ctx).sort());
        if (seen.length === 1) {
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

    const { outcome } = await batchedWave({
      entries: [
        makeEntry("ABSORB-A", ["src/absorb-a.ts"]),
        makeEntry("ABSORB-B", ["src/absorb-b.ts"]),
      ],
      mergeBatch: 2,
      release: 2,
      gates: [operatorCommits],
      agent: {
        "absorb-a": shipsFile("ABSORB-A", "src/absorb-a.ts", "a\n"),
        "absorb-b": shipsFile("ABSORB-B", "src/absorb-b.ts", "b\n"),
      },
    });

    // Vacuity, and the claim's first half: the gates ruled over a batch of
    // two twice — the candidate trunk moved under, then the one cut at the
    // tip it moved to — rather than the spans falling to one merge each.
    expect(seen).toEqual([
      ["ABSORB-A", "ABSORB-B"],
      ["ABSORB-A", "ABSORB-B"],
    ]);

    // The second half: both spans are on trunk over the commit that moved it,
    // under the one ledger commit that retired the pair, and the absorption
    // is no one's interference.
    expectShippedTags(outcome.result, ["ABSORB-A", "ABSORB-B"]);
    expect(outcome.result?.ledgerCommitShas).toHaveLength(1);
    expect(outcome.verdict?.tipMoved ?? false).toBe(false);
    expect(readPendingFromDisk(fx.repo)).toEqual([]);
    expect(await candidatesLeft()).toEqual([]);
    const { stdout: log } = await exec(
      "git",
      ["log", "--format=%s", "-n", "4"],
      { cwd: fx.repo },
    );
    // The shape, not the sequence: the two picks and the tags the ledger
    // subject names sit in the order the agents happened to finish in
    // (`offerAttempt`, `src/waveMerge.ts`), which this case does not arm, so
    // each is read as a set here — the subject against the picks beneath it
    // is the sibling case "a batched ship commit's subject names its tags in
    // the order of the pick commits beneath it". What the carry decides is
    // the layering — the operator's commit at the bottom, both picks
    // re-applied above it, one ledger commit on top.
    const subjects = log.trim().split("\n");
    expect(subjects).toHaveLength(4);
    expect(subjects.at(-1)).toBe("docs: an operator's own commit");
    expect(subjects.slice(1, 3).sort()).toEqual([
      "build(ABSORB-A): ship",
      "build(ABSORB-B): ship",
    ]);
    const prefix = "chore(flume): ship ";
    const ledger = subjects[0] ?? "";
    expect(ledger.slice(0, prefix.length)).toBe(prefix);
    expect(ledger.slice(prefix.length).split(", ").sort()).toEqual([
      "ABSORB-A",
      "ABSORB-B",
    ]);
  });

  it("a sibling tick's spans are never carried in this tick's batch", async () => {
    // The sibling's entry is claimed, as an entry in flight is
    // (spec/pending.md, *Claims — an entry in flight is left alone*), so this
    // wave never selects it and has no span for it to batch. The batch below is
    // this wave's own two and nothing else, with the sibling's tag still
    // pending behind it.
    const sibling = makeEntry("SIBLING-HELD", ["src/sibling.ts"]);
    const { commonDir, segment } = await git.checkoutAddress(fx.repo);
    const claimPath = entryClaimPath(
      commonDir,
      segment,
      entryClaimSlug(sibling.tag),
    );
    await mkdir(dirname(claimPath), { recursive: true });
    await writeFile(claimPath, renderPidClaim(process.pid, new Date()), "utf8");

    const seen: string[][] = [];
    const { outcome } = await batchedWave({
      entries: [
        makeEntry("MINE-A", ["src/mine-a.ts"]),
        sibling,
        makeEntry("MINE-B", ["src/mine-b.ts"]),
      ],
      mergeBatch: 3,
      release: 2,
      gates: [
        {
          name: "batch-membership",
          when: "afterMerge",
          batches: true,
          async run(ctx) {
            seen.push(tagsOf(ctx));
            return { ok: true, message: "" };
          },
        },
      ],
      agent: {
        "mine-a": shipsFile("MINE-A", "src/mine-a.ts", "a\n"),
        "mine-b": shipsFile("MINE-B", "src/mine-b.ts", "b\n"),
        // Registered so a wave that *did* pick the claimed entry fails loudly
        // here rather than as a quiet absence from the batch below.
        "sibling-held": shipsFile("SIBLING-HELD", "src/sibling.ts", "s\n"),
      },
    });

    // One merge, carrying exactly this tick's two spans at a width that would
    // have taken a third had one been waiting.
    expect(seen).toHaveLength(1);
    expect([...seen[0]!].sort()).toEqual(["MINE-A", "MINE-B"]);
    expectShippedTags(outcome.result, ["MINE-A", "MINE-B"]);
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      "SIBLING-HELD",
    ]);
  });

  it("a red batch discards its candidate and merges its spans one at a time", async () => {
    // Red over a batch, green over a span: the one gate shape that separates
    // "the batch was gated" from "each span was".
    const calls: Array<number | null> = [];
    const files = ["src/red-a.ts", "src/red-b.ts"];
    /** Where the batch's own run happened, and what trunk held while it did. */
    const batchSites: GateSite[] = [];
    const { outcome, preHead } = await batchedWave({
      entries: [
        makeEntry("RED-A", ["src/red-a.ts"]),
        makeEntry("RED-B", ["src/red-b.ts"]),
      ],
      mergeBatch: 2,
      release: 2,
      gates: [
        {
          name: "batch-only-red",
          when: "afterMerge",
          batches: true,
          async run(ctx) {
            calls.push(ctx.batch === undefined ? null : ctx.batch.length);
            if (ctx.batch === undefined) return { ok: true, message: "span ok" };
            batchSites.push(await siteOf(ctx, files));
            return { ok: false, message: "batch refused" };
          },
        },
      ],
      agent: {
        "red-a": shipsFile("RED-A", "src/red-a.ts", "a\n"),
        "red-b": shipsFile("RED-B", "src/red-b.ts", "b\n"),
      },
    });

    // One batched run, then one run per span: the extra gate run is the priced
    // cost of a red batch, and the two after it are the individual gating.
    expect(calls).toEqual([2, null, null]);
    // The red was ruled in a candidate, so there was nothing to take back off:
    // trunk stood at the tip the batch started from, holding neither span,
    // while the gate that condemned them ran.
    expect(batchSites).toHaveLength(1);
    expect(batchSites[0]!.tree).not.toBe(fx.repo);
    expect(batchSites[0]!.treeHolds).toEqual(files);
    expect(batchSites[0]!.trunkTip).toBe(preHead);
    expect(batchSites[0]!.trunkHolds).toEqual([]);
    // And the candidate it ruled in is gone.
    expect(await candidatesLeft()).toEqual([]);
    // Both entries ship, so the red batch cost nothing but a gate run — and
    // each landed through a rewrite of its own.
    expectShippedTags(outcome.result, ["RED-A", "RED-B"]);
    expect(outcome.result?.ledgerCommitShas).toHaveLength(2);

    const rows = outcome.verdict?.mergeOutcomes ?? [];
    const rowFor = (tag: string) => rows.find((m) => m.entryTag === tag);
    // The serial pass carried the spans itself: each was picked onto a trunk
    // that had never held the batch's commits, so each merge row names a
    // commit it added rather than a span the tip already held whole.
    for (const tag of ["RED-A", "RED-B"]) {
      const row = rowFor(tag);
      expect(row?.outcome).toBe("merged");
      expect(row?.baseSha).not.toBe(row?.headSha);
    }
    // And the first of the two landed onto the tip the batch started from —
    // `preHead`, since nothing else had committed to trunk by then.
    expect(rows.filter((m) => m.baseSha === preHead)).toHaveLength(1);

    // The batch's own passage is on the artifact under no tag, because it is
    // not one entry's; the serial carries that followed are tagged.
    const merges = (outcome.verdict?.timings ?? []).filter(
      (t) => t.kind === "merge",
    );
    expect(merges.filter((t) => t.entryTag === undefined)).toHaveLength(1);
    expect(
      merges.flatMap((t) => (t.entryTag === undefined ? [] : [t.entryTag])).sort(),
    ).toEqual(["RED-A", "RED-B"]);
  });

  it("a conflict while picking a batch discards the candidate and the spans are carried serially", async () => {
    // Disjoint declarations, colliding edits: the two entries are pickable
    // together, and their spans are not. Whichever is picked second conflicts,
    // which gives up the batch before any gate sees it.
    const gated: Array<number | null> = [];
    const { outcome } = await batchedWave({
      entries: [
        makeEntry("CLASH-A", ["src/clash-a.ts"]),
        makeEntry("CLASH-B", ["src/clash-b.ts"]),
      ],
      mergeBatch: 2,
      release: 2,
      gates: [
        {
          name: "clash-gate",
          when: "afterMerge",
          batches: true,
          async run(ctx) {
            gated.push(ctx.batch === undefined ? null : ctx.batch.length);
            return { ok: true, message: "" };
          },
        },
      ],
      agent: {
        "clash-a": async (cwd) => {
          await writeAndCommit(cwd, "src/clash.ts", "A\n", "build(CLASH-A): ship");
        },
        "clash-b": async (cwd) => {
          await writeAndCommit(cwd, "src/clash.ts", "B\n", "build(CLASH-B): ship");
        },
      },
    });

    // The conflict is a pick, so no gate ever saw the batch: the only gate run
    // is the one span the serial pass carried clean.
    expect(gated).toEqual([null]);
    expectShippedCount(outcome.result, 1);
    const rows = outcome.verdict?.mergeOutcomes ?? [];
    expect(rows.filter((m) => m.outcome === "merged")).toHaveLength(1);
    expect(rows.filter((m) => m.outcome === "cherry-pick-conflict")).toHaveLength(
      1,
    );
    // The conflicting entry stays pending with its footprint recorded for the
    // retry to partition against.
    const conflicted = rows.find((m) => m.outcome === "cherry-pick-conflict");
    expect(conflicted?.footprint).toContain("src/clash.ts");
    expect(readPendingFromDisk(fx.repo).map((e) => e.tag)).toEqual([
      conflicted?.entryTag,
    ]);
    // The batch attempt is on the artifact under no tag; each span the fallback
    // carried has a tagged row of its own.
    const merges = (outcome.verdict?.timings ?? []).filter(
      (t) => t.kind === "merge",
    );
    expect(merges.filter((t) => t.entryTag === undefined)).toHaveLength(1);
    expect(
      merges.flatMap((t) => (t.entryTag === undefined ? [] : [t.entryTag])).sort(),
    ).toEqual(["CLASH-A", "CLASH-B"]);
    // The conflicting pick was given up by discarding the tree it stopped in,
    // and the serial span it fell back to was picked onto the tip the batch
    // started from: no candidate is left registered, and the primary checkout
    // holds neither a stopped sequence nor a half-applied index — the engine
    // never ran a pick there to abort.
    expect(await candidatesLeft()).toEqual([]);
    expect(existsSync(join(fx.repo, ".git", "CHERRY_PICK_HEAD"))).toBe(false);
    const { stdout: status } = await exec("git", ["status", "--porcelain"], {
      cwd: fx.repo,
    });
    expect(status.trim()).toBe("");
  });
});

/**
 * spec/loop.md, *The tick verdict — one facts artifact*: `gatedTip` — the
 * trunk sha a tick's last ship left, read under the ship lock once that
 * ship's `afterMerge` gates passed and its ledger commit landed.
 *
 * Every case here drives a real wave and reads the real artifact: the fact is
 * one a sibling tick can move the moment the lock is released, so a fixture
 * that handed `buildTickVerdict` a sha would be pinning the shaping and not
 * the read point (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*).
 */

/** Every commit reachable from `ref` in the fixture repo. */
async function reachableFrom(ref: string): Promise<string[]> {
  const { stdout } = await exec("git", ["rev-list", ref], { cwd: fx.repo });
  return stdout.trim().split("\n");
}

/**
 * One `build` wave, one slot wide, over `entries` — so each span is offered,
 * merged and ledger-committed alone, in queue order, and a sha the wave lands
 * belongs to exactly one pick.
 *
 * The phase's one `afterMerge` gate reds for the tags in `redFor` and passes
 * for every other. It declares no `batches`, which holds the whole phase to
 * serial merging whatever `mergeBatch` says (`SingleSpanGate`,
 * `src/Gate.ts`) — so "one ledger commit per pick" is the phase's declared
 * shape here rather than a width the fixture is hoping for.
 */
async function gatedTipWave(opts: {
  entries: PendingEntry[];
  agent: Record<string, (cwd: string) => Promise<number | void>>;
  redFor?: string[];
}): Promise<TickOutcome> {
  const red = opts.redFor ?? [];
  await writePending(fx.repo, opts.entries);
  new Baton(join(fx.repo, ".flume")).wake("build");
  const entryWall: Gate = {
    name: "entry-wall",
    when: "afterMerge",
    async run(ctx) {
      const tag = ctx.assignment?.entry.tag;
      return tag !== undefined && red.includes(tag)
        ? { ok: false, message: `entry-wall refuses ${tag}`, details: tag }
        : { ok: true, message: "entry-wall passes" };
    },
  };
  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({
      phases: [
        makePhase({
          name: "build",
          concurrency: "fanout",
          writablePaths: ["src/**"],
          gates: [entryWall],
        }),
      ],
      humanOnly: [],
    }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: fanoutAgent(opts.agent),
    log: silent,
    maxParallel: 1,
  });
  return dispatcher.tick();
}

/**
 * A wave that ships one entry and then carries a second whose `afterMerge`
 * gate reds: the revert takes the pick back off trunk, and the rewrite
 * recording its observed footprint lands a ledger commit on top of the one
 * the ship left. So the gated tip and the tick's closing `headSha` are two
 * different shas on this wave, which is what makes the first case's claim a
 * claim about the read point and not about "the tip at the end".
 */
async function waveShippingThenWalling(): Promise<TickOutcome> {
  return gatedTipWave({
    entries: [
      makeEntry("SHIP-FIRST", ["src/ship-first.ts"]),
      makeEntry("WALL-AFTER", ["src/wall-after.ts"]),
    ],
    agent: {
      "ship-first": (cwd) =>
        writeAndCommit(cwd, "src/ship-first.ts", "ok\n", "build: SHIP-FIRST"),
      "wall-after": (cwd) =>
        writeAndCommit(cwd, "src/wall-after.ts", "no\n", "build: WALL-AFTER"),
    },
    redFor: ["WALL-AFTER"],
  });
}

it("the tick verdict carries the gated trunk tip the tick's last ship left", async () => {
  const outcome = await waveShippingThenWalling();
  const verdict = outcome.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity, and the shape the claim needs: exactly one pick shipped, and
  // a second pick really was carried and reverted *after* it — without the
  // second the gated tip and the closing tip would be the same sha and every
  // assertion below would hold over a read taken anywhere.
  expect(verdict?.shippedTags).toEqual(["SHIP-FIRST"]);
  expect(
    verdict?.mergeOutcomes.map((m) => [m.entryTag, m.outcome]),
  ).toEqual([
    ["SHIP-FIRST", "merged"],
    ["WALL-AFTER", "afterMerge-reverted"],
  ]);
  const ledger = outcome.result?.ledgerCommitShas ?? [];
  expect(ledger).toHaveLength(2);

  // The claim: the sha reported is the tip the ship left — the ledger commit
  // that retired SHIP-FIRST, the last thing to land inside that pick's hold.
  expect(verdict?.gatedTip).toBe(ledger[0]);
  // …so it holds the shipped span, which is the whole point of calling it
  // gated: every gate of this phase ran over that commit's content.
  const merged = verdict?.mergeOutcomes[0]?.headSha;
  expect(merged).toEqual(expect.stringMatching(/^[0-9a-f]{40}$/));
  expect(await reachableFrom(verdict!.gatedTip!)).toContain(merged);
  // …and it is NOT the tip the tick closed on: the walled pick's own rewrite
  // landed after it, and `headSha` is the field that reports that one.
  expect(verdict?.headSha).toBe(ledger[1]);
  expect(verdict?.gatedTip).not.toBe(verdict?.headSha);
  expect(await reachableFrom(verdict!.headSha)).toContain(verdict!.gatedTip);
});

it("TickResult carries the same gatedTip the verdict records", async () => {
  const outcome = await waveShippingThenWalling();

  // Same non-vacuity: the wave shipped, so there is a gated tip for the two
  // surfaces to agree about rather than two absences reading as agreement.
  expect(outcome.verdict?.shippedTags).toEqual(["SHIP-FIRST"]);
  expect(outcome.verdict?.gatedTip).toEqual(
    expect.stringMatching(/^[0-9a-f]{40}$/),
  );

  // The claim: the fact a `handoff` routes a delivery step on and the fact
  // the next tick reads off disk are one read, not two.
  expect(outcome.result?.gatedTip).toBe(outcome.verdict?.gatedTip);
});

it("gatedTip is absent on a tick that shipped nothing", async () => {
  const quiet = await gatedTipWave({
    entries: [makeEntry("CLEAN-EXIT", ["src/clean-exit.ts"])],
    // Exits clean with no commit: the agent declining the work, which is the
    // cheapest wave that ships nothing and still runs everything up to the
    // merge stage.
    agent: { "clean-exit": async () => {} },
  });
  // The positive control, through the same engine and the same repo: an
  // absence claim over a field nothing ever writes is green by construction,
  // so the case proves the engine *discriminates* rather than that it is
  // silent (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  const shipping = await gatedTipWave({
    entries: [makeEntry("SHIP-ANY", ["src/ship-any.ts"])],
    agent: {
      "ship-any": (cwd) =>
        writeAndCommit(cwd, "src/ship-any.ts", "ok\n", "build: SHIP-ANY"),
    },
  });
  expect(shipping.verdict?.shippedTags).toEqual(["SHIP-ANY"]);
  expect(Object.keys(shipping.verdict!)).toContain("gatedTip");

  const verdict = quiet.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity for the quiet leg: the wave really provisioned the entry and
  // paid for its agent, so this is a tick that ran and shipped nothing — not
  // a hibernated tick whose verdict is empty for every reason at once.
  expect(verdict?.tags).toEqual(["CLEAN-EXIT"]);
  expect(verdict?.invocations.map((i) => i.entryTag)).toEqual(["CLEAN-EXIT"]);
  expect(verdict?.shippedTags).toEqual([]);
  expect(verdict?.committed).toBe(false);

  // The claim: no gated tip at all — the key is omitted, not written null —
  // on either surface.
  expect(Object.keys(verdict!)).not.toContain("gatedTip");
  expect(verdict?.gatedTip).toBeUndefined();
  expect(quiet.result?.gatedTip).toBeUndefined();
  // …and the anchor is still there, which is what keeps the two separate
  // facts rather than one field doing both jobs.
  expect(verdict?.headSha).toEqual(expect.stringMatching(/^[0-9a-f]{40}$/));
});

it("gatedTip names the tip after the last ledger commit of a multi-ship tick", async () => {
  const outcome = await gatedTipWave({
    entries: [
      makeEntry("SHIP-EARLY", ["src/ship-early.ts"]),
      makeEntry("SHIP-LATE", ["src/ship-late.ts"]),
    ],
    agent: {
      "ship-early": (cwd) =>
        writeAndCommit(cwd, "src/ship-early.ts", "ok\n", "build: SHIP-EARLY"),
      "ship-late": (cwd) =>
        writeAndCommit(cwd, "src/ship-late.ts", "ok\n", "build: SHIP-LATE"),
    },
  });
  const verdict = outcome.verdict;

  // Non-vacuity, and what makes "the last" a choice between two: both picks
  // shipped, each under its own hold, so the wave landed two ledger commits
  // and a read taken at the first one is observably wrong here.
  expect(verdict?.shippedTags).toEqual(["SHIP-EARLY", "SHIP-LATE"]);
  const ledger = outcome.result?.ledgerCommitShas ?? [];
  expect(ledger).toHaveLength(2);
  expect(ledger[0]).not.toBe(ledger[1]);

  // The claim: the later ship's ledger commit, never the earlier one.
  expect(verdict?.gatedTip).toBe(ledger[1]);
  expect(verdict?.gatedTip).not.toBe(ledger[0]);
  // And the span SHIP-LATE landed is reachable from it, so the tip reported
  // carries every ship the wave made rather than just the first.
  for (const m of verdict?.mergeOutcomes ?? []) {
    expect(await reachableFrom(verdict!.gatedTip!)).toContain(m.headSha);
  }
});

/**
 * One real singleton `plan` tick whose agent commits `file`, carrying one
 * `afterMerge` gate that records the merged tip it was handed and then passes
 * or reds.
 *
 * The recorded sha is what makes the cases below claims about *gating* rather
 * than about "the tip at the end": a singleton lands no ledger commit, so the
 * tip its ship leaves is the span's own merge, and the only proof that tip was
 * judged is the sha its judge saw.
 *
 * With `absorb`, the agent also lands its own content on trunk before the
 * merge stage opens, so the pick empties whole and the span merges with no
 * commit to add (spec/loop.md "Tip verify — one writer per branch, absorption
 * at the merge"). `landedFirst` is the trunk sha that commit left — the tip
 * the pick lands onto, and the only sha a gated read can name on that arm,
 * since the span contributes none of its own.
 */
async function gatedTipSingleton(opts: {
  file: string;
  red: boolean;
  absorb?: boolean;
}): Promise<{
  outcome: TickOutcome;
  judged: string[];
  landedFirst?: string;
}> {
  let landedFirst = "";
  const judged: string[] = [];
  new Baton(join(fx.repo, ".flume")).wake("plan");
  const spanWall: Gate = {
    name: "span-wall",
    when: "afterMerge",
    async run(ctx) {
      judged.push(ctx.commitSha);
      return opts.red
        ? { ok: false, message: "span-wall refuses the merged span" }
        : { ok: true, message: "span-wall passes" };
    },
  };
  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({
      phases: [
        makePhase({
          name: "plan",
          concurrency: "singleton",
          writablePaths: ["src/**"],
          gates: [spanWall],
        }),
      ],
      humanOnly: [],
    }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: singleAgent(async (cwd) => {
      await writeAndCommit(cwd, opts.file, `${opts.file}\n`, `plan: ${opts.file}`);
      if (opts.absorb) {
        // Byte-identical content, so the pick empties whole rather than
        // conflicting: a sibling checkout that shipped it, or an operator
        // applying it by hand, while this agent was still running.
        await writeAndCommit(
          fx.repo,
          opts.file,
          `${opts.file}\n`,
          "operator: the same content, landed first",
        );
        landedFirst = await head(fx.repo);
      }
    }),
    log: silent,
  });
  const outcome = await dispatcher.tick();
  return {
    outcome,
    judged,
    ...(landedFirst ? { landedFirst } : {}),
  };
}

it("a singleton tick whose span merged reports the gated tip it left", async () => {
  const { outcome, judged } = await gatedTipSingleton({
    file: "src/plan-span.ts",
    red: false,
  });
  const verdict = outcome.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity: the span really was picked onto a candidate and really was
  // judged there — one afterMerge run over one merged sha, every gate green
  // — so the field asserted below is reported off a fate this tick reached
  // rather than off a merge stage that never carried anything.
  expect(verdict?.committed).toBe(true);
  expect(verdict?.mergeOutcomes.map((m) => m.outcome)).toEqual(["merged"]);
  expect(judged).toHaveLength(1);
  expect(verdict?.gateResults.every((g) => g.ok)).toBe(true);

  // The claim: the singleton leg reports a gated tip, and it is the merged sha
  // its `afterMerge` gate judged — not a sha a delivery step would have had to
  // infer from the commit the agent made.
  expect(verdict?.gatedTip).toBe(judged[0]);
  expect(verdict?.gatedTip).toBe(verdict?.mergeOutcomes[0]?.headSha);
  // A singleton lands no ledger commit behind its ship, so the judged tip is
  // still trunk's when the verdict is built — the one concurrency where the
  // gated tip and the anchor coincide, and they are read separately all the
  // same.
  expect(verdict?.gatedTip).toBe(await head(fx.repo));
  expect(verdict?.headSha).toBe(verdict?.gatedTip);
  // …and the handoff surface carries the same read the artifact does.
  expect(outcome.result?.gatedTip).toBe(verdict?.gatedTip);
});

it("a singleton tick whose afterMerge gates reverted its span reports no gated tip", async () => {
  // The positive control first, through the same leg and the same repo: an
  // absence claim over a field this concurrency never filled would be green by
  // construction, so the case proves the leg *discriminates*
  // (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
  const shipping = await gatedTipSingleton({
    file: "src/plan-shipped.ts",
    red: false,
  });
  expect(shipping.outcome.verdict?.committed).toBe(true);
  expect(Object.keys(shipping.outcome.verdict!)).toContain("gatedTip");

  const { outcome, judged } = await gatedTipSingleton({
    file: "src/plan-walled.ts",
    red: true,
  });
  const verdict = outcome.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity: the span reached trunk and was judged there, and the red took
  // it back off — so this is a tick whose gates saw a merged tip and refused
  // it, never one that shipped nothing to begin with.
  expect(judged).toHaveLength(1);
  expect(verdict?.noCommit).toBe("gate-revert");
  expect(verdict?.mergeOutcomes.map((m) => m.outcome)).toEqual([
    "afterMerge-reverted",
  ]);
  expect(verdict?.mergeOutcomes[0]?.headSha).toBe(judged[0]);

  // The claim: no gated tip at all — the key omitted, not written null — on
  // either surface. The tip the gate judged is off trunk again, so there is no
  // judged tip left for a step that delivers trunk to read.
  expect(Object.keys(verdict!)).not.toContain("gatedTip");
  expect(verdict?.gatedTip).toBeUndefined();
  expect(outcome.result?.gatedTip).toBeUndefined();
  // …and the anchor is still there, naming trunk as the revert left it.
  expect(verdict?.headSha).toBe(await head(fx.repo));
});

it("a fanout ship whose ledger rewrite a foreign tip claim stopped reports no gated tip", async () => {
  // The positive control, through the same engine and the same repo: a wave
  // that ships with no claim staked fills the field, so the absence below is
  // this exit discriminating rather than a wave that never reached the ledger
  // call (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  const unclaimed = await gatedTipWave({
    entries: [makeEntry("SHIP-UNCLAIMED", ["src/ship-unclaimed.ts"])],
    agent: {
      "ship-unclaimed": (cwd) =>
        writeAndCommit(
          cwd,
          "src/ship-unclaimed.ts",
          "ok\n",
          "build: SHIP-UNCLAIMED",
        ),
    },
  });
  expect(unclaimed.verdict?.shippedTags).toEqual(["SHIP-UNCLAIMED"]);
  expect(Object.keys(unclaimed.verdict!)).toContain("gatedTip");

  const { outcome, armed } = await waveRefusedByTipClaim();
  const verdict = outcome.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity: the claim was really staked, the pick really shipped onto
  // trunk, and the rewrite really took its claim exit — the queue at the tip
  // still listing SHIP-A is git's side of the same fact. So the absence below
  // is a ship whose bookkeeping never landed, not a tick that shipped nothing.
  expect(armed).toBe(true);
  expect(verdict?.shippedTags).toEqual(["SHIP-A"]);
  expect(verdict?.tipMoved).toBe(true);
  expect(outcome.result?.ledgerCommitShas).toBeUndefined();
  expect(existsSync(join(fx.repo, "src", "a.ts"))).toBe(true);

  // The claim: no gated tip — a foreign engine holds the tip, so the ref the
  // hold was reading is not this tick's to report as judged, and the exit that
  // wrote no commit says so itself rather than leaving the read to happen
  // anyway.
  expect(Object.keys(verdict!)).not.toContain("gatedTip");
  expect(verdict?.gatedTip).toBeUndefined();
  expect(outcome.result?.gatedTip).toBeUndefined();
  // …and `tipMoved` above is what tells this absence from the quiet tick's:
  // the anchor still names a trunk the pick did move.
  expect(verdict?.headSha).toEqual(expect.stringMatching(/^[0-9a-f]{40}$/));
});

/**
 * Two picks that both ship, each under its own hold — one slot wide and no
 * `batches`, so each span merges and ledger-commits alone in queue order
 * ({@link gatedTipWave}).
 *
 * With `claimOn`, that tag's `afterMerge` gate stakes a live foreign tip claim
 * before passing, so the pick ships and *its* ledger rewrite takes the claim
 * exit while the pick ahead of it has already left a gated tip on the stage —
 * the one wave shape on which skipping the read and clearing it differ.
 * Without `claimOn` the same wave lands both rewrites, which is both the arm
 * the absence discriminates against and the property a clearing read must not
 * take with it.
 */
async function waveShippingTwice(opts: { claimOn?: string } = {}): Promise<{
  outcome: TickOutcome;
  armed: boolean;
}> {
  await writePending(fx.repo, [
    makeEntry("SHIP-ONE", ["src/ship-one.ts"]),
    makeEntry("SHIP-TWO", ["src/ship-two.ts"]),
  ]);
  new Baton(join(fx.repo, ".flume")).wake("build");

  let armed = false;
  const claimTip: Gate = {
    name: "claim-tip",
    when: "afterMerge",
    async run(ctx) {
      if (
        opts.claimOn !== undefined &&
        ctx.assignment?.entry.tag === opts.claimOn
      ) {
        await stakeForeignTipClaim();
        armed = true;
      }
      return { ok: true, message: "claim-tip passes" };
    },
  };
  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({
      phases: [
        makePhase({
          name: "build",
          concurrency: "fanout",
          writablePaths: ["src/**"],
          gates: [claimTip],
        }),
      ],
      humanOnly: [],
    }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: fanoutAgent({
      "ship-one": (cwd) =>
        writeAndCommit(cwd, "src/ship-one.ts", "one\n", "build: SHIP-ONE"),
      "ship-two": (cwd) =>
        writeAndCommit(cwd, "src/ship-two.ts", "two\n", "build: SHIP-TWO"),
    }),
    log: silent,
    maxParallel: 1,
  });
  return { outcome: await dispatcher.tick(), armed };
}

it("a wave whose every ship's rewrite committed reports the tip its last ledger commit left", async () => {
  const { outcome, armed } = await waveShippingTwice();
  const verdict = outcome.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity: no claim was staked, both picks shipped under a hold of their
  // own, and the wave landed two ledger commits — so "the last" is a choice
  // between two shas here rather than the only one on offer.
  expect(armed).toBe(false);
  expect(verdict?.shippedTags).toEqual(["SHIP-ONE", "SHIP-TWO"]);
  const ledger = outcome.result?.ledgerCommitShas ?? [];
  expect(ledger).toHaveLength(2);
  expect(ledger[0]).not.toBe(ledger[1]);

  // The claim: the later ship's ledger commit, on both surfaces.
  expect(verdict?.gatedTip).toBe(ledger[1]);
  expect(outcome.result?.gatedTip).toBe(ledger[1]);
});

it("a wave whose last ship's ledger rewrite a foreign tip claim stopped reports no gated tip", async () => {
  const { outcome, armed } = await waveShippingTwice({ claimOn: "SHIP-TWO" });
  const verdict = outcome.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity, and the shape the claim needs: both picks shipped, the claim
  // really was staked over the second, and exactly one ledger commit landed —
  // the first pick's, which is the tip an exit that only *skips* its read
  // leaves standing as the last ship's. The sibling above is the arm proving
  // the field is filled on this wave shape when every rewrite commits
  // (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
  expect(armed).toBe(true);
  expect(verdict?.shippedTags).toEqual(["SHIP-ONE", "SHIP-TWO"]);
  expect(verdict?.tipMoved).toBe(true);
  const ledger = outcome.result?.ledgerCommitShas ?? [];
  expect(ledger).toHaveLength(1);
  expect(ledger[0]).toEqual(expect.stringMatching(/^[0-9a-f]{40}$/));

  // The claim: absent on both surfaces — the last ship's rewrite recorded no
  // tip, so the field reports nothing rather than the tip the pick ahead of it
  // left, which no gate of this tick judged as a last ship's.
  expect(Object.keys(verdict!)).not.toContain("gatedTip");
  expect(verdict?.gatedTip).toBeUndefined();
  expect(outcome.result?.gatedTip).toBeUndefined();
  expect(verdict?.gatedTip).not.toBe(ledger[0]);
});

/*
 * The present arm over a ship that landed no commit of its own. The two
 * absence cases above are the field's declared absences — shipped nothing, and
 * a rewrite a foreign claim stopped — and every present case above them ships a
 * commit beside the tip it reports, so a read narrowed to "the tick committed"
 * or moved inside a commit guard stays green across the whole block. The three
 * cases below are the shapes that separate the two: a tip every gate judged,
 * standing on trunk, with nothing of this tick's own added to it.
 */

it("a singleton whose span trunk already held reports its gated tip with no commitSha", async () => {
  const { outcome, judged, landedFirst } = await gatedTipSingleton({
    file: "src/plan-absorbed.ts",
    red: false,
    absorb: true,
  });
  const verdict = outcome.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity, and the shape the claim needs: the pick really emptied, so
  // the merge row bounds nothing and this tick added no commit — while the
  // span was still merged, judged by an `afterMerge` gate over a candidate
  // cut at the absorbing tip.
  expect(landedFirst).toEqual(expect.stringMatching(/^[0-9a-f]{40}$/));
  expect(verdict?.mergeOutcomes).toEqual([
    { outcome: "merged", baseSha: landedFirst, headSha: landedFirst },
  ]);
  expect(judged).toEqual([landedFirst]);
  expect(verdict?.gateResults.every((g) => g.ok)).toBe(true);
  expect(verdict?.gateResults.map((g) => g.gate)).toContain("span-wall");
  expect(verdict?.noCommit).toBeUndefined();
  expect(verdict?.tipMoved).toBeUndefined();

  // The claim: `gatedTip` is reported here, over a ship with no commit of its
  // own — so the read is not gated on this tick having committed. `committed`
  // and `commitSha` are the fields that say what the tick contributed, and
  // both decline; the gated tip says what the contribution left standing, and
  // it is the tip the gate judged.
  expect(verdict?.committed).toBe(false);
  expect(Object.keys(outcome.result!)).not.toContain("commitSha");
  expect(outcome.result?.commitSha).toBeUndefined();
  expect(verdict?.gatedTip).toBe(landedFirst);
  expect(verdict?.gatedTip).toBe(judged[0]);
  expect(verdict?.gatedTip).toBe(await head(fx.repo));
  expect(outcome.result?.gatedTip).toBe(verdict?.gatedTip);
  expect(outcome.result?.committed).toBe(false);
});

it("a fanout ship whose ledger rewrite exits nothing-to-write still reports its gated tip", async () => {
  await writePending(fx.repo, [
    makeEntry("NOTHING-TIP", ["src/nothing-tip.ts"]),
  ]);
  new Baton(join(fx.repo, ".flume")).wake("build");

  const entryFile = `.flume/plan/pending/${entryFileName("NOTHING-TIP")}`;
  const info: string[] = [];
  const dispatcher = new Dispatcher({
    chainLoader: staticLoader({
      // The fence is `**` (`makePhase`), so this phase is the queue's declared
      // writer and the span may retire its own entry file. The rewrite's fresh
      // re-read of the tip then finds the shipped tag already gone, derives no
      // removal, and exits with nothing to write.
      phases: [makePhase({ name: "build", concurrency: "fanout" })],
      humanOnly: [],
    }),
    repoRoot: fx.repo,
    configDir: fx.configDir,
    agent: fanoutAgent({
      "nothing-tip": async (cwd) => {
        await mkdir(join(cwd, "src"), { recursive: true });
        await writeFile(join(cwd, "src/nothing-tip.ts"), "tip\n");
        await exec("git", ["rm", "-q", "--", entryFile], { cwd });
        await exec("git", ["add", "--", "src/nothing-tip.ts"], { cwd });
        await exec("git", ["commit", "-q", "-m", "build(NOTHING-TIP): ship"], {
          cwd,
        });
      },
    }),
    log: { info: (l) => info.push(l), warn: () => {}, error: () => {} },
  });

  const outcome = await dispatcher.tick();
  const verdict = outcome.verdict;
  expect(verdict).toBeDefined();

  // Non-vacuity, and the exit this case is about, read off the words the
  // rewrite's own exit composed rather than inferred from the absent sha: the
  // two no-commit exits answer alike otherwise (`noCommitLine`,
  // `src/waveMerge.ts`).
  expect(verdict?.shippedTags).toEqual(["NOTHING-TIP"]);
  expect(info).toContain(
    "[flume] shipped NOTHING-TIP; pending already up to date, no commit",
  );
  expect(outcome.result?.ledgerCommitShas).toBeUndefined();
  expect(outcome.result?.commitSha).toBeUndefined();
  // Absent, not `true`: this is not the claim-stopped absence case above.
  expect(verdict?.tipMoved).toBeUndefined();

  // The claim: the ship is reported with its gated tip all the same — the
  // merged span standing on trunk, which every gate of this pick judged, and
  // which no bookkeeping commit of this tick's sits on top of.
  const merged = verdict?.mergeOutcomes[0]?.headSha;
  expect(merged).toEqual(expect.stringMatching(/^[0-9a-f]{40}$/));
  expect(verdict?.gatedTip).toBe(merged);
  expect(verdict?.gatedTip).toBe(await head(fx.repo));
  expect(outcome.result?.gatedTip).toBe(verdict?.gatedTip);
});

it("a fanout ship whose ledger rewrite exits dock-outside-repo still reports its gated tip", async () => {
  const dock = await mkTempDir("flume-dock-gated-tip-");
  try {
    const pendingDir = join(dock, "plan", "pending");
    await mkdir(pendingDir, { recursive: true });
    await writeFile(
      join(pendingDir, entryFileName("DOCK-TIP")),
      JSON.stringify(makeEntry("DOCK-TIP", ["src/dock-tip.ts"]), null, 2) +
        "\n",
      "utf8",
    );
    new Baton(dock).wake("build");

    const info: string[] = [];
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [makePhase({ name: "build", concurrency: "fanout" })],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // The queue lives where git cannot see it, so the rewrite writes the
      // relocated dock and has nothing to commit behind the ship.
      flumeDir: dock,
      agent: fanoutAgent({
        "dock-tip": (cwd) =>
          writeAndCommit(
            cwd,
            "src/dock-tip.ts",
            "tip\n",
            "build(DOCK-TIP): ship",
          ),
      }),
      log: { info: (l) => info.push(l), warn: () => {}, error: () => {} },
    });

    const outcome = await dispatcher.tick();
    const verdict = outcome.verdict;
    expect(verdict).toBeDefined();

    // Non-vacuity, and the exit, in the rewrite's own words again — plus the
    // relocated queue really moved, which is what makes this the exit that
    // wrote and could not commit rather than the one with nothing to write.
    expect(verdict?.shippedTags).toEqual(["DOCK-TIP"]);
    expect(info).toContain(
      "[flume] shipped DOCK-TIP; pending updated on disk, " +
        "no chore commit (dock outside repo)",
    );
    expect(existsSync(join(pendingDir, entryFileName("DOCK-TIP")))).toBe(false);
    expect(outcome.result?.ledgerCommitShas).toBeUndefined();
    expect(outcome.result?.commitSha).toBeUndefined();
    // Absent, not `true`: this is not the claim-stopped absence case above.
    expect(verdict?.tipMoved).toBeUndefined();

    // The claim: same as the exit above — a judged tip on trunk is reported
    // whether or not a ledger commit landed behind it.
    const merged = verdict?.mergeOutcomes[0]?.headSha;
    expect(merged).toEqual(expect.stringMatching(/^[0-9a-f]{40}$/));
    expect(verdict?.gatedTip).toBe(merged);
    expect(verdict?.gatedTip).toBe(await head(fx.repo));
    expect(outcome.result?.gatedTip).toBe(verdict?.gatedTip);
  } finally {
    await rm(dock, { recursive: true, force: true });
  }
});

/**
 * SELECTION-REPORTS-A-BLOCKER-NO-QUEUE-ENTRY-CARRIES (`spec/pending.md`,
 * *Pickability*): a blocker tag the queue does not hold counts as landed, on
 * purpose — leaving the queue is how a ship reads, so a restored or relocated
 * queue stays runnable. The price is that a misspelled blocker reads exactly
 * like a shipped one, and the gate switch settles it in silence. Selection
 * reports the half it throws away on `TickResult.unresolvedBlockers`, a fact
 * a chain's handoff may refuse on (`.claude/rules/engineering.md`, *A fact
 * the engine holds is reported, never rediscovered*).
 *
 * Every case drives a whole `Dispatcher.tick()` rather than reading
 * `pickableSelection` beside itself: the claim is about the set the engine
 * *reports*, and a set asserted at its own producer proves only
 * self-agreement (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*).
 */
describe("Dispatcher — selection reports a blocker no queue entry carries", () => {
  /**
   * A `work` entry gated on `blockers`. `work` rather than `step`, because a
   * step's `blockedBy` is scoped to its own siblings and the queue read
   * refuses a dangling one outright (`parsePendingQueue`,
   * `src/PendingSchema.ts`) — the silent settle this entry is about is the
   * work entry's.
   */
  const blockedEntry = (
    tag: string,
    blockers: string[],
    editPaths: string[],
  ): PendingEntry => ({
    ...makeEntry(tag, editPaths),
    gate: { kind: "blockedBy", tags: blockers },
  });

  /** A fanout `build` phase and the baton woken for it. */
  const wakeBuild = (): Phase => {
    new Baton(join(fx.repo, ".flume")).wake("build");
    return makePhase({ name: "build", concurrency: "fanout", gates: [] });
  };

  it("a blockedBy naming a tag no queue entry carries is reported as an unresolved blocker", async () => {
    // One queue carrying every distinction the set makes: `ALIVE` is a
    // blocker the queue does hold, `GHOST` is named twice by two entries, and
    // `SPECTRE` is named by an entry the switch clears. `WAITS` is not
    // pickable — `ALIVE` still blocks it — so its own `GHOST` is only
    // reported if the read is over the whole queue rather than the pickable
    // slice.
    await writePending(fx.repo, [
      makeEntry("ALIVE", ["src/alive.ts"]),
      blockedEntry("TYPOD", ["GHOST", "SPECTRE"], ["src/typod.ts"]),
      blockedEntry("WAITS", ["ALIVE", "GHOST"], ["src/waits.ts"]),
    ]);
    const chain: Chain = { phases: [wakeBuild()], humanOnly: [] };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      // Neither pick commits, so the queue the post-tick selection re-reads
      // is the queue this case wrote.
      agent: fanoutAgent({ alive: async () => {}, typod: async () => {} }),
      log: silent,
    }).tick();

    // Deduped and sorted, and `ALIVE` is absent: a blocker the queue holds
    // resolved, which is the half the gate switch already reports by holding
    // `WAITS` back.
    expect(outcome.result?.unresolvedBlockers).toEqual(["GHOST", "SPECTRE"]);
    // Non-vacuity: all three entries are still queued, so the set above was
    // read over a populated listing and `ALIVE` really was resolvable.
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "ALIVE",
      "TYPOD",
      "WAITS",
    ]);
  });

  it("an entry whose blockedBy names a tag no queue entry carries stays pickable", async () => {
    await writePending(fx.repo, [
      makeEntry("ALIVE", ["src/alive.ts"]),
      blockedEntry("TYPOD", ["GHOST"], ["src/typod.ts"]),
      blockedEntry("WAITS", ["ALIVE"], ["src/waits.ts"]),
    ]);
    const chain: Chain = { phases: [wakeBuild()], humanOnly: [] };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({ alive: async () => {}, typod: async () => {} }),
      log: silent,
    }).tick();

    // The ghost-blocked entry is carried and reported pickable; the entry
    // waiting on a tag the queue does hold is not. The two together are what
    // make the first a settle rather than an empty queue.
    expect(outcome.result?.entries?.map((e) => e.tag).sort()).toEqual([
      "ALIVE",
      "TYPOD",
    ]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual([
      "ALIVE",
      "TYPOD",
    ]);
  });

  it("a singleton tick's result carries the unresolved blockers its selection found", async () => {
    await writePending(fx.repo, [
      makeEntry("ALIVE", ["src/alive.ts"]),
      blockedEntry("TYPOD", ["GHOST"], ["src/typod.ts"]),
    ]);
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const chain: Chain = {
      phases: [makePhase({ name: "plan", concurrency: "singleton" })],
      humanOnly: [],
    };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/plan-output.ts", "ok\n", "plan: derive");
      }),
      log: silent,
    }).tick();

    // A committed singleton tick: the field rides the post-tick selection a
    // handoff routes on, beside `pickableAfter`.
    expect(outcome.result?.committed).toBe(true);
    expect(outcome.result?.unresolvedBlockers).toEqual(["GHOST"]);
    expect(outcome.result?.pickableAfter.map((e) => e.tag)).toEqual([
      "ALIVE",
      "TYPOD",
    ]);
  });

  it("a fanout tick's result carries the unresolved blockers its selection found", async () => {
    // Nothing pickable: `HELD` is parked, and `WAITS` is blocked on it as
    // well as on a tag nobody filed. So no agent runs, and the wave's
    // nothing-pickable leg is the one that must carry the fact — a handoff
    // reading `nothingPickable` alone would see a drained queue.
    await writePending(fx.repo, [
      { ...makeEntry("HELD", ["src/held.ts"]), gate: { kind: "parked", reason: "held by hand" } },
      blockedEntry("WAITS", ["GHOST", "HELD"], ["src/waits.ts"]),
    ]);
    const chain: Chain = { phases: [wakeBuild()], humanOnly: [] };

    const outcome = await new Dispatcher({
      chainLoader: staticLoader(chain),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: fanoutAgent({}),
      log: silent,
    }).tick();

    expect(outcome.result?.nothingPickable).toBe(true);
    expect(outcome.result?.unresolvedBlockers).toEqual(["GHOST"]);
    // Non-vacuity: the queue the empty selection was taken over still holds
    // both entries.
    expect(outcome.result?.pendingAfter.map((e) => e.tag).sort()).toEqual([
      "HELD",
      "WAITS",
    ]);
  });
});

/**
 * The two legs that revert for a red gate narrate the same three facts: the
 * gate, the words it raised, and the prior-attempt record the retry reads
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*). The record path is the one its writer resolved to —
 * a line that re-composed it from a keyspace and a slug would be a second
 * producer of one path, and would go quietly wrong the moment the keying
 * rule moved.
 *
 * Each case pins the line against `priorAttemptPath` over the ref the leg
 * keyed by, and pins first that a record really sits there: a line naming a
 * file the tick never wrote is the failure these exist to catch.
 */
describe("Dispatcher — a failure line names the prior-attempt record it wrote", () => {
  /** A singleton `plan` tick whose one `afterCommit` gate turns red. */
  const afterCommitRevert = async (): Promise<string[]> => {
    new Baton(join(fx.repo, ".flume")).wake("plan");
    const warnings: string[] = [];
    const veto: Gate = {
      name: "ac-veto",
      when: "afterCommit",
      run: () =>
        Promise.resolve({
          ok: false,
          message: "ac veto",
          details: "the gate's whole captured output",
        }),
    };
    const dispatcher = new Dispatcher({
      chainLoader: staticLoader({
        phases: [
          makePhase({ name: "plan", concurrency: "singleton", gates: [veto] }),
        ],
        humanOnly: [],
      }),
      repoRoot: fx.repo,
      configDir: fx.configDir,
      agent: singleAgent(async (cwd) => {
        await writeAndCommit(cwd, "src/ac.ts", "x\n", "plan: derive");
      }),
      log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
    });
    const outcome = await dispatcher.tick();
    // Vacuity (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*): the gate really turned red over a commit, and the
    // revert really wrote the record the line is about.
    expect(outcome.verdict?.noCommit).toBe("gate-revert");
    expect(
      existsSync(priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan"))),
    ).toBe(true);
    return warnings;
  };

  /** One `build` entry whose span is judged red by an `afterMerge` gate. */
  const afterMergeDiscard = async (): Promise<string[]> => {
    await writePending(fx.repo, [makeEntry("AM-RED", ["src/am-red.ts"])]);
    new Baton(join(fx.repo, ".flume")).wake("build");
    const warnings: string[] = [];
    const veto: Gate = {
      name: "am-veto",
      when: "afterMerge",
      run: () =>
        Promise.resolve({
          ok: false,
          message: "am veto",
          details: "the gate's whole captured output",
        }),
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
        "am-red": async (cwd) => {
          await writeAndCommit(
            cwd,
            "src/am-red.ts",
            "red\n",
            "build(AM-RED): ship",
          );
        },
      }),
      log: { info: () => {}, warn: (l) => warnings.push(l), error: () => {} },
      maxParallel: 4,
    });
    const outcome = await dispatcher.tick();
    // Vacuity: a span really was carried and really was taken back off for
    // this gate, and the discard really wrote the record the line is about.
    expect(outcome.verdict?.mergeOutcomes ?? []).not.toHaveLength(0);
    expect(outcome.verdict?.mergeOutcomes).toContainEqual(
      expect.objectContaining({
        entryTag: "AM-RED",
        outcome: "afterMerge-reverted",
      }),
    );
    expect(
      existsSync(priorAttemptPath(join(fx.repo, ".flume"), entryRef("AM-RED"))),
    ).toBe(true);
    return warnings;
  };

  /** The one warn line a run spent on the named phrase, refusing a second. */
  const soleLine = (warnings: readonly string[], phrase: string): string => {
    const hits = warnings.filter((w) => w.includes(phrase));
    expect(hits, phrase).toHaveLength(1);
    return hits[0]!;
  };

  it("an afterCommit gate revert's line names the prior-attempt record it wrote", async () => {
    const warnings = await afterCommitRevert();
    const line = soleLine(warnings, "commit reverted");
    expect(line).toContain(
      priorAttemptPath(join(fx.repo, ".flume"), phaseRef("plan")),
    );
  });

  it("an afterMerge gate failure's discard line names the prior-attempt record it wrote", async () => {
    const warnings = await afterMergeDiscard();
    const line = soleLine(warnings, "afterMerge gate 'am-veto' failed");
    expect(line).toContain(
      priorAttemptPath(join(fx.repo, ".flume"), entryRef("AM-RED")),
    );
  });

  it("an afterMerge gate failure's discard line carries the failing gate's message", async () => {
    const warnings = await afterMergeDiscard();
    const line = soleLine(warnings, "afterMerge gate 'am-veto' failed");
    // The gate's own `message`, the way the afterCommit revert's line carries
    // it — never its `details`, which stay on the record the line points at.
    expect(line).toContain("am veto");
    expect(line).not.toContain("the gate's whole captured output");
  });
});
