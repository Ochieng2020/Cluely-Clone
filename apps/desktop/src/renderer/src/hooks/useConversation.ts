import {
  AssistStreamError,
  createAssistStreamValidator,
  publicAssistMessage,
} from '@rehearsal/shared'
import type { AssistImage } from '@rehearsal/shared'
import type { WorkerProvider } from '../../../common/assistBridge'
import type { LoadedSession } from '../../../common/sessionBridge'
import { useEffect, useReducer, useRef, useState } from 'react'
import { readAttachmentBase64 } from '../domain/attachment'
import { canFollowUp, prepareConversationRequest, reduceConversation, restoreConversation } from '../domain/conversation'
import type { Preferences, SelectedAttachment } from '../domain/types'
import { streamWorkerAnswer, WorkerAssistError } from '../domain/workerAssist'

interface ActiveRequest {
  id: string
  controller: AbortController
  discarded: boolean
}

interface SubmissionError {
  followUp: boolean
  message: string
}

interface SubmitOptions {
  followUp?: boolean
  attachment?: SelectedAttachment
  onAccepted?: () => void
}

export function useConversation() {
  const [provider, setProvider] = useState<WorkerProvider>()
  const [turns, dispatch] = useReducer(reduceConversation, [])
  const [generating, setGenerating] = useState(false)
  const [sessionId, setSessionId] = useState<string>()
  const [saveFailed, setSaveFailed] = useState(false)
  const [submissionError, setSubmissionError] = useState<SubmissionError>()
  const active = useRef<ActiveRequest | null>(null)

  useEffect(() => {
    let disposed = false
    const refresh = () => {
      void window.assist?.status().then((mode) => {
        if (!disposed && !active.current) setProvider(mode)
      }).catch(() => {})
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      disposed = true
      window.removeEventListener('focus', refresh)
    }
  }, [])

  useEffect(() => () => {
    const previous = active.current
    active.current = null
    previous?.controller.abort()
  }, [])

  const followUpEnabled = !generating && canFollowUp(turns)

  async function submit(
    text: string,
    preferences: Preferences,
    options: SubmitOptions = {},
  ) {
    const question = text.trim()
    const { followUp = false, attachment, onAccepted } = options
    if (active.current || (!question && !attachment) || (followUp && !followUpEnabled)) return

    const request = { id: crypto.randomUUID(), controller: new AbortController(), discarded: false }
    const { signal } = request.controller
    const { language, mode, speed } = preferences
    const targetSession = followUp ? (saveFailed ? null : sessionId ?? null) : undefined
    active.current = request
    setGenerating(true)
    setSubmissionError(undefined)
    let began = false

    try {
      let image: AssistImage | undefined
      if (attachment) {
        const data = await readAttachmentBase64(attachment.file, signal)
        if (active.current !== request || signal.aborted) return
        image = { mediaType: attachment.metadata.type, data, filename: attachment.metadata.name }
      }

      const outgoing = prepareConversationRequest(
        { requestId: request.id, question: text, image },
        { language, mode },
        followUp ? turns : [],
      )
      if ('error' in outgoing) {
        setSubmissionError({ followUp, message: outgoing.error })
        return
      }

      if (!followUp) {
        setSessionId(undefined)
        setSaveFailed(false)
      }
      dispatch({
        type: 'begin',
        turn: {
          id: request.id,
          question: outgoing.data.question,
          attachment: attachment?.metadata,
          answer: '',
          status: 'generating',
        },
        followUp,
      })
      began = true
      onAccepted?.()

      const validator = createAssistStreamValidator(request.id)
      for await (const event of streamWorkerAnswer(outgoing.data, {
        speed, signal, sessionId: targetSession, onProvider: setProvider,
        onPersistence: (persistence) => {
          if (active.current !== request || request.discarded) return
          if (persistence.session) setSessionId(persistence.session.id)
          setSaveFailed(persistence.saveFailed)
        },
      })) {
        if (active.current !== request) return
        validator.accept(event)
        if (event.type === 'delta') dispatch({ type: 'chunk', id: request.id, text: event.text })
      }
      if (active.current !== request) return

      const terminal = validator.finish()
      if (terminal.type === 'error') {
        dispatch({
          type: 'finish',
          id: request.id,
          status: 'error',
          errorMessage: publicAssistMessage(terminal.code, terminal.message),
        })
      } else {
        dispatch({
          type: 'finish',
          id: request.id,
          status: terminal.finishReason === 'length' ? 'limited' : 'completed',
        })
      }
    } catch (error) {
      if (active.current !== request || signal.aborted) return
      if (!began) {
        setSubmissionError({ followUp, message: 'The attachment could not be read. Choose the file again.' })
      } else {
        const interrupted = (error instanceof AssistStreamError && error.kind === 'interrupted') ||
          (error instanceof WorkerAssistError && error.failure.kind === 'interrupted')
        dispatch({
          type: 'finish',
          id: request.id,
          status: interrupted ? 'interrupted' : 'error',
          errorMessage: error instanceof WorkerAssistError ? error.message : undefined,
        })
      }
    } finally {
      if (active.current === request) {
        active.current = null
        setGenerating(false)
      }
    }
  }

  function stop() {
    const request = active.current
    if (!request || request.controller.signal.aborted) return
    const { controller, id } = request
    controller.abort()
    dispatch({ type: 'finish', id, status: 'stopped' })
  }

  function clear() {
    const request = active.current
    if (request) {
      request.discarded = true
      request.controller.abort()
    }
    setSessionId(undefined)
    setSaveFailed(false)
    setSubmissionError(undefined)
    dispatch({ type: 'clear' })
  }

  function reopen({ session, messages }: LoadedSession) {
    if (active.current) return false
    setSessionId(session.id)
    setSaveFailed(false)
    setSubmissionError(undefined)
    dispatch({ type: 'restore', turns: restoreConversation(messages) })
    return true
  }

  return { turns, provider, generating, followUpEnabled, submissionError, sessionId, saveFailed, submit, stop, clear, reopen }
}
