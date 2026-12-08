import { createServer, preview } from 'electron-vite'

// Some IDE terminals set this on child processes. This launcher opens a desktop window.
delete process.env.ELECTRON_RUN_AS_NODE

const mode = process.argv[2]
if (mode === 'dev') {
  await createServer({}, {})
} else if (mode === 'preview') {
  await preview({}, { skipBuild: true })
} else {
  throw new Error('Expected the dev or preview launch mode.')
}
