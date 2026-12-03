<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Filesystem `NAME_MAX` is 255, and scaffolding eats into it

Conservatively shared across ext4, APFS, and NTFS. Any identifier that becomes
a filename must leave room for whatever wraps it — a timestamp prefix, a
suffix, an extension. Size the bound off the **tightest** consumer, compute the
arithmetic at that writer rather than restating the number, and pin it against
the real writer with the longest input the schema accepts.

**Source:** unverified — no document or probe recorded for the shared 255-byte limit.
