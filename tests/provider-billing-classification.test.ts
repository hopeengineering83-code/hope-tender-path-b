import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyAiError } from "../lib/ai-provider-health";

describe("provider billing classification", () => {
  it("classifies payment-required errors carrying generic quota fields as billing", () => {
    assert.equal(classifyAiError(new Error('HTTP 402: {"error":{"message":"Payment required to access this resource","param":"quota","code":"payment_required"}}')), "BILLING");
  });
  it("classifies exhausted OpenAI account credits despite HTTP 429", () => {
    assert.equal(classifyAiError(new Error('HTTP 429: {"error":{"message":"You have no credits remaining","type":"insufficient_quota","code":"credit_balance_exhausted"}}')), "BILLING");
    assert.equal(classifyAiError(new Error('HTTP 429: {"error":{"code":"insufficient_quota"}}')), "BILLING");
  });
  it("preserves ordinary transient rate limits and invalid credentials", () => {
    assert.equal(classifyAiError(new Error("HTTP 429 Too Many Requests")), "RATE_LIMIT");
    assert.equal(classifyAiError(new Error("429 quota exceeded")), "RATE_LIMIT");
    assert.equal(classifyAiError(new Error("HTTP 401 Invalid API key")), "AUTH");
  });
  it("preserves other provider failures", () => {
    assert.equal(classifyAiError(new Error("HTTP 402 Insufficient Balance")), "BILLING");
    assert.equal(classifyAiError(new Error("Request timed out")), "TIMEOUT");
    assert.equal(classifyAiError(new Error("HTTP 503 Service Unavailable")), "PROVIDER_ERROR");
  });
});
