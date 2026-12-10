/**
 * Fast-lane shape pins over the shipped example chains. Most of what follows
 * is a pure read of the chain object a factory returns — no fixture repo, no
 * subprocess.
 *
 * The exception is the ladder's agreement drive, which runs
 * `Dispatcher.tick()` over a temp git repo: the claim there is that the
 * engine's `TickResult` and the chain's `handoff` agree, and only the real
 * writer can prove it (`.claude/rules/engineering.md`, *A seam gate reads
 * what the real writer wrote*). It stays in this lane deliberately — raw git
 * plumbing on a fixture is not a lane trigger; Node startup, a real agent and
 * wall-clock assertions are, and it has none (spec/worktrees.md, *The default
 * test lane must stay fast*). The full tick-cycle drives that do spawn stay
 * in `examples.integration.test.ts`.
 *
 * The second exception is the span-rendering block below: every case that
 * puts a shipped template through `renderPrompt` starts one `sh` per
 * inline-exec span, which is the subject of those cases rather than
 * overhead. This file declares `SPAWN_BUDGET_MS` at file scope rather than
 * inheriting the runner's default, and `tests/helpers/spawnBudget.ts` reports
 * the entry so a new case cannot land outside it.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveVitest } from "../harness/index.ts";
import type { Gate, GateContext } from "../src/Gate.ts";
import type { Chain, Phase, TickContext, TickResult } from "../src/Phase.ts";
import { entryFileName } from "../src/PendingSchema.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import type { PriorAttempt } from "../src/Prompt.ts";
import {
  InlineExecRenderError,
  PromptTemplateUnreadableError,
  readPhaseTemplate,
  renderPrompt,
} from "../src/Prompt.ts";
import { Baton } from "../src/Baton.ts";
import * as builtinGates from "../src/builtinGates.ts";
import { loadChainModule } from "../src/chainLoad.ts";
import { Dispatcher, type TickOutcome } from "../src/Dispatcher.ts";
import { FAILURE_STAGES } from "../src/loopSupervisor.ts";
import { resolvePendingDir } from "../src/paths.ts";
import {
  buildFlumeApi,
  type FlumeApi,
  type FlumePaths,
} from "../src/flumeApi.ts";
import { codeLines } from "./helpers/commentCitations.ts";
import { makeFixture, silent, type Fixture } from "./helpers/dispatcherFixture.ts";
import {
  bulletOf,
  restatementsOf,
  rowNamesOf,
  rowOf,
  sectionOf,
  walkOf,
} from "./helpers/docSections.ts";
import { docWalk, type DocWalkRequest } from "./helpers/docWalk.ts";
import { mkTempDirSync } from "./helpers/fixtureRoot.ts";
import { expectNoFindings } from "./helpers/repoProgram.ts";
import { SPAWN_BUDGET_MS, exec } from "./helpers/subprocess.ts";
import backlogGroomerFactory from "../examples/backlog-groomer-chain.ts";
import planBuildFactory, {
  declaredFilesGate,
} from "../examples/plan-build-chain.ts";
import minimalFactory from "../examples/minimal-chain.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/**
 * The roots a real tick would resolve for an `examples/`-hosted chain — this
 * checkout's. What is built from it below is read, or driven at a gate over
 * a hand-built `GateContext` — never handed to a `Dispatcher`, so there is
 * no engine-resolved root for these roots to disagree with. A drive that
 * ticks builds its chain from the roots it ticks (`ladderDrive`, below).
 */
const EXAMPLE_PATHS: FlumePaths = {
  repoRoot: fileURLToPath(new URL("..", import.meta.url)),
  configDir: fileURLToPath(new URL("../examples", import.meta.url)),
  flumeDir: fileURLToPath(new URL("../.flume", import.meta.url)),
};

const { chain: planBuildChain } = planBuildFactory(buildFlumeApi(EXAMPLE_PATHS));
const { chain: backlogGroomerChain } = backlogGroomerFactory(
  buildFlumeApi(EXAMPLE_PATHS),
);
const { chain: minimalChain } = minimalFactory(buildFlumeApi(EXAMPLE_PATHS));

/**
 * spec/chain.md, *Gate placement is the chain's decision* — expensive
 * correctness gates at `afterMerge`, cheap structural ones at `afterCommit`.
 * The flagship example is read as doctrine, so its own split is pinned: an
 * all-`afterCommit` gate list there teaches the staleness window that section
 * argues against.
 */
describe("plan-build-chain.ts — build gates split by cost", () => {
  it("the plan-build example places its vitest gate at afterMerge and its type gate at afterCommit", () => {
    const buildPhase = planBuildChain.phases.find((p) => p.name === "build");
    expect(buildPhase).toBeDefined();
    const gates = buildPhase!.gates;
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): the lookups below would every() over nothing if the list
    // were empty, and would silently miss a gate if two shared a name.
    const placement = new Map(gates.map((g) => [g.name, g.when]));
    expect(gates.length).toBeGreaterThan(0);
    expect(placement.size).toBe(gates.length);
    expect([...placement.keys()].sort()).toEqual([
      "declared-files",
      "eslint",
      "tsc",
      "vitest",
    ]);

    expect(placement.get("vitest")).toBe("afterMerge");
    expect(placement.get("tsc")).toBe("afterCommit");
    expect(placement.get("eslint")).toBe("afterCommit");
    expect(placement.get("declared-files")).toBe("afterCommit");
  });
});

/**
 * `.claude/rules/engineering.md`, "An export earns its consumer" — a shipped
 * example is public surface, and a phase no consumer runs is residue a chain
 * author reads as the recommended shape. Plan-build carried a `spec` phase over
 * a `specs/active` / `specs/_aligned` / `workshop/_archive` partition that no
 * current chain runs; what the flagship teaches is now the plan+build shape
 * flume's own `.flume/chain.ts` dogfoods.
 */
