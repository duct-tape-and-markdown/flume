/**
 * The `flume loop` supervisor — the process-per-tick outer loop.
 *
 * Split out of `src/Dispatcher.ts` (`.claude/rules/engineering.md`, *A module
 * is one job*): the supervisor spawns child ticks and reads their on-disk
 * leavings — a verdict (`src/tickVerdict.ts`), an exit code
 * (`src/exitCodes.ts`) — so it depends on the dispatcher's surface one way
 * only.
 */

import { randomUUID } from "node:crypto";

import { Baton } from "./Baton.js";
import { diskChainLoader, type LoadedChain } from "./chainLoad.js";
import { type TerminalMisconfiguration } from "./Dispatcher.js";
import { EX_MOUNT_DEAD, EX_TERMINAL_MISCONFIG } from "./exitCodes.js";
import { consoleLogger, type Logger } from "./log.js";
import { readPhaseTemplate } from "./Prompt.js";
import { totalAgentUsageByPhase, type PhaseAgentUsage } from "./agentSpend.js";
import {
  readTickVerdict,
  type StageFailureEntry,
  type TickVerdict,
} from "./tickVerdict.js";
import { frictionCountLine } from "./friction.js";
import { existsLoudUnder } from "./fsProbe.js";
import {
  defaultStateRoot,
  resolvePendingDir,
  stopFlagPath,
} from "./paths.js";
import { readPending } from "./pendingLedger.js";
import { signalOfStop, writeRunEnd, type RunEndCause } from "./runEnd.js";
import { signalProcessTree, spawnProcessTree } from "./processTree.js";
import { thrownMessage } from "./thrown.js";

/**
 * Engine default for the run-scoped quarantine — the scope `superviseLoop`
 * applies to a failure a tick blamed on one entry, absent a chain's
 * `supervisorPolicy.quarantineScope` (`src/Phase.ts`): withhold that entry's
 * quarantine key for the rest of the run. One home: the option below reads
 * this rather than restating the member beside it, and the chain-facing
 * option's hover text points here.
 */
export const DEFAULT_QUARANTINE_SCOPE = "run" as const;

/**
 * Engine default for the consecutive-identical-failure abort backstop — the
 * number of consecutive ticks one stage-tagged signature must repeat before
 * `superviseLoop` aborts the run, absent a chain's
 * `supervisorPolicy.abortThreshold` (`src/Phase.ts`). One home: the help
 * text that quotes this default to an operator (`src/cliHelp.ts`) reads it
 * from here rather than restating the number beside it.
 */
export const DEFAULT_ABORT_THRESHOLD = 3;

/**
 * Engine default for how many `flume tick` children the supervisor holds at
 * once, absent a chain's `supervisorPolicy.maxTicks` (`src/Phase.ts`): one,
 * which is the serial loop — one phase tick at a time, every consumer's
 * behavior until it declares otherwise. One home: the help text that quotes
 * this default to an operator (`src/cliHelp.ts`) reads it from here rather
 * than restating the number beside it.
 */
export const DEFAULT_MAX_TICKS = 1;

/**
 * Engine default for the total number of children one run may start — the
 * `flume loop --max N` cap, the bound that is spent rather than held. One
 * home, same as its siblings above: `src/cliHelp.ts` quotes it.
 */
export const DEFAULT_TICK_BUDGET = 50;

/**
 * The walls `superviseLoop` re-reads at the tip before a child's
 * {@link EX_MOUNT_DEAD} ends the run — one phrase per leg of that re-read
 * (`spec/loop.md`, *Exit codes — the run never lies to CI*), stated here
 * because the refusal an operator reads and the surfaces that document the
 * decision are three copies of one fact otherwise: the help page renders its
 * `69` row from these (`src/cliHelp.ts`) and `docs/CLI.md` is pinned against
 * them, so a leg added to or renamed at the re-read cannot leave either
 * describing the legs it used to take
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 *
 * `prompt` carries no subject: the refusal names the exiting phase and a
 * surface documenting the class names the role, and both open the same
 * phrase.
 */
export const MOUNT_DEAD_RE_READ_LEGS = {
  chain: "the chain still will not load",
  prompt: "declared prompt file still will not read",
  queue: "the queue still will not read at the tip",
} as const;

/**
 * What one child the supervisor holds is asked for. The phase is the whole
 * reason this is a record rather than a bare quarantine set: a supervisor
 * that holds several children at once must tell each which phase it is, and
 * the child that reads it back is `flume tick --phase <name>`.
 */
export interface TickChildRequest {
  /**
   * The phase this child runs — one the chain declares, chosen by the
   * supervisor off the baton in declared order. The child runs it awake or
   * not (`TickRequest.phase`, `src/Dispatcher.ts`): the supervisor holds the
   * flags, and a child re-reading them to second-guess what it was told is
   * the engine inferring a statement it was already given
   * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
   */
  phase: string;
  /**
   * This child's invocation identity — minted per child, and the token its
   * verdict must carry for the supervisor to read that verdict as this
   * tick's facts ({@link TickVerdict.tickId}). The default runner hands it
   * across the process boundary in `FLUME_TICK_ID`, which the `tick` verb
   * stamps onto the record it writes (`src/cliTick.ts`).
   *
   * A runner that drops it leaves its children's verdicts unreadable here,
   * which is the safe direction: the alternative is the supervisor reading
   * whatever the phase's path happens to hold, which on a child that died
   * before its own clear is the previous tick's record.
   */
  tickId: string;
  /**
   * This run's accumulated run-scoped quarantine so far — the default runner
   * carries it to the child via the `FLUME_QUARANTINED_SLUGS` env var; a test
   * stub may ignore it.
   */
  quarantinedSlugs: ReadonlySet<string>;
  /**
   * The run's teardown ({@link SuperviseLoopOptions.stopSignal}), handed to
   * the runner because the child handle lives there and nowhere else: a
   * runner that spawns a process **signals it on abort and still resolves on
   * the child's `exit`**, never on the abort itself — resolving early is what
   * leaves the supervisor's caller releasing a claim out from under a live
   * writer. A stub with nothing to signal may ignore it.
   */
  stopSignal: AbortSignal;
}

