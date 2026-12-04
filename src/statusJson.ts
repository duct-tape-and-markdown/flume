/**
 * The object `flume status --json` prints — the listing's facts in a second
 * encoding, for a supervising agent or an editor pane (spec/cli.md, "`flume
 * status --json` carries the same facts").
 *
 * One job: map the one read's report (`StatusReport`, `src/statusReport.ts`)
 * onto the keys that are the contract. Nothing here reads disk and nothing
 * here derives a figure — the prose rows are this file's sibling over the same
 * report (`statusRows`, `src/statusRows.ts`), so the two forms cannot disagree
 * about what they saw.
 *
 * **Every key is present on every call.** A row the text form omits by
 * silence is `null` here, or an empty array, never absent, so a reader tells
 * "nothing to report" from "an older flume that never reported it". That is
 * what the explicit `null`s below are for: an undefined field drops out of
 * `JSON.stringify` and takes the distinction with it.
 *
 * The keys are the contract and the rows are not: the listing's prose is free
 * to change wording, while renaming a key here, removing one, or changing what
 * a value means is a breaking change to the CLI surface (spec/cli.md,
 * *Versioning policy*). Adding one is not.
 */

import type { PhaseAgentUsage } from "./agentSpend.js";
import type { RunEndRecord } from "./runEnd.js";
import type { BlockedEntry, ClaimRead, StatusReport } from "./statusReport.js";

/** What one guard file's holder reads as: the pid it stated, or none, and liveness. */
interface ClaimJson {
  /** `null` where the file states no usable pid, which only a dead claim can. */
  readonly pid: number | null;
  readonly live: boolean;
}

/** The tip's claim, which also names the state root its holder resolved. */
interface TipClaimJson extends ClaimJson {
  /** `null` where the claim stated none — written before the third line existed. */
  readonly stateRoot: string | null;
}

/** One goal line's facts, carrying its remaining work entire. */
interface GoalJson {
  readonly tag: string;
  /** Every remaining `work` entry, in serving order — not the first few the row names. */
  readonly work: readonly string[];
  /** `false` is the row's `nothing ready`. */
  readonly ready: boolean;
  /** How long the goal has stood, `null` where the row names no span. */
  readonly stoodMs: number | null;
}

/** The three flow figures, each `null` where the row says not yet measurable. */
interface FlowJson {
  readonly medianFilingToShipMs: number | null;
  readonly longestReadyWaitMs: number | null;
  readonly failedMergesPerShip: number | null;
}

/** What the live run has spent, and what it is still waiting on. */
interface SpendJson {
  readonly byPhase: readonly PhaseAgentUsage[];
  readonly inFlight: number;
}

/**
 * One `flume status --json` document: one key per row of the text listing,
 * present on every call.
 *
 * Times are ISO-8601 strings and durations are milliseconds — the encoding the
 * records this is read off already use (`RunEndRecord`, `src/runEnd.ts`;
 * `PhaseAgentUsage`, `src/agentSpend.ts`), so no instant is re-rendered on its
 * way out.
 */
export interface StatusJson {
  readonly awake: readonly string[];
  readonly held: readonly string[];
  readonly supervisor: ClaimJson | null;
  /**
   * The run-end record's own fields, `"unreadable"` for a record present and
   * unparsable, `"died-unrecorded"` beside a stale loop lock, `null` where no
   * run has ended under this root.
   */
  readonly lastRunEnd: RunEndRecord | "unreadable" | "died-unrecorded" | null;
  /**
   * The stop flag's path where the flag stands. It names no writer: the flag
   * is empty and `touch` is equally the interface (spec/cli.md, *Subcommand
   * surface*), so who wrote it is not a fact the engine holds.
   */
  readonly stop: { readonly path: string } | null;
  readonly tipClaim: TipClaimJson | null;
  readonly pending: number | "unparsable";
  readonly chain: { readonly loaded: true } | { readonly loaded: false; readonly reason: string };
  readonly blocked: readonly BlockedEntry[];
  /** The count the row prints, `"unreadable"` where it says so, `null` where it is silent. */
  readonly friction: number | "unreadable" | null;
  readonly spend: SpendJson | null;
  readonly goals: readonly GoalJson[];
  readonly flow: FlowJson;
}

/** A claim's pid and liveness, with the pid a dead claim may not state. */
function claimJson(read: ClaimRead): ClaimJson {
  return { pid: read.claim?.pid ?? null, live: read.live };
}

/**
 * The friction key: the count where the row prints one, the unreadable
 * reading where the row says so, and `null` where the row is silent — a chain
 * declaring no channel, and a channel holding nothing.
 */
function frictionJson(
  count: number | null | undefined,
): number | "unreadable" | null {
  if (count === null) return "unreadable";
  if (count === undefined || count === 0) return null;
  return count;
}

/** The `lastRunEnd` key, in whichever of the report's four readings it took. */
function lastRunEndJson(
  read: StatusReport["lastRunEnd"],
): RunEndRecord | "unreadable" | "died-unrecorded" | null {
  if (read.kind === "read") return read.record;
  if (read.kind === "unreadable") return "unreadable";
  return read.kind === "died-unrecorded" ? "died-unrecorded" : null;
}

/** What one `flume status` read says to a program, from the report the rows spell. */
export function statusObject(report: StatusReport): StatusJson {
  return {
    awake: report.awake,
    held: report.held,
    supervisor:
      report.supervisor === null ? null : claimJson(report.supervisor),
    lastRunEnd: lastRunEndJson(report.lastRunEnd),
    stop: report.stop,
    tipClaim:
      report.tipClaim === null
        ? null
        : {
            ...claimJson(report.tipClaim),
            stateRoot: report.tipClaim.claim?.stateRoot ?? null,
          },
    pending: report.pending,
    chain:
      report.chainLoadFailure === null
        ? { loaded: true }
        : { loaded: false, reason: report.chainLoadFailure },
    blocked: report.blocked,
    friction: frictionJson(report.friction),
    spend:
      report.spend === null
        ? null
        : { byPhase: report.spend.byPhase, inFlight: report.spend.inFlight },
    goals: report.goals.standings.map((standing) => ({
      tag: standing.tag,
      work: standing.work,
      ready: standing.ready,
      stoodMs: standing.standing.kind === "stood" ? standing.standing.ms : null,
    })),
    flow: {
      medianFilingToShipMs: report.flow.medianFilingToShipMs,
      longestReadyWaitMs: report.flow.longestReadyWaitMs,
      failedMergesPerShip: report.flow.failedMergesPerShip,
    },
  };
}
