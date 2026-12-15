#!/usr/bin/env node
/**
 * Minimal quote proxy — dependency-free passthrough (Node >= 18).
 *
 * Why it exists: iss.moex.com serves a cert chain rooted at the Russian
 * Trusted Root CA (Ministry of Digital Development), which no browser and no
 * standard server trust store ships — so direct browser fetches fail TLS on
 * devices without that root installed. This proxy fetches upstream
 * server-side and returns the raw body, so client parsers stay untouched.
 *
 * Routes (query strings forwarded verbatim, response bodies passed through):
 *   GET /moex/...  -> https://iss.moex.com/iss/...   (TLS validation SKIPPED —
 *                     explicit product decision; see README for the trade-off)
 *   GET /okx/...   -> https://www.okx.com/...        (normal TLS validation)
 *   GET /cbr/...   -> https://www.cbr.ru/...         (normal TLS validation)
 *   GET /health    -> liveness probe (no upstream call; used by Render)
 *
 * Responses are cached for 30s (mirrors the legacy live-serverless-frontend
 * proxy TTL). CORS is `*` for GET/OPTIONS.
 *
 * Env: PORT (default 8787), UPSTREAM_TIMEOUT_MS (default 10000),
 *      CACHE_TTL_MS (default 30000), MAX_CACHE_ENTRIES (default 200),
 *      MAX_BODY_BYTES (default 1000000).
 */
import { createServer } from "node:http";
import { request as httpsRequest } from "node:https";

const ROUTES = {
  moex: { host: "iss.moex.com", prefix: "/iss", insecure: true },
  okx: { host: "www.okx.com", prefix: "", insecure: false },
  cbr: { host: "www.cbr.ru", prefix: "", insecure: false },
};

const PORT = Number(process.env.PORT ?? 8787);
const TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS ?? 10_000);
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS ?? 30_000);
const MAX_CACHE_ENTRIES = Number(process.env.MAX_CACHE_ENTRIES ?? 200);
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES ?? 1_000_000);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Accept",
  "Access-Control-Max-Age": "86400",
};

/** @type {Map<string, { at: number, status: number, type: string, body: Buffer }>} */
const cache = new Map();

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, { ...CORS_HEADERS, "Content-Type": "application/json", "Content-Length": body.length });
  res.end(body);
}

function fetchUpstream(route, pathWithQuery) {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        host: route.host,
        path: `${route.prefix}${pathWithQuery}`,
        method: "GET",
        // MOEX's chain ends at the Russian Trusted Root CA — skipped here by
        // explicit decision. Only affects the /moex route; okx/cbr verify normally.
        rejectUnauthorized: !route.insecure,
        headers: { Accept: "application/json", "User-Agent": "capital-app-quote-proxy/1.0" },
        timeout: TIMEOUT_MS,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on("data", (c) => {
          chunks.push(c);
          total += c.length;
          // Cap buffered bodies: a slow-drip or oversized upstream must not pin
          // memory (the idle timeout alone would never fire).
          if (total > MAX_BODY_BYTES) res.destroy(new Error("upstream response too large"));
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 502,
            type: res.headers["content-type"] ?? "application/octet-stream",
            body: Buffer.concat(chunks),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("upstream timeout")));
    req.on("error", reject);
    req.end();
  });
}

function cacheSet(key, entry) {
  // Delete first: Map.set keeps an existing key's original insertion position,
  // so without this a hot key re-fetched after TTL stays "oldest" forever and
  // is the first evicted — FIFO thrash on exactly the keys under load.
  cache.delete(key);
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Evict oldest-inserted (Map preserves insertion order).
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, entry);
}

/** @type {Map<string, Promise<{ status: number, type: string, body: Buffer }>>} */
const inFlight = new Map();

/** One upstream fetch per cache key — concurrent identical cold misses share it. */
function fetchOnce(key, route, pathWithQuery) {
  let pending = inFlight.get(key);
  if (!pending) {
    pending = fetchUpstream(route, pathWithQuery).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

const server = createServer(async (req, res) => {
  let url;
  try {
    // Fixed base — only pathname/search are consumed, and a malformed Host
    // header must not throw here: the handler is async, so an unhandled
    // rejection would terminate the process (one crafted request = DoS).
    url = new URL(req.url ?? "/", "http://localhost");
  } catch {
    sendJson(res, 400, { error: "bad request" });
    return;
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "method not allowed" });
    return;
  }

  // Self-contained liveness probe — no upstream call, so a health check never
  // fails because of an upstream blip (which would trip host restarts).
  if (url.pathname === "/health" || url.pathname === "/health/") {
    sendJson(res, 200, { ok: true, uptime_s: Math.round(process.uptime()) });
    return;
  }

  const source = url.pathname.split("/")[1] ?? "";
  const route = ROUTES[source];
  if (!route) {
    sendJson(res, 404, { error: `unknown source "${source}"`, allowed: Object.keys(ROUTES) });
    return;
  }

  const pathWithQuery = url.pathname.slice(source.length + 1) + (url.search ?? "");
  const key = `${source}:${pathWithQuery}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    res.writeHead(hit.status, {
      ...CORS_HEADERS,
      "Content-Type": hit.type,
      "Content-Length": hit.body.length,
      "X-Cache": "HIT",
    });
    res.end(hit.body);
    return;
  }

  try {
    const out = await fetchOnce(key, route, pathWithQuery);
    cacheSet(key, { at: Date.now(), ...out });
    res.writeHead(out.status, {
      ...CORS_HEADERS,
      "Content-Type": out.type,
      "Content-Length": out.body.length,
      "X-Cache": "MISS",
    });
    res.end(out.body);
  } catch (err) {
    sendJson(res, 502, { error: `upstream fetch failed: ${err instanceof Error ? err.message : String(err)}` });
  }
});

server.listen(PORT, () => {
  console.log(`quote-proxy listening on :${PORT} (routes: ${Object.keys(ROUTES).join(", ")})`);
});