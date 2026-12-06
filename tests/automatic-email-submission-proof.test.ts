import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { automaticEmailSubmissionProof, textStatesDate, type AutomaticEmailSubmissionInput } from "../lib/engine/automatic-email-submission-proof";

// Owner decision (6 Dec 2026): HOPE ONE AGENT sends a proposal by itself only when the email method,
// every recipient and the deadline are each found in the tender documents, in their normal wording.
const GROUNDED = { status: "resolved_from_source_text" };
const LEDGER = { status: "resolved_from_ledger" };
const ITB = [
  "Section 1. Instructions to Bidders",
  "Bids shall be submitted electronically by e-mail to procurement@invented-ministry.test no later than",
  "15:00 hours local time on 20 December 2026. Late bids will be rejected.",
].join("\n");
const base = (over: Partial<AutomaticEmailSubmissionInput> = {}): AutomaticEmailSubmissionInput => ({
  sourceText: ITB, submissionMethod: "Email", deadlineIso: "2026-12-20T12:00:00.000Z",
  submissionEmails: ["Procurement@Invented-Ministry.test"], physicalSubmissionRequired: false,
  portalSubmissionRequired: false,
  facts: { submissionMethod: GROUNDED, submissionEmails: LEDGER, deadline: GROUNDED }, ...over,
});

describe("automatic email submission proof (owner decision 6 Dec 2026)", () => {
  it("accepts an ordinary instructions-to-bidders paragraph", () => {
    assert.deepEqual(automaticEmailSubmissionProof(base()), { verified: true, blockers: [] });
  });

  it("accepts other common wordings and date forms", () => {
    for (const sourceText of [
      "Proposals must be sent to procurement@invented-ministry.test before December 20, 2026 at 3 pm.",
      "Electronic submission: procurement@invented-ministry.test. Closing date: 2026-12-20, 15:00 EAT.",
      "The deadline for submission is 20/12/2026 15:00. Offers are to be submitted via email to procurement@invented-ministry.test.",
      "Submit your technical and financial proposal by email to procurement@invented-ministry.test by the 20th of December, 2026.",
    ]) {
      assert.deepEqual(automaticEmailSubmissionProof(base({ sourceText })), { verified: true, blockers: [] }, sourceText);
    }
  });

  it("accepts the local date of a deadline that falls on another day in UTC", () => {
    // 01:00 EAT on 21 December is 22:00 UTC on 20 December.
    const sourceText = "Bids shall be e-mailed to procurement@invented-ministry.test by 01:00 on 21 December 2026.";
    assert.equal(automaticEmailSubmissionProof(base({ sourceText, deadlineIso: "2026-12-20T22:00:00.000Z" })).verified, true);
  });

  it("refuses facts that were not taken from the tender documents", () => {
    for (const status of ["resolved_from_manual_override", "resolved_from_scalar_fallback", "missing"]) {
      for (const key of ["submissionMethod", "submissionEmails", "deadline"] as const) {
        const proof = automaticEmailSubmissionProof(base({ facts: { ...base().facts, [key]: { status } } }));
        assert.equal(proof.verified, false, `${key} ${status}`);
        assert.match(proof.blockers.join(" "), /not taken from the tender documents/);
      }
    }
    assert.equal(automaticEmailSubmissionProof(base({ facts: {} })).verified, false);
  });

  it("refuses a recipient that is not written in full in the documents", () => {
    for (const submissionEmails of [["other@invented-ministry.test"], ["procurement@invented-ministry.test", "cc@invented.test"],
      ["ministry.test"], []]) {
      assert.equal(automaticEmailSubmissionProof(base({ submissionEmails })).verified, false, submissionEmails.join());
    }
    const longer = ITB.replace("procurement@invented-ministry.test", "procurement@invented-ministry.test.attacker.test");
    assert.equal(automaticEmailSubmissionProof(base({ sourceText: longer })).verified, false);
  });

  it("refuses when the documents do not say proposals go by email", () => {
    const sourceText = "For clarifications contact procurement@invented-ministry.test. Closing date: 20 December 2026.";
    const proof = automaticEmailSubmissionProof(base({ sourceText }));
    assert.equal(proof.verified, false);
    assert.match(proof.blockers.join(" "), /do not say that proposals are submitted by email/);
  });

  it("refuses portal, hard-copy or in-person requirements and refusals of email", () => {
    for (const extra of [
      "Bids must be submitted through the e-procurement portal.",
      "Two hard copies in sealed envelopes must also be delivered to the Ministry.",
      "The original bid shall be submitted by hand at the reception.",
      "E-mail submissions will not be accepted.",
      "No emailed proposals.",
    ]) {
      const proof = automaticEmailSubmissionProof(base({ sourceText: `${ITB}\n${extra}` }));
      assert.equal(proof.verified, false, extra);
    }
    for (const over of [{ submissionMethod: "Portal" }, { physicalSubmissionRequired: true }, { portalSubmissionRequired: true }]) {
      assert.equal(automaticEmailSubmissionProof(base(over)).verified, false, JSON.stringify(over));
    }
  });

  it("refuses an unknown deadline or one whose date the documents do not state", () => {
    assert.equal(automaticEmailSubmissionProof(base({ deadlineIso: null })).verified, false);
    assert.equal(automaticEmailSubmissionProof(base({ deadlineIso: "not a date" })).verified, false);
    const proof = automaticEmailSubmissionProof(base({ deadlineIso: "2026-12-27T12:00:00.000Z" }));
    assert.equal(proof.verified, false);
    assert.match(proof.blockers.join(" "), /date is not written/);
  });

  it("recognises dates in words and numbers, and nothing near them", () => {
    const date = { y: 2026, m: 12, d: 20 };
    for (const text of ["20 December 2026", "20th Dec. 2026", "December 20, 2026", "Dec 20 2026", "2026-12-20",
      "20.12.2026", "20/12/2026", "12/20/2026", "20th day of December 2026"]) {
      assert.equal(textStatesDate(text, date), true, text);
    }
    for (const text of ["21 December 2026", "December 2026", "2026-12-21", "120 December 2026", "20 December 20260", "202/12/2026"]) {
      assert.equal(textStatesDate(text, date), false, text);
    }
  });
});
