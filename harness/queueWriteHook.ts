/**
 * The package's post-write check on the pending queue (`spec/harness.md`,
 * *The prompts and their discipline*: a cap overrun is caught at the write,
 * not at the commit) — the hook a plan slice's agent is armed with, the
 * written path it reads off the provider's payload, the decode it answers
 * with, and the refusal it hands back.
 *
 * **The gate stays; this is what keeps it from firing on a finished tick.**
 * By the time the commit's schema gate reads an entry whose prose overruns a
 * cap, the tick has already spent itself, and the revert costs every turn it
 * paid for. So the same decode runs the moment the file lands, while the turn
 * that wrote it can still fix it.
 *
 * **One decode, the chain's own.** The extension an entry is held to is
 * composed by the chain — the package's fields plus whatever a consumer
 * declared beside them — so this hook loads that chain rather than composing
 * a second extension of its own (`loadChainModule`, `src/chainLoad.ts`). A
 * hook holding only the package's fields would refuse a consumer's own on
 * sight, having never been told about them, and the commit's gate would then
 * pass what the write refused (`.claude/rules/engineering.md`, *A seam gate
 * reads what the real writer wrote*).
 *
 * Two halves of one seam, so they share a file: the hook's command is
 * rendered here and parsed back here, and nothing between them reads a flag
 * the other does not spell. What the command *runs* is the sibling script
 * (`harness/queueWriteCheck.ts`), which this module never imports: the chain
 * this check loads reaches every module in the package, so a runnable script
 * inside that graph would run itself a second time, in the process already
 * running it (`siblingScript`, `src/selfScript.ts`).
 *
 * **The queue is the one in the tree the write happened in.** A fanout tick
 * writes in its own worktree, which holds a mirror of the state root at the
 * same offset, so the roots the command carries are re-resolved against the
 * tree the provider names before a written path is measured against anything
 * (`rebaseOntoTree`, `src/paths.ts`). The chain stays the dispatcher's: the
 * extension is a declaration, and the one this decode must agree with is the
 * one the commit's gate will read.
 *
 * The check is a **pre-check and says only no**: silence is not a verdict
 * that the queue is shippable, and nothing downstream reads it as one. What
 * it cannot see is a write no tool payload names a path for — a shell
 * heredoc over an entry file — which is exactly what the commit's gate is
 * still there for.
 */

import { relative, resolve } from "node:path";

import { loadChainModule } from "../src/chainLoad.ts";
import type { ProviderHook } from "../src/claudeCode.ts";
import type { FlumePaths } from "../src/flumeApi.ts";
import {
  computeStateRootRel,
  escapesRoot,
  rebaseOntoTree,
  resolvePendingDir,
} from "../src/paths.ts";
import { parsePendingQueue, type ParseError } from "../src/PendingSchema.ts";
import { readQueueOnDisk } from "../src/pendingLedger.ts";
import { siblingScript } from "../src/selfScript.ts";

/** The script the armed command invokes, beside this module. */
const CHECK_SCRIPT = "queueWriteCheck";

/**
 * The provider's event this check runs on — the one that fires after a tool
 * call has already written, which is the only moment a written file can be
 * decoded. It is the event a declared `budget`'s own hook uses, and the
 * engine composes the two registrations rather than letting either displace
 * the other (`ClaudeCodeOptions.hooks`, `src/claudeCode.ts`).
 */
const HOOK_EVENT = "PostToolUse";

/**
 * The provider's matcher narrowing that event to the tool calls that can
 * have written an entry file — the ones whose payload names the path they
 * wrote.
 *
 * Narrowed rather than armed on everything, because every match is a process
 * this check spawns: a tool call that writes nothing has no path to read and
 * nothing to decode, so matching it would cost a spawn per tool call to
 * answer nothing.
 */
const WRITE_TOOLS = "Write|Edit|MultiEdit";

/**
 * The flags the armed command carries and this module reads back: the three
 * roots a chain load resolves against, which are the engine's own answers and
 * not values this package picks (`FlumePaths`, `src/flumeApi.ts`).
 *
 * Named constants because both halves of the seam spell them, and a flag
 * renamed on one side alone is a check armed against a chain that is not the
 * one running.
 */
const REPO_ROOT_FLAG = "--repo-root";
const CONFIG_DIR_FLAG = "--config-dir";
const FLUME_DIR_FLAG = "--flume-dir";

