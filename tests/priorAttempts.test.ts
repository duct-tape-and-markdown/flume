/**
 * The prior-attempt module's own surface: the six record builders and the
 * store that anchors and persists what they mint.
 *
 * Driven as an agreement gate (`.claude/rules/engineering.md`, *A seam gate
 * reads what the real writer wrote*): every draft here is built by the real
 * builder, written by the real `PriorAttemptStore.write`, and decoded by the
 * real `PriorAttemptStore.read` — the reader that a tick's
 * `TickContext.priorAttempts` is assembled from. A builder minting a mode the
 * reader does not accept, or a `write` dropping the anchor `read` requires,
 * fails here rather than degrading a live tick's record to "no prior".
 *
 * The dispatcher's own end-to-end prior-attempt behavior (which tick writes
 * which mode, when a record is cleared, the win32 deep-path cases) stays in
 * the dispatcher suite (its parts are named in `tests/helpers/dispatcherSuite.ts`), where the tick that produces it lives.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  lstat,
  mkdir,
  readFile,
  rename,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { entryDeclaredKey } from "../src/entryKey.ts";
// The engine's own range and single-commit listings plus its tip-read, spelled
// here only as the vacuity pins for the span cases below: what a head-only
// listing names, what the span's range names before `excludeDeleted` narrows
// it, and what the head's tree hands back at a path that listing named.
import { diffNameOnly, readFileAtRef, showNameOnly } from "../src/git.ts";
import type { Logger } from "../src/log.ts";
import { slugify } from "../src/paths.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import type { Phase } from "../src/Phase.ts";
import {
  InlineExecRenderError,
  renderPrompt,
  type PriorAttempt,
  type PriorAttemptKeyspace,
} from "../src/Prompt.ts";
// The roster comes from the package root rather than src/Prompt.ts: a chain
// reads it there, which is the whole reason it is a runtime value. The three
// keyers come from there under their own names for the same reason, and are
// spelled apart from the module's copies below so a case naming the package's
// surface cannot be satisfied by the module import.
import {
  entryAttemptKey as surfaceEntryAttemptKey,
  phaseAttemptKey as surfacePhaseAttemptKey,
  recordAttemptKey as surfaceRecordAttemptKey,
  PRIOR_ATTEMPT_MODES,
} from "../src/index.ts";
import {
  buildCleanExit,
  buildGateRevert,
  buildNotShipped,
  buildPlatformPreempt,
  buildRenderRefused,
  buildTipMoved,
  entryAttemptKey,
  priorAttemptPath,
  priorAttemptRef,
  priorAttemptsDir,
  PriorAttemptStore,
  recordAttemptKey,
  type PriorAttemptDraft,
  type PriorAttemptRef,
} from "../src/priorAttempts.ts";
import {
  makeFixture,
  silent,
  type Fixture,
} from "./helpers/dispatcherFixture.ts";
import { bulletOf, bulletsOf, sectionOf } from "./helpers/docSections.ts";
import { gitOut, SPAWN_BUDGET_MS } from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/**
 * The span a clean exit that never committed reports: base and head are the
 * same tip. Every `buildCleanExit` call below is about the record's keyspace,
 * anchor or retirement rather than about the span, so they all take this;
 * the empty-span case is the Dispatcher suite's, where a real agent commits.
 */
const UNMOVED_SPAN = (tip = "7".repeat(40)) => ({
  spanBase: tip,
  spanHead: tip,
});

/**
 * The span every `buildGateRevert` call below hands the builder: base and head
 * the same tip, so the digest is the real "added nothing" reading off a real
 * repo rather than a capture failure over an unresolvable range. Each of those
 * cases is about the record's keyspace, anchor, or verbatim gate fields rather
 * than about its digest; the digest's own cases are the Dispatcher suite's,
 * where a real agent commits a span.
 */
const SAME_TIP_SPAN = (tip: string) => ({ base: tip, head: tip });

/**
 * One draft per mode, minted by the real builders in the shape
 * {@link PriorAttemptStore.write} receives them — the input both tests below
 * judge the roster and the reader against.
 */
async function everyDraft(
  repo: string,
  head: string,
): Promise<PriorAttemptDraft[]> {
  return [
    await buildGateRevert(
      "afterCommit",
      { gate: "tsc", message: "type error", details: "src/seed.ts(1,1)" },
      repo,
      SAME_TIP_SPAN(head),
    ),
    buildCleanExit("refused: the fence excludes spec/", UNMOVED_SPAN(head)),
    buildPlatformPreempt("process-failure"),
    buildRenderRefused(
      new InlineExecRenderError([{ cmd: "git log", stderr: "not a repo" }])
        .message,
    ),
    buildTipMoved(head, `${"0".repeat(39)}1`),
    buildNotShipped(head, ["src/seed.ts"]),
  ];
}

describe("priorAttempts — the record builders (spec/loop.md 'Prior-outcome feedback to the retrying tick')", () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await makeFixture();
  });
  afterEach(async () => {
    await fx.cleanup();
  });

  it("the engine's prior-attempt mode roster names every mode a record builder mints", async () => {
    const head = (await gitOut(fx.repo, ["rev-parse", "HEAD"])).trim();
    expect(head).toMatch(/^[0-9a-f]{40}$/);
    const drafts = await everyDraft(fx.repo, head);

    // Vacuity, both sides: an empty roster or a builder list that quietly
    // shrank would otherwise agree with anything.
    expect(PRIOR_ATTEMPT_MODES.length).toBeGreaterThan(0);
    expect(drafts.length).toBe(PRIOR_ATTEMPT_MODES.length);

    // Set equality, so neither side can grow alone: a builder minting a mode
    // the roster does not name fails here, and a roster mode no builder
    // mints — a record shape nothing on the write side produces — fails here
    // too. The union's own tie to the roster is tsc's (src/Prompt.ts).
    expect(drafts.map((d) => d.mode).sort()).toEqual(
      [...PRIOR_ATTEMPT_MODES].sort(),
    );
  });

  it("PriorAttemptStore.read accepts a record for every mode the engine's prior-attempt mode roster names", async () => {
    const flumeDir = join(fx.repo, ".flume");
    // Named, as a dispatcher's store is (`DispatcherOptions.tickId`,
    // `src/Dispatcher.ts`): the identity is part of the anchor `write` stamps,
    // so the round trip below judges it beside the tip and the timestamp.
    const WRITER = "store-round-trip-0a91";
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent, WRITER);
    // A span with something in it: `snapshotReverted` writes no directory at
    // all over a range that touched nothing, which would make the existence
    // assertions below vacuous.
    const span = await commitPathsNamed(fx.repo, ["keyed.ts"]);
    const head = span.head;
    expect(head).toMatch(/^[0-9a-f]{40}$/);

    const byMode = new Map<string, PriorAttemptDraft>(
      (await everyDraft(fx.repo, head)).map((d) => [d.mode, d]),
    );

    for (const mode of PRIOR_ATTEMPT_MODES) {
      // Roster-driven: the loop runs over what the engine names, so a mode
      // the builders stopped minting reads as a missing draft here rather
      // than as a loop that silently got shorter.
      const draft = byMode.get(mode);
      expect(draft, `${mode} has no builder`).toBeDefined();

      // One key per mode, so the records coexist rather than overwriting
      // each other — `priorAttemptRef` derives key and keyspace together.
      const ref = priorAttemptRef({ name: mode } as Phase);
      expect(ref).toEqual({ key: mode, keyspace: "phase" });

      await store.write(ref, draft!);
      expect(existsSync(priorAttemptPath(flumeDir, ref)), mode).toBe(true);

      const back = await store.read(ref);
      expect(back, `${mode} read back as absent`).toBeDefined();
      expect(back!.mode).toBe(mode);
      // The anchor `read` refuses a record without (spec/loop.md "Every
      // record is anchored" / "No false signal") — stamped by `write`, so no
      // builder carries it.
      expect(back!.headSha).toBe(head);
      expect(back!.key).toBe("phase");
      expect(Date.parse(back!.at)).not.toBeNaN();
      // The anchor's third stamp: who wrote it (spec/loop.md "Every record is
      // anchored"), told to the store once and carried by every mode.
      expect(back!.tickId).toBe(WRITER);
      // Everything the builder itself said survives the round trip verbatim.
      expect(back).toMatchObject(draft as Record<string, unknown>);
    }

    // `readAll` is keyed by the keyspace and the identity `write` stamped —
    // here one mode name per record, all of them phase-keyed — so a tick's
    // `TickContext.priorAttempts` carries one per roster mode.
    const all = await store.readAll();
    expect([...all.keys()].sort()).toEqual(
      PRIOR_ATTEMPT_MODES.map((m) => `phase:${m}`).sort(),
    );

    expect(dirname(priorAttemptPath(flumeDir, { key: "any-key", keyspace: "phase" }))).toBe(
      join(priorAttemptsDir(flumeDir), "phase"),
    );
  });

  /**
   * The writer's own answer about where it wrote
   * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
   * never rediscovered*). Every leg that narrates a failure it just recorded
   * quotes this value, so a path that named anything but the file on disk
   * would put a record an operator cannot open on the line
   * (`priorAttemptRecordedAt`, `src/priorAttempts.ts`).
   *
   * Judged against the file, never against a second call of the path rule:
   * the two keyspaces and a key the rule rewrites are both exercised, and in
   * each the resolved path is opened and the bytes decoded back through the
   * real `read`.
   */
  it("the prior-attempt store's write resolves to the path of the record file it wrote", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const refs: PriorAttemptRef[] = [
      { key: "build", keyspace: "phase" },
      // A key the path rule rewrites, so a write resolving to its raw key
      // rather than the slug it wrote is caught.
      { key: "Odd Name", keyspace: "phase" },
      priorAttemptRef({ name: "build" } as Phase, {
        tag: "SOME-ENTRY-TAG",
        gate: { kind: "open" },
        dependsOnForks: [],
        kind: "work",
        files: { new: [], edit: [], retire: [] },
      }),
    ];

    // Vacuity (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*): both keyspaces are under judgement, and nothing sits in
    // the store before the writes below.
    expect(refs.length).toBeGreaterThan(0);
    expect(new Set(refs.map((r) => r.keyspace))).toEqual(
      new Set<PriorAttemptKeyspace>(["phase", "entry"]),
    );
    expect((await store.readAll()).size).toBe(0);

    for (const ref of refs) {
      const resolved = await store.write(
        ref,
        buildCleanExit("no commit", UNMOVED_SPAN()),
      );
      // The path the write answered with is a file, and it is the file this
      // write produced: the bytes at it decode through the real reader as
      // the record keyed by the ref just written.
      expect(isAbsolute(resolved), ref.key).toBe(true);
      expect(existsSync(resolved), ref.key).toBe(true);
      const onDisk: unknown = JSON.parse(readFileSync(resolved, "utf8"));
      expect(onDisk).toEqual(await store.read(ref));
      expect((onDisk as PriorAttempt).keyedAs).toBe(ref.key);
    }

    // And the set the store can enumerate is exactly the set of paths the
    // writes answered with — no record landed anywhere a write did not name.
    const written = new Set(
      await Promise.all(
        refs.map(async (ref) =>
          store.write(ref, buildCleanExit("no commit", UNMOVED_SPAN())),
        ),
      ),
    );
    expect(written.size).toBe(refs.length);
    expect((await store.readAll()).size).toBe(refs.length);
  });

  // spec/chain.md "What a gate returns": the gate's chain-authored `verdict`
  // is persisted onto the gate-revert record beside `message`. Same agreement
  // discipline as the round-trip above — real builder, real `write`, real
  // `read` — because a retry's `shouldRun` reaches this field through exactly
  // that path.
  it("a gate-revert prior-attempt record carries the failing gate's verdict beside its message", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    // A span with something in it: `snapshotReverted` writes no directory at
    // all over a range that touched nothing, which would make the existence
    // assertions below vacuous.
    const span = await commitPathsNamed(fx.repo, ["keyed.ts"]);
    const head = span.head;

    const authored = await buildGateRevert(
      "afterCommit",
      {
        gate: "cite-resolves",
        message: "2 of 3 cites unresolved: §Fences, §Baton",
        verdict: "cite-unresolved",
        details: "spec/chain.md: no section named 'Fences'",
      },
      fx.repo,
      SAME_TIP_SPAN(head),
    );
    const withVerdict = priorAttemptRef({ name: "authored" } as Phase);
    await store.write(withVerdict, authored);
    const back = await store.read(withVerdict);

    // Vacuity pin: the record really came back, as the mode under judgement.
    expect(back?.mode).toBe("gate-revert");
    expect(back).toMatchObject({
      gate: "cite-resolves",
      message: "2 of 3 cites unresolved: §Fences, §Baton",
      verdict: "cite-unresolved",
    });
    // Verbatim, not paraphrased out of the prose beside it, and not bounded
    // like the captured `details` is.
    expect((back as { verdict?: string }).verdict).toBe("cite-unresolved");

    // A gate that authored none leaves the key off entirely — absence is the
    // fact "this gate named no reason", never an empty string standing in.
    const silentGate = await buildGateRevert(
      "afterCommit",
      { gate: "tsc", message: "type error" },
      fx.repo,
      SAME_TIP_SPAN(head),
    );
    expect(silentGate).not.toHaveProperty("verdict");
    const noVerdict = priorAttemptRef({ name: "unauthored" } as Phase);
    await store.write(noVerdict, silentGate);
    const plain = await store.read(noVerdict);
    expect(plain?.mode).toBe("gate-revert");
    expect(plain).not.toHaveProperty("verdict");
  });

  /**
   * spec/loop.md "Prior-outcome feedback to the retrying tick": `not-shipped`
   * has two causes — the predicate named no tag, or the engine could not read
   * what it answered with — and the record says which. Driven the whole way for the same reason the round
   * trip above is: the retry reaches this fact through the real `write` →
   * `readAll` → `renderPrompt` path, and a hand dropping it anywhere along it
   * serves a broken `shipped` hook to the next tick dressed as a deliberate
   * park.
   */
  it("a not-shipped record distinguishes a broken shipped hook from one that named no tag", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    // A span with something in it: `snapshotReverted` writes no directory at
    // all over a range that touched nothing, which would make the existence
    // assertions below vacuous.
    const span = await commitPathsNamed(fx.repo, ["keyed.ts"]);
    const head = span.head;
    const THREW = "TypeError: ctx.gateResults.every is not a function";

    const declined = buildNotShipped(head, ["src/seed.ts"]);
    const threw = buildNotShipped(head, ["src/seed.ts"], THREW);

    // At the builder: absence is the fact "the chain decided", never a
    // placeholder standing in for a throw that did not happen.
    expect(declined).not.toHaveProperty("threw");
    expect(threw).toMatchObject({ threw: THREW });

    // Through the store under two keys, read back by the reader a tick's
    // `TickContext.priorAttempts` is assembled from.
    const declinedRef = priorAttemptRef({ name: "declined" } as Phase);
    const threwRef = priorAttemptRef({ name: "threw" } as Phase);
    await store.write(declinedRef, declined);
    await store.write(threwRef, threw);

    const all = await store.readAll();
    const backDeclined = all.get(`phase:${declinedRef.key}`);
    const backThrew = all.get(`phase:${threwRef.key}`);
    // Vacuity: both records really came back, as the mode under judgement.
    expect(backDeclined?.mode).toBe("not-shipped");
    expect(backThrew?.mode).toBe("not-shipped");
    expect(backDeclined).not.toHaveProperty("threw");
    expect(backThrew).toMatchObject({ threw: THREW });

    // And into the prompt: the block names which of the two happened, and
    // quotes a throw only where there was one.
    const declinedBlock = await renderPriorBlock(fx.repo, backDeclined!);
    const threwBlock = await renderPriorBlock(fx.repo, backThrew!);
    expect(declinedBlock).toContain("NAMED NO TAG");
    expect(declinedBlock).not.toContain("BROKE");
    expect(declinedBlock).not.toContain(THREW);
    expect(threwBlock).toContain("BROKE");
    expect(threwBlock).toContain(THREW);
    expect(threwBlock).not.toContain("NAMED NO TAG");
  }, SPAWN_BUDGET_MS);

  it("a thrown shipped hook's message is bounded on the record like every other captured text", async () => {
    const head = (await gitOut(fx.repo, ["rev-parse", "HEAD"])).trim();
    // A throw carries whatever the chain's own frames put in it — a stack, a
    // dumped payload — and the record renders straight into a prompt.
    const huge = "x".repeat(64 * 1024);
    const rec = buildNotShipped(head, ["src/seed.ts"], huge);

    expect(rec.threw).toBeDefined();
    expect(rec.threw!.length).toBeLessThan(huge.length);
    // Elided visibly, never passed off as the whole message (spec/loop.md
    // "Bounded by construction — a digest, not a transcript").
    expect(rec.threw).toMatch(/truncated \d+ chars/);
  });
});

