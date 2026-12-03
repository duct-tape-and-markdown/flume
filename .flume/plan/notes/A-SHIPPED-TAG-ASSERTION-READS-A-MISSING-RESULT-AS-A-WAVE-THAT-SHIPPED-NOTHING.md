# The shipped-set door landed; the order-pinning sites still name no failure

All 41 placeholder sites now read through `expectShippedTags` /
`expectShippedCount` (`tests/helpers/dispatcherFixture.ts`), which refuses an
absent result by name and passes both sets plus every non-empty failure family
as the assertion message. `tests/shippedSet.test.ts` pins the refusal, the
six-family digest, the whitespace fold, agreement with the `*Failures` fields
`TickResult` declares, and a scan over `tests/**/*.test.ts` that reds on the
`shippedTags ?? []` spelling returning.

Two things the next derive may want:

1. **~150 shipped-set assertions still carry no digest.** The direct
   `outcome.result?.shippedTags` / `outcome.verdict?.shippedTags` sites
   substitute nothing — an absent result reds as `undefined`, which is loud —
   but a tag mismatch there still names no failure family. They pin order on
   purpose (`["OF-ZULU","OF-ALPHA"]`), so they cannot ride the sorting door;
   folding them in wants an order-pinning sibling, and the verdict-side ones
   want the same digest read off `TickVerdict` rather than `TickResult`. Out
   of this entry's placeholder scope, filed here rather than built.

2. **No case on this host leaned on the substitution.** The whole Dispatcher
   suite (512 cases) is green through the refusing door, so the windows run
   47161749313 line was either a real tag mismatch or a result only that host
   loses. The next windows run distinguishes them: an absent result now reds
   with "the tick produced no TickResult", and a present one names its walls.
