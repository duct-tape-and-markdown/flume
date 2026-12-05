/**
 * waitLock — the wait-and-reclaim guard: the second of flume's two ways to
 * take a lock file, beside the tip claim's refuse-and-reclaim
 * (`acquireTipClaim`, `src/git.ts`).
 *
 * The two differ in exactly one decision and share everything else. Both
 * exclusive-create a file carrying the holder's pid and instant
 * (`renderPidClaim`, `src/pidClaim.ts`), both reclaim a file whose recorded
 * pid names no live process, and both give the file up through the one drop
 * that removes only what the holder calling it created (`atMostOnceDrop`,
 * `src/pidClaim.ts`). What a live holder means is where they
 * part: the tip claim says "another engine run owns this tip" and refuses,
 * while the guards here say "a sibling tick of *this* run is at git right
 * now" and wait for its turn to end (spec/loop.md, *The ship lock and the
 * worktree lock — sibling ticks take turns at git*).
 *
 * **Turns here are turns**: an acquirer that has to wait plants a standing
 * claim of its own beside the lock file, and no acquirer creates the lock
 * while a live standing claim that arrived before it stands. Without that
 * queue, waiting is first-come-first-*woken*: a holder that releases and
 * re-acquires in the same breath — which is what a merge stage carrying span
 * after span does — wins every race against a waiter asleep until its next
 * poll, and an operator's `flume exclusive` can wait out a whole run for a
 * lock that is free microseconds at a time.
 *
 * Nothing here knows which resource it is guarding: the caller names the
 * file and the phrase the wait announces itself with. Composing the two
 * git-common-dir guards on top — `acquireShipLock` and the worktree lock —
 * is `src/git.ts`'s, which is where the common dir is resolved.
 */

import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Logger } from "./log.js";
import { namespacedJoin } from "./paths.js";
import {
  atMostOnceDrop,
  livePidClaimAt,
  type PidClaim,
  renderPidClaim,
} from "./pidClaim.js";

/**
 * How long an acquirer sleeps between two liveness probes of a live holder.
 *
 * Engine-internal and deliberately not a chain knob: `flume status` prints
 * nothing about either lock, no verb drops one, and the one verb that takes
 * one takes it on an operator's behalf (`exclusiveVerb`,
 * `src/cliExclusive.ts`) rather than on a chain's (spec/loop.md, *The ship
 * lock and the worktree lock — sibling ticks take turns at git*), so a chain
 * has nothing to key a policy off. The value trades a wait's tail latency
 * against the probe's cost, and at one merge span per tick the lock is
 * uncontended anyway. It is not what decides who goes next — the standing
 * claims below are ({@link waitLockTurnsDir}) — so a slow poll costs a turn
 * latency and never a turn.
 */
const DEFAULT_POLL_MS = 250;

/**
 * How many `EPERM`s in a row an acquire may answer before it refuses instead
 * of waiting — counted over every open of the lock file the acquire makes:
 * the exclusive create, and the holder probe behind it
 * ({@link probeHolder}). The host answers the two the same way and the
 * answer means the same thing, so one bound covers both.
 *
 * win32 answers an open of a name whose unlink has not finished landing with
 * `EPERM`, where posix answers `EEXIST` to the create and reads the file
 * fine (measured on the `windows` lane: run 47425319445 walled a merge stage
 * with `EPERM: operation not permitted, open '…\flume\ship.lock'`; libuv's
 * mapping is nodejs/node#22208). That wall names an open of the lock file,
 * which is what both the create and the probe's read are
 * (`.claude/rules/platform-facts.md`, *A read that fails after the open
 * names no path*), so neither is ruled out as its source. On that host
 * `EPERM` is the second spelling of "somebody got here first", and an
 * acquire that threw on it — from either open — abandoned a turn it was
 * entitled to wait for.
 *
 * The errno carries no second reading of its own — a directory this process
 * may not write at all answers exactly the same way — so the retry is the
 * only thing that tells the two apart: contention clears within a poll or
 * two, a wall never does. Hence a bound, where the `EEXIST` wait has none:
 * that wait is bounded by a holder's liveness, and this one has no readable
 * holder to probe when the refusal is the directory's rather than a
 * sibling's.
 *
 * Engine-internal for the reason {@link DEFAULT_POLL_MS} is: no chain has
 * anything to key a policy off here.
 */
const CONTENDED_OPEN_ATTEMPTS = 20;

