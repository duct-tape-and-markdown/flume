/**
 * The inbox slice's window (`spec/harness.md`, *The phases*): the queue's own
 * parse failure, the record queues, the declared friction channel, the build
 * refusals still standing against entries the queue carries, the declared
 * CI lanes, and the goals the queue carries.
 *
 * **The parse failure comes first, and it is the one leg that is not a
 * findings source.** A queue that did not resolve leaves the whole loop with
 * nothing pickable and no slice able to derive over it, and the engine hands
 * the failure to exactly the phases whose fence admits the ledger
 * (`spec/pending.md`, *Queue reads are strict*). This slice is where that
 * lands: its window opens on the fact, its prompt renders it as the drain's
 * input, and its rewrite is the repair — which is what makes an unparseable
 * queue a tick to spend rather than a hand edit an operator has to learn
 * (`spec/harness.md`, *The gates the discipline needs*).
 *
 * The next two legs are there because there are two ways work reaches this
 * slice from inside the loop — someone left a file, or a build wave walled —
 * and either alone leaves a loop: without the record leg an operator's
 * finding is never read; without the refusal leg a parked entry stays
 * pickable and build re-parks into the same wall. The declared friction
 * channel is a third way in — the engine's own loop-to-owner channel, read
 * here as the record queues are (`friction.ts`) — and the lanes are the
 * fourth source, the only one whose evidence sits off this disk
 * (`ciLane.ts`).
 *
 * **The derive cursor is read here and never moved here.** One file per
 * writer means no cursor has two hands on it, so a spec commit whose
 * derivation a drained record routed is still derive's to walk: the tick that
 * finds its sections already queued judges them done in its commit body and
 * moves the cursor itself — one cheap tick, paid for the property
 * (`spec/harness.md`, *Plan state as declared state*). This slice writes its
 * own state file and nothing else, which its fence holds
 * (`layout.ts`, `planArtifacts`).
 *
 * What it does need is the cursor's *value*, because the one record it may not
 * route to an entry is one whose work is deriving a section changed past it —
 * derive files that entry itself, and in a wave the two file under one tag and
 * the second merge conflicts. The drain cannot tell that work apart without
 * the sha, so the window hands it over ({@link renderDeriveCursor}) and the
 * package's own gate holds the ruling behind the prompt's paragraph
 * (`gates.ts`, *A spec commit has one deriver*). It is a bound on what this
 * slice files, not a fifth findings source: nothing about the cursor makes the
 * slice live.
 *
 * **One derivation per leg, two readers — and, for the record queues, two
 * trees.** The wake set asks "is this slice live"; the prompt asks "what is
 * in it". Both answers come from one derivation over whichever tree the leg
 * stands in (`RecordTree`, `harness/records.ts`), so neither can apply a rule
 * the other does not — the same extension filter, the same claim
 * withholding, the same order (`.claude/rules/engineering.md`, *Derived state
 * is computed, never restated beside its source*). Where they differ is the
 * tree that derivation reads, and only for the records: liveness runs at the
 * handoff, which has no worktree of its own, so it reads the **tip** a
 * worktree would be cut from; the render runs inside the tick's provisioned
 * worktree and reads *that* checkout's state root, because a record the drain
 * is handed must be one the drain's own commit can `git rm`
 * (`spec/pending.md`, *Dispatch reads come from the tip, not the tree*). The
 * two are the same tree, since the checkout is cut from the tip the wake
 * read: a file on the shared disk the tip does not hold — an operator's
 * finding still uncommitted — is in neither, so it wakes nothing. Woken on
 * it, the tick would be handed none of it, file nothing, and be woken by it
 * again (`spec/harness.md`, *The phases*). What lands after a worktree is cut
 * is the next tick's, whose own cut carries it.
 *
 * **The split is why the render asks the tip a question of its own.** The
 * wake's tip listing can fail — an unborn HEAD, a tree git will not read —
 * and it reports live on that rather than skipping the drain
 * (`recordsPending`, `harness/records.ts`). Two trees means the checkout
 * render cannot be that arm's bound: it lists happily while the tip does not,
 * so the woken tick would say "no records" over a queue nobody could read.
 * The render therefore re-makes the tip listing and refuses on it
 * ({@link renderRecordQueues}), which is what keeps the fail-open arm a
 * degraded path with a refusal behind it (`.claude/rules/engineering.md`,
 * *Loud or nothing*).
 *
 * **The friction channel and the lane store stay on the shared root either
 * way**, both legs alike: they are gitignored, so no commit carries them and
 * no worktree checkout holds them.
 *
 * **The goals leg is the one that is not a findings source either** — it is
 * the standing state a record is routed *against* (`spec/harness.md`, *Goals
 * and decomposition*). A goal is filed from a record and re-ranked from one,
 * and the rank it carries is the only rank the queue has, so the slice that
 * drains the records is the one commit a rank may move on; what it cannot
 * decide without the block is where a record's rank falls among the goals
 * already standing, and what work each goal still has under it when a record
 * asks where a finding belongs ({@link goalsBlock}, `goals.ts`). It reads the
 * queue the engine already parsed and no disk at all, which is why it is not
 * among the legs ordered below.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { namespacedJoin } from "../src/paths.ts";
import { recordAttemptKey } from "../src/priorAttempts.ts";
import type { PriorAttempt } from "../src/Prompt.ts";

import { laneLeg } from "./ciLane.ts";
import { INBOX_PHASE } from "./declaration.ts";
import { detailOf } from "./exec.ts";
import { frictionFiles, frictionPending } from "./friction.ts";
import { goalsBlock } from "./goals.ts";
import { readCursorBounded } from "./planState.ts";
import {
  RECORD_MAX_BYTES,
  checkoutRecords,
  listRecords,
  recordFiles,
  recordsPending,
  tipRecords,
  type RecordTree,
} from "./records.ts";
import {
  SLICE_DATA_KEYS,
  budgetOf,
  queueResolved,
  windowRefusal,
  type PlanSliceWindow,
  type PlanSliceWindowsOptions,
  type SliceArgs,
  type WindowContext,
} from "./sliceWindow.ts";
import { standingRefusals } from "./standingRefusal.ts";

/**
 * The inbox slice's window.
 *
 * **The parse-failure leg is asked first**, because it is the cheapest — a
 * field on the tick's own facts, no disk and no forge — and because over a
 * queue that did not resolve every sibling slice is shut behind the same
 * fact (`queueResolved`, `sliceWindow.ts`). This slice is the only one left
 * that can run, which is the point of it.
 *
 * **Every other leg is live on its own unrouted work** (`spec/harness.md`,
 * *The phases*). A waiting record, a note in the friction channel and a
 * standing refusal are each material only this slice routes, and none of
 * them is answered by shipping an entry — so what the queue happens to
 * carry decides none of them. The slice is a worker like every other: it
 * runs when the supervisor's budget has room, behind build in the declared
 * order, which is the same economics read at the sweep's queue
 * (`sweepWindow.ts`). A standing refusal makes that plainest —
 * the wave it walled is precisely what cannot pick that entry up again until
 * this slice reconciles it (`defaultRefusesEntry`, `handoff.ts`), so standing
 * aside for the queue is standing aside for a queue that cannot answer it.
 * By the same classification the leg goes quiet the moment a producer does
 * answer, so a reconciled entry is not a drain this slice keeps being woken
 * for — and quiet while a build tick holds the entry's claim, because a
 * refusal this slice may not answer yet is the same tick with nothing to do as
 * a note it may not touch (`standingRefusal.ts`; `spec/pending.md`, *A claim
 * covers the entry's records*).
 *
 * **The lane leg is asked last, and that ordering is load-bearing.** The
 * refusal leg is a map walk, the friction leg a directory listing, and the
 * record leg one local `ls-tree` per queue; the lane leg spawns the forge CLI
 * once per lane and waits on the network. The first three are all local and
 * bounded by what a state root holds; the lane leg is neither, and a tick one
 * of them already woke needs no forge answer to know the slice runs. That
 * short-circuit is what keeps a woken plan tick from paying for the network,
 * and it is the only ordering here that decides anything.
 */
