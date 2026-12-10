/**
 * builtinGates — the gates everyone reaches for. Lifted from
 * `examples/plan-build-chain.ts` once their shape stabilized.
 *
 * The set is intentionally small. `shellGate` is the escape hatch for any
 * project-specific check; promote new gates here only when ≥2 chains want them.
 */

import { relative } from "node:path";

import type {
  BatchGateContext,
  BatchingGate,
  GateContext,
  GateResult,
  GatePhase,
  GateSite,
  SingleSpanGate,
} from "./Gate.js";
import type { Phase } from "./Phase.js";
import { EntryClaimStore, entryClaimSlug } from "./entryClaims.js";
// `chainLoadGate` validates through the exact load path the runtime uses, so
// the gate's verdict can never disagree with what the next tick's resolution
// would do.
import { loadChainModule } from "./chainLoad.js";
import {
  chainModulePath,
  gitPath,
  matchesAny,
  oneLinePath,
  queueFenceViolations,
} from "./paths.js";
import { readGatedQueue } from "./pendingLedger.js";
import { execFileWithShimRetry } from "./spawnShim.js";
import {
  entryTagFromFileName,
  parsePendingQueue,
  type EntryExtension,
  type PendingEntry,
} from "./PendingSchema.js";
import { thrownMessage } from "./thrown.js";

/**
 * What one run of a `shellGate` command produced, as that gate's declared
 * reader reads it ({@link ShellGateReader}).
 *
 * The two streams are kept apart rather than folded together, because a
 * reader is handed the document its command wrote and a fold would leave it
 * parsing whatever the command's diagnostics happened to interleave into it.
 *
 * `status` is the status the child exited with, `0` included: a run a reader
 * is handed always reached an exit, since a child that reported none wrote
 * nothing to rule on and is {@link shellGate}'s own failure before any reader
 * is asked.
 */
export interface ShellGateRun {
  /** Everything the command wrote to stdout, verbatim. */
  readonly stdout: string;
  /** Everything it wrote to stderr, verbatim. */
  readonly stderr: string;
  /** The status it exited with — `0` for a command that succeeded. */
  readonly status: number;
  /** The tree it ran in, which is the gate's own `cwd` ({@link GateSite}). */
  readonly cwd: string;
}

/**
 * How a command's own output answers for it: a function over the run,
 * returning the result the gate reports.
 *
 * What it returns is the verdict whole — `ok`, the `message`, and whichever of
 * `verdict`, `failingFiles`, `skipped` and `blamesSpan` it states
 * ({@link GateResult}). The exit status is a fact on {@link ShellGateRun} for
 * the reader to weigh, never a second verdict the engine holds beside the one
 * the reader returned (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*).
 */
export type ShellGateReader = (run: ShellGateRun) => GateResult;

/**
 * Inputs for `shellGate`. The gate spawns `cmd` with `args` in the
 * worktree's cwd; non-zero exit = fail unless a `read` says otherwise.
 * `failHint` is the message surfaced to the dispatcher on failure (and
 * embedded in the next agent prompt's gate-failure context).
 */
export interface ShellGateOptions {
  name: string;
  when: GatePhase;
  cmd: string;
  args: string[];
  /** Maximum bytes captured from stdout+stderr. Default 16 MiB. */
  maxBuffer?: number;
  /** Hint surfaced when the gate fails. Defaults to "<name> failed". */
  failHint?: string;
  /**
   * Merged over `process.env` for the spawned command. Lets a chain inject
   * or override a var (e.g. a test-only flag, a scrubbed secret) without
   * hand-forking `shellGate` to rebuild its exec plumbing. Omit-behavior is
   * pinned by tests/Gate.test.ts's "omitting env leaves the spawned
   * environment untouched (no forced var leaks in)" case.
   */
  env?: Record<string, string>;
  /**
   * How this command's output answers for it. Absent, the gate reports the
   * exit status alone: non-zero is a failure and the captured output rides as
   * `details`, which is the whole verdict a command line on its own can give.
   *
   * Declared, what the reader returns is the gate's result, so a command that
   * reports what it found can name the files it blames, say it ran nothing,
   * or withhold the blame from the span — none of which an exit status can
   * spell. A reader that throws is a gate that failed, as any gate's throw is
   * (`src/gateRun.ts`).
   */
  read?: ShellGateReader;
}

/**
 * `opts`'s reader over `run`, or `undefined` where the options declared none
 * and the exit status is the whole verdict.
 *
 * `details` falls back to what the command wrote, because the output is a
 * fact the engine captured and the tree it was captured in is gone by the
 * time anyone reads the verdict (`.claude/rules/engineering.md`, *A fact the
 * engine holds is reported, never rediscovered*). A reader that distilled
 * that output says so by stating the field, and nothing overwrites it.
 */
