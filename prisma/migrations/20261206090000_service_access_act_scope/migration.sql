-- Full-access service grants (owner decision, 6 Dec 2026): HOPE ONE AGENT, and ChatGPT through it,
-- may act as the grant's owner on the tender workflow routes in lib/service-act-routes.ts.
-- Constraint-only change: the scope CHECK also allows "tenders:act". No table, column, index or
-- row changes; every existing grant ("tenders:status:read") satisfies both the old and new CHECK.
-- Rollback: earlier code never issues or accepts "tenders:act"; to restore the old CHECK, revoke
-- and delete any "tenders:act" grants first.
ALTER TABLE "ServiceAccessGrant" DROP CONSTRAINT "ServiceAccessGrant_scope_known";
ALTER TABLE "ServiceAccessGrant" ADD CONSTRAINT "ServiceAccessGrant_scope_known"
    CHECK ("scope" IN ('tenders:status:read', 'tenders:act'));
