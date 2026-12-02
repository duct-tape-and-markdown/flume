import { memory } from "@dtmd/temper/claude-code";
import { direct, doc, orient, sectionOf } from "@dtmd/temper/patterns";

const serves = "root/requirement/project-orientation";
// Each node restates the requirement its member satisfies: temper derives no
// default serves from the host (temper#87).
const say = (key: string, says: string) => direct(key, says, { serves });
const note = (key: string, says: string) => orient(key, says, { serves });

export const memory_CLAUDE = memory({
  name: "CLAUDE",
  satisfies: ["project-orientation"],
  prose: doc(
    sectionOf(
      "Flume",
      sectionOf(
        "Identity",
        note("1", `- Project: Flume — a disciplined harness for AI-derivation pipelines. Disk-is-truth, stateless ticks, structured handoff. Each tick is one phase × one agent invocation = one commit (or zero). The harness enforces output shape, capability scoping, validation gates, and baton mechanics; prompts say what the agent produces, not what discipline to remember.`),
      ),
      sectionOf(
        "Source of truth",
        say("2", `**Read the spec corpus first** — \`spec/*.md\`. One file per topic (\`loop\`, \`chain\`, \`prompt\`, \`pending\`, \`cli\`, \`worktrees\`, \`harness\`, and \`jobs\`, which holds the runtime ignore set until its citations move), each describing what flume *is*, present tense. Not release targets: the corpus states current truth and the ship target together, so a section that no longer matches \`src/\` is a defect in one of them. What a spec sentence may name is governed by **.claude/rules/spec-writing.md**: behavior and public surface, never \`src/\` paths, line numbers, or internal helpers. Plan derives against whatever changed in \`spec/\` since its derive stamp. \`docs/INTENT.md\` carries the longer-range design intent; historical material lives in \`docs/\`.`),
        say("3", `This is flume operating on flume: \`.flume/chain.ts\` is the harness package's factory (\`../harness/\`, \`spec/harness.md\`) applied to this repo's \`.flume/declaration.ts\`, and both import the runtime from \`../src/\` (this repo), never the published package. A breaking runtime change updates \`harness/\` in the same commit; a behavior this repo wants lives in \`harness/\`, where every consumer gets it, never in \`.flume/\` alone.`),
      ),
      sectionOf(
        "Tech Stack",
        note("4", `- Node 22, TypeScript (strict, \`exactOptionalPropertyTypes\`), pnpm`),
        say("5", `- Test: vitest`),
        say("6", `- Runtime deps: \`tsx\` (loads chain.ts), \`zod\` (PendingSchema validation)`),
        say("7", `Stack-specific conventions belong in \`.temper/rules/<area>.ts\` (projected to \`.claude/rules/\`) and should be path-scoped where possible.
**.claude/rules/platform-facts.md** is the home for facts about the toolchain and host OS — a pnpm behavior, a git limit, a Node constraint, a measured platform failure. Each is external, so no test pins it and no type holds it; a code comment carrying one is a copy the harness should own instead, seen only by an agent that already opened that file. The page is path-scoped, and a scoped rule loads when a matching file is Read, never on a Grep or Glob hit (measured, Claude Code 2.1.332): read it before writing code that spawns a process, composes a path, or provisions a worktree.`),
      ),
      sectionOf(
        "Workflow: Flume",
        say("8", `Four autonomous phases — three plan slices (\`plan-inbox\`, \`plan-derive\`, \`plan-sweep\`, one job each) and build — all from the harness package (\`harness/\`): its prompts, judges, gates, records and plan state. This repo declares its environment in \`.flume/declaration.ts\`; \`.flume/chain.ts\` applies the factory to it. Runtime is local (\`src/\`, not a pnpm dep). Run via \`pnpm flume\` (a script that runs \`src/cli.ts\` under tsx; the \`bin/\` entries exec the published \`dist/\` build and are not for this repo) (subcommands: \`tick\`, \`loop\`, \`status\`, \`wake\`, \`sleep\`). Plan output is structured JSON at \`.flume/plan/pending.json\`; plan state at \`.flume/plan/state/<slice>.json\`; prose at \`.flume/plan/questions/\`. State on disk; each tick is a fresh \`claude -p\`. Loops are autonomous — no slash command invokes them.`),
        note("9", `Project conventions for the chain live in \`.flume/PROTOCOL.md\`.`),
        say("10", `**A session that runs the loop operates it.** A loop launched from an agent session's shell is that session's to run: it reads a stop, removes \`.flume/stop\`, wakes phases and relaunches as its own acts, and reports what it did. It never hands those steps back to the human.`),
        say("11", `**Pushback is the point.** Never silently fill product/UX gaps — challenge them. See .claude/rules/collaboration.md.`),
      ),
      sectionOf(
        "Common Commands",
        note("12", `- \`pnpm tsc --noEmit\` — typecheck`),
        say("13", `- \`pnpm test\` — vitest`),
        say("14", `- \`pnpm flume status\` — baton state`),
        say("15", `- \`pnpm flume tick\` — one tick of whichever phase is awake`),
        say("16", `- \`pnpm flume loop\` — autonomous loop until hibernation`),
      ),
      sectionOf(
        "Release cut",
        say("17", `Mine the draft (\`node scripts/build-changelog.mjs\`), curate into CHANGELOG,
bump \`package.json\`, \`pnpm run smoke:install\`, commit \`chore(release): cut
X.Y.Z\`, tag \`vX.Y.Z\`, push with the tag. **The tag push publishes** — the
release workflow under \`.github/workflows/\` publishes under the repo's
\`NPM_TOKEN\` secret and smokes the registry install (\`spec/cli.md\`,
*Versioning policy*); watch that run, and the cut is done when it is green.
**Manual fallback only:** the same token lives in \`.env\` (gitignored) as
\`NPM_TOKEN\` — never ask the operator for it — and
\`. ./.env && env "npm_config_//registry.npmjs.org/:_authToken=$NPM_TOKEN" npm publish --access public\`
publishes by hand. \`npm\`, not \`pnpm\`: pnpm ignores the env-var auth form and
falls through to \`~/.npmrc\`, surfacing as a 404 on the PUT (measured, 0.14.0
cut). The repo secret and the \`.env\` token are the same credential; rotate
both together.`),
      ),
      sectionOf(
        "Quality Standard",
        note("18", `Engineering: **Safe**, **Fast**, **Reliable.** Chain-config gates (tsc, vitest, writable-paths, pending-parse, changelog) validate each tick — they check *shape*. Shape is not truth: a gate can pass over an input that never resolved, a changelog that describes nothing, a schema whose two sides disagree. **.claude/rules/engineering.md** holds the standard that closes that gap (the ladder, non-vacuity, agreement gates, a fix ships its test); **.claude/rules/posture-sweep.md** is how it reaches code that already exists. Product/UX pressure-test remains human.`),
      ),
      sectionOf(
        "Non-Negotiables",
        say("19", `- **Engine ships mechanism, never convention.** Every \`src/\` change passes the second-implementation test; the engine validates only what its mechanics consume. See .claude/rules/engine-boundary.md.`),
        say("20", `- **A complicated solution is likely chasing a tail.** Go with the simple solution; if there is none, raise a flag (park/open question) instead of building the complicated one.`),
        say("21", `- **Every check lives at the most deterministic layer that can express it** — type, then test/pin, then gate, then prose. Prose is a queue for promotion, not an archive. See .claude/rules/engineering.md.`),
        say("22", `- **A fix ships the test that would have caught it** — one that fails on the pre-fix tree. A fix aimed at a described symptom instead of a reproduced one is a guess.`),
        say("23", `- Build phase commits per pending entry directly to \`main\` after green validation.`),
        say("24", `- NEVER force-push, amend pushed commits, or keep a repo's hooks from running — \`--no-verify\`, \`-c core.hooksPath=…\`, or any other spelling.`),
        say("25", `- NEVER modify files when asked to investigate — investigate and report.`),
        say("26", `- Search the codebase before implementing — don't assume not implemented.`),
        say("27", `- Never silently fill a gap in a spec — challenge it.`),
      ),
    ),
  ),
});
