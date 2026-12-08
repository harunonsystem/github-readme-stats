export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
}

export interface CacheLike {
  match(request: RequestInfo | URL): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface Env {
  TARGET_USERNAME?: string;
  GITHUB_TOKEN?: string;
  PAT_1?: string;
  STATS_CACHE?: KvNamespaceLike;
}

export type ThemeName = "merko";
export type TopLangsLayout = "compact";

export interface StatsData {
  username: string;
  displayName: string;
  totalStars: number;
  totalCommits: number;
  commitsTruncated?: boolean;
  privateContribs: number | null;
  totalPRs: number;
  totalIssues: number;
  contributedTo: number;
}

export interface LanguageStat {
  name: string;
  size: number;
  color: string;
  percentage: number;
}

export interface TopLangsData {
  username: string;
  languages: LanguageStat[];
}

export interface CachedSvgRecord {
  svg: string;
  storedAt: number;
  cachedAt?: number;
  expiresAt: number;
}
