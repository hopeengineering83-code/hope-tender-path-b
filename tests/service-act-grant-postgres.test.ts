// Real-PostgreSQL proof for full-access service grants (scope "tenders:act", owner decision 6 Dec
// 2026: HOPE ONE AGENT, and ChatGPT through it, act as the owner on the tender workflow):
//   - the owner issues one from Settings; at most SERVICE_GRANT_MAX_ACTIVE_ACT_PER_USER at a time;
//   - through lib/auth.ts getSession() it acts as its owner on allowed routes, with the owner's
//     role and the route's own tenant checks (another user's tender stays unreachable);
//   - without middleware's route marker, on a route outside the list, with a read-only grant,
//     revoked, or invalid, it is refused, and it never falls back to a browser cookie;
//   - a grant can never issue grants; mutations are audited once per request; the read-only
//     status route also accepts it; the database CHECK allows exactly the two scopes.
import { after, before, describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { prisma, prismaReady } from "../lib/prisma";
import { hashServiceToken } from "../lib/service-access";
import { SERVICE_ACT_ROUTE_HEADER } from "../lib/service-act-routes";

if (process.env.RUN_DB_INTEGRATION !== "true") {
  console.error("FATAL: RUN_DB_INTEGRATION=true is required for full-access service grant tests.");
  process.exit(1);
}

// next/headers for route handlers run outside Next: the browser cookie jar and this request's headers.
let cookieStore: Record<string, string> = {};
let requestHeaders = new Headers();
const nextHeadersMock = {
  cookies: async () => ({
    get: (name: string) => cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => { cookieStore[name] = value; },
    delete: (name: string) => { delete cookieStore[name]; },
    getAll: () => Object.entries(cookieStore).map(([name, value]) => ({ name, value })),
  }),
  headers: async () => requestHeaders,
};
const Module = require("module");
const originalResolve = (Module as any)._resolveFilename;
(Module as any)._resolveFilename = function (request: string, ...args: any[]) {
  if (request === "next/headers") return (require.resolve as any).__service_act_next_headers_mock_path || "";
  return originalResolve.call(this, request, ...args);
};
const mockModulePath = "__service_act_next_headers_mock__";
require.cache[mockModulePath] = {
  id: mockModulePath, filename: mockModulePath, loaded: true, exports: nextHeadersMock, paths: [], children: [], parent: null,
} as any;
(require.resolve as any).__service_act_next_headers_mock_path = mockModulePath;

const SESSION_COOKIE = "hope_session";

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET ?? process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("A test session secret of at least 32 characters is required");
  return secret;
}

async function browserCookie(userId: string): Promise<string> {
  const expiresAt = new Date(Date.now() + 86400 * 1000);
  const payload = { userId, exp: Math.floor(expiresAt.getTime() / 1000), nonce: randomBytes(24).toString("base64url") };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const token = `${encoded}.${createHmac("sha256", sessionSecret()).update(encoded).digest("base64url")}`;
  await prisma.session.create({ data: { token: createHash("sha256").update(token).digest("hex"), userId, expiresAt } });
  return token;
}

async function signIn(userId: string) {
  requestHeaders = new Headers();
  cookieStore = { [SESSION_COOKIE]: await browserCookie(userId) };
}

const run = randomUUID().slice(0, 8);
const addr = (n: number) => `2001:db8:${run.slice(0, 4)}:${run.slice(4, 8)}::${n.toString(16)}`;
const users: Record<string, string> = {};
const tenders: Record<string, string> = {};

/** This request's headers (as next/headers sees them) plus `extra`, for a handler that reads req.headers. */
function requestHeadersWith(extra: Record<string, string>): Headers {
  const headers = new Headers(requestHeaders);
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return headers;
}

