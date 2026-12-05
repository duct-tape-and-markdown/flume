/**
 * The loop lock's statement, through the readers that key on it
 * (`liveLoopClaim` / `liveLoopPid`, `src/pidClaim.ts`). `flume loop` writes
 * the holder's pid on the first line and the instant it took the lock on the
 * second (spec/loop.md, "The loop lock and the tip claim"), and the fixtures
 * below are the writer's own rendering rather than that shape spelled again
 * here (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 *
 * Which line each reader takes is the whole compatibility claim: liveness
 * reads line one, where every reader has always looked, so the second line
 * costs a pid-only caller nothing.
 *
 * `parsePidClaim`'s own decode — what each line may say and what a claim
 * reads as when it says nothing usable — is judged through these readers and
 * through the tip claim's (`tests/git.test.ts`), which read the same parse.
 * The third line the tip claim adds is rendered and decoded here, beside the
 * lock's two, because the claim this file carries is that one guard's extra
 * statement costs the other's readers nothing; what that root *means* to a
 * refusal is the tip claim's suite. A root this statement's own reader would
 * change is refused where the roots resolve, before any verb's work reaches
 * a guard (`UnspellableStateRootError`, `src/cliStateDirs.ts`), so what the
 * writer does with one is that resolution's case and not this file's
 * (`tests/cliStateDirs.test.ts`).
 *
 * The stake's half of the same statement — which file a release removes, how
 * many times, and on whose log it says it could not — is the stake's suite
 * below, held here rather than at either guard because both build on the one
 * stake (`stakePidClaim`, `src/pidClaim.ts`). So is what the stake makes of a
 * create the host refused, over the one reading of a refusal both of flume's
 * acquires take (`readRefusedCreate`, `src/pidClaim.ts`); the wait lock's own
 * arms over that reading are `tests/waitLock.test.ts`.
 */

