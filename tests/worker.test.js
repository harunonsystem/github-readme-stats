/**
 * @jest-environment node
 */
// @ts-check

import { afterEach, describe, expect, it } from "@jest/globals";
import axios from "axios";
import MockAdapter from "axios-mock-adapter";

// Must be set before importing worker.js: src/common/envs.js reads
// process.env.WHITELIST once at module evaluation time.
process.env.WHITELIST = "harunonsystem";

const { default: worker } = await import("../worker.js");

const mock = new MockAdapter(axios);

const OWNER_ENV = { WHITELIST: "harunonsystem", PAT_1: "test-token" };

const data_stats = {
  data: {
    user: {
      name: "harunonsystem",
      repositoriesContributedTo: { totalCount: 1 },
      commits: { totalCommitContributions: 100 },
      reviews: { totalPullRequestReviewContributions: 10 },
      pullRequests: { totalCount: 20 },
      mergedPullRequests: { totalCount: 15 },
      openIssues: { totalCount: 5 },
      closedIssues: { totalCount: 0 },
      followers: { totalCount: 0 },
      repositoryDiscussions: { totalCount: 0 },
      repositoryDiscussionComments: { totalCount: 0 },
      repositories: {
        totalCount: 1,
        nodes: [{ stargazers: { totalCount: 100 } }],
        pageInfo: { hasNextPage: false, endCursor: "cursor" },
      },
    },
  },
};

const data_langs = {
  data: {
    user: {
      repositories: {
        nodes: [
          {
            languages: {
              edges: [{ size: 150, node: { color: "#0f0", name: "HTML" } }],
            },
          },
        ],
      },
    },
  },
};

const data_pin = {
  data: {
    user: {
      repository: {
        username: "harunonsystem",
        name: "convoychat",
        stargazers: { totalCount: 100 },
        description: "Some description",
        primaryLanguage: {
          color: "#2b7489",
          id: "MDg6TGFuZ3VhZ2UyODc=",
          name: "TypeScript",
        },
        forkCount: 10,
        isTemplate: false,
      },
    },
    organization: null,
  },
};

const gist_data = {
  data: {
    viewer: {
      gist: {
        description: "Some gist",
        owner: { login: "harunonsystem" },
        stargazerCount: 1,
        forks: { totalCount: 0 },
        files: [{ name: "a.json", language: { name: "JSON" }, size: 10 }],
      },
    },
  },
};

const wakaTimeData = {
  data: {
    categories: [],
    daily_average: 16095,
    daily_average_including_other_language: 16329,
    days_including_holidays: 7,
    days_minus_holidays: 5,
    editors: [],
    holidays: 2,
    human_readable_daily_average: "4 hrs 28 mins",
    human_readable_daily_average_including_other_language: "4 hrs 32 mins",
    human_readable_total: "22 hrs 21 mins",
    human_readable_total_including_other_language: "22 hrs 40 mins",
    id: "random hash",
    is_already_updating: false,
    is_coding_activity_visible: true,
    is_including_today: false,
    is_other_usage_visible: true,
    is_stuck: false,
    is_up_to_date: true,
    languages: [],
    operating_systems: [],
    percent_calculated: 100,
    range: "last_7_days",
    status: "ok",
    timeout: 15,
    total_seconds: 80473.135716,
    total_seconds_including_other_language: 81643.570077,
    user_id: "random hash",
    username: "harunonsystem",
    writes_only: false,
  },
};

afterEach(() => {
  mock.reset();
  // syncEnv copies bindings into process.env; clear test-only keys so one
  // test's bindings cannot leak into the next test's fetcher validation.
  delete process.env.WAKATIME_ALLOWED_DOMAINS;
  delete process.env.GIST_WHITELIST;
});

/**
 * Dispatch a request through the worker fetch handler.
 *
 * @param {string} path Request path (with query string).
 * @returns {Promise<Response>} Worker response.
 */
const fetchWorker = (path) => {
  return worker.fetch(new Request(`https://example.com${path}`), OWNER_ENV);
};

