/** The application log's read port (src/infra owns app_logs), for the administration's log window. */

/** Log lines: id, level, message, logged_at. */
export const logLines = () => `(SELECT id, level, message, logged_at FROM app_logs)`;
