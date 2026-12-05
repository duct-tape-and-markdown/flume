/**
 * `withTerminalRenderer` (`src/terminalRender.ts`): the condensed lines it
 * prints, the tool-argument summaries behind them, and the `AgentUsage` the
 * same read lifts off a `result` event.
 *
 * A hand-written agent emits the stream throughout: the renderer's subject
 * is what it does with NDJSON it is handed, and that the provider's own
 * stream is read the same way is `tests/streamJson.test.ts`'s agreement
 * gates.
 */

import { describe, expect, it } from "vitest";
import { sep } from "node:path";

import { withTerminalRenderer, extractResultUsage } from "../src/terminalRender.ts";
import type { Agent, AgentResult } from "../src/Agent.ts";

describe("withTerminalRenderer", () => {
  function ndjson(...events: unknown[]): string {
    return events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  }

  /**
   * The lines the real decorator emitted for the events it was handed, blanks
   * dropped.
   *
   * A drop claim reads the render of its own event through this, never a
   * `not.toContain` over the whole transcript's render: that subject also
   * carries every line the other events produced — the tool summary quotes a
   * command, the tag quotes the cwd — so the case would turn on what those
   * happen to spell (`.claude/rules/posture-sweep.md`, *A negative assertion
   * over a whole rendered artifact*).
   */
  async function renderedLines(
    cwd: string,
    ...events: unknown[]
  ): Promise<string[]> {
    const stream = ndjson(...events);
    const captured: string[] = [];
    await withTerminalRenderer({
      name: "fake",
      async invoke(inv) {
        inv.onStdout?.(stream);
        return { exitCode: 0, stdout: stream, stderr: "" };
      },
    }).invoke({ cwd, prompt: "", onStdout: (chunk) => captured.push(chunk) });
    return captured
      .join("")
      .split("\n")
      .filter((line) => line !== "");
  }

  it("parses NDJSON, renders tool_use + result, drops thinking/text/system/tool_result", async () => {
    const init = { type: "system", subtype: "init", session_id: "abc" };
    const mixedTurn = {
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "should-not-appear" },
          { type: "text", text: "should-not-appear-text" },
          { type: "tool_use", name: "Bash", input: { command: "ls -la" } },
        ],
      },
    };
    const proseOnly = {
      type: "assistant",
      message: {
        content: [{ type: "text", text: "prose-only turn, drop me" }],
      },
    };
    const toolResult = {
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "x", content: "tool-output" },
        ],
      },
    };
    const result = {
      type: "result",
      num_turns: 3,
      usage: { input_tokens: 1234, output_tokens: 5678 },
      total_cost_usd: 0.123,
      duration_ms: 2500,
    };
    const stream = ndjson(init, mixedTurn, proseOnly, toolResult, result);

    const fake: Agent = {
      name: "fake",
      async invoke(inv) {
        // Split mid-line to exercise the internal line buffer.
        const mid = Math.floor(stream.length / 2);
        inv.onStdout?.(stream.slice(0, mid));
        inv.onStdout?.(stream.slice(mid));
        return { exitCode: 0, stdout: stream, stderr: "" };
      },
    };

    const captured: string[] = [];
    const wrapped = withTerminalRenderer(fake);
    await wrapped.invoke({
      cwd: "/work/foo",
      prompt: "",
      onStdout: (chunk) => captured.push(chunk),
    });

    const out = captured.join("");
    expect(wrapped.name).toBe("fake+render");
    expect(out).toContain("[foo] Bash(ls -la)\n");
    expect(out).toContain("[foo] result");
    expect(out).toContain("3 turns");
    expect(out).toContain("1.2k in");
    expect(out).toContain("5.7k out");
    expect(out).toContain("$0.123");
    expect(out).toContain("2.5s");

    // The drops, each read over the lines its own event produced rather than
    // over `out`. Stated as the whole of that render, so a leak of any kind —
    // the thinking block, the dropped turn's prose, the tool payload, the
    // event envelope itself — reds the arm it belongs to: an event the
    // renderer drops produces nothing at all, and the mixed turn produces its
    // one kept block and no more.
    expect(await renderedLines("/work/foo", init)).toEqual([]);
    expect(await renderedLines("/work/foo", proseOnly)).toEqual([]);
    expect(await renderedLines("/work/foo", toolResult)).toEqual([]);
    expect(await renderedLines("/work/foo", mixedTurn)).toEqual([
      "[foo] Bash(ls -la)",
    ]);
    expect(await renderedLines("/work/foo", result)).toEqual([
      "[foo] result · 3 turns · 1.2k in · 5.7k out · $0.123 · 2.5s",
    ]);
  });

  describe("default tag", () => {
    /**
     * Renders one `tool_use` event, whose summary is short enough that the
     * tag prefix is the whole of the rest of the line. A stream-json stream,
     * specifically: the settle leg adds its own tagged notice to a stream
     * carrying no event at all, which would make this arm's subject the
     * notice's tag as much as the rendered line's.
     */
    async function defaultTagOutputFor(cwd: string): Promise<string> {
      const fake: Agent = {
        name: "fake",
        async invoke(inv) {
          inv.onStdout?.(
            ndjson({
              type: "assistant",
              message: { content: [{ type: "tool_use", name: "Ping" }] },
            }),
          );
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      };
      const captured: string[] = [];
      await withTerminalRenderer(fake).invoke({
        cwd,
        prompt: "",
        onStdout: (chunk) => captured.push(chunk),
      });
      return captured.join("");
    }

    it("renders the leaf dir for a POSIX-style cwd", async () => {
      expect(await defaultTagOutputFor("/work/wt-agent-1")).toBe(
        "[wt-agent-1] Ping\n",
      );
    });

    // path.basename only treats "\" as a separator on win32 hosts, so the
    // drive-lettered regression is only observable there.
    it.runIf(process.platform === "win32")(
      "renders the leaf dir, not the full path, for a drive-lettered backslash cwd",
      async () => {
        expect(
          await defaultTagOutputFor(
            "C:\\Users\\dev\\repo\\.flume\\worktrees\\wt-agent-1",
          ),
        ).toBe("[wt-agent-1] Ping\n");
      },
    );

    it("falls back to [tick] when the cwd is a bare root", async () => {
      expect(await defaultTagOutputFor(sep)).toBe("[tick] Ping\n");
    });
  });

  describe("file_path relativizing", () => {
    async function readLineFor(cwd: string, filePath: string): Promise<string> {
      const stream =
        JSON.stringify({
          type: "assistant",
          message: {
            content: [
              { type: "tool_use", name: "Read", input: { file_path: filePath } },
            ],
          },
        }) + "\n";
      const fake: Agent = {
        name: "fake",
        async invoke(inv) {
          inv.onStdout?.(stream);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      };
      const captured: string[] = [];
      await withTerminalRenderer(fake).invoke({
        cwd,
        prompt: "",
        onStdout: (chunk) => captured.push(chunk),
      });
      return captured.join("");
    }

    it("renders relative under a backslash-separated cwd", async () => {
      expect(
        await readLineFor(
          "C:\\Users\\dev\\repo",
          "C:\\Users\\dev\\repo\\src\\Agent.ts",
        ),
      ).toContain("Read(src\\Agent.ts)\n");
    });

    it("keeps rendering relative under a POSIX cwd", async () => {
      expect(await readLineFor("/work/repo", "/work/repo/src/Agent.ts")).toContain(
        "Read(src/Agent.ts)\n",
      );
    });
  });

  it("the terminal renderer emits a non-JSON line trimmed behind the tag prefix", async () => {
    // A win32 child's CRLF leaves the CR on the line, and indented stray
    // output keeps its leading run — both differ from the trimmed form.
    const raw = "   warning: something off\r\n";
    const fake: Agent = {
      name: "fake",
      async invoke(inv) {
        inv.onStdout?.(raw);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };
    const captured: string[] = [];
    const wrapped = withTerminalRenderer(fake, { tag: () => "[T]" });
    await wrapped.invoke({
      cwd: "/x",
      prompt: "",
      onStdout: (chunk) => captured.push(chunk),
    });
    const line = raw.replace(/\n$/, "");
    expect(line).not.toBe(line.trim());
    // Two lines, claimed as a count rather than as a negative over the
    // render: the trimmed passthrough, then the notice this no-event stream
    // earns at the settle (pinned on its own arms below).
    const lines = captured.join("").split("\n").filter((l) => l !== "");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("[T] warning: something off");
  });
});

describe("extractResultUsage — usage/cost facts off a stream-json result event", () => {
  it("extracts turns, duration, token counts, and a single-model modelUsage key", () => {
    const usage = extractResultUsage({
      type: "result",
      num_turns: 3,
      duration_ms: 2500,
      usage: {
        input_tokens: 1234,
        output_tokens: 5678,
        cache_creation_input_tokens: 10,
        cache_read_input_tokens: 20,
      },
      modelUsage: {
        "claude-fable-5-1": { inputTokens: 1234, outputTokens: 5678 },
      },
    });
    expect(usage).toEqual({
      model: "claude-fable-5-1",
      turns: 3,
      durationMs: 2500,
      inputTokens: 1234,
      outputTokens: 5678,
      cacheCreationInputTokens: 10,
      cacheReadInputTokens: 20,
    });
  });

  it("leaves a field the result event didn't report absent, not zero", () => {
    const usage = extractResultUsage({
      type: "result",
      num_turns: 1,
      usage: { input_tokens: 2 },
    });
    expect(usage).toEqual({ turns: 1, inputTokens: 2 });
    expect("durationMs" in usage).toBe(false);
    expect("outputTokens" in usage).toBe(false);
    expect("cacheCreationInputTokens" in usage).toBe(false);
    expect("cacheReadInputTokens" in usage).toBe(false);
    expect("model" in usage).toBe(false);
  });

  it("the usage decode lifts the result event's total_cost_usd onto costUsd", () => {
    const usage = extractResultUsage({
      type: "result",
      num_turns: 1,
      duration_ms: 900,
      total_cost_usd: 0.4213,
      usage: { input_tokens: 11, output_tokens: 22 },
    });
    expect(usage.costUsd).toBe(0.4213);
    // Same decode as the token fields, not a second pass: one call yields
    // both, and neither is rounded to the renderer's display precision.
    expect(usage).toEqual({
      turns: 1,
      durationMs: 900,
      costUsd: 0.4213,
      inputTokens: 11,
      outputTokens: 22,
    });
  });

  it("leaves costUsd absent when the result event reports no total_cost_usd", () => {
    const usage = extractResultUsage({
      type: "result",
      num_turns: 1,
      usage: { input_tokens: 2 },
    });
    expect("costUsd" in usage).toBe(false);
  });

  it("leaves model absent when modelUsage names more than one model — ambiguous, not guessed", () => {
    const usage = extractResultUsage({
      type: "result",
      modelUsage: {
        "claude-haiku-4-5-20251001": {},
        "claude-fable-5-1": {},
      },
    });
    expect("model" in usage).toBe(false);
  });
});

describe("withTerminalRenderer merges extractResultUsage's reading onto the resolved AgentResult", () => {
  function ndjson(...events: unknown[]): string {
    return events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  }

  it("attaches usage when the transcript carries a result event", async () => {
    const stream = ndjson(
      { type: "system", subtype: "init" },
      {
        type: "result",
        num_turns: 2,
        duration_ms: 1000,
        usage: { input_tokens: 5, output_tokens: 7 },
        modelUsage: { "claude-fable-5-1": {} },
      },
    );
    const fake: Agent = {
      name: "fake",
      async invoke(inv) {
        inv.onStdout?.(stream);
        return { exitCode: 0, stdout: stream, stderr: "" };
      },
    };
    const result = await withTerminalRenderer(fake).invoke({
      cwd: "/work/foo",
      prompt: "",
    });
    expect(result.usage).toEqual({
      model: "claude-fable-5-1",
      turns: 2,
      durationMs: 1000,
      inputTokens: 5,
      outputTokens: 7,
    });
  });

  it("leaves usage undefined when the transcript carries no result event", async () => {
    const fake: Agent = {
      name: "fake",
      async invoke(inv) {
        inv.onStdout?.(ndjson({ type: "system", subtype: "init" }));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };
    const result = await withTerminalRenderer(fake).invoke({
      cwd: "/work/foo",
      prompt: "",
    });
    expect(result.usage).toBeUndefined();
  });
});

describe("the terminal result line and the reported usage are one decode", () => {
  function ndjson(...events: unknown[]): string {
    return events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  }

  // Drives the real renderer over a real transcript and hands back both
  // sides of the seam — the line it printed and the usage it resolved —
  // so neither is re-derived by the test's own hand.
  async function renderOne(event: unknown) {
    const stream = ndjson(event);
    const fake: Agent = {
      name: "fake",
      async invoke(inv) {
        inv.onStdout?.(stream);
        return { exitCode: 0, stdout: stream, stderr: "" };
      },
    };
    const captured: string[] = [];
    const result = await withTerminalRenderer(fake).invoke({
      cwd: "/work/foo",
      prompt: "",
      onStdout: (chunk) => captured.push(chunk),
    });
    return { line: captured.join("").trim(), usage: result.usage };
  }

  it("a rendered result line reports the same turn, token and cost figures the invocation's usage reports", async () => {
    const { line, usage } = await renderOne({
      type: "result",
      num_turns: 3,
      duration_ms: 2500,
      total_cost_usd: 0.123,
      usage: { input_tokens: 1234, output_tokens: 5678 },
    });
    // Vacuity: every figure the line prints was carried by the event, so
    // the comparisons below are over five present fields, not absences.
    expect(Object.keys(usage ?? {})).toHaveLength(5);
    expect(line).toContain(`${usage!.turns} turns`);
    expect(line).toContain(`$${usage!.costUsd!.toFixed(3)}`);
    expect(line).toContain(`${(usage!.durationMs! / 1000).toFixed(1)}s`);
    expect(usage!.inputTokens).toBe(1234);
    expect(usage!.outputTokens).toBe(5678);
    expect(line).toContain("1.2k in");
    expect(line).toContain("5.7k out");
  });

  it("a token count the result event omits is absent from the line, as it is from the usage", async () => {
    const { line, usage } = await renderOne({
      type: "result",
      num_turns: 2,
      usage: { output_tokens: 9 },
    });
    expect(usage).toEqual({ turns: 2, outputTokens: 9 });
    // The whole line, not a negative over it: an omitted input count is a
    // segment the renderer never emits, never a confident `0 in`.
    expect(line).toBe("[foo] result · 2 turns · 9 out");
  });
});

describe("the settle leg of a stream that carried no stream-json event", () => {
  /**
   * Drives the real decorator over whatever an agent writes to stdout and
   * hands back both sides of the settle: every non-blank rendered line, and
   * the `AgentResult` the invocation resolved with.
   */
  async function renderStdout(
    ...chunks: string[]
  ): Promise<{ lines: string[]; result: AgentResult }> {
    const captured: string[] = [];
    const result = await withTerminalRenderer(
      {
        name: "fake",
        async invoke(inv) {
          for (const chunk of chunks) inv.onStdout?.(chunk);
          return { exitCode: 0, stdout: chunks.join(""), stderr: "" };
        },
      },
      { tag: () => "[T]" },
    ).invoke({
      cwd: "/work/foo",
      prompt: "",
      onStdout: (chunk) => captured.push(chunk),
    });
    return {
      lines: captured.join("").split("\n").filter((line) => line !== ""),
      result,
    };
  }

  const toolUse =
    JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", name: "Bash", input: { command: "ls" } }],
      },
    }) + "\n";

  it("an invocation that produced output and no stream-json event emits one tagged line naming the output format as the likely cause", async () => {
    // What a `"text"`-format agent under this decorator looks like: every
    // line takes the parse-error leg, so the terminal fills up and the
    // misconfiguration reads as a working tick.
    const { lines } = await renderStdout("I read the file\n", "then wrote it\n");
    // Vacuity first: the output the notice is about really was rendered,
    // both lines of it, and the notice is read off the end of that same set.
    expect(lines.slice(0, 2)).toEqual([
      "[T] I read the file",
      "[T] then wrote it",
    ]);
    expect(lines).toHaveLength(3);
    const notice = lines[2]!;
    expect(notice.startsWith("[T] ")).toBe(true);
    expect(notice).toContain("no stream-json event");
    expect(notice).toContain("output format");
    expect(notice).toContain("likely cause");
    expect(notice).toContain('outputFormat: "stream-json"');
  });

  it("an invocation that saw one stream-json event emits no such line", async () => {
    // Claimed as the whole rendered set, so the quiet is the absence of a
    // third line and not a negative over the transcript: the stray line
    // beside a real event still surfaces, the event still renders, and one
    // event is enough for the settle to stay silent.
    const { lines } = await renderStdout("warning: a stray line\n", toolUse);
    expect(lines).toEqual(["[T] warning: a stray line", "[T] Bash(ls)"]);
  });

  it("an invocation that produced no output at all emits no such line", async () => {
    expect((await renderStdout()).lines).toEqual([]);
    // Whitespace is silence too: nothing was misrendered, so there is
    // nothing to report.
    expect((await renderStdout("\n", "   \n")).lines).toEqual([]);
  });

  it("an invocation over a stream carrying no stream-json event still settles with its result", async () => {
    const { lines, result } = await renderStdout("plain text output\n");
    // Vacuity: the stream really did carry non-event output, which is the
    // condition the notice fires on.
    expect(lines[0]).toBe("[T] plain text output");
    expect(result).toEqual({
      exitCode: 0,
      stdout: "plain text output\n",
      stderr: "",
    });
    expect(result.usage).toBeUndefined();
  });

  it("a rejected invocation that produced no stream-json event gets the notice too", async () => {
    // Settled either way: a throw over the same non-stream output has the
    // same cause, and the renderer's line never replaces the rejection. The
    // half-line also pins that the buffer flush precedes the notice.
    const captured: string[] = [];
    const boom = new Error("exit 1");
    await expect(
      withTerminalRenderer(
        {
          name: "fake",
          async invoke(inv) {
            inv.onStdout?.("half a line of text");
            throw boom;
          },
        },
        { tag: () => "[T]" },
      ).invoke({
        cwd: "/work/foo",
        prompt: "",
        onStdout: (chunk) => captured.push(chunk),
      }),
    ).rejects.toBe(boom);
    const lines = captured.join("").split("\n").filter((line) => line !== "");
    expect(lines[0]).toBe("[T] half a line of text");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("no stream-json event");
  });
});
