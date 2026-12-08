import { z } from 'zod'
import { ASSIST_VERSION } from './limits'

const AssistErrorCodeSchema = z.enum([
  'INVALID_REQUEST',
  'PAYLOAD_TOO_LARGE',
  'UNAUTHORIZED',
  'RATE_LIMITED',
  'UPSTREAM_ERROR',
  'TIMEOUT',
  'INTERNAL_ERROR',
])

export type AssistErrorCode = z.infer<typeof AssistErrorCodeSchema>

export const ASSIST_ERROR_HTTP_STATUS = {
  INVALID_REQUEST: 400,
  PAYLOAD_TOO_LARGE: 413,
  UNAUTHORIZED: 401,
  RATE_LIMITED: 429,
  UPSTREAM_ERROR: 502,
  TIMEOUT: 504,
  INTERNAL_ERROR: 500,
} as const satisfies Record<AssistErrorCode, number>

export const ASSIST_ERROR_MESSAGES = {
  INVALID_REQUEST: 'The assist request is invalid.',
  PAYLOAD_TOO_LARGE: 'The assist request is too large.',
  UNAUTHORIZED: 'This request requires authorization.',
  RATE_LIMITED: 'Too many requests. Wait before trying again.',
  UPSTREAM_ERROR: 'The response service could not complete the answer.',
  TIMEOUT: 'The response took too long.',
  INTERNAL_ERROR: 'The response could not be generated.',
} as const satisfies Record<AssistErrorCode, string>

const errorFields = {
  code: AssistErrorCodeSchema,
  message: z.string().regex(/\S/u),
  retryable: z.boolean(),
}

export const AssistErrorResponseSchema = z.strictObject({
  version: z.literal(ASSIST_VERSION),
  requestId: z.uuid().optional(),
  error: z.strictObject(errorFields),
})

const eventFields = {
  version: z.literal(ASSIST_VERSION),
  requestId: z.uuid(),
}

export const AssistEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...eventFields, type: z.literal('start') }),
  z.strictObject({ ...eventFields, type: z.literal('delta'), text: z.string().min(1) }),
  z.strictObject({ ...eventFields, type: z.literal('done'), finishReason: z.enum(['stop', 'length']) }),
  z.strictObject({ ...eventFields, type: z.literal('error'), ...errorFields }),
])

export type AssistEvent = z.infer<typeof AssistEventSchema>
export type AssistTerminalEvent = Extract<AssistEvent, { type: 'done' | 'error' }>
export type AssistErrorResponse = z.infer<typeof AssistErrorResponseSchema>
