import { History, Pencil, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { sessionTitleLimit } from '../../../common/sessionBridge'
import type { LoadedSession, SessionResult, SessionSummary } from '../../../common/sessionBridge'

interface SessionHistoryProps {
  selectedId?: string
  returnFocus: RefObject<HTMLButtonElement | null>
  onClose: () => void
  onNew: () => void
  onOpen: (loaded: LoadedSession) => void
  onDeleted: (sessionId: string) => void
}

const unavailable = { type: 'failure', reason: 'unavailable' } as const
const updatedTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function SessionHistory({ selectedId, returnFocus, onClose, onNew, onOpen, onDeleted }: SessionHistoryProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [listing, setListing] = useState<SessionResult<SessionSummary[]>>()
  const [refresh, setRefresh] = useState(0)
  const [selection, setSelection] = useState<{ kind: 'rename' | 'delete'; session: SessionSummary }>()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [operationError, setOperationError] = useState<string>()

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => {
      element?.close()
      returnFocus.current?.focus()
    }
  }, [returnFocus])

  useEffect(() => {
    let disposed = false
    void (window.sessions?.list() ?? Promise.resolve(unavailable)).catch(() => unavailable).then((result) => {
      if (!disposed) setListing(result)
    })
    return () => { disposed = true }
  }, [refresh])

  async function run<T>(
    operation: () => Promise<SessionResult<T>>, onSuccess: (value: T) => void,
  ) {
    setBusy(true)
    setOperationError(undefined)
    let result: SessionResult<T>
    try {
      result = await operation()
    } catch {
      result = unavailable
    }
    setBusy(false)
    if (result.type === 'ok') {
      setSelection(undefined)
      onSuccess(result.value)
    } else {
      setOperationError(result.reason === 'not-found'
        ? 'This session is no longer available. Close and reopen History to refresh the list.'
        : 'Could not update local history. Try again or restart Rehearsal.')
    }
  }

  function choose(kind: 'rename' | 'delete', session: SessionSummary) {
    setSelection({ kind, session })
    setTitle(session.title)
    setOperationError(undefined)
  }

  function rename() {
    if (busy || selection?.kind !== 'rename' || !title.trim()) return
    const { session } = selection
    void run(() => window.sessions.rename(session.id, title), (renamed) => {
      setListing((current) => current?.type === 'ok' ? {
        type: 'ok',
        value: [renamed, ...current.value.filter((entry) => entry.id !== renamed.id)].sort(
          (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
        ),
      } : current)
    })
  }

  function deleteSession() {
    if (busy || selection?.kind !== 'delete') return
    const { id } = selection.session
    void run(() => window.sessions.delete(id), () => {
      setListing((current) => current?.type === 'ok'
        ? { type: 'ok', value: current.value.filter((entry) => entry.id !== id) }
        : current)
      onDeleted(id)
    })
  }

  return (
    <dialog
      ref={dialog}
      className="settings-dialog history-dialog"
      aria-labelledby="history-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <div className="dialog-heading">
        <span className="panel-icon" aria-hidden="true"><History size={18} /></span>
        <h2 className="flex-1" id="history-title">Session history</h2>
        <button className="button icon-button" type="button" onClick={onClose} disabled={busy} aria-label="Close history">
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="history-body" aria-busy={busy || !listing}>
        {!listing && <p className="response-note" role="status">Loading sessions…</p>}
        {listing?.type === 'failure' && (
          <div className="grid gap-3">
            <p className="field-error" role="alert">Could not load local history. Retry or restart Rehearsal.</p>
            <div><button className="button secondary-button" type="button" onClick={() => {
              setListing(undefined)
              setRefresh((value) => value + 1)
            }}>Retry</button></div>
          </div>
        )}
        {listing?.type === 'ok' && (listing.value.length ? (
          <ul className="history-list">
            {listing.value.map((session) => (
              <li className="history-row" key={session.id}>
                <button
                  className="history-entry"
                  type="button"
                  aria-current={session.id === selectedId ? 'true' : undefined}
                  disabled={busy || Boolean(selection)}
                  onClick={() => void run(() => window.sessions.load(session.id), onOpen)}
                >
                  <span className="truncate" title={session.title}>{session.title}</span>
                  <time dateTime={session.updatedAt}>{updatedTime.format(new Date(session.updatedAt))}</time>
                </button>
                <button
                  className="button icon-button"
                  type="button"
                  disabled={busy || Boolean(selection)}
                  title="Rename session"
                  aria-label={`Rename ${session.title}`}
                  onClick={() => choose('rename', session)}
                ><Pencil size={15} aria-hidden="true" /></button>
                <button
                  className="button icon-button"
                  type="button"
                  disabled={busy || Boolean(selection)}
                  title="Delete session"
                  aria-label={`Delete ${session.title}`}
                  onClick={() => choose('delete', session)}
                ><Trash2 size={15} aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
        ) : <p className="response-note">No saved sessions yet.</p>)}

        {selection?.kind === 'rename' && (
          <form className="history-edit" onSubmit={(event) => { event.preventDefault(); rename() }}>
            <label className="field-label" htmlFor="session-title">Session title</label>
            <input
              id="session-title"
              className="field follow-up-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={sessionTitleLimit}
              disabled={busy}
              autoFocus
            />
            <div className="history-actions">
              <button className="button secondary-button" type="button" disabled={busy} onClick={() => setSelection(undefined)}>Cancel</button>
              <button className="button primary-button" type="submit" disabled={busy || !title.trim()}>Save title</button>
            </div>
          </form>
        )}
        {selection?.kind === 'delete' && (
          <section className="history-edit" aria-label="Confirm session deletion">
            <p>Delete <strong>{selection.session.title}</strong> and its messages from this device?</p>
            <div className="history-actions">
              <button className="button secondary-button" type="button" disabled={busy} onClick={() => setSelection(undefined)} autoFocus>Keep session</button>
              <button className="button primary-button" type="button" disabled={busy} onClick={deleteSession}>Delete session</button>
            </div>
          </section>
        )}
        {operationError && <p className="field-error" role="alert">{operationError}</p>}
      </div>

      <div className="dialog-actions">
        <button className="button secondary-button" type="button" onClick={onNew} disabled={busy}>New session</button>
      </div>
    </dialog>
  )
}
