import { Command, FlaskConical, History, Settings, ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { ConversationPanel } from './components/ConversationPanel'
import { QuestionPanel } from './components/QuestionPanel'
import { SessionHistory } from './components/SessionHistory'
import { SettingsDialog } from './components/SettingsDialog'
import { useAttachment } from './hooks/useAttachment'
import { useConversation } from './hooks/useConversation'
import { usePreferences } from './hooks/usePreferences'

export function App() {
  const [question, setQuestion] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const historyButton = useRef<HTMLButtonElement>(null)
  const attachment = useAttachment()
  const conversation = useConversation()
  const providerLabel = conversation.provider === 'gemini' ? ' · Gemini' :
    conversation.provider === 'openai' ? ' · OpenAI' :
    conversation.provider === 'mock' ? ' · Mock responses' : ''
  const { preferences, updatePreferences, saveFailed } = usePreferences()

  function generate() {
    if (conversation.generating || attachment.checking || (!question.trim() && !attachment.image)) return
    void conversation.submit(question, preferences, {
      attachment: attachment.image,
      onAccepted: () => setFollowUp(''),
    })
  }

  function sendFollowUp() {
    if (!conversation.followUpEnabled || !followUp.trim()) return
    void conversation.submit(followUp, preferences, {
      followUp: true,
      onAccepted: () => setFollowUp(''),
    })
  }

  function clearDrafts() {
    attachment.clear()
    setQuestion('')
    setFollowUp('')
  }

  function clearSession() {
    conversation.clear()
    clearDrafts()
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-inner">
          <div className="flex items-center gap-3">
            <span className="brand-mark" aria-hidden="true"><Command size={20} strokeWidth={2} /></span>
            <span className="brand-name">Rehearsal</span>
          </div>
          <div className="header-actions">
            <span className="demo-pill"><FlaskConical size={14} aria-hidden="true" /> Local Worker{providerLabel}</span>
            <button
              className="button secondary-button"
              type="button"
              ref={historyButton}
              onClick={() => setHistoryOpen(true)}
              disabled={conversation.generating}
              aria-label="History"
              aria-haspopup="dialog"
            >
              <History size={16} aria-hidden="true" /> <span className="header-action-label">History</span>
            </button>
            <button
              className="button settings-button"
              type="button"
              ref={settingsButton}
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              aria-haspopup="dialog"
            >
              <Settings size={16} aria-hidden="true" /> <span className="header-action-label">Settings</span>
            </button>
          </div>
        </div>
      </header>

      <main className="workspace">
        <div className="workspace-intro">
          <h1>Interview workspace</h1>
          <p>Practice a coding problem or rehearse an interview answer.</p>
          {conversation.saveFailed && <p className="field-error" role="alert">
            Some of this conversation may be unsaved. Copy what you want to keep before leaving. Restart Rehearsal if saving keeps failing.
          </p>}
        </div>

        <div className="workspace-panels">
          <QuestionPanel
            question={question}
            onQuestionChange={setQuestion}
            attachment={attachment}
            preferences={preferences}
            generating={conversation.generating}
            submissionError={conversation.submissionError?.followUp ? undefined : conversation.submissionError?.message}
            onGenerate={generate}
            onStop={conversation.stop}
            onClear={clearSession}
            hasSession={Boolean(question || attachment.image || attachment.error ||
              attachment.checking || conversation.turns.length)}
          />
          <ConversationPanel
            turns={conversation.turns}
            generating={conversation.generating}
            followUp={followUp}
            followUpEnabled={conversation.followUpEnabled}
            submissionError={conversation.submissionError?.followUp ? conversation.submissionError.message : undefined}
            onFollowUpChange={setFollowUp}
            onSendFollowUp={sendFollowUp}
            onStop={conversation.stop}
          />
        </div>

        <footer className="workspace-footer">
          <ShieldCheck size={14} aria-hidden="true" />
          <span>{conversation.provider === 'gemini' ? 'Text requests are sent to Google Gemini.' :
            conversation.provider === 'openai' ? 'Text requests are sent to OpenAI.' :
            conversation.provider === 'mock' ? 'Mock requests stay on this device.' : 'Provider status is supplied by the local Worker.'}</span>
        </footer>
      </main>

      {historyOpen && <SessionHistory
        selectedId={conversation.sessionId}
        returnFocus={historyButton}
        onClose={() => setHistoryOpen(false)}
        onNew={() => {
          clearSession()
          setHistoryOpen(false)
        }}
        onOpen={(loaded) => {
          if (conversation.reopen(loaded)) {
            clearDrafts()
            setHistoryOpen(false)
          }
        }}
        onDeleted={(id) => { if (conversation.sessionId === id) clearSession() }}
      />}

      <SettingsDialog
        open={settingsOpen}
        preferences={preferences}
        saveFailed={saveFailed}
        onChange={updatePreferences}
        onClose={() => setSettingsOpen(false)}
        returnFocus={settingsButton}
      />
    </div>
  )
}