export function inboxWindow(options: PlanSliceWindowsOptions): PlanSliceWindow {
  const lanes = laneLeg({
    lanes: options.declaration.ci,
    repoRoot: options.repoRoot,
    budget: budgetOf(options),
  });
  const friction = options.declaration.friction;
  // The tip a provisioned worktree is cut from, composed once from the two
  // facts this closure already holds: the handoff has no worktree of its own,
  // so `repoRoot` is where git is asked and `stateRootRel` is how the
  // repository addresses the queue.
  const tip = tipRecords(options.repoRoot, options.stateRootRel);
  return {
    name: INBOX_PHASE,
    live: (inputs) =>
      !queueResolved(inputs) ||
      recordsPending(tip, inputs.claimed ?? []) ||
      frictionPending(inputs.flumeDir, friction) ||
      standingRefusals(options.stateRootRel, inputs).length > 0 ||
      lanes.live(inputs.flumeDir),
    args: (ctx): SliceArgs<typeof INBOX_PHASE> => ({
      QUEUE_PARSE_FAILURE: renderQueueParseFailure(ctx),
      RECORDS: renderRecordQueues(tip, options.stateRootRel, friction, ctx),
      BUILD_RECORDS: renderBuildRecords(options.stateRootRel, ctx),
      CI_LANES: lanes.render(ctx.flumeDir),
      // The queue as the engine parsed it, handed to the derivation whole: a
      // goal and its descendants are entries like any other, and the only
      // reading of them this slice does not already have is which of them the
      // operator ranked (`goals.ts`). Absent only on a hand-built context,
      // where an empty queue reads as no goal standing.
      GOALS: goalsBlock(ctx.pending ?? []),
      DERIVE_CURSOR: renderDeriveCursor(ctx),
    }),
    dataKeys: SLICE_DATA_KEYS[INBOX_PHASE],
  };
}

