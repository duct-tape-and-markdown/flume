/**
 * The queue's post-write check as the provider runs it: one process, the
 * provider's payload on stdin, the refusal on stdout
 * (`queueWriteOutcome`, `harness/queueWriteHook.ts`, which decides what to
 * say).
 *
 * **Nothing imports this module, and that is the job it has.** The check
 * loads the consumer's chain to decode the queue the way that chain's own
 * gate will, and loading a chain reaches a second instance of every module
 * the package ships — so a script that ran on being imported would run again
 * inside the process already running it, over a stdin the first pass drained.
 * The command naming this file is composed from its sibling's path rather
 * than from an import (`siblingScript`, `src/selfScript.ts`), which is what
 * keeps it out of that graph.
 *
 * A failure the check cannot answer with a verdict exits non-zero with the
 * reason on stderr, where the provider shows it rather than feeding it to the
 * agent as a refusal the queue never made (`.claude/rules/engineering.md`,
 * *Loud or nothing*).
 */

import { queueWriteOutcome } from "./queueWriteHook.js";
import { thrownMessage } from "../src/thrown.js";

/** Everything on a readable stream, as one string. */
async function readAll(stream: NodeJS.ReadStream): Promise<string> {
  stream.setEncoding("utf8");
  let text = "";
  for await (const chunk of stream) text += chunk as string;
  return text;
}

readAll(process.stdin)
  .then((input) => queueWriteOutcome(process.argv.slice(2), input))
  .then((stdout) => {
    if (stdout) process.stdout.write(stdout);
  })
  .catch((err: unknown) => {
    process.stderr.write(`${thrownMessage(err)}\n`);
    process.exitCode = 1;
  });
