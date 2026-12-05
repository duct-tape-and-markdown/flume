/**
 * Every read a plan slice's window makes of the tree: the commits past a
 * cursor with the paths each touched, the diffs inside that range, the
 * commits of that range the cursor's own line to the tip carries, the last
 * commit a cursor the tip abandoned still shares with it, the lines the range
 * deleted, the sentences it reworded on a page, and the corpus listing a
 * window with no cursor yet opens over — plus the one read no window makes,
 * a declaration's glob lists judged against the tip whole (`check.ts`) — all
 * under one pathspec dialect.
 *
 * **This module knows nothing about slices.** It is handed a working tree, a
 * revision and a list of path globs, and it answers in commits, paths and
 * patch text. Which cursor a range is drawn past, what a glob list means to a
 * consumer, and what an unreadable range does to a tick belong to the windows
 * that drive this (`cursorWindow.ts` and the three slice windows beside it).
 *
 * **Paths are judged here by the engine's `matchesAny`, never by git.** A
 * declared glob is read in exactly one dialect, and git is never handed a
 * second one to reinterpret — git's own pathspec globbing agrees with
 * `matchesAny` on the common cases and diverges on enough of the rest to be a
 * second, silent reading of the declaration.
 *
 * **Nothing here is caught.** A cursor naming no commit is a verdict
 * ({@link resolvesInTree}), and so is a history sharing no base with the tip
 * ({@link mergeBaseWithTip}); every other git failure travels out as a throw,
 * for the caller that bounds a render to name (`.claude/rules/engineering.md`,
 * *Loud or nothing*).
 */

import { literalPathspecEnv, nameOnlyPaths } from "../src/git.js";
import { matchesAny } from "../src/paths.js";

import { captureSync, exitStatusOf } from "./exec.js";
import { foldedSentences } from "./sentences.js";

/** One commit in a window's range, with the paths it touched. */
export interface RangeCommit {
  readonly sha: string;
  readonly subject: string;
  readonly paths: readonly string[];
}

/**
 * Record and field separators — control bytes a commit subject does not
 * carry in practice, so a message with a newline or a tab in it cannot be
 * read as a second commit.
 *
 * NUL is not among them: under `-z` git terminates its own `--format` output
 * with it, so the header's end is read off git's terminator ({@link
 * HEADER_END}) rather than off a byte this module chose, and only the record
 * boundary is ours to spell. A subject that did carry `\x1e` splits one
 * record into two, which costs the render a sha git cannot resolve — a throw
 * the window's own bound names, never a silently wrong window
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * Emitted by git's own `%xNN` escape rather than written into the argument,
 * matching the terminator's own encoding at the one place both are read.
 */
const RECORD_SEP = "\x1e";
const FIELD_SEP = "\x1f";
const RECORD_SEP_FMT = "%x1e";
const FIELD_SEP_FMT = "%x1f";

/**
 * The NUL `-z` puts after the `--format` output, and the newline git writes
 * between that and a commit's file listing. A commit that touched nothing
 * has the terminator and no newline after it.
 *
 * A merge's combined listing ({@link commitsPast}) arrives behind a second
 * NUL instead of that newline, so the lead below is the non-merge form alone
 * and the merge's separator is dropped where every other empty field is, by
 * {@link nameOnlyPaths}.
 */
const HEADER_END = "\0";
const LISTING_LEAD = "\n";

/**
 * Every read in this module, under one pathspec dialect.
 *
 * The paths these reads narrow by come straight from git's own
 * `--name-only` output, so a filename carrying `*`, `?`, `[` or a leading
 * `:` would otherwise be re-read as a glob or as pathspec magic and the
 * narrowed diff would quietly show the wrong files. `literalPathspecEnv`
 * (`src/git.ts`) is the engine's one spelling of that refusal, shared rather
 * than re-derived here (`.claude/rules/engineering.md`, *The fix lands at
 * the mechanism*); it replaces a local `:(top,literal)` prefix whose `top`
 * leg anchored nothing, since `cwd` is the tick's working tree root and
 * these paths are already relative to it.
 *
 * `core.quotePath=false` buys only the patch text the renders paste into the
 * prompt, and only its non-ASCII case: a `+++ b/<path>` header naming a
 * UTF-8 filename reads as the filename rather than as escaped octal. A
 * control character stays quoted there regardless. It is not what makes a
 * *listing* faithful — every path this module goes on to judge or hand back
 * to git is read `-z` and decoded by {@link nameOnlyPaths}, which is the one
 * form quoting cannot reach (`src/git.ts`).
 *
 * What the spawn itself is — how much of a diff fits on stdout, and what a
 * failing git's own text is — is the package's one sync spawn's
 * ({@link captureSync}, `harness/exec.ts`). Only the dialect is this
 * module's.
 */
function git(cwd: string, args: readonly string[]): string {
  return captureSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd,
    env: literalPathspecEnv(),
  });
}

/**
 * The status `rev-parse --verify -q` exits with when the revision it was
 * handed names no commit here — and nothing else. A directory that is not a
 * repository exits 128 saying so, a git that will not run exits at no status
 * at all: git spells the absence apart from the failure, so
 * {@link resolvesInTree} reads the distinction rather than rebuilding it
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). The engine's
 * own `isAncestor` (`src/git.ts`) keys its probe on the same shape.
 */
