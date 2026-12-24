import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'

export type Row = Record<string, any>
export interface Db {
  q(sql: string, params?: unknown[]): Promise<Row[]>
  close(): Promise<void>
}

/** Real Postgres when TEST_DB_URL is set (already migrated), otherwise an embedded one. */
export async function openDb(): Promise<Db> {
  const url = process.env.TEST_DB_URL
  if (url) {
    const c = new pg.Client(url)
    await c.connect()
    return { q: async (s, p) => (await c.query(s, p)).rows, close: () => c.end() }
  }
  const db = new PGlite()
  const root = join(import.meta.dirname, '..')
  await db.exec(readFileSync(join(root, 'tests/shim.sql'), 'utf8'))
  for (const f of readdirSync(join(root, 'migrations')).sort()) {
    await db.exec(readFileSync(join(root, 'migrations', f), 'utf8'))
  }
  return { q: async (s, p) => (await db.query<Row>(s, p)).rows, close: () => db.close() }
}

export const OWNER = '00000000-0000-4000-8000-000000000001'
export const STRANGER = '00000000-0000-4000-8000-000000000002'

export const CLAUDE_SESSION = '00000000-0000-4000-8000-000000000003'
export const OWNER_SESSION = '00000000-0000-4000-8000-000000000004'

export const claims = {
  human: { role: 'authenticated', sub: OWNER, session_id: OWNER_SESSION },
  claude: { role: 'authenticated', sub: OWNER, client_id: 'claude-connector', session_id: CLAUDE_SESSION },
  stranger: { role: 'authenticated', sub: STRANGER },
  service: { role: 'service_role' },
  anon: { role: 'anon' },
} as const
export type Actor = keyof typeof claims | 'system'

/** Runs one call exactly as the API would for that caller, then returns to the test's own role. */
export async function as(db: Db, actor: Actor, sql: string, params?: unknown[]): Promise<Row[]> {
  await db.q('savepoint act')
  try {
    if (actor !== 'system') {
      await db.q(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims[actor])])
      await db.q(`set local role ${claims[actor].role}`)
    }
    const rows = await db.q(sql, params)
    await db.q('reset role')
    await db.q(`select set_config('request.jwt.claims', '', true)`)
    await db.q('release savepoint act')
    return rows
  } catch (e) {
    await db.q('rollback to savepoint act')
    throw e
  }
}
