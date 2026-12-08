import {
  ASSIST_ERROR_HTTP_STATUS,
  ASSIST_ERROR_MESSAGES,
  ASSIST_LIMITS,
  ASSIST_SSE_CONTENT_TYPE,
  ASSIST_VERSION,
  PROVIDER_ERRORS,
  AssistRequestSchema,
  mediaType,
  readBoundedJson,
} from '@rehearsal/shared'
import type { AssistErrorCode, AssistErrorResponse } from '@rehearsal/shared'
import { openGemini } from './gemini'
import { openOpenAI } from './openai'
import { ProviderFailure, providerMode } from './provider'
import type { ProviderEnv } from './provider'
import { createResponseStream, openMock } from './stream'

interface Env extends ProviderEnv {
  ASSIST_TOKEN?: string
}

function failure(
  code: AssistErrorCode,
  requestId?: string,
  error: AssistErrorResponse['error'] = { code, message: ASSIST_ERROR_MESSAGES[code], retryable: false },
): Response {
  const body: AssistErrorResponse = {
    version: ASSIST_VERSION,
    ...(requestId ? { requestId } : {}),
    error,
  }
  return Response.json(body, { status: ASSIST_ERROR_HTTP_STATUS[code], headers: { 'Cache-Control': 'no-store' } })
}

const tokenEncoder = new TextEncoder()

async function isAuthorized(header: string | null, expected: string | undefined): Promise<boolean> {
  const token = /^Bearer ([^\s,]+)$/i.exec(header ?? '')?.[1]
  if (!token || !expected?.trim()) return false

  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', tokenEncoder.encode(token)),
    crypto.subtle.digest('SHA-256', tokenEncoder.encode(expected)),
  ])
  const provided = new Uint8Array(providedHash)
  const target = new Uint8Array(expectedHash)
  let difference = 0
  for (let index = 0; index < provided.length; index++) difference |= provided[index] ^ target[index]
  return difference === 0
}

function validRequestId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || !('requestId' in value)) return undefined
  const parsed = AssistRequestSchema.shape.requestId.safeParse(value.requestId)
  return parsed.success ? parsed.data : undefined
}

async function assist(request: Request, env: Env): Promise<Response> {
  if (!await isAuthorized(request.headers.get('Authorization'), env.ASSIST_TOKEN)) {
    return failure('UNAUTHORIZED')
  }
  if (mediaType(request.headers.get('Content-Type')) !== 'application/json') {
    return failure('INVALID_REQUEST')
  }

  const body = await readBoundedJson(request.body, ASSIST_LIMITS.httpBodyBytes, request.headers.get('Content-Length'))
  if (body.type !== 'ok') {
    return failure(body.type === 'too_large' ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST')
  }
  const parsed = AssistRequestSchema.safeParse(body.value)
  if (!parsed.success) return failure('INVALID_REQUEST', validRequestId(body.value))

  try {
    const provider = providerMode(env)
    const output = provider === 'openai'
      ? await openOpenAI(parsed.data, env, request.signal)
      : provider === 'gemini'
        ? await openGemini(parsed.data, env, request.signal)
        : openMock(parsed.data, request.signal)
    return new Response(createResponseStream(parsed.data, request.signal, output), {
      headers: { 'Content-Type': ASSIST_SSE_CONTENT_TYPE, 'Cache-Control': 'no-store', 'X-Rehearsal-Provider': provider },
    })
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 204 })
    if (error instanceof ProviderFailure) {
      const details = PROVIDER_ERRORS[error.problem]
      return failure(details.code, parsed.data.requestId, details)
    }
    return failure('INTERNAL_ERROR', parsed.data.requestId)
  }
}

function methodNotAllowed(method: string): Response {
  return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: { Allow: method } })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname
    if (path === '/health') {
      if (request.method !== 'GET') return methodNotAllowed('GET')
      try {
        const implementation = providerMode(env)
        const headers = new Headers({ 'Cache-Control': 'no-store' })
        const geminiCap = env.GEMINI_MAX_OUTPUT_TOKENS
        if (implementation === 'gemini' && geminiCap && /^\d{2,4}$/.test(geminiCap)) {
          headers.set('X-Rehearsal-Gemini-Max-Output-Tokens', geminiCap)
        }
        return Response.json({ status: 'ok', implementation }, { headers })
      } catch {
        return Response.json({ status: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
      }
    }
    if (path === '/assist') {
      if (request.method !== 'POST') return methodNotAllowed('POST')
      try {
        return await assist(request, env)
      } catch {
        return failure('INTERNAL_ERROR')
      }
    }
    return Response.json({ error: 'Not found.' }, { status: 404 })
  },
}