const NO_SUCH_COMMIT = 1;

/**
 * Whether `sha` names a commit in the tree at `cwd`.
 *
 * Absence is the verdict; every other failure travels out as a throw, for the
 * window's own bound to name (`cursorWindow.ts`). Folding the two together
 * would have a tree git could not read render as a cursor to repair, sending
 * a tick to rewrite a value that was correct
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
export function resolvesInTree(cwd: string, sha: string): boolean {
  try {
    git(cwd, ["rev-parse", "--verify", "-q", `${sha}^{commit}`]);
    return true;
  } catch (err) {
    if (exitStatusOf(err) === NO_SUCH_COMMIT) return false;
    throw err;
  }
}

/** The sha at the tree's tip. */
export const tipOf = (cwd: string): string =>
  git(cwd, ["rev-parse", "HEAD"]).trim();

/**
 * Every path directly under `dir` in the tree at `cwd`'s tip, in git's own
 * alphabet — the tip's reading of a state root's directory, for a caller
 * whose answer has to be the one a worktree cut from that tip would carry
 * (`recordFiles`, `harness/records.ts`).
 *
 * **Not recursive**, so a record directory nested inside another contributes
 * its own name and not its files — the same shape a `readdir` of the
 * checked-out directory hands back, which is what lets one filter read
 * either (`pathsUnderStateRoot`, `harness/dirListing.ts`).
 *
 * A `dir` the tip's tree does not hold lists nothing and exits zero: git
 * spells an unmatched pathspec as an empty tree listing here, so the absent
 * queue is the empty answer without a second arm, exactly as an absent
 * directory on disk is. Every other failure travels out as a throw, for the
 * window's own bound to name.
 *
 * `-z`, decoded by the engine's own {@link nameOnlyPaths}, for the reason
 * {@link commitsPast} reads its listing that way. The trailing separator is
 * what asks `ls-tree` for the directory's contents rather than for the
 * directory itself; under this module's literal dialect it is read as the
 * path it spells and never as pathspec magic.
 */
export const tipPathsUnder = (cwd: string, dir: string): string[] =>
  nameOnlyPaths(
    git(cwd, ["ls-tree", "--name-only", "-z", "HEAD", "--", `${dir}/`]),
  );

/**
 * The declared globs a reader is drawn from: the list whose paths it
 * enumerates, and the list it only narrows a diff by.
 *
 * **Both are the declaration, and only one of them is a listing.** A window
 * that lists what the `listed` globs matched may draw a second block by
 * diffing the paths some other declared list names — the sweep's retired-claim
 * delta over the spec locus, which no block of that window enumerates
 * (`retiredLines`, `sweepWindow.ts`) — and a glob of that list the tree holds
 * nothing for subtracts from the delta exactly as silently. So the two lists
 * are declared apart and resolved together: the paths come off `listed` alone,
 * and the shortfall is read over both.
 */
export interface DeclaredGlobs {
  /** The globs whose matched paths the caller enumerates. */
  readonly listed: string[];
  /** Further globs the caller narrows a diff by and lists none of. */
  readonly diffed?: string[];
}

/**
 * Every tracked path the `listed` globs name, in git's own listing order — and
 * every declared glob, listed or diffed, that named none of them.
 *
 * **The union alone cannot say which glob drew it.** A declared glob the tree
 * holds no tracked path for lists nothing, and nothing is exactly what a glob
 * whose paths no range touched also lists: the page or module the declaration
 * still carries drops out of every listing drawn from it with no line naming
 * the glob (`.claude/rules/engineering.md`, *Loud or nothing*). So the
 * attribution the filter throws away is handed back beside the union, and a
 * window drawn from this reports it rather than rendering a shortfall that
 * reads like an untouched tree.
 *
 * Every half comes off one listing, so no two of them can disagree about what
 * the tree holds, and the shortfall is read by the one judgement of a
 * declared list this module makes ({@link unmatchedIn}). Which is why the
 * diffed globs are resolved here rather than by a second read beside the
 * caller ({@link DeclaredGlobs}).
 *
 * **Reported, never refused.** A glob matching nothing is a fact about the
 * tree at this tip, not a malformed declaration: a consumer may legitimately
 * declare one over paths that are coming, and the spellings this dialect
 * cannot honour are already refused when the chain loads. The caller says so
 * in its window and carries on.
 *
 * `-z`, decoded by the engine's own {@link nameOnlyPaths}, for the reason
 * {@link commitsPast} reads its listing that way.
 */
export function filesMatching(
  cwd: string,
  globs: DeclaredGlobs,
): { paths: string[]; unmatched: string[] } {
  const tracked = nameOnlyPaths(git(cwd, ["ls-files", "-z"]));
  return {
    paths: tracked.filter((path) => matchesAny(path, globs.listed)),
    unmatched: unmatchedIn(tracked, [
      ...globs.listed,
      ...(globs.diffed ?? []),
    ]),
  };
}

