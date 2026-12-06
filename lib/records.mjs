// 通用补丁记录（record）：把「原版文件 → 改过的文件」的差异存成 unified diff，
// 连同两个版本的 sha256 一起记下来。启动时按哈希判断该跳、该打，还是该修。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

import { profileDirs, stamp } from './paths.mjs'

export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex')
}

export function parseHunks(patchText) {
  const lines = patchText.replace(/\r\n/g, '\n').split('\n')
  const hunks = []
  let cur = null
  for (const line of lines) {
    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
      if (!m) throw new Error(`看不明白的 hunk 头：${line}`)
      cur = { oldStart: Number(m[1]), ops: [] }
      hunks.push(cur)
      continue
    }
    if (!cur) continue
    if (line.startsWith('---') || line.startsWith('+++')) continue
    if (line.startsWith('\\')) continue
    const tag = line[0]
    if (tag === ' ') cur.ops.push({ kind: 'keep', text: line.slice(1) })
    else if (tag === '-') cur.ops.push({ kind: 'del', text: line.slice(1) })
    else if (tag === '+') cur.ops.push({ kind: 'add', text: line.slice(1) })
  }
  if (hunks.length === 0) throw new Error('补丁里没有 hunk')
  return hunks
}

/** 在目标行数组里找 hunk 期望匹配的位置；先按原位置找，再全文件搜索。 */
function locate(lines, hunk) {
  const expect = hunk.ops.filter((o) => o.kind !== 'add').map((o) => o.text)
  if (expect.length === 0) return { at: hunk.oldStart - 1 }
  const matchAt = (start) => {
    if (start < 0 || start + expect.length > lines.length) return false
    for (let i = 0; i < expect.length; i += 1) {
      if (lines[start + i] !== expect[i]) return false
    }
    return true
  }
  const guess = hunk.oldStart - 1
  if (matchAt(guess)) return { at: guess }
  const found = []
  for (let i = 0; i <= lines.length - expect.length; i += 1) {
    if (matchAt(i)) found.push(i)
    if (found.length > 8) break
  }
  if (found.length === 0) return null
  let best = found[0]
  for (const i of found) if (Math.abs(i - guess) < Math.abs(best - guess)) best = i
  return { at: best, moved: true }
}

/** 按 hunk 依次应用到文本；返回 { text, moved }，失败抛错。 */
export function applyHunks(source, patchText) {
  const hunks = parseHunks(patchText)
  let lines = source.replace(/\r\n/g, '\n').split('\n')
  let moved = 0
  for (const hunk of hunks) {
    const where = locate(lines, hunk)
    if (!where) throw new Error('找不到 hunk 对应的上下文')
    if (where.moved) moved += 1
    const consumed = hunk.ops.filter((o) => o.kind !== 'add').length
    const out = []
    out.push(...lines.slice(0, where.at))
    for (const op of hunk.ops) {
      if (op.kind === 'keep' || op.kind === 'add') out.push(op.text)
    }
    out.push(...lines.slice(where.at + consumed))
    lines = out
  }
  return { text: lines.join('\n'), moved }
}

export function loadRecords(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ ...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), recordFile: path.join(dir, f) }))
}

function readState(home) {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, 'plugin-patch-keeper', 'state.json'), 'utf8'))
  } catch {
    return {}
  }
}

function writeState(home, state) {
  const dir = path.join(home, 'plugin-patch-keeper')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 2))
}

/**
 * 逐条处理记录型补丁：
 *   already         文件就是我们处理过的样子
 *   applied         目标还是原版，干净地打上
 *   applied-on-new  上游改过文件、原位置对不上，但按上下文挪位仍打上了
 *   conflict        上游改得太多，打不上；保留上游版本，只记日志
 */
export function applyRecords(records, { home }) {
  const results = []
  const state = readState(home)
  const profiles = profileDirs(home)
  for (const rec of records) {
    const files = []
    for (const prof of profiles) {
      const file = path.join(prof, 'node_modules', rec.target.package, rec.target.file)
      if (fs.existsSync(file)) files.push(file)
    }
    if (files.length === 0) {
      results.push({ id: rec.id, status: 'not-installed' })
      continue
    }
    for (const file of files) {
      const key = `${rec.id}\u0000${file}`
      try {
        const source = fs.readFileSync(file, 'utf8')
        const current = sha256(source)
        if (current === state[key] || current === rec.patchedHash) {
          state[key] = current
          results.push({ id: rec.id, status: 'already', file })
          continue
        }
        let next
        try {
          next = applyHunks(source, rec.patch).text
        } catch (error) {
          results.push({ id: rec.id, status: 'conflict', file, error: String(error?.message ?? error) })
          continue
        }
        const status = current === rec.baseHash ? 'applied' : 'applied-on-new'
        const backup = `${file}.bak-kit-${stamp()}`
        fs.copyFileSync(file, backup)
        fs.writeFileSync(file, next)
        state[key] = sha256(next)
        results.push({ id: rec.id, status, file, backup })
      } catch (error) {
        results.push({ id: rec.id, status: 'failed', file, error: String(error?.message ?? error) })
      }
    }
  }
  writeState(home, state)
  return results
}
