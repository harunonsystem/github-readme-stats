import { sanitizeHexColor } from "./svg.ts";
import type { Env, LanguageStat, StatsData, TopLangsData } from "./types.ts";

const GITHUB_GRAPHQL_URL = "https://api.github.com/graphql";
const USER_AGENT = "github-readme-stats-worker";
const REQUEST_TIMEOUT_MS = 8000;
const MAX_PAGES = 5;
const MAX_TOP_LANGS = 8;
const MIN_COOLDOWN_SEC = 60;
const MAX_COOLDOWN_SEC = 3600;

let rateLimitedUntilMs = 0;

export class GitHubRateLimitError extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = "GitHub API rate limited") {
    super(message);
    this.name = "GitHubRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class GitHubUpstreamError extends Error {
  readonly status: number;

  constructor(status: number, message = "GitHub API upstream error") {
    super(message);
    this.name = "GitHubUpstreamError";
    this.status = status;
  }
}

export function resolveGitHubToken(env: Env): string {
  const primary = env.GITHUB_TOKEN?.trim();
  if (primary) return primary;
  const fallback = env.PAT_1?.trim();
  if (fallback) return fallback;
  return "";
}

export function getRateLimitRemainingSeconds(nowMs = Date.now()): number {
  if (rateLimitedUntilMs <= nowMs) return 0;
  return Math.ceil((rateLimitedUntilMs - nowMs) / 1000);
}

export function resetRateLimitCooldown(): void {
  rateLimitedUntilMs = 0;
}

function clampCooldownSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return MIN_COOLDOWN_SEC;
  return Math.min(
    MAX_COOLDOWN_SEC,
    Math.max(MIN_COOLDOWN_SEC, Math.ceil(seconds)),
  );
}

function activateRateLimitCooldown(
  resetHeader: string | null,
  retryAfterHeader: string | null,
  nowMs = Date.now(),
): number {
  let waitSeconds = MIN_COOLDOWN_SEC;

  if (resetHeader) {
    const resetEpoch = Number(resetHeader);
    if (Number.isFinite(resetEpoch) && resetEpoch > 0) {
      waitSeconds = resetEpoch - Math.floor(nowMs / 1000);
    }
  } else if (retryAfterHeader) {
    const retryAfter = Number(retryAfterHeader);
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      waitSeconds = retryAfter;
    }
  }

  const clamped = clampCooldownSeconds(waitSeconds);
  rateLimitedUntilMs = Math.max(rateLimitedUntilMs, nowMs + clamped * 1000);
  return getRateLimitRemainingSeconds(nowMs);
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ type?: string; message?: string }>;
}

