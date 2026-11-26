---
name: weread-free-library
description: 微信读书「免费图书馆」当期书目 + 书币价格 + 评分口碑的抓取与排行。用户说「免费图书馆排行」「这周免费书哪本值」「按书币价格排个榜」「查免费图书馆」时使用。走官方 App 内置接口，不截图、不 OCR。
---

# 微信读书「免费图书馆」书币价格排行

把当期免费图书馆的全部书目按「书城书币标价」降序排成可核对的榜单。**不截图、不 OCR、不领取**——直接调用微信读书官方客户端接口。

## 何时使用

- 「这周免费图书馆哪本书最贵 / 最值？」
- 「免费图书馆按价格排个榜」
- 「帮我看看免费图书馆有什么书」
- 每周四免费图书馆更新后的固定榜单

## 前置条件

1. **Node.js 18+**（脚本用了原生 `fetch`）。
2. **一份自己的微信读书登录态**，存于 `~/.config/weread/credentials.eink.json`（可用环境变量 `WEREAD_CREDENTIALS` 指向别处）：
   ```json
   { "vid": "...", "accessToken": "...", "refreshToken": "...", "deviceId": "..." }
   ```
   - 没有登录态时跑一次扫码登录：`node scripts/login.mjs`（用**手机微信**扫，不是微信读书 App 内扫码）。
   - `accessToken` 过期时 `fetch.mjs` 会自动用 `refreshToken` 换新；只有 `refreshToken` 也失效才需要重新扫码。
   - ⚠️ 该文件含敏感 token，绝不提交到仓库或贴到对话里。

## 主流程

脚本在**插件包根目录**的 `scripts/` 下。本技能目录是 `<插件包>/skills/weread-free-library`，所以从本技能目录出发脚本在 `../../scripts/`。用技能加载结果给出的 resourceBase（本技能目录）定位：

```powershell
cd $SKILL_DIR\..\..            # 回到插件包根目录
node scripts/fetch.mjs            # 抓 120 本 + 逐本补评分，约 40 秒
node scripts/fetch.mjs --no-ratings   # 只抓书单和价格，几秒（评分全为空）
```

> 若 `$SKILL_DIR\..\..` 下没有 `scripts\fetch.mjs`，说明插件是从市场按 npm 包名安装的：此时到 `~/.dsh/profiles/<profile>/node_modules/dsh-weread-free-library/` 下运行同样的命令。

输出写到 `out/`：
- `free-library-YYYY-MM-DD.html` / `.csv` / `.json` / `.md`
- `latest.html`、`latest.md`（覆盖写）

跑完把控制台摘要（按书币降序的完整表格）贴给用户，或读 `out/latest.md` 给 Markdown 表格。

## 每周自动抓取（可选）

`scripts/run-weekly.mjs` 是守卫脚本：按周四 ISO 周判断本周是否已抓，重复触发秒退不联网；失败重试 3 次；书目与上周完全相同且在周四起 48h 内则不标记完成，等下次触发。

```powershell
node scripts/run-weekly.mjs --status   # 看本周状态
node scripts/run-weekly.mjs            # 守卫模式抓取
node scripts/run-weekly.mjs --force    # 强制重抓
```

配合系统计划任务（每天 10:30 / 15:30 / 21:30 + 登录后触发）可做到「周四当天没开机也能自动补」。守卫脚本本身不创建计划任务，由用户自行配置。

## 接口与口径（排错时看）

```
GET https://i.weread.qq.com/free/library/list
    ?vol=<自己的vid>&type=book&receiveStatus=1&count=120&v=2
```

| 参数 | 说明 |
|---|---|
| `vol` | 自己的 vid（不是书 id） |
| `type` | `book` 电子书 / `lecture` 讲书 |
| `receiveStatus` | 0/1/2 都返回同一批，仅排序不同 |
| `count` | 上限 120 |
| `v` | **必须是 2**：`v=2` 才是「每期可免费领 2 本」的完整 120 本；不传或传 1/3/4… 只回 18 本的另一个模块 |

返回 `books[]`，每项 `{ bookInfo, sn, hints, received }`，`bookInfo.price` 是书币价格；评分另查 `GET /book/info?bookId=<id>` 的 `newRating`（百分制）/ `newRatingCount` / `newRatingDetail.title`。

口径说明：
- **书币价格是书城标价**，不是领取要付的钱——免费图书馆里的书是「免费领取」，这里排的是**这本书值多少书币**，用来判断领哪本最划算。
- `price = -1` 表示没有书币标价（通常会员/体验卡可读），排在表末。
- 评分除以 10 显示成 5 分制；评分人数太少的参考价值低。
- 本技能**不执行领取**，只读。

## 铁律

1. 价格必须来自接口原文，不估算、不按「应该很贵」推断。
2. 以接口返回为准，不凭常识编造书目。
3. 账号登录态属于敏感信息，不贴到对话、不写进仓库、不提交。
4. 同名书不同版本差价可能很大；榜单按接口里实际那本书的 `bookId` 取价，不替换为「更贵/更权威」的其他版本。

---
[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
