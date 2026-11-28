/**
 * Which git subcommand each invocation the engine and the harness ship names.
 *
 * One verdict over one judged set — every git invocation in the scanned
 * domain — so one `Scan` (`.claude/rules/engineering.md`, *A green verdict is
 * proven non-vacuous*). The question it answers is what the README and the
 * CLI page state outright: the engine fast-forwards trunk and **never pushes
 * it**, so which remote, under which credential, and what a refused push
 * means stay the operator's policy. That sentence is a defence living only in
 * prose — one pushing invocation leaves both pages wrong with every lane
 * green — and this module is the rung above it
 * (`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*).
 *
 * The scan reports the subcommand of **every** invocation rather than
 * grepping for the one forbidden word, because a grep answers only about the
 * spelling it was handed: an argv assembled a word at a time, a subcommand
 * reached through a shared door, a `-c` whose value happens to read like a
 * verb. Reading each invocation's own argv to its subcommand is what makes
 * the absence of one subcommand a verdict rather than a search.
 *
 * Three spellings reach git in these trees, and the scan reads each:
 *
 * - a **direct capture** naming `git` at the call site, with the argv beside
 *   it (`harness/ci.ts`);
 * - a **shared spawn door** — a function whose own capture names `git` and
 *   whose argv is a parameter, so the subcommand is spelled at each of the
 *   door's call sites, however many doors deep the forwarding goes
 *   (`spawnGit` and `run`, `src/git.ts`; `git`, `harness/gitRange.ts`);
 * - a **shell-form** string spelling the whole command line, which names its
 *   subcommand in the command argument itself and reads no argv at all.
 *
 * A command the module was **handed** is not an invocation this repo spells:
 * a command its caller passes in, a declared gate's command, a chain's
 * install binary.
 * Those are the counterparty's words, and where the counterparty is in the
 * domain its own call site is judged here — the literal `git` is read
 * wherever it is written, whichever door it is written at
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * Everything it cannot read, it **refuses**: an argv expression it cannot
 * resolve, a word before the subcommand it cannot read, a global option whose
 * value-taking it does not know, a door whose callers it cannot find. A scan
 * that skipped any of them would report the pushing invocation it could not
 * read exactly as a clean tree reports
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * Not *.test.ts, so neither vitest lane collects it as a suite of its own.
 */

import ts from "typescript";

import {
  REPO_ROOT,
  modulesUnder,
  parseScopeless,
  relPath,
  type Scan,
  type ScanDomain,
  type ScanSite,
} from "./repoProgram.ts";

/**
 * The trees the pages' claim is about: the engine and the harness package —
 * everything the published build carries. `examples/` and `scripts/` are
 * outside it on purpose: an example chain's `git commit` and the release
 * smoke's `git init` are a consumer's own operations and a release step's,
 * neither of them something a tick runs.
 */
const GIT_TREES: readonly string[] = ["harness", "src"];

/** Everything the engine and the harness ship. */
const GIT_DOMAIN: ScanDomain = { trees: GIT_TREES };

/** The binary an invocation this scan judges spells. */
const GIT = "git";

/**
 * The subcommand the engine ships none of. Exported so a fixture proving the
 * detector bites spells the same word the verdict hunts, rather than the
 * fixture and the scan agreeing by two hands typing one string
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
export const PUSH_SUBCOMMAND = "push";

/**
 * git's global options that take their value as the **next** argv word, so
 * the word after one is never a subcommand. The `--opt=value` spelling of any
 * of them consumes nothing and is read by the `=` arm instead.
 */
const VALUE_TAKING_GLOBALS: ReadonlySet<string> = new Set([
  "-C",
  "-c",
  "--attr-source",
  "--config-env",
  "--exec-path",
  "--git-dir",
  "--namespace",
  "--super-prefix",
  "--work-tree",
]);

/** git's global options that take no value of their own. */
const VALUELESS_GLOBALS: ReadonlySet<string> = new Set([
  "-P",
  "-h",
  "-p",
  "--bare",
  "--glob-pathspecs",
  "--help",
  "--html-path",
  "--icase-pathspecs",
  "--info-path",
  "--literal-pathspecs",
  "--man-path",
  "--no-advice",
  "--no-lazy-fetch",
  "--no-optional-locks",
  "--no-pager",
  "--no-replace-objects",
  "--noglob-pathspecs",
  "--paginate",
  "--version",
]);

