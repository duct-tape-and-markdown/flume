/**
 * PendingSchema — the contract between plan-phase output and build-phase input.
 *
 * Boundary rule: the engine owns only what its mechanics consume — `tag`
 * (identity), `files` (the fence), `gate`/`dependsOnForks` (pickability),
 * `kind`/`parent` (the forest the queue is, and the one kind it picks),
 * `observedFiles` (dispatcher-maintained collision record). Everything else a
 * project wants on an entry is a **chain-declared extension**: each field is
 * declared once with both its Standard Schema validator and its prompt hint,
 * and the engine composes the adapted validator and the rendered prompt schema
 * from that single declaration — so the prompt and the parser cannot drift.
 *
 * Single source of truth, four enforcement points:
 *   1. Validates plan-phase output at gate time (parse + adapted validators).
 *   2. Injects itself into the plan prompt (renderSchemaForPrompt).
 *   3. Types the build-phase input (PendingEntry).
 *   4. Drives fanout partition via entry.files.edit[].path.
 *
 * The engine adapts each declared validator, never merges a chain-constructed
 * schema object into its own graph — `zod` here is a private engine dependency
 * for the *core* fields only, not a channel a chain's own schema objects pass
 * through.
 */

import { z } from "zod";

import { blockLineHolds } from "./blockLine.js";
import type { StandardSchemaV1 } from "./standardSchema.js";
import { thrownMessage } from "./thrown.js";

// ---------- atoms ----------

/**
 * A path an entry declares it will touch. Non-empty, and refused when no line
 * of block text holds it as it is — `blockLineHolds` (`src/blockLine.ts`): a
 * line break inside it, or whitespace at either end.
 *
 * Every render of the declared set states one path per line: the scoped fence
 * a tick is shown (`effectiveFenceLines`, `src/Prompt.ts`) and the violation
 * listing the write guard reports both spell `  - <path>`, and the fence
 * render must keep stating exactly the globs the matcher enforces, so it can
 * neither quote nor escape what it was handed. A declared path holding `\n`
 * or `\r` therefore renders as two fence lines, the second of which nothing
 * enforces, and the tick reads a fence it cannot satisfy. One holding a
 * fringe space renders as one line the reader cannot recover it from — the
 * indent absorbs a leading space, nothing shows a trailing one — so the fence
 * states a glob no reader can see, while the matcher compiles the declared
 * spelling (`globToRegex`, `src/paths.ts`) and matches no path git ever
 * reports: every write the tick makes lands outside its own fence. The same
 * path is a partition key and a pathspec downstream, neither of which can
 * spell it either.
 *
 * So it is refused here, at the read of the entry's own file, where the
 * producer is told which file to repair (`.claude/rules/engineering.md`, *Loud
 * or nothing*) — the refusal `renderPidClaim` (`src/pidClaim.ts`) already
 * takes over a state root that would be written as a line no reader expects.
 *
 * `observedFiles` is deliberately not this atom: those paths arrive as git
 * reported them, a path on disk may legitimately carry a newline or a fringe
 * space, and the engine states what it observed one line per path
 * (`oneLinePath`, `src/paths.ts`) — the same test, spent on quoting rather
 * than refusing — rather than refusing an observation it did not author.
 */
const DeclaredPath = z
  .string()
  .min(1)
  .refine(blockLineHolds, {
    error:
      "a declared path cannot carry a line break or whitespace at either end",
  });

/** A path + free-text description. Used for new/edit; retire is path-only. */
const FileChange = z.object({
  path: DeclaredPath,
  description: z.string().min(1),
});

/**
 * Gate state. All non-"open" variants are non-pickable; the variant carries
 * *why* so the plan-phase can reason about lifecycle when it refreshes.
 *
 * - open:               ready to ship.
 * - blockedBy:          upstream pending entries (named by tag, one or more)
 *                       must all ship first. A DAG with several parents is
 *                       stated as such — never flattened to a single tag —
 *                       so `tags` is non-empty by construction: an author
 *                       who meant to name blockers and named none gets a
 *                       parse error, never a silently-open gate.
 * - parked:             a human action the entry waits on, named by
 *                       `reason`; no harness step clears it.
 * - deferred:           carried indefinitely; no consumer surface yet.
 * - requiresCapability: pickable iff the named capability is asserted in the
 *                       chain's declared `capabilities` (Chain.capabilities,
 *                       src/Phase.ts) — generic environment-gated
 *                       pickability.
 */
const Gate = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open") }),
  z.object({
    kind: z.literal("blockedBy"),
    tags: z.array(z.string().min(1)).min(1, "blockedBy.tags must be non-empty"),
  }),
  z.object({ kind: z.literal("parked"), reason: z.string().min(1) }),
  z.object({ kind: z.literal("deferred"), reason: z.string().min(1) }),
  z.object({
    kind: z.literal("requiresCapability"),
    capability: z.string().min(1),
  }),
]);

// ---------- entry core ----------

/**
 * The ceiling any single path component must clear, the page's fact rather
 * than the schema's (`.claude/rules/platform-facts.md`, *Filesystem
 * `NAME_MAX` is 255, and scaffolding eats into it*). It sits here rather
 * than at a consumer because both sides of the bound reach it — the schema's
 * own {@link TAG_MAX_LENGTH} below, and `boundedName` (`src/paths.ts`), the
 * truncation every name composed around a tag passes through.
 */
export const NAME_MAX = 255;

/**
 * The raw-tag length the schema admits: {@link NAME_MAX} less the fixed
 * filename scaffolding of the revert note — `<stamp>--<tag>--reverted.md`,
 * written by `writeRevertNote` (`src/tickAttempt.ts`) — which is the
 * tightest consumer that composes a name from a raw tag and *nothing else
 * variable*, so the bound can hold it by construction. That arithmetic lives
 * at the writer, not restated here. Pinned against the real writer by
 * tests/Dispatcher.test.ts, "revert note to the friction channel": a
 * gate-revert on the longest tag this module accepts asserts the real
 * filename lands on disk within NAME_MAX.
 *
 * It bounds *this* tag, never every name built from one. A consumer that
 * composes a tag with a second variable-length part — `harvestFriction`'s
 * `<tag>--<stamp>--<source filename>` (`src/friction.ts`) — can exceed
 * NAME_MAX at any tag length this pattern accepts, and takes `boundedName`
 * (`src/paths.ts`) rather than inheriting a ceiling that was never sized for
 * it. The worktree/branch slug and the commit-message token do not compose,
 * and are covered here.
 */
export const TAG_MAX_LENGTH = NAME_MAX - 39;

/**
 * Tag grammar reduces to mechanical safety only: the engine requires of a tag
 * only what its mechanics need — non-empty, a charset safe everywhere the
 * engine writes it (a commit-message token, a worktree/branch slug via
 * `slugify`, a raw filename component), and a length bound derived from the
 * tightest real consumer above. No whitespace, no path separators.
 *
 *   DAL-REWIRE(usp_Filter_Get)
 *   SURFACE-CTA-MIG
 *   OBS4.2
 *   MAINTAIN-tsc-a31893e
 *
 * A chain wanting stricter grammar (e.g. an ALL-CAPS convention) layers a
 * refinement on `tag` via its declared extension — see `composePendingEntry`.
 */
const TAG_PATTERN = new RegExp(`^[A-Za-z0-9._()-]{1,${TAG_MAX_LENGTH}}$`);

/**
 * What an entry can be in the queue's forest, in the order the `kind` field's
 * own hint names them.
 *
 * One list: the field's enum below reads it, and so do the parent pairings
 * {@link renderSchemaForPrompt} states, so a kind added here reaches the
 * producer's instructions and {@link PARENT_KINDS} (whose row the typecheck
 * then demands) together.
 */
const ENTRY_KINDS = ["work", "step", "group"] as const;

/**
 * The engine-core entry shape: one unit of build work, reduced to what the
 * dispatcher mechanically consumes. Strict — a field that is neither core
 * nor declared in the chain's extension fails validation loudly (silent
 * stripping would destroy plan-authored fields when the dispatcher rewrites
 * its file on ship).
 */
