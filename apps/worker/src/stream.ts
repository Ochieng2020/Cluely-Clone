import { streamMockAnswer } from '@rehearsal/assist-mock'
import { ASSIST_ERROR_MESSAGES, encodeAssistEvent } from '@rehearsal/shared'
import type { AssistEvent, AssistRequest } from '@rehearsal/shared'

const encoder = new TextEncoder()

export interface AssistOutput {
  events: AsyncGenerator<AssistEvent>
  cancel(): void
}

function encode(event: AssistEvent): Uint8Array {
  return encoder.encode(encodeAssistEvent(event))
}

export function openMock(request: AssistRequest, disconnect: AbortSignal): AssistOutput {
  const controller = new AbortController()
  const signal = AbortSignal.any([disconnect, controller.signal])
  return { events: streamMockAnswer(request, { speed: 'Fast', signal }), cancel: () => controller.abort() }
}

export function createResponseStream(
  request: AssistRequest,
  disconnect: AbortSignal,
  { events, cancel }: AssistOutput,
): ReadableStream<Uint8Array> {
  let finished = false

  return new ReadableStream<Uint8Array>({
    async pull(sink) {
      try {
        const next = await events.next()
        if (finished) return
        if (!next.done && !disconnect.aborted) {
          sink.enqueue(encode(next.value))
          if (next.value.type !== 'done' && next.value.type !== 'error') return
        }
      } catch {
        if (finished) return
        if (!disconnect.aborted) {
          sink.enqueue(encode({
            version: request.version,
            requestId: request.requestId,
            type: 'error',
            code: 'INTERNAL_ERROR',
            message: ASSIST_ERROR_MESSAGES.INTERNAL_ERROR,
            retryable: false,
          }))
        }
      }
      finished = true
      sink.close()
      cancel()
      await events.return(undefined)
    },
    async cancel() {
      finished = true
      cancel()
      await events.return(undefined)
    },
  }, { highWaterMark: 0 })
}
