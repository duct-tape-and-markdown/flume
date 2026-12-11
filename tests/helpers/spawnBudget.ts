/**
 * Either lane's per-case ceilings: which of its registrars need one, which
 * declare one, and which number each one ends up running under.
 *
 * Two reads of that one subject. The **spawn scan**: which of a lane's cases
 * and hooks start a process, which of the files holding them declare the
 * shared budget
 * (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`), which registrars under
 * such a declaration override it with a ceiling of their own, and which of the
 * spawning sites await a wall-clock timer between the spawn and the assertion
 * downstream of it. Each reach is reported with the **declaration that armed
 * it** — the name, and the line the declaration of that name the scan read as
 * reaching sits on: the scan has no scopes, so a spelling shared with an
 * unrelated helper is a collision a reader would otherwise re-derive by hand
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*). And the **wait scan**: which of them run the lane's
 * sync-point wait at that wait's own ceiling, and which number each of those
 * runs under — the bound the wait's ceiling has to clear for a blown wait to
 * red by name rather than as the runner's timeout.
 *
 * A source scan rather than a runtime probe, because both properties are what
 * a site *declares*: a budget observable only once a case has already run long
 * is no defence against the flake it exists to prevent, and a fixed sleep that
 * is long enough on the host that wrote it reports nothing until the lane is
 * under contention (spec/worktrees.md, "The default test lane must stay fast").
 *
 * The lane is a parameter, not a constant: the same cost drivers name both
 * lanes, and the sleep the scan reports is one the integration lane is the
 * likelier home for. Which mode selects which lane is read off the scripts
 * that run them.
 *
 * Nothing here holds a second copy of a lane's vocabulary — the spawn wrappers
 * are read out of the helper modules that hold them, the budget names out of
 * the exported numbers of the one module that holds those, each lane's vitest
 * mode out of `package.json`, and which files a lane contains out of
 * `vitest.config.ts`, so a wrapper, a rename, or
 * a widened include arms the scan without a second edit
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*). The three lists held here are `SPAWN_COMMANDS`,
 * `SHELL_ENTRIES` and `TIMERS`, none of which has a source to be read off;
 * each is declared at its site below rather than left looking derived.
 */

import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

import ts from "typescript";
import { configDefaults } from "vitest/config";

import {
  REPO_ROOT,
  filesUnder,
  parseScopeless,
  relPath,
  type FileWalk,
  type Scan,
  type ScanSite,
} from "./repoProgram.ts";

const TESTS_DIR = join(REPO_ROOT, "tests");

/**
 * The module the lane's budget lives in — keyed by the job, not by whatever
 * else a helper file has accumulated. The scan reads its exported numbers for
 * the ones a site is allowed to name, so a budget named from anywhere else is
 * not the lane's. Its spawning exports are read the way every helper's are
 * ({@link helperSpawnExports}); what is particular to this module is the
 * number.
 */
const SPAWN_WRAPPERS = join(TESTS_DIR, "helpers", "subprocess.ts");

/** The file name a suite spells that import as. */
const SPAWN_WRAPPERS_NAME = basename(SPAWN_WRAPPERS);

/** Vitest's registrars — the calls that can carry a per-site timeout. */
const CASE = /^(it|test)$/;
const HOOK = /^(beforeAll|beforeEach|afterAll|afterEach)$/;

/**
 * The node binary, as a name the propagation below can carry: a suite that
 * spawns an entry point directly pays the same Node startup as one going
 * through a wrapper, so the scan tracks the two as one.
 */
const EXEC_PATH = "process.execPath";

/**
 * A startup spelled as a command *name*, folded to one name the propagation
 * carries exactly like `EXEC_PATH`: a case that hands `"node"` to a gate,
 * shells out to `npm`, or runs `git` plumbing on a temp fixture pays a
 * process startup the lane's budget exists for just as a case holding
 * `process.execPath` does.
 */
const SPAWN_COMMAND = "<spawn command>";

/**
 * Which command names are that startup. This list is the one copy — no
 * surface in this repo enumerates them, so unlike the lane's globs, the
 * spawn wrappers and the budget's number there is nothing to read it off
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*: declared here rather than looking derived).
 *
 * The node launchers, and `git`. A name that merely *runs under* node once a
 * launcher has started it — `tsc`, `vitest`, a bin on PATH — is already
 * covered by the launcher that spawns it, and listing it would flag prose.
 * `git` is not a lane trigger — raw plumbing on temp fixtures stays in the
 * default lane — but it is a spawn all the same, and the file that runs it
 * declares the budget the same way (spec/worktrees.md, "The default test lane
 * must stay fast"): a git-only file inheriting the runner's 5s default has
 * already crossed it on a slow host, taking its teardown hook down with it.
 *
 * Over-approximating on the same trade the propagation below takes: a name
 * asserted on rather than handed to a runner, or handed to a mocked one,
 * reads as a startup here and costs the file one declared ceiling it never
 * pays. A missed one costs the flake, which is the cost this scan exists to
 * prevent.
 */
const SPAWN_COMMANDS: ReadonlySet<string> = new Set([
  "git",
  "node",
  "npm",
  "npx",
  "pnpm",
  "pnpx",
  "tsx",
  "yarn",
]);

/**
 * The engine entries that start a process of their own, as names the
 * propagation carries alongside the two node spellings. `renderPrompt`
 * (`src/Prompt.ts`) runs every inline-exec span in the template it renders
 * through a fresh `sh`, so a case whose subject is a shipped template's spans
 * pays one process startup per span — several per case, and a whole suite of
 * them per file.
 *
 * `sh` is no command name a case spells, so `SPAWN_COMMANDS` cannot reach
 * this; and the propagation follows a helper import under `tests/` and no
 * other, so the spawn inside the engine module is invisible from a lane file.
 * The entry the spans go through is the name the scan can see, declared here
 * for the same reason `SPAWN_COMMANDS` is: no surface enumerates it. Reading
 * `src/` the way a helper is read is a wider scan than this one — it would
 * have to know node's own spawn surface, which is the vocabulary these lists
 * stand in for.
 *
 * Over-approximating on the propagation's standing trade — a render over a
 * template with no spans starts nothing and still costs its case one declared
 * ceiling, while a missed one costs the flake this scan exists to prevent
 * (a span-rendering case timed out on vitest's 5s default under the
 * afterMerge gate's full-suite contention, reverting an innocent entry).
 */
const SHELL_ENTRIES: readonly string[] = ["renderPrompt"];

/** Every spelling of a process startup, as the propagation's seed. */
const PROCESS_STARTS: readonly string[] = [
  EXEC_PATH,
  SPAWN_COMMAND,
  ...SHELL_ENTRIES,
];

/**
 * The wall-clock timers, as the second propagation's seed. A case that starts
 * a process and then awaits one of these is sleeping a guess at how long the
 * startup takes — calibrated on a host running one file, and short under the
 * contention both lanes run their files with (spec/worktrees.md, "The default
 * test lane must stay fast": a load-sensitive timing assertion belongs in
 * neither lane until it is event-based).
 *
 * Deliberately absent, and the absences are the vocabulary's edges:
 *
 * - **Fake-timer advancement** (`vi.advanceTimersByTimeAsync`). Virtual time
 *   costs no wall clock and is load-insensitive by construction — it is what
 *   a timing claim is rewritten into, not the defect.
 * - **A helper module's internals.** The timer propagation is seeded per lane
 *   file from this list alone and follows no import — unlike the spawn seed,
 *   which reads a helper's reach — so `waitFor` (tests/helpers/waitFor.ts)
 *   reads as what it is — an event-based wait that happens to be built on
 *   `setTimeout` — rather than as the sleep it replaced. The bound that buys
 *   that: a sleep hidden behind a new helper module is invisible here, and
 *   the call site is where this scan looks.
 */
