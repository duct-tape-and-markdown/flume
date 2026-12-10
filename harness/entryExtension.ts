/**
 * The entry extension the harness package declares (`spec/harness.md`, *The
 * entry extension*) — `summary`, `per`, `home`, `acceptance`, `tests[]`,
 * `pins[]`, `laneTests[]`, `notes`, with their caps and their hints, plus the optional
 * {@link CONTRACT_TOUCHING_FIELD} build's ship consult acts on
 * (`stopAfterContractTouchingShip`, `harness/contractStop.ts`), the
 * optional interface an entry states when it changes what its callers call,
 * and the optional {@link GOAL_RANK_FIELD} a goal carries.
 *
 * Each field is declared **once**, as the engine's `EntryExtensionField`:
 * the `schema` side validates at parse and gate time, the `hint` side
 * renders into the plan prompt through the engine's own
 * `renderSchemaForPrompt`. A prompt paragraph restating a hint, or a judge
 * re-checking a cap, is a second copy of a fact this module owns
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 *
 * A consumer adds fields here; it cannot take one away. {@link
 * entryExtension} merges the consumer's own beside the package's and refuses
 * a key that would displace one, naming it. That is the whole of the
 * "may add, may not remove" rule as mechanism rather than as prose.
 *
 * This module is shape alone. Whether a `per` path is one the cite locus
 * admits — the declared `specLocus` or the sweep's declared posture pages
 * (`admittedPaths`, `harness/citeResolver.ts`) — whether the cited section is
 * a heading in the gated commit, and whether a `tests[]` line runs red on the
 * base belong to the cite resolver, the `per` gate and the judge that read
 * this.
 */

import { z } from "zod";

import type { EntryExtension, EntryExtensionField } from "../src/PendingSchema.ts";
import { INBOX_PHASE, type Declaration } from "./declaration.ts";
import type { Lane, LaneCoverage } from "./runner.ts";

/**
 * The caps the package enforces, in characters. Public because they are the
 * package's opinion about entry prose, and because the hints below render
 * them rather than restating them — one number, read by the schema that
 * enforces it and by the prompt that announces it.
 */
export const ENTRY_CAPS = Object.freeze({
  /** `summary` is a one-liner; past this it is prose that belongs in `notes`. */
  summary: 200,
  /** `notes` is context, not a design document. */
  notes: 500,
});

/**
 * The cite that justifies the work: which file, which section of it. Shape
 * only — whether the path is one the consumer's cite locus admits, its
 * declared `specLocus` or the sweep's declared posture pages, and whether the
 * section is in the cited file belong to the cite resolver
 * (`citeResolver.ts`), which reads a cite as exactly this rather than as a
 * second `{ path, section }` beside it (`.claude/rules/engineering.md`,
 * *Derived state is computed, never restated beside its source*). An entry
 * that cannot carry a clean cite is a question for a human rather than a
 * queue entry.
 */
export const PerSchema = z.strictObject({
  path: z.string().min(1),
  section: z.string().min(1),
});

/**
 * A list of named lines — the shape `tests[]` and `pins[]` share. One
 * schema, three readers: the two fields below, and the judge gate that
 * narrows an entry's lines before ruling on them. A second spelling beside
 * this one is a lane the gate reads under a shape the queue was never
 * validated against (`.claude/rules/engineering.md`, *Derived state is
 * computed, never restated beside its source*).
 *
 * Defaulted rather than optional: an entry that names no line has an empty
 * list, and a reader that had to tell `undefined` from `[]` would be
 * deciding the same thing twice.
 */
export const NamedLinesSchema = z.array(z.string().min(1)).default([]);

