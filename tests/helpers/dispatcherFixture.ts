/**
 * One job — *what a suite driving a real tick needs around it*: the temp-repo
 * fixture and the verdict/chain fixtures the dispatcher suite (`dispatcherSuite.ts`) and
 * `loopSupervisor.test.ts` both drive, the wrapper a fake agent's body
 * runs under so a throw in there survives the tick's absorption of it
 * ({@link runAgentBody}), the door a case reads the queue on disk through
 * ({@link queueOnDisk}) in a settled form and a probing one, and the door a
 * case reads a wave's shipped set through ({@link expectShippedTags}) so an
 * absent result reds as the absence it is.
 * Shared rather than copied when the supervisor suites moved out of
 * `Dispatcher.test.ts` alongside `src/loopSupervisor.ts` — two copies of one
 * fixture is a second thing that can go stale (`.claude/rules/engineering.md`, "Derived state is computed,
 * never restated beside its source").
 *
 * Not *.test.ts, so neither vitest lane collects it as a suite of its own.
 */

import { mkdirSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect } from "vitest";

import type { Logger } from "../../src/log.ts";
import type { TickResult } from "../../src/Phase.ts";
import type { TickChildRequest } from "../../src/loopSupervisor.ts";
import {
  parsePendingQueue,
  type PendingEntry,
} from "../../src/PendingSchema.ts";
import { readQueueOnDisk } from "../../src/pendingLedger.ts";
import { thrownMessage } from "../../src/thrown.ts";
import { tickVerdictPath, type TickVerdict } from "../../src/tickVerdict.ts";
import { RUNTIME_IGNORES } from "../../src/runtimeIgnores.ts";

import { mkTempDir } from "./fixtureRoot.ts";
import {
  minimalChainSrc,
  type MinimalChainDeclarations,
} from "./repoChain.ts";
import { exec } from "./subprocess.ts";

/** A logger that swallows every level — the default for suites asserting on facts, not output. */
export const silent: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

/**
 * A minimally-valid {@link TickVerdict} — every field `readTickVerdicts`'s
 * structural check requires, defaulted to a clean committed tick. Tests that
 * stub a real `flume tick` child process (writing the verdict file
 * directly, as `superviseLoop`'s own suites do) build off this so a stub
 * missing a required field doesn't silently read back as "no verdict".
 */
export function verdictFixture(over: Partial<TickVerdict> = {}): TickVerdict {
  return {
    phaseName: "build",
    tags: [],
    committed: true,
    gateResults: [],
    shippedTags: [],
    mergeOutcomes: [],
    invocations: [],
    timings: [],
    summary: "build shipped nothing → hibernate",
    headSha: "0".repeat(40),
    at: "2024-01-01T00:00:00.000Z",
    ...over,
  };
}

/**
 * Where a child `flume tick` of `phase` leaves its verdict, with the
 * directory the real writer creates (`writeTickVerdict`, `src/tickVerdict.ts`)
 * already in place.
 *
 * The accessor {@link plantChildVerdict} writes through, and what a case
 * reaching that path for anything else takes: reading the record standing
 * there, removing it, denying it. One accessor rather than a path spelled
 * twice. The `mkdir` is what each of those would otherwise repeat — and a
 * suite that goes on to deny the path structurally
 * (`tests/helpers/denial.ts`) needs the parent standing, since denial never
 * creates one.
 */
export function childVerdictPath(flumeDir: string, phase: string): string {
  const p = tickVerdictPath(flumeDir, phase);
  mkdirSync(dirname(p), { recursive: true });
  return p;
}

/**
 * What a stub hands {@link plantChildVerdict}: the writing child's request —
 * the phase whose path the record lands at and the invocation identity it is
 * stamped with — and whatever of the verdict that child is meant to report
 * differs from {@link verdictFixture}'s clean committed tick.
 *
 * `tickId` is required because it is the stamp the read keys on, and `phase`
 * because it decides the path; everything else is the case's own. A stub
 * holding a whole {@link TickChildRequest} spreads it; one holding a built
 * verdict spreads that first, so the request's identity wins over whatever it
 * carried.
 */
export type PlantedChildVerdict = Partial<TickVerdict> &
  Pick<TickChildRequest, "phase" | "tickId">;

/**
 * Plant at `phase`'s verdict path the record a child of that phase wrote,
 * stamped with the identity of the child that wrote it, and hand the record
 * back so a case can pin the set it judged was populated
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 *
 * The one door a stub standing in for a real `flume tick` child writes
 * through. `readTickVerdict` (`src/tickVerdict.ts`) answers undefined when
 * the record's `tickId` is not the one the supervisor asked for, so a stub
 * that leaves the stamp off sends every case that reads it down
 * `superviseLoop`'s no-verdict arm — green only where the case wanted that
 * arm anyway. {@link PlantedChildVerdict} requiring the identity is what
 * makes it unforgettable, in place of a comment at each site.
 */
