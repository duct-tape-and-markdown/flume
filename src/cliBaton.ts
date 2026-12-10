/**
 * The verbs whose whole effect is a marker under the state root and a
 * sentence about it — `flume wake`, `flume sleep`, `flume hold` and
 * `flume stop` (spec/cli.md, *Subcommand surface*).
 *
 * One file because that is one job: each takes no flags, writes one path, and
 * prints what it wrote — and, where another marker under the same root
 * decides what that write is worth, what stands beside it. `wake`, `sleep`
 * and `hold` are the same sequence under three names, so they are one
 * function with a table of what separates them
 * (`.claude/rules/engineering.md`, *A module is one job*) — a validation arm
 * added to one of them cannot go missing from the others.
 *
 * The file is the interface in every case: `touch <flumeDir>/awake/<phase>`,
 * `touch <flumeDir>/held/<phase>` and `touch <flumeDir>/stop` are equally the
 * mechanism (spec/loop.md, *Baton — presence wakes, absence hibernates*;
 * *Graceful stop — the stop flag*). These verbs are discoverability plus a
 * printed statement.
 */

import { Baton } from "./Baton.js";
import { usageRefusal } from "./cliArgs.js";
import { loadChainForObservation } from "./cliChainLoad.js";
import { operatorLog } from "./cliLog.js";
import { standingStopClause } from "./cliStopFlag.js";
import type { FlumePaths } from "./flumeApi.js";
import { stopFlagPath } from "./paths.js";
import {
  mkdirUnderStateRoot,
  writeFileUnderStateRoot,
} from "./stateRootAccess.js";

/**
 * The mutating verbs' best-effort chain load: a missing or broken chain must
 * never block the marker mutation — there is nothing to validate the phase
 * name against. Only a chain that loads *successfully* and does not declare
 * `phase` among its `chain.phases` refuses. Reached with `configDir`,
 * which `FLUME_CONFIG_DIR` alone relocates, so the chain this validates
 * against is the same one `status` and `tick` load.
 *
 * Not merely mirroring `status`'s pattern — taking it: the same shared load
 * (`loadChainForObservation`, src/cliChainLoad.ts) both observational
 * surfaces use, so a chain that throws is named on stderr here too rather
 * than swallowed by a second bare catch beside it
 * (`.claude/rules/engineering.md`, "The fix lands at the mechanism"). The
 * cost these verbs pay is its own — not a rebased pending count, but a
 * phase name nothing checked.
 */
async function chainRefusesPhase(
  paths: FlumePaths,
  surface: string,
  phase: string,
): Promise<boolean> {
  const { chain } = await loadChainForObservation(
    paths,
    surface,
    `proceeding without phase validation — '${phase}' is taken on trust, so ` +
      `a typo lands a marker no phase will ever read.`,
  );
  if (!chain) return false;
  return !chain.phases.some((p) => p.name === phase);
}

/**
 * One of `wake`, `sleep` and `hold`: the word for what it did, and the
 * mutation itself — handed the state root beside the baton, because what the
 * clauses report is not always a marker this row moved.
 *
 * The clauses are the sentence's tail, in the order they are spoken, and the
 * empty list is the honest silence: nothing stood beside what the operator
 * typed, so there is nothing to add to it.
 */
interface BatonMutationRow {
  /** The verb's own word for what it did — `woke`, `slept`, `held`. */
  readonly said: string;
  /** Move the markers; answer what the sentence says past the verb's word. */
  readonly apply: (baton: Baton, phase: string, flumeDir: string) => string[];
  /**
   * What this row does with a name the loaded chain does not declare: the
   * clauses of a sentence it can still speak, or `undefined` when the name
   * is an unknown phase for this verb.
   *
   * `wake` and `hold` would each write a marker no phase reads, so there is
   * no sentence to speak and the name is refused. `sleep` removes one — and
   * removing a marker cannot create one — so where a flag stands it is the
   * remedy the corpus names for an orphaned baton (`spec/loop.md`,
   * *Terminal misconfiguration — the orphaned baton*), which is why the row
   * is asked ahead of the refusal rather than behind it: a verb that refused
   * the name first would leave that remedy to a hand `rm` under the state
   * root. Over a root where no flag stands there is nothing to remedy and
   * the name is an unknown phase for `sleep` too.
   */
  readonly undeclared: (baton: Baton, phase: string) => string[] | undefined;
}