const PendingEntryCore = z.strictObject({
    /** Stable identifier; appears in commit messages. */
    tag: z.string().regex(TAG_PATTERN, "tag must match TAG_PATTERN"),
    /** Gate state controlling pickability. */
    gate: Gate,
    /**
     * Foundations governor. Fork slugs this entry's foundation rests on.
     * The dispatcher skips the entry — and every descendant of it, since the
     * declaration is inherited the way a gate is ({@link isPickableNow}) —
     * while any slug is unresolved: a cross-cutting predicate that precedes
     * every gate kind, so an `open` entry sitting on an undecided fork is not
     * built. Empty (the default) means no foundational dependency. The slug is
     * opaque to the runtime: it is keyed and resolved by the consuming
     * project.
     */
    dependsOnForks: z.array(z.string().min(1)).default([]),
    /**
     * What this entry is in the queue's forest, defaulting to `work`:
     *
     * - `work` — the dispatch unit, one build session's job, and the only
     *   kind selection offers (`gateEligible`, `src/selection.ts`).
     * - `step` — part of a `work` entry, done and shipped in that entry's
     *   session, never dispatched on its own.
     * - `group` — organizes (a goal, an epic); never picked, and leaves the
     *   queue with its last descendant.
     *
     * Declared, never read off whether an entry has children: a group not yet
     * decomposed has none and is still not work.
     */
    kind: z.enum(ENTRY_KINDS).default("work"),
    /**
     * The entry this one is part of, by tag — one parent, so the queue is a
     * forest. Absent is a root.
     *
     * Containment only: precedence is `gate`, and the forest rules a queue
     * must satisfy (which kind may parent which, the depth bound, a step's
     * blockers) are the queue-wide read's ({@link queueForestErrors}), not
     * this field's — all this field holds is that the value is a tag the
     * grammar admits, since a parent that could not be a tag names no entry
     * any queue could hold.
     */
    parent: z
      .string()
      .regex(TAG_PATTERN, "parent must match TAG_PATTERN")
      .optional(),
    /**
     * File-level work breakdown. The parallelism partition reads `edit[].path`.
     *
     * Load-bearing on entry-scoped fanout phases: the write guard narrows a
     * scoped tick to exactly these paths ∪ the phase's `entryChannelPaths`, so
     * the entry must declare EVERY path the work legitimately touches — tests
     * and incidentals included. An entry that under-declares is a declaration
     * defect, not a guard defect.
     */
    files: z.object({
      new: z.array(FileChange).default([]),
      edit: z.array(FileChange).default([]),
      retire: z.array(DeclaredPath).default([]),
    }),
    /**
     * Dispatcher-maintained: actual paths a merge-reverted attempt touched,
     * unioned into the partition so a retry never rides the same wave as the
     * entry it collided with. Plan may carry or drop this field freely — the
     * dispatcher rebuilds it on the next failed merge.
     */
    observedFiles: z.array(z.string().min(1)).optional(),
});

/**
 * Parsed entry type: the core fields, plus whatever extension fields the
 * chain declared (typed `unknown` here — the chain that declared them knows
 * their shape and narrows locally, e.g. `entry.per as PerCitation`).
 */
export type PendingEntry = z.infer<typeof PendingEntryCore> &
  Record<string, unknown>;

// ---------- chain-declared extension ----------

/**
 * One chain-declared entry field: the Standard Schema (`~standard`)
 * validator that validates it and the prompt hint that renders it. Declared
 * once — `composePendingEntry` builds the adapted validator and
 * `renderSchemaForPrompt` builds the rendered schema block from the same
 * record, so the two surfaces cannot drift.
 *
 * Any library publishing `~standard` (zod ≥3.24, valibot, arktype, ...)
 * satisfies this, as does a hand-written object — the engine never imports or
 * merges the chain's schema, only calls its `~standard.validate`.
 */
export interface EntryExtensionField {
  /** Validates the field's value at parse time. */
  schema: StandardSchemaV1;
  /**
   * Rendered verbatim as the field's value in the prompt schema block:
   * `"<name>": <hint>`. Include quotes for string-shaped hints, e.g.
   * `"one-line what (≤200 chars)"`.
   */
  hint: string;
}

/**
 * A chain's full entry-extension declaration, keyed by field name. Optional
 * on `Chain`; a chain declaring none gets the bare core.
 */
export type EntryExtension = Record<string, EntryExtensionField>;

/**
 * The engine-core entry field names, in declaration order — an extension may
 * not shadow them, except `tag` (refined, not replaced; see below).
 *
 * Exported because this vocabulary is a fact the engine holds and acts on:
 * it gates extension composition and it is the set the rendered prompt
 * schema claims to enumerate. A consumer that needs the names otherwise
 * rebuilds them by reaching through `composePendingEntry`'s returned
 * `z.ZodType` into zod's `.element.shape` — internals this module keeps
 * private precisely so a zod major cannot rename them out from under a
 * reader.
 */
export const CORE_ENTRY_FIELDS: readonly string[] = Object.keys(
  PendingEntryCore.shape,
);

/** O(1) shadow lookup, derived from {@link CORE_ENTRY_FIELDS} — one home. */
const CORE_FIELDS = new Set(CORE_ENTRY_FIELDS);

/**
 * The chain-declared half of one parsed entry: every field it carries that
 * {@link CORE_ENTRY_FIELDS} does not name. `{}` for an entry carrying only
 * core fields.
 *
 * Split by the engine's own vocabulary — the same {@link CORE_FIELDS} set
 * that refuses a shadowing extension at composition — so what this reports
 * as payload and what the chain was permitted to declare cannot disagree.
 * `tag` stays core even when an extension refines it: a refinement adds a
 * check, never a second value.
 *
 * Values stay `unknown`, as they are on {@link PendingEntry}: the chain that
 * declared the field knows its shape and narrows locally.
 */
export function entryExtensionPayload(
  entry: PendingEntry,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(entry)) {
    if (!CORE_FIELDS.has(name)) payload[name] = value;
  }
  return payload;
}

/**
 * The extension one entry's file carries. One spelling, because the listing
 * that decides what is an entry (`readQueueOnDisk`, `src/pendingLedger.ts`)
 * and the name one is written under ({@link entryFileName}) are two halves of
 * one rule.
 */
export const ENTRY_FILE_EXT = ".json";

/**
 * The file one entry lives in, named by its tag (`spec/pending.md`, *The
 * ledger is a directory — one entry per file*). Queue-wide tag uniqueness is
 * this function's consequence and not a check anywhere: two entries claiming
 * one tag would be one file.
 *
 * Exported because the ship composes it — the ledger rewrite `git rm`s
 * exactly the shipped entries' files and holds only their tags
 * (`commitPendingUpdate`, `src/pendingLedger.ts`) — and a caller spelling
 * `${tag}.json` itself is the second copy of the rule the agreement check
 * below exists to enforce.
 */
export function entryFileName(tag: string): string {
  return `${tag}${ENTRY_FILE_EXT}`;
}

/**
 * The tag a queue file's name claims, or `null` when the name is no entry
 * file's — {@link entryFileName}'s inverse, spelled beside it rather than at
 * the caller that needs it.
 *
 * A reader walking a commit's touched paths holds names, not entries: a file
 * the commit *removed* is in no listing it can parse, and its tag is
 * recoverable from the name alone (`pendingGate`'s claim check,
 * `src/builtinGates.ts`). The rule is the one {@link entryFileName} states,
 * read backwards, so a change to the extension moves both halves at once.
 *
 * The bare extension is not an entry file: it names the empty tag, which
 * `TAG_PATTERN` admits none of.
 */
export function entryTagFromFileName(file: string): string | null {
  return file.length > ENTRY_FILE_EXT.length && file.endsWith(ENTRY_FILE_EXT)
    ? file.slice(0, -ENTRY_FILE_EXT.length)
    : null;
}

/**
 * Thrown when a chain-declared `~standard.validate` returns a `Promise`.
 * `parsePendingQueue` is synchronous and feeds decision and rewrite paths — a
 * `Promise` read as a result object has no `issues`, so it would be treated as
 * passing and accept the entry vacuously. This is a chain-config defect (the
 * same class as an extension shadowing a core field), so the adapter throws it
 * rather than folding it into `ParseResult.errors`: it surfaces at first
 * parse, since asynchrony is only observable by calling `validate`.
 */
export class AsyncEntryExtensionValidatorError extends Error {
  constructor(fieldName: string) {
    super(
      `entryExtension field "${fieldName}"'s ~standard.validate returned a ` +
        `Promise; the queue parser is synchronous and cannot await it. ` +
        `Declare a synchronous Standard Schema validator for this field.`,
    );
    this.name = "AsyncEntryExtensionValidatorError";
  }
}

function standardIssuePath(
  path: StandardSchemaV1.Issue["path"],
): PropertyKey[] {
  return (path ?? []).map((segment) =>
    typeof segment === "object" ? segment.key : segment,
  );
}

