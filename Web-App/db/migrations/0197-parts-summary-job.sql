-- The parts summary is rebuilt by a job per account (src/parts/jobs.ts), no longer beside the request.
INSERT INTO job_types (type) VALUES ('parts_summary') ON CONFLICT DO NOTHING;

-- A rebuild writes only the groups that changed. The planner statistics then follow from autovacuum,
-- tuned for this table alone, instead of an ANALYZE after every rebuild that scanned all accounts.
ALTER TABLE parts_summary SET (
  autovacuum_analyze_scale_factor = 0.02,
  autovacuum_analyze_threshold = 1000,
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_vacuum_threshold = 1000
);
