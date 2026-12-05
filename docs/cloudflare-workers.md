# Cloudflare Workers deployment

This repository can run as a Cloudflare Worker (`worker.js` + `wrangler.jsonc`)
in addition to the existing Vercel deployment (`vercel.json` is kept intact for
rollback).

## Architecture

- `worker.js` is the Workers entrypoint. It adapts the Workers `fetch` API into
  the Node/Vercel-style `req`/`res` interface the existing `api/*.js` handlers
  expect, so the handlers run unmodified.
  - `/` → `308` redirect to `https://github.com/anuraghazra/github-readme-stats`
    (mirrors `vercel.json`).
  - `/api`, `/api/top-langs`, `/api/pin`, `/api/gist`, `/api/wakatime`
    (trailing slash optional) → the matching `api/*.js` handler.
  - Everything else → `404`.
- Only `GET` and `HEAD` are accepted; any other method returns
  `405 Method Not Allowed` (`Allow: GET, HEAD`). `HEAD` responses preserve the
  status code and headers of the equivalent `GET` but carry an empty body.
  Duplicate `username` / `id` / `api_domain` / `border_radius` query keys are
  rejected with `400 Bad Request` before any handler runs.
- Every `image/svg+xml` response carries
  `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`
  and `X-Content-Type-Options: nosniff`, so a rendered card can never execute
  markup even if upstream data is malicious. Untrusted WakaTime fields are
  additionally XML-escaped in `src/cards/wakatime.js`, and `border_radius` is
  coerced to a finite non-negative number in `src/common/Card.js`.
- Axios is pinned to its `fetch` adapter in `worker.js`
  (`axios.defaults.adapter = "fetch"`); the default Node `http` adapter
  detection does not apply inside workerd.
- `wrangler.jsonc` sets `compatibility_date` to 2025-11-03, which is after
  2025-04-01, so `nodejs_compat_populate_process_env` is on by default:
  vars/secrets bindings are visible through `process.env` at module evaluation
  time. This is required because `src/common/retryer.js` (PAT count) and
  `src/common/envs.js` (`WHITELIST`) read `process.env` once at import time.
- `src/cards/gist.js` / `src/cards/wakatime.js` load `languageColors.json` via
  a JSON import attribute (`with { type: "json" }`); the old `createRequire`
  workaround cannot work inside Workers (no filesystem).

## Owner-only access control

`wrangler.jsonc` sets the non-secret var `WHITELIST: "harunonsystem"`. The
existing `guardAccess` in `src/common/access.js` rejects any other `username`
on `/api` and `/api/top-langs`, so the instance stays owner-only even without
a Cloudflare WAF rule. Never commit tokens; GitHub PATs are secrets (below).

**Important: `WHITELIST` restricts which usernames can be rendered — it does
NOT authenticate callers.** Anyone on the internet can still request
`username=harunonsystem` and every such request spends the owner's `PAT_1`
rate-limit quota. Treat `WHITELIST` as a rendering restriction only, and pair
it with:

- a Cloudflare zone **Rate Limiting** rule (or WAF rule) on the Worker
  hostname, and
- non-trivial cache TTLs (`CACHE_SECONDS` / the per-endpoint defaults), so
  repeat hits are served from the Cloudflare cache instead of the GitHub API.

### `/api/gist` — closed by default

`/api/gist` **fails closed**: unless `GIST_WHITELIST` is explicitly set to a
non-empty comma-separated list of gist IDs, every request returns
`403 Forbidden`. When configured, only listed IDs are served. This prevents
arbitrary callers from burning `PAT_1` quota or enumerating non-public gist
metadata readable by the token.

### `/api/wakatime` — upstream host locked down

The `api_domain` query parameter is restricted to `wakatime.com` by default
(or to an explicit operator-configured `WAKATIME_ALLOWED_DOMAINS`
comma-separated allowlist). Schemes, userinfo, ports, paths, IP literals, and
non-allowlisted hosts are rejected with `400`/`403` before any outbound call,
and the WakaTime fetcher never follows upstream redirects, so the endpoint
cannot be abused as an SSRF oracle.

## One-time setup: secrets

```sh
npx wrangler secret put PAT_1   # paste a fine-grained/classic GitHub PAT
# optional additional tokens increase rate-limit resilience:
npx wrangler secret put PAT_2
```

Optional non-secret tuning can go into `vars` in `wrangler.jsonc`
(`CACHE_SECONDS`, `EXCLUDE_REPO`, `GIST_WHITELIST`, `WAKATIME_ALLOWED_DOMAINS`,
...).

## Verification (no production impact)

```sh
npm test                        # unit/integration tests incl. tests/worker.test.js
npx wrangler deploy --dry-run   # bundle build check
npx wrangler dev                # local smoke test on http://localhost:8787
```

## Deploy (owner-approved steps)

1. Dry-run first: `npx wrangler deploy --dry-run`
2. Deploy to workers.dev only (no custom domain is configured in
   `wrangler.jsonc` — this is intentional so an accidental deploy cannot
   hijack live DNS):

   ```sh
   npx wrangler deploy
   ```

3. Verify `https://github-readme-stats.<subdomain>.workers.dev/api?username=harunonsystem`.
4. DNS cutover (separate, guarded step): attach the Custom Domain in the
   Cloudflare dashboard or add `routes` to `wrangler.jsonc` in a dedicated PR,
   then move DNS off Vercel. Only after the cutover is verified should
   `vercel.json` and the Vercel project be retired (Phase 4 cleanup).
