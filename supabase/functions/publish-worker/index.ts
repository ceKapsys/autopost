import { platforms } from '../_shared/accounts.ts'
import { metaSecret, serveWorker } from '../_shared/serve.ts'
import { runWorker } from '../_shared/worker.ts'

serveWorker(db => runWorker(db, platforms(db, metaSecret()).posts))
