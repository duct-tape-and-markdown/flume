/**
 * CLI end-to-end through the real process: the run log and the status rows: the stamped log, the last run's end, exclusive, the flow and goal rows, and --json.
 *
 * One of four files the CLI suite is split across (`tests/cli.test.ts`,
 * `tests/cliRun.test.ts`, `tests/cliVerbs.test.ts`, `tests/cliStatus.test.ts`),
 * because a file runs its cases in sequence and one file holding them all
 * set the whole suite's wall time.
 */


import { existsSync, readFileSync } from "node:fs";
import {
  mkdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";

import { join } from "node:path";

import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";



// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): stopFlagPath is the chain-facing rule for `<flumeDir>/stop`,
// reachable from the package entry point as well as off the FlumeApi object.
// This import fails tsc if it drops from src/index.ts.

import { Baton } from "../src/Baton.ts";


import {
  EX_DATAERR,
  EX_IOERR,
  EX_MOUNT_DEAD,
} from "../src/exitCodes.ts";



import {
  awakeDir,
  heldDir,
  loopLockPath,
  resolvePendingDir,
  STATE_ROOT_DIRNAME,
  stopFlagPath,
} from "../src/paths.ts";
import { entryFileName } from "../src/PendingSchema.ts";
import { acquireTipClaim, gitCommonDir } from "../src/git.ts";
import {
  parsePidClaim,
  renderPidClaim,
} from "../src/pidClaim.ts";

// The record path rule off the package surface, so the case locates a record
// the way a chain does rather than composing a path of its own.


import {
  writeTickVerdict,
  type TickVerdict,
} from "../src/tickVerdict.ts";
import {
  readRunEnd,
  runEndLine,
  writeRunEnd,
  RUN_DIED_UNRECORDED_LINE,
} from "../src/runEnd.ts";
import type { StatusJson } from "../src/statusJson.ts";
import { deadPid } from "./helpers/deadPid.ts";
import { denyFile } from "./helpers/denial.ts";
import { mkFixtureRoot, mkTempDir } from "./helpers/fixtureRoot.ts";
import { hermeticEnv } from "./helpers/gitEnv.ts";


import {
  minimalChainSrc,
  stubbedAgentChainSrc,
  writeRepoConfig,
} from "./helpers/repoChain.ts";
import { flowLine, flowMeasures } from "../src/queueFlow.ts";
import { makeScratchRepo, type ScratchRepo } from "./helpers/scratchRepo.ts";
import { topLevelCommandNames } from "./helpers/shippedHelp.ts";
import {
  STAMPED_LINE,
  expectStampedDuring,
  narratedLines,
  stampedContent,
} from "./helpers/stampedLine.ts";
import {
  fanoutCheckChainSrc,
  seedQueue,
  writeCapabilityGatedPending,
  writeCheckPending,
} from "./helpers/cliFixtures.ts";
import {
  SPAWN_BUDGET_MS,
  TSX_CLI,
  exec,
  runCli,
  runCliStreams,
  runNodeStreams,
} from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });



/**
 * What the agent below prints, as the operator's pipe reads it back: two rows
 * of the chain's own output, which is the whole of what a tick writes to
 * stdout (`onStdout`, `src/tickAttempt.ts`).
 */
const AGENT_ROWS = ["probe-row-one", "probe-row-two"];

/**
 * A chain whose one singleton phase is served by an agent that prints
 * {@link AGENT_ROWS} through the invocation's own `onStdout` and commits
 * nothing — the tick completes clean, and the bytes on stdout are the
 * chain's, so a case can read that stream for what the run produced rather
 * than for what it narrated.
 */
