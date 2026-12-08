import { afterEach, expect, it, vi } from 'vitest'
import { AssistErrorResponseSchema, decodeAssistSse, PROVIDER_ERRORS } from '@rehearsal/shared'
import worker from '../src/index'

const env = {
  ASSIST_PROVIDER: 'gemini',
  ASSIST_TOKEN: 'test-bearer',
  GEMINI_API_KEY: 'test-gemini-key',
  GEMINI_TIMEOUT_MS: '1000',
}
const requestId = '550e8400-e29b-41d4-a716-446655440000'
const history = [
  { role: 'user', content: 'What is a hash map?' },
  { role: 'assistant', content: 'It maps keys to values.' },
]
function post(signal?: AbortSignal, fields: Record<string, unknown> = {}) {
  return new Request('http://127.0.0.1:8787/assist', {
    method: 'POST',
    headers: { Authorization: 'Bearer test-bearer', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: '1', requestId, question: 'Give a hint for Two Sum.', language: 'Python',
      mode: 'hint', history, ...fields,
    }),
    signal,
  })
}

function candidate(parts: { text: string; thought?: boolean }[], finishReason?: string) {
  return { candidates: [{ content: { role: 'model', parts }, finishReason }] }
}

function mockGemini(...chunks: unknown[]) {
  const wire = chunks.map((chunk) => 'data: ' + JSON.stringify(chunk) + '\r\n\r\n').join('')
  const stub = vi.fn<typeof fetch>().mockResolvedValue(new Response(wire, {
    headers: { 'Content-Type': 'text/event-stream' },
  }))
  vi.stubGlobal('fetch', stub)
  return stub
}

async function collect(response: Response) {
  expect(response.status).toBe(200)
  expect(response.headers.get('X-Rehearsal-Provider')).toBe('gemini')
  if (!response.body) throw new Error('Expected a stream.')
  const events = []
  for await (const event of decodeAssistSse(response.body)) events.push(event)
  return events
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('sends the key in a header, preserves history, and streams visible text with the original request ID', async () => {
  const upstream = mockGemini(
    candidate([{ text: 'private thought', thought: true }, { text: 'Try a map.' }]),
    candidate([{ text: ' Look for the complement.' }], 'STOP'),
  )
  expect(await collect(await worker.fetch(post(), env))).toEqual([
    { version: '1', requestId, type: 'start' },
    { version: '1', requestId, type: 'delta', text: 'Try a map.' },
    { version: '1', requestId, type: 'delta', text: ' Look for the complement.' },
    { version: '1', requestId, type: 'done', finishReason: 'stop' },
  ])
  expect(upstream).toHaveBeenCalledOnce()
  const [url, init] = upstream.mock.calls[0]
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent?alt=sse')
  expect(new Headers(init?.headers).get('x-goog-api-key')).toBe(env.GEMINI_API_KEY)
  expect(init?.redirect).toBe('manual')
  const body = JSON.parse(String(init?.body))
  expect(body).toMatchObject({
    contents: [
      { role: 'user', parts: [{ text: history[0].content }] },
      { role: 'model', parts: [{ text: history[1].content }] },
      { role: 'user', parts: [{ text: 'Give a hint for Two Sum.' }] },
    ],
    generationConfig: { maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: 'MINIMAL' } },
  })
  expect(body.systemInstruction.parts[0].text).toContain('Python')
  expect(body.systemInstruction.parts[0].text).toContain('Leave the full solution')
})

it.each([
  { reason: 'MAX_TOKENS', terminal: { type: 'done', finishReason: 'length' } },
  { reason: 'SAFETY', terminal: { type: 'error', ...PROVIDER_ERRORS.geminiBlocked } },
  { reason: undefined, terminal: { type: 'error', ...PROVIDER_ERRORS.geminiIncomplete } },
])('preserves partial text when the final finish reason is $reason', async ({ reason, terminal }) => {
  mockGemini(candidate([{ text: 'Partial text.' }], reason))
  const events = await collect(await worker.fetch(post(), env))
  expect(events.map((event) => event.type)).toEqual(['start', 'delta', terminal.type])
  expect(events.at(-1)).toMatchObject(terminal)
})

it.each([
  { status: 400, error: { details: [{ reason: 'API_KEY_INVALID' }] }, expected: PROVIDER_ERRORS.geminiCredentials },
  { status: 400, error: { status: 'FAILED_PRECONDITION', message: 'Billing must be enabled to access the Gemini API.' }, expected: PROVIDER_ERRORS.geminiBilling },
  { status: 402, error: { status: 'RESOURCE_EXHAUSTED' }, expected: PROVIDER_ERRORS.geminiBilling },
  { status: 403, error: { status: 'PERMISSION_DENIED' }, expected: PROVIDER_ERRORS.geminiAccess },
  { status: 404, error: {}, expected: PROVIDER_ERRORS.geminiModel },
  { status: 429, error: { status: 'RESOURCE_EXHAUSTED' }, expected: PROVIDER_ERRORS.geminiRateLimit },
])('maps HTTP $status to safe public errors without retrying', async ({ status, error, expected }) => {
  const upstream = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: {
    message: 'Detailed upstream error with private configuration', ...error,
  } }, { status }))
  vi.stubGlobal('fetch', upstream)
  const response = await worker.fetch(post(), env)
  expect(AssistErrorResponseSchema.parse(await response.json()).error).toEqual(expected)
  expect(upstream).toHaveBeenCalledOnce()
})

