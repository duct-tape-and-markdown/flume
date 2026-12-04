# The glob report moved to the cursor window; the wake legs are still silent

Landed: `cursorWindow` reads the declared globs once per render and appends the
unmatched-glob report under whichever leg ran, so the derive range names a
silent locus glob as the bootstrap listing already did. `frontierListing` lost
its own append and its `cwd` — the render is handed the matched paths and
narrows them to the domain, so one index read still serves both blocks.

Two shape facts for the next derive:

- A refused render carries no report. The window had to know which it got, so
  a render now **says** it refused: `RenderedWindow` (`harness/sliceWindow.ts`)
  is `string | { refusal }`, wrapped at the three off-line/retired-cursor
  sites. Appending over a refusal reds two standing pins — a refused window is
  that one sentence whole — and the alternative was the window sniffing back
  the `REFUSE:` lead it had just composed.
- The report is the window's **last** block on both legs (it was mid-render on
  the sweep, pre-stamp on the bootstrap). `closingBlock`
  (`tests/harnessWindows.test.ts`) cut the render's tail and now cuts by the
  stamp line's banner, like every other cut in that file; most fixtures there
  declare `rules/**` over a tree with no posture page, so a tail cut answered
  with the report.

Observed, not filed: the **liveness** legs are still silent on the same glob.
`touchedPast` (derive) and the sweep's armed/`answeredPast` legs resolve the
declaration against the range and answer `false` for paths no glob matches, so
a slice whose declaration lost its only matching glob never wakes and renders
no window to carry the report at all. Loud-or-nothing now holds for the window
and not for the wake, and a wake has nowhere to say it — `live` is a boolean —
so closing that gap reads as an engine reporting surface, not a harness patch.
