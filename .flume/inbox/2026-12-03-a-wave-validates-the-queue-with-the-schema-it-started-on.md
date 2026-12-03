# A wave validates the queue with the schema it started on

**Observed (this repo's loop, 2026-12-03, supervisor pid 2614996).** One build
fanout tick started at 02:28:52Z, holding the chain's entry schema as it read
at that tip. During the wave it shipped HOME-FIELD-ACCEPTED-ON-THE-ENTRY-SCHEMA
(ba1c6f01, 02:47:52Z), which adds `home` to the schema. A plan-inbox tick,
loading the new code, then wrote `home` onto standing entries (07c11f7b,
e94aa515). At 03:07:03Z the wave's pending-ledger rewrite read the queue with
the schema it had started on and refused it: `Unrecognized key: "home"` on
three entries. The tick exited 69. Its verdict records the two ships and the
refusal. SCRIPT-RUNNER-REPORTS-A-FAILED-NAMED-CHECK-AS-A-RUN-FAILURE and
UNNAMED-REFUSAL-SAYS-WHAT-THE-RUN-REPORTED had finished building in that wave
(03:01Z) and never shipped. The next build tick picked them up again.

**Why it matters.** It was loud, and nothing landed wrong, but finished work
is discarded whenever a wave ships an entry-schema change and a concurrent
producer uses the new field before the wave ends. Every later span in the
wave pays for it.

**Evidence.** Loop log lines at 03:07:03Z-03:07:06Z; the last build verdict
in `.flume/tick-verdicts.jsonl`, whose summary begins "build shipped
FLUME-LOG-…, HOME-FIELD-ACCEPTED-… — pending-ledger rewrite refused".

**Not concluded here:** whether the fix is the wave re-reading the chain
after a contract-touching ship, the entry carrying the contract-touching
mark (so the ship stops the run), or something else. That is plan's to
derive.