/**
 * One prior-attempt record through the real `renderPrompt`, so what a block
 * claims is read off the renderer the dispatcher runs rather than a fixture
 * restating it (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*). The prompt file sits under the fixture's flume dir —
 * harness runtime state, not a tracked path the repo's own tree would show
 * as dirty.
 */
async function renderPriorBlock(
  repo: string,
  prior: PriorAttempt,
): Promise<string> {
  const flumeDir = join(repo, ".flume");
  await mkdir(flumeDir, { recursive: true });
  const promptFile = join(flumeDir, "prompt.md");
  await writeFile(promptFile, "task body\n", "utf8");
  return renderPrompt({
    phase: {
      name: "build",
      description: "renders a prior-attempt block",
      promptPath: "prompt.md",
      concurrency: "singleton",
      writablePaths: ["**"],
      gates: [],
      handoff: () => [],
    },
    flumeDir,
    template: await readFile(promptFile, "utf8"),
    cwd: repo,
    args: {},
    priorAttempt: prior,
  });
}

/**
 * `existsSync` collapsed every stat failure to `false`, so a record that is
 * on disk but unstattable read as "no prior attempt" — the one answer
 * spec/loop.md "Repeated identical failures — quarantine, then abort" counts
 * on to *not* be invented. A false absent there resets the quarantine count
 * on every tick and the loop retries the same failing entry forever. The
 * probe now splits ENOENT from the rest (`existsLoud`, src/fsProbe.ts); the
 * reader's other degradations — garbled JSON, an unknown mode, a missing
 * anchor — still return "no prior", because those records were read.
 */
