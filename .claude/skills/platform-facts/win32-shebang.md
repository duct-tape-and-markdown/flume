<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# win32 spawns no shebang script

A shebang script is not an executable form on win32: no loader reads the
`#!` line, and libuv resolves an extensionless spawn target by appending
`.exe`, so a fixture-authored script is found and then refused, or not found
at all. A case whose subject is the spawn of such a script declares posix
(`chmod denies nothing on win32` above covers the exec bit; this covers the
loader). A `.cmd` substitute is a different subject, since cmd.exe re-parses
the argv, so it is not the same case ported.

**Source:** unverified — no document, probe or version recorded.
