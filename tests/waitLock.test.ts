/**
 * The wait-and-reclaim guard, through the two locks composed on it
 * (`acquireShipLock` and the worktree lock, `src/git.ts`), through the
 * primitive itself (`acquireWaitLock`, `src/waitLock.ts`), and through the
 * one verb that takes a lock (`exclusiveVerb`, `src/cliExclusive.ts`) —
 * spec/loop.md, "The ship lock and the worktree lock — sibling ticks take
 * turns at git".
 *
 * Three claims, and each needs a different instrument:
 *
 * - **reclaim** is a disk verdict, read off the file the acquirer left;
 * - **wait** is the absence of a verdict, so it is proven by the acquirer
 *   still not having one while a live holder stands — a case that asserted
 *   only the log line would pass over an acquirer that announced a wait and
 *   sailed through;
 * - **scope** — which commands run under the worktree lock — is proven the
 *   same way, one command at a time, because a lock a command takes is a
 *   lock that command blocks on.
 *
 * The live holder every case plants is the vitest worker's own pid, the
 * convention every liveness fixture in this suite uses: it is alive for the
 * duration of the call, and a harvested one is a race
 * (`.claude/rules/platform-facts.md`, *A reaped pid returns to the host's
 * allocation pool*).
 */

import { existsSync } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  acquireShipLock,
  addWorktree,
  gitCommonDir,
  pruneWorktrees,
  removeWorktree,
} from "../src/git.ts";
import type { Logger } from "../src/log.ts";
import { namespacedJoin } from "../src/paths.ts";
import { renderPidClaim } from "../src/pidClaim.ts";
import {
  acquireWaitLock,
  type WaitLock,
  waitLockTurnsDir,
} from "../src/waitLock.ts";
import { deadPid } from "./helpers/deadPid.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { hermeticEnv } from "./helpers/gitEnv.ts";
import { makeScratchRepo, type ScratchRepo } from "./helpers/scratchRepo.ts";
import { CLI, SPAWN_BUDGET_MS, TSX_CLI, exec } from "./helpers/subprocess.ts";
import { pidClaimIn, waitFor } from "./helpers/waitFor.ts";

// This file starts processes (`git worktree` and the scratch repo's seed), so
// it declares the lane's one budget — cases and hooks alike — once here
// rather than inheriting the runner's default (`SPAWN_BUDGET_MS`,
// `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/**
 * The exclusive creates this suite has the host refuse: the create target —
 * `namespacedJoin`'s spelling of a lock path, which is the argument
 * `acquireWaitLock` hands `writeFile` — mapped to the rejection every create
 * of it answers with until the entry is removed.
 *
 * Keyed by path rather than by call order, because an acquire's `writeFile`
 * calls are not all its lock file: the standing turn it plants while it waits
 * goes through the same function (`waitLockTurnsDir`, `src/waitLock.ts`), and
 * a fault keyed on the next call would land on whichever of the two came
 * first.
 *
 * Injected, because no posix host produces the input these cases are about:
 * win32 answers a `CREATE_NEW` over a name whose unlink has not landed with
 * `EPERM`, which is what walled a merge stage on the `windows` lane (run
 * 47425319445). The lane is the fact's source; the suite carries the input it
 * reported rather than skipping the behavior on this host
 * (`.claude/rules/engineering.md`, *A fix ships the test that would have
 * caught it*).
 */
const refusedCreates = new Map<string, NodeJS.ErrnoException>();

/** Every refused create the map above answered, in the order they came. */
const refusedCreateCalls: string[] = [];

/**
 * The reads this suite has the host refuse, keyed and answered the same way:
 * the path `readPidClaimAt` (`src/pidClaim.ts`) opens, which is the lock file
 * the acquire's holder probe reads behind its create.
 *
 * A second map rather than a second entry in the one above, because the two
 * opens of one lock file are what these cases tell apart: a fault keyed by
 * path alone would refuse the create and the probe together, and every arm
 * below would be the create's arm again.
 */
const refusedReads = new Map<string, NodeJS.ErrnoException>();

/** Every refused read the map above answered, in the order they came. */
const refusedReadCalls: string[] = [];

/**
 * The rejection libuv raises for an open the host refused, down to the
 * message, so a case asserting on what the acquirer was handed is asserting
 * on the shape the lane handed it. One shape for the create and for the
 * probe's read alike: both fail at the open, and an open-phase failure is
 * what carries the path the lane's wall named
 * (`.claude/rules/platform-facts.md`, *A read that fails after the open names
 * no path*).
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

// Partial mock: every call passes through to the real function except an
// open of a path the maps above name. The factory itself reads none of the
// four collections — only the wrappers do, at call time — because the factory
// runs while this file's own imports are still resolving, before a `const`
// here is initialized.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const realWrite = actual.writeFile as (...args: unknown[]) => Promise<void>;
  const refusingWrite = async (...args: unknown[]): Promise<void> => {
    const target = args[0];
    if (typeof target !== "string") return realWrite(...args);
    const refusal = refusedCreates.get(target);
    if (refusal === undefined) return realWrite(...args);
    refusedCreateCalls.push(target);
    throw refusal;
  };
  const realRead = actual.readFile as (...args: unknown[]) => Promise<unknown>;
  const refusingRead = async (...args: unknown[]): Promise<unknown> => {
    const target = args[0];
    if (typeof target !== "string") return realRead(...args);
    const refusal = refusedReads.get(target);
    if (refusal === undefined) return realRead(...args);
    refusedReadCalls.push(target);
    throw refusal;
  };
  return {
    ...actual,
    writeFile: refusingWrite as unknown as typeof actual.writeFile,
    readFile: refusingRead as unknown as typeof actual.readFile,
  };
});

/** A logger that keeps every line, so a wait's announcement is readable. */
function recording(): Logger & { lines: string[] } {
  const lines: string[] = [];
  return { lines, info: (l) => lines.push(l), warn: () => {}, error: () => {} };
}

