import { rule } from "@dtmd/temper/claude-code";
import { direct, doc, orient, sectionOf } from "@dtmd/temper/patterns";

export const rule_code_navigation = rule({
  name: "code-navigation",
  satisfies: ["code-reading-tools"],
  prose: doc(
    sectionOf(
      "Code Navigation",
      sectionOf(
        "Tools, in order of preference",
        direct("1", `When navigating or reasoning about code, pick the tool that gives the right level of structural understanding:`),
        sectionOf(
          "1. LSP \u2014 symbol level",
          direct("2", `Use for:
- Finding all references to a function, type, or variable across the codebase.`),
          direct("3", `- Looking up a symbol's definition, signature, or surrounding scope.`),
          direct("4", `- Inspecting what an interface or type exposes (members, params, return type).`),
          direct("5", `- Spot-checking a single file's types without running the full \`pnpm tsc\`.`),
          orient("6", `LSP catches type-level breakage *during* exploration, before the build phase's \`tscGate\` reverts the commit. Use it as part of the inner loop, not just as a final check.`),
          orient("7", `Provided by the \`typescript-lsp\` plugin (already enabled in \`.claude/settings.json\`); requires \`typescript-language-server\` on PATH (globally installed — and under nvm a global install belongs to one node version, \`platform-facts.md\`, *nvm scopes global packages to one node version*).`),
        ),
        sectionOf(
          "2. ast-grep \u2014 structural pattern level",
          direct("8", `Use for:
- Code-shape searches that text grep can't express, e.g. \`ast-grep -p 'phase.handoff($R)'\` to find every handoff callsite regardless of variable naming.`),
          direct("9", `- Audits that span the codebase, e.g. \`ast-grep -p 'spawn($BIN, $ARGS, $OPTS)'\` to verify every spawn passes options structurally rather than positionally.`),
          direct("10", `- Multi-file pattern rewrites that LSP can't express as a single operation.`),
          orient("11", `Globally available as \`ast-grep\` when installed. Pattern syntax: https://ast-grep.github.io/guide/pattern-syntax.html.`),
        ),
        sectionOf(
          "3. Grep / Glob / Read \u2014 text level",
          direct("12", `Use for:
- Prose, markdown, YAML, JSON.`),
          direct("13", `- A single file you already know — LSP overhead exceeds value.`),
          direct("14", `- Initial orientation of an unknown repo, e.g. \`glob 'src/**/*.ts'\` + \`head\`.`),
        ),
      ),
      sectionOf(
        "When to skip LSP",
        direct("15", `The bar is: *would symbol-level understanding actually inform the next step?*`),
        direct("16", `- Editing a \`.md\` / \`.yml\` / \`.json\` file — no TS symbols.`),
        direct("17", `- Reading a specific known file end-to-end — Read suffices.`),
        direct("18", `- Looking for a literal string (a comment, an error message) — grep is faster.`),
        direct("19", `If you're navigating or modifying code and you'd lose information by treating it as text, reach for LSP first.`),
      ),
    ),
  ),
});
