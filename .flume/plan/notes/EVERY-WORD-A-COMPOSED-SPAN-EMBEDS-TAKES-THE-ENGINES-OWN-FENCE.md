# The queue listing's claim mark now compares words, not a haystack

Shipped as written: `claimedTagWords` (`harness/prompts.ts`) maps each tag
through `shellWord`, and the span sets them as positional parameters
(`set -- <words>`) and compares `test "$q" = "$t"` per word instead of
`case " $tags " in *" $t "*`. Two defects closed, not one — the fence, and a
membership grammar that read one tag carrying a space as two. Per-word
equality was the cheaper shape anyway: a fenced word cannot be concatenated
into a double-quoted haystack, since `sh` would keep the quotes literal and
the pattern would never match a bare file name.

After this, `harness/prompts.ts` is the only `inlineExecSpan` caller in the
package, and both of its spans now fence every value they embed. No other
composer in `harness/`, `examples/` or `.flume/chain.ts` opens a span, so the
"unfenced because the grammar is narrow" shape has no second instance to
sweep for.

Worth a plan read, not an entry from here: `claimedBlock` renders the same
tags into prompt prose through `backticked`, which is markdown and not shell,
so nothing is live there — but it is the second consumer of a set the engine
reads off file names rather than off a validated entry. If a claimed tag can
ever be a name `TAG_PATTERN` would refuse, the engine's own reporting surface
is where that is decided, not these two renderers.

Byte-shape pin that moved: the empty-set case in
`tests/harnessPrompts.test.ts` pinned `c="  "` and now pins `set -- ;`.