/**
 * The derive cursor as this tick's state root holds it: the sha derive has
 * walked the spec locus through, or the one spelled reason this tick does not
 * know it.
 *
 * **The read is bounded, and the failure is material rather than a throw**
 * ({@link readCursorBounded}, `planState.ts`). This leg makes nothing live, so
 * a throw here would take down a tick woken by a record it can route — and
 * routing the records is the job. Nor does either failure stand the slice
 * down, as an unreadable cursor stands derive's own window down
 * (`cursorWindow.ts`): the cursor bounds what this slice files and is not what
 * it reads.
 *
 * **The value alone, and no file to put it in.** Derive's state file is a file
 * this slice's fence reverts a commit for writing, so a block that named it
 * would be sending the drain to repair a cursor it may not touch; the one plan
 * state path the drain is handed is its own (`prompts.ts`, `planStateBlock`).
 * A cursor the slice cannot read is derive's own tick to repair, because
 * derive is what the same unreadable file stands down.
 *
 * **The block states the fact and rules on nothing.** What a drain does when
 * no cursor came back — no state file yet, or a read that failed — is the
 * one-deriver gate's ruling (`gates.ts`), which the prompt's paragraph beside
 * the cursor points at rather than restates
 * (`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*).
 */
function renderDeriveCursor(ctx: WindowContext): string {
  const cursor = readCursorBounded(ctx.flumeDir, "derivedThrough");
  if (cursor.failure !== undefined) {
    return (
      `(\`derivedThrough\` could not be read: ${cursor.failure} — this tick ` +
      `knows no section's derivation state.)`
    );
  }
  if (cursor.read === undefined) {
    return (
      `(no \`derivedThrough\` yet: derive has walked nothing, so every spec ` +
      `section is still ahead of its cursor.)`
    );
  }
  return (
    `\`derivedThrough\` is ${cursor.read}: derive has walked the spec locus ` +
    `through that commit, and a section changed since it is derive's.`
  );
}