/**
 * Who the guard file at `path` names, or `null` when there is no file — the
 * lane's own decode of one (`pidClaimIn`, `tests/helpers/waitFor.ts`).
 *
 * Sync, and through `node:fs`, because this file refuses opens on
 * `node:fs/promises` to inject the host's answers: a verdict read through the
 * function under fault would answer the fault instead of the disk.
 */
function holderAt(path: string): number | null {
  return pidClaimIn(path)?.pid ?? null;
}

/** Plant a live holder — this process — on `path`. */
async function plantLiveHolder(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, renderPidClaim(process.pid, new Date()), "utf8");
}

describe("acquireWaitLock — the wait-and-reclaim guard", () => {
  it("a lock held by a dead pid is reclaimed by the next acquirer", async () => {
    const dir = await mkTempDir("flume-wait-lock-reclaim-");
    const path = join(dir, "flume", "some.lock");
    const stale = deadPid();
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      renderPidClaim(stale, new Date("2020-01-01T00:00:00.000Z")),
      "utf8",
    );
    const log = recording();

    try {
      const lock = await acquireWaitLock({
        path,
        label: "the ship lock",
        log,
        pollMs: 10,
      });

      // The holder on disk is this acquirer now, not the stale pid it
      // reclaimed over — the whole verdict, since a file that still named
      // `stale` would be a lock nothing took.
      expect(holderAt(path)).toBe(process.pid);
      expect(holderAt(path)).not.toBe(stale);
      // A reclaim is not a wait, and says nothing.
      expect(log.lines).toEqual([]);

      lock.release();
      expect(existsSync(lock.path)).toBe(false);
      // Idempotent: an exit handler may call it after the normal release.
      expect(() => lock.release()).not.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The release's reach — whose lock file it removes, and how many times.
 *
 * A lock file is a shared address, not the holder's private one: the acquirer
 * that gives it up may be released again — an exit handler after a `finally`,
 * a rollback after a signal — and by then a sibling tick of this run may hold
 * the same path. The drop the wait lock returns is the stake's own
 * (`atMostOnceDrop`, `src/pidClaim.ts`), so the second call removes nothing
 * rather than taking a waiting sibling's turn out from under it.
 */
describe("acquireWaitLock — the release drops the file its own acquire created", () => {
  it("a wait lock released once removes the file it created", async () => {
    const dir = await mkTempDir("flume-wait-lock-release-");
    try {
      const path = join(dir, "flume", "some.lock");
      const lock = await acquireWaitLock({
        path,
        label: "the ship lock",
        log: recording(),
        pollMs: 10,
      });

      // Non-vacuity: the subject is a file this acquire really created,
      // naming this process. Absent here, the assertion below would be about
      // a path nothing ever wrote.
      expect(existsSync(lock.path)).toBe(true);
      expect(holderAt(lock.path)).toBe(process.pid);

      lock.release();

      expect(existsSync(lock.path)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a wait lock released a second time leaves a later holder's lock file standing", async () => {
    const dir = await mkTempDir("flume-wait-lock-rerelease-");
    try {
      const path = join(dir, "flume", "some.lock");
      const first = await acquireWaitLock({
        path,
        label: "the ship lock",
        log: recording(),
        pollMs: 10,
      });
      first.release();
      expect(existsSync(path)).toBe(false);

      // The later holder: the path is free, so this acquire creates a file of
      // its own rather than reclaiming over the first — and its holder is the
      // vitest worker, alive for the duration of the call, the convention
      // every liveness fixture here uses.
      const later = await acquireWaitLock({
        path,
        label: "the ship lock",
        log: recording(),
        pollMs: 10,
      });
      expect(holderAt(path)).toBe(process.pid);

      // The first acquirer's exit handler, firing after its `finally` already
      // dropped: the drop is spent, so this call unlinks nothing.
      first.release();

      expect(
        existsSync(path),
        "a spent release removed the later holder's lock file",
      ).toBe(true);
      expect(holderAt(path)).toBe(process.pid);

      later.release();
      expect(existsSync(path)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The turn order. A wait that is only a poll is first-come-first-*woken*: the
 * holder that releases and re-acquires in one breath — what a merge stage
 * carrying span after span does — beats every waiter asleep until its next
 * probe, and an operator's `flume exclusive` waits out the run for a lock
 * that was free microseconds at a time (spec/loop.md, *The ship lock and the
 * worktree lock — sibling ticks take turns at git*).
 *
 * So the subject here is *who goes next*, which no single acquirer's disk
 * verdict can show: the two cases read the order two acquirers resolved in,
 * and the queue they resolved out of (`waitLockTurnsDir`, `src/waitLock.ts`).
 */
describe("acquireWaitLock — turns go in arrival order", () => {
  it("a wait-lock acquire waits behind a waiter that arrived before it rather than taking the lock its own release just freed", async () => {
    const dir = await mkTempDir("flume-wait-lock-turn-order-");
    const path = join(dir, "flume", "some.lock");
    const log = recording();
    const taken: string[] = [];
    const acquires: Promise<WaitLock>[] = [];
    /** One acquirer, recording the order it got its turn in. */
    const take = (who: string): Promise<WaitLock> => {
      const pending = acquireWaitLock({
        path,
        label: "the ship lock",
        log,
        pollMs: 5,
      }).then((lock) => {
        taken.push(who);
        return lock;
      });
      acquires.push(pending);
      return pending;
    };

    try {
      const held = await acquireWaitLock({
        path,
        label: "the ship lock",
        log,
        pollMs: 5,
      });
      const waiter = take("waiter");

      // The waiter is really waiting before the hand-off below, not racing
      // it: its announcement is what says it reached the wait rather than the
      // create, and the turn it planted behind that line is what the
      // re-acquire has to see. Absent this sync the case would prove only
      // that two acquires resolved in some order.
      await waitFor(`the waiter's wait line for the lock at ${path}`, () =>
        log.lines.find((l) => l.includes("waiting for the ship lock")),
      );
      expect(taken).toEqual([]);

      // Released and re-taken in the same breath, which is the shape that
      // starves a waiter: the lock file is free for the microseconds between
      // these two statements and for no poll of anybody else's.
      held.release();
      const reacquire = take("reacquire");

      const first = await Promise.race([
        waiter.then(() => "waiter"),
        reacquire.then(() => "reacquire"),
      ]);
      expect(
        first,
        "the releasing holder took the lock ahead of a waiter already waiting",
      ).toBe("waiter");

      const w = await waiter;
      // Non-vacuity: a turn taken is a lock file this process really holds,
      // not merely a promise that settled.
      expect(holderAt(path)).toBe(process.pid);
      // And the re-acquire is behind it, still waiting — the ordering, not
      // just the first winner.
      expect(taken).toEqual(["waiter"]);

      w.release();
      const r = await reacquire;
      expect(taken).toEqual(["waiter", "reacquire"]);
      expect(holderAt(path)).toBe(process.pid);
      // A turn on disk is an acquirer still waiting for one: both of these
      // were taken, so the queue is empty rather than holding the next
      // acquirer behind two waits that already ended.
      expect(await readdir(waitLockTurnsDir(path))).toEqual([]);
      r.release();
    } finally {
      // Every acquire this case started settles before the fixture goes: an
      // acquirer still polling a directory this removes throws out of its
      // loop with nobody left to await it. Freeing the lock file first is
      // what lets a case that failed mid-wait settle at all.
      await rm(path, { force: true });
      for (const pending of acquires) {
        await pending.then((lock) => lock.release()).catch(() => {});
      }
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a wait-lock acquire that passes a dead waiter's standing claim removes it rather than leaving it to hold the next acquire", async () => {
    const dir = await mkTempDir("flume-wait-lock-dead-turn-");
    try {
      const path = join(dir, "flume", "some.lock");
      const turns = waitLockTurnsDir(path);
      // A waiter that died holding its place. Stated the way the real writer
      // states one — the same claim the lock file carries — over a pid minted
      // outside the host's range, since a harvested one can name a live
      // process by the time it is read (`.claude/rules/platform-facts.md`,
      // *A reaped pid returns to the host's allocation pool*). Where it sorts
      // is beside the point: the acquirer below has planted no turn of its
      // own, so every turn standing is one it has to pass.
      const stale = deadPid();
      const abandoned = join(turns, "a-waiter-that-died");
      await mkdir(turns, { recursive: true });
      await writeFile(
        abandoned,
        renderPidClaim(stale, new Date("2020-01-01T00:00:00.000Z")),
        "utf8",
      );
      // Non-vacuity: the claim this case is about is on disk before the
      // acquire reads it. Absent here the verdict below would be about a
      // file nothing ever wrote.
      expect(existsSync(abandoned)).toBe(true);
      const log = recording();

      const lock = await acquireWaitLock({
        path,
        label: "the ship lock",
        log,
        pollMs: 5,
      });

      expect(
        existsSync(abandoned),
        "a dead waiter's turn outlived the acquire that passed it",
      ).toBe(false);
      // And it held nobody up on the way: a wait line here would say this
      // acquire queued behind a turn nobody was ever going to take.
      expect(log.lines).toEqual([]);
      expect(holderAt(path)).toBe(process.pid);

      lock.release();
      expect(existsSync(path)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * What the acquirer makes of an exclusive create the host refused with
 * something other than `EEXIST`.
 *
 * `EEXIST` is the only answer posix gives a lost create race, so the arm that
 * folded every other errno into a throw was right on this host and wrong on
 * the other one: win32 answers `EPERM` while the last holder's unlink is
 * still landing, and a merge stage that threw there abandoned the spans it had
 * already finished rather than waiting the microsecond out (spec/cli.md,
 * *win32 is a supported host*).
 *
 * The errno is ambiguous on that host — a directory this process may not
 * write answers the same way forever — so the three cases below read the
 * three answers apart: a contention with a live holder behind it is a wait, a
 * contention with nothing behind it is bounded and then refused, and an errno
 * outside the set is still the throw it always was.
 */
describe("acquireWaitLock — a contended create is a turn, not a wall", () => {
  afterEach(() => {
    refusedCreates.clear();
    refusedCreateCalls.length = 0;
  });

  it("a wait-lock acquire whose exclusive create answers EPERM waits for its turn instead of throwing", async () => {
    const dir = await mkTempDir("flume-wait-lock-eperm-wait-");
    const path = join(dir, "flume", "some.lock");
    const target = namespacedJoin(path);
    const log = recording();
    let pending: Promise<WaitLock> | undefined;
    try {
      // The holder before the fault: the plant writes the lock file through
      // the same `writeFile` the fault refuses.
      await plantLiveHolder(path);
      refusedCreates.set(
        target,
        refusedOpen("EPERM", "operation not permitted", target),
      );

      let acquired = false;
      pending = acquireWaitLock({
        path,
        label: "the ship lock",
        log,
        pollMs: 5,
      }).then((lock) => {
        acquired = true;
        return lock;
      });

      // Raced against the acquire itself, so a tree that throws on the errno
      // reds here with the host's own answer instead of burning the wait's
      // whole ceiling on a line that is never coming.
      const line = await Promise.race([
        waitFor(`the wait line for the lock at ${path}`, () =>
          log.lines.find((l) => l.includes("waiting for the ship lock")),
        ),
        pending.then(() => undefined),
      ]);

      // Waiting, not through: an acquirer that announced a wait and took the
      // lock from under a live holder would satisfy the line alone.
      expect(acquired, "the acquirer took a lock a live pid still held").toBe(
        false,
      );
      // The EPERM was really answered — absent this the case is the ordinary
      // EEXIST wait wearing a different title.
      expect(refusedCreateCalls.length).toBeGreaterThan(0);
      // And it was read as the live holder's turn, which is the arm the title
      // names: the line names that holder.
      expect(line).toContain(`pid ${process.pid}`);
      expect(line).toContain(path);

      // The holder finishes and its unlink lands — both halves of what the
      // EPERM was standing in for.
      refusedCreates.delete(target);
      await rm(path);

      const lock = await pending;
      expect(holderAt(path)).toBe(process.pid);
      lock.release();
      expect(existsSync(path)).toBe(false);
    } finally {
      // The acquire this case started settles before the fixture goes: an
      // acquirer still polling a directory this removes throws out of its
      // loop with nobody left to await it.
      refusedCreates.delete(target);
      await rm(path, { force: true });
      await pending?.then((lock) => lock.release()).catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a wait-lock acquire retries a contending EPERM a bounded number of times before it refuses", async () => {
    const dir = await mkTempDir("flume-wait-lock-eperm-bound-");
    const path = join(dir, "flume", "some.lock");
    const target = namespacedJoin(path);
    try {
      // No holder on disk, so every probe between retries says the lock is
      // free and the EPERM has nothing behind it — the one reading the host
      // leaves ambiguous, and the only one the bound is spent on.
      refusedCreates.set(
        target,
        refusedOpen("EPERM", "operation not permitted", target),
      );

      const refusal: unknown = await acquireWaitLock({
        path,
        label: "the ship lock",
        log: recording(),
        pollMs: 1,
      }).then(
        (lock) => {
          lock.release();
          return null;
        },
        (err: unknown) => err,
      );

      // Retried, which is the whole instrument: the retry is what tells a
      // delete still landing from a directory this process cannot write, so
      // an acquirer that threw on the first answer has told them apart with
      // nothing. Bounded is the refusal below — it arrived at all.
      expect(refusedCreateCalls.length).toBeGreaterThan(1);
      expect(refusal).toBeInstanceOf(Error);
      // Loud, and loud about the file: every other reading of a standing
      // EPERM — a directory mode, a foreign handle, a read-only mount — is
      // read off that path by whoever gets the line.
      expect((refusal as Error).message).toContain(path);
      expect((refusal as Error).message).toContain("EPERM");
      // And the host's own answer rides along rather than being retyped.
      expect(
        ((refusal as Error).cause as NodeJS.ErrnoException | undefined)?.code,
      ).toBe("EPERM");
      // Refused, not taken: no lock file stands behind the refusal.
      expect(existsSync(path)).toBe(false);
    } finally {
      refusedCreates.delete(target);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a wait-lock acquire whose exclusive create answers an errno outside the contention set throws at once", async () => {
    const dir = await mkTempDir("flume-wait-lock-eacces-");
    const path = join(dir, "flume", "some.lock");
    const target = namespacedJoin(path);
    try {
      const denied = refusedOpen("EACCES", "permission denied", target);
      refusedCreates.set(target, denied);

      await expect(
        acquireWaitLock({
          path,
          label: "the ship lock",
          log: recording(),
          pollMs: 1,
        }),
      ).rejects.toBe(denied);
      // At once: the answer reached the caller on the first create, unretried
      // and unwrapped.
      expect(refusedCreateCalls.length).toBe(1);

      // "Outside the set" is a claim about a set, so the case reads both
      // sides of it. An arm asserting only the throw above is just as green
      // over an acquirer with no contention set at all — which is the tree
      // this one is here to keep from coming back.
      refusedCreateCalls.length = 0;
      refusedCreates.set(
        target,
        refusedOpen("EPERM", "operation not permitted", target),
      );
      await expect(
        acquireWaitLock({
          path,
          label: "the ship lock",
          log: recording(),
          pollMs: 1,
        }),
      ).rejects.toThrow(/EPERM/);
      expect(refusedCreateCalls.length).toBeGreaterThan(1);
    } finally {
      refusedCreates.delete(target);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The same ambiguity one syscall later: the acquire's holder probe.
 *
 * The create is not the only open an acquire makes of the lock file — the
 * probe behind it reads the same name (`readRefusedCreate`,
 * `src/pidClaim.ts`), and on win32 a name whose unlink has not finished
 * landing answers `EPERM` to both. The lane's wall names an open of the lock path and nothing further
 * (`.claude/rules/platform-facts.md`, *A read that fails after the open names
 * no path*), so it cannot say which of the two opens gave it, and a fold that
 * stopped at the create left the same wall standing one call deeper.
 *
 * The fault these cases inject is the probe's read alone: the create answers
 * the host's own `EEXIST` over a file that is really there, which is what
 * keeps the arm the probe's. The reading is the create's all the same — a
 * wait, and never a reclaim, because a claim the acquire could not read is
 * not a dead one.
 */
describe("acquireWaitLock — a contended holder probe is a turn, not a wall", () => {
  afterEach(() => {
    refusedReads.clear();
    refusedReadCalls.length = 0;
  });

  it("a wait-lock acquire whose holder probe answers EPERM waits for its turn instead of throwing", async () => {
    const dir = await mkTempDir("flume-wait-lock-probe-wait-");
    const path = join(dir, "flume", "some.lock");
    const target = namespacedJoin(path);
    const log = recording();
    let pending: Promise<WaitLock> | undefined;
    try {
      // A holder that is really there, so the create answers the host's own
      // EEXIST and the only injected answer is the probe's.
      await plantLiveHolder(path);
      refusedReads.set(
        target,
        refusedOpen("EPERM", "operation not permitted", target),
      );

      let acquired = false;
      pending = acquireWaitLock({
        path,
        label: "the ship lock",
        log,
        pollMs: 5,
      }).then((lock) => {
        acquired = true;
        return lock;
      });

      // Raced against the acquire itself, so a tree that throws the probe's
      // errno reds here with the host's own answer instead of burning the
      // wait's whole ceiling on a line that is never coming.
      const line = await Promise.race([
        waitFor(`the wait line for the lock at ${path}`, () =>
          log.lines.find((l) => l.includes("waiting to create the ship lock")),
        ),
        pending.then(() => undefined),
      ]);

      // Waiting, not through: an acquirer that announced a wait and took the
      // lock from under a holder it never read would satisfy the line alone.
      expect(acquired, "the acquirer took a lock it could not read").toBe(
        false,
      );
      // The probe's EPERM was really answered — absent this the case is the
      // ordinary EEXIST wait wearing a different title.
      expect(refusedReadCalls.length).toBeGreaterThan(0);
      // And the line says what the operator has to go on here: the errno and
      // the file, there being no holder pid this acquire could read.
      expect(line).toContain("EPERM");
      expect(line).toContain(path);

      // The holder finishes and its unlink lands — both halves of what the
      // EPERM was standing in for.
      refusedReads.delete(target);
      await rm(path);

      const lock = await pending;
      expect(holderAt(path)).toBe(process.pid);
      lock.release();
      expect(existsSync(path)).toBe(false);
    } finally {
      // The acquire this case started settles before the fixture goes: an
      // acquirer still polling a directory this removes throws out of its
      // loop with nobody left to await it.
      refusedReads.delete(target);
      await rm(path, { force: true });
      await pending?.then((lock) => lock.release()).catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a wait-lock acquire whose holder probe answers EPERM leaves the lock file for its holder", async () => {
    const dir = await mkTempDir("flume-wait-lock-probe-no-reclaim-");
    const path = join(dir, "flume", "some.lock");
    const target = namespacedJoin(path);
    const stale = deadPid();
    let pending: Promise<WaitLock> | undefined;
    try {
      // The statement on disk names a pid that is gone, which is exactly the
      // file a reclaim takes. So this is the sharp arm: an acquire that read
      // the probe's refusal as "no holder stated" would unlink this file and
      // write its own over it, and on the host that answers EPERM the holder
      // it removed may be alive.
      await mkdir(dirname(path), { recursive: true });
      await writeFile(
        path,
        renderPidClaim(stale, new Date("2020-01-01T00:00:00.000Z")),
        "utf8",
      );
      refusedReads.set(
        target,
        refusedOpen("EPERM", "operation not permitted", target),
      );

      let acquired = false;
      pending = acquireWaitLock({
        path,
        label: "the ship lock",
        log: recording(),
        pollMs: 5,
      }).then((lock) => {
        acquired = true;
        return lock;
      });

      // Polling, not deciding: more than one refused probe, so the verdict
      // below is read after the acquire has had every chance to reclaim.
      await Promise.race([
        waitFor(`a second refused probe of the lock at ${path}`, () =>
          refusedReadCalls.length > 1 ? refusedReadCalls.length : undefined,
        ),
        pending.then(() => undefined),
      ]);
      expect(acquired, "the acquirer took a lock it could not read").toBe(
        false,
      );

      // The whole verdict, and it is on disk: the holder's own statement, not
      // this acquirer's.
      expect(existsSync(path)).toBe(true);
      expect(holderAt(path)).toBe(stale);
      expect(holderAt(path)).not.toBe(process.pid);

      // Readable again, and now the dead pid is read as dead: the wait was a
      // wait, not a refusal to ever reclaim.
      refusedReads.delete(target);
      const lock = await pending;
      expect(holderAt(path)).toBe(process.pid);
      lock.release();
      expect(existsSync(path)).toBe(false);
    } finally {
      refusedReads.delete(target);
      await pending?.then((lock) => lock.release()).catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a wait-lock acquire refuses by name once the bound is spent on EPERMs from its holder probe", async () => {
    const dir = await mkTempDir("flume-wait-lock-probe-bound-");
    const path = join(dir, "flume", "some.lock");
    const target = namespacedJoin(path);
    const stale = deadPid();
    const refused = refusedOpen("EPERM", "operation not permitted", target);
    try {
      // A file that stands for the whole acquire, and a probe that never
      // answers: nothing behind the create's EEXIST is ever read, which is
      // the one reading the host leaves ambiguous and the only one the bound
      // is spent on.
      await mkdir(dirname(path), { recursive: true });
      await writeFile(
        path,
        renderPidClaim(stale, new Date("2020-01-01T00:00:00.000Z")),
        "utf8",
      );
      refusedReads.set(target, refused);

      const refusal: unknown = await acquireWaitLock({
        path,
        label: "the ship lock",
        log: recording(),
        pollMs: 1,
      }).then(
        (lock) => {
          lock.release();
          return null;
        },
        (err: unknown) => err,
      );

      // Retried, which is the whole instrument: the retry is what tells a
      // delete still landing from a file this process cannot read, so an
      // acquirer that threw on the first answer has told them apart with
      // nothing. Bounded is the refusal below — it arrived at all.
      expect(refusedReadCalls.length).toBeGreaterThan(1);
      expect(refusal).toBeInstanceOf(Error);
      // By name, and loud about the file: every other reading of a standing
      // EPERM — a directory mode, a foreign handle, a read-only mount — is
      // read off that path by whoever gets the line.
      expect((refusal as Error).message).toContain(
        "could not take the ship lock",
      );
      expect((refusal as Error).message).toContain(path);
      expect((refusal as Error).message).toContain("EPERM");
      // And the host's own answer rides along rather than being retyped —
      // this one the probe's, which is the only open that gave one here.
      expect((refusal as Error).cause).toBe(refused);
      // A refusal is not a reclaim: the holder's file stands behind it.
      expect(existsSync(path)).toBe(true);
      expect(holderAt(path)).toBe(stale);
    } finally {
      refusedReads.delete(target);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a wait-lock acquire whose holder probe answers an errno outside the contention set throws at once", async () => {
    const dir = await mkTempDir("flume-wait-lock-probe-eacces-");
    const path = join(dir, "flume", "some.lock");
    const target = namespacedJoin(path);
    try {
      await plantLiveHolder(path);
      const denied = refusedOpen("EACCES", "permission denied", target);
      refusedReads.set(target, denied);

      await expect(
        acquireWaitLock({
          path,
          label: "the ship lock",
          log: recording(),
          pollMs: 1,
        }),
      ).rejects.toBe(denied);
      // At once: the answer reached the caller on the first probe, unretried
      // and unwrapped. The set's other side is the three cases above, where
      // the same injected shape carrying EPERM is waited out instead — a tree
      // with no contention set at all reds there, not here.
      expect(refusedReadCalls.length).toBe(1);
    } finally {
      refusedReads.delete(target);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The same ambiguity one file over: the queue the acquire reads before it
 * ever reaches the create.
 *
 * A standing turn is the lock file's own statement in another file
 * (`waitLockTurnsDir`, `src/waitLock.ts`), so win32 refuses an open of one
 * for exactly the reason it refuses an open of the lock — a waiter that has
 * just taken its turn leaves the name mid-unlink — and the answer means the
 * same thing. An acquire that folded `EPERM` at the lock file and walled at
 * the queue abandoned a lock it had every right to wait for, one file short
 * of the reading it already took.
 *
 * The fault these cases inject is the turn's read alone: the turn stands
 * where the real writer would have put it, stamped an arrival before any turn
 * the acquirer plants, and the lock file is left absent so nothing but the
 * queue can be what holds the acquire up.
 */
describe("acquireWaitLock — an unreadable turn is a turn, not a wall", () => {
  afterEach(() => {
    refusedReads.clear();
    refusedReadCalls.length = 0;
  });

  /**
   * A standing turn in the queue beside `path`, named the way the real writer
   * names one (`plantStandingTurn`, `src/waitLock.ts`) and stamped an arrival
   * a minute old, so byte order puts it ahead of every turn the acquirer
   * plants for itself and the acquire has to pass it.
   *
   * The pid it states is one no live process holds, which is the sharp
   * choice: a tree that read the refusal of this file as "no claim stated"
   * would withdraw the turn, and on the host that answers `EPERM` the waiter
   * it cut the queue in front of is alive
   * (`.claude/rules/platform-facts.md`, *A reaped pid returns to the host's
   * allocation pool*).
   */
  async function plantEarlierTurn(path: string): Promise<string> {
    const turns = waitLockTurnsDir(path);
    const at = new Date(Date.now() - 60_000);
    const stamp = String(at.getTime()).padStart(14, "0");
    const turn = join(turns, `${stamp}-${deadPid()}-0`);
    await mkdir(turns, { recursive: true });
    await writeFile(turn, renderPidClaim(deadPid(), at), "utf8");
    return turn;
  }

  it("a standing turn whose open answers EPERM is left standing and the acquire retries instead of throwing", async () => {
    const dir = await mkTempDir("flume-wait-lock-turn-eperm-");
    const path = join(dir, "flume", "some.lock");
    const log = recording();
    let pending: Promise<WaitLock> | undefined;
    let target: string | undefined;
    try {
      const turn = await plantEarlierTurn(path);
      target = namespacedJoin(turn);
      // Non-vacuity: the turn this case is about is on disk, and the lock
      // file is not — so nothing but the queue can hold the acquire up.
      expect(existsSync(turn)).toBe(true);
      expect(existsSync(path)).toBe(false);
      refusedReads.set(
        target,
        refusedOpen("EPERM", "operation not permitted", target),
      );

      let acquired = false;
      pending = acquireWaitLock({
        path,
        label: "the ship lock",
        log,
        pollMs: 5,
      }).then((lock) => {
        acquired = true;
        return lock;
      });

      // Raced against the acquire itself, so a tree that throws the turn
      // read's errno reds here with the host's own answer instead of burning
      // the wait's whole ceiling on a line that is never coming.
      const line = await Promise.race([
        waitFor(`the wait line for the turn at ${turn}`, () =>
          log.lines.find((l) => l.includes("could not read")),
        ),
        pending.then(() => undefined),
      ]);

      // Waiting, not through: an acquirer that announced a wait and took the
      // lock anyway would satisfy the line alone.
      expect(acquired, "the acquirer took a lock it had not queued for").toBe(
        false,
      );
      // The turn's EPERM was really answered — absent this the case is the
      // ordinary dead-turn pass wearing a different title.
      expect(refusedReadCalls.length).toBeGreaterThan(0);
      // Left standing, and not credited either: the file the acquirer could
      // not read is still there, and no lock file stands beside it.
      expect(
        existsSync(turn),
        "a turn the acquirer could not read was withdrawn as dead",
      ).toBe(true);
      expect(existsSync(path)).toBe(false);
      // And the line says what the operator has to go on here: the errno and
      // the turn file, there being no waiter pid this acquire could read.
      expect(line).toContain("EPERM");
      expect(line).toContain(turn);

      // Readable again, and now the dead pid is read as dead: the wait was a
      // wait, not a refusal to ever pass the turn.
      refusedReads.delete(target);
      const lock = await pending;
      expect(existsSync(turn)).toBe(false);
      expect(holderAt(path)).toBe(process.pid);
      // A turn on disk is an acquirer still waiting for one, so the queue the
      // holder left behind is empty.
      expect(await readdir(waitLockTurnsDir(path))).toEqual([]);
      lock.release();
      expect(existsSync(path)).toBe(false);
    } finally {
      // The acquire this case started settles before the fixture goes: an
      // acquirer still polling a directory this removes throws out of its
      // loop with nobody left to await it.
      if (target !== undefined) refusedReads.delete(target);
      await rm(path, { force: true });
      await pending?.then((lock) => lock.release()).catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("an acquire refuses by name once the bound is spent on EPERMs from a standing turn's open", async () => {
    const dir = await mkTempDir("flume-wait-lock-turn-bound-");
    const path = join(dir, "flume", "some.lock");
    let target: string | undefined;
    try {
      // A turn that never answers: nothing behind it is ever read, which is
      // the one reading the host leaves ambiguous and the only one the bound
      // is spent on.
      const turn = await plantEarlierTurn(path);
      target = namespacedJoin(turn);
      const refused = refusedOpen("EPERM", "operation not permitted", target);
      refusedReads.set(target, refused);

      const refusal: unknown = await acquireWaitLock({
        path,
        label: "the ship lock",
        log: recording(),
        pollMs: 1,
      }).then(
        (lock) => {
          lock.release();
          return null;
        },
        (err: unknown) => err,
      );

      // Retried, which is the whole instrument: the retry is what tells a
      // waiter's unlink still landing from a queue this process cannot read,
      // so an acquirer that threw on the first answer has told them apart
      // with nothing. Bounded is the refusal below — it arrived at all.
      expect(refusedReadCalls.length).toBeGreaterThan(1);
      expect(refusal).toBeInstanceOf(Error);
      // By name, and loud about the turn file: every other reading of a
      // standing EPERM — a directory mode, a foreign handle, a read-only
      // mount — is read off that path by whoever gets the line.
      expect((refusal as Error).message).toContain(
        "could not take the ship lock",
      );
      expect((refusal as Error).message).toContain(turn);
      expect((refusal as Error).message).toContain("EPERM");
      // And the host's own answer rides along rather than being retyped —
      // this one the turn read's, which is the only open that gave one here.
      expect((refusal as Error).cause).toBe(refused);
      // A refusal is not a reclaim, and it is not a lock: the turn stands
      // behind it and no lock file was ever created.
      expect(existsSync(turn)).toBe(true);
      expect(existsSync(path)).toBe(false);
      // The acquirer's own turn went with the acquire that abandoned it: a
      // turn naming this live pid, left standing, would hold the lock shut
      // for the rest of this process's life.
      expect(await readdir(waitLockTurnsDir(path))).toEqual([
        turn.slice(dirname(turn).length + 1),
      ]);
    } finally {
      if (target !== undefined) refusedReads.delete(target);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a standing turn whose open answers an errno outside the contention set throws at once", async () => {
    const dir = await mkTempDir("flume-wait-lock-turn-eacces-");
    const path = join(dir, "flume", "some.lock");
    let target: string | undefined;
    try {
      const turn = await plantEarlierTurn(path);
      target = namespacedJoin(turn);
      const denied = refusedOpen("EACCES", "permission denied", target);
      refusedReads.set(target, denied);

      await expect(
        acquireWaitLock({
          path,
          label: "the ship lock",
          log: recording(),
          pollMs: 1,
        }),
      ).rejects.toBe(denied);
      // At once: the answer reached the caller on the first read of the
      // queue, unretried and unwrapped. The set's other side is the two
      // cases above, where the same injected shape carrying EPERM is waited
      // out instead — a tree with no contention set at the queue reds there,
      // not here.
      expect(refusedReadCalls.length).toBe(1);
      expect(existsSync(path)).toBe(false);
    } finally {
      if (target !== undefined) refusedReads.delete(target);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the ship lock and the worktree lock — sibling ticks take turns at git", () => {
  let scratch: ScratchRepo | undefined;

  afterEach(async () => {
    await scratch?.cleanup();
    scratch = undefined;
  });

  it("a tick waits on a ship lock held by a live pid and says so on its log", async () => {
    scratch = await makeScratchRepo("flume-ship-lock-", "main");
    const repo = scratch.dir;
    const lockPath = join(await gitCommonDir(repo), "flume", "ship.lock");
    await plantLiveHolder(lockPath);
    const log = recording();

    let acquired = false;
    const pending = acquireShipLock(repo, log).then((lock) => {
      acquired = true;
      return lock;
    });

    const line = await waitFor(
      `the wait line for the ship lock at ${lockPath}`,
      () => log.lines.find((l) => l.includes("waiting for the ship lock")),
    );
    // The line names the holder and the file, so an operator staring at a
    // stalled run can tell which process to look at.
    expect(line).toContain(`pid ${process.pid}`);
    expect(line).toContain(lockPath);
    // Said so *and still waiting*: an acquirer that announced a wait and
    // then took the lock from under a live holder would satisfy the line
    // alone.
    expect(acquired, "the acquirer took a lock a live pid still held").toBe(
      false,
    );

    // The holder finishes. The next poll finds the file gone and creates it.
    await rm(lockPath);
    const lock = await pending;
    expect(holderAt(lockPath)).toBe(process.pid);
    lock.release();
    expect(existsSync(lockPath)).toBe(false);
  });

  it("each git worktree add, remove and prune runs under the worktree lock", async () => {
    scratch = await makeScratchRepo("flume-worktree-lock-", "main");
    const repo = scratch.dir;
    const lockPath = join(await gitCommonDir(repo), "flume", "worktrees.lock");
    const wt = join(repo, "wt");
    const log = recording();

    // Ordered so each command's own precondition is the previous one's
    // effect: add plants the tree, remove takes it away, prune sweeps what
    // remove left. Driven through the real git commands rather than a
    // fixture of them (`.claude/rules/engineering.md`, *A seam gate reads
    // what the real writer wrote*).
    const commands: [string, () => Promise<void>][] = [
      [
        "add",
        () => addWorktree({ repoRoot: repo, path: wt, fromRef: "HEAD", log }),
      ],
      ["remove", () => removeWorktree(repo, wt, log)],
      ["prune", () => pruneWorktrees(repo, log)],
    ];

    const blocked: string[] = [];
    for (const [name, run] of commands) {
      await plantLiveHolder(lockPath);
      log.lines.length = 0;

      let done = false;
      const pending = run().then(() => {
        done = true;
      });

      await waitFor(`the wait line for git worktree ${name}`, () =>
        log.lines.find((l) => l.includes("waiting for the worktree lock")),
      );
      expect(done, `git worktree ${name} ran with the lock held`).toBe(false);

      await rm(lockPath);
      await pending;
      // Taken *for the one command*: the guard is gone the moment the
      // command is, so the next mutation is never queued behind this one's
      // caller.
      expect(
        existsSync(lockPath),
        `git worktree ${name} left the worktree lock behind`,
      ).toBe(false);
      blocked.push(name);
    }

    // Vacuity: the verdicts above were reached once per command the title
    // names, in that order. Recorded as the loop ran, because nothing else
    // here counts it: the wait line names the lock and its holder, never the
    // command, so three fall-through iterations and three blocked ones leave
    // the same disk and the same log. Spelled as the literal the title reads
    // rather than mapped off `commands`, so a list that lost an arm is red
    // here instead of agreeing with itself.
    expect(blocked).toEqual(["add", "remove", "prune"]);
    // And the ordering the list was built for held: `add` planted the tree
    // `remove` took away, which is a claim only now that the pin above says
    // `add` ran at all.
    expect(existsSync(wt)).toBe(false);
  });
});

/**
 * `flume exclusive`'s side of the same wait. The verb takes the ship lock the
 * way a sibling tick takes it (spec/cli.md, *Subcommand surface*), so the
 * claim is the one every acquirer here is held to — a live holder is waited
 * on, not reclaimed — read through the verb's own process.
 *
 * Driven as a real `flume exclusive` rather than through the verb's function,
 * because what is being proven is the ordering of two things an in-process
 * call could not separate: the announcement, and the command still not having
 * run. The command writes a marker, so "has not run yet" is a file that is
 * not there while the holder stands.
 */
describe("flume exclusive behind a held ship lock", () => {
  let scratch: ScratchRepo | undefined;

  afterEach(async () => {
    await scratch?.cleanup();
    scratch = undefined;
  });

  it("flume exclusive waits for a held ship lock before running its command", async () => {
    scratch = await makeScratchRepo("flume-exclusive-waits-", "main");
    const repo = scratch.dir;
    const lockPath = join(await gitCommonDir(repo), "flume", "ship.lock");
    const marker = join(repo, "ran.txt");
    await plantLiveHolder(lockPath);

    // Spawned rather than captured on exit: the wait line has to be read
    // while the command has still not run, and a run read after it finished
    // carries both facts with no order between them.
    const run = exec(
      process.execPath,
      [
        TSX_CLI,
        CLI,
        "exclusive",
        "--",
        process.execPath,
        "-e",
        "require('node:fs').writeFileSync(process.argv[1],'ran')",
        marker,
      ],
      { cwd: repo, env: hermeticEnv() },
    );
    let said = "";
    run.child.stderr?.on("data", (chunk: Buffer | string) => {
      said += String(chunk);
    });

    const line = await waitFor(
      `the verb's wait line for the ship lock at ${lockPath}`,
      () => (said.includes("waiting for the ship lock") ? said : undefined),
    );
    // The holder this verb is waiting on, named: an operator at a stalled
    // `flume exclusive` is looking for the pid to wait out.
    expect(line).toContain(`pid ${process.pid}`);
    expect(line).toContain(lockPath);
    // Said so *and the command still not run*: a verb that announced a wait
    // and spawned anyway would satisfy the line alone, which is the whole
    // point of the lock.
    expect(
      existsSync(marker),
      "the command ran while a live holder still held the ship lock",
    ).toBe(false);

    // The holder finishes; the next poll takes the lock and the command runs.
    await rm(lockPath);
    await run;
    expect(existsSync(marker)).toBe(true);
    // And the verb gave the lock back, so the next tick's merge is not queued
    // behind an exited operator command.
    expect(existsSync(lockPath)).toBe(false);
  });
});
