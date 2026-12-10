/**
 * The two bin entries spec/cli.md, "Distribution" declares: the published
 * `bin.flume` (bin/flume.js, second describe) and the POSIX shell script kept
 * for direct callers (bin/flume, first describe).
 *
 * spec/cli.md, "Distribution" — bin/flume "walks its own symlink chain
 * before computing the package dir". That walk was added by c336ead to fix
 * a real bug (dirname($0) resolved the *symlink's* directory, not the real
 * script's, so the computed dist/src/cli.js path pointed at a nonexistent
 * node_modules/dist/src/cli.js) but has carried zero coverage since — the only
 * install-shaped exercise, scripts/smoke-install.mjs, drives npm's generated
 * shim, which wraps bin/flume.js (the Node counterpart) per package.json's
 * `bin` field, never bin/flume itself.
 *
 * Both cases here exec bin/flume through a real symlink (or chain of them),
 * matching npm's (single-hop) and pnpm's (multi-hop, through .pnpm/<hash>/)
 * install shapes. A fake dist/src/cli.js records argv and cwd; if the walk
 * regresses to the pre-c336ead dirname-only computation, the resolved path
 * points at a nonexistent file and the exec itself fails (ENOENT) before
 * either assertion runs.
 */

import { chmod, cp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { declaration } from "../.flume/declaration.ts";
import { stepRunner } from "../scripts/smoke-install.mjs";
import {
  exportSubpaths,
  subpathExports,
  type SubpathExports,
} from "./helpers/exportGraph.ts";
import { mkFixtureRoot, mkTempDir } from "./helpers/fixtureRoot.ts";
import { REPO_ROOT } from "./helpers/repoProgram.ts";
import {
  SPAWN_BUDGET_MS,
  TSX_CLI,
  exec,
  runCli,
  runNodeStreams,
  spawnCaptureSync,
} from "./helpers/subprocess.ts";

// This file starts processes, so it declares the lane's one budget — cases
// and hooks alike — once here rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

const BIN_DIR = fileURLToPath(new URL("../bin", import.meta.url));
const BIN_FLUME = join(BIN_DIR, "flume");

// Stands in for the real build output: records argv and cwd as JSON so the
// test can assert bin/flume resolved *this* file (relative to the real
// script's directory, not the symlink's) with argv/cwd intact.
const FAKE_CLI_JS = `#!/usr/bin/env node
process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));
`;

describe.runIf(process.platform !== "win32")("bin/flume symlink walk", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkTempDir("flume-bin-symlink-");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function makePackage(): Promise<string> {
    const pkgDir = join(root, "pkg");
    await mkdir(join(pkgDir, "bin"), { recursive: true });
    await mkdir(join(pkgDir, "dist", "src"), { recursive: true });

    const realBin = await readFile(BIN_FLUME);
    const binPath = join(pkgDir, "bin", "flume");
    await writeFile(binPath, realBin);
    await chmod(binPath, 0o755);

    const cliPath = join(pkgDir, "dist", "src", "cli.js");
    await writeFile(cliPath, FAKE_CLI_JS);
    await chmod(cliPath, 0o755);

    return pkgDir;
  }

  it("resolves through a single-hop symlink (npm-style) to the real script and execs dist/src/cli.js relative to it", async () => {
    const pkgDir = await makePackage();

    // npm's real shape: node_modules/.bin/flume is a single relative
    // symlink straight into the installed package.
    const binDir = join(root, "consumer", "node_modules", ".bin");
    await mkdir(binDir, { recursive: true });
    const link = join(binDir, "flume");
    await symlink(relative(binDir, join(pkgDir, "bin", "flume")), link);

    const cwd = join(root, "consumer");
    const { stdout } = await exec(link, ["status", "--foo"], { cwd });

    expect(JSON.parse(stdout)).toEqual({ argv: ["status", "--foo"], cwd });
  });

  it("resolves through a multi-hop symlink chain (pnpm .pnpm/<hash>/-style) to the real script and execs dist/src/cli.js relative to it", async () => {
    const pkgDir = await makePackage();

    // pnpm's real shape chains two hops before the real script:
    // node_modules/.bin/flume -> node_modules/.pnpm/<hash>/node_modules/@dtmd/flume/bin/flume
    // (itself a symlink) -> the real script in the content-addressable store.
    const pnpmBinDir = join(
      root,
      "consumer",
      "node_modules",
      ".pnpm",
      "@dtmd+flume@0.0.0",
      "node_modules",
      "@dtmd",
      "flume",
      "bin",
    );
    await mkdir(pnpmBinDir, { recursive: true });
    const hop2 = join(pnpmBinDir, "flume");
    // Absolute target, exercising the walk's absolute-target branch.
    await symlink(join(pkgDir, "bin", "flume"), hop2);

    const binDir = join(root, "consumer", "node_modules", ".bin");
    await mkdir(binDir, { recursive: true });
    const hop1 = join(binDir, "flume");
    // Relative target, exercising the walk's relative-target branch.
    await symlink(relative(binDir, hop2), hop1);

    const cwd = join(root, "consumer");
    const { stdout } = await exec(hop1, ["tick"], { cwd });

    expect(JSON.parse(stdout)).toEqual({ argv: ["tick"], cwd });
  });
});

/**
 * bin/flume.js is `bin.flume` in package.json — the only entry a consumer
 * invokes, since npm's generated shims (including the Windows `.cmd`/`.ps1`)
 * wrap it. scripts/smoke-install.mjs drives it off a full pack+install but
 * asserts exit 0 on success paths only, so most of what spec/cli.md,
 * "Distribution" declares of it had no check at all. The cases below hold
 * that list whole: argv preserved, the exit code or terminating signal
 * propagated, stdio inherited on all three fds, and no environment opinion.
 *
 * Each case lays the real shim into a package-shaped temp dir beside a fake
 * dist/src/cli.js that does exactly the one thing the case is about, and spawns
 * the shim as node would.
 */
