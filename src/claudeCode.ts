/**
 * The `claude` CLI as an {@link Agent} — the one provider this tree ships.
 *
 * Everything here is Claude Code's own shape: the argv its flags spell, the
 * settings blob its budget hook and its memory exclusions are armed through,
 * the rejection an aborted invocation settles with, and the extraction that
 * lifts its closing prose out of a transcript. A second provider is a
 * sibling module implementing the same seam, not an edit here
 * (`src/Agent.ts`).
 */

import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import {
  assistantTurnText,
  isAssistantEvent,
  isResultEvent,
  parseNdjsonLine,
} from "./streamJson.js";
import {
  budgetHookCommand,
  HOOK_EVENT_NAME,
  type BudgetDeclaration,
} from "./budgetHook.js";
import { spawnProcessTree, terminateProcessTree } from "./processTree.js";
import {
  isWin32ShimSpawnFailure,
  shimRetryRefusal,
  wordShimRetryWouldRewrite,
} from "./spawnShim.js";
import type { Agent, AgentEnding } from "./Agent.js";

/**
 * Options for the `claudeCode()` provider. All fields are optional; defaults
 * match the harness's expected runtime (worktree-scoped, permissions skipped,
 * text streaming). Set `outputFormat: "stream-json"` to pair with
 * `withTerminalRenderer`.
 */
export interface ClaudeCodeOptions {
  /** Path to the `claude` binary. Default: resolves from PATH. */
  binary?: string;
  /**
   * Pass `--dangerously-skip-permissions`. Default is `true`: autonomous
   * operation requires it — no tick can pause on a permission prompt — and
   * every Flume tick, singleton and fanout alike, runs in a worktree the
   * harness controls (spec/worktrees.md, "Singleton runs in a worktree").
   * The fence and gates contain what lands in a commit; they do not contain
   * what the agent does to the host mid-tick. Disable if running against a
   * directory you don't trust the agent in.
   */
  dangerouslySkipPermissions?: boolean;
  /**
   * Output format. `"text"` (default) produces human-readable streaming
   * output. `"stream-json"` adds `--output-format stream-json --verbose` to
   * the argv — required by `withTerminalRenderer` and recommended whenever
   * a downstream consumer wants structured per-turn events.
   */
  outputFormat?: "text" | "stream-json";
  /**
   * Load the user's own MCP configuration too. Default is `false`:
   * `--strict-mcp-config` rides the argv, so a tick loads only the MCP
   * configuration the chain hands it. A headless `claude -p` otherwise boots
   * every MCP server the invoking user's own config names — by-user runtime
   * state a stateless tick excludes, and a wedged inherited server has held a
   * finished agent's process open and stalled a whole fanout wave. Set to
   * `true` to inherit anyway; the flag is then omitted.
   */
  inheritUserMcp?: boolean;
  /**
   * Load the operator's own Claude Code configuration too. Default is
   * `false`, which takes two flags rather than one: `--setting-sources
   * project` rides the argv, and the invocation's own settings carry
   * `claudeMdExcludes` over the operator's configuration directory
   * ({@link userMemoryExcludes}). So a tick loads only the settings,
   * instructions, rules and hooks the repository carries. A headless
   * `claude -p` otherwise reads the invoking user's own settings sources as
   * well, and finds that user's memory a second way whatever the sources say
   * — by-user runtime state a stateless tick excludes, and the operator's
   * instructions, rules and hooks are input the repository cannot see, so a
   * tick that read them would behave differently on two hosts off the same
   * commit. Set to `true` to inherit anyway; the flag and the exclusions are
   * then both omitted. A declared {@link ClaudeCodeOptions.budget} keeps its
   * hook either way — the two halves reach the agent as one `--settings`
   * value ({@link invocationSettings}).
   */
  inheritUserSettings?: boolean;
  /**
   * Pass `--model <value>`. No default: undeclared, the flag is omitted and
   * the binary's own default applies.
   */
  model?: string;
  /**
   * Report the room this invocation has left, mid-session. Declared, the
   * adapter registers a hook of its own on this invocation's settings alone
   * — never on the user's — that hands the agent a budget line after a tool
   * call: context used against the declared window, elapsed wall clock, and
   * tool calls so far, at the declared cadence and on each declared
   * threshold crossed. Undeclared, no hook is registered and the argv is
   * unchanged.
   */
  budget?: BudgetDeclaration;
  /** Extra flags appended to the `claude` argv (after the format flags). */
  extraArgs?: string[];
}

