import { afterEach, expect, it, vi } from 'vitest'
import { AssistErrorResponseSchema, PROVIDER_ERRORS, createAssistStreamValidator, decodeAssistSse } from '@rehearsal/shared'
import type { AssistEvent } from '@rehearsal/shared'
import worker from '../src/index'

const requestId = '550e8400-e29b-41d4-a716-446655440000'
const env = {
  ASSIST_TOKEN: 'fixture-worker-token',
  ASSIST_PROVIDER: 'openai',
  OPENAI_API_KEY: 'fixture-provider-key',
  OPENAI_MODEL: 'server-model-fixture',
  OPENAI_MAX_OUTPUT_TOKENS: '256',
  OPENAI_TIMEOUT_MS: '1000',
}
const history = [
  { role: 'user', content: 'Explain Two Sum.' },
  { role: 'assistant', content: 'Use a map to look up complements.' },
]

function post(signal?: AbortSignal, extra: Record<string, unknown> = {}) {
  return new Request('http://127.0.0.1:8787/assist', {
    method: 'POST',
    headers: { Authorization: 'Bearer fixture-worker-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestId, version: '1', question: 'What about duplicates?', history,
      mode: 'hint', language: 'Python', ...extra,
    }),
    signal,
  })
}

const delta = { type: 'response.output_text.delta', delta: 'Check the earlier value.' }
const completed = { type: 'response.completed', response: { status: 'completed' } }

function providerFragment(events: unknown[]): string {
  return events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join('')
}

function stubStream(events: unknown[]) {
  const upstream = vi.fn<typeof fetch>().mockResolvedValue(new Response(providerFragment(events), {
    headers: { 'Content-Type': 'text/event-stream' },
  }))
  vi.stubGlobal('fetch', upstream)
  return upstream
}

async function readEvents(response: Response): Promise<AssistEvent[]> {
  expect(response.status).toBe(200)
  if (!response.body) throw new Error('Expected a stream.')
  const lifecycle = createAssistStreamValidator(requestId)
  const events = []
  for await (const event of decodeAssistSse(response.body)) {
    lifecycle.accept(event)
    events.push(event)
  }
  lifecycle.finish()
  return events
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('sends trusted instructions, ordered history and one current turn using the server-selected model', async () => {
  const upstream = stubStream([
    { type: 'response.reasoning_text.delta', delta: 'internal fixture' },
    delta,
    { type: 'response.output_text.done', text: 'ignored item completion' },
    completed,
    { type: 'response.failed', response: { status: 'failed' } },
  ])
  const response = await worker.fetch(post(), env)
  expect(response.headers.get('X-Rehearsal-Provider')).toBe('openai')
  expect(await readEvents(response)).toEqual([
    { version: '1', requestId, type: 'start' },
    { version: '1', requestId, type: 'delta', text: delta.delta },
    { version: '1', requestId, type: 'done', finishReason: 'stop' },
  ])
  expect(upstream).toHaveBeenCalledOnce()
  const [url, options] = upstream.mock.calls[0]
  expect(String(url)).toBe('https://api.openai.com/v1/responses')
  const body = JSON.parse(String(options?.body))
  expect(body).toMatchObject({
    model: env.OPENAI_MODEL, stream: true, store: false, truncation: 'disabled', max_output_tokens: 256,
    input: [...history, { role: 'user', content: 'What about duplicates?' }],
  })
  expect(body.instructions).toContain('Python')
  expect(body.instructions).toContain('Leave the full solution')
  expect(body.instructions).not.toContain('What about duplicates?')
  expect(body.tools).toBeUndefined()
  expect(body.background).toBeUndefined()
})

it.each([
  { terminal: { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }, expected: { type: 'done', finishReason: 'length' } },
  { terminal: { type: 'response.incomplete', response: { incomplete_details: { reason: 'content_filter' } } }, expected: { type: 'error', ...PROVIDER_ERRORS.incomplete } },
  { terminal: { type: 'response.failed', response: { error: { code: 'server_error', message: 'private provider detail' } } }, expected: { type: 'error', ...PROVIDER_ERRORS.upstream } },
  { terminal: { type: 'response.output_text.done', text: 'just an item' }, expected: { type: 'error', ...PROVIDER_ERRORS.incomplete } },
])('keeps partial text and maps $terminal.type to one terminal event', async ({ terminal, expected }) => {
  stubStream([delta, terminal])
  const events = await readEvents(await worker.fetch(post(), env))
  expect(events.map((event) => event.type)).toEqual(['start', 'delta', expected.type])
  expect(events[1]).toMatchObject({ text: delta.delta })
  expect(events[2]).toMatchObject(expected)
})

it('reports an exhausted API credit balance from a named SSE error after HTTP 200', async () => {
  const wire = providerFragment([{ type: 'response.created', response: { status: 'in_progress' } }]) +
    'event: error\ndata: ' + JSON.stringify({
      type: 'error',
      error: { type: 'insufficient_quota', code: 'credit_balance_exhausted', message: 'Private provider detail.' },
    }) + '\n\n' +
    providerFragment([{ type: 'response.failed', response: { error: { code: 'credit_balance_exhausted' } } }])
  const upstream = vi.fn<typeof fetch>().mockResolvedValue(new Response(wire, {
    headers: { 'Content-Type': 'text/event-stream' },
  }))
  vi.stubGlobal('fetch', upstream)

  const events = await readEvents(await worker.fetch(post(), env))
  expect(events).toEqual([
    { version: '1', requestId, type: 'start' },
    { version: '1', requestId, type: 'error', ...PROVIDER_ERRORS.creditBalance },
  ])
  expect(upstream).toHaveBeenCalledOnce()
})

it.each([
  { status: 401, code: 'invalid_api_key', expected: PROVIDER_ERRORS.credentials, result: 500 },
  { status: 404, code: 'model_not_found', expected: PROVIDER_ERRORS.model, result: 500 },
  { status: 429, code: 'rate_limit_exceeded', expected: PROVIDER_ERRORS.rateLimit, result: 429 },
  { status: 429, code: 'insufficient_quota', expected: PROVIDER_ERRORS.quota, result: 502 },
  { status: 429, code: 'credit_balance_exhausted', expected: PROVIDER_ERRORS.creditBalance, result: 502 },
  { status: 503, code: 'server_error', expected: PROVIDER_ERRORS.upstream, result: 502 },
])('maps provider $code safely before streaming and makes a single upstream call', async ({ status, code, expected, result }) => {
  const upstream = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    error: { code, message: 'private fixture-provider-key and prompt details' },
  }, { status }))
  vi.stubGlobal('fetch', upstream)
  const response = await worker.fetch(post(), env)
  expect(response.status).toBe(result)
  const body = AssistErrorResponseSchema.parse(await response.json())
  expect(body).toEqual({ version: '1', requestId, error: expected })
  expect(upstream).toHaveBeenCalledOnce()
})