describe("plan-build-chain.ts — the shipped phase list", () => {
  it("the plan-build example declares plan and build and no spec phase", () => {
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): an empty phase list would satisfy every absence assertion
    // below.
    // Which phases, not in which order — the order is its own claim, pinned
    // by the case below.
    expect(planBuildChain.phases.length).toBeGreaterThan(0);
    expect(planBuildChain.phases).toHaveLength(3);
    expect(new Set(planBuildChain.phases.map((p) => p.name))).toEqual(
      new Set(["build", "plan-inbox", "plan-derive"]),
    );

    // The retired phase's fence partition goes with it — a `specs/**` or
    // `workshop/**` glob surviving on a sibling phase would keep teaching the
    // corpus layout the cut removed.
    const fence = planBuildChain.phases.flatMap((p) => p.writablePaths);
    expect(fence.length).toBeGreaterThan(0);
    expect(fence.filter((g) => /^(?:specs|workshop)\//.test(g))).toEqual([]);

    // `humanOnly` named the cut phase; nothing else in this chain is
    // human-woken, so the list is empty rather than stale.
    expect(planBuildChain.humanOnly).toEqual([]);
  });

  /**
   * The list is the budget's priority, not the dependency ladder
   * (spec/loop.md, *Which phases run*): the supervisor starts children down
   * it until `supervisorPolicy.maxTicks` are running, and at the engine's
   * default of one that order is the whole schedule. The flagship is copied
   * into chains that declare no ladder of their own, so a plan slice sitting
   * ahead of `build` in the shipped file inverts the loop's economics for
   * every one of them — insurance scheduled ahead of the product.
   */
  it("the plan-build example declares build first and its plan slices after it", () => {
    const names = planBuildChain.phases.map((p) => p.name);
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a chain of one phase, or one that lost its planners,
    // satisfies a "build is first" claim over nothing.
    expect(names.length).toBeGreaterThan(1);
    expect(names.filter((n) => n.startsWith("plan")).length).toBeGreaterThan(0);

    expect(names[0]).toBe("build");
    expect(names.slice(1).every((n) => n.startsWith("plan"))).toBe(true);
    // The ladder's own order survives behind it: the inbox rung ahead of the
    // re-derive, the order `nextPhase` walks.
    expect(names.slice(1)).toEqual(["plan-inbox", "plan-derive"]);
  });
});

/**
 * The flagship's fence is read as doctrine, so the doctrine it teaches has to
 * survive the state root moving: `FLUME_DIR` relocates it, and
 * a fence spelled `.flume/` would then guard a directory no tick writes — every
 * plan commit reverted for paths outside a glob that matches nothing. Driven
 * through the real factory over the real `buildFlumeApi`, the seam a chain-load
 * actually uses (.claude/rules/engineering.md, *A seam gate reads what the real
 * writer wrote*).
 */
describe("plan-build-chain.ts — the plan fence roots at the reported state root", () => {
  /** Every plan slice's fence, for a plan-build chain built from these roots. */
  function planFence(flumeDir: string): string[] {
    const { chain } = planBuildFactory(
      buildFlumeApi({ ...EXAMPLE_PATHS, flumeDir }),
    );
    return chain.phases
      .filter((p) => p.name !== "build")
      .flatMap((p) => p.writablePaths);
  }

  it("the plan-build chain's plan fence follows a relocated state root", () => {
    // The default root first: the offset the fence is built from is a real
    // value, not an empty string that would make every claim below vacuous.
    const at = planFence(join(EXAMPLE_PATHS.repoRoot, ".flume"));
    expect(at.length).toBeGreaterThan(0);
    expect(at).toContain(".flume/plan/pending/*.json");
    expect(at).toContain(".flume/inbox/**");

    // The same chain under a state root relocated inside the repo: the whole
    // fence moves with the root, in git's alphabet, with nothing left behind
    // at the literal.
    const moved = planFence(
      join(EXAMPLE_PATHS.repoRoot, "state", "alpha"),
    );
    expect(moved).toEqual(
      at.map((g) => g.replace(/^\.flume\//, "state/alpha/")),
    );
    expect(moved.filter((g) => g.startsWith(".flume/"))).toEqual([]);
    expect(moved).toContain("state/alpha/plan/pending/*.json");
  });

  /**
   * The same claim one surface over: what a slice *says* has to land inside
   * the fence it is handed. A `description` the operator reads and a `job`
   * the prompt renders both name the directories the slice writes, so a
   * literal `.flume/` there aims the agent at paths the fence above no longer
   * covers — its commit reverts for writing outside the glob, and nothing in
   * its prompt ever named the directory it was fenced for.
   */
  it("the plan-build chain's plan slice prompt material follows a relocated state root", () => {
    /**
     * Every string a plan slice states a state-root path in, for a plan-build chain
     * built from this root: the phase `description`, and the slice job its
     * real `promptArgs` renders into the shared prompt.
     */
    function planMaterial(flumeDir: string): string[] {
      const { chain } = planBuildFactory(
        buildFlumeApi({ ...EXAMPLE_PATHS, flumeDir }),
      );
      return chain.phases
        .filter((p) => p.name !== "build")
        .flatMap((p) => {
          expect(
            p.promptArgs,
            `${p.name} declares promptArgs`,
          ).toBeTypeOf("function");
          const job = p.promptArgs!({
            cwd: EXAMPLE_PATHS.repoRoot,
            flumeDir,
          }).SLICE_JOB;
          expect(job, `${p.name} renders SLICE_JOB`).toBeTypeOf("string");
          return [p.description, job!];
        });
    }

    // The default root first. Vacuity pin (.claude/rules/engineering.md, *A
    // green verdict is proven non-vacuous*): the mapping below is satisfied
    // by material that names no state-root path at all, so the material has
    // to exist and be rooted at the literal before the move means anything.
    const at = planMaterial(join(EXAMPLE_PATHS.repoRoot, ".flume"));
    expect(at.length).toBeGreaterThan(0);
    expect(at.every((s) => s.length > 0)).toBe(true);
    expect(at.filter((s) => s.includes(".flume/")).length).toBeGreaterThan(1);

    // The same chain under a state root relocated inside the repo: every
    // path the slices state moves with the root, and nothing is left behind
    // pointing at the literal.
    const moved = planMaterial(join(EXAMPLE_PATHS.repoRoot, "state", "alpha"));
    expect(moved).toEqual(at.map((s) => s.replaceAll(".flume/", "state/alpha/")));
    expect(moved.filter((s) => s.includes(".flume/"))).toEqual([]);
    expect(moved.some((s) => s.includes("state/alpha/inbox/"))).toBe(true);
    expect(moved.some((s) => s.includes("state/alpha/plan/pending/"))).toBe(
      true,
    );
  });

  it("plan-build refuses at chain load when its state root resolves outside the repository", () => {
    expect(() =>
      planFence(join(EXAMPLE_PATHS.repoRoot, "..", "flume-state-elsewhere")),
    ).toThrow(/resolves outside the repository/);
  });
});

/**
 * Agreement pin (.claude/rules/engineering.md, "A seam gate reads what the real
 * writer wrote"): `examples/prompts/` ships the prompt files the example chains
 * name, and `Phase.promptPath` is the only thing that names one. A file left
 * behind after its phase is cut is dead weight a reader takes for a live
 * template — the shape no test caught when a cut phase's prompt outlived
 * nothing.
 *
 * One direction only. The reverse — every `promptPath` resolves to a shipped
 * file — is false by design: `minimal-chain.ts` points at `prompts/notes.md`,
 * which its trailing block tells the copying consumer to author.
 */
describe("examples/prompts — every shipped prompt has a phase that names it", () => {
  const chains: Chain[] = [planBuildChain, backlogGroomerChain, minimalChain];

  it("no prompt file under examples/prompts/ is unreferenced by an example phase", () => {
    const shipped = readdirSync(
      fileURLToPath(new URL("../examples/prompts", import.meta.url)),
    )
      .filter((f) => f.endsWith(".md"))
      .sort();
    const declared = new Set(
      chains.flatMap((c) => c.phases.map((p) => p.promptPath)),
    );
    // Vacuity pin: an empty directory listing, or a chain set that declared
    // no prompts, passes the subset check below over nothing.
    expect(shipped.length).toBeGreaterThan(0);
    expect(declared.size).toBeGreaterThan(0);

    expect(
      shipped.filter((name) => !declared.has(`prompts/${name}`)),
    ).toEqual([]);
  });
});

/**
 * `spec/prompt.md`, *The reserved `{{FLUME_DIR}}` prompt arg* — the token
 * exists to close the footgun where a template hardcodes `.flume/` while the
 * dispatcher resolved a relocated root. A shipped example is a template a
 * consumer copies, so a literal there teaches the footgun rather than the
 * affordance, and the plan template's spans carry `|| echo` fallbacks: a
 * miss renders as "(none)" and the tick plans blind instead of refusing
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * Agreement gate (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*): the real reader is the engine's `renderPrompt` over the
 * shipped markdown, handed the root the way a dispatcher hands it — reserved,
 * merged past `args`. The seam under test is the template's rooting and quoting
 * against that substitution, so the state root is awkward in a shell: the
 * engine quotes nothing, and an unquoted `{{FLUME_DIR}}` word-splits on a space
 * and loses a backslash before `sh` ever opens the file. The prompts' per-tick
 * arg vocabulary is a separate claim, pinned below against the real
 * `promptArgs`; here those keys are filled from the file's own placeholders.
 */
describe("examples/prompts — the spans read the injected state root", () => {
  const PROMPT_DIR = fileURLToPath(new URL("../examples/prompts", import.meta.url));
  /** The engine's inline-exec grammar and placeholder grammar, as it spells them. */
  const SPAN = /!\s*`([^`]+)`/g;
  const PLACEHOLDER = /\{\{([A-Z][A-Z0-9_]*)\}\}/g;

  /** Every shipped example prompt, paired with the phase that names it. */
  const shipped = readdirSync(PROMPT_DIR)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => ({
      file,
      phase: [planBuildChain, backlogGroomerChain, minimalChain]
        .flatMap((c) => c.phases)
        .find((p) => p.promptPath === `prompts/${file}`),
    }));

  /**
   * Every shipped template's bytes as they ship — one read, from which the span
   * sweep below is derived rather than read a second time
   * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*). What a
   * consumer copies is the whole file, so a pin whose subject is the template
   * rather than its spans reads this.
   */
  const sources = shipped.map(({ file }) => ({
    file,
    text: readFileSync(join(PROMPT_DIR, file), "utf8"),
  }));

  /**
   * Every inline-exec span across the shipped set, paired with the template
   * that carries it — one sweep, read by every absence pin below
   * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*:
   * detection a sibling surface already performs is shared, never re-derived
   * beside it).
   */
  const allSpans = sources.flatMap(({ file, text }) =>
    [...text.matchAll(SPAN)].map((m) => ({
      file,
      cmd: m[1]!,
    })),
  );

  /**
   * The artifacts a template's spans read under the state root. The queue's
   * path is the engine's (`resolvePendingDir`); the rest are this example's
   * own layout, which only its prompt and its fence spell. A sentinel rides
   * each one so a case asserts the bytes *arrived*, not merely that the
   * render did not throw.
   */
  const ARTIFACTS: ReadonlyArray<{
    /** What a span names, relative to the state root — the detector. */
    readonly span: string;
    readonly at: (root: string) => string;
    readonly body: string;
    readonly sentinel: string;
    /**
     * What the span renders when the artifact is legitimately absent — tick
     * one, before anything has written it.
     */
    readonly placeholder: string;
    /**
     * The path the span hands its reader, when that is not `at`: a listing
     * span opens the *directory*, so that is what has to exist and be
     * readable, and a `.md` under it is incidental.
     */
    readonly opensDir?: (root: string) => string;
  }> = [
    {
      // The queue is a directory of one entry per file, so the span opens the
      // directory and the sentinel rides an entry inside it
      // (`spec/pending.md`, *The ledger is a directory — one entry per file*).
      span: "plan/pending",
      at: (root) => join(resolvePendingDir(root), "SENTINEL-TAG.json"),
      opensDir: (root) => resolvePendingDir(root),
      body: '{ "note": "PENDING-SENTINEL" }\n',
      sentinel: "PENDING-SENTINEL",
      placeholder: "(no queue directory yet)",
    },
    {
      span: "plan/state.md",
      at: (root) => join(root, "plan", "state.md"),
      body: "phase: PLAN-STATE-SENTINEL\n",
      sentinel: "PLAN-STATE-SENTINEL",
      placeholder: "(no prior state)",
    },
    {
      span: "plan/open-questions.md",
      at: (root) => join(root, "plan", "open-questions.md"),
      body: "## QUESTIONS-SENTINEL\n",
      sentinel: "QUESTIONS-SENTINEL",
      placeholder: "(none)",
    },
    {
      // The inbox span lists rather than reads, so its sentinel is a filename.
      span: "inbox",
      at: (root) => join(root, "inbox", "INBOX-SENTINEL.md"),
      body: "# a finding\n",
      sentinel: "INBOX-SENTINEL",
      placeholder: "(drained)",
      opensDir: (root) => join(root, "inbox"),
    },
  ];

  /** The path one span opens, and the kind it must find there. */
  function opened(
    artifact: (typeof ARTIFACTS)[number],
    root: string,
  ): { path: string; kind: "file" | "dir" } {
    return artifact.opensDir
      ? { path: artifact.opensDir(root), kind: "dir" }
      : { path: artifact.at(root), kind: "file" };
  }

  /** Every scratch dir a case made, torn down together. */
  const scratch: string[] = [];

  /** The corpus file the plan template's `<spec-corpus>` span indexes. */
  const CORPUS_SENTINEL = "corpus-sentinel.md";

  /**
   * A tick cwd the spans not under test can resolve in: a real repo with a
   * real commit, because `git log` carries no fallback and the render aborts
   * on any non-zero span. `withCorpus` seeds the corpus root the
   * `<spec-corpus>` span now refuses without.
   */
  async function seedTickCwd(prefix: string, withCorpus: boolean): Promise<string> {
    const dir = mkTempDirSync(prefix);
    scratch.push(dir);
    writeFileSync(join(dir, "README.md"), "scratch\n");
    if (withCorpus) {
      mkdirSync(join(dir, "specs"), { recursive: true });
      writeFileSync(join(dir, "specs", CORPUS_SENTINEL), "# a spec\n");
    }
    await exec("git", ["init", "-q", "-b", "main"], { cwd: dir });
    await exec("git", ["add", "-A"], { cwd: dir });
    await exec(
      "git",
      [
        "-c",
        "user.email=scratch@example.test",
        "-c",
        "user.name=scratch",
        "commit",
        "-qm",
        "seed",
      ],
      { cwd: dir },
    );
    return dir;
  }

  /**
   * The cwd a render runs its spans in — rather than this checkout, whose
   * `pnpm tsc` span would typecheck the tree per case.
   */
  let cwd: string;

  beforeAll(async () => {
    cwd = await seedTickCwd("flume-example-prompts-cwd-", true);
  });

  afterAll(() => {
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  /**
   * One shipped template through the engine's real renderer. `overrides`
   * supplies a per-tick arg a case needs to *mean* something — a `per` path
   * that resolves, or one that does not — rather than the filler below.
   */
  async function render(
    file: string,
    phase: Phase,
    root: string,
    at = cwd,
    overrides: Readonly<Record<string, string>> = {},
  ): Promise<string> {
    const promptFile = join(PROMPT_DIR, file);
    const raw = readFileSync(promptFile, "utf8");
    const args = {
      ...Object.fromEntries(
        [...raw.matchAll(PLACEHOLDER)]
          .map((m) => m[1]!)
          .filter((key) => key !== "FLUME_DIR")
          .map((key) => [key, `<per-tick ${key}>`]),
      ),
      ...overrides,
    };
    return renderPrompt({ phase, template: raw, cwd: at, flumeDir: root, args });
  }

  /** A state root carrying every artifact the templates' spans read. */
  function seedStateRoot(prefix: string): string {
    const root = mkTempDirSync(prefix);
    scratch.push(root);
    for (const artifact of ARTIFACTS) {
      const at = artifact.at(root);
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, artifact.body, "utf8");
    }
    return root;
  }

  /** The phase that names a shipped template, as the sweep above found it. */
  function templateNamed(file: string): { file: string; phase: Phase } {
    const found = shipped.find((s) => s.file === file);
    expect(found?.phase, `${file} is named by an example phase`).toBeDefined();
    return { file: found!.file, phase: found!.phase! };
  }

  /** The phase that names `examples/prompts/plan.md`, as the shipped sweep found it. */
  function planTemplate(): { file: string; phase: Phase } {
    return templateNamed("plan.md");
  }

  /**
   * Which shipped templates name each artifact in a span — the detector the
   * coverage pin and the odd-root loop both read, rather than one re-deriving
   * it beside the other (`.claude/rules/engineering.md`, *The fix lands at the
   * mechanism*). The sweep is `allSpans`, so a template that stops carrying
   * spans at all moves this with it.
   */
  function templatesReadingEachArtifact(): ReadonlyMap<string, string[]> {
    return new Map(
      ARTIFACTS.map((a) => [
        a.span,
        [...new Set(allSpans.filter(({ cmd }) => cmd.includes(a.span)).map(({ file }) => file))],
      ]),
    );
  }

  /**
   * The table's own coverage, per artifact rather than in aggregate: an entry
   * whose detector stops naming any span leaves the loop below silently, and
   * a total count cannot tell that from a table that shrank
   * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
   */
  function expectEveryArtifactRead(readers: ReadonlyMap<string, string[]>): void {
    expect(ARTIFACTS.length).toBeGreaterThan(0);
    expect(ARTIFACTS.filter((a) => readers.get(a.span)!.length === 0).map((a) => a.span)).toEqual(
      [],
    );
  }

  it("every artifact in the example prompt odd-root table is read by at least one shipped template", () => {
    expectEveryArtifactRead(templatesReadingEachArtifact());
  });

  async function everyPromptReadsItsArtifactsUnder(root: string): Promise<void> {
    scratch.push(root);
    for (const artifact of ARTIFACTS) {
      const at = artifact.at(root);
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, artifact.body, "utf8");
    }

    const readers = templatesReadingEachArtifact();
    expectEveryArtifactRead(readers);

    for (const { file, phase } of shipped) {
      expect(phase, `${file} is named by an example phase`).toBeDefined();
      const reads = ARTIFACTS.filter((a) => readers.get(a.span)!.includes(file));
      if (reads.length === 0) continue;

      const rendered = await render(file, phase!, root);
      for (const artifact of reads) {
        expect({
          file,
          span: artifact.span,
          read: rendered.includes(artifact.sentinel),
        }).toEqual({ file, span: artifact.span, read: true });
      }
    }
  }

  it("every example prompt's spans read their artifacts under a state root path carrying a space", async () => {
    const root = mkTempDirSync("flume example prompts space-");
    expect(root).toContain(" ");

    await everyPromptReadsItsArtifactsUnder(root);
  }, SPAWN_BUDGET_MS);

  it("every example prompt's spans read their artifacts under a state root path carrying a backslash", async () => {
    const base = mkTempDirSync("flume-example-prompts-backslash-");
    scratch.push(base);
    // On win32 the separator *is* the backslash, so every state root there is
    // this case. Elsewhere a backslash is an ordinary filename byte, and the
    // same byte reaches `sh`.
    const root = process.platform === "win32" ? base : join(base, "back\\slash");
    mkdirSync(root, { recursive: true });
    expect(root).toContain("\\");

    await everyPromptReadsItsArtifactsUnder(root);
  }, SPAWN_BUDGET_MS);

  /**
   * The same claim over the whole file, because a template's prose is an
   * instruction too: a span rooted at `{{FLUME_DIR}}` beside an OUTPUT block
   * naming `.flume/plan/...` sends the agent to write outside the fence its
   * slice is judged by the moment the root moves (a relocated state root).
   * A sweep of the spans alone cannot see that half.
   */
  it("no shipped example prompt names a literal .flume/ path outside a span", () => {
    // Non-vacuity: an empty prompt set, or templates read as empty bytes,
    // satisfies the absence over nothing.
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter(({ text }) => text.trim() === "")).toEqual([]);

    // Non-vacuity for *outside a span*: strip every span and prose has to
    // remain, or the widened claim is asserted over the same bytes the span
    // sweep already covered.
    const prose = sources.map(({ file, text }) => ({ file, text: text.replace(SPAN, "") }));
    expect(prose.filter(({ text }) => text.trim() === "")).toEqual([]);

    expect(prose.filter(({ text }) => text.includes(".flume/")).map(({ file }) => file)).toEqual(
      [],
    );
    // And the spans, so the whole of what a consumer copies is one sweep.
    expect(sources.filter(({ text }) => text.includes(".flume/")).map(({ file }) => file)).toEqual(
      [],
    );
  });

  /**
   * `.claude/rules/engineering.md`, *An export earns its consumer* — the
   * `specs/active` / `specs/_aligned` partition belonged to the `spec` phase
   * cut in 58092d0. The fence and the phase list lost it there; the plan
   * template did not, and nothing went red: a `find` over a missing directory
   * exits non-zero behind `head`, whose zero the pipeline reports, so both
   * spans rendered empty and the trailing `|| echo` never fired
   * (`spec/prompt.md`, *An unresolved inline-exec span fails the tick*: exit
   * status decides). Residue a reader cannot see is residue a test has to.
   */
  it("no shipped example prompt spans the retired specs/active or specs/_aligned partition", () => {
    // Non-vacuity: a prompt set with no spans at all satisfies the absence.
    expect(allSpans.length).toBeGreaterThan(0);

    expect(
      allSpans.filter((s) => /specs\/(?:active|_aligned)\b/.test(s.cmd)),
    ).toEqual([]);
  });

  /**
   * `.claude/rules/engineering.md`, *Loud or nothing* — the corpus listing is
   * a digest, and `find` over a missing root exits non-zero *behind* `head`,
   * whose zero the pipeline reports (`spec/prompt.md`, *An unresolved
   * inline-exec span fails the tick*: exit status decides). The span rendered
   * empty-but-green, so a copy of this template in a repo with no corpus
   * planned against nothing at all rather than refusing. The guard is
   * `test -d` rather than `set -o pipefail`: the engine spawns `sh`, and dash
   * carries no pipefail.
   *
   * Driven through the real renderer over the shipped markdown
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*): the claim is about what `sh` does with the bytes the template
   * ships, which only the real reader can settle. Every sibling span resolves
   * here — the scratch repo has a commit and the state root has its artifacts —
   * so the one failure the error carries is the corpus span itself.
   */
  it("the example plan template's corpus span fails the render when the corpus root is absent", async () => {
    const bare = await seedTickCwd("flume-example-prompts-nocorpus-", false);
    expect(existsSync(join(bare, "specs"))).toBe(false);
    const root = seedStateRoot("flume-example-prompts-nocorpus-root-");
    const { file, phase } = planTemplate();

    const outcome = await render(file, phase, root, bare).then(
      (rendered) => ({ rendered }),
      (error: unknown) => ({ error }),
    );

    expect(outcome, "the render resolved every span with no corpus root").not.toHaveProperty(
      "rendered",
    );
    const error = (outcome as { error: unknown }).error;
    expect(error).toBeInstanceOf(InlineExecRenderError);
    const failures = (error as InlineExecRenderError).failures;
    expect(failures.map((f) => f.cmd)).toEqual([expect.stringContaining("find specs -name")]);
    // Loud, not merely non-zero: the refusal names what was missing.
    expect(failures[0]!.stderr).toContain("spec corpus root");
  }, SPAWN_BUDGET_MS);

  /**
   * `.claude/rules/engineering.md`, *Loud or nothing* — an entry's `per` cite
   * is the build tick's whole subject, and the span read it under `2>/dev/null
   * || echo "(spec not found: ...)"`. A cite that did not resolve therefore
   * reached the agent as a sentence *saying* so, inside a `<spec>` block whose
   * `path=` attribute still claimed the file, and nothing downstream refused:
   * the tick built against prose about the absence. Absence is never legitimate
   * here — the queue's own bar is that an entry carries a cite that resolves —
   * so the span needs no guard at all, only its fallback removed and its stderr
   * left alone, and `cat` refuses on its own.
   *
   * Driven through the real renderer over the shipped markdown
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*): the claim is what `sh` does with the bytes the template ships once
   * the renderer has substituted a path into them, which only the real reader
   * and the real substituter can settle together.
   */
  it("the example build template's per span fails the render when the cited spec path is absent", async () => {
    const { file, phase } = templateNamed("build.md");
    // Non-vacuity: a template that stopped spanning its cite at all would
    // satisfy every claim below by rendering nothing.
    expect(
      allSpans.filter((s) => s.file === file && s.cmd.includes("{{PER_PATH}}")),
    ).toHaveLength(1);
    const root = seedStateRoot("flume-example-prompts-percite-root-");
    const missing = join(cwd, "specs", "retired-section.md");
    expect(existsSync(missing)).toBe(false);

    const outcome = await render(file, phase, root, cwd, { PER_PATH: missing }).then(
      (rendered) => ({ rendered }),
      (error: unknown) => ({ error }),
    );

    expect(outcome, "the render resolved every span over an absent per cite").not.toHaveProperty(
      "rendered",
    );
    const error = (outcome as { error: unknown }).error;
    expect(error).toBeInstanceOf(InlineExecRenderError);
    const failures = (error as InlineExecRenderError).failures;
    // The cite span is the one failure: every sibling resolves here.
    expect(failures.map((f) => f.cmd)).toEqual([expect.stringContaining(missing)]);
    // Loud, not merely non-zero: the reader's own complaint survived, which
    // the deleted `2>/dev/null` used to discard.
    expect(failures[0]!.stderr.trim()).not.toBe("");
  }, SPAWN_BUDGET_MS);

  /**
   * `.claude/rules/engineering.md`, *Loud or nothing*, on the four state-root
   * spans. These carry a real fork the corpus span does not: on tick one
   * nothing has written any of them, so absence is the legitimate case and the
   * placeholder is the right answer to it. A trailing `|| echo` answered a
   * *failed read* with that same placeholder — a queue the reader could not
   * open rendered as an empty queue, and plan re-derived against it.
   *
   * The guard splits the fork: `test -e` selects the placeholder for absence
   * and exits zero; everything past it is a real read whose failure reaches
   * the renderer. `-e` rather than `-f`/`-d`, because the wrong *kind* in
   * place is a failed read, not an absence.
   *
   * The unreadable case is the wrong kind in place — a directory where a
   * `cat` span opens a file, a file where the listing span opens a
   * directory. A permission-denied would read the same on posix and be a
   * no-op on win32 (`.claude/rules/platform-facts.md`, *`chmod` denies
   * nothing on win32*), so
   * it is not the case a portable suite can drive.
   */
  it("the example plan template's artifact spans fail the render when an artifact is present but unreadable", async () => {
    const { file, phase } = planTemplate();

    let asserted = 0;
    for (const artifact of ARTIFACTS) {
      const root = seedStateRoot("flume-example-prompts-unreadable-root-");
      const { path, kind } = opened(artifact, root);
      rmSync(path, { recursive: true, force: true });
      if (kind === "file") mkdirSync(path, { recursive: true });
      else writeFileSync(path, "a file where the listing opens a directory\n", "utf8");

      const outcome = await render(file, phase, root).then(
        (rendered) => ({ rendered }),
        (error: unknown) => ({ error }),
      );

      expect(
        outcome,
        `${artifact.span}: the render resolved every span over an unreadable artifact`,
      ).not.toHaveProperty("rendered");
      const error = (outcome as { error: unknown }).error;
      expect(error).toBeInstanceOf(InlineExecRenderError);
      const failures = (error as InlineExecRenderError).failures;
      // This artifact's span is the one failure — its siblings all resolve.
      expect(failures.map((f) => f.cmd)).toEqual([expect.stringContaining(artifact.span)]);
      // Loud: the reader's complaint reached the failure record rather than
      // `/dev/null`.
      expect(failures[0]!.stderr.trim(), `${artifact.span}: the refusal is silent`).not.toBe("");
      asserted++;
    }

    // Non-vacuity (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*): an ARTIFACTS list that lost its entries would pass the
    // loop over nothing.
    expect(asserted).toBe(ARTIFACTS.length);
    expect(asserted).toBeGreaterThan(0);
  }, SPAWN_BUDGET_MS);

  /**
   * The other side of the same fork, and the reason the guard is not a bare
   * refusal: a cold state root is tick one, not a defect. Each span renders
   * its placeholder as the block's whole content — asserted as a line, under
   * the block's open tag, so a placeholder appearing anywhere else in the
   * render cannot stand in for it.
   */
  it("the example plan template's artifact spans render their empty placeholders when the artifacts are absent", async () => {
    const { file, phase } = planTemplate();
    const root = mkTempDirSync("flume-example-prompts-cold-root-");
    scratch.push(root);
    for (const artifact of ARTIFACTS) {
      expect(existsSync(opened(artifact, root).path)).toBe(false);
    }

    const rendered = await render(file, phase, root);
    const lines = rendered.split("\n").map((l) => l.trimEnd());

    let asserted = 0;
    for (const artifact of ARTIFACTS) {
      const at = lines.indexOf(artifact.placeholder);
      expect(at, `${artifact.span}: no line renders ${artifact.placeholder}`).toBeGreaterThan(0);
      expect(lines[at - 1], `${artifact.span}: the placeholder is the block's content`).toMatch(
        /^<[a-z-]+>$/,
      );
      // Nothing was read, so nothing the artifact would have carried leaked.
      expect(rendered).not.toContain(artifact.sentinel);
      asserted++;
    }

    // Non-vacuity: an emptied ARTIFACTS list would pass the loop over nothing.
    expect(asserted).toBe(ARTIFACTS.length);
    expect(asserted).toBeGreaterThan(0);
  }, SPAWN_BUDGET_MS);

  /**
   * The same defect, read off the text so it cannot come back in a span no
   * case renders: a `||` fallback downstream of a pipe is unreachable, because
   * the pipeline reports its *last* stage's status and the last stage is the
   * digester (`head`, `tail`), which succeeds over an empty stream. A fallback
   * that cannot fire reads as a defence and is none — residue against
   * `.claude/rules/engineering.md`, *Loud or nothing*.
   */
  it("no shipped example prompt span carries a || fallback behind a pipe that swallows its status", () => {
    // Non-vacuity: a prompt set with no spans at all satisfies the absence,
    // and so does one where nothing pipes.
    expect(allSpans.length).toBeGreaterThan(0);
    expect(allSpans.filter(({ cmd }) => /\|(?!\|)/.test(cmd)).length).toBeGreaterThan(0);

    // Cut each span at the separators that end a pipeline; a `||` whose own
    // segment already piped is the defect.
    const swallowed = allSpans.filter(({ cmd }) =>
      cmd.split(/[;\n]/).some((segment) => {
        const fallback = segment.indexOf("||");
        return fallback >= 0 && /\|(?!\|)/.test(segment.slice(0, fallback));
      }),
    );

    expect(swallowed).toEqual([]);
  });

  /**
   * Agreement pin (`.claude/rules/engineering.md`, *A seam gate reads what the
   * real writer wrote*): one corpus root, declared twice. The chain spells it
   * to the planning agent through `entryExtension.per`'s hint; the template
   * spells it again in the span that indexes the corpus that agent cites into.
   * Both sides are read from what ships — the hint off the real factory's
   * chain, the span off the real markdown — so a root moved on one side is red
   * rather than a listing the agent quietly plans without.
   */
  it("the plan template's corpus span reads the root the plan-build per hint names", () => {
    const hint = planBuildChain.entryExtension?.per?.hint;
    expect(hint, "plan-build declares a `per` field carrying a hint").toBeDefined();
    // The hint spells a page under the corpus root, root first, with an
    // ellipsis between them.
    const root = /([A-Za-z0-9_.-]+)\/\.\.\./.exec(hint!)?.[1];
    expect(root, `a corpus root is readable from the per hint: ${hint}`).toBeDefined();

    const planSpans = allSpans
      .filter((s) => s.file === "plan.md")
      .map((s) => s.cmd);
    // Non-vacuity: a template carrying no spans satisfies any claim about one.
    expect(planSpans.length).toBeGreaterThan(0);

    const naming = planSpans.filter((cmd) =>
      new RegExp(`(?:^|[^A-Za-z0-9_./-])${root}(?![A-Za-z0-9_.-])`).test(cmd),
    );
    expect(naming).toHaveLength(1);
  });
});

/**
 * A chain is a plugin loaded into a host, not a library consumer resolving
 * its own copy (`src/flumeApi.ts`): every engine *value* arrives on the
 * factory's `api`, so a chain's only engine import is `import type`, erased
 * at runtime. A value import re-resolves the engine — two physical copies in
 * one process at equal versions, splitting `instanceof` and module state with
 * nothing reporting it — and each shipped chain under `examples/` is a "copy
 * this into your repo" artifact, so one slipping in teaches the shape the
 * contract forbids.
 *
 * Read off the source text, because the defect *is* the import statement:
 * TypeScript erases `import type` and keeps a value import whose bindings
 * went unused, so the loaded module graph cannot tell the two apart.
 */
