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

/** A value carrying a statement, as this module writes and reads one. */
interface Stating {
  readonly [STATEMENT]?: object;
}

/**
 * State the configuration `value` closed over, handing `value` back for the
 * caller to return.
 *
 * The configuration is an `object` and not anything: a factory states the
 * options it resolved, and the one value a reader could not tell apart from
 * an unstated function is `undefined`, refused by the type rather than by a
 * check downstream of it (`.claude/rules/engineering.md`, *Narration is the
 * ladder's bottom rung*).
 *
 * Written as `defineProperty` leaves it — not enumerable, not writable — so
 * the statement rides the value without joining what a spread, an
 * `Object.entries` walk or a JSON serialization of it carries: the one reader
 * asks for it by name.
 */
export function statesConfiguration<F extends (...args: never[]) => unknown>(
  value: F,
  configuration: object,
): F {
  return Object.defineProperty(value, STATEMENT, { value: configuration });
}

/**
 * What `value` states it closed over, or `undefined` for a value that states
 * nothing — which is every function a consumer typed out by hand, and every
 * factory product that declined to state.
 */
export function statedConfiguration(value: object): object | undefined {
  return (value as Stating)[STATEMENT];
}
