# The undatable verdict leaves at the decode; three sites still spell "names an instant" by hand

Shipped: `at` is read with `isInstant` in `ALWAYS_WRITTEN` (`src/tickVerdict.ts`),
so `readTickVerdicts` and `readLatestVerdictsSync` decline an undatable row where
they decline a row missing the field. Retention is unaffected — the trim reads the
log's lines, not the decoded set (`retainedPromptPaths`), so a declined row still
holds its rendered prompts.

Two things the next plan tick may want.

1. A second defect closed as a side effect, worth knowing because no test names it:
   before this, `readRunSpend` built its `settled` set from the decoded log, so an
   undatable verdict's rows were excluded from the window **and** suppressed from
   the live rows-file leg — dropped twice. With the row declined, its still-present
   rows file rows are now read as live and counted once, bounded by the row's own
   prompt stamp.

2. "A string that names an instant" is now spelled at three sites, three ways:
   `isInstant` (`src/tickVerdict.ts`, a boolean guard), `parsePidClaim`
   (`src/pidClaim.ts`, `Number.isFinite` over `Date.parse`), and `eventTimeMs`
   (`src/budgetLine.ts`, `Number.isNaN` over it). `spanFrom` (`src/queueSpan.ts`)
   is a fourth reading, folded into its span decline. Each returns a different
   shape, so this is a vocabulary observation rather than a helper spelled three
   times — but it is the family `engineering.md`, *A module is one job* watches,
   and the decode half of it has now moved. Filing suggestion only if it recurs.

`src/queueFlow.ts:90` keeps its `Date.parse` because `spanFrom` declines the NaN
and the backwards-span case besides; it is no longer reachable with NaN from the
history, and I left it rather than narrow a declared decline.
