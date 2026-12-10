/**
 * CLI env canonicalization.
 *
 * After resolution, `process.env.FLUME_DIR` / `process.env.FLUME_CONFIG_DIR`
 * must hold the **absolute resolved** state root, so a chain loaded later in
 * the same process (and any spawned child) reads one canonical value rather
 * than re-deriving the default or a coincidentally-equal `configDir`. Exercised
 * at the resolution seam (`resolveStateDirs`) for the env-unset (default) and
 * env-set-relative cases.
 */


import { existsSync, readdirSync, realpathSync } from "node:fs";
import {
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";



import { describe, expect, it, vi } from "vitest";

import { CLI_MODULE_IDENTITY, isInvokedDirectly } from "../src/cli.ts";
import { onDiskIdentity } from "../src/pathIdentity.ts";
import { buildFlumeApi } from "../src/flumeApi.ts";
// Barrel-export pin (.claude/rules/engineering.md "An export earns its
// consumer"): stopFlagPath is the chain-facing rule for `<flumeDir>/stop`,
// reachable from the package entry point as well as off the FlumeApi object.
// This import fails tsc if it drops from src/index.ts.
import { stopFlagPath as indexStopFlagPath } from "../src/index.ts";
import { Baton } from "../src/Baton.ts";


import {
  EX_IOERR,
  EX_MOUNT_DEAD,
} from "../src/exitCodes.ts";



import {
  awakeDir,
  DEFAULT_PENDING_REL,
  heldDir,
  loopLockPath,
  resolvePendingDir,
  stopFlagPath,
} from "../src/paths.ts";
import { entryFileName } from "../src/PendingSchema.ts";
import { gitCommonDir, tipClaimPath } from "../src/git.ts";

// The record path rule off the package surface, so the case locates a record
// the way a chain does rather than composing a path of its own.


import {
  tickVerdictPath,
} from "../src/tickVerdict.ts";

import { deadPid } from "./helpers/deadPid.ts";
import { denyDirectory, denyFile } from "./helpers/denial.ts";
import { mkFixtureRoot, mkTempDir } from "./helpers/fixtureRoot.ts";
import { HERMETIC_ENV_STRIP_KEYS, hermeticEnv } from "./helpers/gitEnv.ts";


import {
  minimalChainSrc,
  writeRepoConfig,
} from "./helpers/repoChain.ts";
import { makeScratchRepo, type ScratchRepo } from "./helpers/scratchRepo.ts";

import {
  seedQueue,
  supervisorPolicyChainSrc,
  writeCapabilityGatedPending,
  writeStuckEntryPending,
} from "./helpers/cliFixtures.ts";
import {
  CLI,
  SPAWN_BUDGET_MS,
  exec,
  runCli,
  runCliClosedStdout,
  runCliStreams,
} from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });



/**
 * `isInvokedDirectly` (`src/cli.ts`), the seam gating `main()`.
 * Unit-level rather than a subprocess: the seam takes `argv1` and answers
 * against this module's own `import.meta.url`, so calling it directly
 * exercises the exact comparison `main()` gates on, without the overhead of
 * spawning `tsx` per case. The side it answers *with* comes from the module
 * too — `CLI_MODULE_IDENTITY`, never this file's `CLI`, which is the
 * tester's own spelling of the same file and would re-author the half under
 * test (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 */
describe("isInvokedDirectly — CLI entry survives junctions", () => {
  it("argv[1] undefined is never direct (unchanged guard)", () => {
    expect(isInvokedDirectly(undefined)).toBe(false);
  });

  it("a plain module import runs nothing: this test process's own argv[1] never matches cli.ts", () => {
    // This suite imports cli.ts without ever invoking it as the entry
    // script — process.argv[1] here is the test runner's own entry, not
    // cli.ts's URL, so the seam must refuse it exactly as it would refuse
    // any other importer (tests, embedding).
    expect(isInvokedDirectly(process.argv[1])).toBe(false);
  });

  it("a throwing realpathSync leaves the CLI entry check answering rather than crashing the import", () => {
    // `realpathSync` throws on a path that is not on disk, so this is the
    // catch leg: what it must produce is an answer — the unresolved path,
    // folded — never an exception out of a module-level call the import
    // cannot catch.
    const missing = join(tmpdir(), "flume-cli-junction-missing", "cli.js");
    expect(() => isInvokedDirectly(missing)).not.toThrow();
    expect(isInvokedDirectly(missing)).toBe(false);
  });

  it("the CLI entry check's degraded leg reports the error that sent it there", () => {
    // The leg above, read for what it hands back rather than for whether it
    // throws. A degraded answer that discards its cause is the same string
    // as a resolved one, so a comparison decided by it can only ever red
    // naming a second spelling — which is all the windows lane has reported
    // from the junction case above. The cause rides beside the answer so
    // that red names the reason the resolving leg declined
    // (`.claude/rules/engineering.md`, *Loud or nothing*).
    const missing = join(tmpdir(), "flume-cli-junction-missing", "cli.js");
    const answered = onDiskIdentity(missing);

    // The folded answer is unchanged: nothing resolved, so the path stands.
    expect(answered.identity).toBe(missing);

    // And the leg that answered says so. `ENOENT` is the code both legs of
    // the platform split raise over an absent path — node's JS realpath and
    // libuv's native one alike — so the assertion holds wherever this suite
    // runs.
    expect(answered.unresolved).toBeInstanceOf(Error);
    expect((answered.unresolved as NodeJS.ErrnoException | undefined)?.code).toBe(
      "ENOENT",
    );

    // The resolving leg reports nothing, so `unresolved` reads as the leg
    // taken rather than as a field that is always populated. Without this,
    // the assertions above would pass over a value set unconditionally.
    expect(onDiskIdentity(CLI).unresolved).toBeUndefined();
  });

  it("the CLI entry check resolves a junctioned argv[1] to the same on-disk identity as the module's own path", async () => {
    // The junction is the only difference this case is about; the root's
    // own spelling is folded where every fixture root is
    // (`tests/helpers/fixtureRoot.ts`).
    const linkParent = await mkTempDir("flume-cli-junction-");
    const linkDir = join(linkParent, "src-link");
    try {
      await symlink(
        dirname(CLI),
        linkDir,
        process.platform === "win32" ? "junction" : "dir",
      );
      const junctioned = join(linkDir, "cli.ts");

      // The CONSUMER-TICKET shape: the raw invoked path differs from the file's
      // realpath — exactly what a junction- or symlink-based install
      // (pnpm's linked store) produces. Non-vacuity for the assertion below:
      // the fixture really produced a second spelling, and that spelling is
      // not already the identity the check compares against, so what the
      // case exercises is the fold rather than a raw string match.
      expect(junctioned).not.toBe(CLI);
      expect(junctioned).not.toBe(CLI_MODULE_IDENTITY.identity);
      expect(realpathSync(junctioned)).toBe(realpathSync(CLI));

      // The seam's comparison, asserted on the two values it compares — the
      // module's side read off the module itself, which is the half a caller
      // cannot spell without it. A red prints the two answers one file was
      // read as, each with the error behind it where a side never resolved;
      // `expect(false).toBe(true)` names neither.
      expect(onDiskIdentity(junctioned)).toEqual(CLI_MODULE_IDENTITY);

      expect(isInvokedDirectly(junctioned)).toBe(true);
    } finally {
      await rm(linkParent, { recursive: true, force: true });
    }
  });

  it("the CLI entry check's throwing leg compares the unresolved path folded into one alphabet", () => {
    // Both sides here are win32 spellings, which name no file on any lane
    // this suite runs on — win32 included, since no such install exists in a
    // test process — so `realpathSync` throws on each and both go through
    // `onDiskIdentity`'s catch leg. What that leg must do is fold: the
    // `\\?\` prefix `toNamespacedPath` put on one side is not on the other,
    // and a catch leg answering the path verbatim would read one file as
    // two. The namespaced side is spelled by win32's own `toNamespacedPath`
    // rather than by hand, because that is the writer whose prefix the check
    // has to read back, and `win32` answers in its alphabet on every host.
    //
    // The resolving leg's fold is not reachable from here: it needs a
    // `realpathSync` that answers namespaced, which only win32 produces and
    // only over a file that exists. It is pinned directly on the fold
    // instead — `plainPath` against `win32.toNamespacedPath`, in
    // `tests/paths.test.ts` — and the two legs share that one function, so
    // this case's subject is which leg spends it, never whether the fold is
    // right.
    // Why a namespaced answer needs folding at all:
    // `.claude/rules/platform-facts.md`, "realpathSync keeps the \\?\ prefix
    // only where nothing resolved".
    const cli = String.raw`C:\pnpm-store\flume\dist\cli.js`;
    const share = String.raw`\\build-host\tools\flume\dist\cli.js`;

    // The vacuity pin the pair rides: a composer that stopped prefixing would
    // hand both sides the same string and leave the assertions below green
    // over a fold that never ran.
    expect(win32.toNamespacedPath(cli)).not.toBe(cli);
    expect(win32.toNamespacedPath(share)).not.toBe(share);

    // Both sides took the degraded leg, which is what the title claims: the
    // fold under test is the one that leg spends, and a resolving answer
    // here would be a different case wearing this one's name.
    expect(onDiskIdentity(cli).unresolved).toBeDefined();
    expect(onDiskIdentity(share).unresolved).toBeDefined();

    // The answers are compared, never the causes: two absent paths throw two
    // errors naming two spellings, and it is the fold that has to agree.
    expect(onDiskIdentity(win32.toNamespacedPath(cli)).identity).toBe(
      onDiskIdentity(cli).identity,
    );

    // A UNC install answers the same way one prefix further out
    // (`\\?\UNC\host\share\…`): the fold restores the `\\` root rather than
    // eating it, so the host name is not silently re-read as a directory.
    expect(onDiskIdentity(win32.toNamespacedPath(share)).identity).toBe(
      onDiskIdentity(share).identity,
    );
  });
});

/**
 * The shared child-environment helper's `hermeticEnv()`
 * (`tests/helpers/gitEnv.ts`) strips every identity/provenance FLUME_* var
 * it knows of — a provenance stamp or a tip-claim PID leaked from the vitest
 * process's own env is exactly as capable of retargeting a spawned CLI as a
 * relocated state root is. The assertion below checks the invariant directly —
 * no key matching `/^FLUME_/` survives in its output — rather than restating a
 * copy of its delete set (`.claude/rules/engineering.md`, "Derived state is
 * computed, never restated beside its source"; CLI-HERMETICENV-COVERS-ALL-VARS
 * had hardcoded a name list here that fell behind hermeticEnv()'s own deletes
 * twice). `HERMETIC_ENV_STRIP_KEYS` below (imported from the harness, not
 * restated) only seeds realistic input (and keeps the test non-vacuous); it
 * plays no role in what gets checked, so a var added to `hermeticEnv()`'s strip
 * set — or one that leaks ambiently from an outer flume-on-flume invocation —
 * is caught without touching this file.
 *
 * The strip is by prefix, never by list: `flume loop` sets
 * `FLUME_QUARANTINED_SLUGS` in every tick child after the first quarantine,
 * and a chain may export `FLUME_WORKTREES_DIR` at load, so both arrive
 * ambiently whenever this suite runs as an afterMerge gate. A list-based
 * strip passed here and failed there, reverting every entry for the rest of
 * the run. A test wanting one of them sets it explicitly on top of
 * `hermeticEnv()`'s output; the second case below pins the unlisted key.
 */
