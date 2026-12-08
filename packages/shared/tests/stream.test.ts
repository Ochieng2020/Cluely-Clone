import { expect, it } from 'vitest'
import {
  ASSIST_LIMITS,
  ASSIST_SSE_CONTENT_TYPE,
  ASSIST_VERSION,
  AssistEventSchema,
  createAssistStreamValidator,
  decodeAssistSse,
  encodeAssistEvent,
} from '@rehearsal/shared'
import type { AssistEvent } from '@rehearsal/shared'

const requestId = '550e8400-e29b-41d4-a716-446655440000'
const fields = { version: ASSIST_VERSION, requestId } as const
const start = { ...fields, type: 'start' } as const
const delta = { ...fields, type: 'delta', text: 'Line 1\nCafé 🐍' } as const
const done = { ...fields, type: 'done', finishReason: 'stop' } as const
const failure = { ...fields, type: 'error', code: 'TIMEOUT', message: 'Response timed out.', retryable: true } as const
const encoder = new TextEncoder()

async function collect(chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): Promise<AssistEvent[]> {
  const events: AssistEvent[] = []
  for await (const event of decodeAssistSse(chunks)) events.push(event)
  return events
}

it('validates a start, multiple deltas, and done, including a length-limited finish', () => {
  const validator = createAssistStreamValidator(requestId)
  const terminal = { ...done, finishReason: 'length' } as const
  for (const event of [start, delta, { ...delta, text: ' ' }, terminal]) validator.accept(event)
  expect(validator.finish()).toEqual(terminal)
})

it('allows a terminal error after start with zero deltas', () => {
  const validator = createAssistStreamValidator(requestId)
  validator.accept(start)
  validator.accept(failure)
  expect(validator.finish()).toEqual(failure)
  expect(() => validator.accept(done)).toThrow('followed the terminal event')
})

it.each([delta, done, failure])('rejects $type before start', (event) => {
  const validator = createAssistStreamValidator(requestId)
  expect(() => validator.accept(event)).toThrow('first event must be start')
})

it('rejects wrong request IDs, duplicate starts, and events after done', () => {
  const validator = createAssistStreamValidator(requestId)
  expect(() => validator.accept({ ...start, requestId: '550e8400-e29b-41d4-a716-446655440001' }))
    .toThrow('different request')
  validator.accept(start)
  expect(() => validator.accept({ ...delta, requestId: '550e8400-e29b-41d4-a716-446655440001' }))
    .toThrow('different request')
  expect(() => validator.accept(start)).toThrow('started twice')
  validator.accept(done)
  expect(() => validator.accept(delta)).toThrow('followed the terminal event')
  expect(() => validator.accept(done)).toThrow('followed the terminal event')
})

it('classifies an empty stream or a stream without a terminal event as interrupted', () => {
  const validator = createAssistStreamValidator(requestId)
  expect(() => validator.finish()).toThrow('ended without a terminal event')
  validator.accept(start)
  validator.accept(delta)
  expect(() => validator.finish()).toThrow('ended without a terminal event')
})

it('round-trips SSE split at every byte, including UTF-8 characters and frame delimiters', async () => {
  const wire = encoder.encode([start, delta, done].map(encodeAssistEvent).join('').replaceAll('\n', '\r\n'))
  async function* splitBytes() {
    for (const byte of wire) yield Uint8Array.of(byte)
  }

  const validator = createAssistStreamValidator(requestId)
  const events = await collect(splitBytes())
  for (const event of events) validator.accept(event)
  expect(events).toEqual([start, delta, done])
  expect(validator.finish()).toEqual(done)
})

it('reads comments, multiline data, CRLF, and multiple events in a single chunk', async () => {
  const first = [
    '\uFEFF: keepalive',
    'id: transport-id',
    'data: {"version":"1",',
    'data: "type":"start","requestId":"' + requestId + '"}',
    '',
    '',
  ].join('\r\n')
  const text = first + encodeAssistEvent(delta) + encodeAssistEvent(done).replaceAll('\n', '\r') + ': trailing comment'
  await expect(collect([encoder.encode(text)])).resolves.toEqual([start, delta, done])
})

it('consumes a Web Response body through the same decoder and validator', async () => {
  const response = new Response([start, delta, done].map(encodeAssistEvent).join(''), {
    headers: { 'Content-Type': ASSIST_SSE_CONTENT_TYPE },
  })
  if (!response.body) throw new Error('Expected a streaming response body.')

  const validator = createAssistStreamValidator(requestId)
  const events = await collect(response.body)
  for (const event of events) validator.accept(event)
  expect(events).toEqual([start, delta, done])
  expect(validator.finish()).toEqual(done)
})

it('rejects malformed JSON, invalid event shapes, and bad UTF-8', async () => {
  await expect(collect([encoder.encode('data: {bad}\n\n')])).rejects.toMatchObject({ kind: 'invalid_event' })
  for (const candidate of [
    { ...delta, text: '' },
    { ...delta, extra: 'value' },
    { ...start, version: '2' },
    { ...done, finishReason: 'cancelled' },
    { ...failure, code: 'UNKNOWN' },
  ]) {
    expect(AssistEventSchema.safeParse(candidate).success).toBe(false)
    await expect(collect([encoder.encode('data: ' + JSON.stringify(candidate) + '\n\n')]))
      .rejects.toMatchObject({ kind: 'invalid_event' })
  }
  await expect(collect([Uint8Array.of(255, 10, 10)])).rejects.toMatchObject({ kind: 'invalid_event' })
})

it('rejects a terminal event without its final blank line', async () => {
  const wire = encoder.encode(encodeAssistEvent(start) + encodeAssistEvent(done).slice(0, -1))
  await expect(collect([wire])).rejects.toMatchObject({ kind: 'interrupted' })
})

it('caps both unfinished lines and accumulated multiline data in bytes', async () => {
  const linePart = encoder.encode('é'.repeat(4_096))
  const oversizedLine = Array.from({ length: ASSIST_LIMITS.sseEventBytes / linePart.length + 1 }, () => linePart)
  await expect(collect(oversizedLine)).rejects.toMatchObject({ kind: 'event_too_large' })

  const dataLine = encoder.encode('data: ' + 'é'.repeat(1_024) + '\n')
  const multiline = Array.from({ length: Math.ceil(ASSIST_LIMITS.sseEventBytes / dataLine.length) }, () => dataLine)
  await expect(collect(multiline)).rejects.toMatchObject({ kind: 'event_too_large' })

  const sizeOfEmptyFrame = encoder.encode(encodeAssistEvent({ ...delta, text: 'x' })).length - 2
  const atLimit = { ...delta, text: 'x'.repeat(ASSIST_LIMITS.sseEventBytes - sizeOfEmptyFrame) }
  await expect(collect([encoder.encode(encodeAssistEvent(atLimit))])).resolves.toEqual([atLimit])
  expect(() => encodeAssistEvent({ ...atLimit, text: atLimit.text + 'x' })).toThrow('exceeds 256 KiB')
})