/** Options for {@link superviseLoop}. */
interface SuperviseLoopOptions {
  /** Repo root; child ticks spawn with this as their cwd. */
  repoRoot: string;
  /**
   * Mutable-state root the supervisor reads baton state from between child
   * ticks. Must match the `flumeDir` the children write to (the CLI carries it
   * across the process boundary via the `FLUME_DIR` env var, which children
   * inherit). Defaults to `<repoRoot>/.flume`.
   */
  flumeDir?: string;
  /**
   * Chain+prompts dir the supervisor loads the chain from for the loop-end
   * friction summary — repo-resident, never a job dir (mirrors
   * every other `configDir` default). Defaults to `<repoRoot>/.flume`.
   */
  configDir?: string;
  /**
   * How many children this run may start **in total** before it stops — the
   * `flume loop --max N` cap, defaulting to {@link DEFAULT_TICK_BUDGET}. A
   * budget, not a width: it is spent by every child the run starts, whether
   * they ran one after another or several at once.
   *
   * Named apart from {@link maxTicks} deliberately. The two bound different
   * things — how many children a run starts, against how many it holds at
   * once — and one name over both would read as the chain's knob at the one
   * call site that forwards the operator's flag.
   */
  tickBudget?: number;
  /**
   * How many children the supervisor holds at once, defaulting to
   * {@link DEFAULT_MAX_TICKS}. The CLI forwards this from the resolved
   * chain's `supervisorPolicy.maxTicks` (`src/Phase.ts`); undeclared falls
   * through to the default here, which is the serial loop.
   *
   * Bound once, before the first child: the supervisor is the one process
   * that never reloads (`spec/chain.md`, *Supervisor policy is a
   * chain-overridable default*). A value below one is refused at chain load,
   * because a supervisor that may hold no child can never run one — reaching
   * `superviseLoop` anyway, it refuses rather than reporting the standing
   * flags as orphaned.
   */
  maxTicks?: number;
  /**
   * The chain's phases in declared order — the priority and the tiebreak for
   * which awake phase gets a child when the budget is short (spec/loop.md,
   * *Baton — presence wakes, absence hibernates*), and the roster that says
   * which standing flags name a phase at all.
   *
   * The CLI reads it off the one chain resolve it already makes for
   * `supervisorPolicy`; a resolve that failed reports itself on
   * {@link chainUnresolved} instead, which ends the run before any child.
   * Absent with no failure beside it is a caller that declined to declare an
   * order at all — the baton's own name order stands in.
   */
  phaseOrder?: readonly string[];
  /**
   * The chain-load failure the caller's own resolve hit, when it hit one. The
   * run ends mount-dead before its first child, naming it.
   *
   * Reported rather than rediscovered (`.claude/rules/engineering.md`, *A
   * fact the engine holds is reported, never rediscovered*): the caller has
   * already read this failure, and a chain that will not resolve in the
   * supervisor's process will not resolve in a child's either — spending one
   * to hear it said again buys nothing, and over an empty baton it buys
   * worse than nothing, because the child the supervisor no longer needs was
   * the only thing that would have reported it at all.
   */
  chainUnresolved?: Error;
  log?: Logger;
  /**
   * Chain-declared override for the run-scoped quarantine (spec/loop.md
   * "Repeated identical failures — quarantine, then abort"). `"none"` disables
   * per-entry quarantine outright — a tagged failure at the provision,
   * render, merge, gate or ship stage is never
   * withheld from later ticks this run, and a platform- or exit-stage
   * failure, blamed
   * on no entry, reached this leg under neither value — while the
   * consecutive-identical-failure backstop (`abortThreshold` below) still
   * applies. Defaults to {@link DEFAULT_QUARANTINE_SCOPE}, whose hold is
   * pinned by tests/loopSupervisor.test.ts's "a chain declaring neither
   * supervisor knob gets both defaults: a run-scoped quarantine and a
   * three-tick abort" case. The CLI forwards this from the resolved chain's
   * `supervisorPolicy.quarantineScope` (`src/Phase.ts`); undeclared falls
   * through to the default here.
   */
  quarantineScope?: "run" | "none";
  /**
   * Chain-declared override for the consecutive-identical-failure abort
   * threshold — the number of consecutive ticks the same *stage-tagged*
   * signature (provision, render, merge, gate, ship, platform, or exit) must
   * repeat, with no
   * successful tick between them, before the run aborts. Defaults to {@link DEFAULT_ABORT_THRESHOLD},
   * pinned by tests/loopSupervisor.test.ts's "a chain declaring neither
   * supervisor knob gets both defaults: a run-scoped quarantine and a
   * three-tick abort" case, which drives both defaults at once. The CLI
   * forwards this from the resolved chain's `supervisorPolicy.abortThreshold`;
   * undeclared falls through to the default here.
   */
  abortThreshold?: number;
  /**
   * The run's teardown, reaching the tick tree the run owns. Aborting it ends
   * the run: the in-flight tick child is signalled, awaited with no bound of
   * this level's, and only then does `superviseLoop` resolve — so a caller
   * that releases a resource the run held (the loop lock and the tip claim,
   * `src/cliLoop.ts`) releases it with no process of this run's still writing
   * under it. No further child is spawned once it has aborted.
   *
   * A caller that declines one gets a signal that never aborts: the run is
   * then bounded by `tickBudget`, hibernation and the stop flag alone,
   * exactly as before.
   */
  stopSignal?: AbortSignal;
  /**
   * Run one `flume tick` as a fresh child process for the phase the request
   * names; resolves with its exit code when it exits. Defaults to re-execing
   * the running flume entrypoint (mirrors `process.execArgv`/`argv[1]`, so
   * it works whether launched from the built `dist/src/cli.js` or from
   * source under tsx). Injected by tests — the stubbed-spawn seam.
   *
   * Called once per child the supervisor holds, so several calls may be
   * outstanding at a `maxTicks` above one; each gets its own
   * {@link TickChildRequest}.
   */
  runTick?: (
    child: TickChildRequest,
  ) => Promise<{ exitCode: number | null }>;
}

/**
 * Every stage a failure record the accounting reads can come from — the six
 * the tick verdict carries in separate lists (`provisionFailures`,
 * `renderFailures`, `mergeFailures`, `gateFailures`, `shipFailures`,
 * `platformFailures`), and the seventh no verdict can carry, because its
 * whole evidence is the verdict that was never written,
 * declared once as a runtime value so
 * whatever enumerates the stages — the fold below, a prompt, a test driving
 * every stage through the abort path — names them from the engine rather than
 * from a copy an engine rename would strand
 * (`.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source*).
 *
 * Five of the seven — provision, render, merge, gate and ship — are
 * per-entry records (`StageFailureEntry`,
 * `./tickVerdict.js`) a tick may blame on one entry, so they reach both legs.
 * `platform` and `exit` are the two that cannot. A preempt's wall — an
 * expired login, a spent cap, an OOM kill — belongs to the host, never to the
 * entry the slot happened to be carrying, so `PlatformFailure` declares no
 * tag and the quarantine leg has nothing to hold. A verdictless non-zero
 * exit is one rung further out still: the child reported nothing at all, so
 * which entry it was carrying is not a fact this process holds, and naming
 * one off the queue would be the engine guessing
 * (`.claude/rules/engine-boundary.md`, *Told, not inferred*). Both join the
 * roster for the backstop alone, which is exactly the class quarantine cannot
 * isolate.
 *
 * Load-bearing rather than decorative: `superviseLoop`'s per-stage failure
 * fold is keyed by this roster, so a member added here is a compile error
 * until the list of records it reads is named.
 */
export const FAILURE_STAGES = [
  "provision",
  "render",
  "merge",
  "gate",
  "ship",
  "platform",
  "exit",
] as const;

/**
 * One member of {@link FAILURE_STAGES}, derived from it so the two cannot
 * disagree. Rides {@link SuperviseResult.repeatedFailure} so a consumer reads
 * the aborting streak's stage instead of re-deriving it from the signature's
 * wording.
 */
export type FailureStage = (typeof FAILURE_STAGES)[number];

/** Outcome of a supervised loop: how many child ticks ran and why it stopped. */
export interface SuperviseResult {
  ticks: number;
  hibernated: boolean;
  /**
   * Set when the loop fail-fasted on a child exiting
   * {@link EX_TERMINAL_MISCONFIG}. `phases` are the orphaned awake
   * flags read off disk for the summary — the stop *decision* is the exit
   * code alone.
   */
  terminal?: TerminalMisconfiguration;
  /**
   * Set when the loop fail-fasted on a child exiting {@link EX_MOUNT_DEAD}
   * the mount-dead failure class (chain cannot load, state root
   * missing, declaration invalid, queue will not parse) **and the
   * supervisor's own re-read at the tip found one of those walls still
   * standing** (spec/loop.md, *Exit codes — the run never lies to CI*). A 69
   * whose cause was repaired in the gap leaves this unset: that child is an
   * errored tick in `erroredTicks` and nothing more. Distinct from
   * `terminal` — a mount-dead run has no runnable chain, so there is no
   * phase list to name in the summary, only the fact of the abort.
   */
  mountDead?: boolean;
  /**
   * Every entry tag shipped by any child tick this run, accumulated across
   * iterations from each child's on-disk {@link TickVerdict} — the run-level
   * exit-code decision (non-zero iff ≥1 tick errored AND zero entries
   * shipped) needs the whole run's total, not
   * just the last tick's.
   */
  shippedTags: string[];
  /**
   * One line per child tick that errored — a genuine tick-level failure
   * (`gate-revert` or `platform-preempt`, derived from the tick's {@link
   * TickVerdict} at the read site), or a child that exited non-zero having
   * written no verdict at all, which is the `exit` stage's own record
   * ({@link FAILURE_STAGES}) — this run, in tick order, read
   * alongside `shippedTags`. Non-empty even on a 0 exit (partial success:
   * ships landed despite some tick errors) — `flume loop`'s completion
   * summary names these so they never vanish into a silent green exit.
   */
  erroredTicks: string[];
  /**
   * What this run spent on agents, one entry per phase whose ticks invoked
   * one, in the order each phase first did ({@link totalAgentUsageByPhase})
   * — summed from the usage rows the
   * children wrote to their verdicts (spec/loop.md "Every agent invocation
   * leaves a usage row"), which is the only place the counts cross the
   * child→supervisor boundary. Empty when no tick this run invoked an agent
   * at all: a phase that never ran is absent rather than present at zero, so
   * "nothing was spent" and "nothing ran" read the same because they are.
   * `flume loop`'s completion summary names these, so what a run cost is
   * read where its outcome is.
   *
   * This run's rows alone — never the verdict log's history, which spans
   * runs the caller never asked about.
   */
  agentUsageByPhase: PhaseAgentUsage[];
  /**
   * Set when the run aborted because the same stage-tagged signature
   * repeated on `abortThreshold` ({@link DEFAULT_ABORT_THRESHOLD} by
   * default) consecutive ticks with no
   * successful tick between them (spec/loop.md "Repeated identical failures
   * — quarantine, then abort") — the consecutive-failure backstop for
   * non-entry-scoped walls the run-scoped quarantine can't isolate, and a
   * wider abort than the mount-dead one, which keeps its own semantics.
   * `stage` names which of {@link FAILURE_STAGES}'s walls the aborting streak
   * came from — the supervisor holds it at the abort site, so it is reported
   * rather than left for a consumer to infer from the signature's wording.
   * `signature` is the raw comparison key, never prefixed with the stage it
   * came from — the stage rides the sibling field, never the signature text.
   * Distinct from `mountDead` — the chain resolved and ran fine; only one of
   * those walls kept hitting the identical failure.
   */
  repeatedFailure?: { stage: FailureStage; signature: string; count: number };
  /**
   * spec/loop.md "Graceful stop — the stop flag": set when `<flumeDir>/stop`
   * was found present at the per-iteration boundary after a child tick
   * finished, ending the run there rather than at hibernation or `--max`.
   * Distinct from `hibernated` — the baton may still carry awake flags when
   * a stop ends the run; `hibernated` above reflects the baton's actual
   * disk state at that same moment, independent of this field. Read by
   * `flume loop`'s completion summary to name the stop flag as the reason
   * iteration ended (spec/loop.md); never consulted by `loopExitCode` —
   * a stopped run's exit code stays decided by the run totals alone.
   */
  stoppedByFlag?: boolean;
  /**
   * spec/loop.md "Baton — presence wakes, absence hibernates": set when the
   * run ended because every flag standing names a phase an operator holds,
   * naming those phases. Distinct from `hibernated` — flags stand, so the
   * baton is not empty — and distinct from `terminal`: a hold is the
   * operator's own, lifted by `flume wake <phase>`, while an orphaned flag
   * is a chain to fix. Read by `flume loop`'s completion summary; never
   * consulted by `loopExitCode`, which leaves a held stop's code to the run
   * totals the way it does hibernation's.
   */
  heldPhases?: readonly string[];
}

