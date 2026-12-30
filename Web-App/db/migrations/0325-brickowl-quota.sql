-- Brick Owl's calls are counted against a daily limit of their own, like those of the other services. The table
-- names its services, so a call to a new one would be refused without this.
ALTER TABLE api_calls DROP CONSTRAINT api_calls_api_check;
ALTER TABLE api_calls ADD CONSTRAINT api_calls_api_check
  CHECK (api IN ('bricklink', 'rebrickable', 'brickset', 'brickowl'));

-- A kind of its own for the single look-ups of Brick Owl's numbers; the queue only takes kinds listed here.
INSERT INTO job_types (type) VALUES ('brickowl_ids') ON CONFLICT DO NOTHING;
