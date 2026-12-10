/**
 * Chain loading — resolving `<configDir>/chain.ts` into a validated
 * `LoadedChain`: the factory shape, the declaration validations a load
 * refuses on, the CJS-context host refusal, and the default per-tick
 * resolver built over them.
 *
 * spec/chain.md "Chain residency — one chain per `.flume`". Running a tick is
 * not the only reason to resolve a chain: a gate validating a just-committed
 * self-edit and a read-only verb reporting on a repo's chain each need the
 * same resolve-and-refuse, and neither runs a phase. So the load is its own
 * job here rather than a second one appended to the module that runs ticks
 * (`.claude/rules/engineering.md`, *A module is one job*). Which modules hold
 * those loads is the program's answer, never a roll call kept here by hand
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 */

import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

import { tsImport } from "tsx/esm/api";

import type { Agent } from "./Agent.js";
import { blockLineHolds } from "./blockLine.js";
import {
  assertPositiveCount,
  type CountedValue,
  WAVE_WIDTH_FLOOR_REASON,
} from "./counted.js";
// `buildFlumeApi` is a function, not a constant, precisely so this
// import participates safely in the flumeApi cycle — see its docstring.
// flumeApi takes `CjsContextLoadError` back out of this module, and both
// sides touch the imported symbol only inside function bodies, so ESM live
// bindings resolve cleanly.
import {
  buildFlumeApi,
  type FlumeApi,
  type FlumePaths,
} from "./flumeApi.js";
import { validateFrictionDeclaration } from "./friction.js";
import { existsLoud } from "./fsProbe.js";
import { DEFAULT_MAX_ENTRY_DEPTH } from "./PendingSchema.js";
import type { Chain, Phase } from "./Phase.js";
import {
  assertStateRootRelative,
  chainModulePath,
  foreignGlobRefusal,
  namespacedJoin,
} from "./paths.js";

/**
 * What a chain factory returns: the `Chain` plus an optional `agent`
 * override and an optional `forkResolver` (the foundations governor). The
 * per-tick resolver returns this; a rewritten chain.ts changes all three for
 * the next tick.
 *
 * `agent` and `forkResolver` ride the factory's return rather than named
 * module exports because a named export cannot receive the API — leaving
 * them as exports would preserve exactly the resolution path the factory
 * shape removes.
 */
export interface ChainModule {
  chain: Chain;
  agent?: Agent;
  forkResolver?: (repoRoot: string) => (slug: string) => boolean;
}

/**
 * What a *load* answers: the factory's return plus the declarations the load
 * evaluated on the way through. A chain declares how to compute a worktree
 * base, not a base, so the string is the load's answer and no factory can
 * supply it — hence a type of its own rather than an optional field on
 * `ChainModule`, which a factory could fill and have dropped.
 *
 * `worktreesBase` is required and nullable, not optional: the field is the
 * load's report of what the chain declared, so a loader that never evaluated
 * the declaration cannot typecheck as one that found none (spec/worktrees.md,
 * *Placement — the worktree base*).
 */
export interface LoadedChain extends ChainModule {
  /** `Chain.worktreesBase` evaluated, or `undefined` where none is declared. */
  worktreesBase: string | undefined;
}

/**
 * What `.flume/chain.ts` default-exports: a factory the
 * engine calls with its own surface. The chain imports no engine *value*, so
 * a second physical engine in one process is unreachable rather than merely
 * detected.
 */
export type ChainFactory = (api: FlumeApi) => ChainModule;

/**
 * Validate a declared `Chain.pendingDir` (spec/pending.md "The pending
 * queue"): must be relative and must resolve inside the state root, same
 * idiom as `Chain.friction`. Undeclared is a strict no-op — the dispatcher
 * falls back to `plan/pending`.
 */
function validatePendingDirDeclaration(chain: Chain): void {
  if (chain.pendingDir === undefined) return;
  assertStateRootRelative(
    "pendingDir",
    chain.pendingDir,
    'directory path (e.g. "plan/pending")',
  );
}

