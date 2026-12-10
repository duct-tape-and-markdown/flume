/**
 * The gates the package's discipline needs (`spec/harness.md`, *The gates the
 * discipline needs*) — the `per` gate, the records gate, the clean-tree gate,
 * the engine's pending gate wired to the consumer's fence, the goal-rank gate
 * over the ranks a plan commit places and moves, the new-blocker gate over
 * the `blockedBy` edges a plan commit adds, the one-deriver gate over the
 * spec sections the drain's own entries derive, the `slice-state` gate,
 * which reads a touched slice's whole state file at two refs and judges the
 * move against that slice's own rules rather than every cursor the queue
 * holds, and the `rails` gate, which holds a commit that rewrote the
 * declaration to the fence, the gates and the agents the tick ran under — as
 * one ordered set per phase, always ahead of whatever gates the consumer
 * declared.
 *
 * **Always first is mechanism here, not a promise.** {@link harnessGates}
 * returns the package's own and then the consumer's, so a declaration
 * cannot displace one by ordering, and there is no per-phase table of which
 * gate applies where to fall out of step with the fence. Most of the
 * `afterCommit` set is the same for every phase the package ships: each of
 * those is a claim about *any* commit the package's chain produces, and the
 * ones whose subject a given phase never writes cost a handful of at-ref
 * reads — or, for the rails gate, one membership test against the touched
 * span — to say so.
 *
 * The members that are not uniform are not a table of where a gate
 * applies — each is the same reasoning read the other way, that build's fence
 * admits no entry file.
 *
 * The pending gate's **merged-tree** placement carries the claim check
 * (`spec/pending.md`, *Claims — an entry in flight is left alone*) and is
 * wired to the plan slices alone: that gate's cost is a full queue parse
 * rather than a handful of reads, so on build it would buy a re-parse and a
 * verdict that could only ever be green. The claim check has to be there and
 * not at the producer's own commit, because a build tick can stake a claim
 * between that commit and its cherry-pick — a pre-merge read answers about a
 * tree the collision is not in.
 *
 * The **`per` gate**, the **goal-rank** gate, the **new-blocker** gate and the
 * **one-deriver** gate are the producers' alone for the converse of that
 * reasoning: a cite is placed, a
 * rank moves and a `blockedBy` edge is written only where an entry file can be
 * written, so build's commit strands no cite, carries no rank for one to place,
 * no rank it could have moved, and no edge for the other to resolve. Refusing
 * build over any of them would revert delivered work for a queue defect the
 * build never touched and could not repair — and the next build tick would
 * meet the same wall, because a cite the queue stranded is the next plan
 * tick's to repair (`spec/harness.md`, *The gates the discipline needs*). The
 * one-deriver gate narrows further, to the drain alone, and the reasoning is
 * the same read once more: the rule is about the slice that routes records,
 * and filing the entries it holds back is derive's own job.
 *
 * The order they run in is dependency order, not the spec's listing
 * order: the dispatcher stops at the first refusal, so the pending gate —
 * which is what proves the queue parses at all — runs before the `per` gate,
 * the goal-rank gate and the new-blocker gate that read fields out of it. The
 * slice-state gate
 * trails them, being the one whose probe costs a process rather than a
 * read.
 *
 * **Every fact these gates judge on is one the engine reported.** The touched
 * span, the state root's offset, the gated commit, the span's base, the
 * assigned entry and the phase's name all arrive on the `GateContext`;
 * nothing here re-derives a diff, rebuilds a state-root path, or infers which
 * phase it is running for from the shape of a commit
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). Whether a
 * touched record was written or drained is read by asking for its bytes at
 * the commit — absent is deleted — what the worktree still holds uncommitted
 * is read off the engine's own status decode, and whether one sha reaches
 * another comes off the engine's own ancestry probe, and the declaration a
 * commit holds is evaluated by the loader every chain load already goes
 * through. **This module spawns no process:** every fact they judge on either
 * rides the context or comes off `GateEngine`.
 *
 * This module is the package's own set alone. Which phases exist and what
 * fence each carries belong to the chain factory that calls this
 * (`chain.ts`); constructing a consumer's declared gates — including the
 * shell line that does spawn — belongs to `declaredGates.ts`, which is why
 * the sentence above holds here.
 */

import { relative, resolve } from "node:path";

import type { PendingGateOptions } from "../src/builtinGates.ts";
import type { Gate, GateContext, GateResult } from "../src/Gate.ts";
import type { GitStatusRecord } from "../src/git.ts";
import { gitPath, matchesAny } from "../src/paths.ts";
import type { GatedQueue, GatedQueueContext } from "../src/pendingLedger.ts";
import { isGoal } from "../src/PendingSchema.ts";
import type {
  EntryExtension,
  ParseResult,
  PendingEntry,
  QueueFile,
} from "../src/PendingSchema.ts";
import type { Phase } from "../src/Phase.ts";
import { thrownMessage } from "../src/thrown.ts";

import { citeLocus, resolveCite, type AtRefReader } from "./citeResolver.ts";
import {
  BUILD_PHASE,
  INBOX_PHASE,
  movedRails,
  parseDeclaration,
  PLAN_SLICES,
  RAILS,
  type Declaration,
  type RailMove,
} from "./declaration.ts";
import {
  entryExtension,
  GOAL_RANK_FIELD,
  PerSchema,
} from "./entryExtension.ts";
import { JUDGED_SET_EMPTY } from "./gateVerdict.ts";
import {
  continuingNotePath,
  DECLARATION_REL,
  notePaths,
  planStatePath,
  recordOrNoteGlobs,
} from "./layout.ts";
import {
  JUDGED_SLICES,
  cursorSlice,
  judgeSliceState,
  type CursorField,
} from "./planState.ts";
import { namedSteps, type PutDownPredicate } from "./putDown.ts";

/**
 * The engine values the package's gates run through, named by the shape they
 * are used at rather than imported as functions.
 *
 * The chain API satisfies this structurally, so a factory hands `api`
 * straight in; a test hands the engine's own `pendingGate` and
 * `readFileAtRef` and gets the gates a real tick runs. Nothing here imports
 * either, for the same reason a chain does not: the engine arrives as a
 * parameter, and a second physical engine in one process stays unreachable.
 */
export interface GateEngine {
  /** The engine's `pendingGate` builtin — queue schema plus fence pre-check. */
  readonly pendingGate: (options: PendingGateOptions) => Gate;
  /**
   * The queue a commit holds — its directory's name, its repo-relative
   * spelling, and every entry file already read out of that commit's tree;
   * `files` is `null` when no queue was readable at all. The engine's own
   * (`FlumeApi.readGatedQueue`), so the gates below judge exactly the listing
   * `pendingGate` ahead of them parsed, over an offset none of them composed.
   *
   * Taken at the ref its context names — the gated commit for every gate
   * here, and `ctx.baseSha` as well wherever a leg compares the span's two
   * ends. Both such legs read this same listing at the base: the goal-rank
   * gate to learn which ranks this span moved, the new-blocker gate to tell
   * an edge this commit added from one already standing. A second spelling of
   * "the queue at a ref" for either is the divergence this field exists to
   * prevent.
   */
  readonly readGatedQueue: (ctx: GatedQueueContext) => Promise<GatedQueue>;
  /**
   * The engine's own queue parse (`FlumeApi.parsePendingQueue`) — core plus
   * the chain's declared extension and the declared forest depth, with every
   * default the schema states already folded in.
   *
   * The goal-rank gate wants this rather than its own `JSON.parse` for one
   * default: `kind` is `work` unless an entry says otherwise, and that
   * default is what decides whether an entry is a goal at all. A fallback
   * spelled at the gate would be a second copy of the engine's
   * (`.claude/rules/engineering.md`, *Derived state is computed, never
   * restated beside its source*).
   */
  readonly parsePendingQueue: (
    files: readonly QueueFile[],
    extension?: EntryExtension,
    maxEntryDepth?: number,
  ) => ParseResult;
  /** The read-only git helpers the gates read a commit through. */
  readonly git: {
    /**
     * A path's bytes as of a commit; `null` when the path is absent from it,
     * and a throw for an unresolvable ref — the two never confused.
     */
    readonly readFileAtRef: (
      repoRoot: string,
      ref: string,
      path: string,
    ) => Promise<string | null>;
    /**
     * Whether `ancestor` reaches `descendant` — non-strict, so a sha is its
     * own ancestor and a cursor carried forward unchanged answers `true`. A
     * ref neither side can resolve throws rather than answering `false`, so
     * a cursor naming a sha this repository does not hold is loud.
     */
    readonly isAncestor: (
      repoRoot: string,
      ancestor: string,
      descendant: string,
    ) => Promise<boolean>;
    /**
     * Every path `git status` reports dirty in a worktree right now, already
     * decoded — NUL-separated, so a quoted spelling never reaches a fence
     * glob, and a rename's origin field consumed rather than read as a
     * record of its own.
     */
    readonly statusRecords: (cwd: string) => Promise<GitStatusRecord[]>;
  };
  /**
   * The engine's own module loader (`FlumeApi.loadModuleDefault`) — a
   * TypeScript module at an absolute path, evaluated, answering its default
   * export, with the engine's refusal for a host that cannot load one.
   *
   * The rails gate's, and the one fact on this shape that is not a read: a
   * declaration states values with behavior, so the file a commit holds has
   * to be run before anything can be said about the rails it declares. Taken
   * off the engine rather than resolved here, because a second `tsx` and a
   * second interop fold beside this package would answer differently from the
   * load every tick already goes through (`.claude/rules/engineering.md`, *A
   * fact the engine holds is reported, never rediscovered*).
   */
  readonly loadModuleDefault: (
    path: string,
    absent: string,
  ) => Promise<unknown>;
}

/**
 * How this package reads a queue — the composed extension and the forest's
 * declared depth cap, travelling together.
 *
 * One value rather than two parameters at each gate because the two are one
 * decision: two reads of the queue happen behind this module (the pending
 * gate's and the goal-rank gate's), and a read holding the extension while
 * another also holds the cap is a gate judging the same listing by a schema
 * its sibling does not use. `undefined`
 * for either is the engine's own reading — the bare core, the parse's own
 * default — never a value spelled here.
 */
interface QueueParse {
  readonly extension: EntryExtension;
  readonly maxEntryDepth?: number;
}