/**
 * Where the acquirers waiting for the lock file at `path` state their turns:
 * one file per waiting acquirer, each the same pid-and-instant statement the
 * lock file itself carries (`renderPidClaim`, `src/pidClaim.ts`), so a
 * waiter's death is read by the same liveness probe as a holder's.
 *
 * A directory beside the lock rather than a field inside it, because the
 * queue has to be writable by a process that does *not* hold the lock —
 * which is every process in it. Exported so the suite can plant a turn the
 * real writer cannot: a dead waiter's, which needs a pid minted outside the
 * host's range rather than harvested (`.claude/rules/platform-facts.md`, *A
 * reaped pid returns to the host's allocation pool*).
 *
 * The order is the filename's, and the name leads with the arrival instant
 * in zero-padded epoch milliseconds, so byte order is arrival order. A
 * foreign name sorts somewhere and is read like any other claim: live, it
 * holds its place; dead or unparsable, the next acquirer past it removes it.
 */
export function waitLockTurnsDir(path: string): string {
  return `${path}.waiting`;
}

/** A standing claim this acquirer planted, and where it stands. */
interface StandingTurn {
  /** The filename, which is this turn's place in the order. */
  readonly name: string;
  /** The file to withdraw when the turn is taken or abandoned. */
  readonly path: string;
}

/**
 * Tie-break within one millisecond of one process, so two acquires in one
 * process never compose the same turn name. Concurrent in-process acquires
 * of one lock still wait on each other's live pid — which is why the merge
 * stage serializes its spans before they reach the lock (`src/waveTick.ts`).
 */
let turnSeq = 0;

/** Plant this acquirer's turn in `dir`, stamped with the instant it arrived. */
async function plantStandingTurn(dir: string): Promise<StandingTurn> {
  const at = new Date();
  const name = `${String(at.getTime()).padStart(14, "0")}-${process.pid}-${turnSeq++}`;
  const path = join(dir, name);
  await mkdir(namespacedJoin(dir), { recursive: true });
  await writeFile(namespacedJoin(path), renderPidClaim(process.pid, at), {
    flag: "wx",
  });
  return { name, path };
}

