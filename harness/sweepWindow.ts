/**
 * The sweep slice's window (`spec/harness.md`, *The phases*): the declared
 * sweep-domain paths the commits past `sweptThrough` touched, the posture
 * pages among them with the phrases their edits changed and the domain that
 * delta arms, and the lines the spec locus no longer states — the
 * retired-claim delta.
 *
 * **Two cursors, one file.** The frontier is drawn past `sweptThrough`, which
 * the rotation pins in place; the retired-claim delta is drawn past
 * `retiredThrough`, which the tick that searched it moves on its own
 * ({@link retiredCursor}). Both are the sweep slice's own state, and the
 * window names the sha each may advance to rather than leaving either tick to
 * resolve one for itself.
 *
 * **The frontier is a set of paths, not a walk of commits.** A path is in it
 * or it is not, so it is named once however many commits of the range touched
 * it; the commits are a count. A rotation that stays open across hundreds of
 * commits otherwise pays for each of them again every tick, for a listing
 * whose subjects and shas nothing downstream reads.
 *
 * **What this window looks at is declared, never assumed.** The frontier is
 * `slices.sweep`'s own domain and posture pages, judged by the engine's own
 * `matchesAny`, so the declaration is read in exactly one dialect and git is
 * never handed a second one to reinterpret (`gitRange.ts`). The retired-claim
 * delta is drawn from a second declared list, the spec locus, and both are
 * resolved by the window's one read of the index — so a glob of either the
 * tree holds no tracked path for is named in the render that came back short
 * by it ({@link cursorWindow}, `cursorWindow.ts`).
 *
 * **One derivation, two readers.** The wake set asks whether the range armed
 * anything; the prompt asks what it armed and what the window retired. Both
 * come off the same scan, and both read a touched posture page through the
 * same phrase delta — the arming is what {@link changedSentences} returns
 * over the touched pages, never the touched pages themselves, so a reflow or
 * a verbatim move between two declared pages cancels once and is cancelled
 * for both readers (`.claude/rules/engineering.md`, *Derived state is
 * computed, never restated beside its source*).
 *
 * The three states a cursor itself can be in are `cursorWindow.ts`'s, shared
 * with the derive.
 */

import { matchesAny } from "../src/paths.js";

import {
  cursorStateFile,
  cursorWindow,
  offLineCursorRefusal,
  unresolvedCursorRefusal,
} from "./cursorWindow.js";
import type { Declaration } from "./declaration.js";
import {
  answeredPast,
  changedSentences,
  commitsPast,
  deletedLines,
  lineTip,
  resolvesInTree,
  touches,
  type ChangedPage,
  type RangeCommit,
} from "./gitRange.js";
import { planStatePath } from "./layout.js";
import { readPlanState, readPlanStateBounded } from "./planState.js";
import {
  SLICE_DATA_KEYS,
  queueResolved,
  type PlanSliceWindow,
  type PlanSliceWindowsOptions,
  type SliceArgs,
  type WindowContext,
} from "./sliceWindow.js";

/**
 * The sweep slice's window.
 *
 * **Live on its own work, and on nothing about the queue.** An armed
 * frontier or an open rotation opens it; what the queue carries never
 * closes it. The sweep is its own worker and runs beside build whenever the
 * supervisor's budget has room, so scheduling it is the budget's decision
 * and the declared order's — the package declares the sweep last of the
 * slices for exactly that, which is what keeps insurance behind product
 * without any window standing aside (`spec/harness.md`, *The phases*;
 * `chain.ts`). An open rotation is open exactly while a frontier it already
 * drew has neighborhoods left in it, and closing one is the slice's own job.
 *
 * **A state file this slice cannot read leaves it live.** The rotation read is
 * bounded ({@link readPlanStateBounded}, `planState.ts`), because a throw here
 * is a throw out of the wake set that walks every slice: no phase is woken,
 * build included, and the tick that would have rewritten the file is the one
 * declined. Live instead, and the render refuses on the same failure by name
 * (`bounded`, `cursorWindow.ts`), so the degraded leg is bounded by a refusal
 * the woken agent reads (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * One leg does shut it: a queue that did not parse, so the tick goes to the
 * slice whose rewrite is the repair rather than to a sweep that would file
 * its findings into a queue derived from nothing (`queueResolved`,
 * `sliceWindow.ts`). Nothing is lost by it — the cursor and the rotation are
 * this slice's own state file, untouched by a tick the sweep did not take.
 */