/**
 * One argv word as the source spells it, or `null` where the source computes
 * it — a template, a variable, a spread of something the scan cannot
 * enumerate. A computed word is reportable where it sits behind the
 * subcommand and refused where it sits in front of one, which is the whole
 * reason it is carried rather than dropped.
 */
type Word = string | null;

/** How a computed word renders in a site's citation. */
const COMPUTED_WORD = "?";

/**
 * How an invocation naming no subcommand at all renders in one — `git
 * --version` is the shipped instance. Exported for the same reason
 * {@link PUSH_SUBCOMMAND} is: a verdict's expected half spells the
 * renderer's own word, not a second hand's copy of it.
 */
export const NO_SUBCOMMAND = "(no subcommand)";

/** One git invocation the scan read. */
export interface GitInvocationSite extends ScanSite {
  /** The callee as the source spells it, e.g. `captureSync` or `run`. */
  readonly callee: string;
  /** Every argv word the invocation carries, a door's prefix first. */
  readonly words: readonly Word[];
  /** The subcommand those words name, or `null` where they name none. */
  readonly subcommand: string | null;
}

/**
 * The invocations read, and the ones naming {@link PUSH_SUBCOMMAND} — over
 * the modules the domain resolved to.
 *
 * `modules` is reported rather than left in the scan's head: a module holding
 * no git invocation appears nowhere in `scanned`, so without it the domain a
 * run actually read is a fact only the scan knows
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*).
 */
export interface GitSubcommandScan extends Scan<GitInvocationSite> {
  /** Every module read, repo-relative and posix-separated, in path order. */
  readonly modules: readonly string[];
}

/**
 * A site as a failure message cites it — the subcommand first, because that
 * is the verdict's subject and the first line of a failing assertion is all
 * a reverted tick's detail carries (`renderFindings`,
 * `tests/helpers/repoProgram.ts`).
 */
export const formatGitInvocationSite = (site: GitInvocationSite): string =>
  `${site.subcommand ?? NO_SUBCOMMAND} at ${site.module}:${site.line} ` +
  `via ${site.callee}`;

/** Every node under `node`, itself included. */
function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** The nearest enclosing function of `node`, or `null` at file scope. */
function enclosingFunction(node: ts.Node): ts.Node | null {
  for (let n = node.parent; n; n = n.parent)
    if (
      ts.isFunctionDeclaration(n) ||
      ts.isFunctionExpression(n) ||
      ts.isArrowFunction(n) ||
      ts.isMethodDeclaration(n)
    )
      return n;
  return null;
}

/**
 * The name a function is called by: its own where it declares one, else the
 * variable it is assigned to. A function with neither cannot be judged at its
 * call sites.
 */
function functionName(fn: ts.Node): string | null {
  if ((ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) && fn.name)
    return fn.name.text;
  if (ts.isMethodDeclaration(fn) && ts.isIdentifier(fn.name))
    return fn.name.text;
  const parent = fn.parent;
  if (
    parent &&
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name)
  )
    return parent.name.text;
  return null;
}

/**
 * Whether a function's own declaration carries `export` — on itself, or on
 * the statement declaring the variable it is assigned to. Bounded to those
 * two, rather than walked to the file: a function nested inside an exported
 * one is reached only from within it, so every call site it has is in this
 * module and readable.
 */
function isExported(fn: ts.Node): boolean {
  const hasExport = (n: ts.Node | undefined): boolean =>
    n !== undefined &&
    ts.canHaveModifiers(n) &&
    (ts.getModifiers(n) ?? []).some(
      (m) => m.kind === ts.SyntaxKind.ExportKeyword,
    );
  if (hasExport(fn)) return true;
  const decl = fn.parent;
  return (
    decl !== undefined &&
    ts.isVariableDeclaration(decl) &&
    hasExport(decl.parent.parent)
  );
}

/**
 * The bare name a call is made through, or `null` for every other callee
 * shape. A door is resolved by this and nothing else: a method call spelling
 * a door's name — `obj.run(…)` beside a local `run` — is a different
 * function, and reading it as the door would hand the scan an invocation
 * nobody wrote.
 */
function doorName(expr: ts.Expression): string | null {
  return ts.isIdentifier(expr) ? expr.text : null;
}

/** The callee as a citation spells it. */
function calleeText(expr: ts.Expression): string {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr))
    return `${calleeText(expr.expression)}.${expr.name.text}`;
  return "(call)";
}

