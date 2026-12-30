import { platforms } from '../_shared/accounts.ts'
import { runReplies } from '../_shared/comments.ts'
import { appKeys, serveWorker } from '../_shared/serve.ts'

serveWorker(db => runReplies(db, platforms(db, appKeys()).comments))
