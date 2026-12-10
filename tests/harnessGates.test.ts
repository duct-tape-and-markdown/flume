/**
 * The harness package's gate set (`spec/harness.md`, *The gates the
 * discipline needs*): what each of them refuses, that they all sit ahead of
 * whatever a consumer declared, and that the page a consumer adopts from
 * names every one of them.
 *
 * Every case runs over a **real git repository** and gates a **real commit**:
 * the span each gate reads is `git diff` over the two shas git just handed
 * back, the record bytes are read at the commit through the engine's own
 * at-ref reader, and the clean-tree verdict is `git status` on the tree the
 * commit left behind. A hand-built span would re-author, by the tester's
 * hand, exactly the seam these gates exist to hold — what git calls touched,
 * and what "absent at the commit" means (`.claude/rules/engineering.md`, *A
 * seam gate reads what the real writer wrote*).
 *
 * The declaration is parsed through the package's own schema rather than cast
 * into shape, so no case can wire a gate to a fence a consumer could not have
 * written. Record paths are composed from `layout.ts` — nothing here spells
 * `plan/notes` — so a layout rename moves these cases with it.
 */

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  RECORD_MAX_BYTES,
  continuingNotePath,
  entryExtension,
  harnessChain,
  harnessGates,
  noteGlobs,
  notePath,
  notePaths,
  parkedNotePath,
  parseDeclaration,
  planStatePath,
  recordDirs,
  sharedPromptArgs,
  writePlanState,
  type Declaration,
  type PlanStateWriteOf,
  type GateEngine,
} from "../harness/index.ts";
import { pendingGate } from "../src/builtinGates.ts";
import { loadModuleDefault } from "../src/chainLoad.ts";
import { buildFlumeApi } from "../src/flumeApi.ts";
import type { Gate, GateContext, GateResult } from "../src/Gate.ts";
import type { Chain } from "../src/Phase.ts";
import {
  checkoutAddress,
  isAncestor,
  readFileAtRef,
  statusRecords,
} from "../src/git.ts";
import { entryClaimPath, entryClaimSlug } from "../src/entryClaims.ts";
import { renderPidClaim } from "../src/pidClaim.ts";
import { readGatedQueue, readQueueAtRef } from "../src/pendingLedger.ts";
import {
  DEFAULT_MAX_ENTRY_DEPTH,
  entryFileName,
  parsePendingQueue,
} from "../src/PendingSchema.ts";
import { computeStateRootRel, matchesAny } from "../src/paths.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import {
  BUILD_PHASE,
  INBOX_PHASE,
  PLAN_SLICES,
  RAILS,
  type PlanSlice,
} from "../harness/declaration.ts";
import { GOAL_RANK_FIELD } from "../harness/entryExtension.ts";
import { DECLARATION_REL } from "../harness/layout.ts";
import { JUDGED_SLICES } from "../harness/planState.ts";
import { putDownPredicate } from "../harness/putDown.ts";
import type { RunnerFactory } from "../harness/runner.ts";
import { sectionOf } from "./helpers/docSections.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { REPO_ROOT, expectNoFindings } from "./helpers/repoProgram.ts";
import { stubRunner } from "./helpers/stubRunner.ts";
import { SPAWN_BUDGET_MS, gitOutSync } from "./helpers/subprocess.ts";

// This file's cases drive real git repositories, and a git spawn is a spawn
// like any other: the lane's one budget, for its cases and its hooks alike,
// declared once for the file rather than inherited from the runner
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/**
 * The engine, as a chain hands it in: the real builtin, the real at-ref and
 * gated-queue reads and the real status decode, never a stand-in. A stubbed
 * reader would decide for itself what "absent from the commit" means, which
 * is half of what the records gate is — and, for the queue, which offset the
 * gated commit's listing comes out of; a stubbed decode would re-author, by
 * the tester's hand, the porcelain vocabulary the clean-tree gate exists to
 * read (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 */
const engine: GateEngine = {
  pendingGate,
  readGatedQueue,
  parsePendingQueue,
  git: { readFileAtRef, isAncestor, statusRecords },
  loadModuleDefault,
};

/** The state root every case addresses, repo-relative. */
const STATE_ROOT = ".flume";

/**
 * A nested state root, as a job namespace produces one — the segments under
 * the repo that the case writes its records at.
 *
 * The offset the gate reads is not spelled beside them: `ctxFor` runs the
 * engine's own `computeStateRootRel` over the same two roots a dispatcher
 * would, so the gate is driven by what the real reporter reports rather than
 * by the tester's hand (`.claude/rules/engineering.md`, *A seam gate reads
 * what the real writer wrote*). That reporter folds to git's alphabet, which
 * is what every record path this gate matches is in.
 */
const NESTED = { segments: ["jobs", "alpha", ".flume"] };

/**
 * The runner as it is declared: a factory over the engine's API. No case in
 * this file runs a test, so the shared stand-in is what it returns.
 */
const runnerFactory: RunnerFactory = () => stubRunner;

/** Build's fence, and so the queue's target fence. `docs/**` is outside it. */
const BUILD_FENCE = ["src/**", "tests/**", ...noteGlobs(STATE_ROOT)];

/**
 * A declaration a consumer could have written, through the package's own
 * schema — the gates are wired from this and from nothing beside it.
 */
const DECLARED = {
  specLocus: ["spec/**"],
  fence: { build: BUILD_FENCE, "plan-derive": [`${STATE_ROOT}/plan/**`] },
  runner: runnerFactory,
  slices: { enabled: ["plan-derive"] },
};

const declaration: Declaration = parseDeclaration(DECLARED);

/** One CI lane, as a consumer with a second host declares one. */
const CI_LANE = { name: "windows", workflow: "ci.yml", job: "windows" };

/**
 * The same declaration carrying that lane — composed from the literal above
 * rather than beside it, so a case that varies the lanes varies nothing else.
 */
const withCiLane: Declaration = parseDeclaration({ ...DECLARED, ci: [CI_LANE] });

/** The phase the set is built for — build's name and fence, as declared. */
const phase = { name: BUILD_PHASE, writablePaths: [...BUILD_FENCE] };

const git = (repo: string, args: string[]): string =>
  gitOutSync(repo, args).trim();

/** The span the dispatcher would hand a gate, as git itself reports it. */
interface Span {
  readonly baseSha: string;
  readonly commitSha: string;
  readonly touchedPaths: string[];
}

let repo: string;

/**
 * A directory outside the repository, holding the state root a case points
 * `FLUME_DIR` at — its own temp root, so the two spellings cannot be nested
 * one inside the other and the engine's offset really comes back absent.
 *
 * A relocated root's queue is read off the **disk** rather than out of a
 * commit (`readGatedQueue`, `src/pendingLedger.ts`), so a case about that leg
 * needs a real listing there; the two cases below are the only ones that do.
 */
let elsewhere: string;

/** The state root under {@link elsewhere} — `.flume`, as a relocation spells it. */
const outsideRoot = (): string => join(elsewhere, ".flume");

const write = async (rel: string, text: string): Promise<void> => {
  const abs = join(repo, rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, text);
};

/** Stage everything and commit, reporting the span the commit spans. */
function commitAll(message: string): Span {
  const baseSha = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", message]);
  const commitSha = git(repo, ["rev-parse", "HEAD"]);
  return {
    baseSha,
    commitSha,
    touchedPaths: git(repo, ["diff", "--name-only", `${baseSha}..${commitSha}`])
      .split("\n")
      .filter(Boolean),
  };
}

/**
 * One queued entry: the engine core plus every package extension field.
 *
 * Typed as the engine's own {@link PendingEntry} rather than a bag cast into
 * one, so a core-field change is a tsc error here and at every case built
 * from it. The package's extension fields ride the type's open half, which is
 * where a chain's declared fields live.
 */
const queueEntry = (
  tag: string,
  over: {
    per?: { path: string; section: string };
    edit?: string;
    kind?: PendingEntry["kind"];
    parent?: string;
    rank?: number;
    blockedBy?: readonly string[];
  } = {},
): PendingEntry => ({
  tag,
  gate:
    over.blockedBy === undefined
      ? { kind: "open" }
      : { kind: "blockedBy", tags: [...over.blockedBy] },
  dependsOnForks: [],
  kind: over.kind ?? "work",
  ...(over.parent === undefined ? {} : { parent: over.parent }),
  ...(over.rank === undefined ? {} : { [GOAL_RANK_FIELD]: over.rank }),
  files: {
    new: [],
    edit: [{ path: over.edit ?? "src/widget.ts", description: "the work" }],
    retire: [],
  },
  summary: "one line of what",
  per: over.per ?? {
    path: "spec/harness.md",
    section: "The gates the discipline needs",
  },
  home: "the package",
  acceptance: "what turns green",
  tests: [],
  pins: [],
});

/**
 * The queue as a commit holds it: one `<tag>.json` per entry directly under
 * the directory, plus the `.gitkeep` adoption seeds (`harness/init.ts`) —
 * git holds no empty directory, so a drained queue needs a file of its own to
 * stay *present* and empty rather than missing.
 *
 * Every prior entry file is removed first: the listing is the queue
 * (`spec/pending.md`, *The ledger is a directory — one entry per file*), so a
 * fixture that sets the queue sets the directory.
 */
const writeQueue = async (entries: readonly unknown[]): Promise<void> => {
  const dir = join(repo, STATE_ROOT, "plan", "pending");
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) {
    if (name.endsWith(".json")) await rm(join(dir, name), { force: true });
  }
  await write(`${STATE_ROOT}/plan/pending/.gitkeep`, "");
  for (const entry of entries) {
    const tag = (entry as { tag?: unknown }).tag;
    await write(
      `${STATE_ROOT}/plan/pending/${entryFileName(typeof tag === "string" ? tag : "SOME-TAG")}`,
      `${JSON.stringify(entry, null, 2)}\n`,
    );
  }
};

/**
 * The same queue, written under the relocated state root instead — on disk
 * and committed nowhere, which is the whole of what a root outside the
 * repository means: no commit's tree can address it, so the only listing
 * either end of the span has is this one.
 */
const writeQueueOutside = async (
  entries: readonly PendingEntry[],
): Promise<void> => {
  const dir = join(outsideRoot(), "plan", "pending");
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) {
    if (name.endsWith(".json")) await rm(join(dir, name), { force: true });
  }
  for (const entry of entries) {
    await writeFile(
      join(dir, entryFileName(entry.tag)),
      `${JSON.stringify(entry, null, 2)}\n`,
    );
  }
};

/**
 * One entry file's bytes **verbatim**, under the name the tag gives it — a
 * committed conflict marker, a truncated object, a hand edit left half
 * finished. The one fixture `writeQueue` cannot stand in for: it renders
 * every entry through `JSON.stringify`, so no queue it writes can carry the
 * file a gate's own parse is what fails on.
 */
const writeRawEntry = (tag: string, raw: string): Promise<void> =>
  write(`${STATE_ROOT}/plan/pending/${entryFileName(tag)}`, raw);

/** Stage and commit whatever a case left on the tree, un-gated, as the span's base. */
const commitBase = (message: string): string => {
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", message]);
  return git(repo, ["rev-parse", "HEAD"]);
};

/**
 * The context a dispatcher builds for a gate on this repo — `.flume` at the
 * repo root by default, or the root a case names: `segments` under the repo
 * for a nested root, `at` for one that genuinely sits elsewhere on disk. The
 * offset is the engine's own, computed from the same two roots a dispatcher
 * computes it from, never a spelling of the tester's.
 */
function ctxFor(
  span: Span,
  over: {
    phaseName: string;
    entry?: PendingEntry;
    steps?: readonly PendingEntry[];
    stateRoot?: { segments: string[] } | { at: string };
  },
): GateContext {
  const flumeDir =
    over.stateRoot === undefined
      ? join(repo, STATE_ROOT)
      : "at" in over.stateRoot
        ? over.stateRoot.at
        : join(repo, ...over.stateRoot.segments);
  return {
    cwd: repo,
    repoRoot: repo,
    checkoutRoot: repo,
    flumeDir,
    stateRootRel: computeStateRootRel(repo, flumeDir),
    pendingDir: join(flumeDir, "plan", "pending"),
    configDir: flumeDir,
    phaseName: over.phaseName,
    commitSha: span.commitSha,
    baseSha: span.baseSha,
    touchedPaths: span.touchedPaths,
    // The entry and its steps as one value, which is the only way a span
    // states a session (`GateContext.assignment`, `src/Gate.ts`): a case that
    // names no steps is an entry no producer decomposed, exactly as the
    // dispatcher would state it.
    ...(over.entry
      ? { assignment: { entry: over.entry, steps: over.steps ?? [] } }
      : {}),
    log: () => {},
  };
}

/** An entry as the wave selected it — only its tag is read by these gates. */
const assigned = (tag: string): PendingEntry => queueEntry(tag);

/**
 * The package's own put-down predicate over this repo's state root — the real
 * one the chain factory hands its gates, never a stand-in. What counts as a
 * park, a continuation or a finished entry is exactly the seam the records
 * gate is wired to here (`.claude/rules/engineering.md`, *A seam gate reads
 * what the real writer wrote*).
 */
const putDown = putDownPredicate(STATE_ROOT);

/**
 * The package's set for this phase, plus whatever the case declares — under
 * the shared declaration unless a case hands its own, which is how a gate
 * composed from a declared value is driven over two declarations.
 */
const gates = (
  declared: readonly Gate[] = [],
  decl: Declaration = declaration,
): Gate[] => harnessGates({ phase, declaration: decl, engine, putDown, declared });

/**
 * The package's set for one plan slice — the phase a filed entry's band is a
 * fact about. Built from the real factory for the named slice, so the gate a
 * case runs is the gate that slice's own ticks run.
 */
const sliceGates = (name: PlanSlice): Gate[] =>
  harnessGates({
    phase: { name, writablePaths: [...BUILD_FENCE] },
    declaration,
    engine,
    putDown,
  });

/** The gate this set names `name` — by name, never by index. */
function named(
  name: string,
  declared: readonly Gate[] = [],
  decl: Declaration = declaration,
): Gate {
  const gate = gates(declared, decl).find((g) => g.name === name);
  if (!gate) throw new Error(`the package's set has no gate named "${name}"`);
  return gate;
}

/**
 * The gate one plan slice's set names `name` — the producer's own set, which
 * is where every member wired to the queue's producers has to be read from.
 *
 * {@link named} reads build's, so a producer-only gate is absent there; the
 * throw is what keeps that absence from reading as a case that silently
 * stopped driving its subject.
 */
function sliceNamed(slice: PlanSlice, name: string): Gate {
  const gate = sliceGates(slice).find((g) => g.name === name);
  if (!gate) throw new Error(`${slice}'s set has no gate named "${name}"`);
  return gate;
}

const records = (
  span: Span,
  over: Parameters<typeof ctxFor>[1],
): Promise<GateResult> => named("records").run(ctxFor(span, over));

beforeEach(async () => {
  repo = await mkTempDir("flume-harness-gates-");
  elsewhere = await mkTempDir("flume-harness-gates-elsewhere-");
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "t@example.com"]);
  git(repo, ["config", "user.name", "t"]);
  git(repo, ["config", "commit.gpgsign", "false"]);

  await write(
    "spec/harness.md",
    [
      "# The harness package",
      "",
      "## The gates the discipline needs",
      "",
      "The `per` gate, the records gate, the clean-tree gate, the pending gate.",
      "",
      "## Records as one file each",
      "",
      "One file per record.",
      "",
    ].join("\n"),
  );
  await write("src/widget.ts", `export const widget = "base";\n`);
  // The declarations here name no `setup`, which reduces to the engine's
  // lockfile-aware installer at every provisioned tree's root — and a chain
  // load over a tree that installer cannot read is refused (`installPlan`,
  // `src/setupWorktree.ts`). Nothing installs it: no case here provisions a
  // worktree.
  await write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  await writeQueue([]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "base"]);
});

afterEach(async () => {
  if (repo) await rm(repo, { recursive: true, force: true });
  if (elsewhere) await rm(elsewhere, { recursive: true, force: true });
});

it("a plan commit whose queue carries a stranded per cite is refused", async () => {
  const gate = sliceNamed("plan-derive", "per cites resolve");

  // The resolving queue first: without it the refusal below could be a gate
  // that never returns anything else.
  await writeQueue([queueEntry("RESOLVES")]);
  const resolving = await gate.run(
    ctxFor(commitAll("plan: a cite that resolves"), { phaseName: "plan-derive" }),
  );
  expect(resolving).toMatchObject({ ok: true });
  expect(resolving.message).toContain("1 per cite(s) resolve");
  // Judged, not skipped: the queue carried a cite to rule on.
  expect(resolving.skipped).toBeUndefined();

  await writeQueue([
    queueEntry("GONE-CITE", {
      per: { path: "spec/absent.md", section: "The gates the discipline needs" },
    }),
  ]);
  const refused = await gate.run(
    ctxFor(commitAll("plan: a cite the commit does not carry"), {
      phaseName: "plan-derive",
    }),
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("GONE-CITE");
  expect(refused.details).toContain("spec/absent.md is not in the commit");
});

it("a sweep entry citing a declared posture page outside specLocus resolves, and a page in neither is refused", async () => {
  // A consumer keeping posture in the harness: `specLocus` covers the spec
  // alone, and the posture page sits beside it under the sweep's declaration.
  const sweeping = parseDeclaration({
    ...DECLARED,
    fence: { ...DECLARED.fence, "plan-sweep": [`${STATE_ROOT}/plan/**`] },
    slices: {
      enabled: ["plan-derive", "plan-sweep"],
      sweep: { domain: ["src/**"], posturePages: ["rules/posture.md"] },
    },
  });
  const gate = harnessGates({
    phase: { name: "plan-sweep", writablePaths: [...BUILD_FENCE] },
    declaration: sweeping,
    engine,
    putDown,
  }).find((g) => g.name === "per cites resolve");
  if (!gate) throw new Error("plan-sweep's set has no gate named \"per cites resolve\"");

  await write("rules/posture.md", "# Posture\n\n## A module is one job\n\nOne job.\n");
  await write("rules/other.md", "# Other\n\n## A module is one job\n\nOne job.\n");
  await writeQueue([
    queueEntry("POSTURE-CITE", {
      per: { path: "rules/posture.md", section: "A module is one job" },
    }),
  ]);
  const admitted = await gate.run(
    ctxFor(commitAll("plan: a sweep finding per its posture page"), {
      phaseName: "plan-sweep",
    }),
  );
  expect(admitted).toMatchObject({ ok: true });
  expect(admitted.message).toContain("1 per cite(s) resolve");
  expect(admitted.skipped).toBeUndefined();

  // The same section in a page neither list declares is still out of bounds,
  // and the refusal names both lists the cite could have landed in.
  await writeQueue([
    queueEntry("UNDECLARED-CITE", {
      per: { path: "rules/other.md", section: "A module is one job" },
    }),
  ]);
  const refused = await gate.run(
    ctxFor(commitAll("plan: a cite into an undeclared page"), {
      phaseName: "plan-sweep",
    }),
  );
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("UNDECLARED-CITE");
  expect(refused.details).toContain(
    "rules/other.md is outside the declared spec locus (spec/**) or the declared posture pages (rules/posture.md)",
  );
});

it("a per cites green over an empty queue states the zero in verdict and no skipped", async () => {
  const gate = sliceNamed("plan-derive", "per cites resolve");

  // A queue with one entry first: the same gate, on the same repo, rules and
  // says so — so the zero below is the empty queue's verdict and not a gate
  // that never judges anything.
  await writeQueue([queueEntry("RESOLVES")]);
  const judged = await gate.run(
    ctxFor(commitAll("plan: a queue carrying one cite"), { phaseName: "plan-derive" }),
  );
  expect(judged).toMatchObject({ ok: true });
  expect(judged.skipped).toBeUndefined();
  // And no zero on it: the field below is the empty queue's statement, not
  // one every green this gate returns carries.
  expect(judged.verdict).toBeUndefined();
  expect(judged.message).toContain("1 per cite(s) resolve");

  await writeQueue([]);
  const span = commitAll("plan: drain the last entry");
  // The queue the gate is about to read, at the commit it reads it from:
  // present and parsing, carrying nothing. Absent would be the gate's
  // refusal arm, which is a different verdict entirely.
  const files = await readQueueAtRef(
    repo,
    span.commitSha,
    `${STATE_ROOT}/plan/pending`,
  );
  expect(files).toEqual([]);

  const zero = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));

  // Vacuous by design, and spelled: green, with the zero carried on the
  // field a reader keys on rather than read back out of the message. Not
  // `skipped` — this gate read the queue it was pointed at, so a skip would
  // claim no judge ran where one did.
  expect(zero.ok).toBe(true);
  expect(zero.verdict).toBe("judged-set-empty");
  expect(zero.skipped).toBeUndefined();
  expect(zero.message).toContain("cites nothing");
  expect(zero.message).not.toContain("per cite(s) resolve");
});

/**
 * And build is not held to it (`spec/harness.md`, *The gates the discipline
 * needs*): build's fence admits no entry file, so a cite stranded by an edit
 * to the page it names is a queue defect no build commit wrote and none can
 * repair. Refusing one would revert delivered work, and the next build tick
 * would meet the same wall.
 *
 * Driven over a real build commit through the real factory's whole
 * `afterCommit` set for build — the verdicts a build tick is handed, not one
 * gate's absence read off a roster (`.claude/rules/engineering.md`, *A seam
 * gate reads what the real writer wrote*).
 */
