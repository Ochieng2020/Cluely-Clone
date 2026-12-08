import { expect, it, vi } from 'vitest'
import { ASSIST_SSE_CONTENT_TYPE, AssistRequestSchema, encodeAssistEvent } from '@rehearsal/shared'
import { failedWorkerStream, openWorkerAssist } from '../src/main/workerTransport'
import { streamWorkerAnswer } from '../src/renderer/src/domain/workerAssist'
import type { AssistBridge, AssistReadResult } from '../src/common/assistBridge'

const requestId = '550e8400-e29b-41d4-a716-446655440000'
const request = AssistRequestSchema.parse({
  version: '1',
  requestId,
  question: 'Two Sum',
  mode: 'hint',
  language: 'TypeScript',
  history: [],
})
const fields = { version: '1', requestId } as const
const start = { ...fields, type: 'start' } as const
const delta = { ...fields, type: 'delta', text: 'A hint' } as const
const done = { ...fields, type: 'done', finishReason: 'stop' } as const
const headers = { 'Content-Type': ASSIST_SSE_CONTENT_TYPE }

it('posts only to the fixed loopback endpoint and validates the response events', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
    [start, delta, done].map(encodeAssistEvent).join(''), { headers },
  ))
  const signal = new AbortController().signal
  const result = await openWorkerAssist(request, 'fixture-token', signal, fetcher)
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:8787/assist', expect.objectContaining({
    method: 'POST',
    redirect: 'manual',
    signal,
    headers: expect.objectContaining({ Authorization: 'Bearer fixture-token' }),
    body: JSON.stringify(request),
  }))

  if (result.type !== 'ready') throw new Error('Expected a stream.')
  const events = []
  for await (const event of result.events) events.push(event)
  expect(events).toEqual([start, delta, done])
})

it('returns structured HTTP failures and bounds unfamiliar error bodies', async () => {
  const fetcher = vi.fn<typeof fetch>()
  const signal = new AbortController().signal
  fetcher.mockResolvedValueOnce(Response.json({
    version: '1',
    error: { code: 'UNAUTHORIZED', message: 'An internal detail', retryable: false },
  }, { status: 401 }))
  await expect(openWorkerAssist(request, 'fixture-token', signal, fetcher)).resolves.toEqual({
    type: 'failure',
    failure: { kind: 'http', code: 'UNAUTHORIZED' },
  })

  fetcher.mockResolvedValueOnce(new Response('x'.repeat(16 * 1024 + 1), {
    status: 500,
    headers: { 'Content-Type': 'application/json' },
  }))
  await expect(openWorkerAssist(request, 'fixture-token', signal, fetcher))
    .resolves.toMatchObject({ failure: { kind: 'protocol' } })
})

it('distinguishes configuration, connection, and unexpected content-type failures', async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('fixture connection refused'))
  const signal = new AbortController().signal
  await expect(openWorkerAssist(request, undefined, signal, fetcher))
    .resolves.toMatchObject({ failure: { kind: 'configuration' } })
  expect(fetcher).not.toHaveBeenCalled()
  await expect(openWorkerAssist(request, 'fixture-token', signal, fetcher))
    .resolves.toMatchObject({ failure: { kind: 'unavailable' } })
  fetcher.mockResolvedValueOnce(Response.json({ unrelated: true }))
  await expect(openWorkerAssist(request, 'fixture-token', signal, fetcher))
    .resolves.toMatchObject({ failure: { kind: 'protocol' } })
})

it('treats a missing terminal event as interruption after delivering partial output', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
    [start, delta].map(encodeAssistEvent).join(''), { headers },
  ))
  const result = await openWorkerAssist(request, 'fixture-token', new AbortController().signal, fetcher)
  if (result.type !== 'ready') throw new Error('Expected a stream.')
  await expect(result.events.next()).resolves.toMatchObject({ value: start })
  await expect(result.events.next()).resolves.toMatchObject({ value: delta })
  await expect(result.events.next().catch(failedWorkerStream)).resolves.toMatchObject({
    type: 'failure', failure: { kind: 'interrupted' },
  })
})

it('cancels the originating renderer request and drops a late IPC reply', async () => {
  let deliverLateReply: (result: AssistReadResult) => void = () => {}
  const pending = new Promise<AssistReadResult>((resolve) => { deliverLateReply = resolve })
  const cancel = vi.fn<AssistBridge['cancel']>().mockResolvedValue(undefined)
  const read = vi.fn<AssistBridge['read']>()
    .mockResolvedValueOnce({ type: 'event', event: start })
    .mockReturnValueOnce(pending)
  const bridge: AssistBridge = {
    start: async () => ({ type: 'ready', persistence: { saveFailed: false } }),
    read, cancel, status: async () => 'mock',
  }
  const controller = new AbortController()
  const stream = streamWorkerAnswer(request, { speed: 'Fast', signal: controller.signal }, bridge)

  await expect(stream.next()).resolves.toMatchObject({ value: start })
  const next = stream.next()
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  controller.abort()
  deliverLateReply({ type: 'event', event: delta })

  await expect(next).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancel).toHaveBeenCalledExactlyOnceWith(requestId)
})
