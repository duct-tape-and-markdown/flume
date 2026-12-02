---
# temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file.
paths: [".claude/settings.json"]
---
## Requirements

- `artifact-homes`: which artifact belongs to which layer (spec, plan, inbox, notes, code), who writes each, and why everything a session needs is kept in this repository rather than in per-user memory
  Satisfied by `rule:memory`, `rule:spec-plan-build`, `settings:settings`.