const TIMERS: readonly string[] = ["setTimeout", "setInterval"];

/**
 * One registrar — a case or a hook — as a failure message cites it: where it
 * sits, what kind it is, and the title a reader greps the lane for.
 *
 * The base both of this module's scans report sites on, because both judge
 * the same unit from different angles: the spawn verdicts take the registrars
 * that start a process, and the ceiling relation takes the ones that wait.
 */
export interface Registrar extends ScanSite {
  /** The case's title, or a `<module>:<line>` stand-in for a hook. */
  readonly title: string;
  readonly kind: "case" | "hook";
}

export interface SpawnSite extends Registrar {
  /**
   * The name this site awaits that reaches a wall-clock timer — the local
   * wrapper's name where there is one, `setTimeout` where the sleep is
   * inline — with the declaration that armed it, or `null` when it awaits
   * none.
   */
  readonly awaitedTimer: Reaching | null;
  /**
   * The name this site references that reaches a process startup, with the
   * declaration that armed it — or `null` when the site starts none.
   *
   * Both the selector and a reported fact: the spawn verdicts take the sites
   * where it is set, and the ceiling verdict renders it beside a registrar's
   * own number where that registrar spawns. A chain of them was a boolean
   * here while the name behind it stayed in the scan's memory, so every
   * reader of a flagged collision re-derived which declaration armed the
   * file (`.claude/rules/engineering.md`, *A fact the engine holds is
   * reported, never rediscovered*).
   */
  readonly spawnedVia: Reaching | null;
  /**
   * The ceiling this registrar carries of its own, as the source spells it —
   * or `null` when it carries none, and when the one it carries *names* a
   * harness budget.
   *
   * Those two are one answer because they are one outcome: a site that names
   * the budget and a site that inherits it from the file-scope declaration
   * both run under the lane's single number. Every other ceiling is the other
   * outcome whichever side of that declaration it sits on, and whatever the
   * site spells it as — vitest resolves the registrar's own argument last, so
   * a per-case number silently overrides the file's budget in either
   * direction, a constant declared beside the case holds a number as surely
   * as the literal inside it, and 250 of them across eight files is the
   * lane's one number restated per case.
   */
  readonly ownCeiling: string | null;
}

/**
 * The script that runs each lane, per `spec/worktrees.md`: the afterMerge gate
 * invokes the default lane as `pnpm test`, and the integration lane runs at
 * the host via `pnpm test:integration`. The binding from a lane's name to its
 * script is the one copy here; the mode each selects is read off the script
 * itself.
 */
const LANE_SCRIPTS = {
  default: "test",
  integration: "test:integration",
} as const;

/** The lanes this repo's suite is split into. */
export type Lane = keyof typeof LANE_SCRIPTS;

/** Both of them, in a form a scan can iterate. */
export const LANES: readonly Lane[] = Object.keys(LANE_SCRIPTS) as Lane[];

/**
 * The mode vitest runs in when a run passes no `--mode` — which is how the
 * afterMerge gate invokes it. No surface declares this; it is vitest's own
 * default, declared here rather than left looking derived.
 */
const VITEST_DEFAULT_MODE = "test";

/** `--mode <name>` as a package script spells it. */
const MODE_FLAG = /(?:^|\s)--mode[\s=]+(\S+)/;

/**
 * The vitest mode a lane's script selects, off `package.json` rather than
 * spelled here: the scan then judges the lane the script actually runs, so a
 * renamed mode reds instead of quietly scanning the other lane
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
export function laneMode(lane: Lane): string {
  const name = LANE_SCRIPTS[lane];
  const { scripts = {} } = JSON.parse(
    readFileSync(join(REPO_ROOT, "package.json"), "utf8"),
  ) as { scripts?: Record<string, string> };
  const script = scripts[name];
  if (typeof script !== "string")
    throw new Error(
      `package.json declares no \`${name}\` script; the spawn scan reads the ` +
        `${lane} lane's vitest mode from it`,
    );
  if (!/(?:^|\s)vitest(?:\s|$)/.test(script))
    throw new Error(
      `package.json's \`${name}\` script does not run vitest ('${script}'); ` +
        `the spawn scan would read a mode no lane is selected by`,
    );
  return MODE_FLAG.exec(script)?.[1] ?? VITEST_DEFAULT_MODE;
}

/** One lane's file selection, as `vitest.config.ts` hands it over. */
export interface LaneGlobs {
  /** Which lane asked, so a refusal below names it. */
  readonly lane: Lane;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
}

/**
 * That selection reduced to the shared directory walk. The reducer always
 * produces the exclusions — empty where the lane declares none — so the rule
 * states them where the walk leaves them optional, and the lane pin reads the
 * list the lane itself declared rather than a default.
 */
export interface LaneRule extends FileWalk {
  readonly excluded: readonly string[];
}

// `<root>/**/*<suffix>` — the include shape the walk implements.
const INCLUDE_SHAPE = /^([^*?{}[\]]+)\/\*\*\/\*([^*?{}[\]/]+)$/;

// `**/*<suffix>` — the lane-authored exclude shape it implements.
const EXCLUDE_SHAPE = /^\*\*\/\*([^*?{}[\]/]+)$/;

/**
 * A lane's globs, off `vitest.config.ts` itself: the config function is called
 * with the mode that lane's own script selects, so what comes back is the
 * selection the lane actually runs rather than a reading of its source.
 */
export async function declaredLaneGlobs(lane: Lane): Promise<LaneGlobs> {
  const mode = laneMode(lane);
  const exported: unknown = (
    (await import("../../vitest.config.ts")) as { default?: unknown }
  ).default;
  if (typeof exported !== "function")
    throw new Error(
      `vitest.config.ts exports no config function; the ${lane} lane's ` +
        "file selection cannot be read",
    );
  const config = (await (
    exported as (env: { command: "serve"; mode: string }) => unknown
  )({ command: "serve", mode })) as {
    test?: { include?: unknown; exclude?: unknown };
  };
  return {
    lane,
    include: stringList(config.test?.include, "include", lane, mode),
    exclude: stringList(config.test?.exclude, "exclude", lane, mode),
  };
}

function stringList(
  value: unknown,
  field: string,
  lane: Lane,
  mode: string,
): string[] {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string"))
    throw new Error(
      `vitest.config.ts declares no string \`test.${field}\` for mode ` +
        `'${mode}'; the spawn scan reads the ${lane} lane from it`,
    );
  return value as string[];
}

/**
 * The declared globs reduced to the rule the walk runs — refusing on any glob
 * it cannot implement, rather than reading a narrower set than the lane runs
 * and reporting the shortfall as a clean lane (`.claude/rules/engineering.md`,
 * *Loud or nothing*).
 *
 * The runner's own default excludes drop out by identity against
 * `configDefaults.exclude`, read from vitest rather than listed here: they
 * prune directories no suite lives in, and what survives the subtraction is
 * the lane's own vocabulary, which reduces or refuses.
 */
