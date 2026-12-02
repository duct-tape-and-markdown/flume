import { file, text, rule } from "@dtmd/temper/claude-code";

export const rule_platform_facts = rule({
  name: "platform-facts",
  paths: ["src/**","harness/**","tests/**","bin/**","scripts/**","examples/**",".flume/chain.ts"],
  prose: file(import.meta.url, "./platform-facts.md"),
});
