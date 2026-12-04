/**
 * `flume status` — the baton, the guards each of them reads, the queue and
 * the live run's spend, as one listing (spec/cli.md, "`flume status` owes
 * exactly this").
 *
 * One job: read that state **once** into one report (`StatusReport`,
 * `src/statusReport.ts`), then print the rendering the operator asked for —
 * the prose rows (`statusRows`, `src/statusRows.ts`), or the object `--json`
 * prints (`statusObject`, `src/statusJson.ts`). Two renderings of one
 * observation, so the two forms cannot disagree about what they saw
 * (spec/cli.md, "`flume status --json` carries the same facts"); nothing is
 * printed while the read is still running, so a refusal partway through it
 * precedes every row rather than trailing a listing the next read broke.
 *
 * The verb interprets none of the facts it reads — a claim's state root, a
 * capability skip, a chain that would not load are each recorded and left to
 * the reader, the engine reporting facts and its reader owning what they mean
 * (`.claude/rules/engine-boundary.md`). The two readings with a queue's
 * vocabulary rather than this verb's are folded at the doors that own them
 * (`goalListing`, `src/queueGoals.ts`; `flowMeasures`, `src/queueFlow.ts`).
 */

import { Baton } from "./Baton.js";
import { loadChainForObservation } from "./cliChainLoad.js";
import { operatorLog } from "./cliLog.js";
import { readStopFlag } from "./cliStopFlag.js";
import { EX_IOERR } from "./exitCodes.js";
import type { FilingTimes } from "./filingOrder.js";
import type { FlumePaths } from "./flumeApi.js";
import { frictionCount } from "./friction.js";
import { existsLoudUnder } from "./fsProbe.js";
import { currentRefPath, gitCommonDir, tipClaimPath } from "./git.js";
import { loopLockPath, resolvePendingDir } from "./paths.js";
import { readLooseFilingTimes, readPendingLoose } from "./pendingLedger.js";
import type { ParseResult, PendingEntry } from "./PendingSchema.js";
import { readPidClaimAt, type PidClaimRead } from "./pidClaim.js";
import { flowMeasures } from "./queueFlow.js";
import { goalListing } from "./queueGoals.js";
import { readRunEnd, type RunEndRead } from "./runEnd.js";
import { readRunSpend, type RunSpend } from "./runSpend.js";
import { gateReadyEntries, servedReadyEntries } from "./selection.js";
import { statusObject } from "./statusJson.js";
import type {
  BlockedEntry,
  ClaimRead,
  StatusRead,
  StatusReport,
} from "./statusReport.js";
import { statusRows } from "./statusRows.js";
import { readTickVerdicts, type TickVerdict } from "./tickVerdict.js";
import { thrownMessage } from "./thrown.js";

/** The flag that asks for the object instead of the rows. */
const JSON_FLAG = "--json";

export async function statusVerb(
  paths: FlumePaths,
  rest: readonly string[],
): Promise<number> {
  // Nothing else in `rest` is read: `status` is specced to fail on no
  // observation, so it ignores extras rather than acquiring its first
  // failure mode (spec/cli.md, *Subcommand surface*).
  const asJson = rest.includes(JSON_FLAG);
  const read = await readStatus(paths);
  if (read.kind === "refused") {
    // Every refusal the read takes, at one arm, on one stream and with one
    // status — so `--json` changes the encoding of what was observed and
    // nothing about what happens when it could not be (spec/cli.md, *`flume
    // status --json` carries the same facts*).
    operatorLog.error(`[flume] status: ${read.detail}`);
    return EX_IOERR;
  }
  if (asJson) {
    // One document and a newline, whatever the listing holds: a reader parses
    // one object rather than ranging over lines, and `console.log` is the
    // newline (`spec/cli.md`, *`flume status --json` carries the same facts*).
    console.log(JSON.stringify(statusObject(read.report)));
    return 0;
  }
  for (const row of statusRows(read.report)) console.log(row);
  return 0;
}

/** The one refusal class `status` takes, as the read hands it back. */
function refused(detail: string): StatusRead {
  return { kind: "refused", detail };
}

/**
 * What a guard file's read saw, as this listing reports it: the holder on the
 * live arm, and on the dead arm whatever the file stated — a claim read
 * between the presence probe and the open (`absent`), or a first line naming
 * no usable pid (`unstated`), both being a guard file whose holder is not
 * running.
 */
function claimRead(read: PidClaimRead): ClaimRead {
  if (read.kind !== "stated") return { live: false, claim: null };
  return read.live
    ? { live: true, claim: read.claim }
    : { live: false, claim: read.claim };
}

