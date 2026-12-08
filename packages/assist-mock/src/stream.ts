import { ASSIST_ERROR_MESSAGES } from '@rehearsal/shared'
import type { AssistEvent, AssistRequest } from '@rehearsal/shared'
import { getFixture } from './fixtures'

function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()

    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)

    function onAbort() {
      clearTimeout(timer)
      reject(signal.reason)
    }

    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export async function* streamMockAnswer(
  request: AssistRequest,
  { speed, signal }: { speed: 'Normal' | 'Fast'; signal: AbortSignal },
): AsyncGenerator<AssistEvent> {
  const timing = speed === 'Fast' ? { initial: 190, chunk: 12 } : { initial: 680, chunk: 48 }
  const fields = { version: request.version, requestId: request.requestId }
  signal.throwIfAborted()
  yield { ...fields, type: 'start' }

  try {
    await delay(timing.initial, signal)
    const chunks = getFixture(request).match(/[\s\S]{1,24}/gu) ?? []
    for (const text of chunks) {
      await delay(timing.chunk, signal)
      signal.throwIfAborted()
      yield { ...fields, type: 'delta', text }
    }
    signal.throwIfAborted()
    yield { ...fields, type: 'done', finishReason: 'stop' }
  } catch {
    signal.throwIfAborted()
    yield {
      ...fields,
      type: 'error',
      code: 'INTERNAL_ERROR',
      message: ASSIST_ERROR_MESSAGES.INTERNAL_ERROR,
      retryable: false,
    }
  }
}
