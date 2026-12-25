import { platforms } from '../_shared/accounts.ts'
import { runReplies } from '../_shared/comments.ts'
import { metaSecret, serveWorker } from '../_shared/serve.ts'

serveWorker(db => runReplies(db, platforms(db, metaSecret()).comments))