/**
 * The entry's `laneTests[]`: a case only another host runs, named by the lane
 * that runs it and the title it carries (`spec/harness.md`, *The judges*).
 *
 * `lane` is the **CI lane's** name — the key that lane already files its
 * findings under (*CI lanes as a findings source*) — and not a runner lane,
 * which is a selection of the suite the judge itself drives. The two senses
 * meet on this field, and the one that decides a `laneTests[]` line's proof
 * is the CI lane: the line is owed there, so the lane's own red closes or
 * files it.
 *
 * Shape alone, which is what a reader narrowing a value that already parsed
 * takes (`judgeGate.ts`). The composed field below holds `lane` to the lanes
 * the declaration carries — {@link laneTestsSchema}, since that set is the
 * consumer's and this constant is the package's. Whether a case carrying the
 * title is skipped on this host stays the judge's.
 *
 * Defaulted rather than optional, for the reason {@link NamedLinesSchema}
 * is.
 */
export const LaneTestsSchema = z
  .array(
    z.strictObject({
      lane: z.string().min(1),
      title: z.string().min(1),
    }),
  )
  .default([]);

/**
 * The declared CI lane names — the one derivation the schema below refuses
 * against and the hint beside it announces, so the set a line is judged on
 * and the set a plan tick is told cannot drift apart.
 *
 * An absent `ci` reads as the empty set: a consumer who declared no lane and a
 * composition handed none have the same lanes available, which is none.
 */
const ciLaneNames = (ci: Declaration["ci"]): readonly string[] =>
  (ci ?? []).map((lane) => lane.name);

/**
 * {@link LaneTestsSchema} with every line's `lane` held to the CI lanes the
 * declaration carries — the field as {@link packageFields} composes it, and
 * the only place the two declared senses of a lane name are checked against
 * each other.
 *
 * A lane no declaration names is **refused**, not parsed: the line is owed to
 * that lane and nothing else can close it, because the judge reports the lane
 * verbatim and the inbox slice reads findings per declared lane
 * (`spec/harness.md`, *CI lanes as a findings source*). A typo'd or retired
 * name is therefore a line owed forever — never green, never filed — which is
 * a degraded input the queue carries indefinitely unless something refuses on
 * it (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * A declaration carrying no `ci` refuses every line, which is the same rule
 * over an empty set rather than a case beside it. The cost is stated rather
 * than hidden: a consumer whose second host is a human at a keyboard cannot
 * file a `laneTests[]` line, because there is no lane whose run could ever
 * close one — that case is a question for that human.
 */
function laneTestsSchema(ci: Declaration["ci"]) {
  const declared = ciLaneNames(ci);
  return LaneTestsSchema.superRefine((lines, ctx) => {
    lines.forEach((line, index) => {
      if (declared.includes(line.lane)) return;
      ctx.addIssue({
        code: "custom",
        path: [index, "lane"],
        message:
          `\`${line.lane}\` is not a declared CI lane — ` +
          (declared.length === 0
            ? "the declaration carries no `ci` at all"
            : `the declaration carries ${declared.map((name) => `\`${name}\``).join(", ")}`) +
          `. A laneTests[] line is owed to its lane until that lane's own run ` +
          `reports the title green, so a lane nothing reports is a line owed ` +
          `forever (spec/harness.md, The judges).`,
      });
    });
  });
}

/**
 * The lanes a `laneTests[]` line may name, as the hint announces them: the
 * declared names, or the sentence that says there are none.
 *
 * Rendered from the same list {@link laneTestsSchema} refuses on, because a
 * refusal whose valid values a plan tick cannot read is a gate that reverts a
 * tick for a fact nothing told it — and only `plan-inbox`'s prompt carries
 * the lanes otherwise (`inboxWindow.ts`).
 */
function ciLaneClause(ci: Declaration["ci"]): string {
  const declared = ciLaneNames(ci).map((name) => `\`${name}\``);
  if (declared.length === 0) {
    return (
      "; this declaration carries no CI lane, so no laneTests[] line can be " +
      "filed — a host-gated case with no lane to be owed to is a question " +
      "for a human"
    );
  }
  return (
    `; the declared lanes are ${declared.join(", ")}, and a line naming ` +
    `anything else is refused`
  );
}