describe("example chains — the engine arrives on the api, never through a value import", () => {
  /**
   * The name `package.json` declares, read off the manifest rather than
   * restated here (`.claude/rules/engineering.md`, *Derived state is computed,
   * never restated beside its source*): a literal is a second copy of the
   * published name, and a classifier holding a stale one skips the very
   * import it exists to catch.
   */
  const PACKAGE_NAME = (() => {
    const manifest = JSON.parse(
      readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
    ) as { readonly name?: string };
    if (manifest.name === undefined) {
      throw new Error("package.json declares no name");
    }
    return manifest.name;
  })();

  /**
   * The declared name — the only engine specifier a consumer's own chain can
   * write — and every relative spelling of the in-repo public entry, which is
   * how a chain shipped inside this repo reaches the same module.
   */
  const ENGINE = new RegExp(
    `^(?:${PACKAGE_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|(?:\\.\\.?\\/)+src\\/index\\.ts)$`,
  );

  /** One `import` statement the scan read, as the module states it. */
  interface ImportStatement {
    /** Everything between `import` and `from`, trimmed. */
    readonly clause: string;
    /** The module specifier, as spelled. */
    readonly spec: string;
  }

  /** What a module's import statements came to, read and counted. */
  interface ImportAccount {
    /**
     * Statements the module's code lines open `import` with — the
     * denominator the two partitions below sum to.
     */
    readonly stated: number;
    /** The read statements whose specifier names the engine. */
    readonly engine: readonly ImportStatement[];
    /** The read statements naming anything else. */
    readonly other: readonly ImportStatement[];
  }

  /**
   * Every `import <clause> from "<spec>"` the module states, off the code the
   * parser's own trivia leaves (`codeLines`,
   * `tests/helpers/commentCitations.ts`). A text-matched strip read the `/*`
   * inside a `"src/**"` fence glob as a comment opening and dropped every line
   * from there to the next terminator — and the case below is an absence
   * verdict, so a value import those lines hid would have read green.
   *
   * One regex over one statement shape, so it hands back the account rather
   * than the matches alone: `engine` plus `other` partition what the pattern
   * reached, and `stated` is what the module states. A spelling the pattern
   * does not reach — a single-quoted specifier, a side-effect
   * `import "pkg";` carrying no `from`, a statement closing without its
   * semicolon — leaves the sum short of `stated`, so the caller reds on it
   * rather than letting it drop out of the absence verdict
   * (`.claude/rules/engineering.md`, *A green verdict is proven
   * non-vacuous*).
   *
   * A statement is counted at the line it opens, column zero, which is where
   * a module's own imports sit: an `import` a template literal indents is
   * prompt text rather than a statement, and the reader's own `^` anchors the
   * same way (`codeLines`).
   */
  function importAccount(src: string): ImportAccount {
    const code = codeLines(src).map((entry) => entry.text);
    const read = [
      ...code.join("\n").matchAll(/^import\s+([\s\S]*?)\bfrom\s+"([^"]+)";/gm),
    ].map((m) => ({ clause: m[1]!.trim(), spec: m[2]! }));
    return {
      stated: code.filter((line) => /^import\b/.test(line)).length,
      engine: read.filter((i) => ENGINE.test(i.spec)),
      other: read.filter((i) => !ENGINE.test(i.spec)),
    };
  }

  it("the example-chain import scan accounts for every import statement each chain states, and every engine one is type-only", () => {
    const dir = fileURLToPath(new URL("../examples", import.meta.url));
    const chains = readdirSync(dir)
      .filter((f) => f.endsWith("-chain.ts"))
      .sort();
    // Vacuity pin: an empty directory listing would pass the filter below
    // over nothing.
    expect(chains.length).toBeGreaterThan(0);

    const valueImports: string[] = [];
    for (const name of chains) {
      const account = importAccount(readFileSync(join(dir, name), "utf8"));
      // The account, per file. A chain the scanner failed to read imports
      // from states none, and a statement the pattern never matched sums
      // short — either way the arithmetic reds here, where the absence
      // verdict below would have passed over a statement it never saw.
      expect(
        account.stated,
        `${name}: the chain states an import statement`,
      ).toBeGreaterThan(0);
      expect(
        account.engine.length + account.other.length,
        `${name}: read ${account.engine.length} engine + ${account.other.length} other, against ${account.stated} stated`,
      ).toBe(account.stated);
      expect(
        account.engine.length,
        `${name}: the scan found no engine import to classify`,
      ).toBeGreaterThan(0);
      valueImports.push(
        // Whitespace collapsed because a multi-line clause is one finding on
        // one line (`renderFindings`, `tests/helpers/repoProgram.ts`).
        ...account.engine
          .filter((i) => !i.clause.startsWith("type"))
          .map(
            (i) =>
              `${name}: import ${i.clause.replace(/\s+/g, " ")} from "${i.spec}"`,
          ),
      );
    }

    expectNoFindings(valueImports);
  });

  // The strip's own case, on a chain shaped like a consumer's: a fence glob
  // spelling `/*`, a value import below it, and a doc comment whose terminator
  // a text-matched strip closed its phantom block at — swallowing the import
  // the case above exists to catch. Both imports carry the declared name, so
  // this also drives the arm the shipped chains never reach: a consumer writes
  // the package name, not a relative path into `src/`.
  it("the example-chain import scan reads a value import placed below a writable-path glob", () => {
    const chain = [
      `import type { Chain } from "${PACKAGE_NAME}";`,
      "",
      "const build = {",
      '  writablePaths: ["src/**"],',
      "};",
      "",
      `import { Baton } from "${PACKAGE_NAME}";`,
      "",
      "/** The terminator the phantom block closed at. */",
      "export default build;",
      "",
    ].join("\n");

    const account = importAccount(chain);
    expect(account.engine.map((i) => i.clause)).toEqual([
      "type { Chain }",
      "{ Baton }",
    ]);
    expect(
      account.engine.filter((i) => !i.clause.startsWith("type")),
    ).toHaveLength(1);
    // The denominator is read off the same stripped code, so the glob line
    // hides the statement below it from neither side of the account.
    expect(account.stated).toBe(2);
    expect(account.engine.length + account.other.length).toBe(account.stated);
  });
});

/**
 * Declaration order is the loop's priority (`docs/CHAIN-AUTHORING.md`,
 * *Putting it together*): a bare `flume tick` takes the first phase down
 * `phases` whose flag is awake, and the supervisor starts children in that
 * order. A `humanOnly` phase is out of every sibling's `handoff` reach —
 * only `flume wake` puts its flag up — so a chain listing `phases[0]` there
 * puts its own highest-priority phase behind a hand-wake, and the loop can
 * never return to the head of its ladder on its own machinery. Every chain
 * under `examples/` is a "read this to learn the shape" artifact, so this
 * pins the relationship across all of them, not just plan-build.
 */
describe("example chains — entry phase is machine-wakeable", () => {
  const chains: Array<{ name: string; chain: Chain }> = [
    { name: "plan-build-chain.ts", chain: planBuildChain },
    { name: "backlog-groomer-chain.ts", chain: backlogGroomerChain },
    { name: "minimal-chain.ts", chain: minimalChain },
  ];

  it.each(chains)(
    "$name: phases[0] is absent from its own humanOnly list",
    ({ chain }) => {
      const entryPhase = chain.phases[0];
      expect(entryPhase).toBeDefined();
      expect(chain.humanOnly).not.toContain(entryPhase!.name);
    },
  );
});

/**
 * .claude/rules/engineering.md "The fix lands at the mechanism" — the flagship
 * example hand-rolled a "does pending.json parse" gate that
 * `docs/CHAIN-AUTHORING.md` itself documents as predating the `pendingGate`
 * builtin. Pins the swap: plan's gate list carries `pendingGate`'s identity
 * (`"pending-gate"`), not the hand-rolled gate's name.
 */
describe("plan-build-chain.ts — plan phase gates through the pendingGate builtin", () => {
  it("plan.gates contains a gate named 'pending-gate'", () => {
    const slices = planBuildChain.phases.filter((p) => p.name.startsWith("plan"));
    // Vacuity pin: every slice writes the queue, so the loop below is only
    // worth its green over a populated ladder.
    expect(slices.length).toBeGreaterThan(1);
    for (const slice of slices) {
      expect(slice.gates.map((g) => g.name), slice.name).toContain(
        "pending-gate",
      );
    }
  });
});

/**
 * spec/chain.md, *What a hook receives* — `shouldRun` is one of the chain's
 * five interpretation points, and the section's own worked case is a plan
 * phase deciding "build has a standing bail to reconcile" off
 * `TickContext.priorAttempts` rather than a `readdirSync` of the engine's
 * directory. No shipped example declared the hook at all, so an adopter
 * learning the shape from `examples/` never saw a phase decline a tick.
 *
 * Both verdicts are driven here on the slice that reads them — `plan-derive`,
 * the one woken by a queue with nothing in it and by a record only a
 * re-derive reconciles. The fixture's `cwd`/`flumeDir` point at a directory
 * that does not exist, so a predicate rebuilding either fact from the engine's
 * `prior-attempts/` directory would throw or answer differently and the pin
 * holds the "from `TickContext`" half of the claim too. The sibling slice's
 * own liveness — a listing of this chain's inbox, which no engine field
 * reports — is driven over a real directory in the ladder pin below.
 */
describe("plan-build-chain.ts — plan decides from the TickContext", () => {
  const planPhase = planBuildChain.phases.find((p) => p.name === "plan-derive");

  const openEntry = (tag: string): PendingEntry => ({
    tag,
    gate: { kind: "open" },
    dependsOnForks: [],
    kind: "work",
    files: { new: [], edit: [], retire: [] },
  });

  const standingBail: PriorAttempt = {
    mode: "clean-exit",
    spanBase: "1".repeat(40),
    spanHead: "1".repeat(40),
    finalMessage: "parked: the entry needs a wider fence",
    key: "entry",
    keyedAs: "PARKED-ENTRY",
    headSha: "0".repeat(40),
    at: "2026-09-11T00:00:00.000Z",
  };

  const ctx = (over: Partial<TickContext>): TickContext => ({
    cwd: "/nonexistent/plan-build-shouldRun-fixture",
    flumeDir: "/nonexistent/plan-build-shouldRun-fixture/.flume",
    ...over,
  });

  it("the plan-build example's plan phase declines a tick when nothing on disk gives it work", () => {
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): an undeclared hook, or an empty `pickable`, would make the
    // decline below assert nothing about a predicate that read the queue.
    expect(planPhase, "plan-build declares a plan-derive slice").toBeDefined();
    expect(
      planPhase!.shouldRun,
      "examples/plan-build-chain.ts: every plan slice declares `shouldRun` — " +
        "the hook is what this pin exists to drive",
    ).toBeTypeOf("function");

    const pickable = [openEntry("ALREADY-PICKABLE")];
    expect(pickable.length).toBeGreaterThan(0);

    expect(
      planPhase!.shouldRun!(
        ctx({ pending: pickable, pickable, priorAttempts: new Map() }),
      ),
    ).toBe(false);
  });

  it("the plan-build example's plan phase runs when the queue is empty or a prior attempt stands", () => {
    expect(planPhase!.shouldRun).toBeTypeOf("function");

    // Nothing build could pick — the queue is plan's to refill.
    expect(
      planPhase!.shouldRun!(
        ctx({ pending: [], pickable: [], priorAttempts: new Map() }),
      ),
    ).toBe(true);

    // Pickable work exists, but a record stands unreconciled: the decline
    // above must not swallow this case.
    const pickable = [openEntry("ALREADY-PICKABLE")];
    const priorAttempts = new Map([["PARKED-ENTRY", standingBail]]);
    expect(priorAttempts.size).toBeGreaterThan(0);
    expect(
      planPhase!.shouldRun!(
        ctx({ pending: pickable, pickable, priorAttempts }),
      ),
    ).toBe(true);
  });
});

/**
 * `.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered* — the inbox slice's window is a directory of the chain's own,
 * and "is it there" is the one question about a directory whose errno is not
 * portable (`.claude/rules/platform-facts.md`, *win32 reports a path through a
 * non-directory as not found*). The slice answered it from `code !== "ENOENT"`,
 * which reads an obstructed inbox as live on posix and as **drained** on
 * win32 — an operator's finding skipped silently on the host no lane here
 * runs. It now reads the engine's own descent off
 * `api.isDirectoryOrAbsentUnder`.
 *
 * Denied structurally — a plain file where the queue directory belongs —
 * because that is the one denial that bites on every host
 * (`.claude/rules/platform-facts.md`, *chmod denies nothing on win32*). The
 * two resolving arms ride beside the refusal so the descent is pinned for
 * what it still answers, not only for what it refuses.
 */
describe("plan-build-chain.ts — the inbox slice proves its own queue absent", () => {
  const inboxSlice = planBuildChain.phases.find((p) => p.name === "plan-inbox");

  let flumeDir: string;

  beforeEach(() => {
    flumeDir = join(mkTempDirSync("plan-build-inbox-probe-"), ".flume");
    mkdirSync(flumeDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(flumeDir, { recursive: true, force: true });
  });

  const live = (): boolean | undefined =>
    inboxSlice!.shouldRun!({
      cwd: join(flumeDir, ".."),
      flumeDir,
      pending: [],
      pickable: [],
      priorAttempts: new Map(),
    });

  it("the plan-build example's inbox slice reads an absent inbox as drained and a filled one as live", () => {
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a chain that lost the slice, or a slice with no hook,
    // would satisfy every verdict below by never running a predicate.
    expect(inboxSlice, "plan-build declares a plan-inbox slice").toBeDefined();
    expect(inboxSlice!.shouldRun).toBeTypeOf("function");

    expect(existsSync(join(flumeDir, "inbox"))).toBe(false);
    expect(live()).toBe(false);

    mkdirSync(join(flumeDir, "inbox"));
    expect(live()).toBe(false);

    writeFileSync(join(flumeDir, "inbox", "2026-09-11-report.md"), "finding\n");
    expect(live()).toBe(true);
  });

  it("the plan-build example's inbox slice refuses an obstructed inbox rather than reading it drained", () => {
    expect(inboxSlice!.shouldRun).toBeTypeOf("function");

    // A plain file at the queue's own path: present, and not a directory.
    writeFileSync(join(flumeDir, "inbox"), "not a directory\n");
    expect(existsSync(join(flumeDir, "inbox"))).toBe(true);

    expect(() => live()).toThrow(/is present but is not a directory/);
    // The refusal names the path an operator has to go fix, in the plain
    // spelling rather than the namespaced one the probe stats through.
    expect(() => live()).toThrow(join(flumeDir, "inbox"));
  });
});

/**
 * `.claude/rules/engine-boundary.md`, *Surface, not prescription* — the engine
 * offers `handoff` and reads nothing into it: which phase runs next is the
 * chain's verdict, and a chain whose plan is more than one job has to order
 * those jobs itself. Plan-build's plan was one phase, so the flagship never
 * showed slices sharing a dispatcher, and an adopter splitting plan had no
 * worked answer to "who decides what runs next" but a sibling's name
 * hardcoded in every handoff.
 *
 * Driven over the real phases the factory returns, against a scratch state
 * root this test owns: the first slice's window is a listing of
 * `<flumeDir>/inbox/`, a directory no engine field reports, so the facts the
 * ladder walks are put on disk here rather than stubbed behind the predicate
 * that reads them.
 *
 * What the hand-built `TickResult` here stands in for is the **build wave's**
 * own result — a refusal shape, or a wave that shipped. Driving one costs a
 * fanout tick whose afterCommit gates shell `pnpm tsc` and eslint per entry,
 * which is the measured cost the lane boundary excludes (spec/worktrees.md,
 * *The default test lane must stay fast*). The plan slices carry no such
 * gate, so every rung of theirs is driven off a real `Dispatcher.tick()` in
 * the describe below — the agreement claim this seam owes
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
describe("plan-build-chain.ts — the plan ladder", () => {
  const planSlices = planBuildChain.phases.filter((p) => p.name !== "build");
  const buildPhase = planBuildChain.phases.find((p) => p.name === "build");

  let flumeDir: string;
  const finding = (): string => join(flumeDir, "inbox", "2026-09-11-report.md");

  beforeEach(() => {
    flumeDir = join(mkTempDirSync("plan-build-ladder-"), ".flume");
    mkdirSync(join(flumeDir, "inbox"), { recursive: true });
  });

  afterEach(() => {
    rmSync(flumeDir, { recursive: true, force: true });
  });

  const openEntry: PendingEntry = {
    tag: "PICKABLE",
    gate: { kind: "open" },
    dependsOnForks: [],
    kind: "work",
    files: { new: [], edit: [], retire: [] },
  };

  const after = (over: Partial<TickResult>): TickResult => ({
    phaseName: "build",
    committed: true,
    gateResults: [],
    pendingAfter: [],
    pickableAfter: [],
    priorAttempts: new Map(),
    flumeDir,
    configDir: "/nonexistent/plan-build-ladder-fixture",
    shippedTags: [],
    revertedTags: [],
    ...over,
  });

  /** Where `phase` sends the baton after a tick with `over` folded in. */
  const from = (phase: Phase, over: Partial<TickResult> = {}): string[] =>
    phase.handoff(after({ phaseName: phase.name, ...over }));

  it("a shipped build wave hands the baton to the ladder's live rung", () => {
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a single-slice plan, or a chain that lost `build`, would
    // satisfy every routing claim below over a ladder with nothing to order.
    expect(
      planSlices.length,
      "plan-build's plan is a ladder — one slice orders nothing",
    ).toBeGreaterThan(1);
    expect(buildPhase, "plan-build declares a build phase").toBeDefined();
    // The declared list is build-first — the budget's priority — so every
    // routing claim below is the ladder's answer rather than the list read
    // back.
    expect(planBuildChain.phases.map((p) => p.name)).toEqual([
      buildPhase!.name,
      ...planSlices.map((p) => p.name),
    ]);
    const [first, second] = planSlices as [Phase, Phase];
    expect(planSlices.every((p) => p.concurrency === "singleton")).toBe(true);

    // A finding on disk: the slice that owns it is the ladder's first rung,
    // and a shipped wave answers with it rather than with a sibling's name.
    writeFileSync(finding(), "# a report from the field\n");
    expect(from(buildPhase!, { shippedTags: ["SHIPPED"] })).toEqual([
      first.name,
    ]);

    // Drained, and the baton falls through to the next rung down.
    rmSync(finding());
    expect(from(buildPhase!, { shippedTags: ["SHIPPED"] })).toEqual([
      second.name,
    ]);

    // Below the ladder: build while the queue carries work.
    const pickable = { pendingAfter: [openEntry], pickableAfter: [openEntry] };
    expect(from(buildPhase!, { shippedTags: ["SHIPPED"], ...pickable })).toEqual(
      [buildPhase!.name],
    );
  });

  it("a build wave that refused wakes the slice that reconciles it, whatever is pickable", () => {
    const pickable = { pendingAfter: [openEntry], pickableAfter: [openEntry] };
    const derive = planSlices[planSlices.length - 1]!;

    // Vacuity pin: with the queue pickable and nothing live above it, the
    // ladder's own answer is build — so each refusal below is the refusal
    // moving the verdict, not the default.
    expect(from(buildPhase!, { shippedTags: ["SHIPPED"], ...pickable })).toEqual([
      buildPhase!.name,
    ]);

    // The agent exited without committing.
    expect(
      from(buildPhase!, { committed: false, noCommit: "clean-exit", ...pickable }),
    ).toEqual([derive.name]);

    // The commit landed and a `shipped` predicate declined it — a park.
    expect(
      from(buildPhase!, {
        entries: [
          {
            tag: "PICKABLE",
            extension: {},
            committed: true,
            shipped: false,
            reverted: false,
            mergeOutcome: "not-shipped",
          },
        ],
        ...pickable,
      }),
    ).toEqual([derive.name]);

    // A cherry-pick conflict is not a refusal: the next wave retries it from
    // the new base, so the ladder decides as usual.
    expect(
      from(buildPhase!, {
        entries: [
          {
            tag: "PICKABLE",
            extension: {},
            committed: true,
            shipped: false,
            reverted: false,
            mergeOutcome: "cherry-pick-conflict",
          },
        ],
        ...pickable,
      }),
    ).toEqual([buildPhase!.name]);
  });

  it("a build wave whose shipped hook threw wakes the ladder, not the re-derive", () => {
    const pickable = { pendingAfter: [openEntry], pickableAfter: [openEntry] };
    const derive = planSlices[planSlices.length - 1]!;
    // One landed span the tick did not ship — the fate a declining predicate
    // and a throwing one both wear (`entries[].mergeOutcome`).
    const notShipped = {
      tag: "PICKABLE",
      extension: {},
      committed: true,
      shipped: false,
      reverted: false,
      mergeOutcome: "not-shipped" as const,
    };

    // Vacuity pin: that fate on its own is the park the re-derive reconciles,
    // so the ship-stage record below is what moves the verdict — and the
    // ladder's own answer for this disk is build, which is the direction the
    // record has to reach.
    expect(from(buildPhase!, { entries: [notShipped], ...pickable })).toEqual([
      derive.name,
    ]);
    expect(
      from(buildPhase!, { shippedTags: ["SHIPPED"], ...pickable }),
    ).toEqual([buildPhase!.name]);

    // Same fate, and the engine names the cause: the chain's own `shipped`
    // threw over that span, so no verdict on it was ever made. Plan cannot
    // resolve a broken hook, and the ladder decides as usual.
    expect(
      from(buildPhase!, {
        entries: [notShipped],
        shipFailures: [
          {
            tag: "PICKABLE",
            quarantineKey: "PICKABLE@0",
            signature: "Error: shipped hook boom",
            message: "shipped hook boom",
          },
        ],
        ...pickable,
      }),
    ).toEqual([buildPhase!.name]);

    // The record is read by tag, not counted: a throw blamed on a sibling
    // span leaves this entry's park a park.
    expect(
      from(buildPhase!, {
        entries: [notShipped],
        shipFailures: [
          {
            tag: "OTHER",
            quarantineKey: "OTHER@0",
            signature: "Error: shipped hook boom",
            message: "shipped hook boom",
          },
        ],
        ...pickable,
      }),
    ).toEqual([derive.name]);
  });
});