export function reduceLaneGlobs(globs: LaneGlobs): LaneRule {
  if (globs.include.length !== 1)
    throw new Error(
      `vitest.config.ts declares ${globs.include.length} include globs for ` +
        `the ${globs.lane} lane; the spawn scan walks one root`,
    );
  const [include = ""] = globs.include;
  const shape = INCLUDE_SHAPE.exec(include);
  if (!shape)
    throw new Error(
      `${globs.lane}-lane include glob '${include}' is not ` +
        `'<root>/**/*<suffix>'; the spawn scan walks a root for a suffix and ` +
        `would read a narrower set than the lane runs`,
    );
  const [, root = "", suffix = ""] = shape;
  const runnerDefaults = new Set<string>(configDefaults.exclude);
  const excluded = globs.exclude
    .filter((glob) => !runnerDefaults.has(glob))
    .map((glob) => {
      const dropped = EXCLUDE_SHAPE.exec(glob)?.[1];
      if (dropped === undefined)
        throw new Error(
          `${globs.lane}-lane exclude glob '${glob}' is not '**/*<suffix>'; ` +
            `the spawn scan drops files by suffix and would judge sites the ` +
            `lane never runs`,
        );
      return dropped;
    });
  return { root: join(REPO_ROOT, ...root.split("/")), suffix, excluded };
}

/** The rule one of this repo's lanes reduces to. */
export async function laneRule(lane: Lane): Promise<LaneRule> {
  return reduceLaneGlobs(await declaredLaneGlobs(lane));
}

/** The identifier at the head of a callee — `it` for `it.each(table)(…)`. */
function calleeRoot(expr: ts.Expression): string | null {
  let node: ts.Node = expr;
  while (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node))
    node = node.expression;
  return ts.isIdentifier(node) ? node.text : null;
}

/** Every name referenced under `node`, with both node spellings folded in. */
function referenced(node: ts.Node): Set<string> {
  const names = new Set<string>();
  const walk = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) names.add(n.text);
    if (
      ts.isPropertyAccessExpression(n) &&
      n.name.text === "execPath" &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === "process"
    )
      names.add(EXEC_PATH);
    if (ts.isStringLiteralLike(n) && SPAWN_COMMANDS.has(n.text))
      names.add(SPAWN_COMMAND);
    ts.forEachChild(n, walk);
  };
  walk(node);
  return names;
}

/**
 * Every name referenced under an `await` in `node` — the names this site's
 * body *waits on*, as opposed to the ones it merely mentions.
 *
 * The distinction is the whole point for timers: a case that arms a kill
 * timer beside a spawn and clears it is not sleeping, while a case that
 * awaits one is. Identifiers only — a timer named inside a string literal is
 * chain source the case writes out, not a call site.
 *
 * Over-approximating within the await, on the same trade the propagation
 * takes: a timer racing an event inside one awaited expression reads as a
 * sleep here, because it is one on the branch where the event loses.
 */
function awaitedNames(node: ts.Node): Set<string> {
  const names = new Set<string>();
  const collect = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) names.add(n.text);
    ts.forEachChild(n, collect);
  };
  const walk = (n: ts.Node): void => {
    if (ts.isAwaitExpression(n)) collect(n.expression);
    else ts.forEachChild(n, walk);
  };
  walk(node);
  return names;
}

/**
 * Every named *function* in the file, at any depth — a suite's spawn wrapper
 * is as often declared inside its `describe` as beside it.
 *
 * Keyed by name, valued by **every** declaration of that name rather than the
 * last one walked: a file that declares `boot` in one `describe` and an
 * unrelated `boot` in a sibling is ordinary, and keeping one node per name
 * would let the innocent declaration decide reach for the whole file — an
 * under-approximation, which is the one direction this scan must not take
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * Functions only: a `const gate = tscGate({ cmd: process.execPath })` is a
 * value one case built, not a wrapper its siblings call, and treating it as
 * one would hand a budget to every unrelated case that reuses the name.
 */
function namedFunctions(src: ts.SourceFile): Map<string, NamedFunction[]> {
  const fns = new Map<string, NamedFunction[]>();
  const declare = (name: string, at: ts.Node, body: ts.Node): void => {
    const decl: NamedFunction = {
      body,
      line: src.getLineAndCharacterOfPosition(at.getStart()).line + 1,
    };
    const held = fns.get(name);
    if (held) held.push(decl);
    else fns.set(name, [decl]);
  };
  const walk = (n: ts.Node): void => {
    if (ts.isFunctionDeclaration(n) && n.name) declare(n.name.text, n, n);
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      (ts.isArrowFunction(n.initializer) ||
        ts.isFunctionExpression(n.initializer))
    )
      // The line is the declaration's, not the arrow function's under it: a
      // finding cites where a reader finds the name, and the body is what
      // decides whether that declaration reaches.
      declare(n.name.text, n, n.initializer);
    ts.forEachChild(n, walk);
  };
  walk(src);
  return fns;
}

/**
 * One declaration of a function name: the body whose references decide
 * whether this declaration reaches, and the line a finding cites it at.
 */
interface NamedFunction {
  readonly body: ts.Node;
  readonly line: number;
}

/**
 * The names `src` imports, by the line of the import that brought each in.
 *
 * Read for the seed alone, never for the propagation: an import statement is
 * one node holding several names, so letting it reach would arm every binding
 * beside a reaching one — the whole module's named imports, off one spawning
 * export. What it answers is narrower and decidable: where a name that is
 * *already* a startup — a helper's spawning export, `renderPrompt` — entered
 * this module, which is the declaration of that name the scan read.
 */
function importedBindings(src: ts.SourceFile): Map<string, number> {
  const out = new Map<string, number>();
  for (const st of src.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;
    const line = src.getLineAndCharacterOfPosition(st.getStart()).line + 1;
    const take = (name: string): void => {
      if (!out.has(name)) out.set(name, line);
    };
    if (st.importClause.name) take(st.importClause.name.text);
    const bindings = st.importClause.namedBindings;
    if (bindings && ts.isNamedImports(bindings))
      for (const el of bindings.elements) take(el.name.text);
  }
  return out;
}

/**
 * The names in `src` that reach `seed` — a node spawn, or a wall-clock
 * timer: the seed itself, plus every function whose body reaches it, to a
 * fixed point. Over-approximating by design — a name that merely looks like
 * a spawn wrapper costs one declared budget, while a missed one costs the
 * flake.
 *
 * A name reaches when **any** of its declarations does, on that same trade:
 * the scan has no scopes, so a name shared by a wrapper and an unrelated
 * helper is judged by the wrapper, and the helper's callers pay a ceiling
 * they never needed.
 *
 * Valued by **the declaration that armed the name** — the line of the first
 * of its declarations found to reach, or `null` where the name is a startup's
 * own spelling that no declaration in this module introduces
 * (`process.execPath`, a command string). Each declaration is read on its own
 * rather than as the union of them all, so the reported line is the one that
 * reaches; the *reach* is unchanged either way, which is what keeps this a
 * report of the over-approximation rather than a scope resolution pretending
 * to narrow it. A reader of a collision then reads which `boot` armed the
 * file instead of re-deriving it
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 */
function reachingNames(
  src: ts.SourceFile,
  seed: readonly string[],
): Map<string, number | null> {
  const fns = namedFunctions(src);
  const bindings = importedBindings(src);
  const reaching = new Map<string, number | null>();
  for (const name of seed)
    if (!reaching.has(name)) reaching.set(name, bindings.get(name) ?? null);
  for (;;) {
    let grew = false;
    for (const [name, decls] of fns) {
      if (reaching.has(name)) continue;
      const armed = decls.find((decl) => {
        const refs = referenced(decl.body);
        return [...reaching.keys()].some((n) => refs.has(n));
      });
      if (armed) {
        reaching.set(name, armed.line);
        grew = true;
      }
    }
    if (!grew) break;
  }
  return reaching;
}

/**
 * A name that reaches a process startup or a wall-clock timer, as a finding
 * names it: the name, and the line of the declaration that armed it — `null`
 * for a startup spelled in the body itself.
 *
 * `armedAt` rather than a second `declaredAt`: this module's other
 * declaration is the file-scope budget one ({@link SpawnFile}), and one
 * spelling for both would read as the same fact at two altitudes.
 */
