#!/usr/bin/env node
/**
 * 微信读书「免费图书馆」抓取 + 书币价格排行（社区版，不含任何账号信息）
 * ---------------------------------------------------------------------------
 * 数据来源（Android 客户端内置接口，2026-10-30 实测）：
 *   GET https://i.weread.qq.com/free/library/list
 *       ?vol=<自己的 vid>&type=book&receiveStatus=1&count=120&v=2
 *   - v=2 才是「每期可免费领取 2 本」的完整 120 本；v=1/3/4… 只回 18 本的另一个模块。
 *   - vol 传自己的 vid（不是书 id）。
 *   - 返回 books[]，每项 { bookInfo, sn, hints, received }；bookInfo.price 就是书币价格。
 * 评分/评分人数/出版社不在列表里，逐本查：
 *   GET https://i.weread.qq.com/book/info?bookId=<id>
 *
 * 登录态：默认 %USERPROFILE%\.config\weread\credentials.eink.json
 *   可用环境变量 WEREAD_CREDENTIALS 覆盖。文件形如：
 *   { "vid": "...", "accessToken": "...", "refreshToken": "...", "deviceId": "..." }
 *   accessToken 过期会自动用 refreshToken 调 POST /login 换新。
 *
 * 输出（out/，相对本脚本所在目录）：
 *   free-library-YYYY-MM-DD.json / .csv / .html / .md
 *   latest.html / latest.md（覆盖写）
 *
 * 用法：node scripts/fetch.mjs [--no-ratings]
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PKG_DIR = path.dirname(__dirname)
const OUT_DIR = path.join(PKG_DIR, 'out')
const LOG_DIR = path.join(PKG_DIR, 'log')
const CRED_PATH = process.env.WEREAD_CREDENTIALS
  || path.join(os.homedir(), '.config', 'weread', 'credentials.eink.json')
const API = 'https://i.weread.qq.com'

const UA = 'WeRead/2.1.2 WRBrand/Onyx wr_eink Dalvik/2.1.0 (Linux; U; Android 11; BOOX Build/onyx)'
const VERSION_HEADERS = {
  baseapi: '30',
  appver: '2.1.2.10245900',
  basever: '2.1.2.10245900',
  osver: '11',
  channelId: '900',
  'User-Agent': UA,
}

function log(msg) {
  const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' })
  const line = `[${stamp}] ${msg}`
  console.log(line)
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    fs.appendFileSync(path.join(LOG_DIR, 'run.log'), line + '\n', 'utf8')
  } catch { /* ignore */ }
}

function readCreds() {
  if (!fs.existsSync(CRED_PATH)) {
    throw new Error(`找不到登录态：${CRED_PATH}\n请先按 README 的「登录」一节生成。`)
  }
  const c = JSON.parse(fs.readFileSync(CRED_PATH, 'utf8'))
  for (const k of ['vid', 'refreshToken', 'deviceId']) {
    if (!c[k]) throw new Error(`登录态缺少字段 ${k}：${CRED_PATH}`)
  }
  return c
}

function saveCreds(c) {
  fs.mkdirSync(path.dirname(CRED_PATH), { recursive: true })
  fs.writeFileSync(CRED_PATH, JSON.stringify(c, null, 2) + '\n', 'utf8')
}

