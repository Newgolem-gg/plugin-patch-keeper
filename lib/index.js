// 插件补丁保管员（plugin-patch-keeper）
//
// 集中存放主人和机器人对第三方插件做的小改动，聊天机器人用到的插件都归这里管。
// 两种补丁：
//   1. 代码型（patches/*.mjs）：自带 apply(source) 转换函数，靠 marker 判断是否已打
//   2. 记录型（patches/records/*.json）：原版与改过版本的 unified diff + 两个 sha256，
//      靠哈希判断该跳过、该打，还是上游改过了需要挪位
// 启动时逐条核对，插件更新把文件覆盖掉后会重新打上。失败只记日志，不影响启动。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { applyAll } from './dispatcher.mjs'
import { applyRecords, loadRecords } from './records.mjs'

export const name = 'plugin-patch-keeper'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RECORDS_DIR = path.join(HERE, '..', 'patches', 'records')

// 公开版本不带任何补丁：装上去不会改动任何已安装插件。
// 要加自己的补丁，把模块 import 进来放进这个数组；记录型的放进 patches/records/。
const PATCHES = []

function resolveHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

function logLine(home, record) {
  try {
    const dir = path.join(home, 'plugin-patch-keeper')
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(path.join(dir, 'kit.log'), `${JSON.stringify(record)}\n`)
  } catch {
    // 日志写不了不影响打补丁
  }
}

export function apply(ctx) {
  const home = resolveHome()
  const at = new Date().toISOString()
  try {
    const results = [...applyAll(PATCHES, { home }), ...applyRecords(loadRecords(RECORDS_DIR), { home })]
    logLine(home, { at, pid: process.pid, results })
    const changed = results.filter((r) => r.status === 'applied' || r.status === 'applied-on-new')
    const conflicts = results.filter((r) => r.status === 'conflict')
    const failed = results.filter((r) => r.status === 'failed')
    if (changed.length > 0) ctx.logger?.info?.(`plugin-patch-keeper: 打了 ${changed.length} 处补丁`)
    for (const item of conflicts) ctx.logger?.warn?.(`plugin-patch-keeper: ${item.id} 与上游冲突，保留上游版本，需要人工看一眼`)
    for (const item of failed) ctx.logger?.warn?.(`plugin-patch-keeper: ${item.id} 打补丁失败：${item.error}`)
  } catch (error) {
    logLine(home, { at, pid: process.pid, error: String(error?.message ?? error) })
    ctx.logger?.warn?.(`plugin-patch-keeper: 启动时出错：${error?.message ?? error}`)
  }
}