/**
 * Read the state once, in the order the listing reports it.
 *
 * Every read here is guarded, and the split at each is the same: the one
 * absence that is a fact is proven from the path, and every other failure
 * refuses. A `loop.pid` that is present and unstattable, a run-end record
 * under a root a plain file stands at, a queue directory that will not list —
 * each printed as its opposite would tell the operator there is no live
 * supervisor, no run has ever ended here, or nothing is planned, when there
 * may be (`.claude/rules/engineering.md`, *Loud or nothing*). Unguarded they
 * escaped to `main()`'s catch as a raw stack and exit 1, the one exit `status`
 * is specced never to take (spec/cli.md, *Subcommand surface*).
 */
async function readStatus(paths: FlumePaths): Promise<StatusRead> {
  const { repoRoot, flumeDir } = paths;
  // Reading the baton creates nothing (spec/loop.md, *Baton — presence wakes,
  // absence hibernates*): an absent `<flumeDir>/awake/` is the empty baton
  // and reads as `hibernating` over a state root this verb leaves untouched. A
  // directory that is there and will not read is refused by the read itself
  // and reported at `main`'s arm, so this needs no guard of its own for it;
  // the loop-lock and tip-claim reads below guard their own files, which that
  // refusal says nothing about.
  //
  // The operator's own end of the baton is read beside it. Absent is silence,
  // like every other fact here: no hold directory, or one standing empty, is
  // no hold at all — and a directory that is present and will not read
  // refuses through the read itself, because a hold reported as absent is the
  // one wake the operator asked the loop not to take
  // (`.claude/rules/engineering.md`, *Loud or nothing*).
  const baton = new Baton(flumeDir);
  const awake = baton.awake();
  const held = baton.held();

  // The loop lock, as one read. Absent is the only silent reading, and it is
  // **proven**: `existsLoudUnder` (src/fsProbe.ts) descends from the state
  // root this verb resolved before it stats `loop.pid`, so a `loop.pid` that
  // is present but unstattable (a symlink loop) and a state root a plain file
  // stands at both refuse — the second of those answers the leaf's stat
  // `ENOENT` on win32 (`.claude/rules/platform-facts.md`, *win32 reports a
  // path through a non-directory as not found*), and one stat would read it as
  // no supervisor. The claim read sits inside the same guard: it answers
  // `absent` for no file and throws for every other read failure, so a
  // `loop.pid` that stats but will not open (a directory at the path, a
  // permission-denied file) is this verb's refusal to classify.
  //
  // The whole claim, not just the holder's pid: a live holder's `loop.pid`
  // also states *when* this run began, on its second line, and that instant is
  // the window the spend read below is bounded by (spec/loop.md, "The loop
  // lock and the tip claim"). Read from the supervisor's own statement rather
  // than from the file's mtime, which no writer contracts and which a restore,
  // a backup tool, or a stray `touch` moves under a running loop. One read
  // answers both.
  let supervisor: ClaimRead | null = null;
  const statusLockPath = loopLockPath(flumeDir);
  try {
    if (existsLoudUnder("loop lock", flumeDir, statusLockPath)) {
      supervisor = claimRead(await readPidClaimAt(statusLockPath));
    }
  } catch (err) {
    return refused(
      `loop lock at ${statusLockPath} failed to read: ${thrownMessage(err)}`,
    );
  }

  // How the last run that ended under this root ended, from the record that
  // run wrote (`src/runEnd.ts`). Guarded like the reads around it: an
  // unstattable record, or one under a root a plain file stands at, must never
  // read as a root no run has ended under. A record that is there and will not
  // parse is reported as that, not withheld.
  let runEnd: RunEndRead;
  try {
    runEnd = readRunEnd(flumeDir);
  } catch (err) {
    return refused(`the run-end record failed to read: ${thrownMessage(err)}`);
  }
  // Beside a **stale** `loop.pid` the record is not the answer: the run holding
  // that lock reached no end it could record, and whatever stands in the file
  // is an earlier run's. So the stale lock this read already took decides it,
  // and nothing is inferred from a record's age or from the lock's
  // (spec/loop.md, *Crash equals stop*).
  const lastRunEnd =
    supervisor !== null && !supervisor.live
      ? ({ kind: "died-unrecorded" } as const)
      : runEnd;

  // The stop flag. One that is present but unreadable must never read as no
  // stop at all, because that is exactly the reading spec/loop.md "Graceful
  // stop — the stop flag" promises can never happen: the operator would
  // relaunch over an unacknowledged stop. The proof behind the silent arm is
  // the shared read's, the same read `loop` refuses on (`readStopFlag`,
  // `src/cliStopFlag.ts`).
  const stopRead = readStopFlag(flumeDir);
  if (stopRead.kind === "unreadable") return refused(stopRead.detail);
  const stop = stopRead.kind === "present" ? { path: stopRead.path } : null;

  // The current tip's claim, observational and best-effort — a detached HEAD
  // (no ref to key the claim on), a non-repository cwd, or a git invocation
  // failure all read as silence, the same precedent as the no-pidfile case
  // above. That declaration covers the *git* side and stops there: the claim
  // file's own existence probe splits absent (silent) from unstattable
  // (refuse), and proves that absence by descending from the common dir git
  // resolved — the claim nests four segments under it, and a plain file at any
  // of them answers the leaf `ENOENT` on win32
  // (`.claude/rules/platform-facts.md`, *win32 reports a path through a
  // non-directory as not found*). So a claim that is present but unreachable
  // never reads as an unclaimed tip (`.claude/rules/engineering.md`, *Loud or
  // nothing*).
  let tipClaim: ClaimRead | null = null;
  const headRefForStatus = await currentRefPath(repoRoot);
  if (headRefForStatus.kind === "ref") {
    const commonDir = await gitCommonDir(repoRoot);
    const claimPath = tipClaimPath(commonDir, headRefForStatus.path);
    try {
      if (existsLoudUnder("tip claim", commonDir, claimPath)) {
        tipClaim = claimRead(await readPidClaimAt(claimPath));
      }
    } catch (err) {
      return refused(
        `tip claim at ${claimPath} failed to read: ${thrownMessage(err)}`,
      );
    }
  }

  // spec/pending.md "The pending queue": best-effort — a missing or broken
  // chain must never fail `status` — but never silent: the shared load
  // (`loadChainForObservation`, src/cliChainLoad.ts) reports the failure and
  // names what it costs on stderr, because the pending count below then
  // rebases on the default queue path. That stderr report is not enough on a
  // *listing*: the failure is a fact of the report, carried to both
  // renderings, and the exit stays 0.
  const { chain, loadFailure } = await loadChainForObservation(
    paths,
    "status",
    "proceeding over engine defaults — the pending count reads the default " +
      "queue path, and chain-declared friction and capability lines are " +
      "withheld.",
  );

  // The pending entries, independent of whether the chain loads:
  // `readPendingLoose` (src/pendingLedger.ts) is the probe, so an absent queue
  // reads 0 and a corrupt one reads unparsable rather than failing the verb.
  // Absent and unparsable are the probe's two silent readings, and every other
  // failure throws — a plain file where the queue directory belongs, an entry
  // file that lists and will not open — where the alternative a fold would
  // report is "pending: 0" over a queue nothing read. The refusal names the
  // queue this verb resolved, because a failure past the open carries no path
  // of its own (`.claude/rules/platform-facts.md`, *A read that fails after
  // the open names no path*) and a chain-declared `pendingDir` puts it
  // somewhere the default spelling does not.
  const statusPendingDir = resolvePendingDir(flumeDir, chain?.pendingDir);
  let pending: ParseResult;
  try {
    pending = readPendingLoose(
      flumeDir,
      statusPendingDir,
      chain?.maxEntryDepth,
    );
  } catch (err) {
    return refused(
      `pending queue at ${statusPendingDir} failed to read: ${thrownMessage(err)}`,
    );
  }

  // The chain-declared extras: the friction channel's note count
  // (`frictionCount`, `src/friction.ts`), and the entries stuck on a
  // capability this chain has not asserted — a `requiresCapability` skip must
  // never be silent. Both are the chain's to declare, so a chain that did not
  // load leaves the count undeclared and the set empty.
  const capabilities = new Set(chain?.capabilities ?? []);
  const blocked: readonly BlockedEntry[] =
    chain === undefined
      ? []
      : pending.entries.flatMap((entry) =>
          entry.gate.kind === "requiresCapability" &&
          !capabilities.has(entry.gate.capability)
            ? [{ tag: entry.tag, capability: entry.gate.capability }]
            : [],
        );

  // What the live run has spent so far. No live supervisor, nothing to report
  // — there is no run for a total to be about.
  //
  // A lock stating no instant — written by a flume before 0.17, or rolled by
  // hand — bounds nothing, and the spend is withheld rather than totalled over
  // an unbounded log: the run's spend and every earlier run's would read as
  // one number with nothing to say they had been merged. Declared
  // degradation, and it says so on stderr (`.claude/rules/engineering.md`,
  // *Loud or nothing*; `docs/MIGRATING-0.17.md`).
  const startedAtMs = supervisor?.live === true ? supervisor.claim.atMs : undefined;
  if (supervisor?.live === true && startedAtMs === undefined) {
    operatorLog.error(
      `[flume] status: loop lock at ${statusLockPath} states no ` +
        "claim instant (written by flume before 0.17?) — withholding this " +
        "run's agent spend rather than totalling another run's with it",
    );
  }
  // Which rows the window holds, and how many agents have not left one, are
  // `readRunSpend`'s (`src/runSpend.ts`) — this verb reports facts and derives
  // none of them. Every read behind that call refuses rather than answering
  // "nothing spent", so withholding here would report an unread artifact as a
  // run that paid for nothing.
  let spend: RunSpend | null = null;
  if (startedAtMs !== undefined) {
    try {
      spend = await readRunSpend(flumeDir, startedAtMs);
    } catch (err) {
      return refused(
        `the live run's spend failed to read: ${thrownMessage(err)}`,
      );
    }
  }

  // The verdict history, which the flow figures fold. This read happens
  // whatever the baton says, where the spend read above happens only under a
  // live supervisor — so the same `EX_IOERR` that read takes is taken here, on
  // every status. A history present and unreadable answering "no ship" is
  // indistinguishable from a repo that has never ticked, which is the one
  // reading its reader refuses rather than returns (`readTickVerdicts`,
  // `src/tickVerdict.ts`).
  let verdicts: TickVerdict[];
  try {
    verdicts = await readTickVerdicts(flumeDir);
  } catch (err) {
    return refused(
      `the tick verdict history failed to read: ${thrownMessage(err)}`,
    );
  }

  // The filing read is git's, and git answers nothing in a cwd no repository
  // holds or a repository with no commit yet — both of which `status` is
  // specced to report on rather than fail over (spec/cli.md, "`flume status`
  // owes exactly this"). So the failure withholds the two figures it feeds and
  // the report says which, with the reason on stderr: a filing read that
  // failed and a queue nothing was ever filed into are the same number and
  // opposite facts (`.claude/rules/engineering.md`, *Loud or nothing*).
  let filingTimes: FilingTimes | undefined;
  try {
    filingTimes = await readLooseFilingTimes(repoRoot, statusPendingDir);
  } catch (err) {
    operatorLog.error(
      `[flume] status: the filing times at ${statusPendingDir} failed to ` +
        `read: ${thrownMessage(err)} — withholding the two flow figures ` +
        "they feed rather than printing them over a history nothing read",
    );
  }

  // The ready set is the gate switch's, taken over the queue this verb already
  // read and the capabilities this chain asserts (`gateReadyEntries`,
  // `src/selection.ts`) — the engine's own derivation rather than a second
  // reading of what "ready" means on a reporting surface
  // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
  // never rediscovered*). A queue that did not parse offers the entries it
  // could read, which is what every other fact of this report already says
  // about it.
  //
  // One ready set and one instant for both readings below: a listing whose
  // goals and flow figures disagreed about which entries are ready, or about
  // what time it is, would be two reports of one queue. The goals' own read
  // takes this same derivation again inside the door that orders it — the set
  // is a pure filter over the queue already in hand, and the flow figures keep
  // the unordered one on purpose, so a chain's policy refusing the order costs
  // this listing the goals' sequence and nothing else.
  const ready = gateReadyEntries(pending.entries, capabilities);
  const now = Date.now();

  // The order is the dispatcher's own, taken through the door that applies the
  // chain's policy for every other surface (`servedReadyEntries`,
  // `src/selection.ts`), so these goals cannot rank two of them differently
  // from the tick that will pick between them. Two inputs can leave it
  // untakeable, and `status` exits 0 over both: the filing read above, which
  // the order's own default and the chain's context are read from, and the
  // chain's declared policy, which refuses a set it would not order. Either
  // way the goals are reported in the queue's default order and say the served
  // order was withheld — withholding the goals themselves would hide the
  // queue's standing work over a failure that is about its sequence
  // (`.claude/rules/engineering.md`, *Loud or nothing*).
  let served: PendingEntry[] | undefined;
  let orderWithheld: string | undefined;
  if (filingTimes === undefined) {
    orderWithheld = "the filing read failed";
  } else {
    try {
      served = servedReadyEntries({
        pending: pending.entries,
        filingTimes,
        chain,
      });
    } catch (err) {
      orderWithheld = "the chain's order hook refused this queue";
      operatorLog.error(
        `[flume] status: the chain's order hook failed over the ready set: ` +
          `${thrownMessage(err)} — withholding the order the goal rows are ` +
          "ranked by rather than printing one no policy returned",
      );
    }
  }

  const report: StatusReport = {
    awake,
    held,
    supervisor,
    lastRunEnd,
    stop,
    tipClaim,
    pending: pending.ok ? pending.entries.length : "unparsable",
    chainLoadFailure: loadFailure ?? null,
    blocked,
    friction: chain === undefined ? undefined : frictionCount(flumeDir, chain),
    spend,
    goals: goalListing({
      listing: pending.entries,
      ready: served ?? ready,
      ...(orderWithheld !== undefined ? { orderWithheld } : {}),
      filingTimes,
      now,
    }),
    flow: flowMeasures({ verdicts, ready, filingTimes, now }),
  };
  return { kind: "read", report };
}
