<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# An exclusive create that lost a race answers `EEXIST` on posix and can answer `EPERM` on win32

An exclusive create (`flag: "wx"`, `O_CREAT | O_EXCL`) over a name another
process holds answers `EEXIST` on posix. On win32, while the holder's unlink of
that name has not finished landing, an open of it, whether the create or a read
of the file, answers `EPERM` instead. Read as a wall, it abandons a name the
caller had every right to take a moment later.

Treat `EPERM` from an exclusive create, or from a read of the file it guards,
as a second spelling of "somebody got here first": retry it a bounded number of
times, then refuse naming the path. Only the retry tells a pending delete from a
real permission wall, because the errno is the same for both.

**Source:** Measured on the `windows` CI lane, run 47425319445 (2026-12-04): `EPERM: operation not permitted, open '…\flume\ship.lock'` walled a merge stage during lock contention. libuv maps `ERROR_ACCESS_DENIED` to `UV_EPERM` (`src/win/error.c`, libuv c00b12a68); that a delete-pending open answers access-denied is observed on that lane only, not doc-cited.
