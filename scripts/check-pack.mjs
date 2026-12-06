#!/usr/bin/env node
/**
 * scripts/check-pack.mjs — what the manifest's `files` list packs, and the
 * drift between that list and a real `npm pack`.
 *
 * `files` is this package's single source of truth for the published file set
 * — there is no `.npmignore` (spec/cli.md, *Distribution*) — so the list and
 * the tarball must agree in both directions: a path packed that no positive
 * entry attributes is over-inclusion, and an entry that packs nothing is
 * under-inclusion. A `!` entry is held to the opposite bar, because it
 * subtracts rather than contributes: it must exclude a path some positive
 * entry contributes, and npm must honor it in the tarball. An entry point
 * the manifest publishes — through `main`, `bin`, an `exports` target or
 * `types` — is held to the bar the list cannot state on its behalf: the
 * tarball carries it, because an install resolving through a path the
 * tarball lacks resolves to nothing — however the path went missing, whether
 * the build never emitted it or a later `!` entry subtracted it.
 *
 * Published and packed are two facts about one manifest, kept apart here:
 * npm packs from the list, from `main` and from `bin`, and from no other
 * field, so an `exports` target and a `types` path are published by a
 * manifest that packs them from nothing. They answer the bar above and
 * attribute no packed path.
 *
 * The judge used to be a heredoc the publish-acceptance step in
 * `.github/workflows/ci.yml` wrote to a temp file and ran — a judge no suite
 * could reach, whose three negation arms selected over an empty set once the
 * manifest stopped declaring any `!` entry at all, so a regression in them
 * would have shipped a green publish gate
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 * It is a committed module here for the same reason the install smoke and the
 * groomer chain were lifted out of that workflow: a second spelling no
 * typecheck and no suite read is the one that drifts.
 *
 * This module is also the one home for the `files` semantics themselves — the
 * parse into rules, the set npm packs whatever the list says, the entry
 * points a manifest publishes and which of them npm packs, and the
 * last-match-wins verdict. The suite's
 * own reader of that list, `tests/helpers/packedPages.ts`, answers a
 * different question off the same semantics and reads them from here rather
 * than spelling them a second time. Every claim this module makes about what
 * npm does is a probed one, cited at the site by the npm and node versions
 * it was probed on (`.claude/rules/collaboration.md`, *External facts are
 * cited or probed, never remembered*).
 *
 * The glob dialect is the engine's (`matchesAny`, `src/paths.ts`), not a
 * second one grown here, which is why every site that runs this script
 * carries a TS loader: `node --import tsx scripts/check-pack.mjs <pack.json>`,
 * where `<pack.json>` is the output of `npm pack --dry-run --json`. npm reads
 * `files` in a wider dialect than that matcher, so an entry spelled in the
 * part it does not read is refused at the parse rather than matched against
 * nothing (`FOREIGN_FORMS` below).
 *
 * The run is behind the direct-invocation guard every script in this
 * directory carries (`isDirectInvocation`, `scripts/directInvocation.mjs`):
 * importing this module reaches the judge and reads nothing off disk.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { matchesAny } from "../src/paths.ts";
import { isDirectInvocation } from "./directInvocation.mjs";

/**
 * One rule in what a manifest asks of a tarball: the glob, whether it
 * subtracts, whether npm packs the path from it, and the manifest field that
 * published it as an entry point — `undefined` for a rule the `files` list
 * stated, which publishes nothing.
 *
 * The two latter facts are two readings of one manifest, and they are read
 * apart. `packed` is what npm puts in the tarball — the `files` list, `main`
 * and `bin`, and no other field ({@link manifestEntryPoints}) — so it is
 * what attributes a packed path and what a `!` entry can subtract. The
 * `main` and `bin` rules are *prepended* positives rather than unconditional
 * packs, so a later `!` entry subtracts them, and they carry no
 * under-inclusion verdict, which is a claim about what the list asked for
 * (`empty`, {@link judgePack}). `publishedBy` carries the stronger claim
 * instead: the manifest resolves through the path, so the tarball answers it
 * whatever emptied it (`absent`). A published entry point npm packs from
 * nothing — an `exports` target, a `types` path — therefore attributes no
 * packed path and contributes no candidate to subtract from: those two
 * readings are not the same set.
 *
 * @typedef {{
 *   readonly glob: string,
 *   readonly negated: boolean,
 *   readonly packed: boolean,
 *   readonly publishedBy: string | undefined,
 * }} PackRule
 */

