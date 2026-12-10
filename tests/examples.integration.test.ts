/**
 * Second reference chain smoke test.
 *
 * Drives `examples/backlog-groomer-chain.ts` through one full tick cycle on
 * the unpatched engine: fixture repo, real chain + real prompt file (loaded
 * unmodified — no rewritten fixture chain source, unlike the job.*.test.ts
 * stub-chain pattern), `Dispatcher` wired in-process via the documented
 * `chainLoader` test-injection seam (`src/Dispatcher.ts`,
 * `DispatcherOptions.chainLoader`). The chain's own `groom.agent` is
 * deterministic (no LLM),
 * which is what makes this runnable in CI at all — see the chain file's
 * header for why that's in-scope for a reference example, not a test-only
 * shortcut.
 *
 * Asserts the acceptance in spec/cli.md § Distribution ("Install acceptance
 * is exercised, not asserted"): the example completes a tick cycle against
 * a fixture repo with zero `src/` changes attributable to it.
 */

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import type { Agent } from "../src/Agent.ts";
import type { GateContext } from "../src/Gate.ts";
import type { Chain } from "../src/Phase.ts";
import { Baton } from "../src/Baton.ts";
import { Dispatcher } from "../src/Dispatcher.ts";
import { buildFlumeApi, type FlumePaths } from "../src/flumeApi.ts";
import backlogGroomerFactory from "../examples/backlog-groomer-chain.ts";

import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { SPAWN_BUDGET_MS, exec } from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/**
 * `examples/`, resolved from this test file's own URL — `configDir` for the
 * dispatcher below, so `Phase.promptPath` ("prompts/backlog-groomer.md")
 * resolves to the real, committed prompt file rather than a copy.
 */
const EXAMPLES_DIR = fileURLToPath(new URL("../examples", import.meta.url));

/**
 * The chain as a tick at `repoRoot` builds it (examples
 * default-export a factory, so the chain under test is built the way a real
 * tick builds it — through the real API object, not a hand-assembled
 * stand-in). One `FlumePaths` object, handed to `buildFlumeApi` and spread
 * into the `Dispatcher` that ticks those same roots, so the api the chain
 * composed against is identity-same with the roots the engine resolved
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * Built per-test, not once at module scope: a module-scope build over this
 * checkout's roots pointed the chain's half of the seam at the flume repo
 * while the engine's half ran against a temp fixture, so the first chain to
 * resolve anything from `api.paths` would reach into this working tree with
 * every drive below still green.
 */
function buildChainFor(repoRoot: string): { paths: FlumePaths; chain: Chain } {
  const paths: FlumePaths = {
    repoRoot,
    configDir: EXAMPLES_DIR,
    flumeDir: join(repoRoot, ".flume"),
  };
  return { paths, chain: backlogGroomerFactory(buildFlumeApi(paths)).chain };
}