/**
 * Evaluate a chain's declared worktree base (spec/worktrees.md, *Placement —
 * the worktree base*): `Chain.worktreesBase` is how to
 * compute a base, not a base, so the engine runs it **once per chain load**
 * against the roots it resolved and carries the string from there. Every
 * reader — creation, the per-wave stale-slug removal, the startup sweep, a
 * gate's differential checkout — takes it through `worktreesBase`
 * (`src/paths.ts`), which is also where an operator's `FLUME_WORKTREES_DIR`
 * outranks it. Undeclared is a strict no-op.
 *
 * A value that is not a non-empty absolute path refuses the chain here
 * rather than scattering worktrees somewhere no sweep reads
 * (`.claude/rules/engineering.md`, *Loud or nothing*): nothing resolves a
 * relative base, because a tick runs at the repo root and a gate runs inside
 * a worktree, so the same relative value would name two different places.
 *
 * Reached from `loadChainModule` and nowhere else, so the refusal lands where
 * every other declaration's does: `chainLoadGate` validates through that same
 * load, so the commit that declares an unusable base reds its own gate
 * instead of leaving the next tick to mount nothing.
 */
function resolveWorktreesBaseDeclaration(
  chain: Chain,
  paths: FlumePaths,
): string | undefined {
  if (chain.worktreesBase === undefined) return undefined;
  const value = chain.worktreesBase(paths);
  if (typeof value !== "string" || value === "") {
    throw new Error(
      `chain's worktreesBase(paths) returned ${JSON.stringify(value)}; ` +
        `Chain.worktreesBase must return a non-empty absolute directory path ` +
        `(e.g. join(paths.repoRoot, "..", "flume-worktrees"))`,
    );
  }
  if (!isAbsolute(value)) {
    throw new Error(
      `chain's worktreesBase(paths) returned the relative path '${value}'; ` +
        `Chain.worktreesBase must return an absolute directory path — a tick ` +
        `and a gate run from different working directories, so a relative base ` +
        `names a different place at each`,
    );
  }
  return value;
}

/**
 * Validate the declarations whose out-of-range value is a run that cannot
 * happen. Each counts a thing a tick must have at least one of, so each is a
 * positive integer: the value counts processes, slots, commits, or generations
 * of a queue entry, and `1.5` of any of them is not a budget anyone declared
 * on purpose. Refused here, at the load, rather than at the boundary where the
 * symptom appears (`.claude/rules/engineering.md`, *Loud or nothing*); the
 * predicate and the sentence are `assertPositiveCount` (`src/counted.ts`),
 * shared with the construction argument that stands in for one of these
 * fields when a chain declares none.
 *
 * - `supervisorPolicy.maxTicks` is how many `flume tick` children the
 *   supervisor holds at once (`src/Phase.ts`), and a supervisor that may hold
 *   none can never start one — the run would report the flags still standing
 *   as an orphaned baton and stop having done nothing.
 * - `supervisorPolicy.maxParallel` is the fanout wave's width
 *   (spec/worktrees.md, *Fanout and worktrees — provisioning, isolation,
 *   teardown*), and `WAVE_WIDTH_FLOOR_REASON` (`src/counted.ts`) is why one
 *   is its floor: the slot fill reads a pickable set that was ready, takes
 *   none of it, and every tick of the run reports an untouched queue as a
 *   quiet no-op until the budget is spent. A fraction is the same defect one
 *   rung quieter — `1.5` opens one slot and the declared width is simply
 *   gone.
 * - `supervisorPolicy.mergeBatch` is how many finished spans one merge
 *   carries (spec/worktrees.md, *Batched merges*), and a merge that may carry
 *   none ships nothing. Clamping it instead would be the silent degradation
 *   the same posture refuses: a chain that asked for a batch and got the
 *   serial carry reads as a correct loop.
 *
 * - `maxEntryDepth` is how deep a chain of `parent` links the pending queue
 *   may carry (spec/pending.md, *The queue is a forest*), and a cap below one
 *   admits no entry at all: every entry is at least a root, so the next queue
 *   read would refuse the whole directory.
 *
 * Undeclared is a strict no-op for each — `superviseLoop` falls back to
 * `DEFAULT_MAX_TICKS` (`src/loopSupervisor.ts`), the merge to
 * `DEFAULT_MERGE_BATCH` (`src/gateBatch.ts`), which together are the serial
 * loop, the wave to whatever the embedder passed as
 * `DispatcherOptions.maxParallel` (`src/Dispatcher.ts`) — refused there, at
 * construction, on this same range, so neither half of the width can reach a
 * wave as a zero — and every queue parse to `DEFAULT_MAX_ENTRY_DEPTH`
 * (`src/PendingSchema.ts`).
 *
 * The other knobs in the supervisor block are deliberately not checked beside
 * these: each of those degrades to something an operator can read off a run —
 * a `tickTimeoutMs` of zero aborts the invocation it bounds and the tick
 * records the abort — and the engine validates only what its mechanics consume
 * (`.claude/rules/engine-boundary.md`, *Capability vs convention*).
 */