/** What {@link harnessGates} needs to build one phase's set. */
export interface HarnessGatesOptions {
  /**
   * The phase the set is for, read for its own fence and its own name — the
   * clean-tree gate judges an untracked leftover against exactly the paths
   * the phase declares, and the merged-tree claim check is wired to the
   * phases that produce the queue, so the caller hands the phase itself
   * rather than a list and a name that could drift from it.
   */
  readonly phase: Readonly<Pick<Phase, "name" | "writablePaths">>;
  /** The consumer's validated declaration. */
  readonly declaration: Declaration;
  /** The engine values the gates run through. */
  readonly engine: GateEngine;
  /**
   * The consumer's own entry-extension fields, merged beside the package's
   * through {@link entryExtension}. A queue carrying a consumer's field is
   * validated against it rather than refused as unknown.
   */
  readonly entryFields?: EntryExtension;
  /**
   * How a build commit put its work down, if it did — the chain factory's
   * own predicate ({@link PutDownPredicate}), which the records gate reads to
   * tell a commit that finished its entry from one that parked or continued.
   * Handed in rather than rebuilt here for the reason the judge's gate is
   * handed it: which note means what is the package's vocabulary over paths
   * the factory composed, and a second spelling beside a gate is the copy
   * that goes stale (`.claude/rules/engineering.md`, *Derived state is
   * computed, never restated beside its source*).
   */
  readonly putDown: PutDownPredicate;
  /**
   * The gates that follow the package's own, already constructed, in the
   * order they run — the consumer's declared gates for this phase, and
   * whatever the calling factory judges after them. Nothing here can be put
   * ahead of one of them.
   */
  readonly declared?: readonly Gate[];
}

/** A commit sha as a message names it. */
const short = (sha: string): string => sha.slice(0, 7);

/**
 * An at-ref reader bound to one ref, one read per distinct path.
 *
 * The memo is the caller's job by the cite resolver's contract, and this is
 * where a caller lives: a queue cites a handful of files many times over, and
 * the ref this is bound to does not move under it.
 *
 * The ref is a parameter rather than the gated commit, because a gate that
 * compares one cited section across two refs binds two of these and the
 * resolution either side must be the same one (`.claude/rules/engineering.md`,
 * *The fix lands at the mechanism*).
 */
function atRef(
  ctx: GateContext,
  engine: GateEngine,
  ref: string,
): AtRefReader {
  const reads = new Map<string, Promise<string | null>>();
  return (path) => {
    const seen = reads.get(path);
    if (seen !== undefined) return seen;
    const read = Promise.resolve(
      engine.git.readFileAtRef(ctx.repoRoot, ref, path),
    );
    reads.set(path, read);
    return read;
  };
}

/** A refusal carrying one line per problem, in the shape every gate reports. */
const refuse = (message: string, problems: readonly string[]): GateResult => ({
  ok: false,
  message,
  details: problems.join("\n"),
});

/**
 * One committed artifact's bytes as JSON, or the words the decode failed
 * with. Discriminated on `ok`, never on the value: `null` is JSON a state
 * file could legitimately hold, and a union keyed on the value could not tell
 * it from bytes that said nothing.
 */
type Decoded =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly why: string };

/**
 * How every read of an artifact's raw bytes below decodes them — a gate's own
 * `JSON.parse` over bytes it did not write, with the throw folded into a
 * value its reader has to answer for.
 *
 * The engine records a throw out of a gate as that gate's failure
 * (`src/gateRun.ts`), so an unguarded parse of the **base**'s artifact is the
 * wall: a conflict marker or a hand edit left on trunk refuses every commit
 * the gate is wired to, with a `SyntaxError` naming no file — the producer's
 * commit reverts, trunk never moves, and the next tick meets the same base,
 * which is a state only a hand edit clears and so a defect in the gate
 * (`spec/harness.md`, *The gates the discipline needs*). Decoded through
 * this, each reader names the artifact it could not read and states what it
 * could still judge without it.
 */
const decode = (raw: string): Decoded => {
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch (err) {
    return { ok: false, why: thrownMessage(err) };
  }
};

/**
 * Every entry's `per` cite resolves at the gated commit: the path is inside
 * the declared spec locus or the sweep's declared posture pages — the set
 * `citeLocus` hands both this gate and the build prompt — and present in the
 * commit, and the section is in the file — by heading text, or by the
 * consumer's declared resolver.
 *
 * One resolution, two readers (`citeResolver.ts`): what a plan tick is held
 * to here is exactly what the build prompt will render, so a cite this gate
 * passes can never be one the prompt cannot fetch.
 *
 * Every unresolved cite is reported in one message. A queue handed back one
 * fix at a time costs a tick per cite, and the tag leads each line because
 * the tag is the entry whose cite has to change.
 *
 * Wired to the queue's producers alone, with the goal-rank gate and the
 * new-blocker gate: build's fence admits no entry file, so a build commit
 * strands no cite and can repair none, and the entry whose cite an edit to
 * the cited page stranded is the next plan tick's.
 */
function perGate(declaration: Declaration, engine: GateEngine): Gate {
  const locus = citeLocus(declaration);
  return {
    name: "per cites resolve",
    when: "afterCommit",
    async run(ctx) {
      const queue = await engine.readGatedQueue(ctx);
      if (queue.files === null) {
        return {
          ok: false,
          message: `${queue.rel} missing at ${short(ctx.commitSha)}`,
        };
      }
      // Each file's own bytes, so an unparseable entry names its file here
      // the way the pending gate ahead of this one already named it — that
      // gate is what proves the queue parses at all, and this one runs only
      // behind it.
      const queued = queue.files.map(
        (f) => JSON.parse(f.raw) as { tag: string; per?: unknown },
      );
      if (queued.length === 0) {
        // Spelled, never inherited: a drained queue cites nothing, and
        // reporting that as an ordinary judged green is the false pass that
        // hides longest (`.claude/rules/engineering.md`, *A green verdict is
        // proven non-vacuous*). The zero is the whole of it — this gate read
        // the queue and ruled on what it held — so the fact is
        // {@link JUDGED_SET_EMPTY} and not a `skipped` claiming no judge ran
        // (`spec/chain.md`, *What a gate returns*).
        return {
          ok: true,
          message: "the queue names no entry, so it cites nothing",
          verdict: JUDGED_SET_EMPTY,
        };
      }
      const read = atRef(ctx, engine, ctx.commitSha);
      const verdicts = await Promise.all(
        queued.map(async (entry) => ({
          tag: entry.tag,
          verdict: await resolveCite(PerSchema.parse(entry.per), locus, read),
        })),
      );
      const unresolved = verdicts.flatMap(({ tag, verdict }) =>
        verdict.ok ? [] : [`${tag}: ${verdict.message}`],
      );
      if (unresolved.length > 0) {
        return refuse(
          `${unresolved.length} per cite(s) do not resolve`,
          unresolved,
        );
      }
      return { ok: true, message: `${queued.length} per cite(s) resolve` };
    },
  };
}

/**
 * The goal-rank gate's reason for a green that judged placement and not
 * provenance — the discriminant a chain keys on instead of re-reading the
 * message's English (`GateResult.verdict`, `src/Gate.ts`). Not `skipped`: the
 * placement leg ran, and a gate claiming it judged nothing would be as wrong
 * in the other direction.
 */
const PLACEMENT_ONLY = "placement-only";

/**
 * Why a gate that reads both ends of the span ruled with the base's artifact
 * unread: the leg that compares against it was not judged, and the commit
 * still landed — the discriminant a chain keys on instead of re-reading the
 * message's English (`GateResult.verdict`, `src/Gate.ts`).
 *
 * One value across every gate here, rather than one spelling each, so a chain
 * asking "was this judged against the base?" reads a single answer. Not
 * `skipped` on the gates that carry another leg: the legs that do not read the
 * base ran, and a gate claiming it judged nothing would be as wrong in the
 * other direction.
 */
const BASE_UNREADABLE = "base-unreadable";

/**
 * The goal rank's two rules, each read at the commit that could have broken
 * it (`spec/harness.md`, *The gates the discipline needs*): **only a root
 * `group` carries one**, and **only an inbox commit adds or changes one**.
 *
 * Neither is expressible one rung up. A declared field's validator is handed
 * its own value and nothing beside it, so placement — which needs `kind` and
 * `parent` off the same entry — and provenance — which needs the number the
 * span started from and the phase that moved it — are both out of the
 * schema's reach, and the hint beside that schema states what this enforces
 * (`entryExtension.ts`, {@link GOAL_RANK_FIELD}).
 *
 * **Placement is a biconditional, and that is the whole of "the only rank".**
 * A `work` or `step` entry carrying a rank is a producer ordering work by a
 * number nothing consults; a root `group` carrying none is a goal with no
 * place in the ordering, which is the one thing the number is for. Both are
 * refused, by one read of the same pair.
 *
 * **Provenance is why the gate exists at all.** The rank is the operator's
 * statement about which goal matters next, and every tick that reads the
 * queue is one invocation away from writing a number that looks exactly like
 * one the operator chose. Nothing downstream can tell them apart afterwards:
 * a self-set rank reads as instruction on every tick after, and the loop
 * starts steering itself. So the only commit that may move one is the slice
 * that drains the operator's records, and the phase this gate was built for
 * is the fact it decides on — no commit's shape is read for it
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * Wired to the queue's producers alone, which is where a rank can move at
 * all: build's fence admits no entry file.
 *
 * The commit's own listing is **parsed** through the engine, for `kind`'s
 * default ({@link GateEngine.parsePendingQueue}); the base's is read raw,
 * because the only two values that leg wants are `tag` and the rank, neither
 * of which carries a default, and a base the *current* extension refuses is
 * history rather than this commit's defect — the pending gate ahead of this
 * one is what holds the commit's own queue to the schema.
 *
 * **One leg cannot be judged under a relocated state root** and the verdict
 * states that on {@link PLACEMENT_ONLY} rather than reading as the green a
 * fully judged queue earns: the engine reads that queue off the disk at both
 * ends of the span, so the two listings are one and no rank can read as moved
 * (`readGatedQueue`, `src/pendingLedger.ts`). Placement still holds there,
 * for the reason the pending gate's schema leg does — the disk listing is the
 * queue the next tick reads.
 */
