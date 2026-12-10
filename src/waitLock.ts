/**
 * waitLock — the wait-and-reclaim guard: the second of flume's two ways to
 * take a lock file, beside the tip claim's refuse-and-reclaim
 * (`acquireTipClaim`, `src/git.ts`).
 *
 * The two differ in exactly one decision and share everything else. Both
 * exclusive-create a file carrying the holder's pid and instant
 * (`renderPidClaim`, `src/pidClaim.ts`), both read the host's refusal of that
 * create through the one reading of it (`readRefusedCreate`,
 * `src/pidClaim.ts`) — the holder that won, the stale file reclaimed on the
 * way, or win32's ambiguous `EPERM` — and both give the file up through the
 * one drop that removes only what the holder calling it created
 * (`atMostOnceDrop`, `src/pidClaim.ts`). What a live holder means is where they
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

import type { Logger } from "./log.ts";
import { namespacedJoin } from "./paths.ts";
import {
  atMostOnceDrop,
  contendedCreateRefusal,
  CONTENDED_OPEN_ATTEMPTS,
  DEFAULT_GUARD_POLL_MS,
  type PidClaim,
  probeHolder,
  readRefusedCreate,
  renderPidClaim,
} from "./pidClaim.ts";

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

/** What the earliest turn standing ahead of this acquirer's says. */
type TurnAhead =
  /**
   * Nothing ahead: this acquirer's own turn is the earliest one standing, or
   * there are no turns at all. The create is reached on this answer alone.
   */
  | { readonly kind: "clear" }
  /** The live waiter whose turn comes first. Waited out. */
  | { readonly kind: "standing"; readonly by: PidClaim }
  /**
   * A turn whose own open the host answered `EPERM`, so what it states is
   * unread. Left standing — a turn this acquirer could not read is not a dead
   * one, exactly as a lock file it could not read names no holder to reclaim
   * over — and the bound is what tells a waiter's unlink still landing from a
   * queue this process cannot read at all.
   */
  | {
      readonly kind: "unreadable";
      readonly path: string;
      readonly err: unknown;
    };