/** What middleware.ts hands a route for a request presenting a grant (cookies stripped, route marked). */
function asGrant(token: string, method: string, path: string, marker: string | null = `${method} ${path}`) {
  cookieStore = {};
  requestHeaders = new Headers({ authorization: `Bearer ${token}`, "x-forwarded-for": addr(20) });
  if (marker !== null) requestHeaders.set(SERVICE_ACT_ROUTE_HEADER, marker);
}

type Routes = {
  grants: typeof import("../app/api/settings/service-grants/route");
  grant: typeof import("../app/api/settings/service-grants/[id]/route");
  tender: typeof import("../app/api/tenders/[id]/route");
  status: typeof import("../app/api/service/v1/tender-status/route");
};
let routes: Routes;
let auth: typeof import("../lib/auth");

async function issue(as: string, body: Record<string, unknown>) {
  await signIn(users[as]);
  const response = await routes.grants.POST(new Request("https://tender.example/api/settings/service-grants", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }) as any);
  return { status: response.status, body: await response.json() };
}

async function getTender(id: string) {
  const response = await routes.tender.GET(new Request(`https://tender.example/api/tenders/${id}`),
                                           { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function actAudits(grantId: string) {
  return prisma.auditLog.findMany({ where: { action: "SERVICE_GRANT_ACT", entityId: grantId }, orderBy: { createdAt: "asc" } });
}

before(async () => {
  process.env.VERCEL = "1";
  await prismaReady;
  routes = {
    grants: await import("../app/api/settings/service-grants/route"),
    grant: await import("../app/api/settings/service-grants/[id]/route"),
    tender: await import("../app/api/tenders/[id]/route"),
    status: await import("../app/api/service/v1/tender-status/route"),
  };
  auth = await import("../lib/auth");
  for (const [key, role] of [["owner", "ADMIN"], ["other", "ADMIN"]]) {
    const user = await prisma.user.create({ data: { email: `${key}-${run}@service-act.test`, passwordHash: "x", role } });
    users[key] = user.id;
  }
  for (const [name, owner] of [["Mine", "owner"], ["Theirs", "other"]] as const) {
    const tender = await prisma.tender.create({ data: {
      userId: users[owner], title: `${name} ${run}`, reference: `ACT-${name}`, status: "IN_PROGRESS",
      deadline: new Date(Date.now() + 5 * 86400_000),
    } });
    tenders[name] = tender.id;
  }
});

after(async () => {
  const ids = Object.values(users);
  await prisma.tender.deleteMany({ where: { userId: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });          // grants and sessions cascade
  await prisma.$disconnect();
});

describe("full-access service grant (real PostgreSQL)", () => {
  let actToken = "";
  let actGrantId = "";
  let readToken = "";

  it("the owner issues a full-access grant; only its hash is stored; at most two are active", async () => {
    const first = await issue("owner", { label: "HOPE ONE AGENT (ChatGPT)", days: 30, scope: "tenders:act" });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.grant.scope, "tenders:act");
    actToken = first.body.token;
    actGrantId = first.body.grant.id;
    const stored = await prisma.serviceAccessGrant.findUniqueOrThrow({ where: { id: actGrantId } });
    assert.equal(stored.scope, "tenders:act");
    assert.equal(stored.tokenHash, hashServiceToken(actToken));
    assert.ok(!JSON.stringify(stored).includes(actToken));
    const created = await prisma.auditLog.findFirst({ where: { action: "SERVICE_GRANT_CREATED", entityId: actGrantId } });
    assert.equal(created?.description, "Full-access service grant issued");

    assert.equal((await issue("owner", { scope: "tenders:act" })).status, 201);
    const third = await issue("owner", { scope: "tenders:act" });
    assert.equal(third.status, 409);
    assert.match(third.body.error, /At most 2 active full-access grants/);

    const read = await issue("owner", { label: "read only" });
    assert.equal(read.status, 201);
    assert.equal(read.body.grant.scope, "tenders:status:read");
    readToken = read.body.token;
    assert.equal((await issue("owner", { scope: "tenders:everything" })).status, 400);
  });

  it("acts as its owner on an allowed route, with the route's own tenant check", async () => {
    asGrant(actToken, "GET", `/api/tenders/${tenders.Mine}`);
    const mine = await getTender(tenders.Mine);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.tender?.id ?? mine.body.id, tenders.Mine);

    asGrant(actToken, "GET", `/api/tenders/${tenders.Theirs}`);
    assert.equal((await getTender(tenders.Theirs)).status, 404);      // another user's tender: not this grant's
  });

  it("is refused without middleware's route marker, or with a marker for a route outside the list", async () => {
    asGrant(actToken, "GET", `/api/tenders/${tenders.Mine}`, null);
    assert.equal((await getTender(tenders.Mine)).status, 401);
    asGrant(actToken, "GET", `/api/tenders/${tenders.Mine}`, "GET /api/settings/service-grants");
    assert.equal((await getTender(tenders.Mine)).status, 401);
    asGrant(actToken, "GET", `/api/tenders/${tenders.Mine}`, `DELETE /api/tenders/${tenders.Mine}`);
    assert.equal((await getTender(tenders.Mine)).status, 401);
  });

  it("reaches AI Analyze and Run Engine as the owner, where their own gates still decide", async () => {
    const analyze = await import("../app/api/tenders/[id]/manual-ai-analyze/route");
    const engine = await import("../app/api/tenders/[id]/engine/route");
    const call = async (route: { POST: Function }, name: string, id: string) => {
      asGrant(actToken, "POST", `/api/tenders/${id}/${name}`);
      const response: Response = await route.POST(new Request(`https://tender.example/api/tenders/${id}/${name}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      }), { params: Promise.resolve({ id }) });
      return { status: response.status, body: await response.json().catch(() => null) };
    };
    for (const [route, name, gate] of [[analyze, "manual-ai-analyze", "AI_ANALYZE_QUEUE_FAILED"],
                                       [engine, "engine", "NO_TENDER_FILES"]] as const) {
      // Authenticated as the owner: never 401/403. A tender without source files is still refused by the
      // route's own fail-closed gate (its own code), so nothing is queued.
      const mine = await call(route, name, tenders.Mine);
      assert.ok(![401, 403].includes(mine.status), `${name}: ${mine.status} ${JSON.stringify(mine.body)}`);
      assert.equal(mine.body?.code, gate, `${name} must be stopped by its own gate: ${JSON.stringify(mine.body)}`);
      assert.equal((await call(route, name, tenders.Theirs)).status, 404, `${name} on another user's tender`);
    }
    assert.equal(await prisma.aiJob.count({ where: { tenderId: { in: [tenders.Mine, tenders.Theirs] } } }), 0);
  });

  it("reads the submission facts the agent sends by, with each fact's status, for its owner only", async () => {
    await prisma.tender.update({ where: { id: tenders.Mine }, data: {
      submissionMethod: "Email", submissionEmails: "bids@invented-client.test",
      submissionEmailSubject: `ACT-Mine ${run}`,
    } });
    const route = await import("../app/api/tenders/[id]/submission-facts/route");
    const call = async (id: string) => {
      asGrant(actToken, "GET", `/api/tenders/${id}/submission-facts`);
      const response = await route.GET(new Request(`https://tender.example/api/tenders/${id}/submission-facts`),
                                       { params: Promise.resolve({ id }) });
      return { status: response.status, body: await response.json() };
    };
    let mine = await call(tenders.Mine);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.tenderId, tenders.Mine);
    // Codex P1 on #1320: an address counts as the tender's only when it is written in an active source file.
    assert.deepEqual(mine.body.submissionEmailsInSource, []);
    // Codex P2 on #1320: a longer address that merely contains the stored one is a different address.
    const file = await prisma.tenderFile.create({ data: {
      tenderId: tenders.Mine, fileName: "rfp.pdf", originalFileName: "Invented RFP.pdf", mimeType: "application/pdf",
      size: 10, extractedText: "Write to bids@invented-client.test.attacker.test or xbids@invented-client.test." } });
    mine = await call(tenders.Mine);
    // The source states only the two longer addresses, so the stored one never counts as stated; the
    // longer ones are reported as written there (the agent still sends only to an address the tender states).
    assert.ok(!mine.body.submissionEmailsInSource.map((e: string) => e.toLowerCase()).includes("bids@invented-client.test"),
              "a substring of a longer address is not that address");
    for (const address of mine.body.submissionEmailsInSource) {
      assert.ok(["bids@invented-client.test.attacker.test", "xbids@invented-client.test"].includes(address.toLowerCase()),
                address);
    }
    await prisma.tenderFile.update({ where: { id: file.id }, data: {
      extractedText: "Submit the proposal to BIDS@invented-client.test before the deadline." } });
    mine = await call(tenders.Mine);
    assert.deepEqual(mine.body.submissionEmailsInSource.map((e: string) => e.toLowerCase()), ["bids@invented-client.test"]);
    // Owner decision 6 Dec 2026: an address alone, with no deadline in the documents, is not enough to send.
    assert.equal(mine.body.automaticEmailSubmissionSourceVerified, false);
    assert.ok(Array.isArray(mine.body.automaticEmailSubmissionBlockers) && mine.body.automaticEmailSubmissionBlockers.length > 0);
    assert.match(mine.body.automaticEmailSubmissionBlockers.join(" "), /deadline's date is not written/);
    // The effective-facts parser labels the stored deadline as source text even when the documents state another
    // date; the proof compares it with the documents' own wording.
    await prisma.tenderFile.update({ where: { id: file.id }, data: { extractedText:
      "Instructions to Bidders. Bids shall be submitted by e-mail to BIDS@invented-client.test no later than 15:00 hours local time on 20 December 2026." } });
    mine = await call(tenders.Mine);
    assert.equal(mine.body.automaticEmailSubmissionSourceVerified, false, "the stored deadline is not the documents' date");
    await prisma.tender.update({ where: { id: tenders.Mine }, data: { deadline: new Date("2026-12-20T12:00:00.000Z") } });
    mine = await call(tenders.Mine);
    assert.deepEqual([mine.body.automaticEmailSubmissionSourceVerified, mine.body.automaticEmailSubmissionBlockers], [true, []],
                     JSON.stringify(mine.body.facts));
    await prisma.tenderFile.update({ where: { id: file.id }, data: { extractedText:
      "Bids shall be submitted by e-mail to BIDS@invented-client.test no later than 15:00 hours local time on 20 December 2026. "
      + "Two hard copies in sealed envelopes must also be delivered to the Ministry." } });
    mine = await call(tenders.Mine);
    assert.equal(mine.body.automaticEmailSubmissionSourceVerified, false, "a hard-copy requirement waits for the owner");
    await prisma.tenderFile.update({ where: { id: file.id }, data: { deletionStatus: "DELETED" } });
    mine = await call(tenders.Mine);
    assert.deepEqual(mine.body.submissionEmailsInSource, [], "a deleted file is not the tender's source");
    assert.deepEqual(Object.keys(mine.body.facts).sort(),
                     ["deadline", "submissionAddress", "submissionEmailSubject", "submissionEmails", "submissionMethod"]);
    const emails = mine.body.facts.submissionEmails;
    assert.ok(emails && typeof emails.status === "string", JSON.stringify(emails));
    // Stored only as a scalar on the tender, not found in a source document: the agent must not treat it as
    // source-grounded (it sends only to ledger/source-text addresses).
    assert.ok(!["resolved_from_ledger", "resolved_from_source_text"].includes(emails.status), emails.status);
    assert.equal((await call(tenders.Theirs)).status, 404);
  });

  it("an ADMIN owner's grant never uses the administrator's cross-tenant exceptions", async () => {
    // Codex P1 on #1320: routes let an ADMIN read another user's job or tender; a grant is tenant-bound.
    const auth = await import("../lib/auth");
    const job = await prisma.aiJob.create({ data: { userId: users.other, tenderId: tenders.Theirs,
                                                     jobType: "AI_ANALYZE", status: "QUEUED", output: "THEIRS" } });
    try {
      const jobRoute = await import("../app/api/ai-jobs/[id]/route");
      asGrant(actToken, "GET", `/api/ai-jobs/${job.id}`);
      assert.equal((await auth.getCurrentUser())?.role, "PROPOSAL_MANAGER");
      const answer = await jobRoute.GET(new Request(`https://tender.example/api/ai-jobs/${job.id}`),
                                        { params: Promise.resolve({ id: job.id }) });
      assert.ok([403, 404].includes(answer.status), `another user's job: ${answer.status}`);
      assert.ok(!(await answer.text()).includes("THEIRS"));
      const versions = await import("../app/api/tenders/[id]/proposal-versions/route");
      asGrant(actToken, "GET", `/api/tenders/${tenders.Theirs}/proposal-versions`);
      const listed = await versions.GET(new Request(`https://tender.example/api/tenders/${tenders.Theirs}/proposal-versions`),
                                        { params: Promise.resolve({ id: tenders.Theirs }) });
      assert.equal(listed.status, 404, "another user's tender versions");
      // The same owner in the browser keeps the role (only a grant is capped).
      await signIn(users.owner);
      assert.equal((await auth.getCurrentUser())?.role, "ADMIN");
    } finally {
      await prisma.aiJob.delete({ where: { id: job.id } });
    }
  });

  it("can never issue, list or revoke grants, even with a forged marker", async () => {
    asGrant(actToken, "POST", "/api/settings/service-grants");
    const response = await routes.grants.POST(new Request("https://tender.example/api/settings/service-grants", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scope: "tenders:act" }),
    }) as any);
    assert.equal(response.status, 401);
    asGrant(actToken, "GET", "/api/settings/service-grants");
    assert.equal((await routes.grants.GET()).status, 401);
  });

  it("a read-only grant, an unknown token or a revoked grant cannot act; a cookie is never the fallback", async () => {
    asGrant(readToken, "GET", `/api/tenders/${tenders.Mine}`);
    assert.equal((await getTender(tenders.Mine)).status, 401);
    asGrant("hsa_" + "Q".repeat(43), "GET", `/api/tenders/${tenders.Mine}`);
    assert.equal((await getTender(tenders.Mine)).status, 401);
    // An invalid grant alongside the owner's own valid browser session: still refused.
    asGrant("hsa_" + "Z".repeat(43), "GET", `/api/tenders/${tenders.Mine}`);
    cookieStore = { [SESSION_COOKIE]: await browserCookie(users.owner) };
    assert.equal((await getTender(tenders.Mine)).status, 401);
  });

  it("audits each mutating request once (however often the route reads the session), never reads", async () => {
    const before = (await actAudits(actGrantId)).length;
    asGrant(actToken, "GET", `/api/tenders/${tenders.Mine}`);
    assert.equal((await getTender(tenders.Mine)).status, 200);
    assert.equal((await actAudits(actGrantId)).length, before, "a read writes no audit row");

    asGrant(actToken, "PUT", `/api/tenders/${tenders.Mine}`);
    assert.equal(await auth.getSession(), users.owner);
    assert.equal((await auth.getCurrentUser())?.id, users.owner);     // same request: no second row
    const response = await routes.tender.PUT(new Request(`https://tender.example/api/tenders/${tenders.Mine}`, {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: `Edited by ChatGPT ${run}` }),
    }), { params: Promise.resolve({ id: tenders.Mine }) });
    assert.equal(response.status, 200, await response.clone().text());
    const updated = await prisma.tender.findUniqueOrThrow({ where: { id: tenders.Mine } });
    assert.equal(updated.title, `Edited by ChatGPT ${run}`);
    const rows = await actAudits(actGrantId);
    assert.equal(rows.length, before + 1, "one audit row for the one mutating request");
    assert.equal(rows.at(-1)?.userId, users.owner);
    assert.equal(JSON.parse(rows.at(-1)!.metadata).route, `PUT /api/tenders/${tenders.Mine}`);
  });

  // Codex P2 on #1320: a guarded mutation (ai-analyze, generate) passes through
  // app/api/internal/rate-guard, which authenticates and forwards it; both hops used to write a row.
  it("audits a guarded mutation once across the rate guard's internal hop", async () => {
    const before = (await actAudits(actGrantId)).length;
    const path = `/api/tenders/${tenders.Mine}/generate`;
    const guard = await import("../app/api/internal/rate-guard/route");
    const realFetch = globalThis.fetch;
    let forwarded = 0;
    // The forwarded request is a new request: middleware marks it again and the target route
    // authenticates it, as a route does (getSession, then getCurrentUser).
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      forwarded += 1;
      assert.equal(new URL(String(input)).pathname, path);
      const hop = new Headers(init?.headers);
      assert.equal(hop.get("authorization"), `Bearer ${actToken}`, "the guard forwards the grant");
      hop.delete("x-hope-internal-rate-guard");
      hop.set(SERVICE_ACT_ROUTE_HEADER, `POST ${path}`);
      requestHeaders = hop;
      assert.equal(await auth.getSession(), users.owner);
      assert.equal((await auth.getCurrentUser())?.id, users.owner);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      asGrant(actToken, "POST", path);
      const response = await guard.POST(new Request(`https://tender.example/api/internal/rate-guard?target=${encodeURIComponent(path)}`, {
        method: "POST", headers: requestHeadersWith({ "content-type": "application/json", "x-hope-guard-target": path }),
        body: JSON.stringify({}),
      }));
      assert.equal(response.status, 200, await response.clone().text());
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal(forwarded, 1);
    const rows = await actAudits(actGrantId);
    assert.equal(rows.length, before + 1, "one audit row for one guarded request");
    assert.equal(JSON.parse(rows.at(-1)!.metadata).route, `POST ${path}`);
  });

  it("also reads the status service, so the owner needs only one token", async () => {
    requestHeaders = new Headers();
    const response = await routes.status.GET(new Request("https://tender.example/api/service/v1/tender-status", {
      headers: { authorization: `Bearer ${actToken}`, "x-forwarded-for": addr(30) },
    }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.tenders.some((t: { id: string }) => t.id === tenders.Mine));
    assert.ok(!body.tenders.some((t: { id: string }) => t.id === tenders.Theirs));
    assert.equal(body.grant.scope, "tenders:act");          // the agent can show the owner which kind it holds
  });

  it("revoking it stops it on the next request", async () => {
    await signIn(users.owner);
    const revoked = await routes.grant.DELETE(new Request(`https://tender.example/api/settings/service-grants/${actGrantId}`,
      { method: "DELETE" }) as any, { params: Promise.resolve({ id: actGrantId }) });
    assert.equal(revoked.status, 200);
    asGrant(actToken, "GET", `/api/tenders/${tenders.Mine}`);
    assert.equal((await getTender(tenders.Mine)).status, 401);
  });

  it("the database CHECK allows exactly the read-only and full-access scopes", async () => {
    const base = { userId: users.owner, audience: "hope-one-agent", expiresAt: new Date(Date.now() + 86400_000) };
    await assert.rejects(prisma.serviceAccessGrant.create({ data: { ...base, scope: "tenders:everything",
                                                                       tokenHash: randomBytes(32).toString("hex") } }));
    const ok = await prisma.serviceAccessGrant.create({ data: { ...base, scope: "tenders:act",
                                                               tokenHash: randomBytes(32).toString("hex") } });
    assert.equal(ok.scope, "tenders:act");
  });
});
