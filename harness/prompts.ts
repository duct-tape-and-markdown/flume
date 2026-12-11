/**
 * The prompts the package ships (`spec/harness.md`, *The prompts and their
 * discipline*) — where each one lives, and the arguments every one of them
 * is rendered with.
 *
 * **Addressed from this module, never from a cwd.** A prompt is package
 * content, not consumer content: the phase a consumer runs is constructed
 * here, so the file it names is resolved from this module's own location
 * (`spec/harness.md`, *Where it lives*). The engine resolves a relative
 * `promptPath` against the chain's config directory and takes an absolute
 * one as given, so the absolute form is the only one that reaches the same
 * bytes from a consumer's state root as it does from this repo's.
 *
 * **Shared args are the facts the prompts must not restate.** The no-commit
 * vocabulary, the record cap, the entry hints, the schema block, the
 * artifact paths: each already has one home, and a prompt that spelled one
 * out would be a second copy that no gate reads and that a rename strands
 * mid-sentence (`.claude/rules/engineering.md`, *Derived state is computed,
 * never restated beside its source*). Every value below is read from the
 * surface that owns it — the engine's `NO_COMMIT_MODES`, `records.ts`'s cap,
 * the entry extension's own hints, the consumer's declaration. Two are this
 * module's outright — the turn boundary, and when a tick puts its work down
 * beside what each phase puts down — because nothing else holds a reading of
 * the invocation or of the engine's budget line, so the single home *is* the
 * constant and the function below.
 *
 * **A block several prompts spelled alike is one render too.** Where the
 * prompts carried the same `<...>` wrapper around the same body — the queue
 * listing and its span, the plan state block, the shape block, the artifact
 * table, the questions index, the schema block, and the one `<artifacts>`
 * line all four phases share — the wrapper rides the value here rather than
 * being spelled in each file ({@link block}, which {@link slot} has composed
 * its own wrapper through since an undeclared slot had to render to no
 * bytes). A wrapper spelled per prompt is the same second copy a fact
 * spelled per prompt is, and it goes stale the same way.
 *
 * A placeholder with no argument is refused by the engine's renderer before
 * the agent is invoked, so an arg this module stops supplying is a loud
 * render refusal rather than a `{{TOKEN}}` an agent reads as prose.
 *
 * **Build's per-tick arguments are here too, and a slice's path is.** Build's
 * own — the entry, its cite's path, section and section text, the notes it
 * may write and the continuation standing at one of them — are the shipped
 * build prompt's own placeholders, composed from the tick's `TickContext` and
 * read from the surfaces that own them: the cite through the resolver the
 * `per` gate drives, the note path through `layout.ts`, the continuation
 * through the tick's own tree at that path. A plan slice's own state file is here for the same reason —
 * a path off the layout ({@link planSlicePromptArgs}). What is not here is a
 * slice's *window*: that is a scan with a liveness predicate on the other end
 * of it, which is `sliceWindow.ts`'s subject and its windows'.
 */

import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  renderSchemaForPrompt,
  subtreeOf,
  type EntryExtension,
  type PendingEntry,
} from "../src/PendingSchema.ts";
import { readFileLoudUnder } from "../src/fsProbe.ts";
import { inlineExecSpan } from "../src/inlineExecSpan.ts";
import { resolvePendingDir } from "../src/paths.ts";
import { shellWord } from "../src/shellWord.ts";
import { NO_COMMIT_MODES } from "../src/Prompt.ts";

import { admittedPaths, citeLocus, resolveCiteSync } from "./citeResolver.ts";
import {
  PHASES,
  type Declaration,
  type HarnessPhase,
  type PlanSlice,
} from "./declaration.ts";
import { PerSchema } from "./entryExtension.ts";
import {
  continuingNotePath,
  notePath,
  parkedNotePath,
  planStatePath,
  protocolPath,
  questionsDir,
  recordDirs,
} from "./layout.ts";
import { PLAN_STATE_SHAPES } from "./planState.ts";
import { FINISHED_STEPS_LEAD } from "./putDown.ts";
import { renderQuestions } from "./questions.ts";
import { RECORD_MAX_BYTES } from "./records.ts";

/**
 * The discipline page the plan slices point at. Not a phase's prompt: no
 * tick renders it, and each slice's prompt names its path so the agent opens
 * it once rather than carrying it in every rendered tick. That is also why
 * it is the one shipped prompt with no placeholders in it — nothing
 * substitutes into a file the renderer never reads.
 */
const DISCIPLINE = "plan-discipline";

/**
 * What a tick is, from inside the agent invocation that runs it: one turn.
 *
 * The one shared value the package *authors* rather than reads off another
 * surface — no engine export holds it, because the fact is about the harness
 * that invokes the agent rather than about anything the engine computes.
 * Spelled once here for the reason every other arg in this module is: four
 * prompts carrying four copies is four things to edit and three to go stale
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 *
 * Field-traced: an agent that armed a watcher on its own suite and ended its
 * turn ended the invocation with it, and the work the watcher was going to
 * commit died with the worktree. No prompt the package shipped said the turn
 * was the boundary, so nothing was contradicted.
 */
const TURN_BOUNDARY = `**One tick is one turn.** Ending your turn ends this invocation, and nothing wakes it afterwards. A command left running in the background, a scheduled wake-up, a watcher armed on your own work, a message whose reply you meant to read: each is a continuation this process will not be alive for, and whatever it would have written dies uncommitted with the worktree. Wait inside the turn on anything you started, and name what you left undone in the commit this tick writes.`;

