/**
 * The pending ledger's I/O: the queue directory's listing, every way a tick
 * reads the entry files under it, when each of those files was filed, the
 * queue a gate's own commit holds, the
 * chain-less read a CLI verb counts through, the relocation check those reads
 * turn on, the fence verdict that decides whose read may survive a parse
 * failure, and the one rewrite that retires what a wave shipped.
 *
 * Calls that share one fact each — where the ledger lives, which
 * alphabet it is read out of, and whether git can see it at all — so they
 * live in the file their name is rather than split across the class that
 * dispatches a tick and the leg that ships one
 * (`.claude/rules/engineering.md`, *A module is one job*). The readers take
 * what they read with (`PendingLedgerContext`) rather than reaching for a
 * field on either caller, the same way one attempt takes an `AttemptContext`
 * (`src/tickAttempt.ts`) and either leg takes a `TickLegContext`
 * (`src/tickLeg.ts`, which extends the context below).
 *
 * Nothing here interprets what it read. The filing read answers times and
 * never an order, the strict reader refuses, the
 * decide-read hands the refusal to the queue's own writer as a fact, the
 * tolerant one announces and degrades, and the rewrite reports the commit it
 * landed if it landed one, the tip verdict it got, and where the queue it was
 * moving stands — what a tick
 * does about any of it stays with the dispatcher (`src/Dispatcher.ts`) and the
 * wave (`src/waveMerge.ts`).
 */

import { readdirSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { type FilingTimes, readFilingTimes } from "./filingOrder.ts";
import { isDirectoryOrAbsentUnder } from "./fsProbe.ts";
import type { GateContext } from "./Gate.ts";
import * as git from "./git.ts";
import type { Logger } from "./log.ts";
import {
  computeStateRootRel,
  escapesRoot,
  gitPath,
  matchesAny,
  namespacedJoin,
  rebaseOntoTree,
} from "./paths.ts";
import {
  descendantsOf,
  ENTRY_FILE_EXT,
  entryFileName,
  parsePendingQueue,
  parsePendingQueueLoose,
  PendingParseFailure,
} from "./PendingSchema.ts";
import type {
  EntryExtension,
  ParseResult,
  PendingEntry,
  QueueFile,
  QueueParseFailure,
} from "./PendingSchema.ts";
import type { Phase } from "./Phase.ts";
import type { TickVerdictMergeOutcome } from "./tickVerdict.ts";
import { liveForeignClaimPid } from "./tipVerify.ts";
import { thrownMessage } from "./thrown.ts";

/**
 * What the ledger's reads and its one rewrite take from whoever calls them:
 * the repo whose tip a read resolves against, the ledger's own resolved
 * path, the chain's declared entry extension every parse composes, the
 * logger a degraded read announces through, and the two knobs the rewrite's
 * commit takes.
 *
 * Both callers already hold every one of them, so nothing here is re-derived from disk
 * and no read can run against a path resolved before this tick's chain load
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 */
export interface PendingLedgerContext {
  readonly repoRoot: string;
  /**
   * The mutable-state root: baton, pending ledger, worktrees, prior-attempt
   * records. Here because it is the root a disk read of the queue descends
   * from ({@link readQueueOnDisk}) — the outermost directory the caller
   * answers for, whether or not it sits inside the repo.
   */
  readonly flumeDir: string;
  /** The pending ledger directory's resolved path, as this tick's chain declared it. */
  readonly pendingDir: string;
  /**
   * The chain's declared entry extension, composed into every parse below —
   * `undefined` where the chain declares none, which is core shape alone.
   */
  readonly entryExtension: EntryExtension | undefined;
  /**
   * The forest's depth cap as this tick's chain declared it
   * (`Chain.maxEntryDepth`, `src/Phase.ts`), read by every parse below.
   * Absent is the declaration's own absence, which is the parse's default
   * (`DEFAULT_MAX_ENTRY_DEPTH`, `src/PendingSchema.ts`) — not a value this
   * module chooses.
   */
  readonly maxEntryDepth?: number;
  readonly log: Logger;
  /** This run's own tip claim pid, so its own claim never reads as foreign (`src/tipVerify.ts`). */
  readonly ownTipClaimPid?: number;
  /** The chain's override for the pending-ledger commit message, if it declared one. */
  readonly commitMessage?: (
    shippedTags: readonly string[],
    footprintTags: readonly string[],
  ) => string;
}

/**
 * Whether `pendingDir` sits outside `repoRoot` — an out-of-tree state
 * root's ledger, invisible to git by construction. Shared by
 * {@link readPending}'s tip-vs-disk choice and {@link commitPendingUpdate}'s
 * commit-vs-disk-only choice: one relocation check, not two independently
 * re-derived ones. Delegates to the escape check `escapesRoot`
 * (`src/paths.ts`) owns rather than re-deriving it
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*), which
 * is the same verdict `computeStateRootRel` (`src/paths.ts`) reports the
 * state root under — `pendingDir` being a descendant of that root
 * (`resolvePendingDir`, `src/paths.ts`), the two always agree.
 */
export function isPendingRelocated(ctx: PendingLedgerContext): boolean {
  return escapesRoot(ctx.repoRoot, ctx.pendingDir);
}

/**
 * The ledger directory's path relative to the repo root **in git's own
 * alphabet** ({@link gitPath}), or `undefined` when it is relocated outside
 * that root and git cannot name it at all.
 *
 * The fold lands here, at the one reporter, for the reason
 * `computeStateRootRel` (`src/paths.ts`) folds its own: every consumer
 * composes a value git will read — a tree listing at a ref ({@link
 * readQueueAtRef} below) or a declared fence glob ({@link
 * writesPendingLedger}) — and `relative` answers in the host's dialect, so
 * reporting it raw puts one consumer in the other alphabet on win32 the first
 * time one forgets.
 */
function pendingDirRel(
  ctx: PendingLedgerContext,
): string | undefined {
  return pendingDirRelAt(ctx.repoRoot, ctx.pendingDir);
}

/**
 * {@link pendingDirRel} for the two reads on this page that run where no
 * chain resolved and so hold the two paths rather than a context
 * ({@link readPendingLoose}, {@link readLooseFilingTimes}).
 *
 * The fold itself, which is why the context form delegates here rather than
 * the other way round: one spelling of "the ledger as git names it", so a
 * chain-less caller cannot reach git in the host's alphabet while every
 * tick's read is in git's (`.claude/rules/posture-sweep.md`, *Standing
 * lenses*).
 */
function pendingDirRelAt(
  repoRoot: string,
  pendingDir: string,
): string | undefined {
  if (escapesRoot(repoRoot, pendingDir)) return undefined;
  return gitPath(relative(repoRoot, pendingDir));
}

/**
 * This ledger context re-resolved against the tree {@link
 * commitPendingUpdate} is landing its rewrite in: a merge's candidate, the
 * tree trunk is about to fast-forward to (`spec/worktrees.md`, *Per-entry
 * `afterMerge` revert isolation*). The rewrite then derives from, writes into
 * and commits in **that** tree, which is what puts the ledger commit on the
 * same tip as the span it ships so the two reach trunk in one move.
 *
 * The derivation moves with the write, and must: the span that landed on the
 * candidate may itself have changed the queue — a plan span files entries, a
 * span may retire its own file — and a rewrite derived from one tree and
 * committed into another would stage a removal already made or re-file an
 * entry the span deleted.
 *
 * Both roots move or neither does. {@link readQueueOnDisk}'s descent runs
 * from the state root down to the dock, so rebasing the dock alone would hand
 * it a descent that no longer reaches; and a dock relocated outside the repo
 * has no mirror in any checkout and no commit to land either way
 * ({@link PendingRewriteResult}'s `dock-outside-repo`), so it passes through
 * untouched and the rewrite writes the dock itself.
 */
function ledgerIn(
  ctx: PendingLedgerContext,
  landing: string | undefined,
): PendingLedgerContext {
  const dockRel = pendingDirRel(ctx);
  if (landing === undefined || dockRel === undefined) return ctx;
  const stateRel = computeStateRootRel(ctx.repoRoot, ctx.flumeDir);
  return {
    ...ctx,
    repoRoot: landing,
    flumeDir: rebaseOntoTree(landing, ctx.flumeDir, stateRel),
    pendingDir: join(landing, dockRel),
  };
}

/**
 * One entry file's path relative to the repo root, in git's alphabet — the
 * spelling a fence glob is matched against and a pathspec is composed from.
 *
 * Composed here rather than at each caller, and with `/` rather than
 * `node:path`: the directory half already came out of {@link pendingDirRel}
 * in git's alphabet, and rejoining it through the host's separator is the
 * fold undone (`.claude/rules/posture-sweep.md`, *A repo-relative path
 * composed with `node:path`*).
 */
function entryFileRel(dirRel: string, file: string): string {
  return `${dirRel}/${file}`;
}

/**
 * The ledger directory's path **as a report spells it**: git's own alphabet
 * relative to the repo root wherever git can name it ({@link pendingDirRel}),
 * and the absolute path when a relocated dock puts it where git cannot. Every
 * report this module makes about the queue — the rewrite's result, the refusal
 * it throws, and each degrade {@link readPendingTolerant} announces — takes
 * its spelling from here, so no report composes a second one out of
 * `pendingDir` with `node:path` and none spells the queue by the directory
 * name this chain's declaration was free not to use
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*).
 */
function reportedPendingDir(ctx: PendingLedgerContext): string {
  return pendingDirRel(ctx) ?? ctx.pendingDir;
}

/**
 * Whether `phase` is the writer of the entry files named in `files` — its
 * declared {@link Phase.writablePaths} admit every one of them, read through
 * the same `matchesAny` the write guard enforces the fence with, so the
 * carve-out and the enforcement cannot disagree about what a glob covers.
 *
 * Per file, not per directory: the fence a producer declares over a queue of
 * one file each is a glob (`plan/pending/*.json`), which the directory's own
 * path does not match, and the repair the carve-out exists for is a write to
 * the files that did not parse.
 *
 * Keyed on the **declared** fence and nothing else
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*): the chain said
 * which paths this phase may write, so the engine reads that statement rather
 * than guessing from a phase's name, its prompt, or what its last commit
 * touched. A relocated ledger ({@link pendingDirRel}) is no phase's writer
 * here — `writablePaths` is repo-relative by declaration, so no glob a chain
 * can write names a path outside the repo.
 */
function writesPendingLedger(
  ctx: PendingLedgerContext,
  phase: Pick<Phase, "writablePaths">,
  files: readonly string[],
): boolean {
  const rel = pendingDirRel(ctx);
  if (rel === undefined || files.length === 0) return false;
  return files.every((file) =>
    matchesAny(entryFileRel(rel, file), phase.writablePaths),
  );
}

/**
 * The subject {@link readQueueOnDisk}'s descent names when it refuses
 * (`isDirectoryOrAbsentUnder`, `src/fsProbe.ts`) — one spelling, so the rung
 * an operator is told to go fix reads the same whichever ancestor was
 * obstructed. Not {@link reportedPendingDir}: that names *which* queue a
 * report is about, while this names *what* the unreadable thing is, and the
 * refusal already carries the obstructed path itself.
 */
const QUEUE_SUBJECT = "pending queue";

/**
 * The queue directory's listing on disk, each entry file read: every
 * `*.json` **directly** under `dir` and nothing else (`spec/pending.md`,
 * *The ledger is a directory — one entry per file*). `null` when the
 * directory is absent, which is nothing pending.
 *
 * Subdirectories are dropped rather than walked, so a chain may keep sidecars
 * beside the entries — a `.gitkeep` holding the directory in a tree, a
 * scratch folder — without the engine reading either as work.
 *
 * Absence is the only silent reading. Every other failure throws: a directory
 * that is present but unreachable — a symlink loop, a permission-denied
 * parent — refuses here instead of dispatching this tick over an empty queue
 * (`.claude/rules/engineering.md`, *Loud or nothing*). A `.json` entry that
 * is a symlink is read as the file it is, and a loop under it throws with it.
 *
 * That absence is proven from the **path**, never from the errno the listing
 * raised: a plain file above the queue is `ENOENT` on win32 and `ENOTDIR` on
 * posix (`.claude/rules/platform-facts.md`, *win32 reports a path through a
 * non-directory as not found*), so an errno-keyed silent arm dispatches one
 * host's tick over an obstructed queue as though nothing were planned. So the
 * same descent `PriorAttemptStore.readAll` and `renderedPromptNames` run
 * ({@link isDirectoryOrAbsentUnder}, `src/fsProbe.ts`), from `stateRoot` down
 * to `dir`; the listing past it keeps no absent arm of its own, because every
 * ancestor is proven by then. `stateRoot` is where the descent starts: the
 * caller declared it, and what stands above it is the caller's to answer for.
 *
 * Names are sorted so two hosts' directory orders cannot produce two
 * listings; what a selection picks in is the queue's own order, applied
 * at its own home (`byFilingThenTag`, `src/filingOrder.ts`).
 */
export function readQueueOnDisk(
  stateRoot: string,
  dir: string,
): QueueFile[] | null {
  if (!isDirectoryOrAbsentUnder(QUEUE_SUBJECT, stateRoot, dir)) return null;
  // win32 MAX_PATH: namespacedJoin (src/paths.ts) is the shared idiom.
  const listing = readdirSync(namespacedJoin(dir), { withFileTypes: true });
  return listing
    .filter((d) => !d.isDirectory() && d.name.endsWith(ENTRY_FILE_EXT))
    .map((d) => d.name)
    .sort()
    .map((file) => ({
      file,
      raw: readFileSync(namespacedJoin(dir, file), "utf8"),
    }));
}

/**
 * The queue directory's listing **as of a commit**, each entry file read out
 * of that commit's tree: {@link readQueueOnDisk}'s at-ref twin, and `null`
 * for the same fact — the directory is not in that tree.
 *
 * `dirRel` is repo-relative in git's own alphabet; both legs hand it to git
 * unchanged. `ref` is folded to a sha once, here, so the listing and the file
 * reads that follow it are one read of one tree — see the body. A **gate** asking what queue the commit it is attached to holds
 * asks {@link readGatedQueue} below rather than this: which ref, which
 * offset, and what a relocated root reads instead are that question's facts,
 * and a gate composing them is one divergence from judging a queue the gate
 * beside it never parsed (`.claude/rules/engineering.md`, *A fact the engine
 * holds is reported, never rediscovered*).
 */
export async function readQueueAtRef(
  repoRoot: string,
  ref: string,
  dirRel: string,
): Promise<QueueFile[] | null> {
  // One tip for the whole read. `ref` may be symbolic — every dispatch read
  // here hands `HEAD` — and a symbolic ref answers the listing and the file
  // reads out of whatever tree each one happens to catch: a sibling's commit
  // landing in between leaves an entry listed and then absent (field-paid:
  // `show HEAD:<entry>` exiting fatal on a path `ls-tree HEAD` had just
  // named). Resolved once, the queue this read returns is the one a single
  // commit holds, and a commit landing mid-read is the next read's
  // (`spec/pending.md`, *Dispatch reads come from the tip, not the tree*).
  const sha = await git.revParse(repoRoot, ref);
  const names = await git.listTreeBlobNames(repoRoot, sha, dirRel);
  if (names === null) return null;
  const files = names.filter((name) => name.endsWith(ENTRY_FILE_EXT)).sort();
  return Promise.all(
    files.map(async (file) => ({
      file,
      // Listed in this same tree, which cannot change, so a null here is no
      // longer a race: it is a name that did not compose or an object git
      // will not produce — reported as the empty file it then is, and refused
      // by the parse rather than silently skipped.
      raw:
        (await git.readFileAtRef(repoRoot, sha, entryFileRel(dirRel, file))) ??
        "",
    })),
  );
}

/**
 * What {@link readGatedQueue} reads a gated commit's queue with — the five
 * resolved values every {@link GateContext} already carries, so a gate hands
 * its own context straight in and nothing here is re-derived from disk or
 * from the environment (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*).
 */
export type GatedQueueContext = Pick<
  GateContext,
  "repoRoot" | "commitSha" | "stateRootRel" | "flumeDir" | "pendingDir"
>;

/**
 * The queue a gated commit holds: where its directory sits, in each of the
 * two spellings a gate needs, and the entry files that commit carries under
 * it.
 */
export interface GatedQueue {
  /**
   * The queue directory relative to the **state root**, in git's alphabet —
   * the name a gate's message calls the queue by (`plan/pending` by default,
   * and whatever a chain relocated it to otherwise).
   */
  readonly rel: string;
  /**
   * The same directory relative to the **repo root**, in git's alphabet —
   * what a pathspec or a touched-path comparison is composed from — and
   * `undefined` for a state root relocated outside the repo, which no commit
   * can name at all.
   */
  readonly dirRel: string | undefined;
  /**
   * The entry files as that commit holds them, sorted, each already read; or
   * `null` for no readable queue — absent from the commit's tree, or, on the
   * relocated root's disk leg, present and unreadable. A gate refuses on
   * `null` rather than judging the empty queue it is not
   * (`.claude/rules/engineering.md`, *Loud or nothing*).
   */
  readonly files: QueueFile[] | null;
}

/**
 * The one read of {@link GatedQueue} — what `pendingGate`
 * (`src/builtinGates.ts`) judges and what a chain's own gate judges through
 * the seam that reports it (`FlumeApi.readGatedQueue`, `src/flumeApi.ts`).
 * Two gates on one commit read one queue, or the divergence is a gate
 * refusing over a listing the gate beside it passed
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * `spec/pending.md`, *Dispatch reads come from the tip, not the tree*: the
 * files come out of the gated commit's own tree, never the working tree — a
 * disk read here would see trunk's queue even while gating a commit that has
 * not merged to trunk yet.
 *
 * Keyed by `ctx.stateRootRel`, the state root's offset from the *primary*
 * repo root (`spec/chain.md`, *What a gate receives*), never by rebasing
 * `ctx.flumeDir` onto `ctx.repoRoot`: under an `afterCommit` gate
 * `ctx.repoRoot` is a worktree that mirrors the primary checkout's tracked
 * layout at that same offset, while `ctx.flumeDir` is the primary checkout's
 * own state root and is never nested under the worktree — `relative` between
 * the two climbs out through the worktree root whether or not the state root
 * is actually relocated, misreading every real `afterCommit` tick as
 * relocated and falling back to the primary checkout's on-disk (pre-commit)
 * copy.
 *
 * Absent `stateRootRel` — a genuinely relocated state root — has no shared
 * tracked history to read the gated commit's copy out of, so it reads the
 * disk instead: the same branch, for the same fact, that {@link
 * readQueueFiles} takes for a dispatch read. Its throw folds
 * into the `null` the reader already carries for an absent queue: a gate's
 * verdict on either is the same refusal, and the fold is stated here rather
 * than caught twice by the callers.
 *
 * The offset and the queue's own leg are folded once, here, rather than at
 * each reader: `relative` answers in the host's dialect and every consumer of
 * these two values hands them to git — a tree listing at a ref, a
 * touched-path comparison, a message naming a path an operator greps for —
 * where a backslash matches nothing (`.claude/rules/posture-sweep.md`, *A
 * repo-relative path composed with `node:path`*).
 */
export async function readGatedQueue(
  ctx: GatedQueueContext,
): Promise<GatedQueue> {
  const rel = gitPath(relative(ctx.flumeDir, ctx.pendingDir));
  if (ctx.stateRootRel === undefined) {
    let files: QueueFile[] | null;
    try {
      files = readQueueOnDisk(ctx.flumeDir, ctx.pendingDir);
    } catch {
      files = null;
    }
    return { rel, dirRel: undefined, files };
  }
  // Both halves are in git's alphabet already — the offset as the engine
  // reports it, the leg as folded above — so this is a plain join.
  const dirRel = `${ctx.stateRootRel}/${rel}`;
  return {
    rel,
    dirRel,
    files: await readQueueAtRef(ctx.repoRoot, ctx.commitSha, dirRel),
  };
}

/**
 * The listing this tick reads the queue out of: the committed tip's, or the
 * disk's for a relocated dock git cannot see.
 *
 * spec/pending.md "Dispatch reads come from the tip, not the tree": resolves
 * the committed `HEAD` tip, never the working tree — a mid-wave merge, an
 * engine revert, or an operator's staged edit can each leave the tree ahead
 * of or behind the branch, and a dispatch decision must never act on state no
 * commit owns. An out-of-tree `pendingDir` (a relocated state root) has no
 * tip to read — invisible to git by construction ({@link
 * commitPendingUpdate}) — so it stays the one disk-reading case here,
 * alongside {@link readPendingTolerant}.
 */
async function readQueueFiles(
  ctx: PendingLedgerContext,
): Promise<QueueFile[] | null> {
  if (isPendingRelocated(ctx)) return readQueueOnDisk(ctx.flumeDir, ctx.pendingDir);
  // Non-relocated by the branch above, so the fold always answers.
  return readQueueAtRef(ctx.repoRoot, "HEAD", pendingDirRel(ctx)!);
}

/**
 * When each entry this ledger has ever held was filed, read off the committed
 * tip — the default queue order's own input (`readFilingTimes`,
 * `src/filingOrder.ts`), and the times the status flow figures measure from.
 *
 * Here rather than at each selection because the one fact a filing read needs
 * beyond the repo is where the ledger sits in git's alphabet, which is this
 * module's ({@link pendingDirRel}) — including its `undefined`, the relocated
 * dock git cannot name, where the read has no times to answer with and says so
 * by answering none.
 *
 * `HEAD`, like every dispatch read on this page (`spec/pending.md`, *Dispatch
 * reads come from the tip, not the tree*): a selection is taken over the
 * committed queue, so the history its order comes from is the committed one.
 * An entry a producer has written but not committed therefore has no filing
 * time, which is exactly where the default order puts a brand-new entry
 * anyway.
 *
 * Taken per read rather than once per tick: a tick's pre- and post-selections
 * are two worlds (`TickLegContext.selection`, `src/tickLeg.ts`), and a wave's
 * freed slot pulls from a queue a sibling may have filed into since it opened.
 */
export async function readLedgerFilingTimes(
  ctx: PendingLedgerContext,
): Promise<FilingTimes> {
  return readFilingTimes(ctx.repoRoot, "HEAD", pendingDirRel(ctx));
}

/**
 * Strict reader: throws {@link PendingParseFailure} on a parse error rather
 * than degrading to `[]`. Used at every read a tick acts on — the
 * singleton/fanout decide-reads and {@link commitPendingUpdate}'s rewrite
 * read (`.claude/rules/engineering.md`, *Loud or nothing*: a decision or a
 * rewrite must never derive from an input that failed to resolve).
 * {@link readPendingTolerant} below is the one declared exception, for the
 * two report-only reads.
 *
 * Exported for one caller past the tick: `superviseLoop`
 * (`src/loopSupervisor.ts`) re-reads the queue through this same strict parse
 * when a child exits mount-dead, so "the queue still will not parse" is
 * decided by the reader the next child would run rather than by a second
 * parse spelled beside it (`.claude/rules/engineering.md`, *The fix lands at
 * the mechanism*).
 *
 * An absent directory reads as nothing pending, which is what it is: a tree
 * holds no empty directory, so a queue drained to nothing and a queue never
 * created are one state and neither is an error.
 */
export async function readPending(
  ctx: PendingLedgerContext,
): Promise<PendingEntry[]> {
  const files = await readQueueFiles(ctx);
  if (files === null) return [];
  const r = parsePendingQueue(files, ctx.entryExtension, ctx.maxEntryDepth);
  if (!r.ok) throw new PendingParseFailure(reportedPendingDir(ctx), r.errors);
  return r.entries;
}

/**
 * Tolerant twin of {@link readPending}, kept only for
 * `TickResult.pendingAfter` — an informational re-read taken after this
 * tick's own strict decide- or rewrite-read already ran (and, for the fanout
 * wave, after any shipped work already landed on trunk). A parse failure
 * here means something outside this tick corrupted a file in the gap
 * between that strict read and now; degrading to `[]` is bounded because
 * `pendingAfter` — and the `TickResult.pickableAfter` derived from it —
 * feeds only the handoff's advisory read of what is pickable next, never a
 * rewrite or a work decision (`.claude/rules/engineering.md`, *Loud or
 * nothing*: the degraded-but-proceeding path, declared and cited at its two
 * call sites).
 *
 * Every way this read can fail degrades the same declared way — announced,
 * then `[]`. It cannot refuse the way {@link readPending} does: it runs after
 * the tick's work has already landed, so a throw here would lose the
 * `TickResult` that describes it. The tolerance is in this reader, never in
 * the listing: {@link readQueueOnDisk} still splits absent from unreachable,
 * and the catch below turns that refusal — and any failure of the reads past
 * it — into the warn a silent absent-verdict would have skipped.
 */
export async function readPendingTolerant(
  ctx: PendingLedgerContext,
): Promise<PendingEntry[]> {
  let files: QueueFile[] | null;
  try {
    files = readQueueOnDisk(ctx.flumeDir, ctx.pendingDir);
  } catch (err) {
    // Present but unreachable — a symlink loop, a permission-denied parent, a
    // `.json` entry whose read failed. `readPending`'s strict twin refuses on
    // exactly this; here it is announced and treated as empty, so a
    // drained-looking `pendingAfter` is never the first anyone hears of it.
    // Named through `reportedPendingDir`, like the announcement below it: a
    // chain that docks its ledger elsewhere is told about the queue it
    // declared.
    ctx.log.warn(
      `[flume] ${reportedPendingDir(ctx)} could not be read (${
        thrownMessage(err)
      }); treating as empty`,
    );
    return [];
  }
  if (files === null) return [];
  const r = parsePendingQueue(files, ctx.entryExtension, ctx.maxEntryDepth);
  if (!r.ok) {
    ctx.log.warn(
      `[flume] ${reportedPendingDir(ctx)} failed to parse ` +
        `(${r.errors.length} errors); treating as empty`,
    );
    return [];
  }
  return r.entries;
}

/**
 * Which way out of {@link commitPendingUpdate} the call took — the fact a
 * caller would otherwise have to guess, since three of the four write no
 * commit and a sha alone tells them apart only as one `undefined`
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * - `committed` — the rewrite landed the ledger commit named by
 *   {@link PendingRewriteResult}'s `commitSha`.
 * - `nothing-to-write` — the fresh re-read of the queue already matched what
 *   this rewrite would have written: the shipped entries' files are gone and
 *   every footprint is already recorded. Nothing on disk moved.
 * - `tip-claimed` — a live foreign tip claim refused the rewrite. Checked
 *   before the writes, so nothing on disk moved either: the queue at
 *   {@link PendingRewriteResult.path} is the one the call read.
 * - `dock-outside-repo` — a relocated dock puts the queue where git cannot
 *   see it, so the rewrite stands on disk and no chore commit is wanted.
 *
 * Named as one closed set here and reached by consumers through
 * {@link PendingRewriteResult}, whose arms are the only shape a caller needs:
 * the three no-commit ways out are the same `undefined` to a caller reading
 * the sha, and they are three different states of the queue on disk: one
 * untouched and already current, one untouched and refused, one freshly
 * written. A report that stops at the sha leaves every operator line keyed on
 * whichever one the writer had in mind.
 */
type PendingRewriteExit =
  | "committed"
  | "nothing-to-write"
  | "tip-claimed"
  | "dock-outside-repo";

/** The three {@link PendingRewriteExit} values that land no ledger commit. */
export type PendingRewriteNoCommitExit = Exclude<
  PendingRewriteExit,
  "committed"
>;

/**
 * What {@link commitPendingUpdate} answers with, and the one place a caller
 * learns where the file it was about to move stands.
 *
 * `path` rides every answer because the two the merge stage reports to an
 * operator —
 * the tip-claim refusal below and the rewrite that landed — are both about a
 * queue whose location the chain chose, and the caller holds it only as the
 * absolute `pendingDir` it would have to re-fold itself.
 *
 * A union on {@link PendingRewriteExit} rather than a sha beside a set of
 * flags: the sha exists on exactly one exit, so the arm that names it is the
 * arm that carries it, and a caller cannot reach for a sha the call never
 * wrote. `exit` is stated by the branch that took itself, never left to a
 * caller comparing the tip before the call against the tip after — the writes
 * here are not the only thing that can move the ref in that window, so any
 * pick landing beside this one, or an operator's own commit, reads as this
 * call's contribution under a comparison (`.claude/rules/engineering.md`, *A
 * fact the engine holds is reported, never rediscovered*). A caller wanting
 * the current tip asks git for it; what only this call knows is which of its
 * ways out it took, and whether the sha git would answer with is one this
 * rewrite wrote.
 */
export type PendingRewriteResult = {
  /** The ledger directory's path as a report spells it ({@link reportedPendingDir}). */
  readonly path: string;
} & (
  | {
      readonly exit: "committed";
      /** The ledger commit **this call** landed. */
      readonly commitSha: string;
    }
  | {
      readonly exit: PendingRewriteNoCommitExit;
      /** No commit on this exit — which one it was rides `exit`. */
      readonly commitSha: undefined;
    }
);

/**
 * One merge's ledger rewrite: retire what shipped and every group that set
 * leaves with nothing below it, drain the `blockedBy` gates those tags were
 * holding, record the footprints a failed merge observed, and commit the
 * result.
 *
 * The scope is a **single shipped set** — under fanout, the one entry whose
 * pick is holding the ship lock right now (`drainWaiting`, `src/waveMerge.ts`),
 * not a whole wave's. A wave can outlast many merges, so a rewrite that waited
 * for its slowest agent would leave a queue on disk listing entries already on
 * the trunk, read as current by every producer beside it (`spec/worktrees.md`,
 * *Fanout and worktrees — provisioning, isolation, teardown*). Called once per
 * pick, each call re-reads the tip the pick before it committed, so a
 * multi-parent `blockedBy` drains one landed tag at a time and opens on the
 * last.
 *
 * spec/loop.md "Tip verify — one writer per branch, absorption at the
 * merge", "Harness-driven commits carry no expected-tip bookkeeping": no sha
 * comparison — `liveForeignClaimPid`, checked fresh immediately before this
 * function's own harness-driven `commitPaths` call, the wave's other
 * tip-verify site beside `cherryPickRange` (`drainWaiting`,
 * `src/waveMerge.ts`). Checked before the writes: a refusal here leaves
 * every entry file untouched on disk rather than a write with no commit
 * behind it. No live claim means the rewrite recommits on whatever tip is
 * current — its content derives from the wave's own outcomes, never from a
 * recorded tip.
 *
 * That ordering is what splits the two refusals' reports. The claim refuses
 * before the writes, so {@link PendingRewriteResult} says the queue is the one
 * this call read; the commit refuses after them, so the throw names the queue
 * the rewrite is standing at, uncommitted. Neither leaves the caller to work
 * out which happened from a file's own mtime.
 */
export async function commitPendingUpdate(
  primary: PendingLedgerContext,
  shippedTags: string[],
  mergeOutcomes: readonly TickVerdictMergeOutcome[],
  partitionIgnore: string[],
  /**
   * The tree the rewrite is derived from, written into and committed in
   * ({@link ledgerIn}) — a merge's candidate, so its commit rides the
   * fast-forward that carries the span it ships. Omitted takes the primary
   * checkout, which is where a ledger commit with no candidate behind it
   * lands.
   */
  landing?: string,
): Promise<PendingRewriteResult> {
  const ctx = ledgerIn(primary, landing);
  // Footprint content sources from the wave's own TickVerdict
  // record (mergeOutcomes) rather than a separately maintained map — a
  // view over the same facts `tick()` persists, not a second capture.
  // spec/pending.md "Fanout partition — disjoint touched paths": the
  // footprint recorder filters through the same partitionIgnore list the
  // partition itself reads `touchedPaths` through, so observedFiles never
  // grows with a path the partition would drop anyway.
  // A tagless row is a singleton phase's own span, which keys no ledger
  // entry and never reaches this rewrite — skipped by the same predicate
  // that skips a footprintless row.
  const observed = new Map(
    mergeOutcomes.flatMap((m) =>
      m.entryTag && m.footprint && m.footprint.length > 0
        ? [
            [
              m.entryTag,
              m.footprint.filter((p) => !matchesAny(p, partitionIgnore)),
            ] as [string, string[]],
          ]
        : [],
    ),
  );
  const shipped = new Set(shippedTags);
  // Re-read the queue fresh, right before deriving the rewrite — NOT the
  // tick-start snapshot the caller read before provisioning worktrees and
  // running agents. A fanout wave's fanned-out agent runs and serial
  // cherry-picks can take long enough for another process (a concurrent tick,
  // a hand fix), or this wave's own earlier pick, to land its own commit to
  // the queue on trunk in the meantime;
  // deriving from the stale snapshot would blindly overwrite that concurrent
  // write with whatever this wave saw at tick start. Sourcing the rewrite
  // from the current committed state at write time means this wave only ever
  // removes the tags it shipped and touches observedFiles/blockedBy for tags
  // it knows about.
  const files = (await readQueueFiles(ctx)) ?? [];
  const parsed = parsePendingQueue(
    files,
    ctx.entryExtension,
    ctx.maxEntryDepth,
  );
  if (!parsed.ok) {
    throw new PendingParseFailure(reportedPendingDir(ctx), parsed.errors);
  }
  const rawByFile = new Map(files.map((f) => [f.file, f.raw]));

  // Exactly the shipped entries' files, plus the groups that set empties, are
  // removed and exactly the entries this wave changed are rewritten; every
  // other file in the directory is left byte-identical, which is what makes
  // two producers' commits merge (`spec/pending.md`, *The ledger is a
  // directory — one entry per file*).
  const removals: string[] = [];
  const writes: { file: string; content: string }[] = [];
  // A second pass over the same shipped set, never a second commit: a group
  // leaves in the commit that ships its last descendant, so the removals are
  // decided together and staged together (`groupsRetiredBy`).
  const retired = groupsRetiredBy(parsed.entries, shipped);
  for (const entry of parsed.entries) {
    const file = entryFileName(entry.tag);
    if (shipped.has(entry.tag) || retired.has(entry.tag)) {
      removals.push(file);
      continue;
    }
    // A blockedBy gate naming a tag this wave shipped is resolved HERE,
    // mechanically: this wave just merged and gated that tag, so
    // "did the blocker land" needs no plan tick — the next wave forms
    // without a plan interim. Judgment gates (parked) stay plan's. A
    // multi-parent blockedBy drains one landed tag at a time: the gate
    // only flips to open once every named parent has shipped.
    const next = withObservedFiles(withDrainedGate(entry, shipped), observed);
    // Identity, not a serialization compare: an entry this wave did not
    // change keeps the bytes its producer wrote, formatting included, so the
    // ledger commit never carries a reformat nobody asked for.
    if (next === entry) continue;
    const content = JSON.stringify(next, null, 2) + "\n";
    if (content !== rawByFile.get(file)) writes.push({ file, content });
  }

  // A footprint-only update can be a no-op (same collision, same paths,
  // second time around) — committing an unchanged tree fails, so skip.
  if (removals.length === 0 && writes.length === 0) {
    return {
      exit: "nothing-to-write",
      commitSha: undefined,
      path: reportedPendingDir(ctx),
    };
  }

  // A relocated flumeDir puts pendingDir outside the repo, where staging
  // it would fatal — after the entries already merged. An out-of-tree dock
  // is invisible to git by construction, so no chore commit is wanted: the
  // disk write alone carries the auto-unblock and observedFiles forward —
  // computed before the tip check below, which only guards the git-commit
  // path this dock never takes.
  const relocated = isPendingRelocated(ctx);

  if (!relocated) {
    // spec/loop.md "Tip verify — one writer per branch, absorption at the
    // merge", re-checked fresh immediately before this function's own commit
    // — the wave's other harness-driven commit besides `cherryPickRange`.
    // Checked before the writes: a refusal here leaves the queue untouched on
    // disk, never a write with no commit behind it. Shipped entries this wave
    // already cherry-picked stay shipped regardless — only the ledger update
    // itself is refused.
    // Asked of the **primary** checkout, never of the landing tree: the claim
    // is a statement about the ref trunk is on, and a candidate is detached,
    // so a claim read there would answer "unclaimed" for every merge.
    const foreignClaim = await liveForeignClaimPid(
      primary.repoRoot,
      ctx.ownTipClaimPid,
    );
    if (foreignClaim !== null) {
      return {
        exit: "tip-claimed",
        commitSha: undefined,
        path: reportedPendingDir(ctx),
      };
    }
  }

  // win32 MAX_PATH: namespacedJoin (src/paths.ts) is the shared idiom.
  await mkdir(namespacedJoin(ctx.pendingDir), { recursive: true });
  for (const { file, content } of writes) {
    await writeFile(namespacedJoin(ctx.pendingDir, file), content, "utf8");
  }
  for (const file of removals) {
    // `force` because the tree is a surface two writers share: the tip said
    // this entry exists and an operator may already have deleted the file.
    // What the commit below stages is the removal either way.
    await rm(namespacedJoin(ctx.pendingDir, file), { force: true });
  }
  if (relocated) {
    return {
      exit: "dock-outside-repo",
      commitSha: undefined,
      path: reportedPendingDir(ctx),
    };
  }
  // Scoped to exactly the entry files this rewrite touched — `git add -A`
  // would sweep up untracked worktree metadata and unrelated user changes
  // into the harness's chore commit, and naming the directory would sweep up
  // a sidecar beside the entries.
  const paths = [...removals, ...writes.map((w) => w.file)].map((file) =>
    join(ctx.pendingDir, file),
  );
  const footprintTags = [...observed.keys()];
  const message =
    ctx.commitMessage?.(shippedTags, footprintTags) ??
    (shippedTags.length > 0
      ? `chore(flume): ship ${shippedTags.join(", ")}`
      : `chore(flume): record merge-failure footprints for ${footprintTags.join(", ")}`);
  // The one refusal on this call that is reached **after** the writes, so the
  // only one whose report has a disk state to state: the rewrite is sitting in
  // the tree with no commit owning it, and the report names which tree — a
  // merge's candidate is discarded by its carry, so an operator told only the
  // dock's repo-relative path would go looking in the wrong checkout. Every
  // cause git refuses this partial commit for — a paused merge or cherry-pick
  // in the primary checkout, a lost `index.lock`, a disk error — leaves those
  // same files there, so the fact is stated off the ordering in hand rather
  // than keyed on which cause it was
  // (`.claude/rules/engine-boundary.md`, *Told, not inferred*). Without it the
  // refusal reaches an operator as git's sentence alone, and the modified
  // queue in `git status` beside it is theirs to attribute
  // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
  // never rediscovered*). The cause rides `cause` and is quoted in the
  // message, so nothing downstream reconstructs it.
  let sha: string;
  try {
    sha = await git.commitPaths({ cwd: ctx.repoRoot, message, paths });
  } catch (err) {
    throw new Error(
      `the rewritten queue stands uncommitted at ${reportedPendingDir(ctx)} ` +
        `in ${ctx.repoRoot} — the pending-ledger commit refused: ` +
        thrownMessage(err),
      { cause: err },
    );
  }
  return {
    exit: "committed",
    commitSha: sha,
    path: reportedPendingDir(ctx),
  };
}

/**
 * The groups this shipped set retires: a `group` leaves the queue in the
 * ledger commit that ships its last descendant (`spec/pending.md`, *The queue
 * is a forest*).
 *
 * Read over each group's whole subtree ({@link descendantsOf}) rather than its
 * children, and the two arms that split are the reason. A group is retired
 * only by **this** set: one with nothing below it is a group a producer has
 * not decomposed yet, and no ship emptied it, so it stays — the kind is
 * declared, never read off whether an entry has children (*The entry core*).
 * And a group whose children are gone while a step of one of them is still
 * queued has a descendant in the queue, so it stays too: the walk is what
 * tells that apart from an empty subtree, and taking the children alone would
 * retire a group out from over its own descendant.
 *
 * A retiring group counts as gone for the group above it, so a goal whose last
 * descendant is an epic leaves in the same commit as the epic. Shallowest-last
 * is what settles that without a second pass: a descendant group's subtree is
 * a strict subset of its ancestor's, so ordering by subtree size decides every
 * group below one before the one above it. The order holds over the acyclic
 * forest the strict read already proved ({@link parsePendingQueue}) — the only
 * queue this rewrite derives from.
 *
 * Nothing retires over an empty shipped set: the deepest group in any chain
 * has no descendant to have shipped, so no group above it can read a retired
 * one. Which is also why no commit here can orphan an entry — a group leaves
 * only once everything below it is leaving with it.
 */
function groupsRetiredBy(
  entries: readonly PendingEntry[],
  shipped: ReadonlySet<string>,
): ReadonlySet<string> {
  const subtrees = entries
    .flatMap((entry) =>
      entry.kind === "group"
        ? [{ entry, below: descendantsOf(entries, entry.tag) }]
        : [],
    )
    .sort((a, b) => a.below.length - b.below.length);
  const retired = new Set<string>();
  for (const { entry, below } of subtrees) {
    if (below.length === 0) continue;
    if (below.every((d) => shipped.has(d.tag) || retired.has(d.tag))) {
      retired.add(entry.tag);
    }
  }
  return retired;
}

/**
 * One entry with the `blockedBy` parents `shipped` just landed struck out —
 * the same entry, by identity, when it names none of them.
 */
function withDrainedGate(
  entry: PendingEntry,
  shipped: ReadonlySet<string>,
): PendingEntry {
  if (entry.gate.kind !== "blockedBy") return entry;
  const remaining = entry.gate.tags.filter((tag) => !shipped.has(tag));
  if (remaining.length === entry.gate.tags.length) return entry;
  return remaining.length === 0
    ? { ...entry, gate: { kind: "open" as const } }
    : { ...entry, gate: { kind: "blockedBy" as const, tags: remaining } };
}

/**
 * One entry with this wave's observed footprint merged into its
 * `observedFiles` — the same entry, by identity, when the wave observed none
 * for it.
 */
function withObservedFiles(
  entry: PendingEntry,
  observed: ReadonlyMap<string, string[]>,
): PendingEntry {
  const obs = observed.get(entry.tag);
  if (!obs || obs.length === 0) return entry;
  return {
    ...entry,
    observedFiles: [...new Set([...(entry.observedFiles ?? []), ...obs])],
  };
}

/**
 * What a decide-read answered with: the queue as the tick will act on it,
 * and — only ever on the queue's own writer — the parse failure that queue
 * did not survive.
 *
 * `queueParseFailure` present means `pending` is `[]` because nothing
 * resolved, never because the queue is drained. The two are told apart by
 * this field and by nothing a reader has to infer from the empty list.
 */
interface DecideRead {
  readonly pending: PendingEntry[];
  /**
   * When each entry of this ledger was filed
   * ({@link readLedgerFilingTimes}) — read beside the queue, so the order the
   * selection this read feeds takes is the one this queue's own history
   * states. Answered on the carve-out path too, where `pending` is empty and
   * the times are the ones the repair's own read would have seen.
   */
  readonly filingTimes: FilingTimes;
  readonly queueParseFailure: QueueParseFailure | undefined;
}

/**
 * The decide-read both legs take, and the one carve-out in {@link readPending}'s
 * refusal (spec/pending.md, *Queue reads are strict*).
 *
 * A phase the strict read refuses over cannot be the phase that repairs the
 * queue, so refusing every phase leaves an unparseable queue clearable only by
 * hand — including for the plan phase whose whole output is the rewrite. Here
 * the refusal is keyed on {@link writesPendingLedger}: the phase whose declared
 * fence admits the ledger runs, with the failure handed to it as a tick fact
 * (`TickContext.queueParseFailure`) and an empty queue to derive from; every
 * other phase is refused exactly as before, and the refusal now names the fence
 * verdict that kept it standing rather than leaving the operator to guess why
 * the tick could not repair itself.
 *
 * One home for the carve-out because three reads take it — `runSingleton`
 * (`src/singletonTick.ts`), `runFanout` (`src/waveTick.ts`) and the preview
 * `Dispatcher.render` resolves one call short of the invocation. A copy at any
 * of them is how a preview comes to disagree with the tick it previews
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 *
 * Only the decide-reads. `commitPendingUpdate`'s rewrite read keeps the bare
 * refusal: it runs after this tick's shipped work already landed, and a rewrite
 * derived from a parse that failed is exactly the destruction the strict read
 * exists to prevent.
 */
export async function readPendingForDecision(
  ctx: PendingLedgerContext,
  phase: Pick<Phase, "name" | "writablePaths">,
): Promise<DecideRead> {
  const filingTimes = await readLedgerFilingTimes(ctx);
  let pending: PendingEntry[];
  try {
    pending = await readPending(ctx);
  } catch (err) {
    if (!(err instanceof PendingParseFailure)) throw err;
    const rel = pendingDirRel(ctx);
    // The files that did not resolve, which is what a repair writes — every
    // `ParseError` names one (`spec/pending.md`, *The ledger is a directory —
    // one entry per file*), so the fence verdict is over exactly those and
    // never over the whole directory.
    const broken = [...new Set(err.errors.map((e) => e.file))];
    if (!writesPendingLedger(ctx, phase, broken)) {
      throw new PendingParseFailure(
        reportedPendingDir(ctx),
        err.errors,
        rel === undefined
          ? `the ledger is relocated outside the repo root, which no ` +
            `repo-relative fence can name, so '${phase.name}' cannot rewrite it`
          : `'${phase.name}' does not declare ${broken
              .map((file) => entryFileRel(rel, file))
              .join(", ")} writable, so this tick cannot rewrite ` +
            `${broken.length === 1 ? "it" : "them"}`,
      );
    }
    ctx.log.warn(
      `[flume] ${phase.name} declares ${broken.length} unparseable queue ` +
        `file(s) writable; running it over them with the failure as a tick ` +
        `fact (${err.errors.length} error(s))`,
    );
    return {
      pending: [],
      filingTimes,
      queueParseFailure: { path: rel!, errors: err.errors },
    };
  }
  return { pending, filingTimes, queueParseFailure: undefined };
}

/**
 * Chain-less informational read of the queue directory at `pendingDir`:
 * absent reads as the empty, valid queue (nothing planned is nothing
 * pending); present reads through `parsePendingQueueLoose` (core fields
 * validated, no extension composed — never a write path). Any other read
 * failure (permission denied, a path too long for the platform, …) is
 * rethrown rather than folded into the absent case
 * (`.claude/rules/engineering.md`, "Loud or nothing") — rethrowing leaves the
 * caller to decide how to surface it, and `flume status` (`src/cliStatus.ts`)
 * decides at its own arm.
 *
 * One of the two reads on this page that take bare paths rather than a
 * {@link PendingLedgerContext} ({@link readLooseFilingTimes} is the other):
 * it runs where no chain resolved, which is the
 * whole reason it exists beside the reads that compose a declared extension.
 * `stateRoot` is the root the listing's absence is proven from
 * ({@link readQueueOnDisk}), which this caller holds either way, and
 * `maxEntryDepth` is whatever cap a caller holding a loaded chain can pass —
 * absent where none loaded, which the parse reads as its own default.
 */
export function readPendingLoose(
  stateRoot: string,
  pendingDir: string,
  maxEntryDepth?: number,
): ParseResult {
  const files = readQueueOnDisk(stateRoot, pendingDir);
  if (files === null) return { ok: true, entries: [], errors: [] };
  return parsePendingQueueLoose(files, maxEntryDepth);
}

/**
 * {@link readLedgerFilingTimes} for a caller holding the two paths and no
 * chain — `flume status`'s flow figures (`flowMeasures`, `src/queueFlow.ts`),
 * which measure from the same filing times every selection orders by and
 * must read them whether or not the chain came up.
 *
 * Same tip, same alphabet, same relocated-ledger answer as its sibling: a
 * dock git cannot name has no filing times at all, and the read says so by
 * answering none.
 *
 * Unlike {@link readPendingLoose}, this one reaches git, so it carries git's
 * own failures — a cwd no repository holds, a repository with no commit yet.
 * They are the caller's to classify: the observational verb that reads this
 * withholds the figures it feeds and says so, rather than printing a queue
 * nothing has ever been filed into (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 */
export async function readLooseFilingTimes(
  repoRoot: string,
  pendingDir: string,
): Promise<FilingTimes> {
  return readFilingTimes(repoRoot, "HEAD", pendingDirRelAt(repoRoot, pendingDir));
}