describe("priorAttempts — an unreachable record is not an absent one", () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await makeFixture();
  });
  afterEach(async () => {
    await fx.cleanup();
  });

  /**
   * The refusal, not the platform's spelling of it: the errno an obstruction
   * raises for the paths beneath it is host-dependent
   * (`.claude/rules/platform-facts.md`, *win32 reports a path through a
   * non-directory as not found*), and one that fails past the open names no
   * path either (`.claude/rules/platform-facts.md`, *A read that fails after
   * the open names no path*). Asserting the errno pins one host's accident;
   * asserting the store's own message pins the behavior these cases are
   * about.
   */
  const refusalOf = async (p: Promise<unknown>): Promise<string> => {
    const err = await p.then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    expect(err, "the store resolved where it must refuse").toBeInstanceOf(
      Error,
    );
    return err!.message;
  };

  it("PriorAttempts.read throws on a record present but unstattable, never reporting no prior attempt", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "build", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });
    // ELOOP — present, unstattable. Not a permission bit: a root-run test
    // would bypass that.
    await symlink(basename(p), p);

    // Vacuity pins (`.claude/rules/engineering.md`, "A green verdict is
    // proven non-vacuous"): a record really is at the path the store reads,
    // and the stat that decides really does fail on it.
    expect((await lstat(p)).isSymbolicLink()).toBe(true);
    expect(existsSync(p)).toBe(false);

    await expect(store.read(ref)).rejects.toThrow(/ELOOP/);
  });

  /**
   * The obstruction is an *ancestor* of the record path, which a single stat
   * cannot tell from an absent leaf: win32 answers that lookup `ENOENT`
   * (`.claude/rules/platform-facts.md`, *win32 reports a path through a
   * non-directory as not found*), so a bare probe reads an obstructed store
   * as "no prior attempt" there and resets the repeated-failure count
   * spec/loop.md "Repeated identical failures — quarantine, then abort"
   * keeps. Only the descent `readAll` already runs answers alike on both
   * hosts, and only it names the rung an operator has to go fix — which is
   * what is asserted here, never the errno one host happens to raise.
   */
  it("the prior-attempt read refuses an obstructed state root, naming the path that is not a directory", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "build", keyspace: "phase" };
    // Structural, not a permission bit: a root-run test would bypass that,
    // and a bit denies nothing on the other host anyway
    // (`.claude/rules/platform-facts.md`, *`chmod` denies nothing on win32*).
    await writeFile(flumeDir, "not a directory");

    // Vacuity pins (`.claude/rules/engineering.md`, "A green verdict is
    // proven non-vacuous"): the state root the store was constructed with
    // really is occupied by something that is not a directory, and nothing
    // stands at the record path — so "no prior attempt" is exactly the
    // reading the descent has to refuse rather than give.
    expect((await lstat(flumeDir)).isDirectory()).toBe(false);
    expect(existsSync(priorAttemptPath(flumeDir, ref))).toBe(false);

    const message = await refusalOf(store.read(ref));
    // The store's own refusal, naming the obstructed rung — not the record
    // path an errno happens to name, which sits under `flumeDir` and so would
    // satisfy a bare containment check on the root's own text.
    expect(message).toContain("prior-attempt store is unreadable");
    expect(message).toContain(`${flumeDir} is present but is not a directory`);
  });

  it("PriorAttemptStore.read still reports no prior attempt for a record it read and could not decode", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "build", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, "{not json");

    expect(existsSync(p)).toBe(true);
    await expect(store.read(ref)).resolves.toBeUndefined();
  });

  /**
   * The stat is not the read: a directory at the record path stats fine, so
   * the probe above passes it, and the `readFile` past it fails on every host
   * and for every uid — no permission bit, which denies nothing on win32
   * (`.claude/rules/platform-facts.md`, *`chmod` denies nothing on win32*).
   * Decoded inside the parse's catch it read as "no prior attempt", resetting
   * the repeated-failure count and hiding the record from every `shouldRun`.
   *
   * The store's own refusal is what is asserted, not the errno: the message a
   * failed read carries is the platform's, and it names no path
   * (`.claude/rules/platform-facts.md`, *A read that fails after the open
   * names no path*), which is the whole reason the refusal states one.
   */
  it("a prior-attempt record present and unreadable refuses rather than reading as no prior attempt", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "build", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, ref);
    // Present at the path the store reads, and not openable as a file.
    await mkdir(p, { recursive: true });

    // Vacuity pins (`.claude/rules/engineering.md`, "A green verdict is
    // proven non-vacuous"): something really stands at the record path, the
    // stat that guards the read really does pass it, and the read that
    // decides really does fail on it — so the refusal below is the read's.
    expect((await lstat(p)).isDirectory()).toBe(true);
    expect(existsSync(p)).toBe(true);
    await expect(readFile(p, "utf8")).rejects.toThrow();

    const message = await refusalOf(store.read(ref));
    expect(message).toContain("prior-attempt record is unreadable");
    expect(message).toContain(p);
  });

  /**
   * The listing's own arm of the case above. `readAll` is what every surface
   * a phase leg reaches goes through — the selection map, a chain's
   * `TickContext.priorAttempts`, `clearStale` — and a dirent filter deciding
   * readability drops the record before the read that refuses on it ever
   * runs, so the refusal `read` makes lands nowhere a leg would see it and
   * the record reads as no prior attempt instead
   * (`.claude/rules/engineering.md`, *Loud or nothing*).
   */
  it("the prior-attempt listing refuses a record present and unreadable rather than omitting it", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    // A readable record beside the obstruction: the keyspace the listing
    // must walk holds something it can answer for, so an omission here
    // would come back as a populated map rather than an empty store.
    const readable: PriorAttemptRef = { key: "build", keyspace: "phase" };
    await store.write(readable, buildCleanExit("no commit", UNMOVED_SPAN()));
    const unreadable: PriorAttemptRef = { key: "plan", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, unreadable);
    // Present at a record path and not openable as a file — structural, so
    // it fails for every uid and on every host
    // (`.claude/rules/platform-facts.md`, *`chmod` denies nothing on
    // win32*).
    await mkdir(p, { recursive: true });

    // Vacuity pins (`.claude/rules/engineering.md`, "A green verdict is
    // proven non-vacuous"): both records really sit in the directory the
    // listing enumerates, the obstruction really is named like a record and
    // really is not a file, and `read` really does refuse it — so what is
    // under test is only whether the listing carries that refusal out.
    expect(existsSync(priorAttemptPath(flumeDir, readable))).toBe(true);
    expect((await lstat(p)).isDirectory()).toBe(true);
    expect(basename(p)).toBe("plan.json");
    await expect(store.read(unreadable)).rejects.toThrow(
      /prior-attempt record is unreadable/,
    );

    const message = await refusalOf(store.readAll());
    expect(message).toContain("prior-attempt record is unreadable");
    expect(message).toContain(p);
  });

  /**
   * The third arm, and the one the walk owns alone: the record opens fine,
   * and the listing loses it by re-composing a path from the stem it had just
   * enumerated. The record path rule folds its key through `slugify`, which
   * is idempotent only on a key already slugged, so a stem carrying anything
   * outside the slug alphabet re-composes to a *different* file — absent, and
   * read as no prior attempt by the one surface every `shouldRun`,
   * `TickContext.priorAttempts` and `clearStale` goes through
   * (`.claude/rules/engineering.md`, *Loud or nothing*). `read` cannot make
   * this refusal: from its side the file it was pointed at is simply not
   * there.
   *
   * The bytes are the real writer's: `write` stamps the ref's key verbatim as
   * `keyedAs`, so the record moved below is well-formed and decodable, and
   * only the path it sits at is under test (*A seam gate reads what the real
   * writer wrote*).
   */
  it("the listing does not report a record file whose stem the path rule rewrites as no prior attempt", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "Odd Name", keyspace: "phase" };
    await store.write(ref, buildCleanExit("no commit", UNMOVED_SPAN()));
    const slugged = priorAttemptPath(flumeDir, ref);
    const found = join(priorAttemptsDir(flumeDir), "phase", "Odd Name.json");
    await rename(slugged, found);

    // Vacuity pins (`.claude/rules/engineering.md`, "A green verdict is
    // proven non-vacuous"): the stem really is one the path rule rewrites, a
    // well-formed record the store itself wrote really sits at it, the path
    // the rule composes from that stem really is absent, and `read` really
    // does report no prior attempt for it — so the refusal below is the
    // listing's own and there is exactly one file for it to answer for.
    expect(slugify("Odd Name")).not.toBe("Odd Name");
    expect(existsSync(found)).toBe(true);
    expect(existsSync(slugged)).toBe(false);
    expect(
      (JSON.parse(readFileSync(found, "utf8")) as PriorAttempt).keyedAs,
    ).toBe("Odd Name");
    await expect(store.read(ref)).resolves.toBeUndefined();

    const message = await refusalOf(store.readAll());
    expect(message).toContain("this store cannot name");
    expect(message).toContain(found);
  });

  /**
   * The refusal above is a wall the store's own output must never meet: every
   * stem `write` composes is already the path rule's output, so it round-trips
   * by construction. Driven through the real writer over both keyspaces
   * rather than asserted of `slugify`, because the round trip the listing
   * judges is the path rule's and not the fold's.
   */
  it("every stem the prior-attempt store writes round-trips through the record path rule", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const entry: PendingEntry = {
      tag: "SHOUTY-TAG",
      gate: { kind: "open" },
      dependsOnForks: [],
      kind: "work",
      files: { new: [], edit: [], retire: [] },
    };
    // A raw phase name the fold rewrites, a phase name it does not, and an
    // entry tag it lowercases: three keys, one path rule.
    const refs: PriorAttemptRef[] = [
      { key: "Odd Name", keyspace: "phase" },
      priorAttemptRef({ name: "plan" } as Phase),
      priorAttemptRef({ name: "build" } as Phase, entry),
    ];
    for (const ref of refs)
      await store.write(ref, buildCleanExit("no commit", UNMOVED_SPAN()));

    // Vacuity pin: every ref really did produce a file, so the loop below
    // judges three written stems and not an empty list.
    expect(refs.filter((r) => existsSync(priorAttemptPath(flumeDir, r))))
      .toHaveLength(3);
    for (const ref of refs) {
      const stem = basename(priorAttemptPath(flumeDir, ref), ".json");
      expect(priorAttemptPath(flumeDir, { ...ref, key: stem })).toBe(
        priorAttemptPath(flumeDir, ref),
      );
    }
    // And the listing that refuses an unnameable stem finds all three.
    expect((await store.readAll()).size).toBe(3);
  });

  it("readAll refuses when a plain file sits at the prior-attempts root", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const dir = priorAttemptsDir(flumeDir);
    await mkdir(dirname(dir), { recursive: true });
    // Present at the path the store enumerates, unenumerable. Structural,
    // not a permission bit: a root-run test would bypass that, and a bit
    // denies nothing on the other host anyway
    // (`.claude/rules/platform-facts.md`, *chmod denies nothing on win32*).
    await writeFile(dir, "not a directory");

    // Vacuity pins (`.claude/rules/engineering.md`, "A green verdict is
    // proven non-vacuous"): something really occupies the path `readAll`
    // reads, and it really is not a directory.
    expect(existsSync(dir)).toBe(true);
    expect((await lstat(dir)).isDirectory()).toBe(false);

    // Reported as an empty map this would tell every `shouldRun` "no prior
    // attempt" — the repeated-failure signal reset by an unreachable store.
    const message = await refusalOf(store.readAll());
    expect(message).toContain("is not a directory");
    expect(message).toContain(dir);
  });

  it("readAll refuses when a plain file sits above the prior-attempts root", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    // The obstruction is an *ancestor* of every path the store reads, which
    // is where the two hosts disagree hardest
    // (`.claude/rules/platform-facts.md`, *win32 reports a path through a
    // non-directory as not found*): only the descent tells absent from
    // obstructed, and it must refuse on both.
    await writeFile(flumeDir, "not a directory");

    expect(existsSync(flumeDir)).toBe(true);
    expect((await lstat(flumeDir)).isDirectory()).toBe(false);
    expect(existsSync(priorAttemptsDir(flumeDir))).toBe(false);

    const message = await refusalOf(store.readAll());
    expect(message).toContain("is not a directory");
    expect(message).toContain(flumeDir);
  });

  it("readAll refuses when a plain file sits at a keyspace directory", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    // The last rung of the descent: the two directories above it are real,
    // so only the keyspace dir's own type decides. A record written to the
    // sibling keyspace proves the walk reaches this one at all.
    const ref: PriorAttemptRef = { key: "build", keyspace: "phase" };
    await store.write(ref, buildCleanExit("no commit", UNMOVED_SPAN()));
    const obstructed = join(priorAttemptsDir(flumeDir), "entry");
    await writeFile(obstructed, "not a directory");

    expect((await lstat(obstructed)).isDirectory()).toBe(false);
    expect(existsSync(priorAttemptPath(flumeDir, ref))).toBe(true);

    const message = await refusalOf(store.readAll());
    expect(message).toContain("is not a directory");
    expect(message).toContain(obstructed);
  });

  it("readAll reads an absent prior-attempts dir as no records", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    await mkdir(flumeDir, { recursive: true });

    // Vacuity pins: the absent leg is the one under test, so nothing may sit
    // at the path — and the root above it is a real directory, which is what
    // makes that absence a proof rather than an errno.
    expect(existsSync(flumeDir)).toBe(true);
    expect(existsSync(priorAttemptsDir(flumeDir))).toBe(false);

    expect((await store.readAll()).size).toBe(0);
  });

  it("readAll reads an absent keyspace directory as no records of that keyspace", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "build", keyspace: "phase" };
    await store.write(ref, buildCleanExit("no commit", UNMOVED_SPAN()));

    // Vacuity pins: one keyspace dir exists and holds a record, the other
    // was never created — the mixed case the descent must walk through
    // rather than refuse on.
    expect(existsSync(join(priorAttemptsDir(flumeDir), "phase"))).toBe(true);
    expect(existsSync(join(priorAttemptsDir(flumeDir), "entry"))).toBe(false);

    expect([...(await store.readAll()).keys()]).toEqual(["phase:build"]);
  });
});

describe("priorAttempts — one stem, two artifacts (`.claude/rules/engineering.md`, 'The fix lands at the mechanism')", () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await makeFixture();
  });
  afterEach(async () => {
    await fx.cleanup();
  });

  it("PriorAttemptStore.snapshotDir keys its directory by the same slug priorAttemptPath keys the record JSON by", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    // A span with something in it: `snapshotReverted` writes no directory at
    // all over a range that touched nothing, which would make the existence
    // assertions below vacuous.
    const span = await commitPathsNamed(fx.repo, ["keyed.ts"]);
    const head = span.head;

    // Raw keys a `slugify` actually changes — a phase name the chain spells
    // with an underscore, a tag with the shout-case the queue uses. A key
    // already in slug form would make this vacuous.
    const rawKeys = ["plan_sweep", "SNAPSHOT-KEY", "Plan Derive"];
    expect(rawKeys.every((k) => slugify(k) !== k)).toBe(true);

    for (const key of rawKeys) {
      const ref: PriorAttemptRef = { key, keyspace: "phase" };
      // The real writers, not a re-derivation: `write` places the record and
      // `snapshotReverted` places the snapshot, each through the store's own
      // keying.
      await store.write(ref, buildTipMoved(head, head));
      await store.snapshotReverted(fx.repo, span, ref);

      const record = priorAttemptPath(flumeDir, ref);
      const snapshot = store.snapshotDir(ref);
      expect(existsSync(record), key).toBe(true);
      expect(existsSync(snapshot), key).toBe(true);

      // Same directory, same stem, different suffix — siblings by one
      // identity rather than two spellings of the same attempt.
      expect(dirname(snapshot)).toBe(dirname(record));
      expect(basename(snapshot)).toBe(`${basename(record, ".json")}.reverted`);
      expect(basename(snapshot)).toBe(`${slugify(key)}.reverted`);
    }
  });

  it("PriorAttemptStore.snapshotDir keeps a traversing key inside priorAttemptsDir", () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    // `clear` and `snapshotReverted` both `rm -rf` this dir; a key that
    // resolves out of `prior-attempts/` aims that removal at the tree.
    for (const key of ["../../escape", "..", "a/../../b", "/abs"]) {
      const dir = store.snapshotDir({ key, keyspace: "phase" });
      const rel = relative(priorAttemptsDir(flumeDir), dir);
      expect(rel, key).not.toBe("");
      expect(rel.startsWith("..") || isAbsolute(rel), key).toBe(false);
      // Inside its keyspace's directory, which is inside the records root:
      // the scoping segment is this module's own closed set, never the key.
      expect(dirname(dir), key).toBe(join(priorAttemptsDir(flumeDir), "phase"));
    }
  });

  it("priorAttemptPath keeps a traversing key inside priorAttemptsDir", () => {
    const flumeDir = join(fx.repo, ".flume");

    for (const key of ["../../escape", "..", "a/../../b", "/abs"]) {
      const p = priorAttemptPath(flumeDir, { key, keyspace: "entry" });
      const rel = relative(priorAttemptsDir(flumeDir), p);
      expect(rel, key).not.toBe("");
      expect(rel.startsWith("..") || isAbsolute(rel), key).toBe(false);
      expect(dirname(p), key).toBe(join(priorAttemptsDir(flumeDir), "entry"));
    }
  });
});

/**
 * The revert snapshot over the two path spellings git's *default*
 * `--name-only` form rewrites: a non-ASCII path (octal-escaped inside double
 * quotes) and one that ends in a space (double-quoted). Either rewrite makes
 * the listed name a path that no longer resolves as `<sha>:<path>`, so the
 * content read throws and `snapshotReverted`'s best-effort catch swallows the
 * rest of the commit with it.
 *
 * Driven as an agreement gate (`.claude/rules/engineering.md`, *A seam gate
 * reads what the real writer wrote*): a real commit made by git is listed by
 * the engine's own name-only reader and read back by the engine's own
 * tip-read, with the snapshot on disk as the verdict. No fixture re-spells a
 * path by the tester's hand.
 *
 * Deliberately top-level rather than inside a `describe`: these titles are
 * the queue entry's own `tests[]`/`pins[]` lines, matched on the full name.
 */
/**
 * The ref the snapshot cases below write under. Any one ref serves: what they
 * judge is the content of the snapshot dir, not which keyspace it hangs off.
 */
const SNAP_REF: PriorAttemptRef = { key: "key", keyspace: "phase" };

async function commitPathsNamed(
  repo: string,
  names: readonly string[],
): Promise<{ base: string; head: string }> {
  const base = (await gitOut(repo, ["rev-parse", "HEAD"])).trim();
  await mkdir(join(repo, "snap"), { recursive: true });
  for (const name of names) {
    await writeFile(join(repo, "snap", name), `content of ${name}\n`);
  }
  await gitOut(repo, ["add", "--all"]);
  await gitOut(repo, ["commit", "-q", "-m", "awkward paths"]);
  return { base, head: (await gitOut(repo, ["rev-parse", "HEAD"])).trim() };
}

