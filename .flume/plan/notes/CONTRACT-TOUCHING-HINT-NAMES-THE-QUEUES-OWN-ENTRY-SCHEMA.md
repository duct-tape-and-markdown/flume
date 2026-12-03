# The shared-path list now lives in three prose copies

Shipped: the entry schema joins the entry claims, the locks and the branch
grammar in the `contractTouching` hint and in the field's header class, with
the rule the spec section states — accepting ship marked, requiring ship not
— carried in both.

Observed: that list of shared paths is now written out three times —
`spec/loop.md`, *A run finishes on the contract it started with*, the header
class paragraph in `harness/entryExtension.ts`, and the hint string itself.
Only the hint is pinned by a test; the header paragraph is kept in step with
it by discipline alone, and `spec/loop.md` is the human's. A fourth path
added later can land in the hint and leave the header stale with every gate
green. If plan wants that closed, the cheap shape is a pin asserting the
header class paragraph and the hint name the same set. The doc-section
helper this suite already imports cuts a section's prose out of a page, and
its header states a doc comment's lines take the same reader. An observation, not a
blocker: the list widens rarely, so the drift window is real but slow.