describe("bin/flume.js — the published bin.flume entry", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkTempDir("flume-bin-node-");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /**
   * The real shim's bytes at `<pkg>/bin/flume.js`, with `cli` as the body of
   * the `<pkg>/dist/src/cli.js` it resolves. The package.json is the published
   * package's `"type": "module"`, without which node reads the shim's ESM
   * imports as CJS and the case fails on syntax rather than on its property.
   * Returns the shim path.
   */
  async function makePackage(cli: string): Promise<string> {
    const pkgDir = join(root, "pkg");
    await mkdir(join(pkgDir, "bin"), { recursive: true });
    await mkdir(join(pkgDir, "dist", "src"), { recursive: true });
    await writeFile(join(pkgDir, "package.json"), JSON.stringify({ type: "module" }));

    // The whole `bin/` rather than the one shim: the shims import their
    // shared spawn helper (bin/execEntry.js) by a relative specifier, so a
    // package carrying only one file fails at module resolution instead of
    // on the property each case is about.
    await cp(BIN_DIR, join(pkgDir, "bin"), { recursive: true });
    const shim = join(pkgDir, "bin", "flume.js");
    await chmod(shim, 0o755);
    await writeFile(join(pkgDir, "dist", "src", "cli.js"), cli);

    return shim;
  }

  // As npm's shims invoke it: node.exe on the script, argv after it. The
  // shim's own stdio defaults to pipes, so what `stdio: "inherit"` hands the
  // grandchild lands back here per-fd — which is what the stdio cases read.
  const runShim = (
    shim: string,
    args: string[],
    opts: { input?: string; env?: NodeJS.ProcessEnv } = {},
  ) => spawnCaptureSync(process.execPath, [shim, ...args], opts);

  it("bin/flume.js execs dist/src/cli.js with argv preserved", async () => {
    // Identifies itself, so a shim that resolved some *other* file (or
    // failed to resolve one and exited non-zero) cannot pass this.
    const shim = await makePackage(
      `process.stdout.write(JSON.stringify({ entry: "dist/src/cli.js", argv: process.argv.slice(2) }));\n`,
    );

    // Flags, a subcommand, and a `--` passthrough: anything the shim parsed
    // or re-quoted instead of forwarding shows up here.
    const argv = ["tick", "--phase", "build", "--", "-x", "a b"];
    const result = runShim(shim, argv);

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ entry: "dist/src/cli.js", argv });
  }, SPAWN_BUDGET_MS);

  /**
   * Distinct markers per fd, and a non-zero exit — the path where a chatty
   * shim would be most tempted to add a diagnostic of its own. Exact
   * equality on both streams is the whole assertion: a shim that merged the
   * two fds, buffered and re-emitted them, or prefixed either one fails.
   * `process.exitCode` rather than `process.exit()` so the writes flush —
   * exiting outright can truncate a pipe write mid-flight.
   */
  it("bin/flume.js passes the child's stdout and stderr through unmixed and adds no bytes of its own", async () => {
    const shim = await makePackage(
      `process.stdout.write("OUT:dist/src/cli.js");\nprocess.stderr.write("ERR:dist/src/cli.js");\nprocess.exitCode = 3;\n`,
    );

    const result = runShim(shim, ["status"]);

    // The child ran and ran to completion, so the stream assertions below
    // are judging something.
    expect(result.status).toBe(3);
    expect(result.stdout).toBe("OUT:dist/src/cli.js");
    expect(result.stderr).toBe("ERR:dist/src/cli.js");
  }, SPAWN_BUDGET_MS);

  /**
   * `stdio: "inherit"` gives fd 0 to the child too: the shim never reads it,
   * so everything spawnSync writes into the pipe is the child's to consume.
   * Multi-line and with a trailing newline, since a shim that round-tripped
   * stdin through a line reader would drop or normalize those.
   */
  it("bin/flume.js passes stdin through to the child", async () => {
    const shim = await makePackage(
      `import { readFileSync } from "node:fs";\nprocess.stdout.write(JSON.stringify({ stdin: readFileSync(0, "utf8") }));\n`,
    );

    const input = "first line\nsecond line\n";
    const result = runShim(shim, ["tick"], { input });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ stdin: input });
  }, SPAWN_BUDGET_MS);

  /**
   * The shim passes no `env` to spawnSync, so the child's environment is the
   * shim's verbatim. Deep equality against the exact env handed in catches
   * both directions — a var injected (a NODE_OPTIONS, a FLUME_* default) and
   * one rewritten on the way through.
   */
  it("bin/flume.js adds nothing to the child's environment", async () => {
    const shim = await makePackage(`process.stdout.write(JSON.stringify(process.env));\n`);

    // Built off the real env so node.exe still finds what it needs on the
    // Windows lane; the sentinel proves the environment reached the child at
    // all, so the equality below is not being judged over an empty set.
    const env = { ...process.env, FLUME_BIN_SENTINEL: "sentinel-value" };
    const result = runShim(shim, ["status"], { env });

    expect(result.status).toBe(0);
    const childEnv = JSON.parse(result.stdout) as NodeJS.ProcessEnv;
    expect(childEnv["FLUME_BIN_SENTINEL"]).toBe("sentinel-value");
    expect(childEnv).toEqual(env);
  }, SPAWN_BUDGET_MS);

  it("bin/flume.js propagates the child's non-zero exit status", async () => {
    const shim = await makePackage(`process.exit(42);\n`);

    const result = runShim(shim, ["status"]);

    expect(result.status).toBe(42);
    expect(result.signal).toBeNull();
  }, SPAWN_BUDGET_MS);

  /**
   * win32 has no signal delivery: a child that self-kills with SIGTERM there
   * yields a status, so there is no signal for the shim to re-raise and the
   * property is POSIX's alone. Declared skip, not a silent pass — the two
   * cases above still run on the Windows lane.
   */
  it.skipIf(process.platform === "win32")(
    "bin/flume.js re-raises the child's terminating signal",
    async () => {
      // The timer keeps the child alive past the kill, so a shim that
      // mistook a clean exit for a signal cannot pass by accident.
      const shim = await makePackage(
        `process.kill(process.pid, "SIGTERM");\nsetTimeout(() => {}, 10_000);\n`,
      );

      const result = runShim(shim, ["loop"]);

      expect(result.signal).toBe("SIGTERM");
      expect(result.status).toBeNull();
    },
    SPAWN_BUDGET_MS,
  );
});

/**
 * `package.json`'s `bin` map names two entries — the engine's `flume` and the
 * harness package's `flume-harness` (`spec/cli.md`, *Distribution*;
 * `spec/harness.md`, *Adoption and upgrade*) — and npm generates a working
 * shim per platform for each only because each is a Node script carrying the
 * env-node shebang. A `bin` entry pointing at a file without one installs
 * cleanly and fails at the consumer's first invocation, on every platform
 * whose shell reads the first line.
 *
 * Read off the map rather than from a list here, so a third entry added
 * without its shebang is caught by the same case
 * (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */
it("the flume-harness bin is a Node script whose first line is the env-node shebang", async () => {
  const manifest = JSON.parse(
    await readFile(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
  ) as { bin?: Record<string, string> };
  const bins = manifest.bin ?? {};

  // Non-vacuity, and the claim this case is named for: the harness bin is in
  // the map at all, beside the engine's.
  expect(Object.keys(bins).sort()).toContain("flume-harness");
  expect(Object.keys(bins).sort()).toContain("flume");

  const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
  for (const [name, entry] of Object.entries(bins)) {
    const source = await readFile(join(REPO_ROOT, entry), "utf8");
    expect({ name, first: source.split(/\r?\n/)[0] }).toEqual({
      name,
      first: "#!/usr/bin/env node",
    });
  }
});

/**
 * The chain-load verb, read off `scripts/smoke-install.mjs` rather than
 * restated beside it (`.claude/rules/engineering.md`, *Derived state is
 * computed, never restated beside its source*).
 */
async function declaredChainLoadVerb(): Promise<string> {
  const scriptPath = fileURLToPath(new URL("../scripts/smoke-install.mjs", import.meta.url));
  const source = await readFile(scriptPath, "utf8");

  const declared = /^const CHAIN_LOAD_VERB = "([a-z][a-z-]*)";$/m.exec(source);
  // Non-vacuity, twice over: the verb was really read off the script, and the
  // script really hands that constant to the shim rather than an inlined
  // copy these cases would then be judging nothing about.
  expect(
    declared?.[1],
    `${scriptPath} must name the verb its chain-load step drives the shim ` +
      `through, as \`const CHAIN_LOAD_VERB = "<verb>";\` — these cases read it ` +
      `from there rather than restating it`,
  ).toBeTypeOf("string");
  expect(source).toContain("[CHAIN_LOAD_VERB]");
  return declared![1]!;
}

/**
 * `scripts/smoke-install.mjs` adopts the harness under its scratch consumer —
 * `flume-harness init` writing the chain — and drives the installed engine
 * shim at it: the only exercise anywhere of "the installed CLI finds a
 * consumer's chain where adoption wrote it", and the only one that loads the
 * chain every adopter starts from.
 * That step is a check only while the verb it runs exits non-zero on a chain
 * it cannot load; under a best-effort observational verb it answers 0 whether
 * the fixture landed where the CLI looks or not
 * (`.claude/rules/engineering.md`, "A green verdict is proven non-vacuous").
 *
 * The smoke is not a vitest suite and costs a full pack+install, so the
 * property is held here instead — as an agreement case, not a restatement:
 * the verb is read out of the script that actually runs it and driven
 * through the real CLI over a chainless bay. A verb swapped in the script for
 * one that tolerates a failed load reds this, on the script's own word.
 */
it("the install smoke's chain-load fixture is verified by a CLI verb that exits non-zero when the chain is absent", async () => {
  const verb = await declaredChainLoadVerb();

  // A bay with no chain.ts — the shape the smoke's step exists to rule out.
  const dir = await mkFixtureRoot("flume-smoke-verb-");
  try {
    const r = await runCli(dir, [verb]);

    expect(r.out).toContain("chain failed to load");
    expect(r.code).not.toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, SPAWN_BUDGET_MS);

/**
 * The lines a named step owns in any workflow: its own, up to the next
 * sibling list item, with blank and comment lines dropped; undefined when no
 * step carries the name. One delimiter, so a step's body is bounded the same
 * way whichever case — and whichever workflow — is asking.
 */
function namedStep(lines: string[], name: string): string[] | undefined {
  const start = lines.findIndex((l) => l.trimEnd() === `      - name: ${name}`);
  if (start === -1) return undefined;
  const after = lines.findIndex((l, i) => i > start && /^      - /.test(l));
  return lines
    .slice(start + 1, after === -1 ? lines.length : after)
    .filter((l) => l.trim() !== "" && !/^\s*#/.test(l));
}

/** Every step name a workflow's jobs carry, in file order. */
function stepNames(lines: string[]): string[] {
  return lines
    .map((l) => /^      - name: (.*)$/.exec(l.trimEnd())?.[1])
    .filter((n): n is string => n !== undefined);
}

/**
 * The body of a named `ci.yml` step, refusing loudly when the step is gone:
 * every case below that asks what a `ci.yml` step runs reads it through here.
 */
function stepBody(lines: string[], name: string): string[] {
  const body = namedStep(lines, name);
  expect(
    body,
    `${CI_WORKFLOW} must carry a step named "${name}" — this case reads ` +
      `what that step runs`,
  ).toBeDefined();
  return body!;
}

/**
 * The exports-map judge, by the name its workflow step carries.
 *
 * `attw --pack` is the only check in the suite that rules on every
 * resolution mode the map publishes; the type-resolution gate beside it
 * compiles one `nodenext` consumer (`spec/cli.md`, *Distribution*). The two
 * cases below hold the two ways that verdict has been thrown away.
 */
const ATTW_STEP = "attw — declaration-file shape lint";

/** The attw CLI, by the package name its step installs. */
const ATTW_PACKAGE = "@arethetypeswrong/cli";

/**
 * The step ran with `continue-on-error: true`, so every mode it judged was
 * reported and then discarded: a map that stopped resolving under a mode no
 * other check reaches was an annotation on a green lane. The flag was taken
 * for an upstream crash that no longer reproduces, and nothing re-read it
 * once the release moved.
 *
 * A check whose failure the lane absorbs is prose (`.claude/rules/engineering.md`,
 * *Loud or nothing*), and this case is the rung above it: the step's own body,
 * read out of the workflow, must carry no key that lets it pass while red.
 */
it("ci.yml's attw step carries no continue-on-error", async () => {
  const lines = (await readFile(CI_WORKFLOW, "utf8")).split(/\r?\n/);

  const attw = stepBody(lines, ATTW_STEP);

  // Non-vacuity, in the step's own terms: a body that runs the judge at all,
  // so the verdict below is about a live step rather than an empty or
  // renamed one.
  expect(
    attw.filter((l) => l.includes(ATTW_PACKAGE)),
    `the "${ATTW_STEP}" step must run ${ATTW_PACKAGE} — this case judges ` +
      `whether that run can fail the lane. found: ${attw.join(" / ")}`,
  ).toHaveLength(1);

  expect(
    attw.filter((l) => /^\s*continue-on-error:/.test(l)),
    `the "${ATTW_STEP}" step must fail the lane: a \`continue-on-error\` on ` +
      `it discards the one verdict that reads every resolution mode`,
  ).toEqual([]);
});

/**
 * The same verdict thrown away from the other side. The step installed
 * `@arethetypeswrong/cli@latest`, so the judge was whatever had been
 * published by the minute the lane ran: an upstream release could turn this
 * repo red with no change in it, which is how the step earned its
 * `continue-on-error` in the first place.
 *
 * An exact release is what makes the step's red attributable, so this case
 * reads the version the step installs and refuses a floating one — `latest`,
 * a `^`/`~`/`>=` range, an `x` placeholder, or no version at all.
 */
it("ci.yml's attw step installs an exact attw release rather than a floating range", async () => {
  const lines = (await readFile(CI_WORKFLOW, "utf8")).split(/\r?\n/);

  const run = stepBody(lines, ATTW_STEP).filter((l) => l.includes(ATTW_PACKAGE));

  // Non-vacuity: the specifier below is read out of a command that is really
  // there, so a step that stopped naming attw reds here rather than passing
  // over nothing.
  expect(
    run,
    `the "${ATTW_STEP}" step must run ${ATTW_PACKAGE} — this case judges the ` +
      `release it installs. found: ${stepBody(lines, ATTW_STEP).join(" / ")}`,
  ).toHaveLength(1);

  const spec = new RegExp(`${ATTW_PACKAGE}(@[^\\s]*)?`).exec(run[0]!);
  const version = spec?.[1]?.slice(1);
  expect(
    version,
    `the "${ATTW_STEP}" step must pin a release, as ` +
      `\`${ATTW_PACKAGE}@<version>\` — found: ${run[0]!.trim()}`,
  ).toBeTypeOf("string");

  // Exact: three numbers and nothing else. A dist-tag, a caret or tilde
  // range, a trailing-x placeholder and a comparator each resolve to
  // whatever the registry holds at run time, which is someone else's
  // publish deciding this lane's colour.
  expect(
    version,
    `the "${ATTW_STEP}" step must install an exact attw release — ` +
      `"${version}" is a range the registry resolves at run time, so an ` +
      `upstream publish can red this lane`,
  ).toMatch(/^\d+\.\d+\.\d+$/);
});

/**
 * ci.yml's "Consumer-install smoke" used to re-spell the script's steps
 * inline as a shell heredoc, and the two sides drifted exactly as a second
 * spelling does: the POSIX copy fell behind on the chain-load verb and never
 * carried the shim `--version` or `exports`-subpath steps at all, while
 * passing under the same name as the Windows lane's real one.
 *
 * The step is now the script, so the drift has nowhere to live — and this
 * case is what holds it there. It reads the step's body out of the workflow
 * and refuses anything but a single invocation of `scripts/smoke-install.mjs`
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*): a
 * re-inlined `npm pack`, a second chain heredoc, or a stray `npx flume <verb>`
 * is a command this case does not allow. It also holds the handoff the
 * collapse created — the `--scratch` root the smoke is given is the one the
 * type-resolution gate reads its consumer dir and tarball out of.
 */
it("the CI consumer-install smoke runs scripts/smoke-install.mjs rather than re-spelling its steps", async () => {
  const lines = (await readFile(CI_WORKFLOW, "utf8")).split(/\r?\n/);

  const smoke = stepBody(lines, "Consumer-install smoke");

  // Non-vacuity: the step runs something at all, so the equality below is
  // judging a command rather than an empty body.
  expect(smoke.length).toBeGreaterThan(0);

  // One command, and it is the shared script. A `run: |` block would land
  // here as many lines; an inlined `npm pack` or chain heredoc as lines that
  // are not this one.
  expect(smoke).toHaveLength(1);
  const words = (/^\s*run: (node .*)$/.exec(smoke[0]!)?.[1] ?? "").split(/\s+/);
  const at = words.indexOf(SMOKE_SCRIPT);
  expect(
    at,
    `the "Consumer-install smoke" step must be a single ` +
      `\`run: node … ${SMOKE_SCRIPT} …\` — found: ${smoke.join(" / ")}`,
  ).toBeGreaterThan(0);

  // The script it names is really there, so the step is not green over a
  // path that no longer resolves.
  await expect(
    readFile(fileURLToPath(new URL(`../${words[at]!}`, import.meta.url)), "utf8"),
  ).resolves.toContain("CHAIN_LOAD_VERB");

  // The scratch root the smoke is handed is the one the next step reads its
  // consumer dir and tarball out of — the handoff collapsing the step
  // created, and the one thing a rename would break silently.
  const scratch = /--scratch "([^"]+)"/.exec(words.slice(at + 1).join(" "));
  expect(
    scratch?.[1],
    `the smoke step must name the scratch root it keeps, as ` +
      `\`--scratch "<dir>"\`, for the type-resolution gate to read`,
  ).toBeTypeOf("string");

  const gate = stepBody(lines, "Consumer type-resolution gate");
  expect(gate.some((l) => l.includes(scratch![1]!))).toBe(true);
});

/** The request the package's own export surface is read through. */
const SURFACE_REQUEST = {
  root: REPO_ROOT,
  buildConfig: "tsconfig.build.json",
  programConfig: "tsconfig.json",
} as const;

/**
 * What each published subpath hands out, read once for the cases below.
 *
 * {@link subpathExports} runs the real declaration emit, so a call per case
 * would pay that cost for each — the memo the export scan's own suite takes
 * for the same reason (`tests/exportConsumers.test.ts`).
 */
let surfaceMemo: readonly SubpathExports[] | undefined;
const publishedSubpaths = (): readonly SubpathExports[] =>
  (surfaceMemo ??= subpathExports(SURFACE_REQUEST));

/** Every specifier the type-resolution gate's consumer probe imports from. */
async function probeImportSpecifiers(): Promise<ReadonlySet<string>> {
  const lines = (await readFile(CI_WORKFLOW, "utf8")).split(/\r?\n/);
  const probe = stepBody(lines, "Consumer type-resolution gate").join("\n");
  return new Set([...probe.matchAll(/\bfrom "([^"]+)"/g)].map((m) => m[1]!));
}

/**
 * The `types` condition of a subpath nothing imports is proven by nothing: the
 * install legs are what prove an entry point resolves (`spec/cli.md`,
 * *Distribution*), and the probe is the only leg that compiles against the
 * declarations at all — the smoke reaches each subpath by value, through the
 * `default` condition. So the probe's reach is read against the manifest
 * rather than against a list kept here, and a subpath published with a `types`
 * target the probe never imports reds in the default lane.
 */
it("the CI consumer probe imports every exports subpath the manifest publishes a types condition for", async () => {
  const subpaths = exportSubpaths(SURFACE_REQUEST).subpaths.filter(
    (s) => s.types !== undefined,
  );
  const imported = await probeImportSpecifiers();

  // Non-vacuity: the manifest publishes typed subpaths and the probe imports
  // something, so the verdict below judges specifiers rather than an empty
  // read of a renamed step or a rewritten manifest.
  expect(subpaths.length).toBeGreaterThan(0);
  expect(imported.size).toBeGreaterThan(0);

  expect(
    subpaths.filter((s) => !imported.has(s.specifier)).map((s) => s.subpath),
    "the manifest publishes a `types` condition for these subpaths and the " +
      "consumer probe imports none of them, so no install leg typechecks them",
  ).toEqual([]);
});

/**
 * The type-resolution gate's consumer probe is a hand-written import list, and
 * no typecheck reads it before CI: when the root stopped exporting
 * `renderPrompt` as a value, the probe kept importing it and the `ci` job went
 * red where nothing local could see it. So each subpath's list is read out of
 * the step and judged against what that subpath actually hands out —
 * `subpathExports` (`tests/helpers/exportGraph.ts`), which reads the
 * declaration emit the probe's own typecheck resolves against
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). A value import must name an exported value; a type import, any
 * export.
 *
 * One sequence with a call per subpath, never a loop over the manifest's keys:
 * a list a rename could empty registers no case at all, which is the vacuous
 * green the coverage case above exists to catch.
 */
function probeSurfaceCase(title: string, subpath: string): void {
  it(title, async () => {
    const target = publishedSubpaths().find((s) => s.subpath === subpath);
    expect(
      target,
      `package.json's exports map must publish a \`types\` condition for ` +
        `\`${subpath}\` — this case reads what the probe imports from it`,
    ).toBeTypeOf("object");
    const { specifier, exported } = target!;

    const lines = (await readFile(CI_WORKFLOW, "utf8")).split(/\r?\n/);
    const probe = stepBody(lines, "Consumer type-resolution gate").join("\n");

    const quoted = specifier.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const clauses = (typeOnly: boolean): string[] =>
      [
        ...probe.matchAll(
          new RegExp(`import${typeOnly ? " type" : ""} \\{([^}]*)\\} from "${quoted}"`, "g"),
        ),
      ].flatMap((m) =>
        m[1]!
          .split(",")
          .map((name) => name.trim())
          .filter((name) => name !== ""),
      );
    const values = clauses(false);
    const types = clauses(true);

    // Non-vacuity: the probe imports both kinds from this subpath, so the
    // verdicts below judge names rather than an empty read of a renamed step.
    expect(values.length).toBeGreaterThan(0);
    expect(types.length).toBeGreaterThan(0);

    // Non-vacuity on the resolving side: the subpath hands out names at all,
    // so the two verdicts below judge the probe's list against a surface
    // rather than against an emit that resolved nothing.
    expect(exported.size).toBeGreaterThan(0);

    expect(
      values.filter((name) => exported.get(name) !== true),
      `the probe imports these as values, and \`${specifier}\` exports no value by that name`,
    ).toEqual([]);
    expect(
      types.filter((name) => !exported.has(name)),
      `the probe imports these as types, and \`${specifier}\` exports nothing by that name`,
    ).toEqual([]);
  });
}

probeSurfaceCase(
  "every value the CI consumer probe imports from the package root is one the package's export surface hands out",
  ".",
);
probeSurfaceCase(
  "every value the CI consumer probe imports from the harness subpath is one the harness export surface hands out",
  "./harness",
);

/**
 * The smoke's win32 argv fence, driven from whatever host the lane runs on.
 *
 * The step runner `scripts/smoke-install.mjs` exports takes the platform it
 * decides from, so both of its win32 decisions — the shell it spawns through
 * and the `cmd.exe` re-parse refusal that shell brings with it — are reachable
 * from the posix lane. Read off `process.platform` when the module loaded, as they
 * were, the refusal was held by nothing in-tree: deleting it stayed green on
 * every lane, the windows-latest one included, whose scratch path carries no
 * word `cmd.exe` would rewrite.
 *
 * Importing the script at all is what its direct-invocation guard buys
 * (`scripts/directInvocation.mjs`), and what tsconfig.json's allowJs lets
 * this file typecheck. A .mjs body stays unchecked — checkJs is off — so this
 * case drives the behavior, never the types.
 */
it("the smoke step runner refuses an argv cmd.exe would re-parse when the platform it is given is win32", () => {
  // The shape every step is handed: a path the run composed under a scratch
  // dir whose name carries a space, which `cmd /d /s /c` would arrive at as
  // two words.
  const tarball = join("/smoke scratch", "dtmd-flume-0.0.0.tgz");
  const step = "npm install tarball";

  // Quiet, and the same silence the other cases here keep: the step runner
  // announces every step on stdout before it decides anything.
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(() => stepRunner("win32")(step, "npm", ["install", tarball])).toThrow(
      `${step}: this step takes a shell on win32, and cmd.exe would re-parse ` +
        `the word \`${tarball}\``,
    );

    // The other target that takes the shell: a generated shim, which npm
    // writes as a batch file on exactly this platform. Refused for the shim
    // path itself here, which is the command word of the `cmd /d /s /c` line.
    const shim = join("/smoke scratch", "node_modules", ".bin", "flume.cmd");
    expect(() =>
      stepRunner("win32")("generated shim --version", shim, ["--version"]),
    ).toThrow(
      `generated shim --version: this step takes a shell on win32, and ` +
        `cmd.exe would re-parse the word \`${shim}\``,
    );

    // The refusal is the platform's, not the argv's. The same words handed a
    // posix runner reach the spawn — which is the one place a missing binary
    // can be reported from, so this arm also proves the win32 arm above threw
    // *before* spawning anything.
    expect(() =>
      stepRunner("linux")(step, "flume-smoke-no-such-binary", ["install", tarball]),
    ).toThrow(/ENOENT/);
  } finally {
    log.mockRestore();
  }
});

/**
 * The other half of that fence: the steps it must *not* bound.
 *
 * The shell is what brings the re-parse, and only a batch file needs one — the
 * generated shims and `npm`, which the step runner decides from the target the
 * step names. `process.execPath` and `git` are binaries node spawns directly on
 * every platform, so their argv reaches them verbatim and no word in it is the
 * refusal's business. Decided from the platform alone, as it was, the fence
 * swallowed them too: `process.execPath` under a default win32 node install is
 * `C:\Program Files\nodejs\node.exe`, so the windows-latest lane refused its
 * own `exports subpaths` step over a space in a path the run never composed,
 * and never reached the acceptance the steps past it carry.
 *
 * The target here does not exist, so the spawn is the one thing that can be
 * reported from beyond the fence — a refusal would have thrown before it.
 */
it("the smoke step runner reaches the spawn on win32 for a step whose target is not a generated shim", () => {
  const node = join("/Program Files", "nodejs", "flume-smoke-no-such-node.exe");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(() =>
      stepRunner("win32")("exports subpaths", node, ["subpaths.mjs"]),
    ).toThrow(/ENOENT/);
  } finally {
    log.mockRestore();
  }
});

/**
 * The guard the case above leans on, checked rather than assumed: a module
 * whose steps run at load offers no runner to drive, and `npm pack` inside a
 * vitest worker is not a thing this lane can afford either.
 *
 * The probe hands the module the smoke's own `--scratch` with no value, which
 * the script refuses as a usage error at exit 2. So a module that parses argv
 * and runs its steps at import reds here in milliseconds, on its own refusal,
 * rather than after a full pack and install; and the marker it prints instead
 * is asserted as the whole of stdout, so a step that merely logged before
 * failing cannot pass either.
 */
it("importing the install smoke module does not run the smoke", async () => {
  const marker = "imported, nothing ran";
  const dir = await mkTempDir("flume-smoke-import-");
  try {
    const probe = join(dir, "probe.mjs");
    await writeFile(
      probe,
      `process.argv = [process.argv[0], import.meta.filename, "--scratch"];\n` +
        `await import(${JSON.stringify(
          pathToFileURL(fileURLToPath(new URL(`../${SMOKE_SCRIPT}`, import.meta.url)))
            .href,
        )});\n` +
        `console.log(${JSON.stringify(marker)});\n`,
    );

    const r = await runNodeStreams(dir, [TSX_CLI, probe]);
    expect({ code: r.code, stdout: r.stdout.trim() }).toEqual({
      code: 0,
      stdout: marker,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, SPAWN_BUDGET_MS);


/**
 * A tsconfig `include` entry as a matcher over repo-relative paths: `**` and
 * `*` only, which is every form this repo's `include` uses.
 */
function includeMatcher(pattern: string): RegExp {
  const body = pattern
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) =>
      part === "**/"
        ? "(?:[^/]+/)*"
        : part === "**"
          ? ".*"
          : part === "*"
            ? "[^/]*"
            : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${body}$`);
}

/**
 * The same defect as the case above, one step over. ci.yml's groomer-consumer
 * smoke carried its chain as an inline heredoc — a condensed second spelling
 * of `examples/backlog-groomer-chain.ts` that no typecheck and no suite read.
 * It drifted the way a second spelling does: it went on calling an engine
 * export the api had renamed out from under it, red only when the lane ran,
 * while the step still claimed publish acceptance under its own name
 * (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
 *
 * The step now copies a committed chain in, and this case is what holds it
 * there: the one command that puts a chain at the consumer's
 * `.flume/chain.ts` must be a copy of a repo path, that path must exist, and
 * `tsconfig.json`'s `include` must cover it. "Checked" is the whole claim, so
 * it resolves against the manifest that decides what `tsc` reads rather than
 * against a directory name remembered here.
 */
it("the consumer-smoke workflow step installs a checked chain file rather than an inline heredoc", async () => {
  const lines = (await readFile(CI_WORKFLOW, "utf8")).split(/\r?\n/);
  const step = stepBody(lines, "Second reference chain smoke (backlog-groomer)");

  // Non-vacuity: the step runs something at all, so what follows judges a
  // body rather than an empty one.
  expect(step.length).toBeGreaterThan(0);

  const installs = step.filter((l) => l.includes(".flume/chain.ts"));
  // Non-vacuity in the step's own terms: a body naming no chain at all would
  // satisfy every "not a heredoc" claim below over nothing.
  expect(
    installs.length,
    `the groomer-consumer step must put a chain at the consumer's ` +
      `.flume/chain.ts — no command in it names that path`,
  ).toBeGreaterThan(0);

  // One command puts it there, and it is a copy. A `cat > .flume/chain.ts
  // <<'EOF'` heredoc lands here as a line this pattern refuses.
  expect(installs).toHaveLength(1);
  const copied = /^cp\s+"?\$REPO\/([^"\s]+)"?\s+"?\.flume\/chain\.ts"?$/.exec(
    installs[0]!.trim(),
  );
  expect(
    copied,
    `the groomer-consumer step must install its chain as ` +
      `\`cp "$REPO/<path>" .flume/chain.ts\` — found: ${installs[0]!.trim()}`,
  ).not.toBeNull();

  const source = copied![1]!;

  // The path it names really resolves, so the step is not green over a file a
  // rename left behind — and what it resolves to is a chain module.
  await expect(
    readFile(fileURLToPath(new URL(`../${source}`, import.meta.url)), "utf8"),
  ).resolves.toContain("export default");

  const tsconfig = JSON.parse(
    await readFile(fileURLToPath(new URL("../tsconfig.json", import.meta.url)), "utf8"),
  ) as { include?: string[] };
  const include = tsconfig.include ?? [];
  // Non-vacuity: `some` over an absent or empty `include` is false for a
  // reason this case is not about.
  expect(include.length, "tsconfig.json must declare `include`").toBeGreaterThan(0);
  expect(
    include.some((pattern) => includeMatcher(pattern).test(source)),
    `${source} is the chain the groomer-consumer smoke installs, but no ` +
      `tsconfig.json \`include\` pattern covers it — the next api rename would ` +
      `red in that lane rather than in \`pnpm typecheck\`. include: ` +
      include.join(", "),
  ).toBe(true);
});