/**
 * The check as one hook a caller arms on the provider's hook surface: the
 * event, the matcher, and this module as the command, carrying the roots the
 * agent was built over.
 *
 * The roots go on the argv because the hook is a fresh process with no
 * inheritance to read them out of — and reading them from the environment
 * would answer whichever repository's run last exported them, which is a
 * check decoding somebody else's queue. They are the dispatcher's own, so
 * they name the primary checkout; which *tree* a write is measured in is the
 * provider's statement on the payload rather than a fourth root
 * ({@link WriteSite}), because one armed command answers every tick the
 * agent it rides on runs.
 */
export function queueWriteHook(paths: FlumePaths): ProviderHook {
  return {
    event: HOOK_EVENT,
    matcher: WRITE_TOOLS,
    command: siblingScript(import.meta.url, CHECK_SCRIPT).argv([
      REPO_ROOT_FLAG,
      paths.repoRoot,
      CONFIG_DIR_FLAG,
      paths.configDir,
      FLUME_DIR_FLAG,
      paths.flumeDir,
    ]),
  };
}

/**
 * The other half: the roots this invocation was armed with, read back off its
 * own argv.
 *
 * An unknown flag throws rather than being skipped — the argv has exactly one
 * author, so a token this parse does not know is a seam that has already come
 * apart, and decoding a queue under a root nobody named would be the quiet
 * version of that.
 */
function parseRootArgs(argv: string[]): FlumePaths {
  const roots: Partial<Record<string, string>> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === undefined) break;
    if (value === undefined) {
      throw new Error(`queue write hook: ${flag} was passed no value`);
    }
    if (
      flag !== REPO_ROOT_FLAG &&
      flag !== CONFIG_DIR_FLAG &&
      flag !== FLUME_DIR_FLAG
    ) {
      throw new Error(`queue write hook: unknown argument ${flag}`);
    }
    roots[flag] = value;
  }
  const repoRoot = roots[REPO_ROOT_FLAG];
  const configDir = roots[CONFIG_DIR_FLAG];
  const flumeDir = roots[FLUME_DIR_FLAG];
  if (repoRoot === undefined || configDir === undefined || flumeDir === undefined) {
    throw new Error(
      `queue write hook: the armed command named no ${[
        [REPO_ROOT_FLAG, repoRoot],
        [CONFIG_DIR_FLAG, configDir],
        [FLUME_DIR_FLAG, flumeDir],
      ]
        .filter(([, value]) => value === undefined)
        .map(([flag]) => flag)
        .join(", ")}`,
    );
  }
  return { repoRoot, configDir, flumeDir };
}

/**
 * Where one matched tool call wrote: the tree the invocation runs in, and the
 * path it wrote.
 */
interface WriteSite {
  /**
   * The checkout the tool ran in — a fanout tick's own worktree, a
   * singleton's (`spec/worktrees.md`, *Singleton runs in a worktree*), and
   * never this hook process's own directory.
   */
  readonly tree: string;
  /** The path the tool wrote, absolute. */
  readonly written: string;
}

/**
 * The site the matched tool call wrote at, or `undefined` where the payload
 * names no path.
 *
 * Both halves are read off the payload the provider states rather than
 * reconstructed from anything (`.claude/rules/engine-boundary.md`, *Told, not
 * inferred*): the tool's own input carries the file it was given, and the
 * payload's `cwd` is the directory the provider ran it in — the one the
 * engine started this agent in (`Agent`, `src/Agent.ts`), which is what a
 * relative path is placed against and which tree the write happened in.
 */
function writeSite(payload: Record<string, unknown>): WriteSite | undefined {
  const input = payload.tool_input;
  const file =
    input && typeof input === "object"
      ? (input as Record<string, unknown>).file_path
      : undefined;
  if (typeof file !== "string" || file === "") return undefined;
  const cwd = payload.cwd;
  if (typeof cwd !== "string" || cwd === "") {
    throw new Error(
      `queue write hook: the provider's hook input names ${file} with no cwd to place it against`,
    );
  }
  return { tree: cwd, written: resolve(cwd, file) };
}

/** The call this check has nothing to say about — no refusal, no line. */
const SILENT = "";

/**
 * One tool call answered: the roots off `argv`, the written path off the
 * provider's hook input, and the queue's own refusal — or nothing.
 *
 * The chain is loaded only once a write under the queue is in hand, so a
 * slice's every other write costs this process and no more. Where the queue
 * decodes clean, or the write landed elsewhere, the agent hears nothing: a
 * line on every write would train the reader to skip the one that refuses.
 */