function readRun(
  opts: ShellGateOptions,
  run: ShellGateRun,
): GateResult | undefined {
  if (opts.read === undefined) return undefined;
  const result = opts.read(run);
  const output = run.stdout + run.stderr;
  return result.details === undefined && output !== ""
    ? { ...result, details: output }
    : result;
}

/**
 * Generic gate that shells out and reports green/fail by exit code, or by
 * whatever its declared `read` makes of the output
 * ({@link ShellGateOptions.read}). Captures stdout+stderr up to `maxBuffer`
 * (default 16 MiB) and surfaces them as `GateResult.details` so the
 * dispatcher can route them to the logger or back to the agent as context on
 * the next tick.
 *
 * **It declares `batches: true`** (spec/worktrees.md, *Batched merges*). The
 * declaration is withheld from a gate that would read a batch's facts as one
 * entry's, and this gate reads no span fact at all: the verdict is one
 * command's own answer, and the only thing it takes off its context is `cwd` —
 * the tree the merge left behind, which is one tree however many spans were
 * picked into it. Hence `run`'s parameter is {@link GateSite}, the half of a
 * gate's input that holds at either width, so the absence of a span read is
 * the signature rather than a claim in prose. Without the declaration a chain
 * raising `supervisorPolicy.mergeBatch` over a phase gated by `tscGate` or
 * `vitestGate` — the ordinary case, and the one where a per-merge suite run
 * is the whole saving — would silently stay at a span per merge
 * (`mergeBatchWidth`, `src/gateBatch.ts`).
 */
export function shellGate(opts: ShellGateOptions): BatchingGate {
  return {
    name: opts.name,
    when: opts.when,
    command: [opts.cmd, ...opts.args].join(" "),
    batches: true,
    async run(ctx: GateSite): Promise<GateResult> {
      try {
        // A gate's cmd is whatever binary the chain named, so the spawn
        // takes the shared shim retry (`src/spawnShim.ts`). What that retry
        // does with these args is not a tradeoff this site can accept on the
        // chain's behalf — a gate whose args are a whole command line under
        // a declared shell is as ordinary here as a pair of bare flags — so
        // the retry refuses an argv it would rewrite, naming the word
        // (`wordShimRetryWouldRewrite`, `src/spawnShim.ts`), and the gate
        // reports that refusal as its failure.
        const { stdout, stderr } = await execFileWithShimRetry(
          opts.cmd,
          opts.args,
          {
            cwd: ctx.cwd,
            maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024,
            ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}),
          },
        );
        return (
          readRun(opts, { stdout, stderr, status: 0, cwd: ctx.cwd }) ?? {
            ok: true,
            message: `${opts.name} green`,
            details: stdout || stderr,
          }
        );
      } catch (err) {
        const e = err as {
          stdout?: string;
          stderr?: string;
          code?: unknown;
          message: string;
        };
        const failed: GateResult = {
          ok: false,
          message: opts.failHint ?? `${opts.name} failed`,
          details: (e.stderr ?? "") + (e.stdout ?? "") || e.message,
        };
        // A child that exited with a status wrote whatever it wrote, and a
        // declared reader rules on it however that status reads. One that
        // reported no status never reached an exit — a spawn that failed, a
        // signal, node's own overrun kill (`.claude/rules/platform-facts.md`,
        // *Node caps a captured child stream at 1 MiB, and reports the
        // overrun as a spawn failure*) — so the gate fails on its own and
        // says the reader was never asked, rather than handing a reader an
        // empty document to call clean (`.claude/rules/engineering.md`, *Loud
        // or nothing*).
        if (typeof e.code !== "number") {
          return opts.read === undefined
            ? failed
            : {
                ...failed,
                message:
                  `${failed.message} — the command reported no exit status, ` +
                  `so its reader was not asked`,
              };
        }
        return (
          readRun(opts, {
            stdout: e.stdout ?? "",
            stderr: e.stderr ?? "",
            status: e.code,
            cwd: ctx.cwd,
          }) ?? failed
        );
      }
    },
  };
}