describe("Cloudflare Workers entrypoint", () => {
  it("redirects / to the upstream repository with 308", async () => {
    const res = await fetchWorker("/");

    expect(res.status).toBe(308);
    expect(res.headers.get("Location")).toBe(
      "https://github.com/anuraghazra/github-readme-stats",
    );
  });

  it("returns 404 for unknown routes", async () => {
    const res = await fetchWorker("/no-such-route");

    expect(res.status).toBe(404);
  });

  it("renders /api as image/svg+xml with cache headers", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_stats);

    const res = await fetchWorker("/api?username=harunonsystem");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(res.headers.get("Cache-Control")).toContain("max-age=");
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=");
    const body = await res.text();
    expect(body).toContain("<svg");
  });

  it("renders /api/ with trailing slash", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_stats);

    const res = await fetchWorker("/api/?username=harunonsystem");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
  });

  it("rejects non-whitelisted usernames on /api", async () => {
    const res = await fetchWorker("/api?username=nottheowner");

    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("This username is not whitelisted");
  });

  it("renders /api/top-langs for the whitelisted owner", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_langs);

    const res = await fetchWorker("/api/top-langs?username=harunonsystem");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    const body = await res.text();
    expect(body).toContain("<svg");
  });

  it("renders /api/top-langs/ with trailing slash", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_langs);

    const res = await fetchWorker("/api/top-langs/?username=harunonsystem");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
  });

  it("rejects non-whitelisted usernames on /api/top-langs", async () => {
    const res = await fetchWorker("/api/top-langs?username=nottheowner");

    const body = await res.text();
    expect(body).toContain("This username is not whitelisted");
  });

  it("renders /api/pin", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_pin);

    const res = await fetchWorker(
      "/api/pin?username=harunonsystem&repo=convoychat",
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    const body = await res.text();
    expect(body).toContain("<svg");
  });

  it("rejects /api/gist with 403 when GIST_WHITELIST is unset (SEC-001)", async () => {
    const res = await fetchWorker("/api/gist?id=abc123");

    expect(res.status).toBe(403);
  });

  it("rejects /api/gist with 403 when GIST_WHITELIST is empty (SEC-001)", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api/gist?id=abc123"),
      { ...OWNER_ENV, GIST_WHITELIST: "" },
    );

    expect(res.status).toBe(403);
  });

  it("rejects /api/gist ids outside GIST_WHITELIST with 403 (SEC-001)", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api/gist?id=abc123"),
      { ...OWNER_ENV, GIST_WHITELIST: "other-id,another-id" },
    );

    expect(res.status).toBe(403);
    // The upstream GitHub API must never be hit for a rejected id.
    expect(mock.history.post.length).toBe(0);
  });

  it("renders /api/gist for a whitelisted id (SEC-001)", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, gist_data);

    const res = await worker.fetch(
      new Request("https://example.com/api/gist?id=abc123"),
      { ...OWNER_ENV, GIST_WHITELIST: "abc123,def456" },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
  });

  it("trims whitespace around GIST_WHITELIST commas (SEC-001)", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, gist_data);

    const res = await worker.fetch(
      new Request("https://example.com/api/gist?id=def456"),
      { ...OWNER_ENV, GIST_WHITELIST: "abc123, def456 , ghi789" },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
  });

  it("renders /api/wakatime", async () => {
    mock
      .onGet(
        "https://wakatime.com/api/v1/users/harunonsystem/stats?is_including_today=true",
      )
      .reply(200, wakaTimeData);

    const res = await fetchWorker("/api/wakatime?username=harunonsystem");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    const body = await res.text();
    expect(body).toContain("<svg");
  });

  it("permits the explicit wakatime.com api_domain (SEC-002)", async () => {
    mock
      .onGet(
        "https://wakatime.com/api/v1/users/harunonsystem/stats?is_including_today=true",
      )
      .reply(200, wakaTimeData);

    const res = await fetchWorker(
      "/api/wakatime?username=harunonsystem&api_domain=wakatime.com",
    );

    expect(res.status).toBe(200);
  });

  it.each([
    "evil.example",
    "wakatime.com.evil.example",
    "https://wakatime.com",
    "wakatime.com:443",
    "user@wakatime.com",
    "wakatime.com/evil",
    "127.0.0.1",
    "169.254.169.254",
    "[::1]",
    "evil%20example",
    // SEC-002: non-standard numeric/obfuscated IPv4 notations all resolve
    // to loopback after WHATWG URL normalization.
    "2130706433",
    "0x7f000001",
    "127.1",
    "0177.0.0.1",
  ])("rejects api_domain '%s' on /api/wakatime (SEC-002)", async (domain) => {
    const res = await fetchWorker(
      `/api/wakatime?username=harunonsystem&api_domain=${encodeURIComponent(domain)}`,
    );

    expect([400, 403]).toContain(res.status);
    // No outbound WakaTime request may happen for rejected domains.
    expect(mock.history.get.length).toBe(0);
  });

  it("rejects well-formed but non-allowlisted api_domain with 403 (SEC-002)", async () => {
    const res = await fetchWorker(
      "/api/wakatime?username=harunonsystem&api_domain=evil.example",
    );

    expect(res.status).toBe(403);
  });

  it("permits operator-configured WAKATIME_ALLOWED_DOMAINS entries (SEC-002)", async () => {
    mock
      .onGet(
        "https://waka.example.com/api/v1/users/harunonsystem/stats?is_including_today=true",
      )
      .reply(200, wakaTimeData);

    const res = await worker.fetch(
      new Request(
        "https://example.com/api/wakatime?username=harunonsystem&api_domain=waka.example.com",
      ),
      { ...OWNER_ENV, WAKATIME_ALLOWED_DOMAINS: "waka.example.com" },
    );

    expect(res.status).toBe(200);
  });

  it("rejects an omitted api_domain when the allowlist excludes wakatime.com (SEC-002)", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api/wakatime?username=harunonsystem"),
      { ...OWNER_ENV, WAKATIME_ALLOWED_DOMAINS: "waka.example.com" },
    );

    // The default upstream host is not allowlisted, so the request must be
    // rejected before any outbound call happens.
    expect(res.status).toBe(403);
    expect(mock.history.get.length).toBe(0);
  });

  it("rejects a blank api_domain when the allowlist excludes wakatime.com (SEC-002)", async () => {
    const res = await worker.fetch(
      new Request(
        "https://example.com/api/wakatime?username=harunonsystem&api_domain=%20",
      ),
      { ...OWNER_ENV, WAKATIME_ALLOWED_DOMAINS: "waka.example.com" },
    );

    expect(res.status).toBe(403);
    expect(mock.history.get.length).toBe(0);
  });

  it("still permits an omitted api_domain with the default allowlist (SEC-002)", async () => {
    mock
      .onGet(
        "https://wakatime.com/api/v1/users/harunonsystem/stats?is_including_today=true",
      )
      .reply(200, wakaTimeData);

    const res = await worker.fetch(
      new Request("https://example.com/api/wakatime?username=harunonsystem"),
      { ...OWNER_ENV, WAKATIME_ALLOWED_DOMAINS: "wakatime.com" },
    );

    expect(res.status).toBe(200);
  });

  it("rejects non-whitelisted usernames on /api/wakatime (SEC-002)", async () => {
    const res = await fetchWorker("/api/wakatime?username=nottheowner");

    const body = await res.text();
    expect(body).toContain("This username is not whitelisted");
    expect(mock.history.get.length).toBe(0);
  });

  it("does not follow upstream redirects in the WakaTime fetcher (SEC-002)", async () => {
    mock
      .onGet(
        "https://wakatime.com/api/v1/users/harunonsystem/stats?is_including_today=true",
      )
      .reply(302, undefined, { Location: "https://evil.example/x" });

    const res = await fetchWorker("/api/wakatime?username=harunonsystem");

    // The redirect target must never be requested; the card renders an error.
    expect(mock.history.get.length).toBe(1);
    const body = await res.text();
    expect(body).not.toContain("evil.example");
  });

  it("attaches CSP and nosniff headers to SVG responses (SEC-003)", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_stats);

    const res = await fetchWorker("/api?username=harunonsystem");

    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("attaches CSP headers to SVG error cards as well (SEC-003)", async () => {
    const res = await fetchWorker("/api?username=nottheowner");

    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("neutralizes a malicious border_radius instead of injecting markup (SEC-003)", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_stats);

    const res = await fetchWorker(
      "/api?username=harunonsystem&border_radius=4.5%22%3E%3Cscript%3Ealert(1)%3C/script%3E",
    );

    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("<script>");
    expect(body).toContain('rx="4.5"');
  });

  it.each(["abc", "-5", "NaN", "Infinity", '" onload="alert(1)'])(
    "falls back to the default radius for border_radius '%s' (SEC-003)",
    async (radius) => {
      mock.onPost("https://api.github.com/graphql").reply(200, data_stats);

      const res = await fetchWorker(
        `/api?username=harunonsystem&border_radius=${encodeURIComponent(radius)}`,
      );

      const body = await res.text();
      expect(body).toContain('rx="4.5"');
    },
  );

  it("keeps valid numeric border_radius values (SEC-003)", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_stats);

    const res = await fetchWorker(
      "/api?username=harunonsystem&border_radius=10",
    );

    const body = await res.text();
    expect(body).toContain('rx="10"');
  });

  it("XML-escapes untrusted WakaTime language fields in the SVG (SEC-003)", async () => {
    const malicious = {
      ...wakaTimeData,
      data: {
        ...wakaTimeData.data,
        languages: [
          {
            name: '<script>alert("x")</script>',
            text: '1 hr "evil" <b>',
            hours: 1,
            minutes: 0,
            percent: 100,
          },
        ],
      },
    };
    mock
      .onGet(
        "https://wakatime.com/api/v1/users/harunonsystem/stats?is_including_today=true",
      )
      .reply(200, malicious);

    const res = await fetchWorker("/api/wakatime?username=harunonsystem");

    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("<script>");
    expect(body).not.toContain('"x"');
    expect(body).toContain("&#60;script&#62;");
    expect(body).toContain("&#34;");
  });

  it("rejects POST with 405 and Allow header (RVW-001)", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api?username=harunonsystem", {
        method: "POST",
      }),
      OWNER_ENV,
    );

    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, HEAD");
  });

  it.each(["PUT", "DELETE", "PATCH", "OPTIONS"])(
    "rejects %s with 405 (RVW-001)",
    async (method) => {
      const res = await worker.fetch(
        new Request("https://example.com/api?username=harunonsystem", {
          method,
        }),
        OWNER_ENV,
      );

      expect(res.status).toBe(405);
      expect(res.headers.get("Allow")).toBe("GET, HEAD");
    },
  );

  it("returns an empty body with preserved status and headers on HEAD (RVW-001)", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_stats);

    const res = await worker.fetch(
      new Request("https://example.com/api?username=harunonsystem", {
        method: "HEAD",
      }),
      OWNER_ENV,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(res.headers.get("Cache-Control")).toContain("max-age=");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    const body = await res.text();
    expect(body).toBe("");
  });

  it.each([
    "/api?username=harunonsystem&username=other",
    "/api/gist?id=abc&id=def",
    "/api/wakatime?username=harunonsystem&api_domain=wakatime.com&api_domain=evil.example",
    "/api?username=harunonsystem&border_radius=4&border_radius=5",
  ])(
    "rejects duplicate guarded query keys with 400: %s (RVW-001)",
    async (path) => {
      const res = await fetchWorker(path);

      expect(res.status).toBe(400);
      expect(mock.history.post.length).toBe(0);
      expect(mock.history.get.length).toBe(0);
    },
  );

  it("allows repeated non-guarded query keys (RVW-001)", async () => {
    mock.onPost("https://api.github.com/graphql").reply(200, data_stats);

    const res = await fetchWorker(
      "/api?username=harunonsystem&hide=stars&hide=forks",
    );

    expect(res.status).toBe(200);
  });

  it.each([
    ["/", 308],
    ["/nope", 404],
    ["/api/gist?id=abc123", 403],
    ["/api?username=a&username=b", 400],
  ])(
    "HEAD %s returns an empty body with status %d preserved (RVW-001)",
    async (path, status) => {
      const res = await worker.fetch(
        new Request(`https://example.com${path}`, { method: "HEAD" }),
        OWNER_ENV,
      );

      expect(res.status).toBe(status);
      const body = await res.text();
      expect(body).toBe("");
    },
  );

  it("HEAD / preserves the redirect Location header (RVW-001)", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/", { method: "HEAD" }),
      OWNER_ENV,
    );

    expect(res.status).toBe(308);
    expect(res.headers.get("Location")).toBe(
      "https://github.com/anuraghazra/github-readme-stats",
    );
    const body = await res.text();
    expect(body).toBe("");
  });

  it("HEAD error cards also return an empty body (RVW-001)", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api?username=nottheowner", {
        method: "HEAD",
      }),
      OWNER_ENV,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    const body = await res.text();
    expect(body).toBe("");
  });
});