/**
 * `.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote* — the ladder's claim is that the chain's `handoff` and the engine's
 * `TickResult` agree, and a fixture folded by the tester's hand re-authors
 * the engine's half of that vocabulary. A field renamed, dropped, or filled
 * differently in `src/Dispatcher.ts` then ships green over a suite that
 * still hands the old shape to `handoff`.
 *
 * So every rung is walked here by `Dispatcher.tick()` itself: the real
 * dispatcher provisions the slice's worktree, invokes the agent, carries the
 * commit back to trunk through its own gates, re-reads the queue, hands the
 * result it built to plan-build's own `handoff`, and writes the answer to the
 * baton — `awakeAfter` is that baton, so nothing between the two sides is
 * this test's. What stays the test's is the disk the ladder reads (a finding
 * under `<flumeDir>/inbox/`, the queue under `<flumeDir>/plan/`) and the
 * agent, which stands in for the model with a `git commit` — the section's
 * subject is the result the engine builds around that commit, not the
 * content the model would have written.
 *
 * Fast lane: no Node startup, no agent process, no gate that shells a
 * package manager — plan-build's plan slices gate on `pendingGate` alone. Raw
 * git plumbing on a temp fixture is not a lane trigger (spec/worktrees.md,
 * *The default test lane must stay fast*).
 */
describe("plan-build-chain.ts — the plan ladder over a real tick", () => {
  /** What the re-derive leg files: pickable, and inside build's fence. */
  const filedEntry = {
    tag: "LADDER-PICKABLE",
    gate: { kind: "open" },
    dependsOnForks: [],
    files: {
      new: [],
      edit: [{ path: "src/seed.ts", description: "the work this entry ships" }],
      retire: [],
    },
    summary: "one entry for the rung below the ladder",
    per: { path: "spec/loop.md", section: "The baton" },
    tests: [],
    acceptance: "the ladder hands the baton to build",
  };

  /** The agent's whole contribution: a commit the engine has to classify. */
  const commits =
    (message: string, edit: (cwd: string) => void) =>
    async (cwd: string): Promise<void> => {
      edit(cwd);
      await exec("git", ["add", "-A"], { cwd });
      await exec("git", ["commit", "-q", "-m", message], { cwd });
    };
  /** An agent that exits clean having produced nothing. */
  const commitsNothing = async (): Promise<void> => {};

  /** One drive: a fixture repo, the chain built from its roots, and a tick over both. */
  interface Ladder {
    fx: Fixture;
    /** Handed to `buildFlumeApi`, and spread into every `Dispatcher` below. */
    paths: FlumePaths;
    api: FlumeApi;
    chain: Chain;
    /** The finding the inbox slice routes, absolute. */
    report: string;
    tick: (
      name: string,
      act: (cwd: string) => Promise<void>,
    ) => Promise<TickOutcome>;
  }

  /**
   * The drive's disk, and plan-build built from the roots the drive ticks: one
   * `FlumePaths` object handed to `buildFlumeApi` and spread into every
   * `Dispatcher` here, so the api the chain composed against is the api a
   * tick at that repo resolves.
   *
   * The module-scope `EXAMPLE_PATHS` build is this checkout's roots, which the
   * pure shape reads above may hold because they tick nothing. Handing it to a
   * dispatcher driving a temp fixture puts the two halves of one seam on two
   * different repos (`.claude/rules/engineering.md`, *A seam gate reads what
   * the real writer wrote*): the first chain to resolve state from `api.paths`
   * would reach into the working tree the suite runs from, and every leg below
   * would still be green.
   */
  async function ladderDrive(): Promise<Ladder> {
    const fx = await makeFixture();
    try {
      const paths: FlumePaths = {
        repoRoot: fx.repo,
        configDir: fx.configDir,
        flumeDir: join(fx.repo, ".flume"),
      };
      const api = buildFlumeApi(paths);
      const { chain } = planBuildFactory(api);
      const { repoRoot: repo, configDir, flumeDir } = paths;
      const report = join(flumeDir, "inbox", "2026-09-11-report.md");

      // The disk the ladder reads, committed: a singleton runs in a fresh
      // worktree, which holds tracked content only, so an uncommitted
      // finding is simply absent where the agent runs.
      mkdirSync(join(flumeDir, "inbox"), { recursive: true });
      // The queue directory, present and empty — and a placeholder inside
      // it, because git holds no empty directory and the fence admits only
      // `*.json` (`spec/pending.md`, *The ledger is a directory — one entry
      // per file*).
      mkdirSync(join(flumeDir, "plan", "pending"), { recursive: true });
      writeFileSync(report, "# a report from the field\n");
      writeFileSync(join(flumeDir, "plan", "pending", ".gitkeep"), "");
      await exec("git", ["add", "-A"], { cwd: repo });
      await exec("git", ["commit", "-q", "-m", "seed the plan artifacts"], {
        cwd: repo,
      });

      // The real `Phase.promptPath` ("prompts/plan.md"), resolved against a
      // config dir this test owns. The shipped prompt's body is not this
      // seam — it is the agent's input, and the agent here is a stub — while
      // its inline-exec spans would put `pnpm tsc` on the fast lane once per
      // tick below.
      mkdirSync(join(configDir, "prompts"), { recursive: true });
      writeFileSync(
        join(configDir, "prompts", "plan.md"),
        "{{SLICE_JOB}}\n\n{{PENDING_SCHEMA}}\n",
      );

      /**
       * One real tick of `name`, with exactly that phase awake so the
       * returned `awakeAfter` is this tick's handoff and no leftover flag.
       */
      const tick = async (
        name: string,
        act: (cwd: string) => Promise<void>,
      ): Promise<TickOutcome> => {
        const baton = new Baton(flumeDir);
        for (const p of chain.phases) baton.sleep(p.name);
        baton.wake(name);
        const outcome = await new Dispatcher({
          ...paths,
          agent: {
            name: "ladder-stub",
            async invoke({ cwd }) {
              await act(cwd);
              return { exitCode: 0, stdout: "", stderr: "" };
            },
          },
          chainLoader: async () => ({ chain, worktreesBase: undefined }),
          log: silent,
        }).tick();
        // Vacuity pin: a declined, hibernated or failed tick answers with a
        // baton the chain's `handoff` never saw, and every leg below would
        // be asserting over the flags this test set itself.
        expect(outcome.hibernated, outcome.summary).toBe(false);
        expect(outcome.failed, outcome.summary).toBeUndefined();
        expect(outcome.declined, outcome.summary).toBeUndefined();
        expect(outcome.result?.phaseName, outcome.summary).toBe(name);
        expect(outcome.result?.flumeDir).toBe(flumeDir);
        return outcome;
      };

      return { fx, paths, api, chain, report, tick };
    } catch (err) {
      await fx.cleanup();
      throw err;
    }
  }

  it("the plan-build chain the ladder drive ticks is built from the fixture repo's roots", async () => {
    const l = await ladderDrive();
    try {
      // The chain's half: the api plan-build composed against carries the
      // dispatcher's own roots, by identity — the same three strings, not
      // two resolutions that agree today. Pinned per root, because
      // `api.paths` also carries the offset the engine computed from them
      // (`stateRootRel`), so it is the roots that are identity-same and not
      // the object around them (spec/chain.md, *Per-run artifacts belong
      // under `FLUME_DIR`*).
      expect(l.api.paths.repoRoot).toBe(l.paths.repoRoot);
      expect(l.api.paths.configDir).toBe(l.paths.configDir);
      expect(l.api.paths.flumeDir).toBe(l.paths.flumeDir);
      expect(l.api.paths.stateRootRel).toBe(".flume");
      expect(l.paths).toEqual({
        repoRoot: l.fx.repo,
        configDir: l.fx.configDir,
        flumeDir: join(l.fx.repo, ".flume"),
      });
      // Named against the roots a module-scope build would have handed it:
      // this checkout's, which no tick here runs against.
      expect(l.paths.repoRoot).not.toBe(EXAMPLE_PATHS.repoRoot);
      expect(l.paths.flumeDir).not.toBe(EXAMPLE_PATHS.flumeDir);

      // The engine's half, off a real tick of that chain through the drive's
      // own `tick`: the state root the dispatcher resolved is the fixture's.
      // A plan slice, because this fixture writes `prompts/plan.md` alone and
      // build wants an assigned entry — which phase the chain declares first
      // is a scheduling fact, and nothing here is about it.
      const slice = l.chain.phases.find((p) => p.name !== "build");
      expect(slice, "plan-build declares a plan slice").toBeDefined();
      const outcome = await l.tick(slice!.name, commitsNothing);
      expect(outcome.result?.flumeDir).toBe(l.paths.flumeDir);
      expect(outcome.result?.flumeDir).not.toBe(EXAMPLE_PATHS.flumeDir);
    } finally {
      await l.fx.cleanup();
    }
  });

  it("plan-build's plan ladder routes the baton from a TickResult the dispatcher produced", async () => {
    const l = await ladderDrive();
    try {
      const { report, tick } = l;
      const { flumeDir } = l.paths;
      const planSlices = l.chain.phases.filter((p) => p.name !== "build");
      const buildPhase = l.chain.phases.find((p) => p.name === "build");
      // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
      // non-vacuous"): a one-slice plan, or a chain that lost `build`, would
      // satisfy the routing below over a ladder with nothing to order.
      expect(
        planSlices.length,
        "plan-build's plan is a ladder — one slice orders nothing",
      ).toBe(2);
      expect(buildPhase, "plan-build declares a build phase").toBeDefined();
      const [inbox, derive] = planSlices as [Phase, Phase];

      // The finding is still on disk after the slice committed: a window
      // wider than one tick's budget re-wakes its own slice.
      const held = await tick(
        inbox.name,
        commits("plan: record what the report says", (cwd) =>
          writeFileSync(join(cwd, ".flume", "plan", "state.md"), "# state\n"),
        ),
      );
      expect(held.result?.committed).toBe(true);
      expect(held.result?.gateResults.length).toBeGreaterThan(0);
      expect(held.result?.gateResults.every((g) => g.ok)).toBe(true);
      expect(held.awakeAfter).toEqual([inbox.name]);

      // Same window, and this time the slice closed nothing: it does not
      // re-wake itself, so the tick it would have spent on the same wall
      // goes to the rung above instead.
      const unroutable = await tick(inbox.name, commitsNothing);
      expect(unroutable.result?.committed).toBe(false);
      expect(unroutable.noCommit).toBe("clean-exit");
      expect(unroutable.awakeAfter).toEqual([derive.name]);

      // The exclusion is the slice's own: its sibling still answers with the
      // rung above, whose window is open — and that answer names the excluded
      // slice straight back, which is how deep a per-tick exclusion goes. A
      // wall the two keep alternating over is the repeated-failure backstop's
      // (`spec/loop.md`, *Repeated identical failures — quarantine, then
      // abort*), never this set's.
      const sibling = await tick(derive.name, commitsNothing);
      expect(sibling.result?.committed).toBe(false);
      expect(sibling.awakeAfter).toEqual([inbox.name]);

      // Drained — through a commit the engine carried back to the trunk the
      // ladder's predicate reads — and the baton falls to the next rung.
      const drained = await tick(
        inbox.name,
        commits("plan: drain the inbox", (cwd) =>
          rmSync(join(cwd, ".flume", "inbox", "2026-09-11-report.md")),
        ),
      );
      expect(drained.result?.committed).toBe(true);
      expect(drained.result?.gateResults.length).toBeGreaterThan(0);
      expect(drained.result?.gateResults.every((g) => g.ok)).toBe(true);
      // git removes the directory with its last tracked file, so the drained
      // state the predicate answers on is the ENOENT leg of its own read.
      expect(existsSync(report)).toBe(false);
      expect(existsSync(join(flumeDir, "inbox"))).toBe(false);
      expect(drained.awakeAfter).toEqual([derive.name]);

      // Nothing above, nothing pickable, and the slice that would refill the
      // queue just declined to: hibernation, read off the engine's own
      // post-tick re-read of the queue.
      const quiet = await tick(derive.name, commitsNothing);
      expect(quiet.result?.committed).toBe(false);
      expect(quiet.result?.pickableAfter).toEqual([]);
      expect(quiet.awakeAfter).toEqual([]);

      // The re-derive files one entry. `pickableAfter` is the dispatcher's
      // own verdict over the queue this commit wrote — the fact the ladder's
      // bottom rung turns on.
      const refilled = await tick(
        derive.name,
        commits("plan: file one entry", (cwd) =>
          // One file, named for the entry's tag — a producer adds an entry by
          // adding a file (`spec/pending.md`, *The ledger is a directory —
          // one entry per file*).
          writeFileSync(
            join(
              cwd,
              ".flume",
              "plan",
              "pending",
              entryFileName(filedEntry.tag),
            ),
            `${JSON.stringify(filedEntry, null, 2)}\n`,
          ),
        ),
      );
      expect(refilled.result?.committed).toBe(true);
      expect(
        refilled.result?.gateResults.filter(
          (g) => g.gate === "pending-gate" && g.ok,
        ),
      ).toHaveLength(1);
      expect(refilled.result?.pickableAfter.map((e) => e.tag)).toEqual([
        filedEntry.tag,
      ]);
      expect(refilled.awakeAfter).toEqual([buildPhase!.name]);
    } finally {
      await l.fx.cleanup();
    }
  });
});

/**
 * A gate context whose assignment names `tests` as the entry's `tests[]`, over
 * the tree at `tree`.
 *
 * Two blocks judge plan-build's `tests[]` wrapper — the one below over a
 * hand-authored payload on its refusal arms, the one after it over a report
 * vitest itself wrote — and what a per-entry gate is handed is the same fact
 * for both: the wrapper reads the entry off `assignment` and the tree the
 * reporter's filenames are relative to off `cwd`.
 */
const ctxJudging = (tests: unknown, tree: string): GateContext => ({
  cwd: tree,
  repoRoot: tree,
  checkoutRoot: tree,
  flumeDir: join(tree, ".flume"),
  stateRootRel: ".flume",
  configDir: join(tree, ".flume"),
  pendingDir: join(tree, ".flume", "plan", "pending"),
  phaseName: "build",
  commitSha: "c".repeat(40),
  baseSha: "b".repeat(40),
  touchedPaths: [],
  assignment: {
    entry: {
      tag: "NAMED-BEHAVIOR",
      gate: { kind: "open" },
      dependsOnForks: [],
      kind: "work",
      files: { new: [], edit: [], retire: [] },
      tests,
    } satisfies PendingEntry,
    steps: [],
  },
  log: () => {},
});

/**
 * `.claude/rules/engine-boundary.md`, *Surface, not prescription* — the engine
 * offers the injection points (`GateContext.assignment`, `GateResult.details`) and
 * reads none of `tests[]`; judging a declared extension field is the chain's.
 * Plan-build declared the field and judged nothing, so the flagship taught the
 * shape of acceptance-driven backpressure without the gate that makes it
 * load-bearing — a `tests[]` line a shipped entry never had to earn.
 *
 * The refusal drives the gate object the factory returns, not a wrapper the
 * test re-composes (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*): the stub suite enters through a doctored
 * `api.shellGate`, so the composition under test — wrapper, options, placement
 * — is the one plan-build hands `build`. The reporter payload stays hand-authored,
 * which the same section's carve-out allows for these arms: a real vitest run
 * cannot be made to emit "a named behavior with no passing test" on demand.
 * The credit arm is an agreement claim and is driven over the reporter's own
 * output in the block after this one.
 */
