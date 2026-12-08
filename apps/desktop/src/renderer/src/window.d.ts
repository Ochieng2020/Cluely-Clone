import type { AssistBridge } from '../../common/assistBridge'
import type { SessionBridge } from '../../common/sessionBridge'

declare global {
  interface Window {
    assist: AssistBridge
    sessions: SessionBridge
  }
}