export interface Reaching {
  readonly name: string;
  readonly armedAt: number | null;
}

/**
 * The first name of `reaching` that `names` holds, with its arming
 * declaration — or `null` when it holds none.
 *
 * First, in the reach's own order: the seed comes before everything the
 * propagation grew from it, so a body that spells a startup directly is
 * reported at that spelling and one that only calls a local wrapper is
 * reported at the wrapper, which is the name a reader of the site sees.
 */
function reachingIn(
  reaching: ReadonlyMap<string, number | null>,
  names: ReadonlySet<string>,
): Reaching | null {
  for (const [name, armedAt] of reaching)
    if (names.has(name)) return { name, armedAt };
  return null;
}

/**
 * A reaching name as a finding spells it, against the site that reaches it:
 * the module comes from the site, because every declaration this scan reports
 * is one the scanned module itself holds — a local function, or the import
 * that brought a helper's spawning export in
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 */
export function formatReaching(site: ScanSite, via: Reaching): string {
  return via.armedAt === null
    ? `\`${via.name}\` spelled in the body`
    : `\`${via.name}\` declared at ${site.module}:${via.armedAt}`;
}

/** The names a module exports. */
function exportedNames(src: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const st of src.statements) {
    const exported = ts.canHaveModifiers(st)
      ? ts
          .getModifiers(st)
          ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      : false;
    if (!exported) continue;
    if (ts.isFunctionDeclaration(st) && st.name) names.add(st.name.text);
    if (ts.isVariableStatement(st))
      for (const decl of st.declarationList.declarations)
        if (ts.isIdentifier(decl.name)) names.add(decl.name.text);
  }
  return names;
}

/** One walk of `tests/`: the modules a scan reads do not move under it. */
let helperIndex: Map<string, string> | null = null;

/**
 * Every helper module the suites import, keyed by the file name they spell it
 * as. Off disk rather than from a list, so a helper written tomorrow is in
 * scope without a second edit here.
 *
 * Keyed by name rather than by resolved path because the importer's own
 * directory does not always resolve the specifier: a fixture written under
 * `SpawnScanRequest.dir` spells `../helpers/subprocess.ts` the way a lane file
 * does while sitting nowhere near the tree that specifier points into. The
 * name is what both spellings agree on.
 *
 * Two helpers sharing a name would make that key ambiguous, so the scan
 * refuses instead of picking one: the quiet outcome is a lane file seeded from
 * the wrong module's exports, which under-approximates
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
function helperModules(): Map<string, string> {
  if (helperIndex) return helperIndex;
  const index = new Map<string, string>();
  for (const path of filesUnder({ root: TESTS_DIR, suffix: ".ts" })) {
    const name = basename(path);
    const held = index.get(name);
    if (held)
      throw new Error(
        `two modules under tests/ are named '${name}' (${relPath(REPO_ROOT, held)}, ` +
          `${relPath(REPO_ROOT, path)}); the spawn scan keys a helper import by ` +
          `its file name and would seed a suite from the wrong module's exports`,
      );
    index.set(name, path);
  }
  helperIndex = index;
  return index;
}

/**
 * The names `src` imports from each helper module, keyed by that module's file
 * name. A relative specifier only — a package import names no file of this
 * tree — and only the named bindings, which is every spelling a suite reaches
 * a helper's export through.
 */
function helperImports(src: ts.SourceFile): Map<string, Set<string>> {
  const helpers = helperModules();
  const out = new Map<string, Set<string>>();
  for (const st of src.statements) {
    if (!ts.isImportDeclaration(st)) continue;
    if (!ts.isStringLiteralLike(st.moduleSpecifier)) continue;
    const specifier = st.moduleSpecifier.text;
    if (!specifier.startsWith(".")) continue;
    const name = specifier.slice(specifier.lastIndexOf("/") + 1);
    if (!helpers.has(name)) continue;
    const bindings = st.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const names = out.get(name) ?? new Set<string>();
    for (const el of bindings.elements) names.add(el.name.text);
    out.set(name, names);
  }
  return out;
}

/**
 * One answer per seed and helper, for the same reason {@link helperIndex} is
 * kept. Keyed by both halves because the seed decides the answer: the same
 * module's exports that reach a process startup and the ones that reach the
 * lane's wait are different sets.
 */
const helperReachCache = new Map<string, readonly string[]>();

/**
 * The exports of one helper module that reach `seed` — its own spellings of
 * the seed, plus every reaching export it imports from a helper of its own,
 * to whatever depth the helpers are layered.
 *
 * The depth is the point. A lane file that starts no process of its own and
 * calls `makeFixture` (`tests/helpers/dispatcherFixture.ts`, which seeds a temp
 * repository through `exec("git", …)`) pays every one of those startups, and
 * while the seed stopped at the one wrapper module, that file read as spawning
 * nothing and kept vitest's 5s default. The lane's wait is read the same way
 * for the same reason: a wait behind a helper is a ceiling the relation below
 * would otherwise never see.
 *
 * A cycle between helpers is a refusal rather than a truncated answer, on the
 * scan's standing direction: the truncation would be an under-approximation,
 * which is the one this scan must not take (`.claude/rules/engineering.md`,
 * *Loud or nothing*). `visiting` is the chain a refusal names, and a caller
 * starting a fresh read omits it.
 */
function helperExportsReaching(
  name: string,
  seed: readonly string[],
  visiting: readonly string[],
): readonly string[] {
  const key = `${seed.join("\u0000")}\n${name}`;
  const memo = helperReachCache.get(key);
  if (memo) return memo;
  if (visiting.includes(name))
    throw new Error(
      `helper import cycle ${[...visiting, name].join(" -> ")}; the scan ` +
        `reads a helper's reach once and would under-approximate it`,
    );
  const path = helperModules().get(name);
  if (!path)
    throw new Error(
      `tests/ holds no module named '${name}'; the scan reads its reaching ` +
        `exports`,
    );
  const src = parseScopeless(path);
  const exported = exportedNames(src);
  const reaching = reachingNames(src, [
    ...seed,
    ...importedNamesReaching(src, seed, [...visiting, name]),
  ]);
  const names = [...reaching.keys()].filter((n) => exported.has(n));
  helperReachCache.set(key, names);
  return names;
}

/**
 * The exports of one helper module that start a process, which is the seed
 * every spawn verdict runs from.
 */
export function helperSpawnExports(
  name: string,
  visiting: readonly string[] = [],
): readonly string[] {
  return helperExportsReaching(name, PROCESS_STARTS, visiting);
}

/**
 * The names `src` imports that reach `seed` — every helper export it takes
 * that reaches one, which is the seed its own propagation runs from.
 */
function importedNamesReaching(
  src: ts.SourceFile,
  seed: readonly string[],
  visiting: readonly string[],
): string[] {
  const out: string[] = [];
  for (const [name, imported] of helperImports(src))
    for (const exp of helperExportsReaching(name, seed, visiting))
      if (imported.has(exp)) out.push(exp);
  return out;
}

/**
 * The spawn wrappers: every export of the module holding them that reaches a
 * process startup, by the same propagation the suites are scanned with.
 */
export function harnessSpawnExports(): string[] {
  return [...helperSpawnExports(SPAWN_WRAPPERS_NAME)];
}

/**
 * That same module's exported numeric constants, by name — the budgets a
 * site is allowed to name, and the only place the lane's number lives.
 */
export function harnessBudgets(): Map<string, number> {
  return exportedNumbers(SPAWN_WRAPPERS);
}

