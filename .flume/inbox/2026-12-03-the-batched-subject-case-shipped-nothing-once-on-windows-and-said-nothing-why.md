# The batched-subject case shipped nothing once on windows, and said nothing why

`tests/Dispatcher.test.ts` > Dispatcher fanout — a merge carries a batch of
spans, gated once > "a batched ship commit's subject names its tags in the
order of the pick commits beneath it" failed once on the windows lane:

    AssertionError: expected [] to deeply equal [ 'SUBJECT-A', 'SUBJECT-Z' ]
    ❯ tests/Dispatcher.test.ts:29612 (`outcome.result?.shippedTags`)

- **Where it failed:** CI run 47161749313, attempt 1, job `windows`. The head
  was 3978ee45c (PR #46), a spec-only diff, so no runtime code changed.
- **Where it passed:** the same case passed on #45's windows run
  (faed512b0) and on the linux lane at 3978ee45c.
- **What the case logged:** it took 2089 ms and recorded no blown wait
  (`expectNoFindings(blownWaitsInAgentBodies())` passed right before the
  assertion). So no fake agent body's `waitFor` hit its ceiling; the wave
  simply reported no shipped tag.

## Reproduction (linux, this host)

The case passed every time:
- 20 serial runs (`vitest run tests/Dispatcher.test.ts -t "<case>"`): 20/20.
- 24 runs as 8 parallel copies over 3 rounds: 24/24.

So it's observed only on the windows lane under that lane's full-suite load
(~1750 s wall). Not reproduced here.

## Two asks

1. The miss is silent. On a mismatch the case shows only an empty
   `shippedTags`, never what the wave did instead: its gate failures,
   merge failures and provision failures, all of which the TickResult
   already carries. Asserting the wave's failures empty before the tags, or
   putting them in the message, would turn the next windows occurrence into
   a diagnosis (`.claude/rules/engineering.md`, *Loud or nothing*).
2. The cause is unknown. The case plants the ship lock and waits for
   SUBJECT-Z's span to be waiting on it before SUBJECT-A ships. An ordering
   window there on a slow win32 host is the first place to look, but that
   is a hypothesis, not observed.