it("snapshotReverted writes a non-ASCII path's content into the revert snapshot", async () => {
  const fx = await makeFixture();
  try {
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      silent,
    );
    const span = await commitPathsNamed(fx.repo, ["café.ts", "plain.ts"]);
    const sha = span.head;

    // Vacuity pin: the default form really does rewrite this path, so the
    // snapshot below is judged over a listing that a raw `git show
    // --name-only` would have mis-spelled rather than over an ASCII no-op.
    const quoted = await gitOut(fx.repo, [
      "show",
      "--name-only",
      "--format=",
      sha,
    ]);
    expect(quoted).toContain('"snap/caf\\303\\251.ts"');

    await store.snapshotReverted(fx.repo, span, SNAP_REF);

    const dir = store.snapshotDir(SNAP_REF);
    expect(await readFile(join(dir, "snap", "café.ts.reverted"), "utf8")).toBe(
      "content of café.ts\n",
    );
    // The sibling git lists *after* the awkward one: a listing that throws on
    // `café.ts` truncates the whole snapshot from there on.
    expect(await readFile(join(dir, "snap", "plain.ts.reverted"), "utf8")).toBe(
      "content of plain.ts\n",
    );
  } finally {
    await fx.cleanup();
  }
});

// A filename may not end in a space on win32 — the Win32 path layer strips
// trailing spaces before the create call reaches the filesystem, so neither
// this fixture nor a `git checkout` of it can exist there.
it.runIf(process.platform !== "win32")(
  "snapshotReverted preserves a path's trailing space instead of trimming it",
  async () => {
    const fx = await makeFixture();
    try {
      const store = new PriorAttemptStore(
        join(fx.repo, ".flume"),
        fx.repo,
        silent,
      );
      const span = await commitPathsNamed(fx.repo, ["trailing.ts "]);
      const sha = span.head;

      // Vacuity pin: the space really is part of the committed name, and the
      // trimmed spelling names nothing at this commit — which is what makes a
      // trim a substitution rather than a cleanup. (Unlike the non-ASCII case
      // above, git leaves this path unquoted in either form; the trim alone
      // loses it.)
      expect(
        await gitOut(fx.repo, ["cat-file", "-e", `${sha}:snap/trailing.ts `]),
      ).toBe("");
      await expect(
        gitOut(fx.repo, ["cat-file", "-e", `${sha}:snap/trailing.ts`]),
      ).rejects.toThrow();

      await store.snapshotReverted(fx.repo, span, SNAP_REF);

      expect(
        await readFile(
          join(store.snapshotDir(SNAP_REF), "snap", "trailing.ts .reverted"),
          "utf8",
        ),
      ).toBe("content of trailing.ts \n");
    } finally {
      await fx.cleanup();
    }
  },
);

// A filename may not contain `:` on win32 — the Win32 path layer refuses the
// create call, so neither this fixture nor a `git checkout` of it can exist
// there.
//
// Repo-root rather than under `snap/` like the siblings above: pathspec magic
// is read off a *leading* colon, so only a path whose own first character is
// `:` reaches the parse that loses it.
it.runIf(process.platform !== "win32")(
  "snapshotReverted writes a colon-leading path's content into the revert snapshot",
  async () => {
    const fx = await makeFixture();
    try {
      const store = new PriorAttemptStore(
        join(fx.repo, ".flume"),
        fx.repo,
        silent,
      );
      const base = (await gitOut(fx.repo, ["rev-parse", "HEAD"])).trim();
      await writeFile(join(fx.repo, ":colon.ts"), "content of :colon.ts\n");
      await writeFile(join(fx.repo, "plain.ts"), "content of plain.ts\n");
      await gitOut(fx.repo, ["add", "--all"]);
      await gitOut(fx.repo, ["commit", "-q", "-m", "colon-leading path"]);
      const sha = (await gitOut(fx.repo, ["rev-parse", "HEAD"])).trim();
      const span = { base, head: sha };

      // Vacuity pin: git names the path unquoted and resolves it as
      // `<sha>:<path>`, so the listing hands `snapshotReverted` a name that
      // is genuinely readable — the content read's `null` came from the
      // pathspec parse alone, and the null-skip then drops a file the commit
      // really carried.
      expect(
        (
          await gitOut(fx.repo, ["show", "--name-only", "--format=", sha])
        ).split("\n"),
      ).toContain(":colon.ts");
      expect(
        await gitOut(fx.repo, ["cat-file", "-e", `${sha}::colon.ts`]),
      ).toBe("");

      await store.snapshotReverted(fx.repo, span, SNAP_REF);

      const dir = store.snapshotDir(SNAP_REF);
      expect(await readFile(join(dir, ":colon.ts.reverted"), "utf8")).toBe(
        "content of :colon.ts\n",
      );
      // The sibling git lists beside the awkward one: a drop that skipped
      // only `:colon.ts` still leaves this one, so the assertion above is
      // what carries the verdict.
      expect(await readFile(join(dir, "plain.ts.reverted"), "utf8")).toBe(
        "content of plain.ts\n",
      );
    } finally {
      await fx.cleanup();
    }
  },
);

it("a snapshotReverted failure leaves the revert path unblocked", async () => {
  const fx = await makeFixture();
  try {
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      silent,
    );

    // Vacuity pin: the sha really is unresolvable here, so every git read
    // inside `snapshotReverted` below fails rather than quietly succeeding.
    const missing = "0".repeat(40);
    await expect(
      gitOut(fx.repo, ["cat-file", "-e", missing]),
    ).rejects.toThrow();

    // Recovery is best-effort by spec: the caller's next move is the hard
    // reset, and a snapshot that cannot be taken must not stand in its way.
    await expect(
      store.snapshotReverted(fx.repo, { base: missing, head: missing }, SNAP_REF),
    ).resolves.toBeUndefined();
    expect(existsSync(store.snapshotDir(SNAP_REF))).toBe(false);
  } finally {
    await fx.cleanup();
  }
});

it("a failed reverted-prose snapshot warns with the directory it could not write", async () => {
  const fx = await makeFixture();
  try {
    const warned: string[] = [];
    const capture: Logger = {
      ...silent,
      warn: (line) => void warned.push(line),
    };
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      capture,
    );

    // Vacuity pin, and the expected text in one move: the failure below is
    // the engine's own listing throwing on an unresolvable span, and the
    // message the warn has to carry is the message that listing throws
    // with — driven through the real reader rather than re-spelled here
    // (`.claude/rules/engineering.md`, *A seam gate reads what the real
    // writer wrote*).
    const missing = "0".repeat(40);
    let underlying = "";
    try {
      await diffNameOnly(fx.repo, missing, missing, { excludeDeleted: true });
    } catch (err) {
      underlying = (err as Error).message;
    }
    expect(underlying).not.toBe("");

    await store.snapshotReverted(
      fx.repo,
      { base: missing, head: missing },
      SNAP_REF,
    );

    // Silence here leaves the session log as the only route to "the recovery
    // artifact is gone", and the operator does not know to look
    // (spec/worktrees.md "Reverted prose survives the reset"). One warn, and
    // it names where the snapshot would have been plus why it is not there.
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain(store.snapshotDir(SNAP_REF));
    expect(warned[0]).toContain(underlying);
    // Still best-effort: the warn is the whole of the change, and the revert
    // path behind it is untouched.
    expect(existsSync(store.snapshotDir(SNAP_REF))).toBe(false);
  } finally {
    await fx.cleanup();
  }
});

