/**
 * Minimal chain — the smallest viable Flume chain: one phase, no gates, no
 * fanout, no pending schema.
 *
 * Each tick wakes `notes`, runs one agent invocation, and produces one commit
 * (or zero on bail). The chain hibernates after one tick because `handoff`
 * returns []; wake it again with `flume wake notes` or `flume tick`.
 *
 * This is the same shape as the README Quickstart inline snippet, expanded
 * across lines so each `Phase` field is visible. For multi-phase pipelines,
 * fanout, gates, structured handoff, and the pending-schema surface, read
 * `plan-build-chain.ts` instead.
 *
 * The default export is a **factory** the engine calls with its own API.
 * This chain needs no engine values, so it ignores the parameter — but the
 * factory shape is the contract regardless, and it is why the only import
 * below is `import type`. A chain never imports an engine *value*: that is
 * what would let a second physical engine into the process.
 *
 * Type imports come from `../src/index.ts` — the same public surface a
 * consumer sees as `import type { ... } from "@dtmd/flume"`. The path is
 * relative because this file lives inside the flume repo; in a host repo,
 * swap `../src/index.ts` for the bare specifier `"@dtmd/flume"`. See the
 * trailing block.
 */

import type { Chain, ChainFactory, Phase } from "../src/index.ts";

/**
 * Notes phase — irreducible Phase shape. Each tick appends a dated entry to
 * `notes/journal.md`; nothing else may change (writablePaths confines the
 * commit). No gates: the agent's commit lands as-is. `handoff` returns []
 * so the dispatcher hibernates after one tick.
 */
const notes: Phase = {
  name: "notes",
  description: "Append a dated entry to notes/journal.md.",
  promptPath: "prompts/notes.md",
  concurrency: "singleton",
  writablePaths: ["notes/**"],
  gates: [],
  handoff: () => [],
};

const minimalChain: Chain = {
  phases: [notes],
  humanOnly: [],
};

const factory: ChainFactory = () => ({ chain: minimalChain });

export default factory;

/* --------------------------------------------------------------------------
 * Plugging this into a host repo's `.flume/chain.ts`
 *
 *   1. Copy this file to `<your-repo>/.flume/chain.ts`.
 *
 *   2. Point the import statement above at the bare specifier
 *      `"@dtmd/flume"`, leaving its `import type` clause exactly as this
 *      file spells it — the clause is the file's, and a second copy here
 *      would only go stale against it.
 *
 *   3. Author `.flume/prompts/notes.md` — the agent prompt template. `{{KEY}}`
 *      placeholders are substituted from `Phase.promptArgs` at tick time;
 *      this minimal phase declares none, so the prompt is sent verbatim.
 *
 *   4. Run `pnpm exec flume tick` (or `npx flume tick`).
 *
 * Grow from here: add a second phase, declare gates (`tscGate`, `vitestGate`,
 * `shellGate`, ...) to enforce checks post-commit, switch a phase to
 * `concurrency: "fanout"` once pending entries are partitioned by file
 * overlap, or layer in `parsePendingQueue` / `renderSchemaForPrompt` for
 * plan↔build coordination. See `examples/plan-build-chain.ts` for the loaded
 * shape.
 * -------------------------------------------------------------------------- */
