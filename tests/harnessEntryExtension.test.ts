/**
 * The harness package's entry extension (`spec/harness.md`, *The entry
 * extension*), driven through the two engine surfaces that consume it: the
 * parser a gate runs and the renderer a prompt is built from.
 *
 * Every case here is an agreement gate (`.claude/rules/engineering.md`, *A
 * seam gate reads what the real writer wrote*). The claim under test is that
 * the declaration the prompt announces and the declaration the parser
 * enforces are one declaration, so both sides run for real: the package's
 * own `entryExtension()` goes into the engine's `renderSchemaForPrompt` and
 * into the engine's `parsePendingQueue`, and no hint text or cap is restated by
 * the tester's hand.
 *
 * The removal case hand-authors its input, which is the sanctioned shape —
 * no real consumer produces the extension a refusal exists to catch.
 */

import { readFile } from "node:fs/promises";

import { expect, it } from "vitest";

import {
  CONTRACT_TOUCHING_FIELD,
  ENTRY_CAPS,
  EntryFieldRemovalError,
  GOAL_RANK_FIELD,
  entryExtension,
} from "../harness/index.ts";
import type { Declaration, Lane, LaneCoverage } from "../harness/index.ts";
import { parsePendingQueue, renderSchemaForPrompt } from "../src/index.ts";
// The naming rule, not the package surface: a fixture composing an entry's
// own file takes the engine's spelling of `<tag>.json` rather than a second
// copy of it (`spec/pending.md`, *The ledger is a directory — one entry per
// file*).
import { entryFileName } from "../src/PendingSchema.ts";
import type { EntryExtension, QueueFile } from "../src/index.ts";
import { bulletOf, sectionOf } from "./helpers/docSections.ts";

/** The six the spec section lists, in the order it lists them. */
const SPEC_FIELDS = ["summary", "per", "acceptance", "tests", "pins", "notes"];

/**
 * The key the package declares the intended interface under, and the three
 * parts a present one carries. Spelled here because this is the side a parse
 * is driven from — an entry's author types these keys by hand — and because
 * every case below is about which of the three is missing, which no reader of
 * the declaration can say.
 */
const INTERFACE_FIELD = "interface";
const INTERFACE_PARTS = ["changes", "hides", "rejected"] as const;

/**
 * The key the package declares the work's home under, and one home in this
 * repo's own vocabulary for its layers. Spelled here for the same reason the
 * interface's key is: an entry's author types it by hand, and the value is
 * the consumer's word rather than anything a reader of the declaration could
 * read back off it.
 */
const HOME_FIELD = "home";
const HOME = "the harness package";

/** One complete interface, as an entry carrying all three parts states it. */
const wholeInterface: Record<string, string> = {
  changes: "entryExtension() declares one more optional field",
  hides: "which part of a present interface the schema refused on",
  rejected: "three optional strings — a two-part interface would reach build",
};

/**
 * The fields the running lane's exclusions ride: the two the spec section
 * lists and the host-gated one declared beside them, which shares their bar
 * on where a line's test may land.
 */
const NAMED_LINE_FIELDS = ["tests", "pins", "laneTests"];

/**
 * The fields the package declares among the six, keyed by the one each
 * follows: the work's home sits beside the cite it is read off, and the
 * host-gated named-line field sits beside the two it shares a bar with.
 */
const BESIDE: Record<string, readonly string[]> = {
  per: [HOME_FIELD],
  pins: ["laneTests"],
};

/**
 * Every field the package declares, in declaration order — which is render
 * order: those six, with {@link BESIDE}'s among them, then the package's risk
 * flag, the intended interface, and the goal rank last.
 */
const PACKAGE_FIELDS = [
  ...SPEC_FIELDS.flatMap((field) => [field, ...(BESIDE[field] ?? [])]),
  CONTRACT_TOUCHING_FIELD,
  INTERFACE_FIELD,
  GOAL_RANK_FIELD,
];

/**
 * One core-valid entry as its own queue file, with the extension fields a
 * caller wants over it — the queue is a directory of one entry per file
 * (`spec/pending.md`, *The ledger is a directory — one entry per file*), so
 * the fixture is the listing the real reader hands the parse.
 */
const entryQueue = (fields: Record<string, unknown>): QueueFile[] => [
  {
    file: entryFileName("SOME-TAG"),
    raw: JSON.stringify({
      tag: "SOME-TAG",
      gate: { kind: "open" },
      dependsOnForks: [],
      files: { new: [], edit: [], retire: [] },
      summary: "extract the package's entry extension",
      per: { path: "spec/harness.md", section: "The entry extension" },
      acceptance: "the six fields render and parse",
      tests: ["a behavior"],
      pins: [],
      // Carried by the base rather than by each caller: the field is
      // required, so an entry short of one is the refusal case, and every
      // case here about some *other* field needs a fixture that parses.
      [HOME_FIELD]: HOME,
      ...fields,
    }),
  },
];