/**
 * The same defect as the two cases above, one step further down the
 * publish-acceptance run. The pack file-set guard carried its whole judge as
 * a heredoc written to a temp file and run from there — a judge no suite
 * could reach, and whose three negation arms selected over an empty set the
 * day the manifest stopped declaring a `!` entry, so a regression in them
 * would have shipped a green publish gate
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 *
 * The step is now one invocation of `scripts/check-pack.mjs`, whose arms the
 * default suite drives over fixtures (`tests/packGuard.test.ts`), and this
 * case is what holds it there: no heredoc writes a script, exactly one
 * command names the judge, the judge resolves on disk, the loader the step
 * carries is read off what that module actually imports, and the report the
 * judge is handed is the one the step's own `npm pack` wrote.
 */
it("the CI npm pack file-set guard runs a committed script rather than an inline judge", async () => {
  const lines = (await readFile(CI_WORKFLOW, "utf8")).split(/\r?\n/);
  const step = stepBody(lines, "npm pack file-set guard");

  // Non-vacuity: the step runs something at all, so what follows judges a
  // body rather than an empty one.
  expect(step.length).toBeGreaterThan(0);

  // Nothing in the step writes a script to run. A re-inlined judge arrives
  // as the heredoc that opens it.
  expect(
    step.filter((l) => l.includes("<<")),
    `the "npm pack file-set guard" step must carry no heredoc — its judge is ` +
      `a committed module, not a script the workflow writes`,
  ).toEqual([]);

  const invocations = step.filter((l) => l.includes(PACK_GUARD_SCRIPT));
  expect(
    invocations.length,
    `the "npm pack file-set guard" step must run ${PACK_GUARD_SCRIPT} — no ` +
      `command in it names that path. found: ${step.join(" / ")}`,
  ).toBeGreaterThan(0);
  expect(invocations).toHaveLength(1);

  const words = invocations[0]!.trim().split(/\s+/);
  expect(words[0]).toBe("node");
  const at = words.indexOf(PACK_GUARD_SCRIPT);
  expect(
    at,
    `the judge must be invoked as \`node … ${PACK_GUARD_SCRIPT} <report>\` — ` +
      `found: ${invocations[0]!.trim()}`,
  ).toBeGreaterThan(0);

  // The module it names is really there, and it is the judge rather than
  // some other file a rename left at that path.
  const judge = await readFile(
    fileURLToPath(new URL(`../${words[at]!}`, import.meta.url)),
    "utf8",
  );
  expect(judge).toContain("export function judgePack");

  // The handoff inside the step: the report the judge parses is the one this
  // step's own `npm pack` wrote, in the JSON shape it parses.
  const report = words[at + 1];
  expect(
    report,
    `the judge must be handed the pack report to read`,
  ).toBeTypeOf("string");

  const packed = step.filter((l) => l.trim().startsWith("npm pack "));
  expect(packed).toHaveLength(1);
  expect(packed[0]!).toContain("--json");
  expect(
    packed[0]!,
    `the \`npm pack\` in the step must write the report the judge is handed ` +
      `(${report}) — found: ${packed[0]!.trim()}`,
  ).toContain(report!);
});