/**
 * The queue's parse failure as the drain's input, or the line that says the
 * queue resolved.
 *
 * The prompt already carries the queue's raw bytes, so what this block adds is
 * the *verdict on them*: which file did not resolve, and what the parse said.
 * Without it the tick is handed an empty queue and a file that looks like a
 * queue, with nothing to tell "nothing resolved" from "nothing is left"
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * The errors are rendered as the engine's own JSON, for the reason the
 * standing records below are: they are a bounded, engine-owned shape, and a
 * per-error sentence here would be a second vocabulary for fields this package
 * does not own, stranded by the first one the engine renames
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*).
 *
 * The resolved case is **said, never rendered empty**: an empty block reads as
 * a queue with no errors in it, which is the same text a tick that failed to
 * render the fact would produce.
 */
function renderQueueParseFailure(ctx: WindowContext): string {
  const failure = ctx.queueParseFailure;
  if (failure === undefined) {
    return (
      "(the queue parsed; `<pending-now>` below is the queue this tick " +
      "rewrites, and it is empty only if it is drained.)"
    );
  }
  return [
    `=== ${failure.path} did not parse (${failure.errors.length} error(s)) ` +
      `— this tick was handed an empty queue because nothing resolved, not ` +
      `because the queue is drained ===`,
    JSON.stringify(failure.errors, null, 2),
  ].join("\n");
}

/**
 * The state root as the tick's own tree holds it.
 *
 * `stateRootRel` arrives in git's alphabet, forward-slashed, because that is
 * the dialect every path this package compares against a commit is composed
 * in (`chain.ts`, `repoRelativeStateRoot`). The fold to host-native happens
 * here, at the one join that means to read disk, exactly as the queue
 * listings fold theirs (`fileUnderStateRoot`, `dirListing.ts`) — never by
 * handing the slashed value to a `node:path` call that is right on posix by
 * accident (`spec/chain.md`, *`stateRootRel`*).
 */
const treeStateRoot = (cwd: string, stateRootRel: string): string =>
  join(cwd, ...stateRootRel.split("/"));

/**
 * What an unreadable record queue reaches the woken tick as, in the shape
 * every uncomputable window refuses in ({@link windowRefusal},
 * `sliceWindow.ts`).
 *
 * **One spelling for every way this block's reads fail**, because neither the
 * stand-down nor the repair varies with which of them it was: a queue that
 * could not be read is a tick that routes nothing and deletes nothing,
 * whichever tree or file the failure came off. `cause` carries the failing
 * reader's own words and nothing this module classified from them
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 */
const recordRefusal = (cause: string): string =>
  windowRefusal({
    cause,
    standDown: "Route nothing and delete no record",
    repair:
      `say in the commit body what failed; every record stays where it ` +
      `sits, so the queue re-opens over the same disk next tick.`,
  });

/**
 * The record block the woken tick is handed: every waiting record, or the
 * refusal that says a queue this block reads could not be read here.
 *
 * **The tip listing is re-made here, and that is the bound on the wake's
 * fail-open arm** (`recordsPending`, `records.ts`). The wake reports live
 * over a tip it could not list, and the render below reads the tick's own
 * checkout — so without this leg a tree whose tip will not list wakes the
 * drain every tick and hands it a block that reads as a drained queue
 * (`.claude/rules/engineering.md`, *Loud or nothing*). The listing is made
 * again rather than carried: the wake ran at the handoff, in a process this
 * tick does not share, and a decision about what is on disk is made from what
 * is on disk (`.claude/rules/engine-boundary.md`, *Told, not inferred*). It
 * costs one `ls-tree` per queue, and only on a tick whose slice is already
 * running.
 *
 * **The checkout side is the other read, and it is bounded at this one
 * call.** It fails in its own ways — a record directory obstructed in this
 * tree, a friction channel that will not list, a listed record whose bytes
 * will not come back — and every one of them is the same thing to the tick:
 * material it was woken to route and cannot read. So each arrives as
 * {@link recordRefusal}, never as a throw, for the reason stated at the
 * refusal's composer (`windowRefusal`, `sliceWindow.ts`). One try, at the
 * boundary where this window stops deriving and starts opening files, as the
 * cursor windows bound their whole render (`bounded`,
 * `harness/cursorWindow.ts`): every read past here is of a file this tick was
 * told to route, and none of them may fail quietly.
 *
 * What the tip listing *names* is the wake's answer and not this block's
 * material: a record is rendered at the path this tick can open and this
 * tick's own commit can `git rm`, which is the checkout's spelling and never
 * the tip's (`spec/pending.md`, *Dispatch reads come from the tip, not the
 * tree*).
 *
 * **Nothing else is rendered beside the refusal** — not the checkout's
 * records, not the friction channel. A tick shown files to route under a
 * block saying a queue could not be read is being asked to act on a listing
 * that failed; every one of those files stays where it sits, and the legs
 * that wake on them wake again.
 */