/**
 * Adapt a chain-declared Standard Schema validator into an engine-instance zod
 * schema: a value-preserving position, never a bare check. Every downstream
 * mechanic — strictness, the composed error paths, the `tag` intersection
 * floor — stays on the zod side; this is the one seam that calls into the
 * chain's declared validator.
 *
 * `z.any().optional()` (rather than bare `z.any()`) is load-bearing: it
 * marks the wrapping schema optional-in, so the enclosing `z.object` defers
 * entirely to the validator's own verdict on an absent key instead of
 * synthesizing its own "required" issue and dropping the validator's
 * result — the mechanic `.default([])`-style fields on an absent key
 * depend on.
 */
function adaptStandardSchemaField(
  fieldName: string,
  field: EntryExtensionField,
): z.ZodTypeAny {
  return z
    .any()
    .optional()
    .transform((value, ctx) => {
      const result = field.schema["~standard"].validate(value);
      if (result instanceof Promise) {
        throw new AsyncEntryExtensionValidatorError(fieldName);
      }
      if (result.issues) {
        for (const issue of result.issues) {
          ctx.issues.push({
            code: "custom",
            message: issue.message,
            path: standardIssuePath(issue.path),
            input: value,
          });
        }
        return z.NEVER;
      }
      return result.value;
    });
}

/**
 * Compose the core entry schema with a chain's extension declaration into
 * the validator one entry file is parsed by. Strict: fields neither core nor
 * declared fail. Throws on an extension that shadows a core field — that is a
 * chain-config defect, not a queue defect.
 *
 * `tag` is the one core field an extension MAY declare: a chain wanting
 * stricter grammar (e.g. an ALL-CAPS convention) than the engine's
 * mechanical-safety charset layers a refinement there. It composes as an
 * intersection — both the core pattern and the *adapted* chain validator must
 * pass — so a chain declaring `tag` narrows the grammar, it can never widen
 * past (or replace) the engine's mechanical floor.
 *
 * One entry, never a list: the queue is a directory and its uniqueness is the
 * filesystem's ({@link entryFileName}), so there is no queue-wide check left
 * for a composed array schema to carry.
 */
export function composePendingEntry(
  extension?: EntryExtension,
): z.ZodType<PendingEntry> {
  if (!extension || Object.keys(extension).length === 0) {
    return PendingEntryCore as unknown as z.ZodType<PendingEntry>;
  }
  for (const name of Object.keys(extension)) {
    if (name !== "tag" && CORE_FIELDS.has(name)) {
      throw new Error(
        `entryExtension field "${name}" shadows an engine-core field`,
      );
    }
  }
  const shape = Object.fromEntries(
    Object.entries(extension)
      .filter(([name]) => name !== "tag")
      .map(([name, field]) => [name, adaptStandardSchemaField(name, field)]),
  );
  const tagRefinement = extension.tag;
  if (tagRefinement) {
    shape.tag = PendingEntryCore.shape.tag.and(
      adaptStandardSchemaField("tag", tagRefinement),
    );
  }
  // .extend on a strictObject stays strict: core + declared fields only.
  return PendingEntryCore.extend(shape) as unknown as z.ZodType<PendingEntry>;
}

/**
 * A producer's full pending queue, as a reader hands it on. Position carries
 * nothing: the order every selection takes is computed at selection time
 * (`byFilingThenTag`, `src/filingOrder.ts`). Empty is valid and means nothing
 * pending.
 */
export type PendingList = PendingEntry[];

// ---------- parse helpers ----------

/**
 * One entry file, as a queue reader hands it to the parse: its name directly
 * under the queue directory, and its bytes.
 *
 * The name rides along because it is *input* to the parse, not decoration —
 * the tag a file claims has to agree with the name it is reachable under
 * ({@link parsePendingEntry}), and a failure names the file it read
 * (`spec/pending.md`, *The ledger is a directory — one entry per file*).
 */
export interface QueueFile {
  /** The entry file's own name, with no directory part — `<tag>.json`. */
  readonly file: string;
  /** The file's bytes, exactly as the tip or the disk holds them. */
  readonly raw: string;
}

/**
 * Outcome of {@link parsePendingQueue}. On success, `ok` is true, `entries`
 * holds the queue in its declared order, and `errors` is empty. On failure,
 * `entries` is `[]` and `errors` carries one `ParseError` per issue so the
 * caller can surface them — typically by injecting them into the next plan
 * prompt.
 *
 * All-or-nothing over the directory, for the reason the strict read exists:
 * a decision or a rewrite derived from a queue one of whose files did not
 * resolve is acting on a queue it never read (`.claude/rules/engineering.md`,
 * *Loud or nothing*).
 */
export interface ParseResult {
  ok: boolean;
  entries: PendingList;
  errors: ParseError[];
}

/**
 * One validation failure produced by {@link parsePendingQueue}. The harness
 * injects these into the next plan prompt so the agent can re-derive without
 * needing to read zod's raw error format.
 */
export interface ParseError {
  /**
   * The entry file the failure was read out of, with no directory part — the
   * whole point of the per-file queue: a producer repairing the queue is told
   * which file to open, never an index into a page every writer shared.
   */
  file: string;
  /** Path within the entry, e.g. "files.edit.0.path"; empty for the file itself. */
  path: string;
  message: string;
}

/** Outcome of parsing one entry file. */
interface EntryParseResult {
  ok: boolean;
  /** The parsed entry, or `undefined` when `ok` is false. */
  entry: PendingEntry | undefined;
  errors: ParseError[];
}

/**
 * Parse `raw` as JSON, wrapped as a failed `ParseResult` on failure. Shared
 * by `parsePendingQueue` and `parsePendingQueueLoose` so the invalid-JSON error shape
 * has one source instead of two copies that can drift.
 */
function parseJsonOrFail(
  file: string,
  raw: string,
): { ok: true; value: unknown } | { ok: false; result: EntryParseResult } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (err) {
    return {
      ok: false,
      result: {
        ok: false,
        entry: undefined,
        errors: [
          {
            file,
            path: "",
            message: `invalid JSON: ${thrownMessage(err)}`,
          },
        ],
      },
    };
  }
}

/**
 * Map zod's issue list to `ParseError[]`, keyed to the file it was read from.
 * Shared by {@link parsePendingEntry} and {@link parsePendingEntryLoose} so
 * the mapping has one source instead of two copies that can drift.
 */
function issuesToParseErrors(
  file: string,
  issues: z.core.$ZodIssue[],
): ParseError[] {
  return issues.map((issue) => ({
    file,
    path: issue.path.join("."),
    message: issue.message,
  }));
}

/**
 * The same refusal as a **fact a phase reads**, for the one phase the strict
 * read must not stop: the one whose declared writable paths include the queue
 * itself, whose rewrite is the repair (spec/pending.md, *Queue reads are
 * strict*). `readPendingForDecision` (`src/pendingLedger.ts`) hands it to that
 * phase on `TickContext.queueParseFailure` and reports it on
 * `TickResult.queueParseFailure`, in place of the throw below.
 *
 * A fact, never a verdict (`.claude/rules/engine-boundary.md`, *Routing
 * rule (plan, build, and interactive sessions)*): the engine states which
 * file did not resolve and what the parse said about it, and what to do
 * about that stays the phase's.
 */
export interface QueueParseFailure {
  /**
   * The queue **directory**'s path relative to the repo root, in git's own
   * alphabet. Which files did not resolve is {@link ParseError.file} on each
   * error below — the same names the fence that carved this failure out was
   * matched against, composed under this directory.
   */
  path: string;
  /** One per validation failure, exactly as {@link parsePendingQueue} reported them. */
  errors: readonly ParseError[];
}

/**
 * The throwing form of a {@link parsePendingQueue} refusal, for the reads that act
 * on the result rather than report it: `readPending` (`src/pendingLedger.ts`
 * — the reads that decide pickable work, and each pick's ledger rewrite)
 * raises it when a file in the queue directory fails to parse. Per
 * .claude/rules/engineering.md "Loud or nothing": a queue that never resolved
 * must not read as an empty one, and nothing downstream may derive a decision
 * or a rewrite from it. `tick()` (`src/Dispatcher.ts`) catches it exactly
 * where it catches chain-resolution failure and folds it into the same
 * mount-dead failed-outcome shape — a queue no agent can parse is unusable to
 * the next tick too, until its declared writer runs over it, which is the
 * repair `flume loop`'s own re-read at the tip looks for before a 69 ends the
 * run (`spec/loop.md`, *Exit codes — the run never lies to CI*). The one
 * read that answers with {@link QueueParseFailure} instead is the decide-read
 * taken for a phase that can write the queue (`readPendingForDecision`, `src/pendingLedger.ts`).
 *
 * `path` is a field a catcher reads, and the same value the message opens
 * with, taken from the engine's one spelling of where the ledger lives
 * (`reportedPendingDir`, `src/pendingLedger.ts`): git's own alphabet
 * relative to the repo root, or the absolute path when a relocated dock puts
 * the directory where git cannot name it. Which *file* did not resolve rides
 * every `ParseError` (`spec/pending.md`, *The ledger is a directory — one
 * entry per file*: a parse failure names a file), so the refusal states the
 * queue and each line states the entry a producer opens. It is
 * carried structurally for the reason the twin {@link QueueParseFailure}
 * carries one: a chain's gate reaching this class through `FlumeApi` would
 * otherwise have to take the path back out of the message with a regex —
 * rebuilding a fact the engine already holds, in the shape
 * `.claude/rules/engine-boundary.md`, *Told, not inferred* refuses
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * `detail` is the refusing read's own reason, appended to the message: the
 * decide-read names the fence verdict that kept the refusal standing, so the
 * operator reading the failed tick sees *why* this phase could not be handed
 * the failure as a fact rather than only that the file is broken
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*). The reads that have no reason beyond the parse pass
 * none.
 *
 * Lives beside the parse it wraps rather than at the reader, because the wave
 * leg's own ledger refusal carries one as its cause (`WaveLedgerRefusal`,
 * `src/waveMerge.ts`) and a chain's gate reaches it through
 * `FlumeApi.PendingParseFailure` (`src/flumeApi.ts`).
 */
