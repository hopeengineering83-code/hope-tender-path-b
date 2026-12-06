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