/**
 * One `laneTests[]` line as the judge rules on it — the shape
 * {@link LaneTestsSchema} parses to, named here rather than respelled at the
 * judge (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */
export type LaneTest = z.output<typeof LaneTestsSchema>[number];

/**
 * The name of the risk flag `spec/loop.md`, *One tick is one fresh process*,
 * calls "marked contract-touching": an entry whose work changes a contract a
 * run already in flight cannot safely absorb.
 *
 * Three classes, one flag. One is supervisor-to-child — the
 * claim-inheritance env, the verdict paths, the exit-code map — frozen on a
 * supervisor resident at its launch version and live on every child it
 * spawns. The second is child-to-child: a wave that refills outlasts merges,
 * so it runs the code it started on beside siblings spawned after one
 * changed it, and every path two children read and write as one — the entry
 * claims, the locks, the branch grammar, the entry schema a ledger rewrite
 * parses the queue with — is a contract of the same kind. A move of one of
 * those leaves an older wave's claims invisible to a newer drain, which is
 * the second class's shape of the same livelock.
 *
 * The queue's own schema is on that list for the reason the claims are: the
 * ship that *accepts* a field the schema comes to require calls for a
 * backfill onto every standing entry, and a wave holding the earlier schema
 * refuses that write on its ledger rewrite, since the strict read refuses a
 * key its schema does not declare (`spec/harness.md`, *The entry
 * extension*). So the mark on a field-accepting ship is this rule's, not a
 * filing tick's reading of the day — the hint below is where that tick reads
 * it. Only the accepting ship: the second ship *requires* the field, which
 * narrows the schema, and a wave holding the earlier one still parses a
 * queue whose every entry carries it.
 *
 * The third is not a contract two processes agree on but a bound the engine
 * holds over itself: a ship that closes a path by which the engine executes
 * or spawns what it should not — what a render may run, what a gate may
 * spawn, how far a spawn's bound reaches. A wave that refills keeps that
 * path open for every entry it still admits, so closing one ends the run
 * too. Narrow on purpose: a change that alters no execution or spawn bound
 * is absorbed mid-run, and a consumer running the installed engine never
 * meets the class at all, since a merge to its trunk changes no code its
 * wave runs.
 *
 * One spelling, two readers: the field declared below, and
 * `stopAfterContractTouchingShip` (`harness/contractStop.ts`) reading it back
 * off the entries the span it answers for is shipping. A string literal at
 * the reader would be a second copy of this declaration's key, kept in sync
 * by discipline (`.claude/rules/engineering.md`, *Derived state is computed,
 * never restated beside its source*).
 */
export const CONTRACT_TOUCHING_FIELD = "contractTouching";

/**
 * The name of the goal rank (`spec/harness.md`, *The gates the discipline
 * needs*): the operator's ordering over the queue's goals, and the only rank
 * the queue carries now that nothing orders an entry by its filer's number.
 *
 * Declared here rather than in the engine core because the engine consumes no
 * rank: a number it does not order by is one implementation's convention
 * (`.claude/rules/engine-boundary.md`, *Capability vs convention*). The
 * package is where flume's own convention ships.
 *
 * One spelling, two readers: the field declared below, and the goal-rank gate
 * reading it off a queued entry (`harness/gates.ts`). A string literal at the
 * gate would be a second copy of this declaration's key, kept in step by
 * discipline (`.claude/rules/engineering.md`, *Derived state is computed,
 * never restated beside its source*).
 */
export const GOAL_RANK_FIELD = "rank";