export function sweepWindow(options: PlanSliceWindowsOptions): PlanSliceWindow {
  const { domain, posturePages } = sweepInputs(options.declaration);
  return {
    name: "plan-sweep",
    live: (inputs) => {
      if (!queueResolved(inputs)) return false;
      const state = readPlanStateBounded(inputs.flumeDir, "plan-sweep");
      if (state.failure !== undefined) return true;
      if (state.read === undefined) return true;
      if (state.read.rotation.kind === "open") return true;
      return armedPast(
        options.repoRoot,
        state.read.sweptThrough,
        domain,
        posturePages,
      );
    },
    args: (ctx): SliceArgs<"plan-sweep"> => ({
      SWEEP_WINDOW: renderSweepWindow(ctx, options),
    }),
    dataKeys: SLICE_DATA_KEYS["plan-sweep"],
  };
}

/**
 * The declared sweep inputs, or a refusal naming the field.
 *
 * The declaration's schema already refuses `plan-sweep` enabled without
 * them, so this is unreachable from a parsed declaration; it is here because
 * the field is optional in the *type*, and narrowing it with a non-null
 * assertion would be the same claim with nothing behind it if the schema's
 * refinement were ever relaxed.
 */
function sweepInputs(declaration: Declaration): {
  domain: string[];
  posturePages: string[];
} {
  const sweep = declaration.slices.sweep;
  if (sweep === undefined) {
    throw new Error(
      "the sweep slice is enabled with no `slices.sweep` declared, so its " +
        "window has no domain to draw a frontier over (spec/harness.md, " +
        "What a consumer declares)",
    );
  }
  return sweep;
}

/**
 * The rendered sweep window, ending in the tip its frontier was drawn from.
 *
 * **The window names its own tip.** The frontier is re-derived every tick
 * against whatever the tree's tip is, so the sha a closing tick may stamp is
 * a fact this render resolves once — the far end of the stamp's own line
 * ({@link lineTip}, `gitRange.ts`), which is the cursor itself on a tree with
 * nothing past it. Naming it here is what lets the closing tick stamp exactly
 * the tip its frontier covered rather than resolving a HEAD that moved while
 * it read (`spec/harness.md`, *The rotation closes when the frontier
 * empties*). It is the sibling of the `may advance to` line the derive window
 * ends on.
 *
 * **The sha named is one the cursor may stand at.** Read off the range's own
 * last commit, the two lines below named a sha whenever the range carried one
 * — including over a stamp the tip's history has abandoned, where every sha
 * in the window is a step the gate over every declared cursor reverts the
 * tick for taking, and the whole sweep output went with it on every tick
 * (`spec/harness.md`, *The gates the discipline needs*). Where the line
 * carries no such sha the window refuses under the stamp's own name rather
 * than naming one.
 *
 * **The same sha is the retired-claim cursor's advance.** The block below
 * carries every line the locus retired past that cursor, whatever the delta's
 * size ({@link pageBlock}), so a tick that searched it has searched the locus
 * through this tip and the advance is named on every render. That cursor is
 * read against the line too ({@link retiredCursor}) — one advance named for
 * two positions is a step forward from each, or from neither.
 */
