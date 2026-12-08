import { ArrowUpRight, Braces, Code2, ImagePlus, MessageCircle, PenLine, Sparkles, Square, X } from 'lucide-react'
import { useRef } from 'react'
import { imageAccept } from '../domain/attachment'
import { sampleQuestions } from '@rehearsal/assist-mock'
import type { Preferences } from '../domain/types'
import type { useAttachment } from '../hooks/useAttachment'

interface QuestionPanelProps {
  question: string
  onQuestionChange: (text: string) => void
  attachment: ReturnType<typeof useAttachment>
  preferences: Preferences
  generating: boolean
  submissionError?: string
  hasSession: boolean
  onGenerate: () => void
  onStop: () => void
  onClear: () => void
}

export function QuestionPanel({
  question, onQuestionChange, attachment, preferences, generating, submissionError, hasSession, onGenerate, onStop, onClear,
}: QuestionPanelProps) {
  const questionInput = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const hasQuestion = Boolean(question.trim())
  const whitespaceOnly = Boolean(question && !hasQuestion && !attachment.image)
  const ready = !generating && !attachment.checking && Boolean(hasQuestion || attachment.image)

  function loadSample(text: string) {
    onQuestionChange(text)
    questionInput.current?.focus()
  }

  return (
    <section className="panel question-panel" aria-labelledby="question-title">
      <div className="panel-heading">
        <span className="panel-icon" aria-hidden="true"><PenLine size={18} /></span>
        <div className="min-w-0">
          <h2 id="question-title">Question</h2>
          <p>Start a new practice question.</p>
        </div>
      </div>

      <div className="question-body">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (ready) onGenerate()
          }}
        >
          <div className="grid gap-2">
            <label className="field-label" htmlFor="question">Your question</label>
            <textarea
              id="question"
              className="field question-input"
              ref={questionInput}
              value={question}
              aria-invalid={whitespaceOnly || undefined}
              aria-describedby={whitespaceOnly ? 'question-error' : undefined}
              onChange={(event) => onQuestionChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.ctrlKey && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (ready && !event.repeat) onGenerate()
                }
              }}
              placeholder="Enter an interview question or describe a coding problem…"
            />
            {whitespaceOnly && (
              <p className="field-error" id="question-error">Enter a question or attach an image.</p>
            )}
          </div>

          <div className="grid gap-2">
            <input
              ref={fileInput}
              className="hidden"
              type="file"
              accept={imageAccept}
              aria-label="Choose an image"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void attachment.select(file)
                event.target.value = ''
              }}
            />
            {attachment.image ? (
              <div className="attachment-preview">
                <img src={attachment.image.previewUrl} alt="" />
                <div className="min-w-0 flex-1">
                  <p className="attachment-name truncate" title={attachment.image.metadata.name}>
                    {attachment.image.metadata.name}
                  </p>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    disabled={attachment.checking}
                    aria-label="Replace image"
                  >
                    {attachment.checking ? 'Checking image…' : 'Replace image'}
                  </button>
                </div>
                <button className="button icon-button" type="button" aria-label="Remove image" onClick={attachment.clear}>
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                className="attachment-picker"
                type="button"
                onClick={() => fileInput.current?.click()}
                disabled={attachment.checking}
                aria-describedby="image-limits"
              >
                <span className="attachment-icon" aria-hidden="true"><ImagePlus size={19} /></span>
                <span className="min-w-0">
                  <span className="attachment-name block">{attachment.checking ? 'Checking image…' : 'Attach an image'}</span>
                  <span className="attachment-help block" id="image-limits">PNG, JPEG, or WebP · Up to 10 MiB</span>
                </span>
              </button>
            )}
            {attachment.error && <p className="field-error" role="alert">{attachment.error}</p>}
          </div>

          <div className="composer-actions">
            {generating ? (
              <button key="stop" className="button primary-button" type="button" onClick={onStop}>
                <Square size={15} aria-hidden="true" /> Stop
              </button>
            ) : (
              <button
                key="generate"
                className="button primary-button"
                type="submit"
                aria-keyshortcuts="Control+Enter"
                disabled={!ready}
              >
                <Sparkles size={16} aria-hidden="true" /> Generate
              </button>
            )}
            <button className="button secondary-button" type="button" disabled={!hasSession} onClick={onClear}>
              Clear
            </button>
            <span className="shortcut ml-auto" aria-hidden="true"><kbd>Ctrl</kbd> + <kbd>Enter</kbd></span>
          </div>
          {submissionError && <p className="field-error" role="alert">{submissionError}</p>}
        </form>

        <div className="sample-list">
          <h3>Try a sample question</h3>
          <button type="button" className="sample-button" onClick={() => loadSample(sampleQuestions.coding)}>
            <Code2 size={17} aria-hidden="true" />
            <span>Two Sum</span>
            <ArrowUpRight size={14} className="sample-arrow" aria-hidden="true" />
          </button>
          <button type="button" className="sample-button" onClick={() => loadSample(sampleQuestions.behavioral)}>
            <MessageCircle size={16} aria-hidden="true" />
            <span>Disagreement with a teammate</span>
            <ArrowUpRight size={14} className="sample-arrow" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="question-footer">
        <Braces size={15} aria-hidden="true" />
        <span>{preferences.language}</span>
        <span className="footer-dot" aria-hidden="true" />
        <span>{preferences.mode}</span>
      </div>
    </section>
  )
}
