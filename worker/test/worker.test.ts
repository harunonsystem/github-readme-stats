import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  clearMemoryCache,
  FRESH_TTL_SEC,
  MAX_CACHE_AGE_SEC,
  readFromCache,
  writeToCache,
} from "../src/cache.ts";
import { resetRateLimitCooldown } from "../src/github.ts";
import { clearInFlight, handleRequest } from "../src/index.ts";
import {
  renderStatsCard,
  renderTopLangsCard,
  truncateText,
} from "../src/svg.ts";
import type {
  CacheLike,
  Env,
  ExecutionContextLike,
  KvNamespaceLike,
} from "../src/types.ts";

function createCtx(): {
  ctx: ExecutionContextLike;
  waitUntilPromises: Promise<unknown>[];
} {
  const waitUntilPromises: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
    },
    waitUntilPromises,
  };
}

function createMemoryCacheApi(): CacheLike & { store: Map<string, Response> } {
  const store = new Map<string, Response>();
  return {
    store,
    async match(req: RequestInfo | URL): Promise<Response | undefined> {
      const key =
        typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
      const found = store.get(key);
      return found ? found.clone() : undefined;
    },
    async put(req: RequestInfo | URL, res: Response): Promise<void> {
      const key =
        typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
      store.set(key, res.clone());
    },
  };
}

function createMemoryKv(): KvNamespaceLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string): Promise<string | null> {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string): Promise<void> {
      store.set(key, value);
    },
  };
}

