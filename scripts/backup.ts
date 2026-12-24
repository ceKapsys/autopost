// npm run backup: saves everything except tokens, plus photos and videos that are not saved yet.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type Backup, files, FOLDER, run, signIn } from './session.ts'

const db = await signIn()
const backup = await run(db.rpc('export_backup')) as Backup
mkdirSync(FOLDER, { recursive: true, mode: 0o700 })

let saved = 0
const missing: string[] = []
for (const f of files(backup)) {
  const to = join(FOLDER, 'media', f.storage_path)
  if (existsSync(to) && statSync(to).size === f.size_bytes) continue
  const res = await fetch(db.storage.from('media').getPublicUrl(f.storage_path).data.publicUrl)
  const body = res.ok ? Buffer.from(await res.arrayBuffer()) : undefined
  if (body?.length !== f.size_bytes) { missing.push(f.storage_path); continue }
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(to, body)
  saved++
}

const file = join(FOLDER, `${backup.made_at.slice(0, 19).replaceAll(':', '-')}.json`)
const text = JSON.stringify(backup)
writeFileSync(file, text, { mode: 0o600 })
if (readFileSync(file, 'utf8') !== text) throw new Error('The file could not be read back correctly. Check the disk and try again.')

const count = (t: string) => backup.tables[t].length
console.log(`\nSaved ${count('public.brands')} brands, ${count('public.posts')} posts, ${count('public.comments')} comments and ${saved} new photos or videos.`)
console.log(`File: ${file}\nIt holds people's names and comments, so keep it private.`)
if (missing.length) {
  console.error(`\n${missing.length} photos or videos could not be saved. Run this again:\n  ${missing.join('\n  ')}`)
  process.exitCode = 1
} else {
  await run(db.from('app_settings').update({ last_backup_at: backup.made_at }).eq('id', true).select('id').single())
}
await db.auth.signOut({ scope: 'local' })
