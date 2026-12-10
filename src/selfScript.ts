/**
 * One module this package ships, as a child process: the path
 * `process.argv[1]` carries when it runs, and the argv that runs it under the
 * node already running — for a module that runs itself, and for a script
 * beside one that does not.
 *
 * **Two halves of one fact, so they share a file.** A module invoked this way
 * decides whether it was invoked at all by comparing `process.argv[1]` against
 * its own path, and the argv that invoked it is composed from that same path:
 * spelled apart, a layout where the two stop agreeing is a script that runs
 * and reports nothing, or one that never runs
 * (`.claude/rules/engineering.md`, *A module is one job*).
 *
 * Every provider hook the engine arms and every hook a chain declares runs
 * through a shell the engine never chose, so fencing the words this composes
 * belongs to whoever hands them over (`hostShellCommand`, `src/shellWord.ts`)
 * — nothing here quotes anything.
 */

import { createRequire } from "node:module";
import { toNamespacedPath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { existsLoud } from "./fsProbe.js";

/**
 * One of this package's modules, as something a child process can run.
 *
 * Not exported: the two composers below are the only surface, and a caller
 * holding one of these holds whichever composer answered it
 * (`.claude/rules/engineering.md`, *An export earns its consumer*).
 */
interface SelfScript {
  /**
   * The module's own path — what `process.argv[1]` holds in a child
   * {@link SelfScript.argv} launched, so a module that must run only when it
   * was invoked directly compares against this.
   */
  readonly path: string;
  /** The argv that runs the module with `args` after it. */
  argv(args: readonly string[]): string[];
}

/**
 * The script a module's own `import.meta.url` names.
 *
 * The interpreter is spelled out rather than inherited from
 * `process.execArgv`, and the TypeScript loader is resolved here rather than
 * named as a bare specifier, because a composed command runs in whatever
 * directory its runner gives it: `--import tsx` resolves against the child's
 * cwd, so a worktree without the package installed under it would fail every
 * invocation. Resolved from this module, the loader is the one the running
 * process already loaded.
 *
 * A checkout runs the module as TypeScript and a published build runs the
 * emitted JavaScript beside it; the extension is what decides, because it is
 * what node can and cannot execute on its own.
 *
 * Resolved through `createRequire` rather than the loader's own
 * `import.meta` resolver, which the suite's transform does not supply
 * (`.claude/rules/platform-facts.md`, *vitest's transform leaves
 * `import.meta.resolve` undefined*); the package exports one entry for both
 * conditions, so the two answer the same file. The answer is handed over as a
 * URL because an absolute win32 path on that flag reads as a specifier with a
 * drive-letter scheme.
 *
 * The URL is taken apart from its query before either half reads it: a
 * module the TypeScript loader resolved can arrive decorated with a
 * namespace (`.claude/rules/platform-facts.md`, *`tsx` decorates
 * `import.meta.url` with a namespace query*), which is not a path a child's
 * `process.argv[1]` could ever equal and not a specifier `createRequire`
 * accepts.
 */
export function selfScript(moduleUrl: string): SelfScript {
  const plain = moduleUrl.split("?")[0] ?? moduleUrl;
  const path = fileURLToPath(plain);
  const loader = path.endsWith(".ts")
    ? ["--import", pathToFileURL(createRequire(plain).resolve("tsx")).href]
    : [];
  return {
    path,
    argv: (args) => [process.execPath, ...loader, path, ...args],
  };
}

/**
 * The script sitting beside the module `moduleUrl` names, under `name` and
 * whichever extension this layout ships — a checkout's TypeScript, a
 * published build's emitted JavaScript.
 *
 * **For a script a module composes a command for but must not import.** A
 * module that runs itself decides so by comparing `process.argv[1]` against
 * its own path, and a chain load reaches a second instance of every module
 * in the package: so a runnable script the chain's own graph imports would
 * run a second time, inside the process already running it, over a stdin the
 * first one drained. Composing the sibling's path keeps it out of that graph,
 * at the cost of a name no import checks — which is why the file has to be
 * there before the command naming it is handed over.
 *
 * Absence throws here, where the command is composed and a chain author is
 * standing, rather than at a provider that would run the line to nothing
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
export function siblingScript(moduleUrl: string, name: string): SelfScript {
  const plain = moduleUrl.split("?")[0] ?? moduleUrl;
  const script = selfScript(
    new URL(`./${name}${plain.endsWith(".ts") ? ".ts" : ".js"}`, plain).href,
  );
  if (!existsLoud(toNamespacedPath(script.path))) {
    throw new Error(
      `flume: no script at ${script.path} to run beside ${fileURLToPath(plain)}`,
    );
  }
  return script;
}
