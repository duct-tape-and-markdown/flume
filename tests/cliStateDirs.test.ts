/**
 * State-root and config-dir resolution seam — the suite that moves with
 * `src/cliStateDirs.ts`. Unit-level `resolveStateDirs`/`resolveRepoRoot`
 * cases plus the real-CLI resolution and cross-repo-inheritance suites that
 * exercise the same seam end-to-end.
 *
 * `FLUME_DIR` is the one authority over the state root (spec/cli.md,
 * *State-root and config-dir resolution*), so the cases below that name
 * `--job` / `FLUME_JOB` are absence cases: the selector is gone, and the
 * variable it rode on retargets nothing and is written back nowhere.
 */

import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  CrossRepoFlumeDirError,
  resolveRepoRoot,
  resolveStateDirs,
  SecondStateRootError,
  UnspellableStateRootError,
} from "../src/cliStateDirs.ts";
import { Baton } from "../src/Baton.ts";
import { EX_IOERR } from "../src/exitCodes.ts";
import { STATE_ROOT_NAMES } from "../src/paths.ts";
import { parsePidClaim, renderPidClaim } from "../src/pidClaim.ts";
import { mkFixtureRoot, mkTempDir } from "./helpers/fixtureRoot.ts";
import { hermeticEnv } from "./helpers/gitEnv.ts";
import {
  markerAgentChainSrc,
  minimalChainSrc,
  writeRepoConfig,
} from "./helpers/repoChain.ts";
import { makeScratchRepo } from "./helpers/scratchRepo.ts";
import {
  SPAWN_BUDGET_MS,
  gitOut,
  runCli,
  runCliStreams,
} from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

const repoRoot = "/repo/root";

describe("resolveStateDirs", () => {
  it("defaults both roots to <repoRoot>/.flume and writes them back absolute when env is unset", () => {
    const env: NodeJS.ProcessEnv = {};
    const { flumeDir, configDir } = resolveStateDirs(env, repoRoot);

    const expected = join(repoRoot, ".flume");
    expect(flumeDir).toBe(expected);
    expect(configDir).toBe(expected);
    expect(isAbsolute(flumeDir)).toBe(true);
    expect(isAbsolute(configDir)).toBe(true);

    // Canonicalized back into the env for later chain loads / spawned children.
    expect(env.FLUME_DIR).toBe(expected);
    expect(env.FLUME_CONFIG_DIR).toBe(expected);
    // The provenance stamp rides every write-back alongside the dirs (CLI-FLUMEDIR-PROVENANCE-STAMP).
    expect(env.FLUME_DIR_RESOLVED_FOR).toBe(resolve(repoRoot));
  });

  it("resolves a set-but-relative FLUME_DIR / FLUME_CONFIG_DIR to absolute and writes it back", () => {
    const env: NodeJS.ProcessEnv = {
      FLUME_DIR: "tmp/dock",
      FLUME_CONFIG_DIR: "tmp/cfg",
    };
    const { flumeDir, configDir } = resolveStateDirs(env, repoRoot);

    // resolve() is cwd-relative — the canonical form is absolute regardless.
    expect(flumeDir).toBe(resolve("tmp/dock"));
    expect(configDir).toBe(resolve("tmp/cfg"));
    expect(isAbsolute(flumeDir)).toBe(true);
    expect(isAbsolute(configDir)).toBe(true);

    expect(env.FLUME_DIR).toBe(flumeDir);
    expect(env.FLUME_CONFIG_DIR).toBe(configDir);
  });

  it("leaves an already-absolute FLUME_DIR untouched and independent of configDir", () => {
    // resolve() drive-qualifies on win32, so the fixture is absolute on
    // every platform — the untouched assertion needs a true absolute input.
    const dockState = resolve("/var/dock/state");
    const flumeConfig = resolve("/etc/flume/config");
    const env: NodeJS.ProcessEnv = {
      FLUME_DIR: dockState,
      FLUME_CONFIG_DIR: flumeConfig,
    };
    const { flumeDir, configDir } = resolveStateDirs(env, repoRoot);

    expect(flumeDir).toBe(dockState);
    expect(configDir).toBe(flumeConfig);
    expect(env.FLUME_DIR).toBe(dockState);
    expect(env.FLUME_CONFIG_DIR).toBe(flumeConfig);
  });
});

/**
 * The selector's absence at the arithmetic. `FLUME_JOB` was the env half of a
 * `--job <name>` that resolved `flumeDir` to `<repoRoot>/.flume/jobs/<name>`;
 * one checkout resolves one state root (`spec/jobs.md`, *The checkout is the
 * unit of isolation*), so the variable is now an ordinary string in the
 * environment that this resolution neither reads nor writes.
 */
it("FLUME_JOB in the environment does not retarget the state root", () => {
  const env: NodeJS.ProcessEnv = { FLUME_JOB: "alpha" };
  const { flumeDir, configDir } = resolveStateDirs(env, repoRoot);

  const bay = join(repoRoot, ".flume");
  expect(flumeDir).toBe(bay);
  expect(configDir).toBe(bay);
  // Untouched, not consumed: the resolution has no opinion on a var it does
  // not read, so it neither rewrites nor clears the caller's own value.
  expect(env.FLUME_JOB).toBe("alpha");
  // And the state root the write-back publishes is the bay, not a job dir.
  expect(env.FLUME_DIR).toBe(bay);
  expect(env.FLUME_DIR).not.toContain("alpha");
});

/**
 * CLI-FLUMEDIR-PROVENANCE-STAMP — cross-repo `FLUME_DIR` inheritance refuses
 * off a stamped `FLUME_DIR_RESOLVED_FOR`, never off the path's shape.
 * Observed on disk 2026-08-03: a nested `flume wake groom` in a CI-smoke
 * scratch repo inherited its parent process's `FLUME_DIR`, landing
 * `.flume/awake/groom` in the wrong repo's live baton. The retired
 * path-shape detection misfired on a deliberate
 * relocation typed fresh for this repo — spec/cli.md's drift note, closed
 * by this stamp (told, not inferred: `.claude/rules/engine-boundary.md`).
 */