it('reports missing configuration and rejects images before touching OpenAI', async () => {
  const upstream = stubStream([delta, completed])
  const missing = await worker.fetch(post(), { ...env, OPENAI_API_KEY: undefined })
  expect(missing.status).toBe(500)
  expect((await missing.json()).error).toEqual(PROVIDER_ERRORS.configuration)
  const image = await worker.fetch(post(undefined, { image: { mediaType: 'image/png', data: 'iVBORw0KGgo=' } }), env)
  expect(image.status).toBe(400)
  expect((await image.json()).error).toEqual(PROVIDER_ERRORS.images)
  expect(upstream).not.toHaveBeenCalled()
})

it('reports network failures without falling back to mock answers', async () => {
  const upstream = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('private network detail'))
  vi.stubGlobal('fetch', upstream)
  const response = await worker.fetch(post(), env)
  expect(response.status).toBe(502)
  expect((await response.json()).error).toEqual(PROVIDER_ERRORS.upstream)
  expect(upstream).toHaveBeenCalledOnce()
})

function hangingProvider() {
  let upstreamSignal: AbortSignal | undefined
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    const signal = init?.signal
    if (!signal) throw new Error('Expected provider abort signal.')
    upstreamSignal = signal
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(providerFragment([delta])))
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } })
  }))
  return () => upstreamSignal?.aborted
}

it('aborts the SDK request at the total deadline and emits an SSE timeout after partial output', async () => {
  vi.useFakeTimers()
  const wasAborted = hangingProvider()
  const response = await worker.fetch(post(), env)
  if (!response.body) throw new Error('Expected a stream.')
  const events = decodeAssistSse(response.body)
  await expect(events.next()).resolves.toMatchObject({ value: { type: 'start' } })
  await expect(events.next()).resolves.toMatchObject({ value: { type: 'delta' } })
  const pending = events.next()
  await vi.advanceTimersByTimeAsync(1100)
  await expect(pending).resolves.toMatchObject({ value: { type: 'error', ...PROVIDER_ERRORS.timeout } })
  await expect(events.next()).resolves.toMatchObject({ done: true })
  expect(wasAborted()).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['reader', 'request'])('cleans up the upstream stream when the %s cancels', async (source) => {
  vi.useFakeTimers()
  const wasAborted = hangingProvider()
  const controller = new AbortController()
  const response = await worker.fetch(post(controller.signal), env)
  if (!response.body) throw new Error('Expected a stream.')
  const reader = response.body.getReader()
  await reader.read()
  await reader.read()
  const pending = reader.read()
  if (source === 'reader') await reader.cancel()
  else controller.abort()
  await expect(pending).resolves.toMatchObject({ done: true })
  expect(wasAborted()).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
  reader.releaseLock()
})
