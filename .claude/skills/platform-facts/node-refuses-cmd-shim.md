<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Node refuses to spawn a `.cmd` shim without a shell

Package-manager binaries are `.cmd` shims on Windows, and Node will not spawn
them without a shell. A bare
`execFile("pnpm", …)` is therefore a defect on win32.

Spawn direct first, then retry through a shell **only** on a win32 `ENOENT`.
Trying the shell first would pass chain-authored arguments through cmd.exe's
parser, which is a different bug.

This applies to gate binaries. It does **not** apply to `sh -c` — see the MSYS2
entry below, where cmd.exe is the wrong interpreter and the fallback is the
defect rather than the fix.

**Source:** CVE-2024-27980 (the hardening that stops node spawning a `.cmd` shim without a shell): https://nvd.nist.gov/vuln/detail/CVE-2024-27980
