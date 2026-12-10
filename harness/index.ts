/**
 * Public surface for the harness package — flume's opinion about how to run
 * the engine, shipped beside it (`spec/harness.md`). A consumer imports from
 * here; `src/` never imports anything under this directory.
 */

export type {
  Lane,
  LaneCoverage,
  NamedResult,
  RunResult,
  Runner,
  RunnerContext,
  RunnerFactory,
  TestFailure,
} from "./runner.ts";

export {
  statesConfiguration,
  type RailStatement,
  type RailStatementValue,
} from "./railStatement.ts";

export {
  resolveVitest,
  vitestRunner,
  type VitestInvocation,
  type VitestRunnerOptions,
} from "./vitestRunner.ts";

export {
  scriptRunner,
  type ScriptReader,
  type ScriptReport,
  type ScriptRunnerOptions,
  type ScriptVerdicts,
} from "./scriptRunner.ts";

export {
  judgeNamedLines,
  type JudgeOutcome,
  type JudgeRequest,
  type JudgeSpan,
  type JudgeVerdict,
  type LineLane,
  type LineState,
  type LineVerdict,
} from "./judge.ts";

export { consumerIgnores } from "./ignores.ts";


export {
  checkReport,
  harnessCheck,
  type CheckedGlobList,
  type HarnessCheckOptions,
  type HarnessCheckResult,
} from "./check.ts";

export {
  DEFAULT_STATE_ROOT,
  harnessInit,
  protocolTemplatePath,
  type DependencyOutcome,
  type HarnessInitOptions,
  type HarnessInitResult,
  type PlanStateOutcome,
  type ProvisioningOutcome,
} from "./init.ts";

export {
  harnessChain,
  type HarnessChainOptions,
} from "./chain.ts";

export { type CiTitleReader } from "./ci.ts";

export {
  DeclarationSchema,
  parseDeclaration,
  type Declaration,
  type DeclarationInput,
  type HarnessPhase,
  type PlanSlice,
} from "./declaration.ts";

export {
  defaultHandoff,
  defaultRefusesEntry,
  resolveHandoff,
  type Handoff,
  type HandoffSlice,
  type InboxOnTip,
  type ResolveHandoffOptions,
  type SliceWindow,
} from "./handoff.ts";

export {
  CONTRACT_TOUCHING_FIELD,
  ENTRY_CAPS,
  EntryFieldRemovalError,
  GOAL_RANK_FIELD,
  entryExtension,
  type ExtensionContext,
  type LaneTest,
} from "./entryExtension.ts";

export {
  citeLocus,
  resolveCite,
  resolveCiteSync,
  type AtRefReader,
  type Cite,
  type CiteLocus,
  type CiteVerdict,
  type SectionResolver,
} from "./citeResolver.ts";

export {
  continuingNotePath,
  continuingNotesDir,
  noteGlobs,
  notePath,
  notePaths,
  notesDir,
  parkedNotePath,
  planStatePath,
  recordDirs,
} from "./layout.ts";

export {
  PLAN_STATE_SCHEMAS,
  readPlanState,
  writePlanState,
  type PlanStateOf,
  type PlanStateWriteOf,
} from "./planState.ts";

export {
  harnessGates,
  type GateEngine,
  type HarnessGatesOptions,
} from "./gates.ts";

export {
  putDownPredicate,
  type PutDownKind,
  type PutDownPredicate,
  type PutDownSpan,
} from "./putDown.ts";

export {
  BUILD_PROMPT_DATA_KEYS,
  PLAN_SLICE_PROMPT_DATA_KEYS,
  PLAN_SLICE_PROMPT_SPAN_KEYS,
  PROMPT_NAMES,
  SHARED_PROMPT_DATA_KEYS,
  buildPromptArgs,
  planSlicePromptArgs,
  promptPath,
  sharedPromptArgs,
  type BuildPromptArg,
  type BuildPromptArgsInput,
  type BuildTickContext,
  type PlanSlicePromptArg,
  type PlanSliceSpanArg,
  type PromptName,
  type SharedPromptArg,
  type SharedPromptArgsInput,
} from "./prompts.ts";

export {
  RECORD_MAX_BYTES,
  checkoutRecords,
  inboxPending,
  recordFiles,
  recordsPending,
  tipRecords,
  type RecordTree,
} from "./records.ts";

export {
  WINDOW_LINE_BUDGET,
  type PlanSliceWindow,
  type PlanSliceWindowsOptions,
  type WindowContext,
} from "./sliceWindow.ts";

export { planSliceWindows } from "./windows.ts";
