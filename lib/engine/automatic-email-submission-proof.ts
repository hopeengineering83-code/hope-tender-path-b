// Whether HOPE ONE AGENT may send a finished proposal by email without the owner pressing send.
//
// Owner decision (HOPE ONE AGENT session, 6 Dec 2026): ChatGPT sends a proposal on its own only
// when the email method, every recipient and the deadline are each found in the tender documents
// themselves, in their normal wording. Anything entered by hand, inferred from a stored scalar or
// guessed waits for the owner. A stricter variant that required exact labelled lines
// ("Submission method: Email", ...) was considered and not chosen: most real tenders are not
// written that way, so it would have stopped almost every automatic send.
//
// The facts come from the single effective-facts authority (lib/engine/effective-tender-facts.ts);
// this module only decides whether they are proven by the active source text. Fail-closed: every
// unmet condition is named in `blockers`, and `verified` is true only when there are none.

import { sourceStatedEmails } from "./source-stated-emails";

export const SOURCE_GROUNDED_STATUSES: ReadonlySet<string> = new Set(["resolved_from_ledger", "resolved_from_source_text"]);
const MAX_RECIPIENTS = 5;

type FactStatus = { status?: string | null } | null | undefined;

export type AutomaticEmailSubmissionInput = {
  sourceText: string;
  submissionMethod: string | null | undefined;
  deadlineIso: string | null | undefined;
  submissionEmails: readonly string[];
  physicalSubmissionRequired: boolean;
  portalSubmissionRequired: boolean;
  facts: { submissionMethod?: FactStatus; submissionEmails?: FactStatus; deadline?: FactStatus };
};

export type AutomaticEmailSubmissionProof = { verified: boolean; blockers: string[] };

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september",
  "october", "november", "december"];

// "Proposals shall be submitted by email", "send your bid electronically to", "e-mail submission".
const EMAIL_SUBMISSION = new RegExp(
  String.raw`\b(?:submi(?:t|ts|tted|tting|ssions?)|send|sent|deliver(?:ed|y)?|lodged?)\b[^.\n]{0,120}\b(?:e-?mail(?:ed)?|electronic(?:ally)?)\b`
  + "|" + String.raw`\b(?:e-?mail(?:ed)?|electronic(?:ally)?)\b[^.\n]{0,60}\b(?:submi(?:t|ts|tted|tting|ssions?)|send|sent|delivery)\b`,
  "i");

// A requirement to submit some other way, or a refusal of email: the owner decides those tenders.
const CONFLICTING_INSTRUCTION = new RegExp([
  String.raw`\b(?:must|shall|should|are required to|is required to)\s+(?:also\s+)?(?:be\s+)?(?:submitted|delivered|uploaded|lodged)\b[^.\n]{0,80}\b(?:portal|e-?procurement|e-?gp|by hand|in person|courier|post(?:al)?|sealed envelopes?|hard ?cop(?:y|ies))\b`,
  String.raw`\b(?:hard ?cop(?:y|ies)|sealed envelopes?|original (?:bid|proposal|tender)s?)\b[^.\n]{0,80}\b(?:must|shall|are required|is required)\b`,
  String.raw`\b(?:e-?mail(?:ed)?)\s+(?:submissions?|bids?|proposals?|tenders?|offers?)?\s*(?:will\s+not\s+be|are\s+not|is\s+not|shall\s+not\s+be|not)\s+(?:be\s+)?(?:accepted|allowed|permitted|considered)\b`,
  String.raw`\bno\s+e-?mail(?:ed)?\s+(?:submissions?|bids?|proposals?|tenders?|offers?)\b`,
].join("|"), "i");

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The calendar dates the deadline instant can have anywhere from UTC-12 to UTC+14 (one or two days). */
function candidateDates(epoch: number): Array<{ y: number; m: number; d: number }> {
  const seen = new Map<string, { y: number; m: number; d: number }>();
  for (const offsetHours of [-12, 0, 14]) {
    const at = new Date(epoch + offsetHours * 3_600_000);
    const date = { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() };
    seen.set(`${date.y}-${date.m}-${date.d}`, date);
  }
  return [...seen.values()];
}

