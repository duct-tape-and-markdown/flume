/**
 * The record a fake agent body's throw reaches its case through
 * (`runAgentBody`, `tests/helpers/dispatcherFixture.ts`), covered from the
 * default lane — the lane that runs under the build's `afterMerge` gate.
 *
 * Every ordering case in the dispatcher suite (its parts are named in `tests/helpers/dispatcherSuite.ts`) holds a wait or a probe inside
 * one entry's agent body, and in a green run the recorder is read with
 * nothing in it: no body throws, so the path that carries a dropped
 * assertion past the engine's absorption of it is exercised by none of them
 * (`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*).
 * Pinned here, where a body throws on purpose.
 *
 * The fixture is reached through its namespace: a door it does not have yet
 * is then a property that reds the case calling it, where a missing named
 * import is a link error that collects no case and says nothing about any of
 * them.
 */

import { expect, it } from "vitest";

import * as dispatcherFixture from "./helpers/dispatcherFixture.ts";
import { expectNoFindings } from "./helpers/repoProgram.ts";

it("a fake agent body's throw that is not a blown wait reaches the case that held it", async () => {
  dispatcherFixture.forgetAgentBodyThrows();

  // The shape a wave's own ledger rewrite leaves: a probe inside the body
  // read the queue the rewrite was taking a file out of, and the read
  // refused. No wait blew — the probe never reached its ceiling — so a
  // recorder that recognized only that class recorded nothing, and the case
  // read a probe variable left `undefined` with the cause nowhere.
  const enoent = Object.assign(
    new Error("ENOENT: no such file or directory, open 'pending/gone.json'"),
    { code: "ENOENT" },
  );
  await expect(
    dispatcherFixture.runAgentBody(() => Promise.reject(enoent)),
  ).rejects.toBe(enoent);

  // Rethrown unchanged, so what the engine does with it is still the
  // engine's; recorded, so the assertion the body dropped reaches the case.
  const recorded = dispatcherFixture.throwsInAgentBodies();
  expect(recorded).toHaveLength(1);
  expect(recorded[0]).toBe(enoent.message);

  // And the guard every ordering case holds before its verdict reds on it, in
  // the throw's own words rather than as a wrong value.
  expect(() =>
    expectNoFindings(dispatcherFixture.throwsInAgentBodies()),
  ).toThrow(/ENOENT/);
});

it("a fake agent body that throws as its own subject stays absorbed", async () => {
  dispatcherFixture.forgetAgentBodyThrows();

  // Non-vacuity: the recorder is live in this case, so the empty record below
  // is the declared class being left out and not a recorder that was off.
  await expect(
    dispatcherFixture.runAgentBody(() =>
      Promise.reject(new Error("an assertion this body dropped")),
    ),
  ).rejects.toThrow("an assertion this body dropped");
  expect(dispatcherFixture.throwsInAgentBodies()).toHaveLength(1);
  dispatcherFixture.forgetAgentBodyThrows();

  const subject = new dispatcherFixture.SubjectThrow(
    "the thrown invocation this case is about",
  );
  await expect(
    dispatcherFixture.runAgentBody(() => Promise.reject(subject)),
  ).rejects.toBe(subject);

  // Nothing recorded: the case reads its verdict off the tick that absorbed
  // the throw, and the guard it may hold beside that verdict stays green over
  // a throw the case made on purpose.
  expect(dispatcherFixture.throwsInAgentBodies()).toEqual([]);
  expectNoFindings(dispatcherFixture.throwsInAgentBodies());
});
