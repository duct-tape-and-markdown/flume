/**
 * spawnShim — what every spawn in this package settles before the child
 * runs: the win32 `.cmd`-shim retry, the end of the stdin the spawn opened,
 * and the gate deadline a child started inside a gate invocation arms.
 * Held in one place so no site that spawns spells any of them for itself
 * (`.claude/rules/engineering.md`, "The fix lands at the mechanism").
 * Sibling to `fsProbe.ts`: nothing beyond `node:child_process`, the two
 * leaves this reaches for the deadline (`src/gateDeadline.ts`,
 * `src/processTree.ts`), and the leaf that owns the `cmd.exe` byte facts
 * this module shares with the host fence (`src/shellWord.ts`), so any module
 * that spawns can reach it without a cycle.
 *
 * The shim fact itself — why a win32 spawn of an npm-installed binary
 * ENOENTs, and why the shell retry goes second rather than first — is
 * `.claude/rules/platform-facts.md`, "Node refuses to spawn a `.cmd` shim
 * without a shell". This module is where that fact becomes code, once.
 */

import {
  execFile,
  type ExecFileOptions,
  type PromiseWithChild,
} from "node:child_process";
import { promisify } from "node:util";

import { underGateDeadline } from "./gateDeadline.ts";
import { UNSUSPENDED_BY_CMD_FENCE } from "./shellWord.ts";

const execFileP = promisify(execFile);

/**
 * `true` iff `err` is the shim case — a win32 spawn that failed with
 * `ENOENT`, the failure a shell retry can still turn green. Every other
 * spawn failure, and every `ENOENT` off win32, is real and propagates.
 *
 * Reads `process.platform` at call time rather than at module load, so a
 * caller (and this repo's suite) can exercise the decision on any host.
 */
export function isWin32ShimSpawnFailure(err: unknown): boolean {
  return (
    process.platform === "win32" &&
    (err as NodeJS.ErrnoException | null)?.code === "ENOENT"
  );
}

/**
 * The characters a `cmd /d /s /c` line does not hand the binary back
 * unchanged *that a fence would have suspended*: whitespace, which splits
 * one word into several, and the metacharacters `cmd.exe` acts on before the
 * binary sees anything — redirection, the pipe, grouping. The line below
 * quotes none of its words, so these damage it; a word inside a fence does
 * not meet them.
 *
 * The rest of the re-parse's alphabet is the half no fence suspends either,
 * and it is read off the module that owns that fact rather than respelled
 * here (`UNSUSPENDED_BY_CMD_FENCE`, `src/shellWord.ts`) — one set of bytes,
 * two readers (`.claude/rules/engineering.md`, *The fix lands at the
 * mechanism*).
 */
const SUSPENDABLE_CMD_REWRITES = /[\s&|<>()]/;

/**
 * The first word of `argv` the shell retry below would not hand the binary
 * intact, or `undefined` when every word survives it.
 *
 * `shell: true` is not a quoting request. Node joins the command and its
 * arguments with single spaces into one line for `cmd /d /s /c` and quotes
 * none of it, so a word carrying a space arrives as two, a word carrying a
 * quote arrives without it, and a word carrying `&` is not argv at all by
 * the time the binary runs. An empty word is the same defect with nothing to
 * point at: the join drops it and the binary reads an argv one word short.
 *
 * The command is a word of that line too, so a caller hands it in with the
 * rest.
 *
 * This is the shim retry's own bound rather than a general quoting question:
 * the fallback exists to reach a `.cmd` shim, and an argv it would rewrite
 * reaches the shim as some other command
 * (`.claude/rules/engineering.md`, "Loud or nothing").
 */
export function wordShimRetryWouldRewrite(
  argv: readonly string[],
): string | undefined {
  return argv.find(
    (word) =>
      word === "" ||
      SUSPENDABLE_CMD_REWRITES.test(word) ||
      UNSUSPENDED_BY_CMD_FENCE.test(word),
  );
}

/**
 * The refusal that bounds the shell retry: an argv this fallback cannot
 * carry, raised where it is detected and naming the word that stopped it.
 *
 * Refusal rather than quoting, because the fence such a word needs is the one
 * `cmd.exe` applies over a batch shim, and no host this package is tested on
 * can measure it. A quoting rule nobody has run would be the confident wrong
 * answer this refusal exists to refuse — and the wrong answer here is a
 * command the caller never wrote, run in the caller's tree.
 *
 * The spawn failure rides as `cause`: what the caller is looking at is still
 * a shim that could not be spawned.
 */
