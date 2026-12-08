import { ASSIST_ERROR_MESSAGES, ASSIST_LIMITS, ASSIST_VERSION, AssistRequestSchema } from '@rehearsal/shared'
import type { AssistImage, AssistMessage, AssistRequest } from '@rehearsal/shared'
import type { SessionMessage, TurnStatus } from '../../../common/sessionBridge'
import { assistModes } from './types'
import type { AttachmentMetadata, Preferences } from './types'

export type { TurnStatus } from '../../../common/sessionBridge'

export interface ConversationTurn {
  id: string
  question: string
  attachment?: AttachmentMetadata
  imageNotSaved?: boolean
  answer: string
  status: TurnStatus
  errorMessage?: string
}

export type ConversationAction =
  | { type: 'begin'; turn: ConversationTurn; followUp: boolean }
  | { type: 'chunk'; id: string; text: string }
  | { type: 'finish'; id: string; status: Exclude<TurnStatus, 'generating'>; errorMessage?: string }
  | { type: 'restore'; turns: ConversationTurn[] }
  | { type: 'clear' }

export function reduceConversation(
  turns: ConversationTurn[],
  action: ConversationAction,
): ConversationTurn[] {
  if (action.type === 'clear') return []
  if (action.type === 'restore') return action.turns
  if (action.type === 'begin') return action.followUp ? [...turns, action.turn] : [action.turn]

  const activeTurn = turns.at(-1)
  if (activeTurn?.id !== action.id || activeTurn.status !== 'generating') return turns

  const updatedTurn = action.type === 'chunk'
    ? { ...activeTurn, answer: activeTurn.answer + action.text }
    : { ...activeTurn, status: action.status, errorMessage: action.errorMessage }
  return [...turns.slice(0, -1), updatedTurn]
}

export function restoreConversation(messages: readonly SessionMessage[]): ConversationTurn[] {
  const turns: ConversationTurn[] = []
  for (let position = 0; position + 1 < messages.length; position += 2) {
    const question = messages[position]
    const answer = messages[position + 1]
    turns.push({
      id: answer.id,
      question: question.content,
      answer: answer.content,
      status: answer.status === 'generating' ? 'interrupted' : answer.status,
      imageNotSaved: question.hadImage,
    })
  }
  return turns
}

export function getCompletedHistory(turns: readonly ConversationTurn[]): AssistMessage[] {
  return turns.flatMap((turn): AssistMessage[] => {
    if (turn.status !== 'completed') return []
    const question = turn.question || (turn.imageNotSaved ? '[Original image unavailable]' : turn.attachment ? '[Image attachment]' : '')
    if (!question.trim() || !turn.answer.trim()) return []
    return [{ role: 'user', content: question }, { role: 'assistant', content: turn.answer }]
  })
}

export function prepareConversationRequest(
  request: { requestId: string; question: string; image?: AssistImage },
  { language, mode }: Pick<Preferences, 'language' | 'mode'>,
  priorTurns: readonly ConversationTurn[],
): { data: AssistRequest } | { error: string } {
  const parsed = AssistRequestSchema.safeParse({
    ...request,
    version: ASSIST_VERSION,
    language,
    mode: assistModes[mode],
    history: getCompletedHistory(priorTurns),
  })
  if (parsed.success) return { data: parsed.data }

  const field = parsed.error.issues[0]?.path[0]
  if (field === 'history') return { error: 'This follow-up exceeds the history limits. Start a new question to continue.' }
  if (field === 'image') return { error: 'Use a supported image up to 10 MiB with a filename of at most 255 characters.' }
  if (field === 'question') {
    return { error: 'Enter a question of up to ' + ASSIST_LIMITS.questionCodeUnits.toLocaleString() + ' characters or attach an image.' }
  }
  return { error: ASSIST_ERROR_MESSAGES.INVALID_REQUEST }
}

export function canFollowUp(turns: readonly ConversationTurn[]): boolean {
  return turns.some((turn) =>
    (turn.status === 'completed' || turn.status === 'stopped' || turn.status === 'limited') &&
    Boolean(turn.answer.trim()),
  )
}