/**
 * One run-scoped quarantine hold, beside the key it stands under — the facts
 * that decide how long it stands, so the lift below reads them instead of
 * re-deriving them from the key's spelling (spec/loop.md, *Repeated identical
 * failures — quarantine, then abort*).
 */
interface QuarantineHold {
  /** The entry the placing verdict blamed, for the lines the hold logs. */
  tag: string;
  /**
   * The stage whose failure placed it — read by the lift below against
   * {@link LIFTS_ON_A_MOVED_TIP}, and named in the line it logs.
   */
  stage: FailureStage;
  /**
   * The trunk tip the placing tick reported (`TickVerdict.headSha`) — a
   * statement a child wrote to disk, never a `git` read this supervisor
   * performs between ticks (`.claude/rules/engine-boundary.md`, *Told, not
   * inferred*).
   */
  tip: string;
}

/**
 * The stages whose holds expire with the tip they were placed at (spec/loop.md,
 * *Repeated identical failures — quarantine, then abort*). Deliberately a
 * proper subset of {@link FAILURE_STAGES}: render, merge, gate and ship,
 * leaving out provision, platform and exit. Each of the four judges one tree — a
 * gate's verdict is over the tree it ran on, a merge's conflict is against the
 * trunk it picked onto, a render reads the declaration and the host that trunk
 * holds, and a `shipped` predicate that threw is that same declaration one
 * stage later (a chain's own hook fixed on trunk is a new render and a new
 * consult) — so once trunk is not that tree, none of those judgments has been
 * re-made, while nothing landing on trunk changes what a worktree could not
 * provision. `platform` and `exit` are
 * left out from further up still: neither is blamed on an entry, so no hold
 * of either stage is ever placed for this set to expire.
 * Spelled as a membership set over the
 * roster rather than as an inequality against `provision`, so a stage added
 * there keeps the run-scoped default until this line says otherwise.
 */
const LIFTS_ON_A_MOVED_TIP: ReadonlySet<FailureStage> = new Set<FailureStage>([
  "render",
  "gate",
  "merge",
  "ship",
]);

/**
 * The stop-shaped half of a {@link SuperviseResult} — why the run ended, with
 * the run's own totals left to the one place that spells them.
 */
type StopFacts = Omit<
  SuperviseResult,
  "ticks" | "shippedTags" | "erroredTicks" | "agentUsageByPhase"
>;

/**
 * What ends a supervised run. Held rather than returned the moment it is
 * decided, because a run that has decided to end still drains the children it
 * holds: the caller releases the loop lock and the tip claim on
 * `superviseLoop`'s promise, so that promise may not resolve over a live
 * writer (spec/loop.md, *The loop lock and the tip claim*). `finish` is what
 * the old early `return` said on its way out — the announcement, and the
 * loop-end friction summary where that stop logs one — run once, after the
 * drain, so a tick count it names is the run's rather than the moment's.
 */
interface RunEnd {
  stop: StopFacts;
  /**
   * What the run-end record this end writes says (`src/runEnd.ts`). Stated by
   * the site that decided the end, never derived from {@link StopFacts} at the
   * write below: two of these ends carry identical facts — a signalled stop and
   * a spent budget are both "not hibernated, nothing else set" — so a reason
   * read off the result would name whichever the shape happened to match
   * (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
   */
  cause: RunEndCause;
  finish: () => Promise<void>;
}

/** One child the supervisor held, as its exit hands it back. */
interface SettledChild {
  phase: string;
  exitCode: number | null;
  /**
   * The identity this child was started with ({@link
   * TickChildRequest.tickId}), carried back out so the verdict read below
   * asks for this tick's record rather than for whatever the phase's path
   * holds.
   */
  tickId: string;
}

/**
 * `flume loop` supervisor. Holds a table of `flume tick` children — one per
 * awake phase that has none of its own in flight, started in the chain's
 * declared order until `maxTicks` are running — each a fresh process told
 * which phase it is, carrying no in-memory chain or phase state across them:
 * the re-resolution mechanism, for the reasons the contract states
 * (spec/chain.md, *Chain resolution is per-tick, and the tick is a fresh
 * process*) rather than any this header argues from the loader. At every
 * child boundary it re-reads the baton and the stop flag off disk
 * (disk-is-truth), and the run ends once no flag stands and no child is in
 * flight.
 *
 * A child that exits a plain tick failure (agent-level, per-entry) is logged
 * and the run proceeds — the supervisor never crashes — except
 * {@link EX_TERMINAL_MISCONFIG} (Axis-C terminal misconfiguration), which
 * ends the run outright, and {@link EX_MOUNT_DEAD} (mount-dead: the child
 * had no runnable chain), which ends it once the supervisor's own re-read at
 * the tip finds the wall still standing. Both classes defeat the hibernation
 * check (nothing on disk changed to reflect them), so proceeding over a
 * standing wall would hot-spin to the budget while masquerading each
 * iteration as routine; a 69 whose cause a sibling or an operator repaired
 * in the gap is that tick's error alone. Every such stop drains the children
 * already in flight before it resolves; it starts no further one. Bounded in
 * total by `tickBudget` (the `--max N` cap).
 */
