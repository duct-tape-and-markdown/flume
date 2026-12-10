import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { computeStateRootRel } from "../src/paths.ts";
import { diffNameOnly } from "../src/git.ts";

import { loadChainModule } from "../src/chainLoad.ts";
import * as builtinGates from "../src/builtinGates.ts";
import {
  shellGate,
  tscGate,
  vitestGate,
  eslintGate,
  chainLoadGate,
  writablePathsGate,
  pendingGate,
} from "../src/builtinGates.ts";
import { entryFileName } from "../src/PendingSchema.ts";
import { batchGateContext } from "../src/gateBatch.ts";
import { runGate, type GateRunScope } from "../src/gateRun.ts";
import type { ShellGateRun } from "../src/builtinGates.ts";
import type { Gate, GateContext, GateSite } from "../src/Gate.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { SPAWN_BUDGET_MS, exec } from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

function ctx(cwd: string, overrides: Partial<GateContext> = {}): GateContext {
  const repoRoot = overrides.repoRoot ?? cwd;
  const flumeDir = overrides.flumeDir ?? join(cwd, ".flume");
  return {
    cwd,
    flumeDir,
    // The checkout whose state these roots belong to. `cwd` by default,
    // which is the shape of a case whose two roots are one tree; a case that
    // gates inside a worktree of the checkout overrides it and leaves
    // `repoRoot` on the worktree, the way the dispatcher hands the pair over.
    checkoutRoot: cwd,
    // The offset the dispatcher would hand these roots, from the same
    // function it computes it with — never a hand-typed ".flume".
    stateRootRel: computeStateRootRel(repoRoot, flumeDir),
    pendingDir: join(flumeDir, "plan", "pending"),
    configDir: join(cwd, ".flume"),
    repoRoot,
    phaseName: "test-phase",
    // The dispatcher states the span's endpoints and its diff on every
    // context it builds; a fixture with no particular span states a
    // placeholder pair and the empty list rather than leaving the fields
    // off. Cases that resolve either sha, or turn on the list, override.
    commitSha: PLACEHOLDER_TIP,
    baseSha: PLACEHOLDER_BASE,
    touchedPaths: [],
    log: () => {},
    ...overrides,
  };
}

/**
 * The placement half of the same fixture — what a batch's gates are handed,
 * since the span facts a single-span context carries are the ones a batch
 * withholds (`batchGateContext`, `src/gateBatch.ts`). Taken off `ctx` rather
 * than spelled a second time, so one fixture states both widths' roots.
 */
function siteOf(from: GateContext): GateSite {
  const { commitSha, baseSha, touchedPaths, batch, assignment, ...site } =
    from;
  return site;
}

/**
 * Span endpoints for a fixture whose gate never resolves them. Distinct, so
 * a fixture never reads as an empty span, and shaped like real shas so a
 * gate that did resolve one fails on the ref rather than on the syntax.
 */
const PLACEHOLDER_BASE = "b".repeat(40);
const PLACEHOLDER_TIP = "c".repeat(40);

describe("shellGate — ok path", () => {
  it("returns ok=true on exit 0 and surfaces stdout in details", async () => {
    const gate = shellGate({
      name: "shout",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", "process.stdout.write('hello-stdout')"],
    });
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(true);
    expect(result.message).toBe("shout green");
    expect(result.details).toContain("hello-stdout");
  }, SPAWN_BUDGET_MS);

  it("falls back to stderr in details when stdout is empty", async () => {
    const gate = shellGate({
      name: "warn",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", "process.stderr.write('warn-stderr')"],
    });
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(true);
    expect(result.details).toContain("warn-stderr");
  }, SPAWN_BUDGET_MS);
});

describe("shellGate — env option", () => {
  it("omitting env leaves the spawned environment untouched (no forced var leaks in)", async () => {
    const gate = shellGate({
      name: "no-env",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", "process.stdout.write(process.env.SHELLGATE_ENV_OPTION_TEST ?? 'unset')"],
    });
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(true);
    expect(result.details).toContain("unset");
  }, SPAWN_BUDGET_MS);

  it("with env, the spawned command observes the merged var", async () => {
    const gate = shellGate({
      name: "with-env",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", "process.stdout.write(process.env.SHELLGATE_ENV_OPTION_TEST ?? 'unset')"],
      env: { SHELLGATE_ENV_OPTION_TEST: "bar" },
    });
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(true);
    expect(result.details).toContain("bar");
  }, SPAWN_BUDGET_MS);

  it("merges env over process.env rather than replacing it", async () => {
    const gate = shellGate({
      name: "merged-env",
      when: "afterCommit",
      cmd: "node",
      args: [
        "-e",
        "process.stdout.write(typeof process.env.PATH === 'string' && process.env.FOO === 'bar' ? 'both-present' : 'missing')",
      ],
      env: { FOO: "bar" },
    });
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(true);
    expect(result.details).toContain("both-present");
  }, SPAWN_BUDGET_MS);
});

describe("shellGate — fail path", () => {
  it("returns ok=false with failHint on non-zero exit", async () => {
    const gate = shellGate({
      name: "boom",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", "process.stderr.write('explosion'); process.exit(1)"],
      failHint: "boom blew up",
    });
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(false);
    expect(result.message).toBe("boom blew up");
    expect(result.details).toContain("explosion");
  }, SPAWN_BUDGET_MS);

  it("defaults the fail message to '<name> failed'", async () => {
    const gate = shellGate({
      name: "bare",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", "process.exit(3)"],
    });
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(false);
    expect(result.message).toBe("bare failed");
  }, SPAWN_BUDGET_MS);

  it("returns ok=false when the binary is missing", async () => {
    const gate = shellGate({
      name: "absent",
      when: "afterCommit",
      cmd: "definitely-not-a-real-binary-xyz",
      args: [],
    });
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(false);
    expect(result.message).toBe("absent failed");
  });
});

