/**
 * How a declared value with behavior states the configuration it closed
 * over, so a comparison of it reads that configuration and not only the
 * closure's source (`canonicalRail`, `harness/declaration.ts`).
 *
 * A rail whose value is a function is compared as its source text, which is
 * the one reading two evaluations of a module can share. For a function a
 * consumer typed, that text is the whole of what was declared. For one a
 * **factory** returned — `vitestRunner`, `scriptRunner`, or a consumer's own
 * — it is not: the closure handed back is a single expression in the
 * factory's module, invariant across every option the factory was called
 * with, so which lane the judge runs, what the suite is narrowed to and what
 * a run spawns all read the same text. A factory states the configuration it
 * resolved here, and the fold reads it beside the source.
 *
 * The writer is the package's public surface, because a consumer's own
 * factory is the one runner rail whose statement nothing in this package can
 * make for it; the authoring page is where such a consumer is sent to it.
 * The reader is not, for the reason the key is a symbol: what a statement is
 * folded into, and that it is folded at all, is the comparison's.
 *
 * Keyed by a symbol from the global registry, because the two sides of a
 * rails comparison come from two evaluations of this module: the gate
 * re-loads the committed declaration through `tsImport`, which re-runs the
 * entry and its dependency subgraph (`.claude/rules/platform-facts.md`, *A
 * plain `import()` is pinned; `tsImport` re-reads*; `loadChainModule`,
 * `src/chainLoad.ts`), so a module-scoped symbol would be a different key on
 * each side and every stated configuration would read as none stated — the
 * silent hole this module exists to close (`.claude/rules/engineering.md`,
 * *Loud or nothing*). A registry symbol is one key for every evaluation in
 * the process, and being a symbol it is no part of what the stating value's
 * own callers see.
 */

/** The one key a statement is written and read under. */
const STATEMENT: unique symbol = Symbol.for("flume.harness.railStatement");

/**
 * One value a statement may carry: what the fold reads back faithfully, and
 * nothing else.
 *
 * The alphabet is the fold's own — a primitive, a pattern, a function (read
 * as its source, and its own statement beside it), a list, and a record of
 * the same. What it keeps out is the value whose reading another one shares:
 * a map, a set, a date, a promise or an instance holding its data behind
 * prototype accessors each walks to an empty record, a symbol to nothing at
 * all, and a bigint is a serialization the fold throws on. The statement is
 * the only evidence the comparison has that two configurations of one
 * factory differ, so a value that collapses there is a moved rail read as
 * none (`.claude/rules/engineering.md`, *Loud or nothing*) — which is the
 * reading this type refuses, rather than leaving the fold to take it.
 *
 * The record branch is an index signature, which is TypeScript's own fence
 * for exactly this question: an anonymous object type carries one
 * implicitly, and an interface or a class does not — because such a type may
 * be inhabited by an instance whose data is not its own enumerable
 * properties, which is the collapse above. A consumer stating a shape it
 * declared as an interface spells that shape as a type alias, as `Lane`
 * (`harness/runner.ts`) is spelled.
 */
export type RailStatementValue =
  | string
  | number
  | boolean
  | null
  | RegExp
  | ((...args: never[]) => unknown)
  | readonly RailStatementValue[]
  | RailStatement;

/**
 * What a factory states it resolved: the options it was called with, under
 * the names the consumer typed.
 *
 * A record and not any value at all, because that is what a factory
 * resolved — and because the one reading a reader could not tell apart from
 * an unstated function is nothing stated, which the type refuses rather than
 * a check downstream of it (`.claude/rules/engineering.md`, *Narration is
 * the ladder's bottom rung*). Each value is read by
 * {@link RailStatementValue}'s bound.
 */
export type RailStatement = {
  readonly [key: string]: RailStatementValue | undefined;
};

/** A value carrying a statement, as this module writes and reads one. */
interface Stating {
  readonly [STATEMENT]?: RailStatement;
}

/**
 * State the configuration `value` closed over, handing `value` back for the
 * caller to return.
 *
 * What the configuration may carry is {@link RailStatement}'s, which is the
 * fold's own alphabet: a statement outside it would read as one another
 * configuration shares, and the comparison would pass the rail it moved.
 *
 * Written as `defineProperty` leaves it — not enumerable, not writable — so
 * the statement rides the value without joining what a spread, an
 * `Object.entries` walk or a JSON serialization of it carries: the one reader
 * asks for it by name.
 */
export function statesConfiguration<F extends (...args: never[]) => unknown>(
  value: F,
  configuration: RailStatement,
): F {
  return Object.defineProperty(value, STATEMENT, { value: configuration });
}

/**
 * What `value` states it closed over, or `undefined` for a value that states
 * nothing — which is every function a consumer typed out by hand, and every
 * factory product that declined to state.
 */
export function statedConfiguration(value: object): RailStatement | undefined {
  return (value as Stating)[STATEMENT];
}
