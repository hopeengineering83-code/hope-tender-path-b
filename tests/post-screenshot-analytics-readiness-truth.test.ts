import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

const layout = readFileSync("app/dashboard/analytics/layout.tsx", "utf8");
const page = readFileSync("app/dashboard/analytics/page.tsx", "utf8");

describe("screenshot-driven analytics readiness truth", () => {
  it("states that legacy readiness percentages are not final-package authority", () => {
    assert.match(layout, /Workflow status interpretation/);
    assert.match(layout, /recorded workflow activity and status, not final submission readiness/);
    assert.match(layout, /A workflow status or historical quality score does not mean the final submission package is ready/);
    assert.match(layout, /canonical final-package status, blockers, and export-readiness checks/);
  });

  it("provides a direct path to the canonical tender workspaces", () => {
    assert.match(layout, /href="\/dashboard\/tenders"/);
    assert.match(layout, /Open tender workspaces/);
    assert.match(layout, /aria-label="Analytics score interpretation"/);
  });

  it("does not silently treat the stored readinessScore column as canonical final readiness", () => {
    assert.doesNotMatch(page, /readinessScore|Avg Readiness Score|Top Tenders by Readiness/);
    assert.match(page, /orderBy: \[\{ updatedAt: "desc" \}, \{ id: "asc" \}\]/);
    assert.match(page, /Recently Updated Tenders/);
    assert.match(page, /Workflow Status — All Tenders/);
    assert.match(page, /AI analysis noted; not current readiness/);
    assert.match(layout, /does not mean the final submission package is ready, approved, or exportable/);
  });
});
