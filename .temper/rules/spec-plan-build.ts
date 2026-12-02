import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_spec_plan_build = rule({
  name: "spec-plan-build",
  satisfies: ["artifact-homes"],
  prose: file(import.meta.url, "./spec-plan-build.md"),
});