describe("hermeticEnv — strips every identity/provenance FLUME_* var", () => {
  it("strips a FLUME_* key the harness never listed (a supervisor-set var arriving ambiently)", () => {
    const key = "FLUME_QUARANTINED_SLUGS";
    const prior = process.env[key];
    try {
      process.env[key] = "some-slug";
      expect(HERMETIC_ENV_STRIP_KEYS).not.toContain(key);
      expect(Object.keys(hermeticEnv())).not.toContain(key);
    } finally {
      if (prior === undefined) delete process.env[key];
      else process.env[key] = prior;
    }
  });

  it("carries no key matching /^FLUME_/ when identity/provenance vars are set", () => {
    const prior = Object.fromEntries(
      HERMETIC_ENV_STRIP_KEYS.map((key) => [key, process.env[key]]),
    );
    try {
      for (const key of HERMETIC_ENV_STRIP_KEYS) {
        process.env[key] = `outer-${key}`;
      }

      const leaked = Object.keys(process.env).filter((key) => /^FLUME_/.test(key));
      expect(leaked.length).toBeGreaterThan(0);

      const env = hermeticEnv();
      const survivors = Object.keys(env).filter((key) => /^FLUME_/.test(key));

      expect(survivors).toEqual([]);
    } finally {
      for (const [key, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});



/**
 * Cross-process loop lock at `<flumeDir>/loop.pid`. One supervisor
 * per state root: a second `flume loop` is refused while the recorded pid is
 * alive; a stale pidfile (dead pid) is reclaimed.
 *
 * The lock branch resolves before `superviseLoop` spawns any child tick, so
 * `--max 0` exercises both outcomes with a single real CLI subprocess each —
 * no chain.ts, no git repo, no child processes. That keeps these fast-lane
 * safe despite spawning the real `flume loop` (the lock lives inline in the
 * CLI's `main()`; only a real process can exercise it).
 */
describe("cross-process loop lock — real `flume loop` against <flumeDir>/loop.pid", () => {
  // LOOP-MAX-NONNUMERIC-ACCEPTED: the --max bound below resolves before the
  // lock branch above it, so — like the lock cases in this suite — these
  // exercise the real CLI with no chain.ts, no git repo, no child tick.
  it(
    "`--max abc` (non-numeric) exits 2 naming usage and spawns no tick",
    async () => {
      const dir = await mkFixtureRoot("flume-loop-max-");
      try {
        const r = await runCli(dir, ["loop", "--max", "abc"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume loop");
        expect(r.out).not.toContain("reached --max");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`--max` with no following value exits 2 naming usage and spawns no tick",
    async () => {
      const dir = await mkFixtureRoot("flume-loop-max-");
      try {
        const r = await runCli(dir, ["loop", "--max"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume loop");
        expect(r.out).not.toContain("reached --max");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`--max -1` (negative) exits 2 naming usage and spawns no tick",
    async () => {
      const dir = await mkFixtureRoot("flume-loop-max-");
      try {
        const r = await runCli(dir, ["loop", "--max", "-1"]);
        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume loop");
        expect(r.out).not.toContain("reached --max");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a loop start over a live loop.pid is refused naming the holder's pid, leaving the pidfile untouched",
    async () => {
      // A real git repo on a named branch (loop refuses outright
      // on detached HEAD, before ever reaching the lock check below).
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flumeDir = join(repo.dir, ".flume");
        const pidPath = join(flumeDir, "loop.pid");
        // The vitest worker itself plays the live prior supervisor — its pid
        // is guaranteed alive for the duration of the spawned loop.
        await mkdir(flumeDir, { recursive: true });
        await writeFile(pidPath, String(process.pid), "utf8");

        const r = await runCli(repo.dir, ["loop", "--max", "0"]);

        expect(r.code).toBe(1);
        expect(r.out).toContain(
          `another loop (pid ${process.pid}) already runs`,
        );
        // The refusal names the state root — the lock's scope is flumeDir,
        // not the repo (a relocated dock carries its lock with it).
        expect(r.out).toContain(flumeDir);
        expect(r.out).toContain("refusing");
        // The holder's pidfile survives the refused contender untouched.
        expect(await readFile(pidPath, "utf8")).toBe(String(process.pid));
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a loop start over an unreadable loop.pid refuses with the io-error exit code, naming the resolved lock path",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flumeDir = join(repo.dir, ".flume");
        // The path the verb itself resolves, off the engine's own accessor —
        // never a second spelling by the tester's hand.
        const pidPath = loopLockPath(flumeDir);
        await mkdir(flumeDir, { recursive: true });
        // Structural denial of the lock file: it stats present and refuses to
        // open, which is the one split the liveness read decides and the
        // probe above cannot reach. Before that read had a guard the throw
        // escaped to `main()`'s catch — a raw stack under exit 1, the same
        // code the live-holder refusal above takes while naming a pid this
        // case has none of. A failure past the open carries no path of its
        // own (`.claude/rules/platform-facts.md`, *A read that fails after
        // the open names no path*), so the refusal states the one it read or
        // the operator gets a bare name under a state root that may be
        // relocated.
        denyFile(pidPath);

        const r = await runCli(repo.dir, ["loop", "--max", "0"]);

        expect(r.code).toBe(EX_IOERR);
        expect(r.out).toContain(
          `[flume] loop refuses: loop lock at ${pidPath} failed to read`,
        );
        // An unknown holder is never reported as a known one, and no run
        // started over the lock.
        expect(r.out).not.toContain("already runs");
        expect(r.out).not.toContain("reached --max");
        // Neither guard is left behind: the lock path still holds exactly
        // what the fixture planted (a claim written over it would have had
        // to remove the directory first), and the tip claim is acquired only
        // past this refusal.
        expect(readdirSync(pidPath)).toEqual([]);
        const claimPath = tipClaimPath(
          await gitCommonDir(repo.dir),
          "refs/heads/main",
        );
        expect(existsSync(claimPath)).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a loop start over a loop.pid whose recorded pid is dead reclaims the lock: the loop runs and drops it on exit",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flumeDir = join(repo.dir, ".flume");
        const pidPath = join(flumeDir, "loop.pid");
        await mkdir(flumeDir, { recursive: true });
        await writeFile(pidPath, String(deadPid()), "utf8");
        // A chain, so the run this case is about is a real one: a `loop`
        // whose chain does not resolve ends mount-dead before it reaches
        // the baton at all.
        await writeRepoConfig(repo.dir, minimalChainSrc());

        const r = await runCli(repo.dir, ["loop", "--max", "0"]);

        // Not refused — the dead holder was reclaimed and the loop ran to
        // its stop. Nothing is awake in this fixture, so `--max 0` ends on
        // the empty baton rather than on the budget: the supervisor reads
        // the flags before it spends a child, and there was nothing to
        // start.
        expect(r.code).toBe(0);
        expect(r.out).not.toContain("refusing");
        expect(r.out).toContain("hibernating after 0 tick(s)");
        // The reclaiming loop took the lock over and dropped it on exit; a
        // refusal would have left the stale pidfile in place.
        expect(existsSync(pidPath)).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  // LOOP-LOCK-SHARES-LIVELOOPPID: the lock's liveness read and `flume
  // status`'s supervisor-liveness read both go through
  // `livePidClaimAt` (src/pidClaim.ts) — one probe, not two hand-rolled ones:
  // the loop reaches it through the stake it takes the lock with
  // (`stakePidClaim`), status through `liveLoopClaim`. This pins agreement so
  // a future one-sided change to either call site fails here instead of
  // silently diverging.
  it(
    "agrees with `flume status` on a live pid: loop refuses, status reports the same pid live",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flumeDir = join(repo.dir, ".flume");
        const pidPath = join(flumeDir, "loop.pid");
        await mkdir(flumeDir, { recursive: true });
        await writeFile(pidPath, String(process.pid), "utf8");

        const loopResult = await runCli(repo.dir, ["loop", "--max", "0"]);
        const statusResult = await runCli(repo.dir, ["status"]);

        expect(loopResult.code).toBe(1);
        expect(loopResult.out).toContain(
          `another loop (pid ${process.pid}) already runs`,
        );
        expect(statusResult.out).toContain(
          `supervisor pid ${process.pid} live`,
        );
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "agrees with `flume status` on a stale pid: loop reclaims, status reports it dead",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flumeDir = join(repo.dir, ".flume");
        const pidPath = join(flumeDir, "loop.pid");
        await mkdir(flumeDir, { recursive: true });
        await writeFile(pidPath, String(deadPid()), "utf8");
        // A chain, so the run this case is about is a real one: a `loop`
        // whose chain does not resolve ends mount-dead before it reaches
        // the baton at all.
        await writeRepoConfig(repo.dir, minimalChainSrc());

        // status first — before the loop below reclaims and removes the
        // pidfile out from under it.
        const statusResult = await runCli(repo.dir, ["status"]);
        const loopResult = await runCli(repo.dir, ["loop", "--max", "0"]);

        expect(statusResult.out).toContain(
          "loop.pid present, process dead — stale",
        );
        expect(loopResult.code).toBe(0);
        expect(loopResult.out).not.toContain("refusing");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * A fanout chain whose agent, only for the `ship-a` worktree, corrupts
 * one entry file under `<flumeDir>/plan/pending/` mid-invocation (same mechanism
 * `tests/Dispatcher.test.ts`'s ledger-refusal suite uses) and then
 * commits its declared file — so `commitPendingUpdate`'s rewrite read hits
 * an unparseable ledger after the cherry-pick and (gate-less) afterMerge
 * pass have already landed. The `DECLINE-B` entry never reaches the agent:
 * `shouldRun` declines it before invocation, so the wave
 * carries one shipped and one declined entry through the same refusal.
 */
function ledgerRewriteFailureChainSrc(phaseName: string): string {
  return (
    `import { execFileSync } from "node:child_process";\n` +
    `import { mkdirSync, writeFileSync } from "node:fs";\n` +
    `import { basename, join } from "node:path";\n` +
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: ${JSON.stringify(phaseName)},\n` +
    `    description: "ledger-rewrite failure probe",\n` +
    `    promptPath: "prompts/prompt.md",\n` +
    `    concurrency: "fanout",\n` +
    `    writablePaths: ["**"],\n` +
    `    gates: [],\n` +
    `    handoff: () => [],\n` +
    `    shouldRun: (ctx) => ctx.assignedEntry?.tag !== "DECLINE-B",\n` +
    `  }],\n` +
    `  humanOnly: [],\n` +
    `},\n` +
    `agent: {\n` +
    `  name: "ledger-rewrite-failure-probe",\n` +
    `  async invoke(inv) {\n` +
    `    const slug = basename(inv.cwd);\n` +
    `    if (slug === "ship-a") {\n` +
    `      const flumeDirEnv = process.env.FLUME_DIR ?? "";\n` +
    `      const entryPath = join(\n` +
    `        flumeDirEnv,\n` +
    `        ${JSON.stringify(DEFAULT_PENDING_REL)},\n` +
    `        ${JSON.stringify(entryFileName("SHIP-A"))},\n` +
    `      );\n` +
    `      writeFileSync(entryPath, "{ corrupted mid-wave, not json", "utf8");\n` +
    // Committed on trunk, not left on disk uncommitted: the rewrite read
    // this corruption targets now resolves the committed HEAD tip, never
    // the working tree (spec/pending.md "Dispatch reads come from the tip,
    // not the tree").
    `      const repoRoot = join(flumeDirEnv, "..");\n` +
    `      execFileSync(\n` +
    `        "git",\n` +
    `        ["add", "--", entryPath],\n` +
    `        { cwd: repoRoot },\n` +
    `      );\n` +
    `      execFileSync(\n` +
    `        "git",\n` +
    `        ["commit", "-q", "-m", "test: corrupt an entry mid-wave"],\n` +
    `        { cwd: repoRoot },\n` +
    `      );\n` +
    `      mkdirSync(join(inv.cwd, "src"), { recursive: true });\n` +
    `      writeFileSync(join(inv.cwd, "src", "a.ts"), "from-A\\n", "utf8");\n` +
    `      execFileSync("git", ["add", "--", "src/a.ts"], { cwd: inv.cwd });\n` +
    `      execFileSync(\n` +
    `        "git",\n` +
    `        ["commit", "-q", "-m", "build(SHIP-A): ship"],\n` +
    `        { cwd: inv.cwd },\n` +
    `      );\n` +
    `    }\n` +
    `    return { exitCode: 0, stdout: "", stderr: "" };\n` +
    `  },\n` +
    `} });\n`
  );
}

/**
 * spec/loop.md, "The tick verdict — one facts artifact" drift (b): a wave
 * whose `commitPendingUpdate` rewrite hits a `PendingParseFailure` after its
 * cherry-picks already landed writes the same `TickOutcome.verdict` a clean
 * completion would — `tests/Dispatcher.test.ts` proves that in memory. What
 * actually reaches disk depends on `tickVerb` (`src/cliTick.ts`) running its
 * `if (outcome.verdict) writeTickVerdict(...)` branch regardless of
 * `outcome.failed` — unverified until now, and only exercisable through the
 * real `tick` subprocess (`Dispatcher.tick()` alone never writes the file).
 * The wave here also mixes a shipped entry with a declined one, so both
 * facts must survive onto the on-disk artifact, not just the shipped tag the
 * existing single-entry suite already covers. Which slot settles first is the wave's
 * own business: the refusal's verdict is built where every slot has finished,
 * so the `declined` read below does not turn on it
 * (`tests/Dispatcher.test.ts`, the same block's two ordered cases).
 */
describe("flume tick — the tick verdict on disk after a ledger-rewrite PendingParseFailure (LOOP-WAVE-VERDICT-MULTIENTRY-COVERAGE)", () => {
  it(
    "a multi-entry wave (one shipped, one declined) whose commitPendingUpdate rewrite read hits a corrupt entry file still writes the wave's verdict to the phase's verdict file",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, ledgerRewriteFailureChainSrc("build"));
        const flumeDir = join(repo.dir, ".flume");
        const pendingDir = resolvePendingDir(flumeDir);
        await seedQueue(pendingDir, [
          {
            tag: "SHIP-A",
            gate: { kind: "open" },
            dependsOnForks: [],
            files: {
              new: [],
              edit: [{ path: "src/a.ts", description: "edit" }],
              retire: [],
            },
          },
          {
            tag: "DECLINE-B",
            gate: { kind: "open" },
            dependsOnForks: [],
            files: {
              new: [],
              edit: [{ path: "src/b.ts", description: "edit" }],
              retire: [],
            },
          },
        ]);
        // Committed, not left on disk uncommitted — the decide-read now
        // resolves the committed HEAD tip (spec/pending.md "Dispatch reads
        // come from the tip, not the tree").
        await exec("git", ["add", "--", pendingDir], {
          cwd: repo.dir,
        });
        await exec("git", ["commit", "-q", "-m", "test: seed SHIP-A/DECLINE-B"], {
          cwd: repo.dir,
        });
        new Baton(flumeDir).wake("build");

        const r = await runCli(repo.dir, ["tick"]);

        // Exit-69-worthy refusal — the ledger rewrite refused rather than
        // deriving a rewrite from a parse it never trusted.
        expect(r.code).toBe(EX_MOUNT_DEAD);
        expect(
          await readFile(join(pendingDir, entryFileName("SHIP-A")), "utf8"),
        ).toBe("{ corrupted mid-wave, not json");

        // The defect this test pins: the on-disk artifact, not just the
        // in-memory outcome, must carry both the shipped tag and the
        // declined sibling.
        const verdictPath = tickVerdictPath(flumeDir, "build");
        const verdict = JSON.parse(await readFile(verdictPath, "utf8")) as {
          phaseName: string;
          tags: string[];
          committed: boolean;
          declined?: boolean;
          shippedTags: string[];
          mergeOutcomes: {
            tag?: string;
            outcome: string;
            baseSha?: string;
            headSha?: string;
          }[];
        };

        expect(verdict.phaseName).toBe("build");
        // Nothing shipped: the rewrite refused inside SHIP-A's candidate, so
        // the fast-forward never ran and trunk never named the span. Both
        // entries still reach the artifact, which is what this pins.
        expect(verdict.committed).toBe(false);
        expect(verdict.shippedTags).toEqual([]);
        expect([...verdict.tags].sort()).toEqual(["DECLINE-B", "SHIP-A"]);
        expect(verdict.declined).toBe(true);
        expect(verdict.mergeOutcomes).toEqual([]);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * Real CLI seam — `Chain.supervisorPolicy` reaching `flume loop`'s
 * supervisor end-to-end (`loopVerb`'s best-effort chain resolve →
 * `superviseLoop` forwarding, `src/cliLoop.ts`).
 * `tests/loopSupervisor.test.ts`'s "supervisor policy knobs" suite already
 * proves the quarantine/abort-backstop mechanics themselves at the
 * `superviseLoop` options seam with a stubbed
 * `runTick`; this suite proves only that the CLI's real chain-load-and-
 * forward wiring carries the declared block there at all — nothing
 * upstream of that seam is re-tested here.
 *
 * `writeStuckEntryPending` above manufactures a genuine, deterministic
 * pre-tick worktree-provisioning failure without mocking `git`: with
 * `FLUME_WORKTREES_DIR` pointed at a path this suite pre-creates as a
 * plain FILE, `createWorktree`'s `mkdir(dirname(path), { recursive: true
 * })` throws the identical Node `EEXIST` every attempt.
 */
describe("flume loop — supervisorPolicy reaching the real CLI", () => {
  it(
    "a chain declaring no supervisorPolicy: a tagged provisioning failure quarantines once, then the run is unchanged through --max (the shipped default)",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      const wtDir = await mkTempDir("flume-wt-collision-");
      try {
        await writeRepoConfig(repo.dir, supervisorPolicyChainSrc(undefined));
        await writeStuckEntryPending(repo.dir);
        new Baton(join(repo.dir, ".flume")).wake("build");

        const collision = join(wtDir, "wt-collision");
        await writeFile(collision, "not a directory\n", "utf8");

        const r = await runCli(repo.dir, ["loop", "--max", "5"], {
          ...hermeticEnv(),
          FLUME_WORKTREES_DIR: collision,
        });

        // One tick errored (the provisioning failure) and nothing ever
        // shipped — the exit-code contract.
        expect(r.code).toBe(1);
        expect(r.out).toContain("reached --max 5");
        expect(r.out).not.toContain("aborting after");
        // Quarantined exactly once — the default "run" scope removes
        // STUCK-ENTRY from picking after its first failure, so ticks 2-5
        // see nothing pickable rather than re-attempting the same wall.
        const quarantineMentions = (
          r.out.match(/quarantining STUCK-ENTRY/g) ?? []
        ).length;
        expect(quarantineMentions).toBe(1);
      } finally {
        await repo.cleanup();
        await rm(wtDir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    'a chain declaring supervisorPolicy: { quarantineScope: "none", abortThreshold: 2 } aborts on the 2nd consecutive identical failure — the override reaches the real supervisor',
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      const wtDir = await mkTempDir("flume-wt-collision-");
      try {
        await writeRepoConfig(
          repo.dir,
          supervisorPolicyChainSrc({
            quarantineScope: "none",
            abortThreshold: 2,
          }),
        );
        await writeStuckEntryPending(repo.dir);
        new Baton(join(repo.dir, ".flume")).wake("build");

        const collision = join(wtDir, "wt-collision");
        await writeFile(collision, "not a directory\n", "utf8");

        const r = await runCli(repo.dir, ["loop", "--max", "10"], {
          ...hermeticEnv(),
          FLUME_WORKTREES_DIR: collision,
        });

        // "none" keeps STUCK-ENTRY pickable every tick (never quarantined),
        // so the identical signature repeats and the backstop trips at the
        // declared threshold of 2 — never burning to --max 10, and never
        // falling through to the untouched shipped default of 3.
        expect(r.code).toBe(1);
        expect(r.out).toContain("aborting after 2 tick(s)");
        expect(r.out).toContain("2 consecutive ticks");
        expect(r.out).not.toContain("reached --max 10");
        expect(r.out).not.toContain("quarantining STUCK-ENTRY");
      } finally {
        await repo.cleanup();
        await rm(wtDir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * `flume status` surfaces supervisor liveness beside the awake
 * markers. Incident (2026-07-29): `status` read baton markers only and
 * printed "hibernating" while a prior supervisor was still alive, so the
 * operator deleted `loop.pid` on a stale assumption. Same pid-liveness
 * shape as the loop-lock tests above (`liveLoopPid`, `src/pidClaim.ts`), applied
 * to a bare `.flume/loop.pid` rather than a relocated root's.
 */
describe("flume status — supervisor liveness", () => {
  /**
   * The supervisor-liveness rows of a listing, read as whole lines — both
   * spellings the verb prints for a present `loop.pid`, so a negative over
   * this block still fires when either lands. Over the whole output the same
   * negative turns on whatever else the listing quotes — a refusal naming the
   * fixture's interpolated temp path, which carries the case's own words —
   * rather than on the row the case is about
   * (`.claude/rules/posture-sweep.md`, *Standing lenses*).
   */
  const supervisorRows = (out: string): string =>
    out
      .split("\n")
      .filter(
        (line) =>
          line.startsWith("supervisor pid") ||
          line.startsWith("loop.pid present,"),
      )
      .join("\n");

  it("names the pid of a live supervisor", async () => {
    const dir = await mkFixtureRoot("flume-status-live-");
    try {
      const flumeDir = join(dir, ".flume");
      // The vitest worker itself plays the live supervisor — its own pid is
      // guaranteed alive for the duration of this test.
      await writeFile(join(flumeDir, "loop.pid"), String(process.pid), "utf8");

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).toContain(`supervisor pid ${process.pid} live`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("reports a stale pidfile when the recorded pid is dead", async () => {
    const dir = await mkFixtureRoot("flume-status-stale-");
    try {
      const flumeDir = join(dir, ".flume");
      await writeFile(join(flumeDir, "loop.pid"), String(deadPid()), "utf8");

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).toContain("loop.pid present, process dead — stale");
      expect(supervisorRows(r.out)).not.toContain("supervisor pid");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume status exits non-zero when loop.pid exists but cannot be stat'd", async () => {
    const dir = await mkFixtureRoot("flume-status-unstattable-pid-");
    try {
      const flumeDir = join(dir, ".flume");
      // A self-referential symlink reproduces a non-ENOENT stat failure
      // (ELOOP) without relying on permission bits a root-run test could
      // bypass — the same approach the friction/pending read cases take with
      // EISDIR. `existsSync` collapses it to "absent", which printed no
      // supervisor line at all over a `loop.pid` that is there
      // (`.claude/rules/engineering.md`, "Loud or nothing").
      await symlink("loop.pid", join(flumeDir, "loop.pid"));

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(EX_IOERR);
      expect(r.out).toContain("loop.pid");
      expect(r.out).toContain("failed to read");
      expect(supervisorRows(r.out)).not.toContain("supervisor pid");
      expect(supervisorRows(r.out)).not.toContain("stale");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume status refuses an unreadable loop.pid naming the resolved lock path", async () => {
    const dir = await mkFixtureRoot("flume-status-unreadable-pid-");
    try {
      const flumeDir = join(dir, ".flume");
      // The path the verb itself resolves, off the engine's own accessor —
      // never a second spelling by the tester's hand.
      const pidPath = loopLockPath(flumeDir);
      // A directory at the path stats fine and refuses to open (EISDIR), so
      // it separates the presence probe from the claim read the way a symlink
      // loop cannot: the case above never reached `liveLoopClaim`, and this
      // one is the whole of what that reader decides. Before the read joined
      // the probe's guard it threw past the verb into `main()`'s catch — a
      // raw stack and exit 1, the one exit `status` is specced never to take.
      // A failure past the open carries no path of its own
      // (`.claude/rules/platform-facts.md`, *A read that fails after the open
      // names no path*), so the refusal states the one it read or the
      // operator gets a bare name under a state root that may be relocated.
      await mkdir(pidPath);

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(EX_IOERR);
      expect(r.out).toContain(
        `[flume] status: loop lock at ${pidPath} failed to read`,
      );
      expect(supervisorRows(r.out)).not.toContain("supervisor pid");
      expect(supervisorRows(r.out)).not.toContain("process dead — stale");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume status refuses an obstructed state root with the io-error exit code rather than a raw stack", async () => {
    // Not `mkFixtureRoot`: the bay this fixture plants is the subject, and it
    // is planted *obstructed* — a plain file where the state root belongs.
    // Bay discovery stops at it (it is present, so `existsLoud` answers
    // there), resolution names it, and nothing under it can be read or made —
    // for `status`, the baton's listing of `awake/`. Before the resolution
    // grew its guard the throw escaped to `main()`'s catch: a raw stack and
    // exit 1, the one exit `status` is specced never to take (spec/cli.md,
    // "Subcommand surface").
    const dir = await mkTempDir("flume-status-obstructed-root-");
    try {
      const flumeDir = join(dir, ".flume");
      await writeFile(flumeDir, "not a directory\n", "utf8");

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(EX_IOERR);
      // The root the verb resolved, not the leaf the errno happens to carry:
      // `<root>/.flume/awake` alone leaves the operator to infer which state
      // root a walk — or a relocating `FLUME_DIR` — picked.
      expect(r.out).toContain(`[flume] state root at ${flumeDir} failed to open`);
      expect(r.out).not.toContain("hibernating");
      expect(r.out).not.toContain("    at ");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("is unchanged from today when no pidfile exists", async () => {
    const dir = await mkFixtureRoot("flume-status-nopid-");
    try {
      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(supervisorRows(r.out)).not.toContain("supervisor pid");
      expect(supervisorRows(r.out)).not.toContain("stale");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});

describe("the verbs whose whole file read is the state root", () => {
  /**
   * The same refusal at the three verbs beside `status` whose only file read
   * is the state root itself, and at `render`, whose dispatcher is
   * constructed against that root before any arm of its own is reached. Each
   * ran the obstruction straight into `main()`'s catch — a raw stack and exit
   * 1 — until the refusal moved to the resolution every verb passes through
   * (`spec/loop.md`, *Exit codes — the run never lies to CI*).
   *
   * Each verb states its own case rather than riding a table: the claim is
   * per-verb, and a title is what a queue entry cites.
   */
  async function runOverObstructedRoot(
    argv: string[],
  ): Promise<{ out: string; code: number; flumeDir: string }> {
    // Not `mkFixtureRoot`: the obstruction is the fixture's whole point, so a
    // plain file is planted where the state root belongs and discovery stops
    // at it.
    const dir = await mkTempDir("flume-obstructed-root-");
    try {
      const flumeDir = join(dir, ".flume");
      await writeFile(flumeDir, "not a directory\n", "utf8");
      return { ...(await runCli(dir, argv)), flumeDir };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it(
    "flume wake refuses an obstructed state root with EX_IOERR naming the resolved root",
    async () => {
      const { out, code, flumeDir } = await runOverObstructedRoot([
        "wake",
        "plan",
      ]);

      expect(code).toBe(EX_IOERR);
      expect(out).toContain(`[flume] state root at ${flumeDir} failed to open`);
      // Never the raw stack it answered with before, and never the statement
      // that the flag moved — no flag can be written under this root.
      expect(out).not.toContain("    at ");
      expect(out).not.toContain("woke plan");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume sleep refuses an obstructed state root with EX_IOERR naming the resolved root",
    async () => {
      const { out, code, flumeDir } = await runOverObstructedRoot([
        "sleep",
        "plan",
      ]);

      expect(code).toBe(EX_IOERR);
      expect(out).toContain(`[flume] state root at ${flumeDir} failed to open`);
      // `sleep` over an absent flag is a no-op that exits 0, so the reading
      // this refusal must never take is exactly its success line.
      expect(out).not.toContain("    at ");
      expect(out).not.toContain("slept plan");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume stop refuses an obstructed state root with EX_IOERR naming the resolved root",
    async () => {
      const { out, code, flumeDir } = await runOverObstructedRoot(["stop"]);

      expect(code).toBe(EX_IOERR);
      expect(out).toContain(`[flume] state root at ${flumeDir} failed to open`);
      // The flag write is this verb's whole effect, and its statement is what
      // an operator reads as "the stop is filed".
      expect(out).not.toContain("    at ");
      expect(out).not.toContain("a live supervisor finishes its in-flight");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume render refuses an obstructed state root with EX_IOERR naming the resolved root",
    async () => {
      const { out, code, flumeDir } = await runOverObstructedRoot([
        "render",
        "plan",
      ]);

      expect(code).toBe(EX_IOERR);
      expect(out).toContain(`[flume] state root at ${flumeDir} failed to open`);
      // Not the mount-dead reading either: the chain is never reached, and
      // "nothing resolved" would send the operator after a chain that is fine.
      expect(out).not.toContain("    at ");
      expect(out).not.toContain("render: nothing resolved");
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * The seam those cases refuse at stats the resolved state root, which proves
 * it is a directory and nothing about whether anything can be *made* under it.
 * A plain file at `<flumeDir>/awake` walks straight past that stat and fails
 * the baton's own `mkdir` with `EEXIST` — on every host and for every uid,
 * which is why the shape instrument reaches it with no mode
 * (`tests/helpers/denial.ts`). Uncaught, that throw was `main()`'s raw stack
 * and exit 1 at every verb, the one exit none of them may take
 * (`spec/loop.md`, *Exit codes — the run never lies to CI*).
 *
 * `wake` is the verb whose whole effect is a flag under that directory, so its
 * success line is exactly the reading this refusal must never take.
 */
it(
  "flume wake exits EX_IOERR naming the resolved state root when the awake directory cannot be made",
  async () => {
    const dir = await mkFixtureRoot("flume-unwritable-awake-");
    try {
      const flumeDir = join(dir, ".flume");

      // Non-vacuity, in the order the instrument asks for: the verb answers
      // over this fixture first — making the very directory denied below — so
      // the refusal is the obstruction's and not a fixture that could never
      // have woken a phase (`.claude/rules/engineering.md`, *A green verdict
      // is proven non-vacuous*).
      const woke = await runCli(dir, ["wake", "plan"]);
      expect(woke.code).toBe(0);
      expect(woke.out).toContain("woke plan");

      denyDirectory(awakeDir(flumeDir));

      const refused = await runCli(dir, ["wake", "plan"]);

      expect(refused.code).toBe(EX_IOERR);
      // The root this process resolved, not the leaf the errno carried:
      // `<root>/.flume/awake` alone leaves the operator to infer which state
      // root a walk — or a relocating `FLUME_DIR` — picked.
      expect(refused.out).toContain(
        `[flume] state root at ${flumeDir} cannot be written`,
      );
      expect(refused.out).not.toContain("    at ");
      expect(refused.out).not.toContain("woke plan");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  SPAWN_BUDGET_MS,
);

/**
 * The `mkdir` that case denies is one of two writes those verbs make under the
 * resolved root: each then writes a **leaf** in it, and a directory standing
 * where that leaf belongs walks past every stat and every `mkdir -p` above it
 * to fail the write with `EISDIR`. Raw, that throw was `main()`'s stack and
 * exit 1 one line below the `mkdir` that exits `EX_IOERR` naming the root — the
 * same failure of the same root reported two ways, which is the shallow-fix
 * signature (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 *
 * `EISDIR` needs no permission bit, so the structural instrument reaches both
 * on every host and for every uid (`tests/helpers/denial.ts`;
 * `.claude/rules/platform-facts.md`, "`chmod` denies nothing on win32").
 */
it(
  "flume stop exits EX_IOERR naming the resolved state root when the stop flag cannot be written",
  async () => {
    const dir = await mkFixtureRoot("flume-unwritable-stop-flag-");
    try {
      const flumeDir = join(dir, ".flume");

      // Non-vacuity in the instrument's order: the verb answers over this
      // fixture first — writing the very leaf denied below — so the refusal is
      // the obstruction's and not a fixture that could never have stopped a
      // run (`.claude/rules/engineering.md`, *A green verdict is proven
      // non-vacuous*).
      const stopped = await runCli(dir, ["stop"]);
      expect(stopped.code).toBe(0);
      expect(stopped.out).toContain(`[flume] wrote ${stopFlagPath(flumeDir)}`);

      denyFile(stopFlagPath(flumeDir));

      const refused = await runCli(dir, ["stop"]);

      expect(refused.code).toBe(EX_IOERR);
      // The root this process resolved, not the leaf the errno carried — the
      // reading the `mkdir` one line above already gives.
      expect(refused.out).toContain(
        `[flume] state root at ${flumeDir} cannot be written`,
      );
      expect(refused.out).not.toContain("    at ");
      // The statement `stop` prints on success is exactly what a refusal must
      // never print: an operator reading it walks away believing the
      // supervisor will wind down.
      expect(refused.out).not.toContain("[flume] wrote ");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  SPAWN_BUDGET_MS,
);

/**
 * The baton's own leaf, denied the same way: `<flumeDir>/awake` is a directory
 * `wake`'s own `mkdir -p` is happy with, and `<flumeDir>/awake/<phase>` is
 * where the flag write one line past it lands.
 */
it(
  "flume wake exits EX_IOERR naming the resolved state root when the awake flag cannot be written",
  async () => {
    const dir = await mkFixtureRoot("flume-unwritable-awake-flag-");
    try {
      const flumeDir = join(dir, ".flume");

      const woke = await runCli(dir, ["wake", "plan"]);
      expect(woke.code).toBe(0);
      expect(woke.out).toContain("woke plan");

      denyFile(join(awakeDir(flumeDir), "plan"));

      const refused = await runCli(dir, ["wake", "plan"]);

      expect(refused.code).toBe(EX_IOERR);
      expect(refused.out).toContain(
        `[flume] state root at ${flumeDir} cannot be written`,
      );
      expect(refused.out).not.toContain("    at ");
      // A phase reported awake that carries no token is a wake the next tick
      // reads as a flag standing with an empty token (`src/Baton.ts`,
      // `BatonToken`) — the success line is the one reading this refusal must
      // not leave behind.
      expect(refused.out).not.toContain("woke plan");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  SPAWN_BUDGET_MS,
);

/**
 * Reading the baton creates nothing, and an absent awake-flag directory is the
 * empty baton (`spec/loop.md`, *Baton — presence wakes, absence hibernates*).
 * The `mkdir` the two cases above deny is `wake`'s, not every verb's: a read
 * verb answers over the state root and leaves it as it found it.
 */
it(
  "flume status over a state root with no awake-flag directory prints hibernating and writes nothing",
  async () => {
    const dir = await mkFixtureRoot("flume-status-untouched-root-");
    try {
      const flumeDir = join(dir, ".flume");
      // Non-vacuity, in the direction the title claims: the bay is there and
      // holds nothing, so anything standing in it afterwards is this verb's.
      expect(readdirSync(flumeDir)).toEqual([]);

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).not.toContain("    at ");
      expect(readdirSync(flumeDir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  SPAWN_BUDGET_MS,
);

/**
 * Absence is the only failure that reads as empty. A baton directory that is
 * **present** and cannot be read — obstructed by a plain file here, which
 * denies on every host and for every uid (`tests/helpers/denial.ts`) — is a
 * state root this verb never resolved, so it refuses at `EX_IOERR` naming it
 * rather than printing `hibernating` over it or falling to `main()`'s raw
 * stack and exit 1, the one exit `status` may not take (`spec/loop.md`, *Exit
 * codes — the run never lies to CI*).
 *
 * The refusal is the **read**'s, not a `mkdir`'s: before the narrowing this
 * same fixture answered with the write refusal, because constructing the
 * baton was itself a write.
 */
it(
  "a baton read over an obstructed awake-flag directory refuses at 74 naming the path",
  async () => {
    const dir = await mkFixtureRoot("flume-status-obstructed-awake-");
    try {
      const flumeDir = join(dir, ".flume");

      // Non-vacuity, in the order the instrument asks for: the verb reads
      // this baton first — over the directory the real writer made — so the
      // refusal below is the obstruction's and not a fixture that could never
      // have reported a phase awake.
      expect((await runCli(dir, ["wake", "plan"])).code).toBe(0);
      const read = await runCli(dir, ["status"]);
      expect(read.code).toBe(0);
      expect(read.out).toContain("awake: plan");

      denyDirectory(awakeDir(flumeDir));

      const refused = await runCli(dir, ["status"]);

      expect(refused.code).toBe(EX_IOERR);
      // The root this process resolved and the directory under it that would
      // not open: the errno's leaf alone leaves the operator to infer which
      // state root a walk — or a relocating `FLUME_DIR` — picked.
      expect(refused.out).toContain(
        `[flume] state root at ${flumeDir} cannot be read`,
      );
      expect(refused.out).toContain(awakeDir(flumeDir));
      expect(refused.out).not.toContain("    at ");
      // Never the reading an absent directory gets: a baton that will not
      // read is not an empty one.
      expect(refused.out).not.toContain("hibernating");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  SPAWN_BUDGET_MS,
);

/**
 * `sleep`'s whole effect after the narrowing is removing one flag, so that
 * unlink is the write its refusal has to ride: a flag that is there and will
 * not go is a phase left awake by a verb that reported success, which the
 * loop runs again forever (`.claude/rules/engineering.md`, *Loud or
 * nothing*).
 *
 * The denial lands on the flag's **parent** on purpose — the one converse the
 * platform page sanctions (`.claude/rules/platform-facts.md`, *win32 reports
 * a path through a non-directory as not found*; `tests/helpers/denial.ts`).
 * That removal's silent arm is a descent rather than an errno fold, and an
 * obstructed ancestor is the only input that exercises it: denying the leaf
 * instead plants a directory where the flag stands, which the unlink refuses
 * on its own and leaves the descent unexercised.
 */
it(
  "flume sleep over an unwritable awake-flag directory refuses with the state-root write refusal",
  async () => {
    const dir = await mkFixtureRoot("flume-unremovable-awake-flag-");
    try {
      const flumeDir = join(dir, ".flume");

      // Non-vacuity in the instrument's order: the verb answers over this
      // fixture first — removing the very flag the denial below obstructs.
      expect((await runCli(dir, ["wake", "plan"])).code).toBe(0);
      const slept = await runCli(dir, ["sleep", "plan"]);
      expect(slept.code).toBe(0);
      expect(slept.out).toContain("slept plan");

      denyDirectory(awakeDir(flumeDir));

      const refused = await runCli(dir, ["sleep", "plan"]);

      expect(refused.code).toBe(EX_IOERR);
      // The flag, named as the subject: the directory's own `mkdir` is
      // `wake`'s and this verb no longer makes it, so a refusal naming it
      // would be reporting a write this process never attempted.
      expect(refused.out).toContain(
        `[flume] state root at ${flumeDir} cannot be written: awake flag`,
      );
      // And the detail is the descent's own sentence rather than an errno's:
      // the removal's silent arm proves the directory holding the flag
      // instead of folding `ENOENT`, which win32 answers for an obstructed
      // ancestor and for an absent leaf alike
      // (`.claude/rules/platform-facts.md`, *win32 reports a path through a
      // non-directory as not found*). This host raises `ENOTDIR` at the
      // unlink and refused either way, so the sentence is what the case can
      // red on here; on the win32 lane it is the exit code above that reds.
      expect(refused.out).toContain(
        `awake flag is unreadable: ${awakeDir(flumeDir)} is present but is not a directory`,
      );
      expect(refused.out).not.toContain("    at ");
      expect(refused.out).not.toContain("slept plan");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  SPAWN_BUDGET_MS,
);

// ---------- the real CLI over a scratch repository ----------

/**
 * `flume status`'s friction line (`frictionCountLine`,
 * `src/friction.ts`): a count of files in the declared friction dir,
 * appended only when declared and non-empty. Best-effort: a missing/broken
 * chain never fails `status` (covered elsewhere); these tests hold the
 * chain fixed and vary only the friction declaration/dir contents.
 */
describe("flume status — friction line", () => {
  it("appends a friction count line when Chain.friction is declared and its dir holds files", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      await writeFile(join(frictionDir, "a.md"), "note a\n");
      await writeFile(join(frictionDir, "b.md"), "note b\n");

      const r = await runCli(repo.dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).toContain("friction: 2 note(s) await routing");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("omits the friction line when the declared dir exists but holds no files", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      await mkdir(join(repo.dir, ".flume", "friction"), { recursive: true });

      const r = await runCli(repo.dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).not.toContain("friction:");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("omits the friction line when Chain.friction is undeclared, even with a stray same-named dir present", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc());
      const strayDir = join(repo.dir, ".flume", "friction");
      await mkdir(strayDir, { recursive: true });
      await writeFile(join(strayDir, "a.md"), "note a\n");

      const r = await runCli(repo.dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).not.toContain("friction:");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("renders 'friction: unreadable' when the declared dir exists but readdir fails for a non-ENOENT reason (dispatcher-frictioncountline-loud-or-nothing)", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, minimalChainSrc({ friction: "friction" }));
      const frictionDir = join(repo.dir, ".flume", "friction");
      await mkdir(frictionDir, { recursive: true });
      await writeFile(join(frictionDir, "a.md"), "note a\n");
      // Deny the friction dir structurally (`tests/helpers/denial.ts`):
      // readdir now fails ENOTDIR — the path is there but is not a dir to
      // read — not ENOENT (`.claude/rules/engineering.md`, "Loud or
      // nothing"). Same primitive `countFrictionFiles`'s own split is
      // pinned with (tests/job.test.ts), and it denies on win32 too.
      denyDirectory(frictionDir);

      const r = await runCli(repo.dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).toContain("friction: unreadable");
      expect(r.out).not.toContain("note(s) await routing");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * `flume status` names the pending entry count alongside awake phases:
 * a valid pending.json by entry count, a corrupt one as "unparsable" rather
 * than silently dropped, and an absent one as 0. No chain/git repo needed —
 * the count comes from `readPendingLoose` (`src/pendingLedger.ts`), the
 * chain-less probe pinned per-arm in tests/pendingLedger.test.ts.
 */
describe("flume status — pending entry count", () => {
  /**
   * The queue rows of a listing, read as whole lines. A `not.toContain` over
   * the whole output would turn on whatever else it happens to quote — a
   * chain-load report naming "the pending count", a fixture path — rather
   * than on the row the case is about (`.claude/rules/posture-sweep.md`,
   * *Standing lenses*).
   */
  const pendingRows = (out: string): string[] =>
    out.split("\n").filter((line) => line.startsWith("pending:"));

  it("names the entry count for a valid queue", async () => {
    const dir = await mkFixtureRoot("flume-status-pending-");
    try {
      await seedQueue(resolvePendingDir(join(dir, ".flume")), [
        {
          tag: "A",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: { new: [], edit: [{ path: "src/a.ts", description: "a" }], retire: [] },
        },
        {
          tag: "B",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: { new: [], edit: [{ path: "src/b.ts", description: "b" }], retire: [] },
        },
      ]);

      const r = await runCli(dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("pending: 2");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it('flume status reports pending: unparsable when one entry file is malformed', async () => {
    const dir = await mkFixtureRoot("flume-status-pending-");
    try {
      const queueDir = resolvePendingDir(join(dir, ".flume"));
      await mkdir(queueDir, { recursive: true });
      await writeFile(
        join(queueDir, entryFileName("BROKEN")),
        "not json{",
        "utf8",
      );

      const r = await runCli(dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("pending: unparsable");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it('prints "pending: 0" when the queue directory is absent', async () => {
    const dir = await mkFixtureRoot("flume-status-pending-");
    try {
      const r = await runCli(dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("pending: 0");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("honors a chain-declared pendingDir (CHAIN-PENDINGPATH) — counts entries at the custom location, not plan/pending", async () => {
    const dir = await mkFixtureRoot("flume-status-pending-");
    try {
      const customRel = join("custom", "queue");
      await writeRepoConfig(dir, minimalChainSrc({ pendingDir: customRel }));
      await seedQueue(join(dir, ".flume", customRel), [
        {
          tag: "A",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: { new: [], edit: [{ path: "src/a.ts", description: "a" }], retire: [] },
        },
      ]);
      // A queue at the default location must never be consulted once a
      // custom pendingDir is declared — so the decoy is placed by the
      // accessor that owns that default, never by a path spelled here. A
      // decoy at a stale literal would sit somewhere `status` never looks,
      // and this control would pass without controlling anything.
      await mkdir(resolvePendingDir(join(dir, ".flume")), { recursive: true });

      const r = await runCli(dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("pending: 1");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  /**
   * spec/cli.md "Subcommand surface", `status`: the verb refuses only when a
   * file it must read is present and unreadable — and the queue is one of
   * those, because the alternative reading is "pending: 0" over entries
   * nothing listed. The reader's rethrow is pinned at
   * `tests/pendingLedger.test.ts`; this is the verb's half of it.
   */
  it("flume status refuses a pending queue that is present and unreadable with the io-error exit code rather than a raw stack", async () => {
    const dir = await mkFixtureRoot("flume-status-pending-unreadable-");
    try {
      // The queue path comes from the accessor the verb itself resolves
      // (`resolvePendingDir`, `src/paths.ts`), never a second spelling here.
      const queueDir = resolvePendingDir(join(dir, ".flume"));
      await seedQueue(queueDir, [
        {
          tag: "A",
          gate: { kind: "open" },
          dependsOnForks: [],
          files: { new: [], edit: [{ path: "src/a.ts", description: "a" }], retire: [] },
        },
      ]);
      // Non-vacuity: the count prints over this very queue before either
      // denial, so each refusal below is the denial's and not an empty
      // listing's.
      const before = await runCli(dir, ["status"]);
      expect(before.code).toBe(0);
      expect(pendingRows(before.out)).toEqual(["pending: 1"]);

      // First input — the descent's refusal: a plain file where the queue
      // directory belongs, which is `ENOENT` on win32 and `ENOTDIR` on posix,
      // so the probe proves absence from the path rather than the errno.
      denyDirectory(queueDir);

      const obstructed = await runCli(dir, ["status"]);
      expect(obstructed.code).toBe(EX_IOERR);
      expect(obstructed.out).toContain(
        `[flume] status: pending queue at ${queueDir} failed to read`,
      );
      expect(pendingRows(obstructed.out)).toEqual([]);
      // The second half of the title: the refusal is the verb's own line, not
      // a throw escaping to `main()`'s catch, which would exit 1 with a stack.
      expect(obstructed.out).not.toContain("    at ");
      // And the refusal replaces the listing rather than trailing a partial
      // one: the state is read once into one report and the rows are a
      // rendering of it, so a read that refuses refuses ahead of every row —
      // the baton included, though that read itself answered fine
      // (spec/cli.md, *`flume status --json` carries the same facts*).
      expect(obstructed.out).not.toContain("hibernating");

      // Second input — an entry file present and unreadable, which reaches
      // the read past the listing rather than the descent before it.
      // `denyFile` cannot arm this one — the fixture's dirent-kind limit,
      // pinned in `tests/denial.test.ts`. A self-referential symlink is
      // listed as an entry and fails ELOOP at the open.
      await rm(queueDir, { recursive: true, force: true });
      await mkdir(queueDir, { recursive: true });
      const entryFile = entryFileName("A");
      await symlink(entryFile, join(queueDir, entryFile));

      const unreadableEntry = await runCli(dir, ["status"]);
      expect(unreadableEntry.code).toBe(EX_IOERR);
      expect(unreadableEntry.out).toContain(
        `[flume] status: pending queue at ${queueDir} failed to read`,
      );
      expect(pendingRows(unreadableEntry.out)).toEqual([]);
      expect(unreadableEntry.out).not.toContain("    at ");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * A reader that goes away mid-listing — `flume status | head -1`, and every
 * other verb that writes one.
 *
 * Node reports the first write past the close as an asynchronous `'error'`
 * event on the stream, so nothing the writing verb does can see it: measured
 * on node 24.21, `flume status | head -2` exited 1 with `write EPIPE` out of
 * `console.log`, which prints an observation as its opposite
 * (`spec/cli.md`, *Subcommand surface*: `status` exits non-zero only on a
 * file it must read and cannot). The answer is at the CLI's own output point
 * (`quietOnClosedOutput`, `src/cliOutput.ts`), one arming for every verb, so
 * these cases drive it through the verb the crash was seen at and assert the
 * exit code each run would have had with its reader still there.
 *
 * Armed by closing the read end before the child writes a byte
 * (`runCliClosedStdout`, `tests/helpers/subprocess.ts`), not by racing a real
 * reader: a listing this size fits the pipe buffer whole, so a race would
 * have the child finish writing before any reader could close and the case
 * would pass over a close that cost nothing.
 */
describe("flume status — a reader that closes the pipe", () => {
  /**
   * The queue the listing is read over, seeded so the verb has more than one
   * line to write. Every case below arms itself the same way, and each reads
   * its own listing back with the reader still attached before taking it
   * away — the writes are what a closed pipe has to answer, so a case that
   * never proved they happen would pass over a verb that printed nothing
   * (`.claude/rules/engineering.md`, *A green verdict is proven
   * non-vacuous*).
   */
  const seedOneEntry = (root: string): Promise<void> =>
    seedQueue(resolvePendingDir(join(root, ".flume")), [
      {
        tag: "A",
        gate: { kind: "open" },
        dependsOnForks: [],
        files: {
          new: [],
          edit: [{ path: "src/a.ts", description: "a" }],
          retire: [],
        },
      },
    ]);

  /** Stack frames on a stream, read as their own lines. */
  const stackFrames = (text: string): string[] =>
    text.split("\n").filter((line) => /^\s+at /.test(line));

  it("status exits 0 when its reader closes the pipe before the listing ends", async () => {
    const dir = await mkFixtureRoot("flume-status-closed-pipe-");
    try {
      await seedOneEntry(dir);
      // Arming: the listing this run writes is what the closed run below has
      // to fail every write of.
      const attached = await runCliStreams(dir, ["status"]);
      expect(attached.code).toBe(0);
      expect(attached.stdout.trimEnd().split("\n").length).toBeGreaterThan(1);

      const detached = await runCliClosedStdout(dir, ["status"]);
      expect(detached.code).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("a verb whose reader closed the pipe prints no unhandled-error trace", async () => {
    const dir = await mkFixtureRoot("flume-status-closed-pipe-quiet-");
    try {
      await seedOneEntry(dir);
      const attached = await runCliStreams(dir, ["status"]);
      expect(attached.stdout.trimEnd().split("\n").length).toBeGreaterThan(1);

      const detached = await runCliClosedStdout(dir, ["status"]);
      // The two spellings node gives the crash, each read for itself rather
      // than by a `not.toContain` over the whole stream, which would turn on
      // whatever else the run happened to narrate
      // (`.claude/rules/posture-sweep.md`, *Standing lenses*).
      expect(detached.stderr).not.toContain("write EPIPE");
      expect(detached.stderr).not.toContain("Unhandled 'error' event");
      const frames = stackFrames(detached.stderr);
      expect(
        frames,
        `stack frames on stderr:\n${frames.join("\n")}`,
      ).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("a closed stdout leaves a refusing verb's own exit code intact", async () => {
    const dir = await mkFixtureRoot("flume-status-closed-pipe-refusal-");
    try {
      // `status` is a verb that writes a listing to the stream this case
      // takes away and refuses on a file it must read, so its own code is a
      // number a closed stdout could plausibly take away — which is what the
      // case is about: quiet is not the same as zero.
      const queueDir = resolvePendingDir(join(dir, ".flume"));
      await seedOneEntry(dir);
      const attached = await runCliStreams(dir, ["status"]);
      expect(attached.code).toBe(0);
      // Arming's first half: the stream the subject run loses is one this
      // verb really writes its listing to.
      expect(attached.stdout).toContain("hibernating");

      denyDirectory(queueDir);

      // Arming's second half: the refusal is reached with its reader still
      // there. Its own stdout stays empty — one read fills one report, so a
      // refusal inside that read precedes every row (spec/cli.md, *`flume
      // status --json` carries the same facts*) — and what the subject run
      // below must not lose is the code and the report on stderr.
      const refusing = await runCliStreams(dir, ["status"]);
      expect(refusing.code).toBe(EX_IOERR);
      expect(refusing.stdout).toBe("");
      expect(refusing.stderr).toContain("failed to read");

      const detached = await runCliClosedStdout(dir, ["status"]);
      expect(detached.code).toBe(EX_IOERR);
      expect(detached.stderr).toContain(
        `[flume] status: pending queue at ${queueDir} failed to read`,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * A minimal chain declaring `capabilities` (or omitting it) — same shape as
 * `minimalChainSrc`, varied for the capability-skip status tests
 * below.
 */
function capabilityChainSrc(capabilities?: string[]): string {
  return (
    `export default () => ({ chain: {\n` +
    `  phases: [{\n` +
    `    name: "probe",\n` +
    `    description: "",\n` +
    `    promptPath: "prompts/prompt.md",\n` +
    `    concurrency: "singleton",\n` +
    `    writablePaths: ["**"],\n` +
    `    gates: [],\n` +
    `    handoff: () => [],\n` +
    `  }],\n` +
    `  humanOnly: [],\n` +
    (capabilities !== undefined
      ? `  capabilities: ${JSON.stringify(capabilities)},\n`
      : ``) +
    `} });\n`
  );
}

/**
 * `requiresDockerHost` generalized to `requiresCapability`: an
 * entry skipped because the chain hasn't asserted its capability must never
 * be a silent skip. `flume status` names the missing capability alongside
 * the tag so the operator sees why the queue is stuck, without reading logs.
 */
describe("flume status — names the missing capability on a requiresCapability skip", () => {
  it("names the tag and the missing capability when the chain asserts nothing", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, capabilityChainSrc());
      await writeCapabilityGatedPending(repo.dir, "docker-host");

      const r = await runCli(repo.dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).toContain("GATED");
      expect(r.out).toContain("docker-host");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("omits the line once the chain asserts the capability", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, capabilityChainSrc(["docker-host"]));
      await writeCapabilityGatedPending(repo.dir, "docker-host");

      const r = await runCli(repo.dir, ["status"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("hibernating");
      expect(r.out).not.toContain("GATED");
      expect(r.out).not.toContain("missing capability");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * A chain.ts whose factory throws — the load failure the best-effort leg
 * must report rather than absorb, and the refusing leg must exit on.
 * Throwing from the factory (not a syntax error) keeps the failure the
 * operator's own, with a message this suite can name verbatim.
 */
const THROWING_CHAIN_SRC =
  `export default () => {\n  throw new Error("chain factory exploded");\n};\n`;

/**
 * CHAIN-LOAD-FAILURE-REPORTED — the observational surfaces load the chain
 * best-effort, for `Chain.pendingDir`, `Chain.friction`, and
 * `Chain.capabilities`. Best-effort used to mean silent: a chain that threw
 * left `status` printing a pending count rebased on the default queue path,
 * exit 0, with nothing said — a confident wrong number
 * (`.claude/rules/engineering.md`, "Loud or nothing"). The load is shared
 * (`loadChainForObservation`, `src/cliChainLoad.ts`) and reports its own
 * failure on stderr; the surface's exit code is unchanged.
 *
 * Stderr alone was still the shape of a healthy repo to anything reading the
 * listing — `status`'s stdout was byte-identical over a chain that died — so
 * `status` also renders the failure as a row of its own output, ahead of the
 * count that rebased (spec/cli.md, "`flume status` owes exactly this").
 */
describe("flume status — a chain that fails to load (CHAIN-LOAD-FAILURE-REPORTED)", () => {
  it("flume status names the chain-load failure it proceeded past", async () => {
    const dir = await mkFixtureRoot("flume-status-chainfail-");
    try {
      await writeRepoConfig(dir, THROWING_CHAIN_SRC);
      // The entries the chain's own `pendingDir` would have pointed at —
      // unreachable now, so the count below rebases on plan/pending.json
      // (absent) and reads 0. That rebase is exactly what must not be silent.
      await mkdir(join(dir, ".flume", "custom"), { recursive: true });
      await writeFile(
        join(dir, ".flume", "custom", "queue.json"),
        JSON.stringify([
          {
            tag: "A",
            gate: { kind: "open" },
            dependsOnForks: [],
            files: { new: [], edit: [{ path: "src/a.ts", description: "a" }], retire: [] },
          },
        ]),
        "utf8",
      );

      const r = await runCli(dir, ["status"]);

      expect(r.code).toBe(0);
      expect(r.out).toContain("status: chain failed to load");
      expect(r.out).toContain("chain factory exploded");
      expect(r.out).toContain("the pending count reads the default queue path");
      // Non-vacuity: the degraded count really is the one being reported on.
      expect(r.out).toContain("pending: 0");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume status prints the chain-load failure as a row of its listing before the pending count", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, THROWING_CHAIN_SRC);

      const status = await runCliStreams(repo.dir, ["status"]);

      expect(status.code).toBe(0);
      const row = status.stdout.indexOf(
        "chain: failed to load — chain factory exploded",
      );
      const count = status.stdout.indexOf("pending: ");
      // Non-vacuity: both lines are on this listing, not merely ordered by
      // two -1s. The row explains the count, so it precedes it.
      expect(row).toBeGreaterThanOrEqual(0);
      expect(count).toBeGreaterThanOrEqual(0);
      expect(row).toBeLessThan(count);
      // Nothing above the row is withheld: the baton line still leads the
      // listing, and the failure is a row of it rather than a replacement
      // for it.
      expect(status.stdout.indexOf("hibernating")).toBeLessThan(row);
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume status still exits 0 when the chain fails to load", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, THROWING_CHAIN_SRC);

      const status = await runCliStreams(repo.dir, ["status"]);

      expect(status.code).toBe(0);
      // The failure and the cost sentence it carries ride stderr; the
      // listing is otherwise the text it prints over a chain that loads —
      // plus the row below.
      expect(status.stderr).toContain("chain failed to load");
      expect(status.stdout).toContain("hibernating");
      expect(status.stdout).toContain("pending: 0");
      // The stderr report's cost sentence stays on stderr — the stdout row is
      // the listing's own line, not the report duplicated into it. Named as
      // one arm rather than a `not` over the whole listing
      // (`.claude/rules/posture-sweep.md`, the negative-assertion lens).
      expect(status.stdout).not.toContain("proceeding over engine defaults");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});


/**
 * WAKE-SLEEP-CHAIN-LOAD-REPORTED — `wake`/`sleep` validate the phase name
 * against the chain's declared phases, so they take the same best-effort
 * load `status` does. It used to be a second, bare `catch { return false }`
 * beside the shared one: a chain that threw meant the marker landed with
 * nothing said, and the operator could not tell "your chain declares this
 * phase" from "nothing checked" (`.claude/rules/engineering.md`, "The fix
 * lands at the mechanism"). Both now route through
 * `loadChainForObservation` and name the failure they proceeded past. Exit
 * codes and stdout are unchanged — the marker still lands.
 */
describe("flume wake/sleep — a chain that fails to load (WAKE-SLEEP-CHAIN-LOAD-REPORTED)", () => {
  it(
    "flume wake reports a chain.ts that fails to load instead of proceeding silently",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, THROWING_CHAIN_SRC);

        const wake = await runCliStreams(repo.dir, ["wake", "probe"]);

        expect(wake.code).toBe(0);
        expect(wake.stderr).toContain("wake: chain failed to load");
        expect(wake.stderr).toContain("chain factory exploded");
        expect(wake.stderr).toContain("'probe' is taken on trust");
        expect(wake.stderr).toContain(
          "`flume tick` and `flume check` refuse on this same load",
        );
        // Non-vacuity: the degraded path really did proceed — the marker the
        // report is about landed, on the same stdout a loading chain prints.
        expect(wake.stdout).toContain("woke probe");
        expect(wake.stdout).not.toContain("chain failed to load");
        expect(existsSync(join(repo.dir, ".flume", "awake", "probe"))).toBe(
          true,
        );
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume sleep reports a chain.ts that fails to load instead of proceeding silently",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, THROWING_CHAIN_SRC);
        new Baton(join(repo.dir, ".flume")).wake("probe");

        const sleep = await runCliStreams(repo.dir, ["sleep", "probe"]);

        expect(sleep.code).toBe(0);
        expect(sleep.stderr).toContain("sleep: chain failed to load");
        expect(sleep.stderr).toContain("chain factory exploded");
        expect(sleep.stderr).toContain("'probe' is taken on trust");
        // Non-vacuity: the marker this tick cleared was really there first.
        expect(sleep.stdout).toContain("slept probe");
        expect(sleep.stdout).not.toContain("chain failed to load");
        expect(existsSync(join(repo.dir, ".flume", "awake", "probe"))).toBe(
          false,
        );
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * THE-HOLD-VERB-IS-THE-OPERATORS-END-OF-THE-BATON — `flume hold <phase>`
 * stands up the marker the pick and the handoff's wake filter already decline
 * on, and `flume wake <phase>` is its undo (`spec/loop.md`, *Baton — presence
 * wakes, absence hibernates*). Two markers decide one phase, so each case
 * below reads **both** off disk after the verb ran, and reads the sentence the
 * verb printed about the one the operator did not type: a verb that moved the
 * second marker silently is a hold an operator believes is still standing.
 *
 * Driven through the real process rather than the class, because the claim is
 * the verb's — the argv read, the dispatch arm, the marker writes and the
 * printed line (`.claude/rules/engineering.md`, *A seam gate reads what the
 * real writer wrote*).
 */
describe("flume hold (spec/cli.md §Subcommand surface)", () => {
  it(
    "flume hold removes the phase's awake flag and writes its held marker",
    async () => {
      const repo = await makeScratchRepo("flume-hold-verb-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const flumeDir = join(repo.dir, ".flume");
        const baton = new Baton(flumeDir);

        // The control the claim rests on: the flag this verb is about really
        // stood first, so "removes" names a move rather than a state the
        // fixture started in (`.claude/rules/engineering.md`, *A green verdict
        // is proven non-vacuous*).
        const woke = await runCli(repo.dir, ["wake", "probe"]);
        expect(woke.code, woke.out).toBe(0);
        expect(existsSync(join(awakeDir(flumeDir), "probe"))).toBe(true);
        expect(baton.isHeld("probe")).toBe(false);

        const held = await runCliStreams(repo.dir, ["hold", "probe"]);

        expect(held.code, held.stderr).toBe(0);
        // Both markers, both directions: the one the verb wrote and the one it
        // cleared, each read as the file the next tick's baton will read.
        expect(existsSync(join(heldDir(flumeDir), "probe"))).toBe(true);
        expect(baton.isHeld("probe")).toBe(true);
        expect(existsSync(join(awakeDir(flumeDir), "probe"))).toBe(false);
        expect(baton.isAwake("probe")).toBe(false);
        // And the line names the move the operator did not type. The whole
        // line, because the clause is the claim: a `toContain` over the verb
        // word alone would pass on a sentence that reported one marker.
        expect(held.stdout.trim()).toBe("held probe — awake flag cleared");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume wake clears a hold and says it did",
    async () => {
      const repo = await makeScratchRepo("flume-hold-verb-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const flumeDir = join(repo.dir, ".flume");
        const baton = new Baton(flumeDir);

        const held = await runCliStreams(repo.dir, ["hold", "probe"]);
        expect(held.code, held.stderr).toBe(0);
        // Non-vacuity: the hold this case clears was standing, and nothing
        // was awake, so the hold is the only marker the wake below can move
        // besides its own.
        expect(baton.isHeld("probe")).toBe(true);
        // A hold over a phase that was never awake has no flag to clear, so
        // the verb's own line carries no second clause. Read as the whole
        // line rather than as a `not` over the process's output, which turns
        // on whatever else that output quotes
        // (`.claude/rules/posture-sweep.md`, *Standing lenses*).
        expect(held.stdout.trim()).toBe("held probe");

        const woke = await runCliStreams(repo.dir, ["wake", "probe"]);

        expect(woke.code, woke.stderr).toBe(0);
        expect(existsSync(join(heldDir(flumeDir), "probe"))).toBe(false);
        expect(baton.isHeld("probe")).toBe(false);
        expect(baton.isAwake("probe")).toBe(true);
        expect(woke.stdout.trim()).toBe("woke probe — hold cleared");

        // And a wake over an unheld phase says nothing about a hold: the
        // clause is a report of what this call moved, never a fixed suffix.
        const again = await runCliStreams(repo.dir, ["wake", "probe"]);
        expect(again.code, again.stderr).toBe(0);
        expect(again.stdout.trim()).toBe("woke probe");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume hold with a trailing positional exits 2",
    async () => {
      const repo = await makeScratchRepo("flume-hold-verb-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const flumeDir = join(repo.dir, ".flume");

        const r = await runCli(repo.dir, ["hold", "probe", "extra"]);

        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume hold <phase>");
        // Refused before either marker moved: running something other than
        // what the operator typed is the harm the class exists to refuse
        // (spec/cli.md, *Subcommand surface*).
        expect(existsSync(join(heldDir(flumeDir), "probe"))).toBe(false);
        expect(existsSync(join(awakeDir(flumeDir), "probe"))).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume hold with no phase exits 2",
    async () => {
      const repo = await makeScratchRepo("flume-hold-verb-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());

        const r = await runCli(repo.dir, ["hold"]);

        expect(r.code).toBe(2);
        expect(r.out).toContain("usage: flume hold <phase>");
        // Nothing under the state root was made: a verb with no phase to name
        // has no marker to write, and the hold dir is the baton's own first
        // write (`Baton.hold`, `src/Baton.ts`).
        expect(existsSync(heldDir(join(repo.dir, ".flume")))).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume status prints held phases on a line of their own",
    async () => {
      const repo = await makeScratchRepo("flume-hold-status-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const baton = new Baton(join(repo.dir, ".flume"));

        // The control: nothing held prints nothing extra, so the row below is
        // this verb reading the markers rather than a line it always writes.
        const quiet = await runCliStreams(repo.dir, ["status"]);
        expect(quiet.code, quiet.stderr).toBe(0);
        const quietLines = quiet.stdout.split("\n");
        expect(quietLines).toContain("hibernating");
        // The row's own arm, not a `not` over the whole listing: this reads
        // the lines that would carry it (`.claude/rules/posture-sweep.md`,
        // *Standing lenses*).
        expect(quietLines.filter((line) => line.startsWith("held:"))).toEqual([]);

        baton.wake("probe");
        baton.hold("gate");

        const r = await runCliStreams(repo.dir, ["status"]);

        expect(r.code, r.stderr).toBe(0);
        // Two rows, not one: the awake set and the held set are independent —
        // neither implies the other — so a listing folding them together
        // could not say which marker stood for which phase.
        const lines = r.stdout.split("\n");
        expect(lines).toContain("awake: probe");
        expect(lines).toContain("held: gate");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * A verb's usage refusal names the words it declined, beside the line that
 * states the grammar it read them against (`spec/cli.md`, *Subcommand
 * surface*). The argv is a fact this process already decoded, so the operator
 * reads which word was refused rather than rebuilding it from the shell they
 * typed it in (`.claude/rules/engineering.md`, *A fact the engine holds is
 * reported, never rediscovered*).
 *
 * Driven through the real process, because the claim is the argv read and the
 * line it produced (`.claude/rules/engineering.md`, *A seam gate reads what
 * the real writer wrote*).
 */
describe("a usage refusal names the words it declined (spec/cli.md §Subcommand surface)", () => {
  /** The words one refusal quoted, read off the line that quoted them. */
  const quoted = (stderr: string): string | undefined =>
    /refused: (.*)$/m.exec(stderr)?.[1];

  it(
    "a verb refusing an argument it does not take names the word it refused",
    async () => {
      const repo = await makeScratchRepo("flume-usage-refusal-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());

        // `tick` consumes no positionals at all — which phase to run is said
        // with `--phase` — so the stray word is the whole of what it
        // declined.
        const tick = await runCliStreams(repo.dir, ["tick", "stray"]);
        expect(tick.code, tick.stderr).toBe(2);
        expect(tick.stderr).toContain("usage: flume tick [--phase <name>]");
        // The quoted half read as the one line that carries it, so the case
        // asserts *which* words were named rather than that the output
        // happens to hold one of them somewhere
        // (`.claude/rules/posture-sweep.md`, *Standing lenses*).
        expect(quoted(tick.stderr)).toBe("'stray'");

        // A second verb, because the sentence is one rendering every
        // refusing site reaches for rather than one verb's own line — and
        // this one takes a positional, so what it names is the word past the
        // phase it was handed, never the phase.
        const held = await runCliStreams(repo.dir, ["hold", "probe", "extra"]);
        expect(held.code, held.stderr).toBe(2);
        expect(held.stderr).toContain("usage: flume hold <phase>");
        expect(quoted(held.stderr)).toBe("'extra'");

        // And the empty word — the one argv shape a command line shows
        // nothing of — is readable because the quotes are there.
        const empty = await runCliStreams(repo.dir, ["check", ""]);
        expect(empty.code, empty.stderr).toBe(2);
        expect(quoted(empty.stderr)).toBe("''");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "a verb refusing an argv with no word to name prints its usage line alone",
    async () => {
      const repo = await makeScratchRepo("flume-usage-refusal-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());

        // The missing-positional arm: the refusal is the absence, and there
        // is no word to quote — the vacuous-by-design half of the rendering,
        // spelled rather than inherited (`.claude/rules/engineering.md`, *A
        // green verdict is proven non-vacuous*).
        const bare = await runCliStreams(repo.dir, ["wake"]);
        expect(bare.code, bare.stderr).toBe(2);
        expect(bare.stderr).toContain("usage: flume wake <phase>");
        expect(quoted(bare.stderr)).toBeUndefined();
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});


/**
 * THE-REFUSING-LOADS-REPORT-IS-PINNED-AT-BOTH-VERBS — the other leg of the
 * shared chain load. `check` and `friction` can do no work at all without a
 * chain, so each takes `loadChainOrRefuse` (`src/cliChainLoad.ts`) before any
 * work of its own and owns an exit code over what comes back. Both arms that
 * leg states are read at both verbs (spec/cli.md, *A CJS-context host is
 * refused, never relayed*): the CJS-context refusal at exit 2, ahead of the
 * verb's own operational branches, and `EX_MOUNT_DEAD` under the failure
 * headline for every other load failure.
 *
 * The best-effort leg above is pinned on stream and text at all three of its
 * surfaces; this leg was pinned at neither of its own, so a change to the one
 * home either arm lives in shipped green over two unpinned verbs. Driven
 * through the real CLI over a real chain that fails to load, both arms and
 * both verbs, because the exit code is the whole product of these verbs on
 * this path.
 */
describe("flume check/friction — the refusing chain load", () => {
  /**
   * A CJS-context host, materialized as the section's own first sentence
   * spells it: the repo's own `package.json` lacks `"type": "module"`. The
   * chain carries a top-level await, which esbuild refuses under the `cjs`
   * output format tsx picks from that manifest
   * (`.claude/rules/platform-facts.md`, *tsx decides a module's interop shape
   * from the nearest `package.json` `type`*) — a chain that is otherwise
   * valid, so nothing downstream of the loader is what refuses.
   *
   * That signature rather than the import-statement one, which is the arm
   * `tests/Dispatcher.test.ts` drives at the loader: this lane spawns the CLI
   * *under* tsx's own registered loader (`TSX_CLI`,
   * `tests/helpers/subprocess.ts`), and a chain resolved through that loader
   * parses as a module whatever the manifest says
   * (`.claude/rules/platform-facts.md`, *A registered tsx loader parses a
   * `.ts` module as ESM whatever `type` says*), so the import-statement chain
   * would load clean here and reach the factory-shape check instead. The
   * transform arm reads the manifest itself, so it refuses through a real
   * verb the way it refuses in production.
   */
  const CJS_CONTEXT_CHAIN_SRC =
    `const awaited = await Promise.resolve(1);\n` +
    `export default () => ({ chain: { phases: [], humanOnly: [], awaited } });\n`;

  async function writeCjsContextHost(root: string): Promise<void> {
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ name: "cjs-context-host" }),
      "utf8",
    );
    await writeRepoConfig(root, CJS_CONTEXT_CHAIN_SRC);
  }

  it("flume check exits 69 and names the chain-load failure on stderr", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, THROWING_CHAIN_SRC);

      const check = await runCliStreams(repo.dir, ["check"]);

      // EX_MOUNT_DEAD — 69, the code this verb owes for a load failure that
      // is not the CJS-context one.
      expect(check.code).toBe(EX_MOUNT_DEAD);
      expect(check.stderr).toContain("check: chain failed to load");
      // Non-vacuity: the chain this fixture wrote is what refused — its
      // factory ran and threw, so the verb reached a chain.ts rather than
      // reporting an absent one under the same code.
      expect(check.stderr).toContain("chain factory exploded");
      // The verb did none of its own work: the queue report it prints over a
      // chain that loads never reached stdout.
      expect(check.stdout).toBe("");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume friction exits 69 and names the chain-load failure on stderr", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeRepoConfig(repo.dir, THROWING_CHAIN_SRC);

      const friction = await runCliStreams(repo.dir, ["friction"]);

      expect(friction.code).toBe(EX_MOUNT_DEAD);
      // The verb names itself in the report, which is the only thing that
      // differs between the two callers of the one load.
      expect(friction.stderr).toContain("friction: chain failed to load");
      expect(friction.stderr).toContain("chain factory exploded");
      expect(friction.stdout).toBe("");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume check refuses a CJS-context host at exit 2 rather than the mount-dead code", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeCjsContextHost(repo.dir);
      // An entry the queue parse would refuse with EX_DATAERR, on the default
      // queue path this verb reads once a chain loads. The refusal below is
      // ahead of that branch, so exit 2 is not a code reached by parsing it.
      await mkdir(join(repo.dir, ".flume", "plan", "pending"), {
        recursive: true,
      });
      await writeFile(
        join(repo.dir, ".flume", "plan", "pending", "BAD.json"),
        JSON.stringify({ tag: "BAD" }),
        "utf8",
      );

      const check = await runCliStreams(repo.dir, ["check"]);

      expect(check.code).toBe(2);
      // The headline is the fix, and the raw loader shape rides behind it as
      // debugging detail — both on this stderr, in that order.
      const fix = check.stderr.indexOf('add "type": "module"');
      const raw = check.stderr.indexOf('the "cjs" output format');
      expect(fix).toBeGreaterThanOrEqual(0);
      expect(raw).toBeGreaterThan(fix);
      // Not the mount-dead leg: that arm's headline is absent, so exit 2 came
      // from the refusal rather than from a second report over the same load.
      expect(check.stderr).not.toContain("check: chain failed to load");
      // Nor from the queue: the entry planted above was never parsed.
      expect(check.stderr).not.toContain("schema violation");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);

  it("flume friction refuses a CJS-context host at exit 2 rather than the mount-dead code", async () => {
    const repo = await makeScratchRepo("flume-cli-repo-", "main");
    try {
      await writeCjsContextHost(repo.dir);

      const friction = await runCliStreams(repo.dir, ["friction"]);

      expect(friction.code).toBe(2);
      const fix = friction.stderr.indexOf('add "type": "module"');
      const raw = friction.stderr.indexOf('the "cjs" output format');
      expect(fix).toBeGreaterThanOrEqual(0);
      expect(raw).toBeGreaterThan(fix);
      expect(friction.stderr).not.toContain("friction: chain failed to load");
      // This verb owns a second exit-2 refusal of its own, for a chain that
      // declares no `Chain.friction` — the undeclared-channel message. The
      // refusal is ahead of it, so the code is not that branch's: the chain
      // above declares no friction either, and a verb that proceeded over a
      // chain it never loaded would report it.
      expect(friction.stderr).not.toContain("does not declare Chain.friction");
    } finally {
      await repo.cleanup();
    }
  }, SPAWN_BUDGET_MS);
});

/**
 * CLI-FLUMEDIR-CROSS-REPO-ROOT-REFUSAL, part 2 — `wake`/`sleep` refuse a
 * phase absent from the loaded chain's declared phases, before the marker
 * is ever written. Best-effort like `status`: a chain that fails to load
 * never blocks either command.
 *
 * `sleep`'s refusal is the clean-root one: with no flag standing for the
 * undeclared name there is nothing to remove and the name is an unknown
 * phase, which is the case these rows drive. The flag-standing case is the
 * orphaned-baton remedy, driven by the describe below it.
 */
describe("flume wake/sleep — refuse a phase the chain does not declare (CLI-FLUMEDIR-CROSS-REPO-ROOT-REFUSAL)", () => {
  it(
    "flume wake <undeclared-phase> exits 2 and creates no flag",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc()); // declares "probe" only
        const wake = await runCli(repo.dir, ["wake", "ghost"]);
        expect(wake.code).toBe(2);
        expect(wake.out).toContain("ghost");
        expect(
          existsSync(join(repo.dir, ".flume", "awake", "ghost")),
        ).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume sleep <undeclared-phase> exits 2",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc()); // declares "probe" only
        const sleep = await runCli(repo.dir, ["sleep", "ghost"]);
        expect(sleep.code).toBe(2);
        expect(sleep.out).toContain("ghost");
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "wake/sleep still succeed for a phase the chain declares",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await writeRepoConfig(repo.dir, minimalChainSrc());
        const wake = await runCli(repo.dir, ["wake", "probe"]);
        expect(wake.code).toBe(0);
        expect(
          existsSync(join(repo.dir, ".flume", "awake", "probe")),
        ).toBe(true);

        const sleep = await runCli(repo.dir, ["sleep", "probe"]);
        expect(sleep.code).toBe(0);
        expect(
          existsSync(join(repo.dir, ".flume", "awake", "probe")),
        ).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "wake proceeds (best-effort) when no chain is present at all to validate against",
    async () => {
      // No .flume/chain.ts written.
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const wake = await runCli(repo.dir, ["wake", "anything"]);
        expect(wake.code).toBe(0);
        expect(
          existsSync(join(repo.dir, ".flume", "awake", "anything")),
        ).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * The one remedy the corpus names for an orphaned baton (`spec/loop.md`,
 * *Terminal misconfiguration — the orphaned baton*): a flag naming a phase
 * the chain stopped declaring exits every tick 78 until it goes, the engine
 * deliberately never clears it, and `flume sleep <phase>` is what takes it
 * off disk. A verb that refused the undeclared name ahead of reading the
 * flag left only a hand `rm` under the state root.
 *
 * The fixture rewrites the chain under a standing flag rather than
 * hand-writing a flag beside a chain that never declared it: that is the
 * sequence an operator really produces — a phase renamed or dropped while
 * the baton still carries it — and the flag under test then carries the
 * token a real `wake` wrote.
 */
describe("flume sleep — the orphaned-flag remedy over an undeclared phase", () => {
  /**
   * Wake `ghost` against a chain that declares it, then drop it from the
   * chain. Answers the standing flag's path.
   */
  async function orphanGhostFlag(repo: ScratchRepo): Promise<string> {
    await writeRepoConfig(repo.dir, minimalChainSrc({ name: "ghost" }));
    expect((await runCli(repo.dir, ["wake", "ghost"])).code).toBe(0);
    const flag = join(repo.dir, ".flume", "awake", "ghost");
    // Non-vacuity in the fixture's own order: every case below is judged
    // over a flag that really stood, so a wake that wrote nothing reds here
    // rather than reading as a removal
    // (`.claude/rules/engineering.md`, *A green verdict is proven
    // non-vacuous*).
    expect(existsSync(flag)).toBe(true);
    // The chain now declares "probe" alone: the standing flag is orphaned.
    await writeRepoConfig(repo.dir, minimalChainSrc());
    return flag;
  }

  it(
    "flume sleep removes an undeclared phase's standing awake flag",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flag = await orphanGhostFlag(repo);

        const sleep = await runCli(repo.dir, ["sleep", "ghost"]);

        expect(sleep.code).toBe(0);
        expect(existsSync(flag)).toBe(false);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume sleep over an undeclared phase whose flag it removed says the phase is undeclared",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        await orphanGhostFlag(repo);

        const sleep = await runCli(repo.dir, ["sleep", "ghost"]);

        expect(sleep.code).toBe(0);
        // Both halves on the one line: the marker this call moved, and why
        // the operator is reading about a phase their chain no longer has.
        expect(sleep.out).toContain("slept ghost");
        expect(sleep.out).toContain(
          "'ghost' is not a phase this chain declares",
        );
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "flume wake refuses an undeclared phase whose awake flag stands",
    async () => {
      const repo = await makeScratchRepo("flume-cli-repo-", "main");
      try {
        const flag = await orphanGhostFlag(repo);

        const wake = await runCli(repo.dir, ["wake", "ghost"]);

        expect(wake.code).toBe(2);
        expect(wake.out).toContain(
          "'ghost' is not a phase this chain declares",
        );
        // A standing flag buys the undeclared name nothing here: `wake`
        // would re-stand a marker no phase reads, so the remedy stays
        // `sleep`'s alone and this flag is left for it.
        expect(existsSync(flag)).toBe(true);
      } finally {
        await repo.cleanup();
      }
    },
    SPAWN_BUDGET_MS,
  );
});

// ---------- flume stop (spec/loop.md "Graceful stop — the stop flag")
// ----------

describe("flume stop — writes <flumeDir>/stop and prints the consequence", () => {
  it(
    "writes the flag and names the path plus what happens next, exit 0",
    async () => {
      const dir = await mkFixtureRoot("flume-stop-");
      try {
        const stopPath = join(dir, ".flume", "stop");
        const r = await runCli(dir, ["stop"]);
        expect(r.code).toBe(0);
        expect(existsSync(stopPath)).toBe(true);
        expect(r.out).toContain(stopPath);
        expect(r.out).toContain(
          "finishes its in-flight tick and ends the run",
        );
        expect(r.out).toContain(
          "refuses to start until the flag is removed",
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "is idempotent — a repeat call finds the flag already present and prints the same statement, exit 0",
    async () => {
      const dir = await mkFixtureRoot("flume-stop-idempotent-");
      try {
        const first = await runCli(dir, ["stop"]);
        const second = await runCli(dir, ["stop"]);
        expect(first.code).toBe(0);
        expect(second.code).toBe(0);
        expect(second.out).toBe(first.out);
        expect(existsSync(join(dir, ".flume", "stop"))).toBe(true);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    SPAWN_BUDGET_MS,
  );

  /**
   * The rule a chain reads the flag through, driven through the real writer:
   * `flume stop` runs as a subprocess and the API's path is what locates
   * what it wrote (`.claude/rules/engineering.md`, *A seam gate reads what
   * the real writer wrote*). A chain planting or clearing the flag — a
   * `handoff` that will not let the run continue, a gate that ends the wave
   * — otherwise spells `join(flumeDir, "stop")` itself, a second copy of a
   * name only `src/paths.ts` owns.
   */
  it("FlumeApi carries the stop-flag path rule", async () => {
    const dir = await mkFixtureRoot("flume-api-stop-");
    try {
      const flumeDir = join(dir, ".flume");
      const api = buildFlumeApi({
        repoRoot: dir,
        configDir: flumeDir,
        flumeDir,
      });
      const viaApi = api.stopFlagPath(flumeDir);
      // The exported rule itself, not a lookalike composed beside it.
      expect(api.stopFlagPath).toBe(indexStopFlagPath);

      // Non-vacuity: nothing is at that path until the real writer runs, so
      // the assertion below cannot pass over a pre-existing file.
      expect(existsSync(viaApi)).toBe(false);

      const r = await runCli(dir, ["stop"]);
      expect(r.code).toBe(0);
      // The writer's own statement names the same path the API composes, and
      // the file the writer left is at it.
      expect(r.out).toContain(viaApi);
      expect(existsSync(viaApi)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);

  it("flume stop --help short-circuits before writing the flag", async () => {
    const dir = await mkFixtureRoot("flume-stop-help-");
    try {
      const r = await runCli(dir, ["stop", "--help"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("Usage: flume stop");
      expect(existsSync(join(dir, ".flume", "stop"))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, SPAWN_BUDGET_MS);
});