/** The module's own top-level `const NAME = "…"` bindings. */
function moduleStrings(src: ts.SourceFile): Map<string, string> {
  const bound = new Map<string, string>();
  for (const st of src.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const decl of st.declarationList.declarations)
      if (
        ts.isIdentifier(decl.name) &&
        decl.initializer &&
        ts.isStringLiteralLike(decl.initializer)
      )
        bound.set(decl.name.text, decl.initializer.text);
  }
  return bound;
}

/**
 * The words a command argument spells, or `null` where it spells no string
 * this module wrote — a parameter, a property of a declared gate, a call.
 * Those are commands the counterparty chose, and the scan declines to guess
 * at them rather than refusing: the one place a shipped `git` can be written
 * is a literal, and a literal reached through a module's own `const` is read
 * as the literal it is.
 */
function commandWords(
  expr: ts.Expression,
  strings: ReadonlyMap<string, string>,
): string[] | null {
  const text = ts.isStringLiteralLike(expr)
    ? expr.text
    : ts.isIdentifier(expr)
      ? strings.get(expr.text)
      : undefined;
  if (text === undefined) return null;
  const words = text.split(/\s+/).filter((word) => word !== "");
  return words.length === 0 ? null : words;
}

/** What a call's argv expression turns out to say. */
interface ArgvRead {
  /** The words it spells outright, in order. */
  readonly words: readonly Word[];
  /**
   * Where it ends in a parameter of the enclosing function, that parameter's
   * index — the enclosing function is a door, and its call sites spell what
   * follows {@link ArgvRead.words}.
   */
  readonly forwards: number | null;
}

/** What is in scope at one call, for resolving its argv. */
interface Scope {
  /** The nearest enclosing function, or `null` at file scope. */
  readonly fn: ts.Node | null;
  /** The enclosing function's plain identifier parameters, by index. */
  readonly params: ReadonlyMap<string, number>;
  /** `module:line`, for a refusal to name. */
  readonly cite: string;
}

/** The scope one call sits in. */
function scopeOf(call: ts.CallExpression, cite: string): Scope {
  const fn = enclosingFunction(call);
  const params = new Map<string, number>();
  const declared = (fn as ts.SignatureDeclaration | null)?.parameters ?? [];
  declared.forEach((param, index) => {
    if (ts.isIdentifier(param.name)) params.set(param.name.text, index);
  });
  return { fn, params, cite };
}

/**
 * Every array-literal value a name is given in the scope of one call — its
 * declaration's initializer and every later assignment to it. A name given
 * more than one argv is more than one invocation at that call site, and both
 * are read: a retry loop re-spelling its argv between attempts is how
 * `cherryPickRange` (`src/git.ts`) reaches git twice through one call.
 */
function argvValues(
  src: ts.SourceFile,
  scope: Scope,
  name: string,
): ts.Expression[] {
  const found: ts.Expression[] = [];
  const collect = (root: ts.Node): void =>
    walk(root, (n) => {
      if (
        ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        n.name.text === name &&
        n.initializer
      )
        found.push(n.initializer);
      else if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isIdentifier(n.left) &&
        n.left.text === name
      )
        found.push(n.right);
    });
  for (const st of src.statements) if (ts.isVariableStatement(st)) collect(st);
  if (scope.fn) collect(scope.fn);
  return found;
}

/**
 * The readings of one argv expression — one for every value it can carry.
 *
 * An expression this cannot resolve is refused rather than read as empty: an
 * unread argv is exactly the invocation whose subcommand nobody has seen
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
function readArgv(
  src: ts.SourceFile,
  scope: Scope,
  expr: ts.Expression,
): ArgvRead[] {
  if (ts.isArrayLiteralExpression(expr)) return [readArgvLiteral(scope, expr)];
  if (ts.isIdentifier(expr)) {
    const forwarded = scope.params.get(expr.text);
    if (forwarded !== undefined) return [{ words: [], forwards: forwarded }];
    const values = argvValues(src, scope, expr.text);
    if (values.length > 0)
      return values.flatMap((value) => readArgv(src, scope, value));
  }
  throw new Error(
    `${scope.cite}: the scan cannot read the argv this ${GIT} invocation is ` +
      `given, so the subcommand it names is unknown — it reads an array ` +
      `literal, a parameter the enclosing function forwards, or a variable ` +
      `assigned array literals in scope`,
  );
}

/** One array literal read as argv, element by element. */
function readArgvLiteral(
  scope: Scope,
  expr: ts.ArrayLiteralExpression,
): ArgvRead {
  const words: Word[] = [];
  let forwards: number | null = null;
  for (const element of expr.elements) {
    if (forwards !== null)
      throw new Error(
        `${scope.cite}: this ${GIT} invocation spells an argv word behind a ` +
          `forwarded parameter, so the scan cannot say where the words it ` +
          `reads sit relative to the ones its callers spell`,
      );
    if (ts.isSpreadElement(element)) {
      const forwarded = ts.isIdentifier(element.expression)
        ? scope.params.get(element.expression.text)
        : undefined;
      if (forwarded !== undefined) forwards = forwarded;
      // A spread of anything else carries an unknown number of unread words,
      // and one computed word stands for all of them: behind the subcommand
      // that is the whole of what the verdict needs, and in front of it the
      // resolution below refuses.
      else words.push(null);
      continue;
    }
    words.push(ts.isStringLiteralLike(element) ? element.text : null);
  }
  return { words, forwards };
}

