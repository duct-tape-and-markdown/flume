/**
 * The sweep slice's window (`spec/harness.md`, *The phases*): the declared
 * sweep-domain paths the commits past `sweptThrough` touched, the posture
 * pages among them with the domain a touched page arms, and the lines the
 * spec locus no longer states — the retired-claim delta.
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
 * never handed a second one to reinterpret (`gitRange.ts`).
 *
 * **One derivation, two readers.** The wake set asks whether the frontier moved
 * past the cursor; the prompt asks what moved and what the window retired.
 * Both come off the same scan (`.claude/rules/engineering.md`, *Derived state
 * is computed, never restated beside its source*).
 *
 * The three states a cursor itself can be in are `cursorWindow.ts`'s, shared
 * with the derive.
 */

import { matchesAny } from "../src/paths.js";

import { cursorWindow, unresolvedCursorRefusal } from "./cursorWindow.js";
import type { Declaration } from "./declaration.js";
import {
  changedLines,
  commitsPast,
  deletedLines,
  filesMatching,
  resolvesInTree,
  touchedPast,
  touches,
  type ChangedPage,
  type DeletedPage,
  type RangeCommit,
} from "./gitRange.js";
import { planStatePath } from "./layout.js";
import { readPlanState, readPlanStateBounded } from "./planState.js";
import {
  SLICE_DATA_KEYS,
  budgetOf,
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
  const frontier = [...domain, ...posturePages];
  return {
    name: "plan-sweep",
    live: (inputs) => {
      if (!queueResolved(inputs)) return false;
      const state = readPlanStateBounded(inputs.flumeDir, "plan-sweep");
      if (state.failure !== undefined) return true;
      if (state.read === undefined) return true;
      if (state.read.rotation.kind === "open") return true;
      return touchedPast(options.repoRoot, state.read.sweptThrough, frontier);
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
 * a fact this render already holds — the last commit of the range it just
 * scanned, or the cursor itself when the range is empty. Naming it here is
 * what lets the closing tick stamp exactly the tip its frontier covered
 * rather than resolving a HEAD that moved while it read (`spec/harness.md`,
 * *The rotation closes when the frontier empties*). It is the sibling of the
 * `may advance to` line the derive window ends on, and costs no second git
 * call.
 *
 * **The same sha is the retired-claim cursor's advance, and it is named only
 * where the delta rendered whole.** A tick that searched every line the block
 * carried has searched the locus through this tip; a tick handed a prefix has
 * not, and no sha states where that prefix ended ({@link pageBlock}).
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
  const budget = budgetOf(options);
  const frontier = [...domain, ...posturePages];

  return cursorWindow("sweptThrough", frontier, ctx, (cursor, all) => {
    const read = retiredCursor(ctx, cursor);
    if ("refusal" in read) return read.refusal;
    const searched = read.searched;

    const touching = all.filter((commit) => touches(commit, frontier));

    const lines = frontierListing(
      ctx.cwd,
      cursor,
      touching,
      domain,
      posturePages,
    );

    const pages = unionOf(touching, posturePages);
    if (pages.length > 0) {
      lines.push(
        "",
        `=== the phrases the posture pages changed since ${cursor} ` +
          `(phrase delta): a violation of a changed phrase files as an ` +
          `entry at first noting, whatever its shape ===`,
        ...pageBlock(changedLines(ctx.cwd, cursor, pages), budget, {
          lead: (path) => `=== changed in ${path} ===`,
          rest: "changed line(s)",
        }).lines,
      );
    }

    lines.push(
      "",
      `=== lines the spec locus no longer states since ${searched} ` +
        `(retired-claim delta) ===`,
    );
    const retired = pageBlock(
      retiredLines(ctx.cwd, searched, locus),
      budget,
      { lead: (path) => `=== deleted from ${path} ===`, rest: "deleted line(s)" },
    );
    lines.push(...retired.lines);

    const tip = all.at(-1)?.sha ?? cursor;
    lines.push("");
    if (retired.whole) {
      lines.push(
        `=== the whole retired-claim delta above rendered; the tick that ` +
          `searched it advances \`retiredThrough\` to ${tip} ===`,
      );
    }
    lines.push(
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
 */
function retiredCursor(
  ctx: WindowContext,
  cursor: string,
): { searched: string } | { refusal: string } {
  const retired = readPlanState(ctx.flumeDir, "plan-sweep")?.retiredThrough;
  if (retired === undefined) return { searched: cursor };
  if (resolvesInTree(ctx.cwd, retired)) return { searched: retired };
  return {
    refusal: unresolvedCursorRefusal(
      "retiredThrough",
      retired,
      planStatePath(ctx.flumeDir, "plan-sweep"),
    ),
  };
}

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
 * domain paths the range touched, whether the range touched a posture page at
 * all, and — where it did — the domain modules that page armed.
 *
 * The pages are called out on their own because a touched page is not one
 * more frontier path — it is a phrase delta, and a phrase delta puts *every*
 * domain module in the frontier however few paths the listing above it
 * carries. Folding the pages into the path union would render that as a
 * one-line addition to a list, which is the opposite of what it means.
 *
 * **And a frontier that sentence names is enumerated, not left to the tick.**
 * A window whose widest arm is a sentence about "every module" hands the tick
 * a set it has to rebuild — by re-reading the declaration the window was
 * handed, or by walking the tree the window already has a working copy of, and
 * a tick that walks it differently sweeps a domain nobody declared
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*). Drawn through {@link filesMatching}, which is the
 * listing the bootstrap window already opens its whole-corpus frontier with
 * (`bootstrap`, `cursorWindow.ts`): one reading of the declared domain, in
 * git's own alphabet, for both windows whose frontier is all of it.
 *
 * **The listing rides the pages and nothing else.** A range that touched no
 * page arms no whole-domain frontier, so it renders no such block at all —
 * an empty one would read as a phrase delta that armed nothing, and a
 * populated one as a frontier the range never drew.
 *
 * It costs one line per tracked module and no diff, so it is outside the
 * budget the deleted lines below are cut to — the bootstrap listing is
 * unbudgeted for the same reason.
 */
function frontierListing(
  cwd: string,
  cursor: string,
  touching: readonly RangeCommit[],
  domain: string[],
  posturePages: string[],
): string[] {
  const paths = unionOf(touching, domain);
  const pages = unionOf(touching, posturePages);
  return [
    `=== ${paths.length} sweep-domain path(s) touched since ${cursor}, by ` +
      `${touching.length} commit(s) ===`,
    ...(paths.length === 0 ? ["(none)"] : paths),
    "",
    `=== ${pages.length} posture page(s) touched in the same range; a ` +
      `touched page is a phrase delta, which puts every sweep-domain module ` +
      `in the frontier ===`,
    ...(pages.length === 0 ? ["(none)"] : pages),
    ...(pages.length === 0 ? [] : armedDomain(cwd, domain)),
  ];
}

/**
 * The whole declared domain, as the frontier a phrase delta arms: every
 * tracked file the domain globs name, read off the tree the window is drawn
 * in.
 */
function armedDomain(cwd: string, domain: string[]): string[] {
  const modules = filesMatching(cwd, domain);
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
 * block reports whole over claims nothing searched — which advances this
 * cursor across them (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * The second scan is what that costs: one `git log` past a cursor whose range
 * is, on any rotation this slice has searched at all, shorter than the
 * frontier's own.
 */
function retiredLines(
  cwd: string,
  searched: string,
  locus: string[],
): DeletedPage[] {
  return deletedLines(
    cwd,
    searched,
    unionOf(commitsPast(cwd, searched), locus),
  );
}

/**
 * A delta's lines, each under the page it belongs to — the retired-claim
 * delta's under the locus page each left, the phrase delta's under the
 * posture page each changed in.
 *
 * **The page is half of what a line says.** The frontier this delta arms is
 * every site that may still assert the claim, and a tick draws it by
 * searching the deleted line's key phrases — but whether a line is a retired
 * claim at all, rather than a heading the same commit reworded a few lines
 * down, is decidable only against the page it left. Rendered flat, that
 * costs the tick a second diff over the locus to recover a fact this window
 * already read (`spec/harness.md`, *The frontier is read off git*).
 *
 * The budget is spent on the delta's lines, never on the page leads that carry
 * them: a page whose lines do not all fit renders the prefix that does, and
 * the count below names every line no page here shows — so a rotation wide
 * enough to truncate still reports its own size honestly.
 *
 * **Whole is the block's own answer, and it is all-or-nothing.** The cut
 * falls mid-page, so a truncated block is a prefix of one page's lines and
 * names no commit the reader could advance a cursor to: there is no sha at
 * which "the lines up to here are searched" is true. The advance the render
 * names therefore rides this flag and nothing else — a tick handed a prefix
 * searches it and leaves the cursor where it was, which costs a re-render and
 * loses nothing (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * An empty delta is whole: a rotation whose locus retired nothing has been
 * searched by the tick that read this, and closes in one.
 */
function pageBlock(
  pages: readonly (DeletedPage | ChangedPage)[],
  budget: number,
  label: { lead: (path: string) => string; rest: string },
): { lines: string[]; whole: boolean } {
  if (pages.length === 0) return { lines: ["(none)"], whole: true };

  const total = pages.reduce((n, page) => n + page.lines.length, 0);
  const lines: string[] = [];
  let used = 0;
  for (const page of pages) {
    if (used >= budget) break;
    const shown = page.lines.slice(0, budget - used);
    lines.push(label.lead(page.path), ...shown);
    used += shown.length;
  }
  if (total > used) {
    lines.push(
      `=== ${total - used} further ${label.rest} beyond this tick's ` +
        `budget; narrow the range by closing this rotation ===`,
    );
  }
  return { lines, whole: total === used };
}