/**
 * The drift between a `files` list and a tarball, as the five sets a verdict
 * is read off. Each is reported by the glob or path that carries it.
 *
 * @typedef {{
 *   readonly stray: readonly string[],
 *   readonly leaked: readonly string[],
 *   readonly empty: readonly string[],
 *   readonly absent: readonly string[],
 *   readonly vacuous: readonly string[],
 * }} PackDrift
 */

/**
 * Whether npm packs a root path whatever `files` says *and* whatever a `!`
 * entry subtracts — `package.json`, and the readme, licence and copying
 * names, in either licence spelling and at any extension. Stated here
 * because it is npm's rule rather than the manifest's: a reader applying the
 * list alone would report a manifest omitting `README.md` as shipping none,
 * and this guard would report every such path as over-inclusion.
 *
 * Probed on npm 10.9.9 / node v22.23.5, over a list naming one built
 * directory: npm packs the manifest, the readme in both an uppercase `.md`
 * spelling and a lowercase one at a foreign extension, a bare `COPYING` and
 * a `COPYING` carrying an extension, and both licence spellings, one of them
 * extensionless. It packs no `NOTICE`, no changelog, no `HISTORY`, no
 * `AUTHORS`, no shrinkwrap, and neither the `types` nor the `module` file.
 * Adding a `!` entry for each name it does pack changes nothing — npm packs
 * every one regardless, unlike the `main` and `bin` paths
 * {@link manifestEntryPoints} marks packed, which the same probe shows a `!`
 * entry subtracting.
 *
 * @param {string} path a repo-relative, posix-separated path
 * @returns {boolean}
 */
export const alwaysPacked = (path) =>
  /^(?:package\.json|readme|licen[cs]e|copying)(?:\.[^/]+)?$/i.test(path);

/**
 * One `files` entry or manifest path in the alphabet the tarball reports:
 * no `./` lead, no trailing separator.
 *
 * @param {unknown} value
 * @returns {string}
 */
const normalizeGlob = (value) =>
  String(value)
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");

/**
 * One entry point a manifest publishes: the path an install resolves to, the
 * manifest field that published it, and whether npm packs that path from the
 * field.
 *
 * `field` is the manifest's own spelling down to the key —
 * `exports["./harness"]["types"]` — because it is what a refusal names: one
 * path is reachable from several fields, and the one to fix is the one that
 * published it.
 *
 * @typedef {{
 *   readonly path: string,
 *   readonly field: string,
 *   readonly packed: boolean,
 * }} EntryPoint
 */

/**
 * The targets one `exports` value names, in every spelling the map admits:
 * the bare target string, the subpath map, the condition map nested to any
 * depth, and the fallback array. A `null` target blocks a subpath and
 * publishes nothing, which is the arm every other value shape takes too.
 *
 * A fallback array's branches are each collected. A resolver takes the first
 * branch it can, so a later one is unreachable today — but a published
 * fallback the tarball does not carry is a branch that can never be reached,
 * which is the same broken install one step out.
 *
 * A subpath pattern's `*` is folded to this dialect's `**`: in the map it is
 * a string replacement rather than a glob, and the subpath it substitutes may
 * carry `/` (probed, node v22.23.5 — an `"./f/*": "./d/*.js"` map resolved
 * `p/f/nested/a` to `d/nested/a.js`), where a lone `*` here stands for one
 * segment (`matchesAny`, `src/paths.ts`). The question put to the fold is
 * whether *some* packed path answers the pattern, so the wider wildcard is
 * the honest one: the narrow spelling reds over a map whose fills are all
 * nested.
 *
 * @param {unknown} value
 * @param {string} field the manifest field this value sits at
 * @returns {EntryPoint[]}
 */