it("snapshotReverted warns and names a listed path it could not read at the span head", async () => {
  const fx = await makeFixture();
  try {
    const warned: string[] = [];
    const capture: Logger = {
      ...silent,
      warn: (line) => void warned.push(line),
    };
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      capture,
    );

    // A real span carrying a gitlink beside a real prose file: the range names
    // both, and the head's tree answers the gitlink with a `commit` row rather
    // than a blob, so the content read hands back `null` with nothing having
    // failed. The whole case runs on git and the engine's own readers — no
    // fixture hands the store a file list or a null by the tester's hand
    // (`.claude/rules/engineering.md`, *A seam gate reads what the real
    // writer wrote*).
    const base = (await gitOut(fx.repo, ["rev-parse", "HEAD"])).trim();
    await writeFile(join(fx.repo, "finding.md"), "prose worth recovering\n");
    await gitOut(fx.repo, ["add", "finding.md"]);
    await gitOut(fx.repo, [
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${base},vendor/dep`,
    ]);
    await gitOut(fx.repo, ["commit", "-q", "-m", "prose beside a gitlink"]);
    const span = {
      base,
      head: (await gitOut(fx.repo, ["rev-parse", "HEAD"])).trim(),
    };

    // Vacuity pins, both halves of the skip: the listing the store iterates
    // really names the gitlink even under `excludeDeleted`, and the head
    // really holds a non-blob there — so the assertion below is judged over a
    // path the store genuinely drops, not over one it never saw.
    expect(
      await diffNameOnly(fx.repo, span.base, span.head, {
        excludeDeleted: true,
      }),
    ).toEqual(expect.arrayContaining(["finding.md", "vendor/dep"]));
    expect(
      await gitOut(fx.repo, ["ls-tree", span.head, "--", "vendor/dep"]),
    ).toContain("160000 commit");
    expect(await readFileAtRef(fx.repo, span.head, "vendor/dep")).toBeNull();

    await store.snapshotReverted(fx.repo, span, SNAP_REF);

    // `capturedDiffStat` still advertises `vendor/dep` to the retrying tick,
    // so a silent skip leaves an operator reading the stat, opening the
    // snapshot, and finding an absence that accounts for nothing
    // (`.claude/rules/engineering.md`, *Loud or nothing*).
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("vendor/dep");

    // Still best-effort, and still the span's snapshot: the warn is the whole
    // of the change, the skipped path stays out, and the prose beside it —
    // what the artifact exists for — is on disk.
    const dir = store.snapshotDir(SNAP_REF);
    expect(await readFile(join(dir, "finding.md.reverted"), "utf8")).toBe(
      "prose worth recovering\n",
    );
    expect(existsSync(join(dir, "vendor", "dep.reverted"))).toBe(false);
  } finally {
    await fx.cleanup();
  }
});

/**
 * A real two-commit span, for the snapshot cases below: one prose file is
 * touched by the first commit alone, one by the second, and one the base
 * already held is deleted by the second. The shape a tick takes whenever the
 * agent commits, keeps working, and commits again (spec/loop.md "The check is
 * ancestry, and N commits are completion").
 *
 * The cases it feeds are agreement gates (`.claude/rules/engineering.md`,
 * *A seam gate reads what the real writer wrote*): git makes the span, the
 * engine's own range read lists it, the engine's own tip-read reads it back,
 * and the snapshot on disk is the verdict. No fixture hands the store a file
 * list by the tester's hand.
 *
 * Deliberately top-level rather than inside a `describe`: the case titles
 * below are the queue entry's own `tests[]` lines, matched on the full name.
 */
async function commitTwoStepSpan(
  repo: string,
): Promise<{ base: string; head: string }> {
  // Committed *before* the span, because only a path the base already held
  // can be a deletion the range names (`.claude/rules/platform-facts.md`, *A
  // range diff compares two trees, so a path born and died inside the span is
  // named by neither*) — and that deletion is what `excludeDeleted` drops.
  await mkdir(join(repo, "notes"), { recursive: true });
  await writeFile(join(repo, "notes", "doomed.md"), "here before the span\n");
  await gitOut(repo, ["add", "--all"]);
  await gitOut(repo, ["commit", "-q", "-m", "pre-span state"]);
  const base = (await gitOut(repo, ["rev-parse", "HEAD"])).trim();
  await writeFile(join(repo, "notes", "first.md"), "finding from commit one\n");
  await writeFile(join(repo, "notes", "doomed.md"), "rewritten in the span\n");
  await gitOut(repo, ["add", "--all"]);
  await gitOut(repo, ["commit", "-q", "-m", "first of the span"]);
  await writeFile(join(repo, "notes", "second.md"), "second commit's work\n");
  await gitOut(repo, ["rm", "-q", join("notes", "doomed.md")]);
  await gitOut(repo, ["add", "--all"]);
  await gitOut(repo, ["commit", "-q", "-m", "second of the span"]);
  return { base, head: (await gitOut(repo, ["rev-parse", "HEAD"])).trim() };
}

it("the revert snapshot carries a file only the span's first commit touched", async () => {
  const fx = await makeFixture();
  try {
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      silent,
    );
    const span = await commitTwoStepSpan(fx.repo);

    // Vacuity pin: the span really is more than one commit, and the head's
    // own single-commit diff really does not name the first commit's file —
    // so the assertion below is judged over a file a head-only listing loses,
    // not over one both spellings happen to reach.
    expect(
      (await gitOut(fx.repo, ["rev-list", `${span.base}..${span.head}`]))
        .trim()
        .split("\n"),
    ).toHaveLength(2);
    expect(await showNameOnly(fx.repo, span.head)).toEqual(
      expect.not.arrayContaining(["notes/first.md"]),
    );
    expect(await showNameOnly(fx.repo, span.head)).toContain(
      "notes/second.md",
    );

    await store.snapshotReverted(fx.repo, span, SNAP_REF);

    const dir = store.snapshotDir(SNAP_REF);
    // Recovery is "open the file" for prose written anywhere in the span —
    // the whole point of the artifact (spec/worktrees.md "Reverted prose
    // survives the reset"), and the reset destroys the first commit's work
    // exactly as it destroys the last's.
    expect(await readFile(join(dir, "notes", "first.md.reverted"), "utf8")).toBe(
      "finding from commit one\n",
    );
    expect(
      await readFile(join(dir, "notes", "second.md.reverted"), "utf8"),
    ).toBe("second commit's work\n");
  } finally {
    await fx.cleanup();
  }
});

/**
 * The per-file half of "inert by name" (spec/worktrees.md, *Reverted prose
 * survives the reset*): the snapshot dir's own `.reverted` suffix keeps the
 * directory out of nobody's glob, so a salvaged `*.test.ts` under the state
 * root was collected by the operator's own vitest run. The suffix on each
 * file name is what takes it out of every extension-keyed collection.
 *
 * Driven as an agreement gate like the span cases above: a real commit, the
 * engine's own listing and tip-read, and the snapshot on disk as the verdict.
 *
 * Deliberately top-level: these titles are the queue entry's own `tests[]`
 * lines, matched on the full name.
 */
async function commitSalvageShape(
  repo: string,
): Promise<{ base: string; head: string }> {
  const base = (await gitOut(repo, ["rev-parse", "HEAD"])).trim();
  await mkdir(join(repo, "tests"), { recursive: true });
  await mkdir(join(repo, "notes", "deep"), { recursive: true });
  // One file per extension-keyed hazard the suffix exists for: a test a
  // runner's `**/*.test.ts` would collect, a nested prose file whose
  // directory mirror is the recovery path, and an extension-less name a
  // suffix spliced before a dot would have nowhere to go.
  await writeFile(
    join(repo, "tests", "salvaged.test.ts"),
    "it('collected by the operator', () => {});\n",
  );
  await writeFile(
    join(repo, "notes", "deep", "finding.md"),
    "prose written once\n",
  );
  await writeFile(join(repo, "Makefile"), "all:\n\t@true\n");
  await gitOut(repo, ["add", "--all"]);
  await gitOut(repo, ["commit", "-q", "-m", "a span worth salvaging"]);
  return { base, head: (await gitOut(repo, ["rev-parse", "HEAD"])).trim() };
}

/** Every file the snapshot dir holds, as paths relative to it. */
function snapshotFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .sort();
}

it("a salvaged file's name carries a .reverted suffix", async () => {
  const fx = await makeFixture();
  try {
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      silent,
    );
    const span = await commitSalvageShape(fx.repo);

    // Vacuity pin: the span really names the test file, so the verdict below
    // is judged over a path the store genuinely writes.
    expect(
      await diffNameOnly(fx.repo, span.base, span.head, {
        excludeDeleted: true,
      }),
    ).toContain("tests/salvaged.test.ts");

    await store.snapshotReverted(fx.repo, span, SNAP_REF);

    const dir = store.snapshotDir(SNAP_REF);
    expect(
      await readFile(join(dir, "tests", "salvaged.test.ts.reverted"), "utf8"),
    ).toBe("it('collected by the operator', () => {});\n");
    // The suffix is the name's, not a second copy beside it: the spelling a
    // runner globbing `**/*.test.ts` from the repo root would collect is
    // absent.
    expect(existsSync(join(dir, "tests", "salvaged.test.ts"))).toBe(false);

    // And the whole snapshot, not just the file this case names: every file
    // the store wrote is suffixed, so no extension-keyed tool reaches any of
    // them. The length pin keeps the `every` from passing over an empty dir.
    const files = snapshotFiles(dir);
    expect(files).toHaveLength(3);
    expect(files.every((f) => f.endsWith(".reverted")), files.join(", ")).toBe(
      true,
    );
  } finally {
    await fx.cleanup();
  }
});

it("a salvaged file keeps its repo-relative directory mirror under the snapshot dir", async () => {
  const fx = await makeFixture();
  try {
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      silent,
    );
    const span = await commitSalvageShape(fx.repo);

    // Vacuity pin: the prose file really is nested, so the mirror below is a
    // claim about directories rather than a repo-root file's no-op.
    expect(
      await diffNameOnly(fx.repo, span.base, span.head, {
        excludeDeleted: true,
      }),
    ).toContain("notes/deep/finding.md");

    await store.snapshotReverted(fx.repo, span, SNAP_REF);

    const dir = store.snapshotDir(SNAP_REF);
    // Recovery is "open the file", minus the suffix: the directories are the
    // repo's, spelled exactly, and only the leaf name changed.
    expect(
      await readFile(join(dir, "notes", "deep", "finding.md.reverted"), "utf8"),
    ).toBe("prose written once\n");
    expect(snapshotFiles(dir)).toContain(
      join("notes", "deep", "finding.md.reverted"),
    );
    // No directory segment wears the suffix — a `.reverted` on a mirror
    // directory would make the repo path unreadable off the snapshot.
    expect(
      readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name),
    ).toEqual(expect.arrayContaining(["tests", "notes", "deep"]));
    expect(
      readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name),
    ).toEqual(expect.not.arrayContaining(["notes.reverted", "deep.reverted"]));
  } finally {
    await fx.cleanup();
  }
});

it("a salvaged file with no extension still carries the .reverted suffix", async () => {
  const fx = await makeFixture();
  try {
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      silent,
    );
    const span = await commitSalvageShape(fx.repo);

    // Vacuity pin: the committed name genuinely carries no dot, so the suffix
    // below is appended rather than spliced before an extension.
    expect(
      await diffNameOnly(fx.repo, span.base, span.head, {
        excludeDeleted: true,
      }),
    ).toContain("Makefile");
    expect("Makefile".includes(".")).toBe(false);

    await store.snapshotReverted(fx.repo, span, SNAP_REF);

    const dir = store.snapshotDir(SNAP_REF);
    expect(await readFile(join(dir, "Makefile.reverted"), "utf8")).toBe(
      "all:\n\t@true\n",
    );
    expect(existsSync(join(dir, "Makefile"))).toBe(false);
  } finally {
    await fx.cleanup();
  }
});

it("the revert snapshot omits a path the span deleted", async () => {
  const fx = await makeFixture();
  try {
    const store = new PriorAttemptStore(
      join(fx.repo, ".flume"),
      fx.repo,
      silent,
    );
    const span = await commitTwoStepSpan(fx.repo);

    // Vacuity pin: the path is genuinely named by the span's own range and
    // genuinely unreadable at its head, which is the only state under which
    // `excludeDeleted` over a range has anything to drop, and is why the
    // fixture stages it before the span
    // (`.claude/rules/platform-facts.md`, *A range diff compares two trees, so
    // a path born and died inside the span is named by neither*).
    expect(await diffNameOnly(fx.repo, span.base, span.head)).toContain(
      "notes/doomed.md",
    );
    await expect(
      gitOut(fx.repo, ["cat-file", "-e", `${span.head}:notes/doomed.md`]),
    ).rejects.toThrow();

    await store.snapshotReverted(fx.repo, span, SNAP_REF);

    // A deleted path has no post-image to snapshot; `excludeDeleted` drops it
    // at the listing rather than leaving the content read to fail on it, so
    // the null-skip beside it keeps meaning "the listing and the head's tree
    // disagree" (`snapshotReverted`, `src/priorAttempts.ts`).
    expect(
      existsSync(
        join(store.snapshotDir(SNAP_REF), "notes", "doomed.md.reverted"),
      ),
    ).toBe(false);
    expect(
      existsSync(
        join(store.snapshotDir(SNAP_REF), "notes", "first.md.reverted"),
      ),
    ).toBe(true);
  } finally {
    await fx.cleanup();
  }
});

/**
 * The record's own written identity, and the map key that reads off it.
 *
 * A record's filename stem is slugged — it has to be, or a raw tag would walk
 * out of `prior-attempts/`. The map a chain reads is not a filesystem, and
 * keying it by that stem handed a singleton phase a key it does not hold: a
 * chain whose phase is named `plan_sweep` looks itself up by `plan_sweep` and
 * found nothing, because the file sat at `plan-sweep.json`. `write` now stamps
 * the ref's key onto the record and `readAll` keys by that, so the two
 * keyspaces spec/chain.md ("What a hook receives") names — tag slug for
 * fanout, phase name for singletons — are both the identity the caller
 * already holds.
 *
 * Driven end to end through the real writer and the real reader
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*); only the refusal case below is hand-authored, which is the
 * sanctioned exception — no writer mints a record missing the field.
 */