/**
 * Spawn `claude -p` with the rendered prompt on stdin. Captures stdout +
 * stderr, returns the exit code. Streaming callbacks fire on each chunk so
 * the dispatcher can surface progress.
 *
 * The process leads its own group (`spawnProcessTree`, `src/processTree.ts`),
 * and an abort takes that whole group down and settles on its `close`
 * (`AgentInvocation.signal`, `src/Agent.ts`) — `claude` spawns tools and MCP
 * servers of its own, and every one of them writes in the tick's worktree,
 * so the direct child is never the tree. Where the teardown reports it
 * delivered nothing, that wait is owed to no one and the abort settles at
 * once (`onAbort` below).
 *
 * A win32 shim spawn failure (`src/spawnShim.ts`) retries once through the
 * shell, which re-parses the argv it is handed. Whether this invocation's
 * argv survives that re-parse is the shared predicate's to say
 * (`wordShimRetryWouldRewrite`, `src/spawnShim.ts`), read here exactly as
 * the detection already is; only the mechanics stay local, because a
 * streaming child is abandoned and re-run rather than re-awaited. The word
 * that reaches that predicate first is the `--settings` value this adapter
 * composes — inline JSON whose every quote the re-parse eats
 * ({@link invocationSettings} below). A default invocation carries that word,
 * so on win32 the two cannot both be had: a `claude` node reaches only
 * through the shell is told so and refused, and the remedy is a binary node
 * spawns directly — the native install rather than an npm `.cmd` shim — or
 * `inheritUserSettings: true` on an agent declaring no `budget`, which gives
 * up the exclusions to get the fallback.
 */
