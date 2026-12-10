/**
 * The `flume-harness` help page — the job `src/cliHelp.ts` holds for the
 * engine's verbs, held here for the harness package's own bin
 * (`spec/cli.md`, *Distribution*).
 *
 * Its own module rather than a literal beside the argv half, for the reason
 * the engine's page has one: `cli.ts` runs its `main` at import, so a page
 * spelled there is the one shipped surface no suite may import to read
 * (`.claude/rules/engineering.md`, *A module is one job*). Here it is a
 * value, and the scan that reads every help page this package prints reads
 * this one on the same terms as the engine's.
 */

import { CHAIN_MODULE_NAME } from "../src/paths.ts";

import { DEFAULT_STATE_ROOT } from "./init.ts";
import { DECLARATION_REL, protocolPath } from "./layout.ts";

/**
 * The whole page `flume-harness --help` prints, and the trailer both of the
 * command line's usage refusals print under their own first line.
 *
 * Every name it states for a file flume's own tables own comes off that owner
 * rather than being spelled beside it (`.claude/rules/engineering.md`,
 * *Derived state is computed, never restated beside its source*): the layout
 * for a path under the state root, and the engine's own name for the chain
 * module, stated bare because the sentence has already named the directory
 * everything it lists is written into. A page advertising a path `init`
 * stopped writing is a pointer that reads as current.
 */
export const HARNESS_HELP = `flume-harness — adopt flume's harness package in this repository, and read what the declaration it leaves draws.

Usage: flume-harness <command>

Commands:
  init                Write the declaration skeleton, the ${CHAIN_MODULE_NAME} that
                      applies the package's factory to it, the package.json
                      scoping both as ESM, the state root, the runtime
                      ignore lines and ${protocolPath(DEFAULT_STATE_ROOT)} into
                      the current directory, and declare the package in its
                      package.json.
                      Refuses if ${DEFAULT_STATE_ROOT}/ is already there.
  check               Read ${DEFAULT_STATE_ROOT}/${DECLARATION_REL} against the tracked paths
                      at this repository's tip and report every declared
                      glob list that drew nothing — the spec locus, the
                      fence, build's entry channel, the supervisor's
                      partition-ignore list, and the sweep's domain and
                      posture pages.
                      Refuses nothing and wakes nothing: a glob matching no
                      tracked path is a fact about the tree, and a slice
                      whose every glob is dead is the one case no plan
                      window reports.

Options:
  -h, --help          Print this message.
`;