describe("plan-build-chain.ts — the entry's tests[] is judged on the merge candidate", () => {
  /** vitest's `--reporter=json` shape, trimmed to the keys the judge reads. */
  const report = (file: string, fullName: string, status: string) =>
    JSON.stringify({
      numTotalTestSuites: 1,
      success: true,
      numPassedTests: 1,
      testResults: [
        { name: `/repo/${file}`, status, assertionResults: [{ fullName, status }] },
      ],
    });

  /**
   * The vitest gate plan-build ships to `build`, with the runner's spawn — and
   * nothing above it — replaced. The doctored `api.shellGate` still builds
   * the real gate from the real options the factory passed, then answers
   * green having written the caller's report to the file those options told
   * vitest to write, standing in for the `pnpm vitest` process. Everything the chain composes on top (which wrapper,
   * which placement, which command) comes from the factory, so unwrapping
   * `vitestOnCandidate` there fails every case below.
   */
  const shippedVitestGate = (details: string): Gate => {
    const api = buildFlumeApi(EXAMPLE_PATHS);
    const doctored: FlumeApi = {
      ...api,
      shellGate: (opts) => ({
        ...api.shellGate(opts),
        run: async () => {
          const told = opts.args.find((a) => a.startsWith("--outputFile="));
          if (told === undefined) {
            throw new Error(`plan-build's suite told vitest no report file: ${opts.args.join(" ")}`);
          }
          writeFileSync(told.slice("--outputFile=".length), details);
          return { ok: true, message: `${opts.name} green` };
        },
      }),
    };
    const gate = planBuildFactory(doctored)
      .chain.phases.find((p) => p.name === "build")
      ?.gates.find((g) => g.name === "vitest");
    expect(gate, "plan-build's build phase declares a vitest gate").toBeDefined();
    return gate!;
  };

  const ctxNaming = (tests: unknown): GateContext => ctxJudging(tests, "/repo");

  const PINNED = "a behavior somebody pinned";
  const FILE = "tests/thing.test.ts";

  it("the vitest gate plan-build ships to build refuses an entry whose named behavior has no passing test", async () => {
    const gate = shippedVitestGate(
      report(FILE, `thing > ${PINNED}`, "passed"),
    );

    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): the same gate over the same report passes the entry that
    // names the behavior the report carries. Without this the refusals below
    // would hold just as well for a gate that refuses everything, or one whose
    // judged set is empty because `tests[]` never reached it.
    const earned = await gate.run(
      ctxNaming([{ path: FILE, asserts: PINNED }]),
    );
    expect(earned.ok, earned.message).toBe(true);
    expect(earned.message).toContain("1 named behavior(s)");

    // No test carries the line.
    const unnamed = await gate.run(
      ctxNaming([{ path: FILE, asserts: "a behavior nobody pinned" }]),
    );
    expect(unnamed.ok).toBe(false);
    expect(unnamed.message).toContain("1 of 1 named behavior(s)");
    expect(unnamed.details).toContain(`- ${FILE}: a behavior nobody pinned`);

    // A test carries the line, but not in the file the entry declared — the
    // `path` half of the declaration is judged too, not decoration beside it.
    const elsewhere = await gate.run(
      ctxNaming([{ path: "tests/other.test.ts", asserts: PINNED }]),
    );
    expect(elsewhere.ok).toBe(false);
    expect(elsewhere.details).toContain(`- tests/other.test.ts: ${PINNED}`);

    // The line's test exists and ran, but failed: a red test names nothing.
    const red = shippedVitestGate(report(FILE, `thing > ${PINNED}`, "failed"));
    expect((await red.run(ctxNaming([{ path: FILE, asserts: PINNED }]))).ok).toBe(
      false,
    );

    // Green suite, unreadable report: every line would pass vacuously.
    const blind = shippedVitestGate("no json here");
    expect(
      (await blind.run(ctxNaming([{ path: FILE, asserts: PINNED }]))).ok,
    ).toBe(false);
  });

  it("the vitest gate plan-build ships to build refuses a named behavior whose only passing test is a same-tailed file elsewhere in the tree", async () => {
    // The reported file shares the declared path's tail and is a different
    // file — the declaration names the fixture's path, the report names it
    // under a vendored prefix — so the line it carries pins nothing the entry
    // declared.
    const sameTailed = shippedVitestGate(
      report(`vendor/${FILE}`, `thing > ${PINNED}`, "passed"),
    );

    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): the identical judgement over the declared file itself
    // passes, so the refusal below is the path comparison and not a gate that
    // refuses every report.
    const atThePath = await shippedVitestGate(
      report(FILE, `thing > ${PINNED}`, "passed"),
    ).run(ctxNaming([{ path: FILE, asserts: PINNED }]));
    expect(atThePath.ok, atThePath.message).toBe(true);

    const credited = await sameTailed.run(
      ctxNaming([{ path: FILE, asserts: PINNED }]),
    );
    expect(credited.ok, credited.message).toBe(false);
    expect(credited.details).toContain(`- ${FILE}: ${PINNED}`);

    // Exact, not narrow: the same report credits the same line the moment the
    // entry declares the file it actually ran in.
    const declared = await sameTailed.run(
      ctxNaming([{ path: `vendor/${FILE}`, asserts: PINNED }]),
    );
    expect(declared.ok, declared.message).toBe(true);
  });

  it("the gate plan-build ships to build asks its runner for the JSON report the judge reads", async () => {
    // Read off the undoctored chain: the command and placement under test are
    // the ones a real tick spawns, not the stub's.
    const buildPhase = planBuildChain.phases.find((p) => p.name === "build");
    const shipped = buildPhase?.gates.find((g) => g.name === "vitest");
    expect(shipped, "plan-build's build phase declares a vitest gate").toBeDefined();
    expect(shipped!.when).toBe("afterMerge");
    expect(shipped!.command).toContain("--reporter=json");

    // An entry naming nothing has nothing to judge, and the wrapper hands the
    // suite's own verdict straight back — vacuous by design, spelled rather
    // than inherited. Driven on the shipped gate over a stub suite, so this
    // never spawns the runner `command` names.
    const nothingNamed = await shippedVitestGate(
      report(FILE, `thing > ${PINNED}`, "passed"),
    ).run(ctxNaming(undefined));
    expect(nothingNamed.ok).toBe(true);
    expect(nothingNamed.message).toBe("vitest green");
  });
});

/**
 * The same wrapper, over a report vitest itself wrote
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). The block above drives the refusal arms, whose inputs no real run
 * can be asked to produce; crediting a declared line is an agreement claim —
 * the reporter writes a payload to the file the chain told it to, the chain
 * reads it back from there and judges the line against it — and both sides of that coming from
 * the tester's hand would pin this file's idea of the reporter's vocabulary,
 * leaving a one-sided change green.
 *
 * What is substituted is the launcher and nothing above it: the fixture's
 * suite is reached as node over vitest's own entry point rather than through
 * `pnpm`, which is how a suite reaches the tool it is testing with
 * (`.claude/rules/platform-facts.md`, *A package-manager shim carries the
 * manager's state into a gate*). The flags after the tool's own name are the
 * chain's, passed through unread, and the rewrite is counted so a chain that
 * stopped routing its suite through a shim reds here rather than quietly
 * spawning something else.
 *
 * A vitest project of its own, not this repository: the claim is about one
 * named line, and running this suite inside itself would pay minutes for the
 * same report (spec/worktrees.md, *The default test lane must stay fast*).
 * `node_modules` arrives by symlink, never by install — nothing here runs one,
 * which is the condition `.claude/rules/platform-facts.md`, *pnpm deletes a
 * symlinked `node_modules` on install*, bounds.
 */
describe("plan-build-chain.ts — the entry's tests[] is judged over the reporter's own output", () => {
  /** The fixture project, and the one test file a declaration can name. */
  let project: string;
  const JUDGED_FILE = "tests/judged.test.ts";

  /**
   * The title the fixture's one test carries. Unique per run, so a credited
   * line can only have come from the report this run's own vitest wrote.
   */
  let titled: string;

  /** The gate plan-build ships to `build`, its launcher the one substitution. */
  let gate: Gate;

  /** One argv per `shellGate` whose tool the rewrite replaced. */
  const relaunched: string[][] = [];

  beforeAll(() => {
    project = mkTempDirSync("flume-plan-build-report-");
    titled = `a behavior the entry named in ${basename(project)}`;
    writeFileSync(
      join(project, "package.json"),
      `{ "name": "plan-build-report-fixture", "private": true, "type": "module" }\n`,
    );
    writeFileSync(
      join(project, "vitest.config.ts"),
      `import { defineConfig } from "vitest/config";\n` +
        `export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });\n`,
    );
    mkdirSync(join(project, "tests"), { recursive: true });
    writeFileSync(
      join(project, JUDGED_FILE),
      `import { describe, expect, it } from "vitest";\n\n` +
        `describe("the judged suite", () => {\n` +
        `  it(${JSON.stringify(titled)}, () => {\n` +
        `    expect(1).toBe(1);\n` +
        `  });\n});\n`,
    );
    symlinkSync(
      join(EXAMPLE_PATHS.repoRoot, "node_modules"),
      join(project, "node_modules"),
      "dir",
    );

    const api = buildFlumeApi(EXAMPLE_PATHS);
    const relaunching: FlumeApi = {
      ...api,
      shellGate: (opts) => {
        const [tool, ...flags] = opts.args;
        if (tool !== "vitest") return api.shellGate(opts);
        const vitest = resolveVitest(project);
        const args = [...vitest.args, ...flags];
        relaunched.push([vitest.command, ...args]);
        return api.shellGate({ ...opts, cmd: vitest.command, args });
      },
    };
    const shipped = planBuildFactory(relaunching)
      .chain.phases.find((p) => p.name === "build")
      ?.gates.find((g) => g.name === "vitest");
    expect(shipped, "plan-build's build phase declares a vitest gate").toBeDefined();
    gate = shipped!;
  });

  afterAll(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it("the plan-build example's report reader reads the report a real vitest run wrote to the file the gate told it", async () => {
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): the gate driven below is the chain's own composition, and
    // it reaches vitest through the one shellGate whose tool the rewrite
    // replaced — its spawn is the chain's command with the launcher swapped,
    // so the report the reader is handed is a real run's.
    expect(relaunched, "plan-build routes its suite through one shellGate").toHaveLength(1);
    expect(gate.command).toBe(relaunched[0]!.join(" "));

    const credited = await gate.run(
      ctxJudging([{ path: JUDGED_FILE, asserts: titled }], project),
    );
    // The report the reader read is this run's own: the line it credited is
    // carried by no report but the one vitest just wrote, at the file the
    // gate's own command names — and taken away once it was read.
    expect(credited.ok, credited.message).toBe(true);
    expect(credited.message).toContain("1 named behavior(s) each have a passing test");
    const told = relaunched[0]!.find((a) => a.startsWith("--outputFile="));
    expect(told, "plan-build's suite tells vitest where to write its report").toBeDefined();
    expect(existsSync(told!.slice("--outputFile=".length))).toBe(false);

    // A line the report does not carry reaches the per-line refusal, which
    // only a reader that found the report can reach — the unreadable-report
    // arm names no line at all.
    const missing = await gate.run(
      ctxJudging([{ path: JUDGED_FILE, asserts: "a behavior nobody titled" }], project),
    );
    expect(missing.ok).toBe(false);
    expect(missing.message).toContain("1 of 1 named behavior(s)");
    expect(missing.details).toContain(`- ${JUDGED_FILE}: a behavior nobody titled`);
  });

  it("the plan-build example's tests[] gate judges a declared line over a report a real vitest run produced", async () => {
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): the declared line the fixture's test actually carries is
    // credited, so each refusal below is the judgement and not a gate that
    // refuses every run.
    const earned = await gate.run(
      ctxJudging([{ path: JUDGED_FILE, asserts: titled }], project),
    );
    expect(earned.ok, earned.message).toBe(true);

    // The `asserts` half, against the names the reporter gave the tests it
    // ran: a line the reported full name does not carry is unpinned, however
    // near it sits to one that does.
    const overreaching = `${titled} and then some`;
    const unnamed = await gate.run(
      ctxJudging([{ path: JUDGED_FILE, asserts: overreaching }], project),
    );
    expect(unnamed.ok, unnamed.message).toBe(false);
    expect(unnamed.details).toContain(`- ${JUDGED_FILE}: ${overreaching}`);

    // The `path` half, against the absolute filenames the reporter wrote: a
    // same-tailed path this run never collected credits nothing.
    const elsewhere = await gate.run(
      ctxJudging([{ path: `vendor/${JUDGED_FILE}`, asserts: titled }], project),
    );
    expect(elsewhere.ok, elsewhere.message).toBe(false);
    expect(elsewhere.details).toContain(`- vendor/${JUDGED_FILE}: ${titled}`);
  });
});
/**
 * spec/chain.md, *What a gate receives* — `entry` and `baseSha` are the two
 * facts a per-entry gate most needs, and no shipped example read `baseSha` at
 * all, so the value an adopter needs to tell "the tick created this path"
 * from "it was already there" looked unavailable. Plan-build now judges the
 * entry's `files` classes against the span they claim to describe
 * (`declaredFilesGate`), reading the pick, the span's base, its tip and its
 * touched paths off the context rather than re-deriving any of them.
 *
 * Driven over a stub at-sha reader: every refusal here is a tree state a real
 * repo cannot be made to produce on demand, and refusal tests keep their
 * hand-authored input (`.claude/rules/engineering.md`, *A seam gate reads what
 * the real writer wrote*). The stub records the refs it was asked for, which is
 * how the "reads the span's base sha off the context" half is pinned rather
 * than assumed — the fixture's `repoRoot` names a directory that does not
 * exist, so a gate that shelled git itself would throw instead.
 */
describe("plan-build-chain.ts — the entry's file classes are judged against the span", () => {
  const BASE = "b".repeat(40);
  const TIP = "c".repeat(40);
  const TAG = "DECLARED-FILES-FIXTURE";

  /** A stub of `api.git.readFileAtRef` over a ref → paths world. */
  const readerOver = (world: Record<string, string[]>) => {
    const asked: Array<{ ref: string; path: string }> = [];
    return {
      asked,
      read: async (_repoRoot: string, ref: string, path: string) => {
        asked.push({ ref, path });
        return world[ref]?.includes(path) ? `contents of ${path}` : null;
      },
    };
  };

  const entryDeclaring = (
    files: Partial<PendingEntry["files"]>,
  ): PendingEntry => ({
    tag: TAG,
    gate: { kind: "open" },
    dependsOnForks: [],
    kind: "work",
    files: { new: [], edit: [], retire: [], ...files },
  });

  /** A step of {@link TAG}, declaring its own file the way any entry does. */
  const stepDeclaring = (
    tag: string,
    files: Partial<PendingEntry["files"]>,
  ): PendingEntry => ({
    ...entryDeclaring(files),
    tag,
    kind: "step",
    parent: TAG,
  });

  const ctxFor = (
    entry: PendingEntry | undefined,
    touchedPaths: string[],
    steps?: PendingEntry[],
  ): GateContext => ({
    cwd: "/nonexistent/declared-files-fixture",
    repoRoot: "/nonexistent/declared-files-fixture",
    checkoutRoot: "/nonexistent/declared-files-fixture",
    flumeDir: "/nonexistent/declared-files-fixture/.flume",
    stateRootRel: ".flume",
    configDir: "/nonexistent/declared-files-fixture/.flume",
    pendingDir: "/nonexistent/declared-files-fixture/.flume/plan/pending",
    phaseName: "build",
    baseSha: BASE,
    commitSha: TIP,
    log: () => {},
    touchedPaths,
    ...(entry ? { assignment: { entry, steps: steps ?? [] } } : {}),
  });

  it("the plan-build example's gate reads the entry tag and the span's base sha from its gate context", async () => {
    const world = {
      [BASE]: ["src/kept.ts", "src/gone.ts"],
      [TIP]: ["src/kept.ts", "src/born.ts"],
    };
    const reader = readerOver(world);
    const gate = declaredFilesGate(reader.read);

    const honest = entryDeclaring({
      new: [{ path: "src/born.ts", description: "the tick creates it" }],
      edit: [{ path: "src/kept.ts", description: "the tick rewrites it" }],
      retire: ["src/gone.ts"],
    });
    const touched = ["src/born.ts", "src/kept.ts", "src/gone.ts"];
    const green = await gate.run(ctxFor(honest, touched));

    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a gate handed no entry, or one whose declared paths never
    // reached the judge, would return the same `ok: true` over nothing. The
    // verdict names the entry it gated and the count it judged, and the reader
    // was asked about every declared path at both ends of the span.
    expect(green.ok, green.message).toBe(true);
    expect(green.message).toContain(TAG);
    expect(green.message).toContain("3 declared path(s)");
    expect(green.skipped).toBeUndefined();
    expect(reader.asked.filter((a) => a.ref === BASE).map((a) => a.path).sort())
      .toEqual([...touched].sort());
    expect(reader.asked.filter((a) => a.ref === TIP).map((a) => a.path).sort())
      .toEqual([...touched].sort());
    // `baseSha` is what separates the three classes, and the message quotes
    // the span it read rather than a base re-derived from a path convention.
    expect(green.message).toContain(`${BASE.slice(0, 7)}..${TIP.slice(0, 7)}`);

    // A path the entry filed under `new` that the base already held: the
    // tick edited an existing file under a class that claims it created one.
    const misfiledNew = await gate.run(
      ctxFor(
        entryDeclaring({
          new: [{ path: "src/kept.ts", description: "claims to create it" }],
        }),
        ["src/kept.ts"],
      ),
    );
    expect(misfiledNew.ok).toBe(false);
    expect(misfiledNew.message).toContain(TAG);
    expect(misfiledNew.details).toContain("src/kept.ts: declared new");

    // A path filed under `retire` that the commit still carries.
    const notRetired = await gate.run(
      ctxFor(entryDeclaring({ retire: ["src/kept.ts"] }), ["src/kept.ts"]),
    );
    expect(notRetired.ok).toBe(false);
    expect(notRetired.details).toContain("src/kept.ts: declared retire");

    // A path filed under `edit` that the base never held.
    const editedNothing = await gate.run(
      ctxFor(
        entryDeclaring({
          edit: [{ path: "src/born.ts", description: "claims to edit it" }],
        }),
        ["src/born.ts"],
      ),
    );
    expect(editedNothing.ok).toBe(false);
    expect(editedNothing.details).toContain("src/born.ts: declared edit");
  });

  it("the plan-build example's gate spells its vacuous cases", async () => {
    const reader = readerOver({ [BASE]: ["src/kept.ts"], [TIP]: ["src/kept.ts"] });
    const gate = declaredFilesGate(reader.read);

    // The span itself is no longer among the cases: `baseSha`, `commitSha`
    // and `touchedPaths` are all stated on every gate context by type, so a
    // context missing any of them is unconstructable rather than refusable,
    // and the gate carries no guard for one. An *empty* touched list is
    // judged below, not here.

    // A singleton tick carries no entry: nothing entry-scoped to judge, said
    // out loud rather than inherited as a pass.
    const noEntry = await gate.run(ctxFor(undefined, ["src/kept.ts"]));
    expect(noEntry.ok).toBe(true);
    expect(noEntry.skipped).toBeTruthy();

    // Skipped before reading a ref: there was no declaration to read.
    expect(reader.asked).toEqual([]);
  });

  it("the plan-build example's declared files green over an entry declaring no files states the zero in verdict and no skipped", async () => {
    const reader = readerOver({ [BASE]: ["src/kept.ts"], [TIP]: ["src/kept.ts"] });
    const gate = declaredFilesGate(reader.read);

    // An entry that declared no files has no class to judge at all — the one
    // legitimately empty selection, spelled in its own case rather than
    // inherited from the zero-touched refusal below. The gate *ran*: it read
    // the session's whole declaration and found it empty, so the zero is a
    // `verdict` and not a `skipped`, which a later tick keying its retry or
    // wake policy on would read as "the subject was absent from this span"
    // (`src/Gate.ts`, `GateResult.skipped`).
    const nothingDeclared = await gate.run(
      ctxFor(entryDeclaring({}), ["src/kept.ts"]),
    );
    expect(nothingDeclared.ok, nothingDeclared.message).toBe(true);
    expect(nothingDeclared.verdict).toBe("judged-set-empty");
    expect(nothingDeclared.skipped).toBeUndefined();

    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): the arm under test is the *declaration-empty* one, not
    // the no-entry skip above it, so the entry it gated is named and the span
    // it read is quoted — a context carrying no assignment would reach the
    // other branch and satisfy a bare `ok` assertion.
    expect(nothingDeclared.message).toContain(TAG);
    expect(nothingDeclared.message).toContain(`${BASE.slice(0, 7)}..${TIP.slice(0, 7)}`);

    // The span's touched list is non-empty, so the zero is the declaration's
    // own and not a commit that changed nothing.
    expect(reader.asked).toEqual([]);
  });

  it("the plan-build example's gate refuses a commit that touched none of the entry's declared files", async () => {
    const reader = readerOver({ [BASE]: ["src/kept.ts"], [TIP]: ["src/kept.ts"] });
    const gate = declaredFilesGate(reader.read);
    const entry = entryDeclaring({
      edit: [{ path: "src/kept.ts", description: "the tick rewrites it" }],
      retire: ["src/gone.ts"],
    });

    // Plan-build's build declares neither `entryChannelPaths` nor a `shipped`
    // predicate, so this commit retires the entry whatever it touched. A green
    // here would ship a file prediction — the one the fanout partition was cut
    // from — that nothing in the span met.
    const nothingMet = await gate.run(
      ctxFor(entry, [".flume/plan/notes/DECLARED-FILES-FIXTURE.md"]),
    );
    expect(nothingMet.ok).toBe(false);
    expect(nothingMet.message).toContain(TAG);
    expect(nothingMet.message).toContain("2 path(s)");
    expect(nothingMet.details).toContain("src/kept.ts: declared edit");
    expect(nothingMet.details).toContain("src/gone.ts: declared retire");
    // Refused on the declaration alone: unjudgeable, not judged-and-wrong.
    expect(reader.asked).toEqual([]);

    // The bounded exception the refusal floors: a span that met part of its
    // declaration is still judged on the part it met, and passes.
    const partial = await gate.run(ctxFor(entry, ["src/kept.ts"]));
    expect(partial.ok, partial.message).toBe(true);
    expect(partial.message).toContain("1 declared path(s)");
    expect(partial.skipped).toBeUndefined();
    expect(reader.asked.map((a) => a.path)).toEqual(["src/kept.ts", "src/kept.ts"]);
  });

  it("the example declared-files gate passes a span that touched only a step's declared files", async () => {
    // A span is one session's: the `work` entry it was provisioned for and
    // its steps, fenced to the union of their `files`
    // (`GateContext.assignment`, `src/Gate.ts`). A session that spent its tick on
    // a step's paths met its own declaration and nothing of its parent's, so
    // a gate reading `entry.files` alone refuses a commit the engine's own
    // fence allowed.
    const reader = readerOver({
      [BASE]: ["src/parent.ts"],
      [TIP]: ["src/parent.ts", "src/step-born.ts"],
    });
    const gate = declaredFilesGate(reader.read);
    const entry = entryDeclaring({
      edit: [{ path: "src/parent.ts", description: "the entry's own file" }],
    });
    const steps = [
      stepDeclaring("STEP-OF-FIXTURE", {
        new: [{ path: "src/step-born.ts", description: "the step's file" }],
      }),
    ];

    const green = await gate.run(ctxFor(entry, ["src/step-born.ts"], steps));

    // The step's path was judged — under its own `new` class, against both
    // ends of the span — rather than skipped past: a green that read nothing
    // would report the same `ok` the zero-judged refusal exists to prevent.
    expect(green.ok, green.message).toBe(true);
    expect(green.message).toContain("1 declared path(s)");
    expect(green.skipped).toBeUndefined();
    expect(reader.asked).toEqual([
      { ref: BASE, path: "src/step-born.ts" },
      { ref: TIP, path: "src/step-born.ts" },
    ]);

    // And the steps are folded into the declaration, not swapped for it: the
    // same session's commit misfiling a step's path is still refused, and the
    // refusal counts every path the session declared.
    const misfiled = await gate.run(
      ctxFor(entry, ["src/parent.ts"], [
        stepDeclaring("STEP-OF-FIXTURE", {
          new: [{ path: "src/parent.ts", description: "claims to create it" }],
        }),
      ]),
    );
    expect(misfiled.ok).toBe(false);
    expect(misfiled.details).toContain("src/parent.ts: declared new");
    const untouched = await gate.run(ctxFor(entry, ["docs/elsewhere.md"], steps));
    expect(untouched.ok).toBe(false);
    expect(untouched.message).toContain("2 path(s)");
  });
});