export class PendingParseFailure extends Error {
  /**
   * The ledger directory's path as every report of this module spells it
   * (`reportedPendingDir`, `src/pendingLedger.ts`): git's own alphabet
   * relative to the repo root, or the absolute path when a relocated dock
   * puts the directory where git cannot name it — the same alphabet the twin
   * {@link QueueParseFailure} reports it in.
   */
  readonly path: string;
  readonly errors: readonly ParseError[];
  constructor(path: string, errors: readonly ParseError[], detail?: string) {
    super(
      `${path} failed to parse (${errors.length} error(s)): ` +
        errors.map((e) => `[${e.file}] ${e.path}: ${e.message}`).join("; ") +
        (detail ? `; ${detail}` : ""),
    );
    this.name = "PendingParseFailure";
    this.path = path;
    this.errors = errors;
  }
}

/**
 * Parse one entry file against core + the chain's declared extension, and
 * hold it to the name it is reachable under.
 *
 * **The filename is the tag's second statement, and they must agree.** The
 * directory's listing is the queue and every tag-keyed lookup the engine
 * makes — `cli`'s find-by-tag, the dispatcher's `blockedBy` and
 * `shippedTags`, the ship's `git rm` — composes the file back from the tag
 * ({@link entryFileName}). A file reachable under one name and claiming
 * another therefore resolves to the wrong entry, or to none, so the
 * disagreement is refused naming both rather than one side being preferred
 * (`spec/pending.md`, *Tag grammar is mechanical safety, nothing more*).
 *
 * Returns structured errors rather than throwing so the harness can inject
 * them back into the plan prompt for re-derivation.
 */
function parsePendingEntry(
  file: string,
  raw: string,
  extension?: EntryExtension,
): EntryParseResult {
  const parsed = parseJsonOrFail(file, raw);
  if (!parsed.ok) return parsed.result;

  const result = composePendingEntry(extension).safeParse(parsed.value);
  if (!result.success) {
    return {
      ok: false,
      entry: undefined,
      errors: issuesToParseErrors(file, result.error.issues),
    };
  }
  return withFileNameAgreement(file, result.data);
}

/**
 * Lenient core-only parse of one entry file, for chain-less informational
 * reads (`status`-class commands that count/inspect entries without loading
 * the chain). Validates the core fields and passes unknown (presumably
 * extension) fields through unvalidated. Never used on a write path —
 * rewriting an entry from a parse that didn't know the extension is how
 * declared fields get destroyed.
 */
function parsePendingEntryLoose(
  file: string,
  raw: string,
): EntryParseResult {
  const parsed = parseJsonOrFail(file, raw);
  if (!parsed.ok) return parsed.result;

  const result = PendingEntryCore.catchall(z.unknown()).safeParse(parsed.value);
  if (!result.success) {
    return {
      ok: false,
      entry: undefined,
      errors: issuesToParseErrors(file, result.error.issues),
    };
  }
  return withFileNameAgreement(file, result.data as PendingEntry);
}

/**
 * The agreement check both parses end on, so the strict reader and the
 * chain-less one cannot disagree about which files name their own entry.
 */
function withFileNameAgreement(
  file: string,
  entry: PendingEntry,
): EntryParseResult {
  const claimed = entryFileName(entry.tag);
  if (claimed !== file) {
    return {
      ok: false,
      entry: undefined,
      errors: [
        {
          file,
          path: "tag",
          message:
            `tag "${entry.tag}" disagrees with the file it is in: ` +
            `an entry tagged "${entry.tag}" is ${claimed}`,
        },
      ],
    };
  }
  return { ok: true, entry, errors: [] };
}

/**
 * Parse a whole queue directory's listing: every file, each against core +
 * the chain's declared extension, into the queue in its declared order.
 *
 * **One verdict over the directory.** Every file's issues are collected —
 * a producer handed one repair per tick pays a tick per broken file — but a
 * single failure fails the read, because the queue a decision or a rewrite
 * acts on is all of it (`spec/pending.md`, *Queue reads are strict*).
 *
 * The listing is also where the queue's `parent` links are a graph, so the
 * forest's own rules are read here ({@link queueForestErrors}) and not on the
 * per-entry schema. `maxEntryDepth` is the cap as this tick's chain declared
 * it (`Chain.maxEntryDepth`, `src/Phase.ts`), or
 * {@link DEFAULT_MAX_ENTRY_DEPTH} where it declares none.
 */
export function parsePendingQueue(
  files: readonly QueueFile[],
  extension?: EntryExtension,
  maxEntryDepth: number = DEFAULT_MAX_ENTRY_DEPTH,
): ParseResult {
  return collectQueue(
    files.map((f) => parsePendingEntry(f.file, f.raw, extension)),
    maxEntryDepth,
  );
}

/**
 * {@link parsePendingQueue}'s chain-less twin, over
 * {@link parsePendingEntryLoose}. The forest is core shape, so this read
 * judges it too — `maxEntryDepth` rides in from whatever declaration the
 * caller holds (`flume status` has the chain even where it loads no
 * extension), and falls to {@link DEFAULT_MAX_ENTRY_DEPTH} where there is
 * none to read, so a chain that could not be loaded is still told about a
 * queue no cap could admit.
 */
export function parsePendingQueueLoose(
  files: readonly QueueFile[],
  maxEntryDepth: number = DEFAULT_MAX_ENTRY_DEPTH,
): ParseResult {
  return collectQueue(
    files.map((f) => parsePendingEntryLoose(f.file, f.raw)),
    maxEntryDepth,
  );
}

/**
 * Fold per-file outcomes into the one queue verdict both parses answer with.
 *
 * Entries come back in the order the listing handed them, which carries
 * nothing: the order a selection picks in is computed at the one home that
 * owns it (`byFilingThenTag`, `src/filingOrder.ts`).
 */
function collectQueue(
  results: readonly EntryParseResult[],
  maxEntryDepth: number,
): ParseResult {
  const errors = results.flatMap((r) => r.errors);
  if (errors.length > 0) return { ok: false, entries: [], errors };
  const entries = results.map((r) => r.entry!);
  // The parent graph is a graph only once every file resolved: run over a
  // listing one of whose files failed, a parent naming that file would report
  // as a parent naming nothing — a second, invented failure beside the real
  // one. So the forest is read after the per-file verdict and never beside it.
  const forest = queueForestErrors(entries, maxEntryDepth);
  if (forest.length > 0) return { ok: false, entries: [], errors: forest };
  return { ok: true, entries, errors: [] };
}

// ---------- the queue's forest ----------

/**
 * How deep a chain of `parent` links a queue may carry where no chain
 * declared a cap: goal, epic, work, step (`spec/pending.md`, *The queue is a
 * forest*). Counted from a root, so a root alone is depth 1.
 *
 * Here rather than at `Chain.maxEntryDepth` (`src/Phase.ts`) because the
 * check that counts a chain of parents is here, and the chain-less parse
 * ({@link parsePendingQueueLoose}) has no declaration to read: a default
 * living at the declaration would leave this parse with none.
 */
export const DEFAULT_MAX_ENTRY_DEPTH = 4;

/** What an entry is in the forest, as the core field's own enum spells it. */
type EntryKind = z.infer<typeof PendingEntryCore>["kind"];

/**
 * Which kinds may parent each kind, and how a refusal names the rule it
 * broke: everything above a `work` entry organizes and everything below it
 * is a step of that entry's session (`spec/pending.md`, *The queue is a
 * forest*). A `work` ancestor above a `work` entry is this table's
 * consequence and not a second check — `work` admits only a `group` parent
 * and `group` only a `group`, so no walk up from a `work` entry can reach
 * one.
 */