export async function plantChildVerdict(
  flumeDir: string,
  planted: PlantedChildVerdict,
): Promise<TickVerdict> {
  const { phase, ...verdict } = planted;
  const record = verdictFixture(verdict);
  await writeFile(
    childVerdictPath(flumeDir, phase),
    JSON.stringify(record),
    "utf8",
  );
  return record;
}

// ---------- agent bodies ----------

const thrownInBodies: string[] = [];

/**
 * A throw a case makes **as its own subject** — the one class
 * {@link runAgentBody} leaves out of its record.
 *
 * A case whose arm is a thrown invocation is asking what the engine does with
 * it, and reads that off the tick's own verdict. Every other class is an
 * assertion the body dropped, so the default is to record: a case that means
 * its throw says so by raising this, rather than by a reader remembering
 * which throws were deliberate.
 */
export class SubjectThrow extends Error {}

/**
 * Run a fake agent's body, recording whatever it threw where the case that
 * held it can read it ({@link throwsInAgentBodies}).
 *
 * A tick absorbs whatever an agent invocation throws: the post-invocation
 * `rev-parse` still runs and the phase falls through with `committed: false`
 * (`invokeAgent`, `src/tickAttempt.ts`). That is the engine's contract for a
 * real agent and stays as it is. But a throw inside a *fake* body is the
 * assertion the case dropped, and absorbed it reds that case as a wrong value
 * — a `shippedTags` missing an entry that did not commit, a probe's variable
 * left `undefined` — with the cause nowhere in the message
 * (`.claude/rules/engineering.md`, "Loud or nothing"). What is recorded here
 * survives the absorption, and the case asserts this list empty before its
 * verdict.
 *
 * Every class but {@link SubjectThrow}, because a body throws for more
 * reasons than its own waits: a `waitFor` ceiling (`BlownWait`,
 * `tests/helpers/waitFor.ts`), a helper refusing inside the body, an `ENOENT`
 * a probe took over the queue the wave was rewriting under it. Each is the
 * same lost assertion, and a recorder that recognized one class reported
 * nothing for the rest.
 */
export async function runAgentBody<T>(body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } catch (err) {
    if (!(err instanceof SubjectThrow)) thrownInBodies.push(thrownMessage(err));
    throw err;
  }
}

/**
 * Every throw a fake agent body made since the last
 * {@link forgetAgentBodyThrows}, oldest first, each as the message it raised
 * (`thrownMessage`, `src/thrown.ts` — so a thrown non-`Error` reads as itself
 * rather than as `undefined`).
 */
export function throwsInAgentBodies(): readonly string[] {
  return [...thrownInBodies];
}

/**
 * Drop the record. Module state outlives a case, so a suite driving agent
 * bodies calls this per case — a refusal one case left behind would otherwise
 * red the next one, naming a throw that case never held.
 */
export function forgetAgentBodyThrows(): void {
  thrownInBodies.length = 0;
}

// ---------- the queue on disk ----------

/**
 * The entries the queue directory holds **right now**, parsed — the read a
 * case takes once the tick it is asserting on has settled.
 *
 * `null` from the listing is the directory's absence, which is nothing
 * pending (`readQueueOnDisk`, `src/pendingLedger.ts`). A file that does not
 * parse refuses here, naming the file and the reason, rather than dropping an
 * entry from the set the case then asserts — an entry silently missing reads
 * as a queue the tick retired (`.claude/rules/engineering.md`, "Loud or
 * nothing").
 */
export function queueOnDisk(
  stateRoot: string,
  queueDir: string,
): PendingEntry[] {
  const parsed = parsePendingQueue(readQueueOnDisk(stateRoot, queueDir) ?? []);
  if (!parsed.ok)
    throw new Error(
      `the queue at ${queueDir} did not parse: ` +
        parsed.errors.map((e) => `${e.file}: ${e.message}`).join("; "),
    );
  return parsed.entries;
}

/**
 * {@link queueOnDisk} as a probe inside a `waitFor`: the entries, or
 * `undefined` for "not yet" while a wave's ledger rewrite is in flight under
 * the read.
 *
 * A pick's rewrite `git rm`s the shipped entry's file (`entryFileName`,
 * `src/PendingSchema.ts`) in the primary checkout while a sibling's agent is
 * still running, and the read lists the directory and then opens every name
 * it listed. A name the rewrite took between those two steps raises `ENOENT`
 * at the open, which is the rewrite doing exactly what the case is waiting
 * for — folded to "not yet", because a refusal there reds an innocent case
 * over a span that shipped.
 *
 * Only that reading, and only at the open: the listing's own ancestors are
 * proven directories before it (`isDirectoryOrAbsentUnder`, `src/fsProbe.ts`),
 * so win32's `ENOENT` for a lookup through a plain file cannot arrive here as
 * the fold (`.claude/rules/platform-facts.md`, *win32 reports a path through
 * a non-directory as not found*). Everything else — an obstructed ancestor, a
 * file that does not parse — refuses as it does in the settled read, and the
 * fold itself is bounded by the wait's own ceiling (`waitFor`,
 * `tests/helpers/waitFor.ts`): a queue that never settles blows the wait and
 * names it.
 */
