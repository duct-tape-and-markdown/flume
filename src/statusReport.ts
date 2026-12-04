/**
 * What one `flume status` read answers — the facts the verb takes off disk
 * once, and the two renderings print from (spec/cli.md, "`flume status
 * --json` carries the same facts").
 *
 * One job: the shape, and nothing that fills or spells it. The read is the
 * verb's (`statusVerb`, `src/cliStatus.ts`), the prose rows are
 * `statusRows` (`src/statusRows.ts`), and the object a program parses is
 * `statusObject` (`src/statusJson.ts`). The shape sits apart from all three
 * because two renderings import it and the reader produces it, and a type
 * living in whichever of them happened to hold it is the cycle that split
 * names (`.claude/rules/engineering.md`, *A module is one job*).
 *
 * Facts, never verdicts: a stale lock, a claim held for another state root, a
 * chain that would not load are each recorded as what was seen, and what any
 * of it means stays the reader's (`.claude/rules/engine-boundary.md`).
 *
 * Every field is the reading the verb took, not a rendering of it: a row's
 * wording and an object's key are both downstream of this, so a field spelling
 * one of them would make the other a translation of prose.
 */

import type { GoalListing } from "./queueGoals.js";
import type { PidClaim } from "./pidClaim.js";
import type { FlowMeasures } from "./queueFlow.js";
import type { RunEndRead } from "./runEnd.js";
import type { RunSpend } from "./runSpend.js";

/**
 * What one guard file this listing reports said: the holder it states, and
 * whether that holder is live.
 *
 * `claim` is `null` on the dead arm alone, and only for a file whose first
 * line names no usable pid — truncated, hand-edited, or unlinked between the
 * presence probe and the read. A live holder always states its pid, which is
 * what the live arm's shape says.
 */
export type ClaimRead =
  | { readonly live: true; readonly claim: PidClaim }
  | { readonly live: false; readonly claim: PidClaim | null };

/**
 * How the last run under this state root ended, as this listing reports it:
 * the record read, a record present and unparsable, an absent one — or, beside
 * a stale loop lock, the run that took that lock reaching no end it could
 * record (`RUN_DIED_UNRECORDED_LINE`, `src/runEnd.ts`).
 *
 * The fourth reading is this listing's own composition of two artifacts and
 * belongs to neither: the record read answers the three it can see
 * (`RunEndRead`, `src/runEnd.ts`), and which of them a stale lock overrides is
 * what the verb decides (spec/loop.md, *Crash equals stop*).
 */
type LastRunEnd = RunEndRead | { readonly kind: "died-unrecorded" };

/** One pending entry this chain's capabilities leave unpickable. */
export interface BlockedEntry {
  readonly tag: string;
  readonly capability: string;
}

/** Everything one `flume status` read saw, in the order the listing reports it. */
export interface StatusReport {
  /** The phases the baton names awake, empty where none does. */
  readonly awake: readonly string[];
  /** The phases an operator holds, empty where none is held. */
  readonly held: readonly string[];
  /** The loop lock's holder, or `null` where there is no pidfile. */
  readonly supervisor: ClaimRead | null;
  readonly lastRunEnd: LastRunEnd;
  /** The stop flag's path where the flag stands, `null` where it does not. */
  readonly stop: { readonly path: string } | null;
  /**
   * The current tip's claim holder, or `null` for a detached HEAD, a claim
   * file that is not there, or a git read that answered nothing — the three
   * silences this row has always shared.
   */
  readonly tipClaim: ClaimRead | null;
  /**
   * How many entries the queue holds, or `"unparsable"` where an entry file in
   * it would not parse — the loose read every observational verb takes
   * (`readPendingLoose`, `src/pendingLedger.ts`).
   */
  readonly pending: number | "unparsable";
  /** Why the chain did not load, where it did not; `null` where it loaded. */
  readonly chainLoadFailure: string | null;
  /** Empty where none is blocked, and where the chain did not load. */
  readonly blocked: readonly BlockedEntry[];
  /**
   * The declared friction channel's note count, in the three-way reading the
   * channel answers (`frictionCount`, `src/friction.ts`): `undefined` for a
   * chain declaring no channel, `null` for a declared dir that will not list,
   * the number otherwise.
   */
  readonly friction: number | null | undefined;
  /** What the live run has spent, or `null` where no run's window is bounded. */
  readonly spend: RunSpend | null;
  readonly goals: GoalListing;
  readonly flow: FlowMeasures;
}

/**
 * What the verb's read came back with: the whole report, or the one refusal
 * class `status` takes — a file it must read being present and unreadable
 * (spec/cli.md, *Subcommand surface*).
 *
 * The refusal is a value rather than a printed line, because it is the read
 * that meets it and the verb that owns the exit code: one arm reports every
 * one of them, at the stream and with the status the two renderings share
 * (spec/cli.md, *`flume status --json` carries the same facts*).
 */
export type StatusRead =
  | { readonly kind: "read"; readonly report: StatusReport }
  | { readonly kind: "refused"; readonly detail: string };
