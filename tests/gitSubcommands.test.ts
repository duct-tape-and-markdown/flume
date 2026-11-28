/**
 * The README and `docs/CLI.md` both state outright that the engine
 * fast-forwards trunk and never pushes it — which remote, under which
 * credential, and what a refused push means stay the operator's policy. This
 * file is the rung above those two sentences: every git invocation the engine
 * and the harness ship, read to the subcommand it names, held to that claim
 * mechanically (`.claude/rules/engineering.md`, *Narration is the ladder's
 * bottom rung*).
 *
 * The repo pin asserts an **absence**, so it comes after its detector shown
 * working — a fixture domain whose invocations are known by construction,
 * written in each of the spellings these trees reach git by: a shared spawn
 * door taking an argv list, a direct capture naming `git` at the call site,
 * and a shell form spelling the whole command line. Without that, "no
 * invocation names push" is a claim no failing run has ever backed, and it
 * stays green however narrow the scan drifts
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 *
 * The scanner is the same one in both, so the fixture cannot drift into
 * testing a second implementation of the verdict
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 */

import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterAll, beforeAll, expect, it } from "vitest";

import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { expectNoFindings } from "./helpers/repoProgram.ts";
import {
  type GitSubcommandScan,
  NO_SUBCOMMAND,
  PUSH_SUBCOMMAND,
  formatGitInvocationSite,
  renderArgv,
  scanGitSubcommands,
} from "./helpers/gitSubcommands.ts";

// --- the detector, over a tree whose git invocations are known by construction

/**
 * One module per spelling, so a module name is the case it stands for and no
 * expectation below is a line number waiting to move.
 *
 * The door case is the one-deep door with a global-option prefix of its own,
 * the shape `harness/gitRange.ts` has; the chained case is the two-deep door
 * whose argv a retry loop re-spells between attempts, the shape `src/git.ts`
 * has; the direct case names git at the call site, the shape `harness/ci.ts`
 * has; the shell-form case spells the whole command line in the command
 * argument. Each carries one pushing invocation and one that names another
 * subcommand, so no spelling's verdict is inherited from another's.
 *
 * The given case is the exclusion: a command the module was handed, and one
 * it reached through a module constant naming a different binary. Neither is
 * an invocation this repo spells, and the module is read all the same.
 */
const CASES: Record<string, string> = {
  "src/door.ts": [
    `import { execFileSync } from "node:child_process";`,
    `function git(cwd: string, args: readonly string[]): string {`,
    `  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {`,
    `    cwd,`,
    `    encoding: "utf8",`,
    `    maxBuffer: 1 << 20,`,
    `  });`,
    `}`,
    `export const tip = (cwd: string) => git(cwd, ["rev-parse", "HEAD"]);`,
    `export const publish = (cwd: string) =>`,
    `  git(cwd, ["${PUSH_SUBCOMMAND}", "origin", "HEAD"]);`,
    ``,
  ].join("\n"),

  "src/chained.ts": [
    `import { execFile } from "node:child_process";`,
    `import { promisify } from "node:util";`,
    `const exec = promisify(execFile);`,
    `function spawnGit(cwd: string, args: string[]) {`,
    `  return exec("git", args, { cwd, maxBuffer: 1 << 20 });`,
    `}`,
    `function run(cwd: string, args: string[]) {`,
    `  return spawnGit(cwd, args);`,
    `}`,
    `export const version = (cwd: string) => run(cwd, ["--version"]);`,
    `export async function pick(cwd: string): Promise<void> {`,
    `  let args = ["cherry-pick", "a..b"];`,
    `  for (;;) {`,
    `    await run(cwd, args);`,
    `    args = ["cherry-pick", "--skip"];`,
    `  }`,
    `}`,
    ``,
  ].join("\n"),

  "src/direct.ts": [
    `import { execFileSync } from "node:child_process";`,
    `export const branch = (cwd: string) =>`,
    `  execFileSync("git", ["symbolic-ref", "--quiet", "HEAD"], { cwd });`,
    `export const send = (cwd: string) =>`,
    `  execFileSync("git", ["${PUSH_SUBCOMMAND}", "--force-with-lease"], {`,
    `    cwd,`,
    `  });`,
    ``,
  ].join("\n"),

  "src/shellForm.ts": [
    `import { execSync } from "node:child_process";`,
    `export const send = (cwd: string) =>`,
    `  execSync("git ${PUSH_SUBCOMMAND} --tags", { cwd });`,
    `export const read = (cwd: string) =>`,
    `  execSync("git status --porcelain", { cwd });`,
    ``,
  ].join("\n"),

  "src/given.ts": [
    `import { execFileSync } from "node:child_process";`,
    `const FORGE = "gh";`,
    `export const forge = (cwd: string) =>`,
    `  execFileSync(FORGE, ["pr", "list"], { cwd, maxBuffer: 1 << 20 });`,
    `export const declared = (bin: string, args: string[], cwd: string) =>`,
    `  execFileSync(bin, args, { cwd, maxBuffer: 1 << 20 });`,
    ``,
  ].join("\n"),
};