/**
 * Package-manager override accepted by `tscGate`, `vitestGate`, and
 * `eslintGate`. The chain supplies which binary (and, since args stay
 * pnpm-shaped otherwise, which args) runs the check; the engine supplies the
 * enforcement (.claude/rules/engine-boundary.md "Capability vs convention").
 * `cmd` alone is only safe for a pnpm-args-compatible binary (e.g. yarn
 * classic); npm's own verb grammar has no bare `npm tsc --noEmit` — it needs
 * `args: ["exec", "--", "tsc", "--noEmit"]`. Omit both for pnpm —
 * byte-identical to before this option existed.
 *
 * `when` is the same injection point for gate placement, which is
 * chain-authoring doctrine and not the engine's to fix (spec/chain.md "Gate
 * placement is the chain's decision"): a chain that wants the same check over
 * the merged tree says `when: "afterMerge"` instead of copying the builtin's
 * own `cmd`/`args` into a hand-rolled `shellGate`
 * (.claude/rules/engine-boundary.md "Surface, not prescription" — verbatim
 * copying is the detector). Omitted stays `afterCommit`.
 */
export interface PkgManagerOverride {
  cmd?: string;
  args?: string[];
  when?: GatePhase;
}

/**
 * A builtin language gate doubles as its own factory. Used bare (e.g.
 * `gates: [tscGate]`) it *is* the pnpm-flavored `Gate`, so every existing
 * call site that drops these straight into a `gates: []` array keeps
 * compiling unchanged. Called (`tscGate({ cmd: "npm", args: ["exec", "--",
 * "tsc", "--noEmit"] })`) it returns the identical check run through a
 * different package-manager binary, arg shape, or gate point — the injection
 * point a non-pnpm chain (or one gating the merged tree) needs without
 * hand-rolling `shellGate` from scratch.
 */
export interface PkgManagerGate extends BatchingGate {
  (override?: PkgManagerOverride): BatchingGate;
}

function pkgManagerGate(
  name: string,
  args: string[],
  failHint: string,
): PkgManagerGate {
  const build = (cmd: string, gateArgs: string[], when: GatePhase): BatchingGate =>
    shellGate({ name, when, cmd, args: gateArgs, failHint });
  // The bare form *is* the gate `shellGate` built for the default flavor: the
  // dual identity is one declaration seen twice, so every key rides off that
  // construction rather than being respelled here, where a copy could go
  // short or disagree (`.claude/rules/engineering.md`, *Derived state is
  // computed, never restated beside its source*). The unasserted `return` is
  // the check: a key `shellGate`'s return gains reaches the bare form through
  // the spread, and a hand-copied key list that missed one would red the
  // typecheck instead of shipping a callable the bare form lacks.
  //
  // `name` is the one key split out, because a function's own `name` is
  // non-writable and `Object.assign` therefore throws on it; it takes
  // `defineProperty`, and the call signature's own `name: string` is what
  // satisfies the interface afterwards.
  const { name: gateName, ...keys } = build("pnpm", args, "afterCommit");
  const fn = Object.assign(
    (override?: PkgManagerOverride): BatchingGate =>
      build(
        override?.cmd ?? "pnpm",
        override?.args ?? args,
        override?.when ?? "afterCommit",
      ),
    keys,
  );
  Object.defineProperty(fn, "name", { value: gateName, configurable: true });
  return fn;
}

/**
 * `pnpm tsc --noEmit` after the agent's commit. Catches type errors before
 * the commit ships; on failure the dispatcher drops the commit and the
 * pending entry stays in queue for the next tick. Call with `{ cmd, args }`
 * to run a different package manager's `tsc --noEmit` — e.g. npm needs
 * `{ cmd: "npm", args: ["exec", "--", "tsc", "--noEmit"] }` — or with
 * `{ when }` to place the same check at the other gate point.
 */
export const tscGate: PkgManagerGate = pkgManagerGate(
  "tsc",
  ["tsc", "--noEmit"],
  "TypeScript errors — commit reverted",
);

/**
 * `pnpm test --run` (vitest non-watch) after the agent's commit. A red
 * suite reverts the commit; pair with `tscGate` (run first) so type errors
 * are caught before vitest even attempts to load the changed module. Call
 * with `{ cmd, args }` to run a different package manager's `test --run`, or
 * with `{ when }` to place it at the other gate point.
 */
export const vitestGate: PkgManagerGate = pkgManagerGate(
  "vitest",
  ["test", "--run"],
  "Tests failed — commit reverted",
);

/**
 * `pnpm lint` (ESLint) after the agent's commit. Opt-in: only meaningful
 * for chains that wire `scripts.lint` in their `package.json`. Failures
 * revert the commit just like the other afterCommit gates. Call with
 * `{ cmd, args }` to run a different package manager's `lint`, or with
 * `{ when }` to place it at the other gate point.
 */
