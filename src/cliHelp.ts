/**
 * Subcommand table + runtime usage text — the authoritative reference for
 * `flume --help` / `flume <cmd> --help`, split out of `src/cli.ts`
 * (`.claude/rules/engineering.md`, *A module is one job*).
 */

import { tickExitCauses } from "./cliVerdict.js";
import { clauseOf, type ExitCauseLabel } from "./exitCauses.js";
import {
  DEFAULT_ABORT_THRESHOLD,
  DEFAULT_MAX_TICKS,
  DEFAULT_TICK_BUDGET,
  MOUNT_DEAD_RE_READ_LEGS,
} from "./loopSupervisor.js";
import {
  CHAIN_MODULE_NAME,
  DEFAULT_PENDING_REL,
  STATE_ROOT_DIRNAME,
  STATE_ROOT_NAMES,
} from "./paths.js";
import { DEFAULT_LOG_VERDICTS } from "./tickVerdict.js";

const SUBCOMMANDS = [
  "status",
  "tick",
  "loop",
  "wake",
  "sleep",
  "hold",
  "stop",
  "log",
  "check",
  "render",
  "friction",
  "exclusive",
] as const;
type Subcommand = (typeof SUBCOMMANDS)[number];

/**
 * The `EX_IOERR` causes the state root's **resolution** takes, labelled once.
 * Bay discovery and the resolution behind it both run before any verb reaches
 * work of its own, so every page's `74` row carries them and no page states a
 * narrower range than its own process can return (`spec/loop.md`, *Exit codes
 * — the run never lies to CI*).
 *
 * These are the ways a root comes back unusable *before it is used*, and not
 * every way it comes back unusable at all: a root that resolves clean and
 * still admits nothing made under it is {@link ROOT_ACCESS_REFUSAL}, which no
 * stat here reaches and only a verb that writes can take.
 *
 * Labelled rather than spelled as flat prose because `docs/CLI.md` states
 * these same refusals per verb in a register of its own: each carries the
 * phrase that copy has to state it under ({@link ExitCauseLabel}).
 */
const SHARED_ROOT_RESOLUTION_CAUSES: readonly ExitCauseLabel[] = [
  {
    phrase: `The state root (\`${STATE_ROOT_DIRNAME}\`) is present but will not stat`,
    rest:
      " at the bay discovery every verb starts with — a symlink loop, a " +
      "permission-denied parent. Refused rather than walked past to an " +
      "unrelated ancestor's bay, naming the cwd the walk began at and the " +
      "underlying error.",
  },
  {
    opening: "Or that walk resolved a bay ",
    phrase: "below the root git names paths from",
    rest:
      " — every path composed against it would be spelled in an alphabet " +
      "git does not use. Refused before the first one is composed, naming " +
      "both roots.",
  },
  {
    opening: "Or the root it resolved ",
    phrase: "stats clean and is not a directory",
    rest:
      ", so nothing can be read or made beneath it: refused where the roots " +
      "resolve, ahead of every verb's own work, naming the root rather than " +
      "the first path under it a verb would have tried.",
  },
];

/**
 * The `EX_IOERR` cause a verb's own **access** under the root takes: a root
 * that stats as a directory — so every check the resolution makes lets it
 * through — and still admits nothing read or made under it.
 *
 * Raised where the access fails (`StateRootAccessError`,
 * `src/stateRootAccess.ts`) and classified once at the CLI's own process
 * boundary, so a verb can take it exactly when its process reaches the state
 * under the root. That is every verb that touches the baton or the stop
 * flag, and it is why this cause rides {@link SHARED_ROOT_CLAUSE} rather than
 * the resolution causes above: a row is the range its own process can return.
 *
 * One cause rather than a read one and a write one, because one class raises
 * both and one arm reports them: a verb's row would otherwise state the
 * direction the denial fixture happened to drive it to rather than the root
 * condition it answers (`.claude/rules/engineering.md`, *The fix lands at the
 * mechanism*).
 *
 * Labelled for the reason those are — `docs/CLI.md` states it again per verb
 * in a register of its own ({@link ExitCauseLabel}).
 */
const ROOT_ACCESS_REFUSAL: ExitCauseLabel = {
  opening: "Or the root ",
  phrase: "stats as a directory and the state under it will not open",
  rest:
    " — permission denied, a plain file standing where the directory this " +
    "verb reads or makes under the root belongs, a directory standing where " +
    "its file belongs. No stat ahead of it reaches that, so it is refused at " +
    "the access itself, naming the state root this process resolved rather " +
    "than the leaf the errno carried.",
};

/**
 * What closes either clause below: an absent state root is an ordinary first
 * run, not one of the refusals above. No surface documents it as a cause of
 * its own, so it carries no label — it is the clause's closing note.
 */
const ABSENT_ROOT_NOTE =
  "An absent state root is none of these — that is an ordinary first run.";

/** A `74` row's state-root clause over `causes`, closed by the note above. */
function rootClause(causes: readonly ExitCauseLabel[]): string {
  return [...causes.map(clauseOf), ABSENT_ROOT_NOTE].join(" ");
}

/**
 * The whole shared state-root clause, as a `74` row states it: the
 * resolution causes and the access refusal past them. Rendered by every verb
 * whose process reaches the state under the root; a verb that answers ahead
 * of its first touch of it renders {@link READ_ONLY_ROOT_CLAUSE} instead.
 */
const SHARED_ROOT_CLAUSE = rootClause([
  ...SHARED_ROOT_RESOLUTION_CAUSES,
  ROOT_ACCESS_REFUSAL,
]);

/**
 * The same clause for a verb that reaches none of the state under the root —
 * `log`, `check`, `friction`, `render`, `exclusive`, each of which answers
 * out of its own guarded reads and never touches the baton or the stop flag.
 * Carrying the
 * access refusal here would state a cause that verb's own process cannot
 * return.
 */
const READ_ONLY_ROOT_CLAUSE = rootClause(SHARED_ROOT_RESOLUTION_CAUSES);

