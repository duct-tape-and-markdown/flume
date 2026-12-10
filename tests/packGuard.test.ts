/**
 * The publish-acceptance file-set guard's own arms: what
 * `scripts/check-pack.mjs` says about a `files` list and a tarball that
 * disagree.
 *
 * The judge used to live as a heredoc inside the workflow step that ran it,
 * which is why these cases are the point of the lift: nothing could reach it,
 * and three of its four arms select over the `!` entries a manifest declares
 * — a set this package's own manifest has emptied, so they judged nothing
 * while the step still reported a green file-set guard
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 * Each arm below is driven over an allowlist written to be caught, and the
 * empty-negation case the live manifest no longer supplies is spelled
 * explicitly rather than inherited.
 *
 * Hand-authored allowlists, by the same section's scope rule: these are
 * refusal cases, and no real `npm pack` produces the drift they are about.
 * The disk the negation arms are judged against is real — a negation's
 * verdict is a fact about files, and a walk that found nothing would report
 * every negation vacuous for the wrong reason.
 *
 * The attribution cases are the other half: what npm packs over a `files`
 * list rather than from it, so a correct manifest is not reported as drift.
 * Each states which npm produced the behavior it drives, because that is the
 * one claim here no fixture can hold — the version cite lives beside the set
 * itself in `scripts/check-pack.mjs`, and these cases pin that the guard
 * reads it (`.claude/rules/collaboration.md`, *External facts are cited or
 * probed, never remembered*).
 *
 * What no case here drives is a verdict on whether an install *resolves*
 * through a path the manifest publishes: that is proven by installing the
 * tarball and using it (`spec/cli.md`, *Distribution*), so the cases below
 * read `main` and `bin` for attribution alone and hold the guard silent
 * about an `exports` target and a `types` path.
 *
 * That the committed workflow step is a single invocation of this module, and
 * not a heredoc again, is `tests/bin.test.ts`'s — the structural readers over
 * the committed yaml live there.
 */

import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterAll, beforeAll, expect, it } from "vitest";

import {
  judgePack,
  listUnderRoot,
  manifestPackRules,
  manifestRules,
  packReport,
  packRules,
  packedPaths,
  reaches,
} from "../scripts/check-pack.mjs";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { REPO_ROOT } from "./helpers/repoProgram.ts";

/**
 * The tree the negation arms are judged against: a built directory carrying
 * two emitted files and no source map, a page outside it, the root names npm
 * packs whatever the list says, and the files a manifest can name through
 * `main` and `bin`.
 *
 * Three of them are the trees a candidate walk has to get right. The root
 * `node_modules` holds the one source map anywhere under this root, and the
 * `.git` a directory of its own: npm packs out of neither, so a negation
 * whose only match is in there subtracts nothing. The `node_modules` nested
 * inside the built directory is the opposite case — npm packs it (probed,
 * npm 10.9.9 / node v22.23.5), so the walk descends it.
 */
const FIXTURE_FILES = [
  "dist/index.js",
  "dist/debug.js",
  "dist/node_modules/nested.js",
  "docs/guide.md",
  "README.md",
  "readme.foo",
  "LICENCE.txt",
  "COPYING",
  "lib/main.js",
  "lib/cli.js",
  "node_modules/dep/x.js.map",
  ".git/config",
];

/** One rule, as the semantics' home states it. */
type PackRule = ReturnType<typeof packRules>[number];

let fixture: string;

beforeAll(async () => {
  fixture = await mkTempDir("flume-pack-guard-");
  for (const rel of FIXTURE_FILES) {
    const path = join(fixture, rel);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, "");
  }
});

afterAll(async () => {
  if (fixture) await rm(fixture, { recursive: true, force: true });
});

/** One run of the guard over a rule list and a tarball's paths. */
const judgeRules = (rules: PackRule[], packed: string[]) => {
  const drift = judgePack({
    rules,
    packed,
    listUnder: listUnderRoot(fixture),
  });
  return { rules, drift, report: packReport({ rules, packed, drift }) };
};

/** One run over a `files` list alone: an allowlist, a tarball, the fixture disk. */
const judge = (files: string[], packed: string[]) =>
  judgeRules(packRules(files, "fixture package.json"), packed);