export async function superviseLoop(
  opts: SuperviseLoopOptions,
): Promise<SuperviseResult> {
  const log = opts.log ?? consoleLogger;
  const tickBudget = opts.tickBudget ?? DEFAULT_TICK_BUDGET;
  const flumeDir = opts.flumeDir ?? defaultStateRoot(opts.repoRoot);
  const configDir = opts.configDir ?? defaultStateRoot(opts.repoRoot);
  const baton = new Baton(flumeDir);
  const runTick = opts.runTick ?? defaultTickRunner(opts.repoRoot, log);
  // A caller with no teardown of its own gets one that never fires, so the
  // runner and both checks below read one shape rather than branching on
  // whether a signal was supplied.
  const stopSignal = opts.stopSignal ?? new AbortController().signal;

  // The supervisor's own chain resolve, answering with the failure rather
  // than throwing it: both callers below need the *verdict* and only one of
  // them needs the message, so the load is spelled once and each reads what
  // it needs (`.claude/rules/engineering.md`, *The fix lands at the
  // mechanism*). This is the resolve a child would make — the same
  // `diskChainLoader` over the same roots — which is what makes it a usable
  // re-read of the mount below.
  const resolveChain = async (): Promise<
    { ok: true; loaded: LoadedChain } | { ok: false; why: string }
  > => {
    try {
      const loaded = await diskChainLoader({
        repoRoot: opts.repoRoot,
        configDir,
        flumeDir,
      })();
      return { ok: true, loaded };
    } catch (err) {
      return { ok: false, why: thrownMessage(err) };
    }
  };

  // Best-effort — a missing or broken chain must never fail
  // the loop-end summary, only silently withhold the friction line.
  const logFrictionSummary = async (): Promise<void> => {
    const resolved = await resolveChain();
    // no chain, or a chain that fails to load — nothing to summarize
    if (!resolved.ok) return;
    try {
      const line = await frictionCountLine(flumeDir, resolved.loaded.chain);
      if (line) log.info(`[flume] ${line}`);
    } catch {
      // a declared friction dir that will not read — the summary withholds
      // the line rather than failing the run over a report
    }
  };

  // spec/loop.md, *Exit codes — the run never lies to CI*: what a child's 69
  // claimed, re-read at the tip the next child would read it from. Answers
  // the still-failing leg's own message, or `undefined` where every leg reads
  // clean — a sibling's repair (the queue's declared writer running over a
  // failed parse) or an operator's fix landed in the gap, and the cause the
  // child named is gone.
  //
  // One leg per mount-dead producer a re-read can decide, each through the
  // reader the next child would run rather than a copy spelled here: the
  // chain's resolution (`diskChainLoader`, which also decides a missing state
  // root and an invalid declaration), the named phase's declared prompt
  // template (`readPhaseTemplate`, `src/Prompt.ts`), and the queue's parse
  // through the strict reader every dispatch read takes (`readPending`,
  // `src/pendingLedger.ts`). The prompt leg is keyed by the exiting child's
  // own phase: whichever wall it hit, that phase is the one the next fill
  // starts again.
  const stillMountDead = async (
    phase: string,
  ): Promise<string | undefined> => {
    const resolved = await resolveChain();
    if (!resolved.ok) {
      return `${MOUNT_DEAD_RE_READ_LEGS.chain} (${resolved.why})`;
    }
    const { chain } = resolved.loaded;
    // Absent from the loaded chain's roster is an orphaned flag, which is the
    // terminal-misconfiguration class and not this one — there is no declared
    // prompt to re-read, so this leg answers nothing rather than guessing.
    const declared = chain.phases.find((p) => p.name === phase);
    if (declared) {
      try {
        await readPhaseTemplate(configDir, declared.promptPath);
      } catch (err) {
        return `${phase}'s ${MOUNT_DEAD_RE_READ_LEGS.prompt} (${thrownMessage(err)})`;
      }
    }
    try {
      await readPending({
        repoRoot: opts.repoRoot,
        flumeDir,
        // Resolved from this load's own declaration, like a tick's
        // (`Dispatcher.tick`, `src/Dispatcher.ts`) — a relocated ledger is
        // read where the chain says it sits, never at the default.
        pendingDir: resolvePendingDir(flumeDir, chain.pendingDir),
        entryExtension: chain.entryExtension,
        ...(chain.maxEntryDepth !== undefined
          ? { maxEntryDepth: chain.maxEntryDepth }
          : {}),
        log,
      });
    } catch (err) {
      return `${MOUNT_DEAD_RE_READ_LEGS.queue} (${thrownMessage(err)})`;
    }
    return undefined;
  };

  // Engine defaults, overridable per opts above.
  const quarantineScope = opts.quarantineScope ?? DEFAULT_QUARANTINE_SCOPE;
  const abortThreshold = opts.abortThreshold ?? DEFAULT_ABORT_THRESHOLD;
  const maxTicks = opts.maxTicks ?? DEFAULT_MAX_TICKS;
  const phaseOrder = opts.phaseOrder;

  let ticks = 0;
  const shippedTags = new Set<string>();
  const erroredTicks: string[] = [];
  // Every verdict this run's children left behind, kept for the spend fold in
  // `settled` below. Accumulated the same way `shippedTags` is, and for the
  // same reason: the rows cross the child boundary one tick at a time, and
  // what the summary owes an operator is the run's total. The grouping itself
  // is `totalAgentUsageByPhase`'s (`src/agentSpend.ts`) — one totaller for
  // this run and for the live-run line `flume status` prints from the same
  // rows.
  const runVerdicts: TickVerdict[] = [];
  // Run-scoped quarantine, keyed by `entryDeclaredKey` (`src/entryKey.ts`)
  // value — `slug@hash` of the entry as the failing tick read it — and valued
  // by the hold's own facts, which are what decide whether it still stands
  // when the next child's set is composed. Reset to empty on every fresh
  // `superviseLoop` call, with the streak below — quarantine never outlives
  // the run.
  const quarantine = new Map<string, QuarantineHold>();
  // The newest trunk tip this run has been told about: every verdict reports
  // the tip its tick ended at, and that report is the supervisor's only tip
  // fact — it never reads the ref itself, so a hold's fate is decided from
  // what is on the disk the next tick reads.
  let latestTip: string | undefined;
  // spec/loop.md "Repeated identical failures — quarantine, then abort"
  // generalizes both legs past provisioning to the render, merge, gate and
  // ship stages, and the backstop alone to the platform and exit stages,
  // whose failures are blamed on no entry.
  // The accounting is keyed by *stage-tagged* signature (`${stage}:${signature}`) so a
  // coincidentally-identical message from a different stage never shares a
  // streak with this one, and never shadows it in the quarantine loop either.
  // Keyed by signature, not "the last one seen" — a tick's failures can carry
  // several distinct signatures across stages (a repo-level provisioning
  // failure pushed first, then per-entry ones, then a merge or gate failure),
  // and any of them can be the one that repeats every tick. Tracking only
  // index 0 let a varying sibling there shadow a genuinely-repeating
  // signature elsewhere in the list forever.
  const failureStreaks = new Map<string, number>();
  // The children this supervisor owns right now, keyed by the phase each was
  // told to run — the process tree's fact, never the run's state: a fresh
  // supervisor rebuilds it from nothing (spec/loop.md, *One tick is one fresh
  // process*). The key is what keeps a phase to one worker: its flag standing
  // while its child runs is a re-run queued, not a second child.
  const inFlight = new Map<string, Promise<SettledChild>>();
  // Children started this run, against `tickBudget`. Distinct from `ticks`,
  // which counts the ones that have already come back: under a `maxTicks`
  // above one the two differ for as long as the table is non-empty.
  let started = 0;
  // Every exit carries the same run-level totals and differs only in why the
  // run stopped, so the totals are spelled once here and each exit states its
  // `StopFacts` alone. The loop below has one `return`, which applies this to
  // whichever `RunEnd` won, so a total added here reaches every exit by
  // construction rather than by a hand-copy at each one
  // (`.claude/rules/engineering.md`, *A module is one job*).
  const settled = (stop: StopFacts): SuperviseResult => ({
    ticks,
    shippedTags: [...shippedTags],
    erroredTicks,
    agentUsageByPhase: totalAgentUsageByPhase(runVerdicts),
    ...stop,
  });
  // The signal's own name where the teardown that aborted stated one
  // (`signalOfStop`, `src/runEnd.ts`) — the supervisor sees no signal of its
  // own, so an unnamed abort records a signalled end and nothing further.
  const signalledEnd = (): RunEnd => {
    const named = signalOfStop(stopSignal);
    return {
      stop: { hibernated: false },
      cause: {
        reason: "signal",
        ...(named !== undefined ? { signal: named } : {}),
      },
      finish: async () => {
        log.info(`[flume] signalled; stopping after ${ticks} tick(s)`);
      },
    };
  };

  /**
   * Drop every hold whose stage judged a tree the trunk has moved past, before
   * the set the next children carry is composed (spec/loop.md, *Repeated
   * identical failures — quarantine, then abort*). Which stages those are is
   * {@link LIFTS_ON_A_MOVED_TIP}'s to say; once the tip is not the one the
   * placing tick reported, the hold is standing on a judgment nothing re-made —
   * a gate fixed on trunk mid-run otherwise kept holding entries the fix would
   * have passed, a pick that conflicted kept holding one a fresh pick onto the
   * moved trunk would land, and a prompt whose refusing hook — or a `shipped`
   * predicate whose throwing one — was fixed on
   * trunk kept holding the entry its next render would resolve, until an
   * operator restarted the loop. A provision-stage hold is untouched, since
   * nothing landing on trunk changes what a worktree could not provision. The
   * consecutive-identical-failure backstop below is what bounds the retry a
   * lift allows.
   */
  const liftStaleHolds = (): void => {
    for (const [key, hold] of quarantine) {
      if (!LIFTS_ON_A_MOVED_TIP.has(hold.stage) || hold.tip === latestTip)
        continue;
      quarantine.delete(key);
      log.info(
        `[flume] lifting the ${hold.stage}-stage quarantine on ${hold.tag} (${key}): ` +
          `trunk moved from ${hold.tip} to ${latestTip}, so the tree that ` +
          `${hold.stage} stage judged is gone. The consecutive-identical-failure ` +
          `backstop still bounds the retry.`,
      );
    }
  };

  /**
   * Start one child per awake phase that has none, in the chain's declared
   * order, until the table is full or the budget is spent. Declaration order
   * is the priority and the tiebreak — never flag order, never flag mtime
   * (spec/loop.md, *Baton — presence wakes, absence hibernates*). With no
   * declared order the baton's own name order stands in — a caller that
   * declined to declare one, since a resolve that failed ends the run above
   * rather than reaching here.
   */
  const fill = (): void => {
    const awake = baton.awake();
    // The operator's hold markers, read at this boundary with the flags: the
    // supervisor does not start a held phase (spec/loop.md, *Baton —
    // presence wakes, absence hibernates*). A flag standing under a hold is
    // left exactly where it is — the queued run is the operator's to release
    // by lifting the hold, not the supervisor's to clear by declining it.
    //
    // Nothing to do with `liftStaleHolds` below, which is the run-scoped
    // entry quarantine: this `held` is the operator's end of the baton.
    const heldPhases = baton.held();
    liftStaleHolds();
    // One snapshot per fill, so every child this call starts is told the same
    // set and none of them holds a reference the loop keeps mutating.
    const quarantinedSlugs = new Set(quarantine.keys());
    for (const phase of phaseOrder ?? awake) {
      if (inFlight.size >= maxTicks || started >= tickBudget) return;
      if (!awake.includes(phase) || inFlight.has(phase)) continue;
      if (heldPhases.includes(phase)) continue;
      started++;
      // One identity per child, minted here because here is the one place a
      // child is started: the supervisor is the only actor that knows a
      // given tick is about to exist, so it is the only one that can name
      // it before it does. Opaque and unique — nothing reads it but the
      // equality below.
      const tickId = randomUUID();
      inFlight.set(
        phase,
        runTick({ phase, tickId, quarantinedSlugs, stopSignal }).then(
          ({ exitCode }) => ({ phase, exitCode, tickId }),
        ),
      );
    }
  };

  // The run's teardown, read at the two boundaries that matter: before a
  // child is spawned (so an abort landing in the bookkeeping below never
  // starts one more tick) and immediately after one exits (so nothing is read
  // off a half-tick's leavings). Whatever is still in flight at that point is
  // drained below before this function resolves — `runTick` has already
  // terminated and reaped each child by then, so the returned result is the
  // whole tree's and the caller may release what it held.
  let ending: RunEnd | undefined;
  // Mount-dead before the first child: the caller's own resolve already
  // failed, so this run has no declared order to schedule by and no chain a
  // child could load either. Named here rather than left for a child to
  // rediscover — and over an empty baton there is no child to rediscover it,
  // which is how a broken chain would otherwise be reported as a quiet
  // hibernation (`.claude/rules/engineering.md`, *Loud or nothing*).
  if (opts.chainUnresolved !== undefined) {
    const why = opts.chainUnresolved;
    ending = {
      stop: { hibernated: false, mountDead: true },
      // No tick exit code: no child ran, so there is none to state.
      cause: { reason: "mount-dead" },
      finish: async () => {
        log.error(
          `[flume] mount-dead: the chain failed to load (${why.message}); ` +
            `starting no tick, because a chain that will not resolve here ` +
            `will not resolve in a child either. Inspect and restore the ` +
            `chain (or its state root), then re-run.`,
        );
      },
    };
  }
  while (true) {
    if (ending === undefined && stopSignal.aborted) ending = signalledEnd();
    if (ending === undefined) fill();
    // No flag stands that this supervisor can start on, and no child is in
    // flight: the run is over, whatever decided it.
    if (inFlight.size === 0) break;
    const child = await Promise.race(inFlight.values());
    inFlight.delete(child.phase);
    ticks++;
    const { exitCode } = child;
    if (stopSignal.aborted) {
      ending ??= signalledEnd();
      continue;
    }

    // Recover this tick's facts from its verdict artifact — the
    // exit code alone (settled/errored/mount-dead) is the only signal that
    // crosses the child→supervisor boundary today (child stdio stays
    // `inherit`), and it can't carry a run-wide total. Absent on a tick that
    // returned before reaching the write (chain-load failure, hibernation,
    // terminal misconfiguration) — nothing to add. `errored` is not a stored
    // field on the verdict (which carries facts only) — derived here, at the
    // read site: a genuine tick-level failure is
    // `gate-revert`/`platform-preempt`/`render-refused` (the prompt itself
    // was broken), `tipMoved` (the
    // ref moved out from under this tick — worth surfacing even on a wave
    // that also shipped something, unlike the provisioning/merge legs below,
    // since it signals something else is writing to this ref), an
    // `uncommitted-work` merge outcome (something is writing to this
    // *checkout*, and no later tip clears it), a
    // provisioning or merge (cherry-pick) failure that left nothing shipped,
    // or a `not-shipped` merge outcome the chain's `shipped` predicate
    // *threw* into (the predicate is broken, so the tick's ship decision was
    // never actually made — counted like `tipMoved` rather than the
    // provisioning/merge legs, since a sibling entry shipping does not make
    // this predicate any less broken)
    // — never a `clean-exit` (an agent exiting cleanly with nothing to
    // commit is not evidence anything went wrong), and never a
    // `not-shipped` the chain *returned*, for the same reason one rung up:
    // the chain's `shipped` predicate declining a landed commit is that
    // chain's own verdict, not a failure of the tick that produced it
    // (spec/loop.md "The tick verdict — one facts artifact", *No
    // interpretation fields*). The two `not-shipped` causes are split on the
    // verdict itself — a throw writes a `shipFailures` record and a returned
    // `false` writes none — so this leg reads that list rather than
    // re-filtering `mergeOutcomes` for the `threw` half beside the engine that
    // already separated them (`.claude/rules/engineering.md`, *A fact the
    // engine holds is reported, never rediscovered*).
    // The formula is an allowlist for exactly this — a fact absent from it
    // is excluded by construction, and each of the two above stays named
    // here so that exclusion reads as decided rather than overlooked.
    //
    // The read itself refuses a verdict file that is present and unreadable
    // (`readTickVerdict`, `src/tickVerdict.ts`) rather than answering
    // "this tick left nothing behind". That refusal is answered here rather
    // than let escape: uncaught it would take the whole `SuperviseResult`
    // with it — the ticks already run, what they shipped, what they cost —
    // and leave `flume loop` a raw stack. The run ends instead, the way the
    // mount-dead and terminal arms below end it and for the same reason: the
    // next tick writes to that same unreadable path, so continuing would
    // hot-spin to the budget against a wall that cannot clear itself.
    let verdict: TickVerdict | undefined;
    try {
      // Read by the phase this supervisor named the child with, which is the
      // name that child wrote its verdict under — no inference, and no path
      // two children of one run can share — and by the identity it handed
      // that same child, which is what the record must name for its facts to
      // be this tick's. A child that died before the clear its own work
      // opens with leaves the previous tick's record at that path; it names
      // the invocation that wrote it, so it reads as no verdict here rather
      // than as this one's facts counted again.
      verdict = await readTickVerdict(flumeDir, child.phase, child.tickId);
    } catch (err) {
      // The path rides in `why` and is not recomposed here: both refusals
      // `readTickVerdict` can raise name the record they read — the stat
      // failure because node spells a path into a failure at the open, and
      // the post-open one because the reader states it
      // (`.claude/rules/platform-facts.md`, *A read that fails after the open
      // names no path*). A second spelling beside it is the engine's own fact
      // restated by a consumer (`.claude/rules/engineering.md`, *A fact the
      // engine holds is reported, never rediscovered*).
      const why = thrownMessage(err);
      erroredTicks.push(
        `tick verdict present but unreadable (${why}); run ended before the verdict's facts could be counted`,
      );
      ending ??= {
        stop: { hibernated: false },
        cause: { reason: "unreadable-verdict" },
        finish: async () => {
          log.error(
            `[flume] this tick's verdict is ` +
              `present but could not be read (${why}); stopping after ${ticks} ` +
              `tick(s) rather than counting the tick as one that reported ` +
              `nothing. Make the path readable, then re-run.`,
          );
        },
      };
      continue;
    }
    let countedAsErrored = false;
    if (verdict) {
      for (const tag of verdict.shippedTags) shippedTags.add(tag);
      runVerdicts.push(verdict);
      // Read before the quarantine fold below, so a hold this tick places is
      // placed at the tip this tick reported and outlives the fill that
      // follows it.
      latestTip = verdict.headSha;
      const verdictProvisionFailures = verdict.provisionFailures ?? [];
      const verdictMergeFailures = verdict.mergeFailures ?? [];
      const verdictShipFailures = verdict.shipFailures ?? [];
      const errored =
        verdict.noCommit === "gate-revert" ||
        verdict.noCommit === "platform-preempt" ||
        verdict.noCommit === "render-refused" ||
        verdict.tipMoved === true ||
        // A fast-forward the primary checkout's own uncommitted work declined
        // — the refusal that was `tipMoved` until the engine told the two
        // apart (`MergeOutcome`, `src/tickVerdict.ts`). Named here for the
        // same reason the ref racing is, and harder: nothing the loop does
        // clears it, so a run that keeps ticking past one ships nothing until
        // a human commits or discards that work.
        verdict.mergeOutcomes.some((o) => o.outcome === "uncommitted-work") ||
        verdictShipFailures.length > 0 ||
        (verdictProvisionFailures.length > 0 &&
          verdict.shippedTags.length === 0) ||
        (verdictMergeFailures.length > 0 && verdict.shippedTags.length === 0);
      if (errored) {
        erroredTicks.push(
          verdictProvisionFailures.length > 0
            ? `${verdict.summary} — worktree provisioning failed: ${verdictProvisionFailures
                .map((f) => (f.tag ? `${f.tag} (${f.signature})` : f.signature))
                .join("; ")}`
            : verdictMergeFailures.length > 0
              ? `${verdict.summary} — merge failed: ${verdictMergeFailures
                  .map((f) =>
                    f.tag ? `${f.tag} (${f.signature})` : f.signature,
                  )
                  .join("; ")}`
              : verdictShipFailures.length > 0
                ? `${verdict.summary} — shipped predicate threw: ${verdictShipFailures
                    .map((f) =>
                      f.tag ? `${f.tag} (${f.message})` : f.message,
                    )
                    .join("; ")}`
                : verdict.summary,
        );
        countedAsErrored = true;
      }
    }

    // The `exit` stage, and the one roster member no verdict carries a list
    // for: its whole evidence is the verdict that was never written. A child
    // that exited non-zero having written none refused before any account of
    // the work existed — a CJS-context chain load (2), a harness error (1),
    // an uncaught throw out of `Dispatcher.tick`, or a 69 whose wall the
    // mount-dead re-read below could not name among the legs it re-reads.
    // "None" is this child's own, never the path's: a child that died
    // upstream of its clear left its predecessor's record standing, and the
    // read above declined it by the identity it was handed.
    // Keyed by the exit code, which is the whole wall such a refusal states,
    // and blamed on no entry: the child reported nothing, so which entry it
    // was carrying is not a fact this process holds, and reading one off the
    // queue would be the engine guessing
    // (`.claude/rules/engine-boundary.md`, *Told, not inferred*). So it feeds
    // the backstop alone, as a platform preempt does. The phase rides the
    // message rather than the signature the spec names: a record no verdict
    // file holds has nowhere else to say whose child it was.
    // Composed here rather than at the non-zero-exit leg below, which is
    // downstream of the abort this record exists to reach.
    const exitFailures: readonly { signature: string; message: string }[] =
      exitCode !== 0 && verdict === undefined
        ? [
            {
              signature: String(exitCode),
              message:
                `${child.phase} tick process exited ${exitCode} ` +
                `with no verdict written to disk`,
            },
          ]
        : [];
    // LOOP-ERRORED-TICKS-SILENT-EXIT: such a tick is also an errored one —
    // it failed to do work, and left uncounted `erroredTicks` stays empty
    // while `loopExitCode` reads a run where nothing succeeded as a clean 0.
    // Counted here rather than at the non-zero-exit leg below, because the
    // abort this record can reach sits between the two: a tick whose own
    // failure ended the run is not a tick the completion summary may leave
    // unnamed. The record's `message` is the line — one spelling of the fact,
    // not a second built beside the accounting that keys on it
    // (`.claude/rules/engineering.md`, *Derived state is computed, never
    // restated beside its source*).
    for (const f of exitFailures) erroredTicks.push(f.message);

    // Every failure fact the
    // verdict records, tagged with the stage it came from, plus the one the
    // missing verdict states — a clean exit joins none of this, since it
    // writes no provision, render, merge, gate, ship or platform failure
    // record and exits zero.
    // The one place a roster member meets the list of records that carries it.
    // Keyed by `FailureStage`, so the mapping is exhaustive over
    // `FAILURE_STAGES` by type: a stage added to the roster is a compile
    // error here until its list is named, never a member the fold below
    // silently drops.
    const stageLists: Record<
      FailureStage,
      readonly (StageFailureEntry & { signature: string; message: string })[]
    > = {
      provision: verdict?.provisionFailures ?? [],
      render: verdict?.renderFailures ?? [],
      merge: verdict?.mergeFailures ?? [],
      gate: verdict?.gateFailures ?? [],
      ship: verdict?.shipFailures ?? [],
      // The one member with no blame half to carry: `PlatformFailure`
      // (`./tickVerdict.js`) declares no `tag`, so the quarantine loop below
      // skips it by type rather than by a branch on the stage name, and it
      // reaches the streak fold alone.
      platform: verdict?.platformFailures ?? [],
      // The one member not read off a verdict at all — see `exitFailures`
      // above, which is empty on every tick that wrote one.
      exit: exitFailures,
    };
    const failures = FAILURE_STAGES.flatMap((stage) =>
      stageLists[stage].map((f) => ({ stage, ...f })),
    );

    // Quarantine every *blamed* failure this tick named, whichever stage it
    // came from — isolating the entry so the rest of the run stops
    // re-attempting a wall it already hit once. The hold stands under the
    // key the failing tick reported (`StageFailureEntry`), never a key
    // recomputed here: the supervisor holds only the verdict, and the queue
    // on disk may already have moved. A repo-level/unblamed failure (no
    // single entry to blame) falls to the backstop below instead. A
    // chain declaring `quarantineScope: "none"` opts out of this leg
    // entirely — the backstop below still fires.
    // Each hold records the stage that placed it and the tip this verdict
    // reported, which is what `liftStaleHolds` above reads — so the
    // placing verdict is the one narrowed for here, rather than a tip
    // rediscovered later. A `failures` entry cannot exist without a verdict
    // to have carried it, so the narrow drops no arm.
    if (quarantineScope !== "none" && verdict) {
      for (const f of failures) {
        if (!f.tag) continue;
        if (!quarantine.has(f.quarantineKey)) {
          quarantine.set(f.quarantineKey, {
            tag: f.tag,
            stage: f.stage,
            tip: verdict.headSha,
          });
          log.warn(
            `[flume] quarantining ${f.tag} (${f.quarantineKey}) for the rest of this run: ` +
              `${f.stage}-stage failure (${f.signature})`,
          );
        }
      }
    }

    // Fold every stage-tagged signature into the consecutive-identical
    // streak (the backstop for the non-entry-scoped class quarantine can't
    // isolate, e.g. a repo-level `git worktree prune` failure, or a
    // singleton's own gate revert — nothing to quarantine either way). A
    // tick with no failure of a given stage-tagged signature clears that
    // signature's streak — only an unbroken run of the identical wall
    // counts.
    // Keyed by the stage-tagged streak key, valued by the failure record
    // itself: the stage is a fact this loop already holds, and the abort
    // below reports it rather than leaving a consumer to read it back out of
    // the signature's wording (`.claude/rules/engineering.md`, *A fact the
    // engine holds is reported, never rediscovered*).
    const thisFailures = new Map(
      failures.map((f) => [`${f.stage}:${f.signature}`, f]),
    );
    for (const key of [...failureStreaks.keys()]) {
      if (!thisFailures.has(key)) failureStreaks.delete(key);
    }
    let abort: SuperviseResult["repeatedFailure"];
    for (const [key, failure] of thisFailures) {
      const count = (failureStreaks.get(key) ?? 0) + 1;
      failureStreaks.set(key, count);
      if (count >= abortThreshold && count > (abort?.count ?? 0)) {
        // The raw signature, never the streak key — the stage rides its own
        // field, so the reported comparison key stays what the tick wrote.
        abort = { stage: failure.stage, signature: failure.signature, count };
      }
    }
    if (exitCode === EX_TERMINAL_MISCONFIG) {
      // Axis-C fail-fast: the child classified a terminal
      // misconfiguration (orphaned awake flags). The decision comes from the
      // exit signal alone — the orphaned flags definitionally defeat
      // `baton.hibernating()`, so it is never consulted here. The flags are
      // still on disk (the child leaves them); read them only to *name* the
      // orphans in the summary.
      const phases = baton.awake();
      ending ??= {
        stop: {
          hibernated: false,
          terminal: { kind: "orphaned-awake", phases },
        },
        cause: {
          reason: "terminal-misconfiguration",
          tickExitCode: exitCode,
        },
        finish: async () => {
          log.error(
            `[flume] tick exited ${exitCode} (terminal misconfiguration): ` +
              `orphaned awake flags name unknown phases: ` +
              `${phases.length > 0 ? phases.join(", ") : "(none on disk)"}; ` +
              `stopping after ${ticks} tick(s). Inspect, then ` +
              `\`flume sleep <phase>\` or fix the chain.`,
          );
        },
      };
      continue;
    }
    if (exitCode === EX_MOUNT_DEAD) {
      // Mount-dead fail-fast — once the mount is still dead (spec/loop.md,
      // *Exit codes — the run never lies to CI*). The child never got a
      // runnable chain up: it would not load, its queue would not parse, the
      // phase's declared prompt file would not read. Most of that class is
      // not retryable by waiting, and burning the remaining budget against
      // the same wall is what this arm exists to prevent — but a sibling in
      // the same wave can repair the queue the child tripped on (the
      // declared writer running over a failed parse, `spec/pending.md`,
      // *Queue reads are strict*), and so can an operator, so the wall is
      // re-read here before the run ends on it.
      //
      // The re-read is the next child's own resolves, one per leg
      // (`MOUNT_DEAD_RE_READ_LEGS` above), not a restatement of the cause:
      // which wall the *child* hit is the child's to say and it
      // already said it (`.claude/rules/engineering.md`, *Derived state is
      // computed, never restated beside its source*). What this process adds
      // is whether a wall still stands now.
      const stillDead = await stillMountDead(child.phase);
      if (stillDead !== undefined) {
        ending ??= {
          stop: { hibernated: false, mountDead: true },
          cause: { reason: "mount-dead", tickExitCode: exitCode },
          finish: async () => {
            log.error(
              `[flume] tick exited ${exitCode} (mount-dead) and ` +
                `${stillDead}; aborting after ${ticks} tick(s) instead of ` +
                `burning the remaining ticks against the same failure. ` +
                `Restore what the child named above, then re-run.`,
            );
          },
        };
        continue;
      }
      // Every leg reads clean at the tip, so the cause the child named is
      // already gone — a sibling's repair or an operator's fix landed in the
      // gap. The tick is still an error (it did no work), which the
      // non-zero-exit leg below counts; the run is not.
      log.warn(
        `[flume] tick exited ${exitCode} (mount-dead), but the chain ` +
          `resolves, its prompt reads and the queue reads at the tip now — ` +
          `the cause it named ` +
          `has been repaired since, so the run is not aborted on it`,
      );
    }
    // Read after the two exit-code axes above, never before them: a child
    // that exited 78 or 69 is a verdictless non-zero exit too, so its code is
    // an `exit`-stage signature that repeats identically every tick, and a
    // streak reaching the threshold would otherwise end a mount-dead run on
    // this abort's `1` rather than on the `69` the wall it is still standing
    // behind owes CI (spec/loop.md, *Exit codes — the run never lies to
    // CI*). Each of those axes names a specific wall; this one names a
    // repetition, which is the weaker statement and so the later one.
    if (abort) {
      const repeated = abort;
      ending ??= {
        stop: { hibernated: false, repeatedFailure: repeated },
        cause: { reason: "abort-threshold" },
        finish: async () => {
          log.error(
            `[flume] the same ${repeated.stage}-stage failure signature repeated on ` +
              `${repeated.count} consecutive ticks (${repeated.signature}); aborting ` +
              `after ${ticks} tick(s) instead of burning the remaining ticks ` +
              `on a signature that has already repeated.`,
          );
        },
      };
      continue;
    }

    if (exitCode !== 0) {
      log.warn(
        `[flume] tick process exited with code ${exitCode}; ` +
          `supervisor continuing (next tick is a fresh process)`,
      );
      // The verdictless case is already counted, at the `exitFailures`
      // composition above. What is left here is its complement: a non-zero
      // exit that *did* leave a verdict, which composed no `exit`-stage
      // record and so reached neither the accounting nor that count. The
      // producer is `flume tick`'s `EX_IOERR` (`src/exitCodes.ts`): the
      // per-phase verdict record lands before the append to the verdict
      // history is attempted, so a history that is present and unreadable
      // (`VerdictHistoryUnreadableError`, `src/tickVerdict.ts`) exits 74
      // past a record whose every stage list is empty — the tick's work is
      // on the tip and only the recording of it failed. So the verdict's
      // own errored formula above counts nothing, `exitFailures` is empty,
      // and this line is the whole of what keeps such a run off a green
      // exit (`spec/loop.md`, *Exit codes — the run never lies to CI*). It
      // says what is true of that child, that the verdict named no failure
      // of its own, rather than that nothing was written.
      if (!countedAsErrored && exitFailures.length === 0) {
        erroredTicks.push(
          `${child.phase} tick process exited ${exitCode}, ` +
            `its verdict naming no failure of its own`,
        );
      }
    }
    // spec/loop.md "Graceful stop — the stop flag": checked at the same child
    // boundary as the baton re-read `fill` makes, never mid-tick — the tick
    // that just exited always completed (merge, park, verdict, and handoff
    // ran exactly as they would have) before this is reached, and every
    // sibling still in flight finishes too. A flag written while that tick
    // was running is picked up here, ending the run even though the baton may
    // still carry awake flags — the empty-table check above never gets a
    // chance to end it on its own terms. The flag itself is left on disk;
    // there is no unstop verb.
    //
    // Absent is the only silent reading, and it is proven from the state root
    // this run holds its lock in: `existsLoudUnder` (src/fsProbe.ts) descends
    // to the flag rather than stat-ing it alone, so neither a flag that is
    // present but unstattable (a symlink loop, a permission-denied parent)
    // nor one beneath a root a plain file stands at reads as absent and ticks
    // on over an operator's unacknowledged stop — the reading a bare stat
    // takes on win32, where an obstructed ancestor is spelled `ENOENT`
    // (`.claude/rules/platform-facts.md`, *win32 reports a path through a
    // non-directory as not found*; `.claude/rules/engineering.md`, "Loud or
    // nothing"), and the one this run's own start-of-run guard
    // (`src/cliLoop.ts`) already ruled out before the first tick.
    //
    // Throwing is the disposition this boundary already takes for the same
    // failure class — `baton.hibernating()`'s `readdirSync` in `fill` throws
    // too — and it surfaces as `flume loop`'s harness-error exit (1), naming
    // the path.
    if (existsLoudUnder("stop flag", flumeDir, stopFlagPath(flumeDir))) {
      // Read where the stop was seen, not after the drain: `hibernated` is
      // the baton's state at the boundary this run stopped taking work at.
      const hibernated = baton.hibernating();
      ending ??= {
        stop: { hibernated, stoppedByFlag: true },
        cause: { reason: "stop-flag" },
        finish: async () => {
          log.info(
            `[flume] stop flag present; ending run after ${ticks} tick(s)`,
          );
          await logFrictionSummary();
        },
      };
    }
  }

  if (ending === undefined) {
    // Disk is truth: the children slept their phases and woke successors (or
    // didn't). Nothing to start and nothing in flight, so what ended the run
    // is whichever of three states the disk and the budget are in. A failed
    // tick does no baton work, so an unguarded broken chain.ts keeps a phase
    // awake and fails loudly every iteration until restored or the budget is
    // spent.
    // One read, because the phases themselves are wanted below and
    // `Baton.hibernating()` is this same list being measured — a second call
    // would be a second answer, and a child settling between them would make
    // the two disagree.
    const awake = baton.awake();
    // One read beside it, for the same reason: the arms below and the record
    // they write must name the set one answer, not two.
    const heldAwake = baton.held();
    // Which standing flags `fill` could ever have started: declared by the
    // chain, and not held. The same two conditions `fill` itself applies, so
    // "no child started and none in flight" is decided here by the reason
    // rather than by a predicate per arm that leaves a state neither claims
    // (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
    const startable = awake.filter(
      (name) =>
        (phaseOrder?.includes(name) ?? true) && !heldAwake.includes(name),
    );
    const orphans = awake.filter(
      (name) => !(phaseOrder?.includes(name) ?? true),
    );
    if (awake.length === 0) {
      ending = {
        stop: { hibernated: true },
        cause: { reason: "hibernation" },
        finish: async () => {
          log.info(`[flume] hibernating after ${ticks} tick(s)`);
          await logFrictionSummary();
        },
      };
    } else if (started >= tickBudget) {
      ending = {
        stop: { hibernated: false },
        cause: { reason: "tick-budget" },
        finish: async () => {
          log.info(`[flume] reached --max ${tickBudget}; stopping`);
          await logFrictionSummary();
        },
      };
    } else if (startable.length === 0 && orphans.length > 0) {
      // Axis C from the supervisor's side: nothing standing can be started,
      // and a flag among them names a phase the chain it resolved does not
      // declare, so there is no child left to classify it. Same verdict the
      // child's own 78 carries below — read from the roster the chain stated
      // rather than guessed at (`.claude/rules/engine-boundary.md`, *Told,
      // not inferred*).
      //
      // Read ahead of the held arm below, and naming the orphans alone: a
      // chain to fix outranks a hold to lift, and a declared phase an
      // operator put down is not an orphan.
      const phases = orphans;
      ending = {
        stop: {
          hibernated: false,
          terminal: { kind: "orphaned-awake", phases },
        },
        // No tick exit code: this wall is read off the baton and the chain's
        // roster, never off a child's exit.
        cause: { reason: "terminal-misconfiguration" },
        finish: async () => {
          log.error(
            `[flume] terminal misconfiguration: orphaned awake flags name ` +
              `phases this chain does not declare: ${phases.join(", ")}; ` +
              `stopping after ${ticks} tick(s). Inspect, then ` +
              `\`flume sleep <phase>\` or fix the chain.`,
          );
        },
      };
    } else if (startable.length === 0) {
      // Nothing startable and no orphan among the flags: every one of them
      // is a declared phase an operator holds, so `fill` started nothing and
      // never will until a hold is lifted. A clean stop, not a wall — the
      // operator put these phases down themselves, the flags stand for the
      // runs they owe, and `loopExitCode` leaves the code to the run totals
      // the way hibernation and the stop flag do.
      const phases = heldAwake.filter((name) => awake.includes(name));
      ending = {
        stop: { hibernated: false, heldPhases: phases },
        cause: { reason: "all-held" },
        finish: async () => {
          log.info(
            `[flume] every awake phase is held (${phases.join(", ")}); ` +
              `ending run after ${ticks} tick(s). ` +
              `\`flume wake <phase>\` lifts a hold.`,
          );
          await logFrictionSummary();
        },
      };
    } else {
      // Unreachable while `maxTicks` is at least one: a startable flag — one
      // the chain declares and no hold stands over — budget left, and an
      // empty table is a supervisor that may hold no child. Loud rather than
      // reported as a quiet hibernation (`.claude/rules/engineering.md`,
      // *Loud or nothing*).
      throw new Error(
        `the loop supervisor started no child for awake phase(s) ${startable.join(", ")} ` +
          `with ${tickBudget - started} of its ${tickBudget}-tick budget left: ` +
          `maxTicks is ${maxTicks}, and a supervisor that may hold no child can ` +
          `never run one. Declare supervisorPolicy.maxTicks as a positive integer.`,
      );
    }
  }
  // spec/loop.md "Crash equals stop": the run says on disk how it ended,
  // before it narrates it and before the caller releases what it holds, so the
  // record is there for every end the loop above *decided*. The one path past
  // this is the throw a non-positive `maxTicks` takes, which is a declaration
  // defect rather than a run ending: it is already as loud as a failure gets,
  // and the record exists for the ends that are quiet
  // (`.claude/rules/engineering.md`, *Loud or nothing*).
  //
  // A write that fails is reported and the run still returns its totals. The
  // run is over either way; taking the ticks, the ships and the spend down with
  // an unwritable record would cost the operator the facts that are in hand to
  // report the loss of one that is not.
  try {
    writeRunEnd(flumeDir, ending.cause);
  } catch (err) {
    log.error(
      `[flume] the run ended (${ending.cause.reason}) but its end could not ` +
        `be recorded: ${thrownMessage(err)}. \`flume status\` will read the ` +
        `previous run's record, or none.`,
    );
  }
  await ending.finish();
  return settled(ending.stop);
}

