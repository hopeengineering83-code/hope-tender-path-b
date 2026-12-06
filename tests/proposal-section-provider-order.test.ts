import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const src = readFileSync(path.join(process.cwd(), "lib/ai.ts"), "utf8");

function sliceFunction(name: string): string {
  const start = src.indexOf(`function ${name}`);
  assert.ok(start >= 0, `${name} must exist in lib/ai.ts`);
  // Slice to the next top-level "async function " or "export " after this
  // point as a cheap function-body boundary — good enough for order checks.
  const next = src.indexOf("\nasync function ", start + 20);
  const end = next > start ? next : start + 10000;
  return src.slice(start, end);
}

describe("proposal generation follows the owner-authorized provider catalog", () => {
  it("both proposal paths iterate the canonical catalog and preserve every provider branch", () => {
    const section = sliceFunction("generateOneSection");
    const start = src.indexOf("const fencedProposalPrompt");
    assert.ok(start >= 0);
    const single = src.slice(start, src.indexOf("lastProposalProvider = null;", start));
    for (const body of [section, single]) {
      assert.match(body, /for \(const provider of CANONICAL_AI_PROVIDER_ORDER\)/);
      for (const provider of ["gemini", "groq", "zai", "deepseek", "cerebras", "mistral", "openrouter", "openai", "together", "anthropic"]) {
        assert.ok(body.includes('provider === "' + provider + '"'), provider + " adapter must remain available");
      }
    }
    assert.ok(section.includes('source: "zai"'));
    assert.ok(section.includes('source: "groq"'));
    assert.ok(section.includes('source: "claude"'));
  });

  it("critiqueProposalWithAI delegates to generateWithFallback (the canonical iterator) for the proposal useCase", () => {
    const body = sliceFunction("critiqueProposalWithAI").split("export async function rewriteProposalWithCritique")[0];
    assert.ok(body.includes('generateWithFallback(prompt, {'), "critiqueProposalWithAI must call the shared canonical iterator");
    assert.ok(body.includes('useCase: "proposal"'), "must use the proposal useCase so providerChainForUseCase returns the full canonical order");
    // No duplicated per-provider branch logic — Z.ai/Cerebras/OpenAI etc. are
    // now ALL handled inside generateWithFallback, not re-checked here.
    assert.ok(!body.includes("isZaiEnabled()"), "must NOT duplicate isZaiEnabled() — generateWithFallback owns that check now");
    assert.ok(!body.includes("isCerebrasEnabled()"), "must NOT duplicate isCerebrasEnabled() — generateWithFallback owns that check now");
  });

  it("rewriteProposalWithCritique delegates to generateWithFallback (the canonical iterator) for the proposal useCase", () => {
    const start = src.indexOf("export async function rewriteProposalWithCritique");
    assert.ok(start >= 0);
    const body = src.slice(start, start + 4000);
    assert.ok(body.includes('generateWithFallback(prompt, {'), "rewriteProposalWithCritique must call the shared canonical iterator");
    assert.ok(body.includes('useCase: "proposal"'), "must use the proposal useCase so providerChainForUseCase returns the full canonical order");
    assert.ok(!body.includes("isZaiEnabled()"), "must NOT duplicate isZaiEnabled() — generateWithFallback owns that check now");
    assert.ok(!body.includes("isCerebrasEnabled()"), "must NOT duplicate isCerebrasEnabled() — generateWithFallback owns that check now");
    assert.ok(body.includes("onProviderUsed"), "must track which provider was actually used via generateWithFallback's onProviderUsed hook");
  });
});
