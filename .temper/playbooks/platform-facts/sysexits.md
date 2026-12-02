## Exit codes come from `sysexits.h`

Reuse the conventional numbers rather than inventing a scheme: `EX_CONFIG`
(78) for a declared-world inconsistency, `EX_UNAVAILABLE` (69) for a mount or
resolution failure. A caller must be able to classify a failure from the exit
status without reading logs, which is the whole reason the codes are distinct.