/**
 * The exit-`2` refusals the state root's **resolution** takes, labelled once
 * the way the `74` row's shared causes above are. Each is a root the caller
 * named that the resolution will not use as given, raised where the roots
 * resolve
 * (`StateRootResolutionError`, `src/cliStateDirs.ts`) and classified at one
 * arm of the CLI's dispatch — which runs before any verb reaches its own
 * argument checks, so every verb's `2` row carries them and no page states a
 * narrower range than its own process returns (`spec/loop.md`, *Exit codes —
 * the run never lies to CI*).
 *
 * These are refusals of the roots themselves rather than of anything on
 * disk: the causes above are a root that came back unusable, and these are a
 * root that resolved fine and is the wrong one — the wrong directory, or one
 * nothing downstream can state. A verb answers them whether or not it has
 * usage of its own to refuse, which is why `status` carries a `2` row at
 * all.
 *
 * Labelled rather than spelled as flat prose for the reason
 * {@link SHARED_ROOT_RESOLUTION_CAUSES} is: `docs/CLI.md` states these same
 * refusals per verb in a register of its own, and the phrase is what crosses
 * ({@link ExitCauseLabel}).
 */
const ROOT_RESOLUTION_USAGE_CAUSES: readonly ExitCauseLabel[] = [
  {
    opening: "An ",
    phrase:
      "inherited `FLUME_DIR_RESOLVED_FOR` stamp names a different repository " +
      "than this invocation resolved",
    rest:
      " — `FLUME_DIR` was canonicalized and written back by that " +
      "repository's own flume process, then inherited across a boundary no " +
      "invocation should have carried it over. Refused rather than written " +
      "into the outer repository's control plane, naming the vars to clear; " +
      "a `FLUME_DIR` typed fresh for this invocation carries no stamp and is " +
      "never refused on that basis, whatever its path looks like.",
  },
  {
    opening: "Or ",
    phrase:
      "a resolved state root no line of block text can state — one carrying " +
      "a line break, or whitespace at either end",
    rest:
      " — the tip claim states the root its holder resolved on one line, " +
      "where a break would leave a line naming a root nobody resolved and a " +
      "fringe byte comes off in the read, handing every reader of that line " +
      "a neighbouring root. Refused where the roots resolve, naming the root " +
      "and the offending byte, before anything on disk moves.",
  },
  {
    opening: "Or ",
    phrase:
      "a relocated state root resolved in a checkout that already holds " +
      "flume state of its own",
    rest:
      " — one checkout resolves one state root, so the second separates " +
      "nothing and collides several steps on as git's error over a branch " +
      "the first root's tick holds. Refused where the roots resolve, ahead " +
      "of every verb's own work and before either root is published, naming " +
      "both roots and the checkout.",
  },
];

/**
 * The whole state-root clause a `2` row states — every refusal above, in the
 * order the resolution takes them. Rendered into every verb's `2` row: the
 * resolution runs ahead of verb dispatch, so there is no verb whose process
 * answers ahead of it.
 */
const ROOT_RESOLUTION_USAGE_CLAUSE =
  ROOT_RESOLUTION_USAGE_CAUSES.map(clauseOf).join(" ");

/**
 * The lead a `2` row takes when those refusals are the whole of it — a verb
 * that consumes no positional and takes no flag, so nothing else it is handed
 * can be usage-shaped.
 */
const ROOT_RESOLUTION_ONLY_LEAD =
  "Usage: this verb consumes no positional and takes no flag, so the " +
  "refusals state-root resolution takes ahead of every verb are the whole " +
  "of this row.";

/**
 * The phrases those causes are labelled with — what every surface
 * documenting a verb's `2` row states them under. Exported for the seam that
 * reads `docs/CLI.md`'s per-verb copies against the clause the pages render.
 */
export const ROOT_RESOLUTION_USAGE_PHRASES: readonly string[] =
  ROOT_RESOLUTION_USAGE_CAUSES.map((cause) => cause.phrase);

/**
 * The phrases the resolution causes are labelled with — what every surface
 * documenting a verb's `74` row states them under, whatever register it
 * states them in. Exported for the seam that reads `docs/CLI.md`'s per-verb
 * copies against this clause.
 */
export const SHARED_ROOT_RESOLUTION_PHRASES: readonly string[] =
  SHARED_ROOT_RESOLUTION_CAUSES.map((cause) => cause.phrase);

/**
 * The phrase the access refusal is labelled with, exported for the same seam:
 * the pages that render {@link SHARED_ROOT_CLAUSE} are the ones whose
 * `docs/CLI.md` section has to state it too.
 */
export const ROOT_ACCESS_PHRASE = ROOT_ACCESS_REFUSAL.phrase;

/**
 * The lead a `74` row takes when the state root's own refusals are the whole
 * of it — the verb resolves the root, writes under it, and answers, so its
 * every other refusal is usage-shaped or a chain that would not come up.
 * Exported as the marker for which verbs those are, so nothing restates the
 * list beside {@link HELP_SUB}.
 */
export const SHARED_ROOT_ONLY_LEAD =
  "I/O error (EX_IOERR): the state root's own refusals, and this verb's " +
  "only ones.";

/**
 * `flume tick`'s own `1` cause that a second surface states in a register of
 * its own: the advisory per-ref tip claim a bare tick takes around its single
 * tick, and the refusal a live holder answers it with (`spec/loop.md`, *The
 * loop lock and the tip claim*). Taken in `tickVerb` (`src/cliTick.ts`)
 * before a `TickOutcome` exists, so no arm of `tickExitCode` carries it and
 * this block owns it.
 *
 * Labelled for the reason {@link SHARED_ROOT_RESOLUTION_CAUSES} is:
 * `docs/CLI.md` spends one flowing sentence on the whole range and cannot
 * carry this clause whole, so the phrase is what crosses
 * ({@link ExitCauseLabel}).
 */
const TICK_TIP_CLAIM_HELD: ExitCauseLabel = {
  opening: "Or ",
  phrase:
    "another live process holds the advisory tip claim for the ref HEAD names",
  rest:
    " — a bare tick acquires that claim around its single tick and releases " +
    "it at exit, so two on one ref refuse rather than interleave, while a " +
    "loop-spawned child runs under its supervisor's claim and takes none. " +
    "The refusal names the holder's pid, the state root that holder took " +
    "the tip for, the root this invocation resolved, and the claim path; no " +
    "agent runs.",
};

/**
 * The phrase that cause is labelled with — what every surface documenting
 * `flume tick`'s `1` row states it under. Exported for the seam that reads
 * `docs/CLI.md`'s copy against the clause this block renders.
 */
export const TICK_TIP_CLAIM_HELD_PHRASE = TICK_TIP_CLAIM_HELD.phrase;

