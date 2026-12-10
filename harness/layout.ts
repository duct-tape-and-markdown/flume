/**
 * Where every plan artifact sits under a state root — the queue, each plan
 * slice's own state file, the questions directory, the record queues, build's
 * note homes ({@link NOTE_DIR_RELS}) and the protocol page adoption writes
 * beside them — and the fence that is their list (`spec/harness.md`,
 * *Committed-path discipline*: every mechanic the package wires addresses a
 * path some commit holds).
 *
 * **One home, because a fence, a seed, a gate, a prompt and an accessor all
 * address one layout.** A path spelled a second time at any of them is a
 * rename away from a fence admitting a file nobody writes, or a gate guarding
 * a path nobody reads. Which modules hold those uses is the program's answer,
 * never a roll call kept here by hand
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 *
 * This module is the layout alone — names and nothing else. What an artifact
 * *holds* belongs to whatever reads it: a slice state's fields to
 * `planState.ts`, a record's cap and title line to `records.ts` and the gate
 * that judges one, a rendered path's prompt slot to `prompts.ts`.
 *
 * Every path here is **relative to a state root the caller supplies**,
 * because the same layout is addressed two ways: repo-relative (`.flume`)
 * where a git path or a fence glob is wanted, and absolute (the engine's
 * `flumeDir`) where disk is read. The package hardcodes neither — a
 * consumer's state root is wherever its declaration sits.
 *
 * **These names answer in git's alphabet**, since what they are for is a
 * diff-tree line, a pathspec, a fence glob. A consumer that means to read
 * disk composes host-native with `node:path` from the relative names exported
 * here — {@link QUESTIONS_DIR_REL}, {@link RECORD_DIR_NAMES} — rather than
 * folding a path this module already joined back at its fs call.
 */

import { gitPath, resolvePendingDir } from "../src/paths.ts";
import { ENTRY_FILE_EXT } from "../src/PendingSchema.ts";

import type { PlanSlice } from "./declaration.ts";

/**
 * A path under a state root, in git's alphabet — the join every name spelled
 * below is placed under a root by, and the one a caller holding a
 * state-root-relative path of its own reaches for.
 *
 * The tail is folded rather than trusted. A tail spelled here arrives with
 * forward slashes already, for which this is a plain join; a tail the *host*
 * composed — a `relative()` answer, a `dirname` — arrives with the host's
 * separator, and a backslash in a pathspec matches nothing on win32
 * (`gitPath`, `src/paths.ts`). Folding at the one join is what keeps that
 * from being a rule each caller remembers.
 *
 * The **root** is passed through untouched: an absolute win32 state root is a
 * path this package did not choose, and rewriting a caller's root into git's
 * alphabet would hand back a spelling no `join`-built path matches.
 */
export function underStateRoot(stateRoot: string, rel: string): string {
  return `${stateRoot}/${gitPath(rel)}`;
}

/**
 * The directory each plan slice's own state file sits in, under a state root
 * — **one file per writer** (`spec/harness.md`, *Plan state as declared
 * state*).
 *
 * A directory rather than a page, because the writers are concurrent: two
 * slices stamping in one wave land on disjoint paths and merge as disjoint
 * files, where two hands on one file merge as a conflict over facts neither
 * of them changed.
 */
const PLAN_STATE_DIR_REL = "plan/state";

/**
 * The extension a slice's state file carries. JSON for the reason the queue
 * is: an agent writes it, a schema gates it, and the next tick reads fields
 * rather than impressions (`planState.ts`).
 */
const PLAN_STATE_EXT = ".json";

/**
 * The questions directory's name under a state root — the directory a plan
 * slice's questions block lists and a session adds a file to.
 */
export const QUESTIONS_DIR_REL = "plan/questions";

/**
 * The extension an open question carries. A question is markdown a human
 * reads; a `.gitkeep` holding an otherwise-empty directory in a consumer's
 * tree is not a question and must not read as one still open.
 */
export const QUESTION_EXT = ".md";

