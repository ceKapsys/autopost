import { platforms } from '../_shared/accounts.ts'
import { runSync } from '../_shared/comments.ts'
import { appKeys, serveWorker } from '../_shared/serve.ts'

serveWorker(db => runSync(db, platforms(db, appKeys()).comments))