function goalRankGate(
  phaseName: string,
  engine: GateEngine,
  parse: QueueParse,
): Gate {
  /** Whether this phase is the one commit a rank may move on. */
  const drain = phaseName === INBOX_PHASE;
  /** The rank an entry carries, off the one spelling of the field's name. */
  const rankOf = (entry: { readonly [k: string]: unknown }): unknown =>
    entry[GOAL_RANK_FIELD];
  return {
    name: "goal rank",
    when: "afterCommit",
    async run(ctx) {
      const queue = await engine.readGatedQueue(ctx);
      if (queue.files === null) {
        return {
          ok: false,
          message: `${queue.rel} missing at ${short(ctx.commitSha)}`,
        };
      }
      const parsed = engine.parsePendingQueue(
        queue.files,
        parse.extension,
        parse.maxEntryDepth,
      );
      if (!parsed.ok) {
        // Normally the pending gate ahead of this one answers first. The arm
        // is still the refusal, not a pass-through: `entries` is empty on a
        // failed parse, and both legs below would read as green over nothing
        // (`.claude/rules/engineering.md`, *A green verdict is proven
        // non-vacuous*).
        return refuse(
          `${parsed.errors.length} entry file(s) do not parse at ${short(ctx.commitSha)}, so no rank in ${queue.rel} can be placed`,
          parsed.errors.map(
            (error) =>
              `${error.file}: ${error.path === "" ? "" : `${error.path}: `}${error.message}`,
          ),
        );
      }
      if (parsed.entries.length === 0) {
        // Spelled, never inherited: a drained queue holds no goal and no
        // rank, and reporting that as an ordinary judged green is the false
        // pass that hides longest. Both legs read the queue they were given
        // and ruled on what it held, so the zero is {@link JUDGED_SET_EMPTY}
        // rather than a `skipped` claiming neither ran (`spec/chain.md`,
        // *What a gate returns*).
        return {
          ok: true,
          message: `${queue.rel} names no entry, so it holds no goal to rank`,
          verdict: JUDGED_SET_EMPTY,
        };
      }

      const misplaced = parsed.entries.flatMap((entry: PendingEntry) => {
        const rank = rankOf(entry);
        // The engine's own reading of the two fields that decide a goal
        // (`isGoal`, `src/PendingSchema.ts`), not a third spelling of it
        // beside the queue's rows and the goals block.
        const goal = isGoal(entry);
        if (goal === (rank !== undefined)) return [];
        return [
          goal
            ? `${entry.tag}: a root \`group\` is a goal and carries a \`${GOAL_RANK_FIELD}\`; this one carries none`
            : `${entry.tag}: \`${GOAL_RANK_FIELD}\` \`${String(rank)}\` on a \`${entry.kind}\`${
                entry.parent === undefined
                  ? ""
                  : ` under \`${entry.parent}\``
              }, which is no goal`,
        ];
      });
      if (misplaced.length > 0) {
        return refuse(
          `${misplaced.length} entr${misplaced.length === 1 ? "y" : "ies"} in ${queue.rel} put the goal rank somewhere it is not a goal's; the rank orders the operator's goals, so one on anything else is a number nothing consults and a goal without one has no place in that order`,
          misplaced,
        );
      }

      const ranked = parsed.entries.filter(
        (entry: PendingEntry) => rankOf(entry) !== undefined,
      ).length;
      const placed = `${parsed.entries.length} entr${parsed.entries.length === 1 ? "y" : "ies"} placed, ${ranked} carrying a goal rank`;

      if (queue.dirRel === undefined) {
        // Provenance is unjudgeable here: the engine reads a relocated root's
        // queue off the disk at both ends of the span, so the two listings
        // are one and the leg below would report every rank unmoved whatever
        // this commit did (`readGatedQueue`, `src/pendingLedger.ts`).
        //
        // Placement *was* judged, above, so this is no skip — half of what
        // the gate names ran. `verdict` is the engine's declared discriminant
        // for why a gate ruled as it did (`GateResult.verdict`,
        // `src/Gate.ts`), which is where the unjudged half is stated: without
        // it this green reads as the one a fully judged queue earns, and only
        // the message's English separates them.
        return {
          ok: true,
          message: `${placed}; no rank can read as moved under a relocated state root, where both ends of the span are one disk listing`,
          verdict: PLACEMENT_ONLY,
        };
      }

      // The base's own listing, through the same engine read: `tag` and the
      // rank are all this leg wants, and a tag the base does not hold had no
      // rank there, which is what "added" is.
      const before = await engine.readGatedQueue({
        ...ctx,
        commitSha: ctx.baseSha,
      });
      const held = new Map<string, unknown>();
      const unread: string[] = [];
      for (const file of before.files ?? []) {
        const decoded = decode(file.raw);
        if (!decoded.ok) {
          unread.push(`${file.file}: ${decoded.why}`);
          continue;
        }
        const entry = decoded.value as Record<string, unknown>;
        held.set(String(entry.tag), rankOf(entry));
      }
      if (unread.length > 0) {
        // All-or-nothing over the base's directory, which is the engine's own
        // reading of a queue one of whose files did not resolve
        // (`parsePendingQueue`, `src/PendingSchema.ts`): what the readable
        // files held says nothing about the rank the unreadable one carried,
        // and a tag missing from a half-read map reads exactly like a tag
        // this commit ranked. So provenance goes unjudged, as it does under a
        // relocated root, and the base file is named — because the base is
        // trunk, and a refusal here would wall every producer commit off a
        // queue no tick could repair.
        return {
          ok: true,
          message: `${placed}; no rank can read as moved against ${before.rel} at ${short(ctx.baseSha)}, ${unread.length} of whose entry file(s) do not decode: ${unread.join("; ")}`,
          verdict: BASE_UNREADABLE,
        };
      }
      const moved = parsed.entries.flatMap((entry: PendingEntry) => {
        const now = rankOf(entry);
        const then = held.get(entry.tag);
        if (now === then) return [];
        return [
          then === undefined
            ? `${entry.tag}: ranked \`${String(now)}\` by this commit`
            : `${entry.tag}: \`${String(then)}\` -> \`${String(now)}\``,
        ];
      });
      if (moved.length > 0 && !drain) {
        return refuse(
          `${phaseName}'s commit moves ${moved.length} goal rank${moved.length === 1 ? "" : "s"}, which only ${INBOX_PHASE} may do; the rank is the operator's statement about which goal is next, and a tick that sets one hands itself an instruction every tick after reads as the operator's`,
          moved,
        );
      }

      return {
        ok: true,
        message:
          moved.length === 0
            ? `${placed}; this commit moves none`
            : `${placed}; ${moved.length} moved by ${phaseName}, which states them: ${moved.join("; ")}`,
      };
    },
  };
}

/**
 * One `blockedBy` edge as the queue states it: the entry that declares the
 * wait, and the tag it waits on.
 *
 * The pair is the unit because the rule below is about the pair — the same
 * blocker tag named by two entries is two edges, each written by whichever
 * commit wrote that entry's file, and a set keyed on the blocker alone could
 * not tell a new edge from one standing beside it.
 */
interface BlockerEdge {
  readonly tag: string;
  readonly blocker: string;
}

/** An edge as a set membership — the pair, in one key no tag can spell. */
const edgeKey = (edge: BlockerEdge): string => `${edge.tag}\u0000${edge.blocker}`;

/**
 * The `blockedBy` edges a listing states, and the tags it carries.
 *
 * Read raw, for the reason the `per` gate's listing is: the pending gate
 * ahead of both is what proves the commit's queue parses, and the only three
 * values this leg wants — a tag, a gate kind, and that gate's tags — carry no
 * default the engine's parse would fold in. The base's listing is read the
 * same way and for one more reason: a base the *current* extension refuses is
 * history rather than this commit's defect.
 *
 * A file whose bytes do not decode is **reported, never thrown out of**
 * ({@link decode}), because the two callers answer for it differently: at the
 * commit it is this commit's own defect and the gate refuses by name, and at
 * the base it leaves the standing set empty, which judges every edge rather
 * than excusing one on a listing this read could not name the edges of.
 */
function blockerEdges(files: readonly QueueFile[]): {
  readonly queued: Set<string>;
  readonly edges: BlockerEdge[];
  /** One line per file whose bytes did not decode — its name, and why. */
  readonly unreadable: string[];
} {
  const queued = new Set<string>();
  const edges: BlockerEdge[] = [];
  const unreadable: string[] = [];
  for (const file of files) {
    const decoded = decode(file.raw);
    if (!decoded.ok) {
      unreadable.push(`${file.file}: ${decoded.why}`);
      continue;
    }
    const entry = decoded.value as {
      tag?: unknown;
      gate?: { kind?: unknown; tags?: unknown } | null;
    };
    const tag = String(entry.tag);
    queued.add(tag);
    const gate = entry.gate;
    if (gate?.kind !== "blockedBy" || !Array.isArray(gate.tags)) continue;
    for (const blocker of gate.tags) edges.push({ tag, blocker: String(blocker) });
  }
  return { queued, edges, unreadable };
}

/**
 * A **new blocker resolves** (`spec/harness.md`, *The gates the discipline
 * needs*): a `blockedBy` tag a producer's commit adds names an entry the
 * queue carries at that commit.
 *
 * **Nothing else on the tree can say this.** A blocker absent from the queue
 * has shipped by design — that is how an edge clears at all, and why a
 * restored or relocated queue stays runnable (`spec/pending.md`,
 * *Pickability*) — so the dispatcher reads a dangling tag as settled and the
 * entry declaring it goes pickable with its wait silently dropped. The engine
 * reports the tags it could not resolve (`unresolvedBlockerTags`,
 * `src/selection.ts`), which is the fact; what no reader downstream can
 * recover is *which* of them shipped and which was never filed. Only the
 * commit that wrote the edge still holds that, which is why the check is here
 * and at no later point.
 *
 * **An edge already standing is never judged again**, and that is the whole
 * of the base read: a queue restored from an older tree, or relocated under a
 * new root, carries edges whose blockers shipped long ago, and a gate ruling
 * on the standing set would wall every tick off a queue no tick can repair
 * (`spec/harness.md`, *The gates the discipline needs*: no state of the queue
 * needs a hand edit).
 *
 * Wired to the producers alone, with the `per` gate and the goal-rank gate
 * and for the same reason: build's fence admits no entry file, so a build
 * commit adds no edge, could repair none, and refusing one would revert
 * delivered work over a queue defect the build never touched.
 */
