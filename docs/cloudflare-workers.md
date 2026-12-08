# Cloudflare Workers 運用ガイド（軽量自作 Worker）

`harunonsystem/github-readme-stats` の Cloudflare Workers 版は、`harunonsystem` プロフィール README で使用している 2 カードのみを提供する軽量・ゼロ依存 TypeScript Worker です。

> **稼働中の Vercel 本番保護**: `vercel.json`、`api/*.js`、`package.json` / `package-lock.json`、および既存の `src/`・`tests/` は Vercel 本番環境の継続稼働およびロールバック用に無変更のまま保持されています。

## 1. 構成

- `wrangler.jsonc`: Worker 名 `github-readme-stats`、エントリポイント `worker/src/index.ts`、`TARGET_USERNAME=harunonsystem`（`nodejs_compat` 不使用、`routes` / `custom_domains` 未設定）。
- `worker/src/index.ts`: HTTP ルーティング、セキュリティ境界（メソッド制限・`HEAD` 空ボディ・重複制御クエリ拒否・`username` 許可リスト・SVG セキュリティヘッダー）。
- `worker/src/github.ts`: GitHub GraphQL API クライアント（`fetch` + `redirect: "error"` + `AbortSignal.timeout(8000)`、ページネーション上限 5、レート制限クールダウン）。
- `worker/src/svg.ts`: `merko` テーマ対応の Stats Card / Top Languages Card / エラー SVG レンダラ（XML エスケープ、カラーコード検証）。
- `worker/src/cache.ts`: 正規化キャッシュキーによる 3 層キャッシュ（isolate メモリ + Cloudflare Cache API `caches.default` + 任意の `STATS_CACHE` KV）。
- `worker/test/worker.test.ts`: Node 標準テストランナー（`node --test`）によるユニットテスト。

### 提供エンドポイント

| パス | メソッド | 動作 |
| --- | --- | --- |
| `/api`, `/api/` | `GET`, `HEAD` | GitHub Stats Card SVG（`show_icons`, `count_private`, `theme=merko`） |
| `/api/top-langs`, `/api/top-langs/` | `GET`, `HEAD` | Top Languages Card SVG（`layout=compact`, `theme=merko`） |
| `/healthz` | `GET`, `HEAD` | GitHub API を呼ばない軽量 `200 OK` |
| `/` | `GET`, `HEAD` | `308` で `https://github.com/harunonsystem` へリダイレクト |
| その他すべて | `GET`, `HEAD` | `404 Not Found` |

## 2. Secret 設定手順・公開範囲方針

Worker は `GITHUB_TOKEN` を第一優先、`PAT_1` を互換フォールバックとして参照します。

### 公開範囲と公開データ専用 PAT の必須運用境界

- **公開データ専用 PAT を必須運用境界とする理由**: GitHub GraphQL API の仕様上、トークンに `read:user` と非公開リポジトリ閲覧権限が付与されていると、`contributionsCollection.totalCommitContributions`、`pullRequests`、`issues`、`repositoriesContributedTo` にトークンから可視な private / internal リポジトリの件数が含まれ得ます（`totalCommitContributions` は常に公開限定ではありません）。そのため、本番・開発ともに **公開データ専用 PAT（Fine-grained PAT で Public Repositories の read-only のみ、または Classic PAT で `read:user` のみ。`repo` や非公開リポジトリ権限は一切付与しない）** の使用を必須とします。
- **コード側の多層防御**:
  - `repositories(..., privacy: PUBLIC)` を Stats のスター数集計および Top Languages の言語構成集計で明示指定し、非公開リポジトリの言語構成・スター数を除外しています。
  - `count_private=false` の場合は `restrictedContributionsCount` を要求せず、`commitContributionsByRepository(maxRepositories: 100)` から `repository.isPrivate === false` のリポジトリのみを合計して `Total Commits` に使用します（万一非公開リポ権限を持つトークンが誤設定されても、`count_private=false` で非公開コミットが混入しません）。なお返却リポジトリ数が上限 `100` に達した場合は下限値として `+` 付き（例: `100+`、`1.2k+`）で表示します。
  - `count_private=true` の場合は `totalCommitContributions`（トークンから可視なコミット）と `restrictedContributionsCount`（別行 `Private Contribs`）を使用します（PAT に権限がない場合は自動で公開クエリへフォールバックし、`Private Contribs` 行を省略します）。