/**
 * One run over a whole manifest — the list, plus the `main` and `bin` paths
 * npm packs on top of it.
 */
const judgeManifest = (manifest: Record<string, unknown>, packed: string[]) =>
  judgeRules(manifestPackRules(manifest, "fixture package.json"), packed);

it("the pack file-set guard refuses a negation that matches nothing on disk", () => {
  const packed = ["package.json", "dist/index.js", "dist/debug.js"];
  const { rules, drift, report } = judge(["dist", "!dist/**/*.map"], packed);

  // Non-vacuity, three sets deep: the allowlist declares a negation for this
  // arm to judge, the tarball carries paths, and the walk the arm reads found
  // candidates — a negation reported vacuous over an empty walk would be this
  // case passing for the reason it exists to rule out.
  expect(rules.filter((rule) => rule.negated)).toHaveLength(1);
  expect(packed.length).toBeGreaterThan(0);
  expect(listUnderRoot(fixture)("dist").length).toBeGreaterThan(0);

  expect(drift.vacuous).toEqual(["dist/**/*.map"]);
  expect(report.ok).toBe(false);
  expect(report.lines.join("\n")).toContain("vacuous negation");
});

it("the pack file-set guard reports a negation matching only a path no positive files entry packs as vacuous", () => {
  const packed = ["package.json", "dist/index.js", "dist/debug.js"];
  const { rules, drift, report } = judge(["dist", "!**/*.map"], packed);

  // Non-vacuity, and the shape that makes this case the one it is: the
  // allowlist declares a negation for the arm to judge, the tarball carries
  // paths, the positive entry contributes candidates — and the negation's
  // glob *does* reach a path on disk, the dependency's source map. The
  // verdict below is vacuous anyway, because no positive entry packs that
  // path, which is the whole claim.
  expect(rules.filter((rule) => rule.negated)).toHaveLength(1);
  expect(packed.length).toBeGreaterThan(0);
  expect(listUnderRoot(fixture)("dist").length).toBeGreaterThan(0);
  expect(existsSync(join(fixture, "node_modules", "dep", "x.js.map"))).toBe(
    true,
  );
  expect(
    reaches(
      { glob: "**/*.map", negated: true, stated: true },
      "node_modules/dep/x.js.map",
    ),
  ).toBe(true);

  expect(drift.vacuous).toEqual(["**/*.map"]);
  expect(report.ok).toBe(false);
  expect(report.lines.join("\n")).toContain("vacuous negation");

  // The candidate walk is the other half: a rootward entry's prefix is the
  // root itself, and the trees npm packs nothing out of are not descended
  // from it — while a `node_modules` nested inside a directory the list names
  // is, because npm packs that one.
  const walked = listUnderRoot(fixture)("");
  expect(
    walked.filter(
      (path) => path.startsWith("node_modules/") || path.startsWith(".git/"),
    ),
  ).toEqual([]);
  expect(walked).toContain("dist/node_modules/nested.js");

  // A root name npm packs whatever the list says is the same vacuity: the
  // probe `alwaysPacked` cites shows a `!` entry subtracting none of them, so
  // the negation claims a subtraction npm never performs.
  expect(judge(["dist", "!README.md"], packed).drift.vacuous).toEqual([
    "README.md",
  ]);
});

it("the pack file-set guard refuses a negation npm did not honor", () => {
  const packed = ["package.json", "dist/index.js", "dist/debug.js"];
  const { rules, drift, report } = judge(["dist", "!dist/debug.js"], packed);

  // Non-vacuity: the negation is there to judge, and it is *not* the vacuous
  // arm firing — the file it names is on disk, so this case is about npm
  // packing a path the allowlist subtracts.
  expect(rules.filter((rule) => rule.negated)).toHaveLength(1);
  expect(drift.vacuous).toEqual([]);

  expect(drift.leaked).toEqual(["dist/debug.js"]);
  expect(report.ok).toBe(false);
  expect(report.lines.join("\n")).toContain("negation not honored");
});