function newBlockerGate(phaseName: string, engine: GateEngine): Gate {
  return {
    name: "new blocker resolves",
    when: "afterCommit",
    async run(ctx) {
      const queue = await engine.readGatedQueue(ctx);
      if (queue.files === null) {
        return {
          ok: false,
          message: `${queue.rel} missing at ${short(ctx.commitSha)}`,
        };
      }
      const { queued, edges, unreadable } = blockerEdges(queue.files);
      if (unreadable.length > 0) {
        // Normally the pending gate ahead of this one answers first, and the
        // arm is still the refusal rather than a pass-through: a file that
        // did not decode states edges this gate did not read, and the green
        // below would report a queue that stated none
        // (`.claude/rules/engineering.md`, *A green verdict is proven
        // non-vacuous*).
        return refuse(
          `${unreadable.length} entry file(s) in ${queue.rel} do not decode at ${short(ctx.commitSha)}, so the \`blockedBy\` edges this commit states cannot be read`,
          unreadable,
        );
      }
      if (edges.length === 0) {
        // Spelled, never inherited: a queue whose every gate is `open` states
        // no edge, and reporting that as an ordinary judged green is the
        // false pass that hides longest
        // (`.claude/rules/engineering.md`, *A green verdict is proven
        // non-vacuous*). The queue was read and every entry in it answered,
        // so the zero is {@link JUDGED_SET_EMPTY} and not a `skipped` — which
        // is what the relocated-root arm below, where no edge can be read at
        // all, carries instead (`spec/chain.md`, *What a gate returns*).
        return {
          ok: true,
          message: `${queued.size} entr${queued.size === 1 ? "y" : "ies"} in ${queue.rel} state no \`blockedBy\` edge`,
          verdict: JUDGED_SET_EMPTY,
        };
      }
      const stated = `${edges.length} \`blockedBy\` edge${edges.length === 1 ? "" : "s"} in ${queue.rel}`;

      if (queue.dirRel === undefined) {
        // Unjudgeable here: the engine reads a relocated root's queue off the
        // disk at both ends of the span, so the two listings are one and
        // every edge below would read as already standing whatever this
        // commit wrote (`readGatedQueue`, `src/pendingLedger.ts`).
        //
        // This gate judges one thing, and it judged none of it, so the fact
        // is `skipped` — a green without it claims the judge ran
        // (`GateResult.skipped`, `src/Gate.ts`), and the edges the message
        // counts would read as edges this gate cleared.
        return {
          ok: true,
          message: `${stated}; no edge can read as new under a relocated state root, where both ends of the span are one disk listing`,
          skipped: "no edge can be told from a standing one under a relocated state root",
        };
      }

      // The base's own listing, through the same engine read. A base holding
      // no readable queue held no edge, which is what the first commit to
      // create the queue meets — and the direction that cannot pass silently:
      // an unreadable base judges every edge rather than excusing one.
      const before = await engine.readGatedQueue({
        ...ctx,
        commitSha: ctx.baseSha,
      });
      const base = blockerEdges(before.files ?? []);
      // All-or-nothing over the base's directory, in the direction that
      // cannot pass silently: a file that did not decode held edges this read
      // cannot name, so nothing is excused as standing on a half-read
      // listing. The exemption is the whole of what the base is read for, so
      // losing it refuses nothing the commit's own queue has not earned — an
      // edge the gate then names is repairable in the tree the commit holds,
      // which is where plan writes.
      const baseUnread =
        base.unreadable.length === 0
          ? ""
          : `; ${base.unreadable.length} entry file(s) in ${before.rel} do not decode at ${short(ctx.baseSha)}, so no edge reads as already standing: ${base.unreadable.join("; ")}`;
      const standing = new Set<string>(
        base.unreadable.length > 0 ? [] : base.edges.map(edgeKey),
      );
      const added = edges.filter((edge) => !standing.has(edgeKey(edge)));
      const dangling = added.filter((edge) => !queued.has(edge.blocker));
      if (dangling.length > 0) {
        return refuse(
          `${phaseName}'s commit adds ${dangling.length} \`blockedBy\` edge${dangling.length === 1 ? "" : "s"} naming an entry ${queue.rel} does not carry at ${short(ctx.commitSha)}; a blocker the queue does not hold reads as shipped, so the entry waiting on it goes pickable with its wait dropped and nothing downstream can tell the typo from the delivery${baseUnread}`,
          dangling.map(
            (edge) =>
              `${edge.tag}: \`blockedBy\` names \`${edge.blocker}\`, which no entry of the queue carries`,
          ),
        );
      }
      return {
        ok: true,
        message:
          (added.length === 0
            ? `${stated}; this commit adds none`
            : `${stated}; ${added.length} added by this commit resolve: ${added.map((edge) => `${edge.tag} -> ${edge.blocker}`).join("; ")}`) +
          baseUnread,
        // Both listings were read and the added set they name is empty — a
        // queue whose every stated edge was already standing — so the zero is
        // the judge's own and says so, exactly as the edgeless arm's green
        // does ({@link JUDGED_SET_EMPTY}, `spec/chain.md`, *What a gate
        // returns*). Only a base read whole can empty this set: a half-read
        // one excuses no standing edge, so it widens the set to every edge
        // the queue states, and a green over those is what
        // {@link BASE_UNREADABLE} reports
        // (`.claude/rules/engineering.md`, *A green verdict is proven
        // non-vacuous*).
        ...(added.length === 0
          ? { verdict: JUDGED_SET_EMPTY }
          : baseUnread === ""
            ? {}
            : { verdict: BASE_UNREADABLE }),
      };
    },
  };
}

/**
 * The cursor this gate reads the spec against, named once: the derive slice's
 * own, which is the only cursor that says what has already been derived.
 *
 * The field is named and nothing else about it is: which file holds it comes
 * off the cursor table ({@link cursorSlice}, `planState.ts`), and the value
 * inside that file comes off the same table through {@link judgeSliceState} —
 * so a cursor the schemas rename moves this gate with it rather than leaving
 * it reading a field nothing writes (`.claude/rules/engineering.md`, *Derived
 * state is computed, never restated beside its source*).
 */
const DERIVE_CURSOR: CursorField = "derivedThrough";

/**
 * The derive cursor as the gated commit's own tree holds it, or the words the
 * read failed with.
 *
 * Read at the commit rather than off a disk this gate could name: the state
 * root a gate holds is the primary checkout's, and the tree an `afterCommit`
 * gate judges is a worktree of its own (`GateSite.flumeDir`, `src/Gate.ts`).
 * The drain writes no sibling's state file, so the value at the commit is the
 * value the tick read.
 *
 * **Every way it can fail is a value, never a throw.** The slice that owns it
 * may have written no file yet, the bytes may not decode, and the artifact may
 * not be that slice's shape — the last of which is a throw out of the judge
 * ({@link judgeSliceState}). All three are one fact to the caller, which tells
 * no section's derivation state apart and says so in the words the read
 * failed with, rather than throwing a trunk-side defect this commit neither
 * wrote nor can repair out of a gate run
 * (`spec/harness.md`, *The gates the discipline needs*).
 */
async function deriveCursorAt(
  ctx: GateContext,
  engine: GateEngine,
  stateRootRel: string,
): Promise<{ readonly sha: string } | { readonly why: string }> {
  const slice = cursorSlice(DERIVE_CURSOR);
  const path = planStatePath(stateRootRel, slice);
  const raw = await engine.git.readFileAtRef(ctx.repoRoot, ctx.commitSha, path);
  if (raw === null) {
    return { why: `${path} is absent from ${short(ctx.commitSha)}` };
  }
  const decoded = decode(raw);
  if (!decoded.ok) {
    return {
      why: `${path} does not decode as JSON at ${short(ctx.commitSha)}: ${decoded.why}`,
    };
  }
  try {
    const judged = judgeSliceState(
      slice,
      { parsed: decoded.value, locus: `${path} at ${short(ctx.commitSha)}` },
      undefined,
    );
    const cursor = judged.cursors.find(
      (step) => step.field === DERIVE_CURSOR,
    );
    return cursor === undefined
      ? { why: `${path} at ${short(ctx.commitSha)} carries no \`${DERIVE_CURSOR}\`` }
      : { sha: cursor.value };
  } catch (err) {
    return { why: `${path} is not the ${slice} slice's shape: ${thrownMessage(err)}` };
  }
}

/** One queued entry as this gate reads it: its tag, and the `per` it cites. */
interface CitingEntry {
  readonly tag: string;
  readonly per: unknown;
}

/**
 * The tags a listing carries and, for each, the `per` it states.
 *
 * Read raw for the reason the `per` gate's and the new-blocker gate's listings
 * are: the pending gate ahead of all three proves the commit's queue parses,
 * and neither value this leg wants carries a default the engine's parse would
 * fold in. A file whose bytes do not decode is reported rather than thrown
 * out of ({@link decode}), because the two ends answer for it differently —
 * at the commit it is this commit's own defect, and at the base it leaves the
 * standing set empty, which judges every entry rather than excusing one on a
 * listing this read could not name the tags of.
 */
function citingEntries(files: readonly QueueFile[]): {
  readonly entries: CitingEntry[];
  /** One line per file whose bytes did not decode — its name, and why. */
  readonly unreadable: string[];
} {
  const entries: CitingEntry[] = [];
  const unreadable: string[] = [];
  for (const file of files) {
    const decoded = decode(file.raw);
    if (!decoded.ok) {
      unreadable.push(`${file.file}: ${decoded.why}`);
      continue;
    }
    const entry = decoded.value as { tag?: unknown; per?: unknown };
    entries.push({ tag: String(entry.tag), per: entry.per });
  }
  return { entries, unreadable };
}

/**
 * **A spec commit has one deriver** (`spec/harness.md`, *Plan state as
 * declared state*): the drain files no entry whose work is deriving a spec
 * section changed past the derive cursor, because derive files that entry
 * itself and in a wave the two run side by side without seeing each other's
 * output. Two producers deriving one ruling file under one tag, and the second
 * merge conflicts and loses its whole tick.
 *
 * **Nothing else on the tree can say this.** The folding rule the drain's own
 * prompt carries folds only what is already on the tip, and a sibling slice's
 * output is not — the two commits exist at once and neither listing holds the
 * other. By the time the collision is visible it is a merge conflict, which is
 * a tick spent rather than a message anyone reads.
 *
 * The work is told apart from **the cursor and git's history of the section**,
 * never from the record's wording: an entry whose cited section reads
 * differently at the cursor than in the tree the tick worked from is a section
 * derive has not walked yet, and so derive's to file
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). The compare is
 * the cite resolver's own, so the section this gate reads is exactly the
 * section the `per` gate resolved and the build prompt will render
 * ({@link resolveCite}).
 *
 * **An entry the drain amends is not added**, and stays the drain's to fold:
 * the whole of the base read is telling a tag this commit filed from one
 * already standing, exactly as the new-blocker gate tells a new edge from a
 * standing one.
 *
 * **Only a cite inside the declared spec locus is judged.** The cursor is
 * drawn past the locus and nothing else (`deriveWindow.ts`), so the
 * narrowing is read before the cursor and both arms rule on what it leaves.
 * What refusing an off-locus entry would cost the drain is argued where the
 * narrowing is held: `tests/harnessGates.test.ts`'s "the one-deriver gate
 * admits an added entry whose per cite names a declared posture page changed
 * past the derive cursor" for the compare, and "a one deriver green over an
 * unread cursor and every added cite off the spec locus states the zero in
 * verdict" for the arm below.
 *
 * **A cursor the gate cannot read refuses the whole locus.** Absent because
 * derive has walked nothing yet, or present and undecodable, it tells no
 * section apart — so in the window where the drain knows least it may file no
 * spec-locus entry at all, and every other added entry still files. The
 * refusal names the read's own failure, and the record it holds back routes
 * into the commit body as derive's, which is where the compare's own refusal
 * sends one.
 *
 * Wired to the drain alone. The rule is about the slice that routes records:
 * derive's whole job is filing these entries, and the sweep's own reads are
 * not the drain's.
 */