/**
 * The same queue file with one of the base entry's own keys absent — the
 * shape an entry whose author never typed that field has, which is what a
 * required field's refusal case needs and no spread of `undefined` states as
 * plainly.
 *
 * Throws when the base never carried the key, so a field renamed out from
 * under a refusal case reds here instead of leaving the case asserting a
 * refusal over an input that was already whole.
 */
const entryQueueWithout = (field: string): QueueFile[] => {
  const [only] = entryQueue({});
  const entry = JSON.parse(only!.raw) as Record<string, unknown>;
  if (!(field in entry)) {
    throw new Error(`the base entry carries no "${field}" to omit`);
  }
  delete entry[field];
  return [{ ...only!, raw: JSON.stringify(entry) }];
};

/**
 * The CI lanes a declaration carries, as the composition is handed them — the
 * lane every `laneTests[]` line in this file is owed to.
 *
 * Typed as the declaration's own field rather than a bag shaped like one, so
 * a `ci` lane field the schema gains or renames reds here instead of leaving
 * a fixture the real chain would never compose from
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const CI = [
  { name: "win32", workflow: "ci.yml", job: "windows" },
] satisfies Declaration["ci"];

/** The lane name those lanes declare, read off them rather than respelled. */
const DECLARED_LANE = CI[0]!.name;

/**
 * A value for every field the package declares, so a parse over it reaches
 * the whole set the render leg already does. The values are the tester's —
 * only a human can choose one each field's schema accepts — but the *keys*
 * are checked against `entryExtension()`'s own before the parse, so a field
 * the package adds reds here instead of going unparsed behind a populated
 * set narrower than the claim.
 */
const everyPackageField: Record<string, unknown> = {
  summary: "extract the package's entry extension",
  per: { path: "spec/harness.md", section: "The entry extension" },
  [HOME_FIELD]: HOME,
  acceptance: "every declared field parses",
  tests: ["a behavior this entry introduces"],
  pins: ["a property that already holds"],
  laneTests: [{ lane: DECLARED_LANE, title: "a behavior only that lane's host runs" }],
  notes: "context the spec does not carry",
  [CONTRACT_TOUCHING_FIELD]: true,
  [INTERFACE_FIELD]: wholeInterface,
  // A whole number, which is the whole of the field's own schema: which entry
  // may carry one and which commit may write one are the goal-rank gate's
  // (`tests/harnessGates.test.ts`), so the parse leg here sees a bare rank.
  [GOAL_RANK_FIELD]: 2,
};

