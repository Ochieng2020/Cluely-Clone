import type { AssistErrorCode, AssistEvent, AssistRequest } from '@rehearsal/shared'
import type { SessionSummary } from './sessionBridge'

export const assistChannels = {
  start: 'assist:start',
  read: 'assist:read',
  cancel: 'assist:cancel',
  status: 'assist:status',
} as const

export type WorkerProvider = 'mock' | 'openai' | 'gemini'

export type AssistFailure =
  | { kind: 'http'; code: AssistErrorCode; message?: string }
  | { kind: 'unavailable' | 'configuration' | 'interrupted' | 'protocol' | 'cancelled' | 'busy' }

export interface AssistFailureResult {
  type: 'failure'
  failure: AssistFailure
}

export interface AssistPersistence {
  session?: SessionSummary
  saveFailed: boolean
}

export type AssistStartResult = { type: 'ready'; persistence: AssistPersistence } | AssistFailureResult
export type AssistReadResult = (
  | { type: 'event'; event: AssistEvent; provider?: WorkerProvider }
  | { type: 'closed' }
  | AssistFailureResult
) & { persistence?: AssistPersistence }

export interface AssistBridge {
  // A missing session ID creates a session. Null keeps this turn in memory only.
  start(request: AssistRequest, sessionId?: string | null): Promise<AssistStartResult>
  read(requestId: string): Promise<AssistReadResult>
  cancel(requestId: string): Promise<AssistPersistence | undefined>
  status(): Promise<WorkerProvider | undefined>
}
