/**
 * `flume-harness check` (`spec/harness.md`, *Adoption and upgrade*): the
 * declaration a consumer wrote, read against the tracked paths its own tip
 * holds, reporting every declared glob list that drew nothing.
 *
 * **Driven as the bin, not as the function.** The verb's whole subject is
 * what an operator sees and the status they get back, and the argv half runs
 * its `main` at import (`harness/cli.ts`), so no suite can reach the verb
 * through it. Each case below reads a real `check` run's stdout and exit
 * code — one spawn per fixture rather than one per case, because what the
 * dead-glob cases differ in is which list of one report they read
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*).
 *
 * **Every assertion stands in a case's own body, including the vacuity pin.**
 * The shared runs are memoized by {@link runOf} and awaited where they are
 * read rather than planted in a `beforeAll`: a hook that throws is reported
 * against the suite and not against any case, which leaves a tree where the
 * verb is absent saying nothing under the name of the behavior it lacks
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, expect, it, vi } from "vitest";

import { HARNESS_HELP } from "../harness/cliHelp.ts";
import { INBOX_PHASE } from "../harness/declaration.ts";

import { mkFixtureRoot } from "./helpers/fixtureRoot.ts";
import { hermeticEnv } from "./helpers/gitEnv.ts";
import { commitInto } from "./helpers/scratchRepo.ts";
import {
  SPAWN_BUDGET_MS,
  TSX_CLI,
  requireEntryPoint,
  runNodeStreams,
} from "./helpers/subprocess.ts";

// Every case here starts a process, so the lane's shared budget is declared
// at file scope rather than inheriting the runner's default
// (`SPAWN_BUDGET_MS`, `tests/helpers/subprocess.ts`).
vi.setConfig({ testTimeout: SPAWN_BUDGET_MS, hookTimeout: SPAWN_BUDGET_MS });

/**
 * The harness bin's own entry module, guarded by the helper's refusal rather
 * than spelled bare: a path that is not there starts node, exits non-zero,
 * and reads exactly like a verb that refused (`requireEntryPoint`,
 * `tests/helpers/subprocess.ts`).
 */
const HARNESS_CLI = requireEntryPoint(
  fileURLToPath(new URL("../harness/cli.ts", import.meta.url)),
  "restore harness/cli.ts — this checkout is missing the harness bin's entry",
);

/** Where a consumer's declaration sits, as adoption writes it. */
const STATE_ROOT = ".flume";

/**
 * A declaration module a consumer could have written: the case's own fields
 * as JSON, plus a runner of the module's own.
 *
 * `JSON.stringify` cannot carry a function, which is the split wanted here —
 * the globs every case is about ride in as data, and the one field with
 * behavior is spelled as source.
 */
const declarationModule = (declaration: Record<string, unknown>): string =>
  [
    "// A declaration a consumer could have written.",
    `const declaration = ${JSON.stringify(declaration, null, 2)};`,
    "",
    "export default {",
    "  ...declaration,",
    "  runner: () => ({",
    "    lanes: [],",
    "    run: () => {",
    '      throw new Error("no case here runs a test");',
    "    },",
    "    runAtBase: () => {",
    '      throw new Error("no case here runs a test");',
    "    },",
    "  }),",
    "};",
    "",
  ].join("\n");

/** Every slice enabled, so the sweep's own two lists are declared at all. */
const ENABLED = ["plan-inbox", "plan-derive", "plan-sweep"];

/**
 * The plan slice both fixtures give a fence of its own: the record-draining
 * slice, over the channel directory it drains, which is what a consumer
 * declares a slice fence for.
 *
 * Declared at all because the verb renders one row per slice carrying a fence
 * (`declaredGlobLists`, `harness/check.ts`), so a fixture declaring none hands
 * that leg an input it cannot render from — the roster below would claim every
 * list a declaration carries while comparing a set the per-slice row is
 * outside of, and deleting the leg would keep the suite green
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). One of the three slices rather than all of them, so the same
 * roster states that a slice declaring no fence of its own draws no row.
 */
