/**
 * `flume-harness check` — the declaration a consumer wrote, read against the
 * tracked paths its own tip holds (`spec/harness.md`, *Adoption and upgrade*).
 *
 * **The one report nothing else gives.** Every glob list the declaration
 * carries draws a frontier, a locus, a fence, a channel or the set a fanout
 * wave collides on, and a glob the tree holds no tracked path for subtracts
 * from one of those without subtracting anything a reader can see. A plan
 * window names such a glob whenever it renders (`unmatchedGlobBlock`,
 * `sliceWindow.ts`), so the window is the report for every slice that wakes
 * — and a slice whose every glob is dead never wakes, which leaves exactly
 * one silence for this verb to break
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * **It refuses nothing and wakes nothing.** A glob matching no tracked path
 * is a fact about the tree at this tip: a consumer may declare one over paths
 * still to come, and the spellings the engine's dialect cannot honour are
 * already refused when the chain loads (`declaration.ts`). So the verb reads,
 * reports and exits zero, leaving what a dead glob means — a page that
 * retired, a module that was renamed, a fence over a file nobody has written
 * yet — to the operator who ran it.
 *
 * The computation and the page are apart: {@link harnessCheck} answers in
 * fields and globs, {@link checkReport} renders those for a terminal. The
 * argv half (`cli.ts`) runs its `main` at import, so a page composed there is
 * one no suite could read (`.claude/rules/engineering.md`, *A module is one
 * job*).
 */

import { relative, resolve } from "node:path";

import { loadModuleDefault } from "../src/chainLoad.js";
import { gitPath } from "../src/paths.js";

import {
  PLAN_SLICES,
  parseDeclaration,
  type Declaration,
} from "./declaration.js";
import {
  resolvesInTree,
  tipOf,
  unmatchedAtTip,
  type NamedGlobs,
} from "./gitRange.js";
import { DEFAULT_STATE_ROOT } from "./init.js";
import { DECLARATION_REL } from "./layout.js";

/** What reading a declaration against a tree needs. */
export interface HarnessCheckOptions {
  /** The repository holding the declaration — the verb's cwd. */
  readonly repoRoot: string;
  /**
   * Where the consumer's flume state lives, relative to `repoRoot`. Defaults
   * to {@link DEFAULT_STATE_ROOT}, as adoption writes it.
   */
  readonly stateRoot?: string;
}

/**
 * One declared glob list, and what it drew at the tip.
 *
 * Spelled flat rather than extending the reader's own verdict shape
 * (`UnmatchedGlobs`, `gitRange.ts`): this is the package's public answer and
 * that one is an internal read, so a heritage clause here would publish a
 * type nothing in the exported surface names (`.claude/rules/engineering.md`,
 * *An export earns its consumer*).
 */
export interface CheckedGlobList {
  /** The declaration field this list came off. */
  readonly field: string;
  /** Every glob the field declares, in declaration order. */
  readonly globs: readonly string[];
  /** Those of them the tip held no tracked path for. */
  readonly unmatched: readonly string[];
}

/** What the verb read, and what each of the declaration's lists drew. */
export interface HarnessCheckResult {
  /** The repository, resolved. */
  readonly repoRoot: string;
  /** The declaration that was read, relative to `repoRoot` in git's alphabet. */
  readonly declaration: string;
  /** The tip the tracked paths were read at. */
  readonly tip: string;
  /**
   * Every declared glob list, in the order the declaration spells its fields,
   * each with the globs the tip held no tracked path for.
   */
  readonly lists: readonly CheckedGlobList[];
}

/**
 * Every glob list a parsed declaration carries, in the order the declaration
 * spells its fields — so a report of them walks the file an operator is about
 * to open rather than an order of this module's choosing.
 *
 * Derived from the declaration rather than listed here: the per-slice fences
 * come off {@link PLAN_SLICES}, and a list the schema grows arrives with the
 * field it was declared under (`.claude/rules/engineering.md`, *Derived state
 * is computed, never restated beside its source*). An optional field the
 * consumer declined is no list at all — reporting it would be reporting a
 * glob nobody wrote — and so is the one field the schema admits as an empty
 * list, which is the same decision spelled out.
 */
const declaredGlobLists = (declaration: Declaration): NamedGlobs[] => {
  // The engine's own policy, forwarded whole rather than spelled as the
  // package's globs (`harness/declaration.ts`), so this is the one list the
  // schema admits empty — and the empty list is what the engine takes when
  // the field is absent, so a consumer who spelled it has declined it in the
  // only sense anything reads, and draws no row for the same reason a
  // declined field draws none.
  const partitionIgnore = declaration.supervisor?.partitionIgnore ?? [];

  return [
    { field: "specLocus", globs: declaration.specLocus },
    { field: "fence.build", globs: declaration.fence.build },
    ...PLAN_SLICES.flatMap((slice) => {
      const globs = declaration.fence[slice];
      return globs === undefined ? [] : [{ field: `fence.${slice}`, globs }];
    }),
    ...(declaration.channelPaths === undefined
      ? []
      : [{ field: "channelPaths", globs: declaration.channelPaths }]),
    ...(partitionIgnore.length === 0
      ? []
      : [{ field: "supervisor.partitionIgnore", globs: partitionIgnore }]),
    ...(declaration.slices.sweep === undefined
      ? []
      : [
          {
            field: "slices.sweep.domain",
            globs: declaration.slices.sweep.domain,
          },
          {
            field: "slices.sweep.posturePages",
            globs: declaration.slices.sweep.posturePages,
          },
        ]),
  ];
};

