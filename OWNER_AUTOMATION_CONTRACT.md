# Owner Automation Contract

This file records the current owner-directed normal workflow.

## Normal workflow

The owner provides only:

1. Company Vault documents and Brand Assets once.
2. Tender source files for each tender.

After verified source persistence, the workflow proceeds as follows:

### Automatic stages (no user action required)

- **Tender upload and extraction** — automatic. After upload, the EXTRACT_TEXT durable worker extracts text from the tender source files. The browser may nudge the EXTRACT_TEXT worker for responsiveness, but the scheduled worker remains the authoritative fallback.

### Manual stages (require authorized user click)

- **AI Analyze** — MANUAL. After extraction completes, the user must click "Run AI Analyze" (`POST /api/tenders/:id/manual-ai-analyze`). This action is durable, idempotent, tenant-safe, double-click-safe, and truthful after reload. The browser NEVER triggers AI Analyze automatically — not through upload handlers, workers, cron, browser continuation, or recovery logic.
- **Run Engine** — MANUAL. After successful current-revision AI Analyze, the user must click "Run Engine" (`POST /api/tenders/:id/engine`). This action is durable, idempotent, tenant-safe, double-click-safe, and truthful after reload. The browser NEVER triggers Run Engine automatically.

### Owner's delegate: HOPE ONE AGENT and ChatGPT (owner decision, 6 Dec 2026)

The owner decided, in the HOPE ONE AGENT session on 6 Dec 2026: *"I want chatgpt to do anything including,
preparing tenders, editing tenders, preparing proposals and Sending the proposals and do whatever the tender App
can do"*, and, asked how ChatGPT should handle the two manual stages, chose **"ChatGPT decides itself"**.

- The owner issues a **full-access service grant** (scope `tenders:act`) in Settings → Service access for HOPE ONE
  AGENT. Holding it, HOPE ONE AGENT (and ChatGPT through it) acts **as the owner** on the tender workflow routes in
  `lib/service-act-routes.ts`, with the owner's role, including `POST /api/tenders/:id/manual-ai-analyze` and
  `POST /api/tenders/:id/engine`. A click by this delegate is the owner's authorized click: the routes record the
  owner as `actorUserId` exactly as for a browser click, and every mutating request is also audited as
  `SERVICE_GRANT_ACT` with its route.
- This does **not** make AI Analyze or Run Engine automatic stages. Upload handlers, workers, cron, browser
  continuation and recovery logic still NEVER trigger them (below); only an authorized caller does — the owner in
  the browser, or the owner's delegate holding the owner's revocable grant.
- Every fail-closed gate stays in force for the delegate exactly as for the browser: extraction quality, critical
  metadata, source provenance, Build Plan, generation eligibility, validation, final ZIP integrity, tenant isolation.
- Never reachable with a grant: accounts, sign-in, settings (grants included — a grant cannot issue grants), admin,
  AI provider keys, cron and internal routes, deleting a whole tender, a tender's public share link. The grant
  never uses an administrator's cross-tenant exceptions: it acts with at most PROPOSAL_MANAGER rights even when
  the owner is an ADMIN. Jobs it starts run at the next scheduled drain. The Company Vault is read-only for the
  delegate except adding documents through the secure upload: editing, approving (REVIEWED is the owner's own
  attestation) and deleting Vault records stay with the owner.
- The owner revokes the grant in Settings at any time; it also expires (at most 90 days).
- Sending a finished proposal to the client is done by HOPE ONE AGENT (from the owner's Gmail), not by the Tender
  App; the owner chose that ChatGPT may send on its own. The "final owner approval before submission" interruption
  below is satisfied by that standing owner decision for submissions sent by the delegate.
- It sends on its own only when `GET /api/tenders/:id/submission-facts` reports
  `automaticEmailSubmissionSourceVerified: true` (owner decision, 6 Dec 2026, "grounded facts"): the email method,
  every recipient (written in full) and the deadline's date are each found in the active tender documents in their
  normal wording, the facts were not entered by hand or inferred from a stored value, and the documents do not also
  ask for portal, hard-copy or in-person submission. Otherwise `automaticEmailSubmissionBlockers` says why and the
  proposal waits for the owner (`lib/engine/automatic-email-submission-proof.ts`). A stricter variant that required
  exact labelled lines was considered and not chosen.

- **Deadline and submission method never stop the workflow** (owner decision, 10 Dec 2026, hope-one-agent Issue #39:
  "Remove any bureaucracy including deadline or submission method that makes the tender App dysfunction"). A missing,
  unparsed, conflicting, ungrounded or past deadline, and a missing or unrecognized submission method, email, address or
  subject, are warnings at every stage through the Final ZIP (`NEVER_BLOCKING_FIELDS`,
  `lib/engine/tender-policy-registry.ts`). Missing values stay missing in the documents. Sending by the delegate keeps
  the proof rule above.

### Automatic stages after Run Engine (no user action required)

After successful Run Engine, the following stages continue automatically through durable workers with no additional routine approvals or buttons:

- **Matching** — automatic.
- **Generation** — automatic.
- **Validation** — automatic.
- **Document assembly** — automatic.
- **Finalization** — automatic.
- **Word (DOCX) export** — automatic.
- **PDF export** — automatic.
- **ZIP export** — automatic.

## What the browser must NEVER do

- Trigger AI Analyze automatically through upload handlers.
- Trigger AI Analyze automatically through workers.
- Trigger AI Analyze automatically through cron.
- Trigger AI Analyze automatically through browser continuation.
- Trigger AI Analyze automatically through recovery logic.
- Trigger Run Engine automatically through any of the above mechanisms.

## Permitted interruptions

Automatic continuation after Run Engine may stop only when fail-closed review is materially required, including:

- unreadable, incomplete, weak, or integrity-failed source bytes;
- conflicting source facts;
- unsupported company claims or missing evidence;
- legal authority, signature, declaration, or approval decisions that cannot be inferred safely;
- final owner approval before submission or Production promotion (for submissions sent by the owner's delegate,
  the owner's standing decision of 6 Dec 2026 is that approval; see above);
- exhausted or invalid external provider credentials after bounded automatic retry.

## Safety invariants

Automation must not weaken tenant isolation, source provenance, evidence gates, provider order, analysis promotion, generation eligibility, validation, final ZIP integrity, or owner-controlled release authorization.
