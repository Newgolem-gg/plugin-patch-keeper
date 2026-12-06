// 手动把装备包里的补丁全部打一遍（不重启引擎也能用）。
// 用法：node lib/apply-now.mjs
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { applyAll } from './dispatcher.mjs'
import { applyRecords, loadRecords } from './records.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')

const results = [
  ...applyAll([], { home }),
  ...applyRecords(loadRecords(path.join(HERE, '..', 'patches', 'records')), { home }),
]
for (const r of results) console.log(JSON.stringify(r))