/**
 * What each phase puts down when the room runs out — one act per phase,
 * beside the statement that frames them so the thresholds are stated once
 * and only the act varies.
 *
 * Each names the phase's own coherent unit and the cursor or record that
 * carries what is left, because "stop" without it is an instruction to
 * abandon a tick rather than to close one.
 *
 * **The act alone, never the rule behind it.** Which values a slice's cursor
 * may hold, and why carrying one forward costs nothing, is that slice's own
 * cursor or stamp paragraph — pointing in turn at the discipline page's
 * plan-state bullet. Restating it here would put two copies of one ruling
 * inside one rendered prompt, where the stale copy instructs a tick into a
 * value the slice-state gate reverts (`.claude/rules/engineering.md`,
 * *Derived state is computed, never restated beside its source*).
 */
const PUT_DOWN_ACTS: Record<HarnessPhase, string> = {
  "plan-inbox":
    "commit the records you have routed, and leave the rest on disk for the next inbox tick to see again",
  "plan-derive":
    "commit the entries you have derived, and carry `derivedThrough` forward unchanged",
  "plan-sweep":
    "commit the neighborhoods you have swept, and leave the rotation open",
  build:
    "commit the coherent, green segment you have and declare the rest another tick's work in a continuing note",
};

/**
 * When a tick puts its work down, and what putting it down *is* for the
 * phase reading the line (`spec/harness.md`, *A tick puts work down*).
 *
 * Beside {@link TURN_BOUNDARY}, and the package's to author for the same
 * reason: the thresholds are a reading of the budget line, and no engine
 * export holds a reading.
 *
 * **A threshold per fact the line can carry.** The line is the engine's
 * (`src/budgetLine.ts`): elapsed wall clock and tool calls on every line, the
 * context percentage only where the chain declared `contextWindow`. A
 * statement naming the percentage alone would be a dial an undeclared-window
 * chain never sees, so each fact gets its own threshold and the agent reads
 * the ones its own line printed.
 *
 * **The absence clause is the line the engine actually sends.** No window
 * declared composes a line *without a percentage*, not a missing line; a
 * line that fails to arrive is a transcript the hook could not read, and
 * says nothing about the room. Reading absence as "no window declared" would
 * hand the agent a verdict on a fact it never received
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 */
function putDownStatement(phase: HarnessPhase): string {
  return `**If the room is running out, put the work down rather than be cut off by it.** A budget line arrives after a tool call with the facts of this session: elapsed wall clock, tool calls so far, and — where this chain declared the model's context window — the context used against it. Each fact carries its own threshold, and you read the ones your line actually printed. **On the window:** at **70%** open no new ground and land the segment you are already in; at **80%** stop. **On the clock:** past **45 minutes** land what is green; past **60 minutes** stop. **A line with no percentage in it is a chain that declared no window** — nothing is missing from that line, and the clock is the whole dial. A line that does not arrive at all is a session transcript the hook could not read: it says nothing about the room you have, and the call is yours on your own reading. Putting the work down is for work that will not fit in one tick — never a licence to stop while the room is there, and never a way to land work that is not green. Here it means: ${PUT_DOWN_ACTS[phase]}.`;
}

/**
 * Every prompt file the package ships: one per phase it constructs, plus the
 * discipline page. Derived from the phase list rather than spelled beside
 * it, so a phase added without its prompt is a missing file rather than a
 * silently unaddressed prompt.
 */
export const PROMPT_NAMES = [...PHASES, DISCIPLINE] as const;

/** One prompt the package ships. */
export type PromptName = (typeof PROMPT_NAMES)[number];

/**
 * Where a prompt lives on disk — absolute, resolved from this module rather
 * than from any caller's cwd.
 *
 * The same relative hop holds in both layouts the package ships in: the
 * checkout's `harness/prompts.ts` beside `harness/prompts/`, and the emit's
 * `dist/harness/prompts.js` beside the `dist/harness/prompts/` the build
 * copies there.
 */
export function promptPath(name: PromptName): string {
  return fileURLToPath(new URL(`prompts/${name}.md`, import.meta.url));
}

/**
 * Every key {@link sharedPromptArgs} returns, in the order it builds them.
 *
 * **Declared here so a phase can hand them to the engine as data.** Nothing
 * this module composes is prompt syntax the package authored: a rendered
 * schema, a hint a consumer wrote, a declared slot's prose, a path. The
 * engine's renderer scans substituted text for inline-exec spans
 * (`spec/prompt.md`, *The render pipeline*), so a value that merely quotes
 * the span grammar would run as a command; a phase naming these in
 * `Phase.promptDataKeys` makes the engine run no span that reads them.
 *
 * The list is the producer's return type, not a second copy of it — a key
 * added below without being named here fails the typecheck at the literal,
 * and a declared key a tick never returns is simply unused.
 */
export const SHARED_PROMPT_DATA_KEYS = [
  "TURN_BOUNDARY",
  "PUT_DOWN",
  "NO_COMMIT_MODES",
  "RECORD_MAX_BYTES",
  "DISCIPLINE",
  "PROTOCOL",
  "PROTOCOL_LINE",
  "PENDING_SCHEMA",
  "TESTS_HINT",
  "PINS_HINT",
  "LANE_TESTS_HINT",
  "SPEC_LOCUS",
  "CITE_LOCUS",
  "POSTURE_PAGES",
  "QUESTIONS_INDEX",
  "DOMAIN",
  "AUTONOMY",
] as const;

/** One argument every prompt the package renders is given. */
export type SharedPromptArg = (typeof SHARED_PROMPT_DATA_KEYS)[number];