/**
 * The globs of `declared` that no path in `tracked` matches — the one
 * judgement of a declared list against a listing, whether the listing is the
 * index a window was filtered from ({@link filesMatching}) or the tip a verb
 * read whole ({@link unmatchedAtTip}).
 *
 * Deduplicated, because one glob declared twice — a domain and a posture list
 * that overlap, or a locus a window both lists and diffs — is one fact about
 * the tree, named once.
 *
 * Each glob is judged by the same `matchesAny` the union beside it is
 * filtered with: one dialect for the declaration, here as everywhere in this
 * module, and never a second reading a caller spelled for itself.
 */
const unmatchedIn = (
  tracked: readonly string[],
  declared: readonly string[],
): string[] =>
  [...new Set(declared)].filter(
    (glob) => !tracked.some((path) => matchesAny(path, [glob])),
  );

/** One declared glob list, named as the declaration spells the field. */
export interface NamedGlobs {
  /** The field this list came off, for a report to name. */
  readonly field: string;
  /** The globs that field declares. */
  readonly globs: readonly string[];
}

/**
 * One declared list's globs the tip holds no tracked path for.
 *
 * Named for the reader's own sake and not exported: what the package answers
 * a caller in is the verb's own shape (`CheckedGlobList`, `check.ts`), which
 * carries the globs the field declared beside the verdict
 * (`.claude/rules/engineering.md`, *An export earns its consumer*).
 */
interface UnmatchedGlobs {
  /** The field, as {@link NamedGlobs} named it. */
  readonly field: string;
  /** Its globs that matched nothing, in the order the field declares them. */
  readonly unmatched: readonly string[];
}

/**
 * Every declared list judged against the tip's own tracked paths, one answer
 * per list in the order they were handed in.
 *
 * **One listing for all of them**, so no two answers can disagree about what
 * the tip holds, and a declaration carrying a dozen lists costs one git call
 * rather than a dozen.
 *
 * `ls-tree -r` at `HEAD` rather than the index {@link filesMatching} reads: a
 * window is drawn inside a tick's own worktree, where the two agree, while
 * this answers an operator standing in a checkout they may have edited —
 * where a glob the tip holds nothing for and a glob a staged file has just
 * started matching are different facts, and the committed one is the fact a
 * declaration is read against. A tip is required, never worked around: a
 * repository standing at no commit is the caller's to refuse, since every
 * glob matching nothing there is a fact about the history and not about the
 * declaration (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * `-z`, decoded by the engine's own {@link nameOnlyPaths}, for the reason
 * {@link commitsPast} reads its listing that way. No pathspec: the whole tree
 * is wanted and the filtering is this module's, so git is handed nothing to
 * reinterpret.
 */
export function unmatchedAtTip(
  cwd: string,
  lists: readonly NamedGlobs[],
): UnmatchedGlobs[] {
  const tracked = nameOnlyPaths(
    git(cwd, ["ls-tree", "-r", "--name-only", "-z", "HEAD"]),
  );
  return lists.map((list) => ({
    field: list.field,
    unmatched: unmatchedIn(tracked, list.globs),
  }));
}

/**
 * Every commit past `cursor`, oldest first, each with the paths it touched.
 *
 * One scan serves both readers: the liveness predicates ask whether any of
 * these paths matches their globs, and the renders ask which ones and for
 * their diffs.
 *
 * The listing is `-z`, decoded by the engine's own {@link nameOnlyPaths}:
 * the default form quotes and octal-escapes a path carrying a control
 * character or a non-ASCII byte, and line-splits one carrying a newline, so
 * every path this scan judges would be a name git never committed. Exactly
 * one leading newline is dropped ahead of the fields — git writes it between
 * the header's terminator and the listing, and a path that itself begins
 * with a newline arrives behind that separator, not in place of it.
 *
 * **A merge is listed by what its own tree resolved.** git's default merge
 * listing is empty, so a path a merge changed in neither parent — a conflict
 * resolution, or any edit made in the merge itself — would be in no
 * frontier, arm no rotation and appear in no window (`spec/harness.md`, *The
 * frontier is read off git*). `--cc` is git stating which paths a merge's tree
 * differs from *every* parent on, so the merge's own contribution is read
 * rather than reconstructed from a walk of its parents
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*); a merge that
 * resolved nothing lists nothing and costs the scan nothing. It is also the
 * listing {@link diffOf}'s `git show` already narrows a merge by, so what a
 * window names and what it diffs are one reading.
 */
export function commitsPast(cwd: string, cursor: string): RangeCommit[] {
  const raw = git(cwd, [
    "log",
    "--reverse",
    `--format=${RECORD_SEP_FMT}%H${FIELD_SEP_FMT}%s`,
    "--cc",
    "--name-only",
    "-z",
    `${cursor}..HEAD`,
  ]);
  return raw
    .split(RECORD_SEP)
    .slice(1)
    .map((block) => {
      const end = block.indexOf(HEADER_END);
      const header = end === -1 ? block : block.slice(0, end);
      const listing = end === -1 ? "" : block.slice(end + HEADER_END.length);
      const [sha = "", subject = ""] = header.split(FIELD_SEP);
      return {
        sha,
        subject,
        paths: nameOnlyPaths(
          listing.startsWith(LISTING_LEAD)
            ? listing.slice(LISTING_LEAD.length)
            : listing,
        ),
      };
    });
}