/**
 * spec/pending.md, *The chain-declared extension* — one declaration drives
 * every surface that reads it. Plan-build's `tests[]` carries a title contract
 * `judgedByEntryTests` reverts commits over, and build's prompt stated none of
 * it: the agent held to the rule met it first as a revert. Build's promptArgs
 * now renders the field's own `hint`, so the surface that states the contract
 * and the surface that enforces it read the same string.
 *
 * Agreement pin (.claude/rules/engineering.md, *A seam gate reads what the real
 * writer wrote*): the shipped prompt template is read off disk and both phases'
 * real `promptArgs` run, so a second sentence hand-written into either surface
 * fails here rather than drifting quietly. The fixture's roots name a directory
 * that does not exist — neither builder may reach disk for this.
 */
describe("plan-build-chain.ts — build's prompt quotes the declaration it is judged by", () => {
  const buildPhase = planBuildChain.phases.find((p) => p.name === "build");
  const planPhase = planBuildChain.phases.find((p) => p.name === "plan-derive");

  const ctx = (over: Partial<TickContext>): TickContext => ({
    cwd: "/nonexistent/build-prompt-fixture",
    flumeDir: "/nonexistent/build-prompt-fixture/.flume",
    ...over,
  });

  it("plan-build's build prompt states the tests[] title contract from the entry extension's own hint", () => {
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): an undeclared builder on either phase would leave every
    // claim below asserted over nothing.
    expect(buildPhase?.promptArgs, "plan-build's build declares promptArgs")
      .toBeTypeOf("function");
    expect(planPhase?.promptArgs, "plan-build's plan slices declare promptArgs")
      .toBeTypeOf("function");

    const args = buildPhase!.promptArgs!(
      ctx({
        assignedEntry: {
          tag: "BUILD-PROMPT-FIXTURE",
          gate: { kind: "open" },
          dependsOnForks: [],
          kind: "work",
          files: { new: [], edit: [], retire: [] },
          per: {
            path: "spec/pending.md",
            section: "The chain-declared extension",
          },
        } satisfies PendingEntry,
      }),
    );

    // The template the phase names, not a copy of it: `renderPrompt` throws on
    // a `{{KEY}}` no promptArgs supplies, so the two are read together.
    const template = readFileSync(
      fileURLToPath(
        new URL(`../examples/${buildPhase!.promptPath}`, import.meta.url),
      ),
      "utf8",
    );
    const placeholders = [...template.matchAll(/\{\{([A-Z][A-Z0-9_]*)\}\}/g)].map(
      (m) => m[1]!,
    );
    expect(placeholders.length).toBeGreaterThan(0);
    expect(placeholders).toContain("TESTS_HINT");
    // FLUME_DIR is the dispatcher's reserved arg, injected past promptArgs.
    expect(
      placeholders.filter((k) => k !== "FLUME_DIR" && !(k in args)),
    ).toEqual([]);

    // The contract itself, and the other surface rendered from the same field:
    // plan writes entries against `renderSchemaForPrompt`'s block, so a hint
    // build restated by hand would no longer be found inside it.
    const hint = args.TESTS_HINT!;
    expect(hint.length).toBeGreaterThan(0);
    const schemaBlock = planPhase!.promptArgs!(ctx({})).PENDING_SCHEMA!;
    expect(schemaBlock).toContain(`"tests": ${hint}`);
  });
});

/**
 * Agreement pin (.claude/rules/engineering.md, *Derived state is computed,
 * never restated beside its source*): `docs/CHAIN-AUTHORING.md` walks the
 * reader through a fence introduced as the `slicePhase` declaration from
 * `examples/plan-build-chain.ts`. That quote is a second copy of code the example
 * owns — and both files ship in the tarball — so it is read back against the
 * real declaration rather than kept in step by discipline.
 *
 * Normalized away on both sides: indentation (the quote sits at column 0, the
 * source inside a factory) and comments of every kind, which diverge
 * deliberately — the doc annotates for a reader who has no surrounding file,
 * and the quote's own annotations are already rewritten for one. Everything
 * else must match.
 *
 * The strip reads the parser's trivia (`codeLines`,
 * `tests/helpers/commentCitations.ts`), so a trailing comment comes off with
 * the rest of them. The earlier split — a trailing comment compared, a
 * whole-line one ignored — was the line anchor of a text-matched regex rather
 * than a carve-out anyone chose, and that regex read the `/*` of a
 * `"src/**"` glob as a comment opening and deleted the declaration's middle.
 */
describe("docs/CHAIN-AUTHORING.md — the walkthrough quotes the chain it names", () => {
  /**
   * The `slicePhase` arrow, from its `const` line through the `});` closing it
   * at the same indentation — the shape prettier holds both files in.
   */
  const declarationBlock = (text: string): string[] => {
    const lines = text.split("\n");
    const start = lines.findIndex((l) => /^\s*const slicePhase\s*=/.test(l));
    expect(start, "a `slicePhase` declaration is present").toBeGreaterThanOrEqual(
      0,
    );
    const indent = /^\s*/.exec(lines[start]!)![0];
    const end = lines.indexOf(`${indent}});`, start);
    expect(
      end,
      "the `slicePhase` declaration closes at its own indentation",
    ).toBeGreaterThan(start);
    return lines.slice(start, end + 1);
  };

  /**
   * Indentation and comments away; the code lines that remain, in order. The
   * comments come off the parser's trivia (`codeLines`,
   * `tests/helpers/commentCitations.ts`), so the `/*` a `"src/**"` glob spells
   * opens no comment and deletes none of the declaration below it.
   */
  const normalize = (lines: string[]): string[] =>
    codeLines(lines.join("\n")).map((entry) => entry.text.trim());

  it("the CHAIN-AUTHORING slicePhase quote matches examples/plan-build-chain.ts modulo indentation and comments", () => {
    const doc = readFileSync(
      fileURLToPath(new URL("../docs/CHAIN-AUTHORING.md", import.meta.url)),
      "utf8",
    );
    const quoted = [...doc.matchAll(/```ts\n([\s\S]*?)```/g)]
      .map((m) => m[1]!)
      .filter((fence) => /^const slicePhase\b/.test(fence.trim()));
    // Exactly one, so the comparison below cannot pass by picking a twin.
    expect(
      quoted,
      "CHAIN-AUTHORING.md quotes `slicePhase` exactly once",
    ).toHaveLength(1);

    const fromDoc = normalize(declarationBlock(quoted[0]!));
    const fromSource = normalize(
      declarationBlock(
        readFileSync(
          fileURLToPath(
            new URL("../examples/plan-build-chain.ts", import.meta.url),
          ),
          "utf8",
        ),
      ),
    );

    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a truncated extraction on either side would leave the
    // equality below comparing nothing against nothing. The fence's substance
    // is the `writablePaths` list, so that is what is asserted present.
    expect(fromSource.length).toBeGreaterThan(10);
    expect(fromSource).toContain("writablePaths: [");
    expect(fromSource).toContain("`${stateRoot}/plan/pending/*.json`,");

    expect(fromDoc).toEqual(fromSource);
  });

  // The normalization's own case: a code line sitting between the `/*` a
  // `"src/**"` glob spells and the next block-comment terminator. A
  // text-matched strip deleted every line between the two, so the comparison
  // above agreed over a declaration with its middle missing.
  it("the slicePhase quote comparison reads a code line between a glob and a block-comment terminator", () => {
    const block = [
      "const slicePhase = (slice: PlanSlice): Phase => ({",
      "  name: slice.name,",
      '  writablePaths: ["src/**"],',
      "  gates: [pendingGate({ targetFence: build })],",
      "  /** The terminator the phantom block closed at. */",
      "  promptArgs() {",
      "    return { SLICE_JOB: slice.job };",
      "  },",
      "});",
    ];

    expect(normalize(block)).toEqual([
      "const slicePhase = (slice: PlanSlice): Phase => ({",
      "name: slice.name,",
      'writablePaths: ["src/**"],',
      "gates: [pendingGate({ targetFence: build })],",
      "promptArgs() {",
      "return { SLICE_JOB: slice.job };",
      "},",
      "});",
    ]);
  });
});

/**
 * Doc-surface pin (`.claude/rules/engineering.md`, *Narration is the ladder's
 * bottom rung*, the `docs/` carve-out): *Use the built-ins first* is the
 * inventory a chain author reads before any hover text, and a built-in the
 * list skips is one nobody finds — `chainLoadGate` shipped on `FlumeApi` with
 * zero hits on this whole page. A bullet the module no longer exports is an
 * instruction to reach for something that is not there, so the claim is
 * equality rather than coverage and either side moving alone reds.
 *
 * The second case holds the walk as the section's only naming of the set:
 * prose re-listing the gates beside the bullets is a copy no equality read
 * reaches, so an eighth built-in lands in the walk and strands it (*Derived
 * state is computed, never restated beside its source*). The third reads what
 * the `shellGate` bullet claims about the rest, which is where the listing
 * stops being a listing.
 *
 * The set is the module's own runtime exports, read off the namespace rather
 * than listed here (same section): a gate added to `src/builtinGates.ts`
 * joins it without anyone extending a list, and the third case has already
 * classified every one of them as a gate or the factory for one.
 */
/**
 * `.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered* — §5 hands a chain `api.readPhaseTemplate`, and that loader
 * has exactly one wall: a declared prompt file that would not read. The engine
 * raises a named class for it, so a page that hands out the loader and leaves
 * the class unnamed leaves its reader matching against an `fs` error's message
 * — prose the engine never authored.
 *
 * Read against the interface rather than against a name spelled here: the
 * identifier and the `api.` half both come off the roster `buildFlumeApi`
 * really fills, so renaming the class or moving it off the api reds the page
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */
describe("docs/CHAIN-AUTHORING.md — the prompt-template section hands out the loader's refusal", () => {
  /**
   * §5's preamble: its heading through the first subsection it opens. The
   * subsections below name the render refusals and `api.RenderRefusal` with
   * them, so a window carrying them would answer this claim over a preamble
   * that had gone silent (`.claude/rules/posture-sweep.md`, *Standing
   * lenses*).
   */
  const preamble = (): string => {
    const section = sectionOf(
      readFileSync(
        fileURLToPath(new URL("../docs/CHAIN-AUTHORING.md", import.meta.url)),
        "utf8",
      ),
      /^## 5\. The prompt template format/,
    );
    const opened = section.indexOf("\n### ");
    return opened === -1 ? section : section.slice(0, opened);
  };

  it("docs/CHAIN-AUTHORING.md's prompt-template section names the class a load that would not read refuses with", () => {
    const window = preamble();
    // The cut landed, and on the paragraph that hands out the loader — the
    // whole reason the class has to be named here rather than anywhere.
    expect(window.length, "§5 opens a preamble at all").toBeGreaterThan(0);
    expect(window).toContain("`api.readPhaseTemplate(");

    // The spelling is the engine's on both halves: the key the api roster
    // really fills with the class `readPhaseTemplate` throws.
    const api = buildFlumeApi(EXAMPLE_PATHS);
    const key = Object.keys(api).find(
      (name) =>
        (api as unknown as Record<string, unknown>)[name] ===
        PromptTemplateUnreadableError,
    );
    expect(key, "the api roster carries the loader's refusal class").toBeDefined();
    expect(window).toContain(`api.${key}`);
  });
});

describe("docs/CHAIN-AUTHORING.md — the built-ins list walks the gate module", () => {
  /**
   * The gates `src/builtinGates.ts` exports, against the section that lists
   * them — armed by `docWalk` (`tests/helpers/docWalk.ts`), the reader this
   * page's other three walks arm through, so the vacuity anchor and the
   * section's own anchor are spelled once rather than once per case.
   *
   * This is the supplied arm: a built-in is a `const` on a namespace, not a
   * member of an interface, so no checker reaches the set. It stays computed
   * all the same — `Object.keys`, never a list spelled out beside the module.
   */
  const BUILT_INS: DocWalkRequest = {
    members: Object.keys(builtinGates),
    member: "chainLoadGate",
    page: "docs/CHAIN-AUTHORING.md",
    heading: "### Use the built-ins first",
    anchor: "- `tscGate` —",
  };

  it("docs/CHAIN-AUTHORING.md names every gate src/builtinGates.ts exports", () => {
    const { members: exported, section } = docWalk(BUILT_INS);

    expect(
      walkOf(section, exported).sort(),
      "docs/CHAIN-AUTHORING.md gives every gate `src/builtinGates.ts` exports a bullet of its own",
    ).toEqual([...exported].sort());
  });

  it("docs/CHAIN-AUTHORING.md's built-ins section names the gate set in one place", () => {
    const { members: exported, section } = docWalk(BUILT_INS);

    // The walk is there before an absence is asserted beside it: over a
    // section that walks nothing, every listing reads as the only one
    // (.claude/rules/engineering.md, "A green verdict is proven non-vacuous").
    expect(
      walkOf(section, exported).length,
      "docs/CHAIN-AUTHORING.md's built-ins section walks the gates at all",
    ).toBeGreaterThan(1);

    // The sample fence destructures the gates unbackticked, which no naming
    // read reaches; what this catches is prose — a paragraph sorting the
    // built-ins into classes beside the bullets that already carry them,
    // which is the copy an eighth gate strands.
    expect(
      restatementsOf(section, exported),
      "docs/CHAIN-AUTHORING.md's built-ins section lists the gates beside its walk",
    ).toEqual([]);
  });

  /**
   * The list's `shellGate` bullet says which of those built-ins `shellGate`
   * composes. Spelled as a count — "the four built-ins above" — that claim
   * resolved against nothing, and was wrong over five bullets, only three of
   * which `shellGate` builds. So the bullet names its members, and the names
   * are read back against `src/builtinGates.ts` rather than kept true by
   * discipline.
   *
   * Composition is read off the program, not off the page's vocabulary: a
   * `shellGate`-built gate's `run` *is* the closure `shellGate` returns, so an
   * export whose `run` source matches a probe instance's is one `shellGate`
   * composed. `command` is the evidence the bullet offers a reader, not this
   * test's — any hand-rolled gate may set it.
   */
  it("docs/CHAIN-AUTHORING.md names exactly the built-in gates shellGate composes", () => {
    const { members: exported, section } = docWalk(BUILT_INS);
    const probe = builtinGates.shellGate({
      name: "probe",
      when: "afterCommit",
      cmd: "true",
      args: [],
    });
    /**
     * Every runtime export of the module, as the gate it is or the one it
     * builds. Declared divergence from `.claude/rules/engineering.md`,
     * *Derived state is computed, never restated beside its source*: this is
     * a hand-spelled second listing of a set `Object.keys(builtinGates)`
     * already yields, and the sibling case walking that namespace is the
     * reason a reader arrives here expecting no such list.
     *
     * The divergence is the right depth because the copy is not the set — it
     * is the classification. Regenerating it is not mechanical: a factory
     * export has to be *called*, with arguments only a reader who knows that
     * gate can supply, and which exports are factories is precisely what this
     * case exists to judge. Deriving it would make the subject an assumption.
     *
     * The refusal that bounds it is the `toEqual` immediately below
     * (*Loud or nothing*): the keys are read back against the walked exports
     * before the composed set is computed, so a gate added to the module reds
     * here rather than dropping out of the comparison. The copy cannot go
     * stale silently — only loudly.
     */
    const instances: Record<string, Gate> = {
      shellGate: probe,
      tscGate: builtinGates.tscGate,
      vitestGate: builtinGates.vitestGate,
      eslintGate: builtinGates.eslintGate,
      chainLoadGate: builtinGates.chainLoadGate,
      pendingGate: builtinGates.pendingGate({
        targetFence: { writablePaths: [], entryChannelPaths: [] },
      }),
      writablePathsGate: builtinGates.writablePathsGate([]),
    };
    // A gate added to the module is classified here before the composed set
    // below can quietly omit it.
    expect(Object.keys(instances).sort()).toEqual([...exported].sort());

    const fingerprint = probe.run.toString();
    const composed = Object.keys(instances)
      .filter(
        (name) =>
          name !== "shellGate" && instances[name]!.run.toString() === fingerprint,
      )
      .sort();
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): an empty composed set is named in full by any bullet at
    // all, including one that names nothing.
    expect(composed.length).toBeGreaterThan(0);

    // The one bullet, through the next list item or the section's end, read as
    // a single line — the claim wraps across source lines.
    const bullet = bulletOf(section, "- `shellGate` —");
    const CLAIM = "are `shellGate` instances";
    expect(
      bullet,
      "the `shellGate` bullet names which built-ins it composes",
    ).toContain(CLAIM);

    const named = [
      ...new Set(
        [...bullet.slice(0, bullet.indexOf(CLAIM)).matchAll(/`(\w+Gate)`/g)].map(
          (m) => m[1]!,
        ),
      ),
    ]
      .filter((name) => name !== "shellGate")
      .sort();

    expect(named).toEqual(composed);
  });
});

/**
 * Agreement pin (.claude/rules/engineering.md, *A seam gate reads what the
 * real writer wrote*): `docs/CHAIN-AUTHORING.md`'s supervisor-policy section
 * is the only prose a chain author reads before declaring
 * `Chain.supervisorPolicy`, and a knob the section skips is a knob nobody
 * finds — `tickTimeoutMs` and `partitionIgnore` were each reachable only
 * through a migration note for a release line before this pin. A bullet the
 * block no longer declares is a knob nobody can set, so the claim is equality
 * rather than coverage, and the walk is read by `walkOf`
 * (`tests/helpers/docSections.ts`), the one reader the page's walks share.
 *
 * The second case holds the walk as the section's only naming of the set:
 * prose re-listing the knobs beside the bullets is a copy no equality read
 * reaches, so a seventh knob lands in the walk and strands it (*Derived state
 * is computed, never restated beside its source*). The third reads what the
 * listing used to carry — each knob's binding class — from the bullet that
 * decides it, which is where the fact stops being a list.
 *
 * The knob list is read off the declaration through `docWalk`
 * (`tests/helpers/docWalk.ts`), never kept as a second list beside it
 * (*Derived state is computed, never restated beside its source*): a field
 * added to the type without a paragraph reds here, which a hand-kept list
 * could only do if someone remembered to extend it. A checker resolves it, so
 * the pin survives the block becoming a named type rather than the inline
 * literal it is today.
 */
