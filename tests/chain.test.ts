/**
 * This repository's chain is the harness package's factory applied to its
 * declaration (`spec/harness.md`, *What this repo is*). The package's own
 * suites pin the mechanics; what this file pins is the composition — that
 * the chain the engine loads for this repo is the one the declaration
 * describes, and that the engine accepts it — plus the `FlumeApi` values a
 * chain reaches the engine through.
 */

import { existsSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { loadChainModule } from "../src/chainLoad.ts";
import { WAVE_WIDTH_FLOOR_REASON } from "../src/counted.ts";
import { mergeBatchWidth } from "../src/gateBatch.ts";
import { selectBatch } from "../src/selection.ts";
import type { Chain, Phase } from "../src/Phase.ts";
import { slugify } from "../src/paths.ts";
import {
  entryFileName,
  parsePendingQueue,
  type QueueFile,
} from "../src/PendingSchema.ts";
import {
  entryAttemptKey,
  phaseAttemptKey,
  priorAttemptPath,
  recordAttemptKey,
} from "../src/priorAttempts.ts";
import { buildFlumeApi, type FlumePaths } from "../src/flumeApi.ts";
import {
  isDirectoryOrAbsent,
  isDirectoryOrAbsentUnder,
} from "../src/fsProbe.ts";
import { readFileAtRef } from "../src/git.ts";
import {
  inlineExecSpan,
  UncarryableSpanError,
} from "../src/inlineExecSpan.ts";
import { hostShellWord, shellWord } from "../src/shellWord.ts";
import { gitPath, matchesAny, namespacedJoin } from "../src/paths.ts";
import chainFactory from "../.flume/chain.ts";
import { declaration } from "../.flume/declaration.ts";
import { BUILD_PHASE, PLAN_SLICES } from "../harness/declaration.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { pageIdentifiers } from "./helpers/pageAnchors.ts";
import { PROGRAM_SCAN_BUDGET_MS, REPO_ROOT } from "./helpers/repoProgram.ts";
import { SPAWN_BUDGET_MS, gitOutSync } from "./helpers/subprocess.ts";

// This file's cases drive real git repositories, and a git spawn is a spawn
// like any other: the lane's one budget, for its cases and its hooks alike,
// declared once for the file rather than inherited from the runner
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

function git(repo: string, args: string[]): string {
  return gitOutSync(repo, args).trim();
}

async function initRepo(prefix: string): Promise<string> {
  const repo = await mkTempDir(prefix);
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "t@example.com"]);
  git(repo, ["config", "user.name", "t"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  return repo;
}

const REPO_PATHS: FlumePaths = {
  repoRoot: fileURLToPath(new URL("..", import.meta.url)),
  configDir: fileURLToPath(new URL("../.flume", import.meta.url)),
  flumeDir: fileURLToPath(new URL("../.flume", import.meta.url)),
};

describe("buildFlumeApi().matchesAny", () => {
  it("is the same matcher src/paths.ts exports, not a second copy", () => {
    expect(buildFlumeApi(REPO_PATHS).matchesAny).toBe(matchesAny);
  });
});

describe("buildFlumeApi().slugify / .priorAttemptPath (spec/loop.md 'Prior-outcome feedback to the retrying tick')", () => {
  it("are the same functions src/paths.ts and src/priorAttempts.ts export, not second copies a chain's shouldRun would drift from", () => {
    const api = buildFlumeApi(REPO_PATHS);
    expect(api.slugify).toBe(slugify);
    expect(api.priorAttemptPath).toBe(priorAttemptPath);
  });
});

/**
 * A chain takes every engine *value* off the `api` — its only engine import is
 * `import type`, erased at runtime (`src/flumeApi.ts`). So a keyer a chain
 * cannot reach there is a keyer a chain composes by hand, whatever the package
 * root exports (`.claude/rules/engineering.md`, *A fact the engine holds is
 * reported, never rediscovered*). One keyer per value a hook holds — the
 * entry, the phase, the record — and each by reference, since a second copy on
 * the api is the drift the surface exists to prevent.
 */
describe("buildFlumeApi() — the prior-attempt keyers (.claude/rules/engineering.md 'A fact the engine holds is reported, never rediscovered')", () => {
  it("hands a chain the engine's own keyer for every value a prior-attempt lookup starts from", () => {
    const api = buildFlumeApi(REPO_PATHS);
    expect(api.entryAttemptKey).toBe(entryAttemptKey);
    expect(api.phaseAttemptKey).toBe(phaseAttemptKey);
    expect(api.recordAttemptKey).toBe(recordAttemptKey);
    // Identity is the claim; one probe per keyspace says which rule it is —
    // the tag slugged, the phase name kept as the chain spells it, which a
    // chain-local join applying one rule to both would get half-right.
    expect(
      api.entryAttemptKey({
        tag: "PLAN-SWEEP",
        gate: { kind: "open" },
        dependsOnForks: [],
        kind: "work",
        files: { new: [], edit: [], retire: [] },
      }),
    ).toBe("entry:plan-sweep");
    expect(api.phaseAttemptKey({ name: "plan_sweep" } as Phase)).toBe(
      "phase:plan_sweep",
    );
  });
});

describe("buildFlumeApi().gitPath (.claude/rules/engineering.md 'A fact the engine holds is reported, never rediscovered')", () => {
  it("buildFlumeApi().gitPath is the engine's own gitPath, by reference", () => {
    const api = buildFlumeApi(REPO_PATHS);
    expect(api.gitPath).toBe(gitPath);
    // Identity is the claim, so one behavioral probe is enough to say which
    // rule it is: both separators fold, which a chain-local respelling keyed
    // on the host `sep` would get half-right.
    expect(api.gitPath(String.raw`a\b/c`)).toBe("a/b/c");
  });
});

describe("buildFlumeApi().namespacedJoin (.claude/rules/engineering.md 'A fact the engine holds is reported, never rediscovered')", () => {
  it("buildFlumeApi().namespacedJoin is the engine's own win32 path fold, by reference", () => {
    const api = buildFlumeApi(REPO_PATHS);
    // Identity is the whole claim here, and it is the only reachable one: the
    // fold is `toNamespacedPath(join(...))` and identity off win32, so a
    // behavioral probe on this host would compare the body against itself
    // (tests/paths.test.ts, header). What the chain gets is *this* function —
    // the same one the engine composes its own fs paths through, and the one
    // the source scan over `examples/` holds those chains to
    // (tests/namespacedFsPaths.test.ts).
    expect(api.namespacedJoin).toBe(namespacedJoin);
  });
});

/**
 * A chain composing an inline-exec span into a `promptArgs` value does it
 * inside the factory, where its only engine import is `import type` — so both
 * ends of that grammar have to ride `api` or the chain respells them
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*). Identity is the claim in each case; the probes beside it say
 * which rule it is, since the two fences differ only on the host a chain
 * author is least likely to be running.
 */
describe("buildFlumeApi() — the inline-exec span grammar (.claude/rules/engineering.md 'A fact the engine holds is reported, never rediscovered')", () => {
  it("the api a chain factory receives carries the engine's own shell-word fence", () => {
    const api = buildFlumeApi(REPO_PATHS);
    expect(api.shellWord).toBe(shellWord);
    // The fence a span's command takes is keyed by the shell that reads it —
    // always `sh` — never by the host that composed it, so the single quote
    // is the answer on every platform. The host-shell form is the one that
    // diverges, and it is deliberately off this surface: a chain reaching
    // for it would double-quote a word `sh` reads, where `$name` stays live.
    expect(api.shellWord("a $b c")).toBe("'a $b c'");
    expect(api.shellWord).not.toBe(hostShellWord);
  });

  it("the api a chain factory receives carries the engine's own inline-exec span composer", () => {
    const api = buildFlumeApi(REPO_PATHS);
    expect(api.inlineExecSpan).toBe(inlineExecSpan);
    // Identity, then the two halves of the grammar the chain would otherwise
    // spell itself: the delimiters, and the one byte no fence repairs.
    expect(api.inlineExecSpan(`ls ${api.shellWord("a b")}`)).toBe(
      "!`ls 'a b'`",
    );
    expect(() => api.inlineExecSpan("ls `pwd`")).toThrow(UncarryableSpanError);
  });
});

/**
 * A chain gating on a directory of its own — an inbox, a findings queue, a
 * scratch store — holds a root it answers for and the directory beneath it,
 * never the rungs in between; those are the engine's to walk
 * (`.claude/rules/engineering.md`, *A fact the engine holds is reported, never
 * rediscovered*). Handing out the variadic spelling alone leaves every such
 * chain composing its own descent, which is right at the one segment it was
 * written over and wrong at the first queue seated deeper — and the rung it
 * skips is the ancestor its silent arm rests on, answering `ENOENT` on win32
 * where the queue is read **drained** (`.claude/rules/platform-facts.md`,
 * *win32 reports a path through a non-directory as not found*).
 *
 * Driven through the real `buildFlumeApi`, the seam a chain factory is handed:
 * an engine export a chain cannot reach there is one it composes by hand,
 * whatever the package root also names.
 */
describe("buildFlumeApi().isDirectoryOrAbsentUnder (.claude/rules/engineering.md 'A fact the engine holds is reported, never rediscovered')", () => {
  it("buildFlumeApi hands out the rooted absence descent, by reference", async () => {
    const api = buildFlumeApi(REPO_PATHS);
    expect(api.isDirectoryOrAbsentUnder).toBe(isDirectoryOrAbsentUnder);
    // The rungs form stays for the fan it answers — siblings under a root
    // already proven — so the claim is that both shapes are reachable, not
    // that the composer replaced the list.
    expect(api.isDirectoryOrAbsent).toBe(isDirectoryOrAbsent);

    // Identity is the claim; one behavioral probe says which rule it is. The
    // directory sits two segments under the root, so an answer at all is the
    // engine composing the rungs — the shape a chain handing `(root, dir)` to
    // the variadic form would leave with its middle segment never probed.
    const root = await mkTempDir("chain-rooted-descent-");
    const dir = join(root, "queue", "inbox");
    expect(api.isDirectoryOrAbsentUnder("inbox queue", root, dir)).toBe(false);
    await mkdir(dir, { recursive: true });
    expect(api.isDirectoryOrAbsentUnder("inbox queue", root, dir)).toBe(true);
    await rm(root, { recursive: true, force: true });
  });

  it("the api's rooted descent refuses a directory whose intermediate rung is present and is not a directory", async () => {
    const api = buildFlumeApi(REPO_PATHS);
    const root = await mkTempDir("chain-rooted-descent-obstructed-");
    // The obstruction sits *between* the root and the directory — the rung a
    // chain naming `(root, dir)` itself never probes. Both hosts stat that
    // rung and find a plain file, so this refusal is portable; what is not is
    // the leaf's own stat, ENOTDIR on posix and ENOENT on win32, which is the
    // reading the skipped rung would have left standing.
    await writeFile(join(root, "queue"), "not a directory\n");
    expect(() =>
      api.isDirectoryOrAbsentUnder("inbox queue", root, join(root, "queue", "inbox")),
    ).toThrow(/inbox queue is unreadable: .*queue is present but is not a directory/);
    await rm(root, { recursive: true, force: true });
  });
});

/**
 * The offset a chain roots a committed path at — a fence glob, a `pendingGate`
 * target, a pathspec at a sha — reported at chain load rather than re-derived
 * by every chain that needs one (`.claude/rules/engineering.md`, *A fact the
 * engine holds is reported, never rediscovered*). Driven through the real
 * `buildFlumeApi`, the seam a chain factory is handed.
 */
describe("buildFlumeApi().paths.stateRootRel (.claude/rules/engineering.md 'A fact the engine holds is reported, never rediscovered')", () => {
  it("buildFlumeApi reports the state root's repo-relative offset on api.paths.stateRootRel", () => {
    // The default root, and a root relocated two levels down: an offset that
    // is not the `.flume` literal is what says the value is computed from
    // the roots rather than spelled.
    expect(buildFlumeApi(REPO_PATHS).paths.stateRootRel).toBe(".flume");

    const nestedDir = join(REPO_PATHS.repoRoot, "state", "alpha", ".flume");
    const nested = buildFlumeApi({ ...REPO_PATHS, flumeDir: nestedDir });
    // Git's alphabet, whatever the host's separator — the dialect every
    // fence glob and pathspec composed from it is matched in.
    expect(nested.paths.stateRootRel).toBe("state/alpha/.flume");
    expect(nested.paths.stateRootRel).toBe(
      gitPath(relative(REPO_PATHS.repoRoot, nestedDir)),
    );

    // The three roots still arrive by reference; only the offset is added.
    expect(nested.paths.repoRoot).toBe(REPO_PATHS.repoRoot);
    expect(nested.paths.configDir).toBe(REPO_PATHS.configDir);
    expect(nested.paths.flumeDir).toBe(nestedDir);
  });

  it("api.paths.stateRootRel is absent when the state root resolves outside the repository", () => {
    const outside = join(REPO_PATHS.repoRoot, "..", "flume-state-elsewhere");
    const relocated = buildFlumeApi({ ...REPO_PATHS, flumeDir: outside });

    // Vacuity pin (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): an api that carries no such field at all answers
    // `undefined` to every reading below, so the key's presence is asserted
    // before its absence means anything — and the in-repo sibling proves the
    // same builder does report an offset when there is one.
    expect("stateRootRel" in relocated.paths).toBe(true);
    expect(relocated.paths.stateRootRel).toBeUndefined();
    expect(buildFlumeApi(REPO_PATHS).paths.stateRootRel).toBeDefined();
  });
});

describe("buildFlumeApi().git.readFileAtRef", () => {
  it("is the engine's own reader on the api a chain factory receives, reading a tracked path's bytes at a given sha", async () => {
    const api = buildFlumeApi(REPO_PATHS);
    expect(api.git.readFileAtRef).toBe(readFileAtRef);

    const repo = await initRepo("flume-api-readfileatref-");
    try {
      await writeFile(join(repo, "queue.json"), "committed bytes\n");
      git(repo, ["add", "."]);
      git(repo, ["commit", "-q", "-m", "seed"]);
      const sha = git(repo, ["rev-parse", "HEAD"]);
      await writeFile(join(repo, "queue.json"), "dirty working tree\n");
      expect(await api.git.readFileAtRef(repo, sha, "queue.json")).toBe(
        "committed bytes\n",
      );
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });
});

/** The consumer surface that teaches the api a chain composes with. */
const AUTHORING_PAGE = "docs/CHAIN-AUTHORING.md";

/**
 * The converse of the arm `tests/pageAnchors.test.ts` already holds that page
 * to. There, every backticked identifier the page states must name a symbol
 * the package ships — which says nothing at all about a member the page states
 * nowhere. A chain takes every engine *value* off this object
 * (`src/flumeApi.ts`), so a member no consumer surface names is a capability a
 * chain author cannot find: the hover text is reachable only once you know
 * what to hover, and what gets composed by hand instead is the fact the
 * engine already holds (`.claude/rules/engineering.md`, *A fact the engine
 * holds is reported, never rediscovered*).
 *
 * Judged off the real producer's own keys rather than a list kept beside them,
 * and over the page's prose spans rather than its samples: a fenced block is
 * code the page is showing, so a member named only inside one was never
 * taught. The `api.`-prefixed spelling counts — `paths` is stated as
 * `api.paths` and nowhere bare, which is how a reader meets it.
 */
it("docs/CHAIN-AUTHORING.md names every member buildFlumeApi ships", () => {
  const read = pageIdentifiers({
    root: REPO_ROOT,
    domain: { trees: [], files: [AUTHORING_PAGE] },
  });
  // Every span the page states, a wrap closed the way its author spelled it:
  // a member named across a line break is named.
  const spans = [
    ...read.backticked.map((site) => site.text),
    ...read.wraps.scanned.map((site) => site.closed),
  ];
  const named = new Set(
    spans.flatMap((span) => span.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []),
  );
  const members = Object.keys(buildFlumeApi(REPO_PATHS));

  // Non-vacuity on both sides, before the emptiness is read off either: the
  // producer was built and the keys are the whole object rather than one
  // branch of it, and the page was read with its prose spans populated.
  expect(read.pages).toEqual([AUTHORING_PAGE]);
  expect(members.length).toBeGreaterThan(30);
  expect(members).toEqual(
    expect.arrayContaining(["paths", "git", "Baton", "TipClaimHeldError"]),
  );
  expect(spans.length).toBeGreaterThan(500);

  // And the span rule discriminates: each of these the page states only
  // inside a fenced sample, so the verdict below is read over what the page
  // teaches rather than over every byte it carries.
  for (const sample of [
    "pendingParseGate",
    "dockerHostAvailable",
    "effortFence",
  ]) {
    expect(`${sample} -> ${named.has(sample)}`).toBe(`${sample} -> false`);
  }

  expect({
    page: AUTHORING_PAGE,
    missing: members.filter((member) => !named.has(member)),
  }).toEqual({ page: AUTHORING_PAGE, missing: [] });
}, PROGRAM_SCAN_BUDGET_MS);

describe("this repo's chain is the harness factory applied to its declaration (spec/harness.md 'What this repo is')", () => {
  const { chain } = chainFactory(buildFlumeApi(REPO_PATHS));
  const byName = Object.fromEntries(chain.phases.map((p) => [p.name, p]));

  // The plan slices this repo runs, in the order the factory places them
  // behind build: `PLAN_SLICES` order, which is where the package puts
  // insurance behind product (`harness/declaration.ts`). Read off the
  // declaration rather than spelled again here — a consumer enables or
  // disables the slices the package offers (`spec/harness.md`, *The
  // phases*), and a pin naming them by hand reds on a toggle rather than
  // moving with it.
  const enabledSlices = PLAN_SLICES.filter((name) =>
    declaration.slices.enabled.includes(name),
  );

  // The plugin ids this repository enables for its own interactive
  // sessions, read off the settings file an invocation narrows against
  // (.claude/settings.json) rather than spelled again here: the keys its
  // map flags on. Either side of the agreement below moving reds the arm.
  const enabledPlugins = Object.entries(
    (
      JSON.parse(
        readFileSync(join(REPO_ROOT, ".claude", "settings.json"), "utf8"),
      ) as { readonly enabledPlugins?: Record<string, boolean> }
    ).enabledPlugins ?? {},
  )
    .filter(([, on]) => on)
    .map(([id]) => id)
    .sort();

  it("declares build ahead of the plan slices its declaration enables, and nothing else", () => {
    // Vacuity pin: every slice the declaration enables is placed, counted
    // against that list rather than assumed — a filter that dropped one would
    // read as a chain that never declared it.
    expect(enabledSlices.length).toBe(declaration.slices.enabled.length);

    expect(chain.phases.map((p) => p.name)).toEqual(["build", ...enabledSlices]);
    expect(chain.phases.map((p) => p.concurrency)).toEqual([
      "fanout",
      ...enabledSlices.map(() => "singleton"),
    ]);
  });

  it("every phase's prompt is an absolute path into the package that exists on disk", () => {
    // Vacuity pin: build plus every enabled slice, one prompt each.
    expect(chain.phases).toHaveLength(1 + enabledSlices.length);
    for (const p of chain.phases) {
      expect(isAbsolute(p.promptPath), p.name).toBe(true);
      expect(p.promptPath, p.name).toContain(join("harness", "prompts"));
      expect(existsSync(p.promptPath), p.name).toBe(true);
    }
  });

  it("build's fence is the declaration's, widened only by the package's own note channel", () => {
    const fence = byName["build"]!.writablePaths;
    for (const glob of declaration.fence.build) expect(fence, glob).toContain(glob);
    const extra = fence.filter((g) => !declaration.fence.build.includes(g));
    expect(extra.length).toBeGreaterThan(0);
    for (const g of extra) expect(g, "the only paths beyond the declaration are the package's").toMatch(/plan\/notes/);
  });

  it("build runs the package's discipline gates plus the declared typecheck at both gate points", () => {
    const gates = byName["build"]!.gates.map((g) => `${g.name}@${g.when}`);
    expect(gates).toContain("records@afterCommit");
    expect(gates).toContain("clean-tree@afterCommit");
    expect(gates).toContain("tsc@afterCommit");
    expect(gates).toContain("tsc@afterMerge");
  });

  it("every phase's declared plugins are the plugins .claude/settings.json enables", () => {
    // Vacuity pin: an enabled set that read empty would agree with a
    // declaration naming no plugin for any phase, so the arm would be green
    // over nothing at all.
    expect(enabledPlugins.length).toBeGreaterThan(0);

    // The subject is every phase the chain runs, not whichever keys the
    // declaration's agents map happens to carry: a phase given no entry
    // declares no plugin and so loads none, which is the same drift as a
    // list that fell behind the settings file.
    const subject = [BUILD_PHASE, ...enabledSlices];
    expect(subject).toEqual(chain.phases.map((p) => p.name));

    expect(
      Object.fromEntries(
        subject.map((name) => [
          name,
          [...(declaration.agents?.[name]?.plugins ?? [])].sort(),
        ]),
      ),
    ).toEqual(
      Object.fromEntries(subject.map((name) => [name, enabledPlugins])),
    );
  });

  it("every plan slice may write the package's plan artifacts and nothing of the consumer's", () => {
    // Vacuity pin: the subject is every slice the declaration enables, and it
    // enables some — a loop over none would read as a fence pinned where no
    // slice runs.
    expect(enabledSlices.length).toBe(declaration.slices.enabled.length);
    expect(enabledSlices.length).toBeGreaterThan(0);

    for (const name of enabledSlices) {
      const paths = byName[name]!.writablePaths;
      expect(paths, name).toContain(".flume/plan/pending/*.json");
      // Plan state is one file per writer, so each slice's fence names its
      // own and no sibling's (`spec/harness.md`, *Plan state as declared
      // state*).
      expect(paths, name).toContain(`.flume/plan/state/${name}.json`);
      for (const other of enabledSlices) {
        if (other === name) continue;
        expect(paths, `${name} may not write ${other}'s state`).not.toContain(
          `.flume/plan/state/${other}.json`,
        );
      }
      expect(paths.some((p) => p.startsWith(".flume/inbox/")), name).toBe(true);
      expect(paths.some((p) => p.startsWith("src/")), name).toBe(false);
    }
  });

  it("the engine's own loader accepts this repo's chain", async () => {
    // `scopeWritesToEntry` is off here, so the factory must declare no
    // channel paths: the engine refuses a channel where nothing consults it
    // at chain load, and a refusal at load is a chain that cannot tick at
    // all. The real loader, over this repo's own roots, is the load a tick
    // performs.
    expect(declaration.scopeWritesToEntry).toBe(false);
    const loaded = await loadChainModule(REPO_PATHS);
    expect(loaded.chain.phases.map((p) => p.name)).toEqual(chain.phases.map((p) => p.name));
  });
});

/**
 * Write a one-phase chain whose fence fields are the caller's literal — the
 * fixture both fence-refusal families below drive the real loader over, since
 * each refuses a glob on the same two lists through the same load.
 */
async function chainWithFence(
  prefix: string,
  fields: string,
): Promise<string> {
  const cfg = await mkTempDir(`flume-cfg-fence-${prefix}-`);
  await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
  await writeFile(
    join(cfg, "chain.ts"),
    `export default () => ({ chain: { phases: [{ name: "build", ` +
      `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
      `${fields}, gates: [], handoff: () => [] }], humanOnly: [] } });\n`,
    "utf8",
  );
  return cfg;
}

function fencePaths(cfg: string): FlumePaths {
  return { repoRoot: cfg, configDir: cfg, flumeDir: cfg };
}

/**
 * A fence is matched by `matchesAny`, whose only wildcards are `*` and `**`
 * (spec/pending.md, *The entry-scoped write guard is opt-in, and off by
 * default*). The two spellings every other glob dialect reads as operators —
 * a leading `!`, a `{a,b}` set — are literals here, so a fence carrying one
 * admits nothing a commit will ever touch and the author's intended exception
 * or set is enforced by accident of whatever else the list spells. The chain
 * load refuses both, in `writablePaths` and in `entryChannelPaths` alike,
 * since the write guard matches their union.
 *
 * Driven through the real loader over a real `chain.ts` on disk — the same
 * resolve-and-refuse a tick and `chainLoadGate` perform — rather than by
 * calling the validator, so a refusal this file pins is one a commit actually
 * reds on.
 */
describe("Chain load — a fence glob in a foreign dialect is refused (spec/pending.md 'The entry-scoped write guard is opt-in, and off by default')", () => {
  it("a writablePaths glob opening with ! is refused at chain load, naming the glob", async () => {
    const cfg = await chainWithFence(
      "negation",
      `writablePaths: ["src/**", "!src/vendor/**"]`,
    );
    try {
      // The glob verbatim, because the fix is to edit that line: a refusal
      // naming only the field leaves the author diffing the list by eye.
      await expect(loadChainModule(fencePaths(cfg))).rejects.toThrow(
        /writablePaths glob "!src\/vendor\/\*\*"/,
      );
      // And the accepting leg: the sibling glob that carries no foreign form
      // loads on its own, so the refusal is the `!` and not the fixture.
      const ok = await chainWithFence("negation-ok", `writablePaths: ["src/**"]`);
      try {
        expect(
          (await loadChainModule(fencePaths(ok))).chain.phases[0]!.writablePaths,
        ).toEqual(["src/**"]);
      } finally {
        await rm(ok, { recursive: true, force: true });
      }
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("a channel path holding a brace alternation is refused at chain load, naming the glob", async () => {
    // The channel half of the union, so a dialect mistake cannot reach the
    // write guard through the field the ceiling check does not read.
    const cfg = await chainWithFence(
      "alternation",
      `writablePaths: ["**"], scopeWritesToEntry: true, ` +
        `entryChannelPaths: ["notes/{park,ship}/*.md"]`,
    );
    try {
      await expect(loadChainModule(fencePaths(cfg))).rejects.toThrow(
        /entryChannelPaths glob "notes\/\{park,ship\}\/\*\.md"/,
      );
      // A brace pair with no comma is no alternation anywhere, so it stays a
      // path: the refusal is the comma-separated set, not the brace.
      const ok = await chainWithFence(
        "alternation-ok",
        `writablePaths: ["**"], scopeWritesToEntry: true, ` +
          `entryChannelPaths: ["notes/{park}/*.md"]`,
      );
      try {
        expect(
          (await loadChainModule(fencePaths(ok))).chain.phases[0]!
            .entryChannelPaths,
        ).toEqual(["notes/{park}/*.md"]);
      } finally {
        await rm(ok, { recursive: true, force: true });
      }
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });

  it("the refusal names the dialect the glob was written in", async () => {
    // Naming the glob is half the fix; the other half is why a glob that
    // reads correctly elsewhere reads as nothing here. Both forms, since each
    // carries its own dialect.
    const negation = await chainWithFence(
      "dialect-negation",
      `writablePaths: ["!docs/**"]`,
    );
    const alternation = await chainWithFence(
      "dialect-alternation",
      `writablePaths: ["docs/{a,b}.md"]`,
    );
    try {
      await expect(loadChainModule(fencePaths(negation))).rejects.toThrow(
        /negation in gitignore, minimatch and picomatch[\s\S]*literal character in flume's dialect/,
      );
      await expect(loadChainModule(fencePaths(alternation))).rejects.toThrow(
        /set in brace-expansion dialects \(bash, minimatch, picomatch\)[\s\S]*literal character in flume's dialect/,
      );
    } finally {
      await rm(negation, { recursive: true, force: true });
      await rm(alternation, { recursive: true, force: true });
    }
  });
});

/**
 * The harness block states a fence one glob per line — `  - <glob>` — and
 * states exactly the globs the write guard enforces, so it can neither quote
 * nor escape what it was handed (spec/prompt.md, *The harness block*). A
 * declared glob carrying a line break therefore renders as two fence lines,
 * the second of which nothing enforces; one carrying whitespace at either end
 * renders as a line the reader cannot recover it from, the indent absorbing a
 * leading space and nothing showing a trailing one. Either way the tick is
 * shown a glob the guard does not hold, while the glob it does hold matches
 * no path git reports — every write lands outside the tick's own fence.
 *
 * `blockLineHolds` (`src/blockLine.ts`) is the one test of that, shared with
 * the queue read that refuses a declared path over it (`DeclaredPath`,
 * `src/PendingSchema.ts`) and the renderer that quotes a reported path over
 * it (`oneLinePath`, `src/paths.ts`). Driven through the real loader over a
 * real `chain.ts`, like the dialect family above, so a refusal this file pins
 * is one a commit actually reds on.
 */
describe("Chain load — a fence glob no line of the harness block can hold is refused (spec/prompt.md 'The harness block')", () => {
  /** Load the chain `fields` declares, cleaning its fixture up after. */
  async function loadWithFence(prefix: string, fields: string): Promise<Chain> {
    const cfg = await chainWithFence(prefix, fields);
    try {
      return (await loadChainModule(fencePaths(cfg))).chain;
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  }

  /** `writablePaths: [...]`, each glob a literal of the caller's. */
  function writable(globs: readonly string[]): string {
    return `writablePaths: ${JSON.stringify(globs)}`;
  }

  /** A scoped phase whose channel paths are the caller's literals. */
  function channel(globs: readonly string[]): string {
    return (
      `writablePaths: ["**"], scopeWritesToEntry: true, ` +
      `entryChannelPaths: ${JSON.stringify(globs)}`
    );
  }

  it("a writablePaths glob carrying a line break is refused at chain load, naming the glob", async () => {
    // The glob verbatim beside the field, because the fix is to edit that
    // line — and quoted, since the refusal is a line of block text itself and
    // spells the break rather than taking it. The sibling glob stays in the
    // list, so what is refused is the break and not a list the load would
    // have refused anyway.
    await expect(
      loadWithFence("break-writable", writable(["src/**", "src/two\nlines/**"])),
    ).rejects.toThrow(/writablePaths glob "src\/two\\nlines\/\*\*"/);
    // `\r` folds with `\n`: a lone carriage return breaks the line for enough
    // readers to be the same defect, and no fence needs one.
    await expect(
      loadWithFence("return-writable", writable(["src/two\rlines/**"])),
    ).rejects.toThrow(/writablePaths glob "src\/two\\rlines\/\*\*"/);
  });

  it("a channel path carrying a line break is refused at chain load, naming the glob", async () => {
    // The channel half of the union the effective fence renders, so a glob
    // the block cannot state cannot reach the fence through the field the
    // ceiling listing does not carry.
    await expect(
      loadWithFence("break-channel", channel(["notes/two\nlines/*.md"])),
    ).rejects.toThrow(/entryChannelPaths glob "notes\/two\\nlines\/\*\.md"/);
  });

  it("a writablePaths glob carrying whitespace at either end is refused at chain load, naming the glob", async () => {
    // Both ends, since the line's own edges are the delimiter and each edge
    // loses its byte to a different reader: the block's indent absorbs the
    // leading space, nothing at all shows the trailing one.
    await expect(
      loadWithFence("leading-writable", writable([" leading/**"])),
    ).rejects.toThrow(/writablePaths glob " leading\/\*\*"/);
    await expect(
      loadWithFence("trailing-writable", writable(["trailing/** "])),
    ).rejects.toThrow(/writablePaths glob "trailing\/\*\* "/);
    // And the accepting leg: whitespace a line holds is no defect, so an
    // ordinary glob — interior space and all — still loads, and the refusal
    // is the fringe rather than the space.
    expect(
      (await loadWithFence("interior-ok", writable(["docs/a b/*.md"])))
        .phases[0]!.writablePaths,
    ).toEqual(["docs/a b/*.md"]);
  });

  it("a channel path carrying whitespace at either end is refused at chain load, naming the glob", async () => {
    await expect(
      loadWithFence("leading-channel", channel([" notes/*.md"])),
    ).rejects.toThrow(/entryChannelPaths glob " notes\/\*\.md"/);
    await expect(
      loadWithFence("trailing-channel", channel(["notes/*.md "])),
    ).rejects.toThrow(/entryChannelPaths glob "notes\/\*\.md "/);
    // The accepting leg on this half too: a channel list the block can state
    // loads, so the scoped fixture is not what refuses.
    expect(
      (await loadWithFence("channel-ok", channel(["notes/*.md"]))).phases[0]!
        .entryChannelPaths,
    ).toEqual(["notes/*.md"]);
  });
});

/**
 * `supervisorPolicy.partitionIgnore` is read by the same `matchesAny` the
 * fence is — `partitionByFileOverlap` (`src/partition.ts`) and the wave-end
 * footprint recorder (`src/waveMerge.ts`) both filter `touchedPaths` through
 * it — so the two foreign spellings fail there exactly as silently and one
 * step further from the symptom: a glob that matches nothing ignores nothing,
 * every entry touching the path the author declared shared collides with
 * every other, and a wave that should have run four slots runs one at a time
 * while reporting a correct run (spec/pending.md, *Fanout partition —
 * disjoint touched paths*).
 *
 * Refused at the load the fence's dialect is, over the same predicate, since
 * it is the same matcher and the same silence
 * (`.claude/rules/engineering.md`, *Loud or nothing*). Driven through the
 * real loader over a real `chain.ts`, like the block above.
 */
describe("Chain load — a partitionIgnore glob in a foreign dialect is refused (spec/pending.md 'Fanout partition — disjoint touched paths')", () => {
  /** A one-phase chain whose supervisor policy ignores the caller's globs. */
  async function chainWithIgnore(
    prefix: string,
    ignore: readonly string[],
  ): Promise<string> {
    const cfg = await mkTempDir(`flume-cfg-partition-dialect-${prefix}-`);
    await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
    await writeFile(
      join(cfg, "chain.ts"),
      `export default () => ({ chain: { phases: [{ name: "build", ` +
        `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
        `writablePaths: ["src/**"], gates: [], handoff: () => [] }], ` +
        `humanOnly: [], supervisorPolicy: { partitionIgnore: ` +
        `${JSON.stringify(ignore)} } } });\n`,
      "utf8",
    );
    return cfg;
  }

  function ignorePaths(cfg: string): FlumePaths {
    return { repoRoot: cfg, configDir: cfg, flumeDir: cfg };
  }

  /** Load the chain written from `ignore`, cleaning the fixture up after. */
  async function loadWithIgnore(
    prefix: string,
    ignore: readonly string[],
  ): Promise<Chain> {
    const cfg = await chainWithIgnore(prefix, ignore);
    try {
      return (await loadChainModule(ignorePaths(cfg))).chain;
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  }

  it("a partitionIgnore glob that opens with `!` refuses the chain load", async () => {
    // The glob verbatim beside the field, because the fix is to edit that
    // line, and the sibling glob stays in the list so what is refused is the
    // `!` and not a list the load would have refused anyway.
    await expect(
      loadWithIgnore("negation", ["pnpm-lock.yaml", "!vendor/**"]),
    ).rejects.toThrow(
      /supervisorPolicy\.partitionIgnore glob "!vendor\/\*\*"/,
    );
  });

  it("a partitionIgnore glob holding a `{…,…}` alternation refuses the chain load", async () => {
    await expect(
      loadWithIgnore("alternation", ["{pnpm,npm}-lock.yaml"]),
    ).rejects.toThrow(
      /supervisorPolicy\.partitionIgnore glob "\{pnpm,npm\}-lock\.yaml"/,
    );
  });

  it("the partitionIgnore refusal names the field and the dialect the glob was written in", async () => {
    // Naming the glob is half the fix; the other half is why a glob that
    // reads correctly elsewhere narrows nothing here. Both forms, since each
    // carries its own dialect.
    await expect(
      loadWithIgnore("dialect-negation", ["!docs/**"]),
    ).rejects.toThrow(
      /supervisorPolicy\.partitionIgnore[\s\S]*negation in gitignore, minimatch and picomatch[\s\S]*literal character in flume's dialect/,
    );
    await expect(
      loadWithIgnore("dialect-alternation", ["docs/{a,b}.md"]),
    ).rejects.toThrow(
      /supervisorPolicy\.partitionIgnore[\s\S]*set in brace-expansion dialects \(bash, minimatch, picomatch\)[\s\S]*literal character in flume's dialect/,
    );
  });

  it("an ordinary partitionIgnore glob list loads unrefused", async () => {
    // The accepting leg, and the non-vacuity of the three refusals above: a
    // list of the forms a partition legitimately ignores survives the load
    // whole — a brace pair with no comma among them, since that expands to
    // itself everywhere and so names a path rather than a set.
    const ignore = ["pnpm-lock.yaml", "docs/**", "docs/{draft}/*.md"];

    const chain = await loadWithIgnore("ordinary", ignore);

    expect(chain.supervisorPolicy?.partitionIgnore).toEqual(ignore);
  });

  it("a partitionIgnore glob a line cannot hold loads, since no block renders it", async () => {
    // The scope boundary of the fence's line refusal, spelled rather than
    // inherited: that refusal exists because the harness block states a fence
    // one glob per line (spec/prompt.md, *The harness block*), and this field
    // reaches no rendering at all — the engine validates what its mechanics
    // consume (`.claude/rules/engine-boundary.md`, *Capability vs
    // convention*), and here that is the matcher alone.
    const ignore = ["two\nlines.lock", " fringed.lock "];

    const chain = await loadWithIgnore("unspellable", ignore);

    expect(chain.supervisorPolicy?.partitionIgnore).toEqual(ignore);
  });
});

/**
 * `supervisorPolicy.mergeBatch` is the chain's half of a batched merge
 * (spec/worktrees.md, *Batched merges*): the engine ships the default and
 * the chain raises it. Driven through the real loader over a real
 * `chain.ts`, like the dialect block above, and read back through the real
 * consumer — `mergeBatchWidth` (`src/gateBatch.ts`), which is what the merge
 * loop asks — rather than off the resolved object alone. A passthrough
 * asserted on the object only would stay green over an engine that forgot to
 * read it (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 */
describe("Chain load — supervisorPolicy.mergeBatch reaches the merge width (spec/worktrees.md 'Batched merges')", () => {
  /**
   * A one-phase chain whose `afterMerge` gate declares it reads a batch, so
   * the gate half of the predicate is satisfied and the declared width is
   * the only thing left deciding.
   */
  async function chainWithMergeBatch(
    prefix: string,
    declared: string,
  ): Promise<string> {
    const cfg = await mkTempDir(`flume-cfg-merge-batch-${prefix}-`);
    await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
    await writeFile(
      join(cfg, "chain.ts"),
      `export default () => ({ chain: { phases: [{ name: "build", ` +
        `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
        `writablePaths: ["src/**"], gates: [{ name: "suite", ` +
        `when: "afterMerge", batches: true, run: async () => ` +
        `({ ok: true, message: "" }) }], handoff: () => [] }], ` +
        `humanOnly: [], supervisorPolicy: { mergeBatch: ${declared} } } });\n`,
      "utf8",
    );
    return cfg;
  }

  /** Load the chain written from `declared`, cleaning the fixture up after. */
  async function loadWithMergeBatch(
    prefix: string,
    declared: string,
  ): Promise<Chain> {
    const cfg = await chainWithMergeBatch(prefix, declared);
    try {
      return (
        await loadChainModule({ repoRoot: cfg, configDir: cfg, flumeDir: cfg })
      ).chain;
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  }

  it("a declared supervisor mergeBatch reaches the dispatcher's policy", async () => {
    const chain = await loadWithMergeBatch("declared", "3");
    const phase = chain.phases[0]!;

    // Non-vacuity: the phase came back with the batch-reading gate the
    // fixture declared, so the width below is the knob answering and not a
    // gate list the loader dropped.
    expect(phase.gates.map((gate) => gate.batches)).toEqual([true]);

    expect(chain.supervisorPolicy?.mergeBatch).toBe(3);
    expect(mergeBatchWidth(chain, phase)).toBe(3);
  });

  it("a mergeBatch below one refuses the chain load rather than clamping", async () => {
    // Clamping is the silent degradation the posture refuses: a chain that
    // asked for a batch and got the serial carry reads as a correct loop.
    await expect(loadWithMergeBatch("zero", "0")).rejects.toThrow(
      /supervisorPolicy\.mergeBatch: 0[\s\S]*must be a positive integer/,
    );
  });

  it("an undeclared mergeBatch loads unrefused and merges one span at a time", async () => {
    const cfg = await mkTempDir("flume-cfg-merge-batch-absent-");
    try {
      await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
      await writeFile(
        join(cfg, "chain.ts"),
        `export default () => ({ chain: { phases: [{ name: "build", ` +
          `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
          `writablePaths: ["src/**"], gates: [], handoff: () => [] }], ` +
          `humanOnly: [] } });\n`,
        "utf8",
      );
      const chain = (
        await loadChainModule({ repoRoot: cfg, configDir: cfg, flumeDir: cfg })
      ).chain;

      expect(chain.supervisorPolicy?.mergeBatch).toBeUndefined();
      expect(mergeBatchWidth(chain, chain.phases[0]!)).toBe(1);
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  });
});

/**
 * `Chain.maxEntryDepth` is the chain's half of the queue's forest
 * (`spec/pending.md`, *The queue is a forest*): the engine ships the default
 * and the chain replaces it. The load's two verdicts are pinned here — the
 * refusal of a cap no queue could satisfy, and what an undeclared one leaves
 * a queue parse reading — over a real `chain.ts` through the real loader,
 * like the blocks above. That a *declared* cap reaches a tick's own ledger
 * read is pinned where the tick runs (`tests/DispatcherChain.test.ts`).
 */
describe("Chain load — maxEntryDepth (spec/pending.md 'The queue is a forest')", () => {
  /** A one-phase chain declaring `maxEntryDepth: <declared>`, or none at all. */
  async function loadWithDepth(
    prefix: string,
    declared: string | undefined,
  ): Promise<Chain> {
    const cfg = await mkTempDir(`flume-cfg-entry-depth-${prefix}-`);
    await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
    await writeFile(
      join(cfg, "chain.ts"),
      `export default () => ({ chain: { phases: [{ name: "build", ` +
        `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
        `writablePaths: ["src/**"], gates: [], handoff: () => [] }], ` +
        `humanOnly: []` +
        (declared === undefined ? `` : `, maxEntryDepth: ${declared}`) +
        ` } });\n`,
      "utf8",
    );
    try {
      return (
        await loadChainModule({ repoRoot: cfg, configDir: cfg, flumeDir: cfg })
      ).chain;
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  }

  /** `generations` entries, each the parent of the next; groups above a work leaf. */
  function chainOfParents(generations: number): QueueFile[] {
    const entries = Array.from({ length: generations }, (_, i) => ({
      tag: `GEN-${i + 1}`,
      gate: { kind: "open" },
      kind: i === generations - 1 ? "work" : "group",
      ...(i === 0 ? {} : { parent: `GEN-${i}` }),
      files: { new: [], edit: [], retire: [] },
    }));
    return entries.map((entry) => ({
      file: entryFileName(entry.tag),
      raw: JSON.stringify(entry),
    }));
  }

  it("a maxEntryDepth below one refuses the chain load rather than clamping", async () => {
    // Clamping would be the silent degradation: a cap of zero admits no entry
    // at all, so every later queue read would refuse the whole directory with
    // nothing naming the declaration that did it.
    await expect(loadWithDepth("zero", "0")).rejects.toThrow(
      /maxEntryDepth: 0[\s\S]*must be a positive integer/,
    );
    await expect(loadWithDepth("fractional", "2.5")).rejects.toThrow(
      /maxEntryDepth: 2\.5[\s\S]*must be a positive integer/,
    );
  });

  it("an undeclared maxEntryDepth loads unrefused and caps a chain of parents at four", async () => {
    const chain = await loadWithDepth("absent", undefined);
    expect(chain.maxEntryDepth).toBeUndefined();

    // What the absent declaration leaves a queue parse reading — goal, epic,
    // work, step — asserted through the real parse the ledger reads with.
    const atCap = parsePendingQueue(chainOfParents(4), undefined, chain.maxEntryDepth);
    expect(atCap.ok, JSON.stringify(atCap.errors)).toBe(true);
    // Non-vacuity: the parse really judged four generations of parents.
    expect(atCap.entries).toHaveLength(4);

    const past = parsePendingQueue(chainOfParents(5), undefined, chain.maxEntryDepth);
    expect(past.ok).toBe(false);
    expect(past.errors.map((e) => e.file)).toEqual([entryFileName("GEN-5")]);
  });
});

/**
 * `supervisorPolicy.maxParallel` is the third counted declaration the load
 * refuses out of range, beside `mergeBatch` and `maxEntryDepth` above: a wave
 * that may open no slot picks nothing from a queue that was ready, so the run
 * spins to its budget with nothing on any surface saying why
 * (`.claude/rules/engineering.md`, *Loud or nothing*). Pinned here with the
 * knob the same roster deliberately leaves admitted, so the roster's line is
 * read from both sides and a later widening of it reds something.
 */
describe("Chain load — supervisorPolicy.maxParallel (spec/worktrees.md 'Fanout and worktrees — provisioning, isolation, teardown')", () => {
  /** A one-phase chain declaring `supervisorPolicy: { <declared> }`. */
  async function loadWithPolicy(
    prefix: string,
    declared: string,
  ): Promise<Chain> {
    const cfg = await mkTempDir(`flume-cfg-wave-width-${prefix}-`);
    await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
    await writeFile(
      join(cfg, "chain.ts"),
      `export default () => ({ chain: { phases: [{ name: "build", ` +
        `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
        `writablePaths: ["src/**"], gates: [], handoff: () => [] }], ` +
        `humanOnly: [], supervisorPolicy: { ${declared} } } });\n`,
      "utf8",
    );
    try {
      return (
        await loadChainModule({ repoRoot: cfg, configDir: cfg, flumeDir: cfg })
      ).chain;
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  }

  /**
   * Three open `work` entries with pairwise-disjoint footprints, through the
   * real parse the ledger reads with — one more than the width below, so the
   * cap the omitted declaration falls through to has something to cap.
   */
  function threeDisjoint(): QueueFile[] {
    return ["OPT-A", "OPT-B", "OPT-C"].map((tag) => ({
      file: entryFileName(tag),
      raw: JSON.stringify({
        tag,
        gate: { kind: "open" },
        files: {
          new: [],
          edit: [{ path: `src/${tag.toLowerCase()}.ts`, description: "e" }],
          retire: [],
        },
      }),
    }));
  }

  it("a maxParallel below one refuses the chain load rather than leaving every wave with no slot", async () => {
    // Non-vacuity, and the fixture's own control: the same chain text with a
    // width in range loads and carries the declaration, so the refusals below
    // are the value answering rather than a fixture the loader never read.
    const loaded = await loadWithPolicy("declared", "maxParallel: 2");
    expect(loaded.supervisorPolicy?.maxParallel).toBe(2);

    // Zero opens no slot at all: the wave's fill reads a pickable set it is
    // never allowed to take from, and every tick of the run reports an
    // untouched queue as a quiet no-op.
    await expect(loadWithPolicy("zero", "maxParallel: 0")).rejects.toThrow(
      /supervisorPolicy\.maxParallel: 0[\s\S]*must be a positive integer/,
    );
    await expect(
      loadWithPolicy("negative", "maxParallel: -1"),
    ).rejects.toThrow(
      /supervisorPolicy\.maxParallel: -1[\s\S]*must be a positive integer/,
    );
    // A fraction is the same defect one rung quieter — it opens one slot and
    // the declared width is simply gone — so it is refused on the same line.
    await expect(
      loadWithPolicy("fractional", "maxParallel: 1.5"),
    ).rejects.toThrow(
      /supervisorPolicy\.maxParallel: 1\.5[\s\S]*must be a positive integer/,
    );
  });

  it("an omitted optional count still falls through to its caller's own default", async () => {
    // The shape the counted predicate's no-op arm exists for: the policy is
    // declared and the width inside it is not, so the load has nothing to
    // refuse and the value below it decides the wave. Read back through the
    // consumer that resolves the width — `selectBatch` (`src/selection.ts`),
    // which reports the width the batches were capped at — rather than off the
    // resolved object, where an engine that stopped falling through would
    // still read green (`.claude/rules/engineering.md`, *A seam gate reads
    // what the real writer wrote*).
    const chain = await loadWithPolicy("omitted", "mergeBatch: 2");
    expect(chain.supervisorPolicy?.maxParallel).toBeUndefined();

    const parsed = parsePendingQueue(
      threeDisjoint(),
      undefined,
      chain.maxEntryDepth,
    );
    expect(parsed.ok, JSON.stringify(parsed.errors)).toBe(true);
    // Non-vacuity: the selection below is taken over three entries, so a width
    // read off it is a verdict over a populated set — and three is one more
    // than the caller's width, so the cap has something to do.
    expect(parsed.entries).toHaveLength(3);

    const selection = selectBatch({
      chain,
      pending: parsed.entries,
      filingTimes: new Map([
        ["OPT-A", 1_700_000_000],
        ["OPT-B", 1_700_000_001],
        ["OPT-C", 1_700_000_002],
      ]),
      isForkResolved: () => true,
      refusalFacts: { priorAttempts: new Map(), headSha: "0".repeat(40) },
      // The caller's own default, and with the declaration omitted the only
      // width left standing.
      maxParallel: 2,
      inFlight: [],
    });

    expect(selection.maxParallel).toBe(2);
    // Stated in the direction that breaks: two of the three disjoint entries
    // in the first batch, not all three. A width that reached the partition as
    // `undefined` would cap nothing and hand back one batch of all of them.
    expect(selection.batches.map((b) => b.map((e) => e.tag))).toEqual([
      ["OPT-A", "OPT-B"],
      ["OPT-C"],
    ]);

    // And the refusal an out-of-range declaration takes names that omission,
    // byte for byte: the clause is where an author reads the fallback this
    // case just exercised, so it is compared whole rather than matched.
    let refused = "";
    try {
      await loadWithPolicy("omitted-named", "maxParallel: 0");
    } catch (err) {
      refused = (err as Error).message;
    }
    expect(refused).toContain(
      `chain declares supervisorPolicy.maxParallel: 0; it must be a positive ` +
        `integer — ${WAVE_WIDTH_FLOOR_REASON}. Omit it for the default of ` +
        `the width the embedder passed the dispatcher, which is four under ` +
        `the CLI.`,
    );
  });

  it("a declared tickTimeoutMs of zero loads unrefused", async () => {
    // The other side of the roster's line: a knob whose out-of-range value
    // degrades to something an operator reads off the run — a zero cap aborts
    // the invocation it bounds and the tick records the abort — is not the
    // load's business, so the counted check does not reach it.
    const chain = await loadWithPolicy("timeout-zero", "tickTimeoutMs: 0");
    expect(chain.supervisorPolicy?.tickTimeoutMs).toBe(0);
    expect(chain.supervisorPolicy?.maxParallel).toBeUndefined();
  });
});

/**
 * `Chain.order` is the chain's half of the queue's sequencing (`spec/chain.md`,
 * "`Chain.order` — the queue's sequencing policy"): the engine ships the
 * default order and the chain replaces it. Driven through the real loader over
 * a real `chain.ts` and read back through the real consumer — `selectBatch`
 * (`src/selection.ts`), which is the one derivation every tick's pickable set
 * comes from — rather than off the resolved object alone. A passthrough
 * asserted on the object only would stay green over an engine that forgot to
 * call it (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*). That a declared order decides which entry a *tick* picks is
 * pinned where the tick runs (`tests/Dispatcher.test.ts`).
 */
describe("Chain load — a declared order reaches the selection (spec/chain.md '`Chain.order` — the queue's sequencing policy')", () => {
  /** A one-phase chain declaring `order: <declared>`, or none at all. */
  async function loadWithOrder(
    prefix: string,
    declared: string | undefined,
  ): Promise<Chain> {
    const cfg = await mkTempDir(`flume-cfg-order-${prefix}-`);
    await writeFile(join(cfg, "prompt.md"), "dummy\n", "utf8");
    await writeFile(
      join(cfg, "chain.ts"),
      `export default () => ({ chain: { phases: [{ name: "build", ` +
        `description: "", promptPath: "prompt.md", concurrency: "fanout", ` +
        `writablePaths: ["src/**"], gates: [], handoff: () => [] }], ` +
        `humanOnly: []` +
        (declared === undefined ? `` : `, order: ${declared}`) +
        ` } });\n`,
      "utf8",
    );
    try {
      return (
        await loadChainModule({ repoRoot: cfg, configDir: cfg, flumeDir: cfg })
      ).chain;
    } finally {
      await rm(cfg, { recursive: true, force: true });
    }
  }

  /** Two open `work` entries, through the real parse the ledger reads with. */
  function twoOpen(): QueueFile[] {
    return ["ORD-ALPHA", "ORD-ZULU"].map((tag) => ({
      file: entryFileName(tag),
      raw: JSON.stringify({
        tag,
        gate: { kind: "open" },
        files: { new: [], edit: [], retire: [] },
      }),
    }));
  }

  /** `selectBatch` over those entries under `chain`, ALPHA filed first. */
  function pickedUnder(chain: Chain): string[] {
    const parsed = parsePendingQueue(twoOpen(), undefined, chain.maxEntryDepth);
    expect(parsed.ok, JSON.stringify(parsed.errors)).toBe(true);
    // Non-vacuity: the selection below is taken over two entries, so an order
    // reported from it is a verdict over a populated set.
    expect(parsed.entries).toHaveLength(2);
    return selectBatch({
      chain,
      pending: parsed.entries,
      // ALPHA filed a second before ZULU, so the engine's own default order
      // leads with it and the declared order below is the only thing that can
      // invert the two.
      filingTimes: new Map([
        ["ORD-ALPHA", 1_700_000_000],
        ["ORD-ZULU", 1_700_000_001],
      ]),
      isForkResolved: () => true,
      refusalFacts: { priorAttempts: new Map(), headSha: "0".repeat(40) },
      maxParallel: 2,
      inFlight: [],
    }).pickable.map((e) => e.tag);
  }

  it("a declared order reaches the selection the tick takes", async () => {
    const declared = await loadWithOrder("declared", "(ready) => [...ready].reverse()");
    expect(typeof declared.order).toBe("function");

    // The control first, over the same two entries: undeclared, the engine's
    // own order leads with the older filing, so the inversion below is the
    // loaded declaration answering and not the fixture's listing.
    const bare = await loadWithOrder("absent", undefined);
    expect(bare.order).toBeUndefined();
    expect(pickedUnder(bare)).toEqual(["ORD-ALPHA", "ORD-ZULU"]);

    expect(pickedUnder(declared)).toEqual(["ORD-ZULU", "ORD-ALPHA"]);
  });

  it("an order that is not a permutation refuses the selection, naming the hook", async () => {
    const chain = await loadWithOrder("dropping", "(ready) => ready.slice(1)");

    // The refusal is the engine's, over a chain that loaded cleanly: a
    // declaration the loader cannot judge — the hook's return is a runtime
    // value — is bounded at the selection instead.
    expect(typeof chain.order).toBe("function");
    expect(() => pickedUnder(chain)).toThrow(
      /Chain\.order\) returned 1 entry over the 2 it was handed: dropped ORD-ALPHA/,
    );
  });
});

/**
 * `Chain.seedDir` once named a directory `flume job new` copied into a fresh
 * job dir. The engine seeds no second state root beneath a checkout
 * (spec/jobs.md, *The checkout is the unit of isolation*), so there is no
 * value for a chain to hand it: the key is gone from the declared surface,
 * not merely unread. Cited as the member it names, so the member arm reads it
 * and reports it gone; the citation stands because the exclusion list
 * (`tests/helpers/external-vocabulary.json`) excuses it by name and by
 * reason. That list is the one channel an overridden verdict travels on, and
 * it counts what it overrides — a spelling the arm declined would leave this
 * exemption asserted by a paragraph nothing reads.
 *
 * Judged through the real compiler over the real `src/Phase.ts`, not by a
 * conditional type alone. A conditional type is erased before vitest runs, so
 * a suite that only asserted `true` would pass against a tree that still
 * declares the field — green over the exact absence it names. The excess
 * property check is what makes the absence observable at runtime here, and
 * the control literal beside it is what keeps the refusal the field's rather
 * than the fixture's (`.claude/rules/engineering.md`, *A green verdict is
 * proven non-vacuous*).
 */
describe("Chain declarations — the job seed is off the surface", () => {
  const PHASE_SRC = fileURLToPath(new URL("../src/Phase.ts", import.meta.url));

  /** Type-check one `Chain` literal against the real `src/Phase.ts`. */
  async function diagnose(fields: string): Promise<string> {
    const dir = await mkTempDir("flume-chain-seeddir-type-");
    try {
      const file = join(dir, "fixture.ts");
      await writeFile(
        file,
        `import type { Chain } from ${JSON.stringify(PHASE_SRC)};\n` +
          `export const chain: Chain = { ${fields} };\n`,
        "utf8",
      );
      // The repo's own strictness, so the excess-property check reads the
      // same way `pnpm tsc` does.
      const program = ts.createProgram([file], {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        strict: true,
        exactOptionalPropertyTypes: true,
        allowImportingTsExtensions: true,
        skipLibCheck: true,
        noEmit: true,
      });
      return program
        .getSemanticDiagnostics(program.getSourceFile(file))
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "))
        .join("\n");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  const REQUIRED = "phases: [], humanOnly: []";

  it("Chain no longer carries seedDir (type-level)", async () => {
    // Control first: the same literal without the field compiles clean, so
    // the refusal below is the field's and not the fixture's.
    expect(await diagnose(REQUIRED)).toBe("");

    // And a sibling optional the chain surface still declares compiles too,
    // so the refusal is this field's rather than every optional's.
    expect(await diagnose(`${REQUIRED}, friction: "friction"`)).toBe("");

    expect(await diagnose(`${REQUIRED}, seedDir: "job-seed"`)).toContain(
      "seedDir",
    );

    // And the key itself is gone from the interface, which is what a
    // `keyof` consumer would see. Erased at runtime, held by `pnpm tsc`.
    type SeedDirPurged = "seedDir" extends keyof Chain ? never : true;
    const purged: SeedDirPurged = true;
    expect(purged).toBe(true);
  });
});
