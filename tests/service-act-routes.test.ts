// Full-access service grants (owner decision 6 Dec 2026): which routes a "tenders:act" grant may
// reach (lib/service-act-routes.ts), and what middleware.ts does with a request that presents one.
import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import {
  presentsServiceGrant,
  SERVICE_ACT_RESERVED_SEGMENTS,
  SERVICE_ACT_ROUTE_HEADER,
  serviceActRouteAllowed,
  serviceActRouteHeaderAllowed,
  serviceActRouteValue,
} from "../lib/service-act-routes";
import { middleware } from "../middleware";

const TENDER = "3f2b8c1e-7a44-4d0e-9a51-2f6c0b9d1e77";
const TOKEN = "hsa_" + "A".repeat(43);

describe("service act routes: what a full-access grant may reach", () => {
  it("reaches the tender workflow: create, edit, files, AI Analyze, Run Engine, generation, export, ZIP", () => {
    const allowed: Array<[string, string]> = [
      ["GET", "/api/tenders"], ["POST", "/api/tenders"], ["GET", "/api/tenders/summary"],
      ["POST", "/api/tenders/upload-first"],
      ["GET", `/api/tenders/${TENDER}`], ["PATCH", `/api/tenders/${TENDER}`], ["PUT", `/api/tenders/${TENDER}`],
      ["POST", `/api/tenders/${TENDER}/manual-ai-analyze`], ["POST", `/api/tenders/${TENDER}/ai-analyze`],
      ["POST", `/api/tenders/${TENDER}/engine`], ["POST", `/api/tenders/${TENDER}/build-plan/confirm`],
      ["POST", `/api/tenders/${TENDER}/generate`], ["POST", `/api/tenders/${TENDER}/validate`],
      ["GET", `/api/tenders/${TENDER}/export-readiness`], ["GET", `/api/tenders/${TENDER}/download`],
      ["DELETE", `/api/tenders/${TENDER}/files/abc123`], ["PATCH", `/api/tenders/${TENDER}/requirements/r1`],
      ["POST", "/api/upload"], ["GET", "/api/company"], ["GET", "/api/company/documents"],
      ["GET", "/api/company/projects/p1"], ["GET", "/api/ai-jobs"], ["GET", "/api/ai-jobs/j1"],
      ["POST", "/api/ai-jobs/j1/recover"], ["GET", "/api/jobs/j1"], ["GET", "/api/search"],
      ["GET", "/api/notifications"], ["GET", "/api/documents"],
    ];
    for (const [method, path] of allowed) {
      assert.equal(serviceActRouteAllowed(method, path), true, `${method} ${path} must be allowed`);
    }
  });

  it("never reaches accounts, settings, grants, keys, admin, cron, internal or destructive deletes", () => {
    const refused: Array<[string, string]> = [
      ["DELETE", `/api/tenders/${TENDER}`],                          // deleting a whole tender
      ["POST", `/api/tenders/${TENDER}/share`], ["GET", `/api/tenders/${TENDER}/share`],   // public share links
      ["DELETE", "/api/company/documents/d1"], ["DELETE", "/api/company/projects/p1"],   // Company Vault records
      // Codex P1 on #1320: Company routes that hard-delete, bulk-delete or mark records REVIEWED (the owner's
      // attestation) are reached by POST/PATCH too, so the grant only READS the Vault (documents: /api/upload).
      ["POST", "/api/company/cleanup-support-imports"], ["DELETE", "/api/company/experts/batch"],
      ["PATCH", "/api/company/experts/batch"], ["PATCH", "/api/company/projects/batch"],
      ["PATCH", "/api/company/experts/e1"], ["PUT", "/api/company/projects/p1"], ["POST", "/api/company/experts"],
      ["POST", "/api/company/reimport"], ["POST", "/api/company/knowledge/repair"], ["PUT", "/api/company"],
      ["POST", "/api/company/plan-b-import/finalize"], ["POST", "/api/company/documents/d1"],
      ["POST", "/api/settings/service-grants"], ["GET", "/api/settings/service-grants"],
      ["DELETE", "/api/settings/service-grants/g1"], ["POST", "/api/settings/password"],
      ["POST", "/api/auth/login"], ["POST", "/api/auth/logout"], ["GET", "/api/users"], ["PATCH", "/api/users/u1"],
      ["GET", "/api/admin/db-stats"], ["GET", "/api/audit"], ["GET", "/api/analytics"],
      ["GET", "/api/ai-providers"], ["POST", "/api/ai-providers"], ["GET", "/api/ai-runtime"],
      ["GET", "/api/cron/deadline-alerts"], ["POST", "/api/internal/rate-guard"],
      ["POST", "/api/ai-jobs/run-next"], ["POST", "/api/ai-jobs/dispatch"], ["POST", "/api/ai-jobs"],
      ["GET", "/api/system/status"], ["GET", "/dashboard"], ["GET", "/dashboard/settings"],
      ["GET", `/api/tenders/${TENDER}/../../settings/service-grants`], ["GET", "/api/tenders//x"],
      ["GET", "/api/tenders/"], ["OPTIONS", "/api/tenders"], ["HEAD", "/api/tenders"],
      ["TRACE", `/api/tenders/${TENDER}`],
    ];
    for (const [method, path] of refused) {
      assert.equal(serviceActRouteAllowed(method, path), false, `${method} ${path} must be refused`);
    }
  });

  // Codex P2 on #1320: the id rules matched the names of static routes beside them, so a grant reached
  // GET /api/ai-jobs/run-next (the worker: its GET runs queued jobs) as if it were a job id.
  it("never treats a static route beside an id segment as an id (the worker and dispatcher stay out)", () => {
    const methods = ["GET", "POST", "PATCH", "PUT", "DELETE"];
    for (const path of ["/api/ai-jobs/run-next", "/api/ai-jobs/dispatch", "/api/ai-jobs/run-next/recover",
                        "/api/ai-jobs/dispatch/recover", "/api/tenders/summary/x", "/api/tenders/upload-first/x"]) {
      for (const method of methods) {
        assert.equal(serviceActRouteAllowed(method, path), false, `${method} ${path} must be refused`);
      }
    }
    // The two tender collection routes keep only their own explicit methods.
    for (const method of methods) {
      assert.equal(serviceActRouteAllowed(method, "/api/tenders/summary"), method === "GET", `${method} summary`);
      assert.equal(serviceActRouteAllowed(method, "/api/tenders/upload-first"), method === "POST", `${method} upload-first`);
    }
    // An id that merely starts with a reserved name is still an id.
    assert.equal(serviceActRouteAllowed("GET", "/api/ai-jobs/run-next-1"), true);
    assert.equal(serviceActRouteAllowed("GET", "/api/tenders/summary2"), true);
  });

  it("lists every static route beside an id segment as reserved (a new one fails here first)", () => {
    for (const [folder, reserved] of Object.entries(SERVICE_ACT_RESERVED_SEGMENTS)) {
      const dir = join(process.cwd(), "app", "api", folder);
      const statics = readdirSync(dir).filter((name) => !name.startsWith("[") && statSync(join(dir, name)).isDirectory());
      assert.deepEqual(statics.sort(), [...reserved].sort(),
                       `app/api/${folder}: add new static routes to SERVICE_ACT_RESERVED_SEGMENTS`);
    }
  });

  it("the route marker round-trips and is re-checked against the same list", () => {
    assert.equal(serviceActRouteHeaderAllowed(serviceActRouteValue("post", `/api/tenders/${TENDER}/engine`)), true);
    assert.equal(serviceActRouteHeaderAllowed("POST /api/settings/service-grants"), false);
    assert.equal(serviceActRouteHeaderAllowed(`DELETE /api/tenders/${TENDER}`), false);
    assert.equal(serviceActRouteHeaderAllowed(null), false);
    assert.equal(serviceActRouteHeaderAllowed(""), false);
    assert.equal(serviceActRouteHeaderAllowed("GET"), false);
    assert.equal(serviceActRouteHeaderAllowed("GET " + "/api/tenders/" + "x".repeat(400)), false);
  });

  it("recognises a presented grant token by its prefix only (verification happens in lib/auth.ts)", () => {
    assert.equal(presentsServiceGrant(`Bearer ${TOKEN}`), true);
    assert.equal(presentsServiceGrant("Bearer some-cron-secret-value"), false);
    assert.equal(presentsServiceGrant(null), false);
  });
});