export function claudeCode(opts: ClaudeCodeOptions = {}): Agent {
  const binary = opts.binary ?? "claude";
  const skipPerms = opts.dangerouslySkipPermissions ?? true;
  const inheritUserMcp = opts.inheritUserMcp ?? false;
  const inheritUserSettings = opts.inheritUserSettings ?? false;
  const outputFormat = opts.outputFormat ?? "text";
  const formatArgs =
    outputFormat === "stream-json"
      ? ["--output-format", "stream-json", "--verbose"]
      : [];
  const extra = opts.extraArgs ?? [];
  // Rendered once, as the agent is built: a declaration the hook cannot be
  // run on throws here, where a chain author is standing, rather than once
  // per tool call into a hook's stderr.
  const budgetHooks =
    opts.budget === undefined ? undefined : budgetHookSettings(opts.budget);

  return {
    name: "claude-code",
    invoke({
      cwd,
      prompt,
      signal,
      timeoutMs,
      killGraceMs,
      onStdout,
      onStderr,
      extraEnv,
    }) {
      return new Promise((resolve, reject) => {
        // The env the child will run under, which is where the exclusions
        // below read the operator's configuration directory from: a chain
        // that moved it for this invocation (`AgentInvocation.extraEnv`,
        // `src/Agent.ts`) moved it for the memory lookup too, so one merge
        // serves the spawn and the settings rather than two readings that
        // can disagree.
        const childEnv = { ...process.env, ...extraEnv };
        const args = [
          "-p",
          ...formatArgs,
          ...(skipPerms ? ["--dangerously-skip-permissions"] : []),
          ...(inheritUserMcp ? [] : ["--strict-mcp-config"]),
          ...(inheritUserSettings ? [] : ["--setting-sources", "project"]),
          ...(opts.model !== undefined ? ["--model", opts.model] : []),
          ...invocationSettings(
            inheritUserSettings ? undefined : userMemoryExcludes(childEnv),
            budgetHooks,
          ),
          ...extra,
        ];

        const effective = combineSignals(signal, timeoutMs);

        const run = (useShell: boolean): void => {
          // Aborted before this attempt started: there is no tree to take
          // down, and spawning one only to signal it would leave a process
          // the caller was already told to stop.
          if (effective?.aborted) {
            reject(abortError(effective.reason));
            return;
          }
          const proc = spawnProcessTree(binary, args, {
            cwd,
            stdio: ["pipe", "pipe", "pipe"],
            ...(useShell ? { shell: true } : {}),
            ...(extraEnv ? { env: childEnv } : {}),
          });

          let stdout = "";
          let stderr = "";
          // Set when this proc is superseded by the shell retry; its late
          // 'close' (spawn failures can emit both) must not settle the promise.
          let abandoned = false;
          // Set when the abort below fired, so 'close' knows the exit it is
          // seeing is the teardown's rather than the agent's own.
          let aborted = false;
          // Set when that abort settled over a teardown that reached nothing,
          // so the stream listeners below know the invocation they were
          // reading for is over and whatever the orphaned tree writes next
          // belongs to no one (`onAbort`).
          let orphaned = false;

          // Wired by hand rather than through spawn's own `signal` option:
          // that option kills the direct child only and reports the abort as
          // an 'error' event, so the promise settled while the tools and MCP
          // servers `claude` spawned were still running under the state root
          // the caller is about to release. Here the abort signals the whole
          // group, and settlement waits for that group's 'close' rather than
          // the direct child's 'exit': 'close' is every writer on the pipes
          // letting go, so what the wait buys is exactly the guarantee the
          // release depends on — no writer left under the state root when the
          // claim over it goes (`spec/loop.md`, *The loop lock and the tip
          // claim*).
          //
          // A teardown that delivered nothing owes that wait to no one. Over
          // a child the host has already reaped — `claude` returning while a
          // tool or an MCP server it spawned still holds the pipes open — the
          // group's pid is the host's to re-hand, so the teardown refuses it
          // and reports the refusal rather than leaving it to be inferred
          // ({@link terminateProcessTree}, `src/processTree.ts`). No 'exit'
          // is owed and the 'close' the grandchild is holding may never come,
          // so the abort settles here, on the decision already made, carrying
          // whatever ending the host stated for the child it reaped.
          //
          // That grandchild then outlives the invocation, and this is the one
          // path where this provider returns over a live process its own
          // spawn started: a declared degradation, bounded by the refusal
          // immediately above it (`.claude/rules/engineering.md`, *Loud or
          // nothing*). Nothing of the agent's transcript is substituted — the
          // invocation reaches the dispatcher as the abort it decided, never
          // as a result read off output still being written — and the stream
          // listeners stay attached while discarding every chunk from the
          // settlement on: attached is what keeps the pipes draining, so the
          // orphan cannot wedge on a full one, and discarding is what keeps
          // its bytes from reaching a caller already told this invocation
          // aborted. Past that point neither capture grows and neither
          // callback the caller handed in is called again; a chunk that was
          // read before it is the agent's own and is forwarded as ever.
          const onAbort = (): void => {
            aborted = true;
            const delivered = terminateProcessTree(proc, {
              ...(killGraceMs !== undefined ? { graceMs: killGraceMs } : {}),
            });
            if (delivered) return;
            orphaned = true;
            reject(
              abortError(
                effective?.reason,
                statedEnding(proc.exitCode, proc.signalCode),
              ),
            );
          };
          effective?.addEventListener("abort", onAbort, { once: true });
          const release = (): void => {
            effective?.removeEventListener("abort", onAbort);
          };

          proc.stdout.setEncoding("utf8");
          proc.stderr.setEncoding("utf8");

          proc.stdout.on("data", (chunk: string) => {
            if (orphaned) return;
            stdout += chunk;
            onStdout?.(chunk);
          });

          proc.stderr.on("data", (chunk: string) => {
            if (orphaned) return;
            stderr += chunk;
            onStderr?.(chunk);
          });

          proc.on("error", (err) => {
            if (abandoned) return;
            release();
            // Detection and the verdict on this argv are both shared; the
            // mechanics stay here — a streaming proc is abandoned and
            // re-run, not re-awaited.
            if (!useShell && isWin32ShimSpawnFailure(err)) {
              const rewritten = wordShimRetryWouldRewrite([binary, ...args]);
              if (rewritten !== undefined) {
                reject(shimRetryRefusal(binary, rewritten, err));
                return;
              }
              abandoned = true;
              run(true);
              return;
            }
            reject(err);
          });
          proc.on("close", (exitCode, signal) => {
            if (abandoned) return;
            release();
            const ending = statedEnding(exitCode, signal);
            // The tree this invocation started is gone — only now is the
            // abort the caller asked for an accomplished fact, so only now
            // does it settle, as the error the dispatcher classifies as a
            // platform-preempt — carrying the ending the kill produced, which
            // nothing else on the rejection path states. A close reporting
            // neither a code nor a signal leaves that ending unstated, which
            // the abort rejection carries as absent and the clean path below
            // refuses outright.
            if (aborted) {
              reject(abortError(effective?.reason, ending));
              return;
            }
            if (ending === undefined) {
              reject(
                new Error(
                  `agent process closed reporting neither an exit code nor a signal (${binary})`,
                ),
              );
              return;
            }
            resolve({
              ...ending,
              stdout,
              stderr,
              finalMessage: extractFinalMessage(stdout),
            });
          });

          // A failed spawn destroys stdin with the prompt write still queued,
          // which raises on the stream; settlement is owned by the proc-level
          // 'error'/'close' handlers above.
          proc.stdin.on("error", () => {});
          proc.stdin.write(prompt);
          proc.stdin.end();
        };

        run(false);
      });
    },
  };
}

