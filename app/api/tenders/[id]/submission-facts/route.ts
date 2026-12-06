import { NextResponse } from "next/server";
import { requireRoleOrRespond } from "../../../../../lib/auth";
import { getEffectiveTenderFacts, type EffectiveTenderFactEntry } from "../../../../../lib/engine/effective-tender-facts";
import { prisma, prismaReady } from "../../../../../lib/prisma";

export const dynamic = "force-dynamic";

const KEYS = ["deadline", "submissionMethod", "submissionEmails", "submissionEmailSubject", "submissionAddress"] as const;

/**
 * GET /api/tenders/:id/submission-facts
 * submissionEmailsInSource: the submission emails that appear, as written, in an active source file.
 *
 * How and where the finished package is submitted, from the single effective-facts authority
 * (lib/engine/effective-tender-facts.ts), with each fact's status and source page/quote. Read-only.
 * HOPE ONE AGENT reads it before it sends a proposal for the owner (owner decision 6 Dec 2026):
 * it sends only to a submission email the tender document itself states (ledger or source text),
 * never to an address that is only an override, a scalar fallback, missing or invalid.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireRoleOrRespond("ADMIN", "PROPOSAL_MANAGER");
  if (actor instanceof Response) return actor;
  await prismaReady;
  const { id } = await params;
  const tender = await prisma.tender.findFirst({ where: { id, userId: actor.id }, select: { id: true, title: true, reference: true } });
  if (!tender) return NextResponse.json({ error: "Tender not found", code: "TENDER_NOT_FOUND" }, { status: 404 });
  const effective = await getEffectiveTenderFacts(prisma, id, actor.id);
  const facts: Record<string, EffectiveTenderFactEntry | null> = {};
  for (const key of KEYS) facts[key] = effective.facts.find((fact) => fact.key === key) ?? null;
  // An address counts as stated by the tender only when it appears, as written, in the extracted text of
  // an active source file. The parser can fall back to the stored scalar and still label it source text
  // (Codex P1 on PR #1320), so the label alone never decides where a proposal is sent.
  const files = await prisma.tenderFile.findMany({
    where: { tenderId: id, deletionStatus: "ACTIVE" },
    select: { extractedText: true },
  });
  const sourceText = files.map((file) => file.extractedText ?? "").join("\n").toLowerCase();
  const submissionEmailsInSource = effective.submissionEmails
    .filter((email) => email.trim().length > 3 && sourceText.includes(email.trim().toLowerCase()));
  return NextResponse.json({
    tenderId: tender.id,
    title: tender.title,
    reference: tender.reference,
    deadlineIso: effective.deadlineIso,
    submissionMethod: effective.submissionMethod,
    submissionEmails: effective.submissionEmails,
    submissionEmailsInSource,
    submissionEmailSubject: effective.submissionEmailSubject,
    submissionAddress: effective.submissionAddress,
    physicalSubmissionRequired: effective.physicalSubmissionRequired,
    portalSubmissionRequired: effective.portalSubmissionRequired,
    facts,
    warnings: effective.warnings,
  }, { headers: { "Cache-Control": "no-store" } });
}