/** A Standard Schema that accepts anything — this file judges wiring, not validation. */
const anything = { "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) } } as const;

/** A consumer's own field — a name the package never declares. */
const riskField: EntryExtension = {
  risk: { schema: anything, hint: `"low" | "high"` },
};

it("the package's entry extension declares summary, per, acceptance, tests, pins and notes", () => {
  const extension = entryExtension();

  // The six the title names, in the spec's order — read as a subsequence of
  // the declaration rather than its prefix, since `laneTests[]` is declared
  // among them, beside the two named-line fields it shares a bar with. The
  // risk flag's own case is below.
  expect(Object.keys(extension).filter((key) => SPEC_FIELDS.includes(key))).toEqual(
    SPEC_FIELDS,
  );

  // The acceptance: every declared field reaches a prompt through the
  // engine's own renderer, each carrying the hint its declaration holds.
  // Read off the declaration rather than restated here — a hint list by the
  // tester's hand is the second copy this module exists to prevent.
  const rendered = renderSchemaForPrompt(extension);
  for (const [name, field] of Object.entries(extension)) {
    expect(rendered).toContain(`"${name}": `);
    expect(rendered).toContain(field.hint);
  }

  // Each hint appears once: a field rendered twice would satisfy the
  // `toContain` above while handing the agent two schemas for one field.
  for (const field of Object.values(extension)) {
    expect(rendered.split(field.hint)).toHaveLength(2);
  }

  // And the same declaration is what the parser enforces: the render is a
  // claim about a schema only if that schema is the one a gate runs.
  const parsed = parsePendingQueue(entryQueue({}), extension);
  expect(parsed.errors).toEqual([]);
  expect(parsed.entries).toHaveLength(1);
});

it("parsePendingQueue accepts an entry carrying a value for every field the package's entry extension declares", () => {
  // Composed with the declared lanes the fixture's `laneTests[]` line names:
  // `lane` is held to them, so a composition handed none would refuse the
  // line and this case would judge the refusal rather than the field set.
  const extension = entryExtension(undefined, { ci: CI });

  // Ahead of the parse: the fixture covers the declaration's whole key set,
  // read off the declaration rather than off this file's own list. Without
  // this the parse below would pass over whichever fields the fixture
  // happened to value, while reading as a claim about all of them.
  expect(Object.keys(everyPackageField).sort()).toEqual(Object.keys(extension).sort());

  // And every one of them survives the real parser, carrying its value out:
  // an optional field the schema silently dropped would leave the render
  // leg's set and the parse leg's disagreeing.
  const parsed = parsePendingQueue(entryQueue(everyPackageField), extension);
  expect(parsed.errors).toEqual([]);
  expect(parsed.entries).toHaveLength(1);
  expect(parsed.entries[0]).toMatchObject(everyPackageField);
});

/**
 * The roster a consumer reads before the hover text, read against the
 * declaration itself (`.claude/rules/engineering.md`, *Narration is the
 * ladder's bottom rung*, the `docs/` carve-out): the page states which fields
 * the package brings to an entry, so it is pinned for what it says against
 * the interface it describes.
 *
 * The names come from `entryExtension()` — the same call every other case here
 * drives — so a field added to the declaration reds this until the page names
 * it, and a rename carries the page with it. A list field is rostered with its
 * brackets, `tests[]` for `tests`: that is the page spelling a shape, not a
 * second name, so the suffix folds out before the compare.
 *
 * The span is the parenthetical roster inside the harness-package bullet,
 * rather than the bullet or the page whole: `docs/CHAIN-AUTHORING.md` walks a
 * consumer's *own* entry extension further down, under an example naming
 * `summary` and `per`, so a wider read would report a roster naming none of
 * the package's fields as complete. Nothing here restates a hint or a cap —
 * what a field means is the declaration's, and this is only which fields
 * exist.
 */
it("docs/CHAIN-AUTHORING.md names every field the package's entry extension declares", async () => {
  const fields = Object.keys(entryExtension());

  // Vacuity pin on the demand: the declaration handed over its whole set, the
  // risk flag included, before a page is read against it. A demand read as
  // empty is rostered in full by every page there is.
  expect(fields).toEqual(expect.arrayContaining(PACKAGE_FIELDS));

  const page = await readFile(
    new URL("../docs/CHAIN-AUTHORING.md", import.meta.url),
    "utf8",
  );
  const bullet = bulletOf(
    sectionOf(page, "## First: do you need to write one?"),
    "- **The harness package** — ",
  );
  const roster = /\bthe entry extension \(([^)]*)\)/.exec(bullet)?.[1] ?? "";
  const rostered = [...roster.matchAll(/`([^`]+)`/g)].map((match) =>
    match[1]!.replace(/\[\]$/, ""),
  );

  // Vacuity pin on the subject: the cut reached a roster of names. `bulletOf`
  // throws on an absent lead, and this is the other half — a parenthetical the
  // page reworded away would leave the verdict below green over no names. The
  // floor is one name rather than the declared count, so a page short of the
  // set reds at the verdict, where the diff names the field it is missing.
  expect(rostered.length).toBeGreaterThan(0);

  // The verdict, both ways over a closed roster: a field the package adds
  // cannot ship beside a page still naming the old set, and a field it retires
  // leaves no name standing there.
  expect([...rostered].sort()).toEqual([...fields].sort());
});

/**
 * The goal rank's own schema, which is the whole of what a field validator can
 * hold: a whole number. Placement and provenance need `kind`, `parent` and
 * the span the commit moved, none of which a per-field validator is handed,
 * so those are the goal-rank gate's (`tests/harnessGates.test.ts`).
 */
it("a goal rank that is not a whole number is refused", () => {
  const extension = entryExtension();

  // The passing side first, so the refusal below is this field's schema
  // ruling rather than a parse that refuses every rank.
  const whole = parsePendingQueue(entryQueue({ [GOAL_RANK_FIELD]: 4 }), extension);
  expect(whole.errors).toEqual([]);
  expect(whole.entries[0]).toMatchObject({ [GOAL_RANK_FIELD]: 4 });

  const fractional = parsePendingQueue(
    entryQueue({ [GOAL_RANK_FIELD]: 1.5 }),
    extension,
  );
  expect(fractional.errors).toHaveLength(1);
  expect(fractional.errors[0]).toMatchObject({ path: GOAL_RANK_FIELD });
});

it("a consumer field is merged into the entry extension beside the package's own", () => {
  const extension = entryExtension(riskField);

  expect(Object.keys(extension)).toEqual([...PACKAGE_FIELDS, "risk"]);

  // Beside, not instead: the package's own still parse and still render.
  const parsed = parsePendingQueue(entryQueue({ risk: "low" }), extension);
  expect(parsed.errors).toEqual([]);
  expect(parsed.entries[0]).toMatchObject({ risk: "low", summary: expect.any(String) });

  const rendered = renderSchemaForPrompt(extension);
  expect(rendered).toContain(riskField.risk!.hint);
  for (const name of PACKAGE_FIELDS) expect(rendered).toContain(`"${name}": `);
});

it("a consumer extension that drops a package field is refused, naming the field", () => {
  // Redeclaring a package field displaces its schema and its hint — removal
  // spelled as addition, which is what the spec section denies.
  for (const name of PACKAGE_FIELDS) {
    const usurper: EntryExtension = { [name]: { schema: anything, hint: `"anything"` } };
    expect(() => entryExtension(usurper)).toThrow(EntryFieldRemovalError);
    expect(() => entryExtension(usurper)).toThrow(new RegExp(`"${name}"`));
  }
  expect(SPEC_FIELDS.length).toBe(6);
  expect(PACKAGE_FIELDS.length).toBeGreaterThan(SPEC_FIELDS.length);
});

it("a summary past the package's cap is refused", () => {
  const extension = entryExtension();

  // At the cap, through the real parser — without this the refusal below
  // would pass over a schema that rejected every summary.
  const atCap = parsePendingQueue(
    entryQueue({ summary: "x".repeat(ENTRY_CAPS.summary) }),
    extension,
  );
  expect(atCap.errors).toEqual([]);

  const past = parsePendingQueue(
    entryQueue({ summary: "x".repeat(ENTRY_CAPS.summary + 1) }),
    extension,
  );
  expect(past.ok).toBe(false);
  expect(past.errors.map((e) => e.path)).toContain("summary");
});

it("a notes value past the package's cap is refused through the real parser", () => {
  const extension = entryExtension();

  // At the cap first, for the reason the summary pair above has one: a
  // schema that rejected every `notes` would satisfy the refusal alone.
  const atCap = parsePendingQueue(
    entryQueue({ notes: "x".repeat(ENTRY_CAPS.notes) }),
    extension,
  );
  expect(atCap.errors).toEqual([]);
  expect(atCap.entries[0]).toMatchObject({ notes: "x".repeat(ENTRY_CAPS.notes) });

  const past = parsePendingQueue(
    entryQueue({ notes: "x".repeat(ENTRY_CAPS.notes + 1) }),
    extension,
  );
  expect(past.ok).toBe(false);
  expect(past.errors.map((e) => e.path)).toContain("notes");
});

it("the package entry extension accepts an entry that omits contractTouching", () => {
  const extension = entryExtension();

  // Non-vacuity first: the field is really declared, so "omitting it parses"
  // is a statement about an optional field rather than about a key the
  // extension never had.
  expect(Object.keys(extension)).toContain(CONTRACT_TOUCHING_FIELD);

  // The ordinary entry — no risk flag — through the real parser.
  const omitted = parsePendingQueue(entryQueue({}), extension);
  expect(omitted.errors).toEqual([]);
  expect(omitted.entries).toHaveLength(1);
  expect(omitted.entries[0]).not.toHaveProperty(CONTRACT_TOUCHING_FIELD);

  // And the marked entry parses to the boolean the handoff reads back off
  // `FanoutEntryOutcome.extension`, so the two sides of that read agree.
  const marked = parsePendingQueue(
    entryQueue({ [CONTRACT_TOUCHING_FIELD]: true }),
    extension,
  );
  expect(marked.errors).toEqual([]);
  expect(marked.entries[0]).toMatchObject({ [CONTRACT_TOUCHING_FIELD]: true });

  // A non-boolean is refused, naming the field — without this the two cases
  // above would pass over a schema that accepted anything.
  const bogus = parsePendingQueue(
    entryQueue({ [CONTRACT_TOUCHING_FIELD]: "yes" }),
    extension,
  );
  expect(bogus.ok).toBe(false);
  expect(bogus.errors.map((e) => e.path)).toContain(CONTRACT_TOUCHING_FIELD);
});

it("the laneTests[] field parses a lane and a title, and is declared beside tests and pins", () => {
  const extension = entryExtension(undefined, { ci: CI });
  const declared = [{ lane: DECLARED_LANE, title: "walls a path only win32 refuses" }];

  // Declared among the named-line fields, so the prompt renders the three
  // bars together rather than leaving the host-gated one past `notes`.
  expect(Object.keys(extension).filter((key) => NAMED_LINE_FIELDS.includes(key))).toEqual(
    NAMED_LINE_FIELDS,
  );

  // Both halves survive the real parser, carrying their values out.
  const named = parsePendingQueue(entryQueue({ laneTests: declared }), extension);
  expect(named.errors).toEqual([]);
  expect(named.entries[0]).toMatchObject({ laneTests: declared });

  // Omitted parses as the empty list, so the judge reads one shape rather
  // than telling `undefined` from `[]`.
  const omitted = parsePendingQueue(entryQueue({}), extension);
  expect(omitted.errors).toEqual([]);
  expect(omitted.entries[0]).toMatchObject({ laneTests: [] });

  // And a line missing either half is refused, naming the field — without
  // this the two cases above would pass over a schema accepting anything.
  for (const bogus of [
    [{ lane: "win32" }],
    [{ title: "a case" }],
    ["a case"],
    [{ lane: "", title: "a case" }],
    [{ lane: "win32", title: "a case", extra: true }],
  ]) {
    const refused = parsePendingQueue(entryQueue({ laneTests: bogus }), extension);
    expect(refused.ok).toBe(false);
    expect(refused.errors.map((e) => e.path).join(" ")).toContain("laneTests");
  }
});

it("the rendered contract-touching hint names the contracts two tick children share", () => {
  const extension = entryExtension();
  const field = extension[CONTRACT_TOUCHING_FIELD];
  if (field === undefined) {
    throw new Error(`the package declares no "${CONTRACT_TOUCHING_FIELD}" field`);
  }

  // The hint under test is the declared one reaching a prompt through the
  // engine's own renderer — the agreement this file exists for, so the
  // phrases below are judged on what a plan tick actually reads.
  const rendered = renderSchemaForPrompt(extension);
  expect(rendered).toContain(field.hint);

  // Nothing but a plan tick's judgment sets this field, so the hint is the
  // whole rule as that tick meets it. Both sides of `spec/loop.md`, *One
  // tick is one fresh process*: the supervisor-to-child contract, and the
  // one two children share.
  expect(field.hint).toContain("supervisor");
  expect(field.hint).toContain("two tick children");

  // And the paths that spell the second kind, so "children" is not the word
  // standing alone: an entry moving any of them is one to mark.
  for (const shared of ["entry claims", "locks", "branch grammar"]) {
    expect(field.hint).toContain(shared);
  }
});

it("the rendered contract-touching hint names the queue's own entry schema among the paths two children share", () => {
  const extension = entryExtension();
  const field = extension[CONTRACT_TOUCHING_FIELD];
  if (field === undefined) {
    throw new Error(`the package declares no "${CONTRACT_TOUCHING_FIELD}" field`);
  }

  // The declared hint reaching a prompt through the engine's own renderer, as
  // the cases around this one drive it: judged on what a plan tick reads.
  const rendered = renderSchemaForPrompt(extension);
  expect(rendered).toContain(field.hint);

  // The schema is named *among* the shared paths, not in a sentence of its
  // own past them: the clause the second class is spelled in carries it
  // beside the three the loop above pins. Anchored on the clause's own ends,
  // so a mention that drifted outside it fails here.
  const opens = field.hint.indexOf("every path two children read and write as one");
  const closes = field.hint.indexOf("is the second kind");
  expect(opens).toBeGreaterThan(-1);
  expect(closes).toBeGreaterThan(opens);
  const sharedPaths = field.hint.slice(opens, closes);
  for (const shared of ["entry claims", "locks", "branch grammar", "entry schema"]) {
    expect(sharedPaths).toContain(shared);
  }

  // And the write that makes it one: the ledger rewrite a wave holding the
  // earlier schema refuses. Without this the phrase could name the schema as
  // a thing two children parse with and leave the tick no reason to mark.
  expect(field.hint).toContain("ledger rewrite");

  // Which of the two ships carries the mark, since the second one requires
  // the field and a tick told only "the schema moved" would stop the run
  // twice.
  expect(field.hint).toContain("accepts a field");
  expect(field.hint).toContain("not the later one that requires the field");
});

it("the rendered contract-touching hint names the execution and spawn bounds a ship can close", () => {
  const extension = entryExtension();
  const field = extension[CONTRACT_TOUCHING_FIELD];
  if (field === undefined) {
    throw new Error(`the package declares no "${CONTRACT_TOUCHING_FIELD}" field`);
  }

  // The declared hint reaching a prompt through the engine's own renderer,
  // as the case above drives it: the phrases below are judged on what a plan
  // tick actually reads, not on a string this file holds.
  const rendered = renderSchemaForPrompt(extension);
  expect(rendered).toContain(field.hint);

  // The third class `spec/loop.md`, *One tick is one fresh process* names:
  // not a contract two processes agree on, but a path by which the engine
  // executes or spawns what it should not, closed by the ship.
  expect(field.hint).toContain("executes or spawns what it should not");

  // And the bounds that spell it, so the class is actionable rather than a
  // phrase: a render's reach, a gate's spawn, how far that spawn is bounded.
  for (const bound of ["what a render may run", "what a gate may spawn", "bound reaches"]) {
    expect(field.hint).toContain(bound);
  }

  // The narrowing rides the same hint. Without it a tick reads "the engine
  // executes" as covering every `src/` change and stops the run on each one,
  // which is the hint over-firing rather than the rule.
  expect(field.hint).toContain("alters no execution or spawn bound");
  expect(field.hint).toContain("absorbed mid-run");
});

/**
 * A split suite's lanes, as a consumer's runner reports them: a name and
 * whether it runs, and nothing at all about what either holds.
 */
const SPLIT: readonly Lane[] = [
  { name: "fast", runs: true },
  { name: "nightly", runs: false },
];

/** The lane that runs, read off the declaration above rather than respelled. */
const RUNNING = SPLIT[0]!;

/** The lane that does not run — the one a hint must not be quoting. */
const IDLE = SPLIT[1]!;

/**
 * What that consumer's test tool answered about the running lane: two files
 * no judged run reaches. Two, because one would pass a hint that names the
 * first file it is handed and drops the rest.
 */
const UNCOVERED = ["tests/widget.slow.test.ts", "bench/throughput.test.ts"];

/** That answer, as a runner reports it. */
const READ: LaneCoverage = { kind: "known", uncovered: UNCOVERED };

/** And the answer a tool with no listing operation leaves instead. */
const UNREADABLE_REASON = "the declared command reports names and lists nothing";
const UNREAD: LaneCoverage = { kind: "unknown", reason: UNREADABLE_REASON };

/**
 * The composition every lane case below reads its hints off: the split lanes,
 * and a coverage read that answers whatever the case states.
 *
 * The read is handed as the function the composition takes, not an answer, so
 * what these cases drive is the deferral the real chain relies on — a hint
 * asked for is a tool asked, and a hint nobody reads is a tool never spawned.
 */
const composed = (coverage: LaneCoverage = READ): ReturnType<typeof entryExtension> =>
  entryExtension(undefined, { lanes: SPLIT, coverage: () => coverage });

/** One field's hint off a composed extension, or a failure naming the field. */
const hintOf = (extension: ReturnType<typeof entryExtension>, field: string): string => {
  const declared = extension[field];
  if (declared === undefined) throw new Error(`no "${field}" field on the extension`);
  return declared.hint;
};

it("the laneTests[] hint announces the CI lanes its own schema accepts", () => {
  // The two sides of one seam: the lanes a line may name are refused by the
  // schema and announced by the hint, and only the `plan-inbox` prompt carries
  // the declared lanes otherwise (`inboxWindow.ts`) — so a plan slice filing a
  // line reads them here or guesses at a refusal.
  const declaredHint = hintOf(entryExtension(undefined, { ci: CI }), "laneTests");
  expect(declaredHint).toContain(DECLARED_LANE);

  // The schema half, over the same composition: the announced lane parses.
  const parsed = parsePendingQueue(
    entryQueue({ laneTests: [{ lane: DECLARED_LANE, title: "a host-gated case" }] }),
    entryExtension(undefined, { ci: CI }),
  );
  expect(parsed.errors).toEqual([]);

  // And a composition handed no lanes announces that instead of a name — the
  // hint is derived from the set, not a constant that happens to read right
  // where one is declared.
  const laneless = hintOf(entryExtension(), "laneTests");
  expect(laneless).not.toBe(declaredHint);
  expect(laneless).toContain("no CI lane");
});

it("the tests[] hint names the files the declared scope leaves out", () => {
  // Non-vacuity: the read under test really answered with files, so what
  // follows is about a named set rather than about an empty one.
  expect(UNCOVERED.length).toBeGreaterThan(1);

  const hint = hintOf(composed(), "tests");

  for (const file of UNCOVERED) expect(hint).toContain(file);
  expect(hint).toContain(RUNNING.name);

  // The running lane's, not every lane's: a hint naming the lane nobody runs
  // would send plan away from the files the judge does reach.
  expect(hint).not.toContain(IDLE.name);

  // And it reaches plan: the hint is what the engine's own renderer puts in
  // the schema block, not a string this module keeps to itself.
  expect(renderSchemaForPrompt(composed())).toContain(hint);
});

it("the laneTests[] hint names the files the declared scope leaves out", () => {
  expect(UNCOVERED.length).toBeGreaterThan(1);

  const hint = hintOf(composed(), "laneTests");

  for (const file of UNCOVERED) expect(hint).toContain(file);
  expect(hint).toContain(RUNNING.name);
  expect(hint).not.toContain(IDLE.name);

  expect(renderSchemaForPrompt(composed())).toContain(hint);
});

it("the pins[] hint names the files the declared scope leaves out", () => {
  expect(UNCOVERED.length).toBeGreaterThan(1);

  const hint = hintOf(composed(), "pins");

  for (const file of UNCOVERED) expect(hint).toContain(file);
  expect(hint).toContain(RUNNING.name);
  expect(hint).not.toContain(IDLE.name);

  expect(renderSchemaForPrompt(composed())).toContain(hint);
});

it("a tool that cannot answer coverage makes the hint say none is known", () => {
  // Non-vacuity: the arm under test is the one a runner with no listing
  // operation reports, and it carries a reason rather than a bare flag.
  expect(UNREAD.kind).toBe("unknown");

  for (const field of NAMED_LINE_FIELDS) {
    const hint = hintOf(composed(UNREAD), field);

    // Said out loud, with the tool's own reason: plan is choosing titles
    // against a judge whose reach nobody can state, and the silence an
    // unanswered read would leave reads as "every file is reachable".
    expect(hint).toContain("no coverage");
    expect(hint).toContain(UNREADABLE_REASON);
    expect(hint).toContain(RUNNING.name);

    // Not the answered clause, and not the empty one: three readings, three
    // renderings, and this is the middle one.
    expect(hint).not.toContain("does not reach");
    expect(hint).not.toBe(hintOf(entryExtension(), field));
  }

  expect(renderSchemaForPrompt(composed(UNREAD))).toContain(
    hintOf(composed(UNREAD), "tests"),
  );
});

it("a running lane that leaves nothing out renders the hint without a lane clause", () => {
  const quiet = composed({ kind: "known", uncovered: [] });
  const laneless = entryExtension();

  // The tool answered and nothing is left out, so there is nothing to say:
  // the hints are byte-identical to the ones a composition handed no runner
  // at all produces.
  for (const field of NAMED_LINE_FIELDS) {
    expect(hintOf(quiet, field)).toBe(hintOf(laneless, field));
  }

  // And the clause it is missing is a real one — without this the case above
  // passes over a composition that never renders a lane clause for anyone.
  for (const field of NAMED_LINE_FIELDS) {
    expect(hintOf(composed(), field)).not.toBe(hintOf(laneless, field));
  }

  // The clause is the only difference: every other field renders the same
  // whatever the lanes, so nothing else moved with it.
  for (const field of PACKAGE_FIELDS.filter((f) => !NAMED_LINE_FIELDS.includes(f))) {
    expect(hintOf(composed(), field)).toBe(hintOf(laneless, field));
  }
});

it("a coverage read nothing asks about is never made, and is made once when it is", () => {
  let asked = 0;
  const extension = entryExtension(undefined, {
    lanes: SPLIT,
    coverage: () => {
      asked += 1;
      return READ;
    },
  });

  // Composition alone spawns nothing: every chain load composes this
  // extension and most of them — `flume status`, a queue parse, a gate
  // reading the ledger — never render a hint.
  expect(asked).toBe(0);

  // And the three fields carrying the clause are three readers of one fact.
  for (const field of NAMED_LINE_FIELDS) expect(hintOf(extension, field)).toContain(RUNNING.name);
  expect(asked).toBe(1);
});

it("the entry schema accepts a home naming the layer the work's mechanism lands in", () => {
  const extension = entryExtension();

  // Non-vacuity: the field is really declared, so what follows is a
  // statement about the package's own schema rather than about a key a
  // strict parse would have refused outright.
  expect(Object.keys(extension)).toContain(HOME_FIELD);

  // Through the real parser, with the value surviving to the entry build
  // reads: a home the schema accepted and dropped would leave build the
  // placement question the field exists to answer.
  const parsed = parsePendingQueue(entryQueue({ [HOME_FIELD]: HOME }), extension);
  expect(parsed.errors).toEqual([]);
  expect(parsed.entries[0]).toMatchObject({ [HOME_FIELD]: HOME });

  // The layer is the consumer's own word for it, so the schema holds no
  // roster of names: a vocabulary the package never heard of parses, which is
  // the whole reason the field is a string rather than three names the
  // package picked.
  const elsewhere = parsePendingQueue(
    entryQueue({ [HOME_FIELD]: "the firmware image" }),
    extension,
  );
  expect(elsewhere.errors).toEqual([]);
  expect(elsewhere.entries[0]).toMatchObject({ [HOME_FIELD]: "the firmware image" });

  // And a present home is a named layer: blank is the degraded input a field
  // whose one job is to name one cannot carry, and nothing downstream could
  // refuse on it later.
  const blank = parsePendingQueue(entryQueue({ [HOME_FIELD]: "" }), extension);
  expect(blank.ok).toBe(false);
  expect(blank.errors.map((error) => error.path)).toContain(HOME_FIELD);
});

it("an entry with no home is refused by the queue's schema", () => {
  const extension = entryExtension();

  // Non-vacuity: the field is declared, so this is a statement about a
  // required field rather than about a key the extension never had.
  expect(Object.keys(extension)).toContain(HOME_FIELD);

  // And the base fixture is whole but for the home, so the refusal below is
  // about the one missing key rather than about a fixture the parse would
  // have refused anyway.
  const whole = parsePendingQueue(entryQueue({}), extension);
  expect(whole.errors).toEqual([]);

  // Every entry states its home: an entry that names no layer never reaches
  // a build tick, which would otherwise place the work wherever every gate
  // passes green.
  const omitted = parsePendingQueue(entryQueueWithout(HOME_FIELD), extension);
  expect(omitted.ok).toBe(false);
  expect(omitted.entries).toEqual([]);

  // Naming the field, so the plan tick reading the refusal is told which key
  // to supply rather than handed an entry that failed somewhere.
  expect(omitted.errors.map((error) => error.path)).toContain(HOME_FIELD);
});

it("an entry whose interface carries all three parts parses", () => {
  const extension = entryExtension();

  // Non-vacuity: the field is really declared, so what follows is a
  // statement about the package's own schema rather than about a key a
  // strict parse would have refused outright.
  expect(Object.keys(extension)).toContain(INTERFACE_FIELD);

  // The whole fixture's keys are the three parts, read off the parts list
  // rather than trusted: a fixture short of one would make the parse below
  // the refusal case wearing this case's title.
  expect(Object.keys(wholeInterface).sort()).toEqual([...INTERFACE_PARTS].sort());

  // Through the real parser, with every part surviving to the entry build
  // reads: a part the schema dropped would leave build two-thirds of a design
  // while this case still read green.
  const parsed = parsePendingQueue(
    entryQueue({ [INTERFACE_FIELD]: wholeInterface }),
    extension,
  );
  expect(parsed.errors).toEqual([]);
  expect(parsed.entries[0]).toMatchObject({ [INTERFACE_FIELD]: wholeInterface });
});

it("an interface missing one of its three parts is refused at parse", () => {
  const extension = entryExtension();

  // Each part dropped in turn, so the refusal is about completeness rather
  // than about one part the schema happens to require.
  for (const missing of INTERFACE_PARTS) {
    const partial = { ...wholeInterface };
    delete partial[missing];
    const refused = parsePendingQueue(
      entryQueue({ [INTERFACE_FIELD]: partial }),
      extension,
    );
    expect({ missing, ok: refused.ok }).toEqual({ missing, ok: false });

    // Naming the part, not merely the field: an entry refused for "interface"
    // sends a plan tick back to a field it has to re-read in full.
    expect(refused.errors.map((error) => error.path)).toContain(
      `${INTERFACE_FIELD}.${missing}`,
    );
  }

  // A part the declaration never named is refused too — a fourth key is
  // shape nothing announced, and build would inherit it as design.
  const extra = parsePendingQueue(
    entryQueue({ [INTERFACE_FIELD]: { ...wholeInterface, why: "a fourth part" } }),
    extension,
  );
  expect(extra.ok).toBe(false);

  // And an empty part is as absent as a missing one: a field present and
  // blank is the degraded input the three-part rule exists to refuse.
  for (const blank of INTERFACE_PARTS) {
    const emptied = parsePendingQueue(
      entryQueue({ [INTERFACE_FIELD]: { ...wholeInterface, [blank]: "" } }),
      extension,
    );
    expect({ blank, ok: emptied.ok }).toEqual({ blank, ok: false });
  }
});

it("an entry that declares no interface parses", () => {
  const extension = entryExtension();

  // Non-vacuity: the field is declared, so this is a statement about an
  // optional field rather than about a key the extension never had.
  expect(Object.keys(extension)).toContain(INTERFACE_FIELD);

  // Whether an entry needs one is plan's judgment, and no gate re-decides
  // it: the ordinary entry — most of the queue — carries none and parses.
  const omitted = parsePendingQueue(entryQueue({}), extension);
  expect(omitted.errors).toEqual([]);
  expect(omitted.entries).toHaveLength(1);
  expect(omitted.entries[0]).not.toHaveProperty(INTERFACE_FIELD);
});
