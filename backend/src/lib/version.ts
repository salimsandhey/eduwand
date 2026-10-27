// Which build this process is running. Set GIT_SHA (or COMMIT_SHA) at deploy time so two
// servers behind a load balancer can be compared in one request: GET /api/v1/version.
export const APP_COMMIT = process.env.GIT_SHA || process.env.COMMIT_SHA || process.env.SOURCE_VERSION || "unknown";
export const STARTED_AT = new Date().toISOString();
