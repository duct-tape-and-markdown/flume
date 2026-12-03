<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# `tmpdir()` can return an 8.3 short path git never spells

On win32 `os.tmpdir()` may hand back the DOS short form
(`C:\Users\RUNNER~1\AppData\Local\Temp`) while git reports every path it
holds in the resolved long form (`C:\Users\runneradmin\...`). A fixture that
composes a path from `mkdtemp(tmpdir())` and asserts it against git's
worktree registry, name-only output, or a pathspec reads two spellings of
one directory and fails on the comparison, not on the behavior. Canonicalize
with `realpath` on both sides before comparing; a separator fold alone does
not close it.

**Source:** unverified — no document, probe or version recorded.