export function shimRetryRefusal(
  command: string,
  word: string,
  cause: unknown,
): Error {
  const named = word === "" ? "an empty word" : `the word \`${word}\``;
  return new Error(
    `\`${command}\` could not be spawned directly on win32, and the shell ` +
      `retry that would reach a .cmd shim cannot carry this argv: ${named} ` +
      `would not survive cmd.exe's re-parse. Spawn a binary node resolves ` +
      `without a shell, or hand it an argv whose every word is free of ` +
      `whitespace, quotes and cmd metacharacters.`,
    { cause },
  );
}

/**
 * `spawned`, with the stdin its child was handed already ended — for the
 * caller to await.
 *
 * A capturing spawn gives its child a stdin pipe no one will ever write to,
 * and the call cannot decline it: `execFile` composes its own spawn options
 * and forwards no `stdio`, so the pipe is there however the caller spells its
 * options. A child that falls back to reading stdin when its argv gave it
 * nothing to do then waits on a writer that cannot arrive — measured as a
 * declared shell gate running a formatter over an empty file list, which held
 * two build slots for hours and printed nothing to any log. Ended, the child
 * reads the EOF and exits, which is a failure a gate reports
 * (`.claude/rules/engineering.md`, "Loud or nothing").
 *
 * Mechanism rather than a knob: nothing on a capturing call's surface can
 * reach that pipe to write to it — the promise resolves the child's whole
 * output at once — so there is no caller for whom an open stdin is the
 * answer. A caller that must write to a child spawns it streaming and owns
 * the stream (`claudeCode`, `src/claudeCode.ts`).
 *
 * The sync door spells the same decision as `stdio` instead, which
 * `execFileSync` does forward (`captureSync`, `harness/exec.ts`).
 *
 * Hands back the spawn it was given, child and all, rather than the bare
 * promise: ending stdin is one of the things a door settles over a child,
 * and a caller that still has the next one to settle — the gate deadline —
 * would otherwise have to reach the child before this call instead of after
 * it.
 */
export function endChildStdin<T>(
  spawned: PromiseWithChild<T>,
): PromiseWithChild<T> {
  // Optional on the type, present in fact for a capturing spawn; an absent
  // one is a child holding no pipe, and so nothing to end.
  spawned.child.stdin?.end();
  return spawned;
}

/**
 * The command line a spawn is named by where something has to name it — a
 * gate deadline's refusal, so far. The engine's own spelling of a declared
 * gate's `command` (`src/Gate.ts`), so the two read alike.
 */
function commandLine(cmd: string, args: readonly string[]): string {
  return [cmd, ...args].join(" ");
}

/**
 * `execFile` with everything this module settles applied: the child's stdin
 * ended, the gate deadline in flight armed over it
 * (`src/gateDeadline.ts`), and the shim fallback around both — direct spawn
 * first, so args keep exact quoting semantics, then one shell retry on
 * `isWin32ShimSpawnFailure` — over an argv `wordShimRetryWouldRewrite` says
 * `cmd.exe` would hand on unchanged, and a refusal naming the word where it
 * would not. The retry's own failure is what the caller sees.
 *
 * For a spawn whose retry cannot be a second `await` — a streaming child
 * that must be abandoned and re-run (`claudeCode`, `src/claudeCode.ts`) — take
 * the predicate and the refusal alone and keep the mechanics local.
 */
export async function execFileWithShimRetry(
  cmd: string,
  args: string[],
  opts: ExecFileOptions,
): Promise<{ stdout: string; stderr: string }> {
  // `encoding` is spelled rather than defaulted: it is already execFile's
  // own default, and naming it is what picks the string-typed overload
  // instead of the `string | Buffer` union every caller would then narrow.
  const direct = { ...opts, encoding: "utf8" as const };
  const line = commandLine(cmd, args);
  try {
    return await underGateDeadline(
      endChildStdin(execFileP(cmd, args, direct)),
      line,
    );
  } catch (err) {
    if (!isWin32ShimSpawnFailure(err)) throw err;
    const rewritten = wordShimRetryWouldRewrite([cmd, ...args]);
    if (rewritten !== undefined) throw shimRetryRefusal(cmd, rewritten, err);
    return await underGateDeadline(
      endChildStdin(execFileP(cmd, args, { ...direct, shell: true })),
      line,
    );
  }
}
