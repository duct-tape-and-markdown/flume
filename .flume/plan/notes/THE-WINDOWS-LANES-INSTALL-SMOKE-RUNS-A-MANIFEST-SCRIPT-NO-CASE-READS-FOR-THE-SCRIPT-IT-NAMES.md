# The install smoke's third site is read, and the step delimiter is now workflow-agnostic

Shipped in `tests/bin.test.ts`: `installSmokeSites()` discovers every site by
name — a `smoke:`-prefixed manifest script, a workflow step whose `name:` says
install smoke — and the new case holds each to invoking
`scripts/smoke-install.mjs`. The manifest leg (`smoke:install`) was the hole;
both workflow legs keep their stronger site-specific arms (one command only;
the flags the script parses). Both probes bite: re-pointing the script reds the
invocation arm, renaming it out of the `smoke:` family reds the
source-coverage arm rather than shrinking the judged set.

Two things for plan:

- `stepBody` was ci.yml-only — its refusal message hardcoded `CI_WORKFLOW`, so
  no case could read a named step in `release.yml`. It is now `namedStep` (the
  generic delimiter), `stepNames`, and the ci.yml-scoped refusal wrapper that
  keeps its eight callsites. The release-lane cases still filter *all* of
  `runCommands(releaseLines)` and locate their step by matching command text;
  they could name the step now that the delimiter is workflow-agnostic. Debt,
  not a defect: a step renamed on one side is caught by the new case either
  way.

- The windows lane's smoke step is a bare `- run: pnpm run smoke:install`
  (`ci.yml`, no `name:`), so name-based discovery does not see it; it is held
  transitively through the manifest site, which is exactly the link this entry
  closed. A windows lane that someday inlines its own smoke steps would be a
  site the roster misses. Selecting sites by what their bodies mention would
  make the claim circular, so the cheap fix if that drift is ever measured is
  a `name:` on that step, not a wider selector.
