/**
 * The door a case reads the queue directory on disk through (`queueOnDisk`,
 * `tests/helpers/dispatcherFixture.ts`), in both of its forms: the settled
 * read a case takes once its tick returned, and the probe a fake agent body
 * polls the live queue with while the wave rewrites it underneath. Covered
 * from the default lane — the lane that runs under the build's `afterMerge`
 * gate.
 *
 * Neither path that matters is taken by a green run of the dispatcher suite (its parts are named in `tests/helpers/dispatcherSuite.ts`): the
 * queue those cases read always parses, and the rewrite is usually finished
 * before the probe next looks. Pinned here, where both inputs are built on
 * purpose (`.claude/rules/engineering.md`, *A green verdict is proven
 * non-vacuous*).
 *
 * The fixture is reached through its namespace: a door it does not have yet
 * is then a property that reds the case calling it, where a missing named
 * import is a link error that collects no case and says nothing about any of
 * them.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { entryFileName, type PendingEntry } from "../src/PendingSchema.ts";
import * as pendingLedger from "../src/pendingLedger.ts";
import * as dispatcherFixture from "./helpers/dispatcherFixture.ts";
import { mkFixtureRoot } from "./helpers/fixtureRoot.ts";

const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

/** One valid entry, as the engine's own schema admits it. */
const entry = (tag: string): PendingEntry => ({
  tag,
  gate: { kind: "open" },
  dependsOnForks: [],
  kind: "work",
  files: {
    new: [],
    edit: [{ path: `src/${tag.toLowerCase()}.ts`, description: "edit" }],
    retire: [],
  },
});

/**
 * A state root of this suite's own with `tags` standing in its queue
 * directory, each in the file the engine names it by (`entryFileName`,
 * `src/PendingSchema.ts`) — the reads below resolve what the ship's own
 * rewrite would be taking out, so the names have to be the ones it writes.
 */
async function plantQueue(
  tags: readonly string[],
): Promise<{ stateRoot: string; queueDir: string }> {
  const root = await mkFixtureRoot("flume-queue-probe-");
  roots.push(root);
  const stateRoot = join(root, ".flume");
  const queueDir = join(stateRoot, "plan", "pending");
  await mkdir(queueDir, { recursive: true });
  for (const tag of tags) {
    writeFileSync(
      join(queueDir, entryFileName(tag)),
      JSON.stringify(entry(tag), null, 2) + "\n",
      "utf8",
    );
  }
  return { stateRoot, queueDir };
}

it("a queue probe polling through the ledger rewrite reads a vanished entry file as not yet", async () => {
  const { stateRoot, queueDir } = await plantQueue(["LIVE"]);

  // Non-vacuity: settled, the probe reads the queue standing here — so the
  // not-yet below is the fold and not a probe answering over nothing.
  expect(
    dispatcherFixture.queueOnDiskProbe(stateRoot, queueDir)?.map((e) => e.tag),
  ).toEqual(["LIVE"]);

  // The input is the failure a vanished entry file really raises, taken from
  // the host rather than built by hand: the listing named the file and the
  // open found it gone. Handed to the read, because a synchronous reader
  // cannot be interrupted between its listing and its opens from the one
  // thread it runs on — the rewrite wins that window on a loaded host, and
  // nothing in this process can stage it.
  const vanished = ((): NodeJS.ErrnoException => {
    try {
      readFileSync(join(queueDir, entryFileName("GONE")), "utf8");
    } catch (err) {
      return err as NodeJS.ErrnoException;
    }
    throw new Error("the entry file planted as vanished was readable");
  })();
  expect(vanished.code).toBe("ENOENT");

  vi.spyOn(pendingLedger, "readQueueOnDisk").mockImplementationOnce(() => {
    throw vanished;
  });

  expect(
    dispatcherFixture.queueOnDiskProbe(stateRoot, queueDir),
  ).toBeUndefined();
});

it("a settled queue read over an entry file that does not parse refuses", async () => {
  const { stateRoot, queueDir } = await plantQueue(["LIVE"]);
  const torn = entryFileName("TORN");
  writeFileSync(join(queueDir, torn), "{\n", "utf8");

  // Non-vacuity: the listing really holds both files, so the refusal below is
  // over a queue the reader reached rather than over an empty directory.
  expect(pendingLedger.readQueueOnDisk(stateRoot, queueDir)).toHaveLength(2);

  // Named: the file and the reason. A read that dropped whatever it could not
  // parse would answer the one-entry queue a case then asserts on, which
  // reads as a queue the tick retired (`.claude/rules/engineering.md`, *Loud
  // or nothing*).
  const refusal = ((): Error => {
    try {
      dispatcherFixture.queueOnDisk(stateRoot, queueDir);
    } catch (err) {
      return err as Error;
    }
    throw new Error("the unparseable queue was read as entries");
  })();
  expect(refusal.message).toContain(torn);
  expect(refusal.message).toContain("did not parse");
});