/**
 * Default {@link SuperviseLoopOptions.runTick}: spawn `flume tick` as a fresh
 * process mirroring however the supervisor itself was launched. `execArgv`
 * carries node flags (e.g. `--import tsx` when run from source); `argv[1]` is
 * the cli entrypoint (`dist/src/cli.js` built, `src/cli.ts` from source).
 * The phase the request names crosses as the child's own `--phase <name>`
 * argument (spec/loop.md, *Baton — presence wakes, absence hibernates*): the
 * supervisor tells each child what it is for rather than letting several
 * children race the baton for whichever flag they each read first.
 * `quarantinedSlugs` crosses the process boundary via the
 * `FLUME_QUARANTINED_SLUGS` env var — comma-joined `entryDeclaredKey`
 * (`src/entryKey.ts`) values, which the CLI's `tick` command reads back into
 * `DispatcherOptions.quarantinedSlugs`; omitted entirely when empty. The var
 * name predates the key and stands; a key never contains a comma, so the
 * join round-trips by construction.
 * `FLUME_TIP_CLAIM_HELD` (spec/loop.md "The loop lock and the tip claim")
 * carries this supervisor process's own pid — the one that acquired the tip
 * claim in the `loop` verb (`src/cliLoop.ts`) — so the child tick trusts the
 * claim already held instead of acquiring (and colliding on) its own.
 * `FLUME_TICK_ID` carries {@link TickChildRequest.tickId}, which the child
 * stamps onto the verdict it writes: the supervisor reads back the record
 * naming the invocation it started, never whichever one the phase's path
 * happens to hold.
 *
 * `stopSignal` is the run's teardown reaching this child: on abort the child's
 * group is signalled with SIGTERM (`spawnProcessTree`/`signalProcessTree`,
 * `src/processTree.ts` — the child leads its own process group) and the
 * promise resolves on the child's `exit` — the supervisor hands its caller a
 * settled tree, not a kill that was merely requested.
 *
 * The wait carries no bound of its own. The agent the child started leads a
 * group of its own, which this signal never reaches and a timer here could
 * only orphan: at the grace the supervisor would SIGKILL the child moments
 * before the child's own escalation reached that agent. The one timer in the
 * tree is the child's, over the tree it can see (spec/loop.md, "The loop lock
 * and the tip claim"). The cost that section names is a child wedged past its
 * handler, which holds the run open rather than releasing over a live writer
 * — the operator kills it, and the next acquirer's liveness probe reclaims
 * the claim.
 *
 * `log` is the run's own, threaded in rather than reached for: the one line
 * this runner writes — a spawn that never produced a child — is a supervisor
 * line like any other, and a logger read here instead would be the one line
 * of the run a caller's own `Logger` never saw.
 */
