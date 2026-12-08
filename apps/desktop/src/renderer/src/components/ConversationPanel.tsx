import { ArrowUp, Check, Copy, MessageSquareText, Square } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import type { ConversationTurn, TurnStatus } from '../domain/conversation'
import { suggestFollowUp } from '@rehearsal/assist-mock'

interface ConversationPanelProps {
  turns: ConversationTurn[]
  generating: boolean
  followUp: string
  followUpEnabled: boolean
  submissionError?: string
  onFollowUpChange: (text: string) => void
  onSendFollowUp: () => void
  onStop: () => void
}

const statusLabels: Record<TurnStatus, string> = {
  generating: 'Generating',
  completed: 'Complete',
  limited: 'Output limited',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
  error: 'Error',
}

function CopyAnswer({ answer }: { answer: string }) {
  const [feedback, setFeedback] = useState<{ status: 'copied' | 'failed' }>()
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(undefined), 2200)
    return () => clearTimeout(timer)
  }, [feedback])

  async function copy() {
    let result: 'copied' | 'failed'
    try {
      await navigator.clipboard.writeText(answer)
      result = 'copied'
    } catch {
      result = 'failed'
    }
    setFeedback({ status: result })
  }

  return (
    <button className="button secondary-button copy-button" type="button" onClick={() => void copy()} disabled={!answer.trim()}>
      {feedback?.status === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      <span aria-live="polite">
        {feedback?.status === 'copied' ? 'Copied' : feedback?.status === 'failed' ? 'Copy failed' : 'Copy answer'}
      </span>
    </button>
  )
}

const Turn = memo(function Turn({ turn }: { turn: ConversationTurn }) {
  return (
    <article className="turn">
      <div className="user-message">
        <span className="message-label">You</span>
        {turn.question && <p className="user-question">{turn.question}</p>}
        {turn.attachment && <p className="turn-attachment">Attached image · {turn.attachment.name}</p>}
        {turn.imageNotSaved && <p className="turn-attachment">Original image not saved</p>}
      </div>
      <div className="answer-message">
        <div className="answer-meta">
          <span className="message-label">Answer</span>
          <span className="turn-status" data-status={turn.status} role="status">{statusLabels[turn.status]}</span>
        </div>
        {turn.answer && (
          <div className="markdown">
            <Markdown skipHtml disallowedElements={['a', 'img']} unwrapDisallowed>
              {turn.answer}
            </Markdown>
          </div>
        )}
        {!turn.answer && turn.status === 'generating' && <p className="response-note">Preparing a response…</p>}
        {!turn.answer && turn.status === 'stopped' && <p className="response-note">Stopped before the response arrived.</p>}
        {turn.status === 'limited' && <p className="response-note">The response reached its output limit.</p>}
        {turn.status === 'interrupted' && (
          <p className="field-error" role="alert">{turn.errorMessage ?? 'The stream ended before the response finished.'}</p>
        )}
        {turn.status === 'error' && (
          <p className="field-error" role="alert">{turn.errorMessage ?? 'The response failed.'}</p>
        )}
      </div>
    </article>
  )
})

export function ConversationPanel({
  turns, generating, followUp, followUpEnabled, submissionError, onFollowUpChange, onSendFollowUp, onStop,
}: ConversationPanelProps) {
  const scrollArea = useRef<HTMLDivElement>(null)
  const followBottom = useRef(true)
  const previousSession = useRef<string | undefined>(undefined)
  const session = turns[0]?.id
  const latestTurn = turns.at(-1)
  const suggestion = suggestFollowUp(turns.find((turn) => turn.status === 'completed')?.question ?? '')

  useLayoutEffect(() => {
    if (previousSession.current !== session) {
      previousSession.current = session
      followBottom.current = true
    }
    const area = scrollArea.current
    if (area && followBottom.current) area.scrollTop = area.scrollHeight
  }, [turns, session])

  return (
    <section className="panel conversation-panel" aria-labelledby="conversation-title">
      <div className="panel-heading">
        <span className="panel-icon" aria-hidden="true"><MessageSquareText size={18} /></span>
        <div className="min-w-0 flex-1">
          <h2 id="conversation-title">Answer</h2>
          <p>Review responses and ask follow-ups.</p>
        </div>
        <div className="answer-actions">
          {generating && (
            <button className="button secondary-button" type="button" onClick={onStop}>
              <Square size={13} aria-hidden="true" /> Stop
            </button>
          )}
          <CopyAnswer key={latestTurn?.id ?? 'empty'} answer={latestTurn?.answer ?? ''} />
        </div>
      </div>

      <div
        className="conversation-scroll"
        ref={scrollArea}
        tabIndex={turns.length ? 0 : undefined}
        role="region"
        aria-label="Conversation"
        onScroll={(event) => {
          const area = event.currentTarget
          followBottom.current = area.scrollHeight - area.scrollTop - area.clientHeight < 72
        }}
      >
        {turns.length ? (
          <div className="conversation-turns">
            {turns.map((turn) => <Turn key={turn.id} turn={turn} />)}
          </div>
        ) : (
          <div className="empty-answer">
            <span className="empty-icon" aria-hidden="true"><MessageSquareText size={29} strokeWidth={1.5} /></span>
            <h3>Your answer will appear here</h3>
            <p>Enter a question or choose a sample, then select Generate to see a demo response.</p>
          </div>
        )}
      </div>

      <form
        className="follow-up-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (followUpEnabled && followUp.trim()) onSendFollowUp()
        }}
      >
        <label className="field-label" htmlFor="follow-up">Follow-up question</label>
        <div className="follow-up-row">
          <input
            id="follow-up"
            className="field follow-up-input"
            value={followUp}
            aria-describedby={submissionError ? 'follow-up-error' : undefined}
            onChange={(event) => onFollowUpChange(event.target.value)}
            placeholder={followUpEnabled ? suggestion ?? 'Ask about the answer…' : 'Available after an answer'}
            disabled={!followUpEnabled}
          />
          <button
            className="button primary-button send-button"
            type="submit"
            disabled={!followUpEnabled || !followUp.trim()}
            aria-label="Send follow-up"
            title="Send follow-up"
          >
            <ArrowUp size={19} aria-hidden="true" />
          </button>
        </div>
        {submissionError && <p className="field-error" role="alert" id="follow-up-error">{submissionError}</p>}
      </form>
    </section>
  )
}
