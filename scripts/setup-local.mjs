import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const files = [
  new URL('../apps/worker/.dev.vars', import.meta.url),
  new URL('../apps/desktop/.assist.env', import.meta.url),
]

try {
  const existing = files.filter((file) => existsSync(file))
  const tokens = existing.map((file) => parseEnv(readFileSync(file, 'utf8')).ASSIST_TOKEN)
  if (tokens.some((token) => !token || !/^[\w.~+/=-]+$/.test(token)) || new Set(tokens).size > 1) {
    throw new Error('Existing token files must contain the same valid ASSIST_TOKEN.')
  }

  const token = tokens[0] ?? randomBytes(32).toString('hex')
  for (const file of files) {
    if (!existsSync(file)) writeFileSync(file, 'ASSIST_TOKEN=' + token + '\n', { flag: 'wx', mode: 0o600 })
  }
  console.log('Local Worker and desktop token files are ready.')
} catch {
  console.error('Could not prepare local token files. Check their permissions and matching ASSIST_TOKEN entries.')
  process.exitCode = 1
}
