// `spawn` is mocked with the real implementation as its default (via
// `importOriginal`) so most tests exercise a real `sh` child process end to
// end — only the transport-shape assertion below swaps in a fake child to
// inspect the call itself.
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { shellGate, writablePathsGate } from "../src/builtinGates.ts";
import type { GateContext } from "../src/Gate.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import { entryWriteScope } from "../src/paths.ts";
import { NO_COMMIT_MODES, PRIOR_ATTEMPT_MODES } from "../src/index.ts";
import type { NoCommitMode } from "../src/index.ts";
import {
  renderPrompt,
  InlineExecRenderError,
  MissingPlaceholderRenderError,
  RenderRefusal,
} from "../src/Prompt.ts";
import type {
  GateRevertAttempt,
  CleanExitAttempt,
  PlatformPreemptAttempt,
  RenderRefusedAttempt,
  TipMovedAttempt,
  NotShippedAttempt,
  PriorAttempt,
  PriorAttemptEnvelope,
} from "../src/Prompt.ts";
import type { Phase } from "../src/Phase.ts";
import { DEFAULT_KILL_GRACE_MS } from "../src/processTree.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import {
  priorAttemptBlock,
  priorAttemptBlockIfAny,
} from "./helpers/priorAttemptBlock.ts";
import { bulletOf, fencedBlocks, sectionOf } from "./helpers/docSections.ts";
import {
  harnessLeads,
  listingUnder,
  taskBody,
} from "./helpers/renderedPrompt.ts";
import { processAlive, SPAWN_BUDGET_MS } from "./helpers/subprocess.ts";
import { fileWithContent, waitFor } from "./helpers/waitFor.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

const spawnMock = vi.mocked(spawn);

let dir: string;

beforeEach(async () => {
  dir = await mkTempDir("flume-prompt-");
  spawnMock.mockClear();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function phase(overrides: Partial<Phase> = {}): Phase {
  return {
    name: "plan",
    description: "test phase",
    promptPath: "prompt.md",
    concurrency: "singleton",
    writablePaths: ["**"],
    gates: [],
    handoff: () => [],
    ...overrides,
  };
}

function entry(overrides: Partial<PendingEntry> = {}): PendingEntry {
  return {
    tag: "TEST-TAG",
    summary: "test entry",
    per: { path: "spec/pending.md", section: "5. Tests" },
    gate: { kind: "open" },
    dependsOnForks: [],
    kind: "work",
    files: { new: [], edit: [], retire: [] },
    tests: [],
    acceptance: "green",
    ...overrides,
  };
}

async function render(promptBody: string): Promise<string> {
  const promptFile = join(dir, "prompt.md");
  await writeFile(promptFile, promptBody, "utf8");
  return renderPrompt({
    phase: phase(),
    flumeDir: "/state-root",
    template: await readFile(promptFile, "utf8"),
    cwd: dir,
    args: {},
  });
}

describe("renderPrompt — reserved {{FLUME_DIR}} arg", () => {
  it("auto-injects FLUME_DIR so a prompt resolves it with no chain-declared arg", async () => {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "read {{FLUME_DIR}}/plan/pending.json\n", "utf8");

    const out = await renderPrompt({
      phase: phase(),
      flumeDir: "/abs/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: {}, // chain supplies nothing
    });

    // The body as a total: the substituted path is there and no unresolved
    // copy of the placeholder is anywhere else in it, which a `toContain` of
    // the resolved line alone would not see.
    expect(taskBody(out)).toBe("read /abs/state-root/plan/pending.json\n");
  }, SPAWN_BUDGET_MS);

  it("FLUME_DIR is reserved — a chain-supplied arg cannot shadow the resolved root", async () => {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "root={{FLUME_DIR}}\n", "utf8");

    const out = await renderPrompt({
      phase: phase(),
      flumeDir: "/resolved",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: { FLUME_DIR: "/chain-supplied-WRONG" },
    });

    // The body as a total: the chain's value reaches no part of it, not just
    // not the line the reserved key resolved.
    expect(taskBody(out)).toBe("root=/resolved\n");
  }, SPAWN_BUDGET_MS);
});

describe("renderPrompt — <harness> states the effective fence", () => {
  // The renderer's own lead lines. A case names the fence it expects by its
  // lead and asserts the block's leads as a total, so a reworded lead reds
  // rather than passing the negative it no longer matches.
  const UNSCOPED_LEAD =
    "Writable paths (anything else you modify will revert the commit):";
  const FENCE_LEAD =
    "Effective fence (your commit may touch exactly these; anything else reverts the commit whole):";
  const CEILING_LEAD =
    "Outer ceiling (also enforced, independently of the fence above — a path must clear both):";
  const GATES_LEAD = "Gates (run automatically after your commit):";

  async function render(
    p: Phase,
    assignedEntry?: PendingEntry,
  ): Promise<string> {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "task body\n", "utf8");
    return renderPrompt({
      phase: p,
      flumeDir: "/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: {},
      ...(assignedEntry ? { assignedEntry } : {}),
    });
  }

  it("unscoped tick (no assignedEntry): byte-identical to the collapsed rendering that predates the effective fence", async () => {
    const p = phase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "tests/**"],
      gates: [
        { name: "tsc", when: "afterCommit", run: async () => ({ ok: true, message: "" }) },
      ],
    });

    const out = await render(p);

    expect(out).toBe(
      [
        `<harness>`,
        `Phase: build`,
        `Concurrency: fanout`,
        `Writable paths (anything else you modify will revert the commit):`,
        `  - src/**`,
        `  - tests/**`,
        `Gates (run automatically after your commit):`,
        `  - tsc (afterCommit)`,
        `</harness>`,
      ].join("\n") +
        "\n" +
        "task body\n",
    );
    // The byte-exact total above is the whole claim — the scoped pair's
    // absence is part of it, so no negative is stated beside it.
  }, SPAWN_BUDGET_MS);

  it("a phase that declines scopeWritesToEntry renders the same bytes with an assignedEntry as without one", async () => {
    const p = phase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "tests/**"],
      entryChannelPaths: [".flume/plan/open-questions.md"],
      gates: [],
    });
    const e = entry({
      files: {
        new: [{ path: "src/New.ts", description: "new" }],
        edit: [],
        retire: [],
      },
    });

    const withEntry = await render(p, e);
    const withoutEntry = await render(p);

    // The claim, byte for byte: the entry reaches the render through
    // `entryWriteScope` alone, and that returns nothing without the opt-in,
    // so the two renders are one string.
    expect(entryWriteScope(p, e, [])).toBeUndefined();
    expect(withEntry).toBe(withoutEntry);

    // Non-vacuity, both halves. The block the two agree on is the unscoped
    // one, populated — its leads as a total, so the scoped pair's absence is
    // this same assertion rather than a negative over everything else the
    // render quotes.
    expect(harnessLeads(withEntry)).toEqual([UNSCOPED_LEAD, GATES_LEAD]);
    expect(listingUnder(withEntry, UNSCOPED_LEAD)).toEqual([
      "src/**",
      "tests/**",
    ]);
    // And this entry is one that moves bytes once the phase opts in, so the
    // identity above is the declined opt-in's doing rather than an inert
    // entry's.
    const optedIn = { ...p, scopeWritesToEntry: true };
    expect(entryWriteScope(optedIn, e, [])?.length).toBeGreaterThan(0);
    expect(harnessLeads(await render(optedIn, e))).toEqual([
      FENCE_LEAD,
      CEILING_LEAD,
      GATES_LEAD,
    ]);
  }, SPAWN_BUDGET_MS);

  it("scoped tick with scopeWritesToEntry: true: names entry.files ∪ entryChannelPaths as the effective fence and writablePaths as the outer ceiling", async () => {
    const p = phase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "tests/**"],
      entryChannelPaths: [".flume/plan/open-questions.md"],
      scopeWritesToEntry: true,
      gates: [],
    });
    const e = entry({
      files: {
        new: [{ path: "src/New.ts", description: "new" }],
        edit: [{ path: "src/Existing.ts", description: "edit" }],
        retire: ["src/Old.ts"],
      },
    });

    const out = await render(p, e);

    // The leads as a total, in render order — the fence before the ceiling,
    // and no unscoped label beside them.
    expect(harnessLeads(out)).toEqual([FENCE_LEAD, CEILING_LEAD, GATES_LEAD]);
    // Each listing as a total: entry.files in declaration order then the
    // channel path for the fence, phase.writablePaths for the ceiling.
    expect(listingUnder(out, FENCE_LEAD)).toEqual([
      "src/New.ts",
      "src/Existing.ts",
      "src/Old.ts",
      ".flume/plan/open-questions.md",
    ]);
    expect(listingUnder(out, CEILING_LEAD)).toEqual(["src/**", "tests/**"]);
  }, SPAWN_BUDGET_MS);

  it("scoped tick with no entryChannelPaths: fence is exactly entry.files, no stray empty line", async () => {
    const p = phase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      scopeWritesToEntry: true,
      gates: [],
    });
    const e = entry({
      files: {
        new: [],
        edit: [{ path: "src/only.ts", description: "edit" }],
        retire: [],
      },
    });

    const out = await render(p, e);

    const fenceIdx = out.indexOf("Effective fence");
    const ceilingIdx = out.indexOf("Outer ceiling");
    expect(fenceIdx).toBeGreaterThan(-1);
    expect(ceilingIdx).toBeGreaterThan(fenceIdx);

    // Fence is exactly entry.files — one bullet, no stray empty line, and
    // nothing from the ceiling glob leaking in.
    const fenceSection = out.slice(fenceIdx, ceilingIdx);
    expect(fenceSection).toBe(
      "Effective fence (your commit may touch exactly these; anything else reverts the commit whole):\n" +
        "  - src/only.ts\n",
    );
  }, SPAWN_BUDGET_MS);
});

