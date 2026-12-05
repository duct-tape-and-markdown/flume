/**
 * The `verdict` discriminant more than one of the package's gate modules
 * states — the one a gate carries when it read its judged set and found it
 * empty.
 *
 * One home rather than a spelling per gate: a chain asking "did this gate
 * judge anything?" reads one answer across the package's whole set, and a
 * second spelling beside the next gate is how two of them come to disagree
 * about what a zero sounds like (`.claude/rules/engineering.md`, *The fix
 * lands at the mechanism*). A discriminant the gates of one module share
 * stays with them (`harness/gates.ts`).
 *
 * **This module decides nothing.** Which arm states the zero is each gate's
 * own reading of what it judged; what the zero costs is the chain's
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 */

/**
 * Why a gate that read its judged set and found it empty ruled green: the
 * judge ran and had nothing to rule on. The fact goes here and not on
 * `skipped`, which would claim no judge ran at all (`spec/chain.md`, *What a
 * gate returns*).
 */
export const JUDGED_SET_EMPTY = "judged-set-empty";
