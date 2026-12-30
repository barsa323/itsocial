-- An app has at most one version that is not finished (draft, scanning, scan_failed,
-- in_review). Checked by the API too; this index also stops two requests at the same moment.
CREATE UNIQUE INDEX "app_versions_one_unfinished_per_app" ON "app_versions"("app_id")
  WHERE "scan_status" IN ('draft', 'scanning', 'scan_failed', 'in_review');
