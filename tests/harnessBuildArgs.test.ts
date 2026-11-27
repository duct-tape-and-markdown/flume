/**
 * Build's per-tick prompt arguments (`spec/harness.md`, *The prompts and
 * their discipline*): the entry the tick was handed, the section its `per`
 * cites as this tick's tree holds it, and the notes the tick may write, one
 * per kind — the placeholders the shipped `harness/prompts/build.md` names
 * and the shared args do not supply.
 *
 * The rendering case is an agreement gate (`.claude/rules/engineering.md`, *A
 * seam gate reads what the real writer wrote*): the real writers are
 * `sharedPromptArgs` and `buildPromptArgs` over a real parsed declaration and
 * a real cite into this repository's own spec, and the real reader is the
 * engine's `renderPrompt` over the prompt the package ships. A hand-authored
 * argument map would re-author the prompt's placeholder vocabulary by the
 * tester's hand and let a prompt naming an arg nothing supplies ship green.
 *
 * The reader is configured as a tick configures it, too: the phase the render
 * runs through carries the data keys `harness/chain.ts` declares for build. A
 * phase omitting them drives the real renderer over a tick's real arguments
 * with the engine's span neutralization off — so a cited section quoting the
 * span grammar would run `sh` from this suite, and the neutralization every
 * tick relies on would be pinned by nothing.
 *
 * The cited-section case is the other side of that seam: the text these args
 * quote is compared against what `resolveCite` — the resolution the `per`
 * gate drives over the queue — returns for the same cite, so the gate that
 * admitted the cite and the render that quotes it cannot disagree.
 *
 * The refusal cases hand-author their cite, which is the sanctioned shape: no
 * plan tick writes the cite a refusal exists to catch.
 *
 * The continuation cases are the same agreement gate over a second reader:
 * the note a prior tick left is planted on the tick's own tree at the path
 * `continuingNotePath` composes, and the assertion reads the rendered
 * prompt's own region for it — so a block rendered from a path the args never
 * named, or a placeholder no arg fills, cannot pass. They seed a real
 * repository because the shipped prompt carries a `git log` span the renderer
 * resolves in the tick's cwd.
 */

import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, expect, it, vi } from "vitest";

import {
  BUILD_PROMPT_DATA_KEYS,
  SHARED_PROMPT_DATA_KEYS,
  buildPromptArgs,
  citeLocus,
  continuingNotePath,
  entryExtension,
  notePath,
  parkedNotePath,
  parseDeclaration,
  promptPath,
  resolveCite,
  sharedPromptArgs,
  type AtRefReader,
  type BuildTickContext,
  type Declaration,
  type SectionResolver,
} from "../harness/index.ts";
import { PerSchema } from "../harness/entryExtension.ts";
import { namedSteps } from "../harness/putDown.ts";
import { computeStateRootRel } from "../src/paths.ts";
import type { Phase } from "../src/Phase.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import { renderPrompt } from "../src/Prompt.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { makeScratchRepo, type ScratchRepo } from "./helpers/scratchRepo.ts";
import { SPAWN_BUDGET_MS } from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The engine's own placeholder grammar, as the renderer spells it. */
const PLACEHOLDER = /\{\{([A-Z][A-Z0-9_]*)\}\}/g;

/** The section every case below cites, in a spec page the tick's tree holds. */
const SECTION = "The prompts and their discipline";

const SPEC = [
  "# A spec page",
  "",
  `## ${SECTION}`,
  "",
  "Every prompt the package renders names the engine's own declaration.",
  "",
  "### A subsection under it",
  "",
  "Still the cited section.",
  "",
  "## The next section",
  "",
  "Not the cited section.",
  "",
].join("\n");

/**
 * A spec with no heading at all — the shape a declared resolver exists for.
 * A section found in this one was found by the declared resolver and by
 * nothing else.
 */
const TYPED_SPEC = JSON.stringify({
  sections: { prompts: "the section, keyed rather than headed" },
});

/**
 * The command an inline-exec span in a cited section would run, and the token
 * only running it produces — the text spells `SPAN` and `RAN` apart, so
 * `SPANRAN` in a rendered prompt is `sh`'s output and nothing else.
 */
const SPAN_CMD = "printf %s%s SPAN RAN";
const SPAN_OUTPUT = "SPANRAN";

/**
 * A spec section whose prose quotes the engine's own span grammar — the shape
 * of every page documenting it, and so a section a build entry's `per` lands
 * in routinely (`harness/prompts.ts`, BUILD_PROMPT_DATA_KEYS).
 */
const SPANNED_SPEC = [
  `## ${SECTION}`,
  "",
  `A prompt resolves an inline-exec span, written !\`${SPAN_CMD}\`.`,
  "",
].join("\n");

const byKey: SectionResolver = (cite, text) =>
  (JSON.parse(text) as { sections: Record<string, string> }).sections[
    cite.section
  ];