/**
 * The `render-refused` class as `flume render` reaches it, member by member —
 * every way the prompt a phase would have been handed fails to resolve while
 * rendering it, which the verb spends one `65` on and a tick spends an
 * invocation to reach (`NO_COMMIT_MODES`, `src/Prompt.ts`). Three members,
 * each with its own
 * refusal type: a span that would not run (`InlineExecRenderError`,
 * `src/Prompt.ts`), a placeholder the merged args had no entry for
 * (`MissingPlaceholderRenderError`, `src/Prompt.ts`), and the hook that
 * composes those args throwing (`RenderUnresolvedError`,
 * `src/Dispatcher.ts`).
 *
 * These three are the **verb's** class, which is the tick's less one:
 * `flume render` never consults `phase.shouldRun`, so the member a throw
 * there contributes joins {@link TICK_RENDER_REFUSED_PHRASES} and not this
 * row.
 *
 * Labelled rather than spelled as flat prose for the reason
 * {@link SHARED_ROOT_RESOLUTION_CAUSES} is: `docs/CLI.md` enumerates this
 * class, and `docs/CHAIN-AUTHORING.md` the tick's, each in a register of its
 * own, and the phrase is what crosses ({@link ExitCauseLabel}). Enumerating
 * two of the three is what those pages did before the phrases had one home.
 */
const RENDER_REFUSED_CAUSES: readonly ExitCauseLabel[] = [
  {
    opening: "Either ",
    phrase: "an inline-exec span that would not resolve",
    rest:
      " — a non-zero exit, a spawn that failed, or output past the cap — " +
      "each failing span named with its stderr.",
  },
  {
    opening: "Or ",
    phrase: "a `{{KEY}}` no arg filled",
    rest:
      " — every such key named at once, so a chain fixes its args in one " +
      "pass rather than one render at a time.",
  },
  {
    opening: "Or ",
    phrase: "a `promptArgs` hook that threw",
    rest: " — the phase named, with what the hook said.",
  },
];

/**
 * The whole clause a `65` row states — every member above, in the order the
 * render reaches them.
 */
const RENDER_REFUSED_CLAUSE = RENDER_REFUSED_CAUSES.map(clauseOf).join(" ");

/** The lead that clause opens under — the code, and what the class is. */
const RENDER_REFUSED_LEAD =
  "Data error (EX_DATAERR): the prompt never resolved. The engine calls " +
  "the class render-refused, and this is the refusal a tick would have " +
  "bought with an invocation.";

/**
 * The phrases those members are labelled with — what every surface
 * enumerating the verb's `render-refused` names them under, whatever register
 * it enumerates them in. Exported for the seam that reads `docs/CLI.md`'s copy
 * against the clause this page renders, and composed into
 * {@link TICK_RENDER_REFUSED_PHRASES} for the surfaces that enumerate the
 * tick's wider class.
 */
export const RENDER_REFUSED_PHRASES: readonly string[] =
  RENDER_REFUSED_CAUSES.map((cause) => cause.phrase);

/**
 * The one member the **tick path's** `render-refused` class carries beyond
 * the verb's: `phase.shouldRun` throwing. `flume render` renders a prompt and
 * never consults that hook, so the `65` row above states the verb's three and
 * stops; a tick consults it (`consultShouldRun`, `src/tickAttempt.ts`) and
 * records a throw under the same mode, per entry
 * (`src/waveTick.ts`) and for a singleton
 * (`src/singletonTick.ts`).
 */
const SHOULD_RUN_REFUSAL_PHRASE = "a `shouldRun` hook that threw";

/**
 * The phrases the tick path's class is enumerated under — the verb's roster
 * composed with the member above rather than respelled beside it, so a member
 * either roster gains reaches every surface read against this one. Exported
 * for the seam that reads `docs/CHAIN-AUTHORING.md`'s no-commit taxonomy,
 * which enumerates what a tick records rather than what the verb exits on.
 */
export const TICK_RENDER_REFUSED_PHRASES: readonly string[] = [
  ...RENDER_REFUSED_PHRASES,
  SHOULD_RUN_REFUSAL_PHRASE,
];

/** The whole `65` row for `flume render`, the one verb that spends a code on it. */
function renderRefusedRow(indent: number): string {
  return exitCodeRow(65, [RENDER_REFUSED_LEAD, RENDER_REFUSED_CLAUSE], indent);
}

/**
 * The clause above, wrapped into a page's own exit-code block. `indent` is
 * that block's continuation column — a block aligns its rows to the widest
 * code it lists, so `check`'s sits one past everyone else's. The first line
 * is unindented: the page's own template supplies that column.
 *
 * Rendered rather than spelled once per page: ten hand copies of one
 * sentence is the shape that leaves nine of them stale
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */
function sharedRootRefusal(indent: number): string {
  return wrapClause(SHARED_ROOT_CLAUSE, indent).join(`\n${" ".repeat(indent)}`);
}

/**
 * {@link sharedRootRefusal} for a verb that only reads under the root, which
 * is the one difference between the two clauses.
 */
function readOnlyRootRefusal(indent: number): string {
  return wrapClause(READ_ONLY_ROOT_CLAUSE, indent).join(
    `\n${" ".repeat(indent)}`,
  );
}

/**
 * The whole `74` row for a verb whose refusals under the state root are all
 * of them — `wake`, `sleep`, `hold`, `stop`.
 */
function sharedRootRow(indent: number): string {
  return exitCodeRow(74, [SHARED_ROOT_ONLY_LEAD, SHARED_ROOT_CLAUSE], indent);
}

/**
 * {@link sharedRootRow} for a verb whose whole `74` row is the state root's
 * and which reaches none of the state under it — `render`, which resolves
 * the roots, loads the chain and writes its prompt to stdout, and
 * `exclusive`, whose every other refusal is git's or the command's.
 */
function readOnlyRootRow(indent: number): string {
  return exitCodeRow(
    74,
    [SHARED_ROOT_ONLY_LEAD, READ_ONLY_ROOT_CLAUSE],
    indent,
  );
}

/**
 * The state-root resolution's `2` clause wrapped into a page's own exit-code
 * block — {@link sharedRootRefusal} for the usage row, and the same
 * continuation column.
 */
function rootResolutionUsageRefusal(indent: number): string {
  return wrapClause(ROOT_RESOLUTION_USAGE_CLAUSE, indent).join(
    `\n${" ".repeat(indent)}`,
  );
}

