/**
 * pidClaim — the statement every one of flume's process guards writes, held
 * in one place so they spell it once (`.claude/rules/engineering.md`, "The
 * fix lands at the mechanism").
 *
 * The loop lock (`<flumeDir>/loop.pid`), the tip claim
 * (`<git-common-dir>/flume/tip-claims/<ref path>`) and the per-entry claim
 * (`<git-common-dir>/flume/claims/<checkout>/<slug>`) guard different
 * resources under different keying, and each records the same two facts about its holder:
 * the pid on the first line, the instant it took the guard on the second
 * (spec/loop.md, "The loop lock and the tip claim").
 *
 * The statement is open at the bottom, and the tip claim uses that: it states
 * the state root its holder resolved on a third line, because the tip is the
 * one resource two state roots in one checkout contend for, and a refusal
 * there has two roots to name rather than none (spec/loop.md, "The loop lock
 * and the tip claim"). A guard whose own path already says its root — the loop
 * lock, keyed by that root — states nothing there, and a reader that wants
 * only the lines above ignores whatever follows them.
 *
 * **The pid stays first because liveness is what every reader needs and the
 * instant is what one reader needs.** A reader after liveness takes line one,
 * where every reader has always looked; `flume status` bounds the live run's
 * spend by line two rather than by the lock file's mtime, which no writer
 * contracts and which an archive restore, a `touch`, or a backup tool moves
 * under a running loop.
 *
 * The read that turns a guard file into a live claim sits here too
 * ({@link livePidClaimAt}), because every guard flume has takes it and a
 * fourth spelling of "parse it, then signal-0 its pid" is how two of them
 * come to disagree about what a truncated file means
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*). Each
 * guard keeps only the path it addresses its own file by: the loop lock's
 * accessor read is {@link liveLoopClaim} below, the tip claim's ref-keyed
 * one is `liveTipClaim` (`src/git.ts`), and the two git-common-dir wait
 * locks hand `acquireWaitLock` (`src/waitLock.ts`) theirs.
 *
 * The refuse-and-reclaim *stake* the two exclusive guards take sits here too
 * ({@link stakePidClaim}), for the reason the read does: one `wx` create, one
 * `EEXIST` probe, one dead-holder reclaim and one drop, so the tip claim and
 * the entry claim cannot come to disagree about what a stale file is or about
 * whose file a release removes. The wait locks keep their own loop, which
 * parts from it at exactly one decision (`acquireWaitLock`,
 * `src/waitLock.ts`) — but not their own drop: giving a guard file up is
 * {@link atMostOnceDrop} here, taken by the stake and by the wait locks
 * alike, because "whose file does this release remove" is one answer for
 * every guard flume has and the loop they differ in does not reach it.
 *
 * Nothing beyond the statement, that read and that stake here: what to do
 * about a live claim — refuse, wait, leave the entry to its holder — belongs
 * to the guard that read it.
 */

import { unlinkSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { consoleLogger, type Logger } from "./log.js";
import { loopLockPath, namespacedJoin } from "./paths.js";

/** A guard file's holder, as the holder itself stated it. */
export interface PidClaim {
  /** The pid on the first line. Positive and finite, or there is no claim. */
  readonly pid: number;
  /**
   * When the holder took the guard, from the second line, in epoch
   * milliseconds. Absent when the file states no parsable instant — a claim
   * written by a flume before 0.17, or one a hand rolled. A reader that needs
   * the instant refuses or withholds rather than substituting one
   * (`.claude/rules/engineering.md`, "Loud or nothing"); a reader that needs
   * only the pid is unaffected.
   */
  readonly atMs?: number;
  /**
   * The state root the holder resolved, from the third line. Absent when the
   * guard states none — the loop lock and the entry claim state two lines,
   * and so does a tip claim written before the third line existed. A reader
   * that needs the root says so rather than substituting one
   * (`.claude/rules/engineering.md`, "Loud or nothing"); a reader after
   * liveness or the instant is unaffected.
   */
  readonly stateRoot?: string;
}

/**
 * The statement a guard writes when it takes the guard: `pid`, a newline, the
 * ISO-8601 instant, a trailing newline — and, where the caller names one,
 * `stateRoot` on a third line under them. `at` is passed rather than read from
 * the clock here, so the caller that takes the guard is the one that says
 * when; `stateRoot` likewise, so no guard file carries a root this module
 * inferred (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * The third line is block text and the decode below reads it as such, so a
 * `stateRoot` no line holds as it is — a `\n` or `\r` inside it, whitespace
 * at either end — would leave a statement this module's own reader changes:
 * a line stating a root that is not the caller's, or a root
 * {@link parsePidClaim} trims to a neighbouring one and hands back
 * confidently. Nothing is refused here all the same. The root a guard states
 * is the one the resolution reached, and the resolution refuses an
 * unspellable one where the operator's value resolved, before any verb's
 * work — `UnspellableStateRootError` (`src/cliStateDirs.ts`), on the shared
 * predicate every other writer and reader of a block line takes
 * (`blockLineHolds`, `src/blockLine.ts`). A second refusal at this write
 * would be that one re-decided three layers down, where the only callers
 * left are the ones it already passed
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 */
export function renderPidClaim(
  pid: number,
  at: Date,
  stateRoot?: string,
): string {
  const head = `${pid}\n${at.toISOString()}\n`;
  return stateRoot === undefined ? head : `${head}${stateRoot}\n`;
}

/**
 * Decode a guard file's contents. `null` when the first line names no usable
 * pid — an empty file, a truncated write, a hand-edited one — which every
 * caller reads as "no live holder" and reclaims over, the same reading a
 * dead pid gets.
 *
 * Every line under the first is decoded independently: a claim whose instant
 * is missing or unparsable, or that states no state root, still names its
 * holder, because refusing the pid there would turn a cosmetic difference into
 * a reclaim over a live supervisor. That is what lets the statement grow a
 * line without the guards that do not write it changing what they read.
 */
export function parsePidClaim(raw: string): PidClaim | null {
  const [pidLine = "", atLine = "", rootLine = ""] = raw.split("\n");
  const pid = Number(pidLine.trim());
  if (!Number.isFinite(pid) || pid <= 0) return null;
  const atMs = Date.parse(atLine.trim());
  const stateRoot = rootLine.trim();
  return {
    pid,
    ...(Number.isFinite(atMs) ? { atMs } : {}),
    ...(stateRoot === "" ? {} : { stateRoot }),
  };
}

/**
 * How a reader names the state root a claim's holder stated: the root itself,
 * or — where the holder stated none — that it stated none. Never the reader's
 * own root substituted for the holder's, which is the one reading that turns
 * a fact into a mismatch nobody declared
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * One spelling, because both readers of that third line state the same fact
 * about it: the tip claim's refusal (`TipClaimHeldError`, `src/git.ts`) and
 * `flume status`'s claim row (`src/cliStatus.ts`). Takes the field rather
 * than the whole claim, so a reader holding only the root it decoded — the
 * refusal, which carries the holder's root as its own field — reaches it too.
 */
export function statedStateRoot(stateRoot: string | undefined): string {
  return stateRoot ?? "a state root it did not state";
}

/**
 * What the guard file at `path` states about its holder, when that holder is
 * a live process — `null` for no file, an unparsable one, or a dead/not-ours
 * pid (stale; callers reclaim over it). The read is
 * {@link readPidClaimAt}'s and so is everything it refuses; this is the one
 * reading a reclaim needs, with the three the read answers folded into the
 * `null` every reclaim branch already takes.
 *
 * The whole claim, not the pid alone, because `flume status` reports the loop
 * lock's holder *and* bounds the run's spend by its instant — one read answers
 * both rather than a liveness probe beside a second read of the same file. A
 * caller that needs only liveness drops the instant on the floor.
 */
export async function livePidClaimAt(path: string): Promise<PidClaim | null> {
  const read = await readPidClaimAt(path);
  return read.kind === "stated" && read.live ? read.claim : null;
}

/**
 * What one read of the guard file at `path` saw: no file at all, a file whose
 * first line names no usable pid, or the holder it states beside whether that
 * holder is still running.
 *
 * The three readings apart, because a caller that *reports* the guard rather
 * than reclaiming over it owes the difference: `flume status` names a stale
 * lock's holder in the object it prints while the row beside it says only that
 * the process is dead (spec/cli.md, *`flume status --json` carries the same
 * facts*), and a read folding dead into absent leaves that caller nothing to
 * name. Every caller that only decides whether to reclaim takes
 * {@link livePidClaimAt} above and sees one `null`.
 *
 * The statement is {@link parsePidClaim}'s: the pid off the first line, the
 * claim instant off the second where the holder stated one, the state root off
 * the third where the guard writes one. One read answers all of them, rather
 * than a liveness probe beside a second read of the same file.
 *
 * Absent (`ENOENT`) is the only no-file reading; any other read failure
 * (permission denied, a symlink loop, a path too long for the platform, …)
 * throws (`.claude/rules/engineering.md`, *Loud or nothing*). An `absent` from
 * an unreadable guard file would report a live holder as dead, which is
 * exactly the reading every caller's reclaim branch must not take.
 */
export async function readPidClaimAt(path: string): Promise<PidClaimRead> {
  // win32 MAX_PATH: a guard file can sit under a state root or a git common
  // dir that nests deep; namespacedJoin (src/paths.ts) is the shared idiom.
  let raw: string;
  try {
    raw = await readFile(namespacedJoin(path), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return { kind: "absent" };
    throw err;
  }
  const claim = parsePidClaim(raw);
  if (claim === null) return { kind: "unstated" };
  return { kind: "stated", claim, live: holderIsLive(claim.pid) };
}

/** What a guard file had to say about its holder — {@link readPidClaimAt}'s answer. */
export type PidClaimRead =
  /** No file at the path. */
  | { readonly kind: "absent" }
  /** A file whose first line names no usable pid — empty, truncated, hand-edited. */
  | { readonly kind: "unstated" }
  /** The holder the file states, and whether that process is still running. */
  | {
      readonly kind: "stated";
      readonly claim: PidClaim;
      readonly live: boolean;
    };

/**
 * Whether `pid` names a process this uid can signal — the one liveness probe
 * every guard read takes, so no caller spells `process.kill(pid, 0)` a second
 * time (`.claude/rules/engineering.md`, *The fix lands at the mechanism*). A
 * pid the host has reaped and reissued answers for whoever holds it now, which
 * is the bound every reader of a pidfile carries
 * (`.claude/rules/platform-facts.md`, *A reaped pid returns to the host's
 * allocation pool*).
 */
function holderIsLive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * {@link livePidClaimAt} at the one path the runtime addresses by accessor
 * rather than by a caller-held one: `<dir>/loop.pid` (`loopLockPath`,
 * `src/paths.ts`). Everything the read means is that function's doc.
 */
export async function liveLoopClaim(dir: string): Promise<PidClaim | null> {
  return livePidClaimAt(loopLockPath(dir));
}

/**
 * The live holder's pid alone — {@link liveLoopClaim} for a caller that needs
 * only liveness, dropping the instant and the state root on the floor.
 *
 * Its callers are in the suite: the loop lock's agreement case drives a
 * chain's agent through this read from inside a child tick, against the file
 * the real `flume loop` staked (`tests/cli.test.ts`), and the decode's own
 * cases exercise it beside {@link liveLoopClaim} (`tests/pidClaim.test.ts`).
 * Exported so that a reader after liveness alone takes the runtime's own read
 * rather than a further spelling of "parse it, then signal-0 its pid"
 * (`.claude/rules/engineering.md`, *An export earns its consumer*).
 */
export async function liveLoopPid(dir: string): Promise<number | null> {
  return (await liveLoopClaim(dir))?.pid ?? null;
}

/**
 * The drop every guard flume takes gives its file up through: unlink `target`
 * on the first call, and nothing on any later one.
 *
 * A guard file is a shared address, not the holder's private one. A holder is
 * released twice by design wherever an exit handler stands beside a `finally`
 * (`flume tick`'s bare tip claim, `src/cliTick.ts`, and `flume loop`'s,
 * `src/cliLoop.ts`), and by the second call a later holder — the next tick,
 * a sibling run — may have taken the same path. An unconditional unlink there
 * deletes a live claim this
 * process does not hold, so the guard rides the drop rather than each guard's
 * own `held` flag beside it (`.claude/rules/engineering.md`, *The fix lands at
 * the mechanism*).
 *
 * `target` is the platform-folded path the create wrote (`namespacedJoin`,
 * `src/paths.ts`), not the caller's unfolded one. Synchronous throughout, so
 * an exit handler can call it, and an absent file is already the outcome the
 * caller asked for: `ENOENT` is the one unlink failure that passes in
 * silence.
 *
 * Every other unlink failure — a denied parent, a read-only mount, an entry
 * that is not a file — is said on `log`, naming the guard file and the error
 * (`.claude/rules/engineering.md`, *Loud or nothing*). `log` is the
 * acquirer's own, handed in at the acquire by every guard flume has — the
 * stake takes it beside the root ({@link stakePidClaim}), the wait locks
 * beside the label (`acquireWaitLock`, `src/waitLock.ts`) — so a drop that
 * refuses is read wherever that acquirer's other lines are read, stamped
 * where the CLI stamps (`spec/cli.md`, *A log line carries the instant it
 * was written*). A caller that names none gets the console, which is the
 * engine's unstamped default and nobody's routing decision. A guard file that
 * would not come off still states a live pid, and this process is that pid,
 * so the one reading nobody may take is the silent one: returning as if the
 * file were gone reports a released guard that is still held.
 *
 * **Said, not thrown, and the degradation is bounded on one side only.** A
 * drop is taken where a throw has nowhere to go — an exit handler, a signal
 * path, a `finally` that may be unwinding a failure of its own
 * (`src/cliLoop.ts`, `src/cliTick.ts`, `src/waveMerge.ts`) — so a throw here
 * would replace the error being unwound, or skip the sibling guard released
 * on the handler's next line. The refusal that bounds the degradation is the
 * next acquirer's, and it exists for the two exclusive guards only: their
 * reclaim unlinks this same file, so it meets the same failure and throws
 * there ({@link stakePidClaim}). The two wait locks have no reclaim leg to be
 * loud on — a live holder is waited for, not reclaimed (`acquireWaitLock`,
 * `src/waitLock.ts`) — so a ship lock that would not drop stalls this
 * process's own next merge span, and every sibling's, behind a pid that is
 * still alive (`src/waveMerge.ts` states that consequence at its release).
 * There this warning is the whole of the loudness, which is why it is a log
 * line and not a comment.
 *
 * The drop is spent by the first call whether or not the unlink succeeded. A
 * later call retrying it would be unlinking whatever stands at the path by
 * then, which is the live holder every word above exists to protect.
 */
export function atMostOnceDrop(
  target: string,
  log: Logger = consoleLogger,
): () => void {
  let dropped = false;
  return () => {
    if (dropped) return;
    dropped = true;
    try {
      unlinkSync(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      log.warn(
        `[flume] could not drop the guard file at ${target}: ${String(err)}`,
      );
    }
  };
}

/** A guard file this process created, and the one way to give it up. */
export interface StakedPidClaim {
  /** The file on disk this holder created. */
  readonly path: string;
  /**
   * Remove the claim file **this stake created**, and only that one —
   * {@link atMostOnceDrop}, which is what "and only that one" is bought
   * with. Synchronous, so an exit handler can call it.
   */
  release: () => void;
}

/**
 * What {@link stakePidClaim} found at the path: the guard, or the live holder
 * that already had it.
 *
 * A union rather than a throw, because the two guards built on it answer a
 * live holder differently — the tip claim refuses by name
 * (`TipClaimHeldError`, `src/git.ts`), the entry claim leaves the entry to
 * its holder (`EntryClaimStore`, `src/entryClaims.ts`) — and neither reading
 * is this module's (see the module doc above).
 */
export type PidClaimStake =
  | { readonly kind: "staked"; readonly claim: StakedPidClaim }
  | { readonly kind: "held"; readonly by: PidClaim };

/**
 * Take the guard file at `path`: exclusive-create (`wx`) it carrying this
 * process's statement ({@link renderPidClaim}), reclaiming over a holder that
 * is no longer alive.
 *
 * The two values past the path are the acquirer's to state, as the sibling
 * wait-and-reclaim acquire states its own (`acquireWaitLock`,
 * `src/waitLock.ts`): the root the claim records, and the log the release
 * narrates a failed drop on.
 *
 * Exclusive-create is the whole arbitration: the loser of a race gets
 * `EEXIST` and reads the winner's statement rather than deciding anything
 * from timing. On `EEXIST` the recorded holder is probed with
 * {@link livePidClaimAt}:
 *
 * - **live** — `held`, naming the holder. What that means is the caller's.
 * - **dead, or a statement naming no usable pid** — reclaim: unlink and retry
 *   the create. A concurrent reclaimer may win the unlink race, so the
 *   retry's own `EEXIST` re-probes rather than assuming this call won.
 *
 * Loud or nothing (`.claude/rules/engineering.md`, *Loud or nothing*): only
 * `ENOENT` on the reclaim unlink — another reclaimer won the race — is
 * swallowed, so an `EACCES` throws here instead of spinning this loop
 * forever, and a claim file that is present but unreadable throws out of the
 * probe rather than reading as an unclaimed guard.
 *
 * The wait-and-reclaim guards do not build on this: their `EEXIST` leg sleeps
 * and re-probes rather than answering, which is a different loop over the
 * same two primitives (`acquireWaitLock`, `src/waitLock.ts`).
 */
export async function stakePidClaim(
  path: string,
  opts: {
    /**
     * The root this holder resolved, stated on the claim's third line where
     * the acquirer names one — the tip claim does, because its refusal names
     * both roots; the entry claim and the loop lock do not, each being keyed
     * by a root already picked.
     */
    readonly stateRoot?: string | undefined;
    /**
     * Where the release says a guard file it could not unlink
     * ({@link atMostOnceDrop}) — the acquirer's own log, so a line the CLI
     * writes about a guard it could not give up carries the stamp every other
     * line of that run carries (`spec/cli.md`, *A log line carries the
     * instant it was written*) and an embedder that routed narration
     * elsewhere is told there.
     *
     * Absent, the drop falls back to its own default, which is the console:
     * an engine caller with no log of its own states none here and loses
     * nothing.
     */
    readonly log?: Logger | undefined;
  } = {},
): Promise<PidClaimStake> {
  const target = namespacedJoin(path);
  await mkdir(namespacedJoin(dirname(path)), { recursive: true });
  for (;;) {
    try {
      await writeFile(
        target,
        renderPidClaim(process.pid, new Date(), opts.stateRoot),
        { flag: "wx" },
      );
      // The drop is `atMostOnceDrop` above, which is where whose-file-does-
      // this-remove is decided for every guard — and where the fallback to
      // the console lives, so an acquirer that named no log passes its
      // `undefined` through rather than spelling a second default here.
      return {
        kind: "staked",
        claim: { path, release: atMostOnceDrop(target, opts.log) },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const holder = await livePidClaimAt(path);
      if (holder !== null) return { kind: "held", by: holder };
      try {
        await unlink(target);
      } catch (unlinkErr) {
        if ((unlinkErr as NodeJS.ErrnoException).code !== "ENOENT") {
          throw unlinkErr;
        }
      }
    }
  }
}
