import { contextBridge, ipcRenderer } from 'electron'
import { assistChannels } from '../common/assistBridge'
import type { AssistBridge } from '../common/assistBridge'
import { sessionChannels } from '../common/sessionBridge'
import type { SessionBridge } from '../common/sessionBridge'

const assist: AssistBridge = {
  start: (request, sessionId) => ipcRenderer.invoke(assistChannels.start, request, sessionId),
  read: (requestId) => ipcRenderer.invoke(assistChannels.read, requestId),
  cancel: (requestId) => ipcRenderer.invoke(assistChannels.cancel, requestId),
  status: () => ipcRenderer.invoke(assistChannels.status),
}

contextBridge.exposeInMainWorld('assist', assist)

const sessions: SessionBridge = {
  list: () => ipcRenderer.invoke(sessionChannels.list),
  load: (sessionId) => ipcRenderer.invoke(sessionChannels.load, sessionId),
  rename: (sessionId, title) => ipcRenderer.invoke(sessionChannels.rename, sessionId, title),
  delete: (sessionId) => ipcRenderer.invoke(sessionChannels.delete, sessionId),
}

contextBridge.exposeInMainWorld('sessions', sessions)