/**
 * The tail of `flume loop`'s `69` row: what the supervisor decides on a
 * child's mount-dead exit. The walls it names are rendered from the legs the
 * re-read really takes (`MOUNT_DEAD_RE_READ_LEGS`, `src/loopSupervisor.ts`)
 * rather than spelled a second time here, so a leg added to or renamed at
 * that re-read cannot leave this page describing the ones it used to take
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */
function mountDeadReReadClause(indent: number): string {
  return wrapClause(
    `On that child's 69 the run does not end on the child's word alone: ` +
      `the supervisor re-reads the mount at the tip, as the next child ` +
      `would, and aborts — propagating 69 — only while a wall still ` +
      `stands, so the remaining --max ticks are never burned against one. ` +
      `The legs: ${MOUNT_DEAD_RE_READ_LEGS.chain}, the exiting phase's ` +
      `${MOUNT_DEAD_RE_READ_LEGS.prompt}, or ` +
      `${MOUNT_DEAD_RE_READ_LEGS.queue}. A 69 whose cause no longer holds — ` +
      `a sibling's repair or an operator's fix landed in the gap — is that ` +
      `tick's error and nothing more, and the run goes on (it still counts ` +
      `as an errored tick).`,
    indent,
  ).join(`\n${" ".repeat(indent)}`);
}

/**
 * The whole `2` row for a verb with no usage of its own to refuse, which
 * today is `status` alone.
 */
function rootResolutionUsageRow(indent: number): string {
  return exitCodeRow(
    2,
    [ROOT_RESOLUTION_ONLY_LEAD, ROOT_RESOLUTION_USAGE_CLAUSE],
    indent,
  );
}

/**
 * The column a `--help` page's prose stops at — the width every block in
 * this file is typed to by hand, and the bound the rows rendered below wrap
 * to.
 */
const HELP_WRAP_COLUMN = 76;

/**
 * `text` folded to lines that fit {@link HELP_WRAP_COLUMN} with `indent`
 * spaces standing ahead of each — the wrap the pages do by hand wherever
 * their prose is typed here, done for the clauses that arrive from
 * elsewhere. Whitespace in the clause is a separator and nothing else: a
 * clause is one paragraph, and where it breaks is this page's business.
 */
function wrapClause(text: string, indent: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter((word) => word !== "")) {
    if (line === "") {
      line = word;
    } else if (indent + line.length + 1 + word.length <= HELP_WRAP_COLUMN) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== "") lines.push(line);
  return lines;
}

/**
 * One row of a page's own exit-code block: the code in the block's first
 * column, then each of `clauses` opening its own line and wrapping under
 * `indent` — that block's continuation column, the same one
 * {@link sharedRootRefusal} takes.
 */
function exitCodeRow(
  code: number,
  clauses: readonly string[],
  indent: number,
): string {
  const pad = " ".repeat(indent);
  const gap = " ".repeat(Math.max(indent - 2 - String(code).length, 2));
  return clauses
    .flatMap((clause) => wrapClause(clause, indent))
    .map((line, at) => (at === 0 ? `  ${code}${gap}${line}` : `${pad}${line}`))
    .join("\n");
}

/**
 * A path under the default state root, as a page *states* it.
 *
 * Joined with `/` and never the host's separator: these are paths the copy
 * spells for an operator to read, `touch` and grep for, in the alphabet the
 * docs and git already use — not paths this process composes for an fs call,
 * which is the one thing `node:path` is for here
 * (`.claude/rules/platform-facts.md`, *Windows MAX_PATH (~260 chars) breaks
 * fs calls with no long component*). The owners' own names answer in that
 * alphabet already, so a page takes one off its owner rather than respelling
 * it: {@link PENDING_DIR} is the one the pages reach for.
 */
function underRoot(...segments: readonly string[]): string {
  return [STATE_ROOT_DIRNAME, ...segments].join("/");
}

/**
 * The state-root paths and entry names the pages below state, each taken
 * once off the engine's own names for the root and its entries
 * ({@link STATE_ROOT_DIRNAME}, {@link STATE_ROOT_NAMES},
 * {@link CHAIN_MODULE_NAME}) rather than spelled
 * again per page (`.claude/rules/engineering.md`, *Derived state is computed,
 * never restated beside its source*). A relocated root or a renamed entry
 * re-renders every page that names it; the copies these replaced would each
 * have gone on describing the layout the engine left.
 *
 * Every spelling a page states comes off one of these, the bare entry names
 * included: the copy below is wrapped at the column an operator reads it at,
 * and a dotted field access inside a sentence is wide enough to decide where
 * that sentence breaks. A `_NAME` is the entry at the root's own level, for
 * copy that has already said where it lives; the rest carry the root.
 */
const STOP_FLAG_NAME = STATE_ROOT_NAMES.stopFlag;
const LOOP_LOCK_NAME = STATE_ROOT_NAMES.loopLock;
const VERDICTS_LOG_NAME = STATE_ROOT_NAMES.tickVerdictsLog;
const RENDERED_PROMPTS_NAME = STATE_ROOT_NAMES.renderedPrompts;
const AWAKE_FLAG = `${underRoot(STATE_ROOT_NAMES.awake)}/<phase>`;
const HELD_DIR = underRoot(STATE_ROOT_NAMES.held);
const HELD_MARKER = `${HELD_DIR}/<phase>`;
const STOP_FLAG = underRoot(STOP_FLAG_NAME);
const LOOP_LOCK = underRoot(LOOP_LOCK_NAME);
const RUN_END = underRoot(STATE_ROOT_NAMES.runEnd);
const VERDICTS_LOG = underRoot(VERDICTS_LOG_NAME);
const CHAIN_MODULE = underRoot(CHAIN_MODULE_NAME);

/**
 * The queue directory the pages below state, off the engine's own default
 * ({@link DEFAULT_PENDING_REL}) rather than spelled again per page
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*) — so a relocated or renamed default re-renders every
 * page that names it.
 *
 * Taken unfolded: the default answers in git's alphabet at its owner, which
 * is the alphabet a page states paths in (see {@link underRoot}), so there is
 * no host separator here to convert. A fold at this page would be the second
 * place the default's alphabet is decided, and the first one that stopped
 * agreeing with `flume check`.
 *
 * Stated bare, without the state root {@link underRoot} prepends: the copy
 * that names it has already said which tree it is under.
 */
const PENDING_DIR = DEFAULT_PENDING_REL;

