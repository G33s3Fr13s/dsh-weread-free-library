# 微信读书免费图书馆排行

一个 DSH 插件包：安装后向 Host 技能注册表注册 `weread-free-library` 技能，让 agent 能按你的指令抓取当期「免费图书馆」书目并按书币价格排行。

## 能做什么

- 调用微信读书官方客户端接口 `GET /free/library/list?...&v=2`，一次拿到当期全部 120 本（不截图、不 OCR）。
- 逐本补 `GET /book/info` 的评分 / 评分人数 / 口碑标签 / 出版社。
- 输出可排序、可搜索、可按分类筛选的 HTML 榜单，外加 CSV / JSON / Markdown。
- 提供每周守卫脚本：按周四 ISO 周去重、失败重试、书目未更新保护。

## 安装

```powershell
dsh plugin --profile desktop add github:G33s3Fr13s/dsh-weread-free-library
```

装完重启 profile，新会话即可在技能目录看到 `weread-free-library`，也可直接对 agent 说「把这周免费图书馆按价格排个榜」。

## 前置条件

- Node.js 18+。
- 你自己的微信读书登录态：`~/.config/weread/credentials.eink.json`（可用 `WEREAD_CREDENTIALS` 覆盖）。首次用 `node scripts/login.mjs` 扫码生成；token 过期会自动用 refreshToken 换新。

## 隐私与权限

- 插件本身不联网、不读取登录态；只有当你让 agent 运行抓取脚本时，脚本才访问微信读书接口，并读取本地登录态文件。
- 登录态含敏感 token：插件不会把它写入仓库、日志或对话；请自己保管好 `credentials.eink.json`，不要提交到任何公开仓库。
- 只读：脚本不执行「领取」操作，不改动你的微信读书账号数据。

## 已知限制

- 接口来自客户端内置接口，微信读书改版可能导致失效；届时 `fetch.mjs` 会明确报错。
- 评分是微信读书百分制 `newRating`；评分人数过少的书参考价值低。
- `price = -1` 的书没有书币标价（会员/体验卡可读），排在榜单末尾。
- 登录态失效且 refreshToken 也过期时，需要你手动跑一次扫码登录；agent 不会代填任何账号密码或验证码。

## 文件构成

- `index.js` / `lib/`：Host 插件与技能 provider，零运行时依赖。
- `skills/weread-free-library/SKILL.md`：技能正文。
- `scripts/`：fetch / login / run-weekly 三个 Node 脚本。

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