export const eslintGate: PkgManagerGate = pkgManagerGate(
  "eslint",
  ["lint"],
  "Lint errors — commit reverted",
);

/**
 * Builtin chain-load gate. Declared by any chain on the phase(s) that may
 * rewrite `<configDir>/chain.ts` (a self-modifying loop; default `configDir`
 * is `<repoRoot>/.flume`, relocatable via `FLUME_CONFIG_DIR`, spec/cli.md
 * "State-root and config-dir resolution"). On a commit that touched
 * `chain.ts`, it loads the post-commit file through the same load+validate
 * path the runtime uses (`loadChainModule`): the default export resolves and
 * `phases` is an array. A broken rewrite (syntax error, no default export, no
 * `phases[]`) fails the gate → flume's existing revert path drops the commit
 * → `chain.ts` returns to the last-good version → the loop continues against
 * a chain that still loads.
 *
 * `ctx.configDir` is read directly rather than assumed — it is already
 * rebased onto `ctx.cwd` by the dispatcher when the gate runs inside a fanout
 * worktree, so the touched-path check and the load both key off the same
 * relocatable dir (`.claude/rules/engine-boundary.md` "Told, not inferred").
 *
 * No-op on the overwhelming majority of ticks (the commit didn't touch
 * `chain.ts`). Promoted to a builtin — not chain-local like the pending-parse
 * gate — because `chain.ts` is universal to every flume project (the queue
 * is specific to a plan/build chain).
 *
 * **It declares `batches: true`** (spec/worktrees.md, *Batched merges*), so a
 * chain may hang it at `afterMerge` without collapsing the phase to a span
 * per merge. The declaration is withheld from a gate that would read a
 * batch's facts as one entry's, and none of the five facts this gate reads is
 * one. `ctx.touchedPaths` is the batch's union, so a `chain.ts` *any* span
 * rewrote is judged rather than only the last pick's; `repoRoot`,
 * `checkoutRoot`, `configDir` and `flumeDir` are {@link GateSite} — the
 * placement, which is the same at either width. Hence `run`'s parameter is the two context shapes' union
 * rather than {@link GateContext} alone: the per-span facts a batch withholds
 * ({@link BatchGateContext}) are ones this gate never reads, and the one tree
 * it loads from is the one tree the merge left behind however many spans were
 * picked into it.
 */
export const chainLoadGate: BatchingGate = {
  name: "chain-load",
  when: "afterCommit",
  batches: true,
  async run(ctx: GateContext | BatchGateContext): Promise<GateResult> {
    const touched = ctx.touchedPaths;
    // The touched-path key is the file `loadChainModule` will resolve from
    // this same `configDir`, made repo-relative and posix-slashed to match
    // the commit's own path list. Both derivations are shared
    // (`chainModulePath` and `gitPath`, src/paths.ts): a key spelled here
    // could diverge from what the loader reads, and this gate's divergence is
    // the silent one — it would report `skipped` over the very commit that
    // broke the chain.
    const chainRelPath = gitPath(
      relative(ctx.repoRoot, chainModulePath(ctx.configDir)),
    );
    if (!touched.includes(chainRelPath)) {
      // Vacuous by design, and spelled as such: nothing loaded, so the green
      // is declared on `skipped` rather than left for a reader to pattern-
      // match out of `message` (spec/chain.md "What a gate returns").
      return {
        ok: true,
        message: "chain-load skipped",
        skipped: `${chainRelPath} untouched by this commit`,
      };
    }
    try {
      // The validation load is addressed off the **checkout**, never the tree
      // the gate runs in — the same address its sibling `pendingGate` already
      // reads for the same reason (`GateSite.checkoutRoot`, `src/Gate.ts`).
      // `flumeDir` is that checkout's state root at both gate points, and a
      // root paired with `repoRoot` instead describes no tree: under
      // `afterCommit` the gate's tree is a worktree living *inside* the state
      // root, so the offset `buildFlumeApi` (`src/flumeApi.ts`) computes
      // comes out absent and the factory is handed a relocated state root a
      // real tick never sees. Paired here, the factory reads the offset a
      // tick's own load reads, and the chain it reads it from is still the
      // committed one: which file loads is `configDir`'s to say, and the
      // dispatcher has already rebased that onto this tree.
      await loadChainModule({
        repoRoot: ctx.checkoutRoot,
        configDir: ctx.configDir,
        flumeDir: ctx.flumeDir,
      });
      return { ok: true, message: "chain.ts loads as a valid Chain" };
    } catch (err) {
      return {
        ok: false,
        message: "chain.ts is broken — commit reverted",
        details: thrownMessage(err),
      };
    }
  },
};

