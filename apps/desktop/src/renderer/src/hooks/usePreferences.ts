import { useState } from 'react'
import { defaultPreferences, parsePreferences, preferencesKey } from '../domain/preferences'
import type { Preferences } from '../domain/types'

export function usePreferences() {
  const [preferences, setPreferences] = useState(() => {
    try {
      return parsePreferences(window.localStorage.getItem(preferencesKey))
    } catch {
      return { ...defaultPreferences }
    }
  })
  const [saveFailed, setSaveFailed] = useState(false)

  function updatePreferences(next: Preferences) {
    setPreferences(next)
    try {
      window.localStorage.setItem(preferencesKey, JSON.stringify(next))
      setSaveFailed(false)
    } catch {
      setSaveFailed(true)
    }
  }

  return { preferences, updatePreferences, saveFailed }
}
