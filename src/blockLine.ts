/**
 * blockLine — the one test of whether a line of block text holds a value as
 * it is.
 *
 * A leaf module on purpose, because three kinds of consumer need the same
 * reading of one string. A renderer has to *spell* a value it was handed
 * whatever that value carries, and quotes it when a line cannot hold it
 * (`oneLinePath`, `src/paths.ts`). A reader of a declaration has to *refuse*
 * one, naming the file to repair, because the render downstream of it states
 * one value per line and nothing can recover what it was handed — a path an
 * entry declares, at the queue read (`DeclaredPath`, `src/PendingSchema.ts`),
 * and a glob a fence declares, at the chain load (`src/chainLoad.ts`). And a
 * value bound for a channel whose own reader is a line reader has to refuse
 * before it is handed over, because by the read the bytes are already gone
 * and quoting is not open to it — the channel states one value per line to a
 * consumer that expects the value raw: the touched paths a declared gate's
 * command reads a line at a time, refused at the write
 * (`unspellableTouched`, `harness/declaredGates.ts`), and the state root a
 * guard claim states on its third line, refused where the roots resolve
 * (`resolveStateDirs`, `src/cliStateDirs.ts`) — one layer the operator typed
 * it at rather than three down at the claim's write, since every verb's work
 * follows that root and the claim's decode trims the line it reads it back
 * off. A second copy of the predicate beside any of them is how a renderer
 * comes to quote what no reader refuses, or a writer to accept what its
 * reader changes (`.claude/rules/engineering.md`, *The fix lands at the
 * mechanism*).
 *
 * It holds no path rule, reads no disk and imports nothing, so every one of
 * those modules reaches it without a cycle — load-bearing, since
 * `src/paths.ts` imports `src/PendingSchema.ts` and a home in either would be
 * a home one of them cannot import.
 */

/**
 * Whether one line of block text holds `value` as it is, so a reader of that
 * line recovers the bytes the writer had.
 *
 * Two ways it does not. A `\n` or `\r` inside the value ends the line early:
 * the reader gets two lines, and neither is the value. And whitespace at
 * either end has nothing to sit against — a line of block text carries no
 * delimiter around what it holds, so the line's own edges are the delimiter.
 * A leading space is indistinguishable from the block's indent and a trailing
 * one from no trailing space at all, and a block writer is free to strip
 * either. Either way the reader recovers a neighbouring value confidently,
 * which is the degradation worth a refusal
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * JS `\s` decides the fringe, so a tab, a vertical tab and U+00A0 are fringe
 * too: each is a byte a reader of one line cannot separate from the line's
 * own shape, and none is one a value that must survive the trip needs.
 */
export function blockLineHolds(value: string): boolean {
  return blockLineOffender(value) === undefined;
}

/**
 * The byte of `value` a line of block text cannot hold, and where it sits —
 * `undefined` exactly when {@link blockLineHolds}, which is defined through
 * this and so cannot come to disagree with it.
 *
 * A refusal whose operator has to repair the value needs the byte named: the
 * two readings this predicate refuses are invisible in a message that quotes
 * the value plainly, a trailing space indistinguishable from none and a break
 * reading as the end of the sentence. So the one place the regex lives hands
 * back what it matched rather than a bare verdict a refusal would then
 * re-derive beside it (`.claude/rules/engineering.md`, *The fix lands at the
 * mechanism*).
 *
 * The leftmost offender, which is the whole of what a repair needs: a value
 * carrying a second one is refused again on the next pass, and a listing of
 * every byte is a report nothing here has a reader for.
 */
export function blockLineOffender(
  value: string,
): { readonly byte: string; readonly index: number } | undefined {
  const found = /^\s|\s$|[\n\r]/.exec(value);
  return found === null ? undefined : { byte: found[0], index: found.index };
}