function validateCountedDeclarations(chain: Chain): void {
  const counted: CountedValue[] = [
    {
      field: "supervisorPolicy.maxTicks",
      value: chain.supervisorPolicy?.maxTicks,
      why:
        `it is how many flume tick children the loop supervisor holds at ` +
        `once, and a supervisor that may hold none can never run one`,
      omitted: "one (the serial loop)",
    },
    {
      field: "supervisorPolicy.maxParallel",
      value: chain.supervisorPolicy?.maxParallel,
      why: WAVE_WIDTH_FLOOR_REASON,
      omitted:
        `the width the embedder passed the dispatcher, which is four under ` +
        `the CLI`,
    },
    {
      field: "supervisorPolicy.mergeBatch",
      value: chain.supervisorPolicy?.mergeBatch,
      why:
        `it is how many finished spans one merge carries, and a merge that ` +
        `may carry none can never ship one`,
      omitted: "one (the serial loop)",
    },
    {
      field: "maxEntryDepth",
      value: chain.maxEntryDepth,
      why:
        `it is how deep a chain of entry parents the queue may carry, and a ` +
        `cap below one admits no entry at all`,
      omitted: `${DEFAULT_MAX_ENTRY_DEPTH} (goal, epic, work, step)`,
    },
  ];
  for (const declared of counted) {
    assertPositiveCount("chain declares", declared);
  }
}

/**
 * One decidable dead-declaration shape a phase can carry: a field, and the
 * declaration on the same phase that arms it. Split so a roster line states
 * the shape rather than spelling a branch per field — whether the field is
 * there at all, whether what reaches it is, and the prose halves of the
 * refusal.
 */
interface DeadDeclaration {
  /**
   * Whether the phase declared the field — presence, never value. A field
   * nothing on this phase can reach governs nothing whatever it is set to,
   * so `false` is as dead as `true` and `[]` as dead as a glob.
   */
  readonly declared: (phase: Phase) => boolean;
  /** Whether the declaration that makes the field reachable is present. */
  readonly live: (phase: Phase) => boolean;
  /** What disarms it and where it is consulted, after the phase name. */
  readonly dead: (phase: Phase) => string;
  /** The two ways out: arm the field, or drop it. */
  readonly fix: (phase: Phase) => string;
}

/**
 * A roster line for a field only a fanout wave consults, and so dead on a
 * `singleton` phase. `consult` names where the engine reads it and why a
 * singleton tick never reaches that read.
 */
function fanoutOnly(
  field: string,
  declared: (phase: Phase) => boolean,
  consult: string,
): DeadDeclaration {
  return {
    declared,
    live: (phase) => phase.concurrency === "fanout",
    dead: (phase) =>
      `declares ${field} on a concurrency: ${phase.concurrency} phase; ` +
      `${field} is ${consult}, so it governs nothing here`,
    fix: (phase) =>
      `Set concurrency: "fanout" on '${phase.name}', or remove ${field}.`,
  };
}

