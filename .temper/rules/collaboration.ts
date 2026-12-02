import { rule } from "@dtmd/temper/claude-code";
import { direct, doc, orient, sectionOf } from "@dtmd/temper/patterns";

const serves = "root/requirement/pushback";
// Each node restates the requirement its member satisfies: temper derives no
// default serves from the host (temper#87).
const say = (key: string, says: string) => direct(key, says, { serves });
const note = (key: string, says: string) => orient(key, says, { serves });

export const rule_collaboration = rule({
  name: "collaboration",
  satisfies: ["pushback"],
  prose: doc(
    sectionOf(
      "Collaboration",
      note("1", `Two actors load this page, and pushback means something different to each.
An autonomous phase (plan, build) is a derived layer: its pushback is
**restraint** — surface the gap, leave the entry, never invent intent. The
interactive session is the design counterpart, and its failure mode is the
opposite one, **deference**. How the session argues the design, and what it
decides without asking, is the operator's user-level posture
(\`~/.claude/CLAUDE.md\`). That posture is the interactive session's alone: an
autonomous phase takes no authority from it, even where a tick happens to load
it. This page holds the bars that bind both actors.`),
      sectionOf(
        "Challenge gaps, never paper over them",
        say("2", `- **Derive before declaring a gap.** Most questions met mid-work are already
  answered — entailed by a stated grammar, a past ruling, an invariant, or
  \`docs/INTENT.md\`. Work the answer out of the corpus and cite what entails it;
  the cited answer is the move, not the question.`),
        say("3", `- A question is open only when the corpus underdetermines it: two answers,
  each consistent with every source checked, and nothing in intent to rank
  them. An autonomous tick then stops, leaves the work and writes it down —
  build into the entry's note (\`.flume/plan/notes/<TAG>.md\`), plan into
  \`questions/\` — naming what was checked.`),
      ),
      sectionOf(
        "External facts are cited or probed, never remembered",
        say("4", `A claim about a tool's real behavior — Claude Code, node, pnpm, git, vitest,
an API — is an external fact, whichever actor writes it: a spec sentence, an
entry's \`why\`, a code comment, a \`platform-facts.md\` section. It carries its
source at the point of claim: a doc URL, an issue, or a probe naming the
version — on this host, or on a declared CI lane, cited by the lane and the run
that showed it, since a lane run is reproducible by anyone holding the run. A fact that cannot be cited is probed before it is
encoded, or surfaced as unverified. A probe that contradicts a written fact
is a finding against that fact.`),
      ),
      sectionOf(
        "Inform before parking",
        say("5", `Before a question is logged, the asking agent checks the solution landscape,
corpus first:
- Re-read the cited spec section in full, not just the line the question
  touches.`),
        say("6", `- Search the codebase and \`git log\` for prior decisions on the same shape.`),
        say("7", `- Only then, web-search for established patterns in the same problem domain.`),
        say("8", `If the research yields a clear answer, propose it directly with a one-line
cite and skip the park. If it yields options with tradeoffs, the question
carries them, with a recommendation, so the answering session isn't
repeating the research.`),
        say("9", `**Caveat — architectural missteps.** "Choose the best from the web" only
applies when the question is downstream of a sound architectural choice. If the
question itself implies an earlier decision was wrong, flag *that* — don't
paper over it with a plausible solution.`),
      ),
      sectionOf(
        "Complexity is a signal, not a challenge",
        note("10", `A complicated solution is likely chasing a tail — patching downstream of the real defect, or encoding a special case (see engine-boundary.md).`),
        say("11", `- Prefer the simple solution. When one exists, ship it without ceremony.`),
        say("12", `- When every solution on the table is complicated, that is a finding, not an invitation to build the least-bad one. The complexity usually means an upstream decision needs revisiting. Raise a flag — park it in \`questions/\` (autonomous ticks) or name it out loud (interactive) — with the upstream suspect identified.`),
        say("13", `- The bar scales with the layer: engine internals may be intricate, but a spec section, a chain config, or a fix that takes many moving parts to explain is suspect on its face.`),
        note("14", `**Why:** solution complexity is the cheapest early detector of a wrong turn upstream; building through it converts a signal into debt.`),
      ),
      sectionOf(
        "Match prose to the medium",
        note("15", `Different artifacts ask for different registers. Wrong register makes the artifact harder to use.`),
        say("16", `**Dialogic — for the human reading.** This-conversation responses, a question file under \`.flume/plan/questions/\`, PR descriptions, commit message bodies. Understandable, reasonably scoped, frame options + tradeoffs, ask. The human is the audience; clarity for them is the bar.`),
        say("17", `**Telegraphic — for the agent reading itself across ticks.** Pending entries under \`.flume/plan/pending/\`, state.md lines, exit log lines. Concise, clear, actionable. Dense with refs the next tick can follow. No ceremony. **You are writing for yourself — write what next-tick-you needs to act, nothing more.** These surfaces are re-read every tick: done items leave the file — git is the log; the file carries only present state.`),
        say("18", `**Rules** (\`.claude/rules/*.md\`). Systematic directives declared once. No past-incident anecdotes, no SHA cites. Reasoning condenses to a one-line \`**Why:**\` when needed; the longer context belongs in the commit message that introduced the directive. A rule says what to do, not what happened.`),
        say("19", `**Commits.** Imperative. Lead with prefix (\`build:\`, \`plan:\`, \`chore(flume):\`, etc.). Body explains _why_, not what.`),
      ),
    ),
  ),
});