describe("docs/CHAIN-AUTHORING.md — the supervisor-policy walk covers the block", () => {
  /**
   * The knobs `Chain["supervisorPolicy"]` declares, against the section that
   * walks them — both armed by `docWalk` (`tests/helpers/docWalk.ts`), the one
   * reader the three walks over this page share, so the resolution, its
   * vacuity anchor and the section's own anchor are spelled once each rather
   * than once per walk.
   */
  const POLICY: DocWalkRequest = {
    module: "src/Phase.ts",
    interface: "Chain",
    through: "supervisorPolicy",
    member: "quarantineScope",
    page: "docs/CHAIN-AUTHORING.md",
    heading: /^## \d+\. Supervisor policy \(`supervisorPolicy`\)$/m,
    anchor: "`Chain.supervisorPolicy`",
  };

  it("docs/CHAIN-AUTHORING.md's supervisor-policy section names every Chain.supervisorPolicy field the engine reads", () => {
    const { members: knobs, section } = docWalk(POLICY);

    expect(
      [...walkOf(section, knobs)].sort(),
      "docs/CHAIN-AUTHORING.md's supervisor-policy section walks exactly the knobs `Chain.supervisorPolicy` declares",
    ).toEqual([...knobs].sort());
  });

  it("docs/CHAIN-AUTHORING.md's supervisor-policy section names the knob set in one place", () => {
    const { members: knobs, section } = docWalk(POLICY);

    // The walk is there before an absence is asserted beside it: over a
    // section that walks nothing, every listing reads as the only one
    // (.claude/rules/engineering.md, "A green verdict is proven non-vacuous").
    expect(
      walkOf(section, knobs).length,
      "docs/CHAIN-AUTHORING.md's supervisor-policy section walks the knobs at all",
    ).toBeGreaterThan(1);

    // The declaration sample is a fenced block naming the knobs unbackticked,
    // which no naming read reaches; what this catches is prose — a paragraph
    // sorting the knobs into classes beside the bullets that already carry
    // them, which is the copy a seventh knob strands.
    expect(
      restatementsOf(section, knobs),
      "docs/CHAIN-AUTHORING.md's supervisor-policy section lists the knobs beside its walk",
    ).toEqual([]);
  });

  it("docs/CHAIN-AUTHORING.md's supervisor-policy section says when each knob is bound", () => {
    const { members: knobs, section } = docWalk(POLICY);

    // Binding time is what the retired listing was for, and it is per-knob
    // truth: a chain that edits itself mid-run is governed by the old value
    // of a once-per-run knob with no indication the new one was ignored. A
    // bullet silent on its class sends that author to the prose the listing
    // no longer is. Every declared knob answers, so a seventh cannot ship
    // mute.
    for (const knob of knobs) {
      expect(
        bulletOf(section, `- **\`${knob}\`** —`),
        `docs/CHAIN-AUTHORING.md's \`${knob}\` bullet states its binding time`,
      ).toMatch(/\*\*once per run\*\*|\*\*per tick\*\*/);
    }
  });

  /**
   * The section opens by spelling the stage-tagged roster the accounting keys
   * on, and that roster is `FAILURE_STAGES`' (`src/loopSupervisor.ts`) — the
   * one the supervisor's own fold is exhaustive over by type. The page is read
   * back against it rather than against a hand-kept list, so a member added
   * to the roster reds here instead of shipping beside prose that names the
   * old set (*Derived state is computed, never restated beside its source*).
   *
   * The claim is the roster, never what each member costs an entry: `platform`
   * is accounted like the other five and quarantines nothing, so a title
   * saying "as a quarantine stage" would name a property the body never reads
   * (*A green verdict is proven non-vacuous*: a title is a claim its body
   * asserts). What each stage does reach is the bullets' to say, below.
   */
  it("docs/CHAIN-AUTHORING.md's supervisor-policy section names every FAILURE_STAGES member in its stage-tagged roster", () => {
    const { section } = docWalk(POLICY);

    // The roster paragraph is the one that keys the two legs, found by the
    // phrase that names the keying rather than by position: a section whose
    // opening moved still answers, and one that stopped stating the keying
    // at all fails here rather than passing an absence over the whole page.
    const roster = section
      .split(/\n\s*\n/)
      .find((para) => para.includes("stage-tagged"));
    expect(roster, "the section states no stage-tagged keying").toBeDefined();
    expect(FAILURE_STAGES.length).toBeGreaterThan(1);

    for (const stage of FAILURE_STAGES) {
      expect(
        roster!.replace(/\s+/g, " "),
        `docs/CHAIN-AUTHORING.md's supervisor-policy roster omits \`${stage}\``,
      ).toContain(`\`${stage}\``);
    }
  });
});

/**
 * Agreement pin (.claude/rules/engineering.md, *Narration is the ladder's
 * bottom rung*: a `docs/` page stating what a shipped interface does — "a
 * runner's operations" — may be pinned against the interface it describes).
 * *What adoption costs* prices a non-vitest adoption by walking the runner's
 * operations one bullet each, and that walk is the whole quote a consumer
 * gets before it starts porting. An operation `Runner` gains and the page
 * skips is a cost nobody was quoted; a bullet the interface no longer
 * declares is a cost nobody owes — so the claim is equality, not coverage,
 * and either side moving alone reds.
 *
 * The second case holds the walk as the section's only naming of the set:
 * prose re-listing the operations beside the bullets is a copy no equality
 * read reaches, so a fourth operation lands in the walk and strands it
 * (*Derived state is computed, never restated beside its source*). Both cases
 * read one page through `walkOf` and `restatementsOf`
 * (`tests/helpers/docSections.ts`), the reader this page's walks share, so
 * neither can be green over a naming the other cannot see.
 *
 * Neither side is restated here (same section): the members come off the
 * declaration through a checker, the namings off the page.
 *
 * `docs/MIGRATING-0.16.md` states the same three operations and is
 * deliberately not pinned: that page opens by declaring itself a dated
 * record of one release's port, a divergence declared at its own site.
 */
describe("docs/CHAIN-AUTHORING.md — the adoption price walks the runner", () => {
  /**
   * The operations `Runner` (`harness/runner.ts`) declares, against the
   * section that prices them — armed by `docWalk` (`tests/helpers/docWalk.ts`),
   * the reader the sibling walks above and below arm through too.
   */
  const ADOPTION: DocWalkRequest = {
    module: "harness/runner.ts",
    interface: "Runner",
    member: "runAtBase",
    page: "docs/CHAIN-AUTHORING.md",
    heading: /^### What adoption costs$/m,
    anchor: "**The runner is the largest single piece**",
  };

  it("docs/CHAIN-AUTHORING.md's adoption section names every operation Runner declares", () => {
    const { members: operations, section } = docWalk(ADOPTION);

    expect(
      [...walkOf(section, operations)].sort(),
      "docs/CHAIN-AUTHORING.md's adoption section walks exactly the operations `Runner` declares",
    ).toEqual([...operations].sort());
  });

  it("docs/CHAIN-AUTHORING.md's adoption section names Runner's operation set in one place", () => {
    const { members: operations, section } = docWalk(ADOPTION);

    // The walk is there before an absence is asserted beside it: over a
    // section that walks nothing, every listing reads as the only one
    // (.claude/rules/engineering.md, "A green verdict is proven non-vacuous").
    expect(
      walkOf(section, operations).length,
      "docs/CHAIN-AUTHORING.md's adoption section walks the operations at all",
    ).toBeGreaterThan(1);

    expect(
      restatementsOf(section, operations),
      "docs/CHAIN-AUTHORING.md's adoption section lists the operations beside its walk",
    ).toEqual([]);
  });
});

/**
 * Agreement pin (.claude/rules/engineering.md, *Narration is the ladder's
 * bottom rung*: a `docs/` page stating what a shipped interface does — "the
 * files a verb writes", a gate's input surface — may be pinned against the
 * interface it describes). *What's on `ctx`* is the only standing page that
 * tells a chain author what a gate is handed; a migration page reaches
 * whoever ports across one release and nobody after. A field `GateContext`
 * gains and the page skips is a capability a chain rebuilds by hand off a
 * convention the engine never promised — the failure `baseSha` and
 * `landedOnSha` each shipped into — and a field the interface drops is an
 * instruction to read something that is not there, so the claim is equality
 * rather than coverage and either side moving alone reds.
 *
 * Neither side is restated here (*Derived state is computed, never restated
 * beside its source*): the fields come off the declaration through a
 * checker, the walk off the page's own bullets.
 *
 * `docs/MIGRATING-0.15.md` names a subset of the same fields and is
 * deliberately not pinned: that page is a dated record of one release's
 * port, not the standing surface.
 */
describe("docs/CHAIN-AUTHORING.md — the gate section walks GateContext", () => {
  /**
   * The fields `GateContext` (`src/Gate.ts`) declares, against the section
   * that walks them — armed by `docWalk` (`tests/helpers/docWalk.ts`), as the
   * sibling walks over this page are. The unresolved `PendingEntry` import
   * costs that reader's cheap tier nothing: a property's name is readable
   * whether or not its type resolved.
   */
  const GATE: DocWalkRequest = {
    module: "src/Gate.ts",
    interface: "GateContext",
    member: "baseSha",
    page: "docs/CHAIN-AUTHORING.md",
    heading: /^### What's on `ctx`$/m,
    anchor: "`GateContext` is the gate's whole input surface",
  };

  it("docs/CHAIN-AUTHORING.md's gate section names every GateContext field the engine sets", () => {
    const { members: fields, section } = docWalk(GATE);

    expect(
      [...walkOf(section, fields)].sort(),
      "docs/CHAIN-AUTHORING.md's gate section walks exactly the fields `GateContext` declares",
    ).toEqual([...fields].sort());
  });

  it("docs/CHAIN-AUTHORING.md's gate section names GateContext's field set in one place", () => {
    const { members: fields, section } = docWalk(GATE);

    // The walk is there before an absence is asserted beside it: over a
    // section that walks nothing, every listing reads as the only one.
    expect(
      walkOf(section, fields).length,
      "docs/CHAIN-AUTHORING.md's gate section walks the fields at all",
    ).toBeGreaterThan(1);

    // The walk's own two lists — where the gate is running, what is being
    // gated — are both walk, so this reads the prose around them: a paragraph
    // naming two fields is the section listing the set a second time, while a
    // bullet naming a sibling is the walk explaining itself.
    expect(
      restatementsOf(section, fields),
      "docs/CHAIN-AUTHORING.md's gate section lists the fields beside its walk",
    ).toEqual([]);
  });

  it("docs/CHAIN-AUTHORING.md's gate section says which stage sets each span field", () => {
    const { section } = docWalk(GATE);

    /** One bullet of the walk, by the lead this section spells its names with. */
    const bulletFor = (field: string): string =>
      bulletOf(section, `- \`${field}\` —`);

    // A field whose availability varies is the one a chain guesses wrong
    // about: `baseSha` at both stages, `landedOnSha` only where a trunk
    // exists. Naming the field without naming its stage is how a gate ends
    // up branching on a value it assumed was there.
    expect(bulletFor("baseSha")).toContain("**both** stages");
    const landedOn = bulletFor("landedOnSha");
    expect(landedOn).toContain("`afterMerge`");
    expect(landedOn).toContain("Absent under `afterCommit`");
    expect(bulletFor("assignment")).toContain("absent on a singleton tick");
  });
});

/**
 * §1's own cuts, at module scope because the walks below and the refusal read
 * beneath them share the section: both tables sit under one heading, so each
 * walk cuts §1 whole and finds its own table by that table's header cells
 * (`rowNamesOf`, `tests/helpers/docSections.ts`) — armed by `docWalk`
 * (`tests/helpers/docWalk.ts`), as the sibling walks over this page are. The
 * anchor is each table's own claim of its interface, which is what proves the
 * cut landed on the section making it.
 */
const AUTHORING_PHASE_SECTION = {
  page: "docs/CHAIN-AUTHORING.md",
  heading: /^## 1\. Declaring a Phase$/m,
} as const;

const PHASE_TABLE: DocWalkRequest = {
  ...AUTHORING_PHASE_SECTION,
  module: "src/Phase.ts",
  interface: "Phase",
  member: "promptDataKeys",
  anchor: "The full interface lives in `src/Phase.ts`",
};

const TICK_CONTEXT_TABLE: DocWalkRequest = {
  ...AUTHORING_PHASE_SECTION,
  module: "src/Phase.ts",
  interface: "TickContext",
  member: "queueParseFailure",
  anchor: "It too lives in `src/Phase.ts`",
};

/**
 * Agreement pin (.claude/rules/engineering.md, *Narration is the ladder's
 * bottom rung*: a `docs/` page stating what a shipped interface does — for a
 * declaration, down to each field the package ships — may be pinned against
 * the interface it describes). §1 is the only standing page that tells a
 * chain author what a phase declares and what its hooks are handed, and both
 * its tables say so outright: "every field it declares is below, in
 * declaration order". A field the interface declares and the table skips is
 * a capability the author cannot find at all — `promptDataKeys` was the
 * field paid for, nowhere on the page while every undeclared key ran its
 * quoted span grammar as a command — and a row the interface no longer
 * declares is an instruction to set something that is not there. So the
 * claim is equality in declaration order rather than coverage, and either
 * side moving alone reds.
 *
 * Neither side is restated here (*Derived state is computed, never restated
 * beside its source*): the fields come off the declaration through a
 * checker, the rosters off the page's own tables.
 */
describe("docs/CHAIN-AUTHORING.md — §1's tables walk Phase and TickContext", () => {
  it("docs/CHAIN-AUTHORING.md's phase-declaration section names every field Phase declares", () => {
    const { members: fields, section } = docWalk(PHASE_TABLE);

    expect(
      rowNamesOf(section, ["Field", "Role"]),
      "docs/CHAIN-AUTHORING.md's phase table rows exactly the fields `Phase` declares, in declaration order",
    ).toEqual(fields);
  });

  it("docs/CHAIN-AUTHORING.md's phase-declaration section names every field TickContext declares", () => {
    const { members: fields, section } = docWalk(TICK_CONTEXT_TABLE);

    expect(
      rowNamesOf(section, ["Field", "What it carries"]),
      "docs/CHAIN-AUTHORING.md's tick-context table rows exactly the fields `TickContext` declares, in declaration order",
    ).toEqual(fields);
  });
});

/**
 * Agreement pin (.claude/rules/engineering.md, *Narration is the ladder's
 * bottom rung*: a `docs/` page stating what a shipped interface does — for a
 * declaration, down to what an author types by hand — may be pinned against
 * the interface it describes). The walk above proves §1's phase table rows
 * every field; this proves each row the loader would refuse the author for
 * says so (spec/chain.md, *A dead declaration is refused at load*). A row
 * silent on its own refusal is an invitation the author takes up and a usage
 * error is what they get, with the page's description of the field still
 * reading as live policy — the rows paid for were `scopeWritesToEntry`,
 * which spelled a default `false` while a singleton declaring exactly that
 * is refused, and `shipped`, which named a fanout entry's tags and left the
 * refusal to the loader.
 *
 * The refused set is driven off the loader rather than listed here (*Derived
 * state is computed, never restated beside its source*): a real
 * `loadChainModule` runs over a singleton phase declaring everything, and
 * each refusal's named field is taken out and the load repeated until one is
 * accepted. A roster line the engine adds therefore reaches this case with
 * no edit, and the probe's own completeness is pinned against `Phase`'s
 * declaration first, so a field the interface gains cannot go unprobed.
 */
describe("docs/CHAIN-AUTHORING.md — §1's phase rows name the loader's refusals", () => {
  /**
   * Every field `Phase` declares, with a value a chain could really declare,
   * as chain-module source. Where a field has an inert spelling the engine
   * would otherwise default to — `false`, `[]` — that is the one declared:
   * what these refusals turn on is **presence**, so a probe declaring only
   * live-looking values would leave the half of the rule that matters to a
   * reader of a default unproven (spec/chain.md, *A dead declaration is
   * refused at load*).
   */
  const DECLARED: Record<string, string> = {
    name: `"probe"`,
    description: `""`,
    promptPath: `"prompt.md"`,
    concurrency: `"singleton"`,
    agent: `{ name: "probe-agent", invoke: async () => ({ exitCode: 0, stdout: "", stderr: "" }) }`,
    writablePaths: `["**"]`,
    entryChannelPaths: `[]`,
    scopeWritesToEntry: `false`,
    gates: `[]`,
    promptArgs: `() => ({})`,
    promptDataKeys: `[]`,
    handoff: `() => []`,
    shouldRun: `() => true`,
    shouldRefill: `() => true`,
    shipped: `() => []`,
    setupWorktree: `async () => ({})`,
    teardownWorktree: `async () => {}`,
  };

  /**
   * The field a real chain load's refusal names, for a singleton phase
   * declaring `fields` — or `undefined` where that declaration loads. The
   * load reads a chain.ts off disk, because the refusal under test is the
   * loader's and only the loader can say which field it names (*A seam gate
   * reads what the real writer wrote*).
   *
   * A refusal naming no field reds here rather than ending the narrowing
   * quietly: the probe's next act is removing the field it was handed, and a
   * load refused for anything else — a glob, a count — would otherwise read
   * as "nothing more is refused".
   */
  async function refusedField(
    fields: readonly string[],
  ): Promise<string | undefined> {
    const cfg = mkTempDirSync("flume-cfg-singleton-rows-");
    try {
      writeFileSync(join(cfg, "prompt.md"), "probe prompt\n", "utf8");
      writeFileSync(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ ` +
          fields.map((field) => `${field}: ${DECLARED[field]!}`).join(", ") +
          ` }], humanOnly: [] } });\n`,
        "utf8",
      );

      await loadChainModule({ repoRoot: cfg, configDir: cfg, flumeDir: cfg });
      return undefined;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const named = /\bdeclares (\w+)\b/.exec(message)?.[1];
      expect(
        named,
        `the chain load's refusal names the field it refuses: ${message}`,
      ).toBeDefined();
      return named;
    } finally {
      rmSync(cfg, { recursive: true, force: true });
    }
  }

  it("every phase field the loader refuses on a singleton names that refusal in its docs/CHAIN-AUTHORING.md row", async () => {
    const { members: fields, section } = docWalk(PHASE_TABLE);

    expect(
      Object.keys(DECLARED),
      "the probe declares every field `Phase` declares, in declaration order",
    ).toEqual(fields);

    const refused: string[] = [];
    let declaring = [...fields];
    let accepted = false;
    for (let narrowed = 0; narrowed <= fields.length; narrowed++) {
      const field = await refusedField(declaring);
      if (field === undefined) {
        accepted = true;
        break;
      }
      expect(
        declaring,
        "the refusal names a field the probe declared",
      ).toContain(field);
      refused.push(field);
      declaring = declaring.filter((declared) => declared !== field);
    }

    expect(
      accepted,
      "the probe narrowed to a singleton declaration the loader accepts",
    ).toBe(true);
    expect(
      refused.length,
      "the loader refuses a singleton phase for at least one declared field",
    ).toBeGreaterThan(0);

    for (const field of refused) {
      expect(
        rowOf(section, ["Field", "Role"], field),
        `docs/CHAIN-AUTHORING.md's \`${field}\` row names the refusal a singleton declaring it earns`,
      ).toContain("refused at chain load");
    }
  });
});