/** Withdraw a standing turn. Already gone is already the outcome asked for. */
async function withdrawStandingTurn(path: string): Promise<void> {
  try {
    await unlink(namespacedJoin(path));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

/**
 * The holder of the earliest live turn in `dir` that is not `mine`, or `null`
 * when this acquirer's own turn is the earliest one standing.
 *
 * Every dead turn it passes is removed on the way: a waiter whose process
 * died states a turn nobody will take, and left standing it would hold the
 * lock shut for as long as the file lasts. Turns at or after `mine` are not
 * read at all — they arrived later, so nothing about them can be this
 * acquirer's business.
 */
async function turnAhead(
  dir: string,
  mine: string | undefined,
): Promise<PidClaim | null> {
  let names: string[];
  try {
    names = await readdir(namespacedJoin(dir));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  for (const name of names.sort()) {
    if (name === mine) return null;
    const path = join(dir, name);
    const waiter = await livePidClaimAt(path);
    if (waiter !== null) return waiter;
    await withdrawStandingTurn(path);
  }
  return null;
}

/**
 * What one acquire's probe of the lock file's recorded holder saw.
 *
 * Three readings where `livePidClaimAt` (`src/pidClaim.ts`) answers two,
 * because the probe's own open is refused the way the create beside it is:
 * on win32 a lock file whose unlink has not finished landing answers `EPERM`
 * to every open of it, the probe's read included
 * ({@link CONTENDED_OPEN_ATTEMPTS}).
 */
type ProbedHolder =
  /** The live holder the file states — a sibling's turn to wait out. */
  | { readonly kind: "held"; readonly by: PidClaim }
  /**
   * No live holder: no file, a file naming no usable pid, or a dead one.
   * This is the reading a reclaim is taken on.
   */
  | { readonly kind: "free" }
  /**
   * The host answered the probe's own open `EPERM`, so what the file states
   * is unread. Neither of the above, and never reclaimed over: a claim this
   * acquire could not read is not a dead one, and unlinking it would take a
   * live sibling's lock out from under it.
   */
  | { readonly kind: "contended"; readonly err: unknown };

/**
 * Read the holder the lock file at `path` states, folding the one read
 * failure that is contention rather than a wall.
 *
 * The fold lands here and not in the shared read (`readPidClaimAt`,
 * `src/pidClaim.ts`), whose contract is that an unreadable guard file never
 * reports as an absent one: every other guard flume has reclaims on that
 * `null`, so folding there would reclaim over a live holder. Only this
 * acquire has a third answer to give the reading — the bounded wait below.
 */
async function probeHolder(path: string): Promise<ProbedHolder> {
  try {
    const holder = await livePidClaimAt(path);
    return holder === null ? { kind: "free" } : { kind: "held", by: holder };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EPERM") throw err;
    return { kind: "contended", err };
  }
}

/** A held wait-lock, and the one way to give it up. */
export interface WaitLock {
  /** The file on disk this holder created. */
  readonly path: string;
  /**
   * Remove the lock file **this acquire created**, and only that one. The tip
   * claim's release and this one are the same drop, not the same shape twice
   * (`atMostOnceDrop`, `src/pidClaim.ts`): a second call unlinks nothing, so
   * a lock released twice cannot take a waiting sibling's turn from under it,
   * and a first call that could not unlink at all says so on the acquirer's
   * log rather than reading as released. Synchronous, so an exit handler can
   * call it.
   */
  release: () => void;
}

/**
 * Take `path` as a wait-and-reclaim lock, returning once this process holds
 * it — and once every acquirer that arrived before it has had its turn.
 *
 * Exclusive-create (`wx`) is the whole arbitration *for the lock file*: the
 * loser of a race is told so by the host — `EEXIST` everywhere, and `EPERM`
 * on win32 while the last holder's unlink is still landing
 * ({@link CONTENDED_OPEN_ATTEMPTS}) — and reads the winner's statement
 * rather than deciding anything from timing. On either, the recorded holder
 * is probed with the same signal-0 liveness check every other guard in the
 * engine uses (`livePidClaimAt`, `src/pidClaim.ts`):
 *
 * - **live** — wait. Plant this acquirer's turn ({@link waitLockTurnsDir}) if
 *   it has none yet, sleep `pollMs` and try again, re-probing each round so a
 *   holder that dies mid-wait is reclaimed by the next pass rather than
 *   waited on forever.
 * - **dead, or a statement naming no usable pid** — reclaim: unlink and
 *   retry the create. A concurrent reclaimer may win the unlink race, so the
 *   retry's own `EEXIST` re-probes rather than assuming this call won.
 *
 * Every other errno throws at once: a path this process cannot write is not a
 * sibling's turn, and waiting on one is a stall with nothing to wait for
 * (`.claude/rules/engineering.md`, *Loud or nothing*). `EPERM` is the one
 * answer the host gives both meanings, so it is the one answer the retry has
 * to tell apart — and it is read that way whichever of this acquire's two
 * opens of the lock file answered it. The probe's own `EPERM`
 * ({@link probeHolder}) is the create's ambiguous answer arriving one syscall
 * later, so it takes the same wait, and never the reclaim: a claim this
 * acquire could not read is not a dead one. An `EPERM` with a live holder
 * behind it is read as the wait above, and an `EPERM` with nothing readable
 * behind it at all spends the bound — {@link CONTENDED_OPEN_ATTEMPTS} of
 * those in a row and the acquire refuses, naming the lock file.
 *
 * The create is only reached when no earlier live turn stands, so the queue
 * — not the poll — is what decides who goes next, and a holder releasing and
 * re-acquiring joins the back of it like any other arrival. The turn is
 * withdrawn the moment the lock is held, so a turn on disk is always an
 * acquirer still waiting for one.
 *
 * The wait is unbounded by design. A holder is a sibling tick of this same
 * run, bounded by that tick's own timeout, and its death is what the
 * liveness probe reads — so there is no deadline here that would not be
 * either a duplicate of the tick timeout or a reclaim over a live writer.
 *
 * The wait is announced once per thing waited on rather than once per poll: a
 * spin of identical lines is how a log stops being read. A holder or an
 * earlier turn that changes — the first one finished and a third tick is
 * ahead of this one now — announces again, because that is a different fact.
 */
export async function acquireWaitLock(opts: {
  /** The lock file to create. Its parent is created if absent. */
  path: string;
  /** What the wait line calls this lock, e.g. `the ship lock`. */
  label: string;
  /** Where the wait announces itself. */
  log: Logger;
  /** Override for {@link DEFAULT_POLL_MS} — the suites' short poll. */
  pollMs?: number;
}): Promise<WaitLock> {
  const { path, label, log } = opts;
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  const target = namespacedJoin(path);
  const turns = waitLockTurnsDir(path);
  await mkdir(namespacedJoin(dirname(path)), { recursive: true });
  let mine: StandingTurn | undefined;
  let announced: string | undefined;
  /**
   * Opens of the lock file this acquire has had answered with an unexplained
   * `EPERM` in a row — its creates and its holder probes alike. Consecutive,
   * not cumulative: every holder that releases reopens win32's unlink
   * window, so a long honest wait can collect one per turn ahead of it, and
   * a cumulative count would refuse a contended acquire for having been
   * patient.
   */
  let contendedOpens = 0;
  /** Say what this acquirer is waiting on, once per distinct answer. */
  const announce = (what: string, line: string): void => {
    if (announced === what) return;
    announced = what;
    log.info(line);
  };
  try {
    for (;;) {
      const ahead = await turnAhead(turns, mine?.name);
      if (ahead !== null) {
        mine ??= await plantStandingTurn(turns);
        announce(
          `turn ${ahead.pid}`,
          `[flume] waiting for ${label} behind the turn of pid ${ahead.pid} (${path})`,
        );
        await sleep(pollMs);
        continue;
      }
      try {
        await writeFile(target, renderPidClaim(process.pid, new Date()), {
          flag: "wx",
        });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EEXIST" && code !== "EPERM") throw err;
        const probe = await probeHolder(path);
        // The bound is spent by the ambiguous answers only — an `EPERM` with
        // nothing readable behind it, from either open. An `EEXIST` over a
        // file this acquire could read is contention by definition, and a
        // named live holder is contention whichever errno reported it:
        // either says there is a sibling at the other end of this wait, so
        // the count starts over and a patient acquirer is never refused for
        // waiting.
        const ambiguous =
          probe.kind === "contended" ||
          (code === "EPERM" && probe.kind === "free");
        if (ambiguous) {
          if (++contendedOpens >= CONTENDED_OPEN_ATTEMPTS) {
            // The bound is spent, so this is a wall and not a turn. Named
            // loudly, with the file the host refused, because every other
            // reading — a directory mode, a foreign handle, a mount gone
            // read-only — is outside this process and read off that path.
            // The cause is the host's own answer, from whichever of the two
            // opens gave it.
            throw new Error(
              `[flume] could not take ${label} (${path}): the host answered ` +
                `EPERM to ${CONTENDED_OPEN_ATTEMPTS} opens of it in a row, ` +
                `so this is a path this process cannot write rather than a ` +
                `sibling tick's turn`,
              { cause: probe.kind === "contended" ? probe.err : err },
            );
          }
        } else {
          contendedOpens = 0;
        }
        if (probe.kind === "held") {
          mine ??= await plantStandingTurn(turns);
          announce(
            `holder ${probe.by.pid}`,
            `[flume] waiting for ${label} held by pid ${probe.by.pid} (${path})`,
          );
          await sleep(pollMs);
          continue;
        }
        if (probe.kind === "free") {
          // Reclaim. Loud or nothing (`.claude/rules/engineering.md`): only
          // ENOENT — another reclaimer won the race — is swallowed, so an
          // EACCES becomes an error here instead of spinning this loop
          // forever. A `contended` probe reaches no reclaim at all: the file
          // states a holder this acquire never read, and removing it would
          // take a live sibling's lock.
          try {
            await unlink(target);
          } catch (unlinkErr) {
            if ((unlinkErr as NodeJS.ErrnoException).code !== "ENOENT") {
              throw unlinkErr;
            }
          }
          // After an `EEXIST` reclaim the retry has something new to answer
          // — a name this acquirer just removed — so it goes straight back
          // to the create.
          if (code === "EEXIST") continue;
        }
        // An `EPERM`, from the create or from the probe, with no live holder
        // read behind it. The name may be mid-unlink with nothing of this
        // acquirer's to remove, and a bound of tight retries would be spent
        // inside a millisecond, refusing over a contention that was never
        // given a poll to clear. So the retries are spread the way a wait is
        // — which is what makes the bound mean anything. Announced on the
        // same once-per-answer dedupe as a wait, because an operator watching
        // the stall has no holder pid to look for here — only the errno.
        announce(
          "contended open",
          `[flume] waiting to create ${label} (${path}): the host answered EPERM`,
        );
        await sleep(pollMs);
        continue;
      }
      // The drop narrates through this acquirer's own log, not the console:
      // a lock this process cannot give up stalls every sibling's turn with
      // no reclaim to refuse on, so the line is this guard's only loudness
      // (`atMostOnceDrop`, `src/pidClaim.ts`).
      const lock: WaitLock = { path, release: atMostOnceDrop(target, log) };
      if (mine !== undefined) {
        // The turn is spent: this acquirer holds the lock, and a turn left
        // standing beside it would queue every later acquirer behind a wait
        // that already ended. Taken here rather than on the way out, so a
        // withdrawal that fails gives the lock back instead of leaving one
        // held by a caller that never received it.
        try {
          await withdrawStandingTurn(mine.path);
        } catch (err) {
          lock.release();
          throw err;
        }
        mine = undefined;
      }
      return lock;
    }
  } finally {
    if (mine !== undefined) {
      // Abandoned mid-wait — a throw out of the probe, the reclaim or the
      // sleep. The turn names a live pid and sorts ahead of every later
      // arrival, so left standing it holds the lock shut for the rest of this
      // process's life. The withdrawal rides the unwind, so its own failure
      // is said on the log rather than thrown over the error that caused it
      // (`.claude/rules/engineering.md`, *Loud or nothing*).
      try {
        await withdrawStandingTurn(mine.path);
      } catch (err) {
        log.warn(
          `[flume] could not withdraw this acquirer's turn for ${label} ` +
            `(${mine.path}): ${String(err)}`,
        );
      }
    }
  }
}