/** What a prompt's shared arguments are composed from. */
export interface SharedPromptArgsInput {
  /**
   * The phase being rendered. Every value below is the same for all four but
   * one: what a tick puts down when its budget line says to is the phase's
   * own act, and it is composed here rather than per phase so the thresholds
   * around it have one home ({@link putDownStatement}).
   */
  readonly phase: HarnessPhase;
  /** The consumer's validated declaration — its spec locus and its slots. */
  readonly declaration: Declaration;
  /**
   * The composed entry extension, package fields plus any the consumer
   * added (`entryExtension.ts`) — the one source of the schema block and the
   * two judge hints the build prompt quotes.
   */
  readonly extension: EntryExtension;
  /** The tick's resolved state root, as the engine reports it. */
  readonly stateRoot: string;
}

/**
 * The arguments every prompt the package renders is given, whatever phase is
 * running.
 *
 * Composed per tick because three of them are state-root-relative and one of
 * those reads the disk under it, and free of `TickContext` because none of
 * them varies within a tick: a phase's own `promptArgs` adds what does.
 */
export function sharedPromptArgs(
  input: SharedPromptArgsInput,
): Record<SharedPromptArg, string> {
  const { declaration, extension, phase, stateRoot } = input;
  // One reading of the declaration's cite surface for both args below, the
  // same one the `per` gate takes (`citeLocus`, `harness/citeResolver.ts`):
  // the set a tick is held to and the pages it is told to read come off one
  // value, so neither can name a surface the other does not.
  const locus = citeLocus(declaration);
  return {
    /** The invocation boundary every phase runs inside. */
    TURN_BOUNDARY,
    /** When to put the work down, and what this phase puts down. */
    PUT_DOWN: putDownStatement(phase),
    /**
     * The engine's no-commit taxonomy, rendered from the engine's own
     * declaration (`src/Prompt.ts`) — the whole point of this arg. A mode
     * renamed or added there reaches every prompt without one being edited,
     * and a prompt that listed them itself would keep reading as current
     * long after it stopped being true.
     */
    NO_COMMIT_MODES: backticked(NO_COMMIT_MODES),
    RECORD_MAX_BYTES: String(RECORD_MAX_BYTES),
    /** Where the slices send a reader for the discipline they share. */
    DISCIPLINE: promptPath(DISCIPLINE),
    /**
     * Where the consumer's own conventions sit — the page adoption wrote,
     * addressed under this tick's state root rather than spelled in the
     * prompts. A prompt that named it by bare filename would name a page at
     * no path any consumer holds (`layout.ts`).
     */
    PROTOCOL: protocolPath(stateRoot),
    /**
     * That same page as the `<artifacts>` line every phase's prompt carries
     * it on ({@link protocolLine}) — the one line all four spelled alike.
     */
    PROTOCOL_LINE: protocolLine(stateRoot),
    /**
     * The schema, inside the block the prompts carrying it wrap it in, under
     * the forest's depth cap this consumer declared.
     *
     * The cap rides the render because the rendered forest rules *state* it:
     * a producer is shown the bound its own queue read will refuse it by, so
     * this and the package's queue-reading gates (`gates.ts`) take the one
     * declared value, and one side moving alone would tell a producer a
     * bound nothing keeps. Undeclared passes nothing and the renderer takes
     * the parse's own default, which is what those reads take too.
     */
    PENDING_SCHEMA: block(
      "schema",
      renderSchemaForPrompt(extension, declaration.maxEntryDepth),
    ),
    TESTS_HINT: hintOf(extension, "tests"),
    PINS_HINT: hintOf(extension, "pins"),
    LANE_TESTS_HINT: hintOf(extension, "laneTests"),
    /**
     * The declared spec locus alone — what intent changes in, and so what a
     * window over it is drawn from. A prompt naming the set a `per` may
     * point at wants the cite-locus arg below instead.
     */
    SPEC_LOCUS: backticked(declaration.specLocus),
    /**
     * Every path a `per` cite may name, off the same union the cite resolver
     * admits one by — `admittedPaths` (`harness/citeResolver.ts`) — rather
     * than off the locus field alone: a consumer whose posture pages sit
     * outside its spec locus has a page the gate admits a cite into, and a
     * prompt composing the set itself would hold a tick to a narrower set
     * than the gate does.
     */
    CITE_LOCUS: backticked(admittedPaths(locus)),
    /**
     * The sweep's declared posture pages — the standard that slice applies,
     * named so a tick told to read them in full can see which pages those
     * are, and named for the drain too, whose filing bar defers to those
     * pages before it rules. Off the same locus as the arg above, because a
     * page admitted as a cite target and a page the sweep is held to apply
     * are one declared value, and a prompt reaching for the slice's field on
     * its own would be a second path to it. The cite-locus arg above cannot
     * stand in for it: that set is the union, so it tells no page apart from
     * a spec glob.
     *
     * A consumer that declares no sweep declares no pages — the declaration
     * refuses the slice without them (`harness/declaration.ts`) — and the
     * drain's prompt renders for that consumer, so the empty case is stated
     * rather than rendered as nothing ({@link NO_POSTURE_PAGES}).
     */
    POSTURE_PAGES: posturePages(locus.posturePages),
    /**
     * Which questions are open, read off the directory that holds them
     * (`questions.ts`) rather than grepped out of a page by a span in each
     * slice's prompt. Presence is the state, so the listing *is* the index,
     * and the three prompts carrying the block share one render of it —
     * block and all, since the wrapper was the same bytes in all three.
     */
    QUESTIONS_INDEX: block("open-questions-index", renderQuestions(stateRoot)),
    DOMAIN: slot("environment", declaration.slots?.domain),
    AUTONOMY: slot("autonomy", declaration.slots?.autonomy),
  };
}