export async function queueWriteOutcome(
  argv: string[],
  hookInput: string,
): Promise<string> {
  const paths = parseRootArgs(argv);
  const parsedInput: unknown = JSON.parse(hookInput);
  if (!parsedInput || typeof parsedInput !== "object") {
    throw new Error("queue write hook: the provider's hook input is not an object");
  }
  const site = writeSite(parsedInput as Record<string, unknown>);
  if (site === undefined) return SILENT;

  // The state root of the tree the write happened in, which on every fanout
  // tick is not the one the armed command carries: the roots on the argv are
  // the dispatcher's — the primary checkout's — while the agent writes in its
  // own worktree, so a write measured against those alone reads as outside
  // the queue and this check is silent on the writes it exists for. The
  // offset the root sits at is the engine's own fold and the re-resolution
  // its one spelling, shared with the gate points and the ledger's landing
  // rewrite (`computeStateRootRel`, `rebaseOntoTree`, `src/paths.ts`): a root
  // relocated outside the repository has no mirror in any checkout, so it
  // passes through and every tree reads the one root they share.
  //
  // Both roots move or neither does, for the reason the ledger's own rebase
  // states (`src/pendingLedger.ts`): the listing below descends from the
  // state root to the queue, so rebasing one of the two would hand it a
  // descent that no longer reaches.
  const stateRoot = rebaseOntoTree(
    site.tree,
    paths.flumeDir,
    computeStateRootRel(paths.repoRoot, paths.flumeDir),
  );
  // The queue the package's own surfaces address — its fence glob, its
  // prompts, its gates — through the engine's one resolver, so a write is
  // measured against the directory those name and never a second spelling
  // (`queueDir`, `harness/layout.ts`).
  const queueDir = resolvePendingDir(stateRoot);
  if (!underQueue(queueDir, site.written)) return SILENT;

  // The chain is the dispatcher's own, at the roots the command carries:
  // which file is the chain is `configDir`'s to say and a write landing in a
  // worktree moves nothing about it, and the extension this decode must
  // agree with is the one the commit's gate was built from
  // (`pendingGate`, `src/builtinGates.ts`).
  const { chain } = await loadChainModule(paths);
  const files = readQueueOnDisk(stateRoot, queueDir);
  // A queue directory that is gone a moment after a write under it landed:
  // nothing to decode and nothing this check can say about it, which the
  // listing already reports as absence rather than as emptiness.
  if (files === null) return SILENT;
  const parsed = parsePendingQueue(
    files,
    chain.entryExtension,
    chain.maxEntryDepth,
  );
  if (parsed.ok) return SILENT;

  const text = refusal(site.tree, queueDir, parsed.errors);
  return `${JSON.stringify(additionalContext(text))}\n`;
}

/**
 * Whether a written path is a file the queue directory holds — strictly
 * under it, so the directory itself is not one of its own entries.
 */
function underQueue(queueDir: string, written: string): boolean {
  return relative(queueDir, written) !== "" && !escapesRoot(queueDir, written);
}

/**
 * The refusal as the agent reads it: the queue, every violation with the file
 * that carries it, and the one thing to do about it.
 *
 * Every error the decode reported, not a first few: the writer is one tick
 * fixing its own queue, and a truncated list sends it back around for the
 * violation that was held back.
 */
function refusal(
  tree: string,
  queueDir: string,
  errors: readonly ParseError[],
): string {
  // Named against the tree the write happened in, which is the spelling the
  // writing turn can act on: a state root relocated outside every checkout
  // has no name there, so it is named absolutely rather than as the climb out
  // of one (`computeStateRootRel`, `src/paths.ts`, is that fold).
  const rel = computeStateRootRel(tree, queueDir) ?? queueDir;
  const lines = errors.map((e) => `  [${e.file}] ${e.path}: ${e.message}`);
  return [
    `flume: ${rel} does not decode after that write — ${errors.length} schema violation(s), ` +
      `the same read the plan commit's gate runs:`,
    ...lines,
    `Fix them in this turn — a commit carrying this queue is reverted by that gate.`,
  ].join("\n");
}

/**
 * The refusal in the shape {@link HOOK_EVENT} hands text to the agent's next
 * turn. Provider shape, spelled at the one site that writes it.
 */
function additionalContext(text: string): unknown {
  return {
    hookSpecificOutput: {
      hookEventName: HOOK_EVENT,
      additionalContext: text,
    },
  };
}
