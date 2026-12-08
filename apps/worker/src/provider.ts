import { PROVIDER_ERRORS } from '@rehearsal/shared'

export interface ProviderEnv {
  ASSIST_PROVIDER?: string
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_MAX_OUTPUT_TOKENS?: string
  OPENAI_TIMEOUT_MS?: string
  GEMINI_API_KEY?: string
  GEMINI_MODEL?: string
  GEMINI_MAX_OUTPUT_TOKENS?: string
  GEMINI_TIMEOUT_MS?: string
}

export type ProviderProblem = keyof typeof PROVIDER_ERRORS

export class ProviderFailure extends Error {
  constructor(readonly problem: ProviderProblem) {
    super(PROVIDER_ERRORS[problem].message)
  }
}

export function providerMode(env: ProviderEnv): 'mock' | 'openai' | 'gemini' {
  const mode = env.ASSIST_PROVIDER ?? 'mock'
  if (mode === 'mock' || mode === 'openai' || mode === 'gemini') return mode
  throw new ProviderFailure('configuration')
}

export function numberSetting(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
  problem: 'configuration' | 'geminiConfiguration' = 'configuration',
): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!/^\d+$/.test(value) || parsed < min || parsed > max) throw new ProviderFailure(problem)
  return parsed
}

