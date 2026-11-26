# 微信读书 · 免费图书馆每周排行（DSH 技能插件）

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

把微信读书「免费图书馆」当期书目按**书币标价**降序排成榜单。一个 DSH 插件包：安装后注册 `weread-free-library` 技能，agent 就能按你的指令抓取并排行。

**不截图、不 OCR、不领取**——走微信读书官方客户端内置接口，一次拿到当期全部 120 本，再逐本补评分/口碑。

## 效果

- 控制台输出按书币降序的完整表格
- `out/latest.html`：可排序、搜索、按分类筛选的榜单
- `out/latest.md`：Markdown 表格
- `out/free-library-YYYY-MM-DD.csv`：Excel 直接打开
- 每周守卫脚本：周四更新、重复触发不重复抓、失败自动重试

## 安装

```powershell
dsh plugin --profile desktop add github:G33s3Fr13s/dsh-weread-free-library
```

> Web 用户把 `desktop` 换成 `web`。装完重启 profile，新会话即可在技能目录看到 `weread-free-library`。

也可以让 DSH 帮你装：把下面这句发给它——

> 帮我安装这个插件：`github:G33s3Fr13s/dsh-weread-free-library`，装完重启。

## 准备登录态

脚本读 `~/.config/weread/credentials.eink.json`（可用环境变量 `WEREAD_CREDENTIALS` 指向别处）：

```json
{ "vid": "...", "accessToken": "...", "refreshToken": "...", "deviceId": "..." }
```

- 没有就跑一次扫码登录：`node scripts/login.mjs`，用**手机微信**扫码（不是微信读书 App 内扫码）。
- `accessToken` 过期会自动用 `refreshToken` 换新；只有 refreshToken 也失效才需要重新扫码。
- ⚠️ 该文件含敏感 token，**不要提交到任何仓库、不要贴到对话里**。本仓库 `.gitignore` 已排除。

## 用法

对 agent 说「把这周免费图书馆按价格排个榜」即可；或自己跑脚本：

```powershell
cd <插件目录>
node scripts/fetch.mjs                # 全量：120 本 + 评分，约 40 秒
node scripts/fetch.mjs --no-ratings   # 只要书单和价格，几秒

node scripts/run-weekly.mjs --status  # 看本周抓取状态
node scripts/run-weekly.mjs           # 守卫模式（本周抓过就跳过）
node scripts/run-weekly.mjs --force   # 强制重抓
```

## 数据口径

```
GET https://i.weread.qq.com/free/library/list
    ?vol=<自己的vid>&type=book&receiveStatus=1&count=120&v=2
```

| 参数 | 说明 |
|---|---|
| `vol` | 自己的 vid（不是书 id） |
| `type` | `book` 电子书 / `lecture` 讲书 |
| `receiveStatus` | 0/1/2 同一批书，仅排序不同 |
| `count` | 上限 120 |
| `v` | **必须为 2**：不传或传 1/3/4… 只回 18 本的另一个模块 |

- 榜单排的是**书城书币标价**（1 书币≈1 元），不是领取要付的钱——免费图书馆里的书是「免费领取」，这里衡量的是**这本书值多少书币**，用来判断领哪本最划算。
- 评分另查 `GET /book/info?bookId=<id>` 的 `newRating`（百分制，表里除以 10 显示成 5 分制）、`newRatingCount`、`newRatingDetail.title`。
- `price = -1` 表示没有书币标价（通常会员/体验卡可读），排在末尾。
- 只读，不执行领取，不改动账号数据。

## 隐私

- 插件本体（`index.js` / `lib/`）不联网、不读登录态；只有显式运行抓取脚本时才访问微信读书接口并读取本地登录态。
- 登录态属于你的个人凭据：脚本不会把它写入仓库、日志或对话；请自行保管。

## 兼容性

Node.js 18+（依赖原生 `fetch`）。接口来自客户端内置接口，微信读书改版可能导致失效；届时脚本会报错而不是给出错误数据。

## License

MIT
