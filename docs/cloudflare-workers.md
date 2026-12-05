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

## One-time setup: secrets

```sh
npx wrangler secret put PAT_1   # paste a fine-grained/classic GitHub PAT
# optional additional tokens increase rate-limit resilience:
npx wrangler secret put PAT_2
```

Optional non-secret tuning can go into `vars` in `wrangler.jsonc`
(`CACHE_SECONDS`, `EXCLUDE_REPO`, `GIST_WHITELIST`, ...).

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