/**
 * Every key {@link planSlicePromptArgs} returns — a plan slice's own, on top
 * of the shared ones.
 *
 * Declared here for the reason {@link SHARED_PROMPT_DATA_KEYS} is: a phase
 * hands these to the engine as data so the renderer runs no inline-exec span
 * that reads them (`spec/prompt.md`, *The render pipeline*).
 */
export const PLAN_SLICE_PROMPT_DATA_KEYS = [
  "PLAN_STATE_SHAPE",
  "ARTIFACTS",
  "CLAIMED_ENTRIES",
] as const;

/** One argument every plan slice's prompt is given, beyond the shared set. */
export type PlanSlicePromptArg = (typeof PLAN_SLICE_PROMPT_DATA_KEYS)[number];

/**
 * The two arguments a slice's prompt is given that a phase must **not**
 * declare as data: each carries an inline-exec span the package authored and
 * needs run.
 *
 * The engine runs no span that reads a declared data key's value
 * (`spec/prompt.md`, *The render pipeline*), which is the right answer for
 * content the package did not author and the wrong one for the prompt's own
 * listing — an unrun span shows a plan tick the command text where the queue
 * should be. Spelled as its own roster rather than left
 * off the data list silently, so a phase composing `promptDataKeys` says
 * which keys it is deliberately not neutralizing, and a key that ends up in
 * both lists is a defect something can read.
 *
 * What each value substitutes is quoted at the composer by the engine's own
 * fence (`shellWord`, `src/shellWord.ts`), which is keyed to the `sh` a
 * span's command reaches rather than to the host — and not by the double
 * fence the prompt file carried while the span lived there, which leaves
 * `$name` and a backtick live inside it ({@link pendingNowBlock},
 * {@link planStateBlock}).
 */
export const PLAN_SLICE_PROMPT_SPAN_KEYS = [
  "PENDING_NOW",
  "PLAN_STATE",
] as const;

/** One span-carrying argument a plan slice's prompt is given. */
export type PlanSliceSpanArg = (typeof PLAN_SLICE_PROMPT_SPAN_KEYS)[number];

/**
 * The arguments one plan slice's prompt is given beyond the shared set: the
 * path of the state file that slice owns, and the entries a build tick holds a
 * claim on as this tick read them.
 *
 * **Not a shared arg, because the value is not shared.** Plan state is one
 * file per writer (`spec/harness.md`, *Plan state as declared state*), so
 * "the plan state path" is a different file per slice, and a single shared
 * value would be one slice's file handed to all three — the prompt that
 * `cat`s it would read a sibling's cursor and the fence would revert the tick
 * that wrote back what it read. Composed here rather than in each window,
 * because it is a path off the layout and not a scan of a tree
 * (`sliceWindow.ts`). The claimed set is here for the mirror of that reason:
 * it is a fact the engine already reported on the tick, not a scan either
 * ({@link claimedBlock}).
 *
 * It is rendered twice from that one value — the block a slice reads once,
 * and the fenced words the queue listing's own span marks its lines by
 * ({@link claimedTagWords}, which {@link pendingNowBlock} substitutes) —
 * because a prose block above a listing is not
 * where a drain decides on an entry: the line is. Two renderings of one
 * argument, not two sources (`.claude/rules/engineering.md`, *Derived state
 * is computed, never restated beside its source*).
 *
 * `claimed` defaults to the empty set for the reason `TickContext.claimed`
 * is optional — a hand-built context carries no engine read — and a
 * dispatcher-built one always names it.
 */
export function planSlicePromptArgs(
  slice: PlanSlice,
  stateRoot: string,
  claimed: readonly string[] = [],
): Record<PlanSlicePromptArg | PlanSliceSpanArg, string> {
  return {
    PENDING_NOW: pendingNowBlock(stateRoot, claimed),
    PLAN_STATE: planStateBlock(stateRoot, slice),
    PLAN_STATE_SHAPE: planStateShapeBlock(slice),
    ARTIFACTS: artifactsBlock(stateRoot, slice),
    CLAIMED_ENTRIES: claimedBlock(claimed),
  };
}

/**
 * The queue as a plan slice is shown it: every entry file under its own
 * name, each one a build tick holds marked at its own line, `(queue empty)`
 * for a directory with nothing in it, and a refusal when the directory is
 * not there at all (`.claude/rules/engineering.md`, *Loud or nothing*) — a
 * slice re-deriving a queue it never read would write over work it never saw.
 *
 * The span is the package's own and has to run, so the key carrying it is
 * declared in {@link PLAN_SLICE_PROMPT_SPAN_KEYS} rather than among the data
 * keys. Every value it embeds — the queue path, and each tag the tick
 * reported claimed ({@link claimedTagWords}) — reaches `sh` as one word
 * through the engine's own fence (`shellWord`, `src/shellWord.ts`), and a
 * value the span grammar cannot carry at any fence refuses here rather than
 * truncating the span ({@link inlineExecSpan}).
 */
function pendingNowBlock(
  stateRoot: string,
  claimed: readonly string[],
): string {
  return block(
    "pending-now",
    inlineExecSpan(
      `d=${shellWord(resolvePendingDir(stateRoot))}; ` +
        `test -d "$d" || { echo "queue directory absent: $d" >&2; exit 1; }; ` +
        `set -- ${claimedTagWords(claimed)}; n=0; ` +
        `for f in "$d"/*.json; do test -e "$f" || break; n=$((n+1)); ` +
        `b="\${f##*/}"; t="\${b%.json}"; m=""; ` +
        `for q in "$@"; do test "$q" = "$t" || continue; ` +
        `m=" [in flight]"; break; done; ` +
        `printf '=== %s%s\\n' "$b" "$m"; cat "$f"; done; ` +
        `test "$n" -gt 0 || echo "(queue empty)"`,
    ),
  );
}