function exportTargets(value, field) {
  if (typeof value === "string")
    return value === ""
      ? []
      : [
          {
            path: normalizeGlob(value).replace(/\*/g, "**"),
            field,
            packed: false,
          },
        ];
  if (Array.isArray(value))
    return value.flatMap((item, index) =>
      exportTargets(item, `${field}[${index}]`),
    );
  if (value !== null && typeof value === "object")
    return Object.entries(value).flatMap(([key, item]) =>
      exportTargets(item, `${field}[${JSON.stringify(key)}]`),
    );
  return [];
}

/**
 * The entry points a manifest publishes — `main`, every `bin` file in either
 * the string or the map spelling, every `exports` target, and `types` — each
 * carrying npm's answer to the narrower question about it: whether npm packs
 * that path from the field that published it.
 *
 * Probed on npm 10.9.9 / node v22.23.5: over a list naming one emitted file,
 * a `main` naming a second file beside it packs that second file too, and a
 * `bin` naming a file in an unlisted directory packs it — in the string
 * spelling, and for every value of the map spelling. The same probe with
 * four further files outside the listed directory, reached by an `exports`
 * map, a `types` and a `module`, packed none of the four: npm packs from
 * `main` and `bin` and from no further field, however many a resolver reads.
 * An absent `main` implies nothing either — npm's index default reaches the
 * resolver, not the tarball, and the same probe with that name on disk and no
 * `main` packed it nowhere. So this reads only what the manifest says
 * outright (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
 *
 * `module` is read by no resolver node or npm ships — it is a bundler
 * convention, and the probe above shows the packer ignoring it too — so a
 * path it names is published by nothing this guard can hold a tarball to, and
 * it is not here.
 *
 * @param {Record<string, unknown> | undefined} manifest
 * @returns {EntryPoint[]}
 */
function manifestEntryPoints(manifest) {
  /** @type {EntryPoint[]} */
  const points = [];
  /**
   * @param {string} field
   * @param {unknown} value
   * @param {boolean} packed
   */
  const add = (field, value, packed) => {
    if (typeof value === "string" && value !== "")
      points.push({ path: normalizeGlob(value), field, packed });
  };

  add("main", manifest?.main, true);
  const bin = manifest?.bin;
  if (typeof bin === "string") add("bin", bin, true);
  else if (bin !== null && typeof bin === "object")
    for (const [name, value] of Object.entries(bin))
      add(`bin[${JSON.stringify(name)}]`, value, true);
  points.push(...exportTargets(manifest?.exports, "exports"));
  add("types", manifest?.types, false);
  return points;
}

/**
 * The `files` spellings npm expands as operators and {@link matchesAny}
 * escapes as literals — the shape this reader can only silently match
 * nothing, so the guard reports the entry as under-inclusion and every path
 * npm expanded it to as over-inclusion, naming both directions of a drift
 * that is neither.
 *
 * Probed on npm 10.9.9 / node v22.23.5 over a `dist/` holding `a.js`,
 * `b.js`, `ab.js`: `dist/?.js` packs all three single-letter names,
 * `dist/[ab].js` packs `a.js` and `b.js`, `dist/{a,b}.js` packs `a.js` and
 * `b.js`, and `dist/?(a|ab).js`, `dist/*(a|b).js`, `dist/+(a|b).js`,
 * `dist/@(a|b).js`, `dist/!(a).js` each expand their group.
 *
 * Only the decidable spellings, for the reason `foreignGlobForm`
 * (`src/paths.ts`) states: `dist/{a}.js` carries no comma and the same probe
 * shows npm matching the literal `dist/{a}.js` on disk, and a lone `[` with
 * no closing bracket is a literal in minimatch too. A leading `!` is not
 * here at all — it is npm's negation, which this module reads
 * ({@link packRules}) — but `!(` is an extglob group, and the extglob arm
 * reads the raw entry before the negation is stripped so that spelling is
 * still caught.
 *
 * @type {readonly {
 *   readonly test: RegExp,
 *   readonly form: string,
 *   readonly dialect: string,
 * }[]}
 */