describe("resolveStateDirs — cross-repo FLUME_DIR provenance-stamp refusal", () => {
  const otherRepoFlumeDir = resolve("/other/repo/.flume");
  const otherRepoRoot = resolve("/other/repo");

  it("a FLUME_DIR_RESOLVED_FOR stamp that disagrees with the freshly-resolved repoRoot throws", () => {
    const env: NodeJS.ProcessEnv = {
      FLUME_DIR: otherRepoFlumeDir,
      FLUME_DIR_RESOLVED_FOR: otherRepoRoot,
    };
    expect(() => resolveStateDirs(env, repoRoot)).toThrow(
      CrossRepoFlumeDirError,
    );
    try {
      resolveStateDirs(env, repoRoot);
    } catch (err) {
      expect((err as Error).message).toContain(otherRepoFlumeDir);
      expect((err as Error).message).toContain(otherRepoRoot);
      expect((err as Error).message).toContain(repoRoot);
    }
  });

  /**
   * Remedy agreement: the env var names the refusal *prints* are the ones the
   * test *applies*, so a message advertising a remedy that does not clear the
   * refusal fails here rather than at an operator's terminal.
   */
  const remedyVars = (message: string): string[] => {
    const at = message.indexOf("Unset ");
    expect(at).toBeGreaterThanOrEqual(0);
    return [...message.slice(at).matchAll(/FLUME_[A-Z_]+/g)].map((m) => m[0]);
  };

  const refusalOf = (env: NodeJS.ProcessEnv): Error => {
    try {
      resolveStateDirs(env, repoRoot);
    } catch (err) {
      return err as Error;
    }
    throw new Error("expected a cross-repo refusal, but resolution succeeded");
  };

  it("the cross-repo refusal names FLUME_DIR_RESOLVED_FOR as the stamp to unset", () => {
    // Both shapes the guard fires in: the stamp inherited beside its dir, and
    // the stamp inherited alone. The stamp is what the check keys on, so
    // neither remedy can omit it.
    const withDir = remedyVars(
      refusalOf({
        FLUME_DIR: otherRepoFlumeDir,
        FLUME_DIR_RESOLVED_FOR: otherRepoRoot,
      }).message,
    );
    const stampOnly = remedyVars(
      refusalOf({ FLUME_DIR_RESOLVED_FOR: otherRepoRoot }).message,
    );

    expect(withDir.length).toBeGreaterThan(0);
    expect(stampOnly.length).toBeGreaterThan(0);
    expect(withDir).toContain("FLUME_DIR_RESOLVED_FOR");
    expect(stampOnly).toContain("FLUME_DIR_RESOLVED_FOR");

    // And each stated remedy, applied verbatim, actually clears the refusal.
    const cases: Array<[NodeJS.ProcessEnv, string[]]> = [
      [
        {
          FLUME_DIR: otherRepoFlumeDir,
          FLUME_DIR_RESOLVED_FOR: otherRepoRoot,
        },
        withDir,
      ],
      [{ FLUME_DIR_RESOLVED_FOR: otherRepoRoot }, stampOnly],
    ];
    for (const [env, vars] of cases) {
      for (const name of vars) delete env[name];
      expect(resolveStateDirs(env, repoRoot).flumeDir).toBe(
        join(repoRoot, ".flume"),
      );
    }
  });

  it("the cross-repo refusal message omits an unset FLUME_DIR rather than printing undefined", () => {
    // An inherited stamp outlives the dir it was written beside whenever an
    // operator clears only FLUME_DIR. The refusal still fires — correctly —
    // but it has no dir value to quote.
    const message = refusalOf({
      FLUME_DIR_RESOLVED_FOR: otherRepoRoot,
    }).message;

    expect(message).not.toContain("undefined");
    expect(message).toContain("FLUME_DIR_RESOLVED_FOR");
    expect(message).toContain(otherRepoRoot);
    expect(message).toContain(repoRoot);
  });

  it("unsetting FLUME_DIR and FLUME_DIR_RESOLVED_FOR together resolves the state root under this repo", () => {
    const env: NodeJS.ProcessEnv = {
      FLUME_DIR: otherRepoFlumeDir,
      FLUME_DIR_RESOLVED_FOR: otherRepoRoot,
    };
    // Exactly this pair is what the message tells the operator to clear —
    // not FLUME_DIR alone (the stamp survives and re-refuses) and not the
    // stamp alone (resolution then lands in the other repo, the hazard).
    expect(new Set(remedyVars(refusalOf({ ...env }).message))).toEqual(
      new Set(["FLUME_DIR", "FLUME_DIR_RESOLVED_FOR"]),
    );

    delete env.FLUME_DIR;
    delete env.FLUME_DIR_RESOLVED_FOR;
    const { flumeDir, configDir } = resolveStateDirs(env, repoRoot);

    expect(flumeDir).toBe(join(repoRoot, ".flume"));
    expect(configDir).toBe(join(repoRoot, ".flume"));
    expect(env.FLUME_DIR_RESOLVED_FOR).toBe(resolve(repoRoot));
  });

  it("clearing FLUME_DIR alone leaves the stamp refusing, and clearing the stamp alone lands in the other repo", () => {
    // Why the remedy names the pair: each half taken alone is a trap. This is
    // the refusal's own justification, pinned.
    const dirCleared: NodeJS.ProcessEnv = {
      FLUME_DIR_RESOLVED_FOR: otherRepoRoot,
    };
    expect(() => resolveStateDirs(dirCleared, repoRoot)).toThrow(
      CrossRepoFlumeDirError,
    );

    const stampCleared: NodeJS.ProcessEnv = { FLUME_DIR: otherRepoFlumeDir };
    expect(resolveStateDirs(stampCleared, repoRoot).flumeDir).toBe(
      otherRepoFlumeDir,
    );
  });

  it("a stamp that agrees with the freshly-resolved repoRoot does not throw", () => {
    const env: NodeJS.ProcessEnv = {
      FLUME_DIR: resolve(join(repoRoot, ".flume")),
      FLUME_DIR_RESOLVED_FOR: resolve(repoRoot),
    };
    expect(() => resolveStateDirs(env, repoRoot)).not.toThrow();
  });

  it("a state root whose inherited stamp names its own checkout under a second spelling is not refused as a different repo's", async () => {
    const checkout = await mkFixtureRoot("flume-stamp-spelling-");
    // The link stands in for the checkout itself — the shape a cwd reached
    // through a linked path gives bay discovery — while the stamp this
    // process inherited was written against the checkout's real name. One
    // repo under two spellings, and the refusal is about two repos.
    const holder = await mkTempDir("flume-stamp-spelling-link-");
    try {
      const linked = join(holder, "checkout");
      await symlink(checkout, linked, "dir");
      // Non-vacuity, in the direction the title claims: the two names really
      // are distinct spellings of one directory, and the stamp really is
      // present and disagreeing character for character — the one condition
      // the guard fires on.
      expect(linked).not.toBe(checkout);
      expect(realpathSync.native(linked)).toBe(checkout);
      expect(resolve(checkout)).not.toBe(resolve(linked));

      const env: NodeJS.ProcessEnv = { FLUME_DIR_RESOLVED_FOR: checkout };
      const { flumeDir, configDir } = resolveStateDirs(env, linked);

      // Resolved against this invocation's own spelling, and the stamp
      // re-published in it: the fold decides identity, not what a child
      // inherits.
      expect(flumeDir).toBe(join(linked, ".flume"));
      expect(configDir).toBe(join(linked, ".flume"));
      expect(env.FLUME_DIR_RESOLVED_FOR).toBe(resolve(linked));
    } finally {
      await rm(holder, { recursive: true, force: true });
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it("an absolute FLUME_DIR with no FLUME_DIR_RESOLVED_FOR stamp never throws, whatever its shape (misfire repro)", () => {
    // Under the retired path-shape detection, an absolute FLUME_DIR whose
    // path happened to end in a `.flume` segment for what looks like a
    // different repo was refused even when typed fresh for THIS repo.
    // `/mnt/state/.flume` is exactly that shape — a deliberate relocation,
    // no stamp — and must compose.
    const env: NodeJS.ProcessEnv = { FLUME_DIR: resolve("/mnt/state/.flume") };
    expect(() => resolveStateDirs(env, repoRoot)).not.toThrow();
  });

  it("an other-repo-shaped FLUME_DIR with no stamp at all never throws either", () => {
    const env: NodeJS.ProcessEnv = { FLUME_DIR: otherRepoFlumeDir };
    expect(() => resolveStateDirs(env, repoRoot)).not.toThrow();
  });

  it("an out-of-tree relocation with no .flume ancestor at all composes", () => {
    const env: NodeJS.ProcessEnv = { FLUME_DIR: resolve("/var/dock/state") };
    expect(() => resolveStateDirs(env, repoRoot)).not.toThrow();
  });

  it("a relative FLUME_DIR resolves against this invocation's own cwd and carries no stamp, so it never triggers the check", () => {
    const env: NodeJS.ProcessEnv = { FLUME_DIR: "../other/repo/.flume" };
    expect(() => resolveStateDirs(env, repoRoot)).not.toThrow();
  });
});

/**
 * Bay discovery walk-up. `repoRoot` used to be a literal
 * `process.cwd()`; it now walks up looking for the nearest `.flume`,
 * mirroring git's `.git` resolution. `cwd` itself counts as inside the bay
 * (the `.flume`-resident-cwd special case skips the walk entirely); no
 * `.flume` anywhere up to the filesystem root falls back to `cwd` unchanged
 * so bootstrapping a fresh, undocked repo is unaffected.
 */
describe("resolveRepoRoot — bay discovery walk-up", () => {
  it("cwd itself holds .flume: returns cwd", async () => {
    const dir = await mkFixtureRoot("flume-walkup-");
    try {
      expect(resolveRepoRoot(dir)).toBe(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("cwd nested several levels below the bay: walks up to the nearest .flume", async () => {
    const dir = await mkFixtureRoot("flume-walkup-");
    try {
      const nested = join(dir, "src", "deep", "here");
      await mkdir(nested, { recursive: true });
      expect(resolveRepoRoot(nested)).toBe(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("cwd's basename is .flume: returns dirname(cwd) directly, no filesystem walk needed", () => {
    // A path that does not exist on disk at all — proves the special case
    // short-circuits on the basename check rather than falling into the
    // existsSync walk (which would otherwise fall back to cwd itself).
    const fake = join(resolve("/nonexistent-flume-fixture-root"), ".flume");
    expect(resolveRepoRoot(fake)).toBe(dirname(fake));
  });

  // The one fixture in this suite that cannot be rooted (`mkFixtureRoot`,
  // tests/helpers/fixtureRoot.ts): its subject *is* the walk reaching the
  // filesystem root without meeting a `.flume`, so planting one would delete
  // the behavior under test. It stays on a bare root and stays vulnerable to
  // a `.flume` littered above the host temp dir — a red here means the host
  // has one, not that the fallback regressed.
  it("no .flume anywhere above cwd: falls back to cwd unchanged", async () => {
    const dir = await mkTempDir("flume-walkup-nodock-");
    try {
      const nested = join(dir, "sub");
      await mkdir(nested, { recursive: true });
      expect(resolveRepoRoot(nested)).toBe(nested);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // `existsSync` collapsed every stat failure to `false`, so a `.flume` that
  // is on disk but unstattable read as "no bay here" and the walk carried on
  // past the operator's own bay — retargeting `repoRoot` and both state dirs
  // at an unrelated ancestor, with no line saying so. The probe now splits
  // ENOENT from the rest (`existsLoud`, src/fsProbe.ts).
  it("resolveRepoRoot throws when an ancestor .flume is present but unstattable", async () => {
    const outer = await mkFixtureRoot("flume-walkup-eloop-");
    try {
      const bay = join(outer, "bay");
      const nested = join(bay, "src", "deep");
      await mkdir(nested, { recursive: true });
      const unstattable = join(bay, ".flume");
      // Vacuity guard: the symlink below is the only thing at this path, so
      // the walk really does meet it first.
      expect(existsSync(unstattable)).toBe(false);
      // ELOOP — present, unstattable. Not a permission bit: a root-run test
      // would bypass that.
      await symlink(basename(unstattable), unstattable);
      expect(lstatSync(unstattable).isSymbolicLink()).toBe(true);
      // And the ancestor the old walk silently landed on is really there, so
      // the refusal replaces a wrong answer rather than a crash.
      expect(existsSync(join(outer, ".flume"))).toBe(true);

      expect(() => resolveRepoRoot(nested)).toThrow(/ELOOP/);
    } finally {
      await rm(outer, { recursive: true, force: true });
    }
  });

  // The throw above is the walk's; this is what an operator sees. The call
  // sits ahead of every try/catch in `main()`, so the throw fell through to
  // `main().catch` — a raw stack on stderr and an unclassified exit 1, the
  // one stat refusal in the CLI a caller could not key on
  // (`.claude/rules/platform-facts.md`, "Exit codes come from
  // `sysexits.h`"). It now maps to EX_IOERR with a `[flume]` line, as the
  // `status` probes do.
  it(
    "flume exits EX_IOERR naming the stat error when an ancestor .flume is present but unstattable",
    async () => {
      const outer = await mkFixtureRoot("flume-walkup-eloop-cli-");
      try {
        const bay = join(outer, "bay");
        const nested = join(bay, "src", "deep");
        await mkdir(nested, { recursive: true });
        const unstattable = join(bay, ".flume");
        // Vacuity guard: the symlink below is the only thing at this path, so
        // the walk out of `nested` really does meet it first.
        expect(existsSync(unstattable)).toBe(false);
        // ELOOP — present, unstattable. Not a permission bit: a root-run test
        // would bypass that.
        await symlink(basename(unstattable), unstattable);
        expect(lstatSync(unstattable).isSymbolicLink()).toBe(true);

        const status = await runCliStreams(nested, ["status"]);
        expect(status.code).toBe(EX_IOERR);
        expect(status.stderr).toContain("[flume]");
        expect(status.stderr).toMatch(/ELOOP/);
        // The walk's origin and the path it choked on are both named.
        expect(status.stderr).toContain(nested);
        expect(status.stderr).toContain(unstattable);
        // Not a raw stack dump through `main().catch`.
        expect(status.stderr).not.toMatch(/^\s+at /m);
        // And nothing ran over the unresolved root.
        expect(status.stdout).not.toContain("hibernating");
      } finally {
        await rm(outer, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * A chain.ts whose singleton phase records every `FLUME_*` key it observes
 * *inside the child tick process* to `<FLUME_DIR>/observed-env.json`. The
 * supervisor spawns the tick with no `env:` override, so what lands in that
 * file is exactly what the child inherited across the loop → tick boundary —
 * the write-back's reach made observable end-to-end.
 */
function envProbeChainSrc(phaseName: string): string {
  return (
    `import { writeFileSync } from "node:fs";\n` +
    `import { join } from "node:path";\n` +
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: ${JSON.stringify(phaseName)},\n` +
    `    description: "env probe",\n` +
    `    promptPath: "prompts/prompt.md",\n` +
    `    concurrency: "singleton",\n` +
    `    writablePaths: ["**"],\n` +
    `    gates: [],\n` +
    `    handoff: () => [],\n` +
    `  }],\n` +
    `  humanOnly: [],\n` +
    `},\n` +
    `agent: {\n` +
    `  name: "env-probe",\n` +
    `  async invoke() {\n` +
    `    writeFileSync(\n` +
    `      join(process.env.FLUME_DIR ?? "", "observed-env.json"),\n` +
    `      JSON.stringify(\n` +
    `        Object.fromEntries(\n` +
    `          Object.entries(process.env).filter(([k]) => k.startsWith("FLUME_")),\n` +
    `        ),\n` +
    `      ),\n` +
    `    );\n` +
    `    return { exitCode: 0, stdout: "", stderr: "" };\n` +
    `  },\n` +
    `} });\n`
  );
}

/**
 * CLI-STATEROOT-RESOLVE-BEFORE-DISPATCH — a chain whose factory (not a phase
 * agent) records `process.env.FLUME_DIR` to `<cwd>/observed-flume-dir.json`
 * at load time. Every chain-loading verb invokes the factory synchronously
 * (`loadChainModule`, `src/chainLoad.ts`), so the probe writes beside the
 * repo root the verb ran in.
 */
function loadTimeProbeChainSrc(): string {
  return (
    `import { writeFileSync } from "node:fs";\n` +
    `import { join } from "node:path";\n` +
    `export default () => {\n` +
    `  writeFileSync(\n` +
    `    join(process.cwd(), "observed-flume-dir.json"),\n` +
    `    JSON.stringify({ FLUME_DIR: process.env.FLUME_DIR }),\n` +
    `  );\n` +
    `  return { chain: {\n` +
    `    phases: [{\n` +
    `      name: "probe",\n` +
    `      description: "",\n` +
    `      promptPath: "prompts/prompt.md",\n` +
    `      concurrency: "singleton",\n` +
    `      writablePaths: ["**"],\n` +
    `      gates: [],\n` +
    `      handoff: () => [],\n` +
    `    }],\n` +
    `    humanOnly: [],\n` +
    `  } };\n` +
    `};\n`
  );
}

describe("state-dir resolution — real CLI", () => {
  it(
    "the CLI resolves flumeDir/configDir ahead of dispatch: a chain factory reading process.env.FLUME_DIR sees the canonicalized value, not the caller's raw relative one (CLI-STATEROOT-RESOLVE-BEFORE-DISPATCH)",
    async () => {
      const repo = await makeScratchRepo("flume-state-dirs-", "main");
      try {
        await writeRepoConfig(repo.dir, loadTimeProbeChainSrc());
        const observedPath = join(repo.dir, "observed-flume-dir.json");

        const ran = await runCli(repo.dir, ["check"], {
          ...hermeticEnv(),
          FLUME_DIR: "tmp/relative-state",
        });
        // Non-vacuity: the verb really loaded the chain, so the probe below
        // is reading a value this run wrote.
        expect(ran.code).toBe(0);
        expect(existsSync(observedPath)).toBe(true);

        const observed = JSON.parse(
          await readFile(observedPath, "utf8"),
        ) as { FLUME_DIR: string };
        expect(observed.FLUME_DIR).toBe(resolve(repo.dir, "tmp/relative-state"));
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  /**
   * The selector's absence at the command line. `--job <name>` was extracted
   * wherever it appeared and composed with every subcommand; nothing extracts
   * it now, so the leading spelling is an unknown command and the trailing one
   * is a stray positional the verb refuses. Both land on exit 2 — a typed
   * `--job` never silently resolves a root again.
   */
  it(
    "an invocation carrying --job exits 2",
    async () => {
      const repo = await makeScratchRepo("flume-state-dirs-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        // The state root `--job foo` used to resolve: on disk, so the refusal
        // below is the selector's absence and not a missing directory.
        await mkdir(join(repo.dir, ".flume", "jobs", "foo"), {
          recursive: true,
        });

        // Control: the same fixture answers the subcommand on its own.
        const bare = await runCli(repo.dir, ["status"]);
        expect(bare.code).toBe(0);

        const leading = await runCli(repo.dir, ["--job", "foo", "status"]);
        expect(leading.code).toBe(2);
        expect(leading.out).toContain("unknown command: --job");

        // Trailing, on a verb that consumes no positional of its own.
        const trailing = await runCli(repo.dir, ["tick", "--job", "foo"]);
        expect(trailing.code).toBe(2);

        const valueless = await runCli(repo.dir, ["--job"]);
        expect(valueless.code).toBe(2);
        expect(valueless.out).toContain("unknown command: --job");

        // Nothing was resolved under the name: no run touched the directory.
        expect(
          readdirSync(join(repo.dir, ".flume", "jobs", "foo")),
        ).toEqual([]);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  /**
   * The write-back's vocabulary, read off the child that consumes it. The
   * resolution publishes the two dirs and the provenance stamp; `FLUME_JOB`
   * was the fourth, and a var this resolution never reads is a var it never
   * writes.
   */
  it(
    "FLUME_JOB is not written back into a spawned tick's environment",
    async () => {
      const repo = await makeScratchRepo("flume-state-dirs-", "main");
      try {
        await writeRepoConfig(repo.dir, envProbeChainSrc("probe"));
        const bay = join(repo.dir, ".flume");
        new Baton(bay).wake("probe");

        const loop = await runCli(repo.dir, ["loop", "--max", "1"]);
        expect(loop.code).toBe(0);

        // Non-vacuity: the child tick really ran and really reported its env.
        const observed = JSON.parse(
          await readFile(join(bay, "observed-env.json"), "utf8"),
        ) as Record<string, string>;
        expect(observed.FLUME_DIR).toBe(bay);
        expect(observed.FLUME_CONFIG_DIR).toBe(bay);
        expect(observed.FLUME_DIR_RESOLVED_FOR).toBe(repo.dir);

        expect(Object.keys(observed)).not.toContain("FLUME_JOB");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * CLI-FLUMEDIR-PROVENANCE-STAMP — end-to-end through the real CLI: an
 * inherited `FLUME_DIR_RESOLVED_FOR` stamp pointing at a *different* repo
 * refuses (exit 2) instead of writing there. Mirrors the 2026-08-03
 * incident: a nested `flume wake` inherited its parent's `FLUME_DIR` rather
 * than resolving fresh against its own cwd. The stamp — not the path's
 * shape — is what makes this genuine inheritance: the outer process's own
 * `resolveStateDirs` write-back is what would have set
 * `FLUME_DIR_RESOLVED_FOR=<outer.dir>` alongside `FLUME_DIR` in the first
 * place, so a bare absolute `FLUME_DIR` with no stamp does not reproduce it.
 */
describe("flume — cross-repo FLUME_DIR inheritance refuses via the real CLI (CLI-FLUMEDIR-PROVENANCE-STAMP)", () => {
  it(
    "a flume invocation inheriting another repo's FLUME_DIR + FLUME_DIR_RESOLVED_FOR stamp refuses instead of writing to it",
    async () => {
      const outer = await makeScratchRepo("flume-state-dirs-", "main");
      const inner = await makeScratchRepo("flume-state-dirs-", "main");
      try {
        const outerFlumeDir = join(outer.dir, ".flume");
        await mkdir(outerFlumeDir, { recursive: true });

        const wake = await runCli(inner.dir, ["wake", "groom"], {
          ...hermeticEnv(),
          FLUME_DIR: outerFlumeDir,
          FLUME_DIR_RESOLVED_FOR: outer.dir,
        });

        expect(wake.code).toBe(2);
        expect(wake.out).toContain(outerFlumeDir);
        expect(wake.out).toContain(outer.dir);
        expect(wake.out).toContain(inner.dir);
        expect(existsSync(join(outerFlumeDir, "awake", "groom"))).toBe(false);
        // The inner fixture's bay is planted empty (`mkFixtureRoot`), so
        // "wrote nowhere" reads as "wrote nothing into its own bay either" —
        // a stricter claim than the bay's absence.
        expect(readdirSync(join(inner.dir, ".flume"))).toEqual([]);
      } finally {
        await outer.cleanup();
        await inner.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a bare absolute FLUME_DIR shaped like another repo's .flume, with no stamp, composes rather than refusing (misfire repro)",
    async () => {
      const outer = await makeScratchRepo("flume-state-dirs-", "main");
      const inner = await makeScratchRepo("flume-state-dirs-", "main");
      try {
        const outerFlumeDir = join(outer.dir, ".flume");
        await mkdir(outerFlumeDir, { recursive: true });

        const wake = await runCli(inner.dir, ["wake", "groom"], {
          ...hermeticEnv(),
          FLUME_DIR: outerFlumeDir,
        });

        expect(wake.code).toBe(0);
        expect(existsSync(join(outerFlumeDir, "awake", "groom"))).toBe(true);
      } finally {
        await outer.cleanup();
        await inner.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * The second state root in one checkout (`spec/jobs.md`, *The checkout is the
 * unit of isolation*). A downstream 0.19 report ran three efforts in one
 * clone, each with its own `FLUME_DIR`; the collision arrived several steps
 * later as git's `'flume/plan-derive' is already used by worktree at …`,
 * which names neither root. The evidence the refusal keys on is the bay
 * discovery already probes for, read two levels deeper — a bay holding a
 * chain is this run's config dir, and a bay holding one of the runtime's own
 * names is another root only when that name holds something, since a `flume
 * sleep` over the last standing flag empties `awake/` without removing it.
 */
describe("resolveStateDirs — the second state root in one checkout", () => {
  /**
   * A checkout whose bay already carries the runtime's own baton — a flag
   * standing in it, planted by the real writer (`Baton.wake`), because the
   * directory alone is what a run that slept its last phase leaves behind and
   * is no longer evidence of a root.
   */
  async function checkoutHoldingState(): Promise<string> {
    const checkout = await mkFixtureRoot("flume-second-root-");
    new Baton(join(checkout, ".flume")).wake("probe");
    return checkout;
  }

  it("a state root resolved in a checkout holding a different flume state root is refused naming both roots", async () => {
    const checkout = await checkoutHoldingState();
    try {
      const own = join(checkout, ".flume");
      const second = join(checkout, "second-state");
      await mkdir(second, { recursive: true });

      const env: NodeJS.ProcessEnv = { FLUME_DIR: second };
      let thrown: unknown;
      try {
        resolveStateDirs(env, checkout);
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(SecondStateRootError);
      const message = (thrown as Error).message;
      // Both roots and the checkout, so the operator is not left to work out
      // which two directories disagree.
      expect(message).toContain(second);
      expect(message).toContain(own);
      expect(message).toContain(`checkout ${checkout}`);
      // And the evidence: the runtime-owned name that made the bay a root.
      expect(message).toContain(STATE_ROOT_NAMES.awake);

      // Refused before the write-back, so neither root is published to a
      // child and nothing downstream composes a path from one.
      expect(env.FLUME_DIR).toBe(second);
      expect(env.FLUME_CONFIG_DIR).toBeUndefined();
      expect(env.FLUME_DIR_RESOLVED_FOR).toBeUndefined();
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it("a FLUME_DIR naming the checkout's own state root resolves unchanged", async () => {
    const checkout = await checkoutHoldingState();
    try {
      const own = join(checkout, ".flume");
      const env: NodeJS.ProcessEnv = { FLUME_DIR: own };
      const { flumeDir, configDir } = resolveStateDirs(env, checkout);

      expect(flumeDir).toBe(own);
      expect(configDir).toBe(own);
      expect(env.FLUME_DIR_RESOLVED_FOR).toBe(resolve(checkout));
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it("a FLUME_DIR naming the checkout's own state root through a symlink resolves rather than refusing as a second root", async () => {
    const checkout = await checkoutHoldingState();
    try {
      const own = join(checkout, ".flume");
      // A second on-disk spelling of the bay this run is already using —
      // what an operator produces by pointing FLUME_DIR at a link rather
      // than at the directory. One directory, two names, and the refusal is
      // about two directories.
      const alias = join(checkout, "bay-link");
      await symlink(own, alias, "dir");
      // Non-vacuity, in the direction the title claims: the two names really
      // are distinct spellings, they really are one directory, and the bay
      // really does hold the state that would otherwise make this a second
      // root.
      expect(alias).not.toBe(own);
      expect(realpathSync.native(alias)).toBe(own);
      expect(readdirSync(own)).toEqual([STATE_ROOT_NAMES.awake]);

      const env: NodeJS.ProcessEnv = { FLUME_DIR: alias };
      const { flumeDir, configDir } = resolveStateDirs(env, checkout);

      // Published in the spelling the operator typed: the fold decides
      // identity, not what a child inherits.
      expect(flumeDir).toBe(alias);
      expect(configDir).toBe(own);
      expect(env.FLUME_DIR_RESOLVED_FOR).toBe(resolve(checkout));
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it("a checkout reached through a symlinked path resolves its own bay rather than refusing it as a second root", async () => {
    const checkout = await checkoutHoldingState();
    // The link sits outside the checkout, because it stands in for the
    // checkout itself — the shape a cwd reached through a linked path gives
    // bay discovery.
    const holder = await mkTempDir("flume-second-root-link-");
    try {
      const linked = join(holder, "checkout");
      await symlink(checkout, linked, "dir");
      const own = join(checkout, ".flume");
      // Non-vacuity: the link resolves to the checkout, and the bay it
      // reaches is the one holding this run's state.
      expect(linked).not.toBe(checkout);
      expect(realpathSync.native(linked)).toBe(checkout);
      expect(readdirSync(join(linked, ".flume"))).toEqual([
        STATE_ROOT_NAMES.awake,
      ]);

      // The bay in the checkout's own spelling, resolved against the linked
      // one: the run's own state root under a second name, not a second root.
      const env: NodeJS.ProcessEnv = { FLUME_DIR: own };
      const { flumeDir, configDir } = resolveStateDirs(env, linked);

      expect(flumeDir).toBe(own);
      expect(configDir).toBe(join(linked, ".flume"));
      expect(env.FLUME_DIR_RESOLVED_FOR).toBe(resolve(linked));
    } finally {
      await rm(holder, { recursive: true, force: true });
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it("a bay holding only a chain is this run's config dir, and relocating state alone composes", async () => {
    const checkout = await mkFixtureRoot("flume-second-root-");
    try {
      await writeRepoConfig(checkout, minimalChainSrc());
      // Non-vacuity: the bay is on disk, so the case really is the shape the
      // refusal has to let through rather than a missing directory.
      expect(existsSync(join(checkout, ".flume", "chain.ts"))).toBe(true);
      expect(
        readdirSync(join(checkout, ".flume")).filter((name) =>
          (Object.values(STATE_ROOT_NAMES) as string[]).includes(name),
        ),
      ).toEqual([]);

      const relocated = join(checkout, "state");
      const env: NodeJS.ProcessEnv = { FLUME_DIR: relocated };
      const { flumeDir, configDir } = resolveStateDirs(env, checkout);

      expect(flumeDir).toBe(relocated);
      expect(configDir).toBe(join(checkout, ".flume"));
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it("a state root relocated beside a bay whose only runtime name is an empty directory resolves rather than refusing as a second root", async () => {
    const checkout = await mkFixtureRoot("flume-second-root-");
    try {
      const own = join(checkout, ".flume");
      // What a run that woke a phase and slept it leaves in the default
      // root: `Baton.wake` makes `awake/` for the flag and `Baton.sleep`
      // takes the flag back out without removing the directory, so the real
      // writer plants the empty directory this case is about rather than a
      // fixture's hand.
      const baton = new Baton(own);
      baton.wake("probe");
      baton.sleep("probe");
      // Non-vacuity, in the direction the title claims: the runtime name is
      // on disk, it is the bay's only entry, and it holds nothing.
      expect(readdirSync(own)).toEqual([STATE_ROOT_NAMES.awake]);
      expect(baton.awake()).toEqual([]);
      expect(readdirSync(join(own, STATE_ROOT_NAMES.awake))).toEqual([]);

      const relocated = join(checkout, "state");
      const env: NodeJS.ProcessEnv = { FLUME_DIR: relocated };
      const { flumeDir, configDir } = resolveStateDirs(env, checkout);

      expect(flumeDir).toBe(relocated);
      expect(configDir).toBe(own);
      expect(env.FLUME_DIR_RESOLVED_FOR).toBe(resolve(checkout));
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it("a bay whose only runtime name is a standing stop flag refuses the relocation", async () => {
    const checkout = await mkFixtureRoot("flume-second-root-");
    try {
      const own = join(checkout, ".flume");
      await mkdir(own, { recursive: true });
      // A flag is a file, and standing is the whole of what it carries — so
      // presence is the evidence, with no entry beneath it to count.
      await writeFile(join(own, STATE_ROOT_NAMES.stopFlag), "");
      expect(readdirSync(own)).toEqual([STATE_ROOT_NAMES.stopFlag]);

      const env: NodeJS.ProcessEnv = { FLUME_DIR: join(checkout, "state") };
      let thrown: unknown;
      try {
        resolveStateDirs(env, checkout);
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(SecondStateRootError);
      expect((thrown as Error).message).toContain(STATE_ROOT_NAMES.stopFlag);
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it(
    "a second state root's tick refuses at resolution rather than at worktree provisioning",
    async () => {
      const repo = await makeScratchRepo("flume-second-root-", "main");
      try {
        const own = join(repo.dir, ".flume");
        const second = join(repo.dir, "second-state");
        const marker = join(repo.dir, "agent-invoked");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));

        // Two roots in one checkout, each with the singleton phase awake:
        // the first root's tick is what holds `flume/probe`, and the second
        // is the one this case resolves.
        new Baton(own).wake("probe");
        new Baton(second).wake("probe");

        const ran = await runCli(repo.dir, ["tick"], {
          ...hermeticEnv(),
          FLUME_DIR: second,
        });

        expect(ran.code).toBe(2);
        expect(ran.out).toContain(second);
        expect(ran.out).toContain(own);
        expect(ran.out).toContain(`checkout ${repo.dir}`);

        // Ahead of provisioning: the second root has no worktree base, git
        // was never asked for the branch a tick mints, and the agent the
        // chain declares was never reached.
        expect(existsSync(join(second, STATE_ROOT_NAMES.worktrees))).toBe(false);
        expect(existsSync(marker)).toBe(false);
        const branches = await gitOut(repo.dir, [
          "for-each-ref",
          "--format=%(refname)",
          "refs/heads/",
        ]);
        expect(branches.trim()).toBe("refs/heads/main");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * A state root the tip claim's third line cannot spell (`spec/loop.md`, *The
 * loop lock and the tip claim*). The claim states the root its holder
 * resolved on one line of block text and its own decode trims that line, so
 * a root carrying a break or a fringe byte comes back to the refusal that
 * reads it — and to `flume status`'s claim row — as a neighbouring root,
 * confidently. The refusal used to sit at that write, three layers down and
 * past every verb's work; it sits where the operator's value resolves now.
 *
 * Each arm pins the misread it prevents through the real writer and the real
 * reader — `renderPidClaim` into `parsePidClaim` — rather than restating the
 * predicate here (`.claude/rules/engineering.md`, *A seam gate reads what
 * the real writer wrote*), so the pair that stopped disagreeing would red
 * this beside the refusal itself.
 *
 * Every arm's subject is the root the *resolution* produced, never the value
 * `FLUME_DIR` carried: the refusal reads that root and names it, and the two
 * are one string only where `resolve` happens to be identity on the value —
 * which it is for a rooted posix path on posix, and for nothing on win32.
 */
describe("resolveStateDirs — a state root no block line can state", () => {
  /** The instant the guard writer is driven with; nothing reads it. */
  const at = new Date("2026-01-02T03:04:05.000Z");

  /** What the claim's own writer-and-reader pair recovers for `root`. */
  const roundTripped = (root: string): string | undefined =>
    parsePidClaim(renderPidClaim(process.pid, at, root))?.stateRoot;

  it("a state root carrying a line break is refused where the roots resolve, naming the root and the byte", () => {
    // A posix path may hold a newline, and the claim's third line is block
    // text: stated through, it leaves a line naming the root's first half and
    // a fourth line no reader of this statement expects.
    const typed = `/srv/dock\n${join("/srv", "other")}`;
    // Every reading below is of the root the resolution produced, which is
    // the root a verb would work under and so the one the refusal names. The
    // operator's value is not that string wherever `resolve` re-spells it —
    // a drive letter prepended, separators flipped — which moves both the
    // string the message quotes and the index the break sits at.
    const root = resolve(typed);
    const breakAt = root.indexOf("\n");

    // The probed shape first, so the refusal below is pinned against the
    // misread it exists for and not against a predicate spelled twice.
    expect(
      renderPidClaim(process.pid, at, root)
        .split("\n")
        .filter((line) => line !== ""),
    ).toHaveLength(4);
    expect(roundTripped(root)).toBe(root.slice(0, breakAt));
    expect(roundTripped(root)).not.toBe(root);

    const env: NodeJS.ProcessEnv = { FLUME_DIR: typed };
    let thrown: unknown;
    try {
      resolveStateDirs(env, repoRoot);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(UnspellableStateRootError);
    const message = (thrown as Error).message;
    // The root, spelled so the byte inside it is visible at all, and the
    // byte itself with where it sits — an operator handed the path plainly
    // would be reading a sentence that ends early.
    expect(message).toContain(JSON.stringify(root));
    expect(message).toContain(`${JSON.stringify("\n")} at index ${breakAt}`);
    // The var that produced this root is the one the remedy names.
    expect(message).toContain("FLUME_DIR");

    // Refused before the write-back, so neither root is published and
    // nothing downstream composes a path from one. What stays in the env is
    // the operator's own value, untouched.
    expect(env.FLUME_DIR).toBe(typed);
    expect(env.FLUME_CONFIG_DIR).toBeUndefined();
    expect(env.FLUME_DIR_RESOLVED_FOR).toBeUndefined();

    // Non-vacuity: the same root with the break taken out resolves and
    // round-trips, so the refusal is the byte's and not the path's. Stated
    // resolved, which is what `flumeDir` comes back as on every host.
    const spellable = resolve(join("/srv", "dock"));
    expect(
      resolveStateDirs({ FLUME_DIR: spellable }, repoRoot).flumeDir,
    ).toBe(spellable);
    expect(roundTripped(spellable)).toBe(spellable);
  });

  it("a state root carrying trailing whitespace is refused where the roots resolve", () => {
    // The same defect without the break: the decode trims line three, so the
    // statement comes back as the neighbouring root one byte short. Only the
    // trailing side is reachable here — a resolved root is absolute, so it
    // carries no leading fringe — and the refusal takes the shared predicate
    // rather than a copy narrowed to the arms that are
    // (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
    const typed = `${join("/srv", "dock")} `;
    // The resolution's answer again, and the arm's premise is that the fringe
    // survives it: `resolve` roots a path and folds its separators, and trims
    // nothing off either end.
    const root = resolve(typed);
    expect(root.endsWith(" ")).toBe(true);

    expect(roundTripped(root)).toBe(root.slice(0, -1));
    expect(roundTripped(root)).not.toBe(root);

    const env: NodeJS.ProcessEnv = { FLUME_DIR: typed };
    let thrown: unknown;
    try {
      resolveStateDirs(env, repoRoot);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(UnspellableStateRootError);
    const message = (thrown as Error).message;
    expect(message).toContain(JSON.stringify(root));
    expect(message).toContain(`${JSON.stringify(" ")} at index ${root.length - 1}`);
    expect(env.FLUME_CONFIG_DIR).toBeUndefined();
    expect(env.FLUME_DIR_RESOLVED_FOR).toBeUndefined();

    // A tab is fringe too, and so is a carriage return — the arms the one
    // predicate covers that a copy keyed on `\n` and a space would drop.
    for (const forged of [`${join("/srv", "dock")}\t`, `${join("/srv", "dock")}\r`]) {
      const forgedRoot = resolve(forged);
      expect(roundTripped(forgedRoot)).toBe(forgedRoot.slice(0, -1));
      expect(() => resolveStateDirs({ FLUME_DIR: forged }, repoRoot)).toThrow(
        UnspellableStateRootError,
      );
    }

    // Non-vacuity in the direction the title claims: whitespace *inside* the
    // root is not fringe, so it resolves and round-trips as it is.
    const interior = resolve(join("/srv", "two docks"));
    expect(
      resolveStateDirs({ FLUME_DIR: interior }, repoRoot).flumeDir,
    ).toBe(interior);
    expect(roundTripped(interior)).toBe(interior);
  });

  it("the unspellable state root refusal names the root the resolution produced, not the value FLUME_DIR carried", () => {
    // The two arms above are driven with values `resolve` folds on win32 and
    // leaves alone on posix, so neither can tell the two spellings apart
    // here. This one is driven with a value the resolution rewrites on every
    // host: a `..` segment it folds away, and the fringe byte behind it. The
    // root it produces names a different directory than the typed value
    // reads as, and carries the same byte at a different index.
    const typed = "/srv/other/../dock ";
    const root = resolve(typed);
    expect(root).not.toBe(typed);
    expect(root.length - 1).not.toBe(typed.length - 1);
    expect(root.endsWith(" ")).toBe(true);

    let thrown: unknown;
    try {
      resolveStateDirs({ FLUME_DIR: typed }, repoRoot);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(UnspellableStateRootError);
    const message = (thrown as Error).message;
    // What the message states: the resolved root whole, and the byte at the
    // index it sits at in *that* string.
    expect(message).toContain(JSON.stringify(root));
    expect(message).toContain(`${JSON.stringify(" ")} at index ${root.length - 1}`);
    // And what it does not. Each negative is one exact spelling — the typed
    // value quoted, and the typed value's own index for the same byte —
    // against the engine's own sentence, which is this seam's whole output
    // and quotes nothing it was not handed. An operator reading either would
    // be sent to a directory the resolution had already folded away.
    expect(message).not.toContain(JSON.stringify(typed));
    expect(message).not.toContain(`at index ${typed.length - 1}`);

    // The misread the refusal prevents, through the real pair, for this root
    // too: the claim's reader recovers the neighbouring root one byte short.
    expect(roundTripped(root)).toBe(root.slice(0, -1));
    expect(roundTripped(root)).not.toBe(root);
  });

  it(
    "a verb handed an unspellable state root exits 2 before anything on disk moves",
    async () => {
      const repo = await makeScratchRepo("flume-unspellable-root-", "main");
      try {
        // The root the operator meant, awake, with an agent declared — so a
        // verb that reached its work would provision a base, mint a branch
        // and invoke that agent.
        const meant = join(repo.dir, "state");
        const marker = join(repo.dir, "agent-invoked");
        await writeRepoConfig(repo.dir, markerAgentChainSrc(marker));
        new Baton(meant).wake("probe");

        const refused = await runCli(repo.dir, ["tick"], {
          ...hermeticEnv(),
          FLUME_DIR: `${meant} `,
        });

        expect(refused.code).toBe(2);
        // The refusal's own sentence, so a verb that died on something else
        // cannot be read as having taken this one.
        expect(refused.out).toContain(JSON.stringify(`${meant} `));
        expect(refused.out).toContain(JSON.stringify(" "));
        // A sentence, not the raw-stack arm.
        expect(refused.out).not.toContain("    at ");

        // Nothing on disk moved: the root the verb was handed was never
        // made, the root it would have worked under has no worktree base,
        // git was never asked for the branch a tick mints, and the agent
        // the chain declares was never reached.
        expect(existsSync(`${meant} `)).toBe(false);
        expect(existsSync(join(meant, STATE_ROOT_NAMES.worktrees))).toBe(false);
        expect(existsSync(marker)).toBe(false);
        const branches = await gitOut(repo.dir, [
          "for-each-ref",
          "--format=%(refname)",
          "refs/heads/",
        ]);
        expect(branches.trim()).toBe("refs/heads/main");

        // The fixture is live, which is what makes the absences above the
        // refusal's work: the same verb over the root without the fringe
        // byte reaches the agent.
        await runCli(repo.dir, ["tick"], {
          ...hermeticEnv(),
          FLUME_DIR: meant,
        });
        expect(existsSync(marker)).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});
