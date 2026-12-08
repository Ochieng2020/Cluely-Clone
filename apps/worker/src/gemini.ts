import { ApiError, BlockedReason, FinishReason, GoogleGenAI, ThinkingLevel } from '@google/genai/web'
import type { GenerateContentResponse } from '@google/genai/web'
import { mediaType, PROVIDER_ERRORS, readBoundedJson } from '@rehearsal/shared'
import type { AssistEvent, AssistRequest } from '@rehearsal/shared'
import { assistInstructions } from './prompt'
import { numberSetting, ProviderFailure } from './provider'
import type { ProviderEnv, ProviderProblem } from './provider'
import type { AssistOutput } from './stream'

const origin = 'https://generativelanguage.googleapis.com'
const defaultModel = 'gemini-3.1-flash-lite'
const maxErrorBytes = 16 * 1024

interface GeminiError {
  status?: string
  message?: string
  details?: { reason?: string }[]
}

function failureFor(status: number, error?: GeminiError): ProviderProblem {
  const reasons = Array.isArray(error?.details) ? error.details.map((detail) => detail?.reason) : []
  if (status === 401 || reasons.some((reason) => typeof reason === 'string' && reason.startsWith('API_KEY_'))) {
    return 'geminiCredentials'
  }
  if (status === 402 || reasons.includes('BILLING_DISABLED') ||
    ([400, 403, 429].includes(status) && typeof error?.message === 'string' &&
      /\bbilling\b|prepay(?:ment)? credits|payment required|spend(?:ing)? cap|free tier is not available/i.test(error.message))) {
    return 'geminiBilling'
  }
  if (status === 403) return 'geminiAccess'
  if (status === 404 || error?.status === 'NOT_FOUND') return 'geminiModel'
  if (status === 429 || error?.status === 'RESOURCE_EXHAUSTED') return 'geminiRateLimit'
  if (status === 408 || status === 504 || error?.status === 'DEADLINE_EXCEEDED') return 'geminiTimeout'
  return 'geminiUpstream'
}

function streamProblem(error: unknown): ProviderProblem {
  if (!(error instanceof ApiError)) return 'geminiIncomplete'
  // The SDK prefixes streamed ApiError messages with the provider status.
  const start = error.message.indexOf('{')
  let details: GeminiError | undefined
  if (start >= 0 && error.message.length <= maxErrorBytes) {
    try {
      details = (JSON.parse(error.message.slice(start)) as { error?: GeminiError } | null)?.error
    } catch {
      // The SDK's numeric status is still useful when the details cannot be decoded.
    }
  }
  return failureFor(error.status, details)
}

async function fetchGemini(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(input, { ...init, redirect: 'manual' })
  } catch {
    throw new ProviderFailure('geminiNetwork')
  }
  if (!response.ok) {
    const body = await readBoundedJson(response.body, maxErrorBytes, response.headers.get('Content-Length'))
    const error = body.type === 'ok' ? (body.value as { error?: GeminiError } | null)?.error : undefined
    throw new ProviderFailure(failureFor(response.status, error))
  }
  if (!response.body || mediaType(response.headers.get('Content-Type')) !== 'text/event-stream') {
    void response.body?.cancel().catch(() => {})
    throw new ProviderFailure('geminiUpstream')
  }
  return response
}

export async function openGemini(request: AssistRequest, env: ProviderEnv, disconnect: AbortSignal): Promise<AssistOutput> {
  if (request.image) throw new ProviderFailure('geminiImages')
  const apiKey = env.GEMINI_API_KEY?.trim()
  const model = env.GEMINI_MODEL?.trim() ?? defaultModel
  if (!apiKey || !/^[a-z0-9][a-z0-9.-]{0,100}$/i.test(model)) throw new ProviderFailure('geminiConfiguration')
  const timeoutMs = numberSetting(env.GEMINI_TIMEOUT_MS, 45_000, 1000, 120_000, 'geminiConfiguration')
  const maxOutputTokens = numberSetting(env.GEMINI_MAX_OUTPUT_TOKENS, 1024, 64, 4096, 'geminiConfiguration')

  const stop = new AbortController()
  const deadline = new AbortController()
  const signal = AbortSignal.any([disconnect, stop.signal, deadline.signal])
  const timer = setTimeout(() => deadline.abort(), timeoutMs)
  const clearDeadline = () => clearTimeout(timer)
  signal.addEventListener('abort', clearDeadline, { once: true })
  function cancel() {
    clearDeadline()
    signal.removeEventListener('abort', clearDeadline)
    stop.abort()
  }
  try {
    signal.throwIfAborted()
    const client = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { baseUrl: origin, fetch: fetchGemini, retryOptions: { attempts: 1 } },
    })
    const upstream = await client.models.generateContentStream({
      model,
      contents: [
        ...request.history.map(({ role, content }) => ({
          role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }],
        })),
        { role: 'user', parts: [{ text: request.question }] },
      ],
      config: {
        abortSignal: signal,
        systemInstruction: { parts: [{ text: assistInstructions(request) }] },
        maxOutputTokens,
        automaticContinuation: false,
        ...(model === defaultModel ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } } : {}),
      },
    })
    signal.throwIfAborted()
    return { events: translate(upstream), cancel }
  } catch (error) {
    cancel()
    disconnect.throwIfAborted()
    if (deadline.signal.aborted) throw new ProviderFailure('geminiTimeout')
    throw error instanceof ProviderFailure ? error : new ProviderFailure('geminiUpstream')
  }

  async function* translate(upstream: AsyncIterable<GenerateContentResponse>): AsyncGenerator<AssistEvent> {
    const fields = { version: request.version, requestId: request.requestId }
    try {
      yield { ...fields, type: 'start' }
      signal.throwIfAborted()
      for await (const chunk of upstream) {
        signal.throwIfAborted()
        const block = chunk.promptFeedback?.blockReason
        if (block && block !== BlockedReason.BLOCKED_REASON_UNSPECIFIED) throw new ProviderFailure('geminiBlocked')

        const candidate = chunk.candidates?.[0]
        for (const part of candidate?.content?.parts ?? []) {
          if (!part.thought && typeof part.text === 'string' && part.text) {
            yield { ...fields, type: 'delta', text: part.text }
          }
        }
        const reason = candidate?.finishReason
        if (!reason || reason === FinishReason.FINISH_REASON_UNSPECIFIED) continue
        if (reason === FinishReason.STOP || reason === FinishReason.MAX_TOKENS) {
          signal.throwIfAborted()
          yield { ...fields, type: 'done', finishReason: reason === FinishReason.STOP ? 'stop' : 'length' }
          return
        }
        if (reason === FinishReason.CONTINUATION) throw new ProviderFailure('geminiIncomplete')
        throw new ProviderFailure('geminiBlocked')
      }
      signal.throwIfAborted()
      throw new ProviderFailure('geminiIncomplete')
    } catch (error) {
      if (disconnect.aborted || stop.signal.aborted) return
      const problem = deadline.signal.aborted ? 'geminiTimeout'
        : error instanceof ProviderFailure ? error.problem : streamProblem(error)
      yield { ...fields, type: 'error', ...PROVIDER_ERRORS[problem] }
    } finally {
      cancel()
    }
  }
}