function request(method: string, path: string, headers: Record<string, string>): NextRequest {
  return new NextRequest(new URL(path, "https://hope-tender.example"), { method, headers });
}

describe("middleware: a request presenting a service grant", () => {
  it("refuses a grant on a route it may never reach, before any route runs", async () => {
    for (const [method, path] of [["POST", "/api/settings/service-grants"], ["DELETE", `/api/tenders/${TENDER}`],
                                  ["GET", "/api/admin/db-stats"], ["GET", "/dashboard"]] as const) {
      const response = await middleware(request(method, path, { authorization: `Bearer ${TOKEN}` }));
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.match(await response.text(), /service grant cannot reach this route/);
    }
  });

  it("lets an allowed route through without an Origin, marks the route and drops browser cookies", async () => {
    const response = await middleware(request("POST", `/api/tenders/${TENDER}/engine`, {
      authorization: `Bearer ${TOKEN}`, cookie: "hope_session=stolen-browser-session",
      [SERVICE_ACT_ROUTE_HEADER]: "GET /api/tenders",                     // a client-supplied marker is replaced
    }));
    assert.notEqual(response.status, 403);
    assert.equal(response.headers.get("x-middleware-request-" + SERVICE_ACT_ROUTE_HEADER),
                 `POST /api/tenders/${TENDER}/engine`);
    const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
    assert.ok(!overridden.includes("cookie"), "the cookie header must not reach the route");
    assert.equal(response.headers.get("x-middleware-request-cookie"), null);
  });

  it("never lets a client set the route marker on a request without a grant", async () => {
    const response = await middleware(request("GET", "/api/tenders", {
      [SERVICE_ACT_ROUTE_HEADER]: "GET /api/tenders", origin: "https://hope-tender.example",
      cookie: "hope_session=the-owners-browser-session",
    }));
    assert.equal(response.headers.get("x-middleware-request-" + SERVICE_ACT_ROUTE_HEADER), null);
    const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
    assert.ok(!overridden.includes(SERVICE_ACT_ROUTE_HEADER));
    // The same header list keeps a browser's cookie when no grant is presented (so the check above is real).
    assert.ok(overridden.includes("cookie"));
    assert.equal(response.headers.get("x-middleware-request-cookie"), "hope_session=the-owners-browser-session");
  });

  it("still applies the CSRF origin check to a browser mutation without a grant", async () => {
    const previous = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      const response = await middleware(request("POST", `/api/tenders/${TENDER}/engine`, {
        origin: "https://attacker.example",
      }));
      assert.equal(response.status, 403);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = previous;
    }
  });

  it("leaves the read-only service route to its own authentication", async () => {
    const response = await middleware(request("GET", "/api/service/v1/tender-status", {
      authorization: `Bearer ${TOKEN}`,
    }));
    assert.notEqual(response.status, 403);
    assert.equal(response.headers.get("x-middleware-request-" + SERVICE_ACT_ROUTE_HEADER), null);
  });
});
