export const sessionChannels = {
  list: 'sessions:list',
  load: 'sessions:load',
  rename: 'sessions:rename',
  delete: 'sessions:delete',
} as const

export const sessionTitleLimit = 80

export type TurnStatus = 'generating' | 'completed' | 'limited' | 'stopped' | 'interrupted' | 'error'
export type FinishedTurnStatus = Exclude<TurnStatus, 'generating'>

export interface SessionSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

export interface SessionMessage {
  id: string
  position: number
  role: 'user' | 'assistant'
  content: string
  status: TurnStatus
  hadImage: boolean
  createdAt: string
  updatedAt: string
}

export interface LoadedSession {
  session: SessionSummary
  messages: SessionMessage[]
}

export type SessionResult<T> =
  | { type: 'ok'; value: T }
  | { type: 'failure'; reason: 'invalid' | 'not-found' | 'unavailable' }

export interface SessionBridge {
  list(): Promise<SessionResult<SessionSummary[]>>
  load(sessionId: string): Promise<SessionResult<LoadedSession>>
  rename(sessionId: string, title: string): Promise<SessionResult<SessionSummary>>
  delete(sessionId: string): Promise<SessionResult<true>>
}
