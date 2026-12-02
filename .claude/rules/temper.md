---
# temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file.
paths: ["**/.claude/rules/**/*.md","**/.claude/skills/*/*.md","**/.claude/skills/*/SKILL.md","**/AGENTS.md","**/CLAUDE.md",".claude/settings.json",".temper/**"]
---
# This harness

This file belongs to the temper harness: `.temper/` holds the program that declares it,
and the other files this rule loads on are the members that program emits. Change a
projection through the module or prose file that owns it, then run `temper emit`;
a direct edit is drift that `check` and `guard` report.

Run temper here as `./.temper/node_modules/.bin/temper`, the command this harness's gate hooks run: where
the `temper` skill writes `temper`, use that command.

Before adding to, restructuring, or changing this harness, use the `temper` skill: it carries the method, and `./.temper/node_modules/.bin/temper explain` answers what is contracted here.
