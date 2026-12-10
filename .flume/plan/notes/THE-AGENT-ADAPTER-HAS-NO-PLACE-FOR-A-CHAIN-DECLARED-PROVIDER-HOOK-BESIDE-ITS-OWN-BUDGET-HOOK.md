# The adapter takes declared hooks; the package's own check is still owed

Landed: `ClaudeCodeOptions.hooks` (`ProviderHook`: event, optional matcher,
argv command), merged per event with the budget hook's registration, and
`hostShellCommand` (`src/shellWord.ts`) as the one home both composers render
a command line through.

**The engine half only.** `spec/harness.md`, *The prompts and their
discipline* rules two things; this entry's `home` is the engine, so the
capability shipped and nothing in `harness/` declares a hook yet. The
write-time queue-decode check for the plan slices is still prose. The agent
it would hang off is `agentFactory` (`harness/agent.ts`), which already maps
each declared field onto the engine option of the same name.

**No matcher default.** A declaration carrying no `matcher` reaches the
provider as a group with no matcher key; the adapter fills none in. A caller
wanting every tool call spells `"*"`, as the budget's own hook does.

**Debt, second noting: `tests/claudeCode.test.ts` shape.** Its first
describe, titled for the outputFormat flags, now holds the format flags, the
model flag, the MCP and settings-source flags, the memory exclusions, the
one-word settings composition, and the declared hooks — six subjects under a
title naming one. The split is behavior-free, so debt rather than an entry,
but it is the same shape a8c074b6c split the CLI suite for; the lens is
`engineering.md`, *A module is one job*, read over a test file.

**Two provider event names entered the excuse list.** `PostToolUse` and
`SessionStart` are now in `tests/helpers/external-vocabulary.json`: the
authoring page backticks them and the package holds no such surface, which is
`enabledPlugins`' reason already in that file.