it("a build commit whose queue carries a stranded per cite is not refused", async () => {
  const entry = assigned("STRANDS-NO-CITE-OF-ITS-OWN");
  await writeQueue([
    queueEntry("A-STRANDED-CITE", {
      per: { path: "spec/absent.md", section: "The gates the discipline needs" },
    }),
  ]);
  // The delivery, and the note a build tick leaves beside it.
  await write("src/widget.ts", `export const widget = "delivered";\n`);
  await write(notePath(STATE_ROOT, entry.tag), "# what I saw\n\nIn `src/`.\n");
  const span = commitAll("build: deliver work beside a queue cite that strands");

  // Non-vacuity, and the whole of the split: the cite really does not resolve
  // at this commit, because the producer's own gate refuses this very span.
  const producer = await sliceNamed("plan-derive", "per cites resolve").run(
    ctxFor(span, { phaseName: "plan-derive" }),
  );
  expect(producer.ok).toBe(false);
  expect(producer.details).toContain("A-STRANDED-CITE");

  const set = gates().filter((g) => g.when === "afterCommit");
  // Vacuity pin: there are gates at that point to run at all.
  expect(set.length).toBeGreaterThan(0);
  // A throw counts against the claim exactly as a refusal does: the title
  // asserts the commit is *not refused*, and a gate that cannot run over it
  // has refused it in every way a build tick can tell.
  const refused = (
    await Promise.all(
      set.map(async (gate) => {
        try {
          const verdict = await gate.run(
            ctxFor(span, { phaseName: BUILD_PHASE, entry, steps: [] }),
          );
          return verdict.ok ? [] : [`${gate.name}: ${verdict.message}`];
        } catch (error) {
          return [`${gate.name} threw: ${(error as Error).message}`];
        }
      }),
    )
  ).flat();
  // The compared value is the refusing gates, named; the whole of each refusal
  // rides the message, which chai does not truncate
  // (`.claude/rules/platform-facts.md`, *chai truncates an inspected value in
  // an assertion message at 40 characters*).
  expect(
    refused.map((line) => line.split(":")[0]),
    refused.join("\n"),
  ).toEqual([]);
});

/**
 * **Nothing a producer files carries a rank** (`spec/harness.md`, *The
 * phases*): the queue has one ordering and no number an entry's filer chose
 * is part of it, so no rank is the package's to refuse at the commit that
 * filed it.
 *
 * Driven over a real plan commit through the real factory's whole
 * `afterCommit` set for a real slice — the verdicts that slice's own ticks are
 * handed, not the absence of one gate read off a roster
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
it("a plan slice's commit filing an entry from each of the three old bands' provenances passes its gates", async () => {
  // The three provenances the retired bands kept apart — the sweep's, a build
  // note's, and a downstream report's. The derive slice admitted exactly one
  // of them, so two of these three rows were a refusal before; and the rank
  // that separated them is no longer a field an entry may carry at all
  // (`spec/pending.md`, *The entry core*).
  const FILED = [
    "FILED-FROM-THE-SWEEPS-OLD-BAND",
    "FILED-FROM-A-BUILD-NOTES-OLD-BAND",
    "FILED-FROM-A-DOWNSTREAM-REPORTS-OLD-BAND",
  ];
  await writeQueue(FILED.map((tag) => queueEntry(tag)));
  const span = commitAll("plan: derive three entries from three sources");
  // Non-vacuity: git named every entry file, so the verdicts below are read
  // over a span that really filed each of them.
  expect(span.touchedPaths).toEqual(
    FILED.map((tag) => `${STATE_ROOT}/plan/pending/${entryFileName(tag)}`).sort(),
  );

  const set = sliceGates("plan-derive").filter((g) => g.when === "afterCommit");
  // Vacuity pin: there are gates at that point to run at all.
  expect(set.length).toBeGreaterThan(0);
  // A throw counts against the claim exactly as a refusal does: what the
  // title asserts is that the commit *passes*, and a gate that cannot run
  // over it has not passed it.
  const refused = (
    await Promise.all(
      set.map(async (gate) => {
        try {
          const verdict = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));
          return verdict.ok ? [] : [`${gate.name}: ${verdict.message}`];
        } catch (error) {
          return [`${gate.name} threw: ${(error as Error).message}`];
        }
      }),
    )
  ).flat();
  // The compared value is the refusing gates, named; the whole of each refusal
  // rides the message, which chai does not truncate
  // (`.claude/rules/platform-facts.md`, *chai truncates an inspected value in
  // an assertion message at 40 characters*).
  expect(
    refused.map((line) => line.split(":")[0]),
    refused.join("\n"),
  ).toEqual([]);
});

/**
 * And no member of the set reads a rank at all. Read off the real factory for
 * every declared slice rather than off build's set, which never carried the
 * row: the band was a fact about the slice that filed the entry, so the
 * producer's own set is where its absence has to hold.
 */
it("the gates a plan slice declares carry no filing-band row", () => {
  // Vacuity pin: there are slices to read.
  expect(PLAN_SLICES.length).toBeGreaterThan(0);

  for (const slice of PLAN_SLICES) {
    const names = sliceGates(slice).map((g) => g.name);
    // And that slice's set is populated: an empty set names no band either.
    expect({ slice, populated: names.length > 0 }).toEqual({
      slice,
      populated: true,
    });
    expect({ slice, band: names.filter((name) => name.includes("band")) })
      .toEqual({ slice, band: [] });
  }
});

/**
 * The goal rank's two rules (`spec/harness.md`, *The gates the discipline
 * needs*), each driven over a real plan commit through the real factory's
 * gate for the real slice: only a root `group` carries a rank, and only the
 * records drain adds or changes one.
 *
 * A **goal**, here and at the gate, is a `group` with no `parent`. Every
 * fixture composes one through `queueEntry`, so the forest fields these cases
 * turn on are the core's own rather than a bag shaped like an entry.
 */
const goalRankGateOf = (slice: PlanSlice): Gate => sliceNamed(slice, "goal rank");

/** A goal, as the inbox slice files one: a root `group` carrying its rank. */
const goal = (tag: string, rank: number): PendingEntry =>
  queueEntry(tag, { kind: "group", rank });

/**
 * One queue committed and left as the span's base, so the rank the next
 * commit moves is one the base really held. The commit itself is not gated —
 * what the cases below judge is the span off it.
 */
const baseQueue = async (entries: readonly PendingEntry[]): Promise<void> => {
  await writeQueue(entries);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "plan: the queue this span starts from"]);
};

it("a rank on an entry that is not a group is refused", async () => {
  const gate = goalRankGateOf(INBOX_PHASE);

  // The well-placed queue first: a goal with its rank beside a `work` entry
  // with none, so the refusal below is this gate ruling rather than a gate
  // that never returns anything else.
  await writeQueue([goal("A-GOAL", 1), queueEntry("THE-WORK")]);
  const placed = await gate.run(
    ctxFor(commitAll("plan: a goal and a work entry"), {
      phaseName: INBOX_PHASE,
    }),
  );
  expect(placed, placed.details ?? placed.message).toMatchObject({ ok: true });
  expect(placed.message).toContain("2 entries placed, 1 carrying a goal rank");

  // The same rank on the `work` entry. Judged under the drain's own gate, so
  // the provenance leg cannot be what refuses: this is placement alone.
  await writeQueue([goal("A-GOAL", 1), queueEntry("THE-WORK", { rank: 2 })]);
  const refused = await gate.run(
    ctxFor(commitAll("plan: rank a work entry"), { phaseName: INBOX_PHASE }),
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("THE-WORK");
  expect(refused.details).toContain("`work`");
  // And the goal beside it is not swept up in the refusal.
  expect(refused.details).not.toContain("A-GOAL");
});

it("a rank on a group that has a parent is refused", async () => {
  const gate = goalRankGateOf(INBOX_PHASE);

  // A group under a parent carrying no rank is the passing shape: only the
  // root of the forest is a goal, so a nested group is ranked by nothing.
  await writeQueue([
    goal("A-GOAL", 1),
    queueEntry("AN-EPIC", { kind: "group", parent: "A-GOAL" }),
  ]);
  const placed = await gate.run(
    ctxFor(commitAll("plan: a goal and a group beneath it"), {
      phaseName: INBOX_PHASE,
    }),
  );
  expect(placed, placed.details ?? placed.message).toMatchObject({ ok: true });
  expect(placed.message).toContain("2 entries placed, 1 carrying a goal rank");

  await writeQueue([
    goal("A-GOAL", 1),
    queueEntry("AN-EPIC", { kind: "group", parent: "A-GOAL", rank: 2 }),
  ]);
  const refused = await gate.run(
    ctxFor(commitAll("plan: rank a group under a parent"), {
      phaseName: INBOX_PHASE,
    }),
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("AN-EPIC");
  // Named by the parent that disqualifies it, so the refusal says which half
  // of "root group" the entry failed.
  expect(refused.details).toContain("under `A-GOAL`");
});

it("a commit that adds a root group with no rank is refused", async () => {
  const gate = goalRankGateOf(INBOX_PHASE);

  await writeQueue([queueEntry("THE-WORK"), goal("A-GOAL", 1)]);
  const placed = await gate.run(
    ctxFor(commitAll("plan: a goal carrying its rank"), {
      phaseName: INBOX_PHASE,
    }),
  );
  expect(placed, placed.details ?? placed.message).toMatchObject({ ok: true });

  // The same goal with the rank taken off it: a group at the root of the
  // forest and no place in the operator's order.
  await writeQueue([
    queueEntry("THE-WORK"),
    queueEntry("A-GOAL", { kind: "group" }),
  ]);
  const refused = await gate.run(
    ctxFor(commitAll("plan: a goal with no rank"), { phaseName: INBOX_PHASE }),
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("A-GOAL");
  expect(refused.details).toContain("carries none");
});

it("a rank a derive commit adds is refused naming the tag", async () => {
  const gate = goalRankGateOf("plan-derive");

  // The base holds work and no goal, so the span below really adds the rank
  // rather than carrying one that was already there.
  await baseQueue([queueEntry("THE-WORK")]);
  await writeQueue([queueEntry("THE-WORK"), goal("A-GOAL", 1)]);
  const span = commitAll("plan: derive files a goal and ranks it");
  // Non-vacuity on the span: git named the entry file the rank arrived in.
  expect(span.touchedPaths).toContain(
    `${STATE_ROOT}/plan/pending/${entryFileName("A-GOAL")}`,
  );

  const refused = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(refused.ok).toBe(false);
  expect(refused.message).toContain("plan-derive");
  expect(refused.message).toContain(INBOX_PHASE);
  expect(refused.details).toContain("A-GOAL");
  expect(refused.details).toContain("ranked `1` by this commit");
});

it("a rank a sweep commit changes is refused naming the tag", async () => {
  const gate = goalRankGateOf("plan-sweep");

  await baseQueue([goal("A-GOAL", 1), queueEntry("THE-WORK")]);
  await writeQueue([goal("A-GOAL", 4), queueEntry("THE-WORK")]);
  const span = commitAll("plan: sweep re-ranks the standing goal");
  expect(span.touchedPaths).toEqual([
    `${STATE_ROOT}/plan/pending/${entryFileName("A-GOAL")}`,
  ]);

  const refused = await gate.run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  expect(refused.message).toContain("plan-sweep");
  expect(refused.details).toContain("A-GOAL: `1` -> `4`");
});

it("a rank an inbox commit adds to a root group passes the gate", async () => {
  const gate = goalRankGateOf(INBOX_PHASE);

  await baseQueue([queueEntry("THE-WORK")]);
  await writeQueue([queueEntry("THE-WORK"), goal("A-GOAL", 3)]);
  const span = commitAll("plan: the drain files the operator's goal");

  const verdict = await gate.run(ctxFor(span, { phaseName: INBOX_PHASE }));

  expect(verdict, verdict.details ?? verdict.message).toMatchObject({
    ok: true,
  });
  // Non-vacuity: the green names the move it passed, so this is the drain's
  // rank admitted rather than a span that moved nothing.
  expect(verdict.message).toContain("A-GOAL: ranked `3` by this commit");
  expect(verdict.skipped).toBeUndefined();
});

it("a rank an inbox commit changes on a standing goal passes the gate", async () => {
  const gate = goalRankGateOf(INBOX_PHASE);

  await baseQueue([goal("A-GOAL", 3), goal("ANOTHER-GOAL", 5)]);
  await writeQueue([goal("A-GOAL", 7), goal("ANOTHER-GOAL", 5)]);
  const span = commitAll("plan: the operator re-ranks a standing goal");

  const verdict = await gate.run(ctxFor(span, { phaseName: INBOX_PHASE }));

  expect(verdict, verdict.details ?? verdict.message).toMatchObject({
    ok: true,
  });
  expect(verdict.message).toContain("A-GOAL: `3` -> `7`");
  // And the goal the commit left alone is not reported as moved.
  expect(verdict.message).not.toContain("ANOTHER-GOAL");
  expect(verdict.skipped).toBeUndefined();
});

it("a goal rank green over an empty queue states the zero in verdict and no skipped", async () => {
  const gate = goalRankGateOf(INBOX_PHASE);

  // A ranked goal through the same gate on the same repo first: both legs
  // rule and the green names the move, so the zero below is the drained
  // queue's verdict and not a gate that judges nothing.
  await baseQueue([queueEntry("THE-WORK")]);
  await writeQueue([queueEntry("THE-WORK"), goal("A-GOAL", 3)]);
  const judged = await gate.run(
    ctxFor(commitAll("plan: the drain files the operator's goal"), {
      phaseName: INBOX_PHASE,
    }),
  );
  expect(judged, judged.details ?? judged.message).toMatchObject({ ok: true });
  expect(judged.message).toContain("A-GOAL: ranked `3` by this commit");
  // And no zero on it: the field below is the empty queue's statement rather
  // than one every green this gate returns carries.
  expect(judged.verdict).toBeUndefined();

  await writeQueue([]);
  const span = commitAll("plan: the drain empties the queue");
  // The queue the gate is about to read, at the commit it reads it from:
  // present and parsing, carrying nothing. Absent would be the gate's
  // refusal arm, which is a different verdict entirely.
  const files = await readQueueAtRef(
    repo,
    span.commitSha,
    `${STATE_ROOT}/plan/pending`,
  );
  expect(files).toEqual([]);

  const zero = await gate.run(ctxFor(span, { phaseName: INBOX_PHASE }));

  // Vacuous by design, and spelled: green, with the zero on the field a
  // reader keys on. Not `skipped` — the gate read the queue and placed every
  // entry it held, which was none.
  expect(zero.ok).toBe(true);
  expect(zero.verdict).toBe("judged-set-empty");
  expect(zero.skipped).toBeUndefined();
  expect(zero.message).toContain("names no entry");
});

it("a goal-rank verdict under a relocated state root states that it ruled on placement alone", async () => {
  const gate = goalRankGateOf("plan-derive");

  // Judged whole against the repo's own root first — a derive commit that
  // adds a rank, which is exactly what the provenance leg refuses. Without
  // it the green below could be a gate that never rules at all.
  await baseQueue([queueEntry("THE-WORK")]);
  await writeQueue([queueEntry("THE-WORK"), goal("A-GOAL", 1)]);
  const span = commitAll("plan: derive files a goal and ranks it");
  const judged = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));
  expect(judged.ok).toBe(false);
  expect(judged.verdict).toBeUndefined();

  // The offset the engine reports for a state root outside the repo: absent,
  // because no path in a commit's tree can address it.
  const at = outsideRoot();
  expect(computeStateRootRel(repo, at)).toBeUndefined();

  // The queue that root really holds, on disk: a goal with its rank beside
  // the work, well placed.
  await writeQueueOutside([goal("A-GOAL", 1), queueEntry("THE-WORK")]);
  const placement = await gate.run(
    ctxFor(span, { phaseName: "plan-derive", stateRoot: { at } }),
  );

  expect(placement, placement.details ?? placement.message).toMatchObject({
    ok: true,
  });
  // The same span that was refused reads green, because provenance went
  // unjudged — and the verdict is where that is stated, rather than left to
  // the message's English for a reader to parse.
  expect(placement.verdict).toBe("placement-only");
  // Not `skipped`: the placement leg ran, and the green names what it placed.
  expect(placement.skipped).toBeUndefined();
  expect(placement.message).toContain("2 entries placed, 1 carrying a goal rank");

  // And placement is a ruling there rather than a count in a message: the
  // same root holding a rank on a `work` entry is refused.
  await writeQueueOutside([
    goal("A-GOAL", 1),
    queueEntry("THE-WORK", { rank: 2 }),
  ]);
  const refused = await gate.run(
    ctxFor(span, { phaseName: "plan-derive", stateRoot: { at } }),
  );
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("THE-WORK");
});

it("the goal-rank gate reports a base entry file it could not parse instead of throwing", async () => {
  const gate = goalRankGateOf("plan-derive");

  // A span over a base this gate can read, first: the provenance leg rules on
  // it, so the arm below is this base's verdict and not the only one the gate
  // ever reports.
  await baseQueue([goal("A-GOAL", 1), queueEntry("THE-WORK")]);
  await writeQueue([
    goal("A-GOAL", 1),
    queueEntry("THE-WORK"),
    queueEntry("MORE-WORK"),
  ]);
  const judged = await gate.run(
    ctxFor(commitAll("plan: derive files work beside the goal"), {
      phaseName: "plan-derive",
    }),
  );
  expect(judged, judged.details ?? judged.message).toMatchObject({ ok: true });
  expect(judged.message).toContain("this commit moves none");
  expect(judged.verdict).toBeUndefined();

  // A merge's conflict marker left in one entry file on trunk. The queue the
  // base holds parses nowhere, and no tick but the next producer's can move
  // it.
  await writeRawEntry("THE-WORK", '<<<<<<< HEAD\n{ "tag": "THE-WORK" }\n');
  const base = commitBase("plan: a base whose entry file does not parse");

  // The producer's next commit, whose own queue is well formed — the repair,
  // which is the commit the wall would have reverted.
  await writeQueue([goal("A-GOAL", 1), queueEntry("THE-WORK")]);
  const span = commitAll("plan: derive repairs the entry file the base mangled");
  expect(span.baseSha).toBe(base);

  const verdict = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(verdict, verdict.details ?? verdict.message).toMatchObject({ ok: true });
  // Non-vacuity: the commit's own queue was read and placed, which is the
  // half this verdict still earns.
  expect(verdict.message).toContain("2 entries placed, 1 carrying a goal rank");
  // And the unjudged half is stated, naming the base artifact and its sha.
  expect(verdict.verdict).toBe("base-unreadable");
  expect(verdict.message).toContain(entryFileName("THE-WORK"));
  expect(verdict.message).toContain(short(span.baseSha));
});

/**
 * Build files no entry, so there is no rank on its commit to place and none
 * it could have moved — the same reasoning the merged-tree pending gate's
 * wiring rests on (`harness/gates.ts`).
 */
it("a build phase's gate set carries no goal rank gate", () => {
  const producer = sliceGates(INBOX_PHASE).map((g) => g.name);
  // Vacuity pin: the row exists to be absent from build's set.
  expect(producer).toContain("goal rank");

  expect(gates().map((g) => g.name)).not.toContain("goal rank");
});

/**
 * A **new blocker resolves** (`spec/harness.md`, *The gates the discipline
 * needs*), driven over real plan commits through the real factory's gate for
 * the real slice: the `blockedBy` edges a producer's commit adds name entries
 * that commit's own queue carries, and an edge the base already held is never
 * judged again.
 *
 * Every queue here is one the engine's own schema admits — a dangling blocker
 * parses, which is exactly why only the commit that wrote it can be told
 * (`spec/pending.md`, *Pickability*).
 */
const newBlockerGateOf = (slice: PlanSlice): Gate =>
  sliceNamed(slice, "new blocker resolves");

/** An entry waiting on one tag, as a producer files a dependency. */
const waitsOn = (tag: string, blocker: string): PendingEntry =>
  queueEntry(tag, { blockedBy: [blocker] });

it("a producer's commit adding a blockedBy tag no queue entry carries is refused", async () => {
  const gate = newBlockerGateOf("plan-derive");

  // The base holds the two entries open, so the span below really adds the
  // edge rather than carrying one that was already standing.
  await baseQueue([queueEntry("THE-BLOCKER"), queueEntry("THE-WAITER")]);

  await writeQueue([
    queueEntry("THE-BLOCKER"),
    waitsOn("THE-WAITER", "NEVER-FILED"),
  ]);
  const span = commitAll("plan: derive files a wait on a tag it never filed");
  // Non-vacuity on the span: git named the entry file the edge arrived in.
  expect(span.touchedPaths).toEqual([
    `${STATE_ROOT}/plan/pending/${entryFileName("THE-WAITER")}`,
  ]);

  const refused = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(refused.ok).toBe(false);
  expect(refused.message).toContain("plan-derive");
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
});

it("the refusal names the entry that declared the edge and the tag it named", async () => {
  const gate = newBlockerGateOf(INBOX_PHASE);

  // A standing dangling edge beside the new one, so the refusal below has to
  // pick the edge this commit wrote out of two the queue carries.
  await baseQueue([
    waitsOn("STANDING-WAITER", "LONG-SHIPPED"),
    queueEntry("THE-BLOCKER"),
  ]);

  await writeQueue([
    waitsOn("STANDING-WAITER", "LONG-SHIPPED"),
    queueEntry("THE-BLOCKER"),
    waitsOn("THE-WAITER", "NEVER-FILED"),
  ]);
  const refused = await gate.run(
    ctxFor(commitAll("plan: the drain files a wait on a typo"), {
      phaseName: INBOX_PHASE,
    }),
  );

  expect(refused.ok).toBe(false);
  // The entry that declared the edge, and the tag it named.
  expect(refused.details).toContain("THE-WAITER");
  expect(refused.details).toContain("`NEVER-FILED`");
  // And the edge the base already held is not swept up in the refusal.
  expect(refused.details).not.toContain("STANDING-WAITER");
  expect(refused.details).not.toContain("LONG-SHIPPED");
});

it("a blockedBy edge already standing at the base is not judged again", async () => {
  const gate = newBlockerGateOf("plan-sweep");

  // The base carries the dangling edge: a blocker that shipped is absent by
  // design, which is the queue a restore or a relocation leaves behind.
  await baseQueue([waitsOn("THE-WAITER", "LONG-SHIPPED"), queueEntry("OTHER")]);
  // Non-vacuity on the premise: the edge really dangles at the base, so a
  // gate ruling on the standing set would refuse this very queue.
  expect(
    (await readQueueAtRef(
      repo,
      git(repo, ["rev-parse", "HEAD"]),
      `${STATE_ROOT}/plan/pending`,
    ))?.map((f) => f.file),
  ).not.toContain(entryFileName("LONG-SHIPPED"));

  // A commit that files unrelated work and leaves the edge exactly as it was.
  await writeQueue([
    waitsOn("THE-WAITER", "LONG-SHIPPED"),
    queueEntry("OTHER"),
    queueEntry("FRESH-WORK"),
  ]);
  const span = commitAll("plan: sweep files work beside a standing wait");
  expect(span.touchedPaths).toEqual([
    `${STATE_ROOT}/plan/pending/${entryFileName("FRESH-WORK")}`,
  ]);

  const verdict = await gate.run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(verdict, verdict.details ?? verdict.message).toMatchObject({
    ok: true,
  });
  // Non-vacuity on the verdict: the green names the edge it read and passed
  // over, rather than reporting a queue that stated none.
  expect(verdict.message).toContain("1 `blockedBy` edge");
  expect(verdict.message).toContain("this commit adds none");
  expect(verdict.skipped).toBeUndefined();
});

it("a fresh dangling edge is refused though a standing entry waits on the same absent tag", async () => {
  const gate = newBlockerGateOf("plan-sweep");

  // The base already waits on the shipped tag, so the exemption is live on
  // this very blocker before the span writes anything.
  await baseQueue([
    waitsOn("STANDING-WAITER", "LONG-SHIPPED"),
    queueEntry("OTHER"),
  ]);
  // Non-vacuity on the premise: the blocker is absent at the base, so the
  // standing edge is the exempted one and not an edge that resolves.
  expect(
    (await readQueueAtRef(
      repo,
      git(repo, ["rev-parse", "HEAD"]),
      `${STATE_ROOT}/plan/pending`,
    ))?.map((f) => f.file),
  ).not.toContain(entryFileName("LONG-SHIPPED"));

  // A second entry naming the same absent tag — the typo that arrives behind
  // a sibling's standing wait.
  await writeQueue([
    waitsOn("STANDING-WAITER", "LONG-SHIPPED"),
    queueEntry("OTHER"),
    waitsOn("FRESH-WAITER", "LONG-SHIPPED"),
  ]);
  const span = commitAll("plan: sweep files a second wait on the shipped tag");
  // Non-vacuity on the span: git named the one entry file the edge arrived
  // in, so the standing edge's file is untouched.
  expect(span.touchedPaths).toEqual([
    `${STATE_ROOT}/plan/pending/${entryFileName("FRESH-WAITER")}`,
  ]);

  const refused = await gate.run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  // The exemption is keyed on the pair, so only this commit's edge is named:
  // one line, the entry this commit wrote, and the tag it reached for.
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).toContain("FRESH-WAITER");
  expect(refused.details).toContain("`LONG-SHIPPED`");
  expect(refused.details).not.toContain("STANDING-WAITER");
});

