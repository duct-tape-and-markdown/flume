# What does the engine's bounded teardown promise — whose grace, and how far on win32?

`AN-INLINE-EXEC-CAP-OVERRUN-REFUSES-RATHER-THAN-HANGING-THE-TICK` (shipped
`fd275b24`) put the inline-exec span on `spawnProcessTree`/
`terminateProcessTree`. Its note leaves two forks over that teardown, both
wider than the entry and neither build's to decide.

## 1. Whose grace does a bounded teardown apply?

Three readings stand in the tree today:

- `spec/chain.md`, *Supervisor policy is a chain-overridable default* calls
  `killGraceMs` "the grace a signalled tick gives its agent tree before
  `SIGKILL`", and `supervisorPolicy.killGraceMs`'s own hover text scopes it to
  the agent tree the same way.
- `gateTimeoutMs`'s hover text says a gate child that reaches its deadline is
  "SIGKILLed `killGraceMs` later" — which `src/gateDeadline.ts` does. Wider
  than the sentence above.
- `DEFAULT_KILL_GRACE_MS`'s own doc — the knob's one home — calls it the grace
  `terminateProcessTree` applies absent a chain's `supervisorPolicy.killGraceMs`:
  every caller.

The render's inline-exec teardown takes the engine default, because
`renderPrompt` has no `supervisorPolicy` in scope. So a chain declaring 60s
gets 60s at its agent, 60s at its gate children, and 5s at the render.

- **A — one knob, one meaning: the grace on any teardown the engine escalates.**
  The spec sentence and the knob's hover text widen; the render threads the
  value the way the dispatcher already threads it to `claudeCode.ts` and
  `gateDeadline.ts`.
- **B — the agent tree's alone.** Then `gateDeadline`'s use is the outlier and
  narrows to the engine default, and the render is already correct.

**Recommendation: A.** B leaves two scopes to remember and turns a value a
chain already declares into a defect at the gate site. A's only cost is
plumbing the grace to the render.

## 2. How far does a teardown reach on win32?

`src/processTree.ts` declares module-wide that win32 has no group to signal and
maps `SIGTERM` to `TerminateProcess`, so every signal reaches the direct child
alone — "never a silently wider one". At the inline-exec cap that means the
writer `sh` forked outlives the span and keeps a tick worktree as its cwd, on
the one host where a held handle blocks a worktree removal. The new fixture
works around it with `cd /`; the engine cannot.

- **A — leave it.** The reach is declared and cited, the refusal still arrives
  (settled on `exit`, not `close`), and the leak needs a cap overrun to fire.
  Cost: a win32 cap overrun can leave a worktree that will not remove.
- **B — give win32 a tree teardown** (`taskkill /pid N /T /F`, or a job
  object). It reaches **every** `terminateProcessTree` caller, agent trees
  included, and `/F` runs no handler — so an agent mid-write is hard-killed
  where posix gets the grace of fork 1. That is the posture the module header
  currently refuses.

**Recommendation: A.** B's blast radius lands on the one teardown the grace
exists for, to bound a leak behind an error path. If B is taken, it is an entry
of its own at `src/processTree.ts`, proven on the `windows` lane.

Source: plan-inbox drain of `.flume/plan/notes/AN-INLINE-EXEC-CAP-OVERRUN-REFUSES-RATHER-THAN-HANGING-THE-TICK.md`.