describe("renderPrompt <harness> gate list names every declared gate regardless of concurrency", () => {
  async function render(p: Phase): Promise<string> {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "task body\n", "utf8");
    return renderPrompt({
      phase: p,
      flumeDir: "/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: {},
    });
  }

  it("a singleton phase declaring an afterMerge gate renders a harness block that names it (spec/worktrees.md 'Singleton runs in a worktree')", async () => {
    const p = phase({
      name: "plan",
      concurrency: "singleton",
      gates: [
        { name: "tsc", when: "afterCommit", run: async () => ({ ok: true, message: "" }) },
        { name: "vitest", when: "afterMerge", run: async () => ({ ok: true, message: "" }) },
      ],
    });

    const out = await render(p);

    expect(out).toContain("  - tsc (afterCommit)");
    expect(out).toContain("  - vitest (afterMerge)");
  }, SPAWN_BUDGET_MS);

  it("a fanout phase's harness block still names its afterMerge gates unchanged", async () => {
    const p = phase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**"],
      gates: [
        { name: "tsc", when: "afterCommit", run: async () => ({ ok: true, message: "" }) },
        { name: "vitest", when: "afterMerge", run: async () => ({ ok: true, message: "" }) },
      ],
    });

    const out = await render(p);

    expect(out).toContain("  - tsc (afterCommit)");
    expect(out).toContain("  - vitest (afterMerge)");
  }, SPAWN_BUDGET_MS);
});

describe("renderPrompt <harness> gate list renders a declared command (spec/chain.md 'The builtin gates', spec/prompt.md 'The harness block')", () => {
  async function render(p: Phase): Promise<string> {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "task body\n", "utf8");
    return renderPrompt({
      phase: p,
      flumeDir: "/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: {},
    });
  }

  it("a gate with no declared command renders as 'name (when)' alone", async () => {
    const p = phase({
      gates: [
        { name: "hand-rolled", when: "afterCommit", run: async () => ({ ok: true, message: "" }) },
      ],
    });

    const out = await render(p);

    expect(out).toContain("  - hand-rolled (afterCommit)\n");
  }, SPAWN_BUDGET_MS);

  it("a gate with a declared command renders 'name (when): <command>', sourced from shellGate's own declaration", async () => {
    const gate = shellGate({
      name: "tsc",
      when: "afterCommit",
      cmd: "pnpm",
      args: ["tsc", "--noEmit"],
    });
    const p = phase({ gates: [gate] });

    const out = await render(p);

    expect(out).toContain(`  - tsc (afterCommit): ${gate.command}`);
    expect(out).toContain("  - tsc (afterCommit): pnpm tsc --noEmit");
  }, SPAWN_BUDGET_MS);
});

// Agreement case (ENTRY-WRITE-SCOPE-ONE-DERIVATION, per
// .claude/rules/engineering.md "The fix lands at the mechanism"): the rendered
// effective-fence bullets and writablePathsGate's actual accepted scope must
// agree because both sides take the scope from the one `entryWriteScope`
// derivation — not because a comment says so. The gate's half is built by the
// same call the dispatcher makes, so a one-sided edit to either production site
// lands here; the earlier version hand-built `{ entryPaths, channelPaths }` and
// would have shipped such an edit green. This drives the real renderer's output
// through the real gate rather than comparing two hand-authored path lists, per
// "A seam gate reads what the real writer wrote".
describe("renderPrompt effective fence agrees with writablePathsGate's accepted scope", () => {
  function gateCtx(overrides: Partial<GateContext> = {}): GateContext {
    return {
      cwd: dir,
      checkoutRoot: dir,
      flumeDir: "/state-root",
      // Relocated state root: the offset a dispatcher would hand this
      // fixture is genuinely absent, stated rather than omitted.
      stateRootRel: undefined,
      pendingDir: "/state-root/plan/pending",
      configDir: join(dir, ".flume"),
      repoRoot: dir,
      phaseName: "build",
      commitSha: "deadbeef",
      baseSha: "cafebabe",
      touchedPaths: [],
      log: () => {},
      ...overrides,
    };
  }

  it("the rendered effective fence names exactly the paths the write guard accepts for the same phase and entry", async () => {
    const p = phase({
      name: "build",
      concurrency: "fanout",
      writablePaths: ["src/**", "tests/**", "notes/**"],
      entryChannelPaths: ["notes/open-questions.md"],
      scopeWritesToEntry: true,
      gates: [],
    });
    const e = entry({
      files: {
        new: [{ path: "src/New.ts", description: "new" }],
        edit: [],
        retire: [],
      },
    });
    // The entry carries a step, so the fence this case drives through the
    // guard is the whole session's footprint and not the entry's own share
    // of it (`spec/pending.md`, *The queue is a forest*).
    const step: PendingEntry = {
      ...entry({
        tag: "ENTRY-TAG.1",
        files: {
          new: [],
          edit: [{ path: "tests/New.test.ts", description: "the step's" }],
          retire: [],
        },
      }),
      kind: "step",
      parent: e.tag,
    };

    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "task body\n", "utf8");
    const out = await renderPrompt({
      phase: p,
      flumeDir: "/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: {},
      assignedEntry: e,
      assignedSteps: [step],
    });

    // Parse the fence back out of the real renderer's output.
    const fenceStart = out.indexOf("Effective fence");
    const ceilingStart = out.indexOf("Outer ceiling");
    const fenceSection = out.slice(fenceStart, ceilingStart);
    const renderedFence = [...fenceSection.matchAll(/^ {2}- (.+)$/gm)].map(
      (m) => m[1]!,
    );
    expect(renderedFence).toEqual([
      "src/New.ts",
      "tests/New.test.ts",
      "notes/open-questions.md",
    ]);
    // Exactly, not merely compatibly: the bullets are the shared derivation's
    // output verbatim, in order.
    expect(renderedFence).toEqual(entryWriteScope(p, e, [step]));

    // The gate's half comes from the same derivation the dispatcher calls —
    // never rebuilt here (`.claude/rules/engineering.md`, "A seam gate reads
    // what the real writer wrote").
    const gate = writablePathsGate(
      p.writablePaths,
      entryWriteScope(p, e, [step]),
    );

    for (const path of renderedFence) {
      const result = await gate.run(gateCtx({ touchedPaths: [path] }));
      expect(result.ok).toBe(true);
    }

    const rejected = await gate.run(
      gateCtx({ touchedPaths: ["tests/unlisted.test.ts"] }),
    );
    expect(rejected.ok).toBe(false);
    expect(rejected.details).toContain("tests/unlisted.test.ts");
  }, SPAWN_BUDGET_MS);
});

/**
 * A minimal fake `ChildProcess`: an `EventEmitter` with `stdout`/`stderr`
 * sub-emitters and a `stdin.end` that captures what was written, then
 * completes the process on a microtask (mirrors the real async spawn/close
 * ordering closely enough for `runInlineExec` to resolve).
 */
function fakeChild(stdout: string): {
  child: ReturnType<typeof spawn>;
  getWritten: () => string;
} {
  const child = new EventEmitter() as unknown as ReturnType<typeof spawn>;
  Object.assign(child, {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  });
  let written = "";
  Object.assign(child, {
    stdin: {
      end: (data: string) => {
        written += data;
        queueMicrotask(() => {
          (child.stdout as unknown as EventEmitter).emit(
            "data",
            Buffer.from(stdout),
          );
          child.emit("close", 0);
        });
      },
    },
  });
  return { child, getWritten: () => written };
}

describe("renderPrompt — an unresolved {{KEY}} refuses the render", () => {
  it("names every missing key, sorted, in one refusal", async () => {
    await expect(render("a={{BETA}} b={{ALPHA}} c={{BETA}}\n")).rejects.toThrow(
      "prompt references missing args: ALPHA, BETA",
    );
  }, SPAWN_BUDGET_MS);

  it("refuses rather than returning a prompt whose resolvable keys were substituted", async () => {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "here={{HERE}} gone={{GONE}}\n", "utf8");

    await expect(
      renderPrompt({
        phase: phase(),
        flumeDir: "/state-root",
        template: await readFile(promptFile, "utf8"),
        cwd: dir,
        args: { HERE: "resolved-value" },
      }),
    ).rejects.toThrow("prompt references missing args: GONE");
  }, SPAWN_BUDGET_MS);

  it("the refusal is the render's own class, naming every missing key and the wall it signs", async () => {
    let caught: unknown;
    await render("a={{BETA}} b={{ALPHA}} c={{BETA}}\n").catch((err: unknown) => {
      caught = err;
    });

    // The type first: the tick classifies `render-refused` on `RenderRefusal`
    // (`src/tickAttempt.ts`), so a plain `Error` here would leave `runAttempt`
    // whole and tear the wave down instead of ending one slot.
    expect(caught).toBeInstanceOf(MissingPlaceholderRenderError);
    expect(caught).toBeInstanceOf(RenderRefusal);
    expect(caught).not.toBeInstanceOf(InlineExecRenderError);

    const err = caught as MissingPlaceholderRenderError;
    // Every key, deduped and sorted — not the first one found.
    expect(err.missing).toEqual(["ALPHA", "BETA"]);
    // The wall the repeated-failure backstop keys on: the keys, never the
    // prompt text around them.
    expect(err.signature).toBe("missing args: ALPHA, BETA");
    expect(err.name).toBe("MissingPlaceholderRenderError");
  }, SPAWN_BUDGET_MS);
});