/**
 * The subcommand a complete argv names, walking git's global options off the
 * front — or `null` where the words name none, which is what `git --version`
 * and a bare `git` are.
 */
function subcommandOf(words: readonly Word[], cite: string): string | null {
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? null;
    if (word === null)
      throw new Error(
        `${cite}: argv word ${i + 1} of this ${GIT} invocation is computed, ` +
          `so the scan cannot read past it to the subcommand`,
      );
    if (!word.startsWith("-")) return word;
    if (word.includes("=")) continue;
    if (VALUE_TAKING_GLOBALS.has(word)) {
      i++;
      continue;
    }
    if (VALUELESS_GLOBALS.has(word)) continue;
    throw new Error(
      `${cite}: \`${word}\` is not a ${GIT} global option this scan knows, ` +
        `so whether the word after it is its value or the subcommand is ` +
        `unreadable`,
    );
  }
  return null;
}

/** A function whose callers spell the subcommand of the git child it starts. */
interface Door {
  /** The index of the parameter it takes its argv as. */
  readonly argvIndex: number;
  /** The words it puts in front of whatever its caller spells. */
  readonly prefix: readonly Word[];
}

/** What one call hands git, before its argv is read. */
interface Invocation {
  /** The words already fixed — a door's prefix, or a shell form's own tail. */
  readonly prefix: readonly Word[];
  /** The expression carrying the rest, or `null` where the prefix is all. */
  readonly argv: ts.Expression | null;
}

/** One module, parsed, with the path a site cites it by. */
interface Module {
  readonly path: string;
  readonly src: ts.SourceFile;
  readonly strings: ReadonlyMap<string, string>;
}

/** Every call expression in a module, in source order. */
function callsIn(src: ts.SourceFile): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  walk(src, (n) => {
    if (ts.isCallExpression(n)) calls.push(n);
  });
  return calls;
}

/**
 * What a call is to this scan: a git invocation with its argv still to read,
 * or `null` where it reaches no git child the module spelled.
 *
 * The command argument decides. A literal naming `git` and nothing else is an
 * invocation whose argv is the next argument; one naming `git` plus words is
 * the shell form, which carries its own subcommand and reads no argv. A call
 * to a known door is an invocation too, at the argv index that door forwards.
 */
function invocationOf(
  call: ts.CallExpression,
  mod: Module,
  doors: ReadonlyMap<string, Door>,
  cite: string,
): Invocation | null {
  const first = call.arguments[0];
  const spelled = first ? commandWords(first, mod.strings) : null;
  if (spelled && spelled[0] === GIT) {
    if (spelled.length > 1) return { prefix: spelled.slice(1), argv: null };
    const argv = call.arguments[1];
    if (!argv)
      throw new Error(
        `${cite}: this call names \`${GIT}\` and hands it no argv the scan ` +
          `can read, so the subcommand it names is unknown`,
      );
    return { prefix: [], argv };
  }
  const name = doorName(call.expression);
  const door = name === null ? undefined : doors.get(name);
  if (!door) return null;
  const argv = call.arguments[door.argvIndex];
  if (!argv)
    throw new Error(
      `${cite}: this call reaches the \`${name}\` ${GIT} door without the ` +
        `argv argument it spells its subcommand in`,
    );
  return { prefix: door.prefix, argv };
}

