<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A reaped pid returns to the host's allocation pool

Never plant a "dead" pid harvested from a child that just exited: between the
harvest and the read under test the number can name an unrelated live process,
and the liveness check under test refuses with nothing wrong in the code. Mint
one above the host's range and probe it with signal 0 at the point of use — one
helper is the door (`tests/helpers/deadPid.ts`), and its refusal is the whole
defence, since no decidable scan separates a dead-holder plant from a
legitimate live-child pid read. win32 recycles soonest, which is why that
lane reds first.

**Source:** unverified — no document or probe recorded; observed as the win32 lane failing first.
