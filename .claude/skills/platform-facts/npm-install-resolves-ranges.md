<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# `npm install` resolves every manifest range from the registry, whatever the install supplies

`npm install <tarball>` still resolves each range the manifest names against
the registry before it reconciles `node_modules`. A manifest naming
`@dtmd/flume@^X.Y.Z` on a release-cut commit — that version tagged, not yet
published — makes any later `npm install` in that directory exit `ETARGET`
on a lookup unrelated to what it was asked to install.

So a step that installs a pack into a consumer whose manifest names the
package's own unpublished version cannot install anything else afterward.
Give the pack a consumer directory of its own, with the tarball as the only
handoff between steps; the install order within one step is that step's to
declare at its site.

**Source:** Measured against the packed 0.16.0 while shipping the adoption smoke.
