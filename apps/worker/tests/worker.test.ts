import { afterEach, expect, it, vi } from 'vitest'
import {
  ASSIST_LIMITS,
  ASSIST_SSE_CONTENT_TYPE,
  AssistErrorResponseSchema,
  createAssistStreamValidator,
  decodeAssistSse,
} from '@rehearsal/shared'
import worker from '../src/index'

const env = { ASSIST_TOKEN: 'fixture-token' }
const requestId = '550e8400-e29b-41d4-a716-446655440000'
const requestBody = {
  version: '1',
  requestId,
  question: 'Explain Two Sum.',
  mode: 'explanation',
  language: 'TypeScript',
  history: [],
}

function post(
  body: BodyInit,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + env.ASSIST_TOKEN,
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
    duplex: 'half',
    body,
    signal,
  }
  return new Request('http://127.0.0.1:8787/assist', init)
}

async function errorBody(response: Response) {
  return AssistErrorResponseSchema.parse(await response.json())
}

afterEach(() => vi.useRealTimers())

it('serves public health and reports missing routes and unsupported methods', async () => {
  const health = await worker.fetch(new Request('http://127.0.0.1:8787/health'), {})
  expect(health.status).toBe(200)
  await expect(health.json()).resolves.toEqual({ status: 'ok', implementation: 'mock' })
  const wrongMethod = await worker.fetch(new Request('http://127.0.0.1:8787/assist'), {})
  expect(wrongMethod.status).toBe(405)
  expect(wrongMethod.headers.get('Allow')).toBe('POST')
  const unknown = await worker.fetch(new Request('http://127.0.0.1:8787/missing'), {})
  expect(unknown.status).toBe(404)
})

it.each([
  { authorization: undefined, bindings: env },
  { authorization: 'Basic fixture-token', bindings: env },
  { authorization: 'Bearer incorrect-fixture', bindings: env },
  { authorization: 'Bearer fixture-token', bindings: {} },
  { authorization: 'Bearer fixture-token', bindings: { ASSIST_TOKEN: '' } },
])('rejects unauthorized requests before pulling any body bytes', async ({ authorization, bindings }) => {
  const pull = vi.fn()
  const body = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 })
  const request = post(body)
  if (authorization) request.headers.set('Authorization', authorization)
  else request.headers.delete('Authorization')

  const response = await worker.fetch(request, bindings)
  expect(response.status).toBe(401)
  expect((await errorBody(response)).error.code).toBe('UNAUTHORIZED')
  expect(pull).not.toHaveBeenCalled()
})

it('rejects unsupported media types and invalid JSON', async () => {
  const type = await worker.fetch(post('{}', { 'Content-Type': 'text/plain' }), env)
  expect(type.status).toBe(400)
  expect((await errorBody(type)).error.code).toBe('INVALID_REQUEST')

  const syntax = await worker.fetch(post('{"malformed":'), env)
  expect(syntax.status).toBe(400)
  expect((await errorBody(syntax)).error.code).toBe('INVALID_REQUEST')
})

it('returns a safe schema failure and only includes a valid request ID', async () => {
  const response = await worker.fetch(post(JSON.stringify({ ...requestBody, question: '' })), env)
  expect(response.status).toBe(400)
  expect(await errorBody(response)).toEqual({
    version: '1',
    requestId,
    error: { code: 'INVALID_REQUEST', message: 'The assist request is invalid.', retryable: false },
  })
  const invalidId = await worker.fetch(post(JSON.stringify({ ...requestBody, requestId: 'invalid' })), env)
  expect((await errorBody(invalidId)).requestId).toBeUndefined()
})

it('rejects an oversized announced length before reading the body', async () => {
  const pull = vi.fn()
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 })
  const response = await worker.fetch(post(body, { 'Content-Length': String(ASSIST_LIMITS.httpBodyBytes + 1) }), env)
  expect(response.status).toBe(413)
  expect((await errorBody(response)).error.code).toBe('PAYLOAD_TOO_LARGE')
  expect(pull).not.toHaveBeenCalled()
  expect(cancel).toHaveBeenCalledOnce()
})

it.each([undefined, '1'])('counts bytes with Content-Length %s and cancels the oversized stream', async (length) => {
  const megabyte = new Uint8Array(1024 * 1024).fill(32)
  const pull = vi.fn((sink: ReadableStreamDefaultController<Uint8Array>) => sink.enqueue(megabyte))
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 })
  const response = await worker.fetch(post(body, length ? { 'Content-Length': length } : {}), env)
  expect(response.status).toBe(413)
  expect((await errorBody(response)).error.code).toBe('PAYLOAD_TOO_LARGE')
  expect(pull).toHaveBeenCalledTimes(16)
  expect(cancel).toHaveBeenCalledOnce()
})

it('emits start, incremental deltas, and a matching done event through the SSE encoder', async () => {
  const response = await worker.fetch(post(JSON.stringify(requestBody)), env)
  expect(response.status).toBe(200)
  expect(response.headers.get('Content-Type')).toBe(ASSIST_SSE_CONTENT_TYPE)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  if (!response.body) throw new Error('Expected a response stream.')

  vi.useFakeTimers()
  const body = response.body
  const consume = (async () => {
    const lifecycle = createAssistStreamValidator(requestId)
    const types: string[] = []
    let answer = ''
    for await (const event of decodeAssistSse(body)) {
      lifecycle.accept(event)
      types.push(event.type)
      if (event.type === 'delta') answer += event.text
    }
    return { types, answer, terminal: lifecycle.finish() }
  })()
  await vi.advanceTimersByTimeAsync(10_000)
  const result = await consume
  expect(result.types[0]).toBe('start')
  expect(result.types.slice(1, -1).length).toBeGreaterThan(1)
  expect(result.types.slice(1, -1).every((type) => type === 'delta')).toBe(true)
  expect(result.answer).toContain('### Two Sum')
  expect(result.terminal).toMatchObject({ type: 'done', requestId, finishReason: 'stop' })
})

it.each(['reader', 'request'])('clears pending mock timers when the %s cancels', async (source) => {
  const controller = new AbortController()
  const response = await worker.fetch(post(JSON.stringify(requestBody), {}, controller.signal), env)
  if (!response.body) throw new Error('Expected a response stream.')
  const reader = response.body.getReader()
  vi.useFakeTimers()
  await reader.read()
  expect(vi.getTimerCount()).toBe(0)

  const pending = reader.read()
  await vi.advanceTimersByTimeAsync(1)
  expect(vi.getTimerCount()).toBe(1)
  if (source === 'reader') await reader.cancel()
  else controller.abort()

  await expect(pending).resolves.toMatchObject({ done: true })
  expect(vi.getTimerCount()).toBe(0)
  reader.releaseLock()
})