function renderSweepWindow(
  ctx: WindowContext,
  options: PlanSliceWindowsOptions,
): string {
  // `sweepInputs` reads the declaration, not the tree: its throw is the
  // unconstructable-declaration guard, which the bound inside `cursorWindow` —
  // the tree's own failures alone — deliberately does not swallow.
  const { domain, posturePages } = sweepInputs(options.declaration);
  const locus = options.declaration.specLocus;
  const frontier = [...domain, ...posturePages];

  // Two declared lists, resolved by the window's one read of the index: the
  // frontier it enumerates, and the locus the retired-claim delta below is
  // drawn from and no block of this window lists (`retiredLines` below;
  // `DeclaredGlobs`, `gitRange.ts`). A locus glob the tree holds no tracked
  // path for shortens that delta exactly as silently as a frontier glob
  // shortens the listing, so the window reports both or neither
  // (`.claude/rules/engineering.md`, *Loud or nothing*).
  const declared = { listed: frontier, diffed: locus };

  return cursorWindow("sweptThrough", declared, ctx, (cursor, all, tracked) => {
    const tip = lineTip(ctx.cwd, cursor);
    if (tip === undefined) {
      return {
        refusal: offLineCursorRefusal(
          ctx.cwd,
          "sweptThrough",
          cursor,
          cursorStateFile("sweptThrough", ctx.flumeDir),
        ),
      };
    }

    const read = retiredCursor(ctx, cursor);
    if ("refusal" in read) return read;
    const searched = read.searched;

    const touching = all.filter((commit) => touches(commit, frontier));
    const delta = phraseDelta(ctx.cwd, cursor, touching, posturePages);

    const lines = frontierListing(
      cursor,
      touching,
      domain,
      posturePages,
      delta,
      tracked,
    );

    if (delta.length > 0) {
      lines.push(
        "",
        `=== the phrases the posture pages changed since ${cursor} ` +
          `(phrase delta): one whitespace-folded sentence per line, and a ` +
          `violation of a changed phrase files as an entry at first noting, ` +
          `whatever its shape ===`,
        ...pageBlock(delta, (path) => `=== changed in ${path} ===`),
      );
    }

    lines.push(
      "",
      `=== lines the spec locus no longer states since ${searched} ` +
        `(retired-claim delta) ===`,
      ...pageBlock(
        retiredLines(ctx.cwd, searched, locus),
        (path) => `=== deleted from ${path} ===`,
      ),
    );

    lines.push(
      "",
      `=== the whole retired-claim delta above rendered; the tick that ` +
        `searched it advances \`retiredThrough\` to ${tip} ===`,
      `=== this window was drawn from tip ${tip}; the tick that closes the ` +
        `rotation stamps \`sweptThrough\` at exactly that sha ===`,
    );
    return lines.join("\n");
  });
}

/**
 * The sha the retired-claim delta is drawn from: what this slice has already
 * searched the tree for, or the stamp where it has searched nothing past it
 * (`spec/harness.md`, *The frontier is read off git*).
 *
 * **The delta shrinks as the frontier does.** Drawn from the stamp alone, a
 * rotation re-renders every line the locus deleted since it opened on every
 * one of its ticks — the same claims, searched once per tick, for a search
 * whose answer the tree already gave. This cursor is what the tick that
 * searched them leaves behind, so the next one is handed the lines it has
 * not.
 *
 * The slice's own state file, read here rather than carried down from
 * `cursorWindow`: that module is keyed by the cursor a window is *drawn
 * past*, and this one is not one — it is a second position inside one
 * slice's file, and teaching the shared module about it would put a sweep
 * field in the derive's path (`.claude/rules/engineering.md`, *A module is
 * one job*). The read sits inside the render, so an artifact that will not
 * parse refuses by name there rather than throwing out of `promptArgs`
 * (`bounded`, `cursorWindow.ts`).
 *
 * `undefined` is unreachable from here — a slice with no state file takes
 * `cursorWindow`'s bootstrap leg and never reaches this render — and is
 * answered rather than asserted away, since it is the same answer the absent
 * field has.
 *
 * **A field naming no commit refuses here, under its own name.** The stamp
 * resolved before this render ran, so a delta drawn past an unreadable
 * `retiredThrough` fails inside the diff and reaches `bounded` as an
 * unreadable *window* — which would send the tick to rewrite the one cursor
 * that was correct. The probe is taken beside the read instead, and the
 * refusal names this field and this slice's own file
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * **And so does a field on a line the tip abandoned.** This cursor is no
 * declared cursor, so no gate judges its step; the delta itself is what goes
 * wrong. Drawn past a value the tip's history left behind, the diff compares
 * two trees across a fork — every line that branch alone carried reads as a
 * claim the locus retired, and the tick searches the domain for sentences
 * nothing ever ratified. The advance the render names is no step forward from
 * it either, so the next tick is handed the same fork again. Refused under
 * this field's own name, for the same repair the stamp's own refusal asks
 * ({@link offLineCursorRefusal}, `cursorWindow.ts`).
 */
