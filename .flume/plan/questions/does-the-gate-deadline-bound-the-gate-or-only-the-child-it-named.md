# Does the gate deadline bound the gate, or only the child it named?

`spec/chain.md`, *Supervisor policy is a chain-overridable default* states what
a chain buys with `supervisorPolicy.gateTimeoutMs`:

> the per-child deadline on every process the engine runs on a gate's behalf

**Per-child**, in those words. And on the tree that is literally what it is —
which leaves a gate that cannot be bounded by it at all.

**Verified on disk this tick.**

- `GateDeadline.bound` (`src/gateDeadline.ts`) arms one timer per child and
  clears it on `child.once("exit")`. A child that exits inside the deadline
  leaves nothing armed.
- `execFile` resolves on `close`, not `exit` — every writer on the captured
  pipes must let go. A grandchild the gate's command spawned is reparented
  and inherits that stdout; `GATE_CHILD_REACH` is `"child"`, stated in the
  module as the narrower reach taken on purpose, so no signal reaches it.
- So a gate whose child exits in time while a reparented writer holds the
  pipe **hangs unbounded**, on every host, with the chain's declared deadline
  already disarmed. The module's own header names this hazard — "a refusal
  that waited for the gate's own promise is one a surviving writer could
  withhold forever" — and closes it for the *breach* path only. On the
  non-breach path the gate waits on exactly that promise, with no timer left.
- `src/Prompt.ts` pays for the same shape at an inline-exec span's output cap,
  and `tests/Prompt.test.ts` carries its endless-writer cases. There is no
  sibling refusal behind the gate door.

Nothing else bounds it: `tickTimeoutMs` caps the agent invocation, and the
gates run after the agent returns. A hung gate holds the ship lock and the
tick child for as long as the writer lives.

## Options

1. **Leave the timer armed past the child's `exit`.** The deadline then bounds
   the gate invocation rather than the child, and the first breach loses the
   gate. The reaped-pid hazard the clear exists for is already closed:
   `signalProcessTree` (`src/processTree.ts`) refuses a child whose `exitCode`
   or `signalCode` is set, so a timer firing over a finished child takes
   `terminateProcessTree`'s `false` arm and refuses on the decision itself —
   the arm the shipped entry already pins.
   Cost: a behavior change every consumer inherits. A gate still draining
   pipes at the deadline starts losing, and `deadlineRefusal`'s "was still
   running Nms after the engine started it" becomes false for a child that
   exited — the refusal has to say the gate has not settled. And the spec
   sentence above stops being true: *per-child* becomes *per gate invocation*,
   which is a human's edit to make.
2. **Keep per-child, and bound the gate separately.** The spec sentence stands
   and a second mechanism closes the hang — a cap on the gate invocation
   itself, the gate-side cousin of `tickTimeoutMs`.
   Cost: a new surface a consumer must discover and declare, where one field
   already reads like the bound they wanted; two deadlines over one gate, and
   the composition between them to state.
3. **Declare the hang out of scope at the site.** The reach is already stated
   narrowly in `GATE_CHILD_REACH`'s doc; extend that to the cancel, so the
   next reader does not read the deadline as a bound on the gate.
   Cost: the defect stands. A chain that declared a gate deadline still has a
   gate that can hang forever, and nothing says so where the field is
   declared.

**Recommendation: 1.** What a chain declaring a gate deadline buys is that its
gates cannot hang; a bound that lets go the instant the one process it was
watching exits is the bound not holding in the case it was declared for
(`engineering.md`, *Loud or nothing*). The engine already holds every
instrument the fix needs, and the cost is a refusal sentence and a spec
sentence rather than a mechanism. 2 is the same guarantee priced at a second
field and a composition rule — the complicated option, and nothing yet
distinguishes the two deadlines a consumer would be asked to reason about
(`collaboration.md`, *Complexity is a signal, not a challenge*). 3 is the
option that ships the hang.

**Adjacent, accepted as debt rather than carried here:** `GateDeadline.disarm`
clears every armed timer on breach, so a gate that spawned two children
concurrently leaves the sibling live under the gate's cwd — this question's
class, one child over. Unreachable today: no gate in this repo spawns
concurrently. Option 1 does not close it, so an answering session that wants
it closed says so.

Source: the build note on A-GATE-DEADLINES-REFUSAL-WAITS-FOR-THE-CHILD-IT-SIGNALLED
(d33a6a1a), re-verified against `src/gateDeadline.ts` and `src/processTree.ts`.