/**
 * One module's exported numeric constants, by name. Both numbers this module
 * reasons about — the lane's per-case budget and the wait's own ceiling —
 * live as one of these in the module that owns them, so each is read off that
 * module rather than spelled a second time here
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 */
function exportedNumbers(path: string): Map<string, number> {
  const out = new Map<string, number>();
  const src = parseScopeless(path);
  const exported = exportedNames(src);
  const walk = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      exported.has(n.name.text) &&
      n.initializer &&
      ts.isNumericLiteral(n.initializer)
    )
      out.set(n.name.text, Number(n.initializer.text.replace(/_/g, "")));
    ts.forEachChild(n, walk);
  };
  walk(src);
  return out;
}

/**
 * One registrar call as both scans read it: the {@link Registrar} a finding
 * cites, plus the two pieces of the call each scan goes on to judge.
 *
 * One walk with two callers rather than a copy per scan: the shapes vitest
 * registers a case through — `it`, `test`, `it.each(table)(…)`, a hook — are
 * one vocabulary, and a second spelling of it is a scan that silently stops
 * reading whichever shape the other one learned
 * (`.claude/rules/engineering.md`, *A module is one job*).
 */
interface RegistrarCall extends Registrar {
  /** The call itself, which is where a timeout of its own sits. */
  readonly call: ts.CallExpression;
  /**
   * Everything but the title: a case's body, a hook's body, and a bare
   * function identifier standing in for either.
   */
  readonly body: readonly ts.Expression[];
}

