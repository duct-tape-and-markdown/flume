<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Caps and counts

A cap is fine; a cap that reads as the whole set is a lie (`engineering.md`,
*Loud or nothing*).

- A capped array's `.length` is "how many I kept", never "how many there
  are". Carry the total beside the slice.

- When the total is not otherwise known, over-fetch by one (`limit + 1`) and
  report saturation as "at least N", never as N.

- **This governs prose output too.** A log line, verdict, or rendered prompt
  that names the first N of something says `+K more` for the rest; an
  audit or sweep that walked less than it claims names what it skipped.
