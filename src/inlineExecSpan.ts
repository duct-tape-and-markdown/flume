/**
 * The inline-exec span grammar — the one home for both ends of it: the
 * pattern stage 2 of a render scans a template with, and the composer a
 * prompt argument is built through.
 *
 * **A span is composed here because the grammar is what bounds it.** The
 * command text is delimited by backticks and nothing escapes one, so a value
 * carrying a backtick does not reach `sh` quoted — it ends the match early
 * and a *prefix* of the command runs, which no fence can repair
 * (`shellWord`, `src/shellWord.ts`, is the fence; this is the wall
 * beyond it). A
 * composer that interpolated such a value and handed the result on would
 * substitute a span that reads the wrong thing and resolves cleanly, so the
 * composer refuses instead (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 *
 * The refusal is the composer's rather than the scanner's: by the time a
 * template is scanned the truncation has already happened and the prefix is
 * a legitimate command, indistinguishable from one a prompt author meant.
 */

/**
 * How a template spells an inline-exec span: `` !`cmd` ``, optionally with
 * whitespace after the bang. The command runs to the first backtick, which is
 * the bound {@link inlineExecSpan} refuses against.
 *
 * Global, so a caller scans with `matchAll`, which reads a copy of the
 * pattern, rather than carrying its index across passes.
 */
export const INLINE_EXEC_RE = /!\s*`([^`]+)`/g;

/**
 * Thrown by {@link inlineExecSpan} when the command it was handed carries a
 * byte the grammar cannot carry at any quoting — a backtick, which would end
 * the span early and leave a prefix of the command to run as if it were the
 * whole.
 *
 * `command` is the text as the caller composed it, so a chain whose state
 * root is the offending value sees the path in the message rather than a
 * verdict about it (`.claude/rules/engine-boundary.md`).
 *
 * Raised where a prompt argument is composed, which is a pre-invocation hook:
 * the tick classes that as `render-refused` and the agent is never invoked.
 * Deliberately not a `RenderRefusal` (`src/Prompt.ts`) — that base is for a
 * stage of `renderPrompt`, and this refuses before one runs.
 */
export class UncarryableSpanError extends Error {
  readonly command: string;

  constructor(command: string) {
    super(
      `inline-exec span command carries a backtick, which the span grammar ` +
        `cannot carry at any quoting: ${command}`,
    );
    this.name = "UncarryableSpanError";
    this.command = command;
  }
}

/**
 * One inline-exec span as a prompt carries it, from the command text that is
 * to run — the composer every embedded value passes through, so the grammar's
 * one bound is checked once rather than at each site that interpolates a path
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 *
 * Quote each embedded value with `shellWord` (`src/shellWord.ts`) on the
 * way in: this
 * function takes shell text, as the renderer does, and cannot tell which run
 * of it was meant as one word.
 *
 * @throws {UncarryableSpanError} if `command` carries a backtick.
 */
export function inlineExecSpan(command: string): string {
  if (command.includes("`")) throw new UncarryableSpanError(command);
  return `!\`${command}\``;
}
