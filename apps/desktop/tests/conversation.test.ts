import { expect, it } from 'vitest'
import { ASSIST_LIMITS } from '@rehearsal/shared'
import { canFollowUp, getCompletedHistory, prepareConversationRequest, reduceConversation } from '../src/renderer/src/domain/conversation'
import type { ConversationTurn } from '../src/renderer/src/domain/conversation'

function begin(turns: ConversationTurn[], id: string, followUp = false) {
  return reduceConversation(turns, {
    type: 'begin',
    turn: { id, question: 'Practice question', answer: '', status: 'generating' },
    followUp,
  })
}

it('drops output from a cleared request before and after the next session begins', () => {
  let turns = begin([], 'previous')
  turns = reduceConversation(turns, { type: 'clear' })
  expect(reduceConversation(turns, { type: 'chunk', id: 'previous', text: 'stale' })).toEqual([])

  turns = begin(turns, 'current')
  expect(reduceConversation(turns, { type: 'chunk', id: 'previous', text: 'stale' })).toBe(turns)
  expect(reduceConversation(turns, { type: 'finish', id: 'previous', status: 'completed' })).toBe(turns)
  expect(reduceConversation(turns, { type: 'chunk', id: 'current', text: 'new' })[0].answer).toBe('new')
})

it('preserves partial output on Stop and allows a follow-up while excluding the partial turn from history', () => {
  let turns = begin([], 'original')
  expect(canFollowUp(reduceConversation(turns, { type: 'finish', id: 'original', status: 'stopped' }))).toBe(false)

  turns = reduceConversation(turns, { type: 'chunk', id: 'original', text: 'Partial answer' })
  turns = reduceConversation(turns, { type: 'finish', id: 'original', status: 'stopped' })
  expect(reduceConversation(turns, { type: 'chunk', id: 'original', text: 'late' })).toBe(turns)
  expect(turns[0]).toMatchObject({ answer: 'Partial answer', status: 'stopped' })
  expect(canFollowUp(turns)).toBe(true)
  expect(getCompletedHistory(turns)).toEqual([])
  expect(begin(turns, 'follow-up', true).map((turn) => turn.id)).toEqual(['original', 'follow-up'])
})

it('serializes only completed prior turns and keeps image-only turns in order', () => {
  const turns: ConversationTurn[] = [
    { id: 'one', question: 'First?', answer: '  Markdown\n', status: 'completed' },
    { id: 'two', question: 'Stopped?', answer: 'Partial', status: 'stopped' },
    { id: 'three', question: 'Failed?', answer: 'Partial', status: 'error' },
    { id: 'four', question: 'Limited?', answer: 'Partial', status: 'limited' },
    { id: 'five', question: 'Interrupted?', answer: 'Partial', status: 'interrupted' },
    { id: 'empty', question: 'No answer?', answer: '  ', status: 'completed' },
    {
      id: 'six',
      question: '',
      attachment: { name: 'private.png', type: 'image/png', size: 42 },
      answer: 'Image demo',
      status: 'completed',
    },
  ]
  expect(getCompletedHistory(turns)).toEqual([
    { role: 'user', content: 'First?' },
    { role: 'assistant', content: '  Markdown\n' },
    { role: 'user', content: '[Image attachment]' },
    { role: 'assistant', content: 'Image demo' },
  ])
})

const followUp = { requestId: '550e8400-e29b-41d4-a716-446655440000', question: 'Why does that work?' }

it('uses the latest selections and sends the current question separately from chronological history', () => {
  const turns: ConversationTurn[] = [
    { id: 'one', question: 'How can I solve Two Sum?', answer: 'Think about complements.', status: 'completed' },
    { id: 'two', question: 'Another hint?', answer: 'Store seen numbers in a map.', status: 'completed' },
  ]
  const first = prepareConversationRequest(followUp, { mode: 'Hint', language: 'Python' }, turns)
  const next = prepareConversationRequest(followUp, { mode: 'Full solution', language: 'Java' }, turns)
  expect(first).toMatchObject({ data: { mode: 'hint', language: 'Python' } })
  expect(next).toMatchObject({ data: {
    question: followUp.question,
    mode: 'full_solution',
    language: 'Java',
    history: [
      { role: 'user', content: turns[0].question }, { role: 'assistant', content: turns[0].answer },
      { role: 'user', content: turns[1].question }, { role: 'assistant', content: turns[1].answer },
    ],
  } })
})

it('keeps all exchanges at the history limits and returns a visible notice when any bound is exceeded', () => {
  const turns: ConversationTurn[] = Array.from({ length: ASSIST_LIMITS.historyMessages / 2 }, (_, index) => ({
    id: String(index), question: 'q'.repeat(3000), answer: 'a'.repeat(3000), status: 'completed',
  }))
  const preferences = { mode: 'Explanation', language: 'Python' } as const
  expect(prepareConversationRequest(followUp, preferences, turns)).toMatchObject({
    data: { history: getCompletedHistory(turns) },
  })
  const notice = { error: 'This follow-up exceeds the history limits. Start a new question to continue.' }
  const turn = turns[0]
  const shortTurn = { ...turn, question: 'Question', answer: 'Answer' }
  expect(prepareConversationRequest(followUp, preferences, [...turns.map(() => shortTurn), shortTurn])).toEqual(notice)
  expect(prepareConversationRequest(followUp, preferences, [...turns.slice(1), { ...turn, answer: turn.answer + 'a' }])).toEqual(notice)
  expect(prepareConversationRequest(followUp, preferences, [{ ...turn, answer: 'a'.repeat(ASSIST_LIMITS.historyMessageCodeUnits + 1) }])).toEqual(notice)
})
