# The guard-acquire EPERM comment cites an unrelated Node issue, and its fact now has a playbook topic

`src/pidClaim.ts`, the doc comment on the EPERM bound (the contended-create
count), cites "libuv's mapping is nodejs/node#22208". That issue is "symlinkSync
not working on Windows 10" (2018, closed): an `EEXIST` from a symlink call, not
the errno mapping. Read via `gh api repos/nodejs/node/issues/22208` on
2026-12-05. The lane measurement it cites beside it, run 47425319445, stands.

The fact now lives in the platform-facts playbook as the topic
`win32-exclusive-create-eperm`, with a source that does hold: libuv's
`src/win/error.c` maps `ERROR_ACCESS_DENIED` to `UV_EPERM` (libuv c00b12a68).
The delete-pending link is observed on the lane only.

Wanted: the comment shrinks to a pointer at that topic and drops the
nodejs/node#22208 cite, per `engineering.md`, *Narration is the ladder's bottom
rung* (the promoting change shrinks the prose it supersedes) and CLAUDE.md
(*Source of truth*: a code comment carrying a platform fact is a copy the
harness should own). Any other site still carrying the #22208 cite (search
`src/`, `tests/`) goes the same way.