/**
 * The decidable dead-declaration shapes a phase can carry (spec/chain.md,
 * *A dead declaration is refused at load*): a chain field whose only
 * consumer is statically unreachable from the rest of the same declaration.
 * Each is checkable from the declaration alone, no tick required, so the
 * loader — not a tick — refuses it. One roster, so the deadness of a field
 * is stated once, at the door that enforces it, rather than asserted in the
 * field's own doc comment where nothing holds it
 * (`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*).
 *
 * `phase.entryChannelPaths` is armed by a flag rather than by a
 * concurrency: it is only consulted on a scoped tick
 * (`phase.scopeWritesToEntry === true`), and declared without the flag it
 * governs nothing. Emptiness doesn't matter there — `[]` on a scoped phase
 * is live, it just adds no extra globs.
 *
 * Each remaining line names a field only a wave consults, with the consumer
 * it is dead against on a singleton. `scopeWritesToEntry` reaches
 * `entryWriteScope` (`src/paths.ts`), which answers `undefined` before it
 * reads the flag when no entry is assigned, and a singleton tick is assigned
 * none. `shouldRefill` reaches a wave's refill read (`spec/worktrees.md`,
 * *A refill asks the chain*), and a singleton never refills. `shipped`
 * reaches the merge stage (`src/waveMerge.ts`), which classifies an assigned
 * entry's tags, and a singleton carries no entry to classify.
 */
const DEAD_PHASE_DECLARATIONS: readonly DeadDeclaration[] = [
  {
    declared: (phase) => phase.entryChannelPaths !== undefined,
    live: (phase) => phase.scopeWritesToEntry === true,
    dead: () =>
      `declares entryChannelPaths without scopeWritesToEntry: true; ` +
      `entryChannelPaths is only consulted on a scoped tick, so it governs ` +
      `nothing here`,
    fix: (phase) =>
      `Set scopeWritesToEntry: true on '${phase.name}', or remove ` +
      `entryChannelPaths.`,
  },
  fanoutOnly(
    "scopeWritesToEntry",
    (phase) => phase.scopeWritesToEntry !== undefined,
    `only consulted where a tick's write allowance narrows to its assigned ` +
      `entry, and a singleton tick is assigned none — its allowance is the ` +
      `phase's writablePaths either way`,
  ),
  fanoutOnly(
    "shouldRefill",
    (phase) => phase.shouldRefill !== undefined,
    `only consulted at a fanout wave's refill read, and a singleton never ` +
      `refills — one tick, one scope, nothing to pull`,
  ),
  fanoutOnly(
    "shipped",
    (phase) => phase.shipped !== undefined,
    `only consulted over a merged span, to name which of the assigned ` +
      `entry's tags leave the queue, and a singleton carries no entry to ` +
      `classify`,
  ),
];

/** Refuse the first dead declaration any phase carries, by its roster line. */
function validateNoDeadDeclarations(chain: Chain): void {
  for (const phase of chain.phases) {
    for (const shape of DEAD_PHASE_DECLARATIONS) {
      if (!shape.declared(phase) || shape.live(phase)) continue;
      throw new Error(
        `phase '${phase.name}' ${shape.dead(phase)}. ${shape.fix(phase)}`,
      );
    }
  }
}

/**
 * The refusal a glob earns that no line of the harness block can hold as it
 * is (spec/prompt.md, *The harness block*), or `undefined` for one a line
 * holds.
 *
 * The block states a fence one glob per line — `  - <glob>` — and must state
 * exactly the globs the guard enforces, so it can neither quote nor escape
 * what it was handed. A glob carrying `\n` or `\r` therefore renders as two
 * fence lines, the second of which nothing enforces. One carrying whitespace
 * at either end renders as a line the reader cannot recover it from: the
 * block's indent absorbs a leading space and nothing shows a trailing one.
 * Either way the tick reads a fence naming a glob the guard does not hold,
 * while the glob it does hold compiles (`globToRegex`, `src/paths.ts`) to one
 * matching no path git ever reports — so every write the tick makes lands
 * outside its own fence, and the fence it was shown would have admitted them.
 *
 * `blockLineHolds` (`src/blockLine.ts`) is the test, the one the queue read's
 * `DeclaredPath` (`src/PendingSchema.ts`) refuses a declared path over and
 * the one `oneLinePath` (`src/paths.ts`) quotes a reported path over; a
 * second copy here is how a load comes to refuse what no renderer would have
 * quoted (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 * The sentence sits at this load rather than beside `foreignGlobRefusal`
 * (`src/paths.ts`), where the matcher's own facts live, because what the
 * block does with such a glob is this site's spec cite and no matcher's
 * fact — a second refuser over the same predicate moves it.
 */