/**
 * The slice's own state file as this tick found it, or the placeholder a
 * first tick reads — one file per writer, so the path is the slice's and no
 * sibling's (`spec/harness.md`, *Plan state as declared state*).
 *
 * Absence is legitimate here and a failed *read* is not, so the span splits
 * the fork on the path's existence rather than answering both with one
 * fallback: a slice handed prose saying it could not see its own state writes
 * the file whole over fields it was never shown. A span key for the reason
 * {@link pendingNowBlock} is one.
 */
function planStateBlock(stateRoot: string, slice: PlanSlice): string {
  return block(
    "plan-state",
    inlineExecSpan(
      `p=${shellWord(planStatePath(stateRoot, slice))}; ` +
        `test -e "$p" || { echo "(no plan state yet)"; exit 0; }; cat "$p"`,
    ),
  );
}

/** That file's shape as the block the prompts wrap it in. */
function planStateShapeBlock(slice: PlanSlice): string {
  return block(
    "plan-state-shape",
    "Your plan state file takes one of these JSON shapes; each `<...>` is a " +
      `value you fill, and a field not shown is refused:\n${planStateShape(slice)}`,
  );
}

/**
 * Where every artifact a plan slice writes or reads sits, as the one table
 * the three slice prompts spelled alike.
 *
 * Each path comes off the module that owns it rather than a layout spelled
 * here, and the conventions line off the one home all four phases share
 * ({@link protocolLine}).
 */
function artifactsBlock(stateRoot: string, slice: PlanSlice): string {
  return block(
    "artifacts",
    [
      `queue (one \`<tag>.json\` per entry): ${resolvePendingDir(stateRoot)}`,
      `your plan state (this slice's own file): ${planStatePath(stateRoot, slice)}`,
      `open questions: ${questionsDir(stateRoot)}`,
      `record queues: ${backticked(recordDirs(stateRoot))}`,
      protocolLine(stateRoot),
      `discipline: ${promptPath(DISCIPLINE)}`,
    ].join("\n"),
  );
}

/**
 * The literal JSON `slice`'s state file takes, one arm per line — read off
 * {@link PLAN_STATE_SHAPES}, which the typecheck holds to the schema the
 * slice-state gate enforces.
 *
 * Rendered on every tick, not only a slice's first: the tick with no file of
 * its own is the one that most needs the shape, and it is the one whose
 * `<plan-state>` block has nothing to show.
 */
function planStateShape(slice: PlanSlice): string {
  return (PLAN_STATE_SHAPES[slice] as readonly unknown[])
    .map((arm) => JSON.stringify(arm))
    .join("\n");
}

/**
 * The entries a build tick is carrying, as the block a plan slice's prompt
 * renders — or no bytes at all when nothing is in flight.
 *
 * **The set is the engine's, and so is the list.** A tick reads the claims
 * directory once and reports the tags on its context (`TickContext.claimed`,
 * `src/Phase.ts`); a slice that scanned for them itself would be a second
 * reader of a fact the engine already handed it
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * **What the block says about them is the package's.** The engine states
 * which entries are someone's; leaving them as they stand, and filing what
 * a slice would have changed as its own entry, is flume's opinion about
 * producers, which is what the harness package is for
 * (`.claude/rules/engine-boundary.md`, *Capability vs convention*).
 *
 * Nothing renders on an empty set, for the reason {@link slot} renders
 * nothing for an undeclared slot: an empty block is a section the agent has
 * to read and rule out, and a quiet queue should cost it nothing.
 */
function claimedBlock(claimed: readonly string[]): string {
  if (claimed.length === 0) return "";
  return [
    "<in-flight>",
    `A build tick is carrying ${backticked(claimed)} right now.`,
    "Each is its holder's until the attempt ends: leave the entry as the",
    "queue states it — no re-scope, no retire, no gate change — and file what",
    "you would have changed as an entry of its own, or say so in the commit",
    "body.",
    "</in-flight>",
  ].join("\n");
}

/**
 * The same set as the positional parameters of the queue listing's span: each
 * tag fenced as one word by the engine's own rule (`shellWord`,
 * `src/shellWord.ts`), space-separated, for the per-word comparison the span
 * runs against each file name it is already printing.
 *
 * **Fenced, not trusted.** The fence belongs to whatever composes shell text,
 * and belongs there once (`.claude/rules/engineering.md`, *The fix lands at
 * the mechanism*) — the sibling value in that span already takes it. A
 * renderer leaning instead on what `TAG_PATTERN` (`src/PendingSchema.ts`)
 * happens to admit would be sound only across a module boundary and only
 * until that grammar widened, and the claimed set is read off names on the
 * disk rather than off a validated entry. The comparison is per word for the
 * same reason: a haystack delimited by spaces reads one tag carrying a space
 * as two tags, which no quoting repairs.
 *
 * Empty for an empty set — `set --` with no words clears the parameters, so
 * the span's comparison runs over nothing and the listing renders exactly as
 * it did before claims existed.
 */
function claimedTagWords(claimed: readonly string[]): string {
  return claimed.map(shellWord).join(" ");
}

/** A list as prompt prose: each item in backticks, comma-separated. */
function backticked(items: readonly string[]): string {
  return items.map((item) => `\`${item}\``).join(", ");
}

/**
 * What {@link posturePages} renders where a consumer declared none, rather
 * than the empty parenthetical a reader cannot tell from a render that
 * resolved nothing (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
const NO_POSTURE_PAGES = "no posture pages declared";

/**
 * The declared posture pages as a prompt names them: the pages themselves
 * where a consumer declared a sweep, and the absence stated where it
 * declared none. One home for both, because the two prompts carrying the arg
 * read it inside their own parentheses and neither can spell the empty case
 * for the other.
 */
