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
 * subtracts rather than contributes: it must exclude something that exists on
 * disk, and npm must honor it in the tarball.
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
 * parse into rules, npm's always-packed names, and the last-match-wins
 * verdict. The suite's own reader of that list, `tests/helpers/packedPages.ts`,
 * answers a different question off the same semantics and reads them from
 * here rather than spelling them a second time.
 *
 * The glob dialect is the engine's (`matchesAny`, `src/paths.ts`), not a
 * second one grown here, which is why every site that runs this script
 * carries a TS loader: `node --import tsx scripts/check-pack.mjs <pack.json>`,
 * where `<pack.json>` is the output of `npm pack --dry-run --json`.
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
 * One `files` entry: the glob it states, and whether it subtracts.
 *
 * @typedef {{ readonly glob: string, readonly negated: boolean }} PackRule
 */

/**
 * The drift between a `files` list and a tarball, as the four sets a verdict
 * is read off. Each is reported by the glob or path that carries it.
 *
 * @typedef {{
 *   readonly stray: readonly string[],
 *   readonly leaked: readonly string[],
 *   readonly empty: readonly string[],
 *   readonly vacuous: readonly string[],
 * }} PackDrift
 */

/**
 * Whether npm packs a path whatever `files` says — `package.json`, the readme
 * and the licence, in either spelling and at any extension. Stated here
 * because it is npm's rule rather than the manifest's, and no `!` entry
 * subtracts one: a reader applying the list alone would report a manifest
 * omitting `README.md` as shipping none, and this guard would report every
 * such path as over-inclusion.
 *
 * @param {string} path a repo-relative, posix-separated path
 * @returns {boolean}
 */
export const alwaysPacked = (path) =>
  /^(?:package\.json|readme|licen[cs]e)(?:\.[^/]+)?$/i.test(path);

/**
 * A `files` list as rules, in the order the manifest states them.
 *
 * A manifest stating no list packs its whole tree, which is a different rule
 * from the one this module implements — refused rather than approximated, so
 * no caller reads "packs everything" as "packs nothing"
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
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
    const negated = String(entry).startsWith("!");
    return {
      glob: (negated ? String(entry).slice(1) : String(entry))
        .replace(/^\.\//, "")
        .replace(/\/+$/, ""),
      negated,
    };
  });
}

/**
 * The `files` rules the manifest at `root` states.
 *
 * @param {string} root the directory holding the manifest
 * @returns {PackRule[]}
 */
export function manifestRules(root) {
  const manifest = join(root, "package.json");
  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  return packRules(parsed.files, manifest);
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
 * the rules in order, last match winning — which is what makes a `!` entry
 * behind a directory subtract from it.
 *
 * @param {readonly PackRule[]} rules
 * @param {string} path
 * @returns {boolean}
 */
export function packs(rules, path) {
  if (alwaysPacked(path)) return true;
  let verdict = false;
  for (const rule of rules) if (reaches(rule, path)) verdict = !rule.negated;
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
 * The paths on disk under one of a rule's prefixes, repo-relative and
 * posix-separated — the walk the vacuous-negation arm asks for. A prefix no
 * directory answers yields nothing, which is the arm's own verdict on it:
 * a negation with no candidates excludes nothing.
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
 * - `empty`: a positive entry nothing packed answers.
 * - `vacuous`: a `!` entry nothing on disk matches, so the subtraction it
 *   claims to perform is no subtraction at all.
 *
 * @param {object} input
 * @param {readonly PackRule[]} input.rules
 * @param {readonly string[]} input.packed
 * @param {(prefix: string) => readonly string[]} input.listUnder
 * @returns {PackDrift}
 */
export function judgePack({ rules, packed, listUnder }) {
  const positive = rules.filter((rule) => !rule.negated);
  const negated = rules.filter((rule) => rule.negated);
  const attributed = (path) =>
    alwaysPacked(path) || positive.some((rule) => reaches(rule, path));

  return {
    stray: packed.filter((path) => !attributed(path)),
    leaked: packed.filter(
      (path) => attributed(path) && !packs(rules, path),
    ),
    empty: positive
      .filter((rule) => !packed.some((path) => reaches(rule, path)))
      .map((rule) => rule.glob),
    vacuous: negated
      .filter(
        (rule) =>
          !listUnder(globlessPrefix(rule.glob)).some((path) =>
            reaches(rule, path),
          ),
      )
      .map((rule) => rule.glob),
  };
}

/**
 * What the guard prints, and whether it passed. The green line states the
 * size of every set it judged, the negation count included: this manifest
 * declares no `!` entry today, and a guard whose negation arms select over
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
    [drift.leaked, 'negation not honored — packed despite a "!" entry:', "  + "],
    [drift.vacuous, 'vacuous negation — "!" entry matches nothing on disk:', "  ! "],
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
  return {
    ok: true,
    lines: [
      `npm pack file-set guard: OK (${packed.length} files packed, ` +
        `all attributable to the "files" allowlist; ` +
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
