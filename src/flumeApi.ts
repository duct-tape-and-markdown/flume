/**
 * The engine surface handed to a chain factory.
 *
 * A chain is a plugin loaded into a host, not a library consumer resolving
 * its own copy: `chain.ts` default-exports `(api: FlumeApi) => ChainModule`
 * and takes every engine *value* from `api`. Its only engine import is
 * `import type`, which is erased at runtime — so a chain cannot resolve a
 * second physical engine, and a stale types-only devDependency cannot reach
 * a tick.
 *
 * What the plugin shape removes by construction: a globally-invoked engine
 * dying with a raw `ERR_MODULE_NOT_FOUND` for the package that is running, and
 * the dual-engine process — one copy driving the Dispatcher while the chain
 * builds Phase/Gate/Agent objects from another, splitting `instanceof` and
 * module state at equal versions with nothing reporting it.
 */

import { claudeCode } from "./claudeCode.ts";
import { withSessionCapture } from "./sessionCapture.ts";
import { withTerminalRenderer } from "./terminalRender.ts";
import { Baton } from "./Baton.ts";
import {
  shellGate,
  tscGate,
  vitestGate,
  eslintGate,
  chainLoadGate,
  writablePathsGate,
  pendingGate,
} from "./builtinGates.ts";
import { CjsContextLoadError, loadModuleDefault } from "./chainLoad.ts";
import { isDirectoryOrAbsent, isDirectoryOrAbsentUnder } from "./fsProbe.ts";
import { PendingParseFailure } from "./PendingSchema.ts";
import { readGatedQueue } from "./pendingLedger.ts";
import { readTickVerdicts, readLatestVerdictsSync } from "./tickVerdict.ts";
import {
  isAncestor,
  readFileAtRef,
  showNameOnly,
  statusRecords,
  TipClaimHeldError,
} from "./git.ts";
import { partitionByFileOverlap } from "./partition.ts";
import {
  computeStateRootRel,
  gitPath,
  matchesAny,
  namespacedJoin,
  slugify,
  stopFlagPath,
} from "./paths.ts";
import {
  entryAttemptKey,
  phaseAttemptKey,
  priorAttemptPath,
  priorAttemptsDir,
  recordAttemptKey,
} from "./priorAttempts.ts";
import {
  composePendingEntry,
  parsePendingQueue,
  parsePendingQueueLoose,
  renderSchemaForPrompt,
  touchedPaths,
  isPickableNow,
} from "./PendingSchema.ts";
import {
  InlineExecRenderError,
  MissingPlaceholderRenderError,
  PromptTemplateUnreadableError,
  readPhaseTemplate,
  renderPrompt,
  RenderRefusal,
} from "./Prompt.ts";
import { inlineExecSpan } from "./inlineExecSpan.ts";
import { shellWord } from "./shellWord.ts";
import { setupWorktree } from "./setupWorktree.ts";
import { checkoutAt, readWorktreeRegistry } from "./worktrees.ts";

/**
 * The three roots the runtime resolved for this run, handed to the chain
 * rather than left for it to re-derive (`spec/chain.md`, *Per-run artifacts
 * belong under `FLUME_DIR`*). All absolute, all canonicalized by
 * `resolveStateDirs` (`src/cliStateDirs.ts`) before any code path
 * constructs a chain.
 *
 * A chain that places a per-run artifact resolves it against `flumeDir`; it
 * reads no `process.env.FLUME_DIR` and carries no `?? CHAIN_DIR` fallback,
 * because there is nothing left for a fallback to cover.
 */
export interface FlumePaths {
  /** Primary repo root — the checkout the run was invoked from. */
  repoRoot: string;
  /** Where `chain.ts` and its prompt files live. `FLUME_CONFIG_DIR` alone moves it. */
  configDir: string;
  /**
   * Mutable-state root: baton (`awake/`), pending, rendered prompts, prior
   * attempts. `FLUME_DIR` moves this one and only this one.
   *
   * The fanout worktree base is **not** on that list: it only defaults to a
   * child of this root, and either `FLUME_WORKTREES_DIR` or the chain's own
   * `Chain.worktreesBase` moves it out from under the root entirely.
   * `worktreesBase` (`src/paths.ts`) is the one resolution that says where a
   * worktree lands — resolve against it, never against this root.
   */
  flumeDir: string;
}

