# The check roster is stated in prose at three sites besides the code

Shipped: `declaredGlobLists` now carries `channelPaths` in declaration order
(after the fences, before the sweep's two), the optional list declined
reporting no row, and the totals counting it. Both `tests[]` lines are red at
base.

Two things for the next tick.

**The omission title needed its vacuity pin to red at base.** "reports no
channel-paths row over a declaration that omits the list" is green on any
tree whose verb never reports such a row for anybody — the absence is
vacuous. The case therefore reads the declaring report first
(`fieldsIn(dead.out)` names it) before asserting the
omitting one's roster, which is what makes it bite. Worth knowing when an
entry names a "reports no row for an omitted optional" behavior: without the
positive half beside it, the line is green-on-base by construction and the
judge reverts.

**Three prose copies of the roster.** The roster the verb judges is restated
in `harness/cliHelp.ts` (`check`'s help blurb), `README.md` and
`docs/CLI.md` — each naming "the spec locus, the fence, ... the sweep's
domain and posture pages". Growing the roster meant editing all three beside
the code; none is pinned against `declaredGlobLists`, so the next list the
schema grows will leave three pages understating the verb silently. Two of
the three are consumer-facing pages the ladder allows pinning for what they
say against the interface (`engineering.md`, *Narration is the ladder's
bottom rung*, third carve-out). Candidate: a pin resolving each page's
enumeration against the fields `declaredGlobLists` can emit, or the help
text composing it. I left the three copies in place rather than build the
pin, since the entry's home is the verb.

`.flume/declaration.ts` declares no `channelPaths`, so this repo's own
`check` reports no row for it — the chain adds the notes globs itself
(`harness/chain.ts`), and those are the package's, not a declared list.