function unspellableGlobRefusal(glob: string): string | undefined {
  if (blockLineHolds(glob)) return undefined;
  return (
    `${JSON.stringify(glob)} carries a line break or whitespace at either ` +
    `end, and the harness block states a fence one glob per line: this one ` +
    `renders as a line the tick reads back as a different glob — a break as ` +
    `a second line nothing enforces, a fringe space as a line the block's ` +
    `indent absorbs. The glob the guard enforces is the declared spelling, ` +
    `which matches no path git reports. Spell it as one line, with no ` +
    `leading or trailing whitespace.`
  );
}

/**
 * Refuse a declared glob the engine's own surfaces cannot carry: one written
 * in a dialect this engine does not read, and one no line of the fence it
 * will be rendered on can hold ({@link unspellableGlobRefusal}). Both are
 * decidable from the declaration alone, and both leave a fence that enforces
 * something other than what its author wrote, so both are refused here rather
 * than at the tick that reads the fence.
 *
 * **The dialect** (spec/pending.md, *The entry-scoped write guard is opt-in,
 * and off by default*). Every glob list a chain declares is matched by `matchesAny`
 * (`src/paths.ts`) — regex specials escaped, `*` and `**` the only wildcards
 * — so a leading `!` or a `{…,…}` alternation compiles to a literal and the
 * glob matches nothing any commit will ever touch. What the spelling means
 * where it came from, and what this matcher does with it instead, is the
 * dialect's own fact and lives with the matcher (`foreignGlobRefusal`);
 * which field held the glob is this site's, so that is all this site
 * prefixes.
 *
 * Refused here, at the load, because the symptom otherwise is not a failure
 * at all: the author who wrote `!src/vendor/**` to carve an exception gets a
 * fence that silently admits nothing, and the paths they believed excluded
 * are excluded only by accident of what else the list happens to spell
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * **Every list the chain declares as globs, not the fence alone.** The write
 * guard matches `writablePaths ∪ entryChannelPaths`, so a dialect mistake in
 * either half degrades the same fence; and `supervisorPolicy.partitionIgnore`
 * is read by the same matcher to narrow the fanout collision set, so a
 * foreign spelling there ignores nothing and every wave serializes on a path
 * the author declared shared — a slower loop that reports as a correct one.
 * A list the engine reads by a different rule (a phase name, a literal
 * directory) is not here: this refusal follows the matcher, never the shape
 * of the value.
 *
 * **The line, for the lists the harness block renders.** `rendered` is that
 * fact per list: the fence a tick is shown states `writablePaths` and —
 * where the phase narrows — `entryChannelPaths`, so a glob either of them
 * cannot spell on one line is refused too. `partitionIgnore` reaches no
 * rendering, so a line's shape is nothing it has to clear, and the engine
 * validates only what its mechanics consume
 * (`.claude/rules/engine-boundary.md`, *Capability vs convention*). Both
 * refusals take the same walk over the same lists, so a list added to either
 * field inherits whichever of them its rendering earns rather than being the
 * one that was forgotten.
 */
function validateDeclaredGlobs(chain: Chain): void {
  const lists: { field: string; globs: string[]; rendered: boolean }[] = [
    ...chain.phases.flatMap((phase) => [
      {
        field: `phase '${phase.name}' declares the writablePaths`,
        globs: phase.writablePaths,
        rendered: true,
      },
      {
        // Rendered on a scoped tick, which is the only tick that reaches a
        // declared channel at all: a channel without `scopeWritesToEntry` is
        // already refused above, so a list that gets here is one the
        // effective fence states.
        field: `phase '${phase.name}' declares the entryChannelPaths`,
        globs: phase.entryChannelPaths ?? [],
        rendered: true,
      },
    ]),
    {
      field: "the chain declares the supervisorPolicy.partitionIgnore",
      globs: chain.supervisorPolicy?.partitionIgnore ?? [],
      rendered: false,
    },
  ];
  for (const { field, globs, rendered } of lists) {
    for (const glob of globs) {
      const refusal =
        foreignGlobRefusal(glob) ??
        (rendered ? unspellableGlobRefusal(glob) : undefined);
      if (refusal) throw new Error(`${field} glob ${refusal}`);
    }
  }
}

