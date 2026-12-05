// @ts-check

/**
 * Cloudflare Workers entrypoint for github-readme-stats.
 *
 * The existing `api/*.js` handlers are written against Vercel's Node-style
 * `req`/`res` interface. This entrypoint adapts Workers `fetch` requests into
 * that interface so the handlers run unmodified.
 *
 * Environment variables / secrets bindings (PAT_1, WHITELIST, ...) are
 * auto-populated into `process.env` by the Workers runtime when the
 * compatibility date is on or after 2025-04-01
 * (`nodejs_compat_populate_process_env`, enabled by default). We additionally
 * sync string bindings into `process.env` per request as a defensive measure;
 * bindings are constant for the lifetime of an isolate so this never leaks
 * per-request state.
 *
 * Security-critical configuration (GIST_WHITELIST, WAKATIME_ALLOWED_DOMAINS)
 * is read from the Workers `env` binding object per request — never cached
 * from `process.env` — so unset/empty values always fail closed.
 */

import axios from "axios";

import apiGist from "./api/gist.js";
import apiIndex from "./api/index.js";
import apiPin from "./api/pin.js";
import apiTopLangs from "./api/top-langs.js";
import apiWakatime from "./api/wakatime.js";
import {
  parseWakatimeAllowedDomains,
  validateWakatimeApiDomain,
} from "./src/common/net.js";

// Axios would otherwise select the Node `http` adapter under `nodejs_compat`.
// The `fetch` adapter is the supported transport inside Workers.
axios.defaults.adapter = "fetch";

const UPSTREAM_REDIRECT_URL =
  "https://github.com/anuraghazra/github-readme-stats";

const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/**
 * Query keys that gate access or input validation. Duplicates are rejected
 * because merged/collapsed values could bypass exact-match allowlists.
 */
const GUARDED_QUERY_KEYS = new Set([
  "username",
  "id",
  "api_domain",
  "border_radius",
]);

/**
 * Route table. Keys are normalized paths (no trailing slash).
 *
 * @type {Record<string, (req: any, res: any) => Promise<any>>}
 */
const ROUTES = {
  "/api": apiIndex,
  "/api/top-langs": apiTopLangs,
  "/api/pin": apiPin,
  "/api/gist": apiGist,
  "/api/wakatime": apiWakatime,
};

/**
 * Copy string bindings from the Workers `env` object into `process.env` so
 * handlers that read `process.env` (WHITELIST, CACHE_SECONDS, PAT_n, ...)
 * behave the same as on Vercel/Node.
 *
 * @param {Record<string, unknown>} env Workers environment bindings.
 */
const syncEnv = (env) => {
  if (!env) {
    return;
  }
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") {
      process.env[key] = value;
    }
  }
};

/**
 * Read a config value preferring the Workers `env` binding. When `env` is
 * provided (always inside workerd) it is authoritative — a missing key means
 * unset, so tests and deployments cannot leak stale `process.env` values.
 *
 * @param {Record<string, unknown>|undefined} env Workers environment bindings.
 * @param {string} key Config key.
 * @returns {string|undefined} The config value, if set.
 */
const readConfig = (env, key) => {
  if (env) {
    return typeof env[key] === "string"
      ? /** @type {string} */ (env[key])
      : undefined;
  }
  return process.env[key];
};

/**
 * Parse a comma-separated list env var into trimmed non-empty entries.
 *
 * @param {string|undefined} raw Raw env value.
 * @returns {string[]} Parsed entries.
 */
const parseCsvEnv = (raw) => {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
};

/**
 * SEC-001: fail closed on /api/gist. Returns a 403 Response when access is
 * denied, or null when the request may proceed.
 *
 * @param {Record<string, unknown>|undefined} env Workers environment bindings.
 * @param {string|undefined} id Requested gist id.
 * @returns {Response|null} 403 response when denied, null when allowed.
 */
const guardGistAccess = (env, id) => {
  const whitelist = parseCsvEnv(readConfig(env, "GIST_WHITELIST"));
  if (whitelist.length === 0) {
    return new Response(
      "Forbidden: /api/gist is disabled because GIST_WHITELIST is not configured",
      { status: 403 },
    );
  }
  if (!id || !whitelist.includes(id)) {
    return new Response("Forbidden: gist id is not whitelisted", {
      status: 403,
    });
  }
  return null;
};

/**
 * SEC-002: validate the requested WakaTime api_domain before invoking the
 * handler. Returns an error Response when rejected, or null when allowed.
 *
 * @param {Record<string, unknown>|undefined} env Workers environment bindings.
 * @param {string|undefined} apiDomain Requested api_domain.
 * @returns {Response|null} 400/403 response when rejected, null when allowed.
 */