/** Scratch git repo on `main` with one seed commit. */
async function makeRepo(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkTempDir("flume-examples-");
  const opts = { cwd: dir };
  await exec("git", ["init", "-q", "-b", "main"], opts);
  await exec("git", ["config", "user.email", "test@example.com"], opts);
  await exec("git", ["config", "user.name", "Test User"], opts);
  await exec("git", ["config", "commit.gpgsign", "false"], opts);
  await writeFile(join(dir, "README.md"), "seed\n");
  await exec("git", ["add", "."], opts);
  await exec("git", ["commit", "-q", "-m", "seed"], opts);
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/**
 * `phase.agent` (the chain's deterministic groomer) must win the resolution
 * order (`phase.agent ?? chainModule.agent ?? DispatcherOptions.agent`) —
 * this stands in for the dispatcher default and throws if it's ever reached,
 * so a resolution regression fails loudly instead of silently invoking a
 * real `claude` binary.
 */
const neverAgent: Agent = {
  name: "never",
  async invoke() {
    throw new Error(
      "DispatcherOptions.agent invoked; Phase.agent should have taken precedence",
    );
  },
};

describe("second reference chain (backlog-groomer-chain.ts)", () => {
  it(
    "completes one tick cycle: skips a capability-gated item, ships the top open one, commits, hibernates",
    async () => {
      const repo = await makeRepo();
      try {
        const backlog = [
          {
            tag: "rotate-secrets",
            gate: { kind: "requiresCapability", capability: "ops-access" },
            dependsOnForks: [],
            files: {
              edit: [
                { path: "ops/secrets.md", description: "rotate the listed secrets" },
              ],
            },
            reason: "needs ops access this chain does not assert",
          },
          {
            tag: "trim-notes-intro",
            gate: { kind: "open" },
            dependsOnForks: [],
            files: {
              edit: [
                { path: "README.md", description: "trim the intro paragraph" },
              ],
            },
            reason: "intro paragraph restates the title",
          },
        ];
        await writeFile(
          join(repo.dir, "BACKLOG.json"),
          `${JSON.stringify(backlog, null, 2)}\n`,
        );
        await exec("git", ["add", "BACKLOG.json"], { cwd: repo.dir });
        await exec("git", ["commit", "-q", "-m", "seed backlog"], {
          cwd: repo.dir,
        });
        const preHead = (
          await exec("git", ["rev-parse", "HEAD"], { cwd: repo.dir })
        ).stdout.trim();

        const { paths, chain } = buildChainFor(repo.dir);
        new Baton(paths.flumeDir).wake("groom");

        const dispatcher = new Dispatcher({
          ...paths,
          agent: neverAgent,
          chainLoader: async () => ({ chain, worktreesBase: undefined }),
        });

        const outcome = await dispatcher.tick();

        expect(outcome.hibernated).toBe(false);
        expect(outcome.failed).toBeUndefined();
        expect(outcome.result?.committed).toBe(true);
        // Vacuity pin (.claude/rules/engineering.md "A green verdict is proven
        // non-vacuous"): prove the gate set judged below isn't empty before
        // trusting its every(ok) verdict.
        expect(outcome.result?.gateResults.length).toBeGreaterThan(0);
        expect(outcome.result?.gateResults.every((g) => g.ok)).toBe(true);
        // handoff() => [] and nothing re-woke `groom`: the system hibernates
        // after this one tick — no plan/build split, single phase.
        expect(outcome.awakeAfter).toEqual([]);

        const shipped = await readFile(join(repo.dir, "SHIPPED.md"), "utf8");
        expect(shipped).toContain("trim-notes-intro");
        expect(shipped).not.toContain("rotate-secrets");

        const remaining = JSON.parse(
          await readFile(join(repo.dir, "BACKLOG.json"), "utf8"),
        );
        expect(remaining).toHaveLength(1);
        expect(remaining[0].tag).toBe("rotate-secrets");

        const log = await exec("git", ["log", "-1", "--pretty=%s"], {
          cwd: repo.dir,
        });
        expect(log.stdout.trim()).toBe("groom: ship trim-notes-intro");

        // Acceptance: zero src/ changes attributable to this example.
        const diff = await exec(
          "git",
          ["diff", "--name-only", preHead, "HEAD"],
          { cwd: repo.dir },
        );
        const touched = diff.stdout.split("\n").filter(Boolean);
        expect(touched.sort()).toEqual(["BACKLOG.json", "SHIPPED.md"]);
        expect(touched.some((p) => p.startsWith("src/"))).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
  );

  it("leaves the backlog untouched and reports no commit when nothing is pickable", async () => {
    const repo = await makeRepo();
    try {
      const backlog = [
        {
          tag: "rotate-secrets",
          gate: { kind: "requiresCapability", capability: "ops-access" },
          dependsOnForks: [],
          files: {
            edit: [
              { path: "ops/secrets.md", description: "rotate the listed secrets" },
            ],
          },
          reason: "needs ops access this chain does not assert",
        },
      ];
      const backlogContent = `${JSON.stringify(backlog, null, 2)}\n`;
      await writeFile(join(repo.dir, "BACKLOG.json"), backlogContent);
      await exec("git", ["add", "BACKLOG.json"], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "seed backlog"], {
        cwd: repo.dir,
      });

      const { paths, chain } = buildChainFor(repo.dir);
      new Baton(paths.flumeDir).wake("groom");

      const dispatcher = new Dispatcher({
        ...paths,
        agent: neverAgent,
        chainLoader: async () => ({ chain, worktreesBase: undefined }),
      });

      const outcome = await dispatcher.tick();

      expect(outcome.result?.committed).toBe(false);
      expect(outcome.noCommit).toBe("clean-exit");

      // The title's claim ("leaves the backlog untouched") asserted
      // directly: byte-identical BACKLOG.json, no SHIPPED.md written.
      const remaining = await readFile(
        join(repo.dir, "BACKLOG.json"),
        "utf8",
      );
      expect(remaining).toBe(backlogContent);
      await expect(
        readFile(join(repo.dir, "SHIPPED.md"), "utf8"),
      ).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await repo.cleanup();
    }
  });

  it("surfaces a non-ENOENT BACKLOG.json read failure instead of reporting 'nothing to groom'", async () => {
    const repo = await makeRepo();
    try {
      // BACKLOG_PATH exists as a directory: readFileSync fails with EISDIR, a
      // real I/O failure distinct from "file absent" (ENOENT). Pre-fix, the
      // bare catch swallowed this as a clean "nothing to groom" bail
      // (.claude/rules/engineering.md "Loud or nothing"). Committed, not just
      // written: `groom` is a singleton phase and now runs in its own worktree
      // (spec/worktrees.md "Singleton runs in a worktree") — a fresh worktree
      // holds only tracked content, so an uncommitted directory in the primary
      // checkout would simply be absent there.
      await mkdir(join(repo.dir, "BACKLOG.json"));
      await writeFile(join(repo.dir, "BACKLOG.json", ".keep"), "");
      await exec("git", ["add", "BACKLOG.json"], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "seed a directory named BACKLOG.json"], {
        cwd: repo.dir,
      });

      const { paths, chain } = buildChainFor(repo.dir);
      new Baton(paths.flumeDir).wake("groom");

      const dispatcher = new Dispatcher({
        ...paths,
        agent: neverAgent,
        chainLoader: async () => ({ chain, worktreesBase: undefined }),
      });

      const outcome = await dispatcher.tick();

      expect(outcome.result?.committed).toBe(false);
      // Pre-fix: EISDIR swallowed, agent exits clean with nothing done —
      // classified "clean-exit". Post-fix: the read error propagates out
      // of the agent, classified "platform-preempt" — a non-work failure,
      // not a deliberate no-op.
      expect(outcome.noCommit).toBe("platform-preempt");
    } finally {
      await repo.cleanup();
    }
  });

  it("backlogParseGate rejects a non-ENOENT BACKLOG.json read failure instead of reporting it absent", async () => {
    // The gate runs `afterCommit` (Dispatcher.ts) and the agent test above
    // never reaches it: groomAgent.invoke throws on the same EISDIR before
    // any commit lands, so dispatcher.tick() bails pre-gate. Only a direct
    // gate.run() call exercises the gate's own catch site
    // (BACKLOG-GROOMER-GATE-ENOENT-UNTESTED).
    const repo = await makeRepo();
    try {
      await mkdir(join(repo.dir, "BACKLOG.json"));

      const { paths, chain } = buildChainFor(repo.dir);
      const backlogParseGate = chain.phases[0]!.gates[0]!;
      const ctx: GateContext = {
        ...paths,
        cwd: repo.dir,
        checkoutRoot: paths.repoRoot,
        stateRootRel: ".flume",
        pendingDir: join(paths.flumeDir, "plan", "pending"),
        phaseName: "groom",
        commitSha: "c".repeat(40),
        baseSha: "b".repeat(40),
        touchedPaths: [],
        log: () => {},
      };

      // Pre-fix: the bare catch swallowed EISDIR as ENOENT and resolved
      // `{ ok: true, message: "BACKLOG.json absent ..." }`. Post-fix: the
      // read error propagates out of the gate.
      await expect(backlogParseGate.run(ctx)).rejects.toMatchObject({
        code: "EISDIR",
      });
    } finally {
      await repo.cleanup();
    }
  });
});