/**
 * `flume tick`'s exit-code block. Each row states the causes it owns — the
 * refusals `tickVerb` (`src/cliTick.ts`) takes before a `TickOutcome`
 * exists, and the I/O row every verb shares — and the causes an arm of
 * `tickExitCode` owns are rendered from the label that arm carries
 * (`tickExitCauses`, `src/cliVerdict.ts`) rather than spelled a second time
 * here, so a code re-routed between two arms cannot leave this page
 * describing the arm it used to be
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */
function tickExitCodeBlock(): string {
  const indent = 6;
  const ownCauses: readonly (readonly [number, readonly string[]])[] = [
    [0, []],
    [
      1,
      [
        "Harness error (unexpected exception), or HEAD is detached (the tick " +
          "record's meaning is advancing a named tip, and the claim below " +
          "keys on a ref; checkout a branch first).",
        clauseOf(TICK_TIP_CLAIM_HELD),
      ],
    ],
    [
      2,
      [
        "Usage: a stray trailing positional (`tick` consumes none — running " +
          "something other than whichever phase is awake is refused, not " +
          "honored), or `--phase` with no name after it.",
        ROOT_RESOLUTION_USAGE_CLAUSE,
      ],
    ],
    [69, []],
    [
      74,
      [
        "I/O error (EX_IOERR): the verdict history " +
          `(\`${VERDICTS_LOG}\`) is present and unreadable — the ` +
          "tick reads it before appending its own record, so its work has " +
          "already landed and it has printed its own summary; recording is " +
          "what failed and there is nothing to re-run. Naming the file and " +
          "the underlying error.",
        SHARED_ROOT_CLAUSE,
      ],
    ],
    [78, []],
  ];
  return ownCauses
    .map(([code, own]) =>
      exitCodeRow(code, [...own, ...tickExitCauses(code)], indent),
    )
    .join("\n");
}

export const HELP_TOP = `flume — a disciplined harness for AI-derivation pipelines.

Usage: flume <command> [options]

Commands:
  status [--json]     Print baton state (awake phases + pending count) — a
                      prose listing by default, or --json for the same
                      observation as one JSON object.
  tick [--phase <name>]
                      Run one tick of whichever phase is awake, or of the
                      named phase, awake or not.
  loop [--max N]      Run ticks until hibernation (default cap ${DEFAULT_TICK_BUDGET}).
  wake <phase>        Mark <phase> awake (touch ${AWAKE_FLAG}).
  sleep <phase>       Mark <phase> hibernating (remove ${AWAKE_FLAG}).
  hold <phase>        Hold <phase>: remove ${AWAKE_FLAG} and write
                      ${HELD_MARKER}. A handoff's wake of a held phase is
                      declined, and neither the supervisor nor a bare tick
                      runs it; tick --phase still does, and wake clears the
                      hold.
  stop                Write ${STOP_FLAG} and print what happens next: a live
                      supervisor finishes its in-flight tick then ends the
                      run; the next loop refuses to start until the flag is
                      removed. Idempotent. No unstop/resume verb —
                      removing the flag is the operator's own acknowledgement.
  log [-n N] [--json] Print the last N tick verdicts (default ${DEFAULT_LOG_VERDICTS}) from
                      ${VERDICTS_LOG_NAME}, oldest first — a human table by
                      default, or --json for the records verbatim as JSONL.
  check               Validate the working tree's ${PENDING_DIR}/ — parse
                      plus fence arithmetic against the consumer (fanout)
                      phase's declared fence — without spending an agent.
  render <phase> [--entry <tag>]
                      Print to stdout the prompt <phase> would be handed,
                      invoking nothing — the dispatcher's own resolution run
                      one call short of the agent. The <prior-attempt> block
                      is omitted and the first line says so.
  friction [name]     List (bare) the declared friction channel's notes —
                      filename, size, mtime — or, with <name>, print that
                      note's bytes verbatim. Never interpreted.
  exclusive -- <command> [args...]
                      Run the command holding the ship lock — the guard a
                      tick holds across its merge span — and exit with the
                      command's own code. Waits for a tick that is merging;
                      makes the next one wait. How a remote change or a hand
                      fix lands on trunk mid-run.

Options:
  -h, --help          Print this message (\`flume help\` prints the same).
  -v, --version       Print the flume version.

Run \`flume <command> --help\` — or \`flume help <command>\`, or \`flume --help
<command>\` — for that command's usage and exit codes.
`;

