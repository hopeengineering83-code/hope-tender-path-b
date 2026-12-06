import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CANONICAL_AI_PROVIDER_ORDER } from "../lib/ai-provider-registry";
import {
  DIAGNOSTIC_MAX_CONCURRENCY,
  DIAGNOSTIC_TOTAL_BUDGET_MS,
  diagnosticProviderBudgetMs,
  runProviderDiagnosticBatch,
  withDiagnosticTimeout,
} from "../lib/provider-diagnostic-budget";

describe("bounded admin provider diagnostics", () => {
  it("gives all ten providers up to 8 seconds within the 24-second call budget", () => {
    const count = CANONICAL_AI_PROVIDER_ORDER.length;
    assert.equal(count, 10);
    assert.equal(diagnosticProviderBudgetMs(count), 8000);
    assert.ok(Math.ceil(count / DIAGNOSTIC_MAX_CONCURRENCY) *
      diagnosticProviderBudgetMs(count) <= DIAGNOSTIC_TOTAL_BUDGET_MS);
    assert.equal(diagnosticProviderBudgetMs(1), 24000);
    assert.equal(diagnosticProviderBudgetMs(13), 6000);
  });

  it("limits concurrency, performs one call per requested provider and preserves input order", async () => {
    let active = 0;
    let peak = 0;
    const calls: number[] = [];
    const input = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const results = await runProviderDiagnosticBatch(input, async (id, budget) => {
      calls.push(id);
      assert.equal(budget, 8000);
      active++;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 5 - id % 4));
      active--;
      return id;
    });
    assert.equal(peak, 4);
    assert.deepEqual(calls, input);
    assert.deepEqual(results, input);
    const single = await runProviderDiagnosticBatch(["zai"], async (id, budget) => [id, budget]);
    assert.deepEqual(single, [["zai", 24000]]);
  });

  it("aborts a request/body read when the deadline expires", async () => {
    let aborted = false;
    await assert.rejects(withDiagnosticTimeout(10, signal => new Promise<string>((_, reject) => {
      signal.addEventListener("abort", () => {
        aborted = true;
        reject(signal.reason);
      }, { once: true });
    })), /Request timed out after 10ms/);
    assert.equal(aborted, true);
  });

  it("returns successful responses without aborting them", async () => {
    let signal: AbortSignal | undefined;
    const result = await withDiagnosticTimeout(100, async s => {
      signal = s;
      return "PING";
    });
    assert.equal(result, "PING");
    assert.equal(signal?.aborted, false);
  });
});
