import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_engine_boundary = rule({
  name: "engine-boundary",
  satisfies: ["engine-scope"],
  prose: file(import.meta.url, "./engine-boundary.md"),
});
