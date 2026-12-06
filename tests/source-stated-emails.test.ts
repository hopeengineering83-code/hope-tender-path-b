import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { emailsStatedIn, sourceStatedEmails, automaticEmailSubmissionProof } from "../lib/engine/source-stated-emails";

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


describe("strict source proof for unattended email submission", () => {
  const valid = "Submission method: Email only\nSubmission emails: bids@client.test\nSubmission deadline: 2026-12-20 13:00 EAT";
  const effective = { submissionMethod: "Email", deadlineIso: "2026-12-20T10:00:00Z",
    submissionEmails: ["bids@client.test"], physicalSubmissionRequired: false, portalSubmissionRequired: false };
  it("accepts explicit active-source method, designated addresses and matching zoned deadline", () => {
    assert.equal(automaticEmailSubmissionProof(valid, effective), true);
    assert.equal(automaticEmailSubmissionProof(valid.replace("13:00 EAT", "10:00Z"), effective), true);
    assert.equal(automaticEmailSubmissionProof(valid.replace("13:00 EAT", "13:00+03:00"), effective), true);
  });
  it("refuses stored scalars, generic contact addresses and missing or ambiguous deadlines", () => {
    for (const source of ["", "Contact: bids@client.test",
      valid.replace("Submission method: Email only", "Contact by email"),
      valid.replace("Submission emails:", "Queries:"),
      valid.replace("13:00 EAT", "13:00"),
      valid.replace("2026-12-20 13:00 EAT", "2026-12-20"),
      valid.replace("2026-12-20", "2026-02-30"),
      valid + "\nSubmission deadline: 2026-12-21 13:00 EAT",
      valid + "\nSubmission method: Portal",
      valid + "\nSubmission emails: other@client.test",
      valid + "\nPhysical submission required",
      valid + "\nEmail is not accepted"]) {
      assert.equal(automaticEmailSubmissionProof(source, effective), false, source);
    }
  });
  it("refuses disagreement with effective facts or additional recipients", () => {
    assert.equal(automaticEmailSubmissionProof(valid, { ...effective, deadlineIso: "2026-12-20T11:00:00Z" }), false);
    assert.equal(automaticEmailSubmissionProof(valid, { ...effective, submissionEmails: ["bids@client.test", "info@client.test"] }), false);
    assert.equal(automaticEmailSubmissionProof(valid, { ...effective, portalSubmissionRequired: true }), false);
  });
});