const HELP_SUB: Record<Subcommand, string> = {
  status: `Usage: flume status [--json]

Print baton state: awake phases (or "hibernating" if none), then, when any
phase is held, the held phases on a line of their own ("held: <phase>,
<phase>", read from ${HELD_DIR}/; nothing held prints nothing extra), then,
when ${LOOP_LOCK} exists, supervisor liveness ("supervisor pid N live" or
"${LOOP_LOCK_NAME} present, process dead — stale"; no pidfile prints nothing extra),
then, when ${RUN_END} exists, how the last run that ended under
this root ended ("last run end: <reason> at <instant>", the reason and time
that run recorded; beside a stale ${LOOP_LOCK_NAME} the line says the current run
died without recording an end instead, since a run a SIGKILL ended records
nothing),
then, when HEAD names a ref and a tip claim exists for it, its holder and
the state root that holder took the tip for ("tip claimed by pid N for <state
root>" — or "a state root it did not state", where the claim names none — or
"tip claim present, process dead — stale"; a detached HEAD or no claim file
prints nothing extra), then the pending entry count
from ${PENDING_DIR}/ ("pending: N"; "pending: 0" if absent; "pending:
unparsable" if present but malformed), then, when the chain loads, a
friction count (declared Chain.friction dir holding notes) and one line per
pending entry gated on a capability the chain hasn't asserted, then, when a
supervisor is live, what that run has spent on agents so far ("agent usage
this run: <phase> ×N (...)", one entry per phase whose ticks invoked an
agent at or after the instant ${LOOP_LOCK_NAME} states the run took the lock; no live
supervisor — a live run that has invoked none yet, or one whose lock states
no instant (written by flume before 0.17) — prints nothing extra), then one
line per goal standing ("goal <TAG>: work <TAG>, <TAG>, <TAG> and N more;
stood <span>" — the first three of the goal's remaining work entries, in the
order they will be served, a count of the rest, and how long the goal has
stood; a goal with three or fewer names them all and counts nothing — in the
order the queue serves them, each goal by the position of its earliest ready
work under the chain's declared order, goals with nothing ready last and
marked so; a queue carrying no goal prints nothing extra, and an order that could
not be taken at all (the filing read failed, or the chain's own order hook
refused the ready set) prints the rows in the queue's default order behind a
line saying the served order was withheld, with the reason on stderr), then,
last, the queue's flow figures ("flow: median filing→ship <span>; longest
ready wait <span>; failed merges per ship <rate>", each derived at the
moment of asking from the verdict history and the filing times git holds,
and none of them stored; a figure with no population to fold reads "not yet
measurable" rather than zero, and a filing read git cannot answer withholds
the two it feeds and says so).
Observational
— no side effects, no agent invocation. The state is read once into one
report and the rows above are a rendering of it, so a read that refuses
refuses ahead of every row rather than trailing a partial listing.

Options:
  --json  Print that same observation as one JSON object on stdout, then a
          newline, for a supervising agent or an editor pane. One key per
          row above, present on every call — null, or an empty array, where
          the row prints nothing at all, so a reader tells "nothing to
          report" from an older flume that never reported it. A row that
          reports a reading in words instead of omitting one is named
          rather than folded into that null: a flow figure the filing read
          could not feed reads the string "withheld" where one with no
          population to fold reads null, a goal's standing reads
          "withheld", "not-filed" or "unmeasurable" for whichever of the
          three its row gave in place of a span, and the row saying the
          served order was withheld is the goalOrder key, which says
          whether the goals key is in the order the queue serves and names
          the reason where it is not — so a fallback order is never read
          as the served one. Times are ISO-8601 and durations are
          milliseconds; the goals key carries each goal's remaining work
          entries entire where its row names the first few.
          The rows and the object are two renderings of one read, never two
          observations, so the two forms cannot disagree about what they
          saw: the rows' wording is free to change and the object's keys
          are the contract a program reads. Nothing else changes — the exit
          codes below are the text form's, and a refusal prints its stderr
          report and no object.

Exit codes:
  0   Every observation above succeeded — including "nothing to report" for
      each optional line.
${rootResolutionUsageRow(6)}
  74  I/O error (EX_IOERR): ${LOOP_LOCK_NAME}, ${RUN_END}, the stop flag,
      the tip claim file, the pending queue the count is read from, or the
      verdict history ${VERDICTS_LOG_NAME} the flow figures fold exists but
      could not be read (permission denied, a symlink loop, a directory
      standing at the path, a plain file standing where the queue directory
      belongs, a path too long for the platform, ...) — the presence probe
      and, for the two claim files, the read of the pid they state. Refused
      rather than printed as absent — that reading would tell the operator
      there is no live supervisor, no run has ever ended under this root, no
      pending stop, no claim holder, nothing planned, or a queue nothing has
      ever shipped out of, when there may be one. Naming the file and the
      underlying error — or, where the state root's own access read is what
      refuses, that root and which record it was reading. The history is
      read on every status for those figures, and again under a live
      supervisor for the spend line, which is refused rather than withheld
      too: a withheld line states a run that has spent nothing.
      ${sharedRootRefusal(6)}
`,
  tick: `Usage: flume tick [--phase <name>]

Run one phase × one tick of whichever phase is awake. Loads ${CHAIN_MODULE},
picks the next pending entry (for fanout phases) or runs the singleton phase,
invokes the agent, and applies validation gates.

Options:
  --phase <name>  Run this phase, awake or not, instead of whichever phase
                  the baton names — how \`flume loop\`'s supervisor tells a
                  child what it is for. The baton decides nothing here: no
                  flag awake still runs the named phase, and a flag naming
                  another phase does not run it. Handoff is unchanged, so
                  the phase that ran is slept and whatever it hands off to
                  wakes.

Exit codes:
${tickExitCodeBlock()}
`,
  loop: `Usage: flume loop [--max N]

Run ticks until hibernation or --max ticks have been spent. The supervisor
holds one \`flume tick\` child per awake phase that has none of its own in
flight, started in the chain's declared order, up to
supervisorPolicy.maxTicks at once (default ${DEFAULT_MAX_TICKS} — one phase
tick at a time, the serial loop). The run ends once no flag stands and no
child is in flight.

Options:
  --max N    How many child ticks this run may start in total before
             bailing (default ${DEFAULT_TICK_BUDGET}). A budget the run
             spends, not a width: supervisorPolicy.maxTicks above is how
             many of them run at once.

Exit codes:
  0   Hibernation reached, or --max ticks completed — including partial
      success (some ticks errored but at least one entry shipped; the
      completion summary names the errors).
  1   Harness error, another live loop holds the lock; also, the stop flag
      (\`${STOP_FLAG}\`) is already present — the refusal names the path, and
      removing it is how the stop is acknowledged (docs/CLI.md, "flume
      stop"); also, HEAD is detached (checkout a branch first — the tip
      claim below keys on the ref); also, another process holds the tip
      claim (the refusal names the holder pid and claim path); also, at
      least one tick errored and the run shipped nothing; also, an
      identical failure signature repeated on as many consecutive ticks as
      the chain's supervisorPolicy.abortThreshold declares (default
      ${DEFAULT_ABORT_THRESHOLD}), with no successful tick between them — a
      provision-stage, render-stage, merge-stage, gate-stage, ship-stage,
      platform-stage or exit-stage wall alike,
      with the completion summary naming the aborting stage, the streak it
      reached and the repeated signature. A single entry's failure alone does not
      abort: it quarantines that entry for the rest of the run while the
      others keep dispatching.
      A graceful stop mid-run (\`${STOP_FLAG}\` written while the loop is
      already going) ends iteration after the in-flight tick finishes, but
      never changes this exit code — it stays decided by the run's totals.
  74  I/O error (EX_IOERR): at start, the stop flag (\`${STOP_FLAG}\`)
      exists but could not be stat'd (permission denied, a symlink
      loop, ...). Refused rather than started — an unreadable flag is
      not an absent one. Naming the path and the underlying error. Also,
      the lock file (\`${LOOP_LOCK}\`) exists but could not be read
      (a directory at the path, permission denied, ...): a lock whose
      holder is unknown is not a free one, so the run refuses instead of
      claiming it.
      ${sharedRootRefusal(6)}
  69  Mount-dead: the chain never resolved. The supervisor resolves it in
      its own process before the first child, so a chain that will not load
      refuses the run there, naming the load error and starting no tick; a
      chain that loads for the supervisor and not for a child surfaces as
      that child's own 69 (see \`flume tick --help\`).
      ${mountDeadReReadClause(6)}
  78  Stopped on a terminal misconfiguration: a child tick classified one
      (see \`flume tick --help\`), or every flag still standing names a
      phase the chain does not declare and no child is left to run — either
      way the orphaned awake flags are left on disk.
  2   Bad --max: missing, or not a decimal integer — the empty string,
      whitespace, a signed, fractional, hex or exponent literal, and a
      digit run past what a finite number holds are each refused rather
      than read as a count, so a wrapper spelling --max "$BUDGET" over an
      unset variable is refused instead of starting no tick and reporting a
      completed run. No tick runs. Also, a stray positional past
      --max/<value> — loop consumes no positionals, and running anything
      other than what was typed is refused rather than silently starting a
      run.
      ${rootResolutionUsageRefusal(6)}
`,
  wake: `Usage: flume wake <phase>

Mark <phase> awake by touching ${AWAKE_FLAG}. The next tick will
schedule that phase. Best-effort: loads ${CHAIN_MODULE} to check <phase>
against its declared phases; a chain that fails to load never blocks the
wake, only a chain that loads and doesn't declare <phase> does.

Exit codes:
  0   Success.
  2   Missing <phase> argument, an extra positional past <phase>, or <phase>
      names a phase the loaded chain does not declare. No flag is written.
      ${rootResolutionUsageRefusal(6)}
${sharedRootRow(6)}
`,
  sleep: `Usage: flume sleep <phase>

Mark <phase> hibernating by removing ${AWAKE_FLAG}. Best-effort:
loads ${CHAIN_MODULE} to check <phase> against its declared phases; a chain
that fails to load never blocks the sleep, only a chain that loads and
doesn't declare <phase> does — and then only where no flag stands under that
name. A standing flag naming a phase the chain does not declare is an
orphaned baton, which every tick refuses over until the flag goes: this verb
removes it, says on the same line that the phase is undeclared, and exits
clean.

Exit codes:
  0   Success (no-op if already hibernating) — including the removal of a
      standing flag whose phase the chain does not declare.
  2   Missing <phase> argument, an extra positional past <phase>, or <phase>
      names a phase the loaded chain does not declare with no flag of its
      own standing.
      ${rootResolutionUsageRefusal(6)}
${sharedRootRow(6)}
`,
  hold: `Usage: flume hold <phase>

Hold <phase>, the operator's own end of the baton: remove ${AWAKE_FLAG}
and write ${HELD_MARKER}. While the hold stands, a handoff's wake of that
phase is declined and reported on the tick verdict with its reason, and
neither \`flume loop\`'s supervisor nor a bare \`flume tick\` runs the phase —
\`flume tick --phase <phase>\` does, as the operator's own explicit action.
\`flume wake <phase>\` removes the hold, wakes the phase and says it did; a
handoff never removes one. Idempotent — a repeat call stands the same marker
up and prints the same statement. Validated and reported exactly as \`wake\`
is: the same best-effort chain load against the chain's declared phases, the
same stderr report on a chain that will not load.

Exit codes:
  0   Success — including when the hold already stood, and when no awake flag
      stood to clear.
  2   Missing <phase> argument, an extra positional past <phase>, or <phase>
      names a phase the loaded chain does not declare. No marker is written.
      ${rootResolutionUsageRefusal(6)}
${sharedRootRow(6)}
`,
  stop: `Usage: flume stop

Write <flumeDir>/${STOP_FLAG_NAME} and print what happens next: a live supervisor
finishes its in-flight tick — merge, park, verdict, and handoff run exactly
as they would have — then releases the tip claim and the loop lock and ends
the run; without a live supervisor, the next \`loop\` refuses to start until
the flag is removed. Idempotent — a repeat call finds the flag
already present and prints the same statement. The verb is discoverability
plus the printed statement, never a privileged channel: \`touch\` on the same
path is equally the interface. There is deliberately no \`unstop\`/\`resume\`
verb — removing the flag is the operator's own acknowledgement that the stop
was seen.

Exit codes:
  0   Always — including when the flag was already present.
  2   Usage: a stray trailing positional (\`stop\` consumes none). No flag is
      written.
      ${rootResolutionUsageRefusal(6)}
${sharedRootRow(6)}
`,
  log: `Usage: flume log [-n N] [--json]

Print the last N tick verdicts (default ${DEFAULT_LOG_VERDICTS}) from ${VERDICTS_LOG_NAME}, oldest
first. The human form is one fixed-format line per verdict, carrying only
fields the record already holds: phase, committed, gate results, shipped
tags, merge outcomes, and one agents=[] segment per agent invocation naming
its entry tag, duration and reported cost — so a run's spend, and a retry's
price against its failed attempt, read off this verb without --json. A field
the agent reported none of is absent from its segment; a row reporting none
of the three renders as a bare -. Facts only, never reclassified (park/bail
vocabulary is the chain's, not the engine's), and nothing totalled. --json
emits the TickVerdict records
verbatim as JSONL, one per line, for a supervising agent. Read-only: no
baton flag is touched, no agent runs.

Exit codes:
  0   Success — including no ${VERDICTS_LOG_NAME} on disk (prints nothing).
  2   Usage: unknown or extra arguments, or -n is missing or not a decimal
      integer — the empty string, whitespace, a signed, fractional, hex or
      exponent literal, and a digit run past what a finite number holds are
      each refused rather than read as a count. No verdicts are read.
      ${rootResolutionUsageRefusal(6)}
  74  I/O error (EX_IOERR): ${VERDICTS_LOG_NAME} exists but could not be read
      (permission denied, a symlink loop, a directory in its place, ...).
      Refused rather than printed as an empty history — exit 0 over silence
      means the log is not there, never that it could not be opened. Naming
      the file and the underlying error.
      ${readOnlyRootRefusal(6)}
`,
  check: `Usage: flume check

Validate the working tree's ${PENDING_DIR}/ without spending an agent:
the real parse (the same decode a tick's resolution takes, against the
loaded chain's declared entryExtension) plus fence arithmetic for every
entry — declared paths against the consumer (fanout-concurrency) phase's
writablePaths ∪ entryChannelPaths, the same computation the write guard
enforces. Read-only: no baton flag is touched, no agent runs, and chain
gates never run — only the engine's own parse + fence mechanics.

Exit codes:
  0    Three routes: the queue parses clean and every entry's declared
       files survive the consumer phase's fence; ${PENDING_DIR}/ is
       absent (nothing to check); or the chain declares no fanout phase, so
       there is no consumer and no fence — the parse still runs and the
       output says "no fanout phase declared; fence not checked", never a
       refusal of every declared path.
  2    A stray trailing positional (\`check\` consumes none), checked before
       the chain load below; or the chain failed to load with the
       CJS-context refusal — the host repo's package.json (or the one
       beside ${CHAIN_MODULE}) lacks "type": "module". Add it and re-run.
       ${rootResolutionUsageRefusal(7)}
  65   Data error (EX_DATAERR): an entry under ${PENDING_DIR}/ fails schema
       validation, or an entry declares a path outside the consumer
       phase's fence.
       Naming the offending entry (and paths, for a fence violation).
  69   Mount-dead (EX_UNAVAILABLE): the chain module could not load for any
       other reason. Nothing was checked — fix the chain and re-run.
  74   I/O error (EX_IOERR): ${PENDING_DIR}/ exists but could not be read
       (permission denied, a path too long for the platform, …). Naming
       the underlying error.
       ${readOnlyRootRefusal(7)}
`,
  render: `Usage: flume render <phase> [--entry <tag>]

Print to stdout the prompt a tick would hand <phase>, invoking nothing: the
dispatcher's own resolution path run one call short of the agent — the same
chain load, the same queue read at HEAD, the same pickability verdict, the
same fence in the <harness> block, the same renderer. Nothing is previewed
twice or approximated.

Two things differ from a tick, because no tick is running: the inline-exec
spans evaluate in the primary checkout rather than a provisioned worktree,
and the <prior-attempt> block is omitted — a render outside a tick has no
attempt to carry, it is never reconstructed, and the output's first line
says so. A tick's own record of what it sent stays in ${RENDERED_PROMPTS_NAME}/;
there is no --out, stdout is the surface.

Options:
  --entry <tag>   Fanout phases only: scope the render to that queue entry,
                  pickable or not — a gated, parked or blocked entry renders
                  and stderr says a tick would not carry it. Omitted, the
                  entry the next wave's first batch carries first is chosen
                  by the dispatcher's own batch arithmetic.

Exit codes:
  0   The prompt resolved and was written to stdout.
  2   Usage: missing <phase>, an extra positional past it, --entry with no
      value, an unknown phase, --entry against a phase that picks no entry,
      --entry naming no entry in the queue at HEAD, or a fanout phase with
      nothing pickable and no --entry to scope it. Also: the chain failed to
      load with the CJS-context refusal — the host repo's package.json (or
      the one beside ${CHAIN_MODULE}) lacks "type": "module".
      ${rootResolutionUsageRefusal(6)}
${renderRefusedRow(6)}
  69  Mount-dead (EX_UNAVAILABLE): the chain could not be brought up for any
      other reason — it failed to load, the queue at HEAD failed to parse,
      or the declared prompt file is not on disk. Nothing was rendered.
${readOnlyRootRow(6)}
`,
  friction: `Usage: flume friction [name]

Bare: list the declared friction channel's (Chain.friction) notes — one line
per file directly under the channel dir, as "<filename>  <size>  <mtime>".
A dot-prefixed name is not a note: the listing omits it, <name> refuses it,
and the status count skips it.
With <name>: print that note's bytes verbatim to stdout — the channel's
content is never interpreted, only moved, counted, listed, or printed
(docs/CLI.md, "flume friction [name]"). Read-only:
no baton flag is touched, no agent runs.

Exit codes:
  0   Success — including a declared channel whose directory doesn't exist
      yet (empty list) and a bare list against an empty channel.
  2   Usage: Chain.friction is undeclared, extra arguments were given, or
      <name> names no file directly under the channel dir (including a name
      that would resolve outside it). Also: the chain failed to load with
      the CJS-context refusal — the host repo's package.json (or the one
      beside ${CHAIN_MODULE}) lacks "type": "module".
      ${rootResolutionUsageRefusal(6)}
  69  Mount-dead (EX_UNAVAILABLE): the chain module could not load for any
      other reason. Nothing was read — fix the chain and re-run.
  74  I/O error (EX_IOERR): the channel dir, or a note in it, exists but
      could not be read or stat'd (permission denied, a symlink loop, a
      non-directory in the channel's place, ...). Named <name> and bare list
      alike refuse rather than report the note missing or the channel empty
      — that reading would tell the operator there is no friction to route
      when there may be some. The bare list prints no rows at all on a
      refusal, never a partial listing.
      ${readOnlyRootRefusal(6)}
`,
  exclusive: `Usage: flume exclusive -- <command> [args...]

Run <command> with the ship lock held — the guard a tick holds across its
whole merge span: every cherry-pick onto a candidate, the afterMerge gates over
that candidate, the ledger commit that ships the span, and the fast-forward
that carries both onto the trunk. A tick already
merging is waited for, and says so on stderr; a tick that finishes while the
command runs waits in turn. Agents keep working throughout — the lock
serializes merges, not ticks.

This is how an operator lands something on trunk mid-run: a merged remote
change, a hand fix, a rebase — outside the window a tick's tip verify refuses.
The command is yours whole: no shell, so the words typed are the words the
command gets; the working directory is the one you typed it in; the streams
are this terminal's. flume learns nothing from it — no remote, no branch, no
merge strategy — it only holds the lock while it runs.

The worktree lock is never taken, so tick provisioning is not stalled, and
nothing else about the two locks is a verb's: no verb drops either, and
\`flume status\` prints nothing about them.

Exit codes:
  The command's own, whichever it exited with — that is the verb: 0 and
  every non-zero code a command can return reach the caller unchanged, and a
  command a signal ended exits 128 plus the signal's number. flume's own
  refusals, taken before the command runs or in place of it:
  2   Usage: no \`--\` separator on the command line, nothing behind it, or a
      word ahead of it — this verb consumes no positional of its own, and
      everything behind the separator is the command. A \`--help\` behind the
      separator is the command's, never this page's.
      ${rootResolutionUsageRefusal(6)}
  69  Mount-dead (EX_UNAVAILABLE): the ship lock never resolved — its
      directory is git's own, so a cwd git holds no repository for has
      nothing to lock and the command does not run. Also: the command
      itself never started — a binary PATH does not hold, or a win32 .cmd
      shim, which no shell is spawned to reach. Either names the underlying
      error, and a command that did not start has no code for this verb to
      carry.
${readOnlyRootRow(6)}
`,
};

export function isSubcommand(value: string): value is Subcommand {
  return (SUBCOMMANDS as readonly string[]).includes(value);
}

/**
 * The page that answers one command name — its {@link HELP_SUB} entry.
 * `undefined` is a name this surface carries no page for.
 *
 * One decision, read by every arm that prints a page: `flume <name> --help`,
 * `flume help <name>`, and `flume --help <name>`. A page reachable through
 * one spelling and not another is the shape this function exists to make
 * unspellable.
 */
export function helpPageFor(name: string): string | undefined {
  return isSubcommand(name) ? HELP_SUB[name] : undefined;
}

export function wantsHelp(args: readonly string[]): boolean {
  return args.includes("--help") || args.includes("-h");
}