it("a blockedBy tag naming an entry the commit's own queue carries is accepted", async () => {
  const gate = newBlockerGateOf("plan-derive");

  await baseQueue([queueEntry("THE-BLOCKER")]);
  await writeQueue([
    queueEntry("THE-BLOCKER"),
    waitsOn("THE-WAITER", "THE-BLOCKER"),
  ]);
  const span = commitAll("plan: derive files work behind its blocker");

  const verdict = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(verdict, verdict.details ?? verdict.message).toMatchObject({
    ok: true,
  });
  // Non-vacuity: the green names the edge this commit added, so this is a new
  // edge admitted rather than a span that wrote none.
  expect(verdict.message).toContain("THE-WAITER -> THE-BLOCKER");
  expect(verdict.skipped).toBeUndefined();
});

it("a new blocker green over a queue stating no edge states the zero in verdict and no skipped", async () => {
  const gate = newBlockerGateOf(INBOX_PHASE);

  // A new edge through the same gate on the same repo first: it reads the
  // edge and names it, so the zero below is this queue's verdict and not a
  // gate that judges nothing.
  await baseQueue([queueEntry("THE-BLOCKER")]);
  await writeQueue([
    queueEntry("THE-BLOCKER"),
    waitsOn("THE-WAITER", "THE-BLOCKER"),
  ]);
  const judged = await gate.run(
    ctxFor(commitAll("plan: the drain files work behind its blocker"), {
      phaseName: INBOX_PHASE,
    }),
  );
  expect(judged, judged.details ?? judged.message).toMatchObject({ ok: true });
  expect(judged.message).toContain("THE-WAITER -> THE-BLOCKER");
  // And no zero on it: the field below is the edgeless queue's statement
  // rather than one every green this gate returns carries.
  expect(judged.verdict).toBeUndefined();

  await writeQueue([queueEntry("THE-WORK"), queueEntry("MORE-WORK")]);
  const zero = await gate.run(
    ctxFor(commitAll("plan: the drain files open work"), {
      phaseName: INBOX_PHASE,
    }),
  );

  expect(zero).toMatchObject({ ok: true });
  // Vacuous-by-design is spelled over a populated queue: the entries were
  // there, the gate read every one of them, and none stated an edge — so the
  // zero takes the verdict and `skipped`, which would claim the gate read no
  // queue at all, stays off it.
  expect(zero.verdict).toBe("judged-set-empty");
  expect(zero.skipped).toBeUndefined();
  expect(zero.message).toContain("2 entries");
});

/**
 * And the zero is the span's narrowing as much as the queue's: a commit that
 * files work beside an edge the base already held adds none of the set this
 * gate rules on, and a green over what is left of that set is still a judge
 * that ran (`spec/chain.md`, *What a gate returns*).
 */
it("a new-blocker green over a queue whose every edge already stood states the zero in verdict", async () => {
  const gate = newBlockerGateOf("plan-sweep");

  // A new edge through the same gate on the same repo first: it reads the
  // edge and names it, so the zero below is this span's verdict and not a
  // gate that judges nothing here at all.
  await baseQueue([queueEntry("THE-BLOCKER")]);
  await writeQueue([
    queueEntry("THE-BLOCKER"),
    waitsOn("THE-WAITER", "THE-BLOCKER"),
  ]);
  const judged = await gate.run(
    ctxFor(commitAll("plan: sweep files work behind its blocker"), {
      phaseName: "plan-sweep",
    }),
  );
  expect(judged, judged.details ?? judged.message).toMatchObject({ ok: true });
  expect(judged.message).toContain("THE-WAITER -> THE-BLOCKER");
  // And no zero on it: the field below is the standing span's statement
  // rather than one every green this gate returns carries.
  expect(judged.verdict).toBeUndefined();

  // The same edge, now standing at the base, with this commit filing open
  // work beside it and leaving the edge exactly as it was.
  await writeQueue([
    queueEntry("THE-BLOCKER"),
    waitsOn("THE-WAITER", "THE-BLOCKER"),
    queueEntry("FRESH-WORK"),
  ]);
  const span = commitAll("plan: sweep files work beside a standing wait");
  expect(span.touchedPaths).toEqual([
    `${STATE_ROOT}/plan/pending/${entryFileName("FRESH-WORK")}`,
  ]);

  const zeroAdded = await gate.run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(zeroAdded, zeroAdded.details ?? zeroAdded.message).toMatchObject({
    ok: true,
  });
  // Vacuous-by-design spelled over a populated set: the queue stated an edge,
  // the gate read it at both ends of the span, and the added set those two
  // listings name is empty — so the zero takes the verdict and `skipped`,
  // which would claim the gate read no queue at all, stays off it.
  expect(zeroAdded.verdict).toBe("judged-set-empty");
  expect(zeroAdded.skipped).toBeUndefined();
  expect(zeroAdded.message).toContain("1 `blockedBy` edge");
  expect(zeroAdded.message).toContain("this commit adds none");
});

it("a new-blocker verdict under a relocated state root is reported skipped, not as a judged green", async () => {
  const gate = newBlockerGateOf("plan-derive");

  // Judged whole against the repo's own root first — the dangling edge this
  // gate exists to refuse. Without it the green below could be a gate that
  // never rules at all.
  await baseQueue([queueEntry("THE-BLOCKER")]);
  await writeQueue([
    queueEntry("THE-BLOCKER"),
    waitsOn("THE-WAITER", "NEVER-FILED"),
  ]);
  const span = commitAll("plan: derive files a wait on a tag it never filed");
  const judged = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));
  expect(judged.ok).toBe(false);
  expect(judged.skipped).toBeUndefined();

  // The offset the engine reports for a state root outside the repo: absent,
  // because no path in a commit's tree can address it.
  const at = outsideRoot();
  expect(computeStateRootRel(repo, at)).toBeUndefined();

  // The same dangling edge, in the queue that root really holds on disk.
  await writeQueueOutside([
    queueEntry("THE-BLOCKER"),
    waitsOn("THE-WAITER", "NEVER-FILED"),
  ]);
  const verdict = await gate.run(
    ctxFor(span, { phaseName: "plan-derive", stateRoot: { at } }),
  );

  expect(verdict).toMatchObject({ ok: true });
  // Non-vacuity on the skip: the edge was there and the gate read it, so this
  // is a judge that could not run rather than a queue that stated nothing —
  // which the edgeless queue's own zero says instead, on `verdict`.
  expect(verdict.message).toContain("1 `blockedBy` edge");
  expect(verdict.skipped).toBe(
    "no edge can be told from a standing one under a relocated state root",
  );
});

it("the new-blocker gate judges every edge over a base entry file it could not parse", async () => {
  const gate = newBlockerGateOf("plan-sweep");

  // The standing dangling edge the readable base exempts — the exemption a
  // sibling case proves live on exactly this queue.
  await baseQueue([waitsOn("THE-WAITER", "LONG-SHIPPED"), queueEntry("OTHER")]);
  // One entry file on trunk truncated to bytes no parse reads.
  await writeRawEntry("OTHER", '{ "tag": "OTHER",\n');
  const base = commitBase("plan: a base whose entry file does not parse");

  // The commit repairs that file and leaves the standing edge as it was: no
  // edge of its own, and every edge in the queue judged all the same.
  await writeQueue([waitsOn("THE-WAITER", "LONG-SHIPPED"), queueEntry("OTHER")]);
  const span = commitAll("plan: sweep repairs the entry file the base mangled");
  expect(span.baseSha).toBe(base);
  expect(span.touchedPaths).toEqual([
    `${STATE_ROOT}/plan/pending/${entryFileName("OTHER")}`,
  ]);

  const refused = await gate.run(ctxFor(span, { phaseName: "plan-sweep" }));

  // Judged rather than exempted: a base this read cannot name the edges of
  // grants no edge its standing.
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("THE-WAITER");
  expect(refused.details).toContain("`LONG-SHIPPED`");
  // And the base file it could not read is named, so the edge reading as new
  // is traceable to the base rather than to the commit that wrote none.
  expect(refused.message).toContain(entryFileName("OTHER"));
  expect(refused.message).toContain(short(span.baseSha));
});

/**
 * Build writes no entry file, so its commit adds no edge and its fence lets
 * it repair none — the same reasoning the goal-rank gate's wiring rests on
 * (`harness/gates.ts`).
 */
it("build's gate set carries no new-blocker row", () => {
  const producer = sliceGates(INBOX_PHASE).map((g) => g.name);
  // Vacuity pin: the row exists to be absent from build's set.
  expect(producer).toContain("new blocker resolves");

  expect(gates().map((g) => g.name)).not.toContain("new blocker resolves");
});

/**
 * **A spec commit has one deriver** (`spec/harness.md`, *Plan state as
 * declared state*), driven over real spec commits and a real derive cursor:
 * the drain's commit may not add an entry whose `per` names a section that
 * moved past the cursor, because derive files that entry itself.
 *
 * Every case commits the page, stamps derive's own state file through the
 * package's writer, and then moves the page — so the two ends the gate
 * compares are two real trees and the cursor is the value a derive tick wrote
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const oneDeriverGateOf = (slice: PlanSlice): Gate =>
  sliceNamed(slice, "one deriver");

/** The section an entry's default `per` names, and the one beside it. */
const CITED = "The gates the discipline needs";
const BESIDE = "Records as one file each";

/**
 * The cited page with each section's body spelled out, so a case can move one
 * section and leave the other byte-identical.
 *
 * The headings are the ones the beforeEach page already carries, since every
 * `per` in this file resolves against them.
 */
const specPage = (cited: string, beside: string): string =>
  [
    "# The harness package",
    "",
    `## ${CITED}`,
    "",
    cited,
    "",
    `## ${BESIDE}`,
    "",
    beside,
    "",
  ].join("\n");

/** An entry whose `per` names one section of that page. */
const citing = (tag: string, section: string): PendingEntry =>
  queueEntry(tag, { per: { path: "spec/harness.md", section } });

/**
 * A page the sweep's declaration carries and `specLocus` does not, and the
 * section an entry's `per` names on it.
 */
const POSTURE_PAGE = "rules/posture.md";
const POSTURE_SECTION = "A module is one job";

/** That page with its one section's body spelled out, so a case can move it. */
const posturePage = (lens: string): string =>
  ["# Posture", "", `## ${POSTURE_SECTION}`, "", lens, ""].join("\n");

/**
 * The tree the drain's commit lands on: the page as derive last walked it,
 * derive's cursor stamped at that commit, and then `moved` landed on top as a
 * spec commit nobody has derived. Answers the sha the cursor stands at.
 *
 * The stamp is its own commit ahead of the spec change, which is what makes
 * the move a move: a cursor written in the same commit as the page would read
 * as a section derive had already walked.
 */
async function cursorAt(walkedPage: string, moved: string): Promise<string> {
  await write("spec/harness.md", walkedPage);
  const walked = commitBase("spec: the page as derive walked it");
  writeState(walked);
  commitBase("plan: derive stamps its cursor");
  await write("spec/harness.md", moved);
  commitBase("spec: a ruling past the cursor");
  return walked;
}

/** The inbox slice's own verdict over the commit a case just made. */
const drained = (message: string): Promise<GateResult> =>
  oneDeriverGateOf(INBOX_PHASE).run(
    ctxFor(commitAll(message), { phaseName: INBOX_PHASE }),
  );

it("an inbox commit adding an entry whose per cite names a section changed past the derive cursor is refused", async () => {
  const walked = await cursorAt(
    specPage("the gates as they stood", "one file per record"),
    specPage("the gates, and one more ruling beside them", "one file per record"),
  );

  await writeQueue([citing("DERIVED", CITED)]);
  const refused = await drained("plan: the drain files derive's work");

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("DERIVED");
  expect(refused.message).toContain(short(walked));
});

it("an inbox commit adding an entry whose per cite names a section unchanged since the derive cursor is not refused", async () => {
  await cursorAt(
    specPage("the gates as they stood", "one file per record"),
    specPage("the gates, and one more ruling beside them", "one file per record"),
  );

  // The refusal first, on the same tree: without it the green below could be a
  // gate that passes every added entry (`.claude/rules/engineering.md`, *A
  // green verdict is proven non-vacuous*).
  await writeQueue([citing("DERIVED", CITED)]);
  const refused = await drained("plan: the drain files derive's work");
  expect(refused.ok).toBe(false);

  await writeQueue([citing("UNTOUCHED", BESIDE)]);
  const verdict = await drained("plan: the drain files its own finding");

  expect(verdict.ok).toBe(true);
  expect(verdict.skipped).toBeUndefined();
  expect(verdict.message).toContain("1 citing the spec locus");
});

/**
 * **Only a cite inside the declared spec locus is judged.** The derive
 * cursor is drawn past `specLocus` and nothing else
 * (`harness/deriveWindow.ts`), so a section on a page the sweep declares is
 * one derive never files — and refusing the drain for it would wall every
 * finding filed `per` a posture page that moved, over a page the sweep is the
 * only slice reading.
 *
 * The narrowing is one `continue` the gate's own doc comment states, which is
 * the bottom rung: dropping it reds nothing while walling that drain
 * (`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*).
 */
it("the one-deriver gate admits an added entry whose per cite names a declared posture page changed past the derive cursor", async () => {
  // A consumer keeping posture beside the spec: the page is the sweep's
  // declared reading, and `specLocus` covers the spec alone.
  const sweeping = parseDeclaration({
    ...DECLARED,
    fence: { ...DECLARED.fence, "plan-sweep": [`${STATE_ROOT}/plan/**`] },
    slices: {
      enabled: ["plan-derive", "plan-sweep"],
      sweep: { domain: ["src/**"], posturePages: [POSTURE_PAGE] },
    },
  });
  const gate = harnessGates({
    phase: { name: INBOX_PHASE, writablePaths: [...BUILD_FENCE] },
    declaration: sweeping,
    engine,
    putDown,
  }).find((g) => g.name === "one deriver");
  if (!gate) throw new Error(`${INBOX_PHASE}'s set has no gate named "one deriver"`);
  /** The drain's verdict under that declaration, over the commit just made. */
  const drain = (message: string): Promise<GateResult> =>
    gate.run(ctxFor(commitAll(message), { phaseName: INBOX_PHASE }));

  // Both pages as derive last walked them, then both moved past the stamp in
  // commits nobody has derived: the two arms below differ by the page their
  // `per` names and by nothing else about the tree they are judged on.
  await write(POSTURE_PAGE, posturePage("the lens as it stood"));
  const walked = await cursorAt(
    specPage("the gates as they stood", "one file per record"),
    specPage("the gates, and one more ruling beside them", "one file per record"),
  );
  await write(POSTURE_PAGE, posturePage("the lens, and one more reading beside it"));
  commitBase("chore: the posture page moves past the cursor");

  // The spec-locus cite first, on that tree and through that same gate:
  // without it the green below could be a gate judging nothing here at all —
  // a cursor it could not read, a page it found unmoved
  // (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  await writeQueue([citing("DERIVED", CITED)]);
  const refused = await drain("plan: the drain files derive's work");
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("DERIVED");
  expect(refused.message).toContain(short(walked));

  await writeQueue([
    queueEntry("SWEPT", { per: { path: POSTURE_PAGE, section: POSTURE_SECTION } }),
  ]);
  const verdict = await drain("plan: the drain files the sweep's finding");

  expect(verdict.ok).toBe(true);
  expect(verdict.skipped).toBeUndefined();
  // An entry added and no section judged: the added set is what this gate
  // reports over, and the posture cite is outside the set it rules on.
  expect(verdict.message).toContain("1 entry added");
  expect(verdict.message).toContain("0 citing the spec locus");
});

it("an inbox commit amending an entry whose per cite names a section changed past the derive cursor is not refused", async () => {
  await cursorAt(
    specPage("the gates as they stood", "one file per record"),
    specPage("the gates, and one more ruling beside them", "one file per record"),
  );
  await writeQueue([citing("STANDING", CITED)]);
  commitBase("plan: the entry as it already stood");

  // The same cite filed under a tag the base does not carry, first: the
  // amendment below is exempt because it is no addition, not because the gate
  // passes this cite.
  await writeQueue([citing("STANDING", CITED), citing("SIBLING", CITED)]);
  const refused = await drained("plan: the drain files a sibling beside it");
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("SIBLING");

  await writeQueue([
    { ...citing("STANDING", CITED), summary: "the finding folded in" },
    citing("SIBLING", CITED),
  ]);
  const verdict = await drained("plan: the drain folds the finding into it");

  expect(verdict.ok).toBe(true);
  // The added set the gate read is empty, which is a judge that ran over
  // nothing rather than one that did not run.
  expect(verdict.verdict).toBe("judged-set-empty");
  expect(verdict.skipped).toBeUndefined();
});

it("the one-deriver refusal names every added entry's tag and the section it cites", async () => {
  await cursorAt(
    specPage("the gates as they stood", "one file per record"),
    specPage("the gates, and one more ruling beside them", "a second ruling"),
  );

  await writeQueue([citing("FIRST", CITED), citing("SECOND", BESIDE)]);
  const refused = await drained("plan: the drain files both derivations");

  expect(refused.ok).toBe(false);
  const lines = (refused.details ?? "").split("\n");
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain("FIRST");
  expect(lines[0]).toContain(`"${CITED}" in spec/harness.md`);
  expect(lines[1]).toContain("SECOND");
  expect(lines[1]).toContain(`"${BESIDE}" in spec/harness.md`);
});

it("a derive commit adding an entry whose per cite names a section changed past the derive cursor is not refused", async () => {
  await cursorAt(
    specPage("the gates as they stood", "one file per record"),
    specPage("the gates, and one more ruling beside them", "one file per record"),
  );
  await writeQueue([citing("DERIVED", CITED)]);
  const span = commitAll("plan: derive files the ruling it just walked");

  // The drain's own verdict over the very same commit: the entry really is one
  // this gate refuses, so derive's set passing it below is the wiring and not
  // a span nothing would have refused.
  const asDrain = await oneDeriverGateOf(INBOX_PHASE).run(
    ctxFor(span, { phaseName: INBOX_PHASE }),
  );
  expect(asDrain.ok).toBe(false);

  const set = sliceGates("plan-derive").filter((g) => g.when === "afterCommit");
  // Vacuity pin: there are gates at that point to run at all, and none of
  // them is this one — derive's whole job is filing these entries.
  expect(set.length).toBeGreaterThan(0);
  expect(set.map((g) => g.name)).not.toContain("one deriver");

  // A throw counts against the claim exactly as a refusal does: the title
  // asserts the commit is not refused, and a gate that cannot run over it has
  // refused it in every way a plan tick can tell.
  const refused = (
    await Promise.all(
      set.map(async (gate) => {
        try {
          const verdict = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));
          return verdict.ok ? [] : [`${gate.name}: ${verdict.message}`];
        } catch (error) {
          return [`${gate.name} threw: ${(error as Error).message}`];
        }
      }),
    )
  ).flat();
  expect(
    refused.map((line) => line.split(":")[0]),
    refused.join("\n"),
  ).toEqual([]);
});