/**
 * Inputs for `pendingGate`.
 */
export interface PendingGateOptions {
  /**
   * Chain-declared entry extension — the same declaration passed to
   * `renderSchemaForPrompt` for the plan prompt, so this gate's validation and
   * the prompt's schema block cannot drift. Omitted validates the bare engine
   * core.
   */
  extension?: EntryExtension;
  /**
   * The forest's depth cap the chain declared (`Chain.maxEntryDepth`,
   * `src/Phase.ts`), passed for the same reason {@link extension} is: a gate
   * factory holds no chain, and a gate judging the queue by a cap the
   * dispatcher does not use would refuse a commit the next tick accepts.
   * Omitted judges by the parse's own default.
   */
  maxEntryDepth?: number;
  /**
   * The fence every entry's declared `files` must survive: the downstream
   * phase that will build this queue, typically passed as the phase value
   * itself (`{ writablePaths, entryChannelPaths }` is all this gate reads).
   */
  targetFence: Pick<Phase, "writablePaths" | "entryChannelPaths">;
  /**
   * Which entries the fence pre-check applies to. Default `() => true` —
   * every entry is fence-checked, matching pre-fenceWhen behavior exactly.
   * A chain that exempts park-exempt `gate.kind` values (e.g. `"parked"`,
   * `"deferred"`) from the build fence supplies a predicate here; the
   * engine ships the injection point, the chain owns which `gate.kind`
   * values count as park-exempt (.claude/rules/engine-boundary.md's
   * mechanism-vs-convention test).
   */
  fenceWhen?: (entry: PendingEntry) => boolean;
  /**
   * Which paths besides its ledger file belong to one entry — the chain's
   * declaration of that entry's **records**, which the claim check reads as
   * it reads the ledger file (`spec/pending.md`, *Claims — an entry in flight
   * is left alone*). Omitted, the claim check's subject is the ledger file
   * alone, byte-identical to before this option existed.
   *
   * The engine holds no note layout: where a consumer keeps an entry's note,
   * its park or any other per-entry file is that consumer's, so it is
   * declared here rather than spelled in the engine
   * (`.claude/rules/engine-boundary.md`, *Capability vs convention*). The
   * engine supplies the enforcement — which tags to ask about, the claims
   * walk, the refusal — and the chain supplies the paths.
   *
   * Handed the facts it needs rather than left to find them: `tag` is the
   * entry's, and `stateRootRel` is `GateContext.stateRootRel`, the state
   * root's offset in git's alphabet — the alphabet a commit's touched paths
   * arrive in, so the answer is compared against them without a fold at
   * either end (`.claude/rules/engine-boundary.md`, *Surface, not
   * prescription*). A relocated state root — no offset any commit can name —
   * never calls this, for the same reason it leaves the ledger leg with
   * nothing to judge.
   */
  entryRecords?: (tag: string, stateRootRel: string) => readonly string[];
  /**
   * Chain-authored operator guidance appended verbatim to both violation
   * messages (schema and fence). The chain supplies the text, the engine
   * supplies the enforcement — the same capability/convention split as
   * `failHint` on `shellGate` (.claude/rules/engine-boundary.md "Capability
   * vs convention"). Omit for byte-identical behavior to before this option
   * existed.
   */
  hint?: string;
  /**
   * Where in the lifecycle the gate runs. Defaults to `afterCommit`, the
   * placement `spec/pending.md` describes and the one the fence pre-check
   * wants: an entry declaring a path outside the consumer's fence is caught
   * in the producer's own worktree, where the revert costs a tick and
   * nothing on trunk.
   *
   * `afterMerge` is the placement the **claim check** wants, and is why the
   * knob exists rather than the chain hand-rolling a second gate: a
   * concurrent build tick can stake a claim between the producer's commit
   * and its cherry-pick, so a read taken in the worktree answers about a
   * tree the collision is not in. Placement is the chain's decision, the
   * same injection point {@link PkgManagerOverride} carries for the
   * shell-backed builtins (spec/chain.md, *Gate placement is the chain's
   * decision*); a chain that wants both placements attaches two.
   */
  when?: GatePhase;
}