/** Whether a commit touched anything the window's globs name. */
export const touches = (commit: RangeCommit, globs: string[]): boolean =>
  commit.paths.some((path) => matchesAny(path, globs));

/**
 * A liveness question asked of the commits past `cursor`: the scan is taken
 * here and `answer` decides what the range arms.
 *
 * **Fails open, deliberately.** A window that cannot be read — a cursor that
 * names no commit, a git that will not run — reports the slice live, and the
 * render it wakes then refuses by name for either (`cursorWindow.ts`). The
 * inverse would be worse in the one way that matters: a closed window over an
 * unreadable range is silence, and the next cursor advance would step over
 * commits nobody read (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * `answer` runs **inside** that bound, so a question that reads the tree
 * again — a per-page diff, a second log — fails open on the same terms as the
 * scan it was asked over, rather than throwing out of the wake set beside a
 * sibling leg that was bounded (`.claude/rules/engineering.md`, *The fix
 * lands at the mechanism*).
 *
 * **A dead glob closes the question, and the silence is deliberate.** A
 * declared glob the tree holds no tracked path for arms nothing asked here:
 * no commit's paths can match it, so a slice whose every glob is dead answers
 * `false` on every range forever. Waking it instead would spend a tick with
 * nothing to route, which *The phases* refuses (`spec/harness.md`). What the
 * silence costs is a report, not a wake: a slice that does wake names the
 * glob in its own window (`unmatchedGlobBlock`, `sliceWindow.ts`), and the
 * one that never does is `flume-harness check`'s to report (`check.ts`).
 */
export function answeredPast(
  cwd: string,
  cursor: string,
  answer: (commits: readonly RangeCommit[]) => boolean,
): boolean {
  try {
    return answer(commitsPast(cwd, cursor));
  } catch {
    return true;
  }
}

/** Whether any commit past `cursor` touched the window's globs. */
export const touchedPast = (
  cwd: string,
  cursor: string,
  globs: string[],
): boolean =>
  answeredPast(cwd, cursor, (commits) =>
    commits.some((commit) => touches(commit, globs)),
  );

/** One commit's diff, narrowed to the paths in it the window's globs match. */
function diffOf(cwd: string, commit: RangeCommit, globs: string[]): string {
  const paths = commit.paths.filter((path) => matchesAny(path, globs));
  return git(cwd, ["show", "--stat", "-p", commit.sha, "--", ...paths]);
}

/**
 * The commits on `cursor`'s own line to the tip, in topological order with
 * each parent ahead of its children: every commit the tip reaches that
 * descends from `cursor`, and so exactly the shas a cursor standing at
 * `cursor` may step forward to — a descendant of the value the tick read and
 * an ancestor of the commit it lands (`spec/harness.md`, *The gates the
 * discipline needs*).
 *
 * **git states the line; nothing here reconstructs it.** `--ancestry-path` is
 * git's own answer to which commits of a range lie on a path from the
 * excluded end to the included one, so a commit a merge brought in from a
 * branch that forked behind the cursor is absent from this list rather than
 * walked out of it here (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*). The line is not a chain in general — two branches that forked
 * past the cursor and merged separately both lie on it — which is why
 * {@link foldedOntoLine} pairs by reachability rather than by position.
 *
 * Empty exactly where the tip reaches nothing descending from the cursor: a
 * cursor on a line the tip abandoned, past which no sha is a step forward at
 * all.
 */
function cursorLine(cwd: string, cursor: string): string[] {
  return git(cwd, [
    "rev-list",
    "--ancestry-path",
    "--topo-order",
    "--reverse",
    `${cursor}..HEAD`,
  ])
    .split("\n")
    .filter((sha) => sha.length > 0);
}

/**
 * The sha a cursor standing at `cursor` may step forward to across a whole
 * window — the far end of its own line — or `undefined` where there is no
 * such sha at all.
 *
 * For the window that renders its range whole and names one advance for it.
 * The budgeted sibling cuts the same line at a stop its prefix reached
 * ({@link diffPrefix}); this is that line's last stop, which is the tip.
 *
 * **The cursor itself is the answer where the tip is already it.** A quiet
 * tree has no commit past the cursor and one legal stamp — the value standing
 * — so the empty line is read apart from the abandoned one rather than folded
 * into it: `cursor..HEAD` is empty both when the tip is the cursor and when
 * the tip never reached it, and the second is no advance while the first is a
 * cursor that needs none.
 *
 * `undefined` is therefore exactly the cursor the tip's own history has
 * abandoned, and a cursor the tip does not even reach. Every sha a window
 * past such a cursor could name is one the gate over every declared cursor
 * reverts the tick for stamping (`spec/harness.md`, *The gates the discipline
 * needs*), so the window names none and refuses instead — whose refusal that
 * is belongs to the window, never to this read (`cursorWindow.ts`).
 */
export function lineTip(cwd: string, cursor: string): string | undefined {
  const stop = cursorLine(cwd, cursor).at(-1);
  if (stop !== undefined) return stop;
  return tipOf(cwd) === cursor ? cursor : undefined;
}

