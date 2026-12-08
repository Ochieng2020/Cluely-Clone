import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { AssistRequestSchema } from '@rehearsal/shared'
import type { AssistEvent, AssistRequest } from '@rehearsal/shared'
import { assistChannels } from '../common/assistBridge'
import type { AssistPersistence, AssistReadResult, AssistStartResult, WorkerProvider } from '../common/assistBridge'
import type { FinishedTurnStatus } from '../common/sessionBridge'
import { isSessionId } from './sessionIpc'
import { SessionRecording } from './sessionRecording'
import type { SessionStore } from './sessionStore'
import { assistFailure, failedWorkerStream, openWorkerAssist, workerStatus } from './workerTransport'

interface ActiveAssist {
  id: string
  controller: AbortController
  input?: AssistRequest
  events?: AsyncGenerator<AssistEvent>
  provider?: WorkerProvider
  outcome: FinishedTurnStatus
  recording: SessionRecording
  reading: boolean
}

export function registerAssistIpc(token: string | undefined, store: SessionStore | undefined) {
  const windows = new Map<number, { contents: WebContents; url: string }>()
  const active = new Map<number, ActiveAssist>()

  function isTrusted(event: IpcMainInvokeEvent): boolean {
    const registered = windows.get(event.sender.id)
    const frame = event.senderFrame
    return Boolean(registered && registered.contents === event.sender &&
      frame && frame === event.sender.mainFrame && frame.url === registered.url)
  }

  function close(windowId: number, request: ActiveAssist, status: FinishedTurnStatus): AssistPersistence | undefined {
    if (active.get(windowId) !== request) return undefined
    active.delete(windowId)
    request.controller.abort()
    void request.events?.return(undefined).catch(() => {})
    request.recording.finish(status)
    return { saveFailed: request.recording.saveFailed }
  }

  ipcMain.handle(assistChannels.start, (event, payload: unknown, sessionId: unknown): AssistStartResult => {
    if (!isTrusted(event) || (sessionId !== undefined && sessionId !== null && !isSessionId(sessionId))) {
      return assistFailure('protocol')
    }
    const windowId = event.sender.id
    if (active.has(windowId)) return assistFailure('busy')
    const parsed = AssistRequestSchema.safeParse(payload)
    if (!parsed.success) return assistFailure('protocol')

    const input = parsed.data
    const recording = new SessionRecording(store, sessionId, input.requestId, input.question, Boolean(input.image))
    const request: ActiveAssist = {
      id: input.requestId, input, recording, controller: new AbortController(), reading: false, outcome: 'interrupted',
    }
    active.set(windowId, request)
    return { type: 'ready', persistence: { session: recording.session, saveFailed: recording.saveFailed } }
  })

  ipcMain.handle(assistChannels.read, async (event, requestId: unknown): Promise<AssistReadResult> => {
    if (!isTrusted(event)) return assistFailure('protocol')
    const windowId = event.sender.id
    const request = active.get(windowId)
    if (!request || request.id !== requestId) return assistFailure('cancelled')
    if (request.reading) return assistFailure('busy')

    request.reading = true
    try {
      // Open the Worker only after the renderer receives the initial save status.
      if (request.input) {
        const input = request.input
        request.input = undefined
        const opened = await openWorkerAssist(input, token, request.controller.signal)
        if (active.get(windowId) !== request) {
          if (opened.type === 'ready') void opened.events.return(undefined).catch(() => {})
          return assistFailure('cancelled')
        }
        if (opened.type === 'failure') {
          const persistence = close(windowId, request, opened.failure.kind === 'interrupted' ? 'interrupted' : 'error')
          return { ...opened, persistence }
        }
        request.events = opened.events
        request.provider = opened.provider
      }
      if (!request.events) throw new Error('Missing Worker stream.')
      const next = await request.events.next()
      if (active.get(windowId) !== request) return assistFailure('cancelled')
      if (next.done) return { type: 'closed', persistence: close(windowId, request, request.outcome) }

      const output = next.value
      if (output.type === 'delta') request.recording.append(output.text)
      if (output.type === 'done') request.outcome = output.finishReason === 'length' ? 'limited' : 'completed'
      if (output.type === 'error') request.outcome = 'error'
      return {
        type: 'event', event: output, provider: request.provider,
        persistence: request.recording.saveFailed ? { saveFailed: true } : undefined,
      }
    } catch (error) {
      if (active.get(windowId) !== request) return assistFailure('cancelled')
      const failure = failedWorkerStream(error)
      const persistence = close(windowId, request, failure.failure.kind === 'interrupted' ? 'interrupted' : 'error')
      return { ...failure, persistence }
    } finally {
      request.reading = false
    }
  })

  ipcMain.handle(assistChannels.cancel, (event, requestId: unknown) => {
    if (!isTrusted(event)) return
    const windowId = event.sender.id
    const request = active.get(windowId)
    if (request && request.id === requestId) return close(windowId, request, 'stopped')
  })

  ipcMain.handle(assistChannels.status, (event) => isTrusted(event) ? workerStatus() : undefined)

  function trustWindow(contents: WebContents, url: string) {
    const windowId = contents.id
    windows.set(windowId, { contents, url })
    const abortCurrent = () => {
      const request = active.get(windowId)
      if (request) close(windowId, request, 'interrupted')
    }
    contents.on('render-process-gone', abortCurrent)
    contents.once('destroyed', () => {
      abortCurrent()
      windows.delete(windowId)
    })
  }

  return {
    isTrusted,
    trustWindow,
    shutdown() {
      for (const [windowId, request] of active) close(windowId, request, 'interrupted')
    },
  }
}