const PARENT_KINDS: Record<
  EntryKind,
  { readonly kinds: readonly EntryKind[]; readonly phrase: string }
> = {
  work: { kinds: ["group"], phrase: "a group" },
  step: {
    kinds: ["work", "step"],
    phrase: "its work entry or another of its steps",
  },
  group: { kinds: ["group"], phrase: "a group" },
};

/**
 * One pairing as both the refusal that enforces it ({@link
 * queueForestErrors}) and the rendered schema that states it ({@link
 * renderSchemaForPrompt}) spell it — one phrase, so a producer is told the
 * rule in the words it will be refused by (`.claude/rules/engineering.md`,
 * *A seam gate reads what the real writer wrote*).
 */
function parentRule(kind: EntryKind): string {
  return `a ${kind} entry's parent is ${PARENT_KINDS[kind].phrase}`;
}

/**
 * The scope a step's `blockedBy` keeps, and where a dependency wider than
 * that is declared instead — the same two halves the refusal below states
 * with the offending tag between them, for the reason {@link parentRule}
 * is one function.
 */
const STEP_BLOCKED_BY_SCOPE =
  "a step's blockedBy names only steps of the same work entry";
const STEP_BLOCKED_BY_ESCAPE =
  "a dependency reaching outside it is declared on the work entry";

/**
 * The containment no entry's `blockedBy` may reach into, and why the queue
 * read refuses an edge that does — the same two halves the refusal below
 * states with the offending tag between them, and the rendered schema states
 * beside the step scope above ({@link renderSchemaForPrompt}), for the reason
 * {@link parentRule} is one function.
 *
 * Containment is the one direction a blocker can never run, and the rule is
 * the containment rather than the kinds at its two ends, because neither end
 * can ship first whatever they are: an ancestor is queued while anything
 * under it is — a group leaves the queue with its last descendant, and a
 * work entry's steps ship in its own session (`spec/pending.md`, *The queue
 * is a forest*) — and a descendant inherits the gates above it
 * (`spec/pending.md`, *Pickability*), so an edge down is an entry blocked on
 * the waiter that named it. Both parse, both report queued, and neither can
 * ever be picked — the shape the read refuses at the point of detection
 * rather than handing downstream a marker to inspect
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
const CONTAINMENT_BLOCKED_BY_SCOPE =
  "no entry's blockedBy reaches into its own containment";
const CONTAINMENT_BLOCKED_BY_WHY =
  "an ancestor is queued while anything under it is and a descendant " +
  "inherits the gates above it, so each end would wait on the other";

/**
 * The rules a whole queue must keep for its `parent` links to be the forest
 * `spec/pending.md`, *The queue is a forest* describes, refused like any
 * other malformed queue (*Queue reads are strict*).
 *
 * Checked here and not on `PendingEntryCore.parent`, because every one of
 * them reads a second entry or a chain of them: a parent is a tag until the
 * listing is in hand, and only the queue-wide read can say which entry it
 * names. The per-entry field holds the one thing it can hold on its own —
 * that the value is a tag the grammar admits.
 *
 * **An absent parent is a root**, for every kind: the pairings bound a
 * *declared* parent, and a kind has no claim on the entry above it when there
 * is none. A queue of nothing but root `work` entries — what a producer
 * writes before it groups anything — is a forest of one-entry trees.
 *
 * Each refusal names the file the offending entry lives in, recomposed
 * through {@link entryFileName}: the agreement check every parse ends on
 * ({@link withFileNameAgreement}) has already proved that is the name it was
 * read under, so the name is derived rather than carried a second time
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 */
function queueForestErrors(
  entries: readonly PendingEntry[],
  maxEntryDepth: number,
): ParseError[] {
  const byTag = new Map(entries.map((entry) => [entry.tag, entry]));
  const errors: ParseError[] = [];
  const refuse = (entry: PendingEntry, path: string, message: string): void => {
    errors.push({ file: entryFileName(entry.tag), path, message });
  };
  const parentOf = (entry: PendingEntry): PendingEntry | undefined =>
    entry.parent === undefined ? undefined : byTag.get(entry.parent);
  /**
   * The nearest `work` entry at or above `entry` — whose steps a step's
   * `blockedBy` may name. Bounded by the cap rather than by a visited set:
   * a chain long enough to exhaust it is one the depth rule below has
   * already refused, so the walk only has to terminate, never to diagnose.
   */
  const workEntryOf = (entry: PendingEntry): PendingEntry | undefined => {
    let cursor: PendingEntry | undefined = entry;
    for (let step = 0; cursor !== undefined && step <= maxEntryDepth; step++) {
      if (cursor.kind === "work") return cursor;
      cursor = parentOf(cursor);
    }
    return undefined;
  };

  for (const entry of entries) {
    if (entry.parent === undefined) continue;
    const parent = parentOf(entry);
    if (parent === undefined) {
      refuse(
        entry,
        "parent",
        `parent "${entry.parent}" names no entry in the queue`,
      );
      continue;
    }
    const { kinds } = PARENT_KINDS[entry.kind];
    if (!kinds.includes(parent.kind)) {
      refuse(
        entry,
        "parent",
        `${parentRule(entry.kind)}, and "${parent.tag}" is a ` +
          `${parent.kind} entry`,
      );
    }
  }

  for (const entry of entries) {
    const chain = [entry.tag];
    let cursor = entry;
    while (cursor.parent !== undefined) {
      const parent = parentOf(cursor);
      // Unresolved above here, and already refused as such: an open chain
      // bounds nothing, so there is no depth left to judge.
      if (parent === undefined) break;
      if (chain.includes(parent.tag)) {
        refuse(
          entry,
          "parent",
          `the chain of parents above "${entry.tag}" closes on ` +
            `"${parent.tag}" (${chain.join(" under ")}): an entry above ` +
            `itself is no chain of parents at all`,
        );
        break;
      }
      chain.push(parent.tag);
      cursor = parent;
      if (chain.length > maxEntryDepth) {
        refuse(
          entry,
          "parent",
          `the chain of parents from "${entry.tag}" up ` +
            `(${chain.join(" under ")}) is deeper than maxEntryDepth ` +
            `(${maxEntryDepth})`,
        );
        break;
      }
    }
  }

  /**
   * The `blockedBy` edges the scope arms below refuse, keyed by the gate
   * field their author wrote — so the cycle arm after them can drop them
   * rather than refuse one edge twice. The key records *that* an arm refused
   * the edge and never which arm did: a refused edge is one its author must
   * cut whatever closed on it, and the cut is the same field either way, so
   * neither arm is the special case (`.claude/rules/engineering.md`, *The fix
   * lands at the mechanism*).
   *
   * Both arms can refuse an edge a cycle also runs through. A containment
   * edge does so by construction — the descendant inherits the gate naming
   * it, which is the half of the containment reason the refusal already
   * states ({@link CONTAINMENT_BLOCKED_BY_WHY}) — and a step reaching outside
   * its own work entry closes one whenever the step it names reaches back.
   */
  const refusedEdges = new Set<string>();
  const edgeKey = (declarer: string, index: number): string =>
    `${declarer}\u0000${index}`;

  for (const entry of entries) {
    if (entry.gate.kind !== "blockedBy") continue;
    /**
     * Every tag in this entry's own containment, against how the refusal
     * names it — read for every kind, since what cannot resolve is the
     * containment and not the pair of kinds at its ends ({@link
     * CONTAINMENT_BLOCKED_BY_SCOPE}). The subtree comes from {@link
     * descendantsOf} rather than a second descent beside it, and the walk up
     * is bounded by the cap the way {@link workEntryOf} is: a chain long
     * enough to exhaust it is one the depth rule above has already refused.
     */
    const containment = new Map<string, string>();
    for (const below of descendantsOf(entries, entry.tag)) {
      containment.set(below.tag, `is a ${below.kind} entry it contains`);
    }
    let above = parentOf(entry);
    for (let step = 0; above !== undefined && step <= maxEntryDepth; step++) {
      containment.set(above.tag, `is a ${above.kind} entry that contains it`);
      above = parentOf(above);
    }
    /**
     * The work entry whose steps a step's blockers are bounded to — the
     * narrower scope, read only where the containment rule admitted the tag:
     * a containment edge can be declared nowhere, so the escape the step
     * scope names ({@link STEP_BLOCKED_BY_ESCAPE}) would be wrong advice for
     * one, and one edge earns one refusal.
     */
    const own = entry.kind === "step" ? workEntryOf(entry) : undefined;
    entry.gate.tags.forEach((tag, index) => {
      /**
       * One edge, one refusal: every arm that refuses this edge withholds it
       * through the one door, so an author reading the field is handed the
       * scope it can act on and not that scope and a loop the same cut
       * already opens.
       */
      const refuseEdge = (message: string): void => {
        refusedEdges.add(edgeKey(entry.tag, index));
        refuse(entry, `gate.tags.${index}`, message);
      };
      const relation = containment.get(tag);
      if (relation !== undefined) {
        refuseEdge(
          `${CONTAINMENT_BLOCKED_BY_SCOPE}, and "${tag}" ${relation}; ` +
            `${CONTAINMENT_BLOCKED_BY_WHY}`,
        );
        return;
      }
      if (entry.kind !== "step") return;
      const outside = (what: string): void =>
        refuseEdge(
          `${STEP_BLOCKED_BY_SCOPE}, and "${tag}" ${what}; ` +
            `${STEP_BLOCKED_BY_ESCAPE}`,
        );
      const blocker = byTag.get(tag);
      if (blocker === undefined) {
        outside("names no entry in the queue");
        return;
      }
      if (blocker.kind !== "step") {
        outside(`is a ${blocker.kind} entry`);
        return;
      }
      const theirs = workEntryOf(blocker);
      if (theirs?.tag !== own?.tag) {
        outside(
          theirs === undefined
            ? "is a step of no work entry"
            : `is a step of "${theirs.tag}"`,
        );
      }
    });
  }

  /**
   * Every entry's **effective** blockers — its own `blockedBy` tags together
   * with every ancestor's, nearest first, which is the fold pickability
   * already takes over the same gates ({@link isPickableNow}). Read once per
   * listing so the search below walks one graph.
   *
   * The fold is what makes the cycle visible: a gate declared on a group
   * holds its whole subtree, so two entries can wait on each other without
   * either one carrying a `blockedBy` of its own. Each edge keeps the entry
   * that declared it and the index it sits at, because that pair — not the
   * entry the edge reaches *from* — is the field an author can cut.
   */
  const effectiveEdges = new Map<string, readonly BlockerEdge[]>(
    entries.map((entry) => [
      entry.tag,
      [entry, ...ancestorsOf(entries, entry)]
        .flatMap((declarer) =>
          declarer.gate.kind === "blockedBy"
            ? declarer.gate.tags.map((tag, index) => ({ tag, declarer, index }))
            : [],
        )
        .filter(
          (edge) => !refusedEdges.has(edgeKey(edge.declarer.tag, edge.index)),
        ),
    ]),
  );
  const blockersOf = (of: PendingEntry): readonly string[] =>
    (effectiveEdges.get(of.tag) ?? []).map((edge) => edge.tag);

  // One finding per offending edge: two entries on one cycle name two
  // different hops, while two entries inheriting the *same* hop name one
  // field, and a reader is handed each cut once.
  const named = new Set<string>();
  for (const entry of entries) {
    const edges = effectiveEdges.get(entry.tag) ?? [];
    if (edges.length === 0) continue;
    const cycle = blockerCycleFrom(entry, byTag, blockersOf);
    if (cycle === undefined) continue;
    // The hop out of this entry is an effective edge, so the refusal names
    // the field its author wrote — this entry's own gate where it declared
    // one, and the ancestor's where the gate is inherited. Nearest first, so
    // an entry restating a gate above it is told about its own.
    const hop = edges.find((edge) => edge.tag === cycle[1])!;
    const key = edgeKey(hop.declarer.tag, hop.index);
    if (named.has(key)) continue;
    named.add(key);
    refuse(
      hop.declarer,
      `gate.tags.${hop.index}`,
      `the blockers above "${entry.tag}" close on it ` +
        `(${cycle.join(" blocked by ")}): an entry waiting on itself is ` +
        `reported queued and can never be picked` +
        (hop.declarer.tag === entry.tag
          ? ""
          : `, and "${entry.tag}" inherits this gate from ` +
            `"${hop.declarer.tag}" above it`),
    );
  }

  return errors;
}