/**
 * What the running lane will not reach, as a clause on the three named-line
 * hints — the reader `spec/harness.md`, *The runner interface* names for
 * `Runner.lanes` and `Runner.coverage`.
 *
 * Informs, never refuses. An entry's `files` is a prediction build is not
 * held to, so no gate can rule on where a line's test will land; what plan
 * can be given is the files at authorship, while it is still choosing which
 * behavior to name. The files are the test tool's own answer, so the clause
 * names what no judge reaches rather than a vocabulary a consumer typed
 * beside its test config (`.claude/rules/engine-boundary.md`, *Surface, not
 * prescription*).
 *
 * Three readings, and only the middle one is silent:
 *
 * - **No coverage known** — the tool has no listing operation, or its
 *   listing failed here. Said out loud with the reason: plan is choosing
 *   titles against a judge whose reach nobody can state, and a silence there
 *   reads as "everything is reachable" (`.claude/rules/engineering.md`,
 *   *Loud or nothing*).
 * - **Known and empty** — the tool answered and the running lane leaves
 *   nothing out. Nothing to say, and a sentence saying so is one every plan
 *   tick pays for and no plan tick can act on.
 * - **Known files** — named, so a line whose test would land in one of them
 *   is a line plan does not write.
 *
 * Empty too where no runner is in hand at all, which is a composition handed
 * nothing rather than a consumer whose tool said nothing.
 */
function laneClause(lanes: readonly Lane[], coverage: LaneCoverage | undefined): string {
  const running = lanes.find((lane) => lane.runs);
  if (running === undefined || coverage === undefined) return "";
  const lead = `; the lane that runs (${running.name})`;
  if (coverage.kind === "unknown") {
    return (
      `${lead} reports no coverage — ${coverage.reason} — so which files a ` +
      `line's test can land in and still be judged is not known here`
    );
  }
  if (coverage.uncovered.length === 0) return "";
  return (
    `${lead} does not reach ${coverage.uncovered.join(", ")}, so a line whose ` +
    `test lands there is carried by nothing the judge sees`
  );
}

/**
 * `read`, called at most once however many readers ask.
 *
 * The clause above is the one hint value that costs a spawn — the test tool's
 * own listing ({@link ExtensionContext.coverage}) — and three fields carry
 * it. Deferred rather than computed at composition because every chain load
 * composes this extension and most of them never render a prompt: `flume
 * status`, a queue parse, a gate reading the ledger. Once, because the three
 * hints are three readers of one fact.
 */
function once<T>(read: () => T): () => T {
  let answer: { value: T } | undefined;
  return () => (answer ??= { value: read() }).value;
}

/**
 * The package's fields, in the order a plan prompt reads them in — this
 * declaration's order, since `renderSchemaForPrompt` renders them in it —
 * with {@link CONTRACT_TOUCHING_FIELD}, the intended interface and
 * {@link GOAL_RANK_FIELD} last.
 *
 * The order is this function's to pick and nothing elsewhere to keep step
 * with: the fields the discipline reads, with their caps and hints, are held
 * by this schema and by no roster in the spec (`spec/harness.md`, *The entry
 * extension*), so there is no second listing for a reordering here to
 * contradict.
 *
 * Built per composition rather than held as a constant, because three of the
 * hints carry {@link laneClause} and one field's schema is held to the
 * declared CI lanes ({@link laneTestsSchema}) — both the consumer's, neither
 * the package's to hold as a constant. Those three carry theirs as a getter:
 * the clause costs the consumer's test tool a listing, and a composition that
 * renders no prompt must not pay for one ({@link once}).
 *
 * No hint here names a test tool. The judge speaks to whatever runner the
 * consumer declared (`spec/harness.md`, *The runner interface*), so a hint
 * that said "vitest" would be the package teaching every consumer's plan
 * phase a tool half of them do not run.
 */
