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
 * **And every reading the rows report in words is named.** A row that says a
 * figure was withheld, or which fact stood in place of one, is reporting a
 * degrade rather than a silence; folding it into the `null` a measurable
 * reading never takes would hand a program a confident wrong answer — a
 * fallback order read as the served one, a failed read as a queue nothing was
 * filed into (`.claude/rules/engineering.md`, *Loud or nothing*). Each such
 * reading is a sentinel string in the key's own union, as `"unparsable"`
 * already is for `pending` (spec/cli.md, *`flume status --json` carries the
 * same facts*), or a key of its own where the row is a line of its own.
 *
 * The keys are the contract and the rows are not: the listing's prose is free
 * to change wording, while renaming a key here, removing one, or changing what
 * a value means is a breaking change to the CLI surface (spec/cli.md,
 * *Versioning policy*). Adding one is not.
 */

import type { PhaseAgentUsage } from "./agentSpend.js";
import type { GoalListing } from "./queueGoals.js";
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

/** How the goals listing reads one goal's standing, as it hands it over. */
type GoalStandingRead = GoalListing["standings"][number]["standing"];

/**
 * What `GoalJson.stoodMs` reads where no span was measured — the read's own
 * kind, derived rather than respelled here, so the readings the rows spell
 * apart cannot collapse into one on this side of the seam.
 */
type StandingSentinel = Exclude<GoalStandingRead["kind"], "stood">;

/** One goal line's facts, carrying its remaining work entire. */
interface GoalJson {
  readonly tag: string;
  /** Every remaining `work` entry, in serving order — not the first few the row names. */
  readonly work: readonly string[];
  /** `false` is the row's `nothing ready`. */
  readonly ready: boolean;
  /**
   * How long the goal has stood, or the sentinel naming which reading the row
   * gave in place of a span: `"withheld"` for a filing read that failed,
   * `"not-filed"` for a tag no commit has filed yet, `"unmeasurable"` for a
   * pair that would not measure. Never `null`: the row states one of this
   * union's readings on every goal it prints, and a single `null` over the
   * ones that are not a span would report a failed read as a fact about the
   * queue.
   */
  readonly stoodMs: number | StandingSentinel;
}

/**
 * Whether the goal rows are in the order the queue serves them, and the
 * reason where they are not.
 *
 * Its own key because its own row: a set printed in the queue's fallback order
 * and one printed in the served order carry the same `goals` array, and the
 * first is the one a program must not act on as the second.
 */
type GoalOrderJson =
  | { readonly served: true }
  | { readonly served: false; readonly reason: string };

/**
 * The three flow figures: a span or a rate where one was measured, the
 * `"withheld"` sentinel where the filing read could not feed the figure at
 * all, and `null` for the population the row calls not yet measurable — which
 * are opposite facts behind the same missing number.
 */
interface FlowJson {
  readonly medianFilingToShipMs: number | "withheld" | null;
  readonly longestReadyWaitMs: number | "withheld" | null;
  /**
   * Failed merges per entry shipped, `null` with no ship to divide by. No
   * sentinel: the filing read does not feed this figure, so the row prints it
   * whether or not that read answered.
   */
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
  /** Whether `goals` below is in the served order, and why not where it is not. */
  readonly goalOrder: GoalOrderJson;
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

/**
 * One goal's `stoodMs`: the span where it was measured, and otherwise the
 * read's own kind, which is the sentinel.
 */
function standingJson(standing: GoalStandingRead): number | StandingSentinel {
  return standing.kind === "stood" ? standing.ms : standing.kind;
}

/**
 * One of the two flow figures the filing read feeds: the span where that read
 * answered, and `"withheld"` where it did not — never the `null` a population
 * of none reads as, which the row spells apart from it.
 */
function filingFedFigure(
  ms: number | null,
  filingTimesRead: boolean,
): number | "withheld" | null {
  return filingTimesRead ? ms : "withheld";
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
    goalOrder:
      report.goals.orderWithheld === undefined
        ? { served: true }
        : { served: false, reason: report.goals.orderWithheld },
    goals: report.goals.standings.map((standing) => ({
      tag: standing.tag,
      work: standing.work,
      ready: standing.ready,
      stoodMs: standingJson(standing.standing),
    })),
    flow: {
      medianFilingToShipMs: filingFedFigure(
        report.flow.medianFilingToShipMs,
        report.flow.filingTimesRead,
      ),
      longestReadyWaitMs: filingFedFigure(
        report.flow.longestReadyWaitMs,
        report.flow.filingTimesRead,
      ),
      failedMergesPerShip: report.flow.failedMergesPerShip,
    },
  };
}
