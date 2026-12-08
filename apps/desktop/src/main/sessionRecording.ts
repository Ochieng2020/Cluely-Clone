import type { FinishedTurnStatus, SessionSummary, TurnStatus } from '../common/sessionBridge'
import type { SessionStore } from './sessionStore'

const checkpointMs = 1500

export class SessionRecording {
  readonly session?: SessionSummary
  private answer = ''
  private timer?: ReturnType<typeof setTimeout>
  private finished = false
  private failed: boolean

  constructor(
    private readonly store: SessionStore | undefined,
    target: string | null | undefined,
    private readonly requestId: string,
    question: string,
    hadImage: boolean,
  ) {
    try {
      if (target !== null) this.session = store?.beginTurn(target, { requestId, question, hadImage })
    } catch {
      // Keep the request usable in memory when local storage fails.
    }
    this.failed = !this.session
  }

  get saveFailed(): boolean {
    return this.failed
  }

  append(text: string): void {
    if (!this.session || this.finished) return
    this.answer += text
    if (this.timer !== undefined) return

    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!this.finished) this.save('generating')
    }, checkpointMs)
  }

  finish(status: FinishedTurnStatus): void {
    if (this.finished) return
    this.finished = true
    clearTimeout(this.timer)
    this.timer = undefined
    this.save(status)
  }

  private save(status: TurnStatus): void {
    if (!this.store || !this.session) return
    try {
      this.failed = !this.store.saveAnswer(this.session.id, this.requestId, this.answer, status)
    } catch {
      this.failed = true
    }
  }
}
