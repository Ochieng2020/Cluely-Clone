import { publicAssistMessage } from '@rehearsal/shared'
import type { AssistEvent, AssistRequest } from '@rehearsal/shared'
import type { AssistBridge, AssistFailure, AssistPersistence, WorkerProvider } from '../../../common/assistBridge'
import type { Preferences } from './types'

const messages = {
  unavailable: 'Could not reach the local Worker. Run npm run dev:worker from the repository root.',
  configuration: 'The desktop token is missing or invalid. Run npm run setup:local, then restart the desktop.',
  interrupted: 'The connection to the local Worker ended before the response finished.',
  protocol: 'The local Worker sent an unexpected response. Check that the local Worker is running on port 8787.',
  cancelled: 'This request ended before it completed.',
  busy: 'The local Worker connection already has an active response for this window.',
} as const

export class WorkerAssistError extends Error {
  constructor(readonly failure: AssistFailure) {
    super(failure.kind === 'http'
      ? failure.code === 'UNAUTHORIZED'
        ? 'The local Worker rejected the token. Match the Worker and desktop token files, then restart both apps.'
        : publicAssistMessage(failure.code, failure.message)
      : messages[failure.kind])
    this.name = 'WorkerAssistError'
  }
}

function paceOutput(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, 36)
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

export async function* streamWorkerAnswer(
  request: AssistRequest,
  { signal, speed, sessionId, onProvider, onPersistence }: {
    signal: AbortSignal
    speed: Preferences['speed']
    sessionId?: string | null
    onProvider?: (provider: WorkerProvider | undefined) => void
    onPersistence?: (persistence: AssistPersistence) => void
  },
  bridge: AssistBridge = window.assist,
): AsyncGenerator<AssistEvent> {
  if (!bridge) {
    onPersistence?.({ saveFailed: true })
    throw new WorkerAssistError({ kind: 'unavailable' })
  }
  signal.throwIfAborted()

  let cancellation: Promise<void> | undefined
  const cancel = () => {
    cancellation ??= bridge.cancel(request.requestId).then((persistence) => {
      if (persistence) onPersistence?.(persistence)
    }).catch(() => onPersistence?.({ saveFailed: true }))
  }
  signal.addEventListener('abort', cancel, { once: true })
  let finished = false
  try {
    const opened = await bridge.start(request, sessionId).catch(() => {
      onPersistence?.({ saveFailed: true })
      throw new WorkerAssistError({ kind: 'unavailable' })
    })
    if (opened.type === 'failure') {
      finished = true
      onPersistence?.({ saveFailed: true })
      throw new WorkerAssistError(opened.failure)
    }
    onPersistence?.(opened.persistence)
    signal.throwIfAborted()

    while (true) {
      const next = await bridge.read(request.requestId)
      signal.throwIfAborted()
      if (next.persistence) onPersistence?.(next.persistence)
      if (next.type === 'closed') {
        finished = true
        return
      }
      if (next.type === 'failure') throw new WorkerAssistError(next.failure)
      if (next.event.type === 'start') onProvider?.(next.provider)
      yield next.event
      if (next.provider === 'mock' && speed === 'Normal' && next.event.type === 'delta') await paceOutput(signal)
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!finished) cancel()
    await cancellation
  }
}