/**
 * Builtin opt-in gate: validates the pending list against the composed
 * core+extension schema at commit time of whichever phase the chain attaches
 * it to, then pre-checks every entry's declared `files` against
 * `targetFence.writablePaths ∪ targetFence.entryChannelPaths`. An entry whose
 * declaration cannot survive that fence fails here, naming the offending
 * paths, instead of shipping through plan and burning a build tick on a
 * guaranteed revert: an entry declaring a file outside the downstream phase's
 * fence is caught at plan's own commit, never handed to build as unshippable
 * work.
 *
 * Third, the **claim check**: an entry a concurrent tick holds a claim on
 * (`spec/pending.md`, *Claims — an entry in flight is left alone*) is left
 * byte-identical by the gated commit, or the commit is refused naming the
 * entry and its holder. Its subject is the entry's ledger file plus whatever
 * paths `opts.entryRecords` declares as that entry's records, so a drain
 * cannot fold a note into an entry a build tick is mid-flight on any more
 * than it can re-scope the entry itself. `opts.when` is what a chain places
 * that check where it bites — see the option.
 *
 * **It declares `batches: true`** (spec/worktrees.md, *Batched merges*), so a
 * phase whose only `afterMerge` gate this is keeps the `mergeBatch` width its
 * chain declared. The declaration is withheld from a gate that would read a
 * batch's facts as one entry's, and neither read here is one. The queue comes
 * off `ctx.commitSha`, which under a batch is the last pick — the tip the
 * gates run over, and so the listing every span's edit is already in. The
 * claim check's subject is `ctx.touchedPaths`, which under a batch is the
 * union of the spans' own, so an entry *any* span touched is judged and the
 * refusal names it. Both facts a batch states outright, which is why `run`'s
 * parameter is the two context shapes' union rather than {@link GateContext}
 * alone — the per-span facts a batch withholds ({@link BatchGateContext}) are
 * ones this gate never reads. Without the declaration a chain attaching the
 * merged-tree copy — the placement the claim check wants — would silently
 * stay at a span per merge whatever it asked for (`mergeBatchWidth`,
 * `src/gateBatch.ts`).
 */
export function pendingGate(opts: PendingGateOptions): BatchingGate {
  const fenceWhen = opts.fenceWhen ?? (() => true);
  const withHint = (message: string): string =>
    opts.hint ? `${message} — ${opts.hint}` : message;
  return {
    name: "pending-gate",
    when: opts.when ?? "afterCommit",
    batches: true,
    async run(ctx: GateContext | BatchGateContext): Promise<GateResult> {
      // spec/pending.md "The pending queue": which queue the commit under
      // inspection holds is the engine's own read (`readGatedQueue`,
      // `src/pendingLedger.ts`) — the ref it resolves against, the state
      // root's offset it is keyed by, the relocated root's disk leg and the
      // null that stands for no readable queue all live there, so this gate
      // and every chain gate reading the same commit judge one listing
      // (`.claude/rules/engineering.md`, *A fact the engine holds is
      // reported, never rediscovered*). `GatedQueue.rel` is the name the
      // messages below call the queue by; `GatedQueue.dirRel` is what the
      // claim check compares touched paths against.
      const {
        rel: displayPath,
        dirRel: queueDirRel,
        files,
      } = await readGatedQueue(ctx);
      if (files === null) {
        return { ok: false, message: `${displayPath} missing after commit` };
      }
      const parsed = parsePendingQueue(
        files,
        opts.extension,
        opts.maxEntryDepth,
      );
      if (!parsed.ok) {
        return {
          ok: false,
          message: withHint(
            `${displayPath} has ${parsed.errors.length} schema violation(s)`,
          ),
          details: parsed.errors
            .map((e) => `  [${e.file}] ${e.path}: ${e.message}`)
            .join("\n"),
        };
      }
      // `fenceWhen` is this gate's alone — which entries are submitted, not
      // how they are judged. The judgment is the shared derivation
      // (`queueFenceViolations`, `src/paths.ts`), which `flume check` reads
      // too, so the gate and the verb can never name different offending
      // paths for one queue. `opts.targetFence` is dereferenced here rather
      // than at construction, so a declaration-driven fence (a Phase whose
      // writablePaths/entryChannelPaths are populated after
      // `pendingGate(...)` is called, e.g. a getter backed by a
      // declaration read off disk) is pre-checked against its current value,
      // not a stale snapshot from module load.
      const violations = queueFenceViolations(
        parsed.entries.filter((entry) => fenceWhen(entry)),
        [opts.targetFence],
      );
      if (violations.length > 0) {
        return {
          ok: false,
          message: withHint(
            `${violations.length} pending entr${
              violations.length === 1 ? "y" : "ies"
            } declare files outside the target fence`,
          ),
          details: violations
            .map(
              (v) =>
                `  [${v.tag}] ${v.offending.join(", ")} (outside targetFence writablePaths ∪ entryChannelPaths)`,
            )
            .join("\n"),
        };
      }
      // spec/pending.md, *Claims — an entry in flight is left alone*: while a
      // build tick holds an entry, that entry's file is left byte-identical
      // or this commit is refused naming both. A re-scope that lands anyway
      // pulls the rug from under a wave already building the entry as it was.
      //
      // The subject is the gated span's diff, so "byte-identical" is git's
      // verdict and not a comparison composed here: a path absent from
      // `touchedPaths` is one the span did not change, and an edit and a
      // removal arrive the same way. A relocated state root puts the queue
      // where no commit can name it (`queueDirRel` absent), so no touched
      // path is an entry file and the check has nothing to judge.
      const touchedEntries = touchedEntryFiles(ctx, queueDirRel);
      const subjects = [
        ...touchedEntries,
        ...touchedEntryRecords(ctx, parsed.entries, touchedEntries, opts),
      ];
      if (subjects.length > 0) {
        // Read only behind a touched entry file or record: the claims walk
        // costs a `rev-parse` and a listing, and a phase that declares no
        // record resolver and whose fence never admits the queue pays
        // neither.
        //
        // Addressed off `checkoutRoot`, never `repoRoot`: a claim is staked
        // under the segment git gives the *checkout* whose queue this is
        // (`entryClaimsDir`, `src/entryClaims.ts`), and at both gate points
        // `repoRoot` is one of that checkout's linked worktrees — which owns
        // a segment of its own that no tick ever stakes under. The walk from
        // there finds an empty directory and the check never refuses
        // (`GateSite.checkoutRoot`, `src/Gate.ts`).
        const holders = await new EntryClaimStore(
          ctx.checkoutRoot,
        ).readHolders();
        const held = subjects.flatMap(({ path, tag }) => {
          const by = holders.get(entryClaimSlug(tag));
          return by === undefined ? [] : [{ path, tag, pid: by.pid }];
        });
        if (held.length > 0) {
          // Counted by entry, not by path: one entry whose ledger file and
          // whose note the same commit touched is one entry in flight, and
          // the details name every path it changed.
          const entries = new Set(held.map(({ tag }) => tag)).size;
          return {
            ok: false,
            message: withHint(
              `this commit changes ${entries} entr${
                entries === 1 ? "y" : "ies"
              } another tick holds a claim on`,
            ),
            details: held
              .map(
                ({ tag, path, pid }) =>
                  `  [${tag}] ${path} is claimed by pid ${pid}`,
              )
              .join("\n"),
          };
        }
      }
      return {
        ok: true,
        message: `${displayPath} valid (${parsed.entries.length} entries), fence pre-check passed`,
      };
    },
  };
}