/** Every case and hook `src` registers, in source order. */
function registrarsIn(src: ts.SourceFile, module: string): RegistrarCall[] {
  const out: RegistrarCall[] = [];
  const visit = (node: ts.Node): void => {
    // The registrar call is the outer one: `it.each(table)(title, fn)` is a
    // call whose callee is itself a call, and only the outer half carries a
    // body and a timeout.
    if (
      ts.isCallExpression(node) &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node)
    ) {
      const root = calleeRoot(node.expression);
      const kind =
        root && CASE.test(root)
          ? ("case" as const)
          : root && HOOK.test(root)
            ? ("hook" as const)
            : null;
      if (kind) {
        const line =
          src.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const first = node.arguments[0];
        out.push({
          module,
          line,
          title:
            first && ts.isStringLiteralLike(first)
              ? first.text
              : `${root} at ${module}:${line}`,
          kind,
          call: node,
          body: node.arguments.filter((a) => !ts.isStringLiteralLike(a)),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return out;
}

/**
 * Which of the harness budgets a file may name, priced — the ones it actually
 * imports from the module that holds them.
 *
 * The budget's names are the wrapper module's alone: it is where the lane's
 * one number lives, so a same-named constant taken from elsewhere is not the
 * budget a file may name.
 */
function budgetsNamedIn(
  imports: ReadonlyMap<string, Set<string>>,
  budgets: ReadonlyMap<string, number>,
): Map<string, number> {
  const taken = imports.get(SPAWN_WRAPPERS_NAME);
  return new Map(
    [...budgets].filter(([name]) => taken?.has(name) === true),
  );
}

/** The options-object key a registrar spells its own timeout under. */
const SITE_TIMEOUT_KEY = "timeout";

/**
 * The ceiling a registrar call carries of its own, or `null`. Read
 * position-agnostically — a case carries `(title, fn, timeout)`, a hook
 * carries `(fn, timeout)`, and both spell it as an options-object `timeout`
 * too — so the scan never encodes vitest's argument order.
 *
 * A **numeric literal** is the ceiling, in the text the source spells (`20_000`
 * separators and all), because that is the number restated per case. An
 * identifier naming a harness budget is not: it is the lane's one number, named
 * where it lives.
 *
 * Every other spelling is a ceiling wherever the argument carrying it
 * **cannot be the body** — under the `timeout` key, whose name spells the
 * argument's meaning, and in any positional slot past the one the body took.
 * The body is one argument, so the slot after it is the timeout's whatever
 * the source spells there, and a ceiling named by a local constant is the
 * same defect as the literal it stands for. Only the body's *own* slot reads
 * a bare identifier as the body — `it("…", runsTheCase)` — because guessing
 * the other way there would report every case that passes its body by name
 * as carrying a ceiling.
 */
function ownCeiling(
  call: ts.CallExpression,
  budgets: ReadonlyMap<string, number>,
): string | null {
  const own = ownTimeout(call, budgets);
  return own === null || own.kind === "budget" ? null : own.text;
}

/**
 * The same read, undivided: which of the three things a registrar's own
 * timeout argument is, rather than the one bit {@link ownCeiling} folds them
 * to. The budget arm carries its number, because the map that prices it is in
 * hand here and nowhere downstream
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 *
 * A **literal** is a ceiling the ceiling relation can read; a **budget** is
 * the lane's one number named where it lives; any other spelling in a slot
 * that cannot be the body is a ceiling the registrar verdict reports and the
 * relation refuses on, because no number this scan holds prices it.
 */
type OwnTimeout =
  | { readonly kind: "literal"; readonly text: string; readonly ms: number }
  | { readonly kind: "budget"; readonly name: string; readonly ms: number }
  | { readonly kind: "other"; readonly text: string }
  | null;

function ownTimeout(
  call: ts.CallExpression,
  budgets: ReadonlyMap<string, number>,
): OwnTimeout {
  const literal = (node: ts.NumericLiteral): OwnTimeout => ({
    kind: "literal",
    text: node.getText(),
    ms: Number(node.text.replace(/_/g, "")),
  });
  /** One ceiling the scan did not read as a number, priced if it can be. */
  const spelled = (node: ts.Expression): OwnTimeout => {
    if (ts.isNumericLiteral(node)) return literal(node);
    const named = ts.isIdentifier(node) ? budgets.get(node.text) : undefined;
    return named === undefined
      ? { kind: "other", text: node.getText() }
      : { kind: "budget", name: node.getText(), ms: named };
  };
  const body = bodySlot(call.arguments);
  for (const [index, arg] of call.arguments.entries()) {
    if (ts.isNumericLiteral(arg)) return literal(arg);
    if (ts.isObjectLiteralExpression(arg)) {
      const key = arg.properties.find(
        (prop) =>
          ts.isPropertyAssignment(prop) &&
          prop.name.getText() === SITE_TIMEOUT_KEY,
      );
      if (key && ts.isPropertyAssignment(key)) return spelled(key.initializer);
      continue;
    }
    if (body !== null && index > body) return spelled(arg);
  }
  return null;
}

/**
 * Which argument the registrar's body sits in, or `null` where the call
 * carries none — the slot the positional read is relative to.
 *
 * A **written-out function** is the body wherever it sits, which is the only
 * reading that survives a title passed by name: `it(title, async () => …)`
 * spells its body second with a bare identifier first, and a slot counted
 * from the left would take the title for the body and the body for a ceiling.
 * With no function written out the body is passed by name too, and the first
 * argument that could be a name for one — not a title, not a number, not an
 * options object — is the slot it took.
 */
function bodySlot(args: readonly ts.Expression[]): number | null {
  const written = args.findIndex(
    (arg) => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg),
  );
  if (written !== -1) return written;
  const named = args.findIndex(
    (arg) =>
      !ts.isStringLiteralLike(arg) &&
      !ts.isTemplateExpression(arg) &&
      !ts.isNumericLiteral(arg) &&
      !ts.isObjectLiteralExpression(arg),
  );
  return named === -1 ? null : named;
}

/**
 * The two arms a file-scope declaration carries, and the registrars each one
 * reaches. Vitest resolves a case's ceiling from `testTimeout` and a hook's
 * from `hookTimeout`, and a spawning file needs both: the windows-lane red
 * this scan's widening came from was a git case crossing the case default and
 * its teardown then failing EBUSY on the fixture repository the timed-out
 * case still held — one slow spawn reddening two sites, only one of which a
 * case arm would have covered.
 */
const BUDGET_ARMS = ["testTimeout", "hookTimeout"] as const;

/** One of them. */
export type BudgetArm = (typeof BUDGET_ARMS)[number];

/** The call a file declares its budget through, as the file spells it. */
const CONFIG_OBJECT = "vi";
const CONFIG_CALL = "setConfig";

/**
 * The file-scope budget declaration: the harness constant each arm of a
 * top-level `vi.setConfig({ testTimeout, hookTimeout })` names, with the line
 * the call sits on.
 *
 * Top-level, because that is the whole claim. Vitest resolves a site's
 * timeout when the registrar *runs*, so a declaration below a file's hooks
 * never reaches them and one nested inside a `describe` reaches only what
 * that block registers after it — a per-site declaration wearing a
 * file-scope spelling. The line is reported so the caller can refuse a
 * declaration the file's own sites sit above.
 *
 * As at a registrar, a numeric literal is not a declaration: it is the lane's
 * number restated per file, which is the defect one file up.
 *
 * The first top-level call is the declaration. A file spelling its budget
 * across two calls reads as declaring whatever the first one carries and reds
 * on the rest, which is this scan's standing direction — a file over-reported
 * costs one edit, a file missed costs the flake.
 */
function declaredFileBudget(
  src: ts.SourceFile,
  budgets: ReadonlyMap<string, number>,
): {
  readonly arms: Record<BudgetArm, string | null>;
  readonly line: number;
} | null {
  for (const st of src.statements) {
    if (!ts.isExpressionStatement(st)) continue;
    const call = st.expression;
    if (!ts.isCallExpression(call)) continue;
    const callee = call.expression;
    if (
      !ts.isPropertyAccessExpression(callee) ||
      callee.name.text !== CONFIG_CALL ||
      !ts.isIdentifier(callee.expression) ||
      callee.expression.text !== CONFIG_OBJECT
    )
      continue;
    const arms: Record<BudgetArm, string | null> = {
      testTimeout: null,
      hookTimeout: null,
    };
    for (const arg of call.arguments) {
      if (!ts.isObjectLiteralExpression(arg)) continue;
      for (const prop of arg.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const arm = BUDGET_ARMS.find((name) => prop.name.getText() === name);
        if (!arm) continue;
        const named =
          ts.isIdentifier(prop.initializer) && budgets.has(prop.initializer.text);
        arms[arm] = named ? prop.initializer.getText() : null;
      }
    }
    return {
      arms,
      line: src.getLineAndCharacterOfPosition(call.getStart()).line + 1,
    };
  }
  return null;
}

/**
 * One lane file that starts a process, which is the unit the budget verdict
 * is read over: the ceiling is declared once for a file, so a file that
 * spawns anywhere is a file that declares, whatever its individual cases say.
 */
export interface SpawnFile extends ScanSite {
  /** The line of this file's first spawning site — what a finding cites. */
  readonly line: number;
  /**
   * Every spawning case and hook in it, in source order — non-empty by type,
   * because a file enters this set by holding one. So a finding reads the
   * first site's reaching name and arming declaration off `sites[0]` rather
   * than off a second copy kept here (`.claude/rules/engineering.md`,
   * *Derived state is computed, never restated beside its source*), and with
   * no arm for a spawning file that holds no spawning site.
   */
  readonly sites: readonly [SpawningSite, ...SpawningSite[]];
  /**
   * The harness constant each arm of the file-scope declaration names, or
   * `null` where the arm is absent, restates a number, or the declaration
   * itself is missing.
   */
  readonly arms: Record<BudgetArm, string | null>;
  /**
   * The line the file-scope declaration sits on, or `null` when the file
   * carries none. A declaration below the file's first spawning site leaves
   * that site on the runner's default, so the line is part of the verdict
   * rather than a decoration on it.
   */
  readonly declaredAt: number | null;
}

/**
 * Why a spawning file fails the budget verdict, in the words its report
 * carries — or `null` when it declares the budget the lane's way.
 */
export function budgetDefect(file: SpawnFile): string | null {
  if (file.declaredAt === null)
    return `declares no file-scope \`${CONFIG_OBJECT}.${CONFIG_CALL}\` budget`;
  const missing = BUDGET_ARMS.filter((arm) => file.arms[arm] === null);
  if (missing.length > 0)
    return `names no harness budget for ${missing.join(", ")}`;
  if (file.declaredAt > file.line)
    return `declares the budget at line ${file.declaredAt}, below the spawning site at line ${file.line}`;
  return null;
}

/** Which lane's files the scan walks, and which subtree of them. */
export interface SpawnScanRequest {
  readonly lane: Lane;
  /**
   * The subtree descended, the lane's own root by default. A parameter for
   * one reason: the scan's own test drives it over a fixture whose cases are
   * written to be caught, so a green verdict here is proven to be a detector
   * firing rather than an empty set (`.claude/rules/engineering.md`, *A green
   * verdict is proven non-vacuous*). The lane's suffixes apply either way.
   */
  readonly dir?: string;
}

/**
 * Three judged sets, so three scans rather than extra finding lists
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*:
 * a vacuity pin reads the `scanned` of whichever verdict it guards).
 *
 * `sites` judges every case and hook of the lane that starts a process, for
 * the wall-clock timer some await between the spawn and the assertion.
 * `files` judges the lane files those sites sit in, for the budget — which is
 * declared once per file, so the file is the unit a missing declaration is
 * reported at. `registrars` judges every case and hook a *declaring* file
 * holds, spawning or not, for the ceiling some carry of their own.
 *
 * The last set is wider than the first on purpose. A file-scope `vi.setConfig`
 * reaches every registrar the file holds, and vitest resolves a registrar's
 * own timeout argument last, so a number on a case that spawns nothing
 * overrides the declaration exactly as one on a case that spawns does — and
 * the file verdict cannot see either, because a file naming the budget
 * correctly is green there however many of its registrars then restate it.
 * Declaring is the opt-in: a file that never declared a budget is under no
 * rule here, and the number it restates is its own business.
 */
export interface SpawnScan {
  readonly sites: Scan<SpawningSite, SleepingSite>;
  readonly files: Scan<SpawnFile>;
  readonly registrars: Scan<SpawnSite>;
}

/**
 * A site the spawn verdicts selected, which is every site they report: the
 * startup's reaching name is what selected it, so it is non-null here and no
 * reader of a spawn verdict carries an arm for a site that starts nothing.
 */
export interface SpawningSite extends SpawnSite {
  readonly spawnedVia: Reaching;
}

/**
 * A spawning site that awaits a wall-clock timer, which is the sync-point
 * verdict's finding: the timer is what the finding is *about*, so it is
 * non-null here too and the renderer carries no arm for a sleep that is not
 * one ({@link Scan} takes the finding type for exactly this).
 */
export interface SleepingSite extends SpawningSite {
  readonly awaitedTimer: Reaching;
}

/**
 * One registrar as a failure message cites it — the location, what kind of
 * registrar it is, and the title a reader greps the lane for.
 *
 * The base of this scan's three renderings rather than three spellings at
 * three assertions: a verdict passes its findings through the formatter and
 * `renderFindings` (`tests/helpers/repoProgram.ts`) names every one of them
 * on the failure's first line, which is all a reverted tick carries
 * (`.claude/rules/platform-facts.md`, *chai truncates an inspected value in
 * an assertion message at 40 characters*).
 */
export const formatSpawnSite = (site: Registrar): string =>
  `${site.module}:${site.line} ${site.kind} "${site.title}"`;

/**
 * A registrar flagged for a ceiling of its own, under the lane that holds it,
 * with the declaration that armed its reaching name where it spawns. A
 * registrar that starts nothing has no reaching name to name and is cited on
 * its number alone.
 *
 * The lane is the caller's to pass, as it is for a sleeping site: the scan
 * runs per lane, so a site only ever knew one.
 */
export const formatRegistrarCeiling = (lane: Lane, site: SpawnSite): string =>
  `${lane} lane — ${formatSpawnSite(site)} — ${site.ownCeiling}` +
  (site.spawnedVia ? `; spawns via ${formatReaching(site, site.spawnedVia)}` : "");

/**
 * A spawning site flagged for the wall-clock timer it awaits, under the lane
 * that holds it: the scan runs per lane, so the lane is the caller's to pass
 * rather than a field on a site that only ever knew one.
 */
export const formatSleepingSite = (lane: Lane, site: SleepingSite): string =>
  `${lane} lane — ${formatSpawnSite(site)} awaits ` +
  formatReaching(site, site.awaitedTimer);

/**
 * A spawning file against the budget it declares, with the declaration that
 * made it a spawning file in the first place.
 *
 * The arming declaration rides every rendering because this scan has no
 * scopes: a flagged file otherwise leaves its reader to re-derive which
 * spelling of a reaching name put it in the judged set.
 */
export const formatSpawnFile = (file: SpawnFile): string =>
  `${file.module} — ${budgetDefect(file) ?? "declares the lane's budget"}` +
  `; spawns via ${formatReaching(file, file.sites[0].spawnedVia)}`;

/**
 * Every case and hook the request's lane holds that starts a process, folded
 * to the files that hold them with the budget each file declares — and, for
 * each file that declares one, every registrar it holds whether it spawns or
 * not (see {@link SpawnScan}).
 */
export async function scanSpawns(request: SpawnScanRequest): Promise<SpawnScan> {
  const rule = await laneRule(request.lane);
  const budgets = harnessBudgets();
  const sites: SpawningSite[] = [];
  const files: SpawnFile[] = [];
  const registrars: SpawnSite[] = [];

  for (const path of filesUnder(rule, request.dir)) {
    const src = parseScopeless(path);
    const module = relPath(REPO_ROOT, path);
    const imports = helperImports(src);
    const spawns = reachingNames(src, [
      ...PROCESS_STARTS,
      ...importedNamesReaching(src, PROCESS_STARTS, []),
    ]);
    const timers = reachingNames(src, TIMERS);
    const named = budgetsNamedIn(imports, budgets);

    const own: SpawnSite[] = registrarsIn(src, module).map((reg) => {
      const refs = new Set(reg.body.flatMap((a) => [...referenced(a)]));
      const awaited = new Set(reg.body.flatMap((a) => [...awaitedNames(a)]));
      return {
        module: reg.module,
        line: reg.line,
        title: reg.title,
        kind: reg.kind,
        awaitedTimer: reachingIn(timers, awaited),
        spawnedVia: reachingIn(spawns, refs),
        ownCeiling: ownCeiling(reg.call, named),
      };
    });
    const declared = declaredFileBudget(src, named);

    const spawning = own.filter(
      (site): site is SpawningSite => site.spawnedVia !== null,
    );
    sites.push(...spawning);
    const [first, ...rest] = spawning;
    if (first)
      files.push({
        module,
        line: first.line,
        sites: [first, ...rest],
        arms: declared?.arms ?? { testTimeout: null, hookTimeout: null },
        declaredAt: declared?.line ?? null,
      });

    // The ceiling verdict's subject is the *declaration*, not the spawn: a
    // file-scope `vi.setConfig` reaches every registrar under it, so every
    // registrar under it can override it.
    if (declared) registrars.push(...own);
  }

  return {
    sites: {
      scanned: sites,
      findings: sites.filter(
        (site): site is SleepingSite => site.awaitedTimer !== null,
      ),
    },
    files: {
      scanned: files,
      findings: files.filter((file) => budgetDefect(file) !== null),
    },
    registrars: {
      scanned: registrars,
      findings: registrars.filter((site) => site.ownCeiling !== null),
    },
  };
}

/**
 * The module holding either lane's sync-point wait — the one place its
 * ceiling lives, read here rather than spelled a second time
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 */
export const WAIT_HELPER = join(TESTS_DIR, "helpers", "waitFor.ts");

/** The option key a caller hands the wait a ceiling of its own under. */
const WAIT_CEILING_KEY = "timeoutMs";

/**
 * The wait's own ceiling: the exported wait it belongs to, the constant that
 * holds it, and the number.
 *
 * All three derived, none of them named here. The wait is the exported
 * function that defaults a `timeoutMs` to one of its module's exported
 * numbers, that number is the ceiling, and the defaulting expression is where
 * both are stated — so a rename moves with the module, and a second wait
 * growing its own default is a refusal rather than a figure this scan picked
 * between (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
export interface WaitCeiling {
  /** The exported wait whose default this is. */
  readonly entry: string;
  /** The constant holding it, as its module names it. */
  readonly named: string;
  /** Its value, in ms. */
  readonly ms: number;
}

/** One answer, for the same reason {@link helperIndex} is kept. */
let waitCeilingHeld: WaitCeiling | null = null;

/** {@link WaitCeiling}, read off the module that owns it. */
export function waitCeiling(): WaitCeiling {
  if (waitCeilingHeld) return waitCeilingHeld;
  const module = relPath(REPO_ROOT, WAIT_HELPER);
  const src = parseScopeless(WAIT_HELPER);
  const numbers = exportedNumbers(WAIT_HELPER);
  const exported = exportedNames(src);
  const found: WaitCeiling[] = [];
  const walk = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
      ts.isIdentifier(node.right) &&
      optionKeyOf(node.left) === WAIT_CEILING_KEY
    ) {
      const ms = numbers.get(node.right.text);
      const entry = enclosingFunctionName(node);
      if (ms !== undefined && entry !== null && exported.has(entry))
        found.push({ entry, named: node.right.text, ms });
    }
    ts.forEachChild(node, walk);
  };
  walk(src);
  const [only] = found;
  if (!only || found.length > 1)
    throw new Error(
      `${module} states ${found.length} exported waits defaulting a ` +
        `\`${WAIT_CEILING_KEY}\` to one of its exported numbers ` +
        `(${found.map((f) => `${f.entry} -> ${f.named}`).join(", ") || "none"}); ` +
        `the ceiling relation reads exactly one`,
    );
  waitCeilingHeld = only;
  return only;
}

