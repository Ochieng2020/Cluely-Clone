import { ASSIST_ERROR_MESSAGES } from './events'
import type { AssistErrorCode } from './events'

export const PROVIDER_ERRORS = {
  configuration: { code: 'INTERNAL_ERROR', message: 'Check the OpenAI Worker configuration and restart Wrangler.', retryable: false },
  credentials: { code: 'INTERNAL_ERROR', message: 'OpenAI rejected the Worker API credentials. Check the key and project permissions.', retryable: false },
  model: { code: 'INTERNAL_ERROR', message: 'Check the Worker model setting and the OpenAI project’s model access.', retryable: false },
  quota: { code: 'UPSTREAM_ERROR', message: 'Check OpenAI API credits, billing, and project spending limits.', retryable: false },
  creditBalance: {
    code: 'UPSTREAM_ERROR',
    message: 'The OpenAI API credit balance is exhausted. Check API billing for this project or use a key from a funded project.',
    retryable: false,
  },
  rateLimit: { code: 'RATE_LIMITED', message: 'OpenAI is rate limiting requests. Wait before trying again.', retryable: true },
  images: { code: 'INVALID_REQUEST', message: 'OpenAI mode currently accepts text only. Remove the attachment and submit a question.', retryable: false },
  timeout: { code: 'TIMEOUT', message: 'OpenAI exceeded the Worker time limit. Try a shorter request or review the Worker timeout.', retryable: true },
  upstream: { code: 'UPSTREAM_ERROR', message: 'OpenAI could not complete the response. Check connectivity or service status before trying again.', retryable: true },
  incomplete: { code: 'UPSTREAM_ERROR', message: 'OpenAI ended the response without confirming completion.', retryable: false },
  geminiConfiguration: { code: 'INTERNAL_ERROR', message: 'Check the Gemini Worker settings and restart Wrangler.', retryable: false },
  geminiCredentials: { code: 'INTERNAL_ERROR', message: 'Google rejected the Gemini key. Check the key and project settings in Google AI Studio.', retryable: false },
  geminiAccess: { code: 'INTERNAL_ERROR', message: 'Google denied Gemini access for this project. Check its status in Google AI Studio.', retryable: false },
  geminiModel: { code: 'INTERNAL_ERROR', message: 'Check GEMINI_MODEL and its availability for your Google AI Studio project.', retryable: false },
  geminiRateLimit: { code: 'RATE_LIMITED', message: 'Gemini reports a rate or quota limit. Check your project usage in Google AI Studio before trying again.', retryable: false },
  geminiBilling: { code: 'UPSTREAM_ERROR', message: 'Gemini reports a billing or free-tier eligibility restriction. Check this project’s status in Google AI Studio.', retryable: false },
  geminiImages: { code: 'INVALID_REQUEST', message: 'Gemini mode currently accepts text only. Remove the attachment and submit a question.', retryable: false },
  geminiTimeout: { code: 'TIMEOUT', message: 'Gemini exceeded the Worker time limit. Try a shorter request or review GEMINI_TIMEOUT_MS.', retryable: true },
  geminiNetwork: { code: 'UPSTREAM_ERROR', message: 'The Worker could not connect to Google Gemini. Check your network connection and Gemini service status.', retryable: true },
  geminiUpstream: { code: 'UPSTREAM_ERROR', message: 'Gemini could not complete the response. Check your Google AI Studio project and Gemini service status.', retryable: true },
  geminiIncomplete: { code: 'UPSTREAM_ERROR', message: 'Gemini ended the response without confirming completion.', retryable: false },
  geminiBlocked: { code: 'UPSTREAM_ERROR', message: 'Gemini declined to finish this response. Try rephrasing the question.', retryable: false },
} as const satisfies Record<string, { code: AssistErrorCode; message: string; retryable: boolean }>

export function publicAssistMessage(code: AssistErrorCode, message?: string): string {
  const detail = Object.values(PROVIDER_ERRORS).find((error) => error.code === code && error.message === message)
  return detail?.message ?? ASSIST_ERROR_MESSAGES[code]
}