const FOREIGN_FORMS = [
  {
    test: /[?*+@!]\(/,
    form: "opens an extglob group — a `(` behind one of `? * + @ !`",
    dialect:
      "a repetition or alternation group in minimatch, standing for the " +
      "branches inside it",
  },
  {
    test: /\?/,
    form: "holds a `?`",
    dialect: "a single-character wildcard in minimatch",
  },
  {
    test: /\[[^\]]*\]/,
    form: "holds a `[…]` pair",
    dialect:
      "a character class in minimatch, standing for each character in it",
  },
  {
    test: /\{[^{}]*,[^{}]*\}/,
    form: "holds a `{…,…}` alternation",
    dialect:
      "a brace set in minimatch, standing for each of its branches in turn",
  },
];

/**
 * The refusal a `files` entry earns for being written in npm's glob dialect
 * past what this matcher reads, or `undefined` for every other entry — which
 * is the overwhelming majority.
 *
 * @param {string} entry the entry as the manifest spells it, `!` and all
 * @param {string} source what to name in the refusal
 * @returns {string | undefined}
 */
function foreignEntryRefusal(entry, source) {
  const foreign = FOREIGN_FORMS.find((form) => form.test.test(entry));
  if (!foreign) return undefined;
  return (
    `${source} files entry ${JSON.stringify(entry)} ${foreign.form}: that is ` +
    `${foreign.dialect}, and a literal in the dialect this module matches ` +
    `paths in — matchesAny (\`src/paths.ts\`), where regex specials are ` +
    `escaped and '*' and '**' are the only wildcards. The entry would match ` +
    `only a path spelling it exactly, so the guard would report it as ` +
    `under-inclusion and every path npm expanded it to as over-inclusion. ` +
    `Spell the paths out, or narrow with '*' and '**'.`
  );
}

/**
 * A `files` list as rules, in the order the manifest states them.
 *
 * Two refusals, each over an input this module's answer would otherwise be
 * silently wrong about (`.claude/rules/engineering.md`, *Loud or nothing*).
 * A manifest stating no list packs its whole tree, which is a different rule
 * from the one implemented here — refused rather than approximated, so no
 * caller reads "packs everything" as "packs nothing". And an entry written
 * in npm's glob dialect past what `matchesAny` reads is refused here, where
 * the entry's own spelling is still in hand ({@link foreignEntryRefusal}):
 * downstream it has become a glob matching nothing, and the verdict it
 * produces is a drift report in both directions over a list that is correct.
 *
 * @param {unknown} listed the manifest's `files` value
 * @param {string} source what to name in a refusal
 * @returns {PackRule[]}
 */
export function packRules(listed, source) {
  if (!Array.isArray(listed) || listed.length === 0)
    throw new Error(
      `${source} states no files list; this module answers what a files list packs`,
    );
  return listed.map((entry) => {
    const text = String(entry);
    const refusal = foreignEntryRefusal(text, source);
    if (refusal) throw new Error(refusal);
    const negated = text.startsWith("!");
    return {
      glob: normalizeGlob(negated ? text.slice(1) : text),
      negated,
      packed: true,
      publishedBy: undefined,
    };
  });
}

/**
 * A whole manifest's claim on a tarball as rules: the entry points it
 * publishes first ({@link manifestEntryPoints}), then the `files` list
 * {@link packRules} reads. The entry points lead so that a `!` entry can
 * subtract one it packs, which is what the probe beside that set shows npm
 * doing.
 *
 * Separate from the list parse rather than folded into it, because the list
 * and the manifest are two different questions: a caller holding only a
 * `files` value asks the first, and nothing it can say about `main` would be
 * a fact about what the manifest publishes.
 *
 * @param {Record<string, unknown> | undefined} manifest the parsed manifest
 * @param {string} source what to name in a refusal
 * @returns {PackRule[]}
 */
export function manifestPackRules(manifest, source) {
  return [
    ...manifestEntryPoints(manifest).map((point) => ({
      glob: point.path,
      negated: false,
      packed: point.packed,
      publishedBy: point.field,
    })),
    ...packRules(manifest?.files, source),
  ];
}

/**
 * The rules the manifest at `root` carries — its list, and what npm packs
 * from the rest of it.
 *
 * @param {string} root the directory holding the manifest
 * @returns {PackRule[]}
 */
export function manifestRules(root) {
  const manifest = join(root, "package.json");
  return manifestPackRules(
    JSON.parse(readFileSync(manifest, "utf8")),
    manifest,
  );
}