/** Register the enclosing function of a forwarding call as a door. */
function registerDoor(
  doors: Map<string, Door>,
  calls: Map<string, number>,
  call: ts.CallExpression,
  door: Door,
  cite: string,
): void {
  const fn = enclosingFunction(call);
  const name = fn === null ? null : functionName(fn);
  if (fn === null || name === null)
    throw new Error(
      `${cite}: this ${GIT} invocation takes its argv from a parameter of a ` +
        `function the scan cannot name, so the call sites that spell its ` +
        `subcommand cannot be found`,
    );
  if (isExported(fn))
    throw new Error(
      `${cite}: \`${name}\` is an exported ${GIT} door, so its callers reach ` +
        `past this module and the subcommands they spell cannot be read here`,
    );
  const known = doors.get(name);
  if (known) {
    if (
      known.argvIndex !== door.argvIndex ||
      known.prefix.length !== door.prefix.length ||
      known.prefix.some((word, i) => word !== door.prefix[i])
    )
      throw new Error(
        `${cite}: \`${name}\` reaches ${GIT} twice with different argv, so ` +
          `what its call sites spell is not one invocation`,
      );
    return;
  }
  doors.set(name, door);
  calls.set(name, 0);
}

/** Every git invocation one module spells, and the doors it reaches them by. */
function scanModule(mod: Module): GitInvocationSite[] {
  const calls = callsIn(mod.src);
  const doors = new Map<string, Door>();
  const doorCalls = new Map<string, number>();
  const read = new Set<ts.CallExpression>();
  const sites: GitInvocationSite[] = [];

  const citeOf = (call: ts.CallExpression): { cite: string; line: number } => {
    const line =
      mod.src.getLineAndCharacterOfPosition(call.getStart(mod.src)).line + 1;
    return { cite: `${mod.path}:${line}`, line };
  };

  // A door found at one call turns calls already passed over into invocations,
  // and a door reached through a door (`run` through `spawnGit`, `src/git.ts`)
  // is only found once the inner one is, so the walk repeats until a pass
  // finds nothing new.
  for (let progressed = true; progressed; ) {
    progressed = false;
    for (const call of calls) {
      if (read.has(call)) continue;
      const { cite, line } = citeOf(call);
      const invocation = invocationOf(call, mod, doors, cite);
      if (invocation === null) continue;
      read.add(call);
      progressed = true;
      const door = doorName(call.expression);
      if (door !== null && doorCalls.has(door))
        doorCalls.set(door, (doorCalls.get(door) ?? 0) + 1);
      const readings: ArgvRead[] =
        invocation.argv === null
          ? [{ words: [], forwards: null }]
          : readArgv(mod.src, scopeOf(call, cite), invocation.argv);
      for (const reading of readings) {
        const words = [...invocation.prefix, ...reading.words];
        if (reading.forwards !== null) {
          registerDoor(
            doors,
            doorCalls,
            call,
            { argvIndex: reading.forwards, prefix: words },
            cite,
          );
          continue;
        }
        sites.push({
          module: mod.path,
          line,
          callee: calleeText(call.expression),
          words,
          subcommand: subcommandOf(words, cite),
        });
      }
    }
  }

  for (const [name, count] of doorCalls)
    if (count === 0)
      throw new Error(
        `${mod.path}: \`${name}\` starts a ${GIT} child whose subcommand its ` +
          `callers spell, and this module calls it nowhere — the scan would ` +
          `report its invocations as none`,
      );
  return sites;
}

/**
 * Every git invocation the domain spells, with the subcommand each names, and
 * the ones naming {@link PUSH_SUBCOMMAND}.
 *
 * `root` and `domain` are parameters so the scan's own test can drive it over
 * a fixture tree whose invocations are known by construction — the same
 * scanner in both, so the fixture cannot drift into proving a second
 * implementation of the verdict
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
export function scanGitSubcommands(
  root: string = REPO_ROOT,
  domain: ScanDomain = GIT_DOMAIN,
): GitSubcommandScan {
  const modules = modulesUnder(root, domain);
  const scanned: GitInvocationSite[] = [];
  for (const path of modules) {
    const src = parseScopeless(path);
    scanned.push(
      ...scanModule({
        path: relPath(root, path),
        src,
        strings: moduleStrings(src),
      }),
    );
  }
  return {
    modules: modules.map((path) => relPath(root, path)),
    scanned,
    findings: scanned.filter((site) => site.subcommand === PUSH_SUBCOMMAND),
  };
}

/** The words a site carries, as a citation spells them. */
export const renderArgv = (site: GitInvocationSite): string =>
  site.words.map((word) => word ?? COMPUTED_WORD).join(" ");