describe("priorAttempts — a record is keyed by the identity it was written under", () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await makeFixture();
  });
  afterEach(async () => {
    await fx.cleanup();
  });

  it("readAll keys a singleton's record by the raw phase name, not its slugged stem", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    // Phase names a chain plausibly spells and `slugify` actually rewrites —
    // a name already in slug form would make the whole test vacuous.
    const phaseNames = ["plan_sweep", "Plan Derive"];
    expect(phaseNames.every((n) => slugify(n) !== n)).toBe(true);

    for (const name of phaseNames) {
      const ref = priorAttemptRef({ name } as Phase);
      expect(ref).toEqual({ key: name, keyspace: "phase" });
      await store.write(ref, buildCleanExit(`parked: ${name}`, UNMOVED_SPAN()));
    }

    const all = await store.readAll();
    expect(all.size).toBe(phaseNames.length);

    for (const name of phaseNames) {
      // The identity a `shouldRun` holds is `phase.name` itself, under its
      // keyspace.
      expect(all.get(`phase:${name}`)?.mode, name).toBe("clean-exit");
      expect(all.get(`phase:${name}`)?.key, name).toBe("phase");
      // …and the slugged stem is not a second key for the same record.
      expect(all.has(`phase:${slugify(name)}`), name).toBe(false);
      // The on-disk artifact is still the slugged stem, under the keyspace's
      // own directory, so nothing a raw key could do to a path is
      // reintroduced here.
      expect(
        existsSync(
          join(priorAttemptsDir(flumeDir), "phase", `${slugify(name)}.json`),
        ),
        name,
      ).toBe(true);
    }
  });

  it("readAll keys a fanout entry's record by its tag slug", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    const tag = "SHOUTY-TAG";
    expect(slugify(tag)).not.toBe(tag);
    const entry: PendingEntry = {
      tag,
      gate: { kind: "open" },
      dependsOnForks: [],
      kind: "work",
      files: { new: [], edit: [], retire: [] },
    };

    const ref = priorAttemptRef({ name: "build" } as Phase, entry);
    expect(ref).toEqual({
      key: slugify(tag),
      keyspace: "entry",
      declaredAs: entryDeclaredKey(entry),
    });
    await store.write(ref, buildCleanExit("parked: needs a wider fence", UNMOVED_SPAN()));

    const all = await store.readAll();
    expect(all.size).toBe(1);
    // The entry keyspace is unchanged by the singleton fix: the ref already
    // slugged the tag, so the written identity and the stem are one text —
    // which is what `clearStale` compares the queue's tags against.
    expect(all.get(`entry:${slugify(tag)}`)?.key).toBe("entry");
    expect(all.has(`entry:${tag}`)).toBe(false);
    expect(await store.clearStale([entry])).toEqual([]);
    expect(await store.clearStale([])).toEqual([`entry:${slugify(tag)}`]);
  });

  it("a prior-attempt record whose stated keyspace disagrees with the directory it sits in reads as no prior attempt", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "plan", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });

    // Hand-authored, the sanctioned exception for a refusal case: no writer
    // mints a record that contradicts its own location. Honouring the stated
    // half would file it in the map under `entry:plan`, whose path is a file
    // that does not exist — so `clear` would later remove nothing and the
    // record would outlive every sweep.
    await writeFile(
      p,
      JSON.stringify({
        mode: "clean-exit",
        finalMessage: "parked: the entry needs a wider fence",
        key: "entry",
        keyedAs: "plan",
        headSha: "0".repeat(40),
        at: "2024-01-01T00:00:00.000Z",
      }),
    );
    expect(existsSync(p)).toBe(true);

    await expect(store.read(ref)).resolves.toBeUndefined();
    expect((await store.readAll()).size).toBe(0);
  });

  it("a prior-attempt record whose written identity composes to a path other than the file it sits at reads as no prior attempt", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "plan", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });

    // Every field the reader asks for, with the identity the file's own place
    // states — the vacuity pin for the refusal below: the disagreement
    // changes the written identity and nothing else, so what the reader
    // refuses on cannot be anything else in these bytes.
    const record = {
      mode: "clean-exit",
      finalMessage: "parked: the entry needs a wider fence",
      key: "phase",
      keyedAs: "plan",
      headSha: "0".repeat(40),
      at: "2024-01-01T00:00:00.000Z",
    };
    await writeFile(p, JSON.stringify(record));
    expect((await store.read(ref))?.keyedAs).toBe("plan");

    // Hand-authored, the sanctioned exception for a refusal case: nothing
    // `write` mints names a file other than its own — a renamed or
    // hand-edited record does. Honoured, this file's wall is filed under
    // `phase:build`, so `build`'s retry reads `plan`'s record and `plan`'s
    // retry reads none.
    await writeFile(p, JSON.stringify({ ...record, keyedAs: "build" }));
    await expect(store.read(ref)).resolves.toBeUndefined();

    // Nor is it reachable under the identity it claims: that is a different
    // file, and no one wrote it.
    const claimed: PriorAttemptRef = { key: "build", keyspace: "phase" };
    expect(priorAttemptPath(flumeDir, claimed)).not.toBe(p);
    expect(existsSync(priorAttemptPath(flumeDir, claimed))).toBe(false);
    await expect(store.read(claimed)).resolves.toBeUndefined();

    // And the file stays where it is: deleting a record this store cannot
    // decode is a guess about what wrote it.
    expect(existsSync(p)).toBe(true);
  });

  it("the prior-attempt listing files no record under an identity that reaches a different file than the one it was read from", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    // A record from the real writer, under a phase name `slugify` rewrites:
    // the legitimate divergence between the identity and the stem, which
    // stays filed under the chain's own spelling. It is also what populates
    // the map the assertions below read.
    const kept = priorAttemptRef({ name: "Plan Derive" } as Phase);
    expect(slugify("Plan Derive")).not.toBe("Plan Derive");
    await store.write(
      kept,
      buildCleanExit("parked: needs a wider fence", UNMOVED_SPAN()),
    );

    const ref: PriorAttemptRef = { key: "plan", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });
    // Hand-authored, the sanctioned exception for a refusal case: no writer
    // mints a record whose identity names another file. Both files sit at a
    // stem the path rule composes, so the walk reaches both and the reader is
    // what separates them.
    await writeFile(
      p,
      JSON.stringify({
        mode: "clean-exit",
        finalMessage: "parked: the entry needs a wider fence",
        key: "phase",
        keyedAs: "build",
        headSha: "0".repeat(40),
        at: "2024-01-01T00:00:00.000Z",
      }),
    );
    expect(existsSync(priorAttemptPath(flumeDir, kept))).toBe(true);
    expect(existsSync(p)).toBe(true);

    const all = await store.readAll();
    expect(all.size).toBe(1);
    expect(all.get("phase:Plan Derive")?.mode).toBe("clean-exit");
    // Not under the identity it wrote, and not under the stem it sits at
    // either: a file no read reaches is no record at all.
    expect(all.has("phase:build")).toBe(false);
    expect(all.has("phase:plan")).toBe(false);
    expect(existsSync(p)).toBe(true);
  });

  it("clearStale reports no cleared key for a record it left standing on disk", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    // The sweep's live half, through the real writer: a record for a tag the
    // queue below no longer carries. Without it "no cleared key" would hold
    // over a sweep that clears nothing at all.
    const dropped: PendingEntry = {
      tag: "DROPPED-TAG",
      gate: { kind: "open" },
      dependsOnForks: [],
      kind: "work",
      files: { new: [], edit: [], retire: [] },
    };
    const droppedRef = priorAttemptRef({ name: "build" } as Phase, dropped);
    await store.write(
      droppedRef,
      buildCleanExit("parked: needs a wider fence", UNMOVED_SPAN()),
    );

    const ref: PriorAttemptRef = { key: "real-tag", keyspace: "entry" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });
    // Hand-authored, the sanctioned exception for a refusal case. Honoured,
    // the sweep reports `entry:ghost` cleared on every call — `clear`
    // composes that identity's path, which nothing wrote — while the file it
    // was reported for never leaves.
    await writeFile(
      p,
      JSON.stringify({
        mode: "clean-exit",
        finalMessage: "parked: the entry needs a wider fence",
        key: "entry",
        keyedAs: "ghost",
        declaredAs: "ghost@0000000000",
        headSha: "0".repeat(40),
        at: "2024-01-01T00:00:00.000Z",
      }),
    );

    // Every key reported is a file that left, and every file left standing is
    // a key unreported.
    expect(await store.clearStale([])).toEqual([entryAttemptKey(dropped)]);
    expect(existsSync(priorAttemptPath(flumeDir, droppedRef))).toBe(false);
    expect(existsSync(p)).toBe(true);
    // A key reported for a file that never leaves is reported on every call.
    expect(await store.clearStale([])).toEqual([]);
    expect(existsSync(p)).toBe(true);
  });

  it("the engine reports the entry-as-declared key on the prior-attempt record", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    const declared: PendingEntry = {
      tag: "NEEDS-A-WIDER-FENCE",
      gate: { kind: "open" },
      dependsOnForks: [],
      kind: "work",
      files: { new: [], edit: [], retire: [] },
      summary: "as a producer first declared it",
    };

    // Driven through the real writer and the real reader
    // (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
    // wrote*): the ref is the one every write callsite takes, and the record
    // is what `read` hands back off disk.
    await store.write(
      priorAttemptRef({ name: "build" } as Phase, declared),
      buildCleanExit("parked: needs a wider fence", UNMOVED_SPAN()),
    );
    const record = await store.read(
      priorAttemptRef({ name: "build" } as Phase, declared),
    );

    // The key the engine composes for the entry as read — the other side of
    // the equality a per-entry refusal is (`EntryRefusalContext.declaredAs`,
    // `src/Phase.ts`). Not spelled here: a `slug@hash` written by hand would
    // pin the tester's arithmetic rather than the engine's.
    expect(record?.declaredAs).toBe(entryDeclaredKey(declared));

    // A producer's rewrite re-keys the entry, so the record on disk no longer
    // names what the queue declares — and it is the *declaration* doing that,
    // not the slug: the file the record sits at is unchanged.
    const rewritten: PendingEntry = {
      ...declared,
      summary: "re-scoped: the fence the first attempt asked for",
    };
    expect(entryDeclaredKey(rewritten)).not.toBe(entryDeclaredKey(declared));
    expect(entryAttemptKey(rewritten)).toBe(entryAttemptKey(declared));
    const afterRewrite = await store.read(
      priorAttemptRef({ name: "build" } as Phase, rewritten),
    );
    expect(afterRewrite?.declaredAs).toBe(entryDeclaredKey(declared));

    // A producer's *drop* ends the record outright — the other reconciliation
    // a standing refusal waits for (`spec/harness.md`, *The phases*).
    expect(await store.clearStale([rewritten])).toEqual([]);
    expect(await store.clearStale([])).toEqual([entryAttemptKey(declared)]);
    expect(await store.read(priorAttemptRef({ name: "build" } as Phase, declared))).toBeUndefined();

    // And the phase keyspace carries none: a singleton tick has no entry, so
    // there is no declaration to hash and the field is absent rather than a
    // stand-in value a refusal could compare against.
    const phaseRef = priorAttemptRef({ name: "build" } as Phase);
    await store.write(phaseRef, buildCleanExit("nothing to do", UNMOVED_SPAN()));
    const phaseRecord = await store.read(phaseRef);
    expect(phaseRecord?.mode).toBe("clean-exit");
    expect(phaseRecord?.declaredAs).toBeUndefined();
  });

  it("an entry-keyed prior-attempt record carrying no declaration key reads as no prior attempt", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "some-entry", keyspace: "entry" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });

    // Hand-authored, the sanctioned exception for a refusal case: no writer
    // mints an entry-keyed record without the key it stands against. Read as
    // present, it would say nothing about *which* declaration the attempt was
    // made against, and a refusal keyed on that could neither stand nor lift
    // decidably (`.claude/rules/engineering.md`, *Loud or nothing*).
    await writeFile(
      p,
      JSON.stringify({
        mode: "clean-exit",
        finalMessage: "parked: the entry needs a wider fence",
        key: "entry",
        keyedAs: "some-entry",
        headSha: "0".repeat(40),
        at: "2024-01-01T00:00:00.000Z",
      }),
    );
    expect(existsSync(p)).toBe(true);

    await expect(store.read(ref)).resolves.toBeUndefined();
    expect((await store.readAll()).size).toBe(0);
  });

  it("a prior-attempt record naming its writer with an empty tick id reads as no prior attempt", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "plan", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });

    // Hand-authored, the sanctioned exception for a refusal case: the writer
    // stamps the identity it holds and nothing else, so a present-and-empty
    // one is a hand on the file. Absent is a reading the envelope carries —
    // the case below — but a field naming nothing cannot be joined to any
    // run, and reading it as absent would let a record claim an anchor it
    // does not have (`.claude/rules/engineering.md`, *Loud or nothing*).
    const anchored = {
      mode: "clean-exit",
      finalMessage: "parked: the entry needs a wider fence",
      key: "phase",
      keyedAs: "plan",
      headSha: "0".repeat(40),
      at: "2024-01-01T00:00:00.000Z",
    };
    await writeFile(p, JSON.stringify({ ...anchored, tickId: "" }));
    expect(existsSync(p)).toBe(true);

    await expect(store.read(ref)).resolves.toBeUndefined();
    expect((await store.readAll()).size).toBe(0);

    // The arm that proves the refusal is the empty identity's and not the
    // record's: the same bytes with no `tickId` at all decode, which is what
    // a record written before the engine stamped one does.
    await writeFile(p, JSON.stringify(anchored));
    const back = await store.read(ref);
    expect(back?.mode).toBe("clean-exit");
    expect(back?.tickId).toBeUndefined();
  });

  it("a prior-attempt record carrying no written identity reads as no prior attempt", async () => {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    const ref: PriorAttemptRef = { key: "plan", keyspace: "phase" };
    const p = priorAttemptPath(flumeDir, ref);
    await mkdir(dirname(p), { recursive: true });

    // Everything the reader asked for before the identity existed — a record
    // left by an older line, or by anything that is not this store. Without
    // it `readAll` has nothing to key by and would file the record under
    // `undefined`, which is a key no chain can ask for and a value every
    // `ReadonlyMap<string, …>` consumer believes cannot be there.
    await writeFile(
      p,
      JSON.stringify({
        mode: "clean-exit",
        finalMessage: "parked: the entry needs a wider fence",
        key: "phase",
        headSha: "0".repeat(40),
        at: "2024-01-01T00:00:00.000Z",
      }),
    );
    expect(existsSync(p)).toBe(true);

    await expect(store.read(ref)).resolves.toBeUndefined();
    expect((await store.readAll()).size).toBe(0);
  });
});

/**
 * The keyspace scoping, driven end to end: a phase name and an entry tag that
 * `slugify` maps onto one stem are two records, on disk and in the map a tick
 * reads, and the queue's stale sweep reaches only the one the queue has a say
 * over.
 *
 * Driven through the real writer and the real reader
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*): the refs come from `priorAttemptRef`, the records from the real
 * builders, and the verdict is what `read`/`readAll`/`clearStale` hand back.
 *
 * Deliberately top-level rather than inside a `describe`: these titles are the
 * queue entry's own `tests[]` lines, matched on the full name.
 */

/** A phase name and a tag that slugify onto one stem — the collision itself. */
const COLLIDING_PHASE = "plan_sweep";
const COLLIDING_TAG = "PLAN-SWEEP";