/**
 * The entry files the gated span changed, each paired with the tag its name
 * claims — the claim check's subject.
 *
 * The listing rule is the queue's own (`spec/pending.md`, *The ledger is a
 * directory — one entry per file*): every `<tag>.json` **directly** under the
 * queue directory is an entry and nothing else is, so a sidecar in a
 * subdirectory is not read as work here any more than it is by the read that
 * dispatches. The tag comes back through `entryFileName`'s own inverse
 * ({@link entryTagFromFileName}) rather than a `.json` strip spelled here,
 * which is the second copy of the naming rule the parse already enforces
 * both directions on.
 *
 * Off the touched paths rather than the parsed queue, because a **removal**
 * is the collision that matters most and a removed entry is in no listing
 * left to parse.
 */
function touchedEntryFiles(
  ctx: GateContext | BatchGateContext,
  queueDirRel: string | undefined,
): { readonly path: string; readonly tag: string }[] {
  if (queueDirRel === undefined) return [];
  const prefix = `${queueDirRel}/`;
  return ctx.touchedPaths.flatMap((path) => {
    if (!path.startsWith(prefix)) return [];
    const file = path.slice(prefix.length);
    if (file.includes("/")) return [];
    const tag = entryTagFromFileName(file);
    return tag === null ? [] : [{ path, tag }];
  });
}

/**
 * The **records** the gated span changed, each paired with the entry whose
 * they are — the other half of the claim check's subject
 * (`spec/pending.md`, *A claim covers the entry's records*).
 *
 * The paths come from the chain ({@link PendingGateOptions.entryRecords}),
 * because the engine holds no note layout and a directory it guessed at would
 * be one consumer's convention wearing the engine's authority
 * (`.claude/rules/engine-boundary.md`, *Capability vs convention*).
 *
 * The resolver answers tag → paths, which is the only direction that can be
 * asked: a claim is keyed by the tag's slug and slugging is not invertible,
 * so a path cannot be turned back into the tag that owns it. Hence the
 * candidate tags — every entry the gated commit's queue holds, plus every tag
 * a touched entry file names. The second half is what covers the entry a
 * drain **removed** in this very commit: its ledger file is gone from the
 * tree left to parse, and the note it also deleted still belongs to it.
 */
