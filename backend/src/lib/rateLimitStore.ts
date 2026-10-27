import Redis from "ioredis";

// With more than one server behind a load balancer, an in-memory rate limiter lets each server count on its
// own, so every limit is effectively multiplied by the server count. When REDIS_URL is set the counters
// live in Redis and are shared. Without it (local dev, a single server) the default in-memory store is used.
export function createRateLimitRedis(): Redis | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  const client = new Redis(url, {
    // Fail fast: a slow Redis must never hold up API requests (the limiter fails open on errors).
    connectTimeout: 500,
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  });
  client.on("error", (err) => console.error("[rate-limit] redis error", err.message));
  client.connect().catch((err) => console.error("[rate-limit] redis connect failed", err.message));
  return client;
}