/**
 * What `FlumeApi.paths` carries: the three resolved roots, plus the one fact
 * about them the engine has already decided — whether the state root lives
 * inside the repository, and at what offset.
 */
export interface FlumeApiPaths extends FlumePaths {
  /**
   * The state root's path relative to `repoRoot` **in git's own alphabet**
   * ({@link gitPath} — forward slashes, whatever the host's separator), or
   * `undefined` when the root is relocated outside the repository.
   *
   * The same value `GateContext.stateRootRel` and `TickContext.stateRootRel`
   * carry, from the same `computeStateRootRel` (`src/paths.ts`) — here at
   * chain load, which is where a fence glob is decided and where no
   * context exists yet to read it off. A chain rooting `writablePaths`, an
   * `entryChannelPaths` glob, or a `git show <sha>:<path>` pathspec at the
   * state root reads this rather than spelling `.flume/` — which a
   * relocated `FLUME_DIR` moves — or folding its own `relative()`,
   * which answers in the host's dialect and so matches nothing on win32.
   *
   * Absent is a **fact, not a verdict**: it says no commit can hold a
   * state-root path, and what follows is the chain's
   * (`.claude/rules/engine-boundary.md`). A chain whose committed artifacts
   * live under the root refuses at load (`spec/harness.md`,
   * *Committed-path discipline*); a chain that commits nothing there ignores
   * it. Required in the type — `buildFlumeApi` always sets it — so the
   * absence is a key carrying `undefined`, never a field a chain forgot.
   */
  stateRootRel: string | undefined;
}

/**
 * The runtime surface a chain composes with. Declared with `typeof` against
 * the real implementations so the API cannot drift from what the engine
 * actually exports — a signature change breaks the interface at compile
 * time rather than at a consumer's tick.
 *
 * Types are deliberately absent: a chain still gets `Chain`, `Phase`,
 * `Gate`, `TickContext` and friends via `import type`, which costs nothing
 * at runtime.
 */
