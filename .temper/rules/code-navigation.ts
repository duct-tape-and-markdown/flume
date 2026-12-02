import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_code_navigation = rule({
  name: "code-navigation",
  satisfies: ["code-reading-tools"],
  prose: file(import.meta.url, "./code-navigation.md"),
});
