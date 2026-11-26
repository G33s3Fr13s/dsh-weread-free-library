#!/usr/bin/env node
/**
 * 微信读书登录（二维码扫码）→ 保存登录态到
 *   ${WEREAD_CREDENTIALS:-%USERPROFILE%\.config\weread\credentials.eink.json}
 *
 * 仅当 accessToken 过期且 refreshToken 也失效时（换设备 / 长期不用 / 账号异常）才需要跑。
 * 模拟微信读书墨水屏客户端（BOOX）登录流程：
 *   1. GET  https://i.weread.qq.com/wxticket?nonceStr=weread
 *   2. GET  https://open.weixin.qq.com/connect/sdk/qrconnect
 *   3. 轮询 https://long.open.weixin.qq.com/connect/l/qrconnect 等扫码确认
 *   4. POST https://i.weread.qq.com/login 换 accessToken/refreshToken
 *
 * 用法：node scripts/login.mjs [--png]
 */

import { createHash, randomInt } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PKG_DIR = path.dirname(__dirname)
const OUT_DIR = path.join(PKG_DIR, 'out')
const CRED_PATH = process.env.WEREAD_CREDENTIALS
  || path.join(os.homedir(), '.config', 'weread', 'credentials.eink.json')

const UA = 'WeRead/2.1.2 WRBrand/Onyx wr_eink Dalvik/2.1.0 (Linux; U; Android 11; BOOX Build/onyx)'
const VH = {
  baseapi: '30',
  appver: '2.1.2.10245900',
  basever: '2.1.2.10245900',
  osver: '11',
  channelId: '900',
  'User-Agent': UA,
}
const WX_APPID = 'wxab9b71ad2b90ff34'
const SCOPE = 'snsapi_userinfo,snsapi_timeline,snsapi_friend'

async function getJson(url, init = {}) {
  const res = await fetch(url, init)
  const text = await res.text()
  let j
  try { j = JSON.parse(text) } catch { throw new Error(`非 JSON：HTTP ${res.status} ${text.slice(0, 200)}`) }
  return { res, j }
}

function newDeviceId() {
  const n = BigInt.asUintN(63, Buffer.from(crypto.getRandomValues(new Uint8Array(8))).readBigUInt64BE())
  return `eink${n.toString().padStart(19, '0')}`
}

async function requestQr() {
  const { j: ticket } = await getJson('https://i.weread.qq.com/wxticket?nonceStr=weread', { headers: VH })
  if (typeof ticket.signature !== 'string' || ticket.timeStamp === undefined) {
    throw new Error(`拿不到二维码签名：${JSON.stringify(ticket)}`)
  }
  const u = new URL('https://open.weixin.qq.com/connect/sdk/qrconnect')
  u.search = new URLSearchParams({
    appid: WX_APPID,
    noncestr: 'weread',
    timestamp: String(ticket.timeStamp),
    scope: SCOPE,
    signature: ticket.signature,
  }).toString()
  const { j: qr } = await getJson(u, { headers: { 'User-Agent': UA } })
  if (qr.errcode !== 0 || !qr.uuid) throw new Error(`二维码请求失败：${JSON.stringify(qr)}`)
  return { uuid: qr.uuid, confirmUrl: `https://open.weixin.qq.com/connect/confirm?uuid=${encodeURIComponent(qr.uuid)}` }
}

async function pollCode(uuid, deadlineMs = 5 * 60_000) {
  const deadline = Date.now() + deadlineMs
  let last
  for (;;) {
    if (Date.now() > deadline) throw new Error('二维码已过期，请重新运行 login.mjs')
    const u = new URL('https://long.open.weixin.qq.com/connect/l/qrconnect')
    u.searchParams.set('f', 'json')
    u.searchParams.set('uuid', uuid)
    if (last !== undefined) u.searchParams.set('last', String(last))
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 65_000)
    let j
    try {
      const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal })
      j = JSON.parse(await res.text())
    } catch {
      clearTimeout(timer)
      continue
    }
    clearTimeout(timer)
    const code = Number(j.wx_errcode)
    if (code === 405) {
      if (!j.wx_code) throw new Error('微信确认了但没有返回 code')
      return j.wx_code
    }
    if (code === 404) process.stdout.write('已扫码，等待手机上确认…\n')
    else if (code === 402) throw new Error('二维码已过期，请重新运行 login.mjs')
    else if (code === 403) throw new Error('手机上拒绝了登录')
    else if (code !== 408) throw new Error(`未知扫码状态：${JSON.stringify(j)}`)
    last = code
    await new Promise(r => setTimeout(r, 800))
  }
}

async function exchange(wxCode, deviceId) {
  const timestamp = Date.now()
  const random = randomInt(1000)
  const body = {
    appFirstInstall: 1,
    code: wxCode,
    deviceId,
    deviceName: 'BOOX',
    installId: `eink${Array.from({ length: 26 }, () => randomInt(10)).join('')}`,
    isAutoLogout: 0,
    isFromQrcode: 1,
    random,
    signature: createHash('sha256').update(`${timestamp}${deviceId}${random}`).digest('hex'),
    timestamp,
    trackId: '',
    deviceType: 3,
  }
  const { res, j } = await getJson('https://i.weread.qq.com/login', {
    method: 'POST',
    headers: { ...VH, 'content-type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(body),
  })
  if (!res.ok || typeof j.accessToken !== 'string' || typeof j.refreshToken !== 'string') {
    throw new Error(`登录失败：HTTP ${res.status} ${JSON.stringify(j)}`)
  }
  return {
    vid: String(j.vid),
    accessToken: j.accessToken,
    refreshToken: j.refreshToken,
    deviceId,
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  console.log('申请二维码…')
  const { uuid, confirmUrl } = await requestQr()
  const pngPath = path.join(OUT_DIR, 'login-qr.png')
  let qrOk = false
  try {
    const QR = (await import('qrcode')).default
    await QR.toFile(pngPath, confirmUrl, { width: 480, margin: 2 })
    qrOk = true
    console.log(`二维码图片：${pngPath}`)
  } catch {
    // 没装 qrcode 就只打印链接
  }
  if (!qrOk || !process.argv.includes('--png')) {
    try {
      const { default: qrcode } = await import('qrcode-terminal')
      await new Promise(resolve => qrcode.generate(confirmUrl, { small: true }, resolve))
    } catch { /* ignore */ }
  }
  console.log(`或手动打开：${confirmUrl}`)
  console.log('请用微信扫一扫（手机微信，不是微信读书 App 内的扫码）…')

  const wxCode = await pollCode(uuid)
  const creds = await exchange(wxCode, newDeviceId())
  fs.mkdirSync(path.dirname(CRED_PATH), { recursive: true })
  fs.writeFileSync(CRED_PATH, JSON.stringify(creds, null, 2) + '\n', 'utf8')
  console.log('登录成功。')
  console.log(`已保存：${CRED_PATH}`)
  console.log('提醒：登录态文件含敏感 token，请勿提交到任何仓库。')
}

main().catch(e => {
  console.error(`失败：${e.message}`)
  process.exitCode = 1
})
