import { chmod, link, mkdtemp, open, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { checkCloudDatabase, openCloudDatabase, withTransaction } from './database.mjs'

const usage =
  '用法 node server/cloud-db.mjs check <数据库> | backup <数据库> <新备份> | restore <备份> <新数据库> [--permissions <可信的最新数据库>]'
const [action, source, destination, permissionFlag, permissions, ...extra] = process.argv.slice(2)
if (
  !source ||
  extra.length ||
  (action === 'check' && destination) ||
  (['backup', 'restore'].includes(action) && !destination) ||
  !['check', 'backup', 'restore'].includes(action) ||
  (permissionFlag && (action !== 'restore' || permissionFlag !== '--permissions' || !permissions))
) {
  console.error(usage)
  process.exit(2)
}
process.umask(0o077)

function readOnly(file) {
  const db = new DatabaseSync(resolve(file), { readOnly: true })
  db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF')
  return db
}
function inspect(file) {
  const db = readOnly(file)
  try {
    db.exec('BEGIN')
    return checkCloudDatabase(db)
  } finally {
    db.close()
  }
}
async function snapshot(file, out) {
  const db = readOnly(file)
  try {
    await backup(db, out)
  } finally {
    db.close()
  }
}
function trustedGrants(file) {
  const db = readOnly(file)
  try {
    db.exec('BEGIN')
    checkCloudDatabase(db)
    return db
      .prepare(
        `
      SELECT m.project_id, m.user_id, m.role, p.owner_id
      FROM members m JOIN projects p ON p.id = m.project_id
    `,
      )
      .all()
  } finally {
    db.close()
  }
}
function restoreAccess(file, trusted) {
  const grants = trusted ? trustedGrants(trusted) : []
  const db = openCloudDatabase(file)
  try {
    withTransaction(db, () => {
      db.exec(`
        DELETE FROM sessions;
        DELETE FROM shares;
        DELETE FROM presence;
        CREATE TEMP TABLE retained (project_id TEXT, user_id TEXT, role TEXT, owner_id TEXT,
          PRIMARY KEY(project_id, user_id));
      `)
      const insert = db.prepare('INSERT INTO retained VALUES (?,?,?,?)')
      for (const row of grants) insert.run(row.project_id, row.user_id, row.role, row.owner_id)
      db.exec(`
        DELETE FROM members AS m WHERE NOT EXISTS (
          SELECT 1 FROM retained r JOIN projects p ON p.id = r.project_id AND p.owner_id = r.owner_id
          WHERE r.project_id = m.project_id AND r.user_id = m.user_id
        );
        UPDATE members AS m SET role = 'viewer' WHERE EXISTS (
          SELECT 1 FROM retained r WHERE r.project_id = m.project_id AND r.user_id = m.user_id AND r.role = 'viewer'
        );
      `)
    })
    db.exec('PRAGMA journal_mode=DELETE')
  } finally {
    db.close()
  }
}

async function sync(file) {
  const handle = await open(file, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function createCopy() {
  const output = resolve(destination)
  const parent = dirname(output)
  const work = await mkdtemp(join(parent, '.solid-db-'))
  const staged = join(work, 'snapshot.sqlite')
  try {
    await snapshot(source, staged)
    const before = inspect(staged)
    if (action === 'restore') restoreAccess(staged, permissions)
    else {
      const db = new DatabaseSync(staged)
      try {
        db.exec('PRAGMA journal_mode=DELETE')
      } finally {
        db.close()
      }
    }
    const after = inspect(staged)
    await chmod(staged, 0o600)
    await sync(staged)
    // Use a same-filesystem link so an existing path is never replaced.
    await link(staged, output)
    if (process.platform !== 'win32') await sync(parent)
    return { action, output, before, after }
  } finally {
    await rm(work, { force: true, recursive: true })
  }
}

try {
  const result = action === 'check' ? { action, ...inspect(source) } : await createCopy()
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error.code === 'EEXIST' ? '目标已存在，请指定新的数据库路径' : error.message)
  process.exitCode = 1
}