/**
 * The status `merge-base` exits with when the two revisions it was handed
 * share no commit at all — and nothing else. A revision it cannot resolve
 * exits 128 saying so, exactly as {@link NO_SUCH_COMMIT} is read apart from
 * the failures beside it: git spells "no base" apart from "no such tree", so
 * the reader below answers the first and throws the second
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 */
const NO_MERGE_BASE = 1;

/**
 * The last commit `cursor` and this tree's tip both hold, or `undefined`
 * where the two histories share none.
 *
 * For the window whose cursor the tip's own history has abandoned
 * ({@link lineTip} answering `undefined`): every commit past this sha is one
 * the cursor never covered, so it is the newest value a repair may take and
 * the sha that refusal names (`spec/harness.md`, *The gates the discipline
 * needs*). Read here rather than at the refusal, so the one git dialect this
 * module declares answers it along with every other read a window makes.
 *
 * **Absence is the verdict and the failure is not**, as the readers above
 * answer it: two unrelated roots admit no repair at all, and that is a
 * sentence the window says rather than a throw it dies of, while a tree git
 * will not read travels out for the window's own bound to name
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
export function mergeBaseWithTip(
  cwd: string,
  cursor: string,
): string | undefined {
  try {
    return git(cwd, ["merge-base", cursor, "HEAD"]).trim();
  } catch (err) {
    if (exitStatusOf(err) === NO_MERGE_BASE) return undefined;
    throw err;
  }
}

/**
 * Every commit in `cursor..HEAD` under the parents git states for it — the
 * range's own graph, read in one call so the reachability below costs no
 * spawn per commit.
 *
 * A parent outside the range is printed by git all the same and absent as a
 * key here, which is what bounds the walk: the cursor and everything behind
 * it is not this range's to carry.
 */
function rangeParents(
  cwd: string,
  cursor: string,
): Map<string, readonly string[]> {
  const parents = new Map<string, readonly string[]>();
  for (const line of git(cwd, [
    "rev-list",
    "--parents",
    `${cursor}..HEAD`,
  ]).split("\n")) {
    const [sha = "", ...above] = line.split(" ");
    if (sha.length === 0) continue;
    parents.set(sha, above);
  }
  return parents;
}

/**
 * Each commit on the cursor's line, in that line's own order, with the
 * commits of `commits` it is the first on the line to carry — a stop, and the
 * work a cursor stamped there would have stepped over.
 *
 * **A commit off the line folds onto the one that carries it.** A locus
 * commit a merge brought in from a branch that forked behind the cursor is no
 * step forward itself: a cursor stamped at it is neither a descendant of the
 * value the tick read nor on any path to the tip, and the gate over every
 * declared cursor refuses it (`spec/harness.md`, *The gates the discipline
 * needs*). The merge that brought it in is on the line and reaches it, so it
 * is the sha that names that work done.
 *
 * **Carried once, by the first stop that reaches it.** One walk over the
 * range's own graph per stop, sharing the set of commits already carried:
 * reaching one prunes its ancestors too, since an earlier stop that carried
 * it carried everything behind it. So the stops partition the range, and that
 * is what makes a prefix of them safe to stamp — a commit in a later stop's
 * group is reachable from no earlier stop, or it would have been carried
 * there, so a cursor at an earlier stop has stepped over nothing in it
 * ({@link diffPrefix}). Position would not do: the line is a DAG, and a
 * commit can sit behind a stop that is listed after the one it folds to.
 *
 * The groups read in `commits`' own order, so a stop that carries several
 * renders them oldest-first as the range listed them rather than in the
 * order a graph walk happened to reach them.
 */
function foldedOntoLine(
  cwd: string,
  cursor: string,
  commits: readonly RangeCommit[],
): { stop: string; group: RangeCommit[] }[] {
  const line = cursorLine(cwd, cursor);
  if (line.length === 0) return [];
  const parents = rangeParents(cwd, cursor);
  const carried = new Set<string>();
  return line.map((stop) => {
    const reached = new Set<string>();
    const walk: string[] = [stop];
    for (let sha = walk.pop(); sha !== undefined; sha = walk.pop()) {
      const above = parents.get(sha);
      if (above === undefined || carried.has(sha)) continue;
      carried.add(sha);
      reached.add(sha);
      walk.push(...above);
    }
    return {
      stop,
      group: commits.filter((commit) => reached.has(commit.sha)),
    };
  });
}

/**
 * The oldest-first prefix of `commits` whose diffs fit `budget` lines, the
 * sha the cursor may advance to, and the commits deferred past it.
 *
 * **The window is rendered whole, or an oldest-first prefix of it.** A
 * truncated preview is the shape this replaces: too big to be a pointer, too
 * small to be the material. The first group therefore renders whatever its
 * size — a diff larger than the whole budget would otherwise defer itself
 * forever, and a window that can never advance is a loop, not a bound.
 *
 * **The cut falls at a stop on the cursor's line, never between the commits
 * one stop carries.** The advance is a sha a cursor may stand at
 * ({@link foldedOntoLine}), so the unit the budget defers is the group a stop
 * carries rather than the single commit: deferring half of one would leave
 * the rendered half behind an advance that is also the deferred half's, which
 * is the cursor stepping over work nobody read. A linear range gives every
 * stop one commit, which is the per-commit cut unchanged.
 *
 * `advance` is the last stop whose group was rendered — never one whose group
 * was empty, so the sha named is one a locus commit this tick read is
 * reachable from and the cursor moves exactly through the work that was done
 * (`harness/prompts.ts`). It is `undefined` only where the cursor is on no
 * line the tip reaches, which is no advance at all and the window's to refuse
 * (`deriveWindow.ts`).
 */
