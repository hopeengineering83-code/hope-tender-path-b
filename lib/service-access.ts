// Revocable, tenant-bound, read-only service access (first client: HOPE ONE AGENT).
//
// A ServiceAccessGrant belongs to exactly one user — the tenant. A request that presents its
// token can read ONLY that user's tenders, ONLY through the read-only status route, and ONLY the
// minimal fields in TENDER_STATUS_SELECT: no client names or contacts, budgets, pricing, notes,
// summaries, files, documents, job inputs/outputs or error text ever leave through this path.
//
// Tokens: "hsa_" + 32 random bytes (base64url, 256 bits). Only SHA-256(token) is stored, as for
// TenderShare and password-reset tokens; the raw token is shown to the owner exactly once.
// Every grant has a fixed audience and scope (also enforced by database CHECK constraints), a
// mandatory expiry of at most 90 days, and can be revoked at once. It does not reuse, and cannot
// be exchanged for, a browser session, the cron/worker secrets or any database credential.
//
// Two scopes:
//   - "tenders:status:read" (read-only): only GET /api/service/v1/tender-status; it cannot reach
//     AI Analyze, Run Engine or any write route.
//   - "tenders:act" (full access, owner decision 6 Dec 2026): the owner's delegate (HOPE ONE AGENT
//     and, through it, ChatGPT) acts AS the owner on the tender workflow routes listed in
//     lib/service-act-routes.ts, with the owner's role, including AI Analyze and Run Engine.
//     Accounts, settings (grants included), admin, keys, cron and internal routes, deleting a whole
//     tender and changing Company Vault records (the Vault is read, documents added by upload) stay unreachable. Every mutating call is audited
//     (SERVICE_GRANT_ACT). Issued separately, at most SERVICE_GRANT_MAX_ACTIVE_ACT_PER_USER at a time.
import { Prisma } from "@prisma/client";
import { createHash, randomBytes } from "crypto";
import { logAction } from "./audit";
import { prisma, prismaReady } from "./prisma";
import { rateLimitPeek, rateLimitPersistent, type RateLimitConfig } from "./rate-limit";
import { getClientIp } from "./request-ip";
import { SERVICE_ACT_SCOPE, serviceActRouteHeaderAllowed, SERVICE_ACT_ROUTE_HEADER } from "./service-act-routes";

export const SERVICE_AUDIENCE = "hope-one-agent";
export const SERVICE_SCOPE_TENDER_STATUS = "tenders:status:read";
export const SERVICE_SCOPE_TENDER_ACT = SERVICE_ACT_SCOPE;
export const SERVICE_SCOPES = [SERVICE_SCOPE_TENDER_STATUS, SERVICE_SCOPE_TENDER_ACT] as const;
export type ServiceScope = (typeof SERVICE_SCOPES)[number];
export const SERVICE_GRANT_MAX_DAYS = 90;
export const SERVICE_GRANT_DEFAULT_DAYS = 30;
export const SERVICE_GRANT_MAX_ACTIVE_PER_USER = 5;
export const SERVICE_GRANT_MAX_ACTIVE_ACT_PER_USER = 2;
export const SERVICE_TENDER_LIMIT = 50;
const TOKEN_PATTERN = /^hsa_[A-Za-z0-9_-]{43}$/;
const LABEL_MAX = 120;
// Order of the limits (authenticateServiceRequest):
//   1. SERVICE_PREAUTH_RATE_LIMIT, per client address, on every request: one durable bucket per
//      address, never per presented token, before anything token-specific is written or looked up.
//   2. SERVICE_DENIED_RATE_LIMIT, refused attempts per client address: checked read-only before the
//      grant lookup and counted after a refusal, so an address that keeps presenting unknown tokens
//      gets no further lookups until its window ends.
//   3. SERVICE_READ_RATE_LIMIT, per GRANT (by id), only after a usable grant was found: only real
//      grants ever get a bucket, so rotating invented tokens cannot create durable rows.
// The client address comes from lib/request-ip.ts: on Vercel, x-forwarded-for is set by Vercel
// itself, which overwrites any value a client sends; elsewhere it is ignored unless TRUST_PROXY=true.
export const SERVICE_PREAUTH_RATE_LIMIT: RateLimitConfig = { limit: 30, windowMs: 60_000 };
export const SERVICE_DENIED_RATE_LIMIT: RateLimitConfig = { limit: 20, windowMs: 10 * 60_000 };
export const SERVICE_READ_RATE_LIMIT: RateLimitConfig = { limit: 30, windowMs: 60_000 };
// A full-access grant drives whole workflows (several calls per step), so it has its own, larger
// buckets; refused attempts still share SERVICE_DENIED_RATE_LIMIT per address.
export const SERVICE_ACT_PREAUTH_RATE_LIMIT: RateLimitConfig = { limit: 240, windowMs: 60_000 };
export const SERVICE_ACT_RATE_LIMIT: RateLimitConfig = { limit: 120, windowMs: 60_000 };
const LAST_USED_WRITE_INTERVAL_MS = 60_000;

