import { languages, responseModes, streamingSpeeds } from './types'
import type { Preferences } from './types'

export const preferencesKey = 'rehearsal.preferences.v1'
export const defaultPreferences: Preferences = {
  language: 'TypeScript',
  mode: 'Explanation',
  speed: 'Normal',
}

function readOption<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return options.find((option) => option === value) ?? fallback
}

export function parsePreferences(serialized: string | null): Preferences {
  try {
    const stored: unknown = JSON.parse(serialized ?? 'null')
    if (typeof stored !== 'object' || !stored || Array.isArray(stored)) {
      return { ...defaultPreferences }
    }

    const fields = stored as Record<string, unknown>
    return {
      language: readOption(fields.language, languages, defaultPreferences.language),
      mode: readOption(fields.mode, responseModes, defaultPreferences.mode),
      speed: readOption(fields.speed, streamingSpeeds, defaultPreferences.speed),
    }
  } catch {
    return { ...defaultPreferences }
  }
}
