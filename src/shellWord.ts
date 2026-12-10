/**
 * One value as one shell word — the engine's quoting rule, in the one place
 * every composer reads it off.
 *
 * **Keyed by the shell that reads the word, never by the host that composed
 * it.** Those are two different facts, and conflating them is the defect this
 * module exists to stop: the engine writes an inline-exec span's command to a
 * POSIX `sh` on every host it runs on (`runInlineExec`, `src/Prompt.ts`), so
 * a word inside a span takes the POSIX fence on win32 too, while a hook
 * command the *provider* runs goes to whatever shell that host offers and
 * takes the fence that host's shell honours. A composer that reached for
 * `process.platform` to pick a fence for `sh` would double-quote on win32,
 * where `$name` and a backtick are still live inside the double fence.
 *
 * Both forms take the same unquoted fast path, so a path with nothing
 * interesting in it reaches a log or a prompt as itself rather than wrapped
 * in a fence a reader has to look past.
 *
 * A fence is not always available, and where none is the word refuses here
 * rather than passing through looking quoted: the host form's win32 arm has
 * a fence with live bytes inside it ({@link UNSUSPENDED_BY_CMD_FENCE}), and
 * a value the inline-exec span *grammar* cannot carry at any quoting refuses
 * at that composer (`inlineExecSpan`, `src/inlineExecSpan.ts`).
 */

/**
 * The bytes that need no fence in any shell this module addresses — the
 * portable filename set plus the separators and option punctuation a path or
 * a flag arrives with. Everything else is quoted rather than classified
 * further: the fence costs nothing and a per-byte verdict is a second rule to
 * keep right.
 */
const UNFENCED = /^[A-Za-z0-9_.,:=/@+-]+$/;

/**
 * One word as a POSIX shell reads it back: the single fence, which suspends
 * every expansion `sh` performs, with an embedded quote spelled `'\''` — the
 * close, an escaped literal quote, the reopen.
 *
 * This is the form every inline-exec span takes, whatever the host, because
 * the command text always goes to `sh`.
 */
export function shellWord(value: string): string {
  if (UNFENCED.test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * The bytes a `cmd.exe` double fence leaves live, and so the set the win32
 * arm below refuses on rather than quoting over.
 *
 * The quote ends the fence rather than surviving inside it, and `%VAR%` and
 * `!VAR!` are expansions `cmd.exe` performs *within* one, so a word carrying
 * any of the three reaches the binary as some other word however it is
 * quoted. The caret rides with them: it is a metacharacter `cmd.exe` acts on
 * and no host this package is tested on can measure what the fence does to
 * it, so it refuses here rather than being quoted on a guess
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * Shared with the shim retry rather than spelled a second time
 * (`wordShimRetryWouldRewrite`, `src/spawnShim.ts`): that retry's line
 * quotes nothing, so its own set is this one widened by the bytes a fence
 * would have suspended (`.claude/rules/engineering.md`, *The fix lands at
 * the mechanism*).
 */
export const UNSUSPENDED_BY_CMD_FENCE = /["^%!]/;

/**
 * The refusal that bounds the win32 arm: a word this host's shell has no
 * fence for, raised where it is detected and naming both the word and the
 * byte that stopped it.
 *
 * Refusal rather than a wider fence, because there is no wider fence to
 * reach for — the double quotes are the strongest thing `cmd.exe` offers,
 * and a value they do not cover is one no quoting of this word can carry.
 * The alternative is a composed command that differs from the one the caller
 * wrote, run in the caller's tree, with nothing saying so: the declared
 * budget that never arms, the hook that reports on a cadence nobody
 * declared.
 */
function unfenceableForHostShell(value: string, byte: string): Error {
  return new Error(
    `\`${value}\` cannot be fenced as one word for this host's shell: ` +
      `\`${byte}\` is still live inside the double quotes cmd.exe reads, so ` +
      `a command composed with this word would run as a different command. ` +
      `Hand the value a spelling free of quotes, carets, and cmd.exe's ` +
      `\`%\` and \`!\` expansions, or compose for the engine's own \`sh\` ` +
      `with \`shellWord\` instead.`,
  );
}

/**
 * One word as the shell *this host* offers reads it back — for a command
 * string handed to something that will run it through the host's own shell
 * rather than through the engine's `sh`.
 *
 * Single quotes on posix and double quotes on win32: the two shells differ on
 * which fence suspends interpretation. The posix fence suspends everything,
 * so that arm always answers; the win32 fence does not, so this form is
 * partial by the shell's own design, and the words it cannot carry
 * ({@link UNSUSPENDED_BY_CMD_FENCE}) throw instead of being handed back
 * fenced in name only. The win32 fence is sound only for a command
 * `cmd.exe` reads — never for one `sh` reads, which is why this form and
 * {@link shellWord} are two names.
 *
 * Reads `process.platform` at call time rather than at module load, so a
 * caller (and this repo's suite) can exercise either arm on any host.
 */
export function hostShellWord(value: string): string {
  if (UNFENCED.test(value)) return value;
  if (process.platform !== "win32") return shellWord(value);
  const live = UNSUSPENDED_BY_CMD_FENCE.exec(value);
  if (live !== null) throw unfenceableForHostShell(value, live[0]);
  return `"${value}"`;
}

/**
 * One argv as the single command line a host's own shell will run it from:
 * every word fenced by {@link hostShellWord} and joined by the space that
 * shell reads as a word break.
 *
 * The form a command takes when it is handed to something that runs it
 * through the host's shell rather than spawning it as an argv — a hook
 * registration takes one string, not a list. Each word is fenced rather than
 * trusted, because an interpreter path and an install path are values the
 * composer never chose and a space in one is two arguments unfenced.
 *
 * One home for the join, because the composers that reach it are siblings and
 * the quoting rule is this module's to hold: the budget hook's own command
 * line (`budgetHookCommand`, `src/budgetHook.ts`) and a declared hook's
 * (`hookSettings`, `src/claudeCode.ts`) would otherwise spell the separator
 * twice (`.claude/rules/engineering.md`, *The fix lands at the mechanism*). A word this host's shell has no fence for refuses out of here
 * exactly as it does out of {@link hostShellWord}: there is no line to
 * compose that the shell would run as written.
 */
export function hostShellCommand(words: readonly string[]): string {
  return words.map((word) => hostShellWord(word)).join(" ");
}