/**
 * One `blockedBy` tag as the queue read sees it: the tag it names, the entry
 * whose gate declares it, and the index it sits at in that gate's own `tags`.
 *
 * The declarer travels with the tag because an inherited gate's edge is
 * cuttable only where it was written: an entry that reaches a blocker through
 * the group above it has no field of its own to name.
 */
interface BlockerEdge {
  readonly tag: string;
  readonly declarer: PendingEntry;
  readonly index: number;
}

/**
 * A path of `blockedBy` edges from `entry` back to `entry` — the cycle it
 * sits on, naming every entry the cycle runs through in the order the edges
 * lead, or `undefined` where no edge leads back.
 *
 * `blockedBy.tags` is a DAG's parent list (`spec/pending.md`, *The entry
 * core*), and a cycle in it is a shape no gate downstream can see: the
 * entries parse, `flume status` reports them queued, both order walks are
 * guarded against the loop — and the only symptom is that none of them ever
 * ships. So the queue-wide read refuses it where it refuses a `parent` cycle,
 * rather than leaving a marker every consumer must remember to inspect
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * The edges are the caller's to supply, and the caller folds each entry's own
 * gate together with every ancestor's: a cycle standing only in inherited
 * gates runs through entries whose own gate is open, so a search over
 * declared edges alone leads nowhere back from any of them.
 *
 * An edge one of the caller's scope rules already refused — reaching into its
 * declarer's containment ({@link CONTAINMENT_BLOCKED_BY_SCOPE}), or out of a
 * step's own work entry ({@link STEP_BLOCKED_BY_SCOPE}) — is withheld from
 * the graph by the caller, so an edge whose author has already been handed
 * the cut is not refused a second time here.
 *
 * A tag naming no entry in the queue is **not** an edge here and not a
 * finding: a blocker outside the queue has already shipped by the membership
 * read the gate switch takes ({@link gateSettled}), so it closes nothing and
 * is admitted. The search is over reachability of `entry.tag`, so
 * one visited set spans every branch — a blocker that led nowhere back on one
 * path leads nowhere back on the next.
 */
function blockerCycleFrom(
  entry: PendingEntry,
  byTag: ReadonlyMap<string, PendingEntry>,
  blockersOf: (of: PendingEntry) => readonly string[],
): readonly string[] | undefined {
  const visited = new Set<string>();
  const walk = (
    cursor: PendingEntry,
    path: readonly string[],
  ): readonly string[] | undefined => {
    for (const tag of blockersOf(cursor)) {
      if (tag === entry.tag) return [...path, tag];
      const blocker = byTag.get(tag);
      if (blocker === undefined || visited.has(tag)) continue;
      visited.add(tag);
      const closed = walk(blocker, [...path, tag]);
      if (closed !== undefined) return closed;
    }
    return undefined;
  };
  return walk(entry, [entry.tag]);
}

/**
 * Whether this entry is a **root `group`** — the one shape the forest files a
 * goal as (`spec/pending.md`, *The queue is a forest*), read off the two core
 * fields the engine already parses: a `group` organizes rather than
 * dispatches, and a root one has no group above it to organize *it*.
 *
 * Declared, never inferred from what the entry has beneath it: a goal filed
 * this tick and not yet decomposed has no descendants and is still one. And
 * never off a rank or a label — where a goal ranks among those standing is a
 * consumer's own declared field, and an engine predicate keyed on it would be
 * reading a convention the engine never agreed to
 * (`.claude/rules/engine-boundary.md`, *Capability vs convention*).
 */
export function isGoal(entry: PendingEntry): boolean {
  return entry.kind === "group" && entry.parent === undefined;
}

/** One entry of a subtree, with the depth {@link subtreeOf} answered it at. */
export interface SubtreeEntry {
  readonly entry: PendingEntry;
  /** `1` for a direct child of the walked tag, one more per level below. */
  readonly depth: number;
}

/**
 * The subtree below `tag` in the queue's forest — every entry under it, not
 * the direct children, walked depth-first and each answered with its depth: a
 * goal's epics, their work entries, and those entries' steps all come back
 * from one call, in the shape a reader can nest.
 *
 * The subtree is the point. A group leaves the queue with its *last
 * descendant* and a work entry's footprint is its steps' too
 * (`spec/pending.md`, *The queue is a forest*), and both read a subtree a
 * child lookup cannot see: a group whose only child shipped while that
 * child's own step did not is a group with a descendant still queued, and a
 * child lookup calls it empty. The depth is the second half of that fact —
 * the level each entry sits at is what this walk already knows on its way
 * down, so a consumer rendering the forest reads it here rather than
 * rebuilding the descent to recover it
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * **The order is the caller's.** `siblingOrder` sequences each parent's
 * children before the descent into them, so the whole subtree comes back in
 * the order the caller asked for; with none supplied the siblings keep the
 * listing's own, which is all a caller reading the subtree as a set wants.
 * The engine picks no comparator of its own here — which order a forest reads
 * in is the consumer's statement, and one chosen here would ship as every
 * consumer's (`.claude/rules/engine-boundary.md`, *Surface, not
 * prescription*).
 *
 * What the walk does owe is termination, and the visited set is what makes
 * that a guarantee rather than an assumption about the caller's listing: a
 * chain of parents that closes on itself is refused by the queue-wide read
 * ({@link queueForestErrors}), but this function is handed a list, not that
 * verdict. A tag naming no entry has no subtree and comes back empty.
 */
