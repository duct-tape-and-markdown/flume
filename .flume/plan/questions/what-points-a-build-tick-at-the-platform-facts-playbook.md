# What points a build tick at the platform-facts playbook?

Raised from the note on BUILDS-PROMPT-BARS-EDITING-THE-SPEC-LOCUS-NOT-TOUCHING-IT
(spec commit 889dad410). The shipped verb swap removed the misread; the note's
residual observation is that build's prompt gives a tick no *positive* pointer
at a skill — the only place `.claude/skills/platform-facts/*.md` appears in the
rendered prompt is interpolated into the locus prohibition, and the entry cited
0 of 7 build invocations reaching the skill since temper 0.0.34.

## What the research settles, so this question need not re-ask it

- **The note's named gap is refuted.** It asks for "a declared surface the
  prompt renders — a slot for playbook topics". That surface exists:
  `slots.domain` (`spec/harness.md`, *What a consumer declares*) is consumer
  text the package renders into build's prompt as an `<environment>` block
  ahead of every tool call, and it is `strict`-validated, so an undeclared
  slot renders no bytes. This repo declares no `slots` key at all. So nothing
  is missing from the package; this is a consumer-declaration decision
  (`engine-boundary.md`, *Routing rule*).
- **The directive already has a home.** `.claude/rules/platform-facts.md`
  states it, and `engineering.md`, *Narration is the ladder's bottom rung*
  rules that home: "a directive repeated in a prompt *and* a rule is drift:
  the rule is the home, the prompt points at it." A pointer is sanctioned; a
  restatement is not.
- **The rule does reach an autonomous tick, after the first touch.** Observed
  in this plan-inbox tick at 894682533: the temper path-rule hook injected
  `.claude/rules/platform-facts.md` in full after a Bash call whose paths
  touched `harness/prompts`. It fires on a read as well as an edit, so a tick
  that greps the area before editing it gets the facts in time — but the
  injection is `PostToolUse`, so the *first* touch is always answered after
  the fact, and the page's own "write a `Skill check:` line before you change
  a file in this area" directive is delivered by the touch that already
  happened.

## The fork

Both answers are consistent with every source checked, and nothing in
`docs/INTENT.md` ranks them.

- **(a) Declare `slots.domain` in `.flume/declaration.ts`** — one or two
  sentences naming the playbook and when to invoke it. Lands the pointer
  before any tool call, which is the only ordering the `PostToolUse`
  injection cannot give. Cost: prompt bytes in every build tick, and a second
  place naming the skill, which goes stale if the playbook is renamed (no
  gate reads slot prose).
- **(b) Leave it; the path-scoped rule is the whole delivery.** 0 of 7 is
  consistent with seven ticks that touched no spawn/path code, which nobody
  has checked per-tick; on that reading there is no defect to fix and a slot
  buys bytes for nothing.

**Recommendation: (a), minimally — the pointer, not the facts.** The ordering
argument is the part (b) cannot answer: the rule asks for a decision *before*
an edit and arrives only after a touch. Slot text of the "this repo ships a
platform-facts playbook; invoke it before writing code that spawns, composes a
path, or provisions a worktree" shape is a pointer at a home, which the ladder
sanctions, and it is one line in a file build's fence already names. What the
text says is yours: slot prose is the operator's, which is why this is not an
entry.
