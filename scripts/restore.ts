// npm run restore -- <file>: sends a backup to a new, empty project. A line in the SQL Editor then puts it in place.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type Backup, files, run, signIn, stop } from './session.ts'

const file = process.argv[2]
if (!file || !existsSync(file)) stop('Name the backup file, for example: npm run restore -- "path/to/2026-12-25T04-13-00.json"')
const backup = JSON.parse(readFileSync(file, 'utf8')) as Backup

const db = await signIn()
await run(db.rpc('upload_backup', { p_backup: backup }))

let sent = 0, missing = 0
for (const f of files(backup)) {
  const from = join(dirname(file), 'media', f.storage_path)
  if (!existsSync(from)) { missing++; continue }
  // A second run replaces nothing: a file that is already there is the same file.
  const { error } = await db.storage.from('media').upload(f.storage_path, readFileSync(from), { contentType: f.mime_type })
  if (error && !/already exists/i.test(error.message)) throw new Error(`${f.storage_path}: ${error.message}`)
  sent++
}
await db.auth.signOut({ scope: 'local' })

console.log(`\nSent the backup of ${backup.made_at.slice(0, 10)} and ${sent} photos or videos.`)
if (missing) console.log(`${missing} photos or videos are not next to the backup file. Posts that use them will ask for new ones.`)
console.log('\nNothing is in place yet. In the SQL Editor of this project, run:\n\n  select private.restore_backup();\n')
