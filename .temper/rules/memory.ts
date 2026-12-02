import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_memory = rule({
  name: "memory",
  satisfies: ["artifact-homes"],
  prose: file(import.meta.url, "./memory.md"),
});
