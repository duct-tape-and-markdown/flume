<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A POSIX shell's `read` strips a line's edges unless `IFS` is empty

`while read -r path` hands back each line with its leading and trailing `IFS`
whitespace stripped, so `  a b  ` reads as `a b`; only `IFS= read -r` keeps a
line's own edges. POSIX leaves the
splitting to `IFS`. So a one-value-per-line channel that a consumer's shell
reads cannot carry a value with fringe whitespace: the writer refuses such a
value rather than trusting the reader to recover it.

**Source:** Probed on dash 0.5.12 and bash 5.2.21.