it("a one deriver green over a commit adding no entry states the zero in verdict and no skipped", async () => {
  await cursorAt(
    specPage("the gates as they stood", "one file per record"),
    specPage("the gates, and one more ruling beside them", "one file per record"),
  );
  await writeQueue([citing("STANDING", CITED)]);
  commitBase("plan: the entry as it already stood");

  await write(`${STATE_ROOT}/plan/questions/a-gap.md`, "# A gap\n\nAsked.\n");
  const verdict = await drained("plan: the drain routes a record to a question");

  expect(verdict.ok).toBe(true);
  // The two listings were read and the added set they name is empty — a
  // judge that ran, so the zero takes `verdict` and a `skipped` claiming
  // none ran stays off it.
  expect(verdict.verdict).toBe("judged-set-empty");
  expect(verdict.skipped).toBeUndefined();
  // The queue it judged over was not empty: "adds none" is a claim about the
  // span, not about a drained queue (`.claude/rules/engineering.md`, *A green
  // verdict is proven non-vacuous*).
  expect(verdict.message).toContain("1 entry in");
  expect(verdict.message).toContain("this commit adds none");
});

/**
 * And the zero is the gate's own narrowing as much as the span's: a cite
 * outside the declared spec locus names a page no derive tick walks past its
 * cursor, so the gate drops it from the set it rules on — and a green over
 * what is left of that set is still a judge that ran
 * (`spec/chain.md`, *What a gate returns*).
 */
it("a one deriver green whose added entries all cite outside the spec locus states the zero in verdict", async () => {
  const walked = await cursorAt(
    specPage("the gates as they stood", "one file per record"),
    specPage("the gates, and one more ruling beside them", "one file per record"),
  );

  // A spec-locus cite on the same tree first, through the same gate: it reads
  // the cursor and refuses, so the green below is the narrowing and not a
  // gate that judges nothing here at all (`.claude/rules/engineering.md`, *A
  // green verdict is proven non-vacuous*).
  await writeQueue([citing("DERIVED", CITED)]);
  const refused = await drained("plan: the drain files derive's work");
  expect(refused.ok).toBe(false);
  expect(refused.message).toContain(short(walked));

  // The same drain filing a finding `per` a page the declaration's
  // `specLocus` does not cover. The cite is outside the set this gate rules
  // on, so the added entry is read and judged against nothing.
  await write(POSTURE_PAGE, posturePage("the lens as it stands"));
  await writeQueue([
    queueEntry("SWEPT", { per: { path: POSTURE_PAGE, section: POSTURE_SECTION } }),
  ]);
  const verdict = await drained("plan: the drain files a finding off the locus");

  expect(verdict.ok).toBe(true);
  expect(verdict.verdict).toBe("judged-set-empty");
  expect(verdict.skipped).toBeUndefined();
  // Non-vacuity: an entry really was added, and none of it reached the locus.
  expect(verdict.message).toContain("1 entry added");
  expect(verdict.message).toContain("0 citing the spec locus");
});

/**
 * The tree an unread-cursor case is judged on: the cited page committed as
 * the tick's base holds it, and no cursor stamped over it at all — which is
 * the state the first drain of an adopted repository meets.
 */
async function noCursorYet(): Promise<void> {
  await write(
    "spec/harness.md",
    specPage("the gates as they stood", "one file per record"),
  );
  commitBase("spec: the page the drain's cites resolve against");
}

/**
 * **A cursor the gate cannot read refuses the whole locus.** A cursor absent
 * because derive has walked nothing yet, or present and undecodable, tells no
 * section apart — so in the window where the drain knows least every
 * spec-locus cite is one it cannot show is not derive's, and the gate refuses
 * the lot of them (`spec/harness.md`, *Plan state as declared state*).
 *
 * Nothing is walled by it: a record the refusal holds back routes into the
 * commit body as derive's, exactly as one the compare refuses does, and drains
 * once derive's cursor has passed its section.
 */
it("an added entry citing the spec locus is refused when the derive cursor does not decode", async () => {
  // The same cite under a cursor that does read, first: derive has walked the
  // page as this tree holds it, so there is nothing refusable about the entry
  // itself and the refusal below is the unreadable cursor alone
  // (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
  const page = specPage("the gates as they stood", "one file per record");
  await write("spec/harness.md", page);
  const walked = commitBase("spec: the page as derive walked it");
  writeState(walked);
  commitBase("plan: derive stamps its cursor");
  await writeQueue([citing("WALKED", CITED)]);
  const green = await drained("plan: the drain files on a section derive walked");
  expect(green.ok).toBe(true);
  expect(green.message).toContain("1 citing the spec locus");

  // A hand edit left on trunk: derive's own file, which this commit neither
  // wrote nor may repair, and which now says nothing about any section.
  await write(STATE_PATH, "{ not json\n");
  commitBase("chore: derive's state file as a hand edit left it");
  await writeQueue([citing("WALKED", CITED), citing("DERIVED", CITED)]);
  const refused = await drained("plan: the drain files over a cursor it cannot read");

  expect(refused.ok).toBe(false);
  // The added entry, and only it: the tag already standing is the drain's.
  expect((refused.details ?? "").split("\n")).toEqual([
    `DERIVED: "${CITED}" in spec/harness.md, with no cursor to tell a section derive has walked from one it has not`,
  ]);
});

it("an added entry citing the spec locus is refused when no derive cursor has been written", async () => {
  await noCursorYet();

  await writeQueue([citing("DERIVED", CITED)]);
  const refused = await drained("plan: the first drain of an adopted repository");

  expect(refused.ok).toBe(false);
  expect((refused.details ?? "").split("\n")).toEqual([
    `DERIVED: "${CITED}" in spec/harness.md, with no cursor to tell a section derive has walked from one it has not`,
  ]);
  // And the body is where the record goes instead, which is what the drain
  // can do about it — the cursor is derive's own to write.
  expect(refused.message).toContain("drain the record into the commit body");
});

it("the refusal over an unread derive cursor names why the cursor could not be read", async () => {
  await noCursorYet();
  await writeQueue([citing("DERIVED", CITED)]);
  const absent = await drained("plan: the drain files with no cursor on disk");
  expect(absent.ok).toBe(false);
  expect(absent.message).toContain(`${STATE_PATH} is absent from`);

  await write(STATE_PATH, "{ not json\n");
  commitBase("chore: derive's state file as a hand edit left it");
  await writeQueue([citing("DERIVED", CITED), citing("SECOND", CITED)]);
  const undecodable = await drained("plan: the drain files over bytes that do not decode");
  expect(undecodable.ok).toBe(false);
  // The two spellings are one fact to the drain, and each refusal says which
  // of them it met rather than "unread".
  expect(undecodable.message).toContain(`${STATE_PATH} does not decode as JSON at`);
});

it("a one deriver green over an unread cursor and every added cite off the spec locus states the zero in verdict", async () => {
  await noCursorYet();
  await write(STATE_PATH, "{ not json\n");
  commitBase("chore: derive's state file as a hand edit left it");

  // A finding filed `per` a page `specLocus` does not cover: no derive tick
  // walks it, so the cursor says nothing about it either way.
  await write(POSTURE_PAGE, posturePage("the lens as it stands"));
  await writeQueue([
    queueEntry("SWEPT", { per: { path: POSTURE_PAGE, section: POSTURE_SECTION } }),
  ]);
  const verdict = await drained("plan: the drain files a finding off the locus");

  expect(verdict.ok).toBe(true);
  // Read and narrowed to nothing: the cursor told no section apart and no
  // added cite reached the locus, so the zero is the judge's own rather than
  // a `skipped` claiming none ran (`spec/chain.md`, *What a gate returns*).
  expect(verdict.verdict).toBe("judged-set-empty");
  expect(verdict.skipped).toBeUndefined();
  // Non-vacuity: an entry really was added over that unreadable cursor.
  expect(verdict.message).toContain("1 entry added");
  expect(verdict.message).toContain(STATE_PATH);
});

it("a commit that adds no entry reports the empty judged set rather than the unread cursor", async () => {
  await noCursorYet();
  await writeQueue([citing("STANDING", CITED)]);
  commitBase("plan: the entry as it already stood");

  await write(`${STATE_ROOT}/plan/questions/a-gap.md`, "# A gap\n\nAsked.\n");
  const verdict = await drained("plan: the drain routes a record to a question");

  expect(verdict.ok).toBe(true);
  // The added set is empty before any cursor is wanted, so the zero is the
  // judge's own and the cursor never enters the verdict
  // (`spec/chain.md`, *What a gate returns*).
  expect(verdict.verdict).toBe("judged-set-empty");
  expect(verdict.skipped).toBeUndefined();
  expect(verdict.message).not.toContain(STATE_PATH);
  // The queue it judged over was not empty: "adds none" is a claim about the
  // span (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  expect(verdict.message).toContain("1 entry in");
  expect(verdict.message).toContain("this commit adds none");
});

it("the records gate refuses a record written outside the tick's own tag", async () => {
  const entry = assigned("MINE");

  // Its own note is the one file a build tick may write.
  await write(notePath(STATE_ROOT, "MINE"), "# what I saw\n\nIn `src/`.\n");
  const own = await records(commitAll("build: park into my own note"), {
    phaseName: "build",
    entry,
  });
  expect(own).toMatchObject({ ok: true });
  expect(own.message).toContain("1 written");

  await write(notePath(STATE_ROOT, "OTHER"), "# not mine\n\nAnother tag.\n");
  const refused = await records(commitAll("build: write another tag's note"), {
    phaseName: "build",
    entry,
  });

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(notePath(STATE_ROOT, "OTHER"));
  expect(refused.details).toContain(notePath(STATE_ROOT, "MINE"));
});

it("the records gate matches a touched record under a nested state root, reading the engine's offset straight", async () => {
  // The offset the gate will read, from the real reporter: git's alphabet,
  // which is the one `touchedPaths` is in — so the gate composes its record
  // globs from it without a conversion of its own.
  expect(computeStateRootRel(repo, join(repo, ...NESTED.segments))).toBe(
    NESTED.segments.join("/"),
  );

  const entry = assigned("MINE");
  const own = notePath(NESTED.segments.join("/"), "MINE");

  await write(own, "# what I saw\n\nIn `src/`.\n");
  const span = commitAll("build: a note under a nested state root");
  // Non-vacuity: git named the note the gate is about to be asked to match,
  // in git's own alphabet — so a skip below is the gate's reading of the
  // offset and not an empty span.
  expect(span.touchedPaths).toContain(own);

  const judged = await records(span, {
    phaseName: "build",
    entry,
    stateRoot: NESTED,
  });

  // Judged, not skipped past: the record directories the gate composes from
  // the reported offset are the ones git just named.
  expect(judged).toMatchObject({ ok: true });
  expect(judged.skipped).toBeUndefined();
  expect(judged.message).toContain("1 record(s) touched, 1 written");

  // And the note path it keys the tick's own record by is in the same
  // alphabet, so another tag's note under that root is still refused.
  await write(notePath(NESTED.segments.join("/"), "OTHER"), "# not mine\n\nT.\n");
  const refused = await records(
    commitAll("build: another tag's note under the nested root"),
    { phaseName: "build", entry, stateRoot: NESTED },
  );
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(own);
});