/** The tick's repo root, and the worktree the dispatcher would provision. */
let repoRoot: string;
let cwd: string;

/** The seeded repositories the render cases run in, taken down together. */
const scratches: ScratchRepo[] = [];

beforeAll(async () => {
  repoRoot = await mkTempDir("flume-build-args-");
  cwd = join(repoRoot, ".flume", "worktrees", "HARNESS-BUILD-PROMPT-ARGS");
  await mkdir(join(cwd, "spec"), { recursive: true });
  await writeFile(join(cwd, "spec", "harness.md"), SPEC);
  await writeFile(join(cwd, "spec", "contract.json"), TYPED_SPEC);
  await writeFile(join(cwd, "spec", "spanned.md"), SPANNED_SPEC);
  await mkdir(join(cwd, "rules"), { recursive: true });
  await writeFile(join(cwd, "rules", "posture.md"), SPEC);
});

afterAll(async () => {
  if (repoRoot) await rm(repoRoot, { recursive: true, force: true });
  await Promise.all(scratches.map((scratch) => scratch.cleanup()));
});

/**
 * A declaration, parsed rather than cast: the args under test read
 * `specLocus` and `resolver`, and a shape the schema would refuse is not a
 * declaration any consumer could have handed the factory.
 */
function declare(over: Record<string, unknown> = {}): Declaration {
  return parseDeclaration({
    specLocus: ["spec/**"],
    fence: { build: ["harness/**"] },
    runner: () => ({ run: async () => [], runAtBase: async () => [], lanes: [] }),
    slices: { enabled: [] },
    ...over,
  });
}

/** One queued entry: the engine core plus every package extension field. */
function entry(
  over: { tag?: string; per?: { path: string; section: string } } = {},
): PendingEntry {
  return {
    tag: over.tag ?? "HARNESS-BUILD-PROMPT-ARGS",
    gate: { kind: "open" },
    dependsOnForks: [],
    kind: "work",
    files: {
      new: [],
      edit: [{ path: "harness/prompts.ts", description: "the work" }],
      retire: [],
    },
    summary: "one line of what",
    per: over.per ?? { path: "spec/harness.md", section: SECTION },
    acceptance: "what turns green",
    tests: [],
    pins: [],
  };
}

/**
 * The tick, as the dispatcher builds it for a fanout build phase — including
 * `stateRootRel`, which the dispatcher computes from the two roots it holds
 * and reports on every context it hands a hook. Built with the engine's own
 * `computeStateRootRel` here for the same reason the dispatcher calls it:
 * nothing else in a tick's context can spell that offset.
 */
const tick = (assignedEntry: PendingEntry): BuildTickContext => ({
  cwd,
  flumeDir: join(repoRoot, ".flume"),
  stateRootRel: computeStateRootRel(repoRoot, join(repoRoot, ".flume")),
  assignedEntry,
});

/** Build's args for one entry, over the tick's own tree. */
const argsFor = (
  assignedEntry: PendingEntry,
  declaration: Declaration = declare(),
): Record<string, string> =>
  buildPromptArgs({ declaration, ctx: tick(assignedEntry) });