describe("shellGate — read option", () => {
  it("the reader is handed both streams, the exit status, and the tree the command ran in", async () => {
    const tree = await mkTempDir("flume-gate-read-");
    try {
      const seen: ShellGateRun[] = [];
      const gate = shellGate({
        name: "reporting",
        when: "afterCommit",
        cmd: "node",
        args: [
          "-e",
          "process.stdout.write('on-stdout'); process.stderr.write('on-stderr'); process.exit(7)",
        ],
        read: (run) => {
          seen.push(run);
          return { ok: true, message: "noted" };
        },
      });

      const result = await gate.run(ctx(tree));

      // The streams apart, the status the child exited with, and the gate's
      // own cwd — the whole run, read off a child that genuinely wrote to
      // both and exited non-zero.
      expect(seen).toEqual([
        { stdout: "on-stdout", stderr: "on-stderr", status: 7, cwd: tree },
      ]);
      // And the reader's verdict is the gate's, over a status that says the
      // opposite.
      expect(result.ok).toBe(true);
    } finally {
      await rm(tree, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("a reader's own details are kept rather than replaced by the captured output", async () => {
    const raw = "the-raw-output";
    const gate = shellGate({
      name: "distilled",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", `process.stdout.write(${JSON.stringify(raw)})`],
      read: ({ stdout }) => ({
        ok: false,
        message: "distilled",
        details: `one line about ${stdout.length} bytes`,
      }),
    });

    const result = await gate.run(ctx(process.cwd()));

    expect(result.details).toBe(`one line about ${raw.length} bytes`);
  }, SPAWN_BUDGET_MS);

  it("a command that reports no exit status fails without its reader being asked", async () => {
    let asked = 0;
    const gate = shellGate({
      name: "overrun",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", "process.stdout.write('x'.repeat(4096))"],
      // Node kills the child on overrun and reports it where an exit status
      // would sit (`.claude/rules/platform-facts.md`, *Node caps a captured
      // child stream at 1 MiB, and reports the overrun as a spawn failure*),
      // so this is a child that wrote plenty and still never reached an exit.
      maxBuffer: 16,
      read: () => {
        asked += 1;
        return { ok: true, message: "read a document that was never written" };
      },
    });

    const result = await gate.run(ctx(process.cwd()));

    expect({ ok: result.ok, asked }).toEqual({ ok: false, asked: 0 });
    expect(result.message).toContain("no exit status");
  }, SPAWN_BUDGET_MS);
});

// Node refuses to spawn .cmd shims without a shell (CVE-2024-27980
// hardening), so an extension-less command that resolves only to a .cmd
// shim ENOENTs on the direct spawn and must go green through the shared
// shim retry (`src/spawnShim.ts`). Only observable on hosts where .cmd is an
// executable form — the retry *decision* is judged on every host in
// tests/spawnShim.test.ts; this is the real-binary proof.
describe.runIf(process.platform === "win32")(
  "shellGate — win32 .cmd shim fallback",
  () => {
    let shimDir: string;
    let originalPath: string | undefined;

    beforeEach(async () => {
      shimDir = await mkTempDir("flume-shim-");
      await writeFile(
        join(shimDir, "flume-shim-fixture.cmd"),
        "@echo off\r\necho shim-ok %1\r\n",
      );
      originalPath = process.env.PATH;
      process.env.PATH = `${shimDir};${process.env.PATH ?? ""}`;
    });

    afterEach(async () => {
      if (originalPath === undefined) {
        delete process.env.PATH;
      } else {
        process.env.PATH = originalPath;
      }
      await rm(shimDir, { recursive: true, force: true });
    });

    it("turns green via the shell retry when only a .cmd shim exists", async () => {
      const gate = shellGate({
        name: "shim",
        when: "afterCommit",
        cmd: "flume-shim-fixture",
        args: ["arg1"],
      });
      const result = await gate.run(ctx(process.cwd()));
      expect(result.ok).toBe(true);
      expect(result.message).toBe("shim green");
      expect(result.details).toContain("shim-ok arg1");
    });

    it("still reports ok=false when the shim exits non-zero through the retry", async () => {
      await writeFile(
        join(shimDir, "flume-shim-red.cmd"),
        "@echo off\r\necho shim-stderr 1>&2\r\nexit /b 7\r\n",
      );
      const gate = shellGate({
        name: "shim-red",
        when: "afterCommit",
        cmd: "flume-shim-red",
        args: [],
      });
      const result = await gate.run(ctx(process.cwd()));
      expect(result.ok).toBe(false);
      expect(result.message).toBe("shim-red failed");
      expect(result.details).toContain("shim-stderr");
    });
  },
);

async function createBootstrappedRepo(prefix = "flume-gate-"): Promise<string> {
  const repo = await mkTempDir(prefix);
  const opts = { cwd: repo };
  await exec("git", ["init", "-q"], opts);
  await exec("git", ["config", "user.email", "test@example.com"], opts);
  await exec("git", ["config", "user.name", "Test User"], opts);
  await exec("git", ["config", "commit.gpgsign", "false"], opts);
  // Byte-exact checkout on Windows: revert-path assertions compare file
  // content, and a host-level autocrlf=true would rewrite LF on reset.
  await exec("git", ["config", "core.autocrlf", "false"], opts);
  // Seed an initial commit so HEAD exists and `git show` works cleanly.
  await writeFile(join(repo, ".seed"), "");
  await exec("git", ["add", "."], opts);
  await exec("git", ["commit", "-q", "-m", "seed"], opts);
  return repo;
}

async function commitFiles(
  repo: string,
  files: Record<string, string>,
  msg = "candidate",
): Promise<string> {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(repo, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
  const opts = { cwd: repo };
  await exec("git", ["add", "."], opts);
  await exec("git", ["commit", "-q", "-m", msg], opts);
  const { stdout } = await exec("git", ["rev-parse", "HEAD"], opts);
  return stdout.trim();
}

/**
 * The touched-path list a real tick hands its gates for `sha` — the same
 * `git.diffNameOnly` the dispatcher runs once per commit, not a list
 * re-spelled by hand here.
 */
async function touchedFor(repo: string, sha: string): Promise<string[]> {
  return diffNameOnly(repo, `${sha}^`, sha);
}

describe("writablePathsGate — git-backed checks", () => {
  let repo: string;

  beforeEach(async () => {
    repo = await createBootstrappedRepo();
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it("accepts a commit whose paths all sit inside the globs", async () => {
    const sha = await commitFiles(repo, {
      "src/foo.ts": "x",
      "src/nested/bar.ts": "y",
    });
    const gate = writablePathsGate(["src/**"]);
    const result = await gate.run(
      ctx(repo, { commitSha: sha, touchedPaths: await touchedFor(repo, sha) }),
    );
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/writable paths respected/);
  });

  it("rejects a commit whose paths fall outside the globs", async () => {
    const sha = await commitFiles(repo, {
      "src/foo.ts": "x",
      "spec/bad.md": "stay out",
    });
    const gate = writablePathsGate(["src/**"]);
    const result = await gate.run(
      ctx(repo, { commitSha: sha, touchedPaths: await touchedFor(repo, sha) }),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/1 path/);
    expect(result.details ?? "").toContain("spec/bad.md");
    expect(result.details ?? "").not.toContain("src/foo.ts");
  });

  it("supports literal file globs alongside ** patterns", async () => {
    const sha = await commitFiles(repo, {
      "package.json": "{}",
      "src/foo.ts": "x",
    });
    const gate = writablePathsGate(["src/**", "package.json"]);
    const result = await gate.run(
      ctx(repo, { commitSha: sha, touchedPaths: await touchedFor(repo, sha) }),
    );
    expect(result.ok).toBe(true);
  });

  it("treats `*` as a single-segment match (not `**`)", async () => {
    const sha = await commitFiles(repo, {
      "src/foo.ts": "x",
      "src/nested/deep.ts": "y",
    });
    const gate = writablePathsGate(["src/*"]);
    const result = await gate.run(
      ctx(repo, { commitSha: sha, touchedPaths: await touchedFor(repo, sha) }),
    );
    expect(result.ok).toBe(false);
    expect(result.details ?? "").toContain("src/nested/deep.ts");
    expect(result.details ?? "").not.toContain("src/foo.ts");
  });
});

/**
 * A factory export carries no lifecycle until it is called, so each names the
 * minimal construction the roster claim below judges it through. An export in
 * neither this table nor `LIFECYCLE_FROM_CALLER` fails that test's
 * completeness assertion rather than being dropped from the roster silently.
 */
const BUILTIN_GATE_FACTORIES: Record<string, () => Gate> = {
  tscGate: () => tscGate(),
  vitestGate: () => vitestGate(),
  eslintGate: () => eslintGate(),
  writablePathsGate: () => writablePathsGate(["**"]),
  pendingGate: () => pendingGate({ targetFence: { writablePaths: ["**"] } }),
};

/**
 * Exports that take their lifecycle from the caller (`ShellGateOptions.when`),
 * so they declare no default for the roster to judge. Spelled out, never
 * inherited by omission.
 */
const LIFECYCLE_FROM_CALLER = new Set(["shellGate"]);

function isGate(value: unknown): value is Gate {
  if (value === null) return false;
  if (typeof value !== "object" && typeof value !== "function") return false;
  const candidate = value as Partial<Gate>;
  return (
    typeof candidate.when === "string" && typeof candidate.run === "function"
  );
}

describe("afterCommit vs afterMerge wiring", () => {
  it("shellGate carries the declared lifecycle phase", () => {
    const earlyGate = shellGate({
      name: "early",
      when: "afterCommit",
      cmd: "node",
      args: ["-e", ""],
    });
    const lateGate = shellGate({
      name: "late",
      when: "afterMerge",
      cmd: "node",
      args: ["-e", ""],
    });
    expect(earlyGate.when).toBe("afterCommit");
    expect(lateGate.when).toBe("afterMerge");
  }, SPAWN_BUDGET_MS);

  it("every builtin gate src/builtinGates.ts exports declares when=afterCommit by default", () => {
    // Subjects are read off the module's namespace, never hand-listed: a
    // builtin landing after this tick is judged the tick it lands.
    const exports = Object.entries(builtinGates);
    // The exclusion names real exports, so a stale entry cannot quietly
    // shrink the roster by excusing something the module no longer ships.
    expect(
      [...LIFECYCLE_FROM_CALLER].filter(
        (name) => !exports.some(([exported]) => exported === name),
      ),
    ).toEqual([]);

    const exported = exports.filter(
      ([name]) => !LIFECYCLE_FROM_CALLER.has(name),
    );
    // Nothing exported is skipped in silence — every runtime export is a gate
    // as it stands, a factory with a thunk above, or named caller-lifecycled.
    const unclassified = exported
      .filter(
        ([name, value]) => !isGate(value) && !(name in BUILTIN_GATE_FACTORIES),
      )
      .map(([name]) => name);
    expect(unclassified).toEqual([]);

    const subjects: Array<[string, Gate]> = [
      ...exported
        .filter(([, value]) => isGate(value))
        .map(([name, value]): [string, Gate] => [
          `${name} (as exported)`,
          value as Gate,
        ]),
      ...Object.entries(BUILTIN_GATE_FACTORIES).map(
        ([name, construct]): [string, Gate] => [`${name}()`, construct()],
      ),
    ];
    // Vacuity pin: the roster is populated, and it reaches the gate whose
    // lifecycle nothing else under tests/ asserts.
    expect(subjects.length).toBeGreaterThan(0);
    expect(subjects.map(([label]) => label)).toContain("pendingGate()");

    expect(subjects.map(([label, gate]) => `${label}=${gate.when}`)).toEqual(
      subjects.map(([label]) => `${label}=afterCommit`),
    );
  });

  it("the same shellGate body works in either lifecycle slot", async () => {
    const make = (when: "afterCommit" | "afterMerge") =>
      shellGate({
        name: `noop-${when}`,
        when,
        cmd: "node",
        args: ["-e", "process.stdout.write('ok')"],
      });
    const afterCommitResult = await make("afterCommit").run(ctx(process.cwd()));
    const afterMergeResult = await make("afterMerge").run(ctx(process.cwd()));
    expect(afterCommitResult.ok).toBe(true);
    expect(afterMergeResult.ok).toBe(true);
  }, SPAWN_BUDGET_MS);

  it("chainLoadGate declares afterCommit", () => {
    expect(chainLoadGate.when).toBe("afterCommit");
    expect(chainLoadGate.name).toBe("chain-load");
  });
});

describe("Gate.command — optional field, type passthrough", () => {
  it("a hand-built Gate compiles and runs with no command declared", async () => {
    const gate: Gate = {
      name: "hand-rolled",
      when: "afterCommit",
      async run() {
        return { ok: true, message: "ok" };
      },
    };
    expect(gate.command).toBeUndefined();
    const result = await gate.run(ctx(process.cwd()));
    expect(result.ok).toBe(true);
  });

  it("a hand-built Gate compiles and runs with a command declared", async () => {
    const gate: Gate = {
      name: "hand-rolled-with-command",
      when: "afterCommit",
      command: 'node -e ""',
      async run() {
        return { ok: true, message: "ok" };
      },
    };
    expect(gate.command).toBe('node -e ""');
  });
});

// ---------- GateResult.failingFiles (spec/chain.md "What a gate returns")
// ----------

describe("GateResult.failingFiles — optional, type passthrough", () => {
  it("a hand-built Gate compiles and runs with no failingFiles declared", async () => {
    const gate: Gate = {
      name: "no-failing-files",
      when: "afterCommit",
      async run() {
        return { ok: false, message: "boom" };
      },
    };
    const result = await gate.run(ctx(process.cwd()));
    expect(result.failingFiles).toBeUndefined();
  });

  it("a hand-built Gate compiles and runs with failingFiles declared", async () => {
    const gate: Gate = {
      name: "with-failing-files",
      when: "afterCommit",
      async run() {
        return {
          ok: false,
          message: "boom",
          failingFiles: ["src/a.ts", "src/b.ts"],
        };
      },
    };
    const result = await gate.run(ctx(process.cwd()));
    expect(result.failingFiles).toEqual(["src/a.ts", "src/b.ts"]);
  });
});

// ---------- writablePathsGate names its violating paths
// (`.claude/rules/engineering.md` "A fact the engine holds is reported,
// never rediscovered") ----------

describe("writablePathsGate — the refusal reports the paths it refused on", () => {
  it("a writable-paths refusal names every violating path on failingFiles", async () => {
    // Both refusal sets at once: the two doc paths below breach the phase
    // ceiling, `src/stray.ts` clears the ceiling but falls outside the
    // entry's declared allowance, and `src/a.ts` is inside both.
    const gate = writablePathsGate(["src/**"], ["src/a.ts"]);
    const result = await gate.run(
      ctx(process.cwd(), {
        commitSha: "deadbeef",
        touchedPaths: ["src/a.ts", "spec/bad.md", "src/stray.ts", "docs/x.md"],
      }),
    );

    expect(result.ok).toBe(false);
    expect(result.failingFiles).toEqual([
      "spec/bad.md",
      "docs/x.md",
      "src/stray.ts",
    ]);
    expect(result.failingFiles).not.toContain("src/a.ts");

    // The prose and the list are one derivation, not two: every path the
    // `details` block lists is on `failingFiles`, and nothing else is.
    const fromProse = (result.details ?? "")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => line.trim().replace(/^- /, "").split(" ")[0]);
    expect(fromProse.length).toBeGreaterThan(0);
    expect([...fromProse].sort()).toEqual([...result.failingFiles!].sort());
  });

  it("a writable-paths refusal spells a violating path carrying a newline as one details line", async () => {
    // `ctx.touchedPaths` arrives as git reported it, NUL-delimited, and git
    // names any byte but NUL and `/` inside a path component — so a commit
    // the gate refuses can carry this path.
    const SPLIT_PATH = "spec/two\nlines.md";
    // Vacuity: the fixture carries the byte a one-path-per-line block cannot
    // spell raw, and the refusal below is about exactly one path.
    expect(SPLIT_PATH).toContain("\n");

    const gate = writablePathsGate(["src/**"], ["src/a.ts"]);
    const result = await gate.run(
      ctx(process.cwd(), {
        commitSha: "deadbeef",
        touchedPaths: ["src/a.ts", SPLIT_PATH],
      }),
    );

    expect(result.ok).toBe(false);
    // The field carries the path as git spelled it — the rendering is the
    // prose's job, never a second vocabulary on the wire.
    expect(result.failingFiles).toEqual([SPLIT_PATH]);

    // One violating path, one `details` line. Two would read as two paths the
    // commit never touched, and a chain or a retrying agent counting the lines
    // would act on both.
    const lines = (result.details ?? "").split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(JSON.stringify(SPLIT_PATH));
  });

  it("a writable-paths refusal on the phase ceiling alone names its paths on failingFiles", async () => {
    // Unscoped tick: no entry allowance, so the ceiling set is the whole
    // refusal and the field still carries it.
    const gate = writablePathsGate(["src/**"]);
    const result = await gate.run(
      ctx(process.cwd(), {
        commitSha: "deadbeef",
        touchedPaths: ["src/a.ts", "spec/bad.md"],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.failingFiles).toEqual(["spec/bad.md"]);
  });

  it("a passing writable-paths run declares no failingFiles at all", async () => {
    const gate = writablePathsGate(["src/**"], ["src/a.ts"]);
    const result = await gate.run(
      ctx(process.cwd(), {
        commitSha: "deadbeef",
        touchedPaths: ["src/a.ts"],
      }),
    );
    expect(result.ok).toBe(true);
    // Absent, not an empty array: absence is what "nothing to attribute"
    // means on the wire (exactOptionalPropertyTypes).
    expect(result.failingFiles).toBeUndefined();
    expect(result).not.toHaveProperty("failingFiles");
  });
});

// ---------- chainLoadGate ----------

/**
 * The one valid chain value this file's fixtures return — spelled once, so a
 * factory that does something before returning it (refuses on the roots it
 * was handed, records them) carries no second vocabulary for the part under
 * no test (`.claude/rules/engineering.md`, *A module is one job*).
 */
const VALID_CHAIN_BODY =
  `{ chain: { phases: [{ name: "a", description: "", ` +
  `promptPath: "p.md", concurrency: "singleton", writablePaths: ["**"], ` +
  `gates: [], handoff: () => [] }], humanOnly: [] } }`;

const VALID_CHAIN = `export default () => (${VALID_CHAIN_BODY});\n`;

describe("chainLoadGate — post-tick chain.ts validation", () => {
  let repo: string;

  beforeEach(async () => {
    repo = await createBootstrappedRepo("flume-chainload-");
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it("passes a commit whose post-tick .flume/chain.ts loads as a valid Chain", async () => {
    const sha = await commitFiles(
      repo,
      { ".flume/chain.ts": VALID_CHAIN },
      "build: rewrite chain",
    );
    const result = await chainLoadGate.run(
      ctx(repo, { commitSha: sha, touchedPaths: await touchedFor(repo, sha) }),
    );
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/valid Chain/);
  });

  it("is a no-op when the commit did not touch .flume/chain.ts", async () => {
    const sha = await commitFiles(
      repo,
      { "src/unrelated.ts": "export const x = 1;\n" },
      "build: unrelated",
    );
    const result = await chainLoadGate.run(
      ctx(repo, { commitSha: sha, touchedPaths: await touchedFor(repo, sha) }),
    );
    expect(result.ok).toBe(true);
    expect(result.skipped).toMatch(/untouched/);
  });

  it("fails a syntactically-broken chain.ts", async () => {
    // Last-good chain.ts on trunk; the broken rewrite must revert to this.
    await commitFiles(repo, { ".flume/chain.ts": VALID_CHAIN }, "build: good chain");
    const brokenSha = await commitFiles(
      repo,
      { ".flume/chain.ts": "export default { phases: [" },
      "build: rewrite chain (broken)",
    );

    const result = await chainLoadGate.run(
      ctx(repo, {
        commitSha: brokenSha,
        touchedPaths: await touchedFor(repo, brokenSha),
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/broken/);
    expect(result.details ?? "").not.toBe("");
  });

  // The module this gate loads is chain-author code, so a throw at load time
  // is whatever that module threw. `details` folds it through `thrownMessage`
  // (`src/thrown.ts`); the cast it replaced reported the string literally as
  // `undefined`, telling the operator nothing about the chain they must fix.
  it("chainLoadGate reports the thrown text in details when the committed chain.ts throws a non-Error at load", async () => {
    await commitFiles(repo, { ".flume/chain.ts": VALID_CHAIN }, "build: good chain");
    const sha = await commitFiles(
      repo,
      { ".flume/chain.ts": 'throw "chain.ts refused to load";\n' },
      "build: rewrite chain (throws a string at load)",
    );

    const result = await chainLoadGate.run(
      ctx(repo, { commitSha: sha, touchedPaths: await touchedFor(repo, sha) }),
    );
    expect(result.ok).toBe(false);
    expect(result.details).toContain("chain.ts refused to load");
  });

  it("fails a chain.ts that has no default export", async () => {
    const sha = await commitFiles(
      repo,
      { ".flume/chain.ts": "export const notTheDefault = 1;\n" },
      "build: no default export",
    );
    const result = await chainLoadGate.run(
      ctx(repo, { commitSha: sha, touchedPaths: await touchedFor(repo, sha) }),
    );
    expect(result.ok).toBe(false);
    expect(result.details ?? "").toMatch(/default-export a chain factory/);
  });

  it("loads and validates chain.ts under a relocated configDir instead of skipping on the cwd-relative default path", async () => {
    const sha = await commitFiles(
      repo,
      { "custom-config/chain.ts": VALID_CHAIN },
      "build: rewrite chain under relocated configDir",
    );
    const result = await chainLoadGate.run(
      ctx(repo, {
        commitSha: sha,
        touchedPaths: await touchedFor(repo, sha),
        configDir: join(repo, "custom-config"),
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/valid Chain/);
  });

  it("skips a relocated-configDir commit that left the default .flume/chain.ts untouched", async () => {
    const sha = await commitFiles(
      repo,
      { ".flume/chain.ts": VALID_CHAIN },
      "build: rewrite default-path chain.ts, but configDir points elsewhere",
    );
    const result = await chainLoadGate.run(
      ctx(repo, {
        commitSha: sha,
        touchedPaths: await touchedFor(repo, sha),
        configDir: join(repo, "custom-config"),
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.skipped).toMatch(/untouched/);
  });
});

/**
 * A chain factory that refuses a state root resolving outside the repository,
 * the way the harness package's own factory does
 * (`repoRelativeStateRoot`, `harness/chain.ts`): with the offset absent,
 * every committed path it would compose is one no commit can hold. A factory
 * handed the roots of one real checkout never reaches the throw.
 */
const STATE_ROOT_GUARDED_CHAIN =
  `export default (api) => {\n` +
  `  if (api.paths.stateRootRel === undefined) {\n` +
  `    throw new Error("state root " + api.paths.flumeDir + " resolves ` +
  `outside the repository at " + api.paths.repoRoot);\n` +
  `  }\n` +
  `  return (${VALID_CHAIN_BODY});\n` +
  `};\n`;

/**
 * The same shape, recording what the engine handed it instead of refusing —
 * the one channel a chain factory has back to a test, since a gate reports a
 * verdict and never the chain it loaded. Written under `api.paths.flumeDir`,
 * which is the state root the factory is claiming to have been given.
 */
const OFFSET_OBSERVING_CHAIN =
  `import { writeFileSync } from "node:fs";\n` +
  `import { join } from "node:path";\n` +
  `export default (api) => {\n` +
  `  writeFileSync(\n` +
  `    join(api.paths.flumeDir, "observed.json"),\n` +
  `    JSON.stringify({\n` +
  `      stateRootRel: api.paths.stateRootRel ?? null,\n` +
  `      repoRoot: api.paths.repoRoot,\n` +
  `    }),\n` +
  `  );\n` +
  `  return (${VALID_CHAIN_BODY});\n` +
  `};\n`;

describe("chainLoadGate — gated inside a worktree of the checkout", () => {
  let repo: string;
  let tree: string;

  beforeEach(async () => {
    repo = await createBootstrappedRepo("flume-chainload-wt-");
    await commitFiles(
      repo,
      { ".flume/chain.ts": VALID_CHAIN },
      "build: last-good chain",
    );
    // The placement every real `afterCommit` tick gates in: the span's
    // worktree lives *inside* the checkout's state root
    // (spec/worktrees.md, *Placement — the worktree base*), so the two roots
    // the gate is handed describe no one tree.
    tree = join(repo, ".flume", "worktrees", "span");
    await exec(
      "git",
      ["worktree", "add", "-q", "-b", "flume/primary/span", tree],
      { cwd: repo },
    );
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  /**
   * Commit `source` as the span's `chain.ts` and answer the context the
   * dispatcher would hand its `afterCommit` gates for that commit: the gate's
   * tree is the worktree, the state root and the checkout are the primary's,
   * and `configDir` is already rebased onto the tree the gate runs in.
   */
  async function gatedSpan(source: string): Promise<GateContext> {
    const base = (
      await exec("git", ["rev-parse", "HEAD"], { cwd: tree })
    ).stdout.trim();
    const sha = await commitFiles(
      tree,
      { ".flume/chain.ts": source },
      "build: rewrite chain in the span",
    );
    return ctx(tree, {
      repoRoot: tree,
      checkoutRoot: repo,
      flumeDir: join(repo, ".flume"),
      pendingDir: join(repo, ".flume", "plan", "pending"),
      configDir: join(tree, ".flume"),
      stateRootRel: computeStateRootRel(repo, join(repo, ".flume")),
      commitSha: sha,
      touchedPaths: await diffNameOnly(tree, base, sha),
    });
  }

  it("chainLoadGate passes a valid chain.ts whose factory refuses a state root outside the repository, gated inside a worktree under that root", async () => {
    const site = await gatedSpan(STATE_ROOT_GUARDED_CHAIN);
    // Non-vacuity, all three halves of the shape under test: the span really
    // rewrote the file the gate keys on, the two roots really are different
    // trees, and the gate's own tree really does sit inside the state root —
    // which is what makes the offset absent when the load is addressed there.
    expect(site.touchedPaths).toEqual([".flume/chain.ts"]);
    expect(site.repoRoot).not.toBe(site.checkoutRoot);
    expect(computeStateRootRel(site.repoRoot, site.flumeDir)).toBeUndefined();

    const result = await chainLoadGate.run(site);
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/valid Chain/);
  });

  it("a chainLoadGate at afterCommit hands the committed factory the state root offset a tick's own load would see", async () => {
    const site = await gatedSpan(OFFSET_OBSERVING_CHAIN);
    const observed = join(repo, ".flume", "observed.json");
    // The factory has not run yet, so the reading below is this load's and
    // not a leftover; and the offset a tick's own load sees is a value, never
    // the absence a relocated state root carries.
    expect(existsSync(observed)).toBe(false);
    expect(site.stateRootRel).toBe(".flume");

    const result = await chainLoadGate.run(site);
    expect(result.ok).toBe(true);
    expect(JSON.parse(await readFile(observed, "utf8"))).toEqual({
      stateRootRel: site.stateRootRel,
      repoRoot: site.checkoutRoot,
    });
  });

  it("chainLoadGate gated inside a worktree loads the chain.ts that worktree holds, not the primary checkout's", async () => {
    // The checkout's own working-tree chain.ts stops loading. The span's
    // does load, so a green below can only have come from the span's file.
    const primaryChain = join(repo, ".flume", "chain.ts");
    await writeFile(
      primaryChain,
      'throw new Error("the primary checkout\'s chain.ts");\n',
      "utf8",
    );
    await expect(
      loadChainModule({
        repoRoot: repo,
        configDir: join(repo, ".flume"),
        flumeDir: join(repo, ".flume"),
      }),
    ).rejects.toThrow(/primary checkout/);
    // Valid, and byte-different from the checkout's HEAD copy — a span that
    // committed the identical bytes would have nothing to commit.
    const site = await gatedSpan(`// the span's own chain.ts\n${VALID_CHAIN}`);
    expect(await readFile(join(tree, ".flume", "chain.ts"), "utf8")).not.toBe(
      await readFile(primaryChain, "utf8"),
    );

    const result = await chainLoadGate.run(site);
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/valid Chain/);
  });
});

// ---------- ctx.touchedPaths dedup (GATECONTEXT-TOUCHED-PATHS-DEDUP,
// .claude/rules/engineering.md "The fix lands at the mechanism") ----------

describe("chainLoadGate / writablePathsGate — consume ctx.touchedPaths, no independent git show", () => {
  let notARepo: string;

  beforeEach(async () => {
    // Not a git repository: if either gate tried to shell out its own
    // `git show --name-only` here, that exec would reject and the gate's
    // run() promise would reject too — a clean resolve below is only
    // possible because the gate trusted ctx.touchedPaths instead.
    notARepo = await mkTempDir("flume-gate-notrepo-");
  });

  afterEach(async () => {
    await rm(notARepo, { recursive: true, force: true });
  });

  it("writablePathsGate passes based on injected touchedPaths alone", async () => {
    const gate = writablePathsGate(["src/**"]);
    const result = await gate.run(
      ctx(notARepo, { commitSha: "deadbeef", touchedPaths: ["src/foo.ts"] }),
    );
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/writable paths respected/);
  });

  it("writablePathsGate fails based on injected touchedPaths alone, naming the offending path", async () => {
    const gate = writablePathsGate(["src/**"]);
    const result = await gate.run(
      ctx(notARepo, { commitSha: "deadbeef", touchedPaths: ["spec/bad.md"] }),
    );
    expect(result.ok).toBe(false);
    expect(result.details ?? "").toContain("spec/bad.md");
  });

  it("chainLoadGate skips (untouched) based on injected touchedPaths alone", async () => {
    const result = await chainLoadGate.run(
      ctx(notARepo, { commitSha: "deadbeef", touchedPaths: ["src/unrelated.ts"] }),
    );
    expect(result.ok).toBe(true);
    expect(result.skipped).toMatch(/untouched/);
  });

  it("chainLoadGate loads chain.ts straight off ctx.cwd when injected touchedPaths names it, without deriving touched paths from git", async () => {
    await mkdir(join(notARepo, ".flume"), { recursive: true });
    await writeFile(join(notARepo, ".flume", "chain.ts"), VALID_CHAIN, "utf8");
    const result = await chainLoadGate.run(
      ctx(notARepo, {
        commitSha: "deadbeef",
        touchedPaths: [".flume/chain.ts"],
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/valid Chain/);
  });

  it("chainLoadGate declares it reads a batch", async () => {
    await mkdir(join(notARepo, ".flume"), { recursive: true });
    await writeFile(join(notARepo, ".flume", "chain.ts"), VALID_CHAIN, "utf8");
    // Driven through `runGate` (`src/gateRun.ts`), which is where the
    // declaration stops being a flag and becomes the door: an undeclared gate
    // handed a batch is refused there and recorded as that gate's failure,
    // never run over the last pick's facts. And the batch context is the real
    // one `batchGateContext` builds, so what the gate reads is the union a
    // merge actually hands it (`.claude/rules/engineering.md`, *A seam gate
    // reads what the real writer wrote*).
    const batch = batchGateContext(siteOf(ctx(notARepo)), [
      {
        commitSha: "c1",
        baseSha: "b1",
        landedOnSha: "t0",
        touchedPaths: [".flume/chain.ts"],
      },
      {
        commitSha: "c2",
        baseSha: "b2",
        landedOnSha: "c1",
        touchedPaths: ["src/other.ts"],
      },
    ]);
    // Non-vacuity, and the arm: two spans, and the chain rewrite is the
    // *first* pick's, so a gate keyed on the last pick's own paths would skip
    // here instead of loading.
    expect(batch.batch).toHaveLength(2);
    expect(batch.batch.at(-1)?.touchedPaths).toEqual(["src/other.ts"]);

    const { result } = await runGate(chainLoadGate, batch, {
      worktreeCtx: {
        repoRoot: notARepo,
        flumeDir: join(notARepo, ".flume"),
        stateRootRel: computeStateRootRel(notARepo, join(notARepo, ".flume")),
        log: { info: () => {}, warn: () => {}, error: () => {} },
      },
      // No deadline over this gate invocation: what is under test is the
      // batch refusal, and a cap would bound a case that spawns nothing.
      gateBounds: {},
      log: { info: () => {}, warn: () => {}, error: () => {} },
    } satisfies GateRunScope);

    expect(result.skipped).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/valid Chain/);
  });
});

// ---------- the GateContext keys every context states
// (GATECONTEXT-TOUCHEDPATHS-REQUIRED / GATECONTEXT-STATEROOTREL-REQUIRED-KEY /
// GATECONTEXT-COMMITSHA-AND-BASESHA-REQUIRED, .claude/rules/engineering.md "A
// seam gate reads what the real writer wrote" and "Narration is the ladder's
// bottom rung") ----------

// Every claim here is type-level, so the judge is the type-checker itself: a
// `GateContext` literal that omits the field is compiled for real and its
// diagnostics read back.
//
// While `touchedPaths` was optional, every hand-built fixture in this suite
// was free to leave it off and drive the gates through a private `git show
// --name-only` instead of the list a tick actually hands them — which is how
// the fence gate's real seam went unexercised. `stateRootRel` carries the
// opposite hazard: its *value* may legitimately be `undefined` (a state root
// relocated outside the repo), so an omitted key and a relocated state root
// were indistinguishable. Required-as-a-key, `undefined` means relocated and
// nothing else. `commitSha` and `baseSha` are the span's two endpoints: the
// dispatcher sets both on every context it builds, so an optional one bought
// a fixture's convenience with a runtime refusal in every gate that needed
// the value — three builtins and a shipped example carried one.
describe("GateContext — the fields every gate context states", () => {
  const GATE_SRC = fileURLToPath(new URL("../src/Gate.ts", import.meta.url));
  // Everything a GateContext needs except the fields under test.
  const REST =
    'cwd: "", flumeDir: "", configDir: "", pendingDir: "", ' +
    'repoRoot: "", checkoutRoot: "", phaseName: "", log: () => {}';
  const TOUCHED = "touchedPaths: []";
  const STATE_ROOT = "stateRootRel: undefined";
  const COMMIT_SHA = 'commitSha: ""';
  const BASE_SHA = 'baseSha: ""';
  /** Every field the judge is not omitting on a given case. */
  const ALL = [REST, TOUCHED, STATE_ROOT, COMMIT_SHA, BASE_SHA].join(", ");
  const allBut = (field: string): string =>
    [REST, TOUCHED, STATE_ROOT, COMMIT_SHA, BASE_SHA]
      .filter((f) => f !== field)
      .join(", ");

  /** Type-check one `GateContext` literal against the real `src/Gate.ts`. */
  async function diagnose(fields: string): Promise<string> {
    const dir = await mkTempDir("flume-gatectx-type-");
    try {
      const file = join(dir, "fixture.ts");
      await writeFile(
        file,
        `import type { GateContext } from ${JSON.stringify(GATE_SRC)};\n` +
          `export const ctx: GateContext = { ${fields} };\n`,
        "utf8",
      );
      // The repo's own strictness — `exactOptionalPropertyTypes` included,
      // since that is what makes a missing required field a hard error.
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

  it("GateContext.touchedPaths is required, so a gate context omitting it is a type error", async () => {
    // Control first, so the refusal below is the field's and not the
    // fixture's: the same literal *with* the field compiles clean
    // (.claude/rules/engineering.md "A green verdict is proven non-vacuous").
    expect(await diagnose(ALL)).toBe("");

    expect(await diagnose(allBut(TOUCHED))).toContain("touchedPaths");
  });

  it("GateContext.stateRootRel is required, so a gate context omitting it is a type error", async () => {
    // Same control, and it doubles as the proof that stating the relocated
    // case explicitly — `stateRootRel: undefined` under
    // `exactOptionalPropertyTypes` — is still legal.
    expect(await diagnose(ALL)).toBe("");

    expect(await diagnose(allBut(STATE_ROOT))).toContain("stateRootRel");
  });

  it("GateContext.commitSha is required, so a gate context omitting it is a type error", async () => {
    expect(await diagnose(ALL)).toBe("");

    expect(await diagnose(allBut(COMMIT_SHA))).toContain("commitSha");
  });

  it("GateContext.baseSha is required, so a gate context omitting it is a type error", async () => {
    expect(await diagnose(ALL)).toBe("");

    expect(await diagnose(allBut(BASE_SHA))).toContain("baseSha");
  });
});

// ---------- pendingGate ----------

describe("pendingGate — composed validation + fence pre-check", () => {
  let dir: string;
  let seedSha: string;

  beforeEach(async () => {
    dir = await createBootstrappedRepo("flume-pendinggate-");
    const { stdout } = await exec("git", ["rev-parse", "HEAD"], { cwd: dir });
    seedSha = stdout.trim();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  // Commits the queue at `.flume/plan/pending/` — one `<tag>.json` per entry
  // — so the gate, which reads the gated commit's tree rather than the
  // working tree, has a real ref to resolve. The `.gitkeep` rides along for
  // the reason adoption seeds one (`harness/init.ts`): git holds no empty
  // directory, so an empty queue needs a file of its own to be *present* and
  // empty rather than missing. Returns the resulting sha for `ctx(dir, {
  // commitSha })`.
  async function writePending(
    entries: readonly unknown[],
  ): Promise<string> {
    const files: Record<string, string> = { ".flume/plan/pending/.gitkeep": "" };
    for (const entry of entries) {
      const tag = (entry as { tag?: unknown }).tag;
      files[
        `.flume/plan/pending/${entryFileName(typeof tag === "string" ? tag : "SOME-TAG")}`
      ] = JSON.stringify(entry);
    }
    return commitFiles(dir, files, "pending update");
  }

  const validEntry = {
    tag: "SOME-TAG",
    gate: { kind: "open" },
    dependsOnForks: [],
    files: {
      new: [],
      edit: [{ path: "src/foo.ts", description: "edit" }],
      retire: [],
    },
  };

  it("passes a valid queue whose declared files sit inside the target fence", async () => {
    const sha = await writePending([validEntry]);
    const gate = pendingGate({ targetFence: { writablePaths: ["src/**"] } });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/fence pre-check passed/);
  });

  it("fails composed validation on an unknown field with no declared extension", async () => {
    const sha = await writePending([{ ...validEntry, mystery: "field" }]);
    const gate = pendingGate({ targetFence: { writablePaths: ["src/**"] } });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/schema violation/);
  });

  it("validates against a chain-declared extension", async () => {
    const extension = {
      summary: { schema: z.string().min(1), hint: '"one-line"' },
    };
    const sha = await writePending([
      { ...validEntry, summary: "does a thing" },
    ]);
    const gate = pendingGate({
      targetFence: { writablePaths: ["src/**"] },
      extension,
    });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(true);
  });

  it("fails the fence pre-check naming the offending path", async () => {
    const sha = await writePending([
      {
        ...validEntry,
        files: {
          new: [],
          edit: [{ path: "spec/loop.md", description: "nope" }],
          retire: [],
        },
      },
    ]);
    const gate = pendingGate({ targetFence: { writablePaths: ["src/**"] } });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/outside the target fence/);
    expect(result.details ?? "").toContain("spec/loop.md");
    expect(result.details ?? "").toContain("SOME-TAG");
  });

  it("includes entryChannelPaths in the fence alongside writablePaths", async () => {
    const sha = await writePending([
      validEntry,
      {
        tag: "OTHER-TAG",
        gate: { kind: "open" },
        dependsOnForks: [],
        files: {
          new: [{ path: "tests/foo.test.ts", description: "test" }],
          edit: [],
          retire: [],
        },
      },
    ]);
    const gate = pendingGate({
      targetFence: {
        writablePaths: ["src/**"],
        entryChannelPaths: ["tests/**"],
      },
    });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(true);
  });

  it("passes an empty queue — a fully-drained queue directory has nothing to fence", async () => {
    const sha = await writePending([]);
    const gate = pendingGate({ targetFence: { writablePaths: ["src/**"] } });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/\(0 entries\)/);
  });

  it("reports the queue directory missing after commit", async () => {
    const gate = pendingGate({ targetFence: { writablePaths: ["src/**"] } });
    const result = await gate.run(ctx(dir, { commitSha: seedSha }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/missing after commit/);
  });

  it("reads the queue from ctx.pendingDir — the queue path is Chain.pendingDir's, not the gate's own", async () => {
    const sha = await commitFiles(dir, {
      [`.flume/custom/queue/${entryFileName(validEntry.tag)}`]:
        JSON.stringify(validEntry),
    });
    const gate = pendingGate({ targetFence: { writablePaths: ["src/**"] } });
    const result = await gate.run(
      ctx(dir, {
        commitSha: sha,
        pendingDir: join(dir, ".flume", "custom", "queue"),
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("omitting fenceWhen fences every entry — no entry is exempt without a predicate", async () => {
    const sha = await writePending([
      {
        ...validEntry,
        gate: { kind: "parked", reason: "blocked on human decision" },
        files: {
          new: [],
          edit: [{ path: "spec/loop.md", description: "nope" }],
          retire: [],
        },
      },
    ]);
    const gate = pendingGate({ targetFence: { writablePaths: ["src/**"] } });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/outside the target fence/);
  });

  it("fenceWhen exempts an entry it returns false for", async () => {
    const sha = await writePending([
      {
        ...validEntry,
        gate: { kind: "parked", reason: "blocked on human decision" },
        files: {
          new: [],
          edit: [{ path: "spec/loop.md", description: "nope" }],
          retire: [],
        },
      },
    ]);
    const gate = pendingGate({
      targetFence: { writablePaths: ["src/**"] },
      fenceWhen: (entry) => entry.gate.kind !== "parked",
    });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/fence pre-check passed/);
  });

  it("fenceWhen still checks entries it returns true for", async () => {
    const sha = await writePending([
      {
        ...validEntry,
        gate: { kind: "parked", reason: "blocked on human decision" },
        files: {
          new: [],
          edit: [{ path: "spec/loop.md", description: "nope" }],
          retire: [],
        },
      },
      {
        tag: "OTHER-TAG",
        gate: { kind: "open" },
        dependsOnForks: [],
        files: {
          new: [],
          edit: [{ path: "docs/nope.md", description: "also nope" }],
          retire: [],
        },
      },
    ]);
    const gate = pendingGate({
      targetFence: { writablePaths: ["src/**"] },
      fenceWhen: (entry) => entry.gate.kind !== "parked",
    });
    const result = await gate.run(ctx(dir, { commitSha: sha }));
    expect(result.ok).toBe(false);
    expect(result.details ?? "").toContain("OTHER-TAG");
    expect(result.details ?? "").not.toContain("SOME-TAG");
  });
});