describe("renderPrompt — inline-exec reaches sh through stdin", () => {
  it("spawns sh with no command argv and writes the command text to stdin — the pre-fix tree always passed ['-c', cmd] and never wrote stdin, on every platform", async () => {
    const { child, getWritten } = fakeChild("mock-output");
    spawnMock.mockImplementationOnce(() => child);

    const out = await render("value=!`echo hi`\n");

    expect(out).toContain("value=mock-output");
    expect(spawnMock).toHaveBeenCalledOnce();
    const [cmd, args] = spawnMock.mock.calls[0]!;
    expect(cmd).toBe("sh");
    expect(args).toEqual([]);
    expect(getWritten()).toBe("echo hi");
  }, SPAWN_BUDGET_MS);

  it("the U+2014 repro: a real sh child renders the command's actual output through stdin, non-ASCII intact", async () => {
    const out = await render(
      'value=!`echo "(no prior plan: commit — bootstrap tick)"`\n',
    );

    expect(out).toContain("value=(no prior plan: commit — bootstrap tick)");
  }, SPAWN_BUDGET_MS);

  it("the ASCII-hyphen twin of the U+2014 repro renders identically", async () => {
    const out = await render(
      'value=!`echo "(no prior plan: commit - bootstrap tick)"`\n',
    );

    expect(out).toContain("value=(no prior plan: commit - bootstrap tick)");
  }, SPAWN_BUDGET_MS);
});
describe("renderPrompt — a span's substituted value is shell text (spec/prompt.md 'The render pipeline')", () => {
  it("a placeholder substituted into a span's command reaches sh as text the engine neither quotes nor escapes", async () => {
    const promptFile = join(dir, "prompt.md");
    await writeFile(
      promptFile,
      "bare=!`printf '[%s]' {{VALUE}}`\nauthor=!`printf '[%s]' \"{{VALUE}}\"`\n",
      "utf8",
    );

    const out = await renderPrompt({
      phase: phase(),
      flumeDir: "/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      // A space and a backslash: the two bytes `sh` acts on when a word is
      // unquoted, which is what a state root path routinely carries.
      args: { VALUE: "a\\b c" },
    });

    // Unquoted, the value is two words with its backslash eaten — `printf`
    // reused its format once per word. The engine substituted text and did
    // nothing else to it.
    expect(out).toContain("bare=[ab][c]");
    // Quoted by the prompt's author, the same value arrives as one argument,
    // byte for byte: the quoting is the author's job because the engine
    // cannot know a placeholder was meant as one shell word.
    expect(out).toContain("author=[a\\b c]");
  }, SPAWN_BUDGET_MS);
});

