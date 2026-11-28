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
 * What no fence can buy is covered elsewhere: a value the inline-exec span
 * *grammar* cannot carry at any quoting refuses at the composer
 * (`inlineExecSpan`, `src/inlineExecSpan.ts`).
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
 * One word as the shell *this host* offers reads it back — for a command
 * string handed to something that will run it through the host's own shell
 * rather than through the engine's `sh`.
 *
 * Single quotes on posix and double quotes on win32: the two shells differ on
 * which fence suspends interpretation, and a win32 path cannot carry the
 * quote character the double fence would need escaping for. The win32 fence
 * is sound only for a command `cmd.exe` reads — never for one `sh` reads,
 * which is why this form and {@link shellWord} are two names.
 */
export function hostShellWord(value: string): string {
  if (UNFENCED.test(value)) return value;
  return process.platform === "win32" ? `"${value}"` : shellWord(value);
}
