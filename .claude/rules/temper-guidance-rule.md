---
# temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file.
paths: ["**/.claude/rules/**/*.md"]
---
## Requirements

- `artifact-homes`: which artifact belongs to which layer (spec, plan, inbox, notes, code), who writes each, and why everything a session needs is kept in this repository rather than in per-user memory
  Satisfied by `rule:memory`, `rule:spec-plan-build`, `settings:settings`.
- `code-practice`: how a test, a code comment, a schema field, a write-back of a state file, a capped list or a new gate is actually written here: the practices beneath the engineering standards, each pointing at the standard it serves and restating none
  Satisfied by `rule:engineering-patterns`, `skill:engineering-patterns`.
- `code-reading-tools`: which instrument to reach for when reading code — symbol-level, structural or text — and the language server that provides the first
  Satisfied by `installed-plugin:typescript-lsp@claude-plugins-official`, `rule:code-navigation`.
- `engine-scope`: what belongs in the generic engine and what belongs to one chain's configuration, and how a finding is routed between them
  Satisfied by `rule:engine-boundary`.
- `engineering-posture`: the shape code in this repository must take: each rule stated in one line, with its full reasoning reachable on demand
  Satisfied by `rule:engineering`.
- `platform-knowledge`: facts about the toolchain and the host OS that this project has already paid to learn, each with its source and what to do instead
  Satisfied by `rule:platform-facts`, `skill:platform-facts`.
- `pushback`: how a session and an autonomous phase each handle a gap in the spec, an uncited claim about a tool, or a complicated solution, and which register each kind of artifact is written in
  Satisfied by `rule:collaboration`.
- `spec-form`: what a sentence in the spec corpus may name, and how a spec edit keeps its citations resolvable
  Satisfied by `rule:spec-writing`.
- `sweep-lenses`: the lenses the posture sweep reads every neighborhood of code through, beyond the posture pages' own sections
  Satisfied by `rule:posture-sweep`.