/**
 * Everything this invocation declares to the provider as settings of its
 * own, as the `--settings` word — or no word at all, where the chain
 * declared neither half.
 *
 * One word for both halves, because the flag is one value: a second
 * `--settings` replaces the first rather than merging with it — probed on
 * Claude Code 2.1.332, where an exclusion passed ahead of a second `settings`
 * word stopped applying — so the memory exclusions and a declared budget's
 * hook are composed here or one of them is silently the only one that
 * arrives.
 *
 * Inline JSON rather than a settings file: the flag takes either, and a
 * value that never lands on disk cannot be read by a second invocation, left
 * behind by a tick that was killed, or confused with the settings the user
 * maintains.
 *
 * It is also the word of this argv a win32 shell retry cannot carry, which
 * that retry refuses on rather than quotes: the fence this value would need
 * is the one `cmd.exe` applies over a batch shim, and `hostShellWord`
 * (`src/shellWord.ts`) is written for the shell the provider runs a hook's
 * command in, which is not that shell. An invocation whose spawn needs the
 * shim fallback is told it cannot have both (`shimRetryRefusal`,
 * `src/spawnShim.ts`), and the remedy is a binary node can spawn directly or
 * an agent that inherits the operator's settings and declares no budget —
 * the one shape that puts no word here.
 */
function invocationSettings(
  claudeMdExcludes: string[] | undefined,
  hooks: BudgetHookSettings | undefined,
): string[] {
  const settings = {
    ...(claudeMdExcludes === undefined ? {} : { claudeMdExcludes }),
    ...(hooks ?? {}),
  };
  if (Object.keys(settings).length === 0) return [];
  return ["--settings", JSON.stringify(settings)];
}

