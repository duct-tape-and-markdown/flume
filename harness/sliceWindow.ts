/**
 * The vocabulary one plan slice's window is spelled in (`spec/harness.md`,
 * *The phases*): what a tick hands a window, what a window hands back, the
 * line budget a render works within, and the shape a window that could not be
 * computed refuses in.
 *
 * Every window in this package and the assembly that collects them
 * (`windows.ts`) is typed from here, so the three slices share one spelling
 * of a tick's facts rather than three that must be kept agreeing
 * (`.claude/rules/engineering.md`, *A module is one job*). The windows
 * themselves live one per file beside this; nothing here reads a tree, a
 * forge or a state root.
 */

import { INBOX_PHASE, type Declaration, type PlanSlice } from "./declaration.ts";
import type { HandoffSlice, SliceWindow } from "./handoff.ts";

/**
 * How many lines of diff one window renders before deferring the rest to the
 * next tick.
 *
 * The package's value, like the record cap in `records.ts` and for the same
 * reason: the budget bounds a prompt the package wrote, so it is the
 * package's to size, not a declaration knob a consumer discovers by finding
 * a tick that ran out of context.
 */
export const WINDOW_LINE_BUDGET = 1200;

/**
 * What rendering a window reads: the tick's own tree, its state root, and the
 * same four facts a liveness predicate is handed off the tick's own records
 * and claims.
 *
 * Shaped so a `TickContext` satisfies it as given — the chain factory hands
 * `ctx` straight through rather than unpacking it into a second vocabulary
 * (`.claude/rules/engine-boundary.md`, *Surface, not prescription*). `cwd`
 * is the tick's provisioned worktree, so git reads the tree the agent is
 * about to work in rather than whatever a sibling wave left at the repo
 * root.
 *
 * Every one of those four is `Pick`ed off {@link SliceWindow} rather than
 * declared again here: both readers are handed the same engine facts — the
 * liveness leg off `TickResult`, the render off `TickContext` — and two
 * spellings of one field is the copy that drifts (`.claude/rules/engineering.md`,
 * *Derived state is computed, never restated beside its source*).
 */
export interface WindowContext
  extends Pick<
    SliceWindow,
    "pending" | "priorAttempts" | "queueParseFailure" | "claimed"
  > {
  /** The tick's working tree — `TickContext.cwd`. */
  readonly cwd: string;
  /** The tick's resolved state root — `TickContext.flumeDir`. */
  readonly flumeDir: string;
}

/**
 * The `{{…}}` keys each slice's {@link PlanSliceWindow.args} returns.
 *
 * **Every one of them is data.** A window renders material the package did
 * not author — a record an operator left, a prior-attempt record's own JSON,
 * a spec diff, a deleted line off the retired-claim delta — and the engine's
 * renderer scans substituted text for inline-exec spans (`spec/prompt.md`,
 * *The render pipeline*). A spec diff that touches the section documenting
 * that grammar carries a span verbatim, so an undeclared key here is a plan
 * tick refused by a command the material only quoted.
 *
 * Keyed exhaustively by {@link PlanSlice} and read as each window's `args`
 * return type, so a slice added without its keys is a typecheck failure and a
 * key added to a window without being named here is another
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */
export const SLICE_DATA_KEYS = {
  [INBOX_PHASE]: [
    "QUEUE_PARSE_FAILURE",
    "RECORDS",
    "BUILD_RECORDS",
    "CI_LANES",
    "GOALS",
    "DERIVE_CURSOR",
  ],
  "plan-derive": ["SPEC_WINDOW"],
  "plan-sweep": ["SWEEP_WINDOW"],
} as const satisfies Record<PlanSlice, readonly string[]>;

/** The argument map one slice's window returns. */
export type SliceArgs<S extends PlanSlice> = Record<
  (typeof SLICE_DATA_KEYS)[S][number],
  string
>;

/**
 * One plan slice's window: the {@link HandoffSlice} the wake set reads, plus
 * the prompt arguments that slice's own prompt names.
 *
 * `args` returns a map rather than a single string because the inbox slice's
 * prompt names several — the queue's parse failure, the records queue, the
 * standing build refusals and the CI lanes are separate blocks in it, and
 * collapsing them into one arg would make the prompt's sections ones the
 * agent has to split by eye.
 */