it("the records gate's park refusal names every note home notePaths renders for the tick's own tag", async () => {
  const entry = assigned("MINE");
  const own = parkedNotePath(STATE_ROOT, "MINE");

  // The tick's own park is a record this gate admits like any other: which of
  // the note homes `notePaths` renders a tick wrote is the park verdict, and
  // that is the chain's to read (`harness/chain.ts`), never this gate's to
  // judge.
  await write(own, "# why it could not ship\n\nThe premise is gone.\n");
  const span = commitAll("build: park into my own note");
  // Non-vacuity: git named the parked note, so the verdict below is the gate
  // reading a record and not an empty span skipping past.
  expect(span.touchedPaths).toContain(own);
  const admitted = await records(span, { phaseName: "build", entry });
  expect(admitted).toMatchObject({ ok: true });
  expect(admitted.skipped).toBeUndefined();
  expect(admitted.message).toContain("1 record(s) touched, 1 written");

  // Another tick's park, in the same directory and differing only in the tag:
  // two ticks writing one file is what this gate stands between, and the
  // parked directory is no exception to it.
  await write(
    parkedNotePath(STATE_ROOT, "OTHER"),
    "# not mine\n\nAnother tag's park.\n",
  );
  const refused = await records(
    commitAll("build: write another tag's park"),
    { phaseName: "build", entry },
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(parkedNotePath(STATE_ROOT, "OTHER"));
  // And the refusal names the note paths this tick may write — `notePaths`'
  // whole answer for the tag, every home of it — so a tick that wrote the
  // wrong tag is told where all of its own are, and trimming a home out of
  // that advice reds here rather than passing over the two spot-checked.
  const homes = notePaths(STATE_ROOT, "MINE");
  // Non-vacuity, and the reason the assertion walks the layout's answer
  // instead of a list spelled here: the roster it walks holds every home this
  // case can name, so a fourth home added to `notePaths` is asserted too.
  expect(homes).toEqual(
    expect.arrayContaining([
      notePath(STATE_ROOT, "MINE"),
      own,
      continuingNotePath(STATE_ROOT, "MINE"),
    ]),
  );
  for (const home of homes) expect(refused.details).toContain(home);
});

it("the records gate admits a build commit writing its entry's continuing note", async () => {
  const entry = assigned("MINE");
  const own = continuingNotePath(STATE_ROOT, "MINE");

  // The third note home, and no drain's: the gate judges it because what it
  // stands between is two ticks writing one file, which is a property of the
  // path and not of who reads it afterwards.
  await write(own, "# what landed\n\nThe layout; the gate is next.\n");
  const span = commitAll("build: put the rest of the entry down");
  // Non-vacuity: git named the continuing note, so the verdict below is the
  // gate reading a real touched path and not an empty span skipping past.
  expect(span.touchedPaths).toContain(own);

  const admitted = await records(span, { phaseName: "build", entry });
  expect(admitted).toMatchObject({ ok: true });
  expect(admitted.skipped).toBeUndefined();
  expect(admitted.message).toContain("1 record(s) touched, 1 written");

  // Another tick's continuation, in the same directory and differing only in
  // the tag — the collision the gate exists to refuse, in the home the drain
  // never walks.
  await write(
    continuingNotePath(STATE_ROOT, "OTHER"),
    "# not mine\n\nAnother tag's continuation.\n",
  );
  const refused = await records(
    commitAll("build: write another tag's continuation"),
    { phaseName: "build", entry },
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(continuingNotePath(STATE_ROOT, "OTHER"));
  // And the refusal names every note this tick may write, its own
  // continuation among them.
  expect(refused.details).toContain(own);
  expect(refused.details).toContain(notePath(STATE_ROOT, "MINE"));
});

it("the records gate refuses a note naming a step tag the entry does not carry", async () => {
  const work = queueEntry("MINE");
  const step = queueEntry("MINE-STEP", { kind: "step", parent: "MINE" });
  await writeQueue([work, step]);

  // Non-vacuity: a note naming the step the queue really holds beneath this
  // entry is admitted, and the gate says so — so the refusal below is the tag's
  // doing and not a gate that reds on any `Finished:` line at all.
  await write(notePath(STATE_ROOT, "MINE"), "# done\n\nFinished: MINE-STEP\n");
  const admitted = await records(commitAll("build: finish the step"), {
    phaseName: "build",
    entry: work,
    steps: [step],
  });
  expect(admitted).toMatchObject({ ok: true });
  expect(admitted.message).toContain("MINE-STEP");

  // The misspelling: one character off the step the entry carries, which the
  // ship predicate would answer by shipping nothing at all.
  await write(notePath(STATE_ROOT, "MINE"), "# done\n\nFinished: MINE-STEPS\n");
  const refused = await records(commitAll("build: name a step that is not one"), {
    phaseName: "build",
    entry: work,
    steps: [step],
  });

  expect(refused.ok).toBe(false);
  // Naming the record, the tag it named, and the steps the entry has — the
  // three facts a tick needs to fix the line.
  expect(refused.details).toContain(notePath(STATE_ROOT, "MINE"));
  expect(refused.details).toContain("MINE-STEPS");
  expect(refused.details).toContain("MINE-STEP");
});

it("the records gate refuses a continuing note naming a step of another entry", async () => {
  const work = queueEntry("MINE");
  const step = queueEntry("MINE-STEP", { kind: "step", parent: "MINE" });
  const sibling = queueEntry("YOURS");
  const theirs = queueEntry("YOURS-STEP", { kind: "step", parent: "YOURS" });
  await writeQueue([work, step, sibling, theirs]);

  // Non-vacuity: the queue genuinely holds the sibling's step, and the span
  // states this entry's alone, so the refusal below is "not this entry's" and
  // not "no such entry anywhere" — the span's account of the assignment, not
  // the listing, is what the record is held to.
  await write(
    continuingNotePath(STATE_ROOT, "MINE"),
    "# a segment\n\nFinished: MINE-STEP\n",
  );
  const admitted = await records(commitAll("build: put the rest down"), {
    phaseName: "build",
    entry: work,
    steps: [step],
  });
  expect(admitted).toMatchObject({ ok: true });

  await write(
    continuingNotePath(STATE_ROOT, "MINE"),
    "# a segment\n\nFinished: YOURS-STEP\n",
  );
  const refused = await records(commitAll("build: claim a sibling's step"), {
    phaseName: "build",
    entry: work,
    steps: [step],
  });

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("YOURS-STEP");
  expect(refused.details).toContain("no step of MINE");
});

it("the records gate holds a record's named steps to the entry's steps with no queue at the gated commit", async () => {
  const work = queueEntry("MINE");
  const step = queueEntry("MINE-STEP", { kind: "step", parent: "MINE" });
  // The queue gone from the commit the gate judges — the state a relocated
  // or not-yet-seeded ledger leaves behind, and the one a ledger read cannot
  // answer from. What the record is held to is the span's own account of the
  // assignment, which the engine already walked the queue for at selection
  // (`GateContext.assignment`, `src/Gate.ts`).
  await rm(join(repo, STATE_ROOT, "plan", "pending"), {
    recursive: true,
    force: true,
  });
  await write(notePath(STATE_ROOT, "MINE"), "# done\n\nFinished: MINE-STEP\n");
  const span = commitAll("build: finish the step with the ledger gone");
  const over = { phaseName: "build", entry: work, steps: [step] };

  // Non-vacuity on the premise, through the engine's own listing read — the
  // reader this gate used to descend with says there is nothing to read at
  // this commit, so the verdicts below cannot be a queue answering quietly.
  expect((await readGatedQueue(ctxFor(span, over))).files).toBeNull();

  const admitted = await records(span, over);
  expect(admitted).toMatchObject({ ok: true });
  expect(admitted.skipped).toBeUndefined();
  expect(admitted.message).toContain("MINE-STEP");

  // And the refusal still bites by name: the misspelling is one character off
  // the step the span states, with no listing involved either way.
  await write(notePath(STATE_ROOT, "MINE"), "# done\n\nFinished: MINE-STEPS\n");
  const refused = await records(
    commitAll("build: name a step that is not one"),
    over,
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(notePath(STATE_ROOT, "MINE"));
  expect(refused.details).toContain("MINE-STEPS");
  expect(refused.details).toContain("it carries MINE-STEP");
});

it("the records gate holds a record's named steps to the entry's steps over an unparseable queue at the gated commit", async () => {
  const work = queueEntry("MINE");
  const step = queueEntry("MINE-STEP", { kind: "step", parent: "MINE" });
  // The other half of a ledger that cannot answer: present and refused by the
  // schema. A build commit cannot have written this — build's fence admits no
  // entry file — which is the whole reason the gate judging that commit has no
  // business re-reading it.
  await write(`${STATE_ROOT}/plan/pending/WRECKED.json`, "{ not an entry\n");
  await write(
    continuingNotePath(STATE_ROOT, "MINE"),
    "# a segment\n\nFinished: MINE-STEP\n",
  );
  const span = commitAll("build: put the rest down beside a wrecked ledger");
  const over = { phaseName: "build", entry: work, steps: [step] };

  // Non-vacuity on the premise, through the engine's own read and its own
  // parse: the listing is there and the schema refuses it.
  const files = (await readGatedQueue(ctxFor(span, over))).files;
  expect(files).not.toBeNull();
  expect(parsePendingQueue(files ?? [], entryExtension()).ok).toBe(false);

  const admitted = await records(span, over);
  expect(admitted).toMatchObject({ ok: true });
  expect(admitted.message).toContain("MINE-STEP");

  await write(
    continuingNotePath(STATE_ROOT, "MINE"),
    "# a segment\n\nFinished: YOURS-STEP\n",
  );
  const refused = await records(
    commitAll("build: claim a step over a wrecked ledger"),
    over,
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("YOURS-STEP");
  expect(refused.details).toContain("no step of MINE");
});

it("the records gate refuses a record whose first line is not a title", async () => {
  await write(notePath(STATE_ROOT, "MINE"), "what I saw, untitled\n");
  const refused = await records(commitAll("build: an untitled note"), {
    phaseName: "build",
    entry: assigned("MINE"),
  });

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain('first line is not a "# title"');
});

it("the records gate refuses a record a plan slice wrote", async () => {
  // Draining is what a plan slice does: every record directory, one record
  // each, all removed in the slice's own commit.
  const dirs = recordDirs(STATE_ROOT);
  expect(dirs.length).toBeGreaterThan(0);
  for (const dir of dirs) await write(`${dir}/2026-09-14-a-record.md`, "# a record\n");
  commitAll("seed: a record in every directory");
  for (const dir of dirs) await rm(join(repo, dir, "2026-09-14-a-record.md"));
  const drained = await records(commitAll("plan: drain the records"), {
    phaseName: "plan-derive",
  });
  expect(drained).toMatchObject({ ok: true });
  expect(drained.message).toContain(`${dirs.length} record(s) touched, 0 written`);

  for (const dir of dirs) {
    await write(`${dir}/2026-09-14-plan-wrote-this.md`, "# plan wrote this\n");
    const refused = await records(commitAll(`plan: write a record in ${dir}`), {
      phaseName: "plan-derive",
    });
    expect({ dir, ok: refused.ok }).toEqual({ dir, ok: false });
    expect(refused.details).toContain("a plan slice drains records, never writes one");
  }
});

it("the records gate passes a commit whose record is over the byte cap", async () => {
  const text = `# too much\n\n${"x".repeat(RECORD_MAX_BYTES)}\n`;
  await write(notePath(STATE_ROOT, "MINE"), text);
  await write("src/widget.ts", `export const widget = "shipped";\n`);
  const span = commitAll("build: a note past the cap, and the work it rode in with");

  // Non-vacuity: the note this gate admitted really is over the cap, and the
  // commit really does carry code beside it — so the green below is the
  // dropped arm, not an under-cap note sliding by.
  expect(Buffer.byteLength(text)).toBeGreaterThan(RECORD_MAX_BYTES);
  expect(span.touchedPaths).toContain("src/widget.ts");

  const admitted = await records(span, {
    phaseName: "build",
    entry: assigned("MINE"),
  });

  // The cap is a shape rule on a prose channel: the drain reports the
  // overrun, and no gate reverts the code beside it.
  expect(admitted).toMatchObject({ ok: true });
  expect(admitted.message).toContain("1 record(s) touched, 1 written");
});

it("the records gate reports a commit that touches no record as skipped", async () => {
  await write("src/widget.ts", `export const widget = "shipped";\n`);
  const span = commitAll("build: work, and no record beside it");

  // Non-vacuity: git named paths, and none of them is under a record
  // directory — so the skip below is the gate's filter emptying, not an
  // empty commit.
  const dirs = recordDirs(STATE_ROOT);
  expect(dirs.length).toBeGreaterThan(0);
  expect(span.touchedPaths.length).toBeGreaterThan(0);
  expect(
    span.touchedPaths.filter((path) => dirs.some((dir) => path.startsWith(dir))),
  ).toEqual([]);

  // A plan slice, so the span carries no entry and the gate has no
  // continuation to hold the commit to beside its filter — which is the one
  // claim a span with nothing in a record directory leaves it.
  const skipped = await records(span, { phaseName: "plan-derive" });

  // Vacuous by design, and spelled: a tick that wrote no record has nothing
  // to be held to, and the verdict says so rather than reading as judged.
  expect(skipped.ok).toBe(true);
  expect(skipped.skipped).toBe("no record in the gated span");
  expect(skipped.message).toBe("the commit touches no record");
});

/**
 * The continuation leaves with the tick that completes the entry
 * (`spec/harness.md`, *A tick puts work down*): no drain lists that note, so
 * a commit that finishes its entry over a standing one leaves a file behind
 * that outlives the entry it described.
 *
 * Every arm drives the package's own put-down predicate over a real commit,
 * so what counts as "finishes its entry" here is exactly what the chain's
 * `shipped` reads.
 */
it("a build commit shipping its entry over a standing continuing note is refused", async () => {
  const entry = assigned("MINE");
  const continuing = continuingNotePath(STATE_ROOT, entry.tag);

  // A prior tick's continuation, landed on the base this span branches from:
  // the note stands at the commit below without that commit touching it.
  await write(continuing, "# the first segment\n\nWhat is next.\n");
  const put = commitAll("build: land a segment and put the rest down");
  expect(put.touchedPaths).toContain(continuing);
  // Non-vacuity on the arm that is not this case: the tick that *wrote* the
  // note is a continuation, not a ship, and is not held to removing it.
  const continued = await records(put, { phaseName: "build", entry });
  expect(continued).toMatchObject({ ok: true });

  await write("src/widget.ts", `export const widget = "finished";\n`);
  const ships = commitAll("build: finish the entry, and leave the note");
  expect(ships.touchedPaths).not.toContain(continuing);

  const refused = await records(ships, { phaseName: "build", entry });

  expect(refused.ok).toBe(false);
  // Named: the path left behind is the one an agent has to go remove.
  expect(refused.details).toContain(continuing);
});

it("a build commit that removed its entry's continuing note passes the records gate", async () => {
  const entry = assigned("MINE");
  const continuing = continuingNotePath(STATE_ROOT, entry.tag);

  await write(continuing, "# the first segment\n\nWhat is next.\n");
  commitAll("build: land a segment and put the rest down");

  await rm(join(repo, continuing));
  await write("src/widget.ts", `export const widget = "finished";\n`);
  const ships = commitAll("build: finish the entry, and take the note with it");
  // The span really is the removal: git named the path, and the commit does
  // not carry the file.
  expect(ships.touchedPaths).toContain(continuing);
  expect(
    await readFileAtRef(repo, ships.commitSha, continuing),
  ).toBeNull();

  const passed = await records(ships, { phaseName: "build", entry });

  expect(passed.ok).toBe(true);
  // Judged, not skipped: the commit touched a record, and the gate says the
  // note it was handed is gone.
  expect(passed.skipped).toBeUndefined();
  expect(passed.message).toContain("1 record(s) touched, 0 written");
  expect(passed.message).toContain("no continuing note standing");
});

it("the records gate leaves a park standing over a continuation alone", async () => {
  const entry = assigned("MINE");
  const continuing = continuingNotePath(STATE_ROOT, entry.tag);
  const park = parkedNotePath(STATE_ROOT, entry.tag);

  await write(continuing, "# the first segment\n\nWhat is next.\n");
  commitAll("build: land a segment and put the rest down");

  // The next tick on the entry cannot ship it and says so. The entry stays in
  // the queue either way, so the continuation is still addressed to the tick
  // that comes after — and a refusal reverted for leaving it standing would
  // throw away the one channel that tick had.
  await write(park, "# why this cannot ship\n\nThe premise.\n");
  const parked = commitAll("build: park the entry over its own continuation");
  expect(parked.touchedPaths).not.toContain(continuing);
  expect(
    await readFileAtRef(repo, parked.commitSha, continuing),
  ).not.toBeNull();

  const passed = await records(parked, { phaseName: "build", entry });

  expect(passed.ok).toBe(true);
  expect(passed.message).toContain("1 record(s) touched, 1 written");
});

it("the records gate skips a state root resolved outside the repository", async () => {
  const entry = assigned("MINE");
  const own = notePath(STATE_ROOT, "MINE");

  // A commit that genuinely carries a record: read against the repo's own
  // state root, the same span is judged.
  await write(own, "# what I saw\n\nIn `src/`.\n");
  const span = commitAll("build: a note beside a relocated state root");
  expect(span.touchedPaths).toContain(own);
  const judged = await records(span, { phaseName: "build", entry });
  expect(judged).toMatchObject({ ok: true });
  expect(judged.skipped).toBeUndefined();
  expect(judged.message).toContain("1 record(s) touched, 1 written");

  // The offset the engine reports for a state root outside the repo: absent,
  // because no path in a commit's tree can address it.
  const relocated = { segments: ["..", "elsewhere", ".flume"] };
  expect(computeStateRootRel(repo, join(repo, ...relocated.segments))).toBeUndefined();

  const skipped = await records(span, {
    phaseName: "build",
    entry,
    stateRoot: relocated,
  });

  // Same span, same record-shaped path in it, and still no judgement — the
  // skip is the reported offset's, spelled on the verdict.
  expect(skipped.ok).toBe(true);
  expect(skipped.skipped).toBe(
    "no path in a commit can be a record under a relocated state root",
  );
  expect(skipped.message).toBe("the state root is outside the repository");
});

it("the records gate ignores a sibling directory that only prefixes a record directory", async () => {
  const dirs = recordDirs(STATE_ROOT);
  expect(dirs.length).toBeGreaterThan(0);

  // One sibling per record directory, each named so that a prefix match
  // without the separator would claim it — `inbox-archive` under `inbox`.
  const siblings = dirs.map((dir) => `${dir}-archive/2026-09-14-a-record.md`);
  for (const [i, path] of siblings.entries()) {
    expect(path.startsWith(dirs[i] ?? "")).toBe(true);
    await write(path, "# archived, not a record\n");
  }
  const span = commitAll("build: files beside the record directories");
  for (const path of siblings) expect(span.touchedPaths).toContain(path);

  // Build's own tag, so a path read as a record would be refused as another
  // tick's — the guard is what stands between these files and that refusal.
  const passed = await records(span, {
    phaseName: "build",
    entry: assigned("MINE"),
  });

  expect(passed.ok).toBe(true);
  expect(passed.message).toContain("0 record(s) touched");

  // And the directories themselves still match: the guard narrows the globs
  // to the separator, it does not stop them matching.
  await write(notePath(STATE_ROOT, "MINE"), "# what I saw\n\nIn `src/`.\n");
  const judged = await records(commitAll("build: the tick's own note"), {
    phaseName: "build",
    entry: assigned("MINE"),
  });
  expect(judged).toMatchObject({ ok: true });
  expect(judged.skipped).toBeUndefined();
  expect(judged.message).toContain("1 record(s) touched, 1 written");
});

it("the clean-tree gate refuses a leftover path the phase may not write", async () => {
  const gate = named("clean-tree");
  await write("src/widget.ts", `export const widget = "shipped";\n`);
  const span = commitAll("build: the tick's whole output");
  const ctx = ctxFor(span, { phaseName: "build", entry: assigned("MINE") });

  // Nothing left behind — the verdict the other two arms are measured against.
  expect(await gate.run(ctx)).toMatchObject({ ok: true });

  // An untracked file outside the fence is not the tick's to have written,
  // and is left alone.
  await write("scratch/stray.txt", "someone else's\n");
  expect(await gate.run(ctx)).toMatchObject({ ok: true });

  // A tracked file the phase's fence does not cover, modified and left
  // uncommitted: residue the worktree's teardown would discard silently.
  expect(phase.writablePaths.some((p) => p.startsWith("spec/"))).toBe(false);
  await write("spec/harness.md", "# rewritten under the tick\n");
  const refused: GateResult = await gate.run(ctx);

  expect(refused.ok).toBe(false);
  expect(refused.message).toContain("left uncommitted in the worktree");
  expect(refused.details).toContain("spec/harness.md");
});

it("the clean-tree gate refuses an untracked file inside the fence whose name git quotes", async () => {
  const gate = named("clean-tree");
  await write("src/widget.ts", `export const widget = "shipped";\n`);
  const span = commitAll("build: the tick's whole output");
  const ctx = ctxFor(span, { phaseName: "build", entry: assigned("MINE") });
  expect(await gate.run(ctx)).toMatchObject({ ok: true });

  // A name porcelain v1 would quote, inside the phase's fence: work the tick
  // wrote and never added, which the worktree's teardown discards.
  const quoted = "src/a widget.ts";
  expect(matchesAny(quoted, phase.writablePaths)).toBe(true);
  await write(quoted, `export const widget = "unstaged";\n`);
  expect(git(repo, ["status", "--porcelain", "--untracked-files=all"])).toContain(
    `"${quoted}"`,
  );

  const refused: GateResult = await gate.run(ctx);

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(`${quoted} (??)`);
});

it("the clean-tree gate names a quoted tracked path without its quotes", async () => {
  const gate = named("clean-tree");
  const tracked = "spec/a page.md";
  await write(tracked, "# tracked under a quoted name\n");
  const span = commitAll("build: the tick's whole output");
  const ctx = ctxFor(span, { phaseName: "build", entry: assigned("MINE") });
  expect(await gate.run(ctx)).toMatchObject({ ok: true });

  // Tracked, so residue wherever it sits — the fence never reads it.
  expect(matchesAny(tracked, phase.writablePaths)).toBe(false);
  await write(tracked, "# rewritten under the tick\n");
  const refused: GateResult = await gate.run(ctx);

  expect(refused.ok).toBe(false);
  // Named as git spells the path, not as porcelain v1 escapes it for display.
  // The negative reads that one status line, cut out of the verdict: the
  // details carry a line per residue path, and any other line's own spelling
  // is not what this case is about (`.claude/rules/posture-sweep.md`, *A
  // negative assertion over a whole rendered artifact*).
  const status = (refused.details ?? "")
    .split("\n")
    .filter((line) => line.includes(tracked));
  expect(status).toHaveLength(1);
  expect(status[0]).toContain(`${tracked} (M)`);
  expect(status[0]).not.toContain(`"`);
});

it("the clean-tree gate reads a rename's origin field as its origin, not as a second status line", async () => {
  const gate = named("clean-tree");
  const from = "src/old name.ts";
  await write(from, `export const widget = "renamed";\n`);
  const span = commitAll("build: the tick's whole output");
  const ctx = ctxFor(span, { phaseName: "build", entry: assigned("MINE") });
  expect(await gate.run(ctx)).toMatchObject({ ok: true });

  // `-z` spends a second record on where a rename came from, and that record
  // carries no status code — read as one it becomes a line of its own.
  const to = "src/new name.ts";
  git(repo, ["mv", from, to]);
  const refused: GateResult = await gate.run(ctx);

  expect(refused.ok).toBe(false);
  expect(refused.message).toContain("1 path(s) left uncommitted");
  expect(refused.details).toBe(`${to} (R)`);
});

it("the clean-tree gate takes its status records from the engine rather than spawning git", async () => {
  // The engine's decode, wrapped to count calls and to answer with a listing
  // no `git status` on this tree could produce. A gate running its own
  // `git status` would see the clean tree beneath and pass.
  const calls: string[] = [];
  const planted = [
    { code: " M", path: "spec/a page.md" },
    { code: "??", path: "src/a widget.ts" },
    { code: "??", path: "scratch/stray.txt" },
  ];
  const wired: GateEngine = {
    pendingGate,
    readGatedQueue,
    parsePendingQueue,
    loadModuleDefault,
    git: {
      readFileAtRef,
      isAncestor,
      statusRecords: async (cwd: string) => {
        calls.push(cwd);
        // Vacuity pin on the seam: the real decode runs and agrees the tree
        // is clean, so every path named below came off the injected value.
        expect(await statusRecords(cwd)).toEqual([]);
        return planted;
      },
    },
  };
  const gate = harnessGates({
    phase,
    declaration,
    engine: wired,
    putDown,
    declared: [],
  }).find(
    (g) => g.name === "clean-tree",
  );
  if (!gate) throw new Error(`the package's set has no gate named "clean-tree"`);

  await write("src/widget.ts", `export const widget = "shipped";\n`);
  const span = commitAll("build: the tick's whole output");
  const ctx = ctxFor(span, { phaseName: "build", entry: assigned("MINE") });

  const refused: GateResult = await gate.run(ctx);

  // Asked once, for the worktree the engine reported on the context.
  expect(calls).toEqual([repo]);
  expect(refused.ok).toBe(false);
  // The verdict stays the gate's: a tracked edit is residue wherever it
  // sits, an untracked file inside the fence is the tick's, and one outside
  // it is not.
  expect(refused.details).toBe("spec/a page.md (M)\nsrc/a widget.ts (??)");
});

/** A sha as every message this gate writes names one. */
const short = (sha: string): string => sha.slice(0, 7);

/**
 * The derive slice's state through the package's **own writer** — the one a
 * slice's tick writes this artifact with. A hand-authored JSON fixture here
 * would re-author, by the tester's hand, the vocabulary the gate's reader
 * decodes, which is the half of this seam worth holding
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
const writeState = (derivedThrough: string): void =>
  writePlanState(join(repo, STATE_ROOT), "plan-derive", { derivedThrough });

/**
 * The sweep slice's state, same writer — the stamp, the rotation it stands
 * under, and the retired-claim cursor that moves on its own ahead of it, all
 * in the one slice's own file (`spec/harness.md`, *Plan state as declared
 * state*).
 *
 * The rotation and the retired-claim cursor ride the same write because they
 * are the same file and the same writer: a case about a cursor stamped under
 * an open rotation, or about a retired-claim cursor stepped somewhere, cannot
 * hand the gate a state the slice's own writer never accepted.
 *
 * The retired-claim cursor is left out where a case does not name one, which
 * is the artifact a sweep that has searched nothing past its stamp writes —
 * absence is its declared state, not a field the writer fills.
 */
const writeSweepState = (
  sweptThrough: string,
  rotation: PlanStateWriteOf<"plan-sweep">["rotation"] = { kind: "closed" },
  retiredThrough?: string,
): void =>
  writePlanState(join(repo, STATE_ROOT), "plan-sweep", {
    sweptThrough,
    rotation,
    ...(retiredThrough === undefined ? {} : { retiredThrough }),
  });

/** Every lane's drained-run stamp as the inbox slice's own writer takes them. */
type LaneStamps = NonNullable<PlanStateWriteOf<"plan-inbox">["drainedRuns"]>;

/**
 * The inbox slice's state, same writer — plan state that holds **no cursor**,
 * so a commit carrying it alone is judged on the slice's own rule and on
 * nothing the ancestry probe reads.
 */
const writeInboxState = (
  drainedRuns: LaneStamps = { lint: { run: "17", titles: [] } },
): void =>
  writePlanState(join(repo, STATE_ROOT), "plan-inbox", { drainedRuns });

/**
 * A real commit the gated branch cannot reach — what a cursor stepped
 * sideways names. Called on a clean tree, so nothing of the case's own rides
 * across with the checkout.
 */
async function offHistory(): Promise<string> {
  const branch = git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]);
  git(repo, ["checkout", "-q", "-b", "off-history"]);
  await write("src/side.ts", `export const side = true;\n`);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "side: a commit this branch never sees"]);
  const sha = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", branch]);
  return sha;
}

/**
 * The tree a history rewrite leaves behind: a fork point both lines hold, two
 * commits on the line the tip abandoned, and the tip's own line past the
 * fork.
 *
 * A cursor left at `orphan` is the state no step can repair — every value on
 * the tip's history fails a descendant read against it — so the bound the
 * gate gives way to is `forked`, and `earlier` and `past` are the two sides
 * of it (`spec/harness.md`, *The gates the discipline needs*).
 *
 * Real commits on a real branch rather than a fixture's idea of one: what the
 * gate reads is git's ancestry, so the fork has to be git's
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
async function abandonedLine(): Promise<{
  /** An ancestor of the bound — the repo's own first commit. */
  readonly earlier: string;
  /** The last commit both lines hold: the bound a repair may take. */
  readonly forked: string;
  /** The first commit of the abandoned line, behind the value the cursor holds. */
  readonly orphanFirst: string;
  /** The value the cursor was left at when the rewrite moved the tip. */
  readonly orphan: string;
  /** A commit on the tip's own line, past the bound. */
  readonly past: string;
}> {
  const earlier = git(repo, ["rev-parse", "HEAD"]);
  await write("src/shared.ts", `export const shared = 1;\n`);
  const forked = commitAll("build: the last commit both lines hold").commitSha;

  const branch = git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]);
  git(repo, ["checkout", "-q", "-b", "abandoned"]);
  await write("src/side.ts", `export const side = 1;\n`);
  const orphanFirst = commitAll("side: the first commit the rewrite left behind").commitSha;
  await write("src/side.ts", `export const side = 2;\n`);
  const orphan = commitAll("side: the value the cursor was left at").commitSha;
  git(repo, ["checkout", "-q", branch]);

  await write("src/widget.ts", `export const widget = "rewritten";\n`);
  const past = commitAll("build: the line the rewrite put the tip on").commitSha;
  return { earlier, forked, orphanFirst, orphan, past };
}

/**
 * The slice-state gate, and the state paths it keys the package's slices on —
 * derive's file for `derivedThrough`, sweep's for `sweptThrough` and the
 * retired-claim cursor beside it, the inbox's for the lane stamps that hold
 * no cursor at all (`harness/planState.ts`, `JUDGED_SLICES`).
 */
const sliceState = (): Gate => named("slice-state");
const STATE_PATH = planStatePath(STATE_ROOT, "plan-derive");
const SWEEP_STATE_PATH = planStatePath(STATE_ROOT, "plan-sweep");
const INBOX_STATE_PATH = planStatePath(STATE_ROOT, "plan-inbox");

it("the slice-state gate refuses a plan commit whose derive cursor is not an ancestor of the tip", async () => {
  const stray = await offHistory();
  const reachable = git(repo, ["rev-parse", "HEAD"]);

  // A cursor the commit does reach, first: the same gate on the same repo
  // rules green, so the refusal below is the ancestry probe and not a gate
  // that refuses every plan state it is handed.
  writeState(reachable);
  const within = commitAll("plan: a cursor inside the commit's own history");
  expect(within.touchedPaths).toContain(STATE_PATH);
  const passed = await sliceState().run(ctxFor(within, { phaseName: "plan-derive" }));
  expect(passed).toMatchObject({ ok: true });
  expect(passed.skipped).toBeUndefined();

  writeState(stray);
  const span = commitAll("plan: a cursor stepped onto a sha this history has not got");
  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(refused.ok).toBe(false);
  // Both shas, because the fix is a cursor value and the tip is what bounds it.
  expect(refused.details).toContain(
    `derivedThrough ${short(stray)} is not an ancestor of the gated commit ${short(span.commitSha)}`,
  );
});