/**
 * tsx refusing the chain because the host repo's `package.json` (or one
 * beside `.flume/chain.ts`) lacks `"type": "module"`
 * (`.claude/rules/platform-facts.md`, *tsx decides a module's interop shape
 * from the nearest `package.json` `type`*). The shapes
 * `isCjsContextLoadFailure` matches — four, each empirical, none inferred:
 *
 * - tsx 4.21 falls through to a CJS parse of the compiled output and Node's
 *   CJS loader rejects the `import`/`export` syntax outright.
 * - tsx 4.23 instead fails resolution one step earlier,
 *   `ERR_MODULE_NOT_FOUND` against a path carrying its internal `tsImport`
 *   `?namespace=` query. That query reaches the message in either spelling —
 *   literal where the resolver reports the specifier as written,
 *   percent-encoded where it round-tripped the specifier through a URL first
 *   — and a win32 host reported the literal one, so both are matched.
 * - A top-level await in the chain itself never reaches the loader at all: a
 *   CJS context compiles under esbuild's `cjs` output format, which carries
 *   no top-level await, so the transform refuses first, with a TransformError
 *   naming the file that holds the await and the format that cannot hold it.
 *   Keyed on the format rather than on the await: every refusal esbuild
 *   raises under `cjs` is the same host misconfiguration with the same fix.
 * - A top-level await in a module the chain imports is refused a stage
 *   later, by the CJS loader that requires it: `ERR_REQUIRE_ASYNC_MODULE`.
 *
 * Declining to support CJS-context hosts; this class exists only so
 * `loadChainModule`'s caller can refuse with a fix instead of relaying any of
 * those raw shapes as a stack trace.
 */
export class CjsContextLoadError extends Error {
  constructor(chainPath: string, cause: Error) {
    super(
      `${chainPath} failed to load: tsx can't load it as a module — the ` +
        `parse, the resolution, or the transform refused it. Fix: add ` +
        `"type": "module" to this repo's package.json ` +
        `(or one beside .flume/chain.ts). Flume does not support a ` +
        `CJS-context host otherwise. (raw loader error, for debugging: ` +
        `${cause.message})`,
    );
    this.name = "CjsContextLoadError";
  }
}

const CJS_CONTEXT_IMPORT_OUTSIDE_MODULE =
  /Cannot use import statement outside a module/;
const CJS_CONTEXT_NAMESPACE_QUERY = /(?:\?|%3F)namespace(?:=|%3D)/i;
const CJS_CONTEXT_OUTPUT_FORMAT = /the "cjs" output format/;

/**
 * Empirical match only — never a false positive at the cost of missing
 * a shape: a genuinely missing dependency (a bare `ERR_MODULE_NOT_FOUND`
 * with no `tsImport` namespace query in the path) and a transform that
 * failed on anything else (a syntax error in the chain) must keep surfacing
 * as themselves, unshadowed by this refusal.
 *
 * Two arms read English, the sanctioned divergence
 * `.claude/rules/engine-boundary.md`, *Told, not inferred* names: Node's CJS
 * parse rejection and esbuild's TransformError each arrive with no `code`
 * and no structured field naming the cause — measured on tsx 4.21, where the
 * transform failure carries `name` and nothing else — so the message is the
 * only thing there is to read. The other two arms key on a code, and the
 * namespace arm reads the message only after its code has already narrowed
 * the field.
 */
function isCjsContextLoadFailure(err: unknown): err is Error {
  if (!(err instanceof Error)) return false;
  if (CJS_CONTEXT_IMPORT_OUTSIDE_MODULE.test(err.message)) return true;
  if (CJS_CONTEXT_OUTPUT_FORMAT.test(err.message)) return true;
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "ERR_REQUIRE_ASYNC_MODULE") return true;
  return (
    code === "ERR_MODULE_NOT_FOUND" &&
    CJS_CONTEXT_NAMESPACE_QUERY.test(err.message)
  );
}