export interface PlanSliceWindow extends HandoffSlice {
  /** The `{{…}}` arguments this slice's prompt is rendered with, for one tick. */
  readonly args: (ctx: WindowContext) => Record<string, string>;
  /**
   * Those same keys, for the phase to declare as `Phase.promptDataKeys` —
   * the window says what it substitutes, the engine neutralizes it, and no
   * package code touches the values on the way through.
   */
  readonly dataKeys: readonly string[];
}

/** What building a consumer's slice windows needs (`windows.ts`). */
export interface PlanSliceWindowsOptions {
  /** The consumer's validated declaration — its spec locus and its slices. */
  readonly declaration: Declaration;
  /**
   * Where a liveness predicate reads git from. The repo root, because the
   * handoff runs with no worktree of its own and a `TickResult` reports
   * none; a render reads the tick's own `cwd` instead.
   */
  readonly repoRoot: string;
  /**
   * The state root as the repository addresses it — `api.paths.stateRootRel`,
   * forward-slashed, which is the alphabet a commit's touched paths arrive in
   * and the one `layout.ts` composes a build tick's notes in.
   *
   * A window that reads a landed commit's footprint needs it: what a build
   * tick declared by writing under one note directory rather than another is
   * a path comparison, and the two sides have to be in one dialect
   * (`spec/chain.md`, *`stateRootRel`*).
   */
  readonly stateRootRel: string;
  /**
   * Lines of diff one window renders before deferring the rest, defaulting
   * to {@link WINDOW_LINE_BUDGET}. A seam for a caller that must observe the
   * deferral without minting a budget-sized diff to provoke it.
   */
  readonly budget?: number | undefined;
}

/** The tick's line budget, defaulting to the package's own value. */
export const budgetOf = (options: PlanSliceWindowsOptions): number =>
  options.budget ?? WINDOW_LINE_BUDGET;

/**
 * Whether the queue this tick read resolved — the leg every slice but the
 * inbox's opens behind.
 *
 * Every slice the package builds declares the queue writable, so the engine's
 * carve-out runs any of them over an unparseable queue with an empty `pending`
 * and the failure as a fact (`spec/pending.md`, *Queue reads are strict*). For
 * a slice whose output is a derived queue that is the worst possible input:
 * "derive from nothing" and "derive from a drained queue" render identically,
 * and the rewrite would land as a queue with every entry dropped. Shut, the
 * slice leaves the tick to the inbox, whose window opens on exactly this fact
 * and whose rewrite is the repair (`inboxWindow.ts`; `spec/harness.md`, *The
 * gates the discipline needs*: no state of the queue needs a hand edit).
 *
 * One home for the question rather than the same comparison at each window:
 * the answer is the engine's fact, and a slice added later gets it by calling
 * this rather than by remembering to (`.claude/rules/engineering.md`, *The fix
 * lands at the mechanism*).
 */
export const queueResolved = (window: SliceWindow): boolean =>
  window.queueParseFailure === undefined;

/**
 * A window that could not be computed, as the material the slice it woke is
 * handed: what failed, what the tick must not do over it, and the repair.
 *
 * **Rendered into the prompt rather than thrown out of it**, and that is
 * deliberate. A throw is not silence: the engine catches it, warns, and
 * persists the `render-refused` prior-attempt record any other unresolved
 * render leaves, and the tick's verdict is written
 * (`resolvePromptArgs`, `src/tickAttempt.ts`; `spec/chain.md`, *What a hook
 * receives*). What it is is a **statement no drain reads**. No agent runs, so
 * nothing routes the input; and that record's readers are this slice's own
 * next tick — the standing-records leg of the very window that threw
 * (`inboxWindow.ts`), and the engine's prior-attempt block, which is rendered
 * only once `promptArgs` has returned. Over an input still unreadable that
 * tick throws at the same site and rewrites the same record, so the loop wakes
 * the slice, loses it, and says so only to itself. The refusal instead reaches
 * the woken slice, naming what could not be read and forbidding the work it
 * would otherwise have done (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 *
 * **One spelling, because two windows refuse.** A cursor range git will not
 * read (`cursorWindow.ts`) and a record listing the wake could not make
 * (`inboxWindow.ts`) are one shape to the tick that is handed either: the
 * `REFUSE:` lead is what a prompt paragraph tells an agent to stop on, and a
 * second spelling beside this is a block one reader keys on and the other
 * misses (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 *
 * `standDown` is the one part that is the caller's: what a tick must not do
 * over an unreadable window is the window's own — a cursor it must not
 * advance, a record it must not route — and this composer has no way to know
 * it.
 */
