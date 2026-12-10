# The repair scope has ended; lift the deferral it left (operator session)

`A-BASE-RUN-THAT-COULD-NOT-COLLECT-A-FAILING-FILE-IS-NOT-A-RED-BASE` carries
`gate: deferred`, "the operator scoped this run to the red windows lane alone;
carried until a run that is not scoped to a repair". No run is scoped to a
repair now. Today's run (from 17:01Z) was unscoped and shipped 16 entries.
The deferral's own condition has fired, so the entry is ordinary queue work
again.