/** The tree the fixture's cases are swept as. */
const FIXTURE_DOMAIN = { trees: ["src"] } as const;

/**
 * Every invocation the fixture spells, as {@link formatGitInvocationSite}
 * cites it.
 *
 * Rendered rather than named by module, because the repo verdict below reads
 * its findings through that same formatter and finds none: a formatter only
 * ever run over an empty list has produced no site name at all
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */
const FIXTURE_SITES: readonly string[] = [
  `${NO_SUBCOMMAND} at src/chained.ts:10 via run`,
  "cherry-pick at src/chained.ts:14 via run",
  "cherry-pick at src/chained.ts:14 via run",
  `${PUSH_SUBCOMMAND} at src/direct.ts:5 via execFileSync`,
  `${PUSH_SUBCOMMAND} at src/door.ts:11 via git`,
  `${PUSH_SUBCOMMAND} at src/shellForm.ts:3 via execSync`,
  "rev-parse at src/door.ts:9 via git",
  "status at src/shellForm.ts:5 via execSync",
  "symbolic-ref at src/direct.ts:3 via execFileSync",
];

/** The pushing invocations among them — one per spelling that can carry one. */
const FIXTURE_PUSHES: readonly string[] = FIXTURE_SITES.filter((line) =>
  line.startsWith(PUSH_SUBCOMMAND),
);

/** A tree of cases on disk, for a scan to read. */
const writeTree = async (cases: Record<string, string>): Promise<string> => {
  const root = await mkTempDir("flume-git-subcommands-");
  for (const [module, source] of Object.entries(cases)) {
    const segments = module.split("/");
    await mkdir(join(root, ...segments.slice(0, -1)), { recursive: true });
    await writeFile(join(root, ...segments), source, "utf8");
  }
  return root;
};

/** A one-case tree the scan is expected to refuse rather than read. */
const refuses = async (
  module: string,
  lines: readonly string[],
  named: RegExp,
): Promise<void> => {
  const root = await writeTree({ [module]: `${lines.join("\n")}\n` });
  try {
    expect(() => scanGitSubcommands(root, FIXTURE_DOMAIN)).toThrow(named);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

let fixtureRoot = "";
let fixture: GitSubcommandScan;

beforeAll(async () => {
  fixtureRoot = await writeTree(CASES);
  fixture = scanGitSubcommands(fixtureRoot, FIXTURE_DOMAIN);
});

afterAll(async () => {
  if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true });
});

it("the git-subcommand scanner reports a pushing invocation in a fixture tree that spells one", () => {
  expect(fixture.scanned.length).toBeGreaterThan(0);
  expect(FIXTURE_PUSHES.length).toBe(3);
  expect(fixture.findings.map(formatGitInvocationSite).sort()).toEqual([
    ...FIXTURE_PUSHES,
  ]);
});

/**
 * The same fixture read whole: every spelling resolved, and the three
 * verdicts a single scan has to keep apart — a subcommand, no subcommand at
 * all, and a command this repo never spelled. Without this the finding list
 * above is green over a scan that reads `push` and nothing else.
 */