const FENCED_SLICE = INBOX_PHASE;

/**
 * A declaration whose every list carries one glob the tree holds a tracked
 * path for and one it does not — so a single report answers for the locus,
 * build's fence, {@link FENCED_SLICE}'s own, build's entry channel, the
 * supervisor's partition-ignore list and both of the sweep's lists at once.
 */
const DEAD = {
  specLocus: ["spec/**", "contract/**"],
  fence: {
    build: ["src/**", "packages/**"],
    [FENCED_SLICE]: ["notes/**", "inbox/**"],
  },
  channelPaths: ["notes/*.md", "channel/**"],
  supervisor: { partitionIgnore: ["pnpm-lock.yaml", "package-lock.json"] },
  slices: {
    enabled: ENABLED,
    sweep: {
      domain: ["src/**", "legacy/**"],
      posturePages: ["rules/live.md", "rules/retired.md"],
    },
  },
};

/**
 * The same declaration with every dead glob removed — and with the optional
 * `channelPaths` and `supervisor` left off entirely, so this fixture is also
 * what a report over a declaration that declined an optional list looks
 * like.
 */
const LIVE = {
  specLocus: ["spec/**"],
  fence: { build: ["src/**"], [FENCED_SLICE]: ["notes/**"] },
  slices: {
    enabled: ENABLED,
    sweep: { domain: ["src/**"], posturePages: ["rules/live.md"] },
  },
};

/**
 * The tracked paths both fixtures commit — what the live globs name, the
 * channel's own page and the lockfile included: both fixtures fence
 * {@link FENCED_SLICE} over the directory it drains, {@link DEAD} declares
 * the channel list itself over the page in it, and the lockfile is the shared
 * path a consumer keeps a fanout wave from colliding on.
 */
const TRACKED = {
  "spec/loop.md": "# Loop\n",
  "src/engine.ts": "export const engine = 1;\n",
  "rules/live.md": "# Live\n",
  "notes/TAG.md": "# A note\n",
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
};

/**
 * Every field a report over {@link DEAD} names — the roster a case pins
 * before reading any one list off it.
 */
const DEAD_FIELDS = [
  "channelPaths",
  "fence.build",
  `fence.${FENCED_SLICE}`,
  "slices.sweep.domain",
  "slices.sweep.posturePages",
  "specLocus",
  "supervisor.partitionIgnore",
];

/**
 * The optional lists {@link LIVE} declines, each no list at all rather than
 * an empty one.
 */
const DECLINED = ["channelPaths", "supervisor.partitionIgnore"];

/**
 * Every field a report over {@link LIVE} names: the same roster less the
 * optional lists that fixture declines.
 */
const LIVE_FIELDS = DEAD_FIELDS.filter((field) => !DECLINED.includes(field));

/** One real `flume-harness check` run, as the operator sees it. */
interface CheckRun {
  readonly out: string;
  readonly code: number;
}

/**
 * Every fixture repository this file planted, and the one `check` run over
 * each — both read by {@link runOf}, which spawns a fixture's run once and
 * shares it with every case that asks.
 */
const runs = new Map<string, Promise<CheckRun>>();
const roots: string[] = [];

/**
 * Commit a repository carrying `declaration` beside {@link TRACKED} and run
 * the real verb in it.
 *
 * The manifest beside the declaration is what adoption writes
 * (`harness/init.ts`): it decides which module system the file loads in, and
 * the shape the package supports is the ESM one.
 */
async function checkOver(
  prefix: string,
  declaration: Record<string, unknown>,
): Promise<CheckRun> {
  const dir = await mkFixtureRoot(prefix);
  roots.push(dir);
  await mkdir(join(dir, STATE_ROOT), { recursive: true });
  await commitInto(dir, {
    ...TRACKED,
    [`${STATE_ROOT}/package.json`]: '{ "type": "module" }\n',
    [`${STATE_ROOT}/declaration.ts`]: declarationModule(declaration),
  });
  const { stdout, stderr, code } = await runNodeStreams(
    dir,
    [TSX_CLI, HARNESS_CLI, "check"],
    hermeticEnv(),
  );
  return { out: stdout + stderr, code };
}