it('applies configured model and token cap without changing the health JSON contract', async () => {
  const localEnv = { ...env, GEMINI_MODEL: 'gemini-custom-test', GEMINI_MAX_OUTPUT_TOKENS: '256' }
  const upstream = mockGemini(candidate([{ text: 'Short answer.' }], 'STOP'))
  const health = await worker.fetch(new Request('http://127.0.0.1:8787/health'), localEnv)
  expect(health.headers.get('X-Rehearsal-Gemini-Max-Output-Tokens')).toBe('256')
  expect(await health.json()).toEqual({ status: 'ok', implementation: 'gemini' })
  await collect(await worker.fetch(post(), localEnv))
  const [url, init] = upstream.mock.calls[0]
  expect(String(url)).toContain('/models/gemini-custom-test:streamGenerateContent')
  const { generationConfig } = JSON.parse(String(init?.body))
  expect(generationConfig.maxOutputTokens).toBe(256)
  expect(generationConfig.thinkingConfig).toBeUndefined()
})

it('reports an in-stream billing failure after preserving earlier text', async () => {
  const upstream = mockGemini(
    candidate([{ text: 'Partial answer.' }]),
    { error: { code: 402, status: 'RESOURCE_EXHAUSTED', message: 'Private provider detail.' } },
  )
  const events = await collect(await worker.fetch(post(), env))
  expect(events.map((event) => event.type)).toEqual(['start', 'delta', 'error'])
  expect(events.at(-1)).toEqual({ type: 'error', version: '1', requestId, ...PROVIDER_ERRORS.geminiBilling })
  expect(upstream).toHaveBeenCalledOnce()
})

it('does not make a continuation request when the provider returns a continuation token', async () => {
  const upstream = mockGemini({ ...candidate([], 'CONTINUATION'), continuationToken: 'test-continuation' })
  const events = await collect(await worker.fetch(post(), env))
  expect(events.at(-1)).toMatchObject({ type: 'error', ...PROVIDER_ERRORS.geminiIncomplete })
  expect(upstream).toHaveBeenCalledOnce()
})

it('reports a network failure without retrying or exposing the exception', async () => {
  const upstream = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Private network details'))
  vi.stubGlobal('fetch', upstream)
  const response = await worker.fetch(post(), env)
  expect(AssistErrorResponseSchema.parse(await response.json()).error).toEqual(PROVIDER_ERRORS.geminiNetwork)
  expect(upstream).toHaveBeenCalledOnce()
})

it('rejects a redirect without sending the API key to the redirect target', async () => {
  const upstream = vi.fn<typeof fetch>().mockResolvedValue(Response.redirect('https://example.test/', 307))
  vi.stubGlobal('fetch', upstream)
  const response = await worker.fetch(post(), env)
  expect(AssistErrorResponseSchema.parse(await response.json()).error).toEqual(PROVIDER_ERRORS.geminiUpstream)
  expect(upstream.mock.calls[0][1]?.redirect).toBe('manual')
  expect(upstream).toHaveBeenCalledOnce()
})

it('rejects image attachments and advertises Gemini to the desktop', async () => {
  const upstream = mockGemini(candidate([{ text: 'Unexpected generation' }], 'STOP'))
  const health = await worker.fetch(new Request('http://127.0.0.1:8787/health'), env)
  expect(await health.json()).toEqual({ status: 'ok', implementation: 'gemini' })
  const response = await worker.fetch(post(undefined, {
    image: { mediaType: 'image/png', data: 'iVBORw0KGgo=' },
  }), env)
  expect(response.status).toBe(400)
  expect((await response.json()).error).toEqual(PROVIDER_ERRORS.geminiImages)
  expect(upstream).not.toHaveBeenCalled()
})

it('aborts the Gemini request and clears its timer when the reader cancels', async () => {
  vi.useFakeTimers()
  const upstream = mockGemini(candidate([{ text: 'Partial answer.' }]))
  const response = await worker.fetch(post(), env)
  const reader = response.body!.getReader()
  await reader.read()
  await reader.read()
  await reader.cancel()
  expect(upstream.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('applies the total deadline while waiting for the next SDK chunk', async () => {
  vi.useFakeTimers()
  const upstream = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), { once: true })
      },
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  })
  vi.stubGlobal('fetch', upstream)
  const response = await worker.fetch(post(), env)
  const collecting = collect(response)
  await vi.advanceTimersByTimeAsync(1000)
  expect(await collecting).toEqual([
    { version: '1', requestId, type: 'start' },
    { version: '1', requestId, type: 'error', ...PROVIDER_ERRORS.geminiTimeout },
  ])
  expect(upstream).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
