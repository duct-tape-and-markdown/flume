---
# temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file.
paths: ["src/**","harness/**","tests/**","bin/**","scripts/**","examples/**","docs/**","README.md",".flume/chain.ts"]
---
# Engineering shape

How code enters this repository — the form standard plan derives against and
build ships to. `engine-boundary.md` governs *where* a change belongs; this
page governs *what shape it takes* once it belongs here.

Each line below is one rule. Its full section is a topic of the `engineering`
skill, and a `per` cites that topic.

- **Narration is the ladder's bottom rung.** Every check lives at the most deterministic layer that can express it — a **type**, then a **test or pin**, then a **gate**, and only at the bottom, **prose** (a doc comment, a rule, a prompt paragraph, a PROTOCOL line).
- **Derived state is computed, never restated beside its source.** A value computable from existing state enters the tree as a computation, never a second stored copy kept in sync by discipline.
- **A fact the engine holds is reported, never rediscovered.** Any value the engine computes or decodes that changes what it does next — a set that gates selection, the tip it read, a usage line it already parsed, a path rule it keys files by — is on a surface a chain reads: `TickResult` for the handoff, the tick verdict for disk, the API for helpers.
- **Loud or nothing.** No path silently degrades, reconciles, or **proceeds over an unresolved input**.
- **A green verdict is proven non-vacuous.** A **vacuity pin rides every judge test**: assert the judged set was populated — `n > 0` of the thing the test exists to judge — *before* asserting the verdict.
- **A seam gate reads what the real writer wrote.** An **agreement gate drives the real producer's output through the real consumer** — the actual writer runs and the actual reader decodes what it wrote, however much cheaper a hermetic fixture would be.
- **A fix ships the test that would have caught it.** Every defect fix includes a test that **fails on the pre-fix tree** — a platform fix with the input that reproduced it, a seam fix with its agreement case, a false green with its real assertion.
- **The fix lands at the mechanism.** The preferred fix generalizes the mechanism until the case stops being special.
- **A module is one job.** A module holds one job, named by its file and stated by its header.
- **An export earns its consumer.** An entry in `src/index.ts`, or any widened visibility, needs a caller outside its own module (a test counts) **or** its place in the package's public surface as declared API.

For a procedure in this area, use the `engineering` skill: it routes to one topic per procedure.
