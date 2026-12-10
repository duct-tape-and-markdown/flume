/**
 * The prose rows `flume status` prints — the listing spec/cli.md "`flume
 * status` owes exactly this" states, rendered from the one read the verb took
 * (`StatusReport`, `src/statusReport.ts`).
 *
 * One job: wording and order. Nothing here reads disk, derives a figure, or
 * decides what a fact means — a row is a reading the report already holds,
 * spelled. The two rows whose vocabulary is a queue's rather than this
 * listing's are folded at the doors that own them (`goalRows`,
 * `src/queueGoals.ts`; `flowLine`, `src/queueFlow.ts`).
 *
 * Rows rather than writes, so the verb owns the stream and a renderer owns no
 * side effect: the object `flume status --json` prints is this file's sibling
 * over the same report (`statusObject`, `src/statusJson.ts`), and two
 * renderings that each wrote their own output could not be read against one
 * another.
 *
 * A row absent is this listing's silence, and it is always the report's
 * reading rather than a missing fact: no pidfile, no stop flag, no claim, no
 * goal. The report distinguishes those from a read that refused, which the
 * verb answers ahead of every row below (`StatusRead`,
 * `src/statusReport.ts`).
 */

import { agentUsageLine } from "./cliVerdict.ts";
import { renderFrictionCount } from "./friction.ts";
import { statedStateRoot } from "./pidClaim.ts";
import { flowLine } from "./queueFlow.ts";
import { goalRows } from "./queueGoals.ts";
import {
  runEndLine,
  RUN_DIED_UNRECORDED_LINE,
  RUN_END_UNREADABLE_LINE,
} from "./runEnd.ts";
import type { ClaimRead, StatusReport } from "./statusReport.ts";

/**
 * How the stop-flag row names what happens next. The two phrasings are the
 * flag's consequence under a live supervisor and without one (spec/loop.md,
 * *Graceful stop — the stop flag*), which is why the row reads the
 * supervisor's liveness and not just the flag.
 */
function stopRow(path: string, supervisorLive: boolean): string {
  return supervisorLive
    ? `${path} present: the running supervisor will finish ` +
        "its in-flight tick and end the run"
    : `${path} present: the next \`loop\` refuses to start ` +
        "until it is removed";
}

/**
 * The tip-claim row: its holder and the state root that holder took the tip
 * for.
 *
 * The root the *claim* states, never the one this process resolved: two state
 * roots in one checkout contend for one tip, so a claim held for the other
 * root read as this one's is the whole reason the row names it (spec/cli.md,
 * *`flume status` owes exactly this*). A fact and not a verdict — the row says
 * whose root the holder took the tip for and leaves the comparison to its
 * reader — and a claim that stated no root says so rather than borrowing this
 * process's (`statedStateRoot`, `src/pidClaim.ts`).
 */
function tipClaimRow(read: ClaimRead): string {
  return read.live
    ? `tip claimed by pid ${read.claim.pid} for ` +
        statedStateRoot(read.claim.stateRoot)
    : "tip claim present, process dead — stale";
}

/**
 * What the spend row says about the rows the run's window holds.
 *
 * A run that has started nothing yet prints nothing, the same silence a run
 * with no agents has always printed. Anything else prints the count of agents
 * whose row this total does not hold — zero included, because "this total is
 * complete" and "this total is two hours behind" are the whole question an
 * operator reads a live number to answer, and they render identically without
 * it. The clause words that count as what it is counted from — prompts
 * rendered against rows returned — and claims nothing about whether those
 * agents are still running, which neither artifact states (spec/cli.md,
 * *`flume status` owes exactly this*).
 *
 * The grouping and the line `agentUsageLine` (`src/cliVerdict.ts`) renders are
 * the loop-end summary's own, so a run's cost reads alike wherever it is read.
 */
