/** The job queue's published read port, for the administration above. */

/** Jobs (src/jobQueue): type, status, due_at, progress. */
export const jobRows = () => `(SELECT type, status, due_at, progress FROM jobs)`;

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users; parts, minifigs and sets for the system web role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** jobs (src/jobQueue). */
export const jobsTable = () => 'jobs';
