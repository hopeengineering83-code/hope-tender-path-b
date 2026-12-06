// Which Tender App API routes a full-access service grant (scope "tenders:act") may reach.
//
// Owner decision, 6 Dec 2026 (HOPE ONE AGENT session): "I want chatgpt to do anything including
// preparing tenders, editing tenders, preparing proposals and sending the proposals and do whatever
// the tender App can do", and ChatGPT decides AI Analyze and Run Engine itself. A tenders:act grant
// therefore acts as its owner on the tender workflow routes below, with that owner's role.
//
// Edge-safe (imported by middleware.ts): no Prisma, no Node APIs. lib/auth.ts re-checks the same
// list in the Node runtime, so the route list is enforced twice.
//
// Never reachable with a grant, whatever the method:
//   - accounts, sign-in, sessions, users, settings (service grants included: a grant can never
//     issue, list or revoke grants), admin, audit, analytics, system, AI provider keys and runtime,
//     cron, internal worker and dispatch routes;
//   - deleting a whole tender (DELETE /api/tenders/{id});
//   - changing the Company Vault other than adding documents through the secure upload: its routes
//     can hard-delete records (POST /api/company/cleanup-support-imports), bulk soft-delete them
//     (DELETE .../batch) and mark them REVIEWED, which is the owner's own attestation (PATCH
//     .../batch, PATCH .../{id}). A verb rule cannot tell an edit from an approval or a cleanup, so
//     the grant READS the Vault and adds documents only (Codex P1 on PR #1320).

export const SERVICE_ACT_ROUTE_HEADER = "x-hope-service-act";
export const SERVICE_ACT_SCOPE = "tenders:act";

const ID = "[A-Za-z0-9_-]{1,64}";
// Static routes that sit beside a dynamic [id] segment. ID would match their names, so each id rule
// excludes them: /api/ai-jobs/run-next and /api/ai-jobs/dispatch are the worker and dispatcher, which a
// grant must never call (Codex P2 on PR #1320: GET run-next runs queued jobs). /api/tenders/summary and
// /api/tenders/upload-first have their own rules below. tests/service-act-routes.test.ts fails when a new
// static route appears in one of these folders without being listed here.
export const SERVICE_ACT_RESERVED_SEGMENTS = {
  "ai-jobs": ["dispatch", "run-next"],
  jobs: [],
  tenders: ["summary", "upload-first"],
} as const;
function idExcept(reserved: readonly string[]): string {
  return reserved.length ? `(?!(?:${reserved.join("|")})(?:/|$))${ID}` : ID;
}
const TENDER_ID = idExcept(SERVICE_ACT_RESERVED_SEGMENTS.tenders);
const AI_JOB_ID = idExcept(SERVICE_ACT_RESERVED_SEGMENTS["ai-jobs"]);
const JOB_ID = idExcept(SERVICE_ACT_RESERVED_SEGMENTS.jobs);
type Rule = { pattern: RegExp; methods: ReadonlySet<string> };

const READ = new Set(["GET"]);
const WRITE = new Set(["GET", "POST", "PATCH", "PUT"]);   // a tender itself: read and edit, never delete
const ANY = new Set(["GET", "POST", "PATCH", "PUT", "DELETE"]);

const RULES: readonly Rule[] = [
  { pattern: /^\/api\/tenders$/, methods: new Set(["GET", "POST"]) },
  { pattern: /^\/api\/tenders\/summary$/, methods: READ },
  { pattern: /^\/api\/tenders\/upload-first$/, methods: new Set(["POST"]) },
  // The tender itself: read and edit, never delete.
  { pattern: new RegExp(`^/api/tenders/${TENDER_ID}$`), methods: WRITE },
  // Everything inside one tender: files, AI Analyze, Run Engine, requirements, documents,
  // generation, validation, pricing, readiness, export and download. Not its public share link
  // (/share), which would publish tender data outside the app.
  { pattern: new RegExp(`^/api/tenders/${TENDER_ID}/(?!share(?:/|$))[A-Za-z0-9_./-]{1,200}$`), methods: ANY },
  // Tender and Company Vault uploads (the canonical secure upload route).
  { pattern: /^\/api\/upload$/, methods: new Set(["POST"]) },
  // Company Vault and brand assets: read only (documents are added through /api/upload above).
  { pattern: /^\/api\/company$/, methods: READ },
  { pattern: /^\/api\/company\/[A-Za-z0-9_./-]{1,200}$/, methods: READ },
  // Job progress (status only; the worker's run-next and dispatch routes are excluded).
  { pattern: /^\/api\/ai-jobs$/, methods: READ },
  { pattern: new RegExp(`^/api/ai-jobs/${AI_JOB_ID}$`), methods: READ },
  { pattern: new RegExp(`^/api/ai-jobs/${AI_JOB_ID}/recover$`), methods: new Set(["POST"]) },
  { pattern: new RegExp(`^/api/jobs/${JOB_ID}$`), methods: READ },
  { pattern: /^\/api\/documents$/, methods: READ },
  { pattern: /^\/api\/search$/, methods: READ },
  { pattern: /^\/api\/notifications$/, methods: READ },
];

/** True when a tenders:act grant may call `method` on `pathname`. Fail-closed on anything odd. */
export function serviceActRouteAllowed(method: string, pathname: string): boolean {
  if (typeof method !== "string" || typeof pathname !== "string") return false;
  if (pathname.length > 300 || pathname.includes("..") || pathname.includes("//") || pathname.endsWith("/")) return false;
  const verb = method.toUpperCase();
  return RULES.some((rule) => rule.methods.has(verb) && rule.pattern.test(pathname));
}

/** The value middleware.ts writes into SERVICE_ACT_ROUTE_HEADER for an allowed request. */
export function serviceActRouteValue(method: string, pathname: string): string {
  return `${method.toUpperCase()} ${pathname}`;
}

/** Parses SERVICE_ACT_ROUTE_HEADER back and re-checks it against the same list. */
export function serviceActRouteHeaderAllowed(value: string | null): boolean {
  if (!value || value.length > 320) return false;
  const space = value.indexOf(" ");
  if (space < 1) return false;
  return serviceActRouteAllowed(value.slice(0, space), value.slice(space + 1));
}

/** "Authorization: Bearer hsa_…" — a service grant token is being presented (not yet verified). */
export function presentsServiceGrant(authorization: string | null): boolean {
  return typeof authorization === "string" && authorization.startsWith("Bearer hsa_");
}
