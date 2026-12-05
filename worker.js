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
 */

import axios from "axios";

import apiGist from "./api/gist.js";
import apiIndex from "./api/index.js";
import apiPin from "./api/pin.js";
import apiTopLangs from "./api/top-langs.js";
import apiWakatime from "./api/wakatime.js";

// Axios would otherwise select the Node `http` adapter under `nodejs_compat`.
// The `fetch` adapter is the supported transport inside Workers.
axios.defaults.adapter = "fetch";

const UPSTREAM_REDIRECT_URL =
  "https://github.com/anuraghazra/github-readme-stats";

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

  return new Response(body, { status: statusCode, headers });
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
    syncEnv(env);

    const url = new URL(request.url);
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

    try {
      return await runHandler(request, handler);
    } catch (err) {
      console.error(err);
      return new Response("Internal Server Error", { status: 500 });
    }
  },
};