/**
 * Where the project's own conventions sit under a state root: the page
 * `flume-harness init` writes from the shipped template, and the page the
 * plan slices' prompts send a reader to. Two callers, so one home — a page
 * the verb writes at one path and a prompt names at another is a pointer
 * that reads as current and resolves nowhere.
 */
export const PROTOCOL_REL = "PROTOCOL.md";

/**
 * Where the consumer's declaration sits beside the chain the engine loads —
 * `declaration.ts`, and nowhere else (`spec/harness.md`, *What a consumer
 * declares*).
 *
 * Two callers, so one home: adoption writes the skeleton at this name
 * (`init.ts`) and the rails gate loads the file the commit holds at it
 * (`gates.ts`). A verb writing one name while a gate reads another is a
 * refusal that never fires, over a file that is right there.
 */
export const DECLARATION_REL = "declaration.ts";

/** Where a build tick's observation to plan sits under a state root. */
const NOTES_REL = "plan/notes";

/**
 * Where a build tick's **park** sits — one segment below the observations,
 * because a note that parks its entry says so by where it sits and by
 * nothing else (`spec/harness.md`, *Records as one file each*: location is
 * kind). The two share a parent so that one ignore rule, one listing and one
 * operator's `ls` still reach every note a build wave wrote.
 */
const PARKED_NOTES_REL = `${NOTES_REL}/parked`;

/**
 * Where a build tick's **continuation** sits — a third segment beside the
 * parks, because a note that puts the rest of its entry down says so by
 * where it sits and by nothing else (`spec/harness.md`, *Records as one file
 * each*: location is kind).
 *
 * A note home and **not** a record queue: {@link RECORD_DIR_NAMES} does not
 * name it, so no drain lists it and no plan fence admits its deletion. A
 * continuation is build's channel to its own next tick on the same entry, and
 * a drain that routed it would take it away from the tick it was written for
 * (`spec/harness.md`, *A tick puts work down*). It leaves with the tick that
 * completes the entry, which is a build commit like the one that wrote it.
 */
const CONTINUING_NOTES_REL = `${NOTES_REL}/continuing`;

/**
 * Every home a build note has, in the order a listing names them:
 * observations, parks, then continuations. The one spelling of the set —
 * everything that addresses a note home composes from here — so a fourth home
 * added here reaches the fence, the gate and the prompt together rather than
 * one at a time.
 *
 * Exported as the **relative** names rather than through a composer of its
 * own, because one reader wants them host-native: the record queue asks
 * whether a listed file is a claimed entry's note, and that comparison has to
 * be spelled the way the listing spelled it (`recordFiles`, `records.ts`).
 */
export const NOTE_DIR_RELS = [
  NOTES_REL,
  PARKED_NOTES_REL,
  CONTINUING_NOTES_REL,
] as const;

/**
 * The inbox queue's name under a state root — where a finding from the field
 * is left, and the one record queue no tick of this package writes to.
 *
 * Spelled here rather than inline in the roster below because two readers
 * want it alone: the roster, which names every queue a drain lists, and the
 * wake's build hold-back, which asks after this queue and no other — a build
 * note is material build's own ticks wrote, and holding a wave back for one
 * would hold it back for itself (`spec/harness.md`, *The default `handoff`*;
 * `inboxPending`, `harness/records.ts`).
 */
export const INBOX_DIR_REL = "inbox";

/**
 * The record directories' names under a state root, in the order
 * `docs/CHAIN-AUTHORING.md`, *Records: one file each* lists them: findings
 * from the field, then build ticks' notes, one directory per kind — the page
 * the package ships for this fact, never {@link PROTOCOL_REL} under a
 * consumer's state root, which the consumer edits after init and may head
 * anything at all (`spec/harness.md`, *Adoption and upgrade*). The one
 * spelling, composed from rather than re-walked: a listing, a fence glob and a
 * gate's record test differ only in the separator they join with, never in
 * which directories exist or in what order they are named.
 *
 * **A record is a file plan drains**, which is what decides membership here
 * rather than being one file each — a property every note home has. The
 * parked directory rides it for that reason: a park is plan's to reconcile,
 * so the drain lists it, the plan fence admits its deletion, and the records
 * gate holds it to the same two rules. {@link CONTINUING_NOTES_REL} is the
 * one note home that does not ride it, because a continuation is addressed
 * to build's own next tick on the entry and never to the drain.
 */
