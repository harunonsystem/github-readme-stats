import type {
  CacheLike,
  CachedSvgRecord,
  Env,
  ExecutionContextLike,
  ThemeName,
  TopLangsLayout,
} from "./types.ts";

export const FRESH_TTL_SEC = 14400;
export const STALE_TTL_SEC = 86400;
export const MAX_CACHE_AGE_SEC = 100800;
export const FRESH_CACHE_CONTROL =
  "public, max-age=14400, s-maxage=14400, stale-while-revalidate=86400";
export const CACHE_API_CONTROL = "public, max-age=100800";
export const STALE_CACHE_CONTROL = "public, max-age=300";

function classifyCacheAge(
  cachedAtMs: number,
  nowMs: number,
): "fresh" | "stale" | "expired" {
  if (!Number.isFinite(cachedAtMs) || cachedAtMs <= 0) {
    return "expired";
  }
  const ageMs = nowMs - cachedAtMs;
  if (ageMs <= FRESH_TTL_SEC * 1000) {
    return "fresh";
  }
  if (ageMs <= MAX_CACHE_AGE_SEC * 1000) {
    return "stale";
  }
  return "expired";
}

const memoryCache = new Map<string, CachedSvgRecord>();

export function clearMemoryCache(): void {
  memoryCache.clear();
}

const CACHE_KEY_VERSION = "v2";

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
  return `https://cache.internal/${CACHE_KEY_VERSION}/stats?${params.toString()}`;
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
  return `https://cache.internal/${CACHE_KEY_VERSION}/top-langs?${params.toString()}`;
}

function getDefaultCache(): CacheLike | undefined {
  const g = globalThis as unknown as { caches?: { default?: CacheLike } };
  return g.caches?.default;
}

export interface CacheLookupResult {
  svg: string;
  fresh: boolean;
  cachedAt: number;
}

export function readMemoryCache(
  cacheKey: string,
  nowMs = Date.now(),
): CacheLookupResult | null {
  const mem = memoryCache.get(cacheKey);
  if (!mem) return null;
  const cachedAt = mem.cachedAt ?? mem.storedAt;
  const status = classifyCacheAge(cachedAt, nowMs);
  if (status === "expired") {
    memoryCache.delete(cacheKey);
    return null;
  }
  return {
    svg: mem.svg,
    fresh: status === "fresh",
    cachedAt,
  };
}

function writeMemoryCache(cacheKey: string, record: CachedSvgRecord): boolean {
  const existing = memoryCache.get(cacheKey);
  const incomingAt = record.cachedAt ?? record.storedAt;
  if (existing) {
    const existingAt = existing.cachedAt ?? existing.storedAt;
    if (existingAt >= incomingAt) {
      return false;
    }
  }
  memoryCache.set(cacheKey, record);
  return true;
}

function pickNewerStale(
  current: { svg: string; cachedAt: number } | null,
  candidate: { svg: string; cachedAt: number },
): { svg: string; cachedAt: number } {
  if (!current || candidate.cachedAt > current.cachedAt) {
    return candidate;
  }
  return current;
}

export async function readFromCache(
  cacheKey: string,
  env: Env,
  cacheApi: CacheLike | undefined = getDefaultCache(),
  nowMsOrFn: number | (() => number) = Date.now,
): Promise<CacheLookupResult | null> {
  const getNow = typeof nowMsOrFn === "function" ? nowMsOrFn : () => nowMsOrFn;
  let staleCandidate: { svg: string; cachedAt: number } | null = null;

  // 1. Isolate memory cache
  const mem = memoryCache.get(cacheKey);
  if (mem) {
    const cachedAt = mem.cachedAt ?? mem.storedAt;
    const status = classifyCacheAge(cachedAt, getNow());
    if (status === "fresh") {
      return { svg: mem.svg, fresh: true, cachedAt };
    }
    if (status === "stale") {
      staleCandidate = pickNewerStale(staleCandidate, {
        svg: mem.svg,
        cachedAt,
      });
    } else {
      memoryCache.delete(cacheKey);
    }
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
        const status = classifyCacheAge(storedAtHeader, getNow());
        if (status === "fresh") {
          writeMemoryCache(cacheKey, {
            svg,
            storedAt: storedAtHeader,
            cachedAt: storedAtHeader,
            expiresAt: storedAtHeader + FRESH_TTL_SEC * 1000,
          });
          return { svg, fresh: true, cachedAt: storedAtHeader };
        }
        if (status === "stale") {
          staleCandidate = pickNewerStale(staleCandidate, {
            svg,
            cachedAt: storedAtHeader,
          });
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
          const cachedAt =
            typeof parsed.cachedAt === "number"
              ? parsed.cachedAt
              : typeof parsed.storedAt === "number"
                ? parsed.storedAt
                : 0;
          const status = classifyCacheAge(cachedAt, getNow());
          if (status === "fresh") {
            writeMemoryCache(cacheKey, {
              svg: parsed.svg,
              storedAt: cachedAt,
              cachedAt,
              expiresAt: cachedAt + FRESH_TTL_SEC * 1000,
            });
            return { svg: parsed.svg, fresh: true, cachedAt };
          }
          if (status === "stale") {
            staleCandidate = pickNewerStale(staleCandidate, {
              svg: parsed.svg,
              cachedAt,
            });
          }
        }
      }
    } catch {
      // KV errors should never break card rendering
    }
  }

  if (staleCandidate) {
    return {
      svg: staleCandidate.svg,
      fresh: false,
      cachedAt: staleCandidate.cachedAt,
    };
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
    cachedAt: nowMs,
    expiresAt: nowMs + FRESH_TTL_SEC * 1000,
  };

  writeMemoryCache(cacheKey, record);

  if (cacheApi) {
    const cacheResp = new Response(svg, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": CACHE_API_CONTROL,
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
        expirationTtl: MAX_CACHE_AGE_SEC,
      }).catch(() => {}),
    );
  }
}