/** The key an expression reads an option under — `opts.timeoutMs`, `timeoutMs`. */
function optionKeyOf(expr: ts.Expression): string | null {
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return ts.isIdentifier(expr) ? expr.text : null;
}

/**
 * The nearest named *function* a node sits inside, in the two shapes
 * {@link namedFunctions} reads — never the local a defaulting expression
 * happens to initialize, which is the name of the value rather than of the
 * wait that computes it.
 */
function enclosingFunctionName(node: ts.Node): string | null {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (ts.isFunctionDeclaration(n) && n.name) return n.name.text;
    if (
      (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) &&
      ts.isVariableDeclaration(n.parent) &&
      ts.isIdentifier(n.parent.name)
    )
      return n.parent.name.text;
  }
  return null;
}

/** Which layer decided a registrar's ceiling. */
export type CeilingSource = "registrar" | "file";

/**
 * The ceiling vitest resolves for one registrar, and the layer that decided
 * it: the registrar's own timeout argument, which vitest resolves last, or
 * the arm of its file's declaration that reaches its kind.
 */
export interface Ceiling {
  readonly ms: number;
  readonly from: CeilingSource;
  /** The text that layer spells — a literal, or the budget it names. */
  readonly spelled: string;
}

/**
 * One registrar that runs the lane's wait at the wait's *own* ceiling, with
 * the ceiling the registrar itself runs under.
 *
 * The two are the relation: a wait that outlives its case's ceiling reds as
 * the runner's timeout, which names no awaited thing, instead of as the
 * wait's own refusal. Neither constant's file can see the other's, so the
 * sites are collected here and the relation is read off them.
 */