function retiredCursor(
  ctx: WindowContext,
  cursor: string,
): { searched: string } | { refusal: string } {
  const retired = readPlanState(ctx.flumeDir, "plan-sweep")?.retiredThrough;
  if (retired === undefined) return { searched: cursor };
  const stateFile = planStatePath(ctx.flumeDir, "plan-sweep");
  if (!resolvesInTree(ctx.cwd, retired)) {
    return {
      refusal: unresolvedCursorRefusal("retiredThrough", retired, stateFile),
    };
  }
  if (lineTip(ctx.cwd, retired) === undefined) {
    return {
      refusal: offLineCursorRefusal(
        ctx.cwd,
        "retiredThrough",
        retired,
        stateFile,
      ),
    };
  }
  return { searched: retired };
}

/**
 * The phrase delta a range carries: the sentences its commits reworded on the
 * declared posture pages they touched, with the moves inside that corpus
 * cancelled ({@link changedSentences}, `gitRange.ts`).
 *
 * **A touched page is not a changed phrase.** A re-render that only reflowed
 * a page changes no sentence, and a sentence lifted word for word from one
 * declared page to another changes none either, so a range whose posture
 * edits are only those carries no delta at all — while a sentence arriving
 * from, or leaving to, a page outside the declared set pairs with nothing and
 * is a change (`spec/harness.md`, *The frontier is read off git*). The
 * cancellation is the corpus's, taken once here, so the arming and the
 * rendered block cannot disagree about what the range changed.
 *
 * An empty page list reads no revision: `changedSentences` answers off the
 * pages it was handed.
 */
const phraseDelta = (
  cwd: string,
  cursor: string,
  commits: readonly RangeCommit[],
  posturePages: string[],
): ChangedPage[] =>
  changedSentences(cwd, cursor, unionOf(commits, posturePages));

/**
 * Whether the range past the stamp armed a frontier: a declared domain path
 * some commit touched, or a phrase its posture pages changed.
 *
 * The two legs are the two ways a module enters the frontier, and they are
 * asked in that order because the cheap one answers most ranges: a range that
 * touched the domain is live whatever its pages did, and only a range that
 * touched none pays for the per-page diffs the delta costs.
 *
 * **The wake reads the same delta the render does.** A window live on a
 * touched page alone wakes the slice over a phrase delta of `(none)` — a tick
 * with a rotation to open, a whole domain to sweep, and no ruling to sweep it
 * against. Liveness is unrouted work, never a signal alone (`spec/harness.md`,
 * *The phases*).
 */
const armedPast = (
  cwd: string,
  cursor: string,
  domain: string[],
  posturePages: string[],
): boolean =>
  answeredPast(
    cwd,
    cursor,
    (commits) =>
      commits.some((commit) => touches(commit, domain)) ||
      phraseDelta(cwd, cursor, commits, posturePages).length > 0,
  );

/** The paths a commit touched that a glob list names. */
const pathsIn = (commit: RangeCommit, globs: string[]): readonly string[] =>
  commit.paths.filter((path) => matchesAny(path, globs));

/**
 * The paths a range touched that a glob list names — each once, in one order.
 *
 * The union, not the walk: a path is in the frontier or it is not, and how
 * many commits of the range happened to touch it changes nothing a sweep tick
 * decides (`spec/harness.md`, *The frontier is read off git*). Sorted rather
 * than left in git's commit order, so a reader scanning the listing gets a
 * module beside its siblings and the same range renders the same listing
 * whatever order the commits landed in.
 */
