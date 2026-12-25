import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { createClient } from '@supabase/supabase-js'
import { APP_NAME } from '../supabase/functions/_shared/config.ts'

/** Outside the project on purpose: the repository is public, and backups hold people's names and comments. */
export const FOLDER = join(homedir(), `${APP_NAME}-backups`)

export function stop(why: string): never {
  console.error(`\nStopped: ${why}`)
  process.exit(1)
}
process.on('uncaughtException', e => stop(e.message))

export function project() {
  if (existsSync('.env.local')) process.loadEnvFile('.env.local')
  const url = process.env.VITE_SUPABASE_URL?.replace(/\/+$/, ''), key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) stop('.env.local is missing or incomplete. See step 5 of docs/SETUP.md.')
  if (!key.startsWith('sb_publishable_')) stop('VITE_SUPABASE_PUBLISHABLE_KEY must be the key that starts with sb_publishable_.')
  return { url, key }
}

/** Asks for the dashboard login. The password is not shown, saved or passed to anything but Supabase. */
export async function signIn() {
  const { url, key } = project()
  let hidden = false
  const output = new Writable({ write(chunk, _, done) { if (!hidden) process.stdout.write(chunk); done() } })
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY })
  const lines = rl[Symbol.asyncIterator]()
  const ask = async (label: string, secret = false) => {
    process.stdout.write(label)
    hidden = secret
    const { value } = await lines.next()
    if (secret) process.stdout.write('\n')
    hidden = false
    return String(value ?? '')
  }
  console.log(`Project: ${url}\nSign in with your dashboard login.`)
  const email = (await ask('Email: ')).trim(), password = await ask('Password (not shown): ', true)
  rl.close()

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error } = await db.auth.signInWithPassword({ email, password })
  if (error) stop(error.message)
  return db
}

export async function run<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data
}

export type Backup = { format: number; made_at: string; tables: Record<string, Record<string, unknown>[]> }
export const files = (b: Backup) =>
  b.tables['public.media'].filter(m => m.storage_path && !m.file_deleted && !m.removed_at) as { storage_path: string; mime_type: string; size_bytes: number }[]