describe("renderPrompt — an unresolved inline-exec span aborts the render", () => {
  it("a non-zero exit throws InlineExecRenderError naming the command text and stderr — no <exec-failed> marker, no agent-bound output", async () => {
    let caught: unknown;
    try {
      await render('value=!`echo oops-stderr 1>&2; exit 3`\n');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(InlineExecRenderError);
    const err = caught as InlineExecRenderError;
    expect(err.failures).toHaveLength(1);
    expect(err.failures[0]!.cmd).toBe("echo oops-stderr 1>&2; exit 3");
    expect(err.failures[0]!.stderr).toContain("oops-stderr");
    expect(err.message).toContain("echo oops-stderr 1>&2; exit 3");
    expect(err.message).toContain("oops-stderr");
    expect(err.message).not.toContain("exec-failed");
  }, SPAWN_BUDGET_MS);

  it("names every failing span when more than one fails in the same prompt", async () => {
    let caught: unknown;
    try {
      await render("a=!`exit 1`\nb=!`exit 2`\n");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(InlineExecRenderError);
    const failures = (caught as InlineExecRenderError).failures;
    expect(failures.map((f) => f.cmd).sort()).toEqual(["exit 1", "exit 2"]);
  }, SPAWN_BUDGET_MS);

  it("a spawn failure (sh not found) also aborts the render rather than substituting a marker", async () => {
    spawnMock.mockImplementationOnce(() => {
      const child = new EventEmitter() as unknown as ReturnType<typeof spawn>;
      Object.assign(child, {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        stdin: { end: () => {} },
        kill: vi.fn(),
      });
      queueMicrotask(() => child.emit("error", new Error("spawn sh ENOENT")));
      return child;
    });

    await expect(render("value=!`echo hi`\n")).rejects.toThrow(
      InlineExecRenderError,
    );
  }, SPAWN_BUDGET_MS);

  it("an empty-but-zero-exit command still renders — exit status decides, never output length", async () => {
    const out = await render("value=[!`printf ''`]\n");

    expect(out).toContain("value=[]\n");
  }, SPAWN_BUDGET_MS);

  it("stdout past the output cap rejects rather than resolving with truncated output", async () => {
    let caught: unknown;
    try {
      await render("value=!`head -c 5000000 /dev/zero`\n");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(InlineExecRenderError);
    const err = caught as InlineExecRenderError;
    expect(err.failures).toHaveLength(1);
    expect(err.failures[0]!.cmd).toBe("head -c 5000000 /dev/zero");
    expect(err.failures[0]!.stderr).toContain("exceeded");
    expect(err.message).toContain("exceeded");
  }, SPAWN_BUDGET_MS);

  it("an inline-exec span aborted at the output cap rejects only after its killed child has exited", async () => {
    // A real `sh` (the mock's default implementation), so there is a live
    // child for the cap to kill and a handle on it to read afterwards.
    await expect(
      render("value=!`head -c 5000000 /dev/zero`\n"),
    ).rejects.toThrow(InlineExecRenderError);

    expect(spawnMock.mock.results).toHaveLength(1);
    const child = spawnMock.mock.results[0]!.value as ReturnType<typeof spawn>;
    // `child.killed` is not the instrument: node sets that flag for
    // `ChildProcess.kill` alone, and the cap signals the span's process group
    // instead, because `kill`'s reach stops at the `sh` that forked the writer
    // (`src/processTree.ts`). How the child ended is what proves the signal
    // landed on it — and not *which* signal, which each host spells its own
    // way (a SIGTERM here, a TerminateProcess exit status on win32): a `sh`
    // whose writer had been left to finish would have exited 0.
    expect(child.exitCode).not.toBe(0);
    // Both null means Node has not seen the child end: it was signalled and
    // the render returned anyway, leaving a live process holding `dir` open —
    // the win32 `EBUSY: rmdir` this case's own afterEach hit. One of them set
    // means the child was reaped before the rejection surfaced. The exit
    // event is a macrotask, so awaiting the rejection alone cannot have
    // delivered it.
    expect([child.exitCode, child.signalCode]).not.toEqual([null, null]);
  }, SPAWN_BUDGET_MS);

  /**
   * The writer the two cases below overrun the cap with: endless, and a
   * process `sh` forks rather than becomes — the trailing `true` keeps `sh`
   * from exec'ing into the last command, so the process holding the stdout
   * pipe is not the process a signal addressed to `sh` reaches. The bounded
   * writers above exit on their own and let `close` arrive whatever the kill
   * reached, which is why neither of them saw this.
   *
   * `cd /` first so the writer a host with no process group to signal leaves
   * behind (win32, `src/processTree.ts`) is not holding the fixture directory
   * open when this file's `afterEach` removes it.
   */
  const endlessWriter = (body = "cat /dev/zero"): string =>
    `value=!\`cd / ; ${body} ; true\`\n`;

  it("a cap-overrun inline-exec span refuses rather than leaving the render unsettled", async () => {
    let caught: unknown;
    try {
      await render(endlessWriter());
    } catch (err) {
      caught = err;
    }

    // The pre-fix tree settled this span on `close`, which needs every writer
    // on the pipe to let go of it: the forked writer never did, so the render
    // neither resolved nor rejected and the tick hung on a refusal it had
    // already decided (`.claude/rules/engineering.md`, *Loud or nothing*).
    expect(caught).toBeInstanceOf(InlineExecRenderError);
    const err = caught as InlineExecRenderError;
    expect(err.failures).toHaveLength(1);
    expect(err.failures[0]!.cmd).toBe("cd / ; cat /dev/zero ; true");
    expect(err.failures[0]!.stderr).toContain("exceeded");
  }, SPAWN_BUDGET_MS);

  /**
   * The other order: `sh` backgrounds its writer and returns, so it is reaped
   * before a byte of the flood reaches node, and the crossing is decided with
   * no `exit` left to settle on. The `sleep` is what fixes the order rather
   * than racing it — node delivers the child's `exit` within a tick of the
   * SIGCHLD, so a writer that waits a whole second cannot cross the cap
   * first; `exitCode` below is what proves the order the case claims.
   *
   * Its own budget, well under the file's: the defect is a render that
   * settles neither way, so a regression pays whatever timeout it is handed
   * and `SPAWN_BUDGET_MS` would hand it two minutes.
   */
  const CAP_PAST_EXIT = "cd / ; { sleep 1 ; head -c 5000000 /dev/zero ; } &";
  const CAP_PAST_EXIT_BUDGET_MS = 20_000;

  it("a cap overrun decided after `sh` has exited refuses rather than leaving the render unsettled", async () => {
    let caught: unknown;
    try {
      await render(`value=!\`${CAP_PAST_EXIT}\`\n`);
    } catch (err) {
      caught = err;
    }

    // The pre-fix tree decided this refusal and settled nothing: `abortAtCap`
    // set `decided`, the teardown signalled a reaped child's group and so
    // reached nothing, `exit` had already fired, and `close` returns early on
    // `decided` — the render neither resolved nor rejected and the tick hung
    // on a refusal it had already made (`.claude/rules/engineering.md`,
    // *Loud or nothing*).
    expect(caught).toBeInstanceOf(InlineExecRenderError);
    const err = caught as InlineExecRenderError;
    expect(err.failures).toHaveLength(1);
    expect(err.failures[0]!.cmd).toBe(CAP_PAST_EXIT);
    expect(err.failures[0]!.stderr).toContain("exceeded");

    // Non-vacuity, and the order itself: a clean 0 is `sh` returning of its
    // own accord. Had the crossing beaten the exit, the teardown would have
    // signalled a live leader and this child would read a SIGTERM instead —
    // which is the case above, not this one.
    expect(spawnMock.mock.results).toHaveLength(1);
    const child = spawnMock.mock.results[0]!.value as ReturnType<typeof spawn>;
    expect(child.exitCode).toBe(0);
  }, CAP_PAST_EXIT_BUDGET_MS);

  /**
   * The grace this case declares, far enough under the engine's own that a
   * teardown taking the default cannot land inside the ceiling below, and far
   * enough above zero that a host under lane contention still delivers the
   * SIGKILL after the SIGTERM rather than racing it.
   */
  const DECLARED_GRACE_MS = 250;
  /**
   * Its own budget, well under the file's: a teardown that waited out the
   * engine's default instead of this chain's is what the case is about, so a
   * regression must not be free to spend two minutes before the ceiling
   * reads it.
   */
  const DECLARED_GRACE_BUDGET_MS = 30_000;

  // Skipped on win32 out loud rather than silently: SIGTERM maps to
  // TerminateProcess there, which runs no handler, so a tree cannot ignore
  // the first signal and there is no escalation left to observe
  // (`src/processTree.ts`) — the same reason the escalation case in
  // tests/processTree.test.ts declares posix.
  it.skipIf(process.platform === "win32")(
    "an inline-exec cap overrun escalates on the grace the chain declared rather than the engine's default",
    async () => {
      const promptFile = join(dir, "prompt.md");
      // A span whose whole tree ignores SIGTERM, so the escalation is the
      // only thing that can end it: `trap ''` sets the *ignored*
      // disposition, and an ignored disposition survives exec, so the `cat`
      // flooding the pipe inherits it from the `sh` that forked it. Without
      // that, `sh` and its writer both go on the first signal and the grace
      // is never paid at all.
      await writeFile(
        promptFile,
        endlessWriter("trap '' TERM ; cat /dev/zero"),
        "utf8",
      );

      const started = Date.now();
      await expect(
        renderPrompt({
          phase: phase(),
          flumeDir: "/state-root",
          template: await readFile(promptFile, "utf8"),
          cwd: dir,
          args: {},
          killGraceMs: DECLARED_GRACE_MS,
        }),
      ).rejects.toThrow(InlineExecRenderError);
      const elapsed = Date.now() - started;

      // Non-vacuity, and the arming itself: the tree swallowed the SIGTERM,
      // so a SIGKILL signal code is the escalation having fired and nothing
      // else. A SIGTERM here would be a span that went on the first signal,
      // which pays no grace and so measures none.
      expect(spawnMock.mock.results).toHaveLength(1);
      const child = spawnMock.mock.results[0]!.value as ReturnType<
        typeof spawn
      >;
      expect(child.signalCode).toBe("SIGKILL");

      // The number the teardown actually waited: the pre-fix tree called
      // `terminateProcessTree` bare, so this span sat out the engine's
      // default whatever the chain declared. Half the default is still
      // orders of magnitude above what spawning one `sh`, flooding 4 MiB
      // through a pipe and delivering two signals costs on a loaded host, so
      // nothing but a teardown that took the default can cross it.
      expect(DECLARED_GRACE_MS).toBeLessThan(DEFAULT_KILL_GRACE_MS / 2);
      expect(elapsed).toBeLessThan(DEFAULT_KILL_GRACE_MS / 2);
    },
    DECLARED_GRACE_BUDGET_MS,
  );

  // Skipped on win32 out loud rather than silently: there is no process group
  // to spawn into and SIGTERM maps to TerminateProcess, so the writer `sh`
  // forked is unreachable by design there (`src/processTree.ts`), and this is
  // the posix half of the same refusal.
  it.skipIf(process.platform === "win32")(
    "the cap takes the span's whole tree down, not the `sh` the signal names",
    async () => {
      const pidFile = join(dir, "writer.pid");

      await expect(
        render(
          endlessWriter(`sh -c 'echo $$ > ${pidFile}; exec cat /dev/zero'`),
        ),
      ).rejects.toThrow(InlineExecRenderError);

      // Vacuity: the writer named itself before it started flooding, so the
      // pid below is a process that really held the pipe rather than a file
      // the span never wrote.
      const writerPid = Number(
        (
          await waitFor(
            `the span's forked writer to name itself at ${pidFile}`,
            () => fileWithContent(pidFile),
          )
        ).trim(),
      );
      expect(Number.isInteger(writerPid) && writerPid > 0).toBe(true);
      // A signal is a request; the writer's death is what proves the reach,
      // and the writer is reaped by init rather than by this process, so the
      // wait ends on the event. Reaching the ceiling is this case's failure,
      // named by the wait rather than restated as an assertion below
      // (`tests/helpers/waitFor.ts`): on a bare `child.kill()` the writer
      // outlives its `sh` and nothing ever collects it.
      await waitFor(
        `the span's forked writer (pid ${writerPid}) to go down with its group`,
        () => (processAlive(writerPid) ? undefined : true),
      );
    },
    SPAWN_BUDGET_MS,
  );
});

describe("renderPrompt <prior-attempt> — headSha/at/tickId anchor on every variant (spec/loop.md 'Every record is anchored')", () => {
  const HEAD_SHA = "a".repeat(40);
  const AT = "2024-06-01T12:00:00.000Z";
  /**
   * The invocation every fixture below was written by — the third stamp of
   * the anchor, beside the tip and the timestamp. A real one is a uuid the
   * tick minted or the token its supervisor handed it; this one is spelled so
   * the sentence under test names it rather than matching any sha-shaped
   * value in the block.
   */
  const TICK_ID = "6b1d9e44-f0a2-4c88-91de-2a7c3f5b0e61";
  /** The identity every fixture below was written under; the block renders the anchor, not this. */
  const KEYED_AS = "rendered-entry";
  /** The declaration those fixtures were written against — envelope-optional, so only a maximal record carries it. */
  const DECLARED_AS = "entry-declaration-key";
  /** The lead the `not-shipped` record's touched-path listing sits under. */
  const PATHS_LEAD = "Paths it touched:";
  /** The lead the `gate-revert` record's `failingFiles` listing sits under. */
  const BLAMED_LEAD = "Files the gate blamed:";
  /** A clean exit whose ref never moved: one tip for both ends of the span. */
  const UNMOVED_TIP = "d".repeat(40);

  async function renderWithPrior(prior: PriorAttempt): Promise<string> {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "task body\n", "utf8");
    return renderPrompt({
      phase: phase(),
      flumeDir: "/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: {},
      priorAttempt: prior,
    });
  }

  /**
   * The anchor stamps `docs/CHAIN-AUTHORING.md`'s rendered sample carries. The
   * anchor is the block's one line that labels nothing — it states `at` and
   * `headSha` in running prose — so the lead cut below has no label to drop it
   * at, and this record takes the page's own stamps rather than the comparison
   * hand-authoring that sentence a second time.
   */
  const SAMPLE_AT = "2026-03-04T11:22:31.004Z";
  const SAMPLE_HEAD_SHA = "9f2c1ab";
  const SAMPLE_TICK_ID = "4f1c8a62-3d55-4a1e-9b70-2c6e8d4a7f13";

  /**
   * The record the authoring page's rendered sample stands for: a
   * `gate-revert` carrying every field its variant declares, so the leads it
   * renders are the widest set this mode can spend
   * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
   * wrote*). `Required` is the maximality check — an optional field
   * {@link GateRevertAttempt} gains lands here as a compile error rather than
   * as a lead the page silently stops claiming.
   *
   * `blamesSpan` is out by exclusion rather than omission: its arm *replaces*
   * the instruction this record renders, so no one record carries both, and
   * the disowning arm has its own case below.
   */
  const sampleRecord: Required<Omit<GateRevertAttempt, "blamesSpan">> = {
    mode: "gate-revert",
    when: "afterCommit",
    gate: "revert-gate",
    message: "gate said no",
    verdict: "type-error",
    details: "GATE-DETAIL",
    diffStat: "1 file changed",
    failingFiles: ["src/one.ts", "src/two.ts"],
    key: "entry",
    keyedAs: KEYED_AS,
    declaredAs: DECLARED_AS,
    headSha: SAMPLE_HEAD_SHA,
    at: SAMPLE_AT,
    tickId: SAMPLE_TICK_ID,
  };

  /** The same record re-anchored onto the stamps every variant here shares. */
  const gateRevert: GateRevertAttempt = {
    ...sampleRecord,
    headSha: HEAD_SHA,
    at: AT,
    tickId: TICK_ID,
  };
  const cleanExit: CleanExitAttempt = {
    mode: "clean-exit",
    spanBase: UNMOVED_TIP,
    spanHead: UNMOVED_TIP,
    finalMessage:
      "Stopping here: the entry's declared paths sit outside writablePaths.",
    key: "entry",
    keyedAs: KEYED_AS,
    headSha: HEAD_SHA,
    at: AT,
    tickId: TICK_ID,
  };
  const platformPreempt: PlatformPreemptAttempt = {
    mode: "platform-preempt",
    failureClass: "exited with code 137",
    key: "entry",
    keyedAs: KEYED_AS,
    headSha: HEAD_SHA,
    at: AT,
    tickId: TICK_ID,
  };
  const renderRefused: RenderRefusedAttempt = {
    mode: "render-refused",
    failures: "cmd: exit 3\nstderr: boom",
    key: "entry",
    keyedAs: KEYED_AS,
    headSha: HEAD_SHA,
    at: AT,
    tickId: TICK_ID,
  };
  const tipMoved: TipMovedAttempt = {
    mode: "tip-moved",
    expectedTip: "b".repeat(40),
    observedTip: "c".repeat(40),
    key: "entry",
    keyedAs: KEYED_AS,
    headSha: HEAD_SHA,
    at: AT,
    tickId: TICK_ID,
  };

  const notShipped: NotShippedAttempt = {
    mode: "not-shipped",
    mergedSha: "d".repeat(40),
    touchedPaths: ["src/one.ts", "src/two.ts"],
    key: "entry",
    keyedAs: KEYED_AS,
    headSha: HEAD_SHA,
    at: AT,
    tickId: TICK_ID,
  };

  /**
   * The fields every record carries whatever tagged it — the envelope plus the
   * discriminant. Spelled as keys of {@link PriorAttemptEnvelope}, so a field
   * the envelope gains is a compile error here rather than a value the
   * per-mode case below starts demanding of the block.
   */
  const SHARED_FIELDS: ReadonlyArray<keyof PriorAttemptEnvelope | "mode"> = [
    "mode",
    "key",
    "keyedAs",
    "declaredAs",
    "headSha",
    "at",
    "tickId",
  ];

  /** The fields one record carries beyond the envelope every variant shares. */
  function ownFields(prior: PriorAttempt): string[] {
    return Object.keys(prior).filter(
      (field) => !(SHARED_FIELDS as readonly string[]).includes(field),
    );
  }

  /**
   * Every line of every value a fixture carries *beyond* the envelope, paired
   * with the field holding it — read off the record rather than restated
   * beside it, so a field a variant gains is judged by the case already
   * running over that variant. Lines, not whole values: `indentBlock` prefixes
   * each line of a multi-line value, so the line is the unit that survives
   * into the block.
   */
  function ownFieldLines(prior: PriorAttempt): Array<[string, string]> {
    const lines: Array<[string, string]> = [];
    const own = ownFields(prior);
    for (const [field, value] of Object.entries(prior)) {
      if (!own.includes(field)) continue;
      if (value === undefined) continue;
      for (const one of Array.isArray(value) ? value : [value]) {
        for (const line of String(one).split("\n")) {
          if (line.trim().length > 0) lines.push([field, line.trim()]);
        }
      }
    }
    return lines;
  }

  const variants: Array<[string, PriorAttempt]> = [
    ["gate-revert", gateRevert],
    ["clean-exit", cleanExit],
    ["platform-preempt", platformPreempt],
    ["render-refused", renderRefused],
    ["tip-moved", tipMoved],
    ["not-shipped", notShipped],
  ];

  it("every PRIOR_ATTEMPT_MODES member has a <prior-attempt> fixture the block renders", async () => {
    // Agreement between the taxonomy value and this block's coverage: the
    // modes are enumerated from the engine's own roster — the whole set the
    // renderer switches on, not the no-commit subset of it — so a mode added
    // to PRIOR_ATTEMPT_MODES with no fixture fails here rather than reaching
    // a tick's prompt unrendered. The switch's exhaustiveness is tsc's; that
    // a fixture exists to drive it through is this case's alone.
    expect(PRIOR_ATTEMPT_MODES.length).toBeGreaterThan(0);
    // Both directions, so neither side can drift alone: a fixture for a mode
    // the roster no longer names fails here too.
    expect(variants.length).toBe(PRIOR_ATTEMPT_MODES.length);

    for (const mode of PRIOR_ATTEMPT_MODES) {
      const match = variants.find(([, prior]) => prior.mode === mode);
      expect(match, `no <prior-attempt> fixture for mode '${mode}'`).toBeDefined();

      const out = await renderWithPrior(match![1]);
      expect(out).toContain("<prior-attempt>");
    }
  }, SPAWN_BUDGET_MS);

  it.each(variants)(
    "%s: every prior-attempt mode's own fields reach the rendered block, alongside the anchor (headSha + at + tickId)",
    async (_mode, prior) => {
      const out = await renderWithPrior(prior);
      const block = priorAttemptBlock(out);

      // The mode's own half of the claim: every value this variant declares
      // beyond the envelope is inside the block, named by its field when it
      // is not. Vacuity first — a mode with no own fields would pass the loop
      // below over nothing, and five of the six modes had no field assertion
      // anywhere when the anchor was all this case read.
      const own = ownFieldLines(prior);
      expect(
        own.length,
        `the '${prior.mode}' fixture declares no fields of its own`,
      ).toBeGreaterThan(0);
      for (const [field, line] of own) {
        expect(
          block,
          `${prior.mode}.${field} never reached the rendered block`,
        ).toContain(line);
      }

      // The anchor's half — all three stamps, one line: inside the block,
      // before the task body.
      const anchor = `Recorded ${AT}, trunk tip ${HEAD_SHA}, tick ${TICK_ID}.`;
      expect(block).toContain(anchor);
      const blockStart = out.indexOf("<prior-attempt>");
      const anchorIdx = out.indexOf(anchor);
      const blockEnd = out.indexOf("</prior-attempt>");
      const bodyIdx = out.indexOf("task body");
      expect(blockStart).toBeGreaterThanOrEqual(0);
      expect(anchorIdx).toBeGreaterThan(blockStart);
      expect(anchorIdx).toBeLessThan(blockEnd);
      expect(bodyIdx).toBeGreaterThan(blockEnd);
    },
    SPAWN_BUDGET_MS,
  );

  it("a prior-attempt block names the tick that wrote the record it renders", async () => {
    // Vacuity, both arms: the two fixtures differ in the one field this case
    // is about, and the identity is nothing else in the block — not the tip,
    // not the keyed identity — so the sentence below cannot pass on a value
    // the record was already spending.
    expect(cleanExit.tickId).toBe(TICK_ID);
    expect(TICK_ID).not.toBe(HEAD_SHA);
    expect(TICK_ID).not.toBe(KEYED_AS);

    const named = priorAttemptBlock(await renderWithPrior(cleanExit));
    // Beside the tip, on the anchor's one line: a reader comparing the
    // identity to the run it is in reads it off the same sentence as the
    // trunk the slot was cut from (spec/loop.md "Every record is anchored").
    expect(named).toContain(
      `Recorded ${AT}, trunk tip ${HEAD_SHA}, tick ${TICK_ID}.`,
    );

    // The field is envelope-optional, so the arm a record that names no
    // writer takes is this case's too: the anchor ends at the tip rather
    // than offering an invocation nothing holds.
    const { tickId: _dropped, ...unnamed } = cleanExit;
    const anonymous = priorAttemptBlock(await renderWithPrior(unnamed));
    // The anchor line itself, whole — not a search of the block for the word
    // (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
    // rendered artifact*): the instruction prose around it is free to say
    // "tick", and what this arm claims is that the sentence stating the
    // stamps states only the two the record carries.
    const anchorLine = anonymous
      .split("\n")
      .find((line) => line.startsWith("Recorded "));
    expect(anchorLine).toBe(`Recorded ${AT}, trunk tip ${HEAD_SHA}.`);
  }, SPAWN_BUDGET_MS);

  it("the prior-attempt block quotes the prior attempt's final message without naming a refused constraint", async () => {
    // Vacuity: the record under test actually carries a message to quote.
    expect(cleanExit.finalMessage.length).toBeGreaterThan(0);

    const block = priorAttemptBlock(await renderWithPrior(cleanExit));

    // What the engine holds: a clean exit that committed nothing, plus the
    // agent's own closing prose, verbatim under a neutral label.
    expect(block).toContain("exited cleanly and committed");
    expect(block).toContain("Prior attempt's final message");
    expect(block).toContain(cleanExit.finalMessage);

    // What it must not hold: a reading of why the agent stopped. The old
    // rendering labelled the message a "Refused constraint" and told the
    // retry the prior judgment still held — an intent the engine inferred
    // (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
    expect(block).not.toMatch(/refused constraint/i);
    expect(block).not.toMatch(/refused to cross/i);
    expect(block).not.toMatch(/judgment likely still holds/i);
  }, SPAWN_BUDGET_MS);

  it("clean-exit names the span both ways: unmoved for an attempt that never committed, base..head for one whose span's diff was empty", async () => {
    // Vacuity: the two fixtures really do differ on the fact under test —
    // one ref moved, the other did not.
    expect(cleanExit.spanBase).toBe(cleanExit.spanHead);
    const emptySpan: CleanExitAttempt = {
      ...cleanExit,
      spanHead: "e".repeat(40),
    };
    expect(emptySpan.spanBase).not.toBe(emptySpan.spanHead);

    const unmoved = priorAttemptBlock(await renderWithPrior(cleanExit));
    expect(unmoved).toContain(`Span: ${UNMOVED_TIP}, unmoved`);
    expect(unmoved).toContain("committed nothing");
    expect(unmoved).not.toContain(`${UNMOVED_TIP}..`);

    // The empty span's own commits are named as a range, so the retry can
    // read what the prior attempt wrote before redoing it — and the block
    // says plainly that the span never reached the merge stage.
    const empty = priorAttemptBlock(await renderWithPrior(emptySpan));
    expect(empty).toContain(`Span: ${emptySpan.spanBase}..${emptySpan.spanHead}`);
    expect(empty).toContain("diff against its base was empty");
    expect(empty).toContain("never reached the merge stage");
    // Neither arm says *why* the agent stopped — that stays the chain's
    // reading of the quoted message (`.claude/rules/engine-boundary.md`,
    // *Told, not inferred*).
    expect(empty).not.toMatch(/refused/i);
  }, SPAWN_BUDGET_MS);

  it("platform-preempt renders each ending as the host stated it, and says so when the attempt reached none", async () => {
    // Vacuity: the fixture carries no ending of its own, so the absent arm
    // below is the record as the engine writes it for a failed spawn rather
    // than a field a test deleted.
    expect(platformPreempt.ending).toBeUndefined();

    /**
     * The block's own ending line, read alone. Every assertion below is
     * scoped to it rather than to the whole block, which also quotes the
     * failure class — prose that happens to name a code
     * (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
     * rendered artifact*).
     */
    const endingLine = (block: string): string => {
      const line = block
        .split("\n")
        .find((l) => l.startsWith("How the agent process ended:"));
      expect(line, "the block states how the process ended").toBeDefined();
      return line!;
    };

    const exited = endingLine(
      priorAttemptBlock(
        await renderWithPrior({ ...platformPreempt, ending: { exitCode: 137 } }),
      ),
    );
    expect(exited).toContain("the process exited with code 137");

    // The arm the `-1` placeholder used to swallow: a signal kill renders the
    // signal's own name, and no code at all.
    const killed = endingLine(
      priorAttemptBlock(
        await renderWithPrior({
          ...platformPreempt,
          ending: { exitCode: null, signal: "SIGKILL" },
        }),
      ),
    );
    expect(killed).toContain("the process was killed by signal SIGKILL");
    expect(killed).not.toContain("exited with code");

    // And no ending is stated as no ending, never left blank for a retry to
    // read as one (`.claude/rules/engineering.md`, *Loud or nothing*).
    const unstated = endingLine(
      priorAttemptBlock(await renderWithPrior(platformPreempt)),
    );
    expect(unstated).toContain("not reported");
    expect(unstated).toContain("never reached an ending");
  }, SPAWN_BUDGET_MS);

  it("not-shipped renders the landed sha and every touched path, and states the elision when the writer bounded the list", async () => {
    // Vacuity: the record under test actually carries paths to list.
    expect(notShipped.touchedPaths.length).toBeGreaterThan(0);

    const whole = priorAttemptBlock(await renderWithPrior(notShipped));
    expect(whole).toContain(`Landed commit: ${notShipped.mergedSha}`);
    // The listing as a total, so "no elision claimed when the list is whole"
    // is the same assertion as "every touched path" rather than a negative
    // over a render that also quotes the fence and the task body.
    expect(listingUnder(whole, PATHS_LEAD, "  ")).toEqual(
      notShipped.touchedPaths,
    );

    const bounded = priorAttemptBlock(
      await renderWithPrior({ ...notShipped, omittedPaths: 7 }),
    );
    expect(listingUnder(bounded, PATHS_LEAD, "  ")).toEqual([
      ...notShipped.touchedPaths,
      "…and 7 more path(s)",
    ]);
  }, SPAWN_BUDGET_MS);

  it("a not-shipped record's touched path carrying a newline renders as one line in the prior-attempt block", async () => {
    // Git names any byte but NUL and `/` inside a path component, and the
    // engine decodes the footprint from a NUL-delimited listing, so a landed
    // commit really can touch this path.
    const SPLIT_PATH = "src/two\nlines.ts";
    // Vacuity: the fixture carries the byte the listing's one-path-per-line
    // shape cannot spell raw, and exactly one path to spell.
    expect(SPLIT_PATH).toContain("\n");

    const block = priorAttemptBlock(
      await renderWithPrior({ ...notShipped, touchedPaths: [SPLIT_PATH] }),
    );

    // One path, one line — read as the listing's total, so a path rendered as
    // two files the commit never touched is the failure this asserts away.
    const listed = listingUnder(block, PATHS_LEAD, "  ");
    expect(listed).toHaveLength(1);
    // And the line still carries the path the commit touched, recoverably:
    // one line is not bought by dropping what the retry has to read.
    expect(JSON.parse(listed[0]!)).toBe(SPLIT_PATH);
  }, SPAWN_BUDGET_MS);

  it("the gate-revert block renders the gate's verdict and failing files where the record carries them", async () => {
    // Vacuity: the record under test carries both fields, and the verdict is
    // a statement distinct from the one-line `message` beside it — a block
    // quoting the message alone would otherwise read as covering it.
    expect(gateRevert.verdict).toBeDefined();
    expect(gateRevert.verdict).not.toEqual(gateRevert.message);
    expect(gateRevert.failingFiles?.length ?? 0).toBeGreaterThan(0);

    const block = priorAttemptBlock(await renderWithPrior(gateRevert));

    // Two statements the gate made, each under the label of the field
    // holding it (spec/loop.md "Prior-outcome feedback to the retrying
    // tick"). The chain-authored discriminant reaches the agent as well as
    // the hook; it is not a `shouldRun`-only field.
    expect(block).toContain(`Gate message: ${gateRevert.message}`);
    expect(block).toContain(`Gate verdict: ${gateRevert.verdict}`);

    // The blamed paths as a total, so "every file the gate named and no path
    // the engine added" is one assertion rather than a negative over a render
    // that also quotes the fence, the details and the diffstat.
    expect(listingUnder(block, BLAMED_LEAD, "  ")).toEqual(
      gateRevert.failingFiles,
    );

    // A gate that named none says the same thing whether it returned nothing
    // or an empty list, and neither leaves a lead standing over `(none)`.
    for (const named of [undefined, [] as string[]]) {
      const record: GateRevertAttempt = { ...gateRevert };
      // Assigned rather than spread as `undefined`: under
      // `exactOptionalPropertyTypes` the absent case is the key's absence,
      // which is the record `buildGateRevert` actually writes.
      if (named === undefined) delete record.failingFiles;
      else record.failingFiles = named;
      const silent = priorAttemptBlock(await renderWithPrior(record));
      expect(silent).not.toContain(BLAMED_LEAD);
      // Still a gate-revert block, so the negative above is about the lead
      // and not about a render that failed to happen.
      expect(silent).toContain(`Failing gate: ${gateRevert.gate}`);
    }
  }, SPAWN_BUDGET_MS);

  it("a gate-blamed path carrying a newline renders as one line in the prior-attempt block", async () => {
    // A gate blames paths it was handed as git reported them — the shipped
    // `writablePathsGate` puts `ctx.touchedPaths` straight onto
    // `failingFiles` — so a blamed path can carry a newline.
    const SPLIT_PATH = "src/two\nlines.ts";
    // Vacuity: the fixture carries the splitting byte, and one blamed path.
    expect(SPLIT_PATH).toContain("\n");

    const block = priorAttemptBlock(
      await renderWithPrior({ ...gateRevert, failingFiles: [SPLIT_PATH] }),
    );

    // The blamed listing as a total: one file the gate named, one line under
    // the lead. Two lines would tell the retry to look at two files the gate
    // never blamed, and leave the one it did unnamed.
    const listed = listingUnder(block, BLAMED_LEAD, "  ");
    expect(listed).toHaveLength(1);
    expect(JSON.parse(listed[0]!)).toBe(SPLIT_PATH);
  }, SPAWN_BUDGET_MS);

  it("a gate-revert block whose record disowns the blame says so instead of instructing the agent to change approach", async () => {
    const disowned: GateRevertAttempt = { ...gateRevert, blamesSpan: false };
    // Vacuity: the two fixtures differ on exactly the field under test, and
    // the ordinary one really is the arm that instructs.
    expect(gateRevert.blamesSpan).toBeUndefined();
    expect(disowned.blamesSpan).toBe(false);
    const ordinary = priorAttemptBlock(await renderWithPrior(gateRevert));
    expect(ordinary).toContain("change your approach");

    const block = priorAttemptBlock(await renderWithPrior(disowned));

    // The revert stays a stated fact, and the gate's own attribution is what
    // the block reads it through (spec/loop.md "A gate-revert record carries
    // the gate's own attribution, never an inferred one").
    expect(block).toContain("was REVERTED by a gate");
    expect(block).toContain("DISOWNED the blame");
    expect(block).toContain("declared this failure not the");
    // What it must not say: the instruction the ordinary arm carries. The
    // gate withheld the blame, so an engine that still told the retry to
    // change its approach would be inventing one
    // (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
    expect(block).not.toContain("change your approach");
    expect(block).not.toMatch(/do not blindly/i);

    // The gate's own statements still reach the agent on this arm — disowning
    // the blame withholds the instruction, never the failure.
    expect(block).toContain(`Gate message: ${gateRevert.message}`);
    expect(block).toContain(`Gate verdict: ${gateRevert.verdict}`);
  }, SPAWN_BUDGET_MS);

  /**
   * Where a rendered block line stops naming what it holds and starts holding
   * it: a label's own colon and the space after it. A line with no such label
   * — the block's tags, the instruction prose, the anchor — is all lead and is
   * taken whole.
   */
  const LABELLED_VALUE = /: .*$/;

  /**
   * The line leads a `<prior-attempt>` block spends, in render order: each
   * unindented line with its value dropped at the label, and `indentBlock`'s
   * output — every indented line of it — dropped whole.
   *
   * This is the subject of the agreement below. What the page and the renderer
   * must both show is the set of lines the block spends, not the illustrative
   * gate output the page fills them with.
   */
  function blockLeads(block: string): string[] {
    return block
      .split("\n")
      .filter((line) => line.length > 0 && !line.startsWith(" "))
      .map((line) => line.replace(LABELLED_VALUE, ":"));
  }

  it("the authoring page's rendered gate-revert sample shows every line lead the real renderer emits for a maximal record, and no lead it does not", async () => {
    const page = await readFile(
      new URL("../docs/CHAIN-AUTHORING.md", import.meta.url),
      "utf8",
    );
    const samples = fencedBlocks(
      sectionOf(page, "### The `<prior-attempt>` block"),
    );
    // Vacuity, and the cut's own anchor: the section shows exactly one
    // rendered block, so the comparison cannot pass by picking a neighbour,
    // and a section this heading no longer opens reds here rather than
    // agreeing emptily.
    expect(samples, "the section shows exactly one rendered block").toHaveLength(
      1,
    );

    // The fixture reaches the whole output the pin claims
    // (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
    // wrote*): both leads this mode spends only when the gate authored the
    // field are armed, so a page that showed the narrow render would red.
    expect(sampleRecord.verdict.length).toBeGreaterThan(0);
    expect(sampleRecord.failingFiles.length).toBeGreaterThan(0);
    const leads = blockLeads(priorAttemptBlock(await renderWithPrior(sampleRecord)));
    expect(leads).toContain("Gate verdict:");
    expect(leads).toContain("Files the gate blamed:");

    // Both directions on one equality: a lead the renderer gained and the page
    // never grew, and a lead the page shows that the renderer no longer emits,
    // each red here. The values behind them are the page's own.
    expect(blockLeads(samples[0]!)).toEqual(leads);
  }, SPAWN_BUDGET_MS);

  /**
   * One record per mode, each widened to every field its variant declares —
   * the whole set that mode can carry, rather than the subset a fixture
   * happened to fill (`.claude/rules/engineering.md`, *A seam gate reads what
   * the real writer wrote*). Read off records the compiler holds complete
   * rather than off lists kept beside the declarations (*Derived state is
   * computed, never restated beside its source*): `satisfies Required<...>`
   * makes an optional field a variant gains a compile error here, rather than
   * a field the authoring page quietly stops rostering.
   *
   * The fields a block renders only on one arm rejoin their record for this
   * roster alone. `blamesSpan`'s arm *replaces* the instruction
   * {@link sampleRecord} renders and `threw`'s replaces the declined-ship
   * line, so no one block shows both halves — but the page's bullet rosters
   * what the record **carries**, and each is carried either way.
   */
  const MAXIMAL_RECORDS: readonly PriorAttempt[] = [
    {
      ...sampleRecord,
      blamesSpan: false,
    } satisfies Required<GateRevertAttempt>,
    {
      ...cleanExit,
      declaredAs: DECLARED_AS,
      tickId: TICK_ID,
    } satisfies Required<CleanExitAttempt>,
    {
      ...platformPreempt,
      declaredAs: DECLARED_AS,
      tickId: TICK_ID,
      ending: { exitCode: 137 },
    } satisfies Required<PlatformPreemptAttempt>,
    {
      ...renderRefused,
      declaredAs: DECLARED_AS,
      tickId: TICK_ID,
    } satisfies Required<RenderRefusedAttempt>,
    {
      ...tipMoved,
      declaredAs: DECLARED_AS,
      tickId: TICK_ID,
    } satisfies Required<TipMovedAttempt>,
    {
      ...notShipped,
      declaredAs: DECLARED_AS,
      tickId: TICK_ID,
      threw: "shipped predicate exploded",
      omittedPaths: 7,
    } satisfies Required<NotShippedAttempt>,
  ];

  it("docs/CHAIN-AUTHORING.md's bullet for every prior-attempt mode names every field that variant carries", async () => {
    const page = await readFile(
      new URL("../docs/CHAIN-AUTHORING.md", import.meta.url),
      "utf8",
    );
    const section = sectionOf(page, "### The `<prior-attempt>` block");

    // Both directions against the fixture roster this describe already pins
    // to PRIOR_ATTEMPT_MODES above: a mode the engine gains reaches the page
    // as a missing bullet rather than as silence, and a widened record for a
    // mode the union dropped reds here too.
    expect(MAXIMAL_RECORDS.map((prior) => prior.mode).sort()).toEqual(
      variants.map(([mode]) => mode).sort(),
    );

    // Vacuity on the judged set (`.claude/rules/engineering.md`, *A green
    // verdict is proven non-vacuous*): an envelope filter that swallowed the
    // variants' own fields would roster nothing and pass over bullets naming
    // none of them. The fields a variant carries only sometimes are what a
    // narrow roster drops first, so they are named rather than counted.
    const rostered = MAXIMAL_RECORDS.flatMap(ownFields);
    for (const optional of [
      "verdict",
      "failingFiles",
      "blamesSpan",
      "threw",
      "omittedPaths",
      "ending",
    ]) {
      expect(
        rostered,
        `no maximal record rosters the optional \`${optional}\``,
      ).toContain(optional);
    }

    for (const prior of MAXIMAL_RECORDS) {
      // `bulletOf` throws on a lead the section no longer opens, so the cut is
      // its own anchor: a renamed bullet reds here rather than rostering an
      // empty span green.
      const bullet = bulletOf(section, `- \`${prior.mode}\` — `);
      const fields = ownFields(prior);
      expect(
        fields,
        `the '${prior.mode}' record carries no fields of its own`,
      ).not.toHaveLength(0);

      for (const field of fields) {
        expect(
          bullet,
          `the ${prior.mode} bullet does not name \`${field}\``,
        ).toContain(`\`${field}\``);
      }

      // The bullet, not the section: the section spends a bolded claim each on
      // `verdict`, `failingFiles` and `blamesSpan` further down, and its
      // rendered sample labels the gate-revert fields too, so a section-wide
      // read would stay green over a bullet that had gone silent
      // (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
      // rendered artifact*).
      expect(section.length).toBeGreaterThan(bullet.length);
    }
  });

  it("tip-moved names the recorded base and the observed HEAD, never a tip-start comparison on the ref", async () => {
    // Vacuity: the record under test carries two distinct shas to name.
    expect(tipMoved.expectedTip).not.toEqual(tipMoved.observedTip);

    const block = priorAttemptBlock(await renderWithPrior(tipMoved));

    // Both shas the operator needs, under labels that say which is which
    // (spec/loop.md "Tip verify — one writer per branch, absorption at the
    // merge": the observed HEAD and the recorded base, never the parent).
    expect(block).toContain(`Recorded base: ${tipMoved.expectedTip}`);
    expect(block).toContain(`Observed HEAD: ${tipMoved.observedTip}`);

    // What it must not claim: the leg that writes this record is an ancestry
    // check on the agent's own branch, not a sha comparison against the tip
    // the tick recorded on the ref.
    expect(block).not.toMatch(/tick start/i);
    expect(block).not.toMatch(/the ref moved/i);
  }, SPAWN_BUDGET_MS);

  it("absent priorAttempt renders no block and no anchor line at all", async () => {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "task body\n", "utf8");
    const out = await renderPrompt({
      phase: phase(),
      flumeDir: "/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: {},
    });

    // The block cut answering absence, plus the task body as a total: no
    // block, and no anchor line loose in what the phase itself authored.
    expect(priorAttemptBlockIfAny(out)).toBeUndefined();
    expect(taskBody(out)).toBe("task body\n");
  }, SPAWN_BUDGET_MS);
});

describe("src/index.ts — the no-commit taxonomy as a value (NO-COMMIT-MODES-VALUE)", () => {
  it("the engine exports NO_COMMIT_MODES carrying the four no-commit modes", () => {
    // Imported from src/index.ts rather than src/Prompt.ts: the package root
    // is where a prompt renderer or a chain reaches for the taxonomy, which
    // is the whole reason it is a runtime value and not a type alone.
    expect(NO_COMMIT_MODES).toEqual([
      "gate-revert",
      "clean-exit",
      "platform-preempt",
      "render-refused",
    ]);

    // Derived, not restated beside: assignability both ways proves
    // `NoCommitMode` is the value's member type rather than a parallel union
    // a rename on either side could strand.
    const fromValue: NoCommitMode[] = [...NO_COMMIT_MODES];
    const fromType: (typeof NO_COMMIT_MODES)[number][] = fromValue;
    expect(fromType).toEqual([...NO_COMMIT_MODES]);
  });
});

describe("renderPrompt — Phase.promptDataKeys neutralizes substituted spans (PROMPT-DATA-KEYS)", () => {
  // Spans are assembled rather than written literally so this file can itself
  // be substituted into a prompt without arming them.
  const BANG = "!";
  const span = (cmd: string) => BANG + "`" + cmd + "`";
  const spans = (text: string) => [...text.matchAll(/!\s*`([^`]+)`/g)];

  async function renderWith(opts: {
    body: string;
    args: Record<string, string>;
    dataKeys?: readonly string[];
  }): Promise<string> {
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, opts.body, "utf8");
    return renderPrompt({
      phase: phase(opts.dataKeys ? { promptDataKeys: opts.dataKeys } : {}),
      flumeDir: "/state-root",
      template: await readFile(promptFile, "utf8"),
      cwd: dir,
      args: opts.args,
    });
  }

  it("a declared data key's value carries an inline-exec span into the prompt without executing it", async () => {
    const value = `a cited section says ${span("echo pwned")} here.`;
    // Non-vacuity: the value really does carry a span the engine's own
    // grammar matches, so the assertions below judge something.
    expect(spans(value)).toHaveLength(1);

    const out = await renderWith({
      body: "cited:\n{{SECTION}}\n",
      args: { SECTION: value },
      dataKeys: ["SECTION"],
    });

    expect(out).toContain("echo pwned");
    expect(spawnMock).not.toHaveBeenCalled();
  }, SPAWN_BUDGET_MS);

  it("a declared data key's neutralized span still shows the agent the command text", async () => {
    const out = await renderWith({
      body: "{{SECTION}}\n",
      args: { SECTION: `run ${span("pnpm tsc --noEmit")} first` },
      dataKeys: ["SECTION"],
    });

    // Byte-identical: nothing was inserted into the value on the way, so the
    // span the engine refused to run is the span its author wrote.
    expect(out).toContain(`run ${span("pnpm tsc --noEmit")} first`);
  }, SPAWN_BUDGET_MS);

  it("a declared data key carrying an unresolvable span renders instead of refusing the tick", async () => {
    const out = await renderWith({
      body: "{{SECTION}}\n",
      args: { SECTION: `the repro was ${span("no-such-command-xyz")}` },
      dataKeys: ["SECTION"],
    });

    expect(out).toContain(span("no-such-command-xyz"));
    expect(spawnMock).not.toHaveBeenCalled();
  }, SPAWN_BUDGET_MS);

  it("an undeclared key's value carrying an inline-exec span is still evaluated", async () => {
    const out = await renderWith({
      body: "{{OTHER}}\n",
      args: { OTHER: `live ${span("echo from-other")}` },
      dataKeys: ["SECTION"],
    });

    expect(out).toContain("live from-other");
  }, SPAWN_BUDGET_MS);

  it("neutralizing is per-key: a declared value goes inert beside an undeclared one in the same render", async () => {
    const out = await renderWith({
      body: "{{SECTION}}\n{{OTHER}}\n",
      args: {
        SECTION: `data ${span("echo from-data")}`,
        OTHER: `live ${span("echo from-other")}`,
      },
      dataKeys: ["SECTION"],
    });

    expect(out).toContain(`data ${span("echo from-data")}`);
    expect(out).toContain("live from-other");
    expect(spawnMock).toHaveBeenCalledOnce();
  }, SPAWN_BUDGET_MS);

  it("a phase declaring no data keys evaluates every substituted span, as before", async () => {
    const out = await renderWith({
      body: "{{SECTION}}\n",
      args: { SECTION: `live ${span("echo still-live")}` },
    });

    expect(out).toContain("live still-live");
  }, SPAWN_BUDGET_MS);

  // The straddle: one half of the span's grammar in the template, the other
  // in the value. Neither half is a whole span inside the value, so an edit
  // of the value's own matches sees neither — the fence has to be on the
  // scan, not on the value.
  it("a declared data key's value carrying a bare span opener does not run against a backtick the template supplies", async () => {
    const body = "cited: {{SECTION}}`\n";
    const value = `a cited line says ${BANG}\`echo pwned`;
    // Non-vacuity: the text stage 2 reads really does carry a span the
    // engine's own grammar matches, so what follows judges the fence.
    expect(spans(body.replace("{{SECTION}}", value))).toHaveLength(1);

    const out = await renderWith({
      body,
      args: { SECTION: value },
      dataKeys: ["SECTION"],
    });

    expect(spawnMock).not.toHaveBeenCalled();
    expect(out).toContain(`cited: ${value}\``);
  }, SPAWN_BUDGET_MS);

  it("a declared data key's value cannot close an inline-exec span the template opened", async () => {
    const body = `run ${BANG}\`echo {{SECTION}}\n`;
    const value = "hi`";
    expect(spans(body.replace("{{SECTION}}", value))).toHaveLength(1);

    const out = await renderWith({
      body,
      args: { SECTION: value },
      dataKeys: ["SECTION"],
    });

    expect(spawnMock).not.toHaveBeenCalled();
    expect(out).toContain(`run ${BANG}\`echo hi\``);
  }, SPAWN_BUDGET_MS);

  it("a straddling span a declared data key's value completes renders instead of refusing the tick", async () => {
    const body = "cited: {{SECTION}}`\n";
    const value = `the repro was ${BANG}\`no-such-command-xyz`;
    expect(spans(body.replace("{{SECTION}}", value))).toHaveLength(1);

    const out = await renderWith({
      body,
      args: { SECTION: value },
      dataKeys: ["SECTION"],
    });

    expect(out).toContain(`${value}\``);
    expect(spawnMock).not.toHaveBeenCalled();
  }, SPAWN_BUDGET_MS);

  // The shadow the fence alone could not cover: a match is consumed where it
  // is found, so a value's unclosed opener ends one at the next backtick in
  // the text — the opener of a span the template wrote alone — and dropping
  // the straddle afterwards leaves that span rendered as text. Collapsing the
  // value for the scan is what gives the template its span back.
  it("a template-authored inline-exec span runs though a declared data value before it leaves a backtick unclosed", async () => {
    const body = `cited: {{SECTION}}\nthen ${span("echo live")}\n`;
    const value = `a cited line says ${BANG}\`echo pwned`;

    // Non-vacuity, in the direction the title claims: over the substituted
    // text the engine's own grammar finds one match, it is the value's
    // straddle, and it has swallowed the template span's opener — so the span
    // this case is about is not among the matches at all.
    const found = spans(body.replace("{{SECTION}}", value));
    expect(found).toHaveLength(1);
    expect(found[0]![1]).toContain("echo pwned");
    expect(found[0]![1]!.endsWith(`then ${BANG}`)).toBe(true);

    const out = await renderWith({
      body,
      args: { SECTION: value },
      dataKeys: ["SECTION"],
    });

    // The template's span was evaluated: its stdout stands where it was
    // written. And the value is still the bytes its author wrote — nothing it
    // carries ran, and the collapse reached the scan only.
    expect(out).toContain("then live");
    expect(out).toContain(`cited: ${value}`);
    expect(spawnMock).toHaveBeenCalledOnce();
  }, SPAWN_BUDGET_MS);
});