export function diffPrefix(
  cwd: string,
  cursor: string,
  commits: readonly RangeCommit[],
  globs: string[],
  budget: number,
): {
  rendered: string[];
  deferred: RangeCommit[];
  count: number;
  advance: string | undefined;
} {
  const rendered: string[] = [];
  const deferred: RangeCommit[] = [];
  let used = 0;
  let count = 0;
  let advance: string | undefined;
  let stopped = false;

  for (const { stop, group } of foldedOntoLine(cwd, cursor, commits)) {
    if (stopped) {
      deferred.push(...group);
      continue;
    }
    const diffs = group.map((commit) => diffOf(cwd, commit, globs).trimEnd());
    const height = diffs.reduce((n, diff) => n + diff.split("\n").length, 0);
    if (count > 0 && used + height > budget) {
      stopped = true;
      deferred.push(...group);
      continue;
    }
    for (const diff of diffs) rendered.push(diff, "");
    used += height;
    count += group.length;
    if (group.length > 0) advance = stop;
  }
  return { rendered, deferred, count, advance };
}

/**
 * The byte {@link changedLines} asks git to mark a deleted line with.
 *
 * git's default `-` is the same byte it spells `--- a/<path>` file headers
 * with, so telling the two apart means guessing at a prefix — and the guess
 * is wrong for the line git renders as `--- x`, which is a deletion whose
 * own text began with `--`. `--output-indicator-old` is git saying which
 * lines are deletions outright, so nothing here reconstructs it
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * `<` is any byte no other line of a diff begins with: the option renames
 * the deletion indicator alone, leaving `---`, `+++`, `diff --git`, `index`,
 * `@@` and `\` to the headers and ` ` to context. The filter is then git's
 * own answer, whatever a deleted line's text is.
 *
 * The option landed in git 2.22, under the floor the engine already declares
 * for the gits it runs (`WORKTREE_LIST_Z_FLOOR`, `src/git.ts`).
 */
const DELETED_MARK = "<";

/**
 * The mark the same diffs are asked to spell an added line with, for the
 * same reason: git's default `+` is the byte `+++ b/<path>` opens with.
 */
const ADDED_MARK = ">";

/**
 * What one path changed across a range, under that path, each line back under
 * the `+` or `-` a diff conventionally spells it with. A reader that reports
 * one side alone reports this shape carrying that side's lines
 * ({@link deletedLines}) — the half is a filter over the lines, never a
 * second shape for the same two fields.
 *
 * One line per unit changed, whichever unit the reader compared: a line of
 * the diff ({@link changedLines}) or a whitespace-folded sentence
 * ({@link changedSentences}), which is one line by construction. So a
 * consumer renders a page's block the same way for any of them
 * (`pageBlock`, `harness/sweepWindow.ts`).
 */
export interface ChangedPage {
  readonly path: string;
  readonly lines: readonly string[];
}

/**
 * The marks a reader is handed back — the `+` and `-` a diff conventionally
 * spells an added and a deleted line with, each one byte, which is what lets
 * {@link textOf} cut either without asking which it cut. The marks git was
 * asked for are above; these are the ones every caller reads.
 */
const ADDED_SIDE = "+";
const DELETED_SIDE = "-";

/** A changed line's own text, with its one-byte side mark cut off. */
const textOf = (line: string): string => line.slice(1);

/**
 * The lines `cursor..HEAD` changed in `paths`, grouped under the path each
 * belongs to and each back under the `+` or `-` a diff conventionally spells
 * it with — the marks above are how git was asked, not what a reader is
 * handed. A path the range changed nothing in is absent rather than empty,
 * and so is one whose every changed line was a move the set cancelled.
 *
 * Read off one diff per path rather than one over all of them: the page a
 * line belongs to is then the path this module was handed, already decoded
 * from a `-z` listing, and never one read back out of a `--- a/<path>` header
 * — which arrives under a configurable prefix and is octal-quoted for exactly
 * the names {@link nameOnlyPaths} exists to carry, so reconstructing it
 * would be a second reading of a name git already stated
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * Each diff spans the whole range rather than a walk of its commits: a line
 * added and then deleted inside the window was never a claim the tree
 * carries, and a per-commit walk would report it.
 *
 * **And `paths` is one corpus, not a list of unrelated reads.** A line one
 * path lost and another gained word for word moved, so neither path changed
 * it and neither reports it ({@link cancelMoves}). The diff cancels that
 * shape across time already — the clause above — and the caller is the only
 * thing that knows which paths are one corpus, which is what handing them
 * together says.
 *
 * The line is the unit the retired-claim delta is read in, and this module's
 * own: a claim a tick hunts the tree for is a line of a spec page as that
 * page states it ({@link deletedLines}). A phrase is compared as a sentence
 * instead ({@link changedSentences}).
 */