const guardWakatimeDomain = (env, apiDomain) => {
  const allowed = parseWakatimeAllowedDomains(
    readConfig(env, "WAKATIME_ALLOWED_DOMAINS"),
  );
  // An omitted/blank api_domain defaults to "wakatime.com" downstream;
  // validate that default against the allowlist too so a restrictive
  // WAKATIME_ALLOWED_DOMAINS cannot be bypassed by omitting the parameter.
  const effective = apiDomain && apiDomain.trim() ? apiDomain : "wakatime.com";
  const result = validateWakatimeApiDomain(effective, allowed);
  if (result.ok) {
    return null;
  }
  if (result.reason === "not_allowed") {
    return new Response("Forbidden: api_domain is not allowlisted", {
      status: 403,
    });
  }
  return new Response("Bad Request: invalid api_domain", { status: 400 });
};

/**
 * Detect duplicate occurrences of guarded query keys in the raw query string.
 *
 * @param {URL} url The request URL.
 * @returns {string|null} The duplicated key, or null when there are none.
 */
const findDuplicateGuardedKey = (url) => {
  const seen = new Set();
  for (const [key] of url.searchParams.entries()) {
    if (!GUARDED_QUERY_KEYS.has(key)) {
      continue;
    }
    if (seen.has(key)) {
      return key;
    }
    seen.add(key);
  }
  return null;
};

/**
 * Minimal Vercel/Express-compatible req/res adapter around a Workers request.
 *
 * @param {Request} request The incoming Workers request.
 * @param {(req: any, res: any) => Promise<any>} handler The api/*.js handler.
 * @returns {Promise<Response>} The Workers response.
 */
const runHandler = async (request, handler) => {
  const url = new URL(request.url);
  const query = Object.fromEntries(url.searchParams.entries());

  const headers = new Headers();
  let statusCode = 200;
  /** @type {any} */
  let body = null;

  const res = {
    setHeader: (key, value) => {
      headers.set(key, String(value));
    },
    getHeader: (key) => headers.get(key),
    removeHeader: (key) => {
      headers.delete(key);
    },
    status: (code) => {
      statusCode = code;
      return res;
    },
    send: (data) => {
      body = data;
      return res;
    },
    json: (data) => {
      if (!headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      body = JSON.stringify(data);
      return res;
    },
    end: (data) => {
      if (data !== undefined) {
        body = data;
      }
      return res;
    },
  };

  const req = {
    query,
    method: request.method,
    url: url.pathname + url.search,
    headers: Object.fromEntries(request.headers.entries()),
  };

  await handler(req, res);

  // SEC-003: harden every SVG response against embedded markup execution.
  const contentType = headers.get("Content-Type") || "";
  if (contentType.includes("image/svg+xml")) {
    headers.set("Content-Security-Policy", SVG_CSP);
    headers.set("X-Content-Type-Options", "nosniff");
  }

  return new Response(body, { status: statusCode, headers });
};

/**
 * Route a request to its response. Split from `fetch` so HEAD body
 * stripping can be applied centrally to every response — redirects, early
 * error responses (400/403/404/405) and handler output alike.
 *
 * @param {Request} request Incoming request.
 * @param {Record<string, unknown>} env Environment bindings.
 * @returns {Promise<Response>} Response.
 */
const routeRequest = async (request, env) => {
  syncEnv(env);

  // RVW-001: only read methods are ever valid for this service.
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const url = new URL(request.url);

  // RVW-001: duplicated guarded keys could smuggle merged values past
  // exact-match allowlists; reject them before any handler runs.
  const duplicateKey = findDuplicateGuardedKey(url);
  if (duplicateKey) {
    return new Response(
      `Bad Request: duplicate query parameter '${duplicateKey}'`,
      { status: 400 },
    );
  }

  // Normalize trailing slashes: "/api/top-langs/" -> "/api/top-langs".
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path === "/") {
    // Preserve vercel.json redirect behavior.
    return Response.redirect(UPSTREAM_REDIRECT_URL, 308);
  }

  const handler = ROUTES[path];
  if (!handler) {
    return new Response("Not found", { status: 404 });
  }

  // SEC-001: /api/gist fails closed unless GIST_WHITELIST allowlists the id.
  if (path === "/api/gist") {
    const denied = guardGistAccess(
      env,
      url.searchParams.get("id") ?? undefined,
    );
    if (denied) {
      return denied;
    }
  }

  // SEC-002: /api/wakatime api_domain is restricted before any outbound call.
  if (path === "/api/wakatime") {
    const denied = guardWakatimeDomain(
      env,
      url.searchParams.get("api_domain") ?? undefined,
    );
    if (denied) {
      return denied;
    }
  }

  try {
    return await runHandler(request, handler);
  } catch (err) {
    console.error(err);
    return new Response("Internal Server Error", { status: 500 });
  }
};

export default {
  /**
   * Workers fetch handler.
   *
   * @param {Request} request Incoming request.
   * @param {Record<string, unknown>} env Environment bindings.
   * @returns {Promise<Response>} Response.
   */
  async fetch(request, env) {
    const response = await routeRequest(request, env);
    if (request.method === "HEAD") {
      // RFC 9110: a HEAD response never carries a body, regardless of which
      // code path produced it. Status and headers are preserved exactly.
      return new Response(null, {
        status: response.status,
        headers: response.headers,
      });
    }
    return response;
  },
};
