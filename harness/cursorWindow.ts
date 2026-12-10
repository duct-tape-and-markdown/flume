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
 * **The declared globs are read once, and what they drew nothing for is
 * named.** Every leg below narrows by the same declaration, so one read of the
 * index serves the bootstrap listing, whatever frontier a render enumerates
 * off the paths it matched, and the report naming the globs this tree holds no
 * tracked path for — every list the window draws from, including one it only
 * diffs by, and rendered under whichever leg ran rather than beside one of
 * them, so a window past a resolved cursor cannot come back short in silence
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * What a slice does with the commits, and which glob list is its own, belong
 * to the slice windows that drive this.
 */

import { detailOf } from "./exec.ts";
import {
  commitsPast,
  filesMatching,
  mergeBaseWithTip,
  resolvesInTree,
  tipOf,
  type DeclaredGlobs,
  type RangeCommit,
} from "./gitRange.ts";
import { planStatePath } from "./layout.ts";
import { cursorSlice, readCursor, type CursorField } from "./planState.ts";
import {
  unmatchedGlobBlock,
  windowRefusal,
  type RenderedWindow,
  type WindowContext,
} from "./sliceWindow.ts";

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
 * one read of the index answers for the whole render — the bootstrap listing
 * is that read, `render` is handed the paths it matched for whatever frontier
 * it enumerates off them, and the globs it matched nothing for are the
 * {@link report} under either leg. One dialect, so git is never handed a
 * second reading of the declaration, and no block can name a tree another
 * block did not see.
 *
 * **A list the render only diffs by is declared here too**
 * ({@link DeclaredGlobs}, `gitRange.ts`). A delta a render draws from a
 * second declared list — the sweep's retired-claim delta over the spec locus
 * — comes back short by exactly the globs that list matched nothing for, and
 * reports it in the one block this window appends, rather than resolving its
 * own list against a tree this read did not see.
 */
export function cursorWindow(
  field: CursorField,
  globs: DeclaredGlobs,
  ctx: WindowContext,
  render: (
    cursor: string,
    commits: RangeCommit[],
    tracked: string[],
  ) => RenderedWindow,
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
    const declared = filesMatching(ctx.cwd, globs);
    const commits = commitsPast(ctx.cwd, cursor);
    const rendered = render(cursor, commits, declared.paths);
    return typeof rendered === "string"
      ? report(rendered, declared.unmatched)
      : rendered.refusal;
  });
}

/**
 * A leg's material with the declared globs that drew none of it named beneath
 * it: the window's own report of what its declaration still carries and this
 * tree holds no tracked path for ({@link unmatchedGlobBlock},
 * `sliceWindow.ts`).
 *
 * **Appended here rather than inside a leg, because every leg narrows the same
 * way.** A listing drawn from the declaration and a range filtered by it both
 * come back short by exactly the globs nothing matched, so a window that
 * reported the shortfall on its bootstrap leg alone left the leg a settled
 * repo takes every tick silent — a retired page or a renamed module in no
 * frontier at all, under a render that reads as complete
 * (`.claude/rules/engineering.md`, *Loud or nothing*). One append, so the
 * block stands exactly once per render whichever leg drew it
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 *
 * **Reported, never refused**, for the reason the block itself states: the
 * glob is a finding about the declaration, and the material the declaration's
 * other globs drew is exactly as readable as it was. Which is why it rides
 * material alone: a window that stood down renders that one sentence and
 * nothing beside it, so a render that says it refused
 * ({@link RenderedWindow}) and a cursor that refuses ahead of this read
 * ({@link unresolvedCursorRefusal}) both skip the report — a shortfall is a
 * finding to route, and a stand-down is a tick with nothing it may route.
 */
const report = (body: string, unmatched: readonly string[]): string =>
  [body, ...unmatchedGlobBlock(unmatched)].join("\n");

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
 * still reading as complete — named by the same read that drew the corpus, in
 * the report this window closes on ({@link report}).
 */
function bootstrap(
  field: CursorField,
  ctx: WindowContext,
  globs: DeclaredGlobs,
): string {
  const tip = tipOf(ctx.cwd);
  const declared = filesMatching(ctx.cwd, globs);
  return report(
    [
      `(bootstrap: no \`${field}\` yet — the whole of the declared paths is ` +
        `the window; read every file below)`,
      ...declared.paths,
      "",
      `=== this window was drawn from tip ${tip}; the tick that closes it ` +
        `stamps \`${field}\` at exactly that sha ===`,
    ].join("\n"),
    declared.unmatched,
  );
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
 * the cursor is instead, and the repair is the one the gate's own bound
 * admits.
 *
 * **The repair is a sha, named here.** The gate gives the forward leg way to
 * a bound for exactly this cursor — the merge-base of the abandoned value and
 * the tip, or an ancestor of it — so the one value every arm of that bound
 * accepts is that merge-base, and a refusal that asked only for "a commit on
 * the tip's own history" sent the tick to a value the gate reverts it for
 * choosing (`mergeBaseWithTip`, `gitRange.ts`). Read through the window's own
 * reader, because every commit past that sha is one this cursor never covered
 * and a tick that guessed higher would skip spec changes nothing derived.
 *
 * **A history sharing no commit with the tip admits no repair at all**, and
 * the refusal says so: there is no value both an ancestor of the tip and of
 * the abandoned cursor, so every sha a tick could write is one the gate
 * refuses, and the cursor is an operator's to set
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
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
  cwd: string,
  name: string,
  cursor: string,
  stateFile: string,
): string => {
  const shared = mergeBaseWithTip(cwd, cursor);
  return refusal(
    `\`${name}\` is \`${cursor}\`, which resolves here but which no commit ` +
      `this tick's tip reaches descends from, so no sha in this window is a ` +
      `step forward from it`,
    shared === undefined
      ? `that value and this tick's tip share no commit, so no value a tick ` +
        `could write is one the slice-state gate admits as a repair: an ` +
        `operator must set \`${name}\` in ${stateFile} to a commit on the ` +
        `tip's own history.`
      : `repair \`${name}\` in ${stateFile} to ${shared} — the merge-base of ` +
        `that value and this tick's tip, the last commit both histories hold ` +
        `and the newest value the slice-state gate admits as a repair — or ` +
        `to an ancestor of it, and say in the commit body what it was and ` +
        `what you set it to.`,
  );
};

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