it("the pack file-set guard refuses a packed path no positive files entry attributes", () => {
  const packed = ["package.json", "dist/index.js", "docs/guide.md"];
  const { rules, drift, report } = judge(["dist"], packed);

  // Non-vacuity: the allowlist states an entry and the tarball carries paths,
  // so the arm is selecting over both sides of a real comparison.
  expect(rules.filter((rule) => !rule.negated)).toHaveLength(1);
  expect(packed.length).toBeGreaterThan(0);

  // The page is over-inclusion; the built directory it sits beside is not,
  // and `package.json` is packed whatever the list says.
  expect(drift.stray).toEqual(["docs/guide.md"]);
  expect(drift.empty).toEqual([]);
  expect(report.ok).toBe(false);
  expect(report.lines.join("\n")).toContain("over-inclusion");
});

it("the pack file-set guard refuses a files entry that packs nothing", () => {
  const packed = ["package.json", "dist/index.js"];
  const { rules, drift, report } = judge(["dist", "docs"], packed);

  // Non-vacuity: two entries to judge, and a tarball that answers one of
  // them — an empty tarball would report both and prove nothing.
  expect(rules.filter((rule) => !rule.negated)).toHaveLength(2);
  expect(drift.stray).toEqual([]);

  expect(drift.empty).toEqual(["docs"]);
  expect(report.ok).toBe(false);
  expect(report.lines.join("\n")).toContain("under-inclusion");
});

it("the pack file-set guard states its negation count over an allowlist that declares no negation", () => {
  const packed = [
    "package.json",
    "dist/index.js",
    "dist/debug.js",
    "docs/guide.md",
    "README.md",
  ];
  const { rules, drift, report } = judge(["dist", "docs", "README.md"], packed);

  // The empty case, spelled rather than inherited: the allowlist is read,
  // every arm agrees it is clean, and the negation arms select over nothing.
  expect(rules.length).toBeGreaterThan(0);
  expect(rules.filter((rule) => rule.negated)).toEqual([]);
  expect(drift).toEqual({ stray: [], leaked: [], empty: [], vacuous: [] });

  expect(report.ok).toBe(true);
  expect(report.lines.join("\n")).toContain(
    `${packed.length} files packed`,
  );
  expect(report.lines.join("\n")).toContain(
    "0 negation(s) verified non-vacuous",
  );

  // And the live manifest is such an allowlist, which is why the fixtures
  // above are the only thing judging the negation arms at all: the green the
  // publish-acceptance step prints on this tree is the zero one.
  const live = manifestRules(REPO_ROOT);
  expect(live.length).toBeGreaterThan(0);
  expect(live.filter((rule) => rule.negated).map((rule) => rule.glob)).toEqual(
    [],
  );
});

it("the pack file-set guard refuses a pack report that names no packed file", () => {
  // The reader's own vacuity floor: every arm above selects over the packed
  // set, so a report that named nothing would call all four of them clean.
  expect(() => packedPaths([{ files: [] }], "fixture pack.json")).toThrow(
    /names no packed file/,
  );
  expect(() => packedPaths([], "fixture pack.json")).toThrow(
    /names no packed file/,
  );

  // Populated, it answers the paths — posix-separated and sorted, the
  // alphabet the allowlist is written in.
  expect(
    packedPaths(
      [{ files: [{ path: "dist/index.js" }, { path: "package.json" }] }],
      "fixture pack.json",
    ),
  ).toEqual(["dist/index.js", "package.json"]);
});

it("the pack file-set guard refuses a manifest that states no files list", () => {
  // A manifest with no list packs its whole tree, which is a rule this judge
  // does not implement — refused rather than read as packing nothing.
  expect(() => packRules(undefined, "fixture package.json")).toThrow(
    /states no files list/,
  );
  expect(() => packRules([], "fixture package.json")).toThrow(
    /states no files list/,
  );

  // And a manifest naming entry points but no list is the same refusal: the
  // paths npm packs from `main` and `bin` are prepended to a list, never a
  // list of their own.
  expect(() =>
    manifestPackRules(
      { main: "./lib/main.js", bin: "./lib/cli.js" },
      "fixture package.json",
    ),
  ).toThrow(/states no files list/);
});

