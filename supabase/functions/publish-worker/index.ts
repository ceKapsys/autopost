import { platforms } from '../_shared/accounts.ts'
import { appKeys, serveWorker } from '../_shared/serve.ts'
import { runWorker } from '../_shared/worker.ts'

serveWorker(db => runWorker(db, platforms(db, appKeys()).posts))