function oneDeriverGate(declaration: Declaration, engine: GateEngine): Gate {
  const locus = citeLocus(declaration);
  return {
    name: "one deriver",
    when: "afterCommit",
    async run(ctx) {
      const queue = await engine.readGatedQueue(ctx);
      if (queue.files === null) {
        return {
          ok: false,
          message: `${queue.rel} missing at ${short(ctx.commitSha)}`,
        };
      }
      const stateRootRel = ctx.stateRootRel;
      if (queue.dirRel === undefined || stateRootRel === undefined) {
        // Unjudgeable here, in both directions at once: the engine reads a
        // relocated root's queue off the disk at both ends of the span, so no
        // entry can read as added, and a state root outside the repository
        // carries the derive cursor in no commit's tree
        // (`readGatedQueue`, `src/pendingLedger.ts`). This gate judges one
        // thing and would judge none of it, so the fact is `skipped` — a
        // green without it claims the judge ran (`GateResult.skipped`,
        // `src/Gate.ts`).
        return {
          ok: true,
          message:
            "no entry can read as added and no cursor as committed under a relocated state root, where both ends of the span are one disk listing",
          skipped: "the state root is outside the commit's own tree",
        };
      }

      const { entries, unreadable } = citingEntries(queue.files);
      if (unreadable.length > 0) {
        // Normally the pending gate ahead of this one answers first, and the
        // arm is still the refusal rather than a pass-through: a file that did
        // not decode states a cite this gate did not read, and the green below
        // would report a commit that added none
        // (`.claude/rules/engineering.md`, *A green verdict is proven
        // non-vacuous*).
        return refuse(
          `${unreadable.length} entry file(s) in ${queue.rel} do not decode at ${short(ctx.commitSha)}, so the cites this commit added cannot be read`,
          unreadable,
        );
      }

      // The base's own listing, through the same engine read. A base holding
      // no readable queue held no tag, which is what the first commit to
      // create the queue meets — and an entry file there that did not decode
      // excuses nothing, in the direction that cannot pass silently: what the
      // readable files held says nothing about the tag the unreadable one
      // carried, and a tag missing from a half-read listing reads exactly
      // like one this commit filed. The exemption is the whole of what the
      // base is read for, so losing it refuses nothing the commit's own queue
      // has not earned — the entry this gate then names is repairable in the
      // tree the commit holds, which is where plan writes.
      const before = await engine.readGatedQueue({
        ...ctx,
        commitSha: ctx.baseSha,
      });
      const base = citingEntries(before.files ?? []);
      const baseUnread =
        base.unreadable.length === 0
          ? ""
          : `; ${base.unreadable.length} entry file(s) in ${before.rel} do not decode at ${short(ctx.baseSha)}, so no entry reads as already standing: ${base.unreadable.join("; ")}`;
      const standing = new Set<string>(
        base.unreadable.length > 0 ? [] : base.entries.map((e) => e.tag),
      );
      const added = entries.filter((entry) => !standing.has(entry.tag));
      if (added.length === 0) {
        // Spelled, never inherited: a drain that routed every record to a
        // question, to a debt line or to an amendment adds no entry, and
        // reporting that as an ordinary judged green is the false pass that
        // hides longest (`.claude/rules/engineering.md`, *A green verdict is
        // proven non-vacuous*). Both listings were read and the added set
        // they name is empty, so the zero is {@link JUDGED_SET_EMPTY} rather
        // than a `skipped` claiming no judge ran (`spec/chain.md`, *What a
        // gate returns*) — and it takes the field over
        // {@link BASE_UNREADABLE}, whose own message rides along: a half-read
        // base can only widen this set, and it widened it to nothing.
        return {
          ok: true,
          message: `${entries.length} entr${entries.length === 1 ? "y" : "ies"} in ${queue.rel}; this commit adds none, so no added entry has a section to judge${baseUnread}`,
          verdict: JUDGED_SET_EMPTY,
        };
      }
      const states = `${added.length} entr${added.length === 1 ? "y" : "ies"} added to ${queue.rel} by this commit`;

      // The added entries this gate rules on at all, narrowed before the
      // cursor is read because the unread arm below rules on exactly this
      // set: a cite outside the locus names a page no derive tick walks, so
      // whether the cursor reads says nothing about it.
      const onLocus = added.flatMap((entry) => {
        const cite = PerSchema.parse(entry.per);
        return matchesAny(cite.path, [...locus.specLocus])
          ? [{ tag: entry.tag, cite }]
          : [];
      });

      const cursor = await deriveCursorAt(ctx, engine, stateRootRel);
      if (!("sha" in cursor)) {
        // A cursor absent because derive has walked nothing yet, or present
        // and undecodable, leaves no section told apart — so every cite in
        // the locus is one this commit cannot show is not derive's, and the
        // refusal is over the whole of that set, naming the read's own words
        // as the reason (`spec/harness.md`, *Plan state as declared state*).
        // Nothing is walled: a record this holds back routes into the commit
        // body as derive's, exactly as one the compare refuses does.
        if (onLocus.length > 0) {
          return refuse(
            `${ctx.phaseName}'s commit files ${onLocus.length} entr${onLocus.length === 1 ? "y" : "ies"} citing the spec locus while \`${DERIVE_CURSOR}\` cannot be read, so no section reads as one derive has walked: ${cursor.why} — drain the record into the commit body as derive's, and say in the body that the cursor was unread`,
            onLocus.map(
              ({ tag, cite }) =>
                `${tag}: "${cite.section}" in ${cite.path}, with no cursor to tell a section derive has walked from one it has not`,
            ),
          );
        }
        // Read and narrowed to nothing, which is the same judge that ran over
        // an empty set under a cursor that does read: the cite is off the
        // locus either way ({@link JUDGED_SET_EMPTY}, `spec/chain.md`, *What
        // a gate returns*).
        return {
          ok: true,
          message: `${states}, none of them citing the spec locus, so none needs the \`${DERIVE_CURSOR}\` this commit does not say: ${cursor.why}${baseUnread}`,
          verdict: JUDGED_SET_EMPTY,
        };
      }

      const walked = atRef(ctx, engine, cursor.sha);
      const read = atRef(ctx, engine, ctx.baseSha);
      /** One line per added entry whose section derive has not walked. */
      const derivers: string[] = [];
      /** One line per added entry this gate could not place either side. */
      const unjudged: string[] = [];
      let judged = 0;
      for (const { tag, cite } of onLocus) {
        const now = await resolveCite(cite, locus, read);
        if (!now.ok) {
          // The `per` gate ahead of this one resolves every cite at the
          // commit, and the drain's fence admits no spec path — so a cite
          // that will not resolve in the tree the tick worked from is a
          // section this gate has nothing to compare against, rather than a
          // second refusal over the one that gate already owns.
          unjudged.push(`${tag}: ${now.message} at ${short(ctx.baseSha)}`);
          continue;
        }
        judged += 1;
        const then = await resolveCite(cite, locus, walked);
        if (!then.ok) {
          derivers.push(
            `${tag}: "${cite.section}" in ${cite.path} does not resolve at ${short(cursor.sha)} (${then.message}), so the section arrived past the cursor`,
          );
          continue;
        }
        if (then.text !== now.text) {
          derivers.push(
            `${tag}: "${cite.section}" in ${cite.path} reads differently at ${short(cursor.sha)} than at ${short(ctx.baseSha)}`,
          );
        }
      }
      const aside =
        (unjudged.length === 0
          ? ""
          : `; ${unjudged.length} added entr${unjudged.length === 1 ? "y" : "ies"} whose cite does not resolve in the tree this tick worked from: ${unjudged.join("; ")}`) +
        baseUnread;

      if (derivers.length > 0) {
        return refuse(
          `${ctx.phaseName}'s commit files ${derivers.length} entr${derivers.length === 1 ? "y" : "ies"} deriving a spec section changed past \`${DERIVE_CURSOR}\` ${short(cursor.sha)}; derive files that entry itself and the two slices run in one wave without seeing each other's output, so both file under one tag and the second merge conflicts and loses its whole tick — drain the record into the commit body as derive's, and file a question for a point the section does not rule${aside}`,
          derivers,
        );
      }
      return {
        ok: true,
        message: `${states}, ${judged} citing the spec locus and none of them deriving a section changed past \`${DERIVE_CURSOR}\` ${short(cursor.sha)}${aside}`,
        // The added set was read and narrowed — a cite outside the spec locus
        // names a page no derive tick walks — so a green over none of it is a
        // judge that ran and ruled on nothing, and says so
        // ({@link JUDGED_SET_EMPTY}, `spec/chain.md`, *What a gate returns*).
        // The zero takes the field where the base's own half-read holds too:
        // a section this gate never compared is the stronger fact about what
        // it judged, and either way the message carries both.
        ...(judged === 0
          ? { verdict: JUDGED_SET_EMPTY }
          : unjudged.length === 0 && baseUnread === ""
            ? {}
            : { verdict: BASE_UNREADABLE }),
      };
    },
  };
}

