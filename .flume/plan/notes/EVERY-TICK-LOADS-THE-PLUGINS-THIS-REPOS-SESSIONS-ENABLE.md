# The plugin arm's subject is the chain's phases, not the agents keys

The arm compares, per phase the chain runs, the phase's declared `plugins`
against the ids `.claude/settings.json` flags on. Two consequences plan may
want on file:

- A slice added to `slices.enabled` with no `agents` entry reds this arm, not
  only a plugin list that fell behind. That is the drift the entry named (a
  phase loads nothing where the engine's default is empty), but the failure
  reads as a plugin disagreement, so a future "enable a fourth slice" entry
  should expect to touch `agents` in the same commit.

- The dead-config direction is caught by the same `toEqual`: a declared id the
  settings leave off reds too.

Probed only from the declaration side (dropping `plan-sweep`'s list reds and
names the phase). The settings side was not mutated — `.claude/settings.json`
is a temper projection and outside this tick's fence — so that direction rests
on the comparison being symmetric rather than on a run.

The declaration's comment shrank to a pointer at the pin; the LSP rationale
(code-navigation.md, posture-sweep.md) stayed, since nothing mechanical holds
*why* that plugin is the one enabled.
