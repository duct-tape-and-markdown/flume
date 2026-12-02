<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A pnpm `.bin` shim can resolve its own tool from every tree

With `extend-node-path` on, which is pnpm's default, a `node_modules/.bin/<tool>`
shim exports `NODE_PATH` holding the shimmed package's virtual-store
directories, including `.pnpm/<pkg>@<ver>/node_modules`, which links the
package itself beside each of its dependencies. In a process that shim
spawned, a bare specifier naming the tool or any dependency of the tool
resolves from **any** directory, including one with no `node_modules`; the
project's other dependencies do not. A shim written with the setting off
exports none, and a shim keeps the form it was written with across a repeat
install, so two trees on one pnpm can disagree: here a provisioned worktree's
shim carries `NODE_PATH` and the primary checkout's older one does not.

So a fixture standing in for a tree where the tool is absent cannot be a bare
temp directory: it is inert under the package manager's own test command
wherever the shim exports `NODE_PATH`, and sound under a direct
`node <entry>` spawn, which is how such a case ships green and vacuous. Arm
the tree structurally: plant `node_modules/<tool>/package.json` exporting
something other than the subpath under test, since the nearest
`node_modules` answers ahead of every `NODE_PATH` entry, whatever the shim
put there.

**Source:** Observed on pnpm 10.26 (a provisioned worktree's shim carrying `NODE_PATH`, the primary checkout's older one not).
