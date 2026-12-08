import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SessionRecording } from '../src/main/sessionRecording'
import { SessionStore } from '../src/main/sessionStore'
import { prepareConversationRequest, restoreConversation } from '../src/renderer/src/domain/conversation'

const temporaryRoot = resolve(tmpdir())
let directory: string
let path: string
let store: SessionStore | undefined

beforeEach(() => {
  directory = mkdtempSync(join(temporaryRoot, 'rehearsal-session-test-'))
  path = join(directory, 'sessions.sqlite')
  store = new SessionStore(path)
})

afterEach(() => {
  vi.useRealTimers()
  store?.close()
  store = undefined
  if (dirname(resolve(directory)) === temporaryRoot) rmSync(directory, { recursive: true, force: true })
})

function begin(question: string, sessionId?: string, hadImage = false, requestId = randomUUID()) {
  const session = store!.beginTurn(sessionId, { requestId, question, hadImage })
  if (!session) throw new Error('Fixture session should exist.')
  return { session, requestId }
}

function reopen() {
  store?.close()
  store = undefined
  store = new SessionStore(path)
  return store
}

it('bootstraps an empty database once and rejects an unknown schema version', () => {
  expect(store!.list()).toEqual([])
  expect(reopen().list()).toEqual([])
  using inspection = new DatabaseSync(path)
  expect(inspection.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 })
  inspection.exec('PRAGMA user_version = 999')
  expect(reopen).toThrow('Unsupported session schema version')
  expect(inspection.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 999 })
})

it('preserves ordered exchanges and sorts sessions after reopening and renaming', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-09T10:00:00.000Z'))
  const first = begin('  How do maps\nwork?  ')
  store!.saveAnswer(first.session.id, first.requestId, 'They associate keys with values.', 'completed')
  const next = begin('What are collisions?', first.session.id)
  store!.saveAnswer(first.session.id, next.requestId, 'Two keys can hash to the same bucket.', 'limited')

  vi.setSystemTime(new Date('2026-12-09T11:00:00.000Z'))
  const second = begin('Separate question')
  store!.saveAnswer(second.session.id, second.requestId, 'Stopped midway', 'stopped')
  expect(reopen().list().map(({ id }) => id)).toEqual([second.session.id, first.session.id])
  expect(store!.load(first.session.id)).toMatchObject({
    session: { title: 'How do maps work?', createdAt: '2026-12-09T10:00:00.000Z' },
    messages: [
      { position: 0, role: 'user', content: '  How do maps\nwork?  ' },
      { position: 1, role: 'assistant', id: first.requestId, content: 'They associate keys with values.', status: 'completed' },
      { position: 2, role: 'user', content: 'What are collisions?' },
      { position: 3, role: 'assistant', id: next.requestId, content: 'Two keys can hash to the same bucket.', status: 'limited' },
    ],
  })

  vi.setSystemTime(new Date('2026-12-09T12:00:00.000Z'))
  const title = "Maps'); DROP TABLE sessions; --"
  expect(store!.rename(first.session.id, title)).toMatchObject({ title, updatedAt: '2026-12-09T12:00:00.000Z' })
  expect(reopen().list().map(({ title }) => title)).toEqual([title, 'Separate question'])

  expect(store!.delete(first.session.id)).toBe(true)
  expect(store!.load(first.session.id)).toBeUndefined()
  using inspection = new DatabaseSync(path)
  expect(inspection.prepare('SELECT COUNT(*) AS count FROM messages WHERE session_id = ?').get(first.session.id))
    .toMatchObject({ count: 0 })
})

it('rolls back both a new session and an appended user message when the assistant ID conflicts', () => {
  const first = begin('Initial question')
  store!.saveAnswer(first.session.id, first.requestId, 'Answer', 'completed')
  expect(() => begin('Conflicting new session', undefined, false, first.requestId)).toThrow()
  expect(() => begin('Conflicting follow-up', first.session.id, false, first.requestId)).toThrow()
  expect(store!.list()).toHaveLength(1)
  expect(store!.load(first.session.id)?.messages).toHaveLength(2)
  const next = begin('Retry with a new ID', first.session.id)
  expect(store!.load(first.session.id)?.messages.at(-1)).toMatchObject({ id: next.requestId, position: 3 })
})

it('reopens a crashed generation as interrupted with its last checkpoint and reuses only eligible exchanges', () => {
  const first = begin('', undefined, true)
  store!.saveAnswer(first.session.id, first.requestId, 'Text about the attachment.', 'completed')
  const failed = begin('Failed follow-up', first.session.id)
  store!.saveAnswer(first.session.id, failed.requestId, 'Failed partial', 'error')
  const active = begin('Question before a crash', first.session.id)
  store!.saveAnswer(first.session.id, active.requestId, 'Checkpoint', 'generating')

  const loaded = reopen().load(first.session.id)!
  expect(loaded.session.title).toBe('Image question')
  expect(loaded.messages.at(-1)).toMatchObject({ content: 'Checkpoint', status: 'interrupted' })
  expect(reopen().load(first.session.id)).toEqual(loaded)
  const turns = restoreConversation(loaded.messages)
  expect(turns[0]).toMatchObject({ imageNotSaved: true })
  expect(turns[0].attachment).toBeUndefined()
  expect(prepareConversationRequest({ requestId: randomUUID(), question: 'Explain it again.' },
    { mode: 'Explanation', language: 'Python' }, turns)).toMatchObject({
    data: {
      question: 'Explain it again.',
      history: [
        { role: 'user', content: '[Original image unavailable]' },
        { role: 'assistant', content: 'Text about the attachment.' },
      ],
    },
  })
})

it('checkpoints sparingly and never overwrites a terminal save or recreates a deleted session', () => {
  vi.useFakeTimers()
  const requestId = randomUUID()
  const recording = new SessionRecording(store, undefined, requestId, 'Question', false)
  const { id } = recording.session!
  recording.append('First')
  recording.append(' checkpoint')
  expect(store!.load(id)?.messages.at(-1)).toMatchObject({ content: '', status: 'generating' })
  vi.advanceTimersByTime(1500)
  expect(store!.load(id)?.messages.at(-1)).toMatchObject({ content: 'First checkpoint', status: 'generating' })
  recording.append(' and more')
  recording.finish('stopped')
  recording.append('Late chunk')
  vi.runAllTimers()
  expect(store!.saveAnswer(id, requestId, 'Older checkpoint', 'generating')).toBe(false)
  expect(store!.load(id)?.messages.at(-1)).toMatchObject({ content: 'First checkpoint and more', status: 'stopped' })

  const lateId = randomUUID()
  const deleted = new SessionRecording(store, id, lateId, 'Follow-up', false)
  deleted.append('Before deletion')
  expect(store!.delete(id)).toBe(true)
  vi.runAllTimers()
  deleted.finish('completed')
  expect(deleted.saveFailed).toBe(true)
  expect(store!.beginTurn(id, { requestId: lateId, question: 'Stale update', hadImage: false })).toBeUndefined()
  expect(store!.list()).toEqual([])
})