/**
 * Whether a rule reaches a repo-relative path — the entry named as a file, or
 * as the directory it sits under. Both spellings through the engine's own
 * matcher, so `files` is read in the glob dialect the rest of the package
 * already speaks.
 *
 * @param {PackRule} rule
 * @param {string} path
 * @returns {boolean}
 */
export const reaches = (rule, path) =>
  matchesAny(path, [rule.glob, `${rule.glob}/**`]);

/**
 * Whether a `files` list packs a path: npm's always-packed names first, then
 * the rules npm packs from, in order, last match winning — which is what
 * makes a `!` entry behind a directory subtract from it. A rule npm packs
 * nothing from is skipped, because the question here is what the tarball
 * holds and an `exports` target puts nothing in it.
 *
 * @param {readonly PackRule[]} rules
 * @param {string} path
 * @returns {boolean}
 */
export function packs(rules, path) {
  if (alwaysPacked(path)) return true;
  let verdict = false;
  for (const rule of rules)
    if (rule.packed && reaches(rule, path)) verdict = !rule.negated;
  return verdict;
}

/**
 * The leading segments of a glob that carry no wildcard — the one subtree a
 * rule can reach, and so the only place a candidate for it can be found.
 * `""` is the root itself.
 *
 * @param {string} glob
 * @returns {string}
 */
export function globlessPrefix(glob) {
  const segments = glob.split("/");
  const wild = segments.findIndex((segment) => segment.includes("*"));
  return (wild === -1 ? segments : segments.slice(0, wild)).join("/");
}

/**
 * Whether a repo-relative directory is one npm packs nothing out of, so no
 * `!` entry can subtract a path inside it and no walk for candidates has
 * business descending it.
 *
 * Probed on npm 10.9.9 / node v22.23.5, over a list naming `node_modules`,
 * `.git` and a subdirectory outright beside a rootward wildcard entry: npm
 * packed nothing under the root `node_modules` and nothing under a `.git` at
 * either depth, while it did pack the file under a `node_modules` nested
 * inside the named subdirectory. So the `node_modules` prune is the root's
 * own, never the name at any depth — a nested one a positive entry reaches is
 * packed, and a negation subtracting from it is a real subtraction.
 *
 * @param {string} rel a repo-relative, posix-separated directory path
 * @returns {boolean}
 */
const neverPacked = (rel) =>
  rel === "node_modules" || rel === ".git" || rel.endsWith("/.git");

/**
 * The paths on disk under one of a rule's prefixes, repo-relative and
 * posix-separated — the walk the vacuous-negation arm draws its candidates
 * from, over the prefixes the *positive* entries name. A prefix no directory
 * answers yields nothing, which is a positive entry contributing no
 * candidate.
 *
 * The trees npm packs nothing out of are never descended
 * ({@link neverPacked}). A path there is in no tarball, so a negation that
 * reaches one subtracts nothing — and a rootward entry's prefix is the root
 * itself, so without the prune the walk is the whole checkout, dependencies
 * and git objects included.
 *
 * Posix-joined rather than `node:path`-joined: these paths are compared
 * against globs written in the manifest's alphabet, and the host's separator
 * has no business in them.
 *
 * @param {string} root
 * @returns {(prefix: string) => string[]}
 */
export const listUnderRoot = (root) => (prefix) => {
  /** @type {string[]} */
  const out = [];
  /** @param {string} rel */
  const walk = (rel) => {
    if (neverPacked(rel)) return;
    const abs = rel === "" ? root : join(root, rel);
    /** @type {import("node:fs").Dirent[]} */
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      // Not a directory. A prefix naming a file is its own only candidate —
      // `!dist/debug.js` carries no wildcard, so the file it names is the
      // whole walk, and a reader that treated the failed listing as "nothing
      // here" would report that negation vacuous while npm was honoring it.
      try {
        if (statSync(abs).isFile()) out.push(rel);
      } catch {
        // Nothing of that name: the arm's own verdict on it.
      }
      return;
    }
    for (const entry of entries) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else out.push(path);
    }
  };
  walk(prefix);
  return out;
};

