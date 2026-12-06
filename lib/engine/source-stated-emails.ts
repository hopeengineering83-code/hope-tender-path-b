// The email addresses a tender's source text states, as complete addresses.
//
// HOPE ONE AGENT sends a proposal only to a submission email that the tender document itself states
// (owner decision 6 Dec 2026, app/api/tenders/[id]/submission-facts). A substring test is not enough:
// "bids@client.test" is a substring of "bids@client.test.attacker.test" and of "xbids@client.test"
// (Codex P2 on PR #1320). Every complete address is extracted from the text and compared whole.

const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

function normalized(address: string): string {
  return address.trim().toLowerCase();
}

/** Every complete email address that appears in `text`, lowercased. */
export function emailsStatedIn(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(EMAIL_IN_TEXT)) found.add(normalized(match[0]));
  return found;
}

/** The candidates (trimmed) that the source text states as complete addresses (case-insensitive), in input order. */
export function sourceStatedEmails(candidates: readonly string[], sourceText: string): string[] {
  const stated = emailsStatedIn(sourceText);
  const kept: string[] = [];
  for (const candidate of candidates) {
    const address = normalized(candidate);
    if (address.length > 3 && stated.has(address) && !kept.some((k) => normalized(k) === address)) kept.push(candidate.trim());
  }
  return kept;
}


// Conservative proof for unattended EMAIL submission only. This is intentionally
// separate from effective facts used for drafting: their scalar/summary/override
// fallbacks are useful in the UI but cannot authorize an external submission.
// Accept explicit, unambiguous labeled instructions, an explicit time zone and
// exactly the designated recipients. Unsupported/contradictory documents require
// human review, not a guessed deadline or recipient.
export function automaticEmailSubmissionProof(
  sourceText: string,
  effective: { submissionMethod: string; deadlineIso: string | null; submissionEmails: readonly string[];
    physicalSubmissionRequired: boolean; portalSubmissionRequired: boolean },
): boolean {
  if (effective.submissionMethod !== "Email" || effective.physicalSubmissionRequired ||
      effective.portalSubmissionRequired || !effective.deadlineIso || !effective.submissionEmails.length) return false;
  const lines = sourceText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const methodLines = lines.filter(line => /^submission\s+method\s*:/i.test(line));
  if (!methodLines.length || !methodLines.every(line => /^submission\s+method\s*:\s*email(?:\s+only)?[.]?$/i.test(line))) return false;
  // Reject conflicting, alternative or negative submission instructions, even
  // when the effective-facts parser would choose Email over physical submission.
  if (/\b(?:portal\s+submission|e-procurement|physical\s+submission|sealed\s+envelope|submit\s+by\s+hand|courier|email\s+or|no\s+email|not\s+(?:by\s+)?email|email\s+(?:is\s+)?(?:not\s+accepted|prohibited))\b/i.test(sourceText)) return false;
  const addresses = lines.filter(line => /^submission\s+emails?\s*:/i.test(line));
  if (!addresses.length) return false;
  const expected = [...new Set(effective.submissionEmails.map(normalized))].sort();
  if (expected.some(address => !address)) return false;
  for (const line of addresses) {
    const value = line.replace(/^submission\s+emails?\s*:\s*/i, "");
    // Whole address list only; prose, contact addresses, alternatives and
    // instructions for separate technical/financial emails are not proof.
    const pieces = value.split(/[;,|]/).map(x => normalized(x));
    if (pieces.some(x => !/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(x))) return false;
    if (JSON.stringify([...new Set(pieces)].sort()) !== JSON.stringify(expected)) return false;
  }
  const deadlines = lines.filter(line => /^(?:submission\s+)?deadline\s*:/i.test(line));
  if (!deadlines.length) return false;
  const epoch = Date.parse(effective.deadlineIso);
  if (!Number.isFinite(epoch)) return false;
  // ISO date, explicit local clock and zone. A date-only or zone-less
  // deadline is never sufficient for an unattended submission.
  for (const line of deadlines) {
    const value = line.replace(/^(?:submission\s+)?deadline\s*:\s*/i, "");
    const match = value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)\s*(Z|[+-]\d{2}:\d{2}|UTC|GMT|EAT|Addis Ababa time)$/i);
    if (!match) return false;
    const zone = /^(?:EAT|Addis Ababa time)$/i.test(match[3]) ? "+03:00" :
      /^(?:Z|UTC|GMT)$/i.test(match[3]) ? "Z" : match[3];
    const local = match[1] + "T" + match[2];
    const localDate = new Date(local + "Z");
    if (!Number.isFinite(localDate.getTime()) || localDate.toISOString().slice(0, 16) !== local.slice(0, 16)) return false;
    if (Date.parse(local + zone) !== epoch) return false;
  }
  return true;
}