/** The queue entry the colliding tag names. */
const collidingEntry: PendingEntry = {
  tag: COLLIDING_TAG,
  gate: { kind: "open" },
  dependsOnForks: [],
  kind: "work",
  files: { new: [], edit: [], retire: [] },
};

it("a singleton phase and a fanout entry whose identities slugify alike write distinct prior-attempt records through the store", async () => {
  const fx = await makeFixture();
  try {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);
    // A span with something in it: `snapshotReverted` writes no directory at
    // all over a range that touched nothing, which would make the existence
    // assertions below vacuous.
    const span = await commitPathsNamed(fx.repo, ["keyed.ts"]);
    const head = span.head;

    const phaseRef = priorAttemptRef({ name: COLLIDING_PHASE } as Phase);
    const entryRef = priorAttemptRef(
      { name: "build" } as Phase,
      collidingEntry,
    );

    // Vacuity pin: the two identities really do slugify onto one stem, so
    // everything below is judged over the collision rather than over two
    // names that were never going to meet.
    expect(slugify(phaseRef.key)).toBe(slugify(entryRef.key));
    expect(phaseRef.keyspace).not.toBe(entryRef.keyspace);

    // Two modes, so a single shared file shows up as the wrong record rather
    // than as an indistinguishable one.
    await store.write(phaseRef, buildCleanExit("parked: the phase", UNMOVED_SPAN()));
    await store.write(entryRef, buildTipMoved(head, head));

    expect(priorAttemptPath(flumeDir, phaseRef)).not.toBe(
      priorAttemptPath(flumeDir, entryRef),
    );
    expect(existsSync(priorAttemptPath(flumeDir, phaseRef))).toBe(true);
    expect(existsSync(priorAttemptPath(flumeDir, entryRef))).toBe(true);

    // Each ref reads back its own attempt, not the other's.
    const backPhase = await store.read(phaseRef);
    const backEntry = await store.read(entryRef);
    expect(backPhase).toMatchObject({
      mode: "clean-exit",
      key: "phase",
      keyedAs: COLLIDING_PHASE,
      finalMessage: "parked: the phase",
    });
    expect(backEntry).toMatchObject({
      mode: "tip-moved",
      key: "entry",
      keyedAs: slugify(COLLIDING_TAG),
    });

    // The reverted-file snapshot hangs off the same stem as the record, so a
    // shared stem would have shared that directory too.
    expect(store.snapshotDir(phaseRef)).not.toBe(store.snapshotDir(entryRef));
  } finally {
    await fx.cleanup();
  }
});

it("readAll keys a fanout record under entry:<slug> and a singleton record under phase:<name>", async () => {
  const fx = await makeFixture();
  try {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    const phaseRef = priorAttemptRef({ name: COLLIDING_PHASE } as Phase);
    const entryRef = priorAttemptRef(
      { name: "build" } as Phase,
      collidingEntry,
    );
    // Vacuity pin: one stem, two records — a map keyed by the identity alone
    // could only carry one of them.
    expect(slugify(phaseRef.key)).toBe(slugify(entryRef.key));

    await store.write(phaseRef, buildCleanExit("parked: the phase", UNMOVED_SPAN()));
    await store.write(entryRef, buildCleanExit("parked: the entry", UNMOVED_SPAN()));

    const all = await store.readAll();
    expect([...all.keys()].sort()).toEqual([
      `entry:${slugify(COLLIDING_TAG)}`,
      `phase:${COLLIDING_PHASE}`,
    ]);
    // The keyspace is the disambiguator, and the identity half is what the
    // caller already holds: the tag slug for an entry, the phase name as the
    // chain spells it for a singleton.
    expect(all.get(`entry:${slugify(COLLIDING_TAG)}`)).toMatchObject({
      key: "entry",
      finalMessage: "parked: the entry",
    });
    expect(all.get(`phase:${COLLIDING_PHASE}`)).toMatchObject({
      key: "phase",
      finalMessage: "parked: the phase",
    });
  } finally {
    await fx.cleanup();
  }
});

it("clearStale keeps a phase record whose name slugifies onto a tag the queue no longer carries", async () => {
  const fx = await makeFixture();
  try {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    const phaseRef = priorAttemptRef({ name: COLLIDING_PHASE } as Phase);
    const entryRef = priorAttemptRef(
      { name: "build" } as Phase,
      collidingEntry,
    );
    await store.write(phaseRef, buildCleanExit("parked: the phase", UNMOVED_SPAN()));
    await store.write(entryRef, buildCleanExit("parked: the entry", UNMOVED_SPAN()));

    // Vacuity pin: the sweep runs over a populated map whose two records the
    // queue's own text cannot tell apart.
    expect((await store.readAll()).size).toBe(2);
    expect(slugify(phaseRef.key)).toBe(entryRef.key);

    // The queue carries neither tag: the entry's record is retired and
    // reported, the phase's — which no queue has a say over — is untouched.
    expect(await store.clearStale([])).toEqual([
      `entry:${slugify(COLLIDING_TAG)}`,
    ]);

    expect(await store.read(entryRef)).toBeUndefined();
    expect(existsSync(priorAttemptPath(flumeDir, entryRef))).toBe(false);
    expect(await store.read(phaseRef)).toMatchObject({
      mode: "clean-exit",
      key: "phase",
      keyedAs: COLLIDING_PHASE,
      finalMessage: "parked: the phase",
    });
    expect([...(await store.readAll()).keys()]).toEqual([
      `phase:${COLLIDING_PHASE}`,
    ]);
  } finally {
    await fx.cleanup();
  }
});

/**
 * The record's own key, reported rather than rediscovered
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
 * never rediscovered*). `entryAttemptKey` answers for a caller holding an
 * entry; a caller holding a record off `TickContext.priorAttempts` — the
 * harness's own records block among them — had no engine spelling at all and
 * had to join the record's two halves itself.
 *
 * Driven through the real writer and the real reader (*A seam gate reads what
 * the real writer wrote*): the keyer is judged against the key
 * `PriorAttemptStore.readAll` actually filed each record under, over both
 * keyspaces, so a keyer that agrees with a hand-written join but not with the
 * store cannot read green here.
 */
it("a prior-attempt record answers the key the store's own walk filed it under", async () => {
  const fx = await makeFixture();
  try {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    // Both keyspaces, and a phase name `slugify` rewrites: a map holding only
    // records whose identity is already its stem would agree with a keyer
    // that read the filename.
    const phaseRef = priorAttemptRef({ name: COLLIDING_PHASE } as Phase);
    const entryRef = priorAttemptRef(
      { name: "build" } as Phase,
      collidingEntry,
    );
    expect(slugify(phaseRef.key)).toBe(slugify(entryRef.key));
    await store.write(phaseRef, buildCleanExit("parked: the phase", UNMOVED_SPAN()));
    await store.write(entryRef, buildCleanExit("parked: the entry", UNMOVED_SPAN()));

    const all = await store.readAll();
    // Vacuity pin: the walk really filed two records, one per keyspace, so
    // the agreement below is judged over a populated map.
    expect(all.size).toBe(2);
    expect([...all.values()].map((rec) => rec.key).sort()).toEqual([
      "entry",
      "phase",
    ]);

    for (const [key, record] of all) {
      expect(recordAttemptKey(record), key).toBe(key);
    }
  } finally {
    await fx.cleanup();
  }
});

/**
 * The two keyers agree where their keyspaces overlap: a record written for a
 * queue entry answers what the entry itself answers. Without this the engine
 * would hold two spellings of one key and a consumer could reach a record by
 * one and fail to match it by the other.
 */
it("a fanout entry's record answers the key entryAttemptKey answers for its entry", async () => {
  const fx = await makeFixture();
  try {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    // A tag `slugify` rewrites, so the two keyers agreeing is an agreement
    // about the slug and not about a tag that was already in slug form.
    expect(slugify(COLLIDING_TAG)).not.toBe(COLLIDING_TAG);
    const entryRef = priorAttemptRef(
      { name: "build" } as Phase,
      collidingEntry,
    );
    await store.write(entryRef, buildCleanExit("parked: the entry", UNMOVED_SPAN()));

    const record = await store.read(entryRef);
    // Vacuity pin: there is a record to key, so the comparison below is over
    // a real one rather than over `undefined` on both sides.
    expect(record?.mode).toBe("clean-exit");

    expect(recordAttemptKey(record!)).toBe(entryAttemptKey(collidingEntry));
  } finally {
    await fx.cleanup();
  }
});


/**
 * The same two keyers, judged where a consumer actually reaches them. The
 * cases above import them from `src/priorAttempts.ts`, which no package
 * `exports` entry resolves — green there says the join exists, never that a
 * chain holding `TickContext.priorAttempts` can take it
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*). Both run through the real writer and the real reader (*A
 * seam gate reads what the real writer wrote*): the key under judgement is the
 * one `PriorAttemptStore.readAll` filed the record under, so a surface export
 * that agreed with a hand-written join and not with the store reds here.
 */
it("the package's public surface spells the prior-attempt map key for an entry", async () => {
  const fx = await makeFixture();
  try {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    // A tag `slugify` rewrites, so what the surface answers is the engine's
    // slug and not the tag echoed back.
    expect(slugify(COLLIDING_TAG)).not.toBe(COLLIDING_TAG);
    const entryRef = priorAttemptRef(
      { name: "build" } as Phase,
      collidingEntry,
    );
    await store.write(entryRef, buildCleanExit("parked: the entry", UNMOVED_SPAN()));

    const all = await store.readAll();
    // Vacuity pin: the walk filed a record, so the key below is the one a
    // consumer would have been looking the record up by.
    expect(all.size).toBe(1);

    const filedUnder = [...all.keys()][0]!;
    expect(surfaceEntryAttemptKey(collidingEntry)).toBe(filedUnder);
    expect(all.get(surfaceEntryAttemptKey(collidingEntry))).toMatchObject({
      finalMessage: "parked: the entry",
    });
  } finally {
    await fx.cleanup();
  }
});

/**
 * The record half of the same claim, over both keyspaces — a consumer
 * iterating the map holds records, not refs, and that is the side with no
 * keyspace to assume.
 */
it("the package's public surface spells the prior-attempt map key for a record", async () => {
  const fx = await makeFixture();
  try {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    const phaseRef = priorAttemptRef({ name: COLLIDING_PHASE } as Phase);
    const entryRef = priorAttemptRef(
      { name: "build" } as Phase,
      collidingEntry,
    );
    // One stem, two records: a surface keyer reading the identity alone would
    // answer one key for both.
    expect(slugify(phaseRef.key)).toBe(slugify(entryRef.key));
    await store.write(phaseRef, buildCleanExit("parked: the phase", UNMOVED_SPAN()));
    await store.write(entryRef, buildCleanExit("parked: the entry", UNMOVED_SPAN()));

    const all = await store.readAll();
    // Vacuity pin: both keyspaces are populated before the agreement is
    // judged over them.
    expect([...all.values()].map((rec) => rec.key).sort()).toEqual([
      "entry",
      "phase",
    ]);

    for (const [key, record] of all) {
      expect(surfaceRecordAttemptKey(record), key).toBe(key);
    }
  } finally {
    await fx.cleanup();
  }
});


/**
 * The phase half of the same surface. `entryAttemptKey` answered for a caller
 * holding a queue entry and `recordAttemptKey` for one holding a record; a
 * chain asking whether a *singleton phase* has a standing record held neither,
 * and composed the join itself — the copy this keyer retires
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*).
 *
 * Driven through the real writer and the real reader (*A seam gate reads what
 * the real writer wrote*): the key under judgement is the one
 * `PriorAttemptStore.readAll` filed the record under. The phase name is one
 * `slugify` rewrites and one a queue tag slugs onto, so a keyer that answered
 * the stem, or that answered in the entry keyspace, cannot read green.
 */