const unionOf = (
  commits: readonly RangeCommit[],
  globs: string[],
): string[] =>
  [...new Set(commits.flatMap((commit) => pathsIn(commit, globs)))].sort();

/**
 * The frontier, as the three things a sweep tick decides from it: which
 * domain paths the range touched, which posture pages it touched, and — where
 * those edits left a phrase delta standing — the domain modules that delta
 * armed; then the declared globs that drew none of it.
 *
 * The pages are called out on their own because a touched page may be a
 * phrase delta rather than one more frontier path, and a phrase delta puts
 * *every* domain module in the frontier however few paths the listing above
 * it carries. Folding the pages into the path union would render that as a
 * one-line addition to a list, which is the opposite of what it means.
 *
 * **The arming reads the delta, never the touched union.** A page the range
 * touched and a phrase the range changed are different facts: a page
 * re-wrapped at a new column, or a sentence moved word for word between two
 * declared pages, is touched and changes no phrase (`spec/harness.md`, *The
 * frontier is read off git*). The delta is handed in rather than recomputed
 * here, so the listing and the block below it are one derivation
 * ({@link phraseDelta}).
 *
 * **And a frontier that sentence names is enumerated, not left to the tick.**
 * A window whose widest arm is a sentence about "every module" hands the tick
 * a set it has to rebuild — by re-reading the declaration the window was
 * handed, or by walking the tree the window already has a working copy of, and
 * a tick that walks it differently sweeps a domain nobody declared
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*). Enumerated off `tracked`, the render's own handed-in
 * read of the declared frontier — the listing the bootstrap leg opens its
 * whole-corpus frontier with ({@link cursorWindow}, `cursorWindow.ts`): one
 * reading of the index per render, in git's own alphabet, for every block a
 * window draws from the declaration.
 *
 * **The listing rides the delta and nothing else.** A range that changed no
 * phrase arms no whole-domain frontier, so it renders no such block at all —
 * an empty one would read as a phrase delta that armed nothing, and a
 * populated one as a frontier the range never drew.
 *
 * It costs one line per tracked module and no diff, which is what makes
 * enumerating it cheaper than the re-derivation a count would cost — the
 * bootstrap listing names its whole corpus for the same reason
 * (`bootstrap`, `cursorWindow.ts`).
 *
 * **And a glob the tree holds nothing for is named by the window, not here.**
 * Every listing above narrows by the declaration, so a domain or posture glob
 * matching no tracked path subtracts from all of them while reading exactly
 * like a frontier the range left alone — a posture page retired out from under
 * its glob leaves the frontier with no line saying so — as true of the derive
 * range as of this one, so the report rides the read every leg of every cursor
 * window shares rather than this listing's own append (`report`,
 * `cursorWindow.ts`; `.claude/rules/engineering.md`, *The fix lands at the
 * mechanism*).
 */
function frontierListing(
  cursor: string,
  touching: readonly RangeCommit[],
  domain: string[],
  posturePages: string[],
  delta: readonly ChangedPage[],
  tracked: readonly string[],
): string[] {
  const paths = unionOf(touching, domain);
  const pages = unionOf(touching, posturePages);
  return [
    `=== ${paths.length} sweep-domain path(s) touched since ${cursor}, by ` +
      `${touching.length} commit(s) ===`,
    ...(paths.length === 0 ? ["(none)"] : paths),
    "",
    `=== ${pages.length} posture page(s) touched in the same range; a page ` +
      `whose edits changed a phrase puts every sweep-domain module in the ` +
      `frontier, and one the range only reflowed, or whose every edit was a ` +
      `verbatim move to another declared page, changed none ===`,
    ...(pages.length === 0 ? ["(none)"] : pages),
    ...(delta.length === 0
      ? []
      : // Narrowed back to the domain in process rather than listed a second
        // time, for the reason `filesMatching` filters instead of handing git
        // a pathspec (`gitRange.ts`).
        armedDomain(tracked.filter((path) => matchesAny(path, domain)))),
  ];
}