function posturePages(pages: readonly string[] | undefined): string {
  return pages && pages.length > 0 ? backticked(pages) : NO_POSTURE_PAGES;
}

/**
 * A value as the block a prompt carries it in: the block's own tags around
 * it, and nothing else.
 *
 * One home for the wrapper, because a wrapper spelled per prompt is a copy
 * per prompt — the shape every block above is composed through, and the
 * reason a block the slice prompts spelled alike is one render here rather
 * than three in the markdown.
 */
function block(name: string, body: string): string {
  return `<${name}>\n${body}\n</${name}>`;
}

/**
 * Where the consumer's own conventions sit, as the `<artifacts>` line every
 * phase's prompt carries it on — the one line all four prompts spelled alike,
 * and the reason it is composed here rather than in each of them. A label and
 * a path, carrying no span: the key rides {@link SHARED_PROMPT_DATA_KEYS}, so
 * a phase hands it to the engine as data and the renderer scans nothing in it
 * for a command.
 *
 * The path itself stays a shared arg of its own: a prompt naming the page
 * mid-sentence wants the path without the label.
 */
function protocolLine(stateRoot: string): string {
  return `project conventions: ${protocolPath(stateRoot)}`;
}

/**
 * A declared slot as the block the prompt carries, or nothing at all.
 *
 * The wrapper rides the value rather than the prompt file so an undeclared
 * slot renders to no bytes: an empty `<environment>` block is a section the
 * agent has to read and rule out, and a consumer that declared nothing
 * should cost nothing.
 */
function slot(name: string, text: string | undefined): string {
  return text === undefined ? "" : block(name, text);
}

/**
 * One field's hint from the composed extension, or a refusal naming it.
 *
 * The package's own `entryExtension()` always declares these, but the input
 * is whatever the chain factory composed; a hint quietly rendered as empty
 * would leave the build prompt announcing no contract at all for a list the
 * judge still enforces (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
function hintOf(extension: EntryExtension, field: string): string {
  const declared = extension[field];
  if (declared === undefined) {
    throw new Error(
      `prompt args: the entry extension declares no "${field}" field, so ` +
        `the build prompt has no contract to quote for it (spec/harness.md, ` +
        `The entry extension)`,
    );
  }
  return declared.hint;
}

// ------------------------------------------------- build's per-tick args

/**
 * The `TickContext` fields build's per-tick arguments read.
 *
 * Shaped so a `TickContext` satisfies it as given — the phase hands `ctx`
 * straight through rather than unpacking it into a second vocabulary
 * (`.claude/rules/engine-boundary.md`, *Surface, not prescription*).
 */
export interface BuildTickContext {
  /** The tick's provisioned worktree — `TickContext.cwd`. */
  readonly cwd: string;
  /** The tick's resolved state root — `TickContext.flumeDir`. */
  readonly flumeDir: string;
  /**
   * That state root as the repository addresses it, `undefined` when it is
   * relocated outside the repo — `TickContext.stateRootRel`, which the
   * dispatcher computes once and hands every hook (`spec/chain.md`, *What a
   * hook receives*). Read rather than derived: the tick's `cwd` is its own
   * worktree and `flumeDir` is not under it, so the offset between the two
   * roots is knowable here only because the engine reports it.
   */
  readonly stateRootRel?: string | undefined;
  /** The entry this tick was handed — `TickContext.assignedEntry`. */
  readonly assignedEntry?: PendingEntry | undefined;
  /**
   * That entry's steps as the engine resolved them — `TickContext.assignedSteps`,
   * the same listing the span's ship is handed. Read rather than walked: a
   * fanout tick carries its assignment and no queue, so the steps a session may
   * finish are knowable here only because the engine reports them
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*).
   *
   * Absent and empty mean the same thing to the block below — an entry with no
   * steps, which every flat queue's entry is — because that is what each
   * truthfully says: a hand-built context that named none, and an entry no
   * producer decomposed.
   */
  readonly assignedSteps?: readonly PendingEntry[] | undefined;
}

/**
 * Every key {@link buildPromptArgs} returns — the entry as the queue holds
 * it, its cite's path, section and section text, the note paths, one per
 * kind (`layout.ts`), the continuing note standing at one of them, and the
 * steps the entry carries.
 *
 * Data, every one of them, and the three that most need saying so: an entry's
 * own prose, a prior tick's note and a cited spec section are content the
 * package did not author,
 * and the section a build entry cites is routinely the one *documenting* the
 * span grammar. Typed against the producer below for the reason
 * {@link SHARED_PROMPT_DATA_KEYS} is.
 */
export const BUILD_PROMPT_DATA_KEYS = [
  "ENTRY_JSON",
  "PER_PATH",
  "PER_SECTION",
  "PER_SECTION_TEXT",
  "NOTE_PATH",
  "PARK_NOTE_PATH",
  "CONTINUING_NOTE_PATH",
  "CONTINUING_NOTE",
  "STEPS",
] as const;

/** One argument build's prompt is rendered with for a tick. */
export type BuildPromptArg = (typeof BUILD_PROMPT_DATA_KEYS)[number];

/** What build's per-tick arguments are composed from. */
export interface BuildPromptArgsInput {
  /** The consumer's validated declaration — the locus a `per` resolves in. */
  readonly declaration: Declaration;
  /** The tick itself — every per-tick fact these args need is on it. */
  readonly ctx: BuildTickContext;
}

