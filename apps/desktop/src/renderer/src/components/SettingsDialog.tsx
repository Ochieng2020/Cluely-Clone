import { Settings2, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { languages, responseModes, streamingSpeeds } from '../domain/types'
import type { Preferences } from '../domain/types'

interface SettingsDialogProps {
  open: boolean
  preferences: Preferences
  saveFailed: boolean
  returnFocus: RefObject<HTMLButtonElement | null>
  onChange: (preferences: Preferences) => void
  onClose: () => void
}

export function SettingsDialog({
  open, preferences, saveFailed, returnFocus, onChange, onClose,
}: SettingsDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const languageField = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    const element = dialog.current
    if (open && !element?.open) {
      element?.showModal()
      languageField.current?.focus()
    } else if (!open && element?.open) {
      element.close()
      returnFocus.current?.focus()
    }
  }, [open, returnFocus])

  return (
    <dialog
      ref={dialog}
      className="settings-dialog"
      aria-labelledby="settings-title"
      aria-describedby="settings-description"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="dialog-heading">
        <span className="panel-icon" aria-hidden="true"><Settings2 size={18} /></span>
        <div className="min-w-0 flex-1">
          <h2 id="settings-title">Demo preferences</h2>
          <p id="settings-description">Changes apply to the next response and save on this device.</p>
        </div>
        <button className="button icon-button" type="button" onClick={onClose} aria-label="Close settings">
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-fields">
        <label className="grid gap-2">
          <span className="field-label">Preferred coding language</span>
          <select
            ref={languageField}
            className="field select-field"
            value={preferences.language}
            onChange={(event) => onChange({ ...preferences, language: event.target.value as Preferences['language'] })}
          >
            {languages.map((language) => <option key={language}>{language}</option>)}
          </select>
        </label>
        <label className="grid gap-2">
          <span className="field-label">Default response mode</span>
          <select
            className="field select-field"
            value={preferences.mode}
            onChange={(event) => onChange({ ...preferences, mode: event.target.value as Preferences['mode'] })}
          >
            {responseModes.map((mode) => <option key={mode}>{mode}</option>)}
          </select>
        </label>
        <label className="grid gap-2">
          <span className="field-label">Mock streaming speed</span>
          <select
            className="field select-field"
            value={preferences.speed}
            onChange={(event) => onChange({ ...preferences, speed: event.target.value as Preferences['speed'] })}
          >
            {streamingSpeeds.map((speed) => <option key={speed}>{speed}</option>)}
          </select>
        </label>
        {saveFailed && <p className="field-error" role="alert">Preferences could not be saved for the next launch.</p>}
      </div>

      <div className="dialog-actions">
        <button className="button primary-button" type="button" onClick={onClose}>Done</button>
      </div>
    </dialog>
  )
}
