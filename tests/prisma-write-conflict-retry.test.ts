import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import {
  isPrismaWriteConflict,
  withPrismaWriteConflictRetry,
} from "../lib/prisma-write-conflict-retry";
import { BUILD_PLAN_RETRY } from "../lib/engine/build-plan";

describe("Prisma write-conflict retry", () => {
  it("recognizes only Prisma P2034-shaped errors", () => {
    assert.equal(isPrismaWriteConflict({ code: "P2034" }), true);
    assert.equal(isPrismaWriteConflict({ code: "P2002" }), false);
    assert.equal(isPrismaWriteConflict(new Error("P2034")), false);
    assert.equal(isPrismaWriteConflict(null), false);
  });

  it("restarts the complete operation after bounded write conflicts", async () => {
    let attempts = 0;
    const retries: number[] = [];

    const result = await withPrismaWriteConflictRetry(async () => {
      attempts += 1;
      if (attempts < 3) throw { code: "P2034" };
      return "committed";
    }, {
      maxAttempts: 3,
      baseDelayMs: 0,
      onRetry: ({ attempt }) => retries.push(attempt),
    });

    assert.equal(result, "committed");
    assert.equal(attempts, 3);
    assert.deepEqual(retries, [1, 2]);
  });

  it("does not retry unrelated database or application failures", async () => {
    let attempts = 0;
    const failure = { code: "P2003" };

    await assert.rejects(
      withPrismaWriteConflictRetry(async () => {
        attempts += 1;
        throw failure;
      }, { maxAttempts: 5, baseDelayMs: 0 }),
      (error) => error === failure,
    );
    assert.equal(attempts, 1);
  });

  // Serializable Build Plan transactions for different tenders, run at once, failed together and
  // their immediate retries failed together again (BUILD_PLAN_AUTOMATION_CONFLICT in
  // owner-workflow-complete-postgres under parallel load). Jitter spreads the waits apart.
  it("spreads each wait over 50%-150% of its nominal value when jitter is on", async () => {
    const waits = async (random: number) => {
      const delays: number[] = [];
      let attempts = 0;
      await withPrismaWriteConflictRetry(async () => {
        attempts += 1;
        if (attempts < 3) throw { code: "P2034" };
        return "committed";
      }, { maxAttempts: 3, baseDelayMs: 4, jitter: true, random: () => random,
           onRetry: ({ delayMs }) => delays.push(delayMs) });
      return delays;
    };
    assert.deepEqual(await waits(0), [2, 4]);          // 50% of 4 ms and 8 ms
    assert.deepEqual(await waits(0.5), [4, 8]);        // nominal
    assert.deepEqual(await waits(0.999), [6, 12]);     // just under 150%
  });

  it("keeps exact linear waits without jitter", async () => {
    const delays: number[] = [];
    let attempts = 0;
    await withPrismaWriteConflictRetry(async () => {
      attempts += 1;
      if (attempts < 3) throw { code: "P2034" };
      return "committed";
    }, { maxAttempts: 3, baseDelayMs: 1, random: () => 0, onRetry: ({ delayMs }) => delays.push(delayMs) });
    assert.deepEqual(delays, [1, 2]);
  });

  it("gives Build Plan transactions five jittered attempts", () => {
    assert.deepEqual(BUILD_PLAN_RETRY, { maxAttempts: 5, baseDelayMs: 100, jitter: true });
  });

  it("rethrows P2034 after the configured final attempt", async () => {
    let attempts = 0;
    await assert.rejects(
      withPrismaWriteConflictRetry(async () => {
        attempts += 1;
        throw { code: "P2034" };
      }, { maxAttempts: 3, baseDelayMs: 0 }),
      (error) => isPrismaWriteConflict(error),
    );
    assert.equal(attempts, 3);
  });
});
