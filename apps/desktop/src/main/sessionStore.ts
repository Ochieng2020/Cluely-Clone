import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { sessionTitleLimit } from '../common/sessionBridge'
import type { LoadedSession, SessionMessage, SessionSummary, TurnStatus } from '../common/sessionBridge'

const schemaVersion = 1
const schemaV1 = `
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('generating', 'completed', 'limited', 'stopped', 'interrupted', 'error')),
    had_image INTEGER NOT NULL CHECK (had_image IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (session_id, position),
    CHECK ((role = 'user' AND position % 2 = 0 AND status = 'completed') OR
           (role = 'assistant' AND position % 2 = 1 AND had_image = 0))
  ) STRICT;

  CREATE INDEX sessions_updated ON sessions(updated_at DESC, id);
`

const sessionColumns = 'id, title, created_at AS createdAt, updated_at AS updatedAt'
const utcNow = () => new Date().toISOString()

function initialTitle(question: string): string {
  const title = question.trim().replace(/[\s\u0000-\u001f\u007f]+/gu, ' ').trim() || 'Image question'
  if (title.length <= sessionTitleLimit) return title
  const excerpt = title.slice(0, sessionTitleLimit - 1).replace(/[\uD800-\uDBFF]$/u, '').trimEnd()
  return excerpt + '…'
}

export class SessionStore {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path, { enableForeignKeyConstraints: true })
    try {
      this.db.exec('PRAGMA busy_timeout = 250; PRAGMA secure_delete = ON;')
      this.transaction(() => {
        const version = this.db.prepare('PRAGMA user_version').get()?.user_version
        if (version === 0) {
          this.db.exec(schemaV1)
          this.db.exec(`PRAGMA user_version = ${schemaVersion}`)
        } else if (version !== schemaVersion) {
          throw new Error('Unsupported session schema version.')
        }

        // An active generation from a previous process can only be reopened as text.
        const now = utcNow()
        this.db.prepare(`
          UPDATE sessions SET updated_at = ?
          WHERE id IN (SELECT session_id FROM messages WHERE status = 'generating')
        `).run(now)
        this.db.prepare(`
          UPDATE messages SET status = 'interrupted', updated_at = ? WHERE status = 'generating'
        `).run(now)
      })
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  list(): SessionSummary[] {
    return this.db.prepare(`SELECT ${sessionColumns} FROM sessions ORDER BY updated_at DESC, id`).all() as unknown as SessionSummary[]
  }

  load(sessionId: string): LoadedSession | undefined {
    const session = this.find(sessionId)
    if (!session) return undefined
    const rows = this.db.prepare(`
      SELECT id, position, role, content, status, had_image AS hadImage,
             created_at AS createdAt, updated_at AS updatedAt
      FROM messages WHERE session_id = ? ORDER BY position
    `).all(sessionId) as unknown as (Omit<SessionMessage, 'hadImage'> & { hadImage: number })[]
    return { session, messages: rows.map((row) => ({ ...row, hadImage: row.hadImage === 1 })) }
  }

  rename(sessionId: string, title: string): SessionSummary | undefined {
    return this.db.prepare(`
      UPDATE sessions SET title = ?, updated_at = ? WHERE id = ? RETURNING ${sessionColumns}
    `).get(title, utcNow(), sessionId) as unknown as SessionSummary | undefined
  }

  delete(sessionId: string): boolean {
    return this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId).changes === 1
  }

  beginTurn(sessionId: string | undefined, { requestId, question, hadImage }: {
    requestId: string
    question: string
    hadImage: boolean
  }): SessionSummary | undefined {
    return this.transaction(() => {
      const now = utcNow()
      const session = sessionId === undefined
        ? { id: randomUUID(), title: initialTitle(question), createdAt: now, updatedAt: now }
        : this.find(sessionId)
      if (!session) return undefined

      if (sessionId === undefined) {
        this.db.prepare('INSERT INTO sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
          .run(session.id, session.title, now, now)
      }
      const next = this.db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS position FROM messages WHERE session_id = ?')
        .get(session.id) as { position: number }
      const insert = this.db.prepare(`
        INSERT INTO messages (id, session_id, position, role, content, status, had_image, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      insert.run(randomUUID(), session.id, next.position, 'user', question, 'completed', Number(hadImage), now, now)
      insert.run(requestId, session.id, next.position + 1, 'assistant', '', 'generating', 0, now, now)
      this.touch(session.id, now)
      return { ...session, updatedAt: now }
    })
  }

  saveAnswer(sessionId: string, requestId: string, content: string, status: TurnStatus): boolean {
    return this.transaction(() => {
      const now = utcNow()
      const written = this.db.prepare(`
        UPDATE messages SET content = ?, status = ?, updated_at = ?
        WHERE session_id = ? AND id = ? AND role = 'assistant' AND status = 'generating'
      `).run(content, status, now, sessionId, requestId).changes === 1
      if (written) this.touch(sessionId, now)
      return written
    })
  }

  close(): void {
    this.db.close()
  }

  private find(sessionId: string): SessionSummary | undefined {
    return this.db.prepare(`SELECT ${sessionColumns} FROM sessions WHERE id = ?`).get(sessionId) as unknown as SessionSummary | undefined
  }

  private touch(sessionId: string, at: string): void {
    this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(at, sessionId)
  }

  private transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }
}