function packageFields(context: ExtensionContext) {
  const lane = once(() => laneClause(context.lanes ?? [], context.coverage?.()));
  return {
    summary: {
      schema: z.string().min(1).max(ENTRY_CAPS.summary),
      hint: `"one-line what (≤${ENTRY_CAPS.summary} chars)"`,
    },
    per: {
      schema: PerSchema,
      hint: `{ "path": "the file that justifies this work, inside the declared spec locus or the sweep's declared posture pages", "section": "exact heading text, no leading '#'" }`,
    },
    /**
     * The layer whose mechanism carries the work (`spec/harness.md`, *The
     * entry extension*): the engine, the package, or the consumer's own
     * declaration, in whatever vocabulary the consumer's rulings use for
     * its layers — which is why the schema is a string and not an enum of
     * three names the package picked (`.claude/rules/engine-boundary.md`,
     * *Capability vs convention*).
     *
     * Not a judgment a plan tick makes: the home is **read off the ruling
     * the `per` cites**, in that ruling's words, and a ruling that names a
     * behavior and no home is underspecified — the move there is a question
     * naming the missing home, never an entry carrying a home derive chose
     * for it. The hint carries that rule, because the tick that would invent
     * one reads the hint.
     *
     * Declared beside the cite it is read from rather than beside the
     * acceptance criterion build renders it next to: this order is the plan
     * prompt's render order, and what a plan tick needs beside `home` is the
     * `per` it comes out of.
     *
     * Required, so an entry that names no layer never reaches a build tick:
     * the parse refuses it here, naming the field, rather than leaving the
     * placement to whatever every gate happens to pass. Nothing here judges
     * where the work actually landed — a gate rules on an entry's shape and
     * never on its code's placement, so the home reaches build as a
     * statement build is answerable for.
     */
    home: {
      schema: z.string().min(1),
      hint: `"the layer whose mechanism carries this work, in the vocabulary the cited ruling uses for its layers" — read off the ruling the \`per\` cites, in that ruling's words, and never supplied here: a ruling that names a behavior and no home is underspecified, so the move is a question naming the missing home rather than an entry`,
    },
    acceptance: {
      schema: z.string().min(1),
      hint: `"what turns green when this is done"`,
    },
    /**
     * Acceptance decomposed: one line per behavior the work must pin, written
     * as a test title. The behavior only — which file the test lands in is
     * build's call, and a declared path would be both a second copy of `files`
     * and plan prescribing inside build's lane.
     */
    tests: {
      schema: NamedLinesSchema,
      get hint() {
        return `[ "behavior this entry introduces or changes" ] — one per behavior, written as a test title: build titles a passing test with the line verbatim; the judge proves it passes, then proves it fails on the pre-fix tree; the file is build's call${lane()}`;
      },
    },
    /**
     * A property that already holds and gains its check here — an agreement
     * pin, a doc-to-source scan. Judged green only: red-on-base cannot apply
     * to a test whose subject was true before the entry, and refusing it turns
     * a real pin back into prose. Plan chooses the list a line belongs to.
     */
    pins: {
      schema: NamedLinesSchema,
      get hint() {
        return `[ "property that already holds and gains its check here" ] — same title discipline as tests[]; judged green, never red on the base${lane()}`;
      },
    },
    /**
     * A behavior only another host can run — the case a host-gated defect
     * ships (`.claude/rules/engineering.md`, *A fix ships the test that would
     * have caught it*). Named by the CI lane that runs it and the title it
     * carries: on the build host the case is skipped, so the judge reports the
     * line owed to that lane rather than green, and the lane's own red is
     * what files or closes it.
     */
    laneTests: {
      schema: laneTestsSchema(context.ci),
      get hint() {
        return `[ { "lane": "a declared CI lane's name", "title": "behavior only that lane's host can run" } ] — for a case this host cannot run at all: same title discipline as tests[], written skipped on every other host so the suite reports it skipped and never failed. The judge reports each owed to its lane and never green, so the lane is the proof: a red title files as that lane's finding and a run on the tip reporting it green closes it. A behavior this host can run belongs in tests[]${ciLaneClause(context.ci)}${lane()}`;
      },
    },
    notes: {
      schema: z.string().max(ENTRY_CAPS.notes).optional(),
      hint: `"≤${ENTRY_CAPS.notes} chars; optional context not in the spec"`,
    },
    /**
     * The risk flag build's ship consult acts on: shipping a marked entry
     * ends the run (`stopAfterContractTouchingShip`,
     * `harness/contractStop.ts`), because a run meeting its own changed
     * contract mid-flight is the livelock `spec/loop.md` documents.
     * Every class {@link CONTRACT_TOUCHING_FIELD} names arms it, and the hint
     * carries all of them, because nothing but a plan tick's judgment sets
     * this field and the hint is where that tick reads the rule — the
     * narrowing included, since a tick told only what to mark has no way to
     * leave an ordinary change unmarked.
     *
     * Optional and unset by default, so a consumer whose plan never marks an
     * entry never meets the stop. Nothing reads the value but that consult,
     * so nothing beyond the boolean is enforced on it.
     */
    [CONTRACT_TOUCHING_FIELD]: {
      schema: z.boolean().optional(),
      hint: `true when the work changes a contract a run already in flight cannot absorb — one a resident loop supervisor and a fresh tick child must agree on (the claim-inheritance env, the verdict paths, the exit-code map), or one two tick children share, since a wave that refills runs the code it started on beside siblings spawned after a merge changed it: every path two children read and write as one — the entry claims, the locks, the branch grammar, the entry schema a ledger rewrite parses the queue with — is the second kind. The queue's schema is on that list for the reason the claims are: the ship that accepts a field the schema comes to require calls for a backfill onto every standing entry, and a wave holding the earlier schema refuses that write on its ledger rewrite, so mark the accepting ship and not the later one that requires the field. True too when the ship closes a path by which the engine executes or spawns what it should not — what a render may run, what a gate may spawn, how far a spawn's bound reaches — since a wave that refills keeps that path open for every entry it still admits. Narrow on purpose: a change that alters no execution or spawn bound is absorbed mid-run and goes unmarked. Shipping a marked entry ends the run; omit otherwise`,
    },
    /**
     * The interface the work intends, for an entry that adds to or changes
     * what code outside the modules it touches calls. Build reads it beside
     * the acceptance criterion: acceptance says what turns green, this says
     * what shape turns it.
     *
     * Three parts, and a present field carries all three or is **refused**
     * naming the one it is missing. Two of them state the surface from both
     * sides — what a caller gains and what it no longer has to know — and the
     * third is the alternative that lost, with why. A design handed over
     * without its rejected shape reads as the only one anyone considered, so
     * build re-opens the choice it was supposed to inherit; a partial one is a
     * degraded input, and nothing downstream can refuse on it later
     * (`.claude/rules/engineering.md`, *Loud or nothing*).
     *
     * Optional, because most entries change no caller's view, and **whether
     * an entry needs one is plan's judgment** — no gate re-decides it. The
     * schema rules on completeness alone: a strict object, so a fourth part
     * is refused rather than reaching build as shape nothing announced.
     */
    interface: {
      schema: z
        .strictObject({
          changes: z.string().min(1),
          hides: z.string().min(1),
          rejected: z.string().min(1),
        })
        .optional(),
      hint: `{ "changes": "what callers outside the touched modules gain or call differently", "hides": "what the shape stops asking a caller to know", "rejected": "the alternative shape this turns down, and why it lost" } — optional, for an entry that adds to or changes what code outside its own modules calls; all three parts or the entry is refused, and omitted entirely where no caller's view moves`,
    },
    /**
     * The goal rank {@link GOAL_RANK_FIELD} names: where this goal sits in the
     * operator's ordering of them.
     *
     * Shape alone here, and the shape is a whole number — **which entry may
     * carry one, and which commit may write one, are the goal-rank gate's**
     * (`harness/gates.ts`). Neither is expressible as a field schema: a
     * declared field's validator is handed its own value and nothing beside
     * it, so `kind`, `parent` and the commit that moved the number are all
     * out of its reach. The hint states both rules because the plan tick that
     * would break one reads the hint, not the gate.
     *
     * Optional on the schema and **required by that gate of every root
     * `group`**: a goal with no rank has no place in the operator's ordering,
     * which is the one thing the number is for.
     */
    [GOAL_RANK_FIELD]: {
      schema: z.number().int().optional(),
      hint: `a whole number, lowest first — where this goal sits in the operator's ordering of them. Carried by every root \`group\` and by nothing else: a \`work\` or \`step\` entry with one, a group under a parent with one, or a root group without one is refused. Written only by the slice that drains the records (\`${INBOX_PHASE}\`), and only from the record that stated it — the rank is the operator's lever, so a tick that set one itself would be pulling it`,
    },
  } satisfies Record<string, EntryExtensionField>;
}

