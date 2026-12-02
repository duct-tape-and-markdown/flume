import { rule } from "@dtmd/temper/claude-code";
import { direct, doc, orient, sectionOf } from "@dtmd/temper/patterns";

const serves = "root/requirement/code-reading-tools";
// Each node restates the requirement its member satisfies: temper derives no
// default serves from the host (temper#87).
const say = (key: string, says: string) => direct(key, says, { serves });
const note = (key: string, says: string) => orient(key, says, { serves });

export const rule_code_navigation = rule({
  name: "code-navigation",
  satisfies: ["code-reading-tools"],
  prose: doc(
    sectionOf(
      "Code Navigation",
      sectionOf(
        "Tools, in order of preference",
        say("1", `When navigating or reasoning about code, pick the tool that gives the right level of structural understanding:`),
        sectionOf(
          "1. LSP \u2014 symbol level",
          say("2", `Use for:
- Finding all references to a function, type, or variable across the codebase.`),
          say("3", `- Looking up a symbol's definition, signature, or surrounding scope.`),
          say("4", `- Inspecting what an interface or type exposes (members, params, return type).`),
          say("5", `- Spot-checking a single file's types without running the full \`pnpm tsc\`.`),
          note("6", `LSP catches type-level breakage *during* exploration, before the build phase's \`tscGate\` reverts the commit. Use it as part of the inner loop, not just as a final check.`),
          note("7", `Provided by the \`typescript-lsp\` plugin (already enabled in \`.claude/settings.json\`); requires \`typescript-language-server\` on PATH (globally installed — and under nvm a global install belongs to one node version, \`platform-facts.md\`, *nvm scopes global packages to one node version*).`),
        ),
        sectionOf(
          "2. ast-grep \u2014 structural pattern level",
          say("8", `Use for:
- Code-shape searches that text grep can't express, e.g. \`ast-grep -p 'phase.handoff($R)'\` to find every handoff callsite regardless of variable naming.`),
          say("9", `- Audits that span the codebase, e.g. \`ast-grep -p 'spawn($BIN, $ARGS, $OPTS)'\` to verify every spawn passes options structurally rather than positionally.`),
          say("10", `- Multi-file pattern rewrites that LSP can't express as a single operation.`),
          note("11", `Globally available as \`ast-grep\` when installed. Pattern syntax: https://ast-grep.github.io/guide/pattern-syntax.html.`),
        ),
        sectionOf(
          "3. Grep / Glob / Read \u2014 text level",
          say("12", `Use for:
- Prose, markdown, YAML, JSON.`),
          say("13", `- A single file you already know — LSP overhead exceeds value.`),
          say("14", `- Initial orientation of an unknown repo, e.g. \`glob 'src/**/*.ts'\` + \`head\`.`),
        ),
      ),
      sectionOf(
        "When to skip LSP",
        say("15", `The bar is: *would symbol-level understanding actually inform the next step?*`),
        say("16", `- Editing a \`.md\` / \`.yml\` / \`.json\` file — no TS symbols.`),
        say("17", `- Reading a specific known file end-to-end — Read suffices.`),
        say("18", `- Looking for a literal string (a comment, an error message) — grep is faster.`),
        say("19", `If you're navigating or modifying code and you'd lose information by treating it as text, reach for LSP first.`),
      ),
    ),
  ),
});