function changedLines(
  cwd: string,
  cursor: string,
  paths: readonly string[],
): ChangedPage[] {
  return cancelMoves(
    paths.map((path) => ({ path, lines: pageDiff(cwd, cursor, path) })),
  );
}

/** One path's changed lines across the range, in the diff's own order. */
function pageDiff(cwd: string, cursor: string, path: string): string[] {
  return git(cwd, [
    "diff",
    "-U0",
    `--output-indicator-old=${DELETED_MARK}`,
    `--output-indicator-new=${ADDED_MARK}`,
    `${cursor}..HEAD`,
    "--",
    path,
  ])
    .split("\n")
    .flatMap((line) =>
      line.startsWith(DELETED_MARK)
        ? [`${DELETED_SIDE}${line.slice(DELETED_MARK.length)}`]
        : line.startsWith(ADDED_MARK)
          ? [`${ADDED_SIDE}${line.slice(ADDED_MARK.length)}`]
          : [],
    );
}

/**
 * The sentences `cursor..HEAD` reworded in `paths`, grouped under the path
 * each belongs to and marked the same way {@link changedLines} marks a line,
 * with the moves inside the set cancelled the same way too. A path whose
 * sentences the range left alone is absent rather than empty.
 *
 * **The unit is the phrase, not the layout.** A page is read whole at each
 * revision and cut into whitespace-folded sentences
 * ({@link foldedSentences}, `harness/sentences.ts`), so a re-render that only
 * reflowed it changes nothing here, and a sentence whose words changed is a
 * deletion and an addition (`spec/harness.md`, *The frontier is read off
 * git*). A diff cannot answer this: it reports the lines a reflow moved, and
 * the sentence a reflow split spans lines on one side and not the other.
 *
 * **Each page's own delta first, the set's moves second.** The pairing across
 * pages is {@link cancelMoves} — the one mechanism, generalized over the unit
 * rather than copied beside it (`.claude/rules/engineering.md`, *The fix
 * lands at the mechanism*) — and it is handed what each page itself changed,
 * never every sentence each page carries. Over whole pages a sentence one
 * page lost would pair against the copy a second page holds *unchanged*, and
 * the deletion would be reported against the page that never touched it.
 *
 * An empty `paths` runs no read at all: the two listings below cost a tree
 * apiece, and a range that touched no declared page has nothing to spend
 * them on.
 */
export function changedSentences(
  cwd: string,
  cursor: string,
  paths: readonly string[],
): ChangedPage[] {
  if (paths.length === 0) return [];
  const before = pathsAt(cwd, cursor);
  const after = pathsAt(cwd, "HEAD");
  return cancelMoves(
    paths.map((path) => ({
      path,
      lines: sentenceDelta(
        pageSentences(cwd, cursor, path, before),
        pageSentences(cwd, "HEAD", path, after),
      ),
    })),
  );
}

/**
 * Every path the tree at `rev` holds.
 *
 * What the caller asks it is whether a page exists at a revision: a page the
 * range added is absent at the cursor and one it deleted is absent at the
 * tip, and either is a page of no sentences rather than a read to fail on.
 * Answered off the revision's own listing, so the absence is git's own
 * statement rather than a failure this module would have to tell apart from
 * a tree git could not read (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*).
 *
 * **Listed whole and judged here, never narrowed by a pathspec.** The paths
 * a delta is drawn over come from the caller, and handing them to git is a
 * second reading of a declaration this module reads once — the reason
 * {@link filesMatching} lists the index whole and filters in process. One
 * listing per revision is also one spawn per revision, whatever the corpus.
 *
 * `-r` because a page lives under a tree and the default listing stops at
 * the top level; `-z`, decoded by the engine's own {@link nameOnlyPaths},
 * for the reason {@link commitsPast} reads its listing that way.
 */
const pathsAt = (cwd: string, rev: string): ReadonlySet<string> =>
  new Set(nameOnlyPaths(git(cwd, ["ls-tree", "-r", "--name-only", "-z", rev])));

/**
 * One page's sentences at `rev` — none at all for a revision whose tree
 * `present` says has no such page, which is the same answer an empty page
 * gives and the same one the delta wants from either.
 *
 * `rev:path` is an object name rather than a pathspec, so the path is taken
 * literally there whatever glob bytes it carries, and the content is the blob
 * as it was committed.
 */
const pageSentences = (
  cwd: string,
  rev: string,
  path: string,
  present: ReadonlySet<string>,
): string[] =>
  present.has(path)
    ? foldedSentences(git(cwd, ["show", `${rev}:${path}`]))
    : [];

/**
 * One page's own sentence delta: what it no longer states, then what it now
 * does, each marked the side a diff spells it with.
 *
 * **Compared as a multiset, not as a sequence.** A sentence a page carries at
 * both revisions is unchanged wherever it sits, so moving a paragraph inside
 * one page changes no phrase on it, exactly as moving one between two pages
 * changes none across the set. Two copies at one revision against one at the
 * other leaves one standing, for the reason {@link cancelMoves} pairs that
 * way.
 *
 * Deletions lead, in the order the page stated them, and additions follow in
 * the order it states them now: a reader sees the phrase that was and the
 * phrase that is, and the same range renders the same block every tick.
 */
