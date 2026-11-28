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
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
import { parsePidClaim, renderPidClaim } from "../src/pidClaim.ts";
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
import { waitFor } from "./helpers/waitFor.ts";

// This file starts processes (`git worktree` and the scratch repo's seed), so
// it declares the lane's one budget — cases and hooks alike — once here
// rather than inheriting the runner's default (`SPAWN_BUDGET_MS`,
// `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/** A logger that keeps every line, so a wait's announcement is readable. */
function recording(): Logger & { lines: string[] } {
  const lines: string[] = [];
  return { lines, info: (l) => lines.push(l), warn: () => {}, error: () => {} };
}

/** Who the guard file at `path` names, or `null` when there is no file. */
async function holderAt(path: string): Promise<number | null> {
  if (!existsSync(path)) return null;
  return parsePidClaim(await readFile(path, "utf8"))?.pid ?? null;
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
      expect(await holderAt(path)).toBe(process.pid);
      expect(await holderAt(path)).not.toBe(stale);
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
      expect(await holderAt(lock.path)).toBe(process.pid);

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
      expect(await holderAt(path)).toBe(process.pid);

      // The first acquirer's exit handler, firing after its `finally` already
      // dropped: the drop is spent, so this call unlinks nothing.
      first.release();

      expect(
        existsSync(path),
        "a spent release removed the later holder's lock file",
      ).toBe(true);
      expect(await holderAt(path)).toBe(process.pid);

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
      expect(await holderAt(path)).toBe(process.pid);
      // And the re-acquire is behind it, still waiting — the ordering, not
      // just the first winner.
      expect(taken).toEqual(["waiter"]);

      w.release();
      const r = await reacquire;
      expect(taken).toEqual(["waiter", "reacquire"]);
      expect(await holderAt(path)).toBe(process.pid);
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
      expect(await holderAt(path)).toBe(process.pid);

      lock.release();
      expect(existsSync(path)).toBe(false);
    } finally {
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
    expect(await holderAt(lockPath)).toBe(process.pid);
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
      ["add", () => addWorktree({ repoRoot: repo, path: wt, fromRef: "HEAD", log })],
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

      await waitFor(
        `the wait line for git worktree ${name}`,
        () => log.lines.find((l) => l.includes("waiting for the worktree lock")),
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
      () =>
        said.includes("waiting for the ship lock") ? said : undefined,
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
