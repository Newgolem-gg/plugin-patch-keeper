// 记录一个改动，供装备包在插件更新后重新打上。
//
// 用法：
//   node record.mjs --package local-dream --file lib/tools.mjs \
//        --base /path/原版.mjs [--current /path/改过的.mjs] [--title "一句话说明"]
//
// 不给 --current 时用 profile 里当前安装的那份。会先自检：把补丁打在原版上
// 必须正好等于改过的版本，否则不记录。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { applyHunks, sha256 } from './records.mjs'
import { profileDirs } from './paths.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RECORDS = path.join(HERE, '..', 'patches', 'records')

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : fallback
}

const pkg = arg('package')
const rel = arg('file')
if (!pkg || !rel) {
  console.error('用法：node record.mjs --package <包名> --file <文件> --base <原版文件> [--current <改过的文件>] [--title "..."]')
  process.exit(2)
}

const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const basePath = arg('base')
if (!basePath) {
  console.error('缺少 --base（改动前的那份文件）')
  process.exit(2)
}
let currentPath = arg('current')
if (!currentPath) {
  for (const prof of profileDirs(home)) {
    const candidate = path.join(prof, 'node_modules', pkg, rel)
    if (fs.existsSync(candidate)) { currentPath = candidate; break }
  }
}
if (!currentPath || !fs.existsSync(currentPath)) {
  console.error('找不到当前文件，用 --current 指定')
  process.exit(2)
}

const base = fs.readFileSync(basePath, 'utf8').replace(/\r\n/g, '\n')
const current = fs.readFileSync(currentPath, 'utf8').replace(/\r\n/g, '\n')
if (base === current) {
  console.error('原版和改过的文件一样，没有可记录的改动')
  process.exit(1)
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-'))
const a = path.join(tmp, 'a')
const b = path.join(tmp, 'b')
fs.writeFileSync(a, base)
fs.writeFileSync(b, current)
let raw
try {
  raw = execFileSync('diff', ['-u', '--label', `a/${rel}`, '--label', `b/${rel}`, a, b], { encoding: 'utf8' })
} catch (error) {
  // diff 发现差异时返回 1，这是正常的
  if (error?.status !== 1) throw error
  raw = String(error.stdout ?? '')
}
fs.rmSync(tmp, { recursive: true, force: true })

const body = raw.split('\n').filter((line) => !line.startsWith('--- ') && !line.startsWith('+++ ')).join('\n')
const patchText = `--- a/${rel}\n+++ b/${rel}\n${body.startsWith('@@') ? body : body.slice(body.indexOf('@@'))}`

const check = applyHunks(base, patchText)
if (check.text !== current) {
  console.error('自检失败：补丁打在原版上和改过的版本对不上，没有记录')
  process.exit(1)
}

const slug = `${pkg.replace(/^@/, '').replace(/[\/\\]/g, '-')}-${rel.replace(/[\/\\]/g, '-')}`.replace(/\.m?js$/, '')
const id = arg('id', slug)
const record = {
  id,
  title: arg('title', `${pkg} 的 ${rel}`),
  target: { package: pkg, file: rel },
  baseHash: sha256(base),
  patchedHash: sha256(current),
  createdAt: new Date().toISOString(),
  patch: patchText,
}

fs.mkdirSync(RECORDS, { recursive: true })
const out = path.join(RECORDS, `${id}.json`)
fs.writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`)
console.log(`记录好了：${out}`)
console.log(`  目标：${pkg} / ${rel}`)
console.log(`  原版 ${record.baseHash.slice(0, 12)} → 改过 ${record.patchedHash.slice(0, 12)}`)