/**
 * Records are one file each (`spec/harness.md`, *Records as one file each*),
 * and the two rules that are not layout hold at the commit: a build tick
 * touches only a note its own tag names — whichever kind, since the kind is
 * the directory and the chain is what reads it — and a plan slice drains
 * records rather than writing one. A written record opens with a title line.
 *
 * Build's continuing note is held here like the other two even though no
 * drain lists it (`recordOrNoteGlobs`, `layout.ts`): what this gate
 * stands between is two ticks writing one file, and that is a property of the
 * path rather than of who reads it afterwards.
 *
 * **The byte cap is not this gate's** (`spec/harness.md`, *The gates the
 * discipline needs*). What this gate reverts is what protects the tree — two
 * ticks writing one file, a slice writing into a queue it only drains. A
 * record's length is a shape rule on a prose channel, so it refuses the
 * prose and not the code it rode in with: an over-cap record ships with its
 * entry and the drain that reads it names the overrun
 * (`renderRecords`, `harness/inboxWindow.ts`).
 *
 * The layout itself is composed from `layout.ts`, never re-spelled: a
 * directory renamed there moves this gate with it rather than leaving it
 * guarding a path nobody writes.
 *
 * Written and drained are told apart by asking for the record's bytes at the
 * commit — absent is deleted — so the gate reads the same span every sibling
 * gate does, and the text it judges is the text that landed.
 *
 * **A commit that finishes its entry takes the entry's continuation with
 * it.** A continuing note is addressed to the next tick on that one entry,
 * and no drain lists it, so a completing commit that leaves it standing
 * leaves a file behind that outlives the entry it described and that nothing
 * downstream will ever read (`spec/harness.md`, *A tick puts work down*).
 * That is refused here, naming the path, rather than proceeding over it
 * (`.claude/rules/engineering.md`, *Loud or nothing*). Which commits the
 * refusal reaches is the chain's put-down predicate's to say and not a rule
 * re-spelled here: a tick that wrote a continuation, or parked, said so, and
 * the note it left is addressed to the tick that comes after it.
 *
 * **A record names only steps its own entry carries.** A session on a
 * step-bearing entry says which steps it finished in the record it writes, and
 * the ship predicate removes exactly those (`chain.ts`); a tag the entry does
 * not carry is a misspelling, and the predicate's answer to one is to ship
 * nothing — silently, and read from the outside as a session that finished
 * nothing. So it is refused here instead, naming the tag and the steps the
 * entry has (`spec/harness.md`, *A tick puts work down*). Read through the
 * same parse the predicate reads (`namedSteps`, `putDown.ts`): a second
 * spelling beside this gate would admit exactly the lines the ship cannot see.
 *
 * The steps themselves are the span's, off {@link GateContext.assignment}: the
 * selection that pulled the entry already walked the queue for them, and the
 * engine reports that walk as one value with the entry it scoped this
 * session's fence from — so there is no entry here without its steps to rule
 * on, and a descent would rediscover a fact the gate was handed —
 * and rediscover it from a listing that may not read at the gated commit at
 * all (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*). What a record may name therefore survives a queue
 * missing or unparseable under the commit being judged, and the ordinary
 * build commit reads no ledger for it.
 */
function recordsGate(
  engine: GateEngine,
  putDown: PutDownPredicate,
): Gate {
  return {
    name: "records",
    when: "afterCommit",
    async run(ctx) {
      if (ctx.stateRootRel === undefined) {
        return {
          ok: true,
          message: "the state root is outside the repository",
          skipped: "no path in a commit can be a record under a relocated state root",
        };
      }
      // The engine reports the offset in git's alphabet, which is the one
      // `ctx.touchedPaths` speaks, so the directory globs and the note path
      // below are built from it straight (`computeStateRootRel`,
      // `src/paths.ts`).
      const stateRoot = ctx.stateRootRel;
      // What a record or a build note *is*, off the layout's own globs rather
      // than a prefix rule spelled here: the matcher's `*` stops at the
      // separator, so `inbox` cannot claim `inbox-archive`, and the notes
      // directory cannot claim the parked or the continuing one nested inside
      // it — which is the distinction the park predicate then reads
      // (`recordOrNoteGlobs`, `layout.ts`). Build's note homes are in the set
      // as well as the drained queues: a continuation is no drain's, and a
      // gate reading the queues alone would leave the one home a tick can
      // write another tick's tag into unjudged.
      const globs = recordOrNoteGlobs(stateRoot);
      const touched = ctx.touchedPaths.filter((path) => matchesAny(path, globs));

      const isBuild = ctx.phaseName === BUILD_PHASE;
      // The tick's own notes, one per kind: which of them it wrote is the
      // tick's own verdict and the chain's to read (`chain.ts`), so what this
      // holds is only that whichever it wrote carries *its* tag.
      const assignment = ctx.assignment;
      const entry = assignment?.entry;
      // The entry's continuation, on the one commit that has to take it: a
      // build commit this span's own predicate reads as finishing the entry.
      // `repoRoot` is the tick's worktree under `afterCommit`, which is the
      // tree that commit left behind.
      const finishing =
        isBuild &&
        entry !== undefined &&
        putDown(entry, {
          touched: ctx.touchedPaths,
          tree: ctx.repoRoot,
        }) === undefined
          ? continuingNotePath(stateRoot, entry.tag)
          : undefined;
      if (touched.length === 0 && finishing === undefined) {
        return {
          ok: true,
          message: "the commit touches no record",
          skipped: "no record in the gated span",
        };
      }

      const own =
        isBuild && entry ? notePaths(stateRoot, entry.tag) : undefined;
      const problems: string[] = [];
      /** Each step tag a record this commit wrote names, with the record. */
      const named: { path: string; tag: string }[] = [];
      let written = 0;
      for (const path of touched) {
        if (isBuild && !own?.includes(path)) {
          problems.push(
            `${path}: a build tick touches only ${own?.join(" or ") ?? "its own note (no entry on this tick)"}`,
          );
          continue;
        }
        const text = await engine.git.readFileAtRef(
          ctx.repoRoot,
          ctx.commitSha,
          path,
        );
        // Absent at the commit is a record drained, which is what a plan
        // slice is for and what a build tick's own note may also be.
        if (text === null) continue;
        if (!isBuild) {
          problems.push(`${path}: a plan slice drains records, never writes one`);
          continue;
        }
        written += 1;
        if (!/^# \S/.test(text)) {
          problems.push(`${path}: first line is not a "# title"`);
        }
        // Every kind, the park included: a park ships nothing whatever its
        // note lists, but a tag no entry carries is a misspelling wherever it
        // is written, and the tick that wrote it is the one that can fix it.
        for (const tag of namedSteps(text)) named.push({ path, tag });
      }
      // Read at the commit like every other record here: standing means the
      // commit carries the note, never that the worktree happens to.
      const standing =
        finishing !== undefined &&
        (await engine.git.readFileAtRef(
          ctx.repoRoot,
          ctx.commitSha,
          finishing,
        )) !== null;
      if (standing) {
        problems.push(
          `${finishing}: the entry's continuing note still stands at a commit that finishes the entry — the note leaves with the tick that completes it`,
        );
      }

      if (named.length > 0 && assignment !== undefined) {
        // The entry and its steps arrive as one value, an undecomposed entry
        // stating the empty list (`GateContext.assignment`, `src/Gate.ts`), so
        // a span that named the entry is a span that answered what it carries:
        // the empty list here is "no steps" and never "unreported", and the
        // tags below are judged rather than refused wholesale.
        const carries = assignment.steps.map((step) => step.tag);
        for (const { path, tag } of named) {
          if (carries.includes(tag)) continue;
          problems.push(
            `${path}: names \`${tag}\` as finished, which is no step of ${assignment.entry.tag}` +
              (carries.length === 0
                ? ` — the entry carries no steps, so it names none`
                : ` — it carries ${carries.join(", ")}`),
          );
        }
      }

      if (problems.length > 0) {
        return refuse(`${problems.length} record problem(s)`, problems);
      }
      const carried =
        finishing === undefined
          ? ""
          : `, no continuing note standing at ${short(ctx.commitSha)}`;
      const steps =
        named.length === 0
          ? ""
          : `, ${named.length} step(s) named finished: ${named.map((n) => n.tag).join(", ")}`;
      return {
        ok: true,
        message: `${touched.length} record(s) touched, ${written} written${carried}${steps}`,
      };
    },
  };
}

/**
 * The commit is the tick's whole output. A tracked path modified or deleted
 * and left uncommitted, or a file created inside the phase's fence and never
 * added, is work the worktree's teardown discards while the verdict reads
 * merged — so it is refused at the commit, naming the paths, rather than
 * vanishing quietly (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * An untracked file **outside** the fence is not the tick's to have written
 * and is left alone; a tracked one is residue wherever it sits, because the
 * tick is what dirtied it.
 *
 * **The status walk is the engine's, not this gate's.** What git printed
 * about a path is a fact the engine already decodes to name a tick's
 * uncommitted tracked edits, so it arrives on `engine.git.statusRecords`
 * rather than being re-derived from a second `git status` here
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*) — which is also why this module still shells out for
 * nothing. The decode is the part a copy gets wrong: porcelain v1 wraps any
 * path carrying a space, a control character, or a non-ASCII byte in double
 * quotes with the offending bytes escaped, and a quoted spelling matches no
 * fence glob, so an untracked file the tick was meant to commit would read
 * as out-of-fence and this gate would pass over the very discard it exists
 * to refuse.
 *
 * What stays the gate's is the **verdict**: which codes are residue, and
 * which untracked paths the fence makes this tick's to answer for.
 *
 * `afterCommit` only: `repoRoot` is the tick's own worktree there, and the
 * trunk after a merge holds nothing of the agent's to read.
 */
function cleanTreeGate(
  writablePaths: readonly string[],
  engine: GateEngine,
): Gate {
  const fence = [...writablePaths];
  return {
    name: "clean-tree",
    when: "afterCommit",
    async run(ctx) {
      const left: string[] = [];
      for (const { code, path } of await engine.git.statusRecords(
        ctx.repoRoot,
      )) {
        if (code === "??" && !matchesAny(path, fence)) continue;
        left.push(`${path} (${code.trim()})`);
      }
      if (left.length === 0) {
        return { ok: true, message: "worktree clean after the commit" };
      }
      return refuse(
        `${left.length} path(s) left uncommitted in the worktree; the commit is the tick's whole output`,
        left,
      );
    },
  };
}

/**
 * What one cursor's move across the gated span is: a step forward, a repair
 * of a value the gated commit's history no longer holds, or the clause that
 * refuses it.
 *
 * Three answers rather than a boolean because the admitted repair is a
 * verdict the tick is told about: it is not the step the bound normally reads
 * and a green that said "stepped forward" would be the gate narrating a move
 * nobody made (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 */
type CursorMove =
  | { readonly kind: "forward" }
  | { readonly kind: "repair" }
  | { readonly kind: "refused"; readonly clause: string };