export interface FlumeApi {
  /**
   * The runtime's own resolved roots, by reference — the identity-same
   * values the dispatcher was constructed with, never resolved a second
   * time. Required at construction: a caller that has not resolved its
   * roots cannot build an API to hand a chain.
   *
   * Beside them rides `stateRootRel`, the state root's repo-relative offset
   * as the engine computed it, so a chain composing a committed path out of
   * these roots reads the offset rather than deriving it
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*).
   */
  paths: FlumeApiPaths;
  claudeCode: typeof claudeCode;
  withSessionCapture: typeof withSessionCapture;
  withTerminalRenderer: typeof withTerminalRenderer;
  Baton: typeof Baton;
  shellGate: typeof shellGate;
  tscGate: typeof tscGate;
  vitestGate: typeof vitestGate;
  eslintGate: typeof eslintGate;
  chainLoadGate: typeof chainLoadGate;
  writablePathsGate: typeof writablePathsGate;
  pendingGate: typeof pendingGate;
  setupWorktree: typeof setupWorktree;
  composePendingEntry: typeof composePendingEntry;
  parsePendingQueue: typeof parsePendingQueue;
  parsePendingQueueLoose: typeof parsePendingQueueLoose;
  renderSchemaForPrompt: typeof renderSchemaForPrompt;
  touchedPaths: typeof touchedPaths;
  isPickableNow: typeof isPickableNow;
  partitionByFileOverlap: typeof partitionByFileOverlap;
  matchesAny: typeof matchesAny;
  /**
   * The bytes half of the render seam, at the address the engine resolves:
   * a phase's `promptPath` against the chain's config dir, read once
   * (`readPhaseTemplate`, `src/Prompt.ts`). Relative keeps its meaning
   * beneath the config dir; absolute is taken as given, which is how a
   * prompt shipped inside a package gets an address rather than a path the
   * chain is assumed to hold beneath itself.
   *
   * What a chain reaching {@link renderPrompt} reads instead of composing
   * that address by hand. The renderer takes a template, never a path, so
   * everything on this surface that renders a phase's prompt — a gate
   * proving the shipped template still fills, a decorator re-rendering for a
   * retry, a test driving the real writer — has to load the bytes first, and
   * the only spelling left on hand is `resolve(configDir, promptPath)` plus
   * the win32 total-path fold the engine already runs on it. A chain-local
   * copy agrees with the dispatcher until either rule moves, and what it
   * fails with is a render over a file no tick ever used.
   *
   * Reported as a **fact**: the bytes at that address, or the read's own
   * failure, thrown. Which of a chain's phases wants a template loaded, and
   * what it does with one, stays the chain's
   * (`.claude/rules/engine-boundary.md`).
   */
  readPhaseTemplate: typeof readPhaseTemplate;
  renderPrompt: typeof renderPrompt;
  /**
   * The engine's own fence for one value inside an inline-exec span's
   * command: the single quote, with an embedded quote spelled `'\''`
   * (`shellWord`, `src/shellWord.ts`).
   *
   * What a chain composing a span into a `promptArgs` value reads instead of
   * quoting by hand, at the surface where it composes one — the factory,
   * whose only engine import is `import type`. The rule is keyed by the
   * shell that **reads** the word, never by the host that composed it: the
   * engine writes every span's command to a POSIX `sh` on every host it runs
   * on (`runInlineExec`, `src/Prompt.ts`), so the fence is the single quote
   * on win32 too. A chain respelling it reaches for `process.platform` and
   * double-quotes there, where `$name` and a backtick are still live inside
   * the double fence; a chain that declines to respell it reaches the weaker
   * fence a prompt file can write — `` !`ls "{{KEY}}"` ``, which survives a
   * space and reads a different directory for a value carrying `$`.
   *
   * Reported as a **rule**, not a policy: it answers a word, and which of a
   * span's runs of text were meant as one word stays the chain's
   * (`.claude/rules/engine-boundary.md`). The host-shell form is deliberately
   * not here: that rule is keyed to the shell a *provider* hands a hook
   * command to, which the engine composes and no chain spawns.
   */
  shellWord: typeof shellWord;
  /**
   * The engine's own span composer, and the wall past every fence: a span's
   * command text is delimited by backticks and nothing escapes one, so a
   * value carrying a backtick ends the match early and a *prefix* of the
   * command runs and resolves cleanly (`inlineExecSpan`,
   * `src/inlineExecSpan.ts`). The composer refuses rather than substituting
   * that span (`.claude/rules/engineering.md`, *Loud or nothing*), raising
   * `UncarryableSpanError` (`src/inlineExecSpan.ts`) with the command text as
   * composed — the class the root import names for a chain that classifies it
   * off an `instanceof` rather than off the message.
   *
   * A chain composing the whole span in an arg — which is the only way to
   * reach {@link shellWord} at all, since a `{{KEY}}` the renderer
   * substitutes *into* a prompt-authored span is shell text and never a
   * shell word — passes it through this rather than wrapping its own
   * backticks: the bound is the grammar's, the engine owns both ends of that
   * grammar (the scanner stage 2 renders with is the same module), and a
   * chain spelling the delimiters itself has no check on it at all.
   *
   * Reported as a **fact**: the span, or the refusal. What a refusal means
   * for the tick stays the chain's — though a chain that lets it propagate
   * out of a `promptArgs` hook gets the engine's own `render-refused`, with
   * the agent never invoked (`.claude/rules/engine-boundary.md`).
   */
  inlineExecSpan: typeof inlineExecSpan;
  readTickVerdicts: typeof readTickVerdicts;
  readLatestVerdictsSync: typeof readLatestVerdictsSync;
  slugify: typeof slugify;
  /**
   * The engine's own host-path-to-git-path rule — the one it keys fence
   * globs, pathspecs and touched-path comparisons by. A chain composing a
   * committed path out of a root the engine reported, or reading a path some
   * tool printed in the host's alphabet, converts it through this rather
   * than respelling the rule: a chain-local copy folds one separator where
   * the engine folds both, and the disagreement surfaces as a fence glob
   * that silently matches nothing on win32.
   */
  gitPath: typeof gitPath;
  /**
   * The engine's own win32 total-path fold: `join` and `toNamespacedPath` in
   * one call (`namespacedJoin`, `src/paths.ts`), the idiom every path the
   * engine hands an fs call is composed through (`spec/cli.md`, *Total path
   * length*).
   *
   * What a chain composing a path for an fs call reads instead of joining one
   * itself. The depth is the *consumer's*, which is why the engine's own
   * discipline is not enough: a fanout tick's `cwd` is a worktree under a base
   * the chain may have declared, an entry-derived artifact extends a state
   * root a `FLUME_DIR` may have relocated, and either can pass win32's
   * ~260-character total-path limit with no single component anywhere near it
   * (`.claude/rules/platform-facts.md`, *Windows MAX_PATH (~260 chars) breaks
   * fs calls with no long component*). A chain-local `join(ctx.cwd, …)` has no
   * fold on it at all, and what it fails with is ENOENT on a path that is
   * there — on the one host a chain author is least likely to be running.
   *
   * Reported as a **rule**, not a policy: it answers a path, and which of a
   * chain's paths are deep enough to want one stays the chain's
   * (`.claude/rules/engine-boundary.md`). Handing it a single path is a
   * legitimate use — the join is a no-op and the namespacing is the point.
   */
  namespacedJoin: typeof namespacedJoin;
  /**
   * The engine's own **proven**-absence probe, at the shape a chain holding
   * a root and a directory beneath it already has: the rungs between them
   * are composed here and each asserted a directory before the next is
   * probed, answering `true` when the directory stands, `false` only when it
   * or a directory between it and the root is absent, and throwing when one
   * of them is present and is not a directory
   * (`isDirectoryOrAbsentUnder`, `src/fsProbe.ts`).
   *
   * What a chain gating on its own directory — an inbox, a findings queue, a
   * scratch store — reads instead of keying a silent arm off the errno a
   * listing raised. The errno is the one thing about an obstructed ancestor
   * that is not portable: posix reports `ENOTDIR` where win32 reports
   * `ENOENT` (`.claude/rules/platform-facts.md`, *win32 reports a path
   * through a non-directory as not found*), so a chain-local
   * `code !== "ENOENT"` refuses on one host and reports the queue drained on
   * the other — a degradation nothing downstream can see
   * (`.claude/rules/engineering.md`, *Loud or nothing*). The descent is the
   * proof that answers alike on both, and the engine already runs it on its
   * own stores.
   *
   * The rungs are the engine's to compose for the same reason the split is:
   * a chain spelling them itself is correct at one segment and wrong at two,
   * and the rung it skips is the ancestor its silent arm was resting on. The
   * root is the outermost directory the chain is willing to answer for — the
   * `flumeDir` it was handed, a base it declared — and everything beneath it
   * is walked (`.claude/rules/engineering.md`, *A fact the engine holds is
   * reported, never rediscovered*).
   *
   * A directory that does not sit under the root handed with it is a
   * **refusal**, not a `false`: the two arguments disagree, so there is no
   * descent to run, and answering one would hand back a verdict read off
   * paths the chain never named — a drained queue over a directory that is
   * there (`.claude/rules/engineering.md`, *Loud or nothing*). A chain
   * pairing a declared base with a directory it composed from somewhere else
   * hears about it at the probe rather than in the silent arm.
   *
   * Reported as a **fact**: the directory stands, or is provably absent, or
   * the read cannot be made. What a drained queue means for the tick stays
   * the chain's (`.claude/rules/engine-boundary.md`).
   */
  isDirectoryOrAbsentUnder: typeof isDirectoryOrAbsentUnder;
  /**
   * The same proof over rungs the chain names itself, for the one shape the
   * rooted form cannot express: a fan of sibling directories under a root
   * already proven, read one bucket at a time
   * (`isDirectoryOrAbsent`, `src/fsProbe.ts`). Each path handed over is
   * asserted a directory in turn, so a descent is what a caller spells only
   * when it is not one contiguous walk.
   *
   * A root and a directory beneath it is not that shape: it takes
   * {@link isDirectoryOrAbsentUnder}, which composes the rungs rather than
   * leaving the chain to remember them. Same fact, same refusal
   * (`.claude/rules/engine-boundary.md`).
   */
  isDirectoryOrAbsent: typeof isDirectoryOrAbsent;
  priorAttemptPath: typeof priorAttemptPath;
  priorAttemptsDir: typeof priorAttemptsDir;
  /**
   * The engine's own keying rule for `TickContext.priorAttempts`, one keyer
   * per value a hook might be holding: the queue entry it was handed, the
   * phase it is declared on, or a record it already pulled out of the map.
   *
   * A chain looking a record up composes nothing: the map key is a keyspace
   * and an identity joined, and the identity rule differs by keyspace — a tag
   * is slugged, a phase name is keyed exactly as the chain spells it. A
   * chain-local join gets that right until the day it does not, and the
   * failure is a `shouldRun` that reads every tick as a first attempt rather
   * than anything that reds.
   */
  entryAttemptKey: typeof entryAttemptKey;
  phaseAttemptKey: typeof phaseAttemptKey;
  recordAttemptKey: typeof recordAttemptKey;
  /**
   * Where the graceful-stop flag lives under a state root (spec/loop.md
   * "Graceful stop — the stop flag") — the engine's own rule, the one
   * `flume stop` writes, `flume loop` refuses to start over, and the
   * supervisor ends a live run on.
   *
   * A chain that wants a tick to end the run — a `handoff` that saw
   * something it will not build past, a gate that will not let the next wave
   * start — plants the flag through this rather than joining a filename it
   * spelled itself: a chain-local `join(flumeDir, "stop")` is a second copy
   * of a name only this module owns, and a run that never stops is how it
   * reports its own drift.
   */
  stopFlagPath: typeof stopFlagPath;
  /**
   * The queue the commit a gate is attached to holds — where its directory
   * sits, in both the spelling a message names it by and the one a pathspec
   * is composed from, and every entry file already read out of that commit's
   * tree (`readGatedQueue`, `src/pendingLedger.ts`).
   *
   * The read `pendingGate` itself runs, handed a gate's own `GateContext`. A
   * chain gate judging the queue at its commit wants this rather than an
   * `ls-tree` plus a `show` per name over an offset it joined itself: which
   * files under the directory are entries, which ref to resolve them at, what
   * a state root relocated outside the repo reads instead, and which
   * alphabet each path comes back in are all facts the engine already
   * decided, and a second spelling of any of them is how a gate comes to
   * refuse over a queue the gate beside it passed.
   */
  readGatedQueue: typeof readGatedQueue;
  /** Read-only git helpers a chain gate may need. */
  git: {
    showNameOnly: typeof showNameOnly;
    /**
     * The engine's own tip-read — the one `pendingGate` runs on. A gate
     * reading a commit's content wants this rather than its own `git show`:
     * the reimplementation classifies every failure as "absent from the
     * commit", so a bad ref reads as a missing path instead of failing loud.
     */
    readFileAtRef: typeof readFileAtRef;
    /**
     * Whether one commit is a (non-strict) ancestor of another — the engine's
     * own `git merge-base --is-ancestor`, exit code as data.
     *
     * What a chain holding a **sha of its own** reads: a cursor an agent
     * wrote into a state file, a baseline a config names, a tip a prior tick
     * recorded. Those shas are the chain's, so whether one may step to
     * another is the chain's judgement — but the reachability question
     * underneath it is git's, and a chain answering it from a log listing or
     * a `rev-list` grep re-derives the probe the engine already runs on its
     * own tip-verify leg.
     *
     * Reported as a **fact**: yes or no. A ref neither side can resolve
     * throws rather than folding into the negative case, so a chain never
     * reads a typo'd sha as an honest "not an ancestor"
     * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
     */
    isAncestor: typeof isAncestor;
    /**
     * Every path `git status` reports dirty in a worktree right now, decoded
     * — the porcelain walk the engine already runs to name a tick's
     * uncommitted tracked edits, handed out rather than left for a gate to
     * repeat.
     *
     * A chain judging what a tick left behind filters this list; it does not
     * spawn `git status` beside the engine and re-decode the same bytes. The
     * decode is not the trivia it looks like: `-z` is what keeps a path
     * carrying a space from arriving in porcelain v1's quoted-and-escaped
     * spelling, which names a different path than the one on disk and so
     * matches no fence glob, and a rename or copy spends a second NUL field
     * on its origin that carries no status code — read as a record of its own
     * it arrives as a path with its first three bytes eaten. A chain-local
     * copy gets one of those right and ships green on the other.
     *
     * Reported as **facts**: the code git printed and the path it printed it
     * about. Which codes are residue, and which paths are the chain's to
     * refuse, stay the chain's (`.claude/rules/engine-boundary.md`).
     */
    statusRecords: typeof statusRecords;
    /**
     * Git's worktree registry for `repoRoot`, or the reason it could not be
     * read — the same probe the harness judges an occupied worktree path on.
     *
     * It answers *is this path a worktree of this repo, and on what branch?*
     * itself: `worktreeAt(path)` takes whatever spelling the chain holds and
     * folds it against git's own before deciding, so a worktree path the
     * chain composed from a directory reached through a link still names the
     * tree git registered under the directory's other name. A chain matching
     * a key of its own against the reported map is answering that question a
     * second way, and the two disagree exactly where one path has two
     * spellings.
     *
     * What a chain reclaiming per-worktree resources asks instead of listing
     * the worktree base itself: a scratch database, a lease, an issued
     * credential allocated in `setupWorktree` outlives a killed tick whose
     * `teardownWorktree` never ran, and the directory listing cannot say
     * which of those directories git still calls a worktree — a relocated
     * base, a sibling checkout's container directory, and residue whose
     * registration git already pruned all look alike there. An unreadable
     * registry stays distinguishable from an empty one, so a reaper never
     * frees a live arm's handle on the strength of a failed `git` call.
     *
     * The registry is git's, so it names the primary checkout too; which
     * paths are the chain's to reap is the chain's to decide.
     */
    readWorktreeRegistry: typeof readWorktreeRegistry;
    /**
     * A detached checkout of a sha, planted under the run's worktree base
     * and removed by the engine when the gate that asked for it returns
     * (`spec/chain.md`, *What a gate receives*). What a **differential** gate
     * calls: one that needs the *tree* at `ctx.baseSha` — to run a suite
     * there, to typecheck it, to diff a build output — rather than one file
     * out of it, which `readFileAtRef` above already answers.
     *
     * A gate provisions nothing itself. Placement is the engine's own — the
     * `worktreesBase` resolution, with no level minted beneath it — so an
     * operator's `FLUME_WORKTREES_DIR` is honored and a run killed mid-gate
     * leaves a directory at the level the next start's sweep reads and
     * reclaims. A chain's own temp dir leaves residue in a
     * place nothing looks, and a chain's own path convention under the
     * worktree base is a name only the engine owns, restated
     * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
     * never rediscovered*).
     *
     * Reclamation is the engine's on both legs — the gate returning a
     * verdict and the gate throwing — so a gate writes no `finally` of its
     * own, and a differential gate that crashes mid-run cannot leak the tree
     * it was reading. Outside a gate invocation there is no boundary to
     * reclaim at, and this refuses rather than handing back a tree nothing
     * will remove.
     */
    checkoutAt: typeof checkoutAt;
  };
  /**
   * The loader the engine reads a chain through, handed out: a TypeScript
   * module at an absolute path, evaluated in-process, answering its default
   * export.
   *
   * A chain whose own discipline reads a *committed* module of its own — a
   * declaration a gate holds a commit to, a policy file a phase consumes —
   * needs exactly the three things only the engine holds: the `tsx` the
   * runtime already resolved, the interop fold over tsx's two shapes, and
   * {@link CjsContextLoadError} for a host whose manifest cannot load a
   * module at all. Each rebuilt chain-side is the same load with a different
   * answer on one host (`.claude/rules/engineering.md`, *A fact the engine
   * holds is reported, never rediscovered*).
   *
   * Reported as a **value, never a verdict**: what the module must contain is
   * the chain's to say, so the engine validates nothing here and the chain's
   * own schema refuses what it reads (`.claude/rules/engine-boundary.md`).
   * The engine's own chain-shaped reader over it (`loadChainModule`) is a
   * caller of this, not a second loader beside it.
   */
  loadModuleDefault: typeof loadModuleDefault;
  /** The error classes chains branch on with `instanceof`, no value import. */
  CjsContextLoadError: typeof CjsContextLoadError;
  PendingParseFailure: typeof PendingParseFailure;
  /**
   * The class the engine's own catches branch a refused render on — every
   * stage of {@link renderPrompt} that could not resolve what the prompt
   * asked for extends it. A chain rendering a prompt of its own classifies
   * the refusal the way the engine does: one `instanceof` against the base,
   * never a roster of the stages it happens to know about and never a match
   * against the message, so a stage that gains a refusal is classified with
   * no chain touched.
   *
   * `signature` is the fact beneath it: the stable identity of what would
   * not resolve, which is what the repeated-failure backstop keys on
   * (`spec/loop.md`, *Repeated identical failures — quarantine, then
   * abort*). What a refusal means — retry, park, abort — stays the chain's
   * (`.claude/rules/engine-boundary.md`).
   */
  RenderRefusal: typeof RenderRefusal;
  /**
   * The leaf stage 1 throws: the prompt named a `{{KEY}}` the merged args
   * map has no entry for. `missing` is every such key, sorted — the set the
   * engine already computed, so a chain fixing its args reads them rather
   * than re-scanning the template for placeholders it did not supply.
   */
  MissingPlaceholderRenderError: typeof MissingPlaceholderRenderError;
  InlineExecRenderError: typeof InlineExecRenderError;
  /**
   * What {@link readPhaseTemplate} raises in place of the `fs` error it
   * wrapped: the address a phase declared its prompt at would not read —
   * nothing there, a directory standing where the file belongs, a permission
   * denial. A chain loading a template of its own classifies that wall the
   * way the engine does, off one `instanceof` rather than off an errno's
   * prose, which is localized and reworded outside anyone's control
   * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
   *
   * Deliberately **not** a {@link RenderRefusal}, so a chain branching on
   * that base alone does not see it: a refused render ends one slot of a wave
   * and its siblings carry on, where this load is the whole tick's, made once
   * beside the chain load and before any worktree is provisioned.
   *
   * `promptPath` is the address the chain declared and `resolvedPath` what it
   * resolved to against the config directory — the pair the engine already
   * computed, so a chain reporting the wall names the file rather than
   * re-resolving the address a second way. What the wall means for the loop
   * stays the chain's (`.claude/rules/engine-boundary.md`).
   */
  PromptTemplateUnreadableError: typeof PromptTemplateUnreadableError;
  TipClaimHeldError: typeof TipClaimHeldError;
}