/**
 * The one `check` run over `declaration`, spawned on first read and shared
 * from then on — the fixture cost of a hook without the hook's reporting.
 *
 * The promise is memoized, not the settled run, so a case reading it second
 * waits on the first case's spawn rather than starting another.
 */
function runOf(
  prefix: string,
  declaration: Record<string, unknown>,
): Promise<CheckRun> {
  const pending = runs.get(prefix) ?? checkOver(prefix, declaration);
  runs.set(prefix, pending);
  return pending;
}

afterAll(async () => {
  for (const dir of roots) await rm(dir, { recursive: true, force: true });
});

/** Every field the report named, in page order. */
const fieldsIn = (out: string): string[] =>
  out.split("\n").flatMap((line) => /^ {2}(\S+) — /.exec(line)?.[1] ?? []);

/**
 * Pin a run to the roster of lists its fixture's declaration carries.
 *
 * The count the failure states is read off the roster rather than written out,
 * so a list the declaration grows cannot leave the message claiming a smaller
 * one (`.claude/rules/engineering.md`, *Derived state is computed, never
 * restated beside its source*).
 */
function expectRoster(run: CheckRun, roster: readonly string[]): void {
  const named = fieldsIn(run.out);
  expect(
    [...named].sort(),
    `\`check\` named ${named.length} declared list(s) over a declaration ` +
      `carrying ${roster.length}:\n${run.out}`,
  ).toEqual([...roster].sort());
}

/**
 * The run over {@link DEAD}, pinned to be a completed report of every list
 * that declaration carries before any case reads one list off it.
 *
 * The pin is here rather than in each case because it is the same pin for
 * all of them, and it is a function rather than a hook so that it fails
 * under the name of whichever case asked (`.claude/rules/engineering.md`,
 * *A green verdict is proven non-vacuous*): a run that never reached the
 * verb — a declaration the schema refused, a bin with no such verb, a tsx
 * that would not start — names no field at all, and {@link deadGlobsUnder}
 * would then be reading an empty page.
 */
async function deadReport(): Promise<CheckRun> {
  const run = await runOf("flume-harness-check-dead-", DEAD);
  expectRoster(run, DEAD_FIELDS);
  return run;
}

/**
 * The globs the report names under one field — the lines indented beneath
 * that field's own line, up to the next field.
 *
 * Read off the real page rather than asserted as a substring: a `toContain`
 * over a glob would pass on the glob being named anywhere at all, including
 * under a sibling field, which is the one thing a report keyed by field has
 * to get right.
 */
function deadGlobsUnder(out: string, field: string): string[] {
  const lines = out.split("\n");
  const at = lines.findIndex((line) => line.startsWith(`  ${field} — `));
  expect(at, `the report names no \`${field}\` list:\n${out}`).toBeGreaterThan(
    -1,
  );
  const globs: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith("      ")) break;
    globs.push(line.trim());
  }
  return globs;
}

it("`flume-harness check` names a spec-locus glob matching no tracked path", async () => {
  const dead = await deadReport();
  expect(deadGlobsUnder(dead.out, "specLocus")).toEqual(["contract/**"]);
  // Reported, never refused: the verb's whole position is that a dead glob is
  // a fact about the tree, so a run that found one in every declared list
  // still exits 0.
  expect(dead.code).toBe(0);
});

it("`flume-harness check` names a sweep domain glob and a posture-page glob matching no tracked path", async () => {
  const dead = await deadReport();
  expect(deadGlobsUnder(dead.out, "slices.sweep.domain")).toEqual([
    "legacy/**",
  ]);
  expect(deadGlobsUnder(dead.out, "slices.sweep.posturePages")).toEqual([
    "rules/retired.md",
  ]);
});