/**
 * Evaluate a TypeScript module at an absolute path and answer its **default
 * export**, through the one loader the runtime trusts — the engine's own
 * `tsImport` call, its CJS-context refusal, and the interop fold that makes
 * tsx's two shapes one answer.
 *
 * Reported on `FlumeApi` (`src/flumeApi.ts`) because the engine is the only
 * holder of all three: a chain that must read a committed module of its own —
 * a declaration a gate judges, a policy file a phase reads — would otherwise
 * resolve a second `tsx`, spell the interop fold again, and relay the
 * CJS-context failure as a stack trace (`.claude/rules/engineering.md`, *A
 * fact the engine holds is reported, never rediscovered*). What the module
 * *means* stays the caller's: this answers a value and validates nothing,
 * which is why {@link loadChainModule} below is the chain-shaped reader over
 * it rather than a second loader beside it.
 *
 * `absent` is the caller's own refusal for a path that is not there, because
 * what to create is the caller's fact and not this loader's. Absence is the
 * only silent reading: `existsLoud` (`src/fsProbe.ts`) throws on any other
 * stat failure rather than reporting absence, so a module that is present
 * but unreachable — a symlink loop, a permission-denied directory — names
 * that failure instead of telling the operator to create a file they are
 * looking at.
 */
export async function loadModuleDefault(
  path: string,
  absent: string,
): Promise<unknown> {
  // win32 MAX_PATH: the single fix point for this check, because every path
  // into a module loaded here runs this probe first. namespacedJoin
  // (src/paths.ts) is the shared idiom.
  if (!existsLoud(namespacedJoin(path))) throw new Error(absent);
  let ns: Record<string, unknown>;
  try {
    ns = (await tsImport(
      pathToFileURL(path).href,
      import.meta.url,
    )) as Record<string, unknown>;
  } catch (err) {
    if (isCjsContextLoadFailure(err)) {
      throw new CjsContextLoadError(path, err);
    }
    throw err;
  }

  // `tsImport` hands the module back in either shape — `__esModule` set with
  // the default under a second `default`, or the value as `ns.default`
  // directly — and which one is not read off the module in hand
  // (`.claude/rules/platform-facts.md`, *tsx decides a module's interop shape
  // from the nearest `package.json` `type`*). Both are normalized here
  // because keying on one would refuse a module the other spelling loads
  // fine.
  const d = ns.default as Record<string, unknown> | undefined;
  const interop =
    !!d &&
    (d as { __esModule?: boolean }).__esModule === true &&
    "default" in d;
  return interop ? d!.default : d;
}

/**
 * Load + normalize + validate a chain module from an absolute `chain.ts`
 * path. Throws on a missing file, a compile/syntax error, or a module that is
 * not the factory shape: a default export that is not a function, or a
 * factory whose return carries no `chain` with a `phases[]` array.
 *
 * This is the single load+validate path the runtime trusts: a gate's
 * validation load and a tick's own resolution refuse on exactly the same
 * shapes, so a `chain.ts` that clears the gate is one the next process can
 * run. A second load+validate spelled beside this one is a self-edit reverted
 * on a rule this path does not hold, or shipped past one it does.
 *
 * tsImport (tsx/esm/api) compiles the .ts source in-process so the published
 * dist/src/cli.js can resolve consumer chain.ts files without a node loader flag
 * (plain `await import()` would fail: node refuses .ts under node_modules,
 * and consumer .flume/chain.ts is a .ts file regardless of where flume lives).
 *
 * Why a rewritten chain.ts governs the *next* tick is the contract's own
 * reasoning and is argued nowhere here (spec/chain.md, *Chain resolution is
 * per-tick, and the tick is a fresh process*): a tick's freshness rests on
 * being a new process, never on what a second load in one process answers.
 *
 * What a second load *does* answer is this function's fact, so it is stated
 * here and pointed at from the callers that lean on it; what `tsImport`
 * itself does on a second call, and under which manifest, is the loader's
 * fact and lives with it (`.claude/rules/platform-facts.md`, *A plain
 * `import()` is pinned; `tsImport` re-reads*). Two legs refuse on every call,
 * so a live process sees a chain that stopped being loadable: the absence
 * probe in {@link loadModuleDefault}, and the re-transform of chain.ts
 * itself — a deleted or no-longer-compiling chain.ts refuses here rather
 * than answering an earlier load. And beneath the `"type": "module"`
 * manifest that is the one shape the package supports
 * ({@link CjsContextLoadError}), a chain.ts that still compiles answers the
 * file as it is on disk now. So no caller treats a second load as a
 * re-resolution: the factory below is re-applied on every call that
 * completes, whatever the manifest, which is what a caller counting
 * resolutions reads, and a caller that needs the bytes a *commit* holds
 * reads them at a path this process has not loaded.
 */
