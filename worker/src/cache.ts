import type {
  CacheLike,
  CachedSvgRecord,
  Env,
  ExecutionContextLike,
  ThemeName,
  TopLangsLayout,
} from "./types.ts";

export const CACHE_TTL_SECONDS = 14400;
export const STALE_TTL_SECONDS = 86400;
export const FRESH_CACHE_CONTROL =
  "public, max-age=14400, s-maxage=14400, stale-while-revalidate=86400";
export const STALE_CACHE_CONTROL = "public, max-age=300";

const memoryCache = new Map<string, CachedSvgRecord>();

export function clearMemoryCache(): void {
  memoryCache.clear();
}

export function buildStatsCacheKey(
  username: string,
  showIcons: boolean,
  countPrivate: boolean,
  theme: ThemeName,
): string {
  const params = new URLSearchParams({
    username: username.toLowerCase(),
    show_icons: String(showIcons),
    count_private: String(countPrivate),
    theme,
  });
  return `https://cache.internal/v1/stats?${params.toString()}`;
}

export function buildTopLangsCacheKey(
  username: string,
  layout: TopLangsLayout,
  theme: ThemeName,
): string {
  const params = new URLSearchParams({
    username: username.toLowerCase(),
    layout,
    theme,
  });
  return `https://cache.internal/v1/top-langs?${params.toString()}`;
}

function getDefaultCache(): CacheLike | undefined {
  const g = globalThis as unknown as { caches?: { default?: CacheLike } };
  return g.caches?.default;
}

export interface CacheLookupResult {
  svg: string;
  fresh: boolean;
}

export async function readFromCache(
  cacheKey: string,
  env: Env,
  cacheApi: CacheLike | undefined = getDefaultCache(),
  nowMs = Date.now(),
): Promise<CacheLookupResult | null> {
  let staleCandidate: string | null = null;

  // 1. Isolate memory cache
  const mem = memoryCache.get(cacheKey);
  if (mem) {
    if (mem.expiresAt > nowMs) {
      return { svg: mem.svg, fresh: true };
    }
    staleCandidate = mem.svg;
  }

  // 2. Cloudflare Cache API (caches.default)
  if (cacheApi) {
    try {
      const hit = await cacheApi.match(
        new Request(cacheKey, { method: "GET" }),
      );
      if (hit) {
        const svg = await hit.text();
        const storedAtHeader = Number(hit.headers.get("X-Cached-At") ?? "0");
        const isFresh =
          Number.isFinite(storedAtHeader) &&
          storedAtHeader > 0 &&
          nowMs - storedAtHeader < CACHE_TTL_SECONDS * 1000;
        if (isFresh) {
          memoryCache.set(cacheKey, {
            svg,
            storedAt: storedAtHeader,
            expiresAt: storedAtHeader + CACHE_TTL_SECONDS * 1000,
          });
          return { svg, fresh: true };
        }
        if (!staleCandidate) {
          staleCandidate = svg;
        }
      }
    } catch {
      // Cache API errors should never break card rendering
    }
  }

  // 3. Optional KV fallback (env.STATS_CACHE)
  if (env.STATS_CACHE) {
    try {
      const raw = await env.STATS_CACHE.get(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CachedSvgRecord>;
        if (typeof parsed.svg === "string" && parsed.svg.length > 0) {
          const isFresh =
            typeof parsed.expiresAt === "number" && parsed.expiresAt > nowMs;
          if (isFresh) {
            memoryCache.set(cacheKey, {
              svg: parsed.svg,
              storedAt: parsed.storedAt ?? nowMs,
              expiresAt: parsed.expiresAt ?? nowMs + CACHE_TTL_SECONDS * 1000,
            });
            return { svg: parsed.svg, fresh: true };
          }
          if (!staleCandidate) {
            staleCandidate = parsed.svg;
          }
        }
      }
    } catch {
      // KV errors should never break card rendering
    }
  }

  if (staleCandidate) {
    return { svg: staleCandidate, fresh: false };
  }

  return null;
}

export function writeToCache(
  cacheKey: string,
  svg: string,
  env: Env,
  ctx: ExecutionContextLike,
  cacheApi: CacheLike | undefined = getDefaultCache(),
  nowMs = Date.now(),
): void {
  const record: CachedSvgRecord = {
    svg,
    storedAt: nowMs,
    expiresAt: nowMs + CACHE_TTL_SECONDS * 1000,
  };

  memoryCache.set(cacheKey, record);

  if (cacheApi) {
    const cacheResp = new Response(svg, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": FRESH_CACHE_CONTROL,
        "X-Cached-At": String(nowMs),
      },
    });
    ctx.waitUntil(
      cacheApi
        .put(new Request(cacheKey, { method: "GET" }), cacheResp)
        .catch(() => {}),
    );
  }

  if (env.STATS_CACHE) {
    ctx.waitUntil(
      env.STATS_CACHE.put(cacheKey, JSON.stringify(record), {
        expirationTtl: CACHE_TTL_SECONDS + STALE_TTL_SECONDS,
      }).catch(() => {}),
    );
  }
}