/**
 * `spec/cli.md`, *win32 is a supported host*, makes the support commitment
 * conditional on the Windows lane being read — and the condition is a fact
 * about a committed file that nothing above prose held. A workflow that
 * stopped firing on push to `main`, or a lane that quietly lost a step, would
 * source no findings while the section still read as current.
 *
 * Which job *is* the lane is `.flume/declaration.ts`'s to say, not this
 * file's: that entry is what the inbox slice polls (`spec/harness.md`, *CI
 * lanes as a findings source*), so a job renamed on one side only reds here
 * rather than sourcing silence. The step set resolves through `package.json`'s
 * scripts for the same reason — the manifest owns each command's spelling.
 */

const CI_WORKFLOW = fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url));

/** The install smoke, by the repo-relative path every site that runs it names. */
const SMOKE_SCRIPT = "scripts/smoke-install.mjs";

/** The pack file-set judge, by the path the workflow step invokes it at. */
const PACK_GUARD_SCRIPT = "scripts/check-pack.mjs";

/** A workflow with comments and blank lines dropped — every reader below is indentation-structural. */
async function workflowLines(path: string): Promise<string[]> {
  return (await readFile(path, "utf8"))
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "" && !/^\s*#/.test(l));
}

const indentOf = (line: string): number => line.search(/\S/);

