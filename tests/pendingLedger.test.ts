/**
 * The pending ledger's relocation check (`isPendingRelocated`,
 * `src/pendingLedger.ts`) — the one fact the ledger's reads and its rewrite
 * both turn on, and the one this module decides for itself rather than being
 * handed.
 *
 * What the module's other context-taking calls *return* is exercised
 * end-to-end through a real tick in the dispatcher suite (its parts are named in `tests/helpers/dispatcherSuite.ts`),
 * because what they read is a committed tip and what they write is a harness commit. This
 * one is a pure verdict over two paths, so it is pinned where it is decided:
 * against `computeStateRootRel` (`src/paths.ts`), which answers the same
 * question about the state root the ledger sits under. The two must agree —
 * a ledger the dispatcher reports as in-tree while the rewrite treats it as
 * an out-of-tree dock would write the queue to disk and commit nothing, and
 * the next tick would dispatch off a tip that never moved.
 *
 * Beside it, the one chain-less read (`readPendingLoose`): it takes bare
 * paths because it runs where no chain resolved, so it is driven directly
 * here rather than through a tick — and under both, the listing's own absence
 * verdict (`readQueueOnDisk`), which decides whether a tick dispatches at all
 * and so is pinned against the one input an errno cannot classify portably.
 *
 * And beside both, what this module's reports **name** — the tolerant read's
 * two degrades, the strict read's refusal, and the decide-read's rethrow.
 * Each is a report about the chain's own queue, so each is pinned here over a
 * declared directory that is not the default one, where a hand-spelled name
 * shows up as a lie rather than as a coincidence.
 */

import { existsSync, rmSync, symlinkSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { Logger } from "../src/log.ts";
import { computeStateRootRel, resolvePendingDir } from "../src/paths.ts";
import { currentRefPath, gitCommonDir, tipClaimPath } from "../src/git.ts";
import {
  commitPendingUpdate,
  isPendingRelocated,
  readPendingForDecision,
  readPendingLoose,
  readPendingTolerant,
  readQueueAtRef,
  readQueueOnDisk,
  type PendingLedgerContext,
} from "../src/pendingLedger.ts";
import { entryFileName, PendingParseFailure } from "../src/PendingSchema.ts";
import { denyDirectory } from "./helpers/denial.ts";
import { silent } from "./helpers/dispatcherFixture.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { makeScratchRepo } from "./helpers/scratchRepo.ts";
import { SPAWN_BUDGET_MS, exec, gitOut } from "./helpers/subprocess.ts";

// The strict-refusal cases below seed a real repository, so this file starts
// processes and declares the lane's one budget — cases and hooks alike — once
// here rather than inheriting the runner's default (`SPAWN_BUDGET_MS`,
// `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/**
 * What a sibling committing *during* a queue read is, in the one place the
 * window exists: between the listing and the file reads `readQueueAtRef`
 * composes. Set by the straddle case below, fired once, cleared on the way
 * through — a real commit into the repository under read, so the tip moves
 * the way a fanout sibling's does rather than by a stubbed answer.
 *
 * Partial mock over the git module the ledger reads through, the
 * `tests/worktrees.test.ts` shape: every export is the real one, and the one
 * call whose *timing* is the property announces itself on the way past. Every
 * other case in this file runs against unchanged behaviour.
 */
let onListing: (() => Promise<void>) | undefined;

vi.mock("../src/git.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/git.ts")>();
  return {
    ...actual,
    listTreeBlobNames: async (
      ...args: Parameters<typeof actual.listTreeBlobNames>
    ) => {
      const names = await actual.listTreeBlobNames(...args);
      const fire = onListing;
      onListing = undefined;
      if (fire !== undefined) await fire();
      return names;
    },
  };
});

const REPO = join("/", "tmp", "flume-ledger-repo");

/** The five fields a read takes; only two of them decide this verdict. */
function ctx(pendingDir: string): PendingLedgerContext {
  return {
    repoRoot: REPO,
    flumeDir: REPO,
    pendingDir,
    entryExtension: undefined,
    log: silent,
  };
}

describe(
  "pendingLedger — isPendingRelocated agrees with computeStateRootRel " +
    '(.claude/rules/engineering.md "The fix lands at the mechanism")',
  () => {
    it("agrees with computeStateRootRel on a relocated (out-of-tree) pendingDir", () => {
      const dock = join("/", "tmp", "flume-ledger-dock");
      const pendingDir = join(dock, "plan", "pending");
      expect(computeStateRootRel(REPO, pendingDir)).toBeUndefined();
      expect(isPendingRelocated(ctx(pendingDir))).toBe(true);
    });

    it("agrees with computeStateRootRel on a normal in-tree pendingDir", () => {
      const pendingDir = join(REPO, ".flume", "plan", "pending");
      expect(computeStateRootRel(REPO, pendingDir)).toBeDefined();
      expect(isPendingRelocated(ctx(pendingDir))).toBe(false);
    });
  },
);

/**
 * The listing's absence verdict, proven by descent rather than read off the
 * errno the read raised (`readQueueOnDisk`, `src/pendingLedger.ts`). An
 * obstructed ancestor is spelled `ENOENT` on win32 and `ENOTDIR` on posix
 * (`.claude/rules/platform-facts.md`, *win32 reports a path through a
 * non-directory as not found*), so a listing keying its silent arm on the
 * errno reports an unreachable queue as *nothing pending* on exactly one host
 * — and every phase then dispatches over a queue it never resolved.
 *
 * The parent is denied on purpose, which that same page admits for this one
 * reader: the descent is exercised by an obstructed *ancestor* and by nothing
 * else. A plain file denies structurally, so this runs on every host rather
 * than riding `chmod`, which denies nothing on win32
 * (`tests/helpers/denial.ts`).
 */