export function subtreeOf(
  entries: readonly PendingEntry[],
  tag: string,
  siblingOrder?: (a: PendingEntry, b: PendingEntry) => number,
): SubtreeEntry[] {
  const children = new Map<string, PendingEntry[]>();
  for (const entry of entries) {
    if (entry.parent === undefined) continue;
    const siblings = children.get(entry.parent);
    if (siblings === undefined) children.set(entry.parent, [entry]);
    else siblings.push(entry);
  }
  if (siblingOrder !== undefined)
    for (const siblings of children.values()) siblings.sort(siblingOrder);

  const below: SubtreeEntry[] = [];
  const seen = new Set<string>([tag]);
  const walk = (parent: string, depth: number): void => {
    for (const child of children.get(parent) ?? []) {
      if (seen.has(child.tag)) continue;
      seen.add(child.tag);
      below.push({ entry: child, depth });
      walk(child.tag, depth + 1);
    }
  };
  walk(tag, 1);
  return below;
}

/**
 * Every entry below `tag`, flattened — {@link subtreeOf} for the callers that
 * read the subtree as a set and need no depth. One call of that walk rather
 * than a second descent beside it (`.claude/rules/engineering.md`, *A module
 * is one job*).
 */
export function descendantsOf(
  entries: readonly PendingEntry[],
  tag: string,
): PendingEntry[] {
  return subtreeOf(entries, tag).map(({ entry }) => entry);
}

/**
 * Every entry above `entry` in the queue's forest — its parent, that
 * parent's parent, and on to the root — nearest first.
 *
 * The complement of {@link descendantsOf}, and a separate walk rather than
 * that one inverted: a descent has to index every `parent` link in the
 * listing to find a subtree, while an ascent follows one link per level and
 * reads the rest of the queue not at all.
 *
 * A `parent` tag the listing does not hold ends the climb — the same reading
 * {@link descendantsOf} takes of a tag naming no entry, and the reading a
 * caller holding an entry it has not queued needs: the entry's own gate is
 * then the whole answer rather than an ancestor the listing cannot show.
 * Termination is the walk's to guarantee and not the caller's: a chain of
 * parents that closes on itself is refused by the queue-wide read
 * ({@link queueForestErrors}), but this function is handed a list, not that
 * verdict, so a tag already seen ends the climb too.
 */
function ancestorsOf(
  listing: readonly PendingEntry[],
  entry: PendingEntry,
): PendingEntry[] {
  const byTag = new Map(listing.map((e) => [e.tag, e] as const));
  const above: PendingEntry[] = [];
  const seen = new Set<string>([entry.tag]);
  let next = entry.parent;
  while (next !== undefined && !seen.has(next)) {
    seen.add(next);
    const parent = byTag.get(next);
    if (parent === undefined) break;
    above.push(parent);
    next = parent.parent;
  }
  return above;
}

// ---------- prompt rendering ----------

/**
 * Append the field-list separator to a rendered block, landing it on the
 * block's last line *before* any trailing `// comment` rather than after —
 * a "," past "//" is swallowed into the comment text instead of delimiting
 * the field that follows. A bare `indexOf("//")` also matches "//" occurring
 * inside a hint's own text (e.g. a URL like "https://..."), so require the
 * whitespace that only a real trailing comment marker carries.
 *
 * One home for both junctions the render has: extension-to-extension, and
 * core-to-extension — whose last core line carries a trailing comment too.
 */
function withListSeparator(block: string): string {
  const lastBreak = block.lastIndexOf("\n");
  const head = block.slice(0, lastBreak + 1);
  const line = block.slice(lastBreak + 1);
  const commentIndex = line.lastIndexOf(" // ");
  if (commentIndex === -1) return `${head}${line},`;
  return `${head}${line.slice(0, commentIndex).trimEnd()},  ${line.slice(commentIndex + 1)}`;
}

/**
 * Render the schema — core plus the chain's declared extension — as a
 * compact, prompt-friendly description. Injected into the plan prompt so
 * the schema in the prompt and the parser cannot drift: both are built from
 * the same declaration.
 *
 * The header's "fields not listed here are rejected" is a claim about the
 * composed validator, so every core field that validator accepts is named
 * here — including the ones a producer never authors, which render with the
 * instruction to carry or omit rather than as authorable shape. Pinned
 * against the real validator by tests/PendingSchema.test.ts, "every
 * engine-core field the composed validator accepts is named in the rendered
 * schema".
 *
 * The `parent` hint carries the rules the *queue-wide* read enforces
 * ({@link queueForestErrors}) — the kind pairings and the depth cap — in that
 * read's own words, and the `blockedBy` arm carries the two that bound a
 * gate: the scope a step's blockers keep and the containment no entry's may
 * reach into. They sit on no per-entry validator, so nothing else in
 * this block could state them, and a producer judged by a rule it was never
 * shown is judged by a schema it never read.
 *
 * `maxEntryDepth` is the cap those rules state: the chain's declared
 * `Chain.maxEntryDepth` (`src/Phase.ts`) where it declared one, and
 * otherwise the same {@link DEFAULT_MAX_ENTRY_DEPTH} every undeclared queue
 * read takes ({@link parsePendingQueue}) — so a caller passing neither has
 * one cap on both sides, and a caller declaring one passes it here as well
 * as to the parse or it states a bound its own read will not keep.
 *
 * We don't use zod-to-json-schema here — the rendered form is human/LLM
 * facing, not a JSON Schema document. Brevity matters more than completeness.
 */
export function renderSchemaForPrompt(
  extension?: EntryExtension,
  maxEntryDepth: number = DEFAULT_MAX_ENTRY_DEPTH,
): string {
  const tagRefinement = extension?.tag;
  const coreTagHint = `"<letters/digits/._()- only, no whitespace, ≤${TAG_MAX_LENGTH} chars>"`;
  const tagHint = tagRefinement
    ? `${coreTagHint} AND ${tagRefinement.hint}`
    : coreTagHint;

  /**
   * The rules the queue-wide read refuses a whole listing over
   * ({@link queueForestErrors}), in that read's own words and with the cap
   * this render was handed: a pairing and a depth are each a rule nothing on
   * the per-entry shape states, so a block without them hands a producer a
   * `parent` it can only guess at. The two blocker scopes ride the gate arm
   * they bound rather than this line.
   */
  const forestRules = [
    ...ENTRY_KINDS.map(parentRule),
    `a chain of parents is at most ${maxEntryDepth} deep, counted from a root`,
  ].join("; ");

  const extensionEntries = Object.entries(extension ?? {}).filter(
    ([name]) => name !== "tag",
  );
  const extensionLines = extensionEntries
    .map(([name, field], i) => {
      const line = `  "${name}": ${field.hint}`;
      return i === extensionEntries.length - 1 ? line : withListSeparator(line);
    })
    .join("\n");

  const coreLines = `  "tag": ${tagHint},   // unique; appears in commit msg; mechanical safety is the floor, a chain-declared refinement (if any) narrows further
  "gate": { "kind": "open" }                                  // ready to ship
        | { "kind": "blockedBy", "tags": ["OTHER-TAG", ...] }   // upstream blocks; non-empty, name every parent. Over its own containment: ${CONTAINMENT_BLOCKED_BY_SCOPE}, since ${CONTAINMENT_BLOCKED_BY_WHY}. Over the queue: ${STEP_BLOCKED_BY_SCOPE}; ${STEP_BLOCKED_BY_ESCAPE}.
        | { "kind": "parked",    "reason": "decision on ..." }  // human action needed
        | { "kind": "deferred",  "reason": "no consumer yet" }  // carried indefinitely
        | { "kind": "requiresCapability", "capability": "some-env-fact" },  // env gate; pickable iff the chain asserts this capability
  "dependsOnForks": [ "fork-slug", ... ],               // optional; foundational forks this rests on — not picked until the chain resolves every one. Omit if none.
  "kind": "work" | "step" | "group",                    // optional, default "work"; "work" is the dispatch unit and the only kind selection picks, "step" is part of a work entry and ships in its session, "group" organizes and leaves the queue with its last descendant. Omit for work.
  "parent": "OTHER-TAG",                                // optional; the entry this one is part of, by tag — one parent, so the queue is a forest. Omit for a root. Judged over the whole queue: a parent names an entry in it; ${forestRules} — a listing breaking any of these is refused whole.
  "files": {                                            // EVERY path the work legitimately touches — tests and incidentals included. Enforced on fanout: a scoped tick may write ONLY these paths ∪ the phase's channel paths; an under-declared entry trips the write guard. Every path here is one line, and the line's own edges are its delimiter: a path carrying a line break, or whitespace at either end, is refused, because the fence a scoped tick is shown states one path per line and a reader recovers neither spelling from it.
    "new":  [ { "path": "...", "description": "..." } ],
    "edit": [ { "path": "...", "description": "..." } ],
    "retire": [ "path", ... ]
  },
  "observedFiles": [ "path", ... ]                      // engine-maintained, never authored here: the dispatcher records the real footprint of an attempt that did not ship, so a retry partitions away from whatever it collided with. Carry it through unchanged when an entry already has one; omit it otherwise.`;

  const fields = extensionLines
    ? `${withListSeparator(coreLines)}\n${extensionLines}`
    : coreLines;

  return `Each pending entry MUST conform to this shape (fields not listed here are rejected):

{
${fields}
}

One entry per file, named "<tag>.json" directly under the queue directory — the filename and the "tag" field must agree. The queue's order is computed at every selection, never carried by a position or a filename. An empty directory is valid (means nothing pending).`;
}

