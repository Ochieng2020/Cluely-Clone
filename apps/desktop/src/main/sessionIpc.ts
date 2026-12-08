import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { AssistRequestSchema } from '@rehearsal/shared'
import { sessionChannels, sessionTitleLimit } from '../common/sessionBridge'
import type { SessionResult } from '../common/sessionBridge'
import type { SessionStore } from './sessionStore'

const invalid = { type: 'failure', reason: 'invalid' } as const
const unavailable = { type: 'failure', reason: 'unavailable' } as const

export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && AssistRequestSchema.shape.requestId.safeParse(value).success
}

export function registerSessionIpc(store: SessionStore | undefined, isTrusted: (event: IpcMainInvokeEvent) => boolean) {
  function run<T>(operation: (store: SessionStore) => T | undefined): SessionResult<T> {
    if (!store) return unavailable
    try {
      const value = operation(store)
      if (value === undefined) return { type: 'failure', reason: 'not-found' }
      return { type: 'ok', value }
    } catch {
      return unavailable
    }
  }

  ipcMain.handle(sessionChannels.list, (event) => isTrusted(event) ? run((db) => db.list()) : invalid)
  ipcMain.handle(sessionChannels.load, (event, id: unknown) =>
    isTrusted(event) && isSessionId(id) ? run((db) => db.load(id)) : invalid,
  )
  ipcMain.handle(sessionChannels.rename, (event, id: unknown, name: unknown) => {
    if (!isTrusted(event) || !isSessionId(id) || typeof name !== 'string') return invalid
    const title = name.trim()
    if (!title || title.length > sessionTitleLimit || /[\u0000-\u001f\u007f]/u.test(title)) return invalid
    return run((db) => db.rename(id, title))
  })
  ipcMain.handle(sessionChannels.delete, (event, id: unknown) =>
    isTrusted(event) && isSessionId(id) ? run((db) => db.delete(id) ? true as const : undefined) : invalid,
  )
}