/**
 * The paths an `npm pack --dry-run --json` report says it packs,
 * posix-separated and sorted — the tarball side of the comparison.
 *
 * A report carrying no entry is refused: every arm below selects over this
 * set, and a guard that read an empty one would call every drift direction
 * green over nothing (`.claude/rules/engineering.md`, *A green verdict is
 * proven non-vacuous*).
 *
 * @param {unknown} report the parsed `npm pack --json` output
 * @param {string} source what to name in a refusal
 * @returns {string[]}
 */
export function packedPaths(report, source) {
  const files = Array.isArray(report) ? report[0]?.files : undefined;
  const packed = Array.isArray(files)
    ? files.map((file) => String(file.path))
    : [];
  if (packed.length === 0)
    throw new Error(
      `${source} names no packed file; a file-set guard over it would be green over nothing`,
    );
  return packed.sort();
}

/**
 * The drift between a `files` list and a tarball, in both directions and over
 * both kinds of entry.
 *
 * - `stray`: packed, and no positive entry attributes it.
 * - `leaked`: packed, attributed, and subtracted by a later `!` npm did not
 *   honor.
 * - `empty`: a positive entry the `files` list *states* that nothing packed
 *   answers. A path npm packs from `main` or `bin` is attributed but never
 *   reported here: under-inclusion is a claim about what the list asked for,
 *   and the list did not ask for it.
 * - `absent`: an entry point the manifest publishes that nothing packed
 *   answers, named by the field that published it — the path an install
 *   resolves through and finds nothing at. The same predicate as `empty`
 *   over the other set that makes a claim, because the two verdicts differ
 *   only in which side made it: a stated entry asked for paths, and a
 *   published entry point *is* a path the manifest resolves through. Every
 *   field that publishes one is read, not only the two npm packs from
 *   ({@link manifestEntryPoints}): an `exports` target or a `types` path the
 *   tarball lacks is an install that resolves to nothing just as a `main`
 *   is, and it is the arm no other verdict covers — a path published by a
 *   field npm packs nothing from attributes nothing and contributes nothing,
 *   so over- and under-inclusion both stay silent about it. Reported
 *   whatever emptied it, a `!` entry honored over it included — npm
 *   subtracts a packed entry point (probed,
 *   {@link manifestEntryPoints}), and a subtraction that lands on one is a
 *   real subtraction with a broken install behind it, so the negation arms
 *   rule it sound and this one still reds.
 * - `vacuous`: a `!` entry that subtracts no path a positive entry
 *   contributes, so the subtraction it claims to perform is no subtraction
 *   at all.
 *
 * @param {object} input
 * @param {readonly PackRule[]} input.rules
 * @param {readonly string[]} input.packed
 * @param {(prefix: string) => readonly string[]} input.listUnder the paths on
 *   disk under one prefix ({@link listUnderRoot})
 * @returns {PackDrift}
 */
export function judgePack({ rules, packed, listUnder }) {
  // The rules that put a path in the tarball, the rules that subtract one,
  // and the entry points the manifest resolves through — the packing read and
  // the publishing read of one rule list, which overlap in `main` and `bin`
  // and nowhere else.
  const positive = rules.filter((rule) => rule.packed && !rule.negated);
  const negated = rules.filter((rule) => rule.negated);
  const published = rules.filter((rule) => rule.publishedBy !== undefined);
  const attributed = (path) =>
    alwaysPacked(path) || positive.some((rule) => reaches(rule, path));

  // A rule no packed path answers — the one predicate behind both
  // under-inclusion arms, which ask it of the two sets that make a claim on
  // the tarball: the entries the list stated, and the entry points the
  // manifest published.
  const unanswered = (rule) => !packed.some((path) => reaches(rule, path));

  // The paths on disk the positive entries contribute — the only set a `!`
  // entry can subtract from, and so the candidates the vacuous arm is read
  // over. Drawn from the positive entries' own prefixes rather than the
  // negation's: `!**/*.map` is anchored on nothing, and a walk from there
  // answers with every path under the root, so a negation matching only a
  // dependency's source map read as a verified subtraction.
  //
  // npm's always-packed names are not candidates either: the probe
  // `alwaysPacked` cites shows npm packing each of them whatever a `!` entry
  // says, so a negation reaching only one of those subtracts nothing.
  //
  // Walked only where there is a negation to judge — a manifest declaring no
  // `!` entry pays for no disk read at all.
  const contributed =
    negated.length === 0
      ? []
      : [
          ...new Set(
            positive.flatMap((rule) => listUnder(globlessPrefix(rule.glob))),
          ),
        ].filter(
          (path) =>
            !alwaysPacked(path) && positive.some((rule) => reaches(rule, path)),
        );

  return {
    stray: packed.filter((path) => !attributed(path)),
    leaked: packed.filter(
      (path) => attributed(path) && !packs(rules, path),
    ),
    empty: positive
      .filter((rule) => rule.publishedBy === undefined && unanswered(rule))
      .map((rule) => rule.glob),
    absent: published
      .filter(unanswered)
      .map((rule) => `${rule.glob} (${rule.publishedBy})`),
    vacuous: negated
      .filter((rule) => !contributed.some((path) => reaches(rule, path)))
      .map((rule) => rule.glob),
  };
}