it("the slice-state gate refuses a plan commit whose derive cursor is not a descendant of its pre-commit value", async () => {
  const first = git(repo, ["rev-parse", "HEAD"]);
  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a second commit to step the cursor over").commitSha;

  writeState(second);
  const ahead = commitAll("plan: derive through the tip");
  const passed = await sliceState().run(ctxFor(ahead, { phaseName: "plan-derive" }));
  expect(passed).toMatchObject({ ok: true });
  expect(passed.skipped).toBeUndefined();

  // Backwards onto a commit the tick had already derived through. Still an
  // ancestor of the tip, so only the pre-commit half can catch it.
  writeState(first);
  const span = commitAll("plan: step the cursor back over derived history");
  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(
    `derivedThrough ${short(second)} -> ${short(first)} is not a step forward`,
  );
  // The one half that could fire did; the tip half agrees the cursor is reachable.
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).not.toContain("is not an ancestor of the gated commit");
});

it("the slice-state gate passes a plan commit that steps its derive cursor forward within its own history", async () => {
  const first = git(repo, ["rev-parse", "HEAD"]);
  writeState(first);
  const stamped = commitAll("plan: stamp the first cursor");
  expect(await sliceState().run(ctxFor(stamped, { phaseName: "plan-derive" }))).toMatchObject({
    ok: true,
  });

  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a commit for the cursor to step over").commitSha;
  writeState(second);
  const span = commitAll("plan: step the derive cursor over the commit it derived");
  // Vacuity pin: the gate only judges a cursor the span actually carries.
  expect(span.touchedPaths).toContain(STATE_PATH);

  const passed = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(passed.ok).toBe(true);
  // Judged, not skipped, and naming both ends of the step it read — which is
  // the arm a commit with no pre-commit value never reaches.
  expect(passed.skipped).toBeUndefined();
  expect(passed.message).toContain(`${short(first)} -> ${short(second)}`);
});

/**
 * The commit a cursor the tip's history abandoned is repaired by: the value
 * the tick read is on no line the gated commit reaches, so there is no
 * forward to step from, and the bound the gate reads instead is the merge-base
 * of that value and the tip (`spec/harness.md`, *The gates the discipline
 * needs*). A gate holding such a move to the forward leg alone refuses every
 * value a tick could write, and the slice reverts on every tick it runs until
 * an operator resets the file.
 *
 * Judged by two ancestry probes rather than a merge-base sha: a value an
 * ancestor of both ends is an ancestor of their base, which is the read the
 * assertions below pin against git's own answer.
 */
it("the slice-state gate admits a cursor repaired to the merge-base of a value the tip's history abandoned and the tip", async () => {
  const line = await abandonedLine();

  // The step-forward case on this very tree first, so the green below is the
  // repair leg and not a gate that passes whatever it is handed.
  writeState(line.forked);
  const forward = commitAll("plan: stamp the cursor at the fork point");
  writeState(line.past);
  const stepped = commitAll("plan: step the cursor over the tip's own line");
  expect(
    await sliceState().run(ctxFor(stepped, { phaseName: "plan-derive" })),
  ).toMatchObject({ ok: true });
  expect(forward.commitSha).toBe(stepped.baseSha);

  writeState(line.orphan);
  const left = commitAll("plan: the cursor a rewrite left off the tip");
  writeState(line.forked);
  const span = commitAll("plan: repair the cursor to the merge-base");

  // Vacuity: the value the tick read is the abandoned one, the gate judges
  // the move this span carries, and the repair is the sha git calls the base.
  expect(span.baseSha).toBe(left.commitSha);
  expect(span.touchedPaths).toContain(STATE_PATH);
  expect(await isAncestor(repo, line.orphan, span.commitSha)).toBe(false);
  expect(git(repo, ["merge-base", line.orphan, span.commitSha])).toBe(line.forked);

  const passed = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(passed.ok).toBe(true);
  expect(passed.skipped).toBeUndefined();
});

/**
 * The bound is the base **or anything behind it**: every commit past that sha
 * is one the cursor never covered, and a value behind it only re-opens a span
 * some tick already read. Re-deriving is a cost; skipping is a defect
 * (`spec/harness.md`, *The gates the discipline needs*).
 */
it("the slice-state gate admits a cursor repaired to an ancestor of that merge-base", async () => {
  const line = await abandonedLine();

  writeState(line.orphan);
  commitAll("plan: the cursor a rewrite left off the tip");
  writeState(line.earlier);
  const span = commitAll("plan: repair the cursor behind the merge-base");

  // Vacuity: the repair really is behind the bound, and the bound really is
  // the base of the two lines.
  expect(git(repo, ["merge-base", line.orphan, span.commitSha])).toBe(line.forked);
  expect(await isAncestor(repo, line.earlier, line.forked)).toBe(true);
  expect(line.earlier).not.toBe(line.forked);

  const passed = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(passed.ok).toBe(true);
  expect(passed.skipped).toBeUndefined();
});

/**
 * And the bound is a bound: a repair past the base steps the slice over
 * commits no tick derived, which is the silent failure the forward leg exists
 * to catch wearing a repair's clothes. The refusal names the bound, because
 * the value to write is what the tick is missing.
 */
it("the slice-state refusal over a repair past that merge-base names the merge-base as the bound", async () => {
  const line = await abandonedLine();

  writeState(line.orphan);
  commitAll("plan: the cursor a rewrite left off the tip");
  writeState(line.past);
  const span = commitAll("plan: repair the cursor past the merge-base");

  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(
    `derivedThrough ${short(line.orphan)} -> ${short(line.past)} is no repair the bound admits: the gated commit ${short(span.commitSha)} does not hold ${short(line.orphan)}, so the bound is the merge-base of ${short(line.orphan)} and ${short(span.commitSha)}`,
  );
  // The one half that could fire did: the value is on the gated commit's own
  // history, so only the bound can catch it.
  expect(await isAncestor(repo, line.past, span.commitSha)).toBe(true);
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).not.toContain("is not an ancestor of the gated commit");
});

/**
 * A repair is not the step the bound normally reads, and the verdict says
 * which it judged: a green line reading as a step forward would have the gate
 * narrating a move nobody made (`.claude/rules/engine-boundary.md`, *Told,
 * not inferred*).
 */
it("the slice-state verdict names an admitted repair from an abandoned value as a repair", async () => {
  const line = await abandonedLine();

  // The ordinary step's own verdict, for the one word that separates them.
  writeState(line.forked);
  commitAll("plan: stamp the cursor at the fork point");
  writeState(line.past);
  const stepped = commitAll("plan: step the cursor over the tip's own line");
  const forward = await sliceState().run(ctxFor(stepped, { phaseName: "plan-derive" }));
  expect(forward.message).toContain(`${short(line.forked)} -> ${short(line.past)}`);
  expect(forward.message).not.toContain("as a repair");

  writeState(line.orphan);
  commitAll("plan: the cursor a rewrite left off the tip");
  writeState(line.forked);
  const span = commitAll("plan: repair the cursor to the merge-base");

  const passed = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(passed.ok).toBe(true);
  expect(passed.message).toContain(
    `derivedThrough ${short(line.orphan)} -> ${short(line.forked)} as a repair, the gated commit's history holding no ${short(line.orphan)}`,
  );
});

/**
 * The repair leg is a bound, never a licence: a value the gated commit cannot
 * reach is refused by the ancestor half whatever it was repairing from, which
 * is the half no abandoned value relaxes.
 */
it("the slice-state gate refuses a repaired cursor the gated commit's history does not hold", async () => {
  const line = await abandonedLine();

  writeState(line.orphan);
  commitAll("plan: the cursor a rewrite left off the tip");
  writeState(line.orphanFirst);
  const span = commitAll("plan: repair the cursor back along the abandoned line");

  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(
    `derivedThrough ${short(line.orphanFirst)} is not an ancestor of the gated commit ${short(span.commitSha)}`,
  );
  // Vacuity on the arm: the value really is on the abandoned line, behind the
  // value the tick read, so it is a repair and not a step.
  expect(await isAncestor(repo, line.orphanFirst, line.orphan)).toBe(true);
});

/**
 * And the forward leg still holds where the value the tick read is on the
 * gated commit's own history: that is the step the bound reads, and a gate
 * that reached for the repair bound there would admit every value behind the
 * cursor as a repair of a line nothing had abandoned.
 */
it("the slice-state gate refuses a cursor stepped back from a pre-commit value the tip's history holds", async () => {
  const line = await abandonedLine();

  writeState(line.past);
  const ahead = commitAll("plan: stamp the cursor at the tip's own line");
  writeState(line.forked);
  const span = commitAll("plan: step the cursor back over derived history");

  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-derive" }));

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(
    `derivedThrough ${short(line.past)} -> ${short(line.forked)} is not a step forward`,
  );
  // The fact that separates this from a repair: the value the tick read is on
  // the gated commit's own history, so the bound has a forward to read.
  expect(await isAncestor(repo, line.past, span.commitSha)).toBe(true);
  expect(ahead.commitSha).toBe(span.baseSha);
  expect(refused.details).not.toContain("is no repair the bound admits");
});

it("a plan commit touching no judged slice's state file is skipped by the slice-state gate", async () => {
  // A judged run first, so the skip below is the untouched artifact's verdict
  // and not a gate that never rules on anything.
  writeState(git(repo, ["rev-parse", "HEAD"]));
  const judged = await sliceState().run(
    ctxFor(commitAll("plan: stamp the cursor"), { phaseName: "plan-derive" }),
  );
  expect(judged).toMatchObject({ ok: true });
  expect(judged.skipped).toBeUndefined();

  await write("src/widget.ts", `export const widget = "shipped";\n`);
  const span = commitAll("build: ship the work, write no plan state");
  expect(span.touchedPaths).not.toContain(STATE_PATH);
  expect(span.touchedPaths).not.toContain(SWEEP_STATE_PATH);
  expect(span.touchedPaths).not.toContain(INBOX_STATE_PATH);

  const skipped = await sliceState().run(
    ctxFor(span, { phaseName: "build", entry: assigned("MINE") }),
  );

  // Vacuous by design, and spelled: the plan state the commit did not touch
  // still holds whatever the commit that wrote it was held to.
  expect(skipped.ok).toBe(true);
  expect(skipped.skipped).toBe(
    "no judged slice's state file is in the gated span",
  );
  expect(skipped.message).toContain("moves nothing this gate holds");

  // And the skip is the path's verdict rather than a slice's: the inbox's
  // file holds no cursor, and a commit carrying it alone is still judged —
  // on the one rule that slice states about itself.
  writeInboxState();
  const sibling = commitAll("plan: stamp the inbox's drained run alone");
  expect(sibling.touchedPaths).toContain(INBOX_STATE_PATH);
  expect(sibling.touchedPaths).not.toContain(STATE_PATH);
  expect(sibling.touchedPaths).not.toContain(SWEEP_STATE_PATH);

  const elsewhere = await sliceState().run(
    ctxFor(sibling, { phaseName: "plan-inbox" }),
  );
  expect(elsewhere.ok).toBe(true);
  expect(elsewhere.skipped).toBeUndefined();
});

it("the slice-state gate skips a state root resolved outside the repository", async () => {
  // A commit that genuinely carries a judged slice's state: read against the
  // repo's own state root, the same span is judged.
  writeState(git(repo, ["rev-parse", "HEAD"]));
  const span = commitAll("plan: stamp the cursor beside a relocated state root");
  expect(span.touchedPaths).toContain(STATE_PATH);
  const judged = await sliceState().run(
    ctxFor(span, { phaseName: "plan-derive" }),
  );
  expect(judged).toMatchObject({ ok: true });
  expect(judged.skipped).toBeUndefined();
  expect(judged.message).toContain("derivedThrough");

  // The offset the engine reports for a state root outside the repo: absent,
  // because no path in a commit's tree can address it.
  const relocated = { segments: ["..", "elsewhere", ".flume"] };
  expect(
    computeStateRootRel(repo, join(repo, ...relocated.segments)),
  ).toBeUndefined();

  const skipped = await sliceState().run(
    ctxFor(span, { phaseName: "plan-derive", stateRoot: relocated }),
  );

  // Same span, same cursor file in it, and still no judgement — the skip is
  // the reported offset's, spelled on the verdict. No path this commit
  // carries can address the state the gate holds, so there is no cursor here
  // to rule on.
  expect(skipped.ok).toBe(true);
  expect(skipped.skipped).toBe(
    "no commit can carry the plan state under a relocated state root",
  );
  expect(skipped.message).toBe("the state root is outside the repository");
});

/**
 * The inbox's lane stamps, held to the one thing its own file says about a
 * move: a lane the slice has drained stays drained. No cursor rides this
 * file, so the ancestry halves are not reached and the rule is the whole
 * verdict (`harness/planState.ts`, `JUDGED_SLICES`).
 */
it("a plan commit that stamps a new lane beside a standing one is not refused", async () => {
  writeInboxState({ lint: { run: "17", titles: ["a lint title"] } });
  const standing = commitAll("plan: stamp the lane this slice drained");
  // Vacuity pin: the base really carries the lane the commit below stands a
  // second one beside, so the pair is a real move and not a first write.
  expect(standing.touchedPaths).toContain(INBOX_STATE_PATH);
  expect(
    await sliceState().run(ctxFor(standing, { phaseName: "plan-inbox" })),
  ).toMatchObject({ ok: true });

  // A second lane drained this tick, the first copied forward, and the first
  // advanced to a later run: each keeps every lane the base stamped.
  writeInboxState({
    lint: { run: "17", titles: ["a lint title"] },
    e2e: { run: "5", titles: [] },
  });
  const beside = commitAll("plan: drain a second lane, copy the first forward");
  expect(
    await sliceState().run(ctxFor(beside, { phaseName: "plan-inbox" })),
  ).toMatchObject({ ok: true });

  writeInboxState({
    lint: { run: "23", titles: [] },
    e2e: { run: "5", titles: [] },
  });
  const advanced = commitAll("plan: drain the first lane's later run");
  expect(
    await sliceState().run(ctxFor(advanced, { phaseName: "plan-inbox" })),
  ).toMatchObject({ ok: true });
});

it("the slice-state gate refuses a plan commit that drops a lane's drained-run stamp", async () => {
  writeInboxState({
    lint: { run: "17", titles: ["a lint title"] },
    e2e: { run: "5", titles: [] },
  });
  const standing = commitAll("plan: stamp the two lanes this slice drained");
  expect(standing.touchedPaths).toContain(INBOX_STATE_PATH);
  const passed = await sliceState().run(
    ctxFor(standing, { phaseName: "plan-inbox" }),
  );
  // Judged, not skipped — so the refusal below is the slice's own rule and
  // not a gate that refuses every inbox state it is handed.
  expect(passed).toMatchObject({ ok: true });
  expect(passed.skipped).toBeUndefined();

  // The lane the tick did not drain, not copied forward. Nothing about the
  // file says it was ever drained after this, so the slice wakes back into
  // the run it already filed.
  writeInboxState({ e2e: { run: "5", titles: [] } });
  const span = commitAll("plan: rewrite the stamp file without the lane it drained");

  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-inbox" }));

  expect(refused.ok).toBe(false);
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).toContain("plan-inbox state at");
  expect(refused.details).toContain("1 lane(s) (lint)");
});

/**
 * The refusal's **headline**, read over the one case whose every clause comes
 * off a slice's own rule: it says what this gate checks itself and how many
 * clauses ride under it, and each rule's wording reaches the tick through the
 * detail lines alone. A headline rostering the rules is the second copy the
 * next rule forgets to join (`.claude/rules/engineering.md`, *Derived state
 * is computed, never restated beside its source*).
 *
 * The negative reads the headline and nothing around it — one line this gate
 * composed, which is the arm the case is about — never the verdict, whose
 * details quote a slice's rule on purpose. The roster is read off
 * `JUDGED_SLICES` rather than spelled here, so a fourth slice widens this
 * case by joining that list.
 */
it("the slice-state gate's refusal over a dropped lane stamp names no slice's own rule in its headline", async () => {
  writeInboxState({
    lint: { run: "17", titles: ["a lint title"] },
    e2e: { run: "5", titles: [] },
  });
  commitAll("plan: stamp the two lanes this slice drained");

  writeInboxState({ e2e: { run: "5", titles: [] } });
  const span = commitAll("plan: rewrite the stamp file without the lane it drained");
  const refused = await sliceState().run(
    ctxFor(span, { phaseName: "plan-inbox" }),
  );

  // Vacuity pin: the clause under the headline really is the inbox slice's
  // own rule firing, so the headline below is read over a refusal that has a
  // rule to have rostered.
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("1 lane(s) (lint)");

  const headline = refused.message;
  expect(headline).toContain("1 plan-state problem(s)");
  expect(headline).toContain("cursor");
  for (const slice of JUDGED_SLICES) {
    expect(headline).not.toContain(slice);
    expect(headline).not.toContain(slice.replace(/^plan-/, ""));
  }
});

/**
 * The sweep cursor, held to the same two halves as derive's — the bound the
 * gate's name now states over every cursor the package declares, rather than
 * over the one field it used to read (`spec/harness.md`, *The gates the
 * discipline needs*).
 *
 * Both cases key on sweep's own file, written through the package's own
 * writer, so nothing here re-authors what "sweep stamped its cursor" looks
 * like on disk.
 */
it("a plan commit whose sweptThrough is not an ancestor of the commit is refused", async () => {
  const stray = await offHistory();
  const reachable = git(repo, ["rev-parse", "HEAD"]);

  // A cursor the commit does reach, first: the same gate on the same repo
  // rules green over sweep's file, so the refusal below is the ancestry probe
  // and not a gate that refuses every sweep state it is handed.
  writeSweepState(reachable);
  const within = commitAll("plan: a sweep cursor inside the commit's own history");
  expect(within.touchedPaths).toContain(SWEEP_STATE_PATH);
  const passed = await sliceState().run(ctxFor(within, { phaseName: "plan-sweep" }));
  expect(passed).toMatchObject({ ok: true });
  expect(passed.skipped).toBeUndefined();

  writeSweepState(stray);
  const span = commitAll("plan: a sweep cursor stepped onto a sha this history has not got");
  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  // Named by its own field, because the fix is that cursor's value and the
  // message is what says which slice's file to repair.
  expect(refused.details).toContain(
    `sweptThrough ${short(stray)} is not an ancestor of the gated commit ${short(span.commitSha)}`,
  );
});

it("a plan commit whose sweptThrough is not a descendant of its pre-commit value is refused", async () => {
  const first = git(repo, ["rev-parse", "HEAD"]);
  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a second commit for the sweep to stamp past").commitSha;

  writeSweepState(second);
  const ahead = commitAll("plan: sweep through the tip");
  const passed = await sliceState().run(ctxFor(ahead, { phaseName: "plan-sweep" }));
  expect(passed).toMatchObject({ ok: true });
  expect(passed.skipped).toBeUndefined();

  // Backwards onto a commit the rotation had already been drawn past. Still
  // an ancestor of the tip, so only the pre-commit half can catch it.
  writeSweepState(first);
  const span = commitAll("plan: step the sweep cursor back over swept history");
  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(
    `sweptThrough ${short(second)} -> ${short(first)} is not a step forward`,
  );
  // The one half that could fire did; the tip half agrees the cursor is reachable.
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).not.toContain("is not an ancestor of the gated commit");
});

/**
 * The retired-claim cursor, held to the same two halves as the stamp beside
 * it. It is optional on the sweep's own schema — absent reads as the stamp —
 * and it moves on its own tick, which is exactly what left it out of the
 * table the gate's ancestry check reads; a cursor the gate never sees lands
 * green off-line or stepped back, and the next tick draws its delta from a
 * sha the tree cannot order (`spec/harness.md`, *The gates the discipline
 * needs*).
 *
 * Each case writes sweep's file through the package's own writer, so nothing
 * here re-authors what a searching sweep's state looks like on disk.
 */
it("the slice-state gate refuses a plan commit whose retired-claim cursor is not an ancestor of the tip", async () => {
  const stray = await offHistory();
  const reachable = git(repo, ["rev-parse", "HEAD"]);

  // A retired-claim cursor the commit does reach, first: the same gate over
  // the same file rules green, so the refusal below is the ancestry probe and
  // not a gate that refuses every searching sweep state it is handed.
  writeSweepState(reachable, { kind: "closed" }, reachable);
  const within = commitAll("plan: a retired-claim cursor inside the commit's own history");
  expect(within.touchedPaths).toContain(SWEEP_STATE_PATH);
  const passed = await sliceState().run(ctxFor(within, { phaseName: "plan-sweep" }));
  expect(passed, passed.details ?? passed.message).toMatchObject({ ok: true });
  expect(passed.skipped).toBeUndefined();
  // Vacuity pin: the judged set really carried this cursor, so the arm below
  // is a bound that fired rather than a field the gate skips either way. No
  // pre-commit value — the base carries no sweep state at all — so the tip
  // half is the only one reached here.
  expect(passed.message).toContain(`retiredThrough ${short(reachable)},`);

  writeSweepState(reachable, { kind: "closed" }, stray);
  const span = commitAll("plan: a retired-claim cursor stepped onto a sha this history has not got");
  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  // Named by its own field, because the fix is that cursor's value and the
  // message is what says which field of which slice's file to repair.
  expect(refused.details).toContain(
    `retiredThrough ${short(stray)} is not an ancestor of the gated commit ${short(span.commitSha)}`,
  );
  // The stamp beside it never moved, so the one half that could fire did.
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
});

