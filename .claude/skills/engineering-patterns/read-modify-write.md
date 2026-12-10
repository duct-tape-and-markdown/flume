<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Read-modify-write of a file on disk

Disk is truth, and every state file is JSON a parser reads back.

- **The base of a write is the raw stored object, never a parsed view.** A
  schema strips keys it does not declare and fills defaults for keys that
  were absent. Writing a parsed view back silently drops a field another
  writer owns and persists a default as if someone chose it. Lay the
  caller's change over the raw object, then validate the result.

## What crosses disk is a JSON round trip

A `Date` comes back a string, a `Set` or `Map` comes back `{}`, and an
`undefined` field comes back absent. Declare the on-disk shape in those
terms; never hand an in-memory type to `JSON.stringify` and assume the
reader gets it back.

**Source:** MDN, `JSON.stringify()` (retrieved 2026-12-10): https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/stringify; probe on node 24.21.0, 2026-12-10: `{ d: new Date(0), s: new Set([1]), m: new Map([[1, 2]]), u: undefined }` stringified to `{"d":"1970-01-01T00:00:00.000Z","s":{},"m":{}}`.
