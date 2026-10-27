import { FastifyInstance } from "fastify";
import { APP_COMMIT, STARTED_AT } from "../lib/version";

export async function healthRoutes(app: FastifyInstance) {
  app.get("/health", async () => {
    return { data: { status: "ok" }, meta: {} };
  });

  // Which build is this server running? Compare the answers from each server behind the load balancer.
  app.get("/version", async () => {
    return { data: { commit: APP_COMMIT, startedAt: STARTED_AT, environment: process.env.NODE_ENV ?? "development" }, meta: {} };
  });
}