export const windowRefusal = (refusal: {
  /** What failed, in the failing reader's own words. */
  readonly cause: string;
  /** What this tick must not do, as an imperative with no trailing period. */
  readonly standDown: string;
  /** What repairs it, as a sentence. */
  readonly repair: string;
}): string =>
  `REFUSE: ${refusal.cause}, so this window cannot be computed. ` +
  `${refusal.standDown} this tick; ${refusal.repair}`;

/**
 * What a window's render hands back: its material, or the refusal it stood
 * down with.
 *
 * **A refusal is said, never read back off its own lead.** A window appends
 * its own blocks to material and nothing beside a stand-down — a refused
 * window is that one sentence whole, with no listing standing next to it as
 * material the tick may act on ({@link windowRefusal}) — and a render handing
 * back a bare string either way would have the window sniffing the `REFUSE:`
 * prefix it had just composed to tell the two apart
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). It is the shape
 * a second cursor's read already answers in (`retiredCursor`,
 * `sweepWindow.ts`), so a refusal that comes back from one is returned as it
 * stands.
 */
export type RenderedWindow = string | { readonly refusal: string };

/**
 * The block a window renders over the declared globs the tree holds no
 * tracked path for: the globs themselves, under a head naming what their
 * silence would otherwise look like (`filesMatching`, `gitRange.ts`).
 *
 * **The shortfall is the window's to report, not the tick's to notice.** Every
 * block a window draws is drawn from a declaration, and a glob that matches
 * nothing subtracts from the block without subtracting anything a reader can
 * see — a retired posture page or a module the declaration still names reads
 * as a frontier nobody touched, and a locus page out from under its glob as a
 * contract that retired no claim (`.claude/rules/engineering.md`, *Loud or
 * nothing*). The bound is a report rather than a refusal: the window still
 * renders, and the glob is a finding about the declaration for whoever routes
 * one.
 *
 * **Silence is the all-resolved answer, spelled by the block's absence.** An
 * empty one would stand on every tick of every tree whose declaration is
 * sound, for a fact no tick acts on — the reason the sweep's armed-domain
 * block renders only when a delta armed it (`sweepWindow.ts`).
 *
 * **This block reaches only the slices that wake.** A render is the report,
 * so a slice whose every declared glob is dead reports nothing at all: it
 * never goes live (`answeredPast`, `gitRange.ts`), and no window of it is
 * ever drawn. That one case is the harness bin's to report, on an operator's
 * own `flume-harness check` (`check.ts`), and no block here can cover it.
 *
 * Composed here, beside the refusal, as the other block a window renders about
 * its own declaration rather than about its range — appended by every leg of
 * the window drawn past a cursor, from one place, so the legs cannot spell it
 * differently (`report`, `cursorWindow.ts`; `.claude/rules/engineering.md`,
 * *The fix lands at the mechanism*). It opens on its own blank line, so a
 * caller appends it after the material it is the shortfall of.
 */
export const unmatchedGlobBlock = (unmatched: readonly string[]): string[] =>
  unmatched.length === 0
    ? []
    : [
        "",
        `=== ${unmatched.length} declared glob(s) matching no tracked path ` +
          `in this tree — each drew nothing into the window above, so what ` +
          `the declaration still names here is in no frontier at all; the ` +
          `glob is the finding, never a tree with nothing in it ===`,
        ...unmatched,
      ];