it("the scan resolves a door, a direct capture and a shell form to one verdict", () => {
  expect(fixture.scanned.map(formatGitInvocationSite).sort()).toEqual([
    ...FIXTURE_SITES,
  ]);

  // A command the module was handed, and one naming another binary: the
  // module is read and still holds two capturing calls, so its absence from
  // the sites above is an exclusion rather than a domain that missed it.
  const GIVEN = "src/given.ts";
  expect(fixture.modules).toContain(GIVEN);
  expect(CASES[GIVEN]?.match(/execFileSync\(/g)).toHaveLength(2);
  expect(fixture.scanned.map((site) => site.module)).not.toContain(GIVEN);
});

/**
 * The door's own prefix, carried to its call sites and walked off again: a
 * `-c` takes the word after it, so a scan that read the first word of the
 * argv as the subcommand would call every invocation through this door
 * `core.quotePath=false`. That is the shape `harness/gitRange.ts` ships.
 */
it("a door's global-option prefix rides its call sites and names no subcommand", () => {
  const through = fixture.scanned.filter(
    (site) => site.module === "src/door.ts",
  );
  expect(through.length).toBeGreaterThan(0);
  for (const site of through)
    expect(renderArgv(site)).toMatch(/^-c core\.quotePath=false /);
  expect(through.map((site) => site.subcommand).sort()).toEqual([
    PUSH_SUBCOMMAND,
    "rev-parse",
  ]);
});

it("the scan refuses an argv expression it cannot resolve", async () => {
  await refuses(
    "src/opaque.ts",
    [
      `import { execFileSync } from "node:child_process";`,
      `declare function argvFor(verb: string): string[];`,
      `export const go = (cwd: string, verb: string) =>`,
      `  execFileSync("git", argvFor(verb), { cwd, maxBuffer: 1 << 20 });`,
    ],
    /cannot read the argv/,
  );
});

it("the scan refuses an argv whose leading word is computed", async () => {
  await refuses(
    "src/computed.ts",
    [
      `import { execFileSync } from "node:child_process";`,
      `export const go = (cwd: string, verb: string) =>`,
      `  execFileSync("git", [verb, "HEAD"], { cwd, maxBuffer: 1 << 20 });`,
    ],
    /argv word 1 .* is computed/,
  );
});

it("the scan refuses a git global option it cannot classify", async () => {
  await refuses(
    "src/unknownGlobal.ts",
    [
      `import { execFileSync } from "node:child_process";`,
      `export const go = (cwd: string) =>`,
      `  execFileSync("git", ["--pending", "log"], {`,
      `    cwd,`,
      `    maxBuffer: 1 << 20,`,
      `  });`,
    ],
    /not a git global option this scan knows/,
  );
});

it("the scan refuses a git door whose callers reach past the module", async () => {
  await refuses(
    "src/exportedDoor.ts",
    [
      `import { execFileSync } from "node:child_process";`,
      `export function git(cwd: string, args: readonly string[]): string {`,
      `  return execFileSync("git", args, {`,
      `    cwd,`,
      `    encoding: "utf8",`,
      `    maxBuffer: 1 << 20,`,
      `  });`,
      `}`,
      `export const tip = (cwd: string) => git(cwd, ["rev-parse", "HEAD"]);`,
    ],
    /exported git door/,
  );
});

it("the scan refuses a git door its module calls nowhere", async () => {
  await refuses(
    "src/uncalledDoor.ts",
    [
      `import { execFileSync } from "node:child_process";`,
      `function git(cwd: string, args: readonly string[]): string {`,
      `  return execFileSync("git", args, {`,
      `    cwd,`,
      `    encoding: "utf8",`,
      `    maxBuffer: 1 << 20,`,
      `  });`,
      `}`,
      `export const unused: typeof git | null = null;`,
    ],
    /calls it nowhere/,
  );
});

// --- this repo's own git invocations ---

const repo = scanGitSubcommands();

/** The modules the engine and the harness reach git from. */
const GIT_MODULES: readonly string[] = [
  "harness/ci.ts",
  "harness/gitRange.ts",
  "src/git.ts",
];

/** One subcommand each of those modules spells, through its own spelling. */
const SPELLED: Record<string, string> = {
  "harness/ci.ts": "merge-base",
  "harness/gitRange.ts": "log",
  "src/git.ts": "worktree",
};

it("no git invocation the engine or the harness ships names git's push subcommand", () => {
  expect(repo.scanned.length).toBeGreaterThan(0);
  expectNoFindings(repo.findings.map(formatGitInvocationSite));
});

/**
 * The domain the verdict above read, named rather than left to the absence:
 * an absence is how a scan that walked no module reports, and a scan that
 * stopped resolving one of the three doors reports it the same way. The
 * module list is the fact worth seeing move — a fourth module reaching git is
 * a door nobody declared — while a new verb at an existing door leaves it
 * alone, which is what `src/git.ts`'s own header asks for.
 */
it("the git-subcommand scan reads every module the engine and the harness reach git from", () => {
  expect(repo.modules.length).toBeGreaterThan(0);
  expect([...new Set(repo.scanned.map((site) => site.module))].sort()).toEqual([
    ...GIT_MODULES,
  ]);
  for (const [module, subcommand] of Object.entries(SPELLED))
    expect(
      repo.scanned
        .filter((site) => site.module === module)
        .map((site) => site.subcommand),
    ).toContain(subcommand);

  // The domain is wider than the doors: a module holding no git invocation is
  // read, so a `git` written into one is judged where it is written rather
  // than never reached.
  expect(repo.modules).toContain("src/spawnShim.ts");
  expect(repo.modules).toContain("harness/exec.ts");
});

/**
 * The dialect prefix on the live tree, which is what makes the global-option
 * walk load-bearing rather than fixture-only: every invocation through
 * `harness/gitRange.ts`'s door carries `-c core.quotePath=false` in front of
 * its subcommand, so a scan reading the first argv word would resolve none of
 * them.
 */
it("every invocation through the harness's git door carries its dialect prefix", () => {
  const through = repo.scanned.filter(
    (site) => site.module === "harness/gitRange.ts",
  );
  expect(through.length).toBeGreaterThan(0);
  for (const site of through) {
    expect(renderArgv(site)).toMatch(/^-c core\.quotePath=false /);
    expect(site.subcommand).not.toBe("core.quotePath=false");
  }
});
