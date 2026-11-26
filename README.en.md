# WeRead free library weekly ranking (DSH skill plugin)

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

Ranks the current WeRead (微信读书) "free library" books by their store coin price. This is a DSH plugin bundle: once installed it registers the `weread-free-library` skill so your agent can fetch and rank on request.

No screenshots, no OCR, no claiming books — it calls the official in-app API and gets all 120 books of the current issue at once, then enriches each with ratings.

## Install

```powershell
dsh plugin --profile desktop add github:G33s3Fr13s/dsh-weread-free-library
```

Use `web` instead of `desktop` for the Web profile. Restart the profile; the `weread-free-library` skill then appears in the skill catalog.

## Prerequisites

- Node.js 18+ (native `fetch`).
- Your own WeRead login state at `~/.config/weread/credentials.eink.json` (override with `WEREAD_CREDENTIALS`). Run `node scripts/login.mjs` once and scan the QR with **mobile WeChat** (not the in-app scanner). Expired `accessToken` is refreshed automatically via `refreshToken`.

> The credentials file contains sensitive tokens. Never commit it or paste it into a conversation. It is excluded by `.gitignore`.

## Usage

Ask your agent: "rank this week's WeRead free library by price" — or run the scripts directly:

```powershell
node scripts/fetch.mjs                # all 120 books + ratings (~40s)
node scripts/fetch.mjs --no-ratings   # book list + prices only (seconds)
node scripts/run-weekly.mjs --status
node scripts/run-weekly.mjs           # weekly guard (skips if already fetched)
node scripts/run-weekly.mjs --force
```

Outputs `out/latest.html` (sortable/searchable), `out/latest.md`, and dated `.csv/.json/.html/.md` files.

## Data notes

`GET https://i.weread.qq.com/free/library/list?vol=<your vid>&type=book&receiveStatus=1&count=120&v=2`. `v=2` is required for the full 120-book issue. Prices come from `bookInfo.price` (store coin price, ~1 coin = ¥1); this is **not** what you pay to claim — free-library books are claimed for free, the rank shows what each book is worth. `price = -1` means no coin price (membership/trial-card readable) and is listed last. Ratings come from `/book/info`. Read-only: the scripts never claim books or modify your account.

## Privacy

The plugin code itself neither accesses the network nor reads credentials; only the explicitly invoked scripts do, and they never write tokens to the repo, logs, or dialogue.

## License

MIT