/**
 * The operator's own Claude Code configuration directories, as the
 * `claudeMdExcludes` globs that keep every CLAUDE.md and rules page under
 * them out of a default tick.
 *
 * `--setting-sources project` is not enough on its own, and this is why.
 * That flag selects *settings sources*, and the operator's memory file is
 * reachable a second way: the provider walks every ancestor directory of the
 * invocation's cwd and loads `<dir>/.claude/CLAUDE.md` and
 * `<dir>/.claude/rules/*.md` as **project** memory, which no source
 * selection gates. A worktree anywhere under the operator's home therefore
 * reads `~/.claude/CLAUDE.md` labelled as the repository's own instructions.
 * Probed on Claude Code 2.1.332 (linux): under `--setting-sources project` a
 * cwd outside that tree loads none of it and a cwd inside loads all of it,
 * and `claudeMdExcludes` over the directory drops the memory file and the
 * rules pages together while the repository's own CLAUDE.md and
 * `.claude/rules/*.md` stay. The key is matched by picomatch against
 * absolute paths with `\` folded to `/`, and applies to exactly the User,
 * Project and Local memory types — the three a tick must not inherit, where
 * an organization's managed memory is not excludable and is not by-user
 * state either.
 *
 * Two directories, because two things can be true at once. `<home>/.claude`
 * is what the ancestor walk finds, whatever the configuration directory is
 * set to; `CLAUDE_CONFIG_DIR` is where the operator's own memory lives when
 * it is set, which is the provider's own resolution of the directory
 * (`${CLAUDE_CONFIG_DIR:-$HOME/.claude}`, same version). A relative or empty
 * value is read as unset: by the provider's own warning over one, the
 * directory is then worked out from each of the current, launch and home
 * folders in turn, so there is no one path to exclude — and a pattern built
 * from the wrong one would exclude the repository's own memory instead of
 * the operator's, which a relative `.` reaches in one step. The home default still rides, so what is given
 * up in that configuration is the exclusion of a relocated directory, never
 * the repository's instructions.
 */
function userMemoryExcludes(env: NodeJS.ProcessEnv): string[] {
  const declared = env.CLAUDE_CONFIG_DIR;
  const dirs = [
    join(homedir(), ".claude"),
    ...(declared !== undefined && isAbsolute(declared) ? [declared] : []),
  ];
  // Folded exactly as the provider folds the candidate it matches — `\` to
  // `/`, which `join` and a declared value both produce on win32 — and any
  // trailing separator dropped, which would otherwise leave `//**` in the
  // pattern and match nothing.
  const globs = dirs.map(
    (dir) => `${dir.replaceAll("\\", "/").replace(/\/+$/, "")}/**`,
  );
  return [...new Set(globs)];
}

/**
 * The settings half a declared budget composes: its hook, on this
 * invocation's settings alone. The hook runs after every tool call — `"*"`
 * is the matcher that says so — and what it does with each one is the hook's
 * own (`budgetLineDue`, `src/budgetHook.ts`).
 */
function budgetHookSettings(budget: BudgetDeclaration): BudgetHookSettings {
  return {
    hooks: {
      [HOOK_EVENT_NAME]: [
        {
          matcher: "*",
          hooks: [{ type: "command", command: budgetHookCommand(budget) }],
        },
      ],
    },
  };
}

/**
 * The shape {@link budgetHookSettings} hands {@link invocationSettings} —
 * named so the composition's two halves are typed rather than spread as
 * anonymous objects.
 */
interface BudgetHookSettings {
  hooks: Record<
    string,
    { matcher: string; hooks: { type: string; command: string }[] }[]
  >;
}

/**
 * The ending a host stated for this invocation's child, from the pair every
 * report of one carries: a code, or — posix only — the signal that ended it.
 * Neither is substituted for the other, so a signal kill records the signal
 * rather than a sentinel code no exit ever produced (`spec/loop.md`, *The
 * no-commit taxonomy*). `undefined` is an ending the host did not state,
 * which each caller refuses or carries as absent rather than inventing one
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * One derivation for the two places the pair is read: a 'close' event's own
 * arguments on the settling path, and the reaped child's `exitCode` /
 * `signalCode` on the abort path, which has no event left to read
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*). Both
 * sources can hand back `undefined` where the type says otherwise — an
 * emitter settling a 'close' with one argument, a child reaped before node
 * recorded either field — so the discrimination is on the value, never on
 * the declared nullability.
 */
function statedEnding(
  exitCode: number | null,
  signal: NodeJS.Signals | null,
): AgentEnding | undefined {
  if (typeof signal === "string") return { exitCode: null, signal };
  if (typeof exitCode === "number") return { exitCode };
  return undefined;
}

