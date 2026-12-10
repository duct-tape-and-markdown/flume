/**
 * CLI end-to-end through the real process: the queue and state-root verbs: check, friction, tick --phase, the count flags, and the state root's on-disk layout.
 *
 * One of four files the CLI suite is split across (`tests/cli.test.ts`,
 * `tests/cliRun.test.ts`, `tests/cliVerbs.test.ts`, `tests/cliStatus.test.ts`),
 * because a file runs its cases in sequence and one file holding them all
 * set the whole suite's wall time.
 */


import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  chmod,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";

import { delimiter, dirname, join, relative, sep } from "node:path";

import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";



// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): stopFlagPath is the chain-facing rule for `<flumeDir>/stop`,
// reachable from the package entry point as well as off the FlumeApi object.
// This import fails tsc if it drops from src/index.ts.

import { Baton } from "../src/Baton.ts";
import { parseMaxValue } from "../src/cliArgs.ts";
import { loadChainModule } from "../src/chainLoad.ts";
import {
  EX_DATAERR,
  EX_IOERR,
  EX_MOUNT_DEAD,
} from "../src/exitCodes.ts";
import { pendingGate } from "../src/builtinGates.ts";
import type { GateContext } from "../src/Gate.ts";
import { RUNTIME_IGNORES } from "../src/runtimeIgnores.ts";
import {
  computeStateRootRel,
  DEFAULT_PENDING_REL,
  resolvePendingDir,
  stopFlagPath,
} from "../src/paths.ts";
import { entryFileName } from "../src/PendingSchema.ts";

// The record path rule off the package surface, so the case locates a record
// the way a chain does rather than composing a path of its own.
import { priorAttemptPath } from "../src/priorAttempts.ts";
import type { PriorAttempt } from "../src/Prompt.ts";
import {
  readTickVerdict,
  tickVerdictPath,
  type TickVerdict,
} from "../src/tickVerdict.ts";


import { mkFixtureRoot, mkTempDir } from "./helpers/fixtureRoot.ts";
import { hermeticEnv } from "./helpers/gitEnv.ts";

import { NOT_A_DECIMAL_INTEGER } from "./helpers/countFlagClass.ts";
import {
  minimalChainSrc,
  markerAgentChainSrc,
  stubbedAgentChainSrc,
  writeRepoConfig,
} from "./helpers/repoChain.ts";
import { makeScratchRepo } from "./helpers/scratchRepo.ts";

import {
  OPTIONAL_STAMP,
} from "./helpers/stampedLine.ts";
import {
  fanoutCheckChainSrc,
  supervisorPolicyChainSrc,
  writeCheckPending,
  writeStuckEntryPending,
} from "./helpers/cliFixtures.ts";
import {
  CLI,
  SPAWN_BUDGET_MS,
  TSX_CLI,
  CLI_BUILD,
  exec,
  runCli,
  runCliStreams,
} from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/**
 * Every `src/cli*.ts` module read as one text, in one traversal of the
 * directory rather than from a list spelled here.
 *
 * The CLI is a family: `src/cli.ts` splits argv, resolves the roots and
 * dispatches, and each verb's body is a module of its own. So a shape pin
 * whose claim is "wherever this CLI spells X" reads the family — a list
 * naming today's modules would go green the moment a verb moved house, which
 * is the one event these pins exist to survive.
 */
const cliFamilySource = (): string => {
  const dir = fileURLToPath(new URL("../src", import.meta.url));
  const modules = readdirSync(dir)
    .filter((name) => /^cli.*\.ts$/.test(name))
    .sort();
  // Vacuity: the family is the subject of every pin reading this, so an
  // empty or single-module read is a pin over nothing.
  expect(modules.length).toBeGreaterThan(1);
  return modules.map((name) => readFileSync(join(dir, name), "utf8")).join("\n");
};


// ---------- flume check (spec/cli.md §Subcommand surface, cli-check-verb)
// ----------

/**
 * A chain with **no** fanout phase — one singleton "plan" and nothing that
 * picks from `pending`. There is no consumer, so there is no fence for
 * `flume check` to measure declared paths against; the entries below still
 * declare files, which is what makes the vacuous-pass distinguishable from
 * an empty fence refusing all of them.
 */
function noFanoutCheckChainSrc(): string {
  return (
    `export default () => ({ chain: {\n` +
    `  phases: [\n` +
    `    {\n` +
    `      name: "plan",\n` +
    `      description: "",\n` +
    `      promptPath: "prompts/prompt.md",\n` +
    `      concurrency: "singleton",\n` +
    `      writablePaths: [".flume/plan/**"],\n` +
    `      gates: [],\n` +
    `      handoff: () => [],\n` +
    `    },\n` +
    `  ],\n` +
    `  humanOnly: [],\n` +
    `} });\n`
  );
}

