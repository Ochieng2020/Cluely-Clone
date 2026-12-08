import OpenAI from 'openai'
import type { ResponseCreateParamsStreaming, ResponseStreamEvent } from 'openai/resources/responses/responses'
import { PROVIDER_ERRORS } from '@rehearsal/shared'
import type { AssistEvent, AssistRequest } from '@rehearsal/shared'
import { assistInstructions } from './prompt'
import { numberSetting, ProviderFailure } from './provider'
import type { ProviderEnv, ProviderProblem } from './provider'
import type { AssistOutput } from './stream'

export function openAIParams(
  request: AssistRequest,
  model: string,
  maxOutputTokens: number,
): ResponseCreateParamsStreaming {
  return {
    model,
    instructions: assistInstructions(request),
    input: [...request.history.map(({ role, content }) => ({ role, content })), { role: 'user', content: request.question }],
    stream: true,
    store: false,
    truncation: 'disabled',
    max_output_tokens: maxOutputTokens,
  }
}

function problemFor(code: string | null | undefined, status?: number, type?: string): ProviderProblem {
  if (code === 'credit_balance_exhausted') return 'creditBalance'
  if (code?.startsWith('billing_') || code === 'insufficient_quota' || code === 'quota_exceeded' ||
    code === 'usage_limit_reached' || code === 'credits_exhausted' ||
    type === 'insufficient_quota' || status === 402) return 'quota'
  if (code === 'model_not_found' || code === 'model_not_supported' ||
    code === 'unsupported_model' || code === 'invalid_model' || status === 404) return 'model'
  if (status === 401 || status === 403 || code === 'invalid_api_key') return 'credentials'
  if (status === 429 || code === 'rate_limit_exceeded') return 'rateLimit'
  if (code === 'timeout' || status === 408 || status === 504) return 'timeout'
  return 'upstream'
}

function classify(error: unknown, timedOut: boolean): ProviderFailure {
  if (timedOut || error instanceof OpenAI.APIConnectionTimeoutError) return new ProviderFailure('timeout')
  if (error instanceof ProviderFailure) return error
  if (error instanceof OpenAI.APIError) return new ProviderFailure(problemFor(error.code, error.status, error.type))
  return new ProviderFailure('upstream')
}

function diagnoseFailure(stage: 'open' | 'stream', error: unknown, failure: ProviderFailure) {
  const source = error instanceof OpenAI.APIConnectionError ? 'sdk_connection'
    : error instanceof OpenAI.APIError ? 'sdk_api'
    : error instanceof ProviderFailure ? 'provider_event_or_eof'
    : error instanceof TypeError ? 'type_error'
    : 'other'
  const api = error instanceof OpenAI.APIError ? error : undefined
  const knownCodes = [
    'server_error', 'internal_error', 'service_unavailable', 'invalid_request_error', 'invalid_value',
    'unsupported_value', 'unsupported_parameter', 'context_length_exceeded', 'model_not_found',
    'insufficient_quota', 'credit_balance_exhausted', 'rate_limit_exceeded', 'invalid_api_key', 'billing_hard_limit_reached',
  ]
  const knownParams = ['model', 'reasoning', 'reasoning.effort', 'max_output_tokens', 'input', 'instructions', 'truncation', 'store', 'stream']
  console.warn('OpenAI request failed', {
    stage, source, category: failure.problem, status: api?.status,
    code: api?.code && knownCodes.includes(api.code) ? api.code : undefined,
    param: api?.param && knownParams.includes(api.param) ? api.param : undefined,
  })
}

export async function openOpenAI(request: AssistRequest, env: ProviderEnv, disconnect: AbortSignal): Promise<AssistOutput> {
  if (request.image) throw new ProviderFailure('images')
  const apiKey = env.OPENAI_API_KEY?.trim()
  if (!apiKey) throw new ProviderFailure('configuration')
  const model = env.OPENAI_MODEL?.trim() ?? 'gpt-6-luna'
  if (!model) throw new ProviderFailure('configuration')
  const maxOutputTokens = numberSetting(env.OPENAI_MAX_OUTPUT_TOKENS, 1024, 64, 4096)
  const timeoutMs = numberSetting(env.OPENAI_TIMEOUT_MS, 45_000, 1000, 120_000)

  const stop = new AbortController()
  const deadline = new AbortController()
  const signal = AbortSignal.any([disconnect, stop.signal, deadline.signal])
  const timer = setTimeout(() => deadline.abort(), timeoutMs)
  const clearDeadline = () => clearTimeout(timer)
  signal.addEventListener('abort', clearDeadline, { once: true })
  const cancel = () => {
    clearDeadline()
    signal.removeEventListener('abort', clearDeadline)
    stop.abort()
  }

  try {
    signal.throwIfAborted()
    const client = new OpenAI({ apiKey, baseURL: 'https://api.openai.com/v1', maxRetries: 0, logLevel: 'off', timeout: timeoutMs })
    const upstream = await client.responses.create(openAIParams(request, model, maxOutputTokens), { signal })
    signal.throwIfAborted()
    return { events: translate(upstream), cancel }
  } catch (error) {
    cancel()
    disconnect.throwIfAborted()
    const failure = classify(error, deadline.signal.aborted)
    diagnoseFailure('open', error, failure)
    throw failure
  }

  async function* translate(upstream: AsyncIterable<ResponseStreamEvent>): AsyncGenerator<AssistEvent> {
    const fields = { version: request.version, requestId: request.requestId }
    yield { ...fields, type: 'start' }
    try {
      signal.throwIfAborted()
      for await (const event of upstream) {
        signal.throwIfAborted()
        switch (event.type) {
          case 'response.output_text.delta':
          case 'response.refusal.delta':
            if (event.delta) yield { ...fields, type: 'delta', text: event.delta }
            break
          case 'response.completed':
            if (event.response.status !== 'completed') throw new ProviderFailure('incomplete')
            yield { ...fields, type: 'done', finishReason: 'stop' }
            return
          case 'response.incomplete':
            if (event.response.incomplete_details?.reason !== 'max_output_tokens') throw new ProviderFailure('incomplete')
            yield { ...fields, type: 'done', finishReason: 'length' }
            return
          case 'response.failed':
            throw new ProviderFailure(problemFor(event.response.error?.code))
          case 'error':
            throw new ProviderFailure(problemFor(event.code))
        }
      }
      signal.throwIfAborted()
      throw new ProviderFailure('incomplete')
    } catch (error) {
      if (disconnect.aborted || stop.signal.aborted) return
      const failure = classify(error, deadline.signal.aborted)
      diagnoseFailure('stream', error, failure)
      yield { ...fields, type: 'error', ...PROVIDER_ERRORS[failure.problem] }
    } finally {
      cancel()
    }
  }
}