const sentenceDelta = (
  before: readonly string[],
  after: readonly string[],
): string[] => [
  ...surplusOf(before, after).map((text) => `${DELETED_SIDE}${text}`),
  ...surplusOf(after, before).map((text) => `${ADDED_SIDE}${text}`),
];

/**
 * The copies of each text in `these` that `those` has no copy of, in
 * `these`'s own order — the multiset difference.
 */
const surplusOf = (
  these: readonly string[],
  those: readonly string[],
): string[] => {
  const owed = countOf(those);
  return these.filter((text) => !takeOwed(owed, text));
};

/**
 * The set's pages with the moves inside it dropped: for each text, as many
 * deletions and additions as pair off across the whole set are gone, and a
 * page left with nothing at all is gone with them.
 *
 * **A move is not a change, and one page's own delta cannot see one.** Each
 * page is read against itself — one diff per path, or one page's sentences at
 * each revision — so a line or a sentence lifted word for word out of one
 * page and dropped into another is a deletion there and an addition here;
 * read page by page, every site standing on it files as a violation of a
 * phrase the set never changed, when a rewording that changes nothing a
 * phrase requires changes no phrase (`spec/harness.md`, *The sweep
 * procedure*). A page the range deleted outright is on the deleting side like
 * any other, since the caller's set is drawn from a listing that names it.
 *
 * **Paired by multiset, never by position.** Two copies deleted against one
 * added leaves one deletion standing — the set did lose a copy, and which of
 * the two is not a fact any diff states. A text that changed as it moved
 * pairs with nothing and reports on both pages, which is the point: the
 * reword is the phrase change.
 *
 * Rename detection is the alternative this rejects. `git diff -M` pairs whole
 * files, so a page split in two reports as changed throughout, a page the
 * range also edited pairs at the similarity index's discretion, and a line
 * moved between two pages that both persist is no rename at all.
 */
function cancelMoves(pages: readonly ChangedPage[]): ChangedPage[] {
  const paired = pairedMoves(pages);
  const owed = { added: new Map(paired), deleted: new Map(paired) };
  const kept: ChangedPage[] = [];
  for (const page of pages) {
    const lines = page.lines.filter((line) => {
      const side = line.startsWith(ADDED_SIDE) ? owed.added : owed.deleted;
      return !takeOwed(side, textOf(line));
    });
    if (lines.length > 0) kept.push({ path: page.path, lines });
  }
  return kept;
}

/**
 * Whether `owed` still owes a copy of `text`, taking that copy where it does.
 *
 * The one place a pairing is spent, for both readers that spend one: the
 * moves one set cancels across its pages, and the sentences one page carries
 * at both revisions. Two counters decremented by two copies of the same four
 * lines is the shape this replaces (`.claude/rules/engineering.md`, *The fix
 * lands at the mechanism*).
 */
function takeOwed(owed: Map<string, number>, text: string): boolean {
  const left = owed.get(text) ?? 0;
  if (left === 0) return false;
  owed.set(text, left - 1);
  return true;
}

/**
 * How many copies of each text the set moved: the smaller of the copies it
 * deleted and the copies it added, counted across every page, and absent for
 * a text either side never carried.
 */
function pairedMoves(pages: readonly ChangedPage[]): Map<string, number> {
  const added = countOf(sideTexts(pages, ADDED_SIDE));
  const deleted = countOf(sideTexts(pages, DELETED_SIDE));
  const paired = new Map<string, number>();
  for (const [text, gained] of added) {
    const lost = deleted.get(text) ?? 0;
    if (lost > 0) paired.set(text, Math.min(gained, lost));
  }
  return paired;
}

/** Every text on one side of the set, each with its side mark cut off. */
const sideTexts = (pages: readonly ChangedPage[], side: string): string[] =>
  pages.flatMap((page) =>
    page.lines.filter((line) => line.startsWith(side)).map(textOf),
  );

/** How many copies of each text `texts` carries. */
function countOf(texts: readonly string[]): Map<string, number> {
  const counted = new Map<string, number>();
  for (const text of texts) counted.set(text, (counted.get(text) ?? 0) + 1);
  return counted;
}

/**
 * The lines `cursor..HEAD` deleted from `paths` — {@link changedLines}' `-`
 * half, so the two never read one diff two ways and the moves that set
 * cancels stay cancelled here: pinned by `tests/harnessWindows.test.ts`'s
 * "a line moved verbatim between two locus pages renders in the
 * retired-claim delta on neither page".
 */
export function deletedLines(
  cwd: string,
  cursor: string,
  paths: readonly string[],
): ChangedPage[] {
  return changedLines(cwd, cursor, paths).flatMap((page) => {
    const lines = page.lines.filter((line) => line.startsWith(DELETED_SIDE));
    return lines.length > 0 ? [{ path: page.path, lines }] : [];
  });
}
