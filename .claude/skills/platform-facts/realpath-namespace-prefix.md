<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# `realpathSync` keeps the `\\?\` prefix only where nothing resolved

Node's JS `realpathSync` builds its answer from the argument it was handed.
Where it answers, a namespaced path comes back namespaced when no component
was a link, and as `readlink`'s un-prefixed target when one was — two answers
over one file differing by the prefix alone, decided only by how that file was
installed (pnpm's linked store against a plain copy). `realpathSync.native`
(libuv) strips the prefix unconditionally.

Through node 22 it does not answer at all on win32: it lstats the root it
splits off its argument before walking, reads `\\?\C:\…`'s leading `\\` as a
UNC root, hands that root to the binding unstripped, and throws on every
namespaced drive path. Node 24 strips the prefix for that one probe; it is not
backported, and `engines` admits 22. The callback `fs.realpath` is the same
JS walk with the same root probe, handing the error to its callback instead of
throwing it. `realpathSync.native`, `realpath.native`, and
`fs.promises.realpath` are the native binding, no root split, prefix stripped.
So a namespaced path goes to a native form, never a JS one.

A namespaced answer that is **compared** rather than handed back to an fs call
is folded out of the namespaced alphabet first — `plainPath` (`src/paths.ts`)
is the idiom, `namespacedJoin`'s inverse — on every leg of the comparison. With
the native call the answer's fold is a no-op, and `plainPath` is load-bearing
on the throwing leg alone. The fold is unconditional: no posix path or posix
`realpathSync` answer can begin with the prefix, so nothing is gated on the
platform.

**Source:** unverified — no document, issue, probe or exact node version recorded.
