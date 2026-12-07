import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { clearMemoryCache } from "../src/cache.ts";
import { resetRateLimitCooldown } from "../src/github.ts";
import { handleRequest } from "../src/index.ts";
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
  stars?: number[];
  prs?: number;
  openIssues?: number;
  closedIssues?: number;
  contributedTo?: number;
}) {
  const stars = overrides?.stars ?? [10, 5];
  return {
    data: {
      user: {
        name: overrides?.name === undefined ? "Harunon" : overrides.name,
        login: overrides?.login ?? "harunonsystem",
        contributionsCollection: {
          totalCommitContributions: overrides?.publicCommits ?? 120,
          restrictedContributionsCount:
            overrides?.restrictedCommits === undefined
              ? 30
              : overrides.restrictedCommits,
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
    assert.ok(svg.includes("150")); // 120 + 30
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
    assert.ok(svgNoIcons.includes("120")); // private commits excluded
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

    // Seed stale entry in KV (expired)
    const staleKey =
      "https://cache.internal/v1/stats?username=harunonsystem&show_icons=true&count_private=true&theme=merko";
    await kv.put(
      staleKey,
      JSON.stringify({
        svg: "<svg>stale</svg>",
        storedAt: 1000,
        expiresAt: 2000,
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
});