function defaultTickRunner(
  repoRoot: string,
  log: Logger,
): (child: TickChildRequest) => Promise<{ exitCode: number | null }> {
  return ({ phase, tickId, quarantinedSlugs, stopSignal }) =>
    new Promise((resolveExit) => {
      const env = { ...process.env };
      if (quarantinedSlugs.size > 0) {
        env.FLUME_QUARANTINED_SLUGS = [...quarantinedSlugs].join(",");
      }
      env.FLUME_TIP_CLAIM_HELD = String(process.pid);
      env.FLUME_TICK_ID = tickId;
      const child = spawnProcessTree(
        process.execPath,
        [...process.execArgv, process.argv[1]!, "tick", "--phase", phase],
        { cwd: repoRoot, stdio: "inherit", env },
      );
      // Wired by hand rather than through spawn's own `signal` option: that
      // option reports the abort as an `error` event, and a runner that
      // resolved there would hand the supervisor a still-running child.
      const signalChild = (): void => {
        signalProcessTree(child, "SIGTERM");
      };
      if (stopSignal.aborted) signalChild();
      else stopSignal.addEventListener("abort", signalChild, { once: true });
      const settle = (result: { exitCode: number | null }): void => {
        stopSignal.removeEventListener("abort", signalChild);
        resolveExit(result);
      };
      child.on("exit", (code) => settle({ exitCode: code }));
      child.on("error", (err) => {
        log.error(
          `[flume] failed to spawn 'flume tick': ${thrownMessage(err)}`,
        );
        settle({ exitCode: 1 });
      });
    });
}