it("the pack file-set guard attributes the readme and the licence at any extension", () => {
  const packed = [
    "package.json",
    "dist/index.js",
    "README.md",
    "readme.foo",
    "LICENCE.txt",
    "LICENSE",
  ];
  const { rules, drift, report } = judge(["dist"], packed);

  // Non-vacuity: one entry to judge, and a tarball carrying four root names
  // no entry attributes — an empty one would call the arm clean over nothing.
  expect(rules.filter((rule) => !rule.negated)).toHaveLength(1);
  expect(
    packed.filter((path) => /^(?:readme|licen[cs]e)/i.test(path)),
  ).toHaveLength(4);

  expect(drift.stray).toEqual([]);
  expect(drift.empty).toEqual([]);
  expect(report.ok).toBe(true);
});

it("the pack file-set guard attributes a root copying file npm packs whatever the files list says", () => {
  const packed = ["package.json", "dist/index.js", "COPYING", "COPYING.md"];
  const { rules, drift, report } = judge(["dist"], packed);

  // Non-vacuity: the entry is there to judge, and the tarball carries the
  // copying names this arm is about — npm packs both over a `files` list
  // naming only `dist` (probed, npm 10.9.9 / node v22.23.5), so a reader
  // applying the list alone calls each of them over-inclusion.
  expect(rules.filter((rule) => !rule.negated)).toHaveLength(1);
  expect(packed.filter((path) => path.startsWith("COPYING"))).toHaveLength(2);

  expect(drift.stray).toEqual([]);
  expect(report.ok).toBe(true);
});

it("the pack file-set guard attributes the manifest's own main and bin files", () => {
  const entryPoints = { main: "./lib/main.js", bin: { c: "./lib/cli.js" } };
  const packed = [
    "package.json",
    "dist/index.js",
    "lib/main.js",
    "lib/cli.js",
  ];
  const { rules, drift, report } = judgeManifest(
    { ...entryPoints, files: ["dist"] },
    packed,
  );

  // Non-vacuity: the `main` and `bin` paths reached the rules as positives
  // the list did not state, and the tarball carries both of them — npm packs
  // the `main` file and every `bin` file on top of the list (probed, npm
  // 10.9.9 / node v22.23.5), so neither is over-inclusion.
  expect(
    rules.filter((rule) => !rule.stated).map((rule) => rule.glob),
  ).toEqual(["lib/main.js", "lib/cli.js"]);
  expect(packed.filter((path) => path.startsWith("lib/"))).toHaveLength(2);

  expect(drift.stray).toEqual([]);
  expect(report.ok).toBe(true);

  // A path npm packs from a field attributes, and the under-inclusion arm
  // stays the list's: the same manifest against a tarball carrying neither
  // leaves `empty` clean, because the list never asked for them.
  const unanswered = judgeManifest({ ...entryPoints, files: ["dist"] }, [
    "package.json",
    "dist/index.js",
  ]).drift;
  expect(unanswered.empty).toEqual([]);

  // And a `!` entry behind one subtracts it, which is what npm does with
  // `main` and does not do with the readme: in the same probe, a list
  // naming a built directory and then negating the file `main` names packs
  // that file nowhere.
  const subtracted = judgeManifest(
    { ...entryPoints, files: ["dist", "!lib/main.js"] },
    packed,
  );
  expect(subtracted.drift.vacuous).toEqual([]);
  expect(subtracted.drift.leaked).toEqual(["lib/main.js"]);
  expect(subtracted.report.ok).toBe(false);
});

