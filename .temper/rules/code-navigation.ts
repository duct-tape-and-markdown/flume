import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_code_navigation = rule({
  name: "code-navigation",
  prose: file(import.meta.url, "./code-navigation.md"),
});
