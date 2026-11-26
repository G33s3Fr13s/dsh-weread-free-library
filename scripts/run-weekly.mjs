#!/usr/bin/env node
/**
 * 每周守卫脚本：判断本周该不该抓、失败重试、记录 out/state.json。
 * 免费图书馆每周四更新；多个触发点重复运行也只会真正抓一次。
 *
 * 用法：
 *   node scripts/run-weekly.mjs            # 正常守卫模式
 *   node scripts/run-weekly.mjs --force    # 强制重抓
 *   node scripts/run-weekly.mjs --status   # 只打印状态，不联网
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PKG_DIR = path.dirname(__dirname)
const OUT_DIR = path.join(PKG_DIR, 'out')
const LOG_DIR = path.join(PKG_DIR, 'log')
const STATE_FILE = path.join(OUT_DIR, 'state.json')
const LOG_FILE = path.join(LOG_DIR, 'scheduler.log')
const FETCH = path.join(__dirname, 'fetch.mjs')

const MAX_ATTEMPTS = 3
const RETRY_DELAYS_MS = [60_000, 180_000]
const STALE_WINDOW_MS = 48 * 3600_000

function nowText() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' })
}

function todayKey() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
}

function log(text) {
  const line = `[${nowText()}] ${text}\n`
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8')
  } catch { /* ignore */ }
  process.stdout.write(line)
}

function lastThursday(now = new Date()) {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  const day = d.getDay()
  const daysSinceThursday = day >= 4 ? day - 4 : day + 3
  d.setDate(d.getDate() - daysSinceThursday)
  return d
}

function currentPeriodKey(now = new Date()) {
  const d = lastThursday(now)
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((t - yearStart) / 86400000) + 1) / 7)
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return {}
  }
}

function writeState(patch) {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(STATE_FILE, JSON.stringify({ ...readState(), ...patch }, null, 2) + '\n', 'utf8')
}

function readSetInfo() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(OUT_DIR, `free-library-${todayKey()}.json`), 'utf8'))
    const ids = j.books.map((b) => String(b.bookId)).sort()
    return {
      count: ids.length,
      hash: createHash('sha256').update(ids.join('|')).digest('hex').slice(0, 32),
    }
  } catch {
    return null
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const args = process.argv.slice(2)
  const force = args.includes('--force')
  const statusOnly = args.includes('--status')
  const key = currentPeriodKey()
  const state = readState()
  const ready = state.periodKey === key && state.fresh === true

  if (statusOnly) {
    console.log(JSON.stringify({
      periodKey: key,
      ready,
      state,
      deliveredThisPeriod: state.deliveredPeriod === key,
    }, null, 2))
    return
  }

  if (!force && ready) {
    log(`SKIP 本周（${key}）数据已就绪：${state.lastSuccessAt ?? '?'}，${state.count ?? '?'} 本`)
    return
  }

  log(`开始抓取：period=${key}，上次成功=${state.periodKey ?? '无'} (${state.lastSuccessAt ?? '从未'})`)

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    log(`── fetch 第 ${attempt}/${MAX_ATTEMPTS} 次 ──`)
    const r = spawnSync(process.execPath, [FETCH], { cwd: PKG_DIR, stdio: 'inherit', timeout: 10 * 60_000 })

    if (r.error) {
      log(`fetch 启动失败：${r.error.message}`)
    } else if (r.status === 0) {
      const info = readSetInfo()
      const thursday = lastThursday()
      const msSinceThursday = Date.now() - thursday.getTime()
      const looksUnchanged = info && state.setHash === info.hash && msSinceThursday < STALE_WINDOW_MS

      if (looksUnchanged) {
        writeState({ lastCheckAt: nowText(), lastCheckHash: info.hash, lastCheckCount: info.count })
        log(`⚠️ 书目与上期完全相同（${info.count} 本），判断本期尚未更新；不标记完成，等下次触发再试。`)
        return
      }

      writeState({
        periodKey: key,
        fresh: true,
        setHash: info?.hash,
        lastSuccessAt: nowText(),
        lastExitCode: 0,
        count: info?.count,
      })
      log(`✅ 完成，已记录 period=${key}${info?.count ? `，${info.count} 本` : ''}`)
      return
    } else {
      log(`fetch 退出码 ${r.status}${r.signal ? ` signal=${r.signal}` : ''}`)
    }

    if (attempt < MAX_ATTEMPTS) {
      const wait = RETRY_DELAYS_MS[attempt - 1] ?? 180_000
      log(`${Math.round(wait / 1000)} 秒后重试…`)
      await sleep(wait)
    }
  }

  writeState({ lastFailureAt: nowText(), lastExitCode: 1 })
  log(`❌ 全部 ${MAX_ATTEMPTS} 次失败；下一次触发会继续补。`)
  process.exitCode = 1
}

main().catch((e) => {
  log(`FATAL ${e.stack || e.message}`)
  process.exitCode = 1
})
