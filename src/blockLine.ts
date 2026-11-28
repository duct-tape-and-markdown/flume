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
 * writer onto a channel whose own reader is a line reader has to refuse at
 * the write, because by the read the bytes are already gone and quoting is
 * not open to it — the channel states one value per line to a consumer that
 * expects the value raw: a guard claim's state root, which its own decode
 * trims (`renderPidClaim`, `src/pidClaim.ts`), and the touched paths a
 * declared gate's command reads a line at a time
 * (`unspellableTouched`, `harness/declaredGates.ts`). A second copy of the
 * predicate beside any of them is how a renderer comes to quote what no
 * reader refuses, or a writer to accept what its reader changes
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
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
  return !/^\s|\s$|[\n\r]/.test(value);
}