/**
 * Agreement pin (.claude/rules/engineering.md, *Narration is the ladder's
 * bottom rung*: a `docs/` page stating what a shipped interface does — for a
 * declaration, down to each field the package ships — may be pinned against
 * the interface it describes). §12 and §14 are the only standing prose
 * telling a chain author what `refusesEntry` and `order` are handed, and
 * each table opens on the claim its interface's own header makes — every
 * fact the engine already holds at that moment, so the hook reaches for
 * none of it. That sentence is the whole reason either field set exists
 * (*A fact the engine holds is reported, never rediscovered*), and it is
 * false the moment a field is declared and not rowed: the hook author who
 * cannot find `inFlight` or `declaredAs` on the page rebuilds it — a second
 * `git log`, a respelt declaration key — which is the failure the surface
 * was added to end. A row the interface no longer declares is the converse,
 * an instruction to read a field that is not there. So the claim is equality
 * in declaration order rather than coverage, as it is for §1's tables, and
 * either side moving alone reds.
 *
 * Neither side is restated here (*Derived state is computed, never restated
 * beside its source*): the fields come off the declaration through a
 * checker, the rosters off the page's own tables.
 */
describe("docs/CHAIN-AUTHORING.md — §12 and §14's tables walk the contexts their hooks are handed", () => {
  /**
   * Each table sits in its own section, so each walk cuts that section and
   * finds the table by its header cells (`rowNamesOf`,
   * `tests/helpers/docSections.ts`) — armed by `docWalk`
   * (`tests/helpers/docWalk.ts`), as the sibling walks over this page are.
   * Both tables carry the same header, which is why the cut is the section
   * and not the page. The anchor is each section's own claim of its
   * interface, which is what proves the cut landed on the section making it.
   */
  const REFUSAL: DocWalkRequest = {
    module: "src/Phase.ts",
    interface: "EntryRefusalContext",
    member: "declaredAs",
    page: "docs/CHAIN-AUTHORING.md",
    heading: /^## 12\. Declining one entry at selection/m,
    anchor: "What the predicate is handed (`EntryRefusalContext`)",
  };

  const ORDER: DocWalkRequest = {
    module: "src/Phase.ts",
    interface: "OrderContext",
    member: "inFlight",
    page: "docs/CHAIN-AUTHORING.md",
    heading: /^## 14\. Ordering the queue/m,
    anchor: "`OrderContext` is every fact the engine already holds",
  };

  it("the authoring page's refusal-context table rows every field the refusal context declares", () => {
    const { members: fields, section } = docWalk(REFUSAL);

    expect(
      rowNamesOf(section, ["Field", "What it carries"]),
      "docs/CHAIN-AUTHORING.md's refusal-context table rows exactly the fields `EntryRefusalContext` declares, in declaration order",
    ).toEqual(fields);
  });

  it("the authoring page's order-context table rows every field the order context declares", () => {
    const { members: fields, section } = docWalk(ORDER);

    expect(
      rowNamesOf(section, ["Field", "What it carries"]),
      "docs/CHAIN-AUTHORING.md's order-context table rows exactly the fields `OrderContext` declares, in declaration order",
    ).toEqual(fields);
  });
});

/**
 * spec/chain.md, *Per-run artifacts belong under `FLUME_DIR`* — "`examples/`
 * shows it". The backlog groomer is the example that does, so the placement
 * is driven rather than read: a real `groom` tick runs, and the transcript
 * the chain opted into capturing is looked for under the state root the
 * engine handed the factory.
 *
 * In this lane deliberately, alongside the ladder drive above: git plumbing
 * over a fixture is not a lane trigger, and the chain's agent is its own
 * deterministic groomer, so no `claude` starts. The gate that decides every
 * build runs this lane, which is where a placement claim has to be pinned to
 * guard anything.
 */
describe("backlog-groomer-chain.ts — where the session capture lands", () => {
  /** One shippable backlog item, seeded and committed — a groom tick needs work to have stdout. */
  async function seedBacklog(repo: string): Promise<void> {
    const backlog = [
      {
        tag: "trim-notes-intro",
        gate: { kind: "open" },
        dependsOnForks: [],
        files: { edit: [{ path: "README.md", description: "trim the intro" }] },
        reason: "intro paragraph restates the title",
      },
    ];
    writeFileSync(join(repo, "BACKLOG.json"), `${JSON.stringify(backlog, null, 2)}\n`);
    await exec("git", ["add", "BACKLOG.json"], { cwd: repo });
    await exec("git", ["commit", "-q", "-m", "seed backlog"], { cwd: repo });
  }

  /**
   * One real groom tick over `fx.repo` with state at `flumeDir`. The chain is
   * built from the same `FlumePaths` object the `Dispatcher` is spread from, so
   * `api.paths.flumeDir` is the root the engine resolved, by identity — neither
   * half can agree with itself (`.claude/rules/engineering.md`, *A seam gate
   * reads what the real writer wrote*). `configDir` is the shipped `examples/`,
   * so `Phase.promptPath` finds the committed prompt rather than a copy.
   */
  async function groomTick(fx: Fixture, flumeDir: string): Promise<TickOutcome> {
    const paths: FlumePaths = {
      repoRoot: fx.repo,
      configDir: EXAMPLE_PATHS.configDir,
      flumeDir,
    };
    const { chain } = backlogGroomerFactory(buildFlumeApi(paths));
    new Baton(flumeDir).wake("groom");
    const outcome = await new Dispatcher({
      ...paths,
      // Stands in for the dispatcher default so a resolution regression
      // fails loudly here rather than spawning a real `claude`: the chain's
      // own `Phase.agent` must win.
      agent: {
        name: "never",
        async invoke() {
          throw new Error("Phase.agent should have taken precedence");
        },
      },
      chainLoader: async () => ({ chain, worktreesBase: undefined }),
      log: silent,
    }).tick();
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a declined or failed tick produced no stdout at all, and
    // every capture assertion below would be judging the absence of a tick, not
    // a placement.
    expect(outcome.failed, outcome.summary).toBeUndefined();
    expect(outcome.declined, outcome.summary).toBeUndefined();
    expect(outcome.result?.committed, outcome.summary).toBe(true);
    return outcome;
  }

  /** Files under `<flumeDir>/sessions/`, or `undefined` when the chain never created it. */
  function captures(flumeDir: string): { name: string; text: string }[] | undefined {
    const dir = join(flumeDir, "sessions");
    if (!existsSync(dir)) return undefined;
    return readdirSync(dir).map((name) => ({
      name,
      text: readFileSync(join(dir, name), "utf8"),
    }));
  }

  it("the backlog groomer example writes its session capture under the flumeDir the engine handed its factory", async () => {
    const fx = await makeFixture();
    try {
      await seedBacklog(fx.repo);
      const flumeDir = join(fx.repo, ".flume");

      await groomTick(fx, flumeDir);

      const written = captures(flumeDir);
      // The capture set itself pinned non-vacuous before its content is
      // read: no sessions dir, or an empty one, is the pre-fix tree.
      expect(written ?? []).toHaveLength(1);
      // Non-empty, and carrying this tick's work. `withSessionCapture` tees
      // the stdout *stream*, never the returned `AgentResult`, so an agent
      // that only returns its line leaves a zero-byte file behind.
      expect(written![0]!.text).toContain("shipped trim-notes-intro");
      // Under the state root, not under the worktree the singleton ticked in
      // — `<flumeDir>/worktrees/` is git's to remove.
      expect(existsSync(join(flumeDir, "worktrees", "sessions"))).toBe(false);
    } finally {
      await fx.cleanup();
    }
  });

  it("a relocated flumeDir moves the backlog groomer's session capture with it", async () => {
    const fx = await makeFixture();
    // A relocated state root is expected to live outside the working tree
    // (spec/chain.md, same section), so this one is a sibling temp dir.
    const relocated = mkTempDirSync("flume-relocated-");
    try {
      await seedBacklog(fx.repo);

      await groomTick(fx, relocated);

      const moved = captures(relocated);
      expect(moved ?? []).toHaveLength(1);
      expect(moved![0]!.text).toContain("shipped trim-notes-intro");
      // Not a copy in both places, and no `?? CHAIN_DIR`-shaped fallback to
      // the default root: `<repoRoot>/.flume` holds no capture at all.
      expect(captures(join(fx.repo, ".flume"))).toBeUndefined();
    } finally {
      rmSync(relocated, { recursive: true, force: true });
      await fx.cleanup();
    }
  });
});

/**
 * `.claude/rules/engineering.md`, *Loud or nothing* — the groomer's `reason`
 * is interpolated into `SHIPPED.md`'s ledger line (`- <tag>: <reason>`), the
 * append-only record of what that chain shipped. Bounded by length alone, a
 * `reason` carrying a newline writes a second line shaped exactly like a
 * ledger entry: a shipped tag nothing shipped, in the one artifact a reader
 * audits the run against.
 *
 * Driven through the chain object's own `entryExtension` — the declaration
 * the engine composes and the agent parses against — and then through the
 * real agent, so writer and reader are the shipped ones rather than a
 * fixture's restatement of them (*A seam gate reads what the real writer
 * wrote*).
 */
describe("backlog-groomer-chain.ts — the reason is one line", () => {
  const api = buildFlumeApi(EXAMPLE_PATHS);

  /** One backlog item carrying `reason`, serialized the way `BACKLOG.json` holds it. */
  const backlogWith = (reason: string): string =>
    `${JSON.stringify(
      [
        {
          tag: "trim-notes-intro",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: { edit: [{ path: "README.md", description: "trim the intro" }] },
          reason,
        },
      ],
      null,
      2,
    )}\n`;

  /**
   * A reason whose tail is shaped exactly like the ledger line the chain
   * writes — the forgery the bound exists to refuse.
   */
  const FORGED = "unblocks the rest\n- blocking-item: shipped by nobody";

  it("the backlog groomer's entry extension refuses a multi-line reason", () => {
    const extension = backlogGroomerChain.entryExtension;
    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): an absent extension parses both bodies identically, and
    // the refusal below would be judging core-field validation.
    expect(Object.keys(extension ?? {})).toContain("reason");

    // Direction: the same entry with the newline removed is accepted, so the
    // refusal is the line break's doing and not the fixture's shape.
    // The backlog is this chain's own array in one file, so the entry
    // validator is what judges each element — the same shape the chain's own
    // backlog parse composes (`examples/backlog-groomer-chain.ts`).
    const entrySchema = api.composePendingEntry(extension);
    const entryWith = (reason: string): unknown =>
      (JSON.parse(backlogWith(reason)) as unknown[])[0];

    const accepted = entrySchema.safeParse(
      entryWith(FORGED.replace("\n", " ")),
    );
    expect(accepted.success).toBe(true);

    const refused = entrySchema.safeParse(entryWith(FORGED));
    expect(refused.success).toBe(false);
    expect(
      refused.error?.issues.map((issue) => issue.path.join(".")),
    ).toContain("reason");
  });

  it("a newline in a reason never reaches the groomer's shipped ledger", async () => {
    const repo = mkTempDirSync("groomer-reason-");
    try {
      // A real repo, because the groomer commits what it wrote: without one
      // an unbounded `reason` fails at `git add` *after* forging the ledger
      // line, which is the wrong failure for this claim to rest on.
      await exec("git", ["init", "-q"], { cwd: repo });
      await exec("git", ["config", "user.email", "groom@example.test"], { cwd: repo });
      await exec("git", ["config", "user.name", "Groom Fixture"], { cwd: repo });
      // The chain's session capture resolves against the flumeDir its factory
      // was handed, so it is pointed at this temp root rather than the
      // checkout's state dir.
      const { chain } = backlogGroomerFactory(
        buildFlumeApi({
          repoRoot: repo,
          configDir: EXAMPLE_PATHS.configDir,
          flumeDir: join(repo, ".flume"),
        }),
      );
      writeFileSync(join(repo, "BACKLOG.json"), backlogWith(FORGED));

      const groom = chain.phases.find((p) => p.name === "groom");
      expect(groom).toBeDefined();
      const result = await groom!.agent!.invoke({ cwd: repo, prompt: "" });

      // The agent refuses at parse: nonzero, saying which field, and no
      // ledger line written at all. A silent degradation here would be
      // exit 0 with a SHIPPED.md carrying two tag-shaped lines.
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain("reason");
      expect(existsSync(join(repo, "SHIPPED.md"))).toBe(false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

/**
 * `.claude/rules/engineering.md`, *Derived state is computed, never restated
 * beside its source* — the groom template spelled its two artifacts by hand
 * while the chain that ships it holds both as the constants its fence, its
 * parse gate and its ledger writer already read. A consumer copying the pair
 * into a repo of its own renames the artifact in one place and the prompt goes
 * on naming the old one, in the surface no typecheck reads.
 *
 * Agreement pin (*A seam gate reads what the real writer wrote*): the literals
 * are read off the phase's real `writablePaths` — the chain's own home for
 * them, never spelled here — and the template is the shipped bytes the
 * engine's `renderPrompt` reads, run with the phase's real `promptArgs`. So a
 * path respelled on either side reds this rather than drifting quietly.
 *
 * The negative assertion's subject is the template on disk, whose bytes are
 * fixed, rather than a rendered artifact quoting content this case did not
 * author (`.claude/rules/posture-sweep.md`, *Standing lenses*); what the
 * render proves is the positive half — the placeholders it names instead all
 * resolve, and the body still names both artifacts.
 */
describe("backlog-groomer-chain.ts — the prompt names its artifacts through the chain's constants", () => {
  const groom = backlogGroomerChain.phases.find((p) => p.name === "groom");

  it("the backlog groomer prompt states no path literal its chain holds as a constant", async () => {
    // Vacuity pins (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*): an empty fence or an undeclared builder would leave every
    // claim below asserted over nothing.
    expect(groom, "the groomer chain declares a groom phase").toBeDefined();
    expect(groom!.promptArgs, "the groom phase declares promptArgs").toBeTypeOf(
      "function",
    );
    const held = groom!.writablePaths;
    expect(held.length, "the groom fence names the artifacts it holds").toBe(2);

    // Addressed through the api the factory is handed, not through a URL
    // composed here: `promptPath`'s resolution is the engine's
    // (`.claude/rules/engineering.md`, *A fact the engine holds is reported,
    // never rediscovered*), so this reads the bytes a tick would render from
    // rather than a second spelling that agrees until one of them moves.
    const template = await buildFlumeApi(EXAMPLE_PATHS).readPhaseTemplate(
      EXAMPLE_PATHS.configDir,
      groom!.promptPath,
    );
    for (const path of held) {
      expect(template, `the template spells ${path} itself`).not.toContain(path);
    }

    // `renderPrompt` throws on a `{{KEY}}` no promptArgs supplies, so the
    // template and the builder are read together rather than one at a time.
    const args = groom!.promptArgs!({
      cwd: EXAMPLE_PATHS.repoRoot,
      flumeDir: EXAMPLE_PATHS.flumeDir,
    });
    const placeholders = [...template.matchAll(/\{\{([A-Z][A-Z0-9_]*)\}\}/g)].map(
      (m) => m[1]!,
    );
    expect(placeholders.length).toBeGreaterThan(0);
    // FLUME_DIR is the dispatcher's reserved arg, injected past promptArgs.
    expect(
      placeholders.filter((k) => k !== "FLUME_DIR" && !(k in args)),
    ).toEqual([]);

    const rendered = await renderPrompt({
      phase: groom!,
      template,
      cwd: EXAMPLE_PATHS.repoRoot,
      flumeDir: EXAMPLE_PATHS.flumeDir,
      args,
    });
    // Past the fence block, which states the same two paths from the same
    // constants — the body is what the substitution had to fill.
    const body = rendered.slice(rendered.indexOf("</harness>"));
    for (const path of held) {
      expect(body, `the rendered task body names ${path}`).toContain(path);
    }
  });
});

/**
 * `.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered* — the render seam has two halves and a chain was handed one.
 * `api.renderPrompt` takes template bytes, never an address, so a chain
 * rendering a phase's prompt had to respell `resolve(configDir, promptPath)`
 * and the win32 fold beneath it to call the one member it holds. The loader
 * rides the surface beside the renderer, and both resolution arms are the
 * engine's answer rather than a convention a chain author has to know.
 *
 * Driven through the real `buildFlumeApi`, the seam a chain factory is handed.
 */
describe("buildFlumeApi().readPhaseTemplate (.claude/rules/engineering.md 'A fact the engine holds is reported, never rediscovered')", () => {
  it("a chain loads a phase's prompt template through the api it was handed", async () => {
    // The api a shipped example's factory is handed, and a real phase's real
    // `promptPath` off the chain that factory returned — the two values a
    // chain actually holds at the moment it wants a template.
    const api = buildFlumeApi(EXAMPLE_PATHS);
    const groom = backlogGroomerChain.phases.find((p) => p.name === "groom");
    // Vacuity pins (*A green verdict is proven non-vacuous*): an absent phase
    // or an empty template would leave the claim asserted over nothing.
    expect(groom, "the groomer chain declares a groom phase").toBeDefined();
    expect(groom!.promptPath, "the groom phase addresses a prompt").toBeTruthy();

    // The engine's own loader, by reference — not a second read wearing the
    // api's name.
    expect(api.readPhaseTemplate).toBe(readPhaseTemplate);

    const template = await api.readPhaseTemplate(
      api.paths.configDir,
      groom!.promptPath,
    );
    expect(template.length).toBeGreaterThan(0);
    // And it is that phase's template rather than any readable file: the
    // bytes fill through the renderer the other half of the seam ships,
    // driven with the phase's own `promptArgs`.
    const rendered = await renderPrompt({
      phase: groom!,
      template,
      cwd: EXAMPLE_PATHS.repoRoot,
      flumeDir: EXAMPLE_PATHS.flumeDir,
      args: groom!.promptArgs!({
        cwd: EXAMPLE_PATHS.repoRoot,
        flumeDir: EXAMPLE_PATHS.flumeDir,
      }),
    });
    expect(rendered).toContain(groom!.writablePaths[0]!);
  });

  it("the api's prompt-template loader resolves a relative promptPath beneath the chain's config dir", async () => {
    const root = mkTempDirSync("api-prompt-relative-");
    try {
      const configDir = join(root, "config");
      mkdirSync(join(configDir, "prompts"), { recursive: true });
      writeFileSync(join(configDir, "prompts", "groom.md"), "beneath the config dir\n");
      // A decoy at the same relative name under the repo root: a resolution
      // keyed off `repoRoot`, or off the process's cwd, reads this one.
      mkdirSync(join(root, "prompts"), { recursive: true });
      writeFileSync(join(root, "prompts", "groom.md"), "beside the config dir\n");

      const api = buildFlumeApi({
        repoRoot: root,
        configDir,
        flumeDir: join(root, ".flume"),
      });
      expect(
        await api.readPhaseTemplate(api.paths.configDir, join("prompts", "groom.md")),
      ).toBe("beneath the config dir\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the api's prompt-template loader takes an absolute promptPath as given", async () => {
    const root = mkTempDirSync("api-prompt-absolute-");
    try {
      // The shape this arm exists for: a prompt shipped inside a package,
      // addressed absolutely, with the chain's config dir somewhere else
      // entirely — and holding a file of its own, so a loader that joined
      // rather than resolved would have something to find.
      const configDir = join(root, "config");
      mkdirSync(configDir, { recursive: true });
      writeFileSync(join(configDir, "groom.md"), "under the config dir\n");

      const shipped = join(root, "node_modules", "some-pkg", "prompts");
      mkdirSync(shipped, { recursive: true });
      const absolute = join(shipped, "groom.md");
      writeFileSync(absolute, "shipped inside the package\n");

      const api = buildFlumeApi({
        repoRoot: root,
        configDir,
        flumeDir: join(root, ".flume"),
      });
      expect(await api.readPhaseTemplate(api.paths.configDir, absolute)).toBe(
        "shipped inside the package\n",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