async function mintToken(creds) {
  const timestamp = Date.now()
  const random = Math.floor(Math.random() * 1000) + 1
  const signature = createHash('sha256').update(`${timestamp}${creds.deviceId}${random}`).digest('hex')
  const body = {
    deviceId: creds.deviceId,
    deviceName: 'BOOX',
    inBackground: 0,
    kickType: 1,
    random,
    refCgi: '',
    refreshToken: creds.refreshToken,
    signature,
    timestamp,
    trackId: '',
    deviceType: 3,
  }
  const res = await fetch(`${API}/login`, {
    method: 'POST',
    headers: { ...VERSION_HEADERS, 'content-type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(body),
  })
  const j = await res.json().catch(() => null)
  if (!res.ok || !j || typeof j.accessToken !== 'string' || !j.accessToken) {
    throw new Error(`换取 accessToken 失败：HTTP ${res.status} ${JSON.stringify(j)?.slice(0, 300)}`)
  }
  const next = {
    vid: String(j.vid ?? creds.vid),
    accessToken: j.accessToken,
    refreshToken: j.refreshToken ?? creds.refreshToken,
    deviceId: creds.deviceId,
  }
  if (next.vid !== String(creds.vid)) throw new Error('换到的账号和保存的 vid 不一致，已中止')
  saveCreds(next)
  return next
}

let session = null

async function fetchWithRetry(url, init, tries = 3) {
  let lastError
  for (let i = 1; i <= tries; i += 1) {
    try {
      return await fetch(url, init)
    } catch (e) {
      lastError = e
      if (i < tries) await new Promise(r => setTimeout(r, i === 1 ? 1500 : 4000))
    }
  }
  throw new Error(`网络请求失败（已重试 ${tries} 次）：${lastError?.message ?? lastError}`)
}

async function apiGet(pathAndQuery, retry = true) {
  if (!session) session = await mintToken(readCreds())
  const res = await fetchWithRetry(API + pathAndQuery, {
    headers: {
      ...VERSION_HEADERS,
      vid: String(session.vid),
      accessToken: session.accessToken,
    },
  })
  const text = await res.text()
  let j
  try { j = JSON.parse(text) } catch { throw new Error(`非 JSON 响应 HTTP ${res.status}: ${text.slice(0, 200)}`) }
  if (res.status === 401 || j.errcode === -2012) {
    if (!retry) throw new Error(`登录态失效：${JSON.stringify(j)}`)
    log('accessToken 失效，用 refreshToken 重新换一次…')
    session = await mintToken(session)
    return apiGet(pathAndQuery, false)
  }
  if (j.errcode && j.errcode !== 0) {
    throw new Error(`接口错误 ${pathAndQuery}: ${j.errcode} ${j.errmsg ?? ''}`)
  }
  return j
}

function fmtPrice(p) {
  if (p === null || p === undefined || p < 0) return '—'
  return (Math.round(p * 100) / 100).toFixed(2).replace(/\.00$/, '')
}

function ratingLabel(score, count) {
  if (!score) return '暂无评分'
  if (count !== null && count !== undefined && count < 10) return '评分不足'
  if (score >= 900) return '神作'
  if (score >= 850) return '好评如潮'
  if (score >= 800) return '脍炙人口'
  if (score >= 700) return '值得一读'
  return '褒贬不一'
}

function csvEscape(v) {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function buildHtml(books, meta) {
  const data = JSON.stringify(books).replace(/</g, '\\u003c')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>微信读书 · 免费图书馆（${meta.date}）</title>
<style>
  :root { --bg:#1c2030; --panel:#252a3d; --line:#343a52; --text:#e8e3d8; --dim:#9a9384; --gold:#f2d2a1; --good:#7fd1a0; --bad:#e08b8b; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.55 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif; }
  header { padding:22px 28px 12px; border-bottom:1px solid var(--line); position:sticky; top:0; background:rgba(28,32,48,.96); backdrop-filter:blur(6px); z-index:5; }
  h1 { margin:0 0 4px; font-size:20px; color:var(--gold); font-weight:600; }
  .meta { color:var(--dim); font-size:12px; }
  .controls { display:flex; gap:10px; flex-wrap:wrap; margin-top:12px; }
  input, select { background:var(--panel); color:var(--text); border:1px solid var(--line); border-radius:8px; padding:7px 10px; font-size:13px; outline:none; }
  input { width:260px; }
  input:focus, select:focus { border-color:var(--gold); }
  .stats { margin-left:auto; color:var(--dim); font-size:12px; align-self:center; }
  main { padding:8px 20px 60px; }
  table { width:100%; border-collapse:collapse; }
  th, td { padding:9px 10px; border-bottom:1px solid var(--line); text-align:left; vertical-align:middle; }
  th { position:sticky; top:118px; background:var(--bg); color:var(--dim); font-weight:500; font-size:12px; cursor:pointer; user-select:none; z-index:2; }
  th:hover { color:var(--gold); }
  tr:hover td { background:rgba(255,255,255,.03); }
  .rank { color:var(--dim); width:42px; font-variant-numeric:tabular-nums; }
  .price { color:var(--gold); font-weight:700; font-size:15px; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .title { color:var(--text); font-weight:600; }
  .sub { color:var(--dim); font-size:12px; }
  .rating { font-variant-numeric:tabular-nums; white-space:nowrap; }
  .rating b { color:var(--good); }
  .rating.low b { color:var(--bad); }
  .tag { display:inline-block; padding:1px 7px; border-radius:99px; background:#333a52; color:#c9c1b2; font-size:11px; margin-left:6px; }
  .tag.gold { background:#4a3d26; color:var(--gold); }
  .intro { color:var(--dim); font-size:12px; max-width:420px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  footer { padding:18px 28px; color:var(--dim); font-size:11px; border-top:1px solid var(--line); }
</style>
</head>
<body>
<header>
  <h1>微信读书 · 免费图书馆</h1>
  <div class="meta">本期可免费领取 <b style="color:#f2d2a1">2 本</b> · 抓取于 ${meta.fetchedAt} · 共 ${books.length} 本 · 价格区间 ${meta.priceRange}</div>
  <div class="controls">
    <input id="q" type="search" placeholder="搜书名 / 作者 / 出版社 / 分类…">
    <select id="sort">
      <option value="priceDesc">书币价格 ↓</option>
      <option value="priceAsc">书币价格 ↑</option>
      <option value="ratingDesc">评分 ↓（评分人数≥50）</option>
      <option value="countDesc">评分人数 ↓</option>
    </select>
    <select id="cat"><option value="">全部分类</option></select>
    <span class="stats" id="stats"></span>
  </div>
</header>
<main>
<table>
  <thead><tr>
    <th>#</th><th data-k="price">书币</th><th>书名 / 作者</th><th data-k="rating">评分</th><th data-k="count">评分人数</th><th>口碑标签</th><th>分类</th><th>简介</th>
  </tr></thead>
  <tbody id="tb"></tbody>
</table>
</main>
<footer>价格取自已登录的微信读书官方接口 /free/library/list 的 bookInfo.price（单位：书币，1 书币≈1 元）；评分取 /book/info。本页只读，不执行领取。</footer>
<script>
const BOOKS = ${data};
let sortKey = 'priceDesc';
const tb = document.getElementById('tb');
const q = document.getElementById('q');
const catSel = document.getElementById('cat');
const stats = document.getElementById('stats');
const cats = [...new Set(BOOKS.map(b => (b.category||'').split('-')[0]).filter(Boolean))].sort();
for (const c of cats) { const o=document.createElement('option'); o.value=c; o.textContent=c; catSel.appendChild(o); }
function score(b){ return b.newRating ? b.newRating/10 : -1; }
function filtered(){
  const kw = q.value.trim().toLowerCase();
  const cat = catSel.value;
  let arr = BOOKS.filter(b => {
    if (cat && !(b.category||'').startsWith(cat)) return false;
    if (!kw) return true;
    return [b.title,b.author,b.translator,b.publisher,b.category].join(' ').toLowerCase().includes(kw);
  });
  const cmp = {
    priceDesc: (a,b)=>b.price-a.price,
    priceAsc: (a,b)=>(a.price<0?1e9:a.price)-(b.price<0?1e9:b.price),
    ratingDesc: (a,b)=>(score(b) - score(a)) || ((b.newRatingCount||0)-(a.newRatingCount||0)),
    countDesc: (a,b)=>(b.newRatingCount||0)-(a.newRatingCount||0),
  }[sortKey];
  return arr.sort(cmp);
}
function render(){
  const arr = filtered();
  tb.innerHTML = arr.map((b,i)=>{
    const pr = b.price < 0 ? '—' : (Math.round(b.price*100)/100).toString();
    const sc = b.newRating ? (b.newRating/10).toFixed(1) : '—';
    const low = b.newRating && b.newRating < 800;
    const tag = b.newRatingDetail ? '<span class="tag'+(b.newRating>=850?' gold':'')+'">'+b.newRatingDetail+'</span>' : '';
    const sub = [b.author, b.translator ? b.translator+' 译' : '', b.publisher].filter(Boolean).join(' · ');
    return '<tr><td class="rank">'+(i+1)+'</td><td class="price">'+pr+'</td>'
      + '<td><div class="title">'+esc(b.title)+'</div><div class="sub">'+esc(sub)+'</div></td>'
      + '<td class="rating'+(low?' low':'')+'"><b>'+sc+'</b></td>'
      + '<td class="rating">'+(b.newRatingCount??'—')+'</td>'
      + '<td>'+tag+'</td><td class="sub">'+esc(b.category||'—')+'</td>'
      + '<td class="intro" title="'+esc(b.intro||'')+'">'+esc(b.intro||'')+'</td></tr>';
  }).join('');
  stats.textContent = '显示 ' + arr.length + ' / ' + BOOKS.length + ' 本';
}
function esc(s){ return String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
q.addEventListener('input', render);
catSel.addEventListener('change', render);
document.getElementById('sort').addEventListener('change', e => { sortKey = e.target.value; render(); });
document.querySelectorAll('th[data-k]').forEach(th => th.addEventListener('click', () => {
  const k = th.dataset.k;
  sortKey = k === 'price' ? (sortKey === 'priceDesc' ? 'priceAsc' : 'priceDesc')
          : k === 'rating' ? 'ratingDesc' : 'countDesc';
  document.getElementById('sort').value = sortKey;
  render();
}));
render();
</script>
</body>
</html>`
}

function buildMarkdown(books, meta) {
  const r = x => (x.newRating ? (x.newRating / 10).toFixed(1) : '—')
  const lines = []
  lines.push(`# 微信读书 · 免费图书馆（${meta.date}）`)
  lines.push('')
  lines.push(`> 本期可免费领取 **2 本** · 共 **${books.length}** 本 · 价格区间 ${meta.priceRange} · 抓取于 ${meta.fetchedAt}`)
  lines.push('')
  lines.push('价格 = 书城书币标价（1 书币≈1 元），不是领取要付的钱；免费图书馆里的书是「免费领取」，这里排的是**每本值多少书币**。')
  lines.push('')
  const bands = [
    ['100 书币以上', x => x.price >= 100],
    ['50 ~ 100 书币', x => x.price >= 50 && x.price < 100],
    ['30 ~ 50 书币', x => x.price >= 30 && x.price < 50],
    ['20 ~ 30 书币', x => x.price >= 20 && x.price < 30],
    ['10 ~ 20 书币', x => x.price >= 10 && x.price < 20],
    ['10 书币以下', x => x.price >= 0 && x.price < 10],
    ['无书币标价', x => x.price < 0],
  ]
  for (const [name, f] of bands) {
    const arr = books.filter(f)
    if (!arr.length) continue
    lines.push(`## ${name}（${arr.length} 本）`)
    lines.push('')
    lines.push('| # | 书币 | 书名 | 作者 / 译者 | 评分 | 评分人数 | 口碑 |')
    lines.push('|---:|---:|---|---|---:|---:|---|')
    for (const x of arr) {
      const who = [x.author, x.translator ? x.translator + ' 译' : ''].filter(Boolean).join('；')
      const price = x.price < 0 ? '—' : String(Math.round(x.price * 100) / 100)
      lines.push(`| ${x.rank} | **${price}** | 《${x.title}》 | ${who} | ${r(x)} | ${x.newRatingCount ?? '—'} | ${x.newRatingDetail || '—'} |`)
    }
    lines.push('')
  }
  lines.push('---')
  lines.push('')
  lines.push('数据来源：微信读书官方接口 `GET /free/library/list?vol=<vid>&type=book&receiveStatus=1&count=120&v=2`（书单+书币价）、`GET /book/info?bookId=`（评分/出版社）。未做领取操作。')
  return lines.join('\n')
}

async function fetchAllBookInfo(books) {
  const out = []
  let done = 0
  for (const item of books) {
    const b = item.bookInfo
    let info = {}
    try {
      info = await apiGet(`/book/info?bookId=${encodeURIComponent(b.bookId)}`)
    } catch (e) {
      log(`  ! book/info 失败 ${b.bookId} ${b.title}: ${e.message}`)
    }
    out.push({
      rank: 0,
      bookId: b.bookId,
      title: b.title,
      author: b.author || '',
      translator: b.translator || '',
      publisher: info.publisher || '',
      price: typeof b.price === 'number' ? b.price : Number(b.price),
      centPrice: b.centPrice ?? null,
      payType: b.payType ?? null,
      category: b.category || '',
      intro: (b.intro || info.intro || '').replace(/\s+/g, ' ').trim(),
      newRating: typeof info.newRating === 'number' ? info.newRating : null,
      newRatingCount: typeof info.newRatingCount === 'number' ? info.newRatingCount : null,
      newRatingDetail: info.newRatingDetail?.title || '',
      received: item.received ?? 0,
      sn: item.sn || '',
      deepLink: b.deepLink || '',
      readerLink: b.readerLink || '',
    })
    done += 1
    if (done % 20 === 0) log(`  评分进度 ${done}/${books.length}`)
    await new Promise(r => setTimeout(r, 160))
  }
  return out
}

async function main() {
  const args = process.argv.slice(2)
  const withRatings = !args.includes('--no-ratings')
  fs.mkdirSync(OUT_DIR, { recursive: true })

  log('=== 微信读书免费图书馆 抓取开始 ===')
  const creds = readCreds()
  const j = await apiGet(`/free/library/list?vol=${encodeURIComponent(creds.vid)}&type=book&receiveStatus=1&count=120&v=2`)
  const items = j.books || []
  if (!items.length) throw new Error('免费图书馆返回 0 本，接口可能改版')
  log(`列表接口返回 ${items.length} 本，intro="${j.intro || ''}"`)

  let books = items.map(it => ({
    rank: 0,
    bookId: it.bookInfo.bookId,
    title: it.bookInfo.title,
    author: it.bookInfo.author || '',
    translator: it.bookInfo.translator || '',
    publisher: '',
    price: typeof it.bookInfo.price === 'number' ? it.bookInfo.price : Number(it.bookInfo.price),
    centPrice: it.bookInfo.centPrice ?? null,
    payType: it.bookInfo.payType ?? null,
    category: it.bookInfo.category || '',
    intro: (it.bookInfo.intro || '').replace(/\s+/g, ' ').trim(),
    newRating: null,
    newRatingCount: null,
    newRatingDetail: '',
    received: it.received ?? 0,
    sn: it.sn || '',
    deepLink: it.bookInfo.deepLink || '',
    readerLink: it.bookInfo.readerLink || '',
  }))

  if (withRatings) {
    log('逐本查评分 / 出版社…')
    books = await fetchAllBookInfo(items)
  }

  books.sort((a, b) => (b.price - a.price) || ((b.newRatingCount || 0) - (a.newRatingCount || 0)))
  books.forEach((b, i) => { b.rank = i + 1 })

  const now = new Date()
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const fetchedAt = now.toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' })
  const prices = books.filter(b => b.price >= 0).map(b => b.price)
  const meta = {
    date,
    fetchedAt,
    count: books.length,
    intro: j.intro || '',
    priceRange: `${fmtPrice(Math.max(...prices))} ~ ${fmtPrice(Math.min(...prices))} 书币`,
  }

  const jsonPath = path.join(OUT_DIR, `free-library-${date}.json`)
  fs.writeFileSync(jsonPath, JSON.stringify({ meta, books }, null, 2), 'utf8')

  const csvHeader = ['排名', '书币价格', '书名', '作者', '译者', '出版社', '评分', '评分人数', '口碑标签', '分类', '简介', 'bookId', '详情链接']
  const csvLines = [csvHeader.join(',')]
  for (const b of books) {
    csvLines.push([
      b.rank,
      b.price < 0 ? '' : b.price,
      b.title,
      b.author,
      b.translator,
      b.publisher,
      b.newRating ? (b.newRating / 10).toFixed(1) : '',
      b.newRatingCount ?? '',
      b.newRatingDetail,
      b.category,
      b.intro,
      b.bookId,
      b.deepLink,
    ].map(csvEscape).join(','))
  }
  const csvPath = path.join(OUT_DIR, `free-library-${date}.csv`)
  fs.writeFileSync(csvPath, '\uFEFF' + csvLines.join('\r\n'), 'utf8')

  const html = buildHtml(books, meta)
  fs.writeFileSync(path.join(OUT_DIR, `free-library-${date}.html`), html, 'utf8')
  fs.writeFileSync(path.join(OUT_DIR, 'latest.html'), html, 'utf8')

  const md = buildMarkdown(books, meta)
  fs.writeFileSync(path.join(OUT_DIR, `free-library-${date}.md`), md, 'utf8')
  fs.writeFileSync(path.join(OUT_DIR, 'latest.md'), md, 'utf8')

  console.log('\n' + '='.repeat(60))
  console.log(`微信读书 · 免费图书馆  ${date}  |  ${books.length} 本 | 价格区间 ${meta.priceRange}`)
  console.log('='.repeat(60))
  for (const b of books) {
    const price = fmtPrice(b.price).padStart(7)
    const rating = b.newRating ? (b.newRating / 10).toFixed(1).padStart(4) : '   —'
    const cnt = b.newRatingCount != null ? String(b.newRatingCount).padStart(6) : '     —'
    console.log(`${String(b.rank).padStart(3)} ${price}  ${rating} ${cnt}  ${ratingLabel(b.newRating, b.newRatingCount).padEnd(5)}  ${b.title}${b.translator ? '  [' + b.translator + ' 译]' : ''}`)
  }
  console.log(`\nHTML: ${path.join(OUT_DIR, `free-library-${date}.html`)}`)
  console.log(`CSV : ${csvPath}`)
  log(`完成：${books.length} 本`)
}

main().catch(e => {
  log(`FATAL ${e.stack || e.message}`)
  process.exitCode = 1
})
