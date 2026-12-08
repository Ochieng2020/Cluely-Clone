import { app, BrowserWindow, Menu, nativeTheme } from 'electron'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { registerAssistIpc } from './assistIpc'
import { registerSessionIpc } from './sessionIpc'
import { SessionStore } from './sessionStore'

function localToken(): string | undefined {
  try {
    const { ASSIST_TOKEN: token } = parseEnv(readFileSync(join(app.getAppPath(), '.assist.env'), 'utf8'))
    return token && /^[\w.~+/=-]+$/.test(token) ? token : undefined
  } catch {
    return undefined
  }
}

function openSessionStore(): SessionStore | undefined {
  try {
    const userData = app.getPath('userData')
    mkdirSync(userData, { recursive: true })
    return new SessionStore(join(userData, 'rehearsal-sessions.sqlite'))
  } catch {
    return undefined
  }
}

async function createWindow(trustWindow: ReturnType<typeof registerAssistIpc>['trustWindow']): Promise<void> {
  const developmentUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
  const rendererUrl = developmentUrl
    ? new URL(developmentUrl)
    : new URL('../renderer/index.html', import.meta.url)
  if (developmentUrl && (rendererUrl.protocol !== 'http:' || rendererUrl.hostname !== '127.0.0.1' ||
    rendererUrl.username || rendererUrl.password)) {
    throw new Error('Expected a loopback development renderer.')
  }

  const window = new BrowserWindow({
    title: 'Rehearsal',
    width: 1280,
    height: 840,
    minWidth: 480,
    minHeight: 580,
    backgroundColor: '#111113',
    show: false,
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  trustWindow(window.webContents, rendererUrl.href)
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('will-redirect', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())

  if (developmentUrl) {
    await window.loadURL(rendererUrl.href)
  } else {
    await window.loadFile(fileURLToPath(rendererUrl))
  }
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    nativeTheme.themeSource = 'dark'
    const store = openSessionStore()
    const assist = registerAssistIpc(localToken(), store)
    registerSessionIpc(store, assist.isTrusted)
    app.once('will-quit', () => {
      assist.shutdown()
      try {
        store?.close()
      } catch {
        console.error('Could not close local session storage.')
      }
    })
    await createWindow(assist.trustWindow)
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow(assist.trustWindow)
    })
  }).catch(() => {
    console.error('Could not start Rehearsal.')
    app.quit()
  })
} else {
  app.quit()
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
