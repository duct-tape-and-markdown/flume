/**
 * The window a plan-state cursor opens: the commits past it, or the one
 * spelled reason there are none to read.
 *
 * The derive and sweep slices differ only in which cursor they are drawn past,
 * which globs they are drawn over, and what they make of the commits they get
 * — so the three states a cursor can be in are decided once here rather than
 * twice beside them (`.claude/rules/engineering.md`, *A module is one job*).
 *
 * **The cursors are fields, never prose.** `derivedThrough` and `sweptThrough`
 * arrive through {@link readCursor}, each off the file of the slice that owns
 * it; nothing here regexes a sha out of a narrative document
 * (`spec/harness.md`, *Plan state as declared state*). Which file that is
 * comes from the same place, so the repair a refusal names is the file the
 * value was missing from.
 *
 * **A range that cannot be read refuses, in the window itself.** A state root
 * with no artifact yet, a cursor naming no commit, or any git failure under
 * the render, each resolves to material the woken slice is handed rather than
 * to a throw or to an empty delta — an empty delta would advance a cursor over
 * commits nobody read (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * What a slice does with the commits, and which glob list is its own, belong
 * to the slice windows that drive this.
 */

import { detailOf } from "./exec.js";
import {
  commitsPast,
  filesMatching,
  resolvesInTree,
  tipOf,
  type RangeCommit,
} from "./gitRange.js";
import { planStatePath } from "./layout.js";
import { cursorSlice, readCursor, type CursorField } from "./planState.js";
import {
  unmatchedGlobBlock,
  windowRefusal,
  type WindowContext,
} from "./sliceWindow.js";

/**
 * The window a slice drawn past this cursor opens: the commits past it handed
 * to `render`, the bootstrap corpus where the slice that owns the cursor has
 * written no state file yet, or the refusal that stands in for either.
 *
 * The three states are decided here rather than beside each caller
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*): a
 * cursor absent, a cursor naming no commit, a tree git will not read.
 *
 * `globs` is what the window looks at, and it is declared rather than assumed:
 * the bootstrap listing is drawn from it, and `render` narrows the same list
 * by the engine's own `matchesAny`. One dialect, so git is never handed a
 * second reading of the declaration.
 */
export function cursorWindow(
  field: CursorField,
  globs: string[],
  ctx: WindowContext,
  render: (cursor: string, commits: RangeCommit[]) => string,
): string {
  return bounded(field, ctx, () => {
    const cursor = readCursor(ctx.flumeDir, field);
    if (cursor === undefined) return bootstrap(field, ctx, globs);
    if (!resolvesInTree(ctx.cwd, cursor)) {
      return unresolvedCursorRefusal(
        field,
        cursor,
        cursorStateFile(field, ctx.flumeDir),
      );
    }
    return render(cursor, commitsPast(ctx.cwd, cursor));
  });
}

/**
 * The window a slice with no state file yet opens over: everything the globs
 * name, read in full, ending on the tip the cursor is stamped at.
 *
 * Absence is the first tick's real state, not a degradation — a slice whose
 * own file was never written has no cursor, and the only honest window over
 * "nothing has been derived" is the whole corpus (`planState.ts`).
 *
 * **The tip is named here, not rediscovered by the tick.** A window that
 * said "stamp HEAD" would have the stamping tick resolve its own sha, so a
 * commit landing mid-tick would be stamped over unread (`spec/harness.md`,
 * *The rotation closes when the frontier empties*). The tip is resolved
 * before the listing rather than after, so anything that lands while this
 * reads is at worst listed and not yet stamped — re-opened next tick, never
 * skipped.
 *
 * **And the corpus is read against the declaration, not just off it.** The
 * whole of the declared paths is this window's claim, so a glob the tree
 * holds nothing for is a page or module the listing silently omits while
 * still reading as complete; the same read that draws the corpus names those
 * globs below it (`unmatchedGlobBlock`, `sliceWindow.ts`).
 */
function bootstrap(
  field: CursorField,
  ctx: WindowContext,
  globs: string[],
): string {
  const tip = tipOf(ctx.cwd);
  const declared = filesMatching(ctx.cwd, globs);
  return [
    `(bootstrap: no \`${field}\` yet — the whole of the declared paths is ` +
      `the window; read every file below)`,
    ...declared.paths,
    ...unmatchedGlobBlock(declared.unmatched),
    "",
    `=== this window was drawn from tip ${tip}; the tick that closes it ` +
      `stamps \`${field}\` at exactly that sha ===`,
  ].join("\n");
}

/**
 * The file a refusal sends a tick to repair `field` in: the state file of the
 * slice that owns the cursor, never a plan state in general.
 *
 * Composed from the cursor's own owner rather than named per refusal, so a
 * cursor that moves to another slice's file moves every refusal about it with
 * it (`planState.ts`, {@link cursorSlice}). Handed out because the refusals
 * below take the file as a value, and a window rendering one for the cursor it
 * was drawn past would otherwise compose the same two calls at its own site.
 */
export const cursorStateFile = (
  field: CursorField,
  flumeDir: string,
): string => planStatePath(flumeDir, cursorSlice(field));

