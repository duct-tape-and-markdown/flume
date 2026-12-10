# A posture page's source does not say that a changed sentence costs a full sweep (interactive session)

**Observed (2026-12-10).** While porting the `flume-eng` patterns, a session added prose topics to the `engineering` playbook (`.temper/playbooks/engineering.ts`). The emit added a pointer sentence to `.claude/rules/engineering.md`. That page is a declared posture page (`slices.sweep.posturePages`, `.flume/declaration.ts`), and a changed sentence on a posture page puts the whole sweep domain in the frontier (`spec/harness.md`, *The sweep procedure*). `temper check` passed. Nothing in the program, or anything loaded at edit time, named the cost. The session caught it by reading the spec, and moved the topics to their own playbook (5bca63b6).

**Why it matters.** Any harness edit that changes a sentence in a posture page's projection triggers a full rotation, even an edit nobody meant as a ruling, such as a playbook pointer or a reworded description. A session working in `.temper/` cannot see that from the program it edits. The sweep then also reads the new sentence as a ruling, and files entries against code that breaks it.

**Options.**
- This repo's temper program marks the members whose projections are posture pages (the `engineering` playbook's rule, `engine-boundary`) with guidance that loads when their source is edited.
- temper offers a generic marker for a projection a downstream reader consumes phrase by phrase, and this repo declares the two pages with it. That would be a temper change.

`.temper/` is human-edited (`.claude/rules/spec-plan-build.md`), so no build entry can carry either option.
