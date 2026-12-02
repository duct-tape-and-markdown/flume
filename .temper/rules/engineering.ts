import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_engineering = rule({
  name: "engineering",
  paths: ["src/**","harness/**","tests/**","bin/**","scripts/**","examples/**","docs/**","README.md",".flume/chain.ts"],
  prose: file(import.meta.url, "./engineering.md"),
});