function printingAgentChainSrc(): string {
  return (
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: "probe",\n` +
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
    `  name: "printing-agent",\n` +
    `  async invoke(inv) {\n` +
    `    inv.onStdout?.(${JSON.stringify(AGENT_ROWS.join("\n") + "\n")});\n` +
    `    return { exitCode: 0, stdout: "", stderr: "" };\n` +
    `  },\n` +
    `} });\n`
  );
}

describe("the run log (spec/cli.md §A log line carries the instant it was written)", () => {
  it(
    "a flume loop run stamps every supervisor line with the instant it was written",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, stubbedAgentChainSrc());
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const before = Date.now();
        const loop = await runCli(repo.dir, ["loop", "--max", "1"]);
        const after = Date.now();
        expect(loop.code).toBe(0);

        const lines = narratedLines(loop.out);
        // Vacuity, and the supervisor's own half of it: the hibernation
        // verdict and the run-wide usage total are decided across ticks, so
        // neither exists inside a tick child to be written there. Their
        // presence is what makes the sweep below a claim about supervisor
        // lines rather than about a stream that happened to be all child.
        // The completion summary leads with the run's yield and carries the
        // spend behind it, so the total is matched where it sits in that line
        // rather than against a prefix it no longer opens.
        const supervisorLines = lines.filter(
          (line) =>
            line.includes("[flume] hibernating after") ||
            (line.includes("[flume]") && line.includes("agent usage:")),
        );
        expect(supervisorLines).toHaveLength(2);

        // Every line, not only those two: the supervisor's stream is what
        // the operator reads, and one unstamped line in it is the one they
        // cannot place.
        expectStampedDuring(lines, before, after);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a flume tick child stamps the lines it writes to the operator",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, stubbedAgentChainSrc());
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const before = Date.now();
        // A real supervisor spawning a real child, rather than a bare tick
        // standing in for one: the child inherits these streams, so this is
        // the stream the operator actually reads a supervised tick off.
        const loop = await runCli(repo.dir, ["loop", "--max", "1"]);
        const after = Date.now();
        expect(loop.code).toBe(0);

        // The child's own lines. The dispatch line is written by
        // `Dispatcher.tick` and the outcome summary by `tickVerb`
        // (`src/cliTick.ts`); a supervisor process runs neither — past its
        // startup sweep it constructs no tick of its own, and it never holds
        // a `TickOutcome`.
        const childLines = narratedLines(loop.out).filter(
          (line) =>
            line.includes("[flume] tick → probe (singleton)") ||
            line.includes("probe no commit (clean-exit) → hibernate"),
        );
        expect(childLines).toHaveLength(2);

        expectStampedDuring(childLines, before, after);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume loop refused at state-root resolution stamps the refusal with the instant it was written",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      const elsewhere = await mkFixtureRoot("flume-cli-other-checkout-");
      try {
        await writeRepoConfig(repo.dir, stubbedAgentChainSrc());
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const before = Date.now();
        // An inherited provenance stamp naming another checkout: resolution
        // refuses it ahead of the write-back, so this run publishes no root,
        // spawns no tick, and writes nothing else — the refusal is the whole
        // output, which is why an unstamped one leaves the operator a `loop`
        // they cannot place against any other artifact of the run.
        const refused = await runCli(repo.dir, ["loop", "--max", "1"], {
          ...hermeticEnv(),
          FLUME_DIR_RESOLVED_FOR: elsewhere,
        });
        const after = Date.now();
        expect(refused.code, refused.out).toBe(2);

        const lines = narratedLines(refused.out);
        // Vacuity, and that the stamped line is *this* refusal rather than
        // some other line of a run that got further: the one line the run
        // wrote is resolution's sentence, and the stamp sits ahead of the
        // text it always carried.
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(
          `an inherited FLUME_DIR_RESOLVED_FOR stamp names repo ${elsewhere}`,
        );
        expect(lines[0]).toContain("refusing to write there");
        expectStampedDuring(lines, before, after);
      } finally {
        await rm(elsewhere, { recursive: true, force: true });
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume tick refused at bay discovery stamps the refusal with the instant it was written",
    async () => {
      // The earliest refusal in the file — ahead of the verb branch, so this
      // process never learns which verb it is running, and ahead of any
      // logger a verb builds for itself.
      const bay = await mkFixtureRoot("flume-cli-bay-stamp-");
      try {
        // The planted bay replaced by a self-referential link: ELOOP at the
        // first stat discovery makes, which no chain load or baton read is
        // reached past.
        const bayPath = join(bay, STATE_ROOT_DIRNAME);
        await rm(bayPath, { recursive: true, force: true });
        await symlink(STATE_ROOT_DIRNAME, bayPath);

        const before = Date.now();
        const refused = await runCli(bay, ["tick"]);
        const after = Date.now();
        expect(refused.code, refused.out).toBe(EX_IOERR);

        const lines = narratedLines(refused.out);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(
          `bay discovery from ${bay} failed to stat an ancestor bay`,
        );
        expectStampedDuring(lines, before, after);
      } finally {
        await rm(bay, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  /**
   * One refusal a verb can take under its own name, past the dispatch that
   * chose it — the sites `src/cli.ts`'s pre-dispatch refusals never reach.
   */
  interface VerbRefusal {
    /** The command the top-level listing advertises, which this row covers. */
    readonly verb: string;
    /** The words behind `flume`, whole. */
    readonly args: string[];
    /**
     * A phrase of the refusal this row is about, so a run that refused
     * somewhere else fails here rather than passing on a stamped line about
     * something the row never drove.
     */
    readonly says: string;
    /**
     * Arm the refusal where argv alone cannot reach it, answering its own
     * undo — the fixture is shared, so a denial left standing would refuse
     * every row behind it.
     */
    readonly arm?: (flumeDir: string) => Promise<() => Promise<void>>;
  }

  /**
   * Every verb the top-level listing advertises, refusing under its own name,
   * plus the two refusals dispatch itself owns. Argv wherever argv reaches
   * the arm; `status` takes no usage refusal at all — it is specced to ignore
   * extras — so its row is driven through the one class it does exit non-zero
   * on, a file it must read that is present and will not.
   */
  const VERB_REFUSALS: readonly VerbRefusal[] = [
    { verb: "wake", args: ["wake"], says: "usage: flume wake <phase>" },
    { verb: "sleep", args: ["sleep"], says: "usage: flume sleep <phase>" },
    { verb: "hold", args: ["hold"], says: "usage: flume hold <phase>" },
    { verb: "stop", args: ["stop", "extra"], says: "usage: flume stop" },
    {
      verb: "log",
      args: ["log", "-n", "not-a-number"],
      says: "usage: flume log",
    },
    { verb: "check", args: ["check", "extra"], says: "usage: flume check" },
    {
      verb: "friction",
      args: ["friction", "one", "two"],
      says: "usage: flume friction",
    },
    {
      verb: "render",
      args: ["render"],
      says: "usage: flume render <phase>",
    },
    { verb: "tick", args: ["tick", "stray"], says: "usage: flume tick" },
    {
      verb: "loop",
      args: ["loop", "--max", "not-a-number"],
      says: "usage: flume loop",
    },
    {
      verb: "exclusive",
      args: ["exclusive", "no-separator"],
      says: "usage: flume exclusive",
    },
    {
      verb: "status",
      args: ["status"],
      says: "loop lock at",
      arm: async (flumeDir) => {
        // Denied at the read path itself (`tests/helpers/denial.ts`): the
        // existence probe still finds the entry and the claim read fails, so
        // the verb takes the refusal rather than printing "no supervisor".
        const lock = loopLockPath(flumeDir);
        denyFile(lock);
        return async () => {
          await rm(lock, { recursive: true, force: true });
        };
      },
    },
    // The chain-declared refusal past argv, so the row set is not usage
    // alone: `wake` validates the name against a chain that loaded.
    {
      verb: "wake",
      args: ["wake", "no-such-phase"],
      says: "is not a phase this chain declares",
    },
    // Dispatch's own two, which no verb owns: a word the CLI holds no verb
    // for, and a name the help table holds no page for.
    {
      verb: "tick",
      args: ["no-such-verb"],
      says: "unknown command: no-such-verb",
    },
    {
      verb: "tick",
      args: ["help", "no-such-verb"],
      says: "no help page for: no-such-verb",
    },
  ];

  it(
    "every CLI verb's refusal opens with the instant it was written",
    async () => {
      // Non-vacuity, and the claim the title makes: the set of verbs driven
      // is read off the listing the CLI really prints
      // (`topLevelCommandNames`, `tests/helpers/shippedHelp.ts`), so a verb
      // added later reds here rather than being silently out of the sweep
      // (`.claude/rules/engineering.md`, *A green verdict is proven
      // non-vacuous*).
      const covered = [...new Set(VERB_REFUSALS.map((row) => row.verb))].sort();
      expect(covered).toEqual([...topLevelCommandNames()].sort());

      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
        const flumeDir = join(repo.dir, ".flume");

        for (const row of VERB_REFUSALS) {
          const undo = await row.arm?.(flumeDir);
          const before = Date.now();
          const refused = await runCliStreams(repo.dir, row.args);
          const after = Date.now();
          await undo?.();

          const where = `flume ${row.args.join(" ")}`;
          expect(refused.code, `${where}: ${refused.stderr}`).not.toBe(0);
          const lines = narratedLines(refused.stderr);
          // The row drove the arm it names, and the arm wrote something:
          // a stamped sweep over an empty stream is green over nothing.
          expect(lines.length, `${where} wrote no refusal`).toBeGreaterThan(0);
          expect(refused.stderr, where).toContain(row.says);
          expectStampedDuring(lines, before, after);
        }
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a chain that fails to load is reported to the operator with the instant it was written",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        // A chain that throws as it loads — the failure both shared loads
        // report (`src/cliChainLoad.ts`), reached by the verb that refuses on
        // it and by the verb that proceeds over it, so neither leg's report
        // can drift out of the stamp while the other keeps it.
        await writeRepoConfig(repo.dir, 'throw new Error("chain will not load");\n');

        const before = Date.now();
        const refusing = await runCliStreams(repo.dir, ["check"]);
        const observing = await runCliStreams(repo.dir, ["status"]);
        const after = Date.now();

        expect(refusing.code, refusing.stderr).toBe(EX_MOUNT_DEAD);
        expect(refusing.stderr).toContain("check: chain failed to load:");
        expect(refusing.stderr).toContain("chain will not load");

        // Best-effort, so the verb still exits 0 — and still says so, twice:
        // the failure and what proceeding over it cost.
        expect(observing.code, observing.stderr).toBe(0);
        expect(observing.stderr).toContain("status: chain failed to load:");
        expect(observing.stderr).toContain("proceeding over engine defaults");

        for (const run of [refusing, observing]) {
          const lines = narratedLines(run.stderr);
          expect(lines.length).toBeGreaterThan(0);
          expectStampedDuring(lines, before, after);
        }
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  /**
   * `flume check`'s two reports are a headline over indented detail rows, and
   * every one of those lines goes through `operatorLog` (`src/cliLog.ts`), so
   * every one of them opens with its instant. The rows are what makes this
   * worth its own case: a reader that took a line's own indentation for a
   * missing stamp would read the whole body of both reports as unstamped and
   * still pass the sweep above, whose refusals are all one line
   * (`.claude/rules/engineering.md`, *A green verdict is proven
   * non-vacuous*). Each case reads the report **whole** — the line count is
   * asserted against the rows it found, so a row this reader skipped is a
   * red rather than a narrower green.
   */
  async function expectStampedReport(
    repoDir: string,
    headline: string,
  ): Promise<void> {
    const before = Date.now();
    const run = await runCliStreams(repoDir, ["check"]);
    const after = Date.now();

    expect(run.code, run.stderr).toBe(EX_DATAERR);
    const lines = narratedLines(run.stderr);
    const rows = lines.filter((line) => stampedContent(line)?.startsWith("  ["));
    // Vacuity: the queue really did produce a multi-row report, and the
    // headline plus those rows is the whole of what reached stderr — no line
    // of the report escaped the sweep below by not looking like a row.
    expect(rows.length, run.stderr).toBeGreaterThan(1);
    expect(lines.length, run.stderr).toBe(rows.length + 1);
    expect(stampedContent(lines[0]!), run.stderr).toContain(headline);
    expectStampedDuring(lines, before, after);
  }

  it(
    "flume check's schema-violation detail rows open with the instant they were written",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, fanoutCheckChainSrc(["src/**"]));
        // Two entries, so the report is a headline over more than one row.
        await writeCheckPending(repo.dir, [
          {
            tag: "BAD-GATE",
            gate: { kind: "bogus" },
            dependsOnForks: [],
            files: { new: [], edit: [], retire: [] },
          },
          {
            tag: "NO-FILES",
            gate: { kind: "open" },
            dependsOnForks: [],
          },
        ]);

        await expectStampedReport(repo.dir, "schema violation(s)");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume check's fence-violation detail rows open with the instant they were written",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, fanoutCheckChainSrc(["src/**"]));
        // Two entries past the schema, each declaring a path the consumer
        // phase's fence excludes — the verb's other report, one row apiece.
        await writeCheckPending(repo.dir, [
          {
            tag: "OUTSIDE-ONE",
            gate: { kind: "open" },
            dependsOnForks: [],
            files: {
              new: [],
              edit: [{ path: "docs/one.md", description: "outside" }],
              retire: [],
            },
          },
          {
            tag: "OUTSIDE-TWO",
            gate: { kind: "open" },
            dependsOnForks: [],
            files: {
              new: [{ path: "docs/two.md", description: "outside" }],
              edit: [],
              retire: [],
            },
          },
        ]);

        await expectStampedReport(
          repo.dir,
          "declare files outside the consumer phase's fence",
        );
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a verb's own listing carries no stamp",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(
          repo.dir,
          stubbedAgentChainSrc({ friction: "friction" }),
        );
        const flumeDir = join(repo.dir, ".flume");
        await mkdir(join(flumeDir, "friction"), { recursive: true });
        await writeFile(join(flumeDir, "friction", "note.md"), "a note\n", "utf8");

        // One tick, so the history verb has a record to print: a listing pin
        // over an empty listing is the vacuous green this claim is about.
        new Baton(flumeDir).wake("probe");
        const ticked = await runCli(repo.dir, ["tick"]);
        expect(ticked.code, ticked.out).toBe(0);

        // Every verb whose stdout an operator — or a watch loop, or a `jq` —
        // reads as data rather than as narration.
        const listings = [
          ["status"],
          ["log", "--json"],
          ["log"],
          ["friction"],
          ["friction", "note.md"],
          ["wake", "probe"],
          ["sleep", "probe"],
          ["stop"],
        ];
        for (const args of listings) {
          const run = await runCliStreams(repo.dir, args);
          const where = `flume ${args.join(" ")}`;
          expect(run.code, `${where}: ${run.stderr}`).toBe(0);
          const lines = narratedLines(run.stdout);
          expect(lines.length, `${where} printed nothing`).toBeGreaterThan(0);
          for (const line of lines) {
            expect(
              STAMPED_LINE.test(line),
              `${where} stamped a line of its listing: ${line}`,
            ).toBe(false);
          }
        }
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a verb's own listing reaches stdout while the narration of the same run does not",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, printingAgentChainSrc());
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const before = Date.now();
        const tick = await runCliStreams(repo.dir, ["tick"]);
        const after = Date.now();
        expect(tick.code, tick.stderr).toBe(0);

        // Stdout, whole: a tick's own output is what the chain's agent
        // printed, forwarded byte for byte (`src/tickAttempt.ts`), and the
        // rows are read as a set rather than searched for, so a narration
        // line that landed beside them reds here. Vacuity rides the same
        // assertion — an agent that printed nothing would compare an empty
        // stream against the rows it was told to write.
        expect(narratedLines(tick.stdout), tick.stdout).toEqual(AGENT_ROWS);

        // The narration of that same run, on stderr and stamped — both the
        // engine's dispatch line, written through the logger this verb hands
        // it, and the verb's own summary of what the tick came back with
        // (`src/cliTick.ts`). Each is an `info` line, and each used to arrive
        // interleaved with the rows above.
        const narratedOn = (opening: string): string[] =>
          narratedLines(tick.stderr).filter((line) =>
            (stampedContent(line) ?? line).startsWith(opening),
          );
        for (const opening of [
          "[flume] tick \u2192 probe (singleton)",
          "probe no commit",
        ]) {
          const found = narratedOn(opening);
          expect(found, `${opening}: ${tick.stderr}`).toHaveLength(1);
          expectStampedDuring(found, before, after);
        }
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * AN-UNREADABLE-PROMPT-IS-A-MOUNT-DEAD-TICK — a phase whose declared
 * `promptPath` names nothing on disk. The load is the tick's own, made beside
 * the chain load and before any worktree is provisioned, and it used to throw
 * a raw `ENOENT` out of `Dispatcher.tick()`: `flume tick` printed a stack and
 * exited 1, and `flume loop` read that 1 as an ordinary harness error and
 * spent its remaining children on an input that resolves the same way every
 * time — where `flume render` already called the same chain mount-dead
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * All three cases drive the real verbs over **one** chain, so the two exit
 * codes and the run-level halt are read off the same declaration rather than
 * three fixtures that could disagree about what is broken.
 */
interface AbsentPromptRepo extends ScratchRepo {
  flumeDir: string;
  /** Where the chain's declared `promptPath` resolves — nothing is there. */
  absent: string;
}

/**
 * A repo whose one singleton phase declares an absent prompt under the config
 * dir's own prompts directory. That dir is otherwise whole —
 * `writeRepoConfig` materializes it with a real prompt file beside the absent
 * one — so what the verbs below refuse is the declared address and not a bay
 * that failed to come up.
 */
async function makeAbsentPromptRepo(): Promise<AbsentPromptRepo> {
  const repo = await makeScratchRepo("flume-absent-prompt-", "main");
  const flumeDir = await writeRepoConfig(
    repo.dir,
    minimalChainSrc({ promptPath: "prompts/absent.md" }),
  );
  const absent = join(flumeDir, "prompts", "absent.md");
  // Vacuity guard: the declared address is empty and its sibling is not, so a
  // refusal below is the address's own rather than an unmaterialized fixture.
  expect(existsSync(absent)).toBe(false);
  expect(existsSync(join(flumeDir, "prompts", "prompt.md"))).toBe(true);
  return { ...repo, flumeDir, absent };
}

it(
  "flume tick over a phase whose declared prompt file is absent exits mount-dead naming the path",
  async () => {
    const repo = await makeAbsentPromptRepo();
    try {
      const r = await runCli(repo.dir, ["tick", "--phase", "probe"]);
      expect(r.code, r.out).toBe(EX_MOUNT_DEAD);
      // Both paths the engine holds, reported rather than left to an errno:
      // where the address resolved, and the address as the chain declared it.
      expect(r.out).toContain(repo.absent);
      expect(r.out).toContain("(promptPath: prompts/absent.md)");
      // And it is the selected phase's refusal, named as such.
      expect(r.out).toContain("probe: declared prompt file could not be read");
    } finally {
      await repo.cleanup();
    }
  },
  SPAWN_BUDGET_MS,
);

it(
  "flume loop halts on a phase whose declared prompt file is absent rather than spending its remaining ticks",
  async () => {
    const repo = await makeAbsentPromptRepo();
    try {
      const baton = new Baton(repo.flumeDir);
      baton.wake("probe");

      const r = await runCli(repo.dir, ["loop", "--max", "3"]);
      expect(r.code, r.out).toBe(EX_MOUNT_DEAD);
      // One child spent, not three: the dispatcher logs this line once per
      // tick that hit the wall, and the run had budget for two more. Counted
      // on the engine-prefixed form, since the verb prints the same refusal a
      // second time as the outcome's summary.
      expect(
        r.out.match(/\[flume\] probe: declared prompt file could not be read/g),
        r.out,
      ).toHaveLength(1);
      expect(r.out).toContain("aborting after 1 tick(s)");
      // The flag still stands — nothing this run did was work, so the phase
      // still owes it, which is also why an unhalted run would have burned
      // every remaining child on the same wall.
      expect(baton.isAwake("probe")).toBe(true);
    } finally {
      await repo.cleanup();
    }
  },
  SPAWN_BUDGET_MS,
);

it(
  "flume render over a phase whose declared prompt file is absent exits mount-dead",
  async () => {
    const repo = await makeAbsentPromptRepo();
    try {
      const r = await runCli(repo.dir, ["render", "probe"]);
      expect(r.code, r.out).toBe(EX_MOUNT_DEAD);
      expect(r.out).toContain(repo.absent);
    } finally {
      await repo.cleanup();
    }
  },
  SPAWN_BUDGET_MS,
);

/**
 * spec/cli.md "`flume status` owes exactly this", line 3, and spec/loop.md
 * "Crash equals stop", *A run records how it ended*.
 *
 * Both arms drive a **real** `flume loop` to a real end first, so the record
 * status reads is the supervisor's own statement rather than a file this suite
 * authored in the writer's vocabulary (`.claude/rules/engineering.md`, *A seam
 * gate reads what the real writer wrote*). The line is then compared against
 * `runEndLine` over the record on disk — the one renderer both sides share, so
 * neither the reason nor the instant is respelled here.
 */
describe("flume status — the last run's end", () => {
  /**
   * The last-run-end rows of a listing, read as whole lines. A negative over
   * the whole output would turn on whatever else the listing quotes — a temp
   * path carrying this fixture's own words — rather than on the row the case is
   * about (`.claude/rules/posture-sweep.md`, *Standing lenses*).
   */
  const runEndRows = (out: string): string =>
    out
      .split("\n")
      .filter((line) => line.startsWith("last run end:"))
      .join("\n");

  /** A repo whose chain loads, with one real `flume loop` already ended in it. */
  const repoWithEndedRun = async (): Promise<ScratchRepo> => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc());
      const loop = await runCli(repo.dir, ["loop", "--max", "0"]);
      // The end this record is about: an empty baton, so the run hibernated
      // rather than spending a child or hitting a wall.
      expect(loop.code, loop.out).toBe(0);
      expect(loop.out).toContain("hibernating after 0 tick(s)");
      return repo;
    } catch (err) {
      await repo.cleanup();
      throw err;
    }
  };

  it(
    "flume status reports the reason and time run-end.json records",
    async () => {
      const before = Date.now();
      const repo = await repoWithEndedRun();
      try {
        const flumeDir = join(repo.dir, ".flume");
        const read = readRunEnd(flumeDir);
        expect(read.kind).toBe("read");
        if (read.kind !== "read") throw new Error("unreachable: asserted above");
        // What the run wrote: the reason it ended under, stamped inside this
        // case's own window — so the instant the line carries is the run's and
        // not a default or an epoch.
        expect(read.record.reason).toBe("hibernation");
        const at = Date.parse(read.record.at);
        expect(at).toBeGreaterThanOrEqual(before - 1_000);
        expect(at).toBeLessThanOrEqual(Date.now() + 1_000);

        const status = await runCli(repo.dir, ["status"]);

        expect(status.code, status.out).toBe(0);
        // The record, through the renderer both sides read it with.
        expect(runEndRows(status.out)).toBe(runEndLine(read.record));
        // Nothing stands at loop.pid, so this run's end is the answer rather
        // than a death the lock would have reported.
        expect(status.out).not.toContain(RUN_DIED_UNRECORDED_LINE);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume status says the current run died without recording an end beside a stale loop.pid",
    async () => {
      const repo = await repoWithEndedRun();
      try {
        const flumeDir = join(repo.dir, ".flume");
        // Non-vacuity: a record *is* there, written by the run above — which is
        // what makes the line below a refusal to report it as this run's end
        // rather than silence over an empty state root.
        const read = readRunEnd(flumeDir);
        expect(read.kind).toBe("read");
        if (read.kind !== "read") throw new Error("unreachable: asserted above");
        // A later run that died on a signal no handler runs on: its lock is
        // still there, naming a pid that is gone, and it recorded nothing. The
        // claim is the real writer's own rendering (`renderPidClaim`,
        // `src/pidClaim.ts`), never a spelling by this suite's hand.
        await writeFile(
          loopLockPath(flumeDir),
          renderPidClaim(deadPid(), new Date()),
          "utf8",
        );

        const status = await runCli(repo.dir, ["status"]);

        expect(status.code, status.out).toBe(0);
        expect(status.out).toContain("loop.pid present, process dead — stale");
        // One row, and it is the death — the earlier run's record is not
        // reported as the end of the run that left this lock.
        expect(runEndRows(status.out)).toBe(RUN_DIED_UNRECORDED_LINE);
        expect(runEndRows(status.out)).not.toContain(read.record.reason);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * The win32 half of the hangup pair (spec/loop.md, *Crash equals stop*):
 * `SIGBREAK` is a signal only Windows has — no other host's node names it among
 * the signals it knows, so no other host can deliver one and a case for it
 * there would prove nothing about the row. The windows lane is the proof.
 *
 * Driven through the real `installSignalledTeardown` in a child of its own, and
 * driven **twice**: once on `SIGTERM`, once on `SIGBREAK`, with the two traces
 * compared. That comparison is the claim — "the same teardown" is only worth
 * asserting against the row already known to work, and a second sequence that
 * merely resembles it would differ somewhere in the trace.
 */
describe("the signalled teardown — SIGBREAK, the win32 hangup", () => {
  /**
   * A child that installs the real teardown, hands it a settling piece of work,
   * and emits the signal argv names — the delivery path node itself takes to a
   * signal listener.
   *
   * The trace goes to a file rather than stdout: the teardown ends with
   * `process.exit`, which may truncate a pipe that has not drained, and a lost
   * line would read as a step the teardown skipped.
   */
  const teardownScript = (trace: string): string =>
    `import { appendFileSync } from "node:fs";\n` +
    `import { installSignalledTeardown } from ${JSON.stringify(
      fileURLToPath(new URL("../src/cliTeardown.ts", import.meta.url)),
    )};\n` +
    `import { signalOfStop } from ${JSON.stringify(
      fileURLToPath(new URL("../src/runEnd.ts", import.meta.url)),
    )};\n` +
    `const note = (line) => appendFileSync(${JSON.stringify(trace)}, line + "\\n");\n` +
    `const abort = new AbortController();\n` +
    `let drained = false;\n` +
    `const inFlight = new Promise((resolve) => {\n` +
    `  setTimeout(() => { drained = true; resolve(undefined); }, 25);\n` +
    `});\n` +
    `let dropped = false;\n` +
    `installSignalledTeardown({\n` +
    `  abort,\n` +
    `  waitingOn: "the in-flight work",\n` +
    `  inFlight: () => inFlight,\n` +
    `  killGraceMs: () => 1234,\n` +
    `  release: () => {\n` +
    `    if (dropped) return;\n` +
    `    dropped = true;\n` +
    `    note("released: drained=" + drained + " signal=" + signalOfStop(abort.signal));\n` +
    `  },\n` +
    `  log: { info: note, warn: note, error: note },\n` +
    `});\n` +
    `process.emit(process.argv[2]);\n`;

  it.runIf(process.platform === "win32")(
    "a SIGBREAK ends the run through the same teardown as SIGTERM",
    async () => {
      const dir = await mkTempDir("flume-teardown-sigbreak-");
      try {
        const run = async (
          signal: string,
        ): Promise<{ code: number; trace: string }> => {
          const trace = join(dir, `${signal}.log`);
          const script = join(dir, `${signal}.ts`);
          await writeFile(script, teardownScript(trace), "utf8");
          const { code } = await runNodeStreams(dir, [TSX_CLI, script, signal]);
          return { code, trace: readFileSync(trace, "utf8") };
        };

        const term = await run("SIGTERM");
        const brk = await run("SIGBREAK");

        // The teardown ran on the SIGBREAK: it announced the wait, drained the
        // work before releasing, named the signal to that work, and exited on
        // the signal's own code (128 + SIGBREAK's 21).
        expect(brk.trace).toContain(
          "signalled; waiting for the in-flight work to exit",
        );
        expect(brk.trace).toContain("released: drained=true signal=SIGBREAK");
        expect(brk.code).toBe(149);

        // ...and it is the SIGTERM sequence, not a second one: the two traces
        // differ by the signal's name alone. Non-vacuity rides this — a trace
        // that never reached the teardown would be empty on both sides and
        // equal.
        expect(term.code).toBe(143);
        expect(term.trace).toContain("released: drained=true signal=SIGTERM");
        expect(brk.trace.split("SIGBREAK").join("SIGTERM")).toBe(term.trace);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * `flume exclusive` — the operator's own command run with the ship lock held
 * (spec/cli.md, *Subcommand surface*).
 *
 * The verb is the one declared exception to "the locks are engine-created,
 * engine-consumed and engine-released" (spec/loop.md, *The ship lock and the
 * worktree lock — sibling ticks take turns at git*), so what it owes is read
 * off the lock file rather than off the verb's own report: the command is
 * handed the lock's path and writes back what stood there *while it ran*,
 * which is the only moment the claim is about. A case asserting the file
 * afterwards alone would pass over a verb that took no lock at all, and one
 * asserting it beforehand would pass over a verb that released too early.
 *
 * The wait behind a live holder is the fourth claim and lives beside the
 * guard it belongs to (`tests/waitLock.test.ts`), where the holder can be
 * planted and cleared around a running acquirer.
 */
describe("flume exclusive — the operator's command under the ship lock", () => {
  let scratch: ScratchRepo | undefined;

  afterEach(async () => {
    await scratch?.cleanup();
    scratch = undefined;
  });

  /**
   * What the command the cases run writes back: the bytes standing at the
   * lock file while it ran, and its own parent pid — the flume process that
   * spawned it, which is the process a held lock must name.
   */
  interface Observed {
    readonly claim: string;
    readonly ppid: number;
  }

  /** The node program that records {@link Observed} — argv: lock, out. */
  const PROBE =
    "const fs=require('node:fs');" +
    "fs.writeFileSync(process.argv[2],JSON.stringify({" +
    "claim:fs.existsSync(process.argv[1])?fs.readFileSync(process.argv[1],'utf8'):''," +
    "ppid:process.ppid}))";

  /**
   * Run the probe under the verb in a fresh repository, answering what it saw
   * beside the lock path and the verb's own exit.
   */
  const runProbe = async (
    name: string,
  ): Promise<{
    code: number;
    out: string;
    lockPath: string;
    observed: Observed;
  }> => {
    scratch = await makeScratchRepo(name, "main");
    const repo = scratch.dir;
    const lockPath = join(await gitCommonDir(repo), "flume", "ship.lock");
    const seen = join(repo, "observed.json");
    const { code, out } = await runCli(repo, [
      "exclusive",
      "--",
      process.execPath,
      "-e",
      PROBE,
      lockPath,
      seen,
    ]);
    expect(code, out).toBe(0);
    return {
      code,
      out,
      lockPath,
      observed: JSON.parse(readFileSync(seen, "utf8")) as Observed,
    };
  };

  it("flume exclusive runs the command with the ship lock held", async () => {
    const { observed, lockPath } = await runProbe("flume-exclusive-held-");

    // The command ran at all — the file it wrote is the witness, and every
    // read below would hold over a verb that spawned nothing if the parse
    // above had not already had to succeed.
    expect(observed.ppid).toBeGreaterThan(0);

    // And it ran with the lock held: the claim standing at the lock file
    // while the command was running names the flume process that spawned it,
    // which is what "held" means here. An empty `claim` is a verb that ran
    // the command over no lock at all.
    const claim = parsePidClaim(observed.claim);
    expect(
      claim,
      `nothing readable stood at ${lockPath} while the command ran`,
    ).not.toBeNull();
    expect(
      claim!.pid,
      "the ship lock named a process other than the one running the command",
    ).toBe(observed.ppid);
  });

  it("flume exclusive releases the ship lock after the command ends", async () => {
    const { observed, lockPath } = await runProbe("flume-exclusive-released-");

    // Non-vacuity first: the absence below is only a release if the file was
    // there to release. The command read it while it ran.
    expect(
      parsePidClaim(observed.claim)?.pid,
      "there was no lock to release",
    ).toBe(observed.ppid);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("flume exclusive exits with the command's exit code", async () => {
    scratch = await makeScratchRepo("flume-exclusive-code-", "main");
    const repo = scratch.dir;
    const ran = async (code: number): Promise<number> => {
      const run = await runCli(repo, [
        "exclusive",
        "--",
        process.execPath,
        "-e",
        `process.exit(Number(process.argv[1]))`,
        String(code),
      ]);
      return run.code;
    };

    // Two codes, so neither a verb hardcoding success nor one reporting any
    // failure as its own passes: the exit is the command's whichever it was.
    expect(await ran(37)).toBe(37);
    expect(await ran(0)).toBe(0);
  });

  it("flume exclusive without a -- separator exits 2", async () => {
    scratch = await makeScratchRepo("flume-exclusive-no-sep-", "main");
    const { code, out } = await runCli(scratch.dir, [
      "exclusive",
      process.execPath,
      "-e",
      "",
    ]);
    // The usage line, not merely the code: an argv this surface holds no verb
    // for exits 2 as well, and a 2 read alone would pass over a CLI that had
    // never heard of the verb.
    expect(out).toContain("usage: flume exclusive -- <command> [args...]");
    expect(code, out).toBe(2);
    // And nothing ran: the separator is the whole grammar, so a word ahead of
    // it is refused rather than read as the command.
    expect(out).not.toContain("flume] exclusive:");
  });

  it("flume exclusive with no command after -- exits 2", async () => {
    scratch = await makeScratchRepo("flume-exclusive-empty-", "main");
    const { code, out } = await runCli(scratch.dir, ["exclusive", "--"]);
    expect(out).toContain("usage: flume exclusive -- <command> [args...]");
    expect(code, out).toBe(2);
  });
});

/**
 * spec/cli.md "`flume status` owes exactly this", line 10 — the flow row: the
 * median time from filing to shipping, the longest a ready `work` entry is
 * waiting right now, and failed merges per shipped entry.
 *
 * Driven through the real verb over a real repository, because two of the
 * three figures are git's answer about this fixture's own history: the filing
 * times come off `git log`'s add commits, so a hand-built map of times would
 * be this file's copy of the read the figures exist to fold
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). The verdict side is written through `writeTickVerdict` for the same
 * reason — the log the verb reads is the one the engine writes.
 */
describe('flume status — the flow row (spec/cli.md "flume status owes exactly this", line 10)', () => {
  /**
   * The instant this fixture's filings are dated from, and the instant its
   * ships are dated against. Fixed rather than relative to now: the
   * filing-to-ship spans are differences between two instants the case owns,
   * so the median is exact and no spawn's wall clock reaches it.
   */
  const FILED_AT_MS = Date.parse("2026-01-01T00:00:00Z");
  const HOUR_MS = 3_600_000;

  /** One tick's verdict: what it shipped, when, and the merge fates it recorded. */
  function verdict(opts: {
    shippedTags: string[];
    atMs: number;
    mergeOutcomes?: TickVerdict["mergeOutcomes"];
  }): TickVerdict {
    return {
      phaseName: "build",
      tags: opts.shippedTags,
      committed: true,
      gateResults: [],
      shippedTags: opts.shippedTags,
      mergeOutcomes: opts.mergeOutcomes ?? [],
      invocations: [],
      timings: [],
      summary: `build: shipped ${opts.shippedTags.join(", ")}`,
      headSha: "0".repeat(40),
      at: new Date(opts.atMs).toISOString(),
    };
  }

  /** A `work` entry the queue reader and the gate switch both accept. */
  const entry = (tag: string): unknown => ({
    tag,
    gate: { kind: "open" },
    dependsOnForks: [],
    files: {
      new: [],
      edit: [{ path: `src/${tag}.ts`, description: tag }],
      retire: [],
    },
  });

  /**
   * File `tags` into the default queue as one commit dated `atMs` — the
   * filing the figures measure from is an **add** under the entry's own
   * filename (`readFilingTimes`, `src/filingOrder.ts`), so the fixture files
   * through git rather than writing the queue and leaving it uncommitted.
   */
  async function fileEntries(
    dir: string,
    tags: string[],
    atMs: number,
  ): Promise<void> {
    const flumeDir = join(dir, ".flume");
    await seedQueue(resolvePendingDir(flumeDir), tags.map(entry));
    const at = new Date(atMs).toISOString();
    await exec("git", ["add", "-A"], { cwd: dir });
    await exec("git", ["commit", "-q", "-m", `file ${tags.join(", ")}`], {
      cwd: dir,
      env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at },
    });
  }

  /** Retire `tags` from the queue as one commit — what shipping an entry leaves behind. */
  async function retireEntries(dir: string, tags: string[]): Promise<void> {
    for (const tag of tags) {
      await exec(
        "git",
        ["rm", "-q", "--", `.flume/plan/pending/${entryFileName(tag)}`],
        { cwd: dir },
      );
    }
    await exec("git", ["commit", "-q", "-m", `ship ${tags.join(", ")}`], {
      cwd: dir,
    });
  }

  /** The flow row of a listing, read as the one whole line it is. */
  const flowRow = (out: string): string | undefined =>
    out.split("\n").find((line) => line.startsWith("flow: "));

  it("flume status prints the median time from filing to shipping over the verdict history", async () => {
    const repo = await makeScratchRepo("flume-status-flow-median-", "main");
    try {
      // Three ships, filed together and shipped an hour, two hours and nine
      // hours later: an odd population, so the median is the middle span
      // rather than a mean of two, and it is neither the shortest nor the
      // longest — a figure reading either end reds here.
      await fileEntries(repo.dir, ["ALPHA", "BRAVO", "CHARLIE"], FILED_AT_MS);
      await retireEntries(repo.dir, ["ALPHA", "BRAVO", "CHARLIE"]);
      const flumeDir = join(repo.dir, ".flume");
      for (const [tag, hours] of [
        ["ALPHA", 1],
        ["BRAVO", 2],
        ["CHARLIE", 9],
      ] as const) {
        await writeTickVerdict(
          flumeDir,
          verdict({
            shippedTags: [tag],
            atMs: FILED_AT_MS + hours * HOUR_MS,
          }),
        );
      }

      const r = await runCli(repo.dir, ["status"]);

      expect(r.code, r.out).toBe(0);
      // Vacuity: the row exists and the history it folded was populated —
      // every figure below is read off the same three verdicts.
      const row = flowRow(r.out);
      expect(row, r.out).toBeDefined();
      expect(row).toContain("median filing→ship 2h 0m");
    } finally {
      await repo.cleanup();
    }
  });

  it("flume status prints the longest a ready work entry has been waiting", async () => {
    const repo = await makeScratchRepo("flume-status-flow-wait-", "main");
    try {
      // Two ready entries, so the figure is a maximum over a populated set
      // and not the only span there was. The older is dated two days, twelve
      // hours and a half past — the half hour being slack, since the figure
      // floors to the hour and the spawn below spends seconds of it.
      const now = Date.now();
      await fileEntries(repo.dir, ["RECENT"], now - 2 * HOUR_MS);
      await fileEntries(
        repo.dir,
        ["WAITING"],
        now - (60 * HOUR_MS + 30 * 60_000),
      );

      const r = await runCli(repo.dir, ["status"]);

      expect(r.code, r.out).toBe(0);
      // Vacuity: both entries are in the queue this row read, so the maximum
      // below is over two ready entries rather than over nothing.
      expect(r.out).toContain("pending: 2");
      expect(flowRow(r.out)).toContain("longest ready wait 2d 12h");
    } finally {
      await repo.cleanup();
    }
  });

  it("flume status prints failed merges per shipped entry", async () => {
    const repo = await makeScratchRepo("flume-status-flow-rate-", "main");
    try {
      // Four ships over two ticks, one cherry-pick conflict between them —
      // and a `merged` row beside it, so a figure counting every merge
      // outcome rather than the failed one reads 0.50 and reds.
      const flumeDir = join(repo.dir, ".flume");
      await writeTickVerdict(
        flumeDir,
        verdict({
          shippedTags: ["ALPHA", "BRAVO"],
          atMs: FILED_AT_MS,
          mergeOutcomes: [
            { entryTag: "ALPHA", outcome: "merged" },
            { entryTag: "BRAVO", outcome: "merged" },
          ],
        }),
      );
      await writeTickVerdict(
        flumeDir,
        verdict({
          shippedTags: ["CHARLIE", "DELTA"],
          atMs: FILED_AT_MS + HOUR_MS,
          mergeOutcomes: [
            { entryTag: "CHARLIE", outcome: "merged" },
            { entryTag: "DELTA", outcome: "merged" },
            { entryTag: "ECHO", outcome: "cherry-pick-conflict" },
          ],
        }),
      );

      const r = await runCli(repo.dir, ["status"]);

      expect(r.code, r.out).toBe(0);
      expect(flowRow(r.out)).toContain("failed merges per ship 0.25");
    } finally {
      await repo.cleanup();
    }
  });

  it("flume status prints the flow line with no figures when the verdict history is empty", async () => {
    const repo = await makeScratchRepo("flume-status-flow-empty-", "main");
    try {
      // A repository with a commit and nothing else: the filing read answers
      // — an empty map — so this is the no-population case and never the
      // withheld one the unreadable filing read prints.
      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      // The expected row comes from the renderer the verb prints through, so
      // the case pins the verb against the real writer rather than against a
      // second spelling of the row here.
      const expected = flowLine(
        flowMeasures({
          verdicts: [],
          ready: [],
          filingTimes: new Map(),
          now: Date.now(),
        }),
      );
      // The title's own claim: no figures, all three — a row carrying one
      // number and two absences would otherwise pass this.
      expect(expected.split("not yet measurable").length - 1).toBe(3);
      expect(flowRow(r.stdout)).toBe(expected);
      // Line 10 of the listing is the last of it, so the row ends stdout.
      const lines = r.stdout.split("\n").filter((line) => line.length > 0);
      expect(lines[lines.length - 1]).toBe(expected);
    } finally {
      await repo.cleanup();
    }
  });
});

/**
 * spec/cli.md "`flume status` owes exactly this", line 9 — the Goals rows: one
 * row per goal standing, in the order the queue serves them, each naming the
 * goal's remaining `work` and how long it has stood.
 *
 * Driven through the real verb over a real repository and a real chain,
 * because every half of the claim is something outside this file's hand: the
 * order is the chain's own `order` applied by the engine's one call site, the
 * standing span is git's answer about this fixture's commits, and the readiness
 * partition is the gate switch's. A hand-built ready set or a hand-written row
 * would re-author the producer whose agreement with the verb is the subject
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
describe('flume status — the Goals rows (spec/cli.md "flume status owes exactly this", line 9)', () => {
  const HOUR_MS = 3_600_000;

  /** A `group` entry — a goal where it names no parent, an epic where it does. */
  const group = (tag: string, parent?: string): unknown => ({
    tag,
    gate: { kind: "open" },
    kind: "group",
    files: { new: [], edit: [], retire: [] },
    ...(parent === undefined ? {} : { parent }),
  });

  /** A `work` or `step` entry under `parent`, gated as the case needs. */
  const unit = (opts: {
    tag: string;
    parent: string;
    kind?: "work" | "step";
    gate?: unknown;
  }): unknown => ({
    tag: opts.tag,
    gate: opts.gate ?? { kind: "open" },
    kind: opts.kind ?? "work",
    parent: opts.parent,
    files: {
      new: [],
      edit: [{ path: `src/${opts.tag}.ts`, description: opts.tag }],
      retire: [],
    },
  });

  /**
   * File `entries` into the default queue as one commit dated `atMs` — the
   * standing span a row states is measured from an **add** under the entry's
   * own filename (`readFilingTimes`, `src/filingOrder.ts`), so the fixture
   * files through git rather than leaving the queue uncommitted.
   */
  async function fileEntries(
    dir: string,
    entries: unknown[],
    atMs: number,
  ): Promise<void> {
    await seedQueue(resolvePendingDir(join(dir, ".flume")), entries);
    const at = new Date(atMs).toISOString();
    await exec("git", ["add", "-A"], { cwd: dir });
    await exec("git", ["commit", "-q", "-m", "file entries"], {
      cwd: dir,
      env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at },
    });
  }

  /** Every Goals row of a listing, in the order it printed them. */
  const goalRowsOf = (out: string): string[] =>
    out.split("\n").filter((line) => line.startsWith("goal "));

  /** The tag a Goals row is about. */
  const goalTagOf = (row: string): string =>
    row.slice("goal ".length, row.indexOf(":"));

  /**
   * The work tags one Goals row names, in the order it named them — read off
   * that row's own work clause, with the count of what it did not name cut
   * away, so a truncated row's remainder is never read as a tag.
   */
  const namedWorkOf = (row: string): string[] => {
    const clause = row
      .slice(row.indexOf(":") + 1)
      .split("; ")
      .map((c) => c.trim())
      .find((c) => c.startsWith("work "));
    return clause === undefined
      ? []
      : clause
          .slice("work ".length)
          .replace(/ and \d+ more$/, "")
          .split(", ");
  };

  it("the Goals rows order each goal by the position of its earliest ready work", async () => {
    const repo = await makeScratchRepo("flume-status-goals-order-", "main");
    try {
      // Two goals, each with one ready work entry, filed in that sequence: the
      // queue's own default order serves EARLY's work first, so a row set
      // ordered by anything but the chain's policy reads EARLY first too. The
      // policy reverses the ready set, which is the one ordering that puts
      // LATE's goal on top — so this case cannot pass over a status that
      // sorted the goals itself.
      const now = Date.now();
      await fileEntries(
        repo.dir,
        [group("G-EARLY"), unit({ tag: "W-EARLY", parent: "G-EARLY" })],
        now - 4 * HOUR_MS,
      );
      await fileEntries(
        repo.dir,
        [group("G-LATE"), unit({ tag: "W-LATE", parent: "G-LATE" })],
        now - 2 * HOUR_MS,
      );
      await writeRepoConfig(
        repo.dir,
        minimalChainSrc({ orderSrc: "(ready) => [...ready].reverse()" }),
      );

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      // Vacuity: the chain loaded (no failure row), the queue held both goals
      // and both work entries, and both goals printed a row — so the sequence
      // asserted below is over two rows and not over one or none.
      expect(r.stdout).not.toContain("chain: failed to load");
      expect(r.stdout).toContain("pending: 4");
      expect(goalRowsOf(r.stdout).map(goalTagOf)).toEqual(["G-LATE", "G-EARLY"]);
    } finally {
      await repo.cleanup();
    }
  });

  it("a goal with no ready work is ordered last and marked as having nothing ready", async () => {
    const repo = await makeScratchRepo("flume-status-goals-unready-", "main");
    try {
      // Both goals carry a work entry; one of them is parked, so the goal has
      // remaining work and nothing ready — the case the row has to tell from
      // "no work at all". Filed in one commit and named so that the default
      // order's tag tiebreak would put the unready goal first: it printing last
      // is the claim, and nothing but the readiness partition puts it there.
      const now = Date.now();
      await fileEntries(
        repo.dir,
        [
          group("G-AAA-PARKED"),
          unit({
            tag: "W-PARKED",
            parent: "G-AAA-PARKED",
            gate: { kind: "parked", reason: "waiting on a human" },
          }),
          group("G-ZZZ-READY"),
          unit({ tag: "W-READY", parent: "G-ZZZ-READY" }),
        ],
        now - 3 * HOUR_MS,
      );
      await writeRepoConfig(repo.dir, minimalChainSrc());

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      const rows = goalRowsOf(r.stdout);
      // Vacuity: two rows, in the order the listing printed them — the ready
      // goal first, the one with nothing ready last.
      expect(rows.map(goalTagOf)).toEqual(["G-ZZZ-READY", "G-AAA-PARKED"]);
      // Each row reads its own block, never the whole listing: the mark is a
      // claim about the unready goal's row, and the ready goal's row is where
      // its absence is a claim (`.claude/rules/posture-sweep.md`, *Standing
      // lenses*).
      expect(rows[1]).toContain("nothing ready");
      expect(rows[1]).toContain("W-PARKED");
      expect(rows[0]).not.toContain("nothing ready");
    } finally {
      await repo.cleanup();
    }
  });

  it("a Goals row names the goal's remaining work entries and how long it has stood", async () => {
    const repo = await makeScratchRepo("flume-status-goals-row-", "main");
    try {
      // One goal, filed two days and twelve and a half hours ago — the half
      // hour is slack, since the span floors to the hour and the spawn below
      // spends seconds of it. Its work sits under an epic, so the row's work
      // list is the whole subtree's and not the goal's direct children; and a
      // step under one of those work entries is work the session carries
      // rather than a queue entry of its own, so the row must not name it.
      const now = Date.now();
      await fileEntries(
        repo.dir,
        [
          group("G-SOLO"),
          group("E-EPIC", "G-SOLO"),
          unit({ tag: "W-ONE", parent: "E-EPIC" }),
          unit({ tag: "W-TWO", parent: "E-EPIC" }),
          unit({ tag: "S-STEP", parent: "W-ONE", kind: "step" }),
        ],
        now - (60 * HOUR_MS + 30 * 60_000),
      );
      await writeRepoConfig(repo.dir, minimalChainSrc());

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      const rows = goalRowsOf(r.stdout);
      // Vacuity: the goal is the queue's one root group, so there is exactly
      // one row and every clause below is read off it.
      expect(rows).toHaveLength(1);
      expect(rows[0]).toContain("work W-ONE, W-TWO");
      expect(rows[0]).not.toContain("S-STEP");
      expect(rows[0]).toContain("stood 2d 12h");
    } finally {
      await repo.cleanup();
    }
  });

  it("a Goals row names at most three of the goal's remaining work entries", async () => {
    const repo = await makeScratchRepo("flume-status-goals-capped-", "main");
    try {
      // One goal carrying five remaining work entries — more than a row names,
      // which is the whole case: a listing line owes what comes next and how
      // much is left, not the inventory.
      await fileEntries(
        repo.dir,
        [
          group("G-MANY"),
          unit({ tag: "W-A1", parent: "G-MANY" }),
          unit({ tag: "W-A2", parent: "G-MANY" }),
          unit({ tag: "W-A3", parent: "G-MANY" }),
          unit({ tag: "W-A4", parent: "G-MANY" }),
          unit({ tag: "W-A5", parent: "G-MANY" }),
        ],
        Date.now() - 3 * HOUR_MS,
      );

      await writeRepoConfig(repo.dir, minimalChainSrc());

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      // Vacuity: the queue really holds the goal and all five work entries, so
      // the bound below is a cap over a set larger than it and not an artifact
      // of a goal with three.
      expect(r.stdout).toContain("pending: 6");
      const rows = goalRowsOf(r.stdout);
      expect(rows).toHaveLength(1);
      expect(namedWorkOf(rows[0]!)).toHaveLength(3);
      // The two it did not name are absent from the row, not merely pushed
      // past the third slot. Read off the one row, never the whole listing.
      expect(rows[0]).not.toContain("W-A4");
      expect(rows[0]).not.toContain("W-A5");
    } finally {
      await repo.cleanup();
    }
  });

  it("a Goals row counts the remaining work entries it did not name", async () => {
    const repo = await makeScratchRepo("flume-status-goals-counted-", "main");
    try {
      // Five remaining work entries, three of them named: the row owes the
      // operator the size of what it withheld, or a decomposed goal reads the
      // same as one with exactly three entries left.
      await fileEntries(
        repo.dir,
        [
          group("G-MANY"),
          unit({ tag: "W-A1", parent: "G-MANY" }),
          unit({ tag: "W-A2", parent: "G-MANY" }),
          unit({ tag: "W-A3", parent: "G-MANY" }),
          unit({ tag: "W-A4", parent: "G-MANY" }),
          unit({ tag: "W-A5", parent: "G-MANY" }),
        ],
        Date.now() - 3 * HOUR_MS,
      );

      await writeRepoConfig(repo.dir, minimalChainSrc());

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      // Vacuity: six entries in the queue and one row over them, and the row
      // named three — so the count asserted below is over the two it left.
      expect(r.stdout).toContain("pending: 6");
      const rows = goalRowsOf(r.stdout);
      expect(rows).toHaveLength(1);
      expect(namedWorkOf(rows[0]!)).toHaveLength(3);
      expect(rows[0]).toContain("and 2 more");
    } finally {
      await repo.cleanup();
    }
  });

  it("a Goals row names a goal's remaining work entries in the order they will be served", async () => {
    const repo = await makeScratchRepo("flume-status-goals-served-", "main");
    try {
      // Five entries filed in one commit, so the queue's own default order is
      // the tag order W-A1..W-A5, and a policy that reverses the ready set.
      // The three a row names are then W-A5, W-A4, W-A3 — the only answer the
      // chain's order produces, and the opposite end of the list from the one
      // the queue listing would hand the same bound.
      await fileEntries(
        repo.dir,
        [
          group("G-MANY"),
          unit({ tag: "W-A1", parent: "G-MANY" }),
          unit({ tag: "W-A2", parent: "G-MANY" }),
          unit({ tag: "W-A3", parent: "G-MANY" }),
          unit({ tag: "W-A4", parent: "G-MANY" }),
          unit({ tag: "W-A5", parent: "G-MANY" }),
        ],
        Date.now() - 3 * HOUR_MS,
      );

      await writeRepoConfig(
        repo.dir,
        minimalChainSrc({ orderSrc: "(ready) => [...ready].reverse()" }),
      );

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      // Vacuity: the chain loaded, so the sequence below is the policy's and
      // not the fallback's, and the queue held every entry it ordered.
      expect(r.stdout).not.toContain("chain: failed to load");
      expect(r.stdout).not.toContain("goals: served order withheld");
      expect(r.stdout).toContain("pending: 6");
      const rows = goalRowsOf(r.stdout);
      expect(rows).toHaveLength(1);
      expect(namedWorkOf(rows[0]!)).toEqual(["W-A5", "W-A4", "W-A3"]);
    } finally {
      await repo.cleanup();
    }
  });

  it("a goal with three remaining work entries names all three and counts nothing", async () => {
    const repo = await makeScratchRepo("flume-status-goals-exact-", "main");
    try {
      // Exactly the bound: the row names every entry and has nothing left to
      // count, so a goal at the edge reads as complete rather than truncated.
      await fileEntries(
        repo.dir,
        [
          group("G-THREE"),
          unit({ tag: "W-B1", parent: "G-THREE" }),
          unit({ tag: "W-B2", parent: "G-THREE" }),
          unit({ tag: "W-B3", parent: "G-THREE" }),
        ],
        Date.now() - 3 * HOUR_MS,
      );
      await writeRepoConfig(repo.dir, minimalChainSrc());

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      // Vacuity: four entries read, one row over them — the three names below
      // are the goal's whole remaining work.
      expect(r.stdout).toContain("pending: 4");
      const rows = goalRowsOf(r.stdout);
      expect(rows).toHaveLength(1);
      expect(namedWorkOf(rows[0]!)).toEqual(["W-B1", "W-B2", "W-B3"]);
      // Reads the one row's own clause, never the listing around it.
      expect(rows[0]).not.toMatch(/\d+ more/);
    } finally {
      await repo.cleanup();
    }
  });

  it("status exits 0 and says the Goals order is withheld when the chain's order hook throws", async () => {
    const repo = await makeScratchRepo("flume-status-goals-refused-", "main");
    try {
      const now = Date.now();
      await fileEntries(
        repo.dir,
        [group("G-ONE"), unit({ tag: "W-ONE", parent: "G-ONE" })],
        now - HOUR_MS,
      );
      await writeRepoConfig(
        repo.dir,
        minimalChainSrc({
          orderSrc: `() => { throw new Error("this policy refuses"); }`,
        }),
      );

      const r = await runCliStreams(repo.dir, ["status"]);

      // The one exit `status` takes is an unreadable file, and a chain's own
      // policy throwing is not one (spec/cli.md, "Subcommand surface").
      expect(r.code, r.stderr).toBe(0);
      expect(r.stdout).toContain("goals: served order withheld");
      // The goals themselves are not withheld with their order: the failure is
      // about the sequence, and the standing work is still a fact this listing
      // read. The reason reaches stderr, where the chain's own message is.
      const rows = goalRowsOf(r.stdout);
      expect(rows.map(goalTagOf)).toEqual(["G-ONE"]);
      expect(rows[0]).toContain("work W-ONE");
      expect(r.stderr).toContain("this policy refuses");
    } finally {
      await repo.cleanup();
    }
  });

  it("status exits 0 and withholds the Goals order and standing times when the filing read fails", async () => {
    // A queue under a root no repository holds: the filing read is `git log`'s,
    // and it answers nothing here — the case spec/cli.md names as a report
    // rather than a failure. Not a denied file, which `chmod` does not deny on
    // win32 (`.claude/rules/platform-facts.md`, *`chmod` denies nothing on
    // win32*); the absent repository denies on every host.
    const dir = await mkFixtureRoot("flume-status-goals-unfiled-");
    try {
      await seedQueue(resolvePendingDir(join(dir, ".flume")), [
        group("G-ONE"),
        unit({ tag: "W-ONE", parent: "G-ONE" }),
      ]);

      const r = await runCliStreams(dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      // Vacuity: the queue read succeeded — it is only the filing read that
      // failed — so the row below is over a goal this listing really holds.
      expect(r.stdout).toContain("pending: 2");
      expect(r.stdout).toContain("goals: served order withheld");
      const rows = goalRowsOf(r.stdout);
      expect(rows.map(goalTagOf)).toEqual(["G-ONE"]);
      // The standing time is withheld, never printed as a span measured from a
      // filing nothing read (`.claude/rules/engineering.md`, *Loud or
      // nothing*). Read off the row, not the listing.
      expect(rows[0]).toContain("standing withheld");
      expect(rows[0]).not.toContain("stood ");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("status prints no Goals row when the queue carries no goal", async () => {
    const repo = await makeScratchRepo("flume-status-goals-none-", "main");
    try {
      // A root `work` entry and nothing above it: the queue is populated and
      // holds no goal, so the whole block is absent rather than a header over
      // nothing (spec/cli.md, "`flume status` owes exactly this").
      await fileEntries(
        repo.dir,
        [
          {
            tag: "W-ROOT",
            gate: { kind: "open" },
            kind: "work",
            files: {
              new: [],
              edit: [{ path: "src/root.ts", description: "root" }],
              retire: [],
            },
          },
        ],
        Date.now() - HOUR_MS,
      );
      await writeRepoConfig(repo.dir, minimalChainSrc());

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      // Vacuity: the listing read a queue with an entry in it, so the absence
      // below is "no goal" and not "no queue".
      expect(r.stdout).toContain("pending: 1");
      expect(goalRowsOf(r.stdout)).toEqual([]);
      expect(r.stdout).not.toContain("goals: served order withheld");
    } finally {
      await repo.cleanup();
    }
  });
});

/**
 * spec/cli.md "`flume status --json` carries the same facts" — the object the
 * verb prints for a program, read against the rows it prints for a person.
 *
 * Driven through the real verb over real state, both forms, because the claim
 * is an agreement between two renderings of one read: a hand-built report
 * would re-author the producer whose agreement with itself is the subject
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). What each case asserts about the object it reads back off the rows
 * the same state printed, never off a second spelling of the fact here.
 */
describe('flume status --json (spec/cli.md "flume status --json carries the same facts")', () => {
  /**
   * Every key the section lists, so a reader of the object can tell "nothing
   * to report" from a flume that never reported it. Spelled here because this
   * list *is* the contract: deriving it from the type under test would make
   * the pin agree with whatever the writer currently emits.
   */
  const KEYS = [
    "awake",
    "held",
    "supervisor",
    "lastRunEnd",
    "stop",
    "tipClaim",
    "pending",
    "chain",
    "blocked",
    "friction",
    "spend",
    "goalOrder",
    "goals",
    "flow",
  ] as const;

  /**
   * The one document a `--json` run prints, parsed — with the one-object,
   * one-newline shape asserted before anything is read out of it, since a
   * reader that ranged over lines is the shape this form exists to replace.
   */
  async function statusJson(
    dir: string,
  ): Promise<{ doc: StatusJson; stderr: string }> {
    const r = await runCliStreams(dir, ["status", "--json"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout.endsWith("\n"), r.stdout).toBe(true);
    const lines = r.stdout.split("\n").filter((line) => line !== "");
    expect(lines).toHaveLength(1);
    return { doc: JSON.parse(lines[0]!) as StatusJson, stderr: r.stderr };
  }

  /** The rows the text form printed over the same state, as its own block. */
  async function statusTextRows(dir: string): Promise<string[]> {
    const r = await runCliStreams(dir, ["status"]);
    expect(r.code, r.stderr).toBe(0);
    return r.stdout.split("\n").filter((line) => line !== "");
  }

  /** The one row of a listing that opens with `lead`, or `undefined`. */
  const rowStarting = (rows: readonly string[], lead: string): string | undefined =>
    rows.find((row) => row.startsWith(lead));

  /** A `work` entry the queue reader and the gate switch both accept. */
  const workEntry = (tag: string, extra: object = {}): unknown => ({
    tag,
    gate: { kind: "open" },
    dependsOnForks: [],
    files: {
      new: [],
      edit: [{ path: `src/${tag}.ts`, description: tag }],
      retire: [],
    },
    ...extra,
  });

  it("flume status --json prints one JSON object carrying every listed key over a state root with nothing to report", async () => {
    const repo = await makeScratchRepo("flume-status-json-empty-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({}));

      const { doc } = await statusJson(repo.dir);

      // The contract: every key present, whatever the state. A reader that
      // cannot find a key cannot tell silence from an older flume.
      expect(Object.keys(doc).sort()).toEqual([...KEYS].sort());
      // And each one carrying the silence the row prints as nothing at all,
      // never absent.
      expect({
        awake: doc.awake,
        held: doc.held,
        supervisor: doc.supervisor,
        lastRunEnd: doc.lastRunEnd,
        stop: doc.stop,
        tipClaim: doc.tipClaim,
        pending: doc.pending,
        chain: doc.chain,
        blocked: doc.blocked,
        friction: doc.friction,
        spend: doc.spend,
        goalOrder: doc.goalOrder,
        goals: doc.goals,
        flow: doc.flow,
      }).toEqual({
        awake: [],
        held: [],
        supervisor: null,
        lastRunEnd: null,
        stop: null,
        tipClaim: null,
        pending: 0,
        chain: { loaded: true },
        blocked: [],
        friction: null,
        spend: null,
        goalOrder: { served: true },
        goals: [],
        flow: {
          medianFilingToShipMs: null,
          longestReadyWaitMs: null,
          failedMergesPerShip: null,
        },
      });
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json reports the awake phases, the pending count and the supervisor claim the text rows name over one state", async () => {
    const repo = await makeScratchRepo("flume-status-json-agree-", "main");
    try {
      const flumeDir = join(repo.dir, ".flume");
      await writeRepoConfig(repo.dir, minimalChainSrc({}));
      await mkdir(awakeDir(flumeDir), { recursive: true });
      await writeFile(join(awakeDir(flumeDir), "probe"), "", "utf8");
      await seedQueue(resolvePendingDir(flumeDir), [
        workEntry("ALPHA"),
        workEntry("BRAVO"),
      ]);
      // The vitest worker plays the live supervisor, through the writer every
      // guard file is written by (`renderPidClaim`, `src/pidClaim.ts`).
      await writeFile(
        loopLockPath(flumeDir),
        renderPidClaim(process.pid, new Date()),
        "utf8",
      );

      const rows = await statusTextRows(repo.dir);
      const { doc } = await statusJson(repo.dir);

      // Non-vacuity: all three rows really printed over this state, so each
      // comparison below is against a row and not against a silence.
      expect(rowStarting(rows, "awake: ")).toBe("awake: probe");
      expect(rowStarting(rows, "pending: ")).toBe("pending: 2");
      expect(rowStarting(rows, "supervisor pid ")).toBe(
        `supervisor pid ${process.pid} live`,
      );
      // The object says the same three facts the rows named.
      expect(doc.awake).toEqual(["probe"]);
      expect(doc.pending).toBe(2);
      expect(doc.supervisor).toEqual({ pid: process.pid, live: true });
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json reports pending as unparsable over a queue an entry file breaks", async () => {
    const repo = await makeScratchRepo("flume-status-json-unparsable-", "main");
    try {
      const queueDir = resolvePendingDir(join(repo.dir, ".flume"));
      await writeRepoConfig(repo.dir, minimalChainSrc({}));
      await seedQueue(queueDir, [workEntry("ALPHA")]);
      // Non-vacuity: the count reads this very queue before the break, so the
      // reading below is the broken file's and not an empty directory's.
      const { doc: before } = await statusJson(repo.dir);
      expect(before.pending).toBe(1);

      await writeFile(
        join(queueDir, entryFileName("BROKEN")),
        "{ not json",
        "utf8",
      );

      const rows = await statusTextRows(repo.dir);
      const { doc } = await statusJson(repo.dir);

      expect(rowStarting(rows, "pending: ")).toBe("pending: unparsable");
      expect(doc.pending).toBe("unparsable");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json reports the chain as not loaded with the reason the text row names", async () => {
    const repo = await makeScratchRepo("flume-status-json-chain-", "main");
    try {
      await writeRepoConfig(
        repo.dir,
        `throw new Error("chain blew up on load");\n`,
      );

      const rows = await statusTextRows(repo.dir);
      const { doc } = await statusJson(repo.dir);

      // Non-vacuity: the row really reported the failure, so the key below is
      // read against a reason the listing stated.
      const row = rowStarting(rows, "chain: failed to load — ");
      expect(row, rows.join("\n")).toBeDefined();
      const reason = row!.slice("chain: failed to load — ".length);
      expect(reason).toContain("chain blew up on load");
      expect(doc.chain).toEqual({ loaded: false, reason });
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json names each entry blocked on a capability the chain has not asserted", async () => {
    const repo = await makeScratchRepo("flume-status-json-blocked-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({}));
      await writeCapabilityGatedPending(repo.dir, "docker-host");

      const rows = await statusTextRows(repo.dir);
      const { doc } = await statusJson(repo.dir);

      // Non-vacuity: the row named the skip, so the key is read against a
      // listing that really reported one.
      expect(rowStarting(rows, "GATED: ")).toBe(
        'GATED: skipped — missing capability "docker-host"',
      );
      expect(doc.blocked).toEqual([
        { tag: "GATED", capability: "docker-host" },
      ]);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json carries each goal's remaining work entries in serving order rather than the first three", async () => {
    const repo = await makeScratchRepo("flume-status-json-goals-", "main");
    try {
      const flumeDir = join(repo.dir, ".flume");
      await writeRepoConfig(repo.dir, minimalChainSrc({}));
      const work = ["W-ONE", "W-TWO", "W-THREE", "W-FOUR", "W-FIVE"];
      await seedQueue(resolvePendingDir(flumeDir), [
        {
          tag: "G-ONE",
          gate: { kind: "open" },
          kind: "group",
          files: { new: [], edit: [], retire: [] },
        },
        ...work.map((tag) => workEntry(tag, { kind: "work", parent: "G-ONE" })),
      ]);
      // Filed through git, since the served order and the standing span are
      // both read off the add commit under each entry's own filename
      // (`readFilingTimes`, `src/filingOrder.ts`).
      await exec("git", ["add", "-A"], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "file the goal"], {
        cwd: repo.dir,
      });

      const rows = await statusTextRows(repo.dir);
      const { doc } = await statusJson(repo.dir);

      // Non-vacuity, and the case's whole premise: the row truncates. A goal
      // of three or fewer would pass a key that named only the first three.
      const row = rowStarting(rows, "goal G-ONE: ");
      expect(row, rows.join("\n")).toBeDefined();
      const named = row!
        .slice(row!.indexOf("work ") + "work ".length)
        .replace(/ and \d+ more;.*$/, "")
        .split(", ");
      expect(named).toHaveLength(3);
      expect(row).toContain(`and ${work.length - 3} more`);

      // The object carries every remaining entry, and the row's three are its
      // first three — one sequence, truncated in one rendering only.
      expect(doc.goals).toHaveLength(1);
      expect(doc.goals[0]!.tag).toBe("G-ONE");
      expect(doc.goals[0]!.work).toHaveLength(work.length);
      expect(doc.goals[0]!.work.slice(0, 3)).toEqual(named);
      expect(doc.goals[0]!.ready).toBe(true);
      expect(typeof doc.goals[0]!.stoodMs).toBe("number");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json reports null for a flow measure the text row says is not yet measurable", async () => {
    const repo = await makeScratchRepo("flume-status-json-flow-", "main");
    try {
      const flumeDir = join(repo.dir, ".flume");
      await writeRepoConfig(repo.dir, minimalChainSrc({}));
      // One ready entry filed in git and nothing ever shipped: the waiting
      // figure has a population and the other two have none, so the case
      // carries both arms rather than reading every measure as absent.
      await seedQueue(resolvePendingDir(flumeDir), [workEntry("ALPHA")]);
      await exec("git", ["add", "-A"], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "file one entry"], {
        cwd: repo.dir,
      });

      const rows = await statusTextRows(repo.dir);
      const { doc } = await statusJson(repo.dir);

      const row = rowStarting(rows, "flow: ");
      expect(row, rows.join("\n")).toBeDefined();
      // Non-vacuity on both arms: the row really says "not yet measurable"
      // for two of its three figures and prints a span for the third.
      expect(row!.split("not yet measurable").length - 1).toBe(2);
      expect(row).toMatch(/longest ready wait \S+/);
      expect(row).not.toContain("longest ready wait not yet measurable");

      expect(doc.flow.medianFilingToShipMs).toBeNull();
      expect(doc.flow.failedMergesPerShip).toBeNull();
      expect(typeof doc.flow.longestReadyWaitMs).toBe("number");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json names the served order as withheld with the reason the goal rows state", async () => {
    const repo = await makeScratchRepo("flume-status-json-order-", "main");
    try {
      const flumeDir = join(repo.dir, ".flume");
      // A chain whose own policy refuses the ready set: the filing read still
      // answers, so the standing spans below are real and the only thing this
      // listing lost is the sequence its rows are ranked by.
      await writeRepoConfig(
        repo.dir,
        minimalChainSrc({
          orderSrc: `() => { throw new Error("this policy refuses"); }`,
        }),
      );
      await seedQueue(resolvePendingDir(flumeDir), [
        {
          tag: "G-ONE",
          gate: { kind: "open" },
          kind: "group",
          files: { new: [], edit: [], retire: [] },
        },
        workEntry("W-ONE", { kind: "work", parent: "G-ONE" }),
      ]);
      await exec("git", ["add", "-A"], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "file the goal"], {
        cwd: repo.dir,
      });

      const rows = await statusTextRows(repo.dir);
      const { doc } = await statusJson(repo.dir);

      // Non-vacuity, and the premise: the rows really report the withholding,
      // and really print the goal behind it — a listing that withheld the
      // goals too would pass an object naming an order over nothing.
      const lead = rowStarting(rows, "goals: served order withheld");
      expect(lead, rows.join("\n")).toBeDefined();
      expect(rowStarting(rows, "goal G-ONE: ")).toBeDefined();
      expect(doc.goals.map((goal) => goal.tag)).toEqual(["G-ONE"]);

      // The reason read off the row rather than respelled here: the object and
      // the rows are two renderings of one read, so the same words stand in
      // both or they disagree about what they saw.
      const reason = lead!.slice(lead!.indexOf(" — ") + " — ".length).split(";")[0]!;
      expect(reason).toBe("the chain's order hook refused this queue");
      expect(doc.goalOrder).toEqual({ served: false, reason });
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json tells a flow figure the filing read could not feed from one with no population to fold", async () => {
    // A queue under a root no repository holds: `git log` answers nothing, so
    // the two figures it feeds are withheld while the rate — which it never
    // fed — reads as the population of none it is.
    const dir = await mkFixtureRoot("flume-status-json-flow-withheld-");
    try {
      await seedQueue(resolvePendingDir(join(dir, ".flume")), [
        workEntry("ALPHA"),
      ]);

      const rows = await statusTextRows(dir);
      const { doc } = await statusJson(dir);

      // Non-vacuity on both arms: the row really words the two apart, saying
      // the filing read failed for one pair and "not yet measurable" for the
      // figure that simply has nothing to divide by.
      const row = rowStarting(rows, "flow: ");
      expect(row, rows.join("\n")).toBeDefined();
      expect(row).toContain(
        "filing times unreadable, so median filing→ship and longest ready " +
          "wait are withheld",
      );
      expect(row).toContain("failed merges per ship not yet measurable");

      // And the object spells them apart too, rather than one `null` over the
      // two opposite facts.
      expect(doc.flow).toEqual({
        medianFilingToShipMs: "withheld",
        longestReadyWaitMs: "withheld",
        failedMergesPerShip: null,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json names the reading a goal row gives in place of a standing span", async () => {
    const repo = await makeScratchRepo("flume-status-json-standing-", "main");
    try {
      const flumeDir = join(repo.dir, ".flume");
      await writeRepoConfig(repo.dir, minimalChainSrc({}));
      // Seeded and left uncommitted: the filing read answers — the repository
      // has a commit — and answers nothing for this tag, which is a fact about
      // the queue rather than a read that failed.
      await seedQueue(resolvePendingDir(flumeDir), [
        {
          tag: "G-ONE",
          gate: { kind: "open" },
          kind: "group",
          files: { new: [], edit: [], retire: [] },
        },
        workEntry("W-ONE", { kind: "work", parent: "G-ONE" }),
      ]);

      const rows = await statusTextRows(repo.dir);
      const { doc } = await statusJson(repo.dir);

      // Non-vacuity: the row is over a goal this listing really read, it gives
      // a standing reading in place of a span, and the read that feeds it did
      // not fail — so the reading is this one of the three and not another.
      const row = rowStarting(rows, "goal G-ONE: ");
      expect(row, rows.join("\n")).toBeDefined();
      expect(row).toContain("not yet filed in git");
      expect(row).not.toContain("stood ");
      expect(rowStarting(rows, "goals: served order withheld")).toBeUndefined();

      expect(doc.goals).toHaveLength(1);
      expect(doc.goals[0]!.stoodMs).toBe("not-filed");
      expect(doc.goalOrder).toEqual({ served: true });
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status --json refuses an unreadable loop.pid with the text form's exit code and stderr report", async () => {
    const dir = await mkFixtureRoot("flume-status-json-refusal-");
    try {
      const lockPath = loopLockPath(join(dir, ".flume"));
      // Non-vacuity: both forms answer over this bay before the lock is
      // obstructed, so the refusals below are the obstruction's.
      const { doc } = await statusJson(dir);
      expect(doc.supervisor).toBeNull();

      // A directory at the lock path: present to the probe, EISDIR to the
      // read that decodes the claim it states.
      await mkdir(lockPath, { recursive: true });

      const text = await runCliStreams(dir, ["status"]);
      const json = await runCliStreams(dir, ["status", "--json"]);

      expect(text.code).toBe(EX_IOERR);
      expect(json.code).toBe(text.code);
      // The same report, read out from under the instant each line is stamped
      // with (`stampedContent`, `tests/helpers/stampedLine.ts`): two runs are
      // two instants, and the stamp is the one byte that may differ
      // (spec/cli.md, *A log line carries the instant it was written*).
      const said = (out: string): (string | undefined)[] =>
        narratedLines(out).map(stampedContent);
      expect(said(json.stderr)).toEqual(said(text.stderr));
      // One line, the refusal's — the underlying errno is the host's, so the
      // report is read for the path and the refusal it names.
      expect(said(json.stderr)).toHaveLength(1);
      expect(said(json.stderr)[0]).toContain(
        `[flume] status: loop lock at ${lockPath} failed to read`,
      );
      // No half-written document: a reader parsing stdout gets nothing rather
      // than an object missing whatever the refused read would have filled.
      expect(json.stdout).toBe("");
      // And the rows the text form would have printed are withheld too — one
      // read fills one report, so a refusal inside it precedes every row.
      expect(text.stdout).toBe("");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * The text listing's own shape, as one ordered block: spec/cli.md "`flume
 * status` owes exactly this" states ten numbered rows in printed order, and
 * every case above reads one row or one key. Nothing read the sequence.
 *
 * One fixture standing every row up at once, so the pin is over the listing
 * rather than over whichever rows a sparse state happens to print — and so
 * the rows stay the prose surface they are while the object beside them
 * becomes the parsed one (spec/cli.md, *`flume status --json` carries the
 * same facts*).
 */
describe('flume status — the listing as one ordered block (spec/cli.md "flume status owes exactly this")', () => {
  it("flume status prints every row of the text listing in the order the CLI page states", async () => {
    const repo = await makeScratchRepo("flume-status-listing-order-", "main");
    const flumeDir = join(repo.dir, ".flume");
    const holderRoot = join(repo.dir, "holder-root");
    const runStart = Date.now() - 60_000;
    const claim = await acquireTipClaim(repo.dir, "refs/heads/main", holderRoot);
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      // Row 1, both ends of the baton.
      await mkdir(awakeDir(flumeDir), { recursive: true });
      await writeFile(join(awakeDir(flumeDir), "probe"), "", "utf8");
      await mkdir(heldDir(flumeDir), { recursive: true });
      await writeFile(join(heldDir(flumeDir), "builder"), "", "utf8");
      // Row 2 and row 8's window: the vitest worker plays the supervisor.
      await writeFile(
        loopLockPath(flumeDir),
        renderPidClaim(process.pid, new Date(runStart)),
        "utf8",
      );
      // Row 3, through the writer every supervised run ends with.
      writeRunEnd(flumeDir, { reason: "hibernation" }, new Date(runStart - 1));
      // Row 4.
      await writeFile(stopFlagPath(flumeDir), "", "utf8");
      // Row 6: a goal with one work entry, and one entry gated on a capability
      // this chain asserts none of.
      await seedQueue(resolvePendingDir(flumeDir), [
        {
          tag: "G-ONE",
          gate: { kind: "open" },
          kind: "group",
          files: { new: [], edit: [], retire: [] },
        },
        {
          tag: "W-ONE",
          gate: { kind: "open" },
          kind: "work",
          parent: "G-ONE",
          files: {
            new: [],
            edit: [{ path: "src/one.ts", description: "one" }],
            retire: [],
          },
        },
        {
          tag: "GATED",
          gate: { kind: "requiresCapability", capability: "docker-host" },
          dependsOnForks: [],
          files: {
            new: [],
            edit: [{ path: "src/gated.ts", description: "gated" }],
            retire: [],
          },
        },
      ]);
      await exec("git", ["add", "-A"], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "file the queue"], {
        cwd: repo.dir,
      });
      // Row 7.
      await mkdir(join(flumeDir, "friction"), { recursive: true });
      await writeFile(join(flumeDir, "friction", "note.md"), "a note\n", "utf8");
      // Row 8's rows, dated inside the run's window.
      await writeTickVerdict(flumeDir, {
        phaseName: "probe",
        tags: [],
        committed: true,
        gateResults: [],
        shippedTags: [],
        mergeOutcomes: [],
        invocations: [
          {
            promptPath: "rendered-prompts/probe.md",
            uncommittedTracked: [],
            turns: 4,
            durationMs: 1_000,
            costUsd: 0.5,
          },
        ],
        timings: [],
        summary: "probe: one tick",
        headSha: "0".repeat(40),
        at: new Date(runStart + 1_000).toISOString(),
      });

      const r = await runCliStreams(repo.dir, ["status"]);

      expect(r.code, r.stderr).toBe(0);
      const rows = r.stdout.split("\n").filter((line) => line !== "");
      // The whole listing, in order. Each row is matched on its own frame, so
      // a row that moved reds here naming the position it took.
      const expected: readonly RegExp[] = [
        /^awake: probe$/,
        /^held: builder$/,
        new RegExp(`^supervisor pid ${process.pid} live$`),
        /^last run end: hibernation at \d{4}-\d{2}-\d{2}T\S+$/,
        new RegExp(
          `^${stopFlagPath(flumeDir).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} present: the running supervisor will finish its in-flight tick and end the run$`,
        ),
        new RegExp(
          `^tip claimed by pid ${process.pid} for ${holderRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
        ),
        /^pending: 3$/,
        /^friction: 1 note\(s\) await routing$/,
        /^GATED: skipped — missing capability "docker-host"$/,
        /^agent usage this run: probe ×1 .* — 0 agents started with no usage row yet, spend this total does not carry$/,
        /^goal G-ONE: work W-ONE; stood \S+/,
        /^flow: median filing→ship .*; longest ready wait .*; failed merges per ship .*$/,
      ];
      // Vacuity: the listing really printed a row per frame, so no frame below
      // is matched against a listing that ended early.
      expect(rows).toHaveLength(expected.length);
      for (const [at, frame] of expected.entries()) {
        expect(rows[at], `row ${at + 1} of ${rows.length}: ${rows.join(" | ")}`).toMatch(
          frame,
        );
      }
    } finally {
      claim.release();
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});