export const RECORD_DIR_NAMES = [
  INBOX_DIR_REL,
  NOTES_REL,
  PARKED_NOTES_REL,
] as const;

/**
 * The extension a record carries. A record is markdown a human reads; a
 * `.gitkeep` or an editor's swap file in a record directory is not a record
 * and must not hold the inbox window open.
 */
export const RECORD_EXT = ".md";

/** Every record in a directory, as a fence glob matches one. */
const RECORD_GLOB = `*${RECORD_EXT}`;

/**
 * The queue **directory**'s path under a state root, in git's alphabet — the
 * spelling a fence glob, a seed's report and an `ls` are all in.
 *
 * Addressed through the engine's own resolver rather than spelled here: every
 * surface that reaches the queue reaches it through `resolvePendingDir`, and
 * a second spelling would fence a directory none of them reads. That resolver
 * composes with `node:path`, so the fold back into git's alphabet lives here
 * once rather than at each caller. The fold covers the composed path, which
 * leaves a root already in git's alphabet — the one the engine reports —
 * exactly as it arrived.
 *
 * A caller wanting the queue as **disk** holds it calls that resolver
 * directly: it already answers host-native, which is what a prompt naming a
 * directory for an agent to open, and every fs call on it, wants.
 */
export function queueDir(stateRoot: string): string {
  return gitPath(resolvePendingDir(stateRoot));
}

/**
 * The queue as a fence glob — what admits the entry file a producer writes
 * and the one a ship deletes, and nothing else under the directory
 * (`spec/pending.md`, *The ledger is a directory — one entry per file*).
 *
 * A glob, never the directory: the fence has to name the files, so a sidecar
 * a consumer keeps beside the entries — the `.gitkeep` that holds the
 * directory in a tree once every entry has shipped — is no slice's to write.
 */
export function queueGlob(stateRoot: string): string {
  return `${queueDir(stateRoot)}/*${ENTRY_FILE_EXT}`;
}

/**
 * Where `slice`'s own state file lives under `stateRoot`. One spelling, so
 * the fence admitting one slice's artifact and the accessor reading it cannot
 * name different files.
 *
 * Named for the slice that writes it, which is what makes the fence able to
 * say the thing the spec says: a phase fenced to this path alone cannot write
 * a cursor it does not own, whatever its prompt tells it
 * ({@link planArtifacts}).
 */
export function planStatePath(stateRoot: string, slice: PlanSlice): string {
  return underStateRoot(
    stateRoot,
    `${PLAN_STATE_DIR_REL}/${slice}${PLAN_STATE_EXT}`,
  );
}

/**
 * Where open questions live — one file each, present while open
 * (`spec/harness.md`, *Records as one file each*).
 *
 * The git-alphabet spelling of {@link QUESTIONS_DIR_REL}, so the fence that
 * admits a question ({@link questionGlob}) and the path a prompt names for
 * one cannot address different directories. A second spelling anywhere is a
 * slice writing a question where the next slice does not look, or a fence that
 * reverts the commit carrying it.
 */
export function questionsDir(stateRoot: string): string {
  return underStateRoot(stateRoot, QUESTIONS_DIR_REL);
}

/**
 * The questions directory as a fence glob — what admits the file a tick
 * opening a question writes, and the file a tick answering one deletes.
 */
export function questionGlob(stateRoot: string): string {
  return `${questionsDir(stateRoot)}/*${QUESTION_EXT}`;
}

/**
 * {@link PROTOCOL_REL} under a state root — the path adoption writes the page
 * to, and the path a prompt sends its reader to.
 */