import { existsSync, rmSync, unlinkSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { Logger } from "../src/log.ts";
import { loopLockPath, namespacedJoin } from "../src/paths.ts";
import {
  atMostOnceDrop,
  CONTENDED_OPEN_ATTEMPTS,
  liveLoopClaim,
  liveLoopPid,
  livePidClaimAt,
  parsePidClaim,
  renderPidClaim,
  stakePidClaim,
} from "../src/pidClaim.ts";
import { deadPid } from "./helpers/deadPid.ts";
import { denyFile } from "./helpers/denial.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";

/**
 * The exclusive creates this file has the host refuse: the create target —
 * `namespacedJoin`'s spelling of a claim path, which is the argument
 * `stakePidClaim` hands `writeFile` — mapped to the rejection the next
 * `remaining` creates of it answer with.
 *
 * Counted rather than standing, because the retry is the subject: a stake
 * that answers one refusal and takes the name has to meet a create that
 * eventually succeeds, and a stake that spends the bound has to meet one that
 * never does.
 *
 * Injected, because no posix host produces this input: win32 answers a
 * `CREATE_NEW` over a name whose unlink has not landed with `EPERM`, which is
 * what walled a merge stage on the `windows` lane (run 47425319445). The lane
 * is the fact's source; the suite carries the input it reported rather than
 * skipping the behavior on this host (`.claude/rules/engineering.md`, *A fix
 * ships the test that would have caught it*).
 */
const refusedCreates = new Map<
  string,
  { readonly err: NodeJS.ErrnoException; remaining: number }
>();

/** Every refused create the map above answered, in the order they came. */
const refusedCreateCalls: string[] = [];

/**
 * The rejection libuv raises for an open the host refused, down to the
 * message, so a case asserting on what the acquirer was handed is asserting
 * on the shape the lane handed it. An open-phase failure is what carries the
 * path the lane's wall named (`.claude/rules/platform-facts.md`, *A read that
 * fails after the open names no path*).
 */
function refusedOpen(
  code: string,
  said: string,
  path: string,
): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: ${said}, open '${path}'`), {
    code,
    syscall: "open",
    path,
  });
}

// Partial mock: every call passes through to the real function except a
// create of a path the map above names. Only `writeFile` is wrapped — the
// reads behind it are the real ones, so a probe between two refused creates
// reads what is really on disk. The factory itself reads neither collection
// — only the wrapper does, at call time — because the factory runs while this
// file's own imports are still resolving, before a `const` here is
// initialized.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const realWrite = actual.writeFile as (...args: unknown[]) => Promise<void>;
  const refusingWrite = async (...args: unknown[]): Promise<void> => {
    const target = args[0];
    if (typeof target !== "string") return realWrite(...args);
    const refusal = refusedCreates.get(target);
    if (refusal === undefined || refusal.remaining <= 0) {
      return realWrite(...args);
    }
    refusal.remaining -= 1;
    refusedCreateCalls.push(target);
    throw refusal.err;
  };
  return {
    ...actual,
    writeFile: refusingWrite as unknown as typeof actual.writeFile,
  };
});

describe("liveLoopClaim / liveLoopPid — the loop lock's two-line statement", () => {
  it("a two-line loop lock still reports its holder live", async () => {
    const base = await mkTempDir("flume-loop-claim-");
    const root = join(base, "state");
    try {
      await mkdir(root, { recursive: true });
      // The vitest worker plays the live supervisor — its pid is alive for
      // the duration of the call, the convention every liveness test here
      // uses.
      const at = new Date(Date.now() - 60_000);
      await writeFile(
        loopLockPath(root),
        renderPidClaim(process.pid, at),
        "utf8",
      );

      // Non-vacuity: the subject really is a two-line lock. Read as one line,
      // every assertion below would be about a file the fix never changed.
      const raw = await readFile(loopLockPath(root), "utf8");
      expect(raw.split("\n").filter((l) => l !== "")).toHaveLength(2);
      expect(Number(raw)).toBeNaN();

      // Liveness takes the first line, so the holder reads live exactly as it
      // did when the file held a bare pid and nothing else.
      expect(await liveLoopPid(root)).toBe(process.pid);
      // ...and the instant rides back with it, for the one reader that needs
      // the run's start.
      expect(await liveLoopClaim(root)).toEqual({
        pid: process.pid,
        atMs: at.getTime(),
      });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("a loop lock stating no instant still names its holder", async () => {
    const base = await mkTempDir("flume-loop-claim-bare-");
    const root = join(base, "state");
    try {
      await mkdir(root, { recursive: true });
      // What a flume before 0.17 left behind: a pid and nothing else. The pid
      // still decides liveness — refusing it over a missing second line
      // would reclaim a live supervisor's state root
      // (`docs/MIGRATING-0.17.md`).
      await writeFile(loopLockPath(root), String(process.pid), "utf8");

      expect(await liveLoopPid(root)).toBe(process.pid);
      expect(await liveLoopClaim(root)).toEqual({ pid: process.pid });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  /**
   * The line the loop lock does not write. The tip claim states the state root
   * its holder resolved under the two lines above (spec/loop.md, "The loop
   * lock and the tip claim"), and the loop lock is keyed by that root already,
   * so what is pinned here is that neither guard's reader is disturbed by the
   * other's statement: a root arrives when the writer stated one, and its
   * absence is `undefined` rather than a substituted path
   * (`.claude/rules/engineering.md`, "Loud or nothing").
   */
  it("a three-line claim reports its state root, and a two-line one reports none", async () => {
    const at = new Date("2026-01-02T03:04:05.000Z");
    const root = join("/srv", "docks", "relocated");

    const three = renderPidClaim(process.pid, at, root);
    // Non-vacuity: the subject really is a three-line statement, and the two
    // lines every earlier reader takes are untouched by the third.
    expect(three.split("\n").filter((line) => line !== "")).toHaveLength(3);
    expect(three.startsWith(renderPidClaim(process.pid, at))).toBe(true);
    expect(parsePidClaim(three)).toEqual({
      pid: process.pid,
      atMs: at.getTime(),
      stateRoot: root,
    });

    // The loop lock's own statement, unchanged: two lines, and a decode that
    // reports no root rather than one it picked.
    const two = renderPidClaim(process.pid, at);
    expect(two.split("\n").filter((line) => line !== "")).toHaveLength(2);
    expect(parsePidClaim(two)).toEqual({
      pid: process.pid,
      atMs: at.getTime(),
    });
    expect(parsePidClaim(two)?.stateRoot).toBeUndefined();
  });

});

/**
 * A `Logger` that keeps what a drop warned, and nothing else. Module-scoped
 * because two suites below judge the same warning — the drop's own, and the
 * one a stake's release routes to the logger its acquirer named — and a
 * second spelling of the sink is a second thing to keep agreeing with
 * (`.claude/rules/engineering.md`, *A module is one job*).
 */
function recordingWarnings(): Logger & { readonly warnings: string[] } {
  const warnings: string[] = [];
  return {
    warnings,
    info: () => {},
    warn: (l) => warnings.push(l),
    error: () => {},
  };
}

/**
 * The stake's release — whose file it removes, and how many times.
 *
 * A guard file is a shared address, not the holder's private one. The stake
 * that took it is released twice by design in the callers that install a
 * signal handler beside a `finally` (`flume tick`'s bare tip claim and
 * `flume loop`'s, `src/cliLoop.ts`), and between the two calls the path may
 * have been staked again by a later holder — the next tick, a sibling run. An
 * unlink on that second call deletes a live claim this process does not hold,
 * which is why the guard rides the stake rather than a `held` flag each
 * caller spells for itself (`.claude/rules/engineering.md`, *The fix lands at
 * the mechanism*).
 */
describe("stakePidClaim — the release drops the file its own stake created", () => {
  it("a staked claim's first release removes the claim file it created", async () => {
    const base = await mkTempDir("flume-stake-release-");
    try {
      const path = join(base, "guards", "tip-claims", "heads", "main");
      const stake = await stakePidClaim(path);
      expect(stake.kind).toBe("staked");
      if (stake.kind !== "staked") return;

      // Non-vacuity: the subject is a file this stake really created, naming
      // this process. Absent here, the assertion below would be about a path
      // nothing ever wrote.
      expect(existsSync(stake.claim.path)).toBe(true);
      expect(
        parsePidClaim(await readFile(stake.claim.path, "utf8"))?.pid,
      ).toBe(process.pid);

      stake.claim.release();

      expect(existsSync(stake.claim.path)).toBe(false);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("a second release of a staked claim leaves a later holder's claim file standing", async () => {
    const base = await mkTempDir("flume-stake-rerelease-");
    try {
      const path = join(base, "guards", "tip-claims", "heads", "main");
      const first = await stakePidClaim(path);
      expect(first.kind).toBe("staked");
      if (first.kind !== "staked") return;
      first.claim.release();
      expect(existsSync(path)).toBe(false);

      // The later holder: the path is free, so this is a stake of its own and
      // not a reclaim over the first. The vitest worker plays it, the
      // convention every liveness case here uses — its pid is alive for the
      // duration of the call, so the claim below is a live one.
      const later = await stakePidClaim(path);
      expect(later.kind).toBe("staked");
      if (later.kind !== "staked") return;
      expect(await livePidClaimAt(path)).not.toBeNull();

      // The first holder's exit handler, firing after its `finally` already
      // dropped: the stake is spent, so this call unlinks nothing.
      first.claim.release();

      expect(existsSync(path)).toBe(true);
      expect(await livePidClaimAt(path)).not.toBeNull();

      later.claim.release();
      expect(existsSync(path)).toBe(false);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("the stake's release narrates a failed drop through the logger its acquirer passed", async () => {
    const base = await mkTempDir("flume-stake-drop-log-");
    try {
      const path = join(base, "guards", "tip-claims", "heads", "main");
      // The acquirer's logger, standing in for the CLI's stamped one: every
      // guard flume takes is staked beside a log its holder already writes on
      // (`src/cliLoop.ts`, `src/cliTick.ts`, `src/waveTick.ts`), and routing
      // the drop's refusal anywhere else is a line the operator reads out of
      // the run's alphabet.
      const acquirerLog = recordingWarnings();
      const stake = await stakePidClaim(path, { log: acquirerLog });
      expect(stake.kind).toBe("staked");
      if (stake.kind !== "staked") return;

      // Non-vacuity: the subject is a file this stake really created, naming
      // this process, read once before it is denied.
      expect(
        parsePidClaim(await readFile(stake.claim.path, "utf8"))?.pid,
      ).toBe(process.pid);

      // Structural refusal, so the unlink fails on every host and for every
      // uid (`tests/helpers/denial.ts`).
      denyFile(stake.claim.path);
      stake.claim.release();

      // The drop really refused — what the denial planted still stands — so
      // the line below is about a guard this process still holds.
      expect(existsSync(stake.claim.path)).toBe(true);
      expect(acquirerLog.warnings.length).toBe(1);
      expect(acquirerLog.warnings[0]).toContain(stake.claim.path);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

/**
 * The drop itself, under the one failure it used to read as success: an
 * unlink that refuses for any reason but absence
 * (`.claude/rules/engineering.md`, *Loud or nothing*). Held here beside the
 * stake because every guard flume has gives its file up through this one drop
 * (`atMostOnceDrop`, `src/pidClaim.ts`), and the two wait locks have no
 * reclaim leg that would refuse downstream of a swallowed one
 * (`acquireWaitLock`, `src/waitLock.ts`).
 *
 * The refusal is structural, not a permission bit
 * (`tests/helpers/denial.ts`): a directory where the drop expects the file
 * its own create wrote. It refuses on every host and for every uid, and the
 * cases below read the real guard file once before denying it, so the
 * assertions are judged against a subject that was there
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */
describe("atMostOnceDrop — the drop every guard gives its file up through", () => {
  /** A guard file at `path`, written as its holder would write it. */
  async function stakeByHand(path: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    // The vitest worker plays the holder, the convention every liveness case
    // here uses, and the statement is the real writer's rendering rather than
    // that shape spelled again (`.claude/rules/engineering.md`, *A seam gate
    // reads what the real writer wrote*).
    await writeFile(path, renderPidClaim(process.pid, new Date()), "utf8");
    expect((await livePidClaimAt(path))?.pid).toBe(process.pid);
  }

  it("a guard drop whose unlink fails for anything but ENOENT says so rather than returning as if the file were gone", async () => {
    const base = await mkTempDir("flume-drop-loud-");
    try {
      const path = join(base, "guards", "ship.lock");
      await stakeByHand(path);
      denyFile(path);

      // What the host's unlink actually refuses with, taken here rather than
      // spelled: the errno is this host's accident, the refusal is the
      // property (`tests/helpers/denial.ts`).
      let refusal: unknown;
      try {
        unlinkSync(path);
      } catch (err) {
        refusal = err;
      }
      expect(refusal).toBeDefined();
      expect((refusal as NodeJS.ErrnoException).code).not.toBe("ENOENT");

      const log = recordingWarnings();
      atMostOnceDrop(path, log)();

      expect(log.warnings.length).toBe(1);
      expect(log.warnings[0]).toContain(path);
      expect(log.warnings[0]).toContain(String(refusal));
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("a guard drop that could not unlink is still spent, so a later holder's file stands", async () => {
    const base = await mkTempDir("flume-drop-spent-");
    try {
      const path = join(base, "guards", "ship.lock");
      await stakeByHand(path);
      denyFile(path);

      const log = recordingWarnings();
      const drop = atMostOnceDrop(path, log);
      drop();
      expect(log.warnings.length).toBe(1);

      // Whatever denied the unlink goes away, and a later holder — the next
      // tick, a sibling run — takes the same path.
      rmSync(path, { recursive: true, force: true });
      await stakeByHand(path);

      // The first holder's exit handler, firing after the `finally` already
      // tried: the drop is spent, so it neither unlinks nor warns again.
      drop();

      expect(existsSync(path)).toBe(true);
      expect((await livePidClaimAt(path))?.pid).toBe(process.pid);
      expect(log.warnings.length).toBe(1);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("a guard drop over a path nothing stands at says nothing", async () => {
    const base = await mkTempDir("flume-drop-absent-");
    try {
      const held = join(base, "guards", "ship.lock");
      await stakeByHand(held);
      const log = recordingWarnings();

      // Absent is already the outcome the caller asked for. Driven beside a
      // real guard file in the same directory, so the silence below is over a
      // path whose parent the drop really reaches.
      atMostOnceDrop(join(dirname(held), "never-staked.lock"), log)();
      expect(log.warnings).toEqual([]);

      // Non-vacuity for the silence: this same drop shape does speak when the
      // unlink refuses for anything else.
      denyFile(held);
      atMostOnceDrop(held, log)();
      expect(log.warnings.length).toBe(1);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

/**
 * JOB-EXISTSSYNC-NARROW-ENOENT — `existsSync` collapses every stat error to
 * `false`, so a gate built on it reads a present-but-unreachable path as an
 * absent one: a live loop read dead — a correct-looking answer that is a lie
 * about what was there (`.claude/rules/engineering.md`, "Loud or nothing").
 *
 * The denial is structural, not a permission bit (`tests/helpers/denial.ts`):
 * a directory where the reader wants a file. Same fixture shape
 * `readPendingLoose` (`tests/pendingLedger.test.ts`) and `countFrictionFiles`
 * (`tests/friction.test.ts`) are pinned with, and it denies on win32 and
 * under a root-run, where a mode denies nothing. The case reads the fixture
 * once *before* denying it, so the assertion afterwards is judged against a
 * populated subject rather than a mistyped path
 * (`.claude/rules/engineering.md`, "A green verdict is proven non-vacuous").
 */
describe("the loop lock's existence gate — the ENOENT/EACCES split (JOB-EXISTSSYNC-NARROW-ENOENT)", () => {
  it("liveLoopPid rethrows a non-ENOENT stat failure instead of reading the pidfile as absent", async () => {
    const base = await mkTempDir("flume-loop-pid-");
    const root = join(base, "state");
    try {
      await mkdir(root, { recursive: true });
      // The vitest worker plays the live loop — its pid is alive for the
      // duration of the call.
      await writeFile(loopLockPath(root), String(process.pid), "utf8");
      expect(await liveLoopPid(root)).toBe(process.pid);

      // Deny the pidfile structurally: the path is still there to a stat,
      // and reading it now fails EISDIR, not ENOENT.
      denyFile(loopLockPath(root));

      let caught: NodeJS.ErrnoException | undefined;
      try {
        await liveLoopPid(root);
      } catch (err) {
        caught = err as NodeJS.ErrnoException;
      }
      expect(caught).toBeDefined();
      expect(caught?.code).not.toBe("ENOENT");
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

/**
 * Same deep-nesting shape as the Dispatcher.ts win32 suites
 * (WRITEREVERTNOTE-WIN32-PATH-TOTAL-LIMIT et al.): a bare `join()` reads a
 * too-long path as absent rather than as a real error, so the read below
 * would silently misreport a live loop as dead instead of resolving.
 */
describe.runIf(process.platform === "win32")(
  "the loop lock's read — win32 total-path limit (JOB-EXISTSSYNC-WIN32-PATH-TOTAL-LIMIT)",
  () => {
    it("liveLoopPid resolves a live pid when dir/loop.pid nests past win32's ~260-char limit", async () => {
      const base = await mkTempDir("flume-loop-pid-w32-");
      try {
        const deep = join(
          base,
          ...Array.from({ length: 6 }, (_, i) => `seg-${i}-`.padEnd(50, "x")),
        );
        await mkdir(deep, { recursive: true });
        // The vitest worker plays the live loop — its pid is alive for the
        // duration of the call.
        await writeFile(join(deep, "loop.pid"), String(process.pid), "utf8");

        expect(join(deep, "loop.pid").length).toBeGreaterThan(260);
        expect(await liveLoopPid(deep)).toBe(process.pid);
      } finally {
        await rm(base, { recursive: true, force: true });
      }
    });
  },
);

/**
 * What the stake makes of an exclusive create the host refused with something
 * other than `EEXIST`.
 *
 * `EEXIST` is the only answer posix gives a lost create race, so the arm that
 * folded every other errno into a throw was right on this host and wrong on
 * the other one: win32 answers `EPERM` while the last holder's unlink is
 * still landing, and the tip claim or the entry claim that threw there
 * refused a name it had every right to take (spec/cli.md, *win32 is a
 * supported host*). The sibling wait-lock acquire reads that same answer as a
 * lost race, over the same guard files, and the reading is one home for both
 * (`readRefusedCreate`, `src/pidClaim.ts`).
 *
 * The errno is ambiguous on that host — a directory this process may not
 * write answers the same way forever — so the three cases below read the
 * three answers apart: a contention that clears is retried and taken, a
 * contention that never clears is bounded and then refused, and an errno
 * outside the set is still the throw it always was.
 */
describe("stakePidClaim — a contended create is a lost race, not a wall", () => {
  afterEach(() => {
    refusedCreates.clear();
    refusedCreateCalls.length = 0;
  });

  it("a pid-claim stake whose exclusive create answers EPERM reclaims and retries instead of throwing", async () => {
    const base = await mkTempDir("flume-stake-eperm-retry-");
    const path = join(base, "guards", "tip-claims", "heads", "main");
    const target = namespacedJoin(path);
    try {
      // The stale holder behind the refusal: a pid no process holds, so the
      // probe between the two creates reads a claim this stake may reclaim
      // (`deadPid`, `tests/helpers/deadPid.ts`). Planted before the fault is
      // armed, because the plant writes through the same `writeFile` the
      // fault refuses.
      await mkdir(dirname(path), { recursive: true });
      const stale = deadPid();
      await writeFile(path, renderPidClaim(stale, new Date()), "utf8");
      expect(parsePidClaim(await readFile(path, "utf8"))?.pid).toBe(stale);

      // One refusal, then the window the host was in the middle of closes.
      refusedCreates.set(target, {
        err: refusedOpen("EPERM", "operation not permitted", target),
        remaining: 1,
      });

      const stake = await stakePidClaim(path, { pollMs: 1 });

      // The EPERM was really answered — absent this the case is the ordinary
      // EEXIST reclaim wearing a different title.
      expect(refusedCreateCalls).toEqual([target]);
      // Retried, and the retry took the name: the stale claim is gone and
      // this process's statement stands where it was.
      expect(stake.kind).toBe("staked");
      if (stake.kind !== "staked") return;
      expect((await livePidClaimAt(path))?.pid).toBe(process.pid);

      stake.claim.release();
      expect(existsSync(path)).toBe(false);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("a pid-claim stake refuses by name once the bound is spent on EPERMs from its exclusive create", async () => {
    const base = await mkTempDir("flume-stake-eperm-bound-");
    const path = join(base, "guards", "tip-claims", "heads", "main");
    const target = namespacedJoin(path);
    try {
      // No file on disk, so every probe between retries says the claim is
      // free and the EPERM has nothing behind it — the one reading the host
      // leaves ambiguous, and the only one the bound is spent on.
      refusedCreates.set(target, {
        err: refusedOpen("EPERM", "operation not permitted", target),
        remaining: Number.POSITIVE_INFINITY,
      });

      const refusal: unknown = await stakePidClaim(path, { pollMs: 1 }).then(
        (stake) => {
          if (stake.kind === "staked") stake.claim.release();
          return null;
        },
        (err: unknown) => err,
      );

      // Retried, and bounded: the retry is what tells a delete still landing
      // from a directory this process cannot write, so a stake that threw on
      // the first answer told them apart with nothing — and one that retried
      // forever would never arrive at the refusal below.
      expect(refusedCreateCalls.length).toBe(CONTENDED_OPEN_ATTEMPTS);
      expect(refusal).toBeInstanceOf(Error);
      // Loud, and loud about the file: every other reading of a standing
      // EPERM — a directory mode, a foreign handle, a read-only mount — is
      // read off that path by whoever gets the line.
      expect((refusal as Error).message).toContain(path);
      expect((refusal as Error).message).toContain("in a row");
      // And the host's own answer rides along rather than being retyped.
      expect(
        ((refusal as Error).cause as NodeJS.ErrnoException | undefined)?.code,
      ).toBe("EPERM");
      // Refused, not taken: no claim file stands behind the refusal.
      expect(existsSync(path)).toBe(false);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("a pid-claim stake whose exclusive create answers an errno outside the contention set throws at once", async () => {
    const base = await mkTempDir("flume-stake-eacces-");
    const path = join(base, "guards", "tip-claims", "heads", "main");
    const target = namespacedJoin(path);
    try {
      const denied = refusedOpen("EACCES", "permission denied", target);
      refusedCreates.set(target, {
        err: denied,
        remaining: Number.POSITIVE_INFINITY,
      });

      await expect(stakePidClaim(path, { pollMs: 1 })).rejects.toBe(denied);
      // At once: the answer reached the caller on the first create, unretried
      // and unwrapped.
      expect(refusedCreateCalls.length).toBe(1);

      // "Outside the set" is a claim about a set, so the case reads both
      // sides of it. An arm asserting only the throw above is just as green
      // over a stake with no contention set at all — which is the tree this
      // one is here to keep from coming back.
      refusedCreateCalls.length = 0;
      refusedCreates.set(target, {
        err: refusedOpen("EPERM", "operation not permitted", target),
        remaining: Number.POSITIVE_INFINITY,
      });
      await expect(stakePidClaim(path, { pollMs: 1 })).rejects.toThrow(/EPERM/);
      expect(refusedCreateCalls.length).toBeGreaterThan(1);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