it("the slice-state gate refuses a plan commit whose retired-claim cursor is not a descendant of its pre-commit value", async () => {
  const first = git(repo, ["rev-parse", "HEAD"]);
  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a second commit for the retired-claim cursor to search past").commitSha;

  writeSweepState(first, { kind: "closed" }, second);
  const ahead = commitAll("plan: search the claims the locus retired through the tip");
  const passed = await sliceState().run(ctxFor(ahead, { phaseName: "plan-sweep" }));
  expect(passed, passed.details ?? passed.message).toMatchObject({ ok: true });
  expect(passed.skipped).toBeUndefined();

  // Backwards onto a commit whose retired claims this rotation had already
  // searched the tree for. Still an ancestor of the tip, so only the
  // pre-commit half can catch it — and the cursor is present at both ends, so
  // the slice's own drop rule is not what fires either.
  writeSweepState(first, { kind: "closed" }, first);
  const span = commitAll("plan: step the retired-claim cursor back over searched history");
  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(
    `retiredThrough ${short(second)} -> ${short(first)} is not a step forward`,
  );
  // The one half that could fire did; the tip half agrees the cursor is reachable.
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).not.toContain("is not an ancestor of the gated commit");
});

it("the slice-state gate passes a plan commit whose sweep state carries no retired-claim cursor at either end", async () => {
  const first = git(repo, ["rev-parse", "HEAD"]);
  writeSweepState(first);
  const stamped = commitAll("plan: stamp the sweep cursor, nothing searched past it");
  // Vacuity pin: the base really carries sweep's state, so the pair below is
  // a move this gate judged and not a first write it had no base for.
  expect(stamped.touchedPaths).toContain(SWEEP_STATE_PATH);
  expect(
    await sliceState().run(ctxFor(stamped, { phaseName: "plan-sweep" })),
  ).toMatchObject({ ok: true });

  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a commit for the sweep to stamp past").commitSha;
  writeSweepState(second);
  const span = commitAll("plan: close over the tip, still searching nothing past the stamp");

  const passed = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(passed.ok).toBe(true);
  // Judged, not skipped, and the stamp's own step is the whole judgement: a
  // cursor the commit's state does not carry names no git object, so it is a
  // cursor with no step rather than a slice the gate stops reading. Read as
  // the one line this gate composed, so the absent cursor is proven absent
  // from the judged set rather than from whatever else a verdict quotes.
  expect(passed.skipped).toBeUndefined();
  expect(passed.message).toBe(
    `plan-sweep within its own rules; sweptThrough ${short(first)} -> ${short(second)}, within ${short(span.commitSha)}`,
  );
});

/**
 * The sweep's third half: its own state at the commit has to allow the step.
 * A rotation stands open over the frontier the *old* stamp drew, and its
 * covered set is settled for that window — so a tick that moves the stamp
 * while the rotation is still open throws away the coverage nobody re-derives
 * (`spec/harness.md`, *The gates the discipline needs*).
 */
it("a plan commit moving sweptThrough while its rotation is open is refused", async () => {
  const first = git(repo, ["rev-parse", "HEAD"]);
  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a commit for the sweep to stamp past").commitSha;

  // A rotation armed over the first stamp, cursor unchanged: a real sweep
  // tick, and green — the rule is about moving the stamp, not about holding
  // an open rotation, so this arm proves the gate is not refusing the latter.
  writeSweepState(first, { kind: "open", covered: ["src/widget.ts"] });
  const armed = commitAll("plan: arm a rotation over the frontier at the stamp");
  expect(armed.touchedPaths).toContain(SWEEP_STATE_PATH);
  const opened = await sliceState().run(ctxFor(armed, { phaseName: "plan-sweep" }));
  expect(opened).toMatchObject({ ok: true });
  expect(opened.skipped).toBeUndefined();

  // Same open rotation, stamp stepped forward over history the commit does
  // carry: both ancestry halves agree, and only the slice's own rule can
  // catch it.
  writeSweepState(second, { kind: "open", covered: ["src/widget.ts"] });
  const span = commitAll("plan: stamp the sweep cursor with the rotation still open");
  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).toContain(
    `plan-sweep state at ${short(span.commitSha)} is not a move its own invariants allow`,
  );
  expect(refused.details).toContain(
    "sweptThrough moved while the rotation it stamps under is still open",
  );
  // The two ancestry halves are not what fired: the step itself was sound.
  expect(refused.details).not.toContain("is not an ancestor of the gated commit");
  expect(refused.details).not.toContain("is not a step forward");
});

/**
 * The same move on the tick that closes the rotation — the one tick the sweep
 * stamps on. Derive's cursor beside it, declaring no such rule and held to
 * the ancestry bound alone, so the rule is read off the cursor rather than
 * applied to whichever field the gate happens to be judging.
 */
it("a plan commit moving sweptThrough on the tick that closes its rotation is allowed", async () => {
  const first = git(repo, ["rev-parse", "HEAD"]);
  writeSweepState(first, { kind: "open", covered: ["src/widget.ts"] });
  writeState(first);
  const stamped = commitAll("plan: stamp both cursors, sweep mid-rotation");
  // Vacuity pin: both files ride the span, so both cursors have a pre-commit
  // value for the move below to be judged against.
  expect(stamped.touchedPaths).toContain(SWEEP_STATE_PATH);
  expect(stamped.touchedPaths).toContain(STATE_PATH);
  expect(await sliceState().run(ctxFor(stamped, { phaseName: "plan-sweep" }))).toMatchObject({
    ok: true,
  });

  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a commit for both cursors to step over").commitSha;
  writeSweepState(second, { kind: "closed" });
  writeState(second);
  const span = commitAll("plan: close the rotation and stamp both cursors at the tip");

  const passed = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(passed.ok).toBe(true);
  // Judged, not skipped, and naming both steps it read.
  expect(passed.skipped).toBeUndefined();
  expect(passed.message).toContain(
    `sweptThrough ${short(first)} -> ${short(second)}`,
  );
  expect(passed.message).toContain(
    `derivedThrough ${short(first)} -> ${short(second)}`,
  );
});

/**
 * The rotation's own arming tick, and the arm a rule keyed on a **changed
 * cursor value** could never have reached: the stamp stands still while the
 * slice rewrites its own state to open a rotation over the frontier that
 * stamp already drew (`spec/harness.md`, *The frontier is read off git*).
 *
 * Read as a rule over the pair rather than over the step, so the tick that
 * opens a rotation is green and the tick that drops what one covered is not.
 */
it("a plan commit that arms a rotation over an unchanged stamp is not refused", async () => {
  const stamp = git(repo, ["rev-parse", "HEAD"]);

  writeSweepState(stamp, { kind: "closed" });
  const quiet = commitAll("plan: a closed rotation, stamped at the tip");
  // Vacuity pin: the span carries sweep's file, so the commit below has a
  // pre-commit rotation to be judged against.
  expect(quiet.touchedPaths).toContain(SWEEP_STATE_PATH);
  expect(
    await sliceState().run(ctxFor(quiet, { phaseName: "plan-sweep" })),
  ).toMatchObject({ ok: true });

  writeSweepState(stamp, { kind: "open", covered: [] });
  const armed = commitAll("plan: arm a rotation over the frontier at the stamp");

  const passed = await sliceState().run(ctxFor(armed, { phaseName: "plan-sweep" }));

  expect(passed.ok).toBe(true);
  // Judged, not skipped: the file was read at both refs and the rules ruled.
  expect(passed.skipped).toBeUndefined();
  expect(passed.message).toContain("plan-sweep within its own rules");
});

/**
 * Coverage is settled for the window, and the cursor holds none of it: a tick
 * that re-draws an open rotation without a neighborhood it already swept
 * moves nothing either ancestry half can see, and the next tick re-sweeps
 * what was paid for while reading as a smaller frontier (`spec/harness.md`,
 * *A neighborhood is a frontier module read with its immediate imports*).
 */
it("a plan commit that drops a module from an open rotation's covered set is refused", async () => {
  const stamp = git(repo, ["rev-parse", "HEAD"]);

  writeSweepState(stamp, {
    kind: "open",
    covered: ["src/widget.ts", "src/other.ts"],
  });
  const opened = commitAll("plan: arm a rotation with two neighborhoods covered");
  expect(opened.touchedPaths).toContain(SWEEP_STATE_PATH);
  expect(
    await sliceState().run(ctxFor(opened, { phaseName: "plan-sweep" })),
  ).toMatchObject({ ok: true });

  // Coverage growing under the same stamp is the sweep's ordinary tick, and
  // green — so the refusal below is the shrink, not a gate refusing every
  // rewritten covered set.
  writeSweepState(stamp, {
    kind: "open",
    covered: ["src/widget.ts", "src/other.ts", "src/third.ts"],
  });
  const grew = commitAll("plan: sweep a third neighborhood into the same rotation");
  const green = await sliceState().run(ctxFor(grew, { phaseName: "plan-sweep" }));
  expect(green).toMatchObject({ ok: true });
  expect(green.skipped).toBeUndefined();

  writeSweepState(stamp, { kind: "open", covered: ["src/widget.ts", "src/third.ts"] });
  const span = commitAll("plan: re-draw the rotation without a module it had swept");

  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).toContain(
    `plan-sweep state at ${short(span.commitSha)} is not a move its own invariants allow`,
  );
  // Named, because the repair is putting that module back in the set.
  expect(refused.details).toContain("dropped 1 module(s) it had already swept");
  expect(refused.details).toContain("src/other.ts");
  // The cursor never moved, so neither ancestry half is what fired.
  expect(refused.details).not.toContain("is not an ancestor of the gated commit");
  expect(refused.details).not.toContain("is not a step forward");
});

/**
 * The same loss at its widest: an open rotation re-armed with nothing covered
 * reads, on every tick after, exactly like a rotation that has swept nothing
 * yet — which is the state the schema calls real.
 */
it("a plan commit that empties an open rotation's covered set is refused", async () => {
  const stamp = git(repo, ["rev-parse", "HEAD"]);

  writeSweepState(stamp, {
    kind: "open",
    covered: ["src/widget.ts", "src/other.ts"],
  });
  const opened = commitAll("plan: arm a rotation with two neighborhoods covered");
  expect(opened.touchedPaths).toContain(SWEEP_STATE_PATH);
  expect(
    await sliceState().run(ctxFor(opened, { phaseName: "plan-sweep" })),
  ).toMatchObject({ ok: true });

  writeSweepState(stamp, { kind: "open", covered: [] });
  const span = commitAll("plan: re-draw the open rotation with nothing covered");

  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).toContain("dropped 2 module(s) it had already swept");
  expect(refused.details).toContain("src/widget.ts, src/other.ts");
});

it("the slice-state gate judges two slices' cursors in one commit that moves them", async () => {
  const first = git(repo, ["rev-parse", "HEAD"]);
  writeState(first);
  writeSweepState(first);
  const stamped = commitAll("plan: stamp both cursors");
  // Vacuity pin: the span carries both files, so both arms below are reached.
  expect(stamped.touchedPaths).toContain(STATE_PATH);
  expect(stamped.touchedPaths).toContain(SWEEP_STATE_PATH);
  expect(await sliceState().run(ctxFor(stamped, { phaseName: "plan-derive" }))).toMatchObject({
    ok: true,
  });

  // One cursor stepped forward, the other sideways in the same commit: the
  // gate reports the one problem it found and names the field it is about.
  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a commit for a cursor to step over").commitSha;
  const stray = await offHistory();
  writeState(second);
  writeSweepState(stray);
  const span = commitAll("plan: step one cursor forward and one sideways");

  const refused = await sliceState().run(ctxFor(span, { phaseName: "plan-sweep" }));

  expect(refused.ok).toBe(false);
  expect((refused.details ?? "").split("\n")).toHaveLength(1);
  expect(refused.details).toContain(`sweptThrough ${short(stray)}`);
  expect(refused.details).not.toContain("derivedThrough");
});

it("the slice-state gate reports a base slice state it could not parse instead of throwing", async () => {
  // A judged pair first, over a base with no artifact at all: the same gate
  // on the same repo rules green without a verdict, so the one below is this
  // base's and not the gate's only answer.
  const first = git(repo, ["rev-parse", "HEAD"]);
  writeState(first);
  const stamped = commitAll("plan: stamp the first cursor");
  const judged = await sliceState().run(
    ctxFor(stamped, { phaseName: "plan-derive" }),
  );
  expect(judged, judged.details ?? judged.message).toMatchObject({ ok: true });
  expect(judged.verdict).toBeUndefined();

  // A hand edit left on trunk: the artifact is present and says nothing.
  await write(STATE_PATH, '{ "derivedThrough":\n');
  commitBase("plan: a base whose derive state does not parse");

  // A commit for the cursor to step over, which carries that base forward,
  // and the plan commit that stamps across it — the commit the wall reverted.
  await write("src/widget.ts", `export const widget = "second";\n`);
  const second = commitAll("build: a commit for the cursor to step over").commitSha;
  writeState(second);
  const span = commitAll("plan: stamp a cursor over the base it cannot read");
  // Vacuity pin: the gate judges only a state file the span carries.
  expect(span.touchedPaths).toContain(STATE_PATH);

  const verdict = await sliceState().run(
    ctxFor(span, { phaseName: "plan-derive" }),
  );

  expect(verdict, verdict.details ?? verdict.message).toMatchObject({ ok: true });
  // The cursor the commit carries was read and bounded by the tip — the half
  // that holds without the base.
  expect(verdict.message).toContain(`derivedThrough ${short(second)}`);
  // And the half that does not is stated, naming the artifact and its sha.
  expect(verdict.verdict).toBe("base-unreadable");
  expect(verdict.message).toContain(
    `${STATE_PATH} does not decode as JSON at ${short(span.baseSha)}`,
  );
});

it("the package's gates precede a consumer's declared gates for the same phase", async () => {
  const declared: Gate[] = [
    { name: "consumer:lint", when: "afterCommit", run: async () => ({ ok: true, message: "lint" }) },
    { name: "consumer:smoke", when: "afterMerge", run: async () => ({ ok: true, message: "smoke" }) },
  ];
  // Vacuity pin: an empty declaration would satisfy every ordering claim below.
  expect(declared.length).toBeGreaterThan(0);

  const set = gates(declared);
  const DISCIPLINE = [
    "records",
    "clean-tree",
    "pending-gate",
    "slice-state",
    "rails",
  ];
  expect(set.map((g) => g.name)).toEqual([
    ...DISCIPLINE,
    ...declared.map((g) => g.name),
  ]);
  // The consumer's own values, in order, after the package's own — not
  // copies, and not interleaved.
  expect(set.slice(DISCIPLINE.length)).toEqual(declared);

  // And the package's pending gate is wired to the consumer's declared
  // fence: an entry declaring a file build could never write is refused
  // here, at plan's own commit, rather than burning a build tick.
  const gate = named("pending-gate", declared);
  await writeQueue([queueEntry("IN-FENCE", { edit: "src/widget.ts" })]);
  const inFence = await gate.run(
    ctxFor(commitAll("plan: an entry inside build's fence"), {
      phaseName: "plan-derive",
    }),
  );
  expect(inFence).toMatchObject({ ok: true });

  await writeQueue([queueEntry("OUT-OF-FENCE", { edit: "docs/design.md" })]);
  const refused = await gate.run(
    ctxFor(commitAll("plan: an entry outside build's fence"), {
      phaseName: "plan-derive",
    }),
  );
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("OUT-OF-FENCE");
  expect(refused.details).toContain("docs/design.md");
});

/** One queued entry owed to the lane a case names. */
const laneEntry = (tag: string, lane: string): PendingEntry => ({
  ...queueEntry(tag),
  laneTests: [{ lane, title: "walls a path only that host refuses" }],
});

/** The lane names a declaration carries, as the gate's composition reads them. */
const laneNames = (decl: Declaration): string[] =>
  (decl.ci ?? []).map((lane) => lane.name);

/**
 * `laneTests[]` against the declared CI lanes (`spec/harness.md`, *The
 * judges*). The line is **owed** to its lane and closed by nothing else — the
 * judge reports the lane verbatim and the inbox slice reads findings per
 * declared lane — so a lane the declaration never carried is a line owed
 * forever: never green, never filed.
 *
 * The three cases are driven at the gate rather than at the schema, because
 * the claim is that two declared values meet: a declaration a consumer could
 * have written goes through the package's own schema, the factory composes the
 * extension from it, and the real pending gate parses a real queue file at a
 * real commit (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*).
 */