export function protocolPath(stateRoot: string): string {
  return underStateRoot(stateRoot, PROTOCOL_REL);
}

/**
 * Every record directory under `stateRoot` — the form a git path, a diff-tree
 * line and a fence glob are all in. What a caller matching commit paths wants
 * is {@link recordGlobs}, never a prefix test over these.
 */
export function recordDirs(stateRoot: string): string[] {
  return RECORD_DIR_NAMES.map((name) => underStateRoot(stateRoot, name));
}

/**
 * Every record under `stateRoot` as a fence glob, one per record directory —
 * and the one test of whether a commit's touched path *is* a record.
 *
 * One derivation, because a prefix test spelled beside it would read a file
 * under an `inbox-archive` sibling as an inbox record, and — one record
 * directory sitting inside another — would read a note under the parked
 * directory as a record of the directory above it, which is the one
 * distinction the layout exists to carry. The matcher's `*` stops at the
 * separator, so each glob claims exactly its own directory's own records.
 */
function recordGlobs(stateRoot: string): string[] {
  return RECORD_DIR_NAMES.map((name) => recordGlob(stateRoot, name));
}

/**
 * One record directory's records as a fence glob — the join every caller
 * matching a commit path against a record queue is spelled by, so the set
 * above and {@link inboxGlob} beside it cannot disagree about what a record
 * in a directory is.
 */
function recordGlob(stateRoot: string, dirRel: string): string {
  return `${underStateRoot(stateRoot, dirRel)}/${RECORD_GLOB}`;
}

/**
 * The inbox queue's records as a fence glob — the one test of whether a path
 * a commit touched is a record **an operator left**, as against one of
 * build's own notes.
 *
 * The glob and not a prefix over {@link INBOX_DIR_REL}, for the reason
 * {@link recordGlobs} is one: a prefix reads a file under an `inbox-archive`
 * sibling as an inbox record, and reads a `.gitkeep` holding the directory in
 * a tree as a record no drain can ever take — so a caller keyed on a prefix
 * would wait on a queue the drain reports empty.
 */
export function inboxGlob(stateRoot: string): string {
  return recordGlob(stateRoot, INBOX_DIR_REL);
}

/**
 * Every one-file-each artifact a commit may touch, as fence globs — the
 * record queues a drain lists, and build's note homes.
 *
 * The union, because the records gate asks one question of a touched path:
 * is this a one-file-each artifact, and whose? The two sets overlap at the
 * drained notes and diverge at {@link CONTINUING_NOTES_REL}, which build
 * writes and no drain takes — so a gate built on the queues alone would let
 * a tick write a continuation under another tick's tag, and a gate built on
 * the note homes alone would stop judging the inbox. Deduplicated, so a home
 * that is both is matched against once.
 */
export function recordOrNoteGlobs(stateRoot: string): string[] {
  return [...new Set([...recordGlobs(stateRoot), ...noteGlobs(stateRoot)])];
}

/**
 * Where a build tick's observation to plan lives — {@link NOTES_REL} under a
 * state root. The fence glob over it is {@link noteGlobs}, composed from the
 * same constant, so a fence and a note path cannot name different directories.
 */
export function notesDir(stateRoot: string): string {
  return underStateRoot(stateRoot, NOTES_REL);
}

/**
 * Where a build tick's park lives — the directory under {@link notesDir} that
 * *is* the park signal.
 */
export function parkedNotesDir(stateRoot: string): string {
  return underStateRoot(stateRoot, PARKED_NOTES_REL);
}

/**
 * Where a build tick's continuation lives — the directory under
 * {@link notesDir} that *is* the continuation signal.
 */
export function continuingNotesDir(stateRoot: string): string {
  return underStateRoot(stateRoot, CONTINUING_NOTES_REL);
}