/** True when the text states this calendar date in a common written or numeric form. */
export function textStatesDate(text: string, date: { y: number; m: number; d: number }): boolean {
  const { y, m, d } = date;
  const full = MONTHS[m - 1];
  const month = `(?:${full}|${escapeRegExp(full.slice(0, 3))}\\.?${full.length > 4 ? `|${escapeRegExp(full.slice(0, 4))}\\.?` : ""})`;
  const day = `0?${d}(?:st|nd|rd|th)?`;
  const two = (n: number) => String(n).padStart(2, "0");
  const forms = [
    `\\b${day}(?:\\s+(?:day\\s+)?of)?[\\s-]+${month},?[\\s-]+${y}\\b`,          // 20 December 2026, 20th of Dec, 2026
    `\\b${month}[\\s-]+${day},?\\s+${y}\\b`,                                 // December 20, 2026
    `\\b${y}-${two(m)}-${two(d)}\\b`,                                       // 2026-12-20
    `\\b0?${d}[./-]0?${m}[./-]${y}\\b`,                                     // 20/12/2026, 20.12.2026
    `\\b0?${m}/0?${d}/${y}\\b`,                                             // 12/20/2026
  ];
  return forms.some((form) => new RegExp(form, "i").test(text));
}

export function automaticEmailSubmissionProof(input: AutomaticEmailSubmissionInput): AutomaticEmailSubmissionProof {
  const blockers: string[] = [];
  const text = input.sourceText ?? "";
  const grounded = (fact: FactStatus) => !!fact && SOURCE_GROUNDED_STATUSES.has(String(fact.status ?? ""));

  // 1. Method: email only, taken from the tender documents, and said there.
  if (input.submissionMethod !== "Email" || input.physicalSubmissionRequired || input.portalSubmissionRequired) {
    blockers.push("The tender is not submitted by email alone.");
  } else if (!grounded(input.facts.submissionMethod)) {
    blockers.push("The email submission method was not taken from the tender documents.");
  }

  // 2. Recipients: every address written in full in an active tender document.
  const recipients = [...new Set(input.submissionEmails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  if (recipients.length === 0 || recipients.length > MAX_RECIPIENTS) {
    blockers.push("The tender has no usable submission email address.");
  } else if (!grounded(input.facts.submissionEmails)) {
    blockers.push("The submission email address was not taken from the tender documents.");
  } else if (sourceStatedEmails(recipients, text).length !== recipients.length) {
    blockers.push("A submission email address is not written in the tender documents.");
  }

  // The documents must also say the proposal goes by email: in words, or a recipient address next to a
  // submission verb ("Proposals shall be sent to bids@...").
  const nearRecipient = recipients.some((address) => new RegExp(
    String.raw`\b(?:submi(?:t|ts|tted|tting|ssions?)|send|sent|deliver(?:ed)?|addressed|lodged?|e-?mailed)\b[^\n]{0,160}`
    + escapeRegExp(address), "i").test(text));
  if (!EMAIL_SUBMISSION.test(text) && !nearRecipient) {
    blockers.push("The tender documents do not say that proposals are submitted by email.");
  }
  if (CONFLICTING_INSTRUCTION.test(text)) {
    blockers.push("The tender documents also ask for portal, hard-copy or in-person submission, or refuse email.");
  }

  // 3. Deadline: taken from the tender documents, and its date written there.
  const epoch = input.deadlineIso ? Date.parse(input.deadlineIso) : Number.NaN;
  if (!Number.isFinite(epoch)) {
    blockers.push("The tender's deadline is unknown.");
  } else if (!grounded(input.facts.deadline)) {
    blockers.push("The deadline was not taken from the tender documents.");
  } else if (!candidateDates(epoch).some((date) => textStatesDate(text, date))) {
    blockers.push("The deadline's date is not written in the tender documents.");
  }

  return { verified: blockers.length === 0, blockers };
}
