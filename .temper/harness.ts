import { clause, count, harness, input, requirement, telemetry } from "@dtmd/temper";
import { admission, defaultPatterns, intentTrace, vocabularyContracts } from "@dtmd/temper/patterns";
import { installed_plugin_typescript_lsp_claude_plugins_official } from "./installed-plugin/typescript-lsp@claude-plugins-official.ts";
import { memory_CLAUDE } from "./memory/CLAUDE.ts";
import { rule_code_navigation } from "./rules/code-navigation.ts";
import { rule_collaboration } from "./rules/collaboration.ts";
import { rule_engine_boundary } from "./rules/engine-boundary.ts";
import { flume, playbook_engineering, vitest } from "./playbooks/engineering.ts";
import { rule_memory } from "./rules/memory.ts";
import { playbook_engineering_patterns } from "./playbooks/engineering-patterns.ts";
import { playbook_platform_facts } from "./playbooks/platform-facts.ts";
import { rule_posture_sweep } from "./rules/posture-sweep.ts";
import { rule_spec_plan_build } from "./rules/spec-plan-build.ts";
import { rule_spec_writing } from "./rules/spec-writing.ts";
import { settings_settings } from "./settings/settings.ts";

const base = defaultPatterns({ typecheck: { project: input(import.meta.url, "./tsconfig.json") } });

export default harness({
  ...base,
  // The guard refuses a hand edit to a projection (exit 2): warn mode's
  // PreToolUse stdout never reaches the model, so only a deny does. The same
  // mode makes a stale input fingerprint (`root.fresh`) a blocking error on
  // every Bash call: a build edit to a file a check holds an invariant in
  // stales the lock, and an operator re-verifies the claim and re-emits.
  mode: "block",
  // Every body is typed under temper's admission: memory orients and directs, a rule adds
  // the summary of what its topics hold, and only a topic holds invariants and facts. An
  // untyped span, or a node in a host that does not admit it, refuses at emit.
  admit: admission(),
  // An invariant held by nothing reports at check rather than passing in silence, and so
  // do a fact typed unverified and a directive or invariant that serves no requirement.
  // `reviewRemainder` stays unbound: the SessionStart reporter injects every advisory into
  // every session and tick, and a principle held by review on purpose is no finding a tick
  // can act on. Its holder is on its page and in the lock.
  expect: [...vocabularyContracts, ...intentTrace],
  // What this harness must provide, one domain each. Every member below states
  // the domain it fills, so `check` reports a domain left with no member, and
  // `temper explain <name>` names what fills it.
  require: {
    "project-orientation": {
      prose: "what this repository is, where its source of truth lives, and the commands that typecheck, test and run it",
      required: true,
    },
    "artifact-homes": {
      prose: "which artifact belongs to which layer (spec, plan, inbox, notes, code), who writes each, and why everything a session needs is kept in this repository rather than in per-user memory",
      required: true,
    },
    "pushback": {
      prose: "how a session and an autonomous phase each handle a gap in the spec, an uncited claim about a tool, or a complicated solution, and which register each kind of artifact is written in",
      required: true,
    },
    "engine-scope": {
      prose: "what belongs in the generic engine and what belongs to one chain's configuration, and how a finding is routed between them",
      required: true,
    },
    // Exactly one: the standards are one rule, and the sweep reads that rule as its
    // posture page. A second member filling this requirement is a second home for the
    // standards, or a member claiming a job it does not do.
    "engineering-posture": {
      prose: "the shape code in this repository must take: each rule stated in one line, with its full reasoning reachable on demand",
      clauses: [clause(count({ min: 1, max: 1 }), { severity: "required" })],
    },
    "code-practice": {
      prose: "how a test, a code comment, a schema field, a write-back of a state file, a capped list or a new gate is actually written here: the practices beneath the engineering standards, each pointing at the standard it serves and restating none",
      required: true,
    },
    "platform-knowledge": {
      prose: "facts about the toolchain and the host OS that this project has already paid to learn, each with its source and what to do instead",
      required: true,
    },
    "spec-form": {
      prose: "what a sentence in the spec corpus may name, and how a spec edit keeps its citations resolvable",
      required: true,
    },
    "sweep-lenses": {
      prose: "the lenses the posture sweep reads every neighborhood of code through, beyond the posture pages' own sections",
      required: true,
    },
    "code-reading-tools": {
      prose: "which instrument to reach for when reading code — symbol-level, structural or text — and the language server that provides the first",
      required: true,
    },
    // Whether the posture reaches the model: a tick carries a rule only if its
    // rule loads, and reaches a topic only if a skill is invoked, by the model
    // or by a person typing its slash command. The tap records those loads to
    // a field record (`.temper/tap.jsonl`), so that is read rather than
    // measured once by hand. Judged from the record, never by check, so it
    // is advisory: nothing satisfies it. A session in a linked worktree, a
    // tick's included, appends to the primary checkout's record marked by its
    // population, so the record outlives the worktree that wrote it.
    "context-arrives": requirement({
      prose:
        "every always-on and path-scoped rule this harness declares should reach the model when its trigger fires, and each playbook's skill should be reachable from its description",
      verifier: telemetry(["InstructionsLoaded", "SkillInvoked", "UserPromptExpansion", "Compaction"]),
      required: false,
    }),
  },
  members: [...base.members, vitest, flume, installed_plugin_typescript_lsp_claude_plugins_official, memory_CLAUDE, rule_code_navigation, rule_collaboration, rule_engine_boundary, ...playbook_engineering.members, ...playbook_engineering_patterns.members, rule_memory, ...playbook_platform_facts.members, rule_posture_sweep, rule_spec_plan_build, rule_spec_writing, settings_settings],
});