/**
 * The note a build tick assigned `tag` writes when it has something for the
 * next plan tick and shipped its entry anyway: an observation, under
 * {@link notesDir}.
 *
 * One spelling, so the path a tick is told to write and the path a gate
 * admits under that tick's own tag cannot differ: a second spelling anywhere
 * is a tick that writes where the gate does not look.
 *
 * `tag` is interpolated as given: the engine bounds and validates a tag at
 * the queue's schema gate, and re-deriving that check here would be the same
 * guard in two places.
 */
export function notePath(stateRoot: string, tag: string): string {
  return `${notesDir(stateRoot)}/${tag}${RECORD_EXT}`;
}

/**
 * The note a build tick assigned `tag` writes when it cannot ship the entry:
 * its park, under {@link parkedNotesDir}.
 *
 * One spelling, and the one whose location *is* a verdict: the park predicate
 * reads exactly this path back out of a commit's touched paths, so where a
 * tick wrote is the whole statement and the rest of the commit's shape is not
 * read at all (`spec/harness.md`, *Records as one file each*). A second
 * spelling here is a park the chain does not recognize, and an entry that
 * leaves the queue with the work undone.
 */
export function parkedNotePath(stateRoot: string, tag: string): string {
  return `${parkedNotesDir(stateRoot)}/${tag}${RECORD_EXT}`;
}

/**
 * The note a build tick assigned `tag` writes when it lands a green segment
 * and judges the rest another tick's work: its continuation, under
 * {@link continuingNotesDir} (`spec/harness.md`, *A tick puts work down*).
 *
 * One spelling, and — like the park's — the one whose location *is* the
 * declaration: continuing is what the agent says by writing here, never
 * something read out of how much the commit touched. A second spelling is a
 * continuation nothing downstream recognizes, and an entry that leaves the
 * queue with the rest of the work undone.
 */
export function continuingNotePath(stateRoot: string, tag: string): string {
  return `${continuingNotesDir(stateRoot)}/${tag}${RECORD_EXT}`;
}

/**
 * Every note a build tick assigned `tag` may write, in the order
 * {@link NOTE_DIR_RELS} names their directories — the set a gate admits from
 * that tick, since which of them it wrote is the tick's own verdict and not a
 * gate's business.
 */
export function notePaths(stateRoot: string, tag: string): string[] {
  return NOTE_DIR_RELS.map(
    (rel) => `${underStateRoot(stateRoot, rel)}/${tag}${RECORD_EXT}`,
  );
}

/**
 * Build's note directories as fence globs, one per kind — the paths a build
 * tick's fence adds to whatever the consumer declared.
 *
 * All of them, always: a tick that could write an observation but not a park
 * would have its refusal reverted by the very fence that was meant to carry
 * it, and one that could not write a continuation would be held to finishing
 * or losing the work.
 */
export function noteGlobs(stateRoot: string): string[] {
  return NOTE_DIR_RELS.map(
    (rel) => `${underStateRoot(stateRoot, rel)}/${RECORD_GLOB}`,
  );
}

/**
 * Every artifact `slice` may write under `stateRoot`, as fence globs — the
 * list that plan phase is fenced to, whatever a consumer declared.
 *
 * **Per slice, because one line of it is.** Every artifact here is shared by
 * the slices except the plan state, which is one file per writer: the fence
 * names the asking slice's own file and no sibling's, so "no slice writes a
 * cursor it does not own" (`spec/harness.md`, *Plan state as declared
 * state*) is held by the fence gate rather than by a paragraph each slice
 * prompt has to be trusted to obey.
 *
 * The record queues ride it because a slice drains a record by deleting its
 * file; the records gate (`gates.ts`) is what refuses a slice that writes one
 * instead.
 *
 * Composed here rather than assembled at the factory out of the modules that
 * happened to hold each name: the fence is the layout's own statement of what
 * the layout is, so an artifact added below joins the fence with it.
 */
export function planArtifacts(stateRoot: string, slice: PlanSlice): string[] {
  return [
    queueGlob(stateRoot),
    planStatePath(stateRoot, slice),
    questionGlob(stateRoot),
    ...recordGlobs(stateRoot),
  ];
}