it("phaseAttemptKey keys a singleton phase's record in the phase keyspace", async () => {
  const fx = await makeFixture();
  try {
    const flumeDir = join(fx.repo, ".flume");
    const store = new PriorAttemptStore(flumeDir, fx.repo, silent);

    const phase = { name: COLLIDING_PHASE } as Phase;
    const phaseRef = priorAttemptRef(phase);
    const entryRef = priorAttemptRef({ name: "build" } as Phase, collidingEntry);
    // One stem, two records: the phase name is not already its own slug, and
    // the entry beside it slugs onto the same one.
    expect(slugify(phaseRef.key)).not.toBe(phaseRef.key);
    expect(slugify(phaseRef.key)).toBe(slugify(entryRef.key));
    await store.write(phaseRef, buildCleanExit("parked: the phase", UNMOVED_SPAN()));
    await store.write(entryRef, buildCleanExit("parked: the entry", UNMOVED_SPAN()));

    const all = await store.readAll();
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): both keyspaces are populated, so the lookup below is a
    // choice between two records rather than a hit on the only one there is.
    expect([...all.values()].map((rec) => rec.key).sort()).toEqual([
      "entry",
      "phase",
    ]);

    const key = surfacePhaseAttemptKey(phase);
    expect(all.get(key)).toMatchObject({
      key: "phase",
      keyedAs: COLLIDING_PHASE,
      finalMessage: "parked: the phase",
    });
    // The two keyers answer apart where their identities collide — the whole
    // reason the keyspace is half the key.
    expect(key).not.toBe(surfaceEntryAttemptKey(collidingEntry));
    // And the phase half agrees with what the record itself answers.
    expect(surfaceRecordAttemptKey(all.get(key)!)).toBe(key);
  } finally {
    await fx.cleanup();
  }
});

/**
 * The keyers' adoption, read off the pages that teach the interface
 * (`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*,
 * the `docs/` carve-out): a page that shows a chain author composing
 * `<keyspace>:<identity>` by hand is teaching a second spelling of a join the
 * engine owns, which is the defect the three keyers exist to close. Stating
 * the key's *shape* is not composing it — `entry:<tag slug>` in prose is the
 * fact a reader needs to recognize a key on a verdict, and stays green.
 *
 * `docs/surveys/` is out of domain and declared so here: those pages quote
 * foreign trees verbatim at a read date, so a consumer's hand-composed key is
 * the finding being reported rather than guidance this repo gives.
 *
 * The detector reads its own block before it reads the pages: a scan whose
 * pattern has stopped matching anything is a green verdict over nothing.
 */
it("no docs page composes a prior-attempt map key by hand", () => {
  const docsRoot = fileURLToPath(new URL("../docs", import.meta.url));
  /**
   * Every keyspace the engine's union admits, as the strings a page could
   * have written — exhaustive by type, so a keyspace the union gains is a
   * compile error here rather than a half this scan silently stops reading.
   */
  const KEYSPACE_NAMES = Object.keys({
    entry: true,
    phase: true,
  } satisfies Record<PriorAttemptKeyspace, true>);

  /**
   * A composition is the key being *built* in example code — a template
   * literal opening on the keyspace, or a quoted keyspace concatenated onto
   * an identity. Both keyspaces come off the engine's own set, so a keyspace
   * the union gains is scanned for without this case being edited.
   */
  const composes = (text: string): string[] =>
    text.split("\n").filter((line) =>
      KEYSPACE_NAMES.some((ks) =>
        new RegExp("[`\"']" + ks + ":(?:\\$\\{|[`\"']\\s*\\+)").test(line),
      ),
    );

  // Detector control: the two spellings this case exists to refuse are seen,
  // and the descriptive form it must not refuse is not.
  expect(composes("ctx.priorAttempts.get(`entry:${api.slugify(entry.tag)}`);")).toHaveLength(1);
  expect(composes('const k = "phase:" + phase.name;')).toHaveLength(1);
  expect(composes("keyed by `entry:<tag slug>` for a fanout record")).toEqual([]);

  const pages = [
    ...readdirSync(docsRoot, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".md"))
      .map((e) => ["docs/" + e.name, join(docsRoot, e.name)] as const),
    ["README.md", fileURLToPath(new URL("../README.md", import.meta.url))] as const,
  ];
  // Vacuity pin: the pages were found, and the ones that actually walk the map
  // are among them — a docs tree renamed out from under this scan would
  // otherwise read green over nothing.
  expect(pages.length).toBeGreaterThan(5);
  const subjects = pages.filter(([, abs]) =>
    readFileSync(abs, "utf8").includes("priorAttempts"),
  );
  expect(subjects.length).toBeGreaterThan(0);

  const offenders = pages.flatMap(([rel, abs]) =>
    composes(readFileSync(abs, "utf8")).map((line) => `${rel}: ${line.trim()}`),
  );
  expect(offenders).toEqual([]);

  // The pages that walk the map name the keyers instead, so the scan above is
  // judged over pages that had the chance to compose and declined.
  expect(
    subjects
      .filter(([, abs]) => {
        const text = readFileSync(abs, "utf8");
        return (
          text.includes("entryAttemptKey") ||
          text.includes("phaseAttemptKey") ||
          text.includes("recordAttemptKey")
        );
      })
      .map(([rel]) => rel)
      .sort(),
  ).toEqual(["docs/CHAIN-AUTHORING.md", "docs/MIGRATING-0.16.md"]);
});

/**
 * The elision marker every bound in `src/bounds.ts` leaves behind, read as a
 * *position* rather than as text: `bound` puts it after the head it kept,
 * `tailBound` before the tail, `headTailBound` between the two. So where in
 * the writer's output it sits is which end that writer keeps, and the chars
 * either side of it are the bound it kept them to — both read off what the
 * real writer emitted over an over-long input, never off the module's own
 * constants (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 */
const ELISION = /\n?…?\[truncated (\d+) chars\]…?\n?/;

/** Which end of an over-long input a bound leaves standing. */
type KeptEnd = "the head" | "the tail" | "both ends";

/** What the authoring page's bullet must state about one bounded field. */
interface BoundClaim {
  /** The record mode whose bullet owns the field. */
  readonly mode: string;
  readonly field: string;
  /** The bound with its unit, in the page's spelling. */
  readonly amount: string;
  readonly keeps: KeptEnd;
}

/**
 * What a bounded string says about its own bound, or `undefined` for a field
 * the writer handed back whole — the discovery half of the claim set below, so
 * a field the writers start bounding joins it without this case being edited.
 */
function elisionOf(
  text: string,
): { chars: number; keeps: KeptEnd; dropped: number } | undefined {
  const marker = ELISION.exec(text);
  if (marker === null) return undefined;
  const head = marker.index;
  const tail = text.length - (marker.index + marker[0].length);
  return {
    chars: head + tail,
    keeps: head === 0 ? "the tail" : tail === 0 ? "the head" : "both ends",
    dropped: Number(marker[1]),
  };
}

/**
 * How a bullet states a bound. The unit is closed to the two the writers
 * actually use — chars digested as KiB, and list entries — so a bullet that
 * invented a third spelling reds as an unstated bound rather than passing on a
 * loose match.
 */
const STATED_BOUND =
  /`(\w+)`, bounded to (\d+(?: KiB| entries)) keeping (the head|the tail|both ends)/g;

describe("priorAttempts — the authoring page states each bounded field's bound (EVERY-BOUNDED-PRIOR-ATTEMPT-FIELDS-BULLET-STATES-ITS-BOUND)", () => {
  let fx: Fixture;

  beforeEach(async () => {
    fx = await makeFixture();
  });
  afterEach(async () => {
    await fx.cleanup();
  });

  /**
   * A capture longer than the widest bound any record carries, with
   * distinguishable ends so "which end survived" is read off the output rather
   * than assumed.
   */
  const OVER_LONG = `HEAD-OF-THE-CAPTURE${"x".repeat(16 * 1024)}TAIL-OF-THE-CAPTURE`;

  /**
   * A commit wide enough that its own `git show --stat` overruns the diffstat
   * bound, and a path list long enough to overrun the footprint bound — one
   * span drives both, so the digest and the listing are read off the same real
   * commit rather than off a hand-authored stat.
   */
  const WIDE_PATHS = Array.from(
    { length: 260 },
    (_, i) => `wide-${String(i).padStart(3, "0")}.ts`,
  );

  it("docs/CHAIN-AUTHORING.md's prior-attempt bullets state the bound on every captured text the engine truncates", async () => {
    const span = await commitPathsNamed(fx.repo, WIDE_PATHS);
    const touched = WIDE_PATHS.map((name) => `snap/${name}`);

    // Every writer, driven by the real builder over the over-long input —
    // `tip-moved` included, which bounds nothing, so the reverse direction
    // below is judged over a mode that had the chance to state a bound and
    // must not.
    const notShipped = buildNotShipped(span.head, touched, OVER_LONG);
    const drafts: readonly PriorAttemptDraft[] = [
      await buildGateRevert(
        "afterCommit",
        { gate: "vitest", message: "3 failed", details: OVER_LONG },
        fx.repo,
        span,
      ),
      buildCleanExit(OVER_LONG, UNMOVED_SPAN(span.head)),
      buildPlatformPreempt(OVER_LONG),
      buildRenderRefused(OVER_LONG),
      buildTipMoved(span.base, span.head),
      notShipped,
    ];

    const claims: BoundClaim[] = [];
    for (const draft of drafts) {
      for (const [field, value] of Object.entries(
        draft as Record<string, unknown>,
      )) {
        if (field === "mode" || typeof value !== "string") continue;
        const elided = elisionOf(value);
        if (elided === undefined) continue;
        // Non-vacuity per field: this writer really cut what it was handed,
        // and the bound it kept is a whole KiB the page can state as one.
        expect(
          elided.dropped,
          `\`${field}\` marks an elision of nothing`,
        ).toBeGreaterThan(0);
        expect(
          elided.chars % 1024,
          `\`${field}\`'s bound is ${elided.chars} chars, which no KiB spells`,
        ).toBe(0);
        claims.push({
          mode: draft.mode,
          field,
          amount: `${elided.chars / 1024} KiB`,
          keeps: elided.keeps,
        });
      }
    }

    // The one bounded field that is a list rather than a capture: its marker
    // is the count beside it, and which end it kept is read off the input the
    // same way — by comparing the entries that survived against it.
    const kept = notShipped.touchedPaths;
    expect(
      notShipped.omittedPaths ?? 0,
      "the path list elided nothing",
    ).toBeGreaterThan(0);
    const fromHead = kept.every((path, i) => path === touched[i]);
    const fromTail = kept.every(
      (path, i) => path === touched[touched.length - kept.length + i],
    );
    expect(
      fromHead || fromTail,
      "the bounded path list is neither end of what the writer was handed",
    ).toBe(true);
    claims.push({
      mode: notShipped.mode,
      field: "touchedPaths",
      amount: `${kept.length} entries`,
      keeps: fromHead ? "the head" : "the tail",
    });

    // Vacuity on the judged set: all three ends `src/bounds.ts` offers are
    // represented, so a derivation that collapsed every field to one end —
    // and a page that never says which end a field keeps — reds here.
    expect([...new Set(claims.map((claim) => claim.keeps))].sort()).toEqual([
      "both ends",
      "the head",
      "the tail",
    ]);

    // The fields a variant carries only on one arm are what a narrow fixture
    // drops first, so they are named rather than counted.
    const fields = claims.map((claim) => claim.field);
    for (const armed of ["details", "threw", "touchedPaths"]) {
      expect(fields, `no draft rosters the bounded \`${armed}\``).toContain(
        armed,
      );
    }

    const page = await readFile(
      new URL("../docs/CHAIN-AUTHORING.md", import.meta.url),
      "utf8",
    );
    const section = sectionOf(page, "### The `<prior-attempt>` block");

    for (const claim of claims) {
      // `bulletOf` cuts at the blank line closing this walk as well as at
      // the next lead, which is what bounds the last bullet of a list this
      // section does not end with — and throws on a lead the page renamed,
      // so the cut is its own anchor.
      const bullet = bulletOf(section, `- \`${claim.mode}\` — `);
      expect(
        bullet,
        `the ${claim.mode} bullet does not state \`${claim.field}\`'s bound`,
      ).toContain(
        `\`${claim.field}\`, bounded to ${claim.amount} keeping ${claim.keeps}`,
      );
      // A bounded string that reads as a whole one is the false signal the
      // bound must not introduce (`src/bounds.ts`), and a bullet calling the
      // field full is that signal in prose.
      expect(
        bullet,
        `the ${claim.mode} bullet still calls \`${claim.field}\` full`,
      ).not.toContain(`full \`${claim.field}\``);
    }

    // Both directions on one equality, per bullet so a claim cannot be
    // satisfied by a neighbour's: a field the writers start bounding and the
    // page never grew reds here, and so does a bound the page states that no
    // writer emits — a stale KiB after a constant moves included.
    const onPage = bulletsOf(section).flatMap((bullet) =>
      [...bullet.matchAll(STATED_BOUND)].map(
        (m) => `${m[1]}|${m[2]}|${m[3]}`,
      ),
    );
    expect(onPage.sort()).toEqual(
      claims
        .map((claim) => `${claim.field}|${claim.amount}|${claim.keeps}`)
        .sort(),
    );
  });
});
