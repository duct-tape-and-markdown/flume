import { harness, input } from "@dtmd/temper";
import { defaultPatterns } from "@dtmd/temper/patterns";
import { installed_plugin_typescript_lsp_claude_plugins_official } from "./installed-plugin/typescript-lsp@claude-plugins-official.ts";
import { memory_CLAUDE } from "./memory/CLAUDE.ts";
import { rule_code_navigation } from "./rules/code-navigation.ts";
import { rule_collaboration } from "./rules/collaboration.ts";
import { rule_engine_boundary } from "./rules/engine-boundary.ts";
import { playbook_engineering } from "./playbooks/engineering.ts";
import { rule_memory } from "./rules/memory.ts";
import { playbook_platform_facts } from "./playbooks/platform-facts.ts";
import { rule_posture_sweep } from "./rules/posture-sweep.ts";
import { rule_spec_plan_build } from "./rules/spec-plan-build.ts";
import { rule_spec_writing } from "./rules/spec-writing.ts";
import { settings_settings } from "./settings/settings.ts";

const base = defaultPatterns({ typecheck: { project: input(import.meta.url, "./tsconfig.json") } });

export default harness({
  ...base,
  // The guard refuses a hand edit to a projection (exit 2): warn mode's
  // PreToolUse stdout never reaches the model, so only a deny does.
  mode: "block",
  members: [...base.members, installed_plugin_typescript_lsp_claude_plugins_official, memory_CLAUDE, rule_code_navigation, rule_collaboration, rule_engine_boundary, ...playbook_engineering.members, rule_memory, ...playbook_platform_facts.members, rule_posture_sweep, rule_spec_plan_build, rule_spec_writing, settings_settings],
});
