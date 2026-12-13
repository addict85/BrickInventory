/** The job queue's published read port, for the administration above. */

/** Jobs (src/jobQueue): type, status, due_at, progress. */
export const jobRows = () => `(SELECT type, status, due_at, progress FROM jobs)`;