it("`flume-harness check` names a fence glob matching no tracked path", async () => {
  const dead = await deadReport();
  expect(deadGlobsUnder(dead.out, "fence.build")).toEqual(["packages/**"]);
});

it("`flume-harness check` names a plan-slice fence glob matching no tracked path", async () => {
  const dead = await deadReport();
  expect(deadGlobsUnder(dead.out, `fence.${FENCED_SLICE}`)).toEqual([
    "inbox/**",
  ]);
});

it("`flume-harness check` names a channel-paths glob matching no tracked path", async () => {
  const dead = await deadReport();
  expect(deadGlobsUnder(dead.out, "channelPaths")).toEqual(["channel/**"]);
  // Counted into the page's own totals and not only named under its row,
  // which the fixture can state because it carries exactly one dead glob per
  // declared list: a row the closing sum skipped would report a tree with
  // fewer dead globs than the page above it just listed.
  expect(dead.out).toContain(
    `${DEAD_FIELDS.length} declared glob(s) across ${DEAD_FIELDS.length} list(s)`,
  );
});

it("`flume-harness check` names a partition-ignore glob matching no tracked path", async () => {
  const dead = await deadReport();
  expect(
    deadGlobsUnder(dead.out, "supervisor.partitionIgnore"),
  ).toEqual(["package-lock.json"]);
  // Reported under the field a consumer typed, which for this one list is
  // the engine's own policy forwarded whole: a row keyed `partitionIgnore`
  // would name no line of the declaration an operator opens.
  expect(fieldsIn(dead.out)).toContain("supervisor.partitionIgnore");
});

it("`flume-harness check` reports no partition-ignore row over a declaration that omits the list", async () => {
  // The absence read against a verb that reports the list when it is
  // declared, for the reason the channel-paths case below states: on a page
  // carrying no such row for anybody the claim is vacuous
  // (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  const dead = await deadReport();
  expect(fieldsIn(dead.out)).toContain("supervisor.partitionIgnore");
  const live = await runOf("flume-harness-check-live-", LIVE);
  // The whole roster rather than the one absence, again for that case's
  // reason: a page naming no list at all would satisfy the narrower claim.
  expectRoster(live, LIVE_FIELDS);
  expect(fieldsIn(live.out)).not.toContain("supervisor.partitionIgnore");
});

it("`flume-harness check` reports no channel-paths row over a declaration that omits the list", async () => {
  // The absence is read against a verb that reports the list when it is
  // declared: on a page carrying no such row for anybody the claim is
  // vacuous, and what makes an omitted list a decision rather than a list the
  // verb never reads is the declaring report beside it
  // (`.claude/rules/engineering.md`, *A green verdict is proven
  // non-vacuous*).
  const dead = await deadReport();
  expect(fieldsIn(dead.out)).toContain("channelPaths");
  const live = await runOf("flume-harness-check-live-", LIVE);
  // The whole roster rather than the one absence: a page that named no list
  // at all — a declaration the schema refused, a verb that never ran — would
  // satisfy "no channelPaths row" by reporting nothing.
  expectRoster(live, LIVE_FIELDS);
  expect(fieldsIn(live.out)).not.toContain("channelPaths");
});

it("`flume-harness check` exits 0 over a declaration whose every glob drew something", async () => {
  const live = await runOf("flume-harness-check-live-", LIVE);
  // Every list that declaration carries, each one read: a page naming fewer
  // would pass the no-dead-globs assertion by having checked less.
  expectRoster(live, LIVE_FIELDS);
  for (const field of fieldsIn(live.out)) {
    expect(deadGlobsUnder(live.out, field)).toEqual([]);
  }
  expect(live.out).toContain("Every declared glob matched a tracked path");
  expect(live.code).toBe(0);
});

it("the harness help page lists `check` beside `init`", () => {
  const commands = HARNESS_HELP.split("\n")
    .flatMap((line) => /^ {2}(\S+) {2,}\S/.exec(line)?.[1] ?? [])
    .filter((row) => !row.startsWith("-"));
  expect(commands).toEqual(["init", "check"]);
});