function touchedEntryRecords(
  ctx: GateContext | BatchGateContext,
  queued: readonly PendingEntry[],
  touchedEntries: readonly { readonly tag: string }[],
  opts: PendingGateOptions,
): { readonly path: string; readonly tag: string }[] {
  const stateRootRel = ctx.stateRootRel;
  if (opts.entryRecords === undefined || stateRootRel === undefined) return [];
  const owner = new Map<string, string>();
  const tags = new Set([
    ...queued.map((entry) => entry.tag),
    ...touchedEntries.map(({ tag }) => tag),
  ]);
  for (const tag of tags)
    for (const path of opts.entryRecords(tag, stateRootRel))
      owner.set(path, tag);
  return ctx.touchedPaths.flatMap((path) => {
    const tag = owner.get(path);
    return tag === undefined ? [] : [{ path, tag }];
  });
}

/**
 * Verify the commit's diff stays inside the phase's declared writablePaths —
 * and, when `entryScope` is given, also inside that narrower allowance. The
 * phase globs remain the outer ceiling; both checks apply. Constructed at
 * runtime by the dispatcher because it needs the path globs.
 *
 * `entryScope` is whatever `entryWriteScope` (`src/paths.ts`) returned for
 * this tick — the same value `effectiveFenceLines` (`src/Prompt.ts`)
 * rendered to the agent, already resolved to the entry's and its steps'
 * `files` ∪ `entryChannelPaths`. The gate never re-decides whether a tick is
 * scoped and never rebuilds the union: `undefined` here *is* an unscoped tick.
 *
 * A refusal names its violating paths on `GateResult.failingFiles` as well as
 * in `details` prose. Those paths are by construction a subset of the span's
 * own footprint, so the dispatcher's disjointness check never marks a
 * writable-paths revert a suspect flake.
 *
 * Implementation note: we don't ship this as a static export because it
 * depends on the phase config. The dispatcher attaches it automatically.
 */
export function writablePathsGate(
  globs: string[],
  entryScope?: string[],
): SingleSpanGate {
  return {
    name: "writable-paths",
    when: "afterCommit",
    async run(ctx) {
      const touched = ctx.touchedPaths;
      // Ceiling check: phase-wide globs bind on every tick, scoped or not.
      const outsideCeiling = touched.filter((p) => !matchesAny(p, globs));
      // Entry-scope check, against the scope as handed in — the same array
      // `effectiveFenceLines` (`src/Prompt.ts`) rendered for the agent.
      // Literal paths pass through the same glob matcher (specials are
      // escaped, so a literal matches only itself).
      const outsideScope = entryScope
        ? touched.filter(
            (p) => matchesAny(p, globs) && !matchesAny(p, entryScope),
          )
        : [];
      if (outsideCeiling.length === 0 && outsideScope.length === 0) {
        return { ok: true, message: "writable paths respected" };
      }
      // One violating path is one line of `details`, whatever bytes it
      // carries (`oneLinePath`, `src/paths.ts`): `touchedPaths` arrives as git
      // reported it, and a path carrying a newline would otherwise be two
      // lines a reader counts as two files the commit never touched.
      const lines = [
        ...outsideCeiling.map(
          (p) =>
            `  - ${oneLinePath(p)}` +
            (entryScope ? " (outside phase writablePaths)" : ""),
        ),
        ...outsideScope.map(
          (p) =>
            `  - ${oneLinePath(p)} (inside phase writablePaths but outside the assigned entry's declared files ∪ entryChannelPaths)`,
        ),
      ];
      // The two sets the refusal was computed from, reported as paths rather
      // than spent on prose alone (`.claude/rules/engineering.md` "A fact the
      // engine holds is reported, never rediscovered"): a chain reading the
      // verdict row or a prior-attempt record gets the violating paths as a
      // list, never by re-parsing `details`. Same order and same membership
      // as `lines` above — the prose is the rendering of this list, not a
      // second derivation of it.
      const violating = [...outsideCeiling, ...outsideScope];
      return {
        ok: false,
        message: `commit touched ${violating.length} path(s) outside ${
          entryScope ? "the entry-scoped write allowance" : "writablePaths"
        }`,
        details: lines.join("\n"),
        failingFiles: violating,
      };
    },
  };
}
