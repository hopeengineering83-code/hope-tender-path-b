/**
 * Owner decision, 10 Dec 2026 (hope-one-agent Issue #39): "Remove any bureaucracy including deadline or
 * submission method that makes the tender App dysfunction."
 *
 * The deadline and the submission method / endpoint / email / address / subject never block any stage:
 * missing, unparsed, conflicting, placeholder, ungrounded or past, each is a warning. The client name, the
 * title and the extracted requirements keep their checks, so these tests also prove the change is not a
 * blanket removal. Pure functions only; synthetic tender, no database.
 */

import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import {
  ALWAYS_CRITICAL_FIELDS,
  NEVER_BLOCKING_FIELDS,
  NEVER_NOT_APPLICABLE,
  canBeNotApplicable,
  isConditionallyCriticalField,
  isCriticalField,
} from "../lib/engine/tender-policy-registry";
import { SUBMISSION_CRITICAL_FIELDS } from "../lib/engine/draft-final-gate-separation";
import { INDISPENSABLE_FINAL_DELIVERY_FIELDS } from "../lib/engine/tender-applicability";
import { assessTenderMetadataCompleteness } from "../lib/engine/tender-metadata-completeness";
import { validateCriticalMetadataEvidenceForBuildPlan } from "../lib/engine/build-plan";
import { resolveCanonicalFieldState, type CanonicalResolverInput } from "../lib/engine/canonical-field-state";

const DEADLINE_AND_SUBMISSION = [
  "deadline",
  "submissionMethod",
  "submissionEndpoint",
  "submissionEmails",
  "submissionAddress",
  "submissionEmailSubject",
];
const METHODS = ["Email", "Sealed envelope (hard copy)", "Electronic portal", "carrier pigeon", null];

describe("Policy registry: deadline and submission fields are never critical", () => {
  it("NEVER_BLOCKING_FIELDS lists exactly the deadline and submission fields", () => {
    assert.deepEqual([...NEVER_BLOCKING_FIELDS].sort(), [...DEADLINE_AND_SUBMISSION].sort());
  });

  it("none of them is critical, conditionally critical or indispensable, for any submission method", () => {
    for (const field of DEADLINE_AND_SUBMISSION) {
      assert.equal(ALWAYS_CRITICAL_FIELDS.has(field), false, field);
      assert.equal(SUBMISSION_CRITICAL_FIELDS.has(field), false, field);
      assert.equal(INDISPENSABLE_FINAL_DELIVERY_FIELDS.has(field), false, field);
      for (const submissionMethod of METHODS) {
        const ctx = { submissionMethod, requiresEmailSubjectExplicitlyStated: true };
        assert.equal(isCriticalField(field, ctx), false, `${field} / ${submissionMethod}`);
        assert.equal(isConditionallyCriticalField(field, ctx), false, `${field} / ${submissionMethod}`);
      }
    }
  });

  it("the deadline may now be marked Not Applicable (rolling or open-ended tenders)", () => {
    assert.equal(NEVER_NOT_APPLICABLE.has("deadline"), false);
    assert.equal(canBeNotApplicable("deadline"), true);
  });

  it("client name and title stay critical: this is not a blanket removal", () => {
    assert.equal(isCriticalField("clientName"), true);
    assert.equal(isCriticalField("title"), true);
    assert.equal(isCriticalField("requiredDocuments"), true);
  });
});

describe("Metadata completeness: missing deadline / submission details never block export", () => {
  const base = { clientName: "Invented Ministry of Works", title: "Design of an invented school", requirementCount: 5 };

  it("no deadline, no method, no endpoint: warnings only", () => {
    const report = assessTenderMetadataCompleteness({
      ...base, deadline: null, submissionMethod: null, submissionEmails: null, submissionAddress: null,
    });
    assert.equal(report.blockingForExport, false);
    assert.deepEqual(report.missingCritical.map((f) => f.field), []);
    const warned = report.missingNonCritical.map((f) => f.field);
    for (const field of ["deadline", "submissionMethod", "submissionEndpoint"]) {
      assert.ok(warned.includes(field as never), `${field} is reported as a warning`);
    }
  });

  it("sealed-envelope tender without an address: a warning, not a block", () => {
    const report = assessTenderMetadataCompleteness({
      ...base, deadline: new Date("2027-01-15"), submissionMethod: "Sealed envelope (hard copy)", submissionAddress: null,
    });
    assert.equal(report.blockingForExport, false);
    assert.ok(report.missingNonCritical.some((f) => f.field === "submissionAddress"));
  });

  it("a placeholder submission method is flagged (kept out of documents) but does not block", () => {
    const report = assessTenderMetadataCompleteness({
      ...base, deadline: new Date("2027-01-15"), submissionMethod: "TBD", submissionAddress: "Bid-Team to confirm",
    });
    assert.ok(report.invalidFields.some((f) => f.field === "submissionMethod"));
    assert.equal(report.blockingForExport, false);
  });

  it("a past deadline does not block", () => {
    const report = assessTenderMetadataCompleteness({
      ...base, deadline: new Date("2026-08-25"), submissionMethod: "Email", submissionEmails: "bids@invented.example",
    });
    assert.equal(report.deadlinePassed, true);
    assert.equal(report.blockingForExport, false);
  });

  it("a missing client name still blocks export", () => {
    const report = assessTenderMetadataCompleteness({ ...base, clientName: null, procuringEntityName: null });
    assert.equal(report.blockingForExport, true);
  });
});

