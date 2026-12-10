<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Guards and gates

- **Before enabling a guard, write its bypass and watch it refused.** A gate
  that reads as covering a shape it never sees is worse than none: nobody
  re-checks a file the gate blessed. Ship the bypass as the gate's test.

- **Declare an answer over an enum as an allowlist**, never a denylist. A
  denylist admits every variant that does not exist yet from the moment it
  lands; an allowlist refuses the new one until someone decides.