/**
 * What the guard prints, and whether it passed. The green line states the
 * size of every set it judged, the negation and entry-point counts included:
 * this manifest declares no `!` entry today, and a manifest naming no
 * entry-point field publishes nothing, so a guard whose arms select over
 * nothing says so rather than reading as having checked something.
 *
 * @param {object} input
 * @param {readonly PackRule[]} input.rules
 * @param {readonly string[]} input.packed
 * @param {PackDrift} input.drift
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function packReport({ rules, packed, drift }) {
  /** @type {[readonly string[], string, string][]} */
  const arms = [
    [drift.stray, 'over-inclusion — packed but not in "files":', "  + "],
    [drift.empty, 'under-inclusion — in "files" but nothing packed:', "  - "],
    [
      drift.absent,
      "missing entry point — published by the manifest but nothing packed:",
      "  - ",
    ],
    [drift.leaked, 'negation not honored — packed despite a "!" entry:', "  + "],
    [
      drift.vacuous,
      'vacuous negation — "!" entry subtracts no path the list packs:',
      "  ! ",
    ],
  ];

  /** @type {string[]} */
  const lines = [];
  for (const [set, heading, marker] of arms) {
    if (set.length === 0) continue;
    lines.push(heading, ...set.map((item) => marker + item));
  }
  if (lines.length > 0) {
    lines.push(
      "",
      'package.json "files" is the single source of truth; ' +
        "reconcile the allowlist or the build output.",
    );
    return { ok: false, lines };
  }

  const negations = rules.filter((rule) => rule.negated).length;
  const entryPoints = rules.filter(
    (rule) => rule.publishedBy !== undefined,
  ).length;
  return {
    ok: true,
    lines: [
      `npm pack file-set guard: OK (${packed.length} files packed, ` +
        `all attributable to the "files" allowlist or to npm's own set; ` +
        `${entryPoints} published entry point(s) packed; ` +
        `${negations} negation(s) verified non-vacuous)`,
    ],
  };
}

/**
 * The guard over this checkout: the manifest's list, the report named on the
 * command line, and the disk the negations are judged against.
 *
 * @param {string} root
 * @param {string} reportPath
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function checkPack(root, reportPath) {
  const rules = manifestRules(root);
  const packed = packedPaths(
    JSON.parse(readFileSync(reportPath, "utf8")),
    reportPath,
  );
  return packReport({
    rules,
    packed,
    drift: judgePack({ rules, packed, listUnder: listUnderRoot(root) }),
  });
}

function main() {
  const reportPath = process.argv[2];
  if (!reportPath) {
    // EX_USAGE (`.claude/rules/platform-facts.md`, *Exit codes come from
    // `sysexits.h`*).
    console.error(
      "usage: node --import tsx scripts/check-pack.mjs <npm-pack-json>",
    );
    process.exitCode = 64;
    return;
  }

  const root = fileURLToPath(new URL("../", import.meta.url));
  const { ok, lines } = checkPack(root, reportPath);
  for (const line of lines) (ok ? console.log : console.error)(line);
  if (!ok) process.exitCode = 1;
}

if (isDirectInvocation(import.meta.url)) {
  main();
}