export interface WaitingSite extends Registrar {
  /**
   * The name this site references that reaches the wait, with the declaration
   * that armed it — the local wrapper's name where there is one, the wait's
   * own where the call is direct.
   */
  readonly waitedVia: Reaching;
  /**
   * The ceiling it runs under, or `null` when neither layer declares one —
   * which is the runner's own default, a number this scan does not hold. An
   * arm that restates a literal instead of naming a budget reads as the same
   * `null`, and the budget verdict is where that reds ({@link budgetDefect}).
   */
  readonly ceiling: Ceiling | null;
}

/** A waiting site the scan could price, which is every site it does not find. */
export interface BoundedWait extends WaitingSite {
  readonly ceiling: Ceiling;
}

/**
 * The smallest ceiling the scanned sites run under, as the site that runs
 * under it — the bound the wait's own ceiling has to clear.
 *
 * Read over the **priced** sites alone, so it is sound only beside the scan's
 * findings: an unpriced site runs under the runner's default, which is
 * smaller than anything a file declares, and reading the minimum over the
 * rest would hand back a bound no case respects. The findings are empty
 * before this number means what it says.
 */
export function tightestWait(
  sites: readonly WaitingSite[],
): BoundedWait | null {
  let held: BoundedWait | null = null;
  for (const site of sites)
    if (site.ceiling !== null && (!held || site.ceiling.ms < held.ceiling.ms))
      held = { ...site, ceiling: site.ceiling };
  return held;
}

/**
 * A waiting site as a finding and the relation's own failure cite it: where
 * it is, what reached the wait from it, and the ceiling it runs under.
 */
export const formatWaitingSite = (lane: Lane, site: WaitingSite): string =>
  `${lane} lane — ${formatSpawnSite(site)} waits via ` +
  `${formatReaching(site, site.waitedVia)} under ` +
  (site.ceiling === null
    ? "no ceiling this scan can read"
    : `${site.ceiling.spelled} (${site.ceiling.ms}ms, from the ${site.ceiling.from})`);

/**
 * Every case and hook of the request's lane that runs the wait at the wait's
 * own ceiling, with the ceiling each one runs under.
 *
 * A **finding** is a site the scan cannot price: neither the registrar nor
 * its file declares a ceiling, so it runs on the runner's default and no
 * relation read over the rest bounds it (`.claude/rules/engineering.md`,
 * *Loud or nothing*). The ceiling verdict itself is the relation over
 * {@link tightestWait}, not a second finding list beside this one.
 */
export async function scanWaits(
  request: SpawnScanRequest,
): Promise<Scan<WaitingSite>> {
  const rule = await laneRule(request.lane);
  const budgets = harnessBudgets();
  const seed = [waitCeiling().entry];
  const sites: WaitingSite[] = [];

  for (const path of filesUnder(rule, request.dir)) {
    const src = parseScopeless(path);
    const imported = importedNamesReaching(src, seed, []);
    if (imported.length === 0) continue;
    const module = relPath(REPO_ROOT, path);
    const waits = reachingNames(src, imported);
    const named = budgetsNamedIn(helperImports(src), budgets);
    const declared = declaredFileBudget(src, named);

    for (const reg of registrarsIn(src, module)) {
      const refs = new Set(reg.body.flatMap((a) => [...referenced(a)]));
      const waitedVia = reachingIn(waits, refs);
      if (!waitedVia || !waitsAtDefaultCeiling(reg, waits)) continue;
      sites.push({
        module: reg.module,
        line: reg.line,
        title: reg.title,
        kind: reg.kind,
        waitedVia,
        ceiling: resolvedCeiling(reg, named, declared),
      });
    }
  }

  return {
    scanned: sites,
    findings: sites.filter((site) => site.ceiling === null),
  };
}

/**
 * Whether this registrar runs the wait at the wait's *own* ceiling, which is
 * what the relation is about: a call that hands the wait a ceiling of its own
 * is sized by its caller and bounded by nothing here, and a site whose every
 * wait call does so is not this scan's subject. The wait's own cover
 * (`tests/waitForHelper.test.ts`) is written that way on purpose: its cases
 * drive the wait at ceilings they choose, under virtual time, and judging
 * them against a ceiling they never take would red on a number neither side
 * uses.
 *
 * Over-approximating the other way on the scan's standing direction: a wait
 * behind a local wrapper, a wait handed an options *variable*, and a wait
 * named as a value rather than called all read as running at the default,
 * because the call this scan can see spells no ceiling. A missed site is a
 * bound the relation never checked.
 */
function waitsAtDefaultCeiling(
  reg: RegistrarCall,
  waits: ReadonlyMap<string, number | null>,
): boolean {
  let calls = 0;
  let sized = 0;
  const walk = (node: ts.Node): void => {
    // The *direct* callee, not {@link calleeRoot}: `waitFor(…).then(cb)` is a
    // call on the wait's result, and reading it as a second wait call with no
    // ceiling of its own would make every `.then` on a sized wait read as
    // unsized.
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && waits.has(node.expression.text)) {
        calls += 1;
        if (
          node.arguments.some(
            (arg) =>
              ts.isObjectLiteralExpression(arg) &&
              arg.properties.some(
                (prop) => prop.name?.getText() === WAIT_CEILING_KEY,
              ),
          )
        )
          sized += 1;
      }
    }
    ts.forEachChild(node, walk);
  };
  for (const arg of reg.body) walk(arg);
  return calls === 0 || sized < calls;
}

/**
 * The ceiling vitest resolves for one registrar: its own timeout argument
 * first, because vitest resolves that last, then the arm of its file's
 * declaration that reaches its kind — `testTimeout` for a case,
 * `hookTimeout` for a hook, which is why a spawning file declares both.
 *
 * A timeout argument the scan cannot price is a refusal rather than a site
 * quietly dropped: the registrar verdict already reports it
 * ({@link formatRegistrarCeiling}), and a relation that skipped it would
 * read its bound off the cases that happened to be legible.
 */
function resolvedCeiling(
  reg: RegistrarCall,
  named: ReadonlyMap<string, number>,
  declared: ReturnType<typeof declaredFileBudget>,
): Ceiling | null {
  const own = ownTimeout(reg.call, named);
  if (own?.kind === "other")
    throw new Error(
      `${reg.module}:${reg.line} ${reg.kind} "${reg.title}" carries the ` +
        `ceiling \`${own.text}\`, which is no number the wait-ceiling ` +
        `relation can read`,
    );
  if (own !== null)
    return {
      ms: own.ms,
      from: "registrar",
      spelled: own.kind === "literal" ? own.text : own.name,
    };
  const arm: BudgetArm = reg.kind === "case" ? "testTimeout" : "hookTimeout";
  const budget = declared?.arms[arm] ?? null;
  const ms = budget === null ? undefined : named.get(budget);
  return budget === null || ms === undefined
    ? null
    : { ms, from: "file", spelled: budget };
}