```sh
npx wrangler secret put GITHUB_TOKEN
```

ローカル開発（`npx wrangler dev`）時はリポジトリ直下に `.dev.vars`（`.gitignore` 済み）を作成して設定します:

```ini
GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxx
```

トークンが未設定の場合、Secrets を露出しない安全なエラー SVG とともに `500`（`Cache-Control: no-store`）を返します。

## 3. キャッシュ・任意 KV・レート制限の挙動

- **正規化キャッシュキーと世代管理 (`v2`)**: エンドポイントと許可済みオプション（`username`, `show_icons`, `count_private`, `layout`, `theme`）のみでキャッシュキーを生成し、未知クエリや `?v=...` 等のキャッシュバスターを無視します。旧版からの移行時に可視性未フィルタの古い SVG が配信されないようキャッシュキーを `v2` へ世代更新しており、旧 `v1` エントリ（isolate メモリ / Cache API / 任意 KV）は参照されず自然に失効します（即時消去が必要な場合は Cloudflare Cache Purge / KV 削除で無効化します）。
- **通常応答**: `Cache-Control: public, max-age=14400, s-maxage=14400, stale-while-revalidate=86400` で配信し、`ctx.waitUntil` により `caches.default` へ保存します。
- **任意 KV (`STATS_CACHE`)**: `wrangler.jsonc` には必須バインドを入れていません。KV を併用したい場合は Cloudflare 側で KV Namespace を作成し、`wrangler.jsonc` へ `kv_namespaces`（binding: `STATS_CACHE`）を追加すると stale フォールバック先として自動利用されます。
- **レート制限・上流障害耐性**:
  - GitHub API から `429`、GraphQL `RATE_LIMITED`、またはレート制限と判定された `403`（`x-ratelimit-remaining: 0`、`Retry-After` ヘッダ付与、またはボディに `RATE_LIMITED` / `secondary rate limit` を含む場合）を検知すると isolate 内クールダウンを設定します（権限不足など一般の `403` はクールダウン対象外です）。`x-ratelimit-reset` を参照するのは **primary 枯渇（`x-ratelimit-remaining: 0`）のときのみ** であり、secondary `403` や `x-ratelimit-remaining > 0` の `429` では `Retry-After` ヘッダ（`60s..3600s` クランプ）を優先し、`Retry-After` が無ければ既定の `60s` を使用します。
  - クールダウン中や上流 `5xx` / タイムアウト時は、stale キャッシュ（メモリ / Cache API / 任意 KV）があれば `200` + `X-Cache: STALE` + `Cache-Control: public, max-age=300` で配信し、README 表示を維持します。
  - stale キャッシュが存在しない場合のみ、`503 Service Unavailable`（`Cache-Control: no-store`、クールダウン中は `Retry-After` 付き）を返します。

## 4. デプロイ・独自ドメイン切替手順

1. テストとビルド確認:
   ```sh
   node --test worker/test/worker.test.ts
   npx wrangler deploy --dry-run
   ```
2. Worker デプロイ（初回は `workers.dev` で疎通確認）:
   ```sh
   npx wrangler deploy
   ```
3. 独自ドメイン切替:
   - Cloudflare Dashboard の Workers & Pages → `github-readme-stats` → Settings → Domains & Routes から対象ドメインを追加、または `wrangler.jsonc` に `routes` / `custom_domains` を設定して再デプロイします。
   - `/healthz`、`/api?username=harunonsystem&show_icons=true&count_private=true&theme=merko`、`/api/top-langs/?username=harunonsystem&layout=compact&theme=merko` の応答と `X-Cache` / CSP ヘッダーを確認します。

## 5. Phase 4: 旧 fork / Vercel ファイル撤去手順

Cloudflare Workers への独自ドメイン切替および十分な安定稼働確認が完了した後にのみ、別 PR で実施します:

1. Vercel 側の GitHub App 連携・プロジェクト設定を停止またはアーカイブする。
2. `vercel.json`、`api/`、旧 `src/`、`tests/`、および不要な root `package.json` 依存（`axios`, `express` 等）を削除する。
3. CI ワークフロー（`.github/workflows/`）を Worker テスト（`node --test worker/test/worker.test.ts`）および `wrangler deploy --dry-run` 中心へ整理する。
