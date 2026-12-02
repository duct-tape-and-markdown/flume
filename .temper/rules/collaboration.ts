import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_collaboration = rule({
  name: "collaboration",
  satisfies: ["pushback"],
  prose: file(import.meta.url, "./collaboration.md"),
});