/** Thrown when a consumer's extension would displace a package field. */
export class EntryFieldRemovalError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(
      `entry extension field "${field}" is the harness package's own and ` +
        `cannot be redeclared or removed (spec/harness.md, The entry ` +
        `extension). Add fields under other names.`,
    );
    this.field = field;
    this.name = "EntryFieldRemovalError";
  }
}

/**
 * The consumer's own values the package's fields are composed against — the
 * two senses of a lane this package carries, each reaching a different half
 * of the composition.
 *
 * Both are optional, and an omitted one is a composition that was handed
 * nothing rather than a consumer who declared nothing: the two coincide,
 * because what a field does with an empty set is what it does with a set the
 * declaration left empty.
 */
export interface ExtensionContext {
  /**
   * The consumer's runner's lanes (`spec/harness.md`, *The runner
   * interface*): the running lane's name opens the clause the `tests[]`,
   * `pins[]` and `laneTests[]` hints carry. Informs alone — omitted where no
   * runner is in hand, and a hint is not something a parse can refuse on.
   */
  readonly lanes?: readonly Lane[] | undefined;
  /**
   * That runner's coverage read, as a function rather than an answer
   * (`Runner.coverage`): the answer costs a spawn of the consumer's test
   * tool, and most compositions of this extension never render a hint at
   * all. Called at most once per composition, by the first hint read.
   *
   * Handed separately from `lanes` because the two are different kinds of
   * fact: the roster is a static declaration this package refuses on, and
   * the coverage is what the tool answered about it.
   */
  readonly coverage?: (() => LaneCoverage) | undefined;
  /**
   * The CI lanes the declaration carries (`spec/harness.md`, *CI lanes as a
   * findings source*) — the names a `laneTests[]` line's `lane` is held to,
   * so every composition that parses a queue is handed these. Read off
   * {@link Declaration} rather than respelled, so a lane field the schema
   * gains arrives here without a second edit.
   */
  readonly ci?: Declaration["ci"];
}

