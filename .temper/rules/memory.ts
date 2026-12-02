import { rule } from "@dtmd/temper/claude-code";
import { direct, doc, orient, sectionOf } from "@dtmd/temper/patterns";

const serves = "root/requirement/artifact-homes";
// Each node restates the requirement its member satisfies: temper derives no
// default serves from the host (temper#87).
const say = (key: string, says: string) => direct(key, says, { serves });
const note = (key: string, says: string) => orient(key, says, { serves });

export const rule_memory = rule({
  name: "memory",
  satisfies: ["artifact-homes"],
  prose: doc(
    sectionOf(
      "Memory",
      say("1", `**Everything a tick needs lives in this repo. Auto-memory is disabled (\`autoMemoryEnabled: false\` in \`.claude/settings.json\`).**`),
      sectionOf(
        "Why",
        note("2", `Flume ticks run autonomously via \`claude -p\`. Each iteration is a fresh process. Invisible memory saved at \`~/.claude/projects/.../memory/\` is by-user, not by-project, and the loops have no special access to it. If knowledge isn't in the repo, the agent re-discovers it every iteration and the user can't see what's accumulating.`),
      ),
      sectionOf(
        "What lives in the repo",
        note("3", `| What                                            | Where                       |
| ----------------------------------------------- | --------------------------- |
| Project posture, non-negotiables, pointers      | \`CLAUDE.md\`                 |
| Operational rules (collaboration, memory, ...)  | \`.claude/rules/*.md\`        |
| Inter-phase project conventions                 | \`.flume/PROTOCOL.md\`        |
| This repo's harness declaration (fence, runner, gates, agents) | \`.flume/declaration.ts\` |
| The harness package (slices, prompts, judges, gates, records) | \`harness/\`, \`spec/harness.md\` |
| Active plan + declared plan state               | \`.flume/plan/*\`             |
| Findings inbox (transient queue, one file each) | \`.flume/inbox/\`             |
| Build notes to plan (one file per entry tag)    | \`.flume/plan/notes/\`        |
| Engine contract, by topic                       | \`spec/*.md\`                 |
| Longer-range design intent                      | \`docs/INTENT.md\`            |`),
        say("4", `When a build tick learns something the next plan tick should know about (debt observed, surprising pattern, blocker), it writes a note at \`.flume/plan/notes/<TAG>.md\` — one file per entry, so parallel ticks never collide (\`.flume/PROTOCOL.md\`, *Records: one file each*). \`questions/\` is one file per question, drained by plan; any session may add one.`),
      ),
      sectionOf(
        "Don't",
        say("5", `- Don't write to \`~/.claude/projects/.../memory/\`.`),
        say("6", `- Don't read from there expecting context — none should exist; if any does, it's stale.`),
        say("7", `- Don't fall back to auto-memory "just in case." Add a file under \`.temper/rules/\` (projected to \`.claude/rules/\`), capture in \`spec/*.md\` (human-edited), or leave a record (\`.flume/inbox/\` from a session, \`.flume/plan/notes/<TAG>.md\` from a build tick) instead.`),
      ),
    ),
  ),
});