/**
 * One cursor's move judged from the value the tick read to the value its
 * commit carries — the second half of this gate's own bound
 * (`spec/harness.md`, *The gates the discipline needs*).
 *
 * **A value the gated commit's history does not hold has no forward.** A
 * history rewrite leaves a cursor on a line the tip abandoned, and every sha
 * a tick could then write fails a descendant-of-`before` read: the slice
 * reverts on every tick it runs until an operator resets the file, which is
 * the state no gate may leave a consumer in (`spec/harness.md`: no state of
 * the queue needs a hand edit). So the forward leg gives way there to a
 * bound — the merge-base of the abandoned value and the tip, or an ancestor
 * of it — which is the last commit both histories share and therefore the
 * newest value covering no span the cursor skipped. A repair past it would
 * step the slice over commits no tick derived, and is refused naming that
 * bound.
 *
 * **Read as two ancestry probes, never as a merge-base sha.** A value that is
 * an ancestor of both the abandoned value and the gated commit is an ancestor
 * of their merge-base, and the gate already asks the second half for every
 * cursor it judges — so the bound costs one probe and this module keeps its
 * promise to spawn nothing of its own. The window that renders the refusal is
 * where the sha itself is named, because that is where a tick reads what to
 * write (`offLineCursorRefusal`, `cursorWindow.ts`).
 *
 * **Histories sharing no commit admit no repair**, and need no arm of their
 * own: nothing is an ancestor of two unrelated roots, so every value fails
 * the bound and the clause below is what the tick is handed.
 *
 * The forward probe runs first, which is the ordering a settled tree pays
 * for: a cursor that stepped forward within its own history is one probe, and
 * only a move that failed it reads the two that tell a step back from a
 * repair.
 */
async function judgeCursorMove(
  engine: GateEngine,
  ctx: GateContext,
  field: string,
  before: string,
  value: string,
): Promise<CursorMove> {
  if (await engine.git.isAncestor(ctx.repoRoot, before, value)) {
    return { kind: "forward" };
  }
  if (await engine.git.isAncestor(ctx.repoRoot, before, ctx.commitSha)) {
    return {
      kind: "refused",
      clause: `${field} ${short(before)} -> ${short(value)} is not a step forward: ${short(value)} is not a descendant of the value the tick read at ${short(ctx.baseSha)}`,
    };
  }
  if (await engine.git.isAncestor(ctx.repoRoot, value, before)) {
    return { kind: "repair" };
  }
  return {
    kind: "refused",
    clause: `${field} ${short(before)} -> ${short(value)} is no repair the bound admits: the gated commit ${short(ctx.commitSha)} does not hold ${short(before)}, so the bound is the merge-base of ${short(before)} and ${short(ctx.commitSha)} — the last commit both histories hold — or an ancestor of it, and ${short(value)} is past it`,
  };
}

/**
 * Every slice's state file moves **only as that slice's own invariants
 * allow**, read as a rule over the file at the base and at the commit
 * (`spec/harness.md`, *The gates the discipline needs*).
 *
 * **One check is this gate's own**, made over every declared cursor whatever
 * slice holds it and whatever that slice's schema makes of it: an ancestor of
 * the gated commit, and a descendant of the value the tick read before it —
 * or, where that value is one the gated commit's history does not hold, the
 * bound the forward leg gives way to there ({@link judgeCursorMove}). A
 * cursor the commit's own state leaves absent — one its slice declares
 * optional, where absence is a state — names no git object, so it reaches
 * this loop as no step at all and the rest of that slice's cursors are judged
 * beside it (`planState.ts`, `judgeSliceState`). Whether that absence is a
 * loss is the slice's own rule to say, which is the half below.
 *
 * **Every other invariant rides the table, never this gate.** Each slice's
 * rules sit beside its accessors — `SLICE_STATE_RULES` (`planState.ts`) —
 * which is the set, and nothing this gate writes names one of them — not
 * this comment, and not the refusal it hands back, which states how many
 * clauses it carries and the one check above, leaving each clause's own
 * wording to the lines under it. A slice's invariant arrives at a table that
 * exists, and a roster in either place would be a second copy the next rule
 * forgets to join (`.claude/rules/engineering.md`, *Derived state is
 * computed, never restated beside its source*). A slice that states
 * no rule of its own is left held to the two ancestry halves alone, and
 * judging one named field here would be a branch on a single instance inside
 * machinery already generic over the type (`.claude/rules/engineering.md`,
 * *The fix lands at the mechanism*).
 *
 * A rule reads the **pair**, not the step: a tick that rewrites its own state
 * without moving a cursor is exactly the tick a rule keyed on a changed
 * cursor value passes over, and it is also the tick that can drop state no
 * later tick re-derives. What a rule may not do is refuse that rewrite
 * itself, which is why the table is handed both ends rather than the
 * commit's alone.
 *
 * Both halves fail the same silent way and that is why they are gated. A
 * cursor stepped past commits no tick did that slice's work over does not red
 * anything — the slice simply never opens on the span that was skipped, every
 * tick after, and the window it renders looks exactly like a quiet tree. A
 * cursor stepped *backwards*, or sideways onto a sha this commit cannot
 * reach, re-derives history or names a window the next tick cannot draw at
 * all. Neither is recoverable by reading the artifact, because the artifact
 * reads as plan state either way (`.claude/rules/engineering.md`, *Loud or
 * nothing*) — which is the same reason a slice's own losses are refused at
 * the table rather than left for a reader to spot.
 *
 * **Both refs the gate reads are ones the commit already carries.** The
 * commit's state is at `ctx.commitSha`; the pre-commit state is at
 * `ctx.baseSha`, the tick's own branch point as the engine reported it — not
 * `HEAD^`, which names a sibling commit of the same span the moment a tick
 * writes two. Absent at the base is a state root with no artifact yet, which
 * every window reads as "run": there is no prior state to judge a move
 * against, so the rules and the descendant half are not reached and the
 * ancestor half still is.
 *
 * **A base artifact that does not decode is read the same way, and says so**
 * on {@link BASE_UNREADABLE}: the base is trunk and this commit is what moves
 * it, so a refusal would wall every plan commit off a file no tick could
 * repair (`spec/harness.md`, *The gates the discipline needs*: no state of
 * the queue needs a hand edit). The commit's own artifact is the opposite
 * direction — a state the next tick cannot read is this tick's defect, and it
 * is refused with the path named rather than thrown out of.
 *
 * **Plan phases are selected by the path, never by their name.** A commit
 * that touched no judged slice's state file moved nothing this gate holds,
 * and build's fence admits the artifacts at all, so the skip is read off
 * `touchedPaths` rather than off a phase-name branch that would have to stay
 * in step with the fence (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*).
 *
 * Each slice is keyed on **its own file** (`layout.ts`, `planStatePath`),
 * which is what one file per writer buys this gate: a commit stamping one
 * slice's state is judged on that slice's invariants alone, and a slice whose
 * file the commit left alone is skipped on the path. A slice stating neither
 * a rule nor a cursor would be skipped on every commit instead, and the
 * package declares none today (`JUDGED_SLICES`, `planState.ts`).
 *
 * The **leading-run** half of the bound — whether the span a cursor stepped
 * over is one this tick actually did its slice's work over — is judgement,
 * and stays prose in the slice's own prompt. What is decidable is direction,
 * reachability, and what the file itself says, and that is what this holds.
 *
 * A cursor naming a sha the repository does not hold throws out of the
 * ancestry probe rather than being folded into "not an ancestor": the probe
 * cannot tell a bad revision from a broken repository without reading git's
 * English, and a gate that throws is a gate that failed, with git's own
 * message on the refusal (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*).
 */
function sliceStateGate(engine: GateEngine): Gate {
  return {
    name: "slice-state",
    when: "afterCommit",
    async run(ctx) {
      const stateRootRel = ctx.stateRootRel;
      if (stateRootRel === undefined) {
        return {
          ok: true,
          message: "the state root is outside the repository",
          skipped: "no commit can carry the plan state under a relocated state root",
        };
      }
      const touched = JUDGED_SLICES.map((slice) => ({
        slice,
        path: planStatePath(stateRootRel, slice),
      })).filter(({ path }) => ctx.touchedPaths.includes(path));

      if (touched.length === 0) {
        return {
          ok: true,
          message:
            "the commit writes no judged slice's state, so it moves nothing this gate holds",
          skipped: "no judged slice's state file is in the gated span",
        };
      }

      const problems: string[] = [];
      /** One line per base artifact the gate could not read, named. */
      const unread: string[] = [];
      const judged: string[] = [
        `${touched.map(({ slice }) => slice).join(", ")} within its own rules`,
      ];
      for (const { slice, path } of touched) {
        const raw = await engine.git.readFileAtRef(ctx.repoRoot, ctx.commitSha, path);
        if (raw === null) {
          problems.push(
            `${path} touched by ${short(ctx.commitSha)} and absent from it: a plan tick that deletes the ${slice} slice's state leaves the next tick's window without it`,
          );
          continue;
        }
        const committed = decode(raw);
        if (!committed.ok) {
          problems.push(
            `${path} does not decode as JSON at ${short(ctx.commitSha)}, so the ${slice} slice's state the next tick reads says nothing: ${committed.why}`,
          );
          continue;
        }
        const baseRaw = await engine.git.readFileAtRef(ctx.repoRoot, ctx.baseSha, path);
        const basis = baseRaw === null ? undefined : decode(baseRaw);
        if (basis !== undefined && !basis.ok) {
          // The base is trunk, and this commit is the only thing that moves
          // it: refusing here would wall every plan commit off a file no tick
          // could repair. So the pair is read as the one a base with no
          // artifact yet gives — the commit's own state against nothing — and
          // the half that is not judged is stated on the verdict.
          unread.push(
            `${path} does not decode as JSON at ${short(ctx.baseSha)}, so ${slice}'s step is judged at the commit alone: ${basis.why}`,
          );
        }
        const state = judgeSliceState(
          slice,
          {
            parsed: committed.value,
            locus: `plan state at ${short(ctx.commitSha)}`,
          },
          basis === undefined || !basis.ok
            ? undefined
            : {
                parsed: basis.value,
                locus: `plan state at ${short(ctx.baseSha)}`,
              },
        );

        for (const clause of state.problems) {
          problems.push(
            `${slice} state at ${short(ctx.commitSha)} is not a move its own invariants allow: ${clause}`,
          );
        }

        for (const { field, value, before } of state.cursors) {
          if (!(await engine.git.isAncestor(ctx.repoRoot, value, ctx.commitSha))) {
            problems.push(
              `${field} ${short(value)} is not an ancestor of the gated commit ${short(ctx.commitSha)}`,
            );
          }

          const move =
            before === undefined
              ? undefined
              : await judgeCursorMove(engine, ctx, field, before, value);
          if (move?.kind === "refused") problems.push(move.clause);

          judged.push(
            before === undefined
              ? `${field} ${short(value)}`
              : move?.kind === "repair"
                ? `${field} ${short(before)} -> ${short(value)} as a repair, the gated commit's history holding no ${short(before)}`
                : `${field} ${short(before)} -> ${short(value)}`,
          );
        }
      }

      if (problems.length > 0) {
        return refuse(
          `${problems.length} plan-state problem(s) below; a cursor off the gated commit's own history, stepped back from the value the tick read, or repaired past the bound an abandoned value leaves, and whatever a judged slice's state forbids of its own, fail silently on every tick after`,
          problems,
        );
      }
      const within = `${judged.join("; ")}, within ${short(ctx.commitSha)}`;
      return {
        ok: true,
        message: unread.length === 0 ? within : `${within}; ${unread.join("; ")}`,
        ...(unread.length === 0 ? {} : { verdict: BASE_UNREADABLE }),
      };
    },
  };
}

