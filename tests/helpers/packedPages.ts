/**
 * The `*.md` pages a reader who *installed* this package holds — the file set
 * the manifest's `files` list packs, as against the tree those pages were
 * written in (`spec/harness.md`, *Adoption and upgrade*).
 *
 * A page the package puts in front of a consumer resolves its own page names
 * against that set and not against this checkout: its reader stands in a
 * repository that holds no `spec/` corpus, so a name this tree answers by
 * being the tree it was written in is a dead pointer in the one surface that
 * reader cannot check. The working tree is the wrong authority there, and
 * this module is the right one.
 *
 * Read off the real manifest rather than restated beside it: the list a
 * consumer's `npm install` obeys is the one `package.json` states, and a
 * second copy here would pass a directory the manifest stopped packing
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*). What that list *means* — the parse into rules, npm's
 * always-packed names, the last-match-wins verdict a `!` entry turns on — is
 * read from the module the publish-acceptance guard runs,
 * `scripts/check-pack.mjs`, for the same reason: the semantics have one home,
 * and this reader asks it a narrower question.
 *
 * **Pages, not the whole pack.** The one question a citation asks is whether
 * the install carries the page it names, so the walk collects `.md` and
 * stops there — the emitted modules under `dist/` are the build's to produce
 * and nothing cites one by path. Narrowing the walk is also what keeps it off
 * the trees a packed-set walk has no business descending: every candidate
 * comes from a directory the manifest itself named. The root names npm packs
 * whatever the list says come in whole rather than filtered to pages, because
 * a citation naming one resolves in the install either way.
 *
 * Not *.test.ts, so neither vitest lane collects it as a suite of its own.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  alwaysPacked,
  globlessPrefix,
  manifestRules,
  packs,
} from "../../scripts/check-pack.mjs";
import { filesUnder, relPath } from "./repoProgram.ts";

/** The extension a citation names, and the only one this reader collects. */
const PAGE_EXT = ".md";

/** One `files` entry, as the semantics' home states it. */
type PackRule = ReturnType<typeof manifestRules>[number];

/** The root's own files, by name — where a rootward rule finds its candidates. */
const rootFiles = (root: string): string[] =>
  readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);

/**
 * The pages one rule could reach, before the rule list decides any of them.
 *
 * A rule anchored on a directory contributes that directory's pages; one
 * anchored on a file contributes that file. A rule anchored on nothing —
 * `*.md` — contributes the root's own pages, and the `**` spelling of it is
 * **refused**: matching it means walking a tree this reader was never handed
 * a boundary for, and a walk that quietly skipped what it found inconvenient
 * would report a shipped page as unpacked (`.claude/rules/engineering.md`,
 * *Loud or nothing*).
 */
const candidatesFor = (root: string, rule: PackRule): string[] => {
  const prefix = globlessPrefix(rule.glob);
  if (prefix === "") {
    if (rule.glob.includes("**"))
      throw new Error(
        `files entry '${rule.glob}' is anchored on no directory; this reader walks the directories a manifest names`,
      );
    return rootFiles(root).filter((name) => name.endsWith(PAGE_EXT));
  }
  const path = join(root, prefix);
  if (!existsSync(path)) return [];
  if (statSync(path).isDirectory())
    return filesUnder({ root: path, suffix: PAGE_EXT }).map((file) =>
      relPath(root, file),
    );
  return prefix.endsWith(PAGE_EXT) ? [prefix] : [];
};

/**
 * Every `*.md` page the manifest at `root` packs, repo-relative and
 * posix-separated — the alphabet a citation is written in.
 *
 * An empty verdict is refused rather than returned: this package ships the
 * README at the least, and a reader that stopped finding pages would hand
 * every scan below a green over nothing
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 */
export function packedPages(root: string): Set<string> {
  const rules = manifestRules(root);
  const candidates = new Set<string>([
    ...rules
      .filter((rule: PackRule) => !rule.negated)
      .flatMap((rule: PackRule) => candidatesFor(root, rule)),
    ...rootFiles(root).filter((name) => alwaysPacked(name)),
  ]);
  const packed = new Set(
    [...candidates].filter((page) => packs(rules, page)).sort(),
  );
  if (packed.size === 0)
    throw new Error(
      `${join(root, "package.json")} packs no page; a citation scan over it would be green over nothing`,
    );
  return packed;
}