function renderRecordQueues(
  tip: RecordTree,
  stateRootRel: string,
  friction: string | undefined,
  ctx: WindowContext,
): string {
  const claimed = ctx.claimed ?? [];
  const listing = listRecords(tip, claimed);
  if ("failure" in listing) {
    return recordRefusal(
      `the record queue in the tip this tick's tree was cut from could ` +
        `not be listed: ${listing.failure}`,
    );
  }
  try {
    return renderRecords(
      checkoutRecords(treeStateRoot(ctx.cwd, stateRootRel)),
      ctx.flumeDir,
      friction,
      claimed,
    );
  } catch (err) {
    return recordRefusal(
      `the record queue this tick's own checkout carries could not be ` +
        `read: ${detailOf(err)}`,
    );
  }
}

/**
 * Every waiting record's bytes, oldest first, each under the path it sits
 * at, with an over-cap record marked by what it measured — the record
 * queues first, then the declared friction channel.
 *
 * **The two queues are read from two trees, and that is the point of the
 * split.** `tree` is the tick's own worktree's checkout: a record the drain
 * routes leaves by `git rm` in the drain's own commit, so the only records it
 * may be shown are the ones the tree that commit descends from actually
 * carries (`spec/pending.md`, *Dispatch reads come from the tip, not the
 * tree*). Read from the shared root instead, the drain is handed the primary
 * checkout's files — including ones no commit ever held — and routes them
 * into a commit that cannot remove them, so the same records come back every
 * tick. `frictionRoot` is the shared state root, and stays: the channel is
 * gitignored, a note leaves it by `rm` rather than by a commit, and no
 * worktree checkout holds a copy to read.
 *
 * **The friction channel is read as the inbox is** (`spec/harness.md`,
 * *Declared findings sources*): one record per file, in the same block, so
 * a consumer routing what its loop left for its owner carries no prompt
 * paragraph of its own. It is a fourth findings source, not a fourth
 * *block* — a note the engine's revert path wrote and a note an operator
 * left in the inbox route by the same three outcomes, and splitting them
 * would be two vocabularies for one drain.
 *
 * Read whole rather than previewed: a record is written against
 * `RECORD_MAX_BYTES`, so the queue's whole content is the material and a
 * head of it would be a pointer at a file the slice would then have to open
 * anyway. Nothing upstream enforced that bound — the records gate reverts
 * only what protects the tree (`spec/harness.md`, *The gates the discipline
 * needs*) — so this render is where an overrun becomes visible, and the mark
 * is the drain's cue to name it in the plan commit body. Measured off the
 * bytes on disk, not the decoded string: the cap is bytes and a multi-byte
 * character is what the overrun is usually made of.
 *
 * **The cap rides the records alone.** It is the package's discipline over
 * what a *record* may weigh (`records.ts`), and a friction note is written
 * by the engine's revert path or by the consumer's own loop, neither of
 * which ever agreed to it — marking one would send the drain to name an
 * overrun against a bound nobody undertook.
 *
 * The path is rendered as its listing composed it and namespaced only for
 * the read, so what the tick is told to open is the path it can open
 * (`.claude/rules/platform-facts.md`, *Windows MAX_PATH (~260 chars) breaks
 * fs calls with no long component*).
 *
 * **A note or park whose entry a build tick holds is not among them.** The
 * listing withholds it (`recordFiles`, `records.ts`), so the drain is never
 * shown a file it would route away from the tick still writing it — and the
 * file stays on disk for the listing that follows the claim lifting
 * (`spec/pending.md`, *A claim covers the entry's records*). Withheld at the
 * listing rather than filtered here, because the liveness leg above asks the
 * same listing the same question and the two must not disagree.
 */
