# A fanout wave renders new entries on code older than trunk

Source: interactive session, operating the loop.

A build tick's fanout wave keeps dispatching entries filed after it started,
and renders each one with the engine and harness code the tick process loaded
at spawn. Trunk moves under it: every span the wave ships, and every plan
commit, lands while the old code keeps rendering.

Observed 2026-11-28: build tick pid 1468441 spawned at 21:24Z.
`NO-BYTE-OF-A-DECLARED-DATA-VALUE-RUNS-AS-AN-INLINE-EXEC-COMMAND` shipped at
22:23Z (3e4688a9), fixing data bytes executing as inline-exec spans. Plan filed
`A-DATA-VALUES-BACKTICK-SHADOWS-NO-TEMPLATE-AUTHORED-SPAN` at 22:28Z, and the
same old wave picked it up at 22:45Z. Its render ran a span opened inside the
entry's own `notes` value:
`sh: 1: -adjacent: not found` (prior-attempt record, render-refused). That is
the exact behavior 3e4688a9 removed. `flume render build --entry` on HEAD
renders the same entry clean, so HEAD is not vulnerable; the wave was.

Per `spec/loop.md`, *One tick is one fresh process*: the rule is why the
contract-touching stop flag exists, but the stop flag ends the supervisor at
the next between-children boundary, and a wave that keeps refilling never
reaches one. A fix to what a render may execute should not wait for a wave to
drain.

Shape of a fix (build's call): a wave admits no new span once trunk has moved
past the commit its process loaded, for paths its own code comes from (src/,
harness/). It finishes the spans in flight and ends, so the next tick spawns
fresh. A cheaper partial: stop admitting after any ship whose entry is marked
contract-touching.

Test it would have caught: a wave whose trunk gains a commit touching src/
mid-wave admits no entry after that commit.
