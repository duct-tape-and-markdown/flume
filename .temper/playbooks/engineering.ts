import { span } from "@dtmd/temper";
import { file } from "@dtmd/temper/claude-code";
import { playbook } from "@dtmd/temper/patterns";

/**
 * The engineering shape, as one playbook: the rule carries each section's heading as a
 * standing fact and loads when a session reads a file in the trees it governs; each
 * section is a topic, verbatim, loaded on demand. The topics are the sweep's posture
 * pages and a `per` cites them.
 */
const topic = (name: string, when: string) => ({
  name,
  when,
  prose: file(import.meta.url, `./engineering/${name}.md`),
});

export const playbook_engineering = playbook({
  name: "engineering",
  description:
    "The engineering shape of this repository: each rule code here must hold, one section per rule. Use before adding or changing code under src/, harness/, tests/, bin/, scripts/ or examples/, and when a sweep, review or entry cites one of its sections.",
  satisfies: { rule: ["engineering-posture"], skill: ["engineering-posture"] },
  trigger: { paths: ["src/**", "harness/**", "tests/**", "bin/**", "scripts/**", "examples/**", "docs/**", "README.md", ".flume/chain.ts"] },
  facts: span(`# Engineering shape

How code enters this repository — the form standard plan derives against and
build ships to. \`engine-boundary.md\` governs *where* a change belongs; this
page governs *what shape it takes* once it belongs here.

Each line below is one rule. Its full section is a topic of the \`engineering\`
skill, and a \`per\` cites that topic.

- **Narration is the ladder's bottom rung**
- **Derived state is computed, never restated beside its source**
- **A fact the engine holds is reported, never rediscovered**
- **Loud or nothing**
- **A green verdict is proven non-vacuous**
- **A seam gate reads what the real writer wrote**
- **A fix ships the test that would have caught it**
- **The fix lands at the mechanism**
- **A module is one job**
- **An export earns its consumer**`),
  topics: [
    topic("narration", "writing a comment, a doc header, a rule or other prose"),
    topic("derived-state", "storing or restating a value another value already determines"),
    topic("engine-reports", "a consumer or hook would re-derive a fact the engine already holds"),
    topic("loud-or-nothing", "handling a failure, a fallback or an unresolved input"),
    topic("non-vacuous", "writing a test or gate that asserts a verdict or an absence"),
    topic("seam-gate", "testing agreement between a writer and a reader across a seam"),
    topic("fix-ships-its-test", "fixing a bug"),
    topic("fix-at-the-mechanism", "fixing a defect one path or one case exposed"),
    topic("one-job", "adding a function, module or helper, or growing a module"),
    topic("export-earns-consumer", "adding or keeping an export"),
  ],
});