/**
 * The rejection an aborted invocation settles with, in the shape Node's own
 * `spawn({ signal })` produced before the teardown above replaced it: `name`
 * and `code` are the two keys a tick's classifier reads
 * (`invokeAgent`, `src/tickAttempt.ts`), and the signal's own reason rides as
 * `cause` so a
 * timeout and a stop signal stay distinguishable to a reader.
 *
 * `ending` rides beside them whenever the host said how the child died:
 * read off the 'close' the teardown waited for when the abort tore a live
 * tree down, and off the reaped child's own fields when the teardown found
 * nothing left to signal ({@link statedEnding}). Either way it is in hand
 * exactly where the rejection is minted, and dropping it would leave the
 * preempt record naming the abort with no ending at all (`spec/loop.md`,
 * *The no-commit taxonomy*). Absent for an abort that fired before the
 * spawn, where there is no process and so no ending to state — and for a
 * child whose ending the host never stated at all.
 *
 * Exported for the one consumer that drives this mint through that classifier
 * rather than re-spelling the keys beside it (`tests/Dispatcher.test.ts`) —
 * the agreement neither side now asserts in prose.
 */
export function abortError(reason: unknown, ending?: AgentEnding): Error {
  const err = new Error("The operation was aborted", { cause: reason }) as Error & {
    code?: string;
    ending?: AgentEnding;
  };
  err.name = "AbortError";
  err.code = "ABORT_ERR";
  if (ending !== undefined) err.ending = ending;
  return err;
}

function combineSignals(
  signal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): AbortSignal | undefined {
  if (timeoutMs === undefined) return signal;
  const timeout = AbortSignal.timeout(timeoutMs);
  if (signal === undefined) return timeout;
  return AbortSignal.any([signal, timeout]);
}

/**
 * The agent's final message, lifted from the full captured stdout — the
 * spec/chain.md "The agent seam" extraction every `Agent.invoke`
 * implementation owns for its own transcript shape. Unbound: a caller that
 * persists this (the dispatcher's clean-exit record — `spec/loop.md`, "The
 * no-commit taxonomy") applies its own size policy — record-size bounding
 * is not provider shape.
 *
 * `claudeCode({ outputFormat: "stream-json" })` produces NDJSON on stdout,
 * not prose — tailing it raw forwards escaped-JSON assistant/result events
 * plus cost/usage metadata, exactly the noise this extraction exists to
 * replace with the agent's closing prose. Three cases:
 *
 *  - stream-json: the terminal `result` event's `result` text (Claude Code
 *    puts the final assistant message there verbatim).
 *  - stream-json with no result text: the last `assistant` turn's
 *    concatenated text blocks.
 *  - plain text (`outputFormat: "text"`, the default): stdout already IS the
 *    final message, returned trimmed and unchanged — no stream-json events
 *    to parse.
 *
 * When stream-json was detected but neither event carried text, falls back
 * to the raw transcript trimmed — never empty, which would silently drop
 * whatever the agent closed on (`.claude/rules/engineering.md`, "Loud or
 * nothing").
 */
export function extractFinalMessage(stdout: string): string {
  let sawStreamJson = false;
  let resultText: string | undefined;
  let lastAssistantText: string | undefined;

  for (const raw of stdout.split("\n")) {
    const parsed = parseNdjsonLine(raw);
    if (parsed.kind !== "event") continue;
    const e = parsed.event;
    if (typeof e.type !== "string") continue;
    sawStreamJson = true;
    if (isResultEvent(e)) {
      if (typeof e.result === "string" && e.result.trim().length > 0) {
        resultText = e.result.trim();
      }
    } else if (isAssistantEvent(e)) {
      const text = assistantTurnText(e);
      if (text.length > 0) lastAssistantText = text;
    }
  }

  if (!sawStreamJson) return stdout.trim();
  if (resultText !== undefined || lastAssistantText !== undefined) {
    return (resultText ?? lastAssistantText) as string;
  }
  return stdout.trim();
}