/**
 * What a sentence about a phase the loaded chain does not declare says,
 * spelled once: the refusal `wake` and `hold` print and the clause `sleep`
 * prints beside the flag it removed are the same statement under two
 * dispositions (`.claude/rules/engineering.md`, *The fix lands at the
 * mechanism*).
 */
function undeclaredPhrase(phase: string): string {
  return `'${phase}' is not a phase this chain declares`;
}

/**
 * What separates `wake`, `sleep` and `hold`: the markers the verb moves, the
 * word for what it did, and — where it moved a second marker the operator did
 * not name, or where something already standing decides what the move it did
 * name is worth — the clauses that say so.
 *
 * `hold` is a row here and not a fourth spelling: the usage read, the chain
 * validation and the printed sentence are the same sequence for all three
 * (`.claude/rules/engineering.md`, *A module is one job*).
 *
 * The clauses are what make these verbs each other's undo readable. Two
 * markers decide one phase — the flag under `awake/` and the hold under
 * `held/` — and the verb that stands one up puts the other down, so a
 * sentence naming only the marker the operator typed leaves the other move
 * unreported.
 */
const BATON_MUTATIONS: Record<"wake" | "sleep" | "hold", BatonMutationRow> = {
  wake: {
    said: "woke",
    apply: (baton: Baton, phase: string, flumeDir: string): string[] => {
      // Read before the clear, because the clause states what *this* call
      // changed: `flume wake <phase>` removes the hold, wakes the phase and
      // says it did (`spec/loop.md`, *Baton — presence wakes, absence
      // hibernates*), and a wake over an unheld phase has nothing to say
      // about a hold.
      const wasHeld = baton.isHeld(phase);
      // The hold goes down first and the flag up second, so no instant has
      // this phase carrying a flag under a standing hold. That state is one
      // the pick and the handoff's wake filter already decline — a handoff
      // whose own check lost the race with a marker write, `Baton.hold`
      // (`src/Baton.ts`) — and a verb that produced it on purpose would be
      // asking those readers to distinguish a race from an operator's
      // intent. The gap this order leaves instead is a phase
      // neither held nor awake, which every reader of the baton already
      // spells "nothing to run".
      if (wasHeld) baton.unhold(phase);
      baton.wake(phase);
      // The flag this verb just stood up is a claim about what runs next, and
      // a standing stop flag is the state that decides what that claim is
      // worth: the next `loop` refuses over it (`spec/loop.md`, *Graceful
      // stop — the stop flag*), so a wake that printed its own move alone
      // sends the operator away believing the phase is scheduled. The engine
      // reads that file on the next run either way — reporting it here is
      // handing over a fact it already holds rather than leaving the operator
      // to go looking (`.claude/rules/engineering.md`, *A fact the engine
      // holds is reported, never rediscovered*).
      //
      // `wake`'s alone among the three rows, and not a suffix the table
      // shares: `sleep` and `hold` claim nothing a pending stop contradicts —
      // a phase they put down stays down whether a run starts or not — so the
      // clause would be noise on a line about a marker going away.
      const stop = standingStopClause("wake", flumeDir);
      return [
        ...(wasHeld ? ["hold cleared"] : []),
        ...(stop !== undefined ? [stop] : []),
      ];
    },
    undeclared: () => undefined,
  },
  sleep: {
    said: "slept",
    apply: (baton: Baton, phase: string): string[] => {
      baton.sleep(phase);
      return [];
    },
    undeclared: (baton: Baton, phase: string): string[] | undefined => {
      // The flag is read before the refusal is spoken, because this is the
      // one case where the verb has work to do over a name the chain no
      // longer declares: a phase dropped from the chain with its flag still
      // standing is the orphaned baton, which terminates every loop until
      // the flag goes. The hold marker is not read here — the ruling names
      // the flag, and a hold wakes nothing for a loop to trip over.
      if (!baton.isAwake(phase)) return undefined;
      baton.sleep(phase);
      return [undeclaredPhrase(phase)];
    },
  },
  hold: {
    said: "held",
    apply: (baton: Baton, phase: string): string[] => {
      const wasAwake = baton.isAwake(phase);
      // Marker first, flag second, for the reason `Baton.hold`
      // (`src/Baton.ts`) states: no window leaves the phase pickable with the
      // operator's intent recorded nowhere.
      baton.hold(phase);
      baton.sleep(phase);
      return wasAwake ? ["awake flag cleared"] : [];
    },
    undeclared: () => undefined,
  },
};

