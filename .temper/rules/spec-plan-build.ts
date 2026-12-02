import { rule } from "@dtmd/temper/claude-code";
import { direct, doc, orient, sectionOf } from "@dtmd/temper/patterns";

const serves = "root/requirement/artifact-homes";
// Each node restates the requirement its member satisfies: temper derives no
// default serves from the host (temper#87).
const say = (key: string, says: string) => direct(key, says, { serves });
const note = (key: string, says: string) => orient(key, says, { serves });

export const rule_spec_plan_build = rule({
  name: "spec-plan-build",
  satisfies: ["artifact-homes"],
  prose: doc(
    sectionOf(
      "Spec \u2192 Plan \u2192 Build",
      note("1", `The writing pipeline flows forward. Each layer has one author and one artifact home. Reaching backward breaks the trust the next layer depends on.`),
      note("2", `| Layer | Artifact | Author | Phase | Commit prefix |
| ----- | -------- | ------ | ----- | ------------- |
| spec  | \`spec/**\` (topic files: loop, chain, prompt, pending, cli, jobs, worktrees, harness), \`.temper/**\` (the harness program, projected to \`CLAUDE.md\` and \`.claude/\`) | human | — | (any) |
| plan  | \`.flume/plan/{pending/,state/,questions/}\`; drains \`.flume/inbox/\`, \`.flume/plan/notes/\` | plan tick | \`plan:\` | \`plan:\` |
| inbox | \`.flume/inbox/<date>-<slug>.md\` — transient findings queue, one file each | external reviewers (humans; future review skills) | (any session) | (any) |
| notes | \`.flume/plan/notes/<TAG>.md\` — one file per entry, build's only cross-tick channel | build tick | \`build:\` | \`build:\` |
| code  | \`src/\`, \`harness/\`, \`tests/\`, \`bin/\`, \`examples/\`, \`docs/\`, \`vitest.config.ts\`, \`.env.example\`, \`.gitignore\`, \`package.json\`, \`pnpm-lock.yaml\`, \`tsconfig.json\`, \`README.md\`, \`LICENSE\`, \`CHANGELOG.md\`, \`.github/**\`, \`.flume/declaration.ts\` | build tick | \`build:\` | \`build:\` |`),
      say("3", `Harness commits use \`chore(flume):\`.`),
      sectionOf(
        "Directives",
        say("4", `- **\`spec/\` is the human's maintenance surface.** Autonomous flume phases (plan, build) never edit it — chain.ts writable-paths is the hard boundary. Interactive sessions edit \`spec/*.md\` under the human's direction, which may be a standing delegation (the operator's user-level posture), and name that direction in the commit body; the human is the author, the agent is the editor.`),
        say("5", `- **The ledger is derived, not authored.** Plan re-derives \`.flume/plan/pending/\` every tick from spec + questions + inbox + current src. Never hand-edit. Cross-tick context belongs in \`.flume/plan/questions/\`.`),
        say("6", `- **Open questions go in \`.flume/plan/questions/\`, one file each, not in the ledger.** If a candidate plan entry can't carry a clean \`per\` cite into the spec, it's a question for a human.`),
        say("7", `- **Records are one file each, and the directories are queues, not logs** (\`.flume/PROTOCOL.md\`, *Records: one file each*). External reviewers add a file under \`.flume/inbox/\`; a build tick writes its entry's note under \`.flume/plan/notes/\`; plan drains both every tick. Each record leaves by becoming a pending entry, an open question, or an accepted-debt line in the \`plan:\` commit body, and its file is deleted. Plan does NOT create records — its self-audit findings route directly to pending or a question file, with narrative in the commit body.`),
        say("8", `- **Build writes code; plan writes plan artifacts; humans write spec.** No layer reaches into another's lane. Cross-cutting fixes get filed as plan entries, not patched directly.`),
        say("9", `- **Pre-1.0 clean-slate posture on API changes.** Flume is pre-1.0. When a spec change implies an API or schema shape change, **edit the existing source in place** — no backwards-compat shims, no \`// removed\` markers for deleted code, no renamed-\`_\` placeholders for unused params. The runtime is recreated; that's the cost of moving fast. After 1.0, this directive flips.`),
        note("10", `**Why:** the pipeline only works when each layer trusts the upstream artifact. Build trusts plan trusts spec. If build edits plan artifacts (or plan edits spec), the agent re-discovers the same questions every tick and the trust collapses.`),
      ),
    ),
  ),
});