export async function loadChainModule(
  paths: FlumePaths,
): Promise<LoadedChain> {
  // The chain lives at `<configDir>/chain.ts` and nowhere else (spec/chain.md
  // "Chain residency — one chain per `.flume`"), so the file to load is
  // computed from the roots the factory will receive rather than passed
  // beside them — a second parameter could only disagree with
  // `paths.configDir`. `chainModulePath` (src/paths.ts) is that computation,
  // shared with the sibling surface that names the same file:
  // `chainLoadGate`'s touched-path key.
  const path = chainModulePath(paths.configDir);
  const factory = (await loadModuleDefault(
    path,
    `chain config not found at ${path}; create .flume/chain.ts that ` +
      `default-exports a chain factory: (api) => ({ chain }).`,
  )) as ChainFactory | undefined;

  // A non-function default export is refused, never accepted as the older
  // `Chain` object the factory replaced. A silent fallback would readmit the
  // very thing the factory shape removes — a chain resolving engine values
  // through its own import, and with them a second physical engine.
  if (typeof factory !== "function") {
    throw new Error(
      `${path} must default-export a chain factory: (api) => ({ chain }). ` +
        `Default-exporting a Chain object is the pre-0.10 shape — wrap it in a ` +
        `factory and take engine values from the parameter instead of importing ` +
        `them (see docs/MIGRATING-0.10.md § 2).`,
    );
  }

  // The one factory-application seam. The roots go in by reference, so
  // `api.paths` is the dispatcher's own resolved answer rather than a copy
  // the chain would otherwise rebuild from `process.env`.
  const module = factory(buildFlumeApi(paths)) as ChainModule | undefined;

  // A returned thenable means an async factory: the factory shape is
  // synchronous, and awaiting here would silently accept a shape the
  // contract does not carry. Name it rather than failing later on `chain.phases`.
  if (module && typeof (module as { then?: unknown }).then === "function") {
    throw new Error(
      `${path}'s chain factory returned a Promise; the factory must be synchronous. ` +
        `Do async work inside a phase hook (setupWorktree, gates), not at chain build time.`,
    );
  }

  const chain = module?.chain;
  if (!chain || !Array.isArray((chain as { phases?: unknown }).phases)) {
    throw new Error(
      `${path}'s chain factory must return { chain } where chain has a phases[] array`,
    );
  }
  validateFrictionDeclaration(chain);
  validatePendingDirDeclaration(chain);
  validateCountedDeclarations(chain);
  validateNoDeadDeclarations(chain);
  validateDeclaredGlobs(chain);
  // The last declaration this load decides, and the only one whose check is
  // also its answer: evaluating `Chain.worktreesBase` is what refuses an
  // unusable base, so the value rides the loaded module from here and no
  // reader runs chain code a second time to get it (spec/worktrees.md,
  // *Placement — the worktree base*: the base is resolved once).
  const result: LoadedChain = {
    chain,
    worktreesBase: resolveWorktreesBaseDeclaration(chain, paths),
  };
  if (module.agent) result.agent = module.agent;
  if (module.forkResolver) result.forkResolver = module.forkResolver;
  return result;
}

/**
 * Build the default per-tick chain resolver: load `<configDir>/chain.ts` via
 * `loadChainModule`, once per call. No memoization: each `flume tick` is a
 * fresh process, so there is exactly one resolution per process and
 * nothing to memoize across — cost is one small `tsImport` per tick,
 * dominated by orders of magnitude by the agent invocation.
 *
 * Injecting `DispatcherOptions.chainLoader` replaces this wholesale — the
 * in-process unit-test seam (tests call `tick()` directly, no subprocess).
 */
export function diskChainLoader(
  paths: FlumePaths,
): () => Promise<LoadedChain> {
  return () => loadChainModule(paths);
}