describe("Build Plan evidence validator: deadline / submission problems are warnings in final mode", () => {
  const text = "The Invented Ministry of Works invites proposals for the Design of an invented school building.";
  const files = [{ id: "f1", extractedText: text, totalPages: 3 }];
  const grounded = {
    title: "Design of an invented school building",
    titleSourceFileId: "f1", titleSourcePage: 1, titleSourceQuote: "Design of an invented school building",
    clientName: "Invented Ministry of Works",
    clientNameSourceFileId: "f1", clientNameSourcePage: 1, clientNameSourceQuote: "The Invented Ministry of Works invites proposals",
  };

  for (const submissionMethod of METHODS) {
    it(`no deadline, method ${JSON.stringify(submissionMethod)}, no endpoint: ok with warnings`, () => {
      const result = validateCriticalMetadataEvidenceForBuildPlan(
        { ...grounded, deadline: null, submissionMethod, submissionEmails: null, submissionAddress: null },
        files, [], "final");
      assert.deepEqual(result.blockers, []);
      assert.equal(result.ok, true);
      assert.ok(result.warnings.length > 0, "the problems are reported as warnings");
    });
  }

  it("an ungrounded deadline and email (no source evidence) are warnings, not blockers", () => {
    const result = validateCriticalMetadataEvidenceForBuildPlan(
      { ...grounded, deadline: "2026-08-25", submissionMethod: "Email", submissionEmails: "bids@invented.example" },
      files, [], "final");
    assert.equal(result.ok, true);
    assert.ok(result.warnings.some((w) => w.includes("deadline")));
  });

  it("a missing title still blocks in final mode", () => {
    const result = validateCriticalMetadataEvidenceForBuildPlan(
      { ...grounded, title: null, deadline: null, submissionMethod: null }, files, [], "final");
    assert.equal(result.ok, false);
    assert.ok(result.blockers.some((b) => b.includes("title")));
  });
});

describe("Canonical field state: deadline / submission never add an export or ZIP blocker", () => {
  function tender(overrides: Partial<CanonicalResolverInput["tender"]> = {}): CanonicalResolverInput["tender"] {
    return {
      id: "t1",
      title: "Design of an invented school building",
      reference: null,
      clientName: "Invented Ministry of Works",
      procuringEntityName: null,
      deadline: new Date("2027-01-15"),
      currency: null,
      country: "Ethiopia",
      submissionMethod: "Email",
      submissionAddress: null,
      submissionEmails: "bids@invented.example",
      submissionEmailSubject: null,
      clientContactName: null,
      clientContactEmail: null,
      metadataContaminated: false,
      clientNameSourcePage: 1,
      clientNameSourceQuote: "The Invented Ministry of Works invites proposals",
      submissionMethodSourcePage: 2,
      submissionMethodSourceQuote: "Proposals shall be submitted by email",
      submissionAddressSourcePage: null,
      submissionAddressSourceQuote: null,
      submissionEmailSourcePage: 2,
      contactDetailsSourceJson: null,
      ...overrides,
    } as CanonicalResolverInput["tender"];
  }
  const resolve = (t: CanonicalResolverInput["tender"]) =>
    resolveCanonicalFieldState({ tender: t, overrides: [], hasExtractedRequirements: true });

  const variants: Array<[string, Partial<CanonicalResolverInput["tender"]>]> = [
    ["no deadline", { deadline: null }],
    ["no submission method", { submissionMethod: null, submissionMethodSourcePage: null, submissionMethodSourceQuote: null }],
    ["unrecognized method", { submissionMethod: "carrier pigeon" }],
    ["email method, no email", { submissionEmails: null, submissionEmailSourcePage: null }],
    ["sealed envelope, no address", { submissionMethod: "Sealed envelope (hard copy)", submissionEmails: null }],
    ["portal, no grounded endpoint", { submissionMethod: "Electronic portal", submissionEmails: null, submissionEmailSourcePage: null }],
    ["placeholder method", { submissionMethod: "TBD" }],
    ["everything missing", { deadline: null, submissionMethod: null, submissionEmails: null, submissionAddress: null,
      submissionMethodSourcePage: null, submissionMethodSourceQuote: null, submissionEmailSourcePage: null }],
  ];

  const baseline = resolve(tender());
  for (const [name, overrides] of variants) {
    it(`${name}: same export / ZIP verdict as a complete tender, and the problem is a warning`, () => {
      const r = resolve(tender(overrides));
      assert.equal(r.hasExportBlocker, baseline.hasExportBlocker, "no new export blocker");
      assert.equal(r.hasZipBlocker, baseline.hasZipBlocker, "no new ZIP blocker");
      for (const f of r.fields.filter((x) => NEVER_BLOCKING_FIELDS.has(x.fieldKey))) {
        assert.equal(f.blockerReason, null, `${f.fieldKey} has no blocker`);
        assert.equal(f.exportEligible, true, `${f.fieldKey} is export-eligible`);
      }
    });
  }

  it("a contaminated client name still blocks: the change is limited to deadline and submission", () => {
    const r = resolve(tender({ metadataContaminated: true }));
    assert.equal(r.hasExportBlocker, true);
  });
});