/**
 * The earliest turn in `dir` that is not `mine`, read the way the lock file
 * itself is read: the live waiter holding it, the refusal that leaves it
 * standing, or nothing ahead at all. The reading is `probeHolder`'s
 * (`src/pidClaim.ts`) — a standing turn is the same pid-and-instant statement
 * the lock file carries, so the host refuses an open of one for the same
 * reasons and the answer means the same thing.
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
): Promise<TurnAhead> {
  let names: string[];
  try {
    names = await readdir(namespacedJoin(dir));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return { kind: "clear" };
    throw err;
  }
  for (const name of names.sort()) {
    if (name === mine) return { kind: "clear" };
    const path = join(dir, name);
    const waiter = await probeHolder(path);
    if (waiter.kind === "held") return { kind: "standing", by: waiter.by };
    if (waiter.kind === "contended")
      return { kind: "unreadable", path, err: waiter.err };
    await withdrawStandingTurn(path);
  }
  return { kind: "clear" };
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
 * Exclusive-create (`wx`) is the whole arbitration *for the lock file*, and
 * what the host's refusal of one says is `readRefusedCreate`'s
 * (`src/pidClaim.ts`) — the reading the refuse-and-reclaim stake takes too.
 * This loop answers its three:
 *
 * - **a live holder** — wait. Plant this acquirer's turn
 *   ({@link waitLockTurnsDir}) if it has none yet, sleep `pollMs` and try
 *   again, re-reading each round so a holder that dies mid-wait is reclaimed
 *   by the next pass rather than waited on forever.
 * - **reclaimed** — the file named no live holder and is gone, so the create
 *   is retried at once. A concurrent reclaimer may win the unlink race, so
 *   the retry's own refusal is read again rather than assuming this call won.
 * - **unexplained** — an `EPERM` with nothing readable behind it, from the
 *   create or from the probe one syscall later. Nothing here names a holder
 *   to wait out, so this wait is bounded where the other two are not: spend
 *   one of {@link CONTENDED_OPEN_ATTEMPTS}, announce the errno, sleep
 *   `pollMs`, and refuse by name once the bound is spent.
 *
 * Every other errno throws at once, out of that same reading: a path this
 * process cannot write is not a sibling's turn, and waiting on one is a stall
 * with nothing to wait for (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 *
 * The queue read ahead of the create answers the same three, and for the same
 * reason — a standing turn is the lock file's own statement in another file
 * ({@link waitLockTurnsDir}), so the host refuses an open of one identically.
 * A live waiter is waited out, a dead one is reclaimed, and an `EPERM` with
 * nothing readable behind it leaves the turn standing and spends the bound
 * above (`turnAhead`). An acquire that walled at the queue instead would have
 * abandoned a lock it had every right to wait for, one file short of the
 * reading it already took.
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
  /**
   * Override for `DEFAULT_GUARD_POLL_MS` (`src/pidClaim.ts`) — the suites'
   * short poll.
   */
  pollMs?: number;
}): Promise<WaitLock> {
  const { path, label, log } = opts;
  const pollMs = opts.pollMs ?? DEFAULT_GUARD_POLL_MS;
  const target = namespacedJoin(path);
  const turns = waitLockTurnsDir(path);
  await mkdir(namespacedJoin(dirname(path)), { recursive: true });
  let mine: StandingTurn | undefined;
  let announced: string | undefined;
  /**
   * Opens this acquire has had answered with an unexplained `EPERM` in a row
   * — its creates of the lock file, its holder probes of it, and its reads of
   * the turns standing ahead of it alike, every one of them an open of a
   * pid-claim file the host refuses for the same reason
   * ({@link CONTENDED_OPEN_ATTEMPTS}). Consecutive, not cumulative: every
   * holder that releases and every waiter that takes its turn reopens win32's
   * unlink window, so a long honest wait can collect one per turn ahead of
   * it, and a cumulative count would refuse a contended acquire for having
   * been patient.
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
      if (ahead.kind === "unreadable") {
        // The create's own ambiguous answer, arriving from the queue instead:
        // nothing here names a waiter to wait out either, so it spends the
        // same bound and refuses by the same name — with the turn file it
        // could not read, that being the path whose other readings an
        // operator has to go on.
        if (++contendedOpens >= CONTENDED_OPEN_ATTEMPTS) {
          throw contendedCreateRefusal(label, ahead.path, ahead.err);
        }
        mine ??= await plantStandingTurn(turns);
        announce(
          `unreadable turn ${ahead.path}`,
          `[flume] waiting for ${label} behind a turn this acquirer could not ` +
            `read (${ahead.path}): the host answered EPERM`,
        );
        await sleep(pollMs);
        continue;
      }
      if (ahead.kind === "standing") {
        // A turn this acquirer did read names a waiter at the other end of
        // the wait, so the count starts over the way a named holder's does.
        contendedOpens = 0;
        mine ??= await plantStandingTurn(turns);
        announce(
          `turn ${ahead.by.pid}`,
          `[flume] waiting for ${label} behind the turn of pid ${ahead.by.pid} (${path})`,
        );
        await sleep(pollMs);
        continue;
      }
      try {
        await writeFile(target, renderPidClaim(process.pid, new Date()), {
          flag: "wx",
        });
      } catch (err) {
        const refused = await readRefusedCreate(path, err);
        // The bound is spent by the ambiguous answers only. A named live
        // holder is contention whichever errno reported it, and a reclaim is
        // contention by definition: either says there is a sibling at the
        // other end of this wait, so the count starts over and a patient
        // acquirer is never refused for waiting.
        if (refused.kind === "unexplained") {
          if (++contendedOpens >= CONTENDED_OPEN_ATTEMPTS) {
            throw contendedCreateRefusal(label, path, refused.err);
          }
        } else {
          contendedOpens = 0;
        }
        if (refused.kind === "held") {
          mine ??= await plantStandingTurn(turns);
          announce(
            `holder ${refused.by.pid}`,
            `[flume] waiting for ${label} held by pid ${refused.by.pid} (${path})`,
          );
          await sleep(pollMs);
          continue;
        }
        // A name this acquirer just reclaimed: the create has something new
        // to answer, so the retry goes straight back to it.
        if (refused.kind === "reclaimed") continue;
        // An `EPERM` with no live holder read behind it. The retries are
        // spread the way a wait is — which is what makes the bound mean
        // anything — and announced on the same once-per-answer dedupe as a
        // wait, because an operator watching the stall has no holder pid to
        // look for here, only the errno.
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
