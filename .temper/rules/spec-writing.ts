import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_spec_writing = rule({
  name: "spec-writing",
  satisfies: ["spec-form"],
  paths: ["spec/**"],
  prose: file(import.meta.url, "./spec-writing.md"),
});
