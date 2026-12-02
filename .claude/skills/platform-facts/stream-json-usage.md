<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# stream-json assistant events carry per-message usage

`claude -p --output-format stream-json --verbose` emits each `assistant`
event with the API message whole, `message.usage` included: `input_tokens`,
`cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`.
Their sum less output is the context that turn occupied, so a reader of the
stream — or of the session transcript the same events land in — knows the
live context size after every turn. The headless documentation describes
usage on the final `result` event only, so a reader that trusts the page
builds a budget on the result and learns nothing until the run is over.
The fact expires when an
`assistant` event arrives without `message.usage`, at which point the
budget hook's transcript read returns nothing and the hook says so.

**Source:** Measured on a captured session, 2026-09-24.
