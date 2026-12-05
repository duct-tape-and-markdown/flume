# The spec-locus narrowing is pinned; its doc comment is left standing

The premise held as filed. Measured on this tree: with the `continue` over
`locus.specLocus` deleted, `tests/harnessGates.test.ts` went 96 passed / 1
failed — the one failure being the case this commit adds. Before it, the drop
redded nothing in that file.

The pin needs a declaration the file did not have: the shared `DECLARED`
carries no `slices.sweep`, so `citeLocus` hands the gate no posture pages and
no cite can land outside `specLocus` and still resolve. The case builds its
own declaration the way the per-gate's posture case does, and runs the drain's
gate under it — `sliceGates` is wired to the shared declaration alone, so a
second posture case in this file will want the same local build. If a third
arrives, that composition is the thing to hoist.

**Left undone, deliberately.** `.claude/rules/engineering.md`, *Narration is
the ladder's bottom rung* says the promoting commit shrinks the prose that
hand-held the property to a pointer. I did not shrink `oneDeriverGate`'s
paragraph. Two reasons, and plan should rule rather than take mine: its
assertion half is now beside a pin rather than standing as the only defence,
and its remaining half is the reasoning for a non-obvious `continue` (the
cursor is drawn past the locus alone; refusing would wall the drain over the
page the sweep alone reads) which no pin carries. Pointing it at the pin would
also be a new citation style — `harness/gates.ts` names no `*.test.ts` file
anywhere today, so one pointer there either stands alone or implies a sweep of
the whole module's gate docs. That is a shape decision above this entry.

The reasoning now reads in two places — the gate's doc and the case's doc.
That duplication is the residue a shrink would clear, and it is the thing to
file against if the pointer convention lands.