/**
 * The window an unreadable range opens over: nothing, loudly — in the shape
 * every window that cannot be computed refuses in ({@link windowRefusal},
 * `sliceWindow.ts`, which is where the reason it is rendered rather than
 * thrown is stated).
 *
 * The stand-down is the same for both refusals below and stated once here: a
 * cursor window's whole output is the commits past a cursor, so a tick handed
 * one it could not read has nothing to process and no ground to move the
 * cursor over.
 */
const refusal = (cause: string, repair: string): string =>
  windowRefusal({
    cause,
    standDown: "Process nothing and advance no cursor",
    repair,
  });

/**
 * The refusal a cursor that names no commit in this tree renders, under the
 * name the tick repairs it by and in the file it repairs it in.
 *
 * **The name is the caller's, because not every cursor is one a window is
 * drawn past.** The sweep keeps a second position in its own file — the
 * retired-claim cursor, read inside the render this module drives
 * (`retiredCursor`, `sweepWindow.ts`) — and a cursor that cannot be read
 * must refuse under its own name, or the tick is sent to repair a sibling
 * that resolves (`.claude/rules/engineering.md`, *Loud or nothing*).
 * Taking the name and the state file as values is what lets this spelling be
 * the one refusal both reads render, without a field whose absence its own
 * slice declares a state entering the set a window is drawn past
 * ({@link CursorField}, `planState.ts`).
 */
export const unresolvedCursorRefusal = (
  name: string,
  cursor: string,
  stateFile: string,
): string =>
  refusal(
    `\`${name}\` is \`${cursor}\`, which does not resolve to a commit in ` +
      `this tick's tree`,
    `repair \`${name}\` in ${stateFile} and say in ` +
      `the commit body what it was and what you set it to.`,
  );

/**
 * The refusal a cursor the tip's own history has abandoned renders: it
 * resolves to a commit, and no commit the tip reaches descends from it, so
 * nothing in the window past it is a sha the cursor could step forward to.
 *
 * Every declared cursor is judged as a step — a descendant of the value the
 * tick read and an ancestor of the commit that lands it (`spec/harness.md`,
 * *The gates the discipline needs*) — so a window that named any advance over
 * this cursor would be naming one the gate reverts the tick for taking, every
 * tick, with the slice's whole output lost each time. The tick is told what
 * the cursor is instead, and the repair is the same hand the unresolved
 * cursor above asks for.
 *
 * Rendered by the window that would have named the advance
 * ({@link cursorWindow}'s callers), rather than by the walk here: whether a
 * line with no commit on it costs a slice anything is the slice's own — a
 * window whose material is the delta between two trees reads the same delta
 * either way — and this module names no advance.
 *
 * The name and the file are the caller's for the reason the unresolved twin
 * above states: a cursor the window is not drawn past is still a position a
 * stamp moves, and it refuses under its own name or the tick is sent to
 * repair a sibling that was on the line
 * ({@link cursorStateFile} is that composition for the cursors the shared
 * table does name).
 */
export const offLineCursorRefusal = (
  name: string,
  cursor: string,
  stateFile: string,
): string =>
  refusal(
    `\`${name}\` is \`${cursor}\`, which resolves here but which no commit ` +
      `this tick's tip reaches descends from, so no sha in this window is a ` +
      `step forward from it`,
    `repair \`${name}\` in ${stateFile} to a commit on ` +
      `the tip's own history and say in the commit body what it was and what ` +
      `you set it to.`,
  );

/**
 * The bound `answeredPast`'s fail-open already promises (`gitRange.ts`, which
 * is where that promise is stated and where both slices' liveness legs take
 * it): every way a render reads the tree — the bootstrap listing, the range
 * scan, a commit's diff, the retired-claim diff — arrives here as the named
 * refusal rather than as a throw out of `promptArgs`. Not git's failures
 * alone, because a refusal that classified what it caught would be guessing
 * at a cause it was never told; the failure's own text is carried instead.
 *
 * **The state file's own read is one of them, and that is load-bearing.** A
 * cursor read out of an artifact that will not parse refuses here by the same
 * spelling, and it is what makes the bounded liveness leg beside it honest:
 * `live` answers `true` on that failure rather than throwing out of the wake
 * set — derive's leg off `readCursorBounded` and the sweep's off
 * `readPlanStateBounded`, each reading the file this render reads
 * (`planState.ts`) — and this refusal is what the tick it woke is handed in
 * place of a window (`.claude/rules/engineering.md`, *Loud or nothing*). The
 * cause carries the reader's own words, which name the file; the repair names
 * it again.
 *
 * The cursor is untouched by a failure this side of the render, so the
 * window re-opens over the same range next tick; the tick that was woken
 * says what it saw instead of dying silently.
 *
 * The text is the failure's own, folded by the package's one reader of that
 * ({@link detailOf}, `harness/exec.ts`) — so a git that refused reaches the
 * prompt saying what git said, rather than under the command line the window
 * already names.
 */
function bounded(
  field: CursorField,
  ctx: WindowContext,
  render: () => string,
): string {
  try {
    return render();
  } catch (err) {
    return refusal(
      `the \`${field}\` window could not be read: ${detailOf(err)}`,
      `say in the commit body what failed; \`${field}\` in ` +
        `${cursorStateFile(field, ctx.flumeDir)} is untouched, so the window ` +
        `re-opens over the same range next tick.`,
    );
  }
}