it("the pack file-set guard passes a tarball its allowlist covers in both directions while the manifest publishes a path the tarball lacks", () => {
  // Every field a resolver reads, each naming a path the tarball does not
  // carry: `main` and `bin`, which npm packs from, and an `exports` target,
  // a nested `types` condition and a top-level `types`, which it does not.
  const published = {
    main: "./lib/main.js",
    bin: { c: "./lib/cli.js" },
    exports: {
      ".": "./lib/main.js",
      "./sub": { types: "./lib/sub.d.ts", default: "./lib/sub.js" },
    },
    types: "./lib/main.d.ts",
  };
  const packed = ["package.json", "dist/index.js", "docs/guide.md"];
  const { rules, drift, report } = judgeManifest(
    { ...published, files: ["dist", "docs"] },
    packed,
  );

  // Non-vacuity, both halves. The rules are the whole read: the two paths npm
  // packs from a field, then the two the list states — the `exports` targets
  // and the `types` path are in no rule, because nothing here reads them.
  expect(rules.map((rule) => rule.glob)).toEqual([
    "lib/main.js",
    "lib/cli.js",
    "dist",
    "docs",
  ]);
  expect(packed.length).toBeGreaterThan(0);

  // And the manifest really does publish paths nothing packed answers, which
  // is the condition the arm this case retires would have red on.
  const resolved = [
    published.main,
    published.bin.c,
    published.exports["./sub"].types,
    published.exports["./sub"].default,
    published.types,
  ].map((path) => path.replace(/^\.\//, ""));
  expect(resolved.length).toBeGreaterThan(0);
  expect(packed.filter((path) => resolved.includes(path))).toEqual([]);

  // The guard judges the allowlist comparison and nothing else: whether an
  // install resolves through one of those paths is proven by installing the
  // tarball and using it (`spec/cli.md`, *Distribution*). `toEqual` over the
  // whole verdict is what holds the arm retired — a fifth set reappearing
  // fails here whatever it is named.
  expect(drift).toEqual({ stray: [], leaked: [], empty: [], vacuous: [] });
  expect(report.ok).toBe(true);
  expect(report.lines.join("\n")).toContain(`${packed.length} files packed`);
});

it("a packed path answering only an exports target is reported as over-inclusion", () => {
  const packed = ["package.json", "dist/index.js", "lib/main.js"];
  const manifest = { exports: { ".": "./lib/main.js" }, files: ["dist"] };
  const { rules, drift, report } = judgeManifest(manifest, packed);

  // Non-vacuity, and the shape of the claim: the map names the packed path,
  // the tarball carries it — and no rule reaches it, because the guard reads
  // `exports` nowhere. npm packs from `main` and `bin` and from no further
  // field (probed, npm 10.9.9 / node v22.23.5), so a tarball carrying an
  // `exports` target the `files` list never asked for is carrying a path no
  // positive entry attributes.
  expect(manifest.exports["."]).toBe("./lib/main.js");
  expect(packed).toContain("lib/main.js");
  expect(rules.length).toBeGreaterThan(0);
  expect(rules.filter((rule) => reaches(rule, "lib/main.js"))).toEqual([]);

  expect(drift.stray).toEqual(["lib/main.js"]);
  expect(report.ok).toBe(false);
  expect(report.lines.join("\n")).toContain("over-inclusion");
});

it("the pack file-set guard refuses a files entry in a glob form npm reads as an operator", () => {
  // Non-vacuity: the dialect this matcher *does* read parses, negation and
  // all, so the arms below refuse a form rather than refusing globs.
  expect(
    packRules(["dist/*.js", "!dist/debug.js"], "fixture package.json"),
  ).toHaveLength(2);

  // Each spelling npm expands and `matchesAny` escapes (probed, npm 10.9.9 /
  // node v22.23.5). Matched against nothing, such an entry reports itself as
  // under-inclusion and every path npm expanded it to as over-inclusion —
  // both directions of a drift the list does not have.
  for (const [entry, form] of [
    ["dist/*.?s", "holds a `?`"],
    ["dist/[ab].js", "holds a `[…]` pair"],
    ["dist/{a,b}.js", "holds a `{…,…}` alternation"],
    ["dist/+(a|b).js", "opens an extglob group"],
    ["!(dist)", "opens an extglob group"],
  ] as const) {
    let message = "";
    try {
      packRules([entry], "fixture package.json");
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`files entry ${JSON.stringify(entry)}`);
    expect(message).toContain(form);
    expect(message).toContain("matchesAny");
  }

  // A brace pair with no comma is a literal in npm's dialect too — the same
  // probe packs the file named `dist/{a}.js` and nothing else — so it is not
  // refused, and the matcher matches the path spelling it.
  expect(
    packRules(["dist/{a}.js"], "fixture package.json").map(
      (rule) => rule.glob,
    ),
  ).toEqual(["dist/{a}.js"]);
});
