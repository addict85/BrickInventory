-- BrickInstructions image pages become a PDF in a job of their own (src/instructions/jobs.ts) instead of
-- work hanging off the instruction fetch; jobs.type only accepts registered kinds.
INSERT INTO job_types (type) VALUES ('instruction_pdf') ON CONFLICT DO NOTHING;