/** Which marker mutation a call of {@link batonVerb} performs. */
type BatonMutation = keyof typeof BATON_MUTATIONS;

/**
 * `flume wake <phase>`, `flume sleep <phase>` and `flume hold <phase>`:
 * exactly one positional, the phase put to the chain where one loads, then
 * the markers, then the sentence naming every marker this call moved.
 *
 * A name the chain loaded and does not declare is handed to the row rather
 * than refused ahead of it, because one of the three has work to do over
 * such a name: the row that declines it is the unknown phase the refusal
 * names, and the row that answers clauses has already moved its markers and
 * speaks the same sentence any other call does.
 */
export async function batonVerb(
  paths: FlumePaths,
  rest: string[],
  mutation: BatonMutation,
): Promise<number> {
  const phase = rest[0];
  if (!phase || rest.length > 1) {
    // The words past the one positional are what the refusal names — not the
    // phase, which is the word this verb does take (`usageRefusal`,
    // `src/cliArgs.ts`). With no phase at all there is nothing to name and
    // the line stands alone.
    operatorLog.error(
      usageRefusal(`usage: flume ${mutation} <phase>`, rest.slice(1)),
    );
    return 2;
  }
  const { apply, said, undeclared } = BATON_MUTATIONS[mutation];
  // Constructing the baton reads nothing and creates nothing (`Baton`,
  // `src/Baton.ts`), so the one instance serves whichever leg below runs.
  const baton = new Baton(paths.flumeDir);
  const also = (await chainRefusesPhase(paths, mutation, phase))
    ? undeclared(baton, phase)
    : apply(baton, phase, paths.flumeDir);
  if (also === undefined) {
    operatorLog.error(
      `[flume] ${mutation} refuses: ${undeclaredPhrase(phase)}`,
    );
    return 2;
  }
  // One sentence however many clauses the row answered with: the verb's own
  // move, then everything it has to add about what stands beside it, in the
  // order the row spoke them.
  console.log(
    also.length === 0
      ? `${said} ${phase}`
      : `${said} ${phase} — ${also.join("; ")}`,
  );
  return 0;
}

/** `flume stop` — the stop flag written, and what it will do said outright. */
export function stopVerb(paths: FlumePaths, rest: string[]): number {
  const { flumeDir } = paths;
  // `stop` consumes no positionals (spec/cli.md "Subcommand surface") — a
  // stray trailing arg is refused before the flag write below, not run as
  // something other than what the operator typed.
  if (rest.length > 0) {
    operatorLog.error(usageRefusal("usage: flume stop", rest));
    return 2;
  }
  // spec/loop.md "Graceful stop — the stop flag": the file is the
  // mechanism, this verb is discoverability plus a printed statement —
  // `touch <flumeDir>/stop` is equally the interface. Idempotent: always
  // (re)write the same empty file and print the same fixed statement,
  // never conditioned on whether a supervisor happens to be live right
  // now (that liveness-conditioned phrasing is `status`'s stop-flag line).
  const stopPath = stopFlagPath(flumeDir);
  // The other raw `mkdir` under the resolved root, through the one refusal
  // the baton's goes through: a root the seam in `src/cli.ts` found absent is
  // made here, and one it cannot make is this verb's `EX_IOERR` rather than a
  // raw stack, without a second spelling of the report
  // (`.claude/rules/engineering.md`, *The fix lands at the mechanism*).
  // The flag write beside it goes through the same refusal for the same
  // reason: a directory standing at `<flumeDir>/stop` walks past the mkdir
  // and fails the write, and this verb's whole effect is that one leaf.
  mkdirUnderStateRoot(flumeDir, "the root itself", flumeDir);
  writeFileUnderStateRoot(flumeDir, "the stop flag", stopPath, "");
  console.log(
    `[flume] wrote ${stopPath}: a live supervisor finishes its in-flight ` +
      "tick and ends the run; the next `loop` refuses to start until the " +
      "flag is removed.",
  );
  return 0;
}