/**
 * The arguments build's prompt is rendered with for one tick, beside the
 * shared ones: the entry as the queue holds it, the section its `per` cites
 * as this tick's tree holds it, the one note the tick may write, and the
 * continuation a prior tick on the entry left standing.
 *
 * **The cite is resolved, never re-read.** The section text comes back from
 * the same resolver the `per` gate drove over the queue that carried this
 * entry, so a cite plan was held to is a cite this render quotes verbatim
 * (`citeResolver.ts`). A cite that no longer resolves throws rather than
 * rendering a stand-in section: the entry was derived from prose that has
 * since moved, and handing build the nearest paragraph is a tick spent
 * against the wrong contract (`.claude/rules/engineering.md`, *Loud or
 * nothing*). The throw reaches the dispatcher before the agent is invoked,
 * which is where a mis-cited entry is cheapest to see.
 *
 * **The note paths are repo-relative**, as the records gate keys them: the
 * prompt tells the agent which path to write, and the agent writes inside its
 * own worktree, where an absolute path resolved from the state root would
 * target the trunk checkout's copy instead.
 *
 * **Every kind is named, because the kind is the path** (`spec/harness.md`,
 * *Records as one file each*). A tick says whether it shipped, parked, or put
 * the rest of the entry down by which of the three it wrote, and the
 * predicates read exactly that back (`chain.ts`) — so a prompt naming only
 * some of them would leave the rest for the agent to compose, at a spelling
 * nothing downstream looks for.
 *
 * **The standing continuation is read from the tick's own tree, at the path
 * these args already name.** The worktree is where the prior tick's commit
 * landed and where this tick will `git rm` the note, so it is the one copy
 * whose presence answers the question the block exists to ask; composing a
 * second path from the state root would read the trunk checkout's copy — a
 * different file, at a different commit.
 */
export function buildPromptArgs(
  input: BuildPromptArgsInput,
): Record<BuildPromptArg, string> {
  const { declaration, ctx } = input;
  const entry = ctx.assignedEntry;
  if (entry === undefined) {
    throw new Error(
      `prompt args: build is a fanout phase and its prompt states the ` +
        `entry it was handed, so a tick with no assigned entry has nothing ` +
        `to render (spec/harness.md, The phases)`,
    );
  }
  // Through the package's own `per` schema — the shape a plan tick was
  // validated against, never a second reading of the same two fields.
  const cite = PerSchema.parse(entry.per);
  const read = inTree(ctx.cwd);
  const verdict = resolveCiteSync(cite, citeLocus(declaration), read);
  if (!verdict.ok) {
    throw new Error(
      `prompt args: ${entry.tag}'s per cite does not resolve in this tick's ` +
        `tree — ${verdict.message}`,
    );
  }
  const continuing = continuingNotePath(noteRoot(ctx), entry.tag);
  return {
    ENTRY_JSON: JSON.stringify(entry, null, 2),
    PER_PATH: cite.path,
    PER_SECTION: cite.section,
    PER_SECTION_TEXT: verdict.text,
    NOTE_PATH: notePath(noteRoot(ctx), entry.tag),
    PARK_NOTE_PATH: parkedNotePath(noteRoot(ctx), entry.tag),
    CONTINUING_NOTE_PATH: continuing,
    CONTINUING_NOTE: continuingBlock(continuing, read(continuing)),
    STEPS: stepsBlock(entry, ctx.assignedSteps ?? [], {
      note: notePath(noteRoot(ctx), entry.tag),
      continuing,
    }),
  };
}

/**
 * The steps the assigned entry carries, as the block build's prompt carries
 * them — and no bytes at all for an entry with none.
 *
 * **A step is told finished, never assumed** (`spec/harness.md`, *A tick puts
 * work down*), so the block does two things at once: it names the tags, which
 * the entry's own JSON does not carry, and it states the line the session
 * writes to claim them. Both or neither — a prompt naming the tags without the
 * line leaves the session to invent a spelling nothing reads, and the line
 * without the tags leaves it guessing at names the records gate refuses.
 *
 * **The listing is nested, because the line it instructs must close
 * downward.** Steps nest, and the merge refuses a list naming a step without
 * every step beneath it — a tag whose `parent` would leave the queue while it
 * stayed is a queue no later tick can read (`src/waveMerge.ts`). That refusal
 * keeps the whole span on the trunk and spends the wave, so the only partial
 * line a session can safely compose is one it can *see* is closed: a flat
 * listing hides which tag sits under which, and the closure becomes luck. So
 * the block renders each step beneath the one it is part of and states the
 * rule beside it — the engine's own descent supplies the nesting
 * (`subtreeOf`, `src/PendingSchema.ts`) rather than a second walk of the
 * `parent` links here (`.claude/rules/engineering.md`, *A fact the engine
 * holds is reported, never rediscovered*).
 *
 * A step the descent cannot place under this entry **throws** rather than
 * rendering a listing short of what the engine reported: the tags the block
 * drops are tags the session never sees and so never names, which is a step
 * silently done twice (*Loud or nothing*). The engine reports this entry's own
 * descendants, so the case is a contradiction between the assignment and its
 * steps, not an input a session can act on.
 *
 * Nothing renders for a flat entry, for the reason {@link continuingBlock}
 * renders nothing for an absent note: a session with no steps has no
 * declaration to make, and a block saying so is a section it has to read and
 * rule out.
 */
