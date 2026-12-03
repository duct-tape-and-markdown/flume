<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Git pathspecs over-match, and the literal spelling depends on position

A pathspec is matched literally first and then as a glob, so a name carrying a
metacharacter matches itself *and* every glob sibling: `git add --
'.flume/jobs/a*'` stages `.flume/jobs/ab/` beside it. A test asserting only
that the named path was staged reads green on both sides. Three spellings make
a pathspec literal, and they are not interchangeable: `--literal-pathspecs`
is accepted by the main command only (`ls-tree` exits 129 on it),
`GIT_LITERAL_PATHSPECS=1` applies to the whole invocation from anywhere, and
`:(top,literal)<path>` applies to that one argument, anchored at the repo
root. Compose git's pathspecs at one spelling and pin the over-match case,
not the matched one.

**Source:** unverified — no document, probe or git version recorded.
