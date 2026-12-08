import { expect, it } from 'vitest'
import {
  ASSIST_LIMITS,
  ASSIST_VERSION,
  AssistErrorResponseSchema,
  AssistImageSchema,
  AssistRequestSchema,
} from '@rehearsal/shared'
import type { AssistRequest } from '@rehearsal/shared'
import { decodedBase64Length } from '../src/request'

const request: AssistRequest = {
  version: ASSIST_VERSION,
  requestId: '550e8400-e29b-41d4-a716-446655440000',
  question: 'Explain Two Sum.',
  mode: 'explanation',
  language: 'TypeScript',
  history: [],
}
const image = { mediaType: 'image/png', data: 'iVBORw0KGgo=', filename: 'example.png' } as const

it('trims a text-only question and accepts an image-only request', () => {
  expect(AssistRequestSchema.parse({ ...request, question: '  Explain Two Sum.\n' })).toEqual(request)
  expect(AssistRequestSchema.parse({ ...request, question: ' \n', image })).toMatchObject({ question: '', image })
})

it('rejects empty submissions, invalid identity fields, and unknown properties', () => {
  const invalidRequests = [
    {},
    { ...request, question: '   ' },
    { ...request, version: '2' },
    { ...request, requestId: 'bad-id' },
    { ...request, mode: 'Hint' },
    { ...request, language: 'Rust' },
    { ...request, providerModel: 'other' },
    { ...request, credentials: 'value' },
    { ...request, signal: new AbortController().signal },
    { ...request, image: { ...image, url: 'https://example.invalid/image.png' } },
    { ...request, image: { ...image, path: 'example.png' } },
    { ...request, history: [{ role: 'user', content: 'Prior question', extra: true }] },
  ]
  for (const candidate of invalidRequests) expect(AssistRequestSchema.safeParse(candidate).success).toBe(false)
})

it('counts question and message lengths in UTF-16 code units and preserves history text', () => {
  const exact = '🐍'.repeat(ASSIST_LIMITS.questionCodeUnits / 2)
  expect(AssistRequestSchema.parse({ ...request, question: ' ' + exact + ' ' }).question).toBe(exact)
  expect(AssistRequestSchema.safeParse({ ...request, question: exact + '!' }).success).toBe(false)

  const message = { role: 'assistant', content: exact }
  expect(AssistRequestSchema.safeParse({ ...request, history: [message] }).success).toBe(true)
  expect(AssistRequestSchema.safeParse({
    ...request,
    history: [{ ...message, content: exact + '!' }],
  }).success).toBe(false)
  const formatted = [{ role: 'assistant', content: '  Markdown\n\n' }]
  expect(AssistRequestSchema.parse({ ...request, history: formatted }).history).toEqual(formatted)
})

it('enforces history roles, non-empty text, message count, and the combined length', () => {
  const message = { role: 'user', content: 'Example' } as const
  const history = Array.from({ length: ASSIST_LIMITS.historyMessages }, () => message)
  expect(AssistRequestSchema.safeParse({ ...request, history }).success).toBe(true)
  expect(AssistRequestSchema.safeParse({ ...request, history: [...history, message] }).success).toBe(false)
  expect(AssistRequestSchema.safeParse({ ...request, history: [{ ...message, role: 'system' }] }).success).toBe(false)
  expect(AssistRequestSchema.safeParse({ ...request, history: [{ ...message, content: '\n ' }] }).success).toBe(false)

  const maximumMessage = { ...message, content: 'x'.repeat(ASSIST_LIMITS.historyMessageCodeUnits) }
  const combined = Array.from({ length: 5 }, () => maximumMessage)
  expect(AssistRequestSchema.safeParse({ ...request, history: combined }).success).toBe(true)
  expect(AssistRequestSchema.safeParse({ ...request, history: [...combined, message] }).success).toBe(false)
})

it.each(['', 'data:image/png;base64,AAAA', 'http://example.invalid', 'AA-_', 'A===', 'AAAA\n', 'AAA', 'AB==', 'AAB='])(
  'rejects malformed or noncanonical base64 %j',
  (data) => expect(AssistImageSchema.safeParse({ ...image, data }).success).toBe(false),
)

it('calculates byte boundaries from padding without allocating an image', () => {
  expect(decodedBase64Length(4, 0)).toBe(3)
  expect(decodedBase64Length(4, 1)).toBe(2)
  expect(decodedBase64Length(4, 2)).toBe(1)

  const encodedLength = 4 * Math.ceil(ASSIST_LIMITS.imageBytes / 3)
  expect(decodedBase64Length(encodedLength - 4, 0)).toBe(ASSIST_LIMITS.imageBytes - 1)
  expect(decodedBase64Length(encodedLength, 2)).toBe(ASSIST_LIMITS.imageBytes)
  expect(decodedBase64Length(encodedLength, 1)).toBe(ASSIST_LIMITS.imageBytes + 1)
})

it('takes optional display filenames and rejects filesystem paths and remote images', () => {
  expect(AssistImageSchema.safeParse({ ...image, filename: undefined }).success).toBe(true)
  expect(AssistImageSchema.safeParse({ ...image, filename: 'x'.repeat(ASSIST_LIMITS.filenameCodeUnits) }).success).toBe(true)
  expect(AssistImageSchema.safeParse({ ...image, filename: '🐍'.repeat(128) }).success).toBe(false)
  for (const filename of ['.', '..', '../a.png', 'nested/a.png', 'C:\\a.png', 'C:a.png', 'a.png\n', 'x'.repeat(256)]) {
    expect(AssistImageSchema.safeParse({ ...image, filename }).success).toBe(false)
  }
  expect(AssistImageSchema.safeParse({ ...image, mediaType: 'image/svg+xml' }).success).toBe(false)
})

it('validates a strict pre-stream error response with an optional valid request ID', () => {
  const failure = {
    version: ASSIST_VERSION,
    error: { code: 'RATE_LIMITED', message: 'Wait before trying again.', retryable: true },
  }
  expect(AssistErrorResponseSchema.parse(failure)).toEqual(failure)
  expect(AssistErrorResponseSchema.safeParse({ ...failure, requestId: request.requestId }).success).toBe(true)
  expect(AssistErrorResponseSchema.safeParse({ ...failure, requestId: 'bad-id' }).success).toBe(false)
  expect(AssistErrorResponseSchema.safeParse({ ...failure, error: { ...failure.error, internal: 'detail' } }).success).toBe(false)
})