async function callGitHubGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  const remainingCooldown = getRateLimitRemainingSeconds();
  if (remainingCooldown > 0) {
    throw new GitHubRateLimitError(remainingCooldown);
  }

  let response: Response;
  try {
    response = await fetchFn(GITHUB_GRAPHQL_URL, {
      method: "POST",
      headers: {
        Authorization: `bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({ query, variables }),
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    throw new GitHubUpstreamError(503, `GitHub request failed: ${msg}`);
  }

  const resetHeader = response.headers.get("x-ratelimit-reset");
  const retryAfterHeader = response.headers.get("retry-after");
  const remainingHeader = response.headers.get("x-ratelimit-remaining");

  if (
    response.status === 429 ||
    (response.status === 403 && remainingHeader === "0")
  ) {
    const wait = activateRateLimitCooldown(resetHeader, retryAfterHeader);
    throw new GitHubRateLimitError(wait);
  }

  if (!response.ok) {
    throw new GitHubUpstreamError(
      response.status,
      `GitHub API returned HTTP ${response.status}`,
    );
  }

  let payload: GraphQLResponse<T>;
  try {
    payload = (await response.json()) as GraphQLResponse<T>;
  } catch {
    throw new GitHubUpstreamError(502, "Invalid JSON from GitHub GraphQL");
  }

  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    const isRateLimited = payload.errors.some(
      (e) =>
        e.type === "RATE_LIMITED" ||
        (typeof e.message === "string" &&
          e.message.toLowerCase().includes("rate limit")),
    );
    if (isRateLimited) {
      const wait = activateRateLimitCooldown(resetHeader, retryAfterHeader);
      throw new GitHubRateLimitError(wait);
    }

    // If data is completely missing, fail as upstream error; otherwise allow
    // partial data (e.g. restrictedContributionsCount denied by fine-grained PAT).
    if (!payload.data) {
      throw new GitHubUpstreamError(502, "GitHub GraphQL query failed");
    }
  }

  if (!payload.data) {
    throw new GitHubUpstreamError(502, "GitHub GraphQL returned empty data");
  }

  return payload.data;
}

const STATS_QUERY = `
query userStats($login: String!, $after: String) {
  user(login: $login) {
    name
    login
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
    }
    repositoriesContributedTo(
      first: 1
      contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]
    ) {
      totalCount
    }
    pullRequests(first: 1) {
      totalCount
    }
    openIssues: issues(states: OPEN) {
      totalCount
    }
    closedIssues: issues(states: CLOSED) {
      totalCount
    }
    repositories(
      first: 100
      ownerAffiliations: OWNER
      orderBy: { direction: DESC, field: STARGAZERS }
      after: $after
    ) {
      nodes {
        stargazers {
          totalCount
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

interface StatsQueryResult {
  user: {
    name: string | null;
    login: string;
    contributionsCollection?: {
      totalCommitContributions?: number | null;
      restrictedContributionsCount?: number | null;
    } | null;
    repositoriesContributedTo?: { totalCount?: number | null } | null;
    pullRequests?: { totalCount?: number | null } | null;
    openIssues?: { totalCount?: number | null } | null;
    closedIssues?: { totalCount?: number | null } | null;
    repositories?: {
      nodes?: Array<{
        stargazers?: { totalCount?: number | null } | null;
      } | null> | null;
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } | null;
    } | null;
  } | null;
}

export async function fetchGitHubStats(
  username: string,
  countPrivate: boolean,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<StatsData> {
  let after: string | null = null;
  let totalStars = 0;
  let baseUser: StatsQueryResult["user"] = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await callGitHubGraphQL<StatsQueryResult>(
      STATS_QUERY,
      { login: username, after },
      token,
      fetchFn,
    );

    if (!data.user) {
      throw new GitHubUpstreamError(404, "GitHub user not found");
    }

    if (!baseUser) {
      baseUser = data.user;
    }

    const nodes = data.user.repositories?.nodes ?? [];
    let sawZeroStars = false;
    for (const node of nodes) {
      const stars = node?.stargazers?.totalCount ?? 0;
      totalStars += stars;
      if (stars === 0) {
        sawZeroStars = true;
      }
    }

    const pageInfo = data.user.repositories?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo.endCursor || sawZeroStars) {
      break;
    }
    after = pageInfo.endCursor;
  }

  if (!baseUser) {
    throw new GitHubUpstreamError(502, "Missing user data");
  }

  const publicCommits =
    baseUser.contributionsCollection?.totalCommitContributions ?? 0;
  const restrictedCommits = countPrivate
    ? (baseUser.contributionsCollection?.restrictedContributionsCount ?? 0)
    : 0;

  return {
    username: baseUser.login || username,
    displayName: baseUser.name || baseUser.login || username,
    totalStars,
    totalCommits: publicCommits + restrictedCommits,
    totalPRs: baseUser.pullRequests?.totalCount ?? 0,
    totalIssues:
      (baseUser.openIssues?.totalCount ?? 0) +
      (baseUser.closedIssues?.totalCount ?? 0),
    contributedTo: baseUser.repositoriesContributedTo?.totalCount ?? 0,
  };
}

const TOP_LANGS_QUERY = `
query topLangs($login: String!, $after: String) {
  user(login: $login) {
    repositories(
      first: 100
      ownerAffiliations: OWNER
      isFork: false
      orderBy: { direction: DESC, field: UPDATED_AT }
      after: $after
    ) {
      nodes {
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              color
              name
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

interface TopLangsQueryResult {
  user: {
    repositories?: {
      nodes?: Array<{
        languages?: {
          edges?: Array<{
            size?: number | null;
            node?: { color?: string | null; name?: string | null } | null;
          } | null> | null;
        } | null;
      } | null> | null;
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } | null;
    } | null;
  } | null;
}

export async function fetchTopLangs(
  username: string,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<TopLangsData> {
  const langTotals = new Map<string, { size: number; color: string }>();
  let after: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await callGitHubGraphQL<TopLangsQueryResult>(
      TOP_LANGS_QUERY,
      { login: username, after },
      token,
      fetchFn,
    );

    if (!data.user) {
      throw new GitHubUpstreamError(404, "GitHub user not found");
    }

    const repos = data.user.repositories?.nodes ?? [];
    for (const repo of repos) {
      const edges = repo?.languages?.edges ?? [];
      for (const edge of edges) {
        const name = edge?.node?.name;
        const size = edge?.size ?? 0;
        if (!name || !Number.isFinite(size) || size <= 0) continue;

        const existing = langTotals.get(name);
        if (existing) {
          existing.size += size;
        } else {
          langTotals.set(name, {
            size,
            color: sanitizeHexColor(edge?.node?.color),
          });
        }
      }
    }

    const pageInfo = data.user.repositories?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo.endCursor) {
      break;
    }
    after = pageInfo.endCursor;
  }

  const sorted = Array.from(langTotals.entries())
    .map(([name, info]) => ({ name, size: info.size, color: info.color }))
    .sort((a, b) => b.size - a.size)
    .slice(0, MAX_TOP_LANGS);

  const totalSize = sorted.reduce((acc, item) => acc + item.size, 0);

  const languages: LanguageStat[] = sorted.map((item) => ({
    name: item.name,
    size: item.size,
    color: item.color,
    percentage: totalSize > 0 ? (item.size / totalSize) * 100 : 0,
  }));

  return { username, languages };
}