/**
 * The declaration a commit holds states the same **rails** the tick ran
 * under: every field whose value decides what a later tick is judged by
 * (`spec/harness.md`, *What a consumer declares*, the `fence` row).
 *
 * Build's fence may name the declaration file, so that a tick can edit what
 * the declaration states — and the moment it can, it can reach the rails it
 * is about to be judged by. Everything else in the file is environment and
 * stays build's to edit; the rails are a human's to land ({@link RAILS}).
 *
 * **The commit is read by being evaluated, at a path this process has not
 * loaded.** A declaration is a TypeScript module whose fields include values
 * with behavior, so its bytes at a ref say nothing a comparison can read, and
 * the package ships no TypeScript parser to make them say it. The loader the
 * engine reads every chain through is the one that can
 * (`engine.loadModuleDefault`), and the file it is pointed at is the one the
 * commit left in the gate's own tree: `ctx.configDir` is rebased onto the
 * tree the gate runs in — a tick's worktree at `afterCommit`, never the
 * primary checkout whose declaration this process already evaluated
 * (`spec/chain.md`, *What a gate receives*) — so the load reads the committed
 * file rather than answering out of the module cache
 * (`loadChainModule`, `src/chainLoad.ts`, on what a second load answers).
 *
 * The other side of the comparison is the declaration this factory was built
 * with, which is the tick's own rails by construction: it is the parse the
 * dispatcher's chain load produced, and every fence, gate and agent this tick
 * ran under came out of it. Reading the base commit's file instead would
 * compare a tree against a tree and leave the rails the tick was actually
 * judged by unread.
 *
 * **The candidate is read under the running schema.** `parseDeclaration`
 * here is this process's, so a declaration stating a field the running
 * schema does not carry refuses as an unknown field, and a schema change the
 * consumer must adopt lands in two steps rather than one commit: build ships
 * the schema, the supervisor restarts on it, and the adoption lands after.
 * Reading the candidate's own schema instead would hand a build tick the
 * schema its rails are judged by, which the rails exist to withhold.
 *
 * **Skipped on the path, loud on everything else.** A commit that did not
 * touch the declaration moved no rail, which is the overwhelming majority of
 * ticks and the only green this gate declares unearned. A declaration the
 * commit deleted, left unparseable, or left unloadable is a refusal and not a
 * skip: each is a rail move whose own next tick could not even resolve
 * (`.claude/rules/engineering.md`, *Loud or nothing*). A config dir relocated
 * outside the repository needs no branch of its own: the declaration's path
 * climbs out of the repo root, so no commit's path list can name it and the
 * untouched-path skip is already the right answer.
 */
function railsGate(declaration: Declaration, engine: GateEngine): Gate {
  return {
    name: "rails",
    when: "afterCommit",
    async run(ctx) {
      const path = resolve(ctx.configDir, DECLARATION_REL);
      // The touched-path key is the file the load below resolves from this
      // same `configDir`, made repo-relative and folded into git's alphabet
      // to match the commit's own list — `chainLoadGate`'s idiom
      // (`src/builtinGates.ts`) over the sibling file, and for its reason: a
      // key spelled any other way could name a path the loader never reads,
      // and this gate's divergence is the silent one, a `skipped` over the
      // very commit that moved a rail.
      const rel = gitPath(relative(ctx.repoRoot, path));
      if (!ctx.touchedPaths.includes(rel)) {
        return {
          ok: true,
          message: "rails skipped",
          skipped: `${rel} untouched by this commit`,
        };
      }

      let committed: Declaration;
      try {
        committed = parseDeclaration(
          await engine.loadModuleDefault(
            path,
            `${rel} is in ${short(ctx.commitSha)} and absent from the tree it ` +
              `left: a commit that removes the declaration leaves the next ` +
              `tick with no rails to run under.`,
          ),
        );
      } catch (err) {
        return refuse(
          `the declaration ${short(ctx.commitSha)} holds does not load as one, so the rails it states cannot be read`,
          [thrownMessage(err)],
        );
      }

      const moved: RailMove[] = movedRails(declaration, committed);
      if (moved.length > 0) {
        return refuse(
          `${rel} moves the ${moved.map((move) => move.rail).join(", ")} this tick was judged by; build may change the environment the declaration states, and a change to its rails is a human's to land`,
          // The readings the comparison itself made, not a second read of the
          // two declarations: a rail whose value is a function — the runner,
          // the resolver — has no JSON of its own, and re-serializing one
          // here would report every such move as `undefined -> undefined`.
          moved.map((move) => `${move.rail}: ${move.before} -> ${move.after}`),
        );
      }

      return {
        ok: true,
        message: `${rel} states the ${RAILS.join(", ")} this tick ran under`,
      };
    },
  };
}

/**
 * The fence every queued entry's declared `files` is pre-checked against:
 * build's, as the consumer declared it.
 *
 * Derived from the declaration on every call rather than stored beside it, so
 * the fence a plan slice is held to and the fence build enforces are one
 * value read twice (`.claude/rules/engineering.md`, *Derived state is
 * computed, never restated beside its source*). `entryChannelPaths` is
 * omitted rather than set to `undefined`: absent is the engine's own "no
 * channel", and a present key holding nothing is a declaration the engine
 * would have to tell apart from one.
 */
function buildFence(
  declaration: Declaration,
): Pick<Phase, "writablePaths" | "entryChannelPaths"> {
  return {
    writablePaths: [...declaration.fence.build],
    ...(declaration.channelPaths
      ? { entryChannelPaths: [...declaration.channelPaths] }
      : {}),
  };
}

/**
 * Whether this phase is one of the queue's producers — the plan slices, which
 * are every phase the package ships but build (`PLAN_SLICES`,
 * `declaration.ts`); false for build, which files no entry.
 *
 * Read off the package's own roster rather than off a fence or a commit: which
 * phases write the queue is a fact the package states when it declares them,
 * so a sixth slice joins this predicate by joining that list.
 */
function isQueueProducer(name: string): boolean {
  return PLAN_SLICES.some((slice) => slice === name);
}

/**
 * The package's gate set for one phase, followed by the consumer's own.
 *
 * These are the discipline's, and they run in dependency order: records
 * and the clean tree are facts about the commit itself; the pending gate
 * proves the queue parses and every entry's declared files survive build's
 * fence; the `per` gate then reads cites out of a queue already known to
 * parse. The slice-state gate follows them because its probe spawns git where
 * the others read, and the rails gate trails every one of them because the
 * commit it judges has to be *evaluated*. The dispatcher stops at the first
 * refusal, so that order is what decides which message a tick is handed
 * back.
 *
 * The merged-tree pending gate, the `per` gate, the goal-rank gate, the
 * new-blocker gate and the one-deriver gate are the members the set does not
 * carry for every phase,
 * and the module doc above says why: the queue a commit rewrote is each one's
 * subject, and build's fence admits no entry file.
 */
export function harnessGates(options: HarnessGatesOptions): Gate[] {
  const { phase, declaration, engine, putDown, entryFields, declared = [] } =
    options;
  /** Whether this set is a producer's, or build's (`isQueueProducer`). */
  const producer = isQueueProducer(phase.name);
  /**
   * How every gate below reads the queue, composed once ({@link QueueParse}).
   *
   * The declared CI lanes ride the composition: a `laneTests[]` line naming
   * a lane this declaration never carried is owed to a lane nothing reports,
   * so the schema refuses it here rather than leaving the queue to carry it
   * (`entryExtension.ts`, `laneTestsSchema`). The runner's own lanes are not
   * handed in — those inform three hints, and a gate renders none.
   *
   * The forest's depth cap rides it for the reason it rides the prompt's
   * schema render (`prompts.ts`): the rendered rules state the bound, so a
   * gate refusing by another would refuse a queue whose producer was shown
   * this one. Undeclared stays off the object, which is the parse's own
   * default — the same value an undeclared cap reaches the dispatcher as.
   */
  const parse: QueueParse = {
    extension: entryExtension(entryFields, { ci: declaration.ci }),
    ...(declaration.maxEntryDepth !== undefined
      ? { maxEntryDepth: declaration.maxEntryDepth }
      : {}),
  };
  const queue = {
    ...parse,
    targetFence: buildFence(declaration),
    // What the package calls an entry's records: its note homes, off the one
    // roster that already names them (`notePaths`, `layout.ts`), so a fourth
    // home joins the claim check with the fence and the records gate rather
    // than one at a time.
    //
    // **Wired to the producers alone**, for the reason the merged-tree
    // placement below is: a build tick *holds* the claim on the entry whose
    // note it writes, so a claim check armed over build's own note homes
    // would refuse the very commit the claim was staked for. The collision
    // the spec names is a drain's — a plan slice deleting or folding a note
    // whose entry is in flight — and a drain is a producer
    // (`spec/pending.md`, *A claim covers the entry's records*).
    ...(producer
      ? { entryRecords: (tag: string, root: string) => notePaths(root, tag) }
      : {}),
  };
  return [
    recordsGate(engine, putDown),
    cleanTreeGate(phase.writablePaths, engine),
    engine.pendingGate(queue),
    ...(producer
      ? [
          perGate(declaration, engine),
          goalRankGate(phase.name, engine, parse),
          newBlockerGate(phase.name, engine),
          ...(phase.name === INBOX_PHASE
            ? [oneDeriverGate(declaration, engine)]
            : []),
        ]
      : []),
    sliceStateGate(engine),
    railsGate(declaration, engine),
    ...(producer
      ? [engine.pendingGate({ ...queue, when: "afterMerge" as const })]
      : []),
    ...declared,
  ];
}