function stepsBlock(
  entry: PendingEntry,
  steps: readonly PendingEntry[],
  records: { note: string; continuing: string },
): string {
  if (steps.length === 0) return "";
  const nested = subtreeOf(steps, entry.tag);
  if (nested.length !== steps.length) {
    const placed = new Set(nested.map(({ entry: below }) => below.tag));
    throw new Error(
      `prompt args: ${entry.tag} was reported ${steps.length} step(s) and ` +
        `${nested.length} of them descend from it — ` +
        `${steps
          .map((step) => step.tag)
          .filter((tag) => !placed.has(tag))
          .join(", ")} ` +
        `name no parent chain reaching the assigned entry, so the steps ` +
        `block cannot render them (spec/pending.md, The queue is a forest)`,
    );
  }
  // Depth-first, so a parent precedes everything indented under it, and the
  // indent is the one the engine answered each entry at — `1` for a direct
  // step of the entry, which sits flush with the block.
  const lines = nested.map(
    ({ entry: below, depth }) => `${"  ".repeat(depth - 1)}${below.tag}`,
  );
  const tags = nested.map(({ entry: below }) => below.tag);
  return [
    `# THE STEPS THIS ENTRY CARRIES`,
    "",
    `Each step indented beneath the step it is part of:`,
    "",
    `<steps>`,
    ...lines,
    `</steps>`,
    "",
    `This entry was decomposed, and a step is **told finished, never assumed**:`,
    `name the ones you finished on a line of its own in the record you write —`,
    `\`${records.continuing}\` while steps remain, \`${records.note}\` when none`,
    `do:`,
    "",
    `    ${FINISHED_STEPS_LEAD}: ${tags.join(", ")}`,
    "",
    `Nothing else on that line: every token on it is read as a step tag, and a`,
    `tag this entry does not carry reverts the commit naming it. The steps you`,
    `name leave the queue, and the entry leaves with its last one. A commit`,
    `naming none ships nothing — so a step you finished and did not name is a`,
    `step the next tick does again.`,
    "",
    `**Naming a step names every step indented under it.** A step leaves the`,
    `queue only with its own subtree, so a line naming a step while a step`,
    `indented under it stays is refused whole: your commit lands on the trunk`,
    `and *no* step leaves the queue, so every one of them is done again. Name a`,
    `step only once you can name everything indented under it — finish the`,
    `deepest steps first, or name the subtree you finished entire.`,
  ].join("\n");
}

/**
 * The continuing note standing for this entry as the block build's prompt
 * carries it, or no bytes at all when none stands.
 *
 * **The segment before this one is only in the note.** A continuation leaves
 * the entry in the queue with its span already on the trunk
 * (`spec/harness.md`, *A tick puts work down*), so the next tick on it is
 * handed a prior-attempt record that says nothing about a commit that
 * *landed* — what that tick left, and where it said to look, is the note and
 * nothing else. Written and never read back, the declaration costs a tick and
 * buys the next one nothing.
 *
 * **Verbatim, and quoted as the prior tick's words rather than as this
 * prompt's instructions.** The note is agent-authored prose addressed to its
 * own successor; summarizing it here would be this module deciding what the
 * last tick meant, and folding it into the task body would give one tick's
 * account the standing of the package's own paragraphs.
 *
 * Nothing renders on an absent note, for the reason {@link slot} renders
 * nothing for an undeclared slot: an empty block is a section the agent has
 * to read and rule out, and a first tick on an entry should cost it nothing.
 */
function continuingBlock(path: string, text: string | null): string {
  if (text === null) return "";
  return [
    `<continuing-note path="${path}">`,
    `The last tick on this entry landed a green segment and put the rest`,
    `down. Its own account of what landed, what is next and where to look —`,
    `no prior-attempt record carries a commit that landed, so this is the`,
    `only one:`,
    "",
    text.trimEnd(),
    `</continuing-note>`,
  ].join("\n");
}

/**
 * The subject a refused read names — one spelling for both artifacts read
 * through this reader, since what is obstructed is the tick's tree.
 */
const TREE_SUBJECT = "the tick's working tree";

/**
 * The tick's own working tree as a reader: bytes under `cwd`, and `null` for
 * a path the tree does not hold — the two answers the engine's at-ref reader
 * gives a gate, so one resolver serves both the cite and the standing
 * continuation.
 *
 * What the `null` is proven from, and why a bare errno cannot prove it, is the
 * reader's (`readFileLoudUnder`, `src/fsProbe.ts`). What rides here is the
 * `cwd`: the dispatcher provisioned it, so it is where the descent starts and
 * what stands above it is not this reader's to answer for.
 */
function inTree(cwd: string): (path: string) => string | null {
  return (path) => readFileLoudUnder(TREE_SUBJECT, cwd, join(cwd, path));
}

/**
 * The state root as the repository addresses it — a **git path**,
 * forward-slashed — or a refusal.
 *
 * A state root outside the repo tree has no path in any commit, so the notes
 * the prompt would name are ones the records gate cannot admit and the park
 * and continuation predicates cannot read back — the channel build's prompt
 * promises is not there. The engine reports that case as an absent `stateRootRel`; refused
 * here rather than rendered as a path that silently writes nowhere the tick's
 * commit reaches (*Loud or nothing*).
 *
 * The offset the engine does report is already git's alphabet
 * (`computeStateRootRel`, `src/paths.ts`), which is what the note this
 * names has to be: the path the agent commits, the records gate keys, and the
 * park predicate reads back are all git paths, and a prompt naming the host's
 * spelling instead sends a tick to write where none of the three looks.
 */
function noteRoot(ctx: BuildTickContext): string {
  if (ctx.stateRootRel === undefined) {
    throw new Error(
      `prompt args: the state root ${ctx.flumeDir} resolves outside the ` +
        `repository, so build's note is no path in the tick's commit and ` +
        `the park it carries could not be read back (spec/harness.md, ` +
        `Committed-path discipline)`,
    );
  }
  return ctx.stateRootRel;
}
