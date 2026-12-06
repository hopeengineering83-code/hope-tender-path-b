import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { emailsStatedIn, sourceStatedEmails } from "../lib/engine/source-stated-emails";

// HOPE ONE AGENT sends a proposal only to an address the tender's source text states (owner decision
// 6 Dec 2026). Codex P2 on PR #1320: a substring of a longer address must not count as that address.
describe("source-stated submission emails", () => {
  it("extracts complete addresses, lowercased", () => {
    assert.deepEqual([...emailsStatedIn("Send to Bids@Client.test. Copy: procurement@client.test, (x@y.org)")],
                     ["bids@client.test", "procurement@client.test", "x@y.org"]);
  });

  it("keeps a candidate only when the source states the whole address", () => {
    const source = "Submit to bids@client.test.attacker.test or xbids@client.test; queries to info@client.test.";
    assert.deepEqual(sourceStatedEmails(["bids@client.test"], source), []);
    assert.deepEqual(sourceStatedEmails(["client.test", "@client.test", "info@client"], source), []);
    assert.deepEqual(sourceStatedEmails(["INFO@client.test"], source), ["INFO@client.test"]);
  });

  it("matches case-insensitively, ignores surrounding spaces and drops duplicates", () => {
    const source = "Proposals: BIDS@CLIENT.TEST";
    assert.deepEqual(sourceStatedEmails([" bids@client.test ", "Bids@Client.Test", "other@client.test"], source),
                     ["bids@client.test"]);
  });

  it("states nothing for text without addresses", () => {
    assert.deepEqual(sourceStatedEmails(["bids@client.test"], ""), []);
    assert.deepEqual(sourceStatedEmails([], "bids@client.test"), []);
  });
});