function renderRecords(
  tree: RecordTree,
  frictionRoot: string,
  friction: string | undefined,
  claimed: readonly string[],
): string {
  const blocks = [
    ...renderFiles(recordFiles(tree, claimed), RECORD_MAX_BYTES),
    ...renderFiles(frictionFiles(frictionRoot, friction), undefined),
  ];
  if (blocks.length === 0) return "(no records)";
  return blocks.join("\n\n");
}

/**
 * One block per file: the path it sits at, the cap mark where `cap` is a
 * bound this file was written against and its bytes exceed it, then the
 * bytes whole.
 *
 * `cap` is `undefined` for a queue that carries no byte bound, which is what
 * keeps the mark a statement about the file rather than about the renderer
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*: the two
 * queues differ in the bound they were written under, and in nothing else
 * this block says).
 */
function renderFiles(
  files: readonly string[],
  cap: number | undefined,
): string[] {
  return files.map((file) => {
    const bytes = readFileSync(namespacedJoin(file));
    const mark =
      cap !== undefined && bytes.byteLength > cap
        ? ` (${bytes.byteLength} bytes, cap ${cap} — name this overrun in the commit body)`
        : "";
    return `--- ${file}${mark} ---\n${bytes.toString("utf8").trimEnd()}`;
  });
}

/**
 * The standing prior-attempt records, verbatim, with the ones keyed to an
 * entry the queue still carries marked as the slice's own work.
 *
 * Rendered as the engine's own JSON rather than paraphrased per mode: the
 * records are bounded by construction — a digest, not a transcript — and a
 * per-mode renderer here would be a second vocabulary for the engine's own
 * fields, stranded by the first field it renames
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * Every record is shown, not only the marked ones: a record keyed to a phase,
 * to an entry that has left the queue, or to one a build tick is holding a
 * claim on is context for what the loop has been doing, and the mark is what
 * says which ones this tick must resolve.
 *
 * **The claimed set reaches the mark through the same walk the liveness leg
 * reads** (`standingRefusals`, `standingRefusal.ts`), so a record withheld
 * from the wake is a record this block does not send the tick to reconcile.
 * Marked here while withheld there, the drain would be told to answer a
 * record on a tick nothing woke for it — and would answer it by editing an
 * entry the claim check refuses to have edited (`spec/pending.md`, *A claim
 * covers the entry's records*).
 */
function renderBuildRecords(stateRoot: string, ctx: WindowContext): string {
  // Ordered by each record's own key, asked of the engine rather than joined
  // from the record's two halves here: how the engine composes that key is
  // the engine's, and a slice spelling the join itself would order by a
  // second vocabulary the day the engine changed its first
  // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
  // never rediscovered*). Read off the values rather than the map's own keys
  // for the reason the mark below is by identity: the record is what this
  // block renders, and every fact about it comes off the record.
  const records = [
    ...(ctx.priorAttempts ?? new Map<string, PriorAttempt>()).values(),
  ].sort((a, b) => {
    const left = recordAttemptKey(a);
    const right = recordAttemptKey(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  if (records.length === 0) return "(no standing prior-attempt records)";

  // By reference: `standingRefusals` filters the same record objects this
  // list holds, so identity is the marking test and no second key spelling
  // can drift from it.
  const standing = new Set<PriorAttempt>(standingRefusals(stateRoot, ctx));
  const lines = [`=== ${records.length} standing prior-attempt record(s) ===`];
  for (const record of records) {
    const mark = standing.has(record)
      ? " ← the queue still carries this entry; reconcile it"
      : "";
    lines.push(`--- ${record.keyedAs} (${record.key} keyspace)${mark} ---`);
    lines.push(JSON.stringify(record, null, 2));
  }
  return lines.join("\n");
}