describe("readQueueOnDisk — the absence verdict is proven, not read off an errno", () => {
  it("reading the pending queue under a path obstructed by a plain file refuses naming the queue", async () => {
    const root = await mkTempDir("flume-queue-obstructed-");
    try {
      const stateRoot = join(root, ".flume");
      const pendingDir = resolvePendingDir(stateRoot);
      const above = dirname(pendingDir);
      await mkdir(stateRoot, { recursive: true });

      // The reading the obstruction has to change. A bare state root is the
      // absent queue, and absent is the silent arm — so a refusal below is
      // the plain file talking and not a listing that throws at every root
      // (`.claude/rules/engineering.md`, *A green verdict is proven
      // non-vacuous*).
      expect(readQueueOnDisk(stateRoot, pendingDir)).toBeNull();

      denyDirectory(above);
      // The obstruction really is an ancestor, and the leaf really is the one
      // a single stat cannot classify: present to the descent, absent to a
      // bare probe.
      expect(existsSync(above)).toBe(true);
      expect(existsSync(pendingDir)).toBe(false);

      let message: string | undefined;
      try {
        readQueueOnDisk(stateRoot, pendingDir);
      } catch (err) {
        message = (err as Error).message;
      }
      // By name: the queue, and the rung an operator has to go fix — not the
      // leaf that was asked for, and never an empty queue.
      expect(message).toBe(
        `[flume] pending queue is unreadable: ${above} is present but is not a directory`,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

/**
 * `readPendingLoose` is the one probe `flume status` reads its count
 * through, and the split it gives a failed read is the whole claim: absent
 * is the empty queue, anything else escapes rather than reading as empty
 * (`.claude/rules/engineering.md`, "Loud or nothing").
 */
describe("readPendingLoose — the ENOENT/other split", () => {
  it("an absent pending directory reads as nothing pending", async () => {
    const dir = await mkTempDir("flume-loose-absent-");
    try {
      const pendingDir = join(dir, "plan", "pending");
      expect(readPendingLoose(dir, pendingDir)).toEqual({
        ok: true,
        entries: [],
        errors: [],
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("readPendingLoose rethrows a non-ENOENT listing failure instead of reading it as absent — existsSync collapses any stat error, not just ENOENT, to false (JOB-READPENDINGLOOSE-NARROW-ENOENT)", async () => {
    const dir = await mkTempDir("flume-loose-denied-");
    try {
      const pendingDir = join(dir, "plan", "pending");
      await mkdir(pendingDir, { recursive: true });
      // Non-vacuity: the queue reads before it is denied.
      expect(readPendingLoose(dir, pendingDir).ok).toBe(true);

      // Deny the queue directory structurally (`tests/helpers/denial.ts`):
      // the path is still there to a stat, and the listing fails ENOTDIR —
      // not ENOENT (`.claude/rules/engineering.md`, "Loud or nothing").
      // Denying the *parent* would not arm this on every host: win32 reports
      // a path through a non-directory as ENOENT, so the gate would take its
      // absent arm there (`tests/helpers/denial.ts`, *deny the exact path*).
      denyDirectory(pendingDir);

      let caught: NodeJS.ErrnoException | undefined;
      try {
        readPendingLoose(dir, pendingDir);
      } catch (err) {
        caught = err as NodeJS.ErrnoException;
      }
      expect(caught).toBeDefined();
      expect(caught?.code).not.toBe("ENOENT");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a *.json directly under the pending directory is an entry and a subdirectory is not walked", async () => {
    const dir = await mkTempDir("flume-loose-listing-");
    try {
      const pendingDir = join(dir, "plan", "pending");
      const sidecar = join(pendingDir, "drafts");
      await mkdir(sidecar, { recursive: true });
      const entry = (tag: string) =>
        JSON.stringify({
          tag,
          gate: { kind: "open" },
          files: { new: [], edit: [], retire: [] },
        });

      await writeFile(join(pendingDir, entryFileName("TOP-LEVEL")), entry("TOP-LEVEL"));
      // Beside the entries and never read as one: not a `*.json`, so the
      // listing skips it rather than refusing over it.
      await writeFile(join(pendingDir, ".gitkeep"), "");
      await writeFile(join(pendingDir, "NOTES.md"), "not an entry\n");
      // One level down. A valid entry by its bytes, so if the walk descended
      // the queue would read two — and the sidecar's own name ends in
      // `.json` too, so a listing that filtered by suffix without asking what
      // the row *is* would read the directory itself as an entry.
      await writeFile(join(sidecar, entryFileName("NESTED")), entry("NESTED"));
      await mkdir(join(pendingDir, "archive.json"), { recursive: true });

      const result = readPendingLoose(dir, pendingDir);
      expect({ ok: result.ok, errors: result.errors }).toEqual({
        ok: true,
        errors: [],
      });
      expect(result.entries.map((e) => e.tag)).toEqual(["TOP-LEVEL"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The tolerant read is the one reader here that **narrates** — every way it
 * can fail degrades to `[]` with a warn, and that warn is the only place an
 * operator learns the queue they are looking at came back empty for a reason
 * (`src/pendingLedger.ts`, `readPendingTolerant`). A chain declares where its
 * ledger lives, so the announcement names what the chain declared rather than
 * the directory this repo happens to use
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*).
 *
 * Denied structurally rather than by a mode, so no arm rests on a permission
 * bit (`tests/helpers/denial.ts`). Posix-declared, because the read arm needs
 * an entry the listing names and nothing can open: a directory at that name
 * is a subdirectory the listing skips by contract, so a self-referential
 * symlink is the only shape left. Why that host and what it costs is the
 * ledger's (`tests/helpers/host-declarations.json`).
 */
describe.runIf(process.platform !== "win32")(
  "readPendingTolerant — what a degrade announces",
  () => {
  it("a tolerant read's listing, read and parse warns each name the chain's declared pending directory", async () => {
    const repoRoot = await mkTempDir("flume-tolerant-warns-");
    try {
      // Neither the default name nor the default dock: this chain declared
      // `queue/ledger`, and that is the only spelling any of the
      // announcements below may carry.
      const pendingDir = join(repoRoot, "queue", "ledger");
      const declared = "queue/ledger";
      await mkdir(pendingDir, { recursive: true });

      const warns: string[] = [];
      const log: Logger = {
        info: () => {},
        warn: (line) => warns.push(line),
        error: () => {},
      };
      const ctx: PendingLedgerContext = {
        repoRoot,
        flumeDir: repoRoot,
        pendingDir,
        entryExtension: undefined,
        log,
      };

      // Non-vacuity: the declared ledger reads clean and announces nothing,
      // so each warn below is the arm above it talking
      // (`.claude/rules/engineering.md`, *A green verdict is proven
      // non-vacuous*).
      expect(await readPendingTolerant(ctx)).toEqual([]);
      expect(warns).toEqual([]);

      // Listing arm: a plain file where the directory is listed refuses with
      // a non-ENOENT disposition on every host.
      denyDirectory(pendingDir);
      expect(await readPendingTolerant(ctx)).toEqual([]);

      // Read arm: the directory lists, and an entry it names cannot be read
      // — ELOOP at the read path and never at its parent. Not a permission
      // bit, and not a directory either: the listing skips a subdirectory by
      // contract, so it would never reach the read this arm is about.
      await rm(pendingDir, { recursive: true, force: true });
      await mkdir(pendingDir, { recursive: true });
      symlinkSync(
        entryFileName("SOME-TAG"),
        join(pendingDir, entryFileName("SOME-TAG")),
      );
      expect(await readPendingTolerant(ctx)).toEqual([]);

      // Parse arm: readable, and not the entry the schema takes.
      rmSync(join(pendingDir, entryFileName("SOME-TAG")));
      await writeFile(
        join(pendingDir, entryFileName("SOME-TAG")),
        "{}",
        "utf8",
      );
      expect(await readPendingTolerant(ctx)).toEqual([]);

      expect(warns).toHaveLength(3);
      const [listWarn, readWarn, parseWarn] = warns as [string, string, string];
      expect(listWarn).toContain(`${declared} could not be read`);
      expect(readWarn).toContain(`${declared} could not be read`);
      expect(parseWarn).toContain(`${declared} failed to parse`);
      } finally {
        await rm(repoRoot, { recursive: true, force: true });
      }
    });
  },
);

/**
 * The strict read is the one that refuses, and a refusal is read by an
 * operator with nothing but its own sentence to go on — so the file it names
 * has to be the file the chain declared
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*). Two ways it reaches one: bare, from
 * `commitPendingUpdate`'s rewrite read, and re-thrown with the fence verdict
 * behind it, from `readPendingForDecision`.
 *
 * Driven over a real repository on a declared `queue/ledger`, because
 * the strict read resolves the committed tip rather than the tree
 * (spec/pending.md, "Dispatch reads come from the tip, not the tree"): a
 * corruption only this read can see is one that is committed, and a ledger at
 * the default dock would let a hand-spelled name read as a coincidence.
 */
describe("readPending — what a strict refusal names", () => {
  it("a strict pending read's parse refusal names the chain's declared ledger path", async () => {
    const repo = await makeScratchRepo("flume-strict-refusal-", "main");
    try {
      const pendingDir = join(repo.dir, "queue", "ledger");
      const declared = "queue/ledger";
      await mkdir(pendingDir, { recursive: true });
      const entryPath = join(pendingDir, entryFileName("SOME-TAG"));
      await writeFile(
        entryPath,
        JSON.stringify({
          tag: "SOME-TAG",
          gate: { kind: "open" },
          files: { new: [], edit: [], retire: [] },
        }) + "\n",
        "utf8",
      );
      await exec("git", ["add", "."], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "ledger"], { cwd: repo.dir });

      const ctx: PendingLedgerContext = {
        repoRoot: repo.dir,
        flumeDir: repo.dir,
        pendingDir,
        entryExtension: undefined,
        log: silent,
      };

      // Non-vacuity: the committed ledger parses, the rewrite read reaches
      // its own no-op answer, and that answer already spells the declared
      // path — so the refusal below is the corruption talking rather than the
      // fixture (`.claude/rules/engineering.md`, *A green verdict is proven
      // non-vacuous*).
      expect((await commitPendingUpdate(ctx, [], [], [])).path).toBe(declared);

      // Committed, not just written: the tree is what the tolerant read sees,
      // and the tip is what this one does.
      await writeFile(entryPath, "{}\n", "utf8");
      await exec("git", ["commit", "-q", "-am", "corrupt the ledger"], {
        cwd: repo.dir,
      });

      let caught: unknown;
      try {
        await commitPendingUpdate(ctx, [], [], []);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PendingParseFailure);
      expect((caught as Error).message).toMatch(
        /^queue\/ledger failed to parse \(\d+ error\(s\)\)/,
      );
      // The file, not just the directory: a producer repairing the queue
      // opens exactly the entry that did not resolve (`spec/pending.md`,
      // *The ledger is a directory — one entry per file*).
      expect((caught as Error).message).toContain(
        `[${entryFileName("SOME-TAG")}]`,
      );
    } finally {
      await repo.cleanup();
    }
  });

  it("the decide-read's rethrow names the declared ledger path beside its fence verdict", async () => {
    const repo = await makeScratchRepo("flume-decide-refusal-", "main");
    try {
      const pendingDir = join(repo.dir, "queue", "ledger");
      const declared = "queue/ledger";
      await mkdir(pendingDir, { recursive: true });
      await writeFile(
        join(pendingDir, entryFileName("SOME-TAG")),
        "{}\n",
        "utf8",
      );
      await exec("git", ["add", "."], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "an unparseable ledger"], {
        cwd: repo.dir,
      });

      const ctx: PendingLedgerContext = {
        repoRoot: repo.dir,
        flumeDir: repo.dir,
        pendingDir,
        entryExtension: undefined,
        log: silent,
      };

      // Non-vacuity: the queue's own writer gets the same failure handed to it
      // as a tick fact, so the ledger really is unparseable and the fence
      // verdict is the only thing that splits the two reads
      // (`.claude/rules/engineering.md`, *A green verdict is proven
      // non-vacuous*).
      const asWriter = await readPendingForDecision(ctx, {
        name: "plan",
        writablePaths: ["queue/**"],
      });
      expect(asWriter.queueParseFailure?.path).toBe(declared);
      expect([
        ...new Set(asWriter.queueParseFailure?.errors.map((e) => e.file)),
      ]).toEqual([entryFileName("SOME-TAG")]);

      let caught: unknown;
      try {
        await readPendingForDecision(ctx, {
          name: "build",
          writablePaths: ["src/**"],
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PendingParseFailure);
      const message = (caught as Error).message;
      expect(message).toMatch(
        /^queue\/ledger failed to parse \(\d+ error\(s\)\)/,
      );
      // The fence verdict is over the files a repair would write, not over
      // the directory: the glob a producer declares admits the entry files
      // and never the directory's own path.
      expect(message).toContain(
        `'build' does not declare ${declared}/${entryFileName("SOME-TAG")} writable`,
      );
    } finally {
      await repo.cleanup();
    }
  });

  /**
   * The same fact, off the error rather than out of its message. A chain's
   * gate reaches this class through `FlumeApi.PendingParseFailure`
   * (`src/flumeApi.ts`), and without the field its only way to the path is a
   * regex over prose the engine wrote — the twin `QueueParseFailure` hands
   * its reader a field, and this is the same fact on the throwing side
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*).
   *
   * Both constructions are read: the bare refusal `commitPendingUpdate`'s
   * rewrite read raises, and the one `readPendingForDecision` re-throws with
   * its fence verdict behind it.
   */
  it("a strict pending read's parse refusal carries the chain's declared ledger path on the error", async () => {
    const repo = await makeScratchRepo("flume-refusal-field-", "main");
    try {
      const pendingDir = join(repo.dir, "queue", "ledger");
      const declared = "queue/ledger";
      await mkdir(pendingDir, { recursive: true });
      await writeFile(
        join(pendingDir, entryFileName("SOME-TAG")),
        "{}\n",
        "utf8",
      );
      await exec("git", ["add", "."], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "an unparseable ledger"], {
        cwd: repo.dir,
      });

      const ctx: PendingLedgerContext = {
        repoRoot: repo.dir,
        flumeDir: repo.dir,
        pendingDir,
        entryExtension: undefined,
        log: silent,
      };

      let bare: unknown;
      try {
        await commitPendingUpdate(ctx, [], [], []);
      } catch (err) {
        bare = err;
      }
      expect(bare).toBeInstanceOf(PendingParseFailure);
      // Non-vacuity: the refusal really carries the parse's own errors, so
      // the path below is read off a failure that happened rather than off a
      // constructed stand-in (`.claude/rules/engineering.md`, *A green
      // verdict is proven non-vacuous*).
      expect((bare as PendingParseFailure).errors.length).toBeGreaterThan(0);
      expect((bare as PendingParseFailure).path).toBe(declared);

      let rethrown: unknown;
      try {
        await readPendingForDecision(ctx, {
          name: "build",
          writablePaths: ["src/**"],
        });
      } catch (err) {
        rethrown = err;
      }
      expect(rethrown).toBeInstanceOf(PendingParseFailure);
      expect((rethrown as PendingParseFailure).errors.length).toBeGreaterThan(
        0,
      );
      expect((rethrown as PendingParseFailure).path).toBe(declared);
    } finally {
      await repo.cleanup();
    }
  });
});

/**
 * And the refusal a queue earns as a *whole* listing rather than file by file
 * (`spec/pending.md`, *The queue is a forest*): every entry here parses on its
 * own, so the only thing that can refuse the read is the forest the files add
 * up to — and the ledger's own promise is that a producer is told which file
 * to open (*The ledger is a directory — one entry per file*).
 *
 * Driven through the strict read over a real committed queue, because that is
 * the read whose refusal a tick acts on.
 */
describe("the strict read refuses a broken forest, by file", () => {
  it("a forest refusal names the file the offending entry lives in", async () => {
    const repo = await makeScratchRepo("flume-forest-refusal-", "main");
    try {
      const pendingDir = join(repo.dir, "queue", "ledger");
      await mkdir(pendingDir, { recursive: true });
      const entry = (
        tag: string,
        extra: Record<string, unknown>,
      ): Record<string, unknown> => ({
        tag,
        gate: { kind: "open" },
        files: { new: [], edit: [], retire: [] },
        ...extra,
      });
      // Two entries, each valid on its own, and only the second breaks a rule
      // the whole queue keeps: its parent names no entry in the listing.
      for (const one of [
        entry("SOUND-WORK", {}),
        entry("ADRIFT-STEP", { kind: "step", parent: "NO-SUCH-WORK" }),
      ]) {
        await writeFile(
          join(pendingDir, entryFileName(one.tag as string)),
          JSON.stringify(one, null, 2) + "\n",
          "utf8",
        );
      }
      await exec("git", ["add", "."], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "a queue with a broken forest"], {
        cwd: repo.dir,
      });

      const ctx: PendingLedgerContext = {
        repoRoot: repo.dir,
        flumeDir: repo.dir,
        pendingDir,
        entryExtension: undefined,
        log: silent,
      };

      let caught: unknown;
      try {
        await commitPendingUpdate(ctx, [], [], []);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PendingParseFailure);
      const errors = (caught as PendingParseFailure).errors;
      // The file the repair opens — the offending entry's own, and not the
      // sound one beside it, which is the whole point of a per-file queue.
      expect(errors.map((e) => e.file)).toEqual([
        entryFileName("ADRIFT-STEP"),
      ]);
      expect(errors[0]?.path).toBe("parent");
      expect(errors[0]?.message).toContain("NO-SUCH-WORK");

      // Non-vacuity: with the entry its parent names present, the same two
      // files plus one read clean — so what refused above was the forest and
      // not the fixture's shape.
      await writeFile(
        join(pendingDir, entryFileName("NO-SUCH-WORK")),
        JSON.stringify(entry("NO-SUCH-WORK", {}), null, 2) + "\n",
        "utf8",
      );
      await exec("git", ["add", "."], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "the parent it names"], {
        cwd: repo.dir,
      });
      await expect(commitPendingUpdate(ctx, [], [], [])).resolves.toMatchObject(
        { exit: "nothing-to-write" },
      );
    } finally {
      await repo.cleanup();
    }
  });
});

/**
 * And beside the refusals, what the rewrite reports about its **own** call.
 *
 * Three of `commitPendingUpdate`'s four exits write no commit, so "did this
 * call land one" is a fact only the branch that took itself holds — the caller
 * reading the tip before and after would be reading a ref every other producer
 * in the repository can move in the same window
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*). Driven over a real repository on a declared `queue/ledger`,
 * like the refusals above: the landing exit is a git commit, and a fixture
 * that never commits cannot tell the sha it reports from the tip it read.
 */
describe("commitPendingUpdate — the commit it reports is the one it wrote", () => {
  it("the pending-ledger rewrite names the ledger commit it landed", async () => {
    const repo = await makeScratchRepo("flume-ledger-reports-", "main");
    try {
      const pendingDir = join(repo.dir, "queue", "ledger");
      await mkdir(pendingDir, { recursive: true });
      const entryFile = entryFileName("SHIP-ONE");
      await writeFile(
        join(pendingDir, entryFile),
        JSON.stringify(
          {
            tag: "SHIP-ONE",
            gate: { kind: "open" },
            files: { new: [], edit: [], retire: [] },
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
      await exec("git", ["add", "."], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "ledger"], { cwd: repo.dir });

      const ctx: PendingLedgerContext = {
        repoRoot: repo.dir,
        flumeDir: repo.dir,
        pendingDir,
        entryExtension: undefined,
        log: silent,
      };

      // Non-vacuity: the tip this call starts from, and the entry it has to
      // retire to reach the landing exit at all. Without the entry the rewrite
      // takes its no-op exit and the assertion below would pass over a call
      // that never committed (`.claude/rules/engineering.md`, *A green verdict
      // is proven non-vacuous*).
      const before = await gitOut(repo.dir, ["rev-parse", "HEAD"]);
      expect(
        await gitOut(repo.dir, ["ls-tree", "--name-only", "HEAD", "queue/ledger/"]),
      ).toContain(entryFile);

      const landed = await commitPendingUpdate(ctx, ["SHIP-ONE"], [], []);

      // The claim: the rewrite says which commit it wrote. Not "the tip after
      // the call" — the sha it names is the ledger commit itself, which git
      // confirms by its subject and by the entry file it removed.
      expect(landed.commitSha).toMatch(/^[0-9a-f]{40}$/);
      expect(landed.commitSha).not.toBe(before);
      expect(
        await gitOut(repo.dir, ["log", "-1", "--format=%s", landed.commitSha!]),
      ).toBe("chore(flume): ship SHIP-ONE");
      expect(
        await gitOut(repo.dir, [
          "show",
          "--name-only",
          "--format=",
          landed.commitSha!,
        ]),
      ).toContain(`queue/ledger/${entryFile}`);

      // The other half of the same fact, over the exit that writes nothing:
      // the same shipped tag again is a no-op now, and a foreign commit lands
      // on trunk first — so the tip has moved, and a rewrite reporting the tip
      // it can read would hand back that foreign sha as its own.
      await writeFile(join(repo.dir, "other.txt"), "foreign\n", "utf8");
      await exec("git", ["add", "other.txt"], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "a foreign producer's commit"], {
        cwd: repo.dir,
      });
      const foreign = await gitOut(repo.dir, ["rev-parse", "HEAD"]);
      expect(foreign).not.toBe(landed.commitSha);

      const noop = await commitPendingUpdate(ctx, ["SHIP-ONE"], [], []);
      expect(noop.exit).toBe("nothing-to-write");
      expect(noop.commitSha).toBeUndefined();
      // …and the tip really did move under it, so the `undefined` above is the
      // exit talking rather than a quiet repository.
      expect(await gitOut(repo.dir, ["rev-parse", "HEAD"])).toBe(foreign);
    } finally {
      await repo.cleanup();
    }
  });

  /**
   * And the other half: *which* way out it took when it took none of the
   * committing one. The three no-commit exits leave the queue in three
   * different states — already current and untouched, refused and untouched,
   * freshly written to a dock git cannot see — and a caller reading the sha
   * alone sees one `undefined` across all three, so the merge stage's operator
   * lines had to guess (`.claude/rules/engineering.md`, *A fact the engine
   * holds is reported, never rediscovered*).
   *
   * Each exit is driven over a real repository, and each is proven by the disk
   * state that distinguishes it from its siblings rather than by the report
   * alone.
   */
  it("the pending-ledger rewrite states which no-commit exit it took", async () => {
    const repo = await makeScratchRepo("flume-ledger-exits-", "main");
    const dock = await mkTempDir("flume-ledger-dock-");
    try {
      const pendingDir = join(repo.dir, "queue", "ledger");
      await mkdir(pendingDir, { recursive: true });
      const entryFile = entryFileName("SHIP-ONE");
      const entry =
        JSON.stringify(
          {
            tag: "SHIP-ONE",
            gate: { kind: "open" },
            files: { new: [], edit: [], retire: [] },
          },
          null,
          2,
        ) + "\n";
      await writeFile(join(pendingDir, entryFile), entry, "utf8");
      await exec("git", ["add", "."], { cwd: repo.dir });
      await exec("git", ["commit", "-q", "-m", "ledger"], { cwd: repo.dir });

      const inTree: PendingLedgerContext = {
        repoRoot: repo.dir,
        flumeDir: repo.dir,
        pendingDir,
        entryExtension: undefined,
        log: silent,
      };

      // (1) Nothing to write: a tag the fresh re-read of the queue no longer
      // carries. Non-vacuity — the queue this call reads is populated, so the
      // exit is "this rewrite changes nothing" and not "there is no queue".
      const before = await gitOut(repo.dir, ["rev-parse", "HEAD"]);
      expect(
        await gitOut(repo.dir, ["ls-tree", "--name-only", "HEAD", "queue/ledger/"]),
      ).toContain(entryFile);
      const current = await commitPendingUpdate(inTree, ["SHIPPED-LAST-WAVE"], [], []);
      expect(current.exit).toBe("nothing-to-write");
      expect(current.commitSha).toBeUndefined();
      // Untouched on both surfaces — this exit's own disk state, and what tells
      // it from the dock below, which writes.
      expect(existsSync(join(pendingDir, entryFile))).toBe(true);
      expect(await gitOut(repo.dir, ["rev-parse", "HEAD"])).toBe(before);

      // (2) Tip claimed: a live foreign pid on the ref this repo is on. The
      // vitest worker plays the holder, as the wave's own tip-claim case does
      // (`tests/DispatcherMerge.test.ts`) — this context declares no
      // `ownTipClaimPid`, so a live pid reads as a concurrent engine instance.
      const ref = await currentRefPath(repo.dir);
      expect(ref.kind).toBe("ref");
      const claim = tipClaimPath(
        await gitCommonDir(repo.dir),
        ref.kind === "ref" ? ref.path : "",
      );
      await mkdir(dirname(claim), { recursive: true });
      await writeFile(claim, String(process.pid), "utf8");
      let claimed;
      try {
        claimed = await commitPendingUpdate(inTree, ["SHIP-ONE"], [], []);
      } finally {
        rmSync(claim, { force: true });
      }
      expect(claimed.exit).toBe("tip-claimed");
      expect(claimed.commitSha).toBeUndefined();
      // Refused before the writes, so the entry this call would have retired
      // is still on disk — and the same shipped tag under no claim commits
      // below, which is what proves the claim was what refused it.
      expect(existsSync(join(pendingDir, entryFile))).toBe(true);
      expect(await gitOut(repo.dir, ["rev-parse", "HEAD"])).toBe(before);

      // (3) Dock outside the repo: the same rewrite over a queue git cannot
      // name. It writes, and it commits nothing.
      const dockPending = join(dock, "plan", "pending");
      await mkdir(dockPending, { recursive: true });
      await writeFile(join(dockPending, entryFile), entry, "utf8");
      const relocated: PendingLedgerContext = {
        repoRoot: repo.dir,
        flumeDir: dock,
        pendingDir: dockPending,
        entryExtension: undefined,
        log: silent,
      };
      expect(isPendingRelocated(relocated)).toBe(true);
      const docked = await commitPendingUpdate(relocated, ["SHIP-ONE"], [], []);
      expect(docked.exit).toBe("dock-outside-repo");
      expect(docked.commitSha).toBeUndefined();
      // The write this exit made, which is exactly what "nothing to write"
      // above did not do — so the two are told apart on disk, not only in the
      // word each reported.
      expect(existsSync(join(dockPending, entryFile))).toBe(false);
      expect(await gitOut(repo.dir, ["rev-parse", "HEAD"])).toBe(before);

      // And the committing exit says so in the same vocabulary: the in-tree
      // queue, no claim, the tag it really carries.
      const landed = await commitPendingUpdate(inTree, ["SHIP-ONE"], [], []);
      expect(landed.exit).toBe("committed");
      expect(landed.commitSha).toMatch(/^[0-9a-f]{40}$/);
      expect(await gitOut(repo.dir, ["rev-parse", "HEAD"])).toBe(landed.commitSha);
    } finally {
      await rm(dock, { recursive: true, force: true });
      await repo.cleanup();
    }
  });
});

/**
 * spec/pending.md "Dispatch reads come from the tip, not the tree" — *which*
 * tip, for a read that takes two git calls to make. The dispatch reads hand
 * `readQueueAtRef` the symbolic `HEAD`, and under fanout a sibling's ship
 * commit lands whenever it lands: field-paid, `show HEAD:<entry>` exited fatal
 * on a path `ls-tree HEAD` had named a moment earlier, and the wave died on a
 * queue that was never inconsistent at any commit.
 *
 * Deliberately top-level rather than inside a describe: this title is the
 * queue entry’s own `tests[]` line, matched on the full name.
 */
it("a queue read whose tip moves between the listing and the file reads returns the queue the listing's tip held", async () => {
  const repo = await makeScratchRepo("flume-queue-straddle-", "main");
  try {
    const declared = "queue/ledger";
    const pendingDir = join(repo.dir, "queue", "ledger");
    await mkdir(pendingDir, { recursive: true });
    const shipped = entryFileName("SHIPPED-MID-READ");
    const staying = entryFileName("STILL-QUEUED");
    const body = (tag: string) =>
      JSON.stringify({
        tag,
        gate: { kind: "open" },
        files: { new: [], edit: [], retire: [] },
      }) + "\n";
    await writeFile(join(pendingDir, shipped), body("SHIPPED-MID-READ"), "utf8");
    await writeFile(join(pendingDir, staying), body("STILL-QUEUED"), "utf8");
    await exec("git", ["add", "."], { cwd: repo.dir });
    await exec("git", ["commit", "-q", "-m", "two queued entries"], {
      cwd: repo.dir,
    });
    const listingTip = (await gitOut(repo.dir, ["rev-parse", "HEAD"])).trim();

    // The sibling: between the listing and the reads, one entry leaves the
    // queue and the branch moves. Exactly the wave-end rewrite another fanout
    // worker makes while this read is in flight.
    onListing = async () => {
      await exec("git", ["rm", "-q", "--", `${declared}/${shipped}`], {
        cwd: repo.dir,
      });
      await exec("git", ["commit", "-q", "-m", "ship SHIPPED-MID-READ"], {
        cwd: repo.dir,
      });
    };

    const files = await readQueueAtRef(repo.dir, "HEAD", declared);

    // Vacuity: the sibling really did commit mid-read, and the branch really
    // did move off the tip the listing was drawn from — without both, this
    // case is a plain queue read wearing a race’s title.
    expect(onListing).toBeUndefined();
    const movedTip = (await gitOut(repo.dir, ["rev-parse", "HEAD"])).trim();
    expect(movedTip).not.toBe(listingTip);

    // One tip for the whole read: the queue the listing’s tip held, content
    // and all. Pre-fix the second leg read the moved tip, where the listed
    // entry no longer exists, and its `raw` came back empty.
    expect(files?.map((f) => f.file)).toEqual([shipped, staying].sort());
    expect(files?.find((f) => f.file === shipped)?.raw).toBe(
      body("SHIPPED-MID-READ"),
    );
    expect(files?.find((f) => f.file === staying)?.raw).toBe(
      body("STILL-QUEUED"),
    );
  } finally {
    onListing = undefined;
    await repo.cleanup();
  }
});

/**
 * And the removal the forest owes beside a ship: a `group` leaves the queue in
 * the ledger commit that ships its last descendant (`spec/pending.md`, *The
 * queue is a forest*). A goal is not a thing a build session picks, so no
 * build commit ever retires one — the rewrite that retires what shipped is the
 * only writer that can, and it is the same rewrite, in the same commit, or an
 * organizer outlives the work it was organizing.
 *
 * Driven over a real repository on a declared `queue/ledger`, like every other
 * rewrite case in this file: "in the same commit" is a claim about a sha, and a
 * fixture that never commits cannot make it. Each case asserts the **whole**
 * queue the rewrite left behind rather than the one file its title is about —
 * a removal that also took a sibling's file would pass a narrower read
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */

/** One queued entry in the shape the rewrite's strict read admits. */
function forestEntry(
  tag: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    tag,
    gate: { kind: "open" },
    files: { new: [], edit: [], retire: [] },
    ...extra,
  };
}

/** Entry file names out of git's listing of the declared ledger directory. */
function ledgerNames(raw: string): string[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith(FOREST_LEDGER))
    .map((line) => line.slice(FOREST_LEDGER.length + 1))
    .sort();
}

const FOREST_LEDGER = "queue/ledger";

/**
 * A real repository carrying a committed forest under a declared
 * `queue/ledger`, the context the rewrite reads it through, and the two git
 * reads every case below judges by: the queue as the tip holds it now, and the
 * entry files one commit touched.
 */
async function seedForest(
  prefix: string,
  entries: readonly Record<string, unknown>[],
): Promise<{
  repo: { dir: string; cleanup: () => Promise<void> };
  ctx: PendingLedgerContext;
  queued: () => Promise<string[]>;
  touched: (sha: string) => Promise<string[]>;
  head: () => Promise<string>;
}> {
  const repo = await makeScratchRepo(prefix, "main");
  const pendingDir = join(repo.dir, ...FOREST_LEDGER.split("/"));
  await mkdir(pendingDir, { recursive: true });
  for (const entry of entries) {
    await writeFile(
      join(pendingDir, entryFileName(entry.tag as string)),
      JSON.stringify(entry, null, 2) + "\n",
      "utf8",
    );
  }
  await exec("git", ["add", "."], { cwd: repo.dir });
  await exec("git", ["commit", "-q", "-m", "a queued forest"], {
    cwd: repo.dir,
  });
  return {
    repo,
    ctx: {
      repoRoot: repo.dir,
      flumeDir: repo.dir,
      pendingDir,
      entryExtension: undefined,
      log: silent,
    },
    queued: async () =>
      ledgerNames(
        await gitOut(repo.dir, [
          "ls-tree",
          "--name-only",
          "HEAD",
          `${FOREST_LEDGER}/`,
        ]),
      ),
    touched: async (sha: string) =>
      ledgerNames(
        await gitOut(repo.dir, ["show", "--name-only", "--format=", sha]),
      ),
    head: async () => (await gitOut(repo.dir, ["rev-parse", "HEAD"])).trim(),
  };
}

it("the ledger commit that ships a group's last descendant removes the group's file", async () => {
  const forest = await seedForest("flume-ledger-group-last-", [
    forestEntry("THE-GOAL", { kind: "group" }),
    forestEntry("ITS-LAST-WORK", { parent: "THE-GOAL" }),
  ]);
  try {
    // Non-vacuity: the group and its descendant are both in the queue this
    // rewrite reads, so what the assertions below read is a removal rather
    // than a file that was never there.
    expect(await forest.queued()).toEqual([
      entryFileName("ITS-LAST-WORK"),
      entryFileName("THE-GOAL"),
    ]);
    const before = await forest.head();

    const landed = await commitPendingUpdate(
      forest.ctx,
      ["ITS-LAST-WORK"],
      [],
      [],
    );

    expect(landed.exit).toBe("committed");
    // Both files leave in the commit the rewrite reported — the shipped work
    // entry's and the goal it emptied, named by one sha.
    expect(await forest.touched(landed.commitSha!)).toEqual([
      entryFileName("ITS-LAST-WORK"),
      entryFileName("THE-GOAL"),
    ]);
    expect(await forest.queued()).toEqual([]);
    // …and that sha is the only commit this rewrite landed: the group's
    // removal rides the ship commit, never a second one behind it.
    expect(
      (
        await gitOut(forest.repo.dir, ["rev-list", "--count", `${before}..HEAD`])
      ).trim(),
    ).toBe("1");
  } finally {
    await forest.repo.cleanup();
  }
});

it("a group with a descendant still queued stays in the queue", async () => {
  const forest = await seedForest("flume-ledger-group-stays-", [
    forestEntry("THE-GOAL", { kind: "group" }),
    forestEntry("WORK-SHIPPED", { parent: "THE-GOAL" }),
    forestEntry("WORK-WAITING", { parent: "THE-GOAL" }),
    forestEntry("EMPTIED-GOAL", { kind: "group" }),
    forestEntry("WORK-LAST-OF-ITS-GOAL", { parent: "EMPTIED-GOAL" }),
  ]);
  try {
    const seeded = await forest.queued();
    expect(seeded).toHaveLength(5);

    // Two goals, one ship: the second goal's last descendant goes with it, and
    // the first goal's does not. The retirement beside it is this case's
    // non-vacuity — a green here is the rewrite keeping a goal it judged, not
    // a rewrite that retires no goal at all.
    const landed = await commitPendingUpdate(
      forest.ctx,
      ["WORK-SHIPPED", "WORK-LAST-OF-ITS-GOAL"],
      [],
      [],
    );

    expect(landed.exit).toBe("committed");
    expect(await forest.queued()).toEqual([
      entryFileName("THE-GOAL"),
      entryFileName("WORK-WAITING"),
    ]);
  } finally {
    await forest.repo.cleanup();
  }
});

it("a group whose last descendant is itself a group leaves in the same commit", async () => {
  const forest = await seedForest("flume-ledger-group-cascade-", [
    forestEntry("THE-GOAL", { kind: "group" }),
    forestEntry("THE-EPIC", { kind: "group", parent: "THE-GOAL" }),
    forestEntry("THE-WORK", { parent: "THE-EPIC" }),
  ]);
  try {
    expect(await forest.queued()).toHaveLength(3);
    const before = await forest.head();

    const landed = await commitPendingUpdate(forest.ctx, ["THE-WORK"], [], []);

    expect(landed.exit).toBe("committed");
    // The epic empties, and the goal the epic was the last of empties with it:
    // one commit takes the whole chain, so no organizer is left standing over
    // nothing and nothing is left orphaned under a parent that is gone.
    expect(await forest.touched(landed.commitSha!)).toEqual([
      entryFileName("THE-EPIC"),
      entryFileName("THE-GOAL"),
      entryFileName("THE-WORK"),
    ]);
    expect(await forest.queued()).toEqual([]);
    expect(
      (
        await gitOut(forest.repo.dir, ["rev-list", "--count", `${before}..HEAD`])
      ).trim(),
    ).toBe("1");
  } finally {
    await forest.repo.cleanup();
  }
});

it("a group left empty by a partial ship of its descendants stays in the queue", async () => {
  const forest = await seedForest("flume-ledger-group-partial-", [
    forestEntry("THE-GOAL", { kind: "group" }),
    forestEntry("THE-WORK", { parent: "THE-GOAL" }),
    forestEntry("A-STEP-LEFT-BEHIND", { kind: "step", parent: "THE-WORK" }),
    forestEntry("EMPTIED-GOAL", { kind: "group" }),
    forestEntry("WORK-LAST-OF-ITS-GOAL", { parent: "EMPTIED-GOAL" }),
  ]);
  try {
    expect(await forest.queued()).toHaveLength(5);

    // The shipped set names the work entry and not its step, so the goal's
    // only child leaves while a descendant of the goal stays queued. The set
    // is the caller's to compose — which tags a span ships is the phase's
    // account — and whatever it names, this rewrite is not the writer that
    // removes a goal from over an entry still in the queue.
    const landed = await commitPendingUpdate(
      forest.ctx,
      ["THE-WORK", "WORK-LAST-OF-ITS-GOAL"],
      [],
      [],
    );

    expect(landed.exit).toBe("committed");
    // No child left, a descendant left: the goal stays, and the goal beside it
    // whose subtree really is gone leaves in the same call — so the stay is a
    // verdict over the subtree and not a child count.
    expect(await forest.queued()).toEqual([
      entryFileName("A-STEP-LEFT-BEHIND"),
      entryFileName("THE-GOAL"),
    ]);
  } finally {
    await forest.repo.cleanup();
  }
});