function spendRow(spend: NonNullable<StatusReport["spend"]>): string | undefined {
  const totals = agentUsageLine("agent usage this run", spend.byPhase);
  if (totals === undefined && spend.inFlight === 0) return undefined;
  return (
    `${totals ?? "agent usage this run: nothing returned yet"} — ` +
    `${spend.inFlight} ${spend.inFlight === 1 ? "agent" : "agents"} ` +
    "started with no usage row yet, spend this total does not carry"
  );
}

/**
 * The whole listing, in the order spec/cli.md "`flume status` owes exactly
 * this" states — one row per fact the report holds, and nothing for the facts
 * it holds as silence.
 */
export function statusRows(report: StatusReport): string[] {
  const rows: string[] = [];
  // Line 1: the baton's own two ends. The operator's hold is a line of its
  // own rather than folded into the awake list, because the two sets are
  // independent — a hold outranks a flag and neither implies the other — so
  // one line naming both could not say which marker stood for which phase.
  rows.push(
    report.awake.length ? `awake: ${report.awake.join(", ")}` : "hibernating",
  );
  if (report.held.length) rows.push(`held: ${report.held.join(", ")}`);
  // Line 2: supervisor liveness, beside the awake markers — the awake markers
  // alone cannot answer the question an operator asks before relaunching
  // (spec/cli.md, *`flume status` owes exactly this*).
  if (report.supervisor !== null) {
    rows.push(
      report.supervisor.live
        ? `supervisor pid ${report.supervisor.claim.pid} live`
        : "loop.pid present, process dead — stale",
    );
  }
  // Line 3: how the last run that ended under this root ended, in whichever
  // of the four readings the report took (`LastRunEnd`,
  // `src/statusReport.ts`).
  if (report.lastRunEnd.kind === "died-unrecorded") {
    rows.push(RUN_DIED_UNRECORDED_LINE);
  } else if (report.lastRunEnd.kind === "read") {
    rows.push(runEndLine(report.lastRunEnd.record));
  } else if (report.lastRunEnd.kind === "unreadable") {
    rows.push(RUN_END_UNREADABLE_LINE);
  }
  // Line 4: the stop flag, right after supervisor liveness and before the tip
  // claim — the ack ritual only works if the operator who forgot the flag
  // finds it where they look first (spec/loop.md, *Graceful stop — the stop
  // flag*).
  if (report.stop !== null) {
    rows.push(
      stopRow(report.stop.path, report.supervisor?.live === true),
    );
  }
  // Line 5: the tip claim.
  if (report.tipClaim !== null) rows.push(tipClaimRow(report.tipClaim));
  // Line 7's failure arm, printed ahead of the count it explains: a status
  // whose chain died printed stdout byte-identical to a healthy repo's, so an
  // operator reading the listing — or anything piping it — saw a count with no
  // sign it had been rebased on the default queue path. Nothing above this row
  // is withheld, and the exit stays 0.
  if (report.chainLoadFailure !== null) {
    rows.push(`chain: failed to load — ${report.chainLoadFailure}`);
  }
  // Line 6: the count, independent of whether the chain loaded.
  rows.push(
    typeof report.pending === "number"
      ? `pending: ${report.pending}`
      : "pending: unparsable",
  );
  // Line 7's chain-declared extras: the friction count, rendered by the one
  // wording every status surface prints it in (`renderFrictionCount`,
  // `src/friction.ts`), then one row per entry stuck on a capability this
  // chain has not asserted — a `requiresCapability` skip must never be
  // silent.
  const friction = renderFrictionCount(report.friction);
  if (friction !== undefined) rows.push(friction);
  for (const entry of report.blocked) {
    rows.push(
      `${entry.tag}: skipped — missing capability "${entry.capability}"`,
    );
  }
  // Line 8: what the live run has spent so far, where the operator already
  // looks. No live run, nothing extra — there is no run for a total to be
  // about.
  if (report.spend !== null) {
    const spend = spendRow(report.spend);
    if (spend !== undefined) rows.push(spend);
  }
  // Lines 9 and 10: the queue's goals and its flow figures, each spelled by
  // the door that folded it.
  rows.push(...goalRows(report.goals));
  rows.push(flowLine(report.flow));
  return rows;
}