/** The tick's tree as the `per` gate's reader sees a commit: bytes, or absent. */
const asRead: AtRefReader = async (path) => {
  try {
    return await readFile(join(cwd, path), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
};

it("build's per-tick args carry the assigned entry as JSON and its tag", () => {
  const assigned = entry();

  const args = argsFor(assigned);

  // Non-vacuity: the entry carries the whole extension, so the round-trip
  // below is over a real queue entry and not a bare tag.
  expect(Object.keys(assigned).length).toBeGreaterThan(5);
  expect(JSON.parse(args.ENTRY_JSON!)).toEqual(assigned);
  // Indented, because the prompt puts it in a block a reader reads, and the
  // tag is in it verbatim — it is what the commit message and the note are
  // keyed by.
  expect(args.ENTRY_JSON).toContain(`"tag": "${assigned.tag}"`);
  expect(args.ENTRY_JSON!.split("\n").length).toBeGreaterThan(1);
});

it("build's per-tick args render the cited section's text through the declaration's resolver", async () => {
  const assigned = entry();
  const cite = PerSchema.parse(assigned.per);

  const args = argsFor(assigned);

  // The section itself, bounded the way the resolver bounds one: a deeper
  // heading is inside it, one of the same depth ends it.
  expect(args.PER_SECTION_TEXT!.startsWith(`## ${SECTION}`)).toBe(true);
  expect(args.PER_SECTION_TEXT).toContain("### A subsection under it");
  expect(args.PER_SECTION_TEXT).not.toContain("## The next section");
  expect(args.PER_PATH).toBe(cite.path);
  expect(args.PER_SECTION).toBe(cite.section);

  // And it is the resolution the `per` gate drove over the queue that carried
  // this entry, byte for byte — one resolver, not two.
  const gateSide = await resolveCite(cite, declare(), asRead);
  expect(gateSide.ok).toBe(true);
  expect(gateSide.ok === true && gateSide.text).toBe(args.PER_SECTION_TEXT);

  // A declared resolver changes which section is found without changing what
  // the prompt is handed: the typed spec carries no heading, so the package's
  // own resolver refuses exactly what the declared one renders.
  const keyed = entry({ per: { path: "spec/contract.json", section: "prompts" } });
  expect(argsFor(keyed, declare({ resolver: byKey })).PER_SECTION_TEXT).toBe(
    "the section, keyed rather than headed",
  );
  expect(() => argsFor(keyed)).toThrow(/no heading "prompts"/);
});

it("build's per-tick args render a cite into a declared posture page the per gate admits outside specLocus", async () => {
  // The sweep files a finding per the posture-page section it violates, and a
  // consumer may keep that page outside `specLocus`.
  const sweeping = declare({
    fence: { build: ["harness/**"], "plan-sweep": [".flume/plan/**"] },
    slices: {
      enabled: ["plan-sweep"],
      sweep: { domain: ["harness/**"], posturePages: ["rules/posture.md"] },
    },
  });
  const finding = entry({ per: { path: "rules/posture.md", section: SECTION } });
  const cite = PerSchema.parse(finding.per);

  // The gate's side of the seam admits it...
  const gateSide = await resolveCite(cite, citeLocus(sweeping), asRead);
  expect(gateSide.ok).toBe(true);
  // ...and the prompt quotes exactly what the gate resolved, byte for byte.
  const args = argsFor(finding, sweeping);
  expect(args.PER_SECTION_TEXT!.startsWith(`## ${SECTION}`)).toBe(true);
  expect(gateSide.ok === true && gateSide.text).toBe(args.PER_SECTION_TEXT);

  // Vacuity guard: without the sweep's declaration the same page is outside
  // the locus, so the render above is the posture pages' doing.
  expect(() => argsFor(finding)).toThrow(/outside the declared spec locus/);
});

it("build's per-tick args refuse an assigned entry whose cite names no section in the tick's tree", () => {
  // Vacuity guard: the cite one character away resolves, so each refusal
  // below is the drift's doing and not an unreadable tree.
  expect(() => argsFor(entry())).not.toThrow();

  const drifted = entry({ per: { path: "spec/harness.md", section: `${SECTION}s` } });
  expect(() => argsFor(drifted)).toThrow(/does not resolve/);
  // Naming the entry to repair, the file, and the section that moved.
  expect(() => argsFor(drifted)).toThrow(/HARNESS-BUILD-PROMPT-ARGS/);
  expect(() => argsFor(drifted)).toThrow(/no heading "The prompts and their disciplines" in spec\/harness\.md/);

  // A path the tree does not hold is the same refusal, naming the path.
  expect(() =>
    argsFor(entry({ per: { path: "spec/retired.md", section: SECTION } })),
  ).toThrow(/spec\/retired\.md/);

  // And a path no cite may point at is refused before the tree is read.
  expect(() =>
    argsFor(entry({ per: { path: "harness/prompts.ts", section: SECTION } })),
  ).toThrow(/outside the declared spec locus/);
});

it("build's per-tick args name the entry's note path from the tick context alone", () => {
  const assigned = entry();

  // The declaration and the tick, and nothing else: no repo root is passed,
  // because the offset the note path needs is a fact the engine reports on
  // the context rather than one a hook recomputes.
  const args = buildPromptArgs({ declaration: declare(), ctx: tick(assigned) });

  // Non-vacuity: the context under test actually carries a state root, so the
  // path below was read from a populated field and not from an absent one.
  expect(tick(assigned).stateRootRel).toBe(".flume");
  // The path the records gate keys a build tick's one note by, composed from
  // the same `notePath` and the same repo-relative state root the gate reads.
  expect(args.NOTE_PATH).toBe(notePath(".flume", assigned.tag));

  // Repo-relative, never absolute: the agent writes it inside its own
  // worktree, and a path resolved from the state root would land in the
  // trunk checkout instead.
  expect(isAbsolute(args.NOTE_PATH!)).toBe(false);
  expect(args.NOTE_PATH!.startsWith(cwd)).toBe(false);
});

it("the build prompt args name the entry's continuing note path", async () => {
  const assigned = entry();
  const args = argsFor(assigned);

  // Non-vacuity: the context under test carries a state root, so the path
  // below was composed from a populated field and not from an absent one.
  expect(tick(assigned).stateRootRel).toBe(".flume");
  // The path the agent writes when it puts the rest of the entry down,
  // composed from the same `continuingNotePath` and the same repo-relative
  // state root the records gate keys it by.
  expect(args.CONTINUING_NOTE_PATH).toBe(
    continuingNotePath(".flume", assigned.tag),
  );

  // Repo-relative, never absolute: the agent writes it inside its own
  // worktree, and a path resolved from the state root would land in the
  // trunk checkout instead.
  expect(isAbsolute(args.CONTINUING_NOTE_PATH!)).toBe(false);
  expect(args.CONTINUING_NOTE_PATH!.startsWith(cwd)).toBe(false);

  // One path per kind, all three distinct: which of them the tick wrote is
  // the whole statement, so two that collided would make the declaration
  // unreadable.
  const kinds = [
    args.NOTE_PATH,
    args.PARK_NOTE_PATH,
    args.CONTINUING_NOTE_PATH,
  ];
  expect(kinds).toEqual([
    notePath(".flume", assigned.tag),
    parkedNotePath(".flume", assigned.tag),
    continuingNotePath(".flume", assigned.tag),
  ]);
  expect(new Set(kinds).size).toBe(kinds.length);

  // And the arg has a placeholder to fill: the shipped prompt names it, so
  // the path is one an agent reads rather than one only this case sees.
  const raw = await readFile(promptPath("build"), "utf8");
  const named = [...raw.matchAll(PLACEHOLDER)].map((match) => match[1]!);
  expect(named.length).toBeGreaterThan(0);
  expect(named).toContain("CONTINUING_NOTE_PATH");
});

it("buildPromptArgs renders NOTE_PATH from the offset the engine reports for a nested state root", () => {
  const assigned = entry();

  // A nested state root, as a relocated `FLUME_DIR` produces one, with its offset
  // from the real reporter rather than the tester's hand
  // (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
  // wrote*): whatever the host's separator, `computeStateRootRel` answers in
  // git's alphabet, and that is the value this composes the note path from.
  const asGit = "state/alpha/.flume";
  const nestedDir = join(repoRoot, ...asGit.split("/"));
  const nested = computeStateRootRel(repoRoot, nestedDir);
  expect(nested).toBe(asGit);

  const args = buildPromptArgs({
    declaration: declare(),
    ctx: { ...tick(assigned), flumeDir: nestedDir, stateRootRel: nested },
  });

  // The path the agent writes, the records gate keys and the park predicate
  // reads back — git's alphabet, never the host's.
  expect(args.NOTE_PATH).toBe(notePath(asGit, assigned.tag));
  expect(args.NOTE_PATH).not.toContain("\\");

  // Vacuity guard: the same call over a single-segment root — the shape every
  // host spells alike — renders the path it always did, so the assertion
  // above is the dialect's doing and not a rewritten note layout.
  expect(argsFor(assigned).NOTE_PATH).toBe(notePath(".flume", assigned.tag));
});

it("build's per-tick args refuse a state root outside the repo rather than naming a note path no commit holds", () => {
  const assigned = entry();

  // Vacuity guard: the same call over the tick's real state root renders a
  // path, so the refusal below is the relocation's doing.
  expect(argsFor(assigned).NOTE_PATH).toBe(notePath(".flume", assigned.tag));

  // The shape the dispatcher reports for a relocated state root: the key is
  // there, its value is absent, and there is no path in any commit to name.
  const relocated = join(`${repoRoot}-relocated`, ".flume");
  expect(computeStateRootRel(repoRoot, relocated)).toBeUndefined();
  expect(() =>
    buildPromptArgs({
      declaration: declare(),
      ctx: { ...tick(assigned), flumeDir: relocated, stateRootRel: undefined },
    }),
  ).toThrow(/outside/);
});

it("a build tick with no assigned entry refuses rather than rendering an empty entry block", () => {
  expect(() =>
    buildPromptArgs({
      declaration: declare(),
      ctx: { cwd, flumeDir: join(repoRoot, ".flume"), stateRootRel: ".flume" },
    }),
  ).toThrow(/no assigned entry/);
});

it("the package's build prompt renders over a real tick with no placeholder left", async () => {
  // This repository's own cite, read from this tick's own tree — the whole
  // acceptance: shared args plus build's, through the engine's real renderer,
  // over the markdown the package ships.
  const declaration = declare({ specLocus: ["spec/**", ".claude/rules/**"] });
  const flumeDir = join(REPO_ROOT, ".flume");
  const assigned = entry({ per: { path: "spec/harness.md", section: SECTION } });
  const promptFile = promptPath("build");

  const raw = await readFile(promptFile, "utf8");
  const named = [...raw.matchAll(PLACEHOLDER)].map((match) => match[1]!);
  // Non-vacuity: the prompt names placeholders at all, so "none unresolved"
  // below is a substitution and not an empty file.
  expect(named.length).toBeGreaterThan(0);

  const rendered = await renderPrompt({
    phase: buildPhase(promptFile),
    template: raw,
    // The repo itself, so the prompt's `git log` span resolves against a real
    // history and the cite resolves against the real spec.
    cwd: REPO_ROOT,
    flumeDir,
    args: {
      ...sharedPromptArgs({
        declaration,
        extension: entryExtension(),
        phase: "build",
        stateRoot: flumeDir,
      }),
      ...buildPromptArgs({
        declaration,
        ctx: {
          cwd: REPO_ROOT,
          flumeDir,
          stateRootRel: computeStateRootRel(REPO_ROOT, flumeDir),
          assignedEntry: assigned,
        },
      }),
    },
  });

  expect([...rendered.matchAll(PLACEHOLDER)].map((m) => m[0])).toEqual([]);
  expect(rendered).toContain(`"tag": "${assigned.tag}"`);
  expect(rendered).toContain(`section="${SECTION}"`);
  expect(rendered).toContain(notePath(".flume", assigned.tag));
  // The real section's own words, from the file the cite names.
  expect(rendered).toContain("Every prompt the package renders");
}, SPAWN_BUDGET_MS);

/**
 * The `<spec>` block of a rendered build prompt — the block `PER_SECTION_TEXT`
 * is substituted into, and the whole of the render the data-key guard governs.
 *
 * The guard's two arms read this rather than the prompt entire, which also
 * carries the entry JSON and a resolved `git log` span: over all of it the
 * arms would turn on what this repository's recent commit subjects happen to
 * spell (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
 * rendered artifact*).
 */
function specBlock(rendered: string): string {
  const lines = rendered.split("\n");
  const open = lines.findIndex((line) => line.startsWith("<spec "));
  expect(open, "the render carries no <spec> block").toBeGreaterThanOrEqual(0);
  const close = lines.indexOf("</spec>", open);
  expect(close, "the <spec> block is unclosed").toBeGreaterThan(open);
  return lines.slice(open, close + 1).join("\n");
}

it("build's per-tick args reach the renderer through a phase carrying the package's declared prompt data keys", async () => {
  const promptFile = promptPath("build");
  const phase = buildPhase(promptFile);
  const raw = await readFile(promptFile, "utf8");
  const flumeDir = join(REPO_ROOT, ".flume");

  // The consumer this file drives is configured as a tick configures it: the
  // keys build declares, from the two producers' own lists.
  expect(phase.promptDataKeys).toEqual([
    ...SHARED_PROMPT_DATA_KEYS,
    ...BUILD_PROMPT_DATA_KEYS,
  ]);

  const assigned = entry({ per: { path: "spec/spanned.md", section: SECTION } });
  const perTick = argsFor(assigned);
  // Non-vacuity: the real writer really did hand the renderer a span — the
  // assertions below distinguish two renderings of it, not its absence.
  expect(perTick.PER_SECTION_TEXT).toContain(`!\`${SPAN_CMD}\``);

  const args = {
    ...sharedPromptArgs({
      declaration: declare(),
      extension: entryExtension(),
      phase: "build",
      stateRoot: flumeDir,
    }),
    ...perTick,
  };

  const render = (through: Phase): Promise<string> =>
    renderPrompt({
      phase: through,
      template: raw,
      // The repo itself, so the prompt's own `git log` span resolves; the
      // cite is read from the tick's tree, as `argsFor` reads it.
      cwd: REPO_ROOT,
      flumeDir,
      args,
    });

  // Through the declared phase: the command text reaches the agent as its
  // author wrote it, and `sh` never saw it.
  const rendered = specBlock(await render(phase));
  expect(rendered).toContain(`\`${SPAN_CMD}\``);
  expect(rendered).not.toContain(SPAN_OUTPUT);

  // And through a phase declaring nothing as data — what this file's consumer
  // was before the keys were declared — the same args, the same renderer, and
  // the cited section's span runs. Deliberately executed once, harmlessly, so
  // "never saw it" above is the declaration's doing and not an inert fixture.
  const unguarded = specBlock(await render({ ...phase, promptDataKeys: [] }));
  expect(unguarded).toContain(SPAN_OUTPUT);
  expect(unguarded).not.toContain(`\`${SPAN_CMD}\``);
}, SPAWN_BUDGET_MS);

/**
 * The note a prior tick on this entry left standing — what landed, what is
 * next and where to look, in the shape the records gate admits.
 */
const CONTINUING = [
  "# The reader landed, the block is next",
  "",
  "What landed: the tick's tree is read at the path the args already name.",
  "What is next: the block that carries the note into the rendered prompt.",
  "Where to look: build's per-tick argument producer, beside the note paths.",
  "",
].join("\n");

/**
 * A tick's worktree inside a real repository, seeded the way a dispatcher
 * hands one over: the cited spec page where the cite names it, and — when
 * `note` is given — a continuation at exactly the path build's own args
 * compose for the entry, never one this case spells a second time.
 *
 * A real repository, because the shipped prompt carries a `git log` span the
 * renderer resolves in the tick's cwd: over a tree git does not hold, the
 * render aborts before any block reaches the agent.
 */
async function seedTick(
  assigned: PendingEntry,
  note?: string,
): Promise<BuildTickContext> {
  const scratch = await makeScratchRepo("flume-build-continuing-", "main");
  scratches.push(scratch);
  const flumeDir = join(scratch.dir, ".flume");
  const tickCwd = join(scratch.dir, ".flume", "worktrees", assigned.tag);
  await mkdir(join(tickCwd, "spec"), { recursive: true });
  await writeFile(join(tickCwd, "spec", "harness.md"), SPEC);

  const stateRootRel = computeStateRootRel(scratch.dir, flumeDir);
  expect(stateRootRel).toBe(".flume");
  if (note !== undefined) {
    const at = inWorktree(tickCwd, continuingNotePath(".flume", assigned.tag));
    await mkdir(dirname(at), { recursive: true });
    await writeFile(at, note);
  }
  return { cwd: tickCwd, flumeDir, stateRootRel, assignedEntry: assigned };
}

/**
 * A repo-relative path as the tick's own worktree holds it — git's alphabet
 * folded to the host's at the one place this file reads disk under a
 * worktree, which is where the prompt tells the agent to write.
 */
function inWorktree(tickCwd: string, gitPath: string): string {
  return join(tickCwd, ...gitPath.split("/"));
}

/** The shipped build prompt, rendered whole over one tick. */
async function renderOver(ctx: BuildTickContext): Promise<string> {
  const declaration = declare();
  const promptFile = promptPath("build");
  return renderPrompt({
    phase: buildPhase(promptFile),
    template: await readFile(promptFile, "utf8"),
    cwd: ctx.cwd,
    flumeDir: ctx.flumeDir,
    args: {
      ...sharedPromptArgs({
        declaration,
        extension: entryExtension(),
        phase: "build",
        stateRoot: ctx.flumeDir,
      }),
      ...buildPromptArgs({ declaration, ctx }),
    },
  });
}

/**
 * The prompt's own region above the task: what renders between the block the
 * engine prepends and the task's first heading.
 *
 * The continuation is read from its own region rather than by a negative over
 * the whole rendered prompt — that artifact quotes a cited spec section and
 * five commit subjects, so a negative over it turns on whatever those happen
 * to say (`.claude/rules/posture-sweep.md`, *Standing lenses*).
 */
function aboveTheEntry(rendered: string): string {
  const prepended = rendered.indexOf("</harness>");
  const task = rendered.indexOf("# ASSIGNED ENTRY");
  expect(prepended).toBeGreaterThanOrEqual(0);
  expect(task).toBeGreaterThan(prepended);
  return rendered.slice(prepended + "</harness>".length, task);
}

it("a continuing note standing for the assigned entry rides the build prompt", async () => {
  const assigned = entry({ tag: "HARNESS-BUILD-CONTINUING-NOTE" });
  const ctx = await seedTick(assigned, CONTINUING);
  const at = continuingNotePath(".flume", assigned.tag);

  // Non-vacuity: the note really is on the tick's own tree, at the path the
  // args name — so what the render quotes below was read from a populated
  // file and not from a fixture only this case can see.
  expect(await readFile(inWorktree(ctx.cwd, at), "utf8")).toBe(CONTINUING);

  const above = await renderOver(ctx).then(aboveTheEntry);

  // A block of its own, naming the path this tick rewrites or removes, and
  // carrying the prior tick's words verbatim.
  expect(above).toContain(`<continuing-note path="${at}">`);
  expect(above).toContain(CONTINUING.trimEnd());
  expect(above).toContain("</continuing-note>");
}, SPAWN_BUDGET_MS);

it("a build prompt for an entry with no standing continuing note renders no note block", async () => {
  const assigned = entry({ tag: "HARNESS-BUILD-NO-CONTINUATION" });
  const ctx = await seedTick(assigned);

  // Non-vacuity: the tree really holds nothing at the path the args name, so
  // the empty region below is that absence's doing and not a render this case
  // never reached.
  const at = inWorktree(ctx.cwd, continuingNotePath(".flume", assigned.tag));
  expect(existsSync(at)).toBe(false);

  const rendered = await renderOver(ctx);

  // Not an empty block: no bytes at all where one would sit. A first tick on
  // an entry should have nothing there to read and rule out.
  expect(aboveTheEntry(rendered).trim()).toBe("");
  // And the prompt around it rendered — the region is empty, the artifact is
  // not.
  expect(rendered).toContain(`"tag": "${assigned.tag}"`);
}, SPAWN_BUDGET_MS);

/**
 * The rendered prompt's own region for the steps — what sits between the entry
 * block and the cited section.
 *
 * Read as its own region for the reason the continuation is: the artifact
 * entire quotes a spec section and five commit subjects, so a negative over it
 * turns on whatever those happen to say
 * (`.claude/rules/posture-sweep.md`, *Standing lenses*).
 */
function stepsRegion(rendered: string): string {
  const entryEnd = rendered.indexOf("</entry>");
  const why = rendered.indexOf("# THE WHY");
  expect(entryEnd, "the render carries no <entry> block").toBeGreaterThanOrEqual(0);
  expect(why, "the render carries no why section").toBeGreaterThan(entryEnd);
  return rendered.slice(entryEnd + "</entry>".length, why);
}

/** A step of `parent`, as a producer files one beneath a `work` entry. */
const step = (tag: string, parent: string): PendingEntry => ({
  ...entry({ tag }),
  kind: "step",
  parent,
});

/**
 * The lines the rendered `<steps>` listing carries, indentation kept — the
 * half of the block whose shape is the claim, read out of the fence the
 * prompt tells the agent to read them from rather than searched for anywhere
 * in the region.
 */
function stepsListing(region: string): string[] {
  const open = region.indexOf("<steps>\n");
  const close = region.indexOf("\n</steps>");
  expect(open, "the region carries no <steps> fence").toBeGreaterThanOrEqual(0);
  expect(close, "the <steps> fence does not close").toBeGreaterThan(open);
  return region.slice(open + "<steps>\n".length, close).split("\n");
}

/**
 * A `work` entry with a step carrying a step of its own, which is the shape
 * the closure rule exists for: a line naming the middle step without the one
 * beneath it is what the merge refuses (`unshippableTags`, `src/waveMerge.ts`).
 */
const NESTED = (() => {
  const assigned = entry({ tag: "HARNESS-BUILD-NESTED-STEPS" });
  const outer = step("HARNESS-BUILD-NESTED-OUTER", assigned.tag);
  return {
    assigned,
    steps: [
      outer,
      step("HARNESS-BUILD-NESTED-INNER", outer.tag),
      step("HARNESS-BUILD-NESTED-SIBLING", assigned.tag),
    ],
  };
})();

it("the steps block renders each substep beneath the step it is part of", async () => {
  const { assigned, steps } = NESTED;
  const ctx = { ...(await seedTick(assigned)), assignedSteps: steps };

  // Non-vacuity: the listing under test really is handed a step whose parent
  // is another step, so the nesting below is a level the fixture has rather
  // than one siblings alone could satisfy.
  const [outer, inner] = steps;
  expect(inner!.parent).toBe(outer!.tag);

  const listing = stepsListing(stepsRegion(await renderOver(ctx)));

  // The whole listing, indentation and order: a direct step of the entry sits
  // flush, and a step of a step sits one level in under it.
  expect(listing).toEqual([
    "HARNESS-BUILD-NESTED-OUTER",
    "  HARNESS-BUILD-NESTED-INNER",
    "HARNESS-BUILD-NESTED-SIBLING",
  ]);
}, SPAWN_BUDGET_MS);

it("the steps block states that naming a step names every step under it", async () => {
  const { assigned, steps } = NESTED;
  const ctx = { ...(await seedTick(assigned)), assignedSteps: steps };

  const region = stepsRegion(await renderOver(ctx));

  // Non-vacuity: the block really rendered the nesting the rule is about, so
  // the sentence below sits beside a listing a partial line could orphan.
  expect(stepsListing(region).some((line) => line.startsWith("  "))).toBe(true);

  // The obligation the merge enforces, said in the block that renders the
  // nesting: a step named without its subtree is refused, and the refusal
  // costs every step rather than the line.
  expect(region).toContain(
    "**Naming a step names every step indented under it.**",
  );
  expect(region).toContain("no* step leaves the queue");
}, SPAWN_BUDGET_MS);

it("the line the steps block instructs decodes to every step the entry carries", async () => {
  const { assigned, steps } = NESTED;
  const ctx = { ...(await seedTick(assigned)), assignedSteps: steps };

  const region = stepsRegion(await renderOver(ctx));

  // Non-vacuity: the entry carries steps, and the block rendered them — a
  // decode of an absent line would read [] against [] and pass.
  expect(steps.length).toBeGreaterThan(0);
  expect(stepsListing(region)).toHaveLength(steps.length);

  // The real decoder, over the real writer's own region: whatever the block
  // instructs a session to write is what the records gate and the put-down
  // reader take off that record (`namedSteps`, `harness/putDown.ts`). Exact,
  // so a region carrying a second decodable line — or one tag short of the
  // entry's steps — reds here rather than at a merge.
  expect(namedSteps(region)).toEqual(steps.map((carried) => carried.tag));
}, SPAWN_BUDGET_MS);

it("the rendered build prompt names the step tags the assigned entry carries", async () => {
  const assigned = entry({ tag: "HARNESS-BUILD-STEP-TAGS" });
  const steps = [
    step("HARNESS-BUILD-STEP-ONE", assigned.tag),
    step("HARNESS-BUILD-STEP-TWO", assigned.tag),
  ];
  const ctx = { ...(await seedTick(assigned)), assignedSteps: steps };

  // Non-vacuity: the entry's own JSON carries none of these tags, so what the
  // render names below came from the steps the engine reported and nowhere else.
  const entryJson = buildPromptArgs({ declaration: declare(), ctx }).ENTRY_JSON!;
  for (const carried of steps) expect(entryJson).not.toContain(carried.tag);

  const region = stepsRegion(await renderOver(ctx));

  // Every tag, in the block the prompt tells the agent to read them from...
  expect(region).toContain("<steps>");
  for (const carried of steps) expect(region).toContain(carried.tag);
  // ...and both records a session may name them back in. What the line it
  // instructs *says* is read by the real decoder rather than matched as text,
  // one case below.
  expect(region).toContain(notePath(".flume", assigned.tag));
  expect(region).toContain(continuingNotePath(".flume", assigned.tag));
}, SPAWN_BUDGET_MS);

it("a build prompt for an entry with no steps renders no steps block", async () => {
  const assigned = entry({ tag: "HARNESS-BUILD-NO-STEPS" });
  // The entry a producer never decomposed, which every flat queue's is — the
  // engine reports the empty listing, and there is nothing to declare.
  const ctx = { ...(await seedTick(assigned)), assignedSteps: [] };

  const rendered = await renderOver(ctx);

  // Not an empty block: no bytes at all where one would sit, for the reason an
  // absent continuation renders none.
  expect(stepsRegion(rendered).trim()).toBe("");
  // And the prompt around it rendered — the region is empty, the artifact is
  // not.
  expect(rendered).toContain(`"tag": "${assigned.tag}"`);
}, SPAWN_BUDGET_MS);

/**
 * A phase the renderer can read, carrying the prompt under test and the data
 * keys the package's own build phase declares (`harness/chain.ts`). Declared
 * from the producers' own lists rather than spelled here: a phase configured
 * unlike any tick's would drive the real reader over arguments no tick hands
 * it, and the section a build entry cites is routinely the prose documenting
 * the engine's span grammar.
 */
function buildPhase(promptFile: string): Phase {
  return {
    name: "build",
    description: "build under test",
    promptPath: promptFile,
    concurrency: "fanout",
    writablePaths: ["harness/**"],
    gates: [],
    promptDataKeys: [...SHARED_PROMPT_DATA_KEYS, ...BUILD_PROMPT_DATA_KEYS],
    handoff: () => [],
  };
}

it("a prompt span refuses an artifact whose ancestor is present and is not a directory", async () => {
  // A tick of its own, so the obstruction below is this case's alone: a
  // dispatcher-provisioned worktree with the cite's page under it.
  const root = join(repoRoot, "obstructed");
  const at = join(root, ".flume", "worktrees", "HARNESS-BUILD-PROMPT-ARGS");
  await mkdir(join(at, "spec"), { recursive: true });
  await writeFile(join(at, "spec", "harness.md"), SPEC);
  const assigned = entry();
  const ctx: BuildTickContext = {
    cwd: at,
    flumeDir: join(root, ".flume"),
    stateRootRel: computeStateRootRel(root, join(root, ".flume")),
    assignedEntry: assigned,
  };
  const rel = continuingNotePath(".flume", assigned.tag);

  // Non-vacuity, in both directions: this reader really reads that path on
  // this tree — a note planted there reaches the rendered block — and its
  // absence really is the silent arm, rendering nothing at all. Those are
  // the two answers an obstruction must not be folded into.
  await mkdir(dirname(join(at, rel)), { recursive: true });
  await writeFile(join(at, rel), "# what the last tick landed\n");
  expect(buildPromptArgs({ declaration: declare(), ctx }).CONTINUING_NOTE).toContain(
    "what the last tick landed",
  );
  await rm(join(at, rel));
  expect(buildPromptArgs({ declaration: declare(), ctx }).CONTINUING_NOTE).toBe("");

  // A plain file where the notes' own ancestor should stand. Every artifact
  // this reader reaches for sits beneath it, so an errno-keyed silent arm
  // hands the next tick on this entry an empty block — a continuation the
  // prior tick did leave, described nowhere (`.claude/rules/engineering.md`,
  // *Loud or nothing*).
  const obstructed = join(at, ".flume", "plan");
  await rm(obstructed, { recursive: true });
  await writeFile(obstructed, "not the notes' parent\n");

  // Named down to the rung an operator has to go fix. Asserted as a
  // substring rather than as the whole message: posix reaches the same
  // refusal through `ENOTDIR` on the read, and this case is the proof that
  // holds on the host where that lookup answers `ENOENT` instead
  // (`.claude/rules/platform-facts.md`, *win32 reports a path through a
  // non-directory as not found*).
  expect(() => buildPromptArgs({ declaration: declare(), ctx })).toThrow(obstructed);
});
