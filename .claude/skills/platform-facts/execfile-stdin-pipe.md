<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# `execFile` forwards no `stdio`; its child always gets a stdin pipe

`execFile` and `exec` compose their own spawn options: a `stdio` option on
the call is ignored, and the child's stdin is always an open pipe, so a
`stdio: ["ignore", …]` there is inert while reading as correct. The one seam
is the child the call returns: end its stdin (`child.stdin.end()`).

**Source:** Measured on node 22.20 and 24.21.