export function queueOnDiskProbe(
  stateRoot: string,
  queueDir: string,
): PendingEntry[] | undefined {
  try {
    return queueOnDisk(stateRoot, queueDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

// ---------- a wave's shipped set ----------

/**
 * Every failure family a {@link TickResult} carries. Each is the record of
 * work a wave selected and did not ship, so a shipped set narrower than a
 * case expected is explained by whichever of them the result filled.
 *
 * Read off the result rather than listed in each case's own message: the
 * engine already holds them (`.claude/rules/engineering.md`, *A fact the
 * engine holds is reported, never rediscovered*), and a family added to
 * `TickResult` and not to this list is a family the mismatch below stops
 * naming.
 */
const FAILURE_FAMILIES: readonly (readonly [
  string,
  (result: TickResult) => readonly ReportedFailure[] | undefined,
])[] = [
  ["provision", (r) => r.provisionFailures],
  ["render", (r) => r.renderFailures],
  ["merge", (r) => r.mergeFailures],
  ["gate", (r) => r.gateFailures],
  ["platform", (r) => r.platformFailures],
  ["ship", (r) => r.shipFailures],
];

/**
 * What every failure family has in common for reporting: the message the
 * stage raised, and the entry it was blamed on where one could be
 * (`StageFailureEntry`, `src/tickVerdict.ts`) — a platform preempt is blamed
 * on no entry at all, so the blame half is read as absent rather than
 * required here.
 */
interface ReportedFailure {
  readonly tag?: string | undefined;
  readonly message: string;
}

/** What {@link waveFailureLine} renders over a result that filled no family. */
export const NO_WAVE_FAILURES =
  "no provision/render/merge/gate/platform/ship failure recorded";

/**
 * Every non-empty failure family a result carried, rendered to **one line**.
 *
 * One line because one line is what a reverted tick's detail carries: the
 * failing assertion's first line and nothing else (`TestFailure`,
 * `harness/runner.ts`). A stage message is folded on its whitespace for the
 * same reason — git's stderr arrives with newlines, and the second one would
 * take the rest of the line with it.
 *
 * A caller passes this as the message argument of its shipped-set assertion,
 * because chai elides the arrays themselves
 * (`.claude/rules/platform-facts.md`, *chai truncates an inspected value in
 * an assertion message at 40 characters*): without it a wave that shipped
 * nothing reds as a bare tag mismatch and the walls it hit go unnamed
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
export function waveFailureLine(result: TickResult): string {
  const named = FAILURE_FAMILIES.flatMap(([family, read]) => {
    const rows = read(result);
    if (rows === undefined || rows.length === 0) return [];
    const each = rows
      .map((f) => `${f.tag ?? "<unblamed>"}: ${foldWhitespace(f.message)}`)
      .join(", ");
    return [`${family} x${rows.length} [${each}]`];
  });
  return named.length === 0 ? NO_WAVE_FAILURES : named.join("; ");
}

/** A message folded to one line, so nothing after its first newline is lost. */
const foldWhitespace = (s: string): string => s.replace(/\s+/g, " ").trim();

/**
 * The result a wave's tick really produced, refusing when there was none.
 *
 * `TickOutcome.result` is optional (`src/Dispatcher.ts`): a tick that failed
 * to mount, and a wave torn down by a throw, carry `verdict` alone. Reading
 * that absence as an empty shipped set is the degradation this door exists to
 * close — `expect(outcome.result?.shippedTags ?? []).toEqual([])` passes over
 * a wave that never ran, and the sorted form reds as `expected [] to deeply
 * equal [...]`, which reads as a wave that shipped nothing
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 */
function presentResult(
  result: TickResult | undefined,
  wanted: string,
): TickResult {
  if (result === undefined)
    throw new Error(
      `the tick produced no TickResult, so there is no shipped set to read ` +
        `${wanted}: a tick that never mounted and a wave torn down by a ` +
        `throw carry their verdict alone. Assert what this case actually ` +
        `reached — outcome.verdict, outcome.failed, outcome.ledgerRefusal — ` +
        `not a shipped set.`,
    );
  return result;
}

/**
 * The one message a shipped-set verdict carries: both sets, which chai elides
 * from its own rendering, and every failure family behind them. One spelling,
 * because the count verdict below owes exactly the same line as the tag
 * verdict above it (`.claude/rules/engineering.md`, *A module is one job*).
 */
const shippedSetLine = (result: TickResult, against: string): string =>
  `shipped ${JSON.stringify([...result.shippedTags].sort())} against ` +
  `${against} — ${waveFailureLine(result)}`;

/**
 * Assert the tags a wave shipped, naming every failure it carried when they
 * disagree.
 *
 * Order-insensitive, both sides sorted: the order spans land is a wave's
 * finish order, which no case driving more than one entry pins. A case that
 * does pin an order asserts `result.shippedTags` directly, where an absent
 * result reds as `undefined` against the tags it named rather than as a wave
 * that shipped nothing.
 */
export function expectShippedTags(
  result: TickResult | undefined,
  expected: readonly string[],
): void {
  const want = [...expected].sort();
  const r = presentResult(result, `against ${JSON.stringify(want)}`);
  expect(
    [...r.shippedTags].sort(),
    shippedSetLine(r, `expected ${JSON.stringify(want)}`),
  ).toEqual(want);
}

/**
 * Assert how many tags a wave shipped, for a case whose point is the count
 * and whose winner is the race's own — naming every failure it carried when
 * the count disagrees, exactly as {@link expectShippedTags} does.
 */
export function expectShippedCount(
  result: TickResult | undefined,
  count: number,
): void {
  const r = presentResult(result, `against a count of ${count}`);
  expect(
    r.shippedTags,
    shippedSetLine(r, `an expected count of ${count}`),
  ).toHaveLength(count);
}

// ---------- temp-repo fixture ----------

export interface Fixture {
  repo: string;
  configDir: string;
  cleanup: () => Promise<void>;
}

/**
 * A seeded temp git repository and its config dir, both rooted at the
 * spelling git reports (`mkTempDir`, tests/helpers/fixtureRoot.ts) — every
 * worktree-registry and `rev-parse` verdict in the suites below compares a
 * path composed from `repo` against one git emitted.
 *
 * `parent` is the directory the two roots are created under; the tests that
 * drive the fixture through a link supply their own.
 */
export async function makeFixture(parent: string = tmpdir()): Promise<Fixture> {
  const repo = await mkTempDir("flume-dispatcher-repo-", parent);
  const opts = { cwd: repo };
  await exec("git", ["init", "-q"], opts);
  await exec("git", ["config", "user.email", "test@example.com"], opts);
  await exec("git", ["config", "user.name", "Test User"], opts);
  await exec("git", ["config", "commit.gpgsign", "false"], opts);
  // Byte-exact checkout on Windows: revert-path assertions compare file
  // content, and a host-level autocrlf=true would rewrite LF on reset.
  await exec("git", ["config", "core.autocrlf", "false"], opts);
  // Deep-path fixtures (prior-attempts/<key>.reverted/<rel> etc.) push git
  // operations on this repo past win32's ~260-char default limit; without
  // this pin git itself — not just Node's fs calls — refuses the path.
  await exec("git", ["config", "core.longpaths", "true"], opts);
  await writeFile(join(repo, "README.md"), "seed\n");
  // What an adopting repo carries (README, "Relocating state"): the
  // runtime's gitignored record dirs under the default `.flume/`, so a
  // tick's own durable artifacts never read as untracked bystander work.
  await writeFile(
    join(repo, ".gitignore"),
    RUNTIME_IGNORES.map((e) => `.flume/${e}`).join("\n") + "\n",
  );
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src", "seed.ts"), "// seed\n");
  await exec("git", ["add", "."], opts);
  await exec("git", ["commit", "-q", "-m", "seed"], opts);

  const configDir = await mkTempDir("flume-dispatcher-cfg-", parent);
  await writeFile(join(configDir, "prompt.md"), "dummy prompt\n", "utf8");

  return {
    repo,
    configDir,
    cleanup: async () => {
      await rm(repo, { recursive: true, force: true });
      await rm(configDir, { recursive: true, force: true });
    },
  };
}

/**
 * Minimal, otherwise-valid chain.ts: one singleton "build" phase, no gates,
 * empty handoff, written flat — the prompt file beside the chain rather than
 * under the `prompts/` dir `writeRepoConfig` materializes. The source itself
 * is the shared one (`minimalChainSrc`, `repoChain.ts`); what this fixture
 * owns is the layout and the phase these suites tick.
 */
export async function writeMinimalChain(
  cfg: string,
  declared: MinimalChainDeclarations = {},
): Promise<void> {
  await mkdir(cfg, { recursive: true });
  await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
  await writeFile(
    join(cfg, "chain.ts"),
    minimalChainSrc({ ...declared, name: "build", promptPath: "prompt.md" }),
    "utf8",
  );
}