describe("flume check (spec/cli.md §Subcommand surface)", () => {
  it("exits EX_DATAERR naming the entry file on a schema violation", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, fanoutCheckChainSrc(["src/**"]));
      await writeCheckPending(repo.dir, [
        {
          tag: "BAD",
          gate: { kind: "bogus" },
          dependsOnForks: [],
          files: { new: [], edit: [], retire: [] },
        },
      ]);

      const r = await runCli(repo.dir, ["check"]);
      expect(r.code).toBe(EX_DATAERR);
      expect(r.out).toContain("schema violation");
      // The entry's own file, which is what a producer opens to repair it.
      expect(r.out).toContain(`[${entryFileName("BAD")}]`);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("exits EX_DATAERR naming entry + offending paths on a fence violation", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, fanoutCheckChainSrc(["src/**"]));
      await writeCheckPending(repo.dir, [
        {
          tag: "OUT-OF-FENCE",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: {
            new: [],
            edit: [
              { path: "docs/readme.md", description: "outside build's fence" },
            ],
            retire: [],
          },
        },
      ]);

      const r = await runCli(repo.dir, ["check"]);
      expect(r.code).toBe(EX_DATAERR);
      expect(r.out).toContain("outside the consumer phase's fence");
      expect(r.out).toContain("OUT-OF-FENCE");
      expect(r.out).toContain("docs/readme.md");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("exits 0 on a clean queue", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(
        repo.dir,
        fanoutCheckChainSrc(["src/**"], ["tests/**"]),
      );
      await writeCheckPending(repo.dir, [
        {
          tag: "CLEAN",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: {
            new: [],
            edit: [
              { path: "src/a.ts", description: "inside build's writablePaths" },
              {
                path: "tests/a.test.ts",
                description: "inside build's entryChannelPaths",
              },
            ],
            retire: [],
          },
        },
      ]);

      const r = await runCli(repo.dir, ["check"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("valid (1 entries)");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("honors a chain-declared pendingDir (CHAIN-PENDINGPATH) — reads and reports the custom location, not plan/pending", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      const customRel = join("custom", "queue");
      await writeRepoConfig(
        repo.dir,
        fanoutCheckChainSrc(["src/**"], [], customRel),
      );
      await writeCheckPending(
        repo.dir,
        [
          {
            tag: "CUSTOM",
            gate: { kind: "open" },
            dependsOnForks: [],
            files: {
              new: [],
              edit: [{ path: "src/a.ts", description: "inside fence" }],
              retire: [],
            },
          },
        ],
        customRel,
      );

      const r = await runCli(repo.dir, ["check"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain(`${customRel} valid (1 entries)`);
      // The default location was never written or read. Resolved through
      // the accessor that owns it: a stale literal here would assert the
      // absence of a file nothing ever writes, and stay green for free.
      expect(existsSync(resolvePendingDir(join(repo.dir, ".flume")))).toBe(
        false,
      );
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  // The default is the one queue name this verb *composes* rather than
  // quotes: a declared `pendingDir` is reported as its author typed it (the
  // case above), so the undeclared queue is the only one that can reach an
  // operator in the host's alphabet while the help page, docs/CLI.md and
  // `pendingGate` all state it in git's. Reachable on win32 alone — a
  // `node:path` join of the two segments *is* `plan/pending` on every POSIX
  // host, so there the two alphabets are one string and no fixture can tell
  // them apart (`spec/cli.md`, *win32 is a supported host*).
  it.runIf(process.platform === "win32")(
    "flume check names the engine's default queue directory in git's alphabet",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, fanoutCheckChainSrc(["src/**"]));

        // The alphabet is the claim, so the name the lines below are read for
        // is independent of what the verb prints: it carries no host
        // separator, which on win32 is the whole of `plan\pending`.
        expect(DEFAULT_PENDING_REL).not.toContain(sep);

        // The absent arm, which names the queue before any entry exists...
        const absent = await runCli(repo.dir, ["check"]);
        expect(absent.code).toBe(0);
        expect(absent.out).toContain(`${DEFAULT_PENDING_REL} absent`);

        // ...and the pass line, the one an operator reads most. Both arms
        // carry the verb's own queue name, so a reported spelling this host
        // composed reds here rather than on an operator's screen.
        await writeCheckPending(repo.dir, [
          {
            tag: "CLEAN",
            gate: { kind: "open" },
            dependsOnForks: [],
            files: {
              new: [],
              edit: [
                { path: "src/a.ts", description: "inside build's writablePaths" },
              ],
              retire: [],
            },
          },
        ]);
        const clean = await runCli(repo.dir, ["check"]);
        expect(clean.code).toBe(0);
        expect(clean.out).toContain(
          `${DEFAULT_PENDING_REL} valid (1 entries), fence check passed`,
        );
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it("exits 0 when the queue directory is absent — nothing to check", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, fanoutCheckChainSrc(["src/**"]));

      const r = await runCli(repo.dir, ["check"]);
      expect(r.code).toBe(0);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("exits EX_IOERR naming the error on a non-ENOENT queue read failure, instead of reading it as absent", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, fanoutCheckChainSrc(["src/**"]));
      // A plain file in place of the queue directory reproduces a non-ENOENT
      // listing failure (ENOTDIR) without relying on permission bits a
      // root-run test could bypass (`.claude/rules/engineering.md`, "Loud or
      // nothing").
      const queueDir = resolvePendingDir(join(repo.dir, ".flume"));
      await mkdir(dirname(queueDir), { recursive: true });
      await writeFile(queueDir, "not a directory\n", "utf8");

      const r = await runCli(repo.dir, ["check"]);
      expect(r.code).toBe(EX_IOERR);
      expect(r.out).not.toContain("absent");
      expect(r.out).toContain("failed to read");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("mutates no baton flag and invokes no agent", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, fanoutCheckChainSrc(["src/**"]));
      await writeCheckPending(repo.dir, [
        {
          tag: "CLEAN",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: {
            new: [],
            edit: [{ path: "src/a.ts", description: "clean" }],
            retire: [],
          },
        },
      ]);
      const entryPath = join(
        resolvePendingDir(join(repo.dir, ".flume")),
        entryFileName("CLEAN"),
      );
      const before = await readFile(entryPath, "utf8");

      const r = await runCli(repo.dir, ["check"]);

      expect(r.code).toBe(0);
      // No Baton constructed — unlike `status`, whose Baton() call mkdirs
      // awake/ as a side effect even for an all-hibernating read.
      expect(existsSync(join(repo.dir, ".flume", "awake"))).toBe(false);
      // Read-only: the queue itself is byte-identical afterward.
      expect(await readFile(entryPath, "utf8")).toBe(before);
      // No worktree/agent machinery ever ran.
      expect(existsSync(join(repo.dir, ".flume", "worktrees"))).toBe(false);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("exits mount-dead (69) when no chain resolves to check the consumer fence against", async () => {
    // No .flume/chain.ts written.
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      const r = await runCli(repo.dir, ["check"]);
      expect(r.code).toBe(EX_MOUNT_DEAD);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  /**
   * Vacuous-by-design, spelled in its own test
   * (`.claude/rules/engineering.md`, "A green verdict is proven
   * non-vacuous"): the pass below is green over an unmeasured fence, so the
   * entries deliberately declare paths that no fence could admit. Before the
   * fix, `entryWriteScopeUnion` over zero consumer phases yielded an empty
   * fence and every one of those paths read as a violation.
   */
  it("flume check exits 0 for a chain with no fanout phase whose entries declare files", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, noFanoutCheckChainSrc());
      await writeCheckPending(repo.dir, [
        {
          tag: "DECLARES-FILES",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: {
            new: [{ path: "src/new.ts", description: "declared, unfenced" }],
            edit: [{ path: "docs/readme.md", description: "declared, unfenced" }],
            retire: [],
          },
        },
      ]);

      const r = await runCli(repo.dir, ["check"]);
      expect(r.code).toBe(0);
      // The parse still ran and reported its count — the skip is the fence
      // step alone, not the whole verb.
      expect(r.out).toContain("valid (1 entries)");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume check names the absent fanout consumer rather than the declared paths", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, noFanoutCheckChainSrc());
      await writeCheckPending(repo.dir, [
        {
          tag: "DECLARES-FILES",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: {
            new: [],
            edit: [{ path: "docs/readme.md", description: "declared, unfenced" }],
            retire: [],
          },
        },
      ]);

      const r = await runCli(repo.dir, ["check"]);
      expect(r.out).toContain("no fanout phase declared; fence not checked");
      expect(r.out).not.toContain("outside the consumer phase's fence");
      expect(r.out).not.toContain("docs/readme.md");
      expect(r.out).not.toContain("DECLARES-FILES");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("--help short-circuits before any chain load or side effect", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      const r = await runCli(repo.dir, ["check", "--help"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("Usage: flume check");
      // The fixture's bay is planted empty (`mkFixtureRoot`), so "created
      // nothing" reads as "wrote nothing into it" — a stricter claim than
      // the bay's absence, which only ever proved `Baton` never ran.
      expect(readdirSync(join(repo.dir, ".flume"))).toEqual([]);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * Agreement gate (`.claude/rules/engineering.md`, "A seam gate reads what
 * the real writer wrote"): the claim is that the two consumer-phase fence
 * pre-checks agree, so both real consumers run — the real `flume check`
 * subprocess and the real `pendingGate` — over one committed queue, with the
 * fence taken from one chain declaration loaded the way the CLI loads it.
 * Neither side's answer is re-authored here; the test only compares what
 * each printed.
 */
describe("consumer-phase fence pre-check — `flume check` against `pendingGate` (QUEUE-FENCE-PRECHECK-ONE-DERIVATION)", () => {
  /** The `  [TAG] a, b` rows both consumers render, keyed by tag. */
  function offendingByTag(text: string): Record<string, string[]> {
    const rows: Record<string, string[]> = {};
    for (const line of text.split("\n")) {
      // Two leading spaces is the violation row; `[flume] check: ...` has
      // none, so the verb's own headline never reads as a row.
      //
      // The stamp ahead of them is optional because only one of the two
      // producers this reader is pointed at narrates: the verb writes its
      // report through the CLI's stamped logger, per line and the rows with
      // it (`spec/cli.md`, *A log line carries the instant it was written*),
      // while the gate's `details` are a string handed back to a caller and
      // carry none. Composed from the one home for that spelling
      // (`tests/helpers/stampedLine.ts`), and optional here rather than
      // stripped, so the comparison below is over what each side really
      // wrote.
      const m = new RegExp(
        String.raw`^${OPTIONAL_STAMP} {2}\[([^\]]+)\] (.+?)(?: \(outside targetFence[^)]*\))?$`,
      ).exec(line.trimEnd());
      if (m) rows[m[1]!] = m[2]!.split(", ");
    }
    return rows;
  }

  it("flume check and pendingGate name the same offending paths for one queue against one consumer phase", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(
        repo.dir,
        fanoutCheckChainSrc(["src/**", "tests/**"], ["notes/*.md"]),
      );
      await writeCheckPending(repo.dir, [
        {
          tag: "CLEAN",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: {
            new: [],
            edit: [
              { path: "src/a.ts", description: "inside writablePaths" },
              { path: "notes/CLEAN.md", description: "inside the channel" },
            ],
            retire: [],
          },
        },
        {
          tag: "OUTSIDE-BOTH",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: {
            new: [{ path: "docs/guide.md", description: "outside" }],
            edit: [{ path: "tests/a.test.ts", description: "inside" }],
            retire: ["spec/loop.md"],
          },
        },
        {
          tag: "DEEP-CHANNEL",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: {
            new: [],
            // `notes/*.md` is segment-bound, so this one sits outside the
            // channel glob that admits CLEAN's note.
            edit: [{ path: "notes/sub/DEEP.md", description: "outside" }],
            retire: [],
          },
        },
      ]);
      // pendingGate judges the queue at the commit it is attached to, so the
      // queue both consumers read has to be on the tip, not just on disk.
      await exec("git", ["add", "-A", "-f"], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "queue"], { cwd: repo.dir });
      const { stdout } = await exec("git", ["rev-parse", "HEAD"], {
        cwd: repo.dir,
      });
      const commitSha = stdout.trim();

      const cli = await runCli(repo.dir, ["check"]);

      // The fence the gate is handed is the same declaration `flume check`
      // just read: the chain's sole fanout phase, loaded through the
      // engine's own loader rather than restated as a literal here.
      const flumeDir = join(repo.dir, ".flume");
      const { chain } = await loadChainModule({
        repoRoot: repo.dir,
        configDir: flumeDir,
        flumeDir,
      });
      const consumer = chain.phases.find((p) => p.concurrency === "fanout");
      expect(consumer).toBeDefined();
      const queuePath = resolvePendingDir(flumeDir, chain.pendingDir);
      const gateResult = await pendingGate({ targetFence: consumer! }).run({
        cwd: repo.dir,
        checkoutRoot: repo.dir,
        flumeDir,
        stateRootRel: computeStateRootRel(repo.dir, flumeDir),
        pendingDir: queuePath,
        configDir: flumeDir,
        repoRoot: repo.dir,
        phaseName: "plan",
        commitSha,
        baseSha: `${commitSha}^`,
        touchedPaths: [relative(repo.dir, queuePath).split(/[\\/]/).join("/")],
        log: () => {},
      } satisfies GateContext);

      // Both refused, and both refused over a populated judged set — a queue
      // neither could fault would make the comparison below vacuous
      // (`.claude/rules/engineering.md`, "A green verdict is proven
      // non-vacuous").
      expect(cli.code).toBe(EX_DATAERR);
      expect(gateResult.ok).toBe(false);
      const fromCli = offendingByTag(cli.out);
      const fromGate = offendingByTag(gateResult.details ?? "");
      expect(Object.keys(fromCli).length).toBeGreaterThan(0);
      expect(fromGate).toEqual(fromCli);
      // And the shared answer is the real one: the clean entry is absent,
      // every path outside the union is named, and nothing inside it is.
      expect(fromCli).toEqual({
        "OUTSIDE-BOTH": ["docs/guide.md", "spec/loop.md"],
        "DEEP-CHANNEL": ["notes/sub/DEEP.md"],
      });
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * gh#1 — `flume tick plan` silently ticking whichever phase happened to be
 * awake, instead of the named one, is the field-reported shape of a broader
 * gap: the CLI surface never refused a trailing positional it does not
 * consume. spec/cli.md "Subcommand surface": `tick`, `stop`, and `check`
 * consume none; `wake`/`sleep` consume exactly one (`<phase>`); `status` is
 * the one named exception, specced to ignore extras and exit 0 always.
 */
describe("flume tick/stop/check refuse stray positionals; wake/sleep refuse extras past <phase> (gh#1)", () => {
  it(
    "flume tick <positional> exits 2 rather than silently ticking whichever phase is awake",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, stubbedAgentChainSrc());
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const r = await runCli(repo.dir, ["tick", "plan"]);

        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume tick");
        // Refused before any tick ran — the awake flag `probe` never got
        // ticked in "plan"'s name, and it wasn't silently ticked either.
        expect(
          existsSync(join(repo.dir, ".flume", "awake", "probe")),
        ).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume stop <positional> exits 2",
    async () => {
      const dir = await mkFixtureRoot("flume-stop-positional-");
      try {
        const r = await runCli(dir, ["stop", "extra"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume stop");
        expect(existsSync(join(dir, ".flume", "stop"))).toBe(false);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume check <positional> exits 2",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const r = await runCli(repo.dir, ["check", "extra"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume check");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume wake <phase> <extra> exits 2",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const r = await runCli(repo.dir, ["wake", "probe", "extra"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume wake");
        expect(
          existsSync(join(repo.dir, ".flume", "awake", "probe")),
        ).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume sleep <phase> <extra> exits 2",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const r = await runCli(repo.dir, ["sleep", "probe", "extra"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume sleep");
        // Refused before mutating — the awake flag survives untouched.
        expect(
          existsSync(join(repo.dir, ".flume", "awake", "probe")),
        ).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume status ignores extra positionals and still exits 0 (the one named exception)",
    async () => {
      const dir = await mkFixtureRoot("flume-status-positional-");
      try {
        const r = await runCli(dir, ["status", "extra", "more"]);
        expect(r.code).toBe(0);
        expect(r.out).toContain("hibernating");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * `flume tick --phase <name>` — the other half of gh#1's refusal above. A
 * phase is named with a flag, and the named phase runs whatever the baton
 * says: the supervisor spawns one child per phase it starts and tells each
 * one what it is for (spec/loop.md, *Baton — presence wakes, absence
 * hibernates*), which a child re-reading the flags could not honour.
 *
 * Both arms read "did an agent run" off a marker the fixture's agent writes
 * when it is invoked, rather than off the process output — a decidable file
 * either way, where a negative read of a whole stream turns on whatever else
 * the stream happens to quote (`.claude/rules/posture-sweep.md`, *Standing
 * lenses*).
 */
describe("flume tick --phase <name> (spec/loop.md §Baton — presence wakes, absence hibernates)", () => {

  it(
    "flume tick --phase runs the named phase when no flag is awake",
    async () => {
      const repo = await makeScratchRepo("flume-tick-phase-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));
        // Nothing is woken: the baton is empty for both runs below.
        const awakeFlag = join(repo.dir, ".flume", "awake", "probe");

        // The control the claim rests on — bare, this same repo hibernates
        // and invokes nothing, so the run below is the flag's doing rather
        // than a phase that would have ticked anyway.
        const bare = await runCli(repo.dir, ["tick"]);
        expect(bare.code).toBe(0);
        expect(bare.out).toContain("no phases awake; hibernating");
        expect(existsSync(marker)).toBe(false);

        const named = await runCli(repo.dir, ["tick", "--phase", "probe"]);

        expect(named.code).toBe(0);
        expect(named.out).toMatch(/tick → probe/);
        // The agent really ran, over an empty baton.
        expect(existsSync(marker)).toBe(true);
        // And the flag the tick never needed is not one it left behind: the
        // named phase is slept after it runs, like any other.
        expect(existsSync(awakeFlag)).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume tick --phase naming a phase the chain does not declare exits 2, naming the phases it does",
    async () => {
      const repo = await makeScratchRepo("flume-tick-phase-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));
        // A phase standing awake, so a refusal that silently fell back to
        // the baton would tick `probe` and be visible as such.
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const r = await runCli(repo.dir, ["tick", "--phase", "ghost"]);

        // Usage-shaped: argv the surface cannot honor as typed, which is the
        // code `wake`, `sleep` and `render` already answer an undeclared
        // phase name with (spec/cli.md, *Subcommand surface*). Not a harness
        // error — nothing about the mount or the tick failed.
        expect(r.code).toBe(2);
        expect(r.out).toContain("no phase named 'ghost'");
        // Naming what the chain does declare is the refusal's own job — an
        // operator reading it never re-opens chain.ts to find the spelling.
        expect(r.out).toContain("this chain declares probe");
        // No agent ran, and the awake flag was neither ticked nor cleared.
        expect(existsSync(marker)).toBe(false);
        expect(
          existsSync(join(repo.dir, ".flume", "awake", "probe")),
        ).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a bare flume tick does not run a held phase",
    async () => {
      const repo = await makeScratchRepo("flume-tick-held-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));
        const baton = new Baton(join(repo.dir, ".flume"));
        baton.wake("probe");

        // The control the claim rests on: with the flag alone this repo
        // ticks and the agent leaves its marker, so the hold below is what
        // stops the run rather than a chain that never ran anything.
        const unheld = await runCli(repo.dir, ["tick"]);
        expect(unheld.code).toBe(0);
        expect(existsSync(marker)).toBe(true);
        await rm(marker, { force: true });

        baton.wake("probe");
        baton.hold("probe");

        const r = await runCli(repo.dir, ["tick"]);

        // A clean no-op, not a failure: the flag stands for a run the
        // operator chose to withhold, and the line says how to get it.
        expect(r.code).toBe(0);
        expect(r.out).toContain("every awake phase is held: probe");
        expect(existsSync(marker)).toBe(false);
        // Neither the flag nor the hold moved — a tick that slept either
        // would be acknowledging the hold on the operator's behalf.
        expect(baton.isAwake("probe")).toBe(true);
        expect(baton.isHeld("probe")).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume tick --phase runs a held phase",
    async () => {
      const repo = await makeScratchRepo("flume-tick-held-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));
        const baton = new Baton(join(repo.dir, ".flume"));
        baton.wake("probe");
        baton.hold("probe");

        // The control: bare, this very tree declines (the case above), so a
        // run here is the `--phase` request's doing and not the flag's.
        const bare = await runCli(repo.dir, ["tick"]);
        expect(bare.code).toBe(0);
        expect(existsSync(marker)).toBe(false);

        const named = await runCli(repo.dir, ["tick", "--phase", "probe"]);

        // The operator's own explicit action runs it (spec/loop.md, *Baton —
        // presence wakes, absence hibernates*).
        expect(named.code).toBe(0);
        expect(named.out).toMatch(/tick → probe/);
        expect(existsSync(marker)).toBe(true);
        // And running it did not lift the hold: that is `flume wake`'s, not
        // a tick's.
        expect(baton.isHeld("probe")).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});


describe("flume tick — the verdict names the invocation that wrote it (spec/loop.md §The tick verdict — one facts artifact)", () => {
  it(
    "a tick handed an invocation identity writes a verdict the real reader answers for that identity and no other",
    async () => {
      const repo = await makeScratchRepo("flume-tick-id-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));
        const flumeDir = join(repo.dir, ".flume");
        new Baton(flumeDir).wake("probe");

        const handed = "supervisor-child-7f3a";
        const r = await runCli(repo.dir, ["tick"], {
          ...hermeticEnv(),
          FLUME_TICK_ID: handed,
        });

        // The tick really ran: the claim below is about a verdict a real
        // tick wrote, not about an absent file reading as a mismatch.
        expect(r.code).toBe(0);
        expect(existsSync(marker)).toBe(true);

        // The real writer's record, through the real reader — the pairing
        // the supervisor makes between the child it started and the facts
        // it reads back (`.claude/rules/engineering.md`, *A seam gate reads
        // what the real writer wrote*).
        const onDisk = JSON.parse(
          await readFile(tickVerdictPath(flumeDir, "probe"), "utf8"),
        ) as TickVerdict;
        expect(onDisk.tickId).toBe(handed);
        expect((await readTickVerdict(flumeDir, "probe", handed))?.phaseName).toBe(
          "probe",
        );
        // And the same file answers nothing for an invocation that did not
        // write it, which is what a child dying before its own clear leaves
        // its successor's read holding.
        expect(
          await readTickVerdict(flumeDir, "probe", "a-later-child"),
        ).toBeUndefined();
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a record a tick writes states the tick id its verdict carries",
    async () => {
      const repo = await makeScratchRepo("flume-tick-id-record-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        // An agent that exits clean without committing: the tick produces
        // nothing the queue could consume, which is the `clean-exit` record
        // this case reads (spec/loop.md, "Prior-outcome feedback to the
        // retrying tick").
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));
        const flumeDir = join(repo.dir, ".flume");
        new Baton(flumeDir).wake("probe");

        const handed = "supervisor-child-91c4";
        const r = await runCli(repo.dir, ["tick"], {
          ...hermeticEnv(),
          FLUME_TICK_ID: handed,
        });

        // The tick really ran and really left a record, so neither side of
        // the join below is an absent file reading as agreement
        // (`.claude/rules/engineering.md`, *A green verdict is proven
        // non-vacuous*).
        expect(r.code).toBe(0);
        expect(existsSync(marker)).toBe(true);
        const recordPath = priorAttemptPath(flumeDir, {
          key: "probe",
          keyspace: "phase",
        });
        expect(existsSync(recordPath)).toBe(true);

        // One identity across the two artifacts one invocation leaves: the
        // record the dispatcher wrote and the verdict the verb wrote name the
        // same tick, so a reader joins them by name rather than by pairing a
        // tip against a timestamp (spec/loop.md, "Every record is anchored").
        const record = JSON.parse(
          await readFile(recordPath, "utf8"),
        ) as PriorAttempt;
        const verdict = JSON.parse(
          await readFile(tickVerdictPath(flumeDir, "probe"), "utf8"),
        ) as TickVerdict;
        expect(record.tickId).toBe(handed);
        expect(record.tickId).toBe(verdict.tickId);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a tick handed an empty FLUME_TICK_ID refuses rather than writing a verdict naming no invocation",
    async () => {
      const repo = await makeScratchRepo("flume-tick-id-empty-", "main");
      try {
        const marker = join(repo.dir, "agent-ran");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));
        const flumeDir = join(repo.dir, ".flume");
        new Baton(flumeDir).wake("probe");

        const r = await runCli(repo.dir, ["tick"], {
          ...hermeticEnv(),
          FLUME_TICK_ID: "",
        });

        expect(r.code).toBe(1);
        expect(r.out).toContain("FLUME_TICK_ID is set and empty");
        // Refused before the tick's own work, so no agent ran and no
        // verdict was left for a supervisor to read either way.
        expect(existsSync(marker)).toBe(false);
        expect(existsSync(tickVerdictPath(flumeDir, "probe"))).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

describe("flume loop refuses a stray positional past --max/<value> (spec/cli.md §Subcommand surface)", () => {
  it(
    "flume loop <positional> exits 2 rather than silently starting a run",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const r = await runCli(repo.dir, ["loop", "extra"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume loop");
        expect(existsSync(join(repo.dir, ".flume", "loop.pid"))).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume loop --max N <positional> exits 2",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const r = await runCli(repo.dir, ["loop", "--max", "3", "extra"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume loop");
        expect(existsSync(join(repo.dir, ".flume", "loop.pid"))).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

});

/**
 * `--max` and `-n` take a decimal integer or refuse. `parseMaxValue`
 * (`src/cliArgs.ts`) is the one reading both verbs share, and it read a
 * value `Number` accepts: the empty string and whitespace as 0, so a
 * wrapper spelling `--max "$BUDGET"` over an unset variable started no
 * child and exited 0 as a completed run — an unresolved input proceeded
 * over rather than refused (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 *
 * Driven per verb rather than at the shared reading alone, because what the
 * entry claims is the operator-visible refusal: exit 2 and the verb's usage
 * line, the same one `abc` already reaches. The refusal resolves before the
 * bay, the lock and the first child, so `loop` needs no repo — like the
 * `--max abc` rows above it.
 *
 * The class itself is `NOT_A_DECIMAL_INTEGER` (`tests/helpers/countFlagClass.ts`),
 * shared with the suite that reads the prose rows enumerating it against the
 * same parse.
 */
describe("the count flags take a decimal integer or refuse (parseMaxValue, src/cliArgs.ts)", () => {
  it("flume loop refuses a --max value that is not a decimal integer", async () => {
    expect(NOT_A_DECIMAL_INTEGER.length).toBeGreaterThan(0);
    const dir = await mkFixtureRoot("flume-loop-max-");
    try {
      for (const { label, value } of NOT_A_DECIMAL_INTEGER) {
        const r = await runCli(dir, ["loop", "--max", value]);
        expect(r.code, `--max ${label} did not exit 2`).toBe(2);
        expect(r.out, `--max ${label} printed no usage line`).toContain(
          "usage: flume loop",
        );
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume log refuses a -n value that is not a decimal integer", async () => {
    expect(NOT_A_DECIMAL_INTEGER.length).toBeGreaterThan(0);
    const dir = await mkFixtureRoot("flume-log-n-");
    try {
      for (const { label, value } of NOT_A_DECIMAL_INTEGER) {
        const r = await runCli(dir, ["log", "-n", value]);
        expect(r.code, `-n ${label} did not exit 2`).toBe(2);
        expect(r.out, `-n ${label} printed no usage line`).toContain(
          "usage: flume log",
        );
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  // The decimal values the flags keep taking, at the shared reading rather
  // than through a spawn per value: 0 is a count both verbs accept, and a
  // leading zero is still digits.
  it("parseMaxValue takes every decimal integer, 0 among them", () => {
    const taken: readonly [string, number][] = [
      ["0", 0],
      ["1", 1],
      ["007", 7],
      ["3", 3],
    ];
    expect(taken.length).toBeGreaterThan(0);
    for (const [value, expected] of taken) {
      expect(parseMaxValue(value), `parseMaxValue('${value}')`).toBe(expected);
    }
    expect(parseMaxValue(undefined)).toBeNull();
  });
});

/**
 * `flume friction [name]` (spec/cli.md §Subcommand surface) — the read verb
 * over `Chain.friction`. Reuses `minimalChainSrc` from the friction-line
 * fixtures above: declaring `friction` and leaving it undeclared are both
 * already exercised there for `flume status`; these tests hold the CLI
 * surface itself, not the count-line helper it shares nothing with.
 */
describe("flume friction (spec/cli.md §Subcommand surface)", () => {
  it("bare lists the declared channel's notes — filename, size, mtime", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      await writeFile(join(frictionDir, "a.md"), "note a\n");
      await writeFile(join(frictionDir, "b.md"), "longer note b body\n");

      const r = await runCli(repo.dir, ["friction"]);
      expect(r.code).toBe(0);
      // "note a\n" is 7 bytes; the ISO-8601 mtime carries a literal "T" and
      // trailing "Z" regardless of host timezone.
      expect(r.out).toMatch(/a\.md\s+7\s+\d{4}-\d{2}-\d{2}T.*Z/);
      expect(r.out).toContain("b.md");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("friction <name> prints that note's bytes verbatim", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      const body = "line one\nline two, no trailing newline";
      await writeFile(join(frictionDir, "note.md"), body);

      const r = await runCli(repo.dir, ["friction", "note.md"]);
      expect(r.code).toBe(0);
      expect(r.out).toBe(body);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("friction <name> with a nested path segment is refused the same as a missing note", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      const nestedDir = join(frictionDir, "sub");
      await mkdir(nestedDir, { recursive: true });
      // The file genuinely exists on disk — the refusal must come from scope
      // (not a direct child of the declared dir), matching the bare list's
      // direct-children enumeration and --help's stated "direct under the
      // channel dir" restriction, not from the file being absent.
      await writeFile(join(nestedDir, "note.md"), "nested body");

      const nested = await runCli(repo.dir, ["friction", "sub/note.md"]);
      const missing = await runCli(repo.dir, ["friction", "does-not-exist.md"]);
      expect(nested.code).toBe(2);
      expect(nested.code).toBe(missing.code);
      expect(nested.out).toContain("no note named 'sub/note.md'");

      // Consistent with bare list: a nested note is never enumerated either.
      const bare = await runCli(repo.dir, ["friction"]);
      expect(bare.out).not.toContain("note.md");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("the bare friction listing omits a name beginning with a dot", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      // A real note beside the placeholder git forces a consumer to create
      // for an otherwise-empty, gitignored channel dir (spec/chain.md,
      // "`Chain.friction` — the declared friction channel").
      await writeFile(join(frictionDir, "a.md"), "note a\n");
      await writeFile(join(frictionDir, ".gitkeep"), "");

      const r = await runCli(repo.dir, ["friction"]);
      expect(r.code).toBe(0);
      // The listing is non-vacuous — the real note is there — and the
      // placeholder is not a row of it.
      expect(r.out).toMatch(/a\.md\s+7\s+\d{4}-\d{2}-\d{2}T.*Z/);
      expect(r.out.split("\n").filter((l) => l.includes(".gitkeep"))).toEqual(
        [],
      );
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("the friction read verb refuses a name beginning with a dot", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      // The placeholder genuinely exists and is a direct child, so the
      // refusal comes from the name alone, never from absence or scope.
      await writeFile(join(frictionDir, ".gitkeep"), "placeholder bytes");

      const named = await runCli(repo.dir, ["friction", ".gitkeep"]);
      const spelled = await runCli(repo.dir, ["friction", "./.gitkeep"]);
      const missing = await runCli(repo.dir, ["friction", "does-not-exist.md"]);
      expect(named.code).toBe(2);
      expect(named.code).toBe(missing.code);
      expect(named.out).toContain("no note named '.gitkeep'");
      expect(named.out).not.toContain("placeholder bytes");
      // A dot-evading spelling of the same direct child is refused too: the
      // test is on the resolved name, not on how the caller typed it.
      expect(spelled.code).toBe(2);
      expect(spelled.out).not.toContain("placeholder bytes");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("refuses usage-shaped (exit 2) naming Chain.friction when the chain declares no channel", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc());

      const r = await runCli(repo.dir, ["friction"]);
      expect(r.code).toBe(2);
      expect(r.out).toContain("Chain.friction");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("a declared-but-absent friction dir lists empty and exits 0", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      // No .flume/friction dir created — never written by any tick yet.

      const r = await runCli(repo.dir, ["friction"]);
      expect(r.code).toBe(0);
      expect(r.out.trim()).toBe("");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume friction refuses a name the channel's listing holds no note for as absent rather than unreadable", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      await writeFile(join(frictionDir, "a.md"), "note a\n");
      // A subdirectory of the channel: a direct child the listing's isFile()
      // filter omits, so the name it spells names no note. Nothing about the
      // channel is obstructed — the note beside it lists and reads — so the
      // only disposition left for the name is the absent one the help page
      // states, and an EX_IOERR here would be a read that never needed to
      // happen (`.claude/rules/engineering.md`, "The fix lands at the
      // mechanism").
      await mkdir(join(frictionDir, "subdir"), { recursive: true });

      // Non-vacuity: the listing is populated and the channel is readable, so
      // the refusal below is the name's and not the channel's.
      const bare = await runCli(repo.dir, ["friction"]);
      expect(bare.code).toBe(0);
      expect(bare.out).toContain("a.md");
      expect(bare.out).not.toContain("subdir");
      const sibling = await runCli(repo.dir, ["friction", "a.md"]);
      expect(sibling.code).toBe(0);
      expect(sibling.out).toContain("note a");

      const named = await runCli(repo.dir, ["friction", "subdir"]);
      expect(named.code).toBe(2);
      expect(named.out).toContain("no note named 'subdir'");
      expect(named.out).not.toContain("failed to read");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it.runIf(process.platform !== "win32")("exits EX_IOERR naming the error on a note read failure, instead of reporting 'no such note'", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      await writeFile(join(frictionDir, "note.md"), "note bytes\n");

      // Non-vacuity: the note reads before the channel is denied, so the
      // refusal below is the denial's and not a name the listing never held.
      const before = await runCli(repo.dir, ["friction", "note.md"]);
      expect(before.code).toBe(0);
      expect(before.out).toContain("note bytes");

      // Read without traverse on the channel dir: the descent stats it, the
      // listing still enumerates the note, and the open of it fails EACCES.
      // No permission-independent fixture reaches this arm — the note test is
      // the listing's own isFile(), so a directory, a symlink, or a device in
      // a note's place is refused as absent rather than read (the case above)
      // — so this declares its host, the precedent the stat-failure case
      // below and the `flume status` friction-line case share
      // (`.claude/rules/platform-facts.md`, *chmod denies nothing on win32*).
      await chmod(frictionDir, 0o444);

      const r = await runCli(repo.dir, ["friction", "note.md"]);
      expect(r.code).toBe(EX_IOERR);
      expect(r.out).not.toContain("no note named");
      expect(r.out).toContain("failed to read");
    } finally {
      await chmod(join(repo.dir, ".flume", "friction"), 0o755).catch(() => {});
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume friction refuses a named note whose declared channel is present and is not a directory", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      // A plain file where the declared channel should be — the structural
      // denial that denies on every host (`.claude/rules/platform-facts.md`,
      // *chmod denies nothing on win32*), and the one fixture that separates
      // the read's errno from a proven absence: posix answers the note's own
      // read `ENOTDIR` and win32 answers it `ENOENT` (*win32 reports a path
      // through a non-directory as not found*), so only the descent from the
      // state root down to the channel refuses alike on both lanes. This is
      // the converse case that page sanctions: the reader under test carries
      // the descent, so obstructing the channel *is* the arm, not an
      // un-armed parent denial.
      await mkdir(join(repo.dir, ".flume"), { recursive: true });
      await writeFile(join(repo.dir, ".flume", "friction"), "not a dir\n");

      const r = await runCli(repo.dir, ["friction", "note.md"]);
      expect(r.code).toBe(EX_IOERR);
      // The refusal names the rung an operator has to go fix, and never the
      // absent reading the bare errno would have produced on win32.
      expect(r.out).toContain("is present but is not a directory");
      expect(r.out).not.toContain("no note named");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("exits EX_IOERR naming the error on a non-ENOENT bare-list readdir failure, instead of listing empty", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      // A file in place of the friction dir reproduces a non-ENOENT readdir
      // failure (ENOTDIR) without relying on permission bits — same
      // rationale as the note-read case above.
      await mkdir(join(repo.dir, ".flume"), { recursive: true });
      await writeFile(join(repo.dir, ".flume", "friction"), "not a dir\n");

      const r = await runCli(repo.dir, ["friction"]);
      expect(r.code).toBe(EX_IOERR);
      expect(r.out.trim()).not.toBe("");
      expect(r.out).toContain("failed to read");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it.runIf(process.platform !== "win32")("flume friction refuses with EX_IOERR when a listed note cannot be stat'd", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      await writeFile(join(frictionDir, "a.md"), "note a\n");
      // Read without traverse on the channel dir: readdir still enumerates
      // the note, stat on it fails EACCES. Unlike the two arms above, no
      // permission-independent fixture reaches this one — a symlink, a
      // directory, or a device in a note's place is filtered out by the
      // dirent's own isFile() before stat runs — so this follows the EACCES
      // precedent of the `flume status` friction-line test above.
      await chmod(frictionDir, 0o444);

      const r = await runCli(repo.dir, ["friction"]);
      expect(r.code).toBe(EX_IOERR);
      expect(r.out).toContain("friction/a.md");
      expect(r.out).toContain("failed to read");
      // The refusal replaces the listing rather than trailing a partial one:
      // rows redirected to a file would otherwise read as a whole channel.
      expect(r.out).not.toMatch(/a\.md {2}\d+ {2}\d{4}-/);
    } finally {
      await chmod(join(repo.dir, ".flume", "friction"), 0o755).catch(() => {});
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});

describe("the CLI's loop.pid win32 MAX_PATH fix (.claude/rules/platform-facts.md)", () => {
  // toNamespacedPath is a no-op on POSIX, so any roundtrip test of loop.pid
  // behavior passes identically whether the CLI routes through namespacedJoin
  // or a bare join. Pin the source shape directly, mirroring
  // Baton.test.ts's "win32 MAX_PATH fix" precedent — `livePidClaimAt`
  // (`src/pidClaim.ts`) is the reference shape every loop.pid call site here
  // must match. The name
  // itself now comes from `loopLockPath` (src/paths.ts), so the pin is on the
  // accessor being read, not on a filename spelled here. Neither call site
  // folds its own path any more: one hands it to the stake (`stakePidClaim`,
  // `src/pidClaim.ts`, which folds the target and its dirname itself) and one
  // to the descent probe (`existsLoudUnder`, `src/fsProbe.ts`, which folds the
  // rungs it walks and the leaf it stats), so what these cases hold is that
  // each binding reaches a callee that owns the fold and no fs call of this
  // file's own.
  const src = cliFamilySource();

  it("reads the status-check loop-lock path (statusLockPath) off loopLockPath and probes it under the state root, which folds it", () => {
    expect(src).toMatch(/const statusLockPath = loopLockPath\(flumeDir\);/);
    // The probe that proves the absence also owns the fold — a
    // `namespacedJoin` at this site would hand the descent a path in win32's
    // namespaced alphabet to take `relative` against.
    expect(src).toMatch(
      /existsLoudUnder\("loop lock", flumeDir, statusLockPath\)/,
    );
  });

  it("takes the loop lock through the shared stake, and addresses lockPath with no fs call of its own", () => {
    // Vacuity: the binding this case is about, off the engine's own accessor.
    expect(src).toMatch(/const lockPath = loopLockPath\(flumeDir\);/);
    // The stake takes the operator's stamped logger beside the path, so the
    // one line the lock's drop writes carries the run's stamp rather than
    // the engine's console default (`spec/cli.md`, *A log line carries the
    // instant it was written*).
    expect(src).toMatch(/stakePidClaim\(lockPath, \{ log: operatorLog \}\)/);
    // A write or an unlink of the lock here is the probe-then-write guard the
    // stake replaced — and an unfolded path reaching an fs call, since the
    // win32 fold now lives at the stake (`namespacedJoin`, src/pidClaim.ts).
    expect(src).not.toMatch(/writeFileSync\(lockPath/);
    expect(src).not.toMatch(/unlinkSync\(lockPath\)/);
    // Exactly one drop site: `dropLock`. The refused-tip-claim rollback and
    // the signal handlers all call it rather than releasing again, so a
    // second occurrence here means a second owner has grown back
    // (spec/loop.md "The loop lock and the tip claim").
    const releases = src.match(/loopLock\?\.release\(\)/g);
    expect(releases).not.toBeNull();
    expect(releases!.length).toBe(1);
  });

  it("every loopLockPath call in the CLI binds a path a callee folds — the stake or the descent probe", () => {
    const uses = [...src.matchAll(/\bloopLockPath\(\w+\)/g)];
    expect(uses.length).toBeGreaterThan(1);
    let staked = 0;
    let probed = 0;
    for (const use of uses) {
      const before = src.slice(0, use.index!);
      if (/const lockPath = $/.test(before)) {
        staked += 1;
      } else if (/const statusLockPath = $/.test(before)) {
        probed += 1;
      } else {
        // Neither: a path this file spells and reaches disk with itself, which
        // is the read a too-long win32 path reports as absent.
        expect(before, `unfolded loopLockPath call: ${use[0]}`).toMatch(
          /const (?:lockPath|statusLockPath) = $/,
        );
      }
    }
    // Both arms populated, so neither direction is asserted over nothing.
    expect(staked).toBe(1);
    expect(probed).toBe(1);
  });
});

/**
 * The verbs' absent arms, over a state root that is present and unreachable.
 *
 * Each of these reads an artifact's absence as silence — no supervisor line,
 * no stop line, no claimed tip, no note filed — and each now proves that
 * absence by descending from a root it holds (`existsLoudUnder`,
 * `src/fsProbe.ts`) rather than off one stat's errno. A plain file above the
 * artifact answers that stat `ENOENT` on win32
 * (`.claude/rules/platform-facts.md`, *win32 reports a path through a
 * non-directory as not found*), so the lane that reds without the descent is
 * the win32 one; what these cases hold on every host is that the verb refuses
 * rather than printing the reading an operator must never get — no supervisor
 * over a possibly-live loop, a run started over an unacknowledged stop, an
 * unclaimed tip.
 *
 * Which arm states the refusal is the verb's own ordering, and the two rooted
 * at the state root are reached only past `new Baton(flumeDir)`, whose
 * `mkdirSync` refuses this same root on both hosts. So the end-to-end claim
 * available at those two is the absence of the reading, and the rung each
 * refusal names is pinned where the descent lives
 * (`tests/fsProbe.test.ts`). The tip claim's root is git's common dir, which
 * nothing above that line touches — that one names its rung here.
 *
 * Denied structurally, at the *parent* on purpose: a reader that carries the
 * descent is exercised by nothing else (`tests/helpers/denial.ts`).
 */
describe("the absent arms — a state root present and not a directory", () => {
  it(
    "flume status refuses a loop lock whose state root is present and is not a directory",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const sealed = join(repo.dir, "state");
        await writeFile(sealed, "obstruction\n", "utf8");

        const r = await runCli(repo.dir, ["status"], {
          ...hermeticEnv(),
          FLUME_DIR: sealed,
        });

        // The verb refuses, and reports the root it could not descend.
        expect(r.code).not.toBe(0);
        expect(r.out).toContain(sealed);
        // And it reports *nothing* about the lock: neither a live supervisor,
        // nor a stale one, nor the silence that means no loop is running. The
        // refusal that lands first on a posix host is the awake-flag read
        // above this line, which `mkdir`s the same obstructed root — so what
        // this case pins at the verb is that no arm of it reads the root as
        // nothing there. The guard's own descent, and the rung its refusal
        // names, are `existsLoudUnder`'s own cover (`tests/fsProbe.test.ts`).
        expect(r.out).not.toMatch(/supervisor pid|loop\.pid present/);
        expect(r.out).not.toContain("hibernating");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume loop refuses to start over a state root that is present and is not a directory, rather than taking a tick past it",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const sealed = join(repo.dir, "state");
        await writeFile(sealed, "obstruction\n", "utf8");

        const r = await runCli(repo.dir, ["loop", "--max", "1"], {
          ...hermeticEnv(),
          FLUME_DIR: sealed,
        });

        // No run starts, and the refusal names the root. Which arm states it
        // is the verb's own ordering: the dispatcher's awake-flag `mkdir`
        // refuses this root on both hosts (measured) before the stop-flag
        // guard beneath it is reached, so the guard's descent is covered where
        // it lives (`tests/fsProbe.test.ts`) and what this case holds at the
        // verb is that no reading of the flag lets a run begin.
        expect(r.code).not.toBe(0);
        expect(r.out).toContain(sealed);
        expect(r.out).not.toContain("reached --max");
        expect(r.out).not.toMatch(/tick \d+|stop flag present;/);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume status refuses a tip claim whose ancestor under the git common dir is present and is not a directory",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        // The claim nests under `<common dir>/flume`; nothing has staked one
        // here, so this is the directory a claim would be written into.
        const sealed = join(repo.dir, ".git", "flume");
        // Non-vacuity: the verb answers over this bay before the obstruction,
        // so the refusal below is the obstruction's and not something above
        // it. Read here rather than off the refusing run's own stdout: the
        // state is read once into one report, so a refusal inside that read
        // precedes every row (spec/cli.md, *`flume status --json` carries the
        // same facts*).
        const clean = await runCli(repo.dir, ["status"]);
        expect(clean.code).toBe(0);
        expect(clean.out).toContain("hibernating");

        await writeFile(sealed, "obstruction\n", "utf8");

        const r = await runCli(repo.dir, ["status"]);

        expect(r.code).toBe(EX_IOERR);
        expect(r.out).not.toContain("hibernating");
        expect(r.out).toContain("tip claim at");
        expect(r.out).toContain(
          `tip claim is unreadable: ${sealed} is present but is not a directory`,
        );
        // Never the reading that says the tip is nobody's.
        expect(r.out).not.toContain("tip claim present");
        expect(r.out).not.toMatch(/tip claimed by pid/);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

// ---------- the state root's layout, writer against reader ----------

/**
 * The runtime state root's names (`stop`, `loop.pid`, the undeclared-queue
 * default) each have a writer and a reader in *different* modules, so a
 * rename that reaches only one side is a silent bypass rather than a type
 * error. `src/paths.ts` is the single home; these tests are the agreement
 * gate over it (`.claude/rules/engineering.md`, "A seam gate reads what the
 * real writer wrote"): the real writer runs, the real reader decodes what it
 * wrote, and no path in this section is spelled by the test.
 */

/**
 * A chain whose singleton phase hands off to itself — so absent a stop the
 * loop burns to `--max` — and whose agent shells out to the real `flume
 * stop` verb from *inside* the child tick. The flag therefore lands on disk
 * by the production writer, mid-tick, with the state root taken from the
 * env the supervisor canonicalized; nothing here names the file.
 */
function realStopVerbChainSrc(phaseName: string): string {
  return (
    `import { execFileSync } from "node:child_process";\n` +
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: ${JSON.stringify(phaseName)},\n` +
    `    description: "",\n` +
    `    promptPath: "prompts/prompt.md",\n` +
    `    concurrency: "singleton",\n` +
    `    writablePaths: ["**"],\n` +
    `    gates: [],\n` +
    `    handoff: () => [${JSON.stringify(phaseName)}],\n` +
    `  }],\n` +
    `  humanOnly: [],\n` +
    `},\n` +
    `agent: {\n` +
    `  name: "real-stop-verb",\n` +
    `  async invoke() {\n` +
    `    execFileSync(process.execPath, [${JSON.stringify(TSX_CLI)}, ${JSON.stringify(CLI)}, "stop"], {\n` +
    `      stdio: "ignore",\n` +
    `    });\n` +
    `    return { exitCode: 0, stdout: "", stderr: "" };\n` +
    `  },\n` +
    `} });\n`
  );
}

describe("state root layout — `flume stop` writes the flag every reader honors", () => {
  /**
   * `flume wake <phase>` is one of the flag's readers: the flag it stands up
   * is a claim about what runs next, and a standing stop flag is what decides
   * whether any run starts at all (`spec/loop.md`, *Graceful stop — the stop
   * flag*). So the verb reports the flag in the clause it already speaks about
   * the markers it moved, rather than leaving the operator to look
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*).
   */
  it(
    "wake over a standing stop flag names the flag that will refuse the next loop",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const flumeDir = join(repo.dir, ".flume");

        // The real writer, through the verb an operator types — this case
        // plants no file (`.claude/rules/engineering.md`, *A seam gate reads
        // what the real writer wrote*).
        const wrote = await runCliStreams(repo.dir, ["stop"]);
        expect(wrote.code, wrote.stderr).toBe(0);
        // Non-vacuity: the flag this case is about really stands, so the
        // clause below names a file rather than a phrase.
        expect(existsSync(stopFlagPath(flumeDir))).toBe(true);

        const woke = await runCliStreams(repo.dir, ["wake", "probe"]);

        // The wake itself landed: the clause reports what stands beside this
        // verb's move and never refuses it.
        expect(woke.code, woke.stderr).toBe(0);
        expect(new Baton(flumeDir).isAwake("probe")).toBe(true);
        // The whole line, because the clause is the claim: a `toContain` over
        // the verb word alone would pass on a sentence that said nothing
        // about the stop.
        expect(woke.stdout.trim()).toBe(
          `woke probe — stop flag present at ${stopFlagPath(flumeDir)}: ` +
            "the next `loop` refuses to start until it is removed",
        );

        // And what the clause states is what happens: the run the operator
        // just scheduled a phase for is the one the flag refuses, read off
        // the real reader rather than this case's own account of it.
        const refused = await runCli(repo.dir, ["loop", "--max", "1"]);
        expect(refused.code, refused.out).toBe(1);
        expect(refused.out).toContain("stop flag present at");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "wake over a state root with no stop flag says nothing about one",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const flumeDir = join(repo.dir, ".flume");
        // The arm this case is about: no flag stands, which is the state a
        // first run is in. Proven before the verb runs, so the silence below
        // is read against a root that really holds nothing.
        expect(existsSync(stopFlagPath(flumeDir))).toBe(false);

        const woke = await runCliStreams(repo.dir, ["wake", "probe"]);

        expect(woke.code, woke.stderr).toBe(0);
        // The whole line: the clause is a report of what stands, never a
        // fixed suffix, so with nothing standing there is nothing past the
        // verb's own move.
        expect(woke.stdout.trim()).toBe("woke probe");
        expect(new Baton(flumeDir).isAwake("probe")).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "the flag the stop verb wrote refuses the next `flume loop` before any tick",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, stubbedAgentChainSrc());
        new Baton(join(repo.dir, ".flume")).wake("probe");

        // Vacuity control: with no flag, this loop runs its tick and reaches
        // --max. Whatever the refusal below proves, it is not proving that
        // `loop` refuses unconditionally.
        const before = await runCli(repo.dir, ["loop", "--max", "1"]);
        expect(before.out).toMatch(/reached --max 1|hibernating after/);
        expect(before.out).not.toContain("stop flag present");

        // The real writer. The test never names the file it wrote.
        const wrote = await runCli(repo.dir, ["stop"]);
        expect(wrote.code).toBe(0);

        // The real reader — `flume loop`'s pre-tick refusal.
        const after = await runCli(repo.dir, ["loop", "--max", "1"]);
        expect(after.code).toBe(1);
        expect(after.out).toContain("stop flag present at");
        expect(after.out).not.toContain("reached --max");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "the flag the stop verb wrote mid-tick ends the supervisor's run at its next per-iteration check",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, realStopVerbChainSrc("probe"));
        const flumeDir = join(repo.dir, ".flume");
        const baton = new Baton(flumeDir);
        baton.wake("probe");

        // The phase re-wakes itself every tick, so absent the flag this run
        // burns all 4 iterations. The agent runs the real `flume stop` from
        // inside the first child tick; the supervisor's per-iteration check
        // (src/loopSupervisor.ts) is the only thing that can see it.
        const loop = await runCli(repo.dir, ["loop", "--max", "4"]);

        expect(loop.out).toContain("stop flag present");
        expect(loop.out).not.toContain("reached --max");
        // Exactly one child tick ran — the self-handoff would have allowed
        // three more.
        expect(loop.out.match(/tick → probe \(singleton\)/g)).toHaveLength(1);
        // Ended by the flag, not by hibernation: the handoff left the phase
        // awake.
        expect(baton.isAwake("probe")).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * A chain whose agent calls the runtime's own `liveLoopPid`
 * (`src/pidClaim.ts`) —
 * the reader side of the one-supervisor lock — from inside the child tick,
 * and records what it read. The writer is the real `flume loop` that spawned
 * that child: nothing here writes or names a pidfile.
 */
function loopLockReaderChainSrc(phaseName: string, observedPath: string): string {
  const pidClaimSrc = new URL("src/pidClaim.js", CLI_BUILD).href;
  return (
    `import { writeFileSync } from "node:fs";\n` +
    `import { liveLoopPid } from ${JSON.stringify(pidClaimSrc)};\n` +
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: ${JSON.stringify(phaseName)},\n` +
    `    description: "",\n` +
    `    promptPath: "prompts/prompt.md",\n` +
    `    concurrency: "singleton",\n` +
    `    writablePaths: ["**"],\n` +
    `    gates: [],\n` +
    `    handoff: () => [],\n` +
    `  }],\n` +
    `  humanOnly: [],\n` +
    `},\n` +
    `agent: {\n` +
    `  name: "loop-lock-reader",\n` +
    `  async invoke() {\n` +
    `    const observed = await liveLoopPid(process.env.FLUME_DIR ?? "");\n` +
    `    writeFileSync(\n` +
    `      ${JSON.stringify(observedPath)},\n` +
    `      JSON.stringify({ observed, supervisor: process.ppid }),\n` +
    `    );\n` +
    `    return { exitCode: 0, stdout: "", stderr: "" };\n` +
    `  },\n` +
    `} });\n`
  );
}

describe("state root layout — `flume loop` writes the lock `liveLoopPid` reads back", () => {
  it(
    "the pid liveLoopPid reads mid-run is the live supervisor's own",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      const outDir = await mkTempDir("flume-loop-lock-read-");
      try {
        // Outside the state root so the probe's own output can never be
        // mistaken for state the runtime wrote.
        const observedPath = join(outDir, "observed-loop-lock.json");
        await writeRepoConfig(
          repo.dir,
          loopLockReaderChainSrc("probe", observedPath),
        );
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const loop = await runCli(repo.dir, ["loop", "--max", "1"]);
        expect(loop.out).toContain("tick → probe (singleton)");

        // Vacuity: the probe ran at all.
        expect(existsSync(observedPath)).toBe(true);
        const observed = JSON.parse(await readFile(observedPath, "utf8")) as {
          observed: number | null;
          supervisor: number;
        };
        // The reader found a live pid — the lock the supervisor wrote —
        // and it is that supervisor, the child tick's own parent.
        expect(observed.observed).not.toBeNull();
        expect(observed.observed).toBe(observed.supervisor);

        // Released on the normal exit path: a second loop is not refused by
        // a leftover lock.
        const second = await runCli(repo.dir, ["loop", "--max", "0"]);
        expect(second.out).not.toContain("already runs");
      } finally {
        await repo.cleanup();
        await rm(outDir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );
});

describe("state root layout — an undeclared Chain.pendingDir is one file for every consumer", () => {
  it(
    "the queue at the default location is the one `flume check` validates and the one the dispatcher picks from",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      const wtDir = await mkTempDir("flume-queue-default-");
      try {
        // A fanout phase (the sole kind that picks from pending) on a chain
        // that declares no pendingDir. Worktree provisioning is pointed at
        // a plain file so a picked entry fails immediately after selection —
        // this test is about which file was read, not about shipping.
        await writeRepoConfig(repo.dir, supervisorPolicyChainSrc(undefined));
        const collision = join(wtDir, "wt-collision");
        await writeFile(collision, "not a directory\n", "utf8");
        const env = { ...hermeticEnv(), FLUME_WORKTREES_DIR: collision };
        new Baton(join(repo.dir, ".flume")).wake("build");

        // Vacuity control: with no queue on disk, both consumers report
        // absence. Without this, a pair of consumers that both resolved the
        // wrong default would still agree — on nothing.
        const checkAbsent = await runCli(repo.dir, ["check"], env);
        expect(checkAbsent.code).toBe(0);
        expect(checkAbsent.out).toContain("absent — nothing to check");
        const tickAbsent = await runCli(repo.dir, ["tick"], env);
        expect(tickAbsent.out).toContain("nothing pickable");

        // Seeded at the accessor's default and committed (dispatch reads the
        // tip, not the tree).
        await writeStuckEntryPending(repo.dir);

        const check = await runCli(repo.dir, ["check"], env);
        expect(check.code).toBe(0);
        expect(check.out).toContain("valid (1 entries)");

        const tick = await runCli(repo.dir, ["tick"], env);
        expect(tick.out).not.toContain("nothing pickable");
        expect(tick.out).toContain("STUCK-ENTRY");
      } finally {
        await repo.cleanup();
        await rm(wtDir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * CLI-FIXTURE-ANCESTOR-PROOF — the rooting idiom every CLI fixture above now
 * goes through (`mkFixtureRoot`, tests/helpers/fixtureRoot.ts), pinned against
 * the litter it exists to survive: a `.flume` planted in an ancestor the
 * fixture happens to live under, which is what a leaked `/tmp/.flume` is.
 * Each case carries its own control — the same CLI invocation from an
 * unrooted sibling, proving the planted bay is load-bearing rather than a
 * directory nothing ever reads.
 */
describe("CLI fixtures are rooted against an ancestor `.flume` (CLI-FIXTURE-ANCESTOR-PROOF)", () => {
  it("a `.flume` planted above the fixture does not change `flume status`'s verdict", async () => {
    const attic = await mkTempDir("flume-attic-");
    try {
      // The litter: a bay above every fixture created under it, awake on a
      // phase no fixture below ever declares.
      await mkdir(join(attic, ".flume", "awake"), { recursive: true });
      await writeFile(join(attic, ".flume", "awake", "ghostphase"), "", "utf8");

      // Control: an unrooted sibling resolves straight through the litter,
      // so the planted bay below is answering a question that has a wrong
      // answer available.
      const stray = join(attic, "stray");
      await mkdir(stray, { recursive: true });
      const unrooted = await runCli(stray, ["status"]);
      expect(unrooted.code).toBe(0);
      expect(unrooted.out).toContain("awake: ghostphase");

      const dir = await mkFixtureRoot("flume-rooted-status-", attic);
      const rooted = await runCli(dir, ["status"]);
      expect(rooted.code).toBe(0);
      expect(rooted.out).toContain("hibernating");
      expect(rooted.out).not.toContain("ghostphase");
    } finally {
      await rm(attic, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * spec/jobs.md "Runtime ignores" — every state root the runtime writes into
 * takes the runtime-owned `.gitignore` merge at every `loop` start. Without
 * it a fresh adopter (whose repo `.gitignore` was never hand-taught the
 * runtime's layout) commits tick artifacts.
 *
 * Driven through the real CLI with `--max 0`: the merge sits under the tip
 * claim and ahead of the startup sweep, both of which `--max 0` reaches
 * before stopping without spawning a child tick. The expectation reads
 * `RUNTIME_IGNORES` (`src/runtimeIgnores.ts`) rather than respelling the block, so a
 * line added there is asserted here by construction.
 */
describe("flume loop — runtime ignores at the default state root", () => {
  it(
    "a loop start merges the runtime ignores into the default state root's .gitignore",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const ignorePath = join(repo.dir, ".flume", ".gitignore");
        // Nothing has seeded this root, so the file the merge must create
        // genuinely does not exist yet.
        expect(existsSync(ignorePath)).toBe(false);
        // A chain, so the run this case is about is a real one: a `loop`
        // whose chain does not resolve ends mount-dead before it reaches
        // the baton at all.
        await writeRepoConfig(repo.dir, minimalChainSrc());

        const r = await runCli(repo.dir, ["loop", "--max", "0"]);
        expect(r.code).toBe(0);
        expect(r.out).toContain("hibernating after 0 tick(s)");

        // Vacuity pin: an empty RUNTIME_IGNORES would let any content pass.
        expect(RUNTIME_IGNORES.length).toBeGreaterThan(0);
        const content = await readFile(ignorePath, "utf8");
        const lines = content.split("\n");
        for (const entry of RUNTIME_IGNORES) {
          expect(lines).toContain(entry);
        }
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a loop start merges a declared Chain.friction dir into the default state root's .gitignore",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        // Declared with a backslash and a doubled trailing slash: the entry
        // that lands must be the `frictionIgnoreEntry`
        // (`src/runtimeIgnores.ts`)
        // normalization the merge applies, not whatever the chain wrote.
        await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "scratch\\friction//" }));
        const ignorePath = join(repo.dir, ".flume", ".gitignore");

        const r = await runCli(repo.dir, ["loop", "--max", "0"]);
        expect(r.code).toBe(0);
        expect(r.out).toContain("hibernating after 0 tick(s)");

        const lines = (await readFile(ignorePath, "utf8")).split("\n");
        expect(lines).toContain("scratch/friction/");
        // Vacuity pin: the base set still merges alongside it, so a friction
        // entry cannot pass by having replaced the runtime block.
        expect(RUNTIME_IGNORES.length).toBeGreaterThan(0);
        for (const entry of RUNTIME_IGNORES) {
          expect(lines).toContain(entry);
        }
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "leaves a state root that already carries the entries byte-identical, seed lines and order intact",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flumeDir = join(repo.dir, ".flume");
        await mkdir(flumeDir, { recursive: true });
        const ignorePath = join(flumeDir, ".gitignore");
        // Seed-authored line first, then the runtime block in an order the
        // merge did not choose — a re-merge that rewrote the file would
        // reorder or duplicate.
        expect(RUNTIME_IGNORES.length).toBeGreaterThan(0);
        const seeded =
          "sessions/\n" + [...RUNTIME_IGNORES].reverse().join("\n") + "\n";
        await writeFile(ignorePath, seeded, "utf8");
        // A chain, so the run this case is about is a real one: a `loop`
        // whose chain does not resolve ends mount-dead before it reaches
        // the baton at all.
        await writeRepoConfig(repo.dir, minimalChainSrc());

        const r = await runCli(repo.dir, ["loop", "--max", "0"]);
        expect(r.code).toBe(0);

        expect(await readFile(ignorePath, "utf8")).toBe(seeded);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * spec/chain.md, *The package a chain loads through* — the git 2.36 floor the
 * engine's `worktree list --porcelain -z` read sits on, as the two verbs that
 * read it at start report it.
 *
 * Driven through the real CLI over a `git` planted on PATH: the version the
 * warning turns on is one only git itself states, and no host here can be
 * made to ship an old build. The shim answers `--version` and delegates every
 * other invocation to the host's own git, so the run the warning rides is a
 * real one — `--max 0` reaches the floor read, the tip claim and the startup
 * sweep, and stops without spawning a child tick.
 *
 * POSIX only, and the ledger carries the reason: `src/git.ts` spawns `git`
 * through `execFile` with no shell, and win32 refuses a `.cmd` shim from a
 * direct spawn (`spec/cli.md`, *win32 is a supported host*), so the plant the
 * whole block is built on cannot be reached there.
 */
describe("flume loop — the git floor warning", () => {
  /**
   * The host's own git, found the way a spawn would find it — on the PATH
   * this process had before any shim was planted in front of it.
   */
  function hostGit(): string {
    for (const dir of (process.env["PATH"] ?? "").split(delimiter)) {
      if (dir === "") continue;
      const candidate = join(dir, "git");
      if (existsSync(candidate)) return candidate;
    }
    throw new Error("this host has no git on PATH");
  }

  /**
   * A directory holding a `git` that answers `--version` with `line` and
   * hands everything else to the host's git.
   *
   * The delegation is what keeps the case honest: the CLI runs perhaps a
   * dozen git commands during a `--max 0` loop, and a shim that answered any
   * of them itself would be testing the fixture rather than the engine.
   */
  async function plantGit(line: string): Promise<string> {
    const dir = await mkTempDir("flume-git-shim-");
    const shim = join(dir, "git");
    await writeFile(
      shim,
      `#!/bin/sh\n` +
        `if [ "$1" = "--version" ]; then\n` +
        `  printf '%s\\n' ${JSON.stringify(line)}\n` +
        `  exit 0\n` +
        `fi\n` +
        `exec ${JSON.stringify(hostGit())} "$@"\n`,
      { mode: 0o755, encoding: "utf8" },
    );
    return dir;
  }

  /** `hermeticEnv()` with `dir`'s git ahead of the host's. */
  const withGit = (dir: string): NodeJS.ProcessEnv => ({
    ...hermeticEnv(),
    PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}`,
  });

  /** How many times `out` carries the floor warning's own sentence. */
  const warnings = (out: string): number =>
    out.split("is below the git 2.36 floor").length - 1;

  it.skipIf(process.platform === "win32")(
    "flume loop below the git floor warns once naming the version, the floor, and what degrades",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      const shim = await plantGit("git version 2.35.9");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());

        const r = await runCli(
          repo.dir,
          ["loop", "--max", "0"],
          withGit(shim),
        );

        // A warning, not a refusal: the run the operator asked for happened.
        expect(r.code).toBe(0);
        expect(r.out).toContain("hibernating after 0 tick(s)");
        // Once — the read is the run's, never the tick's.
        expect(warnings(r.out)).toBe(1);
        // The version git itself stated, verbatim.
        expect(r.out).toContain("git version 2.35.9");
        // What degrades, and the read it degrades at.
        expect(r.out).toContain("worktree reclamation degrades");
        expect(r.out).toContain("git worktree list --porcelain -z");
      } finally {
        await rm(shim, { recursive: true, force: true });
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a loop under a relocated state root below the git floor warns once and still runs",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      const shim = await plantGit("git version 2.35.9");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const relocated = join(repo.dir, "state");
        await mkdir(relocated, { recursive: true });

        const r = await runCli(repo.dir, ["loop", "--max", "0"], {
          ...withGit(shim),
          FLUME_DIR: relocated,
        });

        expect(r.code).toBe(0);
        expect(r.out).toContain("hibernating after 0 tick(s)");
        expect(warnings(r.out)).toBe(1);
        expect(r.out).toContain("git version 2.35.9");
        // The run really was against the relocated root: nothing landed in
        // the bay.
        expect(existsSync(join(repo.dir, ".flume", "loop.pid"))).toBe(false);
      } finally {
        await rm(shim, { recursive: true, force: true });
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a git at or above the floor warns nothing",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      const atFloor = await plantGit("git version 2.36.0");
      const belowFloor = await plantGit("git version 2.35.9");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());

        const quiet = await runCli(
          repo.dir,
          ["loop", "--max", "0"],
          withGit(atFloor),
        );
        expect(quiet.code).toBe(0);
        expect(quiet.out).toContain("hibernating after 0 tick(s)");
        expect(warnings(quiet.out)).toBe(0);
        expect(quiet.out).not.toContain("2.36.0");

        // The control the silence above means nothing without: the same
        // fixture, one minor lower, does warn — so the quiet run is a git
        // that met the floor rather than a warning nothing could produce
        // (`.claude/rules/engineering.md`, *A green verdict is proven
        // non-vacuous*). The floor's own version is the boundary, and it is
        // on the quiet side of it.
        const loud = await runCli(
          repo.dir,
          ["loop", "--max", "0"],
          withGit(belowFloor),
        );
        expect(loud.code).toBe(0);
        expect(warnings(loud.out)).toBe(1);
      } finally {
        await rm(atFloor, { recursive: true, force: true });
        await rm(belowFloor, { recursive: true, force: true });
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it.skipIf(process.platform === "win32")(
    "a git whose version cannot be read warns that the floor is unconfirmed",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      // A `git` answering `--version` with something no version can be read
      // out of — the arm a wrapper script on PATH reaches.
      const shim = await plantGit("a wrapper, not a version");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());

        const r = await runCli(
          repo.dir,
          ["loop", "--max", "0"],
          withGit(shim),
        );

        expect(r.code).toBe(0);
        expect(r.out).toContain("hibernating after 0 tick(s)");
        // Unconfirmed, never read as met.
        expect(r.out).toContain("git version unread");
        expect(r.out).toContain("a wrapper, not a version");
        expect(r.out).toContain("2.36");
      } finally {
        await rm(shim, { recursive: true, force: true });
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});