function makeStatsGraphQLResponse(overrides?: {
  name?: string | null;
  login?: string;
  publicCommits?: number;
  restrictedCommits?: number | null;
  commitRepos?: Array<{ isPrivate: boolean; totalCount: number }>;
  stars?: number[];
  prs?: number;
  openIssues?: number;
  closedIssues?: number;
  contributedTo?: number;
}) {
  const stars = overrides?.stars ?? [10, 5];
  const publicCommits = overrides?.publicCommits ?? 120;
  const commitRepos = overrides?.commitRepos ?? [
    { isPrivate: false, totalCount: publicCommits },
  ];
  return {
    data: {
      user: {
        name: overrides?.name === undefined ? "Harunon" : overrides.name,
        login: overrides?.login ?? "harunonsystem",
        contributionsCollection: {
          totalCommitContributions: publicCommits,
          restrictedContributionsCount:
            overrides?.restrictedCommits === undefined
              ? 30
              : overrides.restrictedCommits,
          commitContributionsByRepository: commitRepos.map((r) => ({
            repository: { isPrivate: r.isPrivate },
            contributions: { totalCount: r.totalCount },
          })),
        },
        repositoriesContributedTo: {
          totalCount: overrides?.contributedTo ?? 7,
        },
        pullRequests: {
          totalCount: overrides?.prs ?? 42,
        },
        openIssues: {
          totalCount: overrides?.openIssues ?? 3,
        },
        closedIssues: {
          totalCount: overrides?.closedIssues ?? 9,
        },
        repositories: {
          nodes: stars.map((count) => ({ stargazers: { totalCount: count } })),
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    },
  };
}

function makeTopLangsGraphQLResponse(
  repos: Array<Array<{ name: string; size: number; color: string | null }>>,
) {
  return {
    data: {
      user: {
        repositories: {
          nodes: repos.map((edges) => ({
            languages: {
              edges: edges.map((e) => ({
                size: e.size,
                node: { name: e.name, color: e.color },
              })),
            },
          })),
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    },
  };
}

function assertSvgSecurityHeaders(res: Response) {
  assert.equal(res.headers.get("Content-Type"), "image/svg+xml; charset=utf-8");
  assert.equal(
    res.headers.get("Content-Security-Policy"),
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  );
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
}

function assertBasicValidSvg(svg: string) {
  assert.ok(svg.startsWith("<svg "), "SVG should start with <svg");
  assert.ok(svg.endsWith("</svg>"), "SVG should end with </svg>");
  assert.ok(
    svg.includes('xmlns="http://www.w3.org/2000/svg"'),
    "SVG should declare xmlns",
  );
}

describe("github-readme-stats custom worker", () => {
  beforeEach(() => {
    clearMemoryCache();
    clearInFlight();
    resetRateLimitCooldown();
  });

  it("renders GitHub Stats Card SVG on /api and /api/ with merko theme, show_icons, and count_private", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const cacheApi = createMemoryCacheApi();

    const fetchFn: typeof fetch = async () =>
      new Response(JSON.stringify(makeStatsGraphQLResponse()), { status: 200 });

    const res = await handleRequest(
      new Request(
        "https://example.com/api?username=harunonsystem&show_icons=true&count_private=true&theme=merko",
      ),
      env,
      ctx,
      { fetchFn, cacheApi },
    );

    assert.equal(res.status, 200);
    assertSvgSecurityHeaders(res);
    assert.equal(res.headers.get("X-Cache"), "MISS");
    const svg = await res.text();
    assertBasicValidSvg(svg);
    assert.ok(svg.includes("#0a0f0b"));
    assert.ok(svg.includes("#abd200"));
    assert.ok(svg.includes("#68b587"));
    assert.ok(svg.includes("#b7d364"));
    assert.ok(svg.includes("#e4e2e2"));
    assert.ok(svg.includes("Total Stars Earned:"));
    assert.ok(svg.includes("15"));
    assert.ok(svg.includes("Total Commits:"));
    assert.ok(svg.includes(">120<"));
    assert.ok(svg.includes("Private Contribs:"));
    assert.ok(svg.includes(">30<"));
    assert.ok(svg.includes('height="220"'));
    assert.ok(svg.includes("Total PRs:"));
    assert.ok(svg.includes("42"));
    assert.ok(svg.includes("Total Issues:"));
    assert.ok(svg.includes("12"));
    assert.ok(svg.includes("Contributed to:"));
    assert.ok(svg.includes("7"));
    assert.ok(svg.includes("<path ")); // show_icons=true

    // Also test /api/ with show_icons=false and count_private=false
    const resNoIcons = await handleRequest(
      new Request(
        "https://example.com/api/?username=harunonsystem&show_icons=false&count_private=false",
      ),
      env,
      ctx,
      { fetchFn, cacheApi },
    );
    assert.equal(resNoIcons.status, 200);
    const svgNoIcons = await resNoIcons.text();
    assert.ok(!svgNoIcons.includes("<path "));
    assert.ok(!svgNoIcons.includes("Private Contribs:"));
    assert.ok(svgNoIcons.includes('height="195"'));
    assert.ok(svgNoIcons.includes(">120<"));
  });

  it("renders Top Languages Card SVG on /api/top-langs and /api/top-langs/ with color validation and fallback", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const cacheApi = createMemoryCacheApi();

    const fetchFn: typeof fetch = async () =>
      new Response(
        JSON.stringify(
          makeTopLangsGraphQLResponse([
            [
              { name: "TypeScript", size: 700, color: "#3178c6" },
              { name: "BadColorLang", size: 200, color: "javascript:alert(1)" },
            ],
            [
              { name: "TypeScript", size: 100, color: "#3178c6" },
              { name: "NullColorLang", size: 100, color: null },
            ],
          ]),
        ),
        { status: 200 },
      );

    const res = await handleRequest(
      new Request(
        "https://example.com/api/top-langs/?username=harunonsystem&layout=compact&theme=merko",
      ),
      env,
      ctx,
      { fetchFn, cacheApi },
    );

    assert.equal(res.status, 200);
    assertSvgSecurityHeaders(res);
    const svg = await res.text();
    assertBasicValidSvg(svg);
    assert.ok(svg.includes("Most Used Languages"));
    assert.ok(svg.includes("TypeScript"));
    assert.ok(svg.includes("#3178c6"));
    assert.ok(svg.includes("#858585"));
    assert.ok(!svg.includes("javascript:alert(1)"));

    // /api/top-langs (without trailing slash) hits the same normalized cache
    const res2 = await handleRequest(
      new Request("https://example.com/api/top-langs?username=harunonsystem"),
      env,
      ctx,
      { fetchFn, cacheApi },
    );
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get("X-Cache"), "HIT");
  });

  it("XML-escapes external strings and ignores unknown theme/layout without reflecting input", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();

    const fetchFn: typeof fetch = async () =>
      new Response(
        JSON.stringify(
          makeStatsGraphQLResponse({
            name: `<script>alert("xss")</script> & 'friends'`,
          }),
        ),
        { status: 200 },
      );

    const res = await handleRequest(
      new Request(
        "https://example.com/api?theme=%3Cscript%3Ebad%3C/script%3E&layout=evil",
      ),
      env,
      ctx,
      { fetchFn },
    );

    assert.equal(res.status, 200);
    const svg = await res.text();
    assertBasicValidSvg(svg);
    assert.ok(!svg.includes("<script>"));
    assert.ok(
      svg.includes(
        "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;friends&#39;",
      ),
    );
    assert.ok(!svg.includes("evil"));
  });

  it("enforces username allowlist (omitted and case-insensitive match allowed, others 403)", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const fetchFn: typeof fetch = async () =>
      new Response(JSON.stringify(makeStatsGraphQLResponse()), { status: 200 });

    const resCase = await handleRequest(
      new Request("https://example.com/api?username=HaRuNoNsYsTeM"),
      env,
      ctx,
      { fetchFn },
    );
    assert.equal(resCase.status, 200);

    const resOther = await handleRequest(
      new Request("https://example.com/api?username=someone-else"),
      env,
      ctx,
      { fetchFn },
    );
    assert.equal(resOther.status, 403);
    assertSvgSecurityHeaders(resOther);
    const errSvg = await resOther.text();
    assert.ok(!errSvg.includes("someone-else"));
  });

  it("rejects duplicate control query parameters with 400", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();

    const res = await handleRequest(
      new Request("https://example.com/api?theme=merko&theme=dark"),
      env,
      ctx,
    );
    assert.equal(res.status, 400);
    assertSvgSecurityHeaders(res);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  });

  it("handles 405, HEAD empty body across statuses, 404, 308 /, and 200 /healthz", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const fetchFn: typeof fetch = async () =>
      new Response(JSON.stringify(makeStatsGraphQLResponse()), { status: 200 });

    // POST -> 405
    const postRes = await handleRequest(
      new Request("https://example.com/api", { method: "POST" }),
      env,
      ctx,
      { fetchFn },
    );
    assert.equal(postRes.status, 405);
    assert.equal(postRes.headers.get("Allow"), "GET, HEAD");

    // /healthz -> 200 without GitHub call
    let called = false;
    const healthRes = await handleRequest(
      new Request("https://example.com/healthz"),
      env,
      ctx,
      {
        fetchFn: async () => {
          called = true;
          return new Response("");
        },
      },
    );
    assert.equal(healthRes.status, 200);
    assert.equal(called, false);

    // / -> 308
    const rootRes = await handleRequest(
      new Request("https://example.com/"),
      env,
      ctx,
    );
    assert.equal(rootRes.status, 308);
    assert.equal(
      rootRes.headers.get("Location"),
      "https://github.com/harunonsystem",
    );

    // Unknown routes -> 404
    for (const p of ["/api/gist", "/api/wakatime", "/api/pin", "/unknown"]) {
      const notFoundRes = await handleRequest(
        new Request(`https://example.com${p}`),
        env,
        ctx,
      );
      assert.equal(notFoundRes.status, 404);
    }

    // HEAD requests must return empty body on all statuses
    const headUrls = [
      "https://example.com/healthz",
      "https://example.com/",
      "https://example.com/api",
      "https://example.com/api?username=other",
      "https://example.com/api?theme=merko&theme=merko",
      "https://example.com/api/gist",
    ];
    for (const url of headUrls) {
      const headRes = await handleRequest(
        new Request(url, { method: "HEAD" }),
        env,
        ctx,
        { fetchFn },
      );
      assert.equal(await headRes.text(), "");
    }
  });

  it("caches normalized keys and ignores unknown query params / cache busters", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx, waitUntilPromises } = createCtx();
    const cacheApi = createMemoryCacheApi();
    let fetchCount = 0;

    const fetchFn: typeof fetch = async () => {
      fetchCount++;
      return new Response(JSON.stringify(makeStatsGraphQLResponse()), {
        status: 200,
      });
    };

    const res1 = await handleRequest(
      new Request("https://example.com/api?theme=merko&v=1"),
      env,
      ctx,
      { fetchFn, cacheApi },
    );
    await Promise.all(waitUntilPromises);
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("X-Cache"), "MISS");
    assert.equal(fetchCount, 1);

    const res2 = await handleRequest(
      new Request(
        "https://example.com/api/?show_icons=true&count_private=true&theme=merko&cache_buster=999",
      ),
      env,
      ctx,
      { fetchFn, cacheApi },
    );
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get("X-Cache"), "HIT");
    assert.equal(fetchCount, 1);
  });

  it("serves stale cache on rate limit / upstream failure and returns 503 + Retry-After when no stale exists", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx, waitUntilPromises } = createCtx();
    const cacheApi = createMemoryCacheApi();
    const kv = createMemoryKv();
    env.STATS_CACHE = kv;

    // Seed stale entry in KV (within 4h..28h window)
    const staleKey =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const staleStoredAt = Date.now() - (FRESH_TTL_SEC + 60) * 1000;
    await kv.put(
      staleKey,
      JSON.stringify({
        svg: "<svg>stale</svg>",
        storedAt: staleStoredAt,
        cachedAt: staleStoredAt,
        expiresAt: staleStoredAt + FRESH_TTL_SEC * 1000,
      }),
    );

    const resetEpoch = Math.floor(Date.now() / 1000) + 120;
    let fetchCalls = 0;
    const rateLimitFetch: typeof fetch = async () => {
      fetchCalls++;
      return new Response("rate limited", {
        status: 429,
        headers: { "x-ratelimit-reset": String(resetEpoch) },
      });
    };

    const staleRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      { fetchFn: rateLimitFetch, cacheApi },
    );
    assert.equal(staleRes.status, 200);
    assert.equal(staleRes.headers.get("X-Cache"), "STALE");
    assert.equal(staleRes.headers.get("Cache-Control"), "public, max-age=300");
    assert.equal(await staleRes.text(), "<svg>stale</svg>");
    assert.equal(fetchCalls, 1);

    // Subsequent request for /api/top-langs (no stale) should respect isolate cooldown (no fetch) and return 503 + Retry-After
    const unavailableRes = await handleRequest(
      new Request("https://example.com/api/top-langs"),
      env,
      ctx,
      { fetchFn: rateLimitFetch, cacheApi },
    );
    await Promise.all(waitUntilPromises);
    assert.equal(fetchCalls, 1); // cooldown prevented GitHub API call
    assert.equal(unavailableRes.status, 503);
    assert.equal(unavailableRes.headers.get("Cache-Control"), "no-store");
    assertSvgSecurityHeaders(unavailableRes);
    const retryAfter = Number(unavailableRes.headers.get("Retry-After"));
    assert.ok(retryAfter >= 60 && retryAfter <= 3600);
  });

  it("supports GITHUB_TOKEN priority, PAT_1 fallback, and returns 500 when no token is configured", async () => {
    const { ctx } = createCtx();
    const seenAuthHeaders: string[] = [];

    const fetchFn: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get("Authorization") ?? "");
      return new Response(JSON.stringify(makeStatsGraphQLResponse()), {
        status: 200,
      });
    };

    // Unset token -> 500 + no-store
    const noTokenRes = await handleRequest(
      new Request("https://example.com/api"),
      { TARGET_USERNAME: "harunonsystem" },
      ctx,
      { fetchFn },
    );
    assert.equal(noTokenRes.status, 500);
    assert.equal(noTokenRes.headers.get("Cache-Control"), "no-store");
    assertSvgSecurityHeaders(noTokenRes);
    assert.equal(seenAuthHeaders.length, 0);

    // PAT_1 fallback
    const patRes = await handleRequest(
      new Request("https://example.com/api"),
      { TARGET_USERNAME: "harunonsystem", PAT_1: "pat_fallback" },
      ctx,
      { fetchFn },
    );
    assert.equal(patRes.status, 200);
    assert.equal(seenAuthHeaders[0], "bearer pat_fallback");

    // GITHUB_TOKEN takes priority over PAT_1
    clearMemoryCache();
    const primaryRes = await handleRequest(
      new Request("https://example.com/api"),
      {
        TARGET_USERNAME: "harunonsystem",
        GITHUB_TOKEN: "ghp_primary",
        PAT_1: "pat_fallback",
      },
      ctx,
      { fetchFn },
    );
    assert.equal(primaryRes.status, 200);
    assert.equal(seenAuthHeaders[1], "bearer ghp_primary");
  });

  it("includes privacy: PUBLIC in both Stats and Top Languages GraphQL queries", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const capturedQueries: string[] = [];

    const fetchFn: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      const q = body.query ?? "";
      capturedQueries.push(q);
      if (q.includes("userStats")) {
        return new Response(JSON.stringify(makeStatsGraphQLResponse()), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify(
          makeTopLangsGraphQLResponse([
            [{ name: "TypeScript", size: 100, color: "#3178c6" }],
          ]),
        ),
        { status: 200 },
      );
    };

    const statsRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      { fetchFn },
    );
    assert.equal(statsRes.status, 200);

    const langsRes = await handleRequest(
      new Request("https://example.com/api/top-langs"),
      env,
      ctx,
      { fetchFn },
    );
    assert.equal(langsRes.status, 200);

    assert.equal(capturedQueries.length, 2);
    assert.ok(capturedQueries[0].includes("privacy: PUBLIC"));
    assert.ok(capturedQueries[1].includes("privacy: PUBLIC"));
  });

  it("enforces unified 4h fresh / 28h max-age across memory, Cache API, and KV, and strips X-Cached-At", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx, waitUntilPromises } = createCtx();
    const cacheApi = createMemoryCacheApi();
    const kv = createMemoryKv();
    env.STATS_CACHE = kv;
    const key =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const t0 = Date.now() - 1000;

    writeToCache(key, "<svg>v1</svg>", env, ctx, cacheApi, t0);
    await Promise.all(waitUntilPromises);

    // Cache API response must store max-age=100800 and X-Cached-At
    const storedResp = cacheApi.store.get(key);
    assert.ok(storedResp);
    assert.equal(
      storedResp.headers.get("Cache-Control"),
      "public, max-age=100800",
    );
    assert.equal(storedResp.headers.get("X-Cached-At"), String(t0));

    // Client response on HIT must NOT expose X-Cached-At
    const hitRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      { cacheApi },
    );
    assert.equal(hitRes.status, 200);
    assert.equal(hitRes.headers.get("X-Cache"), "HIT");
    assert.equal(hitRes.headers.get("X-Cached-At"), null);

    // Memory: within 4h -> fresh; 4h..28h -> stale; >28h -> null (expired)
    assert.deepEqual(
      await readFromCache(key, env, cacheApi, t0 + FRESH_TTL_SEC * 1000),
      { svg: "<svg>v1</svg>", fresh: true, cachedAt: t0 },
    );
    assert.deepEqual(
      await readFromCache(key, env, cacheApi, t0 + (FRESH_TTL_SEC + 1) * 1000),
      { svg: "<svg>v1</svg>", fresh: false, cachedAt: t0 },
    );
    assert.deepEqual(
      await readFromCache(key, env, cacheApi, t0 + MAX_CACHE_AGE_SEC * 1000),
      { svg: "<svg>v1</svg>", fresh: false, cachedAt: t0 },
    );

    // >28h: expired in memory, Cache API, AND KV
    assert.equal(
      await readFromCache(
        key,
        env,
        cacheApi,
        t0 + (MAX_CACHE_AGE_SEC + 1) * 1000,
      ),
      null,
    );

    // Clear memory and check Cache API only at >28h
    clearMemoryCache();
    env.STATS_CACHE = undefined;
    assert.equal(
      await readFromCache(
        key,
        env,
        cacheApi,
        t0 + (MAX_CACHE_AGE_SEC + 1) * 1000,
      ),
      null,
    );

    // Check KV only at >28h
    clearMemoryCache();
    env.STATS_CACHE = kv;
    assert.equal(
      await readFromCache(
        key,
        env,
        undefined,
        t0 + (MAX_CACHE_AGE_SEC + 1) * 1000,
      ),
      null,
    );
  });

  it("coalesces concurrent cold requests for the same normalized key into 1 GraphQL call", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx, waitUntilPromises } = createCtx();
    const cacheApi = createMemoryCacheApi();
    let fetchCount = 0;

    const fetchFn: typeof fetch = async () => {
      fetchCount++;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return new Response(JSON.stringify(makeStatsGraphQLResponse()), {
        status: 200,
      });
    };

    const [res1, res2] = await Promise.all([
      handleRequest(new Request("https://example.com/api?v=1"), env, ctx, {
        fetchFn,
        cacheApi,
      }),
      handleRequest(
        new Request("https://example.com/api/?show_icons=true&v=2"),
        env,
        ctx,
        { fetchFn, cacheApi },
      ),
    ]);
    await Promise.all(waitUntilPromises);

    assert.equal(fetchCount, 1);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    const [svg1, svg2] = await Promise.all([res1.text(), res2.text()]);
    assertBasicValidSvg(svg1);
    assertBasicValidSvg(svg2);
    assert.equal(svg1, svg2);
  });

  it("handles secondary rate limits, Retry-After precedence, primary reset, and GraphQL RATE_LIMITED", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();

    // 1. 403 + remaining > 0 + Retry-After: 120 -> 120s cooldown
    const res403Sec = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response("secondary rate limit", {
            status: 403,
            headers: {
              "x-ratelimit-remaining": "4999",
              "retry-after": "120",
            },
          }),
      },
    );
    assert.equal(res403Sec.status, 503);
    assert.equal(res403Sec.headers.get("Retry-After"), "120");

    // 2. 429 + Retry-After: 180 + x-ratelimit-reset: 3500s later -> prefers Retry-After (180s)
    clearMemoryCache();
    resetRateLimitCooldown();
    const farReset = Math.floor(Date.now() / 1000) + 3500;
    const res429 = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response("too many requests", {
            status: 429,
            headers: {
              "x-ratelimit-remaining": "100",
              "retry-after": "180",
              "x-ratelimit-reset": String(farReset),
            },
          }),
      },
    );
    assert.equal(res429.status, 503);
    assert.equal(res429.headers.get("Retry-After"), "180");

    // 3. Primary depletion (remaining=0) -> uses x-ratelimit-reset
    clearMemoryCache();
    resetRateLimitCooldown();
    const primaryReset = Math.floor(Date.now() / 1000) + 900;
    const resPrimary = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response("rate limit exceeded", {
            status: 403,
            headers: {
              "x-ratelimit-remaining": "0",
              "retry-after": "60",
              "x-ratelimit-reset": String(primaryReset),
            },
          }),
      },
    );
    assert.equal(resPrimary.status, 503);
    const primaryRetry = Number(resPrimary.headers.get("Retry-After"));
    assert.ok(primaryRetry >= 895 && primaryRetry <= 901);

    // 4. GraphQL RATE_LIMITED
    clearMemoryCache();
    resetRateLimitCooldown();
    const resGqlRate = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              errors: [
                { type: "RATE_LIMITED", message: "API rate limit exceeded" },
              ],
            }),
            { status: 200, headers: { "retry-after": "90" } },
          ),
      },
    );
    assert.equal(resGqlRate.status, 503);
    assert.equal(resGqlRate.headers.get("Retry-After"), "90");
  });

  it("returns Retry-After: 60 and Cache-Control: no-store on non-rate-limit 503, and falls back to stale on 5xx/timeout", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();

    // Non-rate-limit 503 (upstream 500, no stale)
    const errRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () => new Response("server error", { status: 500 }),
      },
    );
    assert.equal(errRes.status, 503);
    assert.equal(errRes.headers.get("Retry-After"), "60");
    assert.equal(errRes.headers.get("Cache-Control"), "no-store");

    // Non-rate-limit 503 (network/timeout, no stale)
    const timeoutRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () => {
          throw new DOMException("Timed out", "TimeoutError");
        },
      },
    );
    assert.equal(timeoutRes.status, 503);
    assert.equal(timeoutRes.headers.get("Retry-After"), "60");
    assert.equal(timeoutRes.headers.get("Cache-Control"), "no-store");

    // Upstream 5xx with stale cache -> 200 STALE
    const cacheApi = createMemoryCacheApi();
    const key =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const staleAt = Date.now() - (FRESH_TTL_SEC + 120) * 1000;
    await cacheApi.put(
      new Request(key, { method: "GET" }),
      new Response("<svg>stale-5xx</svg>", {
        status: 200,
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=100800",
          "X-Cached-At": String(staleAt),
        },
      }),
    );

    const staleRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn: async () => new Response("bad gateway", { status: 502 }),
      },
    );
    assert.equal(staleRes.status, 200);
    assert.equal(staleRes.headers.get("X-Cache"), "STALE");
    assert.equal(await staleRes.text(), "<svg>stale-5xx</svg>");
  });

  it("rejects partial GraphQL errors for languages/repos and falls back once when restrictedContributionsCount is denied", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const cacheApi = createMemoryCacheApi();

    // 1. Top Langs partial error -> must NOT cache "No language data available" as 4h HIT; returns 503
    const langsErrRes = await handleRequest(
      new Request("https://example.com/api/top-langs"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              data: {
                user: {
                  repositories: {
                    nodes: [],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                },
              },
              errors: [
                {
                  type: "FORBIDDEN",
                  message: "Resource not accessible",
                  path: ["user", "repositories"],
                },
              ],
            }),
            { status: 200 },
          ),
      },
    );
    assert.equal(langsErrRes.status, 503);
    assert.equal(langsErrRes.headers.get("Cache-Control"), "no-store");

    // 2. count_private=true with user: null + FORBIDDEN -> retries once without restrictedContributionsCount
    let callNum = 0;
    const seenQueries: string[] = [];
    const fallbackRes = await handleRequest(
      new Request("https://example.com/api?count_private=true"),
      env,
      ctx,
      {
        fetchFn: async (_input, init) => {
          callNum++;
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            query?: string;
          };
          const q = body.query ?? "";
          seenQueries.push(q);
          if (callNum === 1) {
            return new Response(
              JSON.stringify({
                data: { user: null },
                errors: [
                  {
                    type: "FORBIDDEN",
                    message: "Resource not accessible by personal access token",
                    path: [
                      "user",
                      "contributionsCollection",
                      "restrictedContributionsCount",
                    ],
                  },
                ],
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify(
              makeStatsGraphQLResponse({
                publicCommits: 88,
                restrictedCommits: null,
              }),
            ),
            { status: 200 },
          );
        },
      },
    );
    assert.equal(fallbackRes.status, 200);
    assert.equal(callNum, 2);
    assert.ok(seenQueries[0].includes("restrictedContributionsCount"));
    assert.ok(!seenQueries[1].includes("restrictedContributionsCount"));
    const fallbackSvg = await fallbackRes.text();
    assert.ok(fallbackSvg.includes(">88<"));
    assert.ok(!fallbackSvg.includes("Private Contribs:"));
    assert.ok(fallbackSvg.includes('height="195"'));
  });

  it("supports repository pagination and tolerates Cache API exceptions", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    let pageCalls = 0;

    const brokenCacheApi: CacheLike = {
      async match() {
        throw new Error("Cache API read failure");
      },
      async put() {
        throw new Error("Cache API write failure");
      },
    };

    const fetchFn: typeof fetch = async (_input, init) => {
      pageCalls++;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        variables?: { after?: string | null };
      };
      if (!body.variables?.after) {
        return new Response(
          JSON.stringify({
            data: {
              user: {
                ...makeStatsGraphQLResponse({ stars: [10, 5] }).data.user,
                repositories: {
                  nodes: [
                    { stargazers: { totalCount: 10 } },
                    { stargazers: { totalCount: 5 } },
                  ],
                  pageInfo: { hasNextPage: true, endCursor: "cursor_2" },
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            user: {
              ...makeStatsGraphQLResponse({ stars: [3] }).data.user,
              repositories: {
                nodes: [{ stargazers: { totalCount: 3 } }],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        }),
        { status: 200 },
      );
    };

    const res = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      { fetchFn, cacheApi: brokenCacheApi },
    );
    assert.equal(res.status, 200);
    assert.equal(pageCalls, 2);
    const svg = await res.text();
    assert.ok(svg.includes(">18<")); // 10 + 5 + 3
  });

  it("truncates long language names and long display names to prevent SVG overlap/clipping", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();

    const langsRes = await handleRequest(
      new Request("https://example.com/api/top-langs"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify(
              makeTopLangsGraphQLResponse([
                [
                  {
                    name: "Common Workflow Language",
                    size: 500,
                    color: "#b5314c",
                  },
                  {
                    name: "GCC Machine Description",
                    size: 500,
                    color: "#858585",
                  },
                ],
              ]),
            ),
            { status: 200 },
          ),
      },
    );
    assert.equal(langsRes.status, 200);
    const langsSvg = await langsRes.text();
    assertBasicValidSvg(langsSvg);
    assert.ok(langsSvg.includes('clipPath id="lang-col-0-clip"'));
    assert.ok(langsSvg.includes('clipPath id="lang-col-1-clip"'));
    assert.ok(langsSvg.includes('text-anchor="end"'));
    assert.ok(langsSvg.includes(">50.00%</text>"));
    assert.ok(!langsSvg.includes("Common Workflow Language"));
    assert.ok(!langsSvg.includes("GCC Machine Description"));

    clearMemoryCache();
    const statsRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify(
              makeStatsGraphQLResponse({
                name: "VeryLongDisplayNameThatWouldOverflowTheCardWidth",
              }),
            ),
            { status: 200 },
          ),
      },
    );
    assert.equal(statsRes.status, 200);
    const statsSvg = await statsRes.text();
    assertBasicValidSvg(statsSvg);
    assert.ok(statsSvg.includes('clipPath id="stats-title-clip"'));
    assert.ok(
      statsSvg.includes("…&#39;s GitHub Stats") ||
        statsSvg.includes("…'s GitHub Stats"),
    );
  });

  // RVW-08 (1): Cache API alone (no KV, memory cleared) -> fresh HIT, stale fallback, >28h expired
  it("handles Cache API alone (no KV, memory cleared) for fresh HIT, stale fallback, and >28h expiration", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx, waitUntilPromises } = createCtx();
    const cacheApi = createMemoryCacheApi();
    const key =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const now = Date.now();

    // Fresh in Cache API only
    writeToCache(
      key,
      "<svg>cache-api-fresh</svg>",
      env,
      ctx,
      cacheApi,
      now - 1000,
    );
    await Promise.all(waitUntilPromises);
    clearMemoryCache();

    let graphqlCalls = 0;
    const hitRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn: async () => {
          graphqlCalls++;
          return new Response("upstream down", { status: 503 });
        },
      },
    );
    assert.equal(hitRes.status, 200);
    assert.equal(hitRes.headers.get("X-Cache"), "HIT");
    assert.equal(await hitRes.text(), "<svg>cache-api-fresh</svg>");
    assert.equal(graphqlCalls, 0);

    // Stale in Cache API only (20h old) + upstream 503 -> STALE
    clearMemoryCache();
    writeToCache(
      key,
      "<svg>cache-api-stale</svg>",
      env,
      ctx,
      cacheApi,
      now - 20 * 3600 * 1000,
    );
    await Promise.all(waitUntilPromises);
    clearMemoryCache();

    const staleRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn: async () => new Response("upstream down", { status: 503 }),
      },
    );
    assert.equal(staleRes.status, 200);
    assert.equal(staleRes.headers.get("X-Cache"), "STALE");
    assert.equal(await staleRes.text(), "<svg>cache-api-stale</svg>");

    // >28h in Cache API only + upstream 503 -> 503
    clearMemoryCache();
    writeToCache(
      key,
      "<svg>cache-api-expired</svg>",
      env,
      ctx,
      cacheApi,
      now - (MAX_CACHE_AGE_SEC + 10) * 1000,
    );
    await Promise.all(waitUntilPromises);
    clearMemoryCache();

    const expiredRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn: async () => new Response("upstream down", { status: 503 }),
      },
    );
    assert.equal(expiredRes.status, 503);
    assert.equal(expiredRes.headers.get("Cache-Control"), "no-store");
  });

  // RVW-08 (2): Optional KV alone (no Cache API, memory cleared) -> fresh HIT, stale fallback, >28h expired
  it("handles optional KV alone (no Cache API, memory cleared) for fresh HIT, stale fallback, and >28h expiration", async () => {
    const kv = createMemoryKv();
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
      STATS_CACHE: kv,
    };
    const { ctx, waitUntilPromises } = createCtx();
    const key =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const now = Date.now();

    // Fresh in KV only
    writeToCache(key, "<svg>kv-fresh</svg>", env, ctx, undefined, now - 1000);
    await Promise.all(waitUntilPromises);
    clearMemoryCache();

    let graphqlCalls = 0;
    const hitRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () => {
          graphqlCalls++;
          return new Response("upstream down", { status: 503 });
        },
      },
    );
    assert.equal(hitRes.status, 200);
    assert.equal(hitRes.headers.get("X-Cache"), "HIT");
    assert.equal(await hitRes.text(), "<svg>kv-fresh</svg>");
    assert.equal(graphqlCalls, 0);

    // Stale in KV only (20h old) + upstream 503 -> STALE
    clearMemoryCache();
    writeToCache(
      key,
      "<svg>kv-stale</svg>",
      env,
      ctx,
      undefined,
      now - 20 * 3600 * 1000,
    );
    await Promise.all(waitUntilPromises);
    clearMemoryCache();

    const staleRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () => new Response("upstream down", { status: 503 }),
      },
    );
    assert.equal(staleRes.status, 200);
    assert.equal(staleRes.headers.get("X-Cache"), "STALE");
    assert.equal(await staleRes.text(), "<svg>kv-stale</svg>");

    // >28h in KV only + upstream 503 -> 503
    clearMemoryCache();
    writeToCache(
      key,
      "<svg>kv-expired</svg>",
      env,
      ctx,
      undefined,
      now - (MAX_CACHE_AGE_SEC + 10) * 1000,
    );
    await Promise.all(waitUntilPromises);
    clearMemoryCache();

    const expiredRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () => new Response("upstream down", { status: 503 }),
      },
    );
    assert.equal(expiredRes.status, 503);
    assert.equal(expiredRes.headers.get("Cache-Control"), "no-store");
  });

  // RVW-08 (3): Stale picked 1ms before 28h expires during failed refresh -> returns 503, not 200 STALE (deterministic clock)
  it("returns 503 instead of 200 STALE when stale candidate crosses 28h max age during failed refresh", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const key =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const cachedAt = 1_700_000_000_000;
    let currentTime = cachedAt + MAX_CACHE_AGE_SEC * 1000 - 1; // 28h - 1ms (valid stale)
    writeToCache(
      key,
      "<svg>almost-expired-stale</svg>",
      env,
      ctx,
      undefined,
      cachedAt,
    );

    const res = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        now: () => currentTime,
        fetchFn: async () => {
          currentTime = cachedAt + MAX_CACHE_AGE_SEC * 1000 + 1; // 28h + 1ms (expired)
          return new Response("upstream down", { status: 503 });
        },
      },
    );
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.ok(Number(res.headers.get("Retry-After")) >= 60);
  });

  // RVW-08 (4): Request B's async cache lookup returns after Request A's refresh completes (cold & stale)
  it("returns fresh HIT for request B without second GraphQL call when B's async lookup finishes after A's refresh (cold and stale)", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();

    // Case A: Cold cache
    let releaseBMatch!: () => void;
    const bMatchGate = new Promise<void>((resolve) => {
      releaseBMatch = resolve;
    });
    let matchCount = 0;
    const delayedCacheApi: CacheLike = {
      async match(): Promise<Response | undefined> {
        matchCount++;
        if (matchCount === 2) {
          await bMatchGate;
        }
        return undefined;
      },
      async put(): Promise<void> {},
    };

    let graphqlCalls = 0;
    const fetchFn: typeof fetch = async () => {
      graphqlCalls++;
      return new Response(JSON.stringify(makeStatsGraphQLResponse()), {
        status: 200,
      });
    };

    const reqA = handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi: delayedCacheApi,
        fetchFn,
      },
    );
    const reqB = handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi: delayedCacheApi,
        fetchFn,
      },
    );

    const resA = await reqA;
    assert.equal(resA.status, 200);
    assert.equal(resA.headers.get("X-Cache"), "MISS");

    releaseBMatch();
    const resB = await reqB;
    assert.equal(resB.status, 200);
    assert.equal(resB.headers.get("X-Cache"), "HIT");
    assert.equal(graphqlCalls, 1);

    // Case B: Stale cache
    clearMemoryCache();
    clearInFlight();
    const staleKv: KvNamespaceLike = {
      async get(): Promise<string | null> {
        await bMatchGate; // already resolved? use new gate
        return null;
      },
      async put(): Promise<void> {},
    };
    let releaseStaleB!: () => void;
    const staleBGate = new Promise<void>((resolve) => {
      releaseStaleB = resolve;
    });
    let kvGetCount = 0;
    const key =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const stalePayload = JSON.stringify({
      svg: "<svg>old-stale</svg>",
      storedAt: Date.now() - 20 * 3600 * 1000,
      cachedAt: Date.now() - 20 * 3600 * 1000,
      expiresAt: Date.now() - 16 * 3600 * 1000,
    });
    staleKv.get = async (k: string) => {
      if (k !== key) return null;
      kvGetCount++;
      if (kvGetCount === 2) {
        await staleBGate;
      }
      return stalePayload;
    };

    let staleGraphqlCalls = 0;
    const envStale: Env = { ...env, STATS_CACHE: staleKv };
    const staleFetch: typeof fetch = async () => {
      staleGraphqlCalls++;
      return new Response(JSON.stringify(makeStatsGraphQLResponse()), {
        status: 200,
      });
    };

    const reqA2 = handleRequest(
      new Request("https://example.com/api"),
      envStale,
      ctx,
      {
        fetchFn: staleFetch,
      },
    );
    const reqB2 = handleRequest(
      new Request("https://example.com/api"),
      envStale,
      ctx,
      {
        fetchFn: staleFetch,
      },
    );

    const resA2 = await reqA2;
    assert.equal(resA2.status, 200);
    assert.equal(resA2.headers.get("X-Cache"), "MISS");

    releaseStaleB();
    const resB2 = await reqB2;
    assert.equal(resB2.status, 200);
    assert.equal(resB2.headers.get("X-Cache"), "HIT");
    assert.equal(staleGraphqlCalls, 1);
  });

  // RVW-08 (5): inFlight is released after leader refresh failure so subsequent request can retry
  it("releases inFlight after leader refresh failure and allows subsequent requests to succeed", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    let callNum = 0;

    const failRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () => {
          callNum++;
          return new Response("upstream error", { status: 502 });
        },
      },
    );
    assert.equal(failRes.status, 503);
    assert.equal(callNum, 1);

    const retryRes = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () => {
          callNum++;
          return new Response(JSON.stringify(makeStatsGraphQLResponse()), {
            status: 200,
          });
        },
      },
    );
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.headers.get("X-Cache"), "MISS");
    assert.equal(callNum, 2);
  });

  // RVW-08 (6): secondary 403 + remaining=100 + no Retry-After + reset=+3500s -> Retry-After: 60 (not 3500)
  it("defaults Retry-After to 60 on secondary 403 with remaining=100, no Retry-After, and far x-ratelimit-reset", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const resetEpoch = Math.floor(Date.now() / 1000) + 3500;

    const res = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              message: "You have exceeded a secondary rate limit.",
            }),
            {
              status: 403,
              headers: {
                "x-ratelimit-remaining": "100",
                "x-ratelimit-reset": String(resetEpoch),
              },
            },
          ),
      },
    );
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Retry-After"), "60");
  });

  // RVW-08 (7): count_private=false excludes isPrivate: true repo commits and does not request restrictedContributionsCount
  it("excludes isPrivate: true commits and omits restrictedContributionsCount when count_private=false", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    let capturedQuery = "";

    const res = await handleRequest(
      new Request("https://example.com/api?count_private=false"),
      env,
      ctx,
      {
        fetchFn: async (_input, init) => {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            query?: string;
          };
          capturedQuery = body.query ?? "";
          return new Response(
            JSON.stringify(
              makeStatsGraphQLResponse({
                publicCommits: 500, // should be ignored when count_private=false
                restrictedCommits: 99,
                commitRepos: [
                  { isPrivate: false, totalCount: 40 },
                  { isPrivate: true, totalCount: 460 },
                  { isPrivate: false, totalCount: 15 },
                ],
              }),
            ),
            { status: 200 },
          );
        },
      },
    );

    assert.equal(res.status, 200);
    assert.ok(!capturedQuery.includes("restrictedContributionsCount"));
    assert.ok(capturedQuery.includes("commitContributionsByRepository"));
    const svg = await res.text();
    assert.ok(svg.includes(">55<")); // 40 + 15 only
    assert.ok(!svg.includes(">500<"));
    assert.ok(!svg.includes("Private Contribs:"));
  });

  // RVW-08 (8): Codepoint-safe truncation (no lone surrogates), long W heading, and separated Top Langs columns
  it("truncates by code point without lone surrogates and prevents overlap/clipping on long W headings and long language names", () => {
    const emojiStr = `M${"🚀".repeat(13)}`;
    const truncatedEmoji = truncateText(emojiStr, 10);
    assert.ok(truncatedEmoji.endsWith("…"));
    assert.equal(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
        truncatedEmoji,
      ),
      false,
      "Must not contain lone surrogates",
    );

    const emojiStatsSvg = renderStatsCard(
      {
        username: "harunonsystem",
        displayName: emojiStr,
        totalStars: 10,
        totalCommits: 20,
        privateContribs: null,
        totalPRs: 3,
        totalIssues: 1,
        contributedTo: 2,
      },
      { showIcons: true, theme: "merko" },
    );
    assertBasicValidSvg(emojiStatsSvg);
    assert.equal(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
        emojiStatsSvg,
      ),
      false,
    );

    const longWName = "W".repeat(30);
    const wStatsSvg = renderStatsCard(
      {
        username: "harunonsystem",
        displayName: longWName,
        totalStars: 10,
        totalCommits: 20,
        privateContribs: null,
        totalPRs: 3,
        totalIssues: 1,
        contributedTo: 2,
      },
      { showIcons: true, theme: "merko" },
    );
    assertBasicValidSvg(wStatsSvg);
    const headerMatch = wStatsSvg.match(/class="header">([^<]+)<\/text>/);
    assert.ok(headerMatch);
    assert.ok(headerMatch[1].endsWith("…'s GitHub Stats"));
    assert.ok(headerMatch[1].length < 30);

    const langsSvg = renderTopLangsCard(
      {
        username: "harunonsystem",
        languages: [
          {
            name: "Common Workflow Language",
            size: 500,
            color: "#b5314c",
            percentage: 50,
          },
          {
            name: "GCC Machine Description",
            size: 500,
            color: "#858585",
            percentage: 50,
          },
        ],
      },
      { layout: "compact", theme: "merko" },
    );
    assertBasicValidSvg(langsSvg);
    assert.ok(langsSvg.includes('width="360"'));
    assert.ok(langsSvg.includes('clipPath id="lang-col-0-clip"'));
    assert.ok(langsSvg.includes('clipPath id="lang-col-1-clip"'));
    assert.ok(langsSvg.includes('clip-path="url(#lang-col-0-clip)"'));
    assert.ok(langsSvg.includes('clip-path="url(#lang-col-1-clip)"'));
    const pctMatches = langsSvg.match(
      /<text x="147" y="10" text-anchor="end" class="lang-name">50\.00%<\/text>/g,
    );
    assert.equal(pctMatches?.length, 2, "Both columns must render 50.00%");
    assert.ok(langsSvg.includes('<g transform="translate(0, 0)">'));
    assert.ok(langsSvg.includes('<g transform="translate(163, 0)">'));
    assert.ok(
      langsSvg.includes('<rect x="15" y="-4" width="84" height="20"/>'),
    );
    assert.ok(!langsSvg.includes("Common Workflow Language"));
    assert.ok(!langsSvg.includes("GCC Machine Description"));
  });

  // Round 3 (SEC-03): v2 cache key ignores legacy v1 entries across memory, Cache API, and KV
  it("ignores legacy v1 cache entries after v2 cache key generation upgrade", async () => {
    const kv = createMemoryKv();
    const cacheApi = createMemoryCacheApi();
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
      STATS_CACHE: kv,
    };
    const { ctx, waitUntilPromises } = createCtx();
    const v1Key =
      "https://cache.internal/v1/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    writeToCache(
      v1Key,
      "<svg>legacy-v1-unfiltered</svg>",
      env,
      ctx,
      cacheApi,
      Date.now() - 1000,
    );
    await Promise.all(waitUntilPromises);

    let graphqlCalls = 0;
    const res = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn: async () => {
          graphqlCalls++;
          return new Response(JSON.stringify(makeStatsGraphQLResponse()), {
            status: 200,
          });
        },
      },
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("X-Cache"), "MISS");
    assert.equal(graphqlCalls, 1);
    const body = await res.text();
    assert.ok(!body.includes("legacy-v1-unfiltered"));
  });

  // Round 3 (RVW-02): Delayed lookup started 1ms before expiry returns after concurrent refresh, does not overwrite memory, next request is HIT
  it("does not overwrite newer memory cache when delayed lookup finishes after concurrent refresh and serves HIT on next request", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const key =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const t0 = 1_700_000_000_000;
    const oldCachedAt = t0;
    const almostExpiredNow = oldCachedAt + FRESH_TTL_SEC * 1000 - 1;

    let releaseDelayedMatch!: () => void;
    const delayedMatchGate = new Promise<void>((resolve) => {
      releaseDelayedMatch = resolve;
    });
    let matchIdx = 0;
    const cacheApi: CacheLike = {
      async match(req: RequestInfo | URL): Promise<Response | undefined> {
        const reqUrl =
          typeof req === "string"
            ? req
            : req instanceof URL
              ? req.href
              : req.url;
        if (reqUrl !== key) return undefined;
        matchIdx++;
        if (matchIdx === 1) {
          await delayedMatchGate;
        }
        return new Response("<svg>old-v2-entry</svg>", {
          status: 200,
          headers: { "X-Cached-At": String(oldCachedAt) },
        });
      },
      async put(): Promise<void> {},
    };

    let currentTime = almostExpiredNow;
    let graphqlCalls = 0;
    const fetchFn: typeof fetch = async () => {
      graphqlCalls++;
      return new Response(
        JSON.stringify(makeStatsGraphQLResponse({ publicCommits: 777 })),
        { status: 200 },
      );
    };

    const req1 = handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn,
        now: () => currentTime,
      },
    );

    currentTime = oldCachedAt + FRESH_TTL_SEC * 1000 + 10_000;
    const res2 = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn,
        now: () => currentTime,
      },
    );
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get("X-Cache"), "MISS");
    const svg2 = await res2.text();
    assert.ok(svg2.includes(">777<"));
    assert.equal(graphqlCalls, 1);

    releaseDelayedMatch();
    const res1 = await req1;
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("X-Cache"), "HIT");
    const svg1 = await res1.text();
    assert.ok(svg1.includes(">777<"));

    const res3 = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn,
        now: () => currentTime,
      },
    );
    assert.equal(res3.status, 200);
    assert.equal(res3.headers.get("X-Cache"), "HIT");
    assert.ok((await res3.text()).includes(">777<"));
    assert.equal(graphqlCalls, 1);
  });

  // Round 3 (RVW-09): Expired (>28h) memory entry is skipped and 20h stale in KV/Cache API is served as 200 STALE
  it("skips expired (>28h) memory entry and selects newest valid (20h) stale from Cache API / KV", async () => {
    const kv = createMemoryKv();
    const cacheApi = createMemoryCacheApi();
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
      STATS_CACHE: kv,
    };
    const { ctx, waitUntilPromises } = createCtx();
    const key =
      "https://cache.internal/v2/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    const now = Date.now();

    writeToCache(
      key,
      "<svg>expired-memory</svg>",
      env,
      ctx,
      undefined,
      now - (MAX_CACHE_AGE_SEC + 60) * 1000,
    );
    await Promise.all(waitUntilPromises);

    await cacheApi.put(
      new Request(key, { method: "GET" }),
      new Response("<svg>stale-24h-cache-api</svg>", {
        status: 200,
        headers: {
          "X-Cached-At": String(now - 24 * 3600 * 1000),
        },
      }),
    );
    const kvCachedAt = now - 20 * 3600 * 1000;
    await kv.put(
      key,
      JSON.stringify({
        svg: "<svg>stale-20h-kv</svg>",
        storedAt: kvCachedAt,
        cachedAt: kvCachedAt,
        expiresAt: kvCachedAt + FRESH_TTL_SEC * 1000,
      }),
    );

    const res = await handleRequest(
      new Request("https://example.com/api"),
      env,
      ctx,
      {
        cacheApi,
        fetchFn: async () => new Response("upstream down", { status: 503 }),
      },
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("X-Cache"), "STALE");
    assert.equal(await res.text(), "<svg>stale-20h-kv</svg>");
  });

  // Round 3 (RVW-10): 100+ public repos fixture on count_private=false renders '+' lower-bound suffix
  it("renders lower-bound '+' suffix for Total Commits when count_private=false hits 100-repo limit", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    const hundredRepos = Array.from({ length: 100 }, () => ({
      isPrivate: false,
      totalCount: 12,
    }));

    const res = await handleRequest(
      new Request("https://example.com/api?count_private=false"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify(
              makeStatsGraphQLResponse({
                commitRepos: hundredRepos,
              }),
            ),
            { status: 200 },
          ),
      },
    );
    assert.equal(res.status, 200);
    const svg = await res.text();
    assert.ok(svg.includes(">1.2k+<"));
  });

  // Round 4 (RVW-10): Truncated lower-bound formatting floors instead of rounding up (1151 -> 1.1k+, never 1.2k+)
  it("floors truncated Total Commits lower bound so displayed value never exceeds actual count (1151 -> 1.1k+)", async () => {
    const env: Env = {
      TARGET_USERNAME: "harunonsystem",
      GITHUB_TOKEN: "ghp_test_token",
    };
    const { ctx } = createCtx();
    // 99 repos * 11 commits + 1 repo * 62 commits = 1151 commits across 100 repos
    const repos1151 = [
      ...Array.from({ length: 99 }, () => ({
        isPrivate: false,
        totalCount: 11,
      })),
      { isPrivate: false, totalCount: 62 },
    ];

    const res = await handleRequest(
      new Request("https://example.com/api?count_private=false"),
      env,
      ctx,
      {
        fetchFn: async () =>
          new Response(
            JSON.stringify(
              makeStatsGraphQLResponse({
                commitRepos: repos1151,
              }),
            ),
            { status: 200 },
          ),
      },
    );
    assert.equal(res.status, 200);
    const svg = await res.text();
    assert.ok(svg.includes(">1.1k+<"));
    assert.ok(!svg.includes(">1.2k+<"));
  });
});