/**
 * The whole declared domain, as the frontier a phrase delta arms: every
 * tracked file the domain globs name, read off the tree the window is drawn
 * in.
 *
 * The modules are handed in rather than listed here: they are the render's own
 * read of the declared frontier, the one the window drew the globs it reports
 * nothing tracked for from ({@link cursorWindow}), so no block of this window
 * can name a tree another block did not see.
 */
function armedDomain(modules: readonly string[]): string[] {
  return [
    "",
    `=== ${modules.length} declared sweep-domain module(s) the phrase delta ` +
      `arms — the frontier whole, read every file below ===`,
    ...(modules.length === 0 ? ["(none)"] : modules),
  ];
}

/**
 * The spec-locus lines deleted since the retired-claim cursor — the sentences
 * a doc comment, a docs page or a README section may still assert
 * (`spec/harness.md`, *The frontier is read off git*).
 *
 * The diff is narrowed to the locus paths the range touched rather than run
 * over the whole locus, and **the range those paths are read off is this
 * delta's own** — the commits past `searched`, never the frontier's. The two
 * cursors move independently: the stamp is pinned by the rotation while this
 * one advances on whichever tick searched the block, so a page whose
 * deletions fall between them is touched past `searched` and untouched past
 * the stamp. Narrowed by the frontier's range, such a page is named by no
 * path, the diff that would have carried its lines is never run, and the
 * advance the render names moves this cursor across claims nothing searched
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * The second scan is what that costs: one `git log` past a cursor whose range
 * is, on any rotation this slice has searched at all, shorter than the
 * frontier's own.
 */
function retiredLines(
  cwd: string,
  searched: string,
  locus: string[],
): ChangedPage[] {
  return deletedLines(
    cwd,
    searched,
    unionOf(commitsPast(cwd, searched), locus),
  );
}

/**
 * A delta's lines, each under the page it belongs to — the retired-claim
 * delta's deleted lines under the locus page each left, the phrase delta's
 * folded sentences under the posture page each changed in. One line per unit
 * either way ({@link ChangedPage}, `gitRange.ts`), so one block shape reads
 * both.
 *
 * **The page is half of what a line says.** The frontier this delta arms is
 * every site that may still assert the claim, and a tick draws it by
 * searching the deleted line's key phrases — but whether a line is a retired
 * claim at all, rather than a heading the same commit reworded a few lines
 * down, is decidable only against the page it left. Rendered flat, that
 * costs the tick a second diff over the locus to recover a fact this window
 * already read (`spec/harness.md`, *The frontier is read off git*).
 *
 * **Whole, whatever the delta's size, and no line budget is spent here.** A
 * cut would fall mid-page, and a prefix of one page's lines names no commit a
 * reader could advance a cursor to: there is no sha at which "the lines up to
 * here are searched" is true. So a cut retired-claim block leaves the cursor
 * where it was, the next tick is drawn past that same cursor and handed the
 * same prefix, and the tail past the cut is a claim no tick is ever shown —
 * while the closing block names the stamp's advance either way, which is the
 * phrase delta's cut shipping unannounced (`.claude/rules/engineering.md`,
 * *Loud or nothing*). The sibling that does bound a render defers whole
 * commits for the same reason, and renders its first one whatever its size
 * (`diffPrefix`, `harness/gitRange.ts`).
 *
 * Both deltas are bounded by a cursor instead: the retired-claim block by one
 * the searching tick moves, the phrase delta by what the posture pages
 * changed since the stamp — a corpus a consumer maintains by hand, not a
 * range of code commits.
 *
 * An empty delta renders `(none)`: a rotation whose locus retired nothing has
 * been searched by the tick that read this, and closes in one.
 */
function pageBlock(
  pages: readonly ChangedPage[],
  lead: (path: string) => string,
): string[] {
  if (pages.length === 0) return ["(none)"];
  return pages.flatMap((page) => [lead(page.path), ...page.lines]);
}
