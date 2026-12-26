import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const cloudSchema = 1
export const defaultDatabase = '.solid-cloud/workspace.sqlite'
export const schemaVersion = (db) => db.prepare('PRAGMA user_version').get().user_version
const kindColumn = (db) =>
  db
    .prepare('PRAGMA table_info(projects)')
    .all()
    .some(({ name }) => name === 'document_kind')

export function withTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function openCloudDatabase(file = process.env.SOLID_CLOUD_DB || defaultDatabase) {
  if (file !== ':memory:') {
    file = resolve(file)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  }
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON')
    const version = schemaVersion(db)
    if (version > cloudSchema) throw Error('数据库版本高于当前程序支持范围')
    if (version === 0)
      withTransaction(db, () => {
        db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, password TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      key TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_expiration ON sessions(expires);
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id),
      head TEXT REFERENCES revisions(id), updated INTEGER NOT NULL,
      document_kind TEXT NOT NULL DEFAULT 'part' CHECK (document_kind IN ('part', 'assembly'))
    );
    CREATE TABLE IF NOT EXISTS members (
      project_id TEXT NOT NULL REFERENCES projects(id), user_id TEXT NOT NULL REFERENCES users(id),
      role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')), PRIMARY KEY(project_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS memberships ON members(user_id, project_id);
    CREATE TABLE IF NOT EXISTS revisions (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), seq INTEGER NOT NULL,
      author_id TEXT NOT NULL REFERENCES users(id), base TEXT REFERENCES revisions(id),
      restored_from TEXT REFERENCES revisions(id), kind TEXT NOT NULL CHECK(kind IN ('save', 'restore', 'conflict')),
      label TEXT NOT NULL, created INTEGER NOT NULL, document TEXT NOT NULL, request_id TEXT,
      UNIQUE(project_id, seq), UNIQUE(project_id, author_id, request_id)
    );
    CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
      revision_id TEXT NOT NULL REFERENCES revisions(id), key TEXT NOT NULL UNIQUE, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS presence (
      project_id TEXT NOT NULL REFERENCES projects(id), user_id TEXT NOT NULL REFERENCES users(id),
      tab TEXT NOT NULL, selection INTEGER, updated INTEGER NOT NULL,
      PRIMARY KEY (project_id, user_id, tab)
    );
    CREATE INDEX IF NOT EXISTS presence_expiration ON presence(updated);
      `)
        if (!kindColumn(db))
          db.exec(
            "ALTER TABLE projects ADD COLUMN document_kind TEXT NOT NULL DEFAULT 'part' CHECK (document_kind IN ('part', 'assembly'))",
          )
        db.exec('PRAGMA user_version = ' + cloudSchema)
      })
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function checkCloudDatabase(db) {
  const schema = schemaVersion(db)
  if (schema > cloudSchema) throw Error('数据库版本高于当前程序支持范围')
  const integrity = db.prepare('PRAGMA integrity_check(1)').get()
  if (integrity?.integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get())
    throw Error('数据库完整性或外键检查失败')
  const mismatch = db
    .prepare(
      `
    SELECT 1 FROM projects p LEFT JOIN revisions h ON h.id = p.head
      WHERE h.id IS NULL OR h.project_id <> p.id OR h.kind = 'conflict'
    UNION ALL
    SELECT 1 FROM revisions r JOIN revisions other ON other.id = r.base OR other.id = r.restored_from
      WHERE other.project_id <> r.project_id OR other.seq >= r.seq
    UNION ALL
    SELECT 1 FROM shares s JOIN revisions r ON r.id = s.revision_id
      WHERE r.project_id <> s.project_id
    LIMIT 1
  `,
    )
    .get()
  if (mismatch) throw Error('数据库的项目、修订或分享引用不一致')
  return {
    schema,
    ...Object.fromEntries(
      ['users', 'projects', 'revisions', 'members', 'shares', 'sessions'].map((name) => [
        name,
        db.prepare('SELECT COUNT(*) AS count FROM ' + name).get().count,
      ]),
    ),
  }
}