/** The lines strictly inside the block `key:` opens at `indent`; undefined when there is no such key. */
function yamlBlock(lines: string[], key: string, indent: number): string[] | undefined {
  const start = lines.findIndex(
    (l) => indentOf(l) === indent && l.trimStart().startsWith(`${key}:`),
  );
  if (start === -1) return undefined;
  const out: string[] = [];
  for (let i = start + 1; i < lines.length && indentOf(lines[i]!) > indent; i++) out.push(lines[i]!);
  return out;
}

/** The scalar `key:` carries at `indent`; undefined when there is no such key. */
function yamlScalar(lines: string[], key: string, indent: number): string | undefined {
  const line = lines.find((l) => indentOf(l) === indent && l.trimStart().startsWith(`${key}:`));
  return line === undefined ? undefined : line.trimStart().slice(key.length + 1).trim();
}

const unquote = (s: string): string => s.trim().replace(/^["']|["']$/g, "");

/** The sequence `key:` carries at `indent`, in flow (`[a, b]`) or block (`- a`) form. */
function yamlSeq(lines: string[], key: string, indent: number): string[] | undefined {
  const inline = yamlScalar(lines, key, indent);
  if (inline === undefined) return undefined;
  const flow = /^\[(.*)\]$/.exec(inline);
  if (flow) return flow[1]!.split(",").map(unquote).filter((s) => s !== "");
  if (inline !== "") return undefined; // a scalar, not a sequence
  return (yamlBlock(lines, key, indent) ?? [])
    .filter((l) => l.trimStart().startsWith("- "))
    .map((l) => unquote(l.trimStart().slice(2)));
}

/** Every shell command a job's steps run, block scalars expanded line-wise. */
function runCommands(job: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < job.length; i++) {
    const run = /^\s*(?:- )?run:\s*(.*)$/.exec(job[i]!);
    if (!run) continue;
    const value = run[1]!.trim();
    if (!/^[|>][-+]?$/.test(value)) {
      out.push(value);
      continue;
    }
    const indent = indentOf(job[i]!);
    for (let j = i + 1; j < job.length && indentOf(job[j]!) > indent; j++) out.push(job[j]!.trim());
  }
  return out;
}

/** The manifest's `scripts` block — the single source of every command spelling below. */
async function packageScripts(): Promise<Record<string, string>> {
  const manifest = fileURLToPath(new URL("../package.json", import.meta.url));
  return JSON.parse(await readFile(manifest, "utf8")).scripts ?? {};
}

/**
 * How a workflow step may spell running a package script: either `pnpm`
 * invocation, or the script's own body run inline. Resolved against the
 * manifest rather than a second copy of the command text in a case, so a
 * re-spelled script moves both sides of every reader at once.
 */
const scriptSpellings = (script: string, body: string): string[] => [
  `pnpm ${script}`,
  `pnpm run ${script}`,
  `pnpm ${body}`,
];

it("the CI workflow runs on every push to main", async () => {
  const lines = await workflowLines(CI_WORKFLOW);

  const triggers = yamlBlock(lines, "on", 0);
  expect(triggers, `${CI_WORKFLOW} must declare its triggers under \`on:\``).toBeDefined();

  const push = yamlBlock(triggers!, "push", 2);
  expect(
    push,
    `${CI_WORKFLOW} must carry a \`push:\` trigger — a loop committing straight ` +
      `to \`main\` has no merge gate to hang the lane off, so the push run is ` +
      `the only thing that sources findings`,
  ).toBeDefined();

  const branches = yamlSeq(push!, "branches", 4);
  expect(
    branches,
    `the \`push:\` trigger must name the branches it fires on as a sequence`,
  ).toBeDefined();

  // Non-vacuity: a branch filter that named nothing would fire on nothing,
  // and an empty list satisfies no membership claim worth making.
  expect(branches!.length).toBeGreaterThan(0);
  expect(branches).toContain("main");
});

it("the windows-latest lane runs typecheck, the default test lane, build and the install smoke", async () => {
  const lines = await workflowLines(CI_WORKFLOW);

  const lane = declaration.ci?.find((l) => l.workflow === basename(CI_WORKFLOW));
  expect(
    lane,
    `.flume/declaration.ts must declare the CI lane it reads findings from on ` +
      `${basename(CI_WORKFLOW)} — this case reads what that lane runs`,
  ).toBeDefined();

  const jobs = yamlBlock(lines, "jobs", 0);
  expect(jobs, `${CI_WORKFLOW} must declare \`jobs:\``).toBeDefined();

  const job = yamlBlock(jobs!, lane!.job, 2);
  expect(
    job,
    `the declared lane names job \`${lane!.job}\`, which ${CI_WORKFLOW} does not ` +
      `define — the inbox slice would poll a job that never runs`,
  ).toBeDefined();

  expect(yamlScalar(job!, "runs-on", 4)).toBe("windows-latest");

  const commands = runCommands(job!);

  // Non-vacuity: the lane runs something at all, so the membership checks
  // below are judging a step set rather than an empty job.
  expect(commands.length).toBeGreaterThan(0);

  const scripts = await packageScripts();

  /** Each step `spec/cli.md` names, keyed by the package script that owns its spelling. */
  const steps = [
    { step: "typecheck", script: "typecheck" },
    { step: "the default test lane", script: "test" },
    { step: "build", script: "build" },
    { step: "the install smoke", script: "smoke:install" },
  ];

  for (const { step, script } of steps) {
    const body = scripts[script];
    expect(body, `package.json must carry a \`${script}\` script`).toBeTypeOf("string");

    const spellings = scriptSpellings(script, body!);
    expect(
      commands.some((c) => spellings.includes(c)),
      `the \`${lane!.job}\` lane must run ${step} (\`pnpm ${script}\`) — found: ` +
        commands.join(" / "),
    ).toBe(true);
  }
});

/**
 * `spec/cli.md`, *Versioning policy*: the push of a `v*` tag publishes. The
 * cut's irreversible step is a workflow no typecheck and no suite would
 * otherwise read, and its failure modes are silent in opposite directions — a
 * trigger that matches no tag publishes nothing while the policy still reads
 * as current; a tagged tree nothing judged publishes whatever it contains,
 * and the smoke after the publish can only report what already shipped; and a
 * smoke step drifting from the flag the script parses reds a cut on its own
 * plumbing. Every case below is an indentation-structural reader over the
 * committed yaml, and the judgment and the smoke are agreement cases: the
 * commands are read out of the workflow and resolved against what ci.yml's
 * own lane runs and what `scripts/smoke-install.mjs` actually parses.
 */

const RELEASE_WORKFLOW = fileURLToPath(new URL("../.github/workflows/release.yml", import.meta.url));

it("the release workflow publishes on a v-prefixed tag push under the repository's NPM_TOKEN", async () => {
  const lines = await workflowLines(RELEASE_WORKFLOW);

  const triggers = yamlBlock(lines, "on", 0);
  expect(triggers, `${RELEASE_WORKFLOW} must declare its triggers under \`on:\``).toBeDefined();

  const push = yamlBlock(triggers!, "push", 2);
  expect(
    push,
    `${RELEASE_WORKFLOW} must fire on \`push:\` — the tag push is what publishes`,
  ).toBeDefined();

  const tags = yamlSeq(push!, "tags", 4);
  expect(
    tags,
    `the \`push:\` trigger must name the tag patterns it fires on as a sequence — ` +
      `a push trigger with no \`tags:\` filter fires on branches instead, and ` +
      `would publish off every commit`,
  ).toBeDefined();

  // Non-vacuity: a pattern list that named nothing would match no tag, and
  // the membership claim below would hold over an empty filter.
  expect(tags!.length).toBeGreaterThan(0);
  expect(tags!.some((t) => t.startsWith("v"))).toBe(true);

  const commands = runCommands(lines);
  expect(commands.length).toBeGreaterThan(0);

  const publishes = commands.filter((c) => /^npm publish\b/.test(c));
  expect(
    publishes,
    `${RELEASE_WORKFLOW} must publish with \`npm publish\` — pnpm ignores the ` +
      `env-var auth form and falls through to ~/.npmrc — found: ${commands.join(" / ")}`,
  ).toHaveLength(1);

  // The credential is the repository secret the policy names, read from the
  // workflow rather than assumed: a publish step wired to some other secret
  // authenticates as something nobody rotated.
  expect(lines.some((l) => l.includes("secrets.NPM_TOKEN"))).toBe(true);
});

it("the release lane's registry smoke runs scripts/smoke-install.mjs through flags the script parses", async () => {
  const commands = runCommands(await workflowLines(RELEASE_WORKFLOW));

  const smoke = commands.filter((c) => c.includes("scripts/smoke-install.mjs"));
  expect(
    smoke,
    `${RELEASE_WORKFLOW} must run the shared install smoke — the registry leg ` +
      `is that script pointed at what was published, not a second spelling of it`,
  ).toHaveLength(1);

  const source = await readFile(
    fileURLToPath(new URL("../scripts/smoke-install.mjs", import.meta.url)),
    "utf8",
  );
  const parsed = new Set([...source.matchAll(/flagValue\("(--[a-z-]+)"\)/g)].map((m) => m[1]!));

  // Non-vacuity on both sides: the script parses flags at all, and the step
  // passes some — otherwise the agreement below holds over two empty sets.
  expect(parsed.size).toBeGreaterThan(0);
  // Only what follows the script path: a flag ahead of it is node's own, and
  // holding node's flags to the script's parser would red on plumbing the
  // script never reads.
  const words = smoke[0]!.split(/\s+/);
  const passed = [
    ...words
      .slice(words.indexOf(SMOKE_SCRIPT) + 1)
      .join(" ")
      .matchAll(/(--[a-z-]+)/g),
  ].map((m) => m[1]!);
  expect(passed.length).toBeGreaterThan(0);

  for (const flag of passed) {
    expect(
      parsed.has(flag),
      `the release smoke passes \`${flag}\`, which scripts/smoke-install.mjs does ` +
        `not parse — it would be ignored and the step would pass against the ` +
        `default pack target instead of the registry`,
    ).toBe(true);
  }

  // The registry target specifically: a run that lost the flag silently
  // re-smokes a pack of the checked-out tree, which proves nothing about
  // what the tag published.
  expect(passed).toContain("--from-registry");
});

/**
 * Every place the tree spells running the install smoke, each discovered by
 * its own name — a `smoke:`-prefixed manifest script, a workflow step whose
 * `name:` says install smoke — and never by what its body happens to
 * mention, so a claim about those bodies cannot select for itself.
 *
 * The windows lane (a bare `pnpm run smoke:install` step) and the release cut
 * by hand are not sites of their own: both reach the script through the
 * manifest script, which is a site and is read here.
 */
async function installSmokeSites(): Promise<
  { source: string; site: string; commands: string[] }[]
> {
  const sites: { source: string; site: string; commands: string[] }[] = [];

  for (const [script, body] of Object.entries(await packageScripts())) {
    if (!/^smoke:/.test(script)) continue;
    sites.push({
      source: "package.json",
      site: `package.json's \`${script}\` script`,
      commands: [body],
    });
  }

  for (const workflow of [CI_WORKFLOW, RELEASE_WORKFLOW]) {
    const lines = await workflowLines(workflow);
    for (const name of stepNames(lines)) {
      if (!/install smoke/i.test(name)) continue;
      sites.push({
        source: basename(workflow),
        site: `${basename(workflow)}'s "${name}" step`,
        commands: runCommands(namedStep(lines, name) ?? []),
      });
    }
  }

  return sites;
}

/**
 * The install smoke is spelled in three places, and two of them were read:
 * the consumer step in `.github/workflows/ci.yml` and the registry step in
 * `.github/workflows/release.yml` each carry a case refusing a body that is
 * anything but the shared script. The third —
 * `package.json`'s `smoke:install`, which is what the windows lane runs and
 * what the release cut runs by hand — was read by no case for what it
 * invokes: the windows-lane case above resolves that script's body out of the
 * manifest to learn how the lane may spell the step, and asserts nothing
 * about the body itself. A `smoke:install` re-pointed at some other command,
 * or at a re-inlined copy of the script's steps, left a case titled for that
 * lane's install smoke green over a link nothing read
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 *
 * This case holds the one property all three sites share. Each keeps its own
 * stronger arms where it has them — a single command only, the flags the
 * script actually parses — and the roster is discovered from the names rather
 * than listed here, so a fourth site named for the install smoke is held the
 * moment it lands rather than when someone remembers to add it.
 */
it("every site that runs the install smoke invokes scripts/smoke-install.mjs", async () => {
  const sites = await installSmokeSites();

  // Non-vacuity on the roster: discovery found a site in every file that
  // spells the invocation. A manifest script renamed out of the `smoke:`
  // family, or a step renamed off "install smoke", drops out of the set here
  // rather than quietly shrinking what the loop below judges.
  const spellers = ["package.json", basename(CI_WORKFLOW), basename(RELEASE_WORKFLOW)].sort();
  expect(
    [...new Set(sites.map((s) => s.source))].sort(),
    `each of ${spellers.join(", ")} must carry a site named for the install ` +
      `smoke — found: ${sites.map((s) => s.site).join(" / ") || "none"}`,
  ).toEqual(spellers);

  for (const { site, commands } of sites) {
    // Non-vacuity per site: the site runs something at all, so the membership
    // claim below judges a command rather than an empty body.
    expect(commands.length, `${site} must run a command`).toBeGreaterThan(0);

    expect(
      commands.some((c) => c.split(/\s+/).includes(SMOKE_SCRIPT)),
      `${site} must invoke \`${SMOKE_SCRIPT}\` — a site that spells the install ` +
        `smoke's steps itself drifts from the script its siblings run while ` +
        `passing under the same name — found: ${commands.join(" / ")}`,
    ).toBe(true);
  }
});

/**
 * The judgment that stands in front of the publish. Which lane's judgment is
 * read off the host: the ci.yml lane that runs on the same runner as the
 * publish job is the one whose green says something about this tree on this
 * host, and its typecheck and default suite are what the release lane
 * borrows. Both sides resolve through `package.json`'s scripts, so a
 * re-spelled script moves them together or reds here.
 */
it("the release workflow judges the tagged tree before its publish step", async () => {
  const releaseLines = await workflowLines(RELEASE_WORKFLOW);

  const host = yamlScalar(releaseLines, "runs-on", 4);
  expect(
    host,
    `${RELEASE_WORKFLOW}'s publish job must name the host it runs on — the ` +
      `judgment this case holds it to is the ci.yml lane's that runs there too`,
  ).toBeTypeOf("string");

  const ciJobs = yamlBlock(await workflowLines(CI_WORKFLOW), "jobs", 0);
  expect(ciJobs, `${CI_WORKFLOW} must declare \`jobs:\``).toBeDefined();

  const sameHost = (declaration.ci ?? [])
    .filter((l) => l.workflow === basename(CI_WORKFLOW))
    .filter((l) => {
      const job = yamlBlock(ciJobs!, l.job, 2);
      return job !== undefined && yamlScalar(job, "runs-on", 4) === host;
    });
  expect(
    sameHost.map((l) => l.name),
    `exactly one declared ${basename(CI_WORKFLOW)} lane must run on ${host} — ` +
      `that lane's judgment is what this case requires in front of the publish`,
  ).toHaveLength(1);

  const judge = runCommands(yamlBlock(ciJobs!, sameHost[0]!.job, 2)!);
  const release = runCommands(releaseLines);

  // Non-vacuity on both sides: each job runs commands at all, so the
  // membership and ordering claims below read real step sets rather than
  // holding over two empty ones.
  expect(judge.length).toBeGreaterThan(0);
  expect(release.length).toBeGreaterThan(0);

  // The lane's tool-level invocations, for the failure messages below: a
  // block scalar expands line-wise, and a shell body's `if`/`echo` lines
  // bury the step a reader needs to see. Every spelling judged below starts
  // with a package manager, so the narrower report hides no match.
  const invocations = release.filter((c) => /^(?:pnpm|npm|npx|node)\b/.test(c)).join(" / ");

  const publishAt = release.findIndex((c) => /^npm publish\b/.test(c));
  expect(
    publishAt,
    `${RELEASE_WORKFLOW} must publish with \`npm publish\` — this case reads what ` +
      `stands in front of it — found: ${invocations}`,
  ).toBeGreaterThanOrEqual(0);

  const scripts = await packageScripts();

  /** The judgment itself, keyed by the package script that owns its spelling. */
  const steps = [
    { step: "typecheck", script: "typecheck" },
    { step: "the default test lane", script: "test" },
  ];

  for (const { step, script } of steps) {
    const body = scripts[script];
    expect(body, `package.json must carry a \`${script}\` script`).toBeTypeOf("string");
    const spellings = scriptSpellings(script, body!);

    // The judgment is the ci lane's own, never a second spelling invented for
    // the cut: a step that lane stopped running is not judgment the release
    // lane can borrow the authority of.
    expect(
      judge.some((c) => spellings.includes(c)),
      `the \`${sameHost[0]!.job}\` lane must run ${step} (\`pnpm ${script}\`) for ` +
        `the release lane to apply that lane's judgment`,
    ).toBe(true);

    const at = release.findIndex((c) => spellings.includes(c));
    expect(
      at,
      `${RELEASE_WORKFLOW} must run ${step} (\`pnpm ${script}\`) over the tagged ` +
        `tree — the publish is irreversible and the smoke after it can only ` +
        `report what already shipped — found: ${invocations}`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      at,
      `${RELEASE_WORKFLOW} runs ${step} at command ${at}, past the \`npm publish\` ` +
        `at ${publishAt} — the registry would have the tree before anything judged it`,
    ).toBeLessThan(publishAt);
  }
});
