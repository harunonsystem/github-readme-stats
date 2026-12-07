import {
  buildStatsCacheKey,
  buildTopLangsCacheKey,
  FRESH_CACHE_CONTROL,
  readFromCache,
  STALE_CACHE_CONTROL,
  writeToCache,
} from "./cache.ts";
import {
  fetchGitHubStats,
  fetchTopLangs,
  getRateLimitRemainingSeconds,
  GitHubRateLimitError,
  resolveGitHubToken,
} from "./github.ts";
import { renderErrorCard, renderStatsCard, renderTopLangsCard } from "./svg.ts";
import type {
  CacheLike,
  Env,
  ExecutionContextLike,
  ThemeName,
  TopLangsLayout,
} from "./types.ts";

const DEFAULT_TARGET_USERNAME = "harunonsystem";
const CONTROL_QUERY_KEYS = [
  "username",
  "show_icons",
  "count_private",
  "layout",
  "theme",
] as const;

const ALLOWED_THEMES: ReadonlySet<string> = new Set<ThemeName>(["merko"]);
const ALLOWED_LAYOUTS: ReadonlySet<string> = new Set<TopLangsLayout>([
  "compact",
]);

export interface HandlerDeps {
  fetchFn?: typeof fetch;
  cacheApi?: CacheLike;
}

function svgHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers({
    "Content-Type": "image/svg+xml; charset=utf-8",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "X-Content-Type-Options": "nosniff",
  });
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      headers.set(key, value);
    }
  }
  return headers;
}

function svgErrorResponse(
  status: number,
  title: string,
  message: string,
  extraHeaders?: Record<string, string>,
): Response {
  const body = renderErrorCard(title, message, "merko");
  return new Response(body, {
    status,
    headers: svgHeaders({
      "Cache-Control": "no-store",
      ...extraHeaders,
    }),
  });
}

function parseBoolParam(value: string | null, defaultValue: boolean): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  return defaultValue;
}

function parseThemeParam(value: string | null): ThemeName {
  if (value && ALLOWED_THEMES.has(value)) {
    return value as ThemeName;
  }
  return "merko";
}

function parseLayoutParam(value: string | null): TopLangsLayout {
  if (value && ALLOWED_LAYOUTS.has(value)) {
    return value as TopLangsLayout;
  }
  return "compact";
}

function resolveTargetUsername(env: Env): string {
  const configured = env.TARGET_USERNAME?.trim();
  return configured || DEFAULT_TARGET_USERNAME;
}

function stripBodyIfHead(method: string, response: Response): Response {
  if (method !== "HEAD") return response;
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function routeRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContextLike,
  deps: HandlerDeps,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: {
        Allow: "GET, HEAD",
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const targetUsername = resolveTargetUsername(env);

  if (path === "/healthz") {
    return new Response(JSON.stringify({ status: "ok" }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (path === "/") {
    return new Response(null, {
      status: 308,
      headers: {
        Location: `https://github.com/${encodeURIComponent(targetUsername)}`,
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const isStatsRoute = path === "/api" || path === "/api/";
  const isTopLangsRoute =
    path === "/api/top-langs" || path === "/api/top-langs/";

  if (!isStatsRoute && !isTopLangsRoute) {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // Reject duplicate control query parameters
  for (const key of CONTROL_QUERY_KEYS) {
    if (url.searchParams.getAll(key).length > 1) {
      return svgErrorResponse(
        400,
        "Bad Request",
        "Duplicate control query parameter is not allowed.",
      );
    }
  }

  // Enforce owner-only username allowlist
  const usernameParam = url.searchParams.get("username");
  if (
    usernameParam !== null &&
    usernameParam.toLowerCase() !== targetUsername.toLowerCase()
  ) {
    return svgErrorResponse(
      403,
      "Forbidden",
      "Requested username is not permitted on this instance.",
    );
  }

  // Require GitHub token before cache/API access
  const token = resolveGitHubToken(env);
  if (!token) {
    return svgErrorResponse(
      500,
      "Configuration Error",
      "GitHub API token is not configured.",
    );
  }

  const theme = parseThemeParam(url.searchParams.get("theme"));
  const fetchFn = deps.fetchFn ?? fetch;

  let cacheKey: string;
  let renderFreshSvg: () => Promise<string>;

  if (isStatsRoute) {
    const showIcons = parseBoolParam(url.searchParams.get("show_icons"), true);
    const countPrivate = parseBoolParam(
      url.searchParams.get("count_private"),
      true,
    );
    cacheKey = buildStatsCacheKey(
      targetUsername,
      showIcons,
      countPrivate,
      theme,
    );
    renderFreshSvg = async () => {
      const stats = await fetchGitHubStats(
        targetUsername,
        countPrivate,
        token,
        fetchFn,
      );
      return renderStatsCard(stats, { showIcons, theme });
    };
  } else {
    const layout = parseLayoutParam(url.searchParams.get("layout"));
    cacheKey = buildTopLangsCacheKey(targetUsername, layout, theme);
    renderFreshSvg = async () => {
      const langs = await fetchTopLangs(targetUsername, token, fetchFn);
      return renderTopLangsCard(langs, { layout, theme });
    };
  }

  const cached = await readFromCache(cacheKey, env, deps.cacheApi);
  if (cached?.fresh) {
    return new Response(cached.svg, {
      status: 200,
      headers: svgHeaders({
        "Cache-Control": FRESH_CACHE_CONTROL,
        "X-Cache": "HIT",
      }),
    });
  }

  try {
    const svg = await renderFreshSvg();
    writeToCache(cacheKey, svg, env, ctx, deps.cacheApi);
    return new Response(svg, {
      status: 200,
      headers: svgHeaders({
        "Cache-Control": FRESH_CACHE_CONTROL,
        "X-Cache": "MISS",
      }),
    });
  } catch (err) {
    if (cached) {
      return new Response(cached.svg, {
        status: 200,
        headers: svgHeaders({
          "Cache-Control": STALE_CACHE_CONTROL,
          "X-Cache": "STALE",
        }),
      });
    }

    const retryAfter =
      err instanceof GitHubRateLimitError
        ? err.retryAfterSeconds
        : getRateLimitRemainingSeconds();
    const extra: Record<string, string> = { "X-Cache": "MISS" };
    if (retryAfter > 0) {
      extra["Retry-After"] = String(retryAfter);
    }

    return svgErrorResponse(
      503,
      "Service Temporarily Unavailable",
      "GitHub stats are temporarily unavailable. Please try again later.",
      extra,
    );
  }
}

export async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContextLike,
  deps: HandlerDeps = {},
): Promise<Response> {
  const response = await routeRequest(request, env, ctx, deps);
  return stripBodyIfHead(request.method, response);
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContextLike,
  ): Promise<Response> {
    return handleRequest(request, env, ctx);
  },
};
