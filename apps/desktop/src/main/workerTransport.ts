import {
  ASSIST_ERROR_HTTP_STATUS,
  ASSIST_ERROR_MESSAGES,
  ASSIST_LIMITS,
  ASSIST_SSE_CONTENT_TYPE,
  AssistErrorResponseSchema,
  AssistStreamError,
  createAssistStreamValidator,
  decodeAssistSse,
  mediaType,
  publicAssistMessage,
  readBoundedJson,
} from '@rehearsal/shared'
import type { AssistEvent, AssistRequest } from '@rehearsal/shared'
import type { AssistFailure, AssistFailureResult, WorkerProvider } from '../common/assistBridge'

const workerOrigin = 'http://127.0.0.1:8787'
const assistEndpoint = workerOrigin + '/assist'
const maxErrorBodyBytes = 16 * 1024

export function assistFailure(kind: Exclude<AssistFailure['kind'], 'http'>): AssistFailureResult {
  return { type: 'failure', failure: { kind } }
}

async function* validatedEvents(body: ReadableStream<Uint8Array>, requestId: string): AsyncGenerator<AssistEvent> {
  const validator = createAssistStreamValidator(requestId)
  for await (const event of decodeAssistSse(body)) {
    validator.accept(event)
    yield event
  }
  validator.finish()
}

async function readHttpError(response: Response, requestId: string): Promise<AssistFailureResult> {
  if (mediaType(response.headers.get('Content-Type')) !== 'application/json') {
    void response.body?.cancel().catch(() => {})
    return assistFailure('protocol')
  }
  const body = await readBoundedJson(response.body, maxErrorBodyBytes, response.headers.get('Content-Length'))
  if (body.type !== 'ok') return assistFailure('protocol')

  const parsed = AssistErrorResponseSchema.safeParse(body.value)
  if (!parsed.success || (parsed.data.requestId && parsed.data.requestId !== requestId) ||
    ASSIST_ERROR_HTTP_STATUS[parsed.data.error.code] !== response.status) {
    return assistFailure('protocol')
  }
  const { code, message } = parsed.data.error
  const publicMessage = publicAssistMessage(code, message)
  return {
    type: 'failure',
    failure: { kind: 'http', code, ...(publicMessage === ASSIST_ERROR_MESSAGES[code] ? {} : { message: publicMessage }) },
  }
}

function provider(value: unknown): WorkerProvider | undefined {
  return value === 'mock' || value === 'openai' || value === 'gemini' ? value : undefined
}

export async function workerStatus(): Promise<WorkerProvider | undefined> {
  try {
    const response = await fetch(workerOrigin + '/health', { redirect: 'manual', signal: AbortSignal.timeout(2000) })
    if (!response.ok || mediaType(response.headers.get('Content-Type')) !== 'application/json') {
      void response.body?.cancel().catch(() => {})
      return undefined
    }
    const body = await readBoundedJson(response.body, 1024, response.headers.get('Content-Length'))
    if (body.type === 'ok' && body.value && typeof body.value === 'object' &&
      'status' in body.value && body.value.status === 'ok' && 'implementation' in body.value) {
      return provider(body.value.implementation)
    }
  } catch {
    return undefined
  }
}

export async function openWorkerAssist(
  request: AssistRequest,
  token: string | undefined,
  signal: AbortSignal,
  send: typeof fetch = fetch,
): Promise<{ type: 'ready'; events: AsyncGenerator<AssistEvent>; provider?: WorkerProvider } | AssistFailureResult> {
  if (!token) return assistFailure('configuration')
  const body = JSON.stringify(request)
  if (Buffer.byteLength(body, 'utf8') > ASSIST_LIMITS.httpBodyBytes) {
    return { type: 'failure', failure: { kind: 'http', code: 'PAYLOAD_TOO_LARGE' } }
  }

  let response: Response
  try {
    response = await send(assistEndpoint, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json; charset=utf-8',
        Accept: ASSIST_SSE_CONTENT_TYPE,
      },
      body,
      redirect: 'manual',
      signal,
    })
  } catch {
    return assistFailure(signal.aborted ? 'cancelled' : 'unavailable')
  }

  if (!response.ok) return readHttpError(response, request.requestId)
  if (response.status !== 200 || !response.body || mediaType(response.headers.get('Content-Type')) !== 'text/event-stream') {
    void response.body?.cancel().catch(() => {})
    return assistFailure('protocol')
  }
  return { type: 'ready', events: validatedEvents(response.body, request.requestId), provider: provider(response.headers.get('X-Rehearsal-Provider')) }
}

export function failedWorkerStream(error: unknown): AssistFailureResult {
  if (error instanceof AssistStreamError && error.kind !== 'interrupted') return assistFailure('protocol')
  return assistFailure('interrupted')
}