/**
 * Read the declaration under `repoRoot` and judge each of its glob lists
 * against the tracked paths at that repository's tip.
 *
 * The declaration is loaded through the engine's own loader and parsed by the
 * package's own schema — the same two steps the rails gate takes over a
 * committed declaration (`gates.ts`) — so what this verb reports is what a
 * tick would run under, never a second reading of the file by this module's
 * hand (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 *
 * Three things refuse, each loudly and none of them a dead glob: a
 * declaration that is not there, one the schema will not accept, and a
 * repository standing at no commit — where there is no tip to read a
 * declaration against, and every glob would report as matching nothing for a
 * reason that is about the history (`unmatchedAtTip`, `gitRange.ts`).
 */
export async function harnessCheck(
  options: HarnessCheckOptions,
): Promise<HarnessCheckResult> {
  const repoRoot = resolve(options.repoRoot);
  const stateRoot = options.stateRoot ?? DEFAULT_STATE_ROOT;
  const path = resolve(repoRoot, stateRoot, DECLARATION_REL);
  const rel = gitPath(relative(repoRoot, path));

  const declaration = parseDeclaration(
    await loadModuleDefault(
      path,
      `flume-harness check: no declaration at ${path} — this repository has ` +
        `not adopted the harness package, or its state root is somewhere ` +
        `else; \`flume-harness init\` writes one.`,
    ),
  );

  if (!resolvesInTree(repoRoot, "HEAD")) {
    throw new Error(
      `flume-harness check: ${repoRoot} stands at no commit, so there is no ` +
        `tip to read ${rel} against — commit the tree and run it again.`,
    );
  }

  const lists = declaredGlobLists(declaration);
  const judged = unmatchedAtTip(repoRoot, lists);

  return {
    repoRoot,
    declaration: rel,
    tip: tipOf(repoRoot),
    // Zipped by position, which is what `unmatchedAtTip` answers in: the
    // globs a field declares ride the verdict so the report can say how much
    // of a list went unmatched without re-reading the declaration.
    lists: lists.map((list, index) => ({
      field: list.field,
      globs: list.globs,
      unmatched: judged[index]?.unmatched ?? [],
    })),
  };
}

/** The lead a list's own line carries, naming the field it is about. */
const listLine = (list: CheckedGlobList): string =>
  list.unmatched.length === 0
    ? `  ${list.field} — ${list.globs.length} declared glob(s), every one ` +
      `matched a tracked path`
    : `  ${list.field} — ${list.unmatched.length} of ${list.globs.length} ` +
      `declared glob(s) matching no tracked path:`;

/**
 * The verb's page, as the bin writes it to stdout.
 *
 * **Every list is named, matched or not.** The windows' own block renders
 * only when something went unmatched, because a window is material a tick
 * acts on and an empty block would stand on every sound tick forever
 * (`unmatchedGlobBlock`, `sliceWindow.ts`). A verb an operator ran on
 * purpose is the opposite case: the answer they asked for includes which
 * lists were read, and a page that printed nothing over a sound declaration
 * would not tell them whether it had read one at all.
 *
 * The closing line says what a dead glob is rather than what to do about it,
 * which is the whole of the verb's position: the glob is the finding, and
 * whether it names paths still to come or a page that has gone is a fact
 * about this consumer's tree that no verb can read.
 */
export function checkReport(result: HarnessCheckResult): string {
  const dead = result.lists.reduce(
    (total, list) => total + list.unmatched.length,
    0,
  );
  const lists = result.lists.filter((list) => list.unmatched.length > 0).length;

  return [
    `flume-harness check — ${result.repoRoot}`,
    "",
    `  read      ${result.declaration}`,
    `  tip       ${result.tip}`,
    "",
    ...result.lists.flatMap((list) => [
      listLine(list),
      ...list.unmatched.map((glob) => `      ${glob}`),
    ]),
    "",
    ...(dead === 0
      ? ["Every declared glob matched a tracked path at this tip."]
      : [
          `${dead} declared glob(s) across ${lists} list(s) matched no tracked path at`,
          `this tip — each a fact about the tree and not a malformed declaration: a`,
          `glob over paths still to come is sound, and a glob over paths that have`,
          `gone names what no frontier, locus, fence, channel or partition`,
          `set reaches any more. Nothing was refused and no phase was woken.`,
        ]),
    "",
  ].join("\n");
}
