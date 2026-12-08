import type { AssistEvent, AssistTerminalEvent } from './events'

export class AssistStreamError extends Error {
  constructor(
    readonly kind: 'invalid_event' | 'invalid_sequence' | 'event_too_large' | 'interrupted',
    message: string,
  ) {
    super(message)
    this.name = 'AssistStreamError'
  }
}

export function createAssistStreamValidator(requestId: string) {
  let started = false
  let terminal: AssistTerminalEvent | undefined

  return {
    accept(event: AssistEvent) {
      if (event.requestId !== requestId) {
        throw new AssistStreamError('invalid_sequence', 'The event belongs to a different request.')
      }
      if (terminal) {
        throw new AssistStreamError('invalid_sequence', 'An event followed the terminal event.')
      }
      if (event.type === 'start') {
        if (started) throw new AssistStreamError('invalid_sequence', 'The stream started twice.')
        started = true
        return
      }
      if (!started) {
        throw new AssistStreamError('invalid_sequence', 'The first event must be start.')
      }
      if (event.type === 'done' || event.type === 'error') terminal = event
    },
    finish(): AssistTerminalEvent {
      if (!terminal) {
        throw new AssistStreamError('interrupted', 'The stream ended without a terminal event.')
      }
      return terminal
    },
  }
}