/**
 * The package's entry extension, with the consumer's own fields merged in
 * beside it.
 *
 * A consumer key naming a package field is refused rather than merged: a
 * redeclaration displaces the package's schema and hint, which is removal
 * spelled as addition, and it is exactly what the spec denies. The refusal
 * throws at chain load, where a half-adopted extension leaves nothing to run
 * a tick against (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * Shadowing an **engine-core** field is a different refusal with a different
 * owner: `composePendingEntry` already throws on it, so nothing here
 * re-derives that check beside it (*The fix lands at the mechanism*). A
 * consumer refining `tag` is passed through untouched — the engine composes
 * a refinement there as an intersection over its own mechanical floor.
 *
 * The halves of {@link ExtensionContext} reach different halves of the
 * composition: `lanes` and `coverage` inform three hints, `ci` is what the
 * `laneTests[]` schema refuses against ({@link laneTestsSchema}). Every composition that
 * parses a queue is handed `ci` — the chain's and the pending gate's alike —
 * or one field is held to two rules by the two readers of it.
 */
export function entryExtension(
  consumer?: EntryExtension,
  context: ExtensionContext = {},
): EntryExtension {
  const fields = packageFields(context);
  for (const field of Object.keys(consumer ?? {})) {
    if (field in fields) throw new EntryFieldRemovalError(field);
  }
  return { ...fields, ...consumer };
}
