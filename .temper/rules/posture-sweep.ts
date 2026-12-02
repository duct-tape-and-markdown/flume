import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_posture_sweep = rule({
  name: "posture-sweep",
  satisfies: ["sweep-lenses"],
  prose: file(import.meta.url, "./posture-sweep.md"),
});