/**
 * Build the API object. A **function**, not a module-level constant, and
 * that is load-bearing: this module sits inside the documented intentional
 * cycle — `chainLoad` imports `buildFlumeApi` to apply the factory, and this
 * module imports `CjsContextLoadError` back out of `chainLoad`, which
 * `builtinGates` also reaches. A top-level object literal here would read a
 * sibling's exports while that module is still mid-initialization and throw
 * on the temporal dead zone. Reading them inside a call defers every
 * property access until all modules have finished — the same
 * function-body-only discipline every leg of that cycle mandates.
 */
export function buildFlumeApi(paths: FlumePaths): FlumeApi {
  return {
    // The three roots by reference, and the offset off the engine's one
    // owner of that computation (`computeStateRootRel`, `src/paths.ts`)
    // — the same call the dispatcher makes for its gate and tick contexts,
    // never a second spelling of the escape check or of the fold into git's
    // alphabet.
    paths: {
      ...paths,
      stateRootRel: computeStateRootRel(paths.repoRoot, paths.flumeDir),
    },
    claudeCode,
    withSessionCapture,
    withTerminalRenderer,
    Baton,
    shellGate,
    tscGate,
    vitestGate,
    eslintGate,
    chainLoadGate,
    writablePathsGate,
    pendingGate,
    setupWorktree,
    composePendingEntry,
    parsePendingQueue,
    parsePendingQueueLoose,
    renderSchemaForPrompt,
    touchedPaths,
    isPickableNow,
    partitionByFileOverlap,
    matchesAny,
    readPhaseTemplate,
    renderPrompt,
    shellWord,
    inlineExecSpan,
    readTickVerdicts,
    readLatestVerdictsSync,
    slugify,
    gitPath,
    namespacedJoin,
    isDirectoryOrAbsentUnder,
    isDirectoryOrAbsent,
    priorAttemptPath,
    priorAttemptsDir,
    entryAttemptKey,
    phaseAttemptKey,
    recordAttemptKey,
    stopFlagPath,
    readGatedQueue,
    git: {
      showNameOnly,
      readFileAtRef,
      isAncestor,
      statusRecords,
      readWorktreeRegistry,
      checkoutAt,
    },
    loadModuleDefault,
    CjsContextLoadError,
    PendingParseFailure,
    RenderRefusal,
    MissingPlaceholderRenderError,
    InlineExecRenderError,
    PromptTemplateUnreadableError,
    TipClaimHeldError,
  };
}