it("a laneTests[] line naming a lane the declaration's ci does not carry is refused", async () => {
  // Vacuity pin: the declaration carries a lane, so the refusal below is about
  // this name and not about an empty set — that case is the next one.
  expect(laneNames(withCiLane)).toEqual([CI_LANE.name]);

  await writeQueue([laneEntry("OWED-TO-NOBODY", "macos")]);
  const refused = await named("pending-gate", [], withCiLane).run(
    ctxFor(commitAll("plan: file a line owed to a lane nobody declared"), {
      phaseName: "plan-derive",
    }),
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("laneTests");
  expect(refused.details).toContain("macos");
  // And the operator is told which lanes there are, so the next tick does not
  // guess at the same refusal.
  expect(refused.details).toContain(CI_LANE.name);
});

it("a laneTests[] line is refused when the declaration carries no ci at all", async () => {
  // The lane named below is one another declaration does carry, so what this
  // case judges is the declaration rather than the spelling.
  expect(laneNames(declaration)).toEqual([]);
  expect(laneNames(withCiLane)).toContain(CI_LANE.name);

  await writeQueue([laneEntry("NO-LANE-AT-ALL", CI_LANE.name)]);
  const refused = await named("pending-gate").run(
    ctxFor(commitAll("plan: file a line under a declaration with no ci"), {
      phaseName: "plan-derive",
    }),
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("laneTests");
  expect(refused.details).toContain("no `ci`");
});

it("a laneTests[] line naming a declared CI lane parses", async () => {
  expect(laneNames(withCiLane)).toContain(CI_LANE.name);

  // Vacuity pin: the entry really carries a line, so the green below is a
  // verdict over a parsed `laneTests[]` rather than over an entry without one.
  const entry = laneEntry("OWED-TO-A-LANE", CI_LANE.name);
  expect(entry.laneTests).toHaveLength(1);

  await writeQueue([entry]);
  const passed = await named("pending-gate", [], withCiLane).run(
    ctxFor(commitAll("plan: file a line owed to a declared lane"), {
      phaseName: "plan-derive",
    }),
  );

  expect(passed).toMatchObject({ ok: true });
});

/**
 * The forest's depth cap, from the one place a package consumer can state it
 * to the three reads that have to agree about it (`spec/harness.md`, *What a
 * consumer declares*).
 *
 * A chain of parents, each pairing legal (`PARENT_KINDS`,
 * `src/PendingSchema.ts`) so what a case judges is the depth and never a
 * pairing the forest rules would have refused anyway: groups above a group,
 * work above a group, steps above their work entry.
 */
const chainOfParents = (depth: number): PendingEntry[] => {
  const entries: PendingEntry[] = [];
  for (let level = 0; level < depth; level++) {
    const kind =
      level < depth - 2 ? "group" : level === depth - 2 ? "work" : "step";
    entries.push(
      queueEntry(`LEVEL-${level}`, {
        kind: depth === 1 ? "work" : (kind as PendingEntry["kind"]),
        ...(level === 0 ? {} : { parent: `LEVEL-${level - 1}` }),
      }),
    );
  }
  return entries;
};

/** The one rendered line the schema block states the cap on. */
const renderedDepthRule = (decl: Declaration): string => {
  const schema = sharedPromptArgs({
    declaration: decl,
    extension: entryExtension(),
    phase: BUILD_PHASE,
    stateRoot: join(repo, STATE_ROOT),
  }).PENDING_SCHEMA;
  const rule = schema
    .split("\n")
    .find((line) => line.includes("a chain of parents is at most"));
  if (rule === undefined) {
    throw new Error(
      `the rendered schema block states no depth rule:\n${schema}`,
    );
  }
  return rule;
};

/** The chain this declaration builds over the case's own repository. */
const chainOf = (decl: Declaration): Chain =>
  harnessChain({
    api: buildFlumeApi({
      repoRoot: repo,
      configDir: join(repo, STATE_ROOT),
      flumeDir: join(repo, STATE_ROOT),
    }),
    declaration: decl,
  });

it("a package gate's queue parse refuses a forest deeper than the declared cap", async () => {
  // Two deep, so a three-link chain is past it and a two-link chain is not —
  // and well off the engine's own default, which is what keeps the refusal
  // below attributable to the declared value.
  const shallow: Declaration = parseDeclaration({ ...DECLARED, maxEntryDepth: 2 });
  expect(shallow.maxEntryDepth).toBe(2);
  expect(DEFAULT_MAX_ENTRY_DEPTH).toBeGreaterThan(2);

  // The three-link forest the cap puts out of reach, through the real writer:
  // the queue is the directory a commit holds, and the gate reads it back out
  // of that commit (`.claude/rules/engineering.md`, *A seam gate reads what
  // the real writer wrote*).
  const forest = chainOfParents(3);
  expect(forest).toHaveLength(3);
  await writeQueue(forest);
  const deep = commitAll("plan: file a forest three parents deep");

  const refused = await named("pending-gate", [], shallow).run(
    ctxFor(deep, { phaseName: "plan-derive" }),
  );

  expect(refused.ok).toBe(false);
  expect(refused.details).toContain("maxEntryDepth (2)");
  expect(refused.details).toContain("LEVEL-2");

  // The same gate over the same declaration admits the forest that fits, so
  // the refusal above is the cap and not the fixture.
  await writeQueue(chainOfParents(2));
  const within = commitAll("plan: file a forest two parents deep");

  expect(
    await named("pending-gate", [], shallow).run(
      ctxFor(within, { phaseName: "plan-derive" }),
    ),
  ).toMatchObject({ ok: true });
});

it("a declaration naming no maxEntryDepth leaves the engine's default on every side", async () => {
  // Non-vacuity on the premise: the shared declaration is the one that names
  // no cap, so each reading below is an undeclared field's and not a value
  // this case supplied.
  expect(DECLARED).not.toHaveProperty("maxEntryDepth");
  expect(declaration.maxEntryDepth).toBeUndefined();

  // The chain: absent stays absent, which is what the dispatcher's own parses
  // read as the engine's default rather than as a cap the factory chose.
  expect(chainOf(declaration).maxEntryDepth).toBeUndefined();

  // The prompt: the rendered forest rules state that same default, so a
  // producer is shown the bound the reads below keep.
  expect(renderedDepthRule(declaration)).toContain(
    `at most ${DEFAULT_MAX_ENTRY_DEPTH} deep`,
  );

  // And the gate: one link past the default is refused, naming it, while the
  // forest at the default is admitted.
  await writeQueue(chainOfParents(DEFAULT_MAX_ENTRY_DEPTH + 1));
  const past = commitAll("plan: file a forest one link past the default");
  const refused = await named("pending-gate").run(
    ctxFor(past, { phaseName: "plan-derive" }),
  );
  expect(refused.ok).toBe(false);
  expect(refused.details).toContain(
    `maxEntryDepth (${DEFAULT_MAX_ENTRY_DEPTH})`,
  );

  await writeQueue(chainOfParents(DEFAULT_MAX_ENTRY_DEPTH));
  const atCap = commitAll("plan: file a forest at the default");
  expect(
    await named("pending-gate").run(ctxFor(atCap, { phaseName: "plan-derive" })),
  ).toMatchObject({ ok: true });
});

/**
 * The merged-tree placement of the pending gate — the one member of the set
 * that is not uniform across phases (`harness/gates.ts`). It carries the
 * claim check, whose subject is the queue a commit rewrote, so it is wired to
 * the phases that produce the queue and to no other.
 *
 * Read off the real factory for each declared phase, never a list restated
 * here: a slice added to `PLAN_SLICES` joins this case with it.
 */
it("the merged-tree pending gate is wired to every plan slice, and to build never", () => {
  const placements = (name: string): string[] =>
    harnessGates({
      phase: { name, writablePaths: [...BUILD_FENCE] },
      declaration,
      engine,
      putDown,
    })
      .filter((g) => g.name === "pending-gate")
      .map((g) => g.when);

  // Vacuity pin: there are slices to judge, and each carries the gate at
  // both points — the producer's own commit and the merged tree.
  expect(PLAN_SLICES.length).toBeGreaterThan(0);
  for (const slice of PLAN_SLICES) {
    expect(placements(slice)).toEqual(["afterCommit", "afterMerge"]);
  }
  expect(placements(BUILD_PHASE)).toEqual(["afterCommit"]);
});

/**
 * The other half of that claim check's subject: the entry's **records**
 * (`spec/pending.md`, *A claim covers the entry's records*). The engine
 * carries the mechanism and the package declares the paths, so this is where
 * "the paths are this package's note homes" is pinned — over the real
 * factory, a real claim on disk, and a real commit that folds the note away.
 *
 * Both sides of the wiring are asserted: a producer's set refuses, and
 * build's passes the identical span, because a build tick *holds* the claim
 * on the entry whose note it writes.
 */
it("the package's claim check covers a claimed entry's note, and build's own set leaves it alone", async () => {
  await writeQueue([queueEntry("HELD")]);
  await write(`${STATE_ROOT}/plan/notes/HELD.md`, "# Held\n\nmid-flight\n");
  commitAll("plan: queue an entry and its note");

  // A drain folding the note away while a build tick carries the entry.
  await rm(join(repo, STATE_ROOT, "plan", "notes", "HELD.md"));
  const span = commitAll("plan: fold the note");
  // Non-vacuity: the span is the note alone, so the verdict below is the
  // records half of the check and not the ledger half riding along.
  expect(span.touchedPaths).toEqual([`${STATE_ROOT}/plan/notes/HELD.md`]);

  const { commonDir, segment } = await checkoutAddress(repo);
  const claim = entryClaimPath(commonDir, segment, entryClaimSlug("HELD"));
  await mkdir(dirname(claim), { recursive: true });
  await writeFile(claim, renderPidClaim(process.pid, new Date()));

  const setFor = (name: string): Gate[] =>
    harnessGates({
      phase: { name, writablePaths: [...BUILD_FENCE] },
      declaration,
      engine,
      putDown,
    }).filter((g) => g.name === "pending-gate");

  const producer = setFor("plan-derive");
  // Every placement the producer carries refuses it — the check is the
  // gate's, not one placement's.
  for (const gate of producer) {
    const result = await gate.run(ctxFor(span, { phaseName: "plan-derive" }));
    expect(result.ok).toBe(false);
    expect(result.details).toContain(
      `  [HELD] ${STATE_ROOT}/plan/notes/HELD.md is claimed by pid ${process.pid}`,
    );
  }
  // Vacuity pin: there were placements to judge.
  expect(producer.length).toBeGreaterThan(0);

  // And build, whose tick is the claim's own holder, passes the same span.
  const build = setFor(BUILD_PHASE);
  expect(build.length).toBeGreaterThan(0);
  for (const gate of build) {
    expect((await gate.run(ctxFor(span, { phaseName: BUILD_PHASE }))).ok).toBe(
      true,
    );
  }
});

/**
 * The rails gate (`spec/harness.md`, *What a consumer declares*, the `fence`
 * row): build's fence may name the declaration file, so a tick can reach
 * every field whose value decides what a later tick is judged by, and the
 * package refuses the commit that moves one.
 *
 * Every case commits a **real declaration module** and lets the gate load it
 * through the engine's own loader and the package's own schema. A stubbed
 * loader would re-author, by the tester's hand, the one thing this gate is —
 * what the module a commit left behind actually declares — and a
 * hand-built rails object would skip the parse the refusal is read after
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */

/**
 * The source the runner is spelled as in every declaration module below.
 *
 * A function-valued rail is compared as its source text (`movedRails`,
 * `harness/declaration.ts`), and source text is whatever the loader that
 * evaluated the module printed — so the one thing these cases must not do is
 * take one side's text from this file's own transform and the other's from
 * the loader's. Both sides here are loaded modules, and this is the text
 * each was authored as.
 */
const RUNNER_SOURCE = "() => stubRunner";

/**
 * The package's own entry point, as a file URL a module written into a
 * fixture repository can import it by.
 *
 * A consumer reaches it through the bare specifier adoption records, which
 * resolves out of that repository's `node_modules` (`harness/init.ts`); a
 * fixture repository has none, and what the specifier resolves *to* is this
 * checkout's entry either way. The URL is what a load can reach with no
 * install in front of it, and it names the same module the bare specifier
 * would.
 */
const HARNESS_ENTRY = pathToFileURL(join(REPO_ROOT, "harness", "index.ts")).href;

/** What a case varies about the declaration module it commits. */
interface DeclaredModule {
  /** The fields this module states over the shared literal's, as JSON. */
  readonly over?: Record<string, unknown>;
  /** The fields whose values have behavior, one field to one source expression. */
  readonly behavior?: Record<string, string>;
  /**
   * What those expressions are written against: the package's own names, for
   * a declaration whose runner is a factory the package ships rather than a
   * function the consumer typed.
   */
  readonly imports?: readonly string[];
}

/**
 * The declaration as a commit holds it: the shared literal's own fields plus
 * whatever the case varies, and the fields whose values have behavior spelled
 * as the source a consumer would have typed.
 *
 * `JSON.stringify` drops the function-valued fields, which is exactly the
 * split wanted here — the data rides in from the one literal every other case
 * in this file is wired to, so a fence rename moves these cases with it, and
 * `behavior` carries what cannot travel as JSON, one field to one source
 * line.
 */
const declarationModule = ({
  over = {},
  behavior = {},
  imports = [],
}: DeclaredModule = {}): string =>
  [
    "// A declaration a consumer could have written.",
    ...imports,
    "const stubRunner = {",
    "  lanes: [],",
    "  run: () => {",
    '    throw new Error("no case here runs a test");',
    "  },",
    "  runAtBase: () => {",
    '    throw new Error("no case here runs a test");',
    "  },",
    "};",
    `const declaration = ${JSON.stringify({ ...DECLARED, ...over }, null, 2)};`,
    "",
    "export default {",
    "  ...declaration,",
    ...Object.entries({ runner: RUNNER_SOURCE, ...behavior }).map(
      ([field, source]) => `  ${field}: ${source},`,
    ),
    "};",
    "",
  ].join("\n");

/** Where the declaration sits in this repo, as the commit's own path list spells it. */
const DECLARED_AT = `${STATE_ROOT}/${DECLARATION_REL}`;

/** The declaration module's absolute path, as every load below is pointed at it. */
const declaredPath = (): string => join(repo, STATE_ROOT, DECLARATION_REL);

/** The declaration on the tree right now, through the engine's own loader. */
const loadDeclared = async (): Promise<Declaration> =>
  parseDeclaration(
    await loadModuleDefault(
      declaredPath(),
      "the declaration this case wrote is not where it wrote it",
    ),
  );

/**
 * Commit the declaration `after` states over the one `before` states, and
 * gate that commit against the declaration the tick ran under.
 *
 * The manifest beside it is what adoption writes (`harness/init.ts`): it
 * decides which module system the declaration loads in, and the shape the
 * package supports is the one where a second load in one process answers the
 * file as it is on disk (`loadChainModule`, `src/chainLoad.ts`).
 *
 * **Both sides come through the loader.** The declaration the gate is built
 * with is loaded from the unmoved module rather than parsed out of the
 * literal in this file, because a rail whose value is a function is compared
 * as the text the loader that evaluated it printed: a side taken from this
 * file's own transform would differ from the committed side in whitespace
 * alone and read as a move. That is also the arrangement a run has — the
 * dispatcher's chain load and this gate's load are one loader
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * The declaration the tick ran under is handed back beside the verdict, so a
 * case about what crosses the two loads can read the side the gate was built
 * with rather than rebuilding it here.
 */
const railsBetween = async (
  before: DeclaredModule,
  after: DeclaredModule,
): Promise<{ result: GateResult; ran: Declaration }> => {
  await write(`${STATE_ROOT}/package.json`, '{ "type": "module" }\n');
  await write(DECLARED_AT, declarationModule(before));
  const ran = await loadDeclared();
  await write(DECLARED_AT, declarationModule(after));
  const span = commitAll("build: rewrite the declaration");
  // The subject reached the span git reports, before any verdict is read off
  // it: a case whose declaration never landed would be answered by the skip
  // below rather than by the rails it meant to move.
  expect(span.touchedPaths).toContain(DECLARED_AT);
  return {
    result: await named("rails", [], ran).run(
      ctxFor(span, { phaseName: BUILD_PHASE }),
    ),
    ran,
  };
};

/** The same, where the tick's own side is the shared literal unmoved. */
const railsOver = async (
  over: Record<string, unknown>,
  behavior: Record<string, string> = {},
): Promise<GateResult> =>
  (await railsBetween({}, { over, behavior })).result;

it("a build commit widening the declared fence is refused naming the fence", async () => {
  const refused = await railsOver({
    fence: { ...DECLARED.fence, build: [...BUILD_FENCE, "spec/**"] },
  });

  expect(refused.ok).toBe(false);
  // Judged, not skipped — and the message names the rail that moved rather
  // than the set the gate holds.
  expect(refused.skipped).toBeUndefined();
  expect(refused.message).toContain("moves the fence this tick was judged by");
  expect(refused.details).toContain("spec/**");
});

it("a build commit hanging a new gate on a phase is refused naming the gates", async () => {
  const refused = await railsOver({
    gates: { build: [{ kind: "registry", name: "tsc", when: "afterCommit" }] },
  });

  expect(refused.ok).toBe(false);
  expect(refused.skipped).toBeUndefined();
  expect(refused.message).toContain("moves the gates this tick was judged by");
  expect(refused.details).toContain("registry");
});

it("a build commit changing a phase's declared agent is refused naming the agents", async () => {
  const refused = await railsOver({
    agents: { build: { model: "claude-haiku-5-5" } },
  });

  expect(refused.ok).toBe(false);
  expect(refused.skipped).toBeUndefined();
  expect(refused.message).toContain("moves the agents this tick was judged by");
  expect(refused.details).toContain("claude-haiku-5-5");
});

it("a build commit that moves the declared runner is refused as a moved rail", async () => {
  // A factory the tick never ran under, spelled as a consumer would type one:
  // same stand-in, a lane list of its own.
  const refused = await railsOver(
    {},
    { runner: '() => ({ ...stubRunner, lanes: ["invented-by-the-tick"] })' },
  );

  expect(refused.ok).toBe(false);
  expect(refused.skipped).toBeUndefined();
  expect(refused.message).toContain("moves the runner this tick was judged by");
  // The detail is the source the two sides differ in, which is the only
  // reading a function-valued rail has: an identity says nothing two loads
  // share, and `JSON.stringify` over one says nothing at all.
  expect(refused.details).toContain("invented-by-the-tick");
});

it("the rails gate refuses a commit whose declared runner moved only in the configuration its factory states", async () => {
  // The live shape, which the hand-typed runner above is not: the runner is a
  // factory the package ships, so the closure both sides declare is one
  // expression in `harness/vitestRunner.ts` and the options behind it are the
  // only thing that moved. The statement is written by the evaluation of
  // `harness/railStatement.ts` that each load of this module pulled in, and
  // read by the one `movedRails` runs under — three evaluations in this
  // process, which is why the key the statement rides on is a registry symbol
  // rather than a module-scoped one.
  //
  // The import and the call are spelled once, so the two sides a consumer
  // could have written differ in the stated option alone.
  const declaring = (options = ""): DeclaredModule => ({
    imports: [`import { vitestRunner } from "${HARNESS_ENTRY}";`],
    behavior: { runner: `vitestRunner({${options}})` },
  });
  const { result: refused, ran } = await railsBetween(
    declaring(),
    declaring(' scope: ["--project", "unit"] '),
  );

  // Non-vacuity, and the defect this case covers at once: the two sides print
  // one closure text, so a comparison reading source alone has nothing to
  // tell them apart and would pass the commit. Both texts come from a loader
  // — the tick's side from the load the gate was built with, the commit's
  // side from a load of the file the commit left — never from this file's own
  // transform (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  const committed = await loadDeclared();
  expect(committed.runner.toString()).toBe(ran.runner.toString());

  expect(refused.ok).toBe(false);
  expect(refused.skipped).toBeUndefined();
  expect(refused.message).toContain("moves the runner this tick was judged by");
  // The option the factory resolved, on each side: the tick ran under the
  // whole suite the consumer's config collects, and the commit narrowed every
  // spawn the judge makes to one project.
  expect(refused.details).toContain('"scope":[]');
  expect(refused.details).toContain('"scope":["--project","unit"]');
});

it("a build commit that moves the declared shell is refused as a moved rail", async () => {
  // Non-vacuity: the tick's own declaration names no shell, so what moved is
  // the schema's default against a name the commit chose.
  expect(DECLARED).not.toHaveProperty("shell");
  const refused = await railsOver({ shell: "zsh" });

  expect(refused.ok).toBe(false);
  expect(refused.skipped).toBeUndefined();
  expect(refused.message).toContain("moves the shell this tick was judged by");
  expect(refused.details).toContain("zsh");
});

it("a build commit that moves the declared cite resolver is refused as a moved rail", async () => {
  // Non-vacuity: the tick resolves its cites by heading text, so the commit
  // below is a resolver appearing where the tick had none.
  expect(DECLARED).not.toHaveProperty("resolver");
  const refused = await railsOver({}, { resolver: "() => undefined" });

  expect(refused.ok).toBe(false);
  expect(refused.skipped).toBeUndefined();
  expect(refused.message).toContain(
    "moves the resolver this tick was judged by",
  );
  // A rail the tick's declaration does not state reads as absent, which is
  // the one reading no declared value can collide with.
  expect(refused.details).toContain("resolver: absent -> ");
});

it("a build commit that moves a declared field outside the rails list is not refused", async () => {
  const passed = await railsOver({
    specLocus: ["spec/**", "docs/**"],
    capabilities: ["docker"],
    supervisor: { maxParallel: 3 },
  });

  // The commit really restated the declaration: three fields of environment
  // moved in the file the gate just loaded, so the green below is a verdict
  // over a declaration that changed and not over one that did not.
  const committed = await readFile(join(repo, STATE_ROOT, DECLARATION_REL), "utf8");
  for (const moved of ["docs/**", "docker", "maxParallel"]) {
    expect(committed).toContain(moved);
  }

  expect(passed, JSON.stringify(passed.details)).toMatchObject({ ok: true });
  expect(passed.skipped).toBeUndefined();
  expect(passed.message).toContain(RAILS.join(", "));
});

it("the rails gate reads a commit that left the declaration alone as skipped, not as a judged green", async () => {
  await write("src/widget.ts", 'export const widget = "moved";\n');
  const span = commitAll("build: work the declaration knows nothing about");
  // Vacuity: the span carries work, and none of it is the declaration.
  expect(span.touchedPaths).toContain("src/widget.ts");

  const result = await named("rails").run(ctxFor(span, { phaseName: BUILD_PHASE }));

  expect(result).toMatchObject({ ok: true });
  expect(result.skipped).toBe(`${DECLARED_AT} untouched by this commit`);
});

it("a build commit that removes the declaration is refused rather than skipped", async () => {
  await write(DECLARED_AT, declarationModule());
  commitAll("build: the declaration as it stood");
  await rm(join(repo, STATE_ROOT, DECLARATION_REL));
  const span = commitAll("build: and gone");
  expect(span.touchedPaths).toContain(DECLARED_AT);

  const refused = await named("rails").run(
    ctxFor(span, { phaseName: BUILD_PHASE }),
  );

  expect(refused.ok).toBe(false);
  expect(refused.skipped).toBeUndefined();
  expect(refused.details).toContain("absent from the tree it left");
});

/**
 * The inventory a consumer reads before the hover text, read against the set
 * the factory builds (`.claude/rules/engineering.md`, *Narration is the
 * ladder's bottom rung*, the `docs/` carve-out): the page states which gates
 * the package brings to a commit, so it is pinned for what it says against
 * the interface it describes — in both directions, since a roster that drops
 * a member and one that keeps a name no package ships mislead a consumer the
 * same way.
 *
 * The names come from the real factory over the real declaration, the same
 * calls every other case here runs — so a gate added to the set reds the
 * forward arm until the roster names it, and a rename carries the page with
 * it.
 * **Every phase's set, not build's:** a member wired to the queue's producers
 * alone is absent from build's, and a demand read off build would let the page
 * drop it with nothing red.
 */
const disciplineGateNames = (): Set<string> => {
  const names = new Set([
    ...gates().map((g) => g.name),
    ...PLAN_SLICES.flatMap((slice) => sliceGates(slice).map((g) => g.name)),
  ]);
  // Vacuity pin: an empty set is named in full by every page there is, and a
  // demand drawn off build alone would miss every producer-only member.
  expect(names.size).toBeGreaterThan(0);
  expect(names).toContain("goal rank");
  return names;
};

/**
 * The roster parenthetical the harness-package bullet spends on the gates —
 * the introducing phrase, then the names it opens.
 *
 * Cut from the adoption section rather than the page read whole, because
 * `docs/CHAIN-AUTHORING.md` documents `pending-gate` and the records gates at
 * length further down; and narrowed from that section to the parenthetical,
 * because the section at large backticks engine builtins the package's set
 * never held (`chain-load`), the entry extension's fields and the slice
 * names. A section-wide read reports every one of those as a gate the page
 * claims, and lets a dropped member pass on a backtick that fell anywhere
 * else in the section.
 */
const ROSTER = /discipline gates[^(]*\(([^)]*)\)/;

/** A name the page backticks, wherever a span is read for the ones it holds. */
const BACKTICKED = /`([^`]+)`/g;

/**
 * The names the roster carries, in page order — the one span both arms read,
 * so neither direction can hold the page to a width the other does not.
 */
async function rosteredGateNames(): Promise<string[]> {
  const page = await readFile(
    new URL("../docs/CHAIN-AUTHORING.md", import.meta.url),
    "utf8",
  );
  const inventory = sectionOf(page, "## First: do you need to write one?");

  // The cut landed on the inventory: without this a renamed heading reports
  // neither a missing gate nor a stale one, over no text at all.
  expect(inventory).toContain("**The harness package**");

  // Loud or nothing: a reworded introduction cuts no roster at all, and an
  // empty span names no gate the set lacks for the same reason a blank page
  // names none — so the cut is asserted before it is read.
  const roster = ROSTER.exec(inventory)?.[1] ?? "";
  expect(roster, "the inventory spends no parenthetical on the gates").not.toBe(
    "",
  );

  const rostered = [...roster.matchAll(BACKTICKED)].map((found) => found[1]!);
  // Vacuity pin: the cut landed on names, not on a parenthetical of prose.
  expect(rostered.length).toBeGreaterThan(0);
  return rostered;
}

it("docs/CHAIN-AUTHORING.md names every discipline gate harnessGates wires", async () => {
  const names = disciplineGateNames();
  const rostered = new Set(await rosteredGateNames());

  expectNoFindings(
    [...names]
      .filter((name) => !rostered.has(name))
      .map((name) => `the set holds \`${name}\`, which the roster never names`),
  );
});

/**
 * And back the other way. A name the roster carries that the set does not
 * hold is a gate no package ships, standing in the adoption inventory as one
 * the consumer's commits will meet. Measured drift: the roster outlived a
 * gate, and the row left by hand with nothing red.
 */
it("docs/CHAIN-AUTHORING.md names no discipline gate the package's set lacks", async () => {
  const names = disciplineGateNames();

  expectNoFindings(
    (await rosteredGateNames())
      .filter((name) => !names.has(name))
      .map((name) => `the roster names \`${name}\`, which the set does not hold`),
  );
});