export type GeneratedServiceToken = { token: string; tokenHash: string };

export function generateServiceToken(): GeneratedServiceToken {
  const token = `hsa_${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: hashServiceToken(token) };
}

export function hashServiceToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The token from "Authorization: Bearer hsa_…", or null when the header is absent or malformed. */
export function parseServiceBearer(header: string | null): string | null {
  if (!header || header.length > 200) return null;
  const match = /^Bearer (\S+)$/.exec(header);
  return match && TOKEN_PATTERN.test(match[1]) ? match[1] : null;
}

export type GrantCreateInput = { label: string | null; days: number; scope: ServiceScope };

export function parseGrantCreateInput(value: unknown):
  | { ok: true; value: GrantCreateInput }
  | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "Request body must be a JSON object" };
  }
  const body = value as Record<string, unknown>;
  const unknownKeys = Object.keys(body).filter((key) => key !== "label" && key !== "days" && key !== "scope");
  if (unknownKeys.length) return { ok: false, error: "Unexpected fields" };
  let label: string | null = null;
  if (body.label !== undefined && body.label !== null) {
    if (typeof body.label !== "string") return { ok: false, error: "label must be text" };
    const cleaned = body.label.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (cleaned.length > LABEL_MAX) return { ok: false, error: `label must be at most ${LABEL_MAX} characters` };
    label = cleaned || null;
  }
  let days = SERVICE_GRANT_DEFAULT_DAYS;
  if (body.days !== undefined) {
    if (typeof body.days !== "number" || !Number.isInteger(body.days) || body.days < 1 || body.days > SERVICE_GRANT_MAX_DAYS) {
      return { ok: false, error: `days must be a whole number from 1 to ${SERVICE_GRANT_MAX_DAYS}` };
    }
    days = body.days;
  }
  let scope: ServiceScope = SERVICE_SCOPE_TENDER_STATUS;
  if (body.scope !== undefined) {
    if (typeof body.scope !== "string" || !(SERVICE_SCOPES as readonly string[]).includes(body.scope)) {
      return { ok: false, error: `scope must be ${SERVICE_SCOPES.join(" or ")}` };
    }
    scope = body.scope as ServiceScope;
  }
  return { ok: true, value: { label, days, scope } };
}

export type GrantView = {
  id: string; label: string | null; audience: string; scope: string; createdAt: string; expiresAt: string;
  revokedAt: string | null; lastUsedAt: string | null; useCount: number; active: boolean;
};

export function grantView(grant: {
  id: string; label: string | null; audience: string; scope: string; createdAt: Date; expiresAt: Date;
  revokedAt: Date | null; lastUsedAt: Date | null; useCount: number;
}, now = new Date()): GrantView {
  return {
    id: grant.id, label: grant.label, audience: grant.audience, scope: grant.scope,
    createdAt: grant.createdAt.toISOString(), expiresAt: grant.expiresAt.toISOString(),
    revokedAt: grant.revokedAt?.toISOString() ?? null, lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
    useCount: grant.useCount, active: !grant.revokedAt && grant.expiresAt > now,
  };
}

export type ServiceAuthResult =
  | { ok: true; grantId: string; userId: string; expiresAt: Date; scope: string }
  | { ok: false; status: 401 | 403 | 429; error: string; retryAfter?: number };

function denied(status: 401 | 403 | 429, error: string, retryAfter?: number): ServiceAuthResult {
  return { ok: false, status, error, retryAfter };
}

function tooMany(resetAt: number): ServiceAuthResult {
  return denied(429, "Too many requests", Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)));
}

/** A refused attempt: counted against the client address, answered with the same 401 every time. */
async function refuse(address: string): Promise<ServiceAuthResult> {
  const limited = await rateLimitPersistent(`service-denied:${address}`, SERVICE_DENIED_RATE_LIMIT);
  if (!limited.allowed) return tooMany(limited.resetAt);
  return denied(401, "Service authorization required");
}

/**
 * Authenticate a service request for `scope`. Fail-closed: a missing, malformed, unknown,
 * revoked or expired token, a deleted tenant, or a grant without this scope/audience is refused.
 * The error text never says which of those it was (no oracle for token probing).
 */
// Bucket-name prefixes and limits for one kind of grant (the per-address bucket before authentication, the
// per-grant bucket after). The prefixes are plain names, never secrets.
type ServiceLimits = { addressPrefix: string; addressLimit: RateLimitConfig; grantPrefix: string; grantLimit: RateLimitConfig };
const READ_LIMITS: ServiceLimits = { addressPrefix: "service-preauth", addressLimit: SERVICE_PREAUTH_RATE_LIMIT,
                                     grantPrefix: "service-read", grantLimit: SERVICE_READ_RATE_LIMIT };
const ACT_LIMITS: ServiceLimits = { addressPrefix: "service-act-preauth", addressLimit: SERVICE_ACT_PREAUTH_RATE_LIMIT,
                                    grantPrefix: "service-act", grantLimit: SERVICE_ACT_RATE_LIMIT };

export async function authenticateServiceRequest(req: Request, scope: string | readonly string[], now = new Date(),
                                                 limits: ServiceLimits = READ_LIMITS): Promise<ServiceAuthResult> {
  const scopes: readonly string[] = typeof scope === "string" ? [scope] : scope;
  const address = getClientIp(req);
  // 1. Pre-authentication, per client address: nothing token-specific is written or read before it.
  const preauth = await rateLimitPersistent(`${limits.addressPrefix}:${address}`, limits.addressLimit);
  if (!preauth.allowed) return tooMany(preauth.resetAt);
  // 2. An address that already used up its refused attempts gets no lookup at all (read-only check).
  const refusals = await rateLimitPeek(`service-denied:${address}`, SERVICE_DENIED_RATE_LIMIT);
  if (refusals.exhausted) return tooMany(refusals.resetAt);
  const token = parseServiceBearer(req.headers.get("authorization"));
  if (!token) return refuse(address);
  await prismaReady;
  const grant = await prisma.serviceAccessGrant.findUnique({
    where: { tokenHash: hashServiceToken(token) },
    select: { id: true, userId: true, audience: true, scope: true, expiresAt: true, revokedAt: true, lastUsedAt: true,
              user: { select: { deletedAt: true } } },
  });
  const usable = grant && !grant.revokedAt && grant.expiresAt > now && !grant.user.deletedAt;
  if (!usable) return refuse(address);
  // 3. Per grant, keyed by its id: only real grants ever get a bucket.
  const perGrant = await rateLimitPersistent(`${limits.grantPrefix}:${grant.id}`, limits.grantLimit);
  if (!perGrant.allowed) return tooMany(perGrant.resetAt);
  if (grant.audience !== SERVICE_AUDIENCE || !scopes.includes(grant.scope)) {
    await logAction({ userId: grant.userId, action: "SERVICE_GRANT_DENIED", entityType: "ServiceAccessGrant",
                      entityId: grant.id, description: "Service grant used outside its scope",
                      metadata: { scope: scopes.join(",") } });
    return denied(403, "This grant does not allow this request");
  }
  // Record use at most once a minute per grant (no write on every poll).
  if (!grant.lastUsedAt || now.getTime() - grant.lastUsedAt.getTime() >= LAST_USED_WRITE_INTERVAL_MS) {
    await prisma.serviceAccessGrant.updateMany({
      where: { id: grant.id, revokedAt: null },
      data: { lastUsedAt: now, useCount: { increment: 1 } },
    });
  }
  return { ok: true, grantId: grant.id, userId: grant.userId, expiresAt: grant.expiresAt, scope: grant.scope };
}

// One authentication per request: lib/auth.ts getSession() can be called several times while a
// route runs (getSession, getCurrentUser, requireRole), and each call must not count against the
// rate limits or write the audit row again. Keyed by the request's own headers object (the one
// next/headers returns for this request), never by anything a client can choose.
const actMemo = new WeakMap<object, Promise<string | null>>();

/**
 * The user a full-access grant acts for on this request, or null (fail-closed). Called by
 * lib/auth.ts getSession() only when the request presents "Bearer hsa_…": such a request never
 * falls back to a browser cookie (middleware.ts also strips cookies from it). Requires the route
 * marker that middleware.ts alone writes, and re-checks it against lib/service-act-routes.ts.
 * A mutating request is recorded as SERVICE_GRANT_ACT unless recordAction is false (the rate guard's hop).
 */
export async function serviceActUserId(headers: Headers, now = new Date(),
                                       options: { recordAction?: boolean } = {}): Promise<string | null> {
  const route = headers.get(SERVICE_ACT_ROUTE_HEADER);
  if (!serviceActRouteHeaderAllowed(route)) return null;
  const token = parseServiceBearer(headers.get("authorization"));
  if (!token) return null;
  const cached = actMemo.get(headers);
  if (cached) return cached;
  const work = (async () => {
    const auth = await authenticateServiceRequest(new Request("https://service.invalid/", { headers }),
                                                  SERVICE_SCOPE_TENDER_ACT, now, ACT_LIMITS);
    if (!auth.ok) return null;
    const method = (route as string).slice(0, (route as string).indexOf(" "));
    // app/api/internal/rate-guard authenticates the first hop of a guarded mutation and forwards it; the
    // forwarded request reaches the route that acts and records it there, so a guarded request is
    // recorded once, not twice (Codex P2 on PR #1320).
    if (method !== "GET" && options.recordAction !== false) {
      await logAction({ userId: auth.userId, action: "SERVICE_GRANT_ACT", entityType: "ServiceAccessGrant",
                        entityId: auth.grantId, description: "Full-access service grant acted for its owner",
                        metadata: { route } });
    }
    return auth.userId;
  })().catch(() => null);
  actMemo.set(headers, work);
  return work;
}

/**
 * The ONLY tender fields the service route may read. Adding a field here is a security change.
 * readinessScore is deliberately absent: the Tender App itself no longer shows it, because the
 * persisted score is not a valid workflow-stage or progress metric (Issue #1134).
 */
export const TENDER_STATUS_SELECT = {
  id: true, title: true, reference: true, status: true, stage: true, deadline: true, updatedAt: true,
} as const;

export type TenderStatusItem = {
  id: string; title: string; reference: string | null; status: string; stage: string;
  deadline: string | null; updatedAt: string;
  latestJob: { type: string; status: string; updatedAt: string } | null;
};

function clip(value: string | null, limit: number): string | null {
  if (value === null) return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return cleaned.length > limit ? `${cleaned.slice(0, limit - 1)}…` : cleaned;
}

/** Minimal status of the tenant's tenders: soonest deadline first, at most SERVICE_TENDER_LIMIT. */
export async function readTenderStatus(userId: string, now = new Date()) {
  await prismaReady;
  const [tenders, total, byStatus] = await Promise.all([
    prisma.tender.findMany({
      where: { userId },
      select: TENDER_STATUS_SELECT,
      orderBy: [{ deadline: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
      take: SERVICE_TENDER_LIMIT,
    }),
    prisma.tender.count({ where: { userId } }),
    prisma.tender.groupBy({ by: ["status"], where: { userId }, _count: { id: true } }),
  ]);
  const ids = tenders.map((tender) => tender.id);
  // Exactly one latest job per selected tender, chosen by the database. A global row limit across all
  // tenders could drop every job of a less recently updated tender and report latestJob: null for it
  // while it has a running or failed job (Codex, PR #1311). Still scoped to this tenant's own jobs.
  // $queryRaw is called on the client itself (see lib/tender-generation-readiness.ts).
  const jobs = ids.length
    ? await prisma.$queryRaw<Array<{ tenderId: string; jobType: string; status: string; updatedAt: Date }>>`
        SELECT DISTINCT ON ("tenderId") "tenderId", "jobType", "status", "updatedAt"
        FROM "AiJob"
        WHERE "userId" = ${userId} AND "tenderId" IN (${Prisma.join(ids)})
        ORDER BY "tenderId", "updatedAt" DESC, "id" DESC`
    : [];
  const latest = new Map<string, { type: string; status: string; updatedAt: string }>();
  for (const job of jobs) {
    latest.set(job.tenderId, { type: job.jobType, status: job.status, updatedAt: new Date(job.updatedAt).toISOString() });
  }
  const items: TenderStatusItem[] = tenders.map((tender) => ({
    id: tender.id,
    title: clip(tender.title, 160) ?? "",
    reference: clip(tender.reference, 80),
    status: tender.status,
    stage: tender.stage,
    deadline: tender.deadline?.toISOString() ?? null,
    updatedAt: tender.updatedAt.toISOString(),
    latestJob: latest.get(tender.id) ?? null,
  }));
  return {
    generatedAt: now.toISOString(),
    total,
    truncated: total > tenders.length,
    byStatus: Object.fromEntries(byStatus.map((row) => [row.status, row._count.id])),
    tenders: items,
  };
}