// ---------- pickability ----------

/**
 * Pickability's one switch over `gate.kind`, over one entry's own gate —
 * {@link isPickableNow} folds it over the entry and each of its ancestors,
 * and nothing else reads it, because no consumer of a gate verdict wants one
 * entry's share of it.
 *
 * `blockedBy` is pickable iff every named blocker has left the queue — a DAG
 * with several parents resolves only once all of them land, never on the
 * first, and a blocker `queuedTags` does not hold counts as landed, since
 * leaving the queue is how a ship reads (`spec/pending.md`, *Pickability*).
 */
function gateSettled(
  entry: PendingEntry,
  queuedTags: ReadonlySet<string>,
  capabilities: ReadonlySet<string>,
): boolean {
  switch (entry.gate.kind) {
    case "open":
      return true;
    case "blockedBy":
      return entry.gate.tags.every((tag) => !queuedTags.has(tag));
    case "parked":
    case "deferred":
      return false;
    case "requiresCapability":
      return capabilities.has(entry.gate.capability);
  }
}

/**
 * An entry is pickable when every foundational fork it declares is resolved
 * AND its own gate and every one of its ancestors' gates are settled AND
 * none of them waits on a capability the chain hasn't asserted.
 *
 * Pickability's one switch lives at {@link gateSettled} and both of this
 * read's consumers reach it through here. Tooling reads it off the package's
 * exports and the chain API (`FlumeApi`, `src/flumeApi.ts`); the
 * dispatcher's own selection reaches it through `gateEligible`
 * (`src/selection.ts`), which hands over the queue this tick read and
 * composes nothing. A second spelling of the switch — or of the ancestor
 * climb — on either side is how the two could come to disagree about what
 * "pickable" means.
 *
 * `queue` is the listing the entry sits in, and the two facts it carries are
 * which blockers have settled and what stands above the entry — the gates and
 * the fork declarations alike: either one declared once on a goal therefore
 * holds its whole subtree ({@link ancestorsOf}). A caller holding an entry it
 * has not queued hands the listing the entry *would* join; a listing that
 * holds none of its ancestors answers over the entry's own declarations alone,
 * which is the reading a tooling caller with no forest means literally.
 *
 * `isForkResolved` is the foundations governor's injected predicate: it
 * answers "is this fork slug resolved?" for the consuming project. It
 * defaults to always-resolved, so a caller that supplies none — or an entry
 * none of whose ancestry declares a `dependsOnForks` — leaves the verdict to
 * the gates. The governor is asked over the same climb the gates take: a fork
 * declared once on a goal holds its whole subtree whatever each descendant's
 * gate says (`spec/pending.md`, *Pickability*), which is why a side-array
 * rather than a gate kind costs the inheritance nothing.
 *
 * `capabilities` is the chain's declared `Chain.capabilities` — the
 * environment facts it asserts. Defaults to empty, so a `requiresCapability`
 * gate is opt-in: unasserted by default, exactly as the env-gate variant it
 * generalized defaulted to non-pickable.
 */
export function isPickableNow(
  entry: PendingEntry,
  queue: readonly PendingEntry[],
  isForkResolved: (slug: string) => boolean = () => true,
  capabilities: ReadonlySet<string> = new Set(),
): boolean {
  const lineage = [entry, ...ancestorsOf(queue, entry)];
  // Foundations governor: a settled gate is not enough — every fork the
  // lineage declares must resolve. Cross-cuts every gate kind, so the whole
  // climb's declarations are read before the switch reads any of its gates.
  for (const member of lineage) {
    if (!member.dependsOnForks.every(isForkResolved)) return false;
  }
  const queuedTags = new Set(queue.map((e) => e.tag));
  for (const member of lineage) {
    if (!gateSettled(member, queuedTags, capabilities)) return false;
  }
  return true;
}

/**
 * One entry's own `files.new`/`edit`/`retire`, in declaration order — the
 * paths that entry's record states, with nothing read off the queue around
 * it. The two footprints below fold this over a subtree; nothing else reads
 * it, because no consumer of a footprint wants one entry's share of it.
 */
function ownDeclaredPaths(entry: PendingEntry): string[] {
  return [
    ...entry.files.new.map((f) => f.path),
    ...entry.files.edit.map((f) => f.path),
    ...entry.files.retire,
  ];
}

/**
 * A footprint: one entry's share of it, folded over that entry and every
 * descendant {@link descendantsOf} finds below it, deduped with first-seen
 * order kept.
 *
 * The one fold both footprints are made of, so the subtree a fence is composed
 * from and the subtree a partition collides on cannot be two different walks
 * (`.claude/rules/engineering.md`, *A module is one job*).
 */
function foldFootprint(
  listing: readonly PendingEntry[],
  entry: PendingEntry,
  share: (member: PendingEntry) => string[],
): string[] {
  const union = new Set<string>();
  for (const member of [entry, ...descendantsOf(listing, entry.tag)]) {
    for (const path of share(member)) union.add(path);
  }
  return [...union];
}

/**
 * The set of file paths an entry declares it will touch — its own
 * `files.new`/`edit`/`retire` and every one of its steps' together
 * (`spec/pending.md`, *The queue is a forest*). This is what the entry's
 * author committed to; it excludes dispatcher-observed writes
 * (`observedFiles`), which the entry never declared.
 *
 * A footprint is a property of an entry **in a listing**, never of the entry
 * alone, so the listing leads — as it does for {@link descendantsOf}, whose
 * walk this shares with the group's retirement rather than spelling a second
 * descent. `listing` is any listing the entry's descendants are in: the queue
 * a selection read, or the `steps` the engine already resolved for the slot
 * carrying the entry (`ShipContext.steps`, `src/Phase.ts`) — the walk reads
 * `parent` links alone, so either answers.
 *
 * Required and never defaulted: a listing that holds none of the descendants
 * yields a *narrower* footprint, which is a fence and a partition that both
 * read short, and silently (`.claude/rules/engineering.md`, *Loud or
 * nothing*). An empty listing is the caller saying there are no steps, which
 * every call site that has no queue to hand means literally.
 *
 * The fold is downward only. A leaf's subtree is empty, so an entry a
 * producer never decomposed reads exactly its own files, and a step reads its
 * own alone — never the work entry's above it.
 */
export function declaredPaths(
  listing: readonly PendingEntry[],
  entry: PendingEntry,
): string[] {
  return foldFootprint(listing, entry, ownDeclaredPaths);
}

/**
 * The set of file paths an entry would touch: {@link declaredPaths} over the
 * same subtree plus whatever `observedFiles` each of those entries carries.
 * Used by the fanout partitioner to decide which entries can run in parallel
 * worktrees, so two entries colliding only through a step never share a batch.
 *
 * `listing` is read exactly as {@link declaredPaths} reads it.
 */
export function touchedPaths(
  listing: readonly PendingEntry[],
  entry: PendingEntry,
): string[] {
  return foldFootprint(listing, entry, (member) => [
    ...ownDeclaredPaths(member),
    ...(member.observedFiles ?? []),
  ]);
}
