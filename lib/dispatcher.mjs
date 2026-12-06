import fs from 'node:fs'
import path from 'node:path'

import { profileDirs, stamp } from './paths.mjs'

/**
 * 代码型补丁：每个补丁自带 apply(source) 转换函数。
 * 已含 marker 就跳过，否则备份后写回；任何一步失败只记录，不抛出。
 */
export function applyAll(patches, { home }) {
  const results = []
  const profiles = profileDirs(home)
  for (const patch of patches) {
    const files = []
    for (const prof of profiles) {
      const file = path.join(prof, 'node_modules', patch.target.package, patch.target.file)
      if (fs.existsSync(file)) files.push(file)
    }
    if (files.length === 0) {
      results.push({ id: patch.id, status: 'not-installed' })
      continue
    }
    for (const file of files) {
      try {
        const source = fs.readFileSync(file, 'utf8')
        if (source.includes(patch.marker)) {
          results.push({ id: patch.id, status: 'already', file })
          continue
        }
        const next = patch.apply(source)
        if (next === null || next === source) {
          results.push({ id: patch.id, status: 'already', file })
          continue
        }
        const backup = `${file}.bak-kit-${stamp()}`
        fs.copyFileSync(file, backup)
        fs.writeFileSync(file, next)
        results.push({ id: patch.id, status: 'applied', file, backup })
      } catch (error) {
        results.push({ id: patch.id, status: 'failed', file, error: String(error?.message ?? error) })
      }
    }
  }
  return results
